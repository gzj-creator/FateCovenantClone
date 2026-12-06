/**
 * Hero 4040201 — 命运三姝 (Three Fates, Quality 60 UR)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (133 【真实命运】, 134 【控制抵抗】).
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  activeDomains,
  addLayer,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  effectiveAttack,
  effectiveMaxHp,
  grantEnergy,
  grantShield,
  hasSkill,
  isBackLoc,
  isFrontLoc,
  layerValue,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  openDomain,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 4040201;
export const HERO_NAME = '命运三姝';

const TRUE_FATE_LAYER = 'h4040201-true-fate';
const FATE_DOMAIN_NAME = 'h4040201-命运领域';
const ULT_TEMP_BONUS_ID = 'h4040201-ult-crit-hit';
const ULT_TRUE_IGNORE_ID = 'h4040201-ult-true-ignore';
const ULT_TRUE_M1_ID = 'h4040201-ult-true-m1-boost';
const CTRL_RESIST_ID = 'h4040201-control-resist';
const A2_IGNORE_DEF_ID = 'h4040201-a2-ignore-def';
const A2_DR_ID = 'h4040201-a2-dr';
const M4_CRIT_ID = 'h4040201-m4-fate-crit';

function trueDamageMult(unit) {
  return hasSkill(unit, '344020171') ? 1.30 : 1.0;
}

function syncTrueFateCrit(unit, state) {
  if (!hasSkill(unit, '344020174')) return;
  const stacks = Math.min(10, layerValue(unit, TRUE_FATE_LAYER));
  if (stacks <= 0) return;
  unit.buffs ??= [];
  upsertModifier(unit.buffs, {
    id: M4_CRIT_ID,
    statType: 'crit-rate',
    magnitude: 0.05 * stacks,
    durationType: 'permanent',
    source: unit.id,
    sourceSkill: '344020174',
  }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
}

function grantTrueFate(unit, count, state) {
  if (!unit?.alive || !(count > 0)) return 0;
  const p = proprietaryOf(unit);
  const perLayer = [{ statType: 'damage-bonus', magnitude: 0.10 }];
  for (let i = 0; i < count; i++) {
    addLayer(unit, TRUE_FATE_LAYER, 1, { max: 10, perLayer });
    p.h4040201FateTotalGained = (p.h4040201FateTotalGained || 0) + 1;
    // 每叠加2层，下次终结技将转化为真实伤害
    if (p.h4040201FateTotalGained % 2 === 0) {
      p.h4040201TrueUltReady = true;
    }
    // 4404020163: 每叠加3层【真实命运】，获得【控制抵抗】（免疫1次控制效果，不可叠加，持续2回合）
    if (hasSkill(unit, '4404020163') && p.h4040201FateTotalGained % 3 === 0) {
      p.controlImmunityCharges = Math.max(1, Number(p.controlImmunityCharges || 0));
      p.h4040201CtrlResistExpireRound = Number(state?.round ?? 1) + 2;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: CTRL_RESIST_ID,
        type: 'control-resist',
        dispellable: true,
        durationType: 'timed',
        duration: 2,
        remainingRounds: 2,
        source: unit.id,
        sourceSkill: '4404020163',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
    }
  }
  syncTrueFateCrit(unit, state);
  return layerValue(unit, TRUE_FATE_LAYER);
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2404020113',
    name: '猜拳·石·剪',
    type: 'Ultimate',
    description: '对敌方前排造成127%物理伤害，附加30%最终暴击率和30%最终命中率；并对自己施加1层{0}，持续到战斗结束',
    ability: { tid: 2404020113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2404020113, type_des: 3, show_name: 602500714, skill_icon: 'Icon_Skill_jianqiniqong_n1.png', text: 601501079, detail_text: 0, feature: [133] },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 1000,
    effects: [{
      target: { targetType: 'priority-enemy-row' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 1.27, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '2404020123',
    name: '命运无章',
    type: 'Ultimate',
    description: '消耗3点天极值，对敌方全体造成130%物理伤害，并对自己施加1层【真实命运】；同时释放【命运领域】笼罩全场，持续2回合\n\n【真实命运】：最终伤害提升10%，最多叠加10层。每叠加2层，下次终结技将转化为真实伤害\n【命运领域】：敌方前排受到任意普攻/绝招/终结技时，有50%概率额外受到命运三姝10%最大生命值的真实伤害，受到命运三姝攻击时概率为100%。敌方后排受到任意普攻/绝招/终结技时，有50%概率额外受到命运三姝攻击力30%的真实伤害，受到命运三姝攻击时概率为100%',
    ability: { tid: 2404020123, type: 2, dmg_type: 3, effect_type: 1, run_type: 5 },
    abilityDes: { tid: 2404020123, type_des: 3, show_name: 602501240, skill_icon: 'Icon_Skill_xise_n1.png', text: 601501107, detail_text: 0, feature: [133] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 0,
    effects: [{
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 1.3, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '4404020161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【生命赞歌】我方冒险者死亡时，命运三姝立即释放1次终结技，且本次终结技不消耗能量，每回合最多触发2次。回合结束时，若本回合没有我方冒险者死亡，则恢复自身1000点能量值',
    ability: { tid: 4404020161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4404020161, type_des: 4, show_name: 602501171, skill_icon: 'Icon_Skill_juexing.png', text: 601503186, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4404020162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【进行曲】命运三姝的所有攻击额外提升35%无视防御；每当我方受到10%总血量的伤害，命运三姝立即恢复1000点能量值并提升20%的最终伤害减免（最多提升60%），每回合最多触发2次',
    ability: { tid: 4404020162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4404020162, type_des: 4, show_name: 602501172, skill_icon: 'Icon_Skill_juexing.png', text: 601503187, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4404020163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '命运三姝每叠加3层{0}，获得{1}\n【命运守护】战斗开始时，获得自身最大生命值60%的护盾且该护盾持续期间免疫能量削减',
    ability: { tid: 4404020163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4404020163, type_des: 4, show_name: 602501173, skill_icon: 'Icon_Skill_juexing.png', text: 601503188, detail_text: 0, feature: [133, 134] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '344020171',
    name: '命运滚石',
    type: 'Mastery',
    description: '命运三姝的终结技强化为【命运审判】，造成的所有伤害都变为真实伤害，无需叠加2层{0}；\n命运三姝造成的所有真实伤害提升至原伤害的130%；\n进入战斗后，最终伤害加成提升5%',
    ability: { tid: 344020171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 344020171, type_des: 9, show_name: 6503586, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400326, detail_text: 0, feature: [133] },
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
    id: '344020172',
    name: '幸运利剪',
    type: 'Mastery',
    description: '每回合首次释放终结技后降低敌方随机一人1点天极值；\n受到终结技攻击后，立刻释放一次终结技，每回合最多触发1次；\n进入战斗后，攻击力增幅提升5%',
    ability: { tid: 344020172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 344020172, type_des: 9, show_name: 6503587, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400327, detail_text: 0 },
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
    id: '344020173',
    name: '三人成虎',
    type: 'Mastery',
    description: '终结技额外附加2%自身生命上限*{0}层数的真实伤害，最多20%；敌方冒险者死亡时，命运三姝将立即释放一次无消耗的终结技，每回合最多触发1次；\n进入战斗后，暴击率提升5%和暴击伤害加成提升10%',
    ability: { tid: 344020173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 344020173, type_des: 9, show_name: 6503588, skill_icon: 'mastery_skill_gold_01.png', text: 604400328, detail_text: 0, feature: [133] },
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
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.05, isPercentage: true },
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
          effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '344020174',
    name: '进化魔方',
    type: 'Mastery',
    description: '每回合普攻/绝招行动后额外获得1点天极值；\n每层{0}额外提高命运三姝5%最终暴击率，最多50%；\n普攻/绝招后，自身下一次终结技伤害提升15%',
    ability: { tid: 344020174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 344020174, type_des: 9, show_name: 6503589, skill_icon: 'mastery_skill_gold_02.png', text: 604400329, detail_text: 0, feature: [133] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.15, isPercentage: true },
      duration: { durationType: 'timed', rounds: 1 },
      chance: 1,
    }],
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
          effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.15, isPercentage: true },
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
          effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.15, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '344020175',
    name: '一锤定音',
    type: 'Mastery',
    description: '命运三姝死亡时立刻复活，并恢复100%生命值和1000能量；且复活后命运三姝所有伤害加成和所有伤害减免提高20%；\n释放终结技时，额外附加10%暴击率和15%暴击伤害',
    ability: { tid: 344020175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 344020175, type_des: 9, show_name: 6503590, skill_icon: 'mastery_skill_gold_03.png', text: 604400330, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true },
        duration: { durationType: 'timed', rounds: 2 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.15, isPercentage: true },
        duration: { durationType: 'timed', rounds: 2 },
        chance: 1,
      },
    ],
    triggers: [
      {
        triggerType: 'on-ultimate-use',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'timed', rounds: 2 },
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
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.15, isPercentage: true },
          duration: { durationType: 'timed', rounds: 2 },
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
    skillId: '2404020113',
    kind: 'h4040201-ultimate',
    requires: ['对敌方前排造成127%物理伤害，附加30%最终暴击率和30%最终命中率'],
    evidence: '对敌方前排造成127%物理伤害，附加30%最终暴击率和30%最终命中率；并对自己施加1层【真实命运】',
    config: {},
  },
  {
    skillId: '2404020123',
    kind: 'h4040201-tianji',
    requires: ['同时释放【命运领域】笼罩全场，持续2回合'],
    evidence: '对敌方全体造成130%物理伤害，施加1层【真实命运】；释放【命运领域】2回合（前排10%最大生命真伤，后排30%攻击真伤，50%/100%概率）',
    config: {},
  },
  {
    skillId: '4404020161',
    kind: 'h4040201-awakening-1',
    requires: ['【生命赞歌】我方冒险者死亡时，命运三姝立即释放1次终结技'],
    evidence: '我方冒险者死亡时立即无消耗释放1次终结技（每回合最多2次）；回合结束若无我方死亡恢复1000能量',
    config: {},
  },
  {
    skillId: '4404020162',
    kind: 'h4040201-awakening-2',
    requires: ['【进行曲】命运三姝的所有攻击额外提升35%无视防御'],
    evidence: '所有攻击额外+35%无视防御；每当我方受到10%总血量伤害回复1000能量并+20%最终伤减（最多60%，每回合最多2次）',
    config: {},
  },
  {
    skillId: '4404020163',
    kind: 'h4040201-awakening-3',
    requires: ['【命运守护】战斗开始时，获得自身最大生命值60%的护盾且该护盾持续期间免疫能量削减'],
    evidence: '每叠加3层【真实命运】获得【控制抵抗】；战斗开始获得60%最大生命护盾且持续期间免疫能量削减',
    config: {},
  },
  {
    skillId: '344020171',
    kind: 'h4040201-mastery-1',
    requires: ['终结技强化为【命运审判】', '所有真实伤害提升至原伤害的130%'],
    evidence: '终结技强化为【命运审判】，所有伤害变为真实伤害；所有真实伤害提升至130%',
    config: {},
  },
  {
    skillId: '344020172',
    kind: 'extra-action',
    requires: ['受到终结技攻击后，立刻释放一次终结技', '每回合最多触发1次'],
    evidence: '受到终结技攻击后，立刻释放一次终结技，每回合最多触发1次',
    config: { trigger: 'hit-by-ultimate', action: 'ultimate', maxPerRound: 1 },
  },
  {
    skillId: '344020173',
    kind: 'h4040201-mastery-3',
    requires: ['敌方冒险者死亡时，命运三姝将立即释放一次无消耗的终结技，每回合最多触发1次'],
    evidence: '终结技额外附加2%自身生命上限*【真实命运】层数真实伤害（最多20%）；敌方死亡立即无消耗释放1次终结技（每回合1次）',
    config: {},
  },
  {
    skillId: '344020174',
    kind: 'h4040201-mastery-4',
    requires: ['额外提高命运三姝5%最终暴击率，最多50%'],
    evidence: '每层【真实命运】额外提高5%最终暴击率，最多50%',
    config: {},
  },
  {
    skillId: '344020175',
    kind: 'revive-full',
    requires: [
      '命运三姝死亡时立刻复活',
      '恢复100%生命值和1000能量',
      '复活后命运三姝所有伤害加成和所有伤害减免提高20%',
    ],
    evidence: '命运三姝死亡时立刻复活，并恢复100%生命值和1000能量；且复活后命运三姝所有伤害加成和所有伤害减免提高20%',
    config: {
      hpRatio: 1,
      energy: 1000,
      stats: [
        { statType: 'damage-bonus', magnitude: 0.2 },
        { statType: 'damage-reduction', magnitude: 0.2 },
      ],
    },
  },
];

export const HANDLERS = {
  'h4040201-ultimate': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const round = state?.round ?? null;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: ULT_TEMP_BONUS_ID,
        statModifiers: { 'crit-rate': 0.30, 'hit-rate': 0.30 },
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '2404020113',
      }, { maxStacks: 1, stacksToAdd: 1, round });

      const p = proprietaryOf(unit);
      const isTrueUlt = hasSkill(unit, '344020171') || Boolean(p.h4040201TrueUltReady);
      if (isTrueUlt) {
        p.h4040201ActiveTrueUlt = true;
        upsertModifier(unit.buffs, {
          id: ULT_TRUE_IGNORE_ID,
          statType: 'ignore-defense',
          magnitude: 1.0,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '2404020113',
        }, { maxStacks: 1, stacksToAdd: 1, round });
        if (hasSkill(unit, '344020171')) {
          upsertModifier(unit.buffs, {
            id: ULT_TRUE_M1_ID,
            statType: 'damage-bonus',
            magnitude: 0.30,
            durationType: 'timed',
            duration: 1,
            remainingRounds: 1,
            source: unit.id,
            sourceSkill: '344020171',
          }, { maxStacks: 1, stacksToAdd: 1, round });
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, ULT_TEMP_BONUS_ID, unit.id);
      removeModifierById(unit.buffs, ULT_TRUE_IGNORE_ID, unit.id);
      removeModifierById(unit.buffs, ULT_TRUE_M1_ID, unit.id);

      const p = proprietaryOf(unit);
      if (p.h4040201ActiveTrueUlt) {
        p.h4040201ActiveTrueUlt = false;
        if (!hasSkill(unit, '344020171')) {
          p.h4040201TrueUltReady = false;
        }
      }

      // 344020173: 终结技额外附加2%自身生命上限*【真实命运】层数的真实伤害，最多20%
      if (hasSkill(unit, '344020173')) {
        const stacks = Math.min(10, layerValue(unit, TRUE_FATE_LAYER));
        if (stacks > 0) {
          const ratio = Math.min(0.20, 0.02 * stacks);
          const raw = effectiveMaxHp(unit) * ratio * trueDamageMult(unit);
          const targetIds = new Set(state?.actionContext?.targetIds ?? []);
          const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
          for (const enemy of livingEnemies(state, unit.team)) {
            if (targetIds.size && !targetIds.has(enemy.id)) continue;
            dealBonusDamage(unit, enemy, raw, state, {
              actionId,
              isTrueDamage: true,
              isStatusTick: true,
              prompt: PROMPT.HARM_REAL,
            });
          }
        }
      }

      grantTrueFate(unit, 1, state);
      return null;
    }, {});

    return { ultimate: '猜拳·石·剪' };
  },

  'h4040201-tianji': ({ unit }) => {
    const domainActive = state => activeDomains(state, FATE_DOMAIN_NAME)
      .some(d => d.ownerId === unit.id);

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || Number(payload?.skill?.id) !== 2404020123) return false;
      grantTrueFate(unit, 1, state);
      const existing = activeDomains(state, FATE_DOMAIN_NAME).find(d => d.ownerId === unit.id);
      if (existing) existing.roundsRemaining = Math.max(existing.roundsRemaining, 2);
      else openDomain(state, { name: FATE_DOMAIN_NAME, ownerId: unit.id, team: unit.team, rounds: 2 });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (!domainActive(state)) return false;
      const target = payload?.target;
      const harm = payload?.harm;
      if (!target?.alive || target.team === unit.team) return false;
      if (!harm || harm.dodged || harm.isStatusTick || harm.isConduction) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;

      const guaranteed = payload?.actor?.id === unit.id;
      if (!guaranteed && (state?.random ? state.random() : 0.5) >= 0.50) return false;

      const mult = trueDamageMult(unit);
      const raw = isFrontLoc(target.loc)
        ? effectiveMaxHp(unit) * 0.10 * mult
        : (isBackLoc(target.loc) ? effectiveAttack(unit) * 0.30 * mult : effectiveMaxHp(unit) * 0.10 * mult);

      dealBonusDamage(unit, target, raw, state, {
        actionId: payload?.actionId ?? state?.currentActionId ?? 0,
        isTrueDamage: true,
        isStatusTick: true,
        prompt: PROMPT.HARM_REAL,
      });
      return null;
    }, {});

    return { tianji: '命运无章', domain: '命运领域' };
  },

  'h4040201-awakening-1': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
      const dead = payload?.unit;
      if (!dead || dead.team !== unit.team || dead.id === unit.id) return false;
      const round = Number(state?.round ?? 1);
      proprietaryOf(unit).h4040201AllyDiedRound = round;
      if (!unit.alive) return false;
      const key = counterKey('h4040201-a1-ult', round, unit.id);
      if (readCounter(unit, key) >= 2) return false;
      bumpCounter(unit, key, 1);
      return { kind: 'extra-action', actorId: unit.id, action: 'ultimate', reason: 'h4040201-life-hymn' };
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      if (!unit.alive) return false;
      const round = Number(state?.round ?? 1);
      if (proprietaryOf(unit).h4040201AllyDiedRound === round) return false;
      grantEnergy(unit, 1000);
      return null;
    }, {});

    return { awakening: 1 };
  },

  'h4040201-awakening-2': ({ unit, state }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: A2_IGNORE_DEF_ID,
      statType: 'ignore-defense',
      magnitude: 0.35,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '4404020162',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    const p = proprietaryOf(unit);
    p.h4040201TeamMaxHp = livingTeam(state, unit.team).reduce((sum, ally) => sum + effectiveMaxHp(ally), 0);
    p.h4040201TeamDmgAccum = 0;

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      const target = payload?.target;
      const harm = payload?.harm;
      if (!unit.alive || !target || target.team !== unit.team) return false;
      const dmg = Math.max(0, Number(harm?.hpDamage ?? harm?.value ?? 0));
      if (!(dmg > 0)) return false;

      const totalHp = p.h4040201TeamMaxHp || livingTeam(hookState, unit.team).reduce((s, a) => s + effectiveMaxHp(a), 0) || unit.maxHp;
      const threshold = Math.max(1, totalHp * 0.10);
      p.h4040201TeamDmgAccum = (p.h4040201TeamDmgAccum || 0) + dmg;

      const round = Number(hookState?.round ?? 1);
      const key = counterKey('h4040201-a2-march', round, unit.id);
      let triggered = false;
      while (p.h4040201TeamDmgAccum >= threshold && readCounter(unit, key) < 2) {
        p.h4040201TeamDmgAccum -= threshold;
        bumpCounter(unit, key, 1);
        grantEnergy(unit, 1000);
        unit.buffs ??= [];
        upsertModifier(unit.buffs, {
          id: A2_DR_ID,
          statType: 'damage-reduction',
          magnitude: 0.20,
          durationType: 'permanent',
          source: unit.id,
          sourceSkill: '4404020162',
        }, { maxStacks: 3, stacksToAdd: 1, round });
        triggered = true;
      }
      return triggered ? null : false;
    }, {});

    return { awakening: 2 };
  },

  'h4040201-awakening-3': ({ unit, state }) => {
    const shieldAmt = effectiveMaxHp(unit) * 0.60;
    grantShield(unit, shieldAmt, state, { actionId: 0 });
    const p = proprietaryOf(unit);
    p.immuneEnergyLoss = true;
    p.h4040201GuardActive = true;

    const syncShieldImmunity = () => {
      if (p.h4040201GuardActive && !(unit.shield > 0)) {
        p.h4040201GuardActive = false;
        p.immuneEnergyLoss = false;
      }
    };

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      if (payload?.target?.id !== unit.id) return false;
      syncShieldImmunity();
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      syncShieldImmunity();
      const round = Number(hookState?.round ?? 1);
      if (p.h4040201CtrlResistExpireRound && round >= p.h4040201CtrlResistExpireRound) {
        p.h4040201CtrlResistExpireRound = 0;
        p.controlImmunityCharges = 0;
      }
      return null;
    }, {});

    return { awakening: 3 };
  },

  'h4040201-mastery-1': () => ({ mastery: 1 }),

  'h4040201-mastery-3': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
      const dead = payload?.unit;
      if (!unit.alive || !dead || dead.team === unit.team) return false;
      const round = Number(state?.round ?? 1);
      const key = counterKey('h4040201-m3-ult', round, unit.id);
      if (readCounter(unit, key) >= 1) return false;
      bumpCounter(unit, key, 1);
      return { kind: 'extra-action', actorId: unit.id, action: 'ultimate', reason: 'h4040201-mastery-3-ult' };
    }, {});
    return { mastery: 3 };
  },

  'h4040201-mastery-4': ({ unit, state }) => {
    syncTrueFateCrit(unit, state);
    return { mastery: 4 };
  },
};
