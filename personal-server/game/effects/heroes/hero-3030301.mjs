/**
 * Hero 3030301 — 厉火之咒 (Lina / Curse of Fierce Fire, Quality 50 SSR Elemental Attack)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (4 【燃烧】, 42 【灵魂烈焰】).
 */

import {
  PROPRIETARY_HOOKS,
  applyControlOrDebuff,
  byLoc,
  dealBonusDamage,
  effectiveAttack,
  effectiveMaxHp,
  grantEnergy,
  hasSkill,
  healUnit,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  registerHook,
} from './hero-helpers.mjs';
import { runHooks } from '../proprietary-state.mjs';

export const HERO_ID = 3030301;
export const HERO_NAME = '厉火之咒';

const SOUL_FLAME_ID = 'h3030301-soul-flame';

function hasBurnOrSoulFlame(unit) {
  return Boolean(unit?.debuffs?.some(entry =>
    entry.type === 'burn'
    || entry.statusType === 'burn'
    || entry.id === SOUL_FLAME_ID
    || entry.type === 'soul-flame'
  ));
}

function withFlag(skill, extraImpl) {
  return { ...skill, implementation: { ...skill.implementation, ...extraImpl } };
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2303030113',
    name: '炽魂焰斩',
    type: 'Ultimate',
    description: '对敌方全体造成83%的魔法伤害，并有50%概率施加{0}',
    ability: { tid: 2303030113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2303030113, type_des: 3, show_name: 602500699, skill_icon: 'Icon_Skill_lina_n1.png', text: 601501050, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'all-enemies' },
        effect: { type: 'damage', damageType: 'magical', multiplier: 0.83, canCrit: true },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'all-enemies' },
        effect: {
          type: 'status',
          statusType: 'burn',
          stacks: 1,
          maxStacks: 99,
          dispellable: true,
          roundStartDamage: { attackRatio: 0.2 },
          sourceSkill: '2303030113',
        },
        duration: { durationType: 'timed', rounds: 2 },
        chance: 0.5,
      },
    ],
  }),
  makeCatalogSkill({
    id: '3303030111',
    name: '魔焰之女',
    type: 'Passive',
    description: '终结技对有{0}和{1}状态的目标额外造成攻击力20%的魔法伤害',
    ability: { tid: 3303030111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3303030111, type_des: 2, show_name: 602500909, skill_icon: 'Icon_Skill_lina_b1.png', text: 601502140, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '3303030131',
    name: '怒炎盛放',
    type: 'Passive',
    description: '回合开始时，每存在1个{0}或{1}的敌人，自身获得40能量并回复1%最大生命值，最多获得240点能量和6%最大生命值',
    ability: { tid: 3303030131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3303030131, type_des: 2, show_name: 602500911, skill_icon: 'Icon_Skill_lina_b3.png', text: 601502142, detail_text: 0 },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3303030151',
    name: '灵魂灼烧',
    type: 'Passive',
    description: '释放终结技时，有40%的概率对有{0}/{1}状态的单位再施加1层{1}',
    ability: { tid: 3303030151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3303030151, type_des: 2, show_name: 602500913, skill_icon: 'Icon_Skill_lina_b5.png', text: 601502144, detail_text: 0 },
    effectType: 'status',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4303030161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【灵魂灼烧】中{0}的触发概率上升至70%',
    ability: { tid: 4303030161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4303030161, type_des: 4, show_name: 602501114, skill_icon: 'Icon_Skill_juexing.png', text: 601503084, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4303030162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【怒炎盛放】的回能效果额外对能量最少的队友生效，其效果系数为施法者的50%',
    ability: { tid: 4303030162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4303030162, type_des: 4, show_name: 602501115, skill_icon: 'Icon_Skill_juexing.png', text: 601503085, detail_text: 0 },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4303030163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【怒炎盛放】的回能效果额外对能量最少的队友生效，系数提升至100%',
    ability: { tid: 4303030163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4303030163, type_des: 4, show_name: 602501116, skill_icon: 'Icon_Skill_juexing.png', text: 601503086, detail_text: 0 },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '333030171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 333030171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333030171, type_des: 9, show_name: 6503241, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400141, detail_text: 0 },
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
    }],
    notes: 'Mastery: final damage bonus +5% on battle start.',
  }),
  makeCatalogSkill({
    id: '333030172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 333030172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333030172, type_des: 9, show_name: 6503242, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400142, detail_text: 0 },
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
    }],
    notes: 'Mastery: attack +5% on battle start.',
  }),
  makeCatalogSkill({
    id: '333030173',
    name: '直击要害',
    type: 'Mastery',
    description: '进入战斗后，暴击率提升5%和暴击伤害加成提升10%',
    ability: { tid: 333030173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333030173, type_des: 9, show_name: 6503243, skill_icon: 'mastery_skill_red_01.png', text: 604400143, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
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
  withFlag(makeCatalogSkill({
    id: '333030174',
    name: '炽星魔焰',
    type: 'Mastery',
    description: '普攻/绝招后，30%概率给目标额外附加1层【燃烧】，持续2回合',
    ability: { tid: 333030174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333030174, type_des: 9, show_name: 6503244, skill_icon: 'mastery_skill_red_02.png', text: 604400144, detail_text: 0 },
    effectType: 'status',
    targetType: 'single',
    effects: [{
      target: { targetType: 'single' },
      effect: {
        type: 'status',
        statusType: 'burn',
        duration: 2,
        stacks: 1,
        maxStacks: 99,
        dispellable: true,
        roundStartDamage: { attackRatio: 0.2 },
        sourceSkill: '333030174',
      },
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
          effect: {
            type: 'status',
            statusType: 'burn',
            duration: 2,
            stacks: 1,
            maxStacks: 99,
            dispellable: true,
            roundStartDamage: { attackRatio: 0.2 },
            sourceSkill: '333030174',
          },
          duration: { durationType: 'timed', rounds: 2 },
          chance: 0.3,
        },
        priority: 0,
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
          effect: {
            type: 'status',
            statusType: 'burn',
            duration: 2,
            stacks: 1,
            maxStacks: 99,
            dispellable: true,
            roundStartDamage: { attackRatio: 0.2 },
            sourceSkill: '333030174',
          },
          duration: { durationType: 'timed', rounds: 2 },
          chance: 0.3,
        },
        priority: 0,
      },
    ],
  }), { requiresInvestigation: true }),
  // CRITICAL REGRESSION GUARD: exact action-scoped crit mastery verified by hero-skill-selection.test.mjs
  makeCatalogSkill({
    id: '333030175',
    name: '燃魔咒刃',
    type: 'Mastery',
    description: '释放终结技时，额外附加10%暴击率和15%暴击伤害',
    ability: { tid: 333030175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333030175, type_des: 9, show_name: 6503245, skill_icon: 'mastery_skill_red_03.png', text: 604400145, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true, actionType: 'ultimate' },
        duration: { durationType: 'trigger-count', triggers: 1, trigger: 'ultimate' },
        chance: 1,
        unique: true,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.15, isPercentage: true, actionType: 'ultimate' },
        duration: { durationType: 'trigger-count', triggers: 1, trigger: 'ultimate' },
        chance: 1,
        unique: true,
      },
    ],
    triggers: [
      {
        triggerType: 'before-ultimate-use',
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true, actionType: 'ultimate' },
          duration: { durationType: 'trigger-count', triggers: 1, trigger: 'ultimate' },
          chance: 1,
          unique: true,
        },
      },
      {
        triggerType: 'before-ultimate-use',
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.15, isPercentage: true, actionType: 'ultimate' },
          duration: { durationType: 'trigger-count', triggers: 1, trigger: 'ultimate' },
          chance: 1,
          unique: true,
        },
      },
    ],
    notes: 'Apply the same-ID critical modifiers to the current ordinary ultimate only.',
  }),
  withFlag(makeCatalogSkill({
    id: '6910001030',
    name: 'Skill 6910001030',
    type: 'Passive',
    status: 'Executable',
    category: 'metadata fallback',
    description: '',
    ability: { tid: 6910001030, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: null,
    effectType: 'damage',
    targetType: 'single',
    effects: [{
      target: { targetType: 'single' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 2, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
    notes: 'Diff passive without FightTable.AbilityDes text (metadata fallback).',
  }), { requiresInvestigation: true }),
];

export const RULES = [
  {
    skillId: '3303030111',
    kind: 'h3030301-demon-flame',
    requires: ['终结技对有', '额外造成攻击力20%的魔法伤害'],
    evidence: '终结技对有【燃烧】和【灵魂烈焰】状态的目标额外造成攻击力20%的魔法伤害',
    config: { multiplier: 0.20 },
  },
  {
    skillId: '3303030131',
    kind: 'h3030301-raging-bloom',
    requires: ['回合开始时，每存在1个', '自身获得40能量并回复1%最大生命值，最多获得240点能量和6%最大生命值'],
    evidence: '回合开始时，每存在1个【燃烧】或【灵魂烈焰】的敌人，自身获得40能量并回复1%最大生命值，最多获得240点能量和6%最大生命值',
    config: { energyPerEnemy: 40, healRatioPerEnemy: 0.01, maxCount: 6 },
  },
  {
    skillId: '3303030151',
    kind: 'h3030301-soul-burn',
    requires: ['释放终结技时，有40%的概率对有', '再施加1层'],
    evidence: '释放终结技时，有40%的概率对有【燃烧】/【灵魂烈焰】状态的单位再施加1层【灵魂烈焰】',
    config: { chance: 0.40 },
  },
  {
    skillId: '4303030161',
    kind: 'h3030301-awake1',
    requires: ['【灵魂灼烧】中', '的触发概率上升至70%'],
    evidence: '【灵魂灼烧】中【灵魂烈焰】的触发概率上升至70%',
    config: { chance: 0.70 },
  },
  {
    skillId: '4303030162',
    kind: 'h3030301-awake2',
    requires: ['【怒炎盛放】的回能效果额外对能量最少的队友生效，其效果系数为施法者的50%'],
    evidence: '【怒炎盛放】的回能效果额外对能量最少的队友生效，其效果系数为施法者的50%',
    config: { allyEnergyRatio: 0.50 },
  },
  {
    skillId: '4303030163',
    kind: 'h3030301-awake3',
    requires: ['【怒炎盛放】的回能效果额外对能量最少的队友生效，系数提升至100%'],
    evidence: '【怒炎盛放】的回能效果额外对能量最少的队友生效，系数提升至100%',
    config: { allyEnergyRatio: 1.0 },
  },
];

export const HANDLERS = {
  'h3030301-demon-flame': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const target = payload?.target;
      if (!target?.alive || !hasBurnOrSoulFlame(target)) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      dealBonusDamage(owner, target, effectiveAttack(owner) * 0.20, state, {
        actionId,
        isTrueDamage: false,
        canCrit: true,
      });
      return null;
    }, {});
    return { extraMagicRatio: 0.20 };
  },

  'h3030301-raging-bloom': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (!owner.alive) return false;
      const matching = livingEnemies(state, owner.team).filter(hasBurnOrSoulFlame);
      const count = Math.min(6, matching.length);
      if (count <= 0) return false;

      const energyGain = count * 40;
      const healAmount = effectiveMaxHp(owner) * (count * 0.01);
      grantEnergy(owner, energyGain);
      healUnit(owner, owner, healAmount, state, { actionId: 0 });

      const allyRatio = hasSkill(owner, '4303030163')
        ? 1.0
        : hasSkill(owner, '4303030162')
          ? 0.50
          : 0;
      if (allyRatio > 0) {
        const allies = livingTeam(state, owner.team)
          .filter(ally => ally.id !== owner.id)
          .sort((a, b) => (Number(a.energy || 0) - Number(b.energy || 0)) || byLoc(a, b));
        if (allies.length) {
          grantEnergy(allies[0], Math.floor(energyGain * allyRatio));
        }
      }
      return null;
    }, {});
    return { energyPerEnemy: 40, healRatioPerEnemy: 0.01 };
  },

  'h3030301-soul-burn': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const chance = hasSkill(owner, '4303030161') ? 0.70 : 0.40;
      const round = Number(state?.round ?? 1);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const events = state?.events;

      for (const enemy of livingEnemies(state, owner.team)) {
        if (!hasBurnOrSoulFlame(enemy)) continue;
        if ((state?.random ? state.random() : 0.5) >= chance) continue;
        const applied = applyControlOrDebuff(owner, enemy, {
          id: SOUL_FLAME_ID,
          type: 'soul-flame',
          statusType: 'soul-flame',
          statType: 'heal-received',
          magnitude: -0.40,
          roundStartDamage: { attackRatio: 0.40 },
          duration: 2,
          maxStacks: 99,
          stacks: 1,
          dispellable: true,
          round,
          events,
          actionId,
          abilityId: 3303030151,
        });
        if (applied) {
          runHooks(state, PROPRIETARY_HOOKS.STATUS_APPLIED, {
            actor: owner,
            target: enemy,
            statusType: 'soul-flame',
            actionId,
            sourceSkill: 3303030151,
          }, events);
        }
      }
      return null;
    }, {});
    return { soulFlameBaseChance: 0.40 };
  },

  'h3030301-awake1': () => ({ soulFlameChance: 0.70 }),
  'h3030301-awake2': () => ({ allyEnergyRatio: 0.50 }),
  'h3030301-awake3': () => ({ allyEnergyRatio: 1.0 }),
};
