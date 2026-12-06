/**
 * Hero 5040201 — 苏苏 (Susu, Quality 60 UR Support)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (200 【狐佑】, 201 【狐魅领域】, 202 【狐祈】).
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  activeDomains,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  drainTianji,
  effectiveMaxHp,
  gainTianji,
  grantEnergy,
  grantShield,
  hasModifier,
  hasSkill,
  healUnit,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  openDomain,
  pickHighestAttack,
  pickLowestHp,
  pickRandom,
  enemyPriorityBackRow,
  proprietaryOf,
  readCounter,
  reduceEnergy,
  registerHook,
  removeModifierById,
  reviveUnit,
  tianjiValue,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 5040201;
export const HERO_NAME = '苏苏';

const FOX_BLESS_ID = 'h5040201-fox-bless';
const FOX_PRAY_ID = 'h5040201-fox-pray';
const FOX_PRAY_ATK_DMG_ID = 'h5040201-fox-pray-atk-dmg';
const FOX_PRAY_ATK_DR_ID = 'h5040201-fox-pray-atk-dr';
const FOX_PRAY_ULT_DMG_ID = 'h5040201-fox-pray-ult-dmg';
const FOX_PRAY_ULT_DR_ID = 'h5040201-fox-pray-ult-dr';
const FOX_PRAY_TJ_DMG_ID = 'h5040201-fox-pray-tj-dmg';
const FOX_PRAY_TJ_DR_ID = 'h5040201-fox-pray-tj-dr';
const FOX_PRAY_COPY_BUFF_ID = 'h5040201-fox-pray-copy-boost';
const DOMAIN_NAME = '狐魅领域';
const DOMAIN_ALLY_BUFF_ID = 'h5040201-domain-ally-dmg';
const DOMAIN_ALLY_NON_ULT_DR_ID = 'h5040201-domain-ally-non-ult-dr';
const DOMAIN_ENEMY_DEBUFF_ID = 'h5040201-domain-enemy-dmg';

function hasAw1(unit) { return hasSkill(unit, '4504020161'); }
function hasAw2(unit) { return hasSkill(unit, '4504020162'); }
function hasAw3(unit) { return hasSkill(unit, '4504020163'); }
function hasM1(unit) { return hasSkill(unit, '354020171'); }
function hasM3(unit) { return hasSkill(unit, '354020173'); }
function hasM5(unit) { return hasSkill(unit, '354020175'); }

function applyFoxBless(susu, target, stacks, state) {
  if (!target?.alive || !(stacks > 0)) return;
  const aw1 = hasAw1(susu);
  const round = Number.isFinite(Number(state?.round)) ? Number(state.round) : null;
  target.buffs ??= [];
  upsertModifier(target.buffs, {
    id: FOX_BLESS_ID,
    type: 'fox-bless',
    dispellable: !aw1,
    ...(aw1 ? { statModifiers: { 'evasion': 0.05, 'crit-rate': 0.05 } } : {}),
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    source: susu.id,
    sourceSkill: '2504020113',
  }, { maxStacks: aw1 ? 6 : 1, stacksToAdd: stacks, round });
}

function applyFoxPray(susu, target, state) {
  if (!target?.alive) return;
  const round = Number.isFinite(Number(state?.round)) ? Number(state.round) : null;
  const aw3 = hasAw3(susu);
  const m1 = hasM1(susu);
  target.buffs ??= [];
  const baseStats = {
    'crit-damage': 0.50,
    ...(aw3 ? { 'anti-crit': 0.30 } : {}),
    ...(m1 ? { 'hit-rate': 0.30 } : {}),
  };
  upsertModifier(target.buffs, {
    id: FOX_PRAY_ID,
    type: 'fox-pray',
    dispellable: false,
    statModifiers: baseStats,
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    source: susu.id,
    sourceSkill: '4504020162',
  }, { maxStacks: 1, stacksToAdd: 1, round });

  upsertModifier(target.buffs, {
    id: FOX_PRAY_ATK_DMG_ID,
    statType: 'damage-bonus',
    actionType: 'attack',
    magnitude: 1.0,
    dispellable: false,
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    source: susu.id,
    sourceSkill: '4504020162',
  }, { maxStacks: 1, stacksToAdd: 1, round });
  upsertModifier(target.buffs, {
    id: FOX_PRAY_ATK_DR_ID,
    statType: 'damage-reduction',
    actionType: 'attack',
    magnitude: 1.0,
    dispellable: false,
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    source: susu.id,
    sourceSkill: '4504020162',
  }, { maxStacks: 1, stacksToAdd: 1, round });

  if (aw3) {
    upsertModifier(target.buffs, {
      id: FOX_PRAY_ULT_DMG_ID,
      statType: 'damage-bonus',
      actionType: 'ultimate',
      magnitude: 1.0,
      dispellable: false,
      durationType: 'timed',
      duration: 2,
      remainingRounds: 2,
      source: susu.id,
      sourceSkill: '4504020163',
    }, { maxStacks: 1, stacksToAdd: 1, round });
    upsertModifier(target.buffs, {
      id: FOX_PRAY_ULT_DR_ID,
      statType: 'damage-reduction',
      actionType: 'ultimate',
      magnitude: 1.0,
      dispellable: false,
      durationType: 'timed',
      duration: 2,
      remainingRounds: 2,
      source: susu.id,
      sourceSkill: '4504020163',
    }, { maxStacks: 1, stacksToAdd: 1, round });
  }
  if (m1) {
    upsertModifier(target.buffs, {
      id: FOX_PRAY_TJ_DMG_ID,
      statType: 'damage-bonus',
      actionType: 'tianji',
      magnitude: 1.0,
      dispellable: false,
      durationType: 'timed',
      duration: 2,
      remainingRounds: 2,
      source: susu.id,
      sourceSkill: '354020171',
    }, { maxStacks: 1, stacksToAdd: 1, round });
    upsertModifier(target.buffs, {
      id: FOX_PRAY_TJ_DR_ID,
      statType: 'damage-reduction',
      actionType: 'tianji',
      magnitude: 1.0,
      dispellable: false,
      durationType: 'timed',
      duration: 2,
      remainingRounds: 2,
      source: susu.id,
      sourceSkill: '354020171',
    }, { maxStacks: 1, stacksToAdd: 1, round });
  }
}

function isFoxDomainActive(susu, state) {
  return activeDomains(state, DOMAIN_NAME).some(d => d.ownerId === susu.id);
}

function activateFoxDomain(susu, state, rounds = 2, events = null) {
  if (!state) return;
  const outEvents = Array.isArray(events) ? events : (Array.isArray(state?.events) ? state.events : null);
  const existing = activeDomains(state, DOMAIN_NAME).find(d => d.ownerId === susu.id);
  if (existing) {
    existing.roundsRemaining = Math.max(existing.roundsRemaining, rounds);
  } else {
    openDomain(state, { name: DOMAIN_NAME, ownerId: susu.id, team: susu.team, rounds });
    if (outEvents) {
      outEvents.push({ kind: 'proprietary-domain', name: DOMAIN_NAME, ownerId: susu.id, team: susu.team, rounds });
    }
  }
  const aw2 = hasAw2(susu);
  const mult = aw2 ? 2 : 1;
  const round = Number.isFinite(Number(state?.round)) ? Number(state.round) : null;
  for (const ally of livingTeam(state, susu.team)) {
    ally.buffs ??= [];
    upsertModifier(ally.buffs, {
      id: DOMAIN_ALLY_BUFF_ID,
      statType: 'damage-bonus',
      magnitude: 0.20 * mult,
      durationType: 'timed',
      duration: rounds,
      remainingRounds: rounds,
      source: susu.id,
      sourceSkill: '2504020123',
    }, { maxStacks: 1, stacksToAdd: 1, round });
    if (aw2) {
      upsertModifier(ally.buffs, {
        id: DOMAIN_ALLY_NON_ULT_DR_ID,
        statType: 'damage-reduction',
        actionType: 'attack',
        magnitude: 0.50,
        durationType: 'timed',
        duration: rounds,
        remainingRounds: rounds,
        source: susu.id,
        sourceSkill: '4504020162',
      }, { maxStacks: 1, stacksToAdd: 1, round });
    }
  }
  for (const enemy of livingEnemies(state, susu.team)) {
    enemy.debuffs ??= [];
    upsertModifier(enemy.debuffs, {
      id: DOMAIN_ENEMY_DEBUFF_ID,
      statType: 'damage-bonus',
      magnitude: -0.20 * mult,
      durationType: 'timed',
      duration: rounds,
      remainingRounds: rounds,
      source: susu.id,
      sourceSkill: '2504020123',
    }, { maxStacks: 1, stacksToAdd: 1, round });
  }
}

function ensureFoxBlessHooks(unit) {
  const p = proprietaryOf(unit);
  if (p.h5040201FoxBlessHooked) return;
  p.h5040201FoxBlessHooked = true;

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state, events) => {
    const actor = payload?.actor;
    if (!actor?.alive || actor.team !== unit.team) return false;
    if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
    if (!hasModifier(actor.buffs, FOX_BLESS_ID)) return false;
    const aw1 = hasAw1(unit);
    const ratio = aw1 ? 0.30 : 0.15;
    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    const outEvents = Array.isArray(events) ? events : (Array.isArray(state?.events) ? state.events : null);
    const oldHp = actor.hp;
    const rawHeal = Math.max(1, Math.floor(effectiveMaxHp(actor) * ratio));
    const missing = Math.max(0, actor.maxHp - oldHp);
    const actualHeal = Math.min(missing, rawHeal);
    const overflow = rawHeal - actualHeal;
    if (actualHeal > 0) {
      actor.hp = oldHp + actualHeal;
      if (outEvents) {
        outEvents.push({
          kind: 'effect',
          id: actionId,
          type: 'heal',
          actor: unit.id,
          target: actor.id,
          value: rawHeal,
          actualHeal,
          oldHp,
          newHp: actor.hp,
          reason: 'domain-guard-heal',
        });
      }
    }
    if (aw1 && overflow > 0) {
      grantShield(actor, overflow, state, { actionId, applyShieldBonus: false });
    }
    return null;
  }, {});
}

function ensureFoxDomainHooks(unit) {
  const p = proprietaryOf(unit);
  if (p.h5040201DomainHooked) return;
  p.h5040201DomainHooked = true;

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state, events) => {
    if (!isFoxDomainActive(unit, state)) return false;
    if (payload?.extra) return false;
    if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
    const actor = payload?.actor;
    if (!actor?.alive) return false;
    const delta = hasAw2(unit) ? 200 : 100;
    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    const outEvents = Array.isArray(events) ? events : (Array.isArray(state?.events) ? state.events : null);
    for (const ally of livingTeam(state, unit.team)) {
      const oldEnergy = Number(ally.energy || 0);
      const gained = grantEnergy(ally, delta);
      if (gained > 0 && outEvents) {
        outEvents.push({
          kind: 'effect',
          id: actionId,
          type: 'energy',
          actor: unit.id,
          target: ally.id,
          energyType: 'gain',
          magnitude: delta,
          oldEnergy,
          newEnergy: ally.energy,
          reason: 'domain-action-energy',
        });
      }
    }
    for (const enemy of livingEnemies(state, unit.team)) {
      const oldEnergy = Number(enemy.energy || 0);
      const lost = reduceEnergy(enemy, delta);
      if (lost > 0 && outEvents) {
        outEvents.push({
          kind: 'effect',
          id: actionId,
          type: 'energy',
          actor: unit.id,
          target: enemy.id,
          energyType: 'loss',
          magnitude: delta,
          oldEnergy,
          newEnergy: enemy.energy,
          reason: 'domain-action-energy',
        });
      }
    }
    if (actor.team !== unit.team && hasM3(unit)) {
      const roll = typeof state?.random === 'function' ? state.random() : 0.5;
      if (roll < 0.60) {
        drainTianji(actor, 1, { events: outEvents, reason: 'h5040201-domain-tianji-loss', sourceId: unit.id });
      }
    }
    return null;
  }, {});
}

function ensureFoxPrayHooks(unit) {
  const p = proprietaryOf(unit);
  if (p.h5040201FoxPrayHooked) return;
  p.h5040201FoxPrayHooked = true;

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    const actor = payload?.actor;
    if (!actor?.alive || actor.team !== unit.team) return false;
    // Remove temporary copy boost after any copied action finishes
    if (payload?.extra) {
      removeModifierById(actor.buffs, FOX_PRAY_COPY_BUFF_ID, unit.id);
      return false;
    }
    if (!hasModifier(actor.buffs, FOX_PRAY_ID)) return false;
    const actionType = payload?.actionType;
    const round = Number(state?.round ?? 1);
    const canCopy =
      actionType === 'attack'
      || (actionType === 'ultimate' && hasAw3(unit))
      || (actionType === 'tianji' && hasM1(unit));
    if (!canCopy) return false;
    const key = counterKey('h5040201-pray-copy', round, `${actor.id}:${actionType}`);
    if (readCounter(unit, key) > 0) return false;
    bumpCounter(unit, key, 1);

    const m5 = hasM5(unit);
    return {
      kind: 'extra-action',
      actorId: actor.id,
      action: actionType,
      reason: 'h5040201-fox-pray-copy',
      before: m5
        ? (copyActor, copyState) => {
          copyActor.buffs ??= [];
          upsertModifier(copyActor.buffs, {
            id: FOX_PRAY_COPY_BUFF_ID,
            statModifiers: { 'ignore-defense': 1.0, 'damage-bonus': 1.0 },
            durationType: 'timed',
            duration: 1,
            remainingRounds: 1,
            source: unit.id,
            sourceSkill: '354020175',
          }, { maxStacks: 1, stacksToAdd: 1, round: copyState?.round ?? null });
        }
        : null,
    };
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2504020113',
    name: '魅裳凌虚',
    type: 'Ultimate',
    description: '对敌方后排造成攻击力148%的法术伤害，为我方全体治疗15%目标生命上限的血量，并使我方全体获得1层【狐佑】',
    ability: { tid: 2504020113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2504020113, type_des: 3, show_name: 602501360, skill_icon: 'icon_yingxiong_meishanglingxu.png', text: 601501126, detail_text: 0 },
    effectType: 'damage',
    targetType: 'priority-back-row',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit-enemies',
      target: { targetType: 'priority-back-row' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 1.48, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '2504020123',
    name: '曼舞鞭终',
    type: 'Ultimate',
    description: '消耗3点天极值，对敌方全体造成130%攻击力的法术伤害，并使我方全体获得1层【狐佑】，同时展开【狐魅领域】\n【狐佑】：每次普攻/绝招行动后，获得15%自身生命上限的治疗，持续2回合\n【狐魅领域】：我方全体最终伤害提高20%，每次普攻行动/绝招后额外恢复100能量值；敌方全体最终伤害降低20%，每次普攻/绝招行动后扣除100能量值',
    ability: { tid: 2504020123, type: 2, dmg_type: 3, effect_type: 1, run_type: 5 },
    abilityDes: { tid: 2504020123, type_des: 3, show_name: 602501361, skill_icon: 'icon_yingxiong_manwubianzhong.png', text: 601501127, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 0,
    effects: [{
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 1.3, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '4504020161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【狐佑】效果额外增加：不可驱散，可叠加6层，每层【狐佑】提高5%的最终闪避和5%的最终暴击\n每回合开始时，使我方全体获得2层【狐佑】\n终结技和【狐佑】造成的治疗翻倍，且溢出治疗100%转化为护盾\n第一回合结束时，治疗自身已损失的全部血量',
    ability: { tid: 4504020161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504020161, type_des: 4, show_name: 602501367, skill_icon: 'Icon_Skill_juexing.png', text: 601503213, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504020162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每回合开始时，使我方攻击力排名前3的的冒险者获得不可驱散的【狐祈】，持续2回合\n【狐魅领域】效果强化：原有效果全部翻倍，且【狐魅领域】下我方受到敌方冒险者伤害时，如果该伤害不属于终结技/天极技伤害，使伤害结果缩小50%\n第一回合结束时，治疗我方全体已损失的全部血量',
    ability: { tid: 4504020162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504020162, type_des: 4, show_name: 602501368, skill_icon: 'Icon_Skill_juexing.png', text: 601503214, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504020163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【狐祈】效果额外增加：最终抗暴提高30%，终结技增伤和终结技减伤提高100%；【狐祈】拥有者每回合首次释放终结技后，立刻复制释放本次终结技\n自身首次死亡后，满血满能量满天极值复活自身\n自身每回合普攻/绝招行动后，恢复攻击最高友方1000能量值，并为我方全体治疗30%目标生命上限的血量，溢出治疗100%转化为护盾',
    ability: { tid: 4504020163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504020163, type_des: 4, show_name: 602501369, skill_icon: 'Icon_Skill_juexing.png', text: 601503215, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354020171',
    name: '纱袖缠心',
    type: 'Mastery',
    description: '【狐祈】效果额外增加：最终命中提高30%，天极技增伤和天极技减伤提高100%；【狐祈】拥有者每回合首次释放天极技后，立刻复制释放本次天极技\n苏苏免疫自身受到的前2次控制效果\n苏苏释放终结技后，对敌方后排造成30%目标生命上限的真实伤害，不超过50%自身生命上限',
    ability: { tid: 354020171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354020171, type_des: 9, show_name: 6505224, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400500, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354020172',
    name: '灵狐曳影',
    type: 'Mastery',
    description: '每回合首次释放终结技后降低敌方随机一人1点天极值\n每回合开始时，苏苏获得60%生命上限的护盾',
    ability: { tid: 354020172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354020172, type_des: 9, show_name: 6505225, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400501, detail_text: 0 },
    effectType: 'shield',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'shield', shieldType: 'percent-max-hp', multiplier: 0.6 },
      duration: { durationType: 'timed', rounds: 2 },
      chance: 1,
    }],
    triggers: [{
      triggerType: 'on-round-start',
      condition: null,
      conditionKey: null,
      cooldown: 0,
      maxTriggers: 0,
      oncePerBattle: false,
      oncePerRound: false,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'shield', shieldType: 'percent-max-hp', multiplier: 0.6 },
        duration: { durationType: 'timed', rounds: 2 },
        chance: 1,
      },
      priority: 0,
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '354020173',
    name: '狐魅穹落',
    type: 'Mastery',
    description: '战斗开始时立刻展开【狐魅领域】\n【狐魅领域】效果增加：敌方冒险者普攻/绝招行动后60%概率失去一点天极值\n苏苏释放天极技后，对敌方全体造成30%目标生命上限的真实伤害，不超过50%自身生命上限',
    ability: { tid: 354020173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354020173, type_des: 9, show_name: 6505226, skill_icon: 'mastery_skill_blue_01.png', text: 604400502, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354020174',
    name: '浅雾缠枝',
    type: 'Mastery',
    description: '每回合自身普攻/绝招行动后额外获得1点天极值\n每回合结束时，治疗生命最低友方已损失的全部血量',
    ability: { tid: 354020174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354020174, type_des: 9, show_name: 6505227, skill_icon: 'mastery_skill_blue_02.png', text: 604400503, detail_text: 0 },
    effectType: 'heal',
    targetType: 'lowest-hp-ally',
  }),
  makeCatalogSkill({
    id: '354020175',
    name: '魅霭封喉',
    type: 'Mastery',
    description: '【狐祈】效果额外增加：复制释放的普攻/绝招/终结技/天极技无视敌人100%的防御，且最终伤害额外提高100%\n自身首次普攻/绝招行动后，恢复我方全体1000能量值',
    ability: { tid: 354020175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354020175, type_des: 9, show_name: 6505228, skill_icon: 'mastery_skill_blue_03.png', text: 604400504, detail_text: 0 },
    effectType: 'energy',
    targetType: 'all-allies',
  }),
];

export const RULES = [
  {
    skillId: '2504020113',
    kind: 'h5040201-ultimate',
    requires: ['对敌方后排造成攻击力148%的法术伤害', '为我方全体治疗15%目标生命上限的血量'],
    evidence: '对敌方后排造成攻击力148%的法术伤害，为我方全体治疗15%目标生命上限的血量，并使我方全体获得1层【狐佑】',
    config: {},
  },
  {
    skillId: '2504020123',
    kind: 'h5040201-tianji-domain',
    requires: ['消耗3点天极值', '同时展开【狐魅领域】'],
    evidence: '消耗3点天极值，对敌方全体造成130%攻击力的法术伤害，并使我方全体获得1层【狐佑】，同时展开【狐魅领域】',
    config: {},
  },
  {
    skillId: '4504020161',
    kind: 'h5040201-awakening-1',
    requires: ['不可驱散，可叠加6层', '第一回合结束时，治疗自身已损失的全部血量'],
    evidence: '【狐佑】不可驱散，可叠加6层，每层+5%最终闪避和5%最终暴击；每回合开始全队+2层【狐佑】；终结技和【狐佑】治疗翻倍且溢出100%转护盾；第一回合结束治疗自身已损失全部血量',
    config: {},
  },
  {
    skillId: '4504020162',
    kind: 'h5040201-awakening-2',
    requires: ['我方攻击力排名前3', '第一回合结束时，治疗我方全体已损失的全部血量'],
    evidence: '每回合开始使我方攻击前3获得不可驱散的【狐祈】2回合；【狐魅领域】效果翻倍且非终结/天极伤害缩小50%；第一回合结束治疗我方全体已损失全部血量',
    config: {},
  },
  {
    skillId: '4504020163',
    kind: 'h5040201-awakening-3',
    requires: ['自身首次死亡后，满血满能量满天极值复活自身'],
    evidence: '【狐祈】+30%抗暴、终结技增减伤+100%、首终结技复制；自身首次死亡后满血满能量满天极值复活；普攻/绝招后回攻击最高友方1000能量并全队治疗30%生命上限溢出转护盾',
    config: {},
  },
  {
    skillId: '354020171',
    kind: 'h5040201-mastery-1',
    requires: ['苏苏免疫自身受到的前2次控制效果', '对敌方后排造成30%目标生命上限的真实伤害'],
    evidence: '【狐祈】+30%命中、天极技增减伤+100%、首天极技复制；苏苏免疫前2次控制；释放终结技后对敌方后排造成30%目标生命上限真实伤害（不超过50%自身生命上限）',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354020172',
    kind: 'tianji-drain',
    requires: ['每回合首次释放终结技后降低敌方随机一人1点天极值'],
    evidence: '每回合首次释放终结技后降低敌方随机一人1点天极值',
    config: { amount: 1 },
  },
  {
    skillId: '354020172',
    kind: 'h5040201-mastery-2',
    requires: ['每回合开始时，苏苏获得60%生命上限的护盾'],
    evidence: '每回合开始时，苏苏获得60%生命上限的护盾',
    config: {},
  },
  {
    skillId: '354020173',
    kind: 'h5040201-mastery-3',
    requires: ['战斗开始时立刻展开', '对敌方全体造成30%目标生命上限的真实伤害'],
    evidence: '战斗开始时立刻展开【狐魅领域】；敌方普攻/绝招后60%概率失1天极值；苏苏释放天极技后对敌方全体造成30%目标生命上限真实伤害（不超过50%自身生命上限）',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354020174',
    kind: 'tianji-gain',
    requires: ['每回合自身普攻/绝招行动后额外获得1点天极值'],
    evidence: '每回合自身普攻/绝招行动后额外获得1点天极值',
    config: { amount: 1 },
  },
  {
    skillId: '354020174',
    kind: 'h5040201-mastery-4',
    requires: ['每回合结束时，治疗生命最低友方已损失的全部血量'],
    evidence: '每回合结束时，治疗生命最低友方已损失的全部血量',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354020175',
    kind: 'h5040201-mastery-5',
    requires: ['复制释放的普攻/绝招/终结技/天极技无视敌人100%的防御', '自身首次普攻/绝招行动后，恢复我方全体1000能量值'],
    evidence: '【狐祈】复制释放无视100%防御且最终伤害+100%；自身首次普攻/绝招行动后恢复我方全体1000能量值',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h5040201-ultimate': ({ unit }) => {
    ensureFoxBlessHooks(unit);
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id) return false;
      if (Number(payload?.skill?.id) !== 2504020113) return false;
      const aw1 = hasAw1(unit);
      const ratio = aw1 ? 0.30 : 0.15;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      for (const ally of livingTeam(state, unit.team)) {
        healUnit(unit, ally, effectiveMaxHp(ally) * ratio, state, { actionId, overflowToShield: aw1 });
        applyFoxBless(unit, ally, 1, state);
      }
      return null;
    }, {});
    return { ultimate: true };
  },

  'h5040201-tianji-domain': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state, events) => {
      if (payload?.actor?.id !== unit.id) return false;
      if (Number(payload?.skill?.id) !== 2504020123) return false;
      for (const ally of livingTeam(state, unit.team)) {
        applyFoxBless(unit, ally, 1, state);
      }
      activateFoxDomain(unit, state, 2, events);
      return null;
    }, {});
    ensureFoxBlessHooks(unit);
    ensureFoxDomainHooks(unit);
    return { domain: '狐魅领域' };
  },

  'h5040201-awakening-1': ({ unit }) => {
    ensureFoxBlessHooks(unit);
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (!unit.alive) return false;
      for (const ally of livingTeam(state, unit.team)) {
        applyFoxBless(unit, ally, 2, state);
      }
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      if (Number(payload?.round) !== 1 || !unit.alive) return false;
      const missing = Math.max(0, effectiveMaxHp(unit) - unit.hp);
      if (missing > 0) healUnit(unit, unit, missing, state, { applyHealBonuses: false });
      return null;
    }, { oncePerBattle: true });
    return { awakening: 1 };
  },

  'h5040201-awakening-2': ({ unit }) => {
    ensureFoxPrayHooks(unit);
    ensureFoxDomainHooks(unit);
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (!unit.alive) return false;
      const top3 = pickHighestAttack(livingTeam(state, unit.team), 3);
      for (const ally of top3) applyFoxPray(unit, ally, state);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      if (Number(payload?.round) !== 1 || !unit.alive) return false;
      for (const ally of livingTeam(state, unit.team)) {
        const missing = Math.max(0, effectiveMaxHp(ally) - ally.hp);
        if (missing > 0) healUnit(unit, ally, missing, state, { applyHealBonuses: false });
      }
      return null;
    }, { oncePerBattle: true });
    return { awakening: 2 };
  },

  'h5040201-awakening-3': ({ unit }) => {
    ensureFoxPrayHooks(unit);
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
      if (payload?.unit?.id !== unit.id) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const revived = reviveUnit(unit, unit, 1.0, state, { actionId, dispelAll: false });
      if (!revived) return false;
      unit.energy = 1000;
      const targetTianji = unit.proprietary?.tianji?.max ?? 3;
      const delta = Math.max(0, targetTianji - tianjiValue(unit));
      if (delta > 0) gainTianji(unit, delta, { events: state?.events, reason: 'h5040201-revive' });
      return null;
    }, { oncePerBattle: true });

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.extra) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const allies = livingTeam(state, unit.team);
      const topAlly = pickHighestAttack(allies, 1)[0];
      if (topAlly) grantEnergy(topAlly, 1000);
      for (const ally of allies) {
        healUnit(unit, ally, effectiveMaxHp(ally) * 0.30, state, { actionId, overflowToShield: true });
      }
      return null;
    }, { oncePerRound: true });
    return { awakening: 3 };
  },

  'h5040201-mastery-1': ({ unit }) => {
    ensureFoxPrayHooks(unit);
    const p = proprietaryOf(unit);
    p.controlImmunityCharges = (p.controlImmunityCharges || 0) + 2;

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id) return false;
      if (payload?.actionType !== 'ultimate') return false;
      const cap = Math.floor(effectiveMaxHp(unit) * 0.50);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      for (const target of enemyPriorityBackRow(state, unit.team)) {
        const dmg = Math.min(cap, Math.floor(effectiveMaxHp(target) * 0.30));
        dealBonusDamage(unit, target, dmg, state, { actionId, isTrueDamage: true, prompt: PROMPT.HARM_REAL });
      }
      return null;
    }, {});
    return { mastery: 1 };
  },

  'h5040201-mastery-2': () => ({ mastery: 2 }),

  'h5040201-mastery-3': ({ unit, state }) => {
    ensureFoxDomainHooks(unit);
    if (state) activateFoxDomain(unit, state, 2);
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      if (Number(payload?.round) === 1 && unit.alive && !isFoxDomainActive(unit, hookState)) {
        activateFoxDomain(unit, hookState, 2);
      }
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id !== unit.id) return false;
      if (payload?.actionType !== 'tianji') return false;
      const cap = Math.floor(effectiveMaxHp(unit) * 0.50);
      const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;
      for (const target of livingEnemies(hookState, unit.team)) {
        const dmg = Math.min(cap, Math.floor(effectiveMaxHp(target) * 0.30));
        dealBonusDamage(unit, target, dmg, hookState, { actionId, isTrueDamage: true, prompt: PROMPT.HARM_REAL });
      }
      return null;
    }, {});
    return { mastery: 3 };
  },

  'h5040201-mastery-4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      if (!unit.alive) return false;
      const lowest = pickLowestHp(livingTeam(state, unit.team), 1)[0];
      if (!lowest) return false;
      const missing = Math.max(0, effectiveMaxHp(lowest) - lowest.hp);
      if (missing > 0) healUnit(unit, lowest, missing, state, { applyHealBonuses: false });
      return null;
    }, {});
    return { mastery: 4 };
  },

  'h5040201-mastery-5': ({ unit }) => {
    ensureFoxPrayHooks(unit);
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.extra) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      for (const ally of livingTeam(state, unit.team)) {
        grantEnergy(ally, 1000);
      }
      return null;
    }, { oncePerBattle: true });
    return { mastery: 5 };
  },
};
