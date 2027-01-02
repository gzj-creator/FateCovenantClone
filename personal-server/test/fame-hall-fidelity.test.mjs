import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createFeatureService, openFeatureIds } from '../game/feature-service.mjs';
import { evaluateFunOpen, loadFunOpenRules } from '../game/feature-rules.mjs';
import { readGuideTables } from '../config/guide-tables.mjs';
import { indexMethodScripts } from '../../tools/extract-fun-open-rules.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';
import { createLocalGame, decodeEtf, encodeEtf } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const rules = loadFunOpenRules();
const FAME_HALL = 1218;
const CREATED_AT = 1794590000;

test('FameHall preserves both original level-32 and server-day-2 assertions', () => {
  const rule = rules.find(rule => rule.funId === FAME_HALL);
  assert.equal(rule.status, 'ready');
  assert.equal(rule.sysSwitch, 161);
  assert.deepEqual(rule.asserts, [955132601037, 983580210601]);
  assert.deepEqual(rule.conditions, [
    { type: 'role_level', operator: '>=', args: { level: 32 } },
    { type: 'server_day', operator: '>=', args: { day: 2 } }
  ]);
  for (const [level, serverDay, expected] of [
    [1, 1, false], [1, 30, false], [31, 2, false], [32, 1, false],
    [32, 2, true], [33, 2, true], [32, 3, true]
  ]) {
    assert.equal(evaluateFunOpen({ level }, [rule], { serverDay }).open.has(FAME_HALL), expected,
      `level ${level}, server day ${serverDay}`);
  }
});

test('fresh account has no inherited FameHall or guide progression and rejects an early FameHall acknowledgement', t => {
  const fixture = createGameFixture(t, codec, { seed: { freshAccount: true, createdAt: CREATED_AT } });
  const modules = new Map(fixture.store.state().modules.value);
  const login = codec.unpack('res_fun_open_login', rawBinary(modules.get(3)));
  assert.equal(openFeatureIds(login).has(FAME_HALL), false);
  assert.deepEqual(codec.unpack('pb_guide', rawBinary(modules.get(16))).process_list, []);
  const fame = codec.unpack('pb_fame_hall_role', rawBinary(modules.get(161)));
  assert.deepEqual(fame.heroes, []);
  assert.equal(Number(fame.stage ?? 0), 0);
  assert.equal(Number(fame.cur_difficult ?? 0), 0);
  assert.equal(Boolean(fame.client_show), false);

  const features = createFeatureService({ store: fixture.store, codec, rules, context: () => ({ serverDay: 2, createDay: 1 }) });
  features.reconcile();
  assert.equal(features.openIds().has(FAME_HALL), false);
  const response = codec.unpack('res_fun_open', features.execute(7000, [FAME_HALL, 1054]).data);
  assert.deepEqual(response.fail_id_list, [FAME_HALL]);
  assert.equal(features.openIds().has(FAME_HALL), false);
  assert.equal(features.openIds().has(1054), true, 'client-only conditions still acknowledge the required lobby feature');
  fixture.open();
  const persisted = codec.unpack('res_fun_open_login', rawBinary(new Map(fixture.store.state().modules.value).get(3)));
  assert.equal(openFeatureIds(persisted).has(FAME_HALL), false);
});

test('online FameHall unlock sends full ID 1218, which the client can apply without custom bitmap data', t => {
  const fixture = createGameFixture(t, codec, { seed: { freshAccount: true, createdAt: CREATED_AT } });
  let serverDay = 1;
  const features = createFeatureService({ store: fixture.store, codec, rules, context: () => ({ serverDay, createDay: 1 }) });
  fixture.store.transaction(model => {
    model.role.level = 32;
    const modules = new Map(model.state.modules.value);
    modules.set(3, serializedBinary(codec.pack('res_fun_open_login', { target_list: [] })));
    model.state.modules.value = [...modules];
  });
  assert.equal(features.reconcile().includes(FAME_HALL), false);
  const clientLogin = codec.unpack('res_fun_open_login', rawBinary(new Map(fixture.store.state().modules.value).get(3)));
  const clientOpen = openFeatureIds(clientLogin);
  serverDay = 2;
  const added = features.reconcile();
  assert.equal(added.includes(FAME_HALL), true);
  const pushes = features.onlineNotificationsForIds([...added, FAME_HALL]);
  assert.equal(pushes.length, new Set(added).size, 'one notification per newly opened function');
  for (const push of pushes) {
    const payload = codec.unpack('res_notify_fun_open', push.data);
    assert.equal(payload.target_tid, push.funId);
    assert.ok(payload.target_tid >= 1001, '7201 does not use bitmap target group 1');
    assert.deepEqual(payload.extra_ret_list, []);
    // Original FunOpenMgr.RevFunOpenNotify passes {target_tid} to
    // OpenFunAndNotify; it sets the bit for each full ID in this list.
    clientOpen.add(payload.target_tid);
  }
  assert.equal(clientOpen.has(FAME_HALL), true);
  assert.deepEqual([...clientOpen].sort((a, b) => a - b), [...features.openIds()].sort((a, b) => a - b));
  assert.deepEqual(features.reconcile(), []);
  assert.throws(() => features.onlineNotificationsForIds([1999]), /missing after reconciliation/);
});

test('reconciliation removes stale ready bits while preserving force-open, evidence-gap and unrelated bits', t => {
  const fixture = createGameFixture(t, codec, { seed: { freshAccount: true, createdAt: CREATED_AT } });
  fixture.store.transaction(model => {
    model.role.level = 1;
    const modules = new Map(model.state.modules.value);
    modules.set(3, serializedBinary(codec.pack('res_fun_open_login', { target_list: [{
      target_tid: 1,
      fun_open_state: (() => {
        const bytes = Buffer.alloc(256);
        for (const id of [1054, 1105, 1218, 1514]) bytes[Math.floor((id % 1000) / 8)] |= 128 >> (id % 8);
        return bytes.toString('base64');
      })()
    }] })));
    model.state.modules.value = [...modules];
  });
  const features = createFeatureService({
    store: fixture.store, codec, rules,
    overrides: () => [{ funId: 1514, mode: 'force_open' }],
    context: () => ({ serverDay: 2, createDay: 1, serverOpenTime: 1795852476 })
  });
  features.reconcile();
  const open = codec.unpack('res_fun_open_login', rawBinary(new Map(fixture.store.state().modules.value).get(3)));
  const ids = openFeatureIds(open);
  assert.equal(ids.has(FAME_HALL), false, 'ready FameHall false is authoritative and clears the stale bit');
  assert.equal(ids.has(1105), false, 'new-server 1105 stays closed before server day 4');
  assert.equal(ids.has(1054), true, 'evidence-gap bits stay untouched');
  assert.equal(ids.has(1514), true, 'force_open wins over a false computed rule');
  assert.equal(features.reconcile().length, 0);
});

test('current mission opens 1573 while stale FameHall and permanent Dream House stay closed', t => {
  const fixture = createGameFixture(t, codec, { seed: { freshAccount: true, createdAt: CREATED_AT } });
  fixture.store.transaction(model => {
    model.role.level = 11;
    const modules = new Map(model.state.modules.value);
    modules.set(3, serializedBinary(codec.pack('res_fun_open_login', { target_list: [{
      target_tid: 1,
      fun_open_state: (() => {
        const bytes = Buffer.alloc(256);
        for (const id of [1155, FAME_HALL]) bytes[Math.floor((id % 1000) / 8)] |= 128 >> (id % 8);
        return bytes.toString('base64');
      })()
    }] })));
    const missionModule = modules.get(8);
    const mission = codec.unpack('pb_mission', rawBinary(missionModule.value[0]));
    mission.mission_id = '30204';
    missionModule.value[0] = serializedBinary(codec.pack('pb_mission', mission));
    model.state.modules.value = [...modules];
  });
  const features = createFeatureService({ store: fixture.store, codec, rules, context: () => ({ serverDay: 2, createDay: 1 }) });
  features.reconcile();
  const ids = features.openIds();
  assert.equal(ids.has(1573), true, 'mission 30204 satisfies the recovered 30203 Dream Trial gate');
  assert.equal(ids.has(FAME_HALL), false, 'level 11 cannot retain the stale level-32 FameHall bit');
  assert.equal(ids.has(1155), false, 'the permanent Dream House still requires level 60 or server day 24');
});

test('generated MethodScript index retains a function with an empty dynamic-argument list', () => {
  const root = {
    constants: [{ type: 'child', prototype: 1 }],
    numbers: [208478002224, 208478002225],
    instructions: Array.from({ length: 12 }, () => ({ name: 'MOV' }))
  };
  root.instructions[6] = { name: 'FNEW', d: 0 };
  root.instructions[9] = { name: 'TNEW', d: 0 };
  const index = indexMethodScripts({ rootPrototype: 0, prototypes: [root, {}] });
  assert.deepEqual(index.get(104239001112), { prototype: 1, dynamicArgs: [] });
});

test('real temporary TCP returns an early FameHall failure while acknowledging lobby 1054', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-fame-wire-'));
  const events = [];
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'), statePath: path.join(directory, 'legacy.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    launchProfileId: 'fame-hall-boundary-test', serverOpenedAt: CREATED_AT - 2 * 86400,
    activityWindowAnchor: CREATED_AT - 3 * 86400, emptyRealm: true,
    resolveSession: () => ({ userId: 'fame-wire-test' }),
    logger: event => events.push(event),
    now: () => CREATED_AT * 1000
  });
  t.after(async () => { await game.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const address = await game.listen(0);
  const socket = net.connect(address.port, '127.0.0.1');
  t.after(() => socket.destroy());
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 });
  const queue = [], waiters = [];
  socket.on('data', chunk => { for (const payload of decoder.push(chunk)) {
    if (waiters.length) waiters.shift()(payload); else queue.push(payload);
  } });
  const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('FameHall TCP response timeout: ' + JSON.stringify(events.filter(event => !event.denied)))), 10000);
    waiters.push(payload => { clearTimeout(timer); resolve(payload); });
  });
  const send = bytes => socket.write(encodeGameFrame(bytes));
  await once(socket, 'connect');
  send(Buffer.from('verify'));
  const challenge = parseServerChallenge(await next()), key = 'ClientKey1234567';
  send(Buffer.concat([Buffer.from(key), localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV,
    { profile: LOCAL_AES_PROFILE }), challenge.rawFlags, Buffer.from('1.55.090365')]));
  const request = async (type, seq, data) => {
    send(codec.pack('pb_c2s', { type, seq, data }));
    return codec.unpack('pb_s2c', await next());
  };
  const loginResponse = await request(909103, 1, codec.pack('login', {
    server_id: 1, channel_uid: 'fame-wire-test', verify_code: 'test-session', channel_extra: ''
  }));
  const login = await decodeEtf(Buffer.from(loginResponse.data, 'base64'));
  assert.equal(login[0], 1);
  const roleId = Number(login[2].value.find(([id]) => id === 1)[1][1]);
  assert.equal(game.store.read(roleId).role.level, 1);
  const response = await request(7000, 2, await encodeEtf([FAME_HALL, 1054]));
  assert.equal(response.err, undefined);
  const value = codec.unpack('res_fun_open', Buffer.from(response.data, 'base64'));
  assert.deepEqual(value.fail_id_list, [FAME_HALL]);
  const open = openFeatureIds({ target_list: value.target_list });
  assert.equal(open.has(FAME_HALL), false);
  assert.equal(open.has(1054), true);
});

test('current recovered Guide rows do not claim an unproven FameHall first-entry trigger', () => {
  const table = readGuideTables();
  assert.equal(table.Step.size, 718);
  assert.equal([...table.Step.values()].some(step => step.step_module?.reference === 'GuideFameHallFirstEnterStep'), false);
});

test('1105 TID_RED_CLIFF matches original 955132601105 old/new server branches', () => {
  const rule = rules.find(entry => entry.funId === 1105);
  assert.equal(rule.status, 'ready');
  assert.deepEqual(rule.asserts, [955132601105]);
  for (const [level, serverDay, serverOpenTime, expected] of [
    [18, 3, 1795852476, false],
    [18, 4, 1795852476, true],
    [1, 16, 1795852476, true],
    [33, 2, 1763326799, false],
    [34, 1, 1763326799, false],
    [34, 2, 1763326799, true],
    [18, 10, 1763326799, false]
  ]) {
    assert.equal(
      evaluateFunOpen({ level }, [rule], { serverDay, serverOpenTime }).open.has(1105),
      expected,
      `level=${level}, day=${serverDay}, openTime=${serverOpenTime}`
    );
  }
});

test('real temporary TCP opens 1105 and populates module 161 on new-server day 4+ while keeping 1218 gated', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-fame-1105-wire-'));
  const openedAt = 1795852476;
  const loginAt = openedAt + 15 * 86400;
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'), statePath: path.join(directory, 'legacy.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    launchProfileId: 'fame-hall-1105-test', serverOpenedAt: openedAt,
    activityWindowAnchor: openedAt - 86400, emptyRealm: true,
    resolveSession: () => ({ userId: 'fame-1105-user' }),
    now: () => loginAt * 1000
  });
  t.after(async () => { await game.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const address = await game.listen(0);
  const socket = net.connect(address.port, '127.0.0.1');
  t.after(() => socket.destroy());
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 });
  const queue = [], waiters = [];
  socket.on('data', chunk => { for (const payload of decoder.push(chunk)) {
    if (waiters.length) waiters.shift()(payload); else queue.push(payload);
  } });
  const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('FameHall 1105 TCP response timeout')), 10000);
    waiters.push(payload => { clearTimeout(timer); resolve(payload); });
  });
  const send = bytes => socket.write(encodeGameFrame(bytes));
  await once(socket, 'connect');
  send(Buffer.from('verify'));
  const challenge = parseServerChallenge(await next()), key = 'ClientKey1234567';
  send(Buffer.concat([Buffer.from(key), localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV,
    { profile: LOCAL_AES_PROFILE }), challenge.rawFlags, Buffer.from('1.55.090365')]));
  const request = async (type, seq, data) => {
    send(codec.pack('pb_c2s', { type, seq, data }));
    return codec.unpack('pb_s2c', await next());
  };
  const loginResponse = await request(909103, 1, codec.pack('login', {
    server_id: 1, channel_uid: 'fame-1105-user', verify_code: 'test-session', channel_extra: ''
  }));
  const login = await decodeEtf(Buffer.from(loginResponse.data, 'base64'));
  assert.equal(login[0], 1);
  const moduleEntries = new Map(login[2].value);
  const funOpenLogin = codec.unpack('res_fun_open_login', Buffer.from(moduleEntries.get(3).value));
  const openOnLogin = openFeatureIds(funOpenLogin);
  assert.equal(openOnLogin.has(1105), true, '1105 opens on new-server day 4+ even below level 32');
  assert.equal(openOnLogin.has(1218), false, '1218 remains gated on level >= 32');
  const mod161Bytes = Buffer.from(moduleEntries.get(161).value);
  assert.ok(mod161Bytes.length > 0, 'module 161 carries non-empty pb_fame_hall_role for FameHallMgr.LoginParse');
  const mod161 = codec.unpack('pb_fame_hall_role', mod161Bytes);
  assert.equal(Number(mod161.data_version), 1);
  assert.equal(Number(mod161.cur_difficult ?? 0), 0);

  const ack = await request(7000, 2, await encodeEtf([1105]));
  assert.equal(ack.err, undefined);
  const ackValue = codec.unpack('res_fun_open', Buffer.from(ack.data, 'base64'));
  assert.deepEqual(ackValue.fail_id_list, []);
  assert.equal(openFeatureIds({ target_list: ackValue.target_list }).has(1105), true);

  const enter = await request(91101, 3, codec.pack('pb_fame_hall_enter_difficult', { difficult: 1 }));
  assert.equal(enter.err, undefined);
  const enterRsp = codec.unpack('pb_fame_hall_enter_difficult_rsp', Buffer.from(enter.data, 'base64'));
  assert.equal(Number(enterRsp.fame_hall_data.stage), 101);
  assert.ok(Number(enterRsp.fame_hall_data.enemy_role_id) > 0, 'enterDifficult assigns a non-zero opponent role id');
  assert.equal(Number(enterRsp.fame_hall_data.enemy_team_format), 1);
  assert.equal(enterRsp.fame_hall_data.heroes.length, 6);
  assert.equal(enterRsp.fame_hall_data.drop, undefined);
  const roleId = Number(moduleEntries.get(1)[1]);
  const persistedMod161 = codec.unpack('pb_fame_hall_role', rawBinary(new Map(game.store.read(roleId).state.modules.value).get(161)));
  assert.equal(Number(persistedMod161.cur_difficult), 1);
  assert.equal(Number(persistedMod161.stage), 101);
  assert.ok(Number(persistedMod161.enemy_role_id) > 0);
  assert.equal(persistedMod161.heroes.length, 6);
});

test('real temporary TCP FameHall assigns real opponent, serves 161 opponent info, runs 201/207 battle, drop 91102, and heals legacy state', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-fame-battle-wire-'));
  const openedAt = 1795852476;
  const loginAt = openedAt + 15 * 86400;
  let currentUser = 'fame-opponent-user';
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'), statePath: path.join(directory, 'legacy.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    launchProfileId: 'fame-hall-battle-test', serverOpenedAt: openedAt,
    activityWindowAnchor: openedAt - 86400, emptyRealm: true,
    missionFightPlayback: true,
    resolveSession: () => ({ userId: currentUser }),
    now: () => loginAt * 1000
  });
  t.after(async () => { await game.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const address = await game.listen(0);

  async function openClient(userId) {
    currentUser = userId;
    const socket = net.connect(address.port, '127.0.0.1');
    t.after(() => socket.destroy());
    const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 });
    const queue = [], waiters = [];
    socket.on('data', chunk => {
      for (const payload of decoder.push(chunk)) {
        if (waiters.length) waiters.shift()(payload); else queue.push(payload);
      }
    });
    const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('FameHall battle TCP timeout')), 10000);
      waiters.push(payload => { clearTimeout(timer); resolve(payload); });
    });
    const send = bytes => socket.write(encodeGameFrame(bytes));
    await once(socket, 'connect');
    send(Buffer.from('verify'));
    const challenge = parseServerChallenge(await next()), key = 'ClientKey1234567';
    send(Buffer.concat([Buffer.from(key), localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV,
      { profile: LOCAL_AES_PROFILE }), challenge.rawFlags, Buffer.from('1.55.090365')]));
    const request = async (type, seq, data) => {
      send(codec.pack('pb_c2s', { type, seq, data }));
      return codec.unpack('pb_s2c', await next());
    };
    const loginRes = await request(909103, 1, codec.pack('login', {
      server_id: 1, channel_uid: userId, verify_code: 'test-session', channel_extra: ''
    }));
    const login = await decodeEtf(Buffer.from(loginRes.data, 'base64'));
    assert.equal(login[0], 1);
    const modules = new Map(login[2].value);
    const roleId = Number(modules.get(1)[1]);
    return { request, roleId, modules, socket };
  }

  // 1. Create an opponent role first so the realm has another real player.
  const opponent = await openClient('fame-opponent-user');
  opponent.socket.destroy();

  // 2. Player logs in and enters difficulty 1.
  const player = await openClient('fame-challenger-user');
  assert.notEqual(player.roleId, opponent.roleId);
  const enterRes = await player.request(91101, 2, codec.pack('pb_fame_hall_enter_difficult', {
    hero_id: ['2010101', '2010201', '1020601'],
    difficult: 1
  }));
  assert.equal(enterRes.err, undefined);
  const enterData = codec.unpack('pb_fame_hall_enter_difficult_rsp', Buffer.from(enterRes.data, 'base64')).fame_hall_data;
  assert.equal(Number(enterData.stage), 101);
  assert.equal(Number(enterData.enemy_role_id), opponent.roleId, 'matches real non-self opponent role');
  assert.equal(Number(enterData.enemy_team_format), 1);
  assert.equal(enterData.heroes.length, 6);
  assert.equal(enterData.drop, undefined);

  // 3. Query opponent via 161 (pb_function_cache_req) - must return real player_info and player_lineup.
  const cacheRes = await player.request(161, 3, codec.pack('pb_function_cache_req', {
    type: 1,
    item_list: [{ id: String(opponent.roleId), block_id_list: [1, 3] }]
  }));
  assert.equal(cacheRes.err, undefined);
  const cache = codec.unpack('pb_function_cache_back', Buffer.from(cacheRes.data, 'base64'));
  assert.equal(cache.item_list.length, 1);
  assert.equal(String(cache.item_list[0].id), String(opponent.roleId));
  const blockMap = new Map(cache.item_list[0].block_list.map(b => [Number(b.block_id), Buffer.from(b.block_bin, 'base64')]));
  assert.ok(blockMap.has(1), '161 returns opponent pb_player_info block');
  assert.ok(blockMap.has(3), '161 returns opponent pb_player_lineup block');
  const oppInfo = codec.unpack('pb_player_info', blockMap.get(1));
  assert.equal(String(oppInfo.id), String(opponent.roleId));
  const oppLineup = codec.unpack('pb_player_lineup', blockMap.get(3));
  assert.ok(oppLineup.hero_list.length > 0);

  // 4. Start FameHall 201 fight (fight_tid=9200001) and settle via 207 (fight_type=92).
  const fightRes = await player.request(201, 4, codec.pack('pb_fight_request', {
    fight_tid: '9200001',
    enemy_id: String(opponent.roleId),
    stm_type: 0,
    req: Buffer.alloc(0)
  }));
  assert.equal(fightRes.err, undefined);
  const fightRsp = codec.unpack('pb_fight_response', Buffer.from(fightRes.data, 'base64'));
  assert.equal(Number(fightRsp.report.type), 92);
  assert.equal(String(fightRsp.report.def_role_id), String(opponent.roleId));
  assert.equal(fightRsp.report.battle_list.length, 1);
  assert.ok(fightRsp.report.battle_list[0].action_list.length > 0);

  const settleRes = await player.request(207, 5, codec.pack('pb_fight_settlement_request', { fight_type: 92 }));
  assert.equal(settleRes.err, undefined);
  const settleRsp = codec.unpack('pb_fight_settlement_response', Buffer.from(settleRes.data, 'base64'));
  const fhStm = codec.unpack('pb_fame_hall_fight_rsp', Buffer.from(settleRsp.stm.stm_data, 'base64'));
  assert.equal(Number(fhStm.error ?? 0), 0);
  if (Number(settleRsp.stm.result) === 1) {
    assert.equal(Number(fhStm.stage), 102);
    assert.equal(Number(fhStm.max_stage), 101);
    assert.ok(fhStm.drop && fhStm.drop.item_list.length === 3, 'stage 101 win offers 3 drop options');
    const chosenTid = String(fhStm.drop.item_list[0].tid);
    const dropRes = await player.request(91102, 6, codec.pack('pb_fame_hall_choose_drop_req', {
      target_tid: '0',
      drop_tid: chosenTid,
      is_give_up: false
    }));
    assert.equal(dropRes.err, undefined);
    const dropRsp = codec.unpack('pb_fame_hall_choose_drop_rsp', Buffer.from(dropRes.data, 'base64'));
    assert.equal(dropRsp.drop, undefined);
    assert.equal(Number(dropRsp.drop_stage), 1);
  }

  // 5. Verify legacy broken state (stage=1, enemyRoleId=0, heroes=[], configuration-pending drop) self-heals on 91109.
  game.store.inspect(db => {
    db.prepare('UPDATE fame_hall_state SET state_json=? WHERE role_id=?').run(
      JSON.stringify({
        heroes: [], artifacts: [], badges: [], stage: 1, maxStage: 0, dropStage: 0,
        curDifficult: 1, resetTimes: 0, lastSweepTime: 0, clientShow: false, active: true,
        pendingDrop: { type: 1, options: [], source: 'configuration-pending' }, teamArtifacts: {}
      }),
      player.roleId
    );
  });
  const healedRes = await player.request(91109, 7, Buffer.alloc(0));
  assert.equal(healedRes.err, undefined);
  const healed = codec.unpack('pb_fame_hall_role', Buffer.from(healedRes.data, 'base64'));
  assert.equal(Number(healed.stage), 101);
  assert.equal(Number(healed.enemy_role_id), opponent.roleId);
  assert.equal(Number(healed.enemy_team_format), 1);
  assert.equal(healed.heroes.length, 6);
  assert.equal(healed.drop, undefined);

  // 6. Verify legacy unstarted run (stage=101, maxStage=0, no heroesSource) with mismatched starter heroes
  //    re-syncs to playLineups type-1 team_list[0].fighter_list hero_id on 91109.
  game.store.transaction(model => {
    let main = (model.playLineups ?? []).find(l => Number(l?.type) === 1);
    if (!main) {
      main = { type: 1, team_list: [{ team_id: 1, fighter_list: [] }] };
      model.playLineups.push(main);
    }
    main.team_list = [{
      ...(main.team_list?.[0] ?? { team_id: 1 }),
      fighter_list: [
        { loc: 1, index: 1, hero_id: '5040201' },
        { loc: 2, index: 2, hero_id: '4030401' },
        { loc: 3, index: 3, hero_id: '3040101' },
        { loc: 4, index: 4, hero_id: '4030501' },
        { loc: 5, index: 5, hero_id: '2040201' },
        { loc: 6, index: 6, hero_id: '3030501' }
      ]
    }];
  }, player.roleId);
  game.store.inspect(db => {
    db.prepare('UPDATE fame_hall_state SET state_json=? WHERE role_id=?').run(
      JSON.stringify({
        heroes: [
          { tid: 2010101, star: 0, quality: 30 },
          { tid: 2010201, star: 0, quality: 30 }
        ],
        artifacts: [], badges: [], stage: 101, maxStage: 0, dropStage: 0,
        curDifficult: 1, enemyRoleId: opponent.roleId, enemyTeamFormat: 1,
        resetTimes: 0, lastSweepTime: 0, clientShow: false, active: true,
        pendingDrop: null, teamArtifacts: {}
      }),
      player.roleId
    );
  });
  const syncedRes = await player.request(91109, 8, Buffer.alloc(0));
  assert.equal(syncedRes.err, undefined);
  const synced = codec.unpack('pb_fame_hall_role', Buffer.from(syncedRes.data, 'base64'));
  assert.deepEqual(
    synced.heroes.map(h => Number(h.tid)),
    [5040201, 4030401, 3040101, 4030501, 2040201, 3030501]
  );
});
