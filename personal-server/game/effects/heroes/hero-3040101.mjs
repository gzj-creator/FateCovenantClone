/**
 * Hero 3040101 — 伊娃 (Eva, Quality 60 UR Assault)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (148 【灵犀协狩】, 149 【怒势】, 150 【共熠】, 151 【结晶盾】, 152 【撕裂】, 153 【水晶体】).
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  addLayer,
  bumpCounter,
  consumeLayers,
  counterKey,
  dealBonusDamage,
  reportTriggeredHits,
  destroyShield,
  effectiveAttack,
  effectiveMaxHp,
  enemyPriorityBackRow,
  grantShield,
  hasModifier,
  hasSkill,
  healUnit,
  layerValue,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  modifierStacksById,
  pickRandom,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  reviveUnit,
  setLayer,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 3040101;
export const HERO_NAME = '伊娃';

const LION_LAYER = '灵犀协狩';
const NUSHI_LAYER = '怒势';
const GONGYI_LAYER = '共熠';
const GONGYI_BUFF_ID = 'h3040101-gongyi-stats';
const REND_ID = 'h3040101-rend';
const CRYSTAL_CRIT_ID = 'h3040101-crystal-crit';
const REVIVE_TJ_BUFF_ID = 'h3040101-revive-tj-bonus';
const M4_NEXT_HIT_DR_ID = 'h3040101-m4-next-hit-dr';
const LION_TEMP_BUFF_ID = 'h3040101-lion-temp';

function hasAwakening2(unit) {
  return hasSkill(unit, '4304010162');
}

function hasAwakening3(unit) {
  return hasSkill(unit, '4304010163');
}

function hasMastery1(unit) {
  return hasSkill(unit, '334010171');
}

function hasMastery2(unit) {
  return hasSkill(unit, '334010172');
}

function hasMastery4(unit) {
  return hasSkill(unit, '334010174');
}

function hasMastery5(unit) {
  return hasSkill(unit, '334010175');
}

function nushiPerLayer() {
  return [
    { statType: 'crit-rate', magnitude: 0.05 },
    { statType: 'crit-damage', magnitude: 0.20 },
  ];
}

function addNushi(eva, count, state) {
  if (!eva?.alive || !(count > 0)) return 0;
  const before = layerValue(eva, NUSHI_LAYER);
  const after = addLayer(eva, NUSHI_LAYER, count, { max: 10, perLayer: nushiPerLayer() });
  const delta = after - before;
  if (delta > 0 && Array.isArray(state?.events)) {
    state.events.push({
      kind: 'proprietary-layer',
      aimId: eva.id,
      name: NUSHI_LAYER,
      value: after,
      delta,
      reason: 'h3040101-nushi',
    });
  }
  return delta;
}

function syncGongyiBuff(eva, holder, state) {
  const stacks = layerValue(holder, GONGYI_LAYER);
  if (!(stacks > 0)) return;
  const a2 = hasAwakening2(eva);
  const dmgBonus = a2 ? 0.30 + 0.10 * (stacks - 1) : 0.20 + 0.05 * (stacks - 1);
  const dmgRed = a2 ? 0.18 + 0.06 * (stacks - 1) : 0.12 + 0.03 * (stacks - 1);
  holder.buffs ??= [];
  upsertModifier(holder.buffs, {
    id: GONGYI_BUFF_ID,
    statModifiers: { 'damage-bonus': dmgBonus, 'damage-reduction': dmgRed },
    dispellable: false,
    durationType: 'permanent',
    source: eva.id,
    sourceSkill: '2304010123',
  }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
}

function addGongyi(eva, holder, count, state) {
  if (!holder?.alive || !(count > 0)) return 0;
  const before = layerValue(holder, GONGYI_LAYER);
  const after = addLayer(holder, GONGYI_LAYER, count, { max: 10 });
  syncGongyiBuff(eva, holder, state);
  const delta = after - before;
  if (delta > 0 && Array.isArray(state?.events)) {
    state.events.push({
      kind: 'proprietary-layer',
      aimId: holder.id,
      name: GONGYI_LAYER,
      value: after,
      delta,
      reason: 'h3040101-gongyi',
    });
  }
  return delta;
}

function addLionLayers(eva, count, state) {
  if (!eva?.alive || !(count > 0)) return 0;
  const before = layerValue(eva, LION_LAYER);
  const after = addLayer(eva, LION_LAYER, count, { max: 10 });
  const delta = after - before;
  if (delta > 0 && Array.isArray(state?.events)) {
    state.events.push({
      kind: 'proprietary-layer',
      aimId: eva.id,
      name: LION_LAYER,
      value: after,
      delta,
      reason: 'h3040101-lion',
    });
  }
  return delta;
}

function applyRend(eva, target, stacks, state) {
  if (!target?.alive || !(stacks > 0)) return;
  target.debuffs ??= [];
  upsertModifier(target.debuffs, {
    id: REND_ID,
    type: REND_ID,
    statType: 'damage-reduction',
    magnitude: -0.05,
    durationType: 'timed',
    duration: 3,
    remainingRounds: 3,
    source: eva.id,
    sourceSkill: '2304010123',
  }, { maxStacks: 10, stacksToAdd: stacks, round: Number(state?.round ?? 1) });
}

function applyCrystalShieldToTeam(eva, state, actionId = 0) {
  const ratio = hasMastery2(eva) ? 0.40 : 0.20;
  const shieldAmt = effectiveMaxHp(eva) * ratio;
  const round = Number(state?.round ?? 1);
  for (const ally of livingTeam(state, eva.team)) {
    grantShield(ally, shieldAmt, state, { actionId, rounds: 2 });
    if (hasMastery1(eva)) {
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: CRYSTAL_CRIT_ID,
        statType: 'crit-damage',
        magnitude: 0.40,
        durationType: 'timed',
        duration: 2,
        remainingRounds: 2,
        source: eva.id,
        sourceSkill: '334010171',
      }, { maxStacks: 1, stacksToAdd: 1, round });
    }
  }
}

function executeLionPursuit(eva, state, { consumeLayer = true, actionId = 0 } = {}) {
  if (!eva?.alive) return false;
  if (consumeLayer) {
    if (layerValue(eva, LION_LAYER) <= 0) return false;
    consumeLayers(eva, LION_LAYER, 1);
  }

  const enemies = livingEnemies(state, eva.team);
  if (!enemies.length) return false;

  // Mastery 4 (334010174): 追击造成伤害前摧毁敌方全体目标8%护盾并均摊给我方全体
  if (hasMastery4(eva)) {
    let totalDestroyed = 0;
    for (const enemy of enemies) {
      totalDestroyed += destroyShield(enemy, 0.08, {
        events: state?.events,
        sourceId: eva.id,
        actionId,
      });
    }
    if (totalDestroyed > 0) {
      const allies = livingTeam(state, eva.team);
      const share = Math.floor(totalDestroyed / Math.max(1, allies.length));
      if (share > 0) {
        for (const ally of allies) {
          grantShield(ally, share, state, { actionId, applyShieldBonus: false });
        }
      }
    }
  }

  const a3 = hasAwakening3(eva);
  const m5 = hasMastery5(eva);
  const targets = m5 ? enemies : pickRandom(enemies, 3, state);
  const baseMult = a3 ? 1.0 : 0.50;
  const extraDmgBonus = (a3 ? 0.25 : 0) + (m5 ? 0.40 : 0);
  const extraCritRate = (a3 ? 0.30 : 0) + (m5 ? 0.40 : 0);

  if (extraDmgBonus > 0 || extraCritRate > 0) {
    eva.buffs ??= [];
    upsertModifier(eva.buffs, {
      id: LION_TEMP_BUFF_ID,
      statModifiers: {
        'damage-bonus': extraDmgBonus,
        'crit-rate': extraCritRate,
      },
      durationType: 'timed',
      duration: 1,
      remainingRounds: 1,
      source: eva.id,
      sourceSkill: '2304010113',
    }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
  }

  const rawAtk = effectiveAttack(eva) * baseMult * (1 + extraDmgBonus);
  const start = state.events?.length;
  for (const target of targets) {
    if (!target.alive) continue;
    dealBonusDamage(eva, target, rawAtk, state, { actionId, canCrit: true });
    if (target.alive) applyRend(eva, target, 1, state);
  }
  reportTriggeredHits(state, eva, start, 6304010101);
  removeModifierById(eva.buffs, LION_TEMP_BUFF_ID, eva.id);

  const ep = proprietaryOf(eva);
  ep.h3040101LionPursuitCount = Number(ep.h3040101LionPursuitCount || 0) + 1;
  if (ep.h3040101LionPursuitCount % 3 === 0) {
    addNushi(eva, 1, state);
  }

  // Awakening 3: 每次触发【灵犀协狩】时有35%概率额外恢复1层【灵犀协狩】
  if (a3) {
    const rand = typeof state?.random === 'function' ? state.random : Math.random;
    if (rand() < 0.35) {
      addLionLayers(eva, 1, state);
    }
  }
  return true;
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2304010113',
    name: '冥狮追猎',
    type: 'Ultimate',
    description: '对敌方全体造成83%法术伤害，自身获得5层{0}，且自身每拥有2层{1}额外获得1层{0}，并将自身的{1}共享给队友（队友拥有的层数最高不超过伊娃拥有的层数）',
    ability: { tid: 2304010113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2304010113, type_des: 3, show_name: 602501252, skill_icon: 'Icon_Skill_yiwa_n1.png', text: 601501109, detail_text: 0, feature: [148, 150] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit-enemies',
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 0.83, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '2304010123',
    name: '终末之章',
    type: 'Ultimate',
    description: '消耗3点天极值，对敌方后排造成180%法术伤害，自身每拥有2层【怒势】额外造成自身最大生命值5%的伤害（最高不超过25%），并为目标施加1层【撕裂】。\n释放天极技后自己获得1层【共熠】\n【怒势】：每触发3次【灵犀协狩】获得1层，每层提升5%最终暴击与20%暴击伤害，最多可叠加至10层，持续至战斗结束\n【撕裂】：每层降低目标5%所有伤害减免，且每回合受到自身5%最大生命值的伤害（不超过伊娃最大生命值的7.5%），持续3回合，最多可叠加至10层\n【共熠】：释放天极技后获得1层，获得20%最终伤害加成和12%最终伤害减免，每额外叠加1层提升5%最终伤害加成和3%最终伤害减免，最多可叠加至10层，持续至战斗结束',
    ability: { tid: 2304010123, type: 2, dmg_type: 3, effect_type: 1, run_type: 5 },
    abilityDes: { tid: 2304010123, type_des: 3, show_name: 602501253, skill_icon: 'Icon_Skill_yiwa_b5.png', text: 601501110, detail_text: 0, feature: [149, 152] },
    effectType: 'damage',
    targetType: 'priority-back-row',
    energyCost: 0,
    effects: [{
      target: { targetType: 'priority-back-row' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 1.8, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '4304010161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '受到致命伤害后复活（每场战斗触发1次），伊娃恢复75%生命值并立刻释放1次无消耗的天极技，每拥有1层{0}使本次天极技造成的伤害提升10%（最多提升100%）',
    ability: { tid: 4304010161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4304010161, type_des: 4, show_name: 602501259, skill_icon: 'Icon_Skill_juexing.png', text: 601503138, detail_text: 0, feature: [149] },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4304010162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '强化{0}效果：获得30%最终伤害加成和18%最终伤害减免，每额外叠加1层提升10%最终伤害加成和6%最终伤害减免，最多可叠加至10层，持续至战斗结束。\n伊娃每次释放天极技后使己方全体获得1层{1}',
    ability: { tid: 4304010162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4304010162, type_des: 4, show_name: 602501260, skill_icon: 'Icon_Skill_juexing.png', text: 601503139, detail_text: 0, feature: [150, 151] },
    effectType: 'shield',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4304010163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '回合开始时，若伊娃拥有至少1层【灵犀协狩】，则获得{0}效果，期间免疫3次控制，持续至回合结束；\n【灵犀协狩】获得强化，基础伤害提升至100%法术伤害，并附加25%最终伤害加成与30%最终暴击率，且每次触发【灵犀协狩】时有35%概率额外恢复1层【灵犀协狩】；\n伊娃复活后额外获得4层【灵犀协狩】，且每拥有1层【怒势】使额外释放的天极技造成的伤害提升20%（最多提升200%）',
    ability: { tid: 4304010163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4304010163, type_des: 4, show_name: 602501261, skill_icon: 'Icon_Skill_juexing.png', text: 601503140, detail_text: 0, feature: [153] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '334010171',
    name: '源初',
    type: 'Mastery',
    description: '进入战斗后，为我方全体施加{0}，{0}会额外使拥有者暴击伤害提高40%；\n进入战斗后，最终伤害加成提升5%',
    ability: { tid: 334010171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 334010171, type_des: 9, show_name: 6503988, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400301, detail_text: 0, feature: [151] },
    effectType: 'shield',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '334010172',
    name: '禁果',
    type: 'Mastery',
    description: '每回合首次释放终结技后降低敌方随机一人1点天极值；\n{0}护盾量提升100%；\n进入战斗后，攻击力增幅提升5%',
    ability: { tid: 334010172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 334010172, type_des: 9, show_name: 6503989, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400302, detail_text: 0, feature: [151] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '334010173',
    name: '狮袭',
    type: 'Mastery',
    description: '敌方冒险者阵亡时，立刻释放一次不消耗层数的{0}的追击，每回合最多触发1次；若本回合没有敌方冒险者阵亡，回合结束时，立刻释放一次不消耗层数的{0}的追击；\n进入战斗后，暴击率提升5%和暴击伤害加成提升10%',
    ability: { tid: 334010173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 334010173, type_des: 9, show_name: 6503990, skill_icon: 'mastery_skill_gold_01.png', text: 604400303, detail_text: 0, feature: [148] },
    effectType: 'damage',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '334010174',
    name: '创世',
    type: 'Mastery',
    description: '每回合普攻/绝招行动后额外获得1点天极值。\n{0}的追击造成伤害前摧毁敌方全体目标8%护盾并均摊给我方全体。\n普攻/绝招后，自身下一次受到伤害降低15%',
    ability: { tid: 334010174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 334010174, type_des: 9, show_name: 6503991, skill_icon: 'mastery_skill_gold_02.png', text: 604400304, detail_text: 0, feature: [148] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '334010175',
    name: '终末',
    type: 'Mastery',
    description: '{0}的追击强化：目标范围强化至敌方全体，附加40%最终伤害加成与40%最终暴击率；\n前3回合，受到最终伤害降低8%，第3回合结束时回复自身5%的最大生命值。',
    ability: { tid: 334010175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 334010175, type_des: 9, show_name: 6503992, skill_icon: 'mastery_skill_gold_03.png', text: 604400305, detail_text: 0, feature: [148] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
];

export const RULES = [
  {
    skillId: '2304010113',
    kind: 'h3040101-ultimate',
    requires: ['对敌方全体造成83%法术伤害，自身获得5层'],
    evidence: '冥狮追猎：全体83%法伤，获5层【灵犀协狩】（每2层【共熠】+1层），共享【共熠】给队友；队友普攻/绝招消耗1层触发狮子追击与【撕裂】、每3次追击+1层【怒势】',
    config: {},
  },
  {
    skillId: '2304010123',
    kind: 'h3040101-tianji',
    requires: ['对敌方后排造成180%法术伤害', '释放天极技后自己获得1层【共熠】'],
    evidence: '终末之章：后排180%法伤，每2层【怒势】附加5%最大生命伤害（上限25%）并施加【撕裂】；获得1层【共熠】与1层【怒势】；【撕裂】每回合造成持续伤害',
    config: {},
  },
  {
    skillId: '4304010161',
    kind: 'h3040101-awakening-1',
    requires: ['受到致命伤害后复活', '伊娃恢复75%生命值并立刻释放1次无消耗的天极技'],
    evidence: '受到致命伤害后复活（每场1次），恢复75%生命值并立刻释放1次无消耗天极技，按【怒势】层数增伤',
    config: {},
  },
  {
    skillId: '4304010162',
    kind: 'h3040101-awakening-2',
    requires: ['获得30%最终伤害加成和18%最终伤害减免', '伊娃每次释放天极技后使己方全体获得1层'],
    evidence: '强化【共熠】效果；伊娃每次释放天极技后为我方全体施加【结晶盾】',
    config: {},
  },
  {
    skillId: '4304010163',
    kind: 'h3040101-awakening-3',
    requires: ['若伊娃拥有至少1层【灵犀协狩】', '基础伤害提升至100%法术伤害'],
    evidence: '回合开始有【灵犀协狩】获【水晶体】免疫3次控制；强化【灵犀协狩】伤害/暴击/35%回复层数；复活+4层【灵犀协狩】及每层【怒势】+20%增伤',
    config: {},
  },
  {
    skillId: '334010171',
    kind: 'h3040101-mastery-1',
    requires: ['暴击伤害提高40%', '最终伤害加成提升5%'],
    evidence: '源初：进入战斗为我方全体施加【结晶盾】并+40%暴击伤害；自身最终伤害加成+5%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '334010172',
    kind: 'h3040101-mastery-2',
    requires: ['护盾量提升100%', '攻击力增幅提升5%'],
    evidence: '禁果：每回合首终结技降敌随机1人1天极值；【结晶盾】护盾量+100%；攻击力+5%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '334010173',
    kind: 'h3040101-mastery-3',
    requires: ['敌方冒险者阵亡时，立刻释放一次不消耗层数的', '暴击率提升5%和暴击伤害加成提升10%'],
    evidence: '狮袭：敌方阵亡时免费触发1次【灵犀协狩】追击（每回合限1次），无阵亡则回合结束免费触发1次；暴击率+5%暴伤+10%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '334010174',
    kind: 'h3040101-mastery-4',
    requires: ['的追击造成伤害前摧毁敌方全体目标8%护盾并均摊给我方全体'],
    evidence: '创世：每回合普攻/绝招行动后+1天极值；追击前摧毁敌方全体8%护盾均摊我方全体；普攻/绝招后下次受击减伤15%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '334010175',
    kind: 'h3040101-mastery-5',
    requires: ['目标范围强化至敌方全体，附加40%最终伤害加成与40%最终暴击率'],
    evidence: '终末：【灵犀协狩】追击强化为敌方全体+40%终伤+40%暴击；前3回合减伤8%，第3回合结束回5%最大生命',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h3040101-ultimate': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive) return false;
      const actor = payload?.actor;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;

      // 冥狮追猎: 获得5层【灵犀协狩】 + 每2层【共熠】+1层，并共享【共熠】给队友
      if (actor?.id === unit.id && Number(payload?.skill?.id) === 2304010113) {
        const gongyi = layerValue(unit, GONGYI_LAYER);
        addLionLayers(unit, 5 + Math.floor(gongyi / 2), state);
        if (gongyi > 0) {
          for (const ally of livingTeam(state, unit.team)) {
            if (ally.id === unit.id) continue;
            const current = layerValue(ally, GONGYI_LAYER);
            if (current < gongyi) {
              setLayer(ally, GONGYI_LAYER, gongyi, { max: 10 });
              syncGongyiBuff(unit, ally, state);
            }
          }
        }
        return null;
      }

      // 灵犀协狩: 己方单位每次普攻/绝招后消耗1层触发狮子追击
      if (actor && actor.team === unit.team && (payload?.actionType === 'attack' || payload?.actionType === 'ultimate')) {
        if (layerValue(unit, LION_LAYER) > 0) {
          executeLionPursuit(unit, state, { consumeLayer: true, actionId });
          return null;
        }
      }
      return false;
    }, {});
    return { ultimate: true };
  },

  'h3040101-tianji': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id) return false;
      if (Number(payload?.skill?.id) !== 2304010123) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const nushi = layerValue(unit, NUSHI_LAYER);
      const bonusHpRatio = Math.min(0.25, Math.floor(nushi / 2) * 0.05);
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      const targets = targetIds.size
        ? livingEnemies(state, unit.team).filter(e => targetIds.has(e.id))
        : enemyPriorityBackRow(state, unit.team);

      for (const enemy of targets) {
        if (!enemy.alive) continue;
        if (bonusHpRatio > 0) {
          dealBonusDamage(unit, enemy, effectiveMaxHp(unit) * bonusHpRatio, state, { actionId, canCrit: true });
        }
        if (enemy.alive) applyRend(unit, enemy, 1, state);
      }

      removeModifierById(unit.buffs, REVIVE_TJ_BUFF_ID, unit.id);

      if (unit.alive) {
        addGongyi(unit, unit, 1, state);
        addNushi(unit, 1, state);
        if (hasAwakening2(unit)) {
          applyCrystalShieldToTeam(unit, state, actionId);
        }
      }
      return null;
    }, {});

    // 【撕裂】每回合造成目标自身5%最大生命伤害（不超过伊娃7.5%最大生命）* 层数
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      const capPerStack = Math.floor(effectiveMaxHp(unit) * 0.075);
      for (const enemy of livingEnemies(state, unit.team)) {
        const stacks = modifierStacksById(enemy.debuffs, REND_ID);
        if (stacks <= 0) continue;
        const perStack = Math.min(capPerStack, Math.floor(effectiveMaxHp(enemy) * 0.05));
        dealBonusDamage(unit, enemy, perStack * stacks, state, {
          actionId: 0,
          isTrueDamage: true,
          prompt: PROMPT.HARM_REAL,
        });
      }
      return null;
    }, {});
    return { tianji: true };
  },

  'h3040101-awakening-1': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
      if (payload?.unit?.id !== unit.id) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const revived = reviveUnit(unit, unit, 0.75, state, { actionId });
      if (!revived) return false;

      const a3 = hasAwakening3(unit);
      if (a3) {
        addLionLayers(unit, 4, state);
      }
      const nushi = layerValue(unit, NUSHI_LAYER);
      const bonus = a3 ? Math.min(2.0, nushi * 0.20) : Math.min(1.0, nushi * 0.10);
      if (bonus > 0) {
        unit.buffs ??= [];
        upsertModifier(unit.buffs, {
          id: REVIVE_TJ_BUFF_ID,
          statType: 'damage-bonus',
          actionType: 'tianji',
          magnitude: bonus,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '4304010161',
        }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      }
      return { kind: 'extra-action', actorId: unit.id, action: 'tianji', reason: 'h3040101-a1-revive-tianji' };
    }, { oncePerBattle: true });
    return { awakening: 1 };
  },

  'h3040101-awakening-2': () => ({ awakening: 2 }),

  'h3040101-awakening-3': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, () => {
      if (!unit.alive || layerValue(unit, LION_LAYER) < 1) return false;
      const up = proprietaryOf(unit);
      up.controlImmunityCharges = Math.max(Number(up.controlImmunityCharges || 0), 3);
      up.h3040101CrystalBody = true;
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, () => {
      const up = proprietaryOf(unit);
      if (up.h3040101CrystalBody) {
        up.h3040101CrystalBody = false;
        up.controlImmunityCharges = 0;
      }
      return null;
    }, {});
    return { awakening: 3 };
  },

  'h3040101-mastery-1': ({ unit, state }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h3040101-m1-dmg',
      statType: 'damage-bonus',
      magnitude: 0.05,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '334010171',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    applyCrystalShieldToTeam(unit, state, 0);

    // 护盾破碎后移除结晶盾暴伤加成
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      const target = payload?.target;
      if (!target || target.team !== unit.team) return false;
      if ((target.shield || 0) <= 0 && hasModifier(target.buffs, CRYSTAL_CRIT_ID)) {
        removeModifierById(target.buffs, CRYSTAL_CRIT_ID, unit.id);
      }
      return null;
    }, {});
    return { mastery: 1 };
  },

  'h3040101-mastery-2': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h3040101-m2-atk',
      statType: 'attack-percent',
      magnitude: 0.05,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '334010172',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    return { mastery: 2 };
  },

  'h3040101-mastery-3': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h3040101-m3-crit',
      statModifiers: { 'crit-rate': 0.05, 'crit-damage': 0.10 },
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '334010173',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
      if (!unit.alive) return false;
      const dead = payload?.unit;
      if (!dead || dead.team === unit.team) return false;
      const round = Number(state?.round ?? 1);
      const diedKey = counterKey('h3040101-m3-enemy-died', round, unit.id);
      bumpCounter(unit, diedKey, 1);
      const trigKey = counterKey('h3040101-m3-death-pursuit', round, unit.id);
      if (readCounter(unit, trigKey) >= 1) return false;
      bumpCounter(unit, trigKey, 1);
      executeLionPursuit(unit, state, {
        consumeLayer: false,
        actionId: payload?.actionId ?? state?.currentActionId ?? 0,
      });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      if (!unit.alive) return false;
      const round = Number(payload?.round ?? state?.round ?? 1);
      const diedKey = counterKey('h3040101-m3-enemy-died', round, unit.id);
      if (readCounter(unit, diedKey) > 0) return false;
      executeLionPursuit(unit, state, { consumeLayer: false, actionId: 0 });
      return null;
    }, {});
    return { mastery: 3 };
  },

  'h3040101-mastery-4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || !unit.alive) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: M4_NEXT_HIT_DR_ID,
        statType: 'damage-reduction',
        magnitude: 0.15,
        durationType: 'timed',
        duration: 2,
        remainingRounds: 2,
        source: unit.id,
        sourceSkill: '334010174',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      if (payload?.target?.id !== unit.id) return false;
      if (payload?.harm?.dodged || payload?.harm?.isStatusTick) return false;
      if (!hasModifier(unit.buffs, M4_NEXT_HIT_DR_ID)) return false;
      removeModifierById(unit.buffs, M4_NEXT_HIT_DR_ID, unit.id);
      return null;
    }, {});
    return { mastery: 4 };
  },

  'h3040101-mastery-5': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h3040101-m5-early-dr',
      statType: 'damage-reduction',
      magnitude: 0.08,
      durationType: 'timed',
      duration: 3,
      remainingRounds: 3,
      source: unit.id,
      sourceSkill: '334010175',
    }, { maxStacks: 1, stacksToAdd: 1, round: 1 });

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      if (Number(payload?.round) !== 3 || !unit.alive) return false;
      healUnit(unit, unit, effectiveMaxHp(unit) * 0.05, state);
      return null;
    }, { oncePerBattle: true });
    return { mastery: 5 };
  },
};
