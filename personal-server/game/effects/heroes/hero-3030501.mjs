/**
 * Hero 3030501 — 蜜雪儿 (Michelle, Quality 50 SSR Elemental Assassin/Control)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (44 【冰冻】, 62 【冰雪光环】).
 */

import {
  BUFF_CHANGE_REASON,
  BUFF_SIGN,
  PROPRIETARY_HOOKS,
  applyControlOrDebuff,
  canGainEnergy,
  dealBonusDamage,
  dispelBuffs,
  effectiveAttack,
  enemyColumnOf,
  hasSkill,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  pickLowestHp,
  pickRandom,
  provenBuffTid,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';
import { EffectExecutor } from '../effect-executor.mjs';
import { runHooks } from '../proprietary-state.mjs';

export const HERO_ID = 3030501;
export const HERO_NAME = '蜜雪儿';

const ULT_DEBUFF_ID = 'h3030501-ult-debuff';
const AWAKE2_HIT_ID = 'h3030501-awake2-hit';
const FROST_LORD_DMG_ID = 'h3030501-frost-lord-dmg';
const ICE_AURA_ID = 'h3030501-ice-aura';
const CRUNCHY_VULN_ID = 'h3030501-crunchy-crit-vuln';

function isFrozen(unit) {
  return Boolean(unit?.debuffs?.some(entry => entry.type === 'freeze' || entry.statusType === 'freeze'));
}

function applyNamedStatus(state, actor, target, { statusType, rounds, actionId, sourceSkill, reason }) {
  if (!actor || !target?.alive || !statusType) return null;
  const executor = new EffectExecutor(state);
  const duration = { durationType: 'timed', rounds: Math.max(1, Number(rounds) || 1) };
  const result = executor.executeStatus({
    statusType,
    stacks: 1,
    maxStacks: 1,
    unique: true,
    duration,
    sourceSkill,
  }, actor, target);
  if (!result) return null;
  result.sourceSkill = sourceSkill;
  const events = state?.events;
  if (Array.isArray(events)) {
    events.push({ ...result, kind: 'effect', id: actionId, reason });
    const tid = provenBuffTid(statusType);
    const layers = Math.max(0, Math.floor(Number(result.stacksDelta ?? result.stacks) || 0));
    if (tid && layers > 0) {
      events.push({
        kind: 'buff-change',
        id: actionId,
        buffs: [{
          aimId: target.id,
          tid,
          overlay: layers,
          sign: BUFF_SIGN.ADD,
          casterId: actor.id,
          changeReason: BUFF_CHANGE_REASON.NONE,
          abilityId: Number(sourceSkill) || 0,
        }],
      });
    }
  }
  runHooks(state, PROPRIETARY_HOOKS.STATUS_APPLIED, {
    actor,
    target,
    statusType,
    actionId,
    sourceSkill,
    result,
    reason,
  }, events);
  return result;
}

function resolveRareIcicleOutcome(owner, target, state, actionId, sourceSkill = '6401030108') {
  if (!target?.alive) return false;
  const success = (typeof state?.random === 'function' ? state.random() : 0.5) < 0.30;
  const statusType = success ? 'freeze' : 'silence';
  const applied = applyNamedStatus(state, owner, target, {
    statusType,
    rounds: 1,
    actionId,
    sourceSkill,
    reason: success ? 'freeze-success' : 'freeze-failure-silence',
  });
  if (!applied) return false;
  if (success && canGainEnergy(owner)) {
    const oldEnergy = Math.max(0, Number(owner.energy) || 0);
    const newEnergy = Math.min(1000, oldEnergy + 200);
    owner.energy = newEnergy;
    if (Array.isArray(state?.events)) {
      state.events.push({
        kind: 'effect',
        id: actionId,
        type: 'energy',
        actor: owner.id,
        target: owner.id,
        energyType: 'gain',
        magnitude: 200,
        oldEnergy,
        newEnergy,
        reason: 'freeze-success-energy',
      });
    }
  }
  return true;
}

function syncCrunchyDebuffs(owner, state) {
  for (const enemy of livingEnemies(state, owner.team)) {
    if (owner.alive && isFrozen(enemy)) {
      enemy.debuffs ??= [];
      upsertModifier(enemy.debuffs, {
        id: CRUNCHY_VULN_ID,
        type: 'crunchy-crit-vuln',
        statType: 'crit-damage-reduction',
        magnitude: -0.20,
        durationType: 'permanent',
        dispellable: false,
        source: owner.id,
        sourceSkill: '333050175',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
    } else {
      removeModifierById(enemy.debuffs, CRUNCHY_VULN_ID, owner.id);
    }
  }
}

function withFlag(skill, extraImpl) {
  return { ...skill, implementation: { ...skill.implementation, ...extraImpl } };
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2303050113',
    name: '寒霜风暴',
    type: 'Ultimate',
    description: '对敌方全体造成83%的魔法伤害，附带30%的最终暴击率，并降低敌方10%的最终伤害和10%的攻击，持续2回合\n终结技释放后，对敌方生命最低单位所在列释放一道冰锥术，造成攻击力30%的法术伤害',
    ability: { tid: 2303050113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2303050113, type_des: 3, show_name: 602500703, skill_icon: 'Icon_Skill_mixueer_n1.png', text: 601501052, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit-enemies',
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 0.83, canCrit: true, critRateBonus: 0.30 },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3303050111',
    name: '贯穿冰刺',
    type: 'Passive',
    description: '终结技释放后追加冰锥术造成魔法伤害系数提升至70%',
    ability: { tid: 3303050111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3303050111, type_des: 2, show_name: 602500919, skill_icon: 'Icon_Skill_mixueer_b1.png', text: 601502150, detail_text: 0 },
    effectType: 'damage',
    targetType: 'lowest-hp-enemy-column',
  }),
  makeCatalogSkill({
    id: '3303050131',
    name: '冰霜主宰',
    type: 'Passive',
    description: '攻击生命高于70%的敌人时，最终伤害提升25%',
    ability: { tid: 3303050131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3303050131, type_des: 2, show_name: 602500921, skill_icon: 'Icon_Skill_mixueer_b3.png', text: 601502152, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3303050151',
    name: '冻结万物',
    type: 'Passive',
    description: '终结技有50%概率使1个敌方{0}；解锁{1}',
    ability: { tid: 3303050151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3303050151, type_des: 2, show_name: 602500923, skill_icon: 'Icon_Skill_mixueer_b5.png', text: 601502154, detail_text: 0 },
    effectType: 'status',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4303050161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【冻结万物】得到强化，终结技有50%概率使敌方2个单位陷入{0}',
    ability: { tid: 4303050161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4303050161, type_des: 4, show_name: 602501120, skill_icon: 'Icon_Skill_juexing.png', text: 601503090, detail_text: 0 },
    effectType: 'status',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4303050162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '释放终结技时，降低目标最终增伤和攻击力的系数提升至15%，并附加30%的最终命中率',
    ability: { tid: 4303050162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4303050162, type_des: 4, show_name: 602501121, skill_icon: 'Icon_Skill_juexing.png', text: 601503091, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4303050163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【冻结万物】得到强化，终结技有65%概率使敌方2个单位陷入{0}，并驱散敌方2个增益',
    ability: { tid: 4303050163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4303050163, type_des: 4, show_name: 602501122, skill_icon: 'Icon_Skill_juexing.png', text: 601503092, detail_text: 0 },
    effectType: 'status',
    targetType: 'all-enemies',
  }),
  withFlag(makeCatalogSkill({
    id: '6910000104',
    name: 'Skill 6910000104',
    type: 'Passive',
    status: 'Executable',
    category: 'metadata fallback',
    description: '',
    ability: { tid: 6910000104, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: null,
    effectType: 'damage',
    targetType: 'single',
    effects: [{
      target: { targetType: 'single' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 2, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
    notes: 'Hidden passive without FightTable.AbilityDes text (metadata fallback).',
  }), { requiresInvestigation: true }),
  makeCatalogSkill({
    id: '333050171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 333050171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333050171, type_des: 9, show_name: 6503251, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400151, detail_text: 0 },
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
  }),
  makeCatalogSkill({
    id: '333050172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 333050172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333050172, type_des: 9, show_name: 6503252, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400152, detail_text: 0 },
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
  }),
  makeCatalogSkill({
    id: '333050173',
    name: '弱点洞悉',
    type: 'Mastery',
    description: '进入战斗后，无视防御提升5%和命中率提升10%',
    ability: { tid: 333050173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333050173, type_des: 9, show_name: 6503253, skill_icon: 'mastery_skill_whiteblue_01.png', text: 604400153, detail_text: 0 },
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
        conditionKey: null,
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
        conditionKey: null,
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
    id: '333050174',
    name: '切骨之寒',
    type: 'Mastery',
    description: '普攻/绝招后，额外降低目标5%最终减伤，持续1回合',
    ability: { tid: 333050174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333050174, type_des: 9, show_name: 6503254, skill_icon: 'mastery_skill_whiteblue_02.png', text: 604400154, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'single',
    effects: [{
      target: { targetType: 'single' },
      effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: -0.05, isPercentage: true },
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
          target: { targetType: 'single' },
          effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: -0.05, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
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
          effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: -0.05, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
      },
    ],
  }),
  withFlag(makeCatalogSkill({
    id: '333050175',
    name: '嘎嘣脆',
    type: 'Mastery',
    description: '【冰冻】状态的敌人受到暴击伤害提升20%',
    ability: { tid: 333050175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333050175, type_des: 9, show_name: 6503255, skill_icon: 'mastery_skill_whiteblue_03.png', text: 604400155, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.2, isPercentage: true },
      duration: { durationType: 'permanent', rounds: 0 },
      chance: 1,
    }],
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
        effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.2, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      priority: 0,
    }],
  }), { requiresInvestigation: true }),
  // Kept strictly separate from ordinary ultimate 2303050113 (type: 'Passive', ability.type === 3).
  withFlag(makeCatalogSkill({
    id: '6401030108',
    name: '蜜雪儿_稀有技能',
    type: 'Passive',
    description: '释放冰锥术时，有30%概率使目标冰冻，若成功添加【冰冻】，则恢复自身200点能量，若【冰冻】失败，则为其添加【沉默】效果，持续1回合',
    ability: { tid: 6401030108, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 6401030108, type_des: 3, show_name: 602501262, skill_icon: 'Icon_Skill_mixueer_n1.png', text: 601600024, detail_text: 0 },
    effectType: 'status',
    targetType: 'single',
    effects: [{
      target: { targetType: 'single' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 1.5, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }), { requiresInvestigation: true }),
  withFlag(makeCatalogSkill({
    id: '6910001032',
    name: 'Skill 6910001032',
    type: 'Passive',
    status: 'Executable',
    category: 'metadata fallback',
    description: '',
    ability: { tid: 6910001032, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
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
    skillId: '2303050113',
    kind: 'h3030501-frost-storm',
    requires: [
      '对敌方全体造成83%的魔法伤害，附带30%的最终暴击率',
      '对敌方生命最低单位所在列释放一道冰锥术，造成攻击力30%的法术伤害',
    ],
    evidence: '对敌方全体造成83%的魔法伤害，附带30%的最终暴击率，降低敌方10%最终伤害和10%攻击2回合；释放后对敌方生命最低单位所在列释放冰锥术造成30%攻击力法术伤害',
    config: {},
  },
  {
    skillId: '3303050111',
    kind: 'h3030501-piercing-icicle',
    requires: ['终结技释放后追加冰锥术造成魔法伤害系数提升至70%'],
    evidence: '终结技释放后追加冰锥术造成魔法伤害系数提升至70%',
    config: { icicleMultiplier: 0.70 },
  },
  {
    skillId: '3303050131',
    kind: 'h3030501-frost-lord',
    requires: ['攻击生命高于70%的敌人时，最终伤害提升25%'],
    evidence: '攻击生命高于70%的敌人时，最终伤害提升25%',
    config: { hpThreshold: 0.70, damageBonus: 0.25 },
  },
  {
    skillId: '3303050151',
    kind: 'h3030501-freeze-all',
    requires: ['终结技有50%概率使1个敌方', '解锁'],
    evidence: '终结技有50%概率使1个敌方【冰冻】；解锁【冰雪光环】（提升我方全体5%伤害减免）',
    config: { freezeChance: 0.50, freezeCount: 1, auraDr: 0.05 },
  },
  {
    skillId: '4303050161',
    kind: 'h3030501-awake1',
    requires: ['【冻结万物】得到强化，终结技有50%概率使敌方2个单位陷入'],
    evidence: '【冻结万物】得到强化，终结技有50%概率使敌方2个单位陷入【冰冻】',
    config: { freezeCount: 2 },
  },
  {
    skillId: '4303050162',
    kind: 'h3030501-awake2',
    requires: ['降低目标最终增伤和攻击力的系数提升至15%，并附加30%的最终命中率'],
    evidence: '释放终结技时，降低目标最终增伤和攻击力的系数提升至15%，并附加30%的最终命中率',
    config: { debuffVal: -0.15, hitRate: 0.30 },
  },
  {
    skillId: '4303050163',
    kind: 'h3030501-awake3',
    requires: ['【冻结万物】得到强化，终结技有65%概率使敌方2个单位陷入', '并驱散敌方2个增益'],
    evidence: '【冻结万物】得到强化，终结技有65%概率使敌方2个单位陷入【冰冻】，并驱散敌方2个增益',
    config: { freezeChance: 0.65, freezeCount: 2, dispelCount: 2 },
  },
  {
    skillId: '333050175',
    kind: 'h3030501-crunchy',
    requires: ['【冰冻】状态的敌人受到暴击伤害提升20%'],
    evidence: '【冰冻】状态的敌人受到暴击伤害提升20%',
    config: { critDmgBonus: 0.20, replaceTriggers: true },
  },
  {
    skillId: '6401030108',
    kind: 'h3030501-rare',
    requires: [
      '释放冰锥术时，有30%概率使目标冰冻',
      '若成功添加【冰冻】，则恢复自身200点能量',
      '若【冰冻】失败，则为其添加【沉默】效果，持续1回合',
    ],
    evidence: '释放冰锥术时，有30%概率使目标冰冻，若成功添加【冰冻】，则恢复自身200点能量，若【冰冻】失败，则为其添加【沉默】效果，持续1回合',
    config: { chance: 0.30, successEnergy: 200, rounds: 1 },
  },
];

export const HANDLERS = {
  'h3030501-frost-storm': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || Number(payload?.skill?.id) !== 2303050113) return false;
      if (hasSkill(owner, '4303050162')) {
        owner.buffs ??= [];
        upsertModifier(owner.buffs, {
          id: AWAKE2_HIT_ID,
          statType: 'hit-rate',
          actionType: 'ultimate',
          magnitude: 0.30,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: owner.id,
          sourceSkill: '4303050162',
        }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || Number(payload?.skill?.id) !== 2303050113) return false;
      removeModifierById(owner.buffs, AWAKE2_HIT_ID, owner.id);
      const round = Number(state?.round ?? 1);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const events = state?.events;
      const debuffVal = hasSkill(owner, '4303050162') ? -0.15 : -0.10;

      // 1. Reduce enemy final damage & attack for 2 rounds.
      for (const enemy of livingEnemies(state, owner.team)) {
        applyControlOrDebuff(owner, enemy, {
          id: ULT_DEBUFF_ID,
          type: 'frost-weak',
          statModifiers: { 'damage-bonus': debuffVal, 'attack-percent': debuffVal },
          duration: 2,
          maxStacks: 1,
          stacks: 1,
          round,
          events,
          actionId,
          abilityId: 2303050113,
        });
      }

      // 2. 冻结万物 / Awakenings 1 & 3 freeze & dispel.
      if (hasSkill(owner, '3303050151') || hasSkill(owner, '4303050161') || hasSkill(owner, '4303050163')) {
        const hasA3 = hasSkill(owner, '4303050163');
        const freezeCount = (hasSkill(owner, '4303050161') || hasA3) ? 2 : 1;
        const freezeChance = hasA3 ? 0.65 : 0.50;
        const picked = pickRandom(livingEnemies(state, owner.team), freezeCount, state);
        for (const target of picked) {
          if ((state?.random ? state.random() : 0.5) < freezeChance) {
            applyNamedStatus(state, owner, target, {
              statusType: 'freeze',
              rounds: 1,
              actionId,
              sourceSkill: '3303050151',
              reason: 'h3030501-freeze-all',
            });
          }
          if (hasA3 && target.alive) {
            dispelBuffs(target, 2, { events, actionId });
          }
        }
      }

      // 3. Follow-up 冰锥术 on lowest-HP enemy column.
      const icicleMult = hasSkill(owner, '3303050111') ? 0.70 : 0.30;
      const anchor = pickLowestHp(livingEnemies(state, owner.team), 1)[0];
      if (anchor) {
        const colTargets = enemyColumnOf(state, owner.team, anchor.loc);
        const hasRare = hasSkill(owner, '6401030108');
        for (const target of colTargets) {
          if (!target.alive) continue;
          dealBonusDamage(owner, target, effectiveAttack(owner) * icicleMult, state, {
            actionId,
            isTrueDamage: false,
            canCrit: true,
          });
          if (hasRare && target.alive) {
            resolveRareIcicleOutcome(owner, target, state, actionId, '6401030108');
          }
        }
      }
      return null;
    }, {});

    return { frostStorm: true };
  },

  'h3030501-piercing-icicle': () => ({ icicleMultiplier: 0.70 }),

  'h3030501-frost-lord': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id) return false;
      const targets = typeof payload.resolveTargets === 'function' ? payload.resolveTargets() : [];
      if (!targets.some(t => t?.alive && t.team !== owner.team && t.hp > t.maxHp * 0.70)) return false;
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: FROST_LORD_DMG_ID,
        statType: 'damage-bonus',
        magnitude: 0.25,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: owner.id,
        sourceSkill: '3303050131',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== owner.id) return false;
      removeModifierById(owner.buffs, FROST_LORD_DMG_ID, owner.id);
      return null;
    }, {});

    return { hpAbove70Bonus: 0.25 };
  },

  'h3030501-freeze-all': ({ unit, state }) => {
    for (const ally of livingTeam(state, unit.team)) {
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: ICE_AURA_ID,
        type: 'ice-aura',
        statType: 'damage-reduction',
        magnitude: 0.05,
        durationType: 'permanent',
        dispellable: false,
        source: unit.id,
        sourceSkill: '3303050151',
      }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    }

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      if (payload?.unit?.id !== owner.id) return false;
      for (const ally of hookState?.allUnits ?? []) {
        if (ally.team !== owner.team) continue;
        removeModifierById(ally.buffs, ICE_AURA_ID, owner.id);
      }
      return null;
    }, {});

    return { aura: '冰雪光环', auraDr: 0.05 };
  },

  'h3030501-awake1': () => ({ freezeCount: 2 }),
  'h3030501-awake2': () => ({ debuffVal: -0.15, hitRate: 0.30 }),
  'h3030501-awake3': () => ({ freezeChance: 0.65, freezeCount: 2, dispelCount: 2 }),

  'h3030501-crunchy': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload, state) => {
      if (payload?.statusType !== 'freeze') return false;
      syncCrunchyDebuffs(owner, state);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      syncCrunchyDebuffs(owner, state);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      syncCrunchyDebuffs(owner, state);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      syncCrunchyDebuffs(owner, state);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
      if (payload?.unit?.id !== owner.id) return false;
      for (const u of state?.allUnits ?? []) {
        removeModifierById(u.debuffs, CRUNCHY_VULN_ID, owner.id);
      }
      return null;
    }, {});
    return { frozenCritDmgTakenBonus: 0.20 };
  },

  'h3030501-rare': ({ unit, skill }) => {
    // Handles direct-cast legacy test path (6401030108 cast directly); real battle
    // icicle casts invoke resolveRareIcicleOutcome from h3030501-frost-storm.
    let pending = null;
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload) => {
      if (payload?.actor?.id !== owner.id) return false;
      if (String(payload?.skill?.id ?? '') !== String(skill.id)) return false;
      const targets = typeof payload.resolveTargets === 'function' ? payload.resolveTargets() : [];
      if (!targets.length) return false;
      pending = { actionId: Number(payload.actionId), targets };
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      const actionId = Number(payload?.actionId);
      if (!pending || pending.actionId !== actionId) return false;
      if (payload?.actor?.id !== owner.id) return false;
      if (String(payload?.skill?.id ?? '') !== String(skill.id)) return false;
      const targets = pending.targets;
      pending = null;
      let resolved = false;
      for (const target of targets) {
        if (resolveRareIcicleOutcome(owner, target, state, actionId, String(skill.id))) {
          resolved = true;
        }
      }
      return resolved ? null : false;
    }, {});

    return { rareIcicleFreezeChance: 0.30, successEnergy: 200, failureSilenceRounds: 1 };
  },
};
