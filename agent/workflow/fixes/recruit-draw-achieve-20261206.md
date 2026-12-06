# R6 — 精英招募招募次数领奖进度没有增加

更新时间：2026-12-06（Asia/Shanghai）。分支：`fix/recruit-draw-achieve-20261206`。

## 1. 现象与触发
- **用户反馈**：2026-12-06 15:18 用户在命运一服进行多次精英招募（`draw_lib = 2`）后，界面上的招募次数领奖进度没有增加。
- **真实请求与线上只读核对（`/data/game/realms/1/data/events.jsonl` 与 `/data/game/realms/1/data/game.local-only.sqlite`）**：
  - 时间：`2026-12-06T07:15:17Z`–`07:16:xxZ`（北京时间 `15:15`–`15:16`）
  - 命令：`type: 601`（`HeroCmd.req_draw_hero`），`draw_lib = 2` 连续 8 次十连。
  - 线上数据库 `role_id = 1` 现状：
    - 模块 10 `pb_hero_draw_info`：`lib = 1 draw_count = 111`，`lib = 2 draw_count = 80`，`achieve_list = []`（尚未领奖）。
    - 模块 21 `pb_count_statics_data`：槽 1（`TID_COUNT_DRAW = 1`）已记录 `{ id: "1", total: "111" }` 与 `{ id: "2", total: "80" }`，而槽 49（`TID_COUNT_DRAW_ACHIEVE = 76`）为空。

## 2. 证据路径
- 线上事件日志：`/data/game/realms/1/data/events.jsonl`（2026-12-06 07:15–07:16 UTC）
- 线上只读 SQLite：`/data/game/realms/1/data/game.local-only.sqlite`（`login_modules` 模块 10 与模块 21）
- 官方抓包基线：`personal-server/fixtures/login-modules.seed.json`
  - `m21[1]`（`TID_COUNT_DRAW = 1`）：`{"list":[{"count_list":["1"],"snapshot_list":[],"id":"1","total":"1","mod_day":"20751"}]}`
  - `m21[49]`（`TID_COUNT_DRAW_ACHIEVE = 76`）：`{"list":[{"count_list":["1"],"snapshot_list":[],"id":"1","total":"1","mod_day":"20751"}]}`
- 客户端 Lua 字节码与静态表：
  - `CountStatisticsTable.lua.bin`（proto 38, PC 528–533）：
    - `75` = `TID_COUNT_SERVER_HERO_DRAW`（`type = 2 = E_SERVER`, `custom_login = true`）
    - `76` = `TID_COUNT_DRAW_ACHIEVE`（`type = 0 = E_ROLE`, `custom_login = false`，模块 21 第 49 槽，按 1-based 下标）
  - `HeroDrawQualityNode.lua.bin`（proto 43）：仅当 `drawLib == TID_QUALITY_DRAW_LIB (2)` 时绑定 `DrawAchievementMgr.GetAchievementProgressNodeParams(drawLib)`。
  - `DrawAchievementMgr.lua.bin`（proto 3 `@794` / proto 5 / proto 14 / `@1444` / `@1740`）：
    - `GetAchievementDrawCount(tid)` 调用 `CountStatisticsMgr.GetTotalCount(CountStatisticsTable.TID_COUNT_DRAW_ACHIEVE, { tid })`，从 `statMap[76]` 中查找 `id == tid`（即 `id == 2`）的 `total`。
    - `IsAchievementAwardGot` / `SetAchievementAwardGot` 使用 `index = libTid % 1000`（`2001 → 1`, `2002 → 2`）直接调用 `Core.BitBlock:Get(index)` / `Set(index, true)`（0-based MSB-first，`2001` 对应 `0x40`、`2002` 对应 `0x20`）。
  - `HeroDrawAchievementEntranceNode.lua.bin`（proto 6）：`_OnStatisticChange` 仅当 `statTid == 76` 且 `expandId == self.drawId (2)` 时刷新进度条。
  - `personal-server/assets/tables/HeroTable.data.lua.json`：`DrawAchievementAward` 仅 `tid: 2`，`award_lib: [2001..2102]`，`red_dot: 173889629496`（与 `HeroTable.Draw[2].red_extra` 一致）。

## 3. 根因
`personal-server/game/recruit-service.mjs` 存在四处与原版契约不一致的实现：
1. **统计 ID 错用**：常量 `TID_COUNT_DRAW_ACHIEVE` 被误写为 `75`（实际 `75` 是全服招募自定义统计 `TID_COUNT_SERVER_HERO_DRAW`），而原版招募成就统计是 `76`。
2. **模块 21 槽 49 缺失写入与登录回填**：`ensureLoginState` 与 `draw` 只写模块 21 槽 1（`TID_COUNT_DRAW = 1`），从未写入或回填槽 49（`TID_COUNT_DRAW_ACHIEVE = 76`），导致重登后客户端 `statMap[76]` 为空。
3. **实时推送 `2000` 的 `stat_tid` 与 `id / expand_id_list` 错位**：`draw` 此前推送 `stat_tid: 75` 且 `id: "0"`、`expand_id_list: ['0']`，客户端 `HeroDrawAchievementEntranceNode._OnStatisticChange` 与 `GetAchievementDrawCount(2)` 要求 `stat_tid: 76` 且按卡池分维度写入 `id: String(lib)`、`expand_id_list: [String(lib)]`。
4. **领奖 `662` 进度口径与 `BitBlock` 偏移偏差**（同类审计一并修复）：
   - `claimAchievementAward` 原按全池总抽数（`sum(draw_count)`）而非 `lib = 2`（`ACHIEVEMENT_AWARD_TID = 2`）的精英招募次数校验；
   - `hasAchievementAward` / `setAchievementAward` 使用了 `index - 1`（`2001 → bit 0 = 0x80`），而客户端 `Core.BitBlock:Get(libTid % 1000)` 直接按 0-based `index`（`2001 → bit 1 = 0x40`）读写；线上 `role_id = 1` 的 `achieve_list` 为空，无旧位迁移风险。

## 4. 修复内容与影响范围
- `personal-server/game/recruit-service.mjs`：
  - 区分 `TID_COUNT_SERVER_HERO_DRAW = 75`（保留 `77901` 全服招募查询）与 `TID_COUNT_DRAW_ACHIEVE = 76`；从 `CountStatisticsTable` 自动定位非自定义 `E_ROLE` 槽位 `drawAchieveStatisticsSlot`（1-based 槽 `49`）。
  - 泛化 `updateCountStatistics(model, modules, slot, lib, count, seconds, minimum)` 与 `countStatisticsPush(statTid, data, lib)`。
  - `ensureLoginState()` 对每个卡池 `lib` 同时幂等回填模块 21 槽 1（`1`）和槽 49（`76`），上线后 `role_id = 1` 既有 80 次精英招募将在下次 `909103` 登录自动回填到槽 49。
  - `draw()`（`601`）同步更新槽 1 与槽 49（`id = String(lib)`），分别推送 `type: 2000`：`{ stat_tid: 1, expand_id_list: [String(lib)] }` 与 `{ stat_tid: 76, expand_id_list: [String(lib)] }`。
  - `claimAchievementAward()`（`662`）改按 `lib = 2` 的 `draw_count` 校验，并改为直接使用 `bit-block.mjs` 的 `hasBit` / `setBit`（`index = awardLib % 1000`）读写 `award_state`。
- `personal-server/test/recruit-service.test.mjs`、`personal-server/test/gameplay-gateway.test.mjs`：更新旧 `stat_tid: 75` 断言，补充槽 49 登录回填、精英 10 连 `2000` 推送 `stat_tid = 76 / expand_id_list = ['2']`、`662` 仅认 `lib = 2` 与 `Core.BitBlock` 偏移及重登持久化的单元和临时 TCP 回归。

## 5. 验证等级
- **组件测试**：通过 — `recruit-pool-restrictions.test.mjs` + `recruit-service.test.mjs` + `draw-activity-service.test.mjs` + `hero-support-service.test.mjs` 共 64/64 通过。
- **临时 TCP**：通过 — `gameplay-gateway.test.mjs` 定向回归（`642 elite wish` + `elite draw achievement stat 76`，2/2 通过）：验证预置 `lib=1:111, lib=2:80` 登录后模块 21 槽 49 自动回填 `id="2", total="80"`，执行精英十连推送 `2000 (stat_tid=76, expand_id_list=['2'], total="90")`，领 `662 [2001]/[2002]` 成功且重登 `award_state[0] === 0x60`。
- **部署**：合入 `origin/main` 后部署至命运一服并完成隔离备份副本冒烟、重启与健康检查（详见部署结果）。
- **APK 真机**：待用户在客户端重登确认已有 80 次进度恢复、继续精英招募实时增长、领奖与重登状态一致。

## 6. 防复发措施
- 单元测试锁定：`TID_COUNT_DRAW_ACHIEVE = 76` 写入模块 21 槽 49（按 `id = String(lib)` 分池）、`601` 实时推送 `stat_tid = 76, expand_id_list = [String(lib)]`、`662` 拒绝仅有 `lib = 1` 抽数、按 `lib = 2` 达标发奖且 `award_state[0]` 对齐 `Core.BitBlock`（`2001 → 0x40`, `2001+2002 → 0x60`）。
- 真实临时 TCP 回归锁定 `909103` 回填 → `601` 推送 → `662` 领奖 → `909103` 重登持久化全链路。
- 记入 [BUG-MEMORY.md](BUG-MEMORY.md) 与 [README.md](README.md)。

## 7. 未验证项与已知边界
- 客户端真机红点刷新、进度条 UI 表现与 `662` 领奖弹窗待用户实机重登验收。
- `77901` 仍保留用于 `TID_COUNT_SERVER_HERO_DRAW = 75`（全服招募总数自定义统计），不影响精英成就统计 `76`。
