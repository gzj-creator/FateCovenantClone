/**
 * Hero 4030301 — 天启之子 (Child of Apocalypse, Quality 50 SSR)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (14 【圣裁】).
 */

import {
  PROPRIETARY_HOOKS,
  applyControlOrDebuff,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  effectiveAttack,
  effectiveMaxHp,
  grantEnergy,
  hasSkill,
  healUnit,
  livingEnemies,
  makeCatalogSkill,
  proprietaryOf,
  readCounter,
  registerHook,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 4030301;
export const HERO_NAME = '天启之子';

const HOLY_JUDGMENT_ID = 'h4030301-holy-judgment';
const MASTERY4_NEXT_ULT_ID = 'h4030301-mastery4-next-ult';

function holyJudgmentSpec(caster) {
  const aw1 = hasSkill(caster, '4403030161');
  const aw2 = hasSkill(caster, '4403030162');
  const slot4 = hasSkill(caster, '3403030131');
  const m5 = hasSkill(caster, '343030175');

  const roundStartDamage = aw1
    ? { targetMaxHpRatio: 0.06, casterMaxHpCap: 0.09 }
    : { targetMaxHpRatio: 0.05, casterMaxHpCap: 0.075 };

  const statModifiers = {};
  if (aw2) statModifiers['energy-bonus'] = -0.20;
  else if (slot4) statModifiers['energy-bonus'] = -0.10;
  if (m5) statModifiers['damage-reduction'] = -0.08;

  return {
    roundStartDamage,
    statModifiers: Object.keys(statModifiers).length ? statModifiers : undefined,
  };
}

function enrichHolyJudgmentOnTarget(caster, target) {
  if (!target?.debuffs?.length) return;
  const spec = holyJudgmentSpec(caster);
  for (const d of target.debuffs) {
    if ((d.type === 'holy-judgment' || d.statusType === 'holy-judgment') && d.source === caster.id) {
      d.roundStartDamage = { ...spec.roundStartDamage };
      if (spec.statModifiers) {
        d.statModifiers = { ...(d.statModifiers ?? {}), ...spec.statModifiers };
      }
    }
  }
}

function applyHolyJudgment(caster, target, state, actionId) {
  if (!target?.alive) return null;
  const spec = holyJudgmentSpec(caster);
  const round = Number.isFinite(Number(state?.round)) ? Number(state.round) : null;
  // Refresh existing catalog or proprietary holy-judgment from this caster
  const existing = target.debuffs?.find(d =>
    (d.type === 'holy-judgment' || d.statusType === 'holy-judgment') && d.source === caster.id);
  if (existing) {
    existing.remainingRounds = 2;
    existing.duration = 2;
    existing.appliedRound = round;
    existing.roundStartDamage = { ...spec.roundStartDamage };
    if (spec.statModifiers) {
      existing.statModifiers = { ...(existing.statModifiers ?? {}), ...spec.statModifiers };
    }
    trackJudgedEnemy(caster, target.id);
    return existing;
  }
  const entry = applyControlOrDebuff(caster, target, {
    id: HOLY_JUDGMENT_ID,
    type: 'holy-judgment',
    statusType: 'holy-judgment',
    duration: 2,
    roundStartDamage: spec.roundStartDamage,
    statModifiers: spec.statModifiers,
    round,
    events: state?.events,
    actionId,
    abilityId: 3403030131,
  });
  if (entry) trackJudgedEnemy(caster, target.id);
  return entry;
}

function trackJudgedEnemy(caster, enemyId) {
  const prop = proprietaryOf(caster);
  prop.h4030301TrackedJudged ??= new Set();
  prop.h4030301TrackedJudged.add(enemyId);
}

function checkRemovedJudgments(caster, state, actionId) {
  const prop = proprietaryOf(caster);
  const tracked = prop.h4030301TrackedJudged;
  if (!tracked || !tracked.size) return;
  const hasDrain = hasSkill(caster, '3403030151') || hasSkill(caster, '4403030163');
  const aw3 = hasSkill(caster, '4403030163');
  const round = Number(state?.round ?? 1);

  for (const enemyId of [...tracked]) {
    const enemy = (state?.allUnits ?? []).find(u => u.id === enemyId);
    if (!enemy || !enemy.alive) {
      tracked.delete(enemyId);
      continue;
    }
    const stillHas = enemy.debuffs?.some(d =>
      (d.type === 'holy-judgment' || d.statusType === 'holy-judgment') && d.source === caster.id);
    if (stillHas) continue;
    tracked.delete(enemyId);
    if (!caster.alive || !hasDrain) continue;

    // 4403030163: 每位冒险者每回合限制1次
    const key = counterKey('h4030301-sin-drain', round, enemyId);
    if (aw3 && readCounter(caster, key) >= 1) continue;
    bumpCounter(caster, key, 1);

    const energyAmt = aw3 ? 125 : 75;
    const healRatio = aw3 ? 0.08 : 0.05;
    grantEnergy(caster, energyAmt, { respectBonus: true });
    healUnit(caster, caster, effectiveMaxHp(caster) * healRatio, state, { actionId });
  }
}

function ensureApocalypseJudgmentHooks(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h4030301JudgmentRegistered) return;
  prop.h4030301JudgmentRegistered = true;

  // Enrich any holy-judgment applied via catalog ultimate 2403030113
  registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload) => {
    if (payload?.actor?.id !== unit.id) return false;
    if (payload?.statusType !== 'holy-judgment') return false;
    const target = payload?.target;
    if (!target?.alive) return false;
    enrichHolyJudgmentOnTarget(unit, target);
    trackJudgedEnemy(unit, target.id);
    return null;
  }, {});

  // 3403030131 无限圣裁: 普攻/绝招会对目标施加【圣裁】
  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    if (unit.alive && payload?.actor?.id === unit.id && payload?.actionType === 'attack' && hasSkill(unit, '3403030131')) {
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      for (const enemy of livingEnemies(state, unit.team)) {
        if (!targetIds.has(enemy.id)) continue;
        applyHolyJudgment(unit, enemy, state, actionId);
      }
    }
    checkRemovedJudgments(unit, state, actionId);
    return null;
  }, {});

  registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
    checkRemovedJudgments(unit, state, 0);
    return null;
  }, {});

  registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
    checkRemovedJudgments(unit, state, 0);
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2403030113',
    name: '时间炸弹',
    type: 'Ultimate',
    description: '对敌方全体造成83%的魔法伤害，并有55%概率附加{0}',
    ability: { tid: 2403030113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2403030113, type_des: 3, show_name: 602500710, skill_icon: 'Icon_Skill_lafeier_n1.png', text: 601501075, detail_text: 0, feature: [14] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit',
        target: { targetType: 'all-enemies' },
        effect: { type: 'damage', damageType: 'magical', multiplier: 0.83 },
      },
      {
        targetGroup: 'hit',
        target: { targetType: 'all-enemies' },
        effect: {
          type: 'status',
          statusType: 'holy-judgment',
          unique: true,
          roundStartDamage: { targetMaxHpRatio: 0.05, casterMaxHpCap: 0.075 },
        },
        duration: { durationType: 'timed', rounds: 2 },
        chance: 0.55,
      },
    ],
  }),
  makeCatalogSkill({
    id: '3403030111',
    name: '禁忌圣裁',
    type: 'Passive',
    description: '释放终结技时，对处于{0}状态的敌人额外附加15%的魔法伤害',
    ability: { tid: 3403030111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403030111, type_des: 2, show_name: 602500944, skill_icon: 'Icon_Skill_lafeier_b1.png', text: 601502210, detail_text: 0, feature: [14] },
    effectType: 'damage',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '3403030131',
    name: '无限圣裁',
    type: 'Passive',
    description: '普攻/绝招会对目标施加{0}；携带{0}的敌人，回能速度降低10%',
    ability: { tid: 3403030131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403030131, type_des: 2, show_name: 602500946, skill_icon: 'Icon_Skill_lafeier_b3.png', text: 601502212, detail_text: 0, feature: [14] },
    effectType: 'status',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '3403030151',
    name: '原罪汲取',
    type: 'Passive',
    description: '当敌方某个单位解除{0}时，施法者立刻恢复75点能量和5%的最大生命',
    ability: { tid: 3403030151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403030151, type_des: 2, show_name: 602500948, skill_icon: 'Icon_Skill_lafeier_b5.png', text: 601502214, detail_text: 0, feature: [14] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4403030161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}每回合造成的伤害提高至目标最大生命值的6%（不超过施法者最大生命值的9%）',
    ability: { tid: 4403030161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403030161, type_des: 4, show_name: 602501135, skill_icon: 'Icon_Skill_juexing.png', text: 601503126, detail_text: 0, feature: [14] },
    effectType: 'damage',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4403030162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '携带{0}的敌人，回能速度降低系数提升至20%',
    ability: { tid: 4403030162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403030162, type_des: 4, show_name: 602501136, skill_icon: 'Icon_Skill_juexing.png', text: 601503127, detail_text: 0, feature: [14] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4403030163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '当敌方某个单位解除{0}时（每位冒险者每回合限制1次），施法者立刻恢复125点能量和8%的最大生命',
    ability: { tid: 4403030163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403030163, type_des: 4, show_name: 602501137, skill_icon: 'Icon_Skill_juexing.png', text: 601503128, detail_text: 0, feature: [14] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '343030171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 343030171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343030171, type_des: 9, show_name: 6503311, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400211, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 }],
  }),
  makeCatalogSkill({
    id: '343030172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 343030172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343030172, type_des: 9, show_name: 6503312, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400212, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0 }],
  }),
  makeCatalogSkill({
    id: '343030173',
    name: '直击要害',
    type: 'Mastery',
    description: '进入战斗后，暴击率提升5%和暴击伤害加成提升10%',
    ability: { tid: 343030173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343030173, type_des: 9, show_name: 6503313, skill_icon: 'mastery_skill_red_01.png', text: 604400213, detail_text: 0, feature: [] },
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
    id: '343030174',
    name: '伺机待发',
    type: 'Mastery',
    description: '普攻/绝招后，自身下一次终结技伤害提升15%',
    ability: { tid: 343030174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343030174, type_des: 9, show_name: 6503314, skill_icon: 'mastery_skill_red_02.png', text: 604400214, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '343030175',
    name: '永世罪罚',
    type: 'Mastery',
    description: '【圣裁】在原加成之上额外降低8%最终减伤',
    ability: { tid: 343030175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343030175, type_des: 9, show_name: 6503315, skill_icon: 'mastery_skill_red_03.png', text: 604400215, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '6910001045',
    name: '',
    type: 'Passive',
    description: '',
    ability: { tid: 6910001045, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: null,
    status: 'MetadataOnly',
    category: 'metadata fallback',
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
];

export const RULES = [
  {
    skillId: '3403030111',
    kind: 'h4030301-forbidden-judgment',
    requires: ['释放终结技时，对处于', '状态的敌人额外附加15%的魔法伤害'],
    evidence: '释放终结技时，对处于【圣裁】状态的敌人额外附加15%的魔法伤害',
    config: {},
  },
  {
    skillId: '3403030131',
    kind: 'h4030301-judgment-engine',
    requires: ['普攻/绝招会对目标施加', '回能速度降低10%'],
    evidence: '普攻/绝招会对目标施加【圣裁】；携带【圣裁】的敌人，回能速度降低10%',
    config: {},
  },
  {
    skillId: '3403030151',
    kind: 'h4030301-judgment-engine',
    requires: ['当敌方某个单位解除', '施法者立刻恢复75点能量和5%的最大生命'],
    evidence: '当敌方某个单位解除【圣裁】时，施法者立刻恢复75点能量和5%的最大生命',
    config: {},
  },
  {
    skillId: '4403030161',
    kind: 'h4030301-judgment-engine',
    requires: ['每回合造成的伤害提高至目标最大生命值的6%（不超过施法者最大生命值的9%）'],
    evidence: '【圣裁】每回合造成的伤害提高至目标最大生命值的6%（不超过施法者最大生命值的9%）',
    config: {},
  },
  {
    skillId: '4403030162',
    kind: 'h4030301-judgment-engine',
    requires: ['回能速度降低系数提升至20%'],
    evidence: '携带【圣裁】的敌人，回能速度降低系数提升至20%',
    config: {},
  },
  {
    skillId: '4403030163',
    kind: 'h4030301-judgment-engine',
    requires: ['每位冒险者每回合限制1次', '施法者立刻恢复125点能量和8%的最大生命'],
    evidence: '当敌方某个单位解除【圣裁】时（每位冒险者每回合限制1次），施法者立刻恢复125点能量和8%的最大生命',
    config: {},
  },
  {
    skillId: '343030174',
    kind: 'h4030301-mastery4-next-ult',
    requires: ['普攻/绝招后，自身下一次终结技伤害提升15%'],
    evidence: '普攻/绝招后，自身下一次终结技伤害提升15%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '343030175',
    kind: 'h4030301-judgment-engine',
    requires: ['【圣裁】在原加成之上额外降低8%最终减伤'],
    evidence: '【圣裁】在原加成之上额外降低8%最终减伤',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h4030301-forbidden-judgment': ({ unit }) => {
    // Snapshot enemies already afflicted by 【圣裁】 before ultimate lands
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      if (!state?.actionContext) return false;
      const judged = new Set();
      for (const enemy of livingEnemies(state, unit.team)) {
        if (enemy.debuffs?.some(d => d.type === 'holy-judgment' || d.statusType === 'holy-judgment')) {
          judged.add(enemy.id);
        }
      }
      state.actionContext.h4030301PreJudged = judged;
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      if (payload?.harm?.dodged || payload?.harm?.isStatusTick) return false;
      const target = payload?.target;
      if (!target?.alive) return false;
      const preJudged = state?.actionContext?.h4030301PreJudged;
      const hasJudged = preJudged instanceof Set
        ? preJudged.has(target.id)
        : target.debuffs?.some(d => d.type === 'holy-judgment' || d.statusType === 'holy-judgment');
      if (!hasJudged) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      dealBonusDamage(unit, target, effectiveAttack(unit) * 0.15, state, {
        actionId,
        isTrueDamage: false,
        canCrit: true,
        isStatusTick: true,
      });
      return null;
    }, {});
    return { forbiddenJudgment: true };
  },

  'h4030301-judgment-engine': ({ unit }) => {
    ensureApocalypseJudgmentHooks(unit);
    return { judgmentEngine: true };
  },

  'h4030301-mastery4-next-ult': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      if (!unit.alive) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: MASTERY4_NEXT_ULT_ID,
        statType: 'damage-bonus',
        actionType: 'ultimate',
        magnitude: 0.15,
        durationType: 'trigger-count',
        remainingTriggers: 1,
        trigger: 'ultimate',
        source: unit.id,
        sourceSkill: '343030174',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
      return null;
    }, {});
    return { mastery4NextUlt: true };
  },
};
