/**
 * Hero 2040101 — 赤霄 (Chixiao, Quality 60 UR Assault)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (166 【龙鸣】, 167 【噬炎】, 168 【龙鳞】, 169 【焚烬】).
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  effectiveAttack,
  effectiveCritChance,
  effectiveMaxHp,
  grantEnergy,
  grantShield,
  hasModifier,
  hasSkill,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  modifierStacksById,
  proprietaryOf,
  readCounter,
  reduceEnergy,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 2040101;
export const HERO_NAME = '赤霄';

const SHIYAN_ID = 'h2040101-shiyan';
const SHIYAN_EXTRA_ID = 'h2040101-shiyan-a2';
const LONGMING_ID = 'h2040101-longming';
const LONGMING_A1_ID = 'h2040101-longming-a1';
const LONGLIN_ID = 'h2040101-longlin';
const FENJIN_ID = 'h2040101-fenjin';
const M1_BURST_ID = 'h2040101-m1-burst';
const M5_ULT_BONUS_ID = 'h2040101-m5-ult-bonus';
const M5_CONV_ID = 'h2040101-m5-crit-conv';
const DOT_TYPES = new Set(['poison', 'burn', 'bleed']);

function hasAwakening1(unit) {
  return hasSkill(unit, '4204010161');
}

function hasAwakening2(unit) {
  return hasSkill(unit, '4204010162');
}

function hasAwakening3(unit) {
  return hasSkill(unit, '4204010163');
}

function hasMastery2(unit) {
  return hasSkill(unit, '324010172');
}

function hasMastery3(unit) {
  return hasSkill(unit, '324010173');
}

function applyFenjin(chixiao, target, stacks, state) {
  if (!target?.alive || !(stacks > 0)) return;
  const maxStacks = hasMastery2(chixiao) ? 20 : 10;
  target.debuffs ??= [];
  upsertModifier(target.debuffs, {
    id: FENJIN_ID,
    type: FENJIN_ID,
    statModifiers: {
      'crit-resist': -0.05,
      'crit-damage-reduction': -0.03,
      'attack-percent': -0.01,
    },
    durationType: 'timed',
    duration: 2,
    remainingRounds: 2,
    source: chixiao.id,
    sourceSkill: '4204010161',
  }, { maxStacks, stacksToAdd: stacks, round: Number(state?.round ?? 1) });
}

function countDotLayers(unit) {
  let total = 0;
  for (const d of unit?.debuffs ?? []) {
    if (DOT_TYPES.has(d.statusType ?? d.type)) {
      total += Math.max(1, Number(d.stacks ?? 1));
    }
  }
  return total;
}

function applyLonglin(chixiao, ally, state, actionId) {
  if (!ally?.alive) return;
  const round = Number(state?.round ?? 1);
  const dotCount = countDotLayers(ally);
  const mult = 1 + Math.min(1.0, 0.10 * dotCount);
  grantShield(ally, effectiveMaxHp(chixiao) * 0.08 * mult, state, { actionId, rounds: 1 });
  ally.buffs ??= [];
  upsertModifier(ally.buffs, {
    id: LONGLIN_ID,
    type: LONGLIN_ID,
    ...(hasAwakening3(chixiao) ? { statType: 'status-resist', magnitude: 0.15 } : {}),
    durationType: 'timed',
    duration: 1,
    remainingRounds: 1,
    source: chixiao.id,
    sourceSkill: '4204010162',
  }, { maxStacks: 1, stacksToAdd: 1, round });
  proprietaryOf(ally).h2040101HasLonglin = true;
}

function detonateShiyan(chixiao, attacker, target, state, actionId) {
  if (!target?.alive || !hasModifier(target.debuffs, SHIYAN_ID)) return;
  const tp = proprietaryOf(target);
  const accDmg = Number(tp.h2040101ShiyanDamage || 0);
  const cap = Math.floor(effectiveAttack(chixiao) * 1.80);
  const raw = Math.min(cap, Math.floor(accDmg * 0.30));
  tp.h2040101ShiyanDamage = 0;
  removeModifierById(target.debuffs, SHIYAN_ID, chixiao.id);
  removeModifierById(target.debuffs, SHIYAN_EXTRA_ID, chixiao.id);
  if (raw > 0) {
    dealBonusDamage(attacker ?? chixiao, target, raw, state, {
      actionId,
      isTrueDamage: true,
      prompt: PROMPT.HARM_REAL,
    });
  }
}

function applyShiyan(chixiao, enemy, state, actionId) {
  if (!enemy?.alive) return;
  if (hasModifier(enemy.debuffs, SHIYAN_ID)) {
    // 重复获得【噬炎】时，转而受到当前生命值10%真实伤害（不超过赤霄最大生命值的10%）
    const raw = Math.min(
      Math.floor(effectiveMaxHp(chixiao) * 0.10),
      Math.floor(enemy.hp * 0.10),
    );
    dealBonusDamage(chixiao, enemy, raw, state, {
      actionId,
      isTrueDamage: true,
      prompt: PROMPT.HARM_REAL,
    });
    return;
  }
  const round = Number(state?.round ?? 1);
  enemy.debuffs ??= [];
  upsertModifier(enemy.debuffs, {
    id: SHIYAN_ID,
    type: SHIYAN_ID,
    statType: 'damage-reduction',
    actionType: 'ultimate',
    magnitude: -0.20,
    durationType: 'permanent',
    source: chixiao.id,
    sourceSkill: '2204010113',
  }, { maxStacks: 1, stacksToAdd: 1, round });
  if (hasAwakening2(chixiao)) {
    upsertModifier(enemy.debuffs, {
      id: SHIYAN_EXTRA_ID,
      statModifiers: { 'status-hit': -0.20, 'damage-reduction': -0.20 },
      durationType: 'permanent',
      source: chixiao.id,
      sourceSkill: '4204010162',
    }, { maxStacks: 1, stacksToAdd: 1, round });
  }
  proprietaryOf(enemy).h2040101ShiyanDamage = 0;
}

function applyLongming(chixiao, ally, state) {
  if (!ally?.alive) return;
  if (hasModifier(ally.buffs, LONGMING_ID)) {
    // 重复获得【龙鸣】时立刻恢复600点能量
    grantEnergy(ally, 600);
    return;
  }
  const round = Number(state?.round ?? 1);
  ally.buffs ??= [];
  upsertModifier(ally.buffs, {
    id: LONGMING_ID,
    type: LONGMING_ID,
    statModifiers: { 'energy-bonus': 0.20, 'status-resist': 0.20 },
    durationType: 'permanent',
    source: chixiao.id,
    sourceSkill: '2204010113',
  }, { maxStacks: 1, stacksToAdd: 1, round });

  if (hasAwakening1(chixiao)) {
    const enemyCount = livingEnemies(state, chixiao.team).length;
    const baseBonus = Math.min(0.20, 0.05 + 0.025 * enemyCount);
    const ap = proprietaryOf(ally);
    const isFirst = !ap.h2040101FirstLongming;
    ap.h2040101FirstLongming = true;
    const bonus = isFirst ? baseBonus * 2 : baseBonus;
    upsertModifier(ally.buffs, {
      id: LONGMING_A1_ID,
      statType: 'damage-bonus',
      magnitude: bonus,
      durationType: 'permanent',
      source: chixiao.id,
      sourceSkill: '4204010161',
    }, { maxStacks: 1, stacksToAdd: 1, round });
  }
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2204010113',
    name: '龙行天地',
    type: 'Ultimate',
    description: '对敌方全体造成83%法术伤害，转移敌方全体共计1200点能量至我方全体（转移的能量由敌方全体均摊，敌方每人最多降600点；我方每人最少恢复200点，最多恢复600点）\n为敌方全体施加{0}，并为我方全体施加{1}',
    ability: { tid: 2204010113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2204010113, type_des: 3, show_name: 602501290, skill_icon: 'Icon_Skill_chixiao_n1.png', text: 601501113, detail_text: 0, feature: [167, 166] },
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
    id: '2204010123',
    name: '罪业尽销',
    type: 'Ultimate',
    description: '消耗3点天极值，造成敌方全体130%法术伤害\n若目标拥有【噬炎】，则附加相当于目标在【噬炎】期间受到伤害总和30%的真实伤害（单个目标的伤害不超过赤霄攻击力的180%），并移除【噬炎】状态\n若造成击杀，则永久降低其3%攻击力和防御力（每个目标最多3次），并提升我方全体1%攻击力和防御力（整场战斗最多5次）\n若没有造成击杀，则恢复我方全体150点能量',
    ability: { tid: 2204010123, type: 2, dmg_type: 3, effect_type: 1, run_type: 5 },
    abilityDes: { tid: 2204010123, type_des: 3, show_name: 602501291, skill_icon: 'Icon_Skill_chixiao_l1.png', text: 601501115, detail_text: 0, feature: [] },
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
    id: '4204010161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '【龙鸣】额外提升5%伤害加成，且敌方每存活1人，额外提升2.5%，最多提升至20%，该效果在首次获得【龙鸣】时翻倍\n敌方单位对我方单位施加持续伤害效果时，赤霄为其添加1层{0}',
    ability: { tid: 4204010161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4204010161, type_des: 4, show_name: 602501297, skill_icon: 'Icon_Skill_juexing.png', text: 601503195, detail_text: 0, feature: [169] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4204010162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '我方拥有【龙鸣】的单位释放终结技后获得{0}\n{1}额外降低20%异常状态命中和20%最终伤害减免\n队友每释放2次终结技后，下次释放终结技造成伤害时也可附加【罪业尽销】的结算伤害并移除{1}',
    ability: { tid: 4204010162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4204010162, type_des: 4, show_name: 602501298, skill_icon: 'Icon_Skill_juexing.png', text: 601503196, detail_text: 0, feature: [168, 167] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '4204010163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '首回合我方全体受到的持续伤害降低40%\n{0}持续期间，额外提升15%异常状态抗性，且在移除时恢复100点能量\n释放天极技时，目标每有1层{1}，额外造成其已损失生命值5%的法术伤害（最高不超过自身攻击力的150%）',
    ability: { tid: 4204010163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4204010163, type_des: 4, show_name: 602501299, skill_icon: 'Icon_Skill_juexing.png', text: 601503197, detail_text: 0, feature: [168, 169] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '324010171',
    name: '龙行',
    type: 'Mastery',
    description: '赤霄每回合前两次终结技造成的伤害必定暴击，且最终伤害提高60%；\n进入战斗后，最终伤害加成提升5%',
    ability: { tid: 324010171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 324010171, type_des: 9, show_name: 6504115, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604400316, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '324010172',
    name: '神罚',
    type: 'Mastery',
    description: '每回合首次释放终结技后降低敌方随机一人1点天极值；\n赤霄释放终结技后也可以为敌方全体施加1层{0}，{0}层数上限提升至20层；\n进入战斗后，攻击力增幅提升5%',
    ability: { tid: 324010172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 324010172, type_des: 9, show_name: 6504116, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604400317, detail_text: 0, feature: [169] },
    effectType: 'stat-modifier',
    targetType: 'all-enemies',
  }),
  makeCatalogSkill({
    id: '324010173',
    name: '罪伞',
    type: 'Mastery',
    description: '赤霄释放的所有终结技和天极技必定暴击，且最终伤害提高60%，不再有次数限制；\n进入战斗后，暴击率提升5%和暴击伤害加成提升10%',
    ability: { tid: 324010173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 324010173, type_des: 9, show_name: 6504117, skill_icon: 'mastery_skill_blood_01.png', text: 604400318, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '324010174',
    name: '神降',
    type: 'Mastery',
    description: '每回合普攻/绝招行动后额外获得1点天极值；\n我方全体终结技伤害提高40%；\n普攻/绝招后，自身下一次终结技伤害提升15%',
    ability: { tid: 324010174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 324010174, type_des: 9, show_name: 6504118, skill_icon: 'mastery_skill_blood_02.png', text: 604400319, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '324010175',
    name: '业火',
    type: 'Mastery',
    description: '赤霄的每10%暴击率都会提高10%暴击伤害和3%无视防御，最高提高100%暴击伤害和30%无视防御；\n释放终结技时，额外附加10%暴击率和15%暴击伤害',
    ability: { tid: 324010175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 324010175, type_des: 9, show_name: 6504119, skill_icon: 'mastery_skill_blood_03.png', text: 604400320, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
];

export const RULES = [
  {
    skillId: '2204010113',
    kind: 'h2040101-ultimate',
    requires: ['转移敌方全体共计1200点能量至我方全体'],
    evidence: '龙行天地：83%法术伤害，转移敌方全体1200能量（每人最多降600；我方每人200-600），施加【噬炎】与【龙鸣】',
    config: {},
  },
  {
    skillId: '2204010123',
    kind: 'no-kill-energy',
    requires: ['若没有造成击杀，则恢复我方全体150点能量'],
    evidence: '若没有造成击杀，则恢复我方全体150点能量',
    config: { amount: 150, actionType: 'tianji' },
  },
  {
    skillId: '2204010123',
    kind: 'h2040101-tianji',
    requires: ['若目标拥有【噬炎】', '若造成击杀，则永久降低其3%攻击力和防御力'],
    evidence: '罪业尽销：结算【噬炎】累计伤害30%真伤（上限180%攻击）并移除；击杀降目标3%攻防（限3次）并提升我方全体1%攻防（限5次）',
    config: {},
  },
  {
    skillId: '4204010161',
    kind: 'h2040101-awakening-1',
    requires: ['【龙鸣】额外提升5%伤害加成', '敌方单位对我方单位施加持续伤害效果时'],
    evidence: '强化【龙鸣】增伤；敌方施加持续伤害时赤霄对其添加1层【焚烬】',
    config: {},
  },
  {
    skillId: '4204010162',
    kind: 'h2040101-awakening-2',
    requires: ['我方拥有【龙鸣】的单位释放终结技后获得', '队友每释放2次终结技后'],
    evidence: '拥有【龙鸣】的友方释放终结技后获【龙鳞】；【噬炎】额外降20%异常命中与20%减伤；队友每释放2次终结技后下次终结技结算【噬炎】',
    config: {},
  },
  {
    skillId: '4204010163',
    kind: 'h2040101-awakening-3',
    requires: ['首回合我方全体受到的持续伤害降低40%', '额外造成其已损失生命值5%的法术伤害'],
    evidence: '首回合我方受持续伤害降低40%；【龙鳞】+15%异常抗性且移除时回100能量；天极技按【焚烬】层数造成已损失生命5%法术伤害（上限150%攻击）',
    config: {},
  },
  {
    skillId: '324010171',
    kind: 'h2040101-mastery-1',
    requires: ['赤霄每回合前两次终结技造成的伤害必定暴击，且最终伤害提高60%'],
    evidence: '每回合前两次终结技必定暴击且最终伤害+60%；进入战斗最终伤害加成+5%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '324010172',
    kind: 'h2040101-mastery-2',
    requires: ['赤霄释放终结技后也可以为敌方全体施加1层', '攻击力增幅提升5%'],
    evidence: '每回合首终结技降敌随机1人1天极值；释放终结技后敌全体+1层【焚烬】（上限20层）；攻击力+5%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '324010173',
    kind: 'h2040101-mastery-3',
    requires: ['赤霄释放的所有终结技和天极技必定暴击，且最终伤害提高60%'],
    evidence: '所有终结技和天极技必定暴击且最终伤害+60%；暴击率+5%，暴击伤害+10%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '324010174',
    kind: 'h2040101-mastery-4',
    requires: ['我方全体终结技伤害提高40%', '自身下一次终结技伤害提升15%'],
    evidence: '每回合普攻/绝招行动后+1天极值；我方全体终结技伤害+40%；普攻/绝招后自身下次终结技伤害+15%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '324010175',
    kind: 'h2040101-mastery-5',
    requires: ['赤霄的每10%暴击率都会提高10%暴击伤害和3%无视防御'],
    evidence: '每10%暴击率提高10%暴伤和3%无视防御（最高100%暴伤/30%无视防御）；释放终结技附加10%暴击率和15%暴伤',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h2040101-ultimate': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      const actor = payload?.actor;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;

      // 龙行天地结算
      if (actor?.id === unit.id && Number(payload?.skill?.id) === 2204010113) {
        const enemies = livingEnemies(state, unit.team);
        const allies = livingTeam(state, unit.team);
        if (enemies.length && allies.length) {
          const perEnemy = Math.min(600, Math.floor(1200 / enemies.length));
          let drained = 0;
          for (const enemy of enemies) {
            drained += reduceEnergy(enemy, perEnemy);
          }
          const perAlly = Math.max(200, Math.min(600, Math.floor(drained / allies.length)));
          for (const ally of allies) {
            grantEnergy(ally, perAlly);
          }
        }
        for (const enemy of enemies) {
          applyShiyan(unit, enemy, state, actionId);
        }
        for (const ally of allies) {
          applyLongming(unit, ally, state);
        }
        return null;
      }

      // 龙鸣: 友方释放终结技后恢复队友50点能量（赤霄100点）并移除；觉醒2附加【龙鳞】
      if (actor && actor.team === unit.team && payload?.actionType === 'ultimate' && hasModifier(actor.buffs, LONGMING_ID)) {
        removeModifierById(actor.buffs, LONGMING_ID, unit.id);
        removeModifierById(actor.buffs, LONGMING_A1_ID, unit.id);
        for (const ally of livingTeam(state, unit.team)) {
          if (ally.id === actor.id) continue;
          grantEnergy(ally, ally.id === unit.id ? 100 : 50);
        }
        if (hasAwakening2(unit)) {
          applyLonglin(unit, actor, state, actionId);
        }
        return null;
      }
      return false;
    }, {});

    // 噬炎: 记录受到的伤害总量，以及生命>50%时终结技额外受10%伤害
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      const target = payload?.target;
      const harm = payload?.harm;
      if (!target || !harm || harm.dodged) return false;
      if (!hasModifier(target.debuffs, SHIYAN_ID)) return false;
      const val = Number(harm.value || 0);
      if (val > 0) {
        const tp = proprietaryOf(target);
        tp.h2040101ShiyanDamage = Number(tp.h2040101ShiyanDamage || 0) + val;
      }
      if (payload?.actionType === 'ultimate' && !harm.isStatusTick && target.alive && target.hp > target.maxHp * 0.5) {
        const extra = Math.floor(val * 0.10);
        if (extra > 0) {
          dealBonusDamage(payload?.actor ?? unit, target, extra, state, {
            actionId: payload?.actionId ?? state?.currentActionId ?? 0,
            isTrueDamage: true,
          });
        }
      }
      return null;
    }, {});

    // 龙鳞移除时（回合结束）觉醒3恢复100能量
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      if (!hasAwakening3(unit)) return false;
      for (const ally of livingTeam(state, unit.team)) {
        const ap = proprietaryOf(ally);
        if (ap.h2040101HasLonglin) {
          ap.h2040101HasLonglin = false;
          grantEnergy(ally, 100);
        }
      }
      return null;
    }, {});

    return { ultimate: true };
  },

  'h2040101-tianji': ({ unit }) => {
    const prop = proprietaryOf(unit);
    prop.h2040101TianjiKillBuffCount = 0;

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
      if (payload?.killer?.id !== unit.id) return false;
      if (Number(state?.currentAbilityId) !== 2204010123) return false;
      const dead = payload?.unit;
      if (dead) {
        dead.debuffs ??= [];
        upsertModifier(dead.debuffs, {
          id: 'h2040101-tianji-kill-debuff',
          statModifiers: { 'attack-percent': -0.03, 'defense-percent': -0.03 },
          dispellable: false,
          durationType: 'permanent',
          source: unit.id,
          sourceSkill: '2204010123',
        }, { maxStacks: 3, stacksToAdd: 1, round: Number(state?.round ?? 1) });
      }
      if (prop.h2040101TianjiKillBuffCount < 5) {
        prop.h2040101TianjiKillBuffCount += 1;
        for (const ally of livingTeam(state, unit.team)) {
          ally.buffs ??= [];
          upsertModifier(ally.buffs, {
            id: 'h2040101-tianji-kill-buff',
            statModifiers: { 'attack-percent': 0.01, 'defense-percent': 0.01 },
            dispellable: false,
            durationType: 'permanent',
            source: unit.id,
            sourceSkill: '2204010123',
          }, { maxStacks: 5, stacksToAdd: 1, round: Number(state?.round ?? 1) });
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id) return false;
      if (Number(payload?.skill?.id) !== 2204010123) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      for (const enemy of livingEnemies(state, unit.team)) {
        detonateShiyan(unit, unit, enemy, state, actionId);
        // Awakening 3: 目标每有1层【焚烬】，额外造成已损失生命值5%的法术伤害（最高不超过自身攻击力的150%）
        if (hasAwakening3(unit) && enemy.alive) {
          const stacks = modifierStacksById(enemy.debuffs, FENJIN_ID);
          if (stacks > 0) {
            const lostHp = Math.max(0, enemy.maxHp - enemy.hp);
            const cap = Math.floor(effectiveAttack(unit) * 1.50);
            const raw = Math.min(cap, Math.floor(lostHp * 0.05 * stacks));
            if (raw > 0) {
              dealBonusDamage(unit, enemy, raw, state, { actionId, canCrit: true });
            }
          }
        }
      }
      return null;
    }, {});

    return { tianji: true };
  },

  'h2040101-awakening-1': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload, state) => {
      if (!unit.alive) return false;
      const actor = payload?.actor;
      const target = payload?.target;
      if (!actor?.alive || actor.team === unit.team) return false;
      if (!target || target.team !== unit.team) return false;
      if (!DOT_TYPES.has(payload?.statusType)) return false;
      applyFenjin(unit, actor, 1, state);
      return null;
    }, {});
    return { awakening: 1 };
  },

  'h2040101-awakening-2': ({ unit }) => {
    const prop = proprietaryOf(unit);
    prop.h2040101AllyUltCount = 0;
    prop.h2040101AllyDetonateReady = false;

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (!unit.alive) return false;
      if (payload?.actionType !== 'ultimate') return false;
      const actor = payload?.actor;
      if (!actor || actor.team !== unit.team || actor.id === unit.id) return false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      if (prop.h2040101AllyDetonateReady) {
        prop.h2040101AllyDetonateReady = false;
        const targetIds = new Set(state?.actionContext?.targetIds ?? []);
        for (const enemy of livingEnemies(state, unit.team)) {
          if (targetIds.size && !targetIds.has(enemy.id)) continue;
          detonateShiyan(unit, actor, enemy, state, actionId);
        }
      } else {
        prop.h2040101AllyUltCount = (prop.h2040101AllyUltCount || 0) + 1;
        if (prop.h2040101AllyUltCount >= 2) {
          prop.h2040101AllyUltCount = 0;
          prop.h2040101AllyDetonateReady = true;
        }
      }
      return null;
    }, {});
    return { awakening: 2 };
  },

  'h2040101-awakening-3': ({ unit, state }) => {
    for (const ally of livingTeam(state, unit.team)) {
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: 'h2040101-a3-r1-dot-dr',
        statType: 'damage-reduction',
        actionType: 'dot',
        magnitude: 0.40,
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '4204010163',
      }, { maxStacks: 1, stacksToAdd: 1, round: 1 });
    }
    return { awakening: 3 };
  },

  'h2040101-mastery-1': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h2040101-m1-dmg',
      statType: 'damage-bonus',
      magnitude: 0.05,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '324010171',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (hasMastery3(unit)) return false;
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const round = Number(state?.round ?? 1);
      const key = counterKey('h2040101-m1-ult-burst', round, unit.id);
      if (readCounter(unit, key) >= 2) return false;
      bumpCounter(unit, key, 1);
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: M1_BURST_ID,
        statModifiers: { 'crit-rate': 1.0, 'damage-bonus': 0.60 },
        durationType: 'timed',
        duration: 1,
        remainingRounds: 1,
        source: unit.id,
        sourceSkill: '324010171',
      }, { maxStacks: 1, stacksToAdd: 1, round });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id) return false;
      removeModifierById(unit.buffs, M1_BURST_ID, unit.id);
      return null;
    }, {});
    return { mastery: 1 };
  },

  'h2040101-mastery-2': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h2040101-m2-atk',
      statType: 'attack-percent',
      magnitude: 0.05,
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '324010172',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      for (const enemy of livingEnemies(state, unit.team)) {
        applyFenjin(unit, enemy, 1, state);
      }
      return null;
    }, {});
    return { mastery: 2 };
  },

  'h2040101-mastery-3': ({ unit }) => {
    unit.buffs ??= [];
    upsertModifier(unit.buffs, {
      id: 'h2040101-m3-crit',
      statModifiers: { 'crit-rate': 0.05, 'crit-damage': 0.10 },
      durationType: 'permanent',
      source: unit.id,
      sourceSkill: '324010173',
    }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    for (const actionType of ['ultimate', 'tianji']) {
      upsertModifier(unit.buffs, {
        id: `h2040101-m3-always-${actionType}`,
        actionType,
        statModifiers: { 'crit-rate': 1.0, 'damage-bonus': 0.60 },
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '324010173',
      }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    }
    return { mastery: 3 };
  },

  'h2040101-mastery-4': ({ unit, state }) => {
    for (const ally of livingTeam(state, unit.team)) {
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: 'h2040101-m4-ally-ult',
        statType: 'damage-bonus',
        actionType: 'ultimate',
        magnitude: 0.40,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '324010174',
      }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    }

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id !== unit.id || !unit.alive) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      unit.buffs ??= [];
      upsertModifier(unit.buffs, {
        id: 'h2040101-m4-next-ult',
        statType: 'damage-bonus',
        actionType: 'ultimate',
        magnitude: 0.15,
        durationType: 'trigger-count',
        remainingTriggers: 1,
        trigger: 'ultimate',
        source: unit.id,
        sourceSkill: '324010174',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(hookState?.round ?? 1) });
      return null;
    }, {});
    return { mastery: 4 };
  },

  'h2040101-mastery-5': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || !unit.alive) return false;
      const round = Number(state?.round ?? 1);
      unit.buffs ??= [];
      if (payload?.actionType === 'ultimate') {
        upsertModifier(unit.buffs, {
          id: M5_ULT_BONUS_ID,
          statModifiers: { 'crit-rate': 0.10, 'crit-damage': 0.15 },
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '324010175',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }
      removeModifierById(unit.buffs, M5_CONV_ID, unit.id);
      const crit = effectiveCritChance(unit, null, payload?.actionType ?? null);
      const steps = Math.min(10, Math.max(0, Math.floor(crit / 0.10)));
      if (steps > 0) {
        upsertModifier(unit.buffs, {
          id: M5_CONV_ID,
          statModifiers: {
            'crit-damage': steps * 0.10,
            'ignore-defense': steps * 0.03,
          },
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '324010175',
        }, { maxStacks: 1, stacksToAdd: 1, round });
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== unit.id) return false;
      removeModifierById(unit.buffs, M5_ULT_BONUS_ID, unit.id);
      return null;
    }, {});
    return { mastery: 5 };
  },
};
