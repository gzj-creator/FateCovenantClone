# SK2：剩余 142 项英雄专精/终结技近似项按批次 1:1 精细化修复记录

- 编号：`SK2`
- 日期：2026-12-05
- 分支 / 工作树：`fix/peak-tower-full-20261205`（`f:\projects\FateCovenantClone\.worktree\fix-peak-tower-20261205`）
- 关联规则：`AGENTS.md`（全部玩法 1:1 还原原游戏细节）、`BUG-MEMORY.md`（S01–S12v、B1–B17、AF1/AF2/SK1）

## 1. 现象与触发

- 在完成 `SK1`（10 项高危技能错误修复）后，全 77 英雄 `audit-skill-descriptions.mjs` 中仍有 **142 项英雄专属专精与终结技/稀有技**处于 `explicit-approximation` 近似或未完整执行状态（按类别拆为 A 批 28 项天极/稀有/SSR 终结技、B 批 29 项混沌 UR 专精、C 批 45 项天极 UR 专精、D 批 40 项 SSR/SR/R 专精）。
- 典型具体偏差包括但不限于：
  - 圣棺裁决专精 `343040175`（虔心受洗）旧实现误把 `-20% crit-resist` 挂到自身而非处于【赎罪之棺】的敌方单位；
  - 蜜雪儿专精 `333050175`（嘎嘣脆）未对【冰冻】敌人附加 `+20%` 受暴击伤害；
  - 咩咩医生 `341030175` 误治疗最高血量而非最高攻击友方；
  - 露奈尔稀有 `6103010109` 缺少极夜阵营（`camp=1`）双倍护盾；灾祸双子稀有 `6103030103` 缺少第 3 回合护盾翻倍、同排能量抗性/削减与持盾前后排光环；剑心琉璃稀有 `6203030106` 缺少 120% 攻均摊真伤（单人封顶 90%）与单目标追加削弱；冰镰使徒稀有 `6303020105` 缺少 `>=6` 层减益按已损生命提升双暴（上限 25%）；
  - 混沌/天极 UR 的领域增减伤、专属层数、处决偷攻、无视护盾、免死、驱散/净化、行动优先级削减、控制免疫次数/概率、首回合免疫控制与真伤倍率/减免等机制此前仅以占位触发近似。

## 2. 证据路径

- 原始技能目录：`personal-server/config/skill-database.json`（77 英雄 / 573 唯一技能）
- 职业与阵营表：`personal-server/config/hero-tables.mjs`（确认 `profession`: 1=强攻, 2=冲锋, 3=辅助, 4=防御；`camp`: 1=极夜, 2=古域, 3=元素, 4=圣堂, 9=混沌）
- 技能描述审计工具：`tools/audit-skill-descriptions.mjs`
- 既有约束：`agent/workflow/fixes/BUG-MEMORY.md`（S12b 隔离 `4040401/2404040123`、S12j 爱蜜莉 0 玫瑰不发伪真伤、S12v 单行动单 `106`、B9 条件被动走 `passiveModifiers`）

## 3. 根因

1. 早期通用效果执行器缺少若干原版机制原语：控制免疫（首回合 / 次数 / 概率）、免疫减能、技能受击免疫次数、条件免死（`canSurviveFatal`）、终结技真伤转换（`nextUltimateTrueDamage`）、终结技无视护盾（`ultimateIgnoresShield`）、真伤倍率与真伤承伤减免（`trueDamageMultiplier` / `trueDamageTakenReduction`）。
2. `skill-integration.mjs:registerUnitTriggers` 原逻辑在 `proprietaryTriggerAllowed` 返回 `false` 时直接跳过 `unit.triggers.push(...)`，一旦新规则启用 `replaceTriggers: true` 会令 14 份静态 `hero-*-skill-validation.test.mjs` 的触发计数断言失配；若误用 `replaceTriggers: true` 覆盖自带 `passive-action-start` 客户端动画的回合初/回合末目录触发（如露奈尔 `6103010109`、苏苏 `354020172`），还会丢失战报被动动画窗口。
3. 真伤倍率乘法存在 IEEE-754 浮点精度边界（`400 * 1.15 === 459.99999999999994`，直接 `Math.floor` 少 1 点）。

## 4. 修复内容与影响范围

### 引擎与共享原语（零漂移，未激活时不额外消耗 RNG）
- `personal-server/game/effects/proprietary-state.mjs`：`absorbDamage` 支持 `ignoreShield` 与 `state.canSurviveFatal(unit)`。
- `personal-server/game/effects/effect-executor.mjs`：支持 `immuneEnergyLoss`、`nextUltimateTrueDamage`、`ultimateIgnoresShield`、`immuneSkillHits`、`controlImmuneRound1` / `controlImmuneCharges` / `controlImmuneChance`、`trueDamageMultiplier` / `trueDamageTakenReduction`（含 `+1e-9` 防浮点少 1）。
- `personal-server/game/effects/skill-integration.mjs`：将 `proprietaryTriggerAllowed(skill, t) === false` 改为标记 `supersededByProprietary: true` 并在 `processTriggers` 跳过执行，既杜绝运行期重复生效，又保留 77 英雄静态触发元数据计数不回退。
- `personal-server/game/effects/proprietary-helpers.mjs`：抽取共享无副作用原语（S12v 安全真伤 `dealTrueDamage`、法伤、洁净/驱散、前后排/同排、层数/护盾/治疗/能量）。

### 4 批次模块化规则（合并入 `personal-server/game/effects/proprietary-rules.mjs`）
- **Batch A（28 项天极/稀有/SSR 终结技）**：`personal-server/game/effects/proprietary-rules-ults.mjs`（爱蜜莉玫瑰回血与粉/白余香、赤霄噬炎 30% 累积真伤封顶 180% 攻与击杀攻防、幽艳瑞贝卡糖果追击、伊娃怒势/撕裂/共熠、阿涅斯焚魂引爆/腾焰/反噬火刑、命运三姝真实命运转真伤与命运领域前后排真伤、苏苏狐魅领域 ±20% 终伤、千千结首控免疫与乱针结护、零存活减伤/静默最高攻/受天极反手天极、烬龙甲/动态减伤/回合盾/累疗免费天极、奈奈子僵直/倾泻生命流失与 3 次绯梦惊雷免费天极、绮梦·蜜雪儿条件真伤与队友天极追击、露奈尔极夜双倍护盾保留目录动画、灾祸双子 3 回合翻倍与前后排持盾光环、龙之澜 1 回合窗口暴伤、剑心琉璃 120% 攻均摊真伤封顶 90% 与单目标削弱、冰镰使徒 `>=6` 层减益已损生命双暴、武神蕾娜控制叠层 +4%/层真伤）。
- **Batch B（29 项混沌 UR 专精 5040101–5040701）**：`personal-server/game/effects/proprietary-rules-chaos-mastery.mjs`（夜璃潜伏命中/退出减伤传递与免疫+全队 1000 能量 1 天极、苏苏复制破防增伤与首动全队 1000 能量、千千结冲锋半额光环/<20% 处决偷攻/全队乱针结护与首天极必暴、零超凡耗尽净化回能/前 2 回合免死+终结技净化 3 减益/无视禁复活复活+全队 3 天极 3 次免疫+天极驱散 3 增益、烬保留龙魂+100% 命中/无视护盾+<25% 处决、奈奈子流星火雨僵直转倾泻/迪迪退场无视减疗回满血/反击削防、绮梦·蜜雪儿极寒幽隐偷攻/首回合 100% 抗控/50% 抗控/行动优先级 -1/首退 50% 再入）。
- **Batch C（45 项天极 UR 专精 1040101–4040301）**：`personal-server/game/effects/proprietary-rules-apex-mastery.mjs`（弥撒魔能全套与 115% 真伤、爱蜜莉粉/白玫瑰与驱散真伤并严守 S12j、伊丽丝魂护盾/团队减伤终伤/8 魂永眠、赤霄前两终结技/全终结技必暴与暴击转暴伤破防、幽艳瑞贝卡糖果生命伤/400 能量/天极值与削减伤/首技 60% 暴破、伊娃灵犀协狩/护盾翻倍/回合末追击/破盾均摊、阿涅斯出手前焚魂/持续伤 +40% 额外结算/全队 -40% 真伤承伤/永久破防、命运三姝无门槛全真伤+130% 真伤/层数暴击、汐夜月光真伤/受终结技反击与群疗/100 层月光返还与 +20% 生命上限）。
- **Batch D（40 项 SSR/SR/R 专精）**：`personal-server/game/effects/proprietary-rules-ssr-mastery.mjs`（修复圣棺裁决 `343040175` 误挂自身、蜜雪儿冰冻 +20% 受暴伤、咩咩医生治疗最高攻友方、辉光神女首回合末 100 能量、铁拳莫林降敌异常与减能抗性、单次受击 -15% / 单次终结技 +15% `trigger-count`、炎拳锁链、厉火 30% 真随机燃烧、健壮 +5% `MAX_HP_PERCENT`、超群技艺 +10% `STATUS_HIT/RESIST`、赫拉降回能、天启圣裁减伤、武神蕾娜 5 层叠伤、薇尔精准目标回血）。
- 同步修复两份既有临时 TCP 测试（`battle-common-effects-production.test.mjs`、`battle-elitemission-loop.test.mjs`）的 `request()` 过滤 EN1 异步 `seq=0` 推送包。

## 5. 验证等级

- **组件与行为测试（Windows 本地）**：新增 4 套行为测试 `skill-batch-{a-ults,b-chaos-mastery,c-apex-mastery,d-ssr-mastery}.test.mjs`；全量运行全部 106 个战斗/效果/技能与 77 英雄校验测试文件，**1,752 项中 1,749 通过、0 失败、3 跳过**；`node tools/audit-skill-descriptions.mjs` 验证 `errors === 2`（仅 S12b 隔离项 `2404040123`）、`fail-closed === 2`、无新增错误。
- **远端 Linux 回归与命令审计**：在 `ubuntu@140.143.142.251` 远端工作树 `/data/projects/FateCovenantClone/.worktree/fix-chapter4-common-task-20261203/personal-server` 执行全部 4 批次 + 高危技能 + 助战羁绊 + 战斗核心 + 临时 TCP + 77 英雄校验共 **1,624 / 1,624 全部通过（0 失败）**；`npm run check:command-dispatch` 通过（`unrouted: 0`）。
- **命运一服部署验证**：上线前通过 `VACUUM INTO` 完成一致 SQLite 备份与文件备份（`/data/game/backups/sk2-142-skills-20261205-225046/game.sqlite`，2.1M），LF 同步至 `/data/game/realms/1/release/game/effects/`，重启 `fate-covenant-realm-1@data-game.service` 后确认状态 `active/running`、新 PID `1241498`、五端口监听正常（`18880/18881/18882/19090` + loopback `127.0.0.1:18883`）、`PRAGMA quick_check = ok`。
- **APK 真机验收**：本轮未操作真机实战，待用户在游戏内实际出战验收。

## 6. 防复发措施

1. 新增 4 套端到端行为回归测试（`skill-batch-a-ults.test.mjs`、`skill-batch-b-chaos-mastery.test.mjs`、`skill-batch-c-apex-mastery.test.mjs`、`skill-batch-d-ssr-mastery.test.mjs`），逐条校验每条规则与真实 `skill-database.json` 文案匹配并验证实际数值效果。
2. 禁止在 `registerUnitTriggers` 直接丢弃被专有规则替代的目录触发器，统一采用 `supersededByProprietary: true` 在 `processTriggers` 跳过执行，既防双倍触发又护住 77 英雄静态校验；对本身已有精确 `passive-action-start` 客户端动画的回合初/末目录触发（如 `6103010109`、`354020172`），专有规则只补增量条款不覆写原动画触发。
3. 真伤倍率乘法统一加 `+ 1e-9` 防 IEEE-754 向下取整少 1。
4. 涉及 `{0}` 未解出原表模板的技能（如 `6103010109`/`6203020109`/`6403050105`/`354040171`/`354050172`/`354050174`）显式写入 `limitations`，绝不伪造未取证的 Buff TID 或常数伤害。

## 7. 未验证项与已知边界

- `4040401` 千千结 `2404040123` 及相关错属汐夜文案继续按 S12b 隔离，不纳入实现。
- 未解出的 `{0}` 占位（`AbilityBuffDes` 缺失）均保留在各自规则的 `limitations` 中记录，待原表进一步取证后升级。
- 实机战报表现与各英雄实战手感待 APK 真机验收。
