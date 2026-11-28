import { DAMAGE_TYPES, HEAL_TYPES, STAT_TYPES } from './effect-types.mjs';
import { EffectExecutor, effectiveAttack, effectiveMaxHp, recordActionDamage } from './effect-executor.mjs';
import { selectPriorityEnemyRow } from './target-selector.mjs';
import { PROMPT } from './report-codes.mjs';
import { clearShield } from './proprietary-state.mjs';

// Percentages from FightTable.AbilityDes.70020/70030 and text_zh_cn.
// Odd UR ranks described as coefficient deltas carry the other effects forward.
const quantities = {
  staff: {
    damage: [42, 42, 42, 42, 42, 42, 45, 47, 47, 49, 49],
    vacancy: [8, 11, 15, 20, 25, 30, 30, 30, 30, 30, 30],
    crit: [0, 0, 0, 5, 10, 15, 15, 15, 15, 15, 20],
    critDamage: [0, 0, 0, 0, 0, 15, 15, 15, 15, 15, 20],
    reduction: [0, 0, 0, 0, 0, 0, 5, 5, 8, 8, 10]
  },
  blade: {
    damage: [64, 64, 64, 64, 64, 64, 68, 71, 71, 74, 74],
    crit: [7, 11, 15, 15, 20, 25, 25, 25, 25, 25, 25],
    critDamage: [0, 0, 0, 15, 20, 25, 25, 25, 25, 25, 25],
    hpDamage: [0, 0, 0, 0, 0, 0, 3, 3, 5, 5, 7]
  },
  slash: {
    damage: [68, 68, 68, 68, 68, 68, 68, 71, 71, 74, 74],
    drain: [50, 75, 100, 150, 225, 300, 300, 300, 300, 300, 300],
    reduction: [5, 6.5, 8, 10, 10, 10, 10, 10, 10, 10, 10],
    energyRate: [0, 0, 0, 0, 0, 0, 5, 8, 8, 10, 10]
  },
  chalice: {
    healing: [45, 45, 45, 45, 45, 45, 45, 47, 47, 49, 49],
    bonus: [6, 9, 12, 16, 16, 16, 18, 18, 20, 20, 24],
    regen: [0, 0, 0, 0, 0, 0, 3, 5, 5, 7, 7]
  },
  bow: {
    damage: [30, 30, 30, 30, 30, 30, 30, 31.5, 31.5, 33, 33],
    extraShots: [0, 0, 0, 1, 2, 3, 4, 4, 5, 5, 6],
    burn: [5, 10, 15, 20, 20, 20, 20, 20, 20, 20, 20],
    drain: [0, 0, 0, 0, 0, 0, 25, 25, 50, 50, 75]
  },
  spear: {
    damage: [45, 45, 45, 45, 45, 45, 45, 47, 47, 49, 49],
    vulnerability: [5, 8, 11, 14, 17, 20, 23, 23, 26, 26, 30],
    backRow: [0, 0, 0, 20, 25, 30, 30, 30, 30, 30, 30],
    wound: [0, 0, 0, 0, 0, 0, 2, 2, 4, 4, 6],
    woundCap: [0, 0, 0, 0, 0, 0, 20, 20, 35, 35, 50]
  },
  scythe: {
    damage: [160, 160, 160, 160, 160, 160, 160, 168, 168, 176, 176],
    drain: [30, 40, 50, 60, 65, 70, 70, 70, 70, 70, 70],
    minGain: [200, 300, 400, 500, 550, 600, 600, 600, 600, 600, 600],
    splash: [0, 0, 0, 12, 16, 20, 20, 20, 20, 20, 20],
    attack: [0, 0, 0, 0, 0, 5, 6.5, 6.5, 8, 8, 10],
    healReduce: [0, 0, 0, 0, 0, 0, 10, 10, 20, 20, 30],
    damageTaken: [0, 0, 0, 0, 0, 0, 5, 5, 10, 10, 15]
  },
  harp: {
    healing: [68, 68, 68, 68, 68, 68, 68, 71, 71, 74, 74],
    energy: [50, 75, 100, 125, 150, 175, 200, 200, 225, 225, 250],
    reduction: [8, 12, 16, 20, 25, 30, 33, 33, 36, 36, 40],
    regen: [0, 0, 0, 4, 6, 8, 8, 8, 8, 8, 8],
    reviveHp: [40, 45, 50, 60, 70, 80, 80, 80, 80, 80, 80],
    reviveEnergy: [200, 300, 400, 500, 600, 750, 750, 750, 750, 750, 750],
    reviveDamage: [0, 0, 0, 0, 0, 0, 10, 10, 15, 15, 20]
  },
};
const byFormation = (a, b) => a.loc - b.loc || a.id - b.id;
const byLowestHealth = (a, b) => a.hp / a.maxHp - b.hp / b.maxHp || byFormation(a, b);
const isBackRow = unit => unit.loc >= 4 && unit.loc <= 6;
const energy = (energyType, magnitude) => ({ type: 'energy', energyType, magnitude });

function damage(multiplier, extra = {}) {
  return { type: 'damage', multiplier: multiplier / 100, noEnergyOnHit: true, ...extra };
}

function status(statusType, duration, statModifiers, extra = {}) {
  return { type: 'status', statusType, duration, statModifiers, unique: true, ...extra };
}

function staff({ row, enemies, apply }) {
  const rank = row.relation_star;
  const data = quantities.staff;
  const evolved = row.tid === 7002001056;
  const missing = Math.max(0, 6 - enemies.length);
  const boost = Math.min(5, missing) * data.vacancy[rank] / 100;
  const hit = damage((evolved ? 45 : data.damage[rank]) * (1 + boost), {
    critRateBonus: data.crit[rank] / 100, critMultiplierBonus: data.critDamage[rank] / 100,
    finalDamageBonus: rank === 10 ? 0.2 : 0
  });
  for (const target of enemies) {
    apply(hit, target);
    if (data.reduction[rank]) apply(status('artifact-staff-reduction', 2, {
      [STAT_TYPES.DAMAGE_REDUCTION]: -data.reduction[rank] / 100
    }), target);
  }
}

function blade({ row, enemies, allies, apply }) {
  const rank = row.relation_star;
  const data = quantities.blade;
  const evolved = row.tid === 7002002056;
  const targets = [...enemies].sort((a, b) => b.hp / b.maxHp - a.hp / a.maxHp || byFormation(a, b)).slice(0, 3);
  const hit = damage(evolved ? 68 : data.damage[rank], {
    critRateBonus: data.crit[rank] / 100, critMultiplierBonus: data.critDamage[rank] / 100,
    finalDamageBonus: rank === 10 ? 0.25 : rank >= 5 ? 0.15 : 0
  });
  for (let shot = 0; shot < 3; shot++) {
    const target = targets[shot % targets.length];
    const aim = target.alive ? target : targets.find(unit => unit.alive);
    if (!aim) break;
    const main = apply(hit, aim);
    if (main && data.hpDamage[rank]) {
      const extra = apply({
        type: 'damage', damageType: DAMAGE_TYPES.TRUE, damageBasis: 'target-max-hp',
        magnitude: data.hpDamage[rank] / 100, variance: 1, canCrit: false, noEnergyOnHit: true
      }, aim);
      if (extra) extra.parentAimId = main.target;
    }
  }
  if (rank === 10) {
    const heal = apply({ type: 'heal', healType: HEAL_TYPES.PERCENT_MAX_HP, multiplier: 0.15 },
      [...allies].filter(unit => unit.alive).sort(byLowestHealth)[0]);
    if (heal) heal.isAbilityAim = false;
  }
}

function scarletSlash({ row, actor, allUnits, apply }) {
  const rank = row.relation_star;
  const data = quantities.slash;
  const weakened = status('artifact-scarlet-slash', 2, {
    [STAT_TYPES.DAMAGE_REDUCTION]: -data.reduction[rank] / 100,
    [STAT_TYPES.DEFENSE_PERCENT]: rank >= 5 ? -0.1 : 0,
    [STAT_TYPES.ENERGY_BONUS]: -data.energyRate[rank] / 100,
    [STAT_TYPES.DAMAGE_BONUS]: rank === 10 ? -0.1 : 0
  });
  for (const target of selectPriorityEnemyRow(actor, allUnits)) {
    apply(damage(data.damage[rank]), target);
    apply({ type: 'energy', energyType: 'loss', magnitude: data.drain[rank] }, target);
    apply(weakened, target);
  }
}

function chalice({ row, allies, apply }) {
  const rank = row.relation_star;
  const data = quantities.chalice;
  const boosts = status('artifact-chalice-boost', 1, {
    [STAT_TYPES.DAMAGE_BONUS]: data.bonus[rank] / 100,
    [STAT_TYPES.DAMAGE_REDUCTION]: rank >= 5 ? data.bonus[rank] / 100 : 0
  }, { beneficial: true });
  for (const target of allies) {
    apply({ type: 'heal', healType: HEAL_TYPES.PERCENT_ATTACK, multiplier: data.healing[rank] / 100 }, target);
    apply(boosts, target);
    if (rank >= 3) apply({ type: 'dispel', removeType: 'debuff', count: rank === 3 ? 1 : 2 }, target);
    if (data.regen[rank]) apply(status('artifact-chalice-regeneration', 2, {
      [STAT_TYPES.ENERGY_BONUS]: rank === 10 ? 0.05 : 0
    }, { beneficial: true, roundStartHeal: data.regen[rank] / 100 }), target);
  }
}

function silverBow({ row, enemies, ultimates, random, apply }) {
  const rank = row.relation_star;
  const data = quantities.bow;
  const shots = 6 + Math.min(ultimates, data.extraShots[rank]);
  for (let shot = 0; shot < shots; shot++) {
    const living = enemies.filter(unit => unit.alive);
    if (!living.length) break;
    const target = living[Math.floor(random() * living.length)];
    apply(damage(data.damage[rank]), target);
    if (data.drain[rank]) apply({ type: 'energy', energyType: 'loss', magnitude: data.drain[rank] }, target);
    apply(status('artifact-bow-burn', 2, {
      [STAT_TYPES.DAMAGE_BONUS]: rank >= 5 ? -0.1 : 0,
      [STAT_TYPES.STATUS_RESIST]: rank === 10 ? -0.1 : 0
    }, { maxStacks: 3, roundStartDamage: { attackRatio: data.burn[rank] / 100 } }), target);
  }
}

function fateSpear({ row, enemies, apply }) {
  const rank = row.relation_star;
  const data = quantities.spear;
  for (const target of enemies) {
    const backRowBonus = isBackRow(target) ? data.backRow[rank] / 100 : 0;
    apply(damage(data.damage[rank] * (1 + backRowBonus)), target);
    apply(status('artifact-spear-vulnerability', 0, {
      [STAT_TYPES.DAMAGE_REDUCTION]: -data.vulnerability[rank] / 100
    }, { actionType: 'artifact' }), target);
    if (isBackRow(target) && data.wound[rank]) apply(status('artifact-spear-wound', 2, {}, {
      data: { hpRatio: data.wound[rank] / 100, attackCap: data.woundCap[rank] / 100, afterAttack: rank === 10 }
    }), target);
  }
}

function adjacentSlot(first, second) {
  if (first.loc < 1 || second.loc < 1 || first.loc > 6 || second.loc > 6) return false;
  const distance = Math.abs(first.loc - second.loc);
  return distance === 3 || (distance === 1 && isBackRow(first) === isBackRow(second));
}

function soulScythe({ row, enemies, allies, apply, splash }) {
  const rank = row.relation_star;
  const data = quantities.scythe;
  const target = [...enemies].sort((a, b) => (b.energy ?? 0) - (a.energy ?? 0) || byFormation(a, b))[0];
  if (!target) return;
  const recipient = [...allies].sort((a, b) => effectiveAttack(b) - effectiveAttack(a) || byFormation(a, b))[0];
  const transferredEnergy = Math.floor((target.energy ?? 0) * data.drain[rank] / 100);
  const transferredAttack = Math.floor(effectiveAttack(target) * data.attack[rank] / 100);
  const hit = apply(damage(data.damage[rank]), target);
  apply(energy('loss', transferredEnergy), target);
  apply(energy('gain', Math.max(transferredEnergy, data.minGain[rank])), recipient);
  if (data.attack[rank] && target.alive && recipient) {
    const energyRate = rank === 10 ? 0.1 : 0;
    apply(status('artifact-scythe-attack', 2, {
      [STAT_TYPES.ATTACK_TRANSFER]: -transferredAttack, [STAT_TYPES.ENERGY_BONUS]: -energyRate
    }), target);
    apply(status('artifact-scythe-attack', 2, {
      [STAT_TYPES.ATTACK_TRANSFER]: transferredAttack, [STAT_TYPES.ENERGY_BONUS]: energyRate
    }, { beneficial: true }), recipient);
  }
  const hitEnemies = [target];
  if (hit && data.splash[rank]) {
    for (const aim of enemies.filter(unit => adjacentSlot(target, unit))) {
      if (splash(hit, data.splash[rank] / 100, aim)) hitEnemies.push(aim);
    }
  }
  if (data.healReduce[rank]) {
    for (const aim of hitEnemies) apply(status('artifact-scythe-soul', 2, {
      [STAT_TYPES.HEAL_RECEIVED]: -data.healReduce[rank] / 100,
      [STAT_TYPES.DAMAGE_REDUCTION]: -data.damageTaken[rank] / 100
    }), aim);
  }
}

function dreamHarp({ row, allies, fallen, side, apply, revive }) {
  const rank = row.relation_star;
  const data = quantities.harp;
  const revived = fallen.slice(0, Math.min(2, 4 - (side.revives ?? 0)));
  for (const target of revived) {
    revive(target, data.reviveHp[rank] / 100, data.reviveEnergy[rank]);
    if (data.reviveDamage[rank]) apply(status('artifact-harp-revived', 0, {
      [STAT_TYPES.DAMAGE_BONUS]: data.reviveDamage[rank] / 100
    }, { beneficial: true }), target);
  }
  side.revives = (side.revives ?? 0) + revived.length;
  const team = [...allies, ...revived].sort(byLowestHealth);
  for (const target of team.slice(0, 3)) {
    apply({ type: 'heal', healType: HEAL_TYPES.PERCENT_ATTACK, multiplier: data.healing[rank] / 100 }, target);
    apply(energy('gain', data.energy[rank]), target);
    if (rank >= 5) apply({ type: 'dispel', removeType: 'debuff', count: 1 }, target);
  }
  for (const target of team) apply(status('artifact-harp-melody', 2, {
    [STAT_TYPES.DAMAGE_REDUCTION]: data.reduction[rank] / 100,
    [STAT_TYPES.ARTIFACT_DAMAGE_REDUCTION]: data.reduction[rank] / 100
  }, { beneficial: true, roundEndHeal: data.regen[rank] / 100 }), target);
}

const effects = new Map([
  [200110, staff], [200210, blade], [300110, scarletSlash], [300210, chalice],
  [300310, silverBow], [300410, fateSpear], [300710, soulScythe], [300810, dreamHarp]
]);

export function supportsArtifactSkill(row) {
  return effects.has(row.relation_artifact);
}

export function artifactAims(row, results) {
  switch (row.relation_artifact) {
    case 200210:
    case 300310:
    case 300710:
      // Keep each visible hit in order. Splash and additional true damage
      // belong to their parent hit and do not create new animation targets.
      return results.filter(result => result.type === 'damage' && result.parentAimId === undefined).map(result => result.target);
    default:
      return [...new Set(results.map(result => result.target))];
  }
}

export function executeArtifactEffects(row, abilityId, side, state) {
  const actor = side.actor;
  const living = state.allUnits.filter(unit => unit.alive).sort(byFormation);
  const executor = new EffectExecutor(state);
  const results = [];
  effects.get(row.relation_artifact)({
    row, actor, side, allUnits: state.allUnits, ultimates: side.ultimates, random: state.random,
    enemies: living.filter(unit => unit.team !== actor.team),
    allies: living.filter(unit => unit.team === actor.team),
    fallen: state.allUnits.filter(unit => !unit.alive && unit.team === actor.team).sort(byFormation),
    apply(effect, target) {
      if (!target?.alive) return null;
      const result = executor.executeEffect({ ...effect, sourceSkill: abilityId }, actor, target);
      if (result) {
        if (result.type === 'damage' && result.crit) result.prompt ??= PROMPT.HARM_CRITICAL;
        results.push(result);
      }
      return result;
    },
    splash(parent, ratio, target) {
      const value = Math.floor(parent.value * ratio);
      if (!target.alive || value < 1) return false;
      const result = executor.applyDamage(value, actor, target, { noEnergyOnHit: true });
      results.push({ ...result, parentAimId: parent.target });
      return true;
    },
    revive(target, hpRatio, energy) {
      target.alive = true;
      target.hp = Math.max(1, Math.floor(target.maxHp * hpRatio));
      target.energy = energy;
      clearShield(target);
      results.push({ type: 'revive', actor: actor.id, target: target.id, hp: target.hp });
      results.push({ type: 'heal', actor: actor.id, target: target.id,
        value: target.hp, actualHeal: target.hp, oldHp: 0, newHp: target.hp });
    }
  });
  return results;
}

export function processSpearWounds(unit, state, afterAction, emitResult) {
  for (const wound of [...unit.debuffs]) {
    if (wound.type !== 'artifact-spear-wound' || (afterAction && !wound.data.afterAttack)) continue;
    const actor = state.artifactCombat.sides.get(3 - unit.team)?.actor;
    if (actor?.id !== wound.source) continue;
    const oldHp = unit.hp;
    const value = Math.floor(Math.min(effectiveMaxHp(unit) * wound.data.hpRatio, effectiveAttack(actor) * wound.data.attackCap));
    if (value <= 0) continue;
    unit.hp = Math.max(0, oldHp - value);
    unit.alive = unit.hp > 0;
    recordActionDamage(actor, unit, oldHp, unit.hp, 0, state);
    emitResult(actor, {
      type: 'damage', actor: actor.id, target: unit.id, value, oldHp, newHp: unit.hp,
      oldShield: unit.shield, newShield: unit.shield, tick: true, statusType: wound.type, prompt: PROMPT.HARM_REAL
    });
    if (!unit.alive) break;
  }
}
