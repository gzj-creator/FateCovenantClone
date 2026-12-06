import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { once } from 'node:events';
import { createGameCodec, encodeEtf, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { createSeed } from './helpers/game-fixture.mjs';
import { createLeaderEquipDevelopService } from '../game/leader-equip-develop-service.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const FIXED_SECONDS = 1_796_554_454;
const FIXED_NOW = FIXED_SECONDS * 1000;
const MODULE_175 = 175;
const DIS_ITEM = 514002;

function seedModule175(store, equipList, slots = []) {
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(MODULE_175, serializedBinary(codec.pack('pb_leader_equips_data', {
      slots,
      equip_list: equipList,
      max_uid: String(equipList.reduce((max, e) => Math.max(max, Number(e.uid)), 0))
    })));
    model.state.modules.value = [...modules];
  });
}

function readModule175(store) {
  const mod = new Map(store.read().state.modules.value).get(MODULE_175);
  return codec.unpack('pb_leader_equips_data', rawBinary(mod));
}

function setup(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-leader-dissolve-'));
  const databasePath = path.join(directory, 'game.sqlite');
  const seed = options => createSeed(codec, { ...options, createdAt: FIXED_SECONDS, roleName: 'Dissolve Test' });
  let store = createGameStore({ databasePath, seed, codec, now: () => FIXED_NOW });
  const service = createLeaderEquipDevelopService({ store, codec });
  t.after(() => {
    try { store.close(); } catch {}
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return {
    get store() { return store; },
    service,
    reopen() {
      store.close();
      store = createGameStore({ databasePath, seed, codec, now: () => FIXED_NOW });
      return createLeaderEquipDevelopService({ store, codec });
    }
  };
}

test('98404 batch dissolves multiple leader equips and grants exact Star + Intensify dismiss_num (514002)', t => {
  const env = setup(t);
  seedModule175(env.store, [
    { uid: '1', tid: 2001018, level: 0, star: 0 },
    { uid: '2', tid: 2001018, level: 0, star: 1, intensify_info: { intensify_level: 1 } },
    { uid: '3', tid: 2001018, level: 0, star: 0 }
  ]);
  const before = Number(env.store.read().resources.get(String(DIS_ITEM))?.num ?? 0);

  // Batch array [[1, 2]] (as decoded by gateway from ETF list argument)
  const result = env.service.execute(98404, [[1, 2]]);
  const rsp = codec.unpack('pb_res_to_client', result.data);
  // Star[120000]=30 + Star[120001]=120 + Intensify[2001018001]=125 = 275
  const change = rsp.changes.find(c => Number(c.tid) === DIS_ITEM);
  assert.ok(change, 'expected 514002 reward in pb_res_to_client');
  assert.equal(Number(change.diff_num), 275);
  assert.equal(Number(env.store.read().resources.get(String(DIS_ITEM))?.num), before + 275);
  assert.deepEqual(readModule175(env.store).equip_list.map(e => String(e.uid)), ['3']);

  // Persists across SQLite reopen; single scalar uid also still works
  const reopened = env.reopen();
  assert.deepEqual(readModule175(env.store).equip_list.map(e => String(e.uid)), ['3']);
  assert.equal(Number(env.store.read().resources.get(String(DIS_ITEM))?.num), before + 275);

  const single = reopened.execute(98404, 3);
  const singleRsp = codec.unpack('pb_res_to_client', single.data);
  assert.equal(Number(singleRsp.changes.find(c => Number(c.tid) === DIS_ITEM)?.diff_num), 30);
  assert.deepEqual(readModule175(env.store).equip_list, []);
});

test('98404 rejects empty, duplicate, or partially missing batches atomically without mutating state', t => {
  const env = setup(t);
  seedModule175(env.store, [{ uid: '1', tid: 2001018, level: 0, star: 0 }]);
  const before = Number(env.store.read().resources.get(String(DIS_ITEM))?.num ?? 0);

  assert.throws(() => env.service.execute(98404, []), err => err.code === 1);
  assert.throws(() => env.service.execute(98404, [1, 1]), err => err.code === 1);
  assert.throws(() => env.service.execute(98404, [1, 999]), err => err.code === 5);

  assert.deepEqual(readModule175(env.store).equip_list.map(e => String(e.uid)), ['1']);
  assert.equal(Number(env.store.read().resources.get(String(DIS_ITEM))?.num ?? 0), before);
});

test('real TCP gateway routes batch ETF 98404 dissolve and persists rewards and bag removal', { timeout: 10000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-leader-dissolve-tcp-'));
  const databasePath = path.join(directory, 'game.sqlite');
  const statePath = path.join(directory, 'state.json');
  const seed = options => createSeed(codec, {
    ...options,
    createdAt: FIXED_SECONDS,
    role: { level: 60, nick_name: Buffer.from('Dissolve TCP') }
  });
  const preStore = createGameStore({ databasePath, seed, codec, now: () => FIXED_NOW });
  seedModule175(preStore, [
    { uid: '11', tid: 2001018, level: 0, star: 0 },
    { uid: '12', tid: 2001018, level: 0, star: 1 },
    { uid: '13', tid: 2001018, level: 0, star: 0 }
  ]);
  const roleId = preStore.state().roleId;
  preStore.inspect(db => {
    db.prepare('DELETE FROM accounts').run();
    db.prepare('INSERT INTO accounts(account_id,role_id,login_code,phone,created_at,updated_at) VALUES(?,?,?,?,?,?)')
      .run('dissolve-tcp', roleId, 'dissolve-tcp', '', new Date(FIXED_NOW).toISOString(), new Date(FIXED_NOW).toISOString());
  });
  preStore.close();

  const game = createLocalGame({
    databasePath,
    statePath,
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    serverOpenedAt: FIXED_SECONDS - 10 * 86400,
    now: () => FIXED_NOW,
    resolveSession: (uid, token) => token === 'dissolve-session' && uid === 'dissolve-tcp'
      ? { userId: uid, loginCode: uid }
      : null
  });
  const address = await game.listen(0);
  const socket = net.connect(address.port, '127.0.0.1');
  t.after(async () => {
    socket.destroy();
    await game.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 }), queue = [], waiters = [];
  socket.on('data', chunk => {
    for (const data of decoder.push(chunk)) {
      if (waiters.length) waiters.shift()(data);
      else queue.push(data);
    }
  });
  const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Gateway timeout')), 5000);
    waiters.push(data => { clearTimeout(timer); resolve(data); });
  });
  const send = payload => socket.write(encodeGameFrame(payload));
  const request = async (type, seq, data = Buffer.alloc(0)) => {
    send(codec.pack('pb_c2s', { type, seq, data }));
    for (;;) {
      const response = codec.unpack('pb_s2c', await next());
      if (response.seq === seq) return response;
    }
  };
  await once(socket, 'connect');
  send(Buffer.from('verify'));
  const parsed = parseServerChallenge(await next()), key = 'ClientKey1234567';
  send(Buffer.concat([
    Buffer.from(key),
    localAesBeforeFinal(parsed.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
    parsed.rawFlags,
    Buffer.from('1.55.090365')
  ]));
  const login = await request(909103, 1, codec.pack('login', {
    server_id: 1,
    channel_uid: 'dissolve-tcp',
    verify_code: 'dissolve-session',
    channel_extra: ''
  }));
  assert.equal(login.err, undefined);

  // Send batch ETF list [11, 12] (same shape as client LeaderEquipCmd.req_leader_equip_dissolve(uidList))
  const rsp = await request(98404, 2, await encodeEtf([11, 12]));
  assert.equal(rsp.err, undefined);
  const resVal = codec.unpack('pb_res_to_client', Buffer.from(rsp.data, 'base64'));
  assert.equal(Number(resVal.changes.find(c => Number(c.tid) === DIS_ITEM)?.diff_num), 150);
  assert.deepEqual(readModule175(game.store).equip_list.map(e => String(e.uid)), ['13']);
});
