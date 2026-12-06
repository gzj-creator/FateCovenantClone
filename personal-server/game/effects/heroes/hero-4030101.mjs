/**
 * Hero 4030101 — 梦语 (Dreamspeaker, Quality 50 SSR)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (46 【睡梦摇篮】).
 */

import {
  PROPRIETARY_HOOKS,
  bumpCounter,
  dispelDebuffs,
  effectiveAttack,
  effectiveMaxHp,
  hasSkill,
  healUnit,
  livingTeam,
  makeCatalogSkill,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 4030101;
export const HERO_NAME = '梦语';

const DREAM_GUARD_DR_ID = 'h4030101-dream-guard-dr';
const ENERGETIC_DMG_ID = 'h4030101-energetic-dmg';
const CRADLE_NEXT_DR_ID = 'h4030101-cradle-next-dr';
const CRADLE_HOT_ID = 'h4030101-cradle-hot';

function applySleepCradle(caster, target, state, actionId) {
  if (!target?.alive) return;
  const round = Number.isFinite(Number(state?.round)) ? Number(state.round) : null;
  target.buffs ??= [];
  // Feature 46 【睡梦摇篮】: 下1次受到伤害降低50%，每回合结束时回复目标攻击力30%的生命，持续2回合
  upsertModifier(target.buffs, {
    id: CRADLE_NEXT_DR_ID,
    statType: 'damage-reduction',
    magnitude: 0.50,
    durationType: 'trigger-count',
    remainingTriggers: 1,
    trigger: 'damage-taken',
    duration: 2,
    remainingRounds: 2,
    source: caster.id,
    sourceSkill: '3403010151',
  }, { maxStacks: 1, stacksToAdd: 1, round });

  upsertModifier(target.buffs, {
    id: CRADLE_HOT_ID,
    type: 'sleep-cradle',
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    source: caster.id,
    sourceSkill: '3403010151',
  }, { maxStacks: 1, stacksToAdd: 1, round });

  const prop = proprietaryOf(caster);
  prop.h4030101CradleTimers ??= new Map();
  prop.h4030101CradleTimers.set(target.id, 2);

  // 4403010162 非凡觉醒2: 【睡梦摇篮】立即恢复施法者攻击力60%的生命值
  if (hasSkill(caster, '4403010162')) {
    healUnit(caster, target, effectiveAttack(caster) * 0.60, state, { actionId });
  }
}

function ensureCradleHooks(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h4030101CradleRegistered) return;
  prop.h4030101CradleRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
    if (!unit.alive) return false;
    const target = payload?.target;
    if (!target?.alive || target.team !== unit.team) return false;
    if (target.hp >= effectiveMaxHp(target) * 0.5) return false;
    const onceKey = `h4030101:cradle-once:${target.id}`;
    if (readCounter(unit, onceKey) > 0) return false;
    bumpCounter(unit, onceKey, 1);
    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    applySleepCradle(unit, target, state, actionId);
    return null;
  }, {});

  registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
    const timers = prop.h4030101CradleTimers;
    if (!timers || !timers.size) return false;
    let ticked = false;
    for (const [targetId, remaining] of [...timers.entries()]) {
      const ally = (state?.allUnits ?? []).find(u => u.id === targetId);
      if (!ally?.alive || remaining <= 0) {
        timers.delete(targetId);
        if (ally) removeModifierById(ally.buffs, CRADLE_HOT_ID, unit.id);
        continue;
      }
      // 每回合结束时回复目标攻击力30%的生命，持续2回合
      healUnit(unit, ally, effectiveAttack(ally) * 0.30, state, { actionId: 0 });
      ticked = true;
      const next = remaining - 1;
      if (next <= 0) {
        timers.delete(targetId);
        removeModifierById(ally.buffs, CRADLE_HOT_ID, unit.id);
      } else {
        timers.set(targetId, next);
      }
    }
    return ticked ? null : false;
  }, {});
}

function ensureUltDispelHook(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h4030101UltDispelRegistered) return;
  prop.h4030101UltDispelRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
    const chance = hasSkill(unit, '4403010163') ? 0.90 : 0.45;
    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    const rand = state?.random ?? Math.random;
    for (const ally of livingTeam(state, unit.team)) {
      if (!ally.debuffs?.some(d => d.dispellable !== false)) continue;
      if (rand() < chance) {
        dispelDebuffs(ally, 1, { events: state?.events, actionId });
      }
    }
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2403010113',
    name: '睡饱饱喽',
    type: 'Ultimate',
    description: '为我方全体恢复攻击力42%的生命值（不超过自身最大生命值的30%），并提供12%的最终免伤和8%的最终抗暴率，持续2回合',
    ability: { tid: 2403010113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2403010113, type_des: 3, show_name: 602500709, skill_icon: 'Icon_Skill_yu_n1.png', text: 601501073, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'all-allies',
    energyCost: 1000,
    effects: [
      {
        target: { targetType: 'all-allies' },
        effect: { type: 'heal', healType: 'percent-attack', multiplier: 0.42, maxHealPercentActorMaxHp: 0.3 },
      },
      {
        target: { targetType: 'all-allies' },
        effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.12, isPercentage: true },
        duration: { durationType: 'timed', rounds: 2 },
        unique: true,
      },
      {
        target: { targetType: 'all-allies' },
        effect: { type: 'stat-modifier', statType: 'anti-crit', magnitude: 0.08, isPercentage: true },
        duration: { durationType: 'timed', rounds: 2 },
        unique: true,
      },
    ],
  }),
  makeCatalogSkill({
    id: '3403010111',
    name: '梦境守护',
    type: 'Passive',
    description: '释放终结技后，自身额外获得15%的伤害减免，持续2回合',
    ability: { tid: 3403010111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403010111, type_des: 2, show_name: 602500939, skill_icon: 'Icon_Skill_yu_b1.png', text: 601502200, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3403010131',
    name: '动力充沛',
    type: 'Passive',
    description: '终结技额外提高全体队友10%最终伤害加成，持续2回合',
    ability: { tid: 3403010131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403010131, type_des: 2, show_name: 602500941, skill_icon: 'Icon_Skill_yu_b3.png', text: 601502202, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '3403010151',
    name: '童年摇篮',
    type: 'Passive',
    description: '队友生命首次低于50%时对其释放{0}',
    ability: { tid: 3403010151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403010151, type_des: 2, show_name: 602500943, skill_icon: 'Icon_Skill_yu_b5.png', text: 601502204, detail_text: 0, feature: [46] },
    effectType: 'heal',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4403010161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '友方受到终结技治疗时，有45%概率驱散1个异常状态',
    ability: { tid: 4403010161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403010161, type_des: 4, show_name: 602501132, skill_icon: 'Icon_Skill_juexing.png', text: 601503120, detail_text: 0, feature: [] },
    effectType: 'dispel',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4403010162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}立即恢复施法者攻击力60%的生命值',
    ability: { tid: 4403010162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403010162, type_des: 4, show_name: 602501133, skill_icon: 'Icon_Skill_juexing.png', text: 601503121, detail_text: 0, feature: [46] },
    effectType: 'heal',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4403010163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '友方受到终结技治疗时，有90%概率驱散1个异常状态',
    ability: { tid: 4403010163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403010163, type_des: 4, show_name: 602501134, skill_icon: 'Icon_Skill_juexing.png', text: 601503122, detail_text: 0, feature: [] },
    effectType: 'dispel',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '343010171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 343010171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343010171, type_des: 9, show_name: 6503301, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400201, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '343010172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 343010172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343010172, type_des: 9, show_name: 6503302, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400202, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '343010173',
    name: '超群技艺',
    type: 'Mastery',
    description: '进入战斗后，异常状态命中和异常状态抗性提升10%',
    ability: { tid: 343010173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343010173, type_des: 9, show_name: 6503303, skill_icon: 'mastery_skill_yellow_01.png', text: 604400203, detail_text: 0, feature: [] },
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
    id: '343010174',
    name: '扶危定乱',
    type: 'Mastery',
    description: '普攻/绝招后，随机驱散1个友方的减益状态',
    ability: { tid: 343010174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343010174, type_des: 9, show_name: 6503304, skill_icon: 'mastery_skill_yellow_02.png', text: 604400204, detail_text: 0, feature: [] },
    effectType: 'dispel',
    targetType: 'random-ally',
    effects: [{ target: { targetType: 'random-ally' }, effect: { type: 'dispel', count: 1, removeType: 'debuff' }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }],
    triggers: [
      { triggerType: 'on-attack', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'random-ally' }, effect: { type: 'dispel', count: 1, removeType: 'debuff' }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }, priority: 0 },
      { triggerType: 'on-skill-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'random-ally' }, effect: { type: 'dispel', count: 1, removeType: 'debuff' }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }, priority: 0 },
    ],
  }),
  makeCatalogSkill({
    id: '343010175',
    name: '预言梦境',
    type: 'Mastery',
    description: '释放终结技时，额外提高我方全体有10%暴伤减免，持续2回合',
    ability: { tid: 343010175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343010175, type_des: 9, show_name: 6503305, skill_icon: 'mastery_skill_yellow_03.png', text: 604400205, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
    effects: [{ target: { targetType: 'all-allies' }, effect: { type: 'stat-modifier', statType: 'crit-damage-reduction', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, chance: 1, unique: true }],
    triggers: [{ triggerType: 'before-ultimate-use', effect: { target: { targetType: 'all-allies' }, effect: { type: 'stat-modifier', statType: 'crit-damage-reduction', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, chance: 1, unique: true } }],
  }),
  makeCatalogSkill({
    id: '6910001043',
    name: '',
    type: 'Passive',
    description: '',
    ability: { tid: 6910001043, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: null,
    status: 'MetadataOnly',
    category: 'metadata fallback',
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
];

export const RULES = [
  {
    skillId: '3403010111',
    kind: 'h4030101-dream-guard',
    requires: ['释放终结技后，自身额外获得15%的伤害减免，持续2回合'],
    evidence: '释放终结技后，自身额外获得15%的伤害减免，持续2回合',
    config: {},
  },
  {
    skillId: '3403010131',
    kind: 'h4030101-energetic',
    requires: ['终结技额外提高全体队友10%最终伤害加成，持续2回合'],
    evidence: '终结技额外提高全体队友10%最终伤害加成，持续2回合',
    config: {},
  },
  {
    skillId: '3403010151',
    kind: 'h4030101-childhood-cradle',
    requires: ['队友生命首次低于50%时对其释放'],
    evidence: '队友生命首次低于50%时对其释放【睡梦摇篮】：下1次受到伤害降低50%，每回合结束时回复目标攻击力30%的生命，持续2回合',
    config: {},
  },
  {
    skillId: '4403010161',
    kind: 'h4030101-ult-dispel',
    requires: ['友方受到终结技治疗时，有45%概率驱散1个异常状态'],
    evidence: '友方受到终结技治疗时，有45%概率驱散1个异常状态',
    config: { chance: 0.45 },
  },
  {
    skillId: '4403010162',
    kind: 'h4030101-cradle-instant-heal',
    requires: ['立即恢复施法者攻击力60%的生命值'],
    evidence: '【睡梦摇篮】立即恢复施法者攻击力60%的生命值',
    config: {},
  },
  {
    skillId: '4403010163',
    kind: 'h4030101-ult-dispel',
    requires: ['友方受到终结技治疗时，有90%概率驱散1个异常状态'],
    evidence: '友方受到终结技治疗时，有90%概率驱散1个异常状态',
    config: { chance: 0.90 },
  },
];

export const HANDLERS = {
  'h4030101-dream-guard': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      if (!unit.alive) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: DREAM_GUARD_DR_ID,
        statType: 'damage-reduction',
        magnitude: 0.15,
        durationType: 'timed',
        duration: 2,
        remainingRounds: 2,
        source: unit.id,
        sourceSkill: '3403010111',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
      return null;
    }, {});
    return { dreamGuard: true };
  },

  'h4030101-energetic': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const round = Number.isFinite(Number(state?.round)) ? Number(state.round) : null;
      for (const ally of livingTeam(state, unit.team)) {
        ally.buffs ??= [];
        upsertModifier(ally.buffs, {
          id: ENERGETIC_DMG_ID,
          statType: 'damage-bonus',
          magnitude: 0.10,
          durationType: 'timed',
          duration: 2,
          remainingRounds: 2,
          source: unit.id,
          sourceSkill: '3403010131',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }
      return null;
    }, {});
    return { energetic: true };
  },

  'h4030101-childhood-cradle': ({ unit }) => {
    ensureCradleHooks(unit);
    return { cradle: true };
  },

  'h4030101-cradle-instant-heal': ({ unit }) => {
    ensureCradleHooks(unit);
    return { cradleInstantHeal: true };
  },

  'h4030101-ult-dispel': ({ unit }) => {
    ensureUltDispelHook(unit);
    return { ultDispel: true };
  },
};
