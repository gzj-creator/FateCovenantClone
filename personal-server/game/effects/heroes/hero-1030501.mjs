/**
 * Hero 1030501 — 灾祸双子 (Calamity Twins / 海瑟, Quality 50 SSR Defense / Camp 1 极夜)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (29 【眩晕】).
 */

import {
  PROPRIETARY_HOOKS,
  applyControlOrDebuff,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  effectiveMaxHp,
  enemyColumnOf,
  grantShield,
  hasSkill,
  isBackLoc,
  isFrontLoc,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  pickLowestHp,
  pickRandom,
  proprietaryOf,
  readCounter,
  reduceEnergy,
  registerHook,
  removeModifierById,
  statTotal,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 1030501;
export const HERO_NAME = '灾祸双子';

const FINALE_STUN_ID = 'h1030501-finale-stun';
const M5_SHIELD_DR_ID = 'h1030501-m5-shield-dr';
const RARE_ENERGY_RESIST_ID = 'h1030501-rare-energy-loss-resist';
const RARE_ENERGY_SLOW_ID = 'h1030501-rare-energy-slow';
const RARE_FRONT_AURA_ID = 'h1030501-rare-front-aura';
const RARE_BACK_AURA_ID = 'h1030501-rare-back-aura';

function ensureOpeningFrontShield(unit) {
  const p = proprietaryOf(unit);
  if (p.h1030501OpeningShieldRegistered) return;
  p.h1030501OpeningShieldRegistered = true;

  registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
    if (Number(payload?.round) !== 1 || !unit.alive) return false;
    const ratio = hasSkill(unit, '4103050162') ? 0.20 : 0.10;
    const shieldAmt = effectiveMaxHp(unit) * ratio;
    for (const ally of livingTeam(state, unit.team)) {
      if (!isFrontLoc(ally.loc)) continue;
      grantShield(ally, shieldAmt, state, { actionId: 0, rounds: 2 });
    }
    return null;
  }, { oncePerBattle: true });
}

function ensureCurseWhisper(unit) {
  const p = proprietaryOf(unit);
  if (p.h1030501WhisperRegistered) return;
  p.h1030501WhisperRegistered = true;
  p.h1030501ShieldMap = new Map();

  const checkShieldLoss = (state) => {
    const map = p.h1030501ShieldMap;
    const watchedAllies = hasSkill(unit, '4103050163')
      ? (state?.allUnits ?? []).filter(u => u.team === unit.team)
      : [unit];

    for (const ally of watchedAllies) {
      const hasNow = ally.alive && (ally.shield || 0) > 0;
      const hadBefore = map.get(ally.id) === true;
      if (hadBefore && !hasNow && unit.alive) {
        const enemy = pickRandom(livingEnemies(state, unit.team), 1, state)[0];
        if (enemy) reduceEnergy(enemy, 100);
      }
      map.set(ally.id, hasNow);
    }
  };

  for (const hookName of [
    PROPRIETARY_HOOKS.ROUND_START,
    PROPRIETARY_HOOKS.ACTION_START,
    PROPRIETARY_HOOKS.DAMAGE_TAKEN,
    PROPRIETARY_HOOKS.ACTION_END,
    PROPRIETARY_HOOKS.ROUND_END,
  ]) {
    registerHook(unit, hookName, (owner, payload, state) => {
      checkShieldLoss(state);
      return null;
    }, {});
  }
}

function syncShieldDr(unit, state) {
  unit.buffs ??= [];
  if (unit.alive && (unit.shield || 0) > 0) {
    upsertModifier(unit.buffs, {
      id: M5_SHIELD_DR_ID,
      statType: 'damage-reduction',
      magnitude: 0.08,
      dispellable: false,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '313050175',
    }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
  } else {
    removeModifierById(unit.buffs, M5_SHIELD_DR_ID, unit.id);
  }
}

function syncRareShieldAura(unit, state) {
  const allies = (state?.allUnits ?? []).filter(u => u.team === unit.team);
  for (const ally of allies) {
    ally.buffs ??= [];
    const active = unit.alive && ally.alive && (ally.shield || 0) > 0;
    if (active && isFrontLoc(ally.loc)) {
      upsertModifier(ally.buffs, {
        id: RARE_FRONT_AURA_ID,
        statType: 'status-resist',
        magnitude: 0.15,
        dispellable: false,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '6103030103',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
      removeModifierById(ally.buffs, RARE_BACK_AURA_ID, unit.id);
    } else if (active && isBackLoc(ally.loc)) {
      upsertModifier(ally.buffs, {
        id: RARE_BACK_AURA_ID,
        statModifiers: { 'energy-bonus': 0.15, 'status-resist': 0.15 },
        dispellable: false,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '6103030103',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
      removeModifierById(ally.buffs, RARE_FRONT_AURA_ID, unit.id);
    } else {
      removeModifierById(ally.buffs, RARE_FRONT_AURA_ID, unit.id);
      removeModifierById(ally.buffs, RARE_BACK_AURA_ID, unit.id);
    }
  }
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2103050113',
    name: '诅咒崩解',
    type: 'Ultimate',
    description: '对前方列目标造成166%的物理伤害，并为前排所有队友施加灾祸双子最大生命值5%的护盾，持续2回合',
    ability: { tid: 2103050113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2103050113, type_des: 3, show_name: 602500637, skill_icon: 'Icon_Skill_HaiSe_n1.png', text: 601501004, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit',
      target: { targetType: 'enemy-column' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 1.66, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3103050131',
    name: '咒魔低语',
    type: 'Passive',
    description: '自身护盾消失或被驱散时，使敌方随机1个单位能量下降100点',
    ability: { tid: 3103050131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103050131, type_des: 2, show_name: 602500751, skill_icon: 'Icon_Skill_HaiSe_b3.png', text: 601502022, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'random-enemies',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '3103050151',
    name: '咒之终焉',
    type: 'Passive',
    description: '终结技额外附加自身生命值10%的真实伤害，并有40%的概率对命中的1个目标造成{0}状态',
    ability: { tid: 3103050151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103050151, type_des: 2, show_name: 602500753, skill_icon: 'Icon_Skill_HaiSe_b5.png', text: 601502024, detail_text: 0, feature: [29] },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103050161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '进入战斗时为我方前排附加10%最大生命值的护盾，持续2回合',
    ability: { tid: 4103050161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103050161, type_des: 4, show_name: 602501018, skill_icon: 'Icon_Skill_juexing.png', text: 601503045, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'front-row-allies',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103050162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '进入战斗时为我方前排附加20%最大生命值的护盾，持续2回合',
    ability: { tid: 4103050162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103050162, type_des: 4, show_name: 602501019, skill_icon: 'Icon_Skill_juexing.png', text: 601503046, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'front-row-allies',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103050163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【咒魔低语】得到强化，自身在场且任意队友护盾消失或被驱散时，使敌方随机1个单位能量下降100点',
    ability: { tid: 4103050163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103050163, type_des: 4, show_name: 602501020, skill_icon: 'Icon_Skill_juexing.png', text: 601503047, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'random-enemies',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '313050171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 313050171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313050171, type_des: 9, show_name: 6503126, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400026, detail_text: 0, feature: [] },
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
    id: '313050172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 313050172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313050172, type_des: 9, show_name: 6503127, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400027, detail_text: 0, feature: [] },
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
    id: '313050173',
    name: '泰然自若',
    type: 'Mastery',
    description: '进入战斗后，抗暴率提升5%和暴击伤害减免提升10%',
    ability: { tid: 313050173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313050173, type_des: 9, show_name: 6503128, skill_icon: 'mastery_skill_purple_01.png', text: 604400028, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-resist', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-damage-reduction', magnitude: 0.1, isPercentage: true },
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
          effect: { type: 'stat-modifier', statType: 'crit-resist', magnitude: 0.05, isPercentage: true },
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
          effect: { type: 'stat-modifier', statType: 'crit-damage-reduction', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
        priority: 0,
      },
    ],
  }),
  makeCatalogSkill({
    id: '313050174',
    name: '影佑誓言',
    type: 'Mastery',
    description: '普攻/绝招后，30%概率给自己附加5%生命上限的护盾',
    ability: { tid: 313050174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313050174, type_des: 9, show_name: 6503129, skill_icon: 'mastery_skill_purple_02.png', text: 604400029, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'self',
    energyCost: 0,
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'shield', shieldType: 'percent-max-hp', multiplier: 0.05 },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 0.3,
    }],
  }),
  makeCatalogSkill({
    id: '313050175',
    name: '重重诡影',
    type: 'Mastery',
    description: '自身有护盾时，获得8%最终伤害减免',
    ability: { tid: 313050175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313050175, type_des: 9, show_name: 6503130, skill_icon: 'mastery_skill_purple_03.png', text: 604400030, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true },
      duration: { durationType: 'conditional', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '6103030103',
    name: '海瑟_稀有技能',
    type: 'Passive',
    description: '受到终结技伤害时，为我方生命百分比最低的3个冒险者提供自身最大生命值10%的护盾，持续2回合（每回合最多触发3次，进入第3回合后提供的护盾值翻倍），并提升我方同排冒险者5%能量降低抗性，降低敌方同排冒险者5%能量恢复速度，最多可叠加至15%，持续1回合；\\n我方前排冒险者拥有护盾时，获得15%控制抗性，我方后排冒险者拥有护盾时，获得15%能量恢复速度和15%异常状态抗性',
    ability: { tid: 6103030103, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 6103030103, type_des: 3, show_name: 602501301, skill_icon: 'Icon_Skill_HaiSe_n1.png', text: 601600034, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'lowest-hp-allies',
    energyCost: 0,
    effects: [{
      target: { targetType: 'lowest-hp-allies' },
      effect: { type: 'shield', shieldType: 'percent-max-hp', multiplier: 0.1 },
      duration: { durationType: 'timed', rounds: 2 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '6910001007',
    name: 'Skill 6910001007',
    type: 'Passive',
    description: '',
    ability: { tid: 6910001007, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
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
    skillId: '2103050113',
    kind: 'h1030501-ult-front-shield',
    requires: ['并为前排所有队友施加灾祸双子最大生命值5%的护盾，持续2回合'],
    evidence: '对前方列目标造成166%的物理伤害，并为前排所有队友施加灾祸双子最大生命值5%的护盾，持续2回合',
    config: {},
  },
  {
    skillId: '3103050131',
    kind: 'h1030501-curse-whisper',
    requires: ['自身护盾消失或被驱散时，使敌方随机1个单位能量下降100点'],
    evidence: '自身护盾消失或被驱散时，使敌方随机1个单位能量下降100点',
    config: {},
  },
  {
    skillId: '3103050151',
    kind: 'h1030501-curse-finale',
    requires: ['终结技额外附加自身生命值10%的真实伤害，并有40%的概率对命中的1个目标造成{0}状态'],
    evidence: '终结技额外附加自身生命值10%的真实伤害，并有40%的概率对命中的1个目标造成【眩晕】状态',
    config: {},
  },
  {
    skillId: '4103050161',
    kind: 'h1030501-opening-shield',
    requires: ['进入战斗时为我方前排附加10%最大生命值的护盾，持续2回合'],
    evidence: '进入战斗时为我方前排附加10%最大生命值的护盾，持续2回合',
    config: { tier: 1 },
  },
  {
    skillId: '4103050162',
    kind: 'h1030501-opening-shield',
    requires: ['进入战斗时为我方前排附加20%最大生命值的护盾，持续2回合'],
    evidence: '进入战斗时为我方前排附加20%最大生命值的护盾，持续2回合',
    config: { tier: 2 },
  },
  {
    skillId: '4103050163',
    kind: 'h1030501-curse-whisper',
    requires: ['【咒魔低语】得到强化，自身在场且任意队友护盾消失或被驱散时，使敌方随机1个单位能量下降100点'],
    evidence: '【咒魔低语】得到强化，自身在场且任意队友护盾消失或被驱散时，使敌方随机1个单位能量下降100点',
    config: { tier: 3 },
  },
  {
    skillId: '313050174',
    kind: 'h1030501-mastery-4',
    requires: ['普攻/绝招后，30%概率给自己附加5%生命上限的护盾'],
    evidence: '普攻/绝招后，30%概率给自己附加5%生命上限的护盾',
    config: { replaceTriggers: true },
  },
  {
    skillId: '313050175',
    kind: 'h1030501-mastery-5',
    requires: ['自身有护盾时，获得8%最终伤害减免'],
    evidence: '自身有护盾时，获得8%最终伤害减免',
    config: { replaceTriggers: true },
  },
  {
    skillId: '6103030103',
    kind: 'h1030501-rare-heather',
    requires: ['受到终结技伤害时，为我方生命百分比最低的3个冒险者提供自身最大生命值10%的护盾'],
    evidence: '受到终结技伤害时，为我方生命百分比最低的3个冒险者提供自身最大生命值10%的护盾，持续2回合（每回合最多触发3次，进入第3回合后提供的护盾值翻倍），并提升我方同排冒险者5%能量降低抗性，降低敌方同排冒险者5%能量恢复速度，最多可叠加至15%，持续1回合；我方前排冒险者拥有护盾时，获得15%控制抗性，我方后排冒险者拥有护盾时，获得15%能量恢复速度和15%异常状态抗性',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h1030501-ult-front-shield': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate' || !unit.alive) return false;
      const shieldAmt = effectiveMaxHp(unit) * 0.05;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      for (const ally of livingTeam(state, unit.team)) {
        if (!isFrontLoc(ally.loc)) continue;
        grantShield(ally, shieldAmt, state, { actionId, rounds: 2 });
      }
      return null;
    }, {});
    return { frontShieldRatio: 0.05 };
  },

  'h1030501-curse-whisper': ({ unit }) => {
    ensureCurseWhisper(unit);
    return { whisperDrain: 100 };
  },

  'h1030501-curse-finale': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate' || !unit.alive) return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const targets = targetIds.size
        ? livingEnemies(state, unit.team).filter(e => targetIds.has(e.id))
        : enemyColumnOf(state, unit.team, unit.loc);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const trueDmg = Math.max(1, Math.floor(Math.max(1, unit.hp) * 0.10));

      for (const target of targets) {
        if (!target.alive) continue;
        dealBonusDamage(unit, target, trueDmg, state, {
          isTrueDamage: true,
          canCrit: false,
          actionId,
        });
      }

      const livingHit = targets.filter(t => t.alive);
      if (livingHit.length) {
        const chosen = pickRandom(livingHit, 1, state)[0];
        const rand = state?.random ?? Math.random;
        if (chosen && rand() < 0.40) {
          const resist = Math.min(1, statTotal(chosen, 'status-resist') - statTotal(unit, 'status-hit'));
          if (!(resist > 0 && rand() < resist)) {
            applyControlOrDebuff(unit, chosen, {
              id: FINALE_STUN_ID,
              type: 'stun',
              statusType: 'stun',
              duration: 1,
              preventAction: true,
              round: state?.round ?? 1,
              events: state?.events,
              actionId,
              abilityId: 3103050151,
            });
          }
        }
      }
      return null;
    }, {});
    return { ultTrueDmgHpRatio: 0.10, stunChance: 0.40 };
  },

  'h1030501-opening-shield': ({ unit, rule }) => {
    ensureOpeningFrontShield(unit);
    return { awakeningTier: Number(rule.config?.tier ?? 1) };
  },

  'h1030501-mastery-4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack' || !unit.alive) return false;
      const rand = state?.random ?? Math.random;
      if (rand() < 0.30) {
        grantShield(unit, effectiveMaxHp(unit) * 0.05, state, {
          actionId: payload?.actionId ?? state?.currentActionId ?? 0,
        });
      }
      return null;
    }, {});
    return { basicShieldChance: 0.30, ratio: 0.05 };
  },

  'h1030501-mastery-5': ({ unit }) => {
    for (const hookName of [
      PROPRIETARY_HOOKS.ROUND_START,
      PROPRIETARY_HOOKS.ACTION_START,
      PROPRIETARY_HOOKS.BEFORE_ACTION,
      PROPRIETARY_HOOKS.DAMAGE_TAKEN,
      PROPRIETARY_HOOKS.ACTION_END,
      PROPRIETARY_HOOKS.ROUND_END,
    ]) {
      registerHook(unit, hookName, (owner, payload, state) => {
        syncShieldDr(unit, state);
        return null;
      }, {});
    }
    return { shieldDr: 0.08 };
  },

  'h1030501-rare-heather': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== unit.id || !unit.alive) return false;
      if (payload?.actionType !== 'ultimate' || payload?.harm?.isStatusTick) return false;
      const round = Number(state?.round ?? 1);
      const key = counterKey('h1030501-rare-ult-hit', round, unit.id);
      if (readCounter(unit, key) >= 3) return false;
      bumpCounter(unit, key, 1);

      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const shieldRatio = round >= 3 ? 0.20 : 0.10;
      const shieldAmt = effectiveMaxHp(unit) * shieldRatio;
      for (const ally of pickLowestHp(livingTeam(state, unit.team), 3)) {
        grantShield(ally, shieldAmt, state, { actionId, rounds: 2 });
      }

      const selfFront = isFrontLoc(unit.loc);
      for (const ally of livingTeam(state, unit.team)) {
        if (isFrontLoc(ally.loc) !== selfFront) continue;
        ally.buffs ??= [];
        upsertModifier(ally.buffs, {
          id: RARE_ENERGY_RESIST_ID,
          type: 'energy-loss-resist',
          magnitude: 0.05,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '6103030103',
        }, { maxStacks: 3, stacksToAdd: 1, round });
      }
      for (const enemy of livingEnemies(state, unit.team)) {
        if (isFrontLoc(enemy.loc) !== selfFront) continue;
        enemy.debuffs ??= [];
        upsertModifier(enemy.debuffs, {
          id: RARE_ENERGY_SLOW_ID,
          statType: 'energy-bonus',
          magnitude: -0.05,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '6103030103',
        }, { maxStacks: 3, stacksToAdd: 1, round });
      }
      syncRareShieldAura(unit, state);
      return null;
    }, {});

    for (const hookName of [
      PROPRIETARY_HOOKS.ROUND_START,
      PROPRIETARY_HOOKS.ACTION_START,
      PROPRIETARY_HOOKS.BEFORE_ACTION,
      PROPRIETARY_HOOKS.DAMAGE_TAKEN,
      PROPRIETARY_HOOKS.ACTION_END,
      PROPRIETARY_HOOKS.UNIT_DEATH,
      PROPRIETARY_HOOKS.ROUND_END,
    ]) {
      registerHook(unit, hookName, (owner, payload, state) => {
        syncRareShieldAura(unit, state);
        return null;
      }, {});
    }

    return { rareSkill: '海瑟_稀有技能' };
  },
};
