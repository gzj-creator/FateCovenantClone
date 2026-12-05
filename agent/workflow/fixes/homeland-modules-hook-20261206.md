# HM2：家园升级报 `{0}不足`、建筑管理空白与家园挂机（模块 `560/561/89` + `78201/78202`）修复记录

## 现象与触发请求

用户在命运一服验证妖灵庭院与家园玩法时反馈三项问题：
1. 点击「家园等级升级」弹窗提示 `{0}不足`（服务端 `events.jsonl` 记录 `110911` 返回 `errCode=301 "Insufficient resource"`）。
2. 打开「建筑管理」（`HomelandHouseManageForm`）界面内部完全空白。
3. 「家园挂机」（`HomelandHookPreviewForm`）无法正常显示与领取挂机收益。

## 证据路径

- 线上实时日志与数据库快照（命运一服 `/data/game/realms/1/data/events.jsonl` 与 `game.local-only.sqlite`）：角色 1 持有物品 `41002` 数量为 `0`，且 `login_modules` 中模块 `89`、`560`、`561` 均为 0 字节空包。
- 客户端模块映射 `personal-server/test/fixtures/ModuleTable.data.lua.json`：
  - 模块 `89` → `HookMgr`（`pb_hook_info`）
  - 模块 `560` → `HomelandMgr`（`pb_homeland_depot`）
  - 模块 `561` → `HomelandAlbumMgr`（`pb_homeland_album_role`）
- 客户端 Lua 字节码与配置表：
  - `HomelandLevelForm`（`proto[5/7/11]`）、`HomelandTable.Level`（Lv1 `cost_item=[[41002,0]]`、Lv2 `[[41002,2]]`、Lv4+ 带 `award`）。
  - `HomelandHouseManageForm` / `HomelandHouseManageHouseNode` / `HomelandHouseManageFloorNode`、`HomelandTable.House`（`tid=1, unlock_level=1`）与 `HomelandTable.Room`（`tid=1, house=1, unlock_level=1`）。
  - `HookHomelandData`、`HookBaseData`（`proto[1/2/4/5/19/24]`）、`HookMgr`（`proto[4/6/9]`）、`HomelandHookPreviewForm`（`proto[8/9/10/12/14/15]`）及 `HookTable.Type[27]`（`homeland_hook`，`max_fixed_period=28800`，`flush_interval=3600`，`clear_cache=false`，21 档 `Stage 2700000..2700020` 纯 `fixed_award [[833502, N]]`、`random_award=[]`）。

## 根因

1. **登录缺失模块 `560/561/89`**：`gateway.mjs` 的 `909103` 登录回包未写入模块 `560`（`pb_homeland_depot`）、`561`（`pb_homeland_album_role`）和 `89`（`pb_hook_info`）。
   - 客户端 `HomelandMgr.GetLevel()` 读空包默认为 `0`，导致 `HomelandLevelForm` 误查 `Level(0+1) = Level(1)`（`cost_item = [[41002, 0]]`），`IsLevelCostEnough()` 误判材料足够并放行点击升级，发送 `110911` 后服务端按 `1 → 2`（消耗 `41002 × 2`）返回 `301`，客户端 `ErrorCodeTable[301]` 缺参直接渲染字面量 `{0}不足`。
   - 同时 `HomelandMgr.GetHouseList()` 因 `level=0` 且 `house_list=[]` 为空，导致「建筑管理」内部空白。
2. **家园挂机 `78201/78202` 未实现且首版 `78202` 漏写 `cache_list`**：
   - `78201`（`req_hook_gather`）与 `78202`（`req_hook_preview`）此前全部落在 `r1FailClosed` 返回 `err=5`。
   - 客户端 `HookMgr` 处理 `78202`（`pb_hook_preview_rsp`）时实际走 `ParseHookData(rsp.hook)` 刷新 `HookBaseData.cachedAwardL = hook.cache_list` 与 `lastReapTime = hook.last_reap_time`，再由 `HomelandHookPreviewForm._RefreshAward()` 读 `GetCacheAward()` 显示可领奖励并由 `_TryReqPreviewAward()` 检查 `lastReapTime` 控制刷新间隔。若 `78202` 不将累计收益结算写入 `hook.cache` 并推进 `last_reap_time`（同时保持 `last_gather_time` 不变），预览窗会持续显示空奖励且在 1 小时后循环轮询 `78202`。
3. **升级奖励与房间排布持久化遗漏**：`110911` 未在升级时结算旧等级挂机收益及发放 `HomelandTable.Level.award`（如 Lv4 的 `833502 × 300`、`101500 × 100`、`830602 × 2`）；`110913` 未持久化 `house.sort_index`、`house.house_style_tid` 与 `room.sort_index`。

## 修复范围

- `personal-server/game/gateway.mjs`（随 `5a5cb99` 合入）：
  - `909103` 登录回包补充权威模块 `560`（`homelandLoginPayload`）、`561`（`homelandAlbumLoginPayload`）与 `89`（`homelandHookLoginPayload`，保留已有其他挂机类型）。
  - 在 `r1FailClosed.supports(type)` 分支内优先调用 `minigameAct.tryExecuteHomelandHook(type, rawBytes)` 处理 `type_list=[27]` 的 `78201/78202`，其余 11 种未建模挂机类型与 `78203/78204/78205` 继续保持 R1 fail-closed（`err=5`）。
- `personal-server/game/minigame-act-service.mjs`（基础实现随 `5a5cb99` 合入，本轮补充 `reapHomelandHook`）：
  - `reapHomelandHook(hookState, homelandLevel, at)` 在 `homelandHookLoginPayload`（模块 `89` 登录）与 `78202`（预览）中按 `min(at, last_gather_time + max_fixed_period)` 结算累计收益写入 `hook.cache` 并推进 `last_reap_time`（不推进 `last_gather_time`，重复预览幂等无复算）。
  - `78201`（领取）发放 `Math.floor(total)` 整件 `833502`、保留小数余量于 `cache_list`，同步推进 `last_reap_time` 与 `last_gather_time`。
  - `110911` 升级前按旧等级结算挂机收益，并按 `Level.award` 发放等级奖励；`110913` 持久化房屋与楼层排序及风格。
- `personal-server/test/minigame-act-service.test.mjs`、`personal-server/test/item-shop-service.test.mjs`：新增模块 `560/561/89`、`78202` `cache_list`/`last_reap_time` 幂等预览、`78201` 小数余量保留、升级结算与 `Level(4).award`、非 `27` 挂机 fail-closed（`err=5`）回归测试。

## 验证等级

- **组件与临时 TCP 测试（本地 Windows + 远端 Linux Node v26.13.0）**：`minigame-act-service.test.mjs`、`item-shop-service.test.mjs`、`hook-evidence.test.mjs`、`hook-tables.test.mjs`、`r1-fail-closed-command-service.test.mjs` **80/80 通过**；`npm run check:command-dispatch` 通过。
- **实时副本演练（命运一服角色 1 `VACUUM INTO` 副本真实 TCP）**：
  - `909103` 登录返回非空模块 `560`（`level=1`, `houses=1`, `roomsH1=1`, `refresh_time=1796418000`）、`561` 与 `89`（`type=27`, `old_stage=[2700000]`，自动结算离线余量进 `cache_list`）。
  - 推进 2 小时后 `78202 [27]` 返回 `award=[{tid:'833502', num:'2'}]` 且 `hook[0].cache_list` 同步填充、`last_reap_time` 推进、`last_gather_time` 保持不变。
  - `78201 [27]` 实发 `833502 +2` 并重置双时间戳；`78202 [10]` 返回 `err=5`；`110911` 在 `41002=0` 时返回 `err=301`。
- **生产部署（命运一服 `140.143.142.251`）**：一致备份 `/data/game/backups/homeland-hook-preview-20261206-012114/`，已上线重启 `fate-covenant-realm-1@data-game.service`（`MainPID=1341879`），五端口（`18880/18881/18882/18883/19090`）监听正常，`PRAGMA quick_check = ok`。
- **未验证项**：APK 真机重登后的家园升级面板、建筑管理拖拽与家园挂机领奖实操视觉验收待用户确认。

## 防复发措施

1. 任何新增或修复常驻子系统（家园 `560`、图鉴 `561`、挂机 `89` 等）必须先核对 `ModuleTable` 并在 `909103` 下发权威初始化载荷，严禁留 0 字节空包让客户端读到 `level=0` / 空列表。
2. 挂机系统 `78202`（`req_hook_preview`）与登录模块 `89` 必须将截至 `min(now, last_gather_time + max_fixed_period)` 的收益结算进 `hook.cache_list` 并推进 `last_reap_time`（保持 `last_gather_time` 不变），以对齐客户端 `HookMgr.ParseHookData` → `HookBaseData:GetCacheAward()` 与 `flush_interval` 轮询门禁；仅 `78201` 才发放整件并重置 `last_gather_time`。
3. 挂机单类型（`type=27`）放行须放在 `r1FailClosed.supports(type)` 内精准过滤 `type_list.every(id => id === 27)`，保证其他未取证挂机类型与 `78203–78205` 继续 fail-closed，且 `hook-evidence.test.mjs` 与 `check:command-dispatch` 持续通过。
