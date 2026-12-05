import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createLocalGame } from '../local-game.mjs';
import { createGameCodec, decodeEtf, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';
import { readEquipTables } from '../config/equip-tables.mjs';
import { createEquipService, readRoleEquipList } from '../game/equip-service.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';

const EQUIP_MODULE = 12;
const GUIDE_MODULE = 16;
const REGULAR_GIFT_MODULE = 26;
const codec = createGameCodec();
const tables = readEquipTables();

function setup(t) {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-equip-' });
  return {
    get store() { return fixture.store; },
    reopen() { return fixture.open(); }
  };
}

function addResource(store, tid, num, group = 1) {
  store.transaction(model => {
    const groups = new Map(model.state.modules.value).get(6).value;
    while (groups.length <= group) groups.push({ value: [], improper: false });
    const entry = groups[group].value.length;
    groups[group].value.push(serializedBinary(Buffer.alloc(0)));
    model.resources.set(String(tid), { tid: String(tid), num: String(num), location: [6, group, entry] });
  });
}

function setRoleLevel(store, level) {
  store.transaction(model => {
    model.role.level = level;
  });
}

function setModule12Equips(store, equips) {
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const existing = modules.get(EQUIP_MODULE);
    const slot1 = existing?.value?.[1] ?? serializedBinary(codec.pack('pb_role_equip_res', { equips: [] }));
    modules.set(EQUIP_MODULE, {
      value: [serializedBinary(codec.pack('pb_role_equip', { equips })), slot1],
      improper: Boolean(existing?.improper ?? false)
    });
    model.state.modules.value = [...modules];
  });
}

function setEquipSlot(store, equip) {
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const equips = readRoleEquipList(modules, codec);
    const idx = equips.findIndex(item => Number(item.id) === Number(equip.id));
    if (idx >= 0) equips[idx] = structuredClone(equip);
    else equips.push(structuredClone(equip));
    const existing = modules.get(EQUIP_MODULE);
    const slot1 = existing?.value?.[1] ?? serializedBinary(codec.pack('pb_role_equip_res', { equips: [] }));
    modules.set(EQUIP_MODULE, {
      value: [serializedBinary(codec.pack('pb_role_equip', { equips })), slot1],
      improper: Boolean(existing?.improper ?? false)
    });
    model.state.modules.value = [...modules];
  });
}

function equipData(store) {
  const modules = new Map(store.state().modules.value);
  const entry = modules.get(EQUIP_MODULE);
  assert.ok(Array.isArray(entry?.value) && entry.value.length >= 2, 'module 12 must stay a 2-element ETF list');
  return codec.unpack('pb_role_equip', rawBinary(entry.value[0]));
}

function configuredEquip(id = 1, tid = 10103, overrides = {}) {
  return {
    id,
    tid,
    level: 1,
    level_exp: 0,
    inscription: 0,
    refine: 0,
    refine_exp: 0,
    random_develop_cost: [],
    ...overrides
  };
}

function fundDevelopment(store) {
  addResource(store, 201500, 100000);
  addResource(store, 157002, 100000);
  addResource(store, 17002, 100000);
  addResource(store, 18002, 100000);
}

test('1001 consumes configured level costs in module 12 and enforces the template level cap', t => {
  const env = setup(t);
  fundDevelopment(env.store);
  setEquipSlot(env.store, configuredEquip(1, 10103));
  const service = createEquipService({ store: env.store, codec, tables });

  const guideBefore = new Map(env.store.state().modules.value).get(GUIDE_MODULE);
  const regularGiftBefore = new Map(env.store.state().modules.value).get(REGULAR_GIFT_MODULE);

  const result = service.execute(1001, { equips: [{ id: 1, add_level: 2 }] });
  const response = codec.unpack('pb_equip_level_up_rsp', result.data);
  assert.equal(response.equips.length, 1);
  assert.equal(Number(response.equips[0].id), 1);
  assert.equal(Number(response.equips[0].level), 3);
  assert.deepEqual(response.res_change.changes.map(change => change.tid), ['201500']);
  assert.equal(Number(equipData(env.store).equips.find(row => Number(row.id) === 1).level), 3);
  assert.deepEqual(new Map(env.store.state().modules.value).get(GUIDE_MODULE), guideBefore);
  assert.deepEqual(new Map(env.store.state().modules.value).get(REGULAR_GIFT_MODULE), regularGiftBefore);

  assert.throws(() => service.execute(1001, { equips: [{ id: 1, add_level: 1000 }] }), error => error.code === 305);
  const reopened = env.reopen();
  assert.equal(Number(equipData(reopened).equips.find(row => Number(row.id) === 1).level), 3);
});

test('1002 forges unforged slots 1..24 in module 12, binds fighter.equip_ids, and upgrades maxed slots', t => {
  const env = setup(t);
  setRoleLevel(env.store, 30);
  fundDevelopment(env.store);
  setModule12Equips(env.store, []);
  env.store.transaction(model => {
    for (const pre of model.lineups.pre_lineups) {
      for (const fighter of pre.lineup.fighter_list ?? []) fighter.equip_ids = [];
    }
  });
  const service = createEquipService({ store: env.store, codec, tables });

  const guideBefore = new Map(env.store.state().modules.value).get(GUIDE_MODULE);
  const regularGiftBefore = new Map(env.store.state().modules.value).get(REGULAR_GIFT_MODULE);

  // Invalid 0-based index or out-of-range slot id fails atomically without mutating state.
  const before = env.store.state();
  assert.throws(() => service.execute(1002, { equips: [{ index: 0, equip_id: 1, times: 1 }] }), error => error.code === 1);
  assert.throws(() => service.execute(1002, { equips: [{ index: 1, equip_id: 99999999, times: 1 }] }), error => error.code === 1);
  assert.deepEqual(env.store.state(), before);

  // One-key forge all 4 equip slots for cell index 1 (types 1..4 -> 10103..40103).
  const oneKey = service.execute(1002, {
    equips: [
      { index: 1, equip_id: 1, times: 1 },
      { index: 1, equip_id: 2, times: 1 },
      { index: 1, equip_id: 3, times: 1 },
      { index: 1, equip_id: 4, times: 1 }
    ],
    is_one_key: true
  });
  const oneKeyRsp = codec.unpack('pb_equip_forge_rsp', oneKey.data);
  assert.equal(oneKeyRsp.equip.length, 4);
  assert.deepEqual(oneKeyRsp.equip.map(row => [Number(row.id), Number(row.tid), Number(row.level)]), [
    [1, 10103, 1],
    [2, 20103, 1],
    [3, 30103, 1],
    [4, 40103, 1]
  ]);
  const cell1Fighter = oneKeyRsp.cur_pre_lineup.lineup.fighter_list.find(f => Number(f.index) === 1);
  assert.deepEqual(cell1Fighter.equip_ids.map(Number), [1, 2, 3, 4]);

  // Module 12 must materialize all 24 slots (1..24) so EquipDataMgr.InitEquipInfo never drops slots 5..24 on relogin.
  const stored = equipData(env.store);
  assert.equal(stored.equips.length, 24);
  assert.equal(Number(stored.equips.find(row => Number(row.id) === 1).tid), 10103);
  assert.equal(Number(stored.equips.find(row => Number(row.id) === 5).tid ?? 0), 0);
  assert.deepEqual(new Map(env.store.state().modules.value).get(GUIDE_MODULE), guideBefore);
  assert.deepEqual(new Map(env.store.state().modules.value).get(REGULAR_GIFT_MODULE), regularGiftBefore);

  // 1-based cell index 6 (slots 21..24) must also be accepted.
  const cell6Rsp = codec.unpack('pb_equip_forge_rsp', service.execute(1002, {
    equips: [{ index: 6, equip_id: 21, times: 1 }],
    is_one_key: false
  }).data);
  assert.equal(Number(cell6Rsp.equip[0].id), 21);
  assert.equal(Number(cell6Rsp.equip[0].tid), 10103);

  // Upgrading an already-forged slot requires reaching lv_max (10) first.
  assert.throws(() => service.execute(1002, { equips: [{ index: 1, equip_id: 1, times: 1 }] }), error => error.code === 305);
  service.execute(1001, { equips: [{ id: 1, add_level: 9 }] });
  const upgradeRsp = codec.unpack('pb_equip_forge_rsp', service.execute(1002, {
    equips: [{ index: 1, equip_id: 1, times: 1 }],
    is_one_key: false
  }).data);
  assert.equal(Number(upgradeRsp.equip[0].tid), 10203);
  assert.equal(Number(upgradeRsp.equip[0].level), 10);

  // Persists across SQLite reopen.
  const reopened = env.reopen();
  assert.equal(equipData(reopened).equips.length, 24);
  assert.equal(Number(equipData(reopened).equips.find(row => Number(row.id) === 1).tid), 10203);
  const reopenedPre = reopened.read().lineups.pre_lineups.find(pre => pre.index === (reopened.read().lineups.cur_pre_index || 1));
  assert.deepEqual(reopenedPre.lineup.fighter_list.find(f => Number(f.index) === 1).equip_ids.map(Number), [1, 2, 3, 4]);
});

test('1002 rejects when role level is below unlock requirement and rolls back on insufficient resources', t => {
  const env = setup(t);
  setRoleLevel(env.store, 10);
  fundDevelopment(env.store);
  setModule12Equips(env.store, []);
  const service = createEquipService({ store: env.store, codec, tables });

  const beforeLevel = env.store.state();
  assert.throws(() => service.execute(1002, { equips: [{ index: 1, equip_id: 1, times: 1 }] }), error => error.code === 305);
  assert.deepEqual(env.store.state(), beforeLevel);

  // Role level met, but zero forge materials -> rollback leaves module 12 untouched.
  const poorEnv = setup(t);
  setRoleLevel(poorEnv.store, 20);
  setModule12Equips(poorEnv.store, []);
  const poorService = createEquipService({ store: poorEnv.store, codec, tables });
  const beforePoor = poorEnv.store.state();
  assert.throws(() => poorService.execute(1002, { equips: [{ index: 1, equip_id: 1, times: 1 }] }), error => error.code === 301 || error.code === 303 || error.code === 304 || error.code === 305 || error.code === 1);
  assert.deepEqual(poorEnv.store.state(), beforePoor);
});

test('1006 binds a forged equip in module 12 to the requested lineup cell without touching modules 16 or 26', t => {
  const env = setup(t);
  setEquipSlot(env.store, configuredEquip(5, 10103));
  const service = createEquipService({ store: env.store, codec, tables });

  const result = service.execute(1006, { wears: [{ index: 2, id: 5, tid: 10103 }] });
  const response = codec.unpack('pb_equip_wear_rsp', result.data);
  assert.equal(Number(response.equips.find(row => Number(row.id) === 5).tid), 10103);
  const cell2Fighter = response.cur_pre_lineup.lineup.fighter_list.find(f => Number(f.index) === 2);
  assert.ok(cell2Fighter.equip_ids.map(Number).includes(5));

  const before = env.store.state();
  assert.throws(() => service.execute(1006, { wears: [{ index: 2, id: 7654321, tid: 10103 }] }), error => error.code === 5);
  assert.deepEqual(env.store.state(), before);
});

test('1003 refines through the configured cost in module 12', t => {
  const env = setup(t);
  fundDevelopment(env.store);
  setEquipSlot(env.store, configuredEquip(1, 10103));
  const service = createEquipService({ store: env.store, codec, tables });

  const result = service.execute(1003, 1);
  const response = codec.unpack('pb_equip_refine_rsp', result.data);
  assert.equal(Number(response.equip.refine), 1);
  assert.deepEqual(response.res_change.changes.map(change => ({ tid: change.tid, diff_num: change.diff_num })), [
    { tid: '17002', diff_num: '-16' }
  ]);
  assert.equal(Number(equipData(env.store).equips.find(row => Number(row.id) === 1).refine), 1);
});

test('1004 one-key refine clamps to the configured limit and returns every successful step', t => {
  const env = setup(t);
  fundDevelopment(env.store);
  setEquipSlot(env.store, configuredEquip(1, 10103));
  const service = createEquipService({ store: env.store, codec, tables });
  const limit = Number(tables.Equip.get(10103).refine_limit_lv);
  assert.ok(limit > 0);

  const response = codec.unpack('pb_equip_refine_one_key_rsp', service.execute(1004, { equip_id: 1, target_level: limit + 100 }).data);
  assert.equal(Number(response.equip.refine), limit);
  assert.equal(Number(response.times), limit);
  assert.equal(response.multi.length, limit);
  assert.ok(response.res_change.changes.every(change => change.tid === '17002'));
});

test('1005 inscribes through the configured cost in module 12', t => {
  const env = setup(t);
  fundDevelopment(env.store);
  setEquipSlot(env.store, configuredEquip(1, 10103));
  const service = createEquipService({ store: env.store, codec, tables });

  const response = codec.unpack('pb_equip_inscription_rsp', service.execute(1005, { equip_id: 1, target_level: 1 }).data);
  assert.equal(Number(response.equip.inscription), 1);
  assert.deepEqual(response.res_change.changes.map(change => ({ tid: change.tid, diff_num: change.diff_num })), [
    { tid: '18002', diff_num: '-8' }
  ]);
});

test('unsupported equip commands fail explicitly', t => {
  const env = setup(t);
  const service = createEquipService({ store: env.store, codec, tables });
  assert.throws(() => service.execute(9999, {}), error => error.code !== undefined);
});

async function connectTcpGame(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-equip-tcp-'));
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    now: () => 1796439600000,
    serverOpenedAt: 1795194000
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
  return { game, login, request };
}

test('TCP 1002 one-key forge, 1001 level-up, 1002 upgrade, and 1008 exchange persist to relogin module 12 and 9', async t => {
  const { game, login, request } = await connectTcpGame(t);
  setRoleLevel(game.store, 30);
  fundDevelopment(game.store);
  addResource(game.store, 155002, 100);
  setModule12Equips(game.store, []);
  game.store.transaction(model => {
    for (const pre of model.lineups.pre_lineups) {
      for (const fighter of pre.lineup.fighter_list ?? []) fighter.equip_ids = [];
    }
  });

  const wireBuf = value => (Buffer.isBuffer(value) ? value : Buffer.isBuffer(value?.value) ? value.value : rawBinary(value));
  const initialModules = await login();
  const initialGuide = initialModules.get(GUIDE_MODULE);
  const initialRegularGift = initialModules.get(REGULAR_GIFT_MODULE);
  const initialMod12 = initialModules.get(EQUIP_MODULE);
  assert.ok(Array.isArray(initialMod12?.value) && initialMod12.value.length >= 2);
  assert.equal(codec.unpack('pb_role_equip', wireBuf(initialMod12.value[0])).equips.length, 0);

  // One-key forge cell 1 slots 1..4 over real TCP framing.
  const forgeRes = await request(1002, codec.pack('pb_equip_forge_req', {
    equips: [
      { index: 1, equip_id: 1, times: 1 },
      { index: 1, equip_id: 2, times: 1 },
      { index: 1, equip_id: 3, times: 1 },
      { index: 1, equip_id: 4, times: 1 }
    ],
    is_one_key: true
  }));
  assert.equal(forgeRes.err, undefined);
  const forgeBody = codec.unpack('pb_equip_forge_rsp', Buffer.from(forgeRes.data, 'base64'));
  assert.deepEqual(forgeBody.equip.map(e => [Number(e.id), Number(e.tid), Number(e.level)]), [
    [1, 10103, 1],
    [2, 20103, 1],
    [3, 30103, 1],
    [4, 40103, 1]
  ]);
  assert.deepEqual(forgeBody.cur_pre_lineup.lineup.fighter_list.find(f => Number(f.index) === 1).equip_ids.map(Number), [1, 2, 3, 4]);

  // Level up slot 1 to lv_max (10), then forge to quality 2 (10203).
  const lvRes = await request(1001, codec.pack('pb_equip_level_up_req', { equips: [{ id: 1, add_level: 9 }] }));
  assert.equal(lvRes.err, undefined);
  const upRes = await request(1002, codec.pack('pb_equip_forge_req', {
    equips: [{ index: 1, equip_id: 1, times: 1 }],
    is_one_key: false
  }));
  assert.equal(upRes.err, undefined);
  const upBody = codec.unpack('pb_equip_forge_rsp', Buffer.from(upRes.data, 'base64'));
  assert.equal(Number(upBody.equip[0].tid), 10203);

  // Verify 1008 resource exchange decodes pb_equip_res_exchange_req on the gateway wire.
  const exRes = await request(1008, codec.pack('pb_equip_res_exchange_req', {
    exchanges: [{ src: 155002, num: 10, dst: 156002 }]
  }));
  assert.equal(exRes.err, undefined);
  const exBody = codec.unpack('pb_res_to_client', Buffer.from(exRes.data, 'base64'));
  assert.ok(exBody.changes.some(c => c.tid === '156002'));

  // Relogin verifies wire module 12 has 24 slots with slot 1 = 10203 and module 9 binds equip_ids [1,2,3,4],
  // while modules 16 (Guide) and 26 (RegularGift) are completely untouched.
  const reloginModules = await login();
  const reloginMod12 = reloginModules.get(EQUIP_MODULE);
  assert.ok(Array.isArray(reloginMod12?.value) && reloginMod12.value.length >= 2);
  const reloginEquips = codec.unpack('pb_role_equip', wireBuf(reloginMod12.value[0])).equips;
  assert.equal(reloginEquips.length, 24);
  assert.equal(Number(reloginEquips.find(e => Number(e.id) === 1).tid), 10203);
  assert.equal(Number(reloginEquips.find(e => Number(e.id) === 1).level), 10);
  assert.equal(Number(reloginEquips.find(e => Number(e.id) === 4).tid), 40103);
  assert.equal(Number(reloginEquips.find(e => Number(e.id) === 5).tid ?? 0), 0);

  const reloginLineup = codec.unpack('pb_lineup_login', wireBuf(reloginModules.get(9)));
  const reloginPre = codec.unpack('pb_role_lineup', Buffer.from(reloginLineup.pre_lineup, 'base64'));
  const reloginFighter1 = reloginPre.pre_lineups.find(p => p.index === (reloginPre.cur_pre_index || 1)).lineup.fighter_list.find(f => Number(f.index) === 1);
  assert.deepEqual(reloginFighter1.equip_ids.map(Number), [1, 2, 3, 4]);
  assert.deepEqual(reloginModules.get(GUIDE_MODULE), initialGuide);
  assert.deepEqual(reloginModules.get(REGULAR_GIFT_MODULE), initialRegularGift);
});
