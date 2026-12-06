# WB1：点击魔王讨伐战提示“仅显示物品不可操作”（91801/91802 误挂 1224 门禁、FunOpen 1224 缺失、WorldBoss 排期与模块 164 同步修复）

日期：2026-12-06

## 1. 现象与触发

- 用户反馈：在命运一服点击“魔王讨伐战”入口弹出“仅显示物品不可操作”（语言 `200225`，对应服务端错误码 `309`）。
- 线上证据（`140.143.142.251:/data/game/realms/1/data/events.jsonl` 与只读核对 `game.local-only.sqlite`）：
  - `2026-12-06T10:49:27.936Z`（`seq=66`）与 `10:49:37.209Z`（`seq=73`）：客户端发送 `91801`（`req_world_boss_enter_map`），网关记录 `fun_open_command_denied`（`requires:[1224], missing:[1224]`），返回 `errCode: 309`。
  - `2026-12-06T10:49:34.346Z`（`seq=72`）与 `10:49:49.105Z`（`seq=75`）：退出场景发送 `91802`（`req_world_boss_leave_map`），同样因 `missing:[1224]` 返回 `errCode: 309`。
  - 只读核对命运一服 SQLite：角色 `role_id=1` 当前主线进度 `pb_mission.mission_id = 80205`（主线 8-5，尚未通关 8-10 `80210`），模块 `3` 未开启 `1224`，模块 `164`（世界魔王）两个槽位均为空字节 `Buffer([])`；`world_boss_state`/`world_boss_daily`/`world_boss_kills` 均为空。

## 2. 证据路径

- 入口与场景协议流（`analysis/scratchpad/time-temple-20261108/project/`）：
  - `AuctionIntroduceNode`（proto 1）与 `WorldBossEntryNode.OnClick`（proto 4）均直接调用 `WorldBossScene.StaticOpen()`；
  - `WorldBossScene.StaticOpen`（proto 0）与 `StaticClose`（proto 1）无条件发送 `91801`（`WorldBossMgr.Enter()`）与 `91802`（`WorldBossMgr.Leave()`）——即使 `FunOpen 1224` 尚未解锁；
  - `WorldBossForm._Refresh`（proto 3）判定 `WorldBossMgr.IsOpen()`（`FunOpenMgr.IsOpen(1224, false) and map.cur_boss ~= nil`），未解锁时进入 `STATE.NOTICE`（`WorldBossNoticePanel._ShowTipInfo` proto 3），读取 `WorldBossMgr.GetBossData()` 并通过 `FunOpenMgr.GetFunOpenFailedTips(1224)` 正常展示“通关 8-10 解锁”，而非报错 `309`。
- 原版功能开放条件：
  - `analysis/tmp/g1-lua32/FunOpenTable.json.gz` `FunOpen[1224]`：`target=1`（`client_req_to_open=true`）、无 `Show` 行、`sys_switch=164`、`asserts=[955132601224]`、`tip_params=[[8,10]]`。
  - `analysis/scratchpad/game-rules-20261114/MethodScript.data.lua.bin` proto 280（`955132601224`）：9 条指令，`EGreaterThan(GetPassedSection(), 80210)`（通关 8-10）。
- 客户端世界魔王排期与登录契约：
  - `WorldBossMgr.LoginParse`（proto 1）：模块 `164` 为二元 ETF 列表 `[pb_world_boss_server, pb_world_boss_person]`；`RevFunOpen`（proto 80）在 `1224` 开启时从 `extraDataMap[1224]` 解析 `pb_world_boss_server`。
  - `WorldBossMgr.GetBossSplitIdx`（proto 81）：`ServerInfo.OpenTime() >= WorldBossTable.Const(1).boss_cut_time (1748379600)` 取索引 `2`（新服 `open_date[1]`），否则取索引 `1`（老服 `open_date[0]`）。
  - `WorldBossMgr.GetOpenData`（proto 22）与 `GetShowTime`（proto 21）：24 只 Boss 的 `open_date` 为 1-based 开服业务日（新服 `1, 3, 7, 11, ..., 91`；老服首只 `2`），末只（24 号）之后每 `auto_loop_day=4` 天自动循环；`cur_boss.refresh_day` 为当前 Boss 的开服起始业务日（如命运一服第 9 天应为 Boss 3、`refresh_day=7`）。
  - `personal-server/assets/protobuf/world_boss.db.proto.bin`：`pb_world_boss_server.map_role_list` 为 `repeated uint64`、`is_close` 为提前结算标记（正常为 `false`）；`pb_world_boss_person.attach_skill` 为 `uint64`、`achievements` 直接交给 `Core.BitBlock(bytes)`（原始 MSB-first 位图字节）。

## 3. 根因

1. **命令门禁误报**：`personal-server/config/command-gate-rules.json` 由 `same_file_unique` 启发式将 `91801`/`91802` 误挂 `requires: [1224]`（`directIds: []`），导致主线未达 8-10 的玩家在预告/预览进入和退出魔王场景时被网关直接拒收并弹出 `309`（“仅显示物品不可操作”）。
2. **`FunOpen 1224` 永久处于 `evidence_gap`**：`tools/extract-fun-open-rules.mjs` 未将已核验的 `KNUM` 断言 `955132601224`（`GetPassedSection >= 80210`）纳入 `NUMBER_THRESHOLD_BINDINGS` 与 `CONDITION_BINDINGS[1224]`，导致即使通关 8-10 后 `1224` 也无法解锁。
3. **`world-boss-service.mjs` 与 `gateway.mjs` 存在四处真实契约缺陷**（放行 `91801` 后会立刻触发 `code 5` 或结构错乱）：
   - `gateway.mjs` 构造 `createWorldBossService` 时未传 `serverOpenedAt: calendar.serverOpenedAt`；
   - `world-boss-service.mjs` 的 `resolveBoss` 误把 `open_date` 当作公历 `[月, 日]` 匹配，在非命中日直接抛出 `code 5`（“配置出错”），且 `cur_boss.refresh_day` 误填当日而非当期起始日；
   - `serverPb` 将 `map_role_list`（`repeated uint64`）误填为打包的 `pb_rank_obj` Buffer，将 `is_close` 写反为 `inMap ? true : false`；`personPb` 将 `attach_skill`（`uint64`）误填为 `[]` 且未写入 `Core.BitBlock` 成就位图；
   - `gateway.mjs` 未在 `909103` 登录调和与 `7000 [1224]` `extraForOpen` 中同步模块 `164`（`pb_world_boss_server` + `pb_world_boss_person`）。

## 4. 修复内容与影响范围

- `tools/extract-fun-open-rules.mjs` & `personal-server/config/fun-open-rules.json`：绑定已逐指令核验的 `955132601224`（`GetPassedSection >= 80210`）到 `1224`（无关共享行 `1265` 保持 fail-closed），重新生成 `fun-open-rules.json`（`ready: 186, evidenceGap: 337, readyAsserts: 97`）。
- `personal-server/config/command-gate-rules.json`：移除场景预览命令 `91801`、`91802` 的 `[1224]` 门禁，保留 `91803`、`91804`、`91805` 的 `[1224]` 门禁（`rules: 178, fileRules: 164`）。
- `personal-server/game/world-boss-service.mjs`：
  - 按 `WorldBossMgr.GetBossSplitIdx`（`boss_cut_time=1748379600`）、`open_date`、`serverDay`（05:00+08）和 `auto_loop_day=4` 实现 `resolveSchedule`（未配 `serverOpenedAt`/`bossTid` 继续 fail-closed；老服第 1 天先于 `open_date[0]=2` 返回 `cur_boss=undefined`）；
  - 修复 `cur_boss.refresh_day`、`alive_day`、`map_role_list`（`uint64[]`）、`is_close: false`、`attach_skill: '0'` 与原始 `Core.BitBlock` `achievements`；
  - 新增 `synchronizeModel(model, db)` 并在 `enterMap`/`recordDamage`/`receive`/`achievement` 事务内同步模块 `164`。
- `personal-server/game/gateway.mjs` & `personal-server/config/command-dispatch-audit.json`：向 `createWorldBossService` 传入 `serverOpenedAt: calendar.serverOpenedAt`，在 `909103` 登录调和调用 `worldBoss.synchronizeModel(model, db)`，在 `features.extraForOpen(1224)` 返回 `pb_world_boss_server` 字节，并刷新命令派发审计（`unrouted: 0`）。
- 测试：新增 `personal-server/test/world-boss-gate-schedule-sync-20261206.test.mjs`；更新 `fun-open-rules.test.mjs`、`command-fun-open-gates.test.mjs`。

## 5. 验证等级

- **组件测试**：`world-boss-gate-schedule-sync-20261206.test.mjs`、`boss-rank-services.test.mjs`、`fun-open-rules.test.mjs`、`command-fun-open-gates.test.mjs`、`command-gate-gateway.test.mjs`、`account-isolation.test.mjs`、`fame-hall-fidelity.test.mjs`、`empty-realm-login.test.mjs` 共 **34/34 通过、0 失败**；`npm run check:command-dispatch` 通过（`total: 1407, unrouted: 0`）。
- **临时 TCP**：已覆盖命运一服第 9 天场景下 8-5 角色（未开 `1224`）`909103` 模块 `164` 下发 Boss 3、`7000 [1224]` 拒绝、`91801`/`91802` 成功无 `309`、`91803/91805` 仍受 `309` 保护；通关 8-10（`80210`）后 `7000 [1224]` 开放并携带 `extra_ret_list[flag=1224]`、`91804/91805` 成功及重登模块 `164` 成就位图持久化。
- **部署**：合入 `origin/main` 后部署命运一服并核对服务、五端口与线上 SQLite 完整性（见部署结果）。
- **APK 真机**：待用户在真机点击“魔王讨伐战”验收（8-5 时正常进入预告页显示“通关 8-10 解锁”且无 `309`，8-10 通关后正式开启）。

## 6. 防复发措施

- `world-boss-gate-schedule-sync-20261206.test.mjs` 固定新老服 `boss_cut_time` 切分、24 只 Boss `open_date` 与 91 天后 `auto_loop_day=4` 循环、8-5 放行 `91801/91802` 拦截 `91803/91805`、8-10 开启 `1224` 下发 `extra_ret_list` 与模块 `164` 原始 `BitBlock` 回归。
- 凡客户端在 `STATE.NOTICE` / 预告场景下无条件发送的场景进出命令（如 `WorldBossScene` 的 `91801/91802`），严禁仅凭 `same_file_unique` 启发式挂上功能开启门禁；同时确保 `WorldBossTable.WorldBoss.open_date` 严格按开服业务日与 `boss_cut_time` 推导、模块 `164` 与 `7000` `extraForOpen` 同步。

## 7. 未验证项和已知边界

- 世界魔王战斗开战/结算（`201/207` 走 `WorldBossTable.WorldBoss.fight_tid` `9300025..9300076`、`pb_world_boss_atk_back`）与世界魔王拍卖尚未在本轮实现（本轮专注修复点击进入/退出 `309`、8-10 开放门禁、Boss 排期与模块 `164` 同步）。
- APK 真机界面与点击验收待用户完成。
