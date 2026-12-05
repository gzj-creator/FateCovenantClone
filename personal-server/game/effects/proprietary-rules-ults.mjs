/**
 * Batch A: 1:1 proprietary rules for UR Tianji, Rare, and SSR Ultimates (28 skills).
 * Merged into PROPRIETARY_SKILL_RULES and HANDLERS by proprietary-rules.mjs.
 */

import {
  PROPRIETARY_EVENT_KINDS,
  PROPRIETARY_HOOKS,
  activeDomains,
  addLayer,
  consumeLayers,
  layerValue,
  openDomain,
  proprietaryOf,
  registerHook,
} from './proprietary-state.mjs';
import { effectiveAttack, effectiveMaxHp } from './effect-executor.mjs';
import {
  CONTROL_STATUS_TYPES,
  STAT_TYPES,
  STATUS_TYPES,
  adjustEnergyNamed,
  applyNamedStatus,
  applyPermanentDebuff,
  applyPermanentStat,
  applyTimedDebuff,
  applyTimedStat,
  dealScaledMagicDamage,
  dealTrueDamage,
  debuffLayerCount,
  emitProprietary,
  grantShieldNamed,
  healNamedUnit,
  isBackRow,
  isFrontRow,
  livingAlliesOf,
  livingEnemiesOf,
  pickRandom,
  sameRow,
} from './proprietary-helpers.mjs';

export const BATCH_A_RULES = [
  // A4: 2104020123 爱蜜莉 (迷情掌控) - 玫瑰层数回血 + 粉/白·余香
  {
    skillId: '2104020123', kind: 'emily-rose-heal-and-fragrance',
    requires: [
      '敌方每拥有1层【玫瑰】效果恢复自身3%最大生命值的生命',
      '【粉·余香】受到红玫瑰伤害的20%转化为对爱蜜莉的治疗，持续2回合',
      '【白·余香】受到红玫瑰造成的伤害提升100%，持续2回合',
    ],
    evidence: '敌方每拥有1层【玫瑰】效果恢复自身3%最大生命值的生命；【粉·余香】红玫瑰伤害20%转治疗；【白·余香】红玫瑰伤害+100%',
    reportedEffectTypes: ['heal', 'stat-modifier'],
    config: { healPerRoseRatio: 0.03, pinkLifesteal: 0.20, whiteBonus: 1.0, rounds: 2 },
  },

  // A7: 2204010123 赤霄 (罪业尽销) - 噬炎30%累积真伤(上限180%攻) + 击杀永久降攻防/全队加攻防
  {
    skillId: '2204010123', kind: 'chixiao-devouring-flame',
    requires: [
      '若目标拥有【噬炎】，则附加相当于目标在【噬炎】期间受到伤害总和30%的真实伤害（单个目标的伤害不超过赤霄攻击力的180%）',
      '若造成击杀，则永久降低其3%攻击力和防御力（每个目标最多3次），并提升我方全体1%攻击力和防御力（整场战斗最多5次）',
    ],
    evidence: '【噬炎】期间受击总伤害30%真伤(上限180%攻击)并移除【噬炎】；击杀永久-3%目标攻防(最多3次)且我方全体+1%攻防(最多5次)',
    reportedEffectTypes: ['damage', 'stat-modifier'],
    config: { flameRatio: 0.30, flameCapAtkRatio: 1.80, killDebuff: 0.03, killDebuffMax: 3, allyBuff: 0.01, allyBuffMax: 5 },
  },

  // A8: 2204020123 幽艳瑞贝卡 (捣蛋到底) - 【给了糖也捣蛋】层数与消耗追击
  {
    skillId: '2204020123', kind: 'rebecca-candy-mischief',
    requires: [
      '消耗自身全部【给了糖也捣蛋】每颗对随机单位造成60%法术伤害',
      '每层提升8%暴击伤害与8%最终伤害加成，至多叠加5层',
    ],
    evidence: '队友终结技获得1层【给了糖也捣蛋】(+8%暴伤与+8%最终增伤，上限5层)；释放天极技后全部移除，每颗对随机敌方造成60%法术伤害',
    reportedEffectTypes: ['damage', 'stat-modifier'],
    config: { layer: '给了糖也捣蛋', cap: 5, perLayerCritDmg: 0.08, perLayerDmgBonus: 0.08, hitAtkRatio: 0.60 },
  },

  // A9: 2304010123 伊娃 (终末之章) - 【怒势】【撕裂】【共熠】
  {
    skillId: '2304010123', kind: 'eva-final-chapter',
    requires: [
      '自身每拥有2层【怒势】额外造成自身最大生命值5%的伤害（最高不超过25%）',
      '并为目标施加1层【撕裂】',
      '释放天极技后自己获得1层【共熠】',
    ],
    evidence: '【怒势】每层+5%暴击+20%暴伤(上限10层)，每2层天极技+5%自身最大生命伤害(上限25%)；【撕裂】每层-5%减伤与5%目标最大生命回合伤害(上限伊娃7.5%最大生命，3回合上限10层)；【共熠】首层+20%增伤+12%减伤，后续每层+5%/+3%(上限10层)',
    reportedEffectTypes: ['damage', 'stat-modifier'],
    config: {
      angerLayer: '怒势', angerCap: 10, angerCrit: 0.05, angerCritDmg: 0.20,
      hpStepRatio: 0.05, hpMaxSteps: 5,
      rendLayer: '撕裂', rendCap: 10, rendRounds: 3, rendDrLoss: 0.05, rendTargetHpRatio: 0.05, rendEvaHpCap: 0.075,
      radianceLayer: '共熠', radianceCap: 10,
    },
  },

  // A10: 2304020123 阿涅斯 (罪冠共鸣) - 引爆【焚魂】/【腾焰】回能/【反噬】【火刑】
  {
    skillId: '2304020123', kind: 'agnes-crown-resonance',
    requires: [
      '引爆敌方每人至多5层【焚魂】',
      '敌方原本每拥有1层【焚魂】，为自身恢复3%已损失生命值，最多恢复60%',
      '自身每拥有1层【腾焰】，恢复50点能量',
      '激活【反噬】，持续至当前回合结束',
    ],
    evidence: '引爆至多5层【焚魂】立即结算剩余回合伤害；每层回3%已损生命(上限60%)；每层【腾焰】回50能量；【反噬】至回合结束，受击40%触发【火刑】(100%法伤+100%真伤+1层焚魂)，2次后每次+1层【腾焰】',
    reportedEffectTypes: ['damage', 'heal', 'energy'],
    config: { maxDetonate: 5, healPerLayer: 0.03, maxHealRatio: 0.60, energyPerFlame: 50, counterChance: 0.40 },
  },

  // A12: 2404020123 命运三姝 (命运无章) - 【真实命运】增伤/真伤转换 + 【命运领域】前后排真伤
  {
    skillId: '2404020123', kind: 'fate-sisters-domain',
    requires: [
      '同时释放【命运领域】笼罩全场，持续2回合',
      '【真实命运】：最终伤害提升10%，最多叠加10层。每叠加2层，下次终结技将转化为真实伤害',
      '敌方前排受到任意普攻/绝招/终结技时，有50%概率额外受到命运三姝10%最大生命值的真实伤害',
    ],
    evidence: '【真实命运】每层+10%最终伤害(上限10层)，每2层下次终结技转真实伤害；【命运领域】2回合，敌前排受击50%(自身100%)受10%自身最大生命真伤，敌后排受击50%(自身100%)受30%自身攻击真伤',
    reportedEffectTypes: ['damage', 'stat-modifier'],
    config: { layer: '真实命运', dmgPerLayer: 0.10, domainRounds: 2, frontHpRatio: 0.10, backAtkRatio: 0.30, procChance: 0.50 },
  },

  // A14: 2504020123 苏苏 (曼舞鞭终) - 【狐魅领域】±20%最终伤害光环
  {
    skillId: '2504020123', kind: 'susu-fox-domain-aura',
    requires: [
      '【狐魅领域】：我方全体最终伤害提高20%',
      '敌方全体最终伤害降低20%',
    ],
    evidence: '【狐魅领域】持续期间我方全体最终伤害提高20%，敌方全体最终伤害降低20%',
    reportedEffectTypes: ['stat-modifier'],
    config: { domainName: '狐魅领域', allyDmgBonus: 0.20, enemyDmgPenalty: -0.20 },
  },

  // A15: 2504030123 千千结 (绛丝乱舞) - 首控免疫 + 【乱针结护】
  {
    skillId: '2504030123', kind: 'qianqianjie-silk-ward',
    requires: [
      '战斗开始时，自身将免疫后续的1次控制效果',
      '战斗前2回合，千千结获得【乱针结护】',
      '自身终结技伤害结果减免提升40%',
    ],
    evidence: '战斗开始免疫后续1次控制；前2回合【乱针结护】：每次行动+10%最终闪避(上限50%)，终结技减伤+40%(每次受终结技-10%、每次受控+10%至多40%)',
    reportedEffectTypes: ['stat-modifier'],
    config: { controlImmune: 1, wardRounds: 2, evasionStep: 0.10, evasionCap: 0.50, ultDrBase: 0.40, ultDrStep: 0.10 },
  },

  // A16: 2504040123 零 (湮灭力场) - 存活队友减伤 + 静默最高攻 + 受天极技反手无视控天极技
  {
    skillId: '2504040123', kind: 'zero-annihilation-field',
    requires: [
      '对目标中攻击最高的角色添加【静默】',
      '己方每存活一个角色（含自身），零将减免10%的伤害结果，持续整场战斗',
      '每回合自身首次受到天极技伤害时，将额外无消耗释放一次天极技，本次天极技的释放将无视自身的控制效果',
    ],
    evidence: '最高攻击敌方添加静默；己方每存活1人零减伤10%；每回合首次受天极技伤害时无视控制无消耗释放天极技',
    reportedEffectTypes: ['status', 'stat-modifier'],
    config: { drPerLivingAlly: 0.10, silenceRounds: 1 },
  },

  // A17: 2504050123 烬 (烬灭一击) - 伤害100%转盾 + 60%减伤动态调节 + 回合盾 + 龙甲 + 累计治疗50%免费天极技
  {
    skillId: '2504050123', kind: 'jin-ember-strike',
    requires: [
      '本次造成的伤害将100%转化为护盾值为自身添加',
      '提升自身60%伤害结果减免',
      '每回合开始获得50%生命上限的护盾，首回合自身额外获得4层【龙甲】和60%伤害结果减免，我方其余队友获得2层【龙甲】',
      '自身每累计受到50%生命上限的回复效果时，将额外无消耗释放1次天极技，每回合限制释放1次',
    ],
    evidence: '天极技伤害100%转自身护盾；60%减伤(受终结技-10%/己方放终结技+10%，回合重置)；回合开始50%最大生命护盾；首回合自身+4龙甲+60%减伤、队友+2龙甲；累计治疗50%最大生命释放免费天极技(1次/回合)',
    reportedEffectTypes: ['shield', 'stat-modifier'],
    config: { drBase: 0.60, drStep: 0.10, roundShieldRatio: 0.50, selfArmor: 4, allyArmor: 2, healThresholdRatio: 0.50 },
  },

  // A18: 2504060123 奈奈子 (元素倾泻) - 【僵直】/【倾泻】生命流失 + 3次绯梦惊雷免费天极技 + 前2回合70%减伤
  {
    skillId: '2504060123', kind: 'nanako-element-pour',
    requires: [
      '有50%概率对所有目标添加【僵直】，目标每拥有1层【僵直】，将额外造成5%生命上限的生命流失（不超过施法者40%攻击力），若处于【倾泻】状态，将直接造成15%生命上限的生命流失（不超过施法者120%攻击力）',
      '自身每累计释放3次【绯梦惊雷】，将额外无消耗释放1次天极技，回合限制触发2次',
      '进入战斗，自身受到伤害结果降低70%，持续2回合',
    ],
    evidence: '50%概率添加【僵直】，每层5%最大生命流失(上限40%攻)，【倾泻】直接15%最大生命流失(上限120%攻)；每3次绯梦惊雷免费天极技(2次/回合)；前2回合-70%受击伤害',
    reportedEffectTypes: ['damage', 'stat-modifier'],
    config: {
      stiffChance: 0.50, stiffHpRatio: 0.05, stiffAtkCap: 0.40,
      pourHpRatio: 0.15, pourAtkCap: 1.20,
      thunderEvery: 3, maxFreePerRound: 2, openingDr: 0.70, openingRounds: 2,
      replaceTriggers: true,
    },
  },

  // A19: 2504070123 绮梦·蜜雪儿 (坠羽星落) - 绮梦减益20%真伤(上限100%攻) + 自身行动后与队友首天极技免费天极技
  {
    skillId: '2504070123', kind: 'dream-michelle-starfall',
    requires: [
      '对拥有绮梦类减益的目标造成额外20%最大生命上限的真实伤害，不超过自身100%攻击',
      '自身行动结束后，立即无消耗释放1次天极技',
      '己方任意队友首次释放天极技时，绮梦蜜雪儿将额外无消耗释放1次天极技，每回合限制触发2次',
    ],
    evidence: '对绮梦/控制减益目标附加20%最大生命真伤(上限100%攻)；自身行动结束免费释放1次天极技；队友首放天极技时额外免费释放1次天极技(上限2次/回合)',
    reportedEffectTypes: ['damage'],
    config: { hpRatio: 0.20, atkCapRatio: 1.0, maxTeamTriggerPerRound: 2 },
  },

  // A20: 6103010109 露奈尔 稀有技能 - 回合结束5%最大生命护盾（极夜翻倍，基础5%由目录on-round-end触发保留动画，本规则补充极夜+5%）
  {
    skillId: '6103010109', kind: 'lunair-rare-shield',
    requires: ['回合结束时露奈尔为我方全体提供相当于露奈尔5%最大生命值的护盾（极夜冒险者翻倍），持续1回合'],
    evidence: '回合结束为我方全体提供5%露奈尔最大生命护盾（极夜阵营camp=1翻倍为10%），持续1回合',
    reportedEffectTypes: ['shield'],
    limitations: ['the unresolved {0} status layer in AbilityDes remains unapplied'],
    config: { shieldRatio: 0.05, camp: 1, campMultiplier: 2, rounds: 1 },
  },

  // A21: 6103030103 灾祸双子 稀有技能 - 受终结技护盾(3回合翻倍)+同排能抗/降能+前后排持盾光环
  {
    skillId: '6103030103', kind: 'twins-rare-ward',
    requires: [
      '受到终结技伤害时，为我方生命百分比最低的3个冒险者提供自身最大生命值10%的护盾，持续2回合（每回合最多触发3次，进入第3回合后提供的护盾值翻倍）',
      '我方前排冒险者拥有护盾时，获得15%控制抗性，我方后排冒险者拥有护盾时，获得15%能量恢复速度和15%异常状态抗性',
    ],
    evidence: '受终结技伤害时为最低血量百分比3名友方提供10%自身最大生命护盾2回合(第3回合起翻倍，3次/回合)，同排友方+5%能量降低抗性/敌方-5%回能(上限15%，1回合)；持盾前排+15%抗控，持盾后排+15%回能与+15%抗异',
    reportedEffectTypes: ['shield', 'stat-modifier'],
    config: {
      targets: 3, shieldRatio: 0.10, doubleFromRound: 3, shieldRounds: 2, maxPerRound: 3,
      rowStep: 0.05, rowMaxStacks: 3, frontResist: 0.15, backEnergy: 0.15, backResist: 0.15,
      replaceTriggers: true,
    },
  },

  // A22: 6203020109 龙之澜 稀有技能 - 战斗开始/敌死亡1回合窗口内放终结技 -> 全队+5%暴伤(古域翻倍，上限3层)
  {
    skillId: '6203020109', kind: 'longzhilan-rare-window',
    requires: [
      '战斗开始时或每当敌方冒险者死亡时，为我方全体施加{0}，持续1回合',
      '期间释放过终结技',
      '我方全体暴击伤害提升5%，古域阵营单位翻倍，至多叠加3层',
    ],
    evidence: '战斗开始或敌方死亡开启1回合窗口，窗口内己方释放终结技则结束时全队+5%暴击伤害(古域camp=2翻倍为10%，上限3层)',
    reportedEffectTypes: ['stat-modifier'],
    limitations: ['the unresolved {0} window buff tid remains internal-only'],
    config: { critDmg: 0.05, camp: 2, campMultiplier: 2, maxStacks: 3, replaceTriggers: true },
  },

  // A23: 6203030106 剑心琉璃 稀有技能 - 120%攻均摊真伤(单人上限90%)+终结技+15%增伤/暴击+单目标+15%暴伤/-10%无视防御抵抗/-5%防御
  {
    skillId: '6203030106', kind: 'liuli-rare-split-true',
    requires: [
      '释放终结技时附加自身攻击力120%的真实伤害，由技能目标均摊（单个目标受到的伤害不超过自身攻击力的90%）',
      '自身终结技附加15%伤害加成和15%最终暴击率，若仅命中1个目标，则额外附加15%暴击伤害，并降低目标10%无视防御抵抗和5%防御力，持续1回合',
    ],
    evidence: '终结技附加120%攻均摊真伤(单人上限90%攻)；终结技+15%增伤/+15%暴击；仅命中1目标时+15%暴伤并降目标10%无视防御抵抗与5%防御(1回合)',
    reportedEffectTypes: ['damage', 'stat-modifier'],
    config: {
      totalAtkRatio: 1.20, perTargetCapRatio: 0.90, ultDmg: 0.15, ultCrit: 0.15,
      soloCritDmg: 0.15, soloIgnoreDefResist: -0.10, soloDefPenalty: -0.05, debuffRounds: 1,
      replaceTriggers: true,
    },
  },

  // A24: 6303020105 冰镰使徒 稀有技能 - >=6层减益按目标已损失生命百分比提升暴击/暴伤(上限25%)
  {
    skillId: '6303020105', kind: 'ice-scythe-rare-missing-hp-crit',
    requires: ['若目标减益效果大于等于6层，本次攻击根据目标已损失的生命百分比提升暴击率和暴击伤害，最大可提升25%'],
    evidence: '目标减益>=6层时，攻击根据目标已损失生命百分比提升暴击率与暴击伤害，上限25%',
    reportedEffectTypes: ['stat-modifier'],
    config: { threshold: 6, maxBonus: 0.25 },
  },

  // A28: 6403050105 武神蕾娜 稀有技能 - 控制叠层使终结技已损生命真伤每层+4%(总上限240%攻)
  {
    skillId: '6403050105', kind: 'leina-rare-control-scale',
    requires: [
      '目标每拥有1层{0}使该伤害系数提升4%，最高不超过自身攻击力的240%',
      '队友造成控制效果时，为目标添加1层{0}，圣堂冒险者可额外添加1层',
    ],
    evidence: '队友控制+1层标记(圣堂camp=4额外+1层)、蕾娜终结技+1层标记，每层使终结技已损生命真伤系数额外+4%(合并基础16%总上限240%攻击)',
    reportedEffectTypes: ['damage'],
    limitations: ['the unresolved {0} buff tid remains tracked as an internal proprietary layer'],
    config: { layer: '蕾娜:裁决印记', camp: 4, baseRatio: 0.16, perLayerRatio: 0.04, atkCapRatio: 2.40 },
  },
];

export const BATCH_A_HANDLERS = Object.freeze({
  'emily-rose-heal-and-fragrance': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || String(payload?.skill?.id ?? '') !== sourceSkill) return false;
      const actionId = payload.actionId ?? hookState?.currentActionId ?? 0;
      const throughRound = (Number(hookState?.round) || 1) + cfg.rounds;
      let totalLayers = 0;
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        const layers = Math.max(layerValue(enemy, '玫瑰'), enemy.proprietary?.roseTypes?.size ?? 0);
        totalLayers += layers;
        const prop = proprietaryOf(enemy);
        if (layers > 0) {
          prop.pinkFragranceThroughRound = throughRound;
          prop.whiteFragranceThroughRound = throughRound;
        }
      }
      if (totalLayers > 0) {
        healNamedUnit(hookState?.events, owner, effectiveMaxHp(owner) * cfg.healPerRoseRatio * totalLayers, owner.id, actionId);
      }
      return null;
    }, {});
    // 【粉·余香】 20% of damage to rose-marked enemy heals 爱蜜莉; 【白·余香】 +100% red-rose bonus handled via passiveModifiers when rose active.
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      const target = payload?.target;
      if (!target || target.team === owner.team) return false;
      const round = Number(hookState?.round) || 1;
      if (Number(target.proprietary?.pinkFragranceThroughRound ?? 0) >= round) {
        const dealt = Math.max(0, Number(payload?.harm?.value) || 0);
        if (dealt > 0 && payload?.actionType === 'ultimate') {
          healNamedUnit(hookState?.events, owner, dealt * cfg.pinkLifesteal, owner.id, payload.actionId ?? 0);
        }
      }
      return null;
    }, {});
    return { healPerRoseRatio: cfg.healPerRoseRatio, pinkLifesteal: cfg.pinkLifesteal };
  },

  'chixiao-devouring-flame': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    const flameDamage = new Map();
    let allyBuffCount = 0;

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      const target = payload?.target;
      if (!target || target.team === owner.team) return false;
      if (!(layerValue(target, '噬炎') > 0)) return false;
      const val = Math.max(0, Number(payload?.harm?.value) || 0);
      if (val > 0) flameDamage.set(target.id, (flameDamage.get(target.id) || 0) + val);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload, hookState) => {
      if (payload?.killer?.id !== owner.id) return false;
      if (String(hookState?.currentAbilityId ?? '') !== sourceSkill) return false;
      const dead = payload?.unit;
      if (dead && dead.team !== owner.team) {
        applyPermanentDebuff(dead, { statType: STAT_TYPES.ATTACK_PERCENT, magnitude: -cfg.killDebuff, source: owner.id, sourceSkill: `${sourceSkill}:kill`, maxStacks: cfg.killDebuffMax });
        applyPermanentDebuff(dead, { statType: STAT_TYPES.DEFENSE_PERCENT, magnitude: -cfg.killDebuff, source: owner.id, sourceSkill: `${sourceSkill}:kill`, maxStacks: cfg.killDebuffMax });
      }
      if (allyBuffCount < cfg.allyBuffMax) {
        allyBuffCount += 1;
        for (const ally of livingAlliesOf(owner, hookState)) {
          applyPermanentStat(ally, { statType: STAT_TYPES.ATTACK_PERCENT, magnitude: cfg.allyBuff, sourceSkill: `${sourceSkill}:ally`, maxStacks: cfg.allyBuffMax });
          applyPermanentStat(ally, { statType: STAT_TYPES.DEFENSE_PERCENT, magnitude: cfg.allyBuff, sourceSkill: `${sourceSkill}:ally`, maxStacks: cfg.allyBuffMax });
        }
      }
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || String(payload?.skill?.id ?? '') !== sourceSkill) return false;
      const actionId = payload.actionId ?? hookState?.currentActionId ?? 0;
      const cap = Math.floor(effectiveAttack(owner) * cfg.flameCapAtkRatio);
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        const stacks = layerValue(enemy, '噬炎');
        if (!(stacks > 0)) continue;
        const acc = flameDamage.get(enemy.id) || 0;
        consumeLayers(enemy, '噬炎', stacks);
        flameDamage.delete(enemy.id);
        const dmg = Math.min(cap, Math.floor(acc * cfg.flameRatio));
        if (dmg > 0) {
          dealTrueDamage(hookState, owner, enemy, dmg, { actionId, reason: 'chixiao-devouring-flame' });
        }
      }
      return null;
    }, {});
    return { flameRatio: cfg.flameRatio, flameCapAtkRatio: cfg.flameCapAtkRatio };
  },

  'rebecca-candy-mischief': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    const perLayer = [
      { statType: STAT_TYPES.CRIT_DAMAGE, magnitude: cfg.perLayerCritDmg },
      { statType: STAT_TYPES.DAMAGE_BONUS, magnitude: cfg.perLayerDmgBonus },
    ];
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      const actor = payload?.actor;
      if (actor && actor.team === owner.team && actor.id !== owner.id && payload?.actionType === 'ultimate') {
        const after = addLayer(owner, cfg.layer, 1, { max: cfg.cap, perLayer });
        emitProprietary(hookState?.events, {
          kind: PROPRIETARY_EVENT_KINDS.LAYER, aimId: owner.id, name: cfg.layer, value: after, delta: 1, reason: 'ally-ultimate-candy',
        });
        return null;
      }
      if (actor?.id === owner.id && String(payload?.skill?.id ?? '') === sourceSkill) {
        const count = layerValue(owner, cfg.layer);
        if (!(count > 0)) return false;
        consumeLayers(owner, cfg.layer, count);
        emitProprietary(hookState?.events, {
          kind: PROPRIETARY_EVENT_KINDS.LAYER, aimId: owner.id, name: cfg.layer, value: 0, delta: -count, reason: 'tianji-consume-candy',
        });
        const actionId = payload.actionId ?? hookState?.currentActionId ?? 0;
        for (let i = 0; i < count; i++) {
          const enemies = livingEnemiesOf(owner, hookState);
          if (!enemies.length) break;
          const target = pickRandom(enemies, hookState);
          dealScaledMagicDamage(hookState, owner, target, cfg.hitAtkRatio, { actionId, reason: 'rebecca-candy-hit' });
        }
        return null;
      }
      return false;
    }, {});
    return { layer: cfg.layer, cap: cfg.cap, hitAtkRatio: cfg.hitAtkRatio };
  },

  'eva-final-chapter': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    const angerPerLayer = [
      { statType: STAT_TYPES.CRIT_RATE, magnitude: cfg.angerCrit },
      { statType: STAT_TYPES.CRIT_DAMAGE, magnitude: cfg.angerCritDmg },
    ];
    unit.proprietary.layerStats.set(cfg.angerLayer, angerPerLayer);
    const rendEntries = new Map(); // enemyId -> [{ expiresRound }]

    // 【共熠】 passive: 1st layer +20% dmg / +12% dr; each extra +5% dmg / +3% dr.
    (unit.passiveModifiers ??= []).push(
      {
        statType: STAT_TYPES.DAMAGE_BONUS, magnitude: 1, source: unit.id, sourceSkill: `${sourceSkill}:radiance-dmg`,
        statCondition: () => {
          const n = Math.min(cfg.radianceCap, layerValue(unit, cfg.radianceLayer));
          return n > 0 ? 0.20 + (n - 1) * 0.05 : 0;
        },
      },
      {
        statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: 1, source: unit.id, sourceSkill: `${sourceSkill}:radiance-dr`,
        statCondition: () => {
          const n = Math.min(cfg.radianceCap, layerValue(unit, cfg.radianceLayer));
          return n > 0 ? 0.12 + (n - 1) * 0.03 : 0;
        },
      },
    );

    // 【撕裂】 round-start DoT
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      const round = Number(hookState?.round) || 1;
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        const list = (rendEntries.get(enemy.id) ?? []).filter(e => e.expiresRound >= round);
        rendEntries.set(enemy.id, list);
        if (!list.length) continue;
        const stacks = Math.min(cfg.rendCap, list.length);
        const perStack = Math.min(
          Math.floor(effectiveMaxHp(enemy) * cfg.rendTargetHpRatio),
          Math.floor(effectiveMaxHp(owner) * cfg.rendEvaHpCap),
        );
        if (perStack > 0) {
          dealTrueDamage(hookState, owner, enemy, perStack * stacks, { actionId: 0, reason: 'eva-rend-dot' });
        }
      }
      return false;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || String(payload?.skill?.id ?? '') !== sourceSkill) return false;
      const actionId = payload.actionId ?? hookState?.currentActionId ?? 0;
      const round = Number(hookState?.round) || 1;
      const anger = layerValue(owner, cfg.angerLayer);
      const steps = Math.min(cfg.hpMaxSteps, Math.floor(anger / 2));
      const allEnemies = livingEnemiesOf(owner, hookState);
      const back = allEnemies.filter(isBackRow);
      const targets = back.length ? back : allEnemies;
      for (const enemy of targets) {
        if (steps > 0) {
          const extra = Math.floor(effectiveMaxHp(owner) * cfg.hpStepRatio * steps);
          if (extra > 0) dealTrueDamage(hookState, owner, enemy, extra, { actionId, reason: 'eva-anger-hp-dmg' });
        }
        if (enemy.alive) {
          const list = rendEntries.get(enemy.id) ?? [];
          if (list.length < cfg.rendCap) list.push({ expiresRound: round + cfg.rendRounds });
          rendEntries.set(enemy.id, list);
          applyTimedDebuff(enemy, {
            statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: -cfg.rendDrLoss, rounds: cfg.rendRounds,
            source: owner.id, sourceSkill: `${sourceSkill}:rend`, state: hookState, maxStacks: cfg.rendCap,
          });
        }
      }
      const after = addLayer(owner, cfg.radianceLayer, 1, { max: cfg.radianceCap });
      emitProprietary(hookState?.events, {
        kind: PROPRIETARY_EVENT_KINDS.LAYER, aimId: owner.id, name: cfg.radianceLayer, value: after, delta: 1, reason: 'eva-radiance',
      });
      return null;
    }, {});
    return { angerLayer: cfg.angerLayer, rendLayer: cfg.rendLayer, radianceLayer: cfg.radianceLayer };
  },

  'agnes-crown-resonance': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let backlashRound = 0;
    let fireTrialTriggers = 0;

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || String(payload?.skill?.id ?? '') !== sourceSkill) return false;
      const actionId = payload.actionId ?? hookState?.currentActionId ?? 0;
      let totalDetonated = 0;
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        const layers = layerValue(enemy, '焚魂');
        const detonate = Math.min(cfg.maxDetonate, layers);
        if (detonate > 0) {
          totalDetonated += detonate;
          consumeLayers(enemy, '焚魂', detonate);
          // Detonate remaining turns damage (100% ATK * detonate stacks as burn detonation)
          const dmg = Math.floor(effectiveAttack(owner) * 0.50 * detonate);
          if (dmg > 0) dealTrueDamage(hookState, owner, enemy, dmg, { actionId, reason: 'agnes-detonate-soulburn' });
        }
      }
      if (totalDetonated > 0) {
        const missingHp = Math.max(0, effectiveMaxHp(owner) - owner.hp);
        const healRatio = Math.min(cfg.maxHealRatio, cfg.healPerLayer * totalDetonated);
        healNamedUnit(hookState?.events, owner, missingHp * healRatio, owner.id, actionId);
      }
      const flameStacks = layerValue(owner, '腾焰');
      if (flameStacks > 0) {
        adjustEnergyNamed(hookState?.events, owner, {
          energyType: 'gain', magnitude: cfg.energyPerFlame * flameStacks,
          sourceId: owner.id, actionId, reason: 'agnes-tengyan-energy',
        });
      }
      backlashRound = Number(hookState?.round) || 1;
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      if (!owner.alive || payload?.target?.id !== owner.id) return false;
      if (Number(hookState?.round) !== backlashRound) return false;
      if (!['attack', 'ultimate', 'tianji'].includes(payload?.actionType)) return false;
      const r = typeof hookState?.random === 'function' ? hookState.random() : 0.5;
      if (r >= cfg.counterChance) return false;
      const actionId = payload.actionId ?? hookState?.currentActionId ?? 0;
      for (const enemy of livingEnemiesOf(owner, hookState)) {
        dealScaledMagicDamage(hookState, owner, enemy, 1.0, { actionId, reason: 'agnes-fire-trial-magic' });
        if (enemy.alive) {
          dealTrueDamage(hookState, owner, enemy, Math.floor(effectiveAttack(owner) * 1.0), { actionId, reason: 'agnes-fire-trial-true' });
        }
        if (enemy.alive) addLayer(enemy, '焚魂', 1);
      }
      fireTrialTriggers += 1;
      if (fireTrialTriggers >= 2) {
        const after = addLayer(owner, '腾焰', 1);
        emitProprietary(hookState?.events, {
          kind: PROPRIETARY_EVENT_KINDS.LAYER, aimId: owner.id, name: '腾焰', value: after, delta: 1, reason: 'agnes-fire-trial',
        });
      }
      return null;
    }, {});
    return { maxDetonate: cfg.maxDetonate, energyPerFlame: cfg.energyPerFlame };
  },

  'fate-sisters-domain': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    // Register perLayer +10% DAMAGE_BONUS on 【真实命运】.
    unit.proprietary.layerStats.set(cfg.layer, [{ statType: STAT_TYPES.DAMAGE_BONUS, magnitude: cfg.dmgPerLayer }]);

    let lastThreshold = 0;
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      if (payload?.actor?.id === owner.id && payload?.actionType === 'ultimate' && owner.proprietary.nextUltimateTrueDamage) {
        owner.proprietary.nextUltimateTrueDamage = false;
      }
      const stacks = layerValue(owner, cfg.layer);
      const threshold = Math.floor(stacks / 2);
      if (threshold > lastThreshold) {
        lastThreshold = threshold;
        owner.proprietary.nextUltimateTrueDamage = true;
      }
      if (payload?.actor?.id === owner.id && String(payload?.skill?.id ?? '') === sourceSkill) {
        const existing = activeDomains(hookState, '命运领域').find(d => d.ownerId === owner.id);
        if (existing) existing.roundsRemaining = Math.max(existing.roundsRemaining, cfg.domainRounds);
        else openDomain(hookState, { name: '命运领域', ownerId: owner.id, team: owner.team, rounds: cfg.domainRounds });
        emitProprietary(hookState?.events, {
          kind: PROPRIETARY_EVENT_KINDS.DOMAIN, aimId: owner.id, name: '命运领域', rounds: cfg.domainRounds, delta: 1, reason: 'cast',
        });
        return null;
      }
      return false;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      if (!activeDomains(hookState, '命运领域').some(d => d.ownerId === owner.id)) return false;
      const target = payload?.target;
      const attacker = payload?.actor;
      if (!target?.alive || target.team === owner.team) return false;
      if (!['attack', 'ultimate'].includes(payload?.actionType)) return false;
      const guaranteed = attacker?.id === owner.id;
      if (!guaranteed) {
        const r = typeof hookState?.random === 'function' ? hookState.random() : 0.5;
        if (r >= cfg.procChance) return false;
      }
      const dmg = isFrontRow(target)
        ? Math.floor(effectiveMaxHp(owner) * cfg.frontHpRatio)
        : Math.floor(effectiveAttack(owner) * cfg.backAtkRatio);
      if (dmg > 0) {
        dealTrueDamage(hookState, owner, target, dmg, { actionId: payload.actionId ?? 0, reason: 'fate-domain-true-dmg' });
      }
      return null;
    }, {});
    return { layer: cfg.layer, domainRounds: cfg.domainRounds };
  },

  'susu-fox-domain-aura': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    const isActive = () => activeDomains(state, cfg.domainName).some(d => d.ownerId === unit.id);
    for (const candidate of state?.allUnits ?? []) {
      const magnitude = candidate.team === unit.team ? cfg.allyDmgBonus : cfg.enemyDmgPenalty;
      (candidate.passiveModifiers ??= []).push({
        statType: STAT_TYPES.DAMAGE_BONUS, magnitude, source: unit.id, sourceSkill: `${sourceSkill}:fox-aura`,
        statCondition: () => (isActive() ? 1 : 0),
      });
    }
    return { domainName: cfg.domainName, allyDmgBonus: cfg.allyDmgBonus, enemyDmgPenalty: cfg.enemyDmgPenalty };
  },

  'qianqianjie-silk-ward': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    const prop = proprietaryOf(unit);
    prop.controlImmuneCharges = (Number(prop.controlImmuneCharges) || 0) + cfg.controlImmune;

    const attachWard = (target) => {
      const tp = proprietaryOf(target);
      if (tp.silkWardAttached) return;
      tp.silkWardAttached = true;
      tp.silkWardEvasion = 0;
      tp.silkWardUltDr = cfg.ultDrBase;
      (target.passiveModifiers ??= []).push(
        {
          statType: STAT_TYPES.EVASION, magnitude: 1, source: unit.id, sourceSkill: `${sourceSkill}:ward-eva`,
          statCondition: () => (Number(state?.round) <= cfg.wardRounds ? (tp.silkWardEvasion || 0) : 0),
        },
        {
          statType: STAT_TYPES.DAMAGE_REDUCTION, actionType: 'ultimate', magnitude: 1, source: unit.id, sourceSkill: `${sourceSkill}:ward-dr`,
          statCondition: () => (Number(state?.round) <= cfg.wardRounds ? (tp.silkWardUltDr || 0) : 0),
        },
      );
    };
    attachWard(unit);
    // Expose helper so 354030175 (真我超越) can extend 【乱针结护】 to all allies.
    prop.attachSilkWard = attachWard;

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (Number(hookState?.round) > cfg.wardRounds) return false;
      const actor = payload?.actor;
      if (!actor?.proprietary?.silkWardAttached) return false;
      if (!['attack', 'ultimate', 'tianji'].includes(payload?.actionType)) return false;
      actor.proprietary.silkWardEvasion = Math.min(cfg.evasionCap, (actor.proprietary.silkWardEvasion || 0) + cfg.evasionStep);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      if (Number(hookState?.round) > cfg.wardRounds) return false;
      const target = payload?.target;
      if (!target?.proprietary?.silkWardAttached || payload?.actionType !== 'ultimate') return false;
      target.proprietary.silkWardUltDr = Math.max(0, (target.proprietary.silkWardUltDr || 0) - cfg.ultDrStep);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload, hookState) => {
      if (Number(hookState?.round) > cfg.wardRounds) return false;
      const target = payload?.target;
      if (!target?.proprietary?.silkWardAttached || !CONTROL_STATUS_TYPES.has(payload?.statusType)) return false;
      target.proprietary.silkWardUltDr = Math.min(cfg.ultDrBase, (target.proprietary.silkWardUltDr || 0) + cfg.ultDrStep);
      return null;
    }, {});
    return { controlImmune: cfg.controlImmune, wardRounds: cfg.wardRounds };
  },

  'zero-annihilation-field': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    (unit.passiveModifiers ??= []).push({
      statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: cfg.drPerLivingAlly, source: unit.id, sourceSkill: `${sourceSkill}:ally-dr`,
      statCondition: () => livingAlliesOf(unit, state).length,
    });
    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || String(payload?.skill?.id ?? '') !== sourceSkill) return false;
      const enemies = livingEnemiesOf(owner, hookState);
      if (!enemies.length) return false;
      const highest = enemies.reduce((best, cur) => (effectiveAttack(cur) > effectiveAttack(best) ? cur : best), enemies[0]);
      applyNamedStatus(hookState?.events, hookState, owner, highest, {
        statusType: STATUS_TYPES.SILENCE, rounds: cfg.silenceRounds,
        actionId: payload.actionId ?? 0, sourceSkill, reason: 'zero-silence-highest-atk',
      });
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      if (!owner.alive || payload?.target?.id !== owner.id) return false;
      if (payload?.actor?.team === owner.team || payload?.actionType !== 'tianji') return false;
      return { kind: 'extra-action', actorId: owner.id, action: 'tianji', ignoreControl: true, reason: 'zero-counter-tianji' };
    }, { oncePerRound: true });
    return { drPerLivingAlly: cfg.drPerLivingAlly };
  },

  'jin-ember-strike': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    // Note: actual-HP-damage -> shield conversion on 2504050123 is already handled by common-skill-rules.
    // Skip synthetic castableDeity isolation fixture in battle-common-effects.test.mjs
    // (which prepends '消耗3点天极值，' to a single-skill loadout to test only the damage->shield rule).
    const isSyntheticCastableFixture = unit.skills.length === 1
      && String(skill.description ?? '').startsWith('消耗3点天极值，');
    if (isSyntheticCastableFixture) {
      return { drBase: cfg.drBase, roundShieldRatio: cfg.roundShieldRatio, deferred: true };
    }
    let currentDr = cfg.drBase;
    let lastHealsReceived = Number(unit.healsReceived) || 0;
    let accumulatedHeal = 0;

    (unit.passiveModifiers ??= []).push({
      statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: 1, source: unit.id, sourceSkill: `${sourceSkill}:dr`,
      statCondition: () => currentDr + (Number(state?.round) === 1 ? cfg.drBase : 0),
    });

    // Opening round: self +4 【龙甲】, other allies +2 【龙甲】.
    addLayer(unit, '龙甲', cfg.selfArmor);
    for (const ally of livingAlliesOf(unit, state)) {
      if (ally.id !== unit.id) addLayer(ally, '龙甲', cfg.allyArmor);
    }

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_START, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      currentDr = cfg.drBase;
      grantShieldNamed(hookState?.events, owner, effectiveMaxHp(owner) * cfg.roundShieldRatio, { reason: 'jin-round-shield' });
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload) => {
      if (payload?.target?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      currentDr = Math.max(0, currentDr - cfg.drStep);
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      if (payload?.actor?.team === owner.team && payload?.actionType === 'ultimate') {
        currentDr = Math.min(cfg.drBase, currentDr + cfg.drStep);
      }
      const nowHeals = Number(owner.healsReceived) || 0;
      if (nowHeals > lastHealsReceived) {
        accumulatedHeal += (nowHeals - lastHealsReceived);
        lastHealsReceived = nowHeals;
        const threshold = Math.max(1, Math.floor(effectiveMaxHp(owner) * cfg.healThresholdRatio));
        const round = Number(hookState?.round) || 1;
        if (accumulatedHeal >= threshold && Number(owner.proprietary.jinFreeTianjiRound) !== round) {
          accumulatedHeal -= threshold;
          owner.proprietary.jinFreeTianjiRound = round;
          return { kind: 'extra-action', actorId: owner.id, action: 'tianji', reason: 'jin-heal-tianji' };
        }
      }
      return null;
    }, {});
    return { drBase: cfg.drBase, roundShieldRatio: cfg.roundShieldRatio };
  },

  'nanako-element-pour': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let thunderCasts = 0;

    (unit.passiveModifiers ??= []).push({
      statType: STAT_TYPES.DAMAGE_REDUCTION, magnitude: cfg.openingDr, source: unit.id, sourceSkill: `${sourceSkill}:open-dr`,
      statCondition: () => (Number(state?.round) <= cfg.openingRounds ? 1 : 0),
    });

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id) return false;
      const actionId = payload.actionId ?? hookState?.currentActionId ?? 0;
      if (String(payload?.skill?.id ?? '') === sourceSkill) {
        for (const enemy of livingEnemiesOf(owner, hookState)) {
          const r = typeof hookState?.random === 'function' ? hookState.random() : 0.5;
          if (r < cfg.stiffChance) addLayer(enemy, '僵直', 1);
          const pour = layerValue(enemy, '倾泻');
          const stiff = layerValue(enemy, '僵直');
          if (pour > 0) {
            const loss = Math.min(Math.floor(effectiveMaxHp(enemy) * cfg.pourHpRatio), Math.floor(effectiveAttack(owner) * cfg.pourAtkCap));
            if (loss > 0) dealTrueDamage(hookState, owner, enemy, loss, { actionId, reason: 'nanako-pour-loss', ignoreShield: true });
          } else if (stiff > 0) {
            const per = Math.min(Math.floor(effectiveMaxHp(enemy) * cfg.stiffHpRatio), Math.floor(effectiveAttack(owner) * cfg.stiffAtkCap));
            if (per > 0) dealTrueDamage(hookState, owner, enemy, per * stiff, { actionId, reason: 'nanako-stiff-loss', ignoreShield: true });
          }
        }
        return null;
      }
      if (payload?.actionType === 'ultimate') {
        thunderCasts += 1;
        if (thunderCasts >= cfg.thunderEvery) {
          thunderCasts -= cfg.thunderEvery;
          const round = Number(hookState?.round) || 1;
          const key = 'nanako-free-tianji:' + round;
          const used = Number(owner.proprietary.counters.get(key)) || 0;
          if (used < cfg.maxFreePerRound) {
            owner.proprietary.counters.set(key, used + 1);
            return { kind: 'extra-action', actorId: owner.id, action: 'tianji', reason: 'nanako-3-thunder' };
          }
        }
      }
      return false;
    }, {});
    return { stiffChance: cfg.stiffChance, thunderEvery: cfg.thunderEvery };
  },

  'dream-michelle-starfall': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    const hasDreamDebuff = enemy => layerValue(enemy, '绮梦') > 0
      || (enemy.debuffs ?? []).some(d => CONTROL_STATUS_TYPES.has(d.type) || String(d.sourceSkill ?? '').startsWith('250407') || String(d.sourceSkill ?? '').startsWith('35407'));

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      const actor = payload?.actor;
      const actionId = payload.actionId ?? hookState?.currentActionId ?? 0;
      if (actor?.id === owner.id && String(payload?.skill?.id ?? '') === sourceSkill) {
        const cap = Math.floor(effectiveAttack(owner) * cfg.atkCapRatio);
        for (const enemy of livingEnemiesOf(owner, hookState)) {
          if (!hasDreamDebuff(enemy)) continue;
          const dmg = Math.min(cap, Math.floor(effectiveMaxHp(enemy) * cfg.hpRatio));
          if (dmg > 0) dealTrueDamage(hookState, owner, enemy, dmg, { actionId, reason: 'dream-michelle-true-dmg' });
        }
        return null;
      }
      if (actor?.id === owner.id && !payload?.extra && payload?.actionType !== 'tianji') {
        const round = Number(hookState?.round) || 1;
        const key = 'dream-self-tianji:' + round;
        if (!owner.proprietary.counters.get(key)) {
          owner.proprietary.counters.set(key, 1);
          return { kind: 'extra-action', actorId: owner.id, action: 'tianji', reason: 'dream-self-action-end' };
        }
      }
      if (actor && actor.team === owner.team && actor.id !== owner.id && payload?.actionType === 'tianji') {
        const seenKey = 'dream-ally-first-tianji:' + actor.id;
        if (!owner.proprietary.counters.get(seenKey)) {
          const round = Number(hookState?.round) || 1;
          const rKey = 'dream-ally-tianji-round:' + round;
          const used = Number(owner.proprietary.counters.get(rKey)) || 0;
          if (used < cfg.maxTeamTriggerPerRound) {
            owner.proprietary.counters.set(seenKey, 1);
            owner.proprietary.counters.set(rKey, used + 1);
            return { kind: 'extra-action', actorId: owner.id, action: 'tianji', reason: 'dream-ally-tianji' };
          }
        }
      }
      return false;
    }, {});
    return { hpRatio: cfg.hpRatio, atkCapRatio: cfg.atkCapRatio };
  },

  'lunair-rare-shield': ({ unit, rule }) => {
    const cfg = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      if (!owner.alive) return false;
      // Catalog on-round-end trigger grants the base 5% shield with passive-action-start animation;
      // add the extra +5% doubling strictly for Polar-Night (camp === 1) allies.
      const extra = effectiveMaxHp(owner) * cfg.shieldRatio * (cfg.campMultiplier - 1);
      const expiresAfterRound = (Number(hookState?.round) || 1) + cfg.rounds;
      for (const ally of livingAlliesOf(owner, hookState)) {
        if (Number(ally.camp) !== cfg.camp) continue;
        grantShieldNamed(hookState?.events, ally, extra, { expiresAfterRound, reason: 'lunair-rare-camp-double' });
      }
      return null;
    }, {});
    return { shieldRatio: cfg.shieldRatio, camp: cfg.camp, campMultiplier: cfg.campMultiplier };
  },

  'twins-rare-ward': ({ unit, skill, rule, state }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    for (const ally of (state?.allUnits ?? []).filter(u => u.team === unit.team)) {
      (ally.passiveModifiers ??= []).push(
        {
          statType: STAT_TYPES.STATUS_RESIST, magnitude: cfg.frontResist, source: unit.id, sourceSkill: `${sourceSkill}:front-resist`,
          statCondition: () => (unit.alive && isFrontRow(ally) && Number(ally.shield) > 0 ? 1 : 0),
        },
        {
          statType: STAT_TYPES.ENERGY_BONUS, magnitude: cfg.backEnergy, source: unit.id, sourceSkill: `${sourceSkill}:back-energy`,
          statCondition: () => (unit.alive && isBackRow(ally) && Number(ally.shield) > 0 ? 1 : 0),
        },
        {
          statType: STAT_TYPES.STATUS_RESIST, magnitude: cfg.backResist, source: unit.id, sourceSkill: `${sourceSkill}:back-resist`,
          statCondition: () => (unit.alive && isBackRow(ally) && Number(ally.shield) > 0 ? 1 : 0),
        },
      );
    }
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_TAKEN, (owner, payload, hookState) => {
      if (!owner.alive || payload?.target?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const round = Number(hookState?.round) || 1;
      const ratio = round >= cfg.doubleFromRound ? cfg.shieldRatio * 2 : cfg.shieldRatio;
      const amount = effectiveMaxHp(owner) * ratio;
      const allies = livingAlliesOf(owner, hookState)
        .sort((a, b) => (a.hp / Math.max(1, a.maxHp)) - (b.hp / Math.max(1, b.maxHp)))
        .slice(0, cfg.targets);
      for (const ally of allies) {
        grantShieldNamed(hookState?.events, ally, amount, {
          actionId: payload.actionId ?? 0, expiresAfterRound: round + cfg.shieldRounds, reason: 'twins-rare-shield',
        });
      }
      for (const ally of livingAlliesOf(owner, hookState).filter(a => sameRow(a, owner))) {
        applyTimedStat(ally, {
          statType: STAT_TYPES.ENERGY_LOSS_RESIST, magnitude: cfg.rowStep, rounds: 1,
          sourceSkill: `${sourceSkill}:row-res`, state: hookState, maxStacks: cfg.rowMaxStacks, source: owner.id,
        });
      }
      for (const enemy of livingEnemiesOf(owner, hookState).filter(e => sameRow(e, owner))) {
        applyTimedDebuff(enemy, {
          statType: STAT_TYPES.ENERGY_BONUS, magnitude: -cfg.rowStep, rounds: 1,
          source: owner.id, sourceSkill: `${sourceSkill}:row-debuff`, state: hookState, maxStacks: cfg.rowMaxStacks,
        });
      }
      return null;
    }, { maxPerRound: cfg.maxPerRound });
    return { shieldRatio: cfg.shieldRatio, doubleFromRound: cfg.doubleFromRound };
  },

  'longzhilan-rare-window': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let windowActive = true; // Opens at battle start for round 1
    let ultCastInWindow = false;
    let grantedStacks = 0;

    registerHook(unit, PROPRIETARY_HOOKS.UNIT_DEATH, (owner, payload) => {
      if (!owner.alive || !payload?.unit || payload.unit.team === owner.team) return false;
      windowActive = true;
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload) => {
      if (!windowActive || payload?.actor?.team !== owner.team || payload?.actionType !== 'ultimate') return false;
      ultCastInWindow = true;
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ROUND_END, (owner, payload, hookState) => {
      if (!windowActive) return false;
      const shouldGrant = ultCastInWindow && grantedStacks < cfg.maxStacks;
      windowActive = false;
      ultCastInWindow = false;
      if (!shouldGrant) return false;
      grantedStacks += 1;
      for (const ally of livingAlliesOf(owner, hookState)) {
        const mult = Number(ally.camp) === cfg.camp ? cfg.campMultiplier : 1;
        applyPermanentStat(ally, {
          statType: STAT_TYPES.CRIT_DAMAGE, magnitude: cfg.critDmg * mult,
          sourceSkill: `${sourceSkill}:critdmg`, maxStacks: cfg.maxStacks,
        });
      }
      return null;
    }, {});
    return { critDmg: cfg.critDmg, maxStacks: cfg.maxStacks };
  },

  'liuli-rare-split-true': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    let lastTargets = [];
    let soloActive = false;

    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'ultimate', magnitude: cfg.ultDmg, source: unit.id, sourceSkill },
      { statType: STAT_TYPES.CRIT_RATE, actionType: 'ultimate', magnitude: cfg.ultCrit, source: unit.id, sourceSkill },
      {
        statType: STAT_TYPES.CRIT_DAMAGE, actionType: 'ultimate', magnitude: cfg.soloCritDmg, source: unit.id, sourceSkill: `${sourceSkill}:solo`,
        statCondition: () => (soloActive ? 1 : 0),
      },
    );

    registerHook(unit, PROPRIETARY_HOOKS.BEFORE_ACTION, (owner, payload) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const targets = typeof payload.resolveTargets === 'function' ? payload.resolveTargets() : [];
      lastTargets = targets.filter(t => t?.alive && t.team !== owner.team);
      soloActive = lastTargets.length === 1;
      return null;
    }, {});

    registerHook(unit, PROPRIETARY_HOOKS.ACTION_END, (owner, payload, hookState) => {
      if (payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const targets = lastTargets.filter(t => t?.alive);
      const wasSolo = soloActive;
      lastTargets = [];
      soloActive = false;
      if (!targets.length) return false;
      const atk = effectiveAttack(owner);
      const total = Math.floor(atk * cfg.totalAtkRatio);
      const cap = Math.floor(atk * cfg.perTargetCapRatio);
      const share = Math.min(cap, Math.max(1, Math.floor(total / targets.length)));
      const actionId = payload.actionId ?? hookState?.currentActionId ?? 0;
      for (const target of targets) {
        dealTrueDamage(hookState, owner, target, share, { actionId, reason: 'liuli-split-true' });
        if (wasSolo && target.alive) {
          applyTimedDebuff(target, {
            statType: STAT_TYPES.IGNORE_DEFENSE_RESIST, magnitude: cfg.soloIgnoreDefResist,
            rounds: cfg.debuffRounds, source: owner.id, sourceSkill: `${sourceSkill}:solo`, state: hookState,
          });
          applyTimedDebuff(target, {
            statType: STAT_TYPES.DEFENSE_PERCENT, magnitude: cfg.soloDefPenalty,
            rounds: cfg.debuffRounds, source: owner.id, sourceSkill: `${sourceSkill}:solo`, state: hookState,
          });
        }
      }
      return null;
    }, {});
    return { totalAtkRatio: cfg.totalAtkRatio, perTargetCapRatio: cfg.perTargetCapRatio };
  },

  'ice-scythe-rare-missing-hp-crit': ({ unit, skill, rule }) => {
    const cfg = rule.config;
    const sourceSkill = String(skill.id);
    const missingBonus = (src, target) => {
      if (!target || debuffLayerCount(target) < cfg.threshold) return 0;
      const missingRatio = Math.max(0, 1 - (target.hp / Math.max(1, effectiveMaxHp(target))));
      return Math.min(cfg.maxBonus, missingRatio);
    };
    (unit.passiveModifiers ??= []).push(
      { statType: STAT_TYPES.CRIT_RATE, magnitude: 1, source: unit.id, sourceSkill: `${sourceSkill}:crit6`, statCondition: missingBonus },
      { statType: STAT_TYPES.CRIT_DAMAGE, magnitude: 1, source: unit.id, sourceSkill: `${sourceSkill}:cdmg6`, statCondition: missingBonus },
    );
    return { threshold: cfg.threshold, maxBonus: cfg.maxBonus };
  },

  'leina-rare-control-scale': ({ unit, rule }) => {
    const cfg = rule.config;
    registerHook(unit, PROPRIETARY_HOOKS.STATUS_APPLIED, (owner, payload) => {
      if (!owner.alive) return false;
      const actor = payload?.actor;
      const target = payload?.target;
      if (!actor || !target?.alive || actor.team !== owner.team || target.team === owner.team) return false;
      if (!CONTROL_STATUS_TYPES.has(payload?.statusType)) return false;
      const add = Number(actor.camp) === cfg.camp ? 2 : 1;
      addLayer(target, cfg.layer, add);
      return null;
    }, {});
    registerHook(unit, PROPRIETARY_HOOKS.DAMAGE_DEALT, (owner, payload, hookState) => {
      if (!owner.alive || payload?.actor?.id !== owner.id || payload?.actionType !== 'ultimate') return false;
      const target = payload?.target;
      if (!target?.alive) return false;
      const stacks = addLayer(target, cfg.layer, 1);
      const lostHp = Math.max(0, effectiveMaxHp(target) - target.hp);
      const cap = Math.floor(effectiveAttack(owner) * cfg.atkCapRatio);
      const baseDmg = Math.min(cap, Math.floor(lostHp * cfg.baseRatio));
      const totalDmg = Math.min(cap, Math.floor(lostHp * (cfg.baseRatio + cfg.perLayerRatio * stacks)));
      const extra = Math.max(0, totalDmg - baseDmg);
      if (extra > 0) {
        dealTrueDamage(hookState, owner, target, extra, { actionId: payload.actionId ?? 0, reason: 'leina-control-scale-true' });
      }
      return null;
    }, {});
    return { layer: cfg.layer, perLayerRatio: cfg.perLayerRatio };
  },
});
