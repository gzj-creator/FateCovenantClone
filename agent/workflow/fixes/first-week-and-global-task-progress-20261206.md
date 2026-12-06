# T3 14 日指引每日目标（67005）领取报「配置出错」与全表任务 progress_fun 补齐

日期：2026-12-06（Asia/Shanghai）

分支/worktree：`fix/first-week-task-progress-20261206`（`.worktree/fix-first-week-task-progress-20261206`）

基线提交：`444af66`

状态：组件与临时 TCP 通过，合入 `main` 后立即部署命运一服，APK 真机待验收

## 现象与触发

- **用户反馈**：「14日指引每日目标领取显示配置出错，排查类似问题，修复」。
- **线上真实请求（命运一服 `/data/game/realms/1/data/events.jsonl`）**：
  - 时间：`2026-12-06T10:43:00.490Z`（`seq=15`）与 `10:43:01.817Z`（`seq=16`）。
  - 请求：`type: 67005`（`req_first_week_goal_task_award`，14 字节）。
  - 旧响应：`errCode: 5`，日志 `first_week_goal_command_rejected: {"type":67005,"code":5,"message":"First-week goal task progress is unavailable: Linear task progress is not implemented"}`。
- **线上只读核对（`/data/game/realms/1/data/game.local-only.sqlite`）**：
  - 命运一服当日为开服第 9 天，当期首周/14日指引为 `46002`（Version 2）第 2 天（`dayTid=202`）。
  - 角色 1 刚于 `10:39:11Z` 将 `growth_road_state`（`road_version=1`）推进至 `progress_value=670`，满足 14 日指引第 2 天任务 `2206`（`type=11001, pf=254`，「全员UR总目标点达到450」），点击领取触发 `67005` 报错。

## 证据

- 全表静态排查（覆盖 `FirstWeekGoal` 全 5 版本 326 项、`GrowthTarget` 全版本、`GrowthRoad` 全 318 项、`TaskTable` 全子表、`ActivityTaskTable`、`PermitTable`、`HundredDrawTable`、`SourcePoint.Trial`、`DragonLandTable`、`HomelandTable`、`HomelandActTable`、`BakingActTable`、`SpiritCourtyardTable`，共计 1,414 项任务）：
  - 检出 **18 个未实现 `progress_fun`** 与 **1 类 `custom_login=true` 统计（`CountStatistics[21]` / `TaskType[1]`）**，对照 `analysis/tmp/g2-residual/MethodTable.data.lua.json`（`DynamicArgs`）与客户端 Lua 字节码逐一确认：
    - `147` `SwapArenaMgr.GetHistoryMaxRank`（`1405`，`reverse=true`，空排名返回 `HISTORY_EMPTY_RANK=9999`）
    - `177` `ArenaContestDataMgr.GetSignUpTimes`（`6503`）
    - `183` `HunterArenaDataMgr.GetMaxRank`（`7001`，按 `HunterArenaTable.Level.integral <= max_score` 映射最大 `tid`）
    - `252` `SoulTrialMgr.GetPassedFightNum`（`10002`，模块 `141` `pb_soul_trial_role.camps` 累加 `pass_tid % 10000`）
    - `254` `GrowthRoadMgr.GetProgressValueByVersion`（`11001`，读 `growth_road_state.progress_value` / 模块 `53696`）
    - `266` `HeroBlazonUtil.GetAllChartValue`（`12303`，模块 `152` `pb_hero_blazon` 合计 `chartValuesFromBonds` 与 `max_chart`）
    - `269` `FantasyEquipMgr.GetWearOrangeEquipCount`（`12204`，模块 `518` `pb_fantasy_equip_res` + 英雄穿戴 `quality >= 50`）
    - `275` `TournamentMgr.GetMyStage`（`12403`，`tournament_role` / 模块 `150` `100 + stage`）
    - `280` `RelicMgr.GetSuitCountMoreThanQuality`（`12702`，`relic_depot` / 模块 `522` + 英雄穿戴同套装 `>= 4` 件且品质达标）
    - `290` `RelicMgr.GetTimesStarX`（`12712`，持有符纹 `star >= minStar` 数量）
    - `291` `MagicCircleMgr.GetMagicDataLv`（`12901`，模块 `157` `pb_magic_circle_role.magic_circle` 按 `id` 取 `level`）
    - `295` `FantasyEquipMgr.GetReachStarCount`（`12208`，模块 `518` 持有星级达标数量）
    - `322` `WorldBossMgr.GetHistoryMaxDamage`（`13501`，`world_boss_state` / 模块 `164`）
    - `323` `FameHallMgr.GetFinishDifficult`（`13202`，`fame_hall_state` / 模块 `161`，按 `maxStage >= cfg.max_stage` 返回 `curDifficult` 否则 `curDifficult - 1`）
    - `352` `PetMgr.GetPetCountByQuality`（`13004`，模块 `158` `pb_pet_develop_data.pets` 品质达标数）
    - `353` `MagicCircleMgr.GetMagicCirclePoint`（`12904`，道具 `ItemTable.TID_MAGIC_CIRCLE_POINT = 5501900` 持有量）
    - `354` `RelicMgr.GetWearCountThanQuality`（`12713`，英雄穿戴品质达标符纹件数）
    - `366` `ElvesMgr.GetQualityElvesNum`（`14702`，模块 `538` `pb_elves_develop.elves` 匹配品质数）
    - `type=1`（`CountStatistics[21]` `custom_login=true` 消耗钻石）
- 同类调用链核查：
  - `first-week-goal-service.mjs`、`every-task-service.mjs` 与 `activity-read-service.mjs` 调用 `currentTaskProgress` 时均未透传事务 `db`，导致凡依赖 SQLite 权威表（`growth_road_state`、`swap_arena_state`、`arena_contest_state`、`hunter_arena_state`、`relic_depot`、`fame_hall_state`、`world_boss_state`、`tournament_role` 等）的 `progress_fun` 无法读取实时数据。
  - `first-week-goal-service.mjs` 的 `progress_fun=54` 错读 `guild.guildId`（实为 `guild_info.guild_id` / `guild_id`）。
  - `task-service.mjs` 的 `maxStatisticProgress`（`progress_type=3`）未读取模块 `21` 槽 `0`（`pb_count_statics_max.max_list`）。

## 根因

1. `task-service.mjs` 的 `currentTaskProgress` 缺失上述 18 个 `MethodTable.DynamicArgs` `progress_fun`，且对 `custom_login=true` 统计抛 `Linear task statistics are not configured`（code 5）。
2. `first-week-goal-service.mjs`（以及 `every-task-service.mjs`、`activity-read-service.mjs`）调用 `currentTaskProgress` 未透传 `db`，使 `GrowthRoad` 等落库进度无法在 14 日指引（`67005`）中求值。

## 修复

- `personal-server/game/task-service.mjs`：
  - 逐一按客户端 Lua 字节码与表结构实现全部 18 个缺失 `progress_fun`（`147/177/183/252/254/266/269/275/280/290/291/295/322/323/352/353/354/366`）。
  - `totalStatisticProgress` / `maxStatisticProgress` 对 `custom_login=true` 统计返回 `0` 而非抛 `code 5`，且 `maxStatisticProgress` 同步读取模块 `21` 槽 `0`（`pb_count_statics_max`）。
- `personal-server/game/first-week-goal-service.mjs`、`personal-server/game/every-task-service.mjs`、`personal-server/game/activity-read-service.mjs`：
  - 全链路透传事务 `db` 至 `currentTaskProgress`；修正 `first-week-goal-service.mjs` `guild_info.guild_id` 字段读取。
- `personal-server/test/task-service.test.mjs`、`personal-server/test/item-firstweekgoal-service.test.mjs`：
  - 新增覆盖全 1,414 项任务（含 `FirstWeekGoal` 全 326 项、`GrowthTarget`、`GrowthRoad`）的零未实现不变量测试，逐项断言全部 18 个 `progress_fun` 与 `14 日指引` 第 2 天 `2206`/`2205` 及 `1306`/`1307` 真实领奖。

## 验证

| 级别 | 内容 | 结果 |
| --- | --- | --- |
| 组件测试 | 全游戏 1,414 项任务静态求值零失败；`task-service`、`item-firstweekgoal-service`、`growth-target-service`、`item-everytask-service`、`item-commontask-service`、`item-growthroad-service` 全部通过 | 通过（75/75，含下方 TCP 用例） |
| 临时 TCP | `item-firstweekgoal-gateway.test.mjs`、`growth-target-task-award-gateway.test.mjs`、`item-everytask-service.test.mjs`、`item-growthroad-gateway.test.mjs` | 通过 |
| 部署 | 合入 `main` 并推送 `origin/main` 后，备份并部署至命运一服，且在重启前用线上库隔离副本执行真实 TCP `67005 [202, 2206]` 冒烟校验 | 待执行（紧随本提交上线） |
| APK 真机 | 客户端重新进入「14日指引」第 2 天，实测领取 `2206`（全员 UR 总目标点 450）及其他每日目标奖励 | 未验收（待用户实测） |

## 防复发

- `task-service.test.mjs` 固化全量不变量回归：遍历 `FirstWeekGoal`（326 项）、`GrowthTarget`、`GrowthRoad`（318 项）以及原有 `LinearTask`/`DailyTask`/`WeeklyTask`/`MainTask`，禁止任何一条任务再抛未实现错误，并对 `pf 147..366` 逐项断言非零计算值（此前借此当场发现 `pb_magic_circle` 字段为 `id` 而非 `tid`）。
- `item-firstweekgoal-service.test.mjs` 固化 14 日指引（Version 2 / `46002`）第 2 天 `2206`（`GrowthRoad`）与 `2205`（`SoulTrial`）以及反向排名任务 `1307`（`SwapArena`）的真实状态领奖回归。
- 已同步登记至 `agent/workflow/fixes/README.md` 与 `agent/workflow/fixes/BUG-MEMORY.md`。

## 未验证项与边界

- 客户端真机 14 日指引每日目标领取弹窗、积分条增长及第 7 天可选奖励 `207` 待用户实机验收（注：`207` `select_count=1` 可选奖励协议仍保持原 fail-closed，待客户端选奖实测包确认参数语义）。
- `CountStatistics[21]`（`TaskType[1]` 消耗钻石）尚无独立写生产者，现返回 `0`（判定为未完成而非报配置出错）。
