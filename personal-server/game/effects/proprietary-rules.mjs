/**
 * CORE-BATTLE-B: description-backed proprietary mechanisms.
 *
 * Every entry in PROPRIETARY_SKILL_RULES is only active when the catalog skill
 * still contains the quoted description fragments. A regenerated catalog that
 * changes a description therefore disables the rule instead of silently
 * applying a stale number. Entries are keyed by catalog skill id because the
 * shipped descriptions are per skill, not per hero.
 *
 * The numbers in `config` are transcribed from the same description (they are
 * quoted in `evidence`). Nothing is inferred: where a description omits a
 * value, the mechanism is not implemented and the gap is recorded in
 * implementation.md.
 */

import {
  PROPRIETARY_EVENT_KINDS,
  PROPRIETARY_HOOKS,
  absorbDamage,
  activeDomains,
  activeSummon,
  addLayer,
  addShield,
  addSuperHp,
  clearShield,
  consumeLayers,
  destroyShield,
  drainTianji,
  gainTianji,
  layerValue,
  openDomain,
  proprietaryOf,
  registerHook,
  runHooks,
  setLayer,
  summonGuard,
} from './proprietary-state.mjs';
import { canGainEnergy, effectiveAttack, effectiveDefense, effectiveMaxHp, EffectExecutor } from './effect-executor.mjs';
import { STAT_TYPES, STATUS_TYPES } from './effect-types.mjs';
import { BUFF_CHANGE_REASON, BUFF_SIGN, PROMPT, provenBuffTid } from './report-codes.mjs';
import { isTianjiAbility } from '../../config/fight-ability-types.mjs';
import { BATCH_A_RULES, BATCH_A_HANDLERS } from './proprietary-rules-ults.mjs';
import { BATCH_B_RULES, BATCH_B_HANDLERS } from './proprietary-rules-chaos-mastery.mjs';
import { BATCH_C_RULES, BATCH_C_HANDLERS } from './proprietary-rules-apex-mastery.mjs';
import { BATCH_D_RULES, BATCH_D_HANDLERS } from './proprietary-rules-ssr-mastery.mjs';

const ENEMY_TARGET = { targetType: 'all-enemies' };
const CONTROL_STATUS_TYPES = new Set(['freeze', 'stun', 'silence', 'frightened']);

/**
 * Rule table. `requires` is the evidence gate: every literal fragment and every
 * regular expression must still match the shipped description for the rule to
 * run. `config` holds exactly the numbers quoted in `evidence`.
 */
export let PROPRIETARY_SKILL_RULES = [
  // 超凡生命: a second life pool equal to 100% of the HP maximum.
  {
    skillId: '354040171', kind: 'super-hp',
    requires: ['超凡生命', /超凡生命(?:将)?提升至生命上限的100%/],
    evidence: '自身超凡生命将提升至生命上限的100%',
    config: { ratio: 1 }
  },
  {
    skillId: '354060171', kind: 'super-hp',
    requires: ['超凡生命', /超凡生命(?:将)?提升至生命上限的100%/],
    evidence: '自身超凡生命将提升至生命上限的100%',
    config: { ratio: 1 }
  },
  {
    skillId: '354070171', kind: 'super-hp',
    requires: ['超凡生命', /超凡生命(?:将)?提升至生命上限的100%/],
    evidence: '自身超凡生命提升至生命上限的100%',
    config: { ratio: 1 }
  },
  {
    skillId: '2504010123', kind: 'super-hp',
    requires: ['超凡生命', /超凡生命(?:将)?提升至生命上限的100%/],
    evidence: '自身超凡生命将提升至生命上限的100%',
    config: { ratio: 1 }
  },
  {
    skillId: '2504030123', kind: 'super-hp',
    requires: ['超凡生命', /超凡生命(?:将)?提升至生命上限的100%/],
    evidence: '自身超凡生命将提升至生命上限的100%',
    config: { ratio: 1 }
  },
  {
    skillId: '2504050123', kind: 'super-hp',
    requires: ['超凡生命', /超凡生命(?:将)?提升至生命上限的100%/],
    evidence: '自身超凡生命将提升至生命上限的100%',
    config: { ratio: 1 }
  },
  {
    skillId: '2504070123', kind: 'super-hp',
    requires: ['超凡生命', /超凡生命(?:将)?提升至生命上限的100%/],
    evidence: '自身超凡生命将提升至生命上限的100%',
    config: { ratio: 1 }
  },

  // 召唤/替死: 【迪迪】 inherits 100% of the owner's HP, takes every fatal hit
  // for the owner, leaves after absorbing 100% of its own HP, stays 3 rounds.
  {
    skillId: '354060171', kind: 'summon-guard',
    requires: ['召唤【迪迪】', '致命伤害', '累计承受超过自身生命上限100%时退场', '迪迪持续3回合'],
    evidence: '召唤【迪迪】协同作战：小迪无法被选中，继承奈奈子全额攻击力和生命，奈奈子受到的所有致命伤害将优先由迪迪承担，迪迪累计承受超过自身生命上限100%时退场…迪迪持续3回合',
    config: { hpRatio: 1, absorbLimitRatio: 1, rounds: 3 }
  },
  // 再次召唤 + 每次退场 +30% 攻击 (same hero's 真我超越).
  {
    skillId: '354060175', kind: 'summon-resummon',
    requires: ['【迪迪】退出战场后', '重新召唤', '1场战斗仅可重新召唤1次', '额外获得30%的攻击力提升'],
    evidence: '【迪迪】退出战场后，将立即重新召唤进入战场协同作战，1场战斗仅可重新召唤1次；【迪迪】每次退场后，奈奈子额外获得30%的攻击力提升',
    config: { resummonTimes: 1, attackBonusPerLeave: 0.3 }
  },

  // 护盾按比例摧毁, inside the skill's own effect order.
  {
    skillId: '2404030123', kind: 'shield-destroy',
    requires: ['摧毁敌方全体50%当前护盾'],
    evidence: '摧毁敌方全体50%当前护盾，并造成130%物理伤害',
    config: { mode: 'skill', scope: 'all-enemies', ratio: 0.5 }
  },
  {
    skillId: '2504040123', kind: 'shield-destroy',
    requires: ['削减敌方全体35%的护盾'],
    evidence: '削减敌方全体35%的护盾，对敌方全体造成零生命上限20%的魔法伤害',
    config: { mode: 'skill', scope: 'all-enemies', ratio: 0.35 }
  },
  // 护盾按比例摧毁, before the unit's own ultimate.
  {
    skillId: '354010174', kind: 'shield-destroy',
    requires: ['自身释放终结技前，额外摧毁敌方全体15%的护盾，每回合限触发4次'],
    evidence: '自身释放终结技前，额外摧毁敌方全体15%的护盾，每回合限触发4次',
    config: { mode: 'hook', on: 'ultimate', scope: 'all-enemies', ratio: 0.15, maxPerRound: 4 }
  },
  {
    skillId: '354030174', kind: 'shield-destroy',
    requires: ['自身释放终结技前，额外摧毁目标20%的护盾，每回合限触发4次'],
    evidence: '自身释放终结技前，额外摧毁目标20%的护盾，每回合限触发4次',
    config: { mode: 'hook', on: 'ultimate', scope: 'target', ratio: 0.2, maxPerRound: 4 }
  },
  {
    skillId: '334020172', kind: 'shield-destroy',
    requires: ['每次释放普攻/绝招/终结技/天极技前会摧毁敌方全体目标10%护盾并均摊给我方全体'],
    evidence: '阿涅斯每次释放普攻/绝招/终结技/天极技前会摧毁敌方全体目标10%护盾并均摊给我方全体',
    config: { mode: 'hook', on: 'any', scope: 'all-enemies', ratio: 0.1, distributeToAllies: true }
  },

  // 伤害上限: per-target ceilings written in the description.
  {
    skillId: '2504030123', kind: 'damage-cap',
    requires: ['不超过自身攻击力的100%'],
    evidence: '对【致盲】单位额外造成15%最大生命值的真实伤害（不超过自身攻击力的100%）',
    config: { basis: 'attack', ratio: 1, match: { damageType: 'percent-max-hp', magnitude: 0.15 } }
  },
  {
    skillId: '324020171', kind: 'damage-cap',
    requires: ['不超过自身攻击力80%'],
    evidence: '【给了糖也捣蛋】每颗额外造成目标4%最大生命值的法术伤害（不超过自身攻击力80%）',
    config: { basis: 'attack', ratio: 0.8, match: { damageType: 'percent-max-hp', magnitude: 0.04 } }
  },

  // 天极值 recovery: "每回合（自身）普攻/绝招行动后额外获得1点天极值".
  {
    kind: 'tianji-gain',
    requires: [/每回合(?:自身)?(?:普攻\/绝招行动后|行动后)额外获得1点天极值/],
    evidence: '每回合自身普攻/绝招行动后额外获得1点天极值',
    config: { amount: 1 }
  },
  // 天极值 drain: "每回合首次释放终结技后降低敌方随机一人1点天极值".
  {
    kind: 'tianji-drain',
    requires: [/每回合首次释放终结技后[，,]?降低敌方随机[一1]人1点天极值/],
    evidence: '每回合首次释放终结技后降低敌方随机一人1点天极值',
    config: { amount: 1 }
  },
  // 坠羽星落: "随后清空目标的能量和天极值".
  {
    skillId: '2504070123', kind: 'clear-resource',
    requires: ['清空目标的能量和天极值'],
    evidence: '对敌方全体造成138%魔法伤害，随后清空目标的能量和天极值',
    config: { scope: 'all-enemies', resources: ['energy', 'tianji'] }
  },

  // The description states a source of "20% of 零's max HP" rather than the
  // target's HP. Keep the damage tagged as magical so it still follows the
  // normal magical damage path; only the base value is replaced here.
  {
    skillId: '2504040123', kind: 'damage-source',
    requires: ['对敌方全体造成零生命上限20%的魔法伤害', '目标无护盾时伤害提升40%'],
    evidence: '削减敌方全体35%的护盾，对敌方全体造成零生命上限20%的魔法伤害（目标无护盾时伤害提升40%）',
    config: {
      matchDamageType: 'magical', damageBasis: 'actor-max-hp', magnitude: 0.2,
      conditionalDamage: { condition: 'target-no-shield', multiplier: 0.4 },
    }
  },

  // 蕾娜: replace the old 160%-attack approximation with the described 16% of
  // the target's already-lost HP. The per-layer 4% escalation remains blocked on
  // the unresolved `{0}` status binding; the stated attack ceiling is exact.
  {
    skillId: '6403050105', kind: 'damage-source',
    requires: ['额外造成16%已损失生命值的真实伤害', '最高不超过自身攻击力的240%'],
    evidence: '并额外造成16%已损失生命值的真实伤害（目标每拥有1层{0}使该伤害系数提升4%，最高不超过自身攻击力的240%）',
    reportedEffectTypes: ['damage'],
    limitations: ['the unresolved {0} status prevents applying the +4% per-layer scaling'],
    config: {
      matchDamageType: 'true', damageBasis: 'target-lost-hp', magnitude: 0.16,
      canCrit: false, damageCap: { basis: 'attack', ratio: 2.4 },
    },
  },

  // 领域: 【魔能领域】 lasts two rounds, heals allies on opening and grants
  // 【魔能】 layers to the allies inside it.
  {
    skillId: '2104010123', kind: 'domain',
    requires: ['展开1层【魔能领域】',
      '领域内我方全体立刻回复自身10%的最大生命并额外提升10%攻击力，持续2回合',
      '领域内所有友方冒险者每回合开始时额外获得1层【魔能】'],
    evidence: '消耗3点天极值，造成敌方全体130%法术伤害，展开1层【魔能领域】；'
      + '【魔能领域】:领域内我方全体立刻回复自身10%的最大生命并额外提升10%攻击力，持续2回合；'
      + '领域内所有友方冒险者每回合开始时额外获得1层【魔能】、每次普攻/绝招时额外获得1层【魔能】、'
      + '每回合首次释放终结技时额外获得1层【魔能】、每次受到普攻/绝招/终结技/天极技伤害时额外获得1层【魔能】，持续2回合',
    config: {
      name: '魔能领域', rounds: 2, healRatio: 0.1,
      allyStats: [{ statType: 'attack-percent', magnitude: 0.1 }],
      layers: { name: '魔能', roundStart: 1, action: 1, firstUltimate: 1, damageTaken: 1 },
    }
  },

  // 狐魅领域 explicitly gives the per-action energy values and the two final
  // damage modifiers. Its duration is absent from AbilityDes; two rounds is an
  // explicit compatibility approximation kept consistent with the catalog
  // field rows and recorded in the alignment report.
  {
    skillId: '2504020123', kind: 'domain',
    requires: [
      '同时展开【狐魅领域】',
      '我方全体最终伤害提高20%，每次普攻行动/绝招后额外恢复100能量值',
      '敌方全体最终伤害降低20%，每次普攻/绝招行动后扣除100能量值',
    ],
    evidence: '【狐魅领域】：我方全体最终伤害提高20%，每次普攻行动/绝招后额外恢复100能量值；'
      + '敌方全体最终伤害降低20%，每次普攻/绝招行动后扣除100能量值',
    config: {
      name: '狐魅领域', rounds: 2, durationApproximation: true,
      energyGain: 100, energyLoss: 100,
      guard: { name: '狐佑', healRatio: 0.15, rounds: 2 },
    }
  },

  // 赤霄: the non-kill branch is evaluated over the complete action. A kill by
  // any target in that cast suppresses the ally-wide 150 energy recovery.
  {
    skillId: '2204010123', kind: 'no-kill-energy',
    requires: ['若没有造成击杀，则恢复我方全体150点能量'],
    evidence: '若没有造成击杀，则恢复我方全体150点能量',
    reportedEffectTypes: ['energy'],
    config: { amount: 150, actionType: 'tianji' },
  },

  // 蜜雪儿: the rare skill resolves after 冰锥术 itself. A successful 30% freeze
  // restores 200 energy; a failed freeze applies silence for one round. Both
  // statuses have shipped FightTable.Buff rows (10002 and 10003).
  {
    skillId: '6401030108', kind: 'control-outcome',
    requires: [
      '释放冰锥术时，有30%概率使目标冰冻',
      '若成功添加【冰冻】，则恢复自身200点能量',
      '若【冰冻】失败，则为其添加【沉默】效果，持续1回合',
    ],
    evidence: '有30%概率使目标冰冻，若成功添加【冰冻】，则恢复自身200点能量，若【冰冻】失败，则为其添加【沉默】效果，持续1回合',
    reportedEffectTypes: ['status', 'energy'],
    config: {
      chance: 0.3, successStatus: 'freeze', failureStatus: 'silence',
      successEnergy: 200, rounds: 1,
    },
  },

  // 蕾娜: every ally control application restores 150 energy, at most three
  // times per round. The target-side `{0}` layer and the Sacred-camp bonus layer
  // remain fail-closed because their AbilityBuffDes binding is absent.
  {
    skillId: '6403050105', kind: 'control-feedback',
    requires: ['队友造成控制效果时', '为蕾娜恢复150点能量', '每回合最多触发3次'],
    evidence: '队友造成控制效果时，为目标添加1层{0}，圣堂冒险者可额外添加1层，并为蕾娜恢复150点能量，每回合最多触发3次',
    reportedEffectTypes: ['energy'],
    limitations: [
      'the unresolved {0} status prevents adding the target layer',
      'the Sacred-camp extra {0} layer remains unimplemented',
    ],
    config: { energy: 150, maxPerRound: 3, controlTypes: [...CONTROL_STATUS_TYPES] },
  },

  // 冰镰使徒's rare effect reads the target's live debuff layer total at the
  // moment each hit lands. At >=3 layers it heals its owner and at >=9 it also
  // restores 200 energy; both clauses share the described five-per-round limit.
  {
    skillId: '6303020105', kind: 'debuff-threshold-reward',
    requires: [
      '若目标减益效果大于等于3层，恢复自身15%最大生命值，每回合最多触发5次',
      '若目标减益效果大于等于9层，恢复自身200点能量，每回合最多触发5次',
    ],
    evidence: '若目标减益效果大于等于3层，恢复自身15%最大生命值，每回合最多触发5次；'
      + '若目标减益效果大于等于9层，恢复自身200点能量，每回合最多触发5次',
    reportedEffectTypes: ['heal', 'energy'],
    config: { debuffThreshold: 3, healRatio: 0.15, energyThreshold: 9, energy: 200, maxPerRound: 5 },
  },

  // 一锤定音 revives its owner in the death hook, before the round checks for
  // battle end. The reviving action id is retained for pb_fat_fighter_relive.
  {
    skillId: '344020175', kind: 'revive-full',
    requires: [
      '命运三姝死亡时立刻复活',
      '恢复100%生命值和1000能量',
      '复活后命运三姝所有伤害加成和所有伤害减免提高20%',
    ],
    evidence: '命运三姝死亡时立刻复活，并恢复100%生命值和1000能量；'
      + '且复活后命运三姝所有伤害加成和所有伤害减免提高20%',
    reportedEffectTypes: ['heal', 'energy', 'revive', 'stat-modifier'],
    config: {
      hpRatio: 1, energy: 1000,
      stats: [
        { statType: 'damage-bonus', magnitude: 0.2 },
        { statType: 'damage-reduction', magnitude: 0.2 },
      ],
    },
  },

  // 汐夜: at 80 or more 月光 layers the Tianji action restores 240 energy. The
  // same sentence requires removing every 月光 layer when that action ends.
  {
    skillId: '2404030123', kind: 'layer-threshold-energy',
    requires: [
      '80层：且天极技结束时回复240点能量值',
      '且释放结束后移除所有【月光】',
    ],
    evidence: '80层：且天极技结束时回复240点能量值；且释放结束后移除所有【月光】',
    reportedEffectTypes: ['energy'],
    config: { layer: '月光', threshold: 80, energy: 240 },
  },

  // 命名层数: 【魂】 from any character death, capped at 8 by 314030175.
  {
    skillId: '2104030123', kind: 'layer',
    requires: ['敌我双方任意角色死亡时，自身将获得1层【魂】，每个角色仅能获取1次'],
    evidence: '敌我双方任意角色死亡时，自身将获得1层【魂】，每个角色仅能获取1次',
    config: { name: '魂', perDeath: 1 }
  },
  {
    skillId: '314030171', kind: 'layer',
    requires: ['战斗开始时，额外获得2层【魂】', '自身额外获得20%最大生命值的护盾'],
    evidence: '战斗开始时，额外获得2层【魂】；通过敌我双方角色死亡途径获取【魂】时（魂溢出时也可触发），'
      + '自身额外获得20%最大生命值的护盾',
    config: { name: '魂', opening: 2, deathShieldRatio: 0.2 }
  },
  {
    skillId: '314030175', kind: 'layer',
    requires: ['【魂】的层数上限提升至8层'],
    evidence: '【魂】的层数上限提升至8层',
    config: { name: '魂', cap: 8 }
  },

  // 命名层数: 【月光】, 100 层上限, 每层 +0.5% 最终伤害加成与无视防御.
  {
    skillId: '2404030123', kind: 'layer',
    requires: ['【月光】：至多叠加100层，每层提升0.5%最终伤害加成及0.5%无视防御'],
    evidence: '【月光】：至多叠加100层，每层提升0.5%最终伤害加成及0.5%无视防御',
    config: {
      name: '月光', cap: 100,
      perLayer: [
        { statType: 'damage-bonus', magnitude: 0.005 },
        { statType: 'ignore-defense', magnitude: 0.005 },
      ],
    }
  },

  // 额外行动 / 追击 / 反击.
  {
    skillId: '120001001', kind: 'extra-action',
    requires: ['首回合', '再次释放1次普攻/绝招', '无法回复能量'],
    evidence: '首回合普攻/绝招后，再次释放1次普攻/绝招（该普攻/绝招无法回复能量）',
    config: { trigger: 'action-end', round: 1, oncePerBattle: true, sameAction: true, replaceTriggers: true }
  },
  {
    skillId: '334010173', kind: 'extra-action',
    requires: ['敌方冒险者阵亡时', '追击', '每回合最多触发1次'],
    evidence: '敌方冒险者阵亡时，立刻释放一次不消耗层数的{0}的追击，每回合最多触发1次',
    config: { trigger: 'enemy-death', action: 'ultimate', maxPerRound: 1 }
  },
  {
    skillId: '344020172', kind: 'extra-action',
    requires: ['受到终结技攻击后，立刻释放一次终结技', '每回合最多触发1次'],
    evidence: '受到终结技攻击后，立刻释放一次终结技，每回合最多触发1次',
    config: { trigger: 'hit-by-ultimate', action: 'ultimate', maxPerRound: 1 }
  },
  {
    skillId: '324020173', kind: 'extra-action',
    requires: ['自身行动回合结束后额外释放1次终结技', '摧毁敌方全体20%护盾'],
    evidence: '自身行动回合结束后额外释放1次终结技，且本次终结技释放前额外摧毁敌方全体20%护盾',
    config: { trigger: 'action-end', action: 'ultimate', maxPerRound: 1, destroyShieldRatio: 0.2, replaceTriggers: true }
  },
  ...['2202060112', '2202060113'].map(skillId => ({
    skillId, kind: 'kill-follow-up',
    requires: ['若造成击杀则对下一目标再次释放终结技', '造成150%的物理伤害', '最多连续释放2次'],
    evidence: '若造成击杀则对下一目标再次释放终结技，造成150%的物理伤害（最多连续释放2次）',
    config: { multiplier: 1.5, limit: 2 }
  })),

  // 影之菖蒲 无限瞬杀: explicit rule backing the unlimited follow-up unlock read by kill-follow-up.
  {
    skillId: '6202060112', kind: 'kill-follow-up-unlimited',
    requires: ['终结技追击次数从2次调整为无限'],
    evidence: '终结技追击次数从2次调整为无限',
    reportedEffectTypes: ['damage'],
    config: { unlimited: true }
  },

  // 汐夜 溟渊重生: 20/40/60 月光层数阈值加成 (80层回能与清层由 layer-threshold-energy 处理).
  {
    skillId: '2404030123', kind: 'moonlight-cast-bonuses',
    requires: ['20层：最终暴击率提升20%', '40层：且最终增伤提升20%', '60层：且暴击伤害提升20%'],
    evidence: '20层：最终暴击率提升20%；40层：且最终增伤提升20%；60层：且暴击伤害提升20%',
    reportedEffectTypes: ['stat-modifier'],
    config: { layer: '月光', critThreshold: 20, dmgThreshold: 40, critDmgThreshold: 60, bonus: 0.20 }
  },

  // 夜璃 噬世之宴: 【虚像蛇影】全队闪避光环 + 2连命中后必闪 + 闪避回血转盾 + 夜璃回能/无视防御 + 首放天极技暴击/减能/全队下次终结技无视防御.
  {
    skillId: '2504010123', kind: 'yeli-snake-aura',
    requires: [
      '激活【虚像蛇影】光环',
      '我方全体提升35%最终闪避率',
      '自身连续2次被冒险者攻击命中且未触发闪避时，下次将触发必定闪避',
      '我方触发闪避后将回复自身最大生命值15%的生命，溢出的治疗转化为护盾',
      '己方每次闪避后，夜璃固定回复250点能量值',
      '每回合自身首次释放天极技时，额外附带50%最终暴击率',
    ],
    evidence: '消耗3点天极值，对敌方全体造成130%攻击力的法术伤害，若触发暴击，则额外降低目标10%的能量恢复率（最高可叠加至50%，持续2回合），并使我方全体角色下次终结技伤害无视35%防御；每回合自身首次释放天极技时，额外附带50%最终暴击率；激活【虚像蛇影】光环：我方全体提升35%最终闪避率，连续2次受击未闪避后下次必闪，闪避回复15%最大生命值溢出转盾，夜璃回250能量(上限2500)并+10%无视防御(上限100%)',
    reportedEffectTypes: ['heal', 'energy', 'shield', 'stat-modifier'],
    config: {
      evasion: 0.35, healRatio: 0.15, energy: 250, energyCap: 2500,
      ignoreDefPerDodge: 0.10, ignoreDefCap: 1.0, maxPerRound: 5,
      firstCastCrit: 0.50, energyDebuffPerCrit: -0.10, energyDebuffMaxStacks: 5,
      nextUltIgnoreDef: 0.35,
    }
  },

  // 爱蜜莉 迷情掌控: 【花欲盛放】与【红·余香】受击降增减伤及回能.
  {
    skillId: '2104020123', kind: 'emily-rose-bloom',
    requires: [
      '进入【花欲盛放】状态，持续1回合',
      '爱蜜莉每次受到终结技/天极技伤害时，攻击来源每拥有1种【玫瑰】效果，恢复50点能量',
      '【红·余香】每次受到普攻/绝招/终结技/天极技伤害后，降低5%最终伤害加成和5%最终伤害减免，最多降低25%，持续2回合',
    ],
    evidence: '释放天极技后进入【花欲盛放】持续1回合：受终结技/天极技伤害降低20%，抗暴与暴伤减免+20%，受击按攻击来源玫瑰种类每类回50能量；【红·余香】每次受击降5%最终增减伤至多25%',
    reportedEffectTypes: ['energy', 'heal', 'stat-modifier'],
    config: { energy: 50, drRatio: 0.20, critResist: 0.20, critDmgRed: 0.20, redStep: 0.05, redMaxStacks: 5, redRounds: 2 }
  },

  // 爱蜜莉 迷情: 终结技/天极技对持有已跟踪玫瑰种类的目标附加 80%防御*玫瑰种类数 真伤（0种玫瑰时不产生伪伤害，遵守 S12j）.
  {
    skillId: '314020175', kind: 'emily-rose-def-true-damage',
    requires: [
      '爱蜜莉的终结技/天极技对敌方全体附加爱蜜莉80%防御力*敌方拥有玫瑰种类数的真实伤害',
      '【红·余香】',
    ],
    evidence: '爱蜜莉的终结技/天极技对敌方全体附加爱蜜莉80%防御力*敌方拥有玫瑰种类数的真实伤害',
    reportedEffectTypes: ['damage'],
    config: { defRatio: 0.80, redStep: 0.05, redMaxStacks: 5, redRounds: 2 }
  },

  // 伊丽丝 魂归彼岸: 【彼岸花】同步获取敌方20%能量/治疗（非递归，上限2000能量/100%最大生命）+【魂殇】1-5层.
  {
    skillId: '2104030123', kind: 'iris-spider-lily',
    requires: [
      '战斗开始时，立即为敌方添加【彼岸花】',
      '每次获得能量、治疗时，自身将同步获得20%的能量、血量',
      '每回合最高累计获得2000点能量和100%最大生命值的血量',
      '并添加1-5层【魂殇】',
    ],
    evidence: '战斗开始为敌方添加【彼岸花】同步获得20%能量与治疗(每回合上限2000能量与100%最大生命，非递归)；天极技按敌方血量百分比添加1-5层【魂殇】(每层-2%攻防，上限10层，持续2回合)',
    reportedEffectTypes: ['energy', 'heal', 'stat-modifier'],
    config: { ratio: 0.20, energy: 2000, energyCap: 2000, healCapRatio: 1.0, hunshangPerLayer: 0.02, hunshangCap: 10, hunshangRounds: 2 }
  },

  // 莉莉丝 稀有技能: 敌方每移除1层【燃烧】叠加1层余烬，我方攻击时每层回复1%最大生命（常规3次/元素6次）.
  {
    skillId: '6303060111', kind: 'lilith-burn-removal-heal',
    requires: [
      '敌方冒险者每移除1层【燃烧】状态',
      '恢复自身1%最大生命值，每人每回合最多触发3次，元素阵营冒险者最多触发6次',
    ],
    evidence: '敌方冒险者每移除1层【燃烧】状态叠加1层标记；我方攻击拥有该标记目标时每层恢复自身1%最大生命值（每人每回合最多3次，元素阵营最多6次）',
    reportedEffectTypes: ['heal'],
    config: { healRatioPerLayer: 0.01, maxPerRound: 3, elementMaxPerRound: 6 }
  },

  // 圣棺裁决 稀有技能: 首次血量<50%立即终结技 + 终结技降敌暴击/增赎罪之棺受暴 + 队友攻打赎罪之棺回血回能.
  {
    skillId: '6403040106', kind: 'coffin-rare-sanction',
    requires: [
      '自身生命值首次降至50%以下时，立即释放一次终结技',
      '使敌方全体的暴击率和暴击伤害降低20%',
      '为该队友和圣棺裁决恢复5%最大生命值和50点能量',
    ],
    evidence: '自身生命值首次降至50%以下时立即释放一次终结技；释放终结技后敌方全体暴击/暴伤降低20%，【赎罪之棺】目标受暴击/暴伤提升20%持续1回合；队友攻击【赎罪之棺】目标时双方各回复5%最大生命与50能量(每人每回合最多3次)',
    reportedEffectTypes: ['heal', 'energy', 'stat-modifier'],
    config: { hpThreshold: 0.50, critDebuff: 0.20, healRatio: 0.05, energy: 50, maxPerRound: 3 }
  },

  // 命运三姝 命运无章 + 三人成虎: 真实命运层数 + 终结技附加2%*层数最大生命真伤(上限20%) + 敌方阵亡追击无消耗终结技.
  {
    skillId: '2404020123', kind: 'fate-sisters-layer',
    requires: ['真实命运'],
    evidence: '命运三姝释放天极技获得【真实命运】层数',
    reportedEffectTypes: ['stat-modifier'],
    config: { layer: '真实命运', gain: 1, cap: 10 }
  },
  {
    skillId: '344020173', kind: 'fate-sisters-mastery',
    requires: [
      '终结技额外附加2%自身生命上限',
      '最多20%',
      '敌方冒险者死亡时，命运三姝将立即释放一次无消耗的终结技，每回合最多触发1次',
    ],
    evidence: '终结技额外附加2%自身生命上限*真实命运层数的真实伤害(最多20%)；敌方冒险者死亡时立即释放一次无消耗终结技(每回合最多1次)',
    reportedEffectTypes: ['damage', 'stat-modifier'],
    config: { layer: '真实命运', perLayerHpRatio: 0.02, maxHpRatio: 0.20, maxPerRound: 1 }
  },

  // 奈奈子 本源感知: 【迪迪】在场时每5次【绯梦惊雷】触发【流星火雨】1500%攻击无视护盾均摊生命流失.
  {
    skillId: '354060171', kind: 'nanako-meteor-rain',
    requires: [
      '迪迪在场时，每5次【绯梦惊雷】触发1次【流星火雨】',
      '对敌方造成攻击1500%无视护盾的生命流失，由敌方群体共同承担',
    ],
    evidence: '迪迪在场时，每5次【绯梦惊雷】触发1次【流星火雨】：对敌方造成攻击1500%无视护盾的生命流失，由敌方群体共同承担，每回合限制触发5次',
    reportedEffectTypes: ['damage'],
    config: { triggerEvery: 5, attackRatio: 15, maxPerRound: 5 }
  },
  ...BATCH_A_RULES,
  ...BATCH_B_RULES,
  ...BATCH_C_RULES,
  ...BATCH_D_RULES,
];

export function setProprietarySkillRules(rules) {
  PROPRIETARY_SKILL_RULES = rules;
}

export function skillDescription(skill) {
  return String(skill?.description ?? '');
}

export function matchesDescription(skill, fragments) {
  if (!Array.isArray(fragments) || !fragments.length) return true;
  const text = skillDescription(skill);
  return fragments.every(fragment => (fragment instanceof RegExp ? fragment.test(text) : text.includes(fragment)));
}

export function isDeitySkill(skill) {
  return isTianjiAbility(skill?.id);
}

/** Described 天极值 price of a 天极技, or null when the row does not state one. */
export function tianjiCostFor(skill) {
  const match = skillDescription(skill).match(/消耗\s*(\d+)\s*点天极值/);
  if (!match) return null;
  const cost = Number(match[1]);
  return Number.isSafeInteger(cost) && cost > 0 ? cost : null;
}

export function proprietaryRulesFor(skills = []) {
  const active = [];
  for (const skill of skills) {
    if (skill?.status === 'MetadataOnly') continue;
    const id = String(skill?.id);
    for (const rule of PROPRIETARY_SKILL_RULES) {
      // Rules with a skillId bind one catalog row; rules without one express a
      // description pattern shared by many rows (e.g. the 天极值 clauses).
      if (rule.skillId !== undefined && String(rule.skillId) !== id) continue;
      if (!matchesDescription(skill, rule.requires)) continue;
      active.push({ rule, skill });
    }
  }
  return active;
}

function livingEnemiesOf(unit, state) {
  return (state?.allUnits ?? []).filter(candidate => candidate.alive && candidate.team !== unit.team);
}

function livingAlliesOf(unit, state) {
  return (state?.allUnits ?? []).filter(candidate => candidate.alive && candidate.team === unit.team);
}

/** Add a permanent stat modifier without going through the effect pipeline. */
function applyPermanentStat(unit, { statType, magnitude, sourceSkill }) {
  unit.buffs = unit.buffs ?? [];
  const entry = {
    statType,
    magnitude,
    stacks: 1,
    stacksAdditive: true,
    source: unit.id,
    sourceSkill,
    durationType: 'permanent',
    remainingRounds: 0,
    unique: true,
    refresh: true,
  };
  const existing = unit.buffs.find(item => item.statType === statType && item.sourceSkill === sourceSkill);
  if (existing) Object.assign(existing, entry);
  else unit.buffs.push(entry);
}

/**
 * Leave handling shared by the first and any later 【迪迪】 summon: the mastery
 * that grants the resummon also grants the per-leave attack bonus.
 */
function summonLeft(owner) {
  const policy = owner?.proprietary?.summonPolicy;
  if (!policy) return null;
  const result = { attackBonus: 0, resummoned: false };
  if (policy.attackBonusPerLeave > 0) {
    applyPermanentStat(owner, {
      statType: 'attack-percent', magnitude: policy.attackBonusPerLeave, sourceSkill: policy.attackBonusSkill ?? 'summon-leave'
    });
    result.attackBonus = policy.attackBonusPerLeave;
  }
  for (const fn of policy.onLeaveHooks ?? []) {
    if (typeof fn === 'function') fn(owner, result);
  }
  if (policy.resummonTimes > 0 && policy.resummoned < policy.resummonTimes) {
    policy.resummoned += 1;
    summonGuard(owner, {
      id: owner.id * 1000 + 100 + policy.resummoned,
      name: policy.name,
      hpRatio: policy.hpRatio,
      absorbLimitRatio: policy.absorbLimitRatio,
      rounds: policy.rounds,
      onLeave: () => summonLeft(owner),
    });
    result.resummoned = true;
  }
  return result;
}

function emitProprietary(events, payload) {
  if (Array.isArray(events)) events.push(payload);
}

/** Add named layers to one unit and emit the observable layer event. */
function gainNamedLayers(events, unit, def, count, reason) {
  if (!unit || !def || !(count > 0)) return 0;
  const before = layerValue(unit, def.name);
  const after = addLayer(unit, def.name, count, { max: def.cap ?? null, perLayer: def.perLayer });
  const delta = after - before;
  if (delta > 0) {
    emitProprietary(events, {
      kind: PROPRIETARY_EVENT_KINDS.LAYER, aimId: unit.id, name: def.name,
      value: after, delta, reason,
    });
  }
  return delta;
}

/** Heal one unit and emit the same shape the effect pipeline reports. */
function healNamedUnit(events, unit, amount, sourceId, actionId = 0) {
  if (!unit?.alive || !(amount > 0)) return 0;
  const oldHp = Math.max(0, Number(unit.hp) || 0);
  const newHp = Math.min(unit.maxHp, oldHp + Math.floor(amount));
  const actualHeal = newHp - oldHp;
  if (actualHeal <= 0) return 0;
  unit.hp = newHp;
  unit.healsReceived = (Number(unit.healsReceived) || 0) + actualHeal;
  emitProprietary(events, {
    kind: 'effect', id: actionId, type: 'heal', actor: sourceId, target: unit.id,
    value: actualHeal, actualHeal, oldHp, newHp, overheal: false,
  });
  return actualHeal;
}

/** Change energy for one unit and emit the same event shape as an energy effect. */
function adjustEnergyNamed(events, unit, { energyType, magnitude, sourceId, actionId = 0, reason }) {
  if (!unit?.alive || !(Number(magnitude) > 0)) return 0;
  if (energyType === 'gain' && !canGainEnergy(unit)) return 0;
  const oldEnergy = Math.max(0, Number(unit.energy) || 0);
  const delta = Number(magnitude);
  const newEnergy = energyType === 'gain'
    ? Math.min(1000, oldEnergy + delta)
    : Math.max(0, oldEnergy - delta);
  unit.energy = newEnergy;
  emitProprietary(events, {
    kind: 'effect', id: actionId, type: 'energy', actor: sourceId, target: unit.id,
    energyType, magnitude: delta, oldEnergy, newEnergy, reason,
  });
  return Math.abs(newEnergy - oldEnergy);
}

/**
 * Apply a status through the same executor used by catalog effects, project the
 * resulting buff change, and notify global status-reactive rules. Proprietary
 * hooks use this instead of mutating buff arrays directly so the internal state
 * and the client report cannot diverge.
 */
function applyNamedStatus(events, state, actor, target, {
  statusType, rounds, actionId, sourceSkill, reason,
}) {
  if (!actor || !target?.alive || !statusType) return null;
  const executor = new EffectExecutor(state);
  const duration = { durationType: 'timed', rounds: Math.max(1, Number(rounds) || 1) };
  const result = executor.executeStatus({
    statusType, stacks: 1, maxStacks: 1, unique: true, duration, sourceSkill,
  }, actor, target);
  if (!result) return null;
  result.sourceSkill = sourceSkill;
  emitProprietary(events, {
    ...result, kind: 'effect', id: actionId, reason,
  });

  const tid = provenBuffTid(statusType);
  const layers = Math.max(0, Math.floor(Number(result.stacksDelta ?? result.stacks) || 0));
  if (tid && layers > 0) {
    emitProprietary(events, {
      kind: 'buff-change', id: actionId,
      buffs: [{
        aimId: target.id,
        tid,
        overlay: layers,
        sign: BUFF_SIGN.ADD,
        casterId: actor.id,
        changeReason: BUFF_CHANGE_REASON.NONE,
        abilityId: Number(sourceSkill) || 0,
      }],
    });
  }

  runHooks(state, PROPRIETARY_HOOKS.STATUS_APPLIED, {
    actor, target, statusType, actionId, sourceSkill, result, reason,
  }, events);
  return result;
}

function debuffLayerCount(unit) {
  return (unit?.debuffs ?? []).reduce((total, debuff) =>
    total + Math.max(1, Math.floor(Number(debuff?.stacks) || 1)), 0);
}

/** Add a stat modifier whose lifetime is expressed in rounds. */
function applyTimedStat(unit, { statType, magnitude, rounds, sourceSkill = null, state = null }) {
  unit.buffs = unit.buffs ?? [];
  const entry = {
    statType,
    magnitude: Number(magnitude) || 0,
    stacks: 1,
    stacksAdditive: true,
    source: unit.id,
    sourceSkill,
    durationType: 'timed',
    remainingRounds: Math.max(0, Math.floor(Number(rounds) || 0)),
    appliedRound: Number(state?.round) || null,
  };
  const existing = unit.buffs.find(item => item.statType === statType
    && item.sourceSkill === sourceSkill && item.durationType === 'timed');
  if (existing) {
    existing.magnitude = entry.magnitude;
    existing.remainingRounds = Math.max(Number(existing.remainingRounds) || 0, entry.remainingRounds);
    existing.appliedRound = entry.appliedRound;
  } else {
    unit.buffs.push(entry);
  }
}

const HANDLERS = Object.freeze({
  'kill-follow-up': ({ unit, skill, rule }) => {
    if (unit.activeAbilityId !== Number(skill.id)) return null;
    const { multiplier, limit } = rule.config;
    const unlimited = unit.skills.some(candidate => String(candidate.id) === '6202060112'
      && matchesDescription(candidate, ['终结技追击次数从2次调整为无限']));
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      const used = payload?.skill;
      if (payload?.actor?.id !== owner.id || payload.actionType !== 'ultimate' || used?.id !== skill.id) return false;
      const remaining = used.killFollowUp?.remaining ?? (unlimited ? Infinity : limit);
      if (remaining <= 0) return false;
      const defeated = (state.actionContext?.primaryResults ?? []).filter(result => result.type === 'damage'
        && result.actor === owner.id && result.oldHp > 0 && result.newHp === 0).map(result => result.target);
      if (!defeated.length) return false;
      const excluded = new Set([...(used.killFollowUp?.excluded ?? []), ...defeated]);
      if (!livingEnemiesOf(owner, state).some(target => !excluded.has(target.id))) return false;
      return {
        kind: 'extra-action', action: 'ultimate', actorId: owner.id, reason: 'kill-follow-up',
        skill: {
          ...skill,
          killFollowUp: { remaining: remaining - 1, excluded },
          implementation: {
            ...skill.implementation,
            effects: skill.implementation.effects.map(definition => ({
              ...definition,
              target: { ...definition.target, filter: target => !excluded.has(target.id) },
              effect: { ...definition.effect, multiplier }
            }))
          }
        }
      };
    });
    return { limit: unlimited ? null : limit, multiplier };
  },

  'super-hp': ({ unit, rule, events }) => {
    const amount = Math.max(1, Math.floor(unit.maxHp * Number(rule.config.ratio)));
    addSuperHp(unit, amount, { events, reason: 'super-life' });
    return { ratio: rule.config.ratio, value: amount };
  },

  'summon-guard': ({ unit, rule }) => {
    const config = rule.config;
    unit.proprietary.summonPolicy = {
      name: '迪迪',
      hpRatio: config.hpRatio,
      absorbLimitRatio: config.absorbLimitRatio,
      rounds: config.rounds,
      resummonTimes: 0,
      resummoned: 0,
      attackBonusPerLeave: 0,
      attackBonusSkill: null,
    };
    const summon = summonGuard(unit, {
      id: unit.id * 1000 + 1,
      name: '迪迪',
      hpRatio: config.hpRatio,
      absorbLimitRatio: config.absorbLimitRatio,
      rounds: config.rounds,
      onLeave: () => summonLeft(unit),
    });
    return { name: summon.name, maxHp: summon.maxHp, absorbLimit: summon.absorbLimit, rounds: config.rounds };
  },

  'summon-resummon': ({ unit, skill, rule }) => {
    const policy = unit.proprietary.summonPolicy;
    if (!policy) {
      unit.proprietary.warnings.push('summon-policy-missing:' + String(skill.id));
      return null;
    }
    policy.resummonTimes = Number(rule.config.resummonTimes) || 0;
    policy.attackBonusPerLeave = Number(rule.config.attackBonusPerLeave) || 0;
    policy.attackBonusSkill = String(skill.id);
    return { resummonTimes: policy.resummonTimes, attackBonusPerLeave: policy.attackBonusPerLeave };
  },

  'shield-destroy': ({ unit, skill, rule }) => {
    const config = rule.config;
    if (config.mode !== 'hook') return { mode: 'skill', ratio: config.ratio, scope: config.scope };
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (actor, payload, state) => {
      // runHooks hands every hook its own owner as the first argument, so the
      // "自身释放" guards must read the acting unit from the payload.
      if (payload?.actor?.id !== unit.id) return false;
      if (config.on === 'ultimate' && payload?.actionType !== 'ultimate') return false;
      const enemies = livingEnemiesOf(actor, state);
      if (!enemies.length) return false;
      let scope = enemies;
      if (config.scope === 'target') {
        const actionTargets = typeof payload?.resolveTargets === 'function' ? payload.resolveTargets() : [];
        const chosen = actionTargets.filter(target => target.team !== actor.team && target.alive);
        scope = chosen.length ? chosen : enemies.slice(0, 1);
      }
      let removed = 0;
      const detail = [];
      for (const target of scope) {
        const amount = destroyShield(target, config.ratio, {
          sourceId: actor.id, events: state.events, actionId: state.currentActionId ?? 0,
        });
        if (amount > 0) detail.push({ aimId: target.id, removed: amount, shield: target.shield });
        removed += amount;
      }
      if (removed > 0 && config.distributeToAllies) {
        const allies = livingAlliesOf(actor, state);
        const share = Math.floor(removed / Math.max(1, allies.length));
        for (const ally of allies) ally.shield = Math.max(0, Number(ally.shield) || 0) + share;
      }
      return removed > 0 ? { removed, detail } : false;
    }, { maxPerRound: config.maxPerRound ?? null });
    return { mode: 'hook', ratio: config.ratio, scope: config.scope, maxPerRound: config.maxPerRound ?? null };
  },

  'damage-cap': ({ rule }) => ({ ...rule.config }),

  'tianji-gain': ({ unit, rule }) => {
    const amount = Number(rule.config.amount) || 1;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (actor, payload, state) => {
      // "每回合…行动后额外获得1点": one gain per round, and free follow-up
      // actions do not feed it again.
      if (payload?.extra) return false;
      if (payload?.actor?.id !== unit.id) return false;
      gainTianji(actor, amount, { events: state?.events, reason: 'mastery-action' });
      return null;
    }, { oncePerRound: true });
    return { amount };
  },

  'tianji-drain': ({ unit, rule }) => {
    const amount = Number(rule.config.amount) || 1;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (actor, payload, state) => {
      if (payload?.actionType !== 'ultimate') return false;
      if (payload?.actor?.id !== unit.id) return false;
      const enemies = livingEnemiesOf(actor, state);
      if (!enemies.length) return false;
      const random = typeof state.random === 'function' ? state.random() : 0.5;
      const index = Math.min(enemies.length - 1, Math.floor(random * enemies.length));
      drainTianji(enemies[index], amount, {
        events: state?.events, reason: 'ultimate-drain', sourceId: actor.id
      });
      return null;
    }, { oncePerRound: true });
    return { amount };
  },

  'clear-resource': ({ rule }) => ({ ...rule.config }),

  'no-kill-energy': ({ unit, skill, rule }) => {
    const config = rule.config;
    const killedActions = unit.proprietary.killedActions
      ?? (unit.proprietary.killedActions = new Set());
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
      if (payload?.killer?.id !== owner.id) return false;
      if (Number(payload.actionId) !== Number(state?.currentActionId)) return false;
      killedActions.add(Number(payload.actionId));
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id) return false;
      if (payload?.extra) return false;
      if (payload?.actionType !== config.actionType) return false;
      if (String(payload?.skill?.id ?? '') !== String(skill.id)) return false;
      const actionId = Number(payload.actionId);
      const hadKill = killedActions.delete(actionId);
      if (hadKill) return false;
      for (const ally of livingAlliesOf(owner, state)) {
        adjustEnergyNamed(state?.events, ally, {
          energyType: 'gain', magnitude: Number(config.amount),
          sourceId: owner.id, actionId, reason: 'no-kill-energy',
        });
      }
      return null;
    }, {});
    return { amount: config.amount, actionType: config.actionType };
  },

  'control-outcome': ({ unit, skill, rule }) => {
    const config = rule.config;
    let pending = null;
    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload) => {
      if (payload?.actor?.id !== owner.id) return false;
      if (String(payload?.skill?.id ?? '') !== String(skill.id)) return false;
      const targets = typeof payload.resolveTargets === 'function' ? payload.resolveTargets() : [];
      if (!targets.length) return false;
      pending = { actionId: Number(payload.actionId), targets };
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      const actionId = Number(payload?.actionId);
      if (!pending || pending.actionId !== actionId) return false;
      if (payload?.actor?.id !== owner.id) return false;
      if (String(payload?.skill?.id ?? '') !== String(skill.id)) return false;
      const targets = pending.targets;
      pending = null;
      let resolved = false;
      for (const target of targets) {
        if (!target?.alive) continue;
        const success = (typeof state.random === 'function' ? state.random() : 0.5)
          < Number(config.chance);
        const statusType = success ? config.successStatus : config.failureStatus;
        const applied = applyNamedStatus(state?.events, state, owner, target, {
          statusType, rounds: Number(config.rounds), actionId, sourceSkill: String(skill.id),
          reason: success ? 'freeze-success' : 'freeze-failure-silence',
        });
        if (!applied) continue;
        resolved = true;
        if (success) {
          adjustEnergyNamed(state?.events, owner, {
            energyType: 'gain', magnitude: Number(config.successEnergy),
            sourceId: owner.id, actionId, reason: 'freeze-success-energy',
          });
        }
      }
      return resolved ? null : false;
    }, {});
    return {
      chance: config.chance, successStatus: config.successStatus,
      failureStatus: config.failureStatus, successEnergy: config.successEnergy,
      rounds: config.rounds, sourceSkill: String(skill.id),
    };
  },

  'control-feedback': ({ unit, skill, rule }) => {
    const config = rule.config;
    const controls = new Set(config.controlTypes ?? CONTROL_STATUS_TYPES);
    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload, state) => {
      if (!owner.alive) return false;
      const actor = payload?.actor;
      const target = payload?.target;
      if (!actor || !target) return false;
      if (actor.team !== owner.team || actor.id === owner.id) return false;
      if (target.team === owner.team) return false;
      if (!controls.has(payload?.statusType)) return false;
      adjustEnergyNamed(state?.events, owner, {
        energyType: 'gain', magnitude: Number(config.energy), sourceId: actor.id,
        actionId: payload.actionId ?? state?.currentActionId ?? 0,
        reason: 'control-ally-energy',
      });
      return null;
    }, { maxPerRound: Number(config.maxPerRound) });
    return {
      energy: config.energy, maxPerRound: config.maxPerRound,
      controlTypes: [...controls], sourceSkill: String(skill.id),
    };
  },

  'debuff-threshold-reward': ({ unit, skill, rule }) => {
    const config = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id) return false;
      if (!payload?.target?.alive) return false;
      const layers = debuffLayerCount(payload.target);
      if (layers < Number(config.debuffThreshold)) return false;
      healNamedUnit(state?.events, owner, owner.maxHp * Number(config.healRatio), owner.id,
        payload.actionId ?? state?.currentActionId ?? 0);
      if (layers >= Number(config.energyThreshold)) {
        adjustEnergyNamed(state?.events, owner, {
          energyType: 'gain', magnitude: Number(config.energy),
          sourceId: owner.id, actionId: payload.actionId ?? state?.currentActionId ?? 0,
          reason: 'debuff-threshold-energy',
        });
      }
      return null;
    }, { maxPerRound: Number(config.maxPerRound) });
    return {
      debuffThreshold: config.debuffThreshold, healRatio: config.healRatio,
      energyThreshold: config.energyThreshold, energy: config.energy,
      maxPerRound: config.maxPerRound, sourceSkill: String(skill.id),
    };
  },

  'revive-full': ({ unit, skill, rule }) => {
    const config = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, state) => {
      if (payload?.unit?.id !== owner.id) return false;
      owner.alive = true;
      owner.hp = Math.max(1, Math.floor(owner.maxHp * Number(config.hpRatio)));
      owner.energy = Math.min(1000, Number(config.energy) || 0);
      clearShield(owner);
      owner.deadThisAction = false;
      const actionId = payload?.actionId ?? state?.currentActionId ?? 0;
      emitProprietary(state?.events, {
        kind: 'revive', id: actionId, aimId: owner.id, hp: owner.hp,
        energy: owner.energy, reason: 'revive-full',
      });
      for (const stat of config.stats ?? []) {
        applyPermanentStat(owner, {
          statType: stat.statType, magnitude: stat.magnitude, sourceSkill: String(skill.id),
        });
        emitProprietary(state?.events, {
          kind: 'effect', id: actionId, type: 'stat-modifier',
          actor: owner.id, target: owner.id, statType: stat.statType,
          magnitude: stat.magnitude, durationType: 'permanent', reason: 'after-revive',
        });
      }
      return null;
    }, { oncePerBattle: true });
    return { hpRatio: config.hpRatio, energy: config.energy, stats: config.stats };
  },

  'layer-threshold-energy': ({ unit, skill, rule }) => {
    const config = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.actor?.id !== owner.id || payload?.extra) return false;
      if (payload?.actionType !== 'tianji') return false;
      if (String(payload?.skill?.id ?? '') !== String(skill.id)) return false;
      const before = layerValue(owner, config.layer);
      if (before <= 0) return false;
      if (before >= Number(config.threshold)) {
        adjustEnergyNamed(state?.events, owner, {
          energyType: 'gain', magnitude: Number(config.energy),
          sourceId: owner.id, actionId: payload.actionId ?? state?.currentActionId ?? 0,
          reason: 'moonlight-threshold-energy',
        });
      }
      const removed = consumeLayers(owner, config.layer, before);
      if (removed > 0) {
        emitProprietary(state?.events, {
          kind: PROPRIETARY_EVENT_KINDS.LAYER, id: payload.actionId ?? state?.currentActionId ?? 0,
          aimId: owner.id, name: config.layer, value: layerValue(owner, config.layer),
          delta: -removed, reason: 'tianji-end-consume',
        });
      }
      return null;
    }, {});
    return { layer: config.layer, threshold: config.threshold, energy: config.energy };
  },

  'domain': ({ unit, skill, rule }) => {
    const config = rule.config;
    const layerConfig = config.layers ?? null;
    const layerDef = layerConfig ? { name: layerConfig.name } : null;
    const openedBy = state => activeDomains(state, config.name)
      .find(domain => domain.ownerId === unit.id) ?? null;

    // The field opens after the cast resolves: the description deals damage
    // first and only then opens the domain, so its opening buffs never boost
    // the cast that created it.
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
      if (payload?.extra) return false;
      if (payload?.actor?.id !== unit.id) return false;
      if (String(payload?.skill?.id ?? '') !== String(skill.id)) return false;
      const existing = openedBy(state);
      if (existing) existing.roundsRemaining = Math.max(existing.roundsRemaining, Number(config.rounds));
      else openDomain(state, { name: config.name, ownerId: unit.id, team: unit.team, rounds: Number(config.rounds) });
      emitProprietary(state?.events, {
        kind: PROPRIETARY_EVENT_KINDS.DOMAIN, aimId: unit.id, name: config.name,
        rounds: Number(config.rounds), delta: 1, reason: 'cast',
      });
      for (const ally of livingAlliesOf(unit, state)) {
        healNamedUnit(state?.events, ally, ally.maxHp * Number(config.healRatio), unit.id,
          state?.currentActionId ?? 0);
        for (const stat of config.allyStats ?? []) {
          applyTimedStat(ally, {
            statType: stat.statType, magnitude: stat.magnitude,
            rounds: Number(config.rounds), sourceSkill: String(skill.id), state,
          });
          emitProprietary(state?.events, {
            kind: 'effect', type: 'stat-modifier', id: state?.currentActionId ?? 0,
            actor: unit.id, target: ally.id, statType: stat.statType,
            magnitude: stat.magnitude, duration: Number(config.rounds),
            remainingRounds: Number(config.rounds), reason: 'domain-opening',
          });
        }
      }
      if (config.guard?.healRatio > 0) {
        const throughRound = Number(state?.round) + Math.max(1, Number(config.guard.rounds) || 1) - 1;
        for (const ally of livingAlliesOf(unit, state)) {
          const guards = ally.proprietary.actionHeals
            ?? (ally.proprietary.actionHeals = []);
          const existing = guards.find(entry => entry.name === config.guard.name
            && String(entry.sourceSkill) === String(skill.id));
          if (existing) {
            existing.healRatio = Number(config.guard.healRatio);
            existing.throughRound = Math.max(existing.throughRound, throughRound);
          } else {
            guards.push({
              name: config.guard.name, healRatio: Number(config.guard.healRatio),
              throughRound, sourceSkill: String(skill.id),
            });
          }
        }
      }
      return null;
    }, {});

    if (layerConfig) {
      // "领域内所有友方冒险者每回合开始时额外获得1层【魔能】"
      registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, state) => {
        if (!openedBy(state)) return false;
        for (const ally of livingAlliesOf(unit, state)) {
          gainNamedLayers(state?.events, ally, layerDef, Number(layerConfig.roundStart), 'domain-round-start');
        }
        return null;
      }, {});

      // "每次普攻/绝招时额外获得1层" plus the extra layer on the round's first
      // ultimate. 绝招 is the ultimate action in this catalog, which is also what
      // makes "每回合首次释放终结技时额外获得1层" an additional layer.
      registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
        if (!openedBy(state)) return false;
        const acting = payload?.actor;
        if (!acting || acting.team !== unit.team) return false;
        if (payload.actionType !== 'attack' && payload.actionType !== 'ultimate') return false;
        let count = Number(layerConfig.action) || 0;
        if (payload.actionType === 'ultimate') {
          const key = 'domain:' + config.name + ':first-ultimate';
          const round = Number(state?.round);
          if (Number(unit.proprietary.counters.get(key)) !== round) {
            unit.proprietary.counters.set(key, round);
            count += Number(layerConfig.firstUltimate) || 0;
          }
        }
        for (const ally of livingAlliesOf(unit, state)) {
          gainNamedLayers(state?.events, ally, layerDef, count, 'domain-action');
        }
        return null;
      }, {});
    }

    // Domain-wide energy changes are action-triggered. They run after every
    // normal/ultimate action by either team, while the opening cast does not
    // trigger its own field because the domain is created at that cast's end.
    if (Number(config.energyGain) > 0 || Number(config.energyLoss) > 0) {
      registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
        if (!openedBy(state)) return false;
        if (payload?.extra) return false;
        if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
        for (const ally of livingAlliesOf(unit, state)) {
          adjustEnergyNamed(state?.events, ally, {
            energyType: 'gain', magnitude: Number(config.energyGain),
            sourceId: unit.id, actionId: state?.currentActionId ?? 0,
            reason: 'domain-action-energy',
          });
        }
        for (const enemy of livingEnemiesOf(unit, state)) {
          adjustEnergyNamed(state?.events, enemy, {
            energyType: 'loss', magnitude: Number(config.energyLoss),
            sourceId: unit.id, actionId: state?.currentActionId ?? 0,
            reason: 'domain-action-energy',
          });
        }
        return null;
      }, {});
    }

    if (config.guard?.healRatio > 0) {
      registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, state) => {
        if (payload?.extra) return false;
        if (payload?.actionType !== 'attack' && payload?.actionType !== 'ultimate') return false;
        const round = Number(state?.round) || 0;
        // Expire stale entries for every ally, but only the ally that actually
        // took this action receives the post-action 狐佑 heal.
        for (const ally of livingAlliesOf(unit, state)) {
          const guards = ally.proprietary.actionHeals ?? [];
          ally.proprietary.actionHeals = guards.filter(entry => Number(entry.throughRound) >= round);
        }
        const actor = payload?.actor;
        if (!actor || actor.team !== unit.team || !actor.alive) return false;
        let healed = 0;
        for (const guard of actor.proprietary?.actionHeals ?? []) {
          healed += healNamedUnit(state?.events, actor, actor.maxHp * Number(guard.healRatio),
            unit.id, payload.actionId ?? state?.currentActionId ?? 0);
        }
        return healed >= 0 ? null : false;
      }, {});
    }

    if (layerConfig) {
      // "每次受到普攻/绝招/终结技/天极技伤害时额外获得1层"
      registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, state) => {
        if (!openedBy(state)) return false;
        const target = payload?.target;
        if (!target?.alive || target.team !== unit.team) return false;
        if (!['attack', 'ultimate', 'tianji'].includes(payload?.actionType)) return false;
        gainNamedLayers(state?.events, target, layerDef, Number(layerConfig.damageTaken), 'domain-damage-taken');
        return null;
      }, {});
    }

    return { name: config.name, rounds: Number(config.rounds) };
  },

  'layer': ({ unit, skill, rule, state, events }) => {
    const config = rule.config;
    const defs = unit.proprietary.layerDefs;
    const def = defs.get(config.name) ?? { name: config.name };
    if (config.cap !== undefined) def.cap = Math.max(Number(def.cap ?? 0), Number(config.cap));
    if (Array.isArray(config.perLayer)) def.perLayer = config.perLayer;
    if (config.opening !== undefined) def.opening = (def.opening ?? 0) + Number(config.opening);
    if (config.perDeath !== undefined) def.perDeath = (def.perDeath ?? 0) + Number(config.perDeath);
    if (config.deathShieldRatio !== undefined) def.deathShieldRatio = Number(config.deathShieldRatio);
    defs.set(config.name, def);

    if (def.opening > 0 && !def.opened) {
      def.opened = true;
      gainNamedLayers(events, unit, def, def.opening, 'layer-opening');
      if (Array.isArray(def.perLayer)) {
        unit.proprietary.layerStats.set(def.name, def.perLayer);
      }
    }
    if (Array.isArray(def.perLayer)) unit.proprietary.layerStats.set(def.name, def.perLayer);

    if (def.perDeath > 0 && !def.deathHook) {
      def.deathHook = true;
      const seen = unit.proprietary.deathsSeen ?? (unit.proprietary.deathsSeen = new Set());
      registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
        const dead = payload?.unit;
        if (!dead || seen.has(dead.id)) return false;
        seen.add(dead.id);
        gainNamedLayers(hookState?.events, owner, def, def.perDeath, 'layer-death');
        if (def.deathShieldRatio > 0) {
          const amount = Math.floor(owner.maxHp * def.deathShieldRatio);
          if (amount > 0) {
            owner.shield = Math.max(0, Number(owner.shield) || 0) + amount;
            emitProprietary(hookState?.events, {
              kind: 'shield', id: hookState?.currentActionId ?? 0, aimId: owner.id,
              shield: owner.shield, reason: 'layer-death',
            });
          }
        }
        return null;
      }, {});
    }
    return { name: config.name, cap: def.cap ?? null };
  },

  'extra-action': ({ unit, skill, rule }) => {
    const config = rule.config;
    const request = (actor, payload) => ({
      kind: 'extra-action',
      actorId: actor.id,
      action: config.sameAction ? (payload?.actionType ?? 'attack') : (config.action ?? 'attack'),
      reason: String(skill.id),
      before: config.destroyShieldRatio
        ? (owner, state, events) => {
          for (const enemy of livingEnemiesOf(owner, state)) {
            destroyShield(enemy, config.destroyShieldRatio, {
              sourceId: owner.id, events, actionId: state.currentActionId ?? 0,
            });
          }
        }
        : null,
    });
    if (config.trigger === 'action-end') {
      registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (actor, payload, state) => {
        if (payload?.extra) return false;
        if (payload?.actor?.id !== unit.id) return false;
        if (config.round && Number(state.round) !== Number(config.round)) return false;
        return request(actor, payload);
      }, { oncePerBattle: config.oncePerBattle === true, maxPerRound: config.maxPerRound ?? 1 });
    } else if (config.trigger === 'enemy-death') {
      registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (actor, payload) => {
        const dead = payload?.unit;
        if (!dead || dead.team === actor.team) return false;
        return request(actor, payload);
      }, { maxPerRound: config.maxPerRound ?? 1 });
    } else if (config.trigger === 'hit-by-ultimate') {
      registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (actor, payload) => {
        if (payload?.target?.id !== actor.id) return false;
        if (payload?.actor?.team === actor.team) return false;
        if (payload?.actionType !== 'ultimate') return false;
        return request(actor, payload);
      }, { maxPerRound: config.maxPerRound ?? 1 });
    }
    return { trigger: config.trigger, action: config.action ?? null };
  },

  'kill-follow-up-unlimited': () => ({ unlimited: true }),

  'moonlight-cast-bonuses': ({ unit, skill, rule }) => {
    const { layer, critThreshold, dmgThreshold, critDmgThreshold, bonus } = rule.config;
    const sourceSkill = String(skill.id);
    const passive = unit.passiveModifiers ?? (unit.passiveModifiers = []);
    passive.push(
      { statType: STAT_TYPES.CRIT_RATE, actionType: 'tianji', magnitude: bonus, source: unit.id, sourceSkill, statCondition: () => (layerValue(unit, layer) >= critThreshold ? 1 : 0) },
      { statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'tianji', magnitude: bonus, source: unit.id, sourceSkill, statCondition: () => (layerValue(unit, layer) >= dmgThreshold ? 1 : 0) },
      { statType: STAT_TYPES.CRIT_DAMAGE, actionType: 'tianji', magnitude: bonus, source: unit.id, sourceSkill, statCondition: () => (layerValue(unit, layer) >= critDmgThreshold ? 1 : 0) },
    );
    return { layer, critThreshold, dmgThreshold, critDmgThreshold, bonus };
  },

  'yeli-snake-aura': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let firstTianjiRound = 0;
    let roundEnergyGained = 0;
    let dodgeIgnoreStacks = 0;
    const consecutiveHits = new Map();
    const guaranteedGrantsThisRound = new Map();
    const dodgeHealsThisRound = new Map();

    // First Tianji each round +50% crit rate; round dodge ignore-defense stacks up to 100%.
    (unit.passiveModifiers ??= []).push(
      {
        statType: STAT_TYPES.CRIT_RATE, actionType: 'tianji', magnitude: cfg.firstCastCrit,
        source: unit.id, sourceSkill: `${sourceSkill}:first-crit`,
        statCondition: () => (Number(state.round) !== firstTianjiRound ? 1 : 0),
      },
      {
        statType: STAT_TYPES.IGNORE_DEFENSE, magnitude: cfg.ignoreDefPerDodge,
        source: unit.id, sourceSkill: `${sourceSkill}:dodge-ignore`,
        statCondition: () => (unit.alive ? dodgeIgnoreStacks : 0),
      }
    );

    // 【虚像蛇影】 aura: +35% evasion for all allies while 夜璃 is alive.
    for (const ally of (state?.allUnits ?? []).filter(u => u.team === unit.team)) {
      (ally.passiveModifiers ??= []).push({
        statType: STAT_TYPES.EVASION, magnitude: cfg.evasion,
        source: unit.id, sourceSkill: `${sourceSkill}:snake-aura`,
        statCondition: () => (unit.alive ? 1 : 0),
      });
    }

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, () => {
      roundEnergyGained = 0;
      dodgeIgnoreStacks = 0;
      guaranteedGrantsThisRound.clear();
      dodgeHealsThisRound.clear();
      return false;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, () => {
      dodgeIgnoreStacks = 0;
      return false;
    }, {});

    // Track 2 consecutive non-dodged hits per ally => next hit guaranteed dodge (max 5/round).
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      if (!owner.alive) return false;
      const target = payload?.target;
      if (!target?.alive || target.team !== owner.team) return false;
      const count = (consecutiveHits.get(target.id) || 0) + 1;
      if (count >= 2) {
        consecutiveHits.set(target.id, 0);
        const granted = guaranteedGrantsThisRound.get(target.id) || 0;
        if (granted < cfg.maxPerRound) {
          guaranteedGrantsThisRound.set(target.id, granted + 1);
          const prop = proprietaryOf(target);
          prop.guaranteedDodge = (Number(prop.guaranteedDodge) || 0) + 1;
        }
      } else {
        consecutiveHits.set(target.id, count);
      }
      return null;
    }, {});

    // On ally dodge: heal 15% maxHp (overflow -> shield, max 5/round); 夜璃 +250 energy (cap 2500/round) & +10% ignore-def (cap 100%).
    registerHook(unit, PROPRIETARY_HOOKS.DODGE, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      const target = payload?.target;
      if (!target?.alive || target.team !== owner.team) return false;
      consecutiveHits.set(target.id, 0);
      const actionId = payload.actionId ?? hookState?.currentActionId ?? 0;
      const healsUsed = dodgeHealsThisRound.get(target.id) || 0;
      if (healsUsed < cfg.maxPerRound) {
        dodgeHealsThisRound.set(target.id, healsUsed + 1);
        const rawHeal = Math.floor(effectiveMaxHp(target) * cfg.healRatio);
        const actual = healNamedUnit(hookState?.events, target, rawHeal, owner.id, actionId);
        const overflow = Math.max(0, rawHeal - actual);
        if (overflow > 0) {
          addShield(target, overflow);
          emitProprietary(hookState?.events, {
            kind: 'shield', id: actionId, aimId: target.id, shield: target.shield, reason: 'yeli-dodge-overflow-shield',
          });
        }
      }
      if (roundEnergyGained < cfg.energyCap) {
        const gain = Math.min(cfg.energy, cfg.energyCap - roundEnergyGained);
        roundEnergyGained += gain;
        adjustEnergyNamed(hookState?.events, owner, {
          energyType: 'gain', magnitude: gain, sourceId: owner.id, actionId, reason: 'yeli-dodge-energy',
        });
      }
      if (dodgeIgnoreStacks < 10) dodgeIgnoreStacks += 1;
      return null;
    }, {});

    // Active Tianji crit: target -10% energy recovery (max 5 stacks, 2 rounds) & all allies next ultimate +35% ignore defense.
    let critAppliedAction = -1;
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'tianji') return false;
      if (!payload?.harm?.critical) return false;
      const target = payload?.target;
      if (target?.alive) {
        const debuffs = target.debuffs ?? (target.debuffs = []);
        const existing = debuffs.find(d => d.statType === STAT_TYPES.ENERGY_BONUS && d.sourceSkill === `${sourceSkill}:crit-debuff`);
        if (existing) {
          existing.stacks = Math.min(cfg.energyDebuffMaxStacks, (Number(existing.stacks) || 1) + 1);
          existing.remainingRounds = 2;
        } else {
          debuffs.push({
            statType: STAT_TYPES.ENERGY_BONUS, magnitude: cfg.energyDebuffPerCrit, stacks: 1, maxStacks: cfg.energyDebuffMaxStacks,
            stacksAdditive: true, source: owner.id, sourceSkill: `${sourceSkill}:crit-debuff`,
            durationType: 'timed', duration: 2, remainingRounds: 2, appliedRound: Number(hookState.round) || null,
          });
        }
      }
      const actionId = Number(payload.actionId ?? -1);
      if (actionId !== critAppliedAction) {
        critAppliedAction = actionId;
        for (const ally of livingAlliesOf(owner, hookState)) {
          (ally.buffs ??= []).push({
            statType: STAT_TYPES.IGNORE_DEFENSE, actionType: 'ultimate', magnitude: cfg.nextUltIgnoreDef,
            stacks: 1, stacksAdditive: true, source: owner.id, sourceSkill: `${sourceSkill}:crit-ally-ignore`,
            durationType: 'trigger-count', trigger: 'ultimate', remainingTriggers: 1,
            appliedRound: Number(hookState.round) || null,
          });
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id === owner.id && payload?.actionType === 'tianji') {
        firstTianjiRound = Number(hookState.round) || 1;
        return null;
      }
      return false;
    }, {});

    return { evasion: cfg.evasion, energy: cfg.energy, healRatio: cfg.healRatio };
  },

  'emily-rose-bloom': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let bloomThroughRound = 0;
    const active = () => Number(state.round) > 0 && Number(state.round) <= bloomThroughRound;
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.DAMAGE_REDUCTION, actionType: 'ultimate', magnitude: cfg.drRatio, source: unit.id, sourceSkill, statCondition: () => (active() ? 1 : 0) },
      { statType: STAT_TYPES.DAMAGE_REDUCTION, actionType: 'tianji', magnitude: cfg.drRatio, source: unit.id, sourceSkill, statCondition: () => (active() ? 1 : 0) },
      { statType: STAT_TYPES.CRIT_RESIST, magnitude: cfg.critResist, source: unit.id, sourceSkill, statCondition: () => (active() ? 1 : 0) },
      { statType: STAT_TYPES.CRIT_DAMAGE_REDUCTION, magnitude: cfg.critDmgRed, source: unit.id, sourceSkill, statCondition: () => (active() ? 1 : 0) },
    );
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || String(payload?.skill?.id ?? '') !== sourceSkill) return false;
      bloomThroughRound = (Number(hookState.round) || 1) + 1;
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        proprietaryOf(enemy).redFragranceThroughRound = (Number(hookState.round) || 1) + cfg.redRounds;
      }
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      const target = payload?.target;
      const attacker = payload?.actor;
      if (target?.id === owner.id && active() && ['ultimate', 'tianji'].includes(payload?.actionType)) {
        const roseTypes = attacker?.proprietary?.roseTypes?.size ?? Math.min(3, layerValue(attacker, '玫瑰'));
        if (roseTypes > 0) {
          adjustEnergyNamed(hookState?.events, owner, {
            energyType: 'gain', magnitude: cfg.energy * roseTypes, sourceId: owner.id,
            actionId: payload.actionId ?? 0, reason: 'emily-bloom-energy',
          });
        }
      }
      if (target?.alive && target.team !== owner.team && Number(target.proprietary?.redFragranceThroughRound ?? 0) >= Number(hookState.round ?? 1)
        && ['attack', 'ultimate', 'tianji'].includes(payload?.actionType)) {
        for (const statType of [STAT_TYPES.DAMAGE_BONUS, STAT_TYPES.DAMAGE_REDUCTION]) {
          const debuffs = target.debuffs ?? (target.debuffs = []);
          const existing = debuffs.find(d => d.statType === statType && d.sourceSkill === `${sourceSkill}:red-fragrance`);
          if (existing) {
            existing.stacks = Math.min(cfg.redMaxStacks, (Number(existing.stacks) || 1) + 1);
            existing.remainingRounds = cfg.redRounds;
          } else {
            debuffs.push({
              statType, magnitude: -cfg.redStep, stacks: 1, maxStacks: cfg.redMaxStacks, stacksAdditive: true,
              source: owner.id, sourceSkill: `${sourceSkill}:red-fragrance`,
              durationType: 'timed', duration: cfg.redRounds, remainingRounds: cfg.redRounds,
              appliedRound: Number(hookState.round) || null,
            });
          }
        }
      }
      return null;
    }, {});
    return { energy: cfg.energy, drRatio: cfg.drRatio };
  },

  'emily-rose-def-true-damage': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    for (const enemy of livingEnemiesOf(unit, state)) {
      proprietaryOf(enemy).redFragranceThroughRound = (Number(state.round) || 1) + cfg.redRounds;
    }
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        proprietaryOf(enemy).redFragranceThroughRound = (Number(hookState.round) || 1) + cfg.redRounds;
      }
      if (payload?.actionType !== 'ultimate' && payload?.actionType !== 'tianji') return false;
      const def = effectiveDefense(owner);
      if (!(def > 0)) return false;
      const actionId = payload.actionId ?? hookState.currentActionId ?? 0;
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        const roseTypes = enemy.proprietary?.roseTypes?.size ?? 0;
        if (!(roseTypes > 0)) continue;
        const dmg = Math.max(1, Math.floor(def * cfg.defRatio * roseTypes));
        const oldShield = Math.max(0, Number(enemy.shield) || 0);
        const applied = absorbDamage(enemy, dmg, { sourceId: owner.id, events: hookState.events });
        emitProprietary(hookState.events, {
          kind: 'damage', id: actionId, reason: 'emily-rose-def-true-damage',
          harms: [{
            aimId: enemy.id, srcId: owner.id, value: dmg, critical: false,
            oldHp: applied.oldHp, hp: enemy.hp, oldShield, shield: enemy.shield,
            prompt: PROMPT.HARM_REAL, isStatusTick: true,
          }],
        });
      }
      return null;
    }, {});
    return { defRatio: cfg.defRatio, sourceSkill };
  },

  'iris-spider-lily': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let roundMirroredEnergy = 0;
    let roundMirroredHeal = 0;
    let scannedIndex = 0;
    for (const enemy of livingEnemiesOf(unit, state)) {
      proprietaryOf(enemy).spiderLilyOwnerId = unit.id;
    }
    const scanEvents = (owner, hookState, actionId = 0) => {
      if (!owner.alive) return;
      const list = hookState?.events ?? [];
      const healCap = Math.floor(effectiveMaxHp(owner) * cfg.healCapRatio);
      for (let i = scannedIndex; i < list.length; i++) {
        const ev = list[i];
        if (!ev || ev.reason === 'iris-spider-lily-mirror') continue;
        if (ev.kind === 'effect' && ev.type === 'energy' && ev.energyType === 'gain') {
          const target = hookState.allUnits.find(u => u.id === ev.target);
          if (target && target.team !== owner.team && target.proprietary?.spiderLilyOwnerId === owner.id) {
            const gained = Math.max(0, Number(ev.newEnergy) - Number(ev.oldEnergy));
            const share = Math.min(Math.floor(gained * cfg.ratio), Math.max(0, cfg.energyCap - roundMirroredEnergy));
            if (share > 0) {
              roundMirroredEnergy += share;
              adjustEnergyNamed(hookState.events, owner, {
                energyType: 'gain', magnitude: share, sourceId: owner.id, actionId, reason: 'iris-spider-lily-mirror',
              });
            }
          }
        } else if (ev.kind === 'heal' || (ev.kind === 'effect' && ev.type === 'heal')) {
          const targetId = ev.aimId ?? ev.target;
          const target = hookState.allUnits.find(u => u.id === targetId);
          if (target && target.team !== owner.team && target.proprietary?.spiderLilyOwnerId === owner.id) {
            const healed = Math.max(0, Number(ev.actualHeal ?? ev.value) || 0);
            const share = Math.min(Math.floor(healed * cfg.ratio), Math.max(0, healCap - roundMirroredHeal));
            if (share > 0) {
              roundMirroredHeal += share;
              healNamedUnit(hookState.events, owner, share, owner.id, actionId);
            }
          }
        }
      }
      scannedIndex = list.length;
    };
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, () => {
      roundMirroredEnergy = 0;
      roundMirroredHeal = 0;
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      scanEvents(owner, hookState, payload?.actionId ?? 0);
      if (owner.alive && payload?.actor?.id === owner.id && String(payload?.skill?.id ?? '') === sourceSkill) {
        for (const enemy of livingEnemiesOf(owner, hookState)) {
          const ratio = enemy.maxHp > 0 ? enemy.hp / enemy.maxHp : 0;
          const stacks = Math.max(1, Math.min(5, Math.ceil(ratio * 5)));
          for (const statType of [STAT_TYPES.ATTACK_PERCENT, STAT_TYPES.DEFENSE_PERCENT]) {
            const debuffs = enemy.debuffs ?? (enemy.debuffs = []);
            const existing = debuffs.find(d => d.statType === statType && d.sourceSkill === `${sourceSkill}:hunshang`);
            if (existing) {
              existing.stacks = Math.min(cfg.hunshangCap, (Number(existing.stacks) || 1) + stacks);
              existing.remainingRounds = cfg.hunshangRounds;
            } else {
              debuffs.push({
                statType, magnitude: -cfg.hunshangPerLayer, stacks, maxStacks: cfg.hunshangCap, stacksAdditive: true,
                source: owner.id, sourceSkill: `${sourceSkill}:hunshang`,
                durationType: 'timed', duration: cfg.hunshangRounds, remainingRounds: cfg.hunshangRounds,
                appliedRound: Number(hookState.round) || null,
              });
            }
          }
        }
      }
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      scanEvents(owner, hookState, 0);
      return false;
    }, {});
    return { ratio: cfg.ratio, energyCap: cfg.energyCap };
  },

  'lilith-burn-removal-heal': ({ unit, rule, state }) => {
    const cfg = rule.config;
    const burnCounts = new Map();
    const healsThisRound = new Map();
    const currentBurns = target => (target?.debuffs ?? [])
      .filter(d => d.type === STATUS_TYPES.BURN)
      .reduce((sum, d) => sum + Math.max(1, Number(d.stacks) || 1), 0);
    const syncBurns = (owner, hookState) => {
      for (const enemy of (hookState?.allUnits ?? []).filter(u => u.team !== owner.team)) {
        const prev = burnCounts.get(enemy.id) ?? 0;
        const now = enemy.alive ? currentBurns(enemy) : 0;
        if (now < prev && enemy.alive) {
          addLayer(enemy, '莉莉丝:余烬', prev - now);
        }
        burnCounts.set(enemy.id, now);
      }
    };
    syncBurns(unit, state);
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      healsThisRound.clear();
      syncBurns(owner, hookState);
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload, hookState) => {
      syncBurns(owner, hookState);
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      syncBurns(owner, hookState);
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      syncBurns(owner, hookState);
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      const actor = payload?.actor;
      const target = payload?.target;
      if (!actor?.alive || actor.team !== owner.team || !target || target.team === owner.team) return false;
      syncBurns(owner, hookState);
      const stacks = layerValue(target, '莉莉丝:余烬');
      if (!(stacks > 0)) return false;
      const cap = Number(actor.camp) === 3 ? cfg.elementMaxPerRound : cfg.maxPerRound;
      const used = healsThisRound.get(actor.id) || 0;
      if (used >= cap) return false;
      healsThisRound.set(actor.id, used + 1);
      healNamedUnit(hookState?.events, actor, effectiveMaxHp(actor) * cfg.healRatioPerLayer * stacks, owner.id, payload.actionId ?? 0);
      return null;
    }, {});
    return { healRatioPerLayer: cfg.healRatioPerLayer, maxPerRound: cfg.maxPerRound, elementMaxPerRound: cfg.elementMaxPerRound };
  },

  'coffin-rare-sanction': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    const teammateHits = new Map();
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, () => {
      teammateHits.clear();
      return false;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      if (!owner.alive || payload?.target?.id !== owner.id) return false;
      if (owner.hp >= owner.maxHp * cfg.hpThreshold) return false;
      return { kind: 'extra-action', actorId: owner.id, action: 'ultimate', reason: 'coffin-low-hp-ult' };
    }, { oncePerBattle: true });
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        const debuffs = enemy.debuffs ?? (enemy.debuffs = []);
        debuffs.push(
          { statType: STAT_TYPES.CRIT_RATE, magnitude: -cfg.critDebuff, stacks: 1, stacksAdditive: true, source: owner.id, sourceSkill, durationType: 'timed', duration: 1, remainingRounds: 1, appliedRound: Number(hookState.round) || null },
          { statType: STAT_TYPES.CRIT_DAMAGE, magnitude: -cfg.critDebuff, stacks: 1, stacksAdditive: true, source: owner.id, sourceSkill, durationType: 'timed', duration: 1, remainingRounds: 1, appliedRound: Number(hookState.round) || null },
        );
        const inCoffin = (enemy.debuffs ?? []).some(d => d.type === STATUS_TYPES.ATONEMENT_COFFIN);
        if (inCoffin) {
          debuffs.push(
            { statType: STAT_TYPES.CRIT_RESIST, magnitude: -cfg.critDebuff, stacks: 1, stacksAdditive: true, source: owner.id, sourceSkill: `${sourceSkill}:coffin`, durationType: 'timed', duration: 1, remainingRounds: 1, appliedRound: Number(hookState.round) || null },
            { statType: STAT_TYPES.CRIT_DAMAGE_REDUCTION, magnitude: -cfg.critDebuff, stacks: 1, stacksAdditive: true, source: owner.id, sourceSkill: `${sourceSkill}:coffin`, durationType: 'timed', duration: 1, remainingRounds: 1, appliedRound: Number(hookState.round) || null },
          );
        }
      }
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      const actor = payload?.actor;
      const target = payload?.target;
      if (!actor?.alive || actor.team !== owner.team || actor.id === owner.id) return false;
      if (!target || target.team === owner.team) return false;
      if (!(target.debuffs ?? []).some(d => d.type === STATUS_TYPES.ATONEMENT_COFFIN)) return false;
      const used = teammateHits.get(actor.id) || 0;
      if (used >= cfg.maxPerRound) return false;
      teammateHits.set(actor.id, used + 1);
      const actionId = payload.actionId ?? 0;
      for (const recipient of [actor, owner]) {
        healNamedUnit(hookState?.events, recipient, effectiveMaxHp(recipient) * cfg.healRatio, owner.id, actionId);
        adjustEnergyNamed(hookState?.events, recipient, {
          energyType: 'gain', magnitude: cfg.energy, sourceId: owner.id, actionId, reason: 'coffin-sanction-energy',
        });
      }
      return null;
    }, {});
    return { hpThreshold: cfg.hpThreshold, healRatio: cfg.healRatio, energy: cfg.energy };
  },

  'fate-sisters-layer': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || String(payload?.skill?.id ?? '') !== sourceSkill) return false;
      const after = addLayer(owner, cfg.layer, cfg.gain, { max: cfg.cap });
      emitProprietary(hookState?.events, {
        kind: PROPRIETARY_EVENT_KINDS.LAYER, aimId: owner.id, name: cfg.layer, value: after, delta: cfg.gain, reason: 'fate-sisters-tianji',
      });
      return null;
    }, {});
    return { layer: cfg.layer, gain: cfg.gain, cap: cfg.cap };
  },

  'fate-sisters-mastery': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload) => {
      const dead = payload?.unit;
      if (!owner.alive || !dead || dead.team === owner.team) return false;
      return { kind: 'extra-action', actorId: owner.id, action: 'ultimate', reason: String(skill.id) };
    }, { maxPerRound: cfg.maxPerRound });
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const target = payload?.target;
      if (!target?.alive) return false;
      const stacks = layerValue(owner, cfg.layer);
      if (!(stacks > 0)) return false;
      const ratio = Math.min(cfg.maxHpRatio, cfg.perLayerHpRatio * stacks);
      const dmg = Math.max(1, Math.floor(effectiveMaxHp(owner) * ratio));
      const oldShield = Math.max(0, Number(target.shield) || 0);
      const applied = absorbDamage(target, dmg, { sourceId: owner.id, events: hookState.events });
      emitProprietary(hookState.events, {
        kind: 'damage', id: payload.actionId ?? 0, reason: 'fate-sisters-true-damage',
        harms: [{
          aimId: target.id, srcId: owner.id, value: dmg, critical: false,
          oldHp: applied.oldHp, hp: target.hp, oldShield, shield: target.shield,
          prompt: PROMPT.HARM_REAL, isStatusTick: true,
        }],
      });
      return null;
    }, {});
    return { layer: cfg.layer, perLayerHpRatio: cfg.perLayerHpRatio, maxHpRatio: cfg.maxHpRatio };
  },

  'nanako-meteor-rain': ({ unit, rule }) => {
    const cfg = rule.config;
    let thunderCount = 0;
    const triggerMeteor = (owner, hookState, actionId) => {
      const enemies = livingEnemiesOf(owner, hookState);
      if (!enemies.length) return false;
      const totalLoss = Math.floor(effectiveAttack(owner) * cfg.attackRatio);
      const share = Math.max(1, Math.floor(totalLoss / enemies.length));
      const harms = [];
      for (const enemy of enemies) {
        const oldHp = Math.max(0, Number(enemy.hp) || 0);
        const newHp = Math.max(0, oldHp - share);
        enemy.hp = newHp;
        if (newHp === 0) enemy.alive = false;
        harms.push({
          aimId: enemy.id, srcId: owner.id, value: share, critical: false,
          oldHp, hp: newHp, oldShield: enemy.shield ?? 0, shield: enemy.shield ?? 0,
          prompt: PROMPT.HARM_REAL, isStatusTick: true,
        });
      }
      emitProprietary(hookState.events, {
        kind: 'damage', id: actionId, harms, reason: 'nanako-meteor-rain',
      });
      if (typeof owner.proprietary?.onMeteorRain === 'function') {
        owner.proprietary.onMeteorRain(owner, enemies, hookState, actionId);
      }
      return null;
    };
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      if (payload?.actionType !== 'ultimate' && payload?.actionType !== 'tianji') return false;
      if (!activeSummon(owner)) return false;
      thunderCount += 1;
      if (thunderCount < cfg.triggerEvery) return false;
      thunderCount -= cfg.triggerEvery;
      return triggerMeteor(owner, hookState, payload.actionId ?? hookState.currentActionId ?? 0);
    }, { maxPerRound: cfg.maxPerRound });
    return { triggerEvery: cfg.triggerEvery, attackRatio: cfg.attackRatio, maxPerRound: cfg.maxPerRound };
  },
  ...BATCH_A_HANDLERS,
  ...BATCH_B_HANDLERS,
  ...BATCH_C_HANDLERS,
  ...BATCH_D_HANDLERS,
});

/**
 * Apply every declaration that begins at battle start (超凡生命, summons,
 * opening layers) and register the hooks the declaration needs.
 */
export function initProprietaryBattle(unit, state, events = null) {
  const active = proprietaryRulesFor(unit.skills ?? []);
  for (const entry of active) {
    const handler = HANDLERS[entry.rule.kind];
    if (!handler) {
      unit.proprietary.warnings.push('unhandled-proprietary-kind:' + entry.rule.kind);
      continue;
    }
    const declaration = handler({ unit, skill: entry.skill, rule: entry.rule, state, events });
    unit.proprietary.rules.push({
      skillId: String(entry.skill.id),
      kind: entry.rule.kind,
      ...(declaration ?? {}),
    });
  }
  return unit.proprietary.rules;
}

/**
 * Effect-list patch point used by skill-integration:
 *  - `damage-cap` tags the matching damage definition with its ceiling;
 *  - `shield-destroy` in skill mode prepends the proportional shield removal so
 *    it happens before that skill's own damage.
 */
export function proprietarySkillEffects(skill, definitions) {
  if (!Array.isArray(definitions) || !definitions.length || !skill) return definitions;
  const active = PROPRIETARY_SKILL_RULES.filter(rule =>
    String(rule.skillId) === String(skill.id) && matchesDescription(skill, rule.requires));
  if (!active.length) return definitions;
  let output = definitions;
  for (const rule of active) {
    if (rule.kind === 'damage-source') {
      const match = rule.config ?? {};
      output = output.map(definition => {
        const effect = definition?.effect;
        if (!effect || effect.type !== 'damage') return definition;
        if (match.matchDamageType && effect.damageType !== match.matchDamageType) return definition;
        return {
          ...definition,
          effect: {
            ...effect,
            damageBasis: rule.config.damageBasis,
            magnitude: Number(rule.config.magnitude),
            multiplier: undefined,
            conditionalDamage: rule.config.conditionalDamage,
            canCrit: rule.config.canCrit ?? effect.canCrit,
            damageCap: rule.config.damageCap ?? effect.damageCap,
          },
        };
      });
    }
    if (rule.kind === 'damage-cap') {
      const match = rule.config.match ?? {};
      output = output.map(definition => {
        const effect = definition?.effect;
        if (!effect || effect.type !== 'damage') return definition;
        if (match.damageType && effect.damageType !== match.damageType) return definition;
        if (match.magnitude !== undefined && Number(effect.magnitude) !== Number(match.magnitude)) return definition;
        if (effect.damageCap) return definition;
        return {
          ...definition,
          effect: { ...effect, damageCap: { basis: rule.config.basis, ratio: rule.config.ratio } }
        };
      });
    }
    if (rule.kind === 'shield-destroy' && rule.config.mode === 'skill') {
      const alreadyInjected = output.some(definition => definition?.effect?.type === 'destroy-shield');
      if (!alreadyInjected) {
        output = [{
          target: { targetType: rule.config.scope },
          effect: { type: 'destroy-shield', ratio: rule.config.ratio },
          duration: { durationType: 'instant', rounds: 0 },
          chance: 1,
        }, ...output];
      }
    }
    if (rule.kind === 'clear-resource') {
      const alreadyInjected = output.some(definition => definition?.effect?.type === 'clear-resource');
      if (!alreadyInjected) {
        output = [...output, {
          target: { targetType: rule.config.scope },
          effect: { type: 'clear-resource', resources: rule.config.resources },
          duration: { durationType: 'instant', rounds: 0 },
          chance: 1,
        }];
      }
    }
  }
  return output;
}

/** Runtime trigger filter used to retire superseded catalog approximations. */
export function proprietaryTriggerAllowed(skill, trigger) {
  if (!skill || !trigger) return true;
  const active = PROPRIETARY_SKILL_RULES.filter(rule =>
    (rule.skillId === undefined || String(rule.skillId) === String(skill.id))
    && matchesDescription(skill, rule.requires));
  if (!active.length) return true;
  // A rule that implements the whole clause (an extra action, for example)
  // replaces the catalog's placeholder triggers for that row.
  if (active.some(rule => rule.config?.replaceTriggers === true)) return false;
  const effect = trigger?.effect?.effect;
  // "降低敌方随机一人1点天极值" was approximated in the catalog as 100 energy
  // loss. The proprietary drain hook now performs the described change, so the
  // approximation must not also run.
  if (active.some(rule => rule.kind === 'tianji-drain')
    && effect?.type === 'energy' && effect.energyType === 'loss' && Number(effect.magnitude) <= 100) {
    return false;
  }
  return true;
}
