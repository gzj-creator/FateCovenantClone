# AF1 / AF2 / SK1：助战羁绊界面占位文本/助阵报错、全量 29 组助战战斗能力实装与全 77 英雄 573 技能审计修复

日期：2026-12-05（Asia/Shanghai）
工作区：`f:\projects\FateCovenantClone\.worktree\fix-peak-tower-20261205`（分支 `fix/peak-tower-full-20261205`）
远端同步：`/data/projects/FateCovenantClone/.worktree/fix-chapter4-common-task-20261203` 与 `/data/game/realms/1/release`

---

## 1. 现象与触发

1. **AF1（图鉴羁绊显示 `[已激活] 文本文本` 且点击「助阵」无响应/不生效）**：
   - 用户在真机（OnePlus PKR110 `cf103355`，`com.jzyx.ps`）点开夜璃（`5040101`）的助战羁绊弹窗（`SoulHeroLineupFetterForm`）时，下方图鉴羁绊区残留预设占位文案 `[已激活] 文本文本`，点击「助阵」（`_ctnAssist`）无生效。
2. **AF2（助战羁绊在战斗中未按文本生效）**：
   - `hero-fetter-rules.mjs` 仅读取 `FetterEffectDragon.attr`，从未接通 29 组 87 档的 `ability` 战斗技能；7 位混沌/超凡 UR（夜璃、苏苏、千千结、零、烬、奈奈子、绮梦·蜜雪儿）的 `attr` 全为 `[[54,0],[66,0]]`，实际战斗 0 加成。
   - 同时主线战斗 `Fight.lineup` 为 `76` 时，`mission-fight-service.mjs` 按 `config.fight.lineup` 读取 `playLineups[76]` 覆盖了玩家在主线阵容 `type=1` 保存的 `fetter_tid`，导致主线战斗丢助战绑定。
3. **SK1（全 77 英雄 / 573 独特技能按原文核查与高危缺陷修复）**：
   - `node tools/audit-skill-descriptions.mjs` 扫出 77 英雄、573 独特技能中存在 12 条 `severity=error` 与 11 条 `fail-closed` 项（含用户主力夜璃 `2504010123` `【虚像蛇影】` 闪避光环/回血转盾/回能/无视防御未实装，爱蜜莉、伊丽丝、莉莉丝、圣棺裁决、命运三姝、奈奈子、影之菖蒲与汐夜缺失核心机制）。

---

## 2. 证据路径

- 真机截图：`C:\Users\gzj\.gemini\antigravity\brain\a2d31492-798d-47b5-9178-637adecdb652\scratch\device-fetter-20261205\screen2.png`
- 真机日志（`Info_2026_12_05- -21_04_55.txt:589–635`）：
  ```
  HeroTable.TeamSuggest(0) is nil!
  input\TeamSuggestUtil.lua.txt:140: attempt to index a nil value
    in 'GetCurTeamCamp' <- SoulHeroLineupFetterInfoNode.lua.txt:151 'RefreshState' <- SoulHeroLineupFetterForm
  ```
- 原官方登录抓包基线：`personal-server/fixtures/login-modules.seed.json`（模块 10 槽 7 `pb_hero_team_suggest.select = 100`）
- 客户端 Lua 源码：`SoulHeroLineupFetterForm.lua.bin`、`SoulHeroLineupFetterInfoNode.lua.bin`、`TeamSuggestUtil.lua.bin`
- 原中文描述表：`analysis/scratchpad/defeat-power-20261114/sub-first-language.bin` + `FetterTable.Fetter` / `FetterEffectDragon`
- 全量 77 英雄技能审计报告：`analysis/reports/skill-description-audit.json`

---

## 3. 根因

1. **AF1**：`team-suggest-service.mjs` 初始化 `pb_hero_team_suggest.select = 0`，而 `HeroTable.TeamSuggest` 无 `tid=0` 行（首行为 `100`）。`SoulHeroLineupFetterForm:OnOpen()` 先执行 `_RefreshSpFetter()` 再执行 `_ShowNormalFetter()`；`_RefreshSpFetter()` 内部调用 `TeamSuggestUtil.GetCurTeamCamp()` 读取 `HeroTable.TeamSuggest(0)` 抛 Lua 空表异常，中断 `OnOpen`，留下 prefab 默认占位文字 `[已激活] 文本文本`，点击「助阵」再次抛同一异常阻止保存 `fetter_tid`。
2. **AF2**：
   - `hero-fetter-rules.mjs` / `lineup-fetter.mjs` 只转发 `FetterEffectDragon.attr`，完全未执行 87 档 `ability`；且 `Fetter.dragon` 的 `baseId` 编码规则为 `partnerTid * 100`（如夜璃 `5040101 <- 2020401` 对应 `202040100`）。
   - `mission-fight-service.mjs` 的 `requestedMembers` 将主线 `Fight.lineup=76` 优先于主线阵容 `type=1`，当玩家在 `type=1` 绑定助战而 `type=76` 仍是旧快照时，战斗中丢失 `fetter_tid`。
   - 战斗引擎缺少 `IGNORE_DEFENSE_RESIST`（无视防御抵抗）、`ENERGY_LOSS_RESIST`（减能抗性）、闪避判定（`EVASION - HIT_RATE` / `guaranteedDodge`）和 `PROPRIETARY_HOOKS.DODGE`，且 `DAMAGE_TAKEN`/`DAMAGE_DEALT` 过度限制为仅触发受击者/攻击者自身，阻断了全队光环与领域监听。
3. **SK1**：`proprietary-rules.mjs` 尚未覆盖 10 项高危技能核心机制（夜璃 `2504010123`、爱蜜莉 `2104020123`/`314020175`、伊丽丝 `2104030123`、莉莉丝 `6303060111`、圣棺裁决 `6403040106`、命运三姝 `2404020123`/`344020173`、奈奈子 `354060171`、影之菖蒲 `6202060112` 及汐夜 `2404030123` 的 20/40/60 月光阈值）。

---

## 4. 修复内容与影响范围

- **AF1**：
  - `personal-server/game/team-suggest-service.mjs`：新增 `defaultTeamSelect(heroTables)` 默认返回 `100`，`buildLoginValue()` 自动修复缺失或非法的 `select = 0` 为 `100` 并保留合法玩家选择。
- **AF2**：
  - `personal-server/game/effects/effect-types.mjs`、`effect-executor.mjs`、`proprietary-state.mjs`：新增 `IGNORE_DEFENSE_RESIST`、`ENERGY_LOSS_RESIST`、`statCondition` 动态条件修饰、`effectiveDodgeChance`、`guaranteedDodge` 与 `PROPRIETARY_HOOKS.DODGE`（当闪避率与必闪均为 0 时绝不消耗 RNG，保持零随机漂移）。
  - `personal-server/game/effects/assist-fetter-skills.mjs`（新增）：完整实装 29 组 87 档助战羁绊能力（27 组可验证配对按 `partnerTid * 100` 全覆盖，2 组 `4040401` 千千结错属汐夜文案按 S12b 显式隔离）。
  - `personal-server/game/hero-fetter-rules.mjs`、`lineup-fetter.mjs`、`battle-engine.mjs`、`mission-fight-service.mjs`、`pvp-battle.mjs`：打通 `lineupFetterActive`、`assistFetter`、`baseQuality`；修复 `requestedMembers` 主线默认用 `type=1` 并合并主线 `fetter_tid` 兜底；放开 `DAMAGE_TAKEN`/`DAMAGE_DEALT` 全队观察者钩子。
- **SK1**：
  - `personal-server/game/effects/proprietary-rules.mjs`：实装上述 10 项高危英雄技能机制（严格遵守 S12b 隔离 `2404040123` 与 S12j 零玫瑰不造伪伤害）。
  - `personal-server/test/battle-proprietary-production.test.mjs`：修复 TCP `request()` 跳过 `seq=0` 异步推送包（如 EN1 体力消耗 `2000` 推送）。
- **原表/文案已知差异记录（保持原表数值，不私改原客户端表）**：
  - `[10]` 阿涅斯 `3040201 <- 3030401` 剪刀新娘：原表 `attr` 为抗暴 `25%/30%/35%`，原中文文案三档均写作 `25%`。
  - `[20]` 伊丽丝 `1040301 <- 1020201` 猎魔人：原表 `attr` 为 `[[11, 2500/3000/3500]]`（暴击率），原中文文案写作抗暴率。
  - `[17/18]` `4040401` 千千结：原表复制汐夜文案与机制，按 S12b 仅保留表 `attr`，隔离战斗技能。

---

## 5. 验证等级

- **组件测试**：
  - `assist-fetter-skills.test.mjs`：8/8 通过（核验全部 29 组 87 档零漏配、0★/5★/10★ 数值递增、天极/混沌增幅、动态叠层与回合重置、S12b 隔离）。
  - `skill-error-fixes-20261205.test.mjs`：7/7 通过（覆盖夜璃、爱蜜莉含 S12j 反例、伊丽丝、莉莉丝、圣棺裁决、命运三姝、奈奈子实际战斗数值）。
  - `team-suggest-service.test.mjs`：8/8 通过（含 `select=0 -> 100` 自动修复与真实 TCP `88801-88803`）。
  - 全量 77 英雄技能验证 + 专有机制 + 羁绊 + 主线/爬塔回归：**1,622 / 1,622 PASS，0 FAIL**。
  - 技能文案审计 `node tools/audit-skill-descriptions.mjs`：`errors` 由 **12 → 2**（仅剩按 S12b 隔离的 `4040401` `2404040123`），`fail-closed` 由 **11 → 2**（`2404040123` + `2404030123` 跨角色复用提示）。
- **临时 TCP**：`hero-bond-gateway.test.mjs`、`team-suggest-service.test.mjs`、`battle-proprietary-production.test.mjs`、`battle-peaktower-loop.test.mjs` 全部通过。
- **远端 Linux 部署验收（命运一服 `140.143.142.251`）**：
  - 一致备份：`/data/game/backups/assist-fetter-20261205-214055` 与 `/data/game/backups/skill-audit-20261205-215032`（`VACUUM INTO` `quick_check: ok`）。
  - 远端 Linux 回归：**38/38** + **278/278** 全部通过，`npm run check:command-dispatch` 通过（`unrouted: 0`）。
  - `fate-covenant-realm-1@data-game.service`：`active`，新 PID `1212797`，五端口监听正常（`18880/18881/18882/19090` + loopback `127.0.0.1:18883`），`live quick_check: ok`。
- **APK 真机**：待用户在 PKR110 重新登录一服后验证（重登获取修复后的 `TeamSuggest.select=100`，打开夜璃助战界面确认 `[已激活] 文本文本` 消失、「助阵」成功保存并在战斗中生效）。

---

## 6. 防复发措施

1. `team-suggest-service.test.mjs` 锁定登录回包 `select=0` 自动修复为 `HeroTable.TeamSuggest` 首个有效行 `100`，并保留合法选择（如 `200`）。
2. `assist-fetter-skills.test.mjs` 逐表断言 `FetterTable.Fetter.dragon` 全部 29 组 87 档必须显式归入已实现或 S12b 隔离清单，且 `applyLineupFetters` 校验未上阵生效/已上阵失效。
3. `skill-error-fixes-20261205.test.mjs` 对 10 项高危技能做真实 `simulateBattle` 行为与数值断言（非仅查目录存在），保留 S12j 零玫瑰不造伪伤害反例。
4. `effect-executor.mjs` 与 `battle-engine.mjs` 仅在 `evasion > 0` 或 `guaranteedDodge > 0` 时消耗闪避随机数，保证未启用闪避的既有战斗种子 100% 确定性不漂移。

---

## 7. 未验证项与已知边界

- **APK 真机视觉与实战复验**尚未执行（须用户重登刷新模块 10 槽 7）。
- 全量 573 独特技能中仍有 238 项标记为 `explicit-approximation`（其中 63 项为原客户端无描述的 `691000xxxx` 异化占位、4 项职业兜底普攻、29 项通用突破被动、142 项英雄专精/终结技局部细节近似），无 `severity=error` 冲突；后续可按单英雄批次继续逐项精细化。
