/**
 * Hero 1020301 — 狂暴玛丽 (Berserk Mary, Quality 40 SR Attack)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (2 【中毒】).
 *
 * CRITICAL REGRESSION GUARD:
 * - `2102030112`, `2102030113`, `312030174`, `312030175` preserve exact
 *   verified catalog structures tested by `hero-skill-selection.test.mjs`.
 */

import {
  PROPRIETARY_HOOKS,
  grantEnergy,
  hasSkill,
  livingEnemies,
  makeCatalogSkill,
  proprietaryOf,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 1020301;
export const HERO_NAME = '狂暴玛丽';

const POISON_BONUS_ID = 'h1020301-poison-dmg-bonus';
const MADNESS_CRIT_ID = 'h1020301-madness-crit';
const MADNESS_CDMG_ID = 'h1020301-madness-cdmg';
const RELENTLESS_CRIT_ID = 'h1020301-relentless-crit';
const RELENTLESS_DMG_ID = 'h1020301-relentless-dmg';

function ensureMaryPursuit(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h1020301PursuitRegistered) return;
  prop.h1020301PursuitRegistered = true;
  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    if (!unit.alive || payload?.extra) return false;
    if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
    if (!livingEnemies(state, unit.team).length) return false;
    const chance = hasSkill(unit, '4102030163') ? 1.0 : 0.40;
    if (chance < 1 && (state?.random ? state.random() : 0.5) >= chance) return false;
    return {
      kind: 'extra-action',
      actorId: unit.id,
      action: 'attack',
      reason: 'h1020301-pursuit',
    };
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2102030112',
    name: '噬骨之毒',
    type: 'Ultimate',
    description: '对前方单体目标造成224%魔法伤害，并附加{0}',
    ability: { tid: 2102030112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2102030112, type_des: 3, show_name: 602500641, skill_icon: 'Icon_Skill_anna_n1.png', text: 601501007, detail_text: 0, feature: [2] },
    effectType: 'damage',
    targetType: 'single',
    energyCost: 1000,
    effects: [
      {
        target: { targetType: 'single' },
        targetGroup: 'hit',
        effect: { type: 'damage', damageType: 'magical', multiplier: 2.24 },
      },
      {
        target: { targetType: 'single' },
        targetGroup: 'hit',
        effect: {
          type: 'status',
          statusType: 'poison',
          maxStacks: 2,
          stackGroup: 'poison',
          roundStartDamage: { targetMaxHpRatio: 0.06, casterMaxHpCap: 0.1 },
        },
        duration: { durationType: 'timed', rounds: 2 },
      },
    ],
  }),
  makeCatalogSkill({
    id: '2102030113',
    name: '噬骨之毒',
    type: 'Ultimate',
    description: '对前方单体目标造成248%魔法伤害，并附加{0}',
    ability: { tid: 2102030113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2102030113, type_des: 3, show_name: 602500642, skill_icon: 'Icon_Skill_anna_n1.png', text: 601501008, detail_text: 0, feature: [2] },
    effectType: 'damage',
    targetType: 'single',
    energyCost: 1000,
    effects: [
      {
        target: { targetType: 'single' },
        targetGroup: 'hit',
        effect: { type: 'damage', damageType: 'magical', multiplier: 2.48 },
      },
      {
        target: { targetType: 'single' },
        targetGroup: 'hit',
        effect: {
          type: 'status',
          statusType: 'poison',
          maxStacks: 2,
          stackGroup: 'poison',
          roundStartDamage: { targetMaxHpRatio: 0.06, casterMaxHpCap: 0.1 },
        },
        duration: { durationType: 'timed', rounds: 2 },
      },
    ],
  }),
  makeCatalogSkill({
    id: '3102030111',
    name: '蛇蝎心肠',
    type: 'Passive',
    description: '攻击{0}状态下敌人，伤害提升15%',
    ability: { tid: 3102030111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3102030111, type_des: 2, show_name: 602500764, skill_icon: 'Icon_Skill_anna_b1.png', text: 601502030, detail_text: 0, feature: [2] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3102030131',
    name: '渐入疯狂',
    type: 'Passive',
    description: '释放终结技使之后的2次普攻/绝招必定暴击；每次暴击时，提升10%暴击伤害，最多可提升至30%，持续到战斗结束',
    ability: { tid: 3102030131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3102030131, type_des: 2, show_name: 602500766, skill_icon: 'Icon_Skill_anna_b3.png', text: 601502032, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3102030151',
    name: '不死不休',
    type: 'Passive',
    description: '普攻/绝招暴击率提升15%，且普攻/绝招暴击后，提升30%普攻/绝招伤害，最高提升至120%，持续到战斗结束',
    ability: { tid: 3102030151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3102030151, type_des: 2, show_name: 602500768, skill_icon: 'Icon_Skill_anna_b5.png', text: 601502034, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4102030161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '释放普攻/绝招后，有40%的概率再次追击1次普攻/绝招（追击的普攻/绝招无法再次触发追击，且无法回复能量）',
    ability: { tid: 4102030161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4102030161, type_des: 4, show_name: 602501027, skill_icon: 'Icon_Skill_juexing.png', text: 601503018, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '4102030162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '普攻/绝招造成暴击时，额外回复125点能量值',
    ability: { tid: 4102030162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4102030162, type_des: 4, show_name: 602501028, skill_icon: 'Icon_Skill_juexing.png', text: 601503019, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4102030163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '释放普攻/绝招后，必定触发追击，追击的普攻/绝招无法再触发追击',
    ability: { tid: 4102030163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4102030163, type_des: 4, show_name: 602501029, skill_icon: 'Icon_Skill_juexing.png', text: 601503020, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '312030171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 312030171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312030171, type_des: 9, show_name: 6503141, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400041, detail_text: 0, feature: [] },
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
      priority: 0,
      chance: 1,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    }],
  }),
  makeCatalogSkill({
    id: '312030172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 312030172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312030172, type_des: 9, show_name: 6503142, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400042, detail_text: 0, feature: [] },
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
      priority: 0,
      chance: 1,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    }],
  }),
  makeCatalogSkill({
    id: '312030173',
    name: '直击要害',
    type: 'Mastery',
    description: '进入战斗后，暴击率提升5%和暴击伤害加成提升10%',
    ability: { tid: 312030173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312030173, type_des: 9, show_name: 6503143, skill_icon: 'mastery_skill_purple_01.png', text: 604400043, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.1, isPercentage: true },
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
          effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.05, isPercentage: true },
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
          effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
      },
    ],
  }),
  makeCatalogSkill({
    id: '312030174',
    name: '恶性疗法',
    type: 'Mastery',
    description: '普攻/绝招后，30%概率给目标额外附加1层【中毒】，持续2回合',
    ability: { tid: 312030174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312030174, type_des: 9, show_name: 6503144, skill_icon: 'mastery_skill_purple_02.png', text: 604400044, detail_text: 0, feature: [] },
    effectType: 'status',
    targetType: 'action-enemies',
    effects: [{
      target: { targetType: 'action-enemies' },
      effect: {
        type: 'status',
        statusType: 'poison',
        stacks: 1,
        maxStacks: 2,
        stackGroup: 'poison',
        roundStartDamage: { targetMaxHpRatio: 0.06, casterMaxHpCap: 0.1 },
      },
      duration: { durationType: 'timed', rounds: 2 },
      chance: 0.3,
    }],
    triggers: [
      {
        triggerType: 'on-attack',
        chance: 0.3,
        effect: {
          target: { targetType: 'action-enemies' },
          effect: {
            type: 'status',
            statusType: 'poison',
            stacks: 1,
            maxStacks: 2,
            stackGroup: 'poison',
            roundStartDamage: { targetMaxHpRatio: 0.06, casterMaxHpCap: 0.1 },
          },
          duration: { durationType: 'timed', rounds: 2 },
        },
      },
      {
        triggerType: 'on-ultimate-use',
        chance: 0.3,
        effect: {
          target: { targetType: 'action-enemies' },
          effect: {
            type: 'status',
            statusType: 'poison',
            stacks: 1,
            maxStacks: 2,
            stackGroup: 'poison',
            roundStartDamage: { targetMaxHpRatio: 0.06, casterMaxHpCap: 0.1 },
          },
          duration: { durationType: 'timed', rounds: 2 },
        },
      },
    ],
  }),
  makeCatalogSkill({
    id: '312030175',
    name: '恶意蔓延',
    type: 'Mastery',
    description: '释放终结技时，额外附加10%暴击率和15%暴击伤害',
    ability: { tid: 312030175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312030175, type_des: 9, show_name: 6503145, skill_icon: 'mastery_skill_purple_03.png', text: 604400045, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true, actionType: 'ultimate' },
        duration: { durationType: 'trigger-count', triggers: 1, trigger: 'ultimate' },
        chance: 1,
        unique: true,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.15, isPercentage: true, actionType: 'ultimate' },
        duration: { durationType: 'trigger-count', triggers: 1, trigger: 'ultimate' },
        chance: 1,
        unique: true,
      },
    ],
    triggers: [
      {
        triggerType: 'before-ultimate-use',
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true, actionType: 'ultimate' },
          duration: { durationType: 'trigger-count', triggers: 1, trigger: 'ultimate' },
          chance: 1,
          unique: true,
        },
      },
      {
        triggerType: 'before-ultimate-use',
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.15, isPercentage: true, actionType: 'ultimate' },
          duration: { durationType: 'trigger-count', triggers: 1, trigger: 'ultimate' },
          chance: 1,
          unique: true,
        },
      },
    ],
  }),
];

export const RULES = [
  {
    skillId: '3102030111',
    kind: 'h1020301-venom-heart',
    requires: ['攻击{0}状态下敌人，伤害提升15%'],
    evidence: '攻击【中毒】状态下敌人，伤害提升15%',
    config: {},
  },
  {
    skillId: '3102030131',
    kind: 'h1020301-growing-madness',
    requires: ['释放终结技使之后的2次普攻/绝招必定暴击', '每次暴击时，提升10%暴击伤害，最多可提升至30%'],
    evidence: '释放终结技使之后的2次普攻/绝招必定暴击；每次暴击时，提升10%暴击伤害，最多可提升至30%，持续到战斗结束',
    config: {},
  },
  {
    skillId: '3102030151',
    kind: 'h1020301-relentless',
    requires: ['普攻/绝招暴击率提升15%', '提升30%普攻/绝招伤害，最高提升至120%'],
    evidence: '普攻/绝招暴击率提升15%，且普攻/绝招暴击后，提升30%普攻/绝招伤害，最高提升至120%，持续到战斗结束',
    config: {},
  },
  {
    skillId: '4102030161',
    kind: 'h1020301-awk1-pursuit',
    requires: ['释放普攻/绝招后，有40%的概率再次追击1次普攻/绝招'],
    evidence: '释放普攻/绝招后，有40%的概率再次追击1次普攻/绝招（追击的普攻/绝招无法再次触发追击，且无法回复能量）',
    config: {},
  },
  {
    skillId: '4102030162',
    kind: 'h1020301-awk2-energy',
    requires: ['普攻/绝招造成暴击时，额外回复125点能量值'],
    evidence: '普攻/绝招造成暴击时，额外回复125点能量值',
    config: {},
  },
  {
    skillId: '4102030163',
    kind: 'h1020301-awk3-pursuit',
    requires: ['释放普攻/绝招后，必定触发追击'],
    evidence: '释放普攻/绝招后，必定触发追击，追击的普攻/绝招无法再触发追击',
    config: {},
  },
];

export const HANDLERS = {
  'h1020301-venom-heart': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id) return false;
      const targets = typeof payload.resolveTargets === 'function' ? payload.resolveTargets() : [];
      const hasPoisoned = targets.some(t => t?.debuffs?.some(d => d.type === 'poison' || d.statusType === 'poison'));
      if (!hasPoisoned) {
        removeModifierById(unit.buffs, POISON_BONUS_ID, unit.id);
        return false;
      }
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: POISON_BONUS_ID,
        statType: 'damage-bonus',
        magnitude: 0.15,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '3102030111',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id) return false;
      removeModifierById(unit.buffs, POISON_BONUS_ID, unit.id);
      return null;
    }, {});

    return { poisonDamageBonus: 0.15 };
  },

  'h1020301-growing-madness': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const round = Number(state?.round ?? 1);
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: MADNESS_CRIT_ID,
        statType: 'crit-rate',
        actionType: 'attack',
        magnitude: 1.0,
        durationType: 'trigger-count',
        remainingTriggers: 2,
        trigger: 'attack',
        unique: true,
        refresh: true,
        source: unit.id,
        sourceSkill: '3102030131',
      }, { maxStacks: 1, stacksToAdd: 1, round });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || !payload?.harm?.critical) return false;
      const round = Number(state?.round ?? 1);
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: MADNESS_CDMG_ID,
        statType: 'crit-damage',
        magnitude: 0.10,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '3102030131',
      }, { maxStacks: 3, stacksToAdd: 1, round });
      return null;
    }, {});

    return { growingMadness: true };
  },

  'h1020301-relentless': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: RELENTLESS_CRIT_ID,
      statType: 'crit-rate',
      actionType: 'attack',
      magnitude: 0.15,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3102030151',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id) return false;
      if (payload?.actionType !== 'attack' || !payload?.harm?.critical) return false;
      const round = Number(state?.round ?? 1);
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: RELENTLESS_DMG_ID,
        statType: 'damage-bonus',
        actionType: 'attack',
        magnitude: 0.30,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '3102030151',
      }, { maxStacks: 4, stacksToAdd: 1, round });
      return null;
    }, {});

    return { relentless: true };
  },

  'h1020301-awk1-pursuit': ({ unit }) => {
    ensureMaryPursuit(unit);
    return { pursuitChance: hasSkill(unit, '4102030163') ? 1.0 : 0.40 };
  },

  'h1020301-awk2-energy': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id) return false;
      if (payload?.actionType !== 'attack' || !payload?.harm?.critical) return false;
      if (state?.actionContext?.extra) return false;
      grantEnergy(unit, 125);
      return null;
    }, {});
    return { critEnergy: 125 };
  },

  'h1020301-awk3-pursuit': ({ unit }) => {
    ensureMaryPursuit(unit);
    return { pursuitChance: 1.0 };
  },
};
