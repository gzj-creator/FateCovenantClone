/**
 * Hero 3020301 — 闪耀甜心 (Quality 40 SR, Camp 3 元素, Profession 4 防御)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (13 【低调偶像】).
 * Note: Legacy metadata-fallback entry 6910001037 is intentionally untouched/omitted.
 */

import {
  PROPRIETARY_HOOKS,
  effectiveAttack,
  grantEnergy,
  hasSkill,
  healUnit,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  proprietaryOf,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 3020301;
export const HERO_NAME = '闪耀甜心';

const LOWKEY_EVASION_ID = 'h3020301-lowkey-evasion';
const FAN_BONUS_ID = 'h3020301-fan-bonus';
const EVASION_STACK_ID = 'h3020301-evasion-stack';
const M4_DR_ID = 'h3020301-m4-dr';

function syncFanBonus(unit, state) {
  if (!unit?.alive || !hasSkill(unit, '3302030131')) return;
  const allies = livingTeam(state, unit.team).length;
  const enemies = livingEnemies(state, unit.team).length;
  if (allies >= enemies) {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: FAN_BONUS_ID,
      statModifiers: {
        'hit-rate': 0.15,
        'evasion': 0.15,
      },
      durationType: 'permanent',
      dispellable: false,
      source: unit.id,
      sourceSkill: '3302030131',
    }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 0) });
  } else {
    removeModifierById(unit.buffs, FAN_BONUS_ID, unit.id);
  }
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2302030112',
    name: '爱豆成名曲',
    type: 'Ultimate',
    description: '对敌方前排目标造成114%的魔法伤害，且使自身进入{0}状态',
    ability: { tid: 2302030112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2302030112, type_des: 3, show_name: 602500694, skill_icon: 'Icon_Skill_AoLili_n2.png', text: 601501058, detail_text: 0, feature: [13] },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit-enemies',
      target: { targetType: 'priority-enemy-row' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 1.14, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '2302030113',
    name: '爱豆成名曲',
    type: 'Ultimate',
    description: '对敌方前排目标造成127%的魔法伤害，且使自身进入{0}状态',
    ability: { tid: 2302030113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2302030113, type_des: 3, show_name: 602500695, skill_icon: 'Icon_Skill_AoLili_n2.png', text: 601501059, detail_text: 0, feature: [13] },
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
    id: '3302030111',
    name: '偶像的信息保密',
    type: 'Passive',
    description: '{0}状态下100%闪避下1次受到的终结技伤害',
    ability: { tid: 3302030111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3302030111, type_des: 2, show_name: 602500899, skill_icon: 'Icon_Skill_AoLili_b1.png', text: 601502170, detail_text: 0, feature: [13] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3302030131',
    name: '偶像的涨粉回馈',
    type: 'Passive',
    description: '我方在场人数大于等于敌方时，自身最终命中率和最终闪避率提高15%',
    ability: { tid: 3302030131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3302030131, type_des: 2, show_name: 602500901, skill_icon: 'Icon_Skill_AoLili_b3.png', text: 601502172, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3302030151',
    name: '最棒的现场演出',
    type: 'Passive',
    description: '每次成功闪避后，使我方全体获得120点能量',
    ability: { tid: 3302030151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3302030151, type_des: 2, show_name: 602500903, skill_icon: 'Icon_Skill_AoLili_b5.png', text: 601502174, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4302030161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每次受到普攻/绝招或者终结技时，获得2%的最终闪避率，最高叠加至10%，每次成功闪避后重新计算',
    ability: { tid: 4302030161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4302030161, type_des: 4, show_name: 602501108, skill_icon: 'Icon_Skill_juexing.png', text: 601503102, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4302030162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每次受到普攻/绝招或者终结技时，获得4%的最终闪避率，最高叠加至20%，每次成功闪避后重新计算',
    ability: { tid: 4302030162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4302030162, type_des: 4, show_name: 602501109, skill_icon: 'Icon_Skill_juexing.png', text: 601503103, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4302030163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每次闪避后回复攻击力60%的生命值',
    ability: { tid: 4302030163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4302030163, type_des: 4, show_name: 602501110, skill_icon: 'Icon_Skill_juexing.png', text: 601503104, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '332030171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 332030171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332030171, type_des: 9, show_name: 6503271, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400171, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent' }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', conditionKey: null, oncePerBattle: true, oncePerRound: false, maxTriggers: 0, cooldown: 0, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent' }, chance: 1 } }],
  }),
  makeCatalogSkill({
    id: '332030172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 332030172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332030172, type_des: 9, show_name: 6503272, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400172, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent' }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', conditionKey: null, oncePerBattle: true, oncePerRound: false, maxTriggers: 0, cooldown: 0, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent' }, chance: 1 } }],
  }),
  makeCatalogSkill({
    id: '332030173',
    name: '泰然自若',
    type: 'Mastery',
    description: '进入战斗后，抗暴率提升5%和暴击伤害减免提升10%',
    ability: { tid: 332030173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332030173, type_des: 9, show_name: 6503273, skill_icon: 'mastery_skill_pink_01.png', text: 604400173, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-resist', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent' }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage-reduction', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent' }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-round-start', conditionKey: null, oncePerBattle: true, oncePerRound: false, maxTriggers: 0, cooldown: 0, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-resist', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent' }, chance: 1 } },
      { triggerType: 'on-round-start', conditionKey: null, oncePerBattle: true, oncePerRound: false, maxTriggers: 0, cooldown: 0, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage-reduction', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent' }, chance: 1 } },
    ],
  }),
  makeCatalogSkill({
    id: '332030174',
    name: '盘石之固',
    type: 'Mastery',
    description: '普攻/绝招后，自身下一次受到伤害降低15%',
    ability: { tid: 332030174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332030174, type_des: 9, show_name: 6503274, skill_icon: 'mastery_skill_pink_02.png', text: 604400174, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'trigger-count', rounds: 0, triggers: 1, trigger: 'damage-taken' }, chance: 1, unique: true, refresh: true }],
  }),
  makeCatalogSkill({
    id: '332030175',
    name: '偶像特权',
    type: 'Mastery',
    description: '前3回合，受到最终伤害降低8%，第3回合结束时回复自身5%的最大生命值',
    ability: { tid: 332030175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332030175, type_des: 9, show_name: 6503275, skill_icon: 'mastery_skill_pink_03.png', text: 604400175, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }],
    triggers: [
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 3, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 }, priority: 0 },
      { triggerType: 'on-round-end', condition: null, conditionKey: 'round-3', cooldown: 0, maxTriggers: 0, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05 }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }, priority: 0 },
    ],
  }),
];

export const RULES = [
  ...['2302030112', '2302030113'].map(skillId => ({
    skillId,
    kind: 'h3020301-ultimate',
    requires: ['对敌方前排目标造成', '且使自身进入{0}状态'],
    evidence: '对敌方前排造成114%/127%魔法伤害并进入【低调偶像】（受下次终结技时+80%最终闪避，偶像的信息保密时100%闪避，触发后失效，持续1回合）',
    config: {},
  })),
  {
    skillId: '3302030111',
    kind: 'h3020301-slot2',
    requires: ['{0}状态下100%闪避下1次受到的终结技伤害'],
    evidence: '【低调偶像】状态下100%闪避下1次终结技伤害',
    config: {},
  },
  {
    skillId: '3302030131',
    kind: 'h3020301-slot4',
    requires: ['我方在场人数大于等于敌方时，自身最终命中率和最终闪避率提高15%'],
    evidence: '我方在场人数>=敌方时自身最终命中与最终闪避+15%',
    config: {},
  },
  {
    skillId: '3302030151',
    kind: 'h3020301-slot6',
    requires: ['每次成功闪避后，使我方全体获得120点能量'],
    evidence: '每次成功闪避后我方全体+120能量',
    config: {},
  },
  {
    skillId: '4302030161',
    kind: 'h3020301-awakening-evasion',
    requires: ['每次受到普攻/绝招或者终结技时，获得2%的最终闪避率，最高叠加至10%，每次成功闪避后重新计算'],
    evidence: '受普攻/绝招或终结技时+2%最终闪避（最高10%），成功闪避后重置',
    config: { tier: 1 },
  },
  {
    skillId: '4302030162',
    kind: 'h3020301-awakening-evasion',
    requires: ['每次受到普攻/绝招或者终结技时，获得4%的最终闪避率，最高叠加至20%，每次成功闪避后重新计算'],
    evidence: '受普攻/绝招或终结技时+4%最终闪避（最高20%），成功闪避后重置',
    config: { tier: 2 },
  },
  {
    skillId: '4302030163',
    kind: 'h3020301-awakening3',
    requires: ['每次闪避后回复攻击力60%的生命值'],
    evidence: '每次闪避后回复60%攻击力生命值',
    config: {},
  },
  {
    skillId: '332030174',
    kind: 'h3020301-m4',
    requires: ['普攻/绝招后，自身下一次受到伤害降低15%'],
    evidence: '普攻/绝招后下一次受击伤害-15%',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h3020301-ultimate': ({ unit }) => {
    const p = proprietaryOf(unit);
    if (p.h3020301UltRegistered) return { registered: true };
    p.h3020301UltRegistered = true;

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      // Clean up temporary evasion/dodge markers from any enemy ultimate action.
      if (p.h3020301LowkeySetDodge) {
        p.h3020301LowkeySetDodge = false;
        p.guaranteedDodgeReady = false;
      }
      removeModifierById(owner.buffs, LOWKEY_EVASION_ID, owner.id);

      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !owner.alive) return false;
      const round = Number(state?.round ?? 1);
      p.h3020301LowkeyActive = true;
      p.h3020301LowkeyExpiresRound = round + 1;
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (!owner.alive || !p.h3020301LowkeyActive) return false;
      if (!payload?.actor || payload.actor.team === owner.team || payload?.actionType !== 'ultimate') return false;
      if (hasSkill(owner, '3302030111')) {
        p.guaranteedDodgeReady = true;
        p.h3020301LowkeySetDodge = true;
      } else {
        owner.buffs ??= [];
        upsertModifier(owner.buffs, {
          id: LOWKEY_EVASION_ID,
          statType: 'evasion',
          magnitude: 0.80,
          durationType: 'permanent',
          source: owner.id,
          sourceSkill: '2302030112',
        }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ON_DODGE, (owner, payload) => {
      if (payload?.target?.id !== owner.id || payload?.actionType !== 'ultimate' || !p.h3020301LowkeyActive) return false;
      p.h3020301LowkeyActive = false;
      p.h3020301LowkeySetDodge = false;
      removeModifierById(owner.buffs, LOWKEY_EVASION_ID, owner.id);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      if (payload?.target?.id !== owner.id || payload?.actionType !== 'ultimate' || !p.h3020301LowkeyActive) return false;
      if (payload?.harm?.isStatusTick || payload?.harm?.isConduction) return false;
      p.h3020301LowkeyActive = false;
      p.h3020301LowkeySetDodge = false;
      removeModifierById(owner.buffs, LOWKEY_EVASION_ID, owner.id);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload) => {
      if (!p.h3020301LowkeyActive) return false;
      if (Number(payload?.round ?? 1) >= Number(p.h3020301LowkeyExpiresRound ?? 0)) {
        p.h3020301LowkeyActive = false;
      }
      return null;
    }, {});

    return { lowkeyIdol: true };
  },

  'h3020301-slot2': () => ({ guaranteedUltimateDodge: true }),

  'h3020301-slot4': ({ unit, state }) => {
    syncFanBonus(unit, state);
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      syncFanBonus(owner, hookState);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      syncFanBonus(owner, hookState);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
      syncFanBonus(owner, hookState);
      return null;
    }, {});
    return { fanOutnumberBonus: 0.15 };
  },

  'h3020301-slot6': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ON_DODGE, (owner, payload, state) => {
      if (!owner.alive || payload?.target?.id !== owner.id) return false;
      for (const ally of livingTeam(state, owner.team)) {
        grantEnergy(ally, 120);
      }
      return null;
    }, {});
    return { dodgeTeamEnergy: 120 };
  },

  'h3020301-awakening-evasion': ({ unit }) => {
    const p = proprietaryOf(unit);
    if (p.h3020301EvasionStackRegistered) return { registered: true };
    p.h3020301EvasionStackRegistered = true;
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (!owner.alive || payload?.target?.id !== owner.id) return false;
      if (payload?.harm?.dodged || payload?.harm?.isStatusTick || payload?.harm?.isConduction) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      const isA2 = hasSkill(owner, '4302030162');
      const perStack = isA2 ? 0.04 : 0.02;
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: EVASION_STACK_ID,
        statType: 'evasion',
        magnitude: perStack,
        durationType: 'permanent',
        dispellable: false,
        source: owner.id,
        sourceSkill: isA2 ? '4302030162' : '4302030161',
      }, { maxStacks: 5, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ON_DODGE, (owner, payload) => {
      if (payload?.target?.id !== owner.id) return false;
      removeModifierById(owner.buffs, EVASION_STACK_ID, owner.id);
      return null;
    }, {});
    return { stackingEvasionOnHit: true };
  },

  'h3020301-awakening3': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ON_DODGE, (owner, payload, state) => {
      if (!owner.alive || payload?.target?.id !== owner.id) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      healUnit(owner, owner, effectiveAttack(owner) * 0.60, state, { actionId });
      return null;
    }, {});
    return { dodgeHealAtkRatio: 0.60 };
  },

  'h3020301-m4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'attack' || !owner.alive) return false;
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: M4_DR_ID,
        statType: 'damage-reduction',
        magnitude: 0.15,
        durationType: 'trigger-count',
        remainingTriggers: 1,
        trigger: 'damage-taken',
        unique: true,
        refresh: true,
        source: owner.id,
        sourceSkill: '332030174',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    return { mastery4NextHitDR: 0.15 };
  },
};
