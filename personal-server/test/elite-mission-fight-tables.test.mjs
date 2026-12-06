import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readEliteMissionFightTables } from '../config/elite-mission-fight-tables.mjs';
import { resolveFightTeam } from '../game/fight-team-resolver.mjs';
import { buildNpcSkillLoadout } from '../game/hero-skill-loadout.mjs';
import { createEliteMissionBattle } from '../game/elite-mission-battle.mjs';
import { createMissionFightService } from '../game/mission-fight-service.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const missionTables = readMissionTables();
const attributeTables = readAttributeTables();
const heroTables = readHeroTables();
const eliteFightTables = readEliteMissionFightTables();
const FIXED_NOW = 1794000000000;
const STAMINA = '100012900';

const heroes = [
  { hero_id: '2010101', loc: 6 },
  { hero_id: '2010201', loc: 4 },
  { hero_id: '1020601', loc: 2 },
  { hero_id: '2020601', loc: 5 }
];

function setEliteMission(store, missionId) {
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(140, serializedBinary(codec.pack('pb_elite_mission', { mission_id: String(missionId) })));
    model.state.modules.value = [...modules];
  });
}

function boostHeroTeam(store, level = 150) {
  store.transaction(model => {
    for (const hero of model.heroInfo.hero_list) {
      hero.level = level;
      hero.star = Math.max(Number(hero.star ?? 1), 10);
      hero.quality = Math.max(Number(hero.quality ?? 1), 50);
    }
    for (const cell of model.heroInfo.cell_list ?? []) {
      cell.level = level;
    }
  });
}

function eliteModule(store) {
  const entry = new Map(store.read().state.modules.value).get(140);
  const bytes = Array.isArray(entry?.value) ? rawBinary(entry.value[0]) : Buffer.from(entry?.value?.data ?? []);
  if (!bytes.length) return { mission_id: '0', boss_bin: '', box_award_bin: '' };
  return codec.unpack('pb_elite_mission', bytes);
}

const staminaOf = store => BigInt(store.read().resources.get(STAMINA)?.num ?? 0);

test('EliteMissionFightTable covers all 4,585 stages and 90 bosses with 100% NpcAttr & skill resolution', () => {
  assert.equal(eliteFightTables.Fight.size, 4675);
  assert.equal(eliteFightTables.Team.size, 15025);
  assert.equal(eliteFightTables.Fighter.size, 900);

  const uniqueNpcs = new Set();
  for (const row of tables.EliteMission.values()) {
    const fight = eliteFightTables.Fight.get(Number(row.fight));
    assert.ok(fight, `Missing Fight row for stage ${row.tid} (${row.fight})`);
    const resolved = resolveFightTeam({
      fight, side: 'def', teams: eliteFightTables.Team, fighters: eliteFightTables.Fighter,
      npcAttrs: attributeTables.NpcAttr, ratios: attributeTables.NpcAttrRatio,
      npcTable: heroTables.Npc, attributeTables
    });
    assert.equal(resolved.resolved, true, `Failed to resolve stage ${row.tid} (${row.fight}): ${resolved.reason}`);
    for (const team of resolved.teams) {
      for (const entry of team.entries) uniqueNpcs.add(entry.npcTid);
    }
  }

  for (const boss of tables.Boss.values()) {
    const fight = eliteFightTables.Fight.get(Number(boss.fight));
    assert.ok(fight, `Missing Fight row for boss ${boss.tid} (${boss.fight})`);
    const resolved = resolveFightTeam({
      fight, side: 'def', teams: eliteFightTables.Team, fighters: eliteFightTables.Fighter,
      npcAttrs: attributeTables.NpcAttr, ratios: attributeTables.NpcAttrRatio,
      npcTable: heroTables.Npc, attributeTables
    });
    assert.equal(resolved.resolved, true, `Failed to resolve boss ${boss.tid} (${boss.fight}): ${resolved.reason}`);
    for (const team of resolved.teams) {
      for (const entry of team.entries) uniqueNpcs.add(entry.npcTid);
    }
  }

  assert.equal(uniqueNpcs.size, 73);
  for (const npcTid of uniqueNpcs) {
    const npc = heroTables.Npc.get(npcTid);
    assert.ok(npc, `Missing Npc row ${npcTid}`);
    const hero = heroTables.Hero.get(Number(npc.relation_hero ?? npcTid));
    assert.ok(hero, `Missing Hero row for Npc ${npcTid}`);
    const abilities = heroTables.Npc_Ability.get(npcTid)?.ability ?? [];
    const loadout = buildNpcSkillLoadout(abilities);
    assert.ok(loadout.abilityId > 0, `Invalid skill loadout for Npc ${npcTid}`);
  }
});

test('default elite battle resolves stage 101 (15000101) from EliteMissionFightTable for async 201->207 and sync stm_type=1', async t => {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-elite-real-' });
  boostHeroTeam(fixture.store, 150);
  const battle = createEliteMissionBattle({
    store: fixture.store, codec, tables, missionTables, attributeTables, now: () => FIXED_NOW
  });
  const fight = createMissionFightService({ store: fixture.store, codec, playbackEnabled: true, now: () => FIXED_NOW, eliteBattle: battle });

  const before = staminaOf(fixture.store);
  const startRes = fight.execute(201, codec.pack('pb_fight_request', {
    fight_tid: 15000101,
    stm_type: 0,
    req: codec.pack('pb_elite_mission_req', { mission_id: 101 }),
    loc: [{ team_id: 1, loc: heroes }]
  }));
  const decoded = codec.unpack('pb_fight_response', startRes.data);
  const report = decoded.report;
  assert.equal(report.tid, '15000101');
  assert.equal(report.type, 6);
  assert.equal(report.team_count, 101);
  assert.ok(!report.finish, 'STM_TYPE_ASYNC (0) waits for 207 settlement');
  assert.equal(report.battle_list.length, 1);
  const defTids = report.battle_list[0].def_brief_lineup.team_list[0].fighter_list.map(f => Number(f.tid));
  assert.deepEqual(defTids, [9302000, 9302000, 9302000, 9302200, 9302100, 9302200]);
  assert.ok(report.battle_list[0].action_list.length > 0);
  assert.equal(staminaOf(fixture.store), before, 'async 201 must not consume stamina before 207');

  const settled = await fight.execute(207, Buffer.alloc(0));
  const stm = codec.unpack('pb_fight_settlement_response', settled.data).stm;
  const back = codec.unpack('pb_elite_mission_back', Buffer.from(stm.stm_data, 'base64'));
  assert.equal(staminaOf(fixture.store), before - 5n);
  if (report.final_result === 1) {
    assert.equal(back.mission_info.mission_id, '101');
  }

  // Sync instant-kill (STM_TYPE_SYNC = 1) commits on 201 with report.finish = true.
  const beforeSync = staminaOf(fixture.store);
  const syncRes = fight.execute(201, codec.pack('pb_fight_request', {
    fight_tid: 15000101,
    stm_type: 1,
    req: codec.pack('pb_elite_mission_req', { mission_id: 101 }),
    loc: [{ team_id: 1, loc: heroes }]
  }));
  const syncDecoded = codec.unpack('pb_fight_response', syncRes.data);
  assert.equal(syncDecoded.report.finish, true, 'STM_TYPE_SYNC (1) commits immediately on 201');
  assert.equal(staminaOf(fixture.store), beforeSync - 5n);
  const syncBack = codec.unpack('pb_elite_mission_back', Buffer.from(syncDecoded.stm.stm_data, 'base64'));
  assert.ok(Array.isArray(syncBack.res.changes) && syncBack.res.changes.length > 0);

  // Redundant 207 after sync settlement replays idempotently without double-charging.
  const replay = await fight.execute(207, Buffer.alloc(0));
  assert.equal(staminaOf(fixture.store), beforeSync - 5n);
  assert.deepEqual(codec.unpack('pb_fight_settlement_response', replay.data).stm.stm_data, syncDecoded.stm.stm_data);
});

test('real-table boss 1 (15900001) enforces chapter-end gate and runs 1v2 multi-wave battle (type 114, team_count 102)', async t => {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-elite-boss-' });
  boostHeroTeam(fixture.store, 200);
  const battle = createEliteMissionBattle({
    store: fixture.store, codec, tables, missionTables, attributeTables, now: () => FIXED_NOW
  });
  const fight = createMissionFightService({ store: fixture.store, codec, playbackEnabled: true, now: () => FIXED_NOW, eliteBattle: battle });

  // Chapter 1 has stages 101..105; at 104 boss 1 must still be locked.
  setEliteMission(fixture.store, 104);
  assert.throws(() => fight.execute(201, codec.pack('pb_fight_request', {
    fight_tid: 15900001, stm_type: 0, req: codec.pack('pb_elite_mission_req', { boss_id: 1 }), loc: [{ team_id: 1, loc: heroes }]
  })), /not open/);

  // Clearing 105 unlocks boss 1 (fight 15900001: type 114, 2 boss waves [9402500] and [9402600]).
  setEliteMission(fixture.store, 105);
  const started = fight.execute(201, codec.pack('pb_fight_request', {
    fight_tid: 15900001, stm_type: 0, req: codec.pack('pb_elite_mission_req', { boss_id: 1 }), loc: [{ team_id: 1, loc: heroes }]
  }));
  const report = codec.unpack('pb_fight_response', started.data).report;
  assert.equal(report.tid, '15900001');
  assert.equal(report.type, 114);
  assert.equal(report.team_count, 102);
  assert.ok(report.battle_list.length >= 1 && report.battle_list.length <= 2);
  assert.equal(report.battle_list[0].atk_team_index, 1);
  assert.equal(report.battle_list[0].def_team_index, 1);
  assert.deepEqual(report.battle_list[0].def_brief_lineup.team_list[0].fighter_list.map(f => Number(f.tid)), [9402500]);
  if (report.battle_list[0].result === 1) {
    assert.equal(report.battle_list.length, 2);
    assert.equal(report.battle_list[1].atk_team_index, 1);
    assert.equal(report.battle_list[1].def_team_index, 2);
    assert.deepEqual(report.battle_list[1].def_brief_lineup.team_list[0].fighter_list.map(f => Number(f.tid)), [9402600]);
  }
});

test('real-table multi-team stage 4101 (15004101) and boss 11 (type 6) emit 2v2 reports with team_count 202', async t => {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-elite-multi-' });
  boostHeroTeam(fixture.store, 200);
  setEliteMission(fixture.store, 4010);
  const battle = createEliteMissionBattle({
    store: fixture.store, codec, tables, missionTables, attributeTables, now: () => FIXED_NOW
  });
  const fight = createMissionFightService({ store: fixture.store, codec, playbackEnabled: true, now: () => FIXED_NOW, eliteBattle: battle });

  const twoTeams = [
    { team_id: 1, loc: [heroes[0], heroes[1]] },
    { team_id: 2, loc: [heroes[2], heroes[3]] }
  ];
  const stageRes = fight.execute(201, codec.pack('pb_fight_request', {
    fight_tid: 15004101, stm_type: 0, req: codec.pack('pb_elite_mission_req', { mission_id: 4101 }), loc: twoTeams
  }));
  const stageReport = codec.unpack('pb_fight_response', stageRes.data).report;
  assert.equal(stageReport.tid, '15004101');
  assert.equal(stageReport.type, 6);
  assert.equal(stageReport.team_count, 202);
  assert.equal(stageReport.battle_list[0].atk_team_index, 1);
  assert.equal(stageReport.battle_list[0].def_team_index, 1);
  if (stageReport.battle_list[0].result === 1) {
    assert.equal(stageReport.battle_list.length, 2);
    assert.equal(stageReport.battle_list[1].atk_team_index, 2);
    assert.equal(stageReport.battle_list[1].def_team_index, 2);
  }
  fight.execute(202, codec.pack('pb_fight_exit', { is_force: true }));

  const boss11 = tables.Boss.get(11);
  const boss11ChapterLast = [...tables.EliteMission.values()]
    .filter(r => Number(r.belong_chapter) === Number(boss11.open_chapter))
    .sort((a, b) => Number(b.index) - Number(a.index))[0];
  setEliteMission(fixture.store, boss11ChapterLast.tid);
  const boss11Res = fight.execute(201, codec.pack('pb_fight_request', {
    fight_tid: boss11.fight, stm_type: 0, req: codec.pack('pb_elite_mission_req', { boss_id: 11 }), loc: twoTeams
  }));
  const boss11Report = codec.unpack('pb_fight_response', boss11Res.data).report;
  assert.equal(boss11Report.tid, String(boss11.fight));
  assert.equal(boss11Report.type, 6, 'Boss 11..90 advertise Fight.type = 6');
  assert.equal(boss11Report.team_count, 202);
});

test('temporary TCP gateway runs default elite 101 (15000101) without eliteEnemies injection and persists on relogin', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-elite-real-tcp-'));
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: 1792789200,
    now: () => FIXED_NOW,
    random: () => 0.5,
    missionFightPlayback: true
  });
  let socket;
  t.after(async () => { socket?.destroy(); await game.close(); fs.rmSync(directory, { recursive: true, force: true }); });

  const address = await game.listen(0);
  const connectAndLogin = async () => {
    const sock = net.connect(address.port, '127.0.0.1');
    const decoder = new GameFrameDecoder({ maxPayloadBytes: 2 * 1024 * 1024 }), queue = [], waiters = [];
    sock.on('data', chunk => { for (const data of decoder.push(chunk)) { if (waiters.length) waiters.shift()(data); else queue.push(data); } });
    const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Gateway response timeout')), 5000);
      waiters.push(data => { clearTimeout(timer); resolve(data); });
    });
    const send = payload => sock.write(encodeGameFrame(payload));
    await once(sock, 'connect');
    send(Buffer.from('verify'));
    const parsed = parseServerChallenge(await next()), key = 'ClientKey1234567';
    send(Buffer.concat([Buffer.from(key), localAesBeforeFinal(parsed.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }), parsed.rawFlags, Buffer.from('1.55.090365')]));
    const request = async (type, seq, data) => {
      send(codec.pack('pb_c2s', { type, seq, data }));
      while (true) {
        const msg = codec.unpack('pb_s2c', await next());
        if (Number(msg.seq) === seq) return msg;
      }
    };
    const login = await request(909103, 1, codec.pack('login', { server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: '' }));
    assert.equal((await decodeEtf(Buffer.from(login.data, 'base64')))[0], 1);
    return { sock, request };
  };

  const first = await connectAndLogin();
  socket = first.sock;
  const start = await first.request(201, 2, codec.pack('pb_fight_request', {
    fight_tid: 15000101,
    stm_type: 0,
    req: codec.pack('pb_elite_mission_req', { mission_id: 101 }),
    loc: [{ team_id: 1, loc: heroes }]
  }));
  assert.equal(start.err, undefined, 'Real-table 15000101 must not fail with code 5');
  const report = codec.unpack('pb_fight_response', Buffer.from(start.data, 'base64')).report;
  assert.equal(report.tid, '15000101');
  assert.equal(report.type, 6);
  assert.equal(report.team_count, 101);
  assert.equal(report.battle_list[0].def_brief_lineup.team_list[0].fighter_list.length, 6);

  const settle = await first.request(207, 3, Buffer.alloc(0));
  assert.equal(settle.err, undefined);
  const expectedMissionId = eliteModule(game.store).mission_id;
  first.sock.destroy();

  const second = await connectAndLogin();
  socket = second.sock;
  assert.equal(eliteModule(game.store).mission_id, expectedMissionId);
  second.sock.destroy();
});
