/**
 * Hero 2020201 — 武姬月 (Wu Jiyue, Quality 40 SR Attack)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (37 【虎威】).
 */

import {
  PROPRIETARY_HOOKS,
  effectiveMaxHp,
  grantEnergy,
  hasSkill,
  healUnit,
  makeCatalogSkill,
  modifierStacksById,
  proprietaryOf,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 2020201;
export const HERO_NAME = '武姬月';

const ULT_DMG_BONUS_ID = 'h2020201-ult-dmg-bonus';
const KILL_DMG_ID = 'h2020201-kill-dmg';
const TIGER_MIGHT_ID = 'h2020201-tiger-might';
const M4_NEXT_ULT_ID = 'h2020201-m4-next-ult';

function ensureTigerUltHooks(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h2020201UltRegistered) return;
  prop.h2020201UltRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
    if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
    const targets = typeof payload.resolveTargets === 'function' ? payload.resolveTargets() : [];
    const maxBonus = hasSkill(unit, '3202020111') ? 0.60 : 0.40;
    let bonus = 0;
    if (targets.length) {
      const avgMissing = targets.reduce((sum, t) => sum + Math.max(0, 1 - t.hp / Math.max(1, t.maxHp)), 0) / targets.length;
      bonus += maxBonus * avgMissing;
      if (hasSkill(unit, '4202020161') && targets.length === 1) {
        bonus += 0.35;
      }
    }
    if (!(bonus > 0)) {
      removeModifierById(unit.buffs, ULT_DMG_BONUS_ID, unit.id);
      return false;
    }
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: ULT_DMG_BONUS_ID,
      statType: 'damage-bonus',
      actionType: 'ultimate',
      magnitude: bonus,
      durationType: 'timed',
      duration: 1,
      remainingRounds: 1,
      source: unit.id,
      sourceSkill: String(payload?.skill?.id ?? '2202020112'),
    }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
    return null;
  }, {});

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
    if (payload?.actor?.id !== unit.id) return false;
    removeModifierById(unit.buffs, ULT_DMG_BONUS_ID, unit.id);
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2202020112',
    name: '猛虎出闸',
    type: 'Ultimate',
    description: '对前方列目标造成150%的物理伤害，目标生命越低，本次攻击附加最终伤害加成越高，最多可提升40%',
    ability: { tid: 2202020112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2202020112, type_des: 3, show_name: 602500675, skill_icon: 'Icon_Skill_Yue_n1.png', text: 601501038, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [{
      target: { targetType: 'enemy-column' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 1.5, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '2202020113',
    name: '猛虎出闸',
    type: 'Ultimate',
    description: '对前方列目标造成166%的物理伤害，目标生命越低，本次攻击附加最终伤害加成越高，最多可提升40%',
    ability: { tid: 2202020113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2202020113, type_des: 3, show_name: 602500676, skill_icon: 'Icon_Skill_Yue_n1.png', text: 601501039, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [{
      target: { targetType: 'enemy-column' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 1.66, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3202020111',
    name: '势不可挡',
    type: 'Passive',
    description: '终结技附加最终伤害加成系数上限提升至60%',
    ability: { tid: 3202020111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3202020111, type_des: 2, show_name: 602500849, skill_icon: 'Icon_Skill_Yue_b1.png', text: 601502095, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3202020131',
    name: '毁灭之刃',
    type: 'Passive',
    description: '自身每击败1名敌人，最终伤害提升25%，持续到战斗结束',
    ability: { tid: 3202020131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3202020131, type_des: 2, show_name: 602500851, skill_icon: 'Icon_Skill_Yue_b3.png', text: 601502097, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3202020151',
    name: '虎啸长天',
    type: 'Passive',
    description: '普攻/绝招后，获得1层{0}',
    ability: { tid: 3202020151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3202020151, type_des: 2, show_name: 602500853, skill_icon: 'Icon_Skill_Yue_b5.png', text: 601502099, detail_text: 0, feature: [37] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4202020161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技目标改为敌方血量百分比最低单位所在列；若所在列仅存在1名敌人，本次造成的最终伤害提升35%',
    ability: { tid: 4202020161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4202020161, type_des: 4, show_name: 602501078, skill_icon: 'Icon_Skill_juexing.png', text: 601503060, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'lowest-hp-enemy-column',
  }),
  makeCatalogSkill({
    id: '4202020162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '获得2层{0}时，额外回复100点能量和5%的最大生命值',
    ability: { tid: 4202020162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4202020162, type_des: 4, show_name: 602501079, skill_icon: 'Icon_Skill_juexing.png', text: 601503061, detail_text: 0, feature: [37] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4202020163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '获得2层{0}时，额外回复200点能量和10%的最大生命值',
    ability: { tid: 4202020163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4202020163, type_des: 4, show_name: 602501080, skill_icon: 'Icon_Skill_juexing.png', text: 601503062, detail_text: 0, feature: [37] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '322020171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 322020171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322020171, type_des: 9, show_name: 6503201, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400101, detail_text: 0, feature: [] },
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
    id: '322020172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 322020172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322020172, type_des: 9, show_name: 6503202, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400102, detail_text: 0, feature: [] },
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
    id: '322020173',
    name: '直击要害',
    type: 'Mastery',
    description: '进入战斗后，暴击率提升5%和暴击伤害加成提升10%',
    ability: { tid: 322020173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322020173, type_des: 9, show_name: 6503203, skill_icon: 'mastery_skill_red_01.png', text: 604400103, detail_text: 0, feature: [] },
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
    id: '322020174',
    name: '伺机待发',
    type: 'Mastery',
    description: '普攻/绝招后，自身下一次终结技伤害提升15%',
    ability: { tid: 322020174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322020174, type_des: 9, show_name: 6503204, skill_icon: 'mastery_skill_red_02.png', text: 604400104, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.15, isPercentage: true, actionType: 'ultimate' },
      duration: { durationType: 'trigger-count', triggers: 1, trigger: 'ultimate' },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '322020175',
    name: '白虎掏心',
    type: 'Mastery',
    description: '释放终结技时，额外附加10%暴击率和15%暴击伤害',
    ability: { tid: 322020175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322020175, type_des: 9, show_name: 6503205, skill_icon: 'mastery_skill_red_03.png', text: 604400105, detail_text: 0, feature: [] },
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
    skillId: '2202020112',
    kind: 'h2020201-tiger-ult',
    requires: ['对前方列目标造成150%的物理伤害，目标生命越低，本次攻击附加最终伤害加成越高，最多可提升40%'],
    evidence: '对前方列目标造成150%的物理伤害，目标生命越低，本次攻击附加最终伤害加成越高，最多可提升40%',
    config: {},
  },
  {
    skillId: '2202020113',
    kind: 'h2020201-tiger-ult',
    requires: ['对前方列目标造成166%的物理伤害，目标生命越低，本次攻击附加最终伤害加成越高，最多可提升40%'],
    evidence: '对前方列目标造成166%的物理伤害，目标生命越低，本次攻击附加最终伤害加成越高，最多可提升40%',
    config: {},
  },
  {
    skillId: '3202020111',
    kind: 'h2020201-unstoppable',
    requires: ['终结技附加最终伤害加成系数上限提升至60%'],
    evidence: '终结技附加最终伤害加成系数上限提升至60%',
    config: {},
  },
  {
    skillId: '3202020131',
    kind: 'h2020201-blade-of-ruin',
    requires: ['自身每击败1名敌人，最终伤害提升25%，持续到战斗结束'],
    evidence: '自身每击败1名敌人，最终伤害提升25%，持续到战斗结束',
    config: {},
  },
  {
    skillId: '3202020151',
    kind: 'h2020201-tiger-roar',
    requires: ['普攻/绝招后，获得1层{0}'],
    evidence: '普攻/绝招后，获得1层【虎威】：提升10%最终命中率、10%最终暴击率、10%暴击伤害和5%无视防御，最多可叠加2层，持续到战斗结束',
    config: {},
  },
  {
    skillId: '4202020161',
    kind: 'h2020201-awk1-retarget',
    requires: ['终结技目标改为敌方血量百分比最低单位所在列', '若所在列仅存在1名敌人，本次造成的最终伤害提升35%'],
    evidence: '终结技目标改为敌方血量百分比最低单位所在列；若所在列仅存在1名敌人，本次造成的最终伤害提升35%',
    config: {},
  },
  {
    skillId: '4202020162',
    kind: 'h2020201-awk2',
    requires: ['获得2层{0}时，额外回复100点能量和5%的最大生命值'],
    evidence: '获得2层【虎威】时，额外回复100点能量和5%的最大生命值',
    config: {},
  },
  {
    skillId: '4202020163',
    kind: 'h2020201-awk3',
    requires: ['获得2层{0}时，额外回复200点能量和10%的最大生命值'],
    evidence: '获得2层【虎威】时，额外回复200点能量和10%的最大生命值',
    config: {},
  },
  {
    skillId: '322020174',
    kind: 'h2020201-m4',
    requires: ['普攻/绝招后，自身下一次终结技伤害提升15%'],
    evidence: '普攻/绝招后，自身下一次终结技伤害提升15%',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h2020201-tiger-ult': ({ unit }) => {
    ensureTigerUltHooks(unit);
    return { tigerUlt: true };
  },

  'h2020201-unstoppable': () => ({ ultBonusCap: 0.60 }),

  'h2020201-blade-of-ruin': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
      if (!unit.alive || payload?.killer?.id !== unit.id) return false;
      if (!payload?.unit || payload.unit.team === unit.team) return false;
      const round = Number(state?.round ?? 1);
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: KILL_DMG_ID,
        statType: 'damage-bonus',
        magnitude: 0.25,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '3202020131',
      }, { maxStacks: 99, stacksToAdd: 1, round });
      return null;
    }, {});
    return { killDamageBonus: 0.25 };
  },

  'h2020201-tiger-roar': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      const round = Number(state?.round ?? 1);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const prevStacks = modifierStacksById(unit.buffs, TIGER_MIGHT_ID);
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: TIGER_MIGHT_ID,
        statModifiers: {
          'hit-rate': 0.10,
          'crit-rate': 0.10,
          'crit-damage': 0.10,
          'ignore-defense': 0.05,
        },
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '3202020151',
      }, { maxStacks: 2, stacksToAdd: 1, round });
      const newStacks = modifierStacksById(unit.buffs, TIGER_MIGHT_ID);

      if (prevStacks < 2 && newStacks >= 2) {
        if (hasSkill(unit, '4202020163')) {
          grantEnergy(unit, 200);
          healUnit(unit, unit, effectiveMaxHp(unit) * 0.10, state, { actionId });
        } else if (hasSkill(unit, '4202020162')) {
          grantEnergy(unit, 100);
          healUnit(unit, unit, effectiveMaxHp(unit) * 0.05, state, { actionId });
        }
      }
      return null;
    }, {});
    return { tigerMight: true };
  },

  'h2020201-awk1-retarget': ({ unit }) => {
    // Switch this unit's copy of 2202020112/2202020113 to lowest-hp-enemy-column.
    unit.skills = (unit.skills ?? []).map(skill => {
      const sid = String(skill?.id ?? '');
      if (sid !== '2202020112' && sid !== '2202020113') return skill;
      const cloned = structuredClone(skill);
      if (cloned.implementation) {
        cloned.implementation.targetType = 'lowest-hp-enemy-column';
        for (const def of cloned.implementation.effects ?? []) {
          if (def?.target) def.target.targetType = 'lowest-hp-enemy-column';
        }
      }
      return cloned;
    });
    ensureTigerUltHooks(unit);
    return { retarget: 'lowest-hp-enemy-column', soloBonus: 0.35 };
  },

  'h2020201-awk2': () => ({ tigerMightFullBonus: { energy: 100, healRatio: 0.05 } }),
  'h2020201-awk3': () => ({ tigerMightFullBonus: { energy: 200, healRatio: 0.10 } }),

  'h2020201-m4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      const round = Number(state?.round ?? 1);
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: M4_NEXT_ULT_ID,
        statType: 'damage-bonus',
        actionType: 'ultimate',
        magnitude: 0.15,
        durationType: 'trigger-count',
        remainingTriggers: 1,
        trigger: 'ultimate',
        unique: true,
        refresh: true,
        source: unit.id,
        sourceSkill: '322020174',
      }, { maxStacks: 1, stacksToAdd: 1, round });
      return null;
    }, {});
    return { m4NextUlt: 0.15 };
  },
};
