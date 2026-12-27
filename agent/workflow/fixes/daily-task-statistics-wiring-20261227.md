# DT1 日常任务领取挂机奖励不完成与全量日常任务 `CountStatistics` 统计写入补齐

## 现象与触发

- 时间：2026-12-27 23:39（UTC+8）
- 玩家反馈：日常任务“领取挂机奖励”（`DailyTask[5]`，`TaskType 1302`，要求 `CountStatistics` 槽 `4`、`expand_id=1010`）在执行 `78201` 领取勇士之塔挂机奖励后仍未完成，要求全量核查所有日常任务是否接好。

## 证据路径

- 配置表：`personal-server/assets/tables/TaskTable.data.lua.json.gz`（全量扫描 `DailyTask` + `WeeklyTask` 共 25 个去重 `TaskType`，其中 24 个为 `progress_type=2` 读取模块 `21` `CountStatistics`）与 `docs/gameplay-operations/rules/tables/FunctionManualTable.json`（核对各 `skip` 与玩法名）。
- 已有事件通道：`personal-server/game/gateway.mjs:1213` 已监听 `eventBus.on('countStat.updated', ...)` 并在事务提交后推送单 binary ETF `2000`（`pb_count_statics_send_list`），但此前仅 `resources.mjs`（体力）接入了该事件。

## 根因

- 全量 25 个日常/周常 `TaskType` 中，此前仅 `1803`（登录）、`1203`/`8301`（体力槽 `62`/`40`）、`1002`（招募槽 `1`）、`1603`（爬塔槽 `9`）、`4702`（周活跃槽 `29`）有真实写入；挂机领取/快速挂机（槽 `4`）、商店购买（槽 `3`）、竞技场（槽 `5`）、好友赠领（槽 `7`）、魔王讨伐战（槽 `58`）、深渊首领（槽 `61`）、荣耀排位战（槽 `37`）、巅峰对决（槽 `50`）均未写入模块 `21` `CountStatistics` 与触发 `2000` 推送。

## 修复内容与影响范围

- `personal-server/game/activity-vitality.mjs`：新增并导出统一统计写入器 `recordCountStatistic({ model, codec, gameTables, slot, expandIds, amount, seconds })`，事务内写模块 `21` 并通过 `emitModelEvent(model, 'countStat.updated', ...)` 触发单 binary ETF `2000` 推送。
- 接入全部 9 个业务服务：
  - `hook-service.mjs`：`78201` 写槽 `4 / [1000 + hookType]`（覆盖 `1302` 勇士之塔 `1010`、`1305` 心灵试炼 `1020`）；`78203` 写槽 `4 / [2000 + fastCfg.tid]`（覆盖 `1304` 勇士之塔快速挂机 `2002`）。
  - `minigame-act-service.mjs`：家园挂机 `78201` 写槽 `4 / [1027]`（`1307`）。
  - `shop-service.mjs`：`purchase`（`1201`/`1203`）写槽 `3 / [1000]`（`1701`）。
  - `friend-service.mjs`：`20007` 赠送写槽 `7 / [1, 2]`（`1811`/`1805`），`20008` 领取写槽 `7 / [3]`（`1806`）。
  - `swap-arena-service.mjs`：`settleFight` 写槽 `5 / (won ? [1, 2] : [2])`（`1401`/`1402`）。
  - `world-boss-service.mjs`：`recordFight` 写槽 `58 / (isEffectAtk ? [1, 3] : [1])`（`13301`/`13303`），`receive` 写槽 `58 / [3]`。
  - `pit-lord-service.mjs`：`recordFightResult` 写槽 `61 / [1]`（`13502`）。
  - `hunter-arena-service.mjs`：`fight` 写槽 `37 / (won ? [1, 2] : [1])`（`7002`/`7003`）。
  - `tournament-service.mjs`：`fight` 写槽 `50 / (won ? [1, 2] : [1])`（`12401`/`12402`）。
  - `arena-contest-service.mjs`：`signUp` 写槽 `34 / [3]`、`guess` 写 `[1]`、`congratulate` 写 `[4]`、`watchFight` 写 `[5, 6]`（覆盖 `6504/6505/6506/6508/6509`）。
  - `war-rune-service.mjs`：符纹养成写槽 `44 / [1, 2]`（`8101`/`8103`）。
  - `exploration-act-service.mjs`：命运梦境 `dreamFinishEvent` 写槽 `48 / [3, 4]`（`12104`/`12105`），`dreamDayAward` 写 `[2]`（`12101`）。
- 修正 `personal-server/test/pit-lord-battle.test.mjs` 的 TCP `request()` 按 `msg.seq === currentSeq` 匹配，避免把实时 `2000` 推送误当 `207` 响应。

## 验证等级

- 组件与临时 TCP 测试：通过（新增 `daily-task-statistics.test.mjs` 及 `peak-tower-battle`/`world-boss-and-red-envelope`/`friend-service`/`pit-lord-battle` 共 28/28 通过，`npm run check:command-dispatch` 通过）。
- 部署验证：合入 `origin/main` 并增量部署命运一服后核验服务与端口。
- APK 真机验证：待用户在命运一服复测领取挂机奖励及其他日常任务进度实时完成。

## 防复发措施

- 新增 `personal-server/test/daily-task-statistics.test.mjs` 断言 `78201/78203`（槽 `4` `1010`/`2002`）、`SwapArena`（槽 `5` `[1,2]`）、`WorldBoss`（槽 `58` `[1]`）均写入模块 `21` 并触发 `countStat.updated`。
- 写入 `BUG-MEMORY.md` 与 `agent/workflow/fixes/README.md`。

## 未验证项和已知边界

- 仅剩 4 个缺原表/缺具体入口证据的日常 `TaskType` 保持按 R1 不盲猜：`2407`（槽 `64/40` 公会活跃任务，缺 `GuildActiveTable`）、`12311`（槽 `63/1`）、`13817`（槽 `66/5`）、`14002`（槽 `67/2`）。
