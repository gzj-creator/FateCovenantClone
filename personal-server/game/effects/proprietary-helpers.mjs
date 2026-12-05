/**
 * Shared primitives for proprietary skill rule modules.
 * Every helper keeps battle-state mutations and emitted events consistent
 * with the battle engine and client report projection (S12v, B9).
 */

import {
  PROPRIETARY_EVENT_KINDS,
  PROPRIETARY_HOOKS,
  absorbDamage,
  addLayer,
  addShield,
  layerValue,
  proprietaryOf,
  runHooks,
} from './proprietary-state.mjs';
import {
  canGainEnergy,
  effectiveAttack,
  effectiveDefense,
  effectiveMaxHp,
  EffectExecutor,
} from './effect-executor.mjs';
import { STAT_TYPES, STATUS_TYPES } from './effect-types.mjs';
import { BUFF_CHANGE_REASON, BUFF_SIGN, PROMPT, provenBuffTid } from './report-codes.mjs';

export const CONTROL_STATUS_TYPES = new Set([
  STATUS_TYPES.FREEZE,
  STATUS_TYPES.STUN,
  STATUS_TYPES.SILENCE,
  STATUS_TYPES.FRIGHTENED,
]);

export function livingEnemiesOf(unit, state) {
  return (state?.allUnits ?? []).filter(candidate => candidate.alive && candidate.team !== unit.team);
}

export function livingAlliesOf(unit, state) {
  return (state?.allUnits ?? []).filter(candidate => candidate.alive && candidate.team === unit.team);
}

export function isFrontRow(unit) {
  const loc = Number(unit?.loc);
  return loc >= 1 && loc <= 3;
}

export function isBackRow(unit) {
  const loc = Number(unit?.loc);
  return loc >= 4 && loc <= 6;
}

export function sameRow(unitA, unitB) {
  return (isFrontRow(unitA) && isFrontRow(unitB)) || (isBackRow(unitA) && isBackRow(unitB));
}

export function emitProprietary(events, payload) {
  if (Array.isArray(events)) events.push(payload);
}

export function gainNamedLayers(events, unit, def, count, reason) {
  if (!unit || !def || !(count > 0)) return 0;
  const before = layerValue(unit, def.name);
  const after = addLayer(unit, def.name, count, { max: def.cap ?? null, perLayer: def.perLayer });
  const delta = after - before;
  if (delta > 0) {
    emitProprietary(events, {
      kind: PROPRIETARY_EVENT_KINDS.LAYER, aimId: unit.id, name: def.name,
      value: after, delta, reason,
    });
  }
  return delta;
}

export function healNamedUnit(events, unit, amount, sourceId, actionId = 0, { ignoreHealDebuff = false } = {}) {
  if (!unit?.alive || !(amount > 0)) return 0;
  const maxHp = Math.max(1, Math.floor(effectiveMaxHp(unit)));
  const oldHp = Math.max(0, Number(unit.hp) || 0);
  const raw = Math.floor(amount);
  const newHp = Math.min(maxHp, oldHp + raw);
  const actualHeal = newHp - oldHp;
  if (actualHeal <= 0) return 0;
  unit.hp = newHp;
  unit.healsReceived = (Number(unit.healsReceived) || 0) + actualHeal;
  emitProprietary(events, {
    kind: 'effect', id: actionId, type: 'heal', actor: sourceId, target: unit.id,
    value: actualHeal, actualHeal, oldHp, newHp, overheal: false,
    ...(ignoreHealDebuff ? { ignoreHealDebuff: true } : {}),
  });
  return actualHeal;
}

export function grantShieldNamed(events, unit, amount, { actionId = 0, expiresAfterRound = null, reason = 'shield' } = {}) {
  const value = Math.floor(Math.max(0, Number(amount) || 0));
  if (!unit?.alive || !(value > 0)) return 0;
  addShield(unit, value, expiresAfterRound);
  emitProprietary(events, {
    kind: 'shield', id: actionId, aimId: unit.id, shield: unit.shield, value, reason,
  });
  return value;
}

export function adjustEnergyNamed(events, unit, { energyType, magnitude, sourceId, actionId = 0, reason }) {
  if (!unit?.alive || !(Number(magnitude) > 0)) return 0;
  if (energyType === 'gain' && !canGainEnergy(unit)) return 0;
  if (energyType === 'loss' && unit?.proprietary?.immuneEnergyLoss) return 0;
  const oldEnergy = Math.max(0, Number(unit.energy) || 0);
  const delta = Number(magnitude);
  const newEnergy = energyType === 'gain'
    ? Math.min(1000, oldEnergy + delta)
    : Math.max(0, oldEnergy - delta);
  unit.energy = newEnergy;
  emitProprietary(events, {
    kind: 'effect', id: actionId, type: 'energy', actor: sourceId, target: unit.id,
    energyType, magnitude: delta, oldEnergy, newEnergy, reason,
  });
  return Math.abs(newEnergy - oldEnergy);
}

export function applyNamedStatus(events, state, actor, target, {
  statusType, rounds, actionId, sourceSkill, reason,
}) {
  if (!actor || !target?.alive || !statusType) return null;
  const executor = new EffectExecutor(state);
  const duration = { durationType: 'timed', rounds: Math.max(1, Number(rounds) || 1) };
  const result = executor.executeStatus({
    statusType, stacks: 1, maxStacks: 1, unique: true, duration, sourceSkill,
  }, actor, target);
  if (!result) return null;
  result.sourceSkill = sourceSkill;
  emitProprietary(events, {
    ...result, kind: 'effect', id: actionId, reason,
  });

  const tid = provenBuffTid(statusType);
  const layers = Math.max(0, Math.floor(Number(result.stacksDelta ?? result.stacks) || 0));
  if (tid && layers > 0) {
    emitProprietary(events, {
      kind: 'buff-change', id: actionId,
      buffs: [{
        aimId: target.id,
        tid,
        overlay: layers,
        sign: BUFF_SIGN.ADD,
        casterId: actor.id,
        changeReason: BUFF_CHANGE_REASON.NONE,
        abilityId: Number(sourceSkill) || 0,
      }],
    });
  }

  runHooks(state, PROPRIETARY_HOOKS.STATUS_APPLIED, {
    actor, target, statusType, actionId, sourceSkill, result, reason,
  }, events);
  return result;
}

export function debuffLayerCount(unit) {
  return (unit?.debuffs ?? []).reduce((total, debuff) =>
    total + Math.max(1, Math.floor(Number(debuff?.stacks) || 1)), 0);
}

export function applyPermanentStat(unit, { statType, magnitude, sourceSkill, maxStacks = 1, additive = true }) {
  unit.buffs = unit.buffs ?? [];
  const existing = unit.buffs.find(item => item.statType === statType && item.sourceSkill === sourceSkill && item.durationType === 'permanent');
  if (existing) {
    if (maxStacks > 1) {
      existing.stacks = Math.min(maxStacks, (Number(existing.stacks) || 1) + 1);
    } else {
      existing.magnitude = magnitude;
    }
    return existing;
  }
  const entry = {
    statType,
    magnitude: Number(magnitude) || 0,
    stacks: 1,
    maxStacks,
    stacksAdditive: additive,
    source: unit.id,
    sourceSkill,
    durationType: 'permanent',
    remainingRounds: 0,
    unique: true,
    refresh: true,
  };
  unit.buffs.push(entry);
  return entry;
}

export function applyPermanentDebuff(target, { statType, magnitude, source, sourceSkill, maxStacks = 1 }) {
  target.debuffs = target.debuffs ?? [];
  const existing = target.debuffs.find(item => item.statType === statType && item.sourceSkill === sourceSkill && item.durationType === 'permanent');
  if (existing) {
    if (maxStacks > 1) {
      existing.stacks = Math.min(maxStacks, (Number(existing.stacks) || 1) + 1);
    } else {
      existing.magnitude = magnitude;
    }
    return existing;
  }
  const entry = {
    statType,
    magnitude: Number(magnitude) || 0,
    stacks: 1,
    maxStacks,
    stacksAdditive: true,
    source,
    sourceSkill,
    durationType: 'permanent',
    remainingRounds: 0,
    dispellable: false,
  };
  target.debuffs.push(entry);
  return entry;
}

export function applyTimedStat(unit, { statType, magnitude, rounds, sourceSkill = null, state = null, actionType = null, maxStacks = 1, source = null }) {
  unit.buffs = unit.buffs ?? [];
  const existing = unit.buffs.find(item => item.statType === statType
    && item.sourceSkill === sourceSkill && item.durationType === 'timed' && (item.actionType ?? null) === (actionType ?? null));
  if (existing) {
    if (maxStacks > 1) {
      existing.stacks = Math.min(maxStacks, (Number(existing.stacks) || 1) + 1);
    } else {
      existing.magnitude = Number(magnitude) || 0;
    }
    existing.remainingRounds = Math.max(Number(existing.remainingRounds) || 0, Math.max(0, Math.floor(Number(rounds) || 0)));
    existing.appliedRound = Number(state?.round) || null;
    return existing;
  }
  const entry = {
    statType,
    magnitude: Number(magnitude) || 0,
    stacks: 1,
    maxStacks,
    stacksAdditive: true,
    source: source ?? unit.id,
    sourceSkill,
    actionType,
    durationType: 'timed',
    duration: Math.max(0, Math.floor(Number(rounds) || 0)),
    remainingRounds: Math.max(0, Math.floor(Number(rounds) || 0)),
    appliedRound: Number(state?.round) || null,
  };
  unit.buffs.push(entry);
  return entry;
}

export function applyTimedDebuff(target, { statType, magnitude, rounds, source, sourceSkill, state = null, maxStacks = 1, actionType = null }) {
  target.debuffs = target.debuffs ?? [];
  const existing = target.debuffs.find(item => item.statType === statType
    && item.sourceSkill === sourceSkill && item.durationType === 'timed' && (item.actionType ?? null) === (actionType ?? null));
  if (existing) {
    if (maxStacks > 1) {
      existing.stacks = Math.min(maxStacks, (Number(existing.stacks) || 1) + 1);
    } else {
      existing.magnitude = Number(magnitude) || 0;
    }
    existing.remainingRounds = Math.max(Number(existing.remainingRounds) || 0, Math.max(1, Math.floor(Number(rounds) || 1)));
    existing.appliedRound = Number(state?.round) || null;
    return existing;
  }
  const entry = {
    statType,
    magnitude: Number(magnitude) || 0,
    stacks: 1,
    maxStacks,
    stacksAdditive: true,
    source,
    sourceSkill,
    actionType,
    durationType: 'timed',
    duration: Math.max(1, Math.floor(Number(rounds) || 1)),
    remainingRounds: Math.max(1, Math.floor(Number(rounds) || 1)),
    appliedRound: Number(state?.round) || null,
  };
  target.debuffs.push(entry);
  return entry;
}

/**
 * Apply true damage (or shield-ignoring HP loss) with S12v-safe statusTick harm event.
 */
export function dealTrueDamage(state, actor, target, rawAmount, { actionId = 0, reason = 'proprietary-true-damage', ignoreShield = false, bypassModifiers = false } = {}) {
  let dmg = Math.floor(Number(rawAmount) || 0);
  if (!target?.alive || !(dmg > 0)) return 0;
  if (!bypassModifiers) {
    const trueMult = Number(actor?.proprietary?.trueDamageMultiplier ?? 1);
    const trueRed = Math.max(0, Math.min(0.9, Number(target?.proprietary?.trueDamageTakenReduction ?? 0)));
    if (trueMult !== 1 || trueRed > 0) {
      dmg = Math.max(1, Math.floor(dmg * trueMult * (1 - trueRed) + 1e-9));
    }
  }
  const oldShield = Math.max(0, Number(target.shield) || 0);
  const applied = absorbDamage(target, dmg, { sourceId: actor.id, events: state?.events, ignoreShield });
  emitProprietary(state?.events, {
    kind: 'damage', id: actionId, reason,
    harms: [{
      aimId: target.id, srcId: actor.id, value: dmg, critical: false,
      oldHp: applied.oldHp, hp: target.hp, oldShield, shield: target.shield,
      prompt: PROMPT.HARM_REAL, isStatusTick: true,
    }],
  });
  if (applied.oldHp > 0 && target.hp === 0) {
    runHooks(state, PROPRIETARY_HOOKS.UNIT_DEATH, { unit: target, killer: actor, actionId }, state?.events);
  }
  return dmg;
}

/**
 * Apply direct magical damage scaled by attacker ATK with standard defense mitigation.
 */
export function dealScaledMagicDamage(state, actor, target, atkMultiplier, { actionId = 0, reason = 'proprietary-magic-damage' } = {}) {
  if (!target?.alive || !(atkMultiplier > 0)) return 0;
  const atk = Math.max(1, effectiveAttack(actor));
  const def = Math.max(0, effectiveDefense(target));
  const raw = Math.max(1, Math.floor((atk * atkMultiplier) * atk / (atk + 0.45 * def)));
  const oldShield = Math.max(0, Number(target.shield) || 0);
  const applied = absorbDamage(target, raw, { sourceId: actor.id, events: state?.events });
  emitProprietary(state?.events, {
    kind: 'damage', id: actionId, reason,
    harms: [{
      aimId: target.id, srcId: actor.id, value: raw, critical: false,
      oldHp: applied.oldHp, hp: target.hp, oldShield, shield: target.shield,
      prompt: PROMPT.HARM_REAL, isStatusTick: true,
    }],
  });
  if (applied.oldHp > 0 && target.hp === 0) {
    runHooks(state, PROPRIETARY_HOOKS.UNIT_DEATH, { unit: target, killer: actor, actionId }, state?.events);
  }
  return raw;
}

export function cleanseDebuffs(target, count = 1, { controlOnly = false } = {}) {
  if (!target?.debuffs?.length || !(count > 0)) return 0;
  let removed = 0;
  const kept = [];
  for (const debuff of target.debuffs) {
    const match = controlOnly ? CONTROL_STATUS_TYPES.has(debuff.type) : (debuff.dispellable !== false);
    if (match && removed < count) {
      removed += 1;
    } else {
      kept.push(debuff);
    }
  }
  target.debuffs = kept;
  return removed;
}

export function dispelBuffs(target, count = 1) {
  if (!target?.buffs?.length || !(count > 0)) return 0;
  let removed = 0;
  const kept = [];
  for (const buff of target.buffs) {
    const canDispel = buff.dispellable !== false && buff.durationType !== 'permanent';
    if (canDispel && removed < count) {
      removed += 1;
    } else {
      kept.push(buff);
    }
  }
  target.buffs = kept;
  return removed;
}

export function pickRandom(list, state) {
  if (!Array.isArray(list) || !list.length) return null;
  if (list.length === 1) return list[0];
  const r = typeof state?.random === 'function' ? state.random() : 0.5;
  const idx = Math.min(list.length - 1, Math.max(0, Math.floor(r * list.length)));
  return list[idx];
}

export { STAT_TYPES, STATUS_TYPES, PROMPT, proprietaryOf };
