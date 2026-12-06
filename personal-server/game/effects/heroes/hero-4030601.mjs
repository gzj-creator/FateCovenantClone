/**
 * Hero 4030601 — 灵珑 (Linglong, Quality 50 SSR)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (112 【羽】, 113 【囚】, 114 【笼中雀】).
 */

import {
  PROPRIETARY_HOOKS,
  applyControlOrDebuff,
  bumpCounter,
  dealBonusDamage,
  effectiveAttack,
  effectiveMaxHp,
  hasModifier,
  hasSkill,
  healUnit,
  isFrontLoc,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  proprietaryOf,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 4030601;
export const HERO_NAME = '灵珑';

const CONDENSE_WIND_DR_ID = 'h4030601-condense-wind-dr';
const FEATHER_BUFF_ID = 'h4030601-feather';
const IMPRISON_ID = 'h4030601-imprison';
const CAGED_BIRD_ID = 'h4030601-caged-bird';
const MASTERY4_NEXT_DR_ID = 'h4030601-mastery4-next-dr';

function isCaged(target) {
  return hasModifier(target?.debuffs, CAGED_BIRD_ID);
}

function applyCagedBird(caster, target, state, actionId) {
  if (!target?.alive) return null;
  const round = Number.isFinite(Number(state?.round)) ? Number(state.round) : null;
  // Feature 114 【笼中雀】: 无法行动（无法进行普攻/绝招、终结技等一切动作行为）。处于【笼中雀】状态时无法被叠加【囚】
  const applied = applyControlOrDebuff(caster, target, {
    id: CAGED_BIRD_ID,
    type: 'caged-bird',
    statusType: 'caged-bird',
    duration: 1,
    preventAction: true,
    round,
    events: state?.events,
    actionId,
    abilityId: 2403060113,
  });
  // 4403060162 非凡觉醒2: 受到【笼中雀】时还会立即损失自身7%最大生命值的真实伤害（不超过灵珑最大生命值的10%）
  if (applied && hasSkill(caster, '4403060162') && target.alive) {
    const dmg = Math.min(effectiveMaxHp(target) * 0.07, effectiveMaxHp(caster) * 0.10);
    dealBonusDamage(caster, target, dmg, state, {
      actionId,
      isTrueDamage: true,
      canCrit: false,
      isStatusTick: true,
    });
  }
  return applied;
}

function triggerImprisonVanished(caster, enemy, state, actionId) {
  if (!caster?.alive || !enemy?.alive) return;
  if (!hasSkill(caster, '4403060161')) return;
  const rand = state?.random ?? Math.random;
  // 4403060161 非凡觉醒1: 敌方全体任意目标身上的【囚】消失时，50%概率陷入【笼中雀】，无法行动，持续1回合
  if (rand() < 0.50) {
    applyCagedBird(caster, enemy, state, actionId);
  }
}

function scanVanishedImprisons(caster, state, actionId) {
  const prop = proprietaryOf(caster);
  const tracked = prop.h4030601TrackedImprison;
  if (!tracked || !tracked.size) return;
  for (const enemyId of [...tracked]) {
    const enemy = (state?.allUnits ?? []).find(u => u.id === enemyId);
    if (!enemy || !enemy.alive) {
      tracked.delete(enemyId);
      continue;
    }
    if (!hasModifier(enemy.debuffs, IMPRISON_ID)) {
      tracked.delete(enemyId);
      triggerImprisonVanished(caster, enemy, state, actionId);
    }
  }
}

function ensureForestFairyHooks(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h4030601FairyRegistered) return;
  prop.h4030601FairyRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
    if (!unit.alive) return false;
    const round = Number(payload?.round ?? state?.round ?? 1);
    const myRatio = unit.hp / effectiveMaxHp(unit);
    const hasAw3 = hasSkill(unit, '4403060163') && round <= 2;

    for (const ally of livingTeam(state, unit.team)) {
      if (!isFrontLoc(ally.loc)) continue;
      const allyRatio = ally.hp / effectiveMaxHp(ally);
      // Feature 112 【羽】: 若自身生命百分比低于灵珑，则提升10%最终伤害减免；若自身生命百分比高于等于灵珑，则提升10%的最终暴击率，持续到回合结束
      const statModifiers = allyRatio < myRatio
        ? { 'damage-reduction': 0.10 }
        : { 'crit-rate': 0.10 };
      if (hasAw3) {
        // 4403060163 非凡觉醒3: 前2回合，携带【羽】的冒险者将额外提升30%暴击率和10%无视防御
        statModifiers['crit-rate'] = (statModifiers['crit-rate'] || 0) + 0.30;
        statModifiers['ignore-defense'] = (statModifiers['ignore-defense'] || 0) + 0.10;
      }
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: FEATHER_BUFF_ID,
        type: 'feather',
        statModifiers,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '3403060131',
      }, { maxStacks: 1, stacksToAdd: 1, round });
    }
    return null;
  }, {});

  registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
    for (const ally of state?.allUnits ?? []) {
      if (ally.team === unit.team) removeModifierById(ally.buffs, FEATHER_BUFF_ID, unit.id);
    }
    return null;
  }, {});
}

function ensureImprisonHooks(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h4030601ImprisonRegistered) return;
  prop.h4030601ImprisonRegistered = true;

  // 3403060151 鸣亮歌喉: 在场时，敌方全体任意目标每被己方普攻/绝招或者终结技累计命中3次都将被附加【囚】
  registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
    if (!unit.alive || !hasSkill(unit, '3403060151')) return false;
    const actor = payload?.actor;
    const target = payload?.target;
    if (!actor || actor.team !== unit.team) return false;
    if (!target?.alive || target.team === unit.team) return false;
    if (payload?.harm?.dodged || payload?.harm?.isStatusTick) return false;
    if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
    // Feature 114: 处于【笼中雀】状态时无法被叠加【囚】
    if (isCaged(target)) return false;

    const hitKey = `h4030601:hits:${target.id}`;
    const count = bumpCounter(unit, hitKey, 1);
    if (count % 3 !== 0) return null;

    const round = Number.isFinite(Number(state?.round)) ? Number(state.round) : null;
    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    // Feature 113 【囚】: 终结技伤害降低50%，持续2回合，释放终结技后消失
    const applied = applyControlOrDebuff(unit, target, {
      id: IMPRISON_ID,
      type: 'imprison-ult-down',
      statusType: 'imprison-ult-down',
      duration: 2,
      statType: 'damage-bonus',
      actionType: 'ultimate',
      magnitude: -0.50,
      round,
      events: state?.events,
      actionId,
      abilityId: 3403060151,
    });
    if (applied) {
      prop.h4030601TrackedImprison ??= new Set();
      prop.h4030601TrackedImprison.add(target.id);
    }
    return null;
  }, {});

  // 【囚】释放终结技后消失 + 检测被驱散/消失
  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    const actor = payload?.actor;
    if (actor && actor.team !== unit.team && payload?.actionType === 'ultimate' && hasModifier(actor.debuffs, IMPRISON_ID)) {
      removeModifierById(actor.debuffs, IMPRISON_ID);
      prop.h4030601TrackedImprison?.delete(actor.id);
      triggerImprisonVanished(unit, actor, state, actionId);
    }
    scanVanishedImprisons(unit, state, actionId);
    return null;
  }, {});

  registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
    scanVanishedImprisons(unit, state, 0);
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2403060113',
    name: '翩翩起舞',
    type: 'Ultimate',
    description: '对敌方一列目标造成166%的物理伤害，有20%概率使目标陷入{0}，持续1回合，并吸收每个目标最大生命值5%的生命（不超过自身最大生命值的10%）',
    ability: { tid: 2403060113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2403060113, type_des: 3, show_name: 602500713, skill_icon: 'Icon_Skill_linglong_n1.png', text: 601501078, detail_text: 0, feature: [114] },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit',
      target: { targetType: 'enemy-column' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 1.66, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3403060111',
    name: '凝风',
    type: 'Passive',
    description: '进入战斗后，自身获得10%伤害减免',
    ability: { tid: 3403060111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403060111, type_des: 2, show_name: 602500959, skill_icon: 'Icon_Skill_linglong_b1.png', text: 601502225, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3403060131',
    name: '林中仙子',
    type: 'Passive',
    description: '回合开始时，为我方前排冒险者附加{0}',
    ability: { tid: 3403060131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403060131, type_des: 2, show_name: 602500961, skill_icon: 'Icon_Skill_linglong_b3.png', text: 601502227, detail_text: 0, feature: [112] },
    effectType: 'stat-modifier',
    targetType: 'front-row-allies',
  }),
  makeCatalogSkill({
    id: '3403060151',
    name: '鸣亮歌喉',
    type: 'Passive',
    description: '在场时，敌方全体任意目标每被己方普攻/绝招或者终结技累计命中3次都将被附加{0}',
    ability: { tid: 3403060151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403060151, type_des: 2, show_name: 602500963, skill_icon: 'Icon_Skill_linglong_b5.png', text: 601502229, detail_text: 0, feature: [113] },
    effectType: 'status',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4403060161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '敌方全体任意目标身上的{0}消失时，50%概率陷入{1}，无法行动，持续1回合。\\n每次释放终结技时，额外对技能目标造成200%真实伤害，若目标处于{1}则改为造成300%真实伤害',
    ability: { tid: 4403060161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403060161, type_des: 4, show_name: 602501168, skill_icon: 'Icon_Skill_juexing.png', text: 601503135, detail_text: 0, feature: [113, 114] },
    effectType: 'damage',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4403060162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '受到{0}时还会立即损失自身7%最大生命值的真实伤害（不超过灵珑最大生命值的10%）',
    ability: { tid: 4403060162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403060162, type_des: 4, show_name: 602501169, skill_icon: 'Icon_Skill_juexing.png', text: 601503136, detail_text: 0, feature: [114] },
    effectType: 'damage',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4403060163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '前2回合，携带{0}的冒险者将额外提升30%暴击率和10%无视防御',
    ability: { tid: 4403060163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403060163, type_des: 4, show_name: 602501170, skill_icon: 'Icon_Skill_juexing.png', text: 601503137, detail_text: 0, feature: [112] },
    effectType: 'stat-modifier',
    targetType: 'front-row-allies',
  }),
  makeCatalogSkill({
    id: '343060171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 343060171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343060171, type_des: 9, show_name: 6503402, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400276, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '343060172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 343060172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343060172, type_des: 9, show_name: 6503403, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400277, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '343060173',
    name: '闪光翼击',
    type: 'Mastery',
    description: '进入战斗后，异常状态命中和异常状态抗性提升10%',
    ability: { tid: 343060173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343060173, type_des: 9, show_name: 6503404, skill_icon: 'mastery_skill_gold_01.png', text: 604400278, detail_text: 0, feature: [] },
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
    id: '343060174',
    name: '涅槃流转',
    type: 'Mastery',
    description: '普攻/绝招后，自身下一次受到伤害降低15%',
    ability: { tid: 343060174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343060174, type_des: 9, show_name: 6503405, skill_icon: 'mastery_skill_gold_02.png', text: 604400279, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '343060175',
    name: '焚金羽翼',
    type: 'Mastery',
    description: '前3回合，受到最终伤害降低8%，第3回合结束时回复自身5%的最大生命值',
    ability: { tid: 343060175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343060175, type_des: 9, show_name: 6503406, skill_icon: 'mastery_skill_gold_03.png', text: 604400280, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }],
    triggers: [
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 3, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }, priority: 0 },
      { triggerType: 'on-round-end', condition: null, conditionKey: 'round-3', cooldown: 0, maxTriggers: 0, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05 }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }, priority: 0 },
    ],
  }),
  makeCatalogSkill({
    id: '6910001048',
    name: '',
    type: 'Passive',
    description: '',
    ability: { tid: 6910001048, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: null,
    status: 'MetadataOnly',
    category: 'metadata fallback',
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
];

export const RULES = [
  {
    skillId: '2403060113',
    kind: 'h4030601-ultimate-dance',
    requires: ['对敌方一列目标造成166%的物理伤害', '并吸收每个目标最大生命值5%的生命（不超过自身最大生命值的10%）'],
    evidence: '对敌方一列目标造成166%的物理伤害，有20%概率使目标陷入【笼中雀】，持续1回合，并吸收每个目标最大生命值5%的生命（不超过自身最大生命值的10%）',
    config: {},
  },
  {
    skillId: '3403060111',
    kind: 'h4030601-condense-wind',
    requires: ['进入战斗后，自身获得10%伤害减免'],
    evidence: '进入战斗后，自身获得10%伤害减免',
    config: {},
  },
  {
    skillId: '3403060131',
    kind: 'h4030601-forest-fairy',
    requires: ['回合开始时，为我方前排冒险者附加'],
    evidence: '回合开始时，为我方前排冒险者附加【羽】',
    config: {},
  },
  {
    skillId: '3403060151',
    kind: 'h4030601-imprison-engine',
    requires: ['在场时，敌方全体任意目标每被己方普攻/绝招或者终结技累计命中3次都将被附加'],
    evidence: '在场时，敌方全体任意目标每被己方普攻/绝招或者终结技累计命中3次都将被附加【囚】',
    config: {},
  },
  {
    skillId: '4403060161',
    kind: 'h4030601-imprison-engine',
    requires: ['消失时，50%概率陷入', '每次释放终结技时，额外对技能目标造成200%真实伤害'],
    evidence: '敌方全体任意目标身上的【囚】消失时，50%概率陷入【笼中雀】，无法行动，持续1回合。每次释放终结技时，额外对技能目标造成200%真实伤害，若目标处于【笼中雀】则改为造成300%真实伤害',
    config: {},
  },
  {
    skillId: '4403060162',
    kind: 'h4030601-awakening-2',
    requires: ['时还会立即损失自身7%最大生命值的真实伤害（不超过灵珑最大生命值的10%）'],
    evidence: '受到【笼中雀】时还会立即损失自身7%最大生命值的真实伤害（不超过灵珑最大生命值的10%）',
    config: {},
  },
  {
    skillId: '4403060163',
    kind: 'h4030601-forest-fairy',
    requires: ['前2回合，携带', '的冒险者将额外提升30%暴击率和10%无视防御'],
    evidence: '前2回合，携带【羽】的冒险者将额外提升30%暴击率和10%无视防御',
    config: {},
  },
  {
    skillId: '343060174',
    kind: 'h4030601-mastery4-next-dr',
    requires: ['普攻/绝招后，自身下一次受到伤害降低15%'],
    evidence: '普攻/绝招后，自身下一次受到伤害降低15%',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h4030601-ultimate-dance': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || Number(payload?.skill?.id) !== 2403060113) return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      if (!targetIds.size) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const rand = state?.random ?? Math.random;
      const siphonCap = effectiveMaxHp(unit) * 0.10;
      const hasAw1 = hasSkill(unit, '4403060161');

      for (const enemy of livingEnemies(state, unit.team)) {
        if (!targetIds.has(enemy.id)) continue;
        const alreadyCaged = isCaged(enemy);

        // 4403060161 非凡觉醒1: 每次释放终结技时，额外对技能目标造成200%真实伤害，若目标处于【笼中雀】则改为造成300%真实伤害
        if (hasAw1) {
          const mult = alreadyCaged ? 3.0 : 2.0;
          dealBonusDamage(unit, enemy, effectiveAttack(unit) * mult, state, {
            actionId,
            isTrueDamage: true,
            canCrit: false,
            isStatusTick: true,
          });
        }

        // 吸收每个目标最大生命值5%的生命（不超过自身最大生命值的10%）
        const siphon = Math.min(effectiveMaxHp(enemy) * 0.05, siphonCap);
        if (enemy.alive) {
          dealBonusDamage(unit, enemy, siphon, state, {
            actionId,
            isTrueDamage: true,
            canCrit: false,
            isStatusTick: true,
          });
        }
        if (unit.alive) {
          healUnit(unit, unit, siphon, state, { actionId });
        }

        // 有20%概率使目标陷入【笼中雀】，持续1回合
        if (enemy.alive && rand() < 0.20) {
          applyCagedBird(unit, enemy, state, actionId);
        }
      }
      return null;
    }, {});
    return { ultimateDance: true };
  },

  'h4030601-condense-wind': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: CONDENSE_WIND_DR_ID,
      statType: 'damage-reduction',
      magnitude: 0.10,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3403060111',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { condenseWind: true };
  },

  'h4030601-forest-fairy': ({ unit }) => {
    ensureForestFairyHooks(unit);
    return { forestFairy: true };
  },

  'h4030601-imprison-engine': ({ unit }) => {
    ensureImprisonHooks(unit);
    return { imprisonEngine: true };
  },

  'h4030601-awakening-2': () => ({ awakening2: true }),

  'h4030601-mastery4-next-dr': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: MASTERY4_NEXT_DR_ID,
        statType: 'damage-reduction',
        magnitude: 0.15,
        durationType: 'trigger-count',
        remainingTriggers: 1,
        trigger: 'damage-taken',
        source: unit.id,
        sourceSkill: '343060174',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
      return null;
    }, {});
    return { mastery4NextDr: true };
  },
};
