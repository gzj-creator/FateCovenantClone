/**
 * Hero 4020401 — 铁拳莫林 (Iron Fist Molin, Quality 40 SR Support)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes.
 * Note: Legacy metadata-fallback entry 6910001054 is intentionally omitted.
 */

import {
  PROPRIETARY_HOOKS,
  applyControlOrDebuff,
  grantEnergy,
  hasSkill,
  livingEnemies,
  makeCatalogSkill,
  proprietaryOf,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 4020401;
export const HERO_NAME = '铁拳莫林';

const S111_ULT_HIT_ID = 'h4020401-s111-ult-hit';
const S131_DMG_DOWN_ID = 'h4020401-s131-dmg-down';
const BATTLE_ROAR_ID = 'h4020401-battle-roar';
const AWAKENING_DEBUFF_VULN_ID = 'h4020401-awakening-debuff-vuln';
const M5_RESIST_DOWN_ID = 'h4020401-m5-resist-down';

function totalDebuffLayers(unit) {
  return (unit?.debuffs ?? []).reduce((sum, entry) => sum + Math.max(1, Math.floor(Number(entry?.stacks ?? 1))), 0);
}

function applyOpeningRoar(unit, state) {
  const p = proprietaryOf(unit);
  if (p.h4020401OpeningRoarApplied) return;
  p.h4020401OpeningRoarApplied = true;

  const upgraded = hasSkill(unit, '4402040163');
  const statusResistDown = upgraded ? 0.20 : 0.10;
  const energyResistDown = upgraded ? 0.15 : 0.10;
  const rounds = upgraded ? 3 : 2;
  const abilityId = upgraded ? 4402040163 : 3402040151;

  for (const enemy of livingEnemies(state, unit.team)) {
    const entry = applyControlOrDebuff(unit, enemy, {
      id: BATTLE_ROAR_ID,
      type: 'battle-roar',
      statusType: 'battle-roar',
      statModifiers: {
        'status-resist': -statusResistDown,
      },
      duration: rounds,
      maxStacks: 1,
      stacks: 1,
      round: 0,
      events: state?.events,
      actionId: 0,
      abilityId,
    });
    if (entry) entry.energyLossResist = -energyResistDown;
  }
}

function refreshDebuffVulnAura(unit, state) {
  const enemies = state?.allUnits?.filter(u => u.team !== unit.team) ?? [];
  if (!unit?.alive) {
    for (const enemy of enemies) {
      removeModifierById(enemy.passiveModifiers, AWAKENING_DEBUFF_VULN_ID, unit.id);
    }
    return;
  }
  const upgraded = hasSkill(unit, '4402040162');
  const perLayer = upgraded ? 0.05 : 0.03;
  const maxLayers = upgraded ? 5 : 4;
  const sourceSkill = upgraded ? '4402040162' : '4402040161';

  for (const enemy of enemies) {
    if (!enemy.alive) {
      removeModifierById(enemy.passiveModifiers, AWAKENING_DEBUFF_VULN_ID, unit.id);
      continue;
    }
    const layers = Math.min(maxLayers, totalDebuffLayers(enemy));
    if (layers <= 0) {
      removeModifierById(enemy.passiveModifiers, AWAKENING_DEBUFF_VULN_ID, unit.id);
      continue;
    }
    enemy.passiveModifiers ??= [];
    upsertModifier(enemy.passiveModifiers, {
      id: AWAKENING_DEBUFF_VULN_ID,
      statType: 'damage-reduction',
      magnitude: -(perLayer * layers),
      durationType: 'permanent',
      source: unit.id,
      sourceSkill,
    }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 0) });
  }
}

function ensureDebuffVulnAura(unit, state) {
  const p = proprietaryOf(unit);
  if (p.h4020401DebuffVulnRegistered) return;
  p.h4020401DebuffVulnRegistered = true;

  refreshDebuffVulnAura(unit, state);
  registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
    refreshDebuffVulnAura(owner, hookState);
    return null;
  }, {});
  registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
    refreshDebuffVulnAura(owner, hookState);
    return null;
  }, {});
  registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload, hookState) => {
    refreshDebuffVulnAura(owner, hookState);
    return null;
  }, {});
  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
    refreshDebuffVulnAura(owner, hookState);
    return null;
  }, {});
  registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
    if (payload?.unit?.id === owner.id) {
      refreshDebuffVulnAura(owner, hookState);
      return null;
    }
    return false;
  }, {});
}

function makeEarthshakerEffects(multiplier) {
  return [
    {
      targetGroup: 'impact',
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'physical', multiplier, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    },
    {
      targetGroup: 'impact',
      target: { targetType: 'all-enemies' },
      effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: -0.12, isPercentage: true },
      duration: { durationType: 'timed', rounds: 2 },
      chance: 0.7,
      unique: true,
    },
  ];
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2402040112',
    name: '撼地重拳',
    type: 'Ultimate',
    description: '对敌方全体造成75%的物理伤害， 并有70%概率降低目标12%最终减伤，持续2回合',
    ability: { tid: 2402040112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2402040112, type_des: 3, show_name: 602500721, skill_icon: 'Icon_Skill_molin_n1.png', text: 601501086, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: makeEarthshakerEffects(0.75),
  }),
  makeCatalogSkill({
    id: '2402040113',
    name: '撼地重拳',
    type: 'Ultimate',
    description: '对敌方全体造成83%的物理伤害， 并有70%概率降低目标12%最终减伤，持续2回合',
    ability: { tid: 2402040113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2402040113, type_des: 3, show_name: 602500722, skill_icon: 'Icon_Skill_molin_n1.png', text: 601501087, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: makeEarthshakerEffects(0.83),
  }),
  makeCatalogSkill({
    id: '3402040111',
    name: '精进拳法',
    type: 'Passive',
    description: '终结技获得额外30%的最终命中率',
    ability: { tid: 3402040111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3402040111, type_des: 2, show_name: 602500984, skill_icon: 'Icon_Skill_molin_b1.png', text: 601502250, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3402040131',
    name: '震波激荡',
    type: 'Passive',
    description: '释放终结技时，70%概率降低目标12%最终伤害，持续2回合',
    ability: { tid: 3402040131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3402040131, type_des: 2, show_name: 602500986, skill_icon: 'Icon_Skill_molin_b3.png', text: 601502252, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '3402040151',
    name: '战斗怒吼',
    type: 'Passive',
    description: '降低敌方全体10%异常状态抗性和10%减能抗性，持续2回合',
    ability: { tid: 3402040151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3402040151, type_des: 2, show_name: 602500988, skill_icon: 'Icon_Skill_molin_b5.png', text: 601502254, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4402040161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '敌方每有1层减益状态，受到伤害提升3%，最多叠加4层',
    ability: { tid: 4402040161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4402040161, type_des: 4, show_name: 602501153, skill_icon: 'Icon_Skill_juexing.png', text: 601503150, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4402040162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '敌方每有1层减益状态，受到伤害提升5%，最多叠加5层',
    ability: { tid: 4402040162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4402040162, type_des: 4, show_name: 602501154, skill_icon: 'Icon_Skill_juexing.png', text: 601503151, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4402040163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '进入战斗时，降低敌方全体20%异常抗性和15%减能抗性，持续3回合',
    ability: { tid: 4402040163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4402040163, type_des: 4, show_name: 602501155, skill_icon: 'Icon_Skill_juexing.png', text: 601503152, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '342040171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 342040171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342040171, type_des: 9, show_name: 6503346, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400246, detail_text: 0, feature: [] },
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
    }],
  }),
  makeCatalogSkill({
    id: '342040172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 342040172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342040172, type_des: 9, show_name: 6503347, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400247, detail_text: 0, feature: [] },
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
    }],
  }),
  makeCatalogSkill({
    id: '342040173',
    name: '超群技艺',
    type: 'Mastery',
    description: '进入战斗后，异常状态命中和异常状态抗性提升10%',
    ability: { tid: 342040173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342040173, type_des: 9, show_name: 6503348, skill_icon: 'mastery_skill_yellow_01.png', text: 604400248, detail_text: 0, feature: [] },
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
    id: '342040174',
    name: '气定神闲',
    type: 'Mastery',
    description: '普攻/绝招后，30%概率额外恢复自身100能量',
    ability: { tid: 342040174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342040174, type_des: 9, show_name: 6503349, skill_icon: 'mastery_skill_yellow_02.png', text: 604400249, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'energy', energyType: 'gain', magnitude: 100 },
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
          target: { targetType: 'self' },
          effect: { type: 'energy', energyType: 'gain', magnitude: 100 },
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
          target: { targetType: 'self' },
          effect: { type: 'energy', energyType: 'gain', magnitude: 100 },
          duration: { durationType: 'instant', rounds: 0 },
          chance: 0.3,
        },
        priority: 0,
        chance: 0.3,
      },
    ],
  }),
  makeCatalogSkill({
    id: '342040175',
    name: '荡破千军',
    type: 'Mastery',
    description: '进入战斗时，降低敌方异常状态抗性和减能抗性系数提升5%',
    ability: { tid: 342040175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 342040175, type_des: 9, show_name: 6503350, skill_icon: 'mastery_skill_yellow_03.png', text: 604400250, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
    effects: [{
      target: { targetType: 'all-enemies' },
      effect: { type: 'stat-modifier', statType: 'status-resist', magnitude: -0.05, isPercentage: true },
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
        target: { targetType: 'all-enemies' },
        effect: { type: 'stat-modifier', statType: 'status-resist', magnitude: -0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      priority: 0,
      chance: 1,
    }],
  }),
];

export const RULES = [
  {
    skillId: '3402040111',
    kind: 'h4020401-passive-slot2',
    requires: ['终结技获得额外30%的最终命中率'],
    evidence: '精进拳法：终结技获得额外30%的最终命中率',
    config: {},
  },
  {
    skillId: '3402040131',
    kind: 'h4020401-passive-slot4',
    requires: ['释放终结技时，70%概率降低目标12%最终伤害，持续2回合'],
    evidence: '震波激荡：释放终结技时，70%概率降低目标12%最终伤害，持续2回合',
    config: {},
  },
  {
    skillId: '3402040151',
    kind: 'h4020401-opening-roar',
    requires: ['降低敌方全体10%异常状态抗性和10%减能抗性，持续2回合'],
    evidence: '战斗怒吼：降低敌方全体10%异常状态抗性和10%减能抗性，持续2回合',
    config: {},
  },
  {
    skillId: '4402040161',
    kind: 'h4020401-debuff-vuln',
    requires: ['敌方每有1层减益状态，受到伤害提升3%，最多叠加4层'],
    evidence: '非凡觉醒1：敌方每有1层减益状态，受到伤害提升3%，最多叠加4层',
    config: {},
  },
  {
    skillId: '4402040162',
    kind: 'h4020401-debuff-vuln',
    requires: ['敌方每有1层减益状态，受到伤害提升5%，最多叠加5层'],
    evidence: '非凡觉醒2：敌方每有1层减益状态，受到伤害提升5%，最多叠加5层',
    config: {},
  },
  {
    skillId: '4402040163',
    kind: 'h4020401-opening-roar',
    requires: ['进入战斗时，降低敌方全体20%异常抗性和15%减能抗性，持续3回合'],
    evidence: '非凡觉醒3：进入战斗时，降低敌方全体20%异常抗性和15%减能抗性，持续3回合',
    config: {},
  },
  {
    skillId: '342040174',
    kind: 'h4020401-mastery-4',
    requires: ['普攻/绝招后，30%概率额外恢复自身100能量'],
    evidence: '气定神闲：普攻/绝招后，30%概率额外恢复自身100能量',
    config: { replaceTriggers: true },
  },
  {
    skillId: '342040175',
    kind: 'h4020401-mastery-5',
    requires: ['进入战斗时，降低敌方异常状态抗性和减能抗性系数提升5%'],
    evidence: '荡破千军：进入战斗时，降低敌方异常状态抗性和减能抗性系数提升5%',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h4020401-passive-slot2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: S111_ULT_HIT_ID,
        statType: 'hit-rate',
        magnitude: 0.30,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: owner.id,
        sourceSkill: '3402040111',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(hookState?.round ?? 1) });
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== owner.id) return false;
      removeModifierById(owner.buffs, S111_ULT_HIT_ID, owner.id);
      return null;
    }, {});
    return { ultHitRate: 0.30 };
  },

  'h4020401-passive-slot4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const targetIds = new Set(hookState?.actionContext?.targetIds ?? []);
      const targets = livingEnemies(hookState, owner.team).filter(e => !targetIds.size || targetIds.has(e.id));
      const rand = typeof hookState?.random === 'function' ? hookState.random : Math.random;
      const round = Number(hookState?.round ?? 1);
      const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;
      for (const target of targets) {
        if (rand() < 0.70) {
          applyControlOrDebuff(owner, target, {
            id: S131_DMG_DOWN_ID,
            type: 'damage-down',
            statusType: 'damage-down',
            statType: 'damage-bonus',
            magnitude: -0.12,
            duration: 2,
            maxStacks: 1,
            stacks: 1,
            round,
            events: hookState?.events,
            actionId,
            abilityId: 3402040131,
          });
        }
      }
      return null;
    }, {});
    return { ultDmgDownChance: 0.70, ultDmgDown: -0.12 };
  },

  'h4020401-opening-roar': ({ unit, state }) => {
    applyOpeningRoar(unit, state);
    return { openingRoar: true };
  },

  'h4020401-debuff-vuln': ({ unit, state }) => {
    ensureDebuffVulnAura(unit, state);
    return { debuffVulnAura: true };
  },

  'h4020401-mastery-4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'attack') return false;
      const rand = typeof hookState?.random === 'function' ? hookState.random : Math.random;
      if (rand() < 0.30) {
        grantEnergy(owner, 100);
      }
      return null;
    }, {});
    return { mastery4AttackEnergy: true };
  },

  'h4020401-mastery-5': ({ unit, state }) => {
    for (const enemy of livingEnemies(state, unit.team)) {
      const entry = applyControlOrDebuff(unit, enemy, {
        id: M5_RESIST_DOWN_ID,
        type: 'resist-down',
        statusType: 'resist-down',
        statModifiers: {
          'status-resist': -0.05,
        },
        duration: 0,
        maxStacks: 1,
        stacks: 1,
        round: 0,
        events: state?.events,
        actionId: 0,
        abilityId: 342040175,
      });
      if (entry) entry.energyLossResist = -0.05;
    }
    return { mastery5ResistDown: 0.05 };
  },
};
