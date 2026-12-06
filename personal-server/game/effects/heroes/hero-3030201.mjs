/**
 * Hero 3030201 — 冰镰使徒 (Elizabeth / Ice Scythe Apostle, Quality 50 SSR Elemental Defense)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (4 【燃烧】, 40 【寒霜收割】, 41 【元素护佑】).
 */

import {
  PROPRIETARY_HOOKS,
  applyControlOrDebuff,
  bumpCounter,
  canGainEnergy,
  counterKey,
  dealBonusDamage,
  effectiveAttack,
  effectiveMaxHp,
  hasModifier,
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

export const HERO_ID = 3030201;
export const HERO_NAME = '冰镰使徒';

const ELEM_BLESSING_ID = 'h3030201-elem-blessing';
const ULT_LOST_HP_DMG_ID = 'h3030201-ult-lost-hp-dmg';
const ICE_FLAME_BASE_ID = 'h3030201-ice-flame-base';
const ICE_FLAME_BURN_ID = 'h3030201-ice-flame-burn';
const FROST_REAP_RES_ID = 'h3030201-frost-reap-res';
const AWAKE1_DMG_DOWN_ID = 'h3030201-awake1-dmg-down';
const AWAKE3_ULT_DMG_ID = 'h3030201-awake3-ult-dmg';
const RARE_DMG_BONUS_ID = 'h3030201-rare-dmg-bonus';
const RARE_CRIT_ID = 'h3030201-rare-crit';

function hasBurn(unit) {
  return Boolean(unit?.debuffs?.some(entry => entry.type === 'burn' || entry.statusType === 'burn'));
}

function debuffLayerCount(unit) {
  return (unit?.debuffs ?? []).reduce((total, debuff) =>
    total + Math.max(1, Math.floor(Number(debuff?.stacks) || 1)), 0);
}

function addElementalBlessing(unit, state) {
  if (!unit?.alive) return;
  unit.buffs ??= [];
  upsertModifier(unit.buffs, {
    id: ELEM_BLESSING_ID,
    type: 'elemental-blessing',
    statType: 'damage-reduction',
    magnitude: 0.10,
    durationType: 'permanent',
    dispellable: true,
    source: unit.id,
    sourceSkill: '3303020151',
  }, { maxStacks: 3, stacksToAdd: 1, round: state?.round ?? 0 });
}

function triggerFrostReap(unit, state, actionId) {
  if (!unit?.alive) return;
  const prop = proprietaryOf(unit);
  if (prop.h3030201LastReapActionId === actionId && actionId > 0) return;
  prop.h3030201LastReapActionId = actionId;

  const round = Number(state?.round ?? 1);
  const events = state?.events;
  const dmgAmount = effectiveAttack(unit) * 0.20;
  for (const enemy of livingEnemies(state, unit.team)) {
    dealBonusDamage(unit, enemy, dmgAmount, state, {
      actionId,
      isTrueDamage: true,
      canCrit: false,
    });
    if (!enemy.alive) continue;
    reduceEnergy(enemy, 50);
    applyControlOrDebuff(unit, enemy, {
      id: FROST_REAP_RES_ID,
      type: 'status-resist-down',
      statType: 'status-resist',
      magnitude: -0.10,
      duration: 2,
      maxStacks: 3,
      stacks: 1,
      round,
      events,
      actionId,
      abilityId: 3303020131,
    });
  }
}

function withFlag(skill, extraImpl) {
  return { ...skill, implementation: { ...skill.implementation, ...extraImpl } };
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2303020113',
    name: '绝对零度',
    type: 'Ultimate',
    description: '对敌方血量百分比最低的单位造成248%的物理伤害，并根据该目标已损失的血量百分比提升伤害加成，最大能够提升25%',
    ability: { tid: 2303020113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2303020113, type_des: 3, show_name: 602500685, skill_icon: 'Icon_Skill_yilishabai_n1.png', text: 601501049, detail_text: 0 },
    effectType: 'damage',
    targetType: 'lowest-hp-enemy',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit-enemies',
      target: { targetType: 'lowest-hp-enemy' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 2.48, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3303020111',
    name: '冰焰',
    type: 'Passive',
    description: '终结技获得10%无视防御，对{0}目标额外提升15%无视防御',
    ability: { tid: 3303020111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3303020111, type_des: 2, show_name: 602500869, skill_icon: 'Icon_Skill_yilishabai_b1.png', text: 601502135, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3303020131',
    name: '索魂冰刃',
    type: 'Passive',
    description: '终结技若击杀目标，追加释放1次{0}',
    ability: { tid: 3303020131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3303020131, type_des: 2, show_name: 602500871, skill_icon: 'Icon_Skill_yilishabai_b3.png', text: 601502137, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '3303020151',
    name: '临别礼物',
    type: 'Passive',
    description: '释放终结技后获得1层{0}',
    ability: { tid: 3303020151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3303020151, type_des: 2, show_name: 602500873, skill_icon: 'Icon_Skill_yilishabai_b5.png', text: 601502139, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4303020161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '敌人普攻/绝招处于{0}的冰镰使徒时，有50%概率降低15%最终增伤，最多叠加3层，持续2回合；处于{1}状态的敌人100%触发该效果',
    ability: { tid: 4303020161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4303020161, type_des: 4, show_name: 602501090, skill_icon: 'Icon_Skill_juexing.png', text: 601503081, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4303020162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '战斗开始时获得1层{0}',
    ability: { tid: 4303020162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4303020162, type_des: 4, show_name: 602501091, skill_icon: 'Icon_Skill_juexing.png', text: 601503082, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4303020163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技提升25%的伤害加成；释放终结技后，即可释放{0}',
    ability: { tid: 4303020163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4303020163, type_des: 4, show_name: 602501092, skill_icon: 'Icon_Skill_juexing.png', text: 601503083, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '333020171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 333020171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333020171, type_des: 9, show_name: 6503236, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400136, detail_text: 0 },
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
    notes: 'Mastery: final damage reduction +5% on battle start.',
  }),
  withFlag(makeCatalogSkill({
    id: '333020172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 333020172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333020172, type_des: 9, show_name: 6503237, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400137, detail_text: 0 },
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
    notes: '进入战斗后最大生命值增幅+5%。',
  }), { requiresInvestigation: false }),
  makeCatalogSkill({
    id: '333020173',
    name: '泰然自若',
    type: 'Mastery',
    description: '进入战斗后，抗暴率提升5%和暴击伤害减免提升10%',
    ability: { tid: 333020173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333020173, type_des: 9, show_name: 6503238, skill_icon: 'mastery_skill_blue_01.png', text: 604400138, detail_text: 0 },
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
    id: '333020174',
    name: '盘石之固',
    type: 'Mastery',
    description: '普攻/绝招后，自身下一次受到伤害降低15%',
    ability: { tid: 333020174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333020174, type_des: 9, show_name: 6503239, skill_icon: 'mastery_skill_blue_02.png', text: 604400139, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.15, isPercentage: true },
      duration: { durationType: 'trigger-count', triggers: 1, trigger: 'damage-taken' },
      chance: 1,
      unique: true,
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
          duration: { durationType: 'trigger-count', triggers: 1, trigger: 'damage-taken' },
          chance: 1,
          unique: true,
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
          duration: { durationType: 'trigger-count', triggers: 1, trigger: 'damage-taken' },
          chance: 1,
          unique: true,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }),
  withFlag(makeCatalogSkill({
    id: '333020175',
    name: '彻骨寒气',
    type: 'Mastery',
    description: '前3回合，受到最终伤害降低8%，第3回合结束时回复自身5%的最大生命值',
    ability: { tid: 333020175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333020175, type_des: 9, show_name: 6503240, skill_icon: 'mastery_skill_blue_03.png', text: 604400140, detail_text: 0 },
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
        effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05, overheal: false },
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
        maxTriggers: 1,
        oncePerBattle: true,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05, overheal: false },
          duration: { durationType: 'instant', rounds: 0 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }), { requiresInvestigation: false }),
  withFlag(makeCatalogSkill({
    id: '6303020105',
    name: '伊丽莎白_稀有技能',
    type: 'Passive',
    description: '自身发动任意攻击时附加20%伤害加成，并根据目标减益层数附加以下效果：\n若目标减益效果大于等于3层，恢复自身15%最大生命值，每回合最多触发5次；\n若目标减益效果大于等于6层，本次攻击根据目标已损失的生命百分比提升暴击率和暴击伤害，最大可提升25%；\n若目标减益效果大于等于9层，恢复自身200点能量，每回合最多触发5次',
    ability: { tid: 6303020105, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 6303020105, type_des: 3, show_name: 602501302, skill_icon: 'Icon_Skill_yilishabai_n1.png', text: 601600035, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'single' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 1, canCrit: true },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.2, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    ],
    triggers: [{
      triggerType: 'on-attack',
      condition: null,
      conditionKey: null,
      cooldown: 0,
      maxTriggers: 0,
      oncePerBattle: false,
      oncePerRound: false,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.2, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      priority: 0,
      chance: 1,
    }],
  }), { requiresInvestigation: true }),
  withFlag(makeCatalogSkill({
    id: '6910001029',
    name: 'Skill 6910001029',
    type: 'Passive',
    status: 'Executable',
    category: 'metadata fallback',
    description: '',
    ability: { tid: 6910001029, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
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
    skillId: '2303020113',
    kind: 'h3030201-ultimate-lost-hp',
    requires: ['对敌方血量百分比最低的单位造成248%的物理伤害', '最大能够提升25%'],
    evidence: '对敌方血量百分比最低的单位造成248%的物理伤害，并根据该目标已损失的血量百分比提升伤害加成，最大能够提升25%',
    config: { maxBonus: 0.25 },
  },
  {
    skillId: '3303020111',
    kind: 'h3030201-ice-flame',
    requires: ['终结技获得10%无视防御', '额外提升15%无视防御'],
    evidence: '终结技获得10%无视防御，对【燃烧】目标额外提升15%无视防御',
    config: { baseIgnore: 0.10, burnExtraIgnore: 0.15 },
  },
  {
    skillId: '3303020131',
    kind: 'h3030201-soul-reaper',
    requires: ['终结技若击杀目标，追加释放1次'],
    evidence: '终结技若击杀目标，追加释放1次【寒霜收割】',
    config: {},
  },
  {
    skillId: '3303020151',
    kind: 'h3030201-parting-gift',
    requires: ['释放终结技后获得1层'],
    evidence: '释放终结技后获得1层【元素护佑】',
    config: {},
  },
  {
    skillId: '4303020161',
    kind: 'h3030201-awake1',
    requires: ['有50%概率降低15%最终增伤，最多叠加3层，持续2回合', '100%触发该效果'],
    evidence: '敌人普攻/绝招处于【元素护佑】的冰镰使徒时，有50%概率降低15%最终增伤，最多叠加3层，持续2回合；处于【燃烧】状态的敌人100%触发该效果',
    config: {},
  },
  {
    skillId: '4303020162',
    kind: 'h3030201-awake2',
    requires: ['战斗开始时获得1层'],
    evidence: '战斗开始时获得1层【元素护佑】',
    config: {},
  },
  {
    skillId: '4303020163',
    kind: 'h3030201-awake3',
    requires: ['终结技提升25%的伤害加成；释放终结技后，即可释放'],
    evidence: '终结技提升25%的伤害加成；释放终结技后，即可释放【寒霜收割】',
    config: {},
  },
  {
    skillId: '6303020105',
    kind: 'h3030201-rare',
    requires: [
      '自身发动任意攻击时附加20%伤害加成',
      '若目标减益效果大于等于3层，恢复自身15%最大生命值，每回合最多触发5次',
      '若目标减益效果大于等于6层，本次攻击根据目标已损失的生命百分比提升暴击率和暴击伤害，最大可提升25%',
      '若目标减益效果大于等于9层，恢复自身200点能量，每回合最多触发5次',
    ],
    evidence: '自身发动任意攻击时附加20%伤害加成；>=3层减益回15%最大生命(5次/回合)；>=6层按已损生命提升最多25%暴击率与暴击伤害；>=9层回200能量(5次/回合)',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h3030201-ultimate-lost-hp': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      if (Number(payload?.skill?.id) !== 2303020113) return false;
      const targets = typeof payload.resolveTargets === 'function' ? payload.resolveTargets() : [];
      const target = targets[0];
      if (!target?.alive) return false;
      const lostRatio = Math.max(0, Math.min(1, 1 - (target.hp || 0) / Math.max(1, target.maxHp || 1)));
      const bonus = Math.min(0.25, lostRatio * 0.25);
      if (!(bonus > 0)) return false;
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: ULT_LOST_HP_DMG_ID,
        statType: 'damage-bonus',
        actionType: 'ultimate',
        magnitude: bonus,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: owner.id,
        sourceSkill: '2303020113',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== owner.id) return false;
      removeModifierById(owner.buffs, ULT_LOST_HP_DMG_ID, owner.id);
      return null;
    }, {});
    return { ultimateLostHpBonus: 0.25 };
  },

  'h3030201-ice-flame': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: ICE_FLAME_BASE_ID,
      statType: 'ignore-defense',
      actionType: 'ultimate',
      magnitude: 0.10,
      durationType: 'permanent',
      dispellable: false,
      source: unit.id,
      sourceSkill: '3303020111',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const targets = typeof payload.resolveTargets === 'function' ? payload.resolveTargets() : [];
      if (!targets.some(t => t?.alive && hasBurn(t))) return false;
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: ICE_FLAME_BURN_ID,
        statType: 'ignore-defense',
        actionType: 'ultimate',
        magnitude: 0.15,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: owner.id,
        sourceSkill: '3303020111',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== owner.id) return false;
      removeModifierById(owner.buffs, ICE_FLAME_BURN_ID, owner.id);
      return null;
    }, {});
    return { baseIgnore: 0.10, burnExtraIgnore: 0.15 };
  },

  'h3030201-soul-reaper': ({ unit }) => {
    const prop = proprietaryOf(unit);
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
      if (payload?.killer?.id !== owner.id) return false;
      if (state?.actionContext?.actionType !== 'ultimate') return false;
      prop.h3030201UltKillActionId = Number(payload?.actionId ?? state?.currentActionId ?? 0);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const actionId = Number(payload?.actionId ?? state?.currentActionId ?? 0);
      if (prop.h3030201UltKillActionId !== actionId) return false;
      triggerFrostReap(owner, state, actionId);
      return null;
    }, {});
    return { frostReapOnKill: true };
  },

  'h3030201-parting-gift': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      addElementalBlessing(owner, state);
      return null;
    }, {});
    return { elementalBlessingOnUlt: true };
  },

  'h3030201-awake1': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== owner.id || !owner.alive) return false;
      const attacker = payload?.actor;
      if (!attacker?.alive || attacker.team === owner.team) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      if (!hasModifier(owner.buffs, ELEM_BLESSING_ID)) return false;

      const guaranteed = hasBurn(attacker);
      if (!guaranteed && (state?.random ? state.random() : 0.5) >= 0.5) return false;

      applyControlOrDebuff(owner, attacker, {
        id: AWAKE1_DMG_DOWN_ID,
        type: 'damage-bonus-down',
        statType: 'damage-bonus',
        magnitude: -0.15,
        duration: 2,
        maxStacks: 3,
        stacks: 1,
        round: Number(state?.round ?? 1),
        events: state?.events,
        actionId: payload?.actionId ?? state?.currentActionId ?? 0,
        abilityId: 4303020161,
      });
      return null;
    }, {});
    return { awake1: true };
  },

  'h3030201-awake2': ({ unit, state }) => {
    addElementalBlessing(unit, state);
    return { openingElementalBlessing: 1 };
  },

  'h3030201-awake3': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: AWAKE3_ULT_DMG_ID,
      statType: 'damage-bonus',
      actionType: 'ultimate',
      magnitude: 0.25,
      durationType: 'permanent',
      dispellable: false,
      source: unit.id,
      sourceSkill: '4303020163',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const actionId = Number(payload?.actionId ?? state?.currentActionId ?? 0);
      triggerFrostReap(owner, state, actionId);
      return null;
    }, {});
    return { awake3UltBonus: 0.25, frostReapOnUlt: true };
  },

  'h3030201-rare': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: RARE_DMG_BONUS_ID,
      statType: 'damage-bonus',
      magnitude: 0.20,
      durationType: 'permanent',
      dispellable: false,
      source: unit.id,
      sourceSkill: '6303020105',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id) return false;
      const targets = typeof payload.resolveTargets === 'function' ? payload.resolveTargets() : [];
      let maxLost = 0;
      let qualifies = false;
      for (const target of targets) {
        if (!target?.alive || target.team === owner.team) continue;
        if (debuffLayerCount(target) < 6) continue;
        qualifies = true;
        const lost = Math.max(0, Math.min(1, 1 - (target.hp || 0) / Math.max(1, target.maxHp || 1)));
        if (lost > maxLost) maxLost = lost;
      }
      if (!qualifies || !(maxLost > 0)) return false;
      const bonus = Math.min(0.25, maxLost * 0.25);
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: RARE_CRIT_ID,
        statModifiers: { 'crit-rate': bonus, 'crit-damage': bonus },
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: owner.id,
        sourceSkill: '6303020105',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || !owner.alive) return false;
      const target = payload?.target;
      if (!target?.alive) return false;
      const layers = debuffLayerCount(target);
      if (layers < 3) return false;

      const round = Number(state?.round ?? 1);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const events = state?.events;

      const healKey = counterKey('h3030201-rare-heal', round, owner.id);
      if (readCounter(owner, healKey) < 5) {
        bumpCounter(owner, healKey, 1);
        const amount = Math.floor(effectiveMaxHp(owner) * 0.15);
        const oldHp = Math.max(0, Number(owner.hp) || 0);
        const newHp = Math.min(owner.maxHp, oldHp + amount);
        const actualHeal = newHp - oldHp;
        if (actualHeal > 0) {
          owner.hp = newHp;
          owner.healsReceived = (Number(owner.healsReceived) || 0) + actualHeal;
          if (Array.isArray(events)) {
            events.push({
              kind: 'effect',
              id: actionId,
              type: 'heal',
              actor: owner.id,
              target: owner.id,
              value: actualHeal,
              actualHeal,
              oldHp,
              newHp,
              overheal: false,
            });
          }
        }
      }

      if (layers >= 9) {
        const energyKey = counterKey('h3030201-rare-energy', round, owner.id);
        if (readCounter(owner, energyKey) < 5 && canGainEnergy(owner)) {
          bumpCounter(owner, energyKey, 1);
          const oldEnergy = Math.max(0, Number(owner.energy) || 0);
          const newEnergy = Math.min(1000, oldEnergy + 200);
          owner.energy = newEnergy;
          if (Array.isArray(events)) {
            events.push({
              kind: 'effect',
              id: actionId,
              type: 'energy',
              actor: owner.id,
              target: owner.id,
              energyType: 'gain',
              magnitude: 200,
              oldEnergy,
              newEnergy,
              reason: 'debuff-threshold-energy',
            });
          }
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== owner.id) return false;
      removeModifierById(owner.buffs, RARE_CRIT_ID, owner.id);
      return null;
    }, {});

    return { rarePassive: true, debuffThreshold: 3, healRatio: 0.15, energyThreshold: 9, energy: 200, maxPerRound: 5 };
  },
};
