/**
 * Hero 1040301 — 伊丽丝 (Iris, Quality 60 UR Support)
 *
 * 1:1 faithful implementation backed by FightTable Ability / AbilityDes /
 * AbilityBuffDes (185 【魂】, 186 【魂殇】, 187 【彼岸花】, 188 【往生渡】, 195 【唤醒】, 196 【安眠】).
 */

import {
  PROPRIETARY_HOOKS,
  PROMPT,
  addLayer,
  applyControlOrDebuff,
  bumpCounter,
  counterKey,
  dealBonusDamage,
  destroyShield,
  effectiveMaxHp,
  grantEnergy,
  grantShield,
  hasModifier,
  hasSkill,
  healUnit,
  layerValue,
  livingEnemies,
  livingTeam,
  makeCatalogSkill,
  pickHighestAttack,
  pickHighestHp,
  pickLowestHp,
  proprietaryOf,
  readCounter,
  reduceEnergy,
  registerHook,
  removeModifierById,
  upsertModifier,
} from './hero-helpers.mjs';

export const HERO_ID = 1040301;
export const HERO_NAME = '伊丽丝';

const SOUL_LAYER = '魂';
const SOUL_HEAL_AURA_ID = 'h1040301-soul-ally-heal';
const SOUL_SHANG_ID = 'h1040301-soul-shang';
const SPIDER_LILY_ID = 'h1040301-spider-lily';
const WANGSHENG_ULT_ID = 'h1040301-wangsheng-ult';
const WANGSHENG_TJ_ID = 'h1040301-wangsheng-tj';
const SLEEP_ID = 'h1040301-anmian';
const CONTROL_TYPES = new Set(['stun', 'freeze', 'silence', 'frightened', 'atonement-coffin', 'imprison', 'seal']);

function soulPerLayer() {
  return [
    { statType: 'damage-bonus', magnitude: 0.10 },
    { statType: 'damage-reduction', magnitude: 0.10 },
  ];
}

function clearControlDebuffs(unit) {
  if (!Array.isArray(unit?.debuffs)) return;
  unit.debuffs = unit.debuffs.filter(d => !(CONTROL_TYPES.has(d.statusType ?? d.type) || d.preventAction));
}

function syncSoulAuraAndThresholds(iris, state) {
  if (!iris) return;
  const souls = layerValue(iris, SOUL_LAYER);
  const ip = proprietaryOf(iris);

  // 【魂】每层使我方全体获得5%治疗提升
  if (souls > 0) {
    for (const ally of livingTeam(state, iris.team)) {
      ally.buffs ??= [];
      upsertModifier(ally.buffs, {
        id: SOUL_HEAL_AURA_ID,
        statType: 'heal-bonus',
        magnitude: 0.05 * souls,
        dispellable: false,
        durationType: 'permanent',
        source: iris.id,
        sourceSkill: '2104030113',
      }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
    }
  }

  // Awakening 3 (4104030163): 自身拥有6层【魂】时，【安魂曲】伤害永久提升60%，受到终结技/普攻/绝招伤害减免60%
  if (souls >= 6 && hasSkill(iris, '4104030163') && !ip.h1040301A3SixSoulUnlocked) {
    ip.h1040301A3SixSoulUnlocked = true;
    iris.buffs ??= [];
    upsertModifier(iris.buffs, {
      id: 'h1040301-a3-ult-dmg',
      statType: 'damage-bonus',
      actionType: 'ultimate',
      magnitude: 0.60,
      durationType: 'permanent',
      source: iris.id,
      sourceSkill: '4104030163',
    }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
    upsertModifier(iris.buffs, {
      id: 'h1040301-a3-atk-dr',
      statType: 'damage-reduction',
      actionType: 'attack',
      magnitude: 0.60,
      durationType: 'permanent',
      source: iris.id,
      sourceSkill: '4104030163',
    }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
    upsertModifier(iris.buffs, {
      id: 'h1040301-a3-ult-dr',
      statType: 'damage-reduction',
      actionType: 'ultimate',
      magnitude: 0.60,
      durationType: 'permanent',
      source: iris.id,
      sourceSkill: '4104030163',
    }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
  }

  // Awakening 1 (4104030161): 每累计获得2层【魂】时添加【往生渡】，1场战斗仅能添加2次
  if (hasSkill(iris, '4104030161')) {
    const prevObserved = Number(ip.h1040301ObservedSouls || 0);
    if (souls > prevObserved) {
      ip.h1040301ObservedSouls = souls;
      const grantsExpected = Math.min(2, Math.floor(souls / 2));
      const grantedSoFar = Number(ip.h1040301WangshengGranted || 0);
      for (let i = grantedSoFar; i < grantsExpected; i++) {
        grantWangsheng(iris, state);
      }
    }
  }
}

function attachWangshengGuard(iris, holder, state) {
  const hp = proprietaryOf(holder);
  hp.h1040301HasWangsheng = true;
  holder.buffs ??= [];
  const round = Number(state?.round ?? 1);
  upsertModifier(holder.buffs, {
    id: WANGSHENG_ULT_ID,
    statType: 'damage-bonus',
    actionType: 'ultimate',
    magnitude: 0.50,
    dispellable: false,
    durationType: 'permanent',
    source: iris.id,
    sourceSkill: '4104030161',
  }, { maxStacks: 1, stacksToAdd: 1, round });
  upsertModifier(holder.buffs, {
    id: WANGSHENG_TJ_ID,
    statType: 'damage-bonus',
    actionType: 'tianji',
    magnitude: 0.50,
    dispellable: false,
    durationType: 'permanent',
    source: iris.id,
    sourceSkill: '4104030161',
  }, { maxStacks: 1, stacksToAdd: 1, round });

  if (!hp.h1040301WangshengGuardWired) {
    hp.h1040301WangshengGuardWired = true;
    const prevGuard = hp.fatalGuard;
    hp.fatalGuard = (victim, ctx) => {
      if (hp.h1040301HasWangsheng) {
        hp.h1040301HasWangsheng = false;
        removeModifierById(victim.buffs, WANGSHENG_ULT_ID, iris.id);
        removeModifierById(victim.buffs, WANGSHENG_TJ_ID, iris.id);
        clearControlDebuffs(victim);
        const irisMax = effectiveMaxHp(iris);
        let newHp = Math.min(victim.maxHp, Math.max(1, Math.floor(irisMax * 0.35)));
        const shieldAmt = Math.floor(irisMax * 0.35);

        // Awakening 2: 触发时与敌方血量最高单位交换生命（至少提升自身30%最大生命值），并摧毁被交换目标50%护盾
        if (hasSkill(iris, '4104030162')) {
          const highestEnemy = pickHighestHp(livingEnemies(state, iris.team), 1)[0];
          if (highestEnemy) {
            const enemyRatio = highestEnemy.hp / Math.max(1, highestEnemy.maxHp);
            const swappedHp = Math.floor(victim.maxHp * enemyRatio);
            const minHp = Math.floor(victim.maxHp * 0.30);
            newHp = Math.min(victim.maxHp, Math.max(newHp, swappedHp, minHp));
            highestEnemy.hp = Math.max(1, Math.floor(highestEnemy.maxHp * 0.30));
            destroyShield(highestEnemy, 0.50, {
              events: ctx?.events,
              sourceId: iris.id,
              actionId: ctx?.actionId ?? 0,
            });
          }
        }

        grantShield(victim, shieldAmt, state, { actionId: ctx?.actionId ?? 0 });
        grantEnergy(victim, 1000);
        victim.buffs ??= [];
        upsertModifier(victim.buffs, {
          id: 'h1040301-wangsheng-dr',
          statType: 'damage-reduction',
          magnitude: 0.80,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: iris.id,
          sourceSkill: '4104030161',
        }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
        return { survived: true, hp: newHp };
      }
      return typeof prevGuard === 'function' ? prevGuard(victim, ctx) : null;
    };
  }
}

function grantWangsheng(iris, state) {
  const ip = proprietaryOf(iris);
  const granted = Number(ip.h1040301WangshengGranted || 0);
  if (granted >= 2) return;
  let recipient = null;
  if (iris.alive && !ip.h1040301HasWangsheng) {
    recipient = iris;
  } else {
    recipient = pickHighestAttack(
      livingTeam(state, iris.team).filter(a => !a.proprietary?.h1040301HasWangsheng),
      1,
    )[0] ?? null;
  }
  if (!recipient) return;
  ip.h1040301WangshengGranted = granted + 1;
  attachWangshengGuard(iris, recipient, state);
}

export const CATALOG_SKILLS = [
  makeCatalogSkill({
    id: '2104030113',
    name: '安魂曲',
    type: 'Ultimate',
    description: '对敌方全体造成83%法术伤害，且将根据自身获得的{0}，额外附带不同的效果：\n2层【魂】：造成的伤害的35%将额外转化成治疗，为攻击最高与血量最低单位分别至少回复自身最大生命值15%的生命，溢出的生命将全额转化为护盾\n4层【魂】：造成伤害时，将额外对目标造成基于自身10%最大生命值的真实伤害，目标每拥有1层负面效果，真实伤害的系数额外提升1.5%（最高计入10层，每个控制效果计入3层）\n6层【魂】：造成伤害后，立即削减目标一半的能量值，并提升自身10%的能量削减抗性，最大叠加至40%，回合结束时清除\n\n',
    ability: { tid: 2104030113, type: 2, dmg_type: 2, effect_type: 1, run_type: 3 },
    abilityDes: { tid: 2104030113, type_des: 3, show_name: 602501337, skill_icon: 'icon_yingxiong_anhunqu.png', text: 601501123, detail_text: 0, feature: [185] },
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
    id: '2104030123',
    name: '魂归彼岸',
    type: 'Ultimate',
    description: '消耗3点天极值，造成敌方全体130%法术伤害，并添加1-5层【魂殇】，敌方血量百分比越高，添加【魂殇】层数越多\n战斗开始时，立即为敌方添加【彼岸花】，敌我双方任意角色死亡时，自身将获得1层【魂】，每个角色仅能获取1次\n\n【魂殇】：每层降低2%的防御、攻击和吸血效果，最高可叠加10层，持续2回合，死亡清除\n\n【彼岸花】：每次获得能量、治疗时，自身将同步获得20%的能量、血量（每回合最高累计获得2000点能量和100%最大生命值的血量），持续至战斗结束，来源于【彼岸花】的回复、回能效果，不会再次被获取',
    ability: { tid: 2104030123, type: 2, dmg_type: 3, effect_type: 1, run_type: 5 },
    abilityDes: { tid: 2104030123, type_des: 3, show_name: 602501338, skill_icon: 'icon_yingxiong_hunguibian.png', text: 601501121, detail_text: 0, feature: [186, 187] },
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
    id: '4104030161',
    name: '非凡觉醒',
    type: 'Passive',
    description: '战斗开始时，立即获得2层【魂】；\n自己和我方攻击最高角色（除自身外）回合结束时，自身将额外释放一次终结技；\n每累计获得2层【魂】时，自身额外获得【往生渡】，若自身已拥有【往生渡】，将为我方攻击最高的单位添加，1场战斗仅能添加2次【往生渡】\n',
    ability: { tid: 4104030161, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4104030161, type_des: 4, show_name: 602501344, skill_icon: 'Icon_Skill_juexing.png', text: 601503207, detail_text: 0, feature: [188] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4104030162',
    name: '非凡觉醒',
    type: 'Passive',
    description: '战斗开始时，额外获得1层【魂】；自身通过敌我双方角色死亡途径获取【魂】时，将额外释放一次终结技，每回合限制生效2次；\n【往生渡】触发时，将与敌方血量最高的单位交换生命（至少提升自身最大生命值30%的生命值，交换生命效果不属于攻击类和伤害类，且只在竞技环境下生效），并摧毁被交换目标50%的护盾',
    ability: { tid: 4104030162, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4104030162, type_des: 4, show_name: 602501345, skill_icon: 'Icon_Skill_juexing.png', text: 601503208, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '4104030163',
    name: '非凡觉醒',
    type: 'Passive',
    description: '战斗开始时，自身立即获得60%自身最大生命值的护盾，我方其他角色获得自身30%最大生命值的护盾（护盾不超过自身最大生命值的130%）；\n自身拥有6层【魂】时，【安魂曲】伤害永久提升60%，受到终结技/普攻/绝招的伤害减免60%',
    ability: { tid: 4104030163, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 4104030163, type_des: 4, show_name: 602501346, skill_icon: 'Icon_Skill_juexing.png', text: 601503209, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '314030171',
    name: '幽焰噬魂',
    type: 'Mastery',
    description: '战斗开始时，额外获得2层【魂】\n通过敌我双方角色死亡途径获取【魂】时（魂溢出时也可触发），自身额外获得20%最大生命值的护盾',
    ability: { tid: 314030171, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 314030171, type_des: 9, show_name: 6505136, skill_icon: 'Icon_Skill_huizhangquantimianshang.png', text: 604400345, detail_text: 0, feature: [] },
    effectType: 'shield',
    targetType: 'self',
  }),
  makeCatalogSkill({
    id: '314030172',
    name: '灵灯眠魂',
    type: 'Mastery',
    description: '每回合首次释放终结技后降低敌方随机一人1点天极值\n自身释放终结技后，提高我方全体5%的护盾加成，最大可叠加5层，回合结束时移除',
    ability: { tid: 314030172, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 314030172, type_des: 9, show_name: 6505137, skill_icon: 'Icon_Skill_huizhangzuizhongjianshang.png', text: 604400346, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '314030173',
    name: '引魂归灯',
    type: 'Mastery',
    description: '自身通过敌我双方角色死亡途径获取【魂】时（魂溢出时也可触发），我方其他角色获得10%最大生命值的护盾\n安魂师每通过敌我双方角色死亡途径累计获取2层【魂】时（魂溢出时也可触发），将额外获得1层{0}',
    ability: { tid: 314030173, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 314030173, type_des: 9, show_name: 6505138, skill_icon: 'mastery_skill_purple_01.png', text: 604400347, detail_text: 0, feature: [195] },
    effectType: 'shield',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '314030174',
    name: '梦萦魂绕',
    type: 'Mastery',
    description: '每回合自身普攻/绝招行动后额外获得1点天极值\n我方全体受到的普攻/绝招/天极技/终结技伤害降低20%，造成的终结技伤害提高20%',
    ability: { tid: 314030174, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 314030174, type_des: 9, show_name: 6505139, skill_icon: 'mastery_skill_purple_02.png', text: 604400348, detail_text: 0, feature: [] },
    effectType: 'stat-modifier',
    targetType: 'all-allies',
  }),
  makeCatalogSkill({
    id: '314030175',
    name: '安魂长眠',
    type: 'Mastery',
    description: '【魂】的层数上限提升至8层。当自身【魂】达到8层时，终结技将增强为【永眠终曲】：额外有30%概率让目标陷入{0}，每个单位每回合最多可被添加2次',
    ability: { tid: 314030175, type: 3, dmg_type: 9, effect_type: 0, run_type: 1 },
    abilityDes: { tid: 314030175, type_des: 9, show_name: 6505140, skill_icon: 'mastery_skill_purple_03.png', text: 604400349, detail_text: 0, feature: [196] },
    effectType: 'status',
    targetType: 'all-enemies',
  }),
];

export const RULES = [
  {
    skillId: '2104030113',
    kind: 'h1040301-ultimate',
    requires: ['对敌方全体造成83%法术伤害'],
    evidence: '安魂曲：按2/4/6层【魂】附带吸血转化治疗溢转护盾、真伤与debuff加成、削减目标一半能量与能量削减抗性',
    config: {},
  },
  {
    skillId: '2104030123',
    kind: 'layer',
    requires: ['敌我双方任意角色死亡时，自身将获得1层【魂】，每个角色仅能获取1次'],
    evidence: '敌我双方任意角色死亡时，自身将获得1层【魂】，每个角色仅能获取1次',
    config: { name: SOUL_LAYER, cap: 6, perDeath: 1, perLayer: soulPerLayer() },
  },
  {
    skillId: '2104030123',
    kind: 'h1040301-tianji',
    requires: ['并添加1-5层【魂殇】', '立即为敌方添加【彼岸花】'],
    evidence: '魂归彼岸：按敌方血量百分比添加1-5层【魂殇】；战斗开始为敌方添加【彼岸花】，敌方回能/治疗同步获取20%（每回合上限2000能/100%血）',
    config: {},
  },
  {
    skillId: '4104030161',
    kind: 'h1040301-awakening-1',
    requires: ['战斗开始时，立即获得2层【魂】', '1场战斗仅能添加2次【往生渡】'],
    evidence: '开局+2层【魂】；自身及除自身外我方攻击最高单位回合结束时额外释放1次终结技；每累计获得2层【魂】添加【往生渡】（限2次）',
    config: {},
  },
  {
    skillId: '4104030162',
    kind: 'h1040301-awakening-2',
    requires: ['战斗开始时，额外获得1层【魂】', '每回合限制生效2次'],
    evidence: '开局+1层【魂】；通过角色死亡获取【魂】时额外释放1次终结技（每回合限2次）；强化【往生渡】换血与破盾50%',
    config: {},
  },
  {
    skillId: '4104030163',
    kind: 'h1040301-awakening-3',
    requires: ['自身立即获得60%自身最大生命值的护盾', '自身拥有6层【魂】时'],
    evidence: '开局自身60%生命护盾，其他友方30%伊丽丝生命护盾（上限130%）；6层【魂】时安魂曲伤害+60%且受普攻/绝招/终结技减伤60%',
    config: {},
  },
  {
    skillId: '314030171',
    kind: 'layer',
    requires: ['战斗开始时，额外获得2层【魂】', '自身额外获得20%最大生命值的护盾'],
    evidence: '战斗开始时，额外获得2层【魂】；通过敌我双方角色死亡途径获取【魂】时（魂溢出时也可触发），自身额外获得20%最大生命值的护盾',
    config: { name: SOUL_LAYER, opening: 2, deathShieldRatio: 0.2, perLayer: soulPerLayer() },
  },
  {
    skillId: '314030171',
    kind: 'h1040301-mastery-1',
    requires: ['战斗开始时，额外获得2层【魂】'],
    evidence: '幽焰噬魂：取代目录占位触发器',
    config: { replaceTriggers: true },
  },
  {
    skillId: '314030172',
    kind: 'h1040301-mastery-2',
    requires: ['提高我方全体5%的护盾加成，最大可叠加5层，回合结束时移除'],
    evidence: '每回合首终结技降敌方随机1人1天极值；释放终结技后我方全体护盾加成+5%（上限5层，回合结束移除）',
    config: { replaceTriggers: true },
  },
  {
    skillId: '314030173',
    kind: 'h1040301-mastery-3',
    requires: ['我方其他角色获得10%最大生命值的护盾', '累计获取2层【魂】时'],
    evidence: '死亡获取【魂】时（溢出可触发）其他友方获10%最大生命护盾；每死亡累计获2层【魂】自身获1层【唤醒】',
    config: { replaceTriggers: true },
  },
  {
    skillId: '314030174',
    kind: 'h1040301-mastery-4',
    requires: ['我方全体受到的普攻/绝招/天极技/终结技伤害降低20%，造成的终结技伤害提高20%'],
    evidence: '每回合普攻/绝招行动后+1天极值；我方全体受普攻/绝招/天极/终结技减伤20%、终结技伤害+20%',
    config: { replaceTriggers: true },
  },
  {
    skillId: '314030175',
    kind: 'layer',
    requires: ['【魂】的层数上限提升至8层'],
    evidence: '【魂】的层数上限提升至8层',
    config: { name: SOUL_LAYER, cap: 8, perLayer: soulPerLayer() },
  },
  {
    skillId: '314030175',
    kind: 'h1040301-mastery-5',
    requires: ['【魂】的层数上限提升至8层', '额外有30%概率让目标陷入'],
    evidence: '8层【魂】时终结技强化为【永眠终曲】：30%概率施加【安眠】（每人每回合限2次），免疫时受15%最大生命真伤，受5次技能伤害提前解除',
    config: { replaceTriggers: true },
  },
];

export const HANDLERS = {
  'h1040301-ultimate': ({ unit, state }) => {
    syncSoulAuraAndThresholds(unit, state);

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      syncSoulAuraAndThresholds(unit, hookState);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      syncSoulAuraAndThresholds(unit, hookState);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id !== unit.id) return false;
      if (Number(payload?.skill?.id) !== 2104030113) return false;
      const souls = layerValue(unit, SOUL_LAYER);
      const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;
      const round = Number(hookState?.round ?? 1);
      const enemies = livingEnemies(hookState, unit.team);

      // 2层【魂】: 35%伤害转治疗，攻击最高与血量最低单位分别至少回复伊丽丝15%最大生命，溢出全额转护盾
      if (souls >= 2) {
        let totalDmg = 0;
        const dmgMap = hookState?.actionContext?.damage;
        if (dmgMap instanceof Map) {
          for (const val of dmgMap.values()) totalDmg += Number(val || 0);
        }
        const allies = livingTeam(hookState, unit.team);
        const highestAtk = pickHighestAttack(allies, 1)[0];
        const lowestHp = pickLowestHp(allies, 1)[0];
        const recipients = new Set([highestAtk, lowestHp].filter(Boolean));
        const healAmt = Math.max(Math.floor(totalDmg * 0.35), Math.floor(effectiveMaxHp(unit) * 0.15));
        for (const ally of recipients) {
          healUnit(unit, ally, healAmt, hookState, { actionId, overflowToShield: true });
        }
      }

      // 4层【魂】: 额外造成自身10%最大生命真伤，目标每层负面+1.5%（上限10层，每控制计3层）
      if (souls >= 4) {
        const irisMax = effectiveMaxHp(unit);
        for (const enemy of enemies) {
          if (!enemy.alive) continue;
          let weight = 0;
          for (const d of enemy.debuffs ?? []) {
            if (CONTROL_TYPES.has(d.statusType ?? d.type) || d.preventAction) weight += 3;
            else weight += Math.max(1, Number(d.stacks ?? 1));
          }
          weight = Math.min(10, weight);
          const ratio = 0.10 + 0.015 * weight;
          dealBonusDamage(unit, enemy, irisMax * ratio, hookState, {
            actionId,
            isTrueDamage: true,
            prompt: PROMPT.HARM_REAL,
          });
        }
      }

      // 6层【魂】: 削减目标一半能量，提升自身10%能量削减抗性（上限40%，回合结束清除）
      if (souls >= 6) {
        for (const enemy of enemies) {
          if (!enemy.alive) continue;
          const half = Math.floor((enemy.energy || 0) * 0.5);
          if (half > 0) reduceEnergy(enemy, half);
        }
        unit.buffs ??= [];
        upsertModifier(unit.buffs, {
          id: 'h1040301-soul6-res',
          statType: 'status-resist',
          magnitude: 0.10,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '2104030113',
        }, { maxStacks: 4, stacksToAdd: 1, round });
      }

      // 8层【魂】 + 专精5 (314030175): 永眠终曲 — 30%概率陷入【安眠】（每人每回合限2次）
      if (souls >= 8 && hasSkill(unit, '314030175')) {
        const rand = typeof hookState?.random === 'function' ? hookState.random : Math.random;
        for (const enemy of enemies) {
          if (!enemy.alive) continue;
          const key = counterKey('h1040301-sleep-apply', round, enemy.id);
          if (readCounter(unit, key) >= 2) continue;
          if (rand() < 0.30) {
            bumpCounter(unit, key, 1);
            const applied = applyControlOrDebuff(unit, enemy, {
              id: SLEEP_ID,
              type: 'stun',
              statusType: 'stun',
              duration: 1,
              preventAction: true,
              round,
              events: hookState?.events,
              actionId,
              abilityId: 2104030113,
            });
            if (!applied) {
              // 安眠被免疫时额外造成安魂师15%最大生命真伤
              dealBonusDamage(unit, enemy, effectiveMaxHp(unit) * 0.15, hookState, {
                actionId,
                isTrueDamage: true,
                prompt: PROMPT.HARM_REAL,
              });
            } else {
              proprietaryOf(enemy).h1040301SleepHits = 0;
            }
          }
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, () => {
      removeModifierById(unit.buffs, 'h1040301-soul6-res', unit.id);
      return null;
    }, {});
    return { ultimate: true };
  },

  'h1040301-tianji': ({ unit, state }) => {
    for (const enemy of livingEnemies(state, unit.team)) {
      enemy.debuffs ??= [];
      upsertModifier(enemy.debuffs, {
        id: SPIDER_LILY_ID,
        type: SPIDER_LILY_ID,
        dispellable: false,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '2104030123',
      }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    }

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;
      const round = Number(hookState?.round ?? 1);

      // 魂归彼岸: 添加1-5层【魂殇】，血量百分比越高层数越多
      if (payload?.actor?.id === unit.id && Number(payload?.skill?.id) === 2104030123) {
        for (const enemy of livingEnemies(hookState, unit.team)) {
          const hpPct = enemy.hp / Math.max(1, enemy.maxHp);
          const stacks = Math.min(5, Math.max(1, Math.ceil(hpPct * 5)));
          enemy.debuffs ??= [];
          upsertModifier(enemy.debuffs, {
            id: SOUL_SHANG_ID,
            statModifiers: {
              'attack-percent': -0.02,
              'defense-percent': -0.02,
              'heal-received': -0.02,
            },
            durationType: 'timed',
            duration: 2,
            remainingRounds: 2,
            source: unit.id,
            sourceSkill: '2104030123',
          }, { maxStacks: 10, stacksToAdd: stacks, round });
        }
      }

      // 彼岸花: 同步获取敌方治疗/回能的20%（每回合上限2000能量、100%最大生命值）
      if (unit.alive && Array.isArray(hookState?.events)) {
        const energyCapKey = counterKey('h1040301-lily-energy', round, unit.id);
        const healCapKey = counterKey('h1040301-lily-heal', round, unit.id);
        const maxHealRound = effectiveMaxHp(unit);
        for (const ev of hookState.events) {
          if (!ev || ev.h1040301LilyProcessed || ev.h1040301FromLily) continue;
          const aimId = ev.aimId ?? ev.target;
          const enemy = livingEnemies(hookState, unit.team).find(e => e.id === aimId);
          if (!enemy || !hasModifier(enemy.debuffs, SPIDER_LILY_ID)) continue;
          if (ev.kind === 'heal' || (ev.kind === 'effect' && ev.type === 'heal')) {
            ev.h1040301LilyProcessed = true;
            const gained = Number(ev.actualHeal ?? ev.value ?? 0);
            const share = Math.floor(gained * 0.20);
            const used = readCounter(unit, healCapKey);
            const allowed = Math.min(share, Math.max(0, maxHealRound - used));
            if (allowed > 0) {
              bumpCounter(unit, healCapKey, allowed);
              const beforeLen = hookState.events.length;
              healUnit(unit, unit, allowed, hookState, { actionId, applyHealBonuses: false });
              for (let i = beforeLen; i < hookState.events.length; i++) {
                hookState.events[i].h1040301FromLily = true;
              }
            }
          } else if (ev.kind === 'effect' && ev.type === 'energy' && ev.energyType === 'gain') {
            ev.h1040301LilyProcessed = true;
            const gained = Number(ev.magnitude ?? 0);
            const share = Math.floor(gained * 0.20);
            const used = readCounter(unit, energyCapKey);
            const allowed = Math.min(share, Math.max(0, 2000 - used));
            if (allowed > 0) {
              bumpCounter(unit, energyCapKey, allowed);
              grantEnergy(unit, allowed);
            }
          }
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload) => {
      const dead = payload?.unit;
      if (dead) removeModifierById(dead.debuffs, SOUL_SHANG_ID, unit.id);
      return null;
    }, {});
    return { tianji: true };
  },

  'h1040301-awakening-1': ({ unit, state, events }) => {
    const cap = hasSkill(unit, '314030175') ? 8 : 6;
    const before = layerValue(unit, SOUL_LAYER);
    const after = addLayer(unit, SOUL_LAYER, 2, { max: cap, perLayer: soulPerLayer() });
    const delta = after - before;
    if (delta > 0 && Array.isArray(events ?? state?.events)) {
      (events ?? state.events).push({
        kind: 'proprietary-layer',
        aimId: unit.id,
        name: SOUL_LAYER,
        value: after,
        delta,
        reason: 'h1040301-a1-opening',
      });
    }
    syncSoulAuraAndThresholds(unit, state);

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!unit.alive || payload?.extra) return false;
      const actor = payload?.actor;
      if (!actor || actor.team !== unit.team) return false;
      const others = livingTeam(hookState, unit.team).filter(a => a.id !== unit.id);
      const topOther = pickHighestAttack(others, 1)[0];
      if (actor.id !== unit.id && actor.id !== topOther?.id) return false;
      const round = Number(hookState?.round ?? 1);
      const key = counterKey('h1040301-a1-extra-ult', round, actor.id);
      if (readCounter(unit, key) >= 1) return false;
      bumpCounter(unit, key, 1);
      return { kind: 'extra-action', actorId: unit.id, action: 'ultimate', reason: 'h1040301-a1-turn-end' };
    }, {});
    return { awakening: 1 };
  },

  'h1040301-awakening-2': ({ unit, state, events }) => {
    const cap = hasSkill(unit, '314030175') ? 8 : 6;
    const before = layerValue(unit, SOUL_LAYER);
    const after = addLayer(unit, SOUL_LAYER, 1, { max: cap, perLayer: soulPerLayer() });
    const delta = after - before;
    if (delta > 0 && Array.isArray(events ?? state?.events)) {
      (events ?? state.events).push({
        kind: 'proprietary-layer',
        aimId: unit.id,
        name: SOUL_LAYER,
        value: after,
        delta,
        reason: 'h1040301-a2-opening',
      });
    }
    syncSoulAuraAndThresholds(unit, state);

    const seen = new Set();
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      if (!unit.alive) return false;
      const dead = payload?.unit;
      if (!dead || seen.has(dead.id)) return false;
      seen.add(dead.id);
      const round = Number(hookState?.round ?? 1);
      const key = counterKey('h1040301-a2-death-ult', round, unit.id);
      if (readCounter(unit, key) >= 2) return false;
      bumpCounter(unit, key, 1);
      return { kind: 'extra-action', actorId: unit.id, action: 'ultimate', reason: 'h1040301-a2-death' };
    }, {});
    return { awakening: 2 };
  },

  'h1040301-awakening-3': ({ unit, state }) => {
    const irisMax = effectiveMaxHp(unit);
    grantShield(unit, irisMax * 0.60, state);
    for (const ally of livingTeam(state, unit.team)) {
      if (ally.id === unit.id) continue;
      const amt = Math.min(effectiveMaxHp(ally) * 1.30, irisMax * 0.30);
      grantShield(ally, amt, state);
    }
    syncSoulAuraAndThresholds(unit, state);
    return { awakening: 3 };
  },

  'h1040301-mastery-1': ({ unit, state }) => {
    syncSoulAuraAndThresholds(unit, state);
    return { mastery: 1 };
  },

  'h1040301-mastery-2': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== unit.id || payload?.actionType !== 'ultimate') return false;
      const round = Number(state?.round ?? 1);
      for (const ally of livingTeam(state, unit.team)) {
        ally.buffs ??= [];
        upsertModifier(ally.buffs, {
          id: 'h1040301-m2-shield-bonus',
          statType: 'shield-bonus',
          magnitude: 0.05,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '314030172',
        }, { maxStacks: 5, stacksToAdd: 1, round });
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, state) => {
      for (const ally of state?.allUnits ?? []) {
        if (ally.team !== unit.team) continue;
        removeModifierById(ally.buffs, 'h1040301-m2-shield-bonus', unit.id);
      }
      return null;
    }, {});
    return { mastery: 2 };
  },

  'h1040301-mastery-3': ({ unit, state }) => {
    const ip = proprietaryOf(unit);
    ip.h1040301AwakenCharges = 0;
    const prevGuard = ip.fatalGuard;
    ip.fatalGuard = (victim, ctx) => {
      if (ip.h1040301AwakenCharges > 0) {
        ip.h1040301AwakenCharges -= 1;
        clearControlDebuffs(victim);
        const maxHp = effectiveMaxHp(victim);
        const newHp = Math.min(victim.maxHp, Math.max(1, Math.floor(maxHp * 0.35)));
        grantShield(victim, maxHp * 0.35, state, { actionId: ctx?.actionId ?? 0 });
        grantEnergy(victim, 650);
        victim.buffs ??= [];
        upsertModifier(victim.buffs, {
          id: 'h1040301-m3-awaken-dr',
          statType: 'damage-reduction',
          magnitude: 0.65,
          durationType: 'timed',
          duration: 1,
          remainingRounds: 1,
          source: unit.id,
          sourceSkill: '314030173',
        }, { maxStacks: 1, stacksToAdd: 1, round: Number(state?.round ?? 1) });
        return { survived: true, hp: newHp };
      }
      return typeof prevGuard === 'function' ? prevGuard(victim, ctx) : null;
    };

    const seen = new Set();
    let deathSoulCount = 0;
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      if (!unit.alive) return false;
      const dead = payload?.unit;
      if (!dead || seen.has(dead.id)) return false;
      seen.add(dead.id);
      deathSoulCount += 1;
      const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;
      for (const ally of livingTeam(hookState, unit.team)) {
        if (ally.id === unit.id) continue;
        grantShield(ally, effectiveMaxHp(ally) * 0.10, hookState, { actionId });
      }
      if (deathSoulCount % 2 === 0) {
        ip.h1040301AwakenCharges += 1;
      }
      return null;
    }, {});
    return { mastery: 3 };
  },

  'h1040301-mastery-4': ({ unit, state }) => {
    for (const ally of livingTeam(state, unit.team)) {
      ally.buffs ??= [];
      for (const actionType of ['attack', 'ultimate', 'tianji']) {
        upsertModifier(ally.buffs, {
          id: `h1040301-m4-dr-${actionType}`,
          statType: 'damage-reduction',
          actionType,
          magnitude: 0.20,
          durationType: 'permanent',
          source: unit.id,
          sourceSkill: '314030174',
        }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
      }
      upsertModifier(ally.buffs, {
        id: 'h1040301-m4-ult-dmg',
        statType: 'damage-bonus',
        actionType: 'ultimate',
        magnitude: 0.20,
        durationType: 'permanent',
        source: unit.id,
        sourceSkill: '314030174',
      }, { maxStacks: 1, stacksToAdd: 1, round: 0 });
    }
    return { mastery: 4 };
  },

  'h1040301-mastery-5': ({ unit }) => {
    // 安眠: 持续期间累计受到5次技能伤害提前清除
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      const target = payload?.target;
      if (!target?.alive || !hasModifier(target.debuffs, SLEEP_ID)) return false;
      if (payload?.harm?.dodged || payload?.harm?.isStatusTick) return false;
      if (!['attack', 'ultimate', 'tianji'].includes(payload?.actionType)) return false;
      const tp = proprietaryOf(target);
      tp.h1040301SleepHits = Number(tp.h1040301SleepHits || 0) + 1;
      if (tp.h1040301SleepHits >= 5) {
        tp.h1040301SleepHits = 0;
        removeModifierById(target.debuffs, SLEEP_ID, unit.id);
      }
      return null;
    }, {});
    return { mastery: 5 };
  },
};
