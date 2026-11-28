import assert from 'node:assert/strict';
import test from 'node:test';
import { readArtifactTables } from '../config/artifact-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { readHeroBondTables } from '../config/hero-bond-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { assembleLineup, createLineupAttributeCache } from '../game/attribute-service.mjs';
import { FAT_ACTION, PROMPT } from '../game/effects/report-codes.mjs';
import { executeArtifactEffects, supportsArtifactSkill } from '../game/effects/artifact-skills.mjs';
import { EffectExecutor, effectiveAttack, effectiveDamageBonus, effectiveDamageReduction } from '../game/effects/effect-executor.mjs';
import { loadSkillDatabase } from '../game/effects/skill-integration.mjs';
import { applyLineupFetters } from '../game/lineup-fetter.mjs';
import { artifactWearLimit, collectArtifactAttributes, equippedArtifactAbilities } from '../game/artifact-rules.mjs';
import { actionList, captainFighter, reportBattle } from '../game/mission-fight-service.mjs';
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


function artifactActions(battle) {
  return battle.action_list.map(bytes => codec.unpack('pb_generic',
    typeof bytes === 'string' ? Buffer.from(bytes, 'base64') : bytes));
}

function payload(action, name) {
  return codec.unpack(name, Buffer.from(action.bin, 'base64'));
}

test('PvP captains spend group momentum and use their actual equipped artifact through the report', t => {
  const left = modelFor(t);
  const right = modelFor(t);
  saveArtifacts(left, { artifact_list: [owned(starterStaff, { star: 5 })] });
  saveArtifacts(right, { artifact_list: [owned(starterBlade, { star: 3 })] });
  journeyTeam(left).artifact_list = [starterStaff];
  journeyTeam(right).artifact_list = [starterBlade];
  const roster = model => {
    const side = rosterFor({ model });
    side.entries = side.entries.map(entry => ({
      ...entry, stats: { ...entry.stats, hp: 1000000, attack: 100, physicalDefense: 0, magicDefense: 0 }
    }));
    return side;
  };
  const attacker = roster(left), defender = roster(right);
  const result = simulatePvpBattle({ codec, attacker, defender, seedText: 'real-artifact-actions' });
  const wire = codec.unpack('pb_fight_report_battle', codec.pack('pb_fight_report_battle', result.battle));
  const actions = artifactActions(wire);
  const captains = wire.fighter_list.filter(fighter => fighter.role_type === 3);
  for (const fighter of captains) {
    assert.equal(Number(attr(fighter, 2)), 100);
    const ability = fighter.ability_list[0];
    const casts = actions.filter(action => action.proto === FAT_ACTION.ACTION_BEFORE)
      .map(action => payload(action, 'pb_fat_action_before'))
      .filter(action => action.src_id === Number(fighter.id));
    assert.ok(casts.length > 1);
    for (const cast of casts) {
      assert.equal(cast.type, 2);
      assert.equal(cast.ab_tid, ability);
      assert.ok(actions.some(action => action.proto === FAT_ACTION.ACTION_AFTER
        && payload(action, 'pb_fat_action_after').id === cast.id));
      const harms = actions.filter(action => action.proto === FAT_ACTION.HARM)
        .map(action => payload(action, 'pb_fat_harm')).find(action => action.id === cast.id).harm_list;
      assert.ok(harms.every(harm => harm.src_id === cast.src_id && Number(harm.hp ?? 0) < Number(harm.old_hp)));
      assert.ok(harms.every(harm => cast.aim_list.includes(harm.aim_id)));
      const sync = actions.filter(action => action.proto === FAT_ACTION.ATTR_SYNC)
        .map(action => payload(action, 'pb_fat_attr_sync'))
        .find(action => action.id === cast.id && action.attr_list.some(row => row.attr_type === 66));
      assert.ok(sync.attr_list.some(row => row.aim_id === cast.src_id && row.attr_type === 136 && row.attr_val === '2'));
    }
  }
  assert.deepEqual(result.simulation.attackers.map(unit => unit.id), [101, 102]);
  assert.deepEqual(result.simulation.defenders.map(unit => unit.id), [201, 202]);
  const benched = simulatePvpBattle({
    codec, attacker: { ...attacker, captainSkills: new Map() },
    defender: { ...defender, captainSkills: new Map() }, seedText: 'real-artifact-actions'
  });
  assert.notDeepEqual(result.simulation.defenders.map(unit => unit.hp), benched.simulation.defenders.map(unit => unit.hp));
});


const artifactAbility = (tid, id) => readArtifactTables().abilitiesForArtifact(tid).find(row => row.tid === id);

test('the second group opens on day 12, uses its own gauge and retains empty slot positions', t => {
  const model = modelFor(t);
  const opened = Date.parse('2026-11-01T05:00:00+08:00');
  const unlocks = Date.parse('2026-11-12T05:00:00+08:00');
  model.role.level = 69;
  model.state.serverOpenedAt = opened / 1000;
  assert.equal(artifactWearLimit(model, unlocks - 1), 3);
  for (const [level, slots] of [[57, 3], [58, 4], [62, 4], [63, 5], [68, 5], [69, 6]]) {
    model.role.level = level;
    assert.equal(artifactWearLimit(model, unlocks), slots);
  }

  saveArtifacts(model, { artifact_list: [owned(starterStaff, { star: 5 }), owned(starterBlade)] });
  journeyTeam(model).artifact_list = [0, starterStaff, 0, starterBlade];
  const actor = { level: 1, style: 1, attack: 100 };
  const skills = rosterFor({ model, at: unlocks }).captainSkills.get(1);
  const fighter = captainFighter([actor], { skills, attributes: new Map([[69, 20], [70, 1000]]) });
  assert.equal(fighter.attack, 132);
  assert.equal(attr(fighter, 1), 132);
  assert.deepEqual(fighter.ability_list, [0, 7002001055, 0, 7002002050]);
  const hero = { loc: 1, maxHp: 1000000, attack: 1, defense: 0, speed: 100, initialEnergy: 0, skills: [] };
  const sim = simulateBattle({
    attackers: [{ ...hero, id: 101 }], defenders: [{ ...hero, id: 201 }], captains: [fighter], maxRounds: 12
  });
  const resolve = new Map([[66, 0], [128, 0]]);
  const castRounds = new Map();
  let sawTalent = false;
  let round = 0;
  for (const event of sim.events) {
    if (event.kind === 'round-start') round = event.round;
    if (event.kind !== 'artifact-attr-sync') continue;
    for (const change of event.attrList) {
      if (!resolve.has(change.attrType)) continue;
      if (event.id) {
        const groupOne = change.attrType === 66;
        assert.equal(resolve.get(change.attrType) - change.attrValue, groupOne ? 25 : 35);
        assert.ok(event.attrList.some(attr => attr.attrType === (groupOne ? 137 : 139)
          && attr.attrValue === (groupOne ? 2 : 3)));
        const past = castRounds.get(change.attrType);
        if (past) assert.ok(round - past >= (groupOne ? 2 : 3));
        castRounds.set(change.attrType, round);
      } else if (round === 2 && change.attrType === 66 && change.attrValue === 20) {
        assert.equal(resolve.get(128), 10, 'second-round talent applies only to the artifact’s group');
        sawTalent = true;
      }
      resolve.set(change.attrType, change.attrValue);
    }
  }
  assert.ok(sawTalent);
  assert.deepEqual([...castRounds.keys()], [66, 128]);
});

function rawCast(artifact, id, allies, enemies, { random = () => 0.5, ultimates = 0, side = {} } = {}) {
  const actor = { id: 100, team: 1, attack: 1000, critChance: 0, critMultiplier: 1.5 };
  const state = { round: 4, random, allUnits: [...allies, ...enemies],
    actionContext: { actorId: 100, actionType: 'artifact', damage: new Map() } };
  return executeArtifactEffects(artifactAbility(artifact, id), id, Object.assign(side, { actor, ultimates }), state);
}

const targetFor = (id, fields) => ({
  id, team: 2, loc: id - 200, hp: 10000, maxHp: 10000, energy: 900, defense: 0,
  alive: true, buffs: [], debuffs: [], ...fields
});

test('starter artifact damage uses captain attack, the vacancy curve and the artifact reduction modifier', () => {
  const target = targetFor(201);
  const [hit] = rawCast(starterStaff, 7002001050, [], [target]);
  assert.equal(hit.value, 588);
  assert.equal(target.hp, 9412);
  const protectedUnit = targetFor(201, { baseModifiers: [{
    statType: 'damage-reduction', actionType: 'artifact', magnitude: 0.35
  }] });
  const [reduced] = rawCast(starterStaff, 7002001050, [], [protectedUnit]);
  assert.equal(reduced.value, 382);
  assert.equal(effectiveDamageReduction(protectedUnit, 'ultimate'), 0);

  const single = targetFor(201);
  const blade = rawCast(starterBlade, 7002002050, [], [single]).filter(result => result.type === 'damage');
  assert.deepEqual(blade.map(hit => [hit.target, hit.value]), [[201, 640], [201, 640], [201, 640]]);
  const evolved = targetFor(201);
  const result = rawCast(starterBlade, 7002002057, [], [evolved]);
  assert.deepEqual(result.filter(hit => hit.prompt === PROMPT.HARM_REAL).map(hit => hit.value), [300, 300, 300]);
});

test('the 90 supported paid rows produce effects and blade true damage stays with its hit', () => {
  const tables = readArtifactTables();
  const supported = [...tables.artifacts.keys()].flatMap(tid => tables.abilitiesForArtifact(tid))
    .filter(row => row.momentum_cost > 0 && supportsArtifactSkill(row));
  assert.equal(supported.length, 90);
  for (const row of supported) {
    const ally = targetFor(101, { team: 1, loc: 1, hp: 4000, attack: 1000 });
    const enemy = targetFor(201, { attack: 1000 });
    const result = rawCast(row.relation_artifact, row.tid, [ally], [enemy]);
    assert.ok(result.length > 0, 'missing effects for ' + row.tid);
  }

  const hero = { maxHp: 1000000, attack: 1000, defense: 0, speed: 100, initialEnergy: 0, skills: [], level: 1, style: 1, loc: 1 };
  const fighter = captainFighter([hero], { skills: [artifactAbility(starterBlade, 7002002057)] });
  const simulation = simulateBattle({
    attackers: [{ ...hero, id: 101 }], defenders: [{ ...hero, id: 201, attack: 1 }],
    captains: [fighter], maxRounds: 3
  });
  const actions = actionList(codec, simulation).map(bytes => codec.unpack('pb_generic', bytes));
  const cast = actions.filter(row => row.proto === FAT_ACTION.ACTION_BEFORE)
    .map(row => payload(row, 'pb_fat_action_before')).find(row => row.ab_tid === '7002002057');
  const [harmed] = actions.filter(row => row.proto === FAT_ACTION.HARM)
    .map(row => payload(row, 'pb_fat_harm')).filter(row => row.id === cast.id);
  assert.deepEqual(cast.aim_list, [201, 201, 201]);
  assert.equal(harmed.harm_list.length, 3);
  for (const hit of harmed.harm_list) {
    assert.equal(hit.sub_harm_list.length, 1);
    assert.equal(hit.sub_harm_list[0].type, PROMPT.HARM_REAL);
    assert.equal(hit.sub_harm_list[0].old_hp, hit.hp);
  }
});

test('red slash drains the selected row, chalice heals and cleanses, spear vulnerability is artifact-specific', () => {
  const fronts = [targetFor(201), targetFor(202)], back = targetFor(205);
  const slash = rawCast(300110, 7003001053, [], [...fronts, back]);
  assert.deepEqual(slash.filter(row => row.type === 'damage').map(row => [row.target, row.value]), [[201, 680], [202, 680]]);
  assert.deepEqual(fronts.map(unit => unit.energy), [750, 750]);
  assert.equal(back.hp, 10000);
  assert.equal(effectiveDamageReduction(fronts[0], 'ultimate'), -0.1);

  const ally = targetFor(101, { team: 1, loc: 1, hp: 3000,
    debuffs: [{ type: 'stun', dispellable: false }, { type: 'poison', dispellable: true }] });
  const heals = rawCast(300210, 7003002053, [ally], [back]);
  assert.equal(heals.find(result => result.type === 'heal').actualHeal, 450);
  assert.deepEqual(ally.debuffs.map(row => row.type), ['stun']);
  assert.equal(effectiveDamageBonus(ally, 'attack'), 0.16);

  const spear = rawCast(300410, 7003004053, [], [targetFor(201), back]);
  assert.deepEqual(spear.filter(row => row.type === 'damage').map(row => row.value), [450, 540]);
  assert.equal(effectiveDamageReduction(back, 'artifact'), -0.14);
  assert.equal(effectiveDamageReduction(back, 'attack'), 0);
});

test('silver bow spends the paid row and reports the redirected skill with repeated burn ticks', () => {
  const paid = artifactAbility(300310, 7003003055);
  const hero = { maxHp: 1000000, attack: 1000, defense: 0, speed: 100, initialEnergy: 0, skills: [], level: 1, style: 1, loc: 1 };
  const actor = captainFighter([hero], { skills: [paid] });
  const sim = simulateBattle({
    attackers: [{ ...hero, id: 101 }], defenders: [{ ...hero, id: 201, attack: 1 }],
    captains: [actor], maxRounds: 6
  });
  assert.deepEqual(actor.ability_list, [7003003055]);
  const cast = sim.events.find(event => event.kind === 'action-start' && event.srcId === 100);
  assert.equal(cast.abilityId, 7003003061);
  const packets = actionList(codec, sim).map(bytes => codec.unpack('pb_generic', bytes));
  const starts = packets.filter(action => action.proto === FAT_ACTION.ACTION_BEFORE)
    .map(action => payload(action, 'pb_fat_action_before'));
  const harms = packets.filter(action => action.proto === FAT_ACTION.HARM)
    .map(action => payload(action, 'pb_fat_harm'));
  const syncs = packets.filter(action => action.proto === FAT_ACTION.ATTR_SYNC)
    .map(action => payload(action, 'pb_fat_attr_sync'));
  const paidAction = starts.find(action => action.ab_tid === '7003003055');
  assert.equal(paidAction.id, cast.id - 1);
  assert.ok(!harms.some(action => action.id === paidAction.id));
  const ready = syncs.find(action => action.id === paidAction.id);
  assert.deepEqual(ready.attr_list.map(row => [row.attr_type, Number(row.attr_val ?? 0)]), [[66, 0], [136, 2]]);
  assert.ok(!syncs.some(action => action.id === cast.id && action.attr_list.some(row => row.attr_type === 66)));
  const arrowPackets = harms.filter(action => action.id === cast.id);
  assert.equal(arrowPackets.length, 1);
  const aimList = starts.find(action => action.id === cast.id).aim_list;
  assert.deepEqual(aimList, Array(6).fill(201));
  assert.deepEqual(arrowPackets[0].harm_list.map(hit => hit.aim_id), aimList);
  const ticks = harms.filter(action => action.harm_list[0].type === PROMPT.HARM_FIRE);
  assert.deepEqual(ticks.map(action => Number(action.harm_list[0].value)), [600, 600]);
  for (const tick of ticks) {
    assert.ok(tick.id > 0);
    const start = starts.find(action => action.id === tick.id);
    assert.equal(start.src_id, 100);
    assert.equal(Number(start.ab_tid ?? 0), 0);
    assert.ok(packets.some(action => action.proto === FAT_ACTION.ACTION_AFTER
      && payload(action, 'pb_fat_action_after').id === tick.id));
    assert.ok(!syncs.some(action => action.id === tick.id && action.attr_list.some(row => row.attr_type === 66)));
  }
});

test('captain momentum counts a retreat once and skips an immediate revive', () => {
  const hero = { maxHp: 1000000, attack: 1000, defense: 0, speed: 100, initialEnergy: 0, skills: [], level: 1, style: 1, loc: 1 };
  const skills = [artifactAbility(starterStaff, 7002001050)];
  const run = reviveOnce => simulateBattle({
    attackers: [{ ...hero, id: 101 }],
    defenders: [
      { ...hero, id: 201, maxHp: 1, attack: 1, reviveOnce },
      { ...hero, id: 202, loc: 2, attack: 1 }
    ],
    captains: [captainFighter([hero], { skills })], maxRounds: 1
  });
  for (const [reviveOnce, expected] of [[false, 15], [true, 5]]) {
    const { events } = run(reviveOnce);
    assert.ok(events.some(event => event.kind === 'death' && event.aimId === 201));
    assert.equal(events.some(event => event.kind === 'revive' && event.aimId === 201), reviveOnce);
    assert.deepEqual(events.filter(event => event.kind === 'artifact-attr-sync')
      .flatMap(event => event.attrList).map(row => row.attrValue), [expected]);
  }
});

test('scythe takes energy from one enemy and splashes only to adjacent slots', () => {
  const source = targetFor(202, { attack: 3000, energy: 500 });
  const adjacent = [targetFor(201, { energy: 400 }), targetFor(205, { energy: 300 })];
  const diagonal = targetFor(204, { energy: 100 });
  const recipient = targetFor(101, { team: 1, loc: 1, attack: 2000, energy: 0 });
  const other = targetFor(102, { team: 1, loc: 2, attack: 1900, energy: 0 });
  const results = rawCast(300710, 7003007067, [other, recipient], [...adjacent, source, diagonal]);
  assert.deepEqual(results.filter(row => row.type === 'damage').map(hit => [hit.target, hit.value, hit.parentAimId]),
    [[202, 1760, undefined], [201, 352, 202], [205, 352, 202]]);
  assert.equal(source.energy, 150);
  assert.equal(recipient.energy, 600);
  assert.equal(other.energy, 0);
  assert.equal(diagonal.hp, 10000);
  assert.equal(effectiveAttack(source), 2700);
  assert.equal(effectiveAttack(recipient), 2300);
  assert.equal(source.debuffs.find(row => row.type === 'artifact-scythe-soul').remainingRounds, 2);
  assert.equal(effectiveDamageReduction(adjacent[0], 'attack'), -0.15);
  const healed = new EffectExecutor({ random: () => 0.5 })
    .executeHeal({ healType: 'flat', magnitude: 200 }, adjacent[1], source);
  assert.equal(healed.actualHeal, 140);

  const hero = { loc: 2, maxHp: 1000000, attack: 1000, defense: 0, speed: 100, initialEnergy: 0, skills: [], level: 1, style: 1 };
  const captain = captainFighter([hero], { skills: [artifactAbility(300710, 7003007067)] });
  const sim = simulateBattle({
    attackers: [{ ...hero, id: 101 }],
    defenders: [{ ...hero, id: 201, loc: 1, attack: 1 }, { ...hero, id: 202, attack: 1, initialEnergy: 250 }],
    captains: [captain], maxRounds: 6
  });
  const actions = actionList(codec, sim).map(bytes => codec.unpack('pb_generic', bytes));
  const cast = actions.filter(row => row.proto === FAT_ACTION.ACTION_BEFORE)
    .map(row => payload(row, 'pb_fat_action_before')).find(row => row.ab_tid === '7003007067');
  const harm = actions.filter(row => row.proto === FAT_ACTION.HARM)
    .map(row => payload(row, 'pb_fat_harm')).find(row => row.id === cast.id);
  assert.equal(harm.harm_list.length, 1);
  assert.deepEqual(cast.aim_list, harm.harm_list.map(hit => hit.aim_id));
  const [main] = harm.harm_list;
  assert.equal(main.sub_harm_list.length, 1);
  assert.notEqual(main.aim_id, main.sub_harm_list[0].aim_id);
  assert.equal(Boolean(main.sub_harm_list[0].is_ab_aim), false);
});

test('harp revives at most two allies per cast and four in the fight, then raises their protection', () => {
  const live = targetFor(101, { team: 1, loc: 1, hp: 1000, energy: 0 });
  const fallen = Array.from({ length: 5 }, (_, index) => targetFor(102 + index, {
    team: 1, loc: 2 + index, alive: false, hp: 0, energy: 0, attack: 1000
  }));
  const state = {};
  for (const count of [2, 2, 0]) {
    const results = rawCast(300810, 7003008055, [live, ...fallen], [], { side: state });
    assert.equal(results.filter(result => result.type === 'revive').length, count);
  }
  assert.equal(live.hp, 3040);
  assert.equal(effectiveDamageReduction(live, 'attack'), 0.3);
  assert.equal(effectiveDamageReduction(live, 'artifact'), 0.6);
  assert.equal(fallen[0].hp >= 8000, true);
  assert.equal(fallen[0].energy >= 750, true);
  assert.equal(fallen[4].alive, false);
});

test('harp revive and round-end recovery are in the battle report', () => {
  const hero = { maxHp: 100000, attack: 1000, defense: 0, speed: 100, initialEnergy: 0, skills: [], level: 1, style: 1 };
  const team = [
    { ...hero, id: 101, loc: 1 },
    { ...hero, id: 102, loc: 2, maxHp: 1000 },
    { ...hero, id: 103, loc: 3 }
  ];
  const captain = captainFighter(team, { skills: [artifactAbility(300810, 7003008055)] });
  const sim = simulateBattle({
    attackers: team, defenders: [{ ...hero, id: 201, loc: 2, attack: 2000, maxHp: 1000000, speed: 150 }],
    captains: [captain], maxRounds: 4
  });
  const actions = actionList(codec, sim).map(bytes => codec.unpack('pb_generic', bytes));
  const decode = (proto, schema) => actions.filter(action => action.proto === proto).map(action => payload(action, schema));
  const starts = decode(FAT_ACTION.ACTION_BEFORE, 'pb_fat_action_before');
  const cast = starts.find(action => action.ab_tid === '7003008055');
  const relive = decode(FAT_ACTION.FIGHTER_RELIVE, 'pb_fat_fighter_relive');
  assert.deepEqual(relive, [{ id: cast.id, aim_id: 102 }]);
  const harms = decode(FAT_ACTION.HARM, 'pb_fat_harm');
  const reviveHeal = harms.find(action => action.id === cast.id).harm_list
    .find(hit => hit.aim_id === 102 && hit.type === PROMPT.HEAL);
  assert.equal(reviveHeal.src_id, 100);
  assert.equal(Number(reviveHeal.hp), 800);
  assert.equal(Number(reviveHeal.old_hp ?? 0), 0);
  const tickIds = starts.filter(action => action.src_id === 100 && Number(action.ab_tid ?? 0) === 0).map(action => action.id);
  assert.ok(harms.some(action => tickIds.includes(action.id) && action.harm_list.every(hit =>
    hit.type === PROMPT.HEAL && Number(hit.hp) > Number(hit.old_hp))));
});
