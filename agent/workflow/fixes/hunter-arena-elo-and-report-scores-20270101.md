# HA1：荣耀排位战（84005）加减分未按 ELO 计算、对手分错用 2200 上限且战报 `def_change` 误抄玩家分数

- 日期：2027-01-01
- 编号：HA1
- 状态：服务端修复与本地测试完成，待合入 `main` 并部署命运一服；APK 真机待用户验收

## 1. 现象与触发

- 用户反馈：`荣耀排位战胜利加分和对手减分是不是做的有bug，检查一下`。
- 线上库只读核对（`/data/game/realms/1/data/game.local-only.sqlite`）：角色 `700001` 战绩 `old_score=1100, new_score=1090, score_change=-10, enemy_id=-303`（`BotLib[303].score=2200`）。

## 2. 证据路径

- `personal-server/game/hunter-arena-service.mjs`：
  - 第 264–265 行 `reportsOf()` 将 `atk_change` 与 `def_change` 均填成玩家的 `row.old_score / row.new_score`（且 `hunter_arena_reports` 表未持久化对手分数与段位变化），导致战报列表里双方同增同减。
  - 第 486 行硬编码 `const delta = won ? 30 : -10`，未接入 `HunterArenaTable.Const`（`elo_k=100`、`min_win_gain=5`、`min_score=1000`）与 `HunterArenaTable.Level`（`integral_diff_limit=800..1200`、`elo_index_fix=800..0`）。
  - 第 513–514 行直接取 `BotLib.score`（`2200/2400` 匹配上限）作为 `def_change.old_score`，未按 `Level.range`（`[-100, +100]`）生成段位匹配分，且 `def_change.new_score` 用 `Math.max(0, ...)` 而非 `min_score (1000)`。
- 静态表：`docs/gameplay-operations/rules/tables/HunterArenaTable.json`（`Const`、`Level`、`BotLib`）。

## 3. 根因

1. `hunter_arena_reports` 缺对手分数列，`reportsOf` 将玩家分数直接复制到 `def_change`。
2. `fight()` 硬编码 `+30 / -10` 且直接拿机器人表上限分 `2200/2400` 结算对手分数、未按 `min_score=1000` 夹紧并记录真实 `atkDelta`。

## 4. 修复内容与影响范围

- `personal-server/game/hunter-arena-service.mjs`：
  - 新增导出 `hunterArenaLevelForScore` 与 `computeHunterArenaScoreChange`，按 `HunterArenaTable.Const`（`elo_k=100`、`min_win_gain=5`、`min_score=1000`）和 `Level`（`integral_diff_limit`、`elo_index_fix`，分母 `400 + elo_index_fix` 防 16 阶除零）计算攻守双方反向 ELO 加减分并双侧夹紧到 `min_score`。
  - `fight()` 按玩家当前段位 `Level.range`（`[-100, +100]`）计算机器人匹配初始分（不超过 `bot.score` 且不低于 `minScore`），以真实 `atkDelta = newScore - oldScore` 更新 `scoreChange` 与战报。
  - `ensureTables()` 幂等为 `hunter_arena_reports` 迁移新增 `def_old_score / def_new_score / atk_old_rank / atk_new_rank / def_old_rank / def_new_rank` 六列；`reportsOf()` 读取独立攻守分，对历史旧行按反向 `old_score - score_change`（下限 `minScore`）派生回退，不再抄玩家分数。
- `personal-server/test/hunter-arena-scoring.test.mjs`：新增 ELO 方向/保底/16 阶防除零、`84005` 匹配区间与战报持久化、旧表无损迁移三项专项回归。

## 5. 验证等级

- **组件与临时 TCP 测试**：`hunter-arena-scoring.test.mjs`、`arena-guide-commonmap-20261208.test.mjs` 共 `6/6` 通过；全量快速回归 `npm test`（147 个测试文件）通过（`tests=858 pass=851 fail=0 skipped=7`）。
- **部署验证**：待合入 `origin/main` 后在命运一服备份、冒烟、重启并校验五端口与 SQLite 完整性。
- **APK 真机验收**：未操作设备/APK，待用户线上打一场荣耀排位战查看结算与战报确认。

## 6. 防复发措施

- `hunter-arena-scoring.test.mjs` 锁定 ELO 攻守反向加减分、`min_score=1000` 兜底、`Level[16].elo_index_fix=0` 防除零、对手分在段位区间内以及 `loginPayload` 战报中 `atk_change` 与 `def_change` 独立持久化。

## 7. 未验证项与已知边界

- 原服服务端精确 ELO 系数公式未反编译取得，当前基于原表 `Const.elo_k=100`、`min_win_gain=5`、`min_score=1000`、`Level.integral_diff_limit` 与 `elo_index_fix` 实现标准对称 ELO；APK 真机结算弹窗与战报展示待用户实测。
