/**
 * Hero 2040201 — 幽艳瑞贝卡 (Halloween Rebecca, Quality 60 UR Assault)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (901 【不给糖就捣蛋】, 902 【给了糖也捣蛋】, 29 【眩晕】).
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  addLayer,
  applyControlOrDebuff,
  bumpCounter,
  consumeLayers,
  counterKey,
  dealBonusDamage,
  effectiveAttack,
  effectiveMaxHp,
  gainTianji,
  grantEnergy,
  hasModifier,
  hasSkill,
  layerValue,
  livingEnemies,
  makeCatalogSkill,
  pickRandom,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 2040201;
export const HERO_NAME = '幽艳瑞贝卡';

const TRICK_ID = 'h2040201-trick-or-treat';
const CANDY_LAYER = '给了糖也捣蛋';
const M5_BUFF_ID = 'h2040201-m5-first-cast';

function hasAwakening1(unit) {
  return hasSkill(unit, '4204020161');
}

function hasAwakening2(unit) {
  return hasSkill(unit, '4204020162');
}

function hasAwakening3(unit) {
  return hasSkill(unit, '4204020163');
}

function hasMastery1(unit) {
  return hasSkill(unit, '324020171');
}

function candyPerLayer(rebecca) {
  const pct = hasAwakening2(rebecca) ? 0.12 : 0.08;
  return [
    { statType: 'crit-damage', magnitude: pct },
    { statType: 'damage-bonus', magnitude: pct },
  ];
}

function gainCandy(rebecca, count, state) {
  if (!rebecca?.alive || !(count > 0)) return 0;
  const before = layerValue(rebecca, CANDY_LAYER);
  const after = addLayer(rebecca, CANDY_LAYER, count, {
    max: 5,
    perLayer: candyPerLayer(rebecca),
  });
  const delta = after - before;
  if (delta > 0 && Array.isArray(state?.events)) {
    state.events.push({
      kind: 'proprietary-layer',
      aimId: rebecca.id,
      name: CANDY_LAYER,
      value: after,
      delta,
      reason: 'h2040201-candy',
    });
  }
  return delta;
}

function triggerTrickDetonation(rebecca, holder, state, { early = false, actionId = 0 } = {}) {
  if (!holder?.alive || !hasModifier(holder.debuffs, TRICK_ID)) return;
  const a1 = hasAwakening1(rebecca);
  const rand = typeof state?.random === 'function' ? state.random : Math.random;
  const keepOnEarly = early && a1 && rand() < 0.50;
  if (!keepOnEarly) {
    removeModifierById(holder.debuffs, TRICK_ID, rebecca.id);
  }

  const atk = effectiveAttack(rebecca);
  if (a1) {
    const scale = early ? 1.5 : 1.0;
    dealBonusDamage(rebecca, holder, atk * 0.80 * scale, state, { actionId, canCrit: true });
    if (holder.alive) {
      dealBonusDamage(rebecca, holder, atk * 0.20 * scale, state, {
        actionId,
        isTrueDamage: true,
        prompt: PROMPT.HARM_REAL,
      });
    }
  } else {
    const mult = early ? 0.80 : 0.50;
    dealBonusDamage(rebecca, holder, atk * mult, state, { actionId, canCrit: true });
  }

  if (holder.alive) {
    const stunChance = a1 ? (early ? 1.0 : 0.60) : (early ? 0.60 : 0.40);
    if (rand() < stunChance) {
      applyControlOrDebuff(rebecca, holder, {
        id: 'h2040201-trick-stun',
        type: 'stun',
        statusType: 'stun',
        duration: 1,
        preventAction: true,
        round: Number(state?.round ?? 1),
        events: state?.events,
        actionId,
        abilityId: 2204020113,
      });
    }
  }

  gainCandy(rebecca, 1, state);
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2204020113',
    name: '不给糖就捣蛋！',
    type: 'Ultimate',
    description: '对敌方前排目标造成127%的魔法伤害，并附加{0}',
    ability: { tid: 2204020113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2204020113, type_des: 3, show_name: 6505148, skill_icon: 'Icon_Skill_lunaier_b4.png', text: 699999125, detail_text: 0, feature: [901] },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit-enemies',
      target: { targetType: 'priority-enemy-row' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 1.27, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '2204020123',
    name: '捣蛋到底',
    type: 'Ultimate',
    description: '消耗3点天极值，造成敌方全体130%法术伤害，并消耗自身全部【给了糖也捣蛋】每颗对随机单位造成60%法术伤害\n\n【给了糖也捣蛋】:己方除幽艳瑞贝卡外其他单位释放终结技时获得1层，每层提升8%暴击伤害与8%最终伤害加成，至多叠加5层，释放天极技后全部移除',
    ability: { tid: 2204020123, type: 2, dmg_type: 3, effect_type: 1, run_type: 5 },
    abilityDes: { tid: 2204020123, type_des: 3, show_name: 6505149, skill_icon: 'Icon_Skill_lunaier_b5.png', text: 699999126, detail_text: 0, feature: [902] },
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
    id: '4204020161',
    name: '幽艳觉醒',
    type: 'Passive',
    description: '{0}获得强化：降低目标35%伤害减免与50%暴击伤害抗性，当前回合结束时移除，对持有者造成80%魔法伤害及20%真实伤害，并有60%概率{1}1回合；持有者释放天极技或受到天极技伤害时提前触发，并使本次伤害系数提升至原本的150%，且{1}概率提升至100%，{0}提前触发后将有50%概率得到保留',
    ability: { tid: 4204020161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4204020161, type_des: 4, show_name: 6505152, skill_icon: 'Icon_Skill_AoLili_b1.png', text: 699999131, detail_text: 0, feature: [901, 29] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4204020162',
    name: '幽艳觉醒',
    type: 'Passive',
    description: '{0}获得强化：己方除幽艳瑞贝卡外其他单位释放终结技时获得1层，每层提升12%暴击伤害与12%最终伤害加成，至多叠加5层，释放天极技后全部移除；当该效果叠加至满层时，下一次天极技结束时返还1点天极值',
    ability: { tid: 4204020162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4204020162, type_des: 4, show_name: 6505153, skill_icon: 'Icon_Skill_AoLili_b5.png', text: 699999132, detail_text: 0, feature: [902] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4204020163',
    name: '幽艳觉醒',
    type: 'Passive',
    description: '战斗开始时立刻获得5层{0}\n且{0}每段附加伤害额外造成30%攻击的真实伤害，并在天极技结束后仍保留50%的{0}层数',
    ability: { tid: 4204020163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4204020163, type_des: 4, show_name: 6505154, skill_icon: 'Icon_Skill_andeluosi_b4.png', text: 699999133, detail_text: 0, feature: [902] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '324020171',
    name: '糖果礼花',
    type: 'Mastery',
    description: '释放天极技时，【给了糖也捣蛋】每颗额外造成目标4%最大生命值的法术伤害（不超过自身攻击力80%）；\n自身行动回合的普攻后额外回复400点能量值',
    ability: { tid: 324020171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 324020171, type_des: 9, show_name: 6505155, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 699999111, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '324020172',
    name: '活力全开',
    type: 'Mastery',
    description: '每回合首次释放终结技后降低敌方随机一人1点天极值；\n自身释放终结技后，额外提升自身10%最终伤害加成，最高提升至30%，回合结束时移除',
    ability: { tid: 324020172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 324020172, type_des: 9, show_name: 6505156, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 699999112, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '324020173',
    name: '送别礼物',
    type: 'Mastery',
    description: '自身行动回合结束后额外释放1次终结技，且本次终结技释放前额外摧毁敌方全体20%护盾',
    ability: { tid: 324020173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 324020173, type_des: 9, show_name: 6505157, skill_icon: 'mastery_skill_gold_01.png', text: 699999113, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '324020174',
    name: '闪亮登场',
    type: 'Mastery',
    description: '每回合普攻/绝招后额外获得1点天极值；\n自身释放终结技后，额外降低目标15%最终伤害减免，最多降低60%，持续2回合',
    ability: { tid: 324020174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 324020174, type_des: 9, show_name: 6505158, skill_icon: 'mastery_skill_gold_02.png', text: 699999114, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '324020175',
    name: '完美恶作剧',
    type: 'Mastery',
    description: '每回合首次终结技和首次天极技将额外附带60%最终暴击并无视目标60%防御',
    ability: { tid: 324020175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 324020175, type_des: 9, show_name: 6505159, skill_icon: 'mastery_skill_gold_03.png', text: 699999115, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
];

export const RULES = [
  {
    skillId: '2204020113',
    kind: 'h2040201-ultimate',
    requires: ['对敌方前排目标造成127%的魔法伤害，并附加'],
    evidence: '不给糖就捣蛋！：对前排造成127%魔法伤害并附加【不给糖就捣蛋】（减伤降低、回合结束或天极技提前引爆造成伤害与眩晕并赋予1层【给了糖也捣蛋】）',
    config: {},
  },
  {
    skillId: '2204020123',
    kind: 'h2040201-tianji',
    requires: ['并消耗自身全部【给了糖也捣蛋】每颗对随机单位造成60%法术伤害'],
    evidence: '捣蛋到底：消耗3点天极值，全体130%法术伤害，消耗全部【给了糖也捣蛋】每颗随机60%法术伤害；队友终结技叠加【给了糖也捣蛋】（上限5层）',
    config: {},
  },
  {
    skillId: '4204020161',
    kind: 'h2040201-awakening-1',
    requires: ['降低目标35%伤害减免与50%暴击伤害抗性'],
    evidence: '强化【不给糖就捣蛋】减伤/爆伤抗性与引爆倍率、眩晕概率、提前触发50%保留',
    config: {},
  },
  {
    skillId: '4204020162',
    kind: 'h2040201-awakening-2',
    requires: ['每层提升12%暴击伤害与12%最终伤害加成', '返还1点天极值'],
    evidence: '强化【给了糖也捣蛋】至每层12%暴伤与12%最终增伤；满层释放天极技结束时返还1点天极值',
    config: {},
  },
  {
    skillId: '4204020163',
    kind: 'h2040201-awakening-3',
    requires: ['战斗开始时立刻获得5层', '额外造成30%攻击的真实伤害'],
    evidence: '战斗开始立刻获5层【给了糖也捣蛋】；每颗附加伤害额外造成30%攻击真伤；天极技结束后保留50%层数',
    config: {},
  },
  {
    skillId: '324020171',
    kind: 'h2040201-mastery-1',
    requires: ['每颗额外造成目标4%最大生命值的法术伤害', '普攻后额外回复400点能量值'],
    evidence: '糖果礼花：天极技每颗糖果附加4%目标最大生命法伤（上限80%攻击）；自身行动回合普攻后回复400能量',
    config: { replaceTriggers: true },
  },
  {
    skillId: '324020172',
    kind: 'h2040201-mastery-2',
    requires: ['额外提升自身10%最终伤害加成，最高提升至30%，回合结束时移除'],
    evidence: '活力全开：每回合首终结技降敌随机1人1天极值；自身释放终结技后最终增伤+10%（上限30%，回合结束移除）',
    config: { replaceTriggers: true },
  },
  {
    skillId: '324020173',
    kind: 'extra-action',
    requires: ['自身行动回合结束后额外释放1次终结技', '摧毁敌方全体20%护盾'],
    evidence: '自身行动回合结束后额外释放1次终结技，且本次终结技释放前额外摧毁敌方全体20%护盾',
    config: { trigger: 'action-end', action: 'ultimate', maxPerRound: 1, destroyShieldRatio: 0.2, replaceTriggers: true },
  },
  {
    skillId: '324020174',
    kind: 'h2040201-mastery-4',
    requires: ['每回合普攻/绝招后额外获得1点天极值', '额外降低目标15%最终伤害减免'],
    evidence: '闪亮登场：每回合普攻/绝招后+1天极值；释放终结技后降目标15%最终伤害减免（最高60%，持续2回合）',
    config: { replaceTriggers: true },
  },
  {
    skillId: '324020175',
    kind: 'h2040201-mastery-5',
    requires: ['每回合首次终结技和首次天极技将额外附带60%最终暴击并无视目标60%防御'],
    evidence: '完美恶作剧：每回合首次终结技和首次天极技额外+60%最终暴击和60%无视防御',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h2040201-ultimate': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      const actor = payload?.actor;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const round = Number(state?.round ?? 1);

      // Apply 【不给糖就捣蛋】 after Rebecca's ordinary ultimate
      if (actor?.id === unit.id && Number(payload?.skill?.id) === 2204020113) {
        const targetIds = new Set(state?.actionContext?.targetIds ?? []);
        const a1 = hasAwakening1(unit);
        const statModifiers = a1
          ? { 'damage-reduction': -0.35, 'crit-damage-reduction': -0.50 }
          : { 'damage-reduction': -0.20 };
        for (const enemy of livingEnemies(state, unit.team)) {
          if (targetIds.size && !targetIds.has(enemy.id)) continue;
          enemy.debuffs ??= [];
          upsertModifier(enemy.debuffs, {
            id: TRICK_ID,
            type: TRICK_ID,
            statModifiers,
            durationType: 'timed',
            duration: 1,
            remainingRounds: 1,
            source: unit.id,
            sourceSkill: '2204020113',
          }, { maxStacks: 1, stacksToAdd: 1, round });
        }
        return null;
      }

      // 持有者释放天极技时提前触发
      if (actor?.alive && actor.team !== unit.team && payload?.actionType === 'tianji' && hasModifier(actor.debuffs, TRICK_ID)) {
        triggerTrickDetonation(unit, actor, state, { early: true, actionId });
        return null;
      }
      return false;
    }, {});

    // 持有者受到天极技伤害时提前触发
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      const target = payload?.target;
      if (!target?.alive || target.team === unit.team) return false;
      if (payload?.actionType !== 'tianji' || payload?.harm?.dodged || payload?.harm?.isStatusTick) return false;
      if (!hasModifier(target.debuffs, TRICK_ID)) return false;
      triggerTrickDetonation(unit, target, state, {
        early: true,
        actionId: payload?.actionId ?? state?.currentActionId ?? 0,
      });
      return null;
    }, {});

    // 当前回合结束时引爆并移除
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      for (const enemy of livingEnemies(state, unit.team)) {
        if (hasModifier(enemy.debuffs, TRICK_ID)) {
          triggerTrickDetonation(unit, enemy, state, { early: false, actionId: 0 });
        }
      }
      return null;
    }, {});
    return { ultimate: true };
  },

  'h2040201-tianji': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      const actor = payload?.actor;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;

      // 队友释放终结技时获得1层【给了糖也捣蛋】
      if (unit.alive && actor && actor.team === unit.team && actor.id !== unit.id && payload?.actionType === 'ultimate') {
        gainCandy(unit, 1, state);
        return null;
      }

      // 释放天极技：消耗全部【给了糖也捣蛋】逐颗造成随机伤害
      if (actor?.id === unit.id && Number(payload?.skill?.id) === 2204020123) {
        const candies = layerValue(unit, CANDY_LAYER);
        const wasFull = candies >= 5;
        if (candies > 0) {
          consumeLayers(unit, CANDY_LAYER, candies);
          const atk = effectiveAttack(unit);
          const m1 = hasMastery1(unit);
          const a3 = hasAwakening3(unit);
          for (let i = 0; i < candies; i++) {
            const enemies = livingEnemies(state, unit.team);
            if (!enemies.length) break;
            const picked = pickRandom(enemies, 1, state)[0];
            if (!picked) break;
            dealBonusDamage(unit, picked, atk * 0.60, state, { actionId, canCrit: true });
            if (m1 && picked.alive) {
              const extraMagic = Math.min(Math.floor(atk * 0.80), Math.floor(effectiveMaxHp(picked) * 0.04));
              dealBonusDamage(unit, picked, extraMagic, state, { actionId, canCrit: true });
            }
            if (a3 && picked.alive) {
              dealBonusDamage(unit, picked, atk * 0.30, state, {
                actionId,
                isTrueDamage: true,
                prompt: PROMPT.HARM_REAL,
              });
            }
          }
          if (a3) {
            const retained = Math.floor(candies * 0.5);
            if (retained > 0) gainCandy(unit, retained, state);
          }
        }
        if (wasFull && hasAwakening2(unit)) {
          gainTianji(unit, 1, { events: state?.events, reason: 'h2040201-a2-refund' });
        }
        return null;
      }
      return false;
    }, {});
    return { tianji: true };
  },

  'h2040201-awakening-1': () => ({ awakening: 1 }),
  'h2040201-awakening-2': () => ({ awakening: 2 }),

  'h2040201-awakening-3': ({ unit, state }) => {
    gainCandy(unit, 5, state);
    return { awakening: 3 };
  },

  'h2040201-mastery-1': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.extra) return false;
      if (payload?.actionType !== 'attack') return false;
      grantEnergy(unit, 400);
      return null;
    }, {});
    return { mastery: 1 };
  },

  'h2040201-mastery-2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h2040201-m2-ult-dmg',
        statType: 'damage-bonus',
        magnitude: 0.10,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '324020172',
      }, { maxStacks: 3, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, () => {
      removeModifierById(unit.buffs, 'h2040201-m2-ult-dmg', unit.id);
      return null;
    }, {});
    return { mastery: 2 };
  },

  'h2040201-mastery-4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || !unit.alive) return false;
      const round = Number(state?.round ?? 1);
      if (!payload?.extra && (payload?.actionType === 'attack' || payload?.actionType === 'ultimate')) {
        const tjKey = counterKey('h2040201-m4-tianji', round, unit.id);
        if (readCounter(unit, tjKey) === 0) {
          bumpCounter(unit, tjKey, 1);
          gainTianji(unit, 1, { events: state?.events, reason: 'h2040201-m4-action' });
        }
      }
      if (payload?.actionType === 'ultimate') {
        const targetIds = new Set(state?.actionContext?.targetIds ?? []);
        for (const enemy of livingEnemies(state, unit.team)) {
          if (targetIds.size && !targetIds.has(enemy.id)) continue;
          enemy.debuffs ??= [];
          upsertModifier(enemy.debuffs, {
            id: 'h2040201-m4-dr-down',
            statType: 'damage-reduction',
            magnitude: -0.15,
            durationType: 'timed',
            duration: 2,
            remainingRounds: 2,
            source: unit.id,
            sourceSkill: '324020174',
          }, { maxStacks: 4, stacksToAdd: 1, round });
        }
      }
      return null;
    }, {});
    return { mastery: 4 };
  },

  'h2040201-mastery-5': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || !unit.alive) return false;
      if (payload?.actionType !== 'ultimate' && payload?.actionType !== 'tianji') return false;
      const round = Number(state?.round ?? 1);
      const key = counterKey(`h2040201-m5-first-${payload.actionType}`, round, unit.id);
      if (readCounter(unit, key) > 0) return false;
      bumpCounter(unit, key, 1);
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: M5_BUFF_ID,
        statModifiers: { 'crit-rate': 0.60, 'ignore-defense': 0.60 },
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '324020175',
      }, { maxStacks: 1, stacksToAdd: 1, round });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id) return false;
      removeModifierById(unit.buffs, M5_BUFF_ID, unit.id);
      return null;
    }, {});
    return { mastery: 5 };
  },
};
