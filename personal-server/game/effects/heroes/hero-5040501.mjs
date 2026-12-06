/**
 * Hero 5040501 — 烬 (Jin, Quality 70 UR Knight / 防御)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (225 【灰烬】, 226 【龙甲】, 227 【援护】, 228 【龙魂不灭】).
 *
 * S10 note: 2504050123 (烬灭一击) omits a Tianji cost in its shipped description;
 * energyCost stays 0 and no Tianji cost is invented.
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  absorbDamage,
  addLayer,
  bumpCounter,
  consumeLayers,
  counterKey,
  dealBonusDamage,
  destroyShield,
  effectiveAttack,
  effectiveMaxHp,
  grantShield,
  hasSkill,
  healUnit,
  layerValue,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  pickHighestAttack,
  pickLowestHp,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 5040501;
export const HERO_NAME = '烬';

const GUARD_BUFF_ID = 'h5040501-guard';
const GUARD_ULT_IGN_ID = 'h5040501-guard-ult-ignore-def';
const GUARD_STATS_ID = 'h5040501-guard-aw2-stats';
const SELF_GUARD_DR_ID = 'h5040501-self-guard-dr';
const ASH_DEBUFF_ID = 'h5040501-ash';
const DRAGON_SCALE_LAYER = 'h5040501-龙甲';
const TJ_DYNAMIC_DR_ID = 'h5040501-tj-dynamic-dr';
const TJ_R1_DR_ID = 'h5040501-tj-r1-dr';
const ULT_HIT_BUFF_ID = 'h5040501-ult-hit';

function hasAw1(unit) { return hasSkill(unit, '4504050161'); }
function hasAw2(unit) { return hasSkill(unit, '4504050162'); }
function hasAw3(unit) { return hasSkill(unit, '4504050163'); }
function hasM1(unit) { return hasSkill(unit, '354050171'); }
function hasM3(unit) { return hasSkill(unit, '354050173'); }
function hasM5(unit) { return hasSkill(unit, '354050175'); }

function clearGuard(jin, state) {
  const jp = proprietaryOf(jin);
  const oldId = jp.h5040501GuardTargetId;
  jp.h5040501GuardTargetId = null;
  removeModifierById(jin.buffs, SELF_GUARD_DR_ID, jin.id);
  if (oldId && state?.allUnits) {
    const oldTarget = state.allUnits.find(u => u.id === oldId);
    if (oldTarget) {
      removeModifierById(oldTarget.buffs, GUARD_BUFF_ID, jin.id);
      removeModifierById(oldTarget.buffs, GUARD_ULT_IGN_ID, jin.id);
      removeModifierById(oldTarget.buffs, GUARD_STATS_ID, jin.id);
      if (oldTarget.proprietary) oldTarget.proprietary.h5040501GuardedBy = null;
    }
  }
}

function getGuardTarget(jin, state) {
  const id = proprietaryOf(jin).h5040501GuardTargetId;
  if (!id || !state?.allUnits) return null;
  const target = state.allUnits.find(u => u.id === id && u.alive);
  if (!target || !jin.alive) return null;
  const stillHas = target.buffs?.some(b => b.id === GUARD_BUFF_ID && b.source === jin.id);
  return stillHas ? target : null;
}

function applyGuard(jin, state) {
  if (!jin?.alive || !state) return null;
  const allies = livingTeam(state, jin.team);
  const others = allies.filter(a => a.id !== jin.id);
  const target = pickHighestAttack(others.length ? others : allies, 1)[0];
  if (!target) return null;

  clearGuard(jin, state);
  const round = Number(state?.round ?? 1);
  target.buffs ??= [];
  upsertModifier(target.buffs, {
    id: GUARD_BUFF_ID,
    type: 'guard',
    statModifiers: { 'hit-rate': 0.30, 'damage-bonus': 0.60 },
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    source: jin.id,
    sourceSkill: '2504050113',
  }, { maxStacks: 1, stacksToAdd: 1, round });

  if (hasAw1(jin)) {
    upsertModifier(target.buffs, {
      id: GUARD_ULT_IGN_ID,
      statType: 'ignore-defense',
      actionType: 'ultimate',
      magnitude: 1.0,
      durationType: 'timed',
      duration: 2,
      remainingRounds: 2,
      source: jin.id,
      sourceSkill: '4504050161',
    }, { maxStacks: 1, stacksToAdd: 1, round });
  }

  if (hasAw2(jin)) {
    const bonusAtk = Math.floor(effectiveAttack(jin) * 0.30);
    const bonusHpRatio = (effectiveMaxHp(jin) * 0.30) / Math.max(1, target.maxHp);
    upsertModifier(target.buffs, {
      id: GUARD_STATS_ID,
      statModifiers: { 'attack-flat': bonusAtk, 'max-hp-percent': bonusHpRatio },
      durationType: 'timed',
      duration: 2,
      remainingRounds: 2,
      source: jin.id,
      sourceSkill: '4504050162',
    }, { maxStacks: 1, stacksToAdd: 1, round });
  }

  proprietaryOf(jin).h5040501GuardTargetId = target.id;
  proprietaryOf(target).h5040501GuardedBy = jin.id;

  jin.buffs ??= [];
  upsertModifier(jin.buffs, {
    id: SELF_GUARD_DR_ID,
    statType: 'damage-reduction',
    magnitude: 0.65,
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    source: jin.id,
    sourceSkill: '2504050113',
  }, { maxStacks: 1, stacksToAdd: 1, round });

  return target;
}

function addDragonScale(target, count = 1) {
  if (!target?.alive || !(count > 0)) return 0;
  return addLayer(target, DRAGON_SCALE_LAYER, count, { max: 6 });
}

function applyAsh(jin, target, state, actionId) {
  if (!target?.alive) return;
  target.debuffs ??= [];
  const entry = upsertModifier(target.debuffs, {
    id: ASH_DEBUFF_ID,
    type: 'ash',
    statModifiers: { 'crit-damage-reduction': -0.05, 'damage-reduction': -0.10 },
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    source: jin.id,
    sourceSkill: '2504050123',
  }, { maxStacks: 3, stacksToAdd: 1, round: state?.round ?? null });
  if ((entry?.stacks || 1) >= 3) {
    destroyShield(target, 1.0, { events: state?.events, sourceId: jin.id, actionId });
  }
}

function syncTianjiDr(jin, state) {
  const jp = proprietaryOf(jin);
  const val = Math.max(0, Math.min(0.60, Number(jp.h5040501TianjiDr ?? 0.60)));
  if (val <= 0) {
    removeModifierById(jin.buffs, TJ_DYNAMIC_DR_ID, jin.id);
  } else {
    jin.buffs ??= [];
    upsertModifier(jin.buffs, {
      id: TJ_DYNAMIC_DR_ID,
      statType: 'damage-reduction',
      magnitude: val,
      durationType: 'timed',
      duration: 1,
      remainingRounds: 1,
      source: jin.id,
      sourceSkill: '2504050123',
    }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
  }
}

function ensureDragonScaleHook(jin) {
  const jp = proprietaryOf(jin);
  if (jp.h5040501ScaleHooked) return;
  jp.h5040501ScaleHooked = true;

  registerHook(jin, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
    const target = payload?.target;
    const harm = payload?.harm;
    if (!target || target.team !== jin.team || !harm || harm.dodged || harm.isStatusTick) return false;
    if (layerValue(target, DRAGON_SCALE_LAYER) <= 0) return false;
    const cap = Math.floor(effectiveMaxHp(target) * 0.25);
    const dealt = Number(harm.value ?? 0);
    if (dealt <= cap) return false;
    consumeLayers(target, DRAGON_SCALE_LAYER, 1);
    const excess = Math.max(0, Number(harm.hpDamage ?? 0) - cap);
    if (excess > 0) {
      if (!target.alive && harm.oldHp > 0) target.alive = true;
      target.hp = Math.min(effectiveMaxHp(target), (target.hp || 0) + excess);
    }
    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    if (target.alive) {
      healUnit(jin, target, effectiveMaxHp(target) * 0.25, state, { actionId });
      grantShield(target, effectiveMaxHp(target) * 0.25, state, { actionId, rounds: 2 });
    }
    // Jin-owned Dragon Scale consumption triggers Aw1 (75% regain) & Aw3 (share to lowest HP ally)
    if (target.id === jin.id && jin.alive) {
      if (hasAw1(jin)) {
        const roll = typeof state?.random === 'function' ? state.random() : 0.5;
        if (roll < 0.75) addDragonScale(jin, 1);
      }
      if (hasAw3(jin)) {
        const others = livingTeam(state, jin.team).filter(a => a.id !== jin.id);
        const lowest = pickLowestHp(others, 1)[0];
        if (lowest) addDragonScale(lowest, 1);
      }
    }
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2504050113',
    name: '裂石破天',
    type: 'Ultimate',
    description: '对敌方当前生命最低角色所在列造成自身35%生命上限的物理伤害，本次伤害无法暴击，但造成伤害的100%将转化为治疗为自身进行恢复。并为我方攻击最高角色施加【援护】，当任意角色处于【援护】时，自身将额外获得65%的最终伤害减免\n自身受到普攻/终结技/天极技后，有20%概率额外无消耗释放1次终结技进行反击，自身每次受击都将额外提升20%反击概率，成功进行反击后概率重置，每回合限反击3次；自身首次受到致命伤害时，立刻释放【龙血复生】：解除所有控制和减益效果，免疫本次死亡并恢复自身100%生命值',
    ability: { tid: 2504050113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2504050113, type_des: 3, show_name: 602501384, skill_icon: 'icon_skill_jin_lspt.png', text: 601501137, detail_text: 0 },
    effectType: 'damage',
    targetType: 'lowest-hp-enemy-column',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'lowest-hp-enemy-column' },
        effect: { type: 'damage', damageType: 'physical', damageBasis: 'actor-max-hp', magnitude: 0.35, canCrit: false },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'heal', healType: 'percent-damage-dealt', multiplier: 1, overheal: false },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '2504050123',
    name: '烬灭一击',
    type: 'Ultimate',
    description: '对敌方全体造成130%物理伤害，并添加【灰烬】，本次造成的伤害将100%转化为护盾值为自身添加\n提升自身60%伤害结果减免，自身每次受到终结技伤害后该加成降低10%，己方每次释放终结技时提升10%（最高提升60%，回合重置）；每回合开始获得50%生命上限的护盾，首回合自身额外获得4层【龙甲】和60%伤害结果减免，我方其余队友获得2层【龙甲】\n自身每累计受到50%生命上限的回复效果时，将额外无消耗释放1次天极技，每回合限制释放1次',
    ability: { tid: 2504050123, type: 2, dmg_type: 3, effect_type: 1, run_type: 5 },
    abilityDes: { tid: 2504050123, type_des: 3, show_name: 602501385, skill_icon: 'icon_skill_jin_jmyj.png', text: 601501139, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 0,
    effects: [
      {
        target: { targetType: 'all-enemies' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 1.3, canCrit: true },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'shield', shieldType: 'percent-damage-dealt', multiplier: 1 },
        duration: { durationType: 'timed', rounds: 2 },
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '3504050161',
    name: '超凡奥义',
    type: 'Passive',
    description: '战斗开始前，额外获得自身生命上限50%的【超凡生命】：自身受到伤害且无任何护盾时，优先使用超凡生命进行抵挡，超凡生命存在期间受到的单次伤害无法超过自身剩余的超凡生命\n专精1：自身超凡生命将提升至生命上限的100%',
    ability: { tid: 3504050161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3504050161, type_des: 16, show_name: 602501370, skill_icon: 'icon_skill_chaofanaoyi.png', text: 601504003, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504050161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '自身每消耗1层【龙甲】，将有75%概率额外再次赋予自身1层【龙甲】；进入战斗时，立即为攻击最高的队友添加【援护】，援护削减伤害的比率提升为65%，【援护】目标释放的终结技额外附带100%无视防御；\n每回合可进行终结技反击的次数翻倍',
    ability: { tid: 4504050161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504050161, type_des: 4, show_name: 602501391, skill_icon: 'Icon_Skill_juexing.png', text: 601503222, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504050162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '添加【援护】时将额外为援护目标额外附加施加者（烬）30%的攻击力和30%生命上限\n自身受到的伤害值将被记录在【龙魂】内，回合结束记录的龙魂值将清零；终结技进化为【龙魂·裂石破天】：额外提升30%的最终命中率，对终结技目标造成与自身龙魂值等额的生命流失（单个目标不超过烬50%生命上限），而后清空自身龙魂值',
    ability: { tid: 4504050162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504050162, type_des: 4, show_name: 602501392, skill_icon: 'Icon_Skill_juexing.png', text: 601503223, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504050163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '释放【龙魂·裂石破天】后，自身将保留50%的龙魂值\n自身每消耗1层【龙甲】，将立即为除自身外我方生命最低单位添加1层【龙甲】',
    ability: { tid: 4504050163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504050163, type_des: 4, show_name: 602501393, skill_icon: 'Icon_Skill_juexing.png', text: 601503224, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354050171',
    name: '本源感知',
    type: 'Mastery',
    description: '触发【龙血复生】后，自身还将获得持续1回合的【龙魂不灭】；\n自身超凡生命将提升至生命上限的100%',
    ability: { tid: 354050171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354050171, type_des: 9, show_name: 6505245, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400800, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354050172',
    name: '潜能蕴养',
    type: 'Mastery',
    description: '每回合首次释放终结技后降低敌方随机一人1点天极值；\n每回合开始时，我方【援护】角色获得100%生命上限的护盾',
    ability: { tid: 354050172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354050172, type_des: 9, show_name: 6505246, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400801, detail_text: 0 },
    effectType: 'shield',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354050173',
    name: '核心突破',
    type: 'Mastery',
    description: '释放【龙魂·裂石破天】后，自身将全额保留龙魂值；\n【龙魂·裂石破天】额外附带100%最终命中率；【龙魂不灭】持续期间，自身每次进行终结技反击后，【援护】目标有50%概率额外跟随释放1次无消耗的终结技，每场战斗限制触发3次',
    ability: { tid: 354050173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354050173, type_des: 9, show_name: 6505247, skill_icon: 'mastery_skill_red_01.png', text: 604400802, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354050174',
    name: '极意自现',
    type: 'Mastery',
    description: '每回合自身普攻/绝招行动后额外获得1点天极值；\n每回合开始时，我方【援护】角色将回复25%生命上限的血量',
    ability: { tid: 354050174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354050174, type_des: 9, show_name: 6505248, skill_icon: 'mastery_skill_red_02.png', text: 604400803, detail_text: 0 },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354050175',
    name: '真我超越',
    type: 'Mastery',
    description: '回合结束时，将不再清空龙魂值，龙魂值持续叠加至战斗结束\n【龙魂·裂石破天】造成的伤害将无视护盾，并斩杀生命值低于25%的敌方目标',
    ability: { tid: 354050175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354050175, type_des: 9, show_name: 6505249, skill_icon: 'mastery_skill_red_03.png', text: 604400804, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
];

export const RULES = [
  {
    skillId: '3504050161',
    kind: 'super-hp',
    requires: ['额外获得自身生命上限50%的【超凡生命】'],
    evidence: '战斗开始前，额外获得自身生命上限50%的【超凡生命】',
    config: { ratio: 0.5, singleHitCap: true },
  },
  {
    skillId: '354050171',
    kind: 'super-hp',
    requires: ['自身超凡生命将提升至生命上限的100%'],
    evidence: '自身超凡生命将提升至生命上限的100%',
    config: { ratio: 1, singleHitCap: true },
  },
  {
    skillId: '2504050113',
    kind: 'h5040501-ultimate',
    requires: ['对敌方当前生命最低角色所在列造成自身35%生命上限的物理伤害', '【龙血复生】'],
    evidence: '35%自身最大生命列物理伤+100%吸血+施加【援护】(+65%自身终减)；受击20%递进反击终结技（每回合3次）；首次致命伤【龙血复生】解控满血',
    config: {},
  },
  {
    skillId: '2504050123',
    kind: 'h5040501-tianji',
    requires: ['对敌方全体造成130%物理伤害', '首回合自身额外获得4层'],
    evidence: '全体130%物伤+【灰烬】+100%伤害转护盾；60%动态减伤；每回合50%护盾；首回合自身4层【龙甲】+60%减伤、队友2层【龙甲】；累计回血50%最大生命免费天极技（每回合1次）',
    config: {},
  },
  {
    skillId: '4504050161',
    kind: 'h5040501-awakening-1',
    requires: ['立即为攻击最高的队友添加', '每回合可进行终结技反击的次数翻倍'],
    evidence: '消耗龙甲75%再获1层；开局施加【援护】、援护减伤65%、援护终结技100%无视防御；反击上限翻倍至6次',
    config: {},
  },
  {
    skillId: '4504050162',
    kind: 'h5040501-awakening-2',
    requires: ['【龙魂·裂石破天】', '附加施加者（烬）30%的攻击力和30%生命上限'],
    evidence: '援护附加烬30%攻击与30%生命上限；记录受击伤害至【龙魂】；终结技进化为【龙魂·裂石破天】+30%命中并造成等额龙魂生命流失（上限烬50%生命上限）',
    config: {},
  },
  {
    skillId: '4504050163',
    kind: 'h5040501-awakening-3',
    requires: ['自身将保留50%的龙魂值', '为除自身外我方生命最低单位添加1层'],
    evidence: '释放【龙魂·裂石破天】后保留50%龙魂；自身每消耗1层【龙甲】为生命最低队友+1层【龙甲】',
    config: {},
  },
  {
    skillId: '354050171',
    kind: 'h5040501-mastery-1',
    requires: ['触发【龙血复生】后，自身还将获得持续1回合的'],
    evidence: '触发【龙血复生】后获得1回合【龙魂不灭】（无法死亡，血量不低于1%）',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354050172',
    kind: 'tianji-drain',
    requires: ['每回合首次释放终结技后降低敌方随机一人1点天极值'],
    evidence: '每回合首次释放终结技后降低敌方随机一人1点天极值',
    config: { amount: 1 },
  },
  {
    skillId: '354050172',
    kind: 'h5040501-mastery-2',
    requires: ['获得100%生命上限的护盾'],
    evidence: '每回合开始时，我方【援护】角色获得100%生命上限的护盾',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354050173',
    kind: 'h5040501-mastery-3',
    requires: ['自身将全额保留龙魂值', '额外附带100%最终命中率'],
    evidence: '释放【龙魂·裂石破天】全额保留龙魂并+100%命中；【龙魂不灭】期间反击后【援护】目标50%概率追击免费终结技（每场3次）',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354050174',
    kind: 'tianji-gain',
    requires: ['每回合自身普攻/绝招行动后额外获得1点天极值'],
    evidence: '每回合自身普攻/绝招行动后额外获得1点天极值',
    config: { amount: 1 },
  },
  {
    skillId: '354050174',
    kind: 'h5040501-mastery-4',
    requires: ['回复25%生命上限的血量'],
    evidence: '每回合开始时，我方【援护】角色将回复25%生命上限的血量',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354050175',
    kind: 'h5040501-mastery-5',
    requires: ['将不再清空龙魂值', '并斩杀生命值低于25%的敌方目标'],
    evidence: '回合结束不清空龙魂；【龙魂·裂石破天】无视护盾并斩杀生命低于25%的敌方目标',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h5040501-ultimate': ({ unit, state }) => {
    ensureDragonScaleHook(unit);
    const jp = proprietaryOf(unit);
    jp.h5040501CounterChance = 0.20;
    jp.h5040501DragonSoul = 0;
    let lastRound = 1;

    // 【龙血复生】 (once per battle) + M1 【龙魂不灭】 (1 round undying)
    const prevGuard = jp.fatalGuard;
    jp.fatalGuard = (target, ctx) => {
      if (!jp.h5040501DragonBloodUsed) {
        jp.h5040501DragonBloodUsed = true;
        target.debuffs = [];
        if (hasM1(unit)) {
          jp.h5040501UndyingUntilRound = lastRound;
        }
        return { survived: true, hp: effectiveMaxHp(target) };
      }
      if (jp.h5040501UndyingUntilRound >= lastRound) {
        return { survived: true, hp: Math.max(1, Math.floor(effectiveMaxHp(target) * 0.01)) };
      }
      return typeof prevGuard === 'function' ? prevGuard(target, ctx) : null;
    };

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload) => {
      lastRound = Number(payload?.round ?? 1);
      return false;
    }, {});

    // Ultimate hit-rate boost for 【龙魂·裂石破天】 (Aw2 +30%, M3 +100%)
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const bonusHit = (hasAw2(unit) ? 0.30 : 0) + (hasM3(unit) ? 1.00 : 0);
      if (bonusHit <= 0) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: ULT_HIT_BUFF_ID,
        statType: 'hit-rate',
        magnitude: bonusHit,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '4504050162',
      }, { maxStacks: 1, stacksToAdd: 1, round: hookState?.round ?? 1 });
      return null;
    }, {});

    // Guard redirection + Jin hit recording & counter-attack
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      const target = payload?.target;
      const harm = payload?.harm;
      if (!target || !harm || harm.dodged || harm.isStatusTick || harm.isConduction) return false;
      const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;

      // 1) Guard redirection when guarded ally takes direct damage
      if (target.id !== unit.id && target.proprietary?.h5040501GuardedBy === unit.id && unit.alive) {
        const dealt = Number(harm.value ?? 0);
        if (dealt > 0) {
          const hpRefund = Math.floor(Number(harm.hpDamage ?? 0) * 0.99);
          if (hpRefund > 0) {
            if (!target.alive && harm.oldHp > 0) target.alive = true;
            target.hp = Math.min(effectiveMaxHp(target), (target.hp || 0) + hpRefund);
          }
          const redirDr = hasAw1(unit) ? 0.65 : 0.50;
          const jinTakes = Math.max(1, Math.floor(dealt * 0.99 * (1 - redirDr)));
          const applied = absorbDamage(unit, jinTakes, { events: hookState?.events, sourceId: payload?.actor?.id ?? 0, actionId });
          if (hasAw2(unit)) jp.h5040501DragonSoul = (jp.h5040501DragonSoul || 0) + applied.damage;
        }
        return null;
      }

      // 2) Jin himself takes damage -> record Dragon Soul & check counter-attack
      if (target.id === unit.id && unit.alive && payload?.actor?.team !== unit.team) {
        if (hasAw2(unit)) {
          jp.h5040501DragonSoul = (jp.h5040501DragonSoul || 0) + Number(harm.value ?? 0);
        }
        if (['attack', 'ultimate', 'tianji'].includes(payload?.actionType)) {
          const round = Number(hookState?.round ?? 1);
          const limit = hasAw1(unit) ? 6 : 3;
          const cKey = counterKey('h5040501-counter', round, unit.id);
          if (readCounter(unit, cKey) < limit) {
            const chance = Math.min(1, Number(jp.h5040501CounterChance ?? 0.20));
            const roll = typeof hookState?.random === 'function' ? hookState.random() : 0.5;
            if (roll < chance) {
              jp.h5040501CounterChance = 0.20;
              bumpCounter(unit, cKey, 1);
              return {
                kind: 'extra-action',
                actorId: unit.id,
                action: 'ultimate',
                reason: 'h5040501-counter',
                before: () => { jp.h5040501InCounter = true; },
              };
            }
            jp.h5040501CounterChance = Math.min(1, chance + 0.20);
          }
        }
      }
      return false;
    }, {});

    // Ultimate resolution: apply 【援护】, 【龙魂·裂石破天】 extra HP-loss & M5 execute, M3 undying ally follow-up
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, ULT_HIT_BUFF_ID, unit.id);
      const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;

      const wasCounter = Boolean(jp.h5040501InCounter && payload?.extra);
      if (wasCounter) jp.h5040501InCounter = false;

      if (Number(payload?.skill?.id) === 2504050113) {
        applyGuard(unit, hookState);
      }

      // Aw2 【龙魂·裂石破天】
      if (hasAw2(unit)) {
        const soul = Math.floor(Number(jp.h5040501DragonSoul || 0));
        const hitIds = new Set(hookState?.actionContext?.targetIds ?? []);
        const targets = livingEnemies(hookState, unit.team).filter(e => hitIds.has(e.id));
        const cap = Math.floor(effectiveMaxHp(unit) * 0.50);
        const m5 = hasM5(unit);

        if (soul > 0 && targets.length) {
          const loss = Math.min(soul, cap);
          for (const t of targets) {
            if (!t.alive) continue;
            if (m5) {
              // M5: ignore shield directly on HP
              const oldHp = t.hp;
              const dmg = Math.min(oldHp, loss);
              t.hp = Math.max(0, oldHp - dmg);
              if (t.hp === 0) t.alive = false;
              if (Array.isArray(hookState?.events)) {
                hookState.events.push({
                  kind: 'damage', id: actionId,
                  harms: [{
                    aimId: t.id, srcId: unit.id, value: dmg, hpDamage: dmg, absorbed: 0,
                    critical: false, oldHp, hp: t.hp, oldShield: t.shield || 0, shield: t.shield || 0,
                    prompt: PROMPT.HARM_REAL, isStatusTick: true,
                  }],
                });
                if (oldHp > 0 && t.hp === 0) {
                  unit.kills = (unit.kills || 0) + 1;
                  hookState.events.push({ kind: 'death', id: actionId, srcId: unit.id, aimId: t.id, count: 1 });
                }
              }
            } else {
              dealBonusDamage(unit, t, loss, hookState, { actionId, isTrueDamage: true, prompt: PROMPT.HARM_REAL });
            }
          }
        }

        // M5: execute hit enemies below 25% HP
        if (m5) {
          for (const t of targets) {
            if (!t.alive) continue;
            if (t.hp / Math.max(1, effectiveMaxHp(t)) < 0.25) {
              const oldHp = t.hp;
              t.hp = 0;
              t.alive = false;
              unit.kills = (unit.kills || 0) + 1;
              if (Array.isArray(hookState?.events)) {
                hookState.events.push({
                  kind: 'damage', id: actionId,
                  harms: [{
                    aimId: t.id, srcId: unit.id, value: oldHp, hpDamage: oldHp, absorbed: 0,
                    critical: false, oldHp, hp: 0, oldShield: t.shield || 0, shield: t.shield || 0,
                    prompt: PROMPT.HARM_REAL, isStatusTick: true,
                  }],
                });
                hookState.events.push({ kind: 'death', id: actionId, srcId: unit.id, aimId: t.id, count: 1 });
              }
            }
          }
        }

        // Retention: M3 100%, Aw3 50%, base 0%
        if (hasM3(unit)) {
          // keep 100%
        } else if (hasAw3(unit)) {
          jp.h5040501DragonSoul = Math.floor(soul * 0.50);
        } else {
          jp.h5040501DragonSoul = 0;
        }
      }

      // M3: during 【龙魂不灭】, counter ultimate gives 【援护】 ally 50% chance to cast free ultimate (max 3/battle)
      if (wasCounter && hasM3(unit) && jp.h5040501UndyingUntilRound >= Number(hookState?.round ?? 1)) {
        const guarded = getGuardTarget(unit, hookState);
        if (guarded && guarded.id !== unit.id && readCounter(unit, 'h5040501-m3-ally-follow') < 3) {
          const roll = typeof hookState?.random === 'function' ? hookState.random() : 0.5;
          if (roll < 0.50) {
            bumpCounter(unit, 'h5040501-m3-ally-follow', 1);
            return { kind: 'extra-action', actorId: guarded.id, action: 'ultimate', reason: 'h5040501-m3-guard-follow' };
          }
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      const dead = payload?.unit;
      if (!dead) return false;
      if (dead.id === unit.id || dead.id === jp.h5040501GuardTargetId) {
        clearGuard(unit, hookState);
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, () => {
      if (!hasM5(unit)) jp.h5040501DragonSoul = 0;
      return null;
    }, {});

    return { ultimate: true };
  },

  'h5040501-tianji': ({ unit, state }) => {
    ensureDragonScaleHook(unit);
    const jp = proprietaryOf(unit);
    jp.h5040501TianjiDr = 0.60;
    jp.h5040501HealBaseline = Number(unit.healsReceived || 0);

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      if (!unit.alive) return false;
      const round = Number(payload?.round ?? 1);
      jp.h5040501TianjiDr = 0.60;
      syncTianjiDr(unit, hookState);
      grantShield(unit, effectiveMaxHp(unit) * 0.50, hookState, { rounds: 2 });
      if (round === 1) {
        addDragonScale(unit, 4);
        unit.buffs ??= [];
        upsertModifier(unit.buffs, {
          id: TJ_R1_DR_ID,
          statType: 'damage-reduction',
          magnitude: 0.60,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '2504050123',
        }, { maxStacks: 1, stacksToAdd: 1, round: 1 });
        for (const ally of livingTeam(hookState, unit.team)) {
          if (ally.id !== unit.id) addDragonScale(ally, 2);
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      if (payload?.target?.id !== unit.id || !unit.alive) return false;
      if (payload?.actionType !== 'ultimate' || payload?.harm?.dodged || payload?.harm?.isStatusTick) return false;
      jp.h5040501TianjiDr = Math.max(0, Number(jp.h5040501TianjiDr ?? 0.60) - 0.10);
      syncTianjiDr(unit, hookState);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      const actor = payload?.actor;
      const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;

      // Apply 【灰烬】 after Tianji
      if (actor?.id === unit.id && Number(payload?.skill?.id) === 2504050123) {
        for (const enemy of livingEnemies(hookState, unit.team)) {
          applyAsh(unit, enemy, hookState, actionId);
        }
      }

      // Ally ultimate -> +10% DR (cap 60%)
      if (actor?.team === unit.team && payload?.actionType === 'ultimate' && unit.alive) {
        jp.h5040501TianjiDr = Math.min(0.60, Number(jp.h5040501TianjiDr ?? 0) + 0.10);
        syncTianjiDr(unit, hookState);
      }

      // Cumulative 50% max-HP heal -> free Tianji (max 1/round)
      if (unit.alive) {
        const threshold = Math.max(1, Math.floor(effectiveMaxHp(unit) * 0.50));
        const received = Number(unit.healsReceived || 0);
        if (received - (jp.h5040501HealBaseline || 0) >= threshold) {
          jp.h5040501HealBaseline = received;
          const round = Number(hookState?.round ?? 1);
          const hKey = counterKey('h5040501-heal-tj', round, unit.id);
          if (readCounter(unit, hKey) < 1) {
            bumpCounter(unit, hKey, 1);
            return { kind: 'extra-action', actorId: unit.id, action: 'tianji', reason: 'h5040501-heal-tianji' };
          }
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload) => {
      if (payload?.unit) removeModifierById(payload.unit.debuffs, ASH_DEBUFF_ID, unit.id);
      return null;
    }, {});

    return { tianji: true };
  },

  'h5040501-awakening-1': ({ unit, state }) => {
    ensureDragonScaleHook(unit);
    if (state) applyGuard(unit, state);
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      if (Number(payload?.round) === 1 && !getGuardTarget(unit, hookState)) {
        applyGuard(unit, hookState);
      }
      return false;
    }, { oncePerBattle: true });
    return { awakening: 1 };
  },

  'h5040501-awakening-2': () => ({ awakening: 2 }),
  'h5040501-awakening-3': () => ({ awakening: 3 }),
  'h5040501-mastery-1': () => ({ mastery: 1 }),

  'h5040501-mastery-2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (!unit.alive) return false;
      const guarded = getGuardTarget(unit, state);
      if (guarded) grantShield(guarded, effectiveMaxHp(guarded) * 1.0, state, { rounds: 2 });
      return null;
    }, {});
    return { mastery: 2 };
  },

  'h5040501-mastery-3': () => ({ mastery: 3 }),

  'h5040501-mastery-4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (!unit.alive) return false;
      const guarded = getGuardTarget(unit, state);
      if (guarded) healUnit(unit, guarded, effectiveMaxHp(guarded) * 0.25, state);
      return null;
    }, {});
    return { mastery: 4 };
  },

  'h5040501-mastery-5': () => ({ mastery: 5 }),
};
