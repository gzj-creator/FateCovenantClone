/**
 * Hero 4010301 — 咩咩医生 (Doctor Sheep, Quality 30 R, Camp 4, Support)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes.
 */

import {
  PROPRIETARY_HOOKS,
  byLoc,
  effectiveAttack,
  effectiveMaxHp,
  grantEnergy,
  hasSkill,
  healUnit,
  livingTeam,
  makeCatalogSkill,
  pickHighestAttack,
  proprietaryOf,
  registerHook,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 4010301;
export const HERO_NAME = '咩咩医生';

function ensureTeamInspireHook(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h4010301TeamInspireRegistered) return;
  prop.h4010301TeamInspireRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
    if (payload?.target?.id !== unit.id || !unit.alive) return false;
    const isTier3 = hasSkill(unit, '4401030163');
    const isTier2 = hasSkill(unit, '4401030162');
    const threshold = isTier3 ? 0.45 : (isTier2 ? 0.35 : 0.30);
    if (!(unit.hp < unit.maxHp * threshold)) return false;

    const energyGain = isTier3 ? 1000 : (isTier2 ? 800 : 600);
    const healRatio = isTier3 ? 0.20 : (isTier2 ? 0.15 : 0.10);
    grantEnergy(unit, energyGain);
    healUnit(unit, unit, effectiveMaxHp(unit) * healRatio, state, {
      actionId: payload?.actionId ?? state?.currentActionId ?? 0,
    });
    return null;
  }, { oncePerBattle: true });
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2401030111',
    name: '煦日之怜',
    type: 'Ultimate',
    description: '为我方全体恢复攻击力30%的生命值（不超过自身最大生命值的20%），并提升攻击最高的单位10%的最终伤害，持续2回合，最多叠加3次',
    ability: { tid: 2401030111, type: 2, dmg_type: 2, effect_type: 3, run_type: 3 },
    abilityDes: { tid: 2401030111, type_des: 3, show_name: 602500731, skill_icon: 'Icon_Skill_duoduoli_n1.png', text: 601501096, detail_text: 0 },
    effectType: 'heal',
    targetType: 'all-allies',
    energyCost: 1000,
    effects: [
      { target: { targetType: 'all-allies' }, effect: { type: 'heal', healType: 'percent-attack', multiplier: 0.3, maxHealPercentActorMaxHp: 0.2 } },
      { target: { targetType: 'highest-attack-ally' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, maxStacks: 3 },
    ],
  }),
  makeCatalogSkill({
    id: '2401030112',
    name: '煦日之怜',
    type: 'Ultimate',
    description: '为我方全体恢复攻击力33%的生命值（不超过施法者最大生命值的23%），并提升攻击最高的单位10%的最终伤害，持续2回合，最多叠加3次',
    ability: { tid: 2401030112, type: 2, dmg_type: 2, effect_type: 3, run_type: 3 },
    abilityDes: { tid: 2401030112, type_des: 3, show_name: 602500732, skill_icon: 'Icon_Skill_duoduoli_n1.png', text: 601501097, detail_text: 0 },
    effectType: 'heal',
    targetType: 'all-allies',
    energyCost: 1000,
    effects: [
      { target: { targetType: 'all-allies' }, effect: { type: 'heal', healType: 'percent-attack', multiplier: 0.33, maxHealPercentActorMaxHp: 0.23 } },
      { target: { targetType: 'highest-attack-ally' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, maxStacks: 3 },
    ],
  }),
  makeCatalogSkill({
    id: '2401030113',
    name: '煦日之怜',
    type: 'Ultimate',
    description: '为我方全体恢复攻击力37%的生命值（不超过施法者最大生命值的26%），并提升攻击最高的单位10%的最终伤害，持续2回合，最多叠加3次',
    ability: { tid: 2401030113, type: 2, dmg_type: 2, effect_type: 3, run_type: 3 },
    abilityDes: { tid: 2401030113, type_des: 3, show_name: 602500733, skill_icon: 'Icon_Skill_duoduoli_n1.png', text: 601501098, detail_text: 0 },
    effectType: 'heal',
    targetType: 'all-allies',
    energyCost: 1000,
    effects: [
      { target: { targetType: 'all-allies' }, effect: { type: 'heal', healType: 'percent-attack', multiplier: 0.37, maxHealPercentActorMaxHp: 0.26 } },
      { target: { targetType: 'highest-attack-ally' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, maxStacks: 3 },
    ],
  }),
  makeCatalogSkill({
    id: '3401030111',
    name: '牧者歌谣',
    type: 'Passive',
    description: '释放终结技时，对我方攻击最高单位恢复施法者攻击力30%的生命值（不超过施法者最大生命值的20%）',
    ability: { tid: 3401030111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3401030111, type_des: 2, show_name: 602501004, skill_icon: 'Icon_Skill_duoduoli_b1.png', text: 601502270, detail_text: 0 },
    effectType: 'heal',
    targetType: 'highest-attack-ally',
  }),
  makeCatalogSkill({
    id: '3401030131',
    name: '仁心防护',
    type: 'Passive',
    description: '受到的最终伤害降低30%，持续3回合',
    ability: { tid: 3401030131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3401030131, type_des: 2, show_name: 602501006, skill_icon: 'Icon_Skill_duoduoli_b3.png', text: 601502272, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3401030151',
    name: '团队鼓舞',
    type: 'Passive',
    description: '生命首次低于30%时，立即回复600点能量和10%最大生命值',
    ability: { tid: 3401030151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3401030151, type_des: 2, show_name: 602501008, skill_icon: 'Icon_Skill_duoduoli_b5.png', text: 601502274, detail_text: 0 },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4401030161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '释放终结技时，提升我方生命最高的单位10%最终免伤，效果持续2回合，最多叠加3次',
    ability: { tid: 4401030161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4401030161, type_des: 4, show_name: 602501165, skill_icon: 'Icon_Skill_juexing.png', text: 601503162, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'highest-hp-ally',
  }),
  makeCatalogSkill({
    id: '4401030162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【团队鼓舞】的生命首触发系数变更为35%时，立即回复800点能量和15%最大生命值',
    ability: { tid: 4401030162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4401030162, type_des: 4, show_name: 602501166, skill_icon: 'Icon_Skill_juexing.png', text: 601503163, detail_text: 0 },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4401030163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【团队鼓舞】的生命首触发系数变更为45%时，立即回复1000点能量和20%最大生命值',
    ability: { tid: 4401030163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4401030163, type_des: 4, show_name: 602501167, skill_icon: 'Icon_Skill_juexing.png', text: 601503164, detail_text: 0 },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '341030171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 341030171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 341030171, type_des: 9, show_name: 6503366, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400266, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '341030172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 341030172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 341030172, type_des: 9, show_name: 6503367, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400267, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '341030173',
    name: '超群技艺',
    type: 'Mastery',
    description: '进入战斗后，异常状态命中和异常状态抗性提升10%',
    ability: { tid: 341030173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 341030173, type_des: 9, show_name: 6503368, skill_icon: 'mastery_skill_green_01.png', text: 604400268, detail_text: 0 },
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
    id: '341030174',
    name: '气定神闲',
    type: 'Mastery',
    description: '普攻/绝招后，30%概率额外恢复自身100能量',
    ability: { tid: 341030174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 341030174, type_des: 9, show_name: 6503369, skill_icon: 'mastery_skill_green_02.png', text: 604400269, detail_text: 0 },
    effectType: 'energy',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'energy', energyType: 'gain', magnitude: 100 }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }],
    triggers: [
      { triggerType: 'on-attack', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'energy', energyType: 'gain', magnitude: 100 }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }, priority: 0, chance: 0.3 },
      { triggerType: 'on-skill-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'energy', energyType: 'gain', magnitude: 100 }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }, priority: 0, chance: 0.3 },
    ],
  }),
  makeCatalogSkill({
    id: '341030175',
    name: '向阳而生',
    type: 'Mastery',
    description: '释放终结技时，额外恢复我方攻击最高单位5%最大生命',
    ability: { tid: 341030175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 341030175, type_des: 9, show_name: 6503370, skill_icon: 'mastery_skill_green_03.png', text: 604400270, detail_text: 0 },
    effectType: 'heal',
    targetType: 'highest-attack-ally',
    effects: [{ target: { targetType: 'highest-attack-ally' }, effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05, overheal: false }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-ultimate-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'highest-attack-ally' }, effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05, overheal: false }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
];

export const RULES = [
  {
    skillId: '3401030111',
    kind: 'h4010301-shepherd-song',
    requires: ['释放终结技时，对我方攻击最高单位恢复施法者攻击力30%的生命值（不超过施法者最大生命值的20%）'],
    evidence: '释放终结技时，对我方攻击最高单位恢复施法者攻击力30%的生命值（不超过施法者最大生命值的20%）',
    config: { atkRatio: 0.30, maxHpCapRatio: 0.20 },
  },
  {
    skillId: '3401030131',
    kind: 'h4010301-kind-guard',
    requires: ['受到的最终伤害降低30%，持续3回合'],
    evidence: '受到的最终伤害降低30%，持续3回合',
    config: { damageReduction: 0.30, rounds: 3 },
  },
  {
    skillId: '3401030151',
    kind: 'h4010301-team-inspire',
    requires: ['生命首次低于30%时，立即回复600点能量和10%最大生命值'],
    evidence: '生命首次低于30%时，立即回复600点能量和10%最大生命值',
    config: { threshold: 0.30, energy: 600, healRatio: 0.10 },
  },
  {
    skillId: '4401030161',
    kind: 'h4010301-awake-hp-dr',
    requires: ['释放终结技时，提升我方生命最高的单位10%最终免伤，效果持续2回合，最多叠加3次'],
    evidence: '释放终结技时，提升我方生命最高的单位10%最终免伤，效果持续2回合，最多叠加3次',
    config: { damageReduction: 0.10, rounds: 2, maxStacks: 3 },
  },
  {
    skillId: '4401030162',
    kind: 'h4010301-team-inspire',
    requires: ['【团队鼓舞】的生命首触发系数变更为35%时，立即回复800点能量和15%最大生命值'],
    evidence: '【团队鼓舞】的生命首触发系数变更为35%时，立即回复800点能量和15%最大生命值',
    config: { threshold: 0.35, energy: 800, healRatio: 0.15 },
  },
  {
    skillId: '4401030163',
    kind: 'h4010301-team-inspire',
    requires: ['【团队鼓舞】的生命首触发系数变更为45%时，立即回复1000点能量和20%最大生命值'],
    evidence: '【团队鼓舞】的生命首触发系数变更为45%时，立即回复1000点能量和20%最大生命值',
    config: { threshold: 0.45, energy: 1000, healRatio: 0.20 },
  },
  {
    skillId: '341030175',
    kind: 'h4010301-mastery5-sunward',
    requires: ['释放终结技时，额外恢复我方攻击最高单位5%最大生命'],
    evidence: '释放终结技时，额外恢复我方攻击最高单位5%最大生命',
    config: { healRatio: 0.05, replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h4010301-shepherd-song': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const target = pickHighestAttack(livingTeam(state, unit.team), 1)[0];
      if (!target) return false;
      const raw = Math.min(effectiveAttack(unit) * 0.30, effectiveMaxHp(unit) * 0.20);
      healUnit(unit, target, raw, state, {
        actionId: payload?.actionId ?? state?.currentActionId ?? 0,
      });
      return null;
    }, {});
    return { shepherdSong: true };
  },

  'h4010301-kind-guard': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h4010301-kind-guard',
      statType: 'damage-reduction',
      magnitude: 0.30,
      durationType: 'timed',
      duration: 3,
      remainingRounds: 3,
      source: unit.id,
      sourceSkill: '3401030131',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { openingDr: 0.30, rounds: 3 };
  },

  'h4010301-team-inspire': ({ unit }) => {
    ensureTeamInspireHook(unit);
    return {
      threshold: hasSkill(unit, '4401030163') ? 0.45 : (hasSkill(unit, '4401030162') ? 0.35 : 0.30),
    };
  },

  'h4010301-awake-hp-dr': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const allies = livingTeam(state, unit.team);
      const target = [...allies].sort((a, b) => (b.hp - a.hp) || byLoc(a, b))[0];
      if (!target) return false;
      target.buffs ??= [];
      upsertModifier(target.buffs, {
        id: 'h4010301-awake-hp-dr',
        statType: 'damage-reduction',
        magnitude: 0.10,
        durationType: 'timed',
        duration: 2,
        remainingRounds: 2,
        source: unit.id,
        sourceSkill: '4401030161',
      }, { maxStacks: 3, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    return { awakeHpDr: 0.10 };
  },

  'h4010301-mastery5-sunward': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const target = pickHighestAttack(livingTeam(state, unit.team), 1)[0];
      if (!target) return false;
      healUnit(unit, target, effectiveMaxHp(target) * 0.05, state, {
        actionId: payload?.actionId ?? state?.currentActionId ?? 0,
      });
      return null;
    }, {});
    return { mastery5Sunward: 0.05 };
  },
};
