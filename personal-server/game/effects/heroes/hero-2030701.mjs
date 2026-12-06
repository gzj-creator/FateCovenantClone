/**
 * Hero 2030701 — 游铃 (Youling, Quality 50 SSR, Camp 2 古域, Profession 1 攻击)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (161 【暴走】, 162 【终极暴走】, 163 【回魂】, 164 【灵符】).
 */

import {
  BUFF_CHANGE_REASON,
  BUFF_SIGN,
  PROPRIETARY_HOOKS,
  addLayer,
  bumpCounter,
  consumeLayers,
  counterKey,
  dispelBuffs,
  dispelDebuffs,
  effectiveMaxHp,
  grantEnergy,
  hasSkill,
  healUnit,
  layerValue,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  proprietaryOf,
  provenBuffTid,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 2030701;
export const HERO_NAME = '游铃';

const LINGFU_LAYER = 'h2030701-lingfu';
const HUIHUN_LAYER = 'h2030701-huihun';
const DEBUFF_DR_ID = 'h2030701-debuff-dr';
const RAMPAGE_STATS_ID = 'h2030701-rampage-stats';
const ULT_RAMPAGE_PIERCE_ID = 'h2030701-ult-rampage-pierce';
const AW1_SELF_RESIST_ID = 'h2030701-aw1-self-resist';
const AW1_ALLY_RESIST_ID = 'h2030701-aw1-ally-resist';
const AW3_ULT_VULN_ID = 'h2030701-aw3-ult-vuln';
const MASTERY5_CRIT_ID = 'h2030701-mastery5-crit';

const DOT_TYPES = new Set(['poison', 'burn', 'bleed']);
const CONTROL_TYPES = new Set(['stun', 'freeze', 'silence', 'frightened', 'atonement-coffin', 'imprison', 'seal']);

function isDotDebuff(entry) {
  return Boolean(entry && (DOT_TYPES.has(entry.type) || entry.roundStartDamage));
}

function dispelDotDebuffs(target, maxCount, { events = null, actionId = 0 } = {}) {
  if (!target?.debuffs?.length || !(maxCount > 0)) return 0;
  let removed = 0;
  const buffChanges = [];
  for (let i = target.debuffs.length - 1; i >= 0 && removed < maxCount; i--) {
    const entry = target.debuffs[i];
    if (!isDotDebuff(entry) || entry.dispellable === false) continue;
    const stacks = Math.max(1, Number(entry.stacks ?? 1));
    const take = Math.min(stacks, maxCount - removed);
    if (take >= stacks) {
      target.debuffs.splice(i, 1);
    } else {
      entry.stacks = stacks - take;
    }
    removed += take;
    const tid = provenBuffTid(entry.type);
    if (tid) {
      buffChanges.push({
        aimId: target.id,
        tid,
        overlay: take,
        sign: BUFF_SIGN.REMOVE,
        casterId: Number(entry.source ?? 0) || 0,
        changeReason: BUFF_CHANGE_REASON.DISPEL,
        abilityId: 0,
      });
    }
  }
  if (buffChanges.length && Array.isArray(events)) {
    events.push({ kind: 'buff-change', id: actionId, buffs: buffChanges });
  }
  return removed;
}

function syncDebuffDr(unit, state) {
  if (!unit || !hasSkill(unit, '3203070111')) return;
  const totalLayers = (unit.debuffs ?? []).reduce((sum, d) => sum + Math.max(1, Number(d.stacks ?? 1)), 0);
  const capped = Math.min(5, totalLayers);
  if (capped > 0) {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: DEBUFF_DR_ID,
      statType: 'damage-reduction',
      magnitude: capped * 0.04,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3203070111',
    }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
  } else {
    removeModifierById(unit.buffs, DEBUFF_DR_ID, unit.id);
  }
}

function syncLingfuAura(unit, state) {
  if (!hasSkill(unit, '4203070161')) return;
  const active = Boolean(unit?.alive && layerValue(unit, LINGFU_LAYER) >= 1);
  const round = Number(state?.round ?? 1);
  for (const ally of state?.allUnits ?? []) {
    if (ally.team !== unit.team) continue;
    if (ally.id === unit.id) {
      if (active) {
        ally.buffs ??= [];
        upsertModifier(ally.buffs, {
          id: AW1_SELF_RESIST_ID,
          statType: 'status-resist',
          magnitude: 0.50,
          durationType: 'permanent',
          source: unit.id,
          sourceSkill: '4203070161',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      } else {
        removeModifierById(ally.buffs, AW1_SELF_RESIST_ID, unit.id);
      }
    } else if (active && ally.alive) {
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: AW1_ALLY_RESIST_ID,
        statType: 'status-resist',
        magnitude: 0.25,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '4203070161',
      }, { maxStacks: 1, stacksToAdd: 1, round });
    } else {
      removeModifierById(ally.buffs, AW1_ALLY_RESIST_ID, unit.id);
    }
  }
}

function recordDevour(unit, count, state) {
  if (!unit?.alive || !(count > 0)) return;
  const p = proprietaryOf(unit);
  p.h2030701TotalDevours = (p.h2030701TotalDevours || 0) + count;
  if (hasSkill(unit, '4203070161')) {
    grantEnergy(unit, 50 * count);
  }
  if (hasSkill(unit, '4203070163')) {
    const milestone = p.h2030701DevourMilestone || 0;
    const steps = Math.floor((p.h2030701TotalDevours - milestone) / 10);
    if (steps > 0) {
      p.h2030701DevourMilestone = milestone + steps * 10;
      p.h2030701NextUltVulnReady = true;
    }
  }
}

function triggerRampageEffects(unit, state, actionId) {
  if (!unit?.alive) return;
  let devoured = 0;
  for (const ally of livingTeam(state, unit.team)) {
    devoured += dispelDebuffs(ally, 2, { events: state?.events, actionId });
  }
  if (devoured > 0) recordDevour(unit, devoured, state);
  const missing = Math.max(0, unit.maxHp - unit.hp);
  if (missing > 0) {
    healUnit(unit, unit, missing, state, { actionId, applyHealBonuses: false });
  }
  grantEnergy(unit, 1000);
  unit.buffs ??= [];
  upsertModifier(unit.buffs, {
    id: RAMPAGE_STATS_ID,
    statModifiers: { 'attack-percent': 0.05, 'crit-damage': 0.25 },
    durationType: 'permanent',
    source: unit.id,
    sourceSkill: '3203070151',
  }, { maxStacks: 2, stacksToAdd: 1, round: Number(state?.round ?? 1) });
  syncDebuffDr(unit, state);
}

function enterRampage(unit, state, actionId) {
  const p = proprietaryOf(unit);
  if (p.h2030701Rampage || !unit?.alive) return;
  p.h2030701Rampage = true;
  triggerRampageEffects(unit, state, actionId);
}

function enterUltimateRampage(unit, state, actionId) {
  const p = proprietaryOf(unit);
  if (p.h2030701UltimateRampage || !unit?.alive) return;
  p.h2030701UltimateRampage = true;
  p.h2030701Rampage = true;
  unit.buffs ??= [];
  upsertModifier(unit.buffs, {
    id: ULT_RAMPAGE_PIERCE_ID,
    statType: 'ignore-defense',
    actionType: 'ultimate',
    magnitude: 0.25,
    durationType: 'permanent',
    source: unit.id,
    sourceSkill: '4203070162',
  }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
  triggerRampageEffects(unit, state, actionId);
}

function gainHuihun(unit, count, state, actionId) {
  if (!unit?.alive || !(count > 0)) return 0;
  const p = proprietaryOf(unit);
  const before = layerValue(unit, HUIHUN_LAYER);
  const after = addLayer(unit, HUIHUN_LAYER, count, {
    max: 50,
    perLayer: [
      { statType: 'damage-bonus', magnitude: 0.01 },
      { statType: 'crit-rate', magnitude: 0.01 },
    ],
  });
  const gained = Math.max(0, after - before);
  p.h2030701TotalHuihun = (p.h2030701TotalHuihun || 0) + count;
  if (gained > 0) {
    healUnit(unit, unit, effectiveMaxHp(unit) * 0.05 * gained, state, { actionId });
  }
  if (!p.h2030701Rampage && hasSkill(unit, '3203070151') && p.h2030701TotalHuihun >= 20) {
    enterRampage(unit, state, actionId);
  }
  if (!p.h2030701UltimateRampage && hasSkill(unit, '4203070162') && after >= 40) {
    enterUltimateRampage(unit, state, actionId);
  }
  return gained;
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2203070113',
    name: '铜钱雨落',
    type: 'Ultimate',
    description: '对前方列目标造成166%法术伤害，并吞噬自身最多4层减益效果，每成功吞噬1层减益效果获得1层{0}\\n处于{1}时：额外吞噬目标至多4层增益\\n处于{2}时：释放终结技时无视目标25%防御',
    ability: { tid: 2203070113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2203070113, type_des: 3, show_name: 602501266, skill_icon: 'Icon_Skill_youling_n1.png', text: 601501111, detail_text: 0 },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [{
      target: { targetType: 'enemy-column' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 1.66, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3203070111',
    name: '蹦蹦跳跳',
    type: 'Passive',
    description: '游铃每拥有1层减益效果，自身受到的所有伤害降低4%（最多降低20%）',
    ability: { tid: 3203070111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203070111, type_des: 2, show_name: 602501267, skill_icon: 'Icon_Skill_youling_b1.png', text: 601502311, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3203070131',
    name: '符纸飘飘',
    type: 'Passive',
    description: '战斗开始时获得20层{0}\\n释放终结技时，若自身减益效果不足4个，会吞噬{0}代为消耗',
    ability: { tid: 3203070131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203070131, type_des: 2, show_name: 602501269, skill_icon: 'Icon_Skill_youling_b3.png', text: 601502313, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3203070151',
    name: '无痛无感',
    type: 'Passive',
    description: '当满足以下条件之一时，游铃开启{0}状态：\\n累计获得20层{1}；\\n进入第2回合时',
    ability: { tid: 3203070151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203070151, type_des: 2, show_name: 602501271, skill_icon: 'Icon_Skill_youling_b5.png', text: 601502315, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4203070161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '战斗开始时额外获得10层{0}，每次触发吞噬时恢复自身50点能量；\\n游铃拥有至少1层{0}时，自身获得50%异常状态抗性和20%控制抵抗，队友获得25%异常状态抗性',
    ability: { tid: 4203070161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203070161, type_des: 4, show_name: 602501272, skill_icon: 'Icon_Skill_juexing.png', text: 601503189, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4203070162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每回合开始时游铃额外获得10层{0}，当{0}叠加至40层时，游铃开启{1}状态\\n队友被添加持续伤害效果时，游铃吞噬其1层持续伤害效果，并为其恢复3%最大生命值和50点能量（每个冒险者每回合最多触发3次）',
    ability: { tid: 4203070162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203070162, type_des: 4, show_name: 602501273, skill_icon: 'Icon_Skill_juexing.png', text: 601503190, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4203070163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '释放终结技时，游铃额外吞噬我方全体每人2层持续伤害效果；\\n每累计触发10次吞噬，下次终结技使目标受到的终结技伤害提升25%，受到3次终结技伤害后移除',
    ability: { tid: 4203070163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203070163, type_des: 4, show_name: 602501274, skill_icon: 'Icon_Skill_juexing.png', text: 601503191, detail_text: 0 },
    effectType: 'dispel',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '323070171',
    name: '敕令',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 323070171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323070171, type_des: 9, show_name: 6504076, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400306, detail_text: 0 },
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
    id: '323070172',
    name: '横扫',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 323070172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323070172, type_des: 9, show_name: 6504077, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400307, detail_text: 0 },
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
    id: '323070173',
    name: '棺眠',
    type: 'Mastery',
    description: '进入战斗后，无视防御提升5%和命中率提升10%',
    ability: { tid: 323070173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323070173, type_des: 9, show_name: 6504078, skill_icon: 'mastery_skill_gold_01.png', text: 604400308, detail_text: 0 },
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
          effect: { type: 'stat-modifier', statType: 'hit-rate', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '323070174',
    name: '符风',
    type: 'Mastery',
    description: '普攻/绝招时，额外附加5%的无视防御和5%的最终伤害',
    ability: { tid: 323070174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323070174, type_des: 9, show_name: 6504079, skill_icon: 'mastery_skill_gold_02.png', text: 604400309, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'timed', rounds: 1 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'timed', rounds: 1 },
        chance: 1,
      },
    ],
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
          effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true },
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
          effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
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
          effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true },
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
          effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '323070175',
    name: '扑袭',
    type: 'Mastery',
    description: '前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    ability: { tid: 323070175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323070175, type_des: 9, show_name: 6504080, skill_icon: 'mastery_skill_gold_03.png', text: 604400310, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.15, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.2, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    ],
    triggers: [
      {
        triggerType: 'on-ultimate-use',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 3,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.15, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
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
        maxTriggers: 3,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.2, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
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
    skillId: '2203070113',
    kind: 'h2030701-ultimate-devour',
    requires: ['对前方列目标造成166%法术伤害，并吞噬自身最多4层减益效果'],
    evidence: '对前方列目标造成166%法术伤害，并吞噬自身最多4层减益获得【回魂】；处于【暴走】时额外吞噬目标至多4层增益；处于【终极暴走】时终结技无视25%防御',
    config: {},
  },
  {
    skillId: '3203070111',
    kind: 'h2030701-debuff-dr',
    requires: ['游铃每拥有1层减益效果，自身受到的所有伤害降低4%（最多降低20%）'],
    evidence: '游铃每拥有1层减益效果，自身受到的所有伤害降低4%（最多降低20%）',
    config: {},
  },
  {
    skillId: '3203070131',
    kind: 'h2030701-lingfu',
    requires: ['战斗开始时获得20层', '若自身减益效果不足4个，会吞噬'],
    evidence: '战斗开始时获得20层【灵符】（每层使受终伤降低2%）；释放终结技时若自身减益不足4个则吞噬【灵符】代为消耗',
    config: {},
  },
  {
    skillId: '3203070151',
    kind: 'h2030701-rampage',
    requires: ['累计获得20层', '进入第2回合时'],
    evidence: '累计获得20层【回魂】或进入第2回合时开启【暴走】状态',
    config: {},
  },
  {
    skillId: '4203070161',
    kind: 'h2030701-aw1-lingfu',
    requires: ['战斗开始时额外获得10层', '每次触发吞噬时恢复自身50点能量'],
    evidence: '战斗开始额外获得10层【灵符】，每次触发吞噬回复50能量；拥有至少1层【灵符】时自身获得50%异常状态抗性和20%控制抵抗，队友获得25%异常状态抗性',
    config: {},
  },
  {
    skillId: '4203070162',
    kind: 'h2030701-aw2-ult-rampage',
    requires: ['每回合开始时游铃额外获得10层', '队友被添加持续伤害效果时，游铃吞噬其1层持续伤害效果'],
    evidence: '每回合开始额外获得10层【回魂】，40层时开启【终极暴走】；队友被添加持续伤害效果时吞噬1层并恢复3%最大生命和50能量（每人每回合限3次）',
    config: {},
  },
  {
    skillId: '4203070163',
    kind: 'h2030701-aw3-devour',
    requires: ['释放终结技时，游铃额外吞噬我方全体每人2层持续伤害效果', '每累计触发10次吞噬，下次终结技使目标受到的终结技伤害提升25%'],
    evidence: '释放终结技时额外吞噬我方全体每人2层持续伤害效果；每累计触发10次吞噬，下次终结技使目标受到的终结技伤害提升25%，受到3次终结技伤害后移除',
    config: {},
  },
  {
    skillId: '323070175',
    kind: 'h2030701-mastery5-first3-ult',
    requires: ['前3次释放终结技，额外附加15%的暴击率和20%暴击伤害'],
    evidence: '前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h2030701-ultimate-devour': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || Number(payload?.skill?.id) !== 2203070113 || !unit.alive) return false;
      const p = proprietaryOf(unit);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const round = Number(state?.round ?? 1);
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const hitEnemies = livingEnemies(state, unit.team).filter(e => !targetIds.size || targetIds.has(e.id));

      // Apply armed Aw3 ultimate vulnerability if it was ready before this cast.
      if (hasSkill(unit, '4203070163') && p.h2030701NextUltVulnReady) {
        p.h2030701NextUltVulnReady = false;
        for (const enemy of hitEnemies) {
          enemy.debuffs ??= [];
          upsertModifier(enemy.debuffs, {
            id: AW3_ULT_VULN_ID,
            statType: 'damage-reduction',
            actionType: 'ultimate',
            magnitude: -0.25,
            durationType: 'permanent',
            h2030701UltHitsLeft: 3,
            source: unit.id,
            sourceSkill: '4203070163',
          }, { maxStacks: 1, stacksToAdd: 1, round });
        }
      }

      // Devour up to 4 self debuffs; fall back to 【灵符】 if < 4.
      const debuffsDevoured = dispelDebuffs(unit, 4, { events: state?.events, actionId });
      let lingfuDevoured = 0;
      if (debuffsDevoured < 4 && hasSkill(unit, '3203070131')) {
        lingfuDevoured = consumeLayers(unit, LINGFU_LAYER, 4 - debuffsDevoured);
        if (lingfuDevoured > 0) syncLingfuAura(unit, state);
      }
      const selfDevoured = debuffsDevoured + lingfuDevoured;
      if (selfDevoured > 0) {
        recordDevour(unit, selfDevoured, state);
        gainHuihun(unit, selfDevoured, state, actionId);
      }

      // 【暴走】: devour up to 4 buffs from hit targets.
      if (p.h2030701Rampage) {
        let enemyBuffsDevoured = 0;
        for (const enemy of hitEnemies) {
          enemyBuffsDevoured += dispelBuffs(enemy, 4, { events: state?.events, actionId });
        }
        if (enemyBuffsDevoured > 0) recordDevour(unit, enemyBuffsDevoured, state);
      }

      // Aw3: also devour up to 2 DoT debuffs from each living ally.
      if (hasSkill(unit, '4203070163')) {
        let allyDotsDevoured = 0;
        for (const ally of livingTeam(state, unit.team)) {
          allyDotsDevoured += dispelDotDebuffs(ally, 2, { events: state?.events, actionId });
        }
        if (allyDotsDevoured > 0) recordDevour(unit, allyDotsDevoured, state);
      }

      syncDebuffDr(unit, state);
      return null;
    }, {});
    return { ultimateDevour: true };
  },

  'h2030701-debuff-dr': ({ unit }) => {
    const sync = (owner, payload, state) => {
      syncDebuffDr(unit, state);
      return null;
    };
    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, sync, {});
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, sync, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, sync, {});
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, sync, {});
    return { debuffDrPerLayer: 0.04, maxDr: 0.20 };
  },

  'h2030701-lingfu': ({ unit, state }) => {
    addLayer(unit, LINGFU_LAYER, 20, {
      perLayer: [{ statType: 'damage-reduction', magnitude: 0.02 }],
    });
    syncLingfuAura(unit, state);
    return { lingfuInitial: 20 };
  },

  'h2030701-rampage': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (!unit.alive) return false;
      const round = Number(payload?.round ?? state?.round ?? 1);
      if (round >= 2 && !proprietaryOf(unit).h2030701Rampage) {
        enterRampage(unit, state, 0);
        return null;
      }
      return false;
    }, {});
    return { rampageReady: true };
  },

  'h2030701-aw1-lingfu': ({ unit, state }) => {
    addLayer(unit, LINGFU_LAYER, 10, {
      perLayer: [{ statType: 'damage-reduction', magnitude: 0.02 }],
    });
    syncLingfuAura(unit, state);

    // 20% extra control resistance while holding >= 1 【灵符】.
    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload, hookState) => {
      if (!unit.alive || payload?.target?.id !== unit.id) return false;
      if (layerValue(unit, LINGFU_LAYER) < 1) return false;
      if (!CONTROL_TYPES.has(payload?.statusType)) return false;
      const rand = hookState?.random ? hookState.random() : 0.5;
      if (rand < 0.20 && Array.isArray(unit.debuffs)) {
        const idx = unit.debuffs.findIndex(d => d.type === payload.statusType);
        if (idx >= 0) unit.debuffs.splice(idx, 1);
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      if (payload?.unit?.id !== unit.id) return false;
      syncLingfuAura(unit, hookState);
      return null;
    }, {});

    return { aw1ExtraLingfu: 10, energyPerDevour: 50 };
  },

  'h2030701-aw2-ult-rampage': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (!unit.alive) return false;
      gainHuihun(unit, 10, state, 0);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload, state) => {
      const target = payload?.target;
      if (!unit.alive || !target?.alive || target.team !== unit.team || target.id === unit.id) return false;
      const isDot = DOT_TYPES.has(payload?.statusType) || Boolean(payload?.result?.roundStartDamage);
      if (!isDot) return false;

      const round = Number(state?.round ?? 1);
      const key = counterKey('h2030701-aw2-dot', round, target.id);
      if (readCounter(unit, key) >= 3) return false;

      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const removed = dispelDotDebuffs(target, 1, { events: state?.events, actionId });
      if (removed <= 0) return false;

      bumpCounter(unit, key, 1);
      recordDevour(unit, removed, state);
      healUnit(unit, target, effectiveMaxHp(target) * 0.03, state, { actionId });
      grantEnergy(target, 50);
      return null;
    }, {});

    return { aw2RoundHuihun: 10, aw2UltRampageAt: 40 };
  },

  'h2030701-aw3-devour': ({ unit }) => {
    // Decrement 【aw3-ult-vuln】 charges whenever the debuffed target takes ultimate damage.
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      const target = payload?.target;
      if (!target?.debuffs?.length || payload?.actionType !== 'ultimate' || payload?.harm?.dodged) return false;
      const entry = target.debuffs.find(d => d.id === AW3_ULT_VULN_ID && d.source === unit.id);
      if (!entry) return false;
      entry.h2030701UltHitsLeft = Math.max(0, Number(entry.h2030701UltHitsLeft ?? 3) - 1);
      if (entry.h2030701UltHitsLeft === 0) {
        removeModifierById(target.debuffs, AW3_ULT_VULN_ID, unit.id);
      }
      return null;
    }, {});
    return { aw3Devour: true };
  },

  'h2030701-mastery5-first3-ult': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: MASTERY5_CRIT_ID,
        actionType: 'ultimate',
        statModifiers: { 'crit-rate': 0.15, 'crit-damage': 0.20 },
        durationType: 'trigger-count',
        remainingTriggers: 1,
        trigger: 'ultimate',
        source: unit.id,
        sourceSkill: '323070175',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, { maxPerBattle: 3 });
    return { mastery5First3Ult: true };
  },
};
