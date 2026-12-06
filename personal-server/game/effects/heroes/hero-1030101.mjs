/**
 * Hero 1030101 — 露奈尔 (Lunaire, Quality 50 SSR Defense / Camp 1 极夜)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (27 【血甲】, 157 【血契】).
 */

import {
  PROPRIETARY_HOOKS,
  addLayer,
  consumeLayers,
  dealBonusDamage,
  effectiveDefense,
  effectiveMaxHp,
  enemyFrontRow,
  enemyPriorityFrontRow,
  grantShield,
  hasSkill,
  healUnit,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  modifierStacksById,
  pickRandom,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 1030101;
export const HERO_NAME = '露奈尔';

const BLOOD_ARMOR_LAYER = 'h1030101-blood-armor';
const PRE_ULT_DR_ID = 'h1030101-pre-ult-dr';
const M4_NEXT_DR_ID = 'h1030101-m4-next-dr';
const BLOOD_PACT_ID = 'h1030101-blood-pact';

const BLOOD_ARMOR_PER_LAYER = Object.freeze([
  { statType: 'defense-percent', magnitude: 0.01 },
  { statType: 'damage-reduction', magnitude: 0.03, actionType: 'attack' },
]);

function grantBloodArmor(target, count) {
  if (!target?.alive || !(count > 0)) return 0;
  return addLayer(target, BLOOD_ARMOR_LAYER, count, {
    max: 12,
    perLayer: BLOOD_ARMOR_PER_LAYER,
  });
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2103010113',
    name: '猩红领域',
    type: 'Ultimate',
    description: '对敌方前排目标造成127%的魔法伤害，并额外造成防御力100%的真实伤害（不超过施法者最大生命值的15%）',
    ability: { tid: 2103010113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2103010113, type_des: 3, show_name: 602500664, skill_icon: 'Icon_Skill_lunaier_n1.png', text: 601501000, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 1000,
    effects: [
      {
        target: { targetType: 'priority-enemy-row' },
        effect: { type: 'damage', damageType: 'magical', multiplier: 1.27 },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
      {
        target: { targetType: 'priority-enemy-row' },
        effect: {
          type: 'damage',
          damageType: 'true',
          damageBasis: 'actor-defense',
          magnitude: 1,
          variance: 1,
          canCrit: false,
          damageCap: { basis: 'max-hp', ratio: 0.15 },
        },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '3103010111',
    name: '渴血侵染',
    type: 'Passive',
    description: '每回合释放终结技前，额外提升15%的伤害减免',
    ability: { tid: 3103010111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103010111, type_des: 2, show_name: 602500814, skill_icon: 'Icon_Skill_lunaier_b1.png', text: 601502000, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '3103010131',
    name: '源血祭礼',
    type: 'Passive',
    description: '每次普攻/绝招使自己获得2层{0}，终结技后获得2层{0}，每回合结束时自然消散2层{0}',
    ability: { tid: 3103010131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103010131, type_des: 2, show_name: 602500816, skill_icon: 'Icon_Skill_lunaier_b3.png', text: 601502002, detail_text: 0, feature: [27] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '3103010151',
    name: '致命眷属',
    type: 'Passive',
    description: '每回合结束时释放6只蝙蝠攻击随机敌方，每只蝙蝠造成施法者防御力25%的真实伤害（不超过施法者最大生命值的4%），每名敌人最多受到2只蝙蝠的攻击',
    ability: { tid: 3103010151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3103010151, type_des: 2, show_name: 602500818, skill_icon: 'Icon_Skill_lunaier_b5.png', text: 601502004, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'random-enemies',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103010161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '回合结束时，每只蝙蝠造成的真实伤害系数提升至35%（不超过施法者最大生命值的6%），每名敌人最多受到3只蝙蝠的攻击',
    ability: { tid: 4103010161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103010161, type_des: 4, show_name: 602501057, skill_icon: 'Icon_Skill_juexing.png', text: 601503000, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'random-enemies',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103010162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每回合结束时，不再自然消散{0}；进入战斗时立即获得5层【血甲】',
    ability: { tid: 4103010162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103010162, type_des: 4, show_name: 602501058, skill_icon: 'Icon_Skill_juexing.png', text: 601503001, detail_text: 0, feature: [27] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '4103010163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '进入战斗时，队友立即获得2层{0}；回合结束时每只蝙蝠造成施法者防御力40%的真实伤害（不超过施法者最大生命值的7%）',
    ability: { tid: 4103010163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4103010163, type_des: 4, show_name: 602501059, skill_icon: 'Icon_Skill_juexing.png', text: 601503002, detail_text: 0, feature: [27] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
    energyCost: 0,
  }),
  makeCatalogSkill({
    id: '313010171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 313010171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313010171, type_des: 9, show_name: 6503106, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400006, detail_text: 0, feature: [] },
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
    id: '313010172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 313010172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313010172, type_des: 9, show_name: 6503107, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400007, detail_text: 0, feature: [] },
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
    id: '313010173',
    name: '泰然自若',
    type: 'Mastery',
    description: '进入战斗后，抗暴率提升5%和暴击伤害减免提升10%',
    ability: { tid: 313010173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313010173, type_des: 9, show_name: 6503108, skill_icon: 'mastery_skill_blood_01.png', text: 604400008, detail_text: 0, feature: [] },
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
    id: '313010174',
    name: '盘石之固',
    type: 'Mastery',
    description: '普攻/绝招后，自身下一次受到伤害降低15%',
    ability: { tid: 313010174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313010174, type_des: 9, show_name: 6503109, skill_icon: 'mastery_skill_blood_02.png', text: 604400009, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.15, isPercentage: true },
      duration: { durationType: 'trigger-count', rounds: 0, trigger: 'damage-taken', remainingTriggers: 1 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '313010175',
    name: '赤红攻势',
    type: 'Mastery',
    description: '前3回合，受到最终伤害降低8%，第3回合结束时回复自身5%的最大生命值。',
    ability: { tid: 313010175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 313010175, type_des: 9, show_name: 6503110, skill_icon: 'mastery_skill_blood_03.png', text: 604400010, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    energyCost: 0,
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true },
        duration: { durationType: 'timed', rounds: 1 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05 },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
    ],
    triggers: [
      {
        triggerType: 'on-round-start',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 3,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
      },
      {
        triggerType: 'on-round-end',
        condition: null,
        conditionKey: 'round-3',
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: true,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05 },
          duration: { durationType: 'instant', rounds: 0 },
          chance: 1,
        },
        priority: 0,
      },
    ],
  }),
  makeCatalogSkill({
    id: '6103010109',
    name: '露奈尔_稀有技能',
    type: 'Passive',
    description: '回合结束时露奈尔为我方全体提供相当于露奈尔5%最大生命值的护盾（极夜冒险者翻倍），持续1回合，并添加1层{0}',
    ability: { tid: 6103010109, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 6103010109, type_des: 3, show_name: 602501264, skill_icon: 'Icon_Skill_lunaier_n1.png', text: 601600029, detail_text: 0, feature: [157] },
    effectType: 'shield',
    targetType: 'all-allies',
    energyCost: 0,
    effects: [{
      target: { targetType: 'all-allies' },
      effect: { type: 'shield', shieldType: 'percent-max-hp', multiplier: 0.05 },
      duration: { durationType: 'timed', rounds: 1 },
      chance: 1,
    }],
    triggers: [{
      triggerType: 'on-round-end',
      condition: null,
      conditionKey: null,
      cooldown: 0,
      maxTriggers: 0,
      oncePerBattle: false,
      oncePerRound: false,
      effect: {
        target: { targetType: 'all-allies' },
        effect: { type: 'shield', shieldType: 'percent-max-hp', multiplier: 0.05 },
        duration: { durationType: 'timed', rounds: 1 },
        chance: 1,
      },
      priority: 0,
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '6910001003',
    name: 'Skill 6910001003',
    type: 'Passive',
    description: '',
    ability: { tid: 6910001003, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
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
    skillId: '3103010111',
    kind: 'h1030101-pre-ult-dr',
    requires: ['每回合释放终结技前，额外提升15%的伤害减免'],
    evidence: '每回合释放终结技前，额外提升15%的伤害减免',
    config: {},
  },
  {
    skillId: '3103010131',
    kind: 'h1030101-blood-armor',
    requires: ['每次普攻/绝招使自己获得2层{0}，终结技后获得2层{0}，每回合结束时自然消散2层{0}'],
    evidence: '每次普攻/绝招使自己获得2层【血甲】，终结技后获得2层【血甲】，每回合结束时自然消散2层【血甲】',
    config: {},
  },
  {
    skillId: '3103010151',
    kind: 'h1030101-fatal-bats',
    requires: ['每回合结束时释放6只蝙蝠攻击随机敌方，每只蝙蝠造成施法者防御力25%的真实伤害（不超过施法者最大生命值的4%），每名敌人最多受到2只蝙蝠的攻击'],
    evidence: '每回合结束时释放6只蝙蝠攻击随机敌方，每只蝙蝠造成施法者防御力25%的真实伤害（不超过施法者最大生命值的4%），每名敌人最多受到2只蝙蝠的攻击',
    config: {},
  },
  {
    skillId: '4103010161',
    kind: 'h1030101-awakening-1',
    requires: ['每只蝙蝠造成的真实伤害系数提升至35%（不超过施法者最大生命值的6%），每名敌人最多受到3只蝙蝠的攻击'],
    evidence: '回合结束时，每只蝙蝠造成的真实伤害系数提升至35%（不超过施法者最大生命值的6%），每名敌人最多受到3只蝙蝠的攻击',
    config: {},
  },
  {
    skillId: '4103010162',
    kind: 'h1030101-awakening-2',
    requires: ['每回合结束时，不再自然消散{0}；进入战斗时立即获得5层【血甲】'],
    evidence: '每回合结束时，不再自然消散【血甲】；进入战斗时立即获得5层【血甲】',
    config: {},
  },
  {
    skillId: '4103010163',
    kind: 'h1030101-awakening-3',
    requires: ['进入战斗时，队友立即获得2层{0}；回合结束时每只蝙蝠造成施法者防御力40%的真实伤害（不超过施法者最大生命值的7%）'],
    evidence: '进入战斗时，队友立即获得2层【血甲】；回合结束时每只蝙蝠造成施法者防御力40%的真实伤害（不超过施法者最大生命值的7%）',
    config: {},
  },
  {
    skillId: '313010174',
    kind: 'h1030101-mastery-4',
    requires: ['普攻/绝招后，自身下一次受到伤害降低15%'],
    evidence: '普攻/绝招后，自身下一次受到伤害降低15%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '6103010109',
    kind: 'h1030101-rare-blood-pact',
    requires: ['回合结束时露奈尔为我方全体提供相当于露奈尔5%最大生命值的护盾（极夜冒险者翻倍），持续1回合，并添加1层{0}'],
    evidence: '回合结束时露奈尔为我方全体提供相当于露奈尔5%最大生命值的护盾（极夜冒险者翻倍），持续1回合，并添加1层【血契】',
    config: {},
  },
];

export const HANDLERS = {
  'h1030101-pre-ult-dr': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload) => {
      if (!unit.alive) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: PRE_ULT_DR_ID,
        statType: 'damage-reduction',
        magnitude: 0.15,
        dispellable: false,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '3103010111',
      }, { maxStacks: 1, stacksToAdd: 1, round: payload?.round ?? 1 });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      removeModifierById(unit.buffs, PRE_ULT_DR_ID, unit.id);
      return null;
    }, {});

    return { preUltDr: 0.15 };
  },

  'h1030101-blood-armor': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id || !unit.alive) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      grantBloodArmor(unit, 2);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, () => {
      if (!unit.alive) return false;
      if (hasSkill(unit, '4103010162')) return false;
      consumeLayers(unit, BLOOD_ARMOR_LAYER, 2);
      return null;
    }, {});

    return { layer: BLOOD_ARMOR_LAYER, max: 12 };
  },

  'h1030101-fatal-bats': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      if (!unit.alive) return false;
      const hasA1 = hasSkill(unit, '4103010161');
      const hasA3 = hasSkill(unit, '4103010163');
      const defRatio = hasA3 ? 0.40 : hasA1 ? 0.35 : 0.25;
      const hpCapRatio = hasA3 ? 0.07 : hasA1 ? 0.06 : 0.04;
      const maxPerEnemy = (hasA1 || hasA3) ? 3 : 2;
      const hits = new Map();
      const actionId = state?.currentActionId ?? 0;

      for (let i = 0; i < 6; i++) {
        const eligible = livingEnemies(state, unit.team).filter(e => (hits.get(e.id) || 0) < maxPerEnemy);
        if (!eligible.length) break;
        const target = pickRandom(eligible, 1, state)[0];
        if (!target) break;
        hits.set(target.id, (hits.get(target.id) || 0) + 1);
        const raw = Math.min(effectiveDefense(unit) * defRatio, effectiveMaxHp(unit) * hpCapRatio);
        dealBonusDamage(unit, target, raw, state, {
          isTrueDamage: true,
          canCrit: false,
          actionId,
        });
      }
      return null;
    }, {});

    return { bats: 6 };
  },

  'h1030101-awakening-1': () => ({ awakeningTier: 1 }),

  'h1030101-awakening-2': ({ unit }) => {
    grantBloodArmor(unit, 5);
    return { awakeningTier: 2, openingBloodArmor: 5, noDecay: true };
  },

  'h1030101-awakening-3': ({ unit, state }) => {
    for (const ally of livingTeam(state, unit.team)) {
      if (ally.id === unit.id) continue;
      grantBloodArmor(ally, 2);
    }
    return { awakeningTier: 3, allyOpeningBloodArmor: 2 };
  },

  'h1030101-mastery-4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack' || !unit.alive) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: M4_NEXT_DR_ID,
        statType: 'damage-reduction',
        magnitude: 0.15,
        durationType: 'trigger-count',
        trigger: 'damage-taken',
        remainingTriggers: 1,
        source: unit.id,
        sourceSkill: '313010174',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? 1 });
      return null;
    }, {});
    return { nextHitDr: 0.15 };
  },

  'h1030101-rare-blood-pact': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      if (!unit.alive) return false;
      const round = Number(payload?.round ?? state?.round ?? 1);
      const baseShield = effectiveMaxHp(unit) * 0.05;
      for (const ally of livingTeam(state, unit.team)) {
        const isPolarNight = Number(ally.camp) === 1;
        // Base 5% shield is emitted by the 6103010109 on-round-end passive trigger window;
        // Polar Night allies receive the extra 5% doubling here.
        if (isPolarNight) {
          grantShield(ally, baseShield, state, {
            actionId: state?.currentActionId ?? 0,
            rounds: 1,
          });
        }
        ally.buffs ??= [];
        upsertModifier(ally.buffs, {
          id: BLOOD_PACT_ID,
          statType: 'damage-reduction',
          magnitude: isPolarNight ? 0.10 : 0.05,
          dispellable: false,
          durationType: 'permanent',
          source: unit.id,
          sourceSkill: '6103010109',
        }, { maxStacks: 3, stacksToAdd: 1, round });
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      for (const ally of livingTeam(state, unit.team)) {
        if (modifierStacksById(ally.buffs, BLOOD_PACT_ID) < 3) continue;
        const front = enemyFrontRow(state, ally.team);
        const pool = front.length ? front : enemyPriorityFrontRow(state, ally.team);
        const target = pickRandom(pool, 1, state)[0];
        if (!target?.alive) continue;
        const stealAmt = Math.min(
          Math.floor(effectiveMaxHp(target) * 0.05),
          Math.floor(effectiveMaxHp(ally) * 0.10),
        );
        if (!(stealAmt > 0)) continue;
        target.maxHp = Math.max(1, target.maxHp - stealAmt);
        if (target.hp > target.maxHp) target.hp = target.maxHp;
        ally.maxHp += stealAmt;
        healUnit(ally, ally, stealAmt, state, { applyHealBonuses: false, actionId: 0 });
      }
      return null;
    }, {});

    return { rareSkill: '血契' };
  },
};
