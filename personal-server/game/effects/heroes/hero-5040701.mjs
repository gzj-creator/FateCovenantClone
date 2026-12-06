/**
 * Hero 5040701 — 绮梦·蜜雪儿 (Dream Michelle, Quality 70 UR Assassin / 冲锋)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (244 【绮梦·禁锢】, 245 【绮梦·封锁】, 246 【极寒幽隐】).
 *
 * S10 note: 2504070123 (坠羽星落) omits a Tianji cost in its shipped description;
 * energyCost stays 0 and no Tianji cost is invented.
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  effectiveAttack,
  effectiveMaxHp,
  hasModifier,
  hasSkill,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  proprietaryOf,
  readCounter,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 5040701;
export const HERO_NAME = '绮梦·蜜雪儿';

const IMPRISON_ID = 'h5040701-imprison';
const SEAL_ID = 'h5040701-seal';
const SEAL_TEMP_DMG_ID = 'h5040701-seal-convert-penalty';
const FAIL_NEXT_ID = 'h5040701-next-action-fail';
const ALLY_CTRL_DR_ID = 'h5040701-ally-ctrl-dr';
const AW3_ALLY_ULT_DMG_ID = 'h5040701-aw3-ally-ult-dmg';
const M3_STEAL_SELF_ID = 'h5040701-m3-steal-atk-self';
const M3_STEAL_ENEMY_ID = 'h5040701-m3-steal-atk-enemy';
const M3_PRIO_DOWN_ID = 'h5040701-m3-prio-down';
const M5_PRIO_DOWN_ID = 'h5040701-m5-prio-down';

const NON_STRONG_CONTROLS = new Set(['stun', 'freeze', 'silence', 'frightened']);

function hasAw1(unit) { return hasSkill(unit, '4504070161'); }
function hasAw2(unit) { return hasSkill(unit, '4504070162'); }
function hasAw3(unit) { return hasSkill(unit, '4504070163'); }
function hasM2(unit) { return hasSkill(unit, '354070172'); }
function hasM3(unit) { return hasSkill(unit, '354070173'); }
function hasM4(unit) { return hasSkill(unit, '354070174'); }
function hasM5(unit) { return hasSkill(unit, '354070175'); }

function isAdjacentLoc(locA, locB) {
  if (locA === locB) return false;
  const rowA = locA <= 3 ? 0 : 1;
  const rowB = locB <= 3 ? 0 : 1;
  const colA = ((locA - 1) % 3);
  const colB = ((locB - 1) % 3);
  return Math.abs(rowA - rowB) + Math.abs(colA - colB) === 1;
}

function grantAllyDreamDr(michelle, state) {
  const round = Number(state?.round ?? 1);
  for (const ally of livingTeam(state, michelle.team)) {
    ally.buffs ??= [];
    upsertModifier(ally.buffs, {
      id: ALLY_CTRL_DR_ID,
      statType: 'damage-reduction',
      magnitude: 0.15,
      durationType: 'permanent',
      source: michelle.id,
      sourceSkill: '2504070113',
    }, { maxStacks: 4, stacksToAdd: 1, round });
  }
}

function onDreamControlExit(michelle, enemy, state) {
  if (!michelle?.alive || !enemy?.alive) return;
  if (!hasSkill(michelle, '2504070123')) return;
  enemy.debuffs ??= [];
  const round = Number(state?.round ?? 1);
  upsertModifier(enemy.debuffs, {
    id: FAIL_NEXT_ID,
    type: 'dream-fail',
    dispellable: false,
    blindMissRate: 1.0,
    durationType: 'permanent',
    source: michelle.id,
    sourceSkill: '2504070123',
  }, { maxStacks: 3, stacksToAdd: 1, round });
}

function applyDreamSeal(michelle, target, state) {
  if (!target?.alive) return false;
  if (target.proprietary?.immuneDreamControl) return false;
  target.debuffs ??= [];
  const round = Number(state?.round ?? 1);
  const already = target.debuffs.find(d => d.id === SEAL_ID);
  if (already) return false;
  const entry = upsertModifier(target.debuffs, {
    id: SEAL_ID,
    type: 'seal',
    statusType: 'seal',
    dispellable: false,
    durationType: 'timed',
    duration: 1,
    remainingRounds: 1,
    source: michelle.id,
    sourceSkill: '4504070162',
  }, { maxStacks: 1, stacksToAdd: 1, round });
  entry.h5040701Conversions = 0;
  proprietaryOf(target).h5040701EverSealedBy = michelle.id;
  grantAllyDreamDr(michelle, state);
  return true;
}

function applyDreamImprison(michelle, target, state, actionId, allowSpread = true) {
  if (!target?.alive) return false;
  if (target.proprietary?.immuneDreamControl) return false;
  target.debuffs ??= [];
  const round = Number(state?.round ?? 1);
  const existing = target.debuffs.find(d => d.id === IMPRISON_ID);

  if (existing) {
    // Duplicate 【绮梦·禁锢】: trigger HP-loss damage immediately & reset hit counter
    existing.h5040701Hits = 0;
    existing.remainingRounds = 1;
    existing.duration = 1;
    const loss = Math.min(Math.floor(effectiveMaxHp(target) * 0.20), Math.floor(effectiveAttack(michelle)));
    dealBonusDamage(michelle, target, loss, state, { actionId, isTrueDamage: true, prompt: PROMPT.HARM_REAL });
    if (hasAw2(michelle) && target.alive) {
      const sKey = counterKey('h5040701-dup-seal', round, target.id);
      if (readCounter(michelle, sKey) < 1) {
        bumpCounter(michelle, sKey, 1);
        applyDreamSeal(michelle, target, state);
      }
    }
  } else {
    const entry = upsertModifier(target.debuffs, {
      id: IMPRISON_ID,
      type: 'imprison',
      statusType: 'imprison',
      strongControl: true,
      dispellable: false,
      preventAction: true,
      blockEnergyGain: true,
      blockTianjiGain: true,
      durationType: 'timed',
      duration: 1,
      remainingRounds: 1,
      source: michelle.id,
      sourceSkill: '2504070113',
    }, { maxStacks: 1, stacksToAdd: 1, round });
    entry.h5040701Hits = 0;
  }

  grantAllyDreamDr(michelle, state);
  if (hasAw1(michelle)) {
    const mp = proprietaryOf(michelle);
    mp.h5040701BonusImprisonChance = Math.min(0.50, Number(mp.h5040701BonusImprisonChance || 0) + 0.02);
  }

  // Aw2: first time per round enemy receives 【绮梦·禁锢】 -> 50% per adjacent enemy to spread
  if (allowSpread && hasAw2(michelle)) {
    const spKey = counterKey('h5040701-spread', round, target.id);
    if (readCounter(michelle, spKey) < 1) {
      bumpCounter(michelle, spKey, 1);
      for (const peer of livingTeam(state, target.team)) {
        if (!isAdjacentLoc(target.loc, peer.loc)) continue;
        const roll = typeof state?.random === 'function' ? state.random() : 0.5;
        if (roll < 0.50) applyDreamImprison(michelle, peer, state, actionId, false);
      }
    }
  }
  return true;
}

function enterFrostStealth(michelle, untilRound) {
  const mp = proprietaryOf(michelle);
  mp.stealth = true;
  mp.h5040701StealthUntilRound = untilRound;
}

function exitFrostStealth(michelle, state) {
  const mp = proprietaryOf(michelle);
  if (!mp.stealth) return false;
  mp.stealth = false;
  // M5: first exit has 50% chance to re-enter for 1 round
  if (hasM5(michelle) && !mp.h5040701ReenterChecked) {
    mp.h5040701ReenterChecked = true;
    const roll = typeof state?.random === 'function' ? state.random() : 0.5;
    if (roll < 0.50) {
      enterFrostStealth(michelle, Number(state?.round ?? 1) + 1);
    }
  }
  return true;
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2504070113',
    name: '流光天陨',
    type: 'Ultimate',
    description: '对敌方全体造成130%魔法伤害并有30%概率施加【绮梦·禁锢】，首次释放时添加【绮梦·禁锢】的概率翻倍；\n自身行动普攻后，绮梦·蜜雪儿将立即无消耗释放1次终结技；己方任意队友首次释放终结技时，绮梦蜜雪儿将额外无消耗释放1次终结技，每回合限制触发3次；\n绮梦·蜜雪儿每给敌方施加1次绮梦类控制（绮梦·禁锢、绮梦·封锁）使己方全体受到的普攻/终结技/天极技伤害降低15%，最大叠加4层',
    ability: { tid: 2504070113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2504070113, type_des: 3, show_name: 602501410, skill_icon: 'icon_yingxiong_liuguangtianyun.png', text: 601501142, detail_text: 0 },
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
    id: '2504070123',
    name: '坠羽星落',
    type: 'Ultimate',
    description: '对敌方全体造成138%魔法伤害，随后清空目标的能量和天极值，并对拥有绮梦类减益的目标造成额外20%最大生命上限的真实伤害，不超过自身100%攻击；\n绮梦·蜜雪儿存活期间，敌方任意角色退出【绮梦·禁锢】或【绮梦·封锁】时，将使下次行动必定失败，可叠加3次，每个角色每回合最多可失败5次自身行动结束后，立即无消耗释放1次天极技；\n己方任意队友首次释放天极技时，绮梦蜜雪儿将额外无消耗释放1次天极技，每回合限制触发2次',
    ability: { tid: 2504070123, type: 2, dmg_type: 3, effect_type: 1, run_type: 5 },
    abilityDes: { tid: 2504070123, type_des: 3, show_name: 602501411, skill_icon: 'icon_yingxiong_zhuiyuxingluo.png', text: 601501145, detail_text: 0 },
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
    id: '3504070161',
    name: '超凡奥义',
    type: 'Passive',
    description: '战斗开始前，额外获得自身生命上限50%的【超凡生命】：自身受到伤害且无任何护盾时，优先使用超凡生命进行抵挡，超凡生命存在期间受到的单次伤害无法超过自身剩余的超凡生命\n专精1：自身超凡生命将提升至生命上限的100%',
    ability: { tid: 3504070161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 3504070161, type_des: 16, show_name: 602501370, skill_icon: 'icon_skill_chaofanaoyi.png', text: 601504005, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504070161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '绮梦·蜜雪儿每回合首次释放终结技时，将立即额外连续释放2次\n每成功施加1次【绮梦·禁锢】，将使终结技施加【绮梦·禁锢】的概率永久提升2%（累计可提升至50%）',
    ability: { tid: 4504070161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504070161, type_des: 4, show_name: 602501391, skill_icon: 'Icon_Skill_juexing.png', text: 601503228, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504070162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '敌方英雄每回合首次被添加【绮梦·禁锢】时，将额外有50%的概率将该效果扩散至目标周围角色（扩散：对周围角色逐一判定）；\n绮梦·蜜雪儿对目标重复添加【绮梦·禁锢】时，将额外对其施加【绮梦·封锁】，每个角色每回合限制触发1次',
    ability: { tid: 4504070162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504070162, type_des: 4, show_name: 602501392, skill_icon: 'Icon_Skill_juexing.png', text: 601503229, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4504070163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '敌方每次触发【绮梦·封锁】效果时，则使我方全体提升10%的终结技伤害，最高可叠加10次。并且被施加过【绮梦·封锁】的角色在后续成功复活时，将再次被添加【绮梦·封锁】，1场战斗仅可触发1次；\n绮梦·蜜雪儿免疫【绮梦·禁锢】、【绮梦·封锁】的添加',
    ability: { tid: 4504070163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4504070163, type_des: 4, show_name: 602501393, skill_icon: 'Icon_Skill_juexing.png', text: 601503230, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354070171',
    name: '本源感知',
    type: 'Mastery',
    description: '开局绮梦·蜜雪儿进入【极寒幽隐】状态\n自身超凡生命将提升至生命上限的100%',
    ability: { tid: 354070171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354070171, type_des: 9, show_name: 6505245, skill_icon: 'Icon_Skill_huizhangquantishanghai.png', text: 604401000, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354070172',
    name: '潜能蕴养',
    type: 'Mastery',
    description: '每回合首次释放终结技后降低敌方随机1人1点天极值\n蜜雪儿受到的非强效控制效果，将有50%概率免疫',
    ability: { tid: 354070172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354070172, type_des: 9, show_name: 6505246, skill_icon: 'Icon_Skill_huizhangshuxingjiacheng.png', text: 604401001, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354070173',
    name: '核心突破',
    type: 'Mastery',
    description: '绮梦·蜜雪儿处于【极寒幽隐】状态时，每次释放终结技将偷取所有目标5%最终攻击力，最高可叠加4层\n首回合开始前，将使敌方所有单位的行动优先级-1，持续至战斗结束',
    ability: { tid: 354070173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354070173, type_des: 9, show_name: 6505247, skill_icon: 'mastery_skill_red_01.png', text: 604401002, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354070174',
    name: '极意自现',
    type: 'Mastery',
    description: '每回合行动后额外获得1点天极值\n蜜雪儿首回合受到的非强效控制效果，将有100%概率免疫',
    ability: { tid: 354070174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354070174, type_des: 9, show_name: 6505248, skill_icon: 'mastery_skill_red_02.png', text: 604401003, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '354070175',
    name: '真我超越',
    type: 'Mastery',
    description: '每回合首次释放终结技时，将额外使目标的行动优先级-1，可无限叠加\n绮梦·蜜雪儿首次退出【极寒幽隐】状态时有50%概率再次进入此状态',
    ability: { tid: 354070175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 354070175, type_des: 9, show_name: 6505249, skill_icon: 'mastery_skill_red_03.png', text: 604401004, detail_text: 0 },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
];

export const RULES = [
  {
    skillId: '3504070161',
    kind: 'super-hp',
    requires: ['额外获得自身生命上限50%的【超凡生命】'],
    evidence: '战斗开始前，额外获得自身生命上限50%的【超凡生命】',
    config: { ratio: 0.5, singleHitCap: true },
  },
  {
    skillId: '354070171',
    kind: 'super-hp',
    requires: ['超凡生命', /超凡生命(?:将)?提升至生命上限的100%/],
    evidence: '自身超凡生命将提升至生命上限的100%',
    config: { ratio: 1, singleHitCap: true },
  },
  {
    skillId: '2504070113',
    kind: 'h5040701-ultimate',
    requires: ['对敌方全体造成130%魔法伤害', '施加【绮梦·禁锢】'],
    evidence: '全体130%魔伤+30%禁锢（首放翻倍）；普攻后免费终结技；队友首终结技追击免费终结技（每回合3次）；每施加1次绮梦控制全队减伤15%（上限4层）',
    config: {},
  },
  {
    skillId: '2504070123',
    kind: 'clear-resource',
    requires: ['清空目标的能量和天极值'],
    evidence: '对敌方全体造成138%魔法伤害，随后清空目标的能量和天极值',
    config: { scope: 'all-enemies', resources: ['energy', 'tianji'] },
  },
  {
    skillId: '2504070123',
    kind: 'h5040701-tianji',
    requires: ['对拥有绮梦类减益的目标造成额外20%最大生命上限的真实伤害', '立即无消耗释放1次天极技'],
    evidence: '对绮梦减益目标额外20%最大生命真伤(限100%攻)；敌方退出禁锢/封锁下次行动必失败(叠3，每回合最多失败5次)；自身行动后免费天极技；队友首天极技追击免费天极技（每回合2次）',
    config: {},
  },
  {
    skillId: '4504070161',
    kind: 'h5040701-awakening-1',
    requires: ['每回合首次释放终结技时，将立即额外连续释放2次'],
    evidence: '每回合首终结技额外连放2次；每施加1次禁锢永久+2%禁锢概率（上限+50%）',
    config: {},
  },
  {
    skillId: '4504070162',
    kind: 'h5040701-awakening-2',
    requires: ['50%的概率将该效果扩散至目标周围角色', '重复添加【绮梦·禁锢】时'],
    evidence: '敌方每回合首获禁锢50%逐一扩散至周围；重复禁锢附加【绮梦·封锁】（每人每回合1次）',
    config: {},
  },
  {
    skillId: '4504070163',
    kind: 'h5040701-awakening-3',
    requires: ['敌方每次触发【绮梦·封锁】效果时', '免疫【绮梦·禁锢】、【绮梦·封锁】'],
    evidence: '敌方触发封锁全队终结技+10%（上限10次）；被封锁者复活再添封锁（每场1次）；蜜雪儿免疫禁锢与封锁',
    config: {},
  },
  {
    skillId: '354070171',
    kind: 'h5040701-mastery-1',
    requires: ['【极寒幽隐】'],
    evidence: '开局进入【极寒幽隐】（持续1回合，队友存活时不可被选中）',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354070172',
    kind: 'tianji-drain',
    requires: [/每回合首次释放终结技后[，,]?降低敌方随机[一1]人1点天极值/],
    evidence: '每回合首次释放终结技后降低敌方随机1人1点天极值',
    config: { amount: 1 },
  },
  {
    skillId: '354070172',
    kind: 'h5040701-mastery-2',
    requires: ['非强效控制效果，将有50%概率免疫'],
    evidence: '蜜雪儿受到的非强效控制效果有50%概率免疫',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354070173',
    kind: 'h5040701-mastery-3',
    requires: ['【极寒幽隐】', '行动优先级-1'],
    evidence: '极寒幽隐期间终结技偷取敌方全体5%最终攻击力（上限4层）；首回合前敌方全体行动优先级-1至战斗结束',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354070174',
    kind: 'tianji-gain',
    requires: [/每回合(?:自身)?(?:普攻\/绝招行动后|行动后)额外获得1点天极值/],
    evidence: '每回合行动后额外获得1点天极值',
    config: { amount: 1 },
  },
  {
    skillId: '354070174',
    kind: 'h5040701-mastery-4',
    requires: ['首回合受到的非强效控制效果'],
    evidence: '蜜雪儿首回合受到的非强效控制效果100%概率免疫',
    config: { replaceTriggers: true },
  },
  {
    skillId: '354070175',
    kind: 'h5040701-mastery-5',
    requires: ['行动优先级-1', '【极寒幽隐】'],
    evidence: '每回合首次终结技使目标行动优先级-1（无限叠加）；首次退出【极寒幽隐】有50%概率再次进入',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h5040701-ultimate': ({ unit }) => {
    const mp = proprietaryOf(unit);
    mp.h5040701BonusImprisonChance = 0;

    // 【绮梦·封锁】 converts enemy ultimate + Aw3 +10% ally ult dmg; M3 attack steal; M5 priority -1
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, state) => {
      const actor = payload?.actor;
      if (!actor?.alive) return false;
      const round = Number(state?.round ?? 1);

      // Enemy sealed attempts ultimate -> seal triggers!
      if (actor.team !== unit.team && payload?.actionType === 'ultimate') {
        const seal = actor.debuffs?.find(d => d.id === SEAL_ID && d.source === unit.id);
        if (seal) {
          seal.h5040701Conversions = (seal.h5040701Conversions || 0) + 1;
          // Penalize sealed ultimate (converted to basic-attack-level output)
          actor.debuffs.push({
            id: SEAL_TEMP_DMG_ID,
            statType: 'damage-bonus',
            actionType: 'ultimate',
            magnitude: -0.60,
            durationType: 'timed',
            duration: 1,
            remainingRounds: 1,
            source: unit.id,
            sourceSkill: '4504070162',
          });
          if (hasAw3(unit) && unit.alive) {
            for (const ally of livingTeam(state, unit.team)) {
              ally.buffs ??= [];
              upsertModifier(ally.buffs, {
                id: AW3_ALLY_ULT_DMG_ID,
                statType: 'damage-bonus',
                actionType: 'ultimate',
                magnitude: 0.10,
                durationType: 'permanent',
                source: unit.id,
                sourceSkill: '4504070163',
              }, { maxStacks: 10, stacksToAdd: 1, round });
            }
          }
          if (seal.h5040701Conversions >= 6) {
            removeModifierById(actor.debuffs, SEAL_ID, unit.id);
            onDreamControlExit(unit, actor, state);
          }
        }
      }
      return null;
    }, {});

    // 【绮梦·禁锢】 hit counter (8 hits -> break + 20% max-HP loss + exit trigger)
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
      const target = payload?.target;
      const harm = payload?.harm;
      if (!target?.alive || !harm || harm.dodged || harm.isStatusTick || harm.isConduction) return false;
      if (!['attack', 'ultimate', 'tianji'].includes(payload?.actionType)) return false;
      const imp = target.debuffs?.find(d => d.id === IMPRISON_ID && d.source === unit.id);
      if (!imp) return false;
      imp.h5040701Hits = (imp.h5040701Hits || 0) + 1;
      if (imp.h5040701Hits >= 8) {
        removeModifierById(target.debuffs, IMPRISON_ID, unit.id);
        const loss = Math.min(Math.floor(effectiveMaxHp(target) * 0.20), Math.floor(effectiveAttack(unit)));
        const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
        dealBonusDamage(unit, target, loss, state, { actionId, isTrueDamage: true, prompt: PROMPT.HARM_REAL });
        onDreamControlExit(unit, target, state);
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      const actor = payload?.actor;
      if (!actor) return false;
      const round = Number(state?.round ?? 1);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;

      // Remove temporary seal penalty & consume next-action-fail stack on enemy action
      if (actor.team !== unit.team) {
        removeModifierById(actor.debuffs, SEAL_TEMP_DMG_ID, unit.id);
        const failEntry = actor.debuffs?.find(d => d.id === FAIL_NEXT_ID && d.source === unit.id);
        if (failEntry) {
          const fKey = counterKey('h5040701-fail-used', round, actor.id);
          if (readCounter(unit, fKey) < 5) {
            bumpCounter(unit, fKey, 1);
            failEntry.stacks = Math.max(0, (failEntry.stacks || 1) - 1);
            if (failEntry.stacks <= 0) removeModifierById(actor.debuffs, FAIL_NEXT_ID, unit.id);
          }
        }
        return false;
      }

      const actions = [];

      // Own normal attack -> immediate free ultimate
      if (actor.id === unit.id && !payload?.extra && payload?.actionType === 'attack' && unit.alive) {
        actions.push({ kind: 'extra-action', actorId: unit.id, action: 'ultimate', reason: 'h5040701-atk-free-ult' });
      }

      // Own ultimate resolution: apply 【绮梦·禁锢】, Aw1 +2 consecutive casts on first ult/round, M3 atk steal, M5 prio -1
      if (actor.id === unit.id && payload?.actionType === 'ultimate') {
        const isFirstEver = !mp.h5040701FirstUltCast;
        mp.h5040701FirstUltCast = true;
        const baseChance = isFirstEver ? 0.60 : 0.30;
        const chance = Math.min(1, baseChance + Number(mp.h5040701BonusImprisonChance || 0));
        const enemies = livingEnemies(state, unit.team);
        for (const e of enemies) {
          const roll = typeof state?.random === 'function' ? state.random() : 0.5;
          if (roll < chance) applyDreamImprison(unit, e, state, actionId, true);
        }

        // M3: while in 【极寒幽隐】, steal 5% final attack from all enemies (max 4 stacks)
        if (hasM3(unit) && mp.stealth) {
          unit.buffs ??= [];
          upsertModifier(unit.buffs, {
            id: M3_STEAL_SELF_ID,
            statType: 'attack-percent',
            magnitude: 0.05,
            durationType: 'permanent',
            source: unit.id,
            sourceSkill: '354070173',
          }, { maxStacks: 4, stacksToAdd: 1, round });
          for (const e of enemies) {
            if (!e.alive) continue;
            e.debuffs ??= [];
            upsertModifier(e.debuffs, {
              id: M3_STEAL_ENEMY_ID,
              statType: 'attack-percent',
              magnitude: -0.05,
              durationType: 'permanent',
              source: unit.id,
              sourceSkill: '354070173',
            }, { maxStacks: 4, stacksToAdd: 1, round });
          }
        }

        // M5: first ultimate each round reduces targets' action priority -1 (infinite stacks)
        if (hasM5(unit)) {
          const m5Key = counterKey('h5040701-m5-prio', round, unit.id);
          if (readCounter(unit, m5Key) < 1) {
            bumpCounter(unit, m5Key, 1);
            for (const e of enemies) {
              if (!e.alive) continue;
              e.debuffs ??= [];
              upsertModifier(e.debuffs, {
                id: M5_PRIO_DOWN_ID,
                statType: 'speed-flat',
                magnitude: -50,
                durationType: 'permanent',
                source: unit.id,
                sourceSkill: '354070175',
              }, { maxStacks: 99, stacksToAdd: 1, round });
            }
          }
        }

        // Aw1: first ultimate each round immediately queues 2 extra consecutive ultimates
        if (hasAw1(unit) && unit.alive) {
          const aw1Key = counterKey('h5040701-aw1-triple', round, unit.id);
          if (readCounter(unit, aw1Key) < 1) {
            bumpCounter(unit, aw1Key, 1);
            actions.push({ kind: 'extra-action', actorId: unit.id, action: 'ultimate', reason: 'h5040701-aw1-chain-1' });
            actions.push({ kind: 'extra-action', actorId: unit.id, action: 'ultimate', reason: 'h5040701-aw1-chain-2' });
          }
        }
      }

      // Ally first ultimate this round -> free ultimate (max 3/round)
      if (actor.team === unit.team && actor.id !== unit.id && payload?.actionType === 'ultimate' && unit.alive) {
        const allyKey = counterKey('h5040701-ally-ult-seen', round, actor.id);
        const totalKey = counterKey('h5040701-ally-ult-total', round, unit.id);
        if (readCounter(unit, allyKey) < 1 && readCounter(unit, totalKey) < 3) {
          bumpCounter(unit, allyKey, 1);
          bumpCounter(unit, totalKey, 1);
          actions.push({ kind: 'extra-action', actorId: unit.id, action: 'ultimate', reason: 'h5040701-ally-ult-follow' });
        }
      }

      return actions.length ? actions : null;
    }, {});

    // At round end, enemies expiring from 【绮梦·禁锢】 or 【绮梦·封锁】 trigger exit fail stacks
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      for (const e of livingEnemies(state, unit.team)) {
        const hadImp = e.debuffs?.some(d => d.id === IMPRISON_ID && d.source === unit.id);
        const hadSeal = e.debuffs?.some(d => d.id === SEAL_ID && d.source === unit.id);
        if (hadImp) {
          removeModifierById(e.debuffs, IMPRISON_ID, unit.id);
          onDreamControlExit(unit, e, state);
        }
        if (hadSeal) {
          removeModifierById(e.debuffs, SEAL_ID, unit.id);
          onDreamControlExit(unit, e, state);
        }
      }
      return null;
    }, {});

    return { ultimate: true };
  },

  'h5040701-tianji': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      const actor = payload?.actor;
      if (!actor) return false;
      const round = Number(state?.round ?? 1);
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;

      // Own Tianji bonus 20% max-HP true damage (cap 100% own attack) to enemies with dream debuffs
      if (actor.id === unit.id && Number(payload?.skill?.id) === 2504070123) {
        const cap = Math.floor(effectiveAttack(unit));
        for (const e of livingEnemies(state, unit.team)) {
          if (!hasModifier(e.debuffs, IMPRISON_ID) && !hasModifier(e.debuffs, SEAL_ID)) continue;
          const dmg = Math.min(cap, Math.floor(effectiveMaxHp(e) * 0.20));
          dealBonusDamage(unit, e, dmg, state, { actionId, isTrueDamage: true, prompt: PROMPT.HARM_REAL });
        }
      }

      const actions = [];
      // After Michelle's own main turn action ends -> immediate free Tianji
      if (actor.id === unit.id && !payload?.extra && unit.alive) {
        actions.push({ kind: 'extra-action', actorId: unit.id, action: 'tianji', reason: 'h5040701-self-turn-tj' });
      }

      // Ally first Tianji this round -> free Tianji (max 2/round)
      if (actor.team === unit.team && actor.id !== unit.id && payload?.actionType === 'tianji' && unit.alive) {
        const aKey = counterKey('h5040701-ally-tj-seen', round, actor.id);
        const tKey = counterKey('h5040701-ally-tj-total', round, unit.id);
        if (readCounter(unit, aKey) < 1 && readCounter(unit, tKey) < 2) {
          bumpCounter(unit, aKey, 1);
          bumpCounter(unit, tKey, 1);
          actions.push({ kind: 'extra-action', actorId: unit.id, action: 'tianji', reason: 'h5040701-ally-tj-follow' });
        }
      }
      return actions.length ? actions : null;
    }, {});
    return { tianji: true };
  },

  'h5040701-awakening-1': () => ({ awakening: 1 }),
  'h5040701-awakening-2': () => ({ awakening: 2 }),

  'h5040701-awakening-3': ({ unit }) => {
    proprietaryOf(unit).immuneDreamControl = true;
    const deadTracked = new Set();

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload) => {
      const dead = payload?.unit;
      if (dead && dead.team !== unit.team && dead.proprietary?.h5040701EverSealedBy === unit.id) {
        deadTracked.add(dead.id);
      }
      return false;
    }, {});

    // Re-apply 【绮梦·封锁】 once per battle if a previously sealed enemy revives
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
      if (!unit.alive || !deadTracked.size) return false;
      for (const e of livingEnemies(state, unit.team)) {
        if (!deadTracked.has(e.id)) continue;
        deadTracked.delete(e.id);
        applyDreamSeal(unit, e, state);
        return null;
      }
      return false;
    }, { oncePerBattle: true });

    return { awakening: 3 };
  },

  'h5040701-mastery-1': ({ unit }) => {
    enterFrostStealth(unit, 1);
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      const round = Number(payload?.round ?? 1);
      const mp = proprietaryOf(unit);
      if (mp.stealth && round >= Number(mp.h5040701StealthUntilRound ?? 1)) {
        exitFrostStealth(unit, state);
      }
      return null;
    }, {});
    return { mastery: 1 };
  },

  'h5040701-mastery-2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload, state) => {
      if (payload?.target?.id !== unit.id || !unit.alive) return false;
      const st = payload?.statusType;
      if (!NON_STRONG_CONTROLS.has(st)) return false;
      const round = Number(state?.round ?? 1);
      const chance = (round === 1 && hasM4(unit)) ? 1.0 : 0.50;
      const roll = typeof state?.random === 'function' ? state.random() : 0.5;
      if (roll < chance && Array.isArray(unit.debuffs)) {
        for (let i = unit.debuffs.length - 1; i >= 0; i--) {
          if ((unit.debuffs[i].statusType ?? unit.debuffs[i].type) === st) {
            unit.debuffs.splice(i, 1);
            break;
          }
        }
      }
      return null;
    }, {});
    return { mastery: 2 };
  },

  'h5040701-mastery-3': ({ unit, state }) => {
    const applyOpeningPrio = (hookState) => {
      for (const e of livingEnemies(hookState, unit.team)) {
        e.debuffs ??= [];
        upsertModifier(e.debuffs, {
          id: M3_PRIO_DOWN_ID,
          statType: 'speed-flat',
          magnitude: -50,
          durationType: 'permanent',
          source: unit.id,
          sourceSkill: '354070173',
        }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
      }
    };
    if (state) applyOpeningPrio(state);
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      if (Number(payload?.round) === 1) applyOpeningPrio(hookState);
      return false;
    }, { oncePerBattle: true });
    return { mastery: 3 };
  },

  'h5040701-mastery-4': ({ unit }) => {
    // Only register if M2 didn't already handle round-1 100% control immunity
    if (!hasM2(unit)) {
      registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload, state) => {
        if (payload?.target?.id !== unit.id || !unit.alive) return false;
        if (Number(state?.round ?? 1) !== 1) return false;
        const st = payload?.statusType;
        if (!NON_STRONG_CONTROLS.has(st)) return false;
        if (Array.isArray(unit.debuffs)) {
          for (let i = unit.debuffs.length - 1; i >= 0; i--) {
            if ((unit.debuffs[i].statusType ?? unit.debuffs[i].type) === st) {
              unit.debuffs.splice(i, 1);
              break;
            }
          }
        }
        return null;
      }, {});
    }
    return { mastery: 4 };
  },

  'h5040701-mastery-5': () => ({ mastery: 5 }),
};
