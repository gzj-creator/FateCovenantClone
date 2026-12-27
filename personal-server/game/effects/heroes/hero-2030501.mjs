/**
 * Hero 2030501 — 魅影莱娅 (Meiying Laiya, Quality 50 SSR, Camp 2 古域, Profession 2 冲锋)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (10 【追杀】, 39 【恍惚】).
 */

import {
  PROPRIETARY_HOOKS,
  dealBonusDamage,
  reportTriggeredHits,
  effectiveAttack,
  effectiveDamageBonus,
  effectiveMaxHp,
  enemyPriorityFrontRow,
  hasModifier,
  hasSkill,
  livingEnemies,
  makeCatalogSkill,
  proprietaryOf,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 2030501;
export const HERO_NAME = '魅影莱娅';

const ZHUISHA_ID = 'h2030501-zhuisha';
const ZHUISHA_CRIT_ID = 'h2030501-zhuisha-crit';
const ZHUISHA_DR_ID = 'h2030501-zhuisha-dr';
const HUANGHU_ID = 'h2030501-huanghu';
const HUANGHU_VS_SELF_ID = 'h2030501-huanghu-vs-self';
const MASTERY5_CRIT_ID = 'h2030501-mastery5-crit';

function zhuishaStacks(unit) {
  const entry = unit?.buffs?.find(b => b.id === ZHUISHA_ID);
  return entry ? Math.max(0, Number(entry.stacks ?? 0)) : 0;
}

function syncZhuishaBuffs(unit, state) {
  if (!unit) return;
  const stacks = zhuishaStacks(unit);
  const round = Number(state?.round ?? 1);
  if (stacks > 0) {
    unit.buffs ??= [];
    if (hasSkill(unit, '3203050111')) {
      upsertModifier(unit.buffs, {
        id: ZHUISHA_CRIT_ID,
        statType: 'crit-rate',
        magnitude: Math.min(3, stacks) * 0.15,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '3203050111',
      }, { maxStacks: 1, stacksToAdd: 1, round });
    }
    if (hasSkill(unit, '3203050151')) {
      upsertModifier(unit.buffs, {
        id: ZHUISHA_DR_ID,
        statType: 'damage-reduction',
        magnitude: 0.30,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '3203050151',
      }, { maxStacks: 1, stacksToAdd: 1, round });
    }
  } else {
    removeModifierById(unit.buffs, ZHUISHA_CRIT_ID, unit.id);
    removeModifierById(unit.buffs, ZHUISHA_DR_ID, unit.id);
  }
}

function addZhuishaStacks(unit, count, state, sourceSkill = '2203050113') {
  if (!unit?.alive || !(count > 0)) return;
  unit.buffs ??= [];
  upsertModifier(unit.buffs, {
    id: ZHUISHA_ID,
    type: 'pursuit',
    dispellable: true,
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    source: unit.id,
    sourceSkill,
  }, { maxStacks: 99, stacksToAdd: count, round: Number(state?.round ?? 1) });
  syncZhuishaBuffs(unit, state);
}

function ensureZhuishaHooks(unit) {
  const p = proprietaryOf(unit);
  if (p.h2030501ZhuishaHooked) return;
  p.h2030501ZhuishaHooked = true;

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    if (!unit.alive) return false;
    const actor = payload?.actor;
    if (!actor || actor.team !== unit.team || payload?.actionType !== 'attack') return false;
    const entry = unit.buffs?.find(b => b.id === ZHUISHA_ID);
    if (!entry || !(entry.stacks > 0)) return false;

    const enemies = livingEnemies(state, unit.team);
    if (!enemies.length) return false;
    const targetIds = new Set(state?.actionContext?.targetIds ?? []);
    const target = enemies.find(e => targetIds.has(e.id)) ?? enemyPriorityFrontRow(state, unit.team)[0];
    if (!target?.alive) return false;

    entry.stacks -= 1;
    if (entry.stacks <= 0) removeModifierById(unit.buffs, ZHUISHA_ID, unit.id);
    syncZhuishaBuffs(unit, state);

    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    const start = state.events?.length;
    const atkRatio = hasSkill(unit, '4203050162') ? 0.90 : 0.60;
    const rawAttackDmg = effectiveAttack(unit) * atkRatio * (1 + effectiveDamageBonus(unit));
    dealBonusDamage(unit, target, rawAttackDmg, state, {
      actionId,
      isTrueDamage: false,
      canCrit: true,
    });

    if (hasSkill(unit, '4203050163') && target.alive) {
      const hpBonusDmg = Math.min(effectiveMaxHp(target) * 0.10, effectiveMaxHp(unit) * 0.15);
      dealBonusDamage(unit, target, hpBonusDmg, state, {
        actionId,
        parentAimId: target.id,
        isTrueDamage: false,
        ignoreDefense: 1,
        canCrit: false,
      });
    }
    reportTriggeredHits(state, unit, start, 6203050101);
    return null;
  }, {});

  registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
    syncZhuishaBuffs(unit, state);
    return null;
  }, {});

  registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
    syncZhuishaBuffs(unit, state);
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2203050113',
    name: '轰鸣奔袭',
    type: 'Ultimate',
    description: '对前方单体目标造成248%的物理伤害，并为自身施加3层{0}',
    ability: { tid: 2203050113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2203050113, type_des: 3, show_name: 602500686, skill_icon: 'Icon_Skill_LaiYa_n1.png', text: 601501048, detail_text: 0 },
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
    id: '3203050111',
    name: '疾速追杀',
    type: 'Passive',
    description: '每层{0}提供15%的最终暴击率，最多提升45%',
    ability: { tid: 3203050111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203050111, type_des: 2, show_name: 602500874, skill_icon: 'Icon_Skill_LaiYa_b1.png', text: 601502130, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3203050131',
    name: '怒道狂飙',
    type: 'Passive',
    description: '释放终结技时，给目标附加{0}',
    ability: { tid: 3203050131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203050131, type_des: 2, show_name: 602500876, skill_icon: 'Icon_Skill_LaiYa_b3.png', text: 601502132, detail_text: 0 },
    effectType: 'status',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '3203050151',
    name: '飞车领袖',
    type: 'Passive',
    description: '处于{0}状态时，受到最终伤害降低30%',
    ability: { tid: 3203050151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203050151, type_des: 2, show_name: 602500878, skill_icon: 'Icon_Skill_LaiYa_b5.png', text: 601502134, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4203050161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}状态下的敌人降低25%最终伤害加成',
    ability: { tid: 4203050161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203050161, type_des: 4, show_name: 602501093, skill_icon: 'Icon_Skill_juexing.png', text: 601503078, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '4203050162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}造成的追击伤害提升至90%',
    ability: { tid: 4203050162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203050162, type_des: 4, show_name: 602501094, skill_icon: 'Icon_Skill_juexing.png', text: 601503079, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4203050163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}造成的追击附加最大生命值10%的伤害（不超过施法者最大生命值的15%）',
    ability: { tid: 4203050163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203050163, type_des: 4, show_name: 602501095, skill_icon: 'Icon_Skill_juexing.png', text: 601503080, detail_text: 0 },
    effectType: 'damage',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '323050171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 323050171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323050171, type_des: 9, show_name: 6503191, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400091, detail_text: 0 },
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
    }],
  }),
  makeCatalogSkill({
    id: '323050172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 323050172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323050172, type_des: 9, show_name: 6503192, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400092, detail_text: 0 },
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
    }],
  }),
  makeCatalogSkill({
    id: '323050173',
    name: '弱点洞悉',
    type: 'Mastery',
    description: '进入战斗后，无视防御提升5%和命中率提升10%',
    ability: { tid: 323050173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323050173, type_des: 9, show_name: 6503193, skill_icon: 'mastery_skill_gold_01.png', text: 604400093, detail_text: 0 },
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
      },
      {
        triggerType: 'on-round-start',
        condition: null,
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
      },
    ],
  }),
  makeCatalogSkill({
    id: '323050174',
    name: '加速节奏',
    type: 'Mastery',
    category: 'Metadata only',
    description: '普攻/绝招时，30%概率为自身施加1层【追杀】，持续2回合',
    ability: { tid: 323050174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323050174, type_des: 9, show_name: 6503194, skill_icon: 'mastery_skill_gold_02.png', text: 604400094, detail_text: 0 },
    effectType: 'status',
    targetType: 'single',
    effects: [{
      target: { targetType: 'single' },
      effect: { type: 'status', statusType: 'pursuit', duration: 2, maxStacks: 1, dispellable: true, unique: false },
      duration: { durationType: 'timed', rounds: 2 },
      chance: 0.3,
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
          target: { targetType: 'single' },
          effect: { type: 'status', statusType: 'pursuit', duration: 2, maxStacks: 1, dispellable: true, unique: false },
          duration: { durationType: 'timed', rounds: 2 },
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
          target: { targetType: 'single' },
          effect: { type: 'status', statusType: 'pursuit', duration: 2, maxStacks: 1, dispellable: true, unique: false },
          duration: { durationType: 'timed', rounds: 2 },
          chance: 0.3,
        },
        priority: 0,
        chance: 0.3,
      },
    ],
  }),
  makeCatalogSkill({
    id: '323050175',
    name: '无情碾压',
    type: 'Mastery',
    description: '前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    ability: { tid: 323050175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323050175, type_des: 9, show_name: 6503195, skill_icon: 'mastery_skill_gold_03.png', text: 604400095, detail_text: 0 },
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
    skillId: '2203050113',
    kind: 'h2030501-ultimate-pursuit',
    requires: ['对前方单体目标造成248%的物理伤害，并为自身施加3层'],
    evidence: '对前方单体目标造成248%的物理伤害，并为自身施加3层【追杀】（我方单位普攻/绝招时，追击并造成攻击力60%的伤害，消耗1层追杀，持续2回合）',
    config: {},
  },
  {
    skillId: '3203050111',
    kind: 'h2030501-pursuit-passive',
    requires: ['提供15%的最终暴击率，最多提升45%'],
    evidence: '每层【追杀】提供15%的最终暴击率，最多提升45%',
    config: { kind: 'crit' },
  },
  {
    skillId: '3203050131',
    kind: 'h2030501-trance',
    requires: ['释放终结技时，给目标附加'],
    evidence: '释放终结技时，给目标附加【恍惚】（对施法者造成的伤害降低30%，持续到战斗结束）',
    config: {},
  },
  {
    skillId: '3203050151',
    kind: 'h2030501-pursuit-passive',
    requires: ['状态时，受到最终伤害降低30%'],
    evidence: '处于【追杀】状态时，受到最终伤害降低30%',
    config: { kind: 'dr' },
  },
  {
    skillId: '4203050161',
    kind: 'h2030501-awakening',
    requires: ['状态下的敌人降低25%最终伤害加成'],
    evidence: '【恍惚】状态下的敌人降低25%最终伤害加成',
    config: { tier: 1 },
  },
  {
    skillId: '4203050162',
    kind: 'h2030501-awakening',
    requires: ['造成的追击伤害提升至90%'],
    evidence: '【追杀】造成的追击伤害提升至90%',
    config: { tier: 2 },
  },
  {
    skillId: '4203050163',
    kind: 'h2030501-awakening',
    requires: ['造成的追击附加最大生命值10%的伤害（不超过施法者最大生命值的15%）'],
    evidence: '【追杀】造成的追击附加最大生命值10%的伤害（不超过施法者最大生命值的15%）',
    config: { tier: 3 },
  },
  {
    skillId: '323050174',
    kind: 'h2030501-mastery4-pursuit',
    requires: ['普攻/绝招时，30%概率为自身施加1层【追杀】，持续2回合'],
    evidence: '普攻/绝招时，30%概率为自身施加1层【追杀】，持续2回合',
    config: { replaceTriggers: true },
  },
  {
    skillId: '323050175',
    kind: 'h2030501-mastery5-first3-ult',
    requires: ['前3次释放终结技，额外附加15%的暴击率和20%暴击伤害'],
    evidence: '前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h2030501-ultimate-pursuit': ({ unit }) => {
    ensureZhuishaHooks(unit);
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || Number(payload?.skill?.id) !== 2203050113 || !unit.alive) return false;
      addZhuishaStacks(unit, 3, state, '2203050113');
      return null;
    }, {});
    return { ultimatePursuit: 3 };
  },

  'h2030501-pursuit-passive': ({ unit, rule }) => {
    ensureZhuishaHooks(unit);
    return { pursuitPassive: rule.config?.kind ?? true };
  },

  'h2030501-trance': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const hasAw1 = hasSkill(unit, '4203050161');
      const round = Number(state?.round ?? 1);
      for (const enemy of livingEnemies(state, unit.team)) {
        if (targetIds.size && !targetIds.has(enemy.id)) continue;
        enemy.debuffs ??= [];
        upsertModifier(enemy.debuffs, {
          id: HUANGHU_ID,
          type: HUANGHU_ID,
          durationType: 'permanent',
          ...(hasAw1 ? { statModifiers: { 'damage-bonus': -0.25 } } : {}),
          source: unit.id,
          sourceSkill: '3203050131',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }
      return null;
    }, {});

    // 【恍惚】: 对施法者造成的伤害降低30%，持续到战斗结束
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      const actor = payload?.actor;
      if (!unit.alive || !actor || actor.team === unit.team) return false;
      if (!hasModifier(actor.debuffs, HUANGHU_ID)) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: HUANGHU_VS_SELF_ID,
        statType: 'damage-reduction',
        magnitude: 0.30,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '3203050131',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      const actor = payload?.actor;
      if (!actor || actor.team === unit.team) return false;
      removeModifierById(unit.buffs, HUANGHU_VS_SELF_ID, unit.id);
      return null;
    }, {});

    return { trance: true };
  },

  'h2030501-awakening': ({ rule }) => ({ awakeningTier: Number(rule.config?.tier ?? 1) }),

  'h2030501-mastery4-pursuit': ({ unit }) => {
    ensureZhuishaHooks(unit);
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack' || !unit.alive) return false;
      const rand = state?.random ? state.random() : 0.5;
      if (rand < 0.30) {
        addZhuishaStacks(unit, 1, state, '323050174');
      }
      return null;
    }, {});
    return { mastery4PursuitChance: 0.30 };
  },

  'h2030501-mastery5-first3-ult': ({ unit }) => {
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
        sourceSkill: '323050175',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, { maxPerBattle: 3 });
    return { mastery5First3Ult: true };
  },
};
