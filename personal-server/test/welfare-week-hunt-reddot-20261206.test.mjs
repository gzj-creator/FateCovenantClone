import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { createNewAccountModules, repairCapturedLoginModules } from '../game/new-account-state.mjs';
import { createWeekHuntService, WEEK_HUNT_MODULE } from '../game/week-hunt-service.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const capture = JSON.parse(fs.readFileSync(new URL('../fixtures/login-modules.seed.json', import.meta.url)));

function templateModules() {
  return new Map(capture.privateFlows.find(row => row.messageId === 'game:tcp-69:s2c:103').decoded[2].value);
}

function bytesOf(entry) {
  if (entry instanceof Uint8Array) return Buffer.from(entry);
  if (entry?.value instanceof Uint8Array) return Buffer.from(entry.value);
  return rawBinary(entry);
}

test('createNewAccountModules clears captured module 533 (pb_week_hunt) so new roles do not inherit expired period 1', () => {
  const { modules } = createNewAccountModules({
    modules: templateModules(),
    codec,
    roleName: 'Welfare Clean',
    now: 1796551200 * 1000
  });
  const m533 = modules.get(WEEK_HUNT_MODULE);
  assert.equal(rawBinary(m533).length, 0);
  const decoded = codec.unpack('pb_week_hunt', rawBinary(m533));
  assert.deepEqual(decoded.cur_versions ?? [], []);
  assert.deepEqual(decoded.week_period_info ?? [], []);
});

test('repairCapturedLoginModules clears protobuf-repacked captured module 533 while preserving played WeekHunt data', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-wh-repair-'));
  const databasePath = path.join(directory, 'game.sqlite');
  const template = templateModules();
  const seed = () => ({
    version: 1,
    roleId: 1,
    serverId: 1,
    createdAt: 1795860141,
    modules: structuredClone(capture.privateFlows.find(row => row.messageId === 'game:tcp-69:s2c:103').decoded[2]),
    rolePb: codec.pack('to_client_role_info', { level: 18, nick_name: Buffer.from('Role 1') }).toString('base64'),
    guides: {},
    lineups: null
  });
  const store = createGameStore({ databasePath, seed, codec });
  t.after(() => {
    store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  // Reproduce live realm-1 role 1: weekHunt.ensureLoginState() previously re-packed module 533
  // into canonical protobufjs field order (different raw bytes from template JSON!).
  const repackedCaptured = serializedBinary(
    codec.pack('pb_week_hunt', codec.unpack('pb_week_hunt', rawBinary(template.get(WEEK_HUNT_MODULE))))
  );
  assert.notEqual(JSON.stringify(repackedCaptured), JSON.stringify(template.get(WEEK_HUNT_MODULE)));
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(WEEK_HUNT_MODULE, repackedCaptured);
    model.state.modules.value = [...modules];
  }, 1);

  // Add a second role with genuinely played WeekHunt state (different start_day + purchase).
  const stamp = new Date(1795860141 * 1000).toISOString();
  store.inspect(db => db.prepare(
    "INSERT INTO accounts (account_id,role_id,login_code,phone,created_at,updated_at) VALUES ('acc-1',1,'acc-1','',?,?)"
  ).run(stamp, stamp));
  const played = store.resolveAccount('acc-2');
  const genuineWeekHunt = serializedBinary(codec.pack('pb_week_hunt', {
    cur_versions: [2],
    week_period_info: [{ version: 2, start_day: 20792, discount_buy_list: [{ day_index: 20793, one_buy_id: 46003 }] }]
  }));
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(WEEK_HUNT_MODULE, genuineWeekHunt);
    model.state.modules.value = [...modules];
  }, played.roleId);

  const repaired = store.inspect(db => repairCapturedLoginModules(db, template, { codec }));
  assert.ok(repaired.some(r => r.moduleId === WEEK_HUNT_MODULE && r.changes === 1));

  // Role 1's repacked captured 533 is cleared; Role 2's genuinely played 533 is preserved.
  const role1m533 = new Map(store.read(1).state.modules.value).get(WEEK_HUNT_MODULE);
  assert.equal(rawBinary(role1m533).length, 0);
  const role2m533 = new Map(store.read(played.roleId).state.modules.value).get(WEEK_HUNT_MODULE);
  assert.deepEqual(role2m533, genuineWeekHunt);

  // Repair is idempotent.
  assert.deepEqual(store.inspect(db => repairCapturedLoginModules(db, template, { codec })), []);
});

test('weekHunt.ensureLoginState strips expired cur_versions while retaining active cur_versions and history', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-wh-expire-'));
  const databasePath = path.join(directory, 'game.sqlite');
  let nowDay = 20747; // active (start_day 20745 + duration 14 => active through 20758)
  const atDay = day => (day * 86400 - 10800 + 3600) * 1000;
  const seed = () => ({
    version: 1,
    roleId: 1,
    serverId: 1,
    createdAt: Math.floor(atDay(20745) / 1000),
    modules: structuredClone(capture.privateFlows.find(row => row.messageId === 'game:tcp-69:s2c:103').decoded[2]),
    rolePb: codec.pack('to_client_role_info', { level: 18, nick_name: Buffer.from('Expire Test') }).toString('base64'),
    guides: {},
    lineups: null
  });
  const store = createGameStore({ databasePath, seed, codec });
  const weekHunt = createWeekHuntService({ store, codec, tables, now: () => atDay(nowDay) });
  t.after(() => {
    store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  // During active window: cur_versions keeps [1].
  weekHunt.ensureLoginState();
  const active = codec.unpack('pb_week_hunt', rawBinary(new Map(store.state().modules.value).get(WEEK_HUNT_MODULE)));
  assert.deepEqual(active.cur_versions, [1]);

  // After 14-day window expires: cur_versions becomes [] (prevents WeekHuntRedDotMgr phantom Welfare red dot),
  // while week_period_info history stays intact.
  nowDay = 20759;
  weekHunt.ensureLoginState();
  const expired = codec.unpack('pb_week_hunt', rawBinary(new Map(store.state().modules.value).get(WEEK_HUNT_MODULE)));
  assert.deepEqual(expired.cur_versions ?? [], []);
  assert.equal(expired.week_period_info.length, 1);
  assert.equal(expired.week_period_info[0].start_day, 20745);
});

test('TCP 909103 login delivers empty module 533 cur_versions after repairing repacked captured WeekHunt residue', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-wh-tcp-'));
  const databasePath = path.join(directory, 'game.sqlite');
  const nowSec = 1796551200; // 2026-12-06 (day 20793)

  // Pre-seed a public empty-realm DB with role 1 carrying the exact repacked captured module 533.
  const template = templateModules();
  const repacked533 = serializedBinary(
    codec.pack('pb_week_hunt', codec.unpack('pb_week_hunt', rawBinary(template.get(WEEK_HUNT_MODULE))))
  );
  {
    const pre = createLocalGame({
      databasePath,
      statePath: path.join(directory, 'absent.json'),
      capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
      emptyRealm: true,
      launchProfileId: 'test-wh-tcp',
      serverOpenedAt: 1795852476,
      localWallet: true,
      now: () => nowSec * 1000,
      verifySession: () => true,
      logger: () => {}
    });
    const acc = pre.store.resolveAccount('wh-user');
    pre.store.transaction(model => {
      const modules = new Map(model.state.modules.value);
      modules.set(WEEK_HUNT_MODULE, repacked533);
      model.state.modules.value = [...modules];
    }, acc.roleId);
    await pre.close();
  }

  const events = [];
  const game = createLocalGame({
    databasePath,
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    emptyRealm: true,
    launchProfileId: 'test-wh-tcp',
    serverOpenedAt: 1795852476,
    localWallet: true,
    now: () => nowSec * 1000,
    verifySession: (uid, code) => uid === 'wh-user' && code === 'wh-session',
    logger: e => events.push(e)
  });

  let socket;
  t.after(async () => {
    socket?.destroy();
    await game.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  assert.ok(events.some(e => e.event === 'captured_login_modules_repaired' && e.modules.some(m => m.moduleId === WEEK_HUNT_MODULE)));

  const address = await game.listen(0);
  socket = net.connect(address.port, '127.0.0.1');
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 4 * 1024 * 1024 });
  const queue = [];
  const waiters = [];
  socket.on('data', chunk => {
    for (const frame of decoder.push(chunk)) {
      if (waiters.length) waiters.shift()(frame);
      else queue.push(frame);
    }
  });
  const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Gateway timeout')), 5000);
    waiters.push(frame => { clearTimeout(timer); resolve(frame); });
  });
  const send = payload => socket.write(encodeGameFrame(payload));

  await once(socket, 'connect');
  send(Buffer.from('verify'));
  const challenge = parseServerChallenge(await next());
  const key = 'ClientKey1234567';
  send(Buffer.concat([
    Buffer.from(key),
    localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
    challenge.rawFlags,
    Buffer.from('1.55.090365')
  ]));
  send(codec.pack('pb_c2s', {
    type: 909103,
    seq: 1,
    data: codec.pack('login', { server_id: 1, channel_uid: 'wh-user', verify_code: 'wh-session', channel_extra: '' })
  }));
  const login = codec.unpack('pb_s2c', await next());
  assert.equal(login.err, undefined);

  const term = await decodeEtf(Buffer.from(login.data, 'base64'));
  const wireModules = new Map(term[2].value);
  const wire533 = codec.unpack('pb_week_hunt', bytesOf(wireModules.get(WEEK_HUNT_MODULE)));
  assert.deepEqual(wire533.cur_versions ?? [], []);
  assert.deepEqual(wire533.week_period_info ?? [], []);
});
