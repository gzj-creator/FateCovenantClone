import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, encodeEtf, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';
import { readJourneyFightTables } from '../config/journey-fight-tables.mjs';
import { readPeakTowerTables } from '../config/peak-tower-tables.mjs';
import { readPeakTowerFightTables } from '../config/peak-tower-fight-tables.mjs';
import { readLineupTables } from '../config/lineup-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { resolveFightTeam } from '../game/fight-team-resolver.mjs';
import { buildNpcSkillLoadout } from '../game/hero-skill-loadout.mjs';
import { BATTLE_RESULT } from '../game/battle-engine.mjs';
import { createMissionFightService, effectiveFightLineupType } from '../game/mission-fight-service.mjs';
import { createEliteMissionBattle } from '../game/elite-mission-battle.mjs';
import { createPeakTowerService } from '../game/peak-tower-service.mjs';
import { createPeakTowerBattle, PEAK_TOWER_REPORT_TYPE } from '../game/peak-tower-battle.mjs';
import { previousMissionId } from '../game/mission-progress.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';

const codec = createGameCodec();
const missionTables = readMissionTables();
const journeyFightTables = readJourneyFightTables();
const peakTowerTables = readPeakTowerTables();
const peakTowerFightTables = readPeakTowerFightTables();
const lineupTables = readLineupTables();
const attributeTables = readAttributeTables();

const FIXED_NOW = Date.UTC(2026, 11, 23, 2, 0, 0);

function setMissionCursor(store, missionId) {
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const mod8 = modules.get(8);
    const current = codec.unpack('pb_mission', rawBinary(mod8.value[0]));
    current.mission_id = String(missionId);
    const nextMod8 = { ...mod8, value: [...mod8.value] };
    nextMod8.value[0] = serializedBinary(codec.pack('pb_mission', current));
    modules.set(8, nextMod8);
    model.state.modules.value = [...modules];
  });
}

function readMissionCursor(store) {
  const mod8 = new Map(store.state().modules.value).get(8);
  return codec.unpack('pb_mission', rawBinary(mod8.value[0])).mission_id;
}

function seedStrongRoster(store, count = 20, level = 240) {
  const heroTids = [...missionTables.heroes.Hero.keys()]
    .map(Number)
    .filter(tid => tid >= 1010101 && tid < 6000000)
    .slice(0, count);
  store.transaction(model => {
    model.resources.set('100012900', { tid: '100012900', num: '2000', produce_time: Math.floor(FIXED_NOW / 1000), location: [8, 2, 0] });
    const existing = new Set((model.heroInfo.hero_list ?? []).map(h => String(h.uid)));
    for (const tid of heroTids) {
      if (!existing.has(String(tid))) {
        const cfg = missionTables.heroes.Hero.get(tid);
        model.heroInfo.hero_list.push({
          tid: String(tid),
          uid: String(tid),
          count: 1,
          level,
          star: 6,
          star_progress: 0,
          breakthrough_level: 5,
          quality: Math.max(50, Number(cfg?.quality ?? 50)),
          relic: [],
          source_point_list: [],
          pendant_select_list: [],
          up_star_high_consume: []
        });
      }
    }
    for (const hero of model.heroInfo.hero_list) {
      hero.level = level;
      hero.star = Math.max(6, Number(hero.star ?? 0));
      hero.breakthrough_level = Math.max(5, Number(hero.breakthrough_level ?? 0));
    }
  });
  return store.read().heroInfo.hero_list.map(h => String(h.uid));
}

test('all 3,491 MissionTable sections and 9,000 PeakTower layers resolve teams, NPCs, Heroes, and skill loadouts cleanly', () => {
  assert.equal(missionTables.sections.size, 3491);
  let storyOnly = 0;
  let singleWave = 0;
  let bossMultiWave = 0;
  let multiTeam = 0;

  for (const [sectionId, section] of missionTables.sections) {
    const fightTid = Number(section.fight ?? 0);
    if (fightTid <= 0) {
      assert.ok(Number(section.story ?? 0) > 0, `Section ${sectionId} has neither fight nor story`);
      storyOnly += 1;
      continue;
    }
    const fight = journeyFightTables.Fight.get(fightTid);
    assert.ok(fight, `Missing JourneyFightTable.Fight[${fightTid}] for section ${sectionId}`);
    const resolved = resolveFightTeam({
      fight,
      side: 'def',
      teams: journeyFightTables.Team,
      fighters: journeyFightTables.Fighter,
      npcAttrs: attributeTables.NpcAttr,
      ratios: attributeTables.NpcAttrRatio,
      npcTable: missionTables.heroes.Npc,
      attributeTables
    });
    assert.equal(resolved.resolved, true, `Section ${sectionId} (fight ${fightTid}) failed team resolution: ${resolved.reason}`);
    if (resolved.teams.length === 1) singleWave += 1;
    else if (effectiveFightLineupType(fight, lineupTables) === 1) bossMultiWave += 1;
    else multiTeam += 1;

    for (const team of resolved.teams) {
      for (const entry of team.entries) {
        const npc = missionTables.heroes.Npc.get(Number(entry.npcTid));
        assert.ok(npc, `Section ${sectionId} missing Npc ${entry.npcTid}`);
        const hero = missionTables.heroes.Hero.get(Number(npc.relation_hero ?? entry.npcTid));
        assert.ok(hero, `Section ${sectionId} missing Hero for Npc ${entry.npcTid}`);
        const abilities = [
          ...(missionTables.heroes.Npc_Ability.get(Number(entry.npcTid))?.ability ?? []),
          ...(entry.fighter?.add_ab ?? [])
        ].map(Number);
        assert.ok(abilities.length > 0, `Section ${sectionId} Npc ${entry.npcTid} has empty abilities`);
        const loadout = buildNpcSkillLoadout(abilities);
        assert.ok(loadout.abilityId > 0, `Section ${sectionId} Npc ${entry.npcTid} produced invalid abilityId`);
      }
    }
    assert.equal((section.award ?? []).length, (section.award_n ?? []).length, `Section ${sectionId} award length mismatch`);
  }

  assert.equal(storyOnly, 8);
  assert.equal(singleWave, 842);
  assert.equal(bossMultiWave, 1, '10-10 (100210) is the 1v2 multi-wave boss stage');
  assert.equal(multiTeam, 2640, 'chapters 87..350 comprise 400 2v2 + 360 3v3 + 1880 4v4 stages');

  assert.equal(peakTowerFightTables.Fight.size, 9000);
  let towerSingle = 0;
  let towerMulti = 0;
  for (const [fightTid, fight] of peakTowerFightTables.Fight) {
    const resolved = resolveFightTeam({
      fight,
      side: 'def',
      teams: peakTowerFightTables.Team,
      fighters: peakTowerFightTables.Fighter,
      npcAttrs: attributeTables.NpcAttr,
      ratios: attributeTables.NpcAttrRatio,
      npcTable: missionTables.heroes.Npc,
      attributeTables
    });
    assert.equal(resolved.resolved, true, `PeakTower fight ${fightTid} failed team resolution: ${resolved.reason}`);
    if (resolved.teams.length === 1) towerSingle += 1;
    else towerMulti += 1;
  }
  assert.equal(towerSingle, 1150);
  assert.equal(towerMulti, 7850);
});

test('10-10 (100210) runs 1v2 two-wave boss battle (team_count 102), settles on 207, and handles 1v2 loss with LOSS=2', t => {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-10-10-', now: () => FIXED_NOW });
  const fight = createMissionFightService({ store: fixture.store, codec, playbackEnabled: true, now: () => FIXED_NOW });

  // 1. Weak level-1 team loses wave 1 of 10-10 -> battle_list has 1 wave, final_result is LOSS (2), cursor stays 100209.
  setMissionCursor(fixture.store, 100209);
  fixture.store.transaction(model => {
    for (const hero of model.heroInfo.hero_list) {
      hero.level = 1;
      hero.star = 0;
      hero.breakthrough_level = 0;
    }
  });
  const weakUids = fixture.store.read().heroInfo.hero_list.slice(0, 2).map((h, i) => ({ hero_id: String(h.uid), loc: i + 1 }));
  const lostStart = fight.execute(201, codec.pack('pb_fight_request', {
    fight_tid: 1010,
    stm_type: 0,
    req: codec.pack('mission_fight_req', { mission_id: 100210 }),
    loc: [{ team_id: 1, loc: weakUids }]
  }));
  const lostReport = codec.unpack('pb_fight_response', lostStart.data).report;
  assert.equal(lostReport.tid, '1010');
  assert.equal(lostReport.type, 1);
  assert.equal(lostReport.team_count, 102);
  assert.equal(lostReport.battle_list.length, 1, 'gauntlet stops when single player team loses wave 1');
  assert.equal(lostReport.final_result, BATTLE_RESULT.LOSS);
  const lostSettle = codec.unpack('pb_fight_settlement_response', fight.execute(207, codec.pack('pb_fight_settlement_request', { fight_type: 1 })).data);
  assert.equal(lostSettle.stm.result, BATTLE_RESULT.LOSS);
  assert.equal(readMissionCursor(fixture.store), '100209');

  // 2. Strong team beats both waves (9402700 then 9402800) and settles 100210 -> 100211 story -> 110201!
  const heroUids = seedStrongRoster(fixture.store, 8, 220);
  const oneTeam = [{ team_id: 1, loc: heroUids.slice(0, 6).map((uid, idx) => ({ hero_id: uid, loc: idx + 1 })) }];
  const winStart = fight.execute(201, codec.pack('pb_fight_request', {
    fight_tid: 1010,
    stm_type: 0,
    req: codec.pack('mission_fight_req', { mission_id: 100210 }),
    loc: oneTeam
  }));
  const winReport = codec.unpack('pb_fight_response', winStart.data).report;
  assert.equal(winReport.tid, '1010');
  assert.equal(winReport.type, 1);
  assert.equal(winReport.team_count, 102);
  assert.equal(winReport.finish ?? false, false);
  assert.equal(winReport.final_result, BATTLE_RESULT.WIN);
  assert.equal(winReport.battle_list.length, 2);
  assert.equal(winReport.battle_list[0].atk_team_index, 1);
  assert.equal(winReport.battle_list[0].def_team_index, 1);
  assert.deepEqual(winReport.battle_list[0].def_brief_lineup.team_list[0].fighter_list.map(f => Number(f.tid)), [9402700]);
  assert.equal(winReport.battle_list[1].atk_team_index, 1);
  assert.equal(winReport.battle_list[1].def_team_index, 2);
  assert.deepEqual(winReport.battle_list[1].def_brief_lineup.team_list[0].fighter_list.map(f => Number(f.tid)), [9402800]);
  assert.equal(readMissionCursor(fixture.store), '100209', '201 must not advance cursor before 207');

  const settled = codec.unpack('pb_fight_settlement_response', fight.execute(207, codec.pack('pb_fight_settlement_request', { fight_type: 1 })).data);
  assert.equal(settled.stm.result, BATTLE_RESULT.WIN);
  const settledMission = codec.unpack('mission_to_client', Buffer.from(settled.stm.stm_data, 'base64'));
  assert.equal(settledMission.mission.mission_id, '100210');
  assert.equal(readMissionCursor(fixture.store), '100210');

  // Story 10-11 (100211) immediately follows 10-10, then 11-1 (110201) is unlocked.
  const storyPassed = fight.passStory(100211);
  assert.equal(codec.unpack('pb_mission_rsp', storyPassed.data).mission.mission_id, '100211');
  assert.equal(readMissionCursor(fixture.store), '100211');

  const ch11Start = fight.execute(201, codec.pack('pb_fight_request', {
    fight_tid: 1101,
    stm_type: 0,
    req: codec.pack('mission_fight_req', { mission_id: 110201 }),
    loc: oneTeam
  }));
  assert.equal(codec.unpack('pb_fight_response', ch11Start.data).report.final_result, BATTLE_RESULT.WIN);
  fight.execute(207, codec.pack('pb_fight_settlement_request', { fight_type: 1 }));
  assert.equal(readMissionCursor(fixture.store), '110201');
});

test('multi-team journey (2v2 870201, 3v3 1270201, 4v4 1630201) and PeakTower (2v2 layer 1151, 5v5 layer 4501) enforce team counts and unique heroes', async t => {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-multi-all-', now: () => FIXED_NOW });
  const heroUids = seedStrongRoster(fixture.store, 30, 300);
  // Late-game chapters 87/127/163 and PeakTower layer 4501 have tens of millions
  // of enemy attack/HP; boost BaseAttrNew in the test attributeTables so we can
  // test full all-wave victories (2/2, 3/3, 4/4, 5/5) as well as wave-1 defeat.
  const endgameAttrTables = {
    ...attributeTables,
    BaseAttrNew: new Map([...attributeTables.BaseAttrNew.entries()].map(([k, row]) => [
      k,
      {
        ...row,
        hp: Number(row.hp ?? 1000) * 50000,
        hp_grow: Number(row.hp_grow ?? 10000) * 50000,
        attack: Number(row.attack ?? 100) * 50000,
        attack_grow: Number(row.attack_grow ?? 10000) * 50000,
        physical_def: Number(row.physical_def ?? 50) * 50000,
        physical_def_grow: Number(row.physical_def_grow ?? 5000) * 50000,
        magic_def: Number(row.magic_def ?? 50) * 50000,
        magic_def_grow: Number(row.magic_def_grow ?? 5000) * 50000
      }
    ]))
  };
  let useEndgameStats = false;
  const combatSnapshot = () => ({ attributeTables: useEndgameStats ? endgameAttrTables : attributeTables });
  const peakTower = createPeakTowerService({ store: fixture.store, codec, now: () => FIXED_NOW });
  const eliteBattle = createEliteMissionBattle({ store: fixture.store, codec, now: () => FIXED_NOW });
  const peakTowerBattle = createPeakTowerBattle({ store: fixture.store, codec, peakTower, now: () => FIXED_NOW });
  const fight = createMissionFightService({
    store: fixture.store,
    codec,
    playbackEnabled: true,
    eliteBattle,
    peakTowerBattle,
    combatSnapshot,
    now: () => FIXED_NOW
  });

  const makeTeams = teamCount => Array.from({ length: teamCount }, (_, ti) => ({
    team_id: ti + 1,
    loc: heroUids.slice(ti * 3, ti * 3 + 3).map((uid, li) => ({ hero_id: uid, loc: li + 1 }))
  }));

  // 1. 2v2 stage 870201 rejects 1-team bypass and cross-team duplicate heroes.
  setMissionCursor(fixture.store, previousMissionId(missionTables.sections, 870201));
  assert.throws(() => fight.execute(201, codec.pack('pb_fight_request', {
    fight_tid: 8701,
    req: codec.pack('mission_fight_req', { mission_id: 870201 }),
    loc: makeTeams(1)
  })), err => err.code === 5 && /requires 2 attacker teams/.test(err.message));

  assert.throws(() => fight.execute(201, codec.pack('pb_fight_request', {
    fight_tid: 8701,
    req: codec.pack('mission_fight_req', { mission_id: 870201 }),
    loc: [
      { team_id: 1, loc: [{ hero_id: heroUids[0], loc: 1 }] },
      { team_id: 2, loc: [{ hero_id: heroUids[0], loc: 2 }] }
    ]
  })), err => err.code === 5 && /duplicated across teams/.test(err.message));

  // Unboosted 2v2 loss stops immediately on wave 1 (FightReportKit.GetFailTeamIdx contract) and does not advance cursor.
  const prev870201 = previousMissionId(missionTables.sections, 870201);
  const lost87 = codec.unpack('pb_fight_response', fight.execute(201, codec.pack('pb_fight_request', {
    fight_tid: 8701,
    stm_type: 0,
    req: codec.pack('mission_fight_req', { mission_id: 870201 }),
    loc: makeTeams(2)
  })).data).report;
  assert.equal(lost87.team_count, 202);
  assert.equal(lost87.battle_list.length, 1);
  assert.equal(lost87.final_result, BATTLE_RESULT.LOSS);
  fight.execute(207, codec.pack('pb_fight_settlement_request', { fight_type: 1 }));
  assert.equal(readMissionCursor(fixture.store), String(prev870201));

  // Boosted endgame teams win all 2/3/4 waves on 87-1, 127-1, and 163-1.
  useEndgameStats = true;
  for (const [missionId, fightTid, teamsNeeded, expectedTeamCount] of [
    [870201, 8701, 2, 202],
    [1270201, 12701, 3, 303],
    [1630201, 16301, 4, 404]
  ]) {
    setMissionCursor(fixture.store, previousMissionId(missionTables.sections, missionId));
    const started = fight.execute(201, codec.pack('pb_fight_request', {
      fight_tid: fightTid,
      stm_type: 0,
      req: codec.pack('mission_fight_req', { mission_id: missionId }),
      loc: makeTeams(teamsNeeded)
    }));
    const report = codec.unpack('pb_fight_response', started.data).report;
    assert.equal(report.tid, String(fightTid));
    assert.equal(report.type, 1);
    assert.equal(report.team_count, expectedTeamCount);
    assert.equal(report.battle_list.length, teamsNeeded);
    for (let i = 0; i < teamsNeeded; i += 1) {
      assert.equal(report.battle_list[i].atk_team_index, i + 1);
      assert.equal(report.battle_list[i].def_team_index, i + 1);
    }
    fight.execute(207, codec.pack('pb_fight_settlement_request', { fight_type: 1 }));
    assert.equal(readMissionCursor(fixture.store), String(missionId));
  }

  // 2. PeakTower multi-team layers 1151 (2v2, lineup=28) and 4501 (5v5, lineup=146).
  for (const [layer, teamsNeeded, expectedTeamCount] of [
    [1151, 2, 202],
    [4501, 5, 505]
  ]) {
    fixture.store.inspect(db => {
      peakTower.state(fixture.store.state().roleId);
      db.prepare(`INSERT OR REPLACE INTO peak_tower_state
        (role_id, layer, max_layer, max_layer_time, award_time, buy_goods, sweep_day, sweep_used, tower_award, updated_at)
        VALUES (?, ?, ?, '', '', '[]', '', 0, '[]', '')`)
        .run(fixture.store.state().roleId, layer - 1, layer - 1);
    });
    const row = peakTowerTables.layers.get(layer);
    const towerRes = await fight.execute(201, codec.pack('pb_fight_request', {
      fight_tid: row.fight,
      stm_type: 1,
      req: codec.pack('peak_tower_req', { challenge_tid: layer }),
      loc: makeTeams(teamsNeeded)
    }));
    const towerReport = codec.unpack('pb_fight_response', towerRes.data).report;
    assert.equal(towerReport.type, PEAK_TOWER_REPORT_TYPE);
    assert.equal(towerReport.team_count, expectedTeamCount);
    assert.equal(towerReport.finish, true);
    assert.equal(towerReport.battle_list.length, teamsNeeded);
    assert.equal(peakTower.state(fixture.store.state().roleId).layer, layer);
  }
});

test('real temporary TCP gateway clears 10-10 (100210) -> story 100211 -> 11-1 (110201) and pushes 7201 on story 30205', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-10-10-tcp-'));
  const game = createLocalGame({
    databasePath: path.join(dir, 'game.sqlite'),
    statePath: path.join(dir, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: Math.floor(FIXED_NOW / 1000) - 20 * 86400,
    now: () => FIXED_NOW,
    random: () => 0.5,
    missionFightPlayback: true
  });
  let socket;
  t.after(async () => {
    socket?.destroy();
    await game.close();
    fs.rmSync(dir, { recursive: true, force: true });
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
  const pushed = [];
  const call = async (type, payload = Buffer.alloc(0)) => {
    const cur = ++seq;
    send(codec.pack('pb_c2s', { type, seq: cur, data: payload }));
    for (;;) {
      const frame = codec.unpack('pb_s2c', await next());
      if (frame.seq === cur) return frame;
      pushed.push(frame);
    }
  };
  const loginPayload = codec.pack('login', {
    server_id: 1,
    channel_uid: 'local-user',
    verify_code: 'test-session',
    channel_extra: ''
  });
  assert.equal((await call(909103, loginPayload)).err, undefined);

  // First verify story 30205 via 508 emits mission.progress and unlocks gated FunOpen features online.
  setMissionCursor(game.store, 30204);
  pushed.length = 0;
  const pass30205 = await call(508, await encodeEtf([30205]));
  assert.equal(pass30205.err, undefined);
  await new Promise(resolve => setTimeout(resolve, 25));
  while (queue.length) pushed.push(codec.unpack('pb_s2c', queue.shift()));
  assert.ok(pushed.some(frame => frame.type === 7201), '508 passStory(30205) must reconcile FunOpen and push 7201 online');

  // Now replicate live role 100001 at 100209 -> clear 100210 -> pass 100211 -> clear 110201 -> relogin.
  const heroUids = seedStrongRoster(game.store, 8, 220);
  const loc = [{ team_id: 1, loc: heroUids.slice(0, 6).map((uid, i) => ({ hero_id: uid, loc: i + 1 })) }];
  setMissionCursor(game.store, 100209);

  const fight1010 = await call(201, codec.pack('pb_fight_request', {
    fight_tid: 1010,
    stm_type: 0,
    req: codec.pack('mission_fight_req', { mission_id: 100210 }),
    loc
  }));
  assert.equal(fight1010.err, undefined);
  const decoded1010 = codec.unpack('pb_fight_response', Buffer.from(fight1010.data, 'base64'));
  assert.equal(decoded1010.report.team_count, 102);
  assert.equal(decoded1010.report.battle_list.length, 2);
  assert.equal(decoded1010.report.final_result, 1);

  const settle1010 = await call(207, codec.pack('pb_fight_settlement_request', { fight_type: 1 }));
  assert.equal(settle1010.err, undefined);

  const pass1011 = await call(508, await encodeEtf([100211]));
  assert.equal(pass1011.err, undefined);

  const fight1101 = await call(201, codec.pack('pb_fight_request', {
    fight_tid: 1101,
    stm_type: 0,
    req: codec.pack('mission_fight_req', { mission_id: 110201 }),
    loc
  }));
  assert.equal(fight1101.err, undefined);
  assert.equal((await call(207, codec.pack('pb_fight_settlement_request', { fight_type: 1 }))).err, undefined);

  const relogin = await call(909103, loginPayload);
  assert.equal(relogin.err, undefined);
  const reloginPayload = await decodeEtf(Buffer.from(relogin.data, 'base64'));
  const infoModules = reloginPayload[2];
  const list = Array.isArray(infoModules) ? infoModules : infoModules.value;
  const entry = list.find(item => Number((Array.isArray(item) ? item : item.value)[0]) === 8);
  assert.ok(entry, 'relogin container carries module 8');
  const fields = Array.isArray(entry) ? entry : entry.value;
  const slotContainer = fields[1];
  const slots = Array.isArray(slotContainer) ? slotContainer : slotContainer.value;
  const slot0 = slots[0];
  const mod8Bytes = Buffer.isBuffer(slot0) ? slot0 : (Buffer.isBuffer(slot0?.value) ? slot0.value : rawBinary(slot0));
  assert.equal(codec.unpack('pb_mission', mod8Bytes).mission_id, '110201');
  assert.equal(readMissionCursor(game.store), '110201');
});
