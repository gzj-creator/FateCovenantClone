/**
 * Hero 2010201 — 兔兔瑞贝卡 (Rebecca, Quality 30 R, Camp 2 古域, Warrior)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (66 【右臂】) and LanguageTable 6200097 (【超级轰炸】).
 */

import {
  PROPRIETARY_HOOKS,
  hasSkill,
  livingTeam,
  makeCatalogSkill,
  proprietaryOf,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 2010201;
export const HERO_NAME = '兔兔瑞贝卡';

// Both CombinationShow rows use the same prefab and action timeline.
export const COMBINATION_ABILITY = 6201010106;

export function superBombard(skill) {
  return {
    ...skill,
    name: '超级轰炸',
    implementation: {
      ...skill.implementation,
      targetType: 'all-enemies',
      effects: [
        { target: { targetType: 'all-enemies' }, targetGroup: 'impact', effect: { type: 'damage', damageType: 'physical', multiplier: 0.92, canCrit: true } },
        { target: { targetType: 'all-enemies' }, targetGroup: 'impact', effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: -0.10, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, unique: true },
      ],
    },
  };
}

function isAncientCamp(unit) {
  return Number(unit?.camp) === 2 || Math.floor(Number(unit?.role) / 1000000) === 2;
}

function ensureLowHpCritDamage(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h2010201LowHpCdmgRegistered) return;
  prop.h2010201LowHpCdmgRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
    if (payload?.actor?.id !== unit.id) return false;
    const targets = payload?.resolveTargets?.() ?? [];
    if (!targets.some(t => t?.alive && t.hp < t.maxHp * 0.5)) return false;
    const mag = hasSkill(unit, '4201020163') ? 0.60 : 0.30;
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h2010201-low-hp-cdmg',
      statType: 'crit-damage',
      magnitude: mag,
      durationType: 'timed',
      duration: 1,
      remainingRounds: 1,
      source: unit.id,
      sourceSkill: hasSkill(unit, '4201020163') ? '4201020163' : '4201020161',
    }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
    return null;
  }, {});

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
    if (payload?.actor?.id !== unit.id) return false;
    removeModifierById(unit.buffs, 'h2010201-low-hp-cdmg', unit.id);
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2201020111',
    name: '萝卜强袭',
    type: 'Ultimate',
    description: '对前方单体目标造成211%的物理伤害，并降低敌方10%的伤害减免，持续2回合',
    ability: { tid: 2201020111, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2201020111, type_des: 3, show_name: 602500680, skill_icon: 'Icon_Skill_ruibeik_n1.png', text: 601501045, detail_text: 0 },
    effectType: 'damage',
    targetType: 'single',
    energyCost: 1000,
    effects: [
      { target: { targetType: 'single' }, targetGroup: 'impact', effect: { type: 'damage', damageType: 'physical', multiplier: 2.11 } },
      { target: { targetType: 'single' }, targetGroup: 'impact', effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: -0.1, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, unique: true },
    ],
  }),
  makeCatalogSkill({
    id: '2201020112',
    name: '萝卜强袭',
    type: 'Ultimate',
    description: '对前方单体目标造成224%的物理伤害，并降低敌方10%的伤害减免，持续2回合',
    ability: { tid: 2201020112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2201020112, type_des: 3, show_name: 602500681, skill_icon: 'Icon_Skill_ruibeik_n1.png', text: 601501046, detail_text: 0 },
    effectType: 'damage',
    targetType: 'single',
    energyCost: 1000,
    effects: [
      { target: { targetType: 'single' }, targetGroup: 'impact', effect: { type: 'damage', damageType: 'physical', multiplier: 2.24 } },
      { target: { targetType: 'single' }, targetGroup: 'impact', effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: -0.1, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, unique: true },
    ],
  }),
  makeCatalogSkill({
    id: '2201020113',
    name: '萝卜强袭',
    type: 'Ultimate',
    description: '对前方单体目标造成248%的物理伤害，并降低敌方10%的伤害减免，持续2回合',
    ability: { tid: 2201020113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2201020113, type_des: 3, show_name: 602500682, skill_icon: 'Icon_Skill_ruibeik_n1.png', text: 601501047, detail_text: 0 },
    effectType: 'damage',
    targetType: 'single',
    energyCost: 1000,
    effects: [
      { target: { targetType: 'single' }, targetGroup: 'impact', effect: { type: 'damage', damageType: 'physical', multiplier: 2.48 } },
      { target: { targetType: 'single' }, targetGroup: 'impact', effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: -0.1, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, unique: true },
    ],
  }),
  makeCatalogSkill({
    id: '3201020111',
    name: '暴怒兔兔',
    type: 'Passive',
    description: '终结技额外获得10%的最终伤害提升',
    ability: { tid: 3201020111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3201020111, type_des: 2, show_name: 602500859, skill_icon: 'Icon_Skill_ruibeik_b1.png', text: 601502125, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3201020131',
    name: '狂徒狂兔',
    type: 'Passive',
    description: '终结技额外附加20%最终暴击率，并解锁【右臂】',
    ability: { tid: 3201020131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3201020131, type_des: 2, show_name: 602500861, skill_icon: 'Icon_Skill_ruibeik_b3.png', text: 601502127, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3201020151',
    name: '古灵精怪',
    type: 'Passive',
    description: '目标生命高于50%时，对其造成的最终伤害提升30%；释放终结技时，最终伤害加成系数提升至30%',
    ability: { tid: 3201020151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3201020151, type_des: 2, show_name: 602500863, skill_icon: 'Icon_Skill_ruibeik_b5.png', text: 601502129, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4201020161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '目标生命低于50%时，对其造成的暴击伤害提升30%',
    ability: { tid: 4201020161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4201020161, type_des: 4, show_name: 602501084, skill_icon: 'Icon_Skill_juexing.png', text: 601503075, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4201020162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技最终暴击率提升到35%；瑞贝卡的终结技替换为【超级轰炸】',
    ability: { tid: 4201020162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4201020162, type_des: 4, show_name: 602501085, skill_icon: 'Icon_Skill_juexing.png', text: 601503076, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4201020163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '目标生命低于50%时，对其造成的暴击伤害提升60%',
    ability: { tid: 4201020163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4201020163, type_des: 4, show_name: 602501086, skill_icon: 'Icon_Skill_juexing.png', text: 601503077, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '321020171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 321020171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 321020171, type_des: 9, show_name: 6503231, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400131, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '321020172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 321020172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 321020172, type_des: 9, show_name: 6503232, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400132, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '321020173',
    name: '直击要害',
    type: 'Mastery',
    description: '进入战斗后，暴击率提升5%和暴击伤害加成提升10%',
    ability: { tid: 321020173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 321020173, type_des: 9, show_name: 6503233, skill_icon: 'mastery_skill_gold_01.png', text: 604400133, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '321020174',
    name: '伺机待发',
    type: 'Mastery',
    description: '普攻/绝招后，自身下一次终结技伤害提升15%',
    ability: { tid: 321020174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 321020174, type_des: 9, show_name: 6503234, skill_icon: 'mastery_skill_gold_02.png', text: 604400134, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }],
    triggers: [
      { triggerType: 'on-attack', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-skill-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }, priority: 0, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '321020175',
    name: '大力出奇迹',
    type: 'Mastery',
    description: '释放终结技时，额外附加10%暴击率和15%暴击伤害',
    ability: { tid: 321020175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 321020175, type_des: 9, show_name: 6503235, skill_icon: 'mastery_skill_gold_03.png', text: 604400135, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-ultimate-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-ultimate-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, chance: 1 }, priority: 0, chance: 1 },
    ],
  }),
];

export const RULES = [
  {
    skillId: '3201020111',
    kind: 'h2010201-ult-dmg',
    requires: ['终结技额外获得10%的最终伤害提升'],
    evidence: '终结技额外获得10%的最终伤害提升',
    config: { magnitude: 0.10 },
  },
  {
    skillId: '3201020131',
    kind: 'h2010201-right-arm',
    requires: ['终结技额外附加20%最终暴击率，并解锁'],
    evidence: '终结技额外附加20%最终暴击率，并解锁【右臂】（与埃文共同上阵时，进入战斗额外提升我方古域阵营冒险者15%的暴击率，持续3回合）',
    config: { ultCrit: 0.20, partnerRole: 2010101, campCrit: 0.15, rounds: 3 },
  },
  {
    skillId: '3201020151',
    kind: 'h2010201-high-hp-and-ult',
    requires: ['目标生命高于50%时，对其造成的最终伤害提升30%', '释放终结技时，最终伤害加成系数提升至30%'],
    evidence: '目标生命高于50%时，对其造成的最终伤害提升30%；释放终结技时，最终伤害加成系数提升至30%',
    config: { highHpBonus: 0.30, ultDmgBonus: 0.30 },
  },
  {
    skillId: '4201020161',
    kind: 'h2010201-low-hp-cdmg',
    requires: ['目标生命低于50%时，对其造成的暴击伤害提升30%'],
    evidence: '目标生命低于50%时，对其造成的暴击伤害提升30%',
    config: { critDamage: 0.30 },
  },
  {
    skillId: '4201020162',
    kind: 'h2010201-super-bombard',
    requires: ['终结技最终暴击率提升到35%', '瑞贝卡的终结技替换为【超级轰炸】'],
    evidence: '终结技最终暴击率提升到35%；瑞贝卡的终结技替换为【超级轰炸】（对敌方全体造成92%的伤害，并降低10%的伤害减免，持续2回合）',
    config: { ultCrit: 0.35, aoeMultiplier: 0.92, drReduction: -0.10, rounds: 2 },
  },
  {
    skillId: '4201020163',
    kind: 'h2010201-low-hp-cdmg',
    requires: ['目标生命低于50%时，对其造成的暴击伤害提升60%'],
    evidence: '目标生命低于50%时，对其造成的暴击伤害提升60%',
    config: { critDamage: 0.60 },
  },
  {
    skillId: '321020174',
    kind: 'h2010201-mastery4-next-ult',
    requires: ['普攻/绝招后，自身下一次终结技伤害提升15%'],
    evidence: '普攻/绝招后，自身下一次终结技伤害提升15%',
    config: { magnitude: 0.15, replaceTriggers: true },
  },
  {
    skillId: '321020175',
    kind: 'h2010201-mastery5-ult-crit',
    requires: ['释放终结技时，额外附加10%暴击率和15%暴击伤害'],
    evidence: '释放终结技时，额外附加10%暴击率和15%暴击伤害',
    config: { critRate: 0.10, critDamage: 0.15, replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h2010201-ult-dmg': ({ unit }) => {
    const mag = hasSkill(unit, '3201020151') ? 0.30 : 0.10;
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h2010201-ult-dmg-bonus',
      statType: 'damage-bonus',
      actionType: 'ultimate',
      magnitude: mag,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: hasSkill(unit, '3201020151') ? '3201020151' : '3201020111',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { ultDmgBonus: mag };
  },

  'h2010201-right-arm': ({ unit, state }) => {
    const ultCrit = hasSkill(unit, '4201020162') ? 0.35 : 0.20;
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h2010201-ult-crit',
      statType: 'crit-rate',
      actionType: 'ultimate',
      magnitude: ultCrit,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: hasSkill(unit, '4201020162') ? '4201020162' : '3201020131',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    const allies = livingTeam(state, unit.team);
    const hasEvan = allies.some(ally => Number(ally.role) === 2010101);
    if (hasEvan) {
      for (const ally of allies) {
        if (!isAncientCamp(ally)) continue;
        ally.buffs ??= [];
        upsertModifier(ally.buffs, {
          id: 'h2010201-right-arm-crit',
          statType: 'crit-rate',
          magnitude: 0.15,
          durationType: 'timed',
          duration: 3,
          remainingRounds: 3,
          source: unit.id,
          sourceSkill: '3201020131',
        }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
      }
    }
    return { ultCrit, rightArmTriggered: hasEvan };
  },

  'h2010201-high-hp-and-ult': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h2010201-high-hp-dmg',
      statType: 'damage-bonus',
      statScope: 'target-above-half',
      magnitude: 0.30,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3201020151',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    upsertModifier(unit.buffs, {
      id: 'h2010201-ult-dmg-bonus',
      statType: 'damage-bonus',
      actionType: 'ultimate',
      magnitude: 0.30,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3201020151',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { highHpBonus: 0.30, ultDmgBonus: 0.30 };
  },

  'h2010201-low-hp-cdmg': ({ unit }) => {
    ensureLowHpCritDamage(unit);
    return { lowHpCritDamage: hasSkill(unit, '4201020163') ? 0.60 : 0.30 };
  },

  'h2010201-super-bombard': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h2010201-ult-crit',
      statType: 'crit-rate',
      actionType: 'ultimate',
      magnitude: 0.35,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '4201020162',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    // Shallow-clone unit.skills so shared skill-database entries are never mutated.
    if (Array.isArray(unit.skills)) {
      unit.skills = unit.skills.map(skill => (/^220102011[1-3]$/.test(String(skill.id))
        ? superBombard(skill)
        : skill));
    }
    return { superBombard: true, ultCrit: 0.35 };
  },

  'h2010201-mastery4-next-ult': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || !unit.alive) return false;
      if (payload?.actionType === 'attack') {
        unit.buffs ??= [];
        upsertModifier(unit.buffs, {
          id: 'h2010201-m4-next-ult',
          statType: 'damage-bonus',
          actionType: 'ultimate',
          magnitude: 0.15,
          durationType: 'trigger-count',
          remainingTriggers: 1,
          trigger: 'ultimate',
          source: unit.id,
          sourceSkill: '321020174',
        }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      } else if (payload?.actionType === 'ultimate') {
        removeModifierById(unit.buffs, 'h2010201-m4-next-ult', unit.id);
      }
      return null;
    }, {});
    return { mastery4NextUlt: 0.15 };
  },

  'h2010201-mastery5-ult-crit': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h2010201-m5-ult-crit',
        statModifiers: { 'crit-rate': 0.10, 'crit-damage': 0.15 },
        actionType: 'ultimate',
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '321020175',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, 'h2010201-m5-ult-crit', unit.id);
      return null;
    }, {});
    return { mastery5UltCrit: true };
  },
};
