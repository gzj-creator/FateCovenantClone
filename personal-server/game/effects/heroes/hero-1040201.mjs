/**
 * Hero 1040201 — 爱蜜莉 (Emily, Quality 60 UR Tank)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (172 【花欲盛放】, 173 【凋零】, 174 【粉玫瑰】, 175 【白玫瑰】, 176 【红玫瑰】).
 * Note: Legacy metadata-fallback entry 6910001063 is intentionally untouched/omitted.
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  dispelBuffs,
  effectiveDefense,
  effectiveMaxHp,
  grantEnergy,
  grantShield,
  hasModifier,
  hasSkill,
  healUnit,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 1040201;
export const HERO_NAME = '爱蜜莉';

const PINK_ROSE_ID = 'h1040201-pink-rose';
const WHITE_ROSE_ID = 'h1040201-white-rose';
const RED_ROSE_ID = 'h1040201-red-rose';
const PINK_SCENT_ID = 'h1040201-pink-scent';
const WHITE_SCENT_ID = 'h1040201-white-scent';
const RED_SCENT_ID = 'h1040201-red-scent';
const WITHER_ID = 'h1040201-wither';
const BLOOM_ULT_ID = 'h1040201-bloom-ult-dr';
const BLOOM_TJ_ID = 'h1040201-bloom-tj-dr';
const BLOOM_CRIT_ID = 'h1040201-bloom-crit';
const NEXT_HIT_DR_ID = 'h1040201-m4-next-hit-dr';

function hasAwakening1(unit) {
  return hasSkill(unit, '4104020161');
}

function hasAwakening2(unit) {
  return hasSkill(unit, '4104020162');
}

function hasAwakening3(unit) {
  return hasSkill(unit, '4104020163');
}

function hasMastery3(unit) {
  return hasSkill(unit, '314020173');
}

function roseTypeCount(target) {
  if (!target?.debuffs?.length) return 0;
  let count = 0;
  if (hasModifier(target.debuffs, PINK_ROSE_ID)) count += 1;
  if (hasModifier(target.debuffs, WHITE_ROSE_ID)) count += 1;
  if (hasModifier(target.debuffs, RED_ROSE_ID)) count += 1;
  return count;
}

function applyRose(actor, target, id, state) {
  if (!target?.alive) return;
  target.debuffs ??= [];
  upsertModifier(target.debuffs, {
    id,
    type: id,
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    source: actor.id,
    sourceSkill: '2104020113',
  }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
}

function applyScent(actor, target, id, state) {
  if (!target?.alive) return;
  target.debuffs ??= [];
  upsertModifier(target.debuffs, {
    id,
    type: id,
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    source: actor.id,
    sourceSkill: '2104020123',
  }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
}

function triggerMastery3DispelDamage(emily, enemy, removedCount, state, actionId) {
  if (!emily?.alive || !enemy?.alive || !(removedCount > 0) || !hasMastery3(emily)) return;
  const round = Number(state?.round ?? 1);
  const key = counterKey('h1040201-m3-dispel-dmg', round, enemy.id);
  for (let i = 0; i < removedCount; i++) {
    if (!enemy.alive || readCounter(emily, key) >= 5) break;
    bumpCounter(emily, key, 1);
    dealBonusDamage(emily, enemy, effectiveDefense(emily) * 0.60, state, {
      actionId,
      isTrueDamage: true,
      prompt: PROMPT.HARM_REAL,
    });
  }
}

function applyWither(emily, target, state, actionId) {
  if (!target?.alive) return;
  const upgraded = hasAwakening2(emily);
  const roses = Math.max(1, roseTypeCount(target));
  const dmg = upgraded
    ? effectiveMaxHp(emily) * 0.08 * roses
    : effectiveMaxHp(emily) * 0.10;
  dealBonusDamage(emily, target, dmg, state, {
    actionId,
    isTrueDamage: true,
    prompt: PROMPT.HARM_REAL,
  });
  if (!target.alive) return;
  target.debuffs ??= [];
  const rounds = upgraded ? 3 : 2;
  const statModifiers = upgraded
    ? {
        'energy-bonus': -0.30,
        'status-resist': -0.30,
        'crit-rate': -0.25,
        'crit-resist': -0.25,
      }
    : {
        'energy-bonus': -0.20,
        'status-resist': -0.20,
      };
  upsertModifier(target.debuffs, {
    id: WITHER_ID,
    type: WITHER_ID,
    statModifiers,
    durationType: 'timed',
    duration: rounds,
    remainingRounds: rounds,
    source: emily.id,
    sourceSkill: '2104020113',
  }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
}

function ensureRoseMechanicsRegistered(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h1040201RoseHooksRegistered) return;
  prop.h1040201RoseHooksRegistered = true;

  // 粉玫瑰: 造成伤害时受到25%反弹伤害 (觉醒3: 40%)
  registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, state) => {
    const attacker = payload?.actor;
    const harm = payload?.harm;
    if (!attacker?.alive || attacker.team === unit.team || !harm) return false;
    if (harm.dodged || harm.isStatusTick || harm.isConduction) return false;
    if (!hasModifier(attacker.debuffs, PINK_ROSE_ID)) return false;
    const base = Number(harm.value || 0);
    if (!(base > 0)) return false;
    const ratio = hasAwakening3(unit) ? 0.40 : 0.25;
    dealBonusDamage(unit, attacker, Math.floor(base * ratio), state, {
      actionId: payload?.actionId ?? state?.currentActionId ?? 0,
      isTrueDamage: true,
      prompt: PROMPT.HARM_REAL,
    });
    return null;
  }, {});

  // 红玫瑰: 每次释放普攻/绝招/终结技/天极技后受到爱蜜莉50%防御真实伤害 (觉醒3: 100%)
  // 白·余香: 受到红玫瑰伤害提升100% (觉醒3: 150%)
  // 粉·余香: 受到红玫瑰伤害的20%转化为对爱蜜莉的治疗 (觉醒3: 40%)
  // 红·余香 (觉醒3): 每次普攻/绝招/终结技/天极技后额外降低1%攻击和防御（最多10%）
  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    const actor = payload?.actor;
    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    const round = Number(state?.round ?? 1);

    // 白玫瑰: 检查本行动中产生的治疗事件，受治疗时移除1层增益（每回合最多3次，觉醒3翻倍为6次）
    const events = state?.events;
    if (Array.isArray(events)) {
      const dispelLimit = hasAwakening3(unit) ? 6 : 3;
      for (const ev of events) {
        if (ev?.h1040201WhiteRoseChecked) continue;
        if (ev?.kind !== 'heal' && !(ev?.kind === 'effect' && ev?.type === 'heal')) continue;
        ev.h1040201WhiteRoseChecked = true;
        const aimId = ev.aimId ?? ev.target;
        const healedTarget = livingEnemies(state, unit.team).find(e => e.id === aimId);
        if (!healedTarget || !hasModifier(healedTarget.debuffs, WHITE_ROSE_ID)) continue;
        const key = counterKey('h1040201-white-rose-dispel', round, healedTarget.id);
        if (readCounter(unit, key) >= dispelLimit) continue;
        const removed = dispelBuffs(healedTarget, 1, { events, actionId });
        if (removed > 0) {
          bumpCounter(unit, key, 1);
          triggerMastery3DispelDamage(unit, healedTarget, removed, state, actionId);
        }
      }
    }

    if (!actor?.alive || actor.team === unit.team) return false;
    if (!['attack', 'ultimate', 'tianji'].includes(payload?.actionType)) return false;

    if (hasModifier(actor.debuffs, RED_ROSE_ID)) {
      const baseDefMult = hasAwakening3(unit) ? 1.0 : 0.5;
      const whiteScentBonus = hasModifier(actor.debuffs, WHITE_SCENT_ID)
        ? (hasAwakening3(unit) ? 1.5 : 1.0)
        : 0;
      const raw = effectiveDefense(unit) * baseDefMult * (1 + whiteScentBonus);
      const res = dealBonusDamage(unit, actor, raw, state, {
        actionId,
        isTrueDamage: true,
        prompt: PROMPT.HARM_REAL,
      });
      if (res && res.damage > 0 && unit.alive && hasModifier(actor.debuffs, PINK_SCENT_ID)) {
        const healRatio = hasAwakening3(unit) ? 0.40 : 0.20;
        healUnit(unit, unit, res.damage * healRatio, state, { actionId });
      }
    }

    if (hasAwakening3(unit) && actor.alive && hasModifier(actor.debuffs, RED_SCENT_ID)) {
      actor.debuffs ??= [];
      upsertModifier(actor.debuffs, {
        id: 'h1040201-a3-red-scent-atkdef',
        statModifiers: { 'attack-percent': -0.01, 'defense-percent': -0.01 },
        durationType: 'timed',
        duration: 2,
        remainingRounds: 2,
        source: unit.id,
        sourceSkill: '4104020163',
      }, { maxStacks: 10, stacksToAdd: 1, round });
    }
    return null;
  }, {});

  // 红·余香: 每次受到普攻/绝招/终结技/天极技伤害后降低5%最终伤害加成和5%最终伤害减免，最多降低25%，持续2回合
  registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
    const target = payload?.target;
    if (!target?.alive || target.team === unit.team) return false;
    if (!['attack', 'ultimate', 'tianji'].includes(payload?.actionType)) return false;
    if (payload?.harm?.dodged || payload?.harm?.isStatusTick) return false;
    if (!hasModifier(target.debuffs, RED_SCENT_ID)) return false;
    target.debuffs ??= [];
    upsertModifier(target.debuffs, {
      id: 'h1040201-red-scent-dmg',
      statModifiers: { 'damage-bonus': -0.05, 'damage-reduction': -0.05 },
      durationType: 'timed',
      duration: 2,
      remainingRounds: 2,
      source: unit.id,
      sourceSkill: '2104020123',
    }, { maxStacks: 5, stacksToAdd: 1, round: Number(state?.round ?? 1) });
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2104020113',
    name: '无爱凋零',
    type: 'Ultimate',
    description: '对敌方全体造成83%法术伤害并随机附加{1}、{2}和{3}中的1种效果，并对处于3种【玫瑰】效果的目标施加{0}\n\n\n',
    ability: { tid: 2104020113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2104020113, type_des: 3, show_name: 602501279, skill_icon: 'Icon_Skill_aimili_n1.png', text: 601501112, detail_text: 0, feature: [173, 174, 175, 176] },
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
    id: '2104020123',
    name: '迷情掌控',
    type: 'Ultimate',
    description: '消耗3点天极值，造成敌方全体130%法术伤害，敌方每拥有1层【玫瑰】效果恢复自身3%最大生命值的生命\n并根据目标所处【玫瑰】效果类型分别附加以下效果：\n【粉·余香】受到红玫瑰伤害的20%转化为对爱蜜莉的治疗，持续2回合\n【白·余香】受到红玫瑰造成的伤害提升100%，持续2回合\n【红·余香】每次受到普攻/绝招/终结技/天极技伤害后，降低5%最终伤害加成和5%最终伤害减免，最多降低25%，持续2回合\n\n释放天极技后，爱蜜莉进入【花欲盛放】状态，持续1回合\n【花欲盛放】受到的终结技/天极技伤害降低20%，提升自身20%最终抗暴率和20%暴击伤害减免。爱蜜莉每次受到终结技/天极技伤害时，攻击来源每拥有1种【玫瑰】效果，恢复50点能量',
    ability: { tid: 2104020123, type: 2, dmg_type: 3, effect_type: 1, run_type: 5 },
    abilityDes: { tid: 2104020123, type_des: 3, show_name: 602501280, skill_icon: 'Icon_Skill_aimili_l1.png', text: 601501114, detail_text: 0, feature: [] },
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
    id: '4104020161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '首回合我方全体受到终结技伤害时，额外提升20%伤害减免；{0}持续时间提升至2回合，且每次能量恢复提升至100点\n释放天极技时，目标每拥有1种【玫瑰】效果，附加相当于其当前生命值5%的真实伤害（最多不超过爱蜜莉最大生命值的15%），并将本次伤害的10%转化为爱蜜莉生命上限（此技能累计最多提升10%生命上限）\n',
    ability: { tid: 4104020161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4104020161, type_des: 4, show_name: 602501286, skill_icon: 'Icon_Skill_juexing.png', text: 601503192, detail_text: 0, feature: [172] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4104020162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技对处于2种或以上玫瑰的单位即可施加{0}\n且{0}效果获得强化：\n降低30%能量恢复速度和能量降低抗性，持续3回合；\n降低25%暴击率和抗暴率，持续3回合；\n且目标每拥有1种【玫瑰】效果，受到相当于爱蜜莉8%最大生命值的真实伤害',
    ability: { tid: 4104020162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4104020162, type_des: 4, show_name: 602501287, skill_icon: 'Icon_Skill_juexing.png', text: 601503193, detail_text: 0, feature: [173] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4104020163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '战斗开始时及每次天极技释放后为敌方全体施加【红玫瑰】；\n爱蜜莉的【玫瑰】效果与【余香】效果获得强化：\n【粉玫瑰】的反伤比例提升至40%\n【白玫瑰】的驱散效果生效次数翻倍\n【红玫瑰】基础伤害提升至爱蜜莉防御力的100%\n【粉·余香】红玫瑰治疗比例提升至40%\n【白·余香】红玫瑰增伤比例提升至150%\n【红·余香】每次普攻/绝招/终结技/天极技后额外降低1%攻击和防御（最多降低10%）',
    ability: { tid: 4104020163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4104020163, type_des: 4, show_name: 602501288, skill_icon: 'Icon_Skill_juexing.png', text: 601503194, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '314020171',
    name: '猫诱',
    type: 'Mastery',
    description: '爱蜜莉进入战斗后以及每次行动后，为敌方全体施加{0}和【粉·余香】；\n进入战斗后，所有敌人最终伤害加成和最终伤害减免降低20%；\n进入战斗后，最终伤害减免提升5%',
    ability: { tid: 314020171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 314020171, type_des: 9, show_name: 6504109, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400311, detail_text: 0, feature: [174] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '314020172',
    name: '舔舐',
    type: 'Mastery',
    description: '每回合首次释放终结技后降低敌方随机一人1点天极值。\n爱蜜莉每次受到普攻攻击后，降低敌方全体2%治疗加成和护盾加成，最多触发10次；\n进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 314020172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 314020172, type_des: 9, show_name: 6504110, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400312, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '314020173',
    name: '魅惑',
    type: 'Mastery',
    description: '爱蜜莉进入战斗后以及每次行动后，为敌方全体施加{0}和【白·余香】；\n所有敌人移除增益时额外受到爱蜜莉60%防御的真实伤害，每个敌人每回合限制5次；\n进入战斗后，抗暴率提升5%和暴击伤害减免提升10%',
    ability: { tid: 314020173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 314020173, type_des: 9, show_name: 6504111, skill_icon: 'mastery_skill_gold_01.png', text: 604400313, detail_text: 0, feature: [175] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '314020174',
    name: '偷心',
    type: 'Mastery',
    description: '每回合普攻/绝招行动后额外获得1点天极值；\n爱蜜莉每次受到普攻攻击后，使我方全体获得6%爱蜜莉生命上限的护盾，每回合最多触发5次。；\n普攻/绝招后，自身下一次受到伤害降低15%',
    ability: { tid: 314020174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 314020174, type_des: 9, show_name: 6504112, skill_icon: 'mastery_skill_gold_02.png', text: 604400314, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '314020175',
    name: '迷情',
    type: 'Mastery',
    description: '爱蜜莉进入战斗后以及每次行动后，为敌方全体施加{0}和【红·余香】；\n爱蜜莉的终结技/天极技对敌方全体附加爱蜜莉80%防御力*敌方拥有玫瑰种类数的真实伤害；\n前3回合，受到最终伤害降低8%，第3回合结束时回复自身5%的最大生命值。',
    ability: { tid: 314020175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 314020175, type_des: 9, show_name: 6504113, skill_icon: 'mastery_skill_gold_03.png', text: 604400315, detail_text: 0, feature: [176] },
    effectType: 'damage',
    targetType: 'all-enemies',
  }),
];

export const RULES = [
  {
    skillId: '2104020113',
    kind: 'h1040201-ultimate',
    requires: ['对敌方全体造成83%法术伤害并随机附加'],
    evidence: '对敌方全体造成83%法术伤害并随机附加【粉玫瑰】、【白玫瑰】和【红玫瑰】中的1种效果，并对处于3种【玫瑰】效果的目标施加【凋零】',
    config: {},
  },
  {
    skillId: '2104020123',
    kind: 'h1040201-tianji',
    requires: ['敌方每拥有1层【玫瑰】效果恢复自身3%最大生命值的生命', '【花欲盛放】'],
    evidence: '消耗3点天极值，造成敌方全体130%法术伤害，按玫瑰数回血、附加余香、进入【花欲盛放】受终结技/天极技回能',
    config: {},
  },
  {
    skillId: '4104020161',
    kind: 'h1040201-awakening-1',
    requires: ['首回合我方全体受到终结技伤害时，额外提升20%伤害减免'],
    evidence: '首回合我方全体受到终结技伤害时额外+20%减伤；【花欲盛放】持续2回合且每次回能100点；天极技按玫瑰种类附带5%当前生命真实伤害（上限15%爱蜜莉生命上限）并转化10%为生命上限（上限10%）',
    config: {},
  },
  {
    skillId: '4104020162',
    kind: 'h1040201-awakening-2',
    requires: ['终结技对处于2种或以上玫瑰的单位即可施加'],
    evidence: '终结技对处于2种或以上玫瑰的单位即可施加【凋零】，并强化【凋零】效果',
    config: {},
  },
  {
    skillId: '4104020163',
    kind: 'h1040201-awakening-3',
    requires: ['战斗开始时及每次天极技释放后为敌方全体施加【红玫瑰】'],
    evidence: '战斗开始时及每次天极技释放后为敌方全体施加【红玫瑰】；强化全部玫瑰与余香效果',
    config: {},
  },
  {
    skillId: '314020171',
    kind: 'h1040201-mastery-1',
    requires: ['所有敌人最终伤害加成和最终伤害减免降低20%', '最终伤害减免提升5%'],
    evidence: '进入战斗后及每次行动后施加【粉玫瑰】和【粉·余香】；所有敌人最终伤加/减免-20%；自身最终减伤+5%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '314020172',
    kind: 'h1040201-mastery-2',
    requires: ['降低敌方全体2%治疗加成和护盾加成，最多触发10次'],
    evidence: '每回合首次释放终结技后降敌方随机1人1点天极值；受普攻后降敌方全体2%治疗与护盾加成（上限10次）；最大生命+5%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '314020173',
    kind: 'h1040201-mastery-3',
    requires: ['所有敌人移除增益时额外受到爱蜜莉60%防御的真实伤害'],
    evidence: '进入战斗后及每次行动后施加【白玫瑰】和【白·余香】；敌人移除增益时受60%防御真伤（每人每回合限5次）；抗暴+5%暴伤减免+10%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '314020174',
    kind: 'h1040201-mastery-4',
    requires: ['使我方全体获得6%爱蜜莉生命上限的护盾，每回合最多触发5次'],
    evidence: '每回合普攻/绝招行动后+1天极值；受普攻后我方全体获6%爱蜜莉生命上限护盾（每回合最多5次）；普攻/绝招后下次受击减伤15%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '314020175',
    kind: 'h1040201-mastery-5',
    requires: ['爱蜜莉的终结技/天极技对敌方全体附加爱蜜莉80%防御力'],
    evidence: '进入战斗后及每次行动后施加【红玫瑰】和【红·余香】；终结技/天极技附加80%防御*玫瑰种类数真伤；前3回合减伤8%，第3回合结束回5%最大生命',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h1040201-ultimate': ({ unit }) => {
    ensureRoseMechanicsRegistered(unit);
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id) return false;
      if (Number(payload?.skill?.id) !== 2104020113) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const rosePool = [PINK_ROSE_ID, WHITE_ROSE_ID, RED_ROSE_ID];
      const witherThreshold = hasAwakening2(unit) ? 2 : 3;
      const rand = typeof state?.random === 'function' ? state.random : Math.random;
      for (const enemy of livingEnemies(state, unit.team)) {
        const picked = rosePool[Math.min(2, Math.max(0, Math.floor(rand() * rosePool.length)))];
        applyRose(unit, enemy, picked, state);
        if (roseTypeCount(enemy) >= witherThreshold) {
          applyWither(unit, enemy, state, actionId);
        }
      }
      return null;
    }, {});
    return { ultimate: true };
  },

  'h1040201-tianji': ({ unit }) => {
    ensureRoseMechanicsRegistered(unit);
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id) return false;
      if (Number(payload?.skill?.id) !== 2104020123) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const round = Number(state?.round ?? 1);
      const enemies = livingEnemies(state, unit.team);

      let totalRoses = 0;
      for (const enemy of enemies) {
        totalRoses += roseTypeCount(enemy);
      }
      if (totalRoses > 0 && unit.alive) {
        healUnit(unit, unit, effectiveMaxHp(unit) * 0.03 * totalRoses, state, { actionId });
      }

      const emilyProp = proprietaryOf(unit);
      if (!emilyProp.h1040201BaseMaxHp) emilyProp.h1040201BaseMaxHp = Number(unit.maxHp || 1);

      for (const enemy of enemies) {
        if (hasModifier(enemy.debuffs, PINK_ROSE_ID)) applyScent(unit, enemy, PINK_SCENT_ID, state);
        if (hasModifier(enemy.debuffs, WHITE_ROSE_ID)) applyScent(unit, enemy, WHITE_SCENT_ID, state);
        if (hasModifier(enemy.debuffs, RED_ROSE_ID)) applyScent(unit, enemy, RED_SCENT_ID, state);

        // Awakening 1: per rose type, deal 5% current HP true damage (cap 15% Emily max HP), convert 10% to Emily max HP (battle cap +10%)
        if (hasAwakening1(unit) && enemy.alive) {
          const types = roseTypeCount(enemy);
          if (types > 0) {
            const cap = Math.floor(effectiveMaxHp(unit) * 0.15);
            const raw = Math.min(cap, Math.floor(enemy.hp * 0.05 * types));
            const res = dealBonusDamage(unit, enemy, raw, state, {
              actionId,
              isTrueDamage: true,
              prompt: PROMPT.HARM_REAL,
            });
            if (res && res.damage > 0 && unit.alive) {
              const maxGainTotal = Math.floor(emilyProp.h1040201BaseMaxHp * 0.10);
              const gainedSoFar = Number(emilyProp.h1040201MaxHpGained || 0);
              const addHp = Math.min(Math.max(0, maxGainTotal - gainedSoFar), Math.floor(res.damage * 0.10));
              if (addHp > 0) {
                emilyProp.h1040201MaxHpGained = gainedSoFar + addHp;
                unit.maxHp += addHp;
                unit.hp += addHp;
              }
            }
          }
        }

        if (hasAwakening3(unit) && enemy.alive) {
          applyRose(unit, enemy, RED_ROSE_ID, state);
        }
      }

      if (unit.alive) {
        const bloomRounds = hasAwakening1(unit) ? 2 : 1;
        unit.buffs ??= [];
        upsertModifier(unit.buffs, {
          id: BLOOM_ULT_ID,
          statType: 'damage-reduction',
          actionType: 'ultimate',
          magnitude: 0.20,
          durationType: 'timed',
          duration: bloomRounds,
          remainingRounds: bloomRounds,
          source: unit.id,
          sourceSkill: '2104020123',
        }, { maxStacks: 1, stacksToAdd: 1, round });
        upsertModifier(unit.buffs, {
          id: BLOOM_TJ_ID,
          statType: 'damage-reduction',
          actionType: 'tianji',
          magnitude: 0.20,
          durationType: 'timed',
          duration: bloomRounds,
          remainingRounds: bloomRounds,
          source: unit.id,
          sourceSkill: '2104020123',
        }, { maxStacks: 1, stacksToAdd: 1, round });
        upsertModifier(unit.buffs, {
          id: BLOOM_CRIT_ID,
          statModifiers: { 'crit-resist': 0.20, 'crit-damage-reduction': 0.20 },
          durationType: 'timed',
          duration: bloomRounds,
          remainingRounds: bloomRounds,
          source: unit.id,
          sourceSkill: '2104020123',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      if (payload?.target?.id !== unit.id || !unit.alive) return false;
      if (payload?.actionType !== 'ultimate' && payload?.actionType !== 'tianji') return false;
      if (payload?.harm?.dodged || payload?.harm?.isStatusTick) return false;
      if (!hasModifier(unit.buffs, BLOOM_CRIT_ID)) return false;
      const types = roseTypeCount(payload?.actor);
      if (types <= 0) return false;
      const perRose = hasAwakening1(unit) ? 100 : 50;
      grantEnergy(unit, perRose * types);
      return null;
    }, {});
    return { tianji: true };
  },

  'h1040201-awakening-1': ({ unit, state }) => {
    ensureRoseMechanicsRegistered(unit);
    for (const ally of livingTeam(state, unit.team)) {
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: 'h1040201-a1-r1-ult-dr',
        statType: 'damage-reduction',
        actionType: 'ultimate',
        magnitude: 0.20,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '4104020161',
      }, { maxStacks: 1, stacksToAdd: 1, round: 1 });
    }
    return { awakening: 1 };
  },

  'h1040201-awakening-2': ({ unit }) => {
    ensureRoseMechanicsRegistered(unit);
    return { awakening: 2 };
  },

  'h1040201-awakening-3': ({ unit, state }) => {
    ensureRoseMechanicsRegistered(unit);
    for (const enemy of livingEnemies(state, unit.team)) {
      applyRose(unit, enemy, RED_ROSE_ID, state);
    }
    return { awakening: 3 };
  },

  'h1040201-mastery-1': ({ unit, state }) => {
    ensureRoseMechanicsRegistered(unit);
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h1040201-m1-self-dr',
      statType: 'damage-reduction',
      magnitude: 0.05,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '314020171',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    for (const enemy of livingEnemies(state, unit.team)) {
      enemy.debuffs ??= [];
      upsertModifier(enemy.debuffs, {
        id: 'h1040201-m1-enemy-down',
        statModifiers: { 'damage-bonus': -0.20, 'damage-reduction': -0.20 },
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '314020171',
      }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
      applyRose(unit, enemy, PINK_ROSE_ID, state);
      applyScent(unit, enemy, PINK_SCENT_ID, state);
    }
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id !== unit.id || !unit.alive) return false;
      for (const enemy of livingEnemies(hookState, unit.team)) {
        applyRose(unit, enemy, PINK_ROSE_ID, hookState);
        applyScent(unit, enemy, PINK_SCENT_ID, hookState);
      }
      return null;
    }, {});
    return { mastery: 1 };
  },

  'h1040201-mastery-2': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h1040201-m2-hp',
      statType: 'max-hp-percent',
      magnitude: 0.05,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '314020172',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== unit.id || !unit.alive) return false;
      if (payload?.actionType !== 'attack') return false;
      if (payload?.harm?.dodged || payload?.harm?.isStatusTick) return false;
      for (const enemy of livingEnemies(state, unit.team)) {
        enemy.debuffs ??= [];
        upsertModifier(enemy.debuffs, {
          id: 'h1040201-m2-heal-shield-down',
          statModifiers: { 'heal-bonus': -0.02, 'shield-bonus': -0.02 },
          durationType: 'permanent',
          source: unit.id,
          sourceSkill: '314020172',
        }, { maxStacks: 10, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      }
      return null;
    }, { maxPerBattle: 10 });
    return { mastery: 2 };
  },

  'h1040201-mastery-3': ({ unit, state }) => {
    ensureRoseMechanicsRegistered(unit);
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h1040201-m3-crit-def',
      statModifiers: { 'crit-resist': 0.05, 'crit-damage-reduction': 0.10 },
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '314020173',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    for (const enemy of livingEnemies(state, unit.team)) {
      applyRose(unit, enemy, WHITE_ROSE_ID, state);
      applyScent(unit, enemy, WHITE_SCENT_ID, state);
    }
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id !== unit.id || !unit.alive) return false;
      for (const enemy of livingEnemies(hookState, unit.team)) {
        applyRose(unit, enemy, WHITE_ROSE_ID, hookState);
        applyScent(unit, enemy, WHITE_SCENT_ID, hookState);
      }
      return null;
    }, {});
    return { mastery: 3 };
  },

  'h1040201-mastery-4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== unit.id || !unit.alive) return false;
      if (payload?.harm?.dodged || payload?.harm?.isStatusTick) return false;
      if (hasModifier(unit.buffs, NEXT_HIT_DR_ID)) {
        removeModifierById(unit.buffs, NEXT_HIT_DR_ID, unit.id);
      }
      if (payload?.actionType !== 'attack') return null;
      const round = Number(state?.round ?? 1);
      const key = counterKey('h1040201-m4-shield', round, unit.id);
      if (readCounter(unit, key) >= 5) return null;
      bumpCounter(unit, key, 1);
      const shieldAmt = effectiveMaxHp(unit) * 0.06;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      for (const ally of livingTeam(state, unit.team)) {
        grantShield(ally, shieldAmt, state, { actionId });
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || !unit.alive) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: NEXT_HIT_DR_ID,
        statType: 'damage-reduction',
        magnitude: 0.15,
        durationType: 'timed',
        duration: 2,
        remainingRounds: 2,
        source: unit.id,
        sourceSkill: '314020174',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    return { mastery: 4 };
  },

  'h1040201-mastery-5': ({ unit, state }) => {
    ensureRoseMechanicsRegistered(unit);
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h1040201-m5-early-dr',
      statType: 'damage-reduction',
      magnitude: 0.08,
      durationType: 'timed',
      duration: 3,
      remainingRounds: 3,
      source: unit.id,
      sourceSkill: '314020175',
    }, { maxStacks: 1, stacksToAdd: 1, round: 1 });

    for (const enemy of livingEnemies(state, unit.team)) {
      applyRose(unit, enemy, RED_ROSE_ID, state);
      applyScent(unit, enemy, RED_SCENT_ID, state);
    }

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id !== unit.id || !unit.alive) return false;
      const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;
      const isUltOrTj = payload?.actionType === 'ultimate' || payload?.actionType === 'tianji';
      for (const enemy of livingEnemies(hookState, unit.team)) {
        if (isUltOrTj) {
          const types = roseTypeCount(enemy);
          if (types > 0) {
            dealBonusDamage(unit, enemy, effectiveDefense(unit) * 0.80 * types, hookState, {
              actionId,
              isTrueDamage: true,
              prompt: PROMPT.HARM_REAL,
            });
          }
        }
        if (enemy.alive) {
          applyRose(unit, enemy, RED_ROSE_ID, hookState);
          applyScent(unit, enemy, RED_SCENT_ID, hookState);
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      if (Number(payload?.round) !== 3 || !unit.alive) return false;
      healUnit(unit, unit, effectiveMaxHp(unit) * 0.05, hookState);
      return null;
    }, { oncePerBattle: true });
    return { mastery: 5 };
  },
};
