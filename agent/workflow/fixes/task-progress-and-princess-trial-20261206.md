# T2 — 主线线性任务（第五章奖励等）/日常任务配置出错与公主历练空白

更新时间：2026-12-06（Asia/Shanghai）。分支：`fix/task-progress-growth-target-20261206`。

## 1. 现象与触发
- **用户反馈**：
  1. 主线任务领取第五章奖励显示“配置出错”，要求排查所有主线任务奖励领取链路并全部修复；
  2. 日常任务领取显示“配置出错”；
  3. 公主历练界面内是空的。
- **真实请求（命运一服 `/data/game/realms/1/data/events.jsonl`）**：
  - `2026-12-06T07:26:21.615Z`：`9005`（`common_task_committed`）刚领取 `12020003`（第六章通关奖励）。
  - `2026-12-06T07:26:54.989Z` / `07:27:01.227Z` / `07:28:21.208Z` / `07:28:23.256Z`：`9010`（`req_finish_linear_task`, `taskInput=10018`, `seq=246/252/270/271`）返回 `errCode: 5`，日志 `linear_task_rejected: {"code":5,"message":"Linear task progress is not implemented"}`。
  - `2026-12-06T07:28:30.429Z` / `07:28:34.419Z` / `07:28:52.857Z`：`9000`（`every_task_rejected`, `seq=273/277/279`）同样返回 `errCode: 5`，日志 `Linear task progress is not implemented`（日常任务 `1`：`task_type=1803` 每日登录游戏）。
  - `2026-12-06T07:14:55.536Z`：`growth_target_login_synchronized: {"actIds":[18003]}` 将 `18003`（公主历练，原成长之路 30 阶段升级更名）写入了 `pb_act_login.act_list` 而非 `act_parallel_list`。

## 2. 证据路径
- 线上事件日志：`/data/game/realms/1/data/events.jsonl`（2026-12-06 07:14–07:29 UTC）
- 线上只读 SQLite：`/data/game/realms/1/data/game.local-only.sqlite`（`login_modules` 模块 `92`、`growth_target_state`、`growth_road_state`）
- 客户端 Lua 字节码与静态表：
  - `personal-server/assets/tables/TaskTable.data.lua.json.gz`（全部 536 条 `LinearTask`、全部 `DailyTask`/`WeeklyTask`/`MainTask`、`TaskType`）
  - `analysis/tmp/g2-residual/MethodTable.data.lua.json`（`DynamicArgs` 全量 33 个任务 `progress_fun` 对应 `lua_interface`）
  - `analysis/scratchpad/time-temple-20261108/project/8453053900998352000-MissionPassAwardMgr.lua.bin`（proto 12 `MaxGetAwardChapterNormal` 读 `CommonTask[1202]` 已领最高 `target_count`）
  - `analysis/scratchpad/time-temple-20261108/project/7893006790108296000-TaskMgr.lua.bin`（proto 9 `GetCurTaskProgress`：`progress_type` 0=`ONLY_STATE`、1=`DIRECT_PROGRESS`、2=`STATISTICS_PROGRESS`、3=`MAX_PROGRESS`）
  - `analysis/scratchpad/time-temple-20261108/project/11793491090257252000-ActivityTable.data.lua.bin`：`Func[17]`（`GrowthRoadMgr`, `17001`）与 `Func[18]`（`GrowthTargetMgr`, `18003` 公主历练）均为 `is_parallel = true`
  - `analysis/scratchpad/time-temple-20261108/project/6367721153160563000-ActivityMgr.lua.bin`（proto 4 `ParseSimpleAct` 传单个 `ActivityServerData`，proto 6 `ParseParallelAct` 传 `list` 数组）
  - `analysis/scratchpad/time-temple-20261108/project/2239858042947601000-GrowthTargetMgr.lua.bin`（proto 1 `LoginParse` 对 `actList` 执行 `ArrayKit.Find(actList, ...)` 取 `curActId`/`version`）
  - `analysis/scratchpad/time-temple-20261108/project/4110037075512409600-GrowthRoadMgr.lua.bin`（proto 7 `taskTid % 1000`、proto 8 `progressTid % 100`）
  - 本地化文本：`analysis/scratchpad/defeat-power-20261114/sub-first-language.bin`（`679904=公主历练`、`679952=将【成长之路】全面升级，并正式更名为【公主历练】`）

## 3. 根因
1. **主线线性任务与日常任务 `currentTaskProgress` 覆盖不全且存在编号错位**：
   - `10018`（第五章奖励，`task_type=1204`, `progress_fun=437`）对应 `MissionPassAwardMgr.MaxGetAwardChapterNormal`，服务端未实现，直接抛 `Linear task progress is not implemented`（code 5）。
   - 日常任务 `1`（`task_type=1803`, `progress_type=0, progress_fun=0` 每日登录游戏）未处理 `progress_type=0` 分支，导致 `9000` 领取直接抛 code 5。
   - `origin/main` 原有 `task-service.mjs` 将 `progress_fun=149/150/152/153` 误映射为英雄等级/突破/品质/星级，而原版 `MethodTable.DynamicArgs` 实际为 `148/149/150/151` 装备精炼/强化/品质/铭文计数、`152/153` 英雄槽位等级/突破计数；且 `154` 错读 `model.role.rank` 而非 `model.role.figure_simple_info.rank`；并缺失 `54`（入会）、`162`（营地）、`163`（圣器星级）、`175/240`（好感度）、`185`（好友数）、`187/241`（武道馆）、`257`（精英主线）、`279`（穿戴圣遗物）、`321/329`（击败章节首领）、`progress_type=3`（`6101` 最大进度统计）。
2. **公主历练（`GrowthTarget` `18003`, `Func[18]`）与全员 UR（`GrowthRoad` `17001`, `Func[17]`）模块 92 并行容器错位**：
   - `ActivityTable.Func[18]`（`GrowthTargetMgr`）为 `is_parallel=true`，`GrowthTargetMgr.LoginParse(isReconnect, actList, bin)` 要求 `actList` 为数组（由 `ActivityMgr.ParseParallelAct` 传入）。
   - `growth-target-service.mjs` 的 `applyLoginEntry` 错误地将 `18003` 写入 `activity.act_list`（简单活动列表），且未更新 `act_parallel_list`；客户端 `ParseSimpleAct` 先运行并传入单个 `ActivityServerData`，`ArrayKit.Find` 返回 `nil` 触发 `act 18003 LoginParse error`，导致 `GrowthTargetMainForm` 空白或状态错乱；同时 `growth-target-service.mjs` 的 `progressOf` 未委托新的 `currentTaskProgress`。
   - `growth-road-service.mjs` 同样为 `is_parallel=true`，原未同步 `act_parallel_list`，且 `bitsFor` 未按客户端 `taskTid % 1000` / `progressTid % 100` 建位。

## 4. 修复内容与影响范围
- `personal-server/game/task-service.mjs`：
  - 按 `MethodTable.DynamicArgs` 与 `TaskMgr.GetCurTaskProgress` 补齐全部 `progress_type=0/1/2/3` 及全部 `progress_fun`（含 `437` 正常章节领奖最高章、`1803` 每日登录、`148/149/150/151` 装备、`152/153` 槽位、`154` 团长军衔、`54/162/163/175/185/187/240/241/257/279/321/329`、`progress_type=3`），确保 536 条 `LinearTask` 及全部 `DailyTask`/`WeeklyTask`/`MainTask` 零未实现错误。
- `personal-server/game/growth-target-service.mjs`：
  - `applyLoginEntry` 改为写入/更新 `activity.act_parallel_list` 中对应 `act_id` 组并清除 `activity.act_list` 重复项。
  - `progressOf` 委托 `currentTaskProgress` 计算全部非统计任务进度。
- `personal-server/game/growth-road-service.mjs` & `personal-server/game/gateway.mjs`：
  - `bitsFor` 按 `taskTid % 1000` 与 `progressTid % 100` 建位；新增 `synchronizeLogin` 同步 `17001` 到 `act_parallel_list` 并在 `gateway.mjs` 登录构造阶段调用；刷新 `command-dispatch-audit.json`。
- `personal-server/test/task-service.test.mjs`、`growth-target-service.test.mjs`、`growth-target-task-award-gateway.test.mjs`、`item-everytask-service.test.mjs`、`item-commontask-service.test.mjs`：补齐全部单元与真实临时 TCP 回归。

## 5. 验证等级
- **组件测试**：通过 — `task-service.test.mjs` + `item-everytask-service.test.mjs` + `item-commontask-service.test.mjs` + `growth-target-service.test.mjs` + `item-growthroad-service.test.mjs` 全绿，且全量遍历 536 条 `LinearTask` 与全部 `DailyTask`/`WeeklyTask`/`MainTask` 零未实现报错。
- **临时 TCP**：通过 — `growth-target-task-award-gateway.test.mjs` + `item-task-gateway.test.mjs` 真实 TCP + SQLite 重开验收通过（总计 63/63 通过、0 失败，`npm run check:command-dispatch` 通过）。
- **部署**：待合并 `main` 并推送 `origin/main` 后备份并部署命运一服验证。
- **APK 真机**：待用户在客户端重测主线第五章奖励、日常任务领取及公主历练界面验收。

## 6. 防复发措施
- `task-service.test.mjs` 新增全表不变量测试：遍历 `LinearTask`（536 行）、`DailyTask`、`WeeklyTask`、`MainTask` 逐行调用 `currentTaskProgress`，禁止再次出现未实现报错。
- `task-service.test.mjs` 新增 `10018`（第五章奖励 `pf=437`）、`152/153` 英雄槽位、`154` 军衔与 `1803` 每日登录断言。
- `growth-target-service.test.mjs` 与 `growth-target-task-award-gateway.test.mjs` 锁定 `18001/18003` 必须位于 `act_parallel_list` 且不得出现在 `act_list`。
- 记入 [BUG-MEMORY.md](BUG-MEMORY.md) 与 [README.md](README.md)。

## 7. 未验证项与已知边界
- 客户端真机视觉弹窗、红点、日常一键领取与公主历练 30 阶段展示待用户实测验收。
- `GrowthTarget` 中 `period === 1`（日周期）任务仍保持 fail-closed 等待独立日计数证据。
