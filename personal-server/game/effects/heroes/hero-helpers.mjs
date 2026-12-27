/**
 * Shared combat & replay helpers for per-hero skill modules under
 * `personal-server/game/effects/heroes/hero-<tid>.mjs`.
 *
 * Every helper operates directly on the authoritative battle unit objects and
 * emits replay-compatible battle events so all 77 heroes share identical
 * semantics for damage, healing, shields, statuses, dispels, energy, and Tianji.
 */

import {
  PROPRIETARY_HOOKS,
  absorbDamage,
  addLayer,
  addShield,
  addSuperHp,
  clearShield,
  consumeLayers,
  destroyShield,
  drainTianji,
  gainTianji,
  layerValue,
  openDomain,
  activeDomains,
  proprietaryOf,
  registerHook,
  setLayer,
  summonGuard,
  superHpValue,
  tianjiValue,
} from '../proprietary-state.mjs';
import {
  canGainEnergy,
  canReceiveHeal,
  effectiveAttack,
  effectiveCritChance,
  effectiveCritMultiplier,
  effectiveDamageBonus,
  effectiveDamageReduction,
  effectiveDefense,
  effectiveEnergyBonus,
  effectiveEvasion,
  effectiveHealBonus,
  effectiveHitRate,
  effectiveIgnoreDefense,
  effectiveMaxHp,
  effectiveShieldBonus,
  mitigateDamageByDefense,
  recordActionDamage,
  statTotal,
} from '../effect-executor.mjs';
import { BUFF_CHANGE_REASON, BUFF_SIGN, PROMPT, provenBuffTid } from '../report-codes.mjs';

const FIGHT_ENERGY_MAX = 1000;

export {
  PROPRIETARY_HOOKS,
  BUFF_CHANGE_REASON,
  BUFF_SIGN,
  PROMPT,
  FIGHT_ENERGY_MAX,
  absorbDamage,
  addLayer,
  addShield,
  addSuperHp,
  clearShield,
  consumeLayers,
  destroyShield,
  drainTianji,
  gainTianji,
  layerValue,
  openDomain,
  activeDomains,
  proprietaryOf,
  registerHook,
  setLayer,
  summonGuard,
  superHpValue,
  tianjiValue,
  canGainEnergy,
  canReceiveHeal,
  effectiveAttack,
  effectiveCritChance,
  effectiveCritMultiplier,
  effectiveDamageBonus,
  effectiveDamageReduction,
  effectiveDefense,
  effectiveEnergyBonus,
  effectiveEvasion,
  effectiveHealBonus,
  effectiveHitRate,
  effectiveIgnoreDefense,
  effectiveMaxHp,
  effectiveShieldBonus,
  mitigateDamageByDefense,
  recordActionDamage,
  statTotal,
  provenBuffTid,
};

export const byLoc = (a, b) => (a.loc - b.loc) || (a.id - b.id);
export const isFrontLoc = loc => loc >= 1 && loc <= 3;
export const isBackLoc = loc => loc >= 4 && loc <= 6;
export const columnOfLoc = loc => ((Number(loc) - 1) % 3) + 1;

export function livingTeam(state, team) {
  return (state?.allUnits ?? []).filter(u => u.alive && u.team === team).sort(byLoc);
}

export function deadTeam(state, team) {
  return (state?.allUnits ?? []).filter(u => !u.alive && u.team === team).sort(byLoc);
}

export function livingEnemies(state, team) {
  return (state?.allUnits ?? []).filter(u => u.alive && u.team !== team).sort(byLoc);
}

export function enemyFrontRow(state, team) {
  return livingEnemies(state, team).filter(u => isFrontLoc(u.loc));
}

export function enemyBackRow(state, team) {
  return livingEnemies(state, team).filter(u => isBackLoc(u.loc));
}

export function enemyPriorityFrontRow(state, team) {
  const front = enemyFrontRow(state, team);
  return front.length ? front : livingEnemies(state, team);
}

export function enemyPriorityBackRow(state, team) {
  const back = enemyBackRow(state, team);
  return back.length ? back : livingEnemies(state, team);
}

export function enemyColumnOf(state, team, anchorLoc) {
  const col = columnOfLoc(anchorLoc);
  const enemies = livingEnemies(state, team);
  const match = enemies.filter(u => columnOfLoc(u.loc) === col);
  return match.length ? match : enemyPriorityFrontRow(state, team).slice(0, 1);
}

export function pickLowestHp(units, count = 1) {
  return [...units].sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp) || byLoc(a, b)).slice(0, count);
}

export function pickHighestHp(units, count = 1) {
  return [...units].sort((a, b) => (b.hp / b.maxHp) - (a.hp / a.maxHp) || byLoc(a, b)).slice(0, count);
}

export function pickHighestAttack(units, count = 1) {
  return [...units].sort((a, b) => effectiveAttack(b) - effectiveAttack(a) || byLoc(a, b)).slice(0, count);
}

export function pickRandom(units, count, state) {
  const pool = [...units];
  const out = [];
  const rand = state?.random ?? Math.random;
  const limit = Math.min(pool.length, Math.max(0, count));
  for (let i = 0; i < limit; i++) {
    const idx = Math.min(pool.length - 1, Math.max(0, Math.floor(rand() * pool.length)));
    out.push(pool.splice(idx, 1)[0]);
  }
  return out;
}

export function hasSkill(unit, skillId) {
  const key = String(skillId);
  return Boolean(unit?.skills?.some(s => String(s.id) === key));
}

export function heroSkillIds(unit) {
  return new Set((unit?.skills ?? []).map(s => String(s.id)));
}

export function counterKey(prefix, round, id) {
  return `${prefix}:${round}:${id}`;
}

export function readCounter(unit, key) {
  return Number(proprietaryOf(unit).counters.get(key) ?? 0);
}

export function bumpCounter(unit, key, amount = 1) {
  const next = readCounter(unit, key) + amount;
  proprietaryOf(unit).counters.set(key, next);
  return next;
}

export function upsertModifier(collection, template, { maxStacks = 1, stacksToAdd = 1, round = null } = {}) {
  const existing = collection.find(entry => entry.id === template.id && (template.source === undefined || entry.source === template.source));
  if (existing) {
    existing.stacks = Math.min(maxStacks, (existing.stacks || 1) + stacksToAdd);
    if (template.remainingRounds !== undefined) existing.remainingRounds = template.remainingRounds;
    if (template.duration !== undefined) existing.duration = template.duration;
    if (template.remainingTriggers !== undefined) existing.remainingTriggers = template.remainingTriggers;
    if (round !== null) existing.appliedRound = round;
    if (template.statModifiers) existing.statModifiers = { ...template.statModifiers };
    if (template.magnitude !== undefined) existing.magnitude = template.magnitude;
    return existing;
  }
  const entry = {
    ...template,
    stacks: Math.min(maxStacks, stacksToAdd),
    maxStacks,
    appliedRound: round,
  };
  collection.push(entry);
  return entry;
}

export function removeModifierById(collection, id, source = null) {
  if (!Array.isArray(collection)) return 0;
  let removed = 0;
  for (let i = collection.length - 1; i >= 0; i--) {
    if (collection[i].id === id && (source === null || collection[i].source === source)) {
      collection.splice(i, 1);
      removed++;
    }
  }
  return removed;
}

export function hasModifier(collection, id) {
  return Boolean(collection?.some(entry => entry.id === id));
}

export function modifierStacksById(collection, id) {
  if (!Array.isArray(collection)) return 0;
  return collection.filter(e => e.id === id).reduce((sum, e) => sum + Math.max(1, Number(e.stacks ?? 1)), 0);
}

export function countDebuffs(unit) {
  return (unit?.debuffs ?? []).length;
}

export function countBuffs(unit) {
  return (unit?.buffs ?? []).length;
}

export function dispelDebuffs(target, count = 1, { events = null, actionId = 0 } = {}) {
  if (!target?.debuffs?.length) return 0;
  let removed = 0;
  const buffChanges = [];
  for (let i = target.debuffs.length - 1; i >= 0 && removed < count; i--) {
    const entry = target.debuffs[i];
    if (entry.dispellable === false) continue;
    target.debuffs.splice(i, 1);
    removed++;
    const tid = provenBuffTid(entry.type);
    if (tid) {
      buffChanges.push({
        aimId: target.id, tid, overlay: Math.max(1, Number(entry.stacks ?? 1)),
        sign: BUFF_SIGN.REMOVE, casterId: Number(entry.source ?? 0) || 0,
        changeReason: BUFF_CHANGE_REASON.DISPEL, abilityId: 0,
      });
    }
  }
  if (buffChanges.length && Array.isArray(events)) {
    events.push({ kind: 'buff-change', id: actionId, buffs: buffChanges });
  }
  return removed;
}

export function dispelBuffs(target, count = 1, { events = null, actionId = 0 } = {}) {
  if (!target?.buffs?.length) return 0;
  let removed = 0;
  for (let i = target.buffs.length - 1; i >= 0 && removed < count; i--) {
    const entry = target.buffs[i];
    if (entry.dispellable === false || entry.durationType === 'permanent') continue;
    target.buffs.splice(i, 1);
    removed++;
  }
  return removed;
}

export function applyControlOrDebuff(actor, target, {
  id, type, statusType = null, duration = 1, maxStacks = 1, stacks = 1,
  dispellable = true, preventAction = false, blockEnergyGain = false, blockTianjiGain = false,
  blockHeal = false, blindMissRate = 0, statType = undefined, statModifiers = undefined,
  magnitude = undefined, roundStartDamage = undefined, round = null, events = null, actionId = 0, abilityId = 0,
} = {}) {
  if (!target?.alive) return null;
  const effectiveType = statusType ?? type;
  const isControl = ['stun', 'freeze', 'silence', 'frightened', 'atonement-coffin', 'imprison', 'seal'].includes(effectiveType) || preventAction;
  if (isControl && actor && actor.team !== target.team && (target.proprietary?.controlImmunityCharges ?? 0) > 0) {
    target.proprietary.controlImmunityCharges -= 1;
    return null;
  }
  target.debuffs ??= [];
  const entry = upsertModifier(target.debuffs, {
    id: id ?? `status-${effectiveType}-${actor?.id ?? 0}`,
    type: effectiveType,
    statusType: effectiveType,
    dispellable,
    preventAction,
    blockEnergyGain,
    blockTianjiGain,
    blockHeal,
    blindMissRate,
    ...(statType !== undefined ? { statType, magnitude } : {}),
    ...(statModifiers !== undefined ? { statModifiers } : {}),
    ...(roundStartDamage !== undefined ? { roundStartDamage } : {}),
    durationType: duration > 0 ? 'timed' : 'permanent',
    duration,
    remainingRounds: duration,
    source: actor?.id ?? 0,
    sourceSkill: abilityId ? String(abilityId) : undefined,
  }, { maxStacks, stacksToAdd: stacks, round });

  const tid = provenBuffTid(effectiveType);
  if (tid && Array.isArray(events)) {
    events.push({
      kind: 'buff-change',
      id: actionId,
      buffs: [{
        aimId: target.id, tid, overlay: stacks,
        sign: BUFF_SIGN.ADD, casterId: actor?.id ?? 0,
        changeReason: BUFF_CHANGE_REASON.NONE, abilityId,
      }],
    });
  }
  return entry;
}

// Preserve repeated targets. ActionAfter.GetHitCount uses the shorter of the
// aim and hit lists for variable-length animations such as Dream's thorns.
export function reportTriggeredHits(state, actor, start, abilityId, actionType = 2) {
  if (!Number.isInteger(start) || !Number.isInteger(state?.nextActionId)) return;
  const events = state.events;
  const hits = events.slice(start).flatMap(event => event.kind === 'damage' ? event.harms : []);
  if (!hits.length) return;
  const id = state.nextActionId++;
  const aimList = [];
  const body = events.splice(start);
  for (const event of body) {
    if (event.id !== undefined) event.id = id;
  }
  for (const hit of hits) {
    if (hit.parentAimId !== undefined) continue;
    aimList.push(hit.aimId);
    delete hit.isStatusTick;
  }
  // The client accepts one 106 per action. Keep the extra hit's original
  // calculation time and play it only after the triggering action closes.
  const stream = state.actionOpen ? (state.actionContext.followUps ??= []) : events;
  stream.push(
    { kind: 'passive-action-start', id, srcId: actor.id, abilityId, actionType, aimList, assistIds: [] },
    ...body,
    { kind: 'passive-action-end', id }
  );
}

export function dealBonusDamage(actor, target, rawAmount, state, {
  actionId = 0,
  isTrueDamage = false,
  canCrit = false,
  ignoreDefense = 0,
  prompt = undefined,
  isConduction = false,
  isStatusTick = true,
  parentAimId,
  grantHitEnergy = false,
} = {}) {
  if (!target?.alive || !(rawAmount > 0)) return null;
  let dmg = rawAmount;
  if (!isTrueDamage) {
    dmg = mitigateDamageByDefense(dmg, actor, target, {
      ignoreDefense: Math.max(0, Math.min(1, ignoreDefense + effectiveIgnoreDefense(actor))),
    });
  }
  let critical = false;
  if (canCrit && !isTrueDamage) {
    const chance = effectiveCritChance(actor, target);
    if ((state?.random ? state.random() : 0.5) < chance) {
      critical = true;
      dmg *= effectiveCritMultiplier(actor, target);
    }
  }
  if (!isTrueDamage) {
    dmg *= Math.max(0.1, 1 - effectiveDamageReduction(target));
  }
  const finalDamage = Math.max(1, Math.floor(dmg));
  const oldShield = target.shield || 0;
  const events = state?.events;
  const applied = absorbDamage(target, finalDamage, { events, sourceId: actor?.id ?? 0, actionId });
  const absorbed = applied.absorbed + applied.superAbsorbed + applied.summonAbsorbed;
  const hpDamage = recordActionDamage(actor, target, applied.oldHp, target.hp, absorbed, state);
  if (grantHitEnergy && canGainEnergy(target)) {
    target.energy = Math.min(FIGHT_ENERGY_MAX, (target.energy || 0) + 80 * (1 + effectiveEnergyBonus(target)));
  }
  if (Array.isArray(events)) {
    const harm = {
      aimId: target.id,
      srcId: actor?.id ?? 0,
      value: applied.damage,
      hpDamage,
      absorbed,
      critical,
      oldHp: applied.oldHp,
      hp: target.hp,
      oldShield,
      shield: target.shield,
      ...(applied.oldSuperHp || applied.newSuperHp ? { oldCfHp: applied.oldSuperHp, cfHp: applied.newSuperHp } : {}),
      ...(prompt !== undefined ? { prompt } : (isTrueDamage ? { prompt: PROMPT.HARM_REAL } : {})),
      ...(isConduction ? { isConduction: true } : {}),
      ...(parentAimId === undefined ? {} : { parentAimId }),
      ...(isStatusTick ? { isStatusTick: true } : {}),
    };
    events.push({ kind: 'damage', id: actionId, harms: [harm] });
    if (applied.oldHp > 0 && target.hp === 0) {
      if (actor) actor.kills = (actor.kills || 0) + 1;
      events.push({ kind: 'death', id: actionId, srcId: actor?.id ?? 0, aimId: target.id, count: 1 });
    }
  }
  return { damage: applied.damage, hpDamage, absorbed, critical, oldHp: applied.oldHp, newHp: target.hp };
}

/**
 * Heal a unit with optional overflow-to-shield conversion and replay events.
 */
export function healUnit(actor, target, rawAmount, state, {
  actionId = 0,
  overflowToShield = false,
  applyHealBonuses = true,
  isAbilityAim = false,
} = {}) {
  if (!target?.alive || !(rawAmount > 0)) return { actualHeal: 0, overflow: 0 };
  if (!canReceiveHeal(target)) return { actualHeal: 0, overflow: 0 };
  const mult = applyHealBonuses
    ? (1 + effectiveHealBonus(actor, target)) * (1 + Math.max(-0.9, statTotal(target, 'heal-received')))
    : 1;
  const total = Math.max(1, Math.floor(rawAmount * Math.max(0, mult)));
  const oldHp = target.hp;
  const missing = Math.max(0, target.maxHp - oldHp);
  const actualHeal = Math.min(missing, total);
  const overflow = total - actualHeal;
  const events = state?.events;
  if (actualHeal > 0) {
    target.hp = oldHp + actualHeal;
    target.healsReceived = (target.healsReceived || 0) + actualHeal;
    if (Array.isArray(events)) {
      events.push({
        kind: 'heal', type: 'heal', id: actionId,
        srcId: actor?.id ?? target.id, aimId: target.id,
        actor: actor?.id ?? target.id, target: target.id,
        value: total, actualHeal, oldHp, hp: target.hp, newHp: target.hp,
        oldShield: target.shield || 0, shield: target.shield || 0,
        isAbilityAim,
      });
    }
  }
  if (overflowToShield && overflow > 0) {
    grantShield(target, overflow, state, { actionId, applyShieldBonus: false });
  }
  return { actualHeal, overflow };
}

export function grantShield(target, rawAmount, state, {
  actionId = 0,
  rounds = null,
  applyShieldBonus = true,
} = {}) {
  if (!target?.alive || !(rawAmount > 0)) return 0;
  const mult = applyShieldBonus ? (1 + effectiveShieldBonus(target)) : 1;
  const amount = Math.max(0, Math.floor(rawAmount * Math.max(0, mult)));
  if (!(amount > 0)) return 0;
  const expiresAfterRound = Number.isSafeInteger(rounds) && rounds > 0
    ? Number(state?.round ?? 1) + rounds - 1
    : null;
  addShield(target, amount, expiresAfterRound);
  if (Array.isArray(state?.events)) {
    state.events.push({ kind: 'shield', id: actionId, aimId: target.id, shield: target.shield });
  }
  return amount;
}

export function grantEnergy(target, amount, { respectBonus = false } = {}) {
  if (!target?.alive || !(amount > 0) || !canGainEnergy(target)) return 0;
  const old = Number(target.energy || 0);
  const delta = respectBonus ? amount * (1 + effectiveEnergyBonus(target)) : amount;
  target.energy = Math.min(FIGHT_ENERGY_MAX, old + Math.max(0, Math.floor(delta)));
  return target.energy - old;
}

export function reduceEnergy(target, amount) {
  if (!target?.alive || !(amount > 0) || target.proprietary?.immuneEnergyLoss) return 0;
  const old = Number(target.energy || 0);
  target.energy = Math.max(0, old - Math.floor(amount));
  return old - target.energy;
}

export function reviveUnit(actor, deadTarget, hpRatio, state, { actionId = 0, dispelAll = false } = {}) {
  if (!deadTarget || deadTarget.alive) return false;
  if (deadTarget.proprietary?.cannotRevive) return false;
  deadTarget.alive = true;
  deadTarget.hp = Math.max(1, Math.floor(deadTarget.maxHp * Math.max(0.01, Math.min(1, hpRatio))));
  clearShield(deadTarget);
  deadTarget.energy = 0;
  if (dispelAll) deadTarget.debuffs = [];
  if (Array.isArray(state?.events)) {
    state.events.push({ kind: 'revive', id: actionId, aimId: deadTarget.id, hp: deadTarget.hp });
  }
  return true;
}

/** Build a standard FightTable-sourced catalog skill entry. */
export function makeCatalogSkill({
  id, name, type, description, ability, abilityDes,
  effectType = 'damage', targetType = 'single', energyCost = 0,
  effects = [], triggers = [], status = 'Executable', category = 'description-inferred',
  notes = '',
}) {
  return {
    id: String(id),
    name,
    type,
    status,
    category,
    description,
    implementation: {
      source: 'FightTable.Ability + FightTable.AbilityDes',
      resolvedAbility: Boolean(ability),
      resolvedDescription: Boolean(abilityDes),
      ability: ability ?? null,
      abilityDes: abilityDes ?? null,
      catalogTypeMatch: true,
      effectType,
      targetType,
      energyCost,
      effects,
      triggers,
      ...(notes ? { notes } : {}),
    },
  };
}
