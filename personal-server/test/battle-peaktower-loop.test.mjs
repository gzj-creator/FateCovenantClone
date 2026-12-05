import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createLocalGame } from '../local-game.mjs';
import { createGameCodec, decodeEtf, encodeEtfInteger, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { hasBit } from '../game/bit-block.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const FIRST_FIGHT = 1010001;
const SECOND_FIGHT = 1010002;
const TOWER_TYPE = 3;
const FIRST_ENEMIES = ['3030200', '3030400', '3020400', '2030500', '3030300', '3010200'];
const SECOND_ENEMIES = ['2010100', '4020500', '3030300', '2020200', '3020100', '1020500'];
const LIVE_BROKEN_FASHION_HEX = '080b120200101a04080b1001';

function challengeRequest(layer, members, { fightTid = FIRST_FIGHT + layer - 1, stmType = 0 } = {}) {
  return codec.pack('pb_fight_request', {
    fight_tid: fightTid,
    stm_type: stmType,
    req: codec.pack('peak_tower_req', { challenge_tid: layer }),
    loc: [{ team_id: 1, loc: members }]
  });
}

async function tcpGame(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-peak-tower-battle-'));
  const events = [];
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    missionFightPlayback: true,
    now: () => 1796439600000,
    serverOpenedAt: 1795194000,
    logger: event => events.push(event)
  });
  let socket;
  t.after(async () => {
    socket?.destroy();
    await game.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const address = await game.listen(0);
  socket = net.connect(address.port, '127.0.0.1');
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 });
  const queue = [], waiters = [];
  socket.on('data', chunk => {
    for (const data of decoder.push(chunk)) {
      if (waiters.length) waiters.shift()(data);
      else queue.push(data);
    }
  });
  const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Gateway response timeout')), 5000);
    waiters.push(data => { clearTimeout(timer); resolve(data); });
  });
  const send = data => socket.write(encodeGameFrame(data));
  await once(socket, 'connect');
  send(Buffer.from('verify'));
  const parsed = parseServerChallenge(await next()), key = 'ClientKey1234567';
  send(Buffer.concat([Buffer.from(key), localAesBeforeFinal(parsed.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }), parsed.rawFlags, Buffer.from('1.55.090365')]));
  let seq = 0;
  const request = async (type, data = Buffer.alloc(0)) => {
    const expectedSeq = ++seq;
    send(codec.pack('pb_c2s', { type, seq: expectedSeq, data }));
    for (;;) {
      const response = codec.unpack('pb_s2c', await next());
      if (response.seq === expectedSeq) return response;
    }
  };
  const login = async () => {
    const response = await request(909103, codec.pack('login', {
      server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: ''
    }));
    assert.equal(response.err, undefined);
    const payload = await decodeEtf(Buffer.from(response.data, 'base64'));
    assert.equal(payload[0], 1);
    return new Map(payload[2].value);
  };
  return { game, login, request, events };
}

test('gateway projects broken fashion 11 on login, plays original layer 1 & sync layer 2 tower battles', async t => {
  const { game, login, request, events } = await tcpGame(t);
  // Seed the exact broken module 110 observed on live realm 1 role 1 and high-level attackers to win layers 1 & 2.
  const brokenBytes = Buffer.from(LIVE_BROKEN_FASHION_HEX, 'hex');
  game.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(110, serializedBinary(brokenBytes));
    model.state.modules.value = [...modules];
    for (const hero of model.heroInfo.hero_list ?? []) {
      hero.level = 80;
      hero.star = 6;
    }
  });

  const firstLogin = await login();
  const projectedFashion = codec.unpack('pb_fashion_data', firstLogin.get(110).value);
  assert.equal(projectedFashion.cur_id, 11);
  assert.equal(Number(projectedFashion.info_list.find(row => row.id === 11)?.lv ?? 0), 0);
  // Stored module 110 bytes remain unchanged on disk.
  const storedMod110 = new Map(game.store.read().state.modules.value).get(110);
  assert.equal(rawBinary(storedMod110).toString('hex'), LIVE_BROKEN_FASHION_HEX);

  const average = await request(1112);
  assert.equal(await decodeEtf(Buffer.from(average.data, 'base64')), 0);

  const members = game.store.read().heroInfo.hero_list.slice(0, 6)
    .map((hero, index) => ({ hero_id: hero.uid, loc: index + 1 }));
  const start = await request(201, challengeRequest(1, members));
  assert.equal(start.err, undefined, events.findLast(event => event.event === 'fight_rejected')?.message);
  const { report } = codec.unpack('pb_fight_response', Buffer.from(start.data, 'base64'));
  assert.equal(report.tid, String(FIRST_FIGHT));
  assert.equal(report.type, TOWER_TYPE);
  assert.equal(report.finish ?? false, false);
  assert.equal(report.team_count, 101);
  assert.equal(report.battle_list.length, 1);
  const battle = report.battle_list[0];
  const defenders = battle.fighter_list.filter(fighter => fighter.team === 2);
  assert.deepEqual(defenders.map(fighter => String(fighter.role)), FIRST_ENEMIES);
  assert.deepEqual(defenders.map(fighter => fighter.loc), [1, 2, 3, 4, 5, 6]);
  assert.ok(battle.action_list.length > 0);
  const preSettleLayer = codec.unpack('pb_peak_tower_data', (await login()).get(13).value).layer ?? 0;
  assert.equal(preSettleLayer, 0);

  const settle = codec.pack('pb_fight_settlement_request', { fight_type: TOWER_TYPE });
  const response = await request(207, settle);
  assert.equal(response.err, undefined);
  assert.equal((await request(207, settle)).data, response.data);
  const { stm } = codec.unpack('pb_fight_settlement_response', Buffer.from(response.data, 'base64'));
  assert.equal(stm.result ?? 0, 1);
  const back = codec.unpack('peak_tower_back', Buffer.from(stm.stm_data, 'base64'));
  assert.equal(back.peak_tower_data.layer ?? 0, 1);
  const loggedInTower = codec.unpack('pb_peak_tower_data', (await login()).get(13).value);
  assert.equal(loggedInTower.layer ?? 0, 1);

  // Layer 2 with STM_TYPE_SYNC (1) settles immediately in 201 and uses original layer 2 defenders.
  const syncStart = await request(201, challengeRequest(2, members, { fightTid: SECOND_FIGHT, stmType: 1 }));
  assert.equal(syncStart.err, undefined, events.findLast(event => event.event === 'fight_rejected')?.message);
  const syncRsp = codec.unpack('pb_fight_response', Buffer.from(syncStart.data, 'base64'));
  assert.equal(syncRsp.report.tid, String(SECOND_FIGHT));
  assert.equal(syncRsp.report.type, TOWER_TYPE);
  assert.equal(syncRsp.report.finish, true);
  const layer2Defenders = syncRsp.report.battle_list[0].fighter_list.filter(fighter => fighter.team === 2);
  assert.deepEqual(layer2Defenders.map(fighter => String(fighter.role)), SECOND_ENEMIES);
  const syncBack = codec.unpack('peak_tower_back', Buffer.from(syncRsp.stm.stm_data, 'base64'));
  assert.equal(syncBack.peak_tower_data.layer, 2);
  assert.ok((syncBack.res.changes ?? []).length > 0);
  const loggedInTower2 = codec.unpack('pb_peak_tower_data', (await login()).get(13).value);
  assert.equal(loggedInTower2.layer ?? 0, 2);
  const averageAfter = await request(1112);
  assert.equal(await decodeEtf(Buffer.from(averageAfter.data, 'base64')), 2);

  // Common task 16020001 requires layer 5: rejected at layer 2, claimable once at layer 5, persists in module 90 slot 2.
  const tooEarly = await request(9005, encodeEtfInteger(16020001));
  assert.equal(tooEarly.err?.err, 5);

  for (const layer of [3, 4, 5]) {
    const res = await request(201, challengeRequest(layer, members, { stmType: 1 }));
    assert.equal(res.err, undefined, events.findLast(event => event.event === 'fight_rejected')?.message);
  }
  const claim = await request(9005, encodeEtfInteger(16020001));
  assert.equal(claim.err, undefined, events.findLast(event => event.event === 'common_task_rejected')?.message);
  const claimBack = codec.unpack('common_receive_back', Buffer.from(claim.data, 'base64'));
  assert.equal(hasBit(Buffer.from(claimBack.common_task.receive_list, 'base64'), 1), true);
  assert.deepEqual(
    (claimBack.res.changes ?? []).map(c => [Number(c.tid), Number(c.diff_num)]),
    [[157002, 3000], [201500, 10000]]
  );
  // Duplicate claim rejected with 310; unreached layer-10 task 16020002 rejected with 5.
  assert.equal((await request(9005, encodeEtfInteger(16020001))).err?.err, 310);
  assert.equal((await request(9005, encodeEtfInteger(16020002))).err?.err, 5);

  // Relogin module 90 wire list order: [linear, 1201, 1602, 1202, 9001] -> slot 2 is group 1602.
  const mod90 = (await login()).get(90).value;
  const group1602 = codec.unpack('pb_common_task', mod90[2].value);
  assert.equal(hasBit(Buffer.from(group1602.receive_list, 'base64'), 1), true);
});
