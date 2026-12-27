import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, encodeEtf, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';
import { openFeatureIds } from '../game/feature-service.mjs';
import { hasBit } from '../game/bit-block.mjs';
import { grantResources } from '../game/resources.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { decodeModuleLoginBlocks } from '../game/relic-divine-login.mjs';

const codec = createGameCodec();
const OPENED_AT = 1795852476;
const DAY_SECONDS = 86400;
const FIRST_DAY_START = Date.parse('2026-11-28T05:00:00+08:00') / 1000;
const FIRST_WEEK_IDS = new Set([46001, 46002, 46003, 46004]);
const moduleBytes = entry => Buffer.isBuffer(entry.value) ? entry.value : rawBinary(entry);

async function connect(address, sockets) {
  const socket = net.connect(address.port, '127.0.0.1');
  sockets.push(socket);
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
  const challenge = parseServerChallenge(await next()), key = 'ClientKey1234567';
  send(Buffer.concat([
    Buffer.from(key),
    localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
    challenge.rawFlags,
    Buffer.from('1.55.090365')
  ]));
  return async (type, seq, data) => {
    send(codec.pack('pb_c2s', { type, seq, data }));
    return codec.unpack('pb_s2c', await next());
  };
}

async function loginModules(request, accountId) {
  const login = await request(909103, 1, codec.pack('login', {
    server_id: 1, channel_uid: accountId, verify_code: 'test-session', channel_extra: ''
  }));
  assert.equal(login.err, undefined);
  const decodedLogin = await decodeEtf(Buffer.from(login.data, 'base64'));
  return new Map(decodedLogin[2].value.map(entry => {
    const pair = Array.isArray(entry) ? entry : entry.value;
    return [Number(pair[0]), pair[1]];
  }));
}

function assertFirstWeekLogin(modules, expectedId, start, { claimed = false, purchased = false } = {}) {
  const activity = codec.unpack('pb_act_login', moduleBytes(modules.get(92)));
  const rows = activity.act_list.filter(row => FIRST_WEEK_IDS.has(Number(row.state_data.act_id)));
  assert.deepEqual(rows.map(row => row.state_data.act_id), expectedId ? [expectedId] : []);
  const frame = codec.unpack('pb_act_server_data', moduleBytes(modules.get(183).value[1]));
  const stages = frame.act_stage_list.filter(row => FIRST_WEEK_IDS.has(Number(row.act_id)));
  assert.deepEqual(stages.map(row => row.act_id), expectedId ? [expectedId] : []);
  assert.ok(modules.has(92027));
  if (!expectedId) return;
  const entry = rows[0];
  assert.equal(entry.state_data.cur_state_id, 50);
  assert.deepEqual(entry.state_data.history_time, [{ state_id: 50, enter_time: String(start) }]);
  assert.equal(activity.act_pause_list.includes(expectedId), false);
  const [payload, ...extra] = decodeModuleLoginBlocks(entry.module_login_data);
  assert.notEqual(payload, undefined);
  assert.equal(extra.length, 0);
  assert.deepEqual(payload, moduleBytes(modules.get(92027)));
  const info = codec.unpack('pb_first_week_goal', payload);
  assert.equal(hasBit(Buffer.from(info.task_award ?? '', 'base64'), 101), claimed);
  assert.deepEqual(info.buy_limit_info.buy_num_list, purchased ? [{ recharge_id: 300022, buy_num: 1 }] : []);
  const player = codec.unpack('pb_act_role_login', moduleBytes(modules.get(183).value[0]));
  const stageInfo = player.data_list.find(row => row.act_stage.act_id === expectedId);
  assert.equal(stageInfo?.act_stage.start_time, String(start));
  assert.equal(stages[0].start_time, String(start));
  assert.equal(stages[0].end_time, String(start + 7 * DAY_SECONDS));
  assert.equal(Boolean(stages[0].is_pause), false);
}

test('first-week goal login follows realm days 1, 2 and 8 and keeps 67004/67005 claims role-specific', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-first-week-goal-gateway-'));
  t.mock.timers.enable({ apis: ['Date'], now: (OPENED_AT + 2 * 3600) * 1000 });
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    resolveSession: (uid, code) => code === 'test-session' ? { userId: uid } : null,
    serverOpenedAt: OPENED_AT,
    launchProfileId: 'test-first-week-goal',
    emptyRealm: true,
    localWallet: true
  });
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await game.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const address = await game.listen(0);
  const dayOne = await connect(address, sockets);
  const initialModules = await loginModules(dayOne, 'day-one');
  assertFirstWeekLogin(initialModules, null);
  assert.equal(openFeatureIds(codec.unpack('res_fun_open_login', moduleBytes(initialModules.get(3)))).has(1030), false);
  const dayOneRoleId = game.store.roleForAccount('day-one');
  assert.equal(game.store.read(dayOneRoleId).state.createdAt, OPENED_AT + 2 * 3600);
  const locked = await dayOne(67005, 2, await encodeEtf([501, 1101]));
  assert.equal(locked.err?.err, 5);
  const giftRequest = id => codec.pack('pb_recharge_buy_or_rev_req', { recharge_id: id, buy_num: 1, extra_param: '[]' });
  assert.equal((await dayOne(16005, 9, giftRequest(300022))).err?.err, 5);
  const premature = await dayOne(7000, 3, await encodeEtf([1030]));
  assert.deepEqual(codec.unpack('res_fun_open', Buffer.from(premature.data, 'base64')).fail_id_list, [1030]);
  const prematureEntry = await dayOne(53001, 4, await encodeEtf([46003]));
  assert.deepEqual(codec.unpack('pb_act_state_change_back', Buffer.from(prematureEntry.data ?? '', 'base64')).change_back_data, []);

  game.store.runWithRole(dayOneRoleId, () => game.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const mission = modules.get(8);
    mission.value[0] = serializedBinary(codec.pack('pb_mission', { mission_id: '30203' }));
    model.state.modules.value = [...modules];
    grantResources(model, [[101500, 1000]], readGameTables(), { codec });
  }));
  const unlocked = await dayOne(7000, 5, await encodeEtf([1030]));
  assert.equal(unlocked.err, undefined);
  assert.deepEqual(codec.unpack('res_fun_open', Buffer.from(unlocked.data, 'base64')).fail_id_list, []);
  const entered = await dayOne(53001, 6, await encodeEtf([46003]));
  assert.equal(entered.err, undefined);
  const change = codec.unpack('pb_act_state_change_back', Buffer.from(entered.data, 'base64')).change_back_data[0];
  assert.equal(change?.id, 46003);
  assert.equal(change.exit_state ?? 0, 0);
  assert.equal(change.enter_state, 50);
  assert.equal(change.enter_time, FIRST_DAY_START);
  const info = codec.unpack('pb_first_week_goal', Buffer.from(change.module_enter_data, 'base64'));
  assert.ok(info);
  assert.equal(hasBit(Buffer.from(info.task_award ?? '', 'base64'), 101), false);

  const redundantEntry = await dayOne(53001, 7, await encodeEtf([46003]));
  assert.deepEqual(codec.unpack('pb_act_state_change_back', Buffer.from(redundantEntry.data ?? '', 'base64')).change_back_data, []);

  const claimed = await dayOne(67005, 8, await encodeEtf([501, 1101]));
  assert.equal(claimed.err, undefined);
  const response = codec.unpack('pb_first_week_goal_back', Buffer.from(claimed.data, 'base64'));
  assert.equal(hasBit(Buffer.from(response.info.task_award, 'base64'), 101), true);
  assert.equal(response.res.changes.find(row => row.tid === '1901900').diff_num, '5');

  assert.equal((await dayOne(16005, 10, giftRequest(300023))).err?.err, 5);
  const gift = await dayOne(16005, 11, giftRequest(300022));
  assert.equal(gift.err, undefined);
  const giftResponse = codec.unpack('res_buy_or_Rev_gift', Buffer.from(gift.data, 'base64'));
  assert.equal(giftResponse.res.changes.find(row => row.tid === '101500').diff_num, '-500');
  assert.equal(giftResponse.res.changes.find(row => row.tid === '17002').diff_num, '2000');
  const giftExtra = giftResponse.extra_ret_list.find(row => row.flag === 38);
  const giftState = codec.unpack('pb_first_week_goal', Buffer.from(giftExtra.data, 'base64'));
  assert.deepEqual(giftState.buy_limit_info.buy_num_list, [{ recharge_id: 300022, buy_num: 1 }]);
  assert.equal(hasBit(Buffer.from(giftState.task_award, 'base64'), 101), true);
  assert.equal((await dayOne(16005, 12, giftRequest(300022))).err?.err, 16016);
  assert.equal(game.store.read(dayOneRoleId).resources.get('101500').num, '500');

  t.mock.timers.setTime((FIRST_DAY_START + DAY_SECONDS + 3600) * 1000);
  const dayTwo = await connect(address, sockets);
  assertFirstWeekLogin(await loginModules(dayTwo, 'day-one'), 46003, FIRST_DAY_START, { claimed: true, purchased: true });
  const repeated = await dayTwo(67005, 2, await encodeEtf([501, 1101]));
  assert.equal(repeated.err.err, 310);
  const gated = await dayTwo(67004, 3, await encodeEtf([501, 0]));
  assert.equal(gated.err.err, 5);

  const lateRole = await connect(address, sockets);
  assertFirstWeekLogin(await loginModules(lateRole, 'day-two'), null);
  const lateRoleId = game.store.roleForAccount('day-two');
  assert.equal(game.store.read(lateRoleId).state.createdAt, Date.now() / 1000);
  game.store.runWithRole(lateRoleId, () => game.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.get(8).value[0] = serializedBinary(codec.pack('pb_mission', { mission_id: '30203' }));
    model.state.modules.value = [...modules];
  }));
  const lateRoleRelog = await connect(address, sockets);
  assertFirstWeekLogin(await loginModules(lateRoleRelog, 'day-two'), 46003, FIRST_DAY_START);

  const dayEightStart = FIRST_DAY_START + 7 * DAY_SECONDS;
  t.mock.timers.setTime(dayEightStart * 1000);
  const transition = await dayTwo(53001, 4, await encodeEtf([46003, 46002]));
  const changes = codec.unpack('pb_act_state_change_back', Buffer.from(transition.data, 'base64')).change_back_data;
  assert.deepEqual(changes.map(change => [change.id, change.exit_state ?? 0, change.enter_state]),
    [[46003, 50, 99], [46002, 0, 50]]);
  assert.ok(codec.unpack('pb_first_week_goal_back', Buffer.from(changes[0].module_exit_data, 'base64')).info);
  const secondWeekInfo = codec.unpack('pb_first_week_goal', Buffer.from(changes[1].module_enter_data, 'base64'));
  assert.deepEqual(secondWeekInfo.buy_limit_info.buy_num_list, []);
  assert.equal(hasBit(Buffer.from(secondWeekInfo.task_award ?? '', 'base64'), 101), false);
  const dayEight = await connect(address, sockets);
  assertFirstWeekLogin(await loginModules(dayEight, 'day-one'), 46002, dayEightStart);

  t.mock.timers.setTime((FIRST_DAY_START + 14 * DAY_SECONDS) * 1000);
  const dayFifteen = await connect(address, sockets);
  assertFirstWeekLogin(await loginModules(dayFifteen, 'day-one'), null);
  const expired = await dayFifteen(67005, 2, await encodeEtf([201, 2101]));
  assert.equal(expired.err.err, 5);
});

test('clearing 30203 mid-session pushes both 7201 FunOpen 1030 and 3301 FirstWeekGoal enter data', { timeout: 30000 }, async t => {
  t.mock.timers.enable({ apis: ['Date'], now: (OPENED_AT + 2 * 3600) * 1000 });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-first-week-push-'));
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    resolveSession: (uid, code) => code === 'test-session' ? { userId: uid } : null,
    serverOpenedAt: OPENED_AT,
    launchProfileId: 'test-first-week-push',
    missionFightPlayback: true,
    emptyRealm: true,
    localWallet: true
  });
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await game.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const address = await game.listen(0);
  const socket = net.connect(address.port, address.host);
  sockets.push(socket);
  await once(socket, 'connect');
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 2 * 1024 * 1024 });
  const frames = [], pushes = [];
  let waiter = null;
  socket.on('data', chunk => {
    for (const payload of decoder.push(chunk)) {
      if (waiter) { const fn = waiter; waiter = null; fn(payload); }
      else frames.push(payload);
    }
  });
  const nextRaw = () => frames.length ? Promise.resolve(frames.shift()) : new Promise(resolve => { waiter = resolve; });
  socket.write(encodeGameFrame(Buffer.from('verify')));
  const challenge = parseServerChallenge(await nextRaw());
  const key = 'ClientKey1234567';
  socket.write(encodeGameFrame(Buffer.concat([
    Buffer.from(key),
    localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
    challenge.rawFlags,
    Buffer.from('1.55.090365')
  ])));
  const sendReq = async (type, seq, data) => {
    socket.write(encodeGameFrame(codec.pack('pb_c2s', { type, seq, data })));
    for (;;) {
      const frame = codec.unpack('pb_s2c', await nextRaw());
      if (frame.seq === seq) return frame;
      pushes.push(frame);
    }
  };
  const login = await sendReq(909103, 1, codec.pack('login', {
    server_id: 1, channel_uid: 'push-test-user', verify_code: 'test-session', channel_extra: ''
  }));
  assert.equal(login.err, undefined);
  const roleId = game.store.roleForAccount('push-test-user');
  game.store.runWithRole(roleId, () => game.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.get(8).value[0] = serializedBinary(codec.pack('pb_mission', { mission_id: '30202' }));
    model.state.modules.value = [...modules];
    for (const cell of model.heroInfo.cell_list) cell.level = 15;
    for (const hero of model.heroInfo.hero_list) hero.level = 15;
  }));

  const start = await sendReq(201, 2, codec.pack('pb_fight_request', {
    fight_tid: 303,
    stm_type: 0,
    req: codec.pack('mission_fight_req', { mission_id: 30203 })
  }));
  assert.equal(start.err, undefined);
  const settled = await sendReq(207, 3, codec.pack('pb_fight_settlement_request', { stm_type: 0, stm_data: Buffer.alloc(0) }));
  assert.equal(settled.err, undefined);
  // Drain pushes arriving immediately after 207 commit
  await new Promise(resolve => setTimeout(resolve, 150));
  while (frames.length) pushes.push(codec.unpack('pb_s2c', frames.shift()));

  const activityPush = pushes.find(p => Number(p.type) === 3301);
  assert.ok(activityPush, '3301 LEGACY_STATE_CHANGE push must be sent when FunOpen 1030 unlocks on 30203 clear');
  const change = codec.unpack('pb_act_state_change_back', Buffer.from(activityPush.data, 'base64')).change_back_data[0];
  assert.equal(change?.id, 46003);
  assert.equal(change.exit_state ?? 0, 0);
  assert.equal(change.enter_state, 50);
  assert.equal(change.enter_time, FIRST_DAY_START);
  assert.ok(codec.unpack('pb_first_week_goal', Buffer.from(change.module_enter_data, 'base64')));
});
