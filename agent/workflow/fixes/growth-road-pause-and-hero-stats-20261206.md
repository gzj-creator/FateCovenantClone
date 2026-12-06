# GR1 命运蜕变/全员非凡（全员 UR，GrowthRoad 17001）打开空白与任务进度/里程碑奖励修复

日期：2026-12-06（Asia/Shanghai）

分支/worktree：`fix/growth-road-activity-20261206`（`.worktree/fix-growth-road-20261206`）

基线提交：`1a3947d`

状态：组件与临时 TCP 通过，合入 `main` 后立即部署命运一服，APK 真机待验收

## 现象与触发

- **用户反馈**：「命运蜕变，全员非凡，目标点领取团长装扮的活动打开是空白的应该是没实现，实现下」。
- **确认目标活动**：`GrowthRoad`（`ActivityTable.Activity[17001]`、`ActivityTable.Func[17]` `show_name=53696=全员UR`、`FunOpen 1035`、命令 `69001` 进度里程碑领奖与 `69002` 任务领奖；道具 `701900=目标点`、2500 目标点里程碑 `106` 奖励团长装扮 `40002=赤狱焚羽` / `39002=命运炽焰`、8000 目标点里程碑 `112` 奖励头像框 `203608`）。
- **隔离复现（命运一服只读数据库临时副本 `role_id=1` 登录 `909103`）**：
  - `909103` 下发的模块 `92`（`pb_act_login`）将 `17001`（以及 `18003/20001/25042..25075/180015`）放入 `act_pause_list`，导致客户端打开 `GrowthRoadForm` 时完全空白。
  - 同时模块 `21` 槽 `2`（`CountStatistics TID 2`）为空 `{ list: [] }`，即便角色 1 已拥有 50 名英雄（含 12 名初始 SSR、1 名 5 星初始 SSR、7 名 UR/SP、2 名 10 星英雄），任务进度仍为 0 且 `TaskType 1111/1112/1113` 拒绝领奖。

## 证据

- 客户端 Lua 字节码与表资产：
  - `personal-server/assets/tables/ActivityTable.data.lua.json.gz`：`Activity[17001].func=17`，`Func[17].func_open=1035`、`is_parallel=true`（其余传统活动 `Func[18].func_open=1250`、`Func[20].func_open=1124`、`Func[25].func_open=1033`、`Func[180].func_open=1537` 等同理）。
  - `analysis/scratchpad/time-temple-20261108/project/6367721153160563000-ActivityMgr.lua.bin`：`ParseParallelAct` 遇 `act_pause_list` 命中时将活动放入 `pauseActCacheList` 而跳过 `actList`，不触发 `GrowthRoadMgr.LoginBefore` / `LoginParse`。
  - `analysis/scratchpad/time-temple-20261108/project/4110037075512409600-GrowthRoadMgr.lua.bin` 与 `GrowthRoadForm`：`infoMap` 为空时 `InitVersionTags()` 直接跳过 `RefreshView()`，界面完全空白；`RefreshRoleSkin` 与 `GrowthRoadProgressNode._SetItem` 使用 `ver.cutting_time <= ServerInfo.OpenTime()` 决定新/旧档里程碑奖励。
  - `personal-server/assets/tables/GrowthRoadTable.data.lua.json.gz`、`TaskTable.data.lua.json.gz`（`TaskType 1102..1110` 读 `CountStatistics TID 2` 的 9 个扩展键 `15000/23005/24003/24005/25003/25005/33040/33050/34050`；`TaskType 1111..1113` 为 `progress_type=1`，对应 `progress_fun 203` 品质计数与 `progress_fun 82` 星级计数）。
  - `analysis/scratchpad/defeat-power-20261114/sub-first-language.bin`：`53696=全员UR`、`59696..59704` 明确给出上述 9 个初始品质/星级/觉醒统计语义。
- 线上只读验证：命运一服 `role_id=1` 模块 `3`（`res_fun_open_login`）中 `FunOpen[1035]` 已为 `true`，而 `FunOpen[17]` 为 `false`；英雄表已有 50 名英雄满足多项任务。

## 根因

1. **传统 `ActivityTable.Activity` 功能门禁误用 `config.func` 而非 `ActivityTable.Func[func].func_open`（导致界面 100% 空白）**：
   - `personal-server/config/game-tables.mjs` 未加载 `ActivityTable.Func`。
   - `personal-server/game/activity-runtime.mjs` 仅特判了 `FIRST_WEEK_GOAL_ACTIVITY_FUNC (46)` 与 `ActFrameType.func_open`；其余无 `config.type` 的传统活动 `functionId` 为 `undefined`，`activity-lifecycle.mjs` 退回 `Number(functionId ?? config.jump_func ?? config.func ?? 0)`，将 `ActivityTable.Func` ID（如 `17`、`18`、`20`）当作 `FunOpen` ID 去查角色模块 `3`。
   - 角色位图不存在 `FunOpen[17]`，故 `17001` 被归入 `act_pause_list`，客户端跳过 `GrowthRoadMgr.LoginParse`，`infoMap` 为空导致打开即空白（尽管 `T2` 已将其移入 `act_parallel_list`）。
2. **`GrowthRoad` 缺少英雄养成任务进度源（`CountStatistics TID 2` 与 `progress_type=1`）**：
   - `growth-road-service.mjs` 的 `statisticProgress` 仅接受 `progress_type=2`，将 `TaskType 1111/1112/1113`（`progress_type=1`，`progress_fun 203/82`）一律报不可用，未委托 `currentTaskProgress`。
   - 服务端没有任何模块写入 `CountStatistics TID 2`（模块 `21` 槽 `2`）的 9 个英雄养成计数键，也未在招募/合成/升星/觉醒/试炼后推送 `type: 2000` 统计更新。
3. **`cutting_time` 比较基准与客户端错位**：
   - `growth-road-service.mjs` 使用 `active.nowSeconds >= cutting_time`，而客户端使用 `ServerInfo.OpenTime()`（即 `serverOpenedAt`）与 `cutting_time` 比较决定新/旧里程碑奖励。

## 修复

- `personal-server/config/game-tables.mjs`：导出 `ActivityFunc`（来自 `ActivityTable.data.lua.json` 的 `Func` 表，共 118 行）。
- `personal-server/game/activity-runtime.mjs`：当 `config.type == null` 且 `tables.ActivityFunc` 含 `config.func` 时，解析 `Number(tables.ActivityFunc.get(Number(config.func)).func_open ?? 0)` 作为角色功能门禁（`ActFrame` 活动仍按 `ActFrameType.func_open`，保留无表测试兜底）。
- `personal-server/game/growth-road-service.mjs`：
  - 新增 `computeHeroGrowthCounters`、`syncHeroGrowthStatisticsModel` 与 `syncHeroStatistics()`，从 `model.heroInfo.hero_list` 单调计算并回填 `CountStatistics TID 2`（模块 `21` 槽 `2`）全部 9 个键（保留槽内其他非英雄键），递增时生成 `type: 2000`（`pb_count_statics_send_list`）实时推送。
  - `ensureLoginState` 执行 `syncHeroStatistics()`；`statisticProgress` 对 `progress_type=1`（`1111/1112/1113`）委托 `currentTaskProgress`；`execute(69002)` 在非注入路径下先执行 `syncHeroGrowthStatisticsModel`。
  - 里程碑新旧奖励切换改按 `Math.floor(milliseconds(openedAt) / 1000) >= Number(tables.versionRow.cutting_time ?? 0)` 对齐客户端 `ServerInfo.OpenTime()`。
- `personal-server/game/gateway.mjs` & `personal-server/config/command-dispatch-audit.json`：
  - 将 `growthRoad.ensureLoginState(clock())` 移至 `loginPayload()` 读取 `store.state()` 之前，确保回填的模块 `21` 槽 `2` 随 `909103` 下发。
  - 在 `601`（招募）、`614`（碎片合成）、`heroDevelop`（`641`/`666` 等）、`639`/`640`（升星/觉醒）提交后调用 `growthRoad.syncHeroStatistics()` 并经 `publishResultPushes` 推送 `type: 2000`。
  - 通过 `npm run audit:command-dispatch` 刷新审计指纹。
- `personal-server/test/activity-runtime.test.mjs`、`item-growthroad-service.test.mjs`、`item-growthroad-gateway.test.mjs`、`hero-develop-gateway.test.mjs`、`hero-extra-gateway.test.mjs`：补齐单元与真实 TCP 回归，并使后两份慢测试的 TCP 响应读取按 `seq` 过滤异步 `type: 2000` 推送。

## 验证

| 级别 | 内容 | 结果 |
| --- | --- | --- |
| 组件测试 | `activity-runtime.test.mjs`（7/7）、`item-growthroad-service.test.mjs`（9/9）、`activity-lifecycle.test.mjs`、`growth-target-service.test.mjs`、`recruit-service.test.mjs`、`hero-develop-service.test.mjs`、`task-service.test.mjs` 与 `npm run check:command-dispatch` | 通过（定向 41/41 + 全量 `npm test` 713 通过，其余 18 项均为 `origin/main` 既有项） |
| 临时 TCP | `item-growthroad-gateway.test.mjs`（核对未解锁 `FunOpen 1035` 时 `17001` 暂停、解锁后移出 `act_pause_list`、模块 `92` `act_parallel_list` ETF 包装、模块 `21` 槽 `2` 回填、`69002` 领奖与重登持久化）、`hero-develop-gateway.test.mjs`、`hero-extra-gateway.test.mjs`、`growth-target-task-award-gateway.test.mjs` | 通过 |
| 部署 | 合入 `main` 并推送 `origin/main` 后，备份并部署至命运一服，且在重启前用线上库隔离副本完成 `909103` 与 `69002` 冒烟校验 | 待执行（紧随本提交上线） |
| APK 真机 | 客户端重新登录打开「全员UR/命运蜕变」界面、核对任务进度与领取目标点/团长装扮里程碑奖励 | 未验收（待用户实测） |

## 防复发

- `activity-runtime.test.mjs` 新增断言：传统 `ActivityTable.Activity`（如 `17001`）必须经 `ActivityFunc.func_open`（`1035`）校验角色门禁，不得拿原始 `config.func`（`17`）判停。
- `item-growthroad-service.test.mjs` 新增断言覆盖 `1111/1112/1113`（`progress_type=1`）、`syncHeroStatistics` 单调回填与 `type: 2000` 推送，以及里程碑 `106` 发放团长装扮 `40002` 并按 `serverOpenedAt` 判定 `cutting_time`。
- `item-growthroad-gateway.test.mjs` 真实 TCP 端到端验证解锁 `FunOpen 1035` 后 `17001` 不在 `act_pause_list`、在 `act_parallel_list`、模块 `21` 槽 `2` 已回填且 `69002` 领奖后重登持久化。
- 已同步登记至 `agent/workflow/fixes/README.md` 与 `agent/workflow/fixes/BUG-MEMORY.md`。

## 未验证项与边界

- 客户端真机打开「全员UR/命运蜕变」面板的 UI 渲染、红点提示、领取 `69002` 任务与 `69001` 团长装扮/头像框里程碑奖励待用户实机验收。
- 除 `601/614/639/640/641/666` 外的其他英雄获取来源（如宝箱/邮件/千抽）在同连接未重登前不会主动推 `2000`，但调用 `69002` 会实时重算并允许领奖，且重登 `ensureLoginState` 会完整单调回填模块 `21` 槽 `2`。
