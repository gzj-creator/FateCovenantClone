/**
 * Hero 3020501 — 灵刃艾莉 (Spirit Blade Ellie, Quality 40 SR Assassin)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes.
 * Note: Legacy metadata-fallback entry 6910001039 is intentionally omitted.
 */

import {
  PROPRIETARY_HOOKS,
  bumpCounter,
  countDebuffs,
  livingEnemies,
  makeCatalogSkill,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 3020501;
export const HERO_NAME = '灵刃艾莉';

const S111_ULT_DMG_ID = 'h3020501-s111-ult-dmg';
const S131_DEBUFF_CRIT_ID = 'h3020501-s131-debuff-crit';
const S151_LOWHP_DMG_ID = 'h3020501-s151-lowhp-dmg';
const S151_ULT_DMG_ID = 'h3020501-s151-ult-dmg';
const A1_ULT_DMG_ID = 'h3020501-a1-ult-dmg';
const A2_DEBUFF_CRIT_ID = 'h3020501-a2-debuff-crit-vuln';
const A3_DEBUFF_CRITDMG_ID = 'h3020501-a3-debuff-critdmg-vuln';
const M4_ATTACK_BONUS_ID = 'h3020501-m4-attack-bonus';
const M5_ULT_CRIT_ID = 'h3020501-m5-ult-crit';
const M5_ULT_COUNT_KEY = 'h3020501-m5-ult-count';

function refreshDebuffCritAura(unit, state) {
  if (!unit?.alive) return;
  const debuffedEnemies = Math.min(6, livingEnemies(state, unit.team).filter(e => countDebuffs(e) > 0).length);
  unit.buffs ??= [];
  if (debuffedEnemies <= 0) {
    removeModifierById(unit.buffs, S131_DEBUFF_CRIT_ID, unit.id);
    return;
  }
  const bonus = debuffedEnemies * 0.04;
  upsertModifier(unit.buffs, {
    id: S131_DEBUFF_CRIT_ID,
    statModifiers: {
      'crit-rate': bonus,
      'crit-damage': bonus,
    },
    durationType: 'permanent',
    source: unit.id,
    sourceSkill: '3302050131',
  }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 0) });
}

function makeBladeDanceEffects(multiplier) {
  return [
    {
      targetGroup: 'hit-enemies',
      target: { targetType: 'priority-back-row' },
      effect: { type: 'damage', damageType: 'physical', multiplier, critRateBonus: 0.3, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    },
    {
      targetGroup: 'hit-enemies',
      target: { targetType: 'priority-back-row' },
      effect: { type: 'damage', damageType: 'physical', multiplier, critRateBonus: 0.3, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    },
  ];
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2302050112',
    name: '锋刃之舞',
    type: 'Ultimate',
    description: '对敌方后排目标造成2段57%的物理伤害，附加30%的最终暴击',
    ability: { tid: 2302050112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2302050112, type_des: 3, show_name: 602500688, skill_icon: 'Icon_Skill_ailikesi_n2.png', text: 601501062, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'priority-back-row',
    energyCost: 1000,
    effects: makeBladeDanceEffects(0.57),
  }),
  makeCatalogSkill({
    id: '2302050113',
    name: '锋刃之舞',
    type: 'Ultimate',
    description: '对敌方后排目标造成2段63%的物理伤害，附加30%的最终暴击',
    ability: { tid: 2302050113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2302050113, type_des: 3, show_name: 602500689, skill_icon: 'Icon_Skill_ailikesi_n2.png', text: 601501063, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'priority-back-row',
    energyCost: 1000,
    effects: makeBladeDanceEffects(0.63),
  }),
  makeCatalogSkill({
    id: '3302050111',
    name: '破甲灵刃',
    type: 'Passive',
    description: '终结技额外附加10%的最终伤害',
    ability: { tid: 3302050111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3302050111, type_des: 2, show_name: 602500884, skill_icon: 'Icon_Skill_ailikesi_b1.png', text: 601502180, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3302050131',
    name: '击敌破绽',
    type: 'Passive',
    description: '每有1个处于负面状态的敌方单位，提升4%暴击率和暴击伤害，最多可叠加至24%',
    ability: { tid: 3302050131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3302050131, type_des: 2, show_name: 602500886, skill_icon: 'Icon_Skill_ailikesi_b3.png', text: 601502182, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3302050151',
    name: '弱者退散',
    type: 'Passive',
    description: '目标生命低于50%时，对其造成的最终伤害提升20%；释放终结技时，最终伤害提升20%',
    ability: { tid: 3302050151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3302050151, type_des: 2, show_name: 602500888, skill_icon: 'Icon_Skill_ailikesi_b5.png', text: 601502184, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4302050161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技伤害结果提升15%',
    ability: { tid: 4302050161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4302050161, type_des: 4, show_name: 602501099, skill_icon: 'Icon_Skill_juexing.png', text: 601503108, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4302050162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '目标处于负面状态时，对其造成的最终暴击率提升30%',
    ability: { tid: 4302050162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4302050162, type_des: 4, show_name: 602501100, skill_icon: 'Icon_Skill_juexing.png', text: 601503109, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4302050163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '目标处于负面状态时，对其造成的暴击伤害提升45%',
    ability: { tid: 4302050163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4302050163, type_des: 4, show_name: 602501101, skill_icon: 'Icon_Skill_juexing.png', text: 601503110, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '332050171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 332050171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332050171, type_des: 9, show_name: 6503281, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400181, detail_text: 0, feature: [] },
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
    id: '332050172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 332050172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332050172, type_des: 9, show_name: 6503282, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400182, detail_text: 0, feature: [] },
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
    id: '332050173',
    name: '弱点洞悉',
    type: 'Mastery',
    description: '进入战斗后，无视防御提升5%和命中率提升10%',
    ability: { tid: 332050173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332050173, type_des: 9, show_name: 6503283, skill_icon: 'mastery_skill_blue_01.png', text: 604400183, detail_text: 0, feature: [] },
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
    id: '332050174',
    name: '会心一击',
    type: 'Mastery',
    description: '普攻/绝招时，额外附加5%的无视防御和5%的最终伤害。',
    ability: { tid: 332050174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332050174, type_des: 9, show_name: 6503284, skill_icon: 'mastery_skill_blue_02.png', text: 604400184, detail_text: 0, feature: [] },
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
      },
    ],
  }),
  makeCatalogSkill({
    id: '332050175',
    name: '涌灵刺刃',
    type: 'Mastery',
    description: '前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    ability: { tid: 332050175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332050175, type_des: 9, show_name: 6503285, skill_icon: 'mastery_skill_blue_03.png', text: 604400185, detail_text: 0, feature: [] },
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
      },
      {
        triggerType: 'on-ultimate-use',
        condition: null,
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
      },
    ],
  }),
];

export const RULES = [
  {
    skillId: '3302050111',
    kind: 'h3020501-passive-slot2',
    requires: ['终结技额外附加10%的最终伤害'],
    evidence: '破甲灵刃：终结技额外附加10%的最终伤害',
    config: {},
  },
  {
    skillId: '3302050131',
    kind: 'h3020501-passive-slot4',
    requires: ['每有1个处于负面状态的敌方单位，提升4%暴击率和暴击伤害，最多可叠加至24%'],
    evidence: '击敌破绽：每有1个处于负面状态的敌方单位，提升4%暴击率和暴击伤害，最多可叠加至24%',
    config: {},
  },
  {
    skillId: '3302050151',
    kind: 'h3020501-passive-slot6',
    requires: ['目标生命低于50%时，对其造成的最终伤害提升20%', '释放终结技时，最终伤害提升20%'],
    evidence: '弱者退散：目标生命低于50%时，对其造成的最终伤害提升20%；释放终结技时，最终伤害提升20%',
    config: {},
  },
  {
    skillId: '4302050161',
    kind: 'h3020501-awakening-1',
    requires: ['终结技伤害结果提升15%'],
    evidence: '非凡觉醒1：终结技伤害结果提升15%',
    config: {},
  },
  {
    skillId: '4302050162',
    kind: 'h3020501-awakening-2',
    requires: ['目标处于负面状态时，对其造成的最终暴击率提升30%'],
    evidence: '非凡觉醒2：目标处于负面状态时，对其造成的最终暴击率提升30%',
    config: {},
  },
  {
    skillId: '4302050163',
    kind: 'h3020501-awakening-3',
    requires: ['目标处于负面状态时，对其造成的暴击伤害提升45%'],
    evidence: '非凡觉醒3：目标处于负面状态时，对其造成的暴击伤害提升45%',
    config: {},
  },
  {
    skillId: '332050174',
    kind: 'h3020501-mastery-4',
    requires: ['普攻/绝招时，额外附加5%的无视防御和5%的最终伤害'],
    evidence: '会心一击：普攻/绝招时，额外附加5%的无视防御和5%的最终伤害',
    config: { replaceTriggers: true },
  },
  {
    skillId: '332050175',
    kind: 'h3020501-mastery-5',
    requires: ['前3次释放终结技，额外附加15%的暴击率和20%暴击伤害'],
    evidence: '涌灵刺刃：前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h3020501-passive-slot2': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: S111_ULT_DMG_ID,
      statType: 'damage-bonus',
      actionType: 'ultimate',
      magnitude: 0.10,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3302050111',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { ultDamageBonus: 0.10 };
  },

  'h3020501-passive-slot4': ({ unit, state }) => {
    refreshDebuffCritAura(unit, state);
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      refreshDebuffCritAura(owner, hookState);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      refreshDebuffCritAura(owner, hookState);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      refreshDebuffCritAura(owner, hookState);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      refreshDebuffCritAura(owner, hookState);
      return null;
    }, {});
    return { debuffCritAura: true };
  },

  'h3020501-passive-slot6': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: S151_LOWHP_DMG_ID,
      statType: 'damage-bonus',
      statScope: 'target-below-half',
      magnitude: 0.20,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3302050151',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    upsertModifier(unit.buffs, {
      id: S151_ULT_DMG_ID,
      statType: 'damage-bonus',
      actionType: 'ultimate',
      magnitude: 0.20,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3302050151',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { lowHpDamageBonus: 0.20, ultDamageBonus: 0.20 };
  },

  'h3020501-awakening-1': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: A1_ULT_DMG_ID,
      statType: 'damage-bonus',
      actionType: 'ultimate',
      magnitude: 0.15,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '4302050161',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { awakening1UltDmg: 0.15 };
  },

  'h3020501-awakening-2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      const targets = typeof payload?.resolveTargets === 'function'
        ? payload.resolveTargets()
        : livingEnemies(hookState, owner.team);
      for (const target of targets) {
        if (!target?.alive || target.team === owner.team || countDebuffs(target) <= 0) continue;
        target.passiveModifiers ??= [];
        upsertModifier(target.passiveModifiers, {
          id: A2_DEBUFF_CRIT_ID,
          statType: 'anti-crit',
          magnitude: -0.30,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: owner.id,
          sourceSkill: '4302050162',
        }, { maxStacks: 1, stacksToAdd: 1, round: Number(hookState?.round ?? 1) });
      }
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id !== owner.id) return false;
      for (const u of hookState?.allUnits ?? []) {
        removeModifierById(u.passiveModifiers, A2_DEBUFF_CRIT_ID, owner.id);
      }
      return null;
    }, {});
    return { awakening2DebuffCrit: 0.30 };
  },

  'h3020501-awakening-3': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      const targets = typeof payload?.resolveTargets === 'function'
        ? payload.resolveTargets()
        : livingEnemies(hookState, owner.team);
      for (const target of targets) {
        if (!target?.alive || target.team === owner.team || countDebuffs(target) <= 0) continue;
        target.passiveModifiers ??= [];
        upsertModifier(target.passiveModifiers, {
          id: A3_DEBUFF_CRITDMG_ID,
          statType: 'crit-damage-reduction',
          magnitude: -0.45,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: owner.id,
          sourceSkill: '4302050163',
        }, { maxStacks: 1, stacksToAdd: 1, round: Number(hookState?.round ?? 1) });
      }
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id !== owner.id) return false;
      for (const u of hookState?.allUnits ?? []) {
        removeModifierById(u.passiveModifiers, A3_DEBUFF_CRITDMG_ID, owner.id);
      }
      return null;
    }, {});
    return { awakening3DebuffCritDmg: 0.45 };
  },

  'h3020501-mastery-4': ({ unit }) => {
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
      sourceSkill: '332050174',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { mastery4AttackBonus: true };
  },

  'h3020501-mastery-5': ({ unit }) => {
    const p = proprietaryOf(unit);
    if (p.h3020501M5Registered) return { mastery5First3Ults: true };
    p.h3020501M5Registered = true;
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
        sourceSkill: '332050175',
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
