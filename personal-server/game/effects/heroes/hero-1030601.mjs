/**
 * Hero 1030601 — 梦魅 (Dream, Quality 50 SSR Defense / Camp 1 极夜)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (110 【荆棘】, 111 【无限终结技】).
 *
 * S02 MANDATORY GUARD: 2103060113 has FightTable Ability.type === 3 (Passive),
 * NEVER an active Ultimate. Keep type: 'Passive', energyCost: 0, effects: [],
 * triggers: [] and never spend unit.energy or emit an active ultimate action
 * for 2103060113.
 */

import {
  PROPRIETARY_HOOKS,
  dealBonusDamage,
  effectiveAttack,
  effectiveDamageBonus,
  effectiveMaxHp,
  enemyPriorityFrontRow,
  grantShield,
  hasModifier,
  hasSkill,
  livingEnemies,
  makeCatalogSkill,
  pickRandom,
  proprietaryOf,
  registerHook,
  reportTriggeredHits,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 1030601;
export const HERO_NAME = '梦魅';

const SIN_PLEASURE_ID = 'h1030601-sin-pleasure';
const DEATH_MOCK_DR_ID = 'h1030601-death-mock-dr';
const BLOOD_VINE_DR_ID = 'h1030601-blood-vine-dr';
const M4_NEXT_ULT_ID = 'h1030601-m4-next-ult';
const M5_ULT_CRIT_ID = 'h1030601-m5-ult-crit';

function syncBloodVineDr(unit, state) {
  if (!hasSkill(unit, '4103060163')) return;
  unit.buffs ??= [];
  if (!unit.alive) {
    removeModifierById(unit.buffs, BLOOD_VINE_DR_ID, unit.id);
    return;
  }
  const maxHp = Math.max(1, effectiveMaxHp(unit));
  const lostRatio = Math.max(0, 1 - unit.hp / maxHp);
  const steps = Math.floor(lostRatio * 10);
  if (steps <= 0) {
    removeModifierById(unit.buffs, BLOOD_VINE_DR_ID, unit.id);
    return;
  }
  upsertModifier(unit.buffs, {
    id: BLOOD_VINE_DR_ID,
    statType: 'damage-reduction',
    magnitude: steps * 0.06,
    dispellable: false,
    durationType: 'permanent',
    source: unit.id,
    sourceSkill: '4103060163',
  }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
}

function checkDeathMock(unit, state, actionId = 0) {
  if (!hasSkill(unit, '4103060161') || !unit.alive) return;
  const p = proprietaryOf(unit);
  if (p.h1030601DeathMockUsed) return;
  if (unit.hp >= unit.maxHp * 0.40) return;
  p.h1030601DeathMockUsed = true;
  grantShield(unit, effectiveMaxHp(unit) * 0.60, state, { actionId, rounds: 3 });
  unit.buffs ??= [];
  upsertModifier(unit.buffs, {
    id: DEATH_MOCK_DR_ID,
    statType: 'damage-reduction',
    magnitude: 0.50,
    durationType: 'timed',
    duration: 3,
    remainingRounds: 3,
    source: unit.id,
    sourceSkill: '4103060161',
  }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
}

function recordThorn(unit, state) {
  if (!hasSkill(unit, '3103060131')) return;
  upsertModifier(unit.buffs, {
    id: SIN_PLEASURE_ID, statType: 'damage-bonus', magnitude: 0.10,
    dispellable: false, durationType: 'permanent', source: unit.id, sourceSkill: '3103060131',
  }, { maxStacks: 10, stacksToAdd: 1, round: state.round });
}

function thornProfile(unit, hpRatio) {
  if (hasSkill(unit, '3103060151')) {
    if (hpRatio < 0.40) return { thorns: 6, lostHpCoeff: 0.15, maxHitsPerTarget: 3 };
    if (hpRatio < 0.60) return { thorns: 5, lostHpCoeff: 0.12, maxHitsPerTarget: 3 };
    if (hpRatio < 0.80) return { thorns: 4, lostHpCoeff: 0.10, maxHitsPerTarget: 2 };
  }
  return { thorns: 3, lostHpCoeff: 0.08, maxHitsPerTarget: 2 };
}

function fireDreamThorns(unit, state, actionId = 0) {
  if (!unit?.alive) return;
  const start = state.events?.length;
  // Lose 10% of current HP (never self-lethal below 1 HP)
  const selfLoss = Math.floor(unit.hp * 0.10);
  if (selfLoss > 0 && unit.hp > 1) {
    unit.hp = Math.max(1, unit.hp - selfLoss);
  }
  checkDeathMock(unit, state, actionId);
  syncBloodVineDr(unit, state);

  const maxHp = Math.max(1, effectiveMaxHp(unit));
  const hpRatio = unit.hp / maxHp;
  const lostHp = Math.max(0, maxHp - unit.hp);

  const { thorns, lostHpCoeff, maxHitsPerTarget } = thornProfile(unit, hpRatio);

  // Up to +75% final damage as HP drops
  const lowHpBonus = Math.min(0.75, Math.max(0, (1 - hpRatio) * 0.75));
  let m4Bonus = 0;
  if (hasModifier(unit.buffs, M4_NEXT_ULT_ID)) {
    m4Bonus = 0.15;
    removeModifierById(unit.buffs, M4_NEXT_ULT_ID, unit.id);
  }

  const hasM5 = hasSkill(unit, '313060175');
  if (hasM5) {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: M5_ULT_CRIT_ID,
      statModifiers: { 'crit-rate': 0.10, 'crit-damage': 0.15 },
      durationType: 'timed',
      duration: 1,
      remainingRounds: 1,
      source: unit.id,
      sourceSkill: '313060175',
    }, { maxStacks: 1, stacksToAdd: 1, round: state.round });
  }

  const hits = new Map();
  for (let i = 0; i < thorns; i++) {
    let eligible = enemyPriorityFrontRow(state, unit.team)
      .filter(e => (hits.get(e.id) || 0) < maxHitsPerTarget);
    if (!eligible.length) {
      eligible = livingEnemies(state, unit.team)
        .filter(e => (hits.get(e.id) || 0) < maxHitsPerTarget);
    }
    if (!eligible.length) break;
    const target = pickRandom(eligible, 1, state)[0];
    if (!target?.alive) break;
    hits.set(target.id, (hits.get(target.id) || 0) + 1);

    const dmgBonus = effectiveDamageBonus(unit, 'ultimate', target, state?.allUnits) + lowHpBonus + m4Bonus;
    const physRaw = effectiveAttack(unit) * 1.20 * Math.max(0.1, 1 + dmgBonus);
    dealBonusDamage(unit, target, physRaw, state, {
      isTrueDamage: false,
      canCrit: true,
      actionId,
    });

    if (target.alive && lostHp > 0) {
      dealBonusDamage(unit, target, lostHp * lostHpCoeff, state, {
        isTrueDamage: true,
        parentAimId: target.id,
        canCrit: false,
        actionId,
      });
    }

    recordThorn(unit, state);
  }
  reportTriggeredHits(state, unit, start, 6103060106);

  if (hasM5) {
    removeModifierById(unit.buffs, M5_ULT_CRIT_ID, unit.id);
  }
}

export const CATALOG_SKILLS = [
  // S02 GUARD: 2103060113 has ability.type === 3 (Passive), NEVER Ultimate!
  makeCatalogSkill({
    id: '2103060113',
    name: '钻心罪欲',
    type: 'Passive',
    description: '损失自身当前生命值的10%，对敌方前排目标释放3根{0}，每个敌人最多受到2次攻击；自身血量越低，{0}伤害越高，最多增加75%最终伤害',
    ability: { tid: 2103060113, type: 3, dmg_type: 2, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 2103060113, type_des: 3, show_name: 602501211, skill_icon: 'Icon_Skill_mengmei_n1.png', text: 601501103, detail_text: 0, feature: [110] },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 0,
    effects: [],
    triggers: [],
  }),
  makeCatalogSkill({
    id: '3103060131',
    name: '罪恶快感',
    type: 'Passive',
    description: '每释放1根{0}，永久提升自身10%最终伤害加成，最多叠加10次',
    ability: { tid: 3103060131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103060131, type_des: 2, show_name: 602501214, skill_icon: 'Icon_Skill_mengmei_b3.png', text: 601502291, detail_text: 0, feature: [110] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '3103060151',
    name: '血罪狂欢',
    type: 'Passive',
    description: '释放终结技时，若自身血量低于80%，额外释放1根{0}，附加已损失生命值系数提升至10%；若自身血量低于60%，再额外释放1根{0}，附加已损失生命值系数提升至12%，每个目标受到荆棘的数量上限提升至3根；若自身血量低于40%，再额外释放1根{0}，附加已损失生命值系数提升至15%，每个目标受到荆棘的数量上限提升至3根；',
    ability: { tid: 3103060151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103060151, type_des: 2, show_name: 602501216, skill_icon: 'Icon_Skill_mengmei_b5.png', text: 601502293, detail_text: 0, feature: [110] },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103060161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【死亡嘲弄】自身血量首次低于40%时，给自身附加60%最大生命值的护盾，并提升50%减伤，持续3回合',
    ability: { tid: 4103060161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103060161, type_des: 4, show_name: 602501217, skill_icon: 'Icon_Skill_juexing.png', text: 601503174, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'self',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103060162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '首回合结束后进入{0}状态，持续到战斗结束',
    ability: { tid: 4103060162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103060162, type_des: 4, show_name: 602501218, skill_icon: 'Icon_Skill_juexing.png', text: 601503175, detail_text: 0, feature: [111] },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103060163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【渴血藤蔓】进入战斗后，自身血量每损失10%，提升6%最终伤害减免',
    ability: { tid: 4103060163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103060163, type_des: 4, show_name: 602501219, skill_icon: 'Icon_Skill_juexing.png', text: 601503176, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '313060171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 313060171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313060171, type_des: 9, show_name: 6503397, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400271, detail_text: 0, feature: [] },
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
    id: '313060172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 313060172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313060172, type_des: 9, show_name: 6503398, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400272, detail_text: 0, feature: [] },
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
    id: '313060173',
    name: '一晌贪欢',
    type: 'Mastery',
    description: '进入战斗后，抗暴率提升5%和暴击伤害减免提升10%',
    ability: { tid: 313060173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313060173, type_des: 9, show_name: 6503399, skill_icon: 'mastery_skill_purple_01.png', text: 604400273, detail_text: 0, feature: [] },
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
    id: '313060174',
    name: '如梦初醒',
    type: 'Mastery',
    description: '普攻/绝招后，自身下一次终结技伤害提升15%',
    ability: { tid: 313060174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313060174, type_des: 9, show_name: 6503400, skill_icon: 'mastery_skill_purple_02.png', text: 604400274, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-bonus', actionType: 'ultimate', magnitude: 0.15, isPercentage: true },
      duration: { durationType: 'trigger-count', rounds: 0, trigger: 'ultimate', remainingTriggers: 1 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '313060175',
    name: '坠入深渊',
    type: 'Mastery',
    description: '释放终结技时，额外附加10%暴击率和15%暴击伤害',
    ability: { tid: 313060175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313060175, type_des: 9, show_name: 6503401, skill_icon: 'mastery_skill_purple_03.png', text: 604400275, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true },
        duration: { durationType: 'trigger-count', rounds: 0, trigger: 'ultimate', remainingTriggers: 1 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.15, isPercentage: true },
        duration: { durationType: 'trigger-count', rounds: 0, trigger: 'ultimate', remainingTriggers: 1 },
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '6910001008',
    name: 'Skill 6910001008',
    type: 'Passive',
    description: '',
    ability: { tid: 6910001008, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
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
    skillId: '2103060113',
    kind: 'h1030601-thorns',
    requires: ['损失自身当前生命值的10%，对敌方前排目标释放3根{0}，每个敌人最多受到2次攻击'],
    evidence: '损失自身当前生命值的10%，对敌方前排目标释放3根【荆棘】，每个敌人最多受到2次攻击；自身血量越低，【荆棘】伤害越高，最多增加75%最终伤害',
    config: {},
  },
  {
    skillId: '3103060131',
    kind: 'h1030601-sin-pleasure',
    requires: ['每释放1根{0}，永久提升自身10%最终伤害加成，最多叠加10次'],
    evidence: '每释放1根【荆棘】，永久提升自身10%最终伤害加成，最多叠加10次',
    config: {},
  },
  {
    skillId: '3103060151',
    kind: 'h1030601-blood-carnival',
    requires: ['释放终结技时，若自身血量低于80%，额外释放1根{0}'],
    evidence: '释放终结技时，若自身血量低于80%/60%/40%额外释放【荆棘】并提升已损失生命值真伤系数与单目标上限',
    config: {},
  },
  {
    skillId: '4103060161',
    kind: 'h1030601-death-mock',
    requires: ['【死亡嘲弄】自身血量首次低于40%时，给自身附加60%最大生命值的护盾，并提升50%减伤，持续3回合'],
    evidence: '【死亡嘲弄】自身血量首次低于40%时，给自身附加60%最大生命值的护盾，并提升50%减伤，持续3回合',
    config: {},
  },
  {
    skillId: '4103060162',
    kind: 'h1030601-infinite-ult',
    requires: ['首回合结束后进入{0}状态，持续到战斗结束'],
    evidence: '首回合结束后进入【无限终结技】状态，持续到战斗结束：每回合开始无视当前能量值，立即释放1次终结技（释放时无视沉默状态）',
    config: {},
  },
  {
    skillId: '4103060163',
    kind: 'h1030601-blood-vine',
    requires: ['【渴血藤蔓】进入战斗后，自身血量每损失10%，提升6%最终伤害减免'],
    evidence: '【渴血藤蔓】进入战斗后，自身血量每损失10%，提升6%最终伤害减免',
    config: {},
  },
  {
    skillId: '313060174',
    kind: 'h1030601-mastery-4',
    requires: ['普攻/绝招后，自身下一次终结技伤害提升15%'],
    evidence: '普攻/绝招后，自身下一次终结技伤害提升15%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '313060175',
    kind: 'h1030601-mastery-5',
    requires: ['释放终结技时，额外附加10%暴击率和15%暴击伤害'],
    evidence: '释放终结技时，额外附加10%暴击率和15%暴击伤害',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h1030601-thorns': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || !unit.alive) return false;
      if (payload.actionType === 'attack' && payload.skill?.thornAttack) {
        const hit = state.actionContext.primaryResults?.find(result => result.type === 'damage');
        const target = state.allUnits.find(enemy => enemy.id === hit?.target);
        const maxHp = effectiveMaxHp(unit);
        if (target?.alive && unit.hp < maxHp) {
          const trueDamage = (maxHp - unit.hp) * thornProfile(unit, unit.hp / maxHp).lostHpCoeff;
          dealBonusDamage(unit, target, trueDamage, state, {
            actionId: payload.actionId, isTrueDamage: true, parentAimId: target.id
          });
        }
        recordThorn(unit, state);
        return null;
      }
      if (payload.actionType !== 'ultimate') return false;
      fireDreamThorns(unit, state, payload?.actionId ?? state?.currentActionId ?? 0);
      return null;
    }, {});
    return { thornsPassive: true };
  },

  'h1030601-sin-pleasure': () => ({ perThornDmgBonus: 0.10, maxStacks: 10 }),
  'h1030601-blood-carnival': () => ({ thresholds: [0.80, 0.60, 0.40] }),

  'h1030601-death-mock': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== unit.id || !unit.alive) return false;
      checkDeathMock(unit, state, payload?.actionId ?? state?.currentActionId ?? 0);
      return null;
    }, {});
    return { deathMockThreshold: 0.40, shieldRatio: 0.60, dr: 0.50 };
  },

  'h1030601-infinite-ult': ({ unit }) => {
    const p = proprietaryOf(unit);
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload) => {
      if (Number(payload?.round) !== 1 || !unit.alive) return false;
      p.h1030601InfiniteUlt = true;
      return null;
    }, { oncePerBattle: true });

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (Number(payload?.round) < 2 || !unit.alive || !p.h1030601InfiniteUlt) return false;
      // Ignores energy and silence
      fireDreamThorns(unit, state, 0);
      return null;
    }, {});

    return { infiniteUltFromRound: 2 };
  },

  'h1030601-blood-vine': ({ unit }) => {
    for (const hookName of [
      PROPRIETARY_HOOKS.ROUND_START,
      PROPRIETARY_HOOKS.ACTION_START,
      PROPRIETARY_HOOKS.DAMAGE_TAKEN,
      PROPRIETARY_HOOKS.ACTION_END,
      PROPRIETARY_HOOKS.ROUND_END,
    ]) {
      registerHook(unit, hookName, (owner, payload, state) => {
        syncBloodVineDr(unit, state);
        return null;
      }, {});
    }
    return { drPer10PctLostHp: 0.06 };
  },

  'h1030601-mastery-4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack' || !unit.alive) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: M4_NEXT_ULT_ID,
        statType: 'damage-bonus',
        actionType: 'ultimate',
        magnitude: 0.15,
        durationType: 'trigger-count',
        trigger: 'ultimate',
        remainingTriggers: 1,
        source: unit.id,
        sourceSkill: '313060174',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
      return null;
    }, {});
    return { nextUltBonus: 0.15 };
  },

  'h1030601-mastery-5': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate' || !unit.alive) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: M5_ULT_CRIT_ID,
        statModifiers: { 'crit-rate': 0.10, 'crit-damage': 0.15 },
        actionType: 'ultimate',
        durationType: 'trigger-count',
        trigger: 'ultimate',
        remainingTriggers: 1,
        source: unit.id,
        sourceSkill: '313060175',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, M5_ULT_CRIT_ID, unit.id);
      return null;
    }, {});

    return { ultCritRate: 0.10, ultCritDamage: 0.15 };
  },
};
