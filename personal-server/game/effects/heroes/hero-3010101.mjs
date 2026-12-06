/**
 * Hero 3010101 — 抱抱信使 (Hug Messenger, Quality 30 R, Camp 3, Assassin/Breaker)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes.
 */

import {
  PROPRIETARY_HOOKS,
  hasSkill,
  livingEnemies,
  makeCatalogSkill,
  proprietaryOf,
  reduceEnergy,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 3010101;
export const HERO_NAME = '抱抱信使';

function ensureAttackEnergyDrain(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h3010101AttackDrainRegistered) return;
  prop.h3010101AttackDrainRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
    const targetIds = new Set(state?.actionContext?.targetIds ?? []);
    if (!targetIds.size) return false;
    const loss = hasSkill(unit, '4301010161') ? 375 : 250;
    for (const enemy of livingEnemies(state, unit.team)) {
      if (targetIds.has(enemy.id)) reduceEnergy(enemy, loss);
    }
    return null;
  }, {});
}

function ensureAwakeUltDebuff(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h3010101AwakeUltDebuffRegistered) return;
  prop.h3010101AwakeUltDebuffRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
    if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
    const targets = payload?.resolveTargets?.() ?? [];
    if (!targets.length) return false;
    const isTier3 = hasSkill(unit, '4301010163');
    const mag = isTier3 ? -0.35 : -0.18;
    const round = Number(state?.round ?? 1);
    for (const target of targets) {
      if (!target?.alive || target.team === unit.team) continue;
      target.debuffs ??= [];
      upsertModifier(target.debuffs, {
        id: 'h3010101-awake-ult-debuff',
        statModifiers: { 'damage-bonus': mag, 'damage-reduction': mag },
        durationType: 'timed',
        duration: 2,
        remainingRounds: 2,
        source: unit.id,
        sourceSkill: isTier3 ? '4301010163' : '4301010162',
      }, { maxStacks: 1, stacksToAdd: 1, round });
    }
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2301010111',
    name: '爱之抱抱',
    type: 'Ultimate',
    description: '对前方单体目标造成211%的物理伤害，并降低目标25点能量和45%回能速度，持续2回合',
    ability: { tid: 2301010111, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2301010111, type_des: 3, show_name: 602500696, skill_icon: 'Icon_Skill_QinQiLa_n1.png', text: 601501064, detail_text: 0 },
    effectType: 'damage',
    targetType: 'single',
    energyCost: 1000,
    effects: [
      { target: { targetType: 'single' }, targetGroup: 'hit', effect: { type: 'damage', damageType: 'physical', multiplier: 2.11, canCrit: true } },
      { target: { targetType: 'single' }, targetGroup: 'hit', effect: { type: 'energy', energyType: 'loss', magnitude: 25 } },
      { target: { targetType: 'single' }, targetGroup: 'hit', effect: { type: 'stat-modifier', statType: 'energy-bonus', magnitude: -0.45, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, unique: true },
    ],
  }),
  makeCatalogSkill({
    id: '2301010112',
    name: '爱之抱抱',
    type: 'Ultimate',
    description: '对前方单体目标造成224%的物理伤害，并降低目标25点能量和45%回能速度，持续2回合',
    ability: { tid: 2301010112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2301010112, type_des: 3, show_name: 602500697, skill_icon: 'Icon_Skill_QinQiLa_n1.png', text: 601501065, detail_text: 0 },
    effectType: 'damage',
    targetType: 'single',
    energyCost: 1000,
    effects: [
      { target: { targetType: 'single' }, targetGroup: 'hit', effect: { type: 'damage', damageType: 'physical', multiplier: 2.24, canCrit: true } },
      { target: { targetType: 'single' }, targetGroup: 'hit', effect: { type: 'energy', energyType: 'loss', magnitude: 25 } },
      { target: { targetType: 'single' }, targetGroup: 'hit', effect: { type: 'stat-modifier', statType: 'energy-bonus', magnitude: -0.45, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, unique: true },
    ],
  }),
  makeCatalogSkill({
    id: '2301010113',
    name: '爱之抱抱',
    type: 'Ultimate',
    description: '对前方单体目标造成248%的物理伤害，并降低目标25点能量和45%回能速度，持续2回合',
    ability: { tid: 2301010113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2301010113, type_des: 3, show_name: 602500698, skill_icon: 'Icon_Skill_QinQiLa_n1.png', text: 601501066, detail_text: 0 },
    effectType: 'damage',
    targetType: 'single',
    energyCost: 1000,
    effects: [
      { target: { targetType: 'single' }, targetGroup: 'hit', effect: { type: 'damage', damageType: 'physical', multiplier: 2.48, canCrit: true } },
      { target: { targetType: 'single' }, targetGroup: 'hit', effect: { type: 'energy', energyType: 'loss', magnitude: 25 } },
      { target: { targetType: 'single' }, targetGroup: 'hit', effect: { type: 'stat-modifier', statType: 'energy-bonus', magnitude: -0.45, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, unique: true },
    ],
  }),
  makeCatalogSkill({
    id: '3301010111',
    name: '亲近自然',
    type: 'Passive',
    description: '终结技额外降低敌方100点能量',
    ability: { tid: 3301010111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3301010111, type_des: 2, show_name: 602500904, skill_icon: 'Icon_Skill_QinQiLa_b1.png', text: 601502185, detail_text: 0 },
    effectType: 'energy',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '3301010131',
    name: '柔软肚皮',
    type: 'Passive',
    description: '普攻/绝招后，使自身受到的最终伤害下降25%，受到的暴击率降低10%，持续1回合',
    ability: { tid: 3301010131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3301010131, type_des: 2, show_name: 602500906, skill_icon: 'Icon_Skill_QinQiLa_b3.png', text: 601502187, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3301010151',
    name: '你们不要再打了',
    type: 'Passive',
    description: '普攻/绝招可降低目标250点能量',
    ability: { tid: 3301010151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3301010151, type_des: 2, show_name: 602500908, skill_icon: 'Icon_Skill_QinQiLa_b5.png', text: 601502189, detail_text: 0 },
    effectType: 'energy',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '4301010161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '普攻/绝招时，降低敌方能量值提升至375点',
    ability: { tid: 4301010161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4301010161, type_des: 4, show_name: 602501111, skill_icon: 'Icon_Skill_juexing.png', text: 601503111, detail_text: 0 },
    effectType: 'energy',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '4301010162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '释放终结技时，降低敌方18%的最终伤害加成和18%的最终伤害减免，持续2回合',
    ability: { tid: 4301010162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4301010162, type_des: 4, show_name: 602501112, skill_icon: 'Icon_Skill_juexing.png', text: 601503112, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '4301010163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '释放终结技时，降低敌方35%的最终伤害加成和35%的最终伤害减免，持续2回合',
    ability: { tid: 4301010163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4301010163, type_des: 4, show_name: 602501113, skill_icon: 'Icon_Skill_juexing.png', text: 601503113, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '331010171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 331010171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 331010171, type_des: 9, show_name: 6503286, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400186, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '331010172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 331010172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 331010172, type_des: 9, show_name: 6503287, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400187, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '331010173',
    name: '弱点洞悉',
    type: 'Mastery',
    description: '进入战斗后，无视防御提升5%和命中率提升10%',
    ability: { tid: 331010173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 331010173, type_des: 9, show_name: 6503288, skill_icon: 'mastery_skill_green_01.png', text: 604400188, detail_text: 0 },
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
    id: '331010174',
    name: '会心一击',
    type: 'Mastery',
    description: '普攻/绝招时，额外附加5%的无视防御和5%的最终伤害',
    ability: { tid: 331010174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 331010174, type_des: 9, show_name: 6503289, skill_icon: 'mastery_skill_green_02.png', text: 604400189, detail_text: 0 },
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
    id: '331010175',
    name: '势不可挡',
    type: 'Mastery',
    description: '前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    ability: { tid: 331010175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 331010175, type_des: 9, show_name: 6503290, skill_icon: 'mastery_skill_green_03.png', text: 604400190, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.2, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-ultimate-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 3, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-ultimate-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 3, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.2, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
    ],
  }),
];

export const RULES = [
  {
    skillId: '3301010111',
    kind: 'h3010101-ult-extra-drain',
    requires: ['终结技额外降低敌方100点能量'],
    evidence: '终结技额外降低敌方100点能量',
    config: { amount: 100 },
  },
  {
    skillId: '3301010131',
    kind: 'h3010101-soft-belly',
    requires: ['普攻/绝招后，使自身受到的最终伤害下降25%，受到的暴击率降低10%，持续1回合'],
    evidence: '普攻/绝招后，使自身受到的最终伤害下降25%，受到的暴击率降低10%，持续1回合',
    config: { damageReduction: 0.25, antiCrit: 0.10, rounds: 1 },
  },
  {
    skillId: '3301010151',
    kind: 'h3010101-attack-energy-drain',
    requires: ['普攻/绝招可降低目标250点能量'],
    evidence: '普攻/绝招可降低目标250点能量',
    config: { amount: 250 },
  },
  {
    skillId: '4301010161',
    kind: 'h3010101-attack-energy-drain',
    requires: ['普攻/绝招时，降低敌方能量值提升至375点'],
    evidence: '普攻/绝招时，降低敌方能量值提升至375点',
    config: { amount: 375 },
  },
  {
    skillId: '4301010162',
    kind: 'h3010101-awake-ult-debuff',
    requires: ['释放终结技时，降低敌方18%的最终伤害加成和18%的最终伤害减免，持续2回合'],
    evidence: '释放终结技时，降低敌方18%的最终伤害加成和18%的最终伤害减免，持续2回合',
    config: { magnitude: -0.18, rounds: 2 },
  },
  {
    skillId: '4301010163',
    kind: 'h3010101-awake-ult-debuff',
    requires: ['释放终结技时，降低敌方35%的最终伤害加成和35%的最终伤害减免，持续2回合'],
    evidence: '释放终结技时，降低敌方35%的最终伤害加成和35%的最终伤害减免，持续2回合',
    config: { magnitude: -0.35, rounds: 2 },
  },
  {
    skillId: '331010174',
    kind: 'h3010101-mastery4-attack-bonus',
    requires: ['普攻/绝招时，额外附加5%的无视防御和5%的最终伤害'],
    evidence: '普攻/绝招时，额外附加5%的无视防御和5%的最终伤害',
    config: { ignoreDefense: 0.05, damageBonus: 0.05, replaceTriggers: true },
  },
  {
    skillId: '331010175',
    kind: 'h3010101-mastery5-first3-ult',
    requires: ['前3次释放终结技，额外附加15%的暴击率和20%暴击伤害'],
    evidence: '前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    config: { maxUses: 3, critRate: 0.15, critDamage: 0.20, replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h3010101-ult-extra-drain': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      if (!targetIds.size) return false;
      for (const enemy of livingEnemies(state, unit.team)) {
        if (targetIds.has(enemy.id)) reduceEnergy(enemy, 100);
      }
      return null;
    }, {});
    return { ultExtraDrain: 100 };
  },

  'h3010101-soft-belly': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack' || !unit.alive) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h3010101-soft-belly',
        statModifiers: { 'damage-reduction': 0.25, 'anti-crit': 0.10 },
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '3301010131',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    return { softBelly: true };
  },

  'h3010101-attack-energy-drain': ({ unit }) => {
    ensureAttackEnergyDrain(unit);
    return { attackDrain: hasSkill(unit, '4301010161') ? 375 : 250 };
  },

  'h3010101-awake-ult-debuff': ({ unit }) => {
    ensureAwakeUltDebuff(unit);
    return { ultDebuff: hasSkill(unit, '4301010163') ? -0.35 : -0.18 };
  },

  'h3010101-mastery4-attack-bonus': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h3010101-m4-attack',
        statModifiers: { 'ignore-defense': 0.05, 'damage-bonus': 0.05 },
        actionType: 'attack',
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '331010174',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      removeModifierById(unit.buffs, 'h3010101-m4-attack', unit.id);
      return null;
    }, {});
    return { mastery4: true };
  },

  'h3010101-mastery5-first3-ult': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h3010101-m5-first3-ult',
        statModifiers: { 'crit-rate': 0.15, 'crit-damage': 0.20 },
        actionType: 'ultimate',
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '331010175',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, { maxPerBattle: 3 });

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, 'h3010101-m5-first3-ult', unit.id);
      return null;
    }, {});
    return { mastery5MaxUses: 3 };
  },
};
