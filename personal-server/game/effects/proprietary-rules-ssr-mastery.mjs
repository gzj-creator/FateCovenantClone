/**
 * Batch D: 1:1 proprietary rules for SSR/SR/R Hero Masteries (40 skills).
 * Merged into PROPRIETARY_SKILL_RULES and HANDLERS by proprietary-rules.mjs.
 */

import {
  PROPRIETARY_EVENT_KINDS,
  PROPRIETARY_HOOKS,
  addLayer,
  consumeLayers,
  layerValue,
  registerHook,
} from './proprietary-state.mjs';
import { effectiveAttack, effectiveMaxHp } from './effect-executor.mjs';
import {
  STAT_TYPES,
  STATUS_TYPES,
  adjustEnergyNamed,
  applyNamedStatus,
  applyPermanentDebuff,
  applyTimedDebuff,
  applyTimedStat,
  emitProprietary,
  healNamedUnit,
  livingAlliesOf,
  livingEnemiesOf,
} from './proprietary-helpers.mjs';

export const BATCH_D_RULES = [
  // D5, D6, D17, D37: 盘石之固 / 涅槃流转 - single-hit -15% next incoming damage
  ...['312050174', '313010174', '332010174', '343060174'].map(skillId => ({
    skillId, kind: 'next-hit-dr-15',
    requires: ['普攻/绝招后，自身下一次受到伤害降低15%'],
    evidence: '普攻/绝招后，自身下一次受到伤害降低15%（单次受击消耗）',
    reportedEffectTypes: ['stat-modifier'],
    config: { dr: 0.15, replaceTriggers: true },
  })),

  // D8: 313060174 梦魅 (如梦初醒) - next ultimate +15% damage
  {
    skillId: '313060174', kind: 'next-ult-dmg-15',
    requires: ['普攻/绝招后，自身下一次终结技伤害提升15%'],
    evidence: '普攻/绝招后，自身下一次终结技伤害提升15%（单次终结技消耗）',
    reportedEffectTypes: ['stat-modifier'],
    config: { dmg: 0.15, replaceTriggers: true },
  },

  // D9: 322030175 极地投手 (高光时刻) - 30% chance on ultimate to gain 1 【狂野】
  {
    skillId: '322030175', kind: 'polar-wild-layer',
    requires: ['释放终结技时，30%概率额外获得1层【狂野】，持续到战斗结束'],
    evidence: '释放终结技时30%概率获得1层【狂野】持续至战斗结束',
    reportedEffectTypes: ['stat-modifier'],
    config: { chance: 0.30, layer: '狂野', replaceTriggers: true },
  },

  // D10: 322040175 哞哞号手 (无处遁形) - 【焦热】额外降低10%最终闪避
  {
    skillId: '322040175', kind: 'scorch-evasion-debuff',
    requires: ['【焦热】在原加成之上额外降低10%最终闪避'],
    evidence: '持有【焦热】或燃烧减益的敌方额外降低10%最终闪避',
    reportedEffectTypes: ['stat-modifier'],
    config: { evasionPenalty: -0.10, replaceTriggers: true },
  },

  // D11: 322050174 炎拳 (无间囚笼) - 普攻/绝招后30%概率附加1层【锁链】2回合
  {
    skillId: '322050174', kind: 'flamefist-chain-apply',
    requires: ['普攻/绝招后，30%概率给目标附加1层【锁链】，持续2回合'],
    evidence: '普攻/绝招后30%概率给目标附加1层【锁链】持续2回合',
    reportedEffectTypes: ['status'],
    config: { chance: 0.30, rounds: 2, layer: '锁链', replaceTriggers: true },
  },

  // D12: 322050175 炎拳 (锢魂之咒) - 【锁链】额外降低5%暴击、5%闪避
  {
    skillId: '322050175', kind: 'flamefist-chain-enhance',
    requires: ['【锁链】在原加成之上额外降低5%暴击、5%闪避'],
    evidence: '拥有【锁链】的敌方额外降低5%暴击率与5%闪避',
    reportedEffectTypes: ['stat-modifier'],
    config: { layer: '锁链', critPenalty: -0.05, evasionPenalty: -0.05, replaceTriggers: true },
  },

  // D14: 323020175 龙之澜 (滔天巨浪) - 终结技使目标受伤害+5%持续2回合
  {
    skillId: '323020175', kind: 'longzhilan-ult-vuln',
    requires: ['释放终结技时，额外使目标受到伤害增加5%，持续2回合'],
    evidence: '释放终结技时额外使目标受到伤害增加5%(-5%减伤)，持续2回合',
    reportedEffectTypes: ['stat-modifier'],
    config: { drPenalty: -0.05, rounds: 2, replaceTriggers: true },
  },

  // D15: 323030175 剑心琉璃 (无极之道) - 【式神】额外+5%无视防御、+10%暴击
  {
    skillId: '323030175', kind: 'liuli-shikigami-enhance',
    requires: ['【式神】在原加成之上额外提升自己5%无视防御、10%暴击'],
    evidence: '【式神】额外提升自身5%无视防御与10%暴击率',
    reportedEffectTypes: ['stat-modifier'],
    config: { ignoreDef: 0.05, crit: 0.10, replaceTriggers: true },
  },

  // D16: 323050174 魅影莱娅 (加速节奏) - 普攻/绝招时30%概率自身获得1层【追杀】2回合
  {
    skillId: '323050174', kind: 'leia-pursuit-apply',
    requires: ['普攻/绝招时，30%概率为自身施加1层【追杀】，持续2回合'],
    evidence: '普攻/绝招时30%概率为自身施加1层【追杀】持续2回合',
    reportedEffectTypes: ['stat-modifier'],
    config: { chance: 0.30, rounds: 2, layer: '追杀', replaceTriggers: true },
  },

  // D19: 333030174 厉火之咒 (炽星魔焰) - 普攻/绝招后30%概率附加1层【燃烧】2回合
  {
    skillId: '333030174', kind: 'hellfire-burn-30',
    requires: ['普攻/绝招后，30%概率给目标额外附加1层【燃烧】，持续2回合'],
    evidence: '普攻/绝招后30%概率给目标附加1层【燃烧】持续2回合',
    reportedEffectTypes: ['status'],
    config: { chance: 0.30, rounds: 2, replaceTriggers: true },
  },

  // D20: 333050175 蜜雪儿 (嘎嘣脆) - 【冰冻】状态的敌人受到暴击伤害提升20%
  {
    skillId: '333050175', kind: 'michelle-frozen-cdmg',
    requires: ['【冰冻】状态的敌人受到暴击伤害提升20%'],
    evidence: '处于【冰冻】状态的敌方受到暴击伤害提升20%（暴伤减免-20%）',
    reportedEffectTypes: ['stat-modifier'],
    config: { cdmgVuln: -0.20, replaceTriggers: true },
  },

  // D21: 341030175 咩咩医生 (向阳而生) - 终结技额外恢复我方攻击最高单位5%最大生命
  {
    skillId: '341030175', kind: 'sheep-ult-heal-top-atk',
    requires: ['释放终结技时，额外恢复我方攻击最高单位5%最大生命'],
    evidence: '释放终结技时额外恢复我方攻击最高存活单位5%最大生命',
    reportedEffectTypes: ['heal'],
    config: { healRatio: 0.05, replaceTriggers: true },
  },

  // D22: 342010175 辉光神女 (引光同行) - 首回合结束我方全体回复100点能量
  {
    skillId: '342010175', kind: 'radiance-round1-energy',
    requires: ['首回合结束，我方全体回复100点能量'],
    evidence: '第1回合结束时我方全体回复100点能量',
    reportedEffectTypes: ['energy'],
    config: { energy: 100, round: 1, replaceTriggers: true },
  },

  // D23: 342040175 铁拳莫林 (荡破千军) - 进战斗降低敌方5%异常状态抗性与5%减能抗性
  {
    skillId: '342040175', kind: 'molin-open-resist-shred',
    requires: ['进入战斗时，降低敌方异常状态抗性和减能抗性系数提升5%'],
    evidence: '进入战斗时降低敌方全体5%异常状态抗性与5%能量降低抗性',
    reportedEffectTypes: ['stat-modifier'],
    config: { penalty: -0.05, replaceTriggers: true },
  },

  // D24, D27, D31, D35, D38: 健壮 (+5% MAX_HP_PERCENT)
  ...['343010172', '343020172', '343040172', '343060172', '343080172'].map(skillId => ({
    skillId, kind: 'passive-max-hp-5',
    requires: ['进入战斗后，最大生命值增幅提升5%'],
    evidence: '进入战斗后，最大生命值增幅提升5%',
    reportedEffectTypes: ['stat-modifier'],
    config: { maxHpBonus: 0.05, replaceTriggers: true },
  })),

  // D25, D28, D32, D36, D39: 超群技艺 / 闪光翼击 (+10% STATUS_HIT & +10% STATUS_RESIST)
  ...['343010173', '343020173', '343040173', '343060173', '343080173'].map(skillId => ({
    skillId, kind: 'passive-status-10',
    requires: ['进入战斗后，异常状态命中和异常状态抗性提升10%'],
    evidence: '进入战斗后，异常状态命中与异常状态抗性各提升10%',
    reportedEffectTypes: ['stat-modifier'],
    config: { bonus: 0.10, replaceTriggers: true },
  })),

  // D29: 343020175 赫拉 (灼目圣光) - 终结技降低目标5%能量回复速度2回合
  {
    skillId: '343020175', kind: 'hera-ult-energy-slow',
    requires: ['释放终结技时，额外降低目标5%的能量回复速度，持续2回合'],
    evidence: '释放终结技时降低命中目标5%能量回复加成，持续2回合',
    reportedEffectTypes: ['stat-modifier'],
    config: { energyPenalty: -0.05, rounds: 2, replaceTriggers: true },
  },

  // D30: 343030175 天启之子 (永世罪罚) - 【圣裁】额外降低8%最终减伤
  {
    skillId: '343030175', kind: 'apocalypse-sanction-dr',
    requires: ['【圣裁】在原加成之上额外降低8%最终减伤'],
    evidence: '拥有【圣裁】或天启之子减益的敌方额外降低8%最终伤害减免',
    reportedEffectTypes: ['stat-modifier'],
    config: { drPenalty: -0.08, replaceTriggers: true },
  },

  // D33: 343040175 圣棺裁决 (虔心受洗) - 【赎罪之棺】目标额外增加被暴击概率20%
  {
    skillId: '343040175', kind: 'coffin-crit-vuln-20',
    requires: ['【赎罪之棺】额外增加被暴击概率20%'],
    evidence: '处于【赎罪之棺】状态的敌方单位抗暴率额外降低20%（被暴击率+20%）',
    reportedEffectTypes: ['stat-modifier'],
    config: { critResistPenalty: -0.20, replaceTriggers: true },
  },

  // D34: 343050174 武神蕾娜 (惩奸除恶) - 普攻/绝招后自身普攻/绝招伤害+2%持续1回合上限5层
  {
    skillId: '343050174', kind: 'leina-action-stack-dmg',
    requires: ['普攻/绝招后，使自身普攻/绝招伤害提升2%，持续1回合，最多可叠加5层'],
    evidence: '普攻/绝招后自身普攻/绝招伤害+2%，持续1回合，最多叠加5层',
    reportedEffectTypes: ['stat-modifier'],
    config: { step: 0.02, rounds: 1, maxStacks: 5, replaceTriggers: true },
  },

  // D40: 343080175 薇尔 (勇气礼赞) - 释放终结技时额外恢复目标5%最大生命
  {
    skillId: '343080175', kind: 'weier-ult-heal-targets',
    requires: ['释放终结技时，额外恢复目标5%最大生命'],
    evidence: '释放终结技时额外恢复终结技目标友方5%最大生命',
    reportedEffectTypes: ['heal'],
    config: { healRatio: 0.05, replaceTriggers: true },
  },
];

export const BATCH_D_HANDLERS = Object.freeze({
  'next-hit-dr-15': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      (owner.buffs ??= []).push({
        statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: cfg.dr, stacks: 1, stacksAdditive: true,
        source: owner.id, sourceSkill, durationType: 'trigger-count', trigger: 'damage-taken', remainingTriggers: 1,
      });
      return null;
    }, {});
    return { dr: cfg.dr };
  },

  'next-ult-dmg-15': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      (owner.buffs ??= []).push({
        statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'ultimate', magnitude: cfg.dmg, stacks: 1, stacksAdditive: true,
        source: owner.id, sourceSkill, durationType: 'trigger-count', trigger: 'ultimate', remainingTriggers: 1,
      });
      return null;
    }, {});
    return { dmg: cfg.dmg };
  },

  'polar-wild-layer': ({ unit, rule }) => {
    const cfg = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const r = typeof hookState?.random === 'function' ? hookState.random() : 0.5;
      if (r >= cfg.chance) return false;
      const after = addLayer(owner, cfg.layer, 1);
      emitProprietary(hookState?.events, {
        kind: PROPRIETARY_EVENT_KINDS.LAYER, aimId: owner.id, name: cfg.layer, value: after, delta: 1, reason: 'polar-wild',
      });
      return null;
    }, {});
    return { chance: cfg.chance, layer: cfg.layer };
  },

  'scorch-evasion-debuff': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    for (const enemy of (state?.allUnits ?? []).filter(u => u.team !== unit.team)) {
      (enemy.passiveModifiers ??= []).push({
        statType: STAT_TYPES.EVASION, magnitude: cfg.evasionPenalty, source: unit.id, sourceSkill,
        statCondition: () => (layerValue(enemy, '焦热') > 0 || (enemy.debuffs ?? []).some(d => d.type === STATUS_TYPES.BURN) ? 1 : 0),
      });
    }
    return { evasionPenalty: cfg.evasionPenalty };
  },

  'flamefist-chain-apply': ({ unit, rule }) => {
    const cfg = rule.config;
    const expiry = new Map();
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      const round = Number(hookState?.round) || 1;
      for (const [id, exp] of expiry) {
        if (exp <= round) {
          const t = (hookState?.allUnits ?? []).find(u => u.id === id);
          if (t) consumeLayers(t, cfg.layer, layerValue(t, cfg.layer));
          expiry.delete(id);
        }
      }
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      const target = payload?.target;
      if (!target?.alive || target.team === owner.team) return false;
      const r = typeof hookState?.random === 'function' ? hookState.random() : 0.5;
      if (r >= cfg.chance) return false;
      addLayer(target, cfg.layer, 1);
      expiry.set(target.id, (Number(hookState?.round) || 1) + cfg.rounds);
      return null;
    }, {});
    return { chance: cfg.chance, layer: cfg.layer };
  },

  'flamefist-chain-enhance': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    for (const enemy of (state?.allUnits ?? []).filter(u => u.team !== unit.team)) {
      const hasChain = () => (layerValue(enemy, cfg.layer) > 0 ? 1 : 0);
      (enemy.passiveModifiers ??= []).push(
        { statType: STAT_TYPES.CRIT_RATE, magnitude: cfg.critPenalty, source: unit.id, sourceSkill: `${sourceSkill}:crit`, statCondition: hasChain },
        { statType: STAT_TYPES.EVASION, magnitude: cfg.evasionPenalty, source: unit.id, sourceSkill: `${sourceSkill}:eva`, statCondition: hasChain },
      );
    }
    return { critPenalty: cfg.critPenalty, evasionPenalty: cfg.evasionPenalty };
  },

  'longzhilan-ult-vuln': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const target = payload?.target;
      if (!target?.alive || target.team === owner.team) return false;
      applyTimedDebuff(target, {
        statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: cfg.drPenalty, rounds: cfg.rounds,
        source: owner.id, sourceSkill, state: hookState,
      });
      return null;
    }, {});
    return { drPenalty: cfg.drPenalty, rounds: cfg.rounds };
  },

  'liuli-shikigami-enhance': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.IGNORE_DEFENSE, magnitude: cfg.ignoreDef, source: unit.id, sourceSkill },
      { statType: STAT_TYPES.CRIT_RATE, magnitude: cfg.crit, source: unit.id, sourceSkill },
    );
    return { ignoreDef: cfg.ignoreDef, crit: cfg.crit };
  },

  'leia-pursuit-apply': ({ unit, rule }) => {
    const cfg = rule.config;
    let expiresRound = 0;
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      if (expiresRound > 0 && (Number(hookState?.round) || 1) >= expiresRound) {
        consumeLayers(owner, cfg.layer, layerValue(owner, cfg.layer));
        expiresRound = 0;
      }
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      const r = typeof hookState?.random === 'function' ? hookState.random() : 0.5;
      if (r >= cfg.chance) return false;
      const after = addLayer(owner, cfg.layer, 1);
      expiresRound = (Number(hookState?.round) || 1) + cfg.rounds;
      emitProprietary(hookState?.events, {
        kind: PROPRIETARY_EVENT_KINDS.LAYER, aimId: owner.id, name: cfg.layer, value: after, delta: 1, reason: 'leia-pursuit',
      });
      return null;
    }, {});
    return { chance: cfg.chance, layer: cfg.layer };
  },

  'hellfire-burn-30': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      const target = payload?.target;
      if (!target?.alive || target.team === owner.team) return false;
      const r = typeof hookState?.random === 'function' ? hookState.random() : 0.5;
      if (r >= cfg.chance) return false;
      applyNamedStatus(hookState?.events, hookState, owner, target, {
        statusType: STATUS_TYPES.BURN, rounds: cfg.rounds, actionId: payload.actionId ?? 0, sourceSkill, reason: 'hellfire-burn-30',
      });
      return null;
    }, {});
    return { chance: cfg.chance, rounds: cfg.rounds };
  },

  'michelle-frozen-cdmg': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    for (const enemy of (state?.allUnits ?? []).filter(u => u.team !== unit.team)) {
      (enemy.passiveModifiers ??= []).push({
        statType: STAT_TYPES.CRIT_DAMAGE_REDUCTION, magnitude: cfg.cdmgVuln, source: unit.id, sourceSkill,
        statCondition: () => ((enemy.debuffs ?? []).some(d => d.type === STATUS_TYPES.FREEZE) ? 1 : 0),
      });
    }
    return { cdmgVuln: cfg.cdmgVuln };
  },

  'sheep-ult-heal-top-atk': ({ unit, rule }) => {
    const cfg = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const allies = livingAlliesOf(owner, hookState);
      if (!allies.length) return false;
      const top = allies.reduce((best, cur) => (effectiveAttack(cur) > effectiveAttack(best) ? cur : best), allies[0]);
      healNamedUnit(hookState?.events, top, effectiveMaxHp(top) * cfg.healRatio, owner.id, payload.actionId ?? 0);
      return null;
    }, {});
    return { healRatio: cfg.healRatio };
  },

  'radiance-round1-energy': ({ unit, rule }) => {
    const cfg = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      if (!owner.alive || Number(hookState?.round) !== cfg.round) return false;
      for (const ally of livingAlliesOf(owner, hookState)) {
        adjustEnergyNamed(hookState?.events, ally, {
          energyType: 'gain', magnitude: cfg.energy, sourceId: owner.id, actionId: 0, reason: 'radiance-round1-energy',
        });
      }
      return null;
    }, { oncePerBattle: true });
    return { energy: cfg.energy, round: cfg.round };
  },

  'molin-open-resist-shred': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    for (const enemy of livingEnemiesOf(unit, state)) {
      applyPermanentDebuff(enemy, { statType: STAT_TYPES.STATUS_RESIST, magnitude: cfg.penalty, source: unit.id, sourceSkill });
      applyPermanentDebuff(enemy, { statType: STAT_TYPES.ENERGY_LOSS_RESIST, magnitude: cfg.penalty, source: unit.id, sourceSkill });
    }
    return { penalty: cfg.penalty };
  },

  'passive-max-hp-5': ({ unit, skill, rule }) => {
    (unit.passiveModifiers ??= []).push({
      statType: STAT_TYPES.MAX_HP_PERCENT, magnitude: rule.config.maxHpBonus, source: unit.id, sourceSkill: String(skill.id),
    });
    return { maxHpBonus: rule.config.maxHpBonus };
  },

  'passive-status-10': ({ unit, skill, rule }) => {
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.STATUS_HIT, magnitude: rule.config.bonus, source: unit.id, sourceSkill },
      { statType: STAT_TYPES.STATUS_RESIST, magnitude: rule.config.bonus, source: unit.id, sourceSkill },
    );
    return { bonus: rule.config.bonus };
  },

  'hera-ult-energy-slow': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const target = payload?.target;
      if (!target?.alive || target.team === owner.team) return false;
      applyTimedDebuff(target, {
        statType: STAT_TYPES.ENERGY_BONUS, magnitude: cfg.energyPenalty, rounds: cfg.rounds,
        source: owner.id, sourceSkill, state: hookState,
      });
      return null;
    }, {});
    return { energyPenalty: cfg.energyPenalty, rounds: cfg.rounds };
  },

  'apocalypse-sanction-dr': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    for (const enemy of (state?.allUnits ?? []).filter(u => u.team !== unit.team)) {
      (enemy.passiveModifiers ??= []).push({
        statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: cfg.drPenalty, source: unit.id, sourceSkill,
        statCondition: () => (layerValue(enemy, '圣裁') > 0 || (enemy.debuffs ?? []).some(d => d.source === unit.id) ? 1 : 0),
      });
    }
    return { drPenalty: cfg.drPenalty };
  },

  'coffin-crit-vuln-20': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    for (const enemy of (state?.allUnits ?? []).filter(u => u.team !== unit.team)) {
      (enemy.passiveModifiers ??= []).push({
        statType: STAT_TYPES.CRIT_RESIST, magnitude: cfg.critResistPenalty, source: unit.id, sourceSkill,
        statCondition: () => ((enemy.debuffs ?? []).some(d => d.type === STATUS_TYPES.ATONEMENT_COFFIN) ? 1 : 0),
      });
    }
    return { critResistPenalty: cfg.critResistPenalty };
  },

  'leina-action-stack-dmg': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      applyTimedStat(owner, {
        statType: STAT_TYPES.DAMAGE_BONUS, magnitude: cfg.step, rounds: cfg.rounds,
        sourceSkill: `${sourceSkill}:atk`, state: hookState, actionType: 'attack', maxStacks: cfg.maxStacks,
      });
      applyTimedStat(owner, {
        statType: STAT_TYPES.DAMAGE_BONUS, magnitude: cfg.step, rounds: cfg.rounds,
        sourceSkill: `${sourceSkill}:ult`, state: hookState, actionType: 'ultimate', maxStacks: cfg.maxStacks,
      });
      return null;
    }, {});
    return { step: cfg.step, maxStacks: cfg.maxStacks };
  },

  'weier-ult-heal-targets': ({ unit, rule }) => {
    const cfg = rule.config;
    let capturedAllies = [];
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const targets = typeof payload.resolveTargets === 'function' ? payload.resolveTargets() : [];
      capturedAllies = targets.filter(t => t?.alive && t.team === owner.team);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const targets = capturedAllies.length ? capturedAllies.filter(t => t.alive) : livingAlliesOf(owner, hookState);
      capturedAllies = [];
      for (const ally of targets) {
        healNamedUnit(hookState?.events, ally, effectiveMaxHp(ally) * cfg.healRatio, owner.id, payload.actionId ?? 0);
      }
      return null;
    }, {});
    return { healRatio: cfg.healRatio };
  },
});
