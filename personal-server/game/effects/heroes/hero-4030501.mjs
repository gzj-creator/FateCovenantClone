/**
 * Hero 4030501 — 武神蕾娜 (Valkyrie Lena, Quality 50 SSR)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (48 【女武神之怒】, 52 【断罪】, 160 【神决】).
 */

import {
  BUFF_CHANGE_REASON,
  BUFF_SIGN,
  PROPRIETARY_HOOKS,
  PROMPT,
  applyControlOrDebuff,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  effectiveAttack,
  effectiveDamageBonus,
  effectiveMaxHp,
  grantEnergy,
  hasSkill,
  healUnit,
  livingEnemies,
  makeCatalogSkill,
  modifierStacksById,
  proprietaryOf,
  provenBuffTid,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 4030501;
export const HERO_NAME = '武神蕾娜';

const ULT_CRIT_HIT_ID = 'h4030501-ult-crit-hit';
const RELEASE_ULT_DMG_ID = 'h4030501-release-ult-dmg';
const CONDEMN_ID = 'h4030501-condemn';
const DIVINE_DECREE_ID = 'h4030501-divine-decree';
const MASTERY4_ATK_DMG_ID = 'h4030501-mastery4-atk-dmg';
const MASTERY5_ULT_CRIT_ID = 'h4030501-mastery5-ult-crit';

const CONTROL_STATUS_SET = new Set([
  'stun', 'freeze', 'silence', 'frightened', 'atonement-coffin', 'imprison', 'seal', 'caged-bird',
]);

function applyDivineDecree(actor, target, stacks, state, actionId = 0) {
  if (!target?.alive || !(stacks > 0)) return null;
  const round = Number.isFinite(Number(state?.round)) ? Number(state.round) : null;
  // Feature 160 【神决】: 每层降低5%抗暴率和异常状态命中，持续至战斗结束，最多可叠加至6层
  return applyControlOrDebuff(actor, target, {
    id: DIVINE_DECREE_ID,
    type: 'divine-decree',
    statusType: 'divine-decree',
    duration: 0,
    maxStacks: 6,
    stacks,
    statModifiers: { 'anti-crit': -0.05, 'status-hit': -0.05 },
    round,
    events: state?.events,
    actionId,
    abilityId: 6403050105,
  });
}

function cleanseEnemyControlAndHeal(unit, state, actionId) {
  if (!unit?.alive || !unit.debuffs?.length) return false;
  let cleansed = false;
  const buffChanges = [];
  for (let i = unit.debuffs.length - 1; i >= 0; i--) {
    const entry = unit.debuffs[i];
    const isCtrl = CONTROL_STATUS_SET.has(entry.type) || CONTROL_STATUS_SET.has(entry.statusType) || entry.preventAction === true;
    if (!isCtrl) continue;
    unit.debuffs.splice(i, 1);
    cleansed = true;
    const tid = provenBuffTid(entry.type);
    if (tid) {
      buffChanges.push({
        aimId: unit.id, tid, overlay: Math.max(1, Number(entry.stacks ?? 1)),
        sign: BUFF_SIGN.REMOVE, casterId: Number(entry.source ?? 0) || 0,
        changeReason: BUFF_CHANGE_REASON.DISPEL, abilityId: 0,
      });
    }
    healUnit(unit, unit, effectiveMaxHp(unit) * 0.10, state, { actionId });
  }
  if (buffChanges.length && Array.isArray(state?.events)) {
    state.events.push({ kind: 'buff-change', id: actionId, buffs: buffChanges });
  }
  return cleansed;
}

function ensureUltimateHook(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h4030501UltRegistered) return;
  prop.h4030501UltRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
    if (payload?.actor?.id !== unit.id || Number(payload?.skill?.id) !== 2403050113) return false;
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: ULT_CRIT_HIT_ID,
      statModifiers: { 'crit-rate': 0.30, 'hit-rate': 0.30 },
      actionType: 'ultimate',
      durationType: 'trigger-count',
      remainingTriggers: 1,
      trigger: 'ultimate',
      source: unit.id,
      sourceSkill: '2403050113',
    }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
    return null;
  }, {});

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    if (payload?.actor?.id !== unit.id || Number(payload?.skill?.id) !== 2403050113) return false;
    removeModifierById(unit.buffs, ULT_CRIT_HIT_ID, unit.id);
    if (!unit.alive || !livingEnemies(state, unit.team).length) return null;
    // 2403050113: 50%概率追加1次普攻/绝招（不恢复能量）; 4403050162: 提升至100%
    const chance = hasSkill(unit, '4403050162') ? 1.0 : 0.50;
    const rand = state?.random ?? Math.random;
    if (chance >= 1.0 || rand() < chance) {
      return { kind: 'extra-action', actorId: unit.id, action: 'attack', reason: 'h4030501-ult-followup' };
    }
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2403050113',
    name: '灭魔圣枪',
    type: 'Ultimate',
    description: '对敌方全体造成83%的物理伤害，附加30%最终暴击率和最终命中率；并有50%概率追加1次普攻/绝招，该次普攻/绝招不恢复能量\\n',
    ability: { tid: 2403050113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2403050113, type_des: 3, show_name: 602500712, skill_icon: 'Icon_Skill_leina_n1.png', text: 601501077, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit',
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 0.83, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3403050111',
    name: '女武神解放',
    type: 'Passive',
    description: '每次普攻/绝招会使终结技伤害提升10%，持续至战斗结束，最多叠加5层',
    ability: { tid: 3403050111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403050111, type_des: 2, show_name: 602500954, skill_icon: 'Icon_Skill_leina_b1.png', text: 601502220, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3403050131',
    name: '女武神之怒',
    type: 'Passive',
    description: '普攻/绝招替换为技能{0}',
    ability: { tid: 3403050131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403050131, type_des: 2, show_name: 602500956, skill_icon: 'Icon_Skill_leina_b3.png', text: 601502222, detail_text: 0, feature: [48] },
    effectType: 'damage',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '3403050151',
    name: '不灭的女武神',
    type: 'Passive',
    description: '受到控制效果时，会抵消该控制并恢复10%最大生命值。每次受到攻击时，有30%概率会利用普攻/绝招进行反击，反击不回复能量，每回合最多触发1次；',
    ability: { tid: 3403050151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403050151, type_des: 2, show_name: 602500958, skill_icon: 'Icon_Skill_leina_b5.png', text: 601502224, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4403050161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每次受到反弹伤害时，会为自己恢复本次伤害70%的血量；每次普攻/绝招时，为敌方全体施加{0}',
    ability: { tid: 4403050161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403050161, type_des: 4, show_name: 602501141, skill_icon: 'Icon_Skill_juexing.png', text: 601503132, detail_text: 0, feature: [52] },
    effectType: 'status',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4403050162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技释放后，有100%概率追加1次普攻/绝招，该次普攻/绝招不恢复能量',
    ability: { tid: 4403050162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403050162, type_des: 4, show_name: 602501142, skill_icon: 'Icon_Skill_juexing.png', text: 601503133, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4403050163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【不灭的女武神】每回合最大反击次数提升至2次；【不灭的女武神】的溅射伤害系数提升至35%',
    ability: { tid: 4403050163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403050163, type_des: 4, show_name: 602501143, skill_icon: 'Icon_Skill_juexing.png', text: 601503134, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '343050171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 343050171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343050171, type_des: 9, show_name: 6503321, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400221, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 }],
  }),
  makeCatalogSkill({
    id: '343050172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 343050172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343050172, type_des: 9, show_name: 6503322, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400222, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 }],
  }),
  makeCatalogSkill({
    id: '343050173',
    name: '直击要害',
    type: 'Mastery',
    description: '进入战斗后，暴击率提升5%和暴击伤害加成提升10%',
    ability: { tid: 343050173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343050173, type_des: 9, show_name: 6503323, skill_icon: 'mastery_skill_gold_01.png', text: 604400223, detail_text: 0, feature: [] },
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
    id: '343050174',
    name: '惩奸除恶',
    type: 'Mastery',
    description: '普攻/绝招后，使自身普攻/绝招伤害提升2%，持续1回合，最多可叠加5层',
    ability: { tid: 343050174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343050174, type_des: 9, show_name: 6503324, skill_icon: 'mastery_skill_gold_02.png', text: 604400224, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '343050175',
    name: '光境禁言',
    type: 'Mastery',
    description: '释放终结技时，额外附加10%暴击率和15%暴击伤害',
    ability: { tid: 343050175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343050175, type_des: 9, show_name: 6503325, skill_icon: 'mastery_skill_gold_03.png', text: 604400225, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '6403050105',
    name: '蕾娜_稀有技能',
    type: 'Passive',
    description: '队友造成控制效果时，为目标添加1层{0}，圣堂冒险者可额外添加1层，并为蕾娜恢复150点能量，每回合最多触发3次。\\n蕾娜释放终结技时，为目标添加1层{0}，并额外造成16%已损失生命值的真实伤害（目标每拥有1层{0}使该伤害系数提升4%，最高不超过自身攻击力的240%）',
    ability: { tid: 6403050105, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 6403050105, type_des: 3, show_name: 602501275, skill_icon: 'Icon_Skill_JieLuoLuEr_S2.png', text: 601600030, detail_text: 0, feature: [160] },
    effectType: 'damage',
    targetType: 'all-enemies',
    effects: [{
      target: { targetType: 'all-enemies' },
      effect: {
        type: 'damage',
        damageType: 'true',
        damageBasis: 'target-lost-hp',
        magnitude: 0.16,
        canCrit: false,
        damageCap: { basis: 'attack', ratio: 2.4 },
      },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '6910001047',
    name: '',
    type: 'Passive',
    description: '',
    ability: { tid: 6910001047, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: null,
    status: 'MetadataOnly',
    category: 'metadata fallback',
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
];

export const RULES = [
  {
    skillId: '2403050113',
    kind: 'h4030501-ultimate',
    requires: ['对敌方全体造成83%的物理伤害，附加30%最终暴击率和最终命中率；并有50%概率追加1次普攻/绝招，该次普攻/绝招不恢复能量'],
    evidence: '对敌方全体造成83%的物理伤害，附加30%最终暴击率和最终命中率；并有50%概率追加1次普攻/绝招，该次普攻/绝招不恢复能量',
    config: {},
  },
  {
    skillId: '3403050111',
    kind: 'h4030501-valkyrie-release',
    requires: ['每次普攻/绝招会使终结技伤害提升10%，持续至战斗结束，最多叠加5层'],
    evidence: '每次普攻/绝招会使终结技伤害提升10%，持续至战斗结束，最多叠加5层',
    config: {},
  },
  {
    skillId: '3403050131',
    kind: 'h4030501-valkyrie-wrath',
    requires: ['普攻/绝招替换为技能'],
    evidence: '普攻/绝招替换为技能【女武神之怒】：普攻/绝招对主目标造成攻击力100%的物理伤害，同时会对其他目标造成攻击力25%的物理伤害',
    config: {},
  },
  {
    skillId: '3403050151',
    kind: 'h4030501-undying-valkyrie',
    requires: ['受到控制效果时，会抵消该控制并恢复10%最大生命值', '有30%概率会利用普攻/绝招进行反击，反击不回复能量，每回合最多触发1次'],
    evidence: '受到控制效果时，会抵消该控制并恢复10%最大生命值。每次受到攻击时，有30%概率会利用普攻/绝招进行反击，反击不回复能量，每回合最多触发1次',
    config: {},
  },
  {
    skillId: '4403050161',
    kind: 'h4030501-awakening-1',
    requires: ['每次受到反弹伤害时，会为自己恢复本次伤害70%的血量；每次普攻/绝招时，为敌方全体施加'],
    evidence: '每次受到反弹伤害时，会为自己恢复本次伤害70%的血量；每次普攻/绝招时，为敌方全体施加【断罪】',
    config: {},
  },
  {
    skillId: '4403050162',
    kind: 'h4030501-ultimate',
    requires: ['终结技释放后，有100%概率追加1次普攻/绝招，该次普攻/绝招不恢复能量'],
    evidence: '终结技释放后，有100%概率追加1次普攻/绝招，该次普攻/绝招不恢复能量',
    config: {},
  },
  {
    skillId: '4403050163',
    kind: 'h4030501-awakening-3',
    requires: ['【不灭的女武神】每回合最大反击次数提升至2次', '溅射伤害系数提升至35%'],
    evidence: '【不灭的女武神】每回合最大反击次数提升至2次；【不灭的女武神】的溅射伤害系数提升至35%',
    config: {},
  },
  {
    skillId: '343050174',
    kind: 'h4030501-mastery4-attack-stack',
    requires: ['普攻/绝招后，使自身普攻/绝招伤害提升2%，持续1回合，最多可叠加5层'],
    evidence: '普攻/绝招后，使自身普攻/绝招伤害提升2%，持续1回合，最多可叠加5层',
    config: { replaceTriggers: true },
  },
  {
    skillId: '343050175',
    kind: 'h4030501-mastery5-ult-crit',
    requires: ['释放终结技时，额外附加10%暴击率和15%暴击伤害'],
    evidence: '释放终结技时，额外附加10%暴击率和15%暴击伤害',
    config: { replaceTriggers: true },
  },
  {
    skillId: '6403050105',
    kind: 'h4030501-rare-lena',
    requires: [
      '队友造成控制效果时',
      '圣堂冒险者可额外添加1层，并为蕾娜恢复150点能量，每回合最多触发3次',
      '额外造成16%已损失生命值的真实伤害',
      '最高不超过自身攻击力的240%',
    ],
    evidence: '队友造成控制效果时，为目标添加1层【神决】，圣堂冒险者可额外添加1层，并为蕾娜恢复150点能量，每回合最多触发3次。蕾娜释放终结技时，为目标添加1层【神决】，并额外造成16%已损失生命值的真实伤害（目标每拥有1层【神决】使该伤害系数提升4%，最高不超过自身攻击力的240%）',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h4030501-ultimate': ({ unit }) => {
    ensureUltimateHook(unit);
    return { ultimate: true };
  },

  'h4030501-valkyrie-release': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      if (!unit.alive) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: RELEASE_ULT_DMG_ID,
        statType: 'damage-bonus',
        actionType: 'ultimate',
        magnitude: 0.10,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '3403050111',
      }, { maxStacks: 5, stacksToAdd: 1, round: state?.round ?? null });
      return null;
    }, {});
    return { valkyrieRelease: true };
  },

  'h4030501-valkyrie-wrath': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      if (!unit.alive) return false;
      const primaryIds = new Set(state?.actionContext?.targetIds ?? []);
      const splashRatio = hasSkill(unit, '4403050163') ? 0.35 : 0.25;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const baseAtk = effectiveAttack(unit);
      for (const enemy of livingEnemies(state, unit.team)) {
        if (primaryIds.has(enemy.id)) continue;
        const raw = baseAtk * splashRatio * (1 + effectiveDamageBonus(unit, 'attack', enemy, state?.allUnits));
        dealBonusDamage(unit, enemy, raw, state, {
          actionId,
          isTrueDamage: false,
          canCrit: true,
          isStatusTick: false,
        });
      }
      return null;
    }, {});
    return { valkyrieWrath: true };
  },

  'h4030501-undying-valkyrie': ({ unit }) => {
    // Control cleanse + 10% max HP heal
    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload, state) => {
      if (!unit.alive || payload?.target?.id !== unit.id) return false;
      if (payload?.actor?.team === unit.team) return false;
      if (!CONTROL_STATUS_SET.has(payload?.statusType)) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      cleanseEnemyControlAndHeal(unit, state, actionId);
      return null;
    }, {});

    // Fallback check for proprietary controls applied outside executeStatus
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_START, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id) return false;
      return cleanseEnemyControlAndHeal(unit, state, payload?.actionId ?? 0) ? null : false;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (!unit.alive) return false;
      return cleanseEnemyControlAndHeal(unit, state, 0) ? null : false;
    }, {});

    // Counter-attack on taking damage (30% chance, max 1/round or 2/round with 4403050163)
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (!unit.alive || payload?.target?.id !== unit.id) return false;
      if (!payload?.actor || payload.actor.team === unit.team) return false;
      if (payload?.harm?.dodged || payload?.harm?.isStatusTick) return false;
      if (!livingEnemies(state, unit.team).length) return false;

      const round = Number(state?.round ?? 1);
      const maxPerRound = hasSkill(unit, '4403050163') ? 2 : 1;
      const key = counterKey('h4030501-counter', round, unit.id);
      if (readCounter(unit, key) >= maxPerRound) return false;

      const rand = state?.random ?? Math.random;
      if (rand() >= 0.30) return false;
      bumpCounter(unit, key, 1);
      return { kind: 'extra-action', actorId: unit.id, action: 'attack', reason: 'h4030501-counter-attack' };
    }, {});
    return { undyingValkyrie: true };
  },

  'h4030501-awakening-1': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (!unit.alive || payload?.target?.id !== unit.id) return false;
      const harm = payload?.harm;
      const isRebound = Boolean(
        harm?.isRebound
        || payload?.actionType === 'rebound'
        || (PROMPT.HARM_REBOUND !== undefined && harm?.prompt === PROMPT.HARM_REBOUND)
      );
      if (!isRebound || !(Number(harm?.value) > 0)) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      healUnit(unit, unit, Number(harm.value) * 0.70, state, { actionId });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      const round = Number.isFinite(Number(state?.round)) ? Number(state.round) : null;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      // Feature 52 【断罪】: 受到的治疗效果下降2%，降低1%最终伤害加成，最多叠加10层，持续到战斗结束
      for (const enemy of livingEnemies(state, unit.team)) {
        applyControlOrDebuff(unit, enemy, {
          id: CONDEMN_ID,
          type: 'condemn',
          statusType: 'condemn',
          duration: 0,
          maxStacks: 10,
          stacks: 1,
          statModifiers: { 'heal-received': -0.02, 'damage-bonus': -0.01 },
          round,
          events: state?.events,
          actionId,
          abilityId: 4403050161,
        });
      }
      return null;
    }, {});
    return { awakening1: true };
  },

  'h4030501-awakening-3': () => ({ awakening3: true }),

  'h4030501-mastery4-attack-stack': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: MASTERY4_ATK_DMG_ID,
        statType: 'damage-bonus',
        actionType: 'attack',
        magnitude: 0.02,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '343050174',
      }, { maxStacks: 5, stacksToAdd: 1, round: state?.round ?? null });
      return null;
    }, {});
    return { mastery4AttackStack: true };
  },

  'h4030501-mastery5-ult-crit': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: MASTERY5_ULT_CRIT_ID,
        statModifiers: { 'crit-rate': 0.10, 'crit-damage': 0.15 },
        actionType: 'ultimate',
        durationType: 'trigger-count',
        remainingTriggers: 1,
        trigger: 'ultimate',
        source: unit.id,
        sourceSkill: '343050175',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, MASTERY5_ULT_CRIT_ID, unit.id);
      return null;
    }, {});
    return { mastery5UltCrit: true };
  },

  'h4030501-rare-lena': ({ unit }) => {
    // Clause 1: 队友造成控制效果时，为目标添加1层【神决】，圣堂冒险者可额外添加1层，并为蕾娜恢复150点能量，每回合最多触发3次
    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload, state) => {
      if (!unit.alive) return false;
      const actor = payload?.actor;
      const target = payload?.target;
      if (!actor || actor.team !== unit.team) return false;
      if (!target?.alive || target.team === unit.team) return false;
      if (!CONTROL_STATUS_SET.has(payload?.statusType)) return false;

      const round = Number(state?.round ?? 1);
      const key = counterKey('h4030501-rare-ctrl', round, unit.id);
      if (readCounter(unit, key) >= 3) return false;
      bumpCounter(unit, key, 1);

      const stacks = Number(actor.camp) === 4 ? 2 : 1;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      applyDivineDecree(unit, target, stacks, state, actionId);
      const oldEnergy = Number(unit.energy || 0);
      const gained = grantEnergy(unit, 150, { respectBonus: true });
      if (gained > 0 && Array.isArray(state?.events)) {
        state.events.push({
          kind: 'effect',
          id: actionId,
          type: 'energy',
          actor: actor.id,
          target: unit.id,
          energyType: 'gain',
          magnitude: 150,
          oldEnergy,
          newEnergy: unit.energy,
          reason: 'control-ally-energy',
        });
      }
      return null;
    }, {});

    // Clause 2: 蕾娜释放终结技时，为目标添加1层【神决】，并额外造成16%已损失生命值的真实伤害（目标每拥有1层【神决】使该伤害系数提升4%，最高不超过自身攻击力的240%）
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      if (!targetIds.size) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const cap = effectiveAttack(unit) * 2.40;
      for (const enemy of livingEnemies(state, unit.team)) {
        if (!targetIds.has(enemy.id)) continue;
        applyDivineDecree(unit, enemy, 1, state, actionId);
        const layers = modifierStacksById(enemy.debuffs, DIVINE_DECREE_ID);
        const lostHp = Math.max(0, effectiveMaxHp(enemy) - enemy.hp);
        const ratio = 0.16 + 0.04 * layers;
        const dmg = Math.min(lostHp * ratio, cap);
        if (dmg >= 1) {
          dealBonusDamage(unit, enemy, dmg, state, {
            actionId,
            isTrueDamage: true,
            canCrit: false,
            isStatusTick: true,
          });
        }
      }
      return null;
    }, {});
    return { rareLena: true };
  },
};
