# WT1 日常任务领取后特权周活跃度未增加

日期：2026-12-26（Asia/Shanghai）

分支/worktree：`main`（`/data/projects/FateCovenantClone`）

基线提交：`1df34dc`

状态：已部署（命运一服 `f9a3bf8`，APK 真机待验收）

## 现象与触发

用户在命运一服领取日常任务（`9000` 单领 / `9006` 一键领取）后，日常活跃度（`pb_daily_task.vitality`）正常增加，但“特权周活跃度”（`WeeklyTask` 1..4，目标 `300/500/900/1400`，奖励 `3002` 精英招募券）及同源日活跃任务进度仍为 `0`、未增加。

线上触发记录（`/data/game/realms/1/data/events.jsonl`）：
- `2026-12-26T10:06:40.724Z`（东八区 `18:06:40`）：`roleId: 100001` 发送 `type: 9000, seq: 24` 领取日常任务 `taskId: 1`（`type: 1803`, `vitality: 20`）；
- `2026-12-26T10:06:40.734Z`：`every_task_activity_vitality_recorded` 记录 `amount: 20, total: 190`；
- `2026-12-26T10:06:40.746Z`：`every_task_committed` 提交 `scope: "daily", claimed: [{ taskId: 1 }], vitality: 20`。

## 证据

1. 配置表证据（`TaskTable.data.lua.json.gz`）：
   - `WeeklyTask[1..4]` 全部引用 `type = 4702`（目标 `300/500/900/1400`，奖励 `3002×1/1/1/2`）；
   - `TaskType[4702]`：`{ data: 29, progress_type: 2, stat_expand: [1], des: 61059 }`；
   - `TaskType[4701]`（用于 `MonthPermitTask`、`ChildPuzzleActTable`、`HomePuzzleActTable`、`PuzzleActTable` 等日活跃任务）：`{ data: 29, progress_type: 2, stat_expand: [1], des: 57884 }`；
   - `TaskType[14301]`（用于 `TaskActivityTable` 活动累计活跃）：`{ data: 29, progress_type: 2, stat_expand: [2], des: 676645 }`。
2. 线上只读 SQLite 核对（`/data/game/realms/1/data/game.local-only.sqlite`，`role_id = 100001`）：
   - 登录模块 `21`（`CountStatistics`）槽 `29` 解码结果仅包含 `id: "2"`（`total: "190", mod_day: "20813", count_list: ["20","0","55","35",...,"20","0","60"]`），完全缺失 `id: "1"` 行。

## 根因

`personal-server/game/every-task-service.mjs` 的 `claimTasks()` 在领取日常任务（`scope === 'daily'` 且 `vitality > 0`）时，仅向 `activityVitality`（由 `TaskActivityTable` 推导出的 `CountStatistics` 槽 `29`、`id: "2"`）写入活跃度并推送 `type: 2000`（`expand_id_list: [2]`），漏写了 `TaskType 4701/4702` 读取的同槽维度 `id: "1"`。同时 `every-task-service.test.mjs` 此前测试 `WeeklyTask` 时仅手工调用 `setStatistics(store, 29, 1, 300)`，未覆盖“日常领取 → 槽 29 id 1 → 周活跃任务解锁”的真实闭环。

## 修复

1. `personal-server/game/activity-vitality.mjs`：
   - 统计日序号改用 `game/time.mjs` 的 `gameDayIndex(seconds)`，消除裸偏移常量依赖；
   - 新增 `sumStatisticDays`（按 `[startDayIndex, endDayIndex]` 累加 `count_list`，兼容仅含 `total` 的旧行返回 `null`）与 `backfillStatisticExpandId`（幂等从存量 `id: "2"` 回填缺失的 `id: "1"`，不覆写已有非零 `id: "1"`）。
2. `personal-server/game/every-task-service.mjs`：
   - 从 `TaskType[4702]`（回退 `4701` / `{ slot: 29, ids: ['1'] }`）解析 `weeklyVitality`；
   - 领取日常任务（`9000` / `9006`）产生 `vitality > 0` 时，同事务依次更新 `slot 29` 的 `id: "1"` 与 `id: "2"`，并合并到单条 `type: 2000`（`pb_count_statics_send_list`）推送 `expand_id_list: [1, 2]`；
   - `rebuildLoginState` / `ensureLoginState` 幂等调用 `backfillStatisticExpandId` 为存量角色（如 `role_id = 100001` 本周已领 `20+0+55+35=110`）补齐缺失的 `id: "1"` 历史；
   - `WeeklyTask`（`type = 4702`）在 `claimTasks('weekly')` 校验进度时，优先用 `sumStatisticDays` 统计本周一至今日（`gameDayIndex(gameWeek(seconds))..gameDayIndex(seconds)`）的真实本周活跃度，防止跨周误用历史累计值。
3. 影响范围：`9000`/`9006` 日常领取、`9008`/`9009` 周活跃领奖、`909103` 登录模块 `21` 同步，以及所有依赖 `TaskType 4701/4702`（周活跃、月战令日活跃、拼图活动日活跃）的任务。

## 验证

| 级别 | 内容 | 结果 |
| --- | --- | --- |
| 组件测试 | `item-everytask-service.test.mjs`、`task-service.test.mjs`、`task-activity-service.test.mjs`、`month-permit-service.test.mjs`（49 项）+ `check:command-dispatch` + `npm test` | 通过 |
| 临时 TCP | `item-everytask-service.test.mjs` 真实 TCP `9000` 领取后同连接接收 `2000` 推送（`stat_tid: 29, expand_id_list: [1, 2]`, `id=1/2` 均为 `20`）及 `9008` / 重登验证 | 通过 |
| 部署 | 命运一服 `/data/game/realms/1/release`（`fate-covenant-realm-1@data-game.service`，PID `536300`，备份 `/data/game/realms/1/backups/pre-wt1-20261226T102016Z`，五端口与 SQLite `integrity_check: ok`） | 通过 |
| APK 真机 | 真机重登核对本周已领 `110` 恢复与再次领取日常任务实时增长 | 待用户验收 |

## 防复发

- `personal-server/test/item-everytask-service.test.mjs` 新增 3 类断言与用例：
  1. 日常领取同时验证 `slot 29` 的 `id: "1"` 与 `id: "2"` 计数、`count_list[0]` 及 `2000` 推送 `expand_id_list: [1, 2]`；
  2. 不手工伪造统计，直接通过 `9006` 累积 300 活跃度解锁 `WeeklyTask 1`（`9008`），并验证跨周（+8 天）归零拒绝及新一周重新累积后可领；
  3. 验证 `ensureLoginState` 幂等从历史 `id: "2"` 回填缺失的 `id: "1"` 且不覆盖已有非零值；
  4. 真实 TCP 端到端校验 `9000` 同连接收到 `type: 2000` 的 `slot 29 / [1, 2]` 推送。
- 已登记到 `BUG-MEMORY.md`：凡同一 `CountStatistics` 槽存在多个 `stat_expand` 维度（如槽 `29` 的 `id=1` 日/周活跃与 `id=2` 活动活跃），业务事件写入与 `2000` 推送必须覆盖全部同源维度，且测试禁止仅靠手工 `setStatistics` 跳过上游事件链路。

## 未验证项与边界

- 真机客户端 UI 实时刷新与重登后本周活跃度显示需用户 APK 实测确认。
- `TaskType 4701` 跨日消费方（如 `MonthPermitTask` / 拼图活动）的日切判定仍遵循各自服务当前 `currentTaskProgress` 口径，本次未改动其日切逻辑。
