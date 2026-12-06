/**
 * Hero 3010301 — 赏金猎人 (Bounty Hunter, Quality 30 R, Camp 3, Assassin/Breaker)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes.
 */

import {
  PROPRIETARY_HOOKS,
  grantEnergy,
  hasSkill,
  makeCatalogSkill,
  proprietaryOf,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 3010301;
export const HERO_NAME = '赏金猎人';

const DYN_PREFIX = 'h3010301-dyn-';

function activeNonDynamicBuffs(unit) {
  return (unit.buffs ?? []).filter(b => !String(b?.id ?? '').startsWith(DYN_PREFIX));
}

function ensureBuffLossEnergyHook(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h3010301BuffLossRegistered) return;
  prop.h3010301BuffLossRegistered = true;
  prop.h3010301TrackedBuffs = new Set(activeNonDynamicBuffs(unit));

  const syncLostBuffs = () => {
    if (!unit.alive) return false;
    const current = new Set(activeNonDynamicBuffs(unit));
    let lost = 0;
    for (const prev of prop.h3010301TrackedBuffs) {
      if (!current.has(prev)) lost++;
    }
    prop.h3010301TrackedBuffs = current;
    if (lost > 0) {
      const perBuff = hasSkill(unit, '4301030163') ? 180 : 60;
      grantEnergy(unit, lost * perBuff);
    }
    return null;
  };

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, syncLostBuffs, {});
  registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, syncLostBuffs, {});
  registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, syncLostBuffs, {});
  registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, syncLostBuffs, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2301030111',
    name: '致命子弹',
    type: 'Ultimate',
    description: '对敌方前排目标造成108%的物理伤害，附加15%无视防御和10%暴击率',
    ability: { tid: 2301030111, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2301030111, type_des: 3, show_name: 602500705, skill_icon: 'Icon_Skill_BuLin_n1.png', text: 601501070, detail_text: 0 },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 1000,
    effects: [{ target: { targetType: 'priority-enemy-row' }, effect: { type: 'damage', damageType: 'physical', multiplier: 1.08, ignoreDefense: 0.15, critRateBonus: 0.1 } }],
  }),
  makeCatalogSkill({
    id: '2301030112',
    name: '致命子弹',
    type: 'Ultimate',
    description: '对敌方前排目标造成114%的物理伤害，附加15%无视防御和10%暴击率',
    ability: { tid: 2301030112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2301030112, type_des: 3, show_name: 602500706, skill_icon: 'Icon_Skill_BuLin_n1.png', text: 601501071, detail_text: 0 },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 1000,
    effects: [{ target: { targetType: 'priority-enemy-row' }, effect: { type: 'damage', damageType: 'physical', multiplier: 1.14, ignoreDefense: 0.15, critRateBonus: 0.1 } }],
  }),
  makeCatalogSkill({
    id: '2301030113',
    name: '致命子弹',
    type: 'Ultimate',
    description: '对敌方前排目标造成127%的物理伤害，附加15%无视防御和10%暴击率',
    ability: { tid: 2301030113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2301030113, type_des: 3, show_name: 602500707, skill_icon: 'Icon_Skill_BuLin_n1.png', text: 601501072, detail_text: 0 },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 1000,
    effects: [{ target: { targetType: 'priority-enemy-row' }, effect: { type: 'damage', damageType: 'physical', multiplier: 1.27, ignoreDefense: 0.15, critRateBonus: 0.1 } }],
  }),
  makeCatalogSkill({
    id: '3301030111',
    name: '符文子弹',
    type: 'Passive',
    description: '终结技额外附加10%的最终伤害提升',
    ability: { tid: 3301030111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3301030111, type_des: 2, show_name: 602500929, skill_icon: 'Icon_Skill_BuLin_b1.png', text: 601502195, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3301030131',
    name: '火药倾泻',
    type: 'Passive',
    description: '自身每受到1个增益状态加成，普攻/绝招的最终伤害提高25%，暴击率提高5%，最多叠加3层',
    ability: { tid: 3301030131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3301030131, type_des: 2, show_name: 602500931, skill_icon: 'Icon_Skill_BuLin_b3.png', text: 601502197, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3301030151',
    name: '终结快感',
    type: 'Passive',
    description: '自身受到2个及以上增益状态加成时，所有攻击无视防御效果提升15%，暴击率提升10%',
    ability: { tid: 3301030151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3301030151, type_des: 2, show_name: 602500933, skill_icon: 'Icon_Skill_BuLin_b5.png', text: 601502199, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4301030161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '自身每有1个增益状态被驱散或者消退，回复60点能量',
    ability: { tid: 4301030161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4301030161, type_des: 4, show_name: 602501126, skill_icon: 'Icon_Skill_juexing.png', text: 601503117, detail_text: 0 },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4301030162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每拥有1个增益状态，提升终结技10%最终伤害和5%暴击率，最多叠加3层',
    ability: { tid: 4301030162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4301030162, type_des: 4, show_name: 602501127, skill_icon: 'Icon_Skill_juexing.png', text: 601503118, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4301030163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '自身每有1个增益状态被驱散或者消退，回复180点能量',
    ability: { tid: 4301030163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4301030163, type_des: 4, show_name: 602501128, skill_icon: 'Icon_Skill_juexing.png', text: 601503119, detail_text: 0 },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '331030171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 331030171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 331030171, type_des: 9, show_name: 6503296, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400196, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '331030172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 331030172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 331030172, type_des: 9, show_name: 6503297, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400197, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '331030173',
    name: '弱点洞悉',
    type: 'Mastery',
    description: '进入战斗后，无视防御提升5%和命中率提升10%',
    ability: { tid: 331030173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 331030173, type_des: 9, show_name: 6503298, skill_icon: 'mastery_skill_yellow_01.png', text: 604400198, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'hit-rate', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'hit-rate', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '331030174',
    name: '会心一击',
    type: 'Mastery',
    description: '普攻/绝招时，额外附加5%的无视防御和5%的最终伤害',
    ability: { tid: 331030174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 331030174, type_des: 9, show_name: 6503299, skill_icon: 'mastery_skill_yellow_02.png', text: 604400199, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-attack', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-attack', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-skill-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-skill-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }, priority: 0, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '331030175',
    name: '充能暴击',
    type: 'Mastery',
    description: '前3次释放终结技，额外附加20%的暴击率和50%暴击伤害',
    ability: { tid: 331030175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 331030175, type_des: 9, show_name: 6503300, skill_icon: 'mastery_skill_yellow_03.png', text: 604400200, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.2, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.5, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-ultimate-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 3, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.2, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-ultimate-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 3, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.5, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
    ],
  }),
];

export const RULES = [
  {
    skillId: '3301030111',
    kind: 'h3010301-rune-bullet',
    requires: ['终结技额外附加10%的最终伤害提升'],
    evidence: '终结技额外附加10%的最终伤害提升',
    config: { magnitude: 0.10 },
  },
  {
    skillId: '3301030131',
    kind: 'h3010301-gunpowder',
    requires: ['自身每受到1个增益状态加成，普攻/绝招的最终伤害提高25%，暴击率提高5%，最多叠加3层'],
    evidence: '自身每受到1个增益状态加成，普攻/绝招的最终伤害提高25%，暴击率提高5%，最多叠加3层',
    config: { dmgPerBuff: 0.25, critPerBuff: 0.05, maxStacks: 3 },
  },
  {
    skillId: '3301030151',
    kind: 'h3010301-finish-thrill',
    requires: ['自身受到2个及以上增益状态加成时，所有攻击无视防御效果提升15%，暴击率提升10%'],
    evidence: '自身受到2个及以上增益状态加成时，所有攻击无视防御效果提升15%，暴击率提升10%',
    config: { minBuffs: 2, ignoreDefense: 0.15, critRate: 0.10 },
  },
  {
    skillId: '4301030161',
    kind: 'h3010301-buff-loss-energy',
    requires: ['自身每有1个增益状态被驱散或者消退，回复60点能量'],
    evidence: '自身每有1个增益状态被驱散或者消退，回复60点能量',
    config: { energyPerBuff: 60 },
  },
  {
    skillId: '4301030162',
    kind: 'h3010301-awake-buff-ult',
    requires: ['每拥有1个增益状态，提升终结技10%最终伤害和5%暴击率，最多叠加3层'],
    evidence: '每拥有1个增益状态，提升终结技10%最终伤害和5%暴击率，最多叠加3层',
    config: { dmgPerBuff: 0.10, critPerBuff: 0.05, maxStacks: 3 },
  },
  {
    skillId: '4301030163',
    kind: 'h3010301-buff-loss-energy',
    requires: ['自身每有1个增益状态被驱散或者消退，回复180点能量'],
    evidence: '自身每有1个增益状态被驱散或者消退，回复180点能量',
    config: { energyPerBuff: 180 },
  },
  {
    skillId: '331030174',
    kind: 'h3010301-mastery4-attack-bonus',
    requires: ['普攻/绝招时，额外附加5%的无视防御和5%的最终伤害'],
    evidence: '普攻/绝招时，额外附加5%的无视防御和5%的最终伤害',
    config: { ignoreDefense: 0.05, damageBonus: 0.05, replaceTriggers: true },
  },
  {
    skillId: '331030175',
    kind: 'h3010301-mastery5-first3-ult',
    requires: ['前3次释放终结技，额外附加20%的暴击率和50%暴击伤害'],
    evidence: '前3次释放终结技，额外附加20%的暴击率和50%暴击伤害',
    config: { maxUses: 3, critRate: 0.20, critDamage: 0.50, replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h3010301-rune-bullet': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h3010301-rune-bullet',
      statType: 'damage-bonus',
      actionType: 'ultimate',
      magnitude: 0.10,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3301030111',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { runeBullet: 0.10 };
  },

  'h3010301-gunpowder': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      const stacks = Math.min(3, activeNonDynamicBuffs(unit).length);
      if (!(stacks > 0)) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h3010301-dyn-gunpowder',
        statModifiers: { 'damage-bonus': 0.25 * stacks, 'crit-rate': 0.05 * stacks },
        actionType: 'attack',
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '3301030131',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      removeModifierById(unit.buffs, 'h3010301-dyn-gunpowder', unit.id);
      return null;
    }, {});
    return { gunpowder: true };
  },

  'h3010301-finish-thrill': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id) return false;
      if (activeNonDynamicBuffs(unit).length < 2) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h3010301-dyn-thrill',
        statModifiers: { 'ignore-defense': 0.15, 'crit-rate': 0.10 },
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '3301030151',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id) return false;
      removeModifierById(unit.buffs, 'h3010301-dyn-thrill', unit.id);
      return null;
    }, {});
    return { finishThrill: true };
  },

  'h3010301-buff-loss-energy': ({ unit }) => {
    ensureBuffLossEnergyHook(unit);
    return { energyPerLostBuff: hasSkill(unit, '4301030163') ? 180 : 60 };
  },

  'h3010301-awake-buff-ult': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const stacks = Math.min(3, activeNonDynamicBuffs(unit).length);
      if (!(stacks > 0)) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h3010301-dyn-awake-ult',
        statModifiers: { 'damage-bonus': 0.10 * stacks, 'crit-rate': 0.05 * stacks },
        actionType: 'ultimate',
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '4301030162',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, 'h3010301-dyn-awake-ult', unit.id);
      return null;
    }, {});
    return { awakeBuffUlt: true };
  },

  'h3010301-mastery4-attack-bonus': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h3010301-dyn-m4-attack',
        statModifiers: { 'ignore-defense': 0.05, 'damage-bonus': 0.05 },
        actionType: 'attack',
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '331030174',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      removeModifierById(unit.buffs, 'h3010301-dyn-m4-attack', unit.id);
      return null;
    }, {});
    return { mastery4: true };
  },

  'h3010301-mastery5-first3-ult': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h3010301-dyn-m5-first3-ult',
        statModifiers: { 'crit-rate': 0.20, 'crit-damage': 0.50 },
        actionType: 'ultimate',
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '331030175',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, { maxPerBattle: 3 });

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, 'h3010301-dyn-m5-first3-ult', unit.id);
      return null;
    }, {});
    return { mastery5MaxUses: 3 };
  },
};
