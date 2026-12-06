/**
 * Hero 4010101 — 星之子 (Star Child, Quality 30 R, Camp 4, Warrior/Mage)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (4 【燃烧】).
 */

import {
  PROPRIETARY_HOOKS,
  applyControlOrDebuff,
  grantEnergy,
  hasSkill,
  livingEnemies,
  makeCatalogSkill,
  proprietaryOf,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 4010101;
export const HERO_NAME = '星之子';

function burnAttackRatio(unit) {
  if (hasSkill(unit, '4401010163')) return 0.32; // 0.20 * 1.60
  if (hasSkill(unit, '4401010162')) return 0.28; // 0.20 * 1.40
  return 0.20;
}

function ultBurnChance(unit) {
  if (hasSkill(unit, '4401010161')) return 1.0;
  if (hasSkill(unit, '3401010151')) return 0.85;
  return 0.55;
}

function syncStarfallBurnSkill(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h4010101UltPatched) return;
  prop.h4010101UltPatched = true;
  const chance = ultBurnChance(unit);
  const ratio = burnAttackRatio(unit);
  if (Array.isArray(unit.skills)) {
    unit.skills = unit.skills.map(skill => {
      if (!/^240101011[1-3]$/.test(String(skill.id))) return skill;
      const effects = (skill.implementation?.effects ?? []).map(entry => {
        if (entry?.effect?.statusType !== 'burn') return entry;
        return {
          ...entry,
          chance,
          effect: {
            ...entry.effect,
            roundStartDamage: { attackRatio: ratio },
          },
        };
      });
      return {
        ...skill,
        implementation: { ...skill.implementation, effects },
      };
    });
  }
}

function ensureBurnCritHook(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h4010101BurnCritRegistered) return;
  prop.h4010101BurnCritRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
    if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
    const targets = payload?.resolveTargets?.() ?? [];
    if (!targets.some(t => t?.alive && t.debuffs?.some(d => d.type === 'burn'))) return false;
    const bonus = hasSkill(unit, '3401010131') ? 0.45 : 0.30;
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h4010101-burn-crit',
      statType: 'crit-rate',
      actionType: 'ultimate',
      magnitude: bonus,
      durationType: 'timed',
      duration: 1,
      remainingRounds: 1,
      source: unit.id,
      sourceSkill: hasSkill(unit, '3401010131') ? '3401010131' : '3401010111',
    }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
    return null;
  }, {});

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
    if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
    removeModifierById(unit.buffs, 'h4010101-burn-crit', unit.id);
    return null;
  }, {});
}

function ensureBurnDamageBoostHook(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h4010101BurnBoostRegistered) return;
  prop.h4010101BurnBoostRegistered = true;
  syncStarfallBurnSkill(unit);

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
    const ratio = burnAttackRatio(unit);
    for (const enemy of livingEnemies(state, unit.team)) {
      for (const debuff of enemy.debuffs ?? []) {
        if (debuff.type === 'burn' && debuff.roundStartDamage) {
          debuff.roundStartDamage = {
            ...debuff.roundStartDamage,
            attackRatio: Math.max(Number(debuff.roundStartDamage.attackRatio ?? 0.2), ratio),
          };
        }
      }
    }
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2401010111',
    name: '群星坠落',
    type: 'Ultimate',
    description: '对敌方随机3个目标造成108%的魔法伤害，有55%概率对目标施加【燃烧】',
    ability: { tid: 2401010111, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2401010111, type_des: 3, show_name: 602500725, skill_icon: 'Icon_Skill_pake_n1.png', text: 601501090, detail_text: 0 },
    effectType: 'damage',
    targetType: 'random-count',
    energyCost: 1000,
    effects: [
      { targetGroup: 'starfall', target: { targetType: 'random-count', count: 3 }, effect: { type: 'damage', damageType: 'magical', multiplier: 1.08, canCrit: true }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 },
      { targetGroup: 'starfall', target: { targetType: 'random-count', count: 3 }, effect: { type: 'status', statusType: 'burn', maxStacks: 99, roundStartDamage: { attackRatio: 0.2 } }, duration: { durationType: 'timed', rounds: 2 }, chance: 0.55 },
    ],
  }),
  makeCatalogSkill({
    id: '2401010112',
    name: '群星坠落',
    type: 'Ultimate',
    description: '对敌方随机3个目标造成114%的魔法伤害，有55%概率对目标施加【燃烧】',
    ability: { tid: 2401010112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2401010112, type_des: 3, show_name: 602500726, skill_icon: 'Icon_Skill_pake_n1.png', text: 601501091, detail_text: 0 },
    effectType: 'damage',
    targetType: 'random-count',
    energyCost: 1000,
    effects: [
      { targetGroup: 'starfall', target: { targetType: 'random-count', count: 3 }, effect: { type: 'damage', damageType: 'magical', multiplier: 1.14, canCrit: true }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 },
      { targetGroup: 'starfall', target: { targetType: 'random-count', count: 3 }, effect: { type: 'status', statusType: 'burn', maxStacks: 99, roundStartDamage: { attackRatio: 0.2 } }, duration: { durationType: 'timed', rounds: 2 }, chance: 0.55 },
    ],
  }),
  makeCatalogSkill({
    id: '2401010113',
    name: '群星坠落',
    type: 'Ultimate',
    description: '对敌方随机3个目标造成127%的魔法伤害，有55%概率对目标施加【燃烧】',
    ability: { tid: 2401010113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2401010113, type_des: 3, show_name: 602500727, skill_icon: 'Icon_Skill_pake_n1.png', text: 601501092, detail_text: 0 },
    effectType: 'damage',
    targetType: 'random-count',
    energyCost: 1000,
    effects: [
      { targetGroup: 'starfall', target: { targetType: 'random-count', count: 3 }, effect: { type: 'damage', damageType: 'magical', multiplier: 1.27, canCrit: true }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 },
      { targetGroup: 'starfall', target: { targetType: 'random-count', count: 3 }, effect: { type: 'status', statusType: 'burn', maxStacks: 99, roundStartDamage: { attackRatio: 0.2 } }, duration: { durationType: 'timed', rounds: 2 }, chance: 0.55 },
    ],
  }),
  makeCatalogSkill({
    id: '3401010111',
    name: '陨星助燃',
    type: 'Passive',
    description: '终结技对【燃烧】目标的最终暴击率提升30%',
    ability: { tid: 3401010111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3401010111, type_des: 2, show_name: 602500994, skill_icon: 'Icon_Skill_pake_b1.png', text: 601502260, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3401010131',
    name: '灵动迅捷',
    type: 'Passive',
    description: '攻击目标生命百分比越低，造成的最终伤害越高，最高可提升30%最终伤害加成；终结技对【燃烧】目标的最终暴击率从30%提升至45%',
    ability: { tid: 3401010131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3401010131, type_des: 2, show_name: 602500996, skill_icon: 'Icon_Skill_pake_b3.png', text: 601502262, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3401010151',
    name: '辰星之力',
    type: 'Passive',
    description: '异常状态命中提升20%；终结技的【燃烧】概率提升至85%',
    ability: { tid: 3401010151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3401010151, type_des: 2, show_name: 602500998, skill_icon: 'Icon_Skill_pake_b5.png', text: 601502264, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4401010161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '星之子的减能抵抗增加25%，终结技100%概率造成【燃烧】',
    ability: { tid: 4401010161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4401010161, type_des: 4, show_name: 602501159, skill_icon: 'Icon_Skill_juexing.png', text: 601503156, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4401010162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '释放终结技时，【燃烧】伤害提升40%',
    ability: { tid: 4401010162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4401010162, type_des: 4, show_name: 602501160, skill_icon: 'Icon_Skill_juexing.png', text: 601503157, detail_text: 0 },
    effectType: 'status',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4401010163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '释放终结技时，【燃烧】伤害提升60%；【燃烧】状态下的敌人对星之子造成的最终伤害减少25%',
    ability: { tid: 4401010163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4401010163, type_des: 4, show_name: 602501161, skill_icon: 'Icon_Skill_juexing.png', text: 601503158, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '341010171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 341010171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 341010171, type_des: 9, show_name: 6503356, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400256, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 }],
  }),
  makeCatalogSkill({
    id: '341010172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 341010172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 341010172, type_des: 9, show_name: 6503357, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400257, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 }],
  }),
  makeCatalogSkill({
    id: '341010173',
    name: '直击要害',
    type: 'Mastery',
    description: '进入战斗后，暴击率提升5%和暴击伤害加成提升10%',
    ability: { tid: 341010173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 341010173, type_des: 9, show_name: 6503358, skill_icon: 'mastery_skill_red_01.png', text: 604400258, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 },
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 },
    ],
  }),
  makeCatalogSkill({
    id: '341010174',
    name: '永续熔星',
    type: 'Mastery',
    description: '普攻/绝招后，30%概率给目标额外附加1层【燃烧】，持续2回合',
    ability: { tid: 341010174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 341010174, type_des: 9, show_name: 6503359, skill_icon: 'mastery_skill_red_02.png', text: 604400259, detail_text: 0 },
    effectType: 'status',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '341010175',
    name: '众星清算',
    type: 'Mastery',
    description: '释放终结技时，额外附加10%暴击率和15%暴击伤害',
    ability: { tid: 341010175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 341010175, type_des: 9, show_name: 6503360, skill_icon: 'mastery_skill_red_03.png', text: 604400260, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-ultimate-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-ultimate-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, chance: 1 }, priority: 0, chance: 1 },
    ],
  }),
];

export const RULES = [
  {
    skillId: '3401010111',
    kind: 'h4010101-burn-crit',
    requires: ['目标的最终暴击率提升30%'],
    evidence: '终结技对【燃烧】目标的最终暴击率提升30%',
    config: { critRate: 0.30 },
  },
  {
    skillId: '3401010131',
    kind: 'h4010101-agile-burn',
    requires: ['攻击目标生命百分比越低，造成的最终伤害越高，最高可提升30%最终伤害加成', '目标的最终暴击率从30%提升至45%'],
    evidence: '攻击目标生命百分比越低，造成的最终伤害越高，最高可提升30%最终伤害加成；终结技对【燃烧】目标的最终暴击率从30%提升至45%',
    config: { maxLowHpBonus: 0.30, burnCritRate: 0.45 },
  },
  {
    skillId: '3401010151',
    kind: 'h4010101-star-power',
    requires: ['异常状态命中提升20%', '概率提升至85%'],
    evidence: '异常状态命中提升20%；终结技的【燃烧】概率提升至85%',
    config: { statusHit: 0.20, burnChance: 0.85 },
  },
  {
    skillId: '4401010161',
    kind: 'h4010101-awake-resist-burn',
    requires: ['星之子的减能抵抗增加25%，终结技100%概率造成'],
    evidence: '星之子的减能抵抗增加25%，终结技100%概率造成【燃烧】',
    config: { energyLossResist: 0.25, burnChance: 1.0 },
  },
  {
    skillId: '4401010162',
    kind: 'h4010101-awake-burn-boost',
    requires: ['释放终结技时，', '伤害提升40%'],
    evidence: '释放终结技时，【燃烧】伤害提升40%',
    config: { burnDmgBoost: 0.40 },
  },
  {
    skillId: '4401010163',
    kind: 'h4010101-awake-burn-tier3',
    requires: ['伤害提升60%', '状态下的敌人对星之子造成的最终伤害减少25%'],
    evidence: '释放终结技时，【燃烧】伤害提升60%；【燃烧】状态下的敌人对星之子造成的最终伤害减少25%',
    config: { burnDmgBoost: 0.60, burnEnemyDr: 0.25 },
  },
  {
    skillId: '341010174',
    kind: 'h4010101-mastery4-attack-burn',
    requires: ['普攻/绝招后，30%概率给目标额外附加1层'],
    evidence: '普攻/绝招后，30%概率给目标额外附加1层【燃烧】，持续2回合',
    config: { chance: 0.30, rounds: 2 },
  },
  {
    skillId: '341010175',
    kind: 'h4010101-mastery5-ult-crit',
    requires: ['释放终结技时，额外附加10%暴击率和15%暴击伤害'],
    evidence: '释放终结技时，额外附加10%暴击率和15%暴击伤害',
    config: { critRate: 0.10, critDamage: 0.15, replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h4010101-burn-crit': ({ unit }) => {
    ensureBurnCritHook(unit);
    return { burnCritRate: hasSkill(unit, '3401010131') ? 0.45 : 0.30 };
  },

  'h4010101-agile-burn': ({ unit }) => {
    ensureBurnCritHook(unit);

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id) return false;
      const targets = (payload?.resolveTargets?.() ?? []).filter(t => t?.alive && t.team !== unit.team);
      if (!targets.length) return false;
      const avgMissing = targets.reduce((sum, t) => sum + Math.max(0, 1 - t.hp / Math.max(1, t.maxHp)), 0) / targets.length;
      const bonus = Math.min(0.30, 0.30 * avgMissing);
      if (!(bonus > 0)) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h4010101-low-hp-dmg',
        statType: 'damage-bonus',
        magnitude: bonus,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '3401010131',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id) return false;
      removeModifierById(unit.buffs, 'h4010101-low-hp-dmg', unit.id);
      return null;
    }, {});
    return { maxLowHpBonus: 0.30, burnCritRate: 0.45 };
  },

  'h4010101-star-power': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h4010101-status-hit',
      statType: 'status-hit',
      magnitude: 0.20,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3401010151',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    syncStarfallBurnSkill(unit);
    return { statusHit: 0.20, burnChance: ultBurnChance(unit) };
  },

  'h4010101-awake-resist-burn': ({ unit }) => {
    syncStarfallBurnSkill(unit);
    const prop = proprietaryOf(unit);
    prop.h4010101LastEnergy = Number(unit.energy || 0);

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload) => {
      if (payload?.actor?.id !== unit.id) {
        prop.h4010101LastEnergy = Number(unit.energy || 0);
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id === unit.id) {
        prop.h4010101LastEnergy = Number(unit.energy || 0);
        return false;
      }
      const before = Number(prop.h4010101LastEnergy ?? unit.energy ?? 0);
      const after = Number(unit.energy || 0);
      if (after < before && unit.alive) {
        const refund = Math.floor((before - after) * 0.25);
        if (refund > 0) grantEnergy(unit, refund);
      }
      prop.h4010101LastEnergy = Number(unit.energy || 0);
      return null;
    }, {});
    return { energyLossResist: 0.25, burnChance: 1.0 };
  },

  'h4010101-awake-burn-boost': ({ unit }) => {
    ensureBurnDamageBoostHook(unit);
    return { burnAttackRatio: burnAttackRatio(unit) };
  },

  'h4010101-awake-burn-tier3': ({ unit }) => {
    ensureBurnDamageBoostHook(unit);

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (!unit.alive || !payload?.actor || payload.actor.team === unit.team) return false;
      if (!payload.actor.debuffs?.some(d => d.type === 'burn')) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h4010101-burn-enemy-dr',
        statType: 'damage-reduction',
        magnitude: 0.25,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '4401010163',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, () => {
      removeModifierById(unit.buffs, 'h4010101-burn-enemy-dr', unit.id);
      return null;
    }, {});
    return { burnAttackRatio: 0.32, burnEnemyDr: 0.25 };
  },

  'h4010101-mastery4-attack-burn': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      if (!targetIds.size) return false;
      const round = Number(state?.round ?? 1);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const ratio = burnAttackRatio(unit);
      for (const target of livingEnemies(state, unit.team)) {
        if (!targetIds.has(target.id)) continue;
        if ((state?.random ? state.random() : 0.5) >= 0.30) continue;
        applyControlOrDebuff(unit, target, {
          id: `h4010101-burn-${unit.id}`,
          type: 'burn',
          statusType: 'burn',
          duration: 2,
          maxStacks: 99,
          stacks: 1,
          roundStartDamage: { attackRatio: ratio },
          round,
          events: state?.events,
          actionId,
          abilityId: 341010174,
        });
      }
      return null;
    }, {});
    return { attackBurnChance: 0.30 };
  },

  'h4010101-mastery5-ult-crit': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h4010101-m5-ult-crit',
        statModifiers: { 'crit-rate': 0.10, 'crit-damage': 0.15 },
        actionType: 'ultimate',
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '341010175',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, 'h4010101-m5-ult-crit', unit.id);
      return null;
    }, {});
    return { mastery5UltCrit: true };
  },
};
