/**
 * Hero 3020401 — 秘典魔女 (Quality 40 SR, Camp 3 元素, Profession 4 防御)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (45 【魔药防护】).
 * Note: Legacy metadata-fallback entry 6910001038 is intentionally untouched/omitted.
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  dealBonusDamage,
  effectiveMaxHp,
  grantEnergy,
  hasSkill,
  healUnit,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  pickLowestHp,
  proprietaryOf,
  registerHook,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 3020401;
export const HERO_NAME = '秘典魔女';

const M4_DR_ID = 'h3020401-m4-dr';

function isPotionGuardActive(unit, state) {
  const p = proprietaryOf(unit);
  if (!p.h3020401PotionGuardActive) return false;
  const round = Number(state?.round ?? 1);
  if (round > Number(p.h3020401PotionGuardUntilRound ?? 0)) {
    p.h3020401PotionGuardActive = false;
    return false;
  }
  return true;
}

function activatePotionGuard(unit, state) {
  const p = proprietaryOf(unit);
  const round = Number(state?.round ?? 1);
  p.h3020401PotionGuardActive = true;
  p.h3020401PotionGuardUntilRound = round + 2;
  // Clamp lethal single hits to 12% maxHp while 【魔药防护】 is active.
  if (!p.h3020401FatalGuardInstalled) {
    p.h3020401FatalGuardInstalled = true;
    const prevGuard = p.fatalGuard;
    p.fatalGuard = (target, info) => {
      if (p.h3020401PotionGuardActive) {
        const cap = Math.max(1, Math.floor(effectiveMaxHp(target) * 0.12));
        if (target.hp > cap) {
          return { survived: true, hp: target.hp - cap };
        }
      }
      return typeof prevGuard === 'function' ? prevGuard(target, info) : null;
    };
  }
}

function checkLowHpPassives(owner, state, actionId) {
  if (!owner?.alive) return;
  const p = proprietaryOf(owner);
  const threshold = hasSkill(owner, '4302040163') ? 0.45 : 0.35;
  const ratio = owner.hp / Math.max(1, effectiveMaxHp(owner));
  if (ratio >= threshold) return;

  if (hasSkill(owner, '3302040131') && !p.h3020401ReserveTriggered) {
    p.h3020401ReserveTriggered = true;
    healUnit(owner, owner, effectiveMaxHp(owner) * 0.12, state, { actionId });
    grantEnergy(owner, 200);
    activatePotionGuard(owner, state);
  }

  if (hasSkill(owner, '4302040161') && !p.h3020401A1HealTriggered) {
    p.h3020401A1HealTriggered = true;
    healUnit(owner, owner, effectiveMaxHp(owner) * 0.25, state, { actionId });
  }
}

function ensureLowHpHooks(unit) {
  const p = proprietaryOf(unit);
  if (p.h3020401LowHpHookRegistered) return;
  p.h3020401LowHpHookRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
    if (payload?.target?.id !== owner.id || !owner.alive) return false;
    const harm = payload?.harm;
    if (harm && !harm.dodged && !harm.isStatusTick && isPotionGuardActive(owner, state)) {
      const cap = Math.max(1, Math.floor(effectiveMaxHp(owner) * 0.12));
      const hpLoss = Number(harm.hpDamage ?? 0);
      if (hpLoss > cap) {
        owner.hp = Math.min(owner.maxHp, owner.hp + (hpLoss - cap));
      }
    }
    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    checkLowHpPassives(owner, state, actionId);
    return null;
  }, {});

  registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload) => {
    if (!p.h3020401PotionGuardActive) return false;
    if (Number(payload?.round ?? 1) >= Number(p.h3020401PotionGuardUntilRound ?? 0)) {
      p.h3020401PotionGuardActive = false;
    }
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2302040112',
    name: '不稳定魔药',
    type: 'Ultimate',
    description: '对前方列目标造成150%魔法伤害，并附加自身已损失生命值20%的真实伤害（不超过自身最大生命值的30%）',
    ability: { tid: 2302040112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2302040112, type_des: 3, show_name: 602500690, skill_icon: 'Icon_Skill_LinSai_n1.png', text: 601501060, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit-enemies',
      target: { targetType: 'enemy-column' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 1.5, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '2302040113',
    name: '不稳定魔药',
    type: 'Ultimate',
    description: '对前方列目标造成166%魔法伤害，并附加自身已损失生命值20%的真实伤害（不超过自身最大生命值的30%）',
    ability: { tid: 2302040113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2302040113, type_des: 3, show_name: 602500691, skill_icon: 'Icon_Skill_LinSai_n1.png', text: 601501061, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit-enemies',
      target: { targetType: 'enemy-column' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 1.66, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3302040111',
    name: '科研怪客',
    type: 'Passive',
    description: '施加终结技时，附加的已损失生命值伤害系数提升至30%',
    ability: { tid: 3302040111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3302040111, type_des: 2, show_name: 602500889, skill_icon: 'Icon_Skill_LinSai_b1.png', text: 601502175, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'enemy-column',
  }),
  makeCatalogSkill({
    id: '3302040131',
    name: '魔药储备',
    type: 'Passive',
    description: '生命低于35%时，恢复12%的最大生命值和200点能量，并且获得{0}，每场战斗仅生效1次',
    ability: { tid: 3302040131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3302040131, type_des: 2, show_name: 602500891, skill_icon: 'Icon_Skill_LinSai_b3.png', text: 601502177, detail_text: 0, feature: [45] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3302040151',
    name: '学者的职责',
    type: 'Passive',
    description: '每次普攻/绝招后，消耗自身当前生命值5%，为除自身外生命百分比最低队友回复施法者最大值生命值8%的血量，自己单独在场时无法生效',
    ability: { tid: 3302040151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3302040151, type_des: 2, show_name: 602500893, skill_icon: 'Icon_Skill_LinSai_b5.png', text: 601502179, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'lowest-hp-ally',
  }),
  makeCatalogSkill({
    id: '4302040161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '生命低于35%时，恢复25%的最大生命值，每场战斗生效1次',
    ability: { tid: 4302040161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4302040161, type_des: 4, show_name: 602501102, skill_icon: 'Icon_Skill_juexing.png', text: 601503105, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4302040162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '回复队友生命时，不再消耗自身生命',
    ability: { tid: 4302040162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4302040162, type_des: 4, show_name: 602501103, skill_icon: 'Icon_Skill_juexing.png', text: 601503106, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4302040163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【魔药储备】和恢复生命的条件调整为：生命低于45%',
    ability: { tid: 4302040163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4302040163, type_des: 4, show_name: 602501104, skill_icon: 'Icon_Skill_juexing.png', text: 601503107, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '332040171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 332040171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332040171, type_des: 9, show_name: 6503276, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400176, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent' }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', conditionKey: null, oncePerBattle: true, oncePerRound: false, maxTriggers: 0, cooldown: 0, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent' }, chance: 1 } }],
  }),
  makeCatalogSkill({
    id: '332040172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 332040172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332040172, type_des: 9, show_name: 6503277, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400177, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent' }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', conditionKey: null, oncePerBattle: true, oncePerRound: false, maxTriggers: 0, cooldown: 0, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent' }, chance: 1 } }],
  }),
  makeCatalogSkill({
    id: '332040173',
    name: '泰然自若',
    type: 'Mastery',
    description: '进入战斗后，抗暴率提升5%和暴击伤害减免提升10%',
    ability: { tid: 332040173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332040173, type_des: 9, show_name: 6503278, skill_icon: 'mastery_skill_blue_01.png', text: 604400178, detail_text: 0, feature: [] },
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
    id: '332040174',
    name: '盘石之固',
    type: 'Mastery',
    description: '普攻/绝招后，自身下一次受到伤害降低15%',
    ability: { tid: 332040174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332040174, type_des: 9, show_name: 6503279, skill_icon: 'mastery_skill_blue_02.png', text: 604400179, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'trigger-count', rounds: 0, triggers: 1, trigger: 'damage-taken' }, chance: 1, unique: true, refresh: true }],
  }),
  makeCatalogSkill({
    id: '332040175',
    name: '预备法术',
    type: 'Mastery',
    description: '前3回合，受到最终伤害降低8%，第3回合结束时回复自身5%的最大生命值',
    ability: { tid: 332040175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332040175, type_des: 9, show_name: 6503280, skill_icon: 'mastery_skill_blue_03.png', text: 604400180, detail_text: 0, feature: [] },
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
  ...['2302040112', '2302040113'].map(skillId => ({
    skillId,
    kind: 'h3020401-ultimate',
    requires: ['对前方列目标造成', '附加自身已损失生命值20%的真实伤害（不超过自身最大生命值的30%）'],
    evidence: '对前方列目标造成150%/166%魔法伤害，附加自身已损失生命20%（科研怪客30%）真伤（上限自身最大生命30%）',
    config: {},
  })),
  {
    skillId: '3302040111',
    kind: 'h3020401-slot2',
    requires: ['施加终结技时，附加的已损失生命值伤害系数提升至30%'],
    evidence: '终结技附加的已损失生命值伤害系数提升至30%',
    config: {},
  },
  {
    skillId: '3302040131',
    kind: 'h3020401-slot4',
    requires: ['生命低于35%时，恢复12%的最大生命值和200点能量，并且获得{0}，每场战斗仅生效1次'],
    evidence: '生命低于35%（觉醒3为45%）时恢复12%最大生命与200能量，获得【魔药防护】（单次受击上限12%最大生命，持续2回合），每场1次',
    config: {},
  },
  {
    skillId: '3302040151',
    kind: 'h3020401-slot6',
    requires: ['每次普攻/绝招后，消耗自身当前生命值5%，为除自身外生命百分比最低队友回复施法者最大值生命值8%的血量，自己单独在场时无法生效'],
    evidence: '普攻/绝招后消耗5%当前生命（觉醒2免消耗），为除自身外生命最低队友回复施法者8%最大生命',
    config: {},
  },
  {
    skillId: '4302040161',
    kind: 'h3020401-awakening1',
    requires: ['生命低于35%时，恢复25%的最大生命值，每场战斗生效1次'],
    evidence: '生命低于35%（觉醒3为45%）时恢复25%最大生命，每场1次',
    config: {},
  },
  {
    skillId: '4302040162',
    kind: 'h3020401-awakening2',
    requires: ['回复队友生命时，不再消耗自身生命'],
    evidence: '学者的职责回复队友生命时不再消耗自身生命',
    config: {},
  },
  {
    skillId: '4302040163',
    kind: 'h3020401-awakening3',
    requires: ['【魔药储备】和恢复生命的条件调整为：生命低于45%'],
    evidence: '【魔药储备】和觉醒1回血阈值调整为低于45%',
    config: {},
  },
  {
    skillId: '332040174',
    kind: 'h3020401-m4',
    requires: ['普攻/绝招后，自身下一次受到伤害降低15%'],
    evidence: '普攻/绝招后下一次受击伤害-15%',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h3020401-ultimate': ({ unit }) => {
    const p = proprietaryOf(unit);
    if (p.h3020401UltRegistered) return { registered: true };
    p.h3020401UltRegistered = true;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !owner.alive) return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const targets = livingEnemies(state, owner.team).filter(e => targetIds.has(e.id));
      if (!targets.length) return false;
      const maxHp = effectiveMaxHp(owner);
      const lostHp = Math.max(0, maxHp - owner.hp);
      const ratio = hasSkill(owner, '3302040111') ? 0.30 : 0.20;
      const cap = Math.floor(maxHp * 0.30);
      const trueDmg = Math.min(cap, Math.floor(lostHp * ratio));
      if (!(trueDmg > 0)) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      for (const target of targets) {
        dealBonusDamage(owner, target, trueDmg, state, {
          actionId,
          isTrueDamage: true,
          prompt: PROMPT.HARM_REAL,
        });
      }
      return null;
    }, {});
    return { ultimateLostHpTrueDmg: true };
  },

  'h3020401-slot2': () => ({ lostHpRatio: 0.30 }),

  'h3020401-slot4': ({ unit }) => {
    ensureLowHpHooks(unit);
    return { potionReserve: true };
  },

  'h3020401-slot6': ({ unit }) => {
    ensureLowHpHooks(unit);
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'attack' || !owner.alive) return false;
      const others = livingTeam(state, owner.team).filter(a => a.id !== owner.id);
      if (!others.length) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      if (!hasSkill(owner, '4302040162')) {
        const hpCost = Math.floor(owner.hp * 0.05);
        if (hpCost > 0) {
          owner.hp = Math.max(1, owner.hp - hpCost);
          checkLowHpPassives(owner, state, actionId);
        }
      }
      const target = pickLowestHp(others, 1)[0];
      if (target) {
        healUnit(owner, target, effectiveMaxHp(owner) * 0.08, state, { actionId });
      }
      return null;
    }, {});
    return { scholarDuty: true };
  },

  'h3020401-awakening1': ({ unit }) => {
    ensureLowHpHooks(unit);
    return { lowHpHeal25: true };
  },

  'h3020401-awakening2': () => ({ noSelfHpCost: true }),

  'h3020401-awakening3': ({ unit }) => {
    ensureLowHpHooks(unit);
    return { lowHpThreshold: 0.45 };
  },

  'h3020401-m4': ({ unit }) => {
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
        sourceSkill: '332040174',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    return { mastery4NextHitDR: 0.15 };
  },
};
