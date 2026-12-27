/**
 * Skill integration layer - loads skill definitions and applies effects
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EffectExecutor } from './effect-executor.mjs';
import { selectAdjacentAttackTargets, selectNormalAttackTargets, TargetSelector } from './target-selector.mjs';
import { DAMAGE_TYPES, HEAL_TYPES, TARGET_TYPES, DURATION_TYPES, TRIGGER_TYPES } from './effect-types.mjs';
import { commonSkillEffect, commonSkillEffects, commonSkillStatModifier, commonSkillTriggerType } from './common-skill-rules.mjs';
import { proprietarySkillEffects, proprietaryTriggerAllowed } from './proprietary-rules.mjs';
import { isTianjiAbility } from '../../config/fight-ability-types.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const heroActionSources = new Set(['ability-level:normal', 'ability-level:active', 'hero-tianji']);
const attackScaledDamageTypes = [DAMAGE_TYPES.PHYSICAL, DAMAGE_TYPES.MAGICAL, DAMAGE_TYPES.TRUE];
const scaledHealTypes = [
  HEAL_TYPES.PERCENT_ATTACK, HEAL_TYPES.PERCENT_MAX_HP, HEAL_TYPES.PERCENT_MISSING_HP, HEAL_TYPES.PERCENT_DAMAGE_DEALT
];

export function editableHeroSkillMultiplier(skill, effect) {
  if (!heroActionSources.has(skill?.skillSource) || skill.status !== 'Executable' || skill.killFollowUp
      || ['project fallback', 'metadata fallback'].includes(skill.category) || !skill.implementation?.effects?.length
      || !Number.isFinite(effect?.multiplier) || effect.multiplier <= 0) return null;
  if (effect.type === 'damage' && !effect.damageBasis && attackScaledDamageTypes.includes(effect.damageType)) return 'damage';
  if (effect.type === 'heal' && scaledHealTypes.includes(effect.healType)) return 'heal';
  return null;
}

const SKILL_DATABASE_PATH = path.join(__dirname, '../../config/skill-database.json');
let cachedSkillDatabase;
const heroSkillsIndexByDb = new WeakMap();
const skillByIdIndexByDb = new WeakMap();

/**
 * Load skill database
 */
export function loadSkillDatabase() {
  if (cachedSkillDatabase !== undefined) return cachedSkillDatabase;
  try {
    const data = fs.readFileSync(SKILL_DATABASE_PATH, 'utf8');
    cachedSkillDatabase = JSON.parse(data);
    return cachedSkillDatabase;
  } catch (error) {
    console.error('Failed to load skill database:', error);
    return null;
  }
}

function getSkillByIdMap(skillDatabase) {
  const heroes = skillDatabase?.heroes;
  if (!Array.isArray(heroes)) return null;
  let entry = skillByIdIndexByDb.get(skillDatabase);
  if (!entry || entry.heroCount !== heroes.length) {
    const map = new Map();
    for (const hero of heroes) {
      if (!Array.isArray(hero?.skills)) continue;
      for (const skill of hero.skills) {
        if (skill && !map.has(skill.id)) map.set(skill.id, skill);
      }
    }
    entry = { heroCount: heroes.length, map };
    skillByIdIndexByDb.set(skillDatabase, entry);
  }
  return entry.map;
}

function getHeroSkillsMap(skillDatabase) {
  const heroes = skillDatabase?.heroes;
  if (!Array.isArray(heroes)) return null;
  let entry = heroSkillsIndexByDb.get(skillDatabase);
  if (!entry || entry.heroCount !== heroes.length) {
    const map = new Map();
    for (const hero of heroes) {
      const key = String(hero?.id);
      if (!map.has(key)) map.set(key, Array.isArray(hero?.skills) ? hero.skills : []);
    }
    entry = { heroCount: heroes.length, map };
    heroSkillsIndexByDb.set(skillDatabase, entry);
  }
  return entry.map;
}

/**
 * Get skill definition by ID
 */
export function getSkillById(skillId, skillDatabase) {
  if (!skillDatabase) return null;
  const map = getSkillByIdMap(skillDatabase);
  if (map) return map.get(skillId) ?? null;

  for (const hero of skillDatabase.heroes ?? []) {
    const skill = hero.skills.find(s => s.id === skillId);
    if (skill) return skill;
  }

  return null;
}

/**
 * Get skill definition for a hero
 */
export function getHeroSkills(heroId, skillDatabase) {
  if (!skillDatabase) return [];
  const key = String(heroId);
  const map = getHeroSkillsMap(skillDatabase);
  if (map) return map.get(key) ?? [];

  const hero = (skillDatabase.heroes ?? []).find(h => String(h.id) === key);
  return hero ? hero.skills : [];
}

/**
 * Resolve the catalog skill used by one battle action.
 *
 * The legacy role-only lookup may use catalog types. For an explicit loadout
 * an active action can use only its own ID; missing effects use the engine's
 * compatibility behavior, never another skill's effects.
 */
export function resolveActionSkill(unit, useSkill, skillDatabase) {
  if (!skillDatabase || !unit) return null;
  if (useSkill && unit.activeAbilityId === null) return null;
  const skills = Array.isArray(unit.skills) ? unit.skills : getHeroSkills(unit.role ?? unit.id, skillDatabase);
  const actionId = String(useSkill ? (unit.activeAbilityId ?? unit.abilityId ?? '') : (unit.abilityId ?? ''));
  if (useSkill && (unit.activeAbilityId === null || isTianjiAbility(actionId))) return null;
  const exact = skills.find(skill => String(skill.id) === actionId);
  if (exact) return exact;
  if (!useSkill) return skills.find(skill => skill.type === 'Normal') ?? null;
  if (Array.isArray(unit.skills) && unit.legacyCatalogActionFallback !== true) return null;
  const ultimates = skills.filter(skill => skill.type === 'Ultimate');
  return ultimates.find(skill => {
    if (isTianjiAbility(skill.id)) return false;
    const implementation = skill.implementation;
    if (!implementation) return false;
    const metadataFallback = skill.category === 'metadata fallback'
      || implementation.category === 'metadata fallback'
      || (implementation.requiresInvestigation === true
        && implementation.resolvedDescription === false
        && implementation.catalogTypeMatch !== true);
    return !metadataFallback && (implementation.category === 'description-inferred'
      || implementation.resolvedDescription === true
      || implementation.catalogTypeMatch === true);
  })
    ?? null;
}

/**
 * Convert catalog skill to effect definition
 * This is a placeholder - will be enhanced with FightTable data
 */
export function skillToEffect(skill, skillDatabase) {
  if (!skill || skill.status === 'MetadataOnly') return null;
  // Prefer stored explicit single effect
  if (skill.implementation && Array.isArray(skill.implementation.effects) && skill.implementation.effects.length === 1) {
    return commonSkillEffect(skill, { ...skill.implementation.effects[0] });
  }
  if (skill.implementation && Array.isArray(skill.implementation.effects) && skill.implementation.effects.length > 1) {
    // Return first as representative; callers needing all should use skillToEffects
    return commonSkillEffect(skill, { ...skill.implementation.effects[0] });
  }
  if (!skill.implementation) {
    return null;
  }
  const impl = skill.implementation;
  if (impl.ability) {
    const ability = impl.ability;
    const abilityDes = impl.abilityDes;

    // Determine effect type based on ability.type and dmg_type
    // This is a simplified mapping - will be refined with FightTable.Effect data
    let effectType = 'damage';
    let targetType = TARGET_TYPES.SINGLE;

    // Simple heuristic based on catalog description
    if (skill.description) {
      const desc = skill.description.toLowerCase();
      if (desc.includes('治疗') || desc.includes('恢复') || desc.includes('回复')) {
        effectType = 'heal';
      } else if (desc.includes('护盾') || desc.includes('获得护盾')) {
        effectType = 'shield';
      } else if (desc.includes('全体') || desc.includes('全员') || desc.includes('all')) {
        targetType = TARGET_TYPES.ALL_ENEMIES;
      } else if (desc.includes('前排') || desc.includes('front row')) {
        targetType = TARGET_TYPES.FRONT_ROW;
      } else if (desc.includes('后排') || desc.includes('back row')) {
        targetType = TARGET_TYPES.BACK_ROW;
      } else if (desc.includes('生命最低') || desc.includes('lowest hp')) {
        targetType = TARGET_TYPES.LOWEST_HP;
      }
    }

    // Build effect definition
    const effect = {
      type: effectType,
      target: {
        targetType,
      },
      effect: {},
      duration: {
        durationType: DURATION_TYPES.INSTANT,
      },
      chance: 1.0,
    };

    // Add effect-specific parameters
    if (effectType === 'damage') {
      effect.effect = {
        damageType: 'physical',
        multiplier: 2.0, // Default multiplier, will be refined with FightTable data
        canCrit: true,
      };
    } else if (effectType === 'heal') {
      effect.effect = {
        healType: 'percent-attack',
        multiplier: 0.5, // Default multiplier, will be refined
        overheal: false,
      };
    } else if (effectType === 'shield') {
      effect.effect = {
        shieldType: 'percent-max-hp',
        multiplier: 0.1, // Default multiplier, will be refined
      };
    }

    return effect;
  }

  return null;
}

/**
 * Convert catalog skill to effect definitions (array)
 * Prefers stored implementation.effects if present; falls back to heuristic single.
 */
export function skillToEffects(skill, skillDatabase) {
  if (!skill || skill.status === 'MetadataOnly') return [];

  // Stored explicit effects
  if (skill.implementation && Array.isArray(skill.implementation.effects) && skill.implementation.effects.length) {
    return proprietarySkillEffects(skill, commonSkillEffects(skill, skill.implementation.effects.map(e => ({ ...e }))));
  }

  // Fallback to single heuristic
  const single = skillToEffect(skill, skillDatabase);
  return single ? proprietarySkillEffects(skill, [single]) : [];
}

function passesChance(chance, executor) {
  if (chance === undefined || chance === null) return true;
  const value = Number(chance);
  if (!Number.isFinite(value)) return false;
  if (value >= 1) return true;
  if (value <= 0) return false;
  return executor.random() < value;
}

function executorEffect(effectDefinition, sourceSkill) {
  const effect = { ...(effectDefinition.effect || {}) };
  for (const key of ['duration', 'unique', 'refresh', 'trigger', 'triggers', 'maxStacks', 'conditionKey']) {
    if (effectDefinition[key] !== undefined) effect[key] = effectDefinition[key];
  }
  effect.sourceSkill ??= sourceSkill;
  return effect;
}

export function prepareSkillAction(skill, actor, allUnits, state) {
  const skillDatabase = state.skillDatabase || (skill && loadSkillDatabase());
  const effects = skillDatabase ? skillToEffects(skill, skillDatabase) : [];
  const overrides = state.heroSkillMultipliers?.get(actor.role)?.get(Number(skill?.id));
  for (const [index, multiplier] of overrides ?? []) {
    const definition = effects[index];
    if (editableHeroSkillMultiplier(skill, definition?.effect)) {
      effects[index] = { ...definition, effect: { ...definition.effect, multiplier } };
    }
  }
  const definitions = effects.filter(definition => definition?.effect);
  const selector = new TargetSelector(state);
  const selections = new Map();
  // Determine the anchor before any hit can kill it. The primary target
  // remains first in both the animation and the damage packet.
  const enhancedNormal = (Number(skill?.id) === 1404030101 && actor.proprietary?.h4040301ApocalypseUnlocked)
    || (Number(skill?.id) === 1404040101 && actor.proprietary?.h4040401ApocalypseUnlocked);
  const enhancedTargets = enhancedNormal ? selectAdjacentAttackTargets(actor, allUnits) : null;
  const targetsFor = definition => {
    if (enhancedTargets) return enhancedTargets;
    const target = definition.target ?? {};
    const key = typeof definition.targetGroup === 'string' && definition.targetGroup ? definition.targetGroup
      : target.targetType === TARGET_TYPES.PRIORITY_ENEMY_ROW ? TARGET_TYPES.PRIORITY_ENEMY_ROW : definition;
    if (!selections.has(key)) {
      const defaultNormal = skill.type === 'Normal' && (target.targetType || TARGET_TYPES.SINGLE) === TARGET_TYPES.SINGLE
        && !target.filter && !target.priority;
      selections.set(key, defaultNormal ? selectNormalAttackTargets(actor, allUnits)
        : selector.selectTargets(target, actor, allUnits, state));
    }
    return selections.get(key);
  };
  const sorted = targets => [...targets.values()].sort((left, right) =>
    Number(left.loc) - Number(right.loc) || Number(left.id) - Number(right.id));

  return {
    collectTargets() {
      if (enhancedTargets) return enhancedTargets;
      const visible = new Map();
      for (const definition of definitions) {
        if (definition.includeInActionTargets === false) continue;
        for (const target of targetsFor(definition)) visible.set(target.id, target);
      }
      return sorted(visible);
    },
    apply(events) {
      if (skill && !definitions.length) {
        console.warn(skillDatabase ? `No effect definition for skill ${skill.id}` : 'Skill database not available');
      }
      const executor = new EffectExecutor(state);
      const affected = new Map();
      const results = [];
      const damageByGroup = new Map();
      const canApply = (definition, target) => {
        if (typeof definition.condition === 'function' && !definition.condition(actor, target, state)) return false;
        if (definition.conditionKey && !evaluateConditionKey(definition.conditionKey, actor, allUnits, state, target)) return false;
        return passesChance(definition.chance, executor);
      };
      for (const definition of definitions) {
        const targets = targetsFor(definition);
        const effect = executorEffect(definition, skill.id);
        if (effect.type === 'defense-transfer') {
          for (const target of targets) affected.set(target.id, target);
          const transfers = executor.executeDefenseTransfer(effect, actor, targets.filter(target => canApply(definition, target)));
          events.push(...transfers);
          results.push(...transfers);
          continue;
        }
        if (effect.type === 'heal' && definition.healFromDamageGroup) {
          const damage = damageByGroup.get(definition.healFromDamageGroup) ?? 0;
          if (damage <= 0) continue;
          effect.scopedHpDamage = damage;
        }
        for (const target of targets) {
          affected.set(target.id, target);
          if (!canApply(definition, target)) continue;
          const result = executor.executeEffect(effect, actor, target);
          if (result) {
            if (result.type === 'damage' && definition.damageGroup) {
              const key = definition.damageGroup;
              damageByGroup.set(key, (damageByGroup.get(key) ?? 0) + result.hpDamage);
            }
            events.push(result);
            results.push(result);
          }
        }
      }
      return { targets: sorted(affected), results };
    },
  };
}

export function applySkillEffects(skill, actor, allUnits, state, events) {
  return prepareSkillAction(skill, actor, allUnits, state).apply(events);
}

/**
 * Register passive triggers for a unit
 */
export function registerPassiveTriggers(unit, skillDatabase, state) {
  if (!skillDatabase) return;

  const skills = Array.isArray(unit.skills)
    ? unit.skills
    : getHeroSkills(unit.role ?? unit.id, skillDatabase);
  const triggers = [];
  const passiveModifiers = [];

  for (const skill of skills) {
    const passive = skill.type === 'Passive' || skill.type === 'Mastery';
    const equippedUltimate = skill.type === 'Ultimate' && Number(skill.id) === unit.activeAbilityId;
    if (!passive && !equippedUltimate) continue;
    const modifier = passive ? commonSkillStatModifier(skill) : null;
    if (modifier) {
      passiveModifiers.push(modifier);
      continue;
    }

    // Prefer stored triggers from implementation
    const storedTriggers = skill.implementation && Array.isArray(skill.implementation.triggers)
      ? skill.implementation.triggers : null;

    if (Array.isArray(storedTriggers)) {
      for (const t of storedTriggers) {
        if (!passive && (t.triggerType !== 'on-battle-start' || !t.effect)) continue;
        // CORE-BATTLE-B: retire catalog approximations a proprietary rule replaces
        // without erasing the registered metadata entry expected by hero validation tests.
        const supersededByProprietary = !proprietaryTriggerAllowed(skill, t);
        const rawEffect = t.effect ? commonSkillEffect(skill, { ...t.effect }) : skillToEffect(skill, skillDatabase);
        // CORE-BATTLE-B: per-skill damage ceilings apply to triggered effects too.
        const effect = rawEffect ? (proprietarySkillEffects(skill, [rawEffect])[0] ?? rawEffect) : rawEffect;
        const triggerType = commonSkillTriggerType(skill, t.triggerType);
        const permanentStatModifier = effect?.effect?.type === 'stat-modifier'
          && effect.duration?.durationType === 'permanent';
        // Conditional passives describe a state while their condition holds.
        // Reapplying that state every round must refresh it rather than append
        // another permanent copy. The same applies to on-buff-gain auras, whose
        // own stat gain would otherwise feed back into the trigger.
        if (permanentStatModifier
          && (t.conditionKey || t.triggerType === 'on-buff-gain')
          && effect.unique === undefined
          && !(Number(effect.maxStacks) > 0)) {
          effect.unique = true;
        }
        triggers.push({
          id: `${skill.id}_${unit.id}_${triggers.length}`,
          triggerType,
          sourceSkill: skill.id,
          condition: null,
          conditionKey: t.conditionKey || null,
          cooldown: t.cooldown || 0,
          cooldownMax: t.cooldown || 0,
          cooldownRound: null,
          chance: t.chance ?? null,
          maxTriggers: t.maxTriggers || 0,
          oncePerBattle: !!t.oncePerBattle,
          oncePerRound: !!t.oncePerRound
            || (permanentStatModifier && t.triggerType === 'on-buff-gain'),
          effect,
          priority: t.priority || 0,
          triggered: false,
          triggeredThisRound: false,
          triggersUsed: 0,
          supersededByProprietary,
        });
      }
      continue;
    }

    // Fallback: infer trigger type from description
    if (!passive) continue;
    const desc = skill.description || '';
    const triggerType = inferTriggerType(desc);
    if (triggerType) {
      triggers.push({
        id: `${skill.id}_${unit.id}`,
        triggerType,
        sourceSkill: skill.id,
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: skillToEffect(skill, skillDatabase),
        priority: 0,
        triggered: false,
        triggeredThisRound: false,
        triggersUsed: 0,
      });
    }
  }

  unit.triggers = triggers;
  unit.passiveModifiers = passiveModifiers;
}

/**
 * Infer trigger type from description
 */
function inferTriggerType(description) {
  const desc = description.toLowerCase();

  if (desc.includes('普攻') || desc.includes('normal attack')) {
    return TRIGGER_TYPES.ON_ATTACK;
  } else if (desc.includes('绝招') || desc.includes('ultimate') || desc.includes('skill')) {
    return TRIGGER_TYPES.ON_SKILL_USE;
  } else if (desc.includes('被击') || desc.includes('being hit')) {
    return TRIGGER_TYPES.ON_BEING_HIT;
  } else if (desc.includes('击杀') || desc.includes('kill')) {
    return TRIGGER_TYPES.ON_KILL;
  } else if (desc.includes('死亡') || desc.includes('death')) {
    return TRIGGER_TYPES.ON_DEATH;
  } else if (desc.includes('回合开始') || desc.includes('round start')) {
    return TRIGGER_TYPES.ON_ROUND_START;
  } else if (desc.includes('回合结束') || desc.includes('round end')) {
    return TRIGGER_TYPES.ON_ROUND_END;
  } else if (desc.includes('生命低于') || desc.includes('hp threshold')) {
    return TRIGGER_TYPES.ON_HP_THRESHOLD;
  }

  return null;
}

/**
 * Process triggers for a unit
 */
export function processTriggers(unit, triggerType, allUnits, state, events) {
  if (!unit.triggers || !unit.triggers.length) return;

  const executor = new EffectExecutor(state);
  const selector = new TargetSelector(state);

  const ordered = [...unit.triggers].sort((left, right) =>
    Number(left.priority || 0) - Number(right.priority || 0));
  for (const trigger of ordered) {
    if (trigger.supersededByProprietary) continue;
    if (trigger.triggerType !== triggerType) continue;

    // Cooldowns advance once per battle round, even if a unit sees several
    // matching events in that round.
    if (Number(trigger.cooldown) > 0) {
      const round = Number(state?.round);
      if (Number.isSafeInteger(round) && Number.isSafeInteger(trigger.cooldownRound)) {
        const elapsed = round - trigger.cooldownRound;
        if (elapsed > 0) {
          trigger.cooldown = Math.max(0, Number(trigger.cooldown) - elapsed);
          trigger.cooldownRound = round;
        }
      } else {
        trigger.cooldown--;
      }
      if (Number(trigger.cooldown) > 0) continue;
    }

    // Check condition
    if (trigger.condition && !trigger.condition(unit, null, state)) {
      continue;
    }
    // Evaluate conditionKey if present
    const effectConditionKey = trigger.effect?.conditionKey;
    if (trigger.conditionKey
      && !isTargetCondition(trigger.conditionKey)
      && !evaluateConditionKey(trigger.conditionKey, unit, allUnits, state)) {
      continue;
    }

    // Check once-per-battle
    if (trigger.oncePerBattle && trigger.triggered) {
      continue;
    }

    // Check once-per-round
    if (trigger.oncePerRound && trigger.triggeredThisRound) {
      continue;
    }

    // Check max triggers
    if (trigger.maxTriggers > 0 && trigger.triggersUsed >= trigger.maxTriggers) {
      continue;
    }

    if (!passesChance(trigger.chance, executor)) continue;

    // Apply trigger effect
    if (trigger.effect) {
      if (typeof trigger.effect.condition === 'function'
        && !trigger.effect.condition(unit, null, state)) continue;
      if (!passesChance(trigger.effect.chance, executor)) continue;
      // Lock trigger accounting before executing the effect. A triggered stat
      // or status can synchronously wake another trigger, and once-per-round/
      // battle limits must already be visible during that re-entrant call.
      lockTrigger(trigger, state);
      const targets = selector.selectTargets(trigger.effect.target, unit, allUnits, state);

      for (const target of targets) {
        if (trigger.conditionKey
          && !evaluateConditionKey(trigger.conditionKey, unit, allUnits, state, target)) continue;
        if (effectConditionKey
          && effectConditionKey !== trigger.conditionKey
          && !evaluateConditionKey(effectConditionKey, unit, allUnits, state, target)) continue;
        const result = executor.executeEffect(
          executorEffect(trigger.effect, trigger.sourceSkill),
          unit,
          target
        );
        if (result) {
          events.push({
            ...result,
            trigger: trigger.id,
            triggerType,
          });
        }
      }
    } else {
      lockTrigger(trigger, state);
    }

  }
}

function lockTrigger(trigger, state) {
  trigger.triggered = true;
  trigger.triggeredThisRound = true;
  trigger.triggersUsed = (trigger.triggersUsed || 0) + 1;
  if (Number(trigger.cooldownMax) > 0) {
    trigger.cooldown = Number(trigger.cooldownMax);
    trigger.cooldownRound = Number.isSafeInteger(Number(state?.round)) ? Number(state.round) : null;
  }
}

function isTargetCondition(key) {
  return key === 'target-has-debuff' || key === 'target-hp-above-self';
}

export function resetRoundTriggers(unit) {
  for (const trigger of unit?.triggers || []) trigger.triggeredThisRound = false;
}

/**
 * Evaluate a condition key string against current state.
 */
function evaluateConditionKey(key, unit, allUnits, state, target = null) {
  switch (key) {
    case 'hp-above-50':
      return unit.hp / unit.maxHp >= 0.5;
    case 'hp-above-70':
      return unit.hp / unit.maxHp >= 0.7;
    case 'hp-above-80':
      return unit.hp / unit.maxHp >= 0.8;
    case 'target-has-debuff':
      return Boolean(target && (target.debuffs || []).length > 0);
    case 'hp-below-30':
      return unit.hp / unit.maxHp < 0.3;
    case 'hp-below-40':
      return unit.hp / unit.maxHp < 0.4;
    case 'hp-below-50':
      return unit.hp / unit.maxHp < 0.5;
    case 'hp-below-70':
      return unit.hp / unit.maxHp < 0.7;
    case 'has-debuff':
      return (unit.debuffs || []).length > 0;
    case 'has-shield':
      return (unit.shield || 0) > 0;
    case 'target-hp-above-self':
      return Boolean(target && target.hp / target.maxHp > unit.hp / unit.maxHp);
    case 'round-3':
      return Boolean(state && state.round === 3);
    case 'round-1':
      return Boolean(state && state.round === 1);
    default:
      return false;
  }
}
export function processRoundStartStatusTicks(unit, state, emitResult) {
  const executor = new EffectExecutor(state);
  const activeAtRoundStart = status => !(status.appliedRound >= state.round) && status.remainingRounds > 0;
  for (const status of [...(unit.debuffs ?? [])]) {
    if (!unit.alive) break;
    if (!status.roundStartDamage || !activeAtRoundStart(status) || !unit.debuffs.includes(status)) continue;
    const caster = statusCaster(state, status);
    if (caster) emitResult(caster, executor.executeRoundStartDamage(status, caster, unit));
  }
  for (const status of unit.buffs ?? []) {
    if (!unit.alive) break;
    if (!status.roundStartHeal || !activeAtRoundStart(status)) continue;
    const caster = statusCaster(state, status);
    if (!caster) continue;
    const result = executor.executeHeal({
      healType: 'percent-max-hp', multiplier: status.roundStartHeal
    }, caster, unit);
    if (result?.actualHeal) emitResult(caster, result);
  }
}

function statusCaster(state, status) {
  const hero = state.allUnits.find(candidate => candidate.id === status.source);
  const captain = state.artifactCombat?.sides.get(status.source / 100)?.actor;
  return hero ?? (captain?.id === status.source ? captain : null);
}

export function processRoundEndStatusTicks(unit, state, emitResult) {
  if (!unit.buffs?.length) return;
  const executor = new EffectExecutor(state);
  for (const status of unit.buffs) {
    if (!(status.roundEndEnergy > 0 || status.roundEndHeal > 0) || status.remainingRounds <= 0) continue;
    const caster = statusCaster(state, status);
    if (!caster) continue;
    if (status.roundEndEnergy > 0) {
      const result = executor.executeEnergy({ energyType: 'gain', magnitude: status.roundEndEnergy }, caster, unit);
      if (result && result.newEnergy !== result.oldEnergy) emitResult(caster, result);
    }
    if (status.roundEndHeal > 0) {
      const result = executor.executeHeal({ healType: 'percent-max-hp', multiplier: status.roundEndHeal }, caster, unit);
      if (result?.actualHeal) emitResult(caster, result);
    }
  }
}

export function processBuffTicks(unit, state, events) {
  if (!unit.buffs && !unit.debuffs) return;

  const allStatus = [...(unit.buffs || []), ...(unit.debuffs || [])];

  for (const status of allStatus) {
    const durationType = status.durationType
      || ((Number(status.remainingRounds ?? status.duration ?? 0) > 0) ? 'timed' : 'permanent');
    // A timed status created during this round gets its full advertised lifetime.
    // Conditional statuses still need to react to condition changes immediately.
    if (durationType === 'timed' && !(status.roundEndEnergy > 0 || status.roundEndHeal > 0)
      && Number.isSafeInteger(status.appliedRound)
      && status.appliedRound === state?.round) continue;
    let expired = false;
    if (durationType === 'timed') {
      const remaining = Math.max(0, Number(status.remainingRounds ?? status.duration ?? 0) - 1);
      status.remainingRounds = remaining;
      status.duration = remaining;
      expired = remaining === 0;
    } else if (durationType === 'conditional') {
      const conditionActive = typeof status.condition === 'function'
        ? status.condition(unit, null, state)
        : (!status.conditionKey || evaluateConditionKey(status.conditionKey, unit, null, state));
      expired = !conditionActive;
    }

    // Process tick effects (DoT, HoT)
    if (status.tickInterval > 0 && status.nextTick <= 0) {
      if (status.tickEffect) {
        const executor = new EffectExecutor(state);
        const result = executor.executeEffect(status.tickEffect, unit, unit);
        if (result) {
          events.push({
            ...result,
            status: status.id,
            tick: true,
          });
        }
      }
      status.nextTick = status.tickInterval;
    } else if (status.tickInterval > 0) {
      status.nextTick--;
    }

    // Trigger-count durations are consumed by the effect they protect against,
    // while permanent statuses remain until explicitly dispelled.
    if (expired) {
      const collection = unit.buffs.includes(status) ? unit.buffs : unit.debuffs;
      const index = collection.indexOf(status);
      if (index >= 0) {
        collection.splice(index, 1);
        events.push({
          type: 'status-expire',
          target: unit.id,
          statusType: status.type,
          statusId: status.id,
          durationType,
          // The client tracks layers per buff tid and removes exactly the
          // reported overlay, so an expiry has to carry the layer count that
          // disappeared from the server state.
          stacks: Math.max(1, Math.floor(Number(status.stacks) || 1)),
        });
      }
    }
  }
}
