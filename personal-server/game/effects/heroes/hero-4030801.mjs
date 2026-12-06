/**
 * Hero 4030801 — 薇尔 (Vell, Quality 50 SSR)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (32 【圣堂光环】).
 *
 * REGRESSION GUARD: `2403080113` (公主驾到) preserves its exact verified
 * catalog effects & targetGroup structure for `hero-skill-selection.test.mjs`.
 */

import {
  PROPRIETARY_HOOKS,
  bumpCounter,
  effectiveMaxHp,
  grantEnergy,
  hasSkill,
  healUnit,
  livingTeam,
  makeCatalogSkill,
  proprietaryOf,
  registerHook,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 4030801;
export const HERO_NAME = '薇尔';

const ROYAL_PRIDE_ID = 'h4030801-royal-pride';
const SANCTUARY_AURA_ID = 'h4030801-sanctuary-aura';

function syncRoyalPride(unit, state) {
  if (!unit?.alive) return;
  let weight = 0;
  for (const ally of livingTeam(state, unit.team)) {
    // 圣堂阵营 (camp === 4) 提供的加成值提升100% (2% vs 1%)
    weight += Number(ally.camp) === 4 ? 2 : 1;
  }
  unit.buffs ??= [];
  upsertModifier(unit.buffs, {
    id: ROYAL_PRIDE_ID,
    statModifiers: {
      'heal-bonus': weight * 0.01,
      'damage-reduction': weight * 0.01,
    },
    durationType: 'permanent',
    source: unit.id,
    sourceSkill: '3403080131',
  }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 0 });
}

function ensureRoyalHeritageHooks(unit, state) {
  const prop = proprietaryOf(unit);
  if (prop.h4030801HeritageRegistered) return;
  prop.h4030801HeritageRegistered = true;

  // Feature 32 【圣堂光环】: 圣堂阵营冒险者受到最终伤害降低5%
  for (const ally of livingTeam(state, unit.team)) {
    if (Number(ally.camp) !== 4) continue;
    ally.buffs ??= [];
    upsertModifier(ally.buffs, {
      id: SANCTUARY_AURA_ID,
      statType: 'damage-reduction',
      magnitude: 0.05,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3403080151',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
  }

  // 我方其他冒险者每次释放终结技后，自身回复30/50/80点能量，圣堂阵营提升至60/100/160
  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
    if (!unit.alive) return false;
    const actor = payload?.actor;
    if (!actor || actor.team !== unit.team || actor.id === unit.id) return false;
    if (payload?.actionType !== 'ultimate') return false;
    const isSacred = Number(actor.camp) === 4;
    const gain = hasSkill(unit, '4403080163')
      ? (isSacred ? 160 : 80)
      : hasSkill(unit, '4403080162')
        ? (isSacred ? 100 : 50)
        : (isSacred ? 60 : 30);
    grantEnergy(unit, gain, { respectBonus: true });
    return null;
  }, {});
}

function ensureAwakeningHealHook(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h4030801AwHealRegistered) return;
  prop.h4030801AwHealRegistered = true;

  // 4403080161: 每释放2次终结技，薇尔回复自身8%的最大生命值; 4403080163: 提升至15%
  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    if (!unit.alive) return false;
    if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
    const count = bumpCounter(unit, 'h4030801:ult-count', 1);
    if (count % 2 !== 0) return null;
    const ratio = hasSkill(unit, '4403080163') ? 0.15 : 0.08;
    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    healUnit(unit, unit, effectiveMaxHp(unit) * ratio, state, { actionId });
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2403080113',
    name: '公主驾到',
    type: 'Ultimate',
    description: '为我方生命最低目标恢复120%攻击力的生命值（不超过自身最大生命值的90%）和80点能量值，若目标属于圣堂阵营，则回复量提升50%',
    ability: { tid: 2403080113, type: 2, dmg_type: 2, effect_type: 3, run_type: 3 },
    abilityDes: { tid: 2403080113, type_des: 3, show_name: 602501206, skill_icon: 'Icon_Skill_weier_n1.png', text: 601501105, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'lowest-hp-ally',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'princess-arrives-target',
        target: { targetType: 'lowest-hp-ally' },
        effect: {
          type: 'heal',
          healType: 'percent-attack',
          multiplier: 1.2,
          overheal: false,
          maxHealPercentActorMaxHp: 0.9,
          targetCampMultiplier: [{ camp: 4, multiplier: 1.5 }],
        },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
      {
        targetGroup: 'princess-arrives-target',
        target: { targetType: 'lowest-hp-ally' },
        effect: {
          type: 'energy',
          energyType: 'gain',
          magnitude: 80,
          targetCampMultiplier: [{ camp: 4, multiplier: 1.5 }],
        },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '3403080111',
    name: '王室恩泽',
    type: 'Passive',
    description: '终结技回复能量值提升至120',
    ability: { tid: 3403080111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403080111, type_des: 2, show_name: 602501199, skill_icon: 'Icon_Skill_weier_b1.png', text: 601502279, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'lowest-hp-ally',
  }),
  makeCatalogSkill({
    id: '3403080131',
    name: '王室骄傲',
    type: 'Passive',
    description: '我方每存活一名冒险者，薇尔提升1%的治疗加成和1%的伤害减免；圣堂阵营冒险者提供的加成值提升100%',
    ability: { tid: 3403080131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403080131, type_des: 2, show_name: 602501201, skill_icon: 'Icon_Skill_weier_b3.png', text: 601502281, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3403080151',
    name: '王室底蕴',
    type: 'Passive',
    description: '我方其他冒险者每次释放终结技后，自身回复30点能量，圣堂阵营冒险者提供的回复量提升至60；解锁{0}',
    ability: { tid: 3403080151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403080151, type_des: 2, show_name: 602501203, skill_icon: 'Icon_Skill_weier_b5.png', text: 601502283, detail_text: 0, feature: [32] },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4403080161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每释放2次终结技，薇尔回复自身8%的最大生命值',
    ability: { tid: 4403080161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403080161, type_des: 4, show_name: 602501196, skill_icon: 'Icon_Skill_juexing.png', text: 601503171, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4403080162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【王室底蕴】的能量值恢复提升至50点，圣堂阵营冒险者提供的能量值恢复提升至100点',
    ability: { tid: 4403080162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403080162, type_des: 4, show_name: 602501197, skill_icon: 'Icon_Skill_juexing.png', text: 601503172, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4403080163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【王室底蕴】的能量值恢复提升至80点，圣堂阵营冒险者提供的能量值恢复提升至160点；每释放2次终结技，回复生命系数提升至15%',
    ability: { tid: 4403080163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403080163, type_des: 4, show_name: 602501198, skill_icon: 'Icon_Skill_juexing.png', text: 601503173, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '343080171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 343080171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343080171, type_des: 9, show_name: 6503326, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400226, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '343080172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 343080172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343080172, type_des: 9, show_name: 6503327, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400227, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '343080173',
    name: '超群技艺',
    type: 'Mastery',
    description: '进入战斗后，异常状态命中和异常状态抗性提升10%',
    ability: { tid: 343080173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343080173, type_des: 9, show_name: 6503328, skill_icon: 'mastery_skill_gold_01.png', text: 604400228, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'status-hit', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'status-resist', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'status-hit', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'status-resist', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '343080174',
    name: '回春妙手',
    type: 'Mastery',
    description: '普攻/绝招后，额外恢复我方生命最低目标30%攻击的生命值',
    ability: { tid: 343080174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343080174, type_des: 9, show_name: 6503329, skill_icon: 'mastery_skill_gold_02.png', text: 604400229, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'lowest-hp-ally',
    effects: [{ target: { targetType: 'lowest-hp-ally' }, effect: { type: 'heal', healType: 'percent-attack', multiplier: 0.3, overheal: false }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }],
    triggers: [
      { triggerType: 'on-attack', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'lowest-hp-ally' }, effect: { type: 'heal', healType: 'percent-attack', multiplier: 0.3, overheal: false }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-skill-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'lowest-hp-ally' }, effect: { type: 'heal', healType: 'percent-attack', multiplier: 0.3, overheal: false }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '343080175',
    name: '勇气礼赞',
    type: 'Mastery',
    description: '释放终结技时，额外恢复目标5%最大生命',
    ability: { tid: 343080175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343080175, type_des: 9, show_name: 6503330, skill_icon: 'mastery_skill_gold_03.png', text: 604400230, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'lowest-hp-ally',
    effects: [{ target: { targetType: 'lowest-hp-ally' }, effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05, overheal: false }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-ultimate-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'lowest-hp-ally' }, effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05, overheal: false }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '6910001050',
    name: '',
    type: 'Passive',
    description: '',
    ability: { tid: 6910001050, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: null,
    status: 'MetadataOnly',
    category: 'metadata fallback',
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
];

export const RULES = [
  {
    skillId: '3403080111',
    kind: 'h4030801-royal-grace',
    requires: ['终结技回复能量值提升至120'],
    evidence: '终结技回复能量值提升至120（基础80→120，圣堂阵营120→180）',
    config: {},
  },
  {
    skillId: '3403080131',
    kind: 'h4030801-royal-pride',
    requires: ['我方每存活一名冒险者，薇尔提升1%的治疗加成和1%的伤害减免；圣堂阵营冒险者提供的加成值提升100%'],
    evidence: '我方每存活一名冒险者，薇尔提升1%的治疗加成和1%的伤害减免；圣堂阵营冒险者提供的加成值提升100%',
    config: {},
  },
  {
    skillId: '3403080151',
    kind: 'h4030801-royal-heritage',
    requires: ['我方其他冒险者每次释放终结技后，自身回复30点能量，圣堂阵营冒险者提供的回复量提升至60；解锁'],
    evidence: '我方其他冒险者每次释放终结技后，自身回复30点能量，圣堂阵营冒险者提供的回复量提升至60；解锁【圣堂光环】',
    config: {},
  },
  {
    skillId: '4403080161',
    kind: 'h4030801-awakening-heal',
    requires: ['每释放2次终结技，薇尔回复自身8%的最大生命值'],
    evidence: '每释放2次终结技，薇尔回复自身8%的最大生命值',
    config: {},
  },
  {
    skillId: '4403080162',
    kind: 'h4030801-royal-heritage',
    requires: ['【王室底蕴】的能量值恢复提升至50点，圣堂阵营冒险者提供的能量值恢复提升至100点'],
    evidence: '【王室底蕴】的能量值恢复提升至50点，圣堂阵营冒险者提供的能量值恢复提升至100点',
    config: {},
  },
  {
    skillId: '4403080163',
    kind: 'h4030801-awakening-3',
    requires: ['【王室底蕴】的能量值恢复提升至80点，圣堂阵营冒险者提供的能量值恢复提升至160点；每释放2次终结技，回复生命系数提升至15%'],
    evidence: '【王室底蕴】的能量值恢复提升至80点，圣堂阵营冒险者提供的能量值恢复提升至160点；每释放2次终结技，回复生命系数提升至15%',
    config: {},
  },
];

export const HANDLERS = {
  'h4030801-royal-grace': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || Number(payload?.skill?.id) !== 2403080113) return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      if (!targetIds.size) return false;
      // 2403080113 base grants 80 (120 for camp 4); add +40 (+60 for camp 4) to reach 120 (180 for camp 4)
      for (const ally of livingTeam(state, unit.team)) {
        if (!targetIds.has(ally.id)) continue;
        const extra = Number(ally.camp) === 4 ? 60 : 40;
        grantEnergy(ally, extra, { respectBonus: true });
      }
      return null;
    }, {});
    return { royalGrace: true };
  },

  'h4030801-royal-pride': ({ unit, state }) => {
    syncRoyalPride(unit, state);
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      syncRoyalPride(unit, hookState);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      if (payload?.unit?.team !== unit.team) return false;
      syncRoyalPride(unit, hookState);
      return null;
    }, {});
    return { royalPride: true };
  },

  'h4030801-royal-heritage': ({ unit, state }) => {
    ensureRoyalHeritageHooks(unit, state);
    return { royalHeritage: true };
  },

  'h4030801-awakening-heal': ({ unit }) => {
    ensureAwakeningHealHook(unit);
    return { awakeningHeal: true };
  },

  'h4030801-awakening-3': ({ unit, state }) => {
    ensureRoyalHeritageHooks(unit, state);
    ensureAwakeningHealHook(unit);
    return { awakening3: true };
  },
};
