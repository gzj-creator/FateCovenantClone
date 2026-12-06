/**
 * Hero 1030701 — 罪欲夜影 (Sin Shadow, Quality 50 SSR Defense / Camp 1 极夜)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (137 【鞭挞】, 138 【精神掌控】, 139 【疼痛快感】).
 */

import {
  PROPRIETARY_HOOKS,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  effectiveDefense,
  effectiveMaxHp,
  grantShield,
  hasModifier,
  hasSkill,
  isFrontLoc,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  pickHighestAttack,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 1030701;
export const HERO_NAME = '罪欲夜影';

const NUMB_DR_ID = 'h1030701-numb-dr';
const PAIN_PLEASURE_ID = 'h1030701-pain-pleasure';
const MIND_CONTROL_ID = 'h1030701-mind-control';
const SIN_DOMAIN_BUFF_ID = 'h1030701-sin-domain-buff';
const SIN_DOMAIN_PEN_RESIST_ID = 'h1030701-sin-domain-pen-resist';
const M5_SHIELD_DR_ID = 'h1030701-m5-shield-dr';

function applyWhiplash(caster, target, state) {
  if (!target?.alive) return null;
  target.debuffs ??= [];
  const round = Number.isFinite(Number(state?.round)) ? Number(state.round) : null;
  const existing = target.debuffs.find(d => d.type === 'whiplash' && d.source === caster.id);
  if (existing) {
    existing.stacks = Math.min(10, Math.max(1, Number(existing.stacks ?? 1)) + 1);
    existing.appliedRound = round;
    return existing;
  }
  const entry = {
    id: `h1030701-whiplash-${caster.id}`,
    type: 'whiplash',
    statusType: 'whiplash',
    source: caster.id,
    sourceSkill: '4103070161',
    stacks: 1,
    maxStacks: 10,
    dispellable: true,
    durationType: 'permanent',
    duration: 0,
    remainingRounds: 0,
    appliedRound: round,
    statModifiers: { 'damage-bonus': -0.05, 'crit-rate': -0.05, 'crit-damage': -0.05 },
  };
  target.debuffs.push(entry);
  return entry;
}

function syncShieldDr(unit, state) {
  unit.buffs ??= [];
  if (unit.alive && (unit.shield || 0) > 0) {
    upsertModifier(unit.buffs, {
      id: M5_SHIELD_DR_ID,
      statType: 'damage-reduction',
      magnitude: 0.08,
      dispellable: false,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '313070175',
    }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
  } else {
    removeModifierById(unit.buffs, M5_SHIELD_DR_ID, unit.id);
  }
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2103070113',
    name: '无情鞭挞',
    type: 'Ultimate',
    description: '对敌方全体目标，造成83%的物理伤害，并附加1层{0}，持续到战斗结束',
    ability: { tid: 2103070113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2103070113, type_des: 3, show_name: 602501242, skill_icon: 'Icon_Skill_zuiyuyeying_n1.png', text: 601501108, detail_text: 0, feature: [137] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit',
        target: { targetType: 'all-enemies' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 0.83 },
      },
      {
        targetGroup: 'hit',
        target: { targetType: 'all-enemies' },
        effect: {
          type: 'status',
          statusType: 'whiplash',
          maxStacks: 10,
          statModifiers: { 'damage-bonus': -0.05, 'crit-rate': -0.05, 'crit-damage': -0.05 },
        },
        duration: { durationType: 'permanent' },
      },
    ],
  }),
  makeCatalogSkill({
    id: '3103070111',
    name: '无感',
    type: 'Passive',
    description: '进入战斗后，提升自身10%伤害减免',
    ability: { tid: 3103070111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103070111, type_des: 2, show_name: 602501243, skill_icon: 'Icon_Skill_zuiyuyeying_b1.png', text: 601502304, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '3103070131',
    name: '痛苦渴望',
    type: 'Passive',
    description: '每次受到攻击为我方同排冒险者施加{0}',
    ability: { tid: 3103070131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103070131, type_des: 2, show_name: 602501245, skill_icon: 'Icon_Skill_zuiyuyeying_b3.png', text: 601502306, detail_text: 0, feature: [139] },
    effectType: 'stat-modifier',
    targetType: 'front-row-allies',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '3103070151',
    name: '玩弄股掌',
    type: 'Passive',
    description: '每回合结束时，对敌方造成伤害最多的冒险者施加{0}，不可抵抗不可驱散，持续至下回合结束',
    ability: { tid: 3103070151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103070151, type_des: 2, show_name: 602501247, skill_icon: 'Icon_Skill_zuiyuyeying_b5.png', text: 601502308, detail_text: 0, feature: [138] },
    effectType: 'status',
    targetType: 'single',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103070161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【女王之威】罪域夜影每次受到攻击时，为我方全体施加自身生命上限5%的可叠加护盾，持续2回合，每回合最多触发2次；且每受击3次，为敌方全体附加1层{0}，持续到战斗结束',
    ability: { tid: 4103070161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103070161, type_des: 4, show_name: 602501248, skill_icon: 'Icon_Skill_juexing.png', text: 601503183, detail_text: 0, feature: [137] },
    effectType: 'shield',
    targetType: 'all-allies',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103070162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}效果得到强化，被施加{0}的目标对罪欲夜影以外的目标造成所有伤害降低提升至60%；反弹伤害提升至罪欲夜影防御值的100%（不超过罪域夜影最大生命值的10%）',
    ability: { tid: 4103070162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103070162, type_des: 4, show_name: 602501249, skill_icon: 'Icon_Skill_juexing.png', text: 601503184, detail_text: 0, feature: [138] },
    effectType: 'status',
    targetType: 'single',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103070163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【罪域降临】首回合为全场所有冒险者（不分敌我）提升40%伤害减免、40%抗暴率和20%无视防御抵抗，持续至回合结束',
    ability: { tid: 4103070163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103070163, type_des: 4, show_name: 602501250, skill_icon: 'Icon_Skill_juexing.png', text: 601503185, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '313070171',
    name: '冷血',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 313070171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313070171, type_des: 9, show_name: 6503832, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400296, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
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
    }],
  }),
  makeCatalogSkill({
    id: '313070172',
    name: '酷刑',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 313070172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313070172, type_des: 9, show_name: 6503833, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400297, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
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
    }],
  }),
  makeCatalogSkill({
    id: '313070173',
    name: '读心',
    type: 'Mastery',
    description: '进入战斗后，抗暴率提升5%和暴击伤害减免提升10%',
    ability: { tid: 313070173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313070173, type_des: 9, show_name: 6503834, skill_icon: 'mastery_skill_purple_01.png', text: 604400298, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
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
        maxTriggers: 1,
        oncePerBattle: true,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-resist', magnitude: 0.05, isPercentage: true },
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
          effect: { type: 'stat-modifier', statType: 'crit-damage-reduction', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
      },
    ],
  }),
  makeCatalogSkill({
    id: '313070174',
    name: '把玩',
    type: 'Mastery',
    description: '普攻/绝招后，30%概率给自己附加5%生命上限的护盾',
    ability: { tid: 313070174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313070174, type_des: 9, show_name: 6503835, skill_icon: 'mastery_skill_purple_02.png', text: 604400299, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'self',
    energyCost: 0,
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'shield', shieldType: 'percent-max-hp', multiplier: 0.05 },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 0.3,
    }],
  }),
  makeCatalogSkill({
    id: '313070175',
    name: '罪灭',
    type: 'Mastery',
    description: '自身有护盾时，获得8%最终伤害减免',
    ability: { tid: 313070175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313070175, type_des: 9, show_name: 6503836, skill_icon: 'mastery_skill_purple_03.png', text: 604400300, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true },
      duration: { durationType: 'conditional', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '6910001059',
    name: 'Skill 6910001059',
    type: 'Passive',
    description: '',
    ability: { tid: 6910001059, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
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
    skillId: '3103070111',
    kind: 'h1030701-numb',
    requires: ['进入战斗后，提升自身10%伤害减免'],
    evidence: '进入战斗后，提升自身10%伤害减免',
    config: {},
  },
  {
    skillId: '3103070131',
    kind: 'h1030701-pain-desire',
    requires: ['每次受到攻击为我方同排冒险者施加{0}'],
    evidence: '每次受到攻击为我方同排冒险者施加【疼痛快感】：每层提升2%防御、4%伤害减免，持续到战斗结束，最多叠加5层，防御型冒险者获得效果翻倍',
    config: {},
  },
  {
    skillId: '3103070151',
    kind: 'h1030701-mind-control',
    requires: ['每回合结束时，对敌方造成伤害最多的冒险者施加{0}，不可抵抗不可驱散，持续至下回合结束'],
    evidence: '每回合结束时，对敌方造成伤害最多的冒险者施加【精神掌控】，不可抵抗不可驱散，持续至下回合结束',
    config: {},
  },
  {
    skillId: '4103070161',
    kind: 'h1030701-queen-might',
    requires: ['【女王之威】罪域夜影每次受到攻击时，为我方全体施加自身生命上限5%的可叠加护盾，持续2回合，每回合最多触发2次；且每受击3次，为敌方全体附加1层{0}，持续到战斗结束'],
    evidence: '【女王之威】罪域夜影每次受到攻击时，为我方全体施加自身生命上限5%的可叠加护盾，持续2回合，每回合最多触发2次；且每受击3次，为敌方全体附加1层【鞭挞】，持续到战斗结束',
    config: {},
  },
  {
    skillId: '4103070162',
    kind: 'h1030701-awakening-2',
    requires: ['{0}效果得到强化，被施加{0}的目标对罪欲夜影以外的目标造成所有伤害降低提升至60%；反弹伤害提升至罪欲夜影防御值的100%（不超过罪域夜影最大生命值的10%）'],
    evidence: '【精神掌控】效果得到强化，被施加【精神掌控】的目标对罪欲夜影以外的目标造成所有伤害降低提升至60%；反弹伤害提升至罪欲夜影防御值的100%（不超过罪域夜影最大生命值的10%）',
    config: {},
  },
  {
    skillId: '4103070163',
    kind: 'h1030701-sin-domain',
    requires: ['【罪域降临】首回合为全场所有冒险者（不分敌我）提升40%伤害减免、40%抗暴率和20%无视防御抵抗，持续至回合结束'],
    evidence: '【罪域降临】首回合为全场所有冒险者（不分敌我）提升40%伤害减免、40%抗暴率和20%无视防御抵抗，持续至回合结束',
    config: {},
  },
  {
    skillId: '313070174',
    kind: 'h1030701-mastery-4',
    requires: ['普攻/绝招后，30%概率给自己附加5%生命上限的护盾'],
    evidence: '普攻/绝招后，30%概率给自己附加5%生命上限的护盾',
    config: { replaceTriggers: true },
  },
  {
    skillId: '313070175',
    kind: 'h1030701-mastery-5',
    requires: ['自身有护盾时，获得8%最终伤害减免'],
    evidence: '自身有护盾时，获得8%最终伤害减免',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h1030701-numb': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: NUMB_DR_ID,
      statType: 'damage-reduction',
      magnitude: 0.10,
      dispellable: false,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3103070111',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { dr: 0.10 };
  },

  'h1030701-pain-desire': ({ unit }) => {
    const p = proprietaryOf(unit);
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== unit.id || payload?.actor?.team === unit.team) return false;
      if (payload?.harm?.isStatusTick || payload?.harm?.isConduction) return false;
      const actionId = payload?.actionId ?? 0;
      if (actionId > 0 && p.h1030701LastPainActionId === actionId) return false;
      p.h1030701LastPainActionId = actionId;

      const selfFront = isFrontLoc(unit.loc);
      const round = Number(state?.round ?? 1);
      for (const ally of livingTeam(state, unit.team)) {
        if (isFrontLoc(ally.loc) !== selfFront) continue;
        const mult = Number(ally.profession) === 4 ? 2 : 1;
        ally.buffs ??= [];
        upsertModifier(ally.buffs, {
          id: PAIN_PLEASURE_ID,
          statModifiers: { 'defense-percent': 0.02 * mult, 'damage-reduction': 0.04 * mult },
          dispellable: false,
          durationType: 'permanent',
          source: unit.id,
          sourceSkill: '3103070131',
        }, { maxStacks: 5, stacksToAdd: 1, round });
      }
      return null;
    }, {});
    return { painPleasureMaxStacks: 5 };
  },

  'h1030701-mind-control': ({ unit }) => {
    const p = proprietaryOf(unit);
    p.h1030701EnemyDamage = new Map();

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      const actor = payload?.actor;
      const target = payload?.target;
      const harm = payload?.harm;
      if (!actor || !target || !harm || harm.dodged || harm.isStatusTick || harm.isConduction) return false;

      // Record enemy damage dealt
      if (actor.team !== unit.team && Number(harm.value) > 0) {
        p.h1030701EnemyDamage.set(actor.id, (p.h1030701EnemyDamage.get(actor.id) || 0) + Number(harm.value));
      }

      if (!unit.alive || !hasModifier(actor.debuffs, MIND_CONTROL_ID)) return false;

      const hasA2 = hasSkill(unit, '4103070162');
      if (target.id === unit.id && actor.alive) {
        const defRatio = hasA2 ? 1.00 : 0.60;
        const hpCapRatio = hasA2 ? 0.10 : 0.06;
        const reflectRaw = Math.min(effectiveDefense(unit) * defRatio, effectiveMaxHp(unit) * hpCapRatio);
        dealBonusDamage(unit, actor, reflectRaw, state, {
          isTrueDamage: true,
          canCrit: false,
          actionId: payload?.actionId ?? 0,
        });
      } else if (target.team === unit.team && target.id !== unit.id && target.alive) {
        const reduceRatio = hasA2 ? 0.60 : 0.30;
        const hpDmg = Math.max(0, Number(harm.hpDamage ?? (harm.oldHp - target.hp)));
        const refunded = Math.floor(hpDmg * reduceRatio);
        if (refunded > 0) {
          target.hp = Math.min(harm.oldHp, target.hp + refunded);
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      if (!unit.alive) return false;
      const enemies = livingEnemies(state, unit.team);
      if (!enemies.length) return false;
      const chosen = [...enemies].sort((a, b) =>
        ((p.h1030701EnemyDamage.get(b.id) || 0) - (p.h1030701EnemyDamage.get(a.id) || 0))
        || (a.loc - b.loc) || (a.id - b.id))[0]
        ?? pickHighestAttack(enemies, 1)[0];
      if (!chosen) return false;

      // Clear previous mind-control mark so only the current top dealer holds it
      for (const enemy of enemies) {
        removeModifierById(enemy.debuffs, MIND_CONTROL_ID, unit.id);
        if (enemy.proprietary?.tauntTargetId === unit.id) enemy.proprietary.tauntTargetId = null;
      }

      chosen.debuffs ??= [];
      upsertModifier(chosen.debuffs, {
        id: MIND_CONTROL_ID,
        type: 'mind-control',
        statusType: 'mind-control',
        dispellable: false,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '3103070151',
      }, { maxStacks: 1, stacksToAdd: 1, round: payload?.round ?? state?.round ?? 1 });
      proprietaryOf(chosen).tauntTargetId = unit.id;
      return null;
    }, {});

    return { mindControl: true };
  },

  'h1030701-queen-might': ({ unit }) => {
    const p = proprietaryOf(unit);
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== unit.id || !unit.alive) return false;
      if (payload?.actor?.team === unit.team) return false;
      if (payload?.harm?.isStatusTick || payload?.harm?.isConduction) return false;

      const round = Number(state?.round ?? 1);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;

      const shieldKey = counterKey('h1030701-a1-shield', round, unit.id);
      if (readCounter(unit, shieldKey) < 2) {
        bumpCounter(unit, shieldKey, 1);
        const shieldAmt = effectiveMaxHp(unit) * 0.05;
        for (const ally of livingTeam(state, unit.team)) {
          grantShield(ally, shieldAmt, state, { actionId, rounds: 2 });
        }
      }

      p.h1030701HitCount = (p.h1030701HitCount || 0) + 1;
      if (p.h1030701HitCount % 3 === 0) {
        for (const enemy of livingEnemies(state, unit.team)) {
          applyWhiplash(unit, enemy, state);
        }
      }
      return null;
    }, {});

    return { awakeningTier: 1, shieldRatio: 0.05, whiplashEveryHits: 3 };
  },

  'h1030701-awakening-2': () => ({ awakeningTier: 2 }),

  'h1030701-sin-domain': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (Number(payload?.round) !== 1 || !unit.alive) return false;
      for (const fighter of state?.allUnits ?? []) {
        if (!fighter?.alive) continue;
        fighter.buffs ??= [];
        upsertModifier(fighter.buffs, {
          id: SIN_DOMAIN_BUFF_ID,
          statModifiers: { 'damage-reduction': 0.40, 'crit-resist': 0.40 },
          dispellable: false,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '4103070163',
        }, { maxStacks: 1, stacksToAdd: 1, round: 1 });
        fighter.debuffs ??= [];
        upsertModifier(fighter.debuffs, {
          id: SIN_DOMAIN_PEN_RESIST_ID,
          statType: 'ignore-defense',
          magnitude: -0.20,
          dispellable: false,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '4103070163',
        }, { maxStacks: 1, stacksToAdd: 1, round: 1 });
      }
      return null;
    }, { oncePerBattle: true });
    return { awakeningTier: 3, sinDomainRound: 1 };
  },

  'h1030701-mastery-4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack' || !unit.alive) return false;
      const rand = state?.random ?? Math.random;
      if (rand() < 0.30) {
        grantShield(unit, effectiveMaxHp(unit) * 0.05, state, {
          actionId: payload?.actionId ?? state?.currentActionId ?? 0,
        });
      }
      return null;
    }, {});
    return { basicShieldChance: 0.30, ratio: 0.05 };
  },

  'h1030701-mastery-5': ({ unit }) => {
    for (const hookName of [
      PROPRIETARY_HOOKS.ROUND_START,
      PROPRIETARY_HOOKS.ACTION_START,
      PROPRIETARY_HOOKS.BEFORE_ACTION,
      PROPRIETARY_HOOKS.DAMAGE_TAKEN,
      PROPRIETARY_HOOKS.ACTION_END,
      PROPRIETARY_HOOKS.ROUND_END,
    ]) {
      registerHook(unit, hookName, (owner, payload, state) => {
        syncShieldDr(unit, state);
        return null;
      }, {});
    }
    return { shieldDr: 0.08 };
  },
};
