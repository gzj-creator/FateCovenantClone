/**
 * Hero 4040301 — 汐夜 (Xi Ye, Quality 60 UR)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (178 【月光】, 179 【碎星】, 180 【赐福】).
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  addLayer,
  bumpCounter,
  columnOfLoc,
  consumeLayers,
  counterKey,
  dealBonusDamage,
  dispelBuffs,
  dispelDebuffs,
  effectiveAttack,
  effectiveMaxHp,
  gainTianji,
  grantEnergy,
  grantShield,
  hasSkill,
  healUnit,
  isBackLoc,
  isFrontLoc,
  layerValue,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  modifierStacksById,
  pickHighestAttack,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 4040301;
export const HERO_NAME = '汐夜';

const MOONLIGHT_LAYER = '月光';
const SUIXING_ID = 'h4040301-suixing';
const BLESSING_ID = 'h4040301-blessing';
const TIANJI_TIER_BUFF_ID = 'h4040301-tianji-tier';
const BOND_DR_ID = 'h4040301-bond-holy-wing-dr';
const BOND_DMG_ID = 'h4040301-bond-apocalypse-dmg';
const NORMAL_ENH_CRIT_ID = 'h4040301-apocalypse-normal-crit';
const A2_OPENING_ID = 'h4040301-a2-opening';
const A3_STEAL_DEBUFF_ID = 'h4040301-a3-atk-steal-down';
const A3_STEAL_BUFF_ID = 'h4040301-a3-atk-steal-up';
const M1_STACK_ID = 'h4040301-m1-normal-stack';
const M3_STACK_ID = 'h4040301-m3-normal-stack';
const M5_MAXHP_ID = 'h4040301-m5-first-tianji-hp';

function isAdjacentLoc(locA, locB) {
  if (!locA || !locB || locA === locB) return false;
  const sameRow = (isFrontLoc(locA) && isFrontLoc(locB)) || (isBackLoc(locA) && isBackLoc(locB));
  const colA = columnOfLoc(locA);
  const colB = columnOfLoc(locB);
  if (sameRow && Math.abs(colA - colB) === 1) return true;
  if (!sameRow && colA === colB) return true;
  return false;
}

function moonlightPerLayer(unit) {
  const perLayer = [
    { statType: 'damage-bonus', magnitude: 0.005 },
    { statType: 'ignore-defense', magnitude: 0.005 },
  ];
  if (hasSkill(unit, '4404030161')) {
    perLayer.push({ statType: 'heal-received', magnitude: 0.005 });
  }
  return perLayer;
}

function unlockMoonlight100(unit, state) {
  const p = proprietaryOf(unit);
  if (p.h4040301Reached100) return;
  p.h4040301Reached100 = true;

  const hasA3 = hasSkill(unit, '4404030163');
  const bond = String(unit.assistBond ?? unit.bond ?? 'holy-wing');
  const wantHolyWing = hasA3 || (bond !== 'apocalypse' && bond !== '天启之子');
  const wantApocalypse = hasA3 || bond === 'apocalypse' || bond === '天启之子';

  if (wantHolyWing) {
    p.h4040301HolyWingUnlocked = true;
    for (const ally of livingTeam(state, unit.team)) {
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: BOND_DR_ID,
        statType: 'damage-reduction',
        magnitude: 0.20,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '2404030123',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
    }
  }
  if (wantApocalypse) {
    p.h4040301ApocalypseUnlocked = true;
    for (const ally of livingTeam(state, unit.team)) {
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: BOND_DMG_ID,
        statType: 'damage-bonus',
        magnitude: 0.20,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '2404030123',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
    }
  }
  if (hasA3) {
    gainTianji(unit, 2, { events: state?.events, reason: 'h4040301-a3-moonlight-100' });
  }
}

function gainMoonlight(unit, amount, state, actionId = 0) {
  if (!unit?.alive || !(amount > 0)) return 0;
  const before = layerValue(unit, MOONLIGHT_LAYER);
  const after = addLayer(unit, MOONLIGHT_LAYER, amount, {
    max: 100,
    perLayer: moonlightPerLayer(unit),
  });

  // 4404030161: 每累计获得25层【月光】，获得5%生命上限的护盾，并为己方全体治疗50%攻击的血量，净化1个控制及至多2个减益
  if (hasSkill(unit, '4404030161')) {
    const p = proprietaryOf(unit);
    p.h4040301MoonlightAccum = (p.h4040301MoonlightAccum || 0) + amount;
    while (p.h4040301MoonlightAccum >= 25) {
      p.h4040301MoonlightAccum -= 25;
      grantShield(unit, effectiveMaxHp(unit) * 0.05, state, { actionId });
      const healAmt = effectiveAttack(unit) * 0.50;
      for (const ally of livingTeam(state, unit.team)) {
        healUnit(unit, ally, healAmt, state, { actionId });
        // Purify 1 control + up to 2 debuffs
        if (ally.debuffs?.length) {
          const ctrlIdx = ally.debuffs.findIndex(d =>
            d.dispellable !== false && (d.preventAction || ['stun', 'freeze', 'silence', 'frightened', 'seal'].includes(d.type))
          );
          if (ctrlIdx >= 0) ally.debuffs.splice(ctrlIdx, 1);
          dispelDebuffs(ally, 2, { events: state?.events, actionId });
        }
      }
    }
  }

  if (after >= 100) {
    unlockMoonlight100(unit, state);
  }
  return after - before;
}

function addSuixing(unit, target, count, state, actionId) {
  if (!unit?.alive || !target?.alive || !(count > 0)) return;
  target.debuffs ??= [];
  for (let i = 0; i < count; i++) {
    const before = modifierStacksById(target.debuffs, SUIXING_ID);
    upsertModifier(target.debuffs, {
      id: SUIXING_ID,
      type: 'suixing',
      statType: 'status-hit',
      magnitude: -0.08,
      dispellable: true,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '2404030113',
    }, { maxStacks: 5, stacksToAdd: 1, round: state?.round ?? null });
    const after = modifierStacksById(target.debuffs, SUIXING_ID);
    if (after > before || before >= 5) {
      dispelBuffs(target, 1, { events: state?.events, actionId });
    }
  }
}

const normalAttackSkill = makeCatalogSkill({
  id: '1404030101',
  name: '假寐',
  type: 'Normal',
  description: '对前方一列造成80%的物理伤害，并获取1点天极值',
  ability: { tid: 1404030101, type: 1, dmg_type: 1, effect_type: 1, run_type: 2 },
  abilityDes: { tid: 1404030101, type_des: 1, show_name: 602501314, skill_icon: 'Icon_Skill_xiye_p1.png', text: 601500275, detail_text: 0 },
  effectType: 'damage',
  targetType: 'enemy-column',
  energyCost: 0,
  effects: [{
    target: { targetType: 'enemy-column' },
    effect: { type: 'damage', damageType: 'physical', multiplier: 0.8, canCrit: true },
    duration: { durationType: 'instant', rounds: 0 },
    chance: 1,
  }],
});
normalAttackSkill.implementation.tianjiGain = 1;

export const CATALOG_SKILLS = [
  normalAttackSkill,
  makeCatalogSkill({
    id: '2404030113',
    name: '潮蚀之吻',
    type: 'Ultimate',
    description: '立刻获得20层{0}\n惩戒所有敌方单位，对敌方全体造成83%物理伤害，并有100%概率附加2层{1}\n且终结技还会基于造成伤害的2%，永久降低目标生命上限（目标生命上限无法因该效果降至50%以下）',
    ability: { tid: 2404030113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2404030113, type_des: 3, show_name: 602501315, skill_icon: 'Icon_Skill_xiye_n1.png', text: 601501117, detail_text: 0, feature: [178, 179] },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [{
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'physical', multiplier: 0.83, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '2404030123',
    name: '溟渊重生',
    type: 'Ultimate',
    description: '摧毁敌方全体50%当前护盾，并造成130%物理伤害\n汐夜释放天极技时，将基于当前【月光】层数附加以下效果，且释放结束后移除所有【月光】\n20层：最终暴击率提升20%\n40层：且最终增伤提升20%\n60层：且暴击伤害提升20%\n80层：且天极技结束时回复240点能量值\n100层：且天极技造成的伤害将额外无视目标50%的防御\n\n【月光】：至多叠加100层，每层提升0.5%最终伤害加成及0.5%无视防御；首次叠加至100层时，若选择【圣光之翼】作为助阵羁绊，则汐夜提升20%最终伤害减免，终结技获得强化：基于造成总伤害的10%治疗己方全体；若选择【天启之子】作为助阵羁绊，则汐夜提升20%最终伤害增加，普攻获得强化：对敌方默认单体及其相邻单位造成80%物理伤害，本次攻击附加25%最终暴击',
    ability: { tid: 2404030123, type: 2, dmg_type: 3, effect_type: 1, run_type: 5 },
    abilityDes: { tid: 2404030123, type_des: 3, show_name: 602501316, skill_icon: 'Icon_Skill_xiye_l1.png', text: 601501119, detail_text: 0, feature: [178] },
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
    id: '4404030161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '每层{0}额外提升0.5%反伤抗性与0.5%受治疗加成\n汐夜每次释放终结技时额外获得10层{0}；进入第2回合后，每次释放时再额外获得10%层{0}；我方攻击职业或辅助职业单位释放终结技时，汐夜也会获得10层{0}；我方单位受到致命伤害时，汐夜将获得20层{0}\n\n此外，汐夜每累计获得25层{0}，获得5%生命上限的护盾，并为己方全体治疗50%攻击的血量，净化1个控制及至多2个减益',
    ability: { tid: 4404030161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4404030161, type_des: 4, show_name: 602501322, skill_icon: 'Icon_Skill_juexing.png', text: 601503201, detail_text: 0, feature: [178] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4404030162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '我方全体首回合获得10%生命上限加成，且受到的魔灵伤害与圣器伤害下降10%\n当己方除汐夜外其他单位于行动回合释放普攻后，使该单位获得1层{0}\n己方每回合首次释放终结技后，汐夜将使用【普攻】额外进行1次追击',
    ability: { tid: 4404030162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4404030162, type_des: 4, show_name: 602501323, skill_icon: 'Icon_Skill_juexing.png', text: 601503202, detail_text: 0, feature: [180] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4404030163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '战斗开始时，偷取敌方攻击最高单位10%的攻击力，至多不超过自身攻击的15%\n且偷取效果还会共享给与汐夜相邻的所有攻击职业的我方单位\n\n当己方除自身外其他单位释放普攻后，汐夜额外获得10层{0}\n且{0}首次叠加至100层时，汐夜将同时获得最终伤害提升及最终伤害减免加成，普攻与终结技强化效果，并额外获得2点天极值',
    ability: { tid: 4404030163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4404030163, type_des: 4, show_name: 602501324, skill_icon: 'Icon_Skill_juexing.png', text: 601503203, detail_text: 0, feature: [178] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '344030171',
    name: '圣辉沐愈',
    type: 'Mastery',
    description: '汐夜天极技对每个敌人额外附加真实伤害，伤害等于0.4%汐夜生命上限*{0}层数；\n汐夜每次普攻后，永久提高4%的最终伤害减免和受疗加成，最多提高20%；\n进入战斗后，最终伤害加成提升5%',
    ability: { tid: 344030171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 344030171, type_des: 9, show_name: 6504417, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400291, detail_text: 0, feature: [178] },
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
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '344030172',
    name: '光刃断罪',
    type: 'Mastery',
    description: '每回合首次释放终结技后降低敌方随机一人1点天极值；\n汐夜受到终结技攻击后，立刻使用普攻进行反击，每回合最多触发2次；\n进入战斗后，攻击力增幅提升5%',
    ability: { tid: 344030172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 344030172, type_des: 9, show_name: 6504418, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400292, detail_text: 0 },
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
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '344030173',
    name: '瞳寂渊语',
    type: 'Mastery',
    description: '汐夜终结技对每个敌人额外附加真实伤害，伤害等于0.3%汐夜生命上限*{0}层数；\n汐夜每次普攻后，永久提高4%的最终伤害加成和治疗加成，最多提高20%；\n进入战斗后，暴击率提升5%和暴击伤害加成提升10%',
    ability: { tid: 344030173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 344030173, type_des: 9, show_name: 6504419, skill_icon: 'mastery_skill_gold_01.png', text: 604400293, detail_text: 0, feature: [178] },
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
        chance: 1,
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
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '344030174',
    name: '溺亡盛礼',
    type: 'Mastery',
    description: '每回合普攻/绝招行动后额外获得1点天极值；\n汐夜受到终结技攻击后，治疗我方全体10%目标生命上限的血量，每回合最多触发3次；\n普攻/绝招后，自身下一次终结技伤害提升15%',
    ability: { tid: 344030174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 344030174, type_des: 9, show_name: 6504420, skill_icon: 'mastery_skill_gold_02.png', text: 604400294, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [{
      target: { targetType: 'self' },
      effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.15, isPercentage: true },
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
          effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.15, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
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
          effect: { type: 'stat-modifier', statType: 'damage-bonus', magnitude: 0.15, isPercentage: true },
          duration: { durationType: 'timed', rounds: 1 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }),
  makeCatalogSkill({
    id: '344030175',
    name: '蚀宫陷阱',
    type: 'Mastery',
    description: '汐夜每回合首次释放天极技后，立刻返还100层{0}；\n汐夜战斗中首次释放天极技后，生命上限提高20%，并获得100%生命上限的治疗。\n释放终结技时，额外附加10%暴击率和15%暴击伤害',
    ability: { tid: 344030175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 344030175, type_des: 9, show_name: 6504421, skill_icon: 'mastery_skill_gold_03.png', text: 604400295, detail_text: 0, feature: [178] },
    effectType: 'stat-modifier',
    targetType: 'self',
    effects: [
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true },
        duration: { durationType: 'timed', rounds: 2 },
        chance: 1,
      },
      {
        target: { targetType: 'self' },
        effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.15, isPercentage: true },
        duration: { durationType: 'timed', rounds: 2 },
        chance: 1,
      },
    ],
    triggers: [
      {
        triggerType: 'on-ultimate-use',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-rate', magnitude: 0.1, isPercentage: true },
          duration: { durationType: 'timed', rounds: 2 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
      {
        triggerType: 'on-ultimate-use',
        condition: null,
        conditionKey: null,
        cooldown: 0,
        maxTriggers: 0,
        oncePerBattle: false,
        oncePerRound: false,
        effect: {
          target: { targetType: 'self' },
          effect: { type: 'stat-modifier', statType: 'crit-damage', magnitude: 0.15, isPercentage: true },
          duration: { durationType: 'timed', rounds: 2 },
          chance: 1,
        },
        priority: 0,
        chance: 1,
      },
    ],
  }),
];

export const RULES = [
  {
    skillId: '2404030113',
    kind: 'h4040301-ultimate',
    requires: ['对敌方全体造成83%物理伤害', '永久降低目标生命上限'],
    evidence: '立刻获得20层【月光】；对敌方全体造成83%物理伤害并附加2层【碎星】；基于造成伤害的2%永久降低目标生命上限（不低于50%）',
    config: {},
  },
  {
    skillId: '2404030123',
    kind: 'shield-destroy',
    requires: ['摧毁敌方全体50%当前护盾'],
    evidence: '摧毁敌方全体50%当前护盾，并造成130%物理伤害',
    config: { mode: 'skill', scope: 'all-enemies', ratio: 0.5 },
  },
  {
    skillId: '2404030123',
    kind: 'layer',
    requires: ['【月光】：至多叠加100层，每层提升0.5%最终伤害加成及0.5%无视防御'],
    evidence: '【月光】：至多叠加100层，每层提升0.5%最终伤害加成及0.5%无视防御',
    config: {
      name: '月光',
      cap: 100,
      perLayer: [
        { statType: 'damage-bonus', magnitude: 0.005 },
        { statType: 'ignore-defense', magnitude: 0.005 },
      ],
    },
  },
  {
    skillId: '2404030123',
    kind: 'h4040301-tianji',
    requires: ['80层：且天极技结束时回复240点能量值', '且释放结束后移除所有【月光】'],
    evidence: '基于【月光】层数附加20/40/60/80/100层强化效果，释放结束后移除所有【月光】',
    config: {},
  },
  {
    skillId: '4404030161',
    kind: 'h4040301-awakening-1',
    requires: ['我方攻击职业或辅助职业单位释放终结技时', '我方单位受到致命伤害时'],
    evidence: '每层月光+0.5%反伤抗性/+0.5%受疗；终结技+10层（第2回合起再+10层）；我方攻击/辅助终结技+10层；我方受致命伤+20层；每累计25层护盾+治疗+净化',
    config: {},
  },
  {
    skillId: '4404030162',
    kind: 'h4040301-awakening-2',
    requires: ['我方全体首回合获得10%生命上限加成', '汐夜将使用【普攻】额外进行1次追击'],
    evidence: '首回合全队+10%最大生命及-10%圣器伤害；除汐夜外行动回合普攻获得【赐福】；己方每回合首次终结技后汐夜追击1次普攻',
    config: {},
  },
  {
    skillId: '4404030163',
    kind: 'h4040301-awakening-3',
    requires: ['偷取敌方攻击最高单位10%的攻击力', '并额外获得2点天极值'],
    evidence: '战斗开始偷取敌方最高攻10%攻击（上限自身15%）共享相邻攻击职业队友；队友普攻+10层月光；首次100层双解锁并+2天极值',
    config: {},
  },
  {
    skillId: '344030171',
    kind: 'h4040301-mastery-1',
    requires: ['汐夜天极技对每个敌人额外附加真实伤害', '永久提高4%的最终伤害减免和受疗加成'],
    evidence: '天极技附加0.4%生命上限*月光层数真伤；普攻后永久+4%最终伤减和受疗加成（最高20%）',
    config: {},
  },
  {
    skillId: '344030172',
    kind: 'h4040301-mastery-2',
    requires: ['汐夜受到终结技攻击后，立刻使用普攻进行反击，每回合最多触发2次'],
    evidence: '受到终结技攻击后立刻使用普攻反击，每回合最多触发2次',
    config: {},
  },
  {
    skillId: '344030173',
    kind: 'h4040301-mastery-3',
    requires: ['汐夜终结技对每个敌人额外附加真实伤害', '永久提高4%的最终伤害加成和治疗加成'],
    evidence: '终结技附加0.3%生命上限*月光层数真伤；普攻后永久+4%最终增伤和治疗加成（最高20%）',
    config: {},
  },
  {
    skillId: '344030174',
    kind: 'h4040301-mastery-4',
    requires: ['汐夜受到终结技攻击后，治疗我方全体10%目标生命上限的血量，每回合最多触发3次'],
    evidence: '受到终结技攻击后治疗我方全体10%目标生命上限（每回合最多3次）',
    config: {},
  },
  {
    skillId: '344030175',
    kind: 'h4040301-mastery-5',
    requires: ['汐夜每回合首次释放天极技后，立刻返还100层', '生命上限提高20%，并获得100%生命上限的治疗'],
    evidence: '每回合首次天极技后返还100层月光；战斗首次天极技后生命上限+20%并恢复100%生命上限',
    config: {},
  },
];

export const HANDLERS = {
  'h4040301-ultimate': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      if (payload?.actionType === 'ultimate' && Number(payload?.skill?.id) === 2404030113) {
        let gain = 20;
        if (hasSkill(unit, '4404030161')) {
          gain += 10;
          if (Number(state?.round ?? 1) >= 2) gain += 10;
        }
        gainMoonlight(unit, gain, state, actionId);
      } else if (payload?.actionType === 'attack' && proprietaryOf(unit).h4040301ApocalypseUnlocked) {
        unit.buffs ??= [];
        upsertModifier(unit.buffs, {
          id: NORMAL_ENH_CRIT_ID,
          statType: 'crit-rate',
          magnitude: 0.25,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '2404030123',
        }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const harm = payload?.harm;
      const target = payload?.target;
      if (!harm || harm.dodged || harm.isStatusTick || !(harm.value > 0)) return false;
      if (state?.actionContext) {
        state.actionContext.h4040301UltTotalDmg = (state.actionContext.h4040301UltTotalDmg || 0) + harm.value;
      }
      if (target?.alive) {
        const tp = proprietaryOf(target);
        if (!tp.h4040301OrigMaxHp) tp.h4040301OrigMaxHp = target.maxHp;
        const floorHp = Math.max(1, Math.ceil(tp.h4040301OrigMaxHp * 0.50));
        const reduction = Math.floor(harm.value * 0.02);
        if (reduction > 0 && target.maxHp > floorHp) {
          target.maxHp = Math.max(floorHp, target.maxHp - reduction);
          target.hp = Math.min(target.hp, target.maxHp);
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;

      if (payload?.actionType === 'attack') {
        // 【天启之子】强化普攻：对默认单体及其相邻单位造成80%物理伤害（本次附加25%最终暴击）
        if (proprietaryOf(unit).h4040301ApocalypseUnlocked) {
          const hitIds = new Set(state?.actionContext?.targetIds ?? []);
          const enemies = livingEnemies(state, unit.team);
          const primary = enemies.find(e => hitIds.has(e.id));
          if (primary) {
            for (const enemy of enemies) {
              if (hitIds.has(enemy.id) || !isAdjacentLoc(primary.loc, enemy.loc)) continue;
              dealBonusDamage(unit, enemy, effectiveAttack(unit) * 0.80, state, {
                actionId,
                isTrueDamage: false,
                canCrit: true,
                isStatusTick: false,
              });
            }
          }
          removeModifierById(unit.buffs, NORMAL_ENH_CRIT_ID, unit.id);
        }
        return null;
      }

      if (Number(payload?.skill?.id) !== 2404030113) return false;
      const enemies = livingEnemies(state, unit.team);
      for (const enemy of enemies) {
        addSuixing(unit, enemy, 2, state, actionId);
      }

      // 344030173: 终结技对每个敌人额外附加真实伤害 = 0.3% 汐夜生命上限 * 【月光】层数
      if (hasSkill(unit, '344030173')) {
        const layers = layerValue(unit, MOONLIGHT_LAYER);
        if (layers > 0) {
          const raw = effectiveMaxHp(unit) * 0.003 * layers;
          for (const enemy of livingEnemies(state, unit.team)) {
            dealBonusDamage(unit, enemy, raw, state, {
              actionId,
              isTrueDamage: true,
              isStatusTick: true,
              prompt: PROMPT.HARM_REAL,
            });
          }
        }
      }

      // 【圣光之翼】强化终结技：基于造成总伤害的10%治疗己方全体
      const totalDmg = state?.actionContext?.h4040301UltTotalDmg || 0;
      if (proprietaryOf(unit).h4040301HolyWingUnlocked && totalDmg > 0) {
        const healAmt = totalDmg * 0.10;
        for (const ally of livingTeam(state, unit.team)) {
          healUnit(unit, ally, healAmt, state, { actionId });
        }
      }
      return null;
    }, {});

    // 【碎星】: 拥有碎星的敌方单位承受来自我方的普攻伤害时，受到汐夜攻击10%真实伤害，之后汐夜获得目标碎星层数*2的月光
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (!unit.alive) return false;
      const target = payload?.target;
      const harm = payload?.harm;
      if (!target || target.team === unit.team) return false;
      if (payload?.actor?.team !== unit.team || payload?.actionType !== 'attack') return false;
      if (!harm || harm.dodged || harm.isStatusTick || harm.isConduction) return false;
      const stacks = modifierStacksById(target.debuffs, SUIXING_ID);
      if (stacks <= 0) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      if (target.alive) {
        dealBonusDamage(unit, target, effectiveAttack(unit) * 0.10, state, {
          actionId,
          isTrueDamage: true,
          isStatusTick: true,
          prompt: PROMPT.HARM_REAL,
        });
      }
      gainMoonlight(unit, stacks * 2, state, actionId);
      return null;
    }, {});

    return { ultimate: '潮蚀之吻' };
  },

  'h4040301-tianji': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'tianji') return false;
      if (Number(payload?.skill?.id) !== 2404030123) return false;
      const layers = layerValue(unit, MOONLIGHT_LAYER);
      if (state?.actionContext) state.actionContext.h4040301TianjiLayers = layers;
      const statModifiers = {};
      if (layers >= 20) statModifiers['crit-rate'] = 0.20;
      if (layers >= 40) statModifiers['damage-bonus'] = 0.20;
      if (layers >= 60) statModifiers['crit-damage'] = 0.20;
      if (layers >= 100) statModifiers['ignore-defense'] = 0.50;
      if (Object.keys(statModifiers).length) {
        unit.buffs ??= [];
        upsertModifier(unit.buffs, {
          id: TIANJI_TIER_BUFF_ID,
          statModifiers,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '2404030123',
        }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'tianji') return false;
      if (Number(payload?.skill?.id) !== 2404030123) return false;
      removeModifierById(unit.buffs, TIANJI_TIER_BUFF_ID, unit.id);

      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const layers = state?.actionContext?.h4040301TianjiLayers ?? layerValue(unit, MOONLIGHT_LAYER);

      // 344030171: 汐夜天极技对每个敌人额外附加真实伤害 = 0.4% 汐夜生命上限 * 【月光】层数
      if (hasSkill(unit, '344030171') && layers > 0) {
        const raw = effectiveMaxHp(unit) * 0.004 * layers;
        for (const enemy of livingEnemies(state, unit.team)) {
          dealBonusDamage(unit, enemy, raw, state, {
            actionId,
            isTrueDamage: true,
            isStatusTick: true,
            prompt: PROMPT.HARM_REAL,
          });
        }
      }

      // 80层：天极技结束时回复240点能量值
      if (layers >= 80 && unit.alive) {
        const oldEnergy = Number(unit.energy || 0);
        const gained = grantEnergy(unit, 240);
        if (gained > 0 && Array.isArray(state?.events)) {
          state.events.push({
            kind: 'effect',
            id: actionId,
            type: 'energy',
            actor: unit.id,
            target: unit.id,
            energyType: 'gain',
            magnitude: 240,
            oldEnergy,
            newEnergy: unit.energy,
            reason: 'moonlight-threshold-energy',
          });
        }
      }

      // 释放结束后移除所有【月光】
      const current = layerValue(unit, MOONLIGHT_LAYER);
      if (current > 0) consumeLayers(unit, MOONLIGHT_LAYER, current);

      // 344030175: 每回合首次释放天极技后，立刻返还100层【月光】；战斗中首次释放天极技后，生命上限提高20%，并获得100%生命上限的治疗
      if (hasSkill(unit, '344030175') && unit.alive) {
        const round = Number(state?.round ?? 1);
        const refundKey = counterKey('h4040301-m5-refund', round, unit.id);
        if (readCounter(unit, refundKey) < 1) {
          bumpCounter(unit, refundKey, 1);
          gainMoonlight(unit, 100, state, actionId);
        }
        const p = proprietaryOf(unit);
        if (!p.h4040301M5FirstTianjiDone) {
          p.h4040301M5FirstTianjiDone = true;
          unit.buffs ??= [];
          upsertModifier(unit.buffs, {
            id: M5_MAXHP_ID,
            statType: 'max-hp-percent',
            magnitude: 0.20,
            durationType: 'permanent',
            source: unit.id,
            sourceSkill: '344030175',
          }, { maxStacks: 1, stacksToAdd: 1, round });
          const bonusMaxHp = Math.floor(unit.maxHp * 0.20);
          unit.maxHp += bonusMaxHp;
          healUnit(unit, unit, unit.maxHp, state, { actionId });
        }
      }

      return null;
    }, {});

    return { tianji: '溟渊重生' };
  },

  'h4040301-awakening-1': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive) return false;
      const actor = payload?.actor;
      if (!actor || actor.team !== unit.team || actor.id === unit.id) return false;
      if (payload?.actionType !== 'ultimate') return false;
      if (actor.profession !== 1 && actor.profession !== 3) return false;
      gainMoonlight(unit, 10, state, payload?.actionId ?? state?.currentActionId ?? 0);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
      const dead = payload?.unit;
      if (!unit.alive || !dead || dead.team !== unit.team) return false;
      gainMoonlight(unit, 20, state, payload?.actionId ?? state?.currentActionId ?? 0);
      return null;
    }, {});

    return { awakening: 1 };
  },

  'h4040301-awakening-2': ({ unit, state }) => {
    for (const ally of livingTeam(state, unit.team)) {
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: A2_OPENING_ID,
        statModifiers: {
          'max-hp-percent': 0.10,
          'artifact-damage-reduction': 0.10,
        },
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '4404030162',
      }, { maxStacks: 1, stacksToAdd: 1, round: 1 });
    }

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      const actor = payload?.actor;
      if (!actor || actor.team !== unit.team) return false;
      const round = Number(hookState?.round ?? 1);

      if (payload?.actionType === 'attack' && !payload?.extra && actor.id !== unit.id && unit.alive && actor.alive) {
        actor.buffs ??= [];
        upsertModifier(actor.buffs, {
          id: BLESSING_ID,
          type: 'blessing',
          statModifiers: { 'crit-rate': 0.10, 'crit-damage': 0.15 },
          durationType: 'permanent',
          source: unit.id,
          sourceSkill: '4404030162',
        }, { maxStacks: 1, stacksToAdd: 1, round });
        return null;
      }

      if (payload?.actionType === 'ultimate') {
        removeModifierById(actor.buffs, BLESSING_ID, unit.id);
        if (!unit.alive) return null;
        const key = counterKey('h4040301-a2-followup', round, unit.id);
        if (readCounter(unit, key) < 1) {
          bumpCounter(unit, key, 1);
          return { kind: 'extra-action', actorId: unit.id, action: 'attack', reason: 'h4040301-a2-followup' };
        }
      }
      return false;
    }, {});

    return { awakening: 2 };
  },

  'h4040301-awakening-3': ({ unit, state }) => {
    const highest = pickHighestAttack(livingEnemies(state, unit.team), 1)[0];
    if (highest) {
      const steal = Math.min(
        Math.floor(effectiveAttack(highest) * 0.10),
        Math.floor(effectiveAttack(unit) * 0.15)
      );
      if (steal > 0) {
        highest.debuffs ??= [];
        upsertModifier(highest.debuffs, {
          id: A3_STEAL_DEBUFF_ID,
          statType: 'attack-transfer-flat',
          magnitude: -steal,
          durationType: 'permanent',
          source: unit.id,
          sourceSkill: '4404030163',
        }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
        for (const ally of livingTeam(state, unit.team)) {
          if (ally.id !== unit.id && !(ally.profession === 1 && isAdjacentLoc(unit.loc, ally.loc))) continue;
          ally.buffs ??= [];
          upsertModifier(ally.buffs, {
            id: A3_STEAL_BUFF_ID,
            statType: 'attack-transfer-flat',
            magnitude: steal,
            durationType: 'permanent',
            source: unit.id,
            sourceSkill: '4404030163',
          }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
        }
      }
    }

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!unit.alive) return false;
      const actor = payload?.actor;
      if (!actor || actor.team !== unit.team || actor.id === unit.id) return false;
      if (payload?.actionType !== 'attack') return false;
      gainMoonlight(unit, 10, hookState, payload?.actionId ?? hookState?.currentActionId ?? 0);
      return null;
    }, {});

    return { awakening: 3 };
  },

  'h4040301-mastery-1': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack' || !unit.alive) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: M1_STACK_ID,
        statModifiers: { 'damage-reduction': 0.04, 'heal-received': 0.04 },
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '344030171',
      }, { maxStacks: 5, stacksToAdd: 1, round: state?.round ?? null });
      return null;
    }, {});
    return { mastery: 1 };
  },

  'h4040301-mastery-2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (!unit.alive || payload?.target?.id !== unit.id) return false;
      if (payload?.actor?.team === unit.team || payload?.actionType !== 'ultimate') return false;
      const harm = payload?.harm;
      if (!harm || harm.isStatusTick || harm.isConduction) return false;
      const round = Number(state?.round ?? 1);
      const key = counterKey('h4040301-m2-counter', round, unit.id);
      if (readCounter(unit, key) >= 2) return false;
      bumpCounter(unit, key, 1);
      return { kind: 'extra-action', actorId: unit.id, action: 'attack', reason: 'h4040301-m2-counter' };
    }, {});
    return { mastery: 2 };
  },

  'h4040301-mastery-3': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'attack' || !unit.alive) return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: M3_STACK_ID,
        statModifiers: { 'damage-bonus': 0.04, 'heal-bonus': 0.04 },
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '344030173',
      }, { maxStacks: 5, stacksToAdd: 1, round: state?.round ?? null });
      return null;
    }, {});
    return { mastery: 3 };
  },

  'h4040301-mastery-4': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (!unit.alive || payload?.target?.id !== unit.id) return false;
      if (payload?.actor?.team === unit.team || payload?.actionType !== 'ultimate') return false;
      const harm = payload?.harm;
      if (!harm || harm.isStatusTick || harm.isConduction) return false;
      const round = Number(state?.round ?? 1);
      const key = counterKey('h4040301-m4-heal', round, unit.id);
      if (readCounter(unit, key) >= 3) return false;
      bumpCounter(unit, key, 1);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      for (const ally of livingTeam(state, unit.team)) {
        healUnit(unit, ally, effectiveMaxHp(ally) * 0.10, state, { actionId });
      }
      return null;
    }, {});
    return { mastery: 4 };
  },

  'h4040301-mastery-5': () => ({ mastery: 5 }),
};
