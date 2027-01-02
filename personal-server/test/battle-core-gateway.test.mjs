import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, encodeEtfInteger, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { createLocalGame } from '../local-game.mjs';
import { createSeed } from './helpers/game-fixture.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const OPENED_AT = 1792789200;
const NOW_MS = (OPENED_AT + 3600) * 1000;
const PASS_TID = 77001;
const BUSINESS_ID = 20201;

function seedDatabase(databasePath) {
  const store = createGameStore({ databasePath, seed: () => createSeed(codec), codec, serverOpenedAt: OPENED_AT });
  store.close();
}

function openGame(databasePath, options = {}) {
  return createLocalGame({
    databasePath,
    statePath: path.join(path.dirname(databasePath), 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: OPENED_AT,
    activityMode: 'all-open',
    now: () => NOW_MS,
    ...options
  });
}

async function connectClient(t, game) {
  const address = await game.listen(0);
  const socket = net.connect(address.port, '127.0.0.1');
  t.after(() => socket.destroy());
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 }), queue = [], waiters = [];
  socket.on('data', chunk => {
    for (const data of decoder.push(chunk)) {
      if (waiters.length) waiters.shift()(data); else queue.push(data);
    }
  });
  const nextFrame = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Gateway response timeout')), 5000);
    waiters.push(data => { clearTimeout(timer); resolve(data); });
  });
  const send = payload => socket.write(encodeGameFrame(payload));
  await once(socket, 'connect');
  send(Buffer.from('verify'));
  const challenge = parseServerChallenge(await nextFrame()), key = 'ClientKey1234567';
  send(Buffer.concat([
    Buffer.from(key),
    localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
    challenge.rawFlags,
    Buffer.from('1.55.090365')
  ]));
  const request = async (type, seq, data) => {
    send(codec.pack('pb_c2s', { type, seq, data }));
    for (;;) {
      const message = codec.unpack('pb_s2c', await nextFrame());
      if (message.seq === seq) return message;
    }
  };
  const login = await request(909103, 1, codec.pack('login', {
    server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: ''
  }));
  assert.equal(login.err, undefined);
  return {
    request,
    login,
    payloadOf: reply => Buffer.from(reply.data ?? '', 'base64'),
    errorCode: reply => Number(reply.err?.err ?? reply.err ?? 0)
  };
}

test('a fresh role settles the tutorial battle from its first 201 after saving the guide checkpoint', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-first-fight-gateway-'));
  const databasePath = path.join(directory, 'game.sqlite');
  const events = [];
  const game = openGame(databasePath, {
    emptyRealm: true,
    launchProfileId: 'first-fight-gateway-test',
    activityWindowPolicy: 'absolute',
    resolveSession: () => ({ userId: 'local-user' }),
    missionFightPlayback: true,
    logger: event => events.push(event)
  });
  t.after(async () => {
    await game.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const client = await connectClient(t, game);
  const { request, payloadOf, errorCode } = client;
  assert.equal(errorCode(client.login), 0);
  const login = await decodeEtf(payloadOf(client.login));
  assert.equal(login[0], 1);
  const roleId = Number(login[2].value.find(([id]) => id === 1)[1][1]);
  assert.equal(game.store.read(roleId).role.level, 1);

  const currentMission = () => {
    const module = new Map(game.store.state(roleId).modules.value).get(8);
    return Number(codec.unpack('pb_mission', rawBinary(module.value[0])).mission_id ?? 0);
  };
  const saveCheckpoint = async (seq, keyId) => {
    const ack = await request(8000, seq, codec.pack('pb_req_save_process', {
      req_list: [{ process_id: 102, key_id: keyId }]
    }));
    assert.equal(errorCode(ack), 0);
    return codec.unpack('pb_req_save_process_back', payloadOf(ack)).process_list[0];
  };
  const checkpoint = await saveCheckpoint(4, 102002);
  assert.equal(checkpoint.key_id, 102002);
  assert.equal(Boolean(checkpoint.is_over), false);
  assert.equal(currentMission(), 0);

  // The observed 7-byte tutorial request has no explicit positions and uses
  // the actual default journey team already sent to the client.
  const startData = codec.pack('pb_fight_request', {
    stm_type: 1,
    req: codec.pack('mission_fight_req', { mission_id: 10202 })
  });
  assert.equal(startData.length, 7);
  const started = await request(201, 15, startData);
  assert.equal(errorCode(started), 0);
  const { report } = codec.unpack('pb_fight_response', payloadOf(started));
  assert.equal(report.tid, '102');
  assert.equal(report.finish ?? false, false);
  assert.equal(report.final_result, 1);
  const battle = report.battle_list[0];
  const heroes = battle.fighter_list.filter(unit => unit.role_type === 1);
  assert.deepEqual(heroes.map(unit => [unit.role, unit.loc, unit.level]), [
    ['2010101', 6, 1], ['2010201', 4, 1]
  ]);
  assert.deepEqual(heroes.map(unit => unit.init_attr.filter(attr => [42, 47].includes(attr.type))), [
    [{ type: 47, value: '2000' }], [{ type: 42, value: '2000' }]
  ]);
  assert.equal(currentMission(), 0);

  const settleData = codec.pack('pb_fight_settlement_request', { fight_type: 1 });
  const settled = await request(207, 16, settleData);
  assert.equal(errorCode(settled), 0);
  assert.equal(codec.unpack('pb_fight_settlement_response', payloadOf(settled)).stm.result, 1);
  assert.equal(currentMission(), 10202);
  const completed = await saveCheckpoint(19, 102007);
  assert.equal(completed.key_id, 102007);
  assert.equal(completed.is_over, true);
  assert.equal(events.filter(event => event.event === 'mission_fight_started').length, 1);
  assert.equal(events.filter(event => event.event === 'mission_fight_committed').length, 1);
});

test('the four-pillar touch award returns a live artifact and resumes at its checkpoint after reconnect', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-guide-touch-gateway-'));
  const databasePath = path.join(directory, 'game.sqlite');
  const options = {
    emptyRealm: true,
    launchProfileId: 'guide-touch-gateway-test',
    activityWindowPolicy: 'absolute',
    resolveSession: () => ({ userId: 'local-user' }),
    missionFightPlayback: true
  };
  let game = openGame(databasePath, options);
  t.after(async () => {
    await game.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  let client = await connectClient(t, game);
  const decodeLogin = async () => new Map((await decodeEtf(client.payloadOf(client.login)))[2].value);
  const roleId = Number((await decodeLogin()).get(1)[1]);
  const checkpoint = (seq, processId, keyId) => client.request(8000, seq, codec.pack('pb_req_save_process', {
    req_list: [{ process_id: processId, key_id: keyId }]
  }));
  game.store.transaction(model => {
    const module8 = new Map(model.state.modules.value).get(8);
    const mission = codec.unpack('pb_mission', rawBinary(module8.value[0]));
    module8.value[0] = serializedBinary(codec.pack('pb_mission', { ...mission, mission_id: '30204' }));
  }, roleId);
  assert.equal(client.errorCode(await client.request(8001, 80, encodeEtfInteger(11))), 1);
  const demoComplete = await checkpoint(81, 235, 235015);
  assert.equal(client.errorCode(demoComplete), 0);
  assert.deepEqual(codec.unpack('pb_req_save_process_back', client.payloadOf(demoComplete)).process_list,
    [{ process_id: 235, key_id: 235015, is_over: true }]);
  const awardRequest = encodeEtfInteger(11);
  assert.equal(awardRequest.length, 3);
  const touched = await client.request(8001, 82, awardRequest);
  assert.equal(client.errorCode(touched), 0);
  const [change] = codec.unpack('pb_res_to_client', client.payloadOf(touched)).changes;
  assert.equal(change.tid, '200110');
  assert.equal(change.new_num, '1');
  assert.equal(change.diff_num, '1');
  const artifact = codec.unpack('pb_artifact', Buffer.from(change.new_bin, 'base64'));
  assert.equal(artifact.quality, 40);
  assert.equal(artifact.num, 1);
  assert.equal(game.store.state(roleId).guides['206002'], undefined);

  // Simulate the old release persisting only tid and num while the client
  // disconnects before sending its guide checkpoint.
  game.store.transaction(model => {
    const module50 = new Map(model.state.modules.value).get(50);
    module50.value[0] = serializedBinary(codec.pack('pb_artifact_info', {
      artifact_list: [{ tid: '200110', num: 1 }]
    }));
  }, roleId);
  await game.close();
  game = openGame(databasePath, options);
  client = await connectClient(t, game);
  const login = await decodeLogin();
  const progress = codec.unpack('pb_guide', Buffer.from(login.get(16).value)).process_list;
  assert.deepEqual(progress.find(row => row.process_id === 206), { process_id: 206, key_id: 206002 });
  const artifactInfo = codec.unpack('pb_artifact_info', Buffer.from(login.get(50).value[0].value));
  assert.equal(artifactInfo.artifact_list.length, 1);
  assert.equal(artifactInfo.artifact_list[0].num, 1);
  assert.equal(artifactInfo.artifact_list[0].quality, 40);
  assert.equal(client.errorCode(await client.request(8001, 83, awardRequest)), 310);
  const resumed = await checkpoint(84, 206, 206009);
  assert.equal(client.errorCode(resumed), 0);
  assert.deepEqual(codec.unpack('pb_req_save_process_back', client.payloadOf(resumed)).process_list,
    [{ process_id: 206, key_id: 206009 }]);
});

test('an interrupted non-exitable journey can settle its original report while an exitable fight can be abandoned', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-journey-interruption-'));
  const databasePath = path.join(directory, 'game.sqlite');
  seedDatabase(databasePath);
  const game = openGame(databasePath, { missionFightPlayback: true });
  t.after(async () => {
    await game.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const { request, errorCode, payloadOf } = await connectClient(t, game);
  const readMission = () => codec.unpack('pb_mission', rawBinary(new Map(game.store.state().modules.value).get(8).value[0]));
  game.store.transaction(model => {
    const module = new Map(model.state.modules.value).get(8);
    const mission = codec.unpack('pb_mission', rawBinary(module.value[0]));
    module.value[0] = serializedBinary(codec.pack('pb_mission', { ...mission, mission_id: '30205' }));
  });
  const stamina = () => game.store.read().resources.get('100012900').num;
  const before = stamina();
  const firstClearCount = () => game.store.inspect(db => db.prepare(
    "SELECT count(*) AS n FROM reward_claims WHERE claim_type='mission_first_clear' AND claim_key='40201'"
  ).get().n);
  const start = (seq, fightTid, missionId) => request(201, seq, codec.pack('pb_fight_request', {
    fight_tid: fightTid,
    req: codec.pack('mission_fight_req', { mission_id: missionId })
  }));
  const exit = seq => request(202, seq, codec.pack('pb_fight_exit', { fight_type: 1, is_force: true }));
  const settle = (seq, fightType = 1) => request(207, seq, codec.pack('pb_fight_settlement_request', { fight_type: fightType }));

  const first = await start(25, 401, 40201);
  assert.equal(errorCode(first), 0);
  const { report } = codec.unpack('pb_fight_response', payloadOf(first));
  assert.equal(report.tid, '401');
  assert.equal(report.final_result, 1);
  assert.ok(report.battle_list[0].action_list.length > 0);
  assert.equal(errorCode(await exit(27)), 0);
  assert.equal(readMission().mission_id, '30205');
  assert.equal(stamina(), before);
  assert.equal(firstClearCount(), 0);

  const retry = await start(30, 401, 40201);
  assert.equal(errorCode(retry), 0);
  assert.deepEqual(payloadOf(retry), payloadOf(first), 'retry must use the original report');
  assert.equal(errorCode(await exit(31)), 0);
  assert.equal(errorCode(await settle(32, 6)), 1);
  assert.equal(readMission().mission_id, '30205');
  assert.equal(stamina(), before);
  const settled = await settle(33);
  assert.equal(errorCode(settled), 0);
  assert.deepEqual(payloadOf(await settle(34)), payloadOf(settled));
  assert.equal(readMission().mission_id, '40201');
  assert.equal(firstClearCount(), 1);
  const stm = codec.unpack('pb_fight_settlement_response', payloadOf(settled)).stm;
  const mission = codec.unpack('mission_to_client', Buffer.from(stm.stm_data, 'base64'));
  assert.equal(mission.res.changes.find(change => change.tid === '100012900').diff_num, '-5');
  const after = stamina();

  assert.equal(errorCode(await start(35, 402, 40202)), 0);
  assert.equal(errorCode(await exit(36)), 0);
  assert.equal(errorCode(await settle(37)), 1);
  assert.equal(readMission().mission_id, '40201');
  assert.equal(stamina(), after);
});

test('martial club personal challenge routes three teams through 201 and 207 exactly once', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-martial-'));
  const databasePath = path.join(directory, 'game.sqlite');
  seedDatabase(databasePath);
  const events = [];
  const game = openGame(databasePath, { logger: event => events.push(event) });
  t.after(async () => {
    await game.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const client = await connectClient(t, game);
  const loc = game.store.transaction(model => {
    model.role.level = 53;
    const teams = [1, 2, 3].map(team_id => ({ team_id, loc: [] }));
    for (const [index, hero] of model.heroInfo.hero_list.slice(0, 6).entries()) {
      hero.level = 300;
      hero.quality = 50;
      hero.breakthrough_level = 30;
      hero.star = 10;
      const team = teams[index % 3];
      team.loc.push({ hero_id: hero.uid, loc: team.loc.length + 1 });
    }
    return teams;
  });
  const start = (seq, boss) => client.request(201, seq, codec.pack('pb_fight_request', {
    fight_tid: 4000000 + boss, loc, req: codec.pack('pb_martial_club_fight_req', { boss_id: boss })
  }));
  assert.ok((await start(2, 2)).err);
  const response = await start(3, 1);
  assert.equal(response.err, undefined, events.findLast(row => row.event === 'fight_rejected')?.message);
  // Decode with protobuf defaults, since false flags are omitted on the wire.
  const { report, stm: startStm } = codec.root.lookupType('pb_fight_response').decode(client.payloadOf(response));
  assert.ok(startStm);
  assert.equal(startStm.exception, false);
  assert.equal(startStm.result, report.final_result);
  assert.equal(report.finish, false);
  assert.equal(report.type, 61);
  assert.equal(report.battle_list.length, 3);
  assert.equal(report.final_result, 1);
  const settle = seq => client.request(207, seq, codec.pack('pb_fight_settlement_request', { fight_type: 61 }));
  const reply = client.payloadOf(await settle(4));
  const stm = codec.unpack('pb_fight_settlement_response', reply).stm;
  const result = codec.unpack('pb_martial_club_role_res', Buffer.from(stm.stm_data, 'base64'));
  assert.equal(result.role.pass_boss, 1);
  assert.equal(result.pass_count, 1);
  assert.deepEqual(client.payloadOf(await settle(5)), reply);
});

test('ReportCmd/CommonMapCmd/StarMissionCmd answer over the temporary handshake and survive a reopen', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-battle-core-gateway-'));
  const databasePath = path.join(directory, 'game.sqlite');
  seedDatabase(databasePath);
  let game = openGame(databasePath);
  // The FunOpen command gate reads the account bitmap; this capture never
  // opened the star-mission feature (1192), so open it for the contract test.
  game.featureOverrides.set({
    serverId: 1, funId: 1192, mode: 'force_open',
    reason: 'test: star-mission command contract', operator: 'test'
  });
  t.after(async () => {
    await game.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  let client = await connectClient(t, game);

  // 211 answers with a real, empty pass record list before any clear.
  const empty = await client.request(211, 2, codec.pack('pb_pass_record_req', { pass_tid: PASS_TID, id: BUSINESS_ID }));
  assert.equal(client.errorCode(empty), 0);
  assert.deepEqual(codec.unpack('pb_pass_record', client.payloadOf(empty)).pass_info_list, []);

  // Null-schema commands answer with an empty success frame; fail-closed
  // branches answer with an explicit error code, never an empty body.
  const vote = await client.request(212, 3, codec.pack('pb_pass_record_vote_req', {
    pass_tid: PASS_TID, id: BUSINESS_ID, fight_id: '999', type: 1, is_up_vote: true
  }));
  assert.equal(client.errorCode(vote), 5);
  const share = await client.request(205, 4, codec.pack('pb_share_report', { fight_id: '1', fight_type: 1 }));
  assert.equal(client.errorCode(share), 0);
  assert.equal(client.payloadOf(share).length, 0, '205 has no c2s_back schema: success is an empty frame');
  const mapInit = await client.request(90601, 5, Buffer.alloc(0));
  assert.equal(client.errorCode(mapInit), 5);
  const mapTrigger = await client.request(90602, 6, codec.pack('pb_common_map_node_trigger', { map_tid: 9001, sub_id: 0, x: 0, y: 0 }));
  assert.equal(client.errorCode(mapTrigger), 5);
  const mapSweep = await client.request(90603, 10, codec.pack('pb_common_map_sweep_trigger', { map_tid: 9001, sub_id: 0 }));
  assert.equal(client.errorCode(mapSweep), 5);

  // 89602 resolves the activity through ActivityTable (func 81 family) and reads
  // the shipped StarMissionTable: version 1 / activity 81001, chapter 1, 9-star
  // award 10101 -> 175002 x150. Stars arrive through the generic fight pipeline,
  // which is not implemented, so the chapter star block is seeded here the same
  // way the client would report nine cleared stars.
  game.store.inspect(db => db.prepare('INSERT INTO star_mission_chapter_state VALUES (?,?,?,?,?,?)').run(
    game.store.read().state.roleId, 1, 1, 'ff80', '', new Date(NOW_MS).toISOString()
  ));
  const chapterAward = await client.request(89602, 7, codec.pack('pb_star_mission_chapter_award_req', {
    activity_id: '81001', award_tid: '10101'
  }));
  assert.equal(client.errorCode(chapterAward), 0);
  const awardValue = codec.unpack('pb_star_mission_chapter_award_rsp', client.payloadOf(chapterAward));
  assert.equal(Number(awardValue.chapter.chapter), 1);
  assert.equal(awardValue.res_change.changes.length, 1);
  assert.equal(String(awardValue.res_change.changes[0].tid), '175002');
  assert.equal(String(awardValue.res_change.changes[0].diff_num), '150');
  assert.equal(String(game.store.read().resources.get('175002').num), '150');
  // An activity outside the func-81 family has no star mission configuration.
  const unknownStar = await client.request(89602, 11, codec.pack('pb_star_mission_chapter_award_req', {
    activity_id: '100601', award_tid: '10101'
  }));
  assert.equal(client.errorCode(unknownStar), 5);

  // A recorded clear is listed by 211 and still listed after a gateway reopen.
  game.store.inspect(db => db.prepare('INSERT INTO battle_pass_records VALUES (?,?,?,?,?,?,?,?,?,?)').run(
    game.store.read().state.roleId, PASS_TID, BUSINESS_ID, 1, 7700120201, 6, 0,
    '{}', JSON.stringify({ pass_time: OPENED_AT, level: 9 }), new Date(NOW_MS).toISOString()
  ));
  const listed = await client.request(211, 8, codec.pack('pb_pass_record_req', { pass_tid: PASS_TID, id: BUSINESS_ID }));
  const value = codec.unpack('pb_pass_record', client.payloadOf(listed));
  assert.equal(value.pass_info_list.length, 1);
  assert.equal(String(value.pass_info_list[0].fight_id), '7700120201');
  game.store.inspect(db => db.prepare('INSERT INTO reward_claims VALUES (?,?,?,?)').run(
    game.store.currentRoleId(), 'mission_boss_clear', '4', new Date(NOW_MS).toISOString()
  ));

  await game.close();
  game = openGame(databasePath);
  client = await connectClient(t, game);
  const reopened = await client.request(211, 9, codec.pack('pb_pass_record_req', { pass_tid: PASS_TID, id: BUSINESS_ID }));
  const loginModules = new Map((await decodeEtf(client.payloadOf(client.login)))[2].value);
  const counts = codec.unpack('pb_mission_boss_pass', loginModules.get(8).value[4].value);
  assert.deepEqual(counts.pass_list.map(row => [row.key, row.value]), [[4, 1]]);
  assert.equal(codec.unpack('pb_pass_record', client.payloadOf(reopened)).pass_info_list.length, 1);
  // The chapter award claim survives the reopen and is not paid twice.
  const replayed = await client.request(89602, 12, codec.pack('pb_star_mission_chapter_award_req', {
    activity_id: '81001', award_tid: '10101'
  }));
  assert.equal(client.errorCode(replayed), 0);
  assert.equal(codec.unpack('pb_star_mission_chapter_award_rsp', client.payloadOf(replayed)).res_change.changes.length, 0);
  assert.equal(String(game.store.read().resources.get('175002').num), '150');
});
