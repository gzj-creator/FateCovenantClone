/**
 * Hero 3030701 — 焰舞 (Yanwu / Flame Dance, Quality 50 SSR Elemental Attack/Burn)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (4 【燃烧】, 126 【灼炎之心】).
 */

import {
  BUFF_CHANGE_REASON,
  BUFF_SIGN,
  PROMPT,
  PROPRIETARY_HOOKS,
  addLayer,
  dealBonusDamage,
  effectiveAttack,
  grantEnergy,
  hasSkill,
  layerValue,
  livingEnemies,
  makeCatalogSkill,
  proprietaryOf,
  provenBuffTid,
  reduceEnergy,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';
import { runHooks } from '../proprietary-state.mjs';

export const HERO_ID = 3030701;
export const HERO_NAME = '焰舞';

const BLAZING_HEART_LAYER = 'h3030701-blazing-heart';
const FLAMMABLE_BURN_ID = 'h3030701-flammable-burn';
const AWAKE2_HEART_DEF_ID = 'h3030701-awake2-heart-def';

const BUFF_STATUS_TYPES = new Set([
  'protection', 'invulnerable', 'strengthened', 'hasted', 'energized', 'prayer',
]);

function recomputeBurnRatio(status) {
  if (!status?.roundStartDamage) return;
  if (status.baseBurnRatio === undefined) {
    status.baseBurnRatio = Number(status.roundStartDamage.attackRatio ?? 0.20);
  }
  const bonuses = status.burnBonusMap ? Object.values(status.burnBonusMap) : [];
  const totalBonus = bonuses.reduce((sum, v) => sum + Number(v || 0), 0);
  status.roundStartDamage.attackRatio = Math.round(status.baseBurnRatio * (1 + totalBonus) * 1e6) / 1e6;
}

function syncYanwuBurnBonus(owner, state) {
  const stacks = layerValue(owner, BLAZING_HEART_LAYER);
  const bonus = stacks * 0.02;
  for (const unit of state?.allUnits ?? []) {
    if (unit.team === owner.team) continue;
    for (const debuff of unit.debuffs ?? []) {
      if ((debuff.type === 'burn' || debuff.statusType === 'burn') && debuff.source === owner.id) {
        debuff.roundStartDamage ??= { attackRatio: 0.20 };
        debuff.burnBonusMap ??= {};
        debuff.burnBonusMap['h3030701-blazing-heart'] = bonus;
        recomputeBurnRatio(debuff);
      }
    }
  }
}

function syncAwake2HeartDefense(owner, state) {
  if (!hasSkill(owner, '4303070162')) return;
  const stacks = layerValue(owner, BLAZING_HEART_LAYER);
  if (owner.alive && stacks > 0) {
    owner.buffs ??= [];
    upsertModifier(owner.buffs, {
      id: AWAKE2_HEART_DEF_ID,
      statModifiers: { 'damage-reduction': 0.45, 'status-resist': 0.45 },
      durationType: 'permanent',
      dispellable: false,
      source: owner.id,
      sourceSkill: '4303070162',
    }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
  } else {
    removeModifierById(owner.buffs, AWAKE2_HEART_DEF_ID, owner.id);
  }
}

function detonateYanwuBurns(owner, target, detonateAll, state, actionId) {
  if (!target?.alive || !Array.isArray(target.debuffs)) return 0;
  syncYanwuBurnBonus(owner, state);
  let totalRemoved = 0;
  let totalDamage = 0;
  for (let i = target.debuffs.length - 1; i >= 0; i--) {
    const burn = target.debuffs[i];
    if ((burn.type !== 'burn' && burn.statusType !== 'burn') || burn.source !== owner.id) continue;
    const perRoundRatio = Number(burn.roundStartDamage?.attackRatio ?? 0.20);
    const remainingRounds = Math.max(1, Number(burn.remainingRounds ?? burn.duration ?? 2));
    const stacks = Math.max(1, Math.floor(Number(burn.stacks) || 1));
    const take = detonateAll ? stacks : 1;
    totalDamage += effectiveAttack(owner) * perRoundRatio * remainingRounds * take;
    totalRemoved += take;
    if (stacks > take) {
      burn.stacks = stacks - take;
    } else {
      target.debuffs.splice(i, 1);
    }
    if (!detonateAll) break;
  }
  if (totalRemoved > 0) {
    const tid = provenBuffTid('burn');
    if (tid && Array.isArray(state?.events)) {
      state.events.push({
        kind: 'buff-change',
        id: actionId,
        buffs: [{
          aimId: target.id,
          tid,
          overlay: totalRemoved,
          sign: BUFF_SIGN.REMOVE,
          casterId: owner.id,
          changeReason: BUFF_CHANGE_REASON.NONE,
          abilityId: 3303070151,
        }],
      });
    }
    dealBonusDamage(owner, target, totalDamage, state, {
      actionId,
      isTrueDamage: true,
      canCrit: false,
      prompt: PROMPT.HARM_FIRE,
    });
  }
  return totalRemoved;
}

function triggerBlazingImpact(owner, state, actionId) {
  if (!owner?.alive) return;
  const enemies = livingEnemies(state, owner.team);
  if (!enemies.length) return;
  const hasA3 = hasSkill(owner, '4303070163');
  const totalDmgMult = hasA3 ? 12.0 : 10.0;
  const perUnitDmgCap = hasA3 ? 3.0 : 2.5;
  const totalEnergy = hasA3 ? 2000 : 1500;
  const perUnitEnergyCap = hasA3 ? 500 : 375;

  const eachDmgMult = Math.min(perUnitDmgCap, totalDmgMult / enemies.length);
  const eachEnergy = Math.min(perUnitEnergyCap, Math.floor(totalEnergy / enemies.length));
  const rawMagicDmg = effectiveAttack(owner) * eachDmgMult;

  for (const enemy of enemies) {
    if (!enemy.alive) continue;
    dealBonusDamage(owner, enemy, rawMagicDmg, state, {
      actionId,
      isTrueDamage: false,
      canCrit: true,
    });
    if (!enemy.alive) continue;
    reduceEnergy(enemy, eachEnergy);
    detonateYanwuBurns(owner, enemy, hasA3, state, actionId);
  }
}

function grantBlazingHeart(owner, count, state, actionId) {
  if (!owner?.alive || !(count > 0)) return;
  addLayer(owner, BLAZING_HEART_LAYER, count, { max: 15 });
  syncYanwuBurnBonus(owner, state);
  syncAwake2HeartDefense(owner, state);

  if (hasSkill(owner, '3303070151')) {
    const prop = proprietaryOf(owner);
    prop.h3030701HeartAccum = (prop.h3030701HeartAccum || 0) + count;
    while (prop.h3030701HeartAccum >= 15 && owner.alive) {
      prop.h3030701HeartAccum -= 15;
      triggerBlazingImpact(owner, state, actionId);
    }
  }
}

function withFlag(skill, extraImpl) {
  return { ...skill, implementation: { ...skill.implementation, ...extraImpl } };
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2303070113',
    name: '烈火轰雷',
    type: 'Ultimate',
    description: '对敌方全体目标，造成83%的法术伤害，有70%概率施加{0}，持续2回合\n解锁天赋【易燃】：焰舞在场时，敌方单位受到异常状态时，25%概率额外被焰舞额外添加一层{0}，该燃烧最多叠加6层，持续2回合',
    ability: { tid: 2303070113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2303070113, type_des: 3, show_name: 602501221, skill_icon: 'Icon_Skill_yanwu_n1.png', text: 601501104, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'all-enemies' },
        effect: { type: 'damage', damageType: 'magical', multiplier: 0.83, canCrit: true },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'all-enemies' },
        effect: {
          type: 'status',
          statusType: 'burn',
          stacks: 1,
          maxStacks: 99,
          dispellable: true,
          roundStartDamage: { attackRatio: 0.2 },
          sourceSkill: '2303070113',
        },
        duration: { durationType: 'timed', rounds: 2 },
        chance: 0.7,
      },
    ],
  }),
  makeCatalogSkill({
    id: '3303070111',
    name: '急剧升温',
    type: 'Passive',
    description: '自己每对敌方施加一层{0}，会给自身施加1层{1}，最多叠加15层',
    ability: { tid: 3303070111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3303070111, type_des: 2, show_name: 602501222, skill_icon: 'Icon_Skill_yanwu_b1.png', text: 601502294, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3303070131',
    name: '驭火不息',
    type: 'Passive',
    description: '【以逸待劳】如果本回合焰舞没有释放终结技，则回合结束时回复300点能量；如果释放了终结技，则下回合开始获得3层{0}',
    ability: { tid: 3303070131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3303070131, type_des: 2, show_name: 602501224, skill_icon: 'Icon_Skill_yanwu_b3.png', text: 601502296, detail_text: 0 },
    effectType: 'energy',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3303070151',
    name: '燎原之势',
    type: 'Passive',
    description: '{1}累积获得15层时释放1次【爆炎冲击】造成攻击力1000%的法术伤害和1500点能量削减由敌方全体均摊（每个单位最多承担250%的伤害和375点能量削减），立即引爆焰舞施加的1层{0}造成额外真实伤害',
    ability: { tid: 3303070151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3303070151, type_des: 2, show_name: 602501226, skill_icon: 'Icon_Skill_yanwu_b5.png', text: 601502298, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4303070161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【易燃】受到异常状态时添加{0}概率提升至35%，最多可叠加层数提升至10层；【易燃】添加的{0}效果，每层额外降低敌方2%的攻击力',
    ability: { tid: 4303070161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4303070161, type_des: 4, show_name: 602501227, skill_icon: 'Icon_Skill_juexing.png', text: 601503177, detail_text: 0 },
    effectType: 'status',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '4303070162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '拥有{0}时，额外提升45%的伤害减免、45%异常状态抗性',
    ability: { tid: 4303070162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4303070162, type_des: 4, show_name: 602501228, skill_icon: 'Icon_Skill_juexing.png', text: 601503178, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4303070163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【爆炎冲击】将引爆焰舞施加的全部{0}状态造成额外伤害，伤害系数提升至1200%，削减能量提升至2000点（每个单位最多承担300%的伤害和500点能量削减）',
    ability: { tid: 4303070163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4303070163, type_des: 4, show_name: 602501229, skill_icon: 'Icon_Skill_juexing.png', text: 601503179, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '333070171',
    name: '重击',
    type: 'Mastery',
    description: '进入战斗后，最终伤害加成提升5%',
    ability: { tid: 333070171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333070171, type_des: 9, show_name: 6503518, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400281, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true },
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
        effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      priority: 0,
    }],
  }),
  makeCatalogSkill({
    id: '333070172',
    name: '无畏',
    type: 'Mastery',
    description: '进入战斗后，攻击力增幅提升5%',
    ability: { tid: 333070172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333070172, type_des: 9, show_name: 6503519, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400282, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true },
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
        effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      priority: 0,
    }],
  }),
  makeCatalogSkill({
    id: '333070173',
    name: '流火天降',
    type: 'Mastery',
    description: '进入战斗后，暴击率提升5%和暴击伤害加成提升10%',
    ability: { tid: 333070173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333070173, type_des: 9, show_name: 6503520, skill_icon: 'mastery_skill_gold_01.png', text: 604400283, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.1, isPercentage: true },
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
          effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.05, isPercentage: true },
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
          effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
      },
    ],
  }),
  makeCatalogSkill({
    id: '333070174',
    name: '喷薄焰火',
    type: 'Mastery',
    description: '普攻/绝招后，额外提升自身3%的攻击力，持续1回合',
    ability: { tid: 333070174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333070174, type_des: 9, show_name: 6503521, skill_icon: 'mastery_skill_gold_02.png', text: 604400284, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.03, isPercentage: true },
      duration: { durationType: 'timed', rounds: 1 },
      chance: 1,
    }],
    triggers: [
      {
        triggerType: 'on-attack',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.03, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
      },
      {
        triggerType: 'on-skill-use',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'attack-percent', magnitude: 0.03, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
      },
    ],
  }),
  // CRITICAL REGRESSION GUARD: exact action-scoped crit mastery verified by hero-skill-selection.test.mjs
  makeCatalogSkill({
    id: '333070175',
    name: '毁灭业火',
    type: 'Mastery',
    description: '释放终结技时，额外附加10%暴击率和15%暴击伤害',
    ability: { tid: 333070175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 333070175, type_des: 9, show_name: 6503522, skill_icon: 'mastery_skill_gold_03.png', text: 604400285, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true, actionType: 'ultimate' },
        duration: { durationType: 'trigger-count', triggers: 1, trigger: 'ultimate' },
        chance: 1,
        unique: true,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.15, isPercentage: true, actionType: 'ultimate' },
        duration: { durationType: 'trigger-count', triggers: 1, trigger: 'ultimate' },
        chance: 1,
        unique: true,
      },
    ],
    triggers: [
      {
        triggerType: 'before-ultimate-use',
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true, actionType: 'ultimate' },
          duration: { durationType: 'trigger-count', triggers: 1, trigger: 'ultimate' },
          chance: 1,
          unique: true,
        },
      },
      {
        triggerType: 'before-ultimate-use',
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.15, isPercentage: true, actionType: 'ultimate' },
          duration: { durationType: 'trigger-count', triggers: 1, trigger: 'ultimate' },
          chance: 1,
          unique: true,
        },
      },
    ],
    notes: 'Apply the same-ID critical modifiers to the current ordinary ultimate only.',
  }),
  withFlag(makeCatalogSkill({
    id: '6910001034',
    name: 'Skill 6910001034',
    type: 'Passive',
    status: 'Executable',
    category: 'metadata fallback',
    description: '',
    ability: { tid: 6910001034, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: null,
    effectType: 'damage',
    targetType: 'single',
    effects: [{
      target: { targetType: 'single' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 2, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
    notes: 'Diff passive without FightTable.AbilityDes text (metadata fallback).',
  }), { requiresInvestigation: true }),
];

export const RULES = [
  {
    skillId: '2303070113',
    kind: 'h3030701-flammable',
    requires: ['解锁天赋【易燃】：焰舞在场时，敌方单位受到异常状态时，25%概率额外被焰舞额外添加一层'],
    evidence: '解锁天赋【易燃】：焰舞在场时，敌方单位受到异常状态时，25%概率额外被焰舞额外添加一层【燃烧】，该燃烧最多叠加6层，持续2回合',
    config: { chance: 0.25, maxStacks: 6 },
  },
  {
    skillId: '3303070111',
    kind: 'h3030701-rapid-heating',
    requires: ['自己每对敌方施加一层', '最多叠加15层'],
    evidence: '自己每对敌方施加一层【燃烧】，会给自身施加1层【灼炎之心】，最多叠加15层',
    config: { maxStacks: 15 },
  },
  {
    skillId: '3303070131',
    kind: 'h3030701-fire-tamer',
    requires: ['【以逸待劳】如果本回合焰舞没有释放终结技，则回合结束时回复300点能量；如果释放了终结技，则下回合开始获得3层'],
    evidence: '【以逸待劳】如果本回合焰舞没有释放终结技，则回合结束时回复300点能量；如果释放了终结技，则下回合开始获得3层【灼炎之心】',
    config: { energy: 300, heartLayers: 3 },
  },
  {
    skillId: '3303070151',
    kind: 'h3030701-prairie-fire',
    requires: ['累积获得15层时释放1次【爆炎冲击】造成攻击力1000%的法术伤害和1500点能量削减由敌方全体均摊'],
    evidence: '【灼炎之心】累积获得15层时释放1次【爆炎冲击】造成攻击力1000%的法术伤害和1500点能量削减由敌方全体均摊（每单位上限250%伤害/375能量），立即引爆焰舞施加的1层【燃烧】',
    config: { threshold: 15 },
  },
  {
    skillId: '4303070161',
    kind: 'h3030701-awake1',
    requires: ['【易燃】受到异常状态时添加', '概率提升至35%，最多可叠加层数提升至10层'],
    evidence: '【易燃】受到异常状态时添加【燃烧】概率提升至35%，最多可叠加层数提升至10层；每层额外降低敌方2%攻击力',
    config: { chance: 0.35, maxStacks: 10, atkDownPerStack: -0.02 },
  },
  {
    skillId: '4303070162',
    kind: 'h3030701-awake2',
    requires: ['时，额外提升45%的伤害减免、45%异常状态抗性'],
    evidence: '拥有【灼炎之心】时，额外提升45%的伤害减免、45%异常状态抗性',
    config: { dr: 0.45, statusResist: 0.45 },
  },
  {
    skillId: '4303070163',
    kind: 'h3030701-awake3',
    requires: ['【爆炎冲击】将引爆焰舞施加的全部', '伤害系数提升至1200%，削减能量提升至2000点'],
    evidence: '【爆炎冲击】将引爆焰舞施加的全部【燃烧】状态造成额外伤害，伤害系数提升至1200%，削减能量提升至2000点（每单位上限300%伤害/500能量）',
    config: { totalDmgMult: 12.0, totalEnergy: 2000 },
  },
];

export const HANDLERS = {
  'h3030701-flammable': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload, state) => {
      if (!owner.alive) return false;
      if (payload?.isFlammableBurn) return false;
      const target = payload?.target;
      if (!target?.alive || target.team === owner.team) return false;
      const statusType = payload?.statusType;
      if (!statusType || BUFF_STATUS_TYPES.has(statusType)) return false;

      const hasA1 = hasSkill(owner, '4303070161');
      const chance = hasA1 ? 0.35 : 0.25;
      const maxStacks = hasA1 ? 10 : 6;
      if ((state?.random ? state.random() : 0.5) >= chance) return false;

      const round = Number(state?.round ?? 1);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const events = state?.events;
      target.debuffs ??= [];
      const beforeStacks = target.debuffs.find(d => d.id === FLAMMABLE_BURN_ID && d.source === owner.id)?.stacks ?? 0;
      const entry = upsertModifier(target.debuffs, {
        id: FLAMMABLE_BURN_ID,
        type: 'burn',
        statusType: 'burn',
        dispellable: true,
        roundStartDamage: { attackRatio: 0.20 },
        baseBurnRatio: 0.20,
        ...(hasA1 ? { statType: 'attack-percent', magnitude: -0.02 } : {}),
        durationType: 'timed',
        duration: 2,
        remainingRounds: 2,
        source: owner.id,
        sourceSkill: '2303070113',
      }, { maxStacks, stacksToAdd: 1, round });

      const added = Math.max(0, (entry?.stacks ?? 0) - beforeStacks);
      syncYanwuBurnBonus(owner, state);

      const tid = provenBuffTid('burn');
      if (tid && added > 0 && Array.isArray(events)) {
        events.push({
          kind: 'buff-change',
          id: actionId,
          buffs: [{
            aimId: target.id,
            tid,
            overlay: added,
            sign: BUFF_SIGN.ADD,
            casterId: owner.id,
            changeReason: BUFF_CHANGE_REASON.NONE,
            abilityId: 2303070113,
          }],
        });
      }

      if (added > 0) {
        if (hasSkill(owner, '3303070111')) {
          grantBlazingHeart(owner, added, state, actionId);
        }
        runHooks(state, PROPRIETARY_HOOKS.STATUS_APPLIED, {
          actor: owner,
          target,
          statusType: 'burn',
          actionId,
          sourceSkill: 2303070113,
          isFlammableBurn: true,
        }, events);
      }
      return null;
    }, {});

    return { flammableChance: 0.25, maxStacks: 6 };
  },

  'h3030701-rapid-heating': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload, state) => {
      if (!owner.alive) return false;
      if (payload?.isFlammableBurn) return false; // already credited in flammable handler
      if (payload?.actor?.id !== owner.id) return false;
      if (payload?.target?.team === owner.team) return false;
      if (payload?.statusType !== 'burn') return false;
      const added = Math.max(1, Math.floor(Number(payload?.result?.stacksDelta ?? 1) || 1));
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      grantBlazingHeart(owner, added, state, actionId);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      syncYanwuBurnBonus(owner, state);
      syncAwake2HeartDefense(owner, state);
      return null;
    }, {});

    return { blazingHeartMax: 15 };
  },

  'h3030701-fire-tamer': ({ unit }) => {
    const prop = proprietaryOf(unit);
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      prop.h3030701UltRound = Number(state?.round ?? 1);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      if (!owner.alive) return false;
      const round = Number(state?.round ?? 1);
      if (prop.h3030701UltRound === round) {
        prop.h3030701PendingHearts = 3;
      } else {
        grantEnergy(owner, 300);
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (!owner.alive || !(prop.h3030701PendingHearts > 0)) return false;
      const amount = prop.h3030701PendingHearts;
      prop.h3030701PendingHearts = 0;
      grantBlazingHeart(owner, amount, state, 0);
      return null;
    }, {});

    return { idleEnergy: 300, ultNextRoundHearts: 3 };
  },

  'h3030701-prairie-fire': () => ({ blazingImpactThreshold: 15 }),
  'h3030701-awake1': () => ({ flammableChance: 0.35, maxStacks: 10, atkDownPerStack: -0.02 }),
  'h3030701-awake2': ({ unit, state }) => {
    syncAwake2HeartDefense(unit, state);
    return { heartDr: 0.45, heartStatusResist: 0.45 };
  },
  'h3030701-awake3': () => ({ blazingImpactDmgMult: 12.0, blazingImpactEnergy: 2000, detonateAll: true }),
};
