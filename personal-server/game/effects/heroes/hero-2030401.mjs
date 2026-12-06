/**
 * Hero 2030401 — 神拳汉娜 (Shenquan Hanna, Quality 50 SSR, Camp 2 古域, Profession 2 冲锋)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes.
 */

import {
  PROPRIETARY_HOOKS,
  grantEnergy,
  hasSkill,
  livingEnemies,
  makeCatalogSkill,
  registerHook,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 2030401;
export const HERO_NAME = '神拳汉娜';

const ROUND1_BUFF_ID = 'h2030401-round1';
const ULT_CRIT_BUFF_ID = 'h2030401-ult-crit';
const NORMAL_VULN_ID = 'h2030401-normal-vuln';
const AW2_HEAL_CUT_ID = 'h2030401-aw2-heal-cut';
const AW3_PIERCE_ID = 'h2030401-aw3-pierce';
const MASTERY5_CRIT_ID = 'h2030401-mastery5-crit';

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2203040113',
    name: '欧拉圣拳',
    type: 'Ultimate',
    description: '对前方单体目标，造成248%的物理伤害，并有100%/70%/60%的概率对目标追加普攻/绝招，最多触发3次',
    ability: { tid: 2203040113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2203040113, type_des: 3, show_name: 602500666, skill_icon: 'Icon_Skill_hanna_n1.png', text: 601501029, detail_text: 0 },
    effectType: 'damage',
    targetType: 'single',
    energyCost: 1000,
    effects: [{
      target: { targetType: 'single' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 2.48, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3203040111',
    name: '愤怒先攻',
    type: 'Passive',
    description: '首回合额外获得30%最终暴击率和20%伤害提升',
    ability: { tid: 3203040111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203040111, type_des: 2, show_name: 602500824, skill_icon: 'Icon_Skill_hanna_b1.png', text: 601502085, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3203040131',
    name: '爆裂拳浪',
    type: 'Passive',
    description: '释放终结技后提升10%暴击率和10%暴击伤害，最多叠加2层，持续到战斗结束',
    ability: { tid: 3203040131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203040131, type_des: 2, show_name: 602500826, skill_icon: 'Icon_Skill_hanna_b3.png', text: 601502087, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3203040151',
    name: '百裂拳法',
    type: 'Passive',
    description: '每次普攻/绝招使目标受到的最终伤害增加5%，最多增加至20%，持续到战斗结束',
    ability: { tid: 3203040151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203040151, type_des: 2, show_name: 602500828, skill_icon: 'Icon_Skill_hanna_b5.png', text: 601502089, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '4203040161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技最大追击次数提升至4次，有100%/80%/60%/40%概率追加1次普攻/绝招',
    ability: { tid: 4203040161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203040161, type_des: 4, show_name: 602501063, skill_icon: 'Icon_Skill_juexing.png', text: 601503054, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4203040162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技降低敌方75%治疗效果，持续2回合；终结技释放后回复自己200点能量值',
    ability: { tid: 4203040162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203040162, type_des: 4, show_name: 602501064, skill_icon: 'Icon_Skill_juexing.png', text: 601503055, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '4203040163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '普攻/绝招提升30%无视防御；每次普攻/绝招使目标受到最终伤害提升12.5%，最多提升至50%，持续到战斗结束',
    ability: { tid: 4203040163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203040163, type_des: 4, show_name: 602501065, skill_icon: 'Icon_Skill_juexing.png', text: 601503056, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '323040171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 323040171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323040171, type_des: 9, show_name: 6503186, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400086, detail_text: 0 },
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
    id: '323040172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 323040172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323040172, type_des: 9, show_name: 6503187, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400087, detail_text: 0 },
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
    id: '323040173',
    name: '弱点洞悉',
    type: 'Mastery',
    description: '进入战斗后，无视防御提升5%和命中率提升10%',
    ability: { tid: 323040173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323040173, type_des: 9, show_name: 6503188, skill_icon: 'mastery_skill_blue_01.png', text: 604400088, detail_text: 0 },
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
    id: '323040174',
    name: '会心一击',
    type: 'Mastery',
    description: '普攻/绝招时，额外附加5%的无视防御和5%的最终伤害',
    ability: { tid: 323040174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323040174, type_des: 9, show_name: 6503189, skill_icon: 'mastery_skill_blue_02.png', text: 604400089, detail_text: 0 },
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
    id: '323040175',
    name: '修罗之拳',
    type: 'Mastery',
    description: '前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    ability: { tid: 323040175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323040175, type_des: 9, show_name: 6503190, skill_icon: 'mastery_skill_blue_03.png', text: 604400090, detail_text: 0 },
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
    skillId: '2203040113',
    kind: 'h2030401-ultimate-combo',
    requires: ['对前方单体目标，造成248%的物理伤害，并有100%/70%/60%的概率对目标追加普攻/绝招，最多触发3次'],
    evidence: '对前方单体目标，造成248%的物理伤害，并有100%/70%/60%的概率对目标追加普攻/绝招，最多触发3次',
    config: {},
  },
  {
    skillId: '3203040111',
    kind: 'h2030401-round1-buff',
    requires: ['首回合额外获得30%最终暴击率和20%伤害提升'],
    evidence: '首回合额外获得30%最终暴击率和20%伤害提升',
    config: {},
  },
  {
    skillId: '3203040131',
    kind: 'h2030401-ult-stack',
    requires: ['释放终结技后提升10%暴击率和10%暴击伤害，最多叠加2层，持续到战斗结束'],
    evidence: '释放终结技后提升10%暴击率和10%暴击伤害，最多叠加2层，持续到战斗结束',
    config: {},
  },
  {
    skillId: '3203040151',
    kind: 'h2030401-normal-vuln',
    requires: ['每次普攻/绝招使目标受到的最终伤害增加5%，最多增加至20%，持续到战斗结束'],
    evidence: '每次普攻/绝招使目标受到的最终伤害增加5%，最多增加至20%，持续到战斗结束',
    config: {},
  },
  {
    skillId: '4203040161',
    kind: 'h2030401-aw1-combo',
    requires: ['终结技最大追击次数提升至4次，有100%/80%/60%/40%概率追加1次普攻/绝招'],
    evidence: '终结技最大追击次数提升至4次，有100%/80%/60%/40%概率追加1次普攻/绝招',
    config: {},
  },
  {
    skillId: '4203040162',
    kind: 'h2030401-aw2-ult',
    requires: ['终结技降低敌方75%治疗效果，持续2回合；终结技释放后回复自己200点能量值'],
    evidence: '终结技降低敌方75%治疗效果，持续2回合；终结技释放后回复自己200点能量值',
    config: {},
  },
  {
    skillId: '4203040163',
    kind: 'h2030401-aw3-normal',
    requires: ['普攻/绝招提升30%无视防御；每次普攻/绝招使目标受到最终伤害提升12.5%，最多提升至50%'],
    evidence: '普攻/绝招提升30%无视防御；每次普攻/绝招使目标受到最终伤害提升12.5%，最多提升至50%，持续到战斗结束',
    config: {},
  },
  {
    skillId: '323040175',
    kind: 'h2030401-mastery5-first3-ult',
    requires: ['前3次释放终结技，额外附加15%的暴击率和20%暴击伤害'],
    evidence: '前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h2030401-ultimate-combo': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || Number(payload?.skill?.id) !== 2203040113) return false;
      const round = Number(state?.round ?? 1);

      if (hasSkill(unit, '4203040162')) {
        const targetIds = new Set(state?.actionContext?.targetIds ?? []);
        for (const enemy of livingEnemies(state, unit.team)) {
          if (targetIds.size && !targetIds.has(enemy.id)) continue;
          enemy.debuffs ??= [];
          upsertModifier(enemy.debuffs, {
            id: AW2_HEAL_CUT_ID,
            statType: 'heal-received',
            magnitude: -0.75,
            durationType: 'timed',
            duration: 2,
            remainingRounds: 2,
            source: unit.id,
            sourceSkill: '4203040162',
          }, { maxStacks: 1, stacksToAdd: 1, round });
        }
        grantEnergy(unit, 200);
      }

      if (!unit.alive || !livingEnemies(state, unit.team).length) return null;

      const probs = hasSkill(unit, '4203040161')
        ? [1.0, 0.80, 0.60, 0.40]
        : [1.0, 0.70, 0.60];
      const actions = [];
      for (const prob of probs) {
        if (prob < 1 && (state?.random ? state.random() : 0.5) >= prob) break;
        actions.push({
          kind: 'extra-action',
          actorId: unit.id,
          action: 'attack',
          reason: 'h2030401-combo',
        });
      }
      return actions.length ? actions : null;
    }, {});
    return { ultimateCombo: true };
  },

  'h2030401-round1-buff': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (Number(payload?.round ?? state?.round) !== 1 || !unit.alive) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: ROUND1_BUFF_ID,
        statModifiers: { 'crit-rate': 0.30, 'damage-bonus': 0.20 },
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '3203040111',
      }, { maxStacks: 1, stacksToAdd: 1, round: 1 });
      return null;
    }, { oncePerBattle: true });
    return { round1Buff: true };
  },

  'h2030401-ult-stack': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate' || !unit.alive) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: ULT_CRIT_BUFF_ID,
        statModifiers: { 'crit-rate': 0.10, 'crit-damage': 0.10 },
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '3203040131',
      }, { maxStacks: 2, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    return { ultStackMax: 2 };
  },

  'h2030401-normal-vuln': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      const target = payload?.target;
      if (!target?.alive || payload?.harm?.dodged) return false;
      const perStack = hasSkill(unit, '4203040163') ? -0.125 : -0.05;
      target.debuffs ??= [];
      upsertModifier(target.debuffs, {
        id: NORMAL_VULN_ID,
        statType: 'damage-reduction',
        magnitude: perStack,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: hasSkill(unit, '4203040163') ? '4203040163' : '3203040151',
      }, { maxStacks: 4, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    return { normalVuln: true };
  },

  'h2030401-aw1-combo': () => ({ aw1Combo: 4 }),
  'h2030401-aw2-ult': () => ({ aw2HealCut: 0.75, aw2Energy: 200 }),

  'h2030401-aw3-normal': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: AW3_PIERCE_ID,
      statType: 'ignore-defense',
      actionType: 'attack',
      magnitude: 0.30,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '4203040163',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { aw3NormalIgnoreDefense: 0.30 };
  },

  'h2030401-mastery5-first3-ult': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: MASTERY5_CRIT_ID,
        actionType: 'ultimate',
        statModifiers: { 'crit-rate': 0.15, 'crit-damage': 0.20 },
        durationType: 'trigger-count',
        remainingTriggers: 1,
        trigger: 'ultimate',
        source: unit.id,
        sourceSkill: '323040175',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, { maxPerBattle: 3 });
    return { mastery5First3Ult: true };
  },
};
