import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, encodeEtf, serializedBinary } from '../protocol/game-codec.mjs';
import { createWorldBossService, WORLD_BOSS_FEATURE_ID, WORLD_BOSS_MODULE_ID } from '../game/world-boss-service.mjs';
import { openFeatureIds } from '../game/feature-service.mjs';
import { hasBit } from '../game/bit-block.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const DAY_MS = 86400 * 1000;

async function connectTcp(game, t, port, events = []) {
  const listenPort = port ?? (await game.listen(0)).port;
  const socket = net.connect(listenPort, '127.0.0.1');
  t.after(() => socket.destroy());
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 });
  const queue = [];
  const waiters = [];
  socket.on('data', chunk => {
    for (const payload of decoder.push(chunk)) {
      if (waiters.length) waiters.shift()(payload);
      else queue.push(payload);
    }
  });
  const next = (label = 'frame') => queue.length
    ? Promise.resolve(queue.shift())
    : new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`WorldBoss TCP timeout on ${label}; events=${JSON.stringify(events.slice(-8))}`)), 2500);
      waiters.push(payload => { clearTimeout(timer); resolve(payload); });
    });
  const sendRaw = bytes => socket.write(encodeGameFrame(bytes));
  await once(socket, 'connect');
  sendRaw(Buffer.from('verify'));
  const challenge = parseServerChallenge(await next('challenge'));
  const key = 'ClientKey1234567';
  sendRaw(Buffer.concat([
    Buffer.from(key),
    localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
    challenge.rawFlags,
    Buffer.from('1.55.090365')
  ]));

  const send = (type, seq, data = Buffer.alloc(0)) => {
    sendRaw(codec.pack('pb_c2s', { type, seq, data }));
  };
  const request = async (type, seq, data = Buffer.alloc(0)) => {
    send(type, seq, data);
    return codec.unpack('pb_s2c', await next(`type=${type},seq=${seq}`));
  };
  return { socket, send, request, queue, port: listenPort };
}

test('WorldBoss schedule matches WorldBossMgr.GetBossSplitIdx, open_date and 4-day auto_loop_day', () => {
  const newServerOpen = 1795852476; // 2026-11-28T15:54:36+08:00 (>= boss_cut_time 1748379600 -> splitIdx 1)
  const oldServerOpen = 1740000000; // 2025-02-20T05:20:00+08:00 (< boss_cut_time 1748379600 -> splitIdx 0)
  const baseDayMs = new Date('2026-11-28T16:00:00+08:00').getTime();

  const fixture = { store: { inspect() {} } };
  const newSvc = createWorldBossService({ store: fixture.store, codec, gameTables: tables, serverOpenedAt: newServerOpen });
  assert.equal(newSvc.resolveSchedule(baseDayMs).boss.tid, 1);
  assert.equal(newSvc.resolveSchedule(baseDayMs).refreshDay, 1);
  assert.equal(newSvc.resolveSchedule(baseDayMs + 1 * DAY_MS).boss.tid, 1);
  assert.equal(newSvc.resolveSchedule(baseDayMs + 2 * DAY_MS).boss.tid, 2);
  assert.equal(newSvc.resolveSchedule(baseDayMs + 2 * DAY_MS).refreshDay, 3);
  // Realm-1 Day 9 (2026-12-06): Boss 3 (open_date=[7,7], refresh_day=7)
  const day9 = newSvc.resolveSchedule(baseDayMs + 8 * DAY_MS);
  assert.equal(day9.day, 9);
  assert.equal(day9.boss.tid, 3);
  assert.equal(day9.refreshDay, 7);
  // Day 91 -> Boss 24 (refresh_day=91); Day 95 -> Boss 24 auto-loop (refresh_day=95)
  const day91 = newSvc.resolveSchedule(baseDayMs + 90 * DAY_MS);
  assert.equal(day91.boss.tid, 24);
  assert.equal(day91.refreshDay, 91);
  const day95 = newSvc.resolveSchedule(baseDayMs + 94 * DAY_MS);
  assert.equal(day95.boss.tid, 24);
  assert.equal(day95.refreshDay, 95);

  const oldBaseMs = oldServerOpen * 1000 + 3600 * 1000;
  const oldSvc = createWorldBossService({ store: fixture.store, codec, gameTables: tables, serverOpenedAt: oldServerOpen });
  assert.equal(oldSvc.resolveSchedule(oldBaseMs).boss, null, 'old server Day 1 precedes first_boss_day=2');
  assert.equal(oldSvc.resolveSchedule(oldBaseMs + 1 * DAY_MS).boss.tid, 1);
  assert.equal(oldSvc.resolveSchedule(oldBaseMs + 1 * DAY_MS).refreshDay, 2);
  assert.equal(oldSvc.resolveSchedule(oldBaseMs + 2 * DAY_MS).boss.tid, 2);
  assert.equal(oldSvc.resolveSchedule(oldBaseMs + 2 * DAY_MS).refreshDay, 3);
});

test('WorldBoss 91801/91802 succeed before 8-10 without 309, FunOpen 1224 opens at 80210 with extraData and module 164 syncs', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-wb-tcp-'));
  const serverOpenedAt = 1795852476; // 2026-11-28 (realm-1)
  const day9Now = new Date('2026-12-06T18:50:00+08:00').getTime(); // Day 9
  const events = [];
  const game = createLocalGame({
    databasePath: path.join(dir, 'game.sqlite'),
    statePath: path.join(dir, 'legacy.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    emptyRealm: true,
    launchProfileId: 'wb-test-realm-1',
    serverOpenedAt,
    activityWindowAnchor: 1792789200,
    serverName: '命运一服',
    roleName: '命运旅者',
    now: () => day9Now,
    resolveSession: () => ({ userId: 'wb-wire-test' }),
    logger: e => events.push(e)
  });
  t.after(async () => {
    await game.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const conn = await connectTcp(game, t, undefined, events);

  const loginReq = codec.pack('login', {
    server_id: 1,
    channel_uid: 'wb-wire-test',
    verify_code: 'test-session',
    channel_extra: ''
  });

  // First login: starter role before 8-10
  const login1 = await conn.request(909103, 1, loginReq);
  assert.equal(login1.err, undefined);
  const login1Etf = await decodeEtf(Buffer.from(login1.data, 'base64'));
  assert.equal(login1Etf[0], 1);
  const modMap1 = new Map(login1Etf[2].value);
  const open1 = openFeatureIds(codec.unpack('res_fun_open_login', Buffer.from(modMap1.get(3).value)));
  assert.equal(open1.has(WORLD_BOSS_FEATURE_ID), false, 'FunOpen 1224 must stay closed before 8-10');

  const mod164Before = modMap1.get(WORLD_BOSS_MODULE_ID);
  assert.equal(mod164Before.value.length, 2, 'module 164 must carry [pb_world_boss_server, pb_world_boss_person]');
  const srvBefore = codec.unpack('pb_world_boss_server', Buffer.from(mod164Before.value[0].value));
  assert.equal(srvBefore.cur_boss.tid, 3);
  assert.equal(String(srvBefore.cur_boss.refresh_day), '7');
  assert.equal(Boolean(srvBefore.is_close), false);
  const personBefore = codec.unpack('pb_world_boss_person', Buffer.from(mod164Before.value[1].value));
  assert.equal(String(personBefore.attach_skill ?? '0'), '0');

  // Advance mission to 80205 (8-5): still below 80210 (matching live role_id=1)
  game.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const mod8 = modules.get(8);
    mod8.value[0] = serializedBinary(codec.pack('pb_mission', { mission_id: '80205' }));
    model.state.modules.value = [...modules];
  });

  // 7000 [1224] must be denied at 80205
  const denyOpen = await conn.request(7000, 2, await encodeEtf([WORLD_BOSS_FEATURE_ID]));
  assert.equal(denyOpen.err, undefined);
  const denyBody = codec.unpack('res_fun_open', Buffer.from(denyOpen.data, 'base64'));
  assert.deepEqual(denyBody.fail_id_list, [WORLD_BOSS_FEATURE_ID]);

  // Clicking WorldBoss (91801 enter / 91802 leave) MUST succeed without 309 even before 8-10!
  const enter1 = await conn.request(91801, 3, await encodeEtf([]));
  assert.equal(enter1.err, undefined, '91801 enter_map must not return 309 before FunOpen 1224');
  const enterMap = codec.unpack('pb_world_boss_server', Buffer.from(enter1.data, 'base64'));
  assert.equal(enterMap.cur_boss.tid, 3);
  assert.equal(String(enterMap.cur_boss.refresh_day), '7');
  assert.equal(String(enterMap.cur_boss.alive_day), '2');
  assert.equal(Boolean(enterMap.is_close), false);
  assert.deepEqual(enterMap.map_role_list.map(String), ['100001']);

  // Leave map (91802) must return an empty ACK frame without 309 (prevents 7s client RPC timeout).
  const leaveRes = await conn.request(91802, 4, await encodeEtf([]));
  assert.equal(leaveRes.err, undefined, '91802 leave_map must succeed with an empty ACK frame');
  assert.equal(Buffer.from(leaveRes.data ?? '', 'base64').length, 0);

  // Reward commands 91803/91805 MUST still require FunOpen 1224 (309)!
  const gated91803 = await conn.request(91803, 5, await encodeEtf([]));
  assert.equal(gated91803.err?.err, 309);
  const gated91805 = await conn.request(91805, 6, codec.pack('pb_world_boss_achieve_reward_req', { tid_list: [1] }));
  assert.equal(gated91805.err?.err, 309);

  // Clear 8-10 (80210): 7000 [1224] must succeed and carry extra_ret_list[flag=1224]
  game.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const mod8 = modules.get(8);
    mod8.value[0] = serializedBinary(codec.pack('pb_mission', { mission_id: '80210' }));
    model.state.modules.value = [...modules];
  });
  const allowOpen = await conn.request(7000, 7, await encodeEtf([WORLD_BOSS_FEATURE_ID]));
  assert.equal(allowOpen.err, undefined);
  const allowBody = codec.unpack('res_fun_open', Buffer.from(allowOpen.data, 'base64'));
  assert.deepEqual(allowBody.fail_id_list ?? [], []);
  const extra1224 = (allowBody.extra_ret_list ?? []).find(item => Number(item.flag) === WORLD_BOSS_FEATURE_ID);
  assert.ok(extra1224?.data?.length, '7000 [1224] must include pb_world_boss_server in extra_ret_list');
  assert.equal(codec.unpack('pb_world_boss_server', Buffer.from(extra1224.data, 'base64')).cur_boss.tid, 3);

  // Now 91804/91805 are unlocked; record damage, claim achievement 1, verify raw BitBlock in module 164 on relogin
  createWorldBossService({ store: game.store, codec, gameTables: tables, serverOpenedAt, now: () => day9Now }).recordDamage(100001, 100000);
  const hist = await conn.request(91804, 8, await encodeEtf([]));
  assert.equal(hist.err, undefined);
  assert.equal(codec.unpack('pb_world_boss_history_rank', Buffer.from(hist.data, 'base64')).rank_list.length, 1);

  const ach = await conn.request(91805, 9, codec.pack('pb_world_boss_achieve_reward_req', { tid_list: [1] }));
  assert.equal(ach.err, undefined);

  const conn2 = await connectTcp(game, t, conn.port, events);
  const login2 = await conn2.request(909103, 1, loginReq);
  assert.equal(login2.err, undefined);
  const login2Etf = await decodeEtf(Buffer.from(login2.data, 'base64'));
  const modMap2 = new Map(login2Etf[2].value);
  const open2 = openFeatureIds(codec.unpack('res_fun_open_login', Buffer.from(modMap2.get(3).value)));
  assert.equal(open2.has(WORLD_BOSS_FEATURE_ID), true);
  const person2 = codec.unpack('pb_world_boss_person', Buffer.from(modMap2.get(WORLD_BOSS_MODULE_ID).value[1].value));
  assert.equal(String(person2.history_max_damage), '100000');
  assert.equal(hasBit(Buffer.from(person2.achievements, 'base64'), 1), true, 'achievement bit 1 must be raw Core.BitBlock');
});
