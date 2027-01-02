import { COMBINATION_ABILITY, superBombard } from './effects/heroes/hero-2010201.mjs';
import {
  loadSkillDatabase,
  getHeroSkills,
  prepareSkillAction,
  registerPassiveTriggers,
  processTriggers,
  processRoundStartStatusTicks,
  processRoundEndStatusTicks,
  processBuffTicks,
  resetRoundTriggers,
  resolveActionSkill,
} from './effects/skill-integration.mjs';
import {
  EffectExecutor,
  effectiveAttack,
  effectiveCritChance,
  effectiveCritMultiplier,
  effectiveDamageBonus,
  effectiveDamageReduction,
  warCriticalBonus,
  warDamageFactor,
  effectiveEnergyBonus,
  effectiveIgnoreDefense,
  effectiveShieldBonus,
  effectiveSpeed,
  mitigateDamageByDefense,
  consumeTriggerCount,
  recordActionDamage,
  actionScopedType,
  canGainEnergy,
  shouldDodgeAttack,
} from './effects/effect-executor.mjs';
import { STATUS_TYPES, TRIGGER_TYPES } from './effects/effect-types.mjs';
import { selectNormalAttackTargets, selectPriorityEnemyRow } from './effects/target-selector.mjs';
import {
  PROPRIETARY_HOOKS,
  absorbDamage,
  advanceDomains,
  clearShield,
  createProprietaryState,
  expireTimedShields,
  gainTianji,
  resetProprietaryRound,
  runHooks,
  spendTianji,
  tianjiValue,
} from './effects/proprietary-state.mjs';
import { initProprietaryBattle, tianjiCostFor } from './effects/proprietary-rules.mjs';
import { isTianjiAbility } from '../config/fight-ability-types.mjs';
import { syncModifierReport } from './effects/modifier-report.mjs';
import { registerA12, resolveLock } from './effects/unique/1201219.mjs';
import { registerB01, prepareWar, resolveWar, expireWar } from './effects/divine/1202919.mjs';

let initAssistFetterBattle = null;
try {
  ({ initAssistFetterBattle } = await import('./effects/assist-fetter-skills.mjs'));
} catch {
  // Optional module present on deployments that enable UR assist fetter combat skills.
}
import { createArtifactCombat, runArtifactActions } from './artifact-battle.mjs';
import { artifactAims, executeArtifactEffects, processSpearWounds } from './effects/artifact-skills.mjs';
import {
  BUFF_CHANGE_REASON,
  BUFF_SIGN,
  PROMPT,
  provenBuffTid,
  provenStatusBuff,
  removesOnDeath,
} from './effects/report-codes.mjs';

export const BATTLE_RESULT = Object.freeze({ DRAW: 0, WIN: 1, LOSS: 2 });

const MAX_ACTIVE_UNITS = 12;
// EntityFighter.Init reads FightTable.SpecialAb(TID_FIGHT_ANGER_CONST=1).skill_base,
// whose shipped value is 1000. The client therefore renders a 500 value as 50% and
// a 250 gain as one 25% segment; using a 0..100 scale leaves the meter nearly empty.
export const FIGHT_ENERGY_MAX = 1000;
export const FIGHT_INITIAL_ENERGY = 500;

// Profession[2] and Npc_Ability.profession_ab reference 120001026.
// AbilityDes 601509004 is an opening attribute, not a round-start trigger.
export function openingEnergy(abilityIds) {
  return abilityIds.includes(120001026)
    ? Math.min(FIGHT_ENERGY_MAX, FIGHT_INITIAL_ENERGY + 600)
    : FIGHT_INITIAL_ENERGY;
}
export const FIGHT_ENERGY_GAIN = 250;
export const FIGHT_ENERGY_ON_HIT = 80;
// FightTable.Attr[69] ("龙魂值" / TID_FIGHT_ATTR_SOUL) defines up_limit = 3;
// FightBloodNode:OnAttrChange lights _vmgSoulPoint sprites 1..val for isSpHero.
export const FIGHT_TIANJI_MAX = 3;
export const FIGHT_ATTR = Object.freeze({ ANGER: 67, SOUL: 69, CF_HP: 172, MAX_ANGER: 180 });

const PROFESSION_BEHAVIORS = Object.freeze({
  1: 'guardian',
  2: 'breaker',
  3: 'hunter',
  4: 'elementalist',
  5: 'support'
});

// These profiles are local prototype rules. They use the shipped hero identities and
// professions, but do not claim to reproduce the original server's complete skill engine.
const ROLE_BEHAVIORS = new Map([
  [2010101, 'guardian'],
  [2010201, 'breaker'],
  [1020601, 'hunter'],
  [2020601, 'shadow-calamus']
]);

const BEHAVIORS = Object.freeze({
  guardian: { basicMultiplier: 0.9, skillMultiplier: 0.75, skill: 'shield', critChance: 0.08 },
  breaker: { basicMultiplier: 1.05, skillMultiplier: 2.35, skill: 'heavy-strike', critChance: 0.12 },
  // TID_GRACE (1020601) is a hunter whose active skill targets the entire
  // enemy front row. FightTable stores loc 1..3 in the front row and 4..6 in
  // the back row for a standard six-slot formation.
  hunter: { basicMultiplier: 0.95, skillMultiplier: 2, skill: 'front-row-all', critChance: 0.18 },
  // TID_CALAMUS (2020601) has a single-target active skill. A kill repeats
  // the attack against the next living enemy until a strike fails to kill.
  'shadow-calamus': { basicMultiplier: 0.85, skillMultiplier: 2, skill: 'kill-chain', critChance: 0.1 },
  elementalist: { basicMultiplier: 0.85, skillMultiplier: 1.05, skill: 'area', critChance: 0.1 },
  support: { basicMultiplier: 0.8, skillMultiplier: 0.9, skill: 'revive-or-shield', critChance: 0.06 },
  striker: { basicMultiplier: 1, skillMultiplier: 1.75, skill: 'heavy-strike', critChance: 0.1 }
});

function finitePositive(value, name) {
  if (!Number.isFinite(value) || value <= 0) throw new Error(name + ' must be positive');
  return value;
}

function normalizeUnit(unit, skillDatabase) {
  if (!unit || !Number.isSafeInteger(unit.id) || unit.id <= 0) throw new Error('Battle unit id is invalid');
  const maxHp = Math.floor(finitePositive(Number(unit.maxHp), 'maxHp'));
  const attack = finitePositive(Number(unit.attack), 'attack');
  const defense = Math.max(0, Number(unit.defense ?? 0));
  const speed = finitePositive(Number(unit.speed ?? 100), 'speed');
  const initialEnergy = Math.max(0, Math.min(FIGHT_ENERGY_MAX, Number(unit.initialEnergy ?? FIGHT_INITIAL_ENERGY)));
  const activeAbilityId = unit.activeAbilityId === null ? null : Number(unit.activeAbilityId ?? unit.abilityId ?? 0);
  const legacyTianjiId = isTianjiAbility(activeAbilityId) ? activeAbilityId : null;
  const tianjiAbilityId = Number(unit.tianjiAbilityId ?? legacyTianjiId ?? 0);

  // A caller that has authoritative progression must pass the filtered catalog.
  // Role-only tests and systems without roster state retain the legacy lookup.
  let skills = [];
  if (skillDatabase) {
    skills = Array.isArray(unit.skills)
      ? unit.skills
      : getHeroSkills(unit.role ?? unit.id, skillDatabase);
  }

  return {
    id: unit.id,
    team: unit.team,
    role: Number(unit.role ?? 0),
    profession: Number(unit.profession ?? 0),
    camp: Number(unit.camp ?? 0),
    baseQuality: Number(unit.baseQuality ?? unit.quality ?? 0),
    lineupFetterActive: unit.lineupFetterActive === undefined ? undefined : Boolean(unit.lineupFetterActive),
    assistFetter: unit.assistFetter ?? null,
    assistBond: unit.assistBond ?? unit.bond,
    loc: Number(unit.loc ?? unit.id),
    abilityId: Number(unit.abilityId ?? 0),
    activeAbilityId: legacyTianjiId === null ? activeAbilityId : null,
    tianjiAbilityId: isTianjiAbility(tianjiAbilityId) ? tianjiAbilityId : null,
    behavior: String(unit.behavior ?? ''),
    maxHp,
    attack,
    defense,
    speed,
    critChance: unit.critChance == null ? undefined : Math.max(0, Math.min(1, Number(unit.critChance))),
    critMultiplier: unit.critMultiplier == null ? undefined : Math.max(1, Number(unit.critMultiplier)),
    hp: maxHp,
    shield: 0,
    energy: initialEnergy,
    alive: true,
    reviveOnce: Boolean(unit.reviveOnce),
    reviveHpRatio: Math.max(0.05, Math.min(0.75, Number(unit.reviveHpRatio ?? 0.3))),
    // New fields for skill system
    skills,
    baseModifiers: unit.baseModifiers?.slice() ?? [],
    equipment: unit.equipment,
    legacyCatalogActionFallback: !Array.isArray(unit.skills),
    buffs: [],
    debuffs: [],
    triggers: [],
    cooldowns: new Map(),
    damageTaken: 0,
    damageDealt: 0,
    healsReceived: 0,
    kills: 0,
    proprietary: createProprietaryState(
      isTianjiAbility(tianjiAbilityId) && unit.tianjiMax === undefined
        ? { ...unit, tianjiMax: FIGHT_TIANJI_MAX }
        : unit
    ),
  };
}

function behaviorName(unit) {
  return unit.behavior || ROLE_BEHAVIORS.get(unit.role) || PROFESSION_BEHAVIORS[unit.profession] || 'striker';
}

function behaviorFor(unit) {
  return BEHAVIORS[behaviorName(unit)] ?? BEHAVIORS.striker;
}

function nextRandom(state) {
  state.seed = (Math.imul(state.seed, 1664525) + 1013904223) >>> 0;
  return state.seed / 0x100000000;
}

function byLocation(a, b) {
  return a.loc - b.loc || a.id - b.id;
}

function byHealthRatio(a, b) {
  return a.hp / a.maxHp - b.hp / b.maxHp || byLocation(a, b);
}

function living(team) {
  return team.filter(unit => unit.alive);
}

// Default turn order alternates 1->6 by formation slot starting with firstTeam
// (team 1 in PVE, higher team power in PvP). Only explicit speed/priority
// modifiers (e.g. 千千结【先发制人】, 绮梦·蜜雪儿 行动优先级-1) separate units
// into earlier or later speed tiers.
export function buildTurnOrder(units, firstTeam = 1) {
  const candidates = living(units);
  if (candidates.length <= 1) return candidates;
  const buckets = new Map();
  for (const unit of candidates) {
    const spd = Math.round(effectiveSpeed(unit) * 1000) / 1000;
    if (!buckets.has(spd)) buckets.set(spd, []);
    buckets.get(spd).push(unit);
  }
  const speeds = [...buckets.keys()].sort((a, b) => b - a);
  const order = [];
  for (const spd of speeds) {
    const group = buckets.get(spd);
    const primary = group.filter(u => u.team === firstTeam).sort(byLocation);
    const secondary = group.filter(u => u.team !== firstTeam).sort(byLocation);
    const maxLen = Math.max(primary.length, secondary.length);
    for (let i = 0; i < maxLen; i++) {
      if (i < primary.length) order.push(primary[i]);
      if (i < secondary.length) order.push(secondary[i]);
    }
  }
  return order;
}

function enemiesOf(actor, allUnits) {
  return living(allUnits.filter(unit => unit.team !== actor.team));
}

function alliesOf(actor, allUnits) {
  return living(allUnits.filter(unit => unit.team === actor.team));
}

function chooseTargets(actor, allUnits, mode) {
  if (mode === 'normal') return selectNormalAttackTargets(actor, allUnits);
  if (mode === 'front-row-all') return selectPriorityEnemyRow(actor, allUnits);
  if (mode === 'front') return selectPriorityEnemyRow(actor, allUnits).slice(0, 1);
  const opponents = enemiesOf(actor, allUnits);
  if (!opponents.length) return [];
  if (mode === 'all') return opponents.sort(byLocation);
  if (mode === 'lowest') return [[...opponents].sort(byHealthRatio)[0]];
  return [[...opponents].sort(byLocation)[0]];
}

function defaultAttackTargets(actor, allUnits, behavior, useSkill) {
  return chooseTargets(actor, allUnits, useSkill ? (behavior.skill === 'front-row-all' ? 'front-row-all' : 'front') : 'normal');
}

function chooseShieldTargets(actor, allUnits, count) {
  return [...alliesOf(actor, allUnits)].sort(byHealthRatio).slice(0, count);
}

function emitDamage(actionId, actor, target, multiplier, state, bonus = 0) {
  if (!target.alive) return null;
  const behavior = behaviorFor(actor);
  const actionType = actionScopedType(state);
  if (shouldDodgeAttack(actor, target, () => nextRandom(state))) {
    return {
      aimId: target.id,
      srcId: actor.id,
      value: 0,
      hpDamage: 0,
      absorbed: 0,
      critical: false,
      dodged: true,
      oldHp: target.hp,
      hp: target.hp,
      oldShield: target.shield,
      shield: target.shield,
      prompt: PROMPT.STATUS_DODGE,
    };
  }
  const variance = 0.92 + nextRandom(state) * 0.16;
  const critChance = effectiveCritChance({
    ...actor,
    critChance: actor.critChance ?? behavior.critChance,
  }, target, actionType, warCriticalBonus(actor, state));
  const critical = nextRandom(state) < critChance;
  const ignoreDefense = effectiveIgnoreDefense(actor, target, actionType, state.allUnits);
  const raw = mitigateDamageByDefense(
    effectiveAttack(actor) * multiplier + bonus,
    actor,
    target,
    { ignoreDefense }
  );
  const critMultiplier = critical ? effectiveCritMultiplier(actor, target, actionType) : 1;
  let damage = Math.max(1, Math.floor(
    raw * variance * (1 + effectiveDamageBonus(actor, actionType, target, state.allUnits)) * critMultiplier
  ));
  damage = Math.max(1, Math.floor(damage * (1 - effectiveDamageReduction(target, actionType)) * warDamageFactor(actor, target)));
  const oldShield = target.shield;
  // Shield, 超凡生命 and HP are resolved in one shared helper so the effect
  // executor and this fallback path cannot disagree about what a hit does.
  const applied = absorbDamage(target, damage, { sourceId: actor.id, events: state?.events, actionId });
  const absorbed = applied.absorbed + applied.superAbsorbed + applied.summonAbsorbed;
  const oldHp = applied.oldHp;
  if (canGainEnergy(target)) {
    target.energy = Math.min(
      FIGHT_ENERGY_MAX,
      target.energy + FIGHT_ENERGY_ON_HIT * (1 + effectiveEnergyBonus(target))
    );
  }
  const hpDamage = recordActionDamage(actor, target, oldHp, target.hp, absorbed, state);
  consumeTriggerCount(target, 'damage-taken');
  return {
    aimId: target.id,
    srcId: actor.id,
    value: applied.damage,
    hpDamage,
    absorbed,
    critical,
    oldHp,
    hp: target.hp,
    oldShield,
    shield: target.shield,
    ...(applied.oldSuperHp || applied.newSuperHp ? { oldCfHp: applied.oldSuperHp, cfHp: applied.newSuperHp } : {})
  };
}

function applyShield(events, actionId, target, amount) {
  const applied = Math.max(0, Math.floor(amount * (1 + effectiveShieldBonus(target))));
  if (!target.alive || !applied) return;
  target.shield += applied;
  events.push({ kind: 'shield', id: actionId, aimId: target.id, shield: target.shield });
}

function emitAutoRevives(events, actionId, allUnits) {
  for (const unit of allUnits) {
    if (unit.alive || !unit.reviveOnce) continue;
    unit.reviveOnce = false;
    unit.alive = true;
    unit.hp = Math.max(1, Math.floor(unit.maxHp * unit.reviveHpRatio));
    clearShield(unit);
    unit.energy = 0;
    events.push({ kind: 'revive', id: actionId, aimId: unit.id, hp: unit.hp });
  }
}

// The client keeps one layer counter per buff tid and subtracts the reported
// overlay, so every removal has to carry the real layer count that vanished.
function statusLayers(status) {
  return Math.max(1, Math.floor(Number(status?.stacks) || 1));
}

// dead_rm=true rows are proven for the five statuses this engine can map to a
// FightTable.Buff tid (stun 10001, freeze 10002, silence 10003, poison 11003,
// burning 11004), so a death
// removes exactly those layers and reports change_reason=DEAD. Unproven
// statuses keep their previous behaviour and stay unreported.
function collectDeathBuffChanges(buffChanges, unit) {
  const statuses = [...(unit.buffs || []), ...(unit.debuffs || [])];
  let removedAny = false;
  for (const status of statuses) {
    if (!removesOnDeath(status.type)) continue;
    removedAny = true;
    buffChanges.push({
      aimId: unit.id,
      tid: provenBuffTid(status.type),
      overlay: statusLayers(status),
      sign: BUFF_SIGN.REMOVE,
      casterId: Number(status.source ?? 0) || 0,
      changeReason: BUFF_CHANGE_REASON.DEAD,
      abilityId: 0,
    });
  }
  if (!removedAny) return buffChanges;
  unit.buffs = (unit.buffs || []).filter(status => !removesOnDeath(status.type));
  unit.debuffs = (unit.debuffs || []).filter(status => !removesOnDeath(status.type));
  return buffChanges;
}

function emitDeathEvents(events, actionId, actor, harmList, allUnits = null) {
  for (const harm of harmList) {
    if (harm.hp === 0 && harm.oldHp > 0) {
      events.push({ kind: 'death', id: actionId, srcId: actor.id, aimId: harm.aimId, count: 1 });
      const target = allUnits?.find(unit => unit.id === harm.aimId);
      if (target) {
        const buffChanges = collectDeathBuffChanges([], target);
        if (buffChanges.length) events.push({ kind: 'buff-change', id: actionId, buffs: buffChanges });
      }
    }
  }
}

function executeAttack(events, actionId, actor, targets, multiplier, state, bonusFor = () => 0) {
  const harmList = [];
  for (const target of targets) {
    if (!target.alive) continue;
    const harm = emitDamage(actionId, actor, target, multiplier, state, bonusFor(target));
    if (!harm) continue;
    if (harm.dodged) {
      events.push({ kind: 'dodge', id: actionId, actor: actor.id, target: target.id, guaranteed: Boolean(harm.guaranteed) });
    }
    harmList.push(harm);
  }
  if (!harmList.length) return harmList;
  events.push({ kind: 'damage', id: actionId, harms: harmList });
  emitDeathEvents(events, actionId, actor, harmList, state.allUnits);
  handleDamageTriggers(events, actionId, actor, harmList, state);
  return harmList;
}

function unitHasStatus(unit, ...types) {
  const wanted = new Set(types);
  return [...(unit.buffs || []), ...(unit.debuffs || [])]
    .some(status => wanted.has(status.type) || wanted.has(status.statusType));
}

function rawDamageEvent(actionId, result) {
  const isStatusTick = result.tick === true && result.statusType !== undefined;
  const prompt = result.prompt ?? (isStatusTick ? provenStatusBuff(result.statusType)?.tickPrompt ?? PROMPT.HARM_DOT : undefined);
  const event = {
    kind: 'damage',
    id: actionId,
    harms: [{
      aimId: result.target,
      srcId: result.actor,
      value: result.value,
      critical: Boolean(result.crit),
      oldHp: result.oldHp,
      hp: result.newHp,
      oldShield: result.oldShield,
      shield: result.newShield,
      ...(result.dodged ? { dodged: true } : {}),
      ...(result.oldSuperHp || result.newSuperHp ? { oldCfHp: result.oldSuperHp, cfHp: result.newSuperHp } : {}),
      ...(prompt === undefined ? {} : { prompt }),
      ...(isStatusTick ? { isStatusTick } : {}),
      ...(result.parentAimId === undefined ? {} : { parentAimId: result.parentAimId })
    }],
  };
  for (const key of ['type', 'actor', 'target', 'trigger', 'triggerType', 'status', 'tick']) {
    if (result[key] !== undefined) event[key] = result[key];
  }
  return event;
}

function appendEffectResults(events, actionId, results, actor, state) {
  if (!Array.isArray(results) || !results.length) return;
  const units = new Map((state.allUnits || []).map(unit => [unit.id, unit]));
  const damageForTriggers = [];
  const buffChanges = [];

  for (const result of results) {
    if (result.type === 'damage' || result.type === 'dodge') {
      const event = rawDamageEvent(actionId, result);
      const harm = event.harms[0];
      events.push(event);
      const target = units.get(result.target);
      if (target && result.type === 'damage') {
        if (harm.hp === 0 && harm.oldHp > 0) {
          actor.kills = (actor.kills || 0) + 1;
          events.push({ kind: 'death', id: actionId, srcId: actor.id, aimId: target.id, count: 1 });
          collectDeathBuffChanges(buffChanges, target);
        }
      }
      damageForTriggers.push(harm);
    } else if (result.type === 'revive') {
      events.push({ kind: 'revive', id: actionId, aimId: result.target, hp: result.hp });
    } else if (result.type === 'shield') {
      events.push({ kind: 'shield', id: actionId, aimId: result.target, shield: result.newShield });
    } else if (result.type === 'destroy-shield') {
      // destroyShield writes the authoritative post-removal shield value into
      // the same event stream while it mutates the unit. Do not emit a second
      // projection for the returned summary.
      continue;
    } else if (result.type === 'heal') {
      // TID_PROMPT_HEAL=107 is the positive-number prompt the client renders as
      // a recover value; a heal never changes shield, so both shield fields
      // repeat the current shield to keep the withShield branch consistent.
      const target = units.get(result.target);
      events.push({
        // Keep the executor's original fields (value/actualHeal/newHp) so
        // existing engine consumers still see the unclipped heal, then add the
        // report-facing aliases used by the action projector.
        ...result,
        kind: 'heal',
        type: 'heal',
        id: actionId,
        srcId: result.actor,
        aimId: result.target,
        hp: result.newHp,
        oldShield: target?.shield ?? 0,
        shield: target?.shield ?? 0,
        tick: result.tick === true,
        status: result.status ?? null,
      });
    } else if (result.type === 'status') {
      events.push({ ...result, kind: 'effect', id: actionId });
      const tid = provenBuffTid(result.statusType);
      // overlay is a layer delta on the client; a refresh that added nothing
      // must not produce a 103 entry.
      const layers = Math.max(0, Math.floor(Number(result.stacksDelta ?? result.stacks) || 0));
      if (tid && layers > 0) {
        buffChanges.push({
          aimId: result.target,
          tid,
          overlay: layers,
          sign: BUFF_SIGN.ADD,
          casterId: result.actor,
          changeReason: BUFF_CHANGE_REASON.NONE,
          abilityId: Number(state.currentAbilityId) || 0,
        });
      }
      const target = units.get(result.target);
      if (target) {
        runProprietary(state, PROPRIETARY_HOOKS.STATUS_APPLIED, {
          actor: units.get(result.actor) ?? null,
          target,
          statusType: result.statusType,
          actionId,
          sourceSkill: Number(state.currentAbilityId) || null,
          result,
        }, events);
      }
    } else {
      events.push({ ...result, kind: 'effect', id: actionId });
      if (result.type === 'status-expire') {
        const tid = provenBuffTid(result.statusType);
        if (tid) {
          buffChanges.push({
            aimId: result.target,
            tid,
            overlay: Math.max(1, Math.floor(Number(result.stacks) || 1)),
            sign: BUFF_SIGN.REMOVE,
            casterId: 0,
            changeReason: BUFF_CHANGE_REASON.NONE,
            abilityId: 0,
          });
        }
      } else if (result.type === 'dispel') {
        const dispelled = Array.isArray(result.removedDetail) && result.removedDetail.length
          ? result.removedDetail
          : (result.removed || []).map(statusType => ({ statusType, stacks: 1 }));
        for (const entry of dispelled) {
          const tid = provenBuffTid(entry.statusType);
          if (!tid) continue;
          buffChanges.push({
            aimId: result.target,
            tid,
            overlay: Math.max(1, Math.floor(Number(entry.stacks) || 1)),
            sign: BUFF_SIGN.REMOVE,
            casterId: result.actor,
            changeReason: BUFF_CHANGE_REASON.DISPEL,
            abilityId: 0,
          });
        }
      }
    }
  }

  if (buffChanges.length) events.push({ kind: 'buff-change', id: actionId, buffs: buffChanges });
  if (damageForTriggers.length) handleDamageTriggers(events, actionId, actor, damageForTriggers, state);

  // Status and stat modifier results are the only observable signal currently
  // exposed by the executor for a gained buff/debuff.
  for (const result of results) {
    if (result.type !== 'stat-modifier' && result.type !== 'status') continue;
    const target = units.get(result.target);
    if (target) processUnitTriggers(events, target, 'on-buff-gain', state, actionId);
  }
}

function processUnitTriggers(events, unit, triggerType, state, actionId = state.currentActionId || 0) {
  if (!unit || (state.triggerDepth || 0) >= 8) return;
  const raw = [];
  const actionContext = state.actionContext;
  const previousPhase = actionContext?.phase;
  if (actionContext) actionContext.phase = 'trigger';
  state.triggerDepth = (state.triggerDepth || 0) + 1;
  try {
    processTriggers(unit, triggerType, state.allUnits, state, raw);
    appendEffectResults(events, actionId, raw, unit, state);
  } finally {
    if (actionContext) actionContext.phase = previousPhase;
    state.triggerDepth--;
  }
}

function processFriendlyActionTriggers(events, actor, state, actionId, useSkill) {
  const trigger = useSkill ? TRIGGER_TYPES.ON_FRIENDLY_ULTIMATE : TRIGGER_TYPES.ON_FRIENDLY_ATTACK;
  for (const ally of alliesOf(actor, state.allUnits)) {
    if (ally.triggers.some(entry => entry.triggerType === trigger)) processUnitTriggers(events, ally, trigger, state, actionId);
  }
}

function appendStandaloneResults(events, unit, results, state, abilityOverride, beforeEnergy) {
  if (!unit || !Array.isArray(results) || !results.length) return;
  // A passive action still needs an existing FightTable.Ability id; reuse the
  // trigger prefix when present, otherwise the unit's own action ability.
  const triggerSkill = results.find(result => result.trigger)?.trigger;
  const parsedAbilityId = Number(String(triggerSkill || '').split('_')[0]);
  const abilityId = abilityOverride ?? (Number.isSafeInteger(parsedAbilityId) && parsedAbilityId > 0
    ? parsedAbilityId
    : (Number(unit.abilityId) || Number(unit.activeAbilityId) || 1));
  if (state.actionOpen) {
    appendEffectResults(events, state.currentActionId, results, unit, state);
    return;
  }

  // A visible round-start passive needs a complete action window. Reusing the
  // id of the action that is about to start is invalid when that passive ends
  // the battle before any character acts.
  const actionId = Math.max(1, state.nextActionId);
  const startIndex = events.length;
  const previousAbilityId = state.currentAbilityId;
  state.currentAbilityId = abilityId;
  try {
    appendEffectResults(events, actionId, results, unit, state);
    if (state.artifactCombat?.sides.get(unit.team)?.actor === unit) emitAutoRevives(events, actionId, state.allUnits);
    if (beforeEnergy) emitAngerSync(events, actionId, beforeEnergy, state.allUnits);
  } finally {
    state.currentAbilityId = previousAbilityId;
  }
  const visibleKinds = new Set(['damage', 'shield', 'death', 'revive', 'anger-sync', 'buff-change']);
  // A heal that restores no HP is not a visible step; only a real recovery
  // opens a passive action window.
  if (!events.slice(startIndex).some(event => visibleKinds.has(event.kind)
    || (event.kind === 'heal' && Number(event.actualHeal ?? event.value) > 0))) return;

  state.nextActionId = actionId + 1;
  const targets = new Map();
  for (const result of results) {
    const target = state.allUnits.find(candidate => candidate.id === result.target);
    if (target) targets.set(target.id, target);
  }
  for (const event of events.slice(startIndex)) {
    const aimId = event.aimId ?? event.harms?.[0]?.aimId;
    const target = state.allUnits.find(candidate => candidate.id === aimId);
    if (target) targets.set(target.id, target);
  }
  if (!targets.size) targets.set(unit.id, unit);

  events.splice(startIndex, 0, {
    kind: 'passive-action-start',
    id: actionId,
    srcId: unit.id,
    assistIds: [],
    aimList: [...targets.values()].map(target => target.id),
    abilityId,
    actionType: 1,
    synthetic: true,
  });
  events.push({ kind: 'passive-action-end', id: actionId, synthetic: true });
}

function handleDamageTriggers(events, actionId, actor, harms, state) {
  if (state.handlingDamageTriggers) return;
  state.handlingDamageTriggers = true;
  try {
    const units = new Map(state.allUnits.map(unit => [unit.id, unit]));
    for (const harm of harms) {
      const target = units.get(harm.aimId);
      if (!target) continue;
      if (harm.dodged) {
        const actionType = state.actionContext?.actionType ?? null;
        runProprietary(state, PROPRIETARY_HOOKS.ON_DODGE, { target, actor, actionId, harm, actionType }, events);
        continue;
      }
      if (!harm.isStatusTick) {
        processUnitTriggers(events, target, 'on-being-hit', state, actionId);
        const actionType = state.actionContext?.actionType ?? null;
        runProprietary(state, PROPRIETARY_HOOKS.DAMAGE_TAKEN, { target, actor, actionId, harm, actionType }, events);
        runProprietary(state, PROPRIETARY_HOOKS.DAMAGE_DEALT, { target, actor, actionId, harm, actionType }, events,
          unit => unit.id === actor.id);
      }
      if (harm.oldHp > 0 && harm.hp === 0) {
        processUnitTriggers(events, actor, 'on-kill', state, actionId);
        processUnitTriggers(events, target, 'on-death', state, actionId);
        // "敌方冒险者阵亡时，立刻释放一次追击" style reactions.
        runProprietary(state, PROPRIETARY_HOOKS.UNIT_DEATH, { unit: target, killer: actor, actionId }, events);
      } else {
        // A single trigger family backs every data threshold. processTriggers
        // evaluates each trigger's hp-below/above condition without consuming
        // conditions that are still false.
        processUnitTriggers(events, target, 'on-hp-threshold', state, actionId);
      }
    }
  } finally {
    state.handlingDamageTriggers = false;
  }
}

/** Queue one extra action produced by a proprietary reaction or mastery. */
function enqueueProprietaryAction(state, request) {
  if (!state.proprietaryQueue) state.proprietaryQueue = [];
  if (state.proprietaryQueue.length >= 4) return;
  state.proprietaryQueue.push(request);
}

/**
 * Run proprietary hooks and turn "extra-action" results into queued actions.
 * Hooks that do not request an action simply mutate state/events.
 */
function runProprietary(state, hookName, payload, events = null, filter = null) {
  const results = runHooks(state, hookName, payload, events, filter);
  for (const result of results) {
    if (!result || result.kind !== 'extra-action') continue;
    enqueueProprietaryAction(state, {
      actorId: result.actorId ?? payload.actor?.id,
      kind: result.action ?? 'attack',
      skill: result.skill ?? null,
      before: result.before ?? null,
      reason: result.reason ?? null,
    });
  }
  return results;
}

function drainProprietaryActions(events, state) {
  if (!state.proprietaryQueue?.length) return;
  if ((state.proprietaryActionDepth || 0) >= 3) {
    state.proprietaryQueue.length = 0;
    return;
  }
  state.proprietaryActionDepth = (state.proprietaryActionDepth || 0) + 1;
  try {
    while (state.proprietaryQueue.length) {
      const request = state.proprietaryQueue.shift();
      const actor = state.allUnits.find(unit => unit.id === request.actorId);
      if (!actor?.alive || unitHasStatus(actor, STATUS_TYPES.ATONEMENT_COFFIN)) continue;
      executeExtraAction(events, actor, state.allUnits, state, request);
    }
  } finally {
    state.proprietaryActionDepth--;
  }
}

function resolveTianjiSkill(actor) {
  if (actor.tianjiAbilityId === null) return null;
  return actor.skills.find(skill => Number(skill.id) === actor.tianjiAbilityId
    && skill.category !== 'metadata fallback' && skill.implementation?.category !== 'metadata fallback') ?? null;
}

function readyTianjiCost(unit) {
  if (!unit?.alive) return null;
  if (unitHasStatus(unit, 'stun', 'freeze', 'silence', STATUS_TYPES.ATONEMENT_COFFIN)
    || unit.debuffs?.some(status => status.preventAction === true)) return null;
  const deitySkill = resolveTianjiSkill(unit);
  const cost = tianjiCostFor(deitySkill);
  if (!deitySkill || cost === null) return null;
  return tianjiValue(unit) >= cost ? { skill: deitySkill, cost } : null;
}

// Whenever any UR hero's 天极值 reaches its skill cost (3), they immediately
// cast their 天极技 without consuming their normal/ultimate turn slot.
function flushFullTianji(events, allUnits, state) {
  if (state.flushingTianji) return;
  state.flushingTianji = true;
  let casts = 0;
  try {
    while (casts < 12) {
      const hasBothSides = living(allUnits.filter(u => u.team === 1)).length > 0
        && living(allUnits.filter(u => u.team === 2)).length > 0;
      if (!hasBothSides) break;
      const ready = buildTurnOrder(allUnits, state.firstTeam).filter(u => readyTianjiCost(u) !== null);
      if (!ready.length) break;
      const actor = ready[0];
      const info = readyTianjiCost(actor);
      if (!info) break;
      casts++;
      executeExtraAction(events, actor, allUnits, state, {
        kind: 'tianji',
        skill: info.skill,
        tianjiCost: info.cost,
        reason: 'tianji-full',
      });
      drainProprietaryActions(events, state);
    }
  } finally {
    state.flushingTianji = false;
  }
}

function prepareActionModifiers(events, actor, state, actionId, ordinaryUltimate) {
  if (ordinaryUltimate) processUnitTriggers(events, actor, 'before-ultimate-use', state, actionId);
  return new Map([...(actor.buffs || []), ...(actor.debuffs || [])]
    .map(entry => [entry, entry.applicationId]));
}

function gainNormalTianji(actor, skill, events) {
  if (Number(skill?.id) !== actor.abilityId) return;
  const amount = skill.implementation?.tianjiGain;
  if (amount > 0) gainTianji(actor, amount, { events, reason: 'normal-action' });
}

// A free action granted by a mastery or reaction. It pays no energy and no
// 天极值 ("不消耗能量", "无消耗"), so only the effect pipeline and the ordinary
// after-action triggers run.
function executeExtraAction(events, actor, allUnits, state, request) {
  const tianji = request.kind === 'tianji';
  const useSkill = request.kind === 'ultimate' || tianji;
  if (!tianji && useSkill && actor.activeAbilityId === null) return;
  const skill = tianji ? resolveTianjiSkill(actor) : request.skill ?? resolveActionSkill(actor, useSkill, state.skillDatabase);
  const { catalogSkill, abilityId, assistIds } = resolveCast(actor, allUnits, skill, useSkill, tianji);
  if (tianji && !catalogSkill) return;
  const preparedSkill = catalogSkill ? prepareSkillAction(catalogSkill, actor, allUnits, state) : null;
  if (catalogSkill?.killFollowUp && !preparedSkill.collectTargets().length) return;
  if (state.artifactCombat) {
    applyArtifactWounds(events, actor, state);
    if (!actor.alive || !enemiesOf(actor, allUnits).length) return;
  }
  const actionId = state.nextActionId++;
  const behavior = behaviorFor(actor);
  const actionType = useSkill ? 2 : 1;
  const beforeEnergy = new Map(allUnits.map(unit => [unit.id, unit.energy]));
  const beforeTianji = new Map(allUnits.map(unit => [unit.id, tianjiValue(unit)]));
  const isFreeExtra = !(tianji && Number(request.tianjiCost) > 0);
  state.currentActionId = actionId;
  state.actionOpen = true;
  state.currentAbilityId = abilityId;
  state.actionContext = {
    actorId: actor.id,
    actionType: tianji ? 'tianji' : useSkill ? 'ultimate' : 'attack',
    displayAbilityId: extraActionAnimation(abilityId, catalogSkill),
    eventStart: events.length,
    phase: 'action',
    damage: new Map(),
    extra: isFreeExtra
  };
  if (typeof request.before === 'function') request.before(actor, state, events);
  if (tianji && Number(request.tianjiCost) > 0) {
    spendTianji(actor, Number(request.tianjiCost), { events, reason: 'deity-skill' });
  }
  const actionModifiers = prepareActionModifiers(events, actor, state, actionId, useSkill && !tianji);
  runProprietary(state, PROPRIETARY_HOOKS.BEFORE_ACTION, {
    actor, actionId, useSkill, skill: catalogSkill, actionType: state.actionContext.actionType, extra: isFreeExtra,
    resolveTargets: () => preparedSkill ? preparedSkill.collectTargets() : defaultAttackTargets(actor, allUnits, behavior, useSkill)
  }, events);
  if (preparedSkill) {
    executeCatalogAction(events, actor, state, preparedSkill, actionId, abilityId, actionType, assistIds);
  } else {
    const targets = defaultAttackTargets(actor, allUnits, behavior, useSkill);
    startAction(state, events, actor, actionId, targets, abilityId, actionType, assistIds);
    executeAttack(events, actionId, actor, targets,
      useSkill ? behavior.skillMultiplier : behavior.basicMultiplier, state);
  }
  finishEquipmentAction(actor, state);
  if (!useSkill && !request.warEcho) gainNormalTianji(actor, catalogSkill, events);
  state.actionContext.phase = 'after';
  if (!tianji) consumeTriggerCount(actor, useSkill ? 'ultimate' : 'attack', actionModifiers);
  processUnitTriggers(events, actor, useSkill ? 'on-skill-use' : 'on-attack', state, actionId);
  if (!tianji) processFriendlyActionTriggers(events, actor, state, actionId, useSkill);
  if (tianji) processUnitTriggers(events, actor, 'on-tianji-use', state, actionId);
  else if (useSkill) processUnitTriggers(events, actor, 'on-ultimate-use', state, actionId);
  runProprietary(state, PROPRIETARY_HOOKS.ACTION_END, {
    actor, actionId, useSkill, skill: catalogSkill, actionType: state.actionContext.actionType, extra: isFreeExtra
  }, events);
  emitAutoRevives(events, actionId, allUnits);
  emitAngerSync(events, actionId, beforeEnergy, allUnits, beforeTianji);
  finishAction(events, state, actionId);
  state.actionOpen = false;
  state.actionContext = null;
  state.currentAbilityId = 0;
  if (!tianji) applyArtifactWounds(events, actor, state, true);
}

function runRoundTrigger(events, unit, triggerType, state) {
  if (!unit || (state.triggerDepth || 0) >= 8) return;
  const raw = [];
  state.triggerDepth = (state.triggerDepth || 0) + 1;
  try {
    processTriggers(unit, triggerType, state.allUnits, state, raw);
    if (triggerType === 'on-battle-start') appendEffectResults(events, 0, raw, unit, state);
    else appendStandaloneResults(events, unit, raw, state);
  } finally {
    state.triggerDepth--;
  }
}

function startAction(state, events, actor, actionId, targets, abilityId, actionType, assistIds = []) {
  const primaryIds = targets.map(target => target.id);
  const context = state.actionContext;
  context.targetIds = primaryIds;
  // Wrath applies splash at ACTION_END. Its secondary aims must stay out of
  // targetIds, which the hook uses to exclude the original hit.
  const expanded = abilityId === 6403050101 || abilityId === 6403050103
    || (abilityId === 2504030113 && actor.skills.some(skill => Number(skill.id) === 4504030161));
  const aimList = expanded
    ? [...new Set([...primaryIds, ...enemiesOf(actor, state.allUnits).map(unit => unit.id)])]
    : primaryIds;
  const ordinaryUltimate = state.artifactCombat && context.actionType === 'ultimate' && !context.ultimateCounted;
  if (ordinaryUltimate) context.ultimateCounted = true;
  // BEFORE_ACTION may already have produced a shield, heal or hit. Insert
  // the opening packet before those events so the decoder has their owner.
  events.splice(context.eventStart ?? events.length, 0, {
    kind: 'action-start',
    id: actionId,
    srcId: actor.id,
    assistIds,
    aimList,
    abilityId,
    ...(context.displayAbilityId ? { displayAbilityId: context.displayAbilityId } : {}),
    actionType,
    ...(ordinaryUltimate ? { ordinaryUltimate: true } : {})
  });
  delete context.eventStart;
  if (state.hasWar || actor.lockTier) {
    context.equipmentHits = new Set();
    if (state.hasWar) prepareWar(actor, state, targets);
  }
}

function finishEquipmentAction(actor, state) {
  const context = state.actionContext;
  if (!context.equipmentHits || !actor.alive) return;
  context.phase = 'equipment';
  const results = [];
  const executor = new EffectExecutor(state);
  if (actor.lockTier) {
    for (const target of context.equipmentHits) resolveLock(actor, target, context.actionType, executor, results);
  }
  if (actor.war) resolveWar(actor, state, executor, results);
  if (results.length) appendEffectResults(state.events, state.currentActionId, results, actor, state);
  if (context.warEcho) {
    enqueueProprietaryAction(state, { actorId: actor.id, kind: context.actionType, warEcho: true });
  }
}

function finishAction(events, state, actionId, endKind = 'action-end') {
  const followUps = state.actionContext?.followUps;
  if (followUps) {
    events.push({ kind: endKind, id: actionId }, ...followUps.slice(0, -1));
    syncModifierReport(events, state, followUps.at(-1).id);
    events.push(followUps.at(-1));
    return;
  }
  if (endKind === 'passive-action-end') {
    events.push({ kind: endKind, id: actionId, synthetic: true });
    return;
  }
  syncModifierReport(events, state, actionId);
  events.push({ kind: endKind, id: actionId });
}

function executeCatalogAction(events, actor, state, preparedSkill, actionId, abilityId, actionType, assistIds) {
  const targets = preparedSkill.collectTargets();
  startAction(state, events, actor, actionId, targets, abilityId, actionType, assistIds);
  const outcome = preparedSkill.apply([]);
  state.actionContext.primaryResults = outcome.results;
  appendEffectResults(events, actionId, outcome.results, actor, state);
}

function resolveCast(actor, units, skill, ultimate, tianji = false) {
  const abilityId = (tianji ? actor.tianjiAbilityId : ultimate ? actor.activeAbilityId : actor.abilityId) || 1;
  if (!ultimate && abilityId === 1103060101 && skill?.thornAttack) {
    const enhanced = actor.skills.some(s => Number(s.id) === 3103060151);
    return { catalogSkill: skill, abilityId: enhanced ? 6103060102 : 6103060101, assistIds: [] };
  }
  if (!ultimate && abilityId === 1404030101 && actor.proprietary.h4040301ApocalypseUnlocked) {
    return { catalogSkill: skill, abilityId: 6404030101, assistIds: [] };
  }
  if (!ultimate && !tianji && Number(abilityId) === 1403050101 && actor.skills.some(s => Number(s.id) === 3403050131)) {
    // Both AbilityShow rows use 1688620148 on either side. Select the
    // second variant with the same enhancement that raises splash to 35%.
    const enhanced = actor.skills.some(s => Number(s.id) === 4403050163);
    return { catalogSkill: skill, abilityId: enhanced ? 6403050103 : 6403050101, assistIds: [] };
  }
  if (ultimate && !tianji && actor.role === 2010201 && /^220102011[1-3]$/.test(String(skill?.id))) {
    const evan = units.find(unit => unit.alive && unit.team === actor.team && unit.role === 2010101);
    if (evan) return { catalogSkill: superBombard(skill), abilityId: COMBINATION_ABILITY, assistIds: [evan.id] };
    if (actor.skills.some(s => Number(s.id) === 4201020162)) {
      return { catalogSkill: superBombard(skill), abilityId: 6201020102, assistIds: [] };
    }
  }
  return { catalogSkill: skill, abilityId, assistIds: [] };
}

function emitAngerSync(events, actionId, beforeEnergy, allUnits, beforeTianji = null) {
  const attrList = [];
  for (const unit of allUnits) {
    if (beforeEnergy?.has(unit.id) && unit.energy !== beforeEnergy.get(unit.id)) {
      attrList.push({ aimId: unit.id, attrType: FIGHT_ATTR.ANGER, attrValue: unit.energy, ignoreTip: true });
    }
    if (beforeTianji?.has(unit.id) && tianjiValue(unit) !== beforeTianji.get(unit.id)) {
      attrList.push({ aimId: unit.id, attrType: FIGHT_ATTR.SOUL, attrValue: tianjiValue(unit), ignoreTip: true });
    }
  }
  if (attrList.length) events.push({ kind: 'anger-sync', id: actionId, attrList });
}

function extraActionAnimation(abilityId, skill) {
  // Keep the logical skill for hooks and costs. These rows select the special
  // timeline, CalamusChaseAudioStep and the horn follow-up respectively.
  if (abilityId === 2404010123) return 6404010116;
  if (skill?.killFollowUp && [2202060112, 2202060113].includes(abilityId)) return 6202060104;
  if (skill?.h2020401HornFollowUp) return 6202040101;
  return null;
}

function executeTurn(events, actor, allUnits, state) {
  let actionId = state.nextActionId++;
  const behavior = behaviorFor(actor);
  const silenced = unitHasStatus(actor, 'silence');
  const useSkill = actor.activeAbilityId !== null && actor.energy >= FIGHT_ENERGY_MAX && !silenced;
  const actionKind = useSkill ? 'ultimate' : 'attack';
  const actionType = useSkill ? 2 : 1;
  const beforeEnergy = new Map(allUnits.map(unit => [unit.id, unit.energy]));
  const beforeTianji = new Map(allUnits.map(unit => [unit.id, tianjiValue(unit)]));
  const team = allUnits.filter(unit => unit.team === actor.team);
  const skill = resolveActionSkill(actor, useSkill, state.skillDatabase);
  const { catalogSkill, abilityId, assistIds } = resolveCast(actor, allUnits, skill, useSkill);
  state.currentActionId = actionId;
  state.actionOpen = true;
  state.currentAbilityId = abilityId;
  state.actionContext = { actorId: actor.id, actionType: actionKind, phase: 'before', damage: new Map(), eventStart: events.length };
  runProprietary(state, PROPRIETARY_HOOKS.ACTION_START, {
    actor, actionId, useSkill, actionType: state.actionContext.actionType
  }, events);
  processUnitTriggers(events, actor, 'on-turn-start', state, actionId);
  const actionModifiers = prepareActionModifiers(events, actor, state, actionId, useSkill);
  if (useSkill) actor.energy = 0;
  state.actionContext.phase = 'action';
  const preparedSkill = catalogSkill ? prepareSkillAction(catalogSkill, actor, allUnits, state) : null;
  // "释放终结技前，额外摧毁敌方全体15%的护盾" style clauses run here, after
  // the turn-start and before-ultimate triggers and before any damage.
  runProprietary(state, PROPRIETARY_HOOKS.BEFORE_ACTION, {
    actor, actionId, useSkill, skill: catalogSkill, actionType: state.actionContext.actionType,
    resolveTargets: () => preparedSkill ? preparedSkill.collectTargets() : defaultAttackTargets(actor, allUnits, behavior, useSkill)
  }, events);

  if (preparedSkill) {
    executeCatalogAction(events, actor, state, preparedSkill, actionId, abilityId, actionType, assistIds);
  } else if (useSkill && behavior.skill === 'area') {
    const targets = chooseTargets(actor, allUnits, 'all');
    startAction(state, events, actor, actionId, targets, abilityId, actionType, assistIds);
    executeAttack(events, actionId, actor, targets, behavior.skillMultiplier, state);
  } else if (useSkill && behavior.skill === 'kill-chain') {
    while (enemiesOf(actor, allUnits).length) {
      const targets = chooseTargets(actor, allUnits, 'front');
      startAction(state, events, actor, actionId, targets, abilityId, actionType, assistIds);
      executeAttack(events, actionId, actor, targets, behavior.skillMultiplier, state);
      if (targets[0].alive || !enemiesOf(actor, allUnits).length) break;
      events.push({ kind: 'action-end', id: actionId });
      actionId = state.nextActionId++;
    }
  } else if (useSkill && behavior.skill === 'execute') {
    const targets = chooseTargets(actor, allUnits, 'lowest');
    startAction(state, events, actor, actionId, targets, abilityId, actionType, assistIds);
    executeAttack(events, actionId, actor, targets, behavior.skillMultiplier, state, target => {
      return (1 - target.hp / target.maxHp) * actor.attack * 1.4;
    });
  } else if (useSkill && behavior.skill === 'front-row-all') {
    const targets = chooseTargets(actor, allUnits, 'front-row-all');
    startAction(state, events, actor, actionId, targets, abilityId, actionType, assistIds);
    executeAttack(events, actionId, actor, targets, behavior.skillMultiplier, state);
  } else if (useSkill && behavior.skill === 'heavy-strike') {
    const targets = chooseTargets(actor, allUnits, 'front');
    startAction(state, events, actor, actionId, targets, abilityId, actionType, assistIds);
    executeAttack(events, actionId, actor, targets, behavior.skillMultiplier, state);
  } else if (useSkill && behavior.skill === 'shield') {
    const targets = chooseTargets(actor, allUnits, 'front');
    const shieldTargets = chooseShieldTargets(actor, allUnits, 1);
    startAction(state, events, actor, actionId, [...targets, ...shieldTargets], abilityId, actionType, assistIds);
    executeAttack(events, actionId, actor, targets, behavior.skillMultiplier, state);
    for (const target of shieldTargets) applyShield(events, actionId, target, target.maxHp * 0.18);
  } else if (useSkill && behavior.skill === 'revive-or-shield') {
    const deadAlly = team.filter(unit => !unit.alive).sort(byLocation)[0];
    if (deadAlly) {
      startAction(state, events, actor, actionId, [deadAlly], abilityId, actionType, assistIds);
      deadAlly.alive = true;
      deadAlly.hp = Math.max(1, Math.floor(deadAlly.maxHp * 0.35));
      clearShield(deadAlly);
      deadAlly.energy = 0;
      events.push({ kind: 'revive', id: actionId, aimId: deadAlly.id, hp: deadAlly.hp });
    } else {
      const shieldTargets = chooseShieldTargets(actor, allUnits, 2);
      startAction(state, events, actor, actionId, shieldTargets, abilityId, actionType, assistIds);
      for (const target of shieldTargets) applyShield(events, actionId, target, target.maxHp * 0.14);
    }
  } else {
    const targets = selectNormalAttackTargets(actor, allUnits);
    startAction(state, events, actor, actionId, targets, abilityId, actionType, assistIds);
    executeAttack(events, actionId, actor, targets, behavior.basicMultiplier, state);
  }

  finishEquipmentAction(actor, state);
  if (!useSkill) {
    if (canGainEnergy(actor)) {
      actor.energy = Math.min(FIGHT_ENERGY_MAX, actor.energy + FIGHT_ENERGY_GAIN * (1 + effectiveEnergyBonus(actor)));
    }
    gainNormalTianji(actor, catalogSkill, events);
  }
  state.actionContext.phase = 'after';
  consumeTriggerCount(actor, useSkill ? 'ultimate' : 'attack', actionModifiers);
  processUnitTriggers(events, actor, useSkill ? 'on-skill-use' : 'on-attack', state, actionId);
  processFriendlyActionTriggers(events, actor, state, actionId, useSkill);
  if (useSkill) processUnitTriggers(events, actor, 'on-ultimate-use', state, actionId);
  processUnitTriggers(events, actor, 'on-turn-end', state, actionId);
  runProprietary(state, PROPRIETARY_HOOKS.ACTION_END, {
    actor, actionId, useSkill, skill: catalogSkill, actionType: state.actionContext.actionType
  }, events);
  emitAutoRevives(events, actionId, allUnits);
  emitAngerSync(events, actionId, beforeEnergy, allUnits, beforeTianji);
  finishAction(events, state, actionId);
  state.actionOpen = false;
  state.actionContext = null;
  state.currentAbilityId = 0;
  applyArtifactWounds(events, actor, state, true);
  drainProprietaryActions(events, state);
  flushFullTianji(events, allUnits, state);
}

function validateTeams(attackers, defenders) {
  if (!Array.isArray(attackers) || !attackers.length) throw new Error('Attacker team is empty');
  if (!Array.isArray(defenders) || !defenders.length) throw new Error('Defender team is empty');
  if (attackers.length > 6 || defenders.length > 6) throw new Error('Battle team exceeds six units');
  if (attackers.length + defenders.length > MAX_ACTIVE_UNITS) throw new Error('Battle unit count exceeds limit');
  const ids = new Set();
  for (const unit of [...attackers, ...defenders]) {
    if (ids.has(unit.id)) throw new Error('Battle unit id is duplicated');
    ids.add(unit.id);
  }
}

// HeroTable.FetterEffectLineup 921018 / 921030. Each pair has two
// descriptions but shares one opening hit, independent of normal turns.
const OPENING_PAIRS = [
  { caster: 3030601, partner: 3030201, burns: true },
  { caster: 4020201, partner: 4020301, burns: false }
];

function executeOpeningPairs(events, state) {
  const executor = new EffectExecutor(state);
  for (const team of [state.firstTeam, 3 - state.firstTeam]) {
    const member = role => state.allUnits.find(unit => unit.team === team && unit.role === role && unit.alive);
    for (const pair of OPENING_PAIRS) {
      const actor = member(pair.caster);
      const partner = member(pair.partner);
      if (!actor || !partner) continue;
      const targets = enemiesOf(actor, state.allUnits).sort(byLocation);
      if (!targets.length) return;
      const id = state.nextActionId++;
      const beforeEnergy = new Map(state.allUnits.map(unit => [unit.id, unit.energy]));
      const beforeTianji = new Map(state.allUnits.map(unit => [unit.id, tianjiValue(unit)]));
      // Neither pair has a CombinationShow row. Use the passive ParseOther
      // window so the client plays the actual hits without an unrelated cast.
      state.currentActionId = id;
      state.currentAbilityId = 0;
      state.actionOpen = true;
      const aimList = targets.map(unit => unit.id);
      state.actionContext = { actorId: actor.id, actionType: 'passive', phase: 'action', damage: new Map(), targetIds: aimList };
      events.push({ kind: 'passive-action-start', id, srcId: actor.id, assistIds: [partner.id],
        aimList, abilityId: 0, actionType: 1, synthetic: true });
      const magnitude = (effectiveAttack(actor) + effectiveAttack(partner)) * 0.2;
      const results = [];
      for (const target of targets) {
        const hit = executor.executeDamage({ magnitude, variance: 1, canCrit: false }, actor, target);
        if (hit) results.push(hit);
        if (!pair.burns || !target.alive || hit?.dodged || state.random() >= 0.7) continue;
        const burn = executor.executeStatus({
          statusType: STATUS_TYPES.BURN, stackGroup: 'opening-storm', duration: 2,
          dispellable: false, roundStartDamage: { attackRatio: 0.2 }
        }, actor, target);
        if (burn) results.push(burn);
      }
      appendEffectResults(events, id, results, actor, state);
      emitAutoRevives(events, id, state.allUnits);
      emitAngerSync(events, id, beforeEnergy, state.allUnits, beforeTianji);
      finishAction(events, state, id, 'passive-action-end');
      state.actionOpen = false;
      state.actionContext = null;
      state.currentActionId = 0;
      drainProprietaryActions(events, state);
    }
  }
}

function executeArtifactAction(events, state, side, slot, commit) {
  const actor = side.actor;
  const redirected = slot.abilityId !== slot.row.tid;
  if (redirected) {
    // Silver Bow's paid row owns the card cooldown. Its separate animation
    // row owns the hits and has no cost. ActionAfter tracks the exact ab_tid.
    const paidActionId = state.nextActionId++;
    events.push({
      kind: 'passive-action-start', id: paidActionId, srcId: actor.id,
      aimList: [], abilityId: slot.row.tid, actionType: 2
    });
    commit(paidActionId);
    events.push({ kind: 'passive-action-end', id: paidActionId });
  }
  const actionId = state.nextActionId++;
  const beforeEnergy = new Map(state.allUnits.map(unit => [unit.id, unit.energy]));
  const beforeTianji = new Map(state.allUnits.map(unit => [unit.id, tianjiValue(unit)]));
  state.currentActionId = actionId;
  state.actionOpen = true;
  state.currentAbilityId = slot.abilityId;
  state.actionContext = { actorId: actor.id, actionType: 'artifact', phase: 'action', damage: new Map() };
  startAction(state, events, actor, actionId, [], slot.abilityId, 2);
  const action = events.at(-1);
  if (!redirected) commit(actionId);
  const results = executeArtifactEffects(slot.row, slot.abilityId, side, state);
  const aims = artifactAims(slot.row, results);
  action.aimList = aims;
  state.actionContext.targetIds = aims;
  appendEffectResults(events, actionId, results, actor, state);
  emitAutoRevives(events, actionId, state.allUnits);
  emitAngerSync(events, actionId, beforeEnergy, state.allUnits, beforeTianji);
  finishAction(events, state, actionId);
  state.actionOpen = false;
  state.actionContext = null;
  state.currentAbilityId = 0;
  drainProprietaryActions(events, state);
  flushFullTianji(events, state.allUnits, state);
}

function applyArtifactWounds(events, unit, state, afterAction = false) {
  if (!state.artifactCombat || !unit.alive) return;
  // ActionAfter routes an ability of 0 to ParseOther for effects without a
  // cast animation. Harm still needs a real action ID and a closing packet.
  processSpearWounds(unit, state, afterAction, (captain, result) =>
    appendStandaloneResults(events, captain, [result], state, 0));
}

export function simulateBattle({ attackers, defenders, captains = [], seed = 1, maxRounds = 30, firstTeam = 1, heroSkillMultipliers }) {
  validateTeams(attackers, defenders);
  if (!Number.isSafeInteger(maxRounds) || maxRounds < 1 || maxRounds > 100) throw new Error('maxRounds is invalid');
  const skillDatabase = loadSkillDatabase();
  const attackerTeam = attackers.map(unit => normalizeUnit({ ...unit, team: 1 }, skillDatabase));
  const defenderTeam = defenders.map(unit => normalizeUnit({ ...unit, team: 2 }, skillDatabase));
  const allUnits = [...attackerTeam, ...defenderTeam];
  const events = [];
  const turnState = {
    seed: (Number(seed) >>> 0) || 1,
    firstTeam: firstTeam === 2 ? 2 : 1,
    nextActionId: 1,
    currentActionId: 0,
    // FightTable.Ability id of the action currently being reported, used as
    // pb_buff_obj.ab_tid when a status is applied inside that action.
    currentAbilityId: 0,
    actionOpen: false,
    round: 0,
    skillDatabase,
    heroSkillMultipliers,
    allUnits,
    random: null,
    triggerDepth: 0,
    handlingDamageTriggers: false,
    artifactCombat: captains.some(captain => captain.artifactSkills?.some(Boolean)) ? createArtifactCombat(captains) : null,
  };
  turnState.random = () => nextRandom(turnState);
  // Proprietary helpers emit their own events; give them the stream the rest of
  // the engine writes to so a shield destruction or a summon absorb is visible
  // in the same report order.
  turnState.events = events;
  for (const unit of allUnits) {
    if (!unit.equipment?.abilityId) continue;
    if (unit.equipment.tid === 1201219 && unit.role === 2020601) registerA12(unit);
    if (unit.equipment.tid === 1202919) {
      registerB01(unit, turnState);
      turnState.hasWar = true;
    }
  }
  // register passive triggers
  for (const u of allUnits) {
    registerPassiveTriggers(u, skillDatabase, turnState);
  }
  // CORE-BATTLE-B: description-backed proprietary declarations (天极值, 超凡生命,
  // summons, layers, domains) and their hooks. Declarations that cannot be
  // matched against the shipped description stay inactive.
  turnState.proprietaryQueue = [];
  for (const unit of allUnits) initProprietaryBattle(unit, turnState, events);
  if (typeof initAssistFetterBattle === 'function') {
    for (const unit of allUnits) initAssistFetterBattle(unit, turnState, events);
  }
  // FightBloodNode:Init only reads ANGER; sync any non-zero opening 天极值 (SOUL=69)
  // via standalone pb_fat_attr_sync (id=0) so the client lights the soul dots.
  const initialSoulAttrs = allUnits
    .filter(unit => tianjiValue(unit) > 0)
    .map(unit => ({ aimId: unit.id, attrType: FIGHT_ATTR.SOUL, attrValue: tianjiValue(unit), ignoreTip: true }));
  if (initialSoulAttrs.length) events.push({ kind: 'anger-sync', id: 0, attrList: initialSoulAttrs });
  let result = BATTLE_RESULT.DRAW;
  let overRound = 0;

  for (let round = 1; round <= maxRounds; round++) {
    events.push({ kind: 'round-start', round });
    if (round === 1) {
      for (const unit of living(allUnits)) runRoundTrigger(events, unit, 'on-battle-start', turnState);
      executeOpeningPairs(events, turnState);
    }
    turnState.round = round;
    for (const unit of allUnits) resetRoundTriggers(unit);
    for (const unit of allUnits) resetProprietaryRound(unit);
    const roundStartEnergy = new Map(allUnits.map(unit => [unit.id, unit.energy]));
    const roundStartTianji = new Map(allUnits.map(unit => [unit.id, tianjiValue(unit)]));
    runProprietary(turnState, PROPRIETARY_HOOKS.ROUND_START, { round }, events);
    emitAngerSync(events, 0, roundStartEnergy, allUnits, roundStartTianji);
    for (const unit of living(allUnits)) runRoundTrigger(events, unit, 'on-round-start', turnState);
    for (const unit of living(allUnits)) {
      processRoundStartStatusTicks(unit, turnState, (caster, result) =>
        appendStandaloneResults(events, caster, [result], turnState, 0));
    }
    syncModifierReport(events, turnState);
    runArtifactActions(events, turnState, executeArtifactAction, 'round-start');
    flushFullTianji(events, allUnits, turnState);
    if (!living(attackerTeam).length || !living(defenderTeam).length) {
      events.push({ kind: 'round-end', round });
      overRound = round;
      result = !living(defenderTeam).length ? BATTLE_RESULT.WIN : BATTLE_RESULT.LOSS;
      break;
    }
    const order = buildTurnOrder(allUnits, turnState.firstTeam);
    for (const actor of order) {
      if (!actor.alive) continue;
      if (!living(attackerTeam).length || !living(defenderTeam).length) break;
      if (unitHasStatus(actor, 'stun', 'freeze', STATUS_TYPES.ATONEMENT_COFFIN)
        || actor.debuffs?.some(status => status.preventAction === true)) {
        events.push({ kind: 'status-skip', round, srcId: actor.id });
        continue;
      }
      applyArtifactWounds(events, actor, turnState);
      if (actor.alive) executeTurn(events, actor, allUnits, turnState);
      runArtifactActions(events, turnState, executeArtifactAction);
      if (!living(attackerTeam).length || !living(defenderTeam).length) break;
    }
    for (const unit of living(allUnits)) runRoundTrigger(events, unit, 'on-round-end', turnState);
    for (const unit of living(allUnits)) {
      if (expireTimedShields(unit, round) > 0) events.push({ kind: 'shield', id: 0, aimId: unit.id, shield: unit.shield });
      processRoundEndStatusTicks(unit, turnState, (caster, result) => {
        const beforeEnergy = result.type === 'energy' ? new Map([[unit.id, result.oldEnergy]]) : undefined;
        appendStandaloneResults(events, caster, [result], turnState, 0, beforeEnergy);
      });
      const raw = [];
      processBuffTicks(unit, turnState, raw);
      appendStandaloneResults(events, unit, raw, turnState);
    }
    const roundEndEnergy = new Map(allUnits.map(unit => [unit.id, unit.energy]));
    const roundEndTianji = new Map(allUnits.map(unit => [unit.id, tianjiValue(unit)]));
    runProprietary(turnState, PROPRIETARY_HOOKS.ROUND_END, { round }, events);
    emitAngerSync(events, 0, roundEndEnergy, allUnits, roundEndTianji);
    advanceDomains(turnState);
    syncModifierReport(events, turnState);
    drainProprietaryActions(events, turnState);
    runArtifactActions(events, turnState, executeArtifactAction, 'round-end');
    flushFullTianji(events, allUnits, turnState);
    if (turnState.hasWar) for (const unit of allUnits) expireWar(unit, round);
    events.push({ kind: 'round-end', round });
    overRound = round;
    if (!living(defenderTeam).length) {
      result = BATTLE_RESULT.WIN;
      break;
    }
    if (!living(attackerTeam).length) {
      result = BATTLE_RESULT.LOSS;
      break;
    }
  }

  events.push({ kind: 'battle-end', result });
  return {
    result,
    overRound,
    events,
    actionCount: turnState.nextActionId - 1,
    attackers: attackerTeam.map(unit => ({ id: unit.id, hp: unit.hp, maxHp: unit.maxHp, shield: unit.shield, energy: unit.energy, alive: unit.alive })),
    defenders: defenderTeam.map(unit => ({ id: unit.id, hp: unit.hp, maxHp: unit.maxHp, shield: unit.shield, energy: unit.energy, alive: unit.alive })),
    pendingRevives: allUnits.filter(unit => !unit.alive && unit.reviveOnce).map(unit => unit.id)
  };
}

export function battleBehaviorFor(unit) {
  return behaviorName(unit);
}
