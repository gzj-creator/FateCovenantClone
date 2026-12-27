/**
 * Hero 3030601 — 莉莉丝 (Lilith, Quality 50 SSR Elemental Attack/Burn)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (4 【燃烧】, 165 【灰烬】).
 */

import {
  BUFF_CHANGE_REASON,
  BUFF_SIGN,
  PROMPT,
  PROPRIETARY_HOOKS,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  effectiveAttack,
  effectiveMaxHp,
  grantEnergy,
  hasSkill,
  healUnit,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  modifierStacksById,
  pickHighestAttack,
  pickRandom,
  proprietaryOf,
  provenBuffTid,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';
import { EffectExecutor } from '../effect-executor.mjs';
import { runHooks } from '../proprietary-state.mjs';

export const HERO_ID = 3030601;
export const HERO_NAME = '莉莉丝';

const ELEMENTAL_CAMP = 3;
const HELLFIRE_AURA_ID = 'h3030601-hellfire-aura';
const AWAKE2_DMG_DOWN_ID = 'h3030601-awake2-dmg-down';
const ASH_ID = 'h3030601-ash';

const ADJACENT_LOCS = Object.freeze({
  1: [2, 4],
  2: [1, 3, 5],
  3: [2, 6],
  4: [1, 5],
  5: [2, 4, 6],
  6: [3, 5],
});

function hasBurn(unit) {
  return Boolean(unit?.debuffs?.some(entry => entry.type === 'burn' || entry.statusType === 'burn'));
}

function recomputeBurnRatio(status) {
  if (!status?.roundStartDamage) return;
  if (status.baseBurnRatio === undefined) {
    status.baseBurnRatio = Number(status.roundStartDamage.attackRatio ?? 0.20);
  }
  const bonuses = status.burnBonusMap ? Object.values(status.burnBonusMap) : [];
  const totalBonus = bonuses.reduce((sum, v) => sum + Number(v || 0), 0);
  status.roundStartDamage.attackRatio = Math.round(status.baseBurnRatio * (1 + totalBonus) * 1e6) / 1e6;
}

function syncHellfireAura(owner, state) {
  const active = Boolean(owner?.alive && hasSkill(owner, '3303060151'));
  for (const unit of state?.allUnits ?? []) {
    if (unit.team === owner.team) continue;
    for (const debuff of unit.debuffs ?? []) {
      if (debuff.type === 'burn' || debuff.statusType === 'burn') {
        debuff.roundStartDamage ??= { attackRatio: 0.20 };
        debuff.burnBonusMap ??= {};
        debuff.burnBonusMap['h3030601-hellfire'] = active ? 0.40 : 0;
        recomputeBurnRatio(debuff);
      }
    }
    if (active && unit.alive && hasBurn(unit)) {
      unit.debuffs ??= [];
      upsertModifier(unit.debuffs, {
        id: HELLFIRE_AURA_ID,
        type: 'hellfire-aura',
        statModifiers: { 'damage-reduction': -0.10, 'damage-bonus': -0.10 },
        durationType: 'permanent',
        dispellable: false,
        source: owner.id,
        sourceSkill: '3303060151',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
    } else {
      removeModifierById(unit.debuffs, HELLFIRE_AURA_ID, owner.id);
    }
  }
}

function applyBurnLayer(actor, target, state, actionId, sourceSkill) {
  if (!actor || !target?.alive) return null;
  const executor = new EffectExecutor(state);
  const result = executor.executeStatus({
    statusType: 'burn',
    stacks: 1,
    maxStacks: 99,
    dispellable: true,
    roundStartDamage: { attackRatio: 0.20 },
    duration: { durationType: 'timed', rounds: 2 },
    sourceSkill: String(sourceSkill),
  }, actor, target);
  if (!result) return null;

  const events = state?.events;
  const tid = provenBuffTid('burn');
  const layers = Math.max(0, Math.floor(Number(result.stacksDelta ?? result.stacks) || 0));
  if (Array.isArray(events)) {
    events.push({ ...result, kind: 'effect', id: actionId });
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
    statusType: 'burn',
    actionId,
    sourceSkill,
    result,
  }, events);
  syncHellfireAura(actor, state);
  return result;
}

function applyAshLayers(owner, target, layers, state, actionId) {
  if (!owner?.alive || !target?.alive || !(layers > 0)) return;
  if (!hasSkill(owner, '6303060111')) return;
  target.debuffs ??= [];
  upsertModifier(target.debuffs, {
    id: ASH_ID,
    type: 'ash',
    statusType: 'ash',
    statModifiers: { 'shield-bonus': -0.03, 'status-resist': -0.05 },
    durationType: 'permanent',
    dispellable: true,
    source: owner.id,
    sourceSkill: '6303060111',
  }, { maxStacks: 5, stacksToAdd: layers, round: state?.round ?? 1 });
}

function handleBurnRemoved(owner, target, layers, reason, state, actionId) {
  if (!owner?.alive || !target || target.team === owner.team || !(layers > 0)) return;
  if (hasSkill(owner, '6303060111') && target.alive) {
    applyAshLayers(owner, target, layers, state, actionId);
  }
  if ((reason === 'dispel' || reason === 'expire') && hasSkill(owner, '3303060131')) {
    const adjLocs = new Set(ADJACENT_LOCS[Number(target.loc)] ?? []);
    const candidates = livingTeam(state, target.team).filter(ally => ally.id !== target.id && adjLocs.has(Number(ally.loc)));
    for (let i = 0; i < layers; i++) {
      if (candidates.length) {
        const picked = pickRandom(candidates, 1, state)[0];
        if (picked?.alive) {
          applyBurnLayer(owner, picked, state, actionId, 3303060131);
        }
      }
      grantEnergy(owner, 40);
      healUnit(owner, owner, effectiveAttack(owner) * 0.05, state, { actionId });
    }
  }
}

function scanBurnRemovalEvents(owner, state) {
  const prop = proprietaryOf(owner);
  const events = state?.events;
  if (!Array.isArray(events)) return;
  const startIdx = Number(prop.h3030601ScanCursor ?? 0);
  prop.h3030601ScanCursor = events.length;
  if (startIdx >= events.length) return;

  const units = new Map((state?.allUnits ?? []).map(u => [u.id, u]));
  // The removal may have been observed in an already closed tick window.
  const actionId = state.actionOpen ? state.currentActionId : 0;
  for (let i = startIdx; i < events.length; i++) {
    const ev = events[i];
    if (!ev) continue;
    if (ev.type === 'status-expire' && ev.statusType === 'burn') {
      const target = units.get(ev.target);
      const layers = Math.max(1, Math.floor(Number(ev.stacks) || 1));
      handleBurnRemoved(owner, target, layers, 'expire', state, actionId);
    } else if (ev.type === 'dispel') {
      const details = Array.isArray(ev.removedDetail) && ev.removedDetail.length
        ? ev.removedDetail
        : (ev.removed ?? []).map(statusType => ({ statusType, stacks: 1 }));
      let removedBurn = 0;
      for (const entry of details) {
        if (entry.statusType === 'burn') removedBurn += Math.max(1, Math.floor(Number(entry.stacks) || 1));
      }
      if (removedBurn > 0) {
        const target = units.get(ev.target);
        handleBurnRemoved(owner, target, removedBurn, 'dispel', state, actionId);
      }
    }
  }
}

function ensureBurnWatcher(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h3030601WatcherRegistered) return;
  prop.h3030601WatcherRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    scanBurnRemovalEvents(owner, state);
    return null;
  }, {});
  registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
    scanBurnRemovalEvents(owner, state);
    return null;
  }, {});
}

function detonateOneBurn(owner, target, state, actionId) {
  if (!target?.alive || !Array.isArray(target.debuffs)) return false;
  const idx = target.debuffs.findIndex(d => d.type === 'burn' || d.statusType === 'burn');
  if (idx < 0) return false;
  const burn = target.debuffs[idx];
  const caster = (state?.allUnits ?? []).find(u => u.id === burn.source) ?? owner;
  const perRoundRatio = Number(burn.roundStartDamage?.attackRatio ?? 0.20);
  const remainingRounds = Math.max(1, Number(burn.remainingRounds ?? burn.duration ?? 2));
  const rawDamage = effectiveAttack(caster) * perRoundRatio * remainingRounds;

  const stacks = Math.max(1, Math.floor(Number(burn.stacks) || 1));
  if (stacks > 1) {
    burn.stacks = stacks - 1;
  } else {
    target.debuffs.splice(idx, 1);
  }

  const tid = provenBuffTid('burn');
  if (tid && Array.isArray(state?.events)) {
    state.events.push({
      kind: 'buff-change',
      id: actionId,
      buffs: [{
        aimId: target.id,
        tid,
        overlay: 1,
        sign: BUFF_SIGN.REMOVE,
        casterId: owner.id,
        changeReason: BUFF_CHANGE_REASON.NONE,
        abilityId: 2303060113,
      }],
    });
  }

  dealBonusDamage(owner, target, rawDamage, state, {
    actionId,
    isTrueDamage: true,
    canCrit: false,
    prompt: PROMPT.HARM_FIRE,
  });
  handleBurnRemoved(owner, target, 1, 'detonate', state, actionId);
  return true;
}

function withFlag(skill, extraImpl) {
  return { ...skill, implementation: { ...skill.implementation, ...extraImpl } };
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2303060113',
    name: '地狱炎犬',
    type: 'Ultimate',
    description: '对敌方全体造成83%的魔法伤害，直接引爆敌方1层{0}状态，将伤害1次性扣除；并有75%概率为敌方全体施加【燃烧】状态',
    ability: { tid: 2303060113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2303060113, type_des: 3, show_name: 602500704, skill_icon: 'Icon_Skill_lilisi_n1.png', text: 601501053, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit-enemies',
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 0.83, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3303060111',
    name: '魔犬吐息',
    type: 'Passive',
    description: '终结技额外为敌方攻击最高单位施加1层{0}',
    ability: { tid: 3303060111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3303060111, type_des: 2, show_name: 602500924, skill_icon: 'Icon_Skill_lilisi_b1.png', text: 601502155, detail_text: 0 },
    effectType: 'status',
    targetType: 'highest-attack-enemies',
  }),
  makeCatalogSkill({
    id: '3303060131',
    name: '烈焰蔓延',
    type: 'Passive',
    description: '{0}状态被驱散或持续时间结束时，会随机蔓延到1个相邻（前后左右）单位上，并且回复施法者40点能量值和攻击力5%的生命值',
    ability: { tid: 3303060131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3303060131, type_des: 2, show_name: 602500926, skill_icon: 'Icon_Skill_lilisi_b3.png', text: 601502157, detail_text: 0 },
    effectType: 'status',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3303060151',
    name: '地狱烈焰',
    type: 'Passive',
    description: '所有{0}效果造成的伤害提升40%；并使处于{0}效果的敌方目标，受到最终伤害增加10%，造成的最终伤害降低10%',
    ability: { tid: 3303060151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3303060151, type_des: 2, show_name: 602500928, skill_icon: 'Icon_Skill_lilisi_b5.png', text: 601502159, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4303060161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '自身生命值低于40%时，每有1名敌人处于{0}状态，自身回复50点能量值，每场战斗生效1次',
    ability: { tid: 4303060161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4303060161, type_des: 4, show_name: 602501123, skill_icon: 'Icon_Skill_juexing.png', text: 601503093, detail_text: 0 },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4303060162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技中每个被引爆{0}的敌方单位，最终伤害加成降低25%，持续到战斗结束，最多叠加1层',
    ability: { tid: 4303060162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4303060162, type_des: 4, show_name: 602501124, skill_icon: 'Icon_Skill_juexing.png', text: 601503094, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4303060163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '自身生命值低于60%时，每有1名敌人处于{0}状态，自身回复100点能量值，每场战斗生效1次',
    ability: { tid: 4303060163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4303060163, type_des: 4, show_name: 602501125, skill_icon: 'Icon_Skill_juexing.png', text: 601503095, detail_text: 0 },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '333060171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 333060171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333060171, type_des: 9, show_name: 6503256, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400156, detail_text: 0 },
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
    id: '333060172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 333060172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333060172, type_des: 9, show_name: 6503257, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400157, detail_text: 0 },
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
    id: '333060173',
    name: '直击要害',
    type: 'Mastery',
    description: '进入战斗后，暴击率提升5%和暴击伤害加成提升10%',
    ability: { tid: 333060173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333060173, type_des: 9, show_name: 6503258, skill_icon: 'mastery_skill_gold_01.png', text: 604400158, detail_text: 0 },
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
  makeCatalogSkill({
    id: '333060174',
    name: '怒火焚身',
    type: 'Mastery',
    description: '普攻/绝招后，额外提升自身3%的攻击力，持续1回合',
    ability: { tid: 333060174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333060174, type_des: 9, show_name: 6503259, skill_icon: 'mastery_skill_gold_02.png', text: 604400159, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.03, isPercentage: true },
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
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.03, isPercentage: true },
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
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.03, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
      },
    ],
  }),
  makeCatalogSkill({
    id: '333060175',
    name: '地狱业火',
    type: 'Mastery',
    description: '释放终结技时，额外附加10%暴击率和15%暴击伤害',
    ability: { tid: 333060175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333060175, type_des: 9, show_name: 6503260, skill_icon: 'mastery_skill_gold_03.png', text: 604400160, detail_text: 0 },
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
    notes: 'Apply critical modifiers to the current ordinary ultimate only.',
  }),
  withFlag(makeCatalogSkill({
    id: '6303060111',
    name: '莉莉丝_稀有技能',
    type: 'Passive',
    description: '敌方冒险者每移除1层【燃烧】状态，莉莉丝为其添加1层{0}\n我方冒险者攻击拥有{0}的目标时，目标每有1层{0}，恢复自身1%最大生命值，每人每回合最多触发3次，元素阵营冒险者最多触发6次',
    ability: { tid: 6303060111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 6303060111, type_des: 3, show_name: 602501276, skill_icon: 'Icon_Skill_lilisi_n1.png', text: 601600031, detail_text: 0 },
    effectType: 'status',
    targetType: 'all-enemies',
    effects: [{
      target: { targetType: 'single' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 1, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }), { requiresInvestigation: true }),
  withFlag(makeCatalogSkill({
    id: '6910001033',
    name: 'Skill 6910001033',
    type: 'Passive',
    status: 'Executable',
    category: 'metadata fallback',
    description: '',
    ability: { tid: 6910001033, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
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
    skillId: '2303060113',
    kind: 'h3030601-hellhound',
    requires: ['对敌方全体造成83%的魔法伤害，直接引爆敌方1层', '并有75%概率为敌方全体施加【燃烧】状态'],
    evidence: '对敌方全体造成83%的魔法伤害，直接引爆敌方1层【燃烧】状态，将伤害1次性扣除；并有75%概率为敌方全体施加【燃烧】状态',
    config: { burnChance: 0.75 },
  },
  {
    skillId: '3303060111',
    kind: 'h3030601-hound-breath',
    requires: ['终结技额外为敌方攻击最高单位施加1层'],
    evidence: '终结技额外为敌方攻击最高单位施加1层【燃烧】',
    config: {},
  },
  {
    skillId: '3303060131',
    kind: 'h3030601-flame-spread',
    requires: ['状态被驱散或持续时间结束时，会随机蔓延到1个相邻（前后左右）单位上，并且回复施法者40点能量值和攻击力5%的生命值'],
    evidence: '【燃烧】状态被驱散或持续时间结束时，会随机蔓延到1个相邻（前后左右）单位上，并且回复施法者40点能量值和攻击力5%的生命值',
    config: { energy: 40, healAttackRatio: 0.05 },
  },
  {
    skillId: '3303060151',
    kind: 'h3030601-hellfire',
    requires: ['效果造成的伤害提升40%', '受到最终伤害增加10%，造成的最终伤害降低10%'],
    evidence: '所有【燃烧】效果造成的伤害提升40%；并使处于【燃烧】效果的敌方目标，受到最终伤害增加10%，造成的最终伤害降低10%',
    config: { burnDamageBonus: 0.40, vuln: 0.10, dmgDown: 0.10 },
  },
  {
    skillId: '4303060161',
    kind: 'h3030601-awake1',
    requires: ['自身生命值低于40%时，每有1名敌人处于', '自身回复50点能量值，每场战斗生效1次'],
    evidence: '自身生命值低于40%时，每有1名敌人处于【燃烧】状态，自身回复50点能量值，每场战斗生效1次',
    config: { hpThreshold: 0.40, energyPerBurning: 50 },
  },
  {
    skillId: '4303060162',
    kind: 'h3030601-awake2',
    requires: ['终结技中每个被引爆', '最终伤害加成降低25%，持续到战斗结束，最多叠加1层'],
    evidence: '终结技中每个被引爆【燃烧】的敌方单位，最终伤害加成降低25%，持续到战斗结束，最多叠加1层',
    config: { dmgBonusDown: -0.25 },
  },
  {
    skillId: '4303060163',
    kind: 'h3030601-awake3',
    requires: ['自身生命值低于60%时，每有1名敌人处于', '自身回复100点能量值，每场战斗生效1次'],
    evidence: '自身生命值低于60%时，每有1名敌人处于【燃烧】状态，自身回复100点能量值，每场战斗生效1次',
    config: { hpThreshold: 0.60, energyPerBurning: 100 },
  },
  {
    skillId: '6303060111',
    kind: 'h3030601-rare',
    requires: [
      '敌方冒险者每移除1层【燃烧】状态，莉莉丝为其添加1层',
      '恢复自身1%最大生命值，每人每回合最多触发3次，元素阵营冒险者最多触发6次',
    ],
    evidence: '敌方冒险者每移除1层【燃烧】状态添加1层【灰烬】；我方攻击拥有【灰烬】目标时每层恢复1%最大生命（每人每回合3次，元素阵营6次）',
    config: { healRatioPerAsh: 0.01, normalLimit: 3, elementalLimit: 6 },
  },
];

export const HANDLERS = {
  'h3030601-hellhound': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || Number(payload?.skill?.id) !== 2303060113) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const hasA2 = hasSkill(owner, '4303060162');

      // 1. Detonate 1 burn layer on each hit enemy before applying new burns.
      for (const enemy of livingEnemies(state, owner.team)) {
        if (targetIds.size && !targetIds.has(enemy.id)) continue;
        const detonated = detonateOneBurn(owner, enemy, state, actionId);
        if (detonated && hasA2 && enemy.alive) {
          enemy.debuffs ??= [];
          upsertModifier(enemy.debuffs, {
            id: AWAKE2_DMG_DOWN_ID,
            type: 'awake2-dmg-down',
            statType: 'damage-bonus',
            magnitude: -0.25,
            durationType: 'permanent',
            dispellable: true,
            source: owner.id,
            sourceSkill: '4303060162',
          }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
        }
      }

      // 2. 75% chance to apply 1 burn layer to every living enemy.
      for (const enemy of livingEnemies(state, owner.team)) {
        if ((state?.random ? state.random() : 0.5) < 0.75) {
          applyBurnLayer(owner, enemy, state, actionId, 2303060113);
        }
      }

      // 3. 魔犬吐息 (3303060111): extra burn on highest-attack living enemy.
      if (hasSkill(owner, '3303060111')) {
        const top = pickHighestAttack(livingEnemies(state, owner.team), 1)[0];
        if (top?.alive) {
          applyBurnLayer(owner, top, state, actionId, 3303060111);
        }
      }
      return null;
    }, {});
    return { hellhound: true };
  },

  'h3030601-hound-breath': () => ({ extraBurnHighestAttack: true }),

  'h3030601-flame-spread': ({ unit }) => {
    ensureBurnWatcher(unit);
    return { spreadOnBurnRemoved: true };
  },

  'h3030601-hellfire': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      syncHellfireAura(owner, state);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload, state) => {
      if (payload?.statusType !== 'burn') return false;
      syncHellfireAura(owner, state);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      syncHellfireAura(owner, state);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      syncHellfireAura(owner, state);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
      if (payload?.unit?.id !== owner.id) return false;
      syncHellfireAura(owner, state);
      return null;
    }, {});
    return { burnDamageBonus: 0.40 };
  },

  'h3030601-awake1': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== owner.id || !owner.alive) return false;
      if (owner.hp >= owner.maxHp * 0.40) return false;
      const count = livingEnemies(state, owner.team).filter(hasBurn).length;
      if (count > 0) grantEnergy(owner, count * 50);
      return null;
    }, { oncePerBattle: true });
    return { hpThreshold: 0.40, energyPerBurning: 50 };
  },

  'h3030601-awake2': () => ({ detonatedDmgDown: -0.25 }),

  'h3030601-awake3': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== owner.id || !owner.alive) return false;
      if (owner.hp >= owner.maxHp * 0.60) return false;
      const count = livingEnemies(state, owner.team).filter(hasBurn).length;
      if (count > 0) grantEnergy(owner, count * 100);
      return null;
    }, { oncePerBattle: true });
    return { hpThreshold: 0.60, energyPerBurning: 100 };
  },

  'h3030601-rare': ({ unit }) => {
    ensureBurnWatcher(unit);
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (!owner.alive) return false;
      const attacker = payload?.actor;
      const target = payload?.target;
      const harm = payload?.harm;
      if (!attacker?.alive || attacker.team !== owner.team) return false;
      if (!target || target.team === owner.team) return false;
      if (!harm || harm.dodged || harm.isStatusTick || harm.isConduction) return false;
      const ashStacks = modifierStacksById(target.debuffs, ASH_ID);
      if (ashStacks <= 0) return false;

      const round = Number(state?.round ?? 1);
      const limit = Number(attacker.camp) === ELEMENTAL_CAMP ? 6 : 3;
      const key = counterKey('h3030601-ash-heal', round, attacker.id);
      if (readCounter(owner, key) >= limit) return false;
      bumpCounter(owner, key, 1);

      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      healUnit(owner, attacker, effectiveMaxHp(attacker) * 0.01 * ashStacks, state, { actionId });
      return null;
    }, {});
    return { ashOnBurnRemoved: true };
  },
};
