/**
 * Hero 5040101 — 夜璃 (Yeli, Quality 70 UR Assassin)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (197 【涂毒】, 198 【同命归缚】, 199 【潜伏】).
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  absorbDamage,
  addShield,
  bumpCounter,
  canGainEnergy,
  counterKey,
  destroyShield,
  effectiveAttack,
  effectiveMaxHp,
  gainTianji,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  proprietaryOf,
  readCounter,
  recordActionDamage,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 5040101;
export const HERO_NAME = '夜璃';

const POISON_COAT_ULT_ID = 'yeli-poison-coat-ult-dr';
const POISON_COAT_STATS_ID = 'yeli-poison-coat-stats';
const FATE_BOND_ID = 'yeli-fate-bond';
const SNAKE_AURA_ID = 'yeli-snake-aura-evasion';
const STEALTH_HIT_ID = '354010173-stealth-hit';

export function yeliAwakeningTier(unit) {
  const ids = new Set((unit?.skills ?? []).map(skill => String(skill.id)));
  if (ids.has('4504010163')) return 3;
  if (ids.has('4504010162')) return 2;
  if (ids.has('4504010161')) return 1;
  return 0;
}

function hasFateBond(unit) {
  return Boolean(unit?.debuffs?.some(entry => entry.id === FATE_BOND_ID));
}

function applyPoisonCoat(actor, target, state, events, actionId) {
  if (!target?.alive) return;
  const tier = yeliAwakeningTier(actor);
  // AbilityBuffDes[197]: "获得时立即摧毁目标7%的护盾值"
  destroyShield(target, 0.07, { events, sourceId: actor.id, actionId });
  target.debuffs ??= [];
  const round = Number.isFinite(Number(state?.round)) ? Number(state.round) : null;
  upsertModifier(target.debuffs, {
    id: POISON_COAT_ULT_ID,
    statType: 'damage-reduction',
    actionType: 'ultimate',
    magnitude: -0.10,
    durationType: 'timed',
    duration: 3,
    remainingRounds: 3,
    source: actor.id,
    sourceSkill: '2504010113',
  }, { maxStacks: 5, stacksToAdd: 1, round });
  const statModifiers = {
    'defense-percent': -0.03,
    'evasion': -0.03,
    ...(tier >= 2 ? { 'max-hp-percent': -0.03 } : {}),
  };
  upsertModifier(target.debuffs, {
    id: POISON_COAT_STATS_ID,
    statModifiers,
    durationType: 'timed',
    duration: 3,
    remainingRounds: 3,
    source: actor.id,
    sourceSkill: '2504010113',
  }, { maxStacks: 5, stacksToAdd: 1, round });
}

function applyFateBond(actor, target, state) {
  if (!target?.alive) return;
  const tier = yeliAwakeningTier(actor);
  target.debuffs ??= [];
  const round = Number.isFinite(Number(state?.round)) ? Number(state.round) : null;
  const existing = target.debuffs.find(entry => entry.id === FATE_BOND_ID);
  const conductionLimit = tier >= 2 ? 9 : 6;
  if (existing) {
    existing.remainingRounds = 2;
    existing.duration = 2;
    existing.appliedRound = round;
    existing.conductionLimit = Math.max(existing.conductionLimit || 6, conductionLimit);
    if (tier >= 1) {
      existing.statType = 'damage-reduction';
      existing.magnitude = -0.30;
    }
    return existing;
  }
  const entry = {
    id: FATE_BOND_ID,
    type: 'fate-bond',
    dispellable: false,
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    appliedRound: round,
    source: actor.id,
    sourceSkill: '2504010113',
    conductionLimit,
    ...(tier >= 1 ? { statType: 'damage-reduction', magnitude: -0.30 } : {}),
  };
  target.debuffs.push(entry);
  return entry;
}

function enterStealth(target, yeli, state) {
  if (!target?.alive) return;
  const p = proprietaryOf(target);
  p.stealth = true;
  p.stealthOwnerId = yeli.id;
  const hasCoreBreakthrough = (yeli.skills ?? []).some(skill => String(skill.id) === '354010173');
  if (hasCoreBreakthrough) {
    target.buffs ??= [];
    upsertModifier(target.buffs, {
      id: STEALTH_HIT_ID,
      statType: 'hit-rate',
      magnitude: 0.20,
      durationType: 'permanent',
      source: yeli.id,
      sourceSkill: '354010173',
    }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
  }
}

function exitStealth(holder, yeli, state, events) {
  const p = proprietaryOf(holder);
  if (!p.stealth) return false;
  p.stealth = false;
  removeModifierById(holder.buffs, STEALTH_HIT_ID, yeli.id);

  if (holder.id !== yeli.id) return true;

  const skillIds = new Set((yeli.skills ?? []).map(skill => String(skill.id)));
  const yeliProp = proprietaryOf(yeli);

  // 354010173 核心突破: 退出潜伏时永久获得60%最终伤害减免，并传递潜伏给除自身外我方攻击最高单位（每场1次）
  if (skillIds.has('354010173')) {
    yeli.buffs ??= [];
    upsertModifier(yeli.buffs, {
      id: '354010173-exit-dr',
      statType: 'damage-reduction',
      magnitude: 0.60,
      durationType: 'permanent',
      source: yeli.id,
      sourceSkill: '354010173',
    }, { maxStacks: 1, stacksToAdd: 1, round: state?.round ?? null });
    if (!yeliProp.stealthTransferred) {
      const candidate = livingTeam(state, yeli.team)
        .filter(ally => ally.id !== yeli.id)
        .sort((a, b) => effectiveAttack(b) - effectiveAttack(a) || a.loc - b.loc || a.id - b.id)[0];
      if (candidate) {
        yeliProp.stealthTransferred = true;
        enterStealth(candidate, yeli, state);
      }
    }
  }

  // 354010175 真我超越: 退出潜伏时免疫后续能量削减及后续2次控制，为我方全体恢复1000能量和1点天极值
  if (skillIds.has('354010175') && !yeliProp.transcendenceTriggered) {
    yeliProp.transcendenceTriggered = true;
    yeliProp.immuneEnergyLoss = true;
    yeliProp.controlImmunityCharges = 2;
    for (const ally of livingTeam(state, yeli.team)) {
      if (canGainEnergy(ally)) {
        ally.energy = Math.min(1000, (ally.energy || 0) + 1000);
      }
      gainTianji(ally, 1, { events, reason: 'yeli-stealth-exit' });
    }
  }
  return true;
}

function ensureYeliStealth(unit, state) {
  const yeliProp = proprietaryOf(unit);
  if (yeliProp.yeliStealthRegistered) return;
  yeliProp.yeliStealthRegistered = true;
  enterStealth(unit, unit, state);
  registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
    if (payload?.extra) return false;
    const actor = payload?.actor;
    if (!actor?.proprietary?.stealth || actor.proprietary.stealthOwnerId !== unit.id) return false;
    exitStealth(actor, unit, hookState, hookState?.events);
    return null;
  }, {});
  registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
    const killer = payload?.killer;
    if (!killer?.proprietary?.stealth || killer.proprietary.stealthOwnerId !== unit.id) return false;
    exitStealth(killer, unit, hookState, hookState?.events);
    return null;
  }, {});
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2504010113',
    name: '渊起玄蛇',
    type: 'Ultimate',
    description: '对敌方后排造成攻击力148%的法术伤害，对目标添加1层{0}，并有35%概率对目标添加{1}，若目标已拥有{1}，则额外添加1层{0}',
    ability: { tid: 2504010113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2504010113, type_des: 3, show_name: 602501348, skill_icon: 'icon_yingxiong_yuanqixuanshe.png', text: 601501124, detail_text: 0 },
    effectType: 'damage',
    targetType: 'priority-back-row',
    energyCost: 1000,
    effects: [{
      targetGroup: 'hit-enemies',
      target: { targetType: 'priority-back-row' },
      effect: { type: 'damage', damageType: 'magical', multiplier: 1.48, canCrit: true },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1,
    }],
  }),
  makeCatalogSkill({
    id: '2504010123',
    name: '噬世之宴',
    type: 'Ultimate',
    description: '消耗3点天极值，对敌方全体造成130%攻击力的法术伤害，若触发暴击，则额外降低目标10%的能量恢复率（最高可叠加至50%，持续2回合），并使我方全体角色下次终结技伤害无视35%防御；每回合自身首次释放天极技时，额外附带50%最终暴击率\n战斗开始前将激活【虚像蛇影】光环：我方全体提升35%最终闪避率，自身连续2次被冒险者攻击命中且未触发闪避时，下次将触发必定闪避，每人每回合限触发5次，我方触发闪避后将回复自身最大生命值15%的生命，溢出的治疗转化为护盾，每人每回合限回复5次；己方每次闪避后，夜璃固定回复250点能量值（每回合最多回复2500点），并额外提升10%无视防御，最高提升至100%，回合结束时移除。夜璃死亡后，【虚像蛇影】光环效果将会移除',
    ability: { tid: 2504010123, type: 2, dmg_type: 3, effect_type: 1, run_type: 5 },
    abilityDes: { tid: 2504010123, type_des: 3, show_name: 602501349, skill_icon: 'icon_yingxiong_shishizhiyan.png', text: 601501125, detail_text: 0 },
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
    id: '3504010161',
    name: '超凡奥义',
    type: 'Passive',
    description: '战斗开始前，额外获得自身生命上限50%的【超凡生命】：自身受到伤害且无任何护盾时，优先使用超凡生命进行抵挡，超凡生命存在期间受到的单次伤害无法超过自身剩余的超凡生命\n专精1：自身超凡生命将提升至生命上限的100%',
    ability: { tid: 3504010161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3504010161, type_des: 16, show_name: 602501358, skill_icon: 'icon_yingxiong_chaofanzoyi.png', text: 601504000, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504010161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【虚像蛇影】光环增强：己方每次触发闪避后，夜璃提升的无视防御将持续至战斗结束；己方每累计闪避8次，夜璃将额外释放1次终结技，每回合限制释放3次\n首回合开始时，立即对敌方后排随机两个单位添加{0}，{0}将额外降低目标30%最终伤害减免',
    ability: { tid: 4504010161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504010161, type_des: 4, show_name: 602501355, skill_icon: 'Icon_Skill_juexing.png', text: 601503210, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504010162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '首回合开始时，立即对敌方后排所有单位添加{0}，终结技添加{0}的概率翻倍；{0}单位每回合可传导伤害的次数提升至9次\n每层{1}将额外降低目标3%的生命上限系数',
    ability: { tid: 4504010162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504010162, type_des: 4, show_name: 602501356, skill_icon: 'Icon_Skill_juexing.png', text: 601503211, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504010163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '首回合开始时，额外为敌方前排中攻击最高的冒险者添加{0}\n【虚像蛇影】光环效果增强：我方除夜璃外的冒险者成功闪避后，夜璃将为其固定回复250点能量值，每人每回合限制触发5次；己方每次闪避后，夜璃为自身提升5%的所有伤害加成，最高提升至50%，持续至战斗结束',
    ability: { tid: 4504010163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504010163, type_des: 4, show_name: 602501357, skill_icon: 'Icon_Skill_juexing.png', text: 601503212, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354010171',
    name: '本源感知',
    type: 'Mastery',
    description: '战斗开始时，自身立即进入{0}状态；\n自身超凡生命将提升至生命上限的100%',
    ability: { tid: 354010171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354010171, type_des: 9, show_name: 6505245, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400400, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
];

export const RULES = [
  {
    skillId: '3504010161', kind: 'super-hp',
    requires: ['额外获得自身生命上限50%的【超凡生命】'],
    evidence: '战斗开始前，额外获得自身生命上限50%的【超凡生命】：超凡生命存在期间受到的单次伤害无法超过自身剩余的超凡生命',
    config: { ratio: 0.5, singleHitCap: true }
  },
  {
    skillId: '354010171', kind: 'super-hp',
    requires: ['自身超凡生命将提升至生命上限的100%'],
    evidence: '自身超凡生命将提升至生命上限的100%',
    config: { ratio: 1, singleHitCap: true }
  },
  {
    skillId: '354010171', kind: 'yeli-stealth',
    requires: ['战斗开始时，自身立即进入'],
    evidence: '战斗开始时，自身立即进入【潜伏】状态',
    config: {}
  },
  {
    skillId: '354010173', kind: 'yeli-stealth-upgrade',
    requires: ['自身退出【潜伏】状态时，永久获得60%的最终伤害减免'],
    evidence: '自身退出【潜伏】状态时，永久获得60%的最终伤害减免，并将【潜伏】传递给自身外的我方攻击最高单位，1场战斗仅能传递1次；处于【潜伏】状态的角色额外提升20%最终命中率',
    config: { replaceTriggers: true }
  },
  {
    skillId: '354010174', kind: 'shield-destroy',
    requires: ['自身释放终结技前，额外摧毁敌方全体15%的护盾，每回合限触发4次'],
    evidence: '自身释放终结技前，额外摧毁敌方全体15%的护盾，每回合限触发4次',
    config: { mode: 'hook', on: 'ultimate', scope: 'all-enemies', ratio: 0.15, maxPerRound: 4 }
  },
  {
    skillId: '354010175', kind: 'yeli-stealth-upgrade',
    requires: ['自身退出【潜伏】状态时，将免疫后续的能量削减效果和后续的2次控制效果'],
    evidence: '自身退出【潜伏】状态时，将免疫后续的能量削减效果和后续的2次控制效果，并为我方全体角色恢复1000点能量值和1点天极值',
    config: { replaceTriggers: true }
  },
  {
    skillId: '2504010113', kind: 'yeli-ultimate-venom',
    requires: ['对敌方后排造成攻击力148%的法术伤害'],
    evidence: '对敌方后排造成攻击力148%的法术伤害，对目标添加1层【涂毒】，并有35%概率对目标添加【同命归缚】，若目标已拥有【同命归缚】，则额外添加1层【涂毒】',
    config: {}
  },
  {
    skillId: '2504010123', kind: 'yeli-tianji-feast',
    requires: ['【虚像蛇影】光环', '我方全体提升35%最终闪避率'],
    evidence: '消耗3点天极值，对敌方全体造成130%攻击力的法术伤害，若触发暴击，则额外降低目标10%的能量恢复率（最高可叠加至50%，持续2回合），并使我方全体角色下次终结技伤害无视35%防御；每回合自身首次释放天极技时，额外附带50%最终暴击率；战斗开始前激活【虚像蛇影】光环',
    config: {}
  },
  {
    skillId: '4504010161', kind: 'yeli-awakening',
    requires: ['首回合开始时，立即对敌方后排随机两个单位添加'],
    evidence: '首回合开始时，立即对敌方后排随机两个单位添加【同命归缚】，【同命归缚】额外降低目标30%最终伤害减免',
    config: { tier: 1 }
  },
  {
    skillId: '4504010162', kind: 'yeli-awakening',
    requires: ['首回合开始时，立即对敌方后排所有单位添加'],
    evidence: '首回合开始时，立即对敌方后排所有单位添加【同命归缚】，终结技概率翻倍，传导次数提升至9次，每层【涂毒】额外降低3%生命上限系数',
    config: { tier: 2 }
  },
  {
    skillId: '4504010163', kind: 'yeli-awakening',
    requires: ['首回合开始时，额外为敌方前排中攻击最高的冒险者添加'],
    evidence: '首回合开始时，额外为敌方前排中攻击最高的冒险者添加【同命归缚】；我方除夜璃外闪避后回250能量；己方每次闪避夜璃+5%伤害加成（上限50%）',
    config: { tier: 3 }
  },
];

export const HANDLERS = {
  'yeli-stealth-upgrade': ({ unit, state }) => {
    ensureYeliStealth(unit, state);
    return { active: true, stealth: true };
  },

  'yeli-stealth': ({ unit, state }) => {
    ensureYeliStealth(unit, state);
    return { stealth: true };
  },

  'yeli-ultimate-venom': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id) return false;
      if (Number(payload?.skill?.id) !== 2504010113) return false;
      const targetIds = new Set(state?.actionContext?.targetIds ?? []);
      if (!targetIds.size) return false;
      const tier = yeliAwakeningTier(unit);
      const bondChance = tier >= 2 ? 0.70 : 0.35;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      for (const target of livingEnemies(state, unit.team)) {
        if (!targetIds.has(target.id)) continue;
        applyPoisonCoat(unit, target, state, state?.events, actionId);
        if (hasFateBond(target)) {
          applyPoisonCoat(unit, target, state, state?.events, actionId);
          applyFateBond(unit, target, state);
        } else if ((state?.random ? state.random() : 0.5) < bondChance) {
          applyFateBond(unit, target, state);
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      const harm = payload?.harm;
      const target = payload?.target;
      if (!harm || !target || harm.isConduction || harm.isStatusTick || harm.dodged) return false;
      const actionType = payload?.actionType;
      if (actionType !== 'attack' && actionType !== 'ultimate') return false;
      const bond = target.debuffs?.find(entry => entry.id === FATE_BOND_ID && entry.source === unit.id);
      if (!bond) return false;
      const baseValue = Number(harm.value ?? 0);
      if (!(baseValue > 0)) return false;
      const ratio = actionType === 'ultimate' ? 0.25 : 0.15;
      const conductionDamage = Math.max(1, Math.floor(baseValue * ratio));
      const round = Number(state?.round ?? 1);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      const srcId = payload?.actor?.id ?? unit.id;
      const events = state?.events;

      for (const peer of livingTeam(state, target.team)) {
        if (peer.id === target.id) continue;
        const peerBond = peer.debuffs?.find(entry => entry.id === FATE_BOND_ID && entry.source === unit.id);
        if (!peerBond) continue;
        const limit = peerBond.conductionLimit || 6;
        const key = counterKey('yeli-conduct', round, peer.id);
        if (readCounter(unit, key) >= limit) continue;
        bumpCounter(unit, key, 1);

        const oldShield = peer.shield || 0;
        const applied = absorbDamage(peer, conductionDamage, { events, sourceId: srcId, actionId });
        const absorbed = applied.absorbed + applied.superAbsorbed + applied.summonAbsorbed;
        const hpDamage = recordActionDamage(payload?.actor ?? unit, peer, applied.oldHp, peer.hp, absorbed, state);
        if (Array.isArray(events)) {
          events.push({
            kind: 'damage',
            id: actionId,
            harms: [{
              aimId: peer.id,
              srcId,
              value: applied.damage,
              hpDamage,
              absorbed,
              critical: false,
              oldHp: applied.oldHp,
              hp: peer.hp,
              oldShield,
              shield: peer.shield,
              ...(applied.oldSuperHp || applied.newSuperHp ? { oldCfHp: applied.oldSuperHp, cfHp: applied.newSuperHp } : {}),
              prompt: PROMPT.HARM_CONDUCTION,
              isConduction: true,
              isStatusTick: true,
            }]
          });
          if (applied.oldHp > 0 && peer.hp === 0) {
            events.push({ kind: 'death', id: actionId, srcId, aimId: peer.id, count: 1 });
            removeModifierById(peer.debuffs, FATE_BOND_ID);
          }
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload) => {
      const dead = payload?.unit;
      if (!dead) return false;
      removeModifierById(dead.debuffs, FATE_BOND_ID);
      return null;
    }, {});

    return { ultimateVenom: true };
  },

  'yeli-tianji-feast': ({ unit, state }) => {
    const auraProp = proprietaryOf(unit);
    auraProp.snakeAuraActive = true;

    for (const ally of livingTeam(state, unit.team)) {
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: SNAKE_AURA_ID,
        statType: 'evasion',
        magnitude: 0.35,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '2504010123',
      }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    }

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      if (payload?.unit?.id !== unit.id) return false;
      auraProp.snakeAuraActive = false;
      for (const ally of hookState?.allUnits ?? []) {
        if (ally.team !== unit.team) continue;
        removeModifierById(ally.buffs, SNAKE_AURA_ID, unit.id);
        if (ally.proprietary) ally.proprietary.guaranteedDodgeReady = false;
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'tianji') return false;
      const round = Number(hookState?.round ?? 1);
      const key = counterKey('yeli-first-tianji-crit', round, unit.id);
      if (readCounter(unit, key) > 0) return false;
      bumpCounter(unit, key, 1);
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: '2504010123-first-tianji-crit',
        statType: 'crit-rate',
        actionType: 'tianji',
        magnitude: 0.50,
        durationType: 'trigger-count',
        remainingTriggers: 1,
        trigger: 'tianji',
        source: unit.id,
        sourceSkill: '2504010123',
      }, { maxStacks: 1, stacksToAdd: 1, round });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'tianji') return false;
      if (!payload?.harm?.critical) return false;
      const target = payload?.target;
      const round = Number(hookState?.round ?? 1);
      if (target?.alive) {
        target.debuffs ??= [];
        upsertModifier(target.debuffs, {
          id: '2504010123-energy-reduce',
          statType: 'energy-bonus',
          magnitude: -0.10,
          durationType: 'timed',
          duration: 2,
          remainingRounds: 2,
          source: unit.id,
          sourceSkill: '2504010123',
        }, { maxStacks: 5, stacksToAdd: 1, round });
      }
      if (hookState?.actionContext) hookState.actionContext.yeliTianjiCrit = true;
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'tianji') return false;
      removeModifierById(unit.buffs, '2504010123-first-tianji-crit', unit.id);
      if (hookState?.actionContext?.yeliTianjiCrit) {
        const round = Number(hookState?.round ?? 1);
        for (const ally of livingTeam(hookState, unit.team)) {
          ally.buffs ??= [];
          upsertModifier(ally.buffs, {
            id: '2504010123-ally-ignore-def',
            statType: 'ignore-defense',
            actionType: 'ultimate',
            magnitude: 0.35,
            durationType: 'trigger-count',
            remainingTriggers: 1,
            trigger: 'ultimate',
            unique: true,
            refresh: true,
            source: unit.id,
            sourceSkill: '2504010123',
          }, { maxStacks: 1, stacksToAdd: 1, round });
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      if (!unit.alive || !auraProp.snakeAuraActive) return false;
      const target = payload?.target;
      const harm = payload?.harm;
      if (!target?.alive || target.team !== unit.team) return false;
      if (!harm || harm.dodged || harm.isStatusTick || harm.isConduction) return false;
      if (payload?.actionType === 'artifact') return false;
      if (payload?.actor?.team === unit.team) return false;

      const round = Number(hookState?.round ?? 1);
      const targetProp = proprietaryOf(target);
      targetProp.yeliHitStreak = (targetProp.yeliHitStreak || 0) + 1;
      if (targetProp.yeliHitStreak >= 2) {
        const key = counterKey('yeli-guar-dodge', round, target.id);
        if (readCounter(unit, key) < 5) {
          bumpCounter(unit, key, 1);
          targetProp.yeliHitStreak = 0;
          targetProp.guaranteedDodgeReady = true;
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ON_DODGE, (owner, payload, hookState) => {
      if (!unit.alive || !auraProp.snakeAuraActive) return false;
      const target = payload?.target;
      if (!target?.alive || target.team !== unit.team) return false;
      const round = Number(hookState?.round ?? 1);
      const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;
      const events = hookState?.events;
      const tier = yeliAwakeningTier(unit);

      proprietaryOf(target).yeliHitStreak = 0;

      const healKey = counterKey('yeli-dodge-heal', round, target.id);
      if (readCounter(unit, healKey) < 5) {
        bumpCounter(unit, healKey, 1);
        const rawHeal = Math.max(1, Math.floor(effectiveMaxHp(target) * 0.15));
        const oldHp = target.hp;
        const missing = Math.max(0, target.maxHp - oldHp);
        const actualHeal = Math.min(missing, rawHeal);
        const overflow = rawHeal - actualHeal;
        if (actualHeal > 0) {
          target.hp = oldHp + actualHeal;
          if (Array.isArray(events)) {
            events.push({
              kind: 'heal', type: 'heal', id: actionId,
              srcId: unit.id, aimId: target.id, actor: unit.id, target: target.id,
              value: rawHeal, actualHeal, oldHp, hp: target.hp, newHp: target.hp,
              oldShield: target.shield || 0, shield: target.shield || 0,
              isAbilityAim: false,
            });
          }
        }
        if (overflow > 0) {
          addShield(target, overflow);
          if (Array.isArray(events)) {
            events.push({ kind: 'shield', id: actionId, aimId: target.id, shield: target.shield });
          }
        }
      }

      const energyKey = counterKey('yeli-dodge-energy', round, unit.id);
      if (readCounter(unit, energyKey) < 2500 && canGainEnergy(unit)) {
        bumpCounter(unit, energyKey, 250);
        unit.energy = Math.min(1000, (unit.energy || 0) + 250);
      }
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: '2504010123-dodge-ignore-def',
        statType: 'ignore-defense',
        magnitude: 0.10,
        durationType: tier >= 1 ? 'permanent' : 'timed',
        duration: tier >= 1 ? 0 : 1,
        remainingRounds: tier >= 1 ? 0 : 1,
        source: unit.id,
        sourceSkill: '2504010123',
      }, { maxStacks: 10, stacksToAdd: 1, round });

      if (tier >= 3) {
        if (target.id !== unit.id && canGainEnergy(target)) {
          const allyEnergyKey = counterKey('yeli-ally-dodge-energy', round, target.id);
          if (readCounter(unit, allyEnergyKey) < 5) {
            bumpCounter(unit, allyEnergyKey, 1);
            target.energy = Math.min(1000, (target.energy || 0) + 250);
          }
        }
        upsertModifier(unit.buffs, {
          id: '4504010163-dodge-dmg',
          statType: 'damage-bonus',
          magnitude: 0.05,
          durationType: 'permanent',
          source: unit.id,
          sourceSkill: '4504010163',
        }, { maxStacks: 10, stacksToAdd: 1, round });
      }

      if (tier >= 1) {
        auraProp.yeliTotalDodges = (auraProp.yeliTotalDodges || 0) + 1;
        if (auraProp.yeliTotalDodges % 8 === 0) {
          const ultKey = counterKey('yeli-dodge-free-ult', round, unit.id);
          if (readCounter(unit, ultKey) < 3) {
            bumpCounter(unit, ultKey, 1);
            return { kind: 'extra-action', actorId: unit.id, action: 'ultimate', reason: 'yeli-awakening-dodge-ult' };
          }
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, () => {
      if (yeliAwakeningTier(unit) >= 1) return false;
      removeModifierById(unit.buffs, '2504010123-dodge-ignore-def', unit.id);
      return null;
    }, {});

    return { aura: '虚像蛇影' };
  },

  'yeli-awakening': ({ unit, rule }) => {
    const tier = Number(rule.config.tier ?? 1);
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (Number(payload?.round) !== 1 || !unit.alive) return false;
      const enemies = livingEnemies(state, unit.team);
      const backRow = enemies.filter(e => e.loc >= 4 && e.loc <= 6).sort((a, b) => a.loc - b.loc);
      const frontRow = enemies.filter(e => e.loc >= 1 && e.loc <= 3);
      if (tier >= 2) {
        for (const enemy of backRow) applyFateBond(unit, enemy, state);
      } else {
        const pool = [...backRow];
        for (let count = 0; count < 2 && pool.length; count++) {
          const index = Math.floor((state?.random ? state.random() : 0) * pool.length);
          const picked = pool.splice(Math.min(pool.length - 1, Math.max(0, index)), 1)[0];
          applyFateBond(unit, picked, state);
        }
      }
      if (tier >= 3 && frontRow.length) {
        const highestFront = [...frontRow].sort((a, b) =>
          effectiveAttack(b) - effectiveAttack(a) || a.loc - b.loc || a.id - b.id)[0];
        if (highestFront) applyFateBond(unit, highestFront, state);
      }
      return null;
    }, { oncePerBattle: true });
    return { awakeningTier: tier };
  },
};
