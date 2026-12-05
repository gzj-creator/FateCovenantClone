import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateBattle } from '../game/battle-engine.mjs';
import { loadSkillDatabase } from '../game/effects/skill-integration.mjs';
import { BATCH_C_RULES } from '../game/effects/proprietary-rules-apex-mastery.mjs';
import { initProprietaryBattle, proprietaryRulesFor } from '../game/effects/proprietary-rules.mjs';
import {
  PROPRIETARY_HOOKS,
  addLayer,
  layerValue,
  proprietaryOf,
  runHooks,
  tianjiValue,
} from '../game/effects/proprietary-state.mjs';
import {
  effectiveCritChance,
  effectiveCritMultiplier,
  effectiveDamageBonus,
  effectiveDamageReduction,
  effectiveIgnoreDefense,
  effectiveMaxHp,
  statTotal,
} from '../game/effects/effect-executor.mjs';
import { STAT_TYPES } from '../game/effects/effect-types.mjs';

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

test('Batch C: every BATCH_C_RULES entry matches its real catalog skill description', () => {
  for (const rule of BATCH_C_RULES) {
    const skill = getSkill(rule.skillId);
    const matched = proprietaryRulesFor([skill]).filter(entry => entry.rule.kind === rule.kind);
    assert.equal(matched.length, 1, `rule ${rule.kind} must match skill ${rule.skillId}`);
  }
});

test('Batch C: 弥撒 314010171-175 魔能 +20% ignore-DEF, 115% true dmg, front-row 2%*layers true dmg', () => {
  const misa = makeUnit(1, 0, {
    maxHp: 10000,
    skills: [getSkill('314010171'), getSkill('314010173'), getSkill('314010174')],
  });
  const frontEnemy = makeUnit(10, 1, { loc: 1, hp: 20000, maxHp: 20000 });
  const state = { round: 1, allUnits: [misa, frontEnemy], events: [] };
  initProprietaryBattle(misa, state, state.events);

  runHooks(state, PROPRIETARY_HOOKS.ROUND_START, { round: 1 }, state.events);
  assert.equal(layerValue(misa, '魔能'), 2);
  assert.ok(Math.abs(effectiveIgnoreDefense(misa) - 0.20) < 1e-6);

  // Tianji deals 2%*2 = 4% maxHp (400) * 1.15 trueDamageMultiplier = 460
  runHooks(state, PROPRIETARY_HOOKS.ACTION_END, { actor: misa, actionType: 'tianji', actionId: 1 }, state.events);
  assert.equal(frontEnemy.hp, 20000 - 460);
});

test('Batch C: 赤霄 324010171/172/175 first-2-ult crit+60%, 噬炎 cap 20, crit->cdmg/ignore-def scaling', () => {
  const chixiao = makeUnit(1, 0, {
    critChance: 0.50,
    skills: [getSkill('324010171'), getSkill('324010172'), getSkill('324010175')],
  });
  const enemy = makeUnit(10, 1, {});
  const state = { round: 1, allUnits: [chixiao, enemy], events: [] };
  initProprietaryBattle(chixiao, state, state.events);

  // 50% crit -> 5 steps -> +50% crit dmg (1.5+0.5=2.0) and +15% ignore DEF
  assert.ok(Math.abs(effectiveIgnoreDefense(chixiao) - 0.15) < 1e-6);
  assert.ok(Math.abs(effectiveCritMultiplier(chixiao, enemy, 'attack') - 2.0) < 1e-6);
  assert.ok(effectiveCritChance(chixiao, enemy, 'ultimate') >= 1.0);

  runHooks(state, PROPRIETARY_HOOKS.ACTION_END, { actor: chixiao, actionType: 'ultimate', actionId: 1 }, state.events);
  assert.equal(layerValue(enemy, '噬炎'), 1);
});

test('Batch C: 幽艳瑞贝卡 324020174 Tianji gain + -15% DR debuff & 324020175 first ult/tianji +60% crit/ignore-DEF', () => {
  const rebecca = makeUnit(1, 0, {
    skills: [getSkill('324020174'), getSkill('324020175')],
  });
  const enemy = makeUnit(10, 1, {});
  const state = { round: 1, allUnits: [rebecca, enemy], events: [] };
  initProprietaryBattle(rebecca, state, state.events);

  assert.ok(Math.abs(effectiveIgnoreDefense(rebecca, enemy, 'ultimate') - 0.60) < 1e-6);
  runHooks(state, PROPRIETARY_HOOKS.ACTION_END, { actor: rebecca, actionType: 'ultimate', actionId: 1 }, state.events);
  assert.equal(tianjiValue(rebecca), 1);
  assert.ok(Math.abs(statTotal(enemy, STAT_TYPES.DAMAGE_REDUCTION) - (-0.15)) < 1e-6);
  assert.equal(effectiveIgnoreDefense(rebecca, enemy, 'ultimate'), 0, 'second ult in same round loses first-ult bonus');
});

test('Batch C: 阿涅斯 334020171/173/174/175 pre-action 焚魂, +40% DoT extra tick, -40% team true dmg taken, +20% permanent ignore-DEF', () => {
  const agnes = makeUnit(1, 0, {
    attack: 1000,
    skills: [getSkill('334020171'), getSkill('334020173'), getSkill('334020174'), getSkill('334020175')],
  });
  const enemy = makeUnit(10, 1, { hp: 20000, maxHp: 20000 });
  const state = { round: 1, allUnits: [agnes, enemy], events: [] };
  initProprietaryBattle(agnes, state, state.events);

  assert.equal(agnes.proprietary.trueDamageTakenReduction, 0.40);
  runHooks(state, PROPRIETARY_HOOKS.BEFORE_ACTION, { actor: agnes, actionType: 'ultimate', actionId: 1 }, state.events);
  assert.equal(layerValue(enemy, '焚魂'), 1);
  runHooks(state, PROPRIETARY_HOOKS.ACTION_END, { actor: agnes, actionType: 'ultimate', actionId: 1 }, state.events);
  assert.equal(enemy.hp, 20000 - 700, '1000*0.5*1.4 = 700 extra DoT tick');
  assert.ok(Math.abs(effectiveIgnoreDefense(agnes) - 0.20) < 1e-6);
});

test('Batch C: 汐夜 344030171/172/173/175 moonlight true dmg, ult counter, normal stacking, and 100 moonlight refund + 20% maxHP', () => {
  const xiye = makeUnit(1, 0, {
    hp: 5000, maxHp: 10000,
    skills: [getSkill('344030171'), getSkill('344030172'), getSkill('344030173'), getSkill('344030175')],
  });
  const enemy = makeUnit(10, 1, { hp: 20000, maxHp: 20000 });
  const state = { round: 1, allUnits: [xiye, enemy], events: [] };
  initProprietaryBattle(xiye, state, state.events);

  addLayer(xiye, '月光', 50, { max: 100 });
  runHooks(state, PROPRIETARY_HOOKS.BEFORE_ACTION, { actor: xiye, actionType: 'tianji', actionId: 1 }, state.events);
  runHooks(state, PROPRIETARY_HOOKS.ACTION_END, { actor: xiye, actionType: 'tianji', actionId: 1 }, state.events);
  // 0.4% * 10000 * 50 = 2000 true damage
  assert.equal(enemy.hp, 18000);
  assert.equal(layerValue(xiye, '月光'), 100, '100 moonlight refunded');
  assert.equal(effectiveMaxHp(xiye), 12000, '+20% maxHp on first Tianji');
  assert.equal(xiye.hp, 12000, '100% maxHp healed');

  const counter = runHooks(state, PROPRIETARY_HOOKS.DAMAGE_TAKEN, { target: xiye, actor: enemy, actionType: 'ultimate', actionId: 2 }, state.events);
  assert.equal(counter[0]?.kind, 'extra-action');
  assert.equal(counter[0]?.action, 'attack');
});

test('Batch C: real simulateBattle smoke with Heavenly-Apex UR masteries completes cleanly', () => {
  const result = simulateBattle({
    seed: 12053,
    maxRounds: 4,
    attackers: [
      { id: 1, role: 1040101, camp: 1, loc: 1, maxHp: 50000, attack: 3000, defense: 1000, speed: 120, initialEnergy: 1000, initialTianji: 3, skills: [getSkill('314010171'), getSkill('314010173')] },
      { id: 2, role: 4040201, camp: 4, loc: 4, maxHp: 50000, attack: 3200, defense: 900, speed: 115, initialEnergy: 1000, skills: [getSkill('344020171'), getSkill('344020174')] },
    ],
    defenders: [
      { id: 10, role: 3040201, camp: 3, loc: 1, maxHp: 50000, attack: 3000, defense: 900, speed: 110, initialEnergy: 1000, skills: [getSkill('334020171'), getSkill('334020173'), getSkill('334020174')] },
      { id: 11, role: 4040301, camp: 4, loc: 4, maxHp: 50000, attack: 2800, defense: 1000, speed: 105, initialEnergy: 1000, initialTianji: 3, skills: [getSkill('344030171'), getSkill('344030172'), getSkill('344030175')] },
    ],
  });
  assert.ok(result.events.some(e => e.kind === 'round-start'));
});
