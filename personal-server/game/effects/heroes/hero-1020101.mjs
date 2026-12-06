/**
 * Hero 1020101 — 深海歌姬 (Sea Singer, Quality 40 SR Support)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (30 【持续回复】, 31 【怜惜】).
 */

import {
  PROPRIETARY_HOOKS,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  effectiveAttack,
  effectiveMaxHp,
  grantEnergy,
  hasSkill,
  healUnit,
  livingTeam,
  makeCatalogSkill,
  pickLowestHp,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 1020101;
export const HERO_NAME = '深海歌姬';

const CONTINUOUS_HEAL_ID = 'h1020101-continuous-heal';
const SONG_HEAL_BONUS_ID = 'h1020101-song-heal-bonus';
const PITY_DR_ID = 'h1020101-pity-dr';
const AWK2_CRIT_ID = 'h1020101-awk2-crit';

function syncPityDr(unit, state) {
  if (!unit?.alive) {
    removeModifierById(unit?.buffs, PITY_DR_ID, unit?.id);
    return;
  }
  const hasOtherAlly = livingTeam(state, unit.team).some(ally => ally.id !== unit.id);
  if (!hasOtherAlly) {
    removeModifierById(unit.buffs, PITY_DR_ID, unit.id);
    return;
  }
  const shareRatio = hasSkill(unit, '4102010161') ? 0.35 : 0.15;
  unit.buffs ??= [];
  upsertModifier(unit.buffs, {
    id: PITY_DR_ID,
    statType: 'damage-reduction',
    magnitude: shareRatio,
    dispellable: false,
    durationType: 'permanent',
    source: unit.id,
    sourceSkill: '3102010151',
  }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 0 });
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2102010112',
    name: '生命之歌',
    type: 'Ultimate',
    description: '治疗我方生命最低的目标，为其恢复施法者150%攻击力的生命值（不超过自身最大生命值的100%）；若目标生命值低于25%，则回复量提升25%',
    ability: { tid: 2102010112, type: 2, dmg_type: 2, effect_type: 3, run_type: 3 },
    abilityDes: { tid: 2102010112, type_des: 3, show_name: 602500639, skill_icon: 'Icon_Skill_paer_n1.png', text: 601501005, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'lowest-hp-ally',
    energyCost: 1000,
    effects: [{
      target: { targetType: 'lowest-hp-ally' },
      effect: {
        type: 'heal',
        healType: 'percent-attack',
        multiplier: 1.5,
        maxHealPercentActorMaxHp: 1,
        lowHpBonus: { threshold: 0.25, magnitude: 0.25 },
      },
    }],
  }),
  makeCatalogSkill({
    id: '2102010113',
    name: '生命之歌',
    type: 'Ultimate',
    description: '治疗我方生命最低的目标，为其恢复施法者166%攻击力的生命值（不超过自身最大生命值的110%）；若目标生命值低于25%，则回复量提升25%',
    ability: { tid: 2102010113, type: 2, dmg_type: 2, effect_type: 3, run_type: 3 },
    abilityDes: { tid: 2102010113, type_des: 3, show_name: 602500640, skill_icon: 'Icon_Skill_paer_n1.png', text: 601501006, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'lowest-hp-ally',
    energyCost: 1000,
    effects: [{
      target: { targetType: 'lowest-hp-ally' },
      effect: {
        type: 'heal',
        healType: 'percent-attack',
        multiplier: 1.66,
        maxHealPercentActorMaxHp: 1.1,
        lowHpBonus: { threshold: 0.25, magnitude: 0.25 },
      },
    }],
  }),
  makeCatalogSkill({
    id: '3102010111',
    name: '深海余音',
    type: 'Passive',
    description: '终结技会为目标施加{0}',
    ability: { tid: 3102010111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3102010111, type_des: 2, show_name: 602500759, skill_icon: 'Icon_Skill_paer_b1.png', text: 601502025, detail_text: 0, feature: [30] },
    effectType: 'heal',
    targetType: 'lowest-hp-ally',
  }),
  makeCatalogSkill({
    id: '3102010131',
    name: '引吭高歌',
    type: 'Passive',
    description: '每回合开始时提升自己5%治疗量，最多提升15%，持续到战斗结束\n自己每受到3次攻击，回复自己攻击力40%的生命和200点能量，每回合限触发1次',
    ability: { tid: 3102010131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3102010131, type_des: 2, show_name: 602500761, skill_icon: 'Icon_Skill_paer_b3.png', text: 601502027, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3102010151',
    name: '灵魂乐章',
    type: 'Passive',
    description: '深海歌姬在场时获得{0}',
    ability: { tid: 3102010151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3102010151, type_des: 2, show_name: 602500763, skill_icon: 'Icon_Skill_paer_b5.png', text: 601502029, detail_text: 0, feature: [31] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4102010161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}效果得到强化，降低伤害提升至35%',
    ability: { tid: 4102010161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4102010161, type_des: 4, show_name: 602501024, skill_icon: 'Icon_Skill_juexing.png', text: 601503015, detail_text: 0, feature: [31] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4102010162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '回合开始时，我方全体提高8%暴击率和8%的暴击伤害，持续3回合，仅触发1次',
    ability: { tid: 4102010162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4102010162, type_des: 4, show_name: 602501025, skill_icon: 'Icon_Skill_juexing.png', text: 601503016, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4102010163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}生效时，友军分担伤害时，伤害减少20%',
    ability: { tid: 4102010163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4102010163, type_des: 4, show_name: 602501026, skill_icon: 'Icon_Skill_juexing.png', text: 601503017, detail_text: 0, feature: [31] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '312010171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 312010171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312010171, type_des: 9, show_name: 6503131, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400031, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true },
      duration: { durationType: 'permanent', rounds: 0 },
      chance: 1,
    }],
    triggers: [{
      triggerType: 'on-round-start',
      oncePerBattle: true,
      oncePerRound: false,
      maxTriggers: 1,
      cooldown: 0,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    }],
  }),
  makeCatalogSkill({
    id: '312010172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 312010172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312010172, type_des: 9, show_name: 6503132, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400032, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true },
      duration: { durationType: 'permanent', rounds: 0 },
      chance: 1,
    }],
    triggers: [{
      triggerType: 'on-round-start',
      oncePerBattle: true,
      oncePerRound: false,
      maxTriggers: 1,
      cooldown: 0,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    }],
  }),
  makeCatalogSkill({
    id: '312010173',
    name: '超群技艺',
    type: 'Mastery',
    description: '进入战斗后，异常状态命中和异常状态抗性提升10%',
    ability: { tid: 312010173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312010173, type_des: 9, show_name: 6503133, skill_icon: 'mastery_skill_blue_01.png', text: 604400033, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'status-hit', magnitude: 0.1, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'status-resist', magnitude: 0.1, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    ],
    triggers: [
      {
        triggerType: 'on-round-start',
        oncePerBattle: true,
        oncePerRound: false,
        maxTriggers: 1,
        cooldown: 0,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'status-hit', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
      },
      {
        triggerType: 'on-round-start',
        oncePerBattle: true,
        oncePerRound: false,
        maxTriggers: 1,
        cooldown: 0,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'status-resist', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
      },
    ],
  }),
  makeCatalogSkill({
    id: '312010174',
    name: '回春妙手',
    type: 'Mastery',
    description: '普攻/绝招后，为我方生命最低目标恢复30%攻击的生命',
    ability: { tid: 312010174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312010174, type_des: 9, show_name: 6503134, skill_icon: 'mastery_skill_blue_02.png', text: 604400034, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'lowest-hp-ally',
    effects: [{
      target: { targetType: 'lowest-hp-ally' },
      effect: { type: 'heal', healType: 'percent-attack', multiplier: 0.3, overheal: false },
      duration: { durationType: 'instant' },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '312010175',
    name: '兰芷蕙心',
    type: 'Mastery',
    description: '释放终结技时，额外恢复目标5%最大生命',
    ability: { tid: 312010175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312010175, type_des: 9, show_name: 6503135, skill_icon: 'mastery_skill_blue_03.png', text: 604400035, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'lowest-hp-ally',
    effects: [{
      target: { targetType: 'lowest-hp-ally' },
      effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05, overheal: false },
      duration: { durationType: 'instant' },
      chance: 1,
    }],
  }),
];

export const RULES = [
  {
    skillId: '3102010111',
    kind: 'h1020101-echo-regen',
    requires: ['终结技会为目标施加{0}'],
    evidence: '终结技会为目标施加【持续回复】：每回合回复施法者攻击力15%的血量，持续2回合',
    config: {},
  },
  {
    skillId: '3102010131',
    kind: 'h1020101-loud-song',
    requires: ['每回合开始时提升自己5%治疗量，最多提升15%', '自己每受到3次攻击，回复自己攻击力40%的生命和200点能量'],
    evidence: '每回合开始时提升自己5%治疗量，最多提升15%，持续到战斗结束；自己每受到3次攻击，回复自己攻击力40%的生命和200点能量，每回合限触发1次',
    config: {},
  },
  {
    skillId: '3102010151',
    kind: 'h1020101-pity',
    requires: ['深海歌姬在场时获得{0}'],
    evidence: '深海歌姬在场时获得【怜惜】：由友方全体分担15%来自敌方冒险者的伤害，该效果无法被清除',
    config: {},
  },
  {
    skillId: '4102010161',
    kind: 'h1020101-awk1',
    requires: ['效果得到强化，降低伤害提升至35%'],
    evidence: '【怜惜】效果得到强化，降低伤害提升至35%',
    config: {},
  },
  {
    skillId: '4102010162',
    kind: 'h1020101-awk2',
    requires: ['回合开始时，我方全体提高8%暴击率和8%的暴击伤害，持续3回合，仅触发1次'],
    evidence: '回合开始时，我方全体提高8%暴击率和8%的暴击伤害，持续3回合，仅触发1次',
    config: {},
  },
  {
    skillId: '4102010163',
    kind: 'h1020101-awk3',
    requires: ['生效时，友军分担伤害时，伤害减少20%'],
    evidence: '【怜惜】生效时，友军分担伤害时，伤害减少20%',
    config: {},
  },
  {
    skillId: '312010174',
    kind: 'h1020101-m4',
    requires: ['普攻/绝招后，为我方生命最低目标恢复30%攻击的生命'],
    evidence: '普攻/绝招后，为我方生命最低目标恢复30%攻击的生命',
    config: { replaceTriggers: true },
  },
  {
    skillId: '312010175',
    kind: 'h1020101-m5',
    requires: ['释放终结技时，额外恢复目标5%最大生命'],
    evidence: '释放终结技时，额外恢复目标5%最大生命',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h1020101-echo-regen': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const targets = targetIds.size
        ? livingTeam(state, unit.team).filter(ally => targetIds.has(ally.id))
        : pickLowestHp(livingTeam(state, unit.team), 1);
      const round = Number(state?.round ?? 1);
      for (const ally of targets) {
        ally.buffs ??= [];
        const existing = ally.buffs.find(b => b.id === CONTINUOUS_HEAL_ID && b.source === unit.id);
        if (existing) {
          existing.remainingTicks = 2;
          existing.remainingRounds = 2;
          existing.duration = 2;
          existing.appliedRound = round;
        } else {
          ally.buffs.push({
            id: CONTINUOUS_HEAL_ID,
            type: 'continuous-heal',
            dispellable: true,
            durationType: 'timed',
            duration: 2,
            remainingRounds: 2,
            remainingTicks: 2,
            appliedRound: round,
            source: unit.id,
            sourceSkill: '3102010111',
          });
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      const round = Number(payload?.round ?? state?.round ?? 1);
      for (const ally of livingTeam(state, unit.team)) {
        const buff = ally.buffs?.find(b => b.id === CONTINUOUS_HEAL_ID && b.source === unit.id);
        if (!buff || !(buff.remainingTicks > 0) || buff.appliedRound === round) continue;
        buff.remainingTicks -= 1;
        healUnit(unit, ally, effectiveAttack(unit) * 0.15, state, { actionId: 0 });
        if (buff.remainingTicks <= 0) {
          removeModifierById(ally.buffs, CONTINUOUS_HEAL_ID, unit.id);
        }
      }
      return null;
    }, {});

    return { echoRegen: true };
  },

  'h1020101-loud-song': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (!unit.alive) return false;
      const round = Number(payload?.round ?? state?.round ?? 1);
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: SONG_HEAL_BONUS_ID,
        statType: 'heal-bonus',
        magnitude: 0.05,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '3102010131',
      }, { maxStacks: 3, stacksToAdd: 1, round });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (!unit.alive) return false;
      if (payload?.target?.id !== unit.id) return false;
      if (payload?.actor?.team === unit.team) return false;
      if (!payload?.harm || payload.harm.dodged || payload.harm.isStatusTick || payload.harm.isConduction) return false;
      const prop = proprietaryOf(unit);
      prop.h1020101HitCount = (prop.h1020101HitCount || 0) + 1;
      if (prop.h1020101HitCount < 3) return false;
      const round = Number(state?.round ?? 1);
      const key = counterKey('h1020101-song-proc', round, unit.id);
      if (readCounter(unit, key) >= 1) return false;
      prop.h1020101HitCount -= 3;
      bumpCounter(unit, key, 1);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      healUnit(unit, unit, effectiveAttack(unit) * 0.40, state, { actionId });
      grantEnergy(unit, 200);
      return null;
    }, {});

    return { loudSong: true };
  },

  'h1020101-pity': ({ unit, state }) => {
    syncPityDr(unit, state);

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      syncPityDr(unit, hookState);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      if (!unit.alive) return false;
      if (payload?.target?.id !== unit.id) return false;
      if (!payload?.actor || payload.actor.team === unit.team) return false;
      if (payload?.actionType === 'artifact') return false;
      const harm = payload?.harm;
      if (!harm || harm.dodged || harm.isStatusTick || harm.isConduction) return false;
      const otherAllies = livingTeam(hookState, unit.team).filter(ally => ally.id !== unit.id);
      if (!otherAllies.length) return false;

      const shareRatio = hasSkill(unit, '4102010161') ? 0.35 : 0.15;
      const rawTaken = Number(harm.value ?? 0);
      if (!(rawTaken > 0)) return false;
      // Reconstruct the portion redirected from Sea Singer's pre-pity damage.
      let sharedTotal = Math.floor(rawTaken * shareRatio / Math.max(0.1, 1 - shareRatio));
      if (hasSkill(unit, '4102010163')) {
        sharedTotal = Math.floor(sharedTotal * 0.80);
      }
      if (!(sharedTotal > 0)) return false;
      const perAlly = Math.max(1, Math.floor(sharedTotal / otherAllies.length));
      const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;
      for (const ally of otherAllies) {
        dealBonusDamage(payload.actor, ally, perAlly, hookState, {
          actionId,
          isTrueDamage: true,
          isConduction: true,
          isStatusTick: true,
        });
      }
      return null;
    }, {});

    return { pity: true };
  },

  'h1020101-awk1': ({ unit, state }) => {
    if (hasSkill(unit, '3102010151')) syncPityDr(unit, state);
    return { pityUpgrade: 0.35 };
  },

  'h1020101-awk2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (!unit.alive) return false;
      const round = Number(payload?.round ?? state?.round ?? 1);
      for (const ally of livingTeam(state, unit.team)) {
        ally.buffs ??= [];
        upsertModifier(ally.buffs, {
          id: AWK2_CRIT_ID,
          statModifiers: { 'crit-rate': 0.08, 'crit-damage': 0.08 },
          durationType: 'timed',
          duration: 3,
          remainingRounds: 3,
          source: unit.id,
          sourceSkill: '4102010162',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }
      return null;
    }, { oncePerBattle: true });
    return { awk2Crit: true };
  },

  'h1020101-awk3': () => ({ pityShareReduction: 0.20 }),

  'h1020101-m4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      const target = pickLowestHp(livingTeam(state, unit.team), 1)[0];
      if (!target) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      healUnit(unit, target, effectiveAttack(unit) * 0.30, state, { actionId });
      return null;
    }, {});
    return { m4Heal: 0.30 };
  },

  'h1020101-m5': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const targets = targetIds.size
        ? livingTeam(state, unit.team).filter(ally => targetIds.has(ally.id))
        : pickLowestHp(livingTeam(state, unit.team), 1);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      for (const ally of targets) {
        healUnit(unit, ally, effectiveMaxHp(ally) * 0.05, state, { actionId });
      }
      return null;
    }, {});
    return { m5BonusHeal: 0.05 };
  },
};
