# LT2 主线任务 10061（加入公会）领取报配置出错（`guildJoinedProgress` 读错 `pb_res_guild_login.guildId`）与重登 `9010(10001)` 回放排查

日期：2026-12-23（Asia/Shanghai）

分支/worktree：`main`（`/data/projects/FateCovenantClone`）

基线提交：`096f2a7`

状态：组件通过，待提交推送并部署命运一服；APK 真机待验收

## 现象与触发

用户真机连接命运一服（角色 `100001`）反馈两项问题：
1. 主线任务领取显示“配置出错”：2026-12-23 21:42:25–21:42:29 CST（UTC `13:42:25Z–13:42:29Z`），客户端在成功领取 `10058/10059/10060` 后连续三次发送 `type=9010`（`seq=22/24/25`，`taskInput=10061`），服务端均返回 `errCode=5`（`Linear task is not complete`，客户端渲染为“配置出错了”）。
2. 进入游戏主线任务一直有红点，但奖励之前已领取过，点击没反应：同连接 `13:42:15.908Z` 登录后，`13:42:17.399Z`（`seq=13`）点击主线发送 `type=9010` `taskInput=10001`（通关 3-4，早在 `2026-11-29T14:08:14Z` 已领），服务端按既有幂等回放分支返回 `receive_tid=10057, changes=0`（无奖励弹窗，界面随后切到 `10058`）。

## 证据

- 命运一服日志 `/data/game/realms/1/data/events.jsonl`：
  - `2026-12-23T13:42:25.214Z / 13:42:26.174Z / 13:42:29.504Z`：`linear_task_rejected`，`type=9010, seq=22/24/25, taskInput=10061, code=5, message="Linear task is not complete"`。
  - `2026-12-23T13:42:17.403Z`：`linear_task_replay_acknowledged`，`taskId=10001, receiveTid=10057`，`changes=0`；回溯全日志可见 `2026-12-06T05:42Z/07:14Z/08:31Z/09:21Z` 四次重登均正常跳过已领任务（直接发 `10002/10009/10018/10029`），自 `2026-12-06T12:34:16Z` 起每次冷启动重登均出现 `9010(10001)` 回放。
- 命运一服只读核对 `/data/game/realms/1/data/game.local-only.sqlite`（角色 `100001`）：
  - `login_modules` 模块 `24` 解码 `pb_res_guild_login` 含 `guildId: "900001"`、`guild: { id: "900001", ... }`，无 `guild_info` / `guild_id` 字段。
  - `login_modules` 模块 `90` 槽 4 为 `0a05080110cc4e1001`（`{ task_list: [{ type: 1, receive_tid: 10060 }], data_version: 1 }`）；经 `tasks.loginPayloads` 投影到 `909103` 首槽与 `2026-12-06T09:35Z` 正常备份字节格式完全一致；`CommonTaskMgr.LoginParse` 在 `12-07` 仍正确解码后四槽（直接领 `12020006`）。
- 协议定义 `personal-server/assets/protobuf/guild.net.proto.bin` 第 42–46 行：`pb_res_guild_login` 字段为 `int64 guildId = 1;` 与 `pb_guild guild = 4;`。
- 静态表 `TaskTable.LinearTask[10061]`：`task_type=2401, target_count=1, award=[[101500,20]]`；`TaskType[2401]`：`progress_type=0, progress_fun=54`（`GUILD_JOINED_PROGRESS`）。

## 根因

1. **`guildJoinedProgress` 读错 `pb_res_guild_login` 字段名**：`personal-server/game/task-service.mjs` 第 307 行读取 `login?.guild_info?.guild_id ?? login?.guild_id ?? 0`，但 `pb_res_guild_login` 实际字段是驼峰 `guildId`（及 `guild.id`），导致所有已入会角色在 `progress_fun=54`（含主线线性任务 `10061` 等）恒返 `0`，`9010` 报 `err=5`（“配置出错”）。
2. **全量 26 个 protobuf 解包审计顺带发现**：`worldBossHistoryMaxDamageProgress`（`task-service.mjs` 第 632 行）在无 `db` 回退读模块 `164`（2 槽 `[pb_world_boss_server, pb_world_boss_person]`）时误读槽 `0` 而非槽 `1`。
3. **重登 `9010(10001)` 红点回放（证据缺口）**：本机无真机客户端 `Info_*.txt` 日志与 `MainLinearTaskMgr.lua.bin` / `CommonTaskMgr.lua.bin`，且服务端 `909103` 模块 `90` 线缆格式在 `2026-12-06T09:21Z`（正常）与 `12:34Z`（开始回放）之间一致；不凭空猜测客户端内部原因，待用户补充一次登录后的客户端 `Info_*.txt` 日志定位 `MainLinearTaskMgr.LoginParse` 为何未生效。

## 修复

- `personal-server/game/task-service.mjs`：
  - `guildJoinedProgress` 改为优先读取 `login?.guildId ?? login?.guild?.id ?? login?.guild_info?.guild_id ?? login?.guild_id ?? 0`（核验全仓库其余 `pb_res_guild_login` 调用点均已读 `guildId`）。
  - `worldBossHistoryMaxDamageProgress` 模块回退改为优先读取 `WORLD_BOSS_MODULE` 槽 `1`（`pb_world_boss_person`），兼容单槽回退槽 `0`。
- `personal-server/test/task-service.test.mjs`：新增 `LT2` 回归用例，覆盖未入会拒 `5`、真实 `pb_res_guild_login.guildId="900001"` 领取 `10061` 并到账 `101500×20`，以及模块 `164` 双槽槽 1 伤害读取。

## 验证

| 级别 | 内容 | 结果 |
| --- | --- | --- |
| 组件与网关回归 | `task-service.test.mjs`、`item-commontask-service.test.mjs`、`item-everytask-service.test.mjs`、`gameplay-gateway.test.mjs`、`growth-target-service.test.mjs` + `npm run check:command-dispatch` | 67/67 通过、0 失败；审计 1407/0 未路由 |
| 临时 TCP | `gameplay-gateway.test.mjs` 含真实 TCP 909103/9010/9005/重登用例 | 已包含在 67/67 中通过 |
| 部署 | 命运一服（`140.143.142.251`，`fate-covenant-realm-1@data-game.service`） | 合入推送 `origin/main` 后备份部署 |
| APK 真机 | 领取主线 `10061` 确认到账 `101500×20` 不再报配置出错；提供登录 `Info_*.txt` 排查 `10001` 红点 | 待用户验收 |

## 防复发

- `task-service.test.mjs` 固化 `LT2` 用例，直接使用真实 `codec.pack('pb_res_guild_login', { guildId: '900001' })` 驱动 `9010(10061)`，禁止再以不存在的 `guild_info.guild_id` 字段名验收；同时锁定模块 `164` 双槽槽 `1` 校验。
- 已记入 [BUG-MEMORY.md](BUG-MEMORY.md) 与 [README.md](README.md)。

## 未验证项与边界

- 重登后主线任务栏退回 `10001` 亮红点问题因本机缺少真机 `LogFiles/Info_*.txt` 与 `MainLinearTaskMgr.lua.bin` 尚未定位客户端侧根因，需用户提供一次登录后的客户端日志继续深挖。
- 本轮未操作 APK/真机/模拟器。
