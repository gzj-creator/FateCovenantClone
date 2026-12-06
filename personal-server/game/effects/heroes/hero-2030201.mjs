/**
 * Hero 2030201 — 龙之澜 (Longzhilan, Quality 50 SSR, Camp 2 古域, Profession 2 冲锋)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (6 【祈福】, 33 【扰乱】, 156 【龙腾】).
 */

import {
  PROPRIETARY_HOOKS,
  byLoc,
  grantEnergy,
  hasModifier,
  hasSkill,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  proprietaryOf,
  reduceEnergy,
  registerHook,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 2030201;
export const HERO_NAME = '龙之澜';

const RAOLUAN_ID = 'h2030201-raoluan';
const CHARGER_PIERCE_ID = 'h2030201-charger-pierce';
const LONGTENG_ID = 'h2030201-longteng';
const LONGTENG_CDMG_ID = 'h2030201-longteng-cdmg';
const MASTERY5_VULN_ID = 'h2030201-mastery5-vuln';

const GUYU_CAMP = 2;
const CHARGER_PROFESSION = 2;

function enrichPrayerBuff(unit, target) {
  if (!target?.buffs?.length) return;
  const hasDmg = hasSkill(unit, '3203020111');
  const hasDr = hasSkill(unit, '4203020161');
  if (!hasDmg && !hasDr) return;
  for (const buff of target.buffs) {
    if (buff.type !== 'prayer' || buff.source !== unit.id) continue;
    buff.statModifiers = {
      ...(buff.statModifiers ?? {}),
      ...(hasDmg ? { 'damage-bonus': 0.15 } : {}),
      ...(hasDr ? { 'damage-reduction': 0.10 } : {}),
    };
  }
}

function applyLongteng(unit, state) {
  if (!unit?.alive) return;
  const round = Number(state?.round ?? 1);
  const p = proprietaryOf(unit);
  p.h2030201LongtengActive = true;
  p.h2030201LongtengUltUsed = false;
  for (const ally of livingTeam(state, unit.team)) {
    ally.buffs ??= [];
    const bonus = Number(ally.camp) === GUYU_CAMP ? 0.40 : 0.20;
    upsertModifier(ally.buffs, {
      id: LONGTENG_ID,
      statType: 'damage-bonus',
      actionType: 'ultimate',
      magnitude: bonus,
      durationType: 'timed',
      duration: 1,
      remainingRounds: 1,
      source: unit.id,
      sourceSkill: '6203020109',
    }, { maxStacks: 1, stacksToAdd: 1, round });
  }
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2203020113',
    name: '明月潮生',
    type: 'Ultimate',
    description: '对敌方全体目标造成83%的魔法伤害，并使我方全体获得{0}',
    ability: { tid: 2203020113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2203020113, type_des: 3, show_name: 602500660, skill_icon: 'Icon_Skill_lan_n1.png', text: 601501027, detail_text: 0, feature: [6] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [
      {
        target: { targetType: 'all-enemies' },
        effect: { type: 'damage', damageType: 'magical', multiplier: 0.83 },
      },
      {
        includeInActionTargets: false,
        target: { targetType: 'all-allies' },
        effect: { type: 'status', statusType: 'prayer', unique: true, roundEndEnergy: 100 },
        duration: { durationType: 'timed', rounds: 2 },
      },
    ],
  }),
  makeCatalogSkill({
    id: '3203020111',
    name: '祭礼赐福',
    type: 'Passive',
    description: '{0}额外增加15%的最终伤害加成',
    ability: { tid: 3203020111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203020111, type_des: 2, show_name: 602500799, skill_icon: 'Icon_Skill_lan_b1.png', text: 601502075, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '3203020131',
    name: '龙威浩荡',
    type: 'Passive',
    description: '战斗开始时，使敌方全体获得{0}',
    ability: { tid: 3203020131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203020131, type_des: 2, show_name: 602500801, skill_icon: 'Icon_Skill_lan_b3.png', text: 601502077, detail_text: 0 },
    effectType: 'status',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '3203020151',
    name: '云起龙骧',
    type: 'Passive',
    description: '敌方每次释放终结技前，为自身和我方能量最高的单位回复75点能量值',
    ability: { tid: 3203020151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3203020151, type_des: 2, show_name: 602500803, skill_icon: 'Icon_Skill_lan_b5.png', text: 601502079, detail_text: 0 },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4203020161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}状态下受到最终伤害减免10%',
    ability: { tid: 4203020161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203020161, type_des: 4, show_name: 602501048, skill_icon: 'Icon_Skill_juexing.png', text: 601503048, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4203020162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '我方全体冲锋冒险者获得5%无视防御；{0}还会使敌方减能命中降低35%',
    ability: { tid: 4203020162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203020162, type_des: 4, show_name: 602501049, skill_icon: 'Icon_Skill_juexing.png', text: 601503049, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4203020163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}还会使敌方减能命中降低65%、最终伤害加成降低10%',
    ability: { tid: 4203020163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4203020163, type_des: 4, show_name: 602501050, skill_icon: 'Icon_Skill_juexing.png', text: 601503050, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '323020171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 323020171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323020171, type_des: 9, show_name: 6503176, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400076, detail_text: 0 },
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
    id: '323020172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 323020172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323020172, type_des: 9, show_name: 6503177, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400077, detail_text: 0 },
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
    id: '323020173',
    name: '弱点洞悉',
    type: 'Mastery',
    description: '进入战斗后，无视防御提升5%和命中率提升10%',
    ability: { tid: 323020173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323020173, type_des: 9, show_name: 6503178, skill_icon: 'mastery_skill_blue_01.png', text: 604400078, detail_text: 0 },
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
    id: '323020174',
    name: '鼓舞人心',
    type: 'Mastery',
    description: '普攻/绝招后，30%概率为友方能量最低单位恢复100能量',
    ability: { tid: 323020174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323020174, type_des: 9, show_name: 6503179, skill_icon: 'mastery_skill_blue_02.png', text: 604400079, detail_text: 0 },
    effectType: 'energy',
    targetType: 'lowest-hp-ally',
    effects: [{
      target: { targetType: 'lowest-hp-ally' },
      effect: { type: 'energy', energyType: 'gain', magnitude: 100 },
      duration: { durationType: 'instant', rounds: 0 },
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
          target: { targetType: 'lowest-hp-ally' },
          effect: { type: 'energy', energyType: 'gain', magnitude: 100 },
          duration: { durationType: 'instant', rounds: 0 },
          chance: 1,
        },
        priority: 0,
        chance: 0.3,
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
          target: { targetType: 'lowest-hp-ally' },
          effect: { type: 'energy', energyType: 'gain', magnitude: 100 },
          duration: { durationType: 'instant', rounds: 0 },
          chance: 1,
        },
        priority: 0,
        chance: 0.3,
      },
    ],
  }),
  makeCatalogSkill({
    id: '323020175',
    name: '滔天巨浪',
    type: 'Mastery',
    description: '释放终结技时，额外使目标受到伤害增加5%，持续2回合',
    ability: { tid: 323020175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 323020175, type_des: 9, show_name: 6503180, skill_icon: 'mastery_skill_blue_03.png', text: 604400080, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'single',
    effects: [{
      target: { targetType: 'single' },
      effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: -0.05, isPercentage: true },
      duration: { durationType: 'timed', rounds: 2 },
      chance: 1,
    }],
    triggers: [{
      triggerType: 'on-ultimate-use',
      condition: null,
      conditionKey: null,
      cooldown: 0,
      maxTriggers: 0,
      oncePerBattle: false,
      oncePerRound: false,
      effect: {
        target: { targetType: 'single' },
        effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: -0.05, isPercentage: true },
        duration: { durationType: 'timed', rounds: 2 },
        chance: 1,
      },
      priority: 0,
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '6203020109',
    name: '澜_稀有_总挂载',
    type: 'Passive',
    description: '战斗开始时或每当敌方冒险者死亡时，为我方全体施加{0}，持续1回合\\n且若己方冒险者在{0}期间释放过终结技，则{0}结束时将使我方全体暴击伤害提升5%，古域阵营单位翻倍，至多叠加3层',
    ability: { tid: 6203020109, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 6203020109, type_des: 3, show_name: 602501263, skill_icon: 'Icon_Skill_lan_n1.png', text: 601600025, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
    effects: [
      {
        target: { targetType: 'all-allies' },
        effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'timed', rounds: 1 },
        chance: 1,
      },
      {
        target: { targetType: 'all-allies' },
        effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.05, isPercentage: true, maxStacks: 3 },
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
          target: { targetType: 'all-allies' },
          effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
      {
        triggerType: 'on-kill',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'all-allies' },
          effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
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
          target: { targetType: 'all-allies' },
          effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.05, isPercentage: true, maxStacks: 3 },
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
    skillId: '3203020111',
    kind: 'h2030201-prayer-upgrade',
    requires: ['额外增加15%的最终伤害加成'],
    evidence: '【祈福】额外增加15%的最终伤害加成',
    config: {},
  },
  {
    skillId: '4203020161',
    kind: 'h2030201-prayer-upgrade',
    requires: ['状态下受到最终伤害减免10%'],
    evidence: '【祈福】状态下受到最终伤害减免10%',
    config: {},
  },
  {
    skillId: '3203020131',
    kind: 'h2030201-disrupt',
    requires: ['战斗开始时，使敌方全体获得'],
    evidence: '战斗开始时，使敌方全体获得【扰乱】（被扰乱的目标每次释放终结技时，其他敌方单位能量下降125点，持续2回合）',
    config: {},
  },
  {
    skillId: '3203020151',
    kind: 'h2030201-enemy-ult-energy',
    requires: ['敌方每次释放终结技前，为自身和我方能量最高的单位回复75点能量值'],
    evidence: '敌方每次释放终结技前，为自身和我方能量最高的单位回复75点能量值',
    config: {},
  },
  {
    skillId: '4203020162',
    kind: 'h2030201-aw2-charger',
    requires: ['我方全体冲锋冒险者获得5%无视防御', '还会使敌方减能命中降低35%'],
    evidence: '我方全体冲锋冒险者获得5%无视防御；【扰乱】还会使敌方减能命中降低35%',
    config: {},
  },
  {
    skillId: '4203020163',
    kind: 'h2030201-aw3-disrupt',
    requires: ['还会使敌方减能命中降低65%、最终伤害加成降低10%'],
    evidence: '【扰乱】还会使敌方减能命中降低65%、最终伤害加成降低10%',
    config: {},
  },
  {
    skillId: '323020174',
    kind: 'h2030201-mastery4-lowest-energy',
    requires: ['普攻/绝招后，30%概率为友方能量最低单位恢复100能量'],
    evidence: '普攻/绝招后，30%概率为友方能量最低单位恢复100能量',
    config: { replaceTriggers: true },
  },
  {
    skillId: '323020175',
    kind: 'h2030201-mastery5-vuln',
    requires: ['释放终结技时，额外使目标受到伤害增加5%，持续2回合'],
    evidence: '释放终结技时，额外使目标受到伤害增加5%，持续2回合',
    config: { replaceTriggers: true },
  },
  {
    skillId: '6203020109',
    kind: 'h2030201-rare-longteng',
    requires: ['战斗开始时或每当敌方冒险者死亡时，为我方全体施加', '古域阵营单位翻倍，至多叠加3层'],
    evidence: '战斗开始时或每当敌方冒险者死亡时，为我方全体施加【龙腾】，持续1回合；若己方冒险者在【龙腾】期间释放过终结技，则【龙腾】结束时使我方全体暴击伤害提升5%（古域翻倍），至多叠加3层',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h2030201-prayer-upgrade': ({ unit }) => {
    const p = proprietaryOf(unit);
    if (p.h2030201PrayerHooked) return { prayerUpgrade: true };
    p.h2030201PrayerHooked = true;

    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.statusType !== 'prayer') return false;
      enrichPrayerBuff(unit, payload.target);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || Number(payload?.skill?.id) !== 2203020113) return false;
      for (const ally of livingTeam(state, unit.team)) enrichPrayerBuff(unit, ally);
      return null;
    }, {});

    return { prayerUpgrade: true };
  },

  'h2030201-disrupt': ({ unit, state }) => {
    const hasAw2 = hasSkill(unit, '4203020162');
    const hasAw3 = hasSkill(unit, '4203020163');
    const energyDrainMissRate = hasAw3 ? 0.65 : hasAw2 ? 0.35 : 0;

    for (const enemy of livingEnemies(state, unit.team)) {
      enemy.debuffs ??= [];
      upsertModifier(enemy.debuffs, {
        id: RAOLUAN_ID,
        type: RAOLUAN_ID,
        durationType: 'timed',
        duration: 2,
        remainingRounds: 2,
        energyDrainMissRate,
        ...(hasAw3 ? { statModifiers: { 'damage-bonus': -0.10 } } : {}),
        source: unit.id,
        sourceSkill: '3203020131',
      }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    }

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
      const actor = payload?.actor;
      if (!actor?.alive || actor.team === unit.team || payload?.actionType !== 'ultimate') return false;
      if (!hasModifier(actor.debuffs, RAOLUAN_ID)) return false;
      for (const otherEnemy of livingTeam(hookState, actor.team)) {
        if (otherEnemy.id === actor.id) continue;
        reduceEnergy(otherEnemy, 125);
      }
      return null;
    }, {});

    return { disrupt: true, energyDrainMissRate };
  },

  'h2030201-enemy-ult-energy': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (!unit.alive) return false;
      if (!payload?.actor || payload.actor.team === unit.team || payload?.actionType !== 'ultimate') return false;
      grantEnergy(unit, 75);
      const otherAllies = livingTeam(state, unit.team).filter(a => a.id !== unit.id);
      if (otherAllies.length) {
        otherAllies.sort((a, b) => (Number(b.energy || 0) - Number(a.energy || 0)) || byLoc(a, b));
        grantEnergy(otherAllies[0], 75);
      }
      return null;
    }, {});
    return { enemyUltEnergy: 75 };
  },

  'h2030201-aw2-charger': ({ unit, state }) => {
    for (const ally of livingTeam(state, unit.team)) {
      if (Number(ally.profession) !== CHARGER_PROFESSION) continue;
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: CHARGER_PIERCE_ID,
        statType: 'ignore-defense',
        magnitude: 0.05,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '4203020162',
      }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    }
    return { chargerIgnoreDefense: 0.05 };
  },

  'h2030201-aw3-disrupt': () => ({ disruptEnhanced: true }),

  'h2030201-mastery4-lowest-energy': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      if (!unit.alive) return false;
      const rand = state?.random ? state.random() : 0.5;
      if (rand >= 0.30) return null;
      const allies = livingTeam(state, unit.team);
      if (!allies.length) return null;
      allies.sort((a, b) => (Number(a.energy || 0) - Number(b.energy || 0)) || byLoc(a, b));
      grantEnergy(allies[0], 100);
      return null;
    }, {});
    return { mastery4LowestEnergy: 100 };
  },

  'h2030201-mastery5-vuln': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const round = Number(state?.round ?? 1);
      for (const enemy of livingEnemies(state, unit.team)) {
        if (targetIds.size && !targetIds.has(enemy.id)) continue;
        enemy.debuffs ??= [];
        upsertModifier(enemy.debuffs, {
          id: MASTERY5_VULN_ID,
          statType: 'damage-reduction',
          magnitude: -0.05,
          durationType: 'timed',
          duration: 2,
          remainingRounds: 2,
          source: unit.id,
          sourceSkill: '323020175',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }
      return null;
    }, {});
    return { mastery5Vuln: 0.05 };
  },

  'h2030201-rare-longteng': ({ unit, state }) => {
    applyLongteng(unit, state);

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      if (!unit.alive || !payload?.unit || payload.unit.team === unit.team) return false;
      applyLongteng(unit, hookState);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload) => {
      const actor = payload?.actor;
      if (!actor?.alive || actor.team !== unit.team || payload?.actionType !== 'ultimate') return false;
      if (hasModifier(actor.buffs, LONGTENG_ID)) {
        proprietaryOf(unit).h2030201LongtengUltUsed = true;
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      const p = proprietaryOf(unit);
      if (!p.h2030201LongtengActive) return false;
      const usedUlt = Boolean(p.h2030201LongtengUltUsed);
      p.h2030201LongtengActive = false;
      p.h2030201LongtengUltUsed = false;
      if (usedUlt) {
        const round = Number(hookState?.round ?? 1);
        for (const ally of livingTeam(hookState, unit.team)) {
          ally.buffs ??= [];
          const cdmg = Number(ally.camp) === GUYU_CAMP ? 0.10 : 0.05;
          upsertModifier(ally.buffs, {
            id: LONGTENG_CDMG_ID,
            statType: 'crit-damage',
            magnitude: cdmg,
            durationType: 'permanent',
            source: unit.id,
            sourceSkill: '6203020109',
          }, { maxStacks: 3, stacksToAdd: 1, round });
        }
      }
      return null;
    }, {});

    return { rareLongteng: true };
  },
};
