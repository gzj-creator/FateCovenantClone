/**
 * Hero 1020501 — 影盾骑士 (Shadowshield Knight, Quality 40 SR Defense)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes.
 */

import {
  PROPRIETARY_HOOKS,
  dealBonusDamage,
  effectiveDefense,
  effectiveMaxHp,
  grantEnergy,
  hasSkill,
  healUnit,
  makeCatalogSkill,
  registerHook,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 1020501;
export const HERO_NAME = '影盾骑士';

const KNIGHT_ANTICRIT_ID = 'h1020501-knight-anticrit';
const AWK2_DR_ID = 'h1020501-awk2-dr';
const M4_DR_ID = 'h1020501-m4-dr';

function isAdjacentLoc(locA, locB) {
  const a = Number(locA);
  const b = Number(locB);
  if (!(a >= 1 && a <= 6 && b >= 1 && b <= 6)) return false;
  const rowA = a <= 3 ? 0 : 1;
  const colA = (a - 1) % 3;
  const rowB = b <= 3 ? 0 : 1;
  const colB = (b - 1) % 3;
  return Math.abs(rowA - rowB) + Math.abs(colA - colB) === 1;
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2102050112',
    name: '怒火冲锋',
    type: 'Ultimate',
    description: '对敌方前排目标造成114%的物理伤害，降低其3%的防御力（最大不超过自身防御力的6%），同时自身提升等额防御力，持续2回合',
    ability: { tid: 2102050112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2102050112, type_des: 3, show_name: 602500647, skill_icon: 'Icon_Skill_KaXiuSi_n1.png', text: 601501013, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'priority-enemy-row' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 1.14 },
        duration: { durationType: 'instant', rounds: 0 },
      },
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'priority-enemy-row' },
        effect: { type: 'defense-transfer', multiplier: 0.03, casterCap: 0.06 },
        duration: { durationType: 'timed', rounds: 2 },
      },
    ],
  }),
  makeCatalogSkill({
    id: '2102050113',
    name: '怒火冲锋',
    type: 'Ultimate',
    description: '对敌方前排目标造成127%的物理伤害，降低其3%的防御力（最大不超过自身防御力的6%），同时自身提升等额防御力，持续2回合',
    ability: { tid: 2102050113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2102050113, type_des: 3, show_name: 602500648, skill_icon: 'Icon_Skill_KaXiuSi_n1.png', text: 601501014, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'priority-enemy-row' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 1.27 },
        duration: { durationType: 'instant', rounds: 0 },
      },
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'priority-enemy-row' },
        effect: { type: 'defense-transfer', multiplier: 0.03, casterCap: 0.06 },
        duration: { durationType: 'timed', rounds: 2 },
      },
    ],
  }),
  makeCatalogSkill({
    id: '3102050111',
    name: '巨盾护主',
    type: 'Passive',
    description: '获得终结技所偷取防御力300%的治疗量',
    ability: { tid: 3102050111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3102050111, type_des: 2, show_name: 602500779, skill_icon: 'Icon_Skill_KaXiuSi_b1.png', text: 601502045, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3102050131',
    name: '骑士之道',
    type: 'Passive',
    description: '保护相邻（前后左右）单位，为其分担90%的普攻/绝招伤害，并减免分担伤害的55%；额外提升10%最终抗暴率',
    ability: { tid: 3102050131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3102050131, type_des: 2, show_name: 602500781, skill_icon: 'Icon_Skill_KaXiuSi_b3.png', text: 601502047, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3102050151',
    name: '尖刺反击',
    type: 'Passive',
    description: '代替友方承受攻击时，反弹280%所受到的伤害，最多不超过自身防御力的125%',
    ability: { tid: 3102050151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3102050151, type_des: 2, show_name: 602500783, skill_icon: 'Icon_Skill_kaxiusi_b5.png', text: 601502049, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '4102050161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每次队友分摊伤害，立即回复自身25点能量值和2.5%的最大生命值',
    ability: { tid: 4102050161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4102050161, type_des: 4, show_name: 602501036, skill_icon: 'Icon_Skill_juexing.png', text: 601503027, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4102050162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每次队友分摊伤害，立即获得1.5%的最终伤害减免，最多叠加20层，持续到战斗结束',
    ability: { tid: 4102050162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4102050162, type_des: 4, show_name: 602501037, skill_icon: 'Icon_Skill_juexing.png', text: 601503028, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4102050163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每次队友分摊伤害，立即回复自身50点能量值和5%的最大生命值',
    ability: { tid: 4102050163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4102050163, type_des: 4, show_name: 602501038, skill_icon: 'Icon_Skill_juexing.png', text: 601503029, detail_text: 0, feature: [] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '312050171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 312050171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312050171, type_des: 9, show_name: 6503151, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400051, detail_text: 0, feature: [] },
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
      maxTriggers: 0,
      oncePerBattle: true,
      oncePerRound: false,
      priority: 0,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    }],
  }),
  makeCatalogSkill({
    id: '312050172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 312050172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312050172, type_des: 9, show_name: 6503152, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400052, detail_text: 0, feature: [] },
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
      maxTriggers: 0,
      oncePerBattle: true,
      oncePerRound: false,
      priority: 0,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    }],
  }),
  makeCatalogSkill({
    id: '312050173',
    name: '泰然自若',
    type: 'Mastery',
    description: '进入战斗后，抗暴率提升5%和暴击伤害减免提升10%',
    ability: { tid: 312050173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312050173, type_des: 9, show_name: 6503153, skill_icon: 'mastery_skill_blue_01.png', text: 604400053, detail_text: 0, feature: [] },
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
        maxTriggers: 0,
        oncePerBattle: true,
        oncePerRound: false,
        priority: 0,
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
        maxTriggers: 0,
        oncePerBattle: true,
        oncePerRound: false,
        priority: 0,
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
    id: '312050174',
    name: '盘石之固',
    type: 'Mastery',
    description: '普攻/绝招后，自身下一次受到伤害降低15%',
    ability: { tid: 312050174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312050174, type_des: 9, show_name: 6503154, skill_icon: 'mastery_skill_blue_02.png', text: 604400054, detail_text: 0, feature: [] },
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
    id: '312050175',
    name: '铁骨铮铮',
    type: 'Mastery',
    description: '释放终结技时，额外给自身附加5%最大生命的护盾',
    ability: { tid: 312050175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 312050175, type_des: 9, show_name: 6503155, skill_icon: 'mastery_skill_blue_03.png', text: 604400055, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'shield', shieldType: 'percent-max-hp', multiplier: 0.05 },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
    triggers: [{
      triggerType: 'on-ultimate-use',
      condition: null,
      conditionKey: null,
      cooldown: 0,
      maxTriggers: 0,
      oncePerBattle: false,
      oncePerRound: false,
      priority: 0,
      effect: {
        target: { targetType: 'self' },
        effect: { type: 'shield', shieldType: 'percent-max-hp', multiplier: 0.05 },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
    }],
  }),
];

export const RULES = [
  {
    skillId: '3102050111',
    kind: 'h1020501-shield-heal',
    requires: ['获得终结技所偷取防御力300%的治疗量'],
    evidence: '获得终结技所偷取防御力300%的治疗量',
    config: {},
  },
  {
    skillId: '3102050131',
    kind: 'h1020501-knight-way',
    requires: ['保护相邻（前后左右）单位，为其分担90%的普攻/绝招伤害，并减免分担伤害的55%', '额外提升10%最终抗暴率'],
    evidence: '保护相邻（前后左右）单位，为其分担90%的普攻/绝招伤害，并减免分担伤害的55%；额外提升10%最终抗暴率',
    config: {},
  },
  {
    skillId: '3102050151',
    kind: 'h1020501-spike-counter',
    requires: ['代替友方承受攻击时，反弹280%所受到的伤害，最多不超过自身防御力的125%'],
    evidence: '代替友方承受攻击时，反弹280%所受到的伤害，最多不超过自身防御力的125%',
    config: {},
  },
  {
    skillId: '4102050161',
    kind: 'h1020501-awk1',
    requires: ['每次队友分摊伤害，立即回复自身25点能量值和2.5%的最大生命值'],
    evidence: '每次队友分摊伤害，立即回复自身25点能量值和2.5%的最大生命值',
    config: {},
  },
  {
    skillId: '4102050162',
    kind: 'h1020501-awk2',
    requires: ['每次队友分摊伤害，立即获得1.5%的最终伤害减免，最多叠加20层'],
    evidence: '每次队友分摊伤害，立即获得1.5%的最终伤害减免，最多叠加20层，持续到战斗结束',
    config: {},
  },
  {
    skillId: '4102050163',
    kind: 'h1020501-awk3',
    requires: ['每次队友分摊伤害，立即回复自身50点能量值和5%的最大生命值'],
    evidence: '每次队友分摊伤害，立即回复自身50点能量值和5%的最大生命值',
    config: {},
  },
  {
    skillId: '312050174',
    kind: 'h1020501-m4',
    requires: ['普攻/绝招后，自身下一次受到伤害降低15%'],
    evidence: '普攻/绝招后，自身下一次受到伤害降低15%',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h1020501-shield-heal': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive || payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const results = state?.actionContext?.primaryResults ?? [];
      const stolen = results
        .filter(r => r?.type === 'stat-modifier' && r.target === unit.id && r.statType === 'defense-transfer-flat' && Number(r.magnitude) > 0)
        .reduce((sum, r) => sum + Number(r.magnitude), 0);
      if (!(stolen > 0)) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      healUnit(unit, unit, stolen * 3.0, state, { actionId });
      return null;
    }, {});
    return { shieldHealMultiplier: 3.0 };
  },

  'h1020501-knight-way': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: KNIGHT_ANTICRIT_ID,
      statType: 'anti-crit',
      magnitude: 0.10,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '3102050131',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (!unit.alive) return false;
      const target = payload?.target;
      const attacker = payload?.actor;
      const harm = payload?.harm;
      if (!target || target.id === unit.id || target.team !== unit.team) return false;
      if (!attacker || attacker.team === unit.team) return false;
      if (payload?.actionType !== 'attack') return false;
      if (!harm || harm.dodged || harm.isStatusTick || harm.isConduction) return false;
      if (!isAdjacentLoc(unit.loc, target.loc)) return false;

      const rawDmg = Number(harm.value ?? 0);
      if (!(rawDmg > 0)) return false;
      const sharedRaw = Math.floor(rawDmg * 0.90);
      if (!(sharedRaw > 0)) return false;

      // Refund the 90% shared portion to the protected ally (including saving them if non-lethal).
      const keptDmg = rawDmg - sharedRaw;
      const absorbed = Number(harm.absorbed ?? 0);
      const keptHpLoss = Math.max(0, keptDmg - absorbed);
      const intendedHp = Math.min(target.maxHp, Math.max(0, Number(harm.oldHp ?? target.hp) - keptHpLoss));
      if (intendedHp > target.hp) {
        target.hp = intendedHp;
        if (target.hp > 0) target.alive = true;
      }

      // Knight takes 90% shared damage reduced by 55% (= 45% of sharedRaw).
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const round = Number(state?.round ?? 1);
      const knightTakes = Math.max(1, Math.floor(sharedRaw * (1 - 0.55)));
      const res = dealBonusDamage(attacker, unit, knightTakes, state, {
        actionId,
        isTrueDamage: true,
        isConduction: true,
        isStatusTick: true,
      });

      // 3102050151 尖刺反击: reflect 280% of damage taken while covering, capped at 125% defense.
      if (hasSkill(unit, '3102050151') && attacker.alive && res?.damage > 0) {
        const reflectAmt = Math.min(Math.floor(res.damage * 2.80), Math.floor(effectiveDefense(unit) * 1.25));
        if (reflectAmt > 0) {
          dealBonusDamage(unit, attacker, reflectAmt, state, {
            actionId,
            isTrueDamage: true,
            isConduction: true,
            isStatusTick: true,
          });
        }
      }

      // 4102050161 / 4102050163 Awakenings: energy + max-HP heal on every cover.
      if (unit.alive && (hasSkill(unit, '4102050161') || hasSkill(unit, '4102050163'))) {
        const upgraded = hasSkill(unit, '4102050163');
        grantEnergy(unit, upgraded ? 50 : 25);
        healUnit(unit, unit, effectiveMaxHp(unit) * (upgraded ? 0.05 : 0.025), state, { actionId });
      }

      // 4102050162 Awakening 2: +1.5% DR per cover, up to 20 stacks permanently.
      if (unit.alive && hasSkill(unit, '4102050162')) {
        unit.buffs ??= [];
        upsertModifier(unit.buffs, {
          id: AWK2_DR_ID,
          statType: 'damage-reduction',
          magnitude: 0.015,
          durationType: 'permanent',
          source: unit.id,
          sourceSkill: '4102050162',
        }, { maxStacks: 20, stacksToAdd: 1, round });
      }
      return null;
    }, {});

    return { knightWay: true };
  },

  'h1020501-spike-counter': () => ({ spikeReflectRatio: 2.80, defenseCap: 1.25 }),
  'h1020501-awk1': () => ({ coverEnergy: 25, coverHealRatio: 0.025 }),
  'h1020501-awk2': () => ({ coverDrPerStack: 0.015, maxStacks: 20 }),
  'h1020501-awk3': () => ({ coverEnergy: 50, coverHealRatio: 0.05 }),

  'h1020501-m4': ({ unit }) => {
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
        sourceSkill: '312050174',
      }, { maxStacks: 1, stacksToAdd: 1, round });
      return null;
    }, {});
    return { m4NextHitDr: 0.15 };
  },
};
