import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, encodeEtf, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { setBit } from '../game/bit-block.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';
import { readGameTables } from '../config/game-tables.mjs';

const codec = createGameCodec();
const gameTables = readGameTables();
const NOW = Date.UTC(2026, 9, 26, 0, 0, 0);
const OPENED_AT = Math.floor(Date.parse('2026-10-24T05:00:00+08:00') / 1000);

test('GrowthRoadCmd 69001/69002 use the temporary handshake and login module 53696', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-growth-road-gateway-'));
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: OPENED_AT,
    now: () => NOW
  });
  let socket;
  t.after(async () => { socket?.destroy(); await game.close(); fs.rmSync(directory, { recursive: true, force: true }); });

  const address = await game.listen(0);
  socket = net.connect(address.port, '127.0.0.1');
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 }), queue = [], waiters = [];
  socket.on('data', chunk => {
    for (const data of decoder.push(chunk)) {
      if (waiters.length) waiters.shift()(data); else queue.push(data);
    }
  });
  const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Gateway response timeout')), 5000);
    waiters.push(data => { clearTimeout(timer); resolve(data); });
  });
  const send = payload => socket.write(encodeGameFrame(payload));
  await once(socket, 'connect');
  send(Buffer.from('verify'));
  const challenge = parseServerChallenge(await next()), key = 'ClientKey1234567';
  send(Buffer.concat([
    Buffer.from(key),
    localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
    challenge.rawFlags,
    Buffer.from('1.55.090365')
  ]));
  const request = async (type, seq, data) => {
    send(codec.pack('pb_c2s', { type, seq, data }));
    return codec.unpack('pb_s2c', await next());
  };

  const login = await request(909103, 1, codec.pack('login', {
    server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: ''
  }));
  const decodedLogin = await decodeEtf(Buffer.from(login.data, 'base64'));
  const modules = new Map(decodedLogin[2].value.map(entry => {
    const pair = Array.isArray(entry) ? entry : entry.value;
    return [Number(pair[0]), pair[1]];
  }));
  assert.ok(modules.has(53696), `login module ids: ${[...modules.keys()].join(',')}`);
  const growthModule = modules.get(53696);
  const loginInfo = codec.unpack(
    'pb_growth_road_master',
    Buffer.isBuffer(growthModule.value) ? growthModule.value : rawBinary(growthModule)
  );
  assert.equal(loginInfo.data_list.length, 1);
  assert.equal(Number(loginInfo.data_list[0].version), 1);
  assert.equal(Number(loginInfo.data_list[0].progress_value ?? 0), 0);

  // ParseParallelAct skips paused entries. Bind version 1 before the same-session unlock.
  const initialActLogin = codec.unpack(
    'pb_act_login',
    Buffer.isBuffer(modules.get(92).value) ? modules.get(92).value : rawBinary(modules.get(92))
  );
  assert.ok(!(initialActLogin.act_pause_list ?? []).includes(17001), '17001 must initialize on first login');
  const initialGroup = initialActLogin.act_parallel_list.find(
    group => group.states_data.some(state => Number(state.act_id) === 17001)
  );
  const initialPayload = await decodeEtf(Buffer.from(initialGroup.module_login_data, 'base64'));
  const master = codec.unpack('pb_growth_road_master', Buffer.from(initialPayload.value));
  assert.deepEqual(master.data_list.map(row => Number(row.version)), [1]);

  // Unlock FunOpen 1035 (ActivityTable.Func[17].func_open) and add an initial R 5-star hero + initial SSR hero.
  const rHero = [...gameTables.Hero.values()].find(row => Number(row.quality) === 30);
  const ssrHero = [...gameTables.Hero.values()].find(row => Number(row.quality) === 50);
  assert.ok(rHero && ssrHero);
  game.store.transaction(model => {
    const current = new Map(model.state.modules.value);
    const funOpenPayload = codec.unpack('res_fun_open_login', rawBinary(current.get(3)));
    funOpenPayload.target_list ??= [];
    let target = funOpenPayload.target_list.find(row => Number(row.target_tid) === 1);
    if (!target) {
      target = { target_tid: 1, fun_open_state: '' };
      funOpenPayload.target_list.push(target);
    }
    const funBits = Buffer.from(target.fun_open_state ?? '', 'base64');
    target.fun_open_state = setBit(funBits, 1035 % 1000).toString('base64');
    current.set(3, serializedBinary(codec.pack('res_fun_open_login', funOpenPayload)));
    model.state.modules.value = [...current];
    model.heroInfo.hero_list.push(
      { tid: String(rHero.tid), uid: String(rHero.tid), count: 1, level: 1, star: 5, quality: 30 },
      { tid: String(ssrHero.tid), uid: String(ssrHero.tid), count: 1, level: 1, star: 0, quality: 50 }
    );
  });

  // Once FunOpen 1035 is unlocked, login must NOT pause 17001, must deliver ETF-wrapped
  // pb_growth_road_master in module 92 act_parallel_list, and must backfill CountStatistics TID 2.
  const unlockedLogin = await request(909103, 2, codec.pack('login', {
    server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: ''
  }));
  const unlockedModules = new Map((await decodeEtf(Buffer.from(unlockedLogin.data, 'base64')))[2].value.map(entry => {
    const pair = Array.isArray(entry) ? entry : entry.value;
    return [Number(pair[0]), pair[1]];
  }));
  const actLoginEntry = unlockedModules.get(92);
  const actLogin = codec.unpack(
    'pb_act_login',
    Buffer.isBuffer(actLoginEntry.value) ? actLoginEntry.value : rawBinary(actLoginEntry)
  );
  assert.ok(!(actLogin.act_pause_list ?? []).includes(17001), `act_pause_list must not contain 17001 when FunOpen 1035 is open: ${JSON.stringify(actLogin.act_pause_list)}`);
  const parallel17001 = (actLogin.act_parallel_list ?? []).find(
    group => (group.states_data ?? []).some(state => Number(state.act_id) === 17001)
  );
  assert.ok(parallel17001, 'module 92 act_parallel_list must include 17001');
  const parallelEtf = await decodeEtf(Buffer.from(parallel17001.module_login_data, 'base64'));
  const parallelMaster = codec.unpack('pb_growth_road_master', Buffer.from(parallelEtf.value));
  assert.equal(parallelMaster.data_list.length, 1);
  assert.equal(Number(parallelMaster.data_list[0].version), 1);

  const roleStatistics = [...gameTables.CountStatistics.values()].filter(row => !row.custom_login && Number(row.type) === 0);
  const index = roleStatistics.findIndex(row => Number(row.tid) === 2);
  const stat2Tuple = Array.isArray(unlockedModules.get(21)) ? unlockedModules.get(21) : unlockedModules.get(21).value;
  const stat2Entry = stat2Tuple[index + 1];
  const stat2 = codec.unpack('pb_count_statics_data', Buffer.isBuffer(stat2Entry.value) ? stat2Entry.value : rawBinary(stat2Entry));
  const stat2Map = new Map((stat2.list ?? []).map(row => [String(row.id), Number(row.total)]));
  assert.ok(stat2Map.get('15000') >= 1, 'initial SSR count 15000 should be backfilled on login');
  assert.ok(stat2Map.get('23005') >= 1, 'initial R 5-star count 23005 should be backfilled on login');

  const claimed = await request(69002, 3, await encodeEtf([1001]));
  assert.equal(claimed.err, undefined);
  const response = codec.unpack('pb_growth_road_back', Buffer.from(claimed.data, 'base64'));
  assert.equal(Number(response.info.progress_value), 20);
  assert.ok(Buffer.from(response.info.task_award ?? '', 'base64').length > 0);
  assert.equal(response.res.changes.find(row => row.tid === '101500').diff_num, '100');

  // Relogin must project updated progress_value=20 and task_award bit (1001 % 1000 = 1) inside module 92.
  const relogin = await request(909103, 7, codec.pack('login', {
    server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: ''
  }));
  const decodedRelogin = await decodeEtf(Buffer.from(relogin.data, 'base64'));
  const reloginModules = new Map(decodedRelogin[2].value.map(entry => {
    const pair = Array.isArray(entry) ? entry : entry.value;
    return [Number(pair[0]), pair[1]];
  }));
  const reloginAct = codec.unpack(
    'pb_act_login',
    Buffer.isBuffer(reloginModules.get(92).value) ? reloginModules.get(92).value : rawBinary(reloginModules.get(92))
  );
  assert.ok(!(reloginAct.act_pause_list ?? []).includes(17001));
  const relogin17001 = (reloginAct.act_parallel_list ?? []).find(
    group => (group.states_data ?? []).some(state => Number(state.act_id) === 17001)
  );
  const reloginMaster = codec.unpack(
    'pb_growth_road_master',
    Buffer.from((await decodeEtf(Buffer.from(relogin17001.module_login_data, 'base64'))).value)
  );
  assert.equal(Number(reloginMaster.data_list[0].progress_value), 20);
  const taskAwardBits = Buffer.from(reloginMaster.data_list[0].task_award ?? '', 'base64');
  assert.equal(taskAwardBits[0] & (0x80 >> 1), 0x80 >> 1);

  const repeated = await request(69002, 4, await encodeEtf([1001]));
  assert.equal(repeated.err.err, 310);
  const gated = await request(69001, 5, await encodeEtf([101]));
  assert.equal(gated.err.err, 5);
  const unknown = await request(69002, 6, await encodeEtf([999999]));
  assert.equal(unknown.err.err, 1);
});
