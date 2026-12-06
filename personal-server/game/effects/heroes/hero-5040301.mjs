/**
 * Hero 5040301 — 千千结 (Qianqianjie, Quality 70 UR Assassin / 冲锋)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (208 【致盲】, 209 【斩杀】, 210 【先发制人】).
 *
 * S10 note: 2504030123 (绛丝乱舞) omits a Tianji cost in its shipped description;
 * energyCost stays 0 and no Tianji cost is invented.
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  effectiveAttack,
  effectiveMaxHp,
  grantShield,
  hasModifier,
  hasSkill,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  pickHighestAttack,
  pickRandom,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 5040301;
export const HERO_NAME = '千千结';

const BLIND_ID = 'h5040301-blind';
const JUDGMENT_ID = 'h5040301-judgment';
const CHAOS_EVASION_ID = 'h5040301-chaos-evasion';
const CHAOS_ULT_DR_ID = 'h5040301-chaos-ult-dr';
const FIRST_STRIKE_DMG_ID = 'h5040301-first-strike-dmg';
const FIRST_STRIKE_SPD_ID = 'h5040301-first-strike-spd';
const FIRST_ULT_CRIT_ID = 'h5040301-first-ult-crit';
const FIRST_TJ_CRIT_ID = 'h5040301-first-tj-crit';
const M2_SELF_DMG_ID = 'h5040301-m2-self-dmg';
const M2_ALLY_DMG_ID = 'h5040301-m2-ally-dmg';
const EXEC_STEAL_BUFF_ID = 'h5040301-exec-steal-atk';

const CONTROL_TYPES = new Set(['stun', 'freeze', 'silence', 'frightened', 'atonement-coffin', 'imprison', 'seal']);

function hasAw1(unit) { return hasSkill(unit, '4504030161'); }
function hasAw2(unit) { return hasSkill(unit, '4504030162'); }
function hasAw3(unit) { return hasSkill(unit, '4504030163'); }
function hasM3(unit) { return hasSkill(unit, '354030173'); }
function hasM5(unit) { return hasSkill(unit, '354030175'); }

function applyBlind(actor, target, state, stacks = 1) {
  if (!target?.alive || !(stacks > 0)) return false;
  if (target.proprietary?.immuneBlind) return false;
  target.debuffs ??= [];
  const round = Number.isFinite(Number(state?.round)) ? Number(state.round) : null;
  // Feature 208 【致盲】: curse (not blocked by control immunity), guaranteed miss, max 3 stacks, 2 rounds, cleared on death
  upsertModifier(target.debuffs, {
    id: BLIND_ID,
    type: 'blind',
    statusType: 'blind',
    dispellable: false,
    blindMissRate: 1.0,
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    source: actor.id,
    sourceSkill: '2504030113',
  }, { maxStacks: 3, stacksToAdd: stacks, round });
  return true;
}

function ensureBlindLifecycleHooks(unit) {
  const p = proprietaryOf(unit);
  if (p.h5040301BlindHooked) return;
  p.h5040301BlindHooked = true;

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
    const actor = payload?.actor;
    if (!actor?.alive) return false;
    const entry = actor.debuffs?.find(d => d.id === BLIND_ID && d.source === unit.id);
    if (!entry) return false;
    const actionType = payload?.actionType;
    if (actionType === 'ultimate' || actionType === 'tianji') {
      entry.stacks = Math.max(0, (entry.stacks || 1) - 1);
      if (entry.stacks <= 0) removeModifierById(actor.debuffs, BLIND_ID, unit.id);
      return null;
    }
    if (actionType === 'attack') {
      entry.h5040301AtkMisses = (entry.h5040301AtkMisses || 0) + 1;
      if (entry.h5040301AtkMisses >= 3) {
        entry.h5040301AtkMisses = 0;
        entry.stacks = Math.max(0, (entry.stacks || 1) - 1);
        if (entry.stacks <= 0) removeModifierById(actor.debuffs, BLIND_ID, unit.id);
      }
      return null;
    }
    return false;
  }, {});

  registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload) => {
    const dead = payload?.unit;
    if (!dead) return false;
    removeModifierById(dead.debuffs, BLIND_ID, unit.id);
    return null;
  }, {});
}

function grantChaosGuard(owner, target, state) {
  if (!target?.alive) return;
  const tp = proprietaryOf(target);
  tp.h5040301ChaosOwnerId = owner.id;
  tp.h5040301ChaosUltDr = 0.40;
  target.buffs ??= [];
  upsertModifier(target.buffs, {
    id: CHAOS_ULT_DR_ID,
    statType: 'damage-reduction',
    actionType: 'ultimate',
    magnitude: 0.40,
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    source: owner.id,
    sourceSkill: '2504030123',
  }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
}

function syncChaosUltDr(owner, target, round) {
  const tp = proprietaryOf(target);
  const val = Math.max(0, Math.min(0.40, Number(tp.h5040301ChaosUltDr ?? 0)));
  if (val <= 0) {
    removeModifierById(target.buffs, CHAOS_ULT_DR_ID, owner.id);
  } else {
    target.buffs ??= [];
    upsertModifier(target.buffs, {
      id: CHAOS_ULT_DR_ID,
      statType: 'damage-reduction',
      actionType: 'ultimate',
      magnitude: val,
      durationType: 'timed',
      duration: 2,
      remainingRounds: Math.max(1, 3 - round),
      source: owner.id,
      sourceSkill: '2504030123',
    }, { maxStacks: 1, stacksToAdd: 1, round });
  }
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2504030113',
    name: '千针作结',
    type: 'Ultimate',
    description: '对敌方后排造成攻击力148%的物理伤害，并有25%的概率对目标中随机3人添加【致盲】，1回合内最多可通过此方式对敌方每个角色添加3层【致盲】\n战斗开始时，解锁2重效果：\n【裁断】：自身终结技额外获得50%的最终暴击率和最终暴击伤害提升，70%的最终伤害加成，并无视敌方70%的防御\n【连针】：己方队友释放终结技后，自身将不消耗能量值的使用终结技进行追击，每回合限追击2次',
    ability: { tid: 2504030113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2504030113, type_des: 3, show_name: 602501326, skill_icon: 'icon_skill_qqj_qzzj.png', text: 601501131, detail_text: 0 },
    effectType: 'damage',
    targetType: 'priority-back-row',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit-enemies',
      target: { targetType: 'priority-back-row' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 1.48, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '2504030123',
    name: '绛丝乱舞',
    type: 'Ultimate',
    description: '对敌方全体造成130%的物理伤害，并无视目标50%的防御，对【致盲】单位额外造成15%最大生命值的真实伤害（不超过自身攻击力的100%）\n战斗开始时，自身将免疫后续的1次控制效果；战斗前2回合，千千结获得【乱针结护】：自身释放普攻/绝招/终结技/天极技后，【乱针结护】额外提升自身10%最终闪避率，最高提升50%；自身终结技伤害结果减免提升40%，每受到1次终结技，该减免效果降低10%；每受到1次控制效果，减免效果提升10%（最多不超过40%）',
    ability: { tid: 2504030123, type: 2, dmg_type: 3, effect_type: 1, run_type: 5 },
    abilityDes: { tid: 2504030123, type_des: 3, show_name: 602501327, skill_icon: 'icon_skill_qqj_hjlw.png', text: 601501130, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 0,
    effects: [{
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 1.3, ignoreDefense: 0.5, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3504030161',
    name: '超凡奥义',
    type: 'Passive',
    description: '战斗开始前，额外获得自身生命上限50%的【超凡生命】：自身受到伤害且无任何护盾时，优先使用超凡生命进行抵挡，超凡生命存在期间受到的单次伤害无法超过自身剩余的超凡生命\n专精1：自身超凡生命将提升至生命上限的100%',
    ability: { tid: 3504030161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3504030161, type_des: 16, show_name: 602501370, skill_icon: 'icon_skill_chaofanaoyi.png', text: 601504001, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504030161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技目标提升至敌方全体，并额外造成一次自身40%最大生命值的真实伤害（由目标全体共同分担）\n【连针】增强：每回合可进行3次【连针追击】，自身释放终结技后（无论是否消耗能量值），也将使用终结技进行【连针追击】，本次【连针追击】无法触发【连针】效果',
    ability: { tid: 4504030161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504030161, type_des: 4, show_name: 602501333, skill_icon: 'Icon_Skill_juexing.png', text: 601503216, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504030162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每回合开始时，对敌方攻击最高者添加1层【致盲】，并且我方任意角色首次死亡时，将有50%概率对攻击者额外添加1层【致盲】\n自身累计释放3次终结技后，将额外无消耗的追加释放1次天极技，每回合限1次',
    ability: { tid: 4504030162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504030162, type_des: 4, show_name: 602501334, skill_icon: 'Icon_Skill_juexing.png', text: 601503217, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504030163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '自身永久免疫【致盲】效果，战斗开始时获得自身50%最大生命值的护盾\n自身或者队友释放天极技后，千千结将不消耗天极值额外追击1次天极技，每场战斗仅限触发1次',
    ability: { tid: 4504030163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504030163, type_des: 4, show_name: 602501335, skill_icon: 'Icon_Skill_juexing.png', text: 601503218, detail_text: 0 },
    effectType: 'shield',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354030171',
    name: '本源感知',
    type: 'Mastery',
    description: '战斗开始时，自身获得【先发制人】状态；\n自身超凡生命将提升至生命上限的100%',
    ability: { tid: 354030171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354030171, type_des: 9, show_name: 6505245, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400600, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354030172',
    name: '潜能蕴养',
    type: 'Mastery',
    description: '每回合首次释放终结技后降低敌方随机一人1点天极值；\n每次释放终结技后，自身提升20%的最终伤害加成，我方其余冲锋职业冒险者额外获得其一半的加成，最高可叠加3次，回合结束时移除',
    ability: { tid: 354030172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354030172, type_des: 9, show_name: 6505246, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400601, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354030173',
    name: '核心突破',
    type: 'Mastery',
    description: '【先发制人】效果增强：每回合首次释放的终结技必定暴击；\n【裁断】增强：自身释放的终结技将【斩杀】所有最大生命值低于20%的目标，并偷取被斩杀角色10%的攻击力（无法超过自身攻击的10%，每个角色1场战斗仅可被偷取1次）',
    ability: { tid: 354030173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354030173, type_des: 9, show_name: 6505247, skill_icon: 'mastery_skill_gold_01.png', text: 604400602, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354030174',
    name: '极意自现',
    type: 'Mastery',
    description: '每回合自身普攻/绝招行动后额外获得1点天极值；\n自身释放终结技前，额外摧毁目标20%的护盾，每回合限触发4次',
    ability: { tid: 354030174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354030174, type_des: 9, show_name: 6505248, skill_icon: 'mastery_skill_gold_02.png', text: 604400603, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354030175',
    name: '真我超越',
    type: 'Mastery',
    description: '天极技增强：战斗前2回合，我方全体都将获得【乱针结护】效果；千千结每回合都可追击1次天极技，且每回合首次释放的天极技必定暴击；\n【先发制人】效果增强：所有伤害加成提升至50%',
    ability: { tid: 354030175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354030175, type_des: 9, show_name: 6505249, skill_icon: 'mastery_skill_gold_03.png', text: 604400604, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
];

export const RULES = [
  {
    skillId: '3504030161',
    kind: 'super-hp',
    requires: ['额外获得自身生命上限50%的【超凡生命】'],
    evidence: '战斗开始前，额外获得自身生命上限50%的【超凡生命】',
    config: { ratio: 0.5, singleHitCap: true },
  },
  {
    skillId: '354030171',
    kind: 'super-hp',
    requires: ['自身超凡生命将提升至生命上限的100%'],
    evidence: '自身超凡生命将提升至生命上限的100%',
    config: { ratio: 1, singleHitCap: true },
  },
  {
    skillId: '2504030113',
    kind: 'h5040301-ultimate',
    requires: ['对敌方后排造成攻击力148%的物理伤害', '【裁断】', '【连针】'],
    evidence: '对敌方后排148%物理伤害+25%对随机3人致盲；【裁断】终结技+50%暴击/暴伤+70%终伤+70%无视防御；【连针】队友终结技后追击终结技（每回合2次）',
    config: {},
  },
  {
    skillId: '2504030123',
    kind: 'damage-cap',
    requires: ['不超过自身攻击力的100%'],
    evidence: '对【致盲】单位额外造成15%最大生命值的真实伤害（不超过自身攻击力的100%）',
    config: { basis: 'attack', ratio: 1, match: { damageType: 'percent-max-hp', magnitude: 0.15 } },
  },
  {
    skillId: '2504030123',
    kind: 'h5040301-tianji',
    requires: ['对敌方全体造成130%的物理伤害', '【乱针结护】'],
    evidence: '对致盲单位额外15%最大生命真伤（不超100%攻击）；开局免疫1次控制；前2回合【乱针结护】行动+10%闪避（上限50%）、终结技减免40%受击-10%受控+10%',
    config: {},
  },
  {
    skillId: '4504030161',
    kind: 'h5040301-awakening-1',
    requires: ['终结技目标提升至敌方全体', '【连针】增强'],
    evidence: '终结技目标扩至敌方全体并分担40%自身最大生命真伤；【连针】每回合3次且自身释放终结技也触发1次非递归连针追击',
    config: {},
  },
  {
    skillId: '4504030162',
    kind: 'h5040301-awakening-2',
    requires: ['对敌方攻击最高者添加1层', '自身累计释放3次终结技后'],
    evidence: '每回合开始对敌方攻击最高者添加1层致盲；我方任意角色首次死亡50%概率对攻击者添加1层致盲；累计3次终结技追加1次无消耗天极技（每回合1次）',
    config: {},
  },
  {
    skillId: '4504030163',
    kind: 'h5040301-awakening-3',
    requires: ['战斗开始时获得自身50%最大生命值的护盾', '额外追击1次天极技'],
    evidence: '永久免疫致盲；开局50%最大生命护盾；自身或队友释放天极技后追击1次天极技（每场1次，专精5升级为每回合1次）',
    config: {},
  },
  {
    skillId: '354030171',
    kind: 'h5040301-mastery-1',
    requires: ['战斗开始时，自身获得'],
    evidence: '战斗开始时自身获得【先发制人】（+35%/50%伤害、优先行动、行动前免费释放1次终结技，持续至回合结束）',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354030172',
    kind: 'tianji-drain',
    requires: ['每回合首次释放终结技后降低敌方随机一人1点天极值'],
    evidence: '每回合首次释放终结技后降低敌方随机一人1点天极值',
    config: { amount: 1 },
  },
  {
    skillId: '354030172',
    kind: 'h5040301-mastery-2',
    requires: ['每次释放终结技后，自身提升20%的最终伤害加成'],
    evidence: '每次释放终结技后自身+20%最终伤害、我方其余冲锋职业+10%（上限3层，回合结束移除）',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354030173',
    kind: 'h5040301-mastery-3',
    requires: ['每回合首次释放的终结技必定暴击', '偷取被斩杀角色10%的攻击力'],
    evidence: '每回合首终结技必暴击；终结技斩杀生命低于20%的目标并偷取10%攻击力（上限自身10%，每人1场限1次）',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354030174',
    kind: 'tianji-gain',
    requires: ['每回合自身普攻/绝招行动后额外获得1点天极值'],
    evidence: '每回合自身普攻/绝招行动后额外获得1点天极值',
    config: { amount: 1 },
  },
  {
    skillId: '354030174',
    kind: 'shield-destroy',
    requires: ['自身释放终结技前，额外摧毁目标20%的护盾，每回合限触发4次'],
    evidence: '自身释放终结技前，额外摧毁目标20%的护盾，每回合限触发4次',
    config: { mode: 'hook', on: 'ultimate', scope: 'target', ratio: 0.2, maxPerRound: 4, replaceTriggers: true },
  },
  {
    skillId: '354030175',
    kind: 'h5040301-mastery-5',
    requires: ['我方全体都将获得【乱针结护】效果', '且每回合首次释放的天极技必定暴击'],
    evidence: '前2回合全队【乱针结护】；每回合可追击1次天极技；每回合首天极技必暴击；【先发制人】所有伤害加成提升至50%',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h5040301-ultimate': ({ unit }) => {
    ensureBlindLifecycleHooks(unit);
    // 【裁断】: permanent ultimate stat boosts
    unit.buffs ??= [];
    for (const [statType, magnitude] of [
      ['crit-rate', 0.50],
      ['crit-damage', 0.50],
      ['damage-bonus', 0.70],
      ['ignore-defense', 0.70],
    ]) {
      upsertModifier(unit.buffs, {
        id: `${JUDGMENT_ID}-${statType}`,
        statType,
        actionType: 'ultimate',
        magnitude,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '2504030113',
      }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    }

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      const actor = payload?.actor;
      if (!actor) return false;
      const round = Number(state?.round ?? 1);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;

      // Own ultimate resolution: blind + Awakening 1 expansion/shared true dmg + M3 execute + Aw2 3-ult counter
      if (actor.id === unit.id && payload?.actionType === 'ultimate') {
        const aw1 = hasAw1(unit);
        const hitIds = new Set(state?.actionContext?.targetIds ?? []);
        const enemies = livingEnemies(state, unit.team);
        let pool = enemies.filter(e => hitIds.has(e.id));

        if (aw1) {
          // Expand ultimate to front-row enemies not covered by priority-back-row
          for (const extraTarget of enemies) {
            if (hitIds.has(extraTarget.id)) continue;
            dealBonusDamage(unit, extraTarget, effectiveAttack(unit) * 1.48, state, {
              actionId, canCrit: true, ignoreDefense: 0.70, isStatusTick: false,
            });
          }
          pool = livingEnemies(state, unit.team);
          if (pool.length) {
            const share = Math.max(1, Math.floor((effectiveMaxHp(unit) * 0.40) / pool.length));
            for (const e of pool) {
              dealBonusDamage(unit, e, share, state, { actionId, isTrueDamage: true, prompt: PROMPT.HARM_REAL });
            }
          }
        }

        // 25% chance to blind up to 3 random targets from pool (max 3 stacks/target/round)
        const blindCandidates = pickRandom(pool.filter(e => e.alive), 3, state);
        for (const t of blindCandidates) {
          const bKey = counterKey('h5040301-ult-blind', round, t.id);
          if (readCounter(unit, bKey) >= 3) continue;
          const roll = typeof state?.random === 'function' ? state.random() : 0.5;
          if (roll < 0.25) {
            if (applyBlind(unit, t, state, 1)) bumpCounter(unit, bKey, 1);
          }
        }

        // M3 【裁断】斩杀: execute hit targets with HP < 20% max HP & steal 10% atk (cap 10% own atk, 1/enemy/battle)
        if (hasM3(unit)) {
          const stolenSet = proprietaryOf(unit).h5040301StolenIds ?? (proprietaryOf(unit).h5040301StolenIds = new Set());
          for (const t of pool) {
            if (!t.alive) continue;
            if (t.hp / Math.max(1, effectiveMaxHp(t)) < 0.20) {
              const oldHp = t.hp;
              t.hp = 0;
              t.alive = false;
              unit.kills = (unit.kills || 0) + 1;
              if (Array.isArray(state?.events)) {
                state.events.push({
                  kind: 'damage',
                  id: actionId,
                  harms: [{
                    aimId: t.id, srcId: unit.id, value: oldHp, hpDamage: oldHp,
                    absorbed: 0, critical: false, oldHp, hp: 0,
                    oldShield: t.shield || 0, shield: t.shield || 0,
                    prompt: PROMPT.HARM_REAL, isStatusTick: true,
                  }],
                });
                state.events.push({ kind: 'death', id: actionId, srcId: unit.id, aimId: t.id, count: 1 });
              }
              if (!stolenSet.has(t.id)) {
                stolenSet.add(t.id);
                const stealAmt = Math.min(
                  Math.floor(effectiveAttack(t) * 0.10),
                  Math.floor(effectiveAttack(unit) * 0.10),
                );
                if (stealAmt > 0) {
                  unit.buffs ??= [];
                  unit.buffs.push({
                    id: `${EXEC_STEAL_BUFF_ID}-${t.id}`,
                    statType: 'attack-flat',
                    magnitude: stealAmt,
                    stacks: 1,
                    durationType: 'permanent',
                    source: unit.id,
                    sourceSkill: '354030173',
                  });
                }
              }
            }
          }
        }

        const results = [];
        // Aw2: every 3 ultimates -> 1 free Tianji (max 1/round)
        if (hasAw2(unit) && unit.alive) {
          const p = proprietaryOf(unit);
          p.h5040301UltCount = (p.h5040301UltCount || 0) + 1;
          if (p.h5040301UltCount % 3 === 0) {
            const tjKey = counterKey('h5040301-aw2-tj', round, unit.id);
            if (readCounter(unit, tjKey) < 1) {
              bumpCounter(unit, tjKey, 1);
              results.push({ kind: 'extra-action', actorId: unit.id, action: 'tianji', reason: 'h5040301-aw2-3ult-tj' });
            }
          }
        }

        // Aw1 【连针】 enhancement: own ultimate also triggers non-recursive 【连针追击】
        if (aw1 && unit.alive && !proprietaryOf(unit).h5040301InLianzhen) {
          const lzKey = counterKey('h5040301-lianzhen', round, unit.id);
          if (readCounter(unit, lzKey) < 3) {
            bumpCounter(unit, lzKey, 1);
            results.push({
              kind: 'extra-action',
              actorId: unit.id,
              action: 'ultimate',
              reason: 'h5040301-lianzhen',
              before: () => { proprietaryOf(unit).h5040301InLianzhen = true; },
            });
          }
        }
        if (proprietaryOf(unit).h5040301InLianzhen && payload?.extra) {
          proprietaryOf(unit).h5040301InLianzhen = false;
        }
        return results.length ? results : null;
      }

      // Ally ultimate -> 【连针】 follow-up (2/round base, 3/round Aw1)
      if (actor.team === unit.team && actor.id !== unit.id && payload?.actionType === 'ultimate' && unit.alive) {
        const limit = hasAw1(unit) ? 3 : 2;
        const lzKey = counterKey('h5040301-lianzhen', round, unit.id);
        if (readCounter(unit, lzKey) >= limit) return false;
        bumpCounter(unit, lzKey, 1);
        return {
          kind: 'extra-action',
          actorId: unit.id,
          action: 'ultimate',
          reason: 'h5040301-lianzhen',
          before: () => { proprietaryOf(unit).h5040301InLianzhen = true; },
        };
      }
      return false;
    }, {});
    return { ultimate: true };
  },

  'h5040301-tianji': ({ unit, state }) => {
    ensureBlindLifecycleHooks(unit);
    const p = proprietaryOf(unit);
    p.controlImmunityCharges = (p.controlImmunityCharges || 0) + 1;

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      if (Number(payload?.round) !== 1 || !unit.alive) return false;
      const targets = hasM5(unit) ? livingTeam(hookState, unit.team) : [unit];
      for (const t of targets) grantChaosGuard(unit, t, hookState);
      return null;
    }, { oncePerBattle: true });

    // Conditional 15% max-HP true damage (cap 100% own attack) on blinded targets after Tianji
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      const actor = payload?.actor;
      const round = Number(hookState?.round ?? 1);
      if (actor?.id === unit.id && payload?.actionType === 'tianji') {
        const cap = Math.floor(effectiveAttack(unit));
        const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;
        for (const enemy of livingEnemies(hookState, unit.team)) {
          if (!hasModifier(enemy.debuffs, BLIND_ID)) continue;
          const dmg = Math.min(cap, Math.floor(effectiveMaxHp(enemy) * 0.15));
          dealBonusDamage(unit, enemy, dmg, hookState, { actionId, isTrueDamage: true, prompt: PROMPT.HARM_REAL });
        }
      }

      // 【乱针结护】 evasion stack (+10% up to 50%) in rounds 1-2
      if (round <= 2 && actor?.alive && actor.proprietary?.h5040301ChaosOwnerId === unit.id) {
        if (['attack', 'ultimate', 'tianji'].includes(payload?.actionType)) {
          actor.buffs ??= [];
          upsertModifier(actor.buffs, {
            id: CHAOS_EVASION_ID,
            statType: 'evasion',
            magnitude: 0.10,
            durationType: 'timed',
            duration: 2,
            remainingRounds: Math.max(1, 3 - round),
            source: unit.id,
            sourceSkill: '2504030123',
          }, { maxStacks: 5, stacksToAdd: 1, round });
        }
      }
      return null;
    }, {});

    // 【乱针结护】 ult DR -10% when hit by ultimate
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      const round = Number(hookState?.round ?? 1);
      if (round > 2) return false;
      const target = payload?.target;
      if (!target?.alive || target.proprietary?.h5040301ChaosOwnerId !== unit.id) return false;
      if (payload?.actionType !== 'ultimate' || payload?.harm?.dodged) return false;
      const tp = proprietaryOf(target);
      tp.h5040301ChaosUltDr = Math.max(0, Number(tp.h5040301ChaosUltDr ?? 0) - 0.10);
      syncChaosUltDr(unit, target, round);
      return null;
    }, {});

    // 【乱针结护】 ult DR +10% (max 40%) when receiving control
    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload, hookState) => {
      const round = Number(hookState?.round ?? 1);
      if (round > 2) return false;
      const target = payload?.target;
      if (!target?.alive || target.proprietary?.h5040301ChaosOwnerId !== unit.id) return false;
      if (!CONTROL_TYPES.has(payload?.statusType)) return false;
      const tp = proprietaryOf(target);
      tp.h5040301ChaosUltDr = Math.min(0.40, Number(tp.h5040301ChaosUltDr ?? 0) + 0.10);
      syncChaosUltDr(unit, target, round);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      if (Number(payload?.round) < 2) return false;
      for (const ally of hookState?.allUnits ?? []) {
        if (ally.proprietary?.h5040301ChaosOwnerId !== unit.id) continue;
        ally.proprietary.h5040301ChaosOwnerId = null;
        ally.proprietary.h5040301ChaosUltDr = 0;
        removeModifierById(ally.buffs, CHAOS_EVASION_ID, unit.id);
        removeModifierById(ally.buffs, CHAOS_ULT_DR_ID, unit.id);
      }
      return null;
    }, {});

    return { tianji: true };
  },

  'h5040301-awakening-1': () => ({ awakening: 1 }),

  'h5040301-awakening-2': ({ unit }) => {
    ensureBlindLifecycleHooks(unit);
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (!unit.alive) return false;
      const top = pickHighestAttack(livingEnemies(state, unit.team), 1)[0];
      if (top) applyBlind(unit, top, state, 1);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
      const dead = payload?.unit;
      const killer = payload?.killer;
      if (!dead || dead.team !== unit.team) return false;
      if (killer?.alive && killer.team !== unit.team) {
        const roll = typeof state?.random === 'function' ? state.random() : 0.5;
        if (roll < 0.50) applyBlind(unit, killer, state, 1);
      }
      return null;
    }, { oncePerBattle: true });
    return { awakening: 2 };
  },

  'h5040301-awakening-3': ({ unit, state }) => {
    const p = proprietaryOf(unit);
    p.immuneBlind = true;
    grantShield(unit, effectiveMaxHp(unit) * 0.50, state, { rounds: null });

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!unit.alive) return false;
      const actor = payload?.actor;
      if (!actor || actor.team !== unit.team) return false;
      if (payload?.actionType !== 'tianji') return false;
      if (proprietaryOf(unit).h5040301InTjFollowup && payload?.extra) {
        proprietaryOf(unit).h5040301InTjFollowup = false;
        return false;
      }
      const round = Number(hookState?.round ?? 1);
      if (hasM5(unit)) {
        const rKey = counterKey('h5040301-tj-followup', round, unit.id);
        if (readCounter(unit, rKey) >= 1) return false;
        bumpCounter(unit, rKey, 1);
      } else {
        if (readCounter(unit, 'h5040301-tj-followup-battle') >= 1) return false;
        bumpCounter(unit, 'h5040301-tj-followup-battle', 1);
      }
      return {
        kind: 'extra-action',
        actorId: unit.id,
        action: 'tianji',
        reason: 'h5040301-aw3-tj-followup',
        before: () => { proprietaryOf(unit).h5040301InTjFollowup = true; },
      };
    }, {});
    return { awakening: 3 };
  },

  'h5040301-mastery-1': ({ unit }) => {
    const dmgVal = hasM5(unit) ? 0.50 : 0.35;
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: FIRST_STRIKE_DMG_ID,
      statType: 'damage-bonus',
      magnitude: dmgVal,
      durationType: 'timed',
      duration: 1,
      remainingRounds: 1,
      source: unit.id,
      sourceSkill: '354030171',
    }, { maxStacks: 1, stacksToAdd: 1, round: 1 });
    upsertModifier(unit.buffs, {
      id: FIRST_STRIKE_SPD_ID,
      statType: 'speed-flat',
      magnitude: 10000,
      durationType: 'timed',
      duration: 1,
      remainingRounds: 1,
      source: unit.id,
      sourceSkill: '354030171',
    }, { maxStacks: 1, stacksToAdd: 1, round: 1 });

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_START, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || Number(state?.round) !== 1 || !unit.alive) return false;
      return { kind: 'extra-action', actorId: unit.id, action: 'ultimate', reason: 'h5040301-first-strike-ult' };
    }, { oncePerBattle: true });

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload) => {
      if (Number(payload?.round) !== 1) return false;
      removeModifierById(unit.buffs, FIRST_STRIKE_DMG_ID, unit.id);
      removeModifierById(unit.buffs, FIRST_STRIKE_SPD_ID, unit.id);
      return null;
    }, { oncePerBattle: true });
    return { mastery: 1 };
  },

  'h5040301-mastery-2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate' || !unit.alive) return false;
      const round = Number(state?.round ?? 1);
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: M2_SELF_DMG_ID,
        statType: 'damage-bonus',
        magnitude: 0.20,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '354030172',
      }, { maxStacks: 3, stacksToAdd: 1, round });
      for (const ally of livingTeam(state, unit.team)) {
        if (ally.id === unit.id || ally.profession !== 2) continue;
        ally.buffs ??= [];
        upsertModifier(ally.buffs, {
          id: M2_ALLY_DMG_ID,
          statType: 'damage-bonus',
          magnitude: 0.10,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '354030172',
        }, { maxStacks: 3, stacksToAdd: 1, round });
      }
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      for (const ally of state?.allUnits ?? []) {
        if (ally.team !== unit.team) continue;
        removeModifierById(ally.buffs, M2_SELF_DMG_ID, unit.id);
        removeModifierById(ally.buffs, M2_ALLY_DMG_ID, unit.id);
      }
      return null;
    }, {});
    return { mastery: 2 };
  },

  'h5040301-mastery-3': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const round = Number(state?.round ?? 1);
      const key = counterKey('h5040301-first-ult-crit', round, unit.id);
      if (readCounter(unit, key) > 0) return false;
      bumpCounter(unit, key, 1);
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: FIRST_ULT_CRIT_ID,
        statType: 'crit-rate',
        actionType: 'ultimate',
        magnitude: 1.0,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '354030173',
      }, { maxStacks: 1, stacksToAdd: 1, round });
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, FIRST_ULT_CRIT_ID, unit.id);
      return null;
    }, {});
    return { mastery: 3 };
  },

  'h5040301-mastery-5': ({ unit }) => {
    // Boost First Strike damage bonus if already applied
    const fsBuff = unit.buffs?.find(b => b.id === FIRST_STRIKE_DMG_ID);
    if (fsBuff) fsBuff.magnitude = 0.50;

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'tianji') return false;
      const round = Number(state?.round ?? 1);
      const key = counterKey('h5040301-first-tj-crit', round, unit.id);
      if (readCounter(unit, key) > 0) return false;
      bumpCounter(unit, key, 1);
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: FIRST_TJ_CRIT_ID,
        statType: 'crit-rate',
        actionType: 'tianji',
        magnitude: 1.0,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '354030175',
      }, { maxStacks: 1, stacksToAdd: 1, round });
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'tianji') return false;
      removeModifierById(unit.buffs, FIRST_TJ_CRIT_ID, unit.id);
      return null;
    }, {});
    return { mastery: 5 };
  },
};
