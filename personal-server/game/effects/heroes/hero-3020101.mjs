/**
 * Hero 3020101 — 热力厨娘 (Quality 40 SR, Camp 3 元素, Profession 4 防御)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (12 【虚弱】).
 * Note: Legacy metadata-fallback entry 6910001035 is intentionally untouched/omitted.
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  applyControlOrDebuff,
  dealBonusDamage,
  effectiveMaxHp,
  grantShield,
  hasSkill,
  isFrontLoc,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  proprietaryOf,
  reduceEnergy,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 3020101;
export const HERO_NAME = '热力厨娘';

const XURUO_ID = 'h3020101-xuruo';
const WOK_DR_ID = 'h3020101-wok-dr';
const M4_DR_ID = 'h3020101-m4-dr';

function applyXuruo(actor, target, stacks, state, actionId, sourceSkill) {
  if (!target?.alive || !(stacks > 0)) return null;
  const dmgDrop = hasSkill(actor, '3302010131') ? -0.10 : -0.05;
  const statModifiers = {
    'damage-bonus': dmgDrop,
    ...(hasSkill(actor, '4302010161') ? { 'crit-rate': -0.10 } : {}),
  };
  return applyControlOrDebuff(actor, target, {
    id: XURUO_ID,
    type: 'weakened',
    statusType: 'weakened',
    statModifiers,
    duration: 2,
    maxStacks: 10,
    stacks,
    dispellable: true,
    round: Number(state?.round ?? 1),
    events: state?.events,
    actionId,
    abilityId: Number(sourceSkill) || 0,
  });
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2302010112',
    name: '暴走厨房',
    type: 'Ultimate',
    description: '对前方列目标造成2段75%的物理伤害，并附加2层{0}',
    ability: { tid: 2302010112, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2302010112, type_des: 3, show_name: 602500683, skill_icon: 'Icon_Skill_KaXia_n1.png', text: 601501054, detail_text: 0, feature: [12] },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'enemy-column' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 0.75, canCrit: true },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'enemy-column' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 0.75, canCrit: true },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '2302010113',
    name: '暴走厨房',
    type: 'Ultimate',
    description: '对前方列目标造成2段83%的物理伤害，并附加2层{0}',
    ability: { tid: 2302010113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2302010113, type_des: 3, show_name: 602500684, skill_icon: 'Icon_Skill_KaXia_n1.png', text: 601501055, detail_text: 0, feature: [12] },
    effectType: 'damage',
    targetType: 'enemy-column',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'enemy-column' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 0.83, canCrit: true },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
      {
        targetGroup: 'hit-enemies',
        target: { targetType: 'enemy-column' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 0.83, canCrit: true },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '3302010111',
    name: '食材处理',
    type: 'Passive',
    description: '当生命百分比高于攻击者时，反弹20%受到的伤害',
    ability: { tid: 3302010111, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3302010111, type_des: 2, show_name: 602500864, skill_icon: 'Icon_Skill_KaXia_b1.png', text: 601502160, detail_text: 0, feature: [] },
    effectType: 'damage',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '3302010131',
    name: '无敌炒锅',
    type: 'Passive',
    description: '当生命百分比低于等于攻击者时，降低30%受到的伤害；释放终极技后{0}效果增强，降低目标10%最终伤害加成',
    ability: { tid: 3302010131, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3302010131, type_des: 2, show_name: 602500866, skill_icon: 'Icon_Skill_KaXia_b3.png', text: 601502162, detail_text: 0, feature: [12] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '3302010151',
    name: '降火宴席',
    type: 'Passive',
    description: '自身受到普攻/绝招时，有75%概率降低攻击者200点能量；终结技额外降低敌方100点能量',
    ability: { tid: 3302010151, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3302010151, type_des: 2, show_name: 602500868, skill_icon: 'Icon_Skill_KaXia_b5.png', text: 601502164, detail_text: 0, feature: [] },
    effectType: 'energy',
    targetType: 'single',
  }),
  makeCatalogSkill({
    id: '4302010161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技的每层{0}效果额外降低目标10%的最终暴击率',
    ability: { tid: 4302010161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4302010161, type_des: 4, show_name: 602501087, skill_icon: 'Icon_Skill_juexing.png', text: 601503096, detail_text: 0, feature: [12] },
    effectType: 'stat-modifier',
    targetType: 'enemy-column',
  }),
  makeCatalogSkill({
    id: '4302010162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '第2回合开始，为我方前排施加施法者最大生命值8%的护盾',
    ability: { tid: 4302010162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4302010162, type_des: 4, show_name: 602501088, skill_icon: 'Icon_Skill_juexing.png', text: 601503097, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'front-row-allies',
  }),
  makeCatalogSkill({
    id: '4302010163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '第2回合开始，为我方前排施加施法者最大生命值15%的护盾',
    ability: { tid: 4302010163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4302010163, type_des: 4, show_name: 602501089, skill_icon: 'Icon_Skill_juexing.png', text: 601503098, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'front-row-allies',
  }),
  makeCatalogSkill({
    id: '332010171',
    name: '不屈',
    type: 'Mastery',
    description: '进入战斗后，最终伤害减免提升5%',
    ability: { tid: 332010171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332010171, type_des: 9, show_name: 6503261, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400161, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '332010172',
    name: '健壮',
    type: 'Mastery',
    description: '进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 332010172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332010172, type_des: 9, show_name: 6503262, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400162, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }],
    triggers: [{ triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'max-hp-percent', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '332010173',
    name: '泰然自若',
    type: 'Mastery',
    description: '进入战斗后，抗暴率提升5%和暴击伤害减免提升10%',
    ability: { tid: 332010173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332010173, type_des: 9, show_name: 6503263, skill_icon: 'mastery_skill_gold_01.png', text: 604400163, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-resist', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
      { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage-reduction', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 },
    ],
    triggers: [
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-resist', magnitude: 0.05, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
      { triggerType: 'on-round-start', condition: null, conditionKey: null, cooldown: 0, maxTriggers: 1, oncePerBattle: true, oncePerRound: false, effect: { target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'crit-damage-reduction', magnitude: 0.1, isPercentage: true }, duration: { durationType: 'permanent', rounds: 0 }, chance: 1 }, priority: 0, chance: 1 },
    ],
  }),
  makeCatalogSkill({
    id: '332010174',
    name: '盘石之固',
    type: 'Mastery',
    description: '普攻/绝招后，自身下一次受到伤害降低15%',
    ability: { tid: 332010174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332010174, type_des: 9, show_name: 6503264, skill_icon: 'mastery_skill_gold_02.png', text: 604400164, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'stat-modifier', statType: 'damage-reduction', magnitude: 0.15, isPercentage: true }, duration: { durationType: 'trigger-count', rounds: 0, triggers: 1, trigger: 'damage-taken' }, chance: 1 }],
  }),
  makeCatalogSkill({
    id: '332010175',
    name: '火力全开',
    type: 'Mastery',
    description: '释放终结技时，额外给自身附加5%最大生命的护盾',
    ability: { tid: 332010175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 332010175, type_des: 9, show_name: 6503265, skill_icon: 'mastery_skill_gold_03.png', text: 604400165, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'self',
    effects: [{ target: { targetType: 'self' }, effect: { type: 'shield', shieldType: 'percent-max-hp', multiplier: 0.05 }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 }],
  }),
];

export const RULES = [
  ...['2302010112', '2302010113'].map(skillId => ({
    skillId,
    kind: 'h3020101-ultimate',
    requires: ['对前方列目标造成2段', '并附加2层{0}'],
    evidence: '对前方列目标造成2段75%/83%物理伤害，附加2层【虚弱】（每层-5%最终伤害，无敌炒锅增强至-10%，觉醒1额外-10%暴击率，持续2回合）',
    config: {},
  })),
  {
    skillId: '3302010111',
    kind: 'h3020101-slot2',
    requires: ['当生命百分比高于攻击者时，反弹20%受到的伤害'],
    evidence: '生命百分比高于攻击者时反弹20%受到的伤害',
    config: {},
  },
  {
    skillId: '3302010131',
    kind: 'h3020101-slot4',
    requires: ['当生命百分比低于等于攻击者时，降低30%受到的伤害', '降低目标10%最终伤害加成'],
    evidence: '生命百分比低于等于攻击者时受到伤害-30%；【虚弱】减伤增至10%',
    config: {},
  },
  {
    skillId: '3302010151',
    kind: 'h3020101-slot6',
    requires: ['自身受到普攻/绝招时，有75%概率降低攻击者200点能量；终结技额外降低敌方100点能量'],
    evidence: '受普攻/绝招75%概率降攻击者200能量；终结技额外降目标100能量',
    config: {},
  },
  {
    skillId: '4302010161',
    kind: 'h3020101-awakening1',
    requires: ['终结技的每层{0}效果额外降低目标10%的最终暴击率'],
    evidence: '终结技每层【虚弱】额外降低目标10%最终暴击率',
    config: {},
  },
  {
    skillId: '4302010162',
    kind: 'h3020101-awakening-shield',
    requires: ['第2回合开始，为我方前排施加施法者最大生命值8%的护盾'],
    evidence: '第2回合开始为我方前排施加8%施法者最大生命护盾',
    config: { tier: 2 },
  },
  {
    skillId: '4302010163',
    kind: 'h3020101-awakening-shield',
    requires: ['第2回合开始，为我方前排施加施法者最大生命值15%的护盾'],
    evidence: '第2回合开始为我方前排施加15%施法者最大生命护盾',
    config: { tier: 3 },
  },
  {
    skillId: '332010174',
    kind: 'h3020101-m4',
    requires: ['普攻/绝招后，自身下一次受到伤害降低15%'],
    evidence: '普攻/绝招后自身下一次受击伤害-15%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '332010175',
    kind: 'h3020101-m5',
    requires: ['释放终结技时，额外给自身附加5%最大生命的护盾'],
    evidence: '释放终结技时额外给自身附加5%最大生命护盾',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h3020101-ultimate': ({ unit, skill }) => {
    const p = proprietaryOf(unit);
    if (p.h3020101UltRegistered) return { registered: true };
    p.h3020101UltRegistered = true;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !owner.alive) return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const targets = livingEnemies(state, owner.team).filter(e => targetIds.has(e.id));
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const drainUlt = hasSkill(owner, '3302010151');
      for (const target of targets) {
        applyXuruo(owner, target, 2, state, actionId, String(skill.id));
        if (drainUlt) reduceEnergy(target, 100);
      }
      return null;
    }, {});
    return { ultimateXuruo: true };
  },

  'h3020101-slot2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      const attacker = payload?.actor;
      const harm = payload?.harm;
      if (payload?.target?.id !== owner.id || !attacker?.alive || attacker.team === owner.team) return false;
      if (!harm || harm.dodged || harm.isStatusTick || harm.isConduction) return false;
      const ownerRatio = Number(harm.oldHp ?? owner.hp) / Math.max(1, effectiveMaxHp(owner));
      const attackerRatio = attacker.hp / Math.max(1, effectiveMaxHp(attacker));
      if (!(ownerRatio > attackerRatio)) return false;
      const raw = Math.floor(Number(harm.value ?? 0) * 0.20);
      if (!(raw > 0)) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      dealBonusDamage(owner, attacker, raw, state, {
        actionId,
        isTrueDamage: true,
        prompt: PROMPT.HARM_REAL,
      });
      return null;
    }, {});
    return { reboundRate: 0.20 };
  },

  'h3020101-slot4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (!owner.alive || !payload?.actor || payload.actor.team === owner.team) return false;
      const ownerRatio = owner.hp / Math.max(1, effectiveMaxHp(owner));
      const attackerRatio = payload.actor.hp / Math.max(1, effectiveMaxHp(payload.actor));
      if (ownerRatio <= attackerRatio) {
        owner.buffs ??= [];
        upsertModifier(owner.buffs, {
          id: WOK_DR_ID,
          statType: 'damage-reduction',
          magnitude: 0.30,
          durationType: 'permanent',
          source: owner.id,
          sourceSkill: '3302010131',
        }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      }
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner) => {
      removeModifierById(owner.buffs, WOK_DR_ID, owner.id);
      return null;
    }, {});
    return { wokDamageReduction: 0.30, xuruoUpgraded: true };
  },

  'h3020101-slot6': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      const attacker = payload?.actor;
      const harm = payload?.harm;
      if (!owner.alive || payload?.target?.id !== owner.id || !attacker?.alive || attacker.team === owner.team) return false;
      if (payload?.actionType !== 'attack' || !harm || harm.dodged || harm.isStatusTick || harm.isConduction) return false;
      const rand = state?.random ? state.random() : 0.5;
      if (rand < 0.75) {
        reduceEnergy(attacker, 200);
      }
      return null;
    }, {});
    return { energyDrainOnHit: 200, ultEnergyDrain: 100 };
  },

  'h3020101-awakening1': () => ({ xuruoCritDrop: 0.10 }),

  'h3020101-awakening-shield': ({ unit }) => {
    const p = proprietaryOf(unit);
    if (p.h3020101Round2ShieldRegistered) return { registered: true };
    p.h3020101Round2ShieldRegistered = true;
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (Number(payload?.round) !== 2 || !owner.alive) return false;
      const ratio = hasSkill(owner, '4302010163') ? 0.15 : 0.08;
      const shieldValue = effectiveMaxHp(owner) * ratio;
      for (const ally of livingTeam(state, owner.team)) {
        if (!isFrontLoc(ally.loc)) continue;
        grantShield(ally, shieldValue, state, { actionId: 0 });
      }
      return null;
    }, { oncePerBattle: true });
    return { round2FrontShield: true };
  },

  'h3020101-m4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'attack' || !owner.alive) return false;
      owner.buffs ??= [];
      upsertModifier(owner.buffs, {
        id: M4_DR_ID,
        statType: 'damage-reduction',
        magnitude: 0.15,
        durationType: 'trigger-count',
        remainingTriggers: 1,
        trigger: 'damage-taken',
        unique: true,
        refresh: true,
        source: owner.id,
        sourceSkill: '332010174',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});
    return { mastery4NextHitDR: 0.15 };
  },

  'h3020101-m5': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !owner.alive) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      grantShield(owner, effectiveMaxHp(owner) * 0.05, state, { actionId });
      return null;
    }, {});
    return { mastery5UltShield: 0.05 };
  },
};
