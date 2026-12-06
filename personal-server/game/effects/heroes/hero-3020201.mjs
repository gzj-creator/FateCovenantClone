/**
 * Hero 3020201 — 啵啵水母 (Quality 40 SR, Camp 3 元素, Profession 3 辅助)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes.
 * Preserves S12q-verified ordinary ultimate healing + dispel formulas
 * (2302020112/2302020113).
 * Note: Legacy metadata-fallback entry 6910001036 is intentionally untouched/omitted.
 */

import {
  PROPRIETARY_HOOKS,
  dispelDebuffs,
  effectiveCritMultiplier,
  effectiveMaxHp,
  grantEnergy,
  grantShield,
  hasSkill,
  healUnit,
  livingTeam,
  makeCatalogSkill,
  pickLowestHp,
  pickRandom,
  proprietaryOf,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 3020201;
export const HERO_NAME = '啵啵水母';

const TIDE_HEAL_BONUS_ID = 'h3020201-tide-heal-bonus';
const ENERGY_SPEED_ID = 'h3020201-energy-speed';

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2302020112',
    name: '治愈泡泡',
    type: 'Ultimate',
    description: '为我方生命最低队友恢复攻击力150%的生命值（不超过自身最大生命值的110%），并驱散1个减益状态',
    ability: { tid: 2302020112, type: 2, dmg_type: 2, effect_type: 3, run_type: 3 },
    abilityDes: { tid: 2302020112, type_des: 3, show_name: 602500692, skill_icon: 'Icon_Skill_mumu_n1.png', text: 601501056, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'lowest-hp-ally',
    energyCost: 1000,
    effects: [
      {
        target: { targetType: 'lowest-hp-ally' },
        targetGroup: 'healed',
        effect: { type: 'heal', healType: 'percent-attack', multiplier: 1.5, maxHealPercentActorMaxHp: 1.1 },
      },
      {
        target: { targetType: 'lowest-hp-ally' },
        targetGroup: 'healed',
        effect: { type: 'dispel', removeType: 'debuff', count: 1 },
      },
    ],
  }),
  makeCatalogSkill({
    id: '2302020113',
    name: '治愈泡泡',
    type: 'Ultimate',
    description: '为我方生命最低目标恢复攻击力166%的生命值（不超过自身最大生命值的110%），并驱散1个减益状态',
    ability: { tid: 2302020113, type: 2, dmg_type: 2, effect_type: 3, run_type: 3 },
    abilityDes: { tid: 2302020113, type_des: 3, show_name: 602500693, skill_icon: 'Icon_Skill_mumu_n1.png', text: 601501057, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'lowest-hp-ally',
    energyCost: 1000,
    effects: [
      {
        target: { targetType: 'lowest-hp-ally' },
        targetGroup: 'healed',
        effect: { type: 'heal', healType: 'percent-attack', multiplier: 1.66, maxHealPercentActorMaxHp: 1.1 },
      },
      {
        target: { targetType: 'lowest-hp-ally' },
        targetGroup: 'healed',
        effect: { type: 'dispel', removeType: 'debuff', count: 1 },
      },
    ],
  }),
  makeCatalogSkill({
    id: '3302020111',
    name: '双重泡泡',
    type: 'Passive',
    description: '释放终结技时，为自身回复25%的等额治疗量',
    ability: { tid: 3302020111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3302020111, type_des: 2, show_name: 602500894, skill_icon: 'Icon_Skill_mumu_b1.png', text: 601502165, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3302020131',
    name: '潮汐之力',
    type: 'Passive',
    description: '释放终结技时，若目标生命低于65%，则提升35%治愈效果',
    ability: { tid: 3302020131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3302020131, type_des: 2, show_name: 602500896, skill_icon: 'Icon_Skill_mumu_b3.png', text: 601502167, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'lowest-hp-ally',
  }),
  makeCatalogSkill({
    id: '3302020151',
    name: '往复潮汐',
    type: 'Passive',
    description: '普攻/绝招后，治疗我方生命最低目标，治疗量为施法者最大生命值的8%',
    ability: { tid: 3302020151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3302020151, type_des: 2, show_name: 602500898, skill_icon: 'Icon_Skill_mumu_b5.png', text: 601502169, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'lowest-hp-ally',
  }),
  makeCatalogSkill({
    id: '4302020161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技治疗目标时，获得30%的暴击率',
    ability: { tid: 4302020161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4302020161, type_des: 4, show_name: 602501105, skill_icon: 'Icon_Skill_juexing.png', text: 601503099, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'lowest-hp-ally',
  }),
  makeCatalogSkill({
    id: '4302020162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技治疗的目标，立即恢复50点能量，并提升目标12%的回能速度，持续2回合',
    ability: { tid: 4302020162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4302020162, type_des: 4, show_name: 602501106, skill_icon: 'Icon_Skill_juexing.png', text: 601503100, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'lowest-hp-ally',
  }),
  makeCatalogSkill({
    id: '4302020163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技治疗的目标，立即恢复100点能量，并提升目标25%的回能速度，持续2回合',
    ability: { tid: 4302020163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4302020163, type_des: 4, show_name: 602501107, skill_icon: 'Icon_Skill_juexing.png', text: 601503101, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'lowest-hp-ally',
  }),
  makeCatalogSkill({
    id: '332020171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 332020171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332020171, type_des: 9, show_name: 6503266, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400166, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 }],
  }),
  makeCatalogSkill({
    id: '332020172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 332020172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332020172, type_des: 9, show_name: 6503267, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400167, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 }],
  }),
  makeCatalogSkill({
    id: '332020173',
    name: '超群技艺',
    type: 'Mastery',
    description: '进入战斗后，异常状态命中和异常状态抗性提升10%',
    ability: { tid: 332020173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332020173, type_des: 9, show_name: 6503268, skill_icon: 'mastery_skill_sea_01.png', text: 604400168, detail_text: 0, feature: [] },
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
    id: '332020174',
    name: '扶危定乱',
    type: 'Mastery',
    description: '普攻/绝招后，随机驱散1个友方的减益状态',
    ability: { tid: 332020174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332020174, type_des: 9, show_name: 6503269, skill_icon: 'mastery_skill_sea_02.png', text: 604400169, detail_text: 0, feature: [] },
    effectType: 'dispel',
    targetType: 'random-ally',
    effects: [{ target: { targetType: 'random-ally' }, effect: { type: 'dispel', count: 1, removeType: 'debuff' }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '332020175',
    name: '护体波涛',
    type: 'Mastery',
    description: '生命首次低于40%时，额外给自身附加15%最大生命的护盾',
    ability: { tid: 332020175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332020175, type_des: 9, show_name: 6503270, skill_icon: 'mastery_skill_sea_03.png', text: 604400170, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'shield', shieldType: 'percent-max-hp', multiplier: 0.15 }, duration: { durationType: 'instant' }, chance: 1 }],
  }),
];

export const RULES = [
  {
    skillId: '3302020111',
    kind: 'h3020201-slot2',
    requires: ['释放终结技时，为自身回复25%的等额治疗量'],
    evidence: '释放终结技时为自身回复25%等额治疗量',
    config: {},
  },
  {
    skillId: '3302020131',
    kind: 'h3020201-slot4',
    requires: ['释放终结技时，若目标生命低于65%，则提升35%治愈效果'],
    evidence: '终结技目标生命低于65%时治愈效果+35%',
    config: {},
  },
  {
    skillId: '3302020151',
    kind: 'h3020201-slot6',
    requires: ['普攻/绝招后，治疗我方生命最低目标，治疗量为施法者最大生命值的8%'],
    evidence: '普攻/绝招后治疗我方生命最低目标8%施法者最大生命值',
    config: {},
  },
  {
    skillId: '4302020161',
    kind: 'h3020201-awakening1',
    requires: ['终结技治疗目标时，获得30%的暴击率'],
    evidence: '终结技治疗获得30%治疗暴击率',
    config: {},
  },
  {
    skillId: '4302020162',
    kind: 'h3020201-awakening-energy',
    requires: ['终结技治疗的目标，立即恢复50点能量，并提升目标12%的回能速度，持续2回合'],
    evidence: '终结技治疗目标立即回50能量并+12%回能速度持续2回合',
    config: { tier: 2 },
  },
  {
    skillId: '4302020163',
    kind: 'h3020201-awakening-energy',
    requires: ['终结技治疗的目标，立即恢复100点能量，并提升目标25%的回能速度，持续2回合'],
    evidence: '终结技治疗目标立即回100能量并+25%回能速度持续2回合',
    config: { tier: 3 },
  },
  {
    skillId: '332020174',
    kind: 'h3020201-m4',
    requires: ['普攻/绝招后，随机驱散1个友方的减益状态'],
    evidence: '普攻/绝招后随机驱散1个友方1个减益状态',
    config: { replaceTriggers: true },
  },
  {
    skillId: '332020175',
    kind: 'h3020201-m5',
    requires: ['生命首次低于40%时，额外给自身附加15%最大生命的护盾'],
    evidence: '生命首次低于40%时自身获得15%最大生命护盾',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h3020201-slot2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !owner.alive) return false;
      const healedTotal = (state?.actionContext?.primaryResults ?? [])
        .filter(r => r?.type === 'heal' && r.value > 0)
        .reduce((sum, r) => sum + Number(r.value), 0);
      if (!(healedTotal > 0)) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      healUnit(owner, owner, healedTotal * 0.25, state, { actionId, applyHealBonuses: false });
      return null;
    }, {});
    return { selfHealMirror: 0.25 };
  },

  'h3020201-slot4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !owner.alive) return false;
      const resolved = typeof payload.resolveTargets === 'function' ? payload.resolveTargets() : pickLowestHp(livingTeam(state, owner.team), 1);
      const lowTarget = resolved.some(t => t?.alive && t.team === owner.team && (t.hp / Math.max(1, effectiveMaxHp(t))) < 0.65);
      if (!lowTarget) return false;
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: TIDE_HEAL_BONUS_ID,
        statType: 'heal-bonus',
        magnitude: 0.35,
        durationType: 'permanent',
        source: owner.id,
        sourceSkill: '3302020131',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== owner.id) return false;
      removeModifierById(owner.buffs, TIDE_HEAL_BONUS_ID, owner.id);
      return null;
    }, {});
    return { lowHpHealBonus: 0.35 };
  },

  'h3020201-slot6': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'attack' || !owner.alive) return false;
      const target = pickLowestHp(livingTeam(state, owner.team), 1)[0];
      if (!target) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      healUnit(owner, target, effectiveMaxHp(owner) * 0.08, state, { actionId });
      return null;
    }, {});
    return { attackHealRatio: 0.08 };
  },

  'h3020201-awakening1': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !owner.alive) return false;
      const heals = (state?.actionContext?.primaryResults ?? []).filter(r => r?.type === 'heal' && r.value > 0);
      if (!heals.length) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const allies = new Map(livingTeam(state, owner.team).map(a => [a.id, a]));
      const extraMult = Math.max(0.5, effectiveCritMultiplier(owner) - 1);
      for (const h of heals) {
        const target = allies.get(h.target);
        if (!target?.alive) continue;
        const rand = state?.random ? state.random() : 0.5;
        if (rand < 0.30) {
          healUnit(owner, target, Number(h.value) * extraMult, state, { actionId, applyHealBonuses: false });
        }
      }
      return null;
    }, {});
    return { healCritRate: 0.30 };
  },

  'h3020201-awakening-energy': ({ unit }) => {
    const p = proprietaryOf(unit);
    if (p.h3020201EnergyRegistered) return { registered: true };
    p.h3020201EnergyRegistered = true;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !owner.alive) return false;
      const healedIds = new Set(
        (state?.actionContext?.primaryResults ?? [])
          .filter(r => r?.type === 'heal')
          .map(r => r.target)
      );
      if (!healedIds.size) return false;
      const isA3 = hasSkill(owner, '4302020163');
      const energy = isA3 ? 100 : 50;
      const speedBonus = isA3 ? 0.25 : 0.12;
      const round = Number(state?.round ?? 1);
      for (const ally of livingTeam(state, owner.team)) {
        if (!healedIds.has(ally.id)) continue;
        grantEnergy(ally, energy);
        ally.buffs ??= [];
        upsertModifier(ally.buffs, {
          id: ENERGY_SPEED_ID,
          statType: 'energy-bonus',
          magnitude: speedBonus,
          durationType: 'timed',
          duration: 2,
          remainingRounds: 2,
          source: owner.id,
          sourceSkill: isA3 ? '4302020163' : '4302020162',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }
      return null;
    }, {});
    return { ultEnergyGrant: true };
  },

  'h3020201-m4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'attack' || !owner.alive) return false;
      const allies = livingTeam(state, owner.team);
      if (!allies.length) return false;
      const debuffed = allies.filter(a => a.debuffs?.some(d => d.dispellable !== false));
      const pool = debuffed.length ? debuffed : allies;
      const chosen = pickRandom(pool, 1, state)[0];
      if (!chosen) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      dispelDebuffs(chosen, 1, { events: state?.events, actionId });
      return null;
    }, {});
    return { mastery4DispelOnAttack: true };
  },

  'h3020201-m5': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== owner.id || !owner.alive) return false;
      if (owner.hp / Math.max(1, effectiveMaxHp(owner)) >= 0.40) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      grantShield(owner, effectiveMaxHp(owner) * 0.15, state, { actionId });
      return null;
    }, { oncePerBattle: true });
    return { mastery5LowHpShield: 0.15 };
  },
};
