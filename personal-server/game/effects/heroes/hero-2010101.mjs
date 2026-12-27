/**
 * Hero 2010101 — 鼠鼠埃文 (Evan, Quality 30 R, Camp 2 古域, Warrior)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (29 【眩晕】, 65 【左膀】).
 */

import {
  PROPRIETARY_HOOKS,
  applyControlOrDebuff,
  dealBonusDamage,
  reportTriggeredHits,
  effectiveAttack,
  effectiveDamageBonus,
  enemyPriorityBackRow,
  grantEnergy,
  hasSkill,
  livingTeam,
  makeCatalogSkill,
  pickRandom,
  proprietaryOf,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 2010101;
export const HERO_NAME = '鼠鼠埃文';

function ensureAwakePursuit(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h2010101AwakePursuitRegistered) return;
  prop.h2010101AwakePursuitRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack' || !unit.alive) return false;
    const mult = hasSkill(unit, '4201010163') ? 0.50 : 0.30;
    const targets = enemyPriorityBackRow(state, unit.team);
    if (!targets.length) return false;
      const start = state.events?.length;
    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    for (const enemy of targets) {
      if (!enemy.alive) continue;
      const raw = effectiveAttack(unit) * mult * (1 + effectiveDamageBonus(unit, null, enemy, state?.allUnits));
      dealBonusDamage(unit, enemy, raw, state, { actionId, canCrit: true, isStatusTick: false });
    }
      reportTriggeredHits(state, unit, start, 6201010108);
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2201010111',
    name: '一锤定音',
    type: 'Ultimate',
    description: '对敌方后排目标造成108%的物理伤害，附加10%最终伤害提升',
    ability: { tid: 2201010111, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2201010111, type_des: 3, show_name: 602500677, skill_icon: 'Icon_Skill_aiwen_n2.png', text: 601501042, detail_text: 0 },
    effectType: 'damage',
    targetType: 'priority-back-row',
    energyCost: 1000,
    effects: [{ target: { targetType: 'priority-back-row' }, effect: { type: 'damage', damageType: 'physical', multiplier: 1.08, finalDamageBonus: 0.1 } }],
  }),
  makeCatalogSkill({
    id: '2201010112',
    name: '一锤定音',
    type: 'Ultimate',
    description: '对敌方后排目标造成114%的物理伤害，附加10%最终伤害提升',
    ability: { tid: 2201010112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2201010112, type_des: 3, show_name: 602500678, skill_icon: 'Icon_Skill_aiwen_n2.png', text: 601501043, detail_text: 0 },
    effectType: 'damage',
    targetType: 'priority-back-row',
    energyCost: 1000,
    effects: [{ target: { targetType: 'priority-back-row' }, effect: { type: 'damage', damageType: 'physical', multiplier: 1.14, finalDamageBonus: 0.1 } }],
  }),
  makeCatalogSkill({
    id: '2201010113',
    name: '一锤定音',
    type: 'Ultimate',
    description: '对敌方后排目标造成127%的物理伤害，附加10%最终伤害提升',
    ability: { tid: 2201010113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2201010113, type_des: 3, show_name: 602500679, skill_icon: 'Icon_Skill_aiwen_n2.png', text: 601501044, detail_text: 0 },
    effectType: 'damage',
    targetType: 'priority-back-row',
    energyCost: 1000,
    effects: [{ target: { targetType: 'priority-back-row' }, effect: { type: 'damage', damageType: 'physical', multiplier: 1.27, finalDamageBonus: 0.1 } }],
  }),
  makeCatalogSkill({
    id: '3201010111',
    name: '幸运三选一',
    type: 'Passive',
    description: '终结技有50%概率对敌方后排1个单位造成【眩晕】',
    ability: { tid: 3201010111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3201010111, type_des: 2, show_name: 602500854, skill_icon: 'Icon_Skill_aiwen_b1.png', text: 601502120, detail_text: 0 },
    effectType: 'status',
    targetType: 'back-row',
  }),
  makeCatalogSkill({
    id: '3201010131',
    name: '看，金币！',
    type: 'Passive',
    description: '攻击时无视目标20%的防御力',
    ability: { tid: 3201010131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3201010131, type_des: 2, show_name: 602500856, skill_icon: 'Icon_Skill_aiwen_b3.png', text: 601502122, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3201010151',
    name: '气质拿捏',
    type: 'Passive',
    description: '终结技获得的最终伤害系数提升至30%，并解锁【左膀】',
    ability: { tid: 3201010151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3201010151, type_des: 2, show_name: 602500858, skill_icon: 'Icon_Skill_aiwen_b5.png', text: 601502124, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4201010161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技附加20%最终暴击率',
    ability: { tid: 4201010161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4201010161, type_des: 4, show_name: 602501081, skill_icon: 'Icon_Skill_juexing.png', text: 601503072, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4201010162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '普攻/绝招后对敌方后排造成1次30%物理伤害的追击',
    ability: { tid: 4201010162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4201010162, type_des: 4, show_name: 602501082, skill_icon: 'Icon_Skill_juexing.png', text: 601503073, detail_text: 0 },
    effectType: 'damage',
    targetType: 'priority-back-row',
  }),
  makeCatalogSkill({
    id: '4201010163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '普攻/绝招后对敌方后排造成1次50%物理伤害的追击',
    ability: { tid: 4201010163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4201010163, type_des: 4, show_name: 602501083, skill_icon: 'Icon_Skill_juexing.png', text: 601503074, detail_text: 0 },
    effectType: 'damage',
    targetType: 'priority-back-row',
  }),
  makeCatalogSkill({
    id: '321010171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 321010171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 321010171, type_des: 9, show_name: 6503226, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400126, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '321010172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 321010172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 321010172, type_des: 9, show_name: 6503227, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400127, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '321010173',
    name: '直击要害',
    type: 'Mastery',
    description: '进入战斗后，暴击率提升5%和暴击伤害加成提升10%',
    ability: { tid: 321010173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 321010173, type_des: 9, show_name: 6503228, skill_icon: 'mastery_skill_gold_01.png', text: 604400128, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '321010174',
    name: '伺机待发',
    type: 'Mastery',
    description: '普攻/绝招后，自身下一次终结技伤害提升15%',
    ability: { tid: 321010174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 321010174, type_des: 9, show_name: 6503229, skill_icon: 'mastery_skill_gold_02.png', text: 604400129, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }],
    triggers: [
      { triggerType: 'on-attack', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-skill-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }, priority: 0, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '321010175',
    name: '周密计划',
    type: 'Mastery',
    description: '释放终结技时，额外附加10%暴击率和15%暴击伤害',
    ability: { tid: 321010175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 321010175, type_des: 9, show_name: 6503230, skill_icon: 'mastery_skill_gold_03.png', text: 604400130, detail_text: 0 },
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
    skillId: '3201010111',
    kind: 'h2010101-ult-stun',
    requires: ['终结技有50%概率对敌方后排1个单位造成'],
    evidence: '终结技有50%概率对敌方后排1个单位造成【眩晕】',
    config: { chance: 0.50 },
  },
  {
    skillId: '3201010131',
    kind: 'h2010101-ignore-def',
    requires: ['攻击时无视目标20%的防御力'],
    evidence: '攻击时无视目标20%的防御力',
    config: { magnitude: 0.20 },
  },
  {
    skillId: '3201010151',
    kind: 'h2010101-left-arm',
    requires: ['终结技获得的最终伤害系数提升至30%，并解锁'],
    evidence: '终结技获得的最终伤害系数提升至30%，并解锁【左膀】（与瑞贝卡共同上阵时，进入战斗额外获得600点能量）',
    config: { extraUltDmgBonus: 0.20, partnerRole: 2010201, partnerEnergy: 600 },
  },
  {
    skillId: '4201010161',
    kind: 'h2010101-awake-ult-crit',
    requires: ['终结技附加20%最终暴击率'],
    evidence: '终结技附加20%最终暴击率',
    config: { magnitude: 0.20 },
  },
  {
    skillId: '4201010162',
    kind: 'h2010101-awake-pursuit',
    requires: ['普攻/绝招后对敌方后排造成1次30%物理伤害的追击'],
    evidence: '普攻/绝招后对敌方后排造成1次30%物理伤害的追击',
    config: { multiplier: 0.30 },
  },
  {
    skillId: '4201010163',
    kind: 'h2010101-awake-pursuit',
    requires: ['普攻/绝招后对敌方后排造成1次50%物理伤害的追击'],
    evidence: '普攻/绝招后对敌方后排造成1次50%物理伤害的追击',
    config: { multiplier: 0.50 },
  },
  {
    skillId: '321010174',
    kind: 'h2010101-mastery4-next-ult',
    requires: ['普攻/绝招后，自身下一次终结技伤害提升15%'],
    evidence: '普攻/绝招后，自身下一次终结技伤害提升15%',
    config: { magnitude: 0.15, replaceTriggers: true },
  },
  {
    skillId: '321010175',
    kind: 'h2010101-mastery5-ult-crit',
    requires: ['释放终结技时，额外附加10%暴击率和15%暴击伤害'],
    evidence: '释放终结技时，额外附加10%暴击率和15%暴击伤害',
    config: { critRate: 0.10, critDamage: 0.15, replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h2010101-ult-stun': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const candidates = enemyPriorityBackRow(state, unit.team);
      if (!candidates.length) return false;
      if ((state?.random ? state.random() : 0.5) >= 0.50) return null;
      const picked = pickRandom(candidates, 1, state)[0];
      if (!picked) return null;
      applyControlOrDebuff(unit, picked, {
        id: 'h2010101-lucky-stun',
        type: 'stun',
        statusType: 'stun',
        preventAction: true,
        duration: 1,
        round: Number(state?.round ?? 1),
        events: state?.events,
        actionId: payload?.actionId ?? state?.currentActionId ?? 0,
        abilityId: 3201010111,
      });
      return null;
    }, {});
    return { ultStunChance: 0.50 };
  },

  'h2010101-ignore-def': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h2010101-ignore-def',
      statType: 'ignore-defense',
      magnitude: 0.20,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3201010131',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { ignoreDefense: 0.20 };
  },

  'h2010101-left-arm': ({ unit, state }) => {
    unit.buffs ??= [];
    // Ultimate already includes +10% finalDamageBonus, so +20% lifts total to 30%.
    upsertModifier(unit.buffs, {
      id: 'h2010101-ult-dmg-upgrade',
      statType: 'damage-bonus',
      actionType: 'ultimate',
      magnitude: 0.20,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3201010151',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    const hasRebecca = livingTeam(state, unit.team).some(ally => Number(ally.role) === 2010201);
    if (hasRebecca) {
      grantEnergy(unit, 600);
    }
    return { extraUltDmgBonus: 0.20, leftArmTriggered: hasRebecca };
  },

  'h2010101-awake-ult-crit': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h2010101-awake-ult-crit',
      statType: 'crit-rate',
      actionType: 'ultimate',
      magnitude: 0.20,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '4201010161',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { ultCrit: 0.20 };
  },

  'h2010101-awake-pursuit': ({ unit }) => {
    ensureAwakePursuit(unit);
    return { pursuitMultiplier: hasSkill(unit, '4201010163') ? 0.50 : 0.30 };
  },

  'h2010101-mastery4-next-ult': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || !unit.alive) return false;
      if (payload?.actionType === 'attack') {
        unit.buffs ??= [];
        upsertModifier(unit.buffs, {
          id: 'h2010101-m4-next-ult',
          statType: 'damage-bonus',
          actionType: 'ultimate',
          magnitude: 0.15,
          durationType: 'trigger-count',
          remainingTriggers: 1,
          trigger: 'ultimate',
          source: unit.id,
          sourceSkill: '321010174',
        }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      } else if (payload?.actionType === 'ultimate') {
        removeModifierById(unit.buffs, 'h2010101-m4-next-ult', unit.id);
      }
      return null;
    }, {});
    return { mastery4NextUlt: 0.15 };
  },

  'h2010101-mastery5-ult-crit': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h2010101-m5-ult-crit',
        statModifiers: { 'crit-rate': 0.10, 'crit-damage': 0.15 },
        actionType: 'ultimate',
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '321010175',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, 'h2010101-m5-ult-crit', unit.id);
      return null;
    }, {});
    return { mastery5UltCrit: true };
  },
};
