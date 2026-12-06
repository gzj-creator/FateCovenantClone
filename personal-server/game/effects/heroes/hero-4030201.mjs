/**
 * Hero 4030201 — 赫拉 (Hera, Quality 50 SSR)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (47 【沉默】).
 */

import {
  PROPRIETARY_HOOKS,
  applyControlOrDebuff,
  bumpCounter,
  canReceiveHeal,
  counterKey,
  dealBonusDamage,
  effectiveMaxHp,
  grantEnergy,
  hasSkill,
  healUnit,
  livingEnemies,
  makeCatalogSkill,
  pickRandom,
  proprietaryOf,
  readCounter,
  reduceEnergy,
  registerHook,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 4030201;
export const HERO_NAME = '赫拉';

const EDICT_SILENCE_ID = 'h4030201-edict-silence';
const MASTERY5_ENERGY_DEBUFF_ID = 'h4030201-mastery5-energy-debuff';

function ensureDivineGuardHook(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h4030201GuardRegistered) return;
  prop.h4030201GuardRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
    if (!unit.alive) return false;
    if (payload?.target?.id !== unit.id) return false;
    if (payload?.actionType !== 'attack') return false;
    if (payload?.harm?.dodged || payload?.harm?.isStatusTick) return false;
    if (!hasSkill(unit, '3403020111')) return false;

    const round = Number(state?.round ?? 1);
    const key = counterKey('h4030201-guard', round, unit.id);
    if (readCounter(unit, key) >= 4) return false;

    const rand = state?.random ?? Math.random;
    if (rand() >= 0.80) return false;

    bumpCounter(unit, key, 1);
    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    const healAllowed = canReceiveHeal(unit);
    healUnit(unit, unit, effectiveMaxHp(unit) * 0.06, state, { actionId });
    // 3403020131 烈日之怒: 受到普攻/绝招时，若成功触发生命回复，则额外回复100点能量
    if (healAllowed && hasSkill(unit, '3403020131')) {
      grantEnergy(unit, 100, { respectBonus: true });
    }
    return null;
  }, {});
}

function ensureDivineEdictHooks(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h4030201EdictRegistered) return;
  prop.h4030201EdictRegistered = true;

  // 3403020151 神令不赦 + 4403020161 (50%) + 4403020162 (65%)
  registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
    if (!unit.alive) return false;
    const enemies = livingEnemies(state, unit.team);
    if (!enemies.length) return false;

    const chance = hasSkill(unit, '4403020162') ? 0.65
      : hasSkill(unit, '4403020161') ? 0.50
      : 0.40;
    const rand = state?.random ?? Math.random;
    if (rand() >= chance) return false;

    const target = pickRandom(enemies, 1, state)[0];
    if (!target?.alive) return false;

    const round = Number(payload?.round ?? state?.round ?? 1);
    // Feature 47 【沉默】: 无法回复能量，无法释放终结技，持续1回合
    applyControlOrDebuff(unit, target, {
      id: EDICT_SILENCE_ID,
      type: 'silence',
      statusType: 'silence',
      duration: 1,
      blockEnergyGain: true,
      round,
      events: state?.events,
      actionId: 0,
      abilityId: 3403020151,
    });
    return null;
  }, {});

  // 4403020163 非凡觉醒3: 每回合开始时，若造成目标【沉默】，则扣除其10%最大生命值（不超过施法者最大生命值的15%）
  registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
    if (!unit.alive || !hasSkill(unit, '4403020163')) return false;
    const cap = effectiveMaxHp(unit) * 0.15;
    let fired = false;
    for (const enemy of livingEnemies(state, unit.team)) {
      const silencedByMe = enemy.debuffs?.some(d =>
        (d.type === 'silence' || d.statusType === 'silence') && d.source === unit.id);
      if (!silencedByMe) continue;
      const dmg = Math.min(effectiveMaxHp(enemy) * 0.10, cap);
      dealBonusDamage(unit, enemy, dmg, state, {
        actionId: 0,
        isTrueDamage: true,
        canCrit: false,
        isStatusTick: true,
      });
      fired = true;
    }
    return fired ? null : false;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2403020113',
    name: '神之怒火',
    type: 'Ultimate',
    description: '对敌方随机3个目标，造成127%的魔法伤害并降低100-200点能量',
    ability: { tid: 2403020113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2403020113, type_des: 3, show_name: 602500708, skill_icon: 'Icon_Skill_hela_n1.png', text: 601501074, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'random-count',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit',
        target: { targetType: 'random-count', count: 3 },
        effect: { type: 'damage', damageType: 'magical', multiplier: 1.27, canCrit: true },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
      {
        targetGroup: 'hit',
        target: { targetType: 'random-count', count: 3 },
        effect: { type: 'energy', energyType: 'loss', magnitude: 100 },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '3403020111',
    name: '神佑护体',
    type: 'Passive',
    description: '受到普攻/绝招时，有80%概率回复自身6%最大生命值，每回合最多触发4次',
    ability: { tid: 3403020111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403020111, type_des: 2, show_name: 602500934, skill_icon: 'Icon_Skill_hela_b1.png', text: 601502205, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3403020131',
    name: '烈日之怒',
    type: 'Passive',
    description: '受到普攻/绝招时，若成功触发生命回复，则额外回复100点能量',
    ability: { tid: 3403020131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403020131, type_des: 2, show_name: 602500936, skill_icon: 'Icon_Skill_hela_b3.png', text: 601502207, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3403020151',
    name: '神令不赦',
    type: 'Passive',
    description: '每回合结束时，有40%概率随机使1个的敌方{0}',
    ability: { tid: 3403020151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403020151, type_des: 2, show_name: 602500938, skill_icon: 'Icon_Skill_hela_b5.png', text: 601502209, detail_text: 0, feature: [47] },
    effectType: 'status',
    targetType: 'random',
  }),
  makeCatalogSkill({
    id: '4403020161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每回合结束时，{0}的概率由40%上升至50%',
    ability: { tid: 4403020161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403020161, type_des: 4, show_name: 602501129, skill_icon: 'Icon_Skill_juexing.png', text: 601503123, detail_text: 0, feature: [47] },
    effectType: 'status',
    targetType: 'random',
  }),
  makeCatalogSkill({
    id: '4403020162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每回合结束时，{0}的概率由50%上升至65%',
    ability: { tid: 4403020162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403020162, type_des: 4, show_name: 602501130, skill_icon: 'Icon_Skill_juexing.png', text: 601503124, detail_text: 0, feature: [47] },
    effectType: 'status',
    targetType: 'random',
  }),
  makeCatalogSkill({
    id: '4403020163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每回合开始时，若造成目标{0}，则扣除其10%最大生命值（不超过施法者最大生命值的15%）',
    ability: { tid: 4403020163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403020163, type_des: 4, show_name: 602501131, skill_icon: 'Icon_Skill_juexing.png', text: 601503125, detail_text: 0, feature: [47] },
    effectType: 'damage',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '343020171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 343020171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343020171, type_des: 9, show_name: 6503306, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400206, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '343020172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 343020172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343020172, type_des: 9, show_name: 6503307, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400207, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '343020173',
    name: '超群技艺',
    type: 'Mastery',
    description: '进入战斗后，异常状态命中和异常状态抗性提升10%',
    ability: { tid: 343020173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343020173, type_des: 9, show_name: 6503308, skill_icon: 'mastery_skill_gold_01.png', text: 604400208, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'status-hit', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'status-resist', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'status-hit', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'status-resist', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '343020174',
    name: '气定神闲',
    type: 'Mastery',
    description: '普攻/绝招后，30%概率额外恢复自身100能量',
    ability: { tid: 343020174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343020174, type_des: 9, show_name: 6503309, skill_icon: 'mastery_skill_gold_02.png', text: 604400209, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'energy', energyType: 'gain', magnitude: 100 }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }],
    triggers: [
      { triggerType: 'on-attack', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'energy', energyType: 'gain', magnitude: 100 }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }, priority: 0, chance: 0.3 },
      { triggerType: 'on-skill-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'energy', energyType: 'gain', magnitude: 100 }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }, priority: 0, chance: 0.3 },
    ],
  }),
  makeCatalogSkill({
    id: '343020175',
    name: '灼目圣光',
    type: 'Mastery',
    description: '释放终结技时，额外降低目标5%的能量回复速度，持续2回合',
    ability: { tid: 343020175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343020175, type_des: 9, show_name: 6503310, skill_icon: 'mastery_skill_gold_03.png', text: 604400210, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'single',
    effects: [{ target: { targetType: 'single' }, effect: { type: 'stat-modifier', statType: 'energy-bonus', magnitude: -0.05, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, chance: 1 }],
    triggers: [{ triggerType: 'on-ultimate-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'single' }, effect: { type: 'stat-modifier', statType: 'energy-bonus', magnitude: -0.05, isPercentage: true }, duration: { durationType: 'timed', rounds: 2 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '6910001044',
    name: '',
    type: 'Passive',
    description: '',
    ability: { tid: 6910001044, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: null,
    status: 'MetadataOnly',
    category: 'metadata fallback',
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
];

export const RULES = [
  {
    skillId: '2403020113',
    kind: 'h4030201-wrath-energy-range',
    requires: ['降低100-200点能量'],
    evidence: '对敌方随机3个目标，造成127%的魔法伤害并降低100-200点能量',
    config: {},
  },
  {
    skillId: '3403020111',
    kind: 'h4030201-divine-guard',
    requires: ['受到普攻/绝招时，有80%概率回复自身6%最大生命值，每回合最多触发4次'],
    evidence: '受到普攻/绝招时，有80%概率回复自身6%最大生命值，每回合最多触发4次',
    config: {},
  },
  {
    skillId: '3403020131',
    kind: 'h4030201-sun-wrath',
    requires: ['受到普攻/绝招时，若成功触发生命回复，则额外回复100点能量'],
    evidence: '受到普攻/绝招时，若成功触发生命回复，则额外回复100点能量',
    config: {},
  },
  {
    skillId: '3403020151',
    kind: 'h4030201-divine-edict',
    requires: ['每回合结束时，有40%概率随机使1个的敌方'],
    evidence: '每回合结束时，有40%概率随机使1个的敌方【沉默】',
    config: {},
  },
  {
    skillId: '4403020161',
    kind: 'h4030201-divine-edict',
    requires: ['的概率由40%上升至50%'],
    evidence: '每回合结束时，【沉默】的概率由40%上升至50%',
    config: {},
  },
  {
    skillId: '4403020162',
    kind: 'h4030201-divine-edict',
    requires: ['的概率由50%上升至65%'],
    evidence: '每回合结束时，【沉默】的概率由50%上升至65%',
    config: {},
  },
  {
    skillId: '4403020163',
    kind: 'h4030201-divine-edict',
    requires: ['每回合开始时，若造成目标', '则扣除其10%最大生命值（不超过施法者最大生命值的15%）'],
    evidence: '每回合开始时，若造成目标【沉默】，则扣除其10%最大生命值（不超过施法者最大生命值的15%）',
    config: {},
  },
  {
    skillId: '343020175',
    kind: 'h4030201-mastery5-energy-debuff',
    requires: ['释放终结技时，额外降低目标5%的能量回复速度，持续2回合'],
    evidence: '释放终结技时，额外降低目标5%的能量回复速度，持续2回合',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h4030201-wrath-energy-range': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || Number(payload?.skill?.id) !== 2403020113) return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      if (!targetIds.size) return false;
      const rand = state?.random ?? Math.random;
      for (const enemy of livingEnemies(state, unit.team)) {
        if (!targetIds.has(enemy.id)) continue;
        // Catalog effect drains the base 100; add uniform [0, 100] to cover 100-200
        const extra = Math.floor(rand() * 101);
        if (extra > 0) reduceEnergy(enemy, extra);
      }
      return null;
    }, {});
    return { wrathEnergyRange: true };
  },

  'h4030201-divine-guard': ({ unit }) => {
    ensureDivineGuardHook(unit);
    return { divineGuard: true };
  },

  'h4030201-sun-wrath': ({ unit }) => {
    ensureDivineGuardHook(unit);
    return { sunWrath: true };
  },

  'h4030201-divine-edict': ({ unit }) => {
    ensureDivineEdictHooks(unit);
    return { divineEdict: true };
  },

  'h4030201-mastery5-energy-debuff': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      if (!targetIds.size) return false;
      const round = Number.isFinite(Number(state?.round)) ? Number(state.round) : null;
      for (const enemy of livingEnemies(state, unit.team)) {
        if (!targetIds.has(enemy.id)) continue;
        enemy.debuffs ??= [];
        upsertModifier(enemy.debuffs, {
          id: MASTERY5_ENERGY_DEBUFF_ID,
          statType: 'energy-bonus',
          magnitude: -0.05,
          durationType: 'timed',
          duration: 2,
          remainingRounds: 2,
          source: unit.id,
          sourceSkill: '343020175',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }
      return null;
    }, {});
    return { mastery5EnergyDebuff: true };
  },
};
