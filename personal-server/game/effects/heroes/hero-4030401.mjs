/**
 * Hero 4030401 — 圣棺裁决 (Sacred Coffin / 夏弥尔, Quality 50 SSR)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (15 【赎罪之棺】, 58 【赎罪】).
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
  livingTeam,
  makeCatalogSkill,
  pickRandom,
  proprietaryOf,
  readCounter,
  reduceEnergy,
  registerHook,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 4030401;
export const HERO_NAME = '圣棺裁决';

const COFFIN_ID = 'h4030401-atonement-coffin';
const REWARD_PUNISH_DR_ID = 'h4030401-reward-punish-dr';
const AW1_ENERGY_RESIST_ID = 'h4030401-aw1-energy-loss-resist';
const AW2_TEAM_DR_ID = 'h4030401-aw2-team-dr';
const RARE_CRIT_DEBUFF_ID = 'h4030401-rare-crit-debuff';
const RARE_COFFIN_VULN_ID = 'h4030401-rare-coffin-vuln';

function isInCoffin(unit) {
  return Boolean(unit?.debuffs?.some(d => d.type === 'atonement-coffin' || d.statusType === 'atonement-coffin'));
}

function coffinStatModifiers(caster) {
  return {
    'damage-reduction': -0.20,
    // 343040175 虔心受洗: 【赎罪之棺】额外增加被暴击概率20%
    ...(hasSkill(caster, '343040175') ? { 'crit-resist': -0.20 } : {}),
  };
}

function enrichCoffinOnTarget(caster, target) {
  if (!target?.debuffs?.length) return;
  const mods = coffinStatModifiers(caster);
  for (const d of target.debuffs) {
    if ((d.type === 'atonement-coffin' || d.statusType === 'atonement-coffin') && d.source === caster.id) {
      d.preventAction = true;
      d.blockEnergyGain = true;
      d.statModifiers = { ...(d.statModifiers ?? {}), ...mods };
    }
  }
}

function applyCoffin(caster, target, state, actionId, abilityId = 2403040113) {
  if (!target?.alive) return null;
  const round = Number.isFinite(Number(state?.round)) ? Number(state.round) : null;
  return applyControlOrDebuff(caster, target, {
    id: COFFIN_ID,
    type: 'atonement-coffin',
    statusType: 'atonement-coffin',
    duration: 1,
    preventAction: true,
    blockEnergyGain: true,
    statModifiers: coffinStatModifiers(caster),
    round,
    events: state?.events,
    actionId,
    abilityId,
  });
}

function ensureCoffinCoreHooks(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h4030401CoreRegistered) return;
  prop.h4030401CoreRegistered = true;

  // Enrich catalog-applied atonement-coffin (e.g. with 343040175 crit-resist -20%)
  registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload) => {
    if (payload?.actor?.id !== unit.id || payload?.statusType !== 'atonement-coffin') return false;
    enrichCoffinOnTarget(unit, payload?.target);
    return null;
  }, {});

  // Ordered post-ultimate handling: 3403040111 (+10% chance) -> 4403040161 (miss fallback) -> 6403040106 (rare debuffs)
  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
    if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
    const round = Number.isFinite(Number(state?.round)) ? Number(state.round) : null;
    const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
    const targetIds = new Set(state?.actionContext?.targetIds ?? []);
    const enemies = livingEnemies(state, unit.team);
    const rand = state?.random ?? Math.random;

    // 1) 3403040111 罪罚审判: +10% coffin hit chance on 2403040113 (0.55 -> 0.65 via conditional 0.10 / 0.45)
    if (hasSkill(unit, '3403040111') && Number(payload?.skill?.id) === 2403040113) {
      const bonusRoll = 0.10 / 0.45;
      for (const enemy of enemies) {
        if (!targetIds.has(enemy.id) || isInCoffin(enemy)) continue;
        if (rand() < bonusRoll) {
          applyCoffin(unit, enemy, state, actionId, 2403040113);
        }
      }
    }

    // Ensure Mastery 5 enrichment on any coffined enemies
    if (hasSkill(unit, '343040175')) {
      for (const enemy of enemies) {
        if (isInCoffin(enemy)) enrichCoffinOnTarget(unit, enemy);
      }
    }

    // 2) 4403040161 非凡觉醒1: 释放终结技后，如果被击中的目标没有进入【赎罪之棺】，则削减敌方100点能量，并使其减能抗性下降35%，持续2回合
    if (hasSkill(unit, '4403040161')) {
      for (const enemy of enemies) {
        if (!targetIds.has(enemy.id) || isInCoffin(enemy)) continue;
        reduceEnergy(enemy, 100);
        enemy.debuffs ??= [];
        upsertModifier(enemy.debuffs, {
          id: AW1_ENERGY_RESIST_ID,
          statType: 'energy-loss-resist',
          magnitude: -0.35,
          durationType: 'timed',
          duration: 2,
          remainingRounds: 2,
          source: unit.id,
          sourceSkill: '4403040161',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }
    }

    // 3) 6403040106 夏弥尔_稀有技能: 释放终结技后，使敌方全体的暴击率和暴击伤害降低20%，
    //    并额外使处于【赎罪之棺】的敌方单位受到的暴击率和暴击伤害提升20%，持续1回合
    if (hasSkill(unit, '6403040106')) {
      for (const enemy of enemies) {
        enemy.debuffs ??= [];
        upsertModifier(enemy.debuffs, {
          id: RARE_CRIT_DEBUFF_ID,
          statModifiers: { 'crit-rate': -0.20, 'crit-damage': -0.20 },
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '6403040106',
        }, { maxStacks: 1, stacksToAdd: 1, round });

        if (isInCoffin(enemy)) {
          upsertModifier(enemy.debuffs, {
            id: RARE_COFFIN_VULN_ID,
            statModifiers: { 'crit-resist': -0.20, 'crit-damage-reduction': -0.20 },
            durationType: 'timed',
            duration: 1,
            remainingRounds: 1,
            source: unit.id,
            sourceSkill: '6403040106',
          }, { maxStacks: 1, stacksToAdd: 1, round });
        }
      }
    }
    return null;
  }, {});
}

function ensureDeathReadHook(unit) {
  const prop = proprietaryOf(unit);
  if (prop.h4030401DeathReadRegistered) return;
  prop.h4030401DeathReadRegistered = true;

  // 3403040151 死亡宣读: 战斗开始时有60%概率将1个敌方单位装进【赎罪之棺】 (+10% via 3403040111, 100% via 4403040163)
  registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
    if (Number(payload?.round) !== 1 || !unit.alive) return false;
    const enemies = livingEnemies(state, unit.team);
    if (!enemies.length) return false;
    const chance = hasSkill(unit, '4403040163') ? 1.0
      : hasSkill(unit, '3403040111') ? 0.70
      : 0.60;
    const rand = state?.random ?? Math.random;
    if (chance < 1.0 && rand() >= chance) return null;
    const target = pickRandom(enemies, 1, state)[0];
    if (target) applyCoffin(unit, target, state, 0, 3403040151);
    return null;
  }, { oncePerBattle: true });
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2403040113',
    name: '圣棺之审判',
    type: 'Ultimate',
    description: '对敌方攻击最高的2个目标，造成166%的魔法伤害，并有55%概率将目标装进{0}',
    ability: { tid: 2403040113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2403040113, type_des: 3, show_name: 602500711, skill_icon: 'Icon_Skill_xiamier_n1.png', text: 601501076, detail_text: 0, feature: [15] },
    effectType: 'damage',
    targetType: 'highest-attack-enemies',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit',
        target: { targetType: 'highest-attack-enemies', count: 2 },
        effect: { type: 'damage', damageType: 'magical', multiplier: 1.66 },
      },
      {
        targetGroup: 'hit',
        target: { targetType: 'highest-attack-enemies', count: 2 },
        effect: {
          type: 'status',
          statusType: 'atonement-coffin',
          unique: true,
          statModifiers: { 'damage-reduction': -0.2 },
        },
        duration: { durationType: 'timed', rounds: 1 },
        chance: 0.55,
      },
    ],
  }),
  makeCatalogSkill({
    id: '3403040111',
    name: '罪罚审判',
    type: 'Passive',
    description: '{0}的命中概率增加10%',
    ability: { tid: 3403040111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403040111, type_des: 2, show_name: 602500949, skill_icon: 'Icon_Skill_xiamier_b1.png', text: 601502215, detail_text: 0, feature: [15] },
    effectType: 'status',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3403040131',
    name: '赏善罚恶',
    type: 'Passive',
    description: '进入战斗后，自身受到最终伤害降低15%，我方全体攻击处于{0}状态的单位时，额外附加施法者攻击力35%的魔法伤害',
    ability: { tid: 3403040131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403040131, type_des: 2, show_name: 602500951, skill_icon: 'Icon_Skill_xiamier_b3.png', text: 601502217, detail_text: 0, feature: [15] },
    effectType: 'damage',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3403040151',
    name: '死亡宣读',
    type: 'Passive',
    description: '战斗开始时有60%概率将1个敌方单位装进{0}',
    ability: { tid: 3403040151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3403040151, type_des: 2, show_name: 602500953, skill_icon: 'Icon_Skill_xiamier_b5.png', text: 601502219, detail_text: 0, feature: [15] },
    effectType: 'status',
    targetType: 'random',
  }),
  makeCatalogSkill({
    id: '4403040161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '释放终结技后，如果被击中的目标没有进入{0}，则削减敌方100点能量，并使其减能抗性下降35%，持续2回合',
    ability: { tid: 4403040161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403040161, type_des: 4, show_name: 602501138, skill_icon: 'Icon_Skill_juexing.png', text: 601503129, detail_text: 0, feature: [15] },
    effectType: 'energy',
    targetType: 'highest-attack-enemies',
  }),
  makeCatalogSkill({
    id: '4403040162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '我方全体获得5%的最终伤害减免；进入战斗时给自己附加{0}',
    ability: { tid: 4403040162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403040162, type_des: 4, show_name: 602501139, skill_icon: 'Icon_Skill_juexing.png', text: 601503130, detail_text: 0, feature: [58] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4403040163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【死亡宣读】将敌方单位装进{0}的概率提升至100%',
    ability: { tid: 4403040163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4403040163, type_des: 4, show_name: 602501140, skill_icon: 'Icon_Skill_juexing.png', text: 601503131, detail_text: 0, feature: [15] },
    effectType: 'status',
    targetType: 'random',
  }),
  makeCatalogSkill({
    id: '343040171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 343040171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343040171, type_des: 9, show_name: 6503316, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400216, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '343040172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 343040172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343040172, type_des: 9, show_name: 6503317, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400217, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '343040173',
    name: '超群技艺',
    type: 'Mastery',
    description: '进入战斗后，异常状态命中和异常状态抗性提升10%',
    ability: { tid: 343040173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343040173, type_des: 9, show_name: 6503318, skill_icon: 'mastery_skill_gold_01.png', text: 604400218, detail_text: 0, feature: [] },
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
    id: '343040174',
    name: '气定神闲',
    type: 'Mastery',
    description: '普攻/绝招后，30%概率额外恢复自身100能量',
    ability: { tid: 343040174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343040174, type_des: 9, show_name: 6503319, skill_icon: 'mastery_skill_gold_02.png', text: 604400219, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'energy', energyType: 'gain', magnitude: 100 }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }],
    triggers: [
      { triggerType: 'on-attack', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'energy', energyType: 'gain', magnitude: 100 }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }, priority: 0, chance: 0.3 },
      { triggerType: 'on-skill-use', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 0, oncePerBattle: false, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'energy', energyType: 'gain', magnitude: 100 }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }, priority: 0, chance: 0.3 },
    ],
  }),
  makeCatalogSkill({
    id: '343040175',
    name: '虔心受洗',
    type: 'Mastery',
    description: '【赎罪之棺】额外增加被暴击概率20%',
    ability: { tid: 343040175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 343040175, type_des: 9, show_name: 6503320, skill_icon: 'mastery_skill_gold_03.png', text: 604400220, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '6403040106',
    name: '夏弥尔_稀有技能',
    type: 'Passive',
    description: '自身生命值首次降至50%以下时，立即释放一次终结技；\\n释放终结技后，使敌方全体的暴击率和暴击伤害降低20%，并额外使处于【赎罪之棺】的敌方单位受到的暴击率和暴击伤害提升20%，持续1回合；且队友对处于【赎罪之棺】的敌方单位造成伤害时，为该队友和圣棺裁决恢复5%最大生命值和50点能量（每人每回合最多触发3次）',
    ability: { tid: 6403040106, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 6403040106, type_des: 3, show_name: 602501300, skill_icon: 'Icon_Skill_xiamier_n1.png', text: 601600033, detail_text: 0, feature: [] },
    effectType: 'status',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '6910001046',
    name: '',
    type: 'Passive',
    description: '',
    ability: { tid: 6910001046, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: null,
    status: 'MetadataOnly',
    category: 'metadata fallback',
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
];

export const RULES = [
  {
    skillId: '3403040111',
    kind: 'h4030401-coffin-core',
    requires: ['的命中概率增加10%'],
    evidence: '【赎罪之棺】的命中概率增加10%',
    config: {},
  },
  {
    skillId: '3403040131',
    kind: 'h4030401-reward-punish',
    requires: ['进入战斗后，自身受到最终伤害降低15%', '额外附加施法者攻击力35%的魔法伤害'],
    evidence: '进入战斗后，自身受到最终伤害降低15%，我方全体攻击处于【赎罪之棺】状态的单位时，额外附加施法者攻击力35%的魔法伤害',
    config: {},
  },
  {
    skillId: '3403040151',
    kind: 'h4030401-death-read',
    requires: ['战斗开始时有60%概率将1个敌方单位装进'],
    evidence: '战斗开始时有60%概率将1个敌方单位装进【赎罪之棺】',
    config: {},
  },
  {
    skillId: '4403040161',
    kind: 'h4030401-coffin-core',
    requires: ['释放终结技后，如果被击中的目标没有进入', '则削减敌方100点能量，并使其减能抗性下降35%，持续2回合'],
    evidence: '释放终结技后，如果被击中的目标没有进入【赎罪之棺】，则削减敌方100点能量，并使其减能抗性下降35%，持续2回合',
    config: {},
  },
  {
    skillId: '4403040162',
    kind: 'h4030401-awakening-2',
    requires: ['我方全体获得5%的最终伤害减免；进入战斗时给自己附加'],
    evidence: '我方全体获得5%的最终伤害减免；进入战斗时给自己附加【赎罪】（每回合结束时，回复自身10%最大生命值，持续3回合）',
    config: {},
  },
  {
    skillId: '4403040163',
    kind: 'h4030401-death-read',
    requires: ['【死亡宣读】将敌方单位装进', '的概率提升至100%'],
    evidence: '【死亡宣读】将敌方单位装进【赎罪之棺】的概率提升至100%',
    config: {},
  },
  {
    skillId: '343040175',
    kind: 'h4030401-coffin-core',
    requires: ['【赎罪之棺】额外增加被暴击概率20%'],
    evidence: '【赎罪之棺】额外增加被暴击概率20%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '6403040106',
    kind: 'h4030401-rare-shamael',
    requires: [
      '自身生命值首次降至50%以下时，立即释放一次终结技',
      '使敌方全体的暴击率和暴击伤害降低20%',
      '为该队友和圣棺裁决恢复5%最大生命值和50点能量（每人每回合最多触发3次）',
    ],
    evidence: '自身生命值首次降至50%以下时，立即释放一次终结技；释放终结技后，使敌方全体的暴击率和暴击伤害降低20%，并额外使处于【赎罪之棺】的敌方单位受到的暴击率和暴击伤害提升20%，持续1回合；且队友对处于【赎罪之棺】的敌方单位造成伤害时，为该队友和圣棺裁决恢复5%最大生命值和50点能量（每人每回合最多触发3次）',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h4030401-coffin-core': ({ unit }) => {
    ensureCoffinCoreHooks(unit);
    return { coffinCore: true };
  },

  'h4030401-reward-punish': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: REWARD_PUNISH_DR_ID,
      statType: 'damage-reduction',
      magnitude: 0.15,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3403040131',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (!unit.alive) return false;
      const actor = payload?.actor;
      const target = payload?.target;
      if (!actor || actor.team !== unit.team) return false;
      if (!target?.alive || target.team === unit.team) return false;
      if (payload?.harm?.dodged || payload?.harm?.isStatusTick) return false;
      if (!isInCoffin(target)) return false;

      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      dealBonusDamage(unit, target, effectiveAttack(unit) * 0.35, state, {
        actionId,
        isTrueDamage: false,
        canCrit: true,
        isStatusTick: true,
      });
      return null;
    }, {});
    return { rewardPunish: true };
  },

  'h4030401-death-read': ({ unit }) => {
    ensureDeathReadHook(unit);
    return { deathRead: true };
  },

  'h4030401-awakening-2': ({ unit, state }) => {
    for (const ally of livingTeam(state, unit.team)) {
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: AW2_TEAM_DR_ID,
        statType: 'damage-reduction',
        magnitude: 0.05,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '4403040162',
      }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    }
    const prop = proprietaryOf(unit);
    prop.h4030401AtonementRounds = 3;
    // Feature 58 【赎罪】: 每回合结束时，回复自身10%最大生命值，持续3回合
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      if (!unit.alive || !(prop.h4030401AtonementRounds > 0)) return false;
      prop.h4030401AtonementRounds -= 1;
      healUnit(unit, unit, effectiveMaxHp(unit) * 0.10, hookState, { actionId: 0 });
      return null;
    }, {});
    return { awakening2: true };
  },

  'h4030401-rare-shamael': ({ unit }) => {
    ensureCoffinCoreHooks(unit);
    const prop = proprietaryOf(unit);

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (!unit.alive) return false;
      const target = payload?.target;
      const actor = payload?.actor;
      const harm = payload?.harm;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;

      // Clause 1: 自身生命值首次降至50%以下时，立即释放一次终结技
      if (target?.id === unit.id && !prop.h4030401RareLowHpTriggered && unit.hp < effectiveMaxHp(unit) * 0.50) {
        prop.h4030401RareLowHpTriggered = true;
        return { kind: 'extra-action', actorId: unit.id, action: 'ultimate', reason: 'h4030401-rare-low-hp-ult' };
      }

      // Clause 3: 队友对处于【赎罪之棺】的敌方单位造成伤害时，为该队友和圣棺裁决恢复5%最大生命值和50点能量（每人每回合最多触发3次）
      if (actor?.alive && actor.team === unit.team && actor.id !== unit.id
        && target && target.team !== unit.team && !harm?.dodged && !harm?.isStatusTick && isInCoffin(target)) {
        const round = Number(state?.round ?? 1);
        const key = counterKey('h4030401-rare-coffin-aid', round, actor.id);
        if (readCounter(unit, key) < 3) {
          bumpCounter(unit, key, 1);
          healUnit(unit, actor, effectiveMaxHp(actor) * 0.05, state, { actionId });
          grantEnergy(actor, 50, { respectBonus: true });
          healUnit(unit, unit, effectiveMaxHp(unit) * 0.05, state, { actionId });
          grantEnergy(unit, 50, { respectBonus: true });
          return null;
        }
      }
      return false;
    }, {});
    return { rareShamael: true };
  },
};
