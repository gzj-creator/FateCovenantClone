import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateBattle } from '../game/battle-engine.mjs';
import { loadSkillDatabase } from '../game/effects/skill-integration.mjs';
import {
  BATCH_A_RULES,
} from '../game/effects/proprietary-rules-ults.mjs';
import {
  initProprietaryBattle,
  proprietaryRulesFor,
} from '../game/effects/proprietary-rules.mjs';
import {
  PROPRIETARY_HOOKS,
  addLayer,
  layerValue,
  openDomain,
  proprietaryOf,
  runHooks,
} from '../game/effects/proprietary-state.mjs';
import {
  effectiveCritChance,
  effectiveCritMultiplier,
  effectiveDamageBonus,
  effectiveDamageReduction,
  effectiveDodgeChance,
  effectiveEnergyLossResist,
  statTotal,
  EffectExecutor,
} from '../game/effects/effect-executor.mjs';
import { STAT_TYPES, STATUS_TYPES } from '../game/effects/effect-types.mjs';

const skillDb = loadSkillDatabase();

function getSkill(id) {
  const s = skillDb.heroes.flatMap(h => h.skills).find(row => String(row.id) === String(id));
  assert.ok(s, `skill ${id} must exist in skill-database.json`);
  return s;
}

function makeUnit(id, team, overrides = {}) {
  const unit = {
    id,
    team,
    loc: overrides.loc ?? 1,
    camp: overrides.camp ?? 1,
    profession: overrides.profession ?? 1,
    hp: overrides.hp ?? 10000,
    maxHp: overrides.maxHp ?? 10000,
    attack: overrides.attack ?? 1000,
    defense: overrides.defense ?? 500,
    speed: overrides.speed ?? 100,
    energy: overrides.energy ?? 0,
    shield: overrides.shield ?? 0,
    alive: true,
    buffs: [],
    debuffs: [],
    passiveModifiers: [],
    skills: overrides.skills ?? [],
    ...overrides,
  };
  proprietaryOf(unit);
  return unit;
}

test('Batch A: every BATCH_A_RULES entry matches its real catalog skill description', () => {
  for (const rule of BATCH_A_RULES) {
    const skill = getSkill(rule.skillId);
    const matched = proprietaryRulesFor([skill]).filter(entry => entry.rule.kind === rule.kind);
    assert.equal(matched.length, 1, `rule ${rule.kind} must match skill ${rule.skillId}`);
  }
});

test('Batch A: A7 赤霄 噬炎 30% accumulated true damage capped at 180% ATK & kill debuff/ally buff', () => {
  const skill = getSkill('2204010123');
  const chixiao = makeUnit(1, 0, { attack: 1000, skills: [skill] });
  const ally = makeUnit(2, 0, { attack: 1000 });
  const enemy = makeUnit(10, 1, { hp: 20000, maxHp: 20000 });
  const state = { round: 1, allUnits: [chixiao, ally, enemy], events: [], currentAbilityId: Number(skill.id) };
  initProprietaryBattle(chixiao, state, state.events);

  addLayer(enemy, '噬炎', 1);
  // Enemy takes 10000 damage while having 噬炎 -> 30% = 3000, capped at 180% ATK = 1800
  runHooks(state, PROPRIETARY_HOOKS.DAMAGE_TAKEN, { target: enemy, actor: chixiao, harm: { value: 10000 }, actionType: 'attack' }, state.events);
  runHooks(state, PROPRIETARY_HOOKS.ACTION_END, { actor: chixiao, skill, actionType: 'tianji', actionId: 1 }, state.events);

  assert.equal(layerValue(enemy, '噬炎'), 0, '噬炎 consumed');
  assert.equal(enemy.hp, 20000 - 1800, '30% accumulated damage capped at 180% ATK');

  // Kill triggers permanent -3% ATK/DEF on enemy and +1% ATK/DEF on ally
  runHooks(state, PROPRIETARY_HOOKS.UNIT_DEATH, { unit: enemy, killer: chixiao, actionId: 1 }, state.events);
  assert.ok(statTotal(ally, STAT_TYPES.ATTACK_PERCENT) >= 0.01 - 1e-6);
  assert.ok(statTotal(enemy, STAT_TYPES.ATTACK_PERCENT) <= -0.03 + 1e-6);
});

test('Batch A: A8 幽艳瑞贝卡 给了糖也捣蛋 stacks on ally ultimate and fires 60% hits on Tianji', () => {
  const skill = getSkill('2204020123');
  const rebecca = makeUnit(1, 0, { attack: 1000, skills: [skill] });
  const ally = makeUnit(2, 0, {});
  const enemy = makeUnit(10, 1, { hp: 20000, maxHp: 20000, defense: 0 });
  const state = { round: 1, allUnits: [rebecca, ally, enemy], events: [], random: () => 0 };
  initProprietaryBattle(rebecca, state, state.events);

  runHooks(state, PROPRIETARY_HOOKS.ACTION_END, { actor: ally, actionType: 'ultimate', actionId: 1 }, state.events);
  runHooks(state, PROPRIETARY_HOOKS.ACTION_END, { actor: ally, actionType: 'ultimate', actionId: 2 }, state.events);
  assert.equal(layerValue(rebecca, '给了糖也捣蛋'), 2);
  assert.ok(Math.abs(effectiveDamageBonus(rebecca) - 0.16) < 1e-6);

  runHooks(state, PROPRIETARY_HOOKS.ACTION_END, { actor: rebecca, skill, actionType: 'tianji', actionId: 3 }, state.events);
  assert.equal(layerValue(rebecca, '给了糖也捣蛋'), 0);
  assert.equal(enemy.hp, 20000 - 1200, '2 candies * 60% * 1000 ATK = 1200');
});

test('Batch A: A12 命运三姝 真实命运 next-ult true dmg & 命运领域 front/back true dmg', () => {
  const skill = getSkill('2404020123');
  const fate = makeUnit(1, 0, { attack: 1000, maxHp: 10000, skills: [skill] });
  const frontEnemy = makeUnit(10, 1, { loc: 1, hp: 20000, maxHp: 20000 });
  const backEnemy = makeUnit(11, 1, { loc: 4, hp: 20000, maxHp: 20000 });
  const state = { round: 1, allUnits: [fate, frontEnemy, backEnemy], events: [], random: () => 0 };
  initProprietaryBattle(fate, state, state.events);

  // Cast Tianji twice -> 2 layers of 真实命运 -> +20% final dmg + nextUltimateTrueDamage=true
  runHooks(state, PROPRIETARY_HOOKS.ACTION_END, { actor: fate, skill, actionType: 'tianji', actionId: 1 }, state.events);
  runHooks(state, PROPRIETARY_HOOKS.ACTION_END, { actor: fate, skill, actionType: 'tianji', actionId: 2 }, state.events);
  assert.equal(layerValue(fate, '真实命运'), 2);
  assert.ok(Math.abs(effectiveDamageBonus(fate) - 0.20) < 1e-6);
  assert.equal(fate.proprietary.nextUltimateTrueDamage, true);

  // Domain active: front hit takes 10% maxHp (1000), back hit takes 30% ATK (300)
  runHooks(state, PROPRIETARY_HOOKS.DAMAGE_TAKEN, { target: frontEnemy, actor: fate, actionType: 'attack', actionId: 3 }, state.events);
  runHooks(state, PROPRIETARY_HOOKS.DAMAGE_TAKEN, { target: backEnemy, actor: fate, actionType: 'attack', actionId: 4 }, state.events);
  assert.equal(frontEnemy.hp, 19000);
  assert.equal(backEnemy.hp, 19700);
});

test('Batch A: A14 苏苏 狐魅领域 grants +20% ally / -20% enemy final damage', () => {
  const skill = getSkill('2504020123');
  const susu = makeUnit(1, 0, { skills: [skill] });
  const enemy = makeUnit(10, 1, {});
  const state = { round: 1, allUnits: [susu, enemy], events: [] };
  initProprietaryBattle(susu, state, state.events);
  assert.equal(effectiveDamageBonus(susu), 0);
  openDomain(state, { name: '狐魅领域', ownerId: susu.id, team: susu.team, rounds: 2 });
  assert.ok(Math.abs(effectiveDamageBonus(susu) - 0.20) < 1e-6);
  assert.ok(Math.abs(effectiveDamageBonus(enemy) - (-0.20)) < 1e-6);
});

test('Batch A: A15 千千结 control immunity + 乱针结护 evasion & ult DR', () => {
  const skill = getSkill('2504030123');
  const qqj = makeUnit(1, 0, { skills: [skill] });
  const enemy = makeUnit(10, 1, {});
  const state = { round: 1, allUnits: [qqj, enemy], events: [], random: () => 0.99 };
  initProprietaryBattle(qqj, state, state.events);

  // Immune to first control
  const exec = new EffectExecutor(state);
  const blocked = exec.executeStatus({ statusType: STATUS_TYPES.STUN, duration: { durationType: 'timed', rounds: 1 } }, enemy, qqj);
  assert.equal(blocked, null, 'first control blocked by charge');
  assert.equal(qqj.proprietary.controlImmuneCharges, 0);

  // Ult DR starts at 40% in round 1
  assert.ok(Math.abs(effectiveDamageReduction(qqj, 'ultimate') - 0.40) < 1e-6);
  runHooks(state, PROPRIETARY_HOOKS.ACTION_END, { actor: qqj, actionType: 'attack', actionId: 1 }, state.events);
  assert.ok(Math.abs(effectiveDodgeChance(enemy, qqj, 'attack') - 0.10) < 1e-6);
});

test('Batch A: A16 零 ally-count DR + silence highest ATK + counter Tianji', () => {
  const skill = getSkill('2504040123');
  const zero = makeUnit(1, 0, { skills: [skill] });
  const ally = makeUnit(2, 0, {});
  const weakEnemy = makeUnit(10, 1, { attack: 500 });
  const strongEnemy = makeUnit(11, 1, { attack: 2000 });
  const state = { round: 1, allUnits: [zero, ally, weakEnemy, strongEnemy], events: [], random: () => 0.5 };
  initProprietaryBattle(zero, state, state.events);

  assert.ok(Math.abs(effectiveDamageReduction(zero) - 0.20) < 1e-6, '2 living allies = 20% DR');
  runHooks(state, PROPRIETARY_HOOKS.ACTION_END, { actor: zero, skill, actionType: 'tianji', actionId: 1 }, state.events);
  assert.ok(strongEnemy.debuffs.some(d => d.type === STATUS_TYPES.SILENCE), 'highest ATK silenced');
  const res = runHooks(state, PROPRIETARY_HOOKS.DAMAGE_TAKEN, { target: zero, actor: strongEnemy, actionType: 'tianji', actionId: 2 }, state.events);
  assert.equal(res[0]?.kind, 'extra-action');
  assert.equal(res[0]?.action, 'tianji');
});

test('Batch A: A20 露奈尔 camp-1 double shield, A21 灾祸双子 row & shield auras, A23 剑心琉璃 split true dmg, A24 冰镰 >=6 crit', () => {
  // A20 露奈尔 (catalog on-round-end gives 5% to all; proprietary hook adds +5% doubling strictly for camp-1)
  const lunair = makeUnit(1, 0, { maxHp: 10000, camp: 1, skills: [getSkill('6103010109')] });
  const otherCampAlly = makeUnit(2, 0, { maxHp: 10000, camp: 2 });
  const s1 = { round: 1, allUnits: [lunair, otherCampAlly], events: [] };
  initProprietaryBattle(lunair, s1, s1.events);
  runHooks(s1, PROPRIETARY_HOOKS.ROUND_END, { round: 1 }, s1.events);
  assert.equal(lunair.shield, 500, 'camp-1 ally receives +5% doubling bonus from proprietary hook');
  assert.equal(otherCampAlly.shield, 0, 'non-camp-1 ally receives no extra camp doubling');

  // A21 灾祸双子
  const twins = makeUnit(1, 0, { maxHp: 10000, loc: 1, skills: [getSkill('6103030103')] });
  const backAlly = makeUnit(2, 0, { maxHp: 10000, loc: 4, shield: 500 });
  const enemy = makeUnit(10, 1, { loc: 1 });
  const s2 = { round: 3, allUnits: [twins, backAlly, enemy], events: [] };
  initProprietaryBattle(twins, s2, s2.events);
  assert.ok(Math.abs(statTotal(backAlly, STAT_TYPES.ENERGY_BONUS) - 0.15) < 1e-6, 'shielded back ally +15% energy bonus');
  runHooks(s2, PROPRIETARY_HOOKS.DAMAGE_TAKEN, { target: twins, actor: enemy, actionType: 'ultimate', actionId: 1 }, s2.events);
  assert.equal(twins.shield, 2000, 'round 3 doubles 10% shield to 20%');
  assert.ok(Math.abs(effectiveEnergyLossResist(twins) - 0.05) < 1e-6);

  // A23 剑心琉璃
  const liuli = makeUnit(1, 0, { attack: 1000, skills: [getSkill('6203030106')] });
  const soloEnemy = makeUnit(10, 1, { hp: 10000, maxHp: 10000 });
  const s3 = { round: 1, allUnits: [liuli, soloEnemy], events: [] };
  initProprietaryBattle(liuli, s3, s3.events);
  runHooks(s3, PROPRIETARY_HOOKS.BEFORE_ACTION, { actor: liuli, actionType: 'ultimate', resolveTargets: () => [soloEnemy] }, s3.events);
  assert.ok(Math.abs(effectiveCritMultiplier(liuli, soloEnemy, 'ultimate') - 1.65) < 1e-6, 'solo +15% crit dmg');
  runHooks(s3, PROPRIETARY_HOOKS.ACTION_END, { actor: liuli, actionType: 'ultimate', actionId: 1 }, s3.events);
  assert.equal(soloEnemy.hp, 10000 - 900, 'single target capped at 90% ATK = 900');
  assert.ok(Math.abs(statTotal(soloEnemy, STAT_TYPES.IGNORE_DEFENSE_RESIST) - (-0.10)) < 1e-6);

  // A24 冰镰使徒 >=6 debuffs missing HP crit
  const scythe = makeUnit(1, 0, { skills: [getSkill('6303020105')] });
  const debuffed = makeUnit(10, 1, { hp: 8000, maxHp: 10000, debuffs: [{ type: 'burn', stacks: 6 }] });
  const s4 = { round: 1, allUnits: [scythe, debuffed], events: [] };
  initProprietaryBattle(scythe, s4, s4.events);
  assert.ok(Math.abs(effectiveCritChance(scythe, debuffed) - 0.20) < 1e-6, '20% missing HP -> +20% crit rate');
  assert.ok(Math.abs(effectiveCritMultiplier(scythe, debuffed) - 1.70) < 1e-6, '20% missing HP -> +20% crit dmg');
});

test('Batch A: real simulateBattle smoke with multiple Batch A heroes completes cleanly', () => {
  const result = simulateBattle({
    seed: 12051,
    maxRounds: 4,
    attackers: [
      { id: 1, role: 5040401, camp: 9, loc: 1, maxHp: 50000, attack: 3000, defense: 1000, speed: 120, initialEnergy: 1000, initialTianji: 3, tianjiAbilityId: 2504040123, skills: [getSkill('2504040123')] },
      { id: 2, role: 2030301, camp: 2, loc: 4, maxHp: 40000, attack: 3500, defense: 800, speed: 110, initialEnergy: 1000, skills: [getSkill('6203030106')] },
    ],
    defenders: [
      { id: 10, role: 1030101, camp: 1, loc: 1, maxHp: 50000, attack: 2500, defense: 1200, speed: 100, initialEnergy: 1000, skills: [getSkill('6103010109')] },
      { id: 11, role: 5040201, camp: 9, loc: 4, maxHp: 45000, attack: 2800, defense: 900, speed: 105, initialEnergy: 1000, initialTianji: 3, tianjiAbilityId: 2504020123, skills: [getSkill('2504020123')] },
    ],
  });
  assert.ok(result.events.some(e => e.kind === 'round-start'));
  assert.ok(Array.isArray(result.events) && result.events.length > 0);
});
