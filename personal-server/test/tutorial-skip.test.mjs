import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { readGameTables } from '../config/game-tables.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';
import { hasBit } from '../game/bit-block.mjs';
import { openFeatureIds } from '../game/feature-service.mjs';
import { createTutorialSkipService } from '../game/tutorial-skip-service.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';
import { createLocalGame } from '../local-game.mjs';
import { createGameCodec, decodeEtf, encodeEtfInteger, serializedBinary } from '../protocol/game-codec.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';

const codec = createGameCodec();
const NOW = Date.parse('2026-12-02T05:00:00+08:00');
const VETERAN_ID = 'returning-test-account';
const QUICK_ID = 'quick-test-account';
const NORMAL_ID = 'normal-test-account';
const NIL = Buffer.from('836400036e696c', 'hex');

function payload(frame) {
  assert.equal(frame.err, undefined, frame.err?.stacktrace);
  return Buffer.from(frame.data, 'base64');
}

function moduleBody(modules, schema, id, slot) {
  const entry = modules.get(id);
  return codec.unpack(schema, Buffer.from(slot === undefined ? entry.value : entry.value[slot].value));
}

function tutorialSnapshot(modules) {
  const { level, exp } = moduleBody(modules, 'to_client_role_info', 2);
  const mission = moduleBody(modules, 'pb_mission', 8, 0);
  const stamina = moduleBody(modules, 'pb_role_energy_res', 8, 2).res.find(row => row.tid === '100012900');
  const guide = moduleBody(modules, 'pb_guide', 16);
  const heroes = moduleBody(modules, 'pb_hero_info', 10, 0).hero_list;
  return { level, exp, mission, stamina, guide, heroes };
}

async function connect(port, accountId, sockets) {
  const socket = net.connect(port, '127.0.0.1');
  sockets.add(socket);
  socket.once('close', () => sockets.delete(socket));
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 });
  const frames = [], waiters = [];
  socket.on('data', chunk => {
    for (const bytes of decoder.push(chunk)) {
      if (waiters.length) waiters.shift()(bytes);
      else frames.push(bytes);
    }
  });
  const next = () => frames.length ? Promise.resolve(frames.shift()) : new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Gateway response timeout')), 5000);
    waiters.push(bytes => { clearTimeout(timer); resolve(bytes); });
  });
  const send = bytes => socket.write(encodeGameFrame(bytes));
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
  let seq = 0;
  const request = async (type, data = NIL) => {
    const wanted = ++seq;
    send(codec.pack('pb_c2s', { type, seq: wanted, data }));
    for (;;) {
      const frame = codec.unpack('pb_s2c', await next());
      if (frame.seq === wanted) return frame;
    }
  };
  const login = await request(909103, codec.pack('login', {
    server_id: 1, channel_uid: accountId, verify_code: 'test-session', channel_extra: ''
  }));
  const result = await decodeEtf(payload(login));
  assert.equal(result[0], 1);
  return { modules: new Map(result[2].value), request };
}

test('original popup commands select both offers and persist only confirmed skips over TCP', { timeout: 30000 }, async context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-tutorial-skip-'));
  const sockets = new Set();
  const open = (veteranAccountIds = []) => createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    emptyRealm: true,
    launchProfileId: 'tutorial-skip-test',
    serverOpenedAt: NOW / 1000 - 3600,
    missionFightPlayback: true,
    veteranAccountIds,
    now: () => NOW,
    resolveSession: (uid, token) => token === 'test-session' ? { userId: uid } : null
  });
  let game = open([VETERAN_ID]);
  const close = async () => {
    for (const socket of sockets) socket.destroy();
    await game.close();
  };
  context.after(async () => { await close(); fs.rmSync(directory, { recursive: true, force: true }); });
  let port = (await game.listen(0)).port;
  const veteran = await connect(port, VETERAN_ID, sockets);
  const quick = await connect(port, QUICK_ID, sockets);
  const normal = await connect(port, NORMAL_ID, sockets);
  assert.equal(await decodeEtf(payload(await veteran.request(111))), 1);
  assert.equal((await quick.request(112)).err.err, 1);
  assert.equal(await decodeEtf(payload(await quick.request(111, encodeEtfInteger(1)))), 0);
  assert.equal(await decodeEtf(payload(await normal.request(111))), 0);
  assert.equal(game.store.read(game.store.roleForAccount(VETERAN_ID)).role.level, 1);

  await close();
  game = open();
  port = (await game.listen(0)).port;
  for (const track of [
    { accountId: QUICK_ID, flag: 0, level: 8, exp: 40, passed: '20204', next: 20205, energy: '120', stage: 1, awards: [1, 2] },
    { accountId: VETERAN_ID, flag: 1, level: 15, exp: 225, passed: '40210', next: 50201, energy: '105', stage: 2, awards: [1, 2, 11] }
  ]) {
    const entry = await connect(port, track.accountId, sockets);
    assert.equal(tutorialSnapshot(entry.modules).mission.mission_id ?? '0', '0');
    assert.equal(await decodeEtf(payload(await entry.request(111))), track.flag);
    const response = codec.unpack('pb_res_to_client', payload(await entry.request(112)));
    const expectedResources = track.flag ? ['1020601', '2020601', '200110'] : ['1020601', '2020601'];
    assert.deepEqual(response.changes.map(change => change.tid), expectedResources);
    if (track.flag) {
      const artifact = response.changes.find(change => change.tid === '200110');
      assert.equal(codec.unpack('pb_artifact', Buffer.from(artifact.new_bin, 'base64')).tid, '200110');
    }
    for (const type of [112, 111, 112]) assert.equal((await entry.request(type)).err.err, 310);

    const reconnect = await connect(port, track.accountId, sockets);
    const state = tutorialSnapshot(reconnect.modules);
    assert.equal(state.level, track.level);
    assert.equal(state.exp, track.exp);
    assert.equal(state.mission.mission_id, track.passed);
    assert.equal(state.mission.pass_count?.count ?? 0, 0);
    assert.equal(state.stamina.num, track.energy);
    assert.equal(moduleBody(reconnect.modules, 'pb_destiny_data', 107).cur_stage, track.stage);
    assert.equal(openFeatureIds(moduleBody(reconnect.modules, 'res_fun_open_login', 3)).has(1022), !!track.flag);
    assert.equal(state.guide.process_list.find(row => row.process_id === 104)?.is_over, true);
    assert.equal(state.guide.process_list.some(row => row.process_id === 112), !!track.flag);
    assert.equal(state.guide.process_list.some(row => row.process_id === 366), false);
    for (const awardId of [1, 2, 11]) assert.equal(hasBit(Buffer.from(state.guide.award, 'base64'), awardId), track.awards.includes(awardId));
    for (const awardId of track.awards) assert.equal((await reconnect.request(8001, encodeEtfInteger(awardId))).err.err, 310);
    if (track.flag) assert.ok(moduleBody(reconnect.modules, 'pb_artifact_info', 50, 0).artifact_list.some(artifact => artifact.tid === '200110'));
    const roleId = game.store.roleForAccount(track.accountId);
    assert.equal(game.store.inspect(db => db.prepare('SELECT COUNT(*) AS n FROM reward_claims WHERE role_id=? AND claim_type=?').get(roleId, 'guide_award').n), track.awards.length);
    for (const tid of expectedResources.slice(0, 2)) assert.equal(state.heroes.find(hero => hero.tid === tid)?.count, 1);
    const start = await reconnect.request(201, codec.pack('pb_fight_request', {
      fight_tid: readMissionTables().sections.get(track.next).fight,
      stm_type: 0,
      req: codec.pack('mission_fight_req', { mission_id: track.next })
    }));
    assert.ok(codec.unpack('pb_fight_response', payload(start)).report.battle_list.length);
  }
  const unchanged = tutorialSnapshot((await connect(port, NORMAL_ID, sockets)).modules);
  assert.equal(unchanged.level, 1);
  assert.equal(unchanged.mission.mission_id ?? '0', '0');
  assert.deepEqual(unchanged.guide.process_list, []);
  assert.deepEqual(unchanged.heroes.map(hero => hero.tid).sort(), ['2010101', '2010201']);
});

test('confirmation rechecks mainline progress even with an existing offer', context => {
  const { store } = createGameFixture(context, codec, { seed: { freshAccount: true }, now: () => NOW });
  const service = createTutorialSkipService({ store, codec, tables: readGameTables(), now: () => NOW });
  service.check();
  store.transaction(model => {
    const mission = new Map(model.state.modules.value).get(8);
    mission.value[0] = serializedBinary(codec.pack('pb_mission', { mission_id: '10202' }));
  });
  const before = store.read();
  assert.throws(service.check, error => error.code === 1);
  assert.throws(service.skip, error => error.code === 1);
  assert.deepEqual(store.read(), before);
});

test('failed skip encoding rolls back role, guide, resource and claim writes', context => {
  const { store } = createGameFixture(context, codec, { seed: { freshAccount: true }, now: () => NOW });
  const broken = { ...codec, pack(schema, data) {
    if (schema === 'pb_res_to_client') throw new Error('encode failed');
    return codec.pack(schema, data);
  } };
  const options = { store, codec, tables: readGameTables(), now: () => NOW };
  const brokenService = createTutorialSkipService({ ...options, codec: broken });
  brokenService.check();
  const before = store.read();
  assert.throws(brokenService.skip, /encode failed/);
  assert.deepEqual(store.read(), before);
  assert.equal(store.inspect(db => db.prepare('SELECT COUNT(*) AS n FROM reward_claims').get().n), 0);
  const retried = createTutorialSkipService(options).skip();
  assert.equal(retried.value.missionId, 20204);
});
