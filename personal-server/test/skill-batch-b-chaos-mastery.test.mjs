import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateBattle } from '../game/battle-engine.mjs';
import { loadSkillDatabase } from '../game/effects/skill-integration.mjs';
import { BATCH_B_RULES } from '../game/effects/proprietary-rules-chaos-mastery.mjs';
import { initProprietaryBattle, proprietaryRulesFor } from '../game/effects/proprietary-rules.mjs';
import {
  PROPRIETARY_HOOKS,
  absorbDamage,
  activeSummon,
  addLayer,
  consumeLayers,
  dismissSummon,
  layerValue,
  proprietaryOf,
  runHooks,
  tianjiValue,
} from '../game/effects/proprietary-state.mjs';
import {
  effectiveAttack,
  effectiveCritChance,
  effectiveDamageBonus,
  effectiveDamageReduction,
  effectiveEnergyLossResist,
  effectiveSpeed,
  statTotal,
  EffectExecutor,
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
    id, team, loc: overrides.loc ?? 1, camp: overrides.camp ?? 9, profession: overrides.profession ?? 2,
    hp: overrides.hp ?? 10000, maxHp: overrides.maxHp ?? 10000, attack: overrides.attack ?? 1000,
    defense: overrides.defense ?? 500, speed: overrides.speed ?? 100, energy: overrides.energy ?? 0,
    shield: overrides.shield ?? 0, alive: true, buffs: [], debuffs: [], passiveModifiers: [],
    skills: overrides.skills ?? [], ...overrides,
  };
  proprietaryOf(unit);
  return unit;
}

test('Batch B: every BATCH_B_RULES entry matches its real catalog skill description', () => {
  for (const rule of BATCH_B_RULES) {
    const skill = getSkill(rule.skillId);
    const matched = proprietaryRulesFor([skill]).filter(entry => entry.rule.kind === rule.kind);
    assert.equal(matched.length, 1, `rule ${rule.kind} must match skill ${rule.skillId}`);
  }
});

test('Batch B: 夜璃 354010172/173/175 team ult dmg, 潜伏 hit+DR+transfer, exit immunities & +1000 energy/+1 Tianji', () => {
  const yeli = makeUnit(1, 0, {
    attack: 1000,
    skills: [getSkill('354010172'), getSkill('354010173'), getSkill('354010175')],
  });
  const ally = makeUnit(2, 0, { attack: 2000, energy: 0 });
  const enemy = makeUnit(10, 1, {});
  const state = { round: 1, allUnits: [yeli, ally, enemy], events: [] };
  initProprietaryBattle(yeli, state, state.events);

  assert.equal(layerValue(yeli, '潜伏'), 1);
  assert.ok(Math.abs(statTotal(yeli, STAT_TYPES.HIT_RATE) - 0.20) < 1e-6);

  // First ultimate exits 潜伏 -> +60% DR, transfer 潜伏 to ally, immuneEnergyLoss, +2 controlImmune, team +1000 energy +1 Tianji, +10% team dmg
  runHooks(state, PROPRIETARY_HOOKS.ACTION_END, { actor: yeli, actionType: 'ultimate', actionId: 1 }, state.events);
  assert.equal(layerValue(yeli, '潜伏'), 0);
  assert.equal(layerValue(ally, '潜伏'), 1, '潜伏 transferred to highest-ATK ally');
  assert.ok(Math.abs(effectiveDamageReduction(yeli) - 0.60) < 1e-6);
  assert.equal(effectiveEnergyLossResist(yeli), 1);
  assert.equal(yeli.proprietary.controlImmuneCharges, 2);
  assert.equal(ally.energy, 1000);
  assert.equal(tianjiValue(ally), 1);
  assert.ok(Math.abs(effectiveDamageBonus(ally) - 0.10) < 1e-6);

  // Round end clears 354010172 team damage bonus
  runHooks(state, PROPRIETARY_HOOKS.ROUND_END, { round: 1 }, state.events);
  assert.equal(effectiveDamageBonus(ally), 0);
});

test('Batch B: 千千结 354030172/173/175 冲锋 half-aura, <20% execute & ATK steal, team 乱针结护 +50% dmg', () => {
  const qqj = makeUnit(1, 0, {
    profession: 2, attack: 1000,
    skills: [getSkill('2504030123'), getSkill('354030172'), getSkill('354030173'), getSkill('354030175')],
  });
  const chargeAlly = makeUnit(2, 0, { profession: 2 });
  const guardAlly = makeUnit(3, 0, { profession: 4 });
  const lowEnemy = makeUnit(10, 1, { hp: 1500, maxHp: 10000, attack: 1200 });
  const state = { round: 1, allUnits: [qqj, chargeAlly, guardAlly, lowEnemy], events: [] };
  initProprietaryBattle(qqj, state, state.events);

  assert.equal(chargeAlly.proprietary.silkWardAttached, true, '354030175 grants 乱针结护 to all allies');
  assert.ok(effectiveCritChance(qqj, lowEnemy, 'ultimate') >= 1.0, 'first ult guaranteed crit');

  // Execute enemy <20% HP and steal min(10% target, 10% self) = 100 ATK
  runHooks(state, PROPRIETARY_HOOKS.DAMAGE_DEALT, { actor: qqj, target: lowEnemy, actionType: 'ultimate', actionId: 1 }, state.events);
  assert.equal(lowEnemy.alive, false);
  assert.equal(effectiveAttack(qqj), 1100);

  // Ult charge aura: self +20% (+50% from 175 = +70%), chargeAlly +10%, guardAlly +0%
  runHooks(state, PROPRIETARY_HOOKS.ACTION_END, { actor: qqj, actionType: 'ultimate', actionId: 1 }, state.events);
  assert.ok(Math.abs(effectiveDamageBonus(chargeAlly) - 0.10) < 1e-6);
  assert.equal(effectiveDamageBonus(guardAlly), 0);
});

test('Batch B: 零 354040173/175 death immunity in rounds 1-2, 3-debuff cleanse, unstoppable revive +3 Tianji +3 hit immunity', () => {
  const zero = makeUnit(1, 0, {
    hp: 100, maxHp: 10000,
    skills: [getSkill('354040173'), getSkill('354040175')],
  });
  const ally = makeUnit(2, 0, {
    debuffs: [{ type: 'burn' }, { type: 'poison' }, { type: 'bleed' }, { type: 'stun' }],
  });
  const enemy = makeUnit(10, 1, { buffs: [{ statType: STAT_TYPES.ATTACK_PERCENT, magnitude: 0.1, durationType: 'timed' }] });
  const state = { round: 1, allUnits: [zero, ally, enemy], events: [] };
  initProprietaryBattle(zero, state, state.events);

  // Round 1 fatal hit leaves 零 at 1 HP
  absorbDamage(zero, 5000, { events: state.events });
  assert.equal(zero.alive, true);
  assert.equal(zero.hp, 1);

  // Ultimate cleanses 3 debuffs on ally (4 -> 1)
  runHooks(state, PROPRIETARY_HOOKS.ACTION_END, { actor: zero, actionType: 'ultimate', actionId: 1 }, state.events);
  assert.equal(ally.debuffs.length, 1);

  // Round 3 fatal hit kills 零 -> 354040175 revives 零 + grants team 3 Tianji & 3 skill-hit immunities
  state.round = 3;
  zero.hp = 0; zero.alive = false;
  runHooks(state, PROPRIETARY_HOOKS.UNIT_DEATH, { unit: zero, killer: enemy, actionId: 2 }, state.events);
  assert.equal(zero.alive, true);
  assert.equal(zero.hp, 10000);
  assert.equal(tianjiValue(ally), 3);
  assert.equal(ally.proprietary.immuneSkillHits, 3);
});

test('Batch B: 烬 354050175 shield-ignoring ult + <25% execute & 奈奈子 354060173 迪迪 leave full heal + 僵直->倾泻', () => {
  // 烬
  const jin = makeUnit(1, 0, { attack: 1000, skills: [getSkill('354050175')] });
  const shieldedEnemy = makeUnit(10, 1, { hp: 2000, maxHp: 10000, shield: 99999 });
  const s1 = { round: 1, allUnits: [jin, shieldedEnemy], events: [], actionContext: { actionType: 'ultimate' }, random: () => 0.5 };
  initProprietaryBattle(jin, s1, s1.events);
  const exec = new EffectExecutor(s1);
  exec.executeDamage({ damageType: 'physical', multiplier: 1.0, variance: 1, canCrit: false }, jin, shieldedEnemy);
  assert.equal(shieldedEnemy.shield, 99999, 'ultimate ignores shield');
  assert.ok(shieldedEnemy.hp < 2000);
  runHooks(s1, PROPRIETARY_HOOKS.DAMAGE_DEALT, { actor: jin, target: shieldedEnemy, actionType: 'ultimate', actionId: 1 }, s1.events);
  assert.equal(shieldedEnemy.alive, false, '<25% HP executed');

  // 奈奈子
  const nanako = makeUnit(1, 0, { hp: 2000, maxHp: 10000, skills: [getSkill('354060171'), getSkill('354060173')] });
  const target = makeUnit(10, 1, {});
  const s2 = { round: 1, allUnits: [nanako, target], events: [] };
  initProprietaryBattle(nanako, s2, s2.events);
  addLayer(target, '僵直', 2);
  nanako.proprietary.onMeteorRain(nanako, [target], s2, 1);
  assert.equal(layerValue(target, '僵直'), 0);
  assert.equal(layerValue(target, '倾泻'), 2);
  dismissSummon(nanako, activeSummon(nanako));
  assert.equal(nanako.hp, 10000, '迪迪 leaving restores 奈奈子 to 100% HP');
});

test('Batch B: 绮梦·蜜雪儿 354070171/172/173/174/175 极寒幽隐, round1 control immune, ATK steal, priority -1 & 50% re-enter', () => {
  const dm = makeUnit(1, 0, {
    attack: 1000,
    skills: [getSkill('354070171'), getSkill('354070172'), getSkill('354070173'), getSkill('354070174'), getSkill('354070175')],
  });
  const enemy = makeUnit(10, 1, { attack: 1000, speed: 100 });
  const state = { round: 1, allUnits: [dm, enemy], events: [], random: () => 0.1 };
  initProprietaryBattle(dm, state, state.events);

  assert.equal(layerValue(dm, '极寒幽隐'), 1);
  assert.equal(effectiveSpeed(enemy), 90, 'opening priority -1 (-10% speed)');

  // Round 1 control immunity
  const exec = new EffectExecutor(state);
  assert.equal(exec.executeStatus({ statusType: STATUS_TYPES.FREEZE, duration: { durationType: 'timed', rounds: 1 } }, enemy, dm), null);

  // Ultimate in 极寒幽隐 steals 5% ATK and reduces enemy speed another 10%
  runHooks(state, PROPRIETARY_HOOKS.ACTION_END, { actor: dm, actionType: 'ultimate', actionId: 1 }, state.events);
  assert.equal(effectiveAttack(dm), 1050);
  assert.equal(effectiveSpeed(enemy), 80);

  // First exit from 极寒幽隐 with random=0.1 (<0.5) re-enters 极寒幽隐
  consumeLayers(dm, '极寒幽隐', 1);
  runHooks(state, PROPRIETARY_HOOKS.DAMAGE_TAKEN, { target: dm, actor: enemy, actionType: 'attack' }, state.events);
  assert.equal(layerValue(dm, '极寒幽隐'), 1, '50% chance re-entered 极寒幽隐');
});

test('Batch B: real simulateBattle smoke with Chaotic UR masteries completes cleanly', () => {
  const result = simulateBattle({
    seed: 12052,
    maxRounds: 4,
    attackers: [
      { id: 1, role: 5040101, camp: 9, profession: 2, loc: 1, maxHp: 50000, attack: 3000, defense: 900, speed: 120, initialEnergy: 1000, skills: [getSkill('354010172'), getSkill('354010173'), getSkill('354010175')] },
      { id: 2, role: 5040401, camp: 9, profession: 3, loc: 4, maxHp: 50000, attack: 2500, defense: 1000, speed: 110, initialEnergy: 1000, skills: [getSkill('354040171'), getSkill('354040172'), getSkill('354040173'), getSkill('354040174'), getSkill('354040175')] },
    ],
    defenders: [
      { id: 10, role: 5040501, camp: 9, profession: 4, loc: 1, maxHp: 60000, attack: 2800, defense: 1200, speed: 100, initialEnergy: 1000, skills: [getSkill('354050172'), getSkill('354050173'), getSkill('354050174'), getSkill('354050175')] },
      { id: 11, role: 5040701, camp: 9, profession: 2, loc: 4, maxHp: 50000, attack: 3000, defense: 900, speed: 105, initialEnergy: 1000, skills: [getSkill('354070171'), getSkill('354070173'), getSkill('354070175')] },
    ],
  });
  assert.ok(result.events.some(e => e.kind === 'round-start'));
});
