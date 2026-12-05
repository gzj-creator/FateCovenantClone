/**
 * Batch B: 1:1 proprietary rules for Chaotic UR Masteries (5040101–5040701, 29 skills).
 * Merged into PROPRIETARY_SKILL_RULES and HANDLERS by proprietary-rules.mjs.
 */

import {
  PROPRIETARY_EVENT_KINDS,
  PROPRIETARY_HOOKS,
  addLayer,
  clearShield,
  consumeLayers,
  gainTianji,
  layerValue,
  proprietaryOf,
  registerHook,
} from './proprietary-state.mjs';
import { effectiveAttack, effectiveMaxHp } from './effect-executor.mjs';
import {
  STAT_TYPES,
  adjustEnergyNamed,
  applyPermanentDebuff,
  applyPermanentStat,
  cleanseDebuffs,
  dealTrueDamage,
  dispelBuffs,
  emitProprietary,
  grantShieldNamed,
  healNamedUnit,
  livingAlliesOf,
  livingEnemiesOf,
} from './proprietary-helpers.mjs';

export const BATCH_B_RULES = [
  // B1: 354010172 夜璃 (潜能蕴养) - 终结技后全队+10%最终伤害(上限40%，回合结束移除)
  {
    skillId: '354010172', kind: 'yeli-ult-team-dmg',
    requires: ['自身每次释放终结技后，提高我方全体10%的最终伤害加成，最高可提升至40%，回合结束时移除'],
    evidence: '每次释放终结技后我方全体+10%最终伤害加成(上限40%)，回合结束移除',
    reportedEffectTypes: ['stat-modifier'],
    config: { step: 0.10, maxStacks: 4, replaceTriggers: true },
  },

  // B2: 354010173 夜璃 (核心突破) - 【潜伏】+20%最终命中；退出【潜伏】永久+60%最终减伤并传递【潜伏】给最高攻队友(1次/场)
  {
    skillId: '354010173', kind: 'yeli-lurk-core',
    requires: [
      '自身退出【潜伏】状态时，永久获得60%的最终伤害减免，并将【潜伏】传递给自身外的我方攻击最高单位，1场战斗仅能传递1次',
      '处于【潜伏】状态的角色额外提升20%最终命中率',
    ],
    evidence: '【潜伏】+20%最终命中率；夜璃退出【潜伏】永久获得+60%最终减伤并将【潜伏】传递给自身外攻击最高友方(1次/场)',
    reportedEffectTypes: ['stat-modifier'],
    config: { hitBonus: 0.20, exitDr: 0.60, replaceTriggers: true },
  },

  // B4: 354010175 夜璃 (真我超越) - 退出【潜伏】免疫后续能量削减与后续2次控制，全队+1000能量+1天极值
  {
    skillId: '354010175', kind: 'yeli-lurk-transcend',
    requires: [
      '自身退出【潜伏】状态时，将免疫后续的能量削减效果和后续的2次控制效果，并为我方全体角色恢复1000点能量值和1点天极值',
    ],
    evidence: '退出【潜伏】免疫能量削减与后续2次控制，全队恢复1000能量与1点天极值',
    reportedEffectTypes: ['energy'],
    config: { controlImmune: 2, energy: 1000, tianji: 1, replaceTriggers: true },
  },

  // B5 (354020172), B6 (354020174): catalog on-round-start 60% shield and on-round-end full missing-HP heal
  // already execute with passive-action-start client animations; tianji-drain / tianji-gain handle the Tianji clauses.

  // B7: 354020175 苏苏 (魅霭封喉) - 复制行动无视100%防御与+100%最终伤害；首次普攻/绝招全队+1000能量
  {
    skillId: '354020175', kind: 'susu-copy-and-energy',
    requires: [
      '复制释放的普攻/绝招/终结技/天极技无视敌人100%的防御，且最终伤害额外提高100%',
      '自身首次普攻/绝招行动后，恢复我方全体1000能量值',
    ],
    evidence: '复制行动无视100%防御且+100%最终伤害；首次普攻/绝招行动后全队恢复1000能量',
    reportedEffectTypes: ['energy', 'stat-modifier'],
    config: { energy: 1000, ignoreDef: 1.0, dmgBonus: 1.0, replaceTriggers: true },
  },

  // B8: 354030172 千千结 (潜能蕴养) - 终结技后自身+20%最终伤害、其余冲锋友方+10%，上限3层回合结束移除
  {
    skillId: '354030172', kind: 'qianqianjie-ult-charge-aura',
    requires: ['每次释放终结技后，自身提升20%的最终伤害加成，我方其余冲锋职业冒险者额外获得其一半的加成，最高可叠加3次，回合结束时移除'],
    evidence: '每次终结技后自身+20%最终伤害加成，其余冲锋职业(profession=2)友方+10%，上限3层，回合结束移除',
    reportedEffectTypes: ['stat-modifier'],
    config: { selfStep: 0.20, allyStep: 0.10, profession: 2, maxStacks: 3, replaceTriggers: true },
  },

  // B9: 354030173 千千结 (核心突破) - 每回合首终结技必暴 + 斩杀<20%最大生命目标并偷取10%攻击(上限自身10%攻，每敌1次)
  {
    skillId: '354030173', kind: 'qianqianjie-execute-steal',
    requires: [
      '每回合首次释放的终结技必定暴击',
      '所有最大生命值低于20%的目标，并偷取被斩杀角色10%的攻击力（无法超过自身攻击的10%，每个角色1场战斗仅可被偷取1次）',
    ],
    evidence: '每回合首次终结技必暴；终结技斩杀生命值低于20%最大生命的目标并偷取10%攻击力(上限自身攻击10%，每目标限1次)',
    reportedEffectTypes: ['damage', 'stat-modifier'],
    config: { executeHpRatio: 0.20, stealRatio: 0.10, replaceTriggers: true },
  },

  // B11: 354030175 千千结 (真我超越) - 前2回合全队【乱针结护】+每回合追击1次天极技+首天极技必暴+50%全伤害加成
  {
    skillId: '354030175', kind: 'qianqianjie-transcend',
    requires: [
      '战斗前2回合，我方全体都将获得【乱针结护】效果；千千结每回合都可追击1次天极技，且每回合首次释放的天极技必定暴击',
      '所有伤害加成提升至50%',
    ],
    evidence: '前2回合全队【乱针结护】；每回合追击1次天极技且首次天极技必暴；永久+50%所有伤害加成',
    reportedEffectTypes: ['stat-modifier'],
    config: { dmgBonus: 0.50, replaceTriggers: true },
  },

  // B12: 354040171 零 (本源感知) - {0}触发时清除我方全体控制并全队+1000能量
  {
    skillId: '354040171', kind: 'zero-origin-cleanse-energy',
    requires: ['触发时，额外清除我方全体的控制效果，并为我方全体额外固定回复1000点能量值'],
    evidence: '超凡生命耗尽或首次重伤触发时，清除我方全体控制效果并为我方全体回复1000点能量值',
    reportedEffectTypes: ['dispel', 'energy'],
    limitations: ['the exact {0} trigger status id is unresolved; triggered when super-hp depletes or hp first falls below 50%'],
    config: { energy: 1000, replaceTriggers: true },
  },

  // B13 (354040172), B15 (354040174): catalog on-round-start 35% team shield & on-round-end 25% team heal
  // already execute with passive-action-start client animations; tianji-drain / tianji-gain handle the Tianji clauses.

  // B14: 354040173 零 (核心突破) - 前2回合全员存活且>=2人时免疫死亡 + 终结技净化全队随机3个减益
  {
    skillId: '354040173', kind: 'zero-death-immune-cleanse',
    requires: [
      '战斗前2回合，队伍中无阵亡角色并且冒险者人数不少于2人时，自身将免疫死亡',
      '自身释放终结技时将额外净化我方全体每人随机3个减益效果',
    ],
    evidence: '前2回合队伍无阵亡且人数>=2时自身免疫死亡；释放终结技净化我方全体每人3个减益',
    reportedEffectTypes: ['dispel'],
    config: { immuneRounds: 2, minTeamSize: 2, cleanseCount: 3, replaceTriggers: true },
  },

  // B16: 354040175 零 (真我超越) - 复活无视限制并全队+3天极值+免疫3次终结技/天极技伤害；天极技驱散敌方全体3个增益
  {
    skillId: '354040175', kind: 'zero-revive-and-dispel',
    requires: [
      '的复活将无视复活失败、无法复活等复活限制类效果，并使我方全体每人各恢复3点天极值，免疫后续3次终结技/天极技伤害',
      '自身的天极技将额外驱散敌方全体随机3个增益效果',
    ],
    evidence: '复活无视禁复活限制，全队+3天极值并免疫后续3次终结技/天极技伤害；天极技驱散敌方全体3个增益',
    reportedEffectTypes: ['revive', 'dispel'],
    config: { tianji: 3, immuneHits: 3, dispelCount: 3, replaceTriggers: true },
  },

  // B17 (354050172), B19 (354050174): catalog on-round-start 100% shield & 25% heal already execute with
  // passive-action-start client animations; tianji-drain / tianji-gain handle the Tianji clauses.

  // B18: 354050173 烬 (核心突破) - 终结技保留龙魂、+100%命中，终结技反击后50%概率追击免费终结技(限3次/场)
  {
    skillId: '354050173', kind: 'jin-dragon-soul-core',
    requires: [
      '释放【龙魂·裂石破天】后，自身将全额保留龙魂值',
      '【龙魂·裂石破天】额外附带100%最终命中率',
      '50%概率额外跟随释放1次无消耗的终结技，每场战斗限制触发3次',
    ],
    evidence: '终结技全额保留龙魂并+100%最终命中率；终结技反击后50%概率追击1次无消耗终结技(上限3次/场)',
    reportedEffectTypes: ['stat-modifier'],
    config: { hitBonus: 1.0, followChance: 0.50, maxPerBattle: 3, replaceTriggers: true },
  },

  // B20: 354050175 烬 (真我超越) - 龙魂不清空 + 终结技无视护盾并斩杀<25%生命敌方
  {
    skillId: '354050175', kind: 'jin-dragon-soul-transcend',
    requires: [
      '回合结束时，将不再清空龙魂值，龙魂值持续叠加至战斗结束',
      '【龙魂·裂石破天】造成的伤害将无视护盾，并斩杀生命值低于25%的敌方目标',
    ],
    evidence: '龙魂持续叠加至战斗结束；终结技伤害无视护盾并斩杀生命值低于25%的敌方',
    reportedEffectTypes: ['damage'],
    config: { executeHpRatio: 0.25, replaceTriggers: true },
  },

  // B22: 354060173 奈奈子 (核心突破) - 流星火雨将僵直转倾泻；迪迪退场立即满血(无视禁疗/减疗)
  {
    skillId: '354060173', kind: 'nanako-pour-and-didi-heal',
    requires: [
      '【流星火雨】将使所有目标的【僵直】立即转化为【倾泻】状态',
      '【迪迪】退场后，奈奈子将立即回到满血状态，无视治疗减益效果',
    ],
    evidence: '【流星火雨】将敌方【僵直】转化为【倾泻】；【迪迪】退场后奈奈子无视治疗减益回到满血',
    reportedEffectTypes: ['heal'],
    config: { replaceTriggers: true },
  },

  // B23: 354060174 奈奈子 (极意自现) - 反击降低敌方5%防御(上限30%，每回合重置)
  {
    skillId: '354060174', kind: 'nanako-counter-def-shred',
    requires: ['反击时额外降低敌方5%的防御，最高降低至30%，每回合重置'],
    evidence: '反击命中时降低目标5%防御力(上限30%，每回合开始重置)',
    reportedEffectTypes: ['stat-modifier'],
    config: { defStep: 0.05, maxStacks: 6, replaceTriggers: true },
  },

  // B25: 354070171 绮梦·蜜雪儿 (本源感知) - 进入战斗进入【极寒幽隐】状态
  {
    skillId: '354070171', kind: 'dream-michelle-frost-stealth',
    requires: ['进入战斗，绮梦·蜜雪儿进入【极寒幽隐】状态'],
    evidence: '进入战斗获得【极寒幽隐】状态',
    reportedEffectTypes: ['stat-modifier'],
    config: { layer: '极寒幽隐', replaceTriggers: true },
  },

  // B26: 354070172 绮梦·蜜雪儿 (潜能蕴养) - 50%概率免疫非强效控制
  {
    skillId: '354070172', kind: 'dream-michelle-control-resist-50',
    requires: ['蜜雪儿受到的非强效控制效果，将有50%概率免疫'],
    evidence: '受到控制效果时有50%概率免疫',
    reportedEffectTypes: ['stat-modifier'],
    config: { chance: 0.50 },
  },

  // B27: 354070173 绮梦·蜜雪儿 (核心突破) - 【极寒幽隐】期间终结技偷取全敌5%攻击(上限4层)；首回合敌方全体行动优先级-1
  {
    skillId: '354070173', kind: 'dream-michelle-stealth-steal',
    requires: [
      '处于【极寒幽隐】状态时，每次释放终结技偷取所有目标5%最终攻击力，最高4层',
      '首回合开始前使敌方全体行动优先级-1，持续至战斗结束',
    ],
    evidence: '【极寒幽隐】下每次终结技偷取全体敌方5%最终攻击(上限4层)；战斗开始敌方全体行动优先级-1(速度-10%)',
    reportedEffectTypes: ['stat-modifier'],
    config: { stealStep: 0.05, maxStacks: 4, prioritySpeedPenalty: -0.10, replaceTriggers: true },
  },

  // B28: 354070174 绮梦·蜜雪儿 (极意自现) - 首回合100%免疫非强效控制
  {
    skillId: '354070174', kind: 'dream-michelle-round1-control-immune',
    requires: ['首回合受到的非强效控制效果100%概率免疫'],
    evidence: '首回合受到的控制效果100%概率免疫',
    reportedEffectTypes: ['stat-modifier'],
    config: { round: 1, replaceTriggers: true },
  },

  // B29: 354070175 绮梦·蜜雪儿 (真我超越) - 每回合首终结技使目标行动优先级-1(无限叠加)；首次退出【极寒幽隐】50%再次进入
  {
    skillId: '354070175', kind: 'dream-michelle-transcend',
    requires: [
      '每回合首次释放终结技时额外使目标行动优先级-1，可无限叠加',
      '首次退出【极寒幽隐】状态时有50%概率再次进入',
    ],
    evidence: '每回合首次终结技使目标行动优先级-1(速度-10%，无限叠加)；首次退出【极寒幽隐】50%概率重新进入',
    reportedEffectTypes: ['stat-modifier'],
    config: { prioritySpeedPenalty: -0.10, reenterChance: 0.50, replaceTriggers: true },
  },
];

export const BATCH_B_HANDLERS = Object.freeze({
  'yeli-ult-team-dmg': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let stacks = 0;
    for (const ally of (state?.allUnits ?? []).filter(u => u.team === unit.team)) {
      (ally.passiveModifiers ??= []).push({
        statType: STAT_TYPES.DAMAGE_BONUS, magnitude: cfg.step, source: unit.id, sourceSkill: `${sourceSkill}:ult-dmg`,
        statCondition: () => stacks,
      });
    }
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      stacks = Math.min(cfg.maxStacks, stacks + 1);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, () => {
      stacks = 0;
      return false;
    }, {});
    return { step: cfg.step, maxStacks: cfg.maxStacks };
  },

  'yeli-lurk-core': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    const prop = proprietaryOf(unit);
    if (layerValue(unit, '潜伏') === 0) addLayer(unit, '潜伏', 1);
    const attachHitBuff = target => {
      (target.passiveModifiers ??= []).push({
        statType: STAT_TYPES.HIT_RATE, magnitude: cfg.hitBonus, source: unit.id, sourceSkill: `${sourceSkill}:lurk-hit`,
        statCondition: () => (layerValue(target, '潜伏') > 0 ? 1 : 0),
      });
    };
    for (const ally of (state?.allUnits ?? []).filter(u => u.team === unit.team)) {
      attachHitBuff(ally);
    }
    let transferred = false;
    const exitLurk = (owner, hookState, actionId = 0) => {
      if (layerValue(owner, '潜伏') <= 0) return false;
      consumeLayers(owner, '潜伏', layerValue(owner, '潜伏'));
      applyPermanentStat(owner, { statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: cfg.exitDr, sourceSkill: `${sourceSkill}:exit-dr` });
      if (!transferred) {
        transferred = true;
        const others = livingAlliesOf(owner, hookState).filter(a => a.id !== owner.id);
        if (others.length) {
          const top = others.reduce((best, cur) => (effectiveAttack(cur) > effectiveAttack(best) ? cur : best), others[0]);
          addLayer(top, '潜伏', 1);
        }
      }
      for (const fn of owner.proprietary.onExitLurk ?? []) {
        if (typeof fn === 'function') fn(owner, hookState, actionId);
      }
      return true;
    };
    prop.exitLurk = exitLurk;
    // Exit 【潜伏】 after 夜璃's first own offensive action.
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id !== owner.id) return false;
      if (layerValue(owner, '潜伏') <= 0) return false;
      exitLurk(owner, hookState, payload.actionId ?? 0);
      return null;
    }, { oncePerBattle: true });
    return { hitBonus: cfg.hitBonus, exitDr: cfg.exitDr };
  },

  'yeli-lurk-transcend': ({ unit, rule }) => {
    const cfg = rule.config;
    const prop = proprietaryOf(unit);
    let fired = false;
    const onExit = (owner, hookState, actionId = 0) => {
      if (fired) return;
      fired = true;
      owner.proprietary.immuneEnergyLoss = true;
      owner.proprietary.controlImmuneCharges = (Number(owner.proprietary.controlImmuneCharges) || 0) + cfg.controlImmune;
      for (const ally of livingAlliesOf(owner, hookState)) {
        adjustEnergyNamed(hookState?.events, ally, {
          energyType: 'gain', magnitude: cfg.energy, sourceId: owner.id, actionId, reason: 'yeli-lurk-exit-energy',
        });
        gainTianji(ally, cfg.tianji, { events: hookState?.events, reason: 'yeli-lurk-exit-tianji' });
      }
    };
    (prop.onExitLurk ??= []).push(onExit);
    // Fallback if 354010173 isn't equipped: still trigger on first action end.
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (fired || payload?.actor?.id !== owner.id) return false;
      onExit(owner, hookState, payload.actionId ?? 0);
      return null;
    }, { oncePerBattle: true });
    return { controlImmune: cfg.controlImmune, energy: cfg.energy, tianji: cfg.tianji };
  },

  'susu-round-start-shield': ({ unit, rule }) => {
    const cfg = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      grantShieldNamed(hookState?.events, owner, effectiveMaxHp(owner) * cfg.shieldRatio, { reason: 'susu-round-shield' });
      return null;
    }, {});
    return { shieldRatio: cfg.shieldRatio };
  },

  'susu-round-end-full-heal': ({ unit }) => {
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      const allies = livingAlliesOf(owner, hookState);
      if (!allies.length) return false;
      const lowest = allies.reduce((best, cur) => (cur.hp < best.hp ? cur : best), allies[0]);
      const missing = Math.max(0, effectiveMaxHp(lowest) - lowest.hp);
      if (missing > 0) healNamedUnit(hookState?.events, lowest, missing, owner.id, 0);
      return null;
    }, {});
    return { fullMissingHeal: true };
  },

  'susu-copy-and-energy': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    const isCopied = () => Boolean(state?.actionContext?.extra);
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.IGNORE_DEFENSE, magnitude: cfg.ignoreDef, source: unit.id, sourceSkill: `${sourceSkill}:copy-ig`, statCondition: () => (isCopied() ? 1 : 0) },
      { statType: STAT_TYPES.DAMAGE_BONUS, magnitude: cfg.dmgBonus, source: unit.id, sourceSkill: `${sourceSkill}:copy-dmg`, statCondition: () => (isCopied() ? 1 : 0) },
    );
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      const actionId = payload.actionId ?? hookState?.currentActionId ?? 0;
      for (const ally of livingAlliesOf(owner, hookState)) {
        adjustEnergyNamed(hookState?.events, ally, {
          energyType: 'gain', magnitude: cfg.energy, sourceId: owner.id, actionId, reason: 'susu-first-action-energy',
        });
      }
      return null;
    }, { oncePerBattle: true });
    return { energy: cfg.energy, ignoreDef: cfg.ignoreDef, dmgBonus: cfg.dmgBonus };
  },

  'qianqianjie-ult-charge-aura': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let stacks = 0;
    for (const ally of (state?.allUnits ?? []).filter(u => u.team === unit.team)) {
      if (ally.id === unit.id) {
        (ally.passiveModifiers ??= []).push({
          statType: STAT_TYPES.DAMAGE_BONUS, magnitude: cfg.selfStep, source: unit.id, sourceSkill: `${sourceSkill}:self`,
          statCondition: () => stacks,
        });
      } else if (Number(ally.profession) === cfg.profession) {
        (ally.passiveModifiers ??= []).push({
          statType: STAT_TYPES.DAMAGE_BONUS, magnitude: cfg.allyStep, source: unit.id, sourceSkill: `${sourceSkill}:ally`,
          statCondition: () => stacks,
        });
      }
    }
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      stacks = Math.min(cfg.maxStacks, stacks + 1);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, () => {
      stacks = 0;
      return false;
    }, {});
    return { selfStep: cfg.selfStep, allyStep: cfg.allyStep, maxStacks: cfg.maxStacks };
  },

  'qianqianjie-execute-steal': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let firstUltRound = 0;
    const stolenEnemies = new Set();

    (unit.passiveModifiers ??= []).push({
      statType: STAT_TYPES.CRIT_RATE, actionType: 'ultimate', magnitude: 1.0, source: unit.id, sourceSkill: `${sourceSkill}:first-ult-crit`,
      statCondition: () => (Number(state?.round) !== firstUltRound ? 1 : 0),
    });

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const target = payload?.target;
      if (!target?.alive || target.team === owner.team) return false;
      if (target.hp >= effectiveMaxHp(target) * cfg.executeHpRatio) return false;
      const actionId = payload.actionId ?? hookState?.currentActionId ?? 0;
      dealTrueDamage(hookState, owner, target, target.hp, { actionId, reason: 'qianqianjie-execute', ignoreShield: true });
      if (!stolenEnemies.has(target.id)) {
        stolenEnemies.add(target.id);
        const steal = Math.min(Math.floor(effectiveAttack(target) * cfg.stealRatio), Math.floor(effectiveAttack(owner) * cfg.stealRatio));
        if (steal > 0) {
          applyPermanentStat(owner, { statType: STAT_TYPES.ATTACK_FLAT, magnitude: steal, sourceSkill: `${sourceSkill}:steal:${target.id}` });
          applyPermanentDebuff(target, { statType: STAT_TYPES.ATTACK_FLAT, magnitude: -steal, source: owner.id, sourceSkill: `${sourceSkill}:stolen` });
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id === owner.id && payload?.actionType === 'ultimate') {
        firstUltRound = Number(hookState?.round) || 1;
        return null;
      }
      return false;
    }, {});
    return { executeHpRatio: cfg.executeHpRatio, stealRatio: cfg.stealRatio };
  },

  'qianqianjie-transcend': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let firstTianjiRound = 0;

    // Permanent +50% all damage bonus + first Tianji each round guaranteed crit.
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.DAMAGE_BONUS, magnitude: cfg.dmgBonus, source: unit.id, sourceSkill: `${sourceSkill}:dmg50` },
      {
        statType: STAT_TYPES.CRIT_RATE, actionType: 'tianji', magnitude: 1.0, source: unit.id, sourceSkill: `${sourceSkill}:first-tj-crit`,
        statCondition: () => (Number(state?.round) !== firstTianjiRound ? 1 : 0),
      },
    );
    // Grant 【乱针结护】 to all allies for first 2 rounds if attachSilkWard is available.
    if (typeof unit.proprietary.attachSilkWard === 'function') {
      for (const ally of (state?.allUnits ?? []).filter(u => u.team === unit.team)) {
        unit.proprietary.attachSilkWard(ally);
      }
    }
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType === 'tianji') {
        firstTianjiRound = Number(hookState?.round) || 1;
        return false;
      }
      if (!payload?.extra) {
        return { kind: 'extra-action', actorId: owner.id, action: 'tianji', reason: 'qianqianjie-round-tianji' };
      }
      return false;
    }, { oncePerRound: true });
    return { dmgBonus: cfg.dmgBonus };
  },

  'zero-origin-cleanse-energy': ({ unit, rule }) => {
    const cfg = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      if (!owner.alive || payload?.target?.id !== owner.id) return false;
      const superDepleted = owner.proprietary.superHp.max > 0 && owner.proprietary.superHp.value === 0;
      const lowHp = owner.hp < effectiveMaxHp(owner) * 0.5;
      if (!superDepleted && !lowHp) return false;
      const actionId = payload.actionId ?? hookState?.currentActionId ?? 0;
      for (const ally of livingAlliesOf(owner, hookState)) {
        cleanseDebuffs(ally, 99, { controlOnly: true });
        adjustEnergyNamed(hookState?.events, ally, {
          energyType: 'gain', magnitude: cfg.energy, sourceId: owner.id, actionId, reason: 'zero-origin-energy',
        });
      }
      return null;
    }, { oncePerBattle: true });
    return { energy: cfg.energy };
  },

  'zero-round-start-team-shield': ({ unit, rule }) => {
    const cfg = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      for (const ally of livingAlliesOf(owner, hookState)) {
        grantShieldNamed(hookState?.events, ally, effectiveMaxHp(ally) * cfg.shieldRatio, { reason: 'zero-team-shield' });
      }
      return null;
    }, {});
    return { shieldRatio: cfg.shieldRatio };
  },

  'zero-death-immune-cleanse': ({ unit, rule, state }) => {
    const cfg = rule.config;
    const teamUnits = (state?.allUnits ?? []).filter(u => u.team === unit.team);
    unit.proprietary.canSurviveFatal = () =>
      Number(state?.round) <= cfg.immuneRounds
      && teamUnits.length >= cfg.minTeamSize
      && teamUnits.every(a => a.alive);

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      for (const ally of livingAlliesOf(owner, hookState)) {
        cleanseDebuffs(ally, cfg.cleanseCount);
      }
      return null;
    }, {});
    return { immuneRounds: cfg.immuneRounds, cleanseCount: cfg.cleanseCount };
  },

  'zero-round-end-team-heal': ({ unit, rule }) => {
    const cfg = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      for (const ally of livingAlliesOf(owner, hookState)) {
        healNamedUnit(hookState?.events, ally, effectiveMaxHp(ally) * cfg.healRatio, owner.id, 0);
      }
      return null;
    }, {});
    return { healRatio: cfg.healRatio };
  },

  'zero-revive-and-dispel': ({ unit, rule }) => {
    const cfg = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      if (payload?.unit?.id !== owner.id) return false;
      owner.alive = true;
      owner.hp = Math.max(1, Math.floor(effectiveMaxHp(owner)));
      clearShield(owner);
      owner.deadThisAction = false;
      const actionId = payload?.actionId ?? hookState?.currentActionId ?? 0;
      emitProprietary(hookState?.events, {
        kind: 'revive', id: actionId, aimId: owner.id, hp: owner.hp, energy: owner.energy, reason: 'zero-unstoppable-revive',
      });
      for (const ally of livingAlliesOf(owner, hookState)) {
        gainTianji(ally, cfg.tianji, { events: hookState?.events, reason: 'zero-revive-tianji' });
        const ap = proprietaryOf(ally);
        ap.immuneSkillHits = (Number(ap.immuneSkillHits) || 0) + cfg.immuneHits;
      }
      return null;
    }, { oncePerBattle: true });

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'tianji') return false;
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        dispelBuffs(enemy, cfg.dispelCount);
      }
      return null;
    }, {});
    return { tianji: cfg.tianji, immuneHits: cfg.immuneHits, dispelCount: cfg.dispelCount };
  },

  'jin-round-start-shield': ({ unit, rule }) => {
    const cfg = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      grantShieldNamed(hookState?.events, owner, effectiveMaxHp(owner) * cfg.shieldRatio, { reason: 'jin-mastery-shield' });
      return null;
    }, {});
    return { shieldRatio: cfg.shieldRatio };
  },

  'jin-dragon-soul-core': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    unit.proprietary.retainDragonSoul = true;
    (unit.passiveModifiers ??= []).push({
      statType: STAT_TYPES.HIT_RATE, actionType: 'ultimate', magnitude: cfg.hitBonus, source: unit.id, sourceSkill,
    });
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate' || !payload?.extra) return false;
      const r = typeof hookState?.random === 'function' ? hookState.random() : 0.5;
      if (r >= cfg.followChance) return false;
      return { kind: 'extra-action', actorId: owner.id, action: 'ultimate', reason: 'jin-counter-followup' };
    }, { maxPerBattle: cfg.maxPerBattle });
    return { hitBonus: cfg.hitBonus, followChance: cfg.followChance, maxPerBattle: cfg.maxPerBattle };
  },

  'jin-round-start-heal': ({ unit, rule }) => {
    const cfg = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      healNamedUnit(hookState?.events, owner, effectiveMaxHp(owner) * cfg.healRatio, owner.id, 0);
      return null;
    }, {});
    return { healRatio: cfg.healRatio };
  },

  'jin-dragon-soul-transcend': ({ unit, rule }) => {
    const cfg = rule.config;
    unit.proprietary.dragonSoulPersist = true;
    unit.proprietary.ultimateIgnoresShield = true;
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const target = payload?.target;
      if (!target?.alive || target.team === owner.team) return false;
      if (target.hp >= effectiveMaxHp(target) * cfg.executeHpRatio) return false;
      dealTrueDamage(hookState, owner, target, target.hp, { actionId: payload.actionId ?? 0, reason: 'jin-execute-25', ignoreShield: true });
      return null;
    }, {});
    return { executeHpRatio: cfg.executeHpRatio, ultimateIgnoresShield: true };
  },

  'nanako-pour-and-didi-heal': ({ unit, state }) => {
    const prop = proprietaryOf(unit);
    prop.onMeteorRain = (owner, enemies) => {
      for (const enemy of enemies) {
        const stiff = layerValue(enemy, '僵直');
        if (stiff > 0) {
          consumeLayers(enemy, '僵直', stiff);
          addLayer(enemy, '倾泻', stiff);
        }
      }
    };
    const attachLeaveHeal = () => {
      const policy = unit.proprietary.summonPolicy;
      if (policy) {
        (policy.onLeaveHooks ??= []).push(owner => {
          if (!owner?.alive) return;
          const missing = Math.max(0, effectiveMaxHp(owner) - owner.hp);
          if (missing > 0) healNamedUnit(state?.events, owner, missing, owner.id, state?.currentActionId ?? 0, { ignoreHealDebuff: true });
        });
      }
    };
    attachLeaveHeal();
    return { convertStiffToPour: true, didiLeaveFullHeal: true };
  },

  'nanako-counter-def-shred': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    const stacksByEnemy = new Map();

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      stacksByEnemy.clear();
      for (const enemy of (hookState?.allUnits ?? []).filter(u => u.team !== owner.team)) {
        if (enemy.debuffs) {
          enemy.debuffs = enemy.debuffs.filter(d => d.sourceSkill !== `${sourceSkill}:counter-def`);
        }
      }
      return false;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || !payload?.extra) return false;
      const target = payload?.target;
      if (!target?.alive || target.team === owner.team) return false;
      const next = Math.min(cfg.maxStacks, (stacksByEnemy.get(target.id) || 0) + 1);
      stacksByEnemy.set(target.id, next);
      target.debuffs = target.debuffs ?? [];
      const existing = target.debuffs.find(d => d.sourceSkill === `${sourceSkill}:counter-def`);
      if (existing) existing.stacks = next;
      else {
        target.debuffs.push({
          statType: STAT_TYPES.DEFENSE_PERCENT, magnitude: -cfg.defStep, stacks: next, maxStacks: cfg.maxStacks,
          stacksAdditive: true, source: owner.id, sourceSkill: `${sourceSkill}:counter-def`,
          durationType: 'timed', duration: 1, remainingRounds: 1,
        });
      }
      return null;
    }, {});
    return { defStep: cfg.defStep, maxStacks: cfg.maxStacks };
  },

  'dream-michelle-frost-stealth': ({ unit, rule }) => {
    const cfg = rule.config;
    addLayer(unit, cfg.layer, 1, { max: 1 });
    return { layer: cfg.layer };
  },

  'dream-michelle-control-resist-50': ({ unit, rule }) => {
    const prop = proprietaryOf(unit);
    prop.controlImmuneChance = Math.max(Number(prop.controlImmuneChance) || 0, rule.config.chance);
    return { chance: rule.config.chance };
  },

  'dream-michelle-stealth-steal': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    for (const enemy of livingEnemiesOf(unit, state)) {
      applyPermanentDebuff(enemy, {
        statType: STAT_TYPES.SPEED_PERCENT, magnitude: cfg.prioritySpeedPenalty,
        source: unit.id, sourceSkill: `${sourceSkill}:prio-open`,
      });
    }
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      if (!(layerValue(owner, '极寒幽隐') > 0)) return false;
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        applyPermanentDebuff(enemy, {
          statType: STAT_TYPES.ATTACK_PERCENT, magnitude: -cfg.stealStep,
          source: owner.id, sourceSkill: `${sourceSkill}:steal-atk`, maxStacks: cfg.maxStacks,
        });
      }
      applyPermanentStat(owner, {
        statType: STAT_TYPES.ATTACK_PERCENT, magnitude: cfg.stealStep,
        sourceSkill: `${sourceSkill}:steal-atk`, maxStacks: cfg.maxStacks,
      });
      return null;
    }, {});
    return { stealStep: cfg.stealStep, maxStacks: cfg.maxStacks };
  },

  'dream-michelle-round1-control-immune': ({ unit }) => {
    proprietaryOf(unit).controlImmuneRound1 = true;
    return { round1ControlImmune: true };
  },

  'dream-michelle-transcend': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let wasInStealth = layerValue(unit, '极寒幽隐') > 0;
    let firstExitChecked = false;

    const checkReenter = (owner, hookState) => {
      const nowIn = layerValue(owner, '极寒幽隐') > 0;
      if (wasInStealth && !nowIn && !firstExitChecked) {
        firstExitChecked = true;
        const r = typeof hookState?.random === 'function' ? hookState.random() : 0.5;
        if (r < cfg.reenterChance) {
          addLayer(owner, '极寒幽隐', 1, { max: 1 });
          wasInStealth = true;
          return true;
        }
      }
      wasInStealth = nowIn;
      return false;
    };

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      checkReenter(owner, hookState);
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        applyPermanentDebuff(enemy, {
          statType: STAT_TYPES.SPEED_PERCENT, magnitude: cfg.prioritySpeedPenalty,
          source: owner.id, sourceSkill: `${sourceSkill}:prio-ult`, maxStacks: 99,
        });
      }
      return null;
    }, { oncePerRound: true });

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      if (payload?.target?.id === owner.id) checkReenter(owner, hookState);
      return false;
    }, {});
    return { prioritySpeedPenalty: cfg.prioritySpeedPenalty, reenterChance: cfg.reenterChance };
  },
});
