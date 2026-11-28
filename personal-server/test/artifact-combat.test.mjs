import assert from 'node:assert/strict';
import test from 'node:test';
import { readArtifactTables } from '../config/artifact-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { readHeroBondTables } from '../config/hero-bond-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { assembleLineup, createLineupAttributeCache } from '../game/attribute-service.mjs';
import { EffectExecutor } from '../game/effects/effect-executor.mjs';
import { loadSkillDatabase } from '../game/effects/skill-integration.mjs';
import { applyLineupFetters } from '../game/lineup-fetter.mjs';
import { collectArtifactAttributes, equippedArtifactAbilities } from '../game/artifact-rules.mjs';
import { reportBattle } from '../game/mission-fight-service.mjs';
import { rosterFor, simulatePvpBattle } from '../game/pvp-battle.mjs';
import { simulateBattle } from '../game/battle-engine.mjs';
import { createGameCodec, serializedBinary } from '../protocol/game-codec.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';

const codec = createGameCodec();
const heroTables = readHeroTables();
const attributeTables = readAttributeTables();
const starterStaff = 200110;
const starterBlade = 200210;

function modelFor(t) {
  return createGameFixture(t, codec, { seed: { freshAccount: true } }).store.read();
}

function saveArtifacts(model, info) {
  new Map(model.state.modules.value).get(50).value[0] = serializedBinary(codec.pack('pb_artifact_info', info));
}

function journeyTeam(model) {
  return model.playLineups.find(lineup => lineup.type === 1).team_list[0];
}

function battleFor(model) {
  return reportBattle(codec, model, { missionId: 10202 }, {}, attributeTables);
}

function statWithBonus(entry, key, rateKey, amount) {
  const value = attr => entry.sources.filter(row => row.key === attr).reduce((sum, row) => sum + row.value, 0);
  return Math.floor((value(key) + amount) * (1 + value(rateKey) / 10000));
}

const captain = (battle, side = 1) => battle.fighter_list.find(unit => unit.team === side && unit.role_type === 3);
const attr = (unit, type) => unit.init_attr.find(row => row.type === type)?.value;
const owned = (tid, fields) => ({ tid: String(tid), num: 1, ...fields });

test('artifact development updates a cached panel and real mission/PvP inputs while benched', t => {
  const model = modelFor(t);
  const cache = createLineupAttributeCache();
  const readPanel = () => cache.get({ model, heroTables, attributeTables });
  const before = readPanel().lineup_attr;
  const entriesBefore = assembleLineup({ model, heroTables, attributeTables }).entries;
  saveArtifacts(model, {
    artifact_list: [owned(starterStaff, { level: 2, star_node: 2, break_level: 2, stage: 2, forge_list: [1, 2, 3] })],
    handbook_list: [{ key: starterStaff, value: 4001 }]
  });
  const panel = readPanel().lineup_attr;
  assert.notEqual(panel, before);
  assert.ok(Number(panel.lineup_power) > Number(before.lineup_power));
  const after = assembleLineup({ model, heroTables, attributeTables }).entries;
  for (const [index, hero] of after.entries()) {
    const baseline = entriesBefore[index];
    assert.equal(hero.stats.hp, statWithBonus(baseline, 24, 25, 3740));
    assert.equal(hero.stats.attack, statWithBonus(baseline, 2, 3, 915));
    assert.equal(hero.stats.physicalDefense, statWithBonus(baseline, 8, 9, 392));
    assert.equal(hero.stats.magicDefense, statWithBonus(baseline, 13, 14, 392));
  }
  const journey = battleFor(model);
  assert.equal(journey.atk_power, panel.lineup_power);
  assert.equal(journey.simulation.attackers[0].maxHp, after[0].stats.hp);
  assert.equal(journey.fighter_list.find(unit => unit.id === journey.simulation.attackers[0].id).attack, after[0].stats.attack);
  assert.deepEqual(captain(journey).ability_list, []);
  assert.equal(attr(captain(journey), 95), 950);
  assert.equal(attr(captain(journey), 97), 450);
  const opponent = modelFor(t);
  const pvp = simulatePvpBattle({ codec, attacker: rosterFor({ model }), defender: rosterFor({ model: opponent }), seedText: 'artifact-stats' });
  assert.equal(pvp.simulation.attackers[0].maxHp, after[0].stats.hp);
  assert.equal(pvp.simulation.defenders[0].maxHp, entriesBefore[0].stats.hp);
});

test('only earned artifact fetter rows supply team and captain stats, including actual damage modifiers', t => {
  const model = modelFor(t);
  journeyTeam(model).fighter_list = journeyTeam(model).fighter_list.slice(0, 1);
  const before = assembleLineup({ model, heroTables, attributeTables }).entries[0];
  const inventory = [owned(starterStaff), owned(starterBlade), owned(300410, { star: 9 })];
  saveArtifacts(model, { artifact_list: inventory });
  const defender = rosterFor({ model });
  saveArtifacts(model, { artifact_list: inventory, fetter_list: [1, 1, 4, 54, 55, 999999] });
  const after = assembleLineup({ model, heroTables, attributeTables }).entries[0];
  assert.equal(after.fightAttrs[42], 200);
  assert.equal(after.fightAttrs[47], 200);
  // 600 + 600 + 88,800 base artifact HP, with no locked rank-3 fetter.
  assert.equal(after.stats.hp, statWithBonus(before, 24, 25, 90000));
  const battle = battleFor(model);
  const heroId = battle.simulation.attackers[0].id;
  assert.equal(attr(captain(battle), 2), 2000);
  assert.equal(attr(battle.fighter_list.find(unit => unit.id === heroId), 42), 200);
  const duel = attacker => simulatePvpBattle({ codec, attacker, defender, seedText: 'artifact-fetter' });
  const withoutFetter = duel(defender);
  const withFetter = duel(rosterFor({ model }));
  const dealt = report => report.simulation.events.flatMap(event => event.harms ?? []).find(hit => hit.srcId === heroId).value;
  const taken = report => report.simulation.events.flatMap(event => event.harms ?? []).find(hit => hit.aimId === heroId).value;
  assert.ok(dealt(withFetter) > dealt(withoutFetter));
  assert.ok(taken(withFetter) < taken(withoutFetter));
});

test('artifact-specific hero protection is used only for an artifact damage action', () => {
  const catalog = loadSkillDatabase();
  const skills = catalog.heroes.flatMap(hero => hero.skills).filter(skill => skill.id === '120000045');
  assert.equal(skills.length, 2);
  for (const skill of skills) {
    assert.equal(skill.implementation.effects[0].effect.actionType, 'artifact');
    assert.equal(skill.implementation.triggers[0].effect.effect.actionType, 'artifact');
  }

  const combatant = { maxHp: 10000, attack: 100, defense: 0, speed: 100, critChance: 0, initialEnergy: 0 };
  const simulate = skills => simulateBattle({
    attackers: [{ ...combatant, id: 1, loc: 1, skills }],
    defenders: [{ ...combatant, id: 2, loc: 1, skills: [] }],
    maxRounds: 3,
    seed: 5
  });
  const normalHits = battle => battle.events.flatMap(event => event.harms ?? []).map(hit => hit.value);
  const withPassive = simulate([skills[0]]);
  assert.deepEqual(normalHits(withPassive), normalHits(simulate([])));
  const endOfRound = round => withPassive.events.findIndex(event => event.kind === 'round-end' && event.round === round);
  const expiry = withPassive.events.findIndex(event => event.type === 'status-expire' && event.target === 1);
  assert.ok(expiry > endOfRound(1) && expiry < endOfRound(2));

  const hero = tid => ({ tid, camp: heroTables.Hero.get(tid).camp, profession: heroTables.Hero.get(tid).profession, init_attr: [] });
  const luna = hero(1030101);
  const bond = readHeroBondTables().Fetter.get(1030101).lineup_args;
  const party = [luna, ...bond.map(hero)];
  applyLineupFetters(party, attributeTables);
  assert.equal(attr(luna, 94), 3500);
  const attacker = { id: 1, attack: 100 };
  const hit = actionType => new EffectExecutor({ actionContext: { actionType } }).executeDamage(
    { type: 'damage', magnitude: 100, variance: 1, canCrit: false }, attacker,
    { ...luna, id: 2, alive: true, hp: 1000, maxHp: 1000, defense: 0 }
  ).value;
  assert.equal(hit('normal'), 100);
  assert.equal(hit('ultimate'), 100);
  assert.equal(hit('artifact'), 65);
});

test('each eligible row in the 130-row artifact fetter table contributes exactly once to its configured scope', t => {
  const model = modelFor(t);
  const { fetters } = readArtifactTables();
  assert.equal(fetters.size, 130);
  const difference = (before, after) => [...after].map(([attr, value]) => [attr, value - (before.get(attr) ?? 0)])
    .filter(([, change]) => change !== 0).sort(([a], [b]) => a - b);
  for (const row of fetters.values()) {
    const artifactList = row.artifact.map(([tid, star]) => owned(tid, { star }));
    saveArtifacts(model, { artifact_list: artifactList });
    const base = collectArtifactAttributes({ model, codec });
    saveArtifacts(model, { artifact_list: artifactList, fetter_list: [row.tid, row.tid] });
    const active = collectArtifactAttributes({ model, codec });
    assert.deepEqual(difference(base.heroAttrs, active.heroAttrs), [...row.attr_hero].sort(([a], [b]) => a - b), `hero ${row.tid}`);
    assert.deepEqual(difference(base.captainAttrs, active.captainAttrs), [...row.attr_lead].sort(([a], [b]) => a - b), `captain ${row.tid}`);
  }
});

test('journey and PvP report only that side’s equipped artifact ability IDs at the saved stars', t => {
  const model = modelFor(t);
  const opponent = modelFor(t);
  saveArtifacts(model, { artifact_list: [owned(starterStaff, { star: 5 }), owned(starterBlade, { star: 3 }), owned(300110)] });
  saveArtifacts(opponent, { artifact_list: [owned(400110)] });
  journeyTeam(model).artifact_list = [starterBlade, starterStaff, 400110];
  journeyTeam(opponent).artifact_list = [400110];
  const journey = battleFor(model);
  const wire = codec.unpack('pb_fight_report_battle', codec.pack('pb_fight_report_battle', journey));
  assert.deepEqual(captain(wire).ability_list, ['7002002053', '7002001055']);
  assert.equal(journey.simulation.attackers.length, 2);
  assert.ok(journey.simulation.events.every(event => event.srcId !== 100));

  const pvp = simulatePvpBattle({ codec, attacker: rosterFor({ model }), defender: rosterFor({ model: opponent }), seedText: 'artifact-skills' });
  assert.deepEqual(captain(pvp.battle, 1).ability_list.map(Number), [7002002053, 7002001055]);
  assert.deepEqual(captain(pvp.battle, 2).ability_list.map(Number), [7003010055]);
  assert.equal(pvp.simulation.defenders.length, 2);
});

test('each of the 18 artifacts resolves its own active star rows, costs and intervals', t => {
  const model = modelFor(t);
  const tables = readArtifactTables();
  const baseRecords = [...tables.artifacts.values()].map(row => owned(row.tid));
  saveArtifacts(model, { artifact_list: baseRecords });
  const { owned: inventory } = collectArtifactAttributes({ model, codec });
  assert.equal(inventory.size, 18);
  const selected = equippedArtifactAbilities({ artifact_list: baseRecords.map(row => Number(row.tid)) }, inventory);
  assert.deepEqual(selected.map(row => row.tid), [...tables.artifacts.values()].map(row => row.ability));
  const rawActive = new Set();
  const allRows = [...tables.artifacts.keys()].flatMap(tid => tables.abilitiesForArtifact(tid));
  assert.equal(allRows.length, 195);
  for (const row of allRows) {
    if (!row.momentum_cost) continue;
    const tid = row.relation_artifact;
    const state = inventory.get(tid);
    const quality = state.quality === 40 && row.tid === state.config.up_quality_ability ? 50 : state.quality;
    const atRank = new Map([[tid, { ...state, quality, star: row.relation_star }]]);
    const [ability] = equippedArtifactAbilities({ artifact_list: [tid, tid] }, atRank);
    assert.equal(ability.tid, row.tid);
    assert.equal(ability.momentum_cost, row.relation_star < 5 ? 35 : 25);
    assert.equal(ability.interval_round, row.relation_star < 3 ? 3 : 2);
    rawActive.add(row.tid);
  }
  assert.equal(rawActive.size, 165);
});
