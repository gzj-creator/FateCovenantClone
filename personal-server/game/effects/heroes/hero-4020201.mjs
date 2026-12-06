/**
 * Hero 4020201 — 爱心射手 (Cupid Archer, Quality 40 SR Assassin)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes.
 * Note: Legacy metadata-fallback entry 6910001052 is intentionally omitted.
 */

import {
  PROPRIETARY_HOOKS,
  bumpCounter,
  grantEnergy,
  hasSkill,
  livingEnemies,
  makeCatalogSkill,
  pickLowestHp,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 4020201;
export const HERO_NAME = '爱心射手';

const S111_LOWHP_CRITDMG_ID = 'h4020201-s111-lowhp-critdmg';
const S131_LOWHP_DMG_SELF_ID = 'h4020201-s131-lowhp-dmg-self';
const S131_LOWHP_DMG_TARGET_ID = 'h4020201-s131-lowhp-dmg-target';
const AWAKENING_LOWEST_ULT_ID = 'h4020201-awakening-lowest-ult-vuln';
const M4_ATTACK_BONUS_ID = 'h4020201-m4-attack-bonus';
const M5_ULT_CRIT_ID = 'h4020201-m5-ult-crit';
const M5_ULT_COUNT_KEY = 'h4020201-m5-ult-count';

function ensureLowestHpUltBonus(unit) {
  const p = proprietaryOf(unit);
  if (p.h4020201LowestUltRegistered) return;
  p.h4020201LowestUltRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
    if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
    const bonus = hasSkill(owner, '4402020163')
      ? 0.90
      : hasSkill(owner, '4402020162')
        ? 0.60
        : hasSkill(owner, '4402020161')
          ? 0.30
          : 0;
    if (!(bonus > 0)) return false;
    const lowest = pickLowestHp(livingEnemies(hookState, owner.team), 1)[0];
    if (!lowest?.alive) return false;
    lowest.passiveModifiers ??= [];
    upsertModifier(lowest.passiveModifiers, {
      id: AWAKENING_LOWEST_ULT_ID,
      statType: 'damage-reduction',
      actionType: 'ultimate',
      magnitude: -bonus,
      durationType: 'timed',
      duration: 1,
      remainingRounds: 1,
      source: owner.id,
      sourceSkill: hasSkill(owner, '4402020163') ? '4402020163' : hasSkill(owner, '4402020162') ? '4402020162' : '4402020161',
    }, { maxStacks: 1, stacksToAdd: 1, round: Number(hookState?.round ?? 1) });
    return null;
  }, {});

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
    if (payload?.actor?.id !== owner.id) return false;
    for (const u of hookState?.allUnits ?? []) {
      removeModifierById(u.passiveModifiers, AWAKENING_LOWEST_ULT_ID, owner.id);
    }
    return null;
  }, {});
}

function makeHeartRainEffects(multiplier) {
  return [{
    target: { targetType: 'all-enemies' },
    effect: { type: 'damage', damageType: 'physical', multiplier, critRateBonus: 0.3, canCrit: true, variance: 1 },
    duration: { durationType: 'instant', rounds: 0 },
    chance: 1,
  }];
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2402020112',
    name: '爱心箭雨',
    type: 'Ultimate',
    description: '对敌方全体造成75%的物理伤害，附加30%最终暴击率',
    ability: { tid: 2402020112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2402020112, type_des: 3, show_name: 602500717, skill_icon: 'Icon_Skill_eluosi_n1.png', text: 601501082, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: makeHeartRainEffects(0.75),
  }),
  makeCatalogSkill({
    id: '2402020113',
    name: '爱心箭雨',
    type: 'Ultimate',
    description: '对敌方全体造成83%的物理伤害，附加30%最终暴击率',
    ability: { tid: 2402020113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2402020113, type_des: 3, show_name: 602500718, skill_icon: 'Icon_Skill_eluosi_n1.png', text: 601501083, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: makeHeartRainEffects(0.83),
  }),
  makeCatalogSkill({
    id: '3402020111',
    name: '爱心爆破',
    type: 'Passive',
    description: '释放终结技时，若目标生命低于35%时，提升30%暴击伤害',
    ability: { tid: 3402020111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3402020111, type_des: 2, show_name: 602500974, skill_icon: 'Icon_Skill_eluosi_b1.png', text: 601502240, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3402020131',
    name: '箭意觉醒',
    type: 'Passive',
    description: '攻击生命低于35%的目标时，提升30%最终伤害',
    ability: { tid: 3402020131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3402020131, type_des: 2, show_name: 602500976, skill_icon: 'Icon_Skill_eluosi_b3.png', text: 601502242, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3402020151',
    name: '蓄势待发',
    type: 'Passive',
    description: '自身每击败1个敌人，额外获得600点能量',
    ability: { tid: 3402020151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3402020151, type_des: 2, show_name: 602500978, skill_icon: 'Icon_Skill_eluosi_b5.png', text: 601502244, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4402020161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '敌方生命最低的单位，受到施法者终结技最终伤害提升30%',
    ability: { tid: 4402020161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4402020161, type_des: 4, show_name: 602501147, skill_icon: 'Icon_Skill_juexing.png', text: 601503144, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'lowest-hp-enemy',
  }),
  makeCatalogSkill({
    id: '4402020162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '敌方生命最低的单位，受到施法者终结技最终伤害提升60%',
    ability: { tid: 4402020162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4402020162, type_des: 4, show_name: 602501148, skill_icon: 'Icon_Skill_juexing.png', text: 601503145, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'lowest-hp-enemy',
  }),
  makeCatalogSkill({
    id: '4402020163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '敌方生命最低的单位，受到施法者终结技最终伤害提升90%',
    ability: { tid: 4402020163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4402020163, type_des: 4, show_name: 602501149, skill_icon: 'Icon_Skill_juexing.png', text: 601503146, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'lowest-hp-enemy',
  }),
  makeCatalogSkill({
    id: '342020171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 342020171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342020171, type_des: 9, show_name: 6503336, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400236, detail_text: 0, feature: [] },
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
      conditionKey: null,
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
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '342020172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 342020172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342020172, type_des: 9, show_name: 6503337, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400237, detail_text: 0, feature: [] },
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
      conditionKey: null,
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
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '342020173',
    name: '弱点洞悉',
    type: 'Mastery',
    description: '进入战斗后，无视防御提升5%和命中率提升10%',
    ability: { tid: 342020173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342020173, type_des: 9, show_name: 6503338, skill_icon: 'mastery_skill_pink_01.png', text: 604400238, detail_text: 0, feature: [] },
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
          effect: { type: 'stat-modifier', statType: 'hit-rate', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '342020174',
    name: '会心一击',
    type: 'Mastery',
    description: '普攻/绝招时，额外附加5%的无视防御和5%的最终伤害',
    ability: { tid: 342020174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342020174, type_des: 9, show_name: 6503339, skill_icon: 'mastery_skill_pink_02.png', text: 604400239, detail_text: 0, feature: [] },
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
        conditionKey: null,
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
        conditionKey: null,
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
        conditionKey: null,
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
        conditionKey: null,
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
    id: '342020175',
    name: '透骨钻心',
    type: 'Mastery',
    description: '前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    ability: { tid: 342020175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342020175, type_des: 9, show_name: 6503340, skill_icon: 'mastery_skill_pink_03.png', text: 604400240, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.15, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.2, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    ],
    triggers: [
      {
        triggerType: 'on-ultimate-use',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 3,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.15, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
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
        maxTriggers: 3,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.2, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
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
    skillId: '3402020111',
    kind: 'h4020201-passive-slot2',
    requires: ['释放终结技时，若目标生命低于35%时，提升30%暴击伤害'],
    evidence: '爱心爆破：释放终结技时，若目标生命低于35%时，提升30%暴击伤害',
    config: {},
  },
  {
    skillId: '3402020131',
    kind: 'h4020201-passive-slot4',
    requires: ['攻击生命低于35%的目标时，提升30%最终伤害'],
    evidence: '箭意觉醒：攻击生命低于35%的目标时，提升30%最终伤害',
    config: {},
  },
  {
    skillId: '3402020151',
    kind: 'h4020201-passive-slot6',
    requires: ['自身每击败1个敌人，额外获得600点能量'],
    evidence: '蓄势待发：自身每击败1个敌人，额外获得600点能量',
    config: {},
  },
  {
    skillId: '4402020161',
    kind: 'h4020201-awakening-lowest-ult',
    requires: ['敌方生命最低的单位，受到施法者终结技最终伤害提升30%'],
    evidence: '非凡觉醒1：敌方生命最低的单位，受到施法者终结技最终伤害提升30%',
    config: {},
  },
  {
    skillId: '4402020162',
    kind: 'h4020201-awakening-lowest-ult',
    requires: ['敌方生命最低的单位，受到施法者终结技最终伤害提升60%'],
    evidence: '非凡觉醒2：敌方生命最低的单位，受到施法者终结技最终伤害提升60%',
    config: {},
  },
  {
    skillId: '4402020163',
    kind: 'h4020201-awakening-lowest-ult',
    requires: ['敌方生命最低的单位，受到施法者终结技最终伤害提升90%'],
    evidence: '非凡觉醒3：敌方生命最低的单位，受到施法者终结技最终伤害提升90%',
    config: {},
  },
  {
    skillId: '342020174',
    kind: 'h4020201-mastery-4',
    requires: ['普攻/绝招时，额外附加5%的无视防御和5%的最终伤害'],
    evidence: '会心一击：普攻/绝招时，额外附加5%的无视防御和5%的最终伤害',
    config: { replaceTriggers: true },
  },
  {
    skillId: '342020175',
    kind: 'h4020201-mastery-5',
    requires: ['前3次释放终结技，额外附加15%的暴击率和20%暴击伤害'],
    evidence: '透骨钻心：前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h4020201-passive-slot2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const targets = typeof payload?.resolveTargets === 'function'
        ? payload.resolveTargets()
        : livingEnemies(hookState, owner.team);
      for (const target of targets) {
        if (!target?.alive || target.team === owner.team || !(target.maxHp > 0)) continue;
        if (target.hp / target.maxHp >= 0.35) continue;
        target.passiveModifiers ??= [];
        upsertModifier(target.passiveModifiers, {
          id: S111_LOWHP_CRITDMG_ID,
          statType: 'crit-damage-reduction',
          magnitude: -0.30,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: owner.id,
          sourceSkill: '3402020111',
        }, { maxStacks: 1, stacksToAdd: 1, round: Number(hookState?.round ?? 1) });
      }
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id !== owner.id) return false;
      for (const u of hookState?.allUnits ?? []) {
        removeModifierById(u.passiveModifiers, S111_LOWHP_CRITDMG_ID, owner.id);
      }
      return null;
    }, {});
    return { lowHpUltCritDmg: 0.30 };
  },

  'h4020201-passive-slot4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      const targets = (typeof payload?.resolveTargets === 'function'
        ? payload.resolveTargets()
        : livingEnemies(hookState, owner.team)).filter(t => t?.alive && t.team !== owner.team);
      if (!targets.length) return false;
      const lowTargets = targets.filter(t => t.maxHp > 0 && t.hp / t.maxHp < 0.35);
      if (!lowTargets.length) return false;
      const round = Number(hookState?.round ?? 1);
      if (lowTargets.length === targets.length) {
        owner.buffs ??= [];
        upsertModifier(owner.buffs, {
          id: S131_LOWHP_DMG_SELF_ID,
          statType: 'damage-bonus',
          magnitude: 0.30,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: owner.id,
          sourceSkill: '3402020131',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      } else {
        for (const target of lowTargets) {
          target.passiveModifiers ??= [];
          upsertModifier(target.passiveModifiers, {
            id: S131_LOWHP_DMG_TARGET_ID,
            statType: 'damage-reduction',
            magnitude: -0.30,
            durationType: 'timed',
            duration: 1,
            remainingRounds: 1,
            source: owner.id,
            sourceSkill: '3402020131',
          }, { maxStacks: 1, stacksToAdd: 1, round });
        }
      }
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id !== owner.id) return false;
      removeModifierById(owner.buffs, S131_LOWHP_DMG_SELF_ID, owner.id);
      for (const u of hookState?.allUnits ?? []) {
        removeModifierById(u.passiveModifiers, S131_LOWHP_DMG_TARGET_ID, owner.id);
      }
      return null;
    }, {});
    return { lowHpDmgBonus: 0.30 };
  },

  'h4020201-passive-slot6': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload) => {
      if (!owner.alive) return false;
      if (payload?.killer?.id !== owner.id || payload?.unit?.team === owner.team) return false;
      grantEnergy(owner, 600);
      return null;
    }, {});
    return { killEnergy: 600 };
  },

  'h4020201-awakening-lowest-ult': ({ unit }) => {
    ensureLowestHpUltBonus(unit);
    return { lowestHpUltVuln: true };
  },

  'h4020201-mastery-4': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: M4_ATTACK_BONUS_ID,
      actionType: 'attack',
      statModifiers: {
        'ignore-defense': 0.05,
        'damage-bonus': 0.05,
      },
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '342020174',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { mastery4AttackBonus: true };
  },

  'h4020201-mastery-5': ({ unit }) => {
    const p = proprietaryOf(unit);
    if (p.h4020201M5Registered) return { mastery5First3Ults: true };
    p.h4020201M5Registered = true;
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      if (readCounter(owner, M5_ULT_COUNT_KEY) >= 3) return false;
      bumpCounter(owner, M5_ULT_COUNT_KEY, 1);
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: M5_ULT_CRIT_ID,
        actionType: 'ultimate',
        statModifiers: {
          'crit-rate': 0.15,
          'crit-damage': 0.20,
        },
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: owner.id,
        sourceSkill: '342020175',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(hookState?.round ?? 1) });
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== owner.id) return false;
      removeModifierById(owner.buffs, M5_ULT_CRIT_ID, owner.id);
      return null;
    }, {});
    return { mastery5First3Ults: true };
  },
};
