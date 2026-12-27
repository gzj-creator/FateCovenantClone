# PT7 / HK1 勇士之塔爬塔挂机时间恒为 0 与日常任务“勇士之塔通过 10 关”不累计修复

## 现象与触发

- 时间：2026-12-27 23:27（UTC+8）
- 现象 1（**HK1：爬塔挂机时间一直是 0**）：玩家在命运一服勇士之塔已通关至 65 层（`peak_tower_state.max_layer=65`），但爬塔挂机时间一直显示 0。
- 现象 2（**PT7：日常任务“勇士之塔通过 10 关”未完成**）：玩家当日已爬塔几十关，日常任务 `DailyTask[4]`（`TaskType 1603`，目标 10 关）仍显示 0/10 未完成。

## 证据路径

- 线上只读 SQLite：`/data/game/realms/1/data/game.local-only.sqlite`
  - `peak_tower_state`：`role_id=700001, layer=65, max_layer=65, max_layer_time='2026-12-27T15:26:37.000Z'`
  - `hook_state`：`[]`（空表，从未持久化写入 `hook_type=10`）
- 配置表资产：
  - `personal-server/assets/tables/HookTable.data.json.gz`：`Type[10]`（`peak_tower_hook`，`max_fixed_period=86400`、`produce_period=300`），`Stage` 按 10 层一档分布（`1000001/1000010/.../1000060/1000070`，自 `1000060` 起产出非 0 `[[157002,21600],[17002,2880]]`）
  - `personal-server/assets/tables/TaskTable.data.lua.json.gz`：`DailyTask[4]`（及 `35/65/97/125` 等）指向 `TaskType[1603]`（`progress_type=2, data=9, stat_expand=[2]`）；同槽 `TaskType[1601]` 指向 `data=9, stat_expand=[1]`

## 根因

1. **HK1（爬塔挂机时间恒为 0）**：
   - `gateway.mjs:1562-1564` 登录模块 `89`（`pb_hook_info`）仅写入了 `minigameAct.homelandHookLoginPayload`（`type=27` 家园挂机），未合并 `hookService.loginPayload()`（`type=10` 勇士之塔与 `type=20` 心灵试炼及 `fast_hooks`）。
   - `hook-service.mjs` 的 `readRow()` 在 `hook_state` 缺行时仅在内存构造 `{ lastGatherTime: currentSec, lastReapTime: currentSec }` 而不落盘，导致每次登录或 `78202` 预览都把 `last_gather_time` 重置为当前秒，`now - last_gather_time` 恒为 0；同时 `preview()` 未按 `HM2` 契约将累计产出结算写入 `cache_list`。
   - `stageForType(10)` 仅精确查 `1000000 + layer`，非 10 的倍数层（如 `layer=65`）查不到 `1000065` 而退回 `1000001`（`fixed_award` 全为 0）。
2. **PT7（日常任务勇士之塔通过 10 关不完成）**：
   - `peak-tower-service.mjs` 的 `challenge()` 胜利落盘时从未写入模块 `21` `CountStatistics` 槽 `9`（`expand_id=1` 与 `2`），也未推送 `2000`（单 binary ETF `pb_count_statics_send_list`），导致所有依赖 `TaskType 1601/1603` 的日常任务恒为 0。

## 修复内容与影响范围

- `personal-server/game/hook-service.mjs`：
  - `readRow` 支持首次缺行持久化落盘（`type=10` 且 `peak_tower_state.max_layer >= 1` 时按 `max_layer_time` 校准初始起点）；
  - 新增 `reapEntry` 将截至 `min(now, last_gather_time + max_fixed_period)` 的产出写入 `cache` 并推进 `last_reap_time`（保持 `last_gather_time` 不变），统一用于 `loginPayload`/`78202 preview`/`78201 gather`；
  - `readHookTables` 构建 `stagesByType` 升序索引，`stageForType(10)` 向下匹配 `tid <= 1000000 + layer` 的最大档（如 `layer=65 → 1000060`）。
- `personal-server/game/gateway.mjs`：
  - 登录模块 `89` 先生成 `hookService.loginPayload()` 再交由 `minigameAct.homelandHookLoginPayload(state.roleId, baseHookBytes)` 合并 `type=10/20/27` 与 `fast_hooks`；
  - 登录投影模块 `21` 之前调用 `peakTower.ensureTodayStatistics()`。
- `personal-server/game/peak-tower-service.mjs` 与 `personal-server/game/peak-tower-battle.mjs`：
  - `challenge()` 胜利时写入模块 `21` 槽 `9`（`expand_id: [1, 2]`）并通过单 binary ETF 推送 `2000`；`peak-tower-battle.mjs` 透传 `pushes`；
  - 新增 `ensureTodayStatistics()` 对当日已爬塔但槽 `9` 为 0 的存量角色幂等回填当日通关层数。
- 刷新 `personal-server/config/command-dispatch-audit.json`。

## 验证等级

- 组件与临时 TCP 测试：通过（`peak-tower-battle.test.mjs`、`battle-peaktower-service.test.mjs`、`hook-evidence.test.mjs`、`guild-activity-service.test.mjs`、`world-boss-and-red-envelope.test.mjs` 共 37/37 通过，`npm run check:command-dispatch` 通过）。
- 部署验证：合入 `origin/main` 并部署命运一服后核验服务与端口。
- APK 真机验证：待用户在命运一服重登复测爬塔挂机时间与日常任务“勇士之塔通过 10 关”。

## 防复发措施

- 在 `personal-server/test/peak-tower-battle.test.mjs` 新增 `PT7`（验证 `207` 胜利写入槽 `9` `expand_id=1/2`、推单 binary ETF `2000` 与 `ensureTodayStatistics` 幂等回填）与 `HK1`（验证 `hook_state` 首次落盘、推进 1 小时后 `last_gather_time` 不重置且 `layer=65` 匹配 `1000060` 产出非空）。
- 写入 `BUG-MEMORY.md` 与 `agent/workflow/fixes/README.md`。
