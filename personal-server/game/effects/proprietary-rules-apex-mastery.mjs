/**
 * Batch C: 1:1 proprietary rules for Heavenly-Apex UR Masteries (1040101–4040301, 45 skills).
 * Merged into PROPRIETARY_SKILL_RULES and HANDLERS by proprietary-rules.mjs.
 */

import {
  PROPRIETARY_EVENT_KINDS,
  PROPRIETARY_HOOKS,
  addLayer,
  destroyShield,
  gainTianji,
  layerValue,
  proprietaryOf,
  registerHook,
} from './proprietary-state.mjs';
import {
  effectiveAttack,
  effectiveDefense,
  effectiveMaxHp,
  statTotal,
} from './effect-executor.mjs';
import {
  STAT_TYPES,
  STATUS_TYPES,
  adjustEnergyNamed,
  applyNamedStatus,
  applyPermanentDebuff,
  applyPermanentStat,
  applyTimedDebuff,
  dealScaledMagicDamage,
  dealTrueDamage,
  emitProprietary,
  grantShieldNamed,
  healNamedUnit,
  isFrontRow,
  livingAlliesOf,
  livingEnemiesOf,
} from './proprietary-helpers.mjs';

function grantNextHitDr(unit, magnitude, sourceSkill) {
  (unit.buffs ??= []).push({
    statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude, stacks: 1, stacksAdditive: true,
    source: unit.id, sourceSkill, durationType: 'trigger-count', trigger: 'damage-taken', remainingTriggers: 1,
  });
}

function grantNextUltDmg(unit, magnitude, sourceSkill) {
  (unit.buffs ??= []).push({
    statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'ultimate', magnitude, stacks: 1, stacksAdditive: true,
    source: unit.id, sourceSkill, durationType: 'trigger-count', trigger: 'ultimate', remainingTriggers: 1,
  });
}

export const BATCH_C_RULES = [
  // === 1040101 弥撒 (C1–C5) ===
  {
    skillId: '314010171', kind: 'misa-magic-energy-core',
    requires: ['每回合开始时，使我方全体获得2层{0}', '无视防御提高20%', '最终伤害减免提升5%'],
    evidence: '每回合开始全队+2层魔能，拥有魔能无视防御+20%，进战斗自身最终减伤+5%',
    reportedEffectTypes: ['stat-modifier'],
    config: { roundLayers: 2, ignoreDef: 0.20, selfDr: 0.05, replaceTriggers: true },
  },
  {
    skillId: '314010172', kind: 'misa-magic-energy-hit',
    requires: ['我方任意冒险者受到普攻后，获得1层{0}，每人每回合最多触发3次', '最大生命值增幅提升5%'],
    evidence: '友方受普攻+1层魔能(每人3次/回合)；进战斗自身最大生命+5%',
    reportedEffectTypes: ['stat-modifier'],
    config: { maxPerAllyRound: 3, maxHpBonus: 0.05, replaceTriggers: true },
  },
  {
    skillId: '314010173', kind: 'misa-tianji-front-true',
    requires: ['我方所有冒险者天极技额外对敌方前排造成2%自身生命上限*{0}层数的真实伤害，最多16%', '我方全体造成的所有真实伤提升至原伤害的115%', '异常状态命中和异常状态抗性提升10%'],
    evidence: '全队天极技对敌前排附加2%*魔能层数自身最大生命真伤(上限16%)；全队真伤提升至115%；自身异常命中与抗性+10%',
    reportedEffectTypes: ['damage', 'stat-modifier'],
    config: { perLayerRatio: 0.02, maxRatio: 0.16, trueDmgMult: 1.15, statusBonus: 0.10, replaceTriggers: true },
  },
  {
    skillId: '314010174', kind: 'misa-hit-shield-and-gift',
    requires: ['我方任意冒险者受到普攻后，获得5%自身生命上限的护盾，每人每回合最多触发5次', '普攻/绝招后，给攻击最高的友方额外附加1层{0}'],
    evidence: '友方受普攻获5%自身最大生命护盾(每人5次/回合)；自身普攻/绝招后给最高攻友方+1层魔能',
    reportedEffectTypes: ['shield'],
    config: { shieldRatio: 0.05, maxPerAllyRound: 5, replaceTriggers: true },
  },
  {
    skillId: '314010175', kind: 'misa-magic-revive-heal',
    requires: ['一场战斗最多触发4次', '可以恢复友方100%最大生命值和1000能量', '释放终结技时，额外恢复我方全体3%最大生命'],
    evidence: '魔能阈值/危机回复友方100%最大生命与1000能量(限4次/场)；释放终结技全队回3%最大生命',
    reportedEffectTypes: ['heal', 'energy'],
    limitations: ['exact {0} threshold condition is unresolved; triggers when an ally has 魔能 and drops below 35% HP or reaches 8 layers'],
    config: { maxPerBattle: 4, energy: 1000, ultHealRatio: 0.03, replaceTriggers: true },
  },

  // === 1040201 爱蜜莉 (C6–C9; C10 314020175 already backed + S12j protected) ===
  {
    skillId: '314020171', kind: 'emily-pink-rose',
    requires: ['为敌方全体施加{0}和【粉·余香】', '所有敌人最终伤害加成和最终伤害减免降低20%', '最终伤害减免提升5%'],
    evidence: '进战斗及每次行动对敌全体加粉玫瑰与【粉·余香】；敌全体增减伤-20%；自身减伤+5%',
    reportedEffectTypes: ['stat-modifier'],
    config: { enemyPenalty: -0.20, selfDr: 0.05, fragranceRounds: 2, replaceTriggers: true },
  },
  {
    skillId: '314020172', kind: 'emily-hit-anti-heal',
    requires: ['爱蜜莉每次受到普攻攻击后，降低敌方全体2%治疗加成和护盾加成，最多触发10次', '最大生命值增幅提升5%'],
    evidence: '受普攻降低敌方全体2%治疗与护盾加成(上限10次)；进战斗最大生命+5%',
    reportedEffectTypes: ['stat-modifier'],
    config: { penaltyStep: -0.02, maxStacks: 10, maxHpBonus: 0.05, replaceTriggers: true },
  },
  {
    skillId: '314020173', kind: 'emily-white-rose-dispel',
    requires: ['为敌方全体施加{0}和【白·余香】', '所有敌人移除增益时额外受到爱蜜莉60%防御的真实伤害，每个敌人每回合限制5次', '抗暴率提升5%和暴击伤害减免提升10%'],
    evidence: '进战斗及每次行动对敌全体加白玫瑰与【白·余香】；敌方移除增益受60%爱蜜莉防御真伤(5次/敌/回合)；自身抗暴+5%暴伤减免+10%',
    reportedEffectTypes: ['damage', 'stat-modifier'],
    config: { defRatio: 0.60, maxPerEnemyRound: 5, critRes: 0.05, critDmgRed: 0.10, fragranceRounds: 2, replaceTriggers: true },
  },
  {
    skillId: '314020174', kind: 'emily-hit-team-shield',
    requires: ['爱蜜莉每次受到普攻攻击后，使我方全体获得6%爱蜜莉生命上限的护盾，每回合最多触发5次', '普攻/绝招后，自身下一次受到伤害降低15%'],
    evidence: '受普攻全队获6%爱蜜莉最大生命护盾(5次/回合)；普攻/绝招后下次受击减伤15%',
    reportedEffectTypes: ['shield', 'stat-modifier'],
    config: { shieldRatio: 0.06, maxPerRound: 5, nextHitDr: 0.15, replaceTriggers: true },
  },

  // === 1040301 伊丽丝 (C12–C15; C11 314030171 already backed by layer) ===
  {
    skillId: '314030172', kind: 'iris-ult-shield-bonus',
    requires: ['自身释放终结技后，提高我方全体5%的护盾加成，最大可叠加5层，回合结束时移除'],
    evidence: '释放终结技后全队+5%护盾加成(上限5层)，回合结束移除',
    reportedEffectTypes: ['stat-modifier'],
    config: { step: 0.05, maxStacks: 5, replaceTriggers: true },
  },
  {
    skillId: '314030173', kind: 'iris-soul-death-ally-shield',
    requires: ['通过敌我双方角色死亡途径获取【魂】时（魂溢出时也可触发），我方其他角色获得10%最大生命值的护盾', '累计获取2层【魂】时'],
    evidence: '角色死亡获【魂】(含溢出)时其余队友获10%最大生命护盾；每2层死亡获魂+1层引魂',
    reportedEffectTypes: ['shield'],
    limitations: ['the unresolved {0} every-2-souls buff tid is tracked as internal layer 引魂'],
    config: { shieldRatio: 0.10, replaceTriggers: true },
  },
  {
    skillId: '314030174', kind: 'iris-team-dr-ult',
    requires: ['我方全体受到的普攻/绝招/天极技/终结技伤害降低20%，造成的终结技伤害提高20%'],
    evidence: '我方全体受到普攻/绝招/天极技/终结技伤害降低20%，造成终结技伤害提高20%',
    reportedEffectTypes: ['stat-modifier'],
    config: { dr: 0.20, ultDmg: 0.20, replaceTriggers: true },
  },
  {
    skillId: '314030175', kind: 'iris-soul-8-eternal-sleep',
    requires: ['当自身【魂】达到8层时，终结技将增强为【永眠终曲】：额外有30%概率让目标陷入{0}，每个单位每回合最多可被添加2次'],
    evidence: '【魂】达8层时终结技30%概率使目标陷入控制状态(每单位2次/回合)',
    reportedEffectTypes: ['status'],
    limitations: ['the unresolved {0} control status is approximated as 1-round stun'],
    config: { soulThreshold: 8, chance: 0.30, maxPerTargetRound: 2, replaceTriggers: true },
  },

  // === 2040101 赤霄 (C16–C20) ===
  {
    skillId: '324010171', kind: 'chixiao-first-two-ults',
    requires: ['赤霄每回合前两次终结技造成的伤害必定暴击，且最终伤害提高60%', '最终伤害加成提升5%'],
    evidence: '每回合前2次终结技必暴且最终伤害+60%；进战斗最终增伤+5%',
    reportedEffectTypes: ['stat-modifier'],
    config: { maxPerRound: 2, dmgBonus: 0.60, selfDmg: 0.05, replaceTriggers: true },
  },
  {
    skillId: '324010172', kind: 'chixiao-ult-devour-flame',
    requires: ['赤霄释放终结技后也可以为敌方全体施加1层{0}，{0}层数上限提升至20层', '攻击力增幅提升5%'],
    evidence: '释放终结技后对敌全体施加1层【噬炎】(上限20层)；进战斗攻击+5%',
    reportedEffectTypes: ['stat-modifier'],
    config: { layer: '噬炎', cap: 20, atkBonus: 0.05, replaceTriggers: true },
  },
  {
    skillId: '324010173', kind: 'chixiao-all-ults-crit',
    requires: ['赤霄释放的所有终结技和天极技必定暴击，且最终伤害提高60%，不再有次数限制', '暴击率提升5%和暴击伤害加成提升10%'],
    evidence: '所有终结技/天极技无次数限制必暴且最终伤害+60%；进战斗暴击+5%暴伤+10%',
    reportedEffectTypes: ['stat-modifier'],
    config: { dmgBonus: 0.60, crit: 0.05, critDmg: 0.10, replaceTriggers: true },
  },
  {
    skillId: '324010174', kind: 'chixiao-team-ult-40',
    requires: ['我方全体终结技伤害提高40%', '普攻/绝招后，自身下一次终结技伤害提升15%'],
    evidence: '我方全体终结技伤害+40%；普攻/绝招后自身下次终结技伤害+15%',
    reportedEffectTypes: ['stat-modifier'],
    config: { teamUltDmg: 0.40, nextUltDmg: 0.15, replaceTriggers: true },
  },
  {
    skillId: '324010175', kind: 'chixiao-crit-to-cdmg-ignore',
    requires: ['赤霄的每10%暴击率都会提高10%暴击伤害和3%无视防御，最高提高100%暴击伤害和30%无视防御', '释放终结技时，额外附加10%暴击率和15%暴击伤害'],
    evidence: '每10%暴击率提高10%暴伤(上限100%)与3%无视防御(上限30%)；终结技+10%暴击+15%暴伤',
    reportedEffectTypes: ['stat-modifier'],
    config: { maxSteps: 10, cdmgPerStep: 0.10, igPerStep: 0.03, ultCrit: 0.10, ultCdmg: 0.15, replaceTriggers: true },
  },

  // === 2040201 幽艳瑞贝卡 (C21–C25; C23 324020173 already backed by extra-action) ===
  {
    skillId: '324020171', kind: 'rebecca-candy-hp-and-energy',
    requires: ['释放天极技时，【给了糖也捣蛋】每颗额外造成目标4%最大生命值的法术伤害（不超过自身攻击力80%）', '自身行动回合的普攻后额外回复400点能量值'],
    evidence: '天极技每颗【给了糖也捣蛋】对敌附加4%目标最大生命法伤(上限80%攻击)；普攻后回复400能量',
    reportedEffectTypes: ['damage', 'energy'],
    config: { hpRatio: 0.04, atkCapRatio: 0.80, energy: 400, replaceTriggers: true },
  },
  {
    skillId: '324020172', kind: 'rebecca-ult-self-dmg',
    requires: ['自身释放终结技后，额外提升自身10%最终伤害加成，最高提升至30%，回合结束时移除'],
    evidence: '释放终结技后自身+10%最终伤害加成(上限30%)，回合结束移除',
    reportedEffectTypes: ['stat-modifier'],
    config: { step: 0.10, maxStacks: 3, replaceTriggers: true },
  },
  {
    skillId: '324020174', kind: 'rebecca-tianji-and-shred',
    requires: ['每回合普攻/绝招后额外获得1点天极值', '自身释放终结技后，额外降低目标15%最终伤害减免，最多降低60%，持续2回合'],
    evidence: '每回合普攻/绝招后+1天极值；终结技后降低目标15%最终减伤(上限60%，持续2回合)',
    reportedEffectTypes: ['stat-modifier'],
    config: { tianji: 1, drPenalty: -0.15, maxStacks: 4, rounds: 2, replaceTriggers: true },
  },
  {
    skillId: '324020175', kind: 'rebecca-first-ult-tianji-crit',
    requires: ['每回合首次终结技和首次天极技将额外附带60%最终暴击并无视目标60%防御'],
    evidence: '每回合首次终结技与首次天极技+60%最终暴击与60%无视防御',
    reportedEffectTypes: ['stat-modifier'],
    config: { crit: 0.60, ignoreDef: 0.60, replaceTriggers: true },
  },

  // === 3040101 伊娃 (C26–C30) ===
  {
    skillId: '334010171', kind: 'eva-origin-critdmg',
    requires: ['为我方全体施加{0}，{0}会额外使拥有者暴击伤害提高40%', '最终伤害加成提升5%'],
    evidence: '战斗开始全队获得灵犀协狩(+40%暴击伤害)；自身最终增伤+5%',
    reportedEffectTypes: ['stat-modifier'],
    config: { teamCritDmg: 0.40, selfDmg: 0.05, replaceTriggers: true },
  },
  {
    skillId: '334010172', kind: 'eva-shield-double',
    requires: ['护盾量提升100%', '攻击力增幅提升5%'],
    evidence: '护盾加成提升100%；进战斗攻击+5%',
    reportedEffectTypes: ['stat-modifier'],
    config: { shieldBonus: 1.0, atkBonus: 0.05, replaceTriggers: true },
  },
  {
    skillId: '334010173', kind: 'eva-lion-strike-roundend',
    requires: ['若本回合没有敌方冒险者阵亡，回合结束时，立刻释放一次不消耗层数的{0}的追击', '暴击率提升5%和暴击伤害加成提升10%'],
    evidence: '本回合无敌方阵亡则回合结束追击1次终结技；每3次追击获得1层【怒势】；进战斗暴击+5%暴伤+10%',
    reportedEffectTypes: ['stat-modifier'],
    config: { crit: 0.05, critDmg: 0.10 },
  },
  {
    skillId: '334010174', kind: 'eva-followup-shield-steal',
    requires: ['的追击造成伤害前摧毁敌方全体目标8%护盾并均摊给我方全体', '普攻/绝招后，自身下一次受到伤害降低15%'],
    evidence: '追击伤害前摧毁敌全体8%护盾并均摊给友方全体；普攻/绝招后下次受击减伤15%',
    reportedEffectTypes: ['shield', 'stat-modifier'],
    config: { destroyRatio: 0.08, nextHitDr: 0.15, replaceTriggers: true },
  },
  {
    skillId: '334010175', kind: 'eva-followup-enhance',
    requires: ['目标范围强化至敌方全体，附加40%最终伤害加成与40%最终暴击率', '前3回合，受到最终伤害降低8%，第3回合结束时回复自身5%的最大生命值'],
    evidence: '追击附加+40%最终增伤与+40%最终暴击；前3回合受最终伤害-8%，第3回合末回5%最大生命',
    reportedEffectTypes: ['heal', 'stat-modifier'],
    config: { followupDmg: 0.40, followupCrit: 0.40, openingDr: 0.08, openingRounds: 3, round3Heal: 0.05, replaceTriggers: true },
  },

  // === 3040201 阿涅斯 (C31–C35; C32 334020172 already backed by shield-destroy + tianji-drain) ===
  {
    skillId: '334020171', kind: 'agnes-preaction-soulburn',
    requires: ['阿涅斯每次释放普攻/绝招/终结技/天极技前，都会立刻为敌方全体添加1层不可驱散的{0}', '最终伤害加成提升5%'],
    evidence: '每次普攻/绝招/终结技/天极技前为敌全体添加1层不可驱散【焚魂】；进战斗最终增伤+5%',
    reportedEffectTypes: ['stat-modifier'],
    config: { layer: '焚魂', selfDmg: 0.05, replaceTriggers: true },
  },
  {
    skillId: '334020173', kind: 'agnes-dot-trigger',
    requires: ['阿涅斯造成的持续伤害提高40%，阿涅斯每次释放普攻/绝招/终结技/天极技后立刻使所有敌人拥有的{0}额外生效1次', '暴击率提升5%和暴击伤害加成提升10%'],
    evidence: '持续伤害提高40%，每次行动后立刻结算敌方【焚魂】1次；进战斗暴击+5%暴伤+10%',
    reportedEffectTypes: ['damage', 'stat-modifier'],
    config: { dotBonus: 0.40, crit: 0.05, critDmg: 0.10, replaceTriggers: true },
  },
  {
    skillId: '334020174', kind: 'agnes-true-dmg-resist',
    requires: ['我方全体受到的真实伤害降低40%', '普攻/绝招后，自身下一次终结技伤害提升15%'],
    evidence: '我方全体受到的真实伤害降低40%；普攻/绝招后自身下次终结技伤害+15%',
    reportedEffectTypes: ['stat-modifier'],
    config: { trueDmgRed: 0.40, nextUltDmg: 0.15, replaceTriggers: true },
  },
  {
    skillId: '334020175', kind: 'agnes-god-brand',
    requires: ['每次释放额外使自身无视防御永久提高20%，最高提高60%', '暴击伤害提高60%', '释放终结技时，额外附加10%暴击率和15%暴击伤害'],
    evidence: '每次终结技永久+20%无视防御(上限60%)；所有攻击暴伤+60%；终结技+10%暴击+15%暴伤',
    reportedEffectTypes: ['stat-modifier'],
    config: { igStep: 0.20, igMaxStacks: 3, allCdmg: 0.60, ultCrit: 0.10, ultCdmg: 0.15, replaceTriggers: true },
  },

  // === 4040201 命运三姝 (C36, C39; C37/C38/C40 already backed) ===
  {
    skillId: '344020171', kind: 'fate-sisters-always-true',
    requires: ['造成的所有伤害都变为真实伤害，无需叠加2层{0}', '命运三姝造成的所有真实伤害提升至原伤害的130%', '最终伤害加成提升5%'],
    evidence: '终结技全部转为真实伤害无需2层【真实命运】；所有真实伤害提升至130%；进战斗最终增伤+5%',
    reportedEffectTypes: ['stat-modifier'],
    config: { trueDmgMult: 1.30, selfDmg: 0.05, replaceTriggers: true },
  },
  {
    skillId: '344020174', kind: 'fate-sisters-layer-crit',
    requires: ['每层{0}额外提高命运三姝5%最终暴击率，最多50%', '普攻/绝招后，自身下一次终结技伤害提升15%'],
    evidence: '每层【真实命运】+5%最终暴击率(上限50%)；普攻/绝招后自身下次终结技伤害+15%',
    reportedEffectTypes: ['stat-modifier'],
    config: { layer: '真实命运', critPerLayer: 0.05, critCap: 0.50, nextUltDmg: 0.15, replaceTriggers: true },
  },

  // === 4040301 汐夜 (C41–C45) ===
  {
    skillId: '344030171', kind: 'xiye-tianji-moonlight-true',
    requires: ['汐夜天极技对每个敌人额外附加真实伤害，伤害等于0.4%汐夜生命上限*{0}层数', '汐夜每次普攻后，永久提高4%的最终伤害减免和受疗加成，最多提高20%', '最终伤害加成提升5%'],
    evidence: '天极技对每个敌人附加0.4%自身最大生命*月光层数真伤；每次普攻永久+4%最终减伤与受疗加成(上限20%)；进战斗最终增伤+5%',
    reportedEffectTypes: ['damage', 'stat-modifier'],
    config: { perLayerHpRatio: 0.004, step: 0.04, maxStacks: 5, selfDmg: 0.05, replaceTriggers: true },
  },
  {
    skillId: '344030172', kind: 'xiye-ult-counter',
    requires: ['汐夜受到终结技攻击后，立刻使用普攻进行反击，每回合最多触发2次', '攻击力增幅提升5%'],
    evidence: '受到终结技攻击后立即普攻反击(2次/回合)；进战斗攻击+5%',
    reportedEffectTypes: ['stat-modifier'],
    config: { maxPerRound: 2, atkBonus: 0.05, replaceTriggers: true },
  },
  {
    skillId: '344030173', kind: 'xiye-ult-moonlight-true',
    requires: ['汐夜终结技对每个敌人额外附加真实伤害，伤害等于0.3%汐夜生命上限*{0}层数', '汐夜每次普攻后，永久提高4%的最终伤害加成和治疗加成，最多提高20%', '暴击率提升5%和暴击伤害加成提升10%'],
    evidence: '终结技对每个敌人附加0.3%自身最大生命*月光层数真伤；每次普攻永久+4%最终增伤与治疗加成(上限20%)；进战斗暴击+5%暴伤+10%',
    reportedEffectTypes: ['damage', 'stat-modifier'],
    config: { perLayerHpRatio: 0.003, step: 0.04, maxStacks: 5, crit: 0.05, critDmg: 0.10, replaceTriggers: true },
  },
  {
    skillId: '344030174', kind: 'xiye-ult-hit-heal',
    requires: ['汐夜受到终结技攻击后，治疗我方全体10%目标生命上限的血量，每回合最多触发3次', '普攻/绝招后，自身下一次终结技伤害提升15%'],
    evidence: '受到终结技攻击后治疗我方全体10%目标最大生命(3次/回合)；普攻/绝招后自身下次终结技伤害+15%',
    reportedEffectTypes: ['heal', 'stat-modifier'],
    config: { healRatio: 0.10, maxPerRound: 3, nextUltDmg: 0.15, replaceTriggers: true },
  },
  {
    skillId: '344030175', kind: 'xiye-moonlight-refund-hp',
    requires: ['汐夜每回合首次释放天极技后，立刻返还100层{0}', '汐夜战斗中首次释放天极技后，生命上限提高20%，并获得100%生命上限的治疗', '释放终结技时，额外附加10%暴击率和15%暴击伤害'],
    evidence: '每回合首次天极技后返还100层【月光】；首次天极技后最大生命+20%并回满100%最大生命；终结技+10%暴击+15%暴伤',
    reportedEffectTypes: ['heal', 'stat-modifier'],
    config: { refundLayers: 100, maxHpBonus: 0.20, ultCrit: 0.10, ultCdmg: 0.15, replaceTriggers: true },
  },
];

export const BATCH_C_HANDLERS = Object.freeze({
  'misa-magic-energy-core': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push({ statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: cfg.selfDr, source: unit.id, sourceSkill });
    for (const ally of (state?.allUnits ?? []).filter(u => u.team === unit.team)) {
      (ally.passiveModifiers ??= []).push({
        statType: STAT_TYPES.IGNORE_DEFENSE, magnitude: cfg.ignoreDef, source: unit.id, sourceSkill: `${sourceSkill}:magic-ig`,
        statCondition: () => (layerValue(ally, '魔能') > 0 ? 1 : 0),
      });
    }
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      for (const ally of livingAlliesOf(owner, hookState)) {
        addLayer(ally, '魔能', cfg.roundLayers);
      }
      return null;
    }, {});
    return { roundLayers: cfg.roundLayers, ignoreDef: cfg.ignoreDef };
  },

  'misa-magic-energy-hit': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    const usedByAlly = new Map();
    (unit.passiveModifiers ??= []).push({ statType: STAT_TYPES.MAX_HP_PERCENT, magnitude: cfg.maxHpBonus, source: unit.id, sourceSkill });
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, () => { usedByAlly.clear(); return false; }, {});
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      if (!owner.alive || payload?.actionType !== 'attack') return false;
      const target = payload?.target;
      if (!target?.alive || target.team !== owner.team) return false;
      const used = usedByAlly.get(target.id) || 0;
      if (used >= cfg.maxPerAllyRound) return false;
      usedByAlly.set(target.id, used + 1);
      addLayer(target, '魔能', 1);
      return null;
    }, {});
    return { maxPerAllyRound: cfg.maxPerAllyRound };
  },

  'misa-tianji-front-true': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.STATUS_HIT, magnitude: cfg.statusBonus, source: unit.id, sourceSkill },
      { statType: STAT_TYPES.STATUS_RESIST, magnitude: cfg.statusBonus, source: unit.id, sourceSkill },
    );
    for (const ally of (state?.allUnits ?? []).filter(u => u.team === unit.team)) {
      const p = proprietaryOf(ally);
      p.trueDamageMultiplier = (Number(p.trueDamageMultiplier) || 1) * cfg.trueDmgMult;
    }
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actionType !== 'tianji') return false;
      const actor = payload?.actor;
      if (!actor?.alive || actor.team !== owner.team) return false;
      const stacks = layerValue(actor, '魔能');
      if (!(stacks > 0)) return false;
      const ratio = Math.min(cfg.maxRatio, cfg.perLayerRatio * stacks);
      const dmg = Math.floor(effectiveMaxHp(actor) * ratio);
      const front = livingEnemiesOf(owner, hookState).filter(isFrontRow);
      const targets = front.length ? front : livingEnemiesOf(owner, hookState);
      for (const enemy of targets) {
        dealTrueDamage(hookState, actor, enemy, dmg, { actionId: payload.actionId ?? 0, reason: 'misa-tianji-front-true' });
      }
      return null;
    }, {});
    return { trueDmgMult: cfg.trueDmgMult, maxRatio: cfg.maxRatio };
  },

  'misa-hit-shield-and-gift': ({ unit, rule }) => {
    const cfg = rule.config;
    const usedByAlly = new Map();
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, () => { usedByAlly.clear(); return false; }, {});
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actionType !== 'attack') return false;
      const target = payload?.target;
      if (!target?.alive || target.team !== owner.team) return false;
      const used = usedByAlly.get(target.id) || 0;
      if (used >= cfg.maxPerAllyRound) return false;
      usedByAlly.set(target.id, used + 1);
      grantShieldNamed(hookState?.events, target, effectiveMaxHp(target) * cfg.shieldRatio, { actionId: payload.actionId ?? 0, reason: 'misa-hit-shield' });
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      const allies = livingAlliesOf(owner, hookState);
      if (!allies.length) return false;
      const top = allies.reduce((best, cur) => (effectiveAttack(cur) > effectiveAttack(best) ? cur : best), allies[0]);
      addLayer(top, '魔能', 1);
      return null;
    }, {});
    return { shieldRatio: cfg.shieldRatio };
  },

  'misa-magic-revive-heal': ({ unit, rule }) => {
    const cfg = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      const target = payload?.target;
      if (!target?.alive || target.team !== owner.team) return false;
      if (layerValue(target, '魔能') <= 0) return false;
      if (target.hp >= effectiveMaxHp(target) * 0.35 && layerValue(target, '魔能') < 8) return false;
      const actionId = payload.actionId ?? 0;
      healNamedUnit(hookState?.events, target, effectiveMaxHp(target), owner.id, actionId);
      adjustEnergyNamed(hookState?.events, target, {
        energyType: 'gain', magnitude: cfg.energy, sourceId: owner.id, actionId, reason: 'misa-magic-full-restore',
      });
      return null;
    }, { maxPerBattle: cfg.maxPerBattle });

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      for (const ally of livingAlliesOf(owner, hookState)) {
        healNamedUnit(hookState?.events, ally, effectiveMaxHp(ally) * cfg.ultHealRatio, owner.id, payload.actionId ?? 0);
      }
      return null;
    }, {});
    return { maxPerBattle: cfg.maxPerBattle, energy: cfg.energy };
  },

  'emily-pink-rose': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push({ statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: cfg.selfDr, source: unit.id, sourceSkill });
    const applyPink = (owner, hookState) => {
      const round = Number(hookState?.round) || 1;
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        const p = proprietaryOf(enemy);
        (p.roseTypes ??= new Set()).add('pink');
        addLayer(enemy, '玫瑰', 1);
        p.pinkFragranceThroughRound = Math.max(Number(p.pinkFragranceThroughRound) || 0, round + cfg.fragranceRounds);
      }
    };
    applyPink(unit, state);
    for (const enemy of livingEnemiesOf(unit, state)) {
      applyPermanentDebuff(enemy, { statType: STAT_TYPES.DAMAGE_BONUS, magnitude: cfg.enemyPenalty, source: unit.id, sourceSkill });
      applyPermanentDebuff(enemy, { statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: cfg.enemyPenalty, source: unit.id, sourceSkill });
    }
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      applyPink(owner, hookState);
      return null;
    }, {});
    return { enemyPenalty: cfg.enemyPenalty };
  },

  'emily-hit-anti-heal': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push({ statType: STAT_TYPES.MAX_HP_PERCENT, magnitude: cfg.maxHpBonus, source: unit.id, sourceSkill });
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      if (!owner.alive || payload?.target?.id !== owner.id || payload?.actionType !== 'attack') return false;
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        applyPermanentDebuff(enemy, { statType: STAT_TYPES.HEAL_BONUS, magnitude: cfg.penaltyStep, source: owner.id, sourceSkill, maxStacks: cfg.maxStacks });
        applyPermanentDebuff(enemy, { statType: STAT_TYPES.SHIELD_BONUS, magnitude: cfg.penaltyStep, source: owner.id, sourceSkill, maxStacks: cfg.maxStacks });
      }
      return null;
    }, { maxPerBattle: cfg.maxStacks });
    return { penaltyStep: cfg.penaltyStep, maxStacks: cfg.maxStacks };
  },

  'emily-white-rose-dispel': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.CRIT_RESIST, magnitude: cfg.critRes, source: unit.id, sourceSkill },
      { statType: STAT_TYPES.CRIT_DAMAGE_REDUCTION, magnitude: cfg.critDmgRed, source: unit.id, sourceSkill },
    );
    const buffCounts = new Map();
    const hitsThisRound = new Map();
    const applyWhite = (owner, hookState) => {
      const round = Number(hookState?.round) || 1;
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        const p = proprietaryOf(enemy);
        (p.roseTypes ??= new Set()).add('white');
        addLayer(enemy, '玫瑰', 1);
        p.whiteFragranceThroughRound = Math.max(Number(p.whiteFragranceThroughRound) || 0, round + cfg.fragranceRounds);
      }
    };
    const scanDispels = (owner, hookState, actionId = 0) => {
      if (!owner.alive) return;
      const dmg = Math.floor(effectiveDefense(owner) * cfg.defRatio);
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        const prev = buffCounts.get(enemy.id) ?? (enemy.buffs?.length || 0);
        const now = enemy.buffs?.length || 0;
        buffCounts.set(enemy.id, now);
        if (now < prev && dmg > 0) {
          const removed = prev - now;
          const used = hitsThisRound.get(enemy.id) || 0;
          const procs = Math.min(removed, Math.max(0, cfg.maxPerEnemyRound - used));
          if (procs > 0) {
            hitsThisRound.set(enemy.id, used + procs);
            dealTrueDamage(hookState, owner, enemy, dmg * procs, { actionId, reason: 'emily-white-dispel-dmg' });
          }
        }
      }
    };
    applyWhite(unit, state);
    for (const enemy of livingEnemiesOf(unit, state)) buffCounts.set(enemy.id, enemy.buffs?.length || 0);
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, () => { hitsThisRound.clear(); return false; }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id === owner.id) applyWhite(owner, hookState);
      scanDispels(owner, hookState, payload?.actionId ?? 0);
      return null;
    }, {});
    return { defRatio: cfg.defRatio };
  },

  'emily-hit-team-shield': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      if (!owner.alive || payload?.target?.id !== owner.id || payload?.actionType !== 'attack') return false;
      const amount = effectiveMaxHp(owner) * cfg.shieldRatio;
      for (const ally of livingAlliesOf(owner, hookState)) {
        grantShieldNamed(hookState?.events, ally, amount, { actionId: payload.actionId ?? 0, reason: 'emily-hit-team-shield' });
      }
      return null;
    }, { maxPerRound: cfg.maxPerRound });
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      grantNextHitDr(owner, cfg.nextHitDr, sourceSkill);
      return null;
    }, {});
    return { shieldRatio: cfg.shieldRatio, nextHitDr: cfg.nextHitDr };
  },

  'iris-ult-shield-bonus': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let stacks = 0;
    for (const ally of (state?.allUnits ?? []).filter(u => u.team === unit.team)) {
      (ally.passiveModifiers ??= []).push({
        statType: STAT_TYPES.SHIELD_BONUS, magnitude: cfg.step, source: unit.id, sourceSkill,
        statCondition: () => stacks,
      });
    }
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      stacks = Math.min(cfg.maxStacks, stacks + 1);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, () => { stacks = 0; return false; }, {});
    return { step: cfg.step, maxStacks: cfg.maxStacks };
  },

  'iris-soul-death-ally-shield': ({ unit, rule }) => {
    const cfg = rule.config;
    const seen = new Set();
    let totalDeaths = 0;
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      const dead = payload?.unit;
      if (!dead || seen.has(dead.id)) return false;
      seen.add(dead.id);
      totalDeaths += 1;
      for (const ally of livingAlliesOf(owner, hookState)) {
        if (ally.id === owner.id) continue;
        grantShieldNamed(hookState?.events, ally, effectiveMaxHp(ally) * cfg.shieldRatio, { actionId: payload.actionId ?? 0, reason: 'iris-soul-ally-shield' });
      }
      if (totalDeaths % 2 === 0) addLayer(owner, '引魂', 1);
      return null;
    }, {});
    return { shieldRatio: cfg.shieldRatio };
  },

  'iris-team-dr-ult': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    for (const ally of (state?.allUnits ?? []).filter(u => u.team === unit.team)) {
      (ally.passiveModifiers ??= []).push(
        { statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: cfg.dr, source: unit.id, sourceSkill: `${sourceSkill}:dr` },
        { statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'ultimate', magnitude: cfg.ultDmg, source: unit.id, sourceSkill: `${sourceSkill}:ult` },
      );
    }
    return { dr: cfg.dr, ultDmg: cfg.ultDmg };
  },

  'iris-soul-8-eternal-sleep': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    const hitsByTarget = new Map();
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, () => { hitsByTarget.clear(); return false; }, {});
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      if (layerValue(owner, '魂') < cfg.soulThreshold) return false;
      const target = payload?.target;
      if (!target?.alive || target.team === owner.team) return false;
      const used = hitsByTarget.get(target.id) || 0;
      if (used >= cfg.maxPerTargetRound) return false;
      const r = typeof hookState?.random === 'function' ? hookState.random() : 0.5;
      if (r >= cfg.chance) return false;
      hitsByTarget.set(target.id, used + 1);
      applyNamedStatus(hookState?.events, hookState, owner, target, {
        statusType: STATUS_TYPES.STUN, rounds: 1, actionId: payload.actionId ?? 0, sourceSkill, reason: 'iris-eternal-sleep',
      });
      return null;
    }, {});
    return { soulThreshold: cfg.soulThreshold, chance: cfg.chance };
  },

  'chixiao-first-two-ults': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let ultsThisRound = 0;
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.DAMAGE_BONUS, magnitude: cfg.selfDmg, source: unit.id, sourceSkill: `${sourceSkill}:open` },
      { statType: STAT_TYPES.CRIT_RATE, actionType: 'ultimate', magnitude: 1.0, source: unit.id, sourceSkill: `${sourceSkill}:crit`, statCondition: () => (ultsThisRound < cfg.maxPerRound ? 1 : 0) },
      { statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'ultimate', magnitude: cfg.dmgBonus, source: unit.id, sourceSkill: `${sourceSkill}:dmg`, statCondition: () => (ultsThisRound < cfg.maxPerRound ? 1 : 0) },
    );
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, () => { ultsThisRound = 0; return false; }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id === owner.id && payload?.actionType === 'ultimate') { ultsThisRound += 1; return null; }
      return false;
    }, {});
    return { maxPerRound: cfg.maxPerRound, dmgBonus: cfg.dmgBonus };
  },

  'chixiao-ult-devour-flame': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push({ statType: STAT_TYPES.ATTACK_PERCENT, magnitude: cfg.atkBonus, source: unit.id, sourceSkill });
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        addLayer(enemy, cfg.layer, 1, { max: cfg.cap });
      }
      return null;
    }, {});
    return { layer: cfg.layer, cap: cfg.cap };
  },

  'chixiao-all-ults-crit': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.CRIT_RATE, magnitude: cfg.crit, source: unit.id, sourceSkill: `${sourceSkill}:open` },
      { statType: STAT_TYPES.CRIT_DAMAGE, magnitude: cfg.critDmg, source: unit.id, sourceSkill: `${sourceSkill}:open` },
      { statType: STAT_TYPES.CRIT_RATE, actionType: 'ultimate', magnitude: 1.0, source: unit.id, sourceSkill: `${sourceSkill}:ult` },
      { statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'ultimate', magnitude: cfg.dmgBonus, source: unit.id, sourceSkill: `${sourceSkill}:ult` },
      { statType: STAT_TYPES.CRIT_RATE, actionType: 'tianji', magnitude: 1.0, source: unit.id, sourceSkill: `${sourceSkill}:tj` },
      { statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'tianji', magnitude: cfg.dmgBonus, source: unit.id, sourceSkill: `${sourceSkill}:tj` },
    );
    return { dmgBonus: cfg.dmgBonus };
  },

  'chixiao-team-ult-40': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    for (const ally of (state?.allUnits ?? []).filter(u => u.team === unit.team)) {
      (ally.passiveModifiers ??= []).push({ statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'ultimate', magnitude: cfg.teamUltDmg, source: unit.id, sourceSkill });
    }
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      grantNextUltDmg(owner, cfg.nextUltDmg, `${sourceSkill}:next-ult`);
      return null;
    }, {});
    return { teamUltDmg: cfg.teamUltDmg };
  },

  'chixiao-crit-to-cdmg-ignore': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    const critSteps = () => {
      const totalCrit = (Number(unit.critChance) || 0) + statTotal(unit, STAT_TYPES.CRIT_RATE);
      return Math.max(0, Math.min(cfg.maxSteps, Math.floor(totalCrit / 0.10)));
    };
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.CRIT_DAMAGE, magnitude: cfg.cdmgPerStep, source: unit.id, sourceSkill: `${sourceSkill}:scale-cdmg`, statCondition: critSteps },
      { statType: STAT_TYPES.IGNORE_DEFENSE, magnitude: cfg.igPerStep, source: unit.id, sourceSkill: `${sourceSkill}:scale-ig`, statCondition: critSteps },
      { statType: STAT_TYPES.CRIT_RATE, actionType: 'ultimate', magnitude: cfg.ultCrit, source: unit.id, sourceSkill: `${sourceSkill}:ult` },
      { statType: STAT_TYPES.CRIT_DAMAGE, actionType: 'ultimate', magnitude: cfg.ultCdmg, source: unit.id, sourceSkill: `${sourceSkill}:ult` },
    );
    return { maxSteps: cfg.maxSteps };
  },

  'rebecca-candy-hp-and-energy': ({ unit, rule }) => {
    const cfg = rule.config;
    let savedCandies = 0;
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload) => {
      if (payload?.actor?.id === owner.id && payload?.actionType === 'tianji') {
        savedCandies = layerValue(owner, '给了糖也捣蛋');
      }
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      const actionId = payload.actionId ?? hookState?.currentActionId ?? 0;
      if (payload?.actionType === 'attack' && !payload?.extra) {
        adjustEnergyNamed(hookState?.events, owner, {
          energyType: 'gain', magnitude: cfg.energy, sourceId: owner.id, actionId, reason: 'rebecca-normal-energy',
        });
        return null;
      }
      if (payload?.actionType === 'tianji' && savedCandies > 0) {
        const candies = savedCandies;
        savedCandies = 0;
        const cap = Math.floor(effectiveAttack(owner) * cfg.atkCapRatio);
        for (const enemy of livingEnemiesOf(owner, hookState)) {
          const per = Math.min(cap, Math.floor(effectiveMaxHp(enemy) * cfg.hpRatio));
          if (per > 0) dealTrueDamage(hookState, owner, enemy, per * candies, { actionId, reason: 'rebecca-candy-hp-dmg' });
        }
        return null;
      }
      return false;
    }, {});
    return { hpRatio: cfg.hpRatio, energy: cfg.energy };
  },

  'rebecca-ult-self-dmg': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let stacks = 0;
    (unit.passiveModifiers ??= []).push({
      statType: STAT_TYPES.DAMAGE_BONUS, magnitude: cfg.step, source: unit.id, sourceSkill,
      statCondition: () => stacks,
    });
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      stacks = Math.min(cfg.maxStacks, stacks + 1);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, () => { stacks = 0; return false; }, {});
    return { step: cfg.step, maxStacks: cfg.maxStacks };
  },

  'rebecca-tianji-and-shred': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let tianjiRound = 0;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      const round = Number(hookState?.round) || 1;
      if (!payload?.extra && (payload?.actionType === 'attack' || payload?.actionType === 'ultimate') && tianjiRound !== round) {
        tianjiRound = round;
        gainTianji(owner, cfg.tianji, { events: hookState?.events, reason: 'rebecca-mastery-tianji' });
      }
      if (payload?.actionType === 'ultimate') {
        for (const enemy of livingEnemiesOf(owner, hookState)) {
          applyTimedDebuff(enemy, {
            statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: cfg.drPenalty, rounds: cfg.rounds,
            source: owner.id, sourceSkill, state: hookState, maxStacks: cfg.maxStacks,
          });
        }
        return null;
      }
      return false;
    }, {});
    return { tianji: cfg.tianji, drPenalty: cfg.drPenalty };
  },

  'rebecca-first-ult-tianji-crit': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let firstUltRound = 0;
    let firstTjRound = 0;
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.CRIT_RATE, actionType: 'ultimate', magnitude: cfg.crit, source: unit.id, sourceSkill: `${sourceSkill}:u1`, statCondition: () => (Number(state?.round) !== firstUltRound ? 1 : 0) },
      { statType: STAT_TYPES.IGNORE_DEFENSE, actionType: 'ultimate', magnitude: cfg.ignoreDef, source: unit.id, sourceSkill: `${sourceSkill}:u2`, statCondition: () => (Number(state?.round) !== firstUltRound ? 1 : 0) },
      { statType: STAT_TYPES.CRIT_RATE, actionType: 'tianji', magnitude: cfg.crit, source: unit.id, sourceSkill: `${sourceSkill}:t1`, statCondition: () => (Number(state?.round) !== firstTjRound ? 1 : 0) },
      { statType: STAT_TYPES.IGNORE_DEFENSE, actionType: 'tianji', magnitude: cfg.ignoreDef, source: unit.id, sourceSkill: `${sourceSkill}:t2`, statCondition: () => (Number(state?.round) !== firstTjRound ? 1 : 0) },
    );
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id !== owner.id) return false;
      const round = Number(hookState?.round) || 1;
      if (payload?.actionType === 'ultimate') { firstUltRound = round; return null; }
      if (payload?.actionType === 'tianji') { firstTjRound = round; return null; }
      return false;
    }, {});
    return { crit: cfg.crit, ignoreDef: cfg.ignoreDef };
  },

  'eva-origin-critdmg': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push({ statType: STAT_TYPES.DAMAGE_BONUS, magnitude: cfg.selfDmg, source: unit.id, sourceSkill });
    for (const ally of (state?.allUnits ?? []).filter(u => u.team === unit.team)) {
      addLayer(ally, '灵犀协狩', 1);
      (ally.passiveModifiers ??= []).push({
        statType: STAT_TYPES.CRIT_DAMAGE, magnitude: cfg.teamCritDmg, source: unit.id, sourceSkill: `${sourceSkill}:team`,
        statCondition: () => (layerValue(ally, '灵犀协狩') > 0 ? 1 : 0),
      });
    }
    return { teamCritDmg: cfg.teamCritDmg };
  },

  'eva-shield-double': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.SHIELD_BONUS, magnitude: cfg.shieldBonus, source: unit.id, sourceSkill },
      { statType: STAT_TYPES.ATTACK_PERCENT, magnitude: cfg.atkBonus, source: unit.id, sourceSkill },
    );
    return { shieldBonus: cfg.shieldBonus };
  },

  'eva-lion-strike-roundend': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let enemyDiedThisRound = false;
    let followupCount = 0;
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.CRIT_RATE, magnitude: cfg.crit, source: unit.id, sourceSkill },
      { statType: STAT_TYPES.CRIT_DAMAGE, magnitude: cfg.critDmg, source: unit.id, sourceSkill },
    );
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, () => { enemyDiedThisRound = false; return false; }, {});
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload) => {
      if (payload?.unit && payload.unit.team !== owner.team) enemyDiedThisRound = true;
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id === owner.id && payload?.extra) {
        followupCount += 1;
        if (followupCount % 3 === 0) {
          const after = addLayer(owner, '怒势', 1, { max: 10 });
          emitProprietary(hookState?.events, { kind: PROPRIETARY_EVENT_KINDS.LAYER, aimId: owner.id, name: '怒势', value: after, delta: 1, reason: 'eva-3-followups' });
        }
      }
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner) => {
      if (!owner.alive || enemyDiedThisRound) return false;
      return { kind: 'extra-action', actorId: owner.id, action: 'ultimate', reason: 'eva-round-end-followup' };
    }, { oncePerRound: true });
    return { crit: cfg.crit, critDmg: cfg.critDmg };
  },

  'eva-followup-shield-steal': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || !payload?.extra) return false;
      let removed = 0;
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        removed += destroyShield(enemy, cfg.destroyRatio, { sourceId: owner.id, events: hookState?.events, actionId: payload.actionId ?? 0 });
      }
      if (removed > 0) {
        const allies = livingAlliesOf(owner, hookState);
        const share = Math.floor(removed / Math.max(1, allies.length));
        for (const ally of allies) grantShieldNamed(hookState?.events, ally, share, { actionId: payload.actionId ?? 0, reason: 'eva-shield-steal' });
      }
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      grantNextHitDr(owner, cfg.nextHitDr, sourceSkill);
      return null;
    }, {});
    return { destroyRatio: cfg.destroyRatio };
  },

  'eva-followup-enhance': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.DAMAGE_BONUS, magnitude: cfg.followupDmg, source: unit.id, sourceSkill: `${sourceSkill}:fu-dmg`, statCondition: () => (state?.actionContext?.extra ? 1 : 0) },
      { statType: STAT_TYPES.CRIT_RATE, magnitude: cfg.followupCrit, source: unit.id, sourceSkill: `${sourceSkill}:fu-crit`, statCondition: () => (state?.actionContext?.extra ? 1 : 0) },
      { statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: cfg.openingDr, source: unit.id, sourceSkill: `${sourceSkill}:open`, statCondition: () => (Number(state?.round) <= cfg.openingRounds ? 1 : 0) },
    );
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      if (!owner.alive || Number(hookState?.round) !== cfg.openingRounds) return false;
      healNamedUnit(hookState?.events, owner, effectiveMaxHp(owner) * cfg.round3Heal, owner.id, 0);
      return null;
    }, { oncePerBattle: true });
    return { followupDmg: cfg.followupDmg, followupCrit: cfg.followupCrit };
  },

  'agnes-preaction-soulburn': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push({ statType: STAT_TYPES.DAMAGE_BONUS, magnitude: cfg.selfDmg, source: unit.id, sourceSkill });
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        addLayer(enemy, cfg.layer, 1);
      }
      return null;
    }, {});
    return { layer: cfg.layer };
  },

  'agnes-dot-trigger': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.CRIT_RATE, magnitude: cfg.crit, source: unit.id, sourceSkill },
      { statType: STAT_TYPES.CRIT_DAMAGE, magnitude: cfg.critDmg, source: unit.id, sourceSkill },
    );
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      const actionId = payload.actionId ?? hookState?.currentActionId ?? 0;
      const perStack = Math.floor(effectiveAttack(owner) * 0.50 * (1 + cfg.dotBonus));
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        const stacks = layerValue(enemy, '焚魂');
        if (stacks > 0 && perStack > 0) {
          dealTrueDamage(hookState, owner, enemy, perStack * stacks, { actionId, reason: 'agnes-extra-soulburn-tick' });
        }
      }
      return null;
    }, {});
    return { dotBonus: cfg.dotBonus };
  },

  'agnes-true-dmg-resist': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    for (const ally of (state?.allUnits ?? []).filter(u => u.team === unit.team)) {
      const p = proprietaryOf(ally);
      p.trueDamageTakenReduction = Math.min(0.9, (Number(p.trueDamageTakenReduction) || 0) + cfg.trueDmgRed);
    }
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      grantNextUltDmg(owner, cfg.nextUltDmg, sourceSkill);
      return null;
    }, {});
    return { trueDmgRed: cfg.trueDmgRed };
  },

  'agnes-god-brand': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.CRIT_DAMAGE, magnitude: cfg.allCdmg, source: unit.id, sourceSkill: `${sourceSkill}:all` },
      { statType: STAT_TYPES.CRIT_RATE, actionType: 'ultimate', magnitude: cfg.ultCrit, source: unit.id, sourceSkill: `${sourceSkill}:ult` },
      { statType: STAT_TYPES.CRIT_DAMAGE, actionType: 'ultimate', magnitude: cfg.ultCdmg, source: unit.id, sourceSkill: `${sourceSkill}:ult` },
    );
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      applyPermanentStat(owner, { statType: STAT_TYPES.IGNORE_DEFENSE, magnitude: cfg.igStep, sourceSkill: `${sourceSkill}:ig`, maxStacks: cfg.igMaxStacks });
      return null;
    }, {});
    return { igStep: cfg.igStep, igMaxStacks: cfg.igMaxStacks };
  },

  'fate-sisters-always-true': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    const prop = proprietaryOf(unit);
    prop.nextUltimateTrueDamage = true;
    prop.trueDamageMultiplier = (Number(prop.trueDamageMultiplier) || 1) * cfg.trueDmgMult;
    (unit.passiveModifiers ??= []).push({ statType: STAT_TYPES.DAMAGE_BONUS, magnitude: cfg.selfDmg, source: unit.id, sourceSkill });
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload) => {
      if (payload?.actor?.id === owner.id && payload?.actionType === 'ultimate') {
        owner.proprietary.nextUltimateTrueDamage = true;
      }
      return false;
    }, {});
    return { trueDmgMult: cfg.trueDmgMult };
  },

  'fate-sisters-layer-crit': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push({
      statType: STAT_TYPES.CRIT_RATE, magnitude: 1, source: unit.id, sourceSkill: `${sourceSkill}:layer-crit`,
      statCondition: () => Math.min(cfg.critCap, layerValue(unit, cfg.layer) * cfg.critPerLayer),
    });
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      grantNextUltDmg(owner, cfg.nextUltDmg, sourceSkill);
      return null;
    }, {});
    return { critPerLayer: cfg.critPerLayer, critCap: cfg.critCap };
  },

  'xiye-tianji-moonlight-true': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let savedMoon = 0;
    (unit.passiveModifiers ??= []).push({ statType: STAT_TYPES.DAMAGE_BONUS, magnitude: cfg.selfDmg, source: unit.id, sourceSkill });
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload) => {
      if (payload?.actor?.id === owner.id && payload?.actionType === 'tianji') savedMoon = layerValue(owner, '月光');
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType === 'attack') {
        applyPermanentStat(owner, { statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: cfg.step, sourceSkill: `${sourceSkill}:atk-dr`, maxStacks: cfg.maxStacks });
        applyPermanentStat(owner, { statType: STAT_TYPES.HEAL_RECEIVED, magnitude: cfg.step, sourceSkill: `${sourceSkill}:atk-hr`, maxStacks: cfg.maxStacks });
        return null;
      }
      if (payload?.actionType === 'tianji' && savedMoon > 0) {
        const stacks = savedMoon;
        savedMoon = 0;
        const dmg = Math.floor(effectiveMaxHp(owner) * cfg.perLayerHpRatio * stacks);
        for (const enemy of livingEnemiesOf(owner, hookState)) {
          dealTrueDamage(hookState, owner, enemy, dmg, { actionId: payload.actionId ?? 0, reason: 'xiye-tianji-moon-true' });
        }
        return null;
      }
      return false;
    }, {});
    return { perLayerHpRatio: cfg.perLayerHpRatio };
  },

  'xiye-ult-counter': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push({ statType: STAT_TYPES.ATTACK_PERCENT, magnitude: cfg.atkBonus, source: unit.id, sourceSkill });
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      if (!owner.alive || payload?.target?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      if (payload?.actor?.team === owner.team) return false;
      return { kind: 'extra-action', actorId: owner.id, action: 'attack', reason: 'xiye-ult-counter' };
    }, { maxPerRound: cfg.maxPerRound });
    return { maxPerRound: cfg.maxPerRound };
  },

  'xiye-ult-moonlight-true': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.CRIT_RATE, magnitude: cfg.crit, source: unit.id, sourceSkill },
      { statType: STAT_TYPES.CRIT_DAMAGE, magnitude: cfg.critDmg, source: unit.id, sourceSkill },
    );
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType === 'attack') {
        applyPermanentStat(owner, { statType: STAT_TYPES.DAMAGE_BONUS, magnitude: cfg.step, sourceSkill: `${sourceSkill}:atk-dmg`, maxStacks: cfg.maxStacks });
        applyPermanentStat(owner, { statType: STAT_TYPES.HEAL_BONUS, magnitude: cfg.step, sourceSkill: `${sourceSkill}:atk-hb`, maxStacks: cfg.maxStacks });
        return null;
      }
      if (payload?.actionType === 'ultimate') {
        const stacks = layerValue(owner, '月光');
        if (stacks > 0) {
          const dmg = Math.floor(effectiveMaxHp(owner) * cfg.perLayerHpRatio * stacks);
          for (const enemy of livingEnemiesOf(owner, hookState)) {
            dealTrueDamage(hookState, owner, enemy, dmg, { actionId: payload.actionId ?? 0, reason: 'xiye-ult-moon-true' });
          }
        }
        return null;
      }
      return false;
    }, {});
    return { perLayerHpRatio: cfg.perLayerHpRatio };
  },

  'xiye-ult-hit-heal': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      if (!owner.alive || payload?.target?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      if (payload?.actor?.team === owner.team) return false;
      for (const ally of livingAlliesOf(owner, hookState)) {
        healNamedUnit(hookState?.events, ally, effectiveMaxHp(ally) * cfg.healRatio, owner.id, payload.actionId ?? 0);
      }
      return null;
    }, { maxPerRound: cfg.maxPerRound });
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
      grantNextUltDmg(owner, cfg.nextUltDmg, sourceSkill);
      return null;
    }, {});
    return { healRatio: cfg.healRatio, maxPerRound: cfg.maxPerRound };
  },

  'xiye-moonlight-refund-hp': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let firstBattleDone = false;
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.CRIT_RATE, actionType: 'ultimate', magnitude: cfg.ultCrit, source: unit.id, sourceSkill },
      { statType: STAT_TYPES.CRIT_DAMAGE, actionType: 'ultimate', magnitude: cfg.ultCdmg, source: unit.id, sourceSkill },
    );
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'tianji') return false;
      const after = addLayer(owner, '月光', cfg.refundLayers, { max: 100 });
      emitProprietary(hookState?.events, {
        kind: PROPRIETARY_EVENT_KINDS.LAYER, aimId: owner.id, name: '月光', value: after, delta: cfg.refundLayers, reason: 'xiye-refund-moonlight',
      });
      if (!firstBattleDone) {
        firstBattleDone = true;
        applyPermanentStat(owner, { statType: STAT_TYPES.MAX_HP_PERCENT, magnitude: cfg.maxHpBonus, sourceSkill: `${sourceSkill}:hp20` });
        healNamedUnit(hookState?.events, owner, effectiveMaxHp(owner), owner.id, payload.actionId ?? 0);
      }
      return null;
    }, { oncePerRound: true });
    return { refundLayers: cfg.refundLayers, maxHpBonus: cfg.maxHpBonus };
  },
});
