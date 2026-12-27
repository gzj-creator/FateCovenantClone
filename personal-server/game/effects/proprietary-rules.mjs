/**
 * CORE-BATTLE-B: description-backed proprietary mechanisms.
 *
 * Every entry in PROPRIETARY_SKILL_RULES is only active when the catalog skill
 * still contains the quoted description fragments. A regenerated catalog that
 * changes a description therefore disables the rule instead of silently
 * applying a stale number. Entries are keyed by catalog skill id because the
 * shipped descriptions are per skill, not per hero.
 *
 * The numbers in `config` are transcribed from the same description (they are
 * quoted in `evidence`). Nothing is inferred: where a description omits a
 * value, the mechanism is not implemented and the gap is recorded in
 * implementation.md.
 */

import {
  PROPRIETARY_EVENT_KINDS,
  PROPRIETARY_HOOKS,
  addLayer,
  activeDomains,
  addSuperHp,
  clearShield,
  consumeLayers,
  destroyShield,
  drainTianji,
  gainTianji,
  layerValue,
  openDomain,
  registerHook,
  runHooks,
  setLayer,
  summonGuard,
  superHpValue,
} from './proprietary-state.mjs';
import { canGainEnergy, EffectExecutor } from './effect-executor.mjs';
import { BUFF_CHANGE_REASON, BUFF_SIGN, provenBuffTid } from './report-codes.mjs';
import { isTianjiAbility } from '../../config/fight-ability-types.mjs';
import { ALL_HERO_HANDLERS, ALL_HERO_RULES } from './heroes/index.mjs';

const ENEMY_TARGET = { targetType: 'all-enemies' };
const CONTROL_STATUS_TYPES = new Set(['freeze', 'stun', 'silence', 'frightened']);

/**
 * Rule table. `requires` is the evidence gate: every literal fragment and every
 * regular expression must still match the shipped description for the rule to
 * run. `config` holds exactly the numbers quoted in `evidence`.
 */
export let PROPRIETARY_SKILL_RULES = [
  // Per-hero 1:1 skill rules across all 77 heroes (`heroes/hero-<tid>.mjs`).
  ...ALL_HERO_RULES,

  // Shared cross-hero breakthrough passive (双重攻击).
  {
    skillId: '120001001', kind: 'extra-action',
    requires: ['首回合', '再次释放1次普攻/绝招', '无法回复能量'],
    evidence: '首回合普攻/绝招后，再次释放1次普攻/绝招（该普攻/绝招无法回复能量）',
    config: { trigger: 'action-end', round: 1, oncePerBattle: true, sameAction: true, replaceTriggers: true }
  },

  // Generic 天极值 recovery & drain clauses shared across UR mastery rows.
  // (Automatically skipped per-skill when a hero module already binds the same kind.)
  {
    kind: 'tianji-gain',
    requires: [/每回合(?:自身)?(?:普攻\/绝招行动后|行动后)额外获得1点天极值/],
    evidence: '每回合自身普攻/绝招行动后额外获得1点天极值',
    config: { amount: 1 }
  },
  {
    kind: 'tianji-drain',
    requires: [/每回合首次释放终结技后[，,]?降低敌方随机[一1]人1点天极值/],
    evidence: '每回合首次释放终结技后降低敌方随机一人1点天极值',
    config: { amount: 1 }
  },
];

export function setProprietarySkillRules(rules) {
  PROPRIETARY_SKILL_RULES = rules;
}

export function skillDescription(skill) {
  return String(skill?.description ?? '');
}

export function matchesDescription(skill, fragments) {
  if (!Array.isArray(fragments) || !fragments.length) return true;
  const text = skillDescription(skill);
  return fragments.every(fragment => (fragment instanceof RegExp ? fragment.test(text) : text.includes(fragment)));
}

export function isDeitySkill(skill) {
  return isTianjiAbility(skill?.id);
}

/** Described 天极值 price of a 天极技 (defaults to 3 when a non-MetadataOnly 天极技 omits cost text). */
export function tianjiCostFor(skill) {
  if (!skill) return null;
  if (skill.status === 'MetadataOnly' || skill.category === 'metadata fallback'
    || skill.implementation?.category === 'metadata fallback') return null;
  const match = skillDescription(skill).match(/消耗\s*(\d+)\s*点天极值/);
  if (match) {
    const cost = Number(match[1]);
    return Number.isSafeInteger(cost) && cost > 0 ? cost : null;
  }
  return isDeitySkill(skill) ? 3 : null;
}

export function proprietaryRulesFor(skills = []) {
  const active = [];
  for (const skill of skills) {
    if (skill?.status === 'MetadataOnly' || skill?.skillSource === 'npc-ability-active') continue;
    const id = String(skill?.id);
    const matchedSpecificKinds = new Set();
    for (const rule of PROPRIETARY_SKILL_RULES) {
      // Rules with a skillId bind one catalog row; rules without one express a
      // description pattern shared by many rows (e.g. the 天极值 clauses).
      if (rule.skillId !== undefined && String(rule.skillId) !== id) continue;
      if (rule.skillId === undefined && matchedSpecificKinds.has(rule.kind)) continue;
      if (!matchesDescription(skill, rule.requires)) continue;
      if (rule.skillId !== undefined) matchedSpecificKinds.add(rule.kind);
      active.push({ rule, skill });
    }
  }
  return active;
}

function livingEnemiesOf(unit, state) {
  return (state?.allUnits ?? []).filter(candidate => candidate.alive && candidate.team !== unit.team);
}

function livingAlliesOf(unit, state) {
  return (state?.allUnits ?? []).filter(candidate => candidate.alive && candidate.team === unit.team);
}

/** Add a permanent stat modifier without going through the effect pipeline. */
function applyPermanentStat(unit, { statType, magnitude, sourceSkill }) {
  unit.buffs = unit.buffs ?? [];
  const entry = {
    statType,
    magnitude,
    stacks: 1,
    stacksAdditive: true,
    source: unit.id,
    sourceSkill,
    durationType: 'permanent',
    remainingRounds: 0,
    unique: true,
    refresh: true,
  };
  const existing = unit.buffs.find(item => item.statType === statType && item.sourceSkill === sourceSkill);
  if (existing) Object.assign(existing, entry);
  else unit.buffs.push(entry);
}

/**
 * Leave handling shared by the first and any later 【迪迪】 summon: the mastery
 * that grants the resummon also grants the per-leave attack bonus.
 */
function summonLeft(owner) {
  const policy = owner?.proprietary?.summonPolicy;
  if (!policy) return null;
  const result = { attackBonus: 0, resummoned: false };
  if (policy.attackBonusPerLeave > 0) {
    applyPermanentStat(owner, {
      statType: 'attack-percent', magnitude: policy.attackBonusPerLeave, sourceSkill: policy.attackBonusSkill ?? 'summon-leave'
    });
    result.attackBonus = policy.attackBonusPerLeave;
  }
  if (policy.resummonTimes > 0 && policy.resummoned < policy.resummonTimes) {
    policy.resummoned += 1;
    summonGuard(owner, {
      id: owner.id * 1000 + 100 + policy.resummoned,
      name: policy.name,
      hpRatio: policy.hpRatio,
      absorbLimitRatio: policy.absorbLimitRatio,
      rounds: policy.rounds,
      onLeave: () => summonLeft(owner),
    });
    result.resummoned = true;
  }
  return result;
}

function emitProprietary(events, payload) {
  if (Array.isArray(events)) events.push(payload);
}

/** Add named layers to one unit and emit the observable layer event. */
function gainNamedLayers(events, unit, def, count, reason) {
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

/** Heal one unit and emit the same shape the effect pipeline reports. */
function healNamedUnit(events, unit, amount, sourceId, actionId = 0) {
  if (!unit?.alive || !(amount > 0)) return 0;
  const oldHp = Math.max(0, Number(unit.hp) || 0);
  const newHp = Math.min(unit.maxHp, oldHp + Math.floor(amount));
  const actualHeal = newHp - oldHp;
  if (actualHeal <= 0) return 0;
  unit.hp = newHp;
  unit.healsReceived = (Number(unit.healsReceived) || 0) + actualHeal;
  emitProprietary(events, {
    kind: 'effect', id: actionId, type: 'heal', actor: sourceId, target: unit.id,
    value: actualHeal, actualHeal, oldHp, newHp, overheal: false,
  });
  return actualHeal;
}

/** Change energy for one unit and emit the same event shape as an energy effect. */
function adjustEnergyNamed(events, unit, { energyType, magnitude, sourceId, actionId = 0, reason }) {
  if (!unit?.alive || !(Number(magnitude) > 0)) return 0;
  if (energyType === 'gain' && !canGainEnergy(unit)) return 0;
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

/**
 * Apply a status through the same executor used by catalog effects, project the
 * resulting buff change, and notify global status-reactive rules. Proprietary
 * hooks use this instead of mutating buff arrays directly so the internal state
 * and the client report cannot diverge.
 */
function applyNamedStatus(events, state, actor, target, {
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

function debuffLayerCount(unit) {
  return (unit?.debuffs ?? []).reduce((total, debuff) =>
    total + Math.max(1, Math.floor(Number(debuff?.stacks) || 1)), 0);
}

/** Add a stat modifier whose lifetime is expressed in rounds. */
function applyTimedStat(unit, { statType, magnitude, rounds, sourceSkill = null, state = null }) {
  unit.buffs = unit.buffs ?? [];
  const entry = {
    statType,
    magnitude: Number(magnitude) || 0,
    stacks: 1,
    stacksAdditive: true,
    source: unit.id,
    sourceSkill,
    durationType: 'timed',
    remainingRounds: Math.max(0, Math.floor(Number(rounds) || 0)),
    appliedRound: Number(state?.round) || null,
  };
  const existing = unit.buffs.find(item => item.statType === statType
    && item.sourceSkill === sourceSkill && item.durationType === 'timed');
  if (existing) {
    existing.magnitude = entry.magnitude;
    existing.remainingRounds = Math.max(Number(existing.remainingRounds) || 0, entry.remainingRounds);
    existing.appliedRound = entry.appliedRound;
  } else {
    unit.buffs.push(entry);
  }
}

const HANDLERS = Object.freeze({
  'kill-follow-up': ({ unit, skill, rule }) => {
    if (unit.activeAbilityId !== Number(skill.id)) return null;
    const { multiplier, limit } = rule.config;
    const unlimited = unit.skills.some(candidate => String(candidate.id) === '6202060112'
      && matchesDescription(candidate, ['终结技追击次数从2次调整为无限']));
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      const used = payload?.skill;
      if (payload?.actor?.id !== owner.id || payload.actionType !== 'ultimate' || used?.id !== skill.id) return false;
      const remaining = used.killFollowUp?.remaining ?? (unlimited ? Infinity : limit);
      if (remaining <= 0) return false;
      const defeated = (state.actionContext?.primaryResults ?? []).filter(result => result.type === 'damage'
        && result.actor === owner.id && result.oldHp > 0 && result.newHp === 0).map(result => result.target);
      if (!defeated.length) return false;
      const excluded = new Set([...(used.killFollowUp?.excluded ?? []), ...defeated]);
      if (!livingEnemiesOf(owner, state).some(target => !excluded.has(target.id))) return false;
      return {
        kind: 'extra-action', action: 'ultimate', actorId: owner.id, reason: 'kill-follow-up',
        skill: {
          ...skill,
          killFollowUp: { remaining: remaining - 1, excluded },
          implementation: {
            ...skill.implementation,
            effects: skill.implementation.effects.map(definition => ({
              ...definition,
              target: { ...definition.target, filter: target => !excluded.has(target.id) },
              effect: { ...definition.effect, multiplier }
            }))
          }
        }
      };
    });
    return { limit: unlimited ? null : limit, multiplier };
  },

  'super-hp': ({ unit, rule, events }) => {
    const target = Math.max(1, Math.floor(unit.maxHp * Number(rule.config.ratio)));
    const delta = Math.max(0, target - superHpValue(unit));
    if (delta > 0) {
      addSuperHp(unit, delta, { events, reason: 'super-life', singleHitCap: Boolean(rule.config.singleHitCap) });
    } else if (rule.config.singleHitCap) {
      unit.proprietary.superHp.singleHitCap = true;
    }
    return { ratio: rule.config.ratio, value: superHpValue(unit) };
  },

  'summon-guard': ({ unit, rule }) => {
    const config = rule.config;
    unit.proprietary.summonPolicy = {
      name: '迪迪',
      hpRatio: config.hpRatio,
      absorbLimitRatio: config.absorbLimitRatio,
      rounds: config.rounds,
      resummonTimes: 0,
      resummoned: 0,
      attackBonusPerLeave: 0,
      attackBonusSkill: null,
    };
    const summon = summonGuard(unit, {
      id: unit.id * 1000 + 1,
      name: '迪迪',
      hpRatio: config.hpRatio,
      absorbLimitRatio: config.absorbLimitRatio,
      rounds: config.rounds,
      onLeave: () => summonLeft(unit),
    });
    return { name: summon.name, maxHp: summon.maxHp, absorbLimit: summon.absorbLimit, rounds: config.rounds };
  },

  'summon-resummon': ({ unit, skill, rule }) => {
    const policy = unit.proprietary.summonPolicy;
    if (!policy) {
      unit.proprietary.warnings.push('summon-policy-missing:' + String(skill.id));
      return null;
    }
    policy.resummonTimes = Number(rule.config.resummonTimes) || 0;
    policy.attackBonusPerLeave = Number(rule.config.attackBonusPerLeave) || 0;
    policy.attackBonusSkill = String(skill.id);
    return { resummonTimes: policy.resummonTimes, attackBonusPerLeave: policy.attackBonusPerLeave };
  },

  'shield-destroy': ({ unit, skill, rule }) => {
    const config = rule.config;
    if (config.mode !== 'hook') return { mode: 'skill', ratio: config.ratio, scope: config.scope };
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (actor, payload, state) => {
      // runHooks hands every hook its own owner as the first argument, so the
      // "自身释放" guards must read the acting unit from the payload.
      if (payload?.actor?.id !== unit.id) return false;
      if (config.on === 'ultimate' && payload?.actionType !== 'ultimate') return false;
      const enemies = livingEnemiesOf(actor, state);
      if (!enemies.length) return false;
      let scope = enemies;
      if (config.scope === 'target') {
        const actionTargets = typeof payload?.resolveTargets === 'function' ? payload.resolveTargets() : [];
        const chosen = actionTargets.filter(target => target.team !== actor.team && target.alive);
        scope = chosen.length ? chosen : enemies.slice(0, 1);
      }
      let removed = 0;
      const detail = [];
      for (const target of scope) {
        const amount = destroyShield(target, config.ratio, {
          sourceId: actor.id, events: state.events, actionId: state.currentActionId ?? 0,
        });
        if (amount > 0) detail.push({ aimId: target.id, removed: amount, shield: target.shield });
        removed += amount;
      }
      if (removed > 0 && config.distributeToAllies) {
        const allies = livingAlliesOf(actor, state);
        const share = Math.floor(removed / Math.max(1, allies.length));
        for (const ally of allies) ally.shield = Math.max(0, Number(ally.shield) || 0) + share;
      }
      return removed > 0 ? { removed, detail } : false;
    }, { maxPerRound: config.maxPerRound ?? null });
    return { mode: 'hook', ratio: config.ratio, scope: config.scope, maxPerRound: config.maxPerRound ?? null };
  },

  'damage-cap': ({ rule }) => ({ ...rule.config }),

  'tianji-gain': ({ unit, rule }) => {
    const amount = Number(rule.config.amount) || 1;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (actor, payload, state) => {
      // "每回合…行动后额外获得1点": one gain per round, and free follow-up
      // or 天极技 actions do not feed it again.
      if (payload?.extra) return false;
      if (payload?.actionType === 'tianji') return false;
      if (payload?.actor?.id !== unit.id) return false;
      gainTianji(actor, amount, { events: state?.events, reason: 'mastery-action' });
      return null;
    }, { oncePerRound: true });
    return { amount };
  },

  'tianji-drain': ({ unit, rule }) => {
    const amount = Number(rule.config.amount) || 1;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (actor, payload, state) => {
      if (payload?.actionType !== 'ultimate') return false;
      if (payload?.actor?.id !== unit.id) return false;
      const enemies = livingEnemiesOf(actor, state);
      if (!enemies.length) return false;
      const random = typeof state.random === 'function' ? state.random() : 0.5;
      const index = Math.min(enemies.length - 1, Math.floor(random * enemies.length));
      drainTianji(enemies[index], amount, {
        events: state?.events, reason: 'ultimate-drain', sourceId: actor.id
      });
      return null;
    }, { oncePerRound: true });
    return { amount };
  },

  'clear-resource': ({ rule }) => ({ ...rule.config }),

  'no-kill-energy': ({ unit, skill, rule }) => {
    const config = rule.config;
    const killedActions = unit.proprietary.killedActions
      ?? (unit.proprietary.killedActions = new Set());
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
      if (payload?.killer?.id !== owner.id) return false;
      if (Number(payload.actionId) !== Number(state?.currentActionId)) return false;
      killedActions.add(Number(payload.actionId));
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id) return false;
      if (payload?.extra) return false;
      if (payload?.actionType !== config.actionType) return false;
      if (String(payload?.skill?.id ?? '') !== String(skill.id)) return false;
      const actionId = Number(payload.actionId);
      const hadKill = killedActions.delete(actionId);
      if (hadKill) return false;
      for (const ally of livingAlliesOf(owner, state)) {
        adjustEnergyNamed(state?.events, ally, {
          energyType: 'gain', magnitude: Number(config.amount),
          sourceId: owner.id, actionId, reason: 'no-kill-energy',
        });
      }
      return null;
    }, {});
    return { amount: config.amount, actionType: config.actionType };
  },

  'control-outcome': ({ unit, skill, rule }) => {
    const config = rule.config;
    let pending = null;
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload) => {
      if (payload?.actor?.id !== owner.id) return false;
      if (String(payload?.skill?.id ?? '') !== String(skill.id)) return false;
      const targets = typeof payload.resolveTargets === 'function' ? payload.resolveTargets() : [];
      if (!targets.length) return false;
      pending = { actionId: Number(payload.actionId), targets };
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      const actionId = Number(payload?.actionId);
      if (!pending || pending.actionId !== actionId) return false;
      if (payload?.actor?.id !== owner.id) return false;
      if (String(payload?.skill?.id ?? '') !== String(skill.id)) return false;
      const targets = pending.targets;
      pending = null;
      let resolved = false;
      for (const target of targets) {
        if (!target?.alive) continue;
        const success = (typeof state.random === 'function' ? state.random() : 0.5)
          < Number(config.chance);
        const statusType = success ? config.successStatus : config.failureStatus;
        const applied = applyNamedStatus(state?.events, state, owner, target, {
          statusType, rounds: Number(config.rounds), actionId, sourceSkill: String(skill.id),
          reason: success ? 'freeze-success' : 'freeze-failure-silence',
        });
        if (!applied) continue;
        resolved = true;
        if (success) {
          adjustEnergyNamed(state?.events, owner, {
            energyType: 'gain', magnitude: Number(config.successEnergy),
            sourceId: owner.id, actionId, reason: 'freeze-success-energy',
          });
        }
      }
      return resolved ? null : false;
    }, {});
    return {
      chance: config.chance, successStatus: config.successStatus,
      failureStatus: config.failureStatus, successEnergy: config.successEnergy,
      rounds: config.rounds, sourceSkill: String(skill.id),
    };
  },

  'control-feedback': ({ unit, skill, rule }) => {
    const config = rule.config;
    const controls = new Set(config.controlTypes ?? CONTROL_STATUS_TYPES);
    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload, state) => {
      if (!owner.alive) return false;
      const actor = payload?.actor;
      const target = payload?.target;
      if (!actor || !target) return false;
      if (actor.team !== owner.team || actor.id === owner.id) return false;
      if (target.team === owner.team) return false;
      if (!controls.has(payload?.statusType)) return false;
      adjustEnergyNamed(state?.events, owner, {
        energyType: 'gain', magnitude: Number(config.energy), sourceId: actor.id,
        actionId: payload.actionId ?? state?.currentActionId ?? 0,
        reason: 'control-ally-energy',
      });
      return null;
    }, { maxPerRound: Number(config.maxPerRound) });
    return {
      energy: config.energy, maxPerRound: config.maxPerRound,
      controlTypes: [...controls], sourceSkill: String(skill.id),
    };
  },

  'debuff-threshold-reward': ({ unit, skill, rule }) => {
    const config = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id) return false;
      if (!payload?.target?.alive) return false;
      const layers = debuffLayerCount(payload.target);
      if (layers < Number(config.debuffThreshold)) return false;
      healNamedUnit(state?.events, owner, owner.maxHp * Number(config.healRatio), owner.id,
        payload.actionId ?? state?.currentActionId ?? 0);
      if (layers >= Number(config.energyThreshold)) {
        adjustEnergyNamed(state?.events, owner, {
          energyType: 'gain', magnitude: Number(config.energy),
          sourceId: owner.id, actionId: payload.actionId ?? state?.currentActionId ?? 0,
          reason: 'debuff-threshold-energy',
        });
      }
      return null;
    }, { maxPerRound: Number(config.maxPerRound) });
    return {
      debuffThreshold: config.debuffThreshold, healRatio: config.healRatio,
      energyThreshold: config.energyThreshold, energy: config.energy,
      maxPerRound: config.maxPerRound, sourceSkill: String(skill.id),
    };
  },

  'revive-full': ({ unit, skill, rule }) => {
    const config = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
      if (payload?.unit?.id !== owner.id) return false;
      owner.alive = true;
      owner.hp = Math.max(1, Math.floor(owner.maxHp * Number(config.hpRatio)));
      owner.energy = Math.min(1000, Number(config.energy) || 0);
      clearShield(owner);
      owner.deadThisAction = false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      emitProprietary(state?.events, {
        kind: 'revive', id: actionId, aimId: owner.id, hp: owner.hp,
        energy: owner.energy, reason: 'revive-full',
      });
      for (const stat of config.stats ?? []) {
        applyPermanentStat(owner, {
          statType: stat.statType, magnitude: stat.magnitude, sourceSkill: String(skill.id),
        });
        emitProprietary(state?.events, {
          kind: 'effect', id: actionId, type: 'stat-modifier',
          actor: owner.id, target: owner.id, statType: stat.statType,
          magnitude: stat.magnitude, durationType: 'permanent', reason: 'after-revive',
        });
      }
      return null;
    }, { oncePerBattle: true });
    return { hpRatio: config.hpRatio, energy: config.energy, stats: config.stats };
  },

  'layer-threshold-energy': ({ unit, skill, rule }) => {
    const config = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.extra) return false;
      if (payload?.actionType !== 'tianji') return false;
      if (String(payload?.skill?.id ?? '') !== String(skill.id)) return false;
      const before = layerValue(owner, config.layer);
      if (before <= 0) return false;
      if (before >= Number(config.threshold)) {
        adjustEnergyNamed(state?.events, owner, {
          energyType: 'gain', magnitude: Number(config.energy),
          sourceId: owner.id, actionId: payload.actionId ?? state?.currentActionId ?? 0,
          reason: 'moonlight-threshold-energy',
        });
      }
      const removed = consumeLayers(owner, config.layer, before);
      if (removed > 0) {
        emitProprietary(state?.events, {
          kind: PROPRIETARY_EVENT_KINDS.LAYER, id: payload.actionId ?? state?.currentActionId ?? 0,
          aimId: owner.id, name: config.layer, value: layerValue(owner, config.layer),
          delta: -removed, reason: 'tianji-end-consume',
        });
      }
      return null;
    }, {});
    return { layer: config.layer, threshold: config.threshold, energy: config.energy };
  },

  'domain': ({ unit, skill, rule }) => {
    const config = rule.config;
    const layerConfig = config.layers ?? null;
    const layerDef = layerConfig ? { name: layerConfig.name } : null;
    const openedBy = state => activeDomains(state, config.name)
      .find(domain => domain.ownerId === unit.id) ?? null;

    // The field opens after the cast resolves: the description deals damage
    // first and only then opens the domain, so its opening buffs never boost
    // the cast that created it.
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.extra) return false;
      if (payload?.actor?.id !== unit.id) return false;
      if (String(payload?.skill?.id ?? '') !== String(skill.id)) return false;
      const existing = openedBy(state);
      if (existing) existing.roundsRemaining = Math.max(existing.roundsRemaining, Number(config.rounds));
      else openDomain(state, { name: config.name, ownerId: unit.id, team: unit.team, rounds: Number(config.rounds) });
      emitProprietary(state?.events, {
        kind: PROPRIETARY_EVENT_KINDS.DOMAIN, aimId: unit.id, name: config.name,
        rounds: Number(config.rounds), delta: 1, reason: 'cast',
      });
      for (const ally of livingAlliesOf(unit, state)) {
        healNamedUnit(state?.events, ally, ally.maxHp * Number(config.healRatio), unit.id,
          state?.currentActionId ?? 0);
        for (const stat of config.allyStats ?? []) {
          applyTimedStat(ally, {
            statType: stat.statType, magnitude: stat.magnitude,
            rounds: Number(config.rounds), sourceSkill: String(skill.id), state,
          });
          emitProprietary(state?.events, {
            kind: 'effect', type: 'stat-modifier', id: state?.currentActionId ?? 0,
            actor: unit.id, target: ally.id, statType: stat.statType,
            magnitude: stat.magnitude, duration: Number(config.rounds),
            remainingRounds: Number(config.rounds), reason: 'domain-opening',
          });
        }
      }
      if (config.guard?.healRatio > 0) {
        const throughRound = Number(state?.round) + Math.max(1, Number(config.guard.rounds) || 1) - 1;
        for (const ally of livingAlliesOf(unit, state)) {
          const guards = ally.proprietary.actionHeals
            ?? (ally.proprietary.actionHeals = []);
          const existing = guards.find(entry => entry.name === config.guard.name
            && String(entry.sourceSkill) === String(skill.id));
          if (existing) {
            existing.healRatio = Number(config.guard.healRatio);
            existing.throughRound = Math.max(existing.throughRound, throughRound);
          } else {
            guards.push({
              name: config.guard.name, healRatio: Number(config.guard.healRatio),
              throughRound, sourceSkill: String(skill.id),
            });
          }
        }
      }
      return null;
    }, {});

    if (layerConfig) {
      // "领域内所有友方冒险者每回合开始时额外获得1层【魔能】"
      registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
        if (!openedBy(state)) return false;
        for (const ally of livingAlliesOf(unit, state)) {
          gainNamedLayers(state?.events, ally, layerDef, Number(layerConfig.roundStart), 'domain-round-start');
        }
        return null;
      }, {});

      // "每次普攻/绝招时额外获得1层" plus the extra layer on the round's first
      // ultimate. 绝招 is the ultimate action in this catalog, which is also what
      // makes "每回合首次释放终结技时额外获得1层" an additional layer.
      registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
        if (!openedBy(state)) return false;
        const acting = payload?.actor;
        if (!acting || acting.team !== unit.team) return false;
        if (payload.actionType !== 'attack' && payload.actionType !== 'ultimate') return false;
        let count = Number(layerConfig.action) || 0;
        if (payload.actionType === 'ultimate') {
          const key = 'domain:' + config.name + ':first-ultimate';
          const round = Number(state?.round);
          if (Number(unit.proprietary.counters.get(key)) !== round) {
            unit.proprietary.counters.set(key, round);
            count += Number(layerConfig.firstUltimate) || 0;
          }
        }
        for (const ally of livingAlliesOf(unit, state)) {
          gainNamedLayers(state?.events, ally, layerDef, count, 'domain-action');
        }
        return null;
      }, {});
    }

    // Domain-wide energy changes are action-triggered. They run after every
    // normal/ultimate action by either team, while the opening cast does not
    // trigger its own field because the domain is created at that cast's end.
    if (Number(config.energyGain) > 0 || Number(config.energyLoss) > 0) {
      registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
        if (!openedBy(state)) return false;
        if (payload?.extra) return false;
        if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
        for (const ally of livingAlliesOf(unit, state)) {
          adjustEnergyNamed(state?.events, ally, {
            energyType: 'gain', magnitude: Number(config.energyGain),
            sourceId: unit.id, actionId: state?.currentActionId ?? 0,
            reason: 'domain-action-energy',
          });
        }
        for (const enemy of livingEnemiesOf(unit, state)) {
          adjustEnergyNamed(state?.events, enemy, {
            energyType: 'loss', magnitude: Number(config.energyLoss),
            sourceId: unit.id, actionId: state?.currentActionId ?? 0,
            reason: 'domain-action-energy',
          });
        }
        return null;
      }, {});
    }

    if (config.guard?.healRatio > 0) {
      registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
        if (payload?.extra) return false;
        if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
        const round = Number(state?.round) || 0;
        // Expire stale entries for every ally, but only the ally that actually
        // took this action receives the post-action 狐佑 heal.
        for (const ally of livingAlliesOf(unit, state)) {
          const guards = ally.proprietary.actionHeals ?? [];
          ally.proprietary.actionHeals = guards.filter(entry => Number(entry.throughRound) >= round);
        }
        const actor = payload?.actor;
        if (!actor || actor.team !== unit.team || !actor.alive) return false;
        let healed = 0;
        for (const guard of actor.proprietary?.actionHeals ?? []) {
          healed += healNamedUnit(state?.events, actor, actor.maxHp * Number(guard.healRatio),
            unit.id, payload.actionId ?? state?.currentActionId ?? 0);
        }
        return healed >= 0 ? null : false;
      }, {});
    }

    if (layerConfig) {
      // "每次受到普攻/绝招/终结技/天极技伤害时额外获得1层"
      registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
        if (!openedBy(state)) return false;
        const target = payload?.target;
        if (!target?.alive || target.team !== unit.team) return false;
        if (!['attack', 'ultimate', 'tianji'].includes(payload?.actionType)) return false;
        gainNamedLayers(state?.events, target, layerDef, Number(layerConfig.damageTaken), 'domain-damage-taken');
        return null;
      }, {});
    }

    return { name: config.name, rounds: Number(config.rounds) };
  },

  'layer': ({ unit, skill, rule, state, events }) => {
    const config = rule.config;
    const defs = unit.proprietary.layerDefs;
    const def = defs.get(config.name) ?? { name: config.name };
    if (config.cap !== undefined) def.cap = Math.max(Number(def.cap ?? 0), Number(config.cap));
    if (Array.isArray(config.perLayer)) def.perLayer = config.perLayer;
    if (config.opening !== undefined) def.opening = (def.opening ?? 0) + Number(config.opening);
    if (config.perDeath !== undefined) def.perDeath = (def.perDeath ?? 0) + Number(config.perDeath);
    if (config.deathShieldRatio !== undefined) def.deathShieldRatio = Number(config.deathShieldRatio);
    defs.set(config.name, def);

    if (def.opening > 0 && !def.opened) {
      def.opened = true;
      gainNamedLayers(events, unit, def, def.opening, 'layer-opening');
      if (Array.isArray(def.perLayer)) {
        unit.proprietary.layerStats.set(def.name, def.perLayer);
      }
    }
    if (Array.isArray(def.perLayer)) unit.proprietary.layerStats.set(def.name, def.perLayer);

    if (def.perDeath > 0 && !def.deathHook) {
      def.deathHook = true;
      const seen = unit.proprietary.deathsSeen ?? (unit.proprietary.deathsSeen = new Set());
      registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
        const dead = payload?.unit;
        if (!dead || seen.has(dead.id)) return false;
        seen.add(dead.id);
        gainNamedLayers(hookState?.events, owner, def, def.perDeath, 'layer-death');
        if (def.deathShieldRatio > 0) {
          const amount = Math.floor(owner.maxHp * def.deathShieldRatio);
          if (amount > 0) {
            owner.shield = Math.max(0, Number(owner.shield) || 0) + amount;
            emitProprietary(hookState?.events, {
              kind: 'shield', id: hookState?.currentActionId ?? 0, aimId: owner.id,
              shield: owner.shield, reason: 'layer-death',
            });
          }
        }
        return null;
      }, {});
    }
    return { name: config.name, cap: def.cap ?? null };
  },

  'extra-action': ({ unit, skill, rule }) => {
    const config = rule.config;
    const request = (actor, payload) => ({
      kind: 'extra-action',
      actorId: actor.id,
      action: config.sameAction ? (payload?.actionType ?? 'attack') : (config.action ?? 'attack'),
      reason: String(skill.id),
      before: config.destroyShieldRatio
        ? (owner, state, events) => {
          for (const enemy of livingEnemiesOf(owner, state)) {
            destroyShield(enemy, config.destroyShieldRatio, {
              sourceId: owner.id, events, actionId: state.currentActionId ?? 0,
            });
          }
        }
        : null,
    });
    if (config.trigger === 'action-end') {
      registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (actor, payload, state) => {
        if (payload?.extra) return false;
        if (payload?.actionType === 'tianji') return false;
        if (payload?.actor?.id !== unit.id) return false;
        if (config.round && Number(state.round) !== Number(config.round)) return false;
        return request(actor, payload);
      }, { oncePerBattle: config.oncePerBattle === true, maxPerRound: config.maxPerRound ?? 1 });
    } else if (config.trigger === 'enemy-death') {
      registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (actor, payload) => {
        const dead = payload?.unit;
        if (!dead || dead.team === actor.team) return false;
        return request(actor, payload);
      }, { maxPerRound: config.maxPerRound ?? 1 });
    } else if (config.trigger === 'hit-by-ultimate') {
      registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (actor, payload) => {
        if (payload?.target?.id !== actor.id) return false;
        if (payload?.actor?.team === actor.team) return false;
        if (payload?.actionType !== 'ultimate') return false;
        return request(actor, payload);
      }, { maxPerRound: config.maxPerRound ?? 1 });
    }
    return { trigger: config.trigger, action: config.action ?? null };
  },
  ...ALL_HERO_HANDLERS,
});

/**
 * Apply every declaration that begins at battle start (超凡生命, summons,
 * opening layers) and register the hooks the declaration needs.
 */
export function initProprietaryBattle(unit, state, events = null) {
  const active = proprietaryRulesFor(unit.skills ?? []);
  for (const entry of active) {
    const handler = HANDLERS[entry.rule.kind];
    if (!handler) {
      unit.proprietary.warnings.push('unhandled-proprietary-kind:' + entry.rule.kind);
      continue;
    }
    const declaration = handler({ unit, skill: entry.skill, rule: entry.rule, state, events });
    unit.proprietary.rules.push({
      skillId: String(entry.skill.id),
      kind: entry.rule.kind,
      ...(declaration ?? {}),
    });
  }
  return unit.proprietary.rules;
}

/**
 * Effect-list patch point used by skill-integration:
 *  - `damage-cap` tags the matching damage definition with its ceiling;
 *  - `shield-destroy` in skill mode prepends the proportional shield removal so
 *    it happens before that skill's own damage.
 */
export function proprietarySkillEffects(skill, definitions) {
  if (!Array.isArray(definitions) || !definitions.length || !skill) return definitions;
  const active = PROPRIETARY_SKILL_RULES.filter(rule =>
    String(rule.skillId) === String(skill.id) && matchesDescription(skill, rule.requires));
  if (!active.length) return definitions;
  let output = definitions;
  for (const rule of active) {
    if (rule.kind === 'damage-source') {
      const match = rule.config ?? {};
      output = output.map(definition => {
        const effect = definition?.effect;
        if (!effect || effect.type !== 'damage') return definition;
        if (match.matchDamageType && effect.damageType !== match.matchDamageType) return definition;
        return {
          ...definition,
          effect: {
            ...effect,
            damageBasis: rule.config.damageBasis,
            magnitude: Number(rule.config.magnitude),
            multiplier: undefined,
            conditionalDamage: rule.config.conditionalDamage,
            canCrit: rule.config.canCrit ?? effect.canCrit,
            damageCap: rule.config.damageCap ?? effect.damageCap,
          },
        };
      });
    }
    if (rule.kind === 'damage-cap') {
      const match = rule.config.match ?? {};
      output = output.map(definition => {
        const effect = definition?.effect;
        if (!effect || effect.type !== 'damage') return definition;
        if (match.damageType && effect.damageType !== match.damageType) return definition;
        if (match.magnitude !== undefined && Number(effect.magnitude) !== Number(match.magnitude)) return definition;
        if (effect.damageCap) return definition;
        return {
          ...definition,
          effect: { ...effect, damageCap: { basis: rule.config.basis, ratio: rule.config.ratio } }
        };
      });
    }
    if (rule.kind === 'shield-destroy' && rule.config.mode === 'skill') {
      const alreadyInjected = output.some(definition => definition?.effect?.type === 'destroy-shield');
      if (!alreadyInjected) {
        output = [{
          target: { targetType: rule.config.scope },
          effect: { type: 'destroy-shield', ratio: rule.config.ratio },
          duration: { durationType: 'instant', rounds: 0 },
          chance: 1,
        }, ...output];
      }
    }
    if (rule.kind === 'clear-resource') {
      const alreadyInjected = output.some(definition => definition?.effect?.type === 'clear-resource');
      if (!alreadyInjected) {
        output = [...output, {
          target: { targetType: rule.config.scope },
          effect: { type: 'clear-resource', resources: rule.config.resources },
          duration: { durationType: 'instant', rounds: 0 },
          chance: 1,
        }];
      }
    }
  }
  return output;
}

/** Runtime trigger filter used to retire superseded catalog approximations. */
export function proprietaryTriggerAllowed(skill, trigger) {
  if (!skill || !trigger) return true;
  const active = PROPRIETARY_SKILL_RULES.filter(rule =>
    (rule.skillId === undefined || String(rule.skillId) === String(skill.id))
    && matchesDescription(skill, rule.requires));
  if (!active.length) return true;
  // A rule that implements the whole clause (an extra action, for example)
  // replaces the catalog's placeholder triggers for that row.
  if (active.some(rule => rule.config?.replaceTriggers === true)) return false;
  const effect = trigger?.effect?.effect;
  // "降低敌方随机一人1点天极值" was approximated in the catalog as 100 energy
  // loss. The proprietary drain hook now performs the described change, so the
  // approximation must not also run.
  if (active.some(rule => rule.kind === 'tianji-drain')
    && effect?.type === 'energy' && effect.energyType === 'loss' && Number(effect.magnitude) <= 100) {
    return false;
  }
  return true;
}
