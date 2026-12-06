/**
 * Hero 1040101 — 弥撒 (Misa, Quality 60 UR Support)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (22 【魔能】, 24 【魔能领域】, 55 【黯蚀】, 56 【魔棺守护】).
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  activeDomains,
  addLayer,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  effectiveMaxHp,
  enemyPriorityFrontRow,
  grantEnergy,
  grantShield,
  hasSkill,
  healUnit,
  layerValue,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  openDomain,
  pickHighestAttack,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 1040101;
export const HERO_NAME = '弥撒';

const MAGIC_ENERGY_LAYER = '魔能';
const MAGIC_DOMAIN_NAME = '魔能领域';
const MAGIC_IGNORE_DEF_ID = 'h1040101-magic-ignore-def';
const ANSHI_CRIT_ID = 'h1040101-anshi-crit';
const COFFIN_DEBUFF_ID = 'h1040101-coffin-guard';
const COFFIN_IMMUNE_ID = 'h1040101-coffin-immune';

function hasAwakening1(unit) {
  return hasSkill(unit, '4104010161');
}

function hasMastery1(unit) {
  return hasSkill(unit, '314010171');
}

function hasMastery5(unit) {
  return hasSkill(unit, '314010175');
}

function magicEnergyPerLayer(misa) {
  const pct = hasAwakening1(misa) ? 0.08 : 0.05;
  return [
    { statType: 'damage-bonus', magnitude: pct },
    { statType: 'damage-reduction', magnitude: pct },
    { statType: 'status-hit', magnitude: pct },
  ];
}

function magicEnergyCap(misa) {
  return hasAwakening1(misa) ? 8 : 6;
}

function grantMagicEnergy(misa, target, count, state, { events = null, actionId = 0, reason = 'h1040101-magic' } = {}) {
  if (!target?.alive || !(count > 0)) return 0;
  const cap = magicEnergyCap(misa);
  const perLayer = magicEnergyPerLayer(misa);
  const before = layerValue(target, MAGIC_ENERGY_LAYER);
  const after = addLayer(target, MAGIC_ENERGY_LAYER, count, { max: cap, perLayer });
  const delta = after - before;
  const ev = events ?? state?.events;
  if (delta > 0 && Array.isArray(ev)) {
    ev.push({
      kind: 'proprietary-layer',
      aimId: target.id,
      name: MAGIC_ENERGY_LAYER,
      value: after,
      delta,
      reason,
    });
  }

  // Mastery 1 (314010171): 【魔能】会额外使拥有者无视防御提高20%
  if (after > 0 && hasMastery1(misa)) {
    target.buffs ??= [];
    upsertModifier(target.buffs, {
      id: MAGIC_IGNORE_DEF_ID,
      statType: 'ignore-defense',
      magnitude: 0.20,
      dispellable: false,
      durationType: 'permanent',
      source: misa.id,
      sourceSkill: '314010171',
    }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
  }

  // Awakening 1 (4104010161): 达到8层时额外提供【黯蚀】（暴击率+50%，释放终结技后移除，持续2回合）；
  // 我方单位每新获得2层【魔能】，立刻获得15%最大生命值治疗，溢出转为等额护盾
  if (hasAwakening1(misa)) {
    const round = Number(state?.round ?? 1);
    if (after >= 8) {
      target.buffs ??= [];
      upsertModifier(target.buffs, {
        id: ANSHI_CRIT_ID,
        type: 'h1040101-anshi',
        statType: 'crit-rate',
        magnitude: 0.50,
        durationType: 'timed',
        duration: 2,
        remainingRounds: 2,
        source: misa.id,
        sourceSkill: '4104010161',
      }, { maxStacks: 1, stacksToAdd: 1, round });
    }
    if (delta > 0) {
      const tp = proprietaryOf(target);
      const prevTotal = Number(tp.h1040101MagicGained || 0);
      const nextTotal = prevTotal + delta;
      tp.h1040101MagicGained = nextTotal;
      const procs = Math.floor(nextTotal / 2) - Math.floor(prevTotal / 2);
      for (let i = 0; i < procs; i++) {
        healUnit(misa, target, effectiveMaxHp(target) * 0.15, state, {
          actionId,
          overflowToShield: true,
        });
      }
    }
  }
  return delta;
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2104010113',
    name: '界限分明',
    type: 'Ultimate',
    description: '对敌方前排造成127%魔法伤害，并给己方全体施加{0}，持续2回合',
    ability: { tid: 2104010113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2104010113, type_des: 3, show_name: 602501190, skill_icon: 'Icon_Skill_LuNaiEr_S2.png', text: 601501099, detail_text: 0, feature: [22] },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit-enemies',
      target: { targetType: 'priority-enemy-row' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 1.27, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '2104010123',
    name: '极·蚀光魔云',
    type: 'Ultimate',
    description: '消耗3点天极值，造成敌方全体130%法术伤害，展开1层【魔能领域】\n\n【魔能领域】:领域内我方全体立刻回复自身10%的最大生命并额外提升10%攻击力，持续2回合；领域内所有友方冒险者每回合开始时额外获得1层【魔能】、每次普攻/绝招时额外获得1层【魔能】、每回合首次释放终结技时额外获得1层【魔能】、每次受到普攻/绝招/终结技/天极技伤害时额外获得1层【魔能】，持续2回合',
    ability: { tid: 2104010123, type: 2, dmg_type: 3, effect_type: 1, run_type: 5 },
    abilityDes: { tid: 2104010123, type_des: 3, show_name: 602501192, skill_icon: 'Icon_Skill_WenSiDi_S3.png', text: 601501101, detail_text: 0, feature: [24] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 0,
    effects: [{
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 1.3, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '4104010161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '{0}的所有加成系数提升至8%，最多叠加至8层；并在达到8层时，额外提供{1}，持续2回合\n我方单位每新获得2层{0}，立刻获得等同于最大生命值15%的治疗，且溢出的治疗转换为等额护盾',
    ability: { tid: 4104010161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4104010161, type_des: 4, show_name: 602501174, skill_icon: 'Icon_Skill_juexing.png', text: 601503165, detail_text: 0, feature: [22, 55] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4104010162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '弥撒在场时，任意友方受到致命伤害，对其施放{0}，整场战斗最多触发3次',
    ability: { tid: 4104010162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4104010162, type_des: 4, show_name: 602501175, skill_icon: 'Icon_Skill_juexing.png', text: 601503166, detail_text: 0, feature: [56] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4104010163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '开场使敌方全体造成的所有伤害降低30%，持续1回合；友方处于{0}状态释放终极技时，弥撒回复500点能量值，每回合最多回复4次',
    ability: { tid: 4104010163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4104010163, type_des: 4, show_name: 602501176, skill_icon: 'Icon_Skill_juexing.png', text: 601503167, detail_text: 0, feature: [22] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '314010171',
    name: '幽森挽歌',
    type: 'Mastery',
    description: '每回合开始时，使我方全体获得2层{0}；{0}会额外使拥有者无视防御提高20%；\n进入战斗后，最终伤害减免提升5%',
    ability: { tid: 314010171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 314010171, type_des: 9, show_name: 6503101, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400001, detail_text: 0, feature: [22] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '314010172',
    name: '枯荣之契',
    type: 'Mastery',
    description: '每回合首次释放终结技后降低敌方随机一人1点天极值；\n我方任意冒险者受到普攻后，获得1层{0}，每人每回合最多触发3次；\n进入战斗后，最大生命值增幅提升5%',
    ability: { tid: 314010172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 314010172, type_des: 9, show_name: 6503102, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400002, detail_text: 0, feature: [22] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '314010173',
    name: '超群技艺',
    type: 'Mastery',
    description: '我方所有冒险者天极技额外对敌方前排造成2%自身生命上限*{0}层数的真实伤害，最多16%；\n我方全体造成的所有真实伤提升至原伤害的115%；\n进入战斗后，异常状态命中和异常状态抗性提升10%',
    ability: { tid: 314010173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 314010173, type_des: 9, show_name: 6503103, skill_icon: 'mastery_skill_purple_01.png', text: 604400003, detail_text: 0, feature: [22] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '314010174',
    name: '蚀光律动',
    type: 'Mastery',
    description: '每回合普攻/绝招行动后额外获得1点天极值；\n我方任意冒险者受到普攻后，获得5%自身生命上限的护盾，每人每回合最多触发5次；\n普攻/绝招后，给攻击最高的友方额外附加1层{0}，持续2回合',
    ability: { tid: 314010174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 314010174, type_des: 9, show_name: 6503104, skill_icon: 'mastery_skill_purple_02.png', text: 604400004, detail_text: 0, feature: [22] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '314010175',
    name: '冥幕微光',
    type: 'Mastery',
    description: '{0}一场战斗最多触发4次，{0}可以恢复友方100%最大生命值和1000能量；\n释放终结技时，额外恢复我方全体3%最大生命',
    ability: { tid: 314010175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 314010175, type_des: 9, show_name: 6503105, skill_icon: 'mastery_skill_purple_03.png', text: 604400005, detail_text: 0, feature: [56] },
    effectType: 'heal',
    targetType: 'all-allies',
  }),
];

export const RULES = [
  {
    skillId: '2104010113',
    kind: 'h1040101-ultimate',
    requires: ['对敌方前排造成127%魔法伤害'],
    evidence: '对敌方前排造成127%魔法伤害，并给己方全体施加【魔能】，持续2回合',
    config: {},
  },
  {
    skillId: '2104010123',
    kind: 'h1040101-domain',
    requires: ['展开1层【魔能领域】', '领域内我方全体立刻回复自身10%的最大生命并额外提升10%攻击力，持续2回合'],
    evidence: '消耗3点天极值，造成敌方全体130%法术伤害，展开1层【魔能领域】；领域内我方全体立刻回复10%最大生命+10%攻击力持续2回合，并按回合开始/普攻绝招/首终结技/受击获取【魔能】',
    config: { rounds: 2 },
  },
  {
    skillId: '4104010161',
    kind: 'h1040101-awakening-1',
    requires: ['的所有加成系数提升至8%，最多叠加至8层'],
    evidence: '【魔能】的所有加成系数提升至8%，最多叠加至8层；达到8层提供【黯蚀】持续2回合；每新获得2层【魔能】回复15%最大生命值，溢出转护盾',
    config: {},
  },
  {
    skillId: '4104010162',
    kind: 'h1040101-coffin-guard',
    requires: ['弥撒在场时，任意友方受到致命伤害'],
    evidence: '弥撒在场时，任意友方受到致命伤害，对其施放【魔棺守护】，整场战斗最多触发3次',
    config: { maxUses: 3 },
  },
  {
    skillId: '4104010163',
    kind: 'h1040101-awakening-3',
    requires: ['开场使敌方全体造成的所有伤害降低30%，持续1回合'],
    evidence: '开场使敌方全体造成的所有伤害降低30%，持续1回合；友方处于【魔能】状态释放终极技时，弥撒回复500点能量值，每回合最多回复4次',
    config: {},
  },
  {
    skillId: '314010171',
    kind: 'h1040101-mastery-1',
    requires: ['每回合开始时，使我方全体获得2层', '最终伤害减免提升5%'],
    evidence: '每回合开始时，使我方全体获得2层【魔能】；【魔能】会额外使拥有者无视防御提高20%；进入战斗后，最终伤害减免提升5%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '314010172',
    kind: 'h1040101-mastery-2',
    requires: ['我方任意冒险者受到普攻后，获得1层', '最大生命值增幅提升5%'],
    evidence: '每回合首次释放终结技后降低敌方随机一人1点天极值；我方任意冒险者受到普攻后，获得1层【魔能】，每人每回合最多触发3次；进入战斗后，最大生命值增幅提升5%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '314010173',
    kind: 'h1040101-mastery-3',
    requires: ['我方所有冒险者天极技额外对敌方前排造成2%自身生命上限', '我方全体造成的所有真实伤提升至原伤害的115%'],
    evidence: '我方所有冒险者天极技额外对敌方前排造成2%自身生命上限*【魔能】层数的真实伤害，最多16%；我方全体造成的所有真实伤提升至原伤害的115%；异常状态命中和抗性+10%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '314010174',
    kind: 'h1040101-mastery-4',
    requires: ['我方任意冒险者受到普攻后，获得5%自身生命上限的护盾'],
    evidence: '每回合普攻/绝招行动后额外获得1点天极值；我方任意冒险者受到普攻后，获得5%自身生命上限的护盾，每人每回合最多触发5次；普攻/绝招后，给攻击最高的友方额外附加1层【魔能】，持续2回合',
    config: { replaceTriggers: true },
  },
  {
    skillId: '314010175',
    kind: 'h1040101-mastery-5',
    requires: ['一场战斗最多触发4次', '额外恢复我方全体3%最大生命'],
    evidence: '【魔棺守护】一场战斗最多触发4次，【魔棺守护】可以恢复友方100%最大生命值和1000能量；释放终结技时，额外恢复我方全体3%最大生命',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h1040101-ultimate': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id) return false;
      if (Number(payload?.skill?.id) !== 2104010113) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      for (const ally of livingTeam(state, unit.team)) {
        grantMagicEnergy(unit, ally, 1, state, { actionId, reason: 'h1040101-ultimate' });
      }
      return null;
    }, {});
    return { ultimate: true };
  },

  'h1040101-domain': ({ unit, skill, rule }) => {
    const rounds = Number(rule.config?.rounds ?? 2);
    const openedBy = state => activeDomains(state, MAGIC_DOMAIN_NAME)
      .find(d => d.ownerId === unit.id) ?? null;

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.extra) return false;
      if (payload?.actor?.id !== unit.id) return false;
      if (String(payload?.skill?.id ?? '') !== String(skill.id)) return false;

      const existing = openedBy(state);
      if (existing) existing.roundsRemaining = Math.max(existing.roundsRemaining, rounds);
      else openDomain(state, { name: MAGIC_DOMAIN_NAME, ownerId: unit.id, team: unit.team, rounds });

      const events = state?.events;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      if (Array.isArray(events)) {
        events.push({
          kind: 'proprietary-domain',
          aimId: unit.id,
          name: MAGIC_DOMAIN_NAME,
          rounds,
          delta: 1,
          reason: 'cast',
        });
      }

      for (const ally of livingTeam(state, unit.team)) {
        const healAmount = Math.floor(ally.maxHp * 0.1);
        const oldHp = Math.max(0, Number(ally.hp) || 0);
        const newHp = Math.min(ally.maxHp, oldHp + healAmount);
        const actualHeal = newHp - oldHp;
        if (actualHeal > 0) {
          ally.hp = newHp;
          ally.healsReceived = (Number(ally.healsReceived) || 0) + actualHeal;
          if (Array.isArray(events)) {
            events.push({
              kind: 'effect',
              id: actionId,
              type: 'heal',
              actor: unit.id,
              target: ally.id,
              value: actualHeal,
              actualHeal,
              oldHp,
              newHp,
              overheal: false,
            });
          }
        }
        ally.buffs ??= [];
        upsertModifier(ally.buffs, {
          id: 'h1040101-domain-atk',
          statType: 'attack-percent',
          magnitude: 0.1,
          durationType: 'timed',
          duration: rounds,
          remainingRounds: rounds,
          source: unit.id,
          sourceSkill: String(skill.id),
        }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round) || null });
        if (Array.isArray(events)) {
          events.push({
            kind: 'effect',
            type: 'stat-modifier',
            id: actionId,
            actor: unit.id,
            target: ally.id,
            statType: 'attack-percent',
            magnitude: 0.1,
            duration: rounds,
            remainingRounds: rounds,
            reason: 'domain-opening',
          });
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (!openedBy(state)) return false;
      for (const ally of livingTeam(state, unit.team)) {
        grantMagicEnergy(unit, ally, 1, state, { reason: 'domain-round-start' });
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!openedBy(state)) return false;
      const acting = payload?.actor;
      if (!acting || acting.team !== unit.team) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      let count = 1;
      if (payload.actionType === 'ultimate') {
        const round = Number(state?.round ?? 1);
        const key = counterKey('h1040101-domain-first-ult', round, unit.id);
        if (readCounter(unit, key) === 0) {
          bumpCounter(unit, key, 1);
          count += 1;
        }
      }
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      for (const ally of livingTeam(state, unit.team)) {
        grantMagicEnergy(unit, ally, count, state, { actionId, reason: 'domain-action' });
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (!openedBy(state)) return false;
      const target = payload?.target;
      if (!target?.alive || target.team !== unit.team) return false;
      if (!['attack', 'ultimate', 'tianji'].includes(payload?.actionType)) return false;
      if (payload?.harm?.dodged || payload?.harm?.isStatusTick) return false;
      grantMagicEnergy(unit, target, 1, state, {
        actionId: payload?.actionId ?? state?.currentActionId ?? 0,
        reason: 'domain-damage-taken',
      });
      return null;
    }, {});

    return { name: MAGIC_DOMAIN_NAME, rounds };
  },

  'h1040101-awakening-1': ({ unit }) => {
    // 黯蚀: 释放终结技后移除
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actionType !== 'ultimate') return false;
      const actor = payload?.actor;
      if (!actor || actor.team !== unit.team) return false;
      removeModifierById(actor.buffs, ANSHI_CRIT_ID, unit.id);
      return null;
    }, {});
    return { awakening: 1 };
  },

  'h1040101-coffin-guard': ({ unit, state }) => {
    const misaProp = proprietaryOf(unit);
    misaProp.h1040101CoffinUses = 0;

    for (const ally of livingTeam(state, unit.team)) {
      const ap = proprietaryOf(ally);
      const prevGuard = ap.fatalGuard;
      ap.fatalGuard = (victim, ctx) => {
        const limit = hasMastery5(unit) ? 4 : 3;
        if (unit.alive && misaProp.h1040101CoffinUses < limit && !ap.h1040101InCoffin) {
          misaProp.h1040101CoffinUses += 1;
          const fullRecover = hasMastery5(unit);
          const hp = Math.max(1, Math.floor(effectiveMaxHp(victim) * (fullRecover ? 1.0 : 0.5)));
          if (fullRecover) {
            victim.energy = 1000;
          }
          victim.debuffs ??= [];
          upsertModifier(victim.debuffs, {
            id: COFFIN_DEBUFF_ID,
            type: 'atonement-coffin',
            statusType: 'atonement-coffin',
            dispellable: false,
            preventAction: true,
            blockEnergyGain: true,
            durationType: 'timed',
            duration: 1,
            remainingRounds: 1,
            source: unit.id,
            sourceSkill: '4104010162',
          }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
          victim.buffs ??= [];
          upsertModifier(victim.buffs, {
            id: COFFIN_IMMUNE_ID,
            statType: 'damage-reduction',
            magnitude: 1.0,
            dispellable: false,
            durationType: 'timed',
            duration: 1,
            remainingRounds: 1,
            source: unit.id,
            sourceSkill: '4104010162',
          }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
          ap.h1040101InCoffin = true;
          ap.h1040101CoffinSetStealth = !ap.stealth;
          ap.stealth = true;
          if (Array.isArray(ctx?.events)) {
            ctx.events.push({
              kind: 'heal',
              type: 'heal',
              id: ctx.actionId ?? 0,
              srcId: unit.id,
              aimId: victim.id,
              actor: unit.id,
              target: victim.id,
              value: hp,
              actualHeal: hp,
              oldHp: 0,
              hp,
              newHp: hp,
              reason: 'h1040101-coffin-guard',
            });
          }
          return { survived: true, hp };
        }
        return typeof prevGuard === 'function' ? prevGuard(victim, ctx) : null;
      };
    }

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      for (const ally of hookState?.allUnits ?? []) {
        if (ally.team !== unit.team || !ally.proprietary?.h1040101InCoffin) continue;
        const stillCoffined = ally.debuffs?.some(d => d.id === COFFIN_DEBUFF_ID && (d.remainingRounds ?? 0) > 1);
        if (!stillCoffined) {
          ally.proprietary.h1040101InCoffin = false;
          if (ally.proprietary.h1040101CoffinSetStealth) {
            ally.proprietary.stealth = false;
            ally.proprietary.h1040101CoffinSetStealth = false;
          }
        }
      }
      return null;
    }, {});

    return { coffinGuard: true };
  },

  'h1040101-awakening-3': ({ unit, state }) => {
    for (const enemy of livingEnemies(state, unit.team)) {
      enemy.debuffs ??= [];
      upsertModifier(enemy.debuffs, {
        id: 'h1040101-a3-open-dmg-down',
        statType: 'damage-bonus',
        magnitude: -0.30,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '4104010163',
      }, { maxStacks: 1, stacksToAdd: 1, round: 1 });
    }

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!unit.alive) return false;
      if (payload?.actionType !== 'ultimate') return false;
      const actor = payload?.actor;
      if (!actor || actor.team !== unit.team) return false;
      if (layerValue(actor, MAGIC_ENERGY_LAYER) <= 0) return false;
      const round = Number(hookState?.round ?? 1);
      const key = counterKey('h1040101-a3-ult-energy', round, unit.id);
      if (readCounter(unit, key) >= 4) return false;
      bumpCounter(unit, key, 1);
      grantEnergy(unit, 500);
      return null;
    }, {});
    return { awakening: 3 };
  },

  'h1040101-mastery-1': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h1040101-m1-dr',
      statType: 'damage-reduction',
      magnitude: 0.05,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '314010171',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (!unit.alive) return false;
      for (const ally of livingTeam(state, unit.team)) {
        grantMagicEnergy(unit, ally, 2, state, { reason: 'h1040101-m1-round-start' });
      }
      return null;
    }, {});
    return { mastery: 1 };
  },

  'h1040101-mastery-2': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h1040101-m2-hp',
      statType: 'max-hp-percent',
      magnitude: 0.05,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '314010172',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (!unit.alive) return false;
      if (payload?.actionType !== 'attack') return false;
      if (payload?.harm?.dodged || payload?.harm?.isStatusTick) return false;
      const target = payload?.target;
      if (!target?.alive || target.team !== unit.team) return false;
      const round = Number(state?.round ?? 1);
      const key = counterKey('h1040101-m2-hit-magic', round, target.id);
      if (readCounter(unit, key) >= 3) return false;
      bumpCounter(unit, key, 1);
      grantMagicEnergy(unit, target, 1, state, {
        actionId: payload?.actionId ?? state?.currentActionId ?? 0,
        reason: 'h1040101-m2-hit',
      });
      return null;
    }, {});
    return { mastery: 2 };
  },

  'h1040101-mastery-3': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h1040101-m3-status',
      statModifiers: { 'status-hit': 0.10, 'status-resist': 0.10 },
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '314010173',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive) return false;
      if (payload?.actionType !== 'tianji') return false;
      const actor = payload?.actor;
      if (!actor?.alive || actor.team !== unit.team) return false;
      const layers = layerValue(actor, MAGIC_ENERGY_LAYER);
      const ratio = Math.min(0.16, 0.02 * layers);
      if (!(ratio > 0)) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const dmg = Math.floor(effectiveMaxHp(actor) * ratio * 1.15);
      for (const enemy of enemyPriorityFrontRow(state, unit.team)) {
        dealBonusDamage(actor, enemy, dmg, state, {
          actionId,
          isTrueDamage: true,
          prompt: PROMPT.HARM_REAL,
        });
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, state) => {
      if (!unit.alive) return false;
      const actor = payload?.actor;
      const target = payload?.target;
      const harm = payload?.harm;
      if (!actor || actor.team !== unit.team || !target?.alive || !harm) return false;
      if (harm.prompt !== PROMPT.HARM_REAL || harm.isStatusTick) return false;
      const bonus = Math.floor(Number(harm.value || 0) * 0.15);
      if (!(bonus > 0)) return false;
      dealBonusDamage(actor, target, bonus, state, {
        actionId: payload?.actionId ?? state?.currentActionId ?? 0,
        isTrueDamage: true,
        prompt: PROMPT.HARM_REAL,
      });
      return null;
    }, {});
    return { mastery: 3 };
  },

  'h1040101-mastery-4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (!unit.alive) return false;
      if (payload?.actionType !== 'attack') return false;
      if (payload?.harm?.dodged || payload?.harm?.isStatusTick) return false;
      const target = payload?.target;
      if (!target?.alive || target.team !== unit.team) return false;
      const round = Number(state?.round ?? 1);
      const key = counterKey('h1040101-m4-hit-shield', round, target.id);
      if (readCounter(unit, key) >= 5) return false;
      bumpCounter(unit, key, 1);
      grantShield(target, effectiveMaxHp(target) * 0.05, state, {
        actionId: payload?.actionId ?? state?.currentActionId ?? 0,
      });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      const highest = pickHighestAttack(livingTeam(state, unit.team), 1)[0];
      if (highest) {
        grantMagicEnergy(unit, highest, 1, state, {
          actionId: payload?.actionId ?? state?.currentActionId ?? 0,
          reason: 'h1040101-m4-action',
        });
      }
      return null;
    }, {});
    return { mastery: 4 };
  },

  'h1040101-mastery-5': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id) return false;
      if (payload?.actionType !== 'ultimate') return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      for (const ally of livingTeam(state, unit.team)) {
        healUnit(unit, ally, effectiveMaxHp(ally) * 0.03, state, { actionId });
      }
      return null;
    }, {});
    return { mastery: 5 };
  },
};
