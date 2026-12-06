/**
 * Hero 5040401 — 零 (Zero, Quality 70 UR Support / 辅助)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (213 【驱动】, 214 【损坏】, 215 【静默】, 216 【禁魂】, 217 【零域重启】).
 *
 * S10 note: 2504040123 (湮灭力场) omits a Tianji cost in its shipped description;
 * energyCost stays 0 and no Tianji cost is invented.
 */

import {
  PROPRIETARY_HOOKS,
  bumpCounter,
  counterKey,
  deadTeam,
  dispelBuffs,
  dispelDebuffs,
  effectiveMaxHp,
  gainTianji,
  grantEnergy,
  grantShield,
  hasSkill,
  healUnit,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  pickHighestAttack,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  reviveUnit,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 5040401;
export const HERO_NAME = '零';

const DRIVE_BUFF_ID = 'h5040401-drive';
const DAMAGE_DEBUFF_ID = 'h5040401-damaged';
const SILENT_CURSE_ID = 'h5040401-silent-curse';
const SOUL_BAN_ID = 'h5040401-soul-ban';
const ALIVE_DR_ID = 'h5040401-alive-ally-dr';
const OPEN_DR_ID = 'h5040401-opening-dr';
const OPEN_ASSASSIN_DMG_ID = 'h5040401-opening-assassin-dmg';
const REBOOT_DR_ID = 'h5040401-reboot-dr';

function hasAw1(unit) { return hasSkill(unit, '4504040161'); }
function hasAw2(unit) { return hasSkill(unit, '4504040162'); }
function hasAw3(unit) { return hasSkill(unit, '4504040163'); }
function hasM3(unit) { return hasSkill(unit, '354040173'); }
function hasM5(unit) { return hasSkill(unit, '354040175'); }

function awakeningTier(unit) {
  if (hasAw3(unit)) return 3;
  if (hasAw2(unit)) return 2;
  if (hasAw1(unit)) return 1;
  return 0;
}

function applyDrive(zero, ally, state) {
  if (!ally?.alive) return;
  ally.buffs ??= [];
  upsertModifier(ally.buffs, {
    id: DRIVE_BUFF_ID,
    type: 'drive',
    statModifiers: { 'damage-bonus': 0.35, 'defense-percent': 0.25 },
    ignoreDefenseResist: 0.25,
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    source: zero.id,
    sourceSkill: '2504040113',
  }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
}

function applyDamaged(zero, enemy, state) {
  if (!enemy?.alive) return;
  enemy.debuffs ??= [];
  upsertModifier(enemy.debuffs, {
    id: DAMAGE_DEBUFF_ID,
    type: 'damaged',
    statModifiers: { 'attack-percent': -0.15, 'damage-bonus': -0.35 },
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    source: zero.id,
    sourceSkill: '2504040123',
  }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
}

function applySilentCurse(zero, enemy, state) {
  if (!enemy?.alive) return;
  enemy.debuffs ??= [];
  proprietaryOf(enemy).h5040401SilentCurse = true;
  upsertModifier(enemy.debuffs, {
    id: SILENT_CURSE_ID,
    type: 'silent-curse',
    dispellable: false,
    cannotCritHeal: true,
    durationType: 'permanent',
    source: zero.id,
    sourceSkill: '2504040123',
  }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
}

function applySoulBan(zero, enemy, state) {
  if (!enemy?.alive) return;
  enemy.debuffs ??= [];
  proprietaryOf(enemy).h5040401SoulBan = true;
  upsertModifier(enemy.debuffs, {
    id: SOUL_BAN_ID,
    type: 'soul-ban',
    dispellable: false,
    durationType: 'timed',
    duration: 1,
    remainingRounds: 1,
    source: zero.id,
    sourceSkill: '4504040162',
  }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
}

function grantUltTianjiImmunity(ally, charges = 1) {
  if (!ally?.alive || !(charges > 0)) return;
  const p = proprietaryOf(ally);
  p.h5040401UltImmunityCharges = (p.h5040401UltImmunityCharges || 0) + charges;
}

function tryReviveAlly(zero, deadAlly, state, { actionId = 0, ignoreRestrictions = false } = {}) {
  if (!deadAlly || deadAlly.alive) return false;
  const dp = proprietaryOf(deadAlly);
  if (!ignoreRestrictions && dp.h5040401SoulBan) {
    // Feature 216 【禁魂】: first revive fails and consumes 【禁魂】
    dp.h5040401SoulBan = false;
    removeModifierById(deadAlly.debuffs, SOUL_BAN_ID);
    return false;
  }
  const savedCannotRevive = dp.cannotRevive;
  if (ignoreRestrictions) dp.cannotRevive = false;
  const ok = reviveUnit(zero, deadAlly, 1.0, state, { actionId, dispelAll: true });
  if (ignoreRestrictions) dp.cannotRevive = savedCannotRevive;
  if (ok && Array.isArray(dp.h5040401PreservedBuffs) && dp.h5040401PreservedBuffs.length) {
    deadAlly.buffs ??= [];
    for (const saved of dp.h5040401PreservedBuffs) {
      if (!deadAlly.buffs.some(b => b.id && b.id === saved.id)) {
        deadAlly.buffs.push({ ...saved });
      }
    }
    dp.h5040401PreservedBuffs = [];
  }
  return ok;
}

function syncAliveAllyDr(zero, state) {
  if (!zero?.alive || !state) return;
  const count = livingTeam(state, zero.team).length;
  zero.buffs ??= [];
  upsertModifier(zero.buffs, {
    id: ALIVE_DR_ID,
    statType: 'damage-reduction',
    magnitude: Math.min(0.60, count * 0.10),
    durationType: 'permanent',
    source: zero.id,
    sourceSkill: '2504040123',
  }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
}

function ensureImmunityHook(unit) {
  const p = proprietaryOf(unit);
  if (p.h5040401ImmunityHooked) return;
  p.h5040401ImmunityHooked = true;

  registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
    const target = payload?.target;
    const harm = payload?.harm;
    if (!target || target.team !== unit.team || !harm || harm.dodged || harm.isStatusTick) return false;
    if (payload?.actionType !== 'ultimate' && payload?.actionType !== 'tianji') return false;
    const tp = target.proprietary;
    if (!tp || !(tp.h5040401UltImmunityCharges > 0)) return false;
    tp.h5040401UltImmunityCharges -= 1;
    // Nullify the damage by restoring HP/alive state taken by this hit
    const hpLost = Math.max(0, Number(harm.hpDamage ?? (harm.oldHp - target.hp)));
    if (hpLost > 0) {
      if (!target.alive && harm.oldHp > 0) target.alive = true;
      target.hp = Math.min(effectiveMaxHp(target), (target.hp || 0) + hpLost);
    }
    if (harm.oldShield > target.shield) {
      target.shield = harm.oldShield;
    }
    return null;
  }, {});
}

function ensureOpeningAuraHook(unit) {
  const p = proprietaryOf(unit);
  if (p.h5040401OpeningAuraHooked) return;
  p.h5040401OpeningAuraHooked = true;

  registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
    const tier = awakeningTier(unit);
    if (tier <= 0) return false;
    const round = Number(payload?.round ?? 1);
    const maxRounds = tier === 1 ? 1 : tier === 2 ? 2 : 3;
    for (const ally of state?.allUnits ?? []) {
      if (ally.team !== unit.team) continue;
      if (round > maxRounds || !ally.alive) {
        removeModifierById(ally.buffs, OPEN_DR_ID, unit.id);
        removeModifierById(ally.buffs, OPEN_ASSASSIN_DMG_ID, unit.id);
        continue;
      }
      const decay = Math.pow(0.5, round - 1);
      const baseDr = tier === 1 ? 0.60 : tier === 2 ? 0.80 : 1.00;
      const baseAssassinDmg = tier === 1 ? 0 : tier === 2 ? 0.50 : 1.00;
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: OPEN_DR_ID,
        statType: 'damage-reduction',
        magnitude: baseDr * decay,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: `450404016${tier}`,
      }, { maxStacks: 1, stacksToAdd: 1, round });
      if (baseAssassinDmg > 0 && ally.profession === 2) {
        upsertModifier(ally.buffs, {
          id: OPEN_ASSASSIN_DMG_ID,
          statType: 'damage-bonus',
          magnitude: baseAssassinDmg * decay,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: `450404016${tier}`,
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }
    }
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2504040113',
    name: '重塑协议',
    type: 'Ultimate',
    description: '对敌方全体造成零生命上限15%的魔法伤害，为我方全体添加【驱动】并回复目标生命上限30%的生命，溢出生命转为护盾，若我方有角色死亡，将复活1名死亡角色并回复其全额生命值并清除所有减益效果（每回合限制复活2次），若无角色死亡，将使我方全体免疫下一次终结技/天极技伤害\n友方释放终结技/天极技或者自身受到终结技/天极技伤害时，自身固定回复250点能量值，每回合可累计获得1500点；我方任意单位阵亡时，将额外无消耗释放一次终结技，本次终结技使用将无视自身的控制效果，每回合限制触发2次',
    ability: { tid: 2504040113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2504040113, type_des: 3, show_name: 602501372, skill_icon: 'icon_skill_jjsn_csxy.png', text: 601501134, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [{
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'magical', damageBasis: 'actor-max-hp', magnitude: 0.15, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '2504040123',
    name: '湮灭力场',
    type: 'Ultimate',
    description: '削减敌方全体35%的护盾，对敌方全体造成零生命上限20%的魔法伤害（目标无护盾时伤害提升40%），并额外添加【损坏】，对目标中攻击最高的角色添加【静默】\n己方每存活一个角色（含自身），零将减免10%的伤害结果，持续整场战斗；每回合自身首次受到天极技伤害时，将额外无消耗释放一次天极技，本次天极技的释放将无视自身的控制效果',
    ability: { tid: 2504040123, type: 2, dmg_type: 3, effect_type: 1, run_type: 5 },
    abilityDes: { tid: 2504040123, type_des: 3, show_name: 602501373, skill_icon: 'icon_skill_jjsn_ymlc.png', text: 601501135, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 0,
    effects: [{
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 0.2, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3504040161',
    name: '超凡奥义',
    type: 'Passive',
    description: '战斗开始前，额外获得自身生命上限50%的【超凡生命】：自身受到伤害且无任何护盾时，优先使用超凡生命进行抵挡，超凡生命存在期间受到的单次伤害无法超过自身剩余的超凡生命\n专精1：自身超凡生命将提升至生命上限的100%',
    ability: { tid: 3504040161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3504040161, type_des: 16, show_name: 602501370, skill_icon: 'icon_skill_chaofanaoyi.png', text: 601504002, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504040161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '单场战斗内，我方队伍总血量首次低于80%/60%/40%时，都将额外不消耗能量释放一次终结技，本次终结技使用将无视自身的控制效果\n释放终结技进行治疗时，我方目标每少10%的血量，额外提升10%的回复系数（最大提升50%），并且无论我方是否有角色死亡，都可使我方全体免疫下一次终结技/天极技伤害\n战斗首回合我方全体额外获得60%最终伤害减免',
    ability: { tid: 4504040161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504040161, type_des: 4, show_name: 602501379, skill_icon: 'Icon_Skill_juexing.png', text: 601503219, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504040162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '敌方队伍总血量首次低于75%/50%时，都将额外不消耗天极值释放一次天极技，本次天极技使用将无视自身的控制效果；天极技将对敌方全体添加【静默】，并额外对目标中攻击最高的角色添加【禁魂】\n战斗首回合我方全体额外获得80%最终伤害减免，冲锋职业额外获得50%最终伤害加成，之后每回合效果衰减一半，持续2回合',
    ability: { tid: 4504040162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504040162, type_des: 4, show_name: 602501380, skill_icon: 'Icon_Skill_juexing.png', text: 601503220, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504040163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '我方任意角色死亡时，若零存活，则将保留其60%的增益效果不因死亡而被清除\n战斗首回合我方全体额外获得100%最终伤害减免，冲锋职业额外获得100%最终伤害加成，之后每回合效果衰减一半，持续3回合',
    ability: { tid: 4504040163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504040163, type_des: 4, show_name: 602501381, skill_icon: 'Icon_Skill_juexing.png', text: 601503221, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354040171',
    name: '本源感知',
    type: 'Mastery',
    description: '战斗开始时，自身获得【零域重启】；\n【零域重启】触发时，额外清除我方全体的控制效果，并为我方全体额外固定回复1000点能量值；\n自身超凡生命将提升至生命上限的100%',
    ability: { tid: 354040171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354040171, type_des: 9, show_name: 6505245, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400700, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354040172',
    name: '潜能蕴养',
    type: 'Mastery',
    description: '每回合首次释放终结技后降低敌方随机一人1点天极值；\n每回合开始时，我方全体获得35%生命上限的护盾',
    ability: { tid: 354040172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354040172, type_des: 9, show_name: 6505246, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400701, detail_text: 0 },
    effectType: 'shield',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '354040173',
    name: '核心突破',
    type: 'Mastery',
    description: '战斗前2回合，队伍中无阵亡角色并且冒险者人数不少于2人时，自身将免疫死亡；\n自身释放终结技时将额外净化我方全体每人随机3个减益效果',
    ability: { tid: 354040173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354040173, type_des: 9, show_name: 6505247, skill_icon: 'mastery_skill_red_01.png', text: 604400702, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354040174',
    name: '极意自现',
    type: 'Mastery',
    description: '每回合自身普攻/绝招行动后额外获得1点天极值；\n每回合结束时，将回复我方全体25%生命上限的血量',
    ability: { tid: 354040174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354040174, type_des: 9, show_name: 6505248, skill_icon: 'mastery_skill_red_02.png', text: 604400703, detail_text: 0 },
    effectType: 'heal',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '354040175',
    name: '真我超越',
    type: 'Mastery',
    description: '【零域重启】的复活将无视复活失败、无法复活等复活限制类效果，并使我方全体每人各恢复3点天极值，免疫后续3次终结技/天极技伤害\n自身的天极技将额外驱散敌方全体随机3个增益效果',
    ability: { tid: 354040175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354040175, type_des: 9, show_name: 6505249, skill_icon: 'mastery_skill_red_03.png', text: 604400704, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
];

export const RULES = [
  {
    skillId: '3504040161',
    kind: 'super-hp',
    requires: ['额外获得自身生命上限50%的【超凡生命】'],
    evidence: '战斗开始前，额外获得自身生命上限50%的【超凡生命】',
    config: { ratio: 0.5, singleHitCap: true },
  },
  {
    skillId: '354040171',
    kind: 'super-hp',
    requires: ['超凡生命', /超凡生命(?:将)?提升至生命上限的100%/],
    evidence: '自身超凡生命将提升至生命上限的100%',
    config: { ratio: 1, singleHitCap: true },
  },
  {
    skillId: '2504040113',
    kind: 'h5040401-ultimate',
    requires: ['对敌方全体造成零生命上限15%的魔法伤害', '复活1名死亡角色'],
    evidence: '15%零最大生命魔伤；全队【驱动】+30%最大生命治疗溢出转护盾+复活1人（每回合2次）或免疫下次终结/天极伤；友方终结/天极或自身受终结/天极伤回250能量（每回合1500）；队友阵亡免费终结技（每回合2次）',
    config: {},
  },
  {
    skillId: '2504040123',
    kind: 'shield-destroy',
    requires: ['削减敌方全体35%的护盾'],
    evidence: '削减敌方全体35%的护盾，对敌方全体造成零生命上限20%的魔法伤害',
    config: { mode: 'skill', scope: 'all-enemies', ratio: 0.35 },
  },
  {
    skillId: '2504040123',
    kind: 'damage-source',
    requires: ['对敌方全体造成零生命上限20%的魔法伤害', '目标无护盾时伤害提升40%'],
    evidence: '削减敌方全体35%的护盾，对敌方全体造成零生命上限20%的魔法伤害（目标无护盾时伤害提升40%）',
    config: {
      matchDamageType: 'magical',
      damageBasis: 'actor-max-hp',
      magnitude: 0.2,
      conditionalDamage: { condition: 'target-no-shield', multiplier: 0.4 },
    },
  },
  {
    skillId: '2504040123',
    kind: 'h5040401-tianji',
    requires: ['己方每存活一个角色（含自身），零将减免10%的伤害结果'],
    evidence: '全体【损坏】+攻击最高【静默】；己方每存活1人减伤10%；每回合首次受天极技伤免费释放1次天极技',
    config: {},
  },
  {
    skillId: '4504040161',
    kind: 'h5040401-awakening-1',
    requires: ['我方队伍总血量首次低于80%/60%/40%时', '战斗首回合我方全体额外获得60%最终伤害减免'],
    evidence: '我方总血量首次<80%/60%/40%免费终结技；终结技按损失血量增疗（上限+50%）并必给终结/天极免疫；首回合全队+60%终伤减免',
    config: {},
  },
  {
    skillId: '4504040162',
    kind: 'h5040401-awakening-2',
    requires: ['敌方队伍总血量首次低于75%/50%时', '战斗首回合我方全体额外获得80%最终伤害减免'],
    evidence: '敌方总血量首次<75%/50%免费天极技；天极技全体【静默】+最高攻【禁魂】；首回合80%终减+冲锋50%终增每回合衰减一半（2回合）',
    config: {},
  },
  {
    skillId: '4504040163',
    kind: 'h5040401-awakening-3',
    requires: ['保留其60%的增益效果不因死亡而被清除', '战斗首回合我方全体额外获得100%最终伤害减免'],
    evidence: '队友阵亡时若零存活保留60%增益；首回合100%终减+冲锋100%终增每回合衰减一半（3回合）',
    config: {},
  },
  {
    skillId: '354040171',
    kind: 'h5040401-mastery-1',
    requires: ['零域重启'],
    evidence: '开局获得【零域重启】（+35%减伤；自身死亡复活全部阵亡队友、无视减疗回满血、清全部减益与控制、全队+1000能量）',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354040172',
    kind: 'tianji-drain',
    requires: ['每回合首次释放终结技后降低敌方随机一人1点天极值'],
    evidence: '每回合首次释放终结技后降低敌方随机一人1点天极值',
    config: { amount: 1 },
  },
  {
    skillId: '354040172',
    kind: 'h5040401-mastery-2',
    requires: ['每回合开始时，我方全体获得35%生命上限的护盾'],
    evidence: '每回合开始时，我方全体获得35%生命上限的护盾',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354040173',
    kind: 'h5040401-mastery-3',
    requires: ['战斗前2回合，队伍中无阵亡角色并且冒险者人数不少于2人时，自身将免疫死亡'],
    evidence: '前2回合队内无阵亡且>=2人时零免疫死亡；释放终结技额外净化我方全体每人随机3个减益',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354040174',
    kind: 'tianji-gain',
    requires: ['每回合自身普攻/绝招行动后额外获得1点天极值'],
    evidence: '每回合自身普攻/绝招行动后额外获得1点天极值',
    config: { amount: 1 },
  },
  {
    skillId: '354040174',
    kind: 'h5040401-mastery-4',
    requires: ['每回合结束时，将回复我方全体25%生命上限的血量'],
    evidence: '每回合结束时，将回复我方全体25%生命上限的血量',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354040175',
    kind: 'h5040401-mastery-5',
    requires: ['无视复活失败、无法复活等复活限制类效果', '额外驱散敌方全体随机3个增益效果'],
    evidence: '【零域重启】无视复活限制且全队+3天极值+免疫后续3次终结/天极伤害；天极技额外驱散敌方全体随机3个增益',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h5040401-ultimate': ({ unit }) => {
    ensureImmunityHook(unit);

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      const actor = payload?.actor;
      if (!actor) return false;
      const round = Number(state?.round ?? 1);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;

      // Ally casts ultimate/tianji -> +250 energy to Zero (max 1500/round)
      if (actor.team === unit.team && actor.id !== unit.id
        && (payload?.actionType === 'ultimate' || payload?.actionType === 'tianji') && unit.alive) {
        const eKey = counterKey('h5040401-energy', round, unit.id);
        if (readCounter(unit, eKey) < 1500) {
          bumpCounter(unit, eKey, 250);
          grantEnergy(unit, 250);
        }
      }

      // Own ultimate resolution
      if (actor.id !== unit.id || Number(payload?.skill?.id) !== 2504040113) return false;
      const aw1 = hasAw1(unit);
      const m3 = hasM3(unit);
      const allies = livingTeam(state, unit.team);
      for (const ally of allies) {
        applyDrive(unit, ally, state);
        if (m3) dispelDebuffs(ally, 3, { events: state?.events, actionId });
        let ratio = 0.30;
        if (aw1) {
          const missingSteps = Math.floor(Math.max(0, 1 - (ally.hp / Math.max(1, effectiveMaxHp(ally)))) * 10);
          ratio += Math.min(0.50, missingSteps * 0.10);
        }
        healUnit(unit, ally, effectiveMaxHp(ally) * ratio, state, { actionId, overflowToShield: true });
      }

      const dead = deadTeam(state, unit.team);
      if (dead.length > 0) {
        const revKey = counterKey('h5040401-revive', round, unit.id);
        if (readCounter(unit, revKey) < 2) {
          if (tryReviveAlly(unit, dead[0], state, { actionId })) {
            bumpCounter(unit, revKey, 1);
          }
        }
        if (aw1) {
          for (const ally of livingTeam(state, unit.team)) grantUltTianjiImmunity(ally, 1);
        }
      } else {
        for (const ally of livingTeam(state, unit.team)) grantUltTianjiImmunity(ally, 1);
      }
      return null;
    }, {});

    // Zero takes ult/tianji damage -> +250 energy (max 1500/round)
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== unit.id || !unit.alive) return false;
      if (payload?.harm?.dodged || payload?.harm?.isStatusTick) return false;
      if (payload?.actionType !== 'ultimate' && payload?.actionType !== 'tianji') return false;
      const round = Number(state?.round ?? 1);
      const eKey = counterKey('h5040401-energy', round, unit.id);
      if (readCounter(unit, eKey) >= 1500) return false;
      bumpCounter(unit, eKey, 250);
      grantEnergy(unit, 250);
      return null;
    }, {});

    // Any ally dies -> free ultimate (max 2/round); clear 【驱动】 on death
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
      const dead = payload?.unit;
      if (!dead) return false;
      removeModifierById(dead.buffs, DRIVE_BUFF_ID, unit.id);
      if (dead.team !== unit.team || dead.id === unit.id || !unit.alive) return false;
      const round = Number(state?.round ?? 1);
      const key = counterKey('h5040401-ally-death-ult', round, unit.id);
      if (readCounter(unit, key) >= 2) return false;
      bumpCounter(unit, key, 1);
      return { kind: 'extra-action', actorId: unit.id, action: 'ultimate', reason: 'h5040401-ally-death-ult' };
    }, {});

    return { ultimate: true };
  },

  'h5040401-tianji': ({ unit, state }) => {
    if (state) syncAliveAllyDr(unit, state);

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      syncAliveAllyDr(unit, hookState);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      if (payload?.unit) removeModifierById(payload.unit.debuffs, DAMAGE_DEBUFF_ID, unit.id);
      syncAliveAllyDr(unit, hookState);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id !== unit.id || Number(payload?.skill?.id) !== 2504040123) return false;
      const enemies = livingEnemies(hookState, unit.team);
      const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;
      const aw2 = hasAw2(unit);
      const m5 = hasM5(unit);
      for (const e of enemies) {
        applyDamaged(unit, e, hookState);
        if (aw2) applySilentCurse(unit, e, hookState);
        if (m5) dispelBuffs(e, 3, { events: hookState?.events, actionId });
      }
      const top = pickHighestAttack(enemies, 1)[0];
      if (top) {
        if (!aw2) applySilentCurse(unit, top, hookState);
        if (aw2) applySoulBan(unit, top, hookState);
      }
      return null;
    }, {});

    // First time each round Zero takes Tianji damage -> free Tianji
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      if (payload?.target?.id !== unit.id || !unit.alive) return false;
      if (payload?.actionType !== 'tianji' || payload?.harm?.dodged || payload?.harm?.isStatusTick) return false;
      return { kind: 'extra-action', actorId: unit.id, action: 'tianji', reason: 'h5040401-counter-tianji' };
    }, { oncePerRound: true });

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      for (const e of hookState?.allUnits ?? []) {
        if (e.proprietary?.h5040401SoulBan) {
          e.proprietary.h5040401SoulBan = false;
          removeModifierById(e.debuffs, SOUL_BAN_ID, unit.id);
        }
      }
      return null;
    }, {});

    return { tianji: true };
  },

  'h5040401-awakening-1': ({ unit }) => {
    ensureOpeningAuraHook(unit);
    ensureImmunityHook(unit);
    const thresholds = [0.80, 0.60, 0.40];
    const triggered = new Set();

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (!unit.alive || payload?.target?.team !== unit.team) return false;
      const teamUnits = (state?.allUnits ?? []).filter(u => u.team === unit.team);
      const totalMax = teamUnits.reduce((s, u) => s + Math.max(1, effectiveMaxHp(u)), 0);
      const totalHp = teamUnits.reduce((s, u) => s + (u.alive ? Math.max(0, u.hp) : 0), 0);
      const ratio = totalMax > 0 ? totalHp / totalMax : 1;
      const actions = [];
      for (const t of thresholds) {
        if (ratio < t && !triggered.has(t)) {
          triggered.add(t);
          actions.push({ kind: 'extra-action', actorId: unit.id, action: 'ultimate', reason: `h5040401-team-hp-${Math.round(t * 100)}` });
        }
      }
      return actions.length ? actions : false;
    }, {});
    return { awakening: 1 };
  },

  'h5040401-awakening-2': ({ unit }) => {
    ensureOpeningAuraHook(unit);
    const thresholds = [0.75, 0.50];
    const triggered = new Set();

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (!unit.alive || payload?.target?.team === unit.team) return false;
      const enemyUnits = (state?.allUnits ?? []).filter(u => u.team !== unit.team);
      const totalMax = enemyUnits.reduce((s, u) => s + Math.max(1, effectiveMaxHp(u)), 0);
      const totalHp = enemyUnits.reduce((s, u) => s + (u.alive ? Math.max(0, u.hp) : 0), 0);
      const ratio = totalMax > 0 ? totalHp / totalMax : 1;
      const actions = [];
      for (const t of thresholds) {
        if (ratio < t && !triggered.has(t)) {
          triggered.add(t);
          actions.push({ kind: 'extra-action', actorId: unit.id, action: 'tianji', reason: `h5040401-enemy-hp-${Math.round(t * 100)}` });
        }
      }
      return actions.length ? actions : false;
    }, {});
    return { awakening: 2 };
  },

  'h5040401-awakening-3': ({ unit }) => {
    ensureOpeningAuraHook(unit);
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload) => {
      const dead = payload?.unit;
      if (!dead || dead.team !== unit.team || dead.id === unit.id || !unit.alive) return false;
      const buffs = dead.buffs ?? [];
      if (!buffs.length) return false;
      const keepCount = Math.max(1, Math.ceil(buffs.length * 0.60));
      proprietaryOf(dead).h5040401PreservedBuffs = buffs.slice(0, keepCount).map(b => ({ ...b }));
      return null;
    }, {});
    return { awakening: 3 };
  },

  'h5040401-mastery-1': ({ unit }) => {
    ensureImmunityHook(unit);
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: REBOOT_DR_ID,
      statType: 'damage-reduction',
      magnitude: 0.35,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '354040171',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
      if (payload?.unit?.id !== unit.id) return false;
      removeModifierById(unit.buffs, REBOOT_DR_ID, unit.id);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const m5 = hasM5(unit);
      // Revive all dead allies (other than Zero who sacrificed herself to trigger 【零域重启】)
      for (const deadAlly of deadTeam(state, unit.team)) {
        if (deadAlly.id === unit.id) continue;
        tryReviveAlly(unit, deadAlly, state, { actionId, ignoreRestrictions: m5 });
      }
      // Force restore all living allies to 100% HP ignoring anti-heal, cleanse all debuffs/controls, +1000 energy
      for (const ally of livingTeam(state, unit.team)) {
        const oldHp = ally.hp;
        const maxHp = effectiveMaxHp(ally);
        ally.hp = maxHp;
        if (maxHp > oldHp && Array.isArray(state?.events)) {
          state.events.push({
            kind: 'heal', type: 'heal', id: actionId,
            srcId: unit.id, aimId: ally.id, actor: unit.id, target: ally.id,
            value: maxHp - oldHp, actualHeal: maxHp - oldHp, oldHp, hp: maxHp, newHp: maxHp,
            oldShield: ally.shield || 0, shield: ally.shield || 0, isAbilityAim: false,
          });
        }
        ally.debuffs = [];
        grantEnergy(ally, 1000);
        if (m5) {
          gainTianji(ally, 3, { events: state?.events, reason: 'h5040401-reboot-m5' });
          grantUltTianjiImmunity(ally, 3);
        }
      }
      return null;
    }, { oncePerBattle: true });
    return { mastery: 1 };
  },

  'h5040401-mastery-2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (!unit.alive) return false;
      for (const ally of livingTeam(state, unit.team)) {
        grantShield(ally, effectiveMaxHp(ally) * 0.35, state, { rounds: 2 });
      }
      return null;
    }, {});
    return { mastery: 2 };
  },

  'h5040401-mastery-3': ({ unit, state }) => {
    const p = proprietaryOf(unit);
    let lastState = state;
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      lastState = hookState;
      return false;
    }, {});
    const prevFatalGuard = p.fatalGuard;
    p.fatalGuard = (target, ctx) => {
      const round = Number(lastState?.round ?? 1);
      if (round <= 2 && lastState) {
        const aliveAllies = livingTeam(lastState, unit.team);
        const deadAllies = deadTeam(lastState, unit.team);
        if (deadAllies.length === 0 && aliveAllies.length >= 2) {
          return { survived: true, hp: 1 };
        }
      }
      return typeof prevFatalGuard === 'function' ? prevFatalGuard(target, ctx) : null;
    };
    return { mastery: 3 };
  },

  'h5040401-mastery-4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      if (!unit.alive) return false;
      for (const ally of livingTeam(state, unit.team)) {
        healUnit(unit, ally, effectiveMaxHp(ally) * 0.25, state);
      }
      return null;
    }, {});
    return { mastery: 4 };
  },

  'h5040401-mastery-5': () => ({ mastery: 5 }),
};
