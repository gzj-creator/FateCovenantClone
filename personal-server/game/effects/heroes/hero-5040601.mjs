/**
 * Hero 5040601 — 奈奈子 (Nanaiko, Quality 70 UR Warrior / 攻击)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (232 【僵直】, 233 【炽恋】, 234 【倾泻】).
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  reportTriggeredHits,
  effectiveAttack,
  effectiveDefense,
  effectiveMaxHp,
  hasModifier,
  hasSkill,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  modifierStacksById,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 5040601;
export const HERO_NAME = '奈奈子';

const STIFF_ID = 'h5040601-stiff';
const POUR_ID = 'h5040601-pour';
const POUR_ATK_SWAP_ID = 'h5040601-pour-atk-to-def';
const ARDENT_LOVE_ID = 'h5040601-ardent-love';
const AW2_COUNTER_BUFF_ID = 'h5040601-aw2-counter-stats';
const TJ_OPEN_DR_ID = 'h5040601-tj-open-dr';
const M4_DEF_DOWN_ID = 'h5040601-m4-def-down';
const TEMP_CRIT_BUFF_ID = 'h5040601-temp-guar-crit';

const NON_STRONG_CONTROLS = new Set(['stun', 'freeze', 'silence', 'frightened']);

function hasAw1(unit) { return hasSkill(unit, '4504060161'); }
function hasAw2(unit) { return hasSkill(unit, '4504060162'); }
function hasAw3(unit) { return hasSkill(unit, '4504060163'); }
function hasM1(unit) { return hasSkill(unit, '354060171'); }
function hasM2(unit) { return hasSkill(unit, '354060172'); }
function hasM3(unit) { return hasSkill(unit, '354060173'); }
function hasM4(unit) { return hasSkill(unit, '354060174'); }

function hasActiveDidi(unit) {
  return Boolean(unit?.proprietary?.summons?.some(s => s.alive));
}

function applyPour(nana, target, state) {
  if (!target?.alive || target.proprietary?.immuneStiffPour) return false;
  removeModifierById(target.debuffs, STIFF_ID);
  target.debuffs ??= [];
  const entry = upsertModifier(target.debuffs, {
    id: POUR_ID,
    type: 'pour',
    dispellable: false,
    statModifiers: { 'defense-percent': -0.50, 'hit-rate': -0.50 },
    durationType: 'timed',
    duration: 1,
    remainingRounds: 1,
    source: nana.id,
    sourceSkill: '2504060113',
  }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
  entry.h5040601PourActions = 0;
  return true;
}

function applyStiff(nana, target, state, stacks = 1) {
  if (!target?.alive || !(stacks > 0)) return false;
  if (target.proprietary?.immuneStiffPour) return false;
  // Cannot gain 【僵直】 while in 【倾泻】
  if (hasModifier(target.debuffs, POUR_ID)) return false;
  target.debuffs ??= [];
  const entry = upsertModifier(target.debuffs, {
    id: STIFF_ID,
    type: 'stiff',
    statModifiers: { 'defense-percent': -0.15, 'hit-rate': -0.15 },
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    source: nana.id,
    sourceSkill: '2504060113',
  }, { maxStacks: 3, stacksToAdd: stacks, round: state?.round ?? null });
  if ((entry?.stacks || 1) >= 3) {
    applyPour(nana, target, state);
  }
  return true;
}

function ensurePourHooks(unit) {
  const p = proprietaryOf(unit);
  if (p.h5040601PourHooked) return;
  p.h5040601PourHooked = true;

  // 【倾泻】: convert attack stat into defense stat during attack/ultimate/tianji, clear early after 6 actions
  registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
    const actor = payload?.actor;
    if (!actor?.alive) return false;
    if (!['attack', 'ultimate', 'tianji'].includes(payload?.actionType)) return false;
    if (!hasModifier(actor.debuffs, POUR_ID)) return false;
    const delta = effectiveDefense(actor) - effectiveAttack(actor);
    if (delta !== 0) {
      actor.debuffs ??= [];
      upsertModifier(actor.debuffs, {
        id: POUR_ATK_SWAP_ID,
        statType: 'attack-flat',
        magnitude: delta,
        dispellable: false,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '2504060113',
      }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
    }
    return null;
  }, {});

  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
    const actor = payload?.actor;
    if (!actor) return false;
    removeModifierById(actor.debuffs, POUR_ATK_SWAP_ID, unit.id);
    if (!['attack', 'ultimate', 'tianji'].includes(payload?.actionType)) return false;
    const pour = actor.debuffs?.find(d => d.id === POUR_ID && d.source === unit.id);
    if (!pour) return false;
    pour.h5040601PourActions = (pour.h5040601PourActions || 0) + 1;
    if (pour.h5040601PourActions >= 6) {
      removeModifierById(actor.debuffs, POUR_ID, unit.id);
    }
    return null;
  }, {});
}

function triggerMeteorRain(nana, state, actionId) {
  const round = Number(state?.round ?? 1);
  const mKey = counterKey('h5040601-meteor', round, nana.id);
  if (readCounter(nana, mKey) >= 5) return;
  const enemies = livingEnemies(state, nana.team);
  if (!enemies.length) return;
  bumpCounter(nana, mKey, 1);

  const totalLoss = Math.floor(effectiveAttack(nana) * 15.0);
  const share = Math.max(1, Math.floor(totalLoss / enemies.length));
  const m3 = hasM3(nana);
  const start = state.events?.length;
  for (const enemy of enemies) {
    if (!enemy.alive) continue;
    // Shield-ignoring HP loss
    const oldHp = enemy.hp;
    const dealt = Math.min(oldHp, share);
    enemy.hp = Math.max(0, oldHp - dealt);
    if (enemy.hp === 0) enemy.alive = false;
    if (Array.isArray(state?.events)) {
      state.events.push({
        kind: 'damage', id: actionId,
        harms: [{
          aimId: enemy.id, srcId: nana.id, value: dealt, hpDamage: dealt, absorbed: 0,
          critical: false, oldHp, hp: enemy.hp, oldShield: enemy.shield || 0, shield: enemy.shield || 0,
          prompt: PROMPT.HARM_REAL, isStatusTick: true,
        }],
      });
      if (oldHp > 0 && enemy.hp === 0) {
        nana.kills = (nana.kills || 0) + 1;
        state.events.push({ kind: 'death', id: actionId, srcId: nana.id, aimId: enemy.id, count: 1 });
      }
    }
    if (m3 && enemy.alive && hasModifier(enemy.debuffs, STIFF_ID)) {
      applyPour(nana, enemy, state);
    }
  }
  reportTriggeredHits(state, nana, start, 6504060104);
}

function wrapDidiLeaveForM3(nana, state) {
  if (!hasM3(nana)) return;
  const summons = nana?.proprietary?.summons ?? [];
  for (const summon of summons) {
    if (summon.h5040601M3Wrapped) continue;
    summon.h5040601M3Wrapped = true;
    const origLeave = summon.onLeave;
    summon.onLeave = (owner, leftSummon) => {
      const res = typeof origLeave === 'function' ? origLeave(owner, leftSummon) : null;
      if (owner?.alive) {
        const oldHp = owner.hp;
        const maxHp = effectiveMaxHp(owner);
        owner.hp = maxHp;
        if (maxHp > oldHp && Array.isArray(state?.events)) {
          state.events.push({
            kind: 'heal', type: 'heal', id: state?.currentActionId ?? 0,
            srcId: owner.id, aimId: owner.id, actor: owner.id, target: owner.id,
            value: maxHp - oldHp, actualHeal: maxHp - oldHp, oldHp, hp: maxHp, newHp: maxHp,
            oldShield: owner.shield || 0, shield: owner.shield || 0, isAbilityAim: false,
          });
        }
      }
      // Also wrap any resummoned 【迪迪】 created by origLeave
      wrapDidiLeaveForM3(owner, state);
      return res;
    };
  }
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2504060113',
    name: '炽恋星罚',
    type: 'Ultimate',
    description: '敌方全体造成130%魔法伤害，50%概率对所有目标添加【僵直】，我方全体的队友将进入【炽恋】状态；\n受到冒险者伤害时，将有60%概率触发反击（反击回合限制6次），释放1次【绯梦惊雷】，自身每累计释放2次【绯梦惊雷】，将额外无消耗释放1次终结技，回合限制触发3次；\n【绯梦惊雷】：对攻击者造成220%的魔法伤害，50%概率为目标添加【僵直】;',
    ability: { tid: 2504060113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2504060113, type_des: 3, show_name: 602501397, skill_icon: 'icon_skill_nainaizi_clxf.png', text: 601501140, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 1000,
    effects: [{
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 1.3, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '2504060123',
    name: '元素倾泻',
    type: 'Ultimate',
    description: '消耗3点天极值，对敌方全体造成138%魔法伤害，并有50%概率对所有目标添加【僵直】，目标每拥有1层【僵直】，将额外造成5%生命上限的生命流失（不超过施法者40%攻击力），若处于【倾泻】状态，将直接造成15%生命上限的生命流失（不超过施法者120%攻击力）；\n自身每累计释放3次【绯梦惊雷】，将额外无消耗释放1次天极技，回合限制触发2次；\n进入战斗，自身受到伤害结果降低70%，持续2回合；',
    ability: { tid: 2504060123, type: 2, dmg_type: 3, effect_type: 1, run_type: 5 },
    abilityDes: { tid: 2504060123, type_des: 3, show_name: 602501398, skill_icon: 'icon_skill_nainaizi_ysqx.png', text: 601501143, detail_text: 0 },
    effectType: 'damage',
    targetType: 'all-enemies',
    energyCost: 0,
    effects: [{
      target: { targetType: 'all-enemies' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 1.38, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '3504060161',
    name: '超凡奥义',
    type: 'Passive',
    description: '战斗开始前，额外获得自身生命上限50%的【超凡生命】：自身受到伤害且无任何护盾时，优先使用超凡生命进行抵挡，超凡生命存在期间受到的单次伤害无法超过自身剩余的超凡生命\n专精1：自身超凡生命将提升至生命上限的100%',
    ability: { tid: 3504060161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3504060161, type_des: 16, show_name: 602501370, skill_icon: 'icon_skill_chaofanaoyi.png', text: 601504004, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504060161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '反击必定暴击，并且每次反击将概率释放1-3次的【绯梦惊雷】，额外无消耗释放终结技的回合限制次数提升至5次；\n每次反击前，自身若处于控制效果，将随机解除1个非强效控制效果，每回合限制触发3次；',
    ability: { tid: 4504060161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504060161, type_des: 4, show_name: 602501391, skill_icon: 'Icon_Skill_juexing.png', text: 601503225, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504060162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '反击添加【僵直】的概率翻倍，并且每次反击将必定连续释放3次的【绯梦惊雷】，无消耗释放天极技的回合可释放次数提升至3次；\n奈奈子自身免疫【僵直】/【倾泻】，每次释放反击后额外提升自身3%的所有伤害加成/减免（最高可叠加至60%，每回合重置）',
    ability: { tid: 4504060162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504060162, type_des: 4, show_name: 602501392, skill_icon: 'Icon_Skill_juexing.png', text: 601503226, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504060163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '反击回合限制次数提升至9次；【绯梦惊雷】攻击时额外附带1段目标生命上限10%的真实伤害，不超过自身100%攻击力；\n天极技、终结技添加【僵直】的概率提升至100%；',
    ability: { tid: 4504060163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504060163, type_des: 4, show_name: 602501393, skill_icon: 'Icon_Skill_juexing.png', text: 601503227, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354060171',
    name: '本源感知',
    type: 'Mastery',
    description: '进入战斗，将召唤【迪迪】协同作战：小迪无法被选中，继承奈奈子全额攻击力和生命，奈奈子受到的所有致命伤害将优先由迪迪承担，迪迪累计承受超过自身生命上限100%时退场；\n迪迪在场时，每5次【绯梦惊雷】触发1次【流星火雨】：对敌方造成攻击1500%无视护盾的生命流失，由敌方群体共同承担，迪迪持续3回合，每回合限制触发5次；\n自身超凡生命将提升至生命上限的100%',
    ability: { tid: 354060171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354060171, type_des: 9, show_name: 6505245, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400900, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354060172',
    name: '潜能蕴养',
    type: 'Mastery',
    description: '每回合首次释放终结技后降低敌方随机一人1点天极值；\n自身血量首次低于50%时，将提升30%的反击伤害，持续至回合结束',
    ability: { tid: 354060172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354060172, type_des: 9, show_name: 6505246, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400901, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354060173',
    name: '核心突破',
    type: 'Mastery',
    description: '【流星火雨】将使所有目标的【僵直】立即转化为【倾泻】状态；\n【迪迪】退场后，奈奈子将立即回到满血状态，无视治疗减益效果；',
    ability: { tid: 354060173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354060173, type_des: 9, show_name: 6505247, skill_icon: 'mastery_skill_red_01.png', text: 604400902, detail_text: 0 },
    effectType: 'heal',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354060174',
    name: '极意自现',
    type: 'Mastery',
    description: '每回合自身普攻/绝招行动后额外获得1点天极值；\n反击时额外降低敌方5%的防御，最高降低至30%，每回合重置',
    ability: { tid: 354060174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354060174, type_des: 9, show_name: 6505248, skill_icon: 'mastery_skill_red_02.png', text: 604400903, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354060175',
    name: '真我超越',
    type: 'Mastery',
    description: '【迪迪】退出战场后，将立即重新召唤进入战场协同作战，1场战斗仅可重新召唤1次；\n【迪迪】每次退场后，奈奈子额外获得30%的攻击力提升',
    ability: { tid: 354060175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354060175, type_des: 9, show_name: 6505249, skill_icon: 'mastery_skill_red_03.png', text: 604400904, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
];

export const RULES = [
  {
    skillId: '3504060161',
    kind: 'super-hp',
    requires: ['额外获得自身生命上限50%的【超凡生命】'],
    evidence: '战斗开始前，额外获得自身生命上限50%的【超凡生命】',
    config: { ratio: 0.5, singleHitCap: true },
  },
  {
    skillId: '354060171',
    kind: 'super-hp',
    requires: ['超凡生命', /超凡生命(?:将)?提升至生命上限的100%/],
    evidence: '自身超凡生命将提升至生命上限的100%',
    config: { ratio: 1, singleHitCap: true },
  },
  {
    skillId: '354060171',
    kind: 'summon-guard',
    requires: ['召唤【迪迪】', '致命伤害', '累计承受超过自身生命上限100%时退场', '迪迪持续3回合'],
    evidence: '召唤【迪迪】协同作战：小迪无法被选中，继承奈奈子全额攻击力和生命，致命伤害由迪迪承担，累计100%退场，持续3回合',
    config: { hpRatio: 1, absorbLimitRatio: 1, rounds: 3, replaceTriggers: true },
  },
  {
    skillId: '354060175',
    kind: 'summon-resummon',
    requires: ['【迪迪】退出战场后', '重新召唤', '1场战斗仅可重新召唤1次', '额外获得30%的攻击力提升'],
    evidence: '【迪迪】退出战场后立即重新召唤（每场1次）；每次退场奈奈子额外+30%攻击力',
    config: { resummonTimes: 1, attackBonusPerLeave: 0.3, replaceTriggers: true },
  },
  {
    skillId: '2504060113',
    kind: 'h5040601-ultimate',
    requires: ['敌方全体造成130%魔法伤害', '【绯梦惊雷】'],
    evidence: '130%全体魔伤+50%僵直+全队【炽恋】；受击60%反击【绯梦惊雷】(220%魔伤+50%僵直，每回合6次)；每2次【绯梦惊雷】免费终结技（每回合3次）',
    config: {},
  },
  {
    skillId: '2504060123',
    kind: 'h5040601-tianji',
    requires: ['消耗3点天极值，对敌方全体造成138%魔法伤害', '自身受到伤害结果降低70%，持续2回合'],
    evidence: '全体138%魔伤+50%僵直+每层僵直5%最大生命流失(限40%攻)/倾泻15%最大生命流失(限120%攻)；每3次绯梦惊雷免费天极技（每回合2次）；开局减伤70%持续2回合',
    config: {},
  },
  {
    skillId: '4504060161',
    kind: 'h5040601-awakening-1',
    requires: ['反击必定暴击', '将随机解除1个非强效控制效果'],
    evidence: '反击必暴且1-3次绯梦惊雷；免费终结技上限升至5次；反击前解1个非强效控制（每回合3次）',
    config: {},
  },
  {
    skillId: '4504060162',
    kind: 'h5040601-awakening-2',
    requires: ['并且每次反击将必定连续释放3次的【绯梦惊雷】', '最高可叠加至60%，每回合重置'],
    evidence: '反击僵直概率翻倍且必连发3次绯梦惊雷；免费天极技上限升至3次；免疫僵直/倾泻；每次反击+3%伤害加成/减免（上限60%，回合重置）',
    config: {},
  },
  {
    skillId: '4504060163',
    kind: 'h5040601-awakening-3',
    requires: ['反击回合限制次数提升至9次', '天极技、终结技添加'],
    evidence: '反击上限9次；绯梦惊雷附10%目标最大生命真伤(限100%攻)；天极技与终结技僵直概率100%',
    config: {},
  },
  {
    skillId: '354060172',
    kind: 'tianji-drain',
    requires: ['每回合首次释放终结技后降低敌方随机一人1点天极值'],
    evidence: '每回合首次释放终结技后降低敌方随机一人1点天极值',
    config: { amount: 1 },
  },
  {
    skillId: '354060172',
    kind: 'h5040601-mastery-2',
    requires: ['自身血量首次低于50%时，将提升30%的反击伤害'],
    evidence: '自身血量首次低于50%时，提升30%反击伤害至回合结束',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354060173',
    kind: 'h5040601-mastery-3',
    requires: ['【流星火雨】将使所有目标的【僵直】立即转化为【倾泻】状态', '【迪迪】退场后，奈奈子将立即回到满血状态'],
    evidence: '【流星火雨】将所有目标【僵直】立即转为【倾泻】；【迪迪】退场后奈奈子无视减疗回满血',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354060174',
    kind: 'tianji-gain',
    requires: ['每回合自身普攻/绝招行动后额外获得1点天极值'],
    evidence: '每回合自身普攻/绝招行动后额外获得1点天极值',
    config: { amount: 1 },
  },
  {
    skillId: '354060174',
    kind: 'h5040601-mastery-4',
    requires: ['反击时额外降低敌方5%的防御，最高降低至30%，每回合重置'],
    evidence: '反击时额外降低敌方5%防御（上限30%，每回合重置）',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h5040601-ultimate': ({ unit }) => {
    ensurePourHooks(unit);
    const np = proprietaryOf(unit);
    np.h5040601ThunderCount = 0;

    // Ultimate resolution: 50% (100% Aw3) 【僵直】 + all allies 【炽恋】 (2 charges)
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || Number(payload?.skill?.id) !== 2504060113) return false;
      const stiffChance = hasAw3(unit) ? 1.0 : 0.50;
      for (const enemy of livingEnemies(state, unit.team)) {
        const roll = typeof state?.random === 'function' ? state.random() : 0.5;
        if (roll < stiffChance) applyStiff(unit, enemy, state, 1);
      }
      for (const ally of livingTeam(state, unit.team)) {
        proprietaryOf(ally).h5040601ArdentCharges = 2;
        ally.buffs ??= [];
        upsertModifier(ally.buffs, {
          id: ARDENT_LOVE_ID,
          type: 'ardent-love',
          durationType: 'permanent',
          source: unit.id,
          sourceSkill: '2504060113',
        }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
      }
      return null;
    }, {});

    // 【炽恋】 damage cap + 奈奈子 counter-attack 【绯梦惊雷】
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      const target = payload?.target;
      const harm = payload?.harm;
      if (!target || !harm || harm.dodged || harm.isStatusTick || harm.isConduction) return false;

      // 1) 【炽恋】 cap for any ally
      if (target.team === unit.team && (target.proprietary?.h5040601ArdentCharges || 0) > 0) {
        const maxHp = effectiveMaxHp(target);
        if ((harm.oldHp / Math.max(1, maxHp)) < 0.50 || (target.hp / Math.max(1, maxHp)) < 0.50) {
          const cap = Math.floor(maxHp * 0.25);
          const hpDmg = Number(harm.hpDamage ?? 0);
          if (hpDmg > cap) {
            const refund = hpDmg - cap;
            if (!target.alive && harm.oldHp > 0) target.alive = true;
            target.hp = Math.min(maxHp, (target.hp || 0) + refund);
            target.proprietary.h5040601ArdentCharges -= 1;
            if (target.proprietary.h5040601ArdentCharges <= 0) {
              removeModifierById(target.buffs, ARDENT_LOVE_ID, unit.id);
            }
          }
        }
      }

      // 2) Nanaiko takes damage from an enemy adventurer -> 60% counter 【绯梦惊雷】
      if (target.id !== unit.id || !unit.alive) return false;
      const attacker = payload?.actor;
      if (!attacker?.alive || attacker.team === unit.team) return false;
      if (payload?.actionType === 'artifact') return false;

      const round = Number(state?.round ?? 1);
      const maxCounters = hasAw3(unit) ? 9 : 6;
      const cKey = counterKey('h5040601-counter', round, unit.id);
      if (readCounter(unit, cKey) >= maxCounters) return false;

      const roll = typeof state?.random === 'function' ? state.random() : 0.5;
      if (roll >= 0.60) return false;
      bumpCounter(unit, cKey, 1);

      const aw1 = hasAw1(unit);
      const aw2 = hasAw2(unit);
      const aw3 = hasAw3(unit);
      const m4 = hasM4(unit);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;

      // Aw1: before counter, cleanse 1 non-strong control (max 3/round)
      if (aw1 && unit.debuffs?.length) {
        const clKey = counterKey('h5040601-aw1-cleanse', round, unit.id);
        if (readCounter(unit, clKey) < 3) {
          const idx = unit.debuffs.findIndex(d => NON_STRONG_CONTROLS.has(d.statusType ?? d.type));
          if (idx >= 0) {
            unit.debuffs.splice(idx, 1);
            bumpCounter(unit, clKey, 1);
          }
        }
      }

      // Number of 【绯梦惊雷】 hits: base 1, Aw1 1-3, Aw2 fixed 3
      let hits = 1;
      if (aw2) hits = 3;
      else if (aw1) {
        const r = typeof state?.random === 'function' ? state.random() : 0.5;
        hits = 1 + Math.min(2, Math.floor(r * 3));
      }

      const counterDmgMult = 2.20 * (np.h5040601M2CounterBoostRound === round ? 1.30 : 1.0);
      const stiffChance = aw2 ? 1.0 : 0.50;
      const actions = [];

      if (aw1) {
        unit.buffs ??= [];
        upsertModifier(unit.buffs, {
          id: TEMP_CRIT_BUFF_ID,
          statType: 'crit-rate',
          magnitude: 1.0,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '4504060161',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }

      for (let i = 0; i < hits; i++) {
        if (!unit.alive) break;
        if (attacker.alive) {
          const start = state.events?.length;
          dealBonusDamage(unit, attacker, effectiveAttack(unit) * counterDmgMult, state, {
            actionId, canCrit: true, isStatusTick: false,
          });
          if (aw3 && attacker.alive) {
            const extraTrue = Math.min(Math.floor(effectiveMaxHp(attacker) * 0.10), Math.floor(effectiveAttack(unit)));
            dealBonusDamage(unit, attacker, extraTrue, state, {
              actionId, isTrueDamage: true, prompt: PROMPT.HARM_REAL, parentAimId: attacker.id
            });
          }
          reportTriggeredHits(state, unit, start, 6504060103, 7);
          if (attacker.alive) {
            const sRoll = typeof state?.random === 'function' ? state.random() : 0.5;
            if (sRoll < stiffChance) applyStiff(unit, attacker, state, 1);
          }
          if (m4 && attacker.alive) {
            attacker.debuffs ??= [];
            upsertModifier(attacker.debuffs, {
              id: M4_DEF_DOWN_ID,
              statType: 'defense-percent',
              magnitude: -0.05,
              durationType: 'timed',
              duration: 1,
              remainingRounds: 1,
              source: unit.id,
              sourceSkill: '354060174',
            }, { maxStacks: 6, stacksToAdd: 1, round });
          }
        }

        np.h5040601ThunderCount += 1;

        // Every 2 【绯梦惊雷】 -> free ultimate (limit 3/round base, 5/round Aw1)
        if (np.h5040601ThunderCount % 2 === 0) {
          const uKey = counterKey('h5040601-free-ult', round, unit.id);
          const uLimit = aw1 ? 5 : 3;
          if (readCounter(unit, uKey) < uLimit) {
            bumpCounter(unit, uKey, 1);
            actions.push({ kind: 'extra-action', actorId: unit.id, action: 'ultimate', reason: 'h5040601-thunder-ult' });
          }
        }

        // Every 3 【绯梦惊雷】 -> free Tianji (limit 2/round base, 3/round Aw2)
        if (hasSkill(unit, '2504060123') && np.h5040601ThunderCount % 3 === 0) {
          const tKey = counterKey('h5040601-free-tj', round, unit.id);
          const tLimit = aw2 ? 3 : 2;
          if (readCounter(unit, tKey) < tLimit) {
            bumpCounter(unit, tKey, 1);
            actions.push({ kind: 'extra-action', actorId: unit.id, action: 'tianji', reason: 'h5040601-thunder-tj' });
          }
        }

        // Every 5 【绯梦惊雷】 while 【迪迪】 is active -> 【流星火雨】
        if (hasM1(unit) && hasActiveDidi(unit) && np.h5040601ThunderCount % 5 === 0) {
          triggerMeteorRain(unit, state, actionId);
        }
      }

      if (aw1) removeModifierById(unit.buffs, TEMP_CRIT_BUFF_ID, unit.id);

      // Aw2: after counter +3% damage-bonus & damage-reduction (max 20 stacks = 60%, reset round end)
      if (aw2 && unit.alive) {
        unit.buffs ??= [];
        upsertModifier(unit.buffs, {
          id: AW2_COUNTER_BUFF_ID,
          statModifiers: { 'damage-bonus': 0.03, 'damage-reduction': 0.03 },
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '4504060162',
        }, { maxStacks: 20, stacksToAdd: 1, round });
      }

      return actions.length ? actions : null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      removeModifierById(unit.buffs, AW2_COUNTER_BUFF_ID, unit.id);
      for (const e of state?.allUnits ?? []) {
        removeModifierById(e.debuffs, M4_DEF_DOWN_ID, unit.id);
      }
      return null;
    }, {});

    return { ultimate: true };
  },

  'h5040601-tianji': ({ unit }) => {
    ensurePourHooks(unit);
    // Battle start: -70% damage taken for 2 rounds
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: TJ_OPEN_DR_ID,
      statType: 'damage-reduction',
      magnitude: 0.70,
      durationType: 'timed',
      duration: 2,
      remainingRounds: 2,
      source: unit.id,
      sourceSkill: '2504060123',
    }, { maxStacks: 1, stacksToAdd: 1, round: 1 });

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || Number(payload?.skill?.id) !== 2504060123) return false;
      const stiffChance = hasAw3(unit) ? 1.0 : 0.50;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const atk = effectiveAttack(unit);
      for (const enemy of livingEnemies(state, unit.team)) {
        const roll = typeof state?.random === 'function' ? state.random() : 0.5;
        if (roll < stiffChance) applyStiff(unit, enemy, state, 1);
        if (!enemy.alive) continue;
        if (hasModifier(enemy.debuffs, POUR_ID)) {
          const loss = Math.min(Math.floor(effectiveMaxHp(enemy) * 0.15), Math.floor(atk * 1.20));
          dealBonusDamage(unit, enemy, loss, state, { actionId, isTrueDamage: true, prompt: PROMPT.HARM_REAL });
        } else {
          const stacks = modifierStacksById(enemy.debuffs, STIFF_ID);
          if (stacks > 0) {
            const perStack = Math.min(Math.floor(effectiveMaxHp(enemy) * 0.05), Math.floor(atk * 0.40));
            dealBonusDamage(unit, enemy, perStack * stacks, state, { actionId, isTrueDamage: true, prompt: PROMPT.HARM_REAL });
          }
        }
      }
      return null;
    }, {});

    return { tianji: true };
  },

  'h5040601-awakening-1': () => ({ awakening: 1 }),

  'h5040601-awakening-2': ({ unit }) => {
    proprietaryOf(unit).immuneStiffPour = true;
    return { awakening: 2 };
  },

  'h5040601-awakening-3': () => ({ awakening: 3 }),

  'h5040601-mastery-2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      if (payload?.target?.id !== unit.id || !unit.alive) return false;
      if (unit.hp / Math.max(1, effectiveMaxHp(unit)) >= 0.50) return false;
      proprietaryOf(unit).h5040601M2CounterBoostRound = Number(state?.round ?? 1);
      return null;
    }, { oncePerBattle: true });
    return { mastery: 2 };
  },

  'h5040601-mastery-3': ({ unit, state }) => {
    wrapDidiLeaveForM3(unit, state);
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      wrapDidiLeaveForM3(unit, hookState);
      return false;
    }, {});
    return { mastery: 3 };
  },

  'h5040601-mastery-4': () => ({ mastery: 4 }),
};
