/**
 * Hero 2020101 — 流沙王子 (Quicksand Prince, Quality 40 SR Defense)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes.
 *
 * REGRESSION GUARD:
 * - `2202010112`, `2202010113` preserve exact verified catalog effects tested
 *   by `hero-skill-selection.test.mjs`.
 */

import {
  PROPRIETARY_HOOKS,
  dealBonusDamage,
  effectiveMaxHp,
  hasSkill,
  livingEnemies,
  makeCatalogSkill,
  registerHook,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 2020101;
export const HERO_NAME = '流沙王子';

const M4_DR_ID = 'h2020101-m4-dr';

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2202010112',
    name: '聚沙成塔',
    type: 'Ultimate',
    description: '对前方单体目标造成224%的物理伤害，附加目标最大生命值3%的真实伤害（最多不超过施法者10%的最大生命值），并且为自身恢复等额生命',
    ability: { tid: 2202010112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2202010112, type_des: 3, show_name: 602500667, skill_icon: 'Icon_Skill_faxier_n1.png', text: 601501030, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'single',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'single' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 2.24 },
      },
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'single' },
        damageGroup: 'extra-true-damage',
        effect: {
          type: 'damage',
          damageType: 'true',
          damageBasis: 'target-max-hp',
          magnitude: 0.03,
          variance: 1,
          damageCap: { basis: 'max-hp', ratio: 0.1 },
        },
      },
      {
        target: { targetType: 'self' },
        includeInActionTargets: false,
        healFromDamageGroup: 'extra-true-damage',
        effect: { type: 'heal', healType: 'percent-damage-dealt', multiplier: 1 },
      },
    ],
  }),
  makeCatalogSkill({
    id: '2202010113',
    name: '聚沙成塔',
    type: 'Ultimate',
    description: '对前方单体目标造成248%的物理伤害，附加目标最大生命值3%的真实伤害（最多不超过施法者10%的最大生命值），并且为自身恢复等额生命',
    ability: { tid: 2202010113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2202010113, type_des: 3, show_name: 602500668, skill_icon: 'Icon_Skill_faxier_n1.png', text: 601501031, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'single',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'single' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 2.48 },
      },
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'single' },
        damageGroup: 'extra-true-damage',
        effect: {
          type: 'damage',
          damageType: 'true',
          damageBasis: 'target-max-hp',
          magnitude: 0.03,
          variance: 1,
          damageCap: { basis: 'max-hp', ratio: 0.1 },
        },
      },
      {
        target: { targetType: 'self' },
        includeInActionTargets: false,
        healFromDamageGroup: 'extra-true-damage',
        effect: { type: 'heal', healType: 'percent-damage-dealt', multiplier: 1 },
      },
    ],
  }),
  makeCatalogSkill({
    id: '3202010111',
    name: '干枯砂砾',
    type: 'Passive',
    description: '终结技附加的真实伤害系数提升至6%（最多不超过施法者最大生命值的15%）',
    ability: { tid: 3202010111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3202010111, type_des: 2, show_name: 602500829, skill_icon: 'Icon_Skill_faxier_b1.png', text: 601502090, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '3202010131',
    name: '生命之砂',
    type: 'Passive',
    description: '每次普攻/绝招消耗5%最大生命值，并对目标造成所消耗生命1.5倍的真实伤害',
    ability: { tid: 3202010131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3202010131, type_des: 2, show_name: 602500831, skill_icon: 'Icon_Skill_faxier_b3.png', text: 601502092, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '3202010151',
    name: '狂沙缚葬',
    type: 'Passive',
    description: '释放终结技后，若自身生命值低于35%，则使用终结技进行追击（追击无法再次触发追击）',
    ability: { tid: 3202010151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3202010151, type_des: 2, show_name: 602500833, skill_icon: 'Icon_Skill_faxier_b5.png', text: 601502094, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '4202010161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '普攻/绝招不再消耗自身生命，直接对敌方附加10%最大生命值的伤害',
    ability: { tid: 4202010161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4202010161, type_des: 4, show_name: 602501066, skill_icon: 'Icon_Skill_juexing.png', text: 601503057, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '4202010162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技追击最低血量系数提升至45%',
    ability: { tid: 4202010162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4202010162, type_des: 4, show_name: 602501067, skill_icon: 'Icon_Skill_juexing.png', text: 601503058, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '4202010163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技追击最低血量系数提升至55%',
    ability: { tid: 4202010163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4202010163, type_des: 4, show_name: 602501068, skill_icon: 'Icon_Skill_juexing.png', text: 601503059, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '322010171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 322010171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322010171, type_des: 9, show_name: 6503196, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400096, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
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
      priority: 0,
      chance: 1,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    }],
  }),
  makeCatalogSkill({
    id: '322010172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 322010172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322010172, type_des: 9, show_name: 6503197, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400097, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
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
      priority: 0,
      chance: 1,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    }],
  }),
  makeCatalogSkill({
    id: '322010173',
    name: '泰然自若',
    type: 'Mastery',
    description: '进入战斗后，抗暴率提升5%和暴击伤害减免提升10%',
    ability: { tid: 322010173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322010173, type_des: 9, show_name: 6503198, skill_icon: 'mastery_skill_yellow_01.png', text: 604400098, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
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
        priority: 0,
        chance: 1,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-resist', magnitude: 0.05, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
      },
      {
        triggerType: 'on-round-start',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 1,
        oncePerBattle: true,
        oncePerRound: false,
        priority: 0,
        chance: 1,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-damage-reduction', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'permanent', rounds: 0 },
          chance: 1,
        },
      },
    ],
  }),
  makeCatalogSkill({
    id: '322010174',
    name: '盘石之固',
    type: 'Mastery',
    description: '普攻/绝招后，自身下一次受到伤害降低15%',
    ability: { tid: 322010174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322010174, type_des: 9, show_name: 6503199, skill_icon: 'mastery_skill_yellow_02.png', text: 604400099, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.15, isPercentage: true },
      duration: { durationType: 'trigger-count', triggers: 1, trigger: 'damage-taken' },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '322010175',
    name: '黄沙护体',
    type: 'Mastery',
    description: '前3回合，受到最终伤害降低8%，第3回合结束时回复自身5%的最大生命值',
    ability: { tid: 322010175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 322010175, type_des: 9, show_name: 6503200, skill_icon: 'mastery_skill_yellow_03.png', text: 604400100, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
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
        priority: 0,
        chance: 1,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.08, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
      },
      {
        triggerType: 'on-round-end',
        condition: null,
        conditionKey: 'round-3',
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: true,
        oncePerRound: false,
        priority: 0,
        chance: 1,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'heal', healType: 'percent-max-hp', multiplier: 0.05 },
          duration: { durationType: 'instant', rounds: 0 },
          chance: 1,
        },
      },
    ],
  }),
];

export const RULES = [
  {
    skillId: '3202010111',
    kind: 'h2020101-dry-sand',
    requires: ['终结技附加的真实伤害系数提升至6%（最多不超过施法者最大生命值的15%）'],
    evidence: '终结技附加的真实伤害系数提升至6%（最多不超过施法者最大生命值的15%）',
    config: {},
  },
  {
    skillId: '3202010131',
    kind: 'h2020101-life-sand',
    requires: ['每次普攻/绝招消耗5%最大生命值，并对目标造成所消耗生命1.5倍的真实伤害'],
    evidence: '每次普攻/绝招消耗5%最大生命值，并对目标造成所消耗生命1.5倍的真实伤害',
    config: {},
  },
  {
    skillId: '3202010151',
    kind: 'h2020101-sand-burial',
    requires: ['释放终结技后，若自身生命值低于35%，则使用终结技进行追击'],
    evidence: '释放终结技后，若自身生命值低于35%，则使用终结技进行追击（追击无法再次触发追击）',
    config: {},
  },
  {
    skillId: '4202010161',
    kind: 'h2020101-awk1',
    requires: ['普攻/绝招不再消耗自身生命，直接对敌方附加10%最大生命值的伤害'],
    evidence: '普攻/绝招不再消耗自身生命，直接对敌方附加10%最大生命值的伤害',
    config: {},
  },
  {
    skillId: '4202010162',
    kind: 'h2020101-awk2',
    requires: ['终结技追击最低血量系数提升至45%'],
    evidence: '终结技追击最低血量系数提升至45%',
    config: {},
  },
  {
    skillId: '4202010163',
    kind: 'h2020101-awk3',
    requires: ['终结技追击最低血量系数提升至55%'],
    evidence: '终结技追击最低血量系数提升至55%',
    config: {},
  },
  {
    skillId: '322010174',
    kind: 'h2020101-m4',
    requires: ['普攻/绝招后，自身下一次受到伤害降低15%'],
    evidence: '普攻/绝招后，自身下一次受到伤害降低15%',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h2020101-dry-sand': ({ unit }) => {
    // Upgrade this unit's copy of 2202010112/2202010113 without mutating the shared catalog.
    unit.skills = (unit.skills ?? []).map(skill => {
      const sid = String(skill?.id ?? '');
      if (sid !== '2202010112' && sid !== '2202010113') return skill;
      const cloned = structuredClone(skill);
      for (const def of cloned.implementation?.effects ?? []) {
        if (def?.damageGroup === 'extra-true-damage' && def.effect?.type === 'damage') {
          def.effect.magnitude = 0.06;
          def.effect.damageCap = { basis: 'max-hp', ratio: 0.15 };
        }
      }
      return cloned;
    });
    return { ultTrueDamage: 0.06, cap: 0.15 };
  },

  'h2020101-life-sand': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const targets = livingEnemies(state, unit.team).filter(e => targetIds.has(e.id));
      if (!targets.length) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;

      if (hasSkill(unit, '4202010161')) {
        const bonus = Math.max(1, Math.floor(effectiveMaxHp(unit) * 0.10));
        for (const enemy of targets) {
          dealBonusDamage(unit, enemy, bonus, state, {
            actionId,
            isTrueDamage: true,
            canCrit: false,
          });
        }
        return null;
      }

      const desiredCost = Math.floor(effectiveMaxHp(unit) * 0.05);
      const actualCost = Math.min(Math.max(0, unit.hp - 1), desiredCost);
      if (!(actualCost > 0)) return false;
      unit.hp -= actualCost;
      const trueDmg = Math.max(1, Math.floor(actualCost * 1.5));
      for (const enemy of targets) {
        dealBonusDamage(unit, enemy, trueDmg, state, {
          actionId,
          isTrueDamage: true,
          canCrit: false,
        });
      }
      return null;
    }, {});
    return { lifeSand: true };
  },

  'h2020101-sand-burial': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.extra) return false;
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      if (!livingEnemies(state, unit.team).length) return false;
      const threshold = hasSkill(unit, '4202010163') ? 0.55 : hasSkill(unit, '4202010162') ? 0.45 : 0.35;
      if (unit.hp >= effectiveMaxHp(unit) * threshold) return false;
      return {
        kind: 'extra-action',
        actorId: unit.id,
        action: 'ultimate',
        reason: 'h2020101-sand-burial',
      };
    }, {});
    return { sandBurial: true };
  },

  'h2020101-awk1': () => ({ noHpCost: true, normalBonusMaxHp: 0.10 }),
  'h2020101-awk2': () => ({ burialThreshold: 0.45 }),
  'h2020101-awk3': () => ({ burialThreshold: 0.55 }),

  'h2020101-m4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'attack') return false;
      const round = Number(state?.round ?? 1);
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: M4_DR_ID,
        statType: 'damage-reduction',
        magnitude: 0.15,
        durationType: 'trigger-count',
        remainingTriggers: 1,
        trigger: 'damage-taken',
        unique: true,
        refresh: true,
        source: unit.id,
        sourceSkill: '322010174',
      }, { maxStacks: 1, stacksToAdd: 1, round });
      return null;
    }, {});
    return { m4NextHitDr: 0.15 };
  },
};
