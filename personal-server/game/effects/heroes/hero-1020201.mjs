/**
 * Hero 1020201 — 猎魔人 (Demon Hunter, Quality 40 SR Attack)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (61 【猎魔诅咒】).
 */

import {
  PROPRIETARY_HOOKS,
  applyControlOrDebuff,
  dealBonusDamage,
  effectiveAttack,
  effectiveIgnoreDefense,
  effectiveMaxHp,
  enemyBackRow,
  grantEnergy,
  hasSkill,
  livingEnemies,
  makeCatalogSkill,
  registerHook,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 1020201;
export const HERO_NAME = '猎魔人';

const IGNORE_DEF_ID = 'h1020201-ult-ignore-def';
const HUNTER_CURSE_ID = 'h1020201-hunter-curse';
const M4_NEXT_ULT_ID = 'h1020201-m4-next-ult';

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2102020112',
    name: '暗黑榴弹炮',
    type: 'Ultimate',
    description: '对敌方后排目标造成114%物理伤害，并有75%概率降低目标250点能量',
    ability: { tid: 2102020112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2102020112, type_des: 3, show_name: 602500643, skill_icon: 'Icon_Skill_YeGe_n1.png', text: 601501009, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'priority-back-row',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'priority-back-row' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 1.14 },
      },
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'priority-back-row' },
        effect: { type: 'energy', energyType: 'loss', magnitude: 250 },
        chance: 0.75,
      },
    ],
  }),
  makeCatalogSkill({
    id: '2102020113',
    name: '暗黑榴弹炮',
    type: 'Ultimate',
    description: '对敌方后排目标造成127%物理伤害，并有75%概率降低目标250点能量',
    ability: { tid: 2102020113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2102020113, type_des: 3, show_name: 602500644, skill_icon: 'Icon_Skill_YeGe_n1.png', text: 601501010, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'priority-back-row',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'priority-back-row' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 1.27 },
      },
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'priority-back-row' },
        effect: { type: 'energy', energyType: 'loss', magnitude: 250 },
        chance: 0.75,
      },
    ],
  }),
  makeCatalogSkill({
    id: '3102020111',
    name: '噬暗者',
    type: 'Passive',
    description: '终结技额外附加10%的无视防御',
    ability: { tid: 3102020111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3102020111, type_des: 2, show_name: 602500769, skill_icon: 'Icon_Skill_YeGe_b1.png', text: 601502035, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3102020131',
    name: '黑暗之心',
    type: 'Passive',
    description: '终结技释放后，若敌方后排单位的能量值低于350点，则额外受到20%的物理伤害',
    ability: { tid: 3102020131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3102020131, type_des: 2, show_name: 602500771, skill_icon: 'Icon_Skill_YeGe_b3.png', text: 601502037, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'back-row',
  }),
  makeCatalogSkill({
    id: '3102020151',
    name: '堕落仪式',
    type: 'Passive',
    description: '敌方首次释放终结技后，猎魔人立即获得1250点能量',
    ability: { tid: 3102020151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3102020151, type_des: 2, show_name: 602500773, skill_icon: 'Icon_Skill_YeGe_b5.png', text: 601502039, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4102020161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技触发额外伤害的能量值提升至600点，额外伤害系数提升至40%',
    ability: { tid: 4102020161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4102020161, type_des: 4, show_name: 602501030, skill_icon: 'Icon_Skill_juexing.png', text: 601503021, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'back-row',
  }),
  makeCatalogSkill({
    id: '4102020162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技追加伤害时，给目标施加{0}',
    ability: { tid: 4102020162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4102020162, type_des: 4, show_name: 602501031, skill_icon: 'Icon_Skill_juexing.png', text: 601503022, detail_text: 0, feature: [61] },
    effectType: 'stat-modifier',
    targetType: 'back-row',
  }),
  makeCatalogSkill({
    id: '4102020163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}的系数提升至20%',
    ability: { tid: 4102020163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4102020163, type_des: 4, show_name: 602501032, skill_icon: 'Icon_Skill_juexing.png', text: 601503023, detail_text: 0, feature: [61] },
    effectType: 'stat-modifier',
    targetType: 'back-row',
  }),
  makeCatalogSkill({
    id: '312020171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 312020171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312020171, type_des: 9, show_name: 6503136, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400036, detail_text: 0, feature: [] },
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
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    }],
  }),
  makeCatalogSkill({
    id: '312020172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 312020172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312020172, type_des: 9, show_name: 6503137, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400037, detail_text: 0, feature: [] },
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
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    }],
  }),
  makeCatalogSkill({
    id: '312020173',
    name: '直击要害',
    type: 'Mastery',
    description: '进入战斗后，暴击率提升5%和暴击伤害加成提升10%',
    ability: { tid: 312020173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312020173, type_des: 9, show_name: 6503138, skill_icon: 'mastery_skill_purple_01.png', text: 604400038, detail_text: 0, feature: [] },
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
    id: '312020174',
    name: '伺机待发',
    type: 'Mastery',
    description: '普攻/绝招后，自身下一次终结技伤害提升15%',
    ability: { tid: 312020174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312020174, type_des: 9, show_name: 6503139, skill_icon: 'mastery_skill_purple_02.png', text: 604400039, detail_text: 0, feature: [] },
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
    id: '312020175',
    name: '蚀骨之痛',
    type: 'Mastery',
    description: '释放终结技时，额外造成目标3%最大生命的伤害',
    ability: { tid: 312020175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312020175, type_des: 9, show_name: 6503140, skill_icon: 'mastery_skill_purple_03.png', text: 604400040, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'back-row',
    effects: [{
      target: { targetType: 'back-row' },
      effect: { type: 'damage', damageType: 'percent-max-hp', magnitude: 0.03, canCrit: false },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
];

export const RULES = [
  {
    skillId: '3102020111',
    kind: 'h1020201-ignore-def',
    requires: ['终结技额外附加10%的无视防御'],
    evidence: '终结技额外附加10%的无视防御',
    config: {},
  },
  {
    skillId: '3102020131',
    kind: 'h1020201-dark-heart',
    requires: ['终结技释放后，若敌方后排单位的能量值低于350点，则额外受到20%的物理伤害'],
    evidence: '终结技释放后，若敌方后排单位的能量值低于350点，则额外受到20%的物理伤害',
    config: {},
  },
  {
    skillId: '3102020151',
    kind: 'h1020201-fallen-ritual',
    requires: ['敌方首次释放终结技后，猎魔人立即获得1250点能量'],
    evidence: '敌方首次释放终结技后，猎魔人立即获得1250点能量',
    config: {},
  },
  {
    skillId: '4102020161',
    kind: 'h1020201-awk1',
    requires: ['终结技触发额外伤害的能量值提升至600点，额外伤害系数提升至40%'],
    evidence: '终结技触发额外伤害的能量值提升至600点，额外伤害系数提升至40%',
    config: {},
  },
  {
    skillId: '4102020162',
    kind: 'h1020201-awk2',
    requires: ['终结技追加伤害时，给目标施加{0}'],
    evidence: '终结技追加伤害时，给目标施加【猎魔诅咒】：受到最终伤害提升10%，持续2回合',
    config: {},
  },
  {
    skillId: '4102020163',
    kind: 'h1020201-awk3',
    requires: ['{0}的系数提升至20%'],
    evidence: '【猎魔诅咒】的系数提升至20%',
    config: {},
  },
  {
    skillId: '312020174',
    kind: 'h1020201-m4',
    requires: ['普攻/绝招后，自身下一次终结技伤害提升15%'],
    evidence: '普攻/绝招后，自身下一次终结技伤害提升15%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '312020175',
    kind: 'h1020201-m5',
    requires: ['释放终结技时，额外造成目标3%最大生命的伤害'],
    evidence: '释放终结技时，额外造成目标3%最大生命的伤害',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h1020201-ignore-def': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: IGNORE_DEF_ID,
      statType: 'ignore-defense',
      actionType: 'ultimate',
      magnitude: 0.10,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3102020111',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { ultIgnoreDef: 0.10 };
  },

  'h1020201-dark-heart': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const threshold = hasSkill(unit, '4102020161') ? 600 : 350;
      const mult = hasSkill(unit, '4102020161') ? 0.40 : 0.20;
      const curseMag = hasSkill(unit, '4102020163') ? -0.20 : -0.10;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const round = Number(state?.round ?? 1);
      const ignoreDef = effectiveIgnoreDefense(unit, 'ultimate');

      for (const enemy of enemyBackRow(state, unit.team)) {
        if ((enemy.energy || 0) >= threshold) continue;
        dealBonusDamage(unit, enemy, effectiveAttack(unit) * mult, state, {
          actionId,
          isTrueDamage: false,
          canCrit: true,
          ignoreDefense: ignoreDef,
        });
        if (enemy.alive && hasSkill(unit, '4102020162')) {
          applyControlOrDebuff(unit, enemy, {
            id: HUNTER_CURSE_ID,
            type: 'hunter-curse',
            statType: 'damage-reduction',
            magnitude: curseMag,
            duration: 2,
            maxStacks: 1,
            round,
            events: state?.events,
            actionId,
            abilityId: 4102020162,
          });
        }
      }
      return null;
    }, {});
    return { darkHeart: true };
  },

  'h1020201-fallen-ritual': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (!unit.alive) return false;
      if (!payload?.actor || payload.actor.team === unit.team) return false;
      if (payload?.actionType !== 'ultimate') return false;
      grantEnergy(unit, 1250);
      return null;
    }, { oncePerBattle: true });
    return { fallenRitual: 1250 };
  },

  'h1020201-awk1': () => ({ darkHeartUpgrade: { threshold: 600, mult: 0.40 } }),
  'h1020201-awk2': () => ({ hunterCurse: -0.10 }),
  'h1020201-awk3': () => ({ hunterCurse: -0.20 }),

  'h1020201-m4': ({ unit }) => {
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
        sourceSkill: '312020174',
      }, { maxStacks: 1, stacksToAdd: 1, round });
      return null;
    }, {});
    return { m4NextUlt: 0.15 };
  },

  'h1020201-m5': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      if (!targetIds.size) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      for (const enemy of livingEnemies(state, unit.team)) {
        if (!targetIds.has(enemy.id)) continue;
        dealBonusDamage(unit, enemy, effectiveMaxHp(enemy) * 0.03, state, {
          actionId,
          isTrueDamage: true,
          canCrit: false,
        });
      }
      return null;
    }, {});
    return { m5PercentMaxHp: 0.03 };
  },
};
