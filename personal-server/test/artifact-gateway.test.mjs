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

const codec = createGameCodec();
const NOW = Date.UTC(2026, 10, 8, 4, 0, 0);
const OPENED_AT = Math.floor(Date.parse('2026-10-24T05:00:00+08:00') / 1000);
const LOW_ARTIFACT = 200110;
const LOW_PEER = 200210;
const FORGE_ARTIFACT = 300610;
const UR_ARTIFACT = 400110;
const CHIP_LOW = 423002;
const CHIP_UR = 7001002;
const UR_STONE = 339002;
const FORGE_LOW = 13002;
const BREAK_ITEM = 392002;
const LEVEL_ITEM = 391002;
const FLY_UP_ITEM = 647002;

function artifactRow(tid, overrides = {}) {
  return {
    tid: String(tid), num: 1, star: 0, star_node: 0, forge_list: [0, 0, 0], stage: 0,
    quality: tid === UR_ARTIFACT ? 60 : 40, level: 0, break_level: 0,
    is_fly_up: false, artifact_skin: 0, ...overrides
  };
}

function seedArtifacts(game) {
  game.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const module = modules.get(50);
    const bytes = rawBinary(module.value[0]);
    const info = bytes.length
      ? codec.unpack('pb_artifact_info', bytes)
      : { artifact_list: [], skill_list: [], lineup_list: [], fetter_list: [], inject_list: [], handbook_list: [] };
    info.artifact_list = [
      artifactRow(LOW_ARTIFACT, { level: 20 }),
      artifactRow(LOW_PEER, { quality: 40 }),
      artifactRow(FORGE_ARTIFACT, { quality: 50 }),
      artifactRow(UR_ARTIFACT, { star: 6 })
    ];
    module.value[0] = serializedBinary(codec.pack('pb_artifact_info', info));
    model.state.modules.value = [...modules];
    const groups = modules.get(6).value;
    while (groups.length <= 0) groups.push({ value: [], improper: false });
    const add = (tid, num) => {
      const entry = groups[0].value.length;
      groups[0].value.push(serializedBinary(Buffer.alloc(0)));
      model.resources.set(String(tid), { tid: String(tid), num: String(num), location: [6, 0, entry] });
    };
    for (const [tid, num] of [[CHIP_LOW, 1000], [CHIP_UR, 1000], [UR_STONE, 5], [FORGE_LOW, 100], [BREAK_ITEM, 100], [LEVEL_ITEM, 100000], [FLY_UP_ITEM, 20]]) add(tid, num);
  });
}

function loginModule(infoModules, moduleId) {
  const list = Array.isArray(infoModules) ? infoModules : infoModules.value;
  const entry = list.find(item => Number((Array.isArray(item) ? item : item.value)[0]) === moduleId);
  assert.ok(entry, 'login container carries module ' + moduleId);
  const fields = Array.isArray(entry) ? entry : entry.value;
  const slotContainer = fields[1];
  if (Buffer.isBuffer(slotContainer)) return slotContainer;
  if (Buffer.isBuffer(slotContainer.value)) return slotContainer.value;
  const slots = Array.isArray(slotContainer) ? slotContainer : slotContainer.value;
  const slot = slots[0];
  if (Buffer.isBuffer(slot)) return slot;
  if (Buffer.isBuffer(slot?.value)) return slot.value;
  return rawBinary(slot);
}

test('artifact upgrades and lineup changes reach the panel and mission over temporary TCP', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-artifact-gateway-'));
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: OPENED_AT,
    now: () => NOW,
    missionFightPlayback: true
  });
  seedArtifacts(game);
  let socket;
  t.after(async () => { socket?.destroy(); await game.close(); fs.rmSync(directory, { recursive: true, force: true }); });

  const address = await game.listen(0);
  socket = net.connect(address.port, '127.0.0.1');
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 }), queue = [], waiters = [];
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
  const request = async (type, seq, data) => {
    send(codec.pack('pb_c2s', { type, seq, data }));
    for (;;) {
      const reply = codec.unpack('pb_s2c', await next());
      if (reply.seq === seq) return reply;
    }
  };
  const etfRequest = async (type, seq, value) => request(type, seq, await encodeEtf(value));
  const payloadOf = reply => Buffer.from(reply.data ?? '', 'base64');

  const loginRequest = codec.pack('login', {
    server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: ''
  });
  const login = await request(909103, 1, loginRequest);
  assert.equal(login.err, undefined);
  const loginModules = (await decodeEtf(payloadOf(login)))[2];
  const artifactLogin = codec.unpack('pb_artifact_info', loginModule(loginModules, 50));
  assert.deepEqual(artifactLogin.artifact_list.map(row => Number(row.tid)).sort((a, b) => a - b), [LOW_ARTIFACT, LOW_PEER, FORGE_ARTIFACT, UR_ARTIFACT].sort((a, b) => a - b));
  assert.equal(Number(artifactLogin.artifact_list.find(row => Number(row.tid) === UR_ARTIFACT).star), 6);

  const starUp = await request(37060, 2, codec.pack('pb_artifact_star_up_req', { tid: LOW_ARTIFACT, times: 6 }));
  assert.equal(starUp.err, undefined);
  const starBack = codec.unpack('pb_artifact_back', payloadOf(starUp));
  assert.equal(Number(starBack.artifact.star), 1);
  assert.deepEqual(starBack.res.changes.map(change => [change.tid, change.diff_num]), [[String(CHIP_LOW), '-60']]);

  const forged = await request(37061, 3, codec.pack('pb_req_artifact_forge', {
    tid: String(FORGE_ARTIFACT), forge_list: [{ type: 1, forge_count: 62 }]
  }));
  assert.equal(forged.err, undefined);
  assert.equal(Number(codec.unpack('pb_artifact_back', payloadOf(forged)).artifact.forge_list[0]), 62);

  const fetter = await etfRequest(37069, 4, LOW_ARTIFACT);
  assert.equal(fetter.err, undefined);
  assert.ok(codec.unpack('pb_artifact_fetter', payloadOf(fetter)).fetter_list.includes(1));

  const breakthrough = await etfRequest(37071, 5, LOW_ARTIFACT);
  assert.equal(breakthrough.err, undefined);
  assert.equal(Number(codec.unpack('pb_artifact_break_level_up_rsp', payloadOf(breakthrough)).artifact.break_level), 1);

  const flyUp = await etfRequest(37074, 6, UR_ARTIFACT);
  assert.equal(flyUp.err, undefined);
  assert.equal(codec.unpack('pb_artifact_back', payloadOf(flyUp)).artifact.is_fly_up, true);

  const quality = await etfRequest(37062, 7, LOW_ARTIFACT);
  assert.equal(Number(quality.err?.err ?? quality.err), 5);

  const stored = game.store.transaction(model => {
    const module = new Map(model.state.modules.value).get(50);
    return codec.unpack('pb_artifact_info', rawBinary(module.value[0]));
  });
  assert.equal(Number(stored.artifact_list.find(row => Number(row.tid) === LOW_ARTIFACT).star), 1);
  const chip = game.store.transaction(model => model.resources.get(String(CHIP_LOW))?.num);
  assert.equal(Number(chip), 940);

  // Keep the captain test wave alive long enough to accumulate momentum.
  const presets = game.store.read().lineups;
  const team = presets.pre_lineups.find(row => row.index === presets.cur_pre_index);
  team.lineup.fighter_list = team.lineup.fighter_list.filter(row => ![2010201, 2020601].includes(Number(row.hero_id)));
  const saved = await request(209, 70, codec.pack('pb_edit_pre_lineup_req', {
    pre_lineup_list: [team], handle_types: ['0']
  }));
  assert.equal(saved.err, undefined);
  const playLineup = game.store.read().playLineups.find(row => row.type === 1);
  playLineup.team_list[0].artifact_list = [LOW_ARTIFACT];
  const equip = await request(208, 8, codec.pack('pb_edit_lineup_req', { lineup_list: [playLineup] }));
  assert.equal(equip.err, undefined);
  const relogin = await request(909103, 9, loginRequest);
  assert.equal(relogin.err, undefined);
  const readJourneyLineup = async loginReply => {
    const modules = (await decodeEtf(payloadOf(loginReply)))[2];
    const lineupLogin = codec.unpack('pb_lineup_login', loginModule(modules, 9));
    return lineupLogin.lineups
      .map(bytes => codec.unpack('pb_lineup', Buffer.from(bytes, 'base64')))
      .find(lineup => lineup.type === 1);
  };
  const savedLineup = await readJourneyLineup(relogin);
  assert.deepEqual(savedLineup.team_list[0].artifact_list, [LOW_ARTIFACT], 'login repair must preserve the play lineup artifact');
  const readPanel = async seq => {
    const response = await request(1316, seq, Buffer.from([131, 106]));
    assert.equal(response.err, undefined);
    return codec.unpack('pb_attr_lineup_all_info', payloadOf(response)).lineup_attr;
  };
  const before = await readPanel(10);
  const upgrade = await request(37070, 11, codec.pack('pb_artifact_level_up_req', { tid: LOW_ARTIFACT, times: 1 }));
  assert.equal(upgrade.err, undefined);
  const upgraded = codec.unpack('pb_artifact_level_up_rsp', payloadOf(upgrade));
  assert.equal(upgraded.artifact.level, 21);
  assert.ok(Number(upgraded.res_change.changes.find(row => Number(row.tid) === LEVEL_ITEM).diff_num) < 0);
  const after = await readPanel(12);
  const panelHp = panel => Number(panel.attr_list[0].fight_attr_list.find(row => row.key === 24).value);
  assert.ok(panelHp(after) > panelHp(before));

  const journey = await request(201, 13, codec.pack('pb_fight_request', {
    stm_type: 1,
    req: codec.pack('mission_fight_req', { mission_id: 30201 })
  }));
  assert.equal(journey.err, undefined);
  const battle = codec.unpack('pb_fight_response', payloadOf(journey)).report.battle_list[0];
  assert.deepEqual(battle.fighter_list.find(row => row.team === 1 && row.role_type === 3).ability_list, ['7002001051']);
  const actions = battle.action_list.map(bytes => codec.unpack('pb_generic', Buffer.from(bytes, 'base64')));
  const decode = (row, name) => codec.unpack(name, Buffer.from(row.bin, 'base64'));
  const cast = actions.filter(row => row.proto === 101).map(row => decode(row, 'pb_fat_action_before'))
    .find(row => row.src_id === 100 && row.ab_tid === '7002001051');
  assert.ok(cast, 'a gear change through 208 must produce a real captain action through 201');
  assert.equal(cast.type, 2);
  const result = actions.filter(row => row.proto === 106).map(row => decode(row, 'pb_fat_harm'))
    .find(row => row.id === cast.id);
  assert.ok(result.harm_list.some(row => row.src_id === 100 && Number(row.hp ?? 0) < Number(row.old_hp)));
  assert.ok(actions.filter(row => row.proto === 116).map(row => decode(row, 'pb_fat_attr_sync'))
    .some(row => row.id === cast.id && row.attr_list.some(attr =>
      attr.aim_id === 100 && attr.attr_type === 136 && attr.attr_val === '3')));
  assert.equal(Number(battle.fighter_list.find(row => row.uid === after.attr_list[0].tid).max_hp), panelHp(after));
  assert.equal(battle.atk_power, after.lineup_power);
  const settlement = await request(207, 14, codec.pack('pb_fight_settlement_request', { fight_type: 1 }));
  assert.equal(settlement.err, undefined);

  const { pre_lineups, cur_pre_index } = game.store.read().lineups;
  const preset = pre_lineups.find(row => row.index === cur_pre_index);
  preset.lineup.artifact_list = [LOW_PEER];
  const copy = await request(209, 15, codec.pack('pb_edit_pre_lineup_req', {
    pre_lineup_list: [preset], handle_types: ['0']
  }));
  assert.equal(copy.err, undefined);
  const copiedJourney = codec.unpack('pb_edit_pre_lineup_rsp', payloadOf(copy)).copy_lineup.find(lineup => lineup.type === 1);
  assert.deepEqual(copiedJourney.team_list[0].artifact_list, [LOW_PEER]);

  copiedJourney.team_list[0].artifact_list = [];
  const unequip = await request(208, 16, codec.pack('pb_edit_lineup_req', { lineup_list: [copiedJourney] }));
  assert.equal(unequip.err, undefined);
  // Older persisted single-team lineups can omit the default team ID.
  game.store.transaction(model => {
    delete model.playLineups.find(lineup => lineup.type === 1).team_list[0].team_id;
  });
  const loginAfterUnequip = await request(909103, 17, loginRequest);
  assert.equal(loginAfterUnequip.err, undefined);
  const emptyLineup = await readJourneyLineup(loginAfterUnequip);
  assert.deepEqual(emptyLineup.team_list[0].artifact_list, [], 'login must preserve an explicit empty list');
  const replay = await request(201, 18, codec.pack('pb_fight_request', {
    stm_type: 1,
    req: codec.pack('mission_fight_req', { mission_id: 30201 })
  }));
  assert.equal(replay.err, undefined);
  const replayBattle = codec.unpack('pb_fight_response', payloadOf(replay)).report.battle_list[0];
  assert.deepEqual(replayBattle.fighter_list.find(row => row.team === 1 && row.role_type === 3).ability_list, []);
  assert.ok(!replayBattle.action_list.map(bytes => codec.unpack('pb_generic', Buffer.from(bytes, 'base64')))
    .filter(row => row.proto === 101).some(row => decode(row, 'pb_fat_action_before').src_id === 100));
});
