/**
 * Combat ability implementations for all 29 UR assist fetter pairs (87 tiers)
 * defined in FetterTable.FetterEffectDragon.
 *
 * Every numeric value and trigger condition is transcribed directly from the
 * shipped Chinese descriptions in sub-first-language.bin linked through
 * FetterEffectDragon.ability / des.
 *
 * Isolation note (BUG-MEMORY S12b):
 * - 4040401 (千千结) pairs 17/18 (baseIds 404040100 / 404040120) reuse 汐夜's
 *   misattributed Chinese descriptions in the shipped client tables. Static
 *   table `attr` still applies through lineup-fetter.mjs, while the combat
 *   ability hooks stay explicitly isolated so 汐夜's 【月光】 mechanics are not
 *   fabricated onto 4040401.
 */

import { STAT_TYPES, STATUS_TYPES } from './effect-types.mjs';
import {
  canGainEnergy,
  effectiveAttack,
  effectiveHealBonus,
  effectiveMaxHp,
  statTotal,
} from './effect-executor.mjs';
import {
  PROPRIETARY_EVENT_KINDS,
  PROPRIETARY_HOOKS,
  absorbDamage,
  addLayer,
  addShield,
  gainTianji,
  layerValue,
  proprietaryOf,
  registerHook,
} from './proprietary-state.mjs';
import { PROMPT } from './report-codes.mjs';

const PROFESSION = Object.freeze({
  ATTACK: 1,   // 攻击
  ASSAULT: 2,  // 冲锋
  SUPPORT: 3,  // 辅助
  DEFENSE: 4,  // 防御
});

const CAMP = Object.freeze({
  NIGHT: 1,    // 极夜
  ANCIENT: 2,  // 古域
  ELEMENT: 3,  // 元素
  SACRED: 4,   // 圣堂
  CHAOS: 9,    // 混沌 / 超凡
});

const CONTROL_STATUS_TYPES = new Set([
  STATUS_TYPES.STUN,
  STATUS_TYPES.FREEZE,
  STATUS_TYPES.SILENCE,
  STATUS_TYPES.FRIGHTENED,
]);

const ROSE_TYPES = Object.freeze(['red', 'white', 'black']);

// Isolated per BUG-MEMORY S12b: 4040401's FetterEffectDragon rows copy 汐夜's text.
// Fetter.dragon maps [partnerTid, baseId] where baseId === partnerTid * 100.
export const ISOLATED_ASSIST_FETTER_BASES = new Set([402030100, 102030100]);

function tierIndex(tier) {
  return tier >= 10 ? 2 : tier >= 5 ? 1 : 0;
}

function isApexOrChaotic(unit) {
  return Number(unit?.baseQuality ?? unit?.quality ?? 0) >= 60 || Number(unit?.camp) === CAMP.CHAOS;
}

function isChaotic(unit) {
  return Number(unit?.camp) === CAMP.CHAOS;
}

function teamAllies(owner, state) {
  return (state?.allUnits ?? []).filter(unit => unit.team === owner.team);
}

function livingAllies(owner, state) {
  return teamAllies(owner, state).filter(unit => unit.alive);
}

function livingEnemies(owner, state) {
  return (state?.allUnits ?? []).filter(unit => unit.alive && unit.team !== owner.team);
}

function countCampOrApex(owner, state, camp) {
  return teamAllies(owner, state).filter(unit => Number(unit.camp) === camp || isApexOrChaotic(unit)).length;
}

function addPassiveModifier(unit, modifier) {
  (unit.passiveModifiers ??= []).push({
    stacks: 1,
    stacksAdditive: true,
    ...modifier,
  });
}

function emitEvent(events, payload) {
  if (Array.isArray(events)) events.push(payload);
}

function grantEnergy(events, target, amount, sourceId, actionId = 0, reason = 'assist-fetter') {
  if (!target?.alive || !(amount > 0) || !canGainEnergy(target)) return 0;
  const oldEnergy = Math.max(0, Number(target.energy) || 0);
  const newEnergy = Math.min(1000, oldEnergy + Math.floor(amount));
  const delta = newEnergy - oldEnergy;
  target.energy = newEnergy;
  if (delta > 0) {
    emitEvent(events, {
      kind: 'effect', id: actionId, type: 'energy', actor: sourceId, target: target.id,
      energyType: 'gain', magnitude: delta, oldEnergy, newEnergy, reason,
    });
  }
  return delta;
}

function healUnit(events, healer, target, rawAmount, actionId = 0, { overflowToShield = false, reason = 'assist-fetter' } = {}) {
  if (!target?.alive || !(rawAmount > 0)) return { actualHeal: 0, overflowShield: 0 };
  const receivedBonus = 1 + Math.max(-0.9, statTotal(target, STAT_TYPES.HEAL_RECEIVED));
  const healerBonus = healer ? (1 + effectiveHealBonus(healer, target)) : 1;
  const amount = Math.floor(rawAmount * healerBonus * receivedBonus);
  if (!(amount > 0)) return { actualHeal: 0, overflowShield: 0 };
  const oldHp = Math.max(0, Number(target.hp) || 0);
  const maxHp = Math.max(1, Number(target.maxHp) || 1);
  const newHp = Math.min(maxHp, oldHp + amount);
  const actualHeal = newHp - oldHp;
  const overflow = Math.max(0, amount - actualHeal);
  target.hp = newHp;
  target.healsReceived = (Number(target.healsReceived) || 0) + actualHeal;
  if (actualHeal > 0) {
    emitEvent(events, {
      kind: 'effect', id: actionId, type: 'heal', actor: healer?.id ?? target.id, target: target.id,
      value: actualHeal, actualHeal, oldHp, newHp, overheal: false, reason,
    });
  }
  let overflowShield = 0;
  if (overflowToShield && overflow > 0 && (Number(target.shield) || 0) <= maxHp) {
    overflowShield = overflow;
    addShield(target, overflowShield);
    emitEvent(events, {
      kind: 'shield', id: actionId, aimId: target.id, shield: target.shield, reason: 'assist-overflow-shield',
    });
  }
  return { actualHeal, overflowShield };
}

function dealAssistDamage(events, source, target, amount, actionId = 0, { prompt = PROMPT.HARM_REAL, reason = 'assist-fetter' } = {}) {
  if (!target?.alive || !(amount > 0)) return 0;
  const damage = Math.max(1, Math.floor(amount));
  const oldShield = Math.max(0, Number(target.shield) || 0);
  const applied = absorbDamage(target, damage, { sourceId: source.id, events });
  const oldHp = applied.oldHp;
  const newHp = target.hp;
  source.damageDealt = (source.damageDealt || 0) + Math.max(0, oldHp - newHp);
  target.damageTaken = (target.damageTaken || 0) + Math.max(0, oldHp - newHp);
  emitEvent(events, {
    kind: 'damage',
    id: actionId,
    harms: [{
      aimId: target.id,
      srcId: source.id,
      value: damage,
      critical: false,
      oldHp,
      hp: newHp,
      oldShield,
      shield: target.shield,
      prompt,
      isStatusTick: true,
    }],
    reason,
  });
  if (newHp === 0 && oldHp > 0) {
    source.kills = (source.kills || 0) + 1;
    emitEvent(events, { kind: 'death', id: actionId, srcId: source.id, aimId: target.id, count: 1 });
  }
  return damage;
}

function applyTimedDebuffStat(target, { statType, magnitude, rounds, source, sourceSkill, state }) {
  (target.debuffs ??= []).push({
    statType,
    magnitude,
    stacks: 1,
    stacksAdditive: true,
    source,
    sourceSkill,
    durationType: 'timed',
    duration: rounds,
    remainingRounds: rounds,
    appliedRound: Number(state?.round) || null,
  });
}

function applyStackingTimedBuff(target, { statType, magnitude, rounds, maxStacks, source, sourceSkill, state }) {
  const buffs = target.buffs ?? (target.buffs = []);
  const existing = buffs.find(item => item.statType === statType && item.sourceSkill === sourceSkill && item.source === source);
  if (existing) {
    existing.stacks = Math.min(maxStacks, (Number(existing.stacks) || 1) + 1);
    existing.remainingRounds = Math.max(Number(existing.remainingRounds) || 0, rounds);
    existing.appliedRound = Number(state?.round) || null;
  } else {
    buffs.push({
      statType,
      magnitude,
      stacks: 1,
      maxStacks,
      stacksAdditive: true,
      source,
      sourceSkill,
      durationType: 'timed',
      duration: rounds,
      remainingRounds: rounds,
      appliedRound: Number(state?.round) || null,
    });
  }
}

function topAttackAllies(owner, state, count) {
  return [...livingAllies(owner, state)]
    .sort((a, b) => effectiveAttack(b) - effectiveAttack(a) || a.loc - b.loc || a.id - b.id)
    .slice(0, count);
}

function highestAttackEnemy(owner, state) {
  return [...livingEnemies(owner, state)]
    .sort((a, b) => effectiveAttack(b) - effectiveAttack(a) || a.loc - b.loc || a.id - b.id)[0] ?? null;
}

function chaoticTeamAmp(ally, tier) {
  if (!isApexOrChaotic(ally)) return 1;
  return tier >= 10 ? 1.5 : tier >= 5 ? 1.3 : 1;
}

function applyChaoticTeamAura(owner, state, tier, baseValues, sourceSkill) {
  for (const ally of teamAllies(owner, state)) {
    const amp = chaoticTeamAmp(ally, tier);
    for (const { statType, actionType = null, values } of baseValues) {
      const magnitude = values[tierIndex(tier)] * amp;
      addPassiveModifier(ally, { statType, actionType, magnitude, source: owner.id, sourceSkill });
    }
  }
}

function registerRoundStartTianji(owner, { oddOnly = false, evenOnly = false, amount = 1, reason = 'assist-fetter-tianji' } = {}) {
  registerHook(owner, PROPRIETARY_HOOKS.ROUND_START, (unit, payload, state) => {
    if (!unit.alive) return false;
    const round = Number(payload?.round ?? state?.round ?? 0);
    if (oddOnly && round % 2 !== 1) return false;
    if (evenOnly && round % 2 !== 0) return false;
    gainTianji(unit, amount, { events: state?.events, reason });
    return null;
  }, {});
}

// ============================================================================
// Pair Handlers (keyed by FetterEffectDragon baseId = Math.floor(tid / 100) * 100 or exact baseId)
// ============================================================================

const PAIR_HANDLERS = new Map([
  // [1] 1040101(弥撒) <- 1020101(深海歌姬) 【魔域挚友】
  [102010100, ({ unit, tier, abilityId, state }) => {
    const idx = tierIndex(tier);
    const ratio = [0.10, 0.15, 0.20][idx];
    const sourceSkill = `assist:${abilityId}`;
    registerRoundStartTianji(unit, { oddOnly: true });
    for (const ally of teamAllies(unit, state)) {
      addPassiveModifier(ally, {
        statType: STAT_TYPES.DAMAGE_REDUCTION, actionType: 'attack', magnitude: ratio,
        source: unit.id, sourceSkill,
      });
      addPassiveModifier(ally, {
        statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: ratio,
        source: unit.id, sourceSkill: `${sourceSkill}:guard`,
        statCondition: src => (src?.proprietary?.assistGuard?.round === state.round ? 1 : 0),
      });
    }
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      const round = Number(payload?.round ?? hookState.round);
      for (const ally of teamAllies(owner, hookState)) proprietaryOf(ally).assistGuard = null;
      for (const ally of topAttackAllies(owner, hookState, 2)) {
        proprietaryOf(ally).assistGuard = { round, ratio, ownerId: owner.id };
      }
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      const target = payload?.target;
      if (!target || target.team !== owner.team) return false;
      const guard = target.proprietary?.assistGuard;
      if (!guard || guard.round !== hookState.round || guard.ownerId !== owner.id) return false;
      target.proprietary.assistGuard = null;
      if (target.alive) {
        healUnit(hookState.events, owner, target, effectiveMaxHp(target) * guard.ratio, payload.actionId ?? 0, {
          reason: 'assist-guard-heal',
        });
      }
      return null;
    }, {});
  }],

  // [2] 1040101(弥撒) <- 2020201(武姬月) 【精准审判】
  [202020100, ({ unit, tier, abilityId, state }) => {
    const idx = tierIndex(tier);
    const energyResist = [0.10, 0.15, 0.20][idx];
    const hpRatio = [0.01, 0.02, 0.03][idx];
    const atkCapRatio = [0.06, 0.12, 0.18][idx];
    const sourceSkill = `assist:${abilityId}`;
    registerRoundStartTianji(unit, { evenOnly: true });
    for (const ally of teamAllies(unit, state)) {
      addPassiveModifier(ally, {
        statType: STAT_TYPES.ENERGY_LOSS_RESIST, magnitude: energyResist,
        source: unit.id, sourceSkill,
      });
    }
    for (const ally of topAttackAllies(unit, state, 2)) {
      proprietaryOf(ally).assistDemonized = { hpRatio, atkCapRatio, ownerId: unit.id };
    }
    const healedActions = new Set();
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
      const actor = payload?.actor;
      const target = payload?.target;
      if (!actor?.alive || actor.team !== owner.team || payload?.actionType !== 'attack') return false;
      const demon = actor.proprietary?.assistDemonized;
      if (!demon || demon.ownerId !== owner.id) return false;
      const actionId = payload.actionId ?? hookState.currentActionId ?? 0;
      if (target?.alive) {
        const raw = effectiveMaxHp(actor) * demon.hpRatio;
        const cap = effectiveAttack(actor) * demon.atkCapRatio;
        dealAssistDamage(hookState.events, actor, target, Math.min(raw, cap), actionId, { reason: 'assist-demonized' });
      }
      const key = `${actionId}:${actor.id}`;
      if (!healedActions.has(key)) {
        healedActions.add(key);
        healUnit(hookState.events, actor, actor, effectiveMaxHp(actor) * demon.hpRatio, actionId, { reason: 'assist-demonized-heal' });
      }
      return null;
    }, {});
  }],

  // [3] 1040201(爱蜜莉) <- 1030201(银爵艾伦) 【棋逢对手】
  [103020100, ({ unit, tier, state }) => {
    const count = countCampOrApex(unit, state, CAMP.NIGHT);
    if (count < 4) return;
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      gainTianji(owner, 1, { events: hookState.events, reason: 'assist-emily-allen' });
      grantEnergy(hookState.events, owner, 300, owner.id, 0, 'assist-emily-allen');
      for (const ally of livingAllies(owner, hookState)) {
        if (ally.id !== owner.id && Number(ally.camp) === CAMP.NIGHT) {
          grantEnergy(hookState.events, ally, 225, owner.id, 0, 'assist-emily-allen');
        }
      }
      return null;
    }, {});
    if (tier >= 5 && count >= 5) {
      registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
        if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
        const targets = typeof payload.resolveTargets === 'function' ? payload.resolveTargets() : livingEnemies(owner, hookState);
        for (const target of targets) {
          if (!target?.alive || target.team === owner.team) continue;
          const prop = proprietaryOf(target);
          const roses = prop.roseTypes ?? (prop.roseTypes = new Set());
          if (roses.size === 0) {
            const roll = typeof hookState.random === 'function' ? hookState.random() : 0.5;
            if (roll < 0.35) {
              for (const rose of ROSE_TYPES) roses.add(rose);
            } else {
              const start = Math.floor((typeof hookState.random === 'function' ? hookState.random() : 0) * 3) % 3;
              roses.add(ROSE_TYPES[start]);
              roses.add(ROSE_TYPES[(start + 1) % 3]);
            }
          } else if (roses.size === 1) {
            for (const rose of ROSE_TYPES) roses.add(rose);
          }
          addLayer(target, '玫瑰', roses.size - layerValue(target, '玫瑰'), { max: 3 });
        }
        return null;
      }, {});
    }
    if (tier >= 10 && count >= 6) {
      registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
        if (!owner.alive) return false;
        const actor = payload?.actor;
        const target = payload?.target;
        if (!actor || actor.team !== owner.team || Number(actor.camp) !== CAMP.NIGHT) return false;
        if (payload?.actionType !== 'ultimate' || !target?.alive || target.team === owner.team) return false;
        const roseCount = target.proprietary?.roseTypes?.size ?? layerValue(target, '玫瑰');
        if (roseCount < 3) return false;
        addLayer(target, '凋零', 1);
        emitEvent(hookState.events, {
          kind: PROPRIETARY_EVENT_KINDS.LAYER, aimId: target.id, name: '凋零',
          value: layerValue(target, '凋零'), delta: 1, reason: 'assist-emily-wither',
        });
        return null;
      }, { maxPerRound: 2 });
    }
  }],

  // [4] 1040201(爱蜜莉) <- 1030301(观星者) 【深空之花】
  [103030100, ({ unit, tier, abilityId, state }) => {
    const count = countCampOrApex(unit, state, CAMP.NIGHT);
    if (count < 4) return;
    const sourceSkill = `assist:${abilityId}`;
    let enemyUltCount = 0;
    let actionEventStart = 0;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_START, (owner, payload, hookState) => {
      if (payload?.actor?.id === owner.id && payload?.actionType === 'tianji') {
        actionEventStart = hookState.events?.length ?? 0;
      }
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      if (payload?.actor?.team !== owner.team && payload?.actionType === 'ultimate') {
        enemyUltCount += 1;
        if (enemyUltCount % 3 === 0) {
          gainTianji(owner, 1, { events: hookState.events, reason: 'assist-emily-stargazer' });
          return null;
        }
      }
      return false;
    }, { maxPerRound: 2 });
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'tianji') return false;
      const slice = (hookState.events ?? []).slice(actionEventStart);
      const totalHeal = slice
        .filter(ev => (ev.kind === 'heal' || (ev.kind === 'effect' && ev.type === 'heal')) && ev.actor === owner.id)
        .reduce((sum, ev) => sum + Math.max(0, Number(ev.actualHeal ?? ev.value) || 0), 0);
      const shieldAmount = Math.floor(totalHeal * 0.20);
      if (shieldAmount > 0) {
        const expiresAfter = (Number(hookState.round) || 1) + 3;
        for (const ally of livingAllies(owner, hookState)) {
          addShield(ally, shieldAmount, expiresAfter);
          emitEvent(hookState.events, {
            kind: 'shield', id: payload.actionId ?? 0, aimId: ally.id, shield: ally.shield, reason: 'assist-emily-shield',
          });
        }
      }
      if (tier >= 10 && count >= 6) {
        proprietaryOf(owner).starFlowerAmpUntil = (Number(hookState.round) || 1) + 3;
      }
      return null;
    }, {});
    if (tier >= 5 && count >= 5) {
      for (const ally of teamAllies(unit, state)) {
        const bonus = Number(ally.camp) === CAMP.NIGHT ? 0.30 : 0.20;
        addPassiveModifier(ally, { statType: STAT_TYPES.SHIELD_BONUS, magnitude: bonus, source: unit.id, sourceSkill });
        addPassiveModifier(ally, { statType: STAT_TYPES.HEAL_BONUS, magnitude: bonus, source: unit.id, sourceSkill });
        addPassiveModifier(ally, { statType: STAT_TYPES.HEAL_RECEIVED, magnitude: bonus, source: unit.id, sourceSkill });
      }
    }
    if (tier >= 10 && count >= 6) {
      const shieldFactor = src => {
        if (!(Number(src?.shield) > 0)) return 0;
        const ampUntil = Number(unit.proprietary?.starFlowerAmpUntil ?? 0);
        return ampUntil >= (Number(state.round) || 1) ? 1.5 : 1;
      };
      for (const ally of teamAllies(unit, state)) {
        addPassiveModifier(ally, { statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: 0.25, statCondition: shieldFactor, source: unit.id, sourceSkill });
        addPassiveModifier(ally, { statType: STAT_TYPES.DAMAGE_REDUCTION, actionType: 'ultimate', magnitude: 0.20, statCondition: shieldFactor, source: unit.id, sourceSkill });
        addPassiveModifier(ally, { statType: STAT_TYPES.CRIT_RESIST, magnitude: 0.20, statCondition: shieldFactor, source: unit.id, sourceSkill });
        addPassiveModifier(ally, { statType: STAT_TYPES.CRIT_DAMAGE_REDUCTION, magnitude: 0.20, statCondition: shieldFactor, source: unit.id, sourceSkill });
      }
    }
  }],

  // [5] 2040101(赤霄) <- 2030101(玉灵墨) 【翻云覆浪】
  [203010100, ({ unit, tier, abilityId, state, events }) => {
    const count = countCampOrApex(unit, state, CAMP.ANCIENT);
    if (count < 4) return;
    const sourceSkill = `assist:${abilityId}`;
    gainTianji(unit, 1, { events, reason: 'assist-chixiao-opening' });
    let teammateUlts = 0;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      if (payload?.actor?.team === owner.team && payload?.actor?.id !== owner.id && payload?.actionType === 'ultimate') {
        teammateUlts += 1;
        if (teammateUlts % 5 === 0) {
          gainTianji(owner, 1, { events: hookState.events, reason: 'assist-chixiao-teammate-ult' });
          return null;
        }
      }
      return false;
    }, { oncePerRound: true });
    if (tier >= 5 && count >= 5) {
      let firstTianjiDone = false;
      addPassiveModifier(unit, {
        statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'tianji', magnitude: 0.30,
        statCondition: () => (firstTianjiDone ? 0 : 1), source: unit.id, sourceSkill,
      });
      addPassiveModifier(unit, {
        statType: STAT_TYPES.IGNORE_DEFENSE, actionType: 'tianji', magnitude: 0.20,
        statCondition: (src, target) => (target && target.hp > target.maxHp * 0.5 ? 1 : 0),
        source: unit.id, sourceSkill,
      });
      if (tier >= 10 && count >= 6) {
        registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
          const target = payload?.target;
          if (!target || target.team === owner.team) return false;
          const hasShiyan = layerValue(target, '噬炎') > 0
            || (target.debuffs ?? []).some(debuff => debuff.type === STATUS_TYPES.BURN);
          if (!hasShiyan) return false;
          const prop = proprietaryOf(target);
          prop.shiyanDamageTaken = (prop.shiyanDamageTaken || 0) + Math.max(0, Number(payload.harm?.value) || 0);
          return false;
        }, {});
      }
      registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
        if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'tianji') return false;
        firstTianjiDone = true;
        const actionId = payload.actionId ?? hookState.currentActionId ?? 0;
        for (const id of hookState.actionContext?.targetIds ?? []) {
          const target = hookState.allUnits.find(candidate => candidate.id === id);
          if (!target?.alive || target.team === owner.team) continue;
          applyTimedDebuffStat(target, {
            statType: STAT_TYPES.IGNORE_DEFENSE_RESIST, magnitude: -0.20, rounds: 1,
            source: owner.id, sourceSkill, state: hookState,
          });
          if (tier >= 10 && count >= 6) {
            const acc = Number(target.proprietary?.shiyanDamageTaken ?? 0);
            if (acc > 0) {
              const bonus = Math.min(acc * 0.40, effectiveAttack(owner) * 2.40);
              dealAssistDamage(hookState.events, owner, target, bonus, actionId, { reason: 'assist-chixiao-shiyan' });
              target.proprietary.shiyanDamageTaken = 0;
            }
          }
        }
        if (tier >= 10 && count >= 6) {
          grantEnergy(hookState.events, owner, 1000, owner.id, actionId, 'assist-chixiao-tianji-refund');
          gainTianji(owner, 1, { events: hookState.events, reason: 'assist-chixiao-tianji-refund' });
        }
        return null;
      }, {});
    }
  }],

  // [6] 2040101(赤霄) <- 2030501(魅影莱娅) 【疾火威龙】
  [203050100, ({ unit, tier, abilityId, state }) => {
    const count = countCampOrApex(unit, state, CAMP.ANCIENT);
    if (count < 4) return;
    const sourceSkill = `assist:${abilityId}`;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      for (const enemy of livingEnemies(owner, hookState)) {
        proprietaryOf(enemy).chiyan = { remainingHits: 5, hitsTaken: 0, ownerId: owner.id };
      }
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
      const actor = payload?.actor;
      const target = payload?.target;
      if (!actor || actor.team !== owner.team || payload?.actionType !== 'ultimate') return false;
      if (!target?.alive || target.team === owner.team) return false;
      const chiyan = target.proprietary?.chiyan;
      if (!chiyan || chiyan.ownerId !== owner.id || chiyan.remainingHits <= 0) return false;
      const escalate = tier >= 10 && count >= 6 ? Math.min(2.0, chiyan.hitsTaken * 0.5) : 0;
      const ratio = 0.20 * (1 + escalate);
      const cap = effectiveAttack(owner) * (tier >= 10 && count >= 6 ? 3.0 : 1.0);
      const extra = Math.min(Math.max(0, Number(payload.harm?.value) || 0) * ratio, cap);
      chiyan.hitsTaken += 1;
      chiyan.remainingHits -= 1;
      if (chiyan.remainingHits <= 0) target.proprietary.chiyan = null;
      if (extra > 0) {
        dealAssistDamage(hookState.events, owner, target, extra, payload.actionId ?? 0, { reason: 'assist-chiyan' });
      }
      return null;
    }, {});
    if (tier >= 5 && count >= 5) {
      for (const ally of teamAllies(unit, state)) {
        const mult = Number(ally.camp) === CAMP.ANCIENT ? 2 : 1;
        const hasChiyan = (src, target) => (target?.proprietary?.chiyan?.remainingHits > 0 ? 1 : 0);
        addPassiveModifier(ally, {
          statType: STAT_TYPES.IGNORE_DEFENSE, actionType: 'ultimate', magnitude: 0.10 * mult,
          statCondition: hasChiyan, source: unit.id, sourceSkill,
        });
        addPassiveModifier(ally, {
          statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'ultimate', magnitude: 0.20 * mult,
          statCondition: hasChiyan, source: unit.id, sourceSkill,
        });
      }
    }
  }],

  // [7] 3040101(伊娃) <- 3020201(啵啵水母) 【水晶泡泡】
  [302020100, ({ unit, tier, abilityId, state, events }) => {
    const idx = tierIndex(tier);
    const sourceSkill = `assist:${abilityId}`;
    gainTianji(unit, 3, { events, reason: 'assist-eva-bubble' });
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'attack') return false;
      grantEnergy(hookState.events, owner, 200, owner.id, payload.actionId ?? 0, 'assist-eva-normal-energy');
      return null;
    }, {});
    const elementCount = teamAllies(unit, state).filter(ally => Number(ally.camp) === CAMP.ELEMENT).length;
    if (elementCount >= 2) {
      addPassiveModifier(unit, { statType: STAT_TYPES.DAMAGE_BONUS, magnitude: [0.30, 0.50, 0.70][idx], source: unit.id, sourceSkill });
      addPassiveModifier(unit, { statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: [0.20, 0.30, 0.40][idx], source: unit.id, sourceSkill });
      addPassiveModifier(unit, { statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'tianji', magnitude: [0.15, 0.25, 0.35][idx], source: unit.id, sourceSkill });
    }
  }],

  // [8] 3040101(伊娃) <- 1020401(通灵女巫) 【双驱神使】
  [102040100, ({ unit, tier, abilityId, state }) => {
    const idx = tierIndex(tier);
    const sourceSkill = `assist:${abilityId}`;
    registerRoundStartTianji(unit, { evenOnly: true });
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'tianji') return false;
      const after = addLayer(owner, '共熠', 1);
      emitEvent(hookState.events, {
        kind: PROPRIETARY_EVENT_KINDS.LAYER, aimId: owner.id, name: '共熠',
        value: after, delta: 1, reason: 'assist-eva-gongyi',
      });
      return null;
    }, {});
    const nonElementCount = teamAllies(unit, state).filter(ally => Number(ally.camp) !== CAMP.ELEMENT).length;
    if (nonElementCount >= 3) {
      for (const ally of teamAllies(unit, state)) {
        addPassiveModifier(ally, { statType: STAT_TYPES.CRIT_RATE, magnitude: [0.10, 0.15, 0.20][idx], source: unit.id, sourceSkill });
        addPassiveModifier(ally, { statType: STAT_TYPES.CRIT_DAMAGE, magnitude: [0.20, 0.30, 0.40][idx], source: unit.id, sourceSkill });
        addPassiveModifier(ally, { statType: STAT_TYPES.IGNORE_DEFENSE_RESIST, magnitude: [0.05, 0.10, 0.15][idx], source: unit.id, sourceSkill });
      }
    }
  }],

  // [9] 3040201(阿涅斯) <- 3030301(厉火之咒) 【棋逢对手】
  [303030100, ({ unit, tier, state }) => {
    const count = countCampOrApex(unit, state, CAMP.ELEMENT);
    if (count < 4) return;
    let penaltyCount = 0;
    let controlledPending = false;
    proprietaryOf(unit).firePenaltyConfig = {
      chance: 0.70,
      shieldStealRatio: 0.10,
      energySteal: 50,
      transferRatio: tier >= 10 && count >= 6 ? 0.80 : 0.50,
      splashColumn: tier >= 10 && count >= 6,
    };
    const triggerFirePenalty = (owner, attacker, hookState, actionId) => {
      if (!attacker?.alive || attacker.team === owner.team) return;
      const stealShield = Math.floor((Number(attacker.shield) || 0) * 0.10);
      if (stealShield > 0) {
        attacker.shield = Math.max(0, attacker.shield - stealShield);
        addShield(owner, stealShield);
        emitEvent(hookState.events, { kind: 'shield', id: actionId, aimId: attacker.id, shield: attacker.shield });
        emitEvent(hookState.events, { kind: 'shield', id: actionId, aimId: owner.id, shield: owner.shield });
      }
      const stolenEnergy = Math.min(Number(attacker.energy) || 0, 50);
      if (stolenEnergy > 0) {
        attacker.energy -= stolenEnergy;
        grantEnergy(hookState.events, owner, stolenEnergy, owner.id, actionId, 'assist-agnes-fire-penalty');
      }
      penaltyCount += 1;
      if (penaltyCount % 2 === 0) {
        gainTianji(owner, 1, { events: hookState.events, reason: 'assist-agnes-fire-penalty' });
      }
    };
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      if (!owner.alive || payload?.target?.id !== owner.id) return false;
      const attacker = payload?.actor;
      if (!attacker?.alive || attacker.team === owner.team) return false;
      const roll = typeof hookState.random === 'function' ? hookState.random() : 0.5;
      if (roll < 0.70) {
        triggerFirePenalty(owner, attacker, hookState, payload.actionId ?? 0);
      }
      if (tier >= 5 && count >= 5 && controlledPending) {
        controlledPending = false;
        triggerFirePenalty(owner, attacker, hookState, payload.actionId ?? 0);
      }
      return null;
    }, { maxPerRound: tier >= 5 && count >= 5 ? 6 : 3 });
    if (tier >= 5 && count >= 5) {
      registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload) => {
        if (payload?.target?.id === owner.id && CONTROL_STATUS_TYPES.has(payload?.statusType)) {
          controlledPending = true;
          return null;
        }
        return false;
      }, {});
      registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
        if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'tianji') return false;
        for (const enemy of livingEnemies(owner, hookState)) {
          const stacks = layerValue(enemy, '腾焰') || ((enemy.debuffs ?? []).some(d => d.type === STATUS_TYPES.BURN) ? 1 : 0);
          if (stacks > 0) {
            dealAssistDamage(hookState.events, owner, enemy, effectiveAttack(owner) * 0.25 * stacks, payload.actionId ?? 0, {
              prompt: PROMPT.HARM_FIRE, reason: 'assist-agnes-detonate-tengyan',
            });
          }
        }
        return null;
      }, {});
    }
  }],

  // [10] 3040201(阿涅斯) <- 3030401(剪刀新娘) 【深空之花】
  [303040100, ({ unit, tier, abilityId, state }) => {
    const count = countCampOrApex(unit, state, CAMP.ELEMENT);
    if (count < 4) return;
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      gainTianji(owner, 1, { events: hookState.events, reason: 'assist-agnes-scissor' });
      const inFireCurse = layerValue(owner, '火咒') > 0 || Boolean(owner.proprietary?.fireCurseLinks?.length);
      grantEnergy(hookState.events, owner, inFireCurse ? 400 : 200, owner.id, 0, 'assist-agnes-scissor');
      return null;
    }, {});
    if (tier >= 5 && count >= 5) {
      proprietaryOf(unit).skipFenhunDetonate = true;
      registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
        if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'tianji') return false;
        for (const id of hookState.actionContext?.targetIds ?? []) {
          const enemy = hookState.allUnits.find(candidate => candidate.id === id);
          if (!enemy?.alive || enemy.team === owner.team) continue;
          const dispellableIdx = (enemy.buffs ?? []).findIndex(b => b.dispellable !== false);
          if (dispellableIdx < 0) continue;
          const roll = typeof hookState.random === 'function' ? hookState.random() : 0.5;
          if (roll < 0.50) {
            enemy.buffs.splice(dispellableIdx, 1);
            (enemy.debuffs ??= []).push({
              id: `assist_burn_${owner.id}_${hookState.round}_${enemy.id}`,
              type: STATUS_TYPES.BURN,
              source: owner.id,
              sourceSkill: `assist:${abilityId}`,
              stacks: 1,
              durationType: 'timed',
              duration: 2,
              remainingRounds: 2,
              appliedRound: hookState.round,
              roundStartDamage: { attackRatio: 0.20 },
              dispellable: true,
            });
          }
        }
        return null;
      }, {});
    }
    if (tier >= 10 && count >= 6) {
      registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
        if (!owner.alive) return false;
        const backRow = livingAllies(owner, hookState).filter(ally => ally.loc >= 4 && ally.loc <= 6);
        const enemies = livingEnemies(owner, hookState);
        if (!backRow.length || !enemies.length) return false;
        const chosen = backRow.slice(0, 2);
        for (const ally of chosen) {
          const col = ((ally.loc - 1) % 3) + 1;
          const opposite = enemies.find(e => ((e.loc - 1) % 3) + 1 === col) ?? enemies[0];
          if (opposite) {
            proprietaryOf(ally).assistFireCurse = { targetId: opposite.id, remainingUlts: 4, ownerId: owner.id };
          }
        }
        return null;
      }, {});
      registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
        const target = payload?.target;
        const curse = target?.proprietary?.assistFireCurse;
        if (!curse || curse.ownerId !== owner.id) return false;
        if (!target.alive) {
          target.proprietary.assistFireCurse = null;
          return false;
        }
        const linkedEnemy = hookState.allUnits.find(e => e.id === curse.targetId && e.alive);
        const raw = Number(payload.harm?.value) || 0;
        if (linkedEnemy && raw > 0) {
          dealAssistDamage(hookState.events, target, linkedEnemy, raw * 0.25, payload.actionId ?? 0, {
            prompt: PROMPT.HARM_FIRE, reason: 'assist-fire-curse-transfer',
          });
        }
        if (payload?.actionType === 'ultimate') {
          curse.remainingUlts -= 1;
          if (curse.remainingUlts <= 0) target.proprietary.assistFireCurse = null;
        }
        return null;
      }, {});
    }
  }],

  // [11] 4040101(耀影魔君) <- 3020301(闪耀甜心) 【弥撒圣歌】
  [302030100, ({ unit, tier, abilityId, events }) => {
    const idx = tierIndex(tier);
    const critTaken = [0.10, 0.15, 0.20][idx];
    const critDmgTaken = [0.30, 0.40, 0.50][idx];
    const sourceSkill = `assist:${abilityId}`;
    gainTianji(unit, 3, { events, reason: 'assist-iblis-opening' });
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      const target = highestAttackEnemy(owner, hookState);
      if (!target) return false;
      applyTimedDebuffStat(target, {
        statType: STAT_TYPES.CRIT_RESIST, magnitude: -critTaken, rounds: 1,
        source: owner.id, sourceSkill: `${sourceSkill}:stigma-crit`, state: hookState,
      });
      applyTimedDebuffStat(target, {
        statType: STAT_TYPES.CRIT_DAMAGE_REDUCTION, magnitude: -critDmgTaken, rounds: 1,
        source: owner.id, sourceSkill: `${sourceSkill}:stigma-cdmg`, state: hookState,
      });
      return null;
    }, {});
  }],

  // [12] 4040101(耀影魔君) <- 4020401(铁拳莫林) 【教义铁律】
  [402040100, ({ unit, tier, abilityId }) => {
    const bonus = [0.15, 0.20, 0.25][tierIndex(tier)];
    const sourceSkill = `assist:${abilityId}`;
    let nextUltReady = false;
    let nextTianjiReady = false;
    registerRoundStartTianji(unit, { evenOnly: true });
    addPassiveModifier(unit, {
      statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'ultimate', magnitude: bonus,
      statCondition: () => (nextUltReady ? 1 : 0), source: unit.id, sourceSkill: `${sourceSkill}:ult`,
    });
    addPassiveModifier(unit, {
      statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'tianji', magnitude: bonus,
      statCondition: () => (nextTianjiReady ? 1 : 0), source: unit.id, sourceSkill: `${sourceSkill}:tianji`,
    });
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType === 'tianji') {
        nextTianjiReady = false;
        nextUltReady = true;
        return null;
      }
      if (payload?.actionType === 'ultimate') {
        nextUltReady = false;
        nextTianjiReady = true;
        return null;
      }
      return false;
    }, {});
  }],

  // [13] 4040201(命运三姝) <- 3020501(灵刃艾莉) 【流星飞刃】
  [302050100, ({ unit, tier, abilityId, state }) => {
    const bonus = [0.20, 0.25, 0.30][tierIndex(tier)];
    const sourceSkill = `assist:${abilityId}`;
    registerRoundStartTianji(unit, { evenOnly: true });
    const allies = teamAllies(unit, state);
    if (allies.length > 0 && allies.every(ally => ally.lineupFetterActive === true)) {
      for (const ally of allies) {
        addPassiveModifier(ally, { statType: STAT_TYPES.DAMAGE_BONUS, magnitude: bonus, source: unit.id, sourceSkill });
        addPassiveModifier(ally, { statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: bonus, source: unit.id, sourceSkill });
        addPassiveModifier(ally, { statType: STAT_TYPES.CRIT_RESIST, magnitude: bonus, source: unit.id, sourceSkill });
      }
    }
  }],

  // [14] 4040201(命运三姝) <- 4020501(蔷薇游侠) 【命运枪炮】
  [402050100, ({ unit, tier, abilityId, state }) => {
    const idx = tierIndex(tier);
    const selfUlt = [0.30, 0.50, 0.70][idx];
    const teamBonus = [0.10, 0.15, 0.20][idx];
    const sourceSkill = `assist:${abilityId}`;
    registerRoundStartTianji(unit, { oddOnly: true });
    const allies = teamAllies(unit, state);
    const inactiveCount = allies.filter(ally => ally.lineupFetterActive === false).length;
    if (inactiveCount >= 1) {
      addPassiveModifier(unit, { statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'ultimate', magnitude: selfUlt, source: unit.id, sourceSkill });
      addPassiveModifier(unit, { statType: STAT_TYPES.DAMAGE_REDUCTION, actionType: 'ultimate', magnitude: selfUlt, source: unit.id, sourceSkill });
    }
    if (inactiveCount >= 2) {
      for (const ally of allies) {
        addPassiveModifier(ally, { statType: STAT_TYPES.DAMAGE_BONUS, magnitude: teamBonus, source: unit.id, sourceSkill });
        addPassiveModifier(ally, { statType: STAT_TYPES.CRIT_RATE, magnitude: teamBonus, source: unit.id, sourceSkill });
      }
    }
  }],

  // [15] 4040301(汐夜) <- 4030301(天启之子) 【双驱神使】
  [403030100, ({ unit, tier, state }) => {
    const count = countCampOrApex(unit, state, CAMP.SACRED);
    if (count < 4) return;
    const moonlightDef = () => unit.proprietary?.layerDefs?.get('月光') ?? {
      name: '月光', cap: 100,
      perLayer: [
        { statType: STAT_TYPES.DAMAGE_BONUS, magnitude: 0.005 },
        { statType: STAT_TYPES.IGNORE_DEFENSE, magnitude: 0.005 },
      ],
    };
    const addMoonlight = (owner, amount, events, reason) => {
      const def = moonlightDef();
      const before = layerValue(owner, '月光');
      const after = addLayer(owner, '月光', amount, { max: def.cap ?? 100, perLayer: def.perLayer });
      const delta = after - before;
      if (delta > 0) {
        emitEvent(events, {
          kind: PROPRIETARY_EVENT_KINDS.LAYER, aimId: owner.id, name: '月光', value: after, delta, reason,
        });
      }
    };
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      addMoonlight(owner, 15, hookState.events, 'assist-xiye-first-ult');
      return null;
    }, { oncePerRound: true });
    if (tier >= 5 && count >= 5) {
      registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
        if (!owner.alive || payload?.extra || payload?.actionType !== 'ultimate') return false;
        if (payload?.actor?.team !== owner.team) return false;
        addMoonlight(owner, 5, hookState.events, 'assist-xiye-ally-ult');
        return { kind: 'extra-action', actorId: owner.id, action: 'attack', reason: 'assist-xiye-followup' };
      }, {});
    }
    if (tier >= 10 && count >= 6) {
      registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
        if (!owner.alive || payload?.extra || payload?.actor?.id !== owner.id || payload?.actionType !== 'tianji') return false;
        addMoonlight(owner, 40, hookState.events, 'assist-xiye-tianji-refund');
        grantEnergy(hookState.events, owner, 500, owner.id, payload.actionId ?? 0, 'assist-xiye-tianji-refund');
        gainTianji(owner, 1, { events: hookState.events, reason: 'assist-xiye-tianji-refund' });
        return null;
      }, { oncePerBattle: true });
    }
  }],

  // [16] 4040301(汐夜) <- 4030201(圣光之翼) 【水晶泡泡】
  [403020100, ({ unit, tier, abilityId, state, events }) => {
    const count = countCampOrApex(unit, state, CAMP.SACRED);
    if (count < 4) return;
    const sourceSkill = `assist:${abilityId}`;
    for (const ally of teamAllies(unit, state)) {
      if (ally.id === unit.id) continue;
      addPassiveModifier(ally, {
        statType: STAT_TYPES.DAMAGE_BONUS, magnitude: 0.005,
        statCondition: () => (unit.alive ? layerValue(unit, '月光') : 0), source: unit.id, sourceSkill,
      });
      addPassiveModifier(ally, {
        statType: STAT_TYPES.IGNORE_DEFENSE, magnitude: 0.005,
        statCondition: () => (unit.alive ? layerValue(unit, '月光') : 0), source: unit.id, sourceSkill,
      });
    }
    const overflowToShield = tier >= 10 && count >= 6;
    if (overflowToShield) {
      const def = unit.proprietary?.layerDefs?.get('月光') ?? {
        name: '月光', cap: 100,
        perLayer: [
          { statType: STAT_TYPES.DAMAGE_BONUS, magnitude: 0.005 },
          { statType: STAT_TYPES.IGNORE_DEFENSE, magnitude: 0.005 },
        ],
      };
      const before = layerValue(unit, '月光');
      const after = addLayer(unit, '月光', 20, { max: def.cap ?? 100, perLayer: def.perLayer });
      if (after > before) {
        emitEvent(events, {
          kind: PROPRIETARY_EVENT_KINDS.LAYER, aimId: unit.id, name: '月光',
          value: after, delta: after - before, reason: 'assist-xiye-opening',
        });
      }
    }
    if (tier >= 5 && count >= 5) {
      registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
        if (!owner.alive || payload?.actor?.team !== owner.team) return false;
        let ratio = 0;
        if (payload?.actionType === 'ultimate') ratio = 0.15;
        else if (payload?.actionType === 'attack' && !payload?.extra) ratio = 0.05;
        if (!ratio) return false;
        for (const ally of livingAllies(owner, hookState)) {
          healUnit(hookState.events, owner, ally, effectiveMaxHp(ally) * ratio, payload.actionId ?? 0, {
            overflowToShield, reason: 'assist-xiye-holy-wing-heal',
          });
        }
        return null;
      }, {});
    }
  }],

  // [19] 1040301(伊丽丝) <- 1020501(影盾骑士) 【冥河誓约】
  [102050100, ({ unit, tier, abilityId, state }) => {
    const allies = teamAllies(unit, state);
    const night = allies.filter(a => Number(a.camp) === CAMP.NIGHT).length;
    const elem = allies.filter(a => Number(a.camp) === CAMP.ELEMENT).length;
    if (night < 2 && elem < 2) return;
    const ratio = [0.20, 0.30, 0.40][tierIndex(tier)];
    const sourceSkill = `assist:${abilityId}`;
    registerRoundStartTianji(unit, { oddOnly: true });
    for (const ally of allies) {
      addPassiveModifier(ally, { statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: ratio, source: unit.id, sourceSkill });
      addPassiveModifier(ally, { statType: STAT_TYPES.DAMAGE_REDUCTION, actionType: 'attack', magnitude: ratio, source: unit.id, sourceSkill });
    }
  }],

  // [20] 1040301(伊丽丝) <- 1020201(猎魔人) 【死生往复】
  [102020100, ({ unit, tier, abilityId, state }) => {
    const allies = teamAllies(unit, state);
    const ancient = allies.filter(a => Number(a.camp) === CAMP.ANCIENT).length;
    const sacred = allies.filter(a => Number(a.camp) === CAMP.SACRED).length;
    if (ancient < 2 && sacred < 2) return;
    const ratio = [0.20, 0.30, 0.40][tierIndex(tier)];
    const sourceSkill = `assist:${abilityId}`;
    registerRoundStartTianji(unit, { evenOnly: true });
    for (const ally of allies) {
      addPassiveModifier(ally, { statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: ratio, source: unit.id, sourceSkill });
      addPassiveModifier(ally, { statType: STAT_TYPES.DAMAGE_REDUCTION, actionType: 'attack', magnitude: ratio, source: unit.id, sourceSkill });
    }
  }],

  // [21] 2040201(幽艳瑞贝卡) <- 2020101(流沙王子) 【星尘幻想】
  [202010100, ({ unit, tier, abilityId, state, events }) => {
    const idx = tierIndex(tier);
    const firstTianjiDmg = [0.30, 0.40, 0.50][idx];
    const energyRefund = [400, 500, 600][idx];
    const teamDmg = [0.15, 0.20, 0.25][idx];
    const teamCritDmg = [0.18, 0.24, 0.30][idx];
    const sourceSkill = `assist:${abilityId}`;
    gainTianji(unit, 2, { events, reason: 'assist-rebecca-opening' });
    let firstUsed = false;
    let teamBuffActive = false;
    addPassiveModifier(unit, {
      statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'tianji', magnitude: firstTianjiDmg,
      statCondition: () => (firstUsed ? 0 : 1), source: unit.id, sourceSkill: `${sourceSkill}:first`,
    });
    for (const ally of teamAllies(unit, state)) {
      addPassiveModifier(ally, {
        statType: STAT_TYPES.DAMAGE_BONUS, magnitude: teamDmg,
        statCondition: () => (teamBuffActive && (Number(state.round) || 1) <= 2 ? 1 : 0),
        source: unit.id, sourceSkill: `${sourceSkill}:team-dmg`,
      });
      addPassiveModifier(ally, {
        statType: STAT_TYPES.CRIT_DAMAGE, magnitude: teamCritDmg,
        statCondition: () => (teamBuffActive && (Number(state.round) || 1) <= 2 ? 1 : 0),
        source: unit.id, sourceSkill: `${sourceSkill}:team-cdmg`,
      });
    }
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'tianji' || firstUsed) return false;
      firstUsed = true;
      teamBuffActive = true;
      grantEnergy(hookState.events, owner, energyRefund, owner.id, payload.actionId ?? 0, 'assist-rebecca-tianji-energy');
      return null;
    }, { oncePerBattle: true });
  }],

  // [22] 2040201(幽艳瑞贝卡) <- 2020301(极地投手) 【闪耀双星】
  [202030100, ({ unit, tier, abilityId, state }) => {
    const idx = tierIndex(tier);
    const ultDmg = [0.15, 0.20, 0.25][idx];
    const critDmg = [0.18, 0.24, 0.30][idx];
    const sourceSkill = `assist:${abilityId}`;
    registerRoundStartTianji(unit, { evenOnly: true });
    const roundScale = () => {
      const round = Number(state.round) || 0;
      if (round >= 3) return 1.5;
      if (round >= 2) return 1;
      return 0;
    };
    for (const ally of teamAllies(unit, state)) {
      addPassiveModifier(ally, {
        statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'ultimate', magnitude: ultDmg,
        statCondition: roundScale, source: unit.id, sourceSkill: `${sourceSkill}:ult`,
      });
      addPassiveModifier(ally, {
        statType: STAT_TYPES.CRIT_DAMAGE, magnitude: critDmg,
        statCondition: roundScale, source: unit.id, sourceSkill: `${sourceSkill}:cdmg`,
      });
    }
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_START, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      const actor = payload?.actor;
      if (!actor?.alive || actor.team !== owner.team) return false;
      grantEnergy(hookState.events, actor, 100, owner.id, payload.actionId ?? 0, 'assist-rebecca-turn-energy');
      return null;
    }, {});
  }],

  // [23] 5040101(夜璃) <- 2020401(哞哞号手) 【号起迷香】
  [202040100, ({ unit, tier, abilityId, state }) => {
    const idx = tierIndex(tier);
    const sourceSkill = `assist:${abilityId}`;
    applyChaoticTeamAura(unit, state, tier, [
      { statType: STAT_TYPES.DAMAGE_BONUS, values: [0.20, 0.30, 0.40] },
      { statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'ultimate', values: [0.20, 0.30, 0.40] },
    ], sourceSkill);
    registerRoundStartTianji(unit);
    const drPerDodge = [0.05, 0.08, 0.10][idx];
    let dodgeStacks = 0;
    addPassiveModifier(unit, {
      statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: drPerDodge,
      statCondition: () => dodgeStacks, source: unit.id, sourceSkill: `${sourceSkill}:dodge-dr`,
    });
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, () => {
      dodgeStacks = 0;
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.DODGE, (owner, payload) => {
      if (!owner.alive || payload?.target?.team !== owner.team) return false;
      if (dodgeStacks < 5) dodgeStacks += 1;
      return null;
    }, {});
    if (tier >= 10) {
      const topAssault = teamAllies(unit, state)
        .filter(ally => Number(ally.profession) === PROFESSION.ASSAULT)
        .sort((a, b) => effectiveAttack(b) - effectiveAttack(a) || a.loc - b.loc || a.id - b.id)[0];
      if (topAssault) {
        addPassiveModifier(topAssault, {
          statType: STAT_TYPES.HIT_RATE, magnitude: 0.10, source: unit.id, sourceSkill: `${sourceSkill}:assault-hit`,
        });
      }
    }
  }],

  // [24] 5040201(苏苏) <- 4020201(爱心射手) 【狐心恋契】
  [402020100, ({ unit, tier, abilityId, state }) => {
    const idx = tierIndex(tier);
    const sourceSkill = `assist:${abilityId}`;
    applyChaoticTeamAura(unit, state, tier, [
      { statType: STAT_TYPES.DAMAGE_BONUS, values: [0.10, 0.15, 0.20] },
      { statType: STAT_TYPES.DAMAGE_REDUCTION, values: [0.10, 0.15, 0.20] },
    ], sourceSkill);
    registerRoundStartTianji(unit);
    const critDmgPerAction = [0.05, 0.075, 0.10][idx];
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      const actor = payload?.actor;
      if (!actor?.alive || actor.team !== owner.team) return false;
      if (!['attack', 'ultimate', 'tianji'].includes(payload?.actionType)) return false;
      applyStackingTimedBuff(actor, {
        statType: STAT_TYPES.CRIT_DAMAGE, magnitude: critDmgPerAction, rounds: 2, maxStacks: 6,
        source: owner.id, sourceSkill: `${sourceSkill}:cdmg`, state: hookState,
      });
      return null;
    }, {});
    if (tier >= 10) {
      for (const ally of teamAllies(unit, state)) {
        if (isChaotic(ally)) {
          addPassiveModifier(ally, {
            statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: 0.30, source: unit.id, sourceSkill: `${sourceSkill}:chaos-dr`,
          });
        }
      }
    }
  }],

  // [25] 5040301(千千结) <- 2020501(炎拳) 【针灸疗法】
  [202050100, ({ unit, tier, abilityId, state }) => {
    const idx = tierIndex(tier);
    const sourceSkill = `assist:${abilityId}`;
    applyChaoticTeamAura(unit, state, tier, [
      { statType: STAT_TYPES.DAMAGE_BONUS, values: [0.20, 0.30, 0.40] },
      { statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'ultimate', values: [0.20, 0.30, 0.40] },
    ], sourceSkill);
    registerRoundStartTianji(unit);
    const ultPerCast = [0.08, 0.12, 0.15][idx];
    let ultStacks = 0;
    addPassiveModifier(unit, {
      statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'ultimate', magnitude: ultPerCast,
      statCondition: () => ultStacks, source: unit.id, sourceSkill: `${sourceSkill}:ult-stack`,
    });
    if (tier >= 10) {
      addPassiveModifier(unit, {
        statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'tianji', magnitude: 0.10,
        statCondition: () => ultStacks, source: unit.id, sourceSkill: `${sourceSkill}:tianji-stack`,
      });
    }
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, () => {
      ultStacks = 0;
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      if (ultStacks < 4) ultStacks += 1;
      return null;
    }, {});
  }],

  // [26] 5040401(零) <- 3020101(热力厨娘) 【战地后勤】
  [302010100, ({ unit, tier, abilityId, state }) => {
    const idx = tierIndex(tier);
    const sourceSkill = `assist:${abilityId}`;
    applyChaoticTeamAura(unit, state, tier, [
      { statType: STAT_TYPES.DAMAGE_REDUCTION, values: [0.20, 0.30, 0.40] },
      { statType: STAT_TYPES.DAMAGE_REDUCTION, actionType: 'ultimate', values: [0.20, 0.30, 0.40] },
    ], sourceSkill);
    registerRoundStartTianji(unit);
    const drPerEnemyUlt = [0.10, 0.12, 0.15][idx];
    let ultHitStacks = 0;
    let countedActionId = -1;
    for (const ally of teamAllies(unit, state)) {
      addPassiveModifier(ally, {
        statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: drPerEnemyUlt,
        statCondition: () => ultHitStacks, source: unit.id, sourceSkill: `${sourceSkill}:ult-dr`,
      });
      if (tier >= 10 && Number(ally.profession) === PROFESSION.ASSAULT) {
        addPassiveModifier(ally, {
          statType: STAT_TYPES.CRIT_DAMAGE_REDUCTION, magnitude: 0.35, source: unit.id, sourceSkill: `${sourceSkill}:assault-cdr`,
        });
      }
    }
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, () => {
      ultHitStacks = 0;
      countedActionId = -1;
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      if (!owner.alive || payload?.target?.team !== owner.team || payload?.actionType !== 'ultimate') return false;
      const actionId = Number(payload.actionId ?? -1);
      if (actionId >= 0 && actionId === countedActionId) return false;
      countedActionId = actionId;
      if (ultHitStacks < 5) ultHitStacks += 1;
      return null;
    }, {});
  }],

  // [27] 5040501(烬) <- 2030401(神拳汉娜) 【体术大师】
  [203040100, ({ unit, tier, abilityId, state }) => {
    const idx = tierIndex(tier);
    const sourceSkill = `assist:${abilityId}`;
    applyChaoticTeamAura(unit, state, tier, [
      { statType: STAT_TYPES.CRIT_RESIST, values: [0.20, 0.30, 0.40] },
      { statType: STAT_TYPES.CRIT_DAMAGE_REDUCTION, values: [0.20, 0.30, 0.40] },
    ], sourceSkill);
    registerRoundStartTianji(unit);
    const initialDr = [0.50, 0.60, 0.70][idx];
    const perUnitDr = new Map();
    for (const ally of teamAllies(unit, state)) {
      perUnitDr.set(ally.id, initialDr);
      addPassiveModifier(ally, {
        statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: 1,
        statCondition: src => perUnitDr.get(src?.id) ?? 0, source: unit.id, sourceSkill: `${sourceSkill}:decay-dr`,
      });
      if (tier >= 10 && (Number(ally.profession) === PROFESSION.SUPPORT || Number(ally.profession) === PROFESSION.DEFENSE)) {
        addPassiveModifier(ally, {
          statType: STAT_TYPES.IGNORE_DEFENSE_RESIST, magnitude: 0.20, source: unit.id, sourceSkill: `${sourceSkill}:def-res`,
        });
      }
    }
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      for (const ally of teamAllies(owner, hookState)) perUnitDr.set(ally.id, initialDr);
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      const target = payload?.target;
      if (!target || target.team !== owner.team) return false;
      const cur = perUnitDr.get(target.id) ?? 0;
      if (cur > 0) perUnitDr.set(target.id, Math.max(0, Math.round((cur - 0.10) * 1000) / 1000));
      return null;
    }, {});
  }],

  // [28] 5040601(奈奈子) <- 3030601(莉莉丝) 【爱心结界】
  [303060100, ({ unit, tier, abilityId, state }) => {
    const idx = tierIndex(tier);
    const sourceSkill = `assist:${abilityId}`;
    applyChaoticTeamAura(unit, state, tier, [
      { statType: STAT_TYPES.DAMAGE_BONUS, values: [0.20, 0.30, 0.40] },
      { statType: STAT_TYPES.DAMAGE_REDUCTION, values: [0.20, 0.30, 0.40] },
    ], sourceSkill);
    registerRoundStartTianji(unit);
    const maxStacks = [5, 6, 7][idx];
    let hitStacks = 0;
    for (const ally of teamAllies(unit, state)) {
      addPassiveModifier(ally, {
        statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: 0.10,
        statCondition: () => hitStacks, source: unit.id, sourceSkill: `${sourceSkill}:hit-dr`,
      });
      if (tier >= 10 && (Number(ally.profession) === PROFESSION.ATTACK || Number(ally.profession) === PROFESSION.ASSAULT)) {
        addPassiveModifier(ally, {
          statType: STAT_TYPES.IGNORE_DEFENSE, magnitude: 0.20, source: unit.id, sourceSkill: `${sourceSkill}:atk-ignore`,
        });
      }
    }
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, () => {
      hitStacks = 0;
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      if (!owner.alive || payload?.target?.team !== owner.team) return false;
      if (hitStacks < maxStacks) hitStacks += 1;
      return null;
    }, {});
  }],

  // [29] 5040701(绮梦·蜜雪儿) <- 3030501(蜜雪儿) 【万里冰封】
  [303050100, ({ unit, tier, abilityId, state }) => {
    const idx = tierIndex(tier);
    const sourceSkill = `assist:${abilityId}`;
    applyChaoticTeamAura(unit, state, tier, [
      { statType: STAT_TYPES.DAMAGE_BONUS, values: [0.20, 0.30, 0.40] },
      { statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'ultimate', values: [0.20, 0.30, 0.40] },
    ], sourceSkill);
    registerRoundStartTianji(unit);
    const maxStacks = [5, 6, 7][idx];
    let teamUltStacks = 0;
    for (const ally of teamAllies(unit, state)) {
      addPassiveModifier(ally, {
        statType: STAT_TYPES.DAMAGE_BONUS, magnitude: 0.10,
        statCondition: () => teamUltStacks, source: unit.id, sourceSkill: `${sourceSkill}:ult-dmg`,
      });
      if (tier >= 10) {
        addPassiveModifier(ally, {
          statType: STAT_TYPES.CRIT_RATE, magnitude: 0.20, source: unit.id, sourceSkill: `${sourceSkill}:team-crit`,
        });
      }
    }
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, () => {
      teamUltStacks = 0;
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (!owner.alive || payload?.actor?.team !== owner.team || payload?.actionType !== 'ultimate') return false;
      if (teamUltStacks < maxStacks) teamUltStacks += 1;
      return null;
    }, {});
  }],
]);

export const IMPLEMENTED_ASSIST_FETTER_BASES = Object.freeze([...PAIR_HANDLERS.keys()]);

/**
 * Activate a unit's resolved assist fetter combat ability for this battle.
 * Returns null if the unit has no active assist fetter or its baseId is isolated.
 */
export function initAssistFetterBattle(unit, state, events = null) {
  const assist = unit?.assistFetter;
  if (!assist || !Number.isSafeInteger(Number(assist.baseId))) return null;
  const baseId = Number(assist.baseId);
  if (ISOLATED_ASSIST_FETTER_BASES.has(baseId)) {
    proprietaryOf(unit).warnings.push(`isolated-assist-fetter:${baseId}`);
    return null;
  }
  const handler = PAIR_HANDLERS.get(baseId);
  if (!handler) {
    proprietaryOf(unit).warnings.push(`unhandled-assist-fetter:${baseId}`);
    return null;
  }
  const tier = Number(assist.tier ?? 0);
  const abilityId = Number(assist.abilityId ?? 0);
  handler({ unit, tier, abilityId, assist, state, events });
  const record = { baseId, tier, abilityId, partnerTid: Number(assist.partnerTid ?? 0) };
  proprietaryOf(unit).assistFetterRule = record;
  return record;
}
