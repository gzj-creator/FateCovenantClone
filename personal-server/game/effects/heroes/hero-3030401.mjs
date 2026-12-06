/**
 * Hero 3030401 — 剪刀新娘 (Eleanor / Scissor Bride, Quality 50 SSR Elemental Defense)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (11 【弱点】, 43 【花嫁新娘】).
 */

import {
  PROPRIETARY_HOOKS,
  applyControlOrDebuff,
  dealBonusDamage,
  effectiveMaxHp,
  hasModifier,
  hasSkill,
  healUnit,
  livingEnemies,
  makeCatalogSkill,
  modifierStacksById,
  proprietaryOf,
  reduceEnergy,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';
import { runHooks } from '../proprietary-state.mjs';

export const HERO_ID = 3030401;
export const HERO_NAME = '剪刀新娘';

const WEAKNESS_ID = 'h3030401-weakness';
const BRIDAL_GUARD_ID = 'h3030401-bridal-guard';
const BRIDE_BUFF_ID = 'h3030401-bride-buff';
const IMMUNE_ATTACK_TEMP_ID = 'h3030401-immune-attack-temp';

function applyWeakness(actor, target, stacks, state, actionId, abilityId) {
  if (!target?.alive) return null;
  const round = Number(state?.round ?? 1);
  const events = state?.events;
  const applied = applyControlOrDebuff(actor, target, {
    id: WEAKNESS_ID,
    type: 'weakness',
    statusType: 'weakness',
    statType: 'defense-percent',
    magnitude: -0.08,
    duration: 2,
    maxStacks: 4,
    stacks,
    dispellable: true,
    round,
    events,
    actionId,
    abilityId,
  });
  if (applied) {
    runHooks(state, PROPRIETARY_HOOKS.STATUS_APPLIED, {
      actor,
      target,
      statusType: 'weakness',
      actionId,
      sourceSkill: abilityId,
    }, events);
  }
  return applied;
}

function desiredBrideUltDr(unit) {
  if (hasSkill(unit, '333040175')) return 0.35;
  if (hasSkill(unit, '4303040163')) return 0.20;
  return 0;
}

function syncBrideBuffStats(unit) {
  const entry = unit?.buffs?.find(b => b.id === BRIDE_BUFF_ID);
  if (!entry) return;
  const ultDr = desiredBrideUltDr(unit);
  if (ultDr > 0) {
    entry.statType = 'damage-reduction';
    entry.actionType = 'ultimate';
    entry.magnitude = ultDr;
  }
}

function syncBridalGuard(unit, state) {
  if (!unit) return;
  if (unit.alive && unit.hp > unit.maxHp * 0.30) {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: BRIDAL_GUARD_ID,
      statType: 'damage-reduction',
      magnitude: 0.25,
      durationType: 'permanent',
      dispellable: false,
      source: unit.id,
      sourceSkill: '3303040131',
    }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 0 });
  } else {
    removeModifierById(unit.buffs, BRIDAL_GUARD_ID, unit.id);
  }
}

function checkBrideEnded(unit, state, actionId) {
  const prop = proprietaryOf(unit);
  if (!prop.h3030401BrideActive) return false;
  if (hasModifier(unit.buffs, BRIDE_BUFF_ID)) return false;
  prop.h3030401BrideActive = false;
  if (!unit.alive) return false;

  const hasA1 = hasSkill(unit, '4303040161');
  const hasA2 = hasSkill(unit, '4303040162');
  const healRatio = hasA1 ? 0.20 : 0.10;
  healUnit(unit, unit, effectiveMaxHp(unit) * healRatio, state, { actionId });

  if (hasA1) {
    const trueDmg = effectiveMaxHp(unit) * 0.15;
    for (const enemy of livingEnemies(state, unit.team)) {
      dealBonusDamage(unit, enemy, trueDmg, state, {
        actionId,
        isTrueDamage: true,
        canCrit: false,
      });
    }
  }
  if (hasA2) {
    for (const enemy of livingEnemies(state, unit.team)) {
      applyWeakness(unit, enemy, 2, state, actionId, 4303040162);
    }
  }
  return true;
}

function registerWeaknessTick(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h3030401WeaknessTickRegistered) return;
  prop.h3030401WeaknessTickRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
    for (const enemy of livingEnemies(state, owner.team)) {
      const stacks = modifierStacksById(enemy.debuffs, WEAKNESS_ID);
      if (stacks > 0) {
        reduceEnergy(enemy, 50 * stacks);
      }
    }
    return null;
  }, {});
}

function withFlag(skill, extraImpl) {
  return { ...skill, implementation: { ...skill.implementation, ...extraImpl } };
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2303040113',
    name: '绝命利剪',
    type: 'Ultimate',
    description: '对前方列目标造成2段83%物理伤害，并附加2层{0}',
    ability: { tid: 2303040113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2303040113, type_des: 3, show_name: 602500687, skill_icon: 'Icon_Skill_AiLiNuo_n1.png', text: 601501051, detail_text: 0 },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit-column',
        target: { targetType: 'enemy-column' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 0.83, canCrit: true },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
      {
        targetGroup: 'hit-column',
        target: { targetType: 'enemy-column' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 0.83, canCrit: true },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '3303040111',
    name: '精华吸取',
    type: 'Passive',
    description: '终结技造成伤害的20%转化为自身生命',
    ability: { tid: 3303040111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3303040111, type_des: 2, show_name: 602500879, skill_icon: 'Icon_Skill_AiLiNuo_b1.png', text: 601502145, detail_text: 0 },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3303040131',
    name: '花嫁之御',
    type: 'Passive',
    description: '当前血量百分比高于30%时，获得25%最终伤害减免',
    ability: { tid: 3303040131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3303040131, type_des: 2, show_name: 602500881, skill_icon: 'Icon_Skill_AiLiNuo_b3.png', text: 601502147, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3303040151',
    name: '明日新娘',
    type: 'Passive',
    description: '进入战斗时，自身获得{0}',
    ability: { tid: 3303040151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3303040151, type_des: 2, show_name: 602500883, skill_icon: 'Icon_Skill_AiLiNuo_b5.png', text: 601502149, detail_text: 0 },
    effectType: 'status',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4303040161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}结束或被驱散后，对敌方全体造成施法者最大生命值15%的真实伤害，恢复生命值系数提升至20%',
    ability: { tid: 4303040161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4303040161, type_des: 4, show_name: 602501096, skill_icon: 'Icon_Skill_juexing.png', text: 601503087, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4303040162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '效果结束或被驱散后对敌方全体施加2层{1}',
    ability: { tid: 4303040162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4303040162, type_des: 4, show_name: 602501097, skill_icon: 'Icon_Skill_juexing.png', text: 601503088, detail_text: 0 },
    effectType: 'status',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4303040163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}持续期间，敌方终结技对自身造成的伤害减少20%',
    ability: { tid: 4303040163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4303040163, type_des: 4, show_name: 602501098, skill_icon: 'Icon_Skill_juexing.png', text: 601503089, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '333040171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 333040171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333040171, type_des: 9, show_name: 6503246, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400146, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true },
      duration: { durationType: 'permanent', rounds: 0 },
      chance: 1,
    }],
    triggers: [{
      triggerType: 'on-round-start',
      condition: null,
      conditionKey: null,
      cooldown: 0,
      maxTriggers: 1,
      oncePerBattle: true,
      oncePerRound: false,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      priority: 0,
    }],
    notes: 'Mastery: final damage reduction +5% on battle start.',
  }),
  makeCatalogSkill({
    id: '333040172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 333040172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333040172, type_des: 9, show_name: 6503247, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400147, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true },
      duration: { durationType: 'permanent', rounds: 0 },
      chance: 1,
    }],
    triggers: [{
      triggerType: 'on-round-start',
      condition: null,
      conditionKey: null,
      cooldown: 0,
      maxTriggers: 1,
      oncePerBattle: true,
      oncePerRound: false,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      priority: 0,
    }],
    notes: 'Mastery: max HP +5% on battle start.',
  }),
  makeCatalogSkill({
    id: '333040173',
    name: '泰然自若',
    type: 'Mastery',
    description: '进入战斗后，抗暴率提升5%和暴击伤害减免提升10%',
    ability: { tid: 333040173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333040173, type_des: 9, show_name: 6503248, skill_icon: 'mastery_skill_pink_01.png', text: 604400148, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-resist', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-damage-reduction', magnitude: 0.1, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    ],
    triggers: [
      {
        triggerType: 'on-round-start',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 1,
        oncePerBattle: true,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-resist', magnitude: 0.05, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
      },
      {
        triggerType: 'on-round-start',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 1,
        oncePerBattle: true,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-damage-reduction', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
      },
    ],
  }),
  makeCatalogSkill({
    id: '333040174',
    name: '盘石之固',
    type: 'Mastery',
    description: '普攻/绝招后，自身下一次受到伤害降低15%',
    ability: { tid: 333040174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333040174, type_des: 9, show_name: 6503249, skill_icon: 'mastery_skill_pink_02.png', text: 604400149, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.15, isPercentage: true },
      duration: { durationType: 'trigger-count', triggers: 1, trigger: 'damage-taken' },
      chance: 1,
      unique: true,
    }],
    triggers: [
      {
        triggerType: 'on-attack',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.15, isPercentage: true },
          duration: { durationType: 'trigger-count', triggers: 1, trigger: 'damage-taken' },
          chance: 1,
          unique: true,
        },
        priority: 0,
        chance: 1,
      },
      {
        triggerType: 'on-skill-use',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.15, isPercentage: true },
          duration: { durationType: 'trigger-count', triggers: 1, trigger: 'damage-taken' },
          chance: 1,
          unique: true,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '333040175',
    name: '坚贞不渝',
    type: 'Mastery',
    description: '【花嫁新娘】的终结技伤害减免提升至35%',
    ability: { tid: 333040175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333040175, type_des: 9, show_name: 6503250, skill_icon: 'mastery_skill_pink_03.png', text: 604400150, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  withFlag(makeCatalogSkill({
    id: '6910001031',
    name: 'Skill 6910001031',
    type: 'Passive',
    status: 'Executable',
    category: 'metadata fallback',
    description: '',
    ability: { tid: 6910001031, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: null,
    effectType: 'damage',
    targetType: 'single',
    effects: [{
      target: { targetType: 'single' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 2, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
    notes: 'Diff passive without FightTable.AbilityDes text (metadata fallback).',
  }), { requiresInvestigation: true }),
];

export const RULES = [
  {
    skillId: '2303040113',
    kind: 'h3030401-weakness-ult',
    requires: ['对前方列目标造成2段83%物理伤害，并附加2层'],
    evidence: '对前方列目标造成2段83%物理伤害，并附加2层【弱点】',
    config: { stacks: 2 },
  },
  {
    skillId: '3303040111',
    kind: 'h3030401-essence-drain',
    requires: ['终结技造成伤害的20%转化为自身生命'],
    evidence: '终结技造成伤害的20%转化为自身生命',
    config: { ratio: 0.20 },
  },
  {
    skillId: '3303040131',
    kind: 'h3030401-bridal-guard',
    requires: ['当前血量百分比高于30%时，获得25%最终伤害减免'],
    evidence: '当前血量百分比高于30%时，获得25%最终伤害减免',
    config: { threshold: 0.30, dr: 0.25 },
  },
  {
    skillId: '3303040151',
    kind: 'h3030401-tomorrow-bride',
    requires: ['进入战斗时，自身获得'],
    evidence: '进入战斗时，自身获得【花嫁新娘】：免疫普攻/绝招伤害，并在效果结束或被驱散后，恢复自身10%的最大生命值，持续3回合',
    config: { rounds: 3 },
  },
  {
    skillId: '4303040161',
    kind: 'h3030401-awake1',
    requires: ['结束或被驱散后，对敌方全体造成施法者最大生命值15%的真实伤害，恢复生命值系数提升至20%'],
    evidence: '【花嫁新娘】结束或被驱散后，对敌方全体造成施法者最大生命值15%的真实伤害，恢复生命值系数提升至20%',
    config: {},
  },
  {
    skillId: '4303040162',
    kind: 'h3030401-awake2',
    requires: ['效果结束或被驱散后对敌方全体施加2层'],
    evidence: '效果结束或被驱散后对敌方全体施加2层【弱点】',
    config: {},
  },
  {
    skillId: '4303040163',
    kind: 'h3030401-awake3',
    requires: ['持续期间，敌方终结技对自身造成的伤害减少20%'],
    evidence: '【花嫁新娘】持续期间，敌方终结技对自身造成的伤害减少20%',
    config: { ultDr: 0.20 },
  },
  {
    skillId: '333040175',
    kind: 'h3030401-mastery5',
    requires: ['【花嫁新娘】的终结技伤害减免提升至35%'],
    evidence: '【花嫁新娘】的终结技伤害减免提升至35%',
    config: { ultDr: 0.35 },
  },
];

export const HANDLERS = {
  'h3030401-weakness-ult': ({ unit }) => {
    registerWeaknessTick(unit);
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || Number(payload?.skill?.id) !== 2303040113) return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      if (!targetIds.size) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      for (const enemy of livingEnemies(state, owner.team)) {
        if (!targetIds.has(enemy.id)) continue;
        applyWeakness(owner, enemy, 2, state, actionId, 2303040113);
      }
      return null;
    }, {});
    return { weaknessOnUlt: 2 };
  },

  'h3030401-essence-drain': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !owner.alive) return false;
      const dmgEntry = state?.actionContext?.damage?.get(owner.id);
      const totalDmg = (dmgEntry?.hpDamage ?? 0) + (dmgEntry?.absorbed ?? 0);
      if (!(totalDmg > 0)) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      healUnit(owner, owner, totalDmg * 0.20, state, { actionId });
      return null;
    }, {});
    return { lifestealRatio: 0.20 };
  },

  'h3030401-bridal-guard': ({ unit, state }) => {
    syncBridalGuard(unit, state);
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      syncBridalGuard(owner, hookState);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      if (payload?.target?.id !== owner.id) return false;
      syncBridalGuard(owner, hookState);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      syncBridalGuard(owner, hookState);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      syncBridalGuard(owner, hookState);
      return null;
    }, {});
    return { hpThreshold: 0.30, damageReduction: 0.25 };
  },

  'h3030401-tomorrow-bride': ({ unit }) => {
    registerWeaknessTick(unit);
    const prop = proprietaryOf(unit);
    prop.h3030401BrideActive = true;
    unit.buffs ??= [];
    const ultDr = desiredBrideUltDr(unit);
    upsertModifier(unit.buffs, {
      id: BRIDE_BUFF_ID,
      type: 'bridal-state',
      dispellable: true,
      durationType: 'timed',
      duration: 3,
      remainingRounds: 3,
      source: unit.id,
      sourceSkill: '3303040151',
      ...(ultDr > 0 ? { statType: 'damage-reduction', actionType: 'ultimate', magnitude: ultDr } : {}),
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    const prevFatalGuard = prop.fatalGuard;
    prop.fatalGuard = (owner, ctx) => {
      if (prop.h3030401ImmuneAttack && hasModifier(owner.buffs, BRIDE_BUFF_ID)) {
        return { survived: true, hp: Math.max(1, owner.hp) };
      }
      return typeof prevFatalGuard === 'function' ? prevFatalGuard(owner, ctx) : null;
    };

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (!owner.alive || !hasModifier(owner.buffs, BRIDE_BUFF_ID)) return false;
      if (payload?.actor?.team === owner.team || payload?.actionType !== 'attack') return false;
      prop.h3030401ImmuneAttack = true;
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: IMMUNE_ATTACK_TEMP_ID,
        statType: 'damage-reduction',
        actionType: 'attack',
        magnitude: 0.90,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: owner.id,
        sourceSkill: '3303040151',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      if (payload?.target?.id !== owner.id || !owner.alive) return false;
      if (!prop.h3030401ImmuneAttack || payload?.actionType !== 'attack') return false;
      if (!hasModifier(owner.buffs, BRIDE_BUFF_ID)) return false;
      const harm = payload?.harm;
      if (!harm || harm.dodged || harm.isStatusTick) return false;
      // Full normal-attack damage immunity: restore HP & shield to pre-hit values.
      if (Number.isFinite(harm.oldHp) && harm.oldHp > owner.hp) {
        owner.hp = harm.oldHp;
        harm.hp = harm.oldHp;
      }
      if (Number.isFinite(harm.oldShield) && harm.oldShield > owner.shield) {
        owner.shield = harm.oldShield;
        harm.shield = harm.oldShield;
      }
      harm.value = 0;
      harm.hpDamage = 0;
      harm.absorbed = 0;
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      prop.h3030401ImmuneAttack = false;
      removeModifierById(owner.buffs, IMMUNE_ATTACK_TEMP_ID, owner.id);
      checkBrideEnded(owner, state, payload?.actionId ?? state?.currentActionId ?? 0);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      checkBrideEnded(owner, state, 0);
      return null;
    }, {});

    return { bridalStateRounds: 3 };
  },

  'h3030401-awake1': () => ({ brideEndTrueDmgRatio: 0.15, brideEndHealRatio: 0.20 }),
  'h3030401-awake2': ({ unit }) => {
    registerWeaknessTick(unit);
    return { brideEndWeaknessStacks: 2 };
  },
  'h3030401-awake3': ({ unit }) => {
    syncBrideBuffStats(unit);
    return { brideUltDr: 0.20 };
  },
  'h3030401-mastery5': ({ unit }) => {
    syncBrideBuffStats(unit);
    return { brideUltDr: 0.35 };
  },
};
