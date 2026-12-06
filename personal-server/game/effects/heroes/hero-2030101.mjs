/**
 * Hero 2030101 — 玉灵墨 (Yulingmo, Quality 50 SSR, Camp 2 古域, Profession 3 辅助)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (5 【迷失】).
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
  livingTeam,
  makeCatalogSkill,
  pickRandom,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 2030101;
export const HERO_NAME = '玉灵墨';

const MISHI_ID = 'h2030101-mishi';
const ENERGY_SLOW_ID = 'h2030101-energy-slow';
const ULT_DMG_BUFF_ID = 'h2030101-ult-dmg';
const ULT_HIT_BUFF_ID = 'h2030101-ult-hit';

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2203010113',
    name: '玄武临世',
    type: 'Ultimate',
    description: '对敌方全体目标造成83%的魔法伤害，并有60%概率对敌方1个目标施加{0}',
    ability: { tid: 2203010113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2203010113, type_des: 3, show_name: 602500663, skill_icon: 'Icon_Skill_Mo_n1.png', text: 601501026, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [{
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 0.83, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3203010111',
    name: '玄武重踏',
    type: 'Passive',
    description: '终结技的最终命中率提升30%，最终伤害提升10%',
    ability: { tid: 3203010111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203010111, type_des: 2, show_name: 602500809, skill_icon: 'Icon_Skill_Mo_b1.png', text: 601502070, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3203010131',
    name: '化腐朽为神奇',
    type: 'Passive',
    description: '释放终结技后为我方全体冒险者回复施法者最大生命值的6%',
    ability: { tid: 3203010131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203010131, type_des: 2, show_name: 602500811, skill_icon: 'Icon_Skill_Mo_b3.png', text: 601502072, detail_text: 0 },
    effectType: 'heal',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '3203010151',
    name: '东洲守护者',
    type: 'Passive',
    description: '生命首次低于50%时，自身立即回复650点能量，并为我方全体回复玉灵墨最大生命值20%的生命',
    ability: { tid: 3203010151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203010151, type_des: 2, show_name: 602500813, skill_icon: 'Icon_Skill_Mo_b5.png', text: 601502074, detail_text: 0 },
    effectType: 'heal',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4203010161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}额外降低敌方15%的最终伤害加成',
    ability: { tid: 4203010161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203010161, type_des: 4, show_name: 602501054, skill_icon: 'Icon_Skill_juexing.png', text: 601503039, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4203010162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '释放终结技后，未进入{0}的敌人回能速度下降10%，持续2回合',
    ability: { tid: 4203010162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203010162, type_des: 4, show_name: 602501055, skill_icon: 'Icon_Skill_juexing.png', text: 601503040, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4203010163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '释放终结技时，迷失的概率提高至80%；未进入{0}的敌人回能速度下降系数提升至20%',
    ability: { tid: 4203010163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203010163, type_des: 4, show_name: 602501056, skill_icon: 'Icon_Skill_juexing.png', text: 601503041, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '323010171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 323010171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323010171, type_des: 9, show_name: 6503171, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400071, detail_text: 0 },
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
    id: '323010172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 323010172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323010172, type_des: 9, show_name: 6503172, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400072, detail_text: 0 },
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
    id: '323010173',
    name: '超群技艺',
    type: 'Mastery',
    description: '进入战斗后，异常状态命中和异常状态抗性提升10%',
    ability: { tid: 323010173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323010173, type_des: 9, show_name: 6503173, skill_icon: 'mastery_skill_green_01.png', text: 604400073, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'status-hit', magnitude: 0.1, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'status-resist', magnitude: 0.1, isPercentage: true },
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
          effect: { type: 'stat-modifier', statType: 'status-hit', magnitude: 0.1, isPercentage: true },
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
        maxTriggers: 1,
        oncePerBattle: true,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'status-resist', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '323010174',
    name: '凌迫威压',
    type: 'Mastery',
    description: '普攻/绝招后，30%概率额外降低目标100能量',
    ability: { tid: 323010174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323010174, type_des: 9, show_name: 6503174, skill_icon: 'mastery_skill_green_02.png', text: 604400074, detail_text: 0 },
    effectType: 'energy',
    targetType: 'single',
    effects: [{
      target: { targetType: 'single' },
      effect: { type: 'energy', energyType: 'loss', magnitude: 100 },
      duration: { durationType: 'instant', rounds: 0 },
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
          target: { targetType: 'single' },
          effect: { type: 'energy', energyType: 'loss', magnitude: 100 },
          duration: { durationType: 'instant', rounds: 0 },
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
          effect: { type: 'energy', energyType: 'loss', magnitude: 100 },
          duration: { durationType: 'instant', rounds: 0 },
          chance: 0.3,
        },
        priority: 0,
        chance: 0.3,
      },
    ],
  }),
  makeCatalogSkill({
    id: '323010175',
    name: '万里驰援',
    type: 'Mastery',
    description: '释放终结技时，额外恢复我方血量最低单位8%最大生命的伤害',
    ability: { tid: 323010175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323010175, type_des: 9, show_name: 6503175, skill_icon: 'mastery_skill_green_03.png', text: 604400075, detail_text: 0 },
    effectType: 'heal',
    targetType: 'lowest-hp-ally',
    effects: [{
      target: { targetType: 'lowest-hp-ally' },
      effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.08, overheal: false },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
    triggers: [{
      triggerType: 'on-ultimate-use',
      condition: null,
      conditionKey: null,
      cooldown: 0,
      maxTriggers: 0,
      oncePerBattle: false,
      oncePerRound: false,
      effect: {
        target: { targetType: 'lowest-hp-ally' },
        effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.08, overheal: false },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
      priority: 0,
      chance: 1,
    }],
  }),
];

export const RULES = [
  {
    skillId: '2203010113',
    kind: 'h2030101-ultimate-mishi',
    requires: ['对敌方全体目标造成83%的魔法伤害，并有60%概率对敌方1个目标施加'],
    evidence: '对敌方全体目标造成83%的魔法伤害，并有60%概率对敌方1个目标施加【迷失】（无法释放终结技，无法获得能量，持续1回合）',
    config: {},
  },
  {
    skillId: '3203010111',
    kind: 'h2030101-passive-ult-boost',
    requires: ['终结技的最终命中率提升30%，最终伤害提升10%'],
    evidence: '终结技的最终命中率提升30%，最终伤害提升10%',
    config: {},
  },
  {
    skillId: '3203010131',
    kind: 'h2030101-passive-ult-heal',
    requires: ['释放终结技后为我方全体冒险者回复施法者最大生命值的6%'],
    evidence: '释放终结技后为我方全体冒险者回复施法者最大生命值的6%',
    config: {},
  },
  {
    skillId: '3203010151',
    kind: 'h2030101-passive-low-hp',
    requires: ['生命首次低于50%时，自身立即回复650点能量，并为我方全体回复玉灵墨最大生命值20%的生命'],
    evidence: '生命首次低于50%时，自身立即回复650点能量，并为我方全体回复玉灵墨最大生命值20%的生命',
    config: {},
  },
  {
    skillId: '4203010161',
    kind: 'h2030101-awakening',
    requires: ['额外降低敌方15%的最终伤害加成'],
    evidence: '【迷失】额外降低敌方15%的最终伤害加成',
    config: { tier: 1 },
  },
  {
    skillId: '4203010162',
    kind: 'h2030101-awakening',
    requires: ['释放终结技后，未进入', '的敌人回能速度下降10%，持续2回合'],
    evidence: '释放终结技后，未进入【迷失】的敌人回能速度下降10%，持续2回合',
    config: { tier: 2 },
  },
  {
    skillId: '4203010163',
    kind: 'h2030101-awakening',
    requires: ['释放终结技时，迷失的概率提高至80%', '回能速度下降系数提升至20%'],
    evidence: '释放终结技时，迷失的概率提高至80%；未进入【迷失】的敌人回能速度下降系数提升至20%',
    config: { tier: 3 },
  },
];

export const HANDLERS = {
  'h2030101-ultimate-mishi': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id) return false;
      if (Number(payload?.skill?.id) !== 2203010113) return false;
      const enemies = livingEnemies(state, unit.team);
      if (!enemies.length) return null;

      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const hitEnemies = targetIds.size ? enemies.filter(e => targetIds.has(e.id)) : enemies;
      if (!hitEnemies.length) return null;

      const round = Number(state?.round ?? 1);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const mishiChance = hasSkill(unit, '4203010163') ? 0.80 : 0.60;
      const hasAw1 = hasSkill(unit, '4203010161');
      const hasAw2 = hasSkill(unit, '4203010162');
      const hasAw3 = hasSkill(unit, '4203010163');

      const [picked] = pickRandom(hitEnemies, 1, state);
      const rand = state?.random ? state.random() : 0.5;
      if (picked && rand < mishiChance) {
        applyControlOrDebuff(unit, picked, {
          id: MISHI_ID,
          type: 'silence',
          statusType: 'silence',
          blockEnergyGain: true,
          duration: 1,
          maxStacks: 1,
          stacks: 1,
          ...(hasAw1 ? { statModifiers: { 'damage-bonus': -0.15 } } : {}),
          round,
          events: state?.events,
          actionId,
          abilityId: 2203010113,
        });
      }

      if (hasAw2 || hasAw3) {
        const slowMagnitude = hasAw3 ? -0.20 : -0.10;
        for (const enemy of hitEnemies) {
          if (!enemy.alive || hasModifier(enemy.debuffs, MISHI_ID)) continue;
          enemy.debuffs ??= [];
          upsertModifier(enemy.debuffs, {
            id: ENERGY_SLOW_ID,
            statType: 'energy-bonus',
            magnitude: slowMagnitude,
            durationType: 'timed',
            duration: 2,
            remainingRounds: 2,
            source: unit.id,
            sourceSkill: hasAw3 ? '4203010163' : '4203010162',
          }, { maxStacks: 1, stacksToAdd: 1, round });
        }
      }
      return null;
    }, {});
    return { ultimateMishi: true };
  },

  'h2030101-passive-ult-boost': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: ULT_DMG_BUFF_ID,
      statType: 'damage-bonus',
      actionType: 'ultimate',
      magnitude: 0.10,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3203010111',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: ULT_HIT_BUFF_ID,
        statType: 'hit-rate',
        magnitude: 0.30,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '3203010111',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, ULT_HIT_BUFF_ID, unit.id);
      return null;
    }, {});

    return { ultHitBonus: 0.30, ultDmgBonus: 0.10 };
  },

  'h2030101-passive-ult-heal': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      if (!unit.alive) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const healAmount = effectiveMaxHp(unit) * 0.06;
      for (const ally of livingTeam(state, unit.team)) {
        healUnit(unit, ally, healAmount, state, { actionId });
      }
      return null;
    }, {});
    return { ultTeamHealRatio: 0.06 };
  },

  'h2030101-passive-low-hp': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== unit.id || !unit.alive) return false;
      if (unit.hp >= effectiveMaxHp(unit) * 0.50) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      grantEnergy(unit, 650);
      const healAmount = effectiveMaxHp(unit) * 0.20;
      for (const ally of livingTeam(state, unit.team)) {
        healUnit(unit, ally, healAmount, state, { actionId });
      }
      return null;
    }, { oncePerBattle: true });
    return { lowHpThreshold: 0.50, energyGain: 650, teamHealRatio: 0.20 };
  },

  'h2030101-awakening': ({ rule }) => {
    return { awakeningTier: Number(rule.config?.tier ?? 1) };
  },
};
