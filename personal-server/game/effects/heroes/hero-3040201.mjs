/**
 * Hero 3040201 — 阿涅斯 (Agnes, Quality 60 UR)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (182 【腾焰】, 183 【焚魂】, 184 【反噬】, 194 【灼魄】).
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  reportTriggeredHits,
  destroyShield,
  dispelDebuffs,
  effectiveAttack,
  effectiveCritChance,
  effectiveCritMultiplier,
  effectiveMaxHp,
  grantEnergy,
  grantShield,
  hasModifier,
  hasSkill,
  healUnit,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  modifierStacksById,
  pickLowestHp,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 3040201;
export const HERO_NAME = '阿涅斯';

const FENHUN_ID = 'h3040201-fenhun';
const FENHUN_SHIELD_DEBUFF_ID = 'h3040201-fenhun-shield-down';
const TENGYAN_ID = 'h3040201-tengyan';
const HUOZHOU_ID = 'h3040201-huozhou';
const HUOZHOU_AURA_ID = 'h3040201-huozhou-aura';
const ZHUOPO_ID = 'h3040201-zhuopo';
const M5_IGNORE_DEF_ID = 'h3040201-m5-ignore-def';
const M5_CRIT_DMG_ID = 'h3040201-m5-crit-dmg';

function tengyanStacks(unit) {
  return modifierStacksById(unit?.buffs, TENGYAN_ID);
}

function fenhunEntry(target, ownerId) {
  return target?.debuffs?.find(entry => entry.id === FENHUN_ID && entry.source === ownerId) ?? null;
}

function zhuopoEntry(target, ownerId) {
  return target?.debuffs?.find(entry => entry.id === ZHUOPO_ID && entry.source === ownerId) ?? null;
}

function findHuozhouTarget(unit, state) {
  return livingEnemies(state, unit.team).find(enemy =>
    enemy.debuffs?.some(entry => entry.id === HUOZHOU_ID && entry.source === unit.id)
  ) ?? null;
}

function syncHuozhouAura(unit, state) {
  if (!unit?.alive || !hasSkill(unit, '4304020163')) return;
  const hasTarget = Boolean(findHuozhouTarget(unit, state));
  unit.buffs ??= [];
  if (hasTarget) {
    upsertModifier(unit.buffs, {
      id: HUOZHOU_AURA_ID,
      statModifiers: {
        'crit-rate': 0.30,
        'crit-damage': 0.50,
        'status-resist': 0.50,
      },
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '4304020163',
    }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
    proprietaryOf(unit).h3040201ControlResist = 0.30;
  } else {
    removeModifierById(unit.buffs, HUOZHOU_AURA_ID, unit.id);
    proprietaryOf(unit).h3040201ControlResist = 0;
  }
}

function applyHuozhou(unit, target, state) {
  if (!unit?.alive || !target?.alive) return null;
  for (const enemy of livingEnemies(state, unit.team)) {
    removeModifierById(enemy.debuffs, HUOZHOU_ID, unit.id);
  }
  target.debuffs ??= [];
  const entry = upsertModifier(target.debuffs, {
    id: HUOZHOU_ID,
    type: 'huozhou',
    dispellable: false,
    durationType: 'permanent',
    source: unit.id,
    sourceSkill: '4304020161',
  }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
  entry.ultHits = 0;
  syncHuozhouAura(unit, state);
  return entry;
}

function syncFenhunThresholds(unit, target, state) {
  if (!target?.alive) return;
  const entry = fenhunEntry(target, unit.id);
  const stacks = entry ? Math.max(1, Number(entry.stacks || 1)) : 0;
  if (hasSkill(unit, '4304020162') && stacks >= 3) {
    target.debuffs ??= [];
    upsertModifier(target.debuffs, {
      id: FENHUN_SHIELD_DEBUFF_ID,
      statType: 'shield-bonus',
      magnitude: -0.05 * stacks,
      durationType: 'timed',
      duration: entry.remainingRounds ?? 2,
      remainingRounds: entry.remainingRounds ?? 2,
      source: unit.id,
      sourceSkill: '4304020162',
    }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
  } else {
    removeModifierById(target.debuffs, FENHUN_SHIELD_DEBUFF_ID, unit.id);
  }
}

function addFenhun(unit, target, count, state) {
  if (!unit?.alive || !target?.alive || !(count > 0)) return 0;
  target.debuffs ??= [];
  const entry = upsertModifier(target.debuffs, {
    id: FENHUN_ID,
    type: 'burn',
    statusType: 'burn',
    dispellable: true,
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    source: unit.id,
    sourceSkill: '2304020113',
  }, { maxStacks: 10, stacksToAdd: count, round: state?.round ?? null });
  syncFenhunThresholds(unit, target, state);
  return entry.stacks;
}

function addZhuopo(unit, target, count, state) {
  if (!unit?.alive || !target?.alive || !(count > 0)) return 0;
  target.debuffs ??= [];
  const entry = upsertModifier(target.debuffs, {
    id: ZHUOPO_ID,
    type: 'burn',
    statusType: 'burn',
    dispellable: false,
    durationType: 'timed',
    duration: 4,
    remainingRounds: 4,
    source: unit.id,
    sourceSkill: '334020171',
  }, { maxStacks: 10, stacksToAdd: count, round: state?.round ?? null });
  return entry.stacks;
}

function addTengyan(unit, count, state, actionId = 0) {
  if (!unit?.alive || !(count > 0)) return 0;
  unit.buffs ??= [];
  // 【腾焰】: 获得时净化自身1个减益；且每层提升3%自身造成的持续伤害，持续至战斗结束，最多叠加10层
  for (let i = 0; i < count; i++) {
    dispelDebuffs(unit, 1, { events: state?.events, actionId });
  }
  const entry = upsertModifier(unit.buffs, {
    id: TENGYAN_ID,
    type: 'tengyan',
    dispellable: false,
    durationType: 'permanent',
    source: unit.id,
    sourceSkill: '2304020113',
  }, { maxStacks: 10, stacksToAdd: count, round: state?.round ?? null });
  return entry.stacks;
}

function dotDamageMultiplier(unit, target) {
  let mult = 1 + 0.03 * tengyanStacks(unit);
  if (hasSkill(unit, '334020173')) mult += 0.40;
  if (target && hasSkill(unit, '4304020162')) {
    const fEntry = fenhunEntry(target, unit.id);
    if (fEntry && (fEntry.stacks || 1) >= 6) {
      mult *= 1.60;
    }
  }
  return mult;
}

function applyDotCrit(unit, target, rawDamage, state) {
  if (!hasSkill(unit, '334020175')) return rawDamage;
  const critChance = effectiveCritChance(unit, target);
  if ((state?.random ? state.random() : 0.5) < critChance) {
    return rawDamage * effectiveCritMultiplier(unit, target);
  }
  return rawDamage;
}

function triggerFenhunTick(unit, target, state, actionId, layersOverride = null, turnsMultiplier = 1) {
  if (!unit || !target?.alive) return null;
  const entry = fenhunEntry(target, unit.id);
  if (!entry) return null;
  const stacks = layersOverride !== null ? Math.min(entry.stacks || 1, layersOverride) : (entry.stacks || 1);
  if (!(stacks > 0) || !(turnsMultiplier > 0)) return null;
  const base = effectiveAttack(unit) * 0.50 * stacks * turnsMultiplier * dotDamageMultiplier(unit, target);
  const raw = applyDotCrit(unit, target, base, state);
  return dealBonusDamage(unit, target, raw, state, {
    actionId,
    isTrueDamage: true,
    isStatusTick: true,
    prompt: PROMPT.HARM_REAL,
  });
}

function triggerZhuopoTick(unit, target, state, actionId) {
  if (!unit || !target?.alive) return null;
  const entry = zhuopoEntry(target, unit.id);
  if (!entry) return null;
  const stacks = entry.stacks || 1;
  const base = effectiveAttack(unit) * 0.60 * stacks * dotDamageMultiplier(unit, target);
  const raw = applyDotCrit(unit, target, base, state);
  return dealBonusDamage(unit, target, raw, state, {
    actionId,
    isTrueDamage: true,
    isStatusTick: true,
    prompt: PROMPT.HARM_REAL,
  });
}

function triggerTengyanTick(unit, state, actionId) {
  if (!unit?.alive || !hasSkill(unit, '4304020161')) return null;
  const stacks = tengyanStacks(unit);
  if (!(stacks > 0)) return null;
  const huozhouTarget = findHuozhouTarget(unit, state);
  const raw = effectiveAttack(unit) * 0.30 * stacks * dotDamageMultiplier(unit, huozhouTarget);
  if (huozhouTarget?.alive) {
    // 【火咒】: 【腾焰】造成的伤害全部转移至火咒目标
    const res = dealBonusDamage(unit, huozhouTarget, applyDotCrit(unit, huozhouTarget, raw, state), state, {
      actionId,
      isTrueDamage: true,
      isConduction: true,
      isStatusTick: true,
      prompt: PROMPT.HARM_REAL,
    });
    // 4304020163: 敌方【火咒】目标受到【腾焰】转移的伤害时，为阿涅斯恢复等同于本次伤害的血量
    if (res?.damage > 0 && hasSkill(unit, '4304020163')) {
      healUnit(unit, unit, res.damage, state, { actionId, applyHealBonuses: false });
    }
    return res;
  }
  return dealBonusDamage(unit, unit, raw, state, {
    actionId,
    isTrueDamage: true,
    isConduction: true,
    isStatusTick: true,
    prompt: PROMPT.HARM_REAL,
  });
}

function destroyAndDistributeEnemyShields(unit, ratio, state, actionId) {
  const enemies = livingEnemies(state, unit.team);
  let totalRemoved = 0;
  for (const enemy of enemies) {
    totalRemoved += destroyShield(enemy, ratio, {
      events: state?.events,
      sourceId: unit.id,
      actionId,
    });
  }
  if (totalRemoved > 0) {
    const allies = livingTeam(state, unit.team);
    const share = Math.floor(totalRemoved / Math.max(1, allies.length));
    if (share > 0) {
      for (const ally of allies) {
        grantShield(ally, share, state, { actionId, applyShieldBonus: false });
      }
    }
  }
  return totalRemoved;
}

function castHuoxing(unit, state, actionId) {
  if (!unit?.alive) return;
  const start = state.events?.length;
  const atk = effectiveAttack(unit);
  for (const enemy of livingEnemies(state, unit.team)) {
    dealBonusDamage(unit, enemy, atk * 1.0, state, {
      actionId,
      isTrueDamage: false,
      canCrit: true,
      isStatusTick: false,
    });
    if (enemy.alive) {
      dealBonusDamage(unit, enemy, atk * 1.0, state, {
        actionId,
        isTrueDamage: true,
        parentAimId: enemy.id,
        prompt: PROMPT.HARM_REAL,
      });
    }
    if (enemy.alive) {
      addFenhun(unit, enemy, 1, state);
    }
  }
  reportTriggeredHits(state, unit, start, 6304020102);
  const p = proprietaryOf(unit);
  p.h3040201HuoxingCount = (p.h3040201HuoxingCount || 0) + 1;
  if (p.h3040201HuoxingCount >= 2) {
    addTengyan(unit, 1, state, actionId);
  }
  // 4304020162: 释放【火刑】时，我方每人获得阿涅斯最大生命值15%的护盾，并摧毁敌方全体目标5%护盾以均摊给我方全体
  if (hasSkill(unit, '4304020162')) {
    const shieldAmt = effectiveMaxHp(unit) * 0.15;
    for (const ally of livingTeam(state, unit.team)) {
      grantShield(ally, shieldAmt, state, { actionId });
    }
    destroyAndDistributeEnemyShields(unit, 0.05, state, actionId);
  }
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2304020113',
    name: '圣言烙印',
    type: 'Ultimate',
    description: '对敌方全体造成83%的法术伤害，100%概率为目标添加2层{0}，并立即使敌方冒险者身上的{0}额外生效1次，自身每有2层{1}可额外添加1层；之后自身获得2层{1}',
    ability: { tid: 2304020113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2304020113, type_des: 3, show_name: 602501304, skill_icon: 'Icon_Skill_aniesi_n1.png', text: 601501116, detail_text: 0, feature: [183, 182] },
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
    id: '2304020123',
    name: '罪冠共鸣',
    type: 'Ultimate',
    description: '对敌方全体造成130%的法术伤害，并引爆敌方每人至多5层【焚魂】，立即造成剩余回合数的伤害；且敌方原本每拥有1层【焚魂】，为自身恢复3%已损失生命值，最多恢复60%；同时自身每拥有1层【腾焰】，恢复50点能量；技能释放结束后，阿涅斯将激活【反噬】，持续至当前回合结束\n\n【反噬】：受到普攻/绝招/终结技/天极技伤害时，有40%概率释放【火刑】：对敌方全体造成100%法术伤害及100%真实伤害，并附加1层【焚魂】；触发2次【火刑】后，阿涅斯获得1层【腾焰】，之后每次触发获得1层',
    ability: { tid: 2304020123, type: 2, dmg_type: 3, effect_type: 1, run_type: 5 },
    abilityDes: { tid: 2304020123, type_des: 3, show_name: 602501305, skill_icon: 'Icon_Skill_aniesi_l1.png', text: 601501118, detail_text: 0, feature: [183, 182, 184] },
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
    id: '4304020161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}每回合造成自身30%攻击的真实伤害；释放终结技时若{0}已满层，则立刻引爆1次{0}；释放天极技时，额外引爆1次自身所处的{0}\n战斗开始及每回合开始时，使敌方与自身相同站位的冒险者进入【火咒】状态\n【火咒】：阿涅斯受到任意伤害时，将受到伤害的50%转移至该目标（{0}造成的伤害全部转移），累计受到5次终结技伤害或死亡后移除；目标死亡后，转移至敌方生命百分比最低目标；持续期间内，阿涅斯其他伤害分担效果不生效',
    ability: { tid: 4304020161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4304020161, type_des: 4, show_name: 602501311, skill_icon: 'Icon_Skill_juexing.png', text: 601503198, detail_text: 0, feature: [182] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4304020162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}叠至3层及以上时，每层使目标受到的护盾加成降低5%；6层及以上时，使目标受到的持续伤害提升60%\n释放【火刑】时，我方每人获得阿涅斯最大生命值15%的护盾，并摧毁敌方全体目标5%护盾以均摊给我方全体',
    ability: { tid: 4304020162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4304020162, type_des: 4, show_name: 602501312, skill_icon: 'Icon_Skill_juexing.png', text: 601503199, detail_text: 0, feature: [183] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4304020163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '敌方存在【火咒】单位期间，提升阿涅斯30%暴击、50%暴伤、30%控制抗性及50%异常状态抗性；敌方【火咒】目标受到{0}转移的伤害时，为阿涅斯恢复等同于本次伤害的血量；首回合开始时，摧毁目标总护盾的15%并均摊给我方全体',
    ability: { tid: 4304020163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4304020163, type_des: 4, show_name: 602501313, skill_icon: 'Icon_Skill_juexing.png', text: 601503200, detail_text: 0, feature: [182] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '334020171',
    name: '冥焰妖华',
    type: 'Mastery',
    description: '阿涅斯每次释放普攻/绝招/终结技/天极技前，都会立刻为敌方全体添加1层不可驱散的{0}；\n进入战斗后，最终伤害加成提升5%',
    ability: { tid: 334020171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 334020171, type_des: 9, show_name: 6504412, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400321, detail_text: 0, feature: [194] },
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
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '334020172',
    name: '幽域迷心',
    type: 'Mastery',
    description: '每回合首次释放终结技后降低敌方随机一人1点天极值；\n阿涅斯每次释放普攻/绝招/终结技/天极技前会摧毁敌方全体目标10%护盾并均摊给我方全体；\n进入战斗后，攻击力增幅提升5%',
    ability: { tid: 334020172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 334020172, type_des: 9, show_name: 6504413, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400322, detail_text: 0 },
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
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '334020173',
    name: '伪约解构',
    type: 'Mastery',
    description: '阿涅斯造成的持续伤害提高40%，阿涅斯每次释放普攻/绝招/终结技/天极技后立刻使所有敌人拥有的{0}额外生效1次；\n进入战斗后，暴击率提升5%和暴击伤害加成提升10%',
    ability: { tid: 334020173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 334020173, type_des: 9, show_name: 6504414, skill_icon: 'mastery_skill_gold_01.png', text: 604400323, detail_text: 0, feature: [194] },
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
          effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '334020174',
    name: '骸骨咏叹',
    type: 'Mastery',
    description: '每回合普攻/绝招行动后额外获得1点天极值；\n我方全体受到的真实伤害降低40%；\n普攻/绝招后，自身下一次终结技伤害提升15%',
    ability: { tid: 334020174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 334020174, type_des: 9, show_name: 6504415, skill_icon: 'mastery_skill_gold_02.png', text: 604400324, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.15, isPercentage: true },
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
          effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.15, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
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
          effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.15, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '334020175',
    name: '魔神跪拜',
    type: 'Mastery',
    description: '阿涅斯终结技【圣言烙印】增强为【神启烬印】：每次释放额外使自身无视防御永久提高20%，最高提高60%；\n阿涅斯所有攻击包含持续伤害造成的暴击伤害提高60%；\n释放终结技时，额外附加10%暴击率和15%暴击伤害',
    ability: { tid: 334020175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 334020175, type_des: 9, show_name: 6504416, skill_icon: 'mastery_skill_gold_03.png', text: 604400325, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true },
        duration: { durationType: 'timed', rounds: 2 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.15, isPercentage: true },
        duration: { durationType: 'timed', rounds: 2 },
        chance: 1,
      },
    ],
    triggers: [
      {
        triggerType: 'on-ultimate-use',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'timed', rounds: 2 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
      {
        triggerType: 'on-ultimate-use',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.15, isPercentage: true },
          duration: { durationType: 'timed', rounds: 2 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }),
];

export const RULES = [
  {
    skillId: '2304020113',
    kind: 'h3040201-ultimate',
    requires: ['对敌方全体造成83%的法术伤害'],
    evidence: '对敌方全体造成83%的法术伤害，100%概率为目标添加2层【焚魂】，并立即使敌方冒险者身上的【焚魂】额外生效1次，自身每有2层【腾焰】可额外添加1层；之后自身获得2层【腾焰】',
    config: {},
  },
  {
    skillId: '2304020123',
    kind: 'h3040201-tianji',
    requires: ['并引爆敌方每人至多5层【焚魂】', '阿涅斯将激活【反噬】'],
    evidence: '对敌方全体造成130%的法术伤害，并引爆敌方每人至多5层【焚魂】；敌方原本每拥有1层【焚魂】恢复3%已损失生命（最多60%）；每层【腾焰】恢复50能量；激活【反噬】至回合结束',
    config: {},
  },
  {
    skillId: '4304020161',
    kind: 'h3040201-awakening-1',
    requires: ['战斗开始及每回合开始时，使敌方与自身相同站位的冒险者进入【火咒】状态'],
    evidence: '【腾焰】每回合造成自身30%攻击的真实伤害；满层释放终结技引爆1次；释放天极技额外引爆1次；战斗及每回合开始施加【火咒】转移50%伤害（腾焰100%），5次终结技或死亡移除并转移至最低生命%目标',
    config: {},
  },
  {
    skillId: '4304020162',
    kind: 'h3040201-awakening-2',
    requires: ['释放【火刑】时，我方每人获得阿涅斯最大生命值15%的护盾'],
    evidence: '【焚魂】>=3层每层降5%护盾加成，>=6层受持续伤害+60%；释放【火刑】全队+15%最大生命护盾并摧毁敌方全体5%护盾均摊',
    config: {},
  },
  {
    skillId: '4304020163',
    kind: 'h3040201-awakening-3',
    requires: ['敌方存在【火咒】单位期间，提升阿涅斯30%暴击'],
    evidence: '敌方存在【火咒】期间+30%暴击/+50%暴伤/+30%控抗/+50%异常抗；【腾焰】转移伤害回等量血；首回合摧毁目标总护盾15%均摊',
    config: {},
  },
  {
    skillId: '334020171',
    kind: 'h3040201-mastery-1',
    requires: ['都会立刻为敌方全体添加1层不可驱散的'],
    evidence: '阿涅斯每次释放普攻/绝招/终结技/天极技前，为敌方全体添加1层不可驱散【灼魄】',
    config: {},
  },
  {
    skillId: '334020172',
    kind: 'shield-destroy',
    requires: ['每次释放普攻/绝招/终结技/天极技前会摧毁敌方全体目标10%护盾并均摊给我方全体'],
    evidence: '阿涅斯每次释放普攻/绝招/终结技/天极技前会摧毁敌方全体目标10%护盾并均摊给我方全体',
    config: { mode: 'hook', on: 'any', scope: 'all-enemies', ratio: 0.1, distributeToAllies: true },
  },
  {
    skillId: '334020173',
    kind: 'h3040201-mastery-3',
    requires: ['阿涅斯造成的持续伤害提高40%'],
    evidence: '阿涅斯造成的持续伤害提高40%，每次行动后立刻使所有敌人拥有的【灼魄】额外生效1次',
    config: {},
  },
  {
    skillId: '334020174',
    kind: 'h3040201-mastery-4',
    requires: ['我方全体受到的真实伤害降低40%'],
    evidence: '我方全体受到的真实伤害降低40%',
    config: {},
  },
  {
    skillId: '334020175',
    kind: 'h3040201-mastery-5',
    requires: ['每次释放额外使自身无视防御永久提高20%，最高提高60%'],
    evidence: '每次释放终结技永久+20%无视防御（最高60%）；所有攻击含持续伤害暴击伤害+60%',
    config: {},
  },
];

export const HANDLERS = {
  'h3040201-ultimate': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || Number(payload?.skill?.id) !== 2304020113) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const extraFenhun = Math.floor(tengyanStacks(unit) / 2);
      const layersToAdd = 2 + extraFenhun;
      for (const enemy of livingEnemies(state, unit.team)) {
        addFenhun(unit, enemy, layersToAdd, state);
      }
      for (const enemy of livingEnemies(state, unit.team)) {
        triggerFenhunTick(unit, enemy, state, actionId);
      }
      // 4304020161: 释放终结技时若【腾焰】已满层，则立刻引爆1次【腾焰】
      if (hasSkill(unit, '4304020161') && tengyanStacks(unit) >= 10) {
        triggerTengyanTick(unit, state, actionId);
      }
      addTengyan(unit, 2, state, actionId);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      const actionId = state?.currentActionId ?? 0;
      for (const enemy of livingEnemies(state, unit.team)) {
        if (!fenhunEntry(enemy, unit.id)) {
          removeModifierById(enemy.debuffs, FENHUN_SHIELD_DEBUFF_ID, unit.id);
          continue;
        }
        triggerFenhunTick(unit, enemy, state, actionId);
        syncFenhunThresholds(unit, enemy, state);
      }
      return null;
    }, {});

    return { ultimate: '圣言烙印' };
  },

  'h3040201-tianji': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || Number(payload?.skill?.id) !== 2304020123) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      let totalOriginalFenhun = 0;
      const enemies = livingEnemies(state, unit.team);
      for (const enemy of enemies) {
        const entry = fenhunEntry(enemy, unit.id);
        if (entry) totalOriginalFenhun += Math.max(1, Number(entry.stacks || 1));
      }
      for (const enemy of enemies) {
        const entry = fenhunEntry(enemy, unit.id);
        if (!entry) continue;
        const stacks = Math.max(1, Number(entry.stacks || 1));
        const detonate = Math.min(5, stacks);
        const remRounds = Math.max(1, Number(entry.remainingRounds || 1));
        triggerFenhunTick(unit, enemy, state, actionId, detonate, remRounds);
        if (stacks <= detonate) {
          removeModifierById(enemy.debuffs, FENHUN_ID, unit.id);
        } else {
          entry.stacks = stacks - detonate;
        }
        syncFenhunThresholds(unit, enemy, state);
      }
      if (totalOriginalFenhun > 0 && unit.alive) {
        const missingHp = Math.max(0, effectiveMaxHp(unit) - unit.hp);
        const healRatio = Math.min(0.60, totalOriginalFenhun * 0.03);
        healUnit(unit, unit, missingHp * healRatio, state, { actionId });
      }
      const ty = tengyanStacks(unit);
      if (ty > 0 && unit.alive) {
        grantEnergy(unit, 50 * ty);
      }
      // 4304020161: 释放天极技时，额外引爆1次自身所处的【腾焰】
      if (hasSkill(unit, '4304020161') && ty > 0) {
        triggerTengyanTick(unit, state, actionId);
      }
      proprietaryOf(unit).h3040201BacklashRound = Number(state?.round ?? 1);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (!unit.alive || payload?.target?.id !== unit.id) return false;
      const p = proprietaryOf(unit);
      if (p.h3040201BacklashRound !== Number(state?.round ?? 0)) return false;
      const harm = payload?.harm;
      if (!harm || harm.dodged || harm.isStatusTick || harm.isConduction) return false;
      if (payload?.actor?.team === unit.team) return false;
      if (!['attack', 'ultimate', 'tianji'].includes(payload?.actionType)) return false;
      const rand = state?.random ? state.random() : 0.5;
      if (rand >= 0.40) return false;
      castHuoxing(unit, state, payload?.actionId ?? state?.currentActionId ?? 0);
      return null;
    }, {});

    return { tianji: '罪冠共鸣' };
  },

  'h3040201-awakening-1': ({ unit, state }) => {
    const placeHuozhou = hookState => {
      if (!unit.alive) return;
      const enemies = livingEnemies(hookState, unit.team);
      if (!enemies.length) return;
      const samePos = enemies.find(enemy => enemy.loc === unit.loc);
      const chosen = samePos ?? pickLowestHp(enemies, 1)[0];
      if (chosen) applyHuozhou(unit, chosen, hookState);
    };

    placeHuozhou(state);

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      if (!unit.alive) return false;
      placeHuozhou(hookState);
      triggerTengyanTick(unit, hookState, hookState?.currentActionId ?? 0);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      if (payload?.target?.id !== unit.id) return false;
      const harm = payload?.harm;
      if (!harm || harm.dodged || harm.isConduction || !(harm.value > 0)) return false;
      const huozhouTarget = findHuozhouTarget(unit, hookState);
      if (!huozhouTarget?.alive) return false;
      const transfer = Math.max(1, Math.floor(harm.value * 0.5));
      if (unit.alive && harm.hpDamage > 0) {
        const refund = Math.min(harm.hpDamage, transfer);
        unit.hp = Math.min(unit.maxHp, unit.hp + refund);
      }
      dealBonusDamage(payload?.actor ?? unit, huozhouTarget, transfer, hookState, {
        actionId: payload?.actionId ?? hookState?.currentActionId ?? 0,
        isTrueDamage: true,
        isConduction: true,
        isStatusTick: true,
        prompt: PROMPT.HARM_CONDUCTION,
      });
      if (payload?.actionType === 'ultimate') {
        const entry = huozhouTarget.debuffs?.find(e => e.id === HUOZHOU_ID && e.source === unit.id);
        if (entry) {
          entry.ultHits = (entry.ultHits || 0) + 1;
          if (entry.ultHits >= 5) {
            removeModifierById(huozhouTarget.debuffs, HUOZHOU_ID, unit.id);
            syncHuozhouAura(unit, hookState);
          }
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      const dead = payload?.unit;
      if (!dead || dead.team === unit.team) return false;
      const hadHuozhou = removeModifierById(dead.debuffs, HUOZHOU_ID, unit.id) > 0;
      if (!hadHuozhou) return false;
      const next = pickLowestHp(livingEnemies(hookState, unit.team), 1)[0];
      if (next) applyHuozhou(unit, next, hookState);
      else syncHuozhouAura(unit, hookState);
      return null;
    }, {});

    return { awakening: 1 };
  },

  'h3040201-awakening-2': () => ({ awakening: 2 }),

  'h3040201-awakening-3': ({ unit, state }) => {
    syncHuozhouAura(unit, state);
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      if (Number(payload?.round) !== 1 || !unit.alive) return false;
      destroyAndDistributeEnemyShields(unit, 0.15, hookState, hookState?.currentActionId ?? 0);
      syncHuozhouAura(unit, hookState);
      return null;
    }, { oncePerBattle: true });
    return { awakening: 3 };
  },

  'h3040201-mastery-1': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || !unit.alive) return false;
      if (!['attack', 'ultimate', 'tianji'].includes(payload?.actionType)) return false;
      for (const enemy of livingEnemies(state, unit.team)) {
        addZhuopo(unit, enemy, 1, state);
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      const actionId = state?.currentActionId ?? 0;
      for (const enemy of livingEnemies(state, unit.team)) {
        triggerZhuopoTick(unit, enemy, state, actionId);
      }
      return null;
    }, {});

    return { mastery: 1 };
  },

  'h3040201-mastery-3': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || !unit.alive) return false;
      if (!['attack', 'ultimate', 'tianji'].includes(payload?.actionType)) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      for (const enemy of livingEnemies(state, unit.team)) {
        triggerZhuopoTick(unit, enemy, state, actionId);
      }
      return null;
    }, {});
    return { mastery: 3 };
  },

  'h3040201-mastery-4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      const target = payload?.target;
      const harm = payload?.harm;
      if (!unit.alive || !target?.alive || target.team !== unit.team) return false;
      if (!harm || harm.prompt !== PROMPT.HARM_REAL || !(harm.hpDamage > 0)) return false;
      const refund = Math.floor(harm.hpDamage * 0.40);
      if (refund > 0) {
        target.hp = Math.min(target.maxHp, target.hp + refund);
      }
      return null;
    }, {});
    return { mastery: 4 };
  },

  'h3040201-mastery-5': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: M5_CRIT_DMG_ID,
      statType: 'crit-damage',
      magnitude: 0.60,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '334020175',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: M5_IGNORE_DEF_ID,
        statType: 'ignore-defense',
        magnitude: 0.20,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '334020175',
      }, { maxStacks: 3, stacksToAdd: 1, round: state?.round ?? null });
      return null;
    }, {});

    return { mastery: 5 };
  },
};
