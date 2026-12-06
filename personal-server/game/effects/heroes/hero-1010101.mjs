/**
 * Hero 1010101 — 吟游诗人 (Bard, Quality 30 R, Camp 1, Support)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes.
 */

import {
  PROPRIETARY_HOOKS,
  hasSkill,
  livingEnemies,
  makeCatalogSkill,
  proprietaryOf,
  reduceEnergy,
  registerHook,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 1010101;
export const HERO_NAME = '吟游诗人';

function ensureUltEnergyUpgrade(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h1010101UltEnergyRegistered) return;
  prop.h1010101UltEnergyRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
    const extraLoss = hasSkill(unit, '3101010131') ? 100 : (hasSkill(unit, '3101010111') ? 50 : 0);
    if (!(extraLoss > 0)) return false;
    const results = state?.actionContext?.primaryResults ?? [];
    const drainedIds = new Set(
      results
        .filter(r => r && r.type === 'energy' && r.energyType === 'loss')
        .map(r => r.target)
    );
    if (!drainedIds.size) return false;
    for (const enemy of livingEnemies(state, unit.team)) {
      if (drainedIds.has(enemy.id)) reduceEnergy(enemy, extraLoss);
    }
    return null;
  }, {});
}

function ensureAwakeEnergyRateDebuff(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h1010101AwakeEnergyRateRegistered) return;
  prop.h1010101AwakeEnergyRateRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
    const isTier3 = hasSkill(unit, '4101010163');
    const mag = isTier3 ? -0.15 : -0.08;
    const round = Number(state?.round ?? 1);
    for (const enemy of livingEnemies(state, unit.team)) {
      enemy.debuffs ??= [];
      upsertModifier(enemy.debuffs, {
        id: 'h1010101-awake-energy-rate',
        statType: 'energy-bonus',
        magnitude: mag,
        durationType: 'timed',
        duration: 2,
        remainingRounds: 2,
        source: unit.id,
        sourceSkill: isTier3 ? '4101010163' : '4101010161',
      }, { maxStacks: 1, stacksToAdd: 1, round });
    }
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2101010111',
    name: '无弦咏叹调',
    type: 'Ultimate',
    description: '对敌方全体目标造成71%魔法伤害，并有50%概率降低目标150点能量值',
    ability: { tid: 2101010111, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2101010111, type_des: 3, show_name: 602500652, skill_icon: 'Icon_Skill_LuKa_n1.png', text: 601501020, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [
      { targetGroup: 'hit-enemies', target: { targetType: 'all-enemies' }, effect: { type: 'damage', damageType: 'magical', multiplier: 0.71 } },
      { targetGroup: 'hit-enemies', target: { targetType: 'all-enemies' }, effect: { type: 'energy', energyType: 'loss', magnitude: 150 }, chance: 0.5 },
    ],
  }),
  makeCatalogSkill({
    id: '2101010112',
    name: '无弦咏叹调',
    type: 'Ultimate',
    description: '对敌方全体目标造成75%魔法伤害，并有50%概率降低目标150点能量值',
    ability: { tid: 2101010112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2101010112, type_des: 3, show_name: 602500653, skill_icon: 'Icon_Skill_LuKa_n1.png', text: 601501021, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [
      { targetGroup: 'hit-enemies', target: { targetType: 'all-enemies' }, effect: { type: 'damage', damageType: 'magical', multiplier: 0.75 } },
      { targetGroup: 'hit-enemies', target: { targetType: 'all-enemies' }, effect: { type: 'energy', energyType: 'loss', magnitude: 150 }, chance: 0.5 },
    ],
  }),
  makeCatalogSkill({
    id: '2101010113',
    name: '无弦咏叹调',
    type: 'Ultimate',
    description: '对敌方全体目标造成83%魔法伤害，并有50%概率降低目标150点能量值',
    ability: { tid: 2101010113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2101010113, type_des: 3, show_name: 602500654, skill_icon: 'Icon_Skill_LuKa_n1.png', text: 601501022, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [
      { targetGroup: 'hit-enemies', target: { targetType: 'all-enemies' }, effect: { type: 'damage', damageType: 'magical', multiplier: 0.83 } },
      { targetGroup: 'hit-enemies', target: { targetType: 'all-enemies' }, effect: { type: 'energy', energyType: 'loss', magnitude: 150 }, chance: 0.5 },
    ],
  }),
  makeCatalogSkill({
    id: '3101010111',
    name: '间奏响起',
    type: 'Passive',
    description: '终结技对敌方降低的能量值提升至200点',
    ability: { tid: 3101010111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3101010111, type_des: 2, show_name: 602500789, skill_icon: 'Icon_Skill_LuKa_b1.png', text: 601502060, detail_text: 0 },
    effectType: 'energy',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '3101010131',
    name: '咏叹谢幕',
    type: 'Passive',
    description: '终结技对敌方降低的能量值提升至250点',
    ability: { tid: 3101010131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3101010131, type_des: 2, show_name: 602500791, skill_icon: 'Icon_Skill_LuKa_b3.png', text: 601502062, detail_text: 0 },
    effectType: 'energy',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '3101010151',
    name: '吟游诗人',
    type: 'Passive',
    description: '普攻/绝招或释放终结技后，提升5%最终减伤，最多可叠加至30%，持续到战斗结束',
    ability: { tid: 3101010151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3101010151, type_des: 2, show_name: 602500793, skill_icon: 'Icon_Skill_LuKa_b5.png', text: 601502064, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4101010161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每次释放终结技后，额外降低敌方全体回能速度8%，持续2回合',
    ability: { tid: 4101010161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4101010161, type_des: 4, show_name: 602501042, skill_icon: 'Icon_Skill_juexing.png', text: 601503033, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4101010162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '战斗开始时，自身受到终结技免伤提升25%，持续2回合',
    ability: { tid: 4101010162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4101010162, type_des: 4, show_name: 602501043, skill_icon: 'Icon_Skill_juexing.png', text: 601503034, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4101010163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '敌方全体回能速度降低效果系数提升至15%',
    ability: { tid: 4101010163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4101010163, type_des: 4, show_name: 602501044, skill_icon: 'Icon_Skill_juexing.png', text: 601503035, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '311010171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 311010171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 311010171, type_des: 9, show_name: 6503161, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400061, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 }],
    notes: 'Mastery: final damage reduction +5% on battle start.',
  }),
  makeCatalogSkill({
    id: '311010172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 311010172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 311010172, type_des: 9, show_name: 6503162, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400062, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 }],
    notes: 'Mastery: max HP +5% on battle start.',
  }),
  makeCatalogSkill({
    id: '311010173',
    name: '超群技艺',
    type: 'Mastery',
    description: '进入战斗后，异常状态命中和异常状态抗性提升10%',
    ability: { tid: 311010173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 311010173, type_des: 9, show_name: 6503163, skill_icon: 'mastery_skill_green_01.png', text: 604400063, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'status-hit', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'status-resist', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'status-hit', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 },
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'status-resist', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 },
    ],
  }),
  makeCatalogSkill({
    id: '311010174',
    name: '凌迫威压',
    type: 'Mastery',
    description: '普攻/绝招后，30%概率额外降低目标100能量',
    ability: { tid: 311010174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 311010174, type_des: 9, show_name: 6503164, skill_icon: 'mastery_skill_green_02.png', text: 604400064, detail_text: 0 },
    effectType: 'energy',
    targetType: 'single',
    effects: [{ target: { targetType: 'single' }, effect: { type: 'energy', energyType: 'loss', magnitude: 100 }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }],
    triggers: [
      { triggerType: 'on-attack', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'single' }, effect: { type: 'energy', energyType: 'loss', magnitude: 100 }, duration: { durationType: 'instant', rounds: 0 }, chance: 0.3 }, priority: 0, chance: 0.3 },
      { triggerType: 'on-skill-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'single' }, effect: { type: 'energy', energyType: 'loss', magnitude: 100 }, duration: { durationType: 'instant', rounds: 0 }, chance: 0.3 }, priority: 0, chance: 0.3 },
    ],
  }),
  makeCatalogSkill({
    id: '311010175',
    name: '护体音障',
    type: 'Mastery',
    description: '释放终结技时，额外提升自身8%最终减伤，持续2回合',
    ability: { tid: 311010175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 311010175, type_des: 9, show_name: 6503165, skill_icon: 'mastery_skill_green_03.png', text: 604400065, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, chance: 1 }],
    triggers: [{ triggerType: 'on-ultimate-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, chance: 1 }, priority: 0 }],
  }),
];

export const RULES = [
  {
    skillId: '3101010111',
    kind: 'h1010101-ult-energy-upgrade',
    requires: ['终结技对敌方降低的能量值提升至200点'],
    evidence: '终结技对敌方降低的能量值提升至200点',
    config: { totalLoss: 200 },
  },
  {
    skillId: '3101010131',
    kind: 'h1010101-ult-energy-upgrade',
    requires: ['终结技对敌方降低的能量值提升至250点'],
    evidence: '终结技对敌方降低的能量值提升至250点',
    config: { totalLoss: 250 },
  },
  {
    skillId: '3101010151',
    kind: 'h1010101-bard-dr-stack',
    requires: ['普攻/绝招或释放终结技后，提升5%最终减伤，最多可叠加至30%，持续到战斗结束'],
    evidence: '普攻/绝招或释放终结技后，提升5%最终减伤，最多可叠加至30%，持续到战斗结束',
    config: { perStack: 0.05, maxStacks: 6 },
  },
  {
    skillId: '4101010161',
    kind: 'h1010101-awake-energy-rate',
    requires: ['每次释放终结技后，额外降低敌方全体回能速度8%，持续2回合'],
    evidence: '每次释放终结技后，额外降低敌方全体回能速度8%，持续2回合',
    config: { rateReduction: 0.08, rounds: 2 },
  },
  {
    skillId: '4101010162',
    kind: 'h1010101-awake-ult-dr',
    requires: ['战斗开始时，自身受到终结技免伤提升25%，持续2回合'],
    evidence: '战斗开始时，自身受到终结技免伤提升25%，持续2回合',
    config: { magnitude: 0.25, rounds: 2 },
  },
  {
    skillId: '4101010163',
    kind: 'h1010101-awake-energy-rate',
    requires: ['敌方全体回能速度降低效果系数提升至15%'],
    evidence: '敌方全体回能速度降低效果系数提升至15%',
    config: { rateReduction: 0.15, rounds: 2 },
  },
];

export const HANDLERS = {
  'h1010101-ult-energy-upgrade': ({ unit }) => {
    ensureUltEnergyUpgrade(unit);
    return { ultEnergyLoss: hasSkill(unit, '3101010131') ? 250 : 200 };
  },

  'h1010101-bard-dr-stack': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || !unit.alive) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h1010101-bard-dr',
        statType: 'damage-reduction',
        magnitude: 0.05,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '3101010151',
      }, { maxStacks: 6, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    return { bardDrStack: true };
  },

  'h1010101-awake-energy-rate': ({ unit }) => {
    ensureAwakeEnergyRateDebuff(unit);
    return { energyRateReduction: hasSkill(unit, '4101010163') ? 0.15 : 0.08 };
  },

  'h1010101-awake-ult-dr': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h1010101-awake-ult-dr',
      statType: 'damage-reduction',
      actionType: 'ultimate',
      magnitude: 0.25,
      durationType: 'timed',
      duration: 2,
      remainingRounds: 2,
      source: unit.id,
      sourceSkill: '4101010162',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { openingUltDr: 0.25 };
  },
};
