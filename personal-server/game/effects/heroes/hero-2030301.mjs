/**
 * Hero 2030301 — 剑心琉璃 (Jianxin Liuli, Quality 50 SSR, Camp 2 古域, Profession 2 冲锋)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (34 【式神】, 35 【御之道】, 36 【突之道】).
 */

import {
  PROPRIETARY_HOOKS,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  dispelDebuffs,
  effectiveAttack,
  effectiveDamageBonus,
  effectiveMaxHp,
  hasSkill,
  livingEnemies,
  makeCatalogSkill,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 2030301;
export const HERO_NAME = '剑心琉璃';

const SHISHEN_ID = 'h2030301-shishen';
const YU_WAY_ID = 'h2030301-yu-way';
const TU_WAY_ID = 'h2030301-tu-way';
const AW2_CHARGER_ID = 'h2030301-aw2-charger';
const RARE_ULT_BUFF_ID = 'h2030301-rare-ult-buff';
const RARE_DEF_DOWN_ID = 'h2030301-rare-def-down';

const CHARGER_PROFESSION = 2;

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2203030113',
    name: '式神剑心',
    type: 'Ultimate',
    description: '进入{0}状态\\n对前方列目标造成166%的物理伤害，并回复自身已损失生命值的35%',
    ability: { tid: 2203030113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2203030113, type_des: 3, show_name: 602500665, skill_icon: 'Icon_Skill_LiuLi_n1.png', text: 601501028, detail_text: 0 },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [
      {
        target: { targetType: 'enemy-column' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 1.66, canCrit: true },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
      {
        includeInActionTargets: false,
        target: { targetType: 'self' },
        effect: { type: 'heal', healType: 'percent-missing-hp', multiplier: 0.35, overheal: false },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '3203030131',
    name: '以剑证道',
    type: 'Passive',
    description: '若回合开始时自身能量低于800点，则使用{0}；若自身能量高于800点，则使用{1}',
    ability: { tid: 3203030131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203030131, type_des: 2, show_name: 602500821, skill_icon: 'Icon_Skill_LiuLi_b3.png', text: 601502082, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3203030151',
    name: '疾风留羽',
    type: 'Passive',
    description: '单次所受伤害不超过最大生命值的30%（特殊玩法中无效）；每当所受累计伤害超过自身最大生命值的30%，对敌方全体造成攻击力55%的物理伤害，触发后重新计算，该效果1场战斗最多触发5次',
    ability: { tid: 3203030151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203030151, type_des: 2, show_name: 602500823, skill_icon: 'Icon_Skill_LiuLi_b5.png', text: 601502084, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4203030161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每次普攻/绝招后，驱散自身1个异常状态',
    ability: { tid: 4203030161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203030161, type_des: 4, show_name: 602501060, skill_icon: 'Icon_Skill_juexing.png', text: 601503051, detail_text: 0 },
    effectType: 'dispel',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4203030162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '我方冲锋冒险者首次释放终结技，提升10%无视防御和10%最终伤害加成；强化【疾风留羽】每次化身都会提升后续化身25%的最终伤害加成',
    ability: { tid: 4203030162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203030162, type_des: 4, show_name: 602501061, skill_icon: 'Icon_Skill_juexing.png', text: 601503052, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4203030163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '强化【疾风留羽】，伤害系数提升至80%，每次化身都会提升后续化身35%的最终伤害加成',
    ability: { tid: 4203030163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203030163, type_des: 4, show_name: 602501062, skill_icon: 'Icon_Skill_juexing.png', text: 601503053, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '323030171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 323030171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323030171, type_des: 9, show_name: 6503181, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400081, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true },
      duration: { durationType: 'permanent', rounds: 0 },
      chance: 1,
    }],
    triggers: [{
      triggerType: 'on-round-start',
      condition: null,
      cooldown: 0,
      maxTriggers: 1,
      oncePerBattle: true,
      oncePerRound: false,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      priority: 0,
    }],
  }),
  makeCatalogSkill({
    id: '323030172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 323030172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323030172, type_des: 9, show_name: 6503182, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400082, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true },
      duration: { durationType: 'permanent', rounds: 0 },
      chance: 1,
    }],
    triggers: [{
      triggerType: 'on-round-start',
      condition: null,
      cooldown: 0,
      maxTriggers: 1,
      oncePerBattle: true,
      oncePerRound: false,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      priority: 0,
    }],
  }),
  makeCatalogSkill({
    id: '323030173',
    name: '弱点洞悉',
    type: 'Mastery',
    description: '进入战斗后，无视防御提升5%和命中率提升10%',
    ability: { tid: 323030173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323030173, type_des: 9, show_name: 6503183, skill_icon: 'mastery_skill_purple_01.png', text: 604400083, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'hit-rate', magnitude: 0.1, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    ],
    triggers: [
      {
        triggerType: 'on-round-start',
        condition: null,
        cooldown: 0,
        maxTriggers: 1,
        oncePerBattle: true,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
      },
      {
        triggerType: 'on-round-start',
        condition: null,
        cooldown: 0,
        maxTriggers: 1,
        oncePerBattle: true,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'hit-rate', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
      },
    ],
  }),
  makeCatalogSkill({
    id: '323030174',
    name: '会心一击',
    type: 'Mastery',
    description: '普攻/绝招时，额外附加5%的无视防御和5%的最终伤害',
    ability: { tid: 323030174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323030174, type_des: 9, show_name: 6503184, skill_icon: 'mastery_skill_purple_02.png', text: 604400084, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'timed', rounds: 1 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'timed', rounds: 1 },
        chance: 1,
      },
    ],
    triggers: [
      {
        triggerType: 'on-attack',
        condition: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
      {
        triggerType: 'on-attack',
        condition: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
      {
        triggerType: 'on-skill-use',
        condition: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
      {
        triggerType: 'on-skill-use',
        condition: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '323030175',
    name: '无极之道',
    type: 'Mastery',
    description: '【式神】在原加成之上额外提升自己5%无视防御、10%暴击',
    ability: { tid: 323030175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323030175, type_des: 9, show_name: 6503185, skill_icon: 'mastery_skill_purple_03.png', text: 604400085, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true },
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
          effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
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
          effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '6203030106',
    name: '琉璃_稀有技能',
    type: 'Passive',
    description: '释放终结技时附加自身攻击力120%的真实伤害，由技能目标均摊（单个目标受到的伤害不超过自身攻击力的90%）；\\n自身终结技附加15%伤害加成和15%最终暴击率，若仅命中1个目标，则额外附加15%暴击伤害，并降低目标10%无视防御抵抗和5%防御力，持续1回合',
    ability: { tid: 6203030106, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 6203030106, type_des: 3, show_name: 602501277, skill_icon: 'Icon_Skill_LiuLi_n1.png', text: 601600032, detail_text: 0 },
    effectType: 'damage',
    targetType: 'single',
    effects: [
      {
        target: { targetType: 'single' },
        effect: { type: 'damage', damageType: 'true', multiplier: 1.2, canCrit: false },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.15, isPercentage: true },
        duration: { durationType: 'timed', rounds: 1 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.15, isPercentage: true },
        duration: { durationType: 'timed', rounds: 1 },
        chance: 1,
      },
      {
        target: { targetType: 'single' },
        effect: { type: 'stat-modifier', statType: 'defense-percent', magnitude: -0.05, isPercentage: true },
        duration: { durationType: 'timed', rounds: 1 },
        chance: 1,
      },
    ],
    triggers: [
      {
        triggerType: 'on-ultimate-use',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'single' },
          effect: { type: 'damage', damageType: 'true', multiplier: 1.2, canCrit: false },
          duration: { durationType: 'instant', rounds: 0 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
      {
        triggerType: 'on-ultimate-use',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.15, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
      {
        triggerType: 'on-ultimate-use',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.15, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
      {
        triggerType: 'on-ultimate-use',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'single' },
          effect: { type: 'stat-modifier', statType: 'defense-percent', magnitude: -0.05, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }),
];

export const RULES = [
  {
    skillId: '2203030113',
    kind: 'h2030301-ultimate-shishen',
    requires: ['对前方列目标造成166%的物理伤害，并回复自身已损失生命值的35%'],
    evidence: '进入【式神】状态（提升20%的无视防御，持续1回合），对前方列目标造成166%的物理伤害，并回复自身已损失生命值的35%',
    config: {},
  },
  {
    skillId: '3203030131',
    kind: 'h2030301-sword-way',
    requires: ['若回合开始时自身能量低于800点', '若自身能量高于800点'],
    evidence: '若回合开始时自身能量低于800点，则使用【御之道】（30%减伤1回合）；高于800点则使用【突之道】（下次终结技伤害+30%）',
    config: {},
  },
  {
    skillId: '3203030151',
    kind: 'h2030301-wind-feather',
    requires: ['单次所受伤害不超过最大生命值的30%', '每当所受累计伤害超过自身最大生命值的30%，对敌方全体造成攻击力55%的物理伤害'],
    evidence: '单次所受伤害不超过最大生命值的30%；每当所受累计伤害超过自身最大生命值的30%，对敌方全体造成攻击力55%的物理伤害，触发后重新计算，1场战斗最多触发5次',
    config: {},
  },
  {
    skillId: '4203030161',
    kind: 'h2030301-aw1-cleanse',
    requires: ['每次普攻/绝招后，驱散自身1个异常状态'],
    evidence: '每次普攻/绝招后，驱散自身1个异常状态',
    config: {},
  },
  {
    skillId: '4203030162',
    kind: 'h2030301-aw2-charger',
    requires: ['我方冲锋冒险者首次释放终结技，提升10%无视防御和10%最终伤害加成'],
    evidence: '我方冲锋冒险者首次释放终结技，提升10%无视防御和10%最终伤害加成；强化【疾风留羽】每次化身提升后续化身25%最终伤害加成',
    config: {},
  },
  {
    skillId: '4203030163',
    kind: 'h2030301-aw3-feather',
    requires: ['强化【疾风留羽】，伤害系数提升至80%，每次化身都会提升后续化身35%的最终伤害加成'],
    evidence: '强化【疾风留羽】，伤害系数提升至80%，每次化身都会提升后续化身35%的最终伤害加成',
    config: {},
  },
  {
    skillId: '323030175',
    kind: 'h2030301-mastery5-shishen',
    requires: ['【式神】在原加成之上额外提升自己5%无视防御、10%暴击'],
    evidence: '【式神】在原加成之上额外提升自己5%无视防御、10%暴击',
    config: { replaceTriggers: true },
  },
  {
    skillId: '6203030106',
    kind: 'h2030301-rare-skill',
    requires: ['释放终结技时附加自身攻击力120%的真实伤害，由技能目标均摊'],
    evidence: '释放终结技时附加自身攻击力120%的真实伤害，由技能目标均摊（单个目标不超过自身攻击力90%）；终结技+15%伤害加成和+15%最终暴击率，仅命中1目标时额外+15%暴击伤害并降低目标10%无视防御抵抗和5%防御力1回合',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h2030301-ultimate-shishen': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || Number(payload?.skill?.id) !== 2203030113) return false;
      const hasMastery5 = hasSkill(unit, '323030175');
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: SHISHEN_ID,
        statModifiers: {
          'ignore-defense': hasMastery5 ? 0.25 : 0.20,
          ...(hasMastery5 ? { 'crit-rate': 0.10 } : {}),
        },
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '2203030113',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    return { ultimateShishen: true };
  },

  'h2030301-sword-way': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (!unit.alive) return false;
      const round = Number(state?.round ?? payload?.round ?? 1);
      unit.buffs ??= [];
      if (Number(unit.energy || 0) < 800) {
        upsertModifier(unit.buffs, {
          id: YU_WAY_ID,
          statType: 'damage-reduction',
          magnitude: 0.30,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '3203030131',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      } else {
        upsertModifier(unit.buffs, {
          id: TU_WAY_ID,
          statType: 'damage-bonus',
          actionType: 'ultimate',
          magnitude: 0.30,
          durationType: 'trigger-count',
          remainingTriggers: 1,
          trigger: 'ultimate',
          source: unit.id,
          sourceSkill: '3203030131',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }
      return null;
    }, {});
    return { swordWay: true };
  },

  'h2030301-wind-feather': ({ unit }) => {
    const p = proprietaryOf(unit);
    p.h2030301DmgAccum = 0;
    p.h2030301FeatherCount = 0;

    // Enforce 30% max-HP single-hit cap even on otherwise fatal hits.
    const prevGuard = p.fatalGuard;
    p.fatalGuard = (target, info) => {
      const cap = Math.max(1, Math.floor(effectiveMaxHp(target) * 0.30));
      if (target.hp > cap && Number(info?.damage ?? 0) > cap) {
        return { survived: true, hp: Math.max(1, target.hp - cap) };
      }
      return typeof prevGuard === 'function' ? prevGuard(target, info) : null;
    };

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== unit.id || payload?.harm?.dodged) return false;
      const harm = payload?.harm;
      if (!harm) return false;
      const cap = Math.max(1, Math.floor(effectiveMaxHp(unit) * 0.30));
      const hpDamage = Number(harm.hpDamage ?? 0);
      if (unit.alive && hpDamage > cap) {
        unit.hp = Math.min(unit.maxHp, unit.hp + (hpDamage - cap));
      }
      const effectiveTaken = Math.min(cap, Number(harm.value ?? 0));
      if (!(effectiveTaken > 0)) return false;

      p.h2030301DmgAccum = (p.h2030301DmgAccum || 0) + effectiveTaken;
      if (!unit.alive || p.h2030301DmgAccum < cap || (p.h2030301FeatherCount || 0) >= 5) {
        return null;
      }

      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const baseRatio = hasSkill(unit, '4203030163') ? 0.80 : 0.55;
      const perStackBonus = hasSkill(unit, '4203030163') ? 0.35 : hasSkill(unit, '4203030162') ? 0.25 : 0;

      const triggerIndex = p.h2030301FeatherCount || 0;
      p.h2030301FeatherCount = triggerIndex + 1;
      p.h2030301DmgAccum = 0;

      const dmgScale = 1 + triggerIndex * perStackBonus;
      const rawAmount = effectiveAttack(unit) * baseRatio * dmgScale * (1 + effectiveDamageBonus(unit));
      for (const enemy of livingEnemies(state, unit.team)) {
        dealBonusDamage(unit, enemy, rawAmount, state, {
          actionId,
          isTrueDamage: false,
          canCrit: true,
        });
      }
      return null;
    }, {});

    return { singleHitCapRatio: 0.30, maxTriggers: 5 };
  },

  'h2030301-aw1-cleanse': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack' || !unit.alive) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      dispelDebuffs(unit, 1, { events: state?.events, actionId });
      return null;
    }, {});
    return { aw1Cleanse: 1 };
  },

  'h2030301-aw2-charger': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      const actor = payload?.actor;
      if (!unit.alive || !actor?.alive || actor.team !== unit.team) return false;
      if (Number(actor.profession) !== CHARGER_PROFESSION || payload?.actionType !== 'ultimate') return false;
      const key = counterKey('h2030301-aw2-first-ult', 0, actor.id);
      if (readCounter(unit, key) > 0) return false;
      bumpCounter(unit, key, 1);
      actor.buffs ??= [];
      upsertModifier(actor.buffs, {
        id: AW2_CHARGER_ID,
        actionType: 'ultimate',
        statModifiers: { 'ignore-defense': 0.10, 'damage-bonus': 0.10 },
        durationType: 'trigger-count',
        remainingTriggers: 1,
        trigger: 'ultimate',
        source: unit.id,
        sourceSkill: '4203030162',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    return { aw2ChargerBoost: true };
  },

  'h2030301-aw3-feather': () => ({ featherEnhanced: true }),
  'h2030301-mastery5-shishen': () => ({ mastery5Shishen: true }),

  'h2030301-rare-skill': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const targets = typeof payload.resolveTargets === 'function' ? payload.resolveTargets() : [];
      const singleTarget = targets.length === 1;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: RARE_ULT_BUFF_ID,
        actionType: 'ultimate',
        statModifiers: {
          'damage-bonus': 0.15,
          'crit-rate': 0.15,
          ...(singleTarget ? { 'crit-damage': 0.15 } : {}),
        },
        durationType: 'trigger-count',
        remainingTriggers: 1,
        trigger: 'ultimate',
        source: unit.id,
        sourceSkill: '6203030106',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, RARE_ULT_BUFF_ID, unit.id);
      if (!unit.alive) return null;

      const rawTargetIds = state?.actionContext?.targetIds ?? [];
      const targetIdSet = new Set(rawTargetIds);
      const hitEnemies = livingEnemies(state, unit.team).filter(e => targetIdSet.has(e.id));
      if (!hitEnemies.length) return null;

      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const round = Number(state?.round ?? 1);
      const atk = effectiveAttack(unit);
      const divisor = Math.max(1, rawTargetIds.length || hitEnemies.length);
      const perTarget = Math.min(atk * 0.90, (atk * 1.20) / divisor);

      for (const enemy of hitEnemies) {
        dealBonusDamage(unit, enemy, perTarget, state, {
          actionId,
          isTrueDamage: true,
          canCrit: false,
        });
      }

      if (divisor === 1 && hitEnemies[0]?.alive) {
        const single = hitEnemies[0];
        single.debuffs ??= [];
        upsertModifier(single.debuffs, {
          id: RARE_DEF_DOWN_ID,
          statModifiers: { 'defense-percent': -0.05 },
          ignoreDefenseResistDown: 0.10,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '6203030106',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }
      return null;
    }, {});

    return { rareSkill: true };
  },
};
