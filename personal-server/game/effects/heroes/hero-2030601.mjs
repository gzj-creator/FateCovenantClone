/**
 * Hero 2030601 — 司命 (Siming, Quality 50 SSR, Camp 2 古域, Profession 3 辅助)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (129 【星辉】, 130 【群星】).
 */

import {
  BUFF_CHANGE_REASON,
  BUFF_SIGN,
  PROPRIETARY_HOOKS,
  bumpCounter,
  counterKey,
  effectiveMaxHp,
  grantEnergy,
  hasSkill,
  healUnit,
  livingTeam,
  makeCatalogSkill,
  proprietaryOf,
  provenBuffTid,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 2030601;
export const HERO_NAME = '司命';

const XINGHUI_ID = 'h2030601-xinghui';
const LIANYOU_ID = 'h2030601-lianyou';
const QUNXING_ID = 'h2030601-qunxing';
const SHIYUN_ID = 'h2030601-shiyun';

const CONTROL_TYPES = new Set(['stun', 'freeze', 'silence', 'frightened', 'atonement-coffin', 'imprison', 'seal']);

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2203060113',
    name: '命生莲台',
    type: 'Ultimate',
    description: '为我方全体恢复攻击力42%的生命值（不超过司命最大生命值的30%），并附加{0}状态',
    ability: { tid: 2203060113, type: 2, dmg_type: 2, effect_type: 3, run_type: 3 },
    abilityDes: { tid: 2203060113, type_des: 3, show_name: 602501231, skill_icon: 'Icon_Skill_siming_n1.png', text: 601501106, detail_text: 0 },
    effectType: 'heal',
    targetType: 'all-allies',
    energyCost: 1000,
    effects: [{
      target: { targetType: 'all-allies' },
      effect: {
        type: 'heal',
        healType: 'percent-attack',
        multiplier: 0.42,
        maxHealPercentActorMaxHp: 0.30,
        overheal: false,
      },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3203060111',
    name: '莲佑',
    type: 'Passive',
    description: '每回合释放终结技前，自身获得20%伤害减免',
    ability: { tid: 3203060111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203060111, type_des: 2, show_name: 602501232, skill_icon: 'Icon_Skill_siming_b1.png', text: 601502299, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3203060131',
    name: '命源',
    type: 'Passive',
    description: '每次受到终结技伤害时，回复本次受到伤害20%的血量，并为自身添加{0}',
    ability: { tid: 3203060131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203060131, type_des: 2, show_name: 602501234, skill_icon: 'Icon_Skill_siming_b3.png', text: 601502301, detail_text: 0 },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3203060151',
    name: '逢春',
    type: 'Passive',
    description: '友方单位生命值低于30%时，司命对该友方单位发动【时光回溯】使目标单位生命值恢复至该目标当前回合开始时的生命值百分比（至少恢复最大生命值20%的生命），每回合限制触发3次，每场战斗最多触发6次',
    ability: { tid: 3203060151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203060151, type_des: 2, show_name: 602501236, skill_icon: 'Icon_Skill_siming_b5.png', text: 601502303, detail_text: 0 },
    effectType: 'heal',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4203060161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【时光回溯】最低恢复血量提升至25%，且每次触发后，司命回复自身最大生命值5%的生命',
    ability: { tid: 4203060161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203060161, type_des: 4, show_name: 602501237, skill_icon: 'Icon_Skill_juexing.png', text: 601503180, detail_text: 0 },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4203060162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '司命生命值首次低于40%时，会对自身使用【命星回溯】自身恢复至满血状态，并移除自身所有控制状态',
    ability: { tid: 4203060162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203060162, type_des: 4, show_name: 602501238, skill_icon: 'Icon_Skill_juexing.png', text: 601503181, detail_text: 0 },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4203060163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【时光回溯】每次触发时，司命额外回复100点能量；【时光回溯】每场战斗最多触发次数提升至9次',
    ability: { tid: 4203060163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203060163, type_des: 4, show_name: 602501239, skill_icon: 'Icon_Skill_juexing.png', text: 601503182, detail_text: 0 },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '323060171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 323060171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323060171, type_des: 9, show_name: 6503526, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400286, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true },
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
        effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      priority: 0,
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '323060172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 323060172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323060172, type_des: 9, show_name: 6503527, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400287, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true },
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
        effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      priority: 0,
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '323060173',
    name: '驱灾',
    type: 'Mastery',
    description: '进入战斗后，抗暴率提升5%和暴击伤害减免提升10%',
    ability: { tid: 323060173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323060173, type_des: 9, show_name: 6503528, skill_icon: 'mastery_skill_sea_01.png', text: 604400288, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-resist', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-damage-reduction', magnitude: 0.1, isPercentage: true },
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
        maxTriggers: 0,
        oncePerBattle: true,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-resist', magnitude: 0.05, isPercentage: true },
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
        maxTriggers: 0,
        oncePerBattle: true,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-damage-reduction', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '323060174',
    name: '时运',
    type: 'Mastery',
    description: '普攻/绝招后，自身下一次受到伤害降低15%',
    ability: { tid: 323060174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323060174, type_des: 9, show_name: 6503529, skill_icon: 'mastery_skill_sea_02.png', text: 604400289, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.15, isPercentage: true },
      duration: { durationType: 'timed', rounds: 1 },
      chance: 1,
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
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.15, isPercentage: true },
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
          effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.15, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '323060175',
    name: '无恙',
    type: 'Mastery',
    description: '前3回合，受到最终伤害降低8%，第3回合结束时回复自身5%的最大生命值',
    ability: { tid: 323060175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323060175, type_des: 9, show_name: 6503530, skill_icon: 'mastery_skill_sea_03.png', text: 604400290, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true },
        duration: { durationType: 'timed', rounds: 1 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05 },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
    ],
    triggers: [
      {
        triggerType: 'on-round-start',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 3,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
      {
        triggerType: 'on-round-end',
        condition: null,
        conditionKey: 'round-3',
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: true,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05 },
          duration: { durationType: 'instant', rounds: 0 },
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
    skillId: '2203060113',
    kind: 'h2030601-ultimate-xinghui',
    requires: ['为我方全体恢复攻击力42%的生命值（不超过司命最大生命值的30%），并附加'],
    evidence: '为我方全体恢复攻击力42%的生命值（不超过司命最大生命值的30%），并附加【星辉】状态（受终伤-10%，行动结束后恢复司命最大生命值8%，持续2回合）',
    config: {},
  },
  {
    skillId: '3203060111',
    kind: 'h2030601-passive-lianyou',
    requires: ['每回合释放终结技前，自身获得20%伤害减免'],
    evidence: '每回合释放终结技前，自身获得20%伤害减免',
    config: {},
  },
  {
    skillId: '4203060162',
    kind: 'h2030601-aw2-self-rewind',
    requires: ['司命生命值首次低于40%时，会对自身使用【命星回溯】自身恢复至满血状态，并移除自身所有控制状态'],
    evidence: '司命生命值首次低于40%时，会对自身使用【命星回溯】自身恢复至满血状态，并移除自身所有控制状态',
    config: {},
  },
  {
    skillId: '3203060151',
    kind: 'h2030601-time-rewind',
    requires: ['友方单位生命值低于30%时，司命对该友方单位发动【时光回溯】'],
    evidence: '友方单位生命值低于30%时，司命发动【时光回溯】恢复至回合开始时的生命值百分比（至少20%最大生命），每回合限3次，每场最多6次',
    config: {},
  },
  {
    skillId: '3203060131',
    kind: 'h2030601-passive-mingyuan',
    requires: ['每次受到终结技伤害时，回复本次受到伤害20%的血量，并为自身添加'],
    evidence: '每次受到终结技伤害时，回复本次受到伤害20%的血量，并为自身添加【群星】（提升5%伤害减免，持续至战斗结束，最多叠加10次）',
    config: {},
  },
  {
    skillId: '4203060161',
    kind: 'h2030601-awakening',
    requires: ['【时光回溯】最低恢复血量提升至25%，且每次触发后，司命回复自身最大生命值5%的生命'],
    evidence: '【时光回溯】最低恢复血量提升至25%，且每次触发后，司命回复自身最大生命值5%的生命',
    config: { tier: 1 },
  },
  {
    skillId: '4203060163',
    kind: 'h2030601-awakening',
    requires: ['【时光回溯】每次触发时，司命额外回复100点能量；【时光回溯】每场战斗最多触发次数提升至9次'],
    evidence: '【时光回溯】每次触发时，司命额外回复100点能量；【时光回溯】每场战斗最多触发次数提升至9次',
    config: { tier: 3 },
  },
  {
    skillId: '323060174',
    kind: 'h2030601-mastery4-shiyun',
    requires: ['普攻/绝招后，自身下一次受到伤害降低15%'],
    evidence: '普攻/绝招后，自身下一次受到伤害降低15%',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h2030601-ultimate-xinghui': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      const actor = payload?.actor;
      if (!actor) return false;
      const round = Number(state?.round ?? 1);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;

      if (actor.id === unit.id && Number(payload?.skill?.id) === 2203060113) {
        for (const ally of livingTeam(state, unit.team)) {
          ally.buffs ??= [];
          upsertModifier(ally.buffs, {
            id: XINGHUI_ID,
            statType: 'damage-reduction',
            magnitude: 0.10,
            durationType: 'timed',
            duration: 2,
            remainingRounds: 2,
            source: unit.id,
            sourceSkill: '2203060113',
          }, { maxStacks: 1, stacksToAdd: 1, round });
        }
        return null;
      }

      if (actor.alive && actor.team === unit.team) {
        const hasXinghui = actor.buffs?.some(b => b.id === XINGHUI_ID && b.source === unit.id);
        if (hasXinghui) {
          healUnit(unit, actor, effectiveMaxHp(unit) * 0.08, state, { actionId });
          return null;
        }
      }
      return false;
    }, {});
    return { ultimateXinghui: true };
  },

  'h2030601-passive-lianyou': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (!unit.alive) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: LIANYOU_ID,
        statType: 'damage-reduction',
        magnitude: 0.20,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '3203060111',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, LIANYOU_ID, unit.id);
      return null;
    }, {});

    return { preUltDr: 0.20 };
  },

  'h2030601-passive-mingyuan': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== unit.id || !unit.alive) return false;
      if (payload?.actionType !== 'ultimate' || payload?.harm?.dodged) return false;
      const taken = Number(payload?.harm?.value ?? 0);
      if (!(taken > 0)) return false;

      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const round = Number(state?.round ?? 1);
      healUnit(unit, unit, taken * 0.20, state, { actionId });
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: QUNXING_ID,
        statType: 'damage-reduction',
        magnitude: 0.05,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '3203060131',
      }, { maxStacks: 10, stacksToAdd: 1, round });
      return null;
    }, {});
    return { mingyuan: true };
  },

  'h2030601-time-rewind': ({ unit, state }) => {
    const p = proprietaryOf(unit);
    p.h2030601RoundHpSnapshot = new Map();
    for (const ally of livingTeam(state, unit.team)) {
      p.h2030601RoundHpSnapshot.set(ally.id, ally.hp / Math.max(1, ally.maxHp));
    }

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      p.h2030601RoundHpSnapshot = new Map();
      for (const ally of livingTeam(hookState, unit.team)) {
        p.h2030601RoundHpSnapshot.set(ally.id, ally.hp / Math.max(1, ally.maxHp));
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      const target = payload?.target;
      if (!unit.alive || !target?.alive || target.team !== unit.team) return false;
      if (target.hp >= target.maxHp * 0.30) return false;

      const round = Number(hookState?.round ?? 1);
      const roundKey = counterKey('h2030601-rewind-round', round, unit.id);
      const battleKey = counterKey('h2030601-rewind-battle', 0, unit.id);
      const maxPerBattle = hasSkill(unit, '4203060163') ? 9 : 6;
      if (readCounter(unit, roundKey) >= 3 || readCounter(unit, battleKey) >= maxPerBattle) return false;

      bumpCounter(unit, roundKey, 1);
      bumpCounter(unit, battleKey, 1);

      const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;
      const startRatio = p.h2030601RoundHpSnapshot?.get(target.id) ?? 1;
      const minHealRatio = hasSkill(unit, '4203060161') ? 0.25 : 0.20;
      const rewindDelta = Math.max(0, Math.floor(target.maxHp * startRatio) - target.hp);
      const minHeal = Math.floor(effectiveMaxHp(target) * minHealRatio);
      const healAmount = Math.max(rewindDelta, minHeal);
      healUnit(unit, target, healAmount, hookState, { actionId });

      if (hasSkill(unit, '4203060161')) {
        healUnit(unit, unit, effectiveMaxHp(unit) * 0.05, hookState, { actionId });
      }
      if (hasSkill(unit, '4203060163')) {
        grantEnergy(unit, 100);
      }
      return null;
    }, {});

    return { timeRewind: true };
  },

  'h2030601-aw2-self-rewind': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== unit.id || !unit.alive) return false;
      if (unit.hp >= unit.maxHp * 0.40) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;

      const missing = Math.max(0, unit.maxHp - unit.hp);
      if (missing > 0) {
        healUnit(unit, unit, missing, state, { actionId, applyHealBonuses: false });
      }

      if (Array.isArray(unit.debuffs) && unit.debuffs.length) {
        const buffChanges = [];
        for (let i = unit.debuffs.length - 1; i >= 0; i--) {
          const entry = unit.debuffs[i];
          if (!CONTROL_TYPES.has(entry.type) && !entry.preventAction) continue;
          unit.debuffs.splice(i, 1);
          const tid = provenBuffTid(entry.type);
          if (tid) {
            buffChanges.push({
              aimId: unit.id,
              tid,
              overlay: Math.max(1, Number(entry.stacks ?? 1)),
              sign: BUFF_SIGN.REMOVE,
              casterId: Number(entry.source ?? 0) || 0,
              changeReason: BUFF_CHANGE_REASON.DISPEL,
              abilityId: 4203060162,
            });
          }
        }
        if (buffChanges.length && Array.isArray(state?.events)) {
          state.events.push({ kind: 'buff-change', id: actionId, buffs: buffChanges });
        }
      }
      return null;
    }, { oncePerBattle: true });
    return { aw2SelfRewind: true };
  },

  'h2030601-awakening': ({ rule }) => ({ awakeningTier: Number(rule.config?.tier ?? 1) }),

  'h2030601-mastery4-shiyun': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack' || !unit.alive) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: SHIYUN_ID,
        statType: 'damage-reduction',
        magnitude: 0.15,
        durationType: 'trigger-count',
        remainingTriggers: 1,
        trigger: 'damage-taken',
        source: unit.id,
        sourceSkill: '323060174',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    return { mastery4Shiyun: 0.15 };
  },
};
