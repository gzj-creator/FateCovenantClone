/**
 * Hero 1030201 — 银爵艾伦 (Alan, Quality 50 SSR Support / Camp 1 极夜)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (1 【惊惧】, 29 【眩晕】).
 */

import {
  BUFF_CHANGE_REASON,
  BUFF_SIGN,
  PROPRIETARY_HOOKS,
  applyControlOrDebuff,
  dealBonusDamage,
  effectiveAttack,
  effectiveMaxHp,
  enemyFrontRow,
  enemyPriorityFrontRow,
  hasSkill,
  healUnit,
  livingEnemies,
  makeCatalogSkill,
  pickHighestAttack,
  proprietaryOf,
  provenBuffTid,
  registerHook,
  removeModifierById,
  statTotal,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 1030201;
export const HERO_NAME = '银爵艾伦';

const FRIGHTENED_STACK_GROUP = 'four-step-checkmate';
const PROMOTION_DR_ID = 'h1030201-promotion-dr';
const BISHOP_STUN_ID = 'h1030201-bishop-stun';

function frightenedStatModifiers(alan) {
  return hasSkill(alan, '4103020162')
    ? { 'damage-reduction': -0.05, 'damage-bonus': -0.02 }
    : { 'damage-reduction': -0.05 };
}

function applyFrightened(alan, target, stacks, state, { actionId = 0, abilityId = 2103020113 } = {}) {
  if (!target?.alive || !(stacks > 0)) return null;
  if ((target.proprietary?.controlImmunityCharges ?? 0) > 0) {
    target.proprietary.controlImmunityCharges -= 1;
    return null;
  }
  const resist = Math.min(1, statTotal(target, 'status-resist') - statTotal(alan, 'status-hit'));
  if (resist > 0 && (state?.random ? state.random() : 0.5) < resist) return null;

  target.debuffs ??= [];
  const round = Number.isFinite(Number(state?.round)) ? Number(state.round) : null;
  const statModifiers = frightenedStatModifiers(alan);
  const existing = target.debuffs.find(entry =>
    entry.type === 'frightened'
    && entry.source === alan.id
    && entry.stackGroup === FRIGHTENED_STACK_GROUP);

  let added = 0;
  let result;
  if (existing) {
    const before = Math.max(1, Number(existing.stacks ?? 1));
    existing.stacks = Math.min(6, before + stacks);
    added = existing.stacks - before;
    existing.duration = 2;
    existing.remainingRounds = 2;
    existing.appliedRound = round;
    existing.statModifiers = { ...statModifiers };
    result = existing;
  } else {
    added = Math.min(6, stacks);
    result = {
      id: `h1030201-frightened-${alan.id}`,
      type: 'frightened',
      statusType: 'frightened',
      stackGroup: FRIGHTENED_STACK_GROUP,
      source: alan.id,
      sourceSkill: String(abilityId),
      stacks: added,
      maxStacks: 6,
      dispellable: true,
      durationType: 'timed',
      duration: 2,
      remainingRounds: 2,
      appliedRound: round,
      statModifiers: { ...statModifiers },
    };
    target.debuffs.push(result);
  }

  const tid = provenBuffTid('frightened');
  if (tid && added > 0 && Array.isArray(state?.events)) {
    state.events.push({
      kind: 'buff-change',
      id: actionId,
      buffs: [{
        aimId: target.id,
        tid,
        overlay: added,
        sign: BUFF_SIGN.ADD,
        casterId: alan.id,
        changeReason: BUFF_CHANGE_REASON.NONE,
        abilityId,
      }],
    });
  }
  return result;
}

function countFrightenedStacks(unit) {
  return (unit?.debuffs ?? [])
    .filter(d => d.type === 'frightened' || d.statusType === 'frightened')
    .reduce((sum, d) => sum + Math.max(1, Number(d.stacks ?? 1)), 0);
}

function syncPromotionDr(alan, state) {
  if (!alan?.alive) return;
  const frightenedEnemies = livingEnemies(state, alan.team)
    .filter(enemy => countFrightenedStacks(enemy) > 0).length;
  alan.buffs ??= [];
  if (frightenedEnemies <= 0) {
    removeModifierById(alan.buffs, PROMOTION_DR_ID, alan.id);
    return;
  }
  upsertModifier(alan.buffs, {
    id: PROMOTION_DR_ID,
    statType: 'damage-reduction',
    magnitude: 0.03 * frightenedEnemies,
    dispellable: false,
    durationType: 'permanent',
    source: alan.id,
    sourceSkill: '3103020111',
  }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
}

function syncFrightenedWeaken(alan, state) {
  if (!hasSkill(alan, '4103020162')) return;
  for (const enemy of state?.allUnits ?? []) {
    if (enemy.team === alan.team || !Array.isArray(enemy.debuffs)) continue;
    for (const debuff of enemy.debuffs) {
      if (debuff.type === 'frightened' || debuff.statusType === 'frightened') {
        debuff.statModifiers = { ...(debuff.statModifiers ?? {}), 'damage-reduction': -0.05, 'damage-bonus': -0.02 };
      }
    }
  }
}

function ensureFrightenedExpireHeal(alan) {
  const p = proprietaryOf(alan);
  if (p.h1030201ExpireHealRegistered) return;
  p.h1030201ExpireHealRegistered = true;
  p.h1030201FrightenedMap = new Map();

  const reconcile = (state) => {
    const map = p.h1030201FrightenedMap;
    let totalLost = 0;
    for (const unit of state?.allUnits ?? []) {
      if (unit.team === alan.team) continue;
      const current = unit.alive ? countFrightenedStacks(unit) : 0;
      const prev = map.get(unit.id) ?? 0;
      if (current < prev) totalLost += (prev - current);
      map.set(unit.id, current);
    }
    if (totalLost > 0 && alan.alive) {
      const ratio = hasSkill(alan, '4103020163') ? 0.015 : 0.01;
      healUnit(alan, alan, effectiveMaxHp(alan) * ratio * totalLost, state, {
        actionId: state?.currentActionId ?? 0,
      });
    }
  };

  for (const hookName of [
    PROPRIETARY_HOOKS.ROUND_START,
    PROPRIETARY_HOOKS.STATUS_APPLIED,
    PROPRIETARY_HOOKS.ACTION_END,
    PROPRIETARY_HOOKS.UNIT_DEATH,
    PROPRIETARY_HOOKS.ROUND_END,
  ]) {
    registerHook(alan, hookName, (owner, payload, state) => {
      reconcile(state);
      return null;
    }, {});
  }
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2103020113',
    name: '四步将杀',
    type: 'Ultimate',
    description: '对敌方前排目标造成127%的物理伤害，并施加3层{0}',
    ability: { tid: 2103020113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2103020113, type_des: 3, show_name: 602500636, skill_icon: 'Icon_Skill_ailun_n1.png', text: 601501001, detail_text: 0, feature: [1] },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit',
        target: { targetType: 'priority-enemy-row' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 1.27 },
      },
      {
        targetGroup: 'hit',
        target: { targetType: 'priority-enemy-row' },
        effect: {
          type: 'status',
          statusType: 'frightened',
          stacks: 3,
          maxStacks: 6,
          stackGroup: FRIGHTENED_STACK_GROUP,
          statModifiers: { 'damage-reduction': -0.05 },
        },
        duration: { durationType: 'timed', rounds: 2 },
      },
    ],
  }),
  makeCatalogSkill({
    id: '3103020111',
    name: '升变绝杀',
    type: 'Passive',
    description: '场上每存在一个携带{0}的敌人，会使自身受到最终伤害降低3%',
    ability: { tid: 3103020111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103020111, type_des: 2, show_name: 602500739, skill_icon: 'Icon_Skill_ailun_b1.png', text: 601502005, detail_text: 0, feature: [1] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '3103020131',
    name: '双象优势',
    type: 'Passive',
    description: '释放终结技时，有80%概率使敌方前排攻击最高的单位{0}',
    ability: { tid: 3103020131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103020131, type_des: 2, show_name: 602500741, skill_icon: 'Icon_Skill_ailun_b3.png', text: 601502007, detail_text: 0, feature: [29] },
    effectType: 'status',
    targetType: 'front-row-highest-attack',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '3103020151',
    name: '王车易位',
    type: 'Passive',
    description: '战斗开始时，对敌方全体造成40%物理伤害，并施加3层{0}',
    ability: { tid: 3103020151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103020151, type_des: 2, show_name: 602500743, skill_icon: 'Icon_Skill_ailun_b5.png', text: 601502009, detail_text: 0, feature: [1] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103020161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}每1层消失或被驱散时，回复自己最大生命值的1%',
    ability: { tid: 4103020161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103020161, type_des: 4, show_name: 602501012, skill_icon: 'Icon_Skill_juexing.png', text: 601503003, detail_text: 0, feature: [1] },
    effectType: 'heal',
    targetType: 'self',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103020162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每层{0}还会使目标造成的最终伤害减少2%，上限12%',
    ability: { tid: 4103020162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103020162, type_des: 4, show_name: 602501013, skill_icon: 'Icon_Skill_juexing.png', text: 601503004, detail_text: 0, feature: [1] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103020163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}每1层消失或被驱散时，回复自己最大生命值的1.5%',
    ability: { tid: 4103020163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103020163, type_des: 4, show_name: 602501014, skill_icon: 'Icon_Skill_juexing.png', text: 601503005, detail_text: 0, feature: [1] },
    effectType: 'heal',
    targetType: 'self',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '313020171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 313020171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313020171, type_des: 9, show_name: 6503111, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400011, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true },
      duration: { durationType: 'permanent', rounds: 0 },
      chance: 1,
    }],
    triggers: [{
      triggerType: 'on-round-start',
      condition: null,
      conditionKey: null,
      cooldown: 0,
      maxTriggers: 1,
      oncePerBattle: true,
      oncePerRound: false,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      priority: 0,
    }],
  }),
  makeCatalogSkill({
    id: '313020172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 313020172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313020172, type_des: 9, show_name: 6503112, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400012, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true },
      duration: { durationType: 'permanent', rounds: 0 },
      chance: 1,
    }],
    triggers: [{
      triggerType: 'on-round-start',
      condition: null,
      conditionKey: null,
      cooldown: 0,
      maxTriggers: 1,
      oncePerBattle: true,
      oncePerRound: false,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      priority: 0,
    }],
  }),
  makeCatalogSkill({
    id: '313020173',
    name: '超群技艺',
    type: 'Mastery',
    description: '进入战斗后，异常状态命中和异常状态抗性提升10%',
    ability: { tid: 313020173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313020173, type_des: 9, show_name: 6503113, skill_icon: 'mastery_skill_blue_01.png', text: 604400013, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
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
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 1,
        oncePerBattle: true,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'status-hit', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
      },
      {
        triggerType: 'on-round-start',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 1,
        oncePerBattle: true,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'status-resist', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
      },
    ],
  }),
  makeCatalogSkill({
    id: '313020174',
    name: '慑魂奇招',
    type: 'Mastery',
    description: '普攻/绝招后，给目标额外附加1层【惊惧】，持续2回合',
    ability: { tid: 313020174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313020174, type_des: 9, show_name: 6503114, skill_icon: 'mastery_skill_blue_02.png', text: 604400014, detail_text: 0, feature: [] },
    effectType: 'status',
    targetType: 'single',
    energyCost: 0,
    effects: [{
      target: { targetType: 'single' },
      effect: {
        type: 'status',
        statusType: 'frightened',
        stacks: 1,
        maxStacks: 6,
        stackGroup: FRIGHTENED_STACK_GROUP,
        statModifiers: { 'damage-reduction': -0.05 },
        duration: 2,
        dispellable: true,
        sourceSkill: '313020174',
      },
      duration: { durationType: 'timed', rounds: 2 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '313020175',
    name: '定制策略',
    type: 'Mastery',
    description: '释放终结技时，给敌方前排攻击最高单位额外施加1层【惊惧】',
    ability: { tid: 313020175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313020175, type_des: 9, show_name: 6503115, skill_icon: 'mastery_skill_blue_03.png', text: 604400015, detail_text: 0, feature: [] },
    effectType: 'status',
    targetType: 'front-row-highest-attack',
    energyCost: 0,
    effects: [{
      target: { targetType: 'front-row-highest-attack' },
      effect: {
        type: 'status',
        statusType: 'frightened',
        stacks: 1,
        maxStacks: 6,
        stackGroup: FRIGHTENED_STACK_GROUP,
        statModifiers: { 'damage-reduction': -0.05 },
        duration: 2,
        dispellable: true,
        sourceSkill: '313020175',
      },
      duration: { durationType: 'timed', rounds: 2 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '6910001004',
    name: 'Skill 6910001004',
    type: 'Passive',
    description: '',
    ability: { tid: 6910001004, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: null,
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
    status: 'MetadataOnly',
    category: 'metadata fallback',
  }),
];

export const RULES = [
  {
    skillId: '3103020111',
    kind: 'h1030201-promotion-dr',
    requires: ['场上每存在一个携带{0}的敌人，会使自身受到最终伤害降低3%'],
    evidence: '场上每存在一个携带【惊惧】的敌人，会使自身受到最终伤害降低3%',
    config: {},
  },
  {
    skillId: '3103020131',
    kind: 'h1030201-bishop-stun',
    requires: ['释放终结技时，有80%概率使敌方前排攻击最高的单位{0}'],
    evidence: '释放终结技时，有80%概率使敌方前排攻击最高的单位【眩晕】',
    config: {},
  },
  {
    skillId: '3103020151',
    kind: 'h1030201-castling',
    requires: ['战斗开始时，对敌方全体造成40%物理伤害，并施加3层{0}'],
    evidence: '战斗开始时，对敌方全体造成40%物理伤害，并施加3层【惊惧】',
    config: {},
  },
  {
    skillId: '4103020161',
    kind: 'h1030201-frightened-expire-heal',
    requires: ['{0}每1层消失或被驱散时，回复自己最大生命值的1%'],
    evidence: '【惊惧】每1层消失或被驱散时，回复自己最大生命值的1%',
    config: { tier: 1 },
  },
  {
    skillId: '4103020162',
    kind: 'h1030201-frightened-weaken',
    requires: ['每层{0}还会使目标造成的最终伤害减少2%，上限12%'],
    evidence: '每层【惊惧】还会使目标造成的最终伤害减少2%，上限12%',
    config: {},
  },
  {
    skillId: '4103020163',
    kind: 'h1030201-frightened-expire-heal',
    requires: ['{0}每1层消失或被驱散时，回复自己最大生命值的1.5%'],
    evidence: '【惊惧】每1层消失或被驱散时，回复自己最大生命值的1.5%',
    config: { tier: 3 },
  },
  {
    skillId: '313020174',
    kind: 'h1030201-mastery-4',
    requires: ['普攻/绝招后，给目标额外附加1层【惊惧】，持续2回合'],
    evidence: '普攻/绝招后，给目标额外附加1层【惊惧】，持续2回合',
    config: { replaceTriggers: true },
  },
  {
    skillId: '313020175',
    kind: 'h1030201-mastery-5',
    requires: ['释放终结技时，给敌方前排攻击最高单位额外施加1层【惊惧】'],
    evidence: '释放终结技时，给敌方前排攻击最高单位额外施加1层【惊惧】',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h1030201-promotion-dr': ({ unit }) => {
    for (const hookName of [
      PROPRIETARY_HOOKS.ROUND_START,
      PROPRIETARY_HOOKS.ACTION_START,
      PROPRIETARY_HOOKS.BEFORE_ACTION,
      PROPRIETARY_HOOKS.STATUS_APPLIED,
      PROPRIETARY_HOOKS.ACTION_END,
      PROPRIETARY_HOOKS.UNIT_DEATH,
      PROPRIETARY_HOOKS.ROUND_END,
    ]) {
      registerHook(unit, hookName, (owner, payload, state) => {
        syncPromotionDr(unit, state);
        return null;
      }, {});
    }
    return { perEnemyDr: 0.03 };
  },

  'h1030201-bishop-stun': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate' || !unit.alive) return false;
      const front = enemyFrontRow(state, unit.team);
      const pool = front.length ? front : enemyPriorityFrontRow(state, unit.team);
      const target = pickHighestAttack(pool, 1)[0];
      if (!target?.alive) return false;
      const rand = state?.random ?? Math.random;
      if (rand() >= 0.80) return null;
      const resist = Math.min(1, statTotal(target, 'status-resist') - statTotal(unit, 'status-hit'));
      if (resist > 0 && rand() < resist) return null;
      applyControlOrDebuff(unit, target, {
        id: BISHOP_STUN_ID,
        type: 'stun',
        statusType: 'stun',
        duration: 1,
        preventAction: true,
        round: state?.round ?? 1,
        events: state?.events,
        actionId: payload?.actionId ?? 0,
        abilityId: 3103020131,
      });
      return null;
    }, {});
    return { stunChance: 0.80 };
  },

  'h1030201-castling': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (Number(payload?.round) !== 1 || !unit.alive) return false;
      for (const enemy of livingEnemies(state, unit.team)) {
        dealBonusDamage(unit, enemy, effectiveAttack(unit) * 0.40, state, {
          isTrueDamage: false,
          canCrit: true,
          actionId: 0,
        });
        if (enemy.alive) {
          applyFrightened(unit, enemy, 3, state, { actionId: 0, abilityId: 3103020151 });
        }
      }
      syncPromotionDr(unit, state);
      return null;
    }, { oncePerBattle: true });
    return { openingDamage: 0.40, openingFrightened: 3 };
  },

  'h1030201-frightened-expire-heal': ({ unit, rule }) => {
    ensureFrightenedExpireHeal(unit);
    return { awakeningTier: Number(rule.config?.tier ?? 1) };
  },

  'h1030201-frightened-weaken': ({ unit }) => {
    for (const hookName of [
      PROPRIETARY_HOOKS.ROUND_START,
      PROPRIETARY_HOOKS.STATUS_APPLIED,
      PROPRIETARY_HOOKS.ACTION_END,
    ]) {
      registerHook(unit, hookName, (owner, payload, state) => {
        syncFrightenedWeaken(unit, state);
        return null;
      }, {});
    }
    return { perLayerDamageReduction: 0.02, maxReduction: 0.12 };
  },

  'h1030201-mastery-4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack' || !unit.alive) return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const targets = livingEnemies(state, unit.team).filter(e => targetIds.has(e.id));
      const pool = targets.length ? targets : enemyPriorityFrontRow(state, unit.team).slice(0, 1);
      for (const target of pool) {
        applyFrightened(unit, target, 1, state, {
          actionId: payload?.actionId ?? 0,
          abilityId: 313020174,
        });
      }
      return null;
    }, {});
    return { basicFrightened: 1 };
  },

  'h1030201-mastery-5': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate' || !unit.alive) return false;
      const front = enemyFrontRow(state, unit.team);
      const pool = front.length ? front : enemyPriorityFrontRow(state, unit.team);
      const target = pickHighestAttack(pool, 1)[0];
      if (!target?.alive) return false;
      applyFrightened(unit, target, 1, state, {
        actionId: payload?.actionId ?? 0,
        abilityId: 313020175,
      });
      return null;
    }, {});
    return { ultExtraFrightened: 1 };
  },
};
