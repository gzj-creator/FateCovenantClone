/**
 * Hero 4010201 — 骑士利欧 (Knight Leo, Quality 30 R, Camp 4, Knight/Tank)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes.
 */

import {
  PROPRIETARY_HOOKS,
  dealBonusDamage,
  effectiveMaxHp,
  hasSkill,
  healUnit,
  isBackLoc,
  isFrontLoc,
  makeCatalogSkill,
  proprietaryOf,
  registerHook,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 4010201;
export const HERO_NAME = '骑士利欧';

function ensureReflectHook(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h4010201ReflectRegistered) return;
  prop.h4010201ReflectRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
    if (payload?.target?.id !== unit.id) return false;
    const attacker = payload?.actor;
    const harm = payload?.harm;
    if (!attacker?.alive || attacker.team === unit.team) return false;
    if (!harm || harm.dodged || harm.isStatusTick || harm.isConduction || payload?.actionType === 'artifact') return false;
    const baseValue = Number(harm.value ?? 0);
    if (!(baseValue > 0)) return false;

    const reflectsBack = isBackLoc(attacker.loc) && hasSkill(unit, '3401020131');
    const reflectsFront = isFrontLoc(attacker.loc) && hasSkill(unit, '4401020161');
    if (!reflectsBack && !reflectsFront) return false;

    const reflectAmt = Math.max(1, Math.floor(baseValue * 0.40));
    dealBonusDamage(unit, attacker, reflectAmt, state, {
      actionId: payload?.actionId ?? state?.currentActionId ?? 0,
      isTrueDamage: true,
      isStatusTick: true,
    });
    return null;
  }, {});
}

function ensureHitHealHook(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h4010201HitHealRegistered) return;
  prop.h4010201HitHealRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
    if (payload?.target?.id !== unit.id || !unit.alive) return false;
    if (payload?.actionType !== 'attack') return false;
    const harm = payload?.harm;
    if (!harm || harm.dodged || harm.isStatusTick || harm.isConduction) return false;
    const ratio = hasSkill(unit, '4401020163') ? 0.08 : (hasSkill(unit, '4401020162') ? 0.06 : 0.04);
    healUnit(unit, unit, effectiveMaxHp(unit) * ratio, state, {
      actionId: payload?.actionId ?? state?.currentActionId ?? 0,
    });
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2401020111',
    name: '决断一斩',
    type: 'Ultimate',
    description: '对前方列目标造成142%的物理伤害，并降低目标8%攻击力，持续2回合',
    ability: { tid: 2401020111, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2401020111, type_des: 3, show_name: 602500728, skill_icon: 'Icon_Skill_xiliou_n1.png', text: 601501093, detail_text: 0 },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [
      { target: { targetType: 'enemy-column' }, targetGroup: 'slash', effect: { type: 'damage', damageType: 'physical', multiplier: 1.42, canCrit: true }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 },
      { target: { targetType: 'enemy-column' }, targetGroup: 'slash', effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: -0.08, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, unique: true, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '2401020112',
    name: '决断一斩',
    type: 'Ultimate',
    description: '对前方列目标造成150%的物理伤害，并降低目标8%攻击力，持续2回合',
    ability: { tid: 2401020112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2401020112, type_des: 3, show_name: 602500729, skill_icon: 'Icon_Skill_xiliou_n1.png', text: 601501094, detail_text: 0 },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [
      { target: { targetType: 'enemy-column' }, targetGroup: 'slash', effect: { type: 'damage', damageType: 'physical', multiplier: 1.50, canCrit: true }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 },
      { target: { targetType: 'enemy-column' }, targetGroup: 'slash', effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: -0.08, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, unique: true, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '2401020113',
    name: '决断一斩',
    type: 'Ultimate',
    description: '对前方列目标造成166%的物理伤害，并降低目标8%攻击力，持续2回合',
    ability: { tid: 2401020113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2401020113, type_des: 3, show_name: 602500730, skill_icon: 'Icon_Skill_xiliou_n1.png', text: 601501095, detail_text: 0 },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [
      { target: { targetType: 'enemy-column' }, targetGroup: 'slash', effect: { type: 'damage', damageType: 'physical', multiplier: 1.66, canCrit: true }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 },
      { target: { targetType: 'enemy-column' }, targetGroup: 'slash', effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: -0.08, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, unique: true, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '3401020111',
    name: '贵族气质',
    type: 'Passive',
    description: '释放终结技时，降低目标攻击力系数提升至15%',
    ability: { tid: 3401020111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3401020111, type_des: 2, show_name: 602500999, skill_icon: 'Icon_Skill_xiliou_b1.png', text: 601502265, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'enemy-column',
  }),
  makeCatalogSkill({
    id: '3401020131',
    name: '王室自尊',
    type: 'Passive',
    description: '受到伤害降低5%，被敌方后排冒险者攻击时反弹40%伤害',
    ability: { tid: 3401020131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3401020131, type_des: 2, show_name: 602501001, skill_icon: 'Icon_Skill_xiliou_b3.png', text: 601502267, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3401020151',
    name: '不屈意志',
    type: 'Passive',
    description: '每次受到普攻/绝招，恢复4%最大生命值',
    ability: { tid: 3401020151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3401020151, type_des: 2, show_name: 602501003, skill_icon: 'Icon_Skill_xiliou_b5.png', text: 601502269, detail_text: 0 },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4401020161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '受到伤害降低10%，受到敌方前排伤害时反弹40%伤害',
    ability: { tid: 4401020161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4401020161, type_des: 4, show_name: 602501162, skill_icon: 'Icon_Skill_juexing.png', text: 601503159, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4401020162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每次受到普攻/绝招，恢复6%最大生命值',
    ability: { tid: 4401020162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4401020162, type_des: 4, show_name: 602501163, skill_icon: 'Icon_Skill_juexing.png', text: 601503160, detail_text: 0 },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4401020163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每次受到普攻/绝招，恢复8%最大生命值',
    ability: { tid: 4401020163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4401020163, type_des: 4, show_name: 602501164, skill_icon: 'Icon_Skill_juexing.png', text: 601503161, detail_text: 0 },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '341020171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 341020171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 341020171, type_des: 9, show_name: 6503361, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400261, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 }],
  }),
  makeCatalogSkill({
    id: '341020172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 341020172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 341020172, type_des: 9, show_name: 6503362, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400262, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 }],
  }),
  makeCatalogSkill({
    id: '341020173',
    name: '泰然自若',
    type: 'Mastery',
    description: '进入战斗后，抗暴率提升5%和暴击伤害减免提升10%',
    ability: { tid: 341020173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 341020173, type_des: 9, show_name: 6503363, skill_icon: 'mastery_skill_blue_01.png', text: 604400263, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-resist', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage-reduction', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-resist', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 },
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage-reduction', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 },
    ],
  }),
  makeCatalogSkill({
    id: '341020174',
    name: '盘石之固',
    type: 'Mastery',
    description: '普攻/绝招后，自身下一次受到伤害降低15%',
    ability: { tid: 341020174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 341020174, type_des: 9, show_name: 6503364, skill_icon: 'mastery_skill_blue_02.png', text: 604400264, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }],
    triggers: [
      { triggerType: 'on-attack', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-skill-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }, priority: 0, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '341020175',
    name: '无畏冲锋',
    type: 'Mastery',
    description: '前3回合，受到最终伤害降低8%，第3回合结束时回复自身5%的最大生命值',
    ability: { tid: 341020175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 341020175, type_des: 9, show_name: 6503365, skill_icon: 'mastery_skill_blue_03.png', text: 604400265, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05, overheal: false }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 3, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }, priority: 0 },
      { triggerType: 'on-round-end', condition: null, conditionKey: 'round-3', cooldown: 0, maxTriggers: 0, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05, overheal: false }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }, priority: 0 },
    ],
  }),
];

export const RULES = [
  {
    skillId: '3401020111',
    kind: 'h4010201-noble-atk-down',
    requires: ['释放终结技时，降低目标攻击力系数提升至15%'],
    evidence: '释放终结技时，降低目标攻击力系数提升至15%',
    config: { magnitude: -0.15 },
  },
  {
    skillId: '3401020131',
    kind: 'h4010201-royal-reflect-back',
    requires: ['受到伤害降低5%，被敌方后排冒险者攻击时反弹40%伤害'],
    evidence: '受到伤害降低5%，被敌方后排冒险者攻击时反弹40%伤害',
    config: { damageReduction: 0.05, reflectRatio: 0.40 },
  },
  {
    skillId: '3401020151',
    kind: 'h4010201-unyielding-heal',
    requires: ['每次受到普攻/绝招，恢复4%最大生命值'],
    evidence: '每次受到普攻/绝招，恢复4%最大生命值',
    config: { healRatio: 0.04 },
  },
  {
    skillId: '4401020161',
    kind: 'h4010201-awake-reflect-front',
    requires: ['受到伤害降低10%，受到敌方前排伤害时反弹40%伤害'],
    evidence: '受到伤害降低10%，受到敌方前排伤害时反弹40%伤害',
    config: { damageReduction: 0.10, reflectRatio: 0.40 },
  },
  {
    skillId: '4401020162',
    kind: 'h4010201-unyielding-heal',
    requires: ['每次受到普攻/绝招，恢复6%最大生命值'],
    evidence: '每次受到普攻/绝招，恢复6%最大生命值',
    config: { healRatio: 0.06 },
  },
  {
    skillId: '4401020163',
    kind: 'h4010201-unyielding-heal',
    requires: ['每次受到普攻/绝招，恢复8%最大生命值'],
    evidence: '每次受到普攻/绝招，恢复8%最大生命值',
    config: { healRatio: 0.08 },
  },
  {
    skillId: '341020174',
    kind: 'h4010201-mastery4-next-hit-dr',
    requires: ['普攻/绝招后，自身下一次受到伤害降低15%'],
    evidence: '普攻/绝招后，自身下一次受到伤害降低15%',
    config: { magnitude: 0.15, replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h4010201-noble-atk-down': ({ unit }) => {
    if (Array.isArray(unit.skills)) {
      unit.skills = unit.skills.map(skill => {
        if (!/^240102011[1-3]$/.test(String(skill.id))) return skill;
        const effects = (skill.implementation?.effects ?? []).map(entry => {
          if (entry?.effect?.statType !== 'attack-percent') return entry;
          return { ...entry, effect: { ...entry.effect, magnitude: -0.15 } };
        });
        return { ...skill, implementation: { ...skill.implementation, effects } };
      });
    }
    return { ultAtkDown: -0.15 };
  },

  'h4010201-royal-reflect-back': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h4010201-royal-dr',
      statType: 'damage-reduction',
      magnitude: 0.05,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3401020131',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    ensureReflectHook(unit);
    return { damageReduction: 0.05, reflectBack: 0.40 };
  },

  'h4010201-awake-reflect-front': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h4010201-awake-dr',
      statType: 'damage-reduction',
      magnitude: 0.10,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '4401020161',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    ensureReflectHook(unit);
    return { damageReduction: 0.10, reflectFront: 0.40 };
  },

  'h4010201-unyielding-heal': ({ unit }) => {
    ensureHitHealHook(unit);
    return { hitHealRatio: hasSkill(unit, '4401020163') ? 0.08 : (hasSkill(unit, '4401020162') ? 0.06 : 0.04) };
  },

  'h4010201-mastery4-next-hit-dr': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack' || !unit.alive) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h4010201-m4-next-hit-dr',
        statType: 'damage-reduction',
        magnitude: 0.15,
        durationType: 'trigger-count',
        remainingTriggers: 1,
        trigger: 'damage-taken',
        source: unit.id,
        sourceSkill: '341020174',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    return { mastery4NextHitDr: 0.15 };
  },
};
