/**
 * Hero 4040101 — 伊比利斯 (Iblis, Quality 60 UR)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (23 【光之虚弱】, 57 【光暗之虚弱】, 25 【天界神剑】,
 * 26 【光与暗的主宰】).
 */

import {
  PROPRIETARY_HOOKS,
  addLayer,
  consumeLayers,
  dealBonusDamage,
  reportTriggeredHits,
  effectiveAttack,
  grantEnergy,
  hasModifier,
  hasSkill,
  layerValue,
  livingEnemies,
  makeCatalogSkill,
  modifierStacksById,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 4040101;
export const HERO_NAME = '伊比利斯';

const WEAKNESS_ID = 'h4040101-weakness';
const WEAKNESS_VULN_ID = 'h4040101-light-dark-vuln';
const FRONT_CRIT_ID = 'h4040101-tianji-front-crit';
const LORD_BUFF_ID = 'h4040101-lord-light-dark';
const LORD_CRIT_ID = 'h4040101-lord-crit-temp';
const SWORD_LAYER = 'h4040101-celestial-sword';
const A2_CRIT_DMG_ID = 'h4040101-a2-sword-cdmg';
const A3_ALLY_DMG_ID = 'h4040101-a3-ally-dmg';
const A3_ALLY_CDMG_ID = 'h4040101-a3-ally-cdmg';

function weaknessStacks(target, ownerId) {
  if (!target?.debuffs?.length) return 0;
  return target.debuffs
    .filter(entry => entry.id === WEAKNESS_ID && entry.source === ownerId)
    .reduce((sum, entry) => sum + Math.max(1, Number(entry.stacks ?? 1)), 0);
}

function anyWeaknessStacks(target) {
  return modifierStacksById(target?.debuffs, WEAKNESS_ID);
}

function recordWeakness(unit, target, state) {
  if (!target?.alive) return;
  target.debuffs ??= [];
  const round = state?.round ?? null;
  // 2404010113 catalog effect already applies -5% damage-bonus (max 10 stacks).
  // Track stack count cleanly via WEAKNESS_ID and apply the Awakening 1 +5% damage taken upgrade.
  upsertModifier(target.debuffs, {
    id: WEAKNESS_ID,
    type: 'light-weakness',
    dispellable: false,
    durationType: 'permanent',
    source: unit.id,
    sourceSkill: '2404010113',
  }, { maxStacks: 10, stacksToAdd: 1, round });

  if (hasSkill(unit, '4404010161')) {
    upsertModifier(target.debuffs, {
      id: WEAKNESS_VULN_ID,
      statType: 'damage-reduction',
      magnitude: -0.05,
      dispellable: false,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '4404010161',
    }, { maxStacks: 10, stacksToAdd: 1, round });
  }
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2404010113',
    name: '启示降临',
    type: 'Ultimate',
    description: '对敌方前排造成127%物理伤害，附加1层{0}，持续到战斗结束',
    ability: { tid: 2404010113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2404010113, type_des: 3, show_name: 602501191, skill_icon: 'Icon_Skill_PaKe_S1.png', text: 601501100, detail_text: 0, feature: [23] },
    effectType: 'damage',
    targetType: 'priority-enemy-row',
    energyCost: 1000,
    effects: [
      {
        targetGroup: 'hit',
        target: { targetType: 'priority-enemy-row' },
        effect: { type: 'damage', damageType: 'physical', multiplier: 1.27, canCrit: true },
        duration: { durationType: 'instant', rounds: 0 },
        chance: 1,
      },
      {
        targetGroup: 'hit',
        target: { targetType: 'priority-enemy-row' },
        effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: -0.05, isPercentage: true, maxStacks: 10 },
        duration: { durationType: 'permanent', rounds: 0 },
        chance: 1,
      },
    ],
    notes: 'Original feature 23, text 609000023. Preserves S12q-verified primary damage and permanent -5% damage-bonus stack (max 10).',
  }),
  makeCatalogSkill({
    id: '2404010123',
    name: '极·耀影君临',
    type: 'Ultimate',
    description: '消耗3点天极值，造成敌方全体130%物理伤害，本次攻击对前排额外提高80%的最终暴击率，并召唤5把{0}悬浮在身后，同时自身进入{1}状态，持续2回合',
    ability: { tid: 2404010123, type: 2, dmg_type: 3, effect_type: 1, run_type: 5 },
    abilityDes: { tid: 2404010123, type_des: 3, show_name: 602501193, skill_icon: 'Icon_Skill_ailixisi3.png', text: 601501102, detail_text: 0, feature: [25, 26] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 0,
    effects: [{
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 1.3, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '4404010161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '终结技附加的{0}提升为{1}，持续到战斗结束\n\n{1}：最终伤害降低5%、受到最终伤害增加5%，最多叠加10层',
    ability: { tid: 4404010161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4404010161, type_des: 4, show_name: 602501177, skill_icon: 'Icon_Skill_juexing.png', text: 601503168, detail_text: 0, feature: [23, 57] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4404010162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每次触发天界神剑的攻击，恢复自己100点能量值，并提升10%暴击伤害，持续到战斗结束，最多可叠加10层',
    ability: { tid: 4404010162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4404010162, type_des: 4, show_name: 602501178, skill_icon: 'Icon_Skill_juexing.png', text: 601503169, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4404010163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '队友对处于{0}状态的敌人，最终伤害增加10%。若该敌人{0}层数达到5层及以上，附加50%暴击伤害',
    ability: { tid: 4404010163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4404010163, type_des: 4, show_name: 602501179, skill_icon: 'Icon_Skill_juexing.png', text: 601503170, detail_text: 0, feature: [57] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
];

export const RULES = [
  {
    skillId: '2404010113',
    kind: 'h4040101-ultimate',
    requires: ['对敌方前排造成127%物理伤害'],
    evidence: '对敌方前排造成127%物理伤害，附加1层【光之虚弱】（觉醒1升级为【光暗之虚弱】：受到最终伤害增加5%）',
    config: {},
  },
  {
    skillId: '2404010123',
    kind: 'h4040101-tianji',
    requires: ['消耗3点天极值，造成敌方全体130%物理伤害', '本次攻击对前排额外提高80%的最终暴击率'],
    evidence: '消耗3点天极值，造成敌方全体130%物理伤害，对前排额外+80%最终暴击率，召唤5把【天界神剑】，自身进入【光与暗的主宰】持续2回合',
    config: {},
  },
  {
    skillId: '4404010161',
    kind: 'h4040101-awakening-1',
    requires: ['最终伤害降低5%、受到最终伤害增加5%，最多叠加10层'],
    evidence: '终结技附加的【光之虚弱】提升为【光暗之虚弱】，持续到战斗结束',
    config: {},
  },
  {
    skillId: '4404010162',
    kind: 'h4040101-awakening-2',
    requires: ['每次触发天界神剑的攻击，恢复自己100点能量值'],
    evidence: '每次触发天界神剑的攻击，恢复自己100点能量值，并提升10%暴击伤害，持续到战斗结束，最多可叠加10层',
    config: {},
  },
  {
    skillId: '4404010163',
    kind: 'h4040101-awakening-3',
    requires: ['最终伤害增加10%', '层数达到5层及以上，附加50%暴击伤害'],
    evidence: '队友对处于【光暗之虚弱】状态的敌人，最终伤害增加10%。若层数>=5，附加50%暴击伤害',
    config: {},
  },
];

export const HANDLERS = {
  'h4040101-ultimate': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || Number(payload?.skill?.id) !== 2404010113) return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const targets = livingEnemies(state, unit.team).filter(e => targetIds.size ? targetIds.has(e.id) : true);
      for (const target of targets) {
        recordWeakness(unit, target, state);
      }
      return null;
    }, {});
    return { ultimate: '启示降临' };
  },

  'h4040101-tianji': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id) return false;
      const round = state?.round ?? null;
      if (payload?.actionType === 'tianji' && Number(payload?.skill?.id) === 2404010123) {
        unit.buffs ??= [];
        upsertModifier(unit.buffs, {
          id: FRONT_CRIT_ID,
          statType: 'crit-rate',
          statScope: 'enemy-front',
          magnitude: 0.80,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '2404010123',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }
      // 【光与暗的主宰】: 攻击处于【光之虚弱】的敌人时，最终暴击提升100%
      if (hasModifier(unit.buffs, LORD_BUFF_ID)) {
        const targets = typeof payload?.resolveTargets === 'function' ? payload.resolveTargets() : [];
        if (targets.some(t => t?.alive && t.team !== unit.team && anyWeaknessStacks(t) > 0)) {
          unit.buffs ??= [];
          upsertModifier(unit.buffs, {
            id: LORD_CRIT_ID,
            statType: 'crit-rate',
            magnitude: 1.0,
            durationType: 'timed',
            duration: 1,
            remainingRounds: 1,
            source: unit.id,
            sourceSkill: '2404010123',
          }, { maxStacks: 1, stacksToAdd: 1, round });
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id === unit.id) {
        removeModifierById(unit.buffs, FRONT_CRIT_ID, unit.id);
        removeModifierById(unit.buffs, LORD_CRIT_ID, unit.id);
      }
      const round = state?.round ?? null;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;

      // Cast 极·耀影君临: summon 5 【天界神剑】 and enter 【光与暗的主宰】 for 2 rounds
      if (payload?.actor?.id === unit.id && Number(payload?.skill?.id) === 2404010123) {
        addLayer(unit, SWORD_LAYER, 5);
        unit.buffs ??= [];
        upsertModifier(unit.buffs, {
          id: LORD_BUFF_ID,
          type: 'lord-light-dark',
          dispellable: true,
          durationType: 'timed',
          duration: 2,
          remainingRounds: 2,
          source: unit.id,
          sourceSkill: '2404010123',
        }, { maxStacks: 1, stacksToAdd: 1, round });
        return null;
      }

      // 【天界神剑】: 任意友方发动普攻/绝招时，发出1把神剑跟随攻击造成100%物理伤害
      if (!unit.alive || payload?.actor?.team !== unit.team) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      if (layerValue(unit, SWORD_LAYER) <= 0) return false;

      const enemies = livingEnemies(state, unit.team);
      if (!enemies.length) return false;
      const targetIds = state?.actionContext?.targetIds ?? [];
      const primary = enemies.find(e => targetIds.includes(e.id)) ?? enemies[0];
      if (!primary?.alive) return false;

      consumeLayers(unit, SWORD_LAYER, 1);

      const applyLordCrit = hasModifier(unit.buffs, LORD_BUFF_ID) && anyWeaknessStacks(primary) > 0;
      if (applyLordCrit) {
        unit.buffs ??= [];
        upsertModifier(unit.buffs, {
          id: LORD_CRIT_ID,
          statType: 'crit-rate',
          magnitude: 1.0,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '2404010123',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }

      const start = state.events?.length;
      dealBonusDamage(unit, primary, effectiveAttack(unit) * 1.0, state, {
        actionId,
        isTrueDamage: false,
        canCrit: true,
        isStatusTick: false,
      });

      reportTriggeredHits(state, unit, start, 6404010101);
      if (applyLordCrit) {
        removeModifierById(unit.buffs, LORD_CRIT_ID, unit.id);
      }

      // 4404010162: 每次触发天界神剑的攻击，恢复自己100点能量值，并提升10%暴击伤害，持续到战斗结束，最多可叠加10层
      if (hasSkill(unit, '4404010162') && unit.alive) {
        grantEnergy(unit, 100);
        unit.buffs ??= [];
        upsertModifier(unit.buffs, {
          id: A2_CRIT_DMG_ID,
          statType: 'crit-damage',
          magnitude: 0.10,
          durationType: 'permanent',
          source: unit.id,
          sourceSkill: '4404010162',
        }, { maxStacks: 10, stacksToAdd: 1, round });
      }
      return null;
    }, {});

    return { tianji: '极·耀影君临' };
  },

  'h4040101-awakening-1': () => ({ awakening: 1 }),
  'h4040101-awakening-2': () => ({ awakening: 2 }),

  'h4040101-awakening-3': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      const actor = payload?.actor;
      if (!unit.alive || !actor?.alive || actor.team !== unit.team) return false;
      const targets = typeof payload?.resolveTargets === 'function' ? payload.resolveTargets() : [];
      const maxStacks = targets.reduce((best, t) => {
        if (!t?.alive || t.team === unit.team) return best;
        return Math.max(best, weaknessStacks(t, unit.id));
      }, 0);
      if (maxStacks <= 0) return false;
      const round = state?.round ?? null;
      actor.buffs ??= [];
      upsertModifier(actor.buffs, {
        id: A3_ALLY_DMG_ID,
        statType: 'damage-bonus',
        magnitude: 0.10,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '4404010163',
      }, { maxStacks: 1, stacksToAdd: 1, round });
      if (maxStacks >= 5) {
        upsertModifier(actor.buffs, {
          id: A3_ALLY_CDMG_ID,
          statType: 'crit-damage',
          magnitude: 0.50,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '4404010163',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      const actor = payload?.actor;
      if (!actor?.buffs?.length) return false;
      removeModifierById(actor.buffs, A3_ALLY_DMG_ID, unit.id);
      removeModifierById(actor.buffs, A3_ALLY_CDMG_ID, unit.id);
      return null;
    }, {});

    return { awakening: 3 };
  },
};
