import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateBattle } from '../game/battle-engine.mjs';
import { loadSkillDatabase } from '../game/effects/skill-integration.mjs';
import { BATCH_D_RULES } from '../game/effects/proprietary-rules-ssr-mastery.mjs';
import { initProprietaryBattle, proprietaryRulesFor } from '../game/effects/proprietary-rules.mjs';
import {
  PROPRIETARY_HOOKS,
  addLayer,
  layerValue,
  proprietaryOf,
  runHooks,
} from '../game/effects/proprietary-state.mjs';
import {
  effectiveCritChance,
  effectiveCritMultiplier,
  effectiveDamageBonus,
  effectiveDamageReduction,
  effectiveMaxHp,
  statTotal,
} from '../game/effects/effect-executor.mjs';
import { STAT_TYPES, STATUS_TYPES } from '../game/effects/effect-types.mjs';

const skillDb = loadSkillDatabase();
function getSkill(id) {
  const s = skillDb.heroes.flatMap(h => h.skills).find(row => String(row.id) === String(id));
  assert.ok(s, `skill ${id} must exist`);
  return s;
}

function makeUnit(id, team, overrides = {}) {
  const unit = {
    id, team, loc: overrides.loc ?? 1, camp: overrides.camp ?? 1, profession: overrides.profession ?? 2,
    hp: overrides.hp ?? 10000, maxHp: overrides.maxHp ?? 10000, attack: overrides.attack ?? 1000,
    defense: overrides.defense ?? 500, speed: overrides.speed ?? 100, energy: overrides.energy ?? 0,
    shield: overrides.shield ?? 0, alive: true, buffs: [], debuffs: [], passiveModifiers: [],
    skills: overrides.skills ?? [], ...overrides,
  };
  proprietaryOf(unit);
  return unit;
}

test('Batch D: every BATCH_D_RULES entry matches its real catalog skill description', () => {
  for (const rule of BATCH_D_RULES) {
    const skill = getSkill(rule.skillId);
    const matched = proprietaryRulesFor([skill]).filter(entry => entry.rule.kind === rule.kind);
    assert.equal(matched.length, 1, `rule ${rule.kind} must match skill ${rule.skillId}`);
  }
});

test('Batch D: D33 圣棺裁决 343040175 debuffs enemy in 赎罪之棺 (not self!) by +20% crit taken', () => {
  const coffinHero = makeUnit(1, 0, { critChance: 0.10, skills: [getSkill('343040175')] });
  const enemy = makeUnit(10, 1, { debuffs: [{ type: STATUS_TYPES.ATONEMENT_COFFIN }] });
  const state = { round: 1, allUnits: [coffinHero, enemy], events: [] };
  initProprietaryBattle(coffinHero, state, state.events);

  assert.equal(statTotal(coffinHero, STAT_TYPES.CRIT_RESIST), 0, 'self must NOT be debuffed');
  assert.ok(Math.abs(effectiveCritChance(coffinHero, enemy) - 0.30) < 1e-6, 'enemy in coffin takes +20% crit chance');
});

test('Batch D: D20 蜜雪儿 333050175 frozen enemies take +20% crit dmg', () => {
  const michelle = makeUnit(1, 0, { skills: [getSkill('333050175')] });
  const frozenEnemy = makeUnit(10, 1, { debuffs: [{ type: STATUS_TYPES.FREEZE }] });
  const normalEnemy = makeUnit(11, 1, {});
  const state = { round: 1, allUnits: [michelle, frozenEnemy, normalEnemy], events: [] };
  initProprietaryBattle(michelle, state, state.events);

  assert.ok(Math.abs(effectiveCritMultiplier(michelle, frozenEnemy) - 1.70) < 1e-6);
  assert.ok(Math.abs(effectiveCritMultiplier(michelle, normalEnemy) - 1.50) < 1e-6);
});

test('Batch D: D21 咩咩医生 heals highest-ATK ally, D22 辉光神女 round-1 end +100 energy, D23 铁拳莫林 -5% status & energy-loss resist', () => {
  // D21
  const sheep = makeUnit(1, 0, { attack: 500, hp: 5000, maxHp: 10000, skills: [getSkill('341030175')] });
  const tankAlly = makeUnit(2, 0, { attack: 400, hp: 5000, maxHp: 20000 });
  const dpsAlly = makeUnit(3, 0, { attack: 3000, hp: 5000, maxHp: 10000 });
  const s1 = { round: 1, allUnits: [sheep, tankAlly, dpsAlly], events: [] };
  initProprietaryBattle(sheep, s1, s1.events);
  runHooks(s1, PROPRIETARY_HOOKS.ACTION_END, { actor: sheep, actionType: 'ultimate', actionId: 1 }, s1.events);
  assert.equal(dpsAlly.hp, 5500, 'heals highest-ATK ally (not highest-HP)');
  assert.equal(tankAlly.hp, 5000);

  // D22
  const rad = makeUnit(1, 0, { energy: 0, skills: [getSkill('342010175')] });
  const ally = makeUnit(2, 0, { energy: 100 });
  const s2 = { round: 1, allUnits: [rad, ally], events: [] };
  initProprietaryBattle(rad, s2, s2.events);
  runHooks(s2, PROPRIETARY_HOOKS.ROUND_END, { round: 1 }, s2.events);
  assert.equal(rad.energy, 100);
  assert.equal(ally.energy, 200);
  s2.round = 2;
  runHooks(s2, PROPRIETARY_HOOKS.ROUND_END, { round: 2 }, s2.events);
  assert.equal(rad.energy, 100, 'only triggers at round 1 end');

  // D23
  const molin = makeUnit(1, 0, { skills: [getSkill('342040175')] });
  const enemy = makeUnit(10, 1, {});
  const s3 = { round: 1, allUnits: [molin, enemy], events: [] };
  initProprietaryBattle(molin, s3, s3.events);
  assert.ok(Math.abs(statTotal(enemy, STAT_TYPES.STATUS_RESIST) - (-0.05)) < 1e-6);
  assert.ok(Math.abs(statTotal(enemy, STAT_TYPES.ENERGY_LOSS_RESIST) - (-0.05)) < 1e-6);
});

test('Batch D: D5/D8 single-hit/single-ult trigger-count, D11/D12 炎拳 锁链, D24/D25 健壮/超群技艺, D34 武神蕾娜 stack', () => {
  // D5 & D8
  const shieldKnight = makeUnit(1, 0, { skills: [getSkill('312050174')] });
  const dreamMage = makeUnit(2, 0, { skills: [getSkill('313060174')] });
  const s1 = { round: 1, allUnits: [shieldKnight, dreamMage], events: [] };
  initProprietaryBattle(shieldKnight, s1, s1.events);
  initProprietaryBattle(dreamMage, s1, s1.events);
  runHooks(s1, PROPRIETARY_HOOKS.ACTION_END, { actor: shieldKnight, actionType: 'attack', actionId: 1 }, s1.events);
  runHooks(s1, PROPRIETARY_HOOKS.ACTION_END, { actor: dreamMage, actionType: 'attack', actionId: 2 }, s1.events);
  assert.ok(shieldKnight.buffs.some(b => b.durationType === 'trigger-count' && b.trigger === 'damage-taken' && b.magnitude === 0.15));
  assert.ok(dreamMage.buffs.some(b => b.durationType === 'trigger-count' && b.trigger === 'ultimate' && b.magnitude === 0.15));

  // D11/D12 炎拳
  const flame = makeUnit(1, 0, { skills: [getSkill('322050174'), getSkill('322050175')] });
  const enemy = makeUnit(10, 1, {});
  const s2 = { round: 1, allUnits: [flame, enemy], events: [], random: () => 0.1 };
  initProprietaryBattle(flame, s2, s2.events);
  runHooks(s2, PROPRIETARY_HOOKS.DAMAGE_DEALT, { actor: flame, target: enemy, actionType: 'attack', actionId: 1 }, s2.events);
  assert.equal(layerValue(enemy, '锁链'), 1);
  assert.ok(Math.abs(statTotal(enemy, STAT_TYPES.CRIT_RATE) - (-0.05)) < 1e-6);
  assert.ok(Math.abs(statTotal(enemy, STAT_TYPES.EVASION) - (-0.05)) < 1e-6);

  // D24/D25 健壮/超群技艺
  const mengyu = makeUnit(1, 0, { maxHp: 10000, skills: [getSkill('343010172'), getSkill('343010173')] });
  const s3 = { round: 1, allUnits: [mengyu], events: [] };
  initProprietaryBattle(mengyu, s3, s3.events);
  assert.equal(effectiveMaxHp(mengyu), 10500);
  assert.ok(Math.abs(statTotal(mengyu, STAT_TYPES.STATUS_HIT) - 0.10) < 1e-6);
  assert.ok(Math.abs(statTotal(mengyu, STAT_TYPES.STATUS_RESIST) - 0.10) < 1e-6);

  // D34 武神蕾娜 5-stack +2%
  const leina = makeUnit(1, 0, { skills: [getSkill('343050174')] });
  const s4 = { round: 1, allUnits: [leina], events: [] };
  initProprietaryBattle(leina, s4, s4.events);
  for (let i = 0; i < 6; i++) {
    runHooks(s4, PROPRIETARY_HOOKS.ACTION_END, { actor: leina, actionType: 'attack', actionId: i + 1 }, s4.events);
  }
  assert.ok(Math.abs(effectiveDamageBonus(leina, 'attack') - 0.10) < 1e-6, 'capped at 5 stacks = 10%');
});

test('Batch D: real simulateBattle smoke with SSR/SR/R masteries completes cleanly', () => {
  const result = simulateBattle({
    seed: 12054,
    maxRounds: 4,
    attackers: [
      { id: 1, role: 4030401, camp: 4, loc: 1, maxHp: 40000, attack: 2500, defense: 900, speed: 120, initialEnergy: 1000, skills: [getSkill('343040172'), getSkill('343040173'), getSkill('343040175')] },
      { id: 2, role: 3030501, camp: 3, loc: 4, maxHp: 35000, attack: 2800, defense: 800, speed: 115, initialEnergy: 1000, skills: [getSkill('333050175')] },
    ],
    defenders: [
      { id: 10, role: 4020101, camp: 4, loc: 1, maxHp: 40000, attack: 2400, defense: 900, speed: 110, initialEnergy: 1000, skills: [getSkill('342010175')] },
      { id: 11, role: 4030801, camp: 4, loc: 4, maxHp: 38000, attack: 2200, defense: 850, speed: 105, initialEnergy: 1000, skills: [getSkill('343080172'), getSkill('343080173'), getSkill('343080175')] },
    ],
  });
  assert.ok(result.events.some(e => e.kind === 'round-start'));
});
