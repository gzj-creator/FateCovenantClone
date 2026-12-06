/**
 * Hero 2020501 — 炎拳 (Quality 40 SR, Camp 2 古域, Profession 3 辅助)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (9 【链锁】).
 * Note: Legacy metadata-fallback entry 6910001026 is intentionally untouched/omitted.
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  applyControlOrDebuff,
  dealBonusDamage,
  effectiveMaxHp,
  hasSkill,
  isBackLoc,
  isFrontLoc,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  proprietaryOf,
  registerHook,
  removeModifierById,
  statTotal,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 2020501;
export const HERO_NAME = '炎拳';

const LIANSUO_ID = 'h2020501-liansuo';
const ULT_HIT_ID = 'h2020501-ult-hit';
const FLAME_FRONT_ID = 'h2020501-flame-front';
const FLAME_BACK_ID = 'h2020501-flame-back';

// 2x3 formation orthogonal neighbors (前后左右):
// Front row: 1, 2, 3 | Back row: 4, 5, 6
const ADJACENT_LOCS = Object.freeze({
  1: [2, 4],
  2: [1, 3, 5],
  3: [2, 6],
  4: [1, 5],
  5: [2, 4, 6],
  6: [3, 5],
});

function statusChance(actor, target, baseChance) {
  return Math.max(0, Math.min(1, baseChance + statTotal(actor, 'status-hit') - statTotal(target, 'status-resist')));
}

function applyLiansuo(actor, target, state, actionId, sourceSkill) {
  if (!target?.alive) return null;
  const statModifiers = {};
  if (hasSkill(actor, '4202050161')) statModifiers['damage-bonus'] = -0.10;
  if (hasSkill(actor, '4202050162')) statModifiers['damage-reduction'] = -0.10;
  if (hasSkill(actor, '322050175')) {
    statModifiers['crit-rate'] = -0.05;
    statModifiers['evasion'] = -0.05;
  }
  return applyControlOrDebuff(actor, target, {
    id: LIANSUO_ID,
    type: 'chain',
    statusType: 'chain',
    ...(Object.keys(statModifiers).length ? { statModifiers } : {}),
    duration: 2,
    maxStacks: 1,
    stacks: 1,
    dispellable: true,
    round: Number(state?.round ?? 1),
    events: state?.events,
    actionId,
    abilityId: Number(sourceSkill) || 0,
  });
}

function ensureLiansuoDeathHook(unit) {
  const p = proprietaryOf(unit);
  if (p.h2020501DeathHookRegistered) return;
  p.h2020501DeathHookRegistered = true;
  registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
    const dead = payload?.unit;
    if (!dead) return false;
    const debuff = dead.debuffs?.find(entry => entry.id === LIANSUO_ID && entry.source === owner.id);
    if (!debuff) return false;
    removeModifierById(dead.debuffs, LIANSUO_ID, owner.id);

    const neighbors = new Set(ADJACENT_LOCS[Number(dead.loc)] ?? []);
    if (!neighbors.size) return null;
    const upgraded = hasSkill(owner, '3202050131');
    const rawDamage = upgraded
      ? Math.min(Math.floor(effectiveMaxHp(owner) * 0.20), Math.floor(effectiveMaxHp(dead) * 0.15))
      : Math.floor(effectiveMaxHp(dead) * 0.10);
    if (!(rawDamage > 0)) return null;

    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    for (const peer of livingTeam(state, dead.team)) {
      if (peer.id === dead.id || !neighbors.has(Number(peer.loc))) continue;
      dealBonusDamage(owner, peer, rawDamage, state, {
        actionId,
        isTrueDamage: true,
        prompt: PROMPT.HARM_REAL,
      });
    }
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2202050112',
    name: '男儿热浪',
    type: 'Ultimate',
    description: '对敌方全体目标造成75%的物理伤害，有50%概率对目标施加{0}',
    ability: { tid: 2202050112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2202050112, type_des: 3, show_name: 602500669, skill_icon: 'Icon_Skill_DieGe_n1.png', text: 601501032, detail_text: 0, feature: [9] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit-enemies',
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 0.75, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '2202050113',
    name: '男儿热浪',
    type: 'Ultimate',
    description: '对敌方全体目标造成83%的物理伤害，有50%概率对目标施加{0}',
    ability: { tid: 2202050113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2202050113, type_des: 3, show_name: 602500670, skill_icon: 'Icon_Skill_DieGe_n1.png', text: 601501033, detail_text: 0, feature: [9] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit-enemies',
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 0.83, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3202050111',
    name: '热浪奔袭',
    type: 'Passive',
    description: '终结技额外附加30%的最终命中率',
    ability: { tid: 3202050111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3202050111, type_des: 2, show_name: 602500834, skill_icon: 'Icon_Skill_DieGe_b1.png', text: 601502110, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3202050131',
    name: '怒火中烧',
    type: 'Passive',
    description: '对目标施加{0}的概率提升至70%，{0}的伤害系数提升为15%（不超过施法者生命最大值的20%）',
    ability: { tid: 3202050131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3202050131, type_des: 2, show_name: 602500836, skill_icon: 'Icon_Skill_DieGe_b3.png', text: 601502112, detail_text: 0, feature: [9] },
    effectType: 'status',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '3202050151',
    name: '不熄之炎',
    type: 'Passive',
    description: '进入战斗时，提升我方前排15%最终抗暴率，提升我方后排15%最终暴击率，持续2回合',
    ability: { tid: 3202050151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3202050151, type_des: 2, show_name: 602500838, skill_icon: 'Icon_Skill_DieGe_b5.png', text: 601502114, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4202050161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '敌方处于{0}状态时，造成的最终伤害下降10%',
    ability: { tid: 4202050161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4202050161, type_des: 4, show_name: 602501069, skill_icon: 'Icon_Skill_juexing.png', text: 601503069, detail_text: 0, feature: [9] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4202050162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '敌方处于{0}状态时，受到的最终伤害提升10%',
    ability: { tid: 4202050162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4202050162, type_des: 4, show_name: 602501070, skill_icon: 'Icon_Skill_juexing.png', text: 601503070, detail_text: 0, feature: [9] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4202050163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【不熄之炎】的增益系数提升至25%',
    ability: { tid: 4202050163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4202050163, type_des: 4, show_name: 602501071, skill_icon: 'Icon_Skill_juexing.png', text: 601503071, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '322050171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 322050171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322050171, type_des: 9, show_name: 6503216, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400116, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '322050172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 322050172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322050172, type_des: 9, show_name: 6503217, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400117, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '322050173',
    name: '超群技艺',
    type: 'Mastery',
    description: '进入战斗后，异常状态命中和异常状态抗性提升10%',
    ability: { tid: 322050173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322050173, type_des: 9, show_name: 6503218, skill_icon: 'mastery_skill_gold_01.png', text: 604400118, detail_text: 0, feature: [] },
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
    id: '322050174',
    name: '无间囚笼',
    type: 'Mastery',
    description: '普攻/绝招后，30%概率给目标附加1层【锁链】，持续2回合',
    ability: { tid: 322050174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322050174, type_des: 9, show_name: 6503219, skill_icon: 'mastery_skill_gold_02.png', text: 604400119, detail_text: 0, feature: [] },
    effectType: 'status',
    targetType: 'single',
    effects: [{ target: { targetType: 'single' }, effect: { type: 'status', statusType: 'chain', duration: 2, maxStacks: 1, dispellable: true, unique: false }, duration: { durationType: 'timed', rounds: 2 }, chance: 0.3 }],
  }),
  makeCatalogSkill({
    id: '322050175',
    name: '锢魂之咒',
    type: 'Mastery',
    description: '【锁链】在原加成之上额外降低5%暴击、5%闪避',
    ability: { tid: 322050175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322050175, type_des: 9, show_name: 6503220, skill_icon: 'mastery_skill_gold_03.png', text: 604400120, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'single',
  }),
];

export const RULES = [
  ...['2202050112', '2202050113'].map(skillId => ({
    skillId,
    kind: 'h2020501-ultimate',
    requires: ['对敌方全体目标造成', '有50%概率对目标施加{0}'],
    evidence: '对敌方全体造成75%/83%物理伤害，50%（怒火中烧70%）概率施加【链锁】（死亡时对前后左右造成10%/15%最大生命真伤，持续2回合）',
    config: {},
  })),
  {
    skillId: '3202050111',
    kind: 'h2020501-slot2',
    requires: ['终结技额外附加30%的最终命中率'],
    evidence: '终结技额外附加30%最终命中率',
    config: {},
  },
  {
    skillId: '3202050131',
    kind: 'h2020501-slot4',
    requires: ['对目标施加{0}的概率提升至70%', '伤害系数提升为15%（不超过施法者生命最大值的20%）'],
    evidence: '【链锁】概率提升至70%，死亡真伤系数提升至15%（上限施法者最大生命20%）',
    config: {},
  },
  {
    skillId: '3202050151',
    kind: 'h2020501-slot6',
    requires: ['进入战斗时，提升我方前排15%最终抗暴率，提升我方后排15%最终暴击率，持续2回合'],
    evidence: '进入战斗时我方前排+15%抗暴、后排+15%暴击，持续2回合（觉醒3提升至25%）',
    config: {},
  },
  {
    skillId: '4202050161',
    kind: 'h2020501-awakening',
    requires: ['敌方处于{0}状态时，造成的最终伤害下降10%'],
    evidence: '【链锁】状态目标造成最终伤害-10%',
    config: { tier: 1 },
  },
  {
    skillId: '4202050162',
    kind: 'h2020501-awakening',
    requires: ['敌方处于{0}状态时，受到的最终伤害提升10%'],
    evidence: '【链锁】状态目标受到最终伤害+10%',
    config: { tier: 2 },
  },
  {
    skillId: '4202050163',
    kind: 'h2020501-awakening',
    requires: ['【不熄之炎】的增益系数提升至25%'],
    evidence: '【不熄之炎】增益提升至25%',
    config: { tier: 3 },
  },
  {
    skillId: '322050174',
    kind: 'h2020501-m4',
    requires: ['普攻/绝招后，30%概率给目标附加1层【锁链】，持续2回合'],
    evidence: '普攻/绝招后30%概率给目标附加【锁链】持续2回合',
    config: { replaceTriggers: true },
  },
  {
    skillId: '322050175',
    kind: 'h2020501-m5',
    requires: ['【锁链】在原加成之上额外降低5%暴击、5%闪避'],
    evidence: '【锁链】额外降低5%暴击和5%闪避',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h2020501-ultimate': ({ unit, skill }) => {
    ensureLiansuoDeathHook(unit);
    const p = proprietaryOf(unit);
    if (p.h2020501UltRegistered) return { registered: true };
    p.h2020501UltRegistered = true;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !owner.alive) return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const targets = livingEnemies(state, owner.team).filter(e => !targetIds.size || targetIds.has(e.id));
      const baseChance = hasSkill(owner, '3202050131') ? 0.70 : 0.50;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const rand = () => (state?.random ? state.random() : 0.5);
      for (const target of targets) {
        if (rand() < statusChance(owner, target, baseChance)) {
          applyLiansuo(owner, target, state, actionId, String(skill.id));
        }
      }
      return null;
    }, {});
    return { ultimateLiansuo: true };
  },

  'h2020501-slot2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !owner.alive) return false;
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: ULT_HIT_ID,
        statType: 'hit-rate',
        magnitude: 0.30,
        durationType: 'permanent',
        source: owner.id,
        sourceSkill: '3202050111',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== owner.id) return false;
      removeModifierById(owner.buffs, ULT_HIT_ID, owner.id);
      return null;
    }, {});
    return { ultimateHitRate: 0.30 };
  },

  'h2020501-slot4': ({ unit }) => {
    ensureLiansuoDeathHook(unit);
    return { liansuoUpgraded: true };
  },

  'h2020501-slot6': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (Number(payload?.round) !== 1 || !owner.alive) return false;
      const bonus = hasSkill(owner, '4202050163') ? 0.25 : 0.15;
      for (const ally of livingTeam(state, owner.team)) {
        ally.buffs ??= [];
        if (isFrontLoc(ally.loc)) {
          upsertModifier(ally.buffs, {
            id: FLAME_FRONT_ID,
            statType: 'crit-resist',
            magnitude: bonus,
            durationType: 'timed',
            duration: 2,
            remainingRounds: 2,
            source: owner.id,
            sourceSkill: '3202050151',
          }, { maxStacks: 1, stacksToAdd: 1, round: 1 });
        } else if (isBackLoc(ally.loc)) {
          upsertModifier(ally.buffs, {
            id: FLAME_BACK_ID,
            statType: 'crit-rate',
            magnitude: bonus,
            durationType: 'timed',
            duration: 2,
            remainingRounds: 2,
            source: owner.id,
            sourceSkill: '3202050151',
          }, { maxStacks: 1, stacksToAdd: 1, round: 1 });
        }
      }
      return null;
    }, { oncePerBattle: true });
    return { undyingFlame: true };
  },

  'h2020501-awakening': ({ unit, rule }) => {
    ensureLiansuoDeathHook(unit);
    return { awakeningTier: Number(rule.config.tier ?? 1) };
  },

  'h2020501-m4': ({ unit }) => {
    ensureLiansuoDeathHook(unit);
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'attack' || !owner.alive) return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const targets = livingEnemies(state, owner.team).filter(e => targetIds.has(e.id));
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const rand = () => (state?.random ? state.random() : 0.5);
      for (const target of targets) {
        if (rand() < statusChance(owner, target, 0.30)) {
          applyLiansuo(owner, target, state, actionId, '322050174');
        }
      }
      return null;
    }, {});
    return { mastery4ChainChance: 0.30 };
  },

  'h2020501-m5': ({ unit }) => {
    ensureLiansuoDeathHook(unit);
    return { mastery5ChainDebuff: true };
  },
};
