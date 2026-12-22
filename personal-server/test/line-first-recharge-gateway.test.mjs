import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { binary, createGameCodec, decodeEtf, encodeEtf, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';
import { hasBit } from '../game/bit-block.mjs';
import { openFeatureIds } from '../game/feature-service.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';

const codec = createGameCodec();
const capturePath = new URL('../fixtures/login-modules.seed.json', import.meta.url);
const FIXED_NOW = Date.parse('2026-11-29T12:59:27Z');
const featureId = 1413;
const loginRequest = codec.pack('login', {
  server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: ''
});

test('linear first-recharge purchase synchronizes module 547 and exposes both activity commands', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-line-first-recharge-'));
  const databasePath = path.join(directory, 'game.sqlite');
  let clockNow = FIXED_NOW;
  const game = createLocalGame({
    databasePath,
    statePath: path.join(directory, 'absent.json'),
    capturePath,
    localWallet: true,
    missionFightPlayback: true,
    emptyRealm: true,
    launchProfileId: 'line-first-recharge-realm',
    serverOpenedAt: FIXED_NOW / 1000 - 86400,
    now: () => clockNow,
    random: () => 0.5,
    resolveSession: (uid, code) => uid === 'local-user' && code === 'test-session' ? { userId: uid } : null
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
  const parsed = parseServerChallenge(await next()), key = 'ClientKey1234567';
  send(Buffer.concat([
    Buffer.from(key),
    localAesBeforeFinal(parsed.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
    parsed.rawFlags,
    Buffer.from('1.55.090365')
  ]));
  const pushes = [];
  const request = async (type, seq, data) => {
    send(codec.pack('pb_c2s', { type, seq, data }));
    for (;;) {
      const frame = codec.unpack('pb_s2c', await next());
      if (frame.seq === seq) return frame;
      pushes.push(frame);
    }
  };
  const loginModules = async response => {
    const payload = await decodeEtf(Buffer.from(response.data, 'base64'));
    assert.equal(payload[0], 1);
    return new Map(payload[2].value);
  };
  const openLine = modules => openFeatureIds(
    codec.unpack('res_fun_open_login', Buffer.from(modules.get(3).value))
  ).has(featureId);

  const firstLogin = await loginModules(await request(909103, 1, loginRequest));
  assert.equal(openLine(firstLogin), false);
  const locked = await request(102101, 19, await encodeEtf([3101]));
  assert.equal(locked.err.err, 309);
  assert.equal(codec.unpack('pb_line_first_recharge', Buffer.from(firstLogin.get(547).value)).tid ?? '0', '0');
  assert.equal(Buffer.from(firstLogin.get(162).value).length, 0, 'fresh role has no captured mystery offers');
  assert.equal(Buffer.from(firstLogin.get(524).value).length, 0, 'fresh role has no captured energy burst');
  const courtyard = codec.unpack('pb_spirit_courtyard_login', Buffer.from(firstLogin.get(553).value));
  assert.equal(courtyard.role_info.entrust_task_list.length, 4);
  assert.ok(courtyard.role_info.entrust_task_list.every(task => task.role_id === '100001'));
  assert.ok(courtyard.role_info.land_list.some(land => land.id === '1'));
  const bonusDraw = codec.unpack('pb_bonus_draw_all', Buffer.from(firstLogin.get(546).value));
  assert.ok(bonusDraw.list.length > 0);
  assert.ok(bonusDraw.list.every(row => row.cur_pool === 1));
  const boss = codec.unpack('pb_world_boss_server', Buffer.from(firstLogin.get(164).value[0].value));
  assert.deepEqual(boss.damage_list, []);
  assert.deepEqual(boss.map_role_list, []);

  game.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const mission = modules.get(8);
    mission.value[0] = serializedBinary(codec.pack('pb_mission', { mission_id: '30202' }));
    model.state.modules.value = [...modules];
    model.role.level = 55;
    for (const hero of model.heroInfo.hero_list) hero.level = 55;
  });
  clockNow += 60000;
  const { fight: fightTid } = readMissionTables().sections.get(30203);
  const start = await request(201, 20, codec.pack('pb_fight_request', {
    fight_tid: fightTid, stm_type: 0, req: codec.pack('mission_fight_req', { mission_id: 30203 })
  }));
  assert.equal(start.err, undefined);
  assert.equal(codec.unpack('pb_fight_response', Buffer.from(start.data, 'base64')).stm.result, 1);
  const settle = await request(207, 21, codec.pack('pb_fight_settlement_request', { fight_type: 1 }));
  assert.equal(settle.err, undefined);
  assert.equal(game.store.read().role.level, 55, 'mission progress unlocks 1413 without a level-up');
  const opened = pushes.filter(frame => frame.type === 7201)
    .map(frame => codec.unpack('res_notify_fun_open', Buffer.from(frame.data, 'base64')))
    .filter(change => change.target_tid === featureId);
  assert.equal(opened.length, 1);
  const extra = opened[0].extra_ret_list.find(entry => entry.flag === featureId);
  assert.ok(extra, 'live unlock carries module 547');
  const unlocked = codec.unpack('pb_line_first_recharge', Buffer.from(extra.data, 'base64'));
  assert.equal(unlocked.tid, '31');
  assert.equal(unlocked.choose_tid, '3101');
  assert.equal(Number(unlocked.open_time), clockNow / 1000);
  assert.equal(Number(unlocked.end_time) - Number(unlocked.open_time), 28 * 86400);
  const confirmed = await request(7000, 23, await encodeEtf([featureId]));
  assert.equal(confirmed.err, undefined);
  const confirmation = codec.unpack('res_fun_open', Buffer.from(confirmed.data, 'base64'));
  const confirmedExtra = confirmation.extra_ret_list.find(entry => entry.flag === featureId);
  assert.deepEqual(codec.unpack('pb_line_first_recharge', Buffer.from(confirmedExtra.data, 'base64')), unlocked);
  const newLogin = await loginModules(await request(909103, 22, loginRequest));
  assert.equal(openLine(newLogin), true);
  assert.deepEqual(codec.unpack('pb_line_first_recharge', Buffer.from(newLogin.get(547).value)), unlocked);

  game.wallet.credit({ account_id: 'local-user', amount_cents: 5000, request_id: 'line-gateway-credit' });
  const rechargeBefore = Number(codec.unpack('res_recharge_login', rawBinary(new Map(game.store.state().modules.value).get(19))).total_amount ?? 0);

  send(codec.pack('pb_c2s', { type: 16004, seq: 2, data: await encodeEtf([600078, binary(Buffer.from('[]')), 0]) }));
  const purchaseFrames = [];
  while (!purchaseFrames.some(frame => frame.seq === 2)) purchaseFrames.push(codec.unpack('pb_s2c', await next()));
  assert.equal(purchaseFrames.find(frame => frame.seq === 2)?.err, undefined);
  const charged = purchaseFrames.find(frame => frame.seq === 2);
  assert.ok(charged);
  const purchased = codec.unpack('res_recharge_success', Buffer.from(charged.data, 'base64'));
  assert.equal(purchased.recharge_id, 600078);
  assert.equal(purchased.res.changes.find(change => String(change.tid) === '5040201').diff_num, '1');
  const lineInfo = codec.unpack('pb_line_first_recharge', Buffer.from(purchased.extra_ret_list.find(entry => entry.flag === 99).data, 'base64'));
  assert.equal(String(lineInfo.tid), '32');
  assert.equal(String(lineInfo.choose_tid), '3102');
  assert.deepEqual(lineInfo.buy_list.map(entry => String(entry.tid)), ['31']);
  const notification = purchaseFrames.find(frame => frame.type === 1900);
  assert.ok(notification);

  const storedLineInfo = codec.unpack('pb_line_first_recharge', rawBinary(new Map(game.store.state().modules.value).get(547)));
  assert.deepEqual(storedLineInfo.buy_list.map(entry => String(entry.tid)), ['31']);
  assert.equal(String(storedLineInfo.tid), '32');
  const rechargeAfter = Number(codec.unpack('res_recharge_login', rawBinary(new Map(game.store.state().modules.value).get(19))).total_amount ?? 0);
  assert.equal(rechargeAfter - rechargeBefore, 600);

  const choose = await request(102101, 3, await encodeEtf([3102]));
  assert.equal(choose.err, undefined);
  const chosen = codec.unpack('pb_line_first_recharge', Buffer.from(choose.data, 'base64'));
  assert.equal(String(chosen.choose_tid), '3102');

  // Simulate an order from before purchase-state synchronization was deployed.
  game.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const stale = codec.unpack('pb_line_first_recharge', rawBinary(modules.get(547)));
    stale.tid = 31;
    stale.choose_tid = 3101;
    stale.buy_list = [];
    modules.set(547, serializedBinary(codec.pack('pb_line_first_recharge', stale)));
    model.state.modules.value = [...modules];
  });
  const relogin = await loginModules(await request(909103, 4, loginRequest));
  const restoredModule = relogin.get(547);
  const restored = codec.unpack('pb_line_first_recharge', Buffer.from(restoredModule.value));
  assert.equal(String(restored.tid), '32');
  assert.deepEqual(restored.buy_list.map(entry => String(entry.tid)), ['31']);

  clockNow += 86400000;
  const claimed = await request(102102, 5, await encodeEtf([31, 1]));
  assert.equal(claimed.err, undefined);
  const claimResponse = codec.unpack('pb_line_first_recharge_rev_back', Buffer.from(claimed.data, 'base64'));
  assert.ok(hasBit(Buffer.from(claimResponse.buy_info.rev_bin, 'base64'), 1));

  const balanceBeforeRetry = game.store.inspect(db => db.prepare('SELECT balance_cents FROM local_wallets WHERE role_id=?').get(game.store.currentRoleId()).balance_cents);
  const repeated = await request(16004, 6, await encodeEtf([600078, binary(Buffer.from('[]')), 0]));
  assert.equal(repeated.err.err, 5);
  game.store.inspect(db => {
    assert.equal(db.prepare('SELECT count(*) n FROM recharge_orders WHERE product_id=600078').get().n, 1);
    assert.equal(db.prepare('SELECT balance_cents FROM local_wallets WHERE role_id=?').get(game.store.currentRoleId()).balance_cents, balanceBeforeRetry);
  });
});
