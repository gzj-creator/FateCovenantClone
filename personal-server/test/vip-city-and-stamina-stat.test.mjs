import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, encodeEtf, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createLocalGame } from '../local-game.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { consumeResources } from '../game/resources.mjs';
import { statisticTaskProgress } from '../game/task-statistics.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const BASE_MS = Date.parse('2026-12-06T02:00:00Z');

function createGame(directory, { now = () => BASE_MS, localWallet = true } = {}) {
  return createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: Math.floor(Date.parse('2026-11-21T05:00:00+08:00') / 1000),
    localWallet,
    now
  });
}

async function connectClient(t, instance) {
  const address = await instance.listen(0);
  const socket = net.connect(address.port, '127.0.0.1');
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 2 * 1024 * 1024 });
  const queue = [];
  const waiters = [];
  const pushes = [];
  socket.on('data', chunk => {
    for (const data of decoder.push(chunk)) {
      const msg = codec.unpack('pb_s2c', data);
      if (Number(msg.seq ?? 0) === 0) {
        pushes.push(msg);
        continue;
      }
      if (waiters.length) waiters.shift()(msg);
      else queue.push(msg);
    }
  });
  const nextRaw = () => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Gateway handshake timeout')), 5000);
    const onData = chunk => {
      for (const data of decoder.push(chunk)) {
        clearTimeout(timer);
        socket.off('data', onData);
        resolve(data);
        return;
      }
    };
    socket.on('data', onData);
  });
  const nextReply = () => (queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Gateway response timeout')), 5000);
    waiters.push(msg => { clearTimeout(timer); resolve(msg); });
  }));
  t.after(() => socket.destroy());
  await once(socket, 'connect');

  // Perform handshake before attaching pb_s2c listener
  socket.removeAllListeners('data');
  socket.write(encodeGameFrame(Buffer.from('verify')));
  const challenge = parseServerChallenge(await nextRaw());
  const key = 'ClientKey1234567';
  socket.write(encodeGameFrame(Buffer.concat([
    Buffer.from(key),
    localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
    challenge.rawFlags,
    Buffer.from('1.55.090365')
  ])));

  socket.on('data', chunk => {
    for (const data of decoder.push(chunk)) {
      const msg = codec.unpack('pb_s2c', data);
      if (Number(msg.seq ?? 0) === 0) {
        pushes.push(msg);
        continue;
      }
      if (waiters.length) waiters.shift()(msg);
      else queue.push(msg);
    }
  });

  let seq = 0;
  const request = async (type, data) => {
    socket.write(encodeGameFrame(codec.pack('pb_c2s', { type, seq: ++seq, data })));
    return nextReply();
  };
  const login = await request(909103, codec.pack('login', {
    server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: ''
  }));
  const loginTuple = await decodeEtf(Buffer.from(login.data, 'base64'));
  assert.equal(loginTuple[0], 1);
  return { request, pushes, loginTuple };
}

test('VIP city recharge score (1001900) backfill, 82701 rebuild, special_award, and persistence', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-vip-city-'));
  let now = BASE_MS;
  let instance = createGame(directory, { now: () => now });
  t.after(async () => {
    if (instance) await instance.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  // Seed legacy recharge total_amount = 2,962,200 cents (29,622 yuan) with 0 of item 1001900
  instance.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const login = codec.unpack('res_recharge_login', rawBinary(modules.get(19)));
    login.total_amount = 2962200;
    modules.set(19, serializedBinary(codec.pack('res_recharge_login', login)));
    model.state.modules.value = [...modules];
    model.resources.delete('1001900');
  });

  // Reopen server so startup repair backfills 29,622 of 1001900 idempotently
  await instance.close();
  instance = createGame(directory, { now: () => now });

  const ownedAfterRepair = instance.store.transaction(model => Number(model.resources.get('1001900')?.num ?? 0));
  assert.equal(ownedAfterRepair, 29622, 'legacy recharge total_amount must backfill 1001900 at 1 point per yuan');

  // Reopen a second time to verify startup repair is idempotent
  await instance.close();
  instance = createGame(directory, { now: () => now });
  assert.equal(instance.store.transaction(model => Number(model.resources.get('1001900')?.num ?? 0)), 29622);

  const { request } = await connectClient(t, instance);

  // Cannot skip 1001 and rebuild 1002 first
  const skipReply = await request(82701, await encodeEtf(1002));
  assert.equal(skipReply.err?.err, 309);

  // Rebuild 1001 (Level 11, cost 2000 of 1001900)
  const rebuild1001 = await request(82701, await encodeEtf(1001));
  assert.equal(rebuild1001.err, undefined);
  const res1001 = codec.unpack('pb_res_to_client', Buffer.from(rebuild1001.data, 'base64'));
  const scoreChange1 = res1001.changes.find(c => String(c.tid) === '1001900');
  assert.equal(scoreChange1?.diff_num, '-2000');
  assert.equal(scoreChange1?.new_num, '27622');
  assert.ok(res1001.changes.some(c => String(c.tid) === '300210' && c.diff_num === '1'));

  // Duplicate 1001 rejected with 310
  const dup1001 = await request(82701, await encodeEtf(1001));
  assert.equal(dup1001.err?.err, 310);

  // Rebuild 1002 (Level 12, cost 3000 of 1001900, includes special_award [408002, 1])
  const rebuild1002 = await request(82701, await encodeEtf(1002));
  assert.equal(rebuild1002.err, undefined);
  const res1002 = codec.unpack('pb_res_to_client', Buffer.from(rebuild1002.data, 'base64'));
  const scoreChange2 = res1002.changes.find(c => String(c.tid) === '1001900');
  assert.equal(scoreChange2?.diff_num, '-3000');
  assert.equal(scoreChange2?.new_num, '24622');
  assert.ok(res1002.changes.some(c => String(c.tid) === '408002' && c.diff_num === '1'), 'special_award must be granted');

  // Reopen DB: repair must account for spent 5000 points and NOT re-grant them, and module 25001 persists
  await instance.close();
  instance = createGame(directory, { now: () => now });
  assert.equal(instance.store.transaction(model => Number(model.resources.get('1001900')?.num ?? 0)), 24622);
  const { loginTuple } = await connectClient(t, instance);
  const loginModules = new Map(loginTuple[2].value);
  const cityData = codec.unpack('pb_vip_city_data', Buffer.from(loginModules.get(25001).value));
  assert.deepEqual(cityData.city_list, [{ tid: 1, build_index: 2 }]);
});

test('stamina consumption updates CountStatistics slot 40 (10001290000), pushes 2000, and completes LinearTask 10002', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-stamina-stat-'));
  const now = BASE_MS;
  const instance = createGame(directory, { now: () => now });
  t.after(async () => {
    await instance.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  // Ensure role has stamina and clear slot 40 & 62 so progress starts at 0
  instance.store.transaction(model => {
    const energy = model.resources.get('100012900');
    assert.ok(energy, 'seeded role must have stamina resource');
    energy.num = '100';
    energy.produce_time = Math.floor(now / 1000);
    const modules = new Map(model.state.modules.value);
    const mod21 = modules.get(21);
    const roleStats = [...tables.CountStatistics.values()].filter(r => !r.custom_login && Number(r.type) === 0);
    for (const statTid of [40, 62]) {
      const idx = roleStats.findIndex(r => Number(r.tid) === statTid);
      if (idx >= 0 && mod21.value[idx + 1]) {
        mod21.value[idx + 1] = serializedBinary(codec.pack('pb_count_statics_data', { list: [] }));
      }
    }
    modules.set(21, mod21);
    model.state.modules.value = [...modules];
  });

  const { request, pushes } = await connectClient(t, instance);

  // LinearTask 10002 (task_type 8301, target_count 10) cannot be claimed at 0/10
  const beforeReply = await request(9010, await encodeEtf(10002));
  assert.equal(beforeReply.err?.err, 5);

  // Consume 10 stamina via consumeResources (same path used by battles & sweeps)
  pushes.length = 0;
  instance.store.transaction(model => {
    consumeResources(model, [[100012900, 10]], 301, { codec, tables, now });
    const progress8301 = statisticTaskProgress({
      model,
      typeConfig: tables.TaskType.get(8301),
      codec,
      gameTables: tables,
      label: 'stamina-8301'
    });
    const progress1203 = statisticTaskProgress({
      model,
      typeConfig: tables.TaskType.get(1203),
      codec,
      gameTables: tables,
      label: 'stamina-1203'
    });
    assert.equal(progress8301, 10, 'CountStatistics 40 (10001290000) must accumulate stamina spent');
    assert.equal(progress1203, 10, 'CountStatistics 62 (1) must still accumulate stamina spent');
  });

  // Give the TCP socket a tick to receive the 2000 push frames
  await new Promise(resolve => setTimeout(resolve, 100));
  const statPushes = pushes
    .filter(p => Number(p.type) === 2000)
    .flatMap(p => codec.unpack('pb_count_statics_send_list', Buffer.from(p.data, 'base64')).data_list ?? []);
  assert.ok(statPushes.some(entry => Number(entry.stat_tid) === 40 && entry.expand_id_list.map(String).includes('10001290000')),
    'gateway must push 2000 count statistics update for stat_tid=40');

  // Now LinearTask 10002 (今日消耗10点体力) can be claimed!
  const afterReply = await request(9010, await encodeEtf(10002));
  assert.equal(afterReply.err, undefined);
});
