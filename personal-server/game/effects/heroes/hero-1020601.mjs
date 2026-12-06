/**
 * Hero 1020601 — 女仆格蕾丝 (Maid Grace, Quality 40 SR Defense)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (64 【极夜光环】).
 *
 * REGRESSION GUARDS:
 * - `2102060112`, `2102060113`, `6102060102` preserve exact verified catalog
 *   structures tested by `hero-skill-selection.test.mjs`.
 */

import {
  PROPRIETARY_HOOKS,
  effectiveMaxHp,
  grantShield,
  hasSkill,
  livingTeam,
  makeCatalogSkill,
  proprietaryOf,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 1020601;
export const HERO_NAME = '女仆格蕾丝';

const POLAR_NIGHT_CAMP = 1;
const SURVIVAL_BASE_ID = 'h1020601-survival-base';
const POLAR_AURA_ID = 'h1020601-polar-aura';
const AWK3_SHIELD_BONUS_ID = 'h1020601-awk3-shield-bonus';
const M4_DR_ID = 'h1020601-m4-dr';

function ensureGraceNormalShield(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h1020601NormalShieldRegistered) return;
  prop.h1020601NormalShieldRegistered = true;
  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
    const ratio = hasSkill(unit, '4102060162') ? 0.03 : 0.015;
    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    grantShield(unit, effectiveMaxHp(unit) * ratio, state, { actionId, rounds: 2 });
    return null;
  }, {});
}

function syncAwk3ShieldBonus(unit, state) {
  if (!unit?.alive || !(Number(unit.shield) > 0)) {
    removeModifierById(unit?.buffs, AWK3_SHIELD_BONUS_ID, unit?.id);
    return;
  }
  unit.buffs ??= [];
  upsertModifier(unit.buffs, {
    id: AWK3_SHIELD_BONUS_ID,
    statModifiers: { 'damage-reduction': 0.10, 'crit-damage-reduction': 0.10 },
    durationType: 'permanent',
    source: unit.id,
    sourceSkill: '4102060163',
  }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 0 });
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2102060112',
    name: '饮茶先啦',
    type: 'Ultimate',
    description: '对敌方前排目标造成114%的物理伤害，并提升自身8%的伤害减免，持续2回合\n\n【女仆特性】：进入战斗时，获取自身5%最大生命值的护盾，持续2回合',
    ability: { tid: 2102060112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2102060112, type_des: 3, show_name: 602500658, skill_icon: 'Icon_Skill_GeLeiSi_n1.png', text: 601501015, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 1000,
    effects: [
      {
        target: { targetType: 'priority-enemy-row' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 1.14, canCrit: true, variance: 1 },
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true },
        duration: { durationType: 'timed', rounds: 2 },
        unique: true,
        includeInActionTargets: false,
      },
    ],
    triggers: [{
      triggerType: 'on-battle-start',
      oncePerBattle: true,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'shield', shieldType: 'percent-max-hp', multiplier: 0.05, expiresWithDuration: true },
        duration: { durationType: 'timed', rounds: 2 },
      },
    }],
  }),
  makeCatalogSkill({
    id: '2102060113',
    name: '饮茶先啦',
    type: 'Ultimate',
    description: '对敌方前排目标造成127%的物理伤害，并提升自身8%的伤害减免，持续2回合\n\n【女仆特性】：进入战斗时，获取自身5%最大生命值的护盾，持续2回合',
    ability: { tid: 2102060113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2102060113, type_des: 3, show_name: 602500659, skill_icon: 'Icon_Skill_GeLeiSi_n1.png', text: 601501016, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 1000,
    effects: [
      {
        target: { targetType: 'priority-enemy-row' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 1.27, canCrit: true, variance: 1 },
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true },
        duration: { durationType: 'timed', rounds: 2 },
        unique: true,
        includeInActionTargets: false,
      },
    ],
    triggers: [{
      triggerType: 'on-battle-start',
      oncePerBattle: true,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'shield', shieldType: 'percent-max-hp', multiplier: 0.05, expiresWithDuration: true },
        duration: { durationType: 'timed', rounds: 2 },
      },
    }],
  }),
  makeCatalogSkill({
    id: '3102060111',
    name: '多层守备',
    type: 'Passive',
    description: '进入战斗时，获得自身最大生命值5%的生命护盾，持续2回合',
    ability: { tid: 3102060111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3102060111, type_des: 2, show_name: 602500744, skill_icon: 'Icon_Skill_GeLeiSi_b1.png', text: 601502050, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'shield', shieldType: 'percent-max-hp', multiplier: 0.05, expiresWithDuration: true },
      duration: { durationType: 'timed', rounds: 2 },
      chance: 1,
    }],
    triggers: [{
      triggerType: 'on-battle-start',
      oncePerBattle: true,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'shield', shieldType: 'percent-max-hp', multiplier: 0.05, expiresWithDuration: true },
        duration: { durationType: 'timed', rounds: 2 },
      },
    }],
  }),
  makeCatalogSkill({
    id: '3102060131',
    name: '再来一杯',
    type: 'Passive',
    description: '终结技后额外获得自身最大生命值3%的护盾，持续2回合',
    ability: { tid: 3102060131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3102060131, type_des: 2, show_name: 602500746, skill_icon: 'Icon_Skill_GeLeiSi_b3.png', text: 601502052, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3102060151',
    name: '女仆的生存之道',
    type: 'Passive',
    description: '受到最终伤害降低10%，暴击伤害降低10%，并解锁{0}',
    ability: { tid: 3102060151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3102060151, type_des: 2, show_name: 602500748, skill_icon: 'Icon_Skill_geleisi_b5.png', text: 601502054, detail_text: 0, feature: [64] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4102060161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '普攻/绝招时自身获得护盾，吸收自身最大生命值1.5%的伤害，效果持续2回合',
    ability: { tid: 4102060161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4102060161, type_des: 4, show_name: 602501015, skill_icon: 'Icon_Skill_juexing.png', text: 601503006, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4102060162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '普攻/绝招时自身获得护盾，吸收自身最大生命值3%的伤害，效果持续2回合',
    ability: { tid: 4102060162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4102060162, type_des: 4, show_name: 602501016, skill_icon: 'Icon_Skill_juexing.png', text: 601503007, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4102060163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '自身处于护盾状态时，最终伤害降低和暴击伤害降低提升至20%',
    ability: { tid: 4102060163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4102060163, type_des: 4, show_name: 602501017, skill_icon: 'Icon_Skill_juexing.png', text: 601503008, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '312060171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 312060171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312060171, type_des: 9, show_name: 6503156, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400056, detail_text: 0, feature: [] },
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
      priority: 0,
      chance: 1,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    }],
  }),
  makeCatalogSkill({
    id: '312060172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 312060172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312060172, type_des: 9, show_name: 6503157, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400057, detail_text: 0, feature: [] },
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
      priority: 0,
      chance: 1,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    }],
  }),
  makeCatalogSkill({
    id: '312060173',
    name: '泰然自若',
    type: 'Mastery',
    description: '进入战斗后，抗暴率提升5%和暴击伤害减免提升10%',
    ability: { tid: 312060173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312060173, type_des: 9, show_name: 6503158, skill_icon: 'mastery_skill_sea_01.png', text: 604400058, detail_text: 0, feature: [] },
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
        priority: 0,
        chance: 1,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-resist', magnitude: 0.05, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
      },
      {
        triggerType: 'on-round-start',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 1,
        oncePerBattle: true,
        oncePerRound: false,
        priority: 0,
        chance: 1,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-damage-reduction', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
      },
    ],
  }),
  makeCatalogSkill({
    id: '312060174',
    name: '盘石之固',
    type: 'Mastery',
    description: '普攻/绝招后，自身下一次受到伤害降低15%',
    ability: { tid: 312060174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312060174, type_des: 9, show_name: 6503159, skill_icon: 'mastery_skill_sea_02.png', text: 604400059, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.15, isPercentage: true },
      duration: { durationType: 'trigger-count', triggers: 1, trigger: 'damage-taken' },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '312060175',
    name: '硬核补给',
    type: 'Mastery',
    description: '前3回合，受到最终伤害降低8%，第3回合结束时回复自身5%的最大生命值',
    ability: { tid: 312060175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312060175, type_des: 9, show_name: 6503160, skill_icon: 'mastery_skill_sea_03.png', text: 604400060, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true },
        duration: { durationType: 'timed', rounds: 1 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05 },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
    ],
    triggers: [
      {
        triggerType: 'on-round-start',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 3,
        oncePerBattle: false,
        oncePerRound: false,
        priority: 0,
        chance: 1,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
      },
      {
        triggerType: 'on-round-end',
        condition: null,
        conditionKey: 'round-3',
        cooldown: 0,
        maxTriggers: 1,
        oncePerBattle: true,
        oncePerRound: false,
        priority: 0,
        chance: 1,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05 },
          duration: { durationType: 'instant', rounds: 0 },
          chance: 1,
        },
      },
    ],
  }),
  makeCatalogSkill({
    id: '6102060102',
    name: '升格防御',
    type: 'Passive',
    description: '格蕾丝开场时为我方前排队友施加5%最大生命值的护盾，持续2回合',
    ability: { tid: 6102060102, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 6102060102, type_des: 2, show_name: 602501208, skill_icon: 'Icon_Skill_yilishabai_b4.png', text: 601600017, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'front-row-allies',
    effects: [{
      target: { targetType: 'front-row-allies' },
      effect: { type: 'shield', shieldType: 'percent-max-hp', multiplier: 0.05 },
      duration: { durationType: 'timed', rounds: 2 },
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
      priority: 0,
      chance: 1,
      effect: {
        target: { targetType: 'front-row-allies' },
        effect: { type: 'shield', shieldType: 'percent-max-hp', multiplier: 0.05 },
        duration: { durationType: 'timed', rounds: 2 },
        chance: 1,
      },
    }],
  }),
];

export const RULES = [
  {
    skillId: '3102060131',
    kind: 'h1020601-another-cup',
    requires: ['终结技后额外获得自身最大生命值3%的护盾，持续2回合'],
    evidence: '终结技后额外获得自身最大生命值3%的护盾，持续2回合',
    config: {},
  },
  {
    skillId: '3102060151',
    kind: 'h1020601-maid-survival',
    requires: ['受到最终伤害降低10%，暴击伤害降低10%，并解锁{0}'],
    evidence: '受到最终伤害降低10%，暴击伤害降低10%，并解锁【极夜光环】：自身获得护盾额外提升15%，并使我方极夜阵营冒险者受到暴击伤害额外降低5%',
    config: {},
  },
  {
    skillId: '4102060161',
    kind: 'h1020601-awk1-shield',
    requires: ['普攻/绝招时自身获得护盾，吸收自身最大生命值1.5%的伤害，效果持续2回合'],
    evidence: '普攻/绝招时自身获得护盾，吸收自身最大生命值1.5%的伤害，效果持续2回合',
    config: {},
  },
  {
    skillId: '4102060162',
    kind: 'h1020601-awk2-shield',
    requires: ['普攻/绝招时自身获得护盾，吸收自身最大生命值3%的伤害，效果持续2回合'],
    evidence: '普攻/绝招时自身获得护盾，吸收自身最大生命值3%的伤害，效果持续2回合',
    config: {},
  },
  {
    skillId: '4102060163',
    kind: 'h1020601-awk3-shield-dr',
    requires: ['自身处于护盾状态时，最终伤害降低和暴击伤害降低提升至20%'],
    evidence: '自身处于护盾状态时，最终伤害降低和暴击伤害降低提升至20%',
    config: {},
  },
  {
    skillId: '312060174',
    kind: 'h1020601-m4',
    requires: ['普攻/绝招后，自身下一次受到伤害降低15%'],
    evidence: '普攻/绝招后，自身下一次受到伤害降低15%',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h1020601-another-cup': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      grantShield(unit, effectiveMaxHp(unit) * 0.03, state, { actionId, rounds: 2 });
      return null;
    }, {});
    return { ultShieldRatio: 0.03 };
  },

  'h1020601-maid-survival': ({ unit, state }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: SURVIVAL_BASE_ID,
      statModifiers: {
        'damage-reduction': 0.10,
        'crit-damage-reduction': 0.10,
        'shield-bonus': 0.15,
      },
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3102060151',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    const targetCamp = unit.camp || POLAR_NIGHT_CAMP;
    for (const ally of livingTeam(state, unit.team)) {
      if (Number(ally.camp) !== targetCamp) continue;
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: POLAR_AURA_ID,
        statType: 'crit-damage-reduction',
        magnitude: 0.05,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '3102060151',
      }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    }

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      if (payload?.unit?.id !== unit.id) return false;
      for (const ally of hookState?.allUnits ?? []) {
        if (ally.team !== unit.team) continue;
        removeModifierById(ally.buffs, POLAR_AURA_ID, unit.id);
      }
      return null;
    }, {});

    return { polarAura: true };
  },

  'h1020601-awk1-shield': ({ unit }) => {
    ensureGraceNormalShield(unit);
    return { normalShieldRatio: hasSkill(unit, '4102060162') ? 0.03 : 0.015 };
  },

  'h1020601-awk2-shield': ({ unit }) => {
    ensureGraceNormalShield(unit);
    return { normalShieldRatio: 0.03 };
  },

  'h1020601-awk3-shield-dr': ({ unit, state }) => {
    syncAwk3ShieldBonus(unit, state);
    for (const hook of [
      PROPRIETARY_HOOKS.ROUND_START,
      PROPRIETARY_HOOKS.ACTION_START,
      PROPRIETARY_HOOKS.BEFORE_ACTION,
      PROPRIETARY_HOOKS.DAMAGE_TAKEN,
      PROPRIETARY_HOOKS.ACTION_END,
      PROPRIETARY_HOOKS.ROUND_END,
    ]) {
      registerHook(unit, hook, (owner, payload, hookState) => {
        syncAwk3ShieldBonus(unit, hookState);
        return null;
      }, {});
    }
    return { shieldDrUpgrade: 0.20 };
  },

  'h1020601-m4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      const round = Number(state?.round ?? 1);
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: M4_DR_ID,
        statType: 'damage-reduction',
        magnitude: 0.15,
        durationType: 'trigger-count',
        remainingTriggers: 1,
        trigger: 'damage-taken',
        unique: true,
        refresh: true,
        source: unit.id,
        sourceSkill: '312060174',
      }, { maxStacks: 1, stacksToAdd: 1, round });
      return null;
    }, {});
    return { m4NextHitDr: 0.15 };
  },
};
