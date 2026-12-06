/**
 * Hero 2020401 — 哞哞号手 (Quality 40 SR, Camp 2 古域, Profession 2 冲锋)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (8 【焦热】).
 * Note: Legacy metadata-fallback entry 6910001025 is intentionally untouched/omitted.
 */

import {
  PROPRIETARY_HOOKS,
  applyControlOrDebuff,
  effectiveMaxHp,
  grantEnergy,
  hasModifier,
  hasSkill,
  healUnit,
  livingEnemies,
  makeCatalogSkill,
  proprietaryOf,
  registerHook,
  removeModifierById,
  statTotal,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 2020401;
export const HERO_NAME = '哞哞号手';

const JIAORE_ID = 'h2020401-jiaore';
const ULT_HIT_ID = 'h2020401-ult-hit';
const DEF_DOWN_ID = 'h2020401-def-down';
const M4_STATUS_HIT_ID = 'h2020401-m4-status-hit';

function statusChance(actor, target, baseChance) {
  return Math.max(0, Math.min(1, baseChance + statTotal(actor, 'status-hit') - statTotal(target, 'status-resist')));
}

function applyJiaore(actor, target, state, actionId, sourceSkill) {
  if (!target?.alive) return null;
  const evasionPenalty = hasSkill(actor, '322040175') ? -0.15 : -0.05;
  return applyControlOrDebuff(actor, target, {
    id: JIAORE_ID,
    type: JIAORE_ID,
    statModifiers: {
      'energy-bonus': -0.15,
      'evasion': evasionPenalty,
    },
    duration: 2,
    maxStacks: 1,
    stacks: 1,
    dispellable: true,
    round: Number(state?.round ?? 1),
    events: state?.events,
    actionId,
    abilityId: Number(sourceSkill) || 0,
  });
}

function applyDefDown(actor, target, state, actionId, sourceSkill) {
  if (!target?.alive) return null;
  const ratio = hasSkill(actor, '4202040163') ? -0.12 : -0.06;
  return applyControlOrDebuff(actor, target, {
    id: DEF_DOWN_ID,
    type: DEF_DOWN_ID,
    statType: 'defense-percent',
    magnitude: ratio,
    duration: 2,
    maxStacks: 1,
    stacks: 1,
    dispellable: true,
    round: Number(state?.round ?? 1),
    events: state?.events,
    actionId,
    abilityId: Number(sourceSkill) || 0,
  });
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2202040112',
    name: '先祖召唤',
    type: 'Ultimate',
    description: '对敌方全体目标造成75%的物理伤害，并有75%概率对目标施加{0}',
    ability: { tid: 2202040112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2202040112, type_des: 3, show_name: 602500673, skill_icon: 'Icon_Skill_minuotao_n1.png', text: 601501036, detail_text: 0, feature: [8] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit-enemies',
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 0.75, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '2202040113',
    name: '先祖召唤',
    type: 'Ultimate',
    description: '对敌方全体目标造成83%的物理伤害， 并有75%概率对目标施加{0}',
    ability: { tid: 2202040113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2202040113, type_des: 3, show_name: 602500674, skill_icon: 'Icon_Skill_minuotao_n1.png', text: 601501037, detail_text: 0, feature: [8] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit-enemies',
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 0.83, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3202040111',
    name: '先祖引领',
    type: 'Passive',
    description: '终结技附加30%的最终命中率',
    ability: { tid: 3202040111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3202040111, type_des: 2, show_name: 602500844, skill_icon: 'Icon_Skill_minuotao_b1.png', text: 601502105, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3202040131',
    name: '萨满仪式',
    type: 'Passive',
    description: '被施加{0}的敌方普攻/绝招时，自身获得60点能量和1%的最大生命值',
    ability: { tid: 3202040131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3202040131, type_des: 2, show_name: 602500846, skill_icon: 'Icon_Skill_minuotao_b3.png', text: 601502107, detail_text: 0, feature: [8] },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3202040151',
    name: '战斗号角',
    type: 'Passive',
    description: '释放终结技后，再释放1次额外追击，对敌方全体造成50%的物理伤害',
    ability: { tid: 3202040151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3202040151, type_des: 2, show_name: 602500848, skill_icon: 'Icon_Skill_minuotao_b5.png', text: 601502109, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4202040161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '第二次释放终结技，会使已经处于{0}状态的敌人防御下降6%',
    ability: { tid: 4202040161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4202040161, type_des: 4, show_name: 602501075, skill_icon: 'Icon_Skill_juexing.png', text: 601503066, detail_text: 0, feature: [8] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4202040162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '第二次释放终结技，有45%概率对未处于{0}状态的敌人施加{0}状态',
    ability: { tid: 4202040162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4202040162, type_des: 4, show_name: 602501076, skill_icon: 'Icon_Skill_juexing.png', text: 601503067, detail_text: 0, feature: [8] },
    effectType: 'status',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4202040163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '第二次释放终结技，对未处于{0}状态的敌人施加{0}的概率提升至75%；使已经处于{0}状态的敌人减防系数提升至12%',
    ability: { tid: 4202040163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4202040163, type_des: 4, show_name: 602501077, skill_icon: 'Icon_Skill_juexing.png', text: 601503068, detail_text: 0, feature: [8] },
    effectType: 'status',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '322040171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 322040171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322040171, type_des: 9, show_name: 6503211, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400111, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '322040172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 322040172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322040172, type_des: 9, show_name: 6503212, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400112, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '322040173',
    name: '弱点洞悉',
    type: 'Mastery',
    description: '进入战斗后，无视防御提升5%和命中率提升10%',
    ability: { tid: 322040173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322040173, type_des: 9, show_name: 6503213, skill_icon: 'mastery_skill_gold_01.png', text: 604400113, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'hit-rate', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'hit-rate', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '322040174',
    name: '迎头痛击',
    type: 'Mastery',
    description: '普攻/绝招后，自身异常状态命中提升30%，持续1回合',
    ability: { tid: 322040174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322040174, type_des: 9, show_name: 6503214, skill_icon: 'mastery_skill_gold_02.png', text: 604400114, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'status-hit', magnitude: 0.3, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '322040175',
    name: '无处遁形',
    type: 'Mastery',
    description: '【焦热】在原加成之上额外降低10%最终闪避',
    ability: { tid: 322040175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322040175, type_des: 9, show_name: 6503215, skill_icon: 'mastery_skill_gold_03.png', text: 604400115, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
];

export const RULES = [
  ...['2202040112', '2202040113'].map(skillId => ({
    skillId,
    kind: 'h2020401-ultimate',
    requires: ['对敌方全体目标造成', '有75%概率对目标施加{0}'],
    evidence: '对敌方全体造成75%/83%物理伤害，75%概率施加【焦热】（-15%回能速度、-5%最终闪避，持续2回合；专精5额外-10%最终闪避）',
    config: {},
  })),
  {
    skillId: '3202040111',
    kind: 'h2020401-slot2',
    requires: ['终结技附加30%的最终命中率'],
    evidence: '终结技附加30%最终命中率',
    config: {},
  },
  {
    skillId: '3202040131',
    kind: 'h2020401-slot4',
    requires: ['被施加{0}的敌方普攻/绝招时，自身获得60点能量和1%的最大生命值'],
    evidence: '被施加【焦热】的敌方普攻/绝招时，自身获得60点能量和1%的最大生命值',
    config: {},
  },
  {
    skillId: '3202040151',
    kind: 'h2020401-slot6',
    requires: ['释放终结技后，再释放1次额外追击，对敌方全体造成50%的物理伤害'],
    evidence: '释放终结技后，再释放1次额外追击，对敌方全体造成50%物理伤害',
    config: {},
  },
  {
    skillId: '4202040161',
    kind: 'h2020401-awakening',
    requires: ['第二次释放终结技，会使已经处于{0}状态的敌人防御下降6%'],
    evidence: '第二次释放终结技使已处于【焦热】的敌人防御下降6%',
    config: { tier: 1 },
  },
  {
    skillId: '4202040162',
    kind: 'h2020401-awakening',
    requires: ['第二次释放终结技，有45%概率对未处于{0}状态的敌人施加{0}状态'],
    evidence: '第二次释放终结技有45%概率对未处于【焦热】的敌人施加【焦热】',
    config: { tier: 2 },
  },
  {
    skillId: '4202040163',
    kind: 'h2020401-awakening',
    requires: ['第二次释放终结技，对未处于{0}状态的敌人施加{0}的概率提升至75%；使已经处于{0}状态的敌人减防系数提升至12%'],
    evidence: '第二次释放终结技对未处于【焦热】的敌人施加【焦热】概率升至75%，已处于【焦热】敌人减防升至12%',
    config: { tier: 3 },
  },
  {
    skillId: '322040174',
    kind: 'h2020401-m4',
    requires: ['普攻/绝招后，自身异常状态命中提升30%，持续1回合'],
    evidence: '普攻/绝招后，自身异常状态命中+30%，持续1回合',
    config: { replaceTriggers: true },
  },
  {
    skillId: '322040175',
    kind: 'h2020401-m5',
    requires: ['【焦热】在原加成之上额外降低10%最终闪避'],
    evidence: '【焦热】额外降低10%最终闪避',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h2020401-ultimate': ({ unit, skill }) => {
    const p = proprietaryOf(unit);
    if (p.h2020401UltRegistered) return { registered: true };
    p.h2020401UltRegistered = true;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !owner.alive) return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const targets = livingEnemies(state, owner.team).filter(e => !targetIds.size || targetIds.has(e.id));
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const rand = () => (state?.random ? state.random() : 0.5);

      if (payload?.skill?.h2020401HornFollowUp) {
        const hasA1 = hasSkill(owner, '4202040161') || hasSkill(owner, '4202040163');
        const hasA2 = hasSkill(owner, '4202040162') || hasSkill(owner, '4202040163');
        const applyBase = hasSkill(owner, '4202040163') ? 0.75 : 0.45;
        for (const target of targets) {
          if (hasModifier(target.debuffs, JIAORE_ID)) {
            if (hasA1) applyDefDown(owner, target, state, actionId, hasSkill(owner, '4202040163') ? '4202040163' : '4202040161');
          } else if (hasA2 && rand() < statusChance(owner, target, applyBase)) {
            applyJiaore(owner, target, state, actionId, hasSkill(owner, '4202040163') ? '4202040163' : '4202040162');
          }
        }
        return null;
      }

      p.h2020401UltCount = (p.h2020401UltCount || 0) + 1;
      const isSecondWithoutHorn = !hasSkill(owner, '3202040151') && p.h2020401UltCount === 2;
      const hasA1 = hasSkill(owner, '4202040161') || hasSkill(owner, '4202040163');
      for (const target of targets) {
        if (isSecondWithoutHorn && hasModifier(target.debuffs, JIAORE_ID) && hasA1) {
          applyDefDown(owner, target, state, actionId, hasSkill(owner, '4202040163') ? '4202040163' : '4202040161');
        }
        if (rand() < statusChance(owner, target, 0.75)) {
          applyJiaore(owner, target, state, actionId, String(skill.id));
        }
      }
      return null;
    }, {});
    return { ultimateJiaore: true };
  },

  'h2020401-slot2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !owner.alive) return false;
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: ULT_HIT_ID,
        statType: 'hit-rate',
        magnitude: 0.30,
        durationType: 'permanent',
        source: owner.id,
        sourceSkill: '3202040111',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== owner.id) return false;
      removeModifierById(owner.buffs, ULT_HIT_ID, owner.id);
      return null;
    }, {});
    return { ultimateHitRate: 0.30 };
  },

  'h2020401-slot4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!owner.alive) return false;
      const actor = payload?.actor;
      if (!actor || actor.team === owner.team || payload?.actionType !== 'attack') return false;
      if (!hasModifier(actor.debuffs, JIAORE_ID)) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      grantEnergy(owner, 60);
      healUnit(owner, owner, effectiveMaxHp(owner) * 0.01, state, { actionId });
      return null;
    }, {});
    return { shamanRitual: true };
  },

  'h2020401-slot6': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!owner.alive || payload?.extra || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      if (!livingEnemies(state, owner.team).length) return false;
      const baseSkill = payload.skill;
      return {
        kind: 'extra-action',
        action: 'ultimate',
        actorId: owner.id,
        reason: 'h2020401-battle-horn',
        skill: {
          ...(baseSkill ?? { id: '3202040151', name: '战斗号角', type: 'Ultimate', status: 'Executable' }),
          h2020401HornFollowUp: true,
          implementation: {
            ...(baseSkill?.implementation ?? {}),
            effects: [{
              targetGroup: 'hit-enemies',
              target: { targetType: 'all-enemies' },
              effect: { type: 'damage', damageType: 'physical', multiplier: 0.50, canCrit: true },
              duration: { durationType: 'instant', rounds: 0 },
              chance: 1,
            }],
          },
        },
      };
    }, {});
    return { battleHornFollowUp: 0.50 };
  },

  'h2020401-awakening': ({ rule }) => ({ awakeningTier: Number(rule.config.tier ?? 1) }),

  'h2020401-m4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'attack' || !owner.alive) return false;
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: M4_STATUS_HIT_ID,
        statType: 'status-hit',
        magnitude: 0.30,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: owner.id,
        sourceSkill: '322040174',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    return { mastery4StatusHit: 0.30 };
  },

  'h2020401-m5': () => ({ jiaoreExtraEvasionDrop: 0.10 }),
};
