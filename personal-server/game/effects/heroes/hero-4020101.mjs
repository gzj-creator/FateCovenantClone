/**
 * Hero 4020101 — 辉光神女 (Radiant Goddess, Quality 40 SR Support)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (19 【脆弱】).
 * Note: Legacy metadata-fallback entry 6910001051 is intentionally omitted.
 */

import {
  PROPRIETARY_HOOKS,
  grantEnergy,
  hasSkill,
  isBackLoc,
  isFrontLoc,
  livingTeam,
  makeCatalogSkill,
  proprietaryOf,
  registerHook,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 4020101;
export const HERO_NAME = '辉光神女';

const S131_SELF_ULT_DR_ID = 'h4020101-s131-self-ult-dr';
const S131_ALLY_DR_ID = 'h4020101-s131-ally-dr';
const A1_ALLY_RESIST_ID = 'h4020101-a1-ally-resist';
const A1_SELF_DR_ID = 'h4020101-a1-self-dr';

function ensureUltEnergyHook(unit) {
  const p = proprietaryOf(unit);
  if (p.h4020101UltEnergyRegistered) return;
  p.h4020101UltEnergyRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
    if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
    const allies = livingTeam(hookState, owner.team);
    if (hasSkill(owner, '4402010163')) {
      for (const ally of allies) grantEnergy(ally, 125);
      return null;
    }
    if (hasSkill(owner, '4402010162')) {
      for (const ally of allies) grantEnergy(ally, 100);
      return null;
    }
    const frontGrant = hasSkill(owner, '3402010111');
    const backGrant = hasSkill(owner, '3402010151');
    for (const ally of allies) {
      if (frontGrant && isFrontLoc(ally.loc)) grantEnergy(ally, 75);
      else if (backGrant && isBackLoc(ally.loc)) grantEnergy(ally, 75);
    }
    return null;
  }, {});
}

function makePapalRiteEffects(multiplier) {
  return [
    {
      targetGroup: 'hit-enemies',
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'magical', multiplier, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    },
    {
      targetGroup: 'hit-enemies',
      target: { targetType: 'all-enemies' },
      effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: -0.15, isPercentage: true },
      duration: { durationType: 'timed', rounds: 2 },
      unique: true,
      chance: 1,
    },
  ];
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2402010112',
    name: '教宗圣礼',
    type: 'Ultimate',
    description: '对敌方全体造成75%的魔法伤害，并附加{0}效果',
    ability: { tid: 2402010112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2402010112, type_des: 3, show_name: 602500715, skill_icon: 'Icon_Skill_xise_n1.png', text: 601501080, detail_text: 0, feature: [19] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: makePapalRiteEffects(0.75),
  }),
  makeCatalogSkill({
    id: '2402010113',
    name: '教宗圣礼',
    type: 'Ultimate',
    description: '对敌方全体造成83%的魔法伤害，并附加{0}效果',
    ability: { tid: 2402010113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2402010113, type_des: 3, show_name: 602500716, skill_icon: 'Icon_Skill_xise_n1.png', text: 601501081, detail_text: 0, feature: [19] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: makePapalRiteEffects(0.83),
  }),
  makeCatalogSkill({
    id: '3402010111',
    name: '信仰屏障',
    type: 'Passive',
    description: '释放终结技时，我方前排获得75点能量',
    ability: { tid: 3402010111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3402010111, type_des: 2, show_name: 602500969, skill_icon: 'Icon_Skill_xise_b1.png', text: 601502235, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'front-row-allies',
  }),
  makeCatalogSkill({
    id: '3402010131',
    name: '圣者光辉',
    type: 'Passive',
    description: '进入战斗后，受到的终结技伤害降低15%，持续2回合；并使我方队友前3回合受到的伤害降低6%；',
    ability: { tid: 3402010131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3402010131, type_des: 2, show_name: 602500971, skill_icon: 'Icon_Skill_xise_b3.png', text: 601502237, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '3402010151',
    name: '圣恩神迹',
    type: 'Passive',
    description: '释放终结技时，我方后排获得75点能量',
    ability: { tid: 3402010151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3402010151, type_des: 2, show_name: 602500973, skill_icon: 'Icon_Skill_xise_b5.png', text: 601502239, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'back-row-allies',
  }),
  makeCatalogSkill({
    id: '4402010161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '我方队友前3回合异常抗性和减能抗性提升15%；进入战斗后，自身受到的最终伤害降低15%',
    ability: { tid: 4402010161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4402010161, type_des: 4, show_name: 602501144, skill_icon: 'Icon_Skill_juexing.png', text: 601503141, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4402010162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '释放终结技时，变为我方全体均恢复100点能量',
    ability: { tid: 4402010162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4402010162, type_des: 4, show_name: 602501145, skill_icon: 'Icon_Skill_juexing.png', text: 601503142, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4402010163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '释放终结技时，变为我方全体均恢复125点能量',
    ability: { tid: 4402010163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4402010163, type_des: 4, show_name: 602501146, skill_icon: 'Icon_Skill_juexing.png', text: 601503143, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '342010171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 342010171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342010171, type_des: 9, show_name: 6503331, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400231, detail_text: 0, feature: [] },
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
      maxTriggers: 1,
      oncePerBattle: true,
      oncePerRound: false,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      priority: 0,
    }],
  }),
  makeCatalogSkill({
    id: '342010172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 342010172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342010172, type_des: 9, show_name: 6503332, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400232, detail_text: 0, feature: [] },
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
      maxTriggers: 1,
      oncePerBattle: true,
      oncePerRound: false,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      priority: 0,
    }],
  }),
  makeCatalogSkill({
    id: '342010173',
    name: '超群技艺',
    type: 'Mastery',
    description: '进入战斗后，异常状态命中和异常状态抗性提升10%',
    ability: { tid: 342010173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342010173, type_des: 9, show_name: 6503333, skill_icon: 'mastery_skill_gold_01.png', text: 604400233, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'status-hit', magnitude: 0.1, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'status-resist', magnitude: 0.1, isPercentage: true },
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
          effect: { type: 'stat-modifier', statType: 'status-hit', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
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
          effect: { type: 'stat-modifier', statType: 'status-resist', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
      },
    ],
  }),
  makeCatalogSkill({
    id: '342010174',
    name: '气定神闲',
    type: 'Mastery',
    description: '普攻/绝招后，30%概率额外恢复自身100能量',
    ability: { tid: 342010174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342010174, type_des: 9, show_name: 6503334, skill_icon: 'mastery_skill_gold_02.png', text: 604400234, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'energy', energyType: 'gain', magnitude: 100 },
      duration: { durationType: 'instant', rounds: 0 },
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
          effect: { type: 'energy', energyType: 'gain', magnitude: 100 },
          duration: { durationType: 'instant', rounds: 0 },
          chance: 0.3,
        },
        priority: 0,
        chance: 0.3,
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
          effect: { type: 'energy', energyType: 'gain', magnitude: 100 },
          duration: { durationType: 'instant', rounds: 0 },
          chance: 0.3,
        },
        priority: 0,
        chance: 0.3,
      },
    ],
  }),
  makeCatalogSkill({
    id: '342010175',
    name: '引光同行',
    type: 'Mastery',
    description: '首回合结束，我方全体回复100点能量',
    ability: { tid: 342010175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342010175, type_des: 9, show_name: 6503335, skill_icon: 'mastery_skill_gold_03.png', text: 604400235, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'all-allies',
    effects: [{
      target: { targetType: 'all-allies' },
      effect: { type: 'energy', energyType: 'gain', magnitude: 100 },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
    triggers: [{
      triggerType: 'on-round-end',
      condition: null,
      conditionKey: 'round-1',
      cooldown: 0,
      maxTriggers: 0,
      oncePerBattle: false,
      oncePerRound: false,
      effect: {
        target: { targetType: 'all-allies' },
        effect: { type: 'energy', energyType: 'gain', magnitude: 100 },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
      priority: 0,
      chance: 1,
    }],
  }),
];

export const RULES = [
  {
    skillId: '3402010111',
    kind: 'h4020101-ult-energy',
    requires: ['释放终结技时，我方前排获得75点能量'],
    evidence: '信仰屏障：释放终结技时，我方前排获得75点能量',
    config: {},
  },
  {
    skillId: '3402010131',
    kind: 'h4020101-passive-slot4',
    requires: ['受到的终结技伤害降低15%，持续2回合', '使我方队友前3回合受到的伤害降低6%'],
    evidence: '圣者光辉：进入战斗后，受到的终结技伤害降低15%，持续2回合；并使我方队友前3回合受到的伤害降低6%',
    config: {},
  },
  {
    skillId: '3402010151',
    kind: 'h4020101-ult-energy',
    requires: ['释放终结技时，我方后排获得75点能量'],
    evidence: '圣恩神迹：释放终结技时，我方后排获得75点能量',
    config: {},
  },
  {
    skillId: '4402010161',
    kind: 'h4020101-awakening-1',
    requires: ['我方队友前3回合异常抗性和减能抗性提升15%', '自身受到的最终伤害降低15%'],
    evidence: '非凡觉醒1：我方队友前3回合异常抗性和减能抗性提升15%；进入战斗后，自身受到的最终伤害降低15%',
    config: {},
  },
  {
    skillId: '4402010162',
    kind: 'h4020101-ult-energy',
    requires: ['释放终结技时，变为我方全体均恢复100点能量'],
    evidence: '非凡觉醒2：释放终结技时，变为我方全体均恢复100点能量',
    config: {},
  },
  {
    skillId: '4402010163',
    kind: 'h4020101-ult-energy',
    requires: ['释放终结技时，变为我方全体均恢复125点能量'],
    evidence: '非凡觉醒3：释放终结技时，变为我方全体均恢复125点能量',
    config: {},
  },
  {
    skillId: '342010174',
    kind: 'h4020101-mastery-4',
    requires: ['普攻/绝招后，30%概率额外恢复自身100能量'],
    evidence: '气定神闲：普攻/绝招后，30%概率额外恢复自身100能量',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h4020101-ult-energy': ({ unit }) => {
    ensureUltEnergyHook(unit);
    return { ultEnergyGrant: true };
  },

  'h4020101-passive-slot4': ({ unit, state }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: S131_SELF_ULT_DR_ID,
      statType: 'damage-reduction',
      actionType: 'ultimate',
      magnitude: 0.15,
      durationType: 'timed',
      duration: 2,
      remainingRounds: 2,
      source: unit.id,
      sourceSkill: '3402010131',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    for (const ally of livingTeam(state, unit.team)) {
      if (ally.id === unit.id) continue;
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: S131_ALLY_DR_ID,
        statType: 'damage-reduction',
        magnitude: 0.06,
        durationType: 'timed',
        duration: 3,
        remainingRounds: 3,
        source: unit.id,
        sourceSkill: '3402010131',
      }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    }
    return { selfUltDr: 0.15, allyDr: 0.06 };
  },

  'h4020101-awakening-1': ({ unit, state }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: A1_SELF_DR_ID,
      statType: 'damage-reduction',
      magnitude: 0.15,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '4402010161',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    for (const ally of livingTeam(state, unit.team)) {
      if (ally.id === unit.id) continue;
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: A1_ALLY_RESIST_ID,
        statModifiers: {
          'status-resist': 0.15,
        },
        energyLossResist: 0.15,
        durationType: 'timed',
        duration: 3,
        remainingRounds: 3,
        source: unit.id,
        sourceSkill: '4402010161',
      }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    }
    return { selfDr: 0.15, allyStatusResist: 0.15, allyEnergyLossResist: 0.15 };
  },

  'h4020101-mastery-4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'attack') return false;
      const rand = typeof hookState?.random === 'function' ? hookState.random : Math.random;
      if (rand() < 0.30) {
        grantEnergy(owner, 100);
      }
      return null;
    }, {});
    return { mastery4AttackEnergy: true };
  },
};
