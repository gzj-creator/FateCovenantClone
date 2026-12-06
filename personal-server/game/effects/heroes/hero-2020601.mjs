/**
 * Hero 2020601 — 影之菖蒲 (Quality 40 SR, Camp 2 古域, Profession 2 冲锋)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (38 【咒印加持】, 63 【古域光环】).
 * Migrates and extends the kill-follow-up ultimate rule (2202060112/2202060113 +
 * 6202060112 无限瞬杀 + 4202060162 175% follow-up + 3202060111 lowest-HP retarget).
 */

import {
  PROPRIETARY_HOOKS,
  hasSkill,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  modifierStacksById,
  proprietaryOf,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 2020601;
export const HERO_NAME = '影之菖蒲';

const CAMP_GUYU = 2;
const ZHOUYIN_ID = 'h2020601-zhouyin';
const ZHOUYIN_MAX_PEN_ID = 'h2020601-zhouyin-max-pen';
const SLOT2_ULT_DMG_ID = 'h2020601-slot2-ult-dmg';
const SLOT4_ULT_PEN_ID = 'h2020601-slot4-ult-pen';
const EGUI_SELF_ID = 'h2020601-egui-self';
const GUYU_AURA_ID = 'h2020601-guyu-aura';
const GUYU_DEATH_BOOST_ID = 'h2020601-guyu-death-boost';
const M4_ATTACK_ID = 'h2020601-m4-attack';
const M5_ULT_CRIT_ID = 'h2020601-m5-ult-crit';

function syncZhouyin(unit, state) {
  if (!unit) return;
  unit.buffs ??= [];
  const hasA3 = hasSkill(unit, '4202060163');
  const existing = unit.buffs.find(entry => entry.id === ZHOUYIN_ID && entry.source === unit.id);
  if (existing) {
    existing.statModifiers = {
      'damage-bonus': 0.08,
      ...(hasA3 ? { 'hit-rate': 0.05, 'crit-rate': 0.05 } : {}),
    };
  }
  const stacks = modifierStacksById(unit.buffs, ZHOUYIN_ID);
  if (stacks >= 3 && hasSkill(unit, '4202060161')) {
    upsertModifier(unit.buffs, {
      id: ZHOUYIN_MAX_PEN_ID,
      statType: 'ignore-defense',
      magnitude: 0.10,
      durationType: 'permanent',
      dispellable: false,
      source: unit.id,
      sourceSkill: '4202060161',
    }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 0) });
  }
}

function addZhouyin(unit, state, sourceSkill) {
  if (!unit?.alive) return 0;
  unit.buffs ??= [];
  const hasA3 = hasSkill(unit, '4202060163');
  upsertModifier(unit.buffs, {
    id: ZHOUYIN_ID,
    type: ZHOUYIN_ID,
    statModifiers: {
      'damage-bonus': 0.08,
      ...(hasA3 ? { 'hit-rate': 0.05, 'crit-rate': 0.05 } : {}),
    },
    durationType: 'permanent',
    dispellable: false,
    source: unit.id,
    sourceSkill,
  }, { maxStacks: 3, stacksToAdd: 1, round: Number(state?.round ?? 1) });
  syncZhouyin(unit, state);
  return modifierStacksById(unit.buffs, ZHOUYIN_ID);
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2202060112',
    name: '杀意暴走',
    type: 'Ultimate',
    description: '对前方单体目标造成224%的物理伤害，若造成击杀则对下一目标再次释放终结技，造成150%的物理伤害（最多连续释放2次）',
    ability: { tid: 2202060112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2202060112, type_des: 3, show_name: 602500661, skill_icon: 'Icon_Skill_ChangPu_n1.png', text: 601501040, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'single',
    energyCost: 1000,
    effects: [{
      target: { targetType: 'single' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 2.24, canCrit: true, variance: 1 },
    }],
  }),
  makeCatalogSkill({
    id: '2202060113',
    name: '杀意暴走',
    type: 'Ultimate',
    description: '对前方单体目标造成248%的物理伤害，若造成击杀则对下一目标再次释放终结技，造成150%的物理伤害（最多连续释放2次）',
    ability: { tid: 2202060113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2202060113, type_des: 3, show_name: 602500662, skill_icon: 'Icon_Skill_ChangPu_n1.png', text: 601501041, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'single',
    energyCost: 1000,
    effects: [{
      target: { targetType: 'single' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 2.48, canCrit: true, variance: 1 },
    }],
  }),
  makeCatalogSkill({
    id: '3202060111',
    name: '精准暗杀',
    type: 'Passive',
    description: '终结技目标调整为敌方血量百分比最低单位，最终伤害额外提升10%',
    ability: { tid: 3202060111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3202060111, type_des: 2, show_name: 602500804, skill_icon: 'Icon_Skill_ChangPu_b1.png', text: 601502115, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3202060131',
    name: '禁术咒印',
    type: 'Passive',
    description: '每次击杀获得{0}；终结技额外获得10%的无视防御',
    ability: { tid: 3202060131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3202060131, type_des: 2, show_name: 602500806, skill_icon: 'Icon_Skill_ChangPu_b3.png', text: 601502117, detail_text: 0, feature: [38] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3202060151',
    name: '厄鬼血脉',
    type: 'Passive',
    description: '菖蒲提升10%的伤害加成和10%的暴伤加成，并解锁{0}',
    ability: { tid: 3202060151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3202060151, type_des: 2, show_name: 602500808, skill_icon: 'Icon_Skill_ChangPu_b5.png', text: 601502119, detail_text: 0, feature: [63] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4202060161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '释放终结技时，获得1层{0}，{0}叠加至3层时，额外获得10%的无视防御',
    ability: { tid: 4202060161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4202060161, type_des: 4, show_name: 602501051, skill_icon: 'Icon_Skill_juexing.png', text: 601503042, detail_text: 0, feature: [38] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4202060162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技追击伤害系数提升至175%',
    ability: { tid: 4202060162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4202060162, type_des: 4, show_name: 602501052, skill_icon: 'Icon_Skill_juexing.png', text: 601503043, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '4202060163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【禁术咒印】带来的{0}每层提升5%最终命中率和5%最终暴击率',
    ability: { tid: 4202060163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4202060163, type_des: 4, show_name: 602501053, skill_icon: 'Icon_Skill_juexing.png', text: 601503044, detail_text: 0, feature: [38] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '322060171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 322060171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322060171, type_des: 9, show_name: 6503221, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400121, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '322060172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 322060172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322060172, type_des: 9, show_name: 6503222, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400122, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '322060173',
    name: '弱点洞悉',
    type: 'Mastery',
    description: '进入战斗后，无视防御提升5%和命中率提升10%',
    ability: { tid: 322060173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322060173, type_des: 9, show_name: 6503223, skill_icon: 'mastery_skill_purple_01.png', text: 604400123, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'hit-rate', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'hit-rate', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '322060174',
    name: '会心一击',
    type: 'Mastery',
    description: '普攻/绝招时，额外附加5%的无视防御和5%的最终伤害',
    ability: { tid: 322060174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322060174, type_des: 9, show_name: 6503224, skill_icon: 'mastery_skill_purple_02.png', text: 604400124, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '322060175',
    name: '割魂厄鬼',
    type: 'Mastery',
    description: '前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    ability: { tid: 322060175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322060175, type_des: 9, show_name: 6503225, skill_icon: 'mastery_skill_purple_03.png', text: 604400125, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.2, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '6202060112',
    name: '无限瞬杀',
    type: 'Passive',
    description: '终结技追击次数从2次调整为无限',
    ability: { tid: 6202060112, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 6202060112, type_des: 2, show_name: 602501209, skill_icon: 'Icon_Skill_LiuLi_b2.png', text: 601600018, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'single',
  }),
];

export const RULES = [
  ...['2202060112', '2202060113'].map(skillId => ({
    skillId,
    kind: 'h2020601-kill-follow-up',
    requires: ['若造成击杀则对下一目标再次释放终结技', '造成150%的物理伤害', '最多连续释放2次'],
    evidence: '若造成击杀则对下一目标再次释放终结技，造成150%（觉醒2为175%）物理伤害（最多连续释放2次，无限瞬杀为无限）',
    config: { multiplier: 1.5, limit: 2 },
  })),
  {
    skillId: '3202060111',
    kind: 'h2020601-slot2',
    requires: ['终结技目标调整为敌方血量百分比最低单位，最终伤害额外提升10%'],
    evidence: '终结技目标改为敌方血量百分比最低单位，终结技最终伤害+10%',
    config: {},
  },
  {
    skillId: '3202060131',
    kind: 'h2020601-slot4',
    requires: ['每次击杀获得{0}；终结技额外获得10%的无视防御'],
    evidence: '每次击杀获得1层【咒印加持】（+8%伤害加成，最多3层，持续至战斗结束）；终结技+10%无视防御',
    config: {},
  },
  {
    skillId: '3202060151',
    kind: 'h2020601-slot6',
    requires: ['菖蒲提升10%的伤害加成和10%的暴伤加成，并解锁{0}'],
    evidence: '菖蒲+10%伤加与+10%暴伤；【古域光环】对其他古域友方生效50%，古域友方阵亡时菖蒲该加成临时+50%持续1回合',
    config: {},
  },
  {
    skillId: '4202060161',
    kind: 'h2020601-awakening1',
    requires: ['释放终结技时，获得1层{0}，{0}叠加至3层时，额外获得10%的无视防御'],
    evidence: '释放终结技时获得1层【咒印加持】，叠满3层时额外+10%无视防御',
    config: {},
  },
  {
    skillId: '4202060162',
    kind: 'h2020601-awakening2',
    requires: ['终结技追击伤害系数提升至175%'],
    evidence: '终结技追击伤害系数提升至175%',
    config: {},
  },
  {
    skillId: '4202060163',
    kind: 'h2020601-awakening3',
    requires: ['【禁术咒印】带来的{0}每层提升5%最终命中率和5%最终暴击率'],
    evidence: '每层【咒印加持】额外+5%最终命中率与+5%最终暴击率',
    config: {},
  },
  {
    skillId: '322060174',
    kind: 'h2020601-m4',
    requires: ['普攻/绝招时，额外附加5%的无视防御和5%的最终伤害'],
    evidence: '普攻/绝招时额外+5%无视防御与+5%最终伤害',
    config: { replaceTriggers: true },
  },
  {
    skillId: '322060175',
    kind: 'h2020601-m5',
    requires: ['前3次释放终结技，额外附加15%的暴击率和20%暴击伤害'],
    evidence: '前3次释放终结技时额外+15%暴击率与+20%暴击伤害',
    config: { replaceTriggers: true },
  },
  {
    skillId: '6202060112',
    kind: 'h2020601-mutant',
    requires: ['终结技追击次数从2次调整为无限'],
    evidence: '终结技追击次数从2次调整为无限',
    config: {},
  },
];

export const HANDLERS = {
  'h2020601-kill-follow-up': ({ unit, skill, rule }) => {
    if (unit.activeAbilityId !== Number(skill.id)) return null;
    const p = proprietaryOf(unit);
    if (p.h2020601KillFollowUpRegistered) return { registered: true };
    p.h2020601KillFollowUpRegistered = true;

    const baseMultiplier = Number(rule.config.multiplier ?? 1.5);
    const limit = Number(rule.config.limit ?? 2);
    const unlimited = hasSkill(unit, '6202060112');
    const followUpMultiplier = hasSkill(unit, '4202060162') ? 1.75 : baseMultiplier;
    const retargetLowest = hasSkill(unit, '3202060111');

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      const used = payload?.skill;
      if (payload?.actor?.id !== owner.id || payload.actionType !== 'ultimate' || String(used?.id) !== String(skill.id)) return false;
      const remaining = used.killFollowUp?.remaining ?? (unlimited ? Infinity : limit);
      if (remaining <= 0) return false;
      const defeated = (state.actionContext?.primaryResults ?? [])
        .filter(result => result.type === 'damage' && result.actor === owner.id && result.oldHp > 0 && result.newHp === 0)
        .map(result => result.target);
      if (!defeated.length) return false;
      const excluded = new Set([...(used.killFollowUp?.excluded ?? []), ...defeated]);
      if (!livingEnemies(state, owner.team).some(target => !excluded.has(target.id))) return false;
      return {
        kind: 'extra-action',
        action: 'ultimate',
        actorId: owner.id,
        reason: 'kill-follow-up',
        skill: {
          ...skill,
          killFollowUp: { remaining: remaining - 1, excluded },
          implementation: {
            ...skill.implementation,
            effects: skill.implementation.effects.map(definition => ({
              ...definition,
              target: {
                targetType: 'single',
                filter: target => !excluded.has(target.id),
                ...(retargetLowest ? { priority: (candidate) => (candidate.hp / Math.max(1, candidate.maxHp)) } : {}),
              },
              effect: { ...definition.effect, multiplier: followUpMultiplier },
            })),
          },
        },
      };
    }, {});
    return { limit: unlimited ? null : limit, multiplier: followUpMultiplier };
  },

  'h2020601-slot2': ({ unit, state }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: SLOT2_ULT_DMG_ID,
      statType: 'damage-bonus',
      actionType: 'ultimate',
      magnitude: 0.10,
      durationType: 'permanent',
      dispellable: false,
      source: unit.id,
      sourceSkill: '3202060111',
    }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 0) });

    // Clone the unit's ultimate skill definition on this battle instance so
    // it targets lowest-hp-enemy without mutating the shared catalog entry.
    if (Array.isArray(unit.skills)) {
      unit.skills = unit.skills.map(entry => {
        if (String(entry.id) !== '2202060112' && String(entry.id) !== '2202060113') return entry;
        if (!Array.isArray(entry.implementation?.effects)) return entry;
        return {
          ...entry,
          implementation: {
            ...entry.implementation,
            targetType: 'lowest-hp-enemy',
            effects: entry.implementation.effects.map(def => ({
              ...def,
              target: { ...def.target, targetType: 'lowest-hp-enemy' },
            })),
          },
        };
      });
    }
    return { retargetLowestHp: true, ultDamageBonus: 0.10 };
  },

  'h2020601-slot4': ({ unit, state }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: SLOT4_ULT_PEN_ID,
      statType: 'ignore-defense',
      actionType: 'ultimate',
      magnitude: 0.10,
      durationType: 'permanent',
      dispellable: false,
      source: unit.id,
      sourceSkill: '3202060131',
    }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 0) });

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      if (!owner.alive || payload?.killer?.id !== owner.id || payload?.unit?.team === owner.team) return false;
      addZhouyin(owner, hookState, '3202060131');
      return null;
    }, {});
    return { killZhouyin: true, ultIgnoreDef: 0.10 };
  },

  'h2020601-slot6': ({ unit, state }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: EGUI_SELF_ID,
      statModifiers: {
        'damage-bonus': 0.10,
        'crit-damage': 0.10,
      },
      durationType: 'permanent',
      dispellable: false,
      source: unit.id,
      sourceSkill: '3202060151',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    for (const ally of livingTeam(state, unit.team)) {
      if (ally.id === unit.id || Number(ally.camp) !== CAMP_GUYU) continue;
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: GUYU_AURA_ID,
        statModifiers: {
          'damage-bonus': 0.05,
          'crit-damage': 0.05,
        },
        durationType: 'permanent',
        dispellable: false,
        source: unit.id,
        sourceSkill: '3202060151',
      }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    }

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      const dead = payload?.unit;
      if (!owner.alive || !dead || dead.team !== owner.team || dead.id === owner.id) return false;
      if (Number(dead.camp) !== CAMP_GUYU) return false;
      owner.buffs ??= [];
      // +50% of 厄鬼血脉's 10%/10% bonus = +5% damage-bonus & +5% crit-damage for 1 round, non-stackable
      upsertModifier(owner.buffs, {
        id: GUYU_DEATH_BOOST_ID,
        statModifiers: {
          'damage-bonus': 0.05,
          'crit-damage': 0.05,
        },
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: owner.id,
        sourceSkill: '3202060151',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(hookState?.round ?? 1) });
      return null;
    }, {});
    return { eguiBloodline: true, guyuAura: true };
  },

  'h2020601-awakening1': ({ unit, state }) => {
    syncZhouyin(unit, state);
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !owner.alive) return false;
      addZhouyin(owner, hookState, '4202060161');
      return null;
    }, {});
    return { awakening1ZhouyinOnUlt: true };
  },

  'h2020601-awakening2': () => ({ followUpMultiplier: 1.75 }),

  'h2020601-awakening3': ({ unit, state }) => {
    syncZhouyin(unit, state);
    return { zhouyinHitCritPerStack: 0.05 };
  },

  'h2020601-m4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'attack' || !owner.alive) return false;
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: M4_ATTACK_ID,
        statModifiers: {
          'ignore-defense': 0.05,
          'damage-bonus': 0.05,
        },
        durationType: 'permanent',
        source: owner.id,
        sourceSkill: '322060174',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== owner.id) return false;
      removeModifierById(owner.buffs, M4_ATTACK_ID, owner.id);
      return null;
    }, {});
    return { mastery4AttackBonus: true };
  },

  'h2020601-m5': ({ unit }) => {
    const p = proprietaryOf(unit);
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !owner.alive) return false;
      const used = Number(p.h2020601M5UltCount || 0);
      if (used >= 3) return false;
      p.h2020601M5UltCount = used + 1;
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: M5_ULT_CRIT_ID,
        statModifiers: {
          'crit-rate': 0.15,
          'crit-damage': 0.20,
        },
        actionType: 'ultimate',
        durationType: 'permanent',
        source: owner.id,
        sourceSkill: '322060175',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== owner.id) return false;
      removeModifierById(owner.buffs, M5_ULT_CRIT_ID, owner.id);
      return null;
    }, {});
    return { mastery5First3Ults: true };
  },

  'h2020601-mutant': () => ({ unlimitedFollowUp: true }),
};
