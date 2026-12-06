/**
 * Hero 4020501 — 蔷薇游侠 (Rose Ranger, Quality 40 SR Assassin)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (21 【破甲】, 60 【荆棘之光】).
 * Note: Legacy metadata-fallback entry 6910001055 is intentionally omitted.
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  applyControlOrDebuff,
  bumpCounter,
  columnOfLoc,
  counterKey,
  dealBonusDamage,
  effectiveAttack,
  hasSkill,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 4020501;
export const HERO_NAME = '蔷薇游侠';

const ARMOR_BREAK_ID = 'h4020501-armor-break';
const THORN_LIGHT_ID = 'h4020501-thorn-light';
const S111_LOWHP_CRIT_ID = 'h4020501-s111-lowhp-crit';
const A2_ARMORBREAK_CRIT_ID = 'h4020501-a2-armorbreak-crit';
const M4_ATTACK_BONUS_ID = 'h4020501-m4-attack-bonus';
const M5_ULT_CRIT_ID = 'h4020501-m5-ult-crit';
const M5_ULT_COUNT_KEY = 'h4020501-m5-ult-count';

function hasArmorBreak(unit) {
  return Boolean(unit?.debuffs?.some(entry =>
    entry.id === ARMOR_BREAK_ID || entry.type === 'armor-break' || entry.statusType === 'armor-break'));
}

function makeTwinRosesEffects(multiplier) {
  return [{
    targetGroup: 'hit-enemies',
    target: { targetType: 'enemy-column' },
    effect: { type: 'damage', damageType: 'physical', multiplier, canCrit: true },
    duration: { durationType: 'instant', rounds: 0 },
    chance: 1,
  }];
}

function ensureUltimateArmorBreak(unit) {
  const p = proprietaryOf(unit);
  if (p.h4020501UltArmorBreakRegistered) return;
  p.h4020501UltArmorBreakRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
    if (!owner.alive || payload?.actor?.id !== owner.id) return false;
    const skillId = Number(payload?.skill?.id);
    if (skillId !== 2402050112 && skillId !== 2402050113) return false;
    const targetIds = new Set(hookState?.actionContext?.targetIds ?? []);
    if (!targetIds.size) return false;
    const round = Number(hookState?.round ?? 1);
    const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;
    for (const target of livingEnemies(hookState, owner.team)) {
      if (!targetIds.has(target.id)) continue;
      applyControlOrDebuff(owner, target, {
        id: ARMOR_BREAK_ID,
        type: 'armor-break',
        statusType: 'armor-break',
        statType: 'damage-reduction',
        magnitude: -0.15,
        duration: 2,
        maxStacks: 1,
        stacks: 1,
        round,
        events: hookState?.events,
        actionId,
        abilityId: skillId,
      });
    }
    return null;
  }, {});
}

function ensureThornLightHook(unit) {
  const p = proprietaryOf(unit);
  if (p.h4020501ThornLightRegistered) return;
  p.h4020501ThornLightRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
    if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
    if (!hasSkill(owner, '3402050151')) return false;
    const col = columnOfLoc(owner.loc);
    const ignoreDef = hasSkill(owner, '4402050163')
      ? 0.20
      : hasSkill(owner, '4402050161')
        ? 0.10
        : 0;
    const statModifiers = {
      'damage-bonus': 0.10,
      'damage-reduction': 0.10,
      ...(ignoreDef > 0 ? { 'ignore-defense': ignoreDef } : {}),
    };
    const round = Number(hookState?.round ?? 1);
    for (const ally of livingTeam(hookState, owner.team)) {
      if (columnOfLoc(ally.loc) !== col) continue;
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: THORN_LIGHT_ID,
        type: 'thorn-light',
        statModifiers,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: owner.id,
        sourceSkill: '3402050151',
      }, { maxStacks: 1, stacksToAdd: 1, round });
    }
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2402050112',
    name: '双生蔷薇',
    type: 'Ultimate',
    description: '对前方列目标造成150%的物理伤害，并对目标施加{0}',
    ability: { tid: 2402050112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2402050112, type_des: 3, show_name: 602500723, skill_icon: 'Icon_Skill_AiLinNa_n1.png', text: 601501088, detail_text: 0, feature: [21] },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: makeTwinRosesEffects(1.50),
  }),
  makeCatalogSkill({
    id: '2402050113',
    name: '双生蔷薇',
    type: 'Ultimate',
    description: '对前方列目标造成166%的物理伤害，并对目标施加{0}',
    ability: { tid: 2402050113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2402050113, type_des: 3, show_name: 602500724, skill_icon: 'Icon_Skill_AiLinNa_n1.png', text: 601501089, detail_text: 0, feature: [21] },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: makeTwinRosesEffects(1.66),
  }),
  makeCatalogSkill({
    id: '3402050111',
    name: '子弹荆棘',
    type: 'Passive',
    description: '释放终结技时，若敌方生命低于70%，额外附加20%的最终暴击率',
    ability: { tid: 3402050111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3402050111, type_des: 2, show_name: 602500989, skill_icon: 'Icon_Skill_AiLinNa_b1.png', text: 601502255, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3402050131',
    name: '致命异香',
    type: 'Passive',
    description: '攻击{0}敌人时额外造成攻击力40%的真实伤害',
    ability: { tid: 3402050131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3402050131, type_des: 2, show_name: 602500991, skill_icon: 'Icon_Skill_AiLinNa_b3.png', text: 601502257, detail_text: 0, feature: [21] },
    effectType: 'damage',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '3402050151',
    name: '蔷薇武装',
    type: 'Passive',
    description: '释放终结技后，蔷薇游侠与同列队友获得{0}',
    ability: { tid: 3402050151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3402050151, type_des: 2, show_name: 602500993, skill_icon: 'Icon_Skill_AiLinNa_b5.png', text: 601502259, detail_text: 0, feature: [60] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4402050161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}额外获得10%的无视防御',
    ability: { tid: 4402050161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4402050161, type_des: 4, show_name: 602501156, skill_icon: 'Icon_Skill_juexing.png', text: 601503153, detail_text: 0, feature: [60] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4402050162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '攻击{0}敌人时提升20%最终爆伤和20%的最终暴击率',
    ability: { tid: 4402050162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4402050162, type_des: 4, show_name: 602501157, skill_icon: 'Icon_Skill_juexing.png', text: 601503154, detail_text: 0, feature: [21] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4402050163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}额外获得20%的无视防御',
    ability: { tid: 4402050163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4402050163, type_des: 4, show_name: 602501158, skill_icon: 'Icon_Skill_juexing.png', text: 601503155, detail_text: 0, feature: [60] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '342050171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 342050171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342050171, type_des: 9, show_name: 6503351, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400251, detail_text: 0, feature: [] },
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
    id: '342050172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 342050172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342050172, type_des: 9, show_name: 6503352, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400252, detail_text: 0, feature: [] },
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
    id: '342050173',
    name: '弱点洞悉',
    type: 'Mastery',
    description: '进入战斗后，无视防御提升5%和命中率提升10%',
    ability: { tid: 342050173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342050173, type_des: 9, show_name: 6503353, skill_icon: 'mastery_skill_pink_01.png', text: 604400253, detail_text: 0, feature: [] },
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
    id: '342050174',
    name: '会心一击',
    type: 'Mastery',
    description: '普攻/绝招时，额外附加5%的无视防御和5%的最终伤害',
    ability: { tid: 342050174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342050174, type_des: 9, show_name: 6503354, skill_icon: 'mastery_skill_pink_02.png', text: 604400254, detail_text: 0, feature: [] },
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
    id: '342050175',
    name: '蔷薇绞杀',
    type: 'Mastery',
    description: '前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    ability: { tid: 342050175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342050175, type_des: 9, show_name: 6503355, skill_icon: 'mastery_skill_pink_03.png', text: 604400255, detail_text: 0, feature: [] },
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
    skillId: '2402050112',
    kind: 'h4020501-ultimate-armorbreak',
    requires: ['对前方列目标造成150%的物理伤害，并对目标施加'],
    evidence: '双生蔷薇（阶2）：前方列150%物理伤害并施加【破甲】（受伤害提升15%，持续2回合）',
    config: {},
  },
  {
    skillId: '2402050113',
    kind: 'h4020501-ultimate-armorbreak',
    requires: ['对前方列目标造成166%的物理伤害，并对目标施加'],
    evidence: '双生蔷薇（阶3）：前方列166%物理伤害并施加【破甲】（受伤害提升15%，持续2回合）',
    config: {},
  },
  {
    skillId: '3402050111',
    kind: 'h4020501-passive-slot2',
    requires: ['释放终结技时，若敌方生命低于70%，额外附加20%的最终暴击率'],
    evidence: '子弹荆棘：释放终结技时，若敌方生命低于70%，额外附加20%的最终暴击率',
    config: {},
  },
  {
    skillId: '3402050131',
    kind: 'h4020501-passive-slot4',
    requires: ['敌人时额外造成攻击力40%的真实伤害'],
    evidence: '致命异香：攻击【破甲】敌人时额外造成攻击力40%的真实伤害',
    config: {},
  },
  {
    skillId: '3402050151',
    kind: 'h4020501-thorn-light',
    requires: ['释放终结技后，蔷薇游侠与同列队友获得'],
    evidence: '蔷薇武装：释放终结技后，蔷薇游侠与同列队友获得【荆棘之光】（+10%终伤/+10%减伤，1回合）',
    config: {},
  },
  {
    skillId: '4402050161',
    kind: 'h4020501-thorn-light',
    requires: ['额外获得10%的无视防御'],
    evidence: '非凡觉醒1：【荆棘之光】额外获得10%的无视防御',
    config: {},
  },
  {
    skillId: '4402050162',
    kind: 'h4020501-awakening-2',
    requires: ['敌人时提升20%最终爆伤和20%的最终暴击率'],
    evidence: '非凡觉醒2：攻击【破甲】敌人时提升20%最终爆伤和20%最终暴击率',
    config: {},
  },
  {
    skillId: '4402050163',
    kind: 'h4020501-thorn-light',
    requires: ['额外获得20%的无视防御'],
    evidence: '非凡觉醒3：【荆棘之光】额外获得20%的无视防御',
    config: {},
  },
  {
    skillId: '342050174',
    kind: 'h4020501-mastery-4',
    requires: ['普攻/绝招时，额外附加5%的无视防御和5%的最终伤害'],
    evidence: '会心一击：普攻/绝招时，额外附加5%的无视防御和5%的最终伤害',
    config: { replaceTriggers: true },
  },
  {
    skillId: '342050175',
    kind: 'h4020501-mastery-5',
    requires: ['前3次释放终结技，额外附加15%的暴击率和20%暴击伤害'],
    evidence: '蔷薇绞杀：前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h4020501-ultimate-armorbreak': ({ unit }) => {
    ensureUltimateArmorBreak(unit);
    return { armorBreak: true };
  },

  'h4020501-passive-slot2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const targets = typeof payload?.resolveTargets === 'function'
        ? payload.resolveTargets()
        : livingEnemies(hookState, owner.team);
      for (const target of targets) {
        if (!target?.alive || target.team === owner.team || !(target.maxHp > 0)) continue;
        if (target.hp / target.maxHp >= 0.70) continue;
        target.passiveModifiers ??= [];
        upsertModifier(target.passiveModifiers, {
          id: S111_LOWHP_CRIT_ID,
          statType: 'anti-crit',
          magnitude: -0.20,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: owner.id,
          sourceSkill: '3402050111',
        }, { maxStacks: 1, stacksToAdd: 1, round: Number(hookState?.round ?? 1) });
      }
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id !== owner.id) return false;
      for (const u of hookState?.allUnits ?? []) {
        removeModifierById(u.passiveModifiers, S111_LOWHP_CRIT_ID, owner.id);
      }
      return null;
    }, {});
    return { lowHpUltCrit: 0.20 };
  },

  'h4020501-passive-slot4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      const target = payload?.target;
      const harm = payload?.harm;
      if (!target?.alive || !harm || harm.dodged || harm.isStatusTick || harm.isConduction) return false;
      if (!hasArmorBreak(target)) return false;
      const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;
      const key = counterKey('h4020501-s131-true', actionId, target.id);
      if (readCounter(owner, key) > 0) return false;
      bumpCounter(owner, key, 1);
      dealBonusDamage(owner, target, effectiveAttack(owner) * 0.40, hookState, {
        actionId,
        isTrueDamage: true,
        prompt: PROMPT.HARM_REAL,
      });
      return null;
    }, {});
    return { armorBreakTrueDamage: 0.40 };
  },

  'h4020501-thorn-light': ({ unit }) => {
    ensureThornLightHook(unit);
    return { thornLight: true };
  },

  'h4020501-awakening-2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      const targets = typeof payload?.resolveTargets === 'function'
        ? payload.resolveTargets()
        : livingEnemies(hookState, owner.team);
      for (const target of targets) {
        if (!target?.alive || target.team === owner.team || !hasArmorBreak(target)) continue;
        target.passiveModifiers ??= [];
        upsertModifier(target.passiveModifiers, {
          id: A2_ARMORBREAK_CRIT_ID,
          statModifiers: {
            'anti-crit': -0.20,
            'crit-damage-reduction': -0.20,
          },
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: owner.id,
          sourceSkill: '4402050162',
        }, { maxStacks: 1, stacksToAdd: 1, round: Number(hookState?.round ?? 1) });
      }
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id !== owner.id) return false;
      for (const u of hookState?.allUnits ?? []) {
        removeModifierById(u.passiveModifiers, A2_ARMORBREAK_CRIT_ID, owner.id);
      }
      return null;
    }, {});
    return { armorBreakCritBonus: 0.20, armorBreakCritDmgBonus: 0.20 };
  },

  'h4020501-mastery-4': ({ unit }) => {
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
      sourceSkill: '342050174',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { mastery4AttackBonus: true };
  },

  'h4020501-mastery-5': ({ unit }) => {
    const p = proprietaryOf(unit);
    if (p.h4020501M5Registered) return { mastery5First3Ults: true };
    p.h4020501M5Registered = true;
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
        sourceSkill: '342050175',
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
