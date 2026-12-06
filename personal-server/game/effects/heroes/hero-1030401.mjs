/**
 * Hero 1030401 — 黑鸦女爵 (Black Crow, Quality 50 SSR Support / Camp 1 极夜)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes.
 */

import {
  PROPRIETARY_HOOKS,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  effectiveAttack,
  grantEnergy,
  hasSkill,
  livingEnemies,
  makeCatalogSkill,
  proprietaryOf,
  readCounter,
  reduceEnergy,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 1030401;
export const HERO_NAME = '黑鸦女爵';

const FEAR_FEED_DMG_ID = 'h1030401-fear-feed-ult-dmg';
const FEAR_FEED_HIT_ID = 'h1030401-fear-feed-ult-hit';
const DEEP_FEAR_DR_ID = 'h1030401-deep-fear-dr';
const A3_DEF_DR_DEBUFF_ID = 'h1030401-a3-def-dr-debuff';

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2103040113',
    name: '群鸦风暴',
    type: 'Ultimate',
    description: '对敌方全体目标造成83%的法术伤害，并降低敌方5%攻击力，5%最终增伤，最多叠加3次，持续到战斗结束',
    ability: { tid: 2103040113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2103040113, type_des: 3, show_name: 602500638, skill_icon: 'Icon_Skill_GeWen_n1.png', text: 601501003, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'impact',
        target: { targetType: 'all-enemies' },
        effect: { type: 'damage', damageType: 'magical', multiplier: 0.83 },
      },
      {
        targetGroup: 'impact',
        target: { targetType: 'all-enemies' },
        effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: -0.05, isPercentage: true },
        duration: { durationType: 'permanent' },
        maxStacks: 3,
      },
      {
        targetGroup: 'impact',
        target: { targetType: 'all-enemies' },
        effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: -0.05, isPercentage: true },
        duration: { durationType: 'permanent' },
        maxStacks: 3,
      },
    ],
  }),
  makeCatalogSkill({
    id: '3103040111',
    name: '恐惧饲料',
    type: 'Passive',
    description: '终结技的最终命中率提升30%，最终伤害提升10%',
    ability: { tid: 3103040111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103040111, type_des: 2, show_name: 602500754, skill_icon: 'Icon_Skill_GeWen_b1.png', text: 601502015, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '3103040131',
    name: '深层恐惧',
    type: 'Passive',
    description: '血量首次低于50%时，使自身所受最终伤害下降20%，持续到战斗结束\\n每次受到普攻/绝招时有80%概率进行反击，对敌方攻击者造成80%的法术伤害，每回合最多触发1次',
    ability: { tid: 3103040131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103040131, type_des: 2, show_name: 602500756, skill_icon: 'Icon_Skill_GeWen_b3.png', text: 601502017, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '3103040151',
    name: '鸦云密布',
    type: 'Passive',
    description: '每回合结束时，吸取敌方每个目标50点能量为黑鸦女爵所用',
    ability: { tid: 3103040151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103040151, type_des: 2, show_name: 602500758, skill_icon: 'Icon_Skill_GeWen_b5.png', text: 601502019, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'all-enemies',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103040161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【深层恐惧】所受最终伤害下降至30%，每回合反击最大次数增加至2次',
    ability: { tid: 4103040161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103040161, type_des: 4, show_name: 602501021, skill_icon: 'Icon_Skill_juexing.png', text: 601503012, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103040162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【深层恐惧】减伤触发血量提升至70%，每回合反击最大次数增加至3次',
    ability: { tid: 4103040162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103040162, type_des: 4, show_name: 602501022, skill_icon: 'Icon_Skill_juexing.png', text: 601503013, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103040163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技使敌方全体攻击、防御下降5%，最终增伤、减伤下降5%，最多叠加3次，持续至战斗结束',
    ability: { tid: 4103040163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103040163, type_des: 4, show_name: 602501023, skill_icon: 'Icon_Skill_juexing.png', text: 601503014, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '313040171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 313040171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313040171, type_des: 9, show_name: 6503121, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400021, detail_text: 0, feature: [] },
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
    id: '313040172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 313040172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313040172, type_des: 9, show_name: 6503122, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400022, detail_text: 0, feature: [] },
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
    id: '313040173',
    name: '超群技艺',
    type: 'Mastery',
    description: '进入战斗后，异常状态命中和异常状态抗性提升10%',
    ability: { tid: 313040173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313040173, type_des: 9, show_name: 6503123, skill_icon: 'mastery_skill_purple_01.png', text: 604400023, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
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
      },
    ],
  }),
  makeCatalogSkill({
    id: '313040174',
    name: '气定神闲',
    type: 'Mastery',
    description: '普攻/绝招后，30%概率额外恢复自身100能量',
    ability: { tid: 313040174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313040174, type_des: 9, show_name: 6503124, skill_icon: 'mastery_skill_purple_02.png', text: 604400024, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'self',
    energyCost: 0,
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'energy', energyType: 'gain', magnitude: 100 },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 0.3,
    }],
  }),
  makeCatalogSkill({
    id: '313040175',
    name: '无声恫吓',
    type: 'Mastery',
    description: '释放终结技时，50%概率额外降低目标50能量',
    ability: { tid: 313040175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313040175, type_des: 9, show_name: 6503125, skill_icon: 'mastery_skill_purple_03.png', text: 604400025, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'all-enemies',
    energyCost: 0,
    effects: [{
      target: { targetType: 'all-enemies' },
      effect: { type: 'energy', energyType: 'loss', magnitude: 50 },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 0.5,
    }],
  }),
  makeCatalogSkill({
    id: '6910001006',
    name: 'Skill 6910001006',
    type: 'Passive',
    description: '',
    ability: { tid: 6910001006, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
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
    skillId: '3103040111',
    kind: 'h1030401-fear-feed',
    requires: ['终结技的最终命中率提升30%，最终伤害提升10%'],
    evidence: '终结技的最终命中率提升30%，最终伤害提升10%',
    config: {},
  },
  {
    skillId: '3103040131',
    kind: 'h1030401-deep-fear',
    requires: ['血量首次低于50%时，使自身所受最终伤害下降20%，持续到战斗结束', '每次受到普攻/绝招时有80%概率进行反击，对敌方攻击者造成80%的法术伤害，每回合最多触发1次'],
    evidence: '血量首次低于50%时，使自身所受最终伤害下降20%，持续到战斗结束；每次受到普攻/绝招时有80%概率进行反击，对敌方攻击者造成80%的法术伤害，每回合最多触发1次',
    config: {},
  },
  {
    skillId: '3103040151',
    kind: 'h1030401-crow-cloud',
    requires: ['每回合结束时，吸取敌方每个目标50点能量为黑鸦女爵所用'],
    evidence: '每回合结束时，吸取敌方每个目标50点能量为黑鸦女爵所用',
    config: {},
  },
  {
    skillId: '4103040161',
    kind: 'h1030401-awakening-1',
    requires: ['【深层恐惧】所受最终伤害下降至30%，每回合反击最大次数增加至2次'],
    evidence: '【深层恐惧】所受最终伤害下降至30%，每回合反击最大次数增加至2次',
    config: {},
  },
  {
    skillId: '4103040162',
    kind: 'h1030401-awakening-2',
    requires: ['【深层恐惧】减伤触发血量提升至70%，每回合反击最大次数增加至3次'],
    evidence: '【深层恐惧】减伤触发血量提升至70%，每回合反击最大次数增加至3次',
    config: {},
  },
  {
    skillId: '4103040163',
    kind: 'h1030401-awakening-3',
    requires: ['终结技使敌方全体攻击、防御下降5%，最终增伤、减伤下降5%，最多叠加3次，持续至战斗结束'],
    evidence: '终结技使敌方全体攻击、防御下降5%，最终增伤、减伤下降5%，最多叠加3次，持续至战斗结束',
    config: {},
  },
  {
    skillId: '313040174',
    kind: 'h1030401-mastery-4',
    requires: ['普攻/绝招后，30%概率额外恢复自身100能量'],
    evidence: '普攻/绝招后，30%概率额外恢复自身100能量',
    config: { replaceTriggers: true },
  },
  {
    skillId: '313040175',
    kind: 'h1030401-mastery-5',
    requires: ['释放终结技时，50%概率额外降低目标50能量'],
    evidence: '释放终结技时，50%概率额外降低目标50能量',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h1030401-fear-feed': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: FEAR_FEED_DMG_ID,
      statType: 'damage-bonus',
      actionType: 'ultimate',
      magnitude: 0.10,
      dispellable: false,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3103040111',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate' || !unit.alive) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: FEAR_FEED_HIT_ID,
        statType: 'hit-rate',
        magnitude: 0.30,
        dispellable: false,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '3103040111',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, FEAR_FEED_HIT_ID, unit.id);
      return null;
    }, {});

    return { ultHitRate: 0.30, ultDamageBonus: 0.10 };
  },

  'h1030401-deep-fear': ({ unit }) => {
    const p = proprietaryOf(unit);
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== unit.id || !unit.alive) return false;
      const harm = payload?.harm;
      const round = Number(state?.round ?? 1);
      const hasA1 = hasSkill(unit, '4103040161');
      const hasA2 = hasSkill(unit, '4103040162');

      // Threshold DR (once per battle)
      const hpThreshold = hasA2 ? 0.70 : 0.50;
      const drBonus = (hasA1 || hasA2) ? 0.30 : 0.20;
      if (!p.h1030401DeepFearDrTriggered && unit.hp < unit.maxHp * hpThreshold) {
        p.h1030401DeepFearDrTriggered = true;
        unit.buffs ??= [];
        upsertModifier(unit.buffs, {
          id: DEEP_FEAR_DR_ID,
          statType: 'damage-reduction',
          magnitude: drBonus,
          dispellable: false,
          durationType: 'permanent',
          source: unit.id,
          sourceSkill: '3103040131',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }

      // Counterattack on normal attack
      if (payload?.actionType === 'attack'
        && payload?.actor?.alive
        && payload.actor.team !== unit.team
        && !harm?.isStatusTick
        && !harm?.isConduction) {
        const maxCounters = hasA2 ? 3 : hasA1 ? 2 : 1;
        const key = counterKey('h1030401-counter', round, unit.id);
        if (readCounter(unit, key) < maxCounters) {
          const rand = state?.random ?? Math.random;
          if (rand() < 0.80) {
            bumpCounter(unit, key, 1);
            dealBonusDamage(unit, payload.actor, effectiveAttack(unit) * 0.80, state, {
              isTrueDamage: false,
              canCrit: true,
              actionId: payload?.actionId ?? 0,
            });
          }
        }
      }
      return null;
    }, {});

    return { deepFear: true };
  },

  'h1030401-crow-cloud': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      if (!unit.alive) return false;
      let stolen = 0;
      for (const enemy of livingEnemies(state, unit.team)) {
        stolen += reduceEnergy(enemy, 50);
      }
      if (stolen > 0) grantEnergy(unit, stolen);
      return null;
    }, {});
    return { drainPerEnemy: 50 };
  },

  'h1030401-awakening-1': () => ({ awakeningTier: 1 }),
  'h1030401-awakening-2': () => ({ awakeningTier: 2 }),

  'h1030401-awakening-3': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const round = Number(state?.round ?? 1);
      for (const enemy of livingEnemies(state, unit.team)) {
        enemy.debuffs ??= [];
        upsertModifier(enemy.debuffs, {
          id: A3_DEF_DR_DEBUFF_ID,
          statModifiers: { 'defense-percent': -0.05, 'damage-reduction': -0.05 },
          durationType: 'permanent',
          source: unit.id,
          sourceSkill: '4103040163',
        }, { maxStacks: 3, stacksToAdd: 1, round });
      }
      return null;
    }, {});
    return { awakeningTier: 3 };
  },

  'h1030401-mastery-4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack' || !unit.alive) return false;
      const rand = state?.random ?? Math.random;
      if (rand() < 0.30) grantEnergy(unit, 100);
      return null;
    }, {});
    return { basicEnergyGain: 100, chance: 0.30 };
  },

  'h1030401-mastery-5': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const targets = targetIds.size
        ? livingEnemies(state, unit.team).filter(e => targetIds.has(e.id))
        : livingEnemies(state, unit.team);
      const rand = state?.random ?? Math.random;
      for (const target of targets) {
        if (rand() < 0.50) reduceEnergy(target, 50);
      }
      return null;
    }, {});
    return { ultEnergyLoss: 50, chance: 0.50 };
  },
};
