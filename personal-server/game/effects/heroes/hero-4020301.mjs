/**
 * Hero 4020301 — 光枪守卫 (Light Lance Guard, Quality 40 SR Assassin)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (20 【战斗饥渴】).
 * Note: Legacy metadata-fallback entry 6910001053 is intentionally omitted.
 */

import {
  PROPRIETARY_HOOKS,
  applyControlOrDebuff,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  effectiveMaxHp,
  grantEnergy,
  hasModifier,
  hasSkill,
  healUnit,
  livingEnemies,
  makeCatalogSkill,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 4020301;
export const HERO_NAME = '光枪守卫';

const BATTLE_HUNGER_ID = 'h4020301-battle-hunger';
const S131_HIGHHP_ULT_ID = 'h4020301-s131-highhp-ult';
const M4_ATTACK_BONUS_ID = 'h4020301-m4-attack-bonus';
const M5_ULT_CRIT_ID = 'h4020301-m5-ult-crit';
const M5_ULT_COUNT_KEY = 'h4020301-m5-ult-count';

function hasBattleHunger(unit) {
  return hasModifier(unit?.debuffs, BATTLE_HUNGER_ID);
}

function makeTwinLanceEffects(multiplier) {
  return Array.from({ length: 4 }, () => ({
    targetGroup: 'hit-enemies',
    target: { targetType: 'single' },
    effect: { type: 'damage', damageType: 'physical', multiplier, canCrit: true },
    duration: { durationType: 'instant', rounds: 0 },
    chance: 1,
  }));
}

function makeHungerFollowUpSkill(targetId) {
  return {
    id: '1402030101',
    name: '破空双枪',
    type: 'Normal',
    killFollowUp: true,
    implementation: {
      effects: [{
        target: { targetType: 'single', filter: u => u.id === targetId },
        effect: { type: 'damage', damageType: 'physical', multiplier: 1.0, canCrit: true },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      }],
    },
  };
}

function ensureBattleHungerHooks(unit) {
  const p = proprietaryOf(unit);
  if (p.h4020301HungerRegistered) return;
  p.h4020301HungerRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
    if (!owner.alive || payload?.actor?.id !== owner.id) return false;
    const skillId = Number(payload?.skill?.id);
    if (skillId !== 2402030112 && skillId !== 2402030113) return false;
    const targetIds = new Set(hookState?.actionContext?.targetIds ?? []);
    if (!targetIds.size) return false;
    const round = Number(hookState?.round ?? 1);
    const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;
    for (const target of livingEnemies(hookState, owner.team)) {
      if (!targetIds.has(target.id)) continue;
      applyControlOrDebuff(owner, target, {
        id: BATTLE_HUNGER_ID,
        type: 'battle-hunger',
        statusType: 'battle-hunger',
        duration: 2,
        maxStacks: 1,
        stacks: 1,
        round,
        events: hookState?.events,
        actionId,
        abilityId: skillId,
      });
    }
    return null;
  }, {});

  registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
    const target = payload?.target;
    const harm = payload?.harm;
    if (!target?.alive || !harm || harm.dodged || harm.isStatusTick || harm.isConduction) return false;
    if (payload?.actionType !== 'attack') return false;
    const hunger = target.debuffs?.find(entry => entry.id === BATTLE_HUNGER_ID && entry.source === owner.id);
    if (!hunger) return false;

    const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;
    const dmgKey = counterKey('h4020301-hunger-dmg', actionId, target.id);
    if (readCounter(owner, dmgKey) === 0) {
      bumpCounter(owner, dmgKey, 1);
      const upgraded = hasSkill(owner, '4402030162');
      const targetRatio = upgraded ? 0.10 : 0.05;
      const capRatio = upgraded ? 0.15 : 0.10;
      const rawDmg = Math.min(effectiveMaxHp(target) * targetRatio, effectiveMaxHp(owner) * capRatio);
      if (rawDmg > 0) {
        dealBonusDamage(owner, target, rawDmg, hookState, {
          actionId,
          isStatusTick: true,
        });
      }
    }

    // Awakening 1 (40%) / Awakening 3 (100%): 友方普攻/绝招命中【战斗饥渴】目标时追加1次普攻/绝招
    if (!owner.alive || !target.alive) return null;
    if (payload?.actor?.team !== owner.team || hookState?.actionContext?.extra) return null;
    const assistChance = hasSkill(owner, '4402030163')
      ? 1.0
      : hasSkill(owner, '4402030161')
        ? 0.40
        : 0;
    if (!(assistChance > 0)) return null;

    const assistKey = counterKey('h4020301-hunger-assist', actionId, target.id);
    if (readCounter(owner, assistKey) > 0) return null;
    bumpCounter(owner, assistKey, 1);

    const rand = typeof hookState?.random === 'function' ? hookState.random : Math.random;
    if (assistChance >= 1.0 || rand() < assistChance) {
      return {
        kind: 'extra-action',
        actorId: owner.id,
        action: 'attack',
        reason: 'h4020301-hunger-assist',
        skill: makeHungerFollowUpSkill(target.id),
      };
    }
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2402030112',
    name: '双枪灭魔击',
    type: 'Ultimate',
    description: '对前方单体目标造成4段56%的伤害，并为目标附加{0}',
    ability: { tid: 2402030112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2402030112, type_des: 3, show_name: 602500719, skill_icon: 'Icon_Skill_andeluosi_n1.png', text: 601501084, detail_text: 0, feature: [20] },
    effectType: 'damage',
    targetType: 'single',
    energyCost: 1000,
    effects: makeTwinLanceEffects(0.56),
  }),
  makeCatalogSkill({
    id: '2402030113',
    name: '双枪灭魔击',
    type: 'Ultimate',
    description: '对前方单体目标造成4段62%的伤害，并为目标附加{0}',
    ability: { tid: 2402030113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2402030113, type_des: 3, show_name: 602500720, skill_icon: 'Icon_Skill_andeluosi_n1.png', text: 601501085, detail_text: 0, feature: [20] },
    effectType: 'damage',
    targetType: 'single',
    energyCost: 1000,
    effects: makeTwinLanceEffects(0.62),
  }),
  makeCatalogSkill({
    id: '3402030111',
    name: '战斗狂人',
    type: 'Passive',
    description: '终结技造成伤害的15%转化为自身生命',
    ability: { tid: 3402030111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3402030111, type_des: 2, show_name: 602500979, skill_icon: 'Icon_Skill_andeluosi_b1.png', text: 601502245, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3402030131',
    name: '强敌渴望',
    type: 'Passive',
    description: '释放终结技时，若敌方生命高于75%，则附加30%最终暴击率和10%的无视防御',
    ability: { tid: 3402030131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3402030131, type_des: 2, show_name: 602500981, skill_icon: 'Icon_Skill_andeluosi_b3.png', text: 601502247, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3402030151',
    name: '竭心双枪',
    type: 'Passive',
    description: '处于{0}状态的冒险者死亡时，光枪守卫会获得600点能量',
    ability: { tid: 3402030151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3402030151, type_des: 2, show_name: 602500983, skill_icon: 'Icon_Skill_andeluosi_b5.png', text: 601502249, detail_text: 0, feature: [20] },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4402030161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}的敌人受到友方普攻/绝招时，自身有40%概率会对该敌人追加1次普攻/绝招',
    ability: { tid: 4402030161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4402030161, type_des: 4, show_name: 602501150, skill_icon: 'Icon_Skill_juexing.png', text: 601503147, detail_text: 0, feature: [20] },
    effectType: 'damage',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '4402030162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}状态下受到的额外伤害提升为最大生命值的10%（不超过施法者最大生命值的15%）',
    ability: { tid: 4402030162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4402030162, type_des: 4, show_name: 602501151, skill_icon: 'Icon_Skill_juexing.png', text: 601503148, detail_text: 0, feature: [20] },
    effectType: 'damage',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '4402030163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}状态的敌人受到友方普攻/绝招时，自身必定会对该敌人追加1次普攻/绝招',
    ability: { tid: 4402030163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4402030163, type_des: 4, show_name: 602501152, skill_icon: 'Icon_Skill_juexing.png', text: 601503149, detail_text: 0, feature: [20] },
    effectType: 'damage',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '342030171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 342030171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342030171, type_des: 9, show_name: 6503341, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400241, detail_text: 0, feature: [] },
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
    id: '342030172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 342030172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342030172, type_des: 9, show_name: 6503342, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400242, detail_text: 0, feature: [] },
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
    id: '342030173',
    name: '弱点洞悉',
    type: 'Mastery',
    description: '进入战斗后，无视防御提升5%和命中率提升10%',
    ability: { tid: 342030173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342030173, type_des: 9, show_name: 6503343, skill_icon: 'mastery_skill_purple_01.png', text: 604400243, detail_text: 0, feature: [] },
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
    id: '342030174',
    name: '会心一击',
    type: 'Mastery',
    description: '普攻/绝招时，额外附加5%的无视防御和5%的最终伤害',
    ability: { tid: 342030174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342030174, type_des: 9, show_name: 6503344, skill_icon: 'mastery_skill_purple_02.png', text: 604400244, detail_text: 0, feature: [] },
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
      },
      {
        triggerType: 'on-attack',
        condition: null,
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
      },
      {
        triggerType: 'on-skill-use',
        condition: null,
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
      },
      {
        triggerType: 'on-skill-use',
        condition: null,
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
      },
    ],
  }),
  makeCatalogSkill({
    id: '342030175',
    name: '凌厉光刃',
    type: 'Mastery',
    description: '前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    ability: { tid: 342030175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342030175, type_des: 9, show_name: 6503345, skill_icon: 'mastery_skill_purple_03.png', text: 604400245, detail_text: 0, feature: [] },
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
      },
      {
        triggerType: 'on-ultimate-use',
        condition: null,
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
      },
    ],
  }),
];

export const RULES = [
  {
    skillId: '2402030112',
    kind: 'h4020301-ultimate-hunger',
    requires: ['对前方单体目标造成4段56%的伤害，并为目标附加'],
    evidence: '双枪灭魔击（阶2）：4段56%物理伤害并附加【战斗饥渴】（受普攻/绝招时额外受5%最大生命伤害，上限施法者10%最大生命，持续2回合）',
    config: {},
  },
  {
    skillId: '2402030113',
    kind: 'h4020301-ultimate-hunger',
    requires: ['对前方单体目标造成4段62%的伤害，并为目标附加'],
    evidence: '双枪灭魔击（阶3）：4段62%物理伤害并附加【战斗饥渴】（受普攻/绝招时额外受5%最大生命伤害，上限施法者10%最大生命，持续2回合）',
    config: {},
  },
  {
    skillId: '3402030111',
    kind: 'h4020301-passive-slot2',
    requires: ['终结技造成伤害的15%转化为自身生命'],
    evidence: '战斗狂人：终结技造成伤害的15%转化为自身生命',
    config: {},
  },
  {
    skillId: '3402030131',
    kind: 'h4020301-passive-slot4',
    requires: ['释放终结技时，若敌方生命高于75%，则附加30%最终暴击率和10%的无视防御'],
    evidence: '强敌渴望：释放终结技时，若敌方生命高于75%，则附加30%最终暴击率和10%的无视防御',
    config: {},
  },
  {
    skillId: '3402030151',
    kind: 'h4020301-passive-slot6',
    requires: ['状态的冒险者死亡时，光枪守卫会获得600点能量'],
    evidence: '竭心双枪：处于【战斗饥渴】状态的冒险者死亡时，光枪守卫获得600点能量',
    config: {},
  },
  {
    skillId: '4402030161',
    kind: 'h4020301-ultimate-hunger',
    requires: ['的敌人受到友方普攻/绝招时，自身有40%概率会对该敌人追加1次普攻/绝招'],
    evidence: '非凡觉醒1：【战斗饥渴】敌人受友方普攻/绝招时40%概率追加1次普攻/绝招',
    config: {},
  },
  {
    skillId: '4402030162',
    kind: 'h4020301-ultimate-hunger',
    requires: ['状态下受到的额外伤害提升为最大生命值的10%（不超过施法者最大生命值的15%）'],
    evidence: '非凡觉醒2：【战斗饥渴】额外伤害提升至10%最大生命（上限施法者15%最大生命）',
    config: {},
  },
  {
    skillId: '4402030163',
    kind: 'h4020301-ultimate-hunger',
    requires: ['状态的敌人受到友方普攻/绝招时，自身必定会对该敌人追加1次普攻/绝招'],
    evidence: '非凡觉醒3：【战斗饥渴】敌人受友方普攻/绝招时必定追加1次普攻/绝招',
    config: {},
  },
  {
    skillId: '342030174',
    kind: 'h4020301-mastery-4',
    requires: ['普攻/绝招时，额外附加5%的无视防御和5%的最终伤害'],
    evidence: '会心一击：普攻/绝招时，额外附加5%的无视防御和5%的最终伤害',
    config: { replaceTriggers: true },
  },
  {
    skillId: '342030175',
    kind: 'h4020301-mastery-5',
    requires: ['前3次释放终结技，额外附加15%的暴击率和20%暴击伤害'],
    evidence: '凌厉光刃：前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h4020301-ultimate-hunger': ({ unit }) => {
    ensureBattleHungerHooks(unit);
    return { battleHunger: true };
  },

  'h4020301-passive-slot2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const hpDamage = hookState?.actionContext?.damage?.get(owner.id)?.hpDamage ?? 0;
      if (!(hpDamage > 0)) return false;
      const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;
      healUnit(owner, owner, hpDamage * 0.15, hookState, { actionId });
      return null;
    }, {});
    return { ultLifesteal: 0.15 };
  },

  'h4020301-passive-slot4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const targets = typeof payload?.resolveTargets === 'function'
        ? payload.resolveTargets()
        : livingEnemies(hookState, owner.team).slice(0, 1);
      const target = targets.find(t => t?.alive && t.team !== owner.team);
      if (!target || !(target.maxHp > 0) || target.hp / target.maxHp <= 0.75) return false;
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: S131_HIGHHP_ULT_ID,
        actionType: 'ultimate',
        statModifiers: {
          'crit-rate': 0.30,
          'ignore-defense': 0.10,
        },
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: owner.id,
        sourceSkill: '3402030131',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(hookState?.round ?? 1) });
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== owner.id) return false;
      removeModifierById(owner.buffs, S131_HIGHHP_ULT_ID, owner.id);
      return null;
    }, {});
    return { highHpUltCrit: 0.30, highHpUltIgnoreDef: 0.10 };
  },

  'h4020301-passive-slot6': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload) => {
      if (!owner.alive) return false;
      const dead = payload?.unit;
      if (!dead || !hasBattleHunger(dead)) return false;
      grantEnergy(owner, 600);
      return null;
    }, {});
    return { hungerDeathEnergy: 600 };
  },

  'h4020301-mastery-4': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: M4_ATTACK_BONUS_ID,
      actionType: 'attack',
      statModifiers: {
        'ignore-defense': 0.05,
        'damage-bonus': 0.05,
      },
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '342030174',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { mastery4AttackBonus: true };
  },

  'h4020301-mastery-5': ({ unit }) => {
    const p = proprietaryOf(unit);
    if (p.h4020301M5Registered) return { mastery5First3Ults: true };
    p.h4020301M5Registered = true;
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      if (readCounter(owner, M5_ULT_COUNT_KEY) >= 3) return false;
      bumpCounter(owner, M5_ULT_COUNT_KEY, 1);
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: M5_ULT_CRIT_ID,
        actionType: 'ultimate',
        statModifiers: {
          'crit-rate': 0.15,
          'crit-damage': 0.20,
        },
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: owner.id,
        sourceSkill: '342030175',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(hookState?.round ?? 1) });
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== owner.id) return false;
      removeModifierById(owner.buffs, M5_ULT_CRIT_ID, owner.id);
      return null;
    }, {});
    return { mastery5First3Ults: true };
  },
};
