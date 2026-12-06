/**
 * Hero 2020301 — 极地投手 (Quality 40 SR, Camp 2 古域, Profession 2 冲锋)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (7 【极寒】).
 * Note: Legacy metadata-fallback entry 6910001024 is intentionally untouched/omitted.
 */

import {
  PROPRIETARY_HOOKS,
  addLayer,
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

export const HERO_ID = 2020301;
export const HERO_NAME = '极地投手';

const JIHAN_ID = 'h2020301-jihan';
const ZERO_STRIKE_ID = 'h2020301-zero-strike';
const M4_ATTACK_ID = 'h2020301-m4-attack';
const KUANGYE_ID = 'h2020301-kuangye';

function syncJihan(unit, state) {
  if (!unit) return;
  unit.buffs ??= [];
  const hasA1 = hasSkill(unit, '4202030161');
  const existing = unit.buffs.find(entry => entry.id === JIHAN_ID && entry.source === unit.id);
  if (existing) {
    existing.statModifiers = {
      'damage-bonus': 0.10,
      'crit-rate': 0.05,
      ...(hasA1 ? { 'energy-bonus': 0.06 } : {}),
    };
  }
  const stacks = modifierStacksById(unit.buffs, JIHAN_ID);
  if (stacks >= 4 && hasSkill(unit, '3202030151')) {
    upsertModifier(unit.buffs, {
      id: ZERO_STRIKE_ID,
      statModifiers: {
        'ignore-defense': 0.25,
        'crit-damage': 0.15,
      },
      durationType: 'permanent',
      dispellable: false,
      source: unit.id,
      sourceSkill: '3202030151',
    }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 0) });
  }
}

function addJihan(unit, stacks, state, sourceSkill) {
  if (!unit?.alive || !(stacks > 0)) return 0;
  unit.buffs ??= [];
  const hasA1 = hasSkill(unit, '4202030161');
  upsertModifier(unit.buffs, {
    id: JIHAN_ID,
    type: JIHAN_ID,
    statModifiers: {
      'damage-bonus': 0.10,
      'crit-rate': 0.05,
      ...(hasA1 ? { 'energy-bonus': 0.06 } : {}),
    },
    durationType: 'permanent',
    dispellable: false,
    source: unit.id,
    sourceSkill,
  }, { maxStacks: 4, stacksToAdd: stacks, round: Number(state?.round ?? 0) });
  syncJihan(unit, state);
  return modifierStacksById(unit.buffs, JIHAN_ID);
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2202030112',
    name: '大大大雪球',
    type: 'Ultimate',
    description: '对前方列目标造成150%的物理伤害，并获得1层{0}',
    ability: { tid: 2202030112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2202030112, type_des: 3, show_name: 602500671, skill_icon: 'Icon_Skill_BoQi_n1.png', text: 601501034, detail_text: 0, feature: [7] },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit-enemies',
      target: { targetType: 'enemy-column' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 1.5, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '2202030113',
    name: '大大大雪球',
    type: 'Ultimate',
    description: '对前方列目标造成166%的物理伤害，并获得1层{0}',
    ability: { tid: 2202030113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2202030113, type_des: 3, show_name: 602500672, skill_icon: 'Icon_Skill_BoQi_n1.png', text: 601501035, detail_text: 0, feature: [7] },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit-enemies',
      target: { targetType: 'enemy-column' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 1.66, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3202030111',
    name: '极寒雪球',
    type: 'Passive',
    description: '释放终结技后，额外获得1层{0}',
    ability: { tid: 3202030111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3202030111, type_des: 2, show_name: 602500839, skill_icon: 'Icon_Skill_BoQi_b1.png', text: 601502100, detail_text: 0, feature: [7] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3202030131',
    name: '气温骤降',
    type: 'Passive',
    description: '进入战斗时立即获取2层{0}',
    ability: { tid: 3202030131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3202030131, type_des: 2, show_name: 602500841, skill_icon: 'Icon_Skill_BoQi_b3.png', text: 601502102, detail_text: 0, feature: [7] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3202030151',
    name: '零度强袭',
    type: 'Passive',
    description: '叠加4层{0}后，所有攻击无视目标25%防御并附加15%的暴击伤害',
    ability: { tid: 3202030151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3202030151, type_des: 2, show_name: 602500843, skill_icon: 'Icon_Skill_BoQi_b5.png', text: 601502104, detail_text: 0, feature: [7] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4202030161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每层{0}提升6%的回能速度',
    ability: { tid: 4202030161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4202030161, type_des: 4, show_name: 602501072, skill_icon: 'Icon_Skill_juexing.png', text: 601503063, detail_text: 0, feature: [7] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4202030162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '最大生命值低于35%时，每层{0}会为自身回复最大生命值的6%和90点能量值，仅触发1次',
    ability: { tid: 4202030162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4202030162, type_des: 4, show_name: 602501073, skill_icon: 'Icon_Skill_juexing.png', text: 601503064, detail_text: 0, feature: [7] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4202030163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '最大生命值低于50%时，每层{0}会为自身回复最大生命值的12%和210点能量值，仅触发1次',
    ability: { tid: 4202030163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4202030163, type_des: 4, show_name: 602501074, skill_icon: 'Icon_Skill_juexing.png', text: 601503065, detail_text: 0, feature: [7] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '322030171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 322030171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322030171, type_des: 9, show_name: 6503206, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400106, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '322030172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 322030172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322030172, type_des: 9, show_name: 6503207, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400107, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '322030173',
    name: '弱点洞悉',
    type: 'Mastery',
    description: '进入战斗后，无视防御提升5%和命中率提升10%',
    ability: { tid: 322030173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322030173, type_des: 9, show_name: 6503208, skill_icon: 'mastery_skill_blue_01.png', text: 604400108, detail_text: 0, feature: [] },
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
    id: '322030174',
    name: '会心一击',
    type: 'Mastery',
    description: '普攻/绝招时，额外附加5%的无视防御和5%的最终伤害',
    ability: { tid: 322030174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322030174, type_des: 9, show_name: 6503209, skill_icon: 'mastery_skill_blue_02.png', text: 604400109, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '322030175',
    name: '高光时刻',
    type: 'Mastery',
    description: '释放终结技时，30%概率额外获得1层【狂野】，持续到战斗结束',
    ability: { tid: 322030175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322030175, type_des: 9, show_name: 6503210, skill_icon: 'mastery_skill_blue_03.png', text: 604400110, detail_text: 0, feature: [] },
    effectType: 'status',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'status', statusType: 'strengthened', duration: 0, maxStacks: 0, dispellable: true, sourceSkill: '322030175' }, duration: { durationType: 'permanent', rounds: 0 }, chance: 0.3 }],
    notes: '【狂野】 has no AbilityBuffDes row in FightTable; tracked as named layer + strengthened marker without inventing stat numbers.',
  }),
];

export const RULES = [
  ...['2202030112', '2202030113'].map(skillId => ({
    skillId,
    kind: 'h2020301-ultimate',
    requires: ['对前方列目标造成', '并获得1层{0}'],
    evidence: '对前方列目标造成150%/166%物理伤害，并获得1层【极寒】（+10%最终伤害、+5%暴击率，最高4层，持续至战斗结束）',
    config: {},
  })),
  {
    skillId: '3202030111',
    kind: 'h2020301-slot2',
    requires: ['释放终结技后，额外获得1层{0}'],
    evidence: '释放终结技后，额外获得1层【极寒】',
    config: {},
  },
  {
    skillId: '3202030131',
    kind: 'h2020301-slot4',
    requires: ['进入战斗时立即获取2层{0}'],
    evidence: '进入战斗时立即获取2层【极寒】',
    config: {},
  },
  {
    skillId: '3202030151',
    kind: 'h2020301-slot6',
    requires: ['叠加4层{0}后，所有攻击无视目标25%防御并附加15%的暴击伤害'],
    evidence: '叠加4层【极寒】后，所有攻击无视目标25%防御并附加15%的暴击伤害',
    config: {},
  },
  {
    skillId: '4202030161',
    kind: 'h2020301-awakening1',
    requires: ['每层{0}提升6%的回能速度'],
    evidence: '每层【极寒】提升6%的回能速度',
    config: {},
  },
  {
    skillId: '4202030162',
    kind: 'h2020301-awakening-lowhp',
    requires: ['最大生命值低于35%时，每层{0}会为自身回复最大生命值的6%和90点能量值，仅触发1次'],
    evidence: '最大生命值低于35%时，每层【极寒】回复6%最大生命值和90点能量值，仅触发1次',
    config: { tier: 2 },
  },
  {
    skillId: '4202030163',
    kind: 'h2020301-awakening-lowhp',
    requires: ['最大生命值低于50%时，每层{0}会为自身回复最大生命值的12%和210点能量值，仅触发1次'],
    evidence: '最大生命值低于50%时，每层【极寒】回复12%最大生命值和210点能量值，仅触发1次',
    config: { tier: 3 },
  },
  {
    skillId: '322030174',
    kind: 'h2020301-m4',
    requires: ['普攻/绝招时，额外附加5%的无视防御和5%的最终伤害'],
    evidence: '普攻/绝招时，额外附加5%无视防御和5%最终伤害',
    config: { replaceTriggers: true },
  },
  {
    skillId: '322030175',
    kind: 'h2020301-m5',
    requires: ['释放终结技时，30%概率额外获得1层【狂野】，持续到战斗结束'],
    evidence: '释放终结技时，30%概率额外获得1层【狂野】，持续到战斗结束',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h2020301-ultimate': ({ unit, skill }) => {
    const p = proprietaryOf(unit);
    if (p.h2020301UltRegistered) return { registered: true };
    p.h2020301UltRegistered = true;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !owner.alive) return false;
      addJihan(owner, 1, state, String(skill.id));
      return null;
    }, {});
    return { ultimateJihan: true };
  },

  'h2020301-slot2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !owner.alive) return false;
      addJihan(owner, 1, state, '3202030111');
      return null;
    }, {});
    return { extraJihanOnUlt: 1 };
  },

  'h2020301-slot4': ({ unit, state }) => {
    addJihan(unit, 2, state, '3202030131');
    return { openingJihan: 2 };
  },

  'h2020301-slot6': ({ unit, state }) => {
    syncJihan(unit, state);
    return { zeroStrikeAt4: true };
  },

  'h2020301-awakening1': ({ unit, state }) => {
    syncJihan(unit, state);
    return { jihanEnergyPerStack: 0.06 };
  },

  'h2020301-awakening-lowhp': ({ unit }) => {
    const p = proprietaryOf(unit);
    if (p.h2020301LowHpRegistered) return { registered: true };
    p.h2020301LowHpRegistered = true;
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== owner.id || !owner.alive) return false;
      const isA3 = hasSkill(owner, '4202030163');
      const threshold = isA3 ? 0.50 : 0.35;
      if (owner.hp / effectiveMaxHp(owner) >= threshold) return false;
      const stacks = modifierStacksById(owner.buffs, JIHAN_ID);
      if (!(stacks > 0)) return false;
      const healPerLayer = isA3 ? 0.12 : 0.06;
      const energyPerLayer = isA3 ? 210 : 90;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      healUnit(owner, owner, effectiveMaxHp(owner) * healPerLayer * stacks, state, { actionId });
      grantEnergy(owner, energyPerLayer * stacks);
      return null;
    }, { oncePerBattle: true });
    return { lowHpRecovery: true };
  },

  'h2020301-m4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'attack' || !owner.alive) return false;
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: M4_ATTACK_ID,
        statModifiers: {
          'ignore-defense': 0.05,
          'damage-bonus': 0.05,
        },
        durationType: 'permanent',
        source: owner.id,
        sourceSkill: '322030174',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== owner.id) return false;
      removeModifierById(owner.buffs, M4_ATTACK_ID, owner.id);
      return null;
    }, {});
    return { mastery4AttackBonus: true };
  },

  'h2020301-m5': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !owner.alive) return false;
      const rand = state?.random ? state.random() : 0.5;
      if (rand >= 0.30) return null;
      addLayer(owner, 'h2020301-狂野', 1);
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: KUANGYE_ID,
        type: 'strengthened',
        statusType: 'strengthened',
        durationType: 'permanent',
        dispellable: true,
        source: owner.id,
        sourceSkill: '322030175',
      }, { maxStacks: 99, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    return { mastery5KuangyeChance: 0.30 };
  },
};
