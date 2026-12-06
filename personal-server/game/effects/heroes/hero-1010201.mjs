/**
 * Hero 1010201 — 鱼缸头 (Fishbowl Head, Quality 30 R, Camp 1, Assassin/Breaker)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (4 【燃烧】, 29 【眩晕】).
 */

import {
  PROPRIETARY_HOOKS,
  applyControlOrDebuff,
  enemyBackRow,
  hasSkill,
  livingEnemies,
  makeCatalogSkill,
  pickRandom,
  proprietaryOf,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 1010201;
export const HERO_NAME = '鱼缸头';

function ensureBombBonusHook(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h1010201BombBonusRegistered) return;
  prop.h1010201BombBonusRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
    if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
    const bonusMult = (hasSkill(unit, '3101020131') ? 0.10 : 0) + (hasSkill(unit, '4101020163') ? 0.20 : 0);
    const missingBack = Math.max(0, 3 - enemyBackRow(state, unit.team).length);
    const perMissing = hasSkill(unit, '4101020163') ? 0.20 : (hasSkill(unit, '4101020161') ? 0.10 : 0);
    const baseMult = Number(payload?.skill?.implementation?.effects?.[0]?.effect?.multiplier ?? 1.27);
    const multRatio = bonusMult > 0 && baseMult > 0 ? bonusMult / baseMult : 0;
    const totalDmgBonus = multRatio + missingBack * perMissing;
    if (!(totalDmgBonus > 0)) return false;
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h1010201-bomb-ult-dmg',
      statType: 'damage-bonus',
      actionType: 'ultimate',
      magnitude: totalDmgBonus,
      durationType: 'timed',
      duration: 1,
      remainingRounds: 1,
      source: unit.id,
      sourceSkill: hasSkill(unit, '4101020163') ? '4101020163' : (hasSkill(unit, '4101020161') ? '4101020161' : '3101020131'),
    }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
    return null;
  }, {});

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
    if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
    removeModifierById(unit.buffs, 'h1010201-bomb-ult-dmg', unit.id);
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2101020111',
    name: '燃油爆弹',
    type: 'Ultimate',
    description: '对敌方后排目标造成108%的物理伤害，并有50%概率附加1层【燃烧】',
    ability: { tid: 2101020111, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2101020111, type_des: 3, show_name: 602500655, skill_icon: 'Icon_Skill_yugangtou_n1.png', text: 601501023, detail_text: 0 },
    effectType: 'damage',
    targetType: 'priority-back-row',
    energyCost: 1000,
    effects: [
      { targetGroup: 'bomb', target: { targetType: 'priority-back-row' }, effect: { type: 'damage', damageType: 'physical', multiplier: 1.08, canCrit: true }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 },
      { targetGroup: 'bomb', target: { targetType: 'priority-back-row' }, effect: { type: 'status', statusType: 'burn', maxStacks: 99, roundStartDamage: { attackRatio: 0.2 } }, duration: { durationType: 'timed', rounds: 2 }, chance: 0.5 },
    ],
  }),
  makeCatalogSkill({
    id: '2101020112',
    name: '燃油爆弹',
    type: 'Ultimate',
    description: '对敌方后排目标造成114%的物理伤害，并有50%概率附加1层【燃烧】',
    ability: { tid: 2101020112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2101020112, type_des: 3, show_name: 602500656, skill_icon: 'Icon_Skill_yugangtou_n1.png', text: 601501024, detail_text: 0 },
    effectType: 'damage',
    targetType: 'priority-back-row',
    energyCost: 1000,
    effects: [
      { targetGroup: 'bomb', target: { targetType: 'priority-back-row' }, effect: { type: 'damage', damageType: 'physical', multiplier: 1.14, canCrit: true }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 },
      { targetGroup: 'bomb', target: { targetType: 'priority-back-row' }, effect: { type: 'status', statusType: 'burn', maxStacks: 99, roundStartDamage: { attackRatio: 0.2 } }, duration: { durationType: 'timed', rounds: 2 }, chance: 0.5 },
    ],
  }),
  makeCatalogSkill({
    id: '2101020113',
    name: '燃油爆弹',
    type: 'Ultimate',
    description: '对敌方后排目标造成127%的物理伤害，并有50%概率附加1层【燃烧】',
    ability: { tid: 2101020113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2101020113, type_des: 3, show_name: 602500657, skill_icon: 'Icon_Skill_yugangtou_n1.png', text: 601501025, detail_text: 0 },
    effectType: 'damage',
    targetType: 'priority-back-row',
    energyCost: 1000,
    effects: [
      { targetGroup: 'bomb', target: { targetType: 'priority-back-row' }, effect: { type: 'damage', damageType: 'physical', multiplier: 1.27, canCrit: true }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 },
      { targetGroup: 'bomb', target: { targetType: 'priority-back-row' }, effect: { type: 'status', statusType: 'burn', maxStacks: 99, roundStartDamage: { attackRatio: 0.2 } }, duration: { durationType: 'timed', rounds: 2 }, chance: 0.5 },
    ],
  }),
  makeCatalogSkill({
    id: '3101020111',
    name: '火花四溅',
    type: 'Passive',
    description: '终结技额外附加10%的无视防御',
    ability: { tid: 3101020111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3101020111, type_des: 2, show_name: 602500794, skill_icon: 'Icon_Skill_yugangtou_b1.png', text: 601502065, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3101020131',
    name: '爆破好手',
    type: 'Passive',
    description: '燃油爆弹的伤害系数提高10%',
    ability: { tid: 3101020131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3101020131, type_des: 2, show_name: 602500796, skill_icon: 'Icon_Skill_yugangtou_b3.png', text: 601502067, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3101020151',
    name: '长效燃烧',
    type: 'Passive',
    description: '对目标额外造成1层【燃烧】',
    ability: { tid: 3101020151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3101020151, type_des: 2, show_name: 602500798, skill_icon: 'Icon_Skill_yugangtou_b5.png', text: 601502069, detail_text: 0 },
    effectType: 'status',
    targetType: 'priority-back-row',
  }),
  makeCatalogSkill({
    id: '4101020161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '敌方后排人数每减少1人，终结技伤害提高10%',
    ability: { tid: 4101020161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4101020161, type_des: 4, show_name: 602501045, skill_icon: 'Icon_Skill_juexing.png', text: 601503036, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4101020162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技最终暴击率提高20%，若终结技暴击，则有85%概率对终结技目标中随机1个单位附加【眩晕】效果',
    ability: { tid: 4101020162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4101020162, type_des: 4, show_name: 602501046, skill_icon: 'Icon_Skill_juexing.png', text: 601503037, detail_text: 0 },
    effectType: 'status',
    targetType: 'priority-back-row',
  }),
  makeCatalogSkill({
    id: '4101020163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '敌方后排人数每减少1人，鱼缸头的终结技伤害提高20%，爆弹的基础伤害系数提高20%',
    ability: { tid: 4101020163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4101020163, type_des: 4, show_name: 602501047, skill_icon: 'Icon_Skill_juexing.png', text: 601503038, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '311020171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 311020171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 311020171, type_des: 9, show_name: 6503166, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400066, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 }],
  }),
  makeCatalogSkill({
    id: '311020172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 311020172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 311020172, type_des: 9, show_name: 6503167, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400067, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 }],
  }),
  makeCatalogSkill({
    id: '311020173',
    name: '弱点洞悉',
    type: 'Mastery',
    description: '进入战斗后，无视防御提升5%和命中率提升10%',
    ability: { tid: 311020173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 311020173, type_des: 9, show_name: 6503168, skill_icon: 'mastery_skill_sea_01.png', text: 604400068, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'hit-rate', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-round-start', condition: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 },
      { triggerType: 'on-round-start', condition: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'hit-rate', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 },
    ],
  }),
  makeCatalogSkill({
    id: '311020174',
    name: '会心一击',
    type: 'Mastery',
    description: '普攻/绝招时，额外附加5%的无视防御和5%的最终伤害',
    ability: { tid: 311020174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 311020174, type_des: 9, show_name: 6503169, skill_icon: 'mastery_skill_sea_02.png', text: 604400069, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-attack', condition: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }, priority: 0 },
      { triggerType: 'on-attack', condition: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }, priority: 0 },
      { triggerType: 'on-skill-use', condition: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'ignore-defense', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }, priority: 0 },
      { triggerType: 'on-skill-use', condition: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }, priority: 0 },
    ],
  }),
  makeCatalogSkill({
    id: '311020175',
    name: '索命钩链',
    type: 'Mastery',
    description: '前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    ability: { tid: 311020175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 311020175, type_des: 9, show_name: 6503170, skill_icon: 'mastery_skill_sea_03.png', text: 604400070, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.2, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-ultimate-use', condition: null, cooldown: 0, maxTriggers: 3, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 },
      { triggerType: 'on-ultimate-use', condition: null, cooldown: 0, maxTriggers: 3, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.2, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 },
    ],
  }),
];

export const RULES = [
  {
    skillId: '3101020111',
    kind: 'h1010201-ult-ignore-def',
    requires: ['终结技额外附加10%的无视防御'],
    evidence: '终结技额外附加10%的无视防御',
    config: { magnitude: 0.10 },
  },
  {
    skillId: '3101020131',
    kind: 'h1010201-bomb-bonus',
    requires: ['燃油爆弹的伤害系数提高10%'],
    evidence: '燃油爆弹的伤害系数提高10%',
    config: { multBonus: 0.10 },
  },
  {
    skillId: '3101020151',
    kind: 'h1010201-extra-burn',
    requires: ['对目标额外造成1层'],
    evidence: '对目标额外造成1层【燃烧】',
    config: { stacks: 1, rounds: 2, attackRatio: 0.2 },
  },
  {
    skillId: '4101020161',
    kind: 'h1010201-bomb-bonus',
    requires: ['敌方后排人数每减少1人，终结技伤害提高10%'],
    evidence: '敌方后排人数每减少1人，终结技伤害提高10%',
    config: { perMissingBack: 0.10 },
  },
  {
    skillId: '4101020162',
    kind: 'h1010201-awake-crit-stun',
    requires: ['终结技最终暴击率提高20%', '若终结技暴击，则有85%概率对终结技目标中随机1个单位附加'],
    evidence: '终结技最终暴击率提高20%，若终结技暴击，则有85%概率对终结技目标中随机1个单位附加【眩晕】效果',
    config: { critRate: 0.20, stunChance: 0.85 },
  },
  {
    skillId: '4101020163',
    kind: 'h1010201-bomb-bonus',
    requires: ['敌方后排人数每减少1人，鱼缸头的终结技伤害提高20%，爆弹的基础伤害系数提高20%'],
    evidence: '敌方后排人数每减少1人，鱼缸头的终结技伤害提高20%，爆弹的基础伤害系数提高20%',
    config: { perMissingBack: 0.20, multBonus: 0.20 },
  },
  {
    skillId: '311020174',
    kind: 'h1010201-mastery4-attack-bonus',
    requires: ['普攻/绝招时，额外附加5%的无视防御和5%的最终伤害'],
    evidence: '普攻/绝招时，额外附加5%的无视防御和5%的最终伤害',
    config: { ignoreDefense: 0.05, damageBonus: 0.05, replaceTriggers: true },
  },
  {
    skillId: '311020175',
    kind: 'h1010201-mastery5-first3-ult',
    requires: ['前3次释放终结技，额外附加15%的暴击率和20%暴击伤害'],
    evidence: '前3次释放终结技，额外附加15%的暴击率和20%暴击伤害',
    config: { maxUses: 3, critRate: 0.15, critDamage: 0.20, replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h1010201-ult-ignore-def': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h1010201-ult-ignore-def',
      statType: 'ignore-defense',
      actionType: 'ultimate',
      magnitude: 0.10,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3101020111',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { ultIgnoreDef: 0.10 };
  },

  'h1010201-bomb-bonus': ({ unit }) => {
    ensureBombBonusHook(unit);
    return { bombBonus: true };
  },

  'h1010201-extra-burn': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      if (!targetIds.size) return false;
      const round = Number(state?.round ?? 1);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      for (const target of livingEnemies(state, unit.team)) {
        if (!targetIds.has(target.id)) continue;
        applyControlOrDebuff(unit, target, {
          id: `h1010201-burn-${unit.id}`,
          type: 'burn',
          statusType: 'burn',
          duration: 2,
          maxStacks: 99,
          stacks: 1,
          roundStartDamage: { attackRatio: 0.2 },
          round,
          events: state?.events,
          actionId,
          abilityId: 3101020151,
        });
      }
      return null;
    }, {});
    return { extraBurn: 1 };
  },

  'h1010201-awake-crit-stun': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h1010201-awake-ult-crit',
      statType: 'crit-rate',
      actionType: 'ultimate',
      magnitude: 0.20,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '4101020162',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      if (payload?.harm?.critical && state?.actionContext) {
        state.actionContext.h1010201UltCrit = true;
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      if (!state?.actionContext?.h1010201UltCrit) return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const candidates = livingEnemies(state, unit.team).filter(e => targetIds.has(e.id));
      if (!candidates.length) return false;
      if ((state?.random ? state.random() : 0.5) >= 0.85) return null;
      const picked = pickRandom(candidates, 1, state)[0];
      if (!picked) return null;
      applyControlOrDebuff(unit, picked, {
        id: 'h1010201-awake-stun',
        type: 'stun',
        statusType: 'stun',
        preventAction: true,
        duration: 1,
        round: Number(state?.round ?? 1),
        events: state?.events,
        actionId: payload?.actionId ?? state?.currentActionId ?? 0,
        abilityId: 4101020162,
      });
      return null;
    }, {});

    return { ultCrit: 0.20, critStunChance: 0.85 };
  },

  'h1010201-mastery4-attack-bonus': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h1010201-m4-attack',
        statModifiers: { 'ignore-defense': 0.05, 'damage-bonus': 0.05 },
        actionType: 'attack',
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '311020174',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      removeModifierById(unit.buffs, 'h1010201-m4-attack', unit.id);
      return null;
    }, {});
    return { mastery4: true };
  },

  'h1010201-mastery5-first3-ult': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h1010201-m5-first3-ult',
        statModifiers: { 'crit-rate': 0.15, 'crit-damage': 0.20 },
        actionType: 'ultimate',
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '311020175',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, { maxPerBattle: 3 });

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, 'h1010201-m5-first3-ult', unit.id);
      return null;
    }, {});
    return { mastery5MaxUses: 3 };
  },
};
