/**
 * Hero 1030301 — 观星者 (Stargazer, Quality 50 SSR Attack / Camp 1 极夜)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (28 【繁星之护】).
 */

import {
  PROPRIETARY_HOOKS,
  dealBonusDamage,
  dispelBuffs,
  effectiveAttack,
  effectiveMaxHp,
  enemyColumnOf,
  enemyPriorityFrontRow,
  grantEnergy,
  hasSkill,
  healUnit,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  proprietaryOf,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 1030301;
export const HERO_NAME = '观星者';

const OMEN_ATK_ID = 'h1030301-omen-atk';
const STAR_GUARD_ID = 'h1030301-star-guard';
const STAR_GUARD_ATK_ID = 'h1030301-star-guard-atk';
const A3_TEAM_DMG_ID = 'h1030301-a3-team-dmg';
const M5_ULT_CRIT_ID = 'h1030301-m5-ult-crit';

const CONTROL_TYPES = new Set(['stun', 'freeze', 'silence', 'frightened', 'atonement-coffin', 'imprison', 'seal']);

function clearControlDebuffs(unit) {
  if (!Array.isArray(unit?.debuffs)) return 0;
  let removed = 0;
  for (let i = unit.debuffs.length - 1; i >= 0; i--) {
    const d = unit.debuffs[i];
    if (d.preventAction || CONTROL_TYPES.has(d.type) || CONTROL_TYPES.has(d.statusType)) {
      unit.debuffs.splice(i, 1);
      removed++;
    }
  }
  return removed;
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2103030113',
    name: '星夜魔阵',
    type: 'Ultimate',
    description: '对前方列目标造成166%的物理伤害，并降低目标8%的攻击力和防御力，持续2回合',
    ability: { tid: 2103030113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2103030113, type_des: 3, show_name: 602500635, skill_icon: 'Icon_Skill_danta_n1.png', text: 601501002, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit',
        target: { targetType: 'enemy-column' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 1.66, canCrit: true },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
      {
        targetGroup: 'hit',
        target: { targetType: 'enemy-column' },
        effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: -0.08, isPercentage: true },
        duration: { durationType: 'timed', rounds: 2 },
        chance: 1,
      },
      {
        targetGroup: 'hit',
        target: { targetType: 'enemy-column' },
        effect: { type: 'stat-modifier', statType: 'defense-percent', magnitude: -0.08, isPercentage: true },
        duration: { durationType: 'timed', rounds: 2 },
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '3103030111',
    name: '星夜预兆',
    type: 'Passive',
    description: '释放终结技后，提升自身5%攻击力，持续2回合',
    ability: { tid: 3103030111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103030111, type_des: 2, show_name: 602500734, skill_icon: 'Icon_Skill_danta_b1.png', text: 601502010, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '3103030131',
    name: '夜之驱逐',
    type: 'Passive',
    description: '终结技可以驱散每个目标1个增益状态，每成功驱散1个增益，对目标造成15%的物理伤害',
    ability: { tid: 3103030131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103030131, type_des: 2, show_name: 602500736, skill_icon: 'Icon_Skill_danta_b3.png', text: 601502012, detail_text: 0, feature: [] },
    effectType: 'dispel',
    targetType: 'enemy-column',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '3103030151',
    name: '繁星之护',
    type: 'Passive',
    description: '当生命低于50%时，获得{0}，每次战斗最多触发1次；进入{0}状态时，立即获得1000点能量和20%攻击力',
    ability: { tid: 3103030151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103030151, type_des: 2, show_name: 602500738, skill_icon: 'Icon_Skill_danta_b5.png', text: 601502014, detail_text: 0, feature: [28] },
    effectType: 'status',
    targetType: 'self',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103030161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}期间普攻/绝招可回复能量，恢复量为初始的50%',
    ability: { tid: 4103030161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103030161, type_des: 4, show_name: 602501009, skill_icon: 'Icon_Skill_juexing.png', text: 601503009, detail_text: 0, feature: [28] },
    effectType: 'energy',
    targetType: 'self',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103030162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技可驱散每个目标2个增益，每成功驱散1个增益，对目标造成25%的物理伤害',
    ability: { tid: 4103030162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103030162, type_des: 4, show_name: 602501010, skill_icon: 'Icon_Skill_juexing.png', text: 601503010, detail_text: 0, feature: [] },
    effectType: 'dispel',
    targetType: 'enemy-column',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103030163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}进入无敌时，使己方全体造成的伤害增加10%，持续到战斗结束',
    ability: { tid: 4103030163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103030163, type_des: 4, show_name: 602501011, skill_icon: 'Icon_Skill_juexing.png', text: 601503011, detail_text: 0, feature: [28] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '313030171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 313030171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313030171, type_des: 9, show_name: 6503116, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400016, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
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
    }],
  }),
  makeCatalogSkill({
    id: '313030172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 313030172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313030172, type_des: 9, show_name: 6503117, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400017, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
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
    }],
  }),
  makeCatalogSkill({
    id: '313030173',
    name: '直击要害',
    type: 'Mastery',
    description: '进入战斗后，暴击率提升5%和暴击伤害加成提升10%',
    ability: { tid: 313030173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313030173, type_des: 9, show_name: 6503118, skill_icon: 'mastery_skill_purple_01.png', text: 604400018, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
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
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.05, isPercentage: true },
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
          effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
      },
    ],
  }),
  makeCatalogSkill({
    id: '313030174',
    name: '迎头痛击',
    type: 'Mastery',
    description: '普攻/绝招后，额外驱散目标1个增益',
    ability: { tid: 313030174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313030174, type_des: 9, show_name: 6503119, skill_icon: 'mastery_skill_purple_02.png', text: 604400019, detail_text: 0, feature: [] },
    effectType: 'dispel',
    targetType: 'single',
    energyCost: 0,
    effects: [{
      target: { targetType: 'single' },
      effect: { type: 'dispel', count: 1, removeType: 'buff' },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '313030175',
    name: '星爆陨灭',
    type: 'Mastery',
    description: '释放终结技时，额外附加10%暴击率和15%暴击伤害',
    ability: { tid: 313030175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313030175, type_des: 9, show_name: 6503120, skill_icon: 'mastery_skill_purple_03.png', text: 604400020, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true },
        duration: { durationType: 'trigger-count', rounds: 0, trigger: 'ultimate', remainingTriggers: 1 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.15, isPercentage: true },
        duration: { durationType: 'trigger-count', rounds: 0, trigger: 'ultimate', remainingTriggers: 1 },
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '6910001005',
    name: 'Skill 6910001005',
    type: 'Passive',
    description: '',
    ability: { tid: 6910001005, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: null,
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
    status: 'MetadataOnly',
    category: 'metadata fallback',
  }),
];

export const RULES = [
  {
    skillId: '3103030111',
    kind: 'h1030301-star-omen',
    requires: ['释放终结技后，提升自身5%攻击力，持续2回合'],
    evidence: '释放终结技后，提升自身5%攻击力，持续2回合',
    config: {},
  },
  {
    skillId: '3103030131',
    kind: 'h1030301-night-banish',
    requires: ['终结技可以驱散每个目标1个增益状态，每成功驱散1个增益，对目标造成15%的物理伤害'],
    evidence: '终结技可以驱散每个目标1个增益状态，每成功驱散1个增益，对目标造成15%的物理伤害',
    config: {},
  },
  {
    skillId: '3103030151',
    kind: 'h1030301-star-guard',
    requires: ['当生命低于50%时，获得{0}，每次战斗最多触发1次；进入{0}状态时，立即获得1000点能量和20%攻击力'],
    evidence: '当生命低于50%时，获得【繁星之护】，每次战斗最多触发1次；进入【繁星之护】状态时，立即获得1000点能量和20%攻击力',
    config: {},
  },
  {
    skillId: '4103030161',
    kind: 'h1030301-awakening-1',
    requires: ['{0}期间普攻/绝招可回复能量，恢复量为初始的50%'],
    evidence: '【繁星之护】期间普攻/绝招可回复能量，恢复量为初始的50%',
    config: {},
  },
  {
    skillId: '4103030162',
    kind: 'h1030301-awakening-2',
    requires: ['终结技可驱散每个目标2个增益，每成功驱散1个增益，对目标造成25%的物理伤害'],
    evidence: '终结技可驱散每个目标2个增益，每成功驱散1个增益，对目标造成25%的物理伤害',
    config: {},
  },
  {
    skillId: '4103030163',
    kind: 'h1030301-awakening-3',
    requires: ['{0}进入无敌时，使己方全体造成的伤害增加10%，持续到战斗结束'],
    evidence: '【繁星之护】进入无敌时，使己方全体造成的伤害增加10%，持续到战斗结束',
    config: {},
  },
  {
    skillId: '313030174',
    kind: 'h1030301-mastery-4',
    requires: ['普攻/绝招后，额外驱散目标1个增益'],
    evidence: '普攻/绝招后，额外驱散目标1个增益',
    config: { replaceTriggers: true },
  },
  {
    skillId: '313030175',
    kind: 'h1030301-mastery-5',
    requires: ['释放终结技时，额外附加10%暴击率和15%暴击伤害'],
    evidence: '释放终结技时，额外附加10%暴击率和15%暴击伤害',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h1030301-star-omen': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate' || !unit.alive) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: OMEN_ATK_ID,
        statType: 'attack-percent',
        magnitude: 0.05,
        durationType: 'timed',
        duration: 2,
        remainingRounds: 2,
        source: unit.id,
        sourceSkill: '3103030111',
      }, { maxStacks: 5, stacksToAdd: 1, round: state?.round ?? 1 });
      return null;
    }, {});
    return { ultAtkBuff: 0.05 };
  },

  'h1030301-night-banish': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate' || !unit.alive) return false;
      const hasA2 = hasSkill(unit, '4103030162');
      const dispelCount = hasA2 ? 2 : 1;
      const dmgMult = hasA2 ? 0.25 : 0.15;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const targets = targetIds.size
        ? livingEnemies(state, unit.team).filter(e => targetIds.has(e.id))
        : enemyColumnOf(state, unit.team, unit.loc);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;

      for (const target of targets) {
        if (!target.alive) continue;
        const removed = dispelBuffs(target, dispelCount, { events: state?.events, actionId });
        if (removed > 0) {
          dealBonusDamage(unit, target, effectiveAttack(unit) * dmgMult * removed, state, {
            isTrueDamage: false,
            canCrit: true,
            actionId,
          });
        }
      }
      return null;
    }, {});
    return { banishDispel: true };
  },

  'h1030301-star-guard': ({ unit }) => {
    const p = proprietaryOf(unit);
    const prevGuard = p.fatalGuard;
    p.fatalGuard = (target, info) => {
      if (p.h1030301StarGuardRounds > 0) {
        return { survived: true, hp: target.hp };
      }
      return typeof prevGuard === 'function' ? prevGuard(target, info) : null;
    };

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== unit.id) return false;
      const harm = payload?.harm;
      // While 【繁星之护】 is active: immune to all damage (restore HP & shield)
      if (p.h1030301StarGuardRounds > 0) {
        if (harm && harm.oldHp > unit.hp) {
          unit.hp = harm.oldHp;
          unit.alive = true;
        }
        if (harm && harm.oldShield > (unit.shield || 0)) {
          unit.shield = harm.oldShield;
        }
        return null;
      }

      if (!unit.alive || p.h1030301StarGuardUsed) return false;
      if (unit.hp >= unit.maxHp * 0.50) return false;

      p.h1030301StarGuardUsed = true;
      p.h1030301StarGuardRounds = 2;
      clearControlDebuffs(unit);
      unit.buffs ??= [];
      const round = Number(state?.round ?? 1);
      upsertModifier(unit.buffs, {
        id: STAR_GUARD_ID,
        type: 'invulnerable',
        dispellable: false,
        durationType: 'timed',
        duration: 2,
        remainingRounds: 2,
        source: unit.id,
        sourceSkill: '3103030151',
      }, { maxStacks: 1, stacksToAdd: 1, round });
      upsertModifier(unit.buffs, {
        id: STAR_GUARD_ATK_ID,
        statType: 'attack-percent',
        magnitude: 0.20,
        dispellable: false,
        durationType: 'timed',
        duration: 2,
        remainingRounds: 2,
        source: unit.id,
        sourceSkill: '3103030151',
      }, { maxStacks: 1, stacksToAdd: 1, round });
      grantEnergy(unit, 1000);

      if (hasSkill(unit, '4103030163')) {
        for (const ally of livingTeam(state, unit.team)) {
          ally.buffs ??= [];
          upsertModifier(ally.buffs, {
            id: A3_TEAM_DMG_ID,
            statType: 'damage-bonus',
            magnitude: 0.10,
            dispellable: false,
            durationType: 'permanent',
            source: unit.id,
            sourceSkill: '4103030163',
          }, { maxStacks: 1, stacksToAdd: 1, round });
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      p.h1030301PreAttackEnergy = Number(unit.energy || 0);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      if (!(p.h1030301StarGuardRounds > 0)) return false;
      const before = Number(p.h1030301PreAttackEnergy ?? unit.energy ?? 0);
      const gained = Math.max(0, Number(unit.energy || 0) - before);
      if (gained > 0) {
        unit.energy = hasSkill(unit, '4103030161')
          ? Math.min(1000, before + Math.floor(gained * 0.5))
          : before;
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      if (!(p.h1030301StarGuardRounds > 0)) return false;
      p.h1030301StarGuardRounds -= 1;
      if (p.h1030301StarGuardRounds === 0) {
        removeModifierById(unit.buffs, STAR_GUARD_ID, unit.id);
        if (unit.alive) {
          healUnit(unit, unit, effectiveMaxHp(unit) * 0.20, state, {
            actionId: state?.currentActionId ?? 0,
          });
        }
      }
      return null;
    }, {});

    return { starGuardThreshold: 0.50 };
  },

  'h1030301-awakening-1': () => ({ awakeningTier: 1 }),
  'h1030301-awakening-2': () => ({ awakeningTier: 2 }),
  'h1030301-awakening-3': () => ({ awakeningTier: 3 }),

  'h1030301-mastery-4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack' || !unit.alive) return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const targets = livingEnemies(state, unit.team).filter(e => targetIds.has(e.id));
      const pool = targets.length ? targets : enemyPriorityFrontRow(state, unit.team).slice(0, 1);
      for (const target of pool) {
        dispelBuffs(target, 1, { events: state?.events, actionId: payload?.actionId ?? 0 });
      }
      return null;
    }, {});
    return { basicDispel: 1 };
  },

  'h1030301-mastery-5': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate' || !unit.alive) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: M5_ULT_CRIT_ID,
        statModifiers: { 'crit-rate': 0.10, 'crit-damage': 0.15 },
        actionType: 'ultimate',
        durationType: 'trigger-count',
        trigger: 'ultimate',
        remainingTriggers: 1,
        source: unit.id,
        sourceSkill: '313030175',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, M5_ULT_CRIT_ID, unit.id);
      return null;
    }, {});

    return { ultCritRate: 0.10, ultCritDamage: 0.15 };
  },
};
