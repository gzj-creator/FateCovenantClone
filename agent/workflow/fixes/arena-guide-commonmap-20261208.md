# SA1 / HA1 / CM1 竞技场新手引导循环与奖励/排名异常、荣耀排位战卡顿与榜单不变、魔灵大陆配置出错

日期：2026-12-08（Asia/Shanghai）；基线：`origin/main@9ca3378`。

## 现象与触发

用户真机连接命运一服（`140.143.142.251`，角色 `100001`）反馈五项问题：
1. 每次登录新手引导都要过一遍竞技场（Guide `213`：`FunOpen 1040`，步骤 `213002/213004/213005`）。
2. 每次登录主线任务红点都在、领取了也在（`9010` 回放 `10001`、`receiveTid=10057`）。
3. 竞技场（`SwapArena`）胜利“恭喜获得以下奖励”为空，且挑战成功后排名未变化。
4. 荣耀排位战（`HunterArena` `84005`）战斗完卡约 30–43 秒才能确认，且积分与排名不变。
5. 魔灵大陆（`CommonMap` / `PetPlay` `90601(1)`）提示“配置出错”。

## 证据路径

- 命运一服日志 `/data/game/realms/1/data/events.jsonl` 与只读库 `/data/game/realms/1/data/game.local-only.sqlite`（角色 `100001`）：
  - `swap_arena_state` 已有 `fight_times > 0` 与已领 `rank_award`，但 `guides` 缺少 `213` 完成记录。
  - `84005`（`hunter_arena_fight_committed`）后紧跟 29–43s 静默等待，随后客户端发 `2000/2001/84011`。
  - `90601` 载荷 `g2EB`（ETF `1`）被 `common-map-service.mjs` 以 `err=5` 拒绝，登录模块 `160` 为 0 字节。
  - `909103` 模块 `90` 首槽已发 `0a05080110c94e1001`（`receive_tid=10057, data_version=1`），`task-service.mjs` 已同步 `data_version=1` 规范化。
- 客户端 LuaJIT 字节码（`analysis/scratchpad/time-temple-20261108/project/`）：
  - `SwapArenaForm.lua.bin` P11（`TOP_PLAYER_NUM=10, BOTTOM_PLAYERS=5`）：仅在 `idx == _trPlayer.Length - BOTTOM_PLAYERS + 1`（15 槽中的第 11 位）调用 `node:RegisterGuide()` 注册引导节点 `806`；旧服务仅下发 10 槽，导致 `806` 永不注册、引导 `213` 每次重登循环。
  - `SwapArenaMgr.lua.bin` P83（`SetPlayerData`）：仅当 `match_list` 包含 `role_id == selfRoleId` 时更新 `selfRank` 并触发 `EVT_MY_RANK_CHANGE`；旧服务所有条目 `role_id = '0'`，导致客户端排名不刷新。
  - `SwapArenaMgr.lua.bin` P75（PC 87–98）：以 Lua 1-based 下标访问 `fight_award.award_group[fight_award.award_index]`；旧服务发 `award_index: 0` 取到 `nil`，导致胜利奖励弹窗为空。
  - `SwapArenaMgr.lua.bin` P74：从 `report.req` 解码 `pb_swap_arena_fight_req`。
  - `FightResultHunterArenaForm.lua.bin` P8（`_GetDefRoleId`）：`def_role_id == 0` 时回退 `tonumber(fightReport.req)`；`HunterArenaDataMgr`/`HunterArenaReqMgr` 使用 `RankTable` ID `60/61/62`。
  - `CommonMapMgr.lua.bin` / `PetPlayMgr.lua.bin` / `PetPlayDataMgr.lua.bin` / `PetPlayMapData.lua.bin` / `pet_play_map_01.lua.bin`：客户端内置 `pet_play_map_01` 完整棋盘（`width=17, height=41, initPos={x:8, y:40}`），`PetPlayTable.Period[1].init_award=[[807002,10]]`，登录模块为 `160`（`pb_pet_play_master`）。

## 根因

1. **SwapArena 与引导 213（SA1）**：`swap-arena-service.mjs` 仅下发 10 个对手且 `role_id` 全为 `'0'`，使引导节点 `806` 无法注册、客户端 `selfRank` 无法更新；`settleFight()` 写 `award_index: 0` 与 Lua 1-based 索引冲突导致奖励弹窗空白；`swap-arena-battle.mjs` 未透传 `report.req` 且主线尚未接入该战斗服务。
2. **HunterArena 84005（HA1）**：`hunter-arena-service.mjs` `fight()` 未置 `report.finish = true` 与 `report.req = String(-bot.tid)` 导致战斗场景等待 `207` 超时卡死约 30–43s，且写入 `hunter_arena_reports` 使用不存在列被静默吞错；同时 `hunter-arena-service` 与 `rank-service` 未写入/采集 `RankTable` `60/61/62`（本服/跨服/双跨服榜），导致战后榜单查询 `2000/2001` 返回空榜与 0 分。
3. **魔灵大陆 CommonMap 90601–90603（CM1）**：`common-map-service.mjs` 对全部 `map_tid` 一律 `err=5` fail-closed，未处理客户端已自带棋盘的 `map_tid=1`（`TID_PET_PLAY`）初始化、首期奖励、节点移动与登录模块 `160` 持久化。
4. **主线任务红点（待真机进一步核对）**：已将命运一服 `task-service.mjs` 的 `pb_linear_task_data.data_version = 1` 规范化同步回主线，并实测命运一服 `909103` 模块 `90` 线缆首槽已为 `receive_tid=10057, data_version=1`；若真机仍有红点，需用户确认红点所在入口（主屏任务栏战策子红点 `TID_MAIN_LINEAR_TALENT` 或其他页签）并补充复现日志。

## 修复范围

- `personal-server/game/swap-arena-service.mjs`：`buildOpponents`/`matchListOf` 统一返回 15 槽（前 10 名 + 4 名可挑战对手 + 第 15 位自身 `role_id=String(state.roleId)`）并自动重建旧 `<15` 槽数据；`settleFight()` 修正 `fightAward.award_index = 1`；`4038` 使用 `tables.firstRankAward` 与 `{ codec }`。
- `personal-server/game/swap-arena-battle.mjs` & `personal-server/game/mission-fight-service.mjs` & `personal-server/game/gateway.mjs`：接入 `SwapArena` 201/207 战斗服务，兼容 `Buffer`/base64 解包 `request.req` 并在 `report.req` 原样保留。
- `personal-server/game/guide-service.mjs` & `personal-server/game/gateway.mjs`：新增 `restoreSwapArenaGuideCheckpoint()`，仅对已有 `swap_arena_state.fight_times > 0` 且已领 `rank_award` 的存量角色在登录时幂等补完引导 `213`（`key_id=213005`），不影响新号。
- `personal-server/config/rank-tables.mjs`、`personal-server/game/hunter-arena-service.mjs`、`personal-server/game/rank-service.mjs`：新增 `RANK_IDS.HUNTER_ARENA_LOCAL/CROSS/DOUBLE_CROSS`（`60/61/62`）及 `WORLD_BOSS/CROSS_WORLD_BOSS`（`187/188`）；`84005` 置 `report.finish = true`、`report.req = Buffer.from(String(enemyId))`、按真实表结构持久化战报、`selfRank(db, score)` 真实计算排名并同步 `ranks.recordScore(60/61/62)`；`rank-service.mjs` `collectScores()` 同步读取 `hunter_arena_state.score` 与世界魔王伤害。
- `personal-server/game/common-map-service.mjs` & `personal-server/game/gateway.mjs`：实现 `map_tid=1`（魔灵大陆）`90601` 周初始化（东八区周一 05:00 `init_time`、`period=1, map_index=1, x=8, y=40`、幂等发 `807002×10`）、`90602` 节点移动持久化、`90603` 扫荡返回与登录模块 `160`（`pb_pet_play_master`）同步；非 `1` 地图继续 `code=5` fail-closed。
- `personal-server/game/task-service.mjs`：同步 `data_version = 1` 规范化。
- `personal-server/config/command-dispatch-audit.json`：随 `gateway.mjs` 接线更新审计快照。

## 验证

| 级别 | 内容 | 结果 |
| --- | --- | --- |
| 新增临时 TCP 回归 | `personal-server/test/arena-guide-commonmap-20261208.test.mjs`（SwapArena 15 槽 + 201 `award_index=1` + 排名更新 + Guide 213 存量恢复/新号不跳过；HunterArena 84005 `report.finish=true` + 榜单 `2001(60)`；CommonMap `90601/90602/90603` + 模块 `160` 重开持久化 + 非法 `map_tid` 拒绝） | 3/3 通过 |
| 相关既有回归 | `battle-core-gateway`、`task-service`、`guide-service`、`int64-report-id` + `check:command-dispatch` | 31/31 + audit 通过 |
| 全量回归 | `npm test --prefix personal-server` | 执行中（部署前确认全绿） |
| 部署 | 命运一服（`140.143.142.251`，`fate-covenant-realm-1@data-game.service`） | 合入 `origin/main` 后执行备份与部署 |
| APK 真机 | 竞技场引导/奖励/排名、荣耀排位战结算与榜单、魔灵大陆进入及主线红点确认 | 待用户真机验收 |

## 防复发与边界

- `SwapArena` 列表必须固定 15 槽（Top 10 + 5 Bottom）且包含自身 `role_id`，`fight_award.award_index` 必须为 Lua 1-based 正整数（`1`），严禁下发 `0`；`201` 战报 `report.req` 须保留原始 `pb_swap_arena_fight_req`。
- 同步结算类战斗回包（含 `HunterArena 84005`）必须显式置 `report.finish = true`，并同步写入 `RankTable` 对应榜号（`60/61/62`），避免客户端等待 `207` 超时与榜读空。
- `CommonMap` 仅对有客户端内置地图与配置证据的 `map_tid=1`（魔灵大陆）开放初始化与持久化，未取证 `map_tid` 维持 fail-closed。
- 未操作 APK、ADB 或真机；主线红点若在部署后真机仍常亮，需结合真机截图区分 `TID_MAIN_LINEAR_TASK` 与 `TID_MAIN_LINEAR_TALENT`（战策红点）。
