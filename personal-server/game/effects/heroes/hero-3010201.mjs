/**
 * Hero 3010201 — 糖果侦探 (Candy Detective, Quality 30 R, Camp 3, Support)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes.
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
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 3010201;
export const HERO_NAME = '糖果侦探';

function ensureActionEnergyGain(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h3010201ActionEnergyRegistered) return;
  prop.h3010201ActionEnergyRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
    if (payload?.actor?.id !== unit.id || !unit.alive || payload?.extra) return false;
    const amount = hasSkill(unit, '4301020163') ? 270 : 90;
    grantEnergy(unit, amount);
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2301020111',
    name: '危险魔术',
    type: 'Ultimate',
    description: '对前方列目标造成142%的物理伤害，并提升我方后排15%最终暴击率，持续2回合',
    ability: { tid: 2301020111, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2301020111, type_des: 3, show_name: 602500700, skill_icon: 'Icon_Skill_LiZi_n1.png', text: 601501067, detail_text: 0 },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [
      { target: { targetType: 'enemy-column' }, effect: { type: 'damage', damageType: 'physical', multiplier: 1.42, canCrit: true }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 },
      { target: { targetType: 'back-row-allies' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, unique: true, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '2301020112',
    name: '危险魔术',
    type: 'Ultimate',
    description: '对前方列目标造成150%的物理伤害，并提升我方后排15%最终暴击率，持续2回合',
    ability: { tid: 2301020112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2301020112, type_des: 3, show_name: 602500701, skill_icon: 'Icon_Skill_LiZi_n1.png', text: 601501068, detail_text: 0 },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [
      { target: { targetType: 'enemy-column' }, effect: { type: 'damage', damageType: 'physical', multiplier: 1.50, canCrit: true }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 },
      { target: { targetType: 'back-row-allies' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, unique: true, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '2301020113',
    name: '危险魔术',
    type: 'Ultimate',
    description: '对前方列目标造成166%的物理伤害，并提升我方后排15%最终暴击率，持续2回合',
    ability: { tid: 2301020113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2301020113, type_des: 3, show_name: 602500702, skill_icon: 'Icon_Skill_LiZi_n1.png', text: 601501069, detail_text: 0 },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [
      { target: { targetType: 'enemy-column' }, effect: { type: 'damage', damageType: 'physical', multiplier: 1.66, canCrit: true }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 },
      { target: { targetType: 'back-row-allies' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, unique: true, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '3301020111',
    name: '华丽演出',
    type: 'Passive',
    description: '释放终结技后，提升我方前排10%的最终抗暴率，持续2回合',
    ability: { tid: 3301020111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3301020111, type_des: 2, show_name: 602500914, skill_icon: 'Icon_Skill_LiZi_b1.png', text: 601502190, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'front-row-allies',
  }),
  makeCatalogSkill({
    id: '3301020131',
    name: '精练手法',
    type: 'Passive',
    description: '每次行动后，提升8%最终暴击率和5%的暴击伤害，最多叠加3层，持续到战斗结束',
    ability: { tid: 3301020131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3301020131, type_des: 2, show_name: 602500916, skill_icon: 'Icon_Skill_LiZi_b3.png', text: 601502192, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3301020151',
    name: '视觉奇迹',
    type: 'Passive',
    description: '终结技暴击后，提升我方后排15%暴击伤害，持续2回合',
    ability: { tid: 3301020151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3301020151, type_des: 2, show_name: 602500918, skill_icon: 'Icon_Skill_LiZi_b5.png', text: 601502194, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'back-row-allies',
  }),
  makeCatalogSkill({
    id: '4301020161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每次行动回复自身90点能量（连击、触发类伤害无法触发）',
    ability: { tid: 4301020161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4301020161, type_des: 4, show_name: 602501117, skill_icon: 'Icon_Skill_juexing.png', text: 601503114, detail_text: 0 },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4301020162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '自身每获得1个增益状态，终结技提升12%的最终伤害和8%的暴击率，最多叠加3层',
    ability: { tid: 4301020162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4301020162, type_des: 4, show_name: 602501118, skill_icon: 'Icon_Skill_juexing.png', text: 601503115, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4301020163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每次行动回复自身270点能量（连击、触发类伤害无法触发）',
    ability: { tid: 4301020163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4301020163, type_des: 4, show_name: 602501119, skill_icon: 'Icon_Skill_juexing.png', text: 601503116, detail_text: 0 },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '331020171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 331020171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 331020171, type_des: 9, show_name: 6503291, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400191, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 }],
  }),
  makeCatalogSkill({
    id: '331020172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 331020172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 331020172, type_des: 9, show_name: 6503292, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400192, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 }],
  }),
  makeCatalogSkill({
    id: '331020173',
    name: '超群技艺',
    type: 'Mastery',
    description: '进入战斗后，异常状态命中和异常状态抗性提升10%',
    ability: { tid: 331020173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 331020173, type_des: 9, show_name: 6503293, skill_icon: 'mastery_skill_green_01.png', text: 604400193, detail_text: 0 },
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
    id: '331020174',
    name: '气定神闲',
    type: 'Mastery',
    description: '普攻/绝招后，30%概率额外恢复自身100能量',
    ability: { tid: 331020174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 331020174, type_des: 9, show_name: 6503294, skill_icon: 'mastery_skill_green_02.png', text: 604400194, detail_text: 0 },
    effectType: 'energy',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'energy', energyType: 'gain', magnitude: 100 }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }],
    triggers: [
      { triggerType: 'on-attack', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'energy', energyType: 'gain', magnitude: 100 }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }, priority: 0, chance: 0.3 },
      { triggerType: 'on-skill-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'energy', energyType: 'gain', magnitude: 100 }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }, priority: 0, chance: 0.3 },
    ],
  }),
  makeCatalogSkill({
    id: '331020175',
    name: '伟大创造',
    type: 'Mastery',
    description: '释放终结技时，额外提升后排12%暴击伤害，持续2回合',
    ability: { tid: 331020175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 331020175, type_des: 9, show_name: 6503295, skill_icon: 'mastery_skill_green_03.png', text: 604400195, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'back-row-allies',
    effects: [{ target: { targetType: 'back-row-allies' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.12, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, chance: 1, unique: true }],
    triggers: [{ triggerType: 'before-ultimate-use', effect: { target: { targetType: 'back-row-allies' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.12, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, chance: 1, unique: true } }],
  }),
];

export const RULES = [
  {
    skillId: '3301020111',
    kind: 'h3010201-front-anticrit',
    requires: ['释放终结技后，提升我方前排10%的最终抗暴率，持续2回合'],
    evidence: '释放终结技后，提升我方前排10%的最终抗暴率，持续2回合',
    config: { antiCrit: 0.10, rounds: 2 },
  },
  {
    skillId: '3301020131',
    kind: 'h3010201-refined-hand',
    requires: ['每次行动后，提升8%最终暴击率和5%的暴击伤害，最多叠加3层，持续到战斗结束'],
    evidence: '每次行动后，提升8%最终暴击率和5%的暴击伤害，最多叠加3层，持续到战斗结束',
    config: { critRate: 0.08, critDamage: 0.05, maxStacks: 3 },
  },
  {
    skillId: '3301020151',
    kind: 'h3010201-visual-miracle',
    requires: ['终结技暴击后，提升我方后排15%暴击伤害，持续2回合'],
    evidence: '终结技暴击后，提升我方后排15%暴击伤害，持续2回合',
    config: { critDamage: 0.15, rounds: 2 },
  },
  {
    skillId: '4301020161',
    kind: 'h3010201-action-energy',
    requires: ['每次行动回复自身90点能量'],
    evidence: '每次行动回复自身90点能量（连击、触发类伤害无法触发）',
    config: { amount: 90 },
  },
  {
    skillId: '4301020162',
    kind: 'h3010201-buff-scale-ult',
    requires: ['自身每获得1个增益状态，终结技提升12%的最终伤害和8%的暴击率，最多叠加3层'],
    evidence: '自身每获得1个增益状态，终结技提升12%的最终伤害和8%的暴击率，最多叠加3层',
    config: { dmgPerBuff: 0.12, critPerBuff: 0.08, maxStacks: 3 },
  },
  {
    skillId: '4301020163',
    kind: 'h3010201-action-energy',
    requires: ['每次行动回复自身270点能量'],
    evidence: '每次行动回复自身270点能量（连击、触发类伤害无法触发）',
    config: { amount: 270 },
  },
];

export const HANDLERS = {
  'h3010201-front-anticrit': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const round = Number(state?.round ?? 1);
      for (const ally of livingTeam(state, unit.team)) {
        if (!isFrontLoc(ally.loc)) continue;
        ally.buffs ??= [];
        upsertModifier(ally.buffs, {
          id: 'h3010201-front-anticrit',
          statType: 'anti-crit',
          magnitude: 0.10,
          durationType: 'timed',
          duration: 2,
          remainingRounds: 2,
          source: unit.id,
          sourceSkill: '3301020111',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }
      return null;
    }, {});
    return { frontAntiCrit: 0.10 };
  },

  'h3010201-refined-hand': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || !unit.alive || payload?.extra) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h3010201-refined-hand',
        statModifiers: { 'crit-rate': 0.08, 'crit-damage': 0.05 },
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '3301020131',
      }, { maxStacks: 3, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    return { refinedHand: true };
  },

  'h3010201-visual-miracle': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      if (payload?.harm?.critical && state?.actionContext) {
        state.actionContext.h3010201UltCrit = true;
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      if (!state?.actionContext?.h3010201UltCrit) return false;
      const round = Number(state?.round ?? 1);
      for (const ally of livingTeam(state, unit.team)) {
        if (!isBackLoc(ally.loc)) continue;
        ally.buffs ??= [];
        upsertModifier(ally.buffs, {
          id: 'h3010201-back-cdmg',
          statType: 'crit-damage',
          magnitude: 0.15,
          durationType: 'timed',
          duration: 2,
          remainingRounds: 2,
          source: unit.id,
          sourceSkill: '3301020151',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }
      return null;
    }, {});
    return { visualMiracle: true };
  },

  'h3010201-action-energy': ({ unit }) => {
    ensureActionEnergyGain(unit);
    return { actionEnergy: hasSkill(unit, '4301020163') ? 270 : 90 };
  },

  'h3010201-buff-scale-ult': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const stacks = Math.min(3, (unit.buffs ?? []).filter(b => b.id !== 'h3010201-awake-buff-scale').length);
      if (!(stacks > 0)) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h3010201-awake-buff-scale',
        statModifiers: { 'damage-bonus': 0.12 * stacks, 'crit-rate': 0.08 * stacks },
        actionType: 'ultimate',
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '4301020162',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, 'h3010201-awake-buff-scale', unit.id);
      return null;
    }, {});
    return { buffScaleUlt: true };
  },
};
