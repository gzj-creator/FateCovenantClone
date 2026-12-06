/**
 * Hero 1020401 — 通灵女巫 (Psychic Witch, Quality 40 SR Defense)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (3 【灵能折射】).
 */

import {
  PROPRIETARY_HOOKS,
  dealBonusDamage,
  dispelBuffs,
  effectiveAttack,
  effectiveMaxHp,
  hasModifier,
  hasSkill,
  healUnit,
  livingEnemies,
  makeCatalogSkill,
  proprietaryOf,
  registerHook,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 1020401;
export const HERO_NAME = '通灵女巫';

const REFRACTION_ID = 'h1020401-refraction';

function ensureWitchUltRefract(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h1020401RefractRegistered) return;
  prop.h1020401RefractRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
    const round = Number(state?.round ?? 1);
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: REFRACTION_ID,
      type: 'refraction',
      dispellable: true,
      durationType: 'timed',
      duration: 2,
      remainingRounds: 2,
      source: unit.id,
      sourceSkill: String(payload?.skill?.id ?? '2102040112'),
    }, { maxStacks: 1, stacksToAdd: 1, round });
    return null;
  }, {});

  registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
    if (!unit.alive || payload?.target?.id !== unit.id) return false;
    if (!payload?.actor?.alive || payload.actor.team === unit.team) return false;
    const harm = payload?.harm;
    if (!harm || harm.dodged || harm.isStatusTick || harm.isConduction) return false;
    if (!hasModifier(unit.buffs, REFRACTION_ID)) return false;

    const taken = Number(harm.value ?? 0);
    if (!(taken > 0)) return false;
    const reflectAmt = Math.min(Math.floor(taken * 0.20), Math.floor(effectiveAttack(unit) * 0.50));
    if (!(reflectAmt > 0)) return false;

    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    const res = dealBonusDamage(unit, payload.actor, reflectAmt, state, {
      actionId,
      isTrueDamage: true,
      isConduction: true,
      isStatusTick: true,
    });
    if (hasSkill(unit, '3102040111') && res?.damage > 0) {
      healUnit(unit, unit, Math.max(1, Math.floor(res.damage * 0.30)), state, { actionId });
    }
    return null;
  }, {});
}

function ensureWitchUltDispel(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h1020401DispelRegistered) return;
  prop.h1020401DispelRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
    const targetIds = new Set(state?.actionContext?.targetIds ?? []);
    if (!targetIds.size) return false;
    const chance = hasSkill(unit, '4102040163') ? 0.70 : 0.50;
    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    for (const enemy of livingEnemies(state, unit.team)) {
      if (!targetIds.has(enemy.id)) continue;
      if ((state?.random ? state.random() : 0.5) < chance) {
        dispelBuffs(enemy, 1, { events: state?.events, actionId });
      }
    }
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2102040112',
    name: '法术爆发',
    type: 'Ultimate',
    description: '对敌方前排目标造成114%的魔法伤害，自身进入{0}',
    ability: { tid: 2102040112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2102040112, type_des: 3, show_name: 602500645, skill_icon: 'Icon_Skill_WenDi_n1.png', text: 601501011, detail_text: 0, feature: [3] },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 1000,
    effects: [{
      target: { targetType: 'priority-enemy-row' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 1.14, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '2102040113',
    name: '法术爆发',
    type: 'Ultimate',
    description: '对敌方前排目标造成127%的魔法伤害，自身进入{0}',
    ability: { tid: 2102040113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2102040113, type_des: 3, show_name: 602500646, skill_icon: 'Icon_Skill_WenDi_n1.png', text: 601501012, detail_text: 0, feature: [3] },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 1000,
    effects: [{
      target: { targetType: 'priority-enemy-row' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 1.27, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3102040111',
    name: '附魔强化',
    type: 'Passive',
    description: '{0}造成反弹伤害的30%将转化为自身生命',
    ability: { tid: 3102040111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3102040111, type_des: 2, show_name: 602500774, skill_icon: 'Icon_Skill_WenDi_b1.png', text: 601502040, detail_text: 0, feature: [3] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3102040131',
    name: '魔灵追击',
    type: 'Passive',
    description: '普攻/绝招后恢复4%-8%生命最大值，生命值越低，恢复量越高',
    ability: { tid: 3102040131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3102040131, type_des: 2, show_name: 602500776, skill_icon: 'Icon_Skill_WenDi_b3.png', text: 601502042, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3102040151',
    name: '魔力涌动',
    type: 'Passive',
    description: '终结技附加最大生命值5%的伤害（不超过自身最大生命值的10%），并回复自身5%的最大生命值',
    ability: { tid: 3102040151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3102040151, type_des: 2, show_name: 602500778, skill_icon: 'Icon_Skill_WenDi_b5.png', text: 601502044, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
  }),
  makeCatalogSkill({
    id: '4102040161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技有50%的概率驱散敌方1个增益状态',
    ability: { tid: 4102040161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4102040161, type_des: 4, show_name: 602501033, skill_icon: 'Icon_Skill_juexing.png', text: 601503024, detail_text: 0, feature: [] },
    effectType: 'dispel',
    targetType: 'priority-enemy-row',
  }),
  makeCatalogSkill({
    id: '4102040162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技的附加伤害系数提升至10%（不超过自身最大生命值的15%），回复量提升至10%',
    ability: { tid: 4102040162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4102040162, type_des: 4, show_name: 602501034, skill_icon: 'Icon_Skill_juexing.png', text: 601503025, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
  }),
  makeCatalogSkill({
    id: '4102040163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技有70%的概率驱散敌方1个增益状态',
    ability: { tid: 4102040163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4102040163, type_des: 4, show_name: 602501035, skill_icon: 'Icon_Skill_juexing.png', text: 601503026, detail_text: 0, feature: [] },
    effectType: 'dispel',
    targetType: 'priority-enemy-row',
  }),
  makeCatalogSkill({
    id: '312040171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 312040171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312040171, type_des: 9, show_name: 6503146, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400046, detail_text: 0, feature: [] },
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
      maxTriggers: 0,
      oncePerBattle: true,
      oncePerRound: false,
      priority: 0,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    }],
  }),
  makeCatalogSkill({
    id: '312040172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 312040172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312040172, type_des: 9, show_name: 6503147, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400047, detail_text: 0, feature: [] },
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
      maxTriggers: 0,
      oncePerBattle: true,
      oncePerRound: false,
      priority: 0,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    }],
  }),
  makeCatalogSkill({
    id: '312040173',
    name: '泰然自若',
    type: 'Mastery',
    description: '进入战斗后，抗暴率提升5%和暴击伤害减免提升10%',
    ability: { tid: 312040173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312040173, type_des: 9, show_name: 6503148, skill_icon: 'mastery_skill_sea_01.png', text: 604400048, detail_text: 0, feature: [] },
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
        maxTriggers: 0,
        oncePerBattle: true,
        oncePerRound: false,
        priority: 0,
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
        maxTriggers: 0,
        oncePerBattle: true,
        oncePerRound: false,
        priority: 0,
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
    id: '312040174',
    name: '迎头痛击',
    type: 'Mastery',
    description: '普攻/绝招后，额外驱散目标1个增益',
    ability: { tid: 312040174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312040174, type_des: 9, show_name: 6503149, skill_icon: 'mastery_skill_sea_02.png', text: 604400049, detail_text: 0, feature: [] },
    effectType: 'dispel',
    targetType: 'single',
    effects: [{
      target: { targetType: 'single' },
      effect: { type: 'dispel', count: 1, removeType: 'buff' },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '312040175',
    name: '傀儡咒术',
    type: 'Mastery',
    description: '前3回合，受到最终伤害降低8%，第3回合结束时回复自身5%的最大生命值',
    ability: { tid: 312040175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312040175, type_des: 9, show_name: 6503150, skill_icon: 'mastery_skill_sea_03.png', text: 604400050, detail_text: 0, feature: [] },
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
        maxTriggers: 0,
        oncePerBattle: true,
        oncePerRound: false,
        priority: 0,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05 },
          duration: { durationType: 'instant', rounds: 0 },
          chance: 1,
        },
      },
    ],
  }),
];

export const RULES = [
  {
    skillId: '2102040112',
    kind: 'h1020401-ult-refract',
    requires: ['对敌方前排目标造成114%的魔法伤害，自身进入{0}'],
    evidence: '对敌方前排目标造成114%的魔法伤害，自身进入【灵能折射】：反弹20%自身受到的伤害，最大不超过自身攻击力的50%，持续2回合',
    config: {},
  },
  {
    skillId: '2102040113',
    kind: 'h1020401-ult-refract',
    requires: ['对敌方前排目标造成127%的魔法伤害，自身进入{0}'],
    evidence: '对敌方前排目标造成127%的魔法伤害，自身进入【灵能折射】：反弹20%自身受到的伤害，最大不超过自身攻击力的50%，持续2回合',
    config: {},
  },
  {
    skillId: '3102040111',
    kind: 'h1020401-enchant-lifesteal',
    requires: ['{0}造成反弹伤害的30%将转化为自身生命'],
    evidence: '【灵能折射】造成反弹伤害的30%将转化为自身生命',
    config: {},
  },
  {
    skillId: '3102040131',
    kind: 'h1020401-spirit-heal',
    requires: ['普攻/绝招后恢复4%-8%生命最大值，生命值越低，恢复量越高'],
    evidence: '普攻/绝招后恢复4%-8%生命最大值，生命值越低，恢复量越高',
    config: {},
  },
  {
    skillId: '3102040151',
    kind: 'h1020401-mana-surge',
    requires: ['终结技附加最大生命值5%的伤害（不超过自身最大生命值的10%），并回复自身5%的最大生命值'],
    evidence: '终结技附加最大生命值5%的伤害（不超过自身最大生命值的10%），并回复自身5%的最大生命值',
    config: {},
  },
  {
    skillId: '4102040161',
    kind: 'h1020401-awk1-dispel',
    requires: ['终结技有50%的概率驱散敌方1个增益状态'],
    evidence: '终结技有50%的概率驱散敌方1个增益状态',
    config: {},
  },
  {
    skillId: '4102040162',
    kind: 'h1020401-awk2',
    requires: ['终结技的附加伤害系数提升至10%（不超过自身最大生命值的15%），回复量提升至10%'],
    evidence: '终结技的附加伤害系数提升至10%（不超过自身最大生命值的15%），回复量提升至10%',
    config: {},
  },
  {
    skillId: '4102040163',
    kind: 'h1020401-awk3-dispel',
    requires: ['终结技有70%的概率驱散敌方1个增益状态'],
    evidence: '终结技有70%的概率驱散敌方1个增益状态',
    config: {},
  },
  {
    skillId: '312040174',
    kind: 'h1020401-m4',
    requires: ['普攻/绝招后，额外驱散目标1个增益'],
    evidence: '普攻/绝招后，额外驱散目标1个增益',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h1020401-ult-refract': ({ unit }) => {
    ensureWitchUltRefract(unit);
    return { refraction: true };
  },

  'h1020401-enchant-lifesteal': () => ({ refractLifesteal: 0.30 }),

  'h1020401-spirit-heal': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      const missingRatio = Math.max(0, Math.min(1, 1 - unit.hp / Math.max(1, unit.maxHp)));
      const healRatio = 0.04 + 0.04 * missingRatio;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      healUnit(unit, unit, effectiveMaxHp(unit) * healRatio, state, { actionId });
      return null;
    }, {});
    return { spiritHeal: [0.04, 0.08] };
  },

  'h1020401-mana-surge': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const upgraded = hasSkill(unit, '4102040162');
      const dmgRatio = upgraded ? 0.10 : 0.05;
      const capRatio = upgraded ? 0.15 : 0.10;
      const healRatio = upgraded ? 0.10 : 0.05;
      const cap = Math.floor(effectiveMaxHp(unit) * capRatio);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);

      for (const enemy of livingEnemies(state, unit.team)) {
        if (!targetIds.has(enemy.id)) continue;
        const amt = Math.min(cap, Math.floor(effectiveMaxHp(enemy) * dmgRatio));
        if (amt > 0) {
          dealBonusDamage(unit, enemy, amt, state, {
            actionId,
            isTrueDamage: true,
            canCrit: false,
          });
        }
      }
      healUnit(unit, unit, effectiveMaxHp(unit) * healRatio, state, { actionId });
      return null;
    }, {});
    return { manaSurge: true };
  },

  'h1020401-awk1-dispel': ({ unit }) => {
    ensureWitchUltDispel(unit);
    return { ultDispelChance: hasSkill(unit, '4102040163') ? 0.70 : 0.50 };
  },

  'h1020401-awk2': () => ({ manaSurgeUpgrade: true }),

  'h1020401-awk3-dispel': ({ unit }) => {
    ensureWitchUltDispel(unit);
    return { ultDispelChance: 0.70 };
  },

  'h1020401-m4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      for (const enemy of livingEnemies(state, unit.team)) {
        if (!targetIds.has(enemy.id)) continue;
        dispelBuffs(enemy, 1, { events: state?.events, actionId });
      }
      return null;
    }, {});
    return { m4Dispel: 1 };
  },
};
