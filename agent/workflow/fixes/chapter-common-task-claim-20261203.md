# CT1 主线第四章通关奖励（9005 / 12020001）点击领取失败与通用任务奖励缺失（2026-12-03）

## 现象与触发

- 2026-12-03 22:51:11（CST，UTC `14:51:11.058Z`），角色 1 通过 `type: 207`（seq `18`）通关主线第四章最后一关 `40210`，模块 8 `pb_mission.mission_id` 由 `40209` 推进至 `40210`。
- 22:53:57–22:53:59（CST，UTC `14:53:57Z`–`14:53:59Z`），角色 1 连续点击领取第四章通关奖励，发送 `type: 9005`（seq `31/33/34`，`taskInput: 12020001`），服务端全部拒绝返回 `errCode: 5`（`Common task is not complete`）。

## 证据路径

- 线上日志：`/data/game/realms/1/data/events.jsonl`（`2026-12-03T14:51:11.058Z` `mission_fight_committed` `missionId: 40210`；`2026-12-03T14:53:57.773Z` `common_task_rejected` `type: 9005` `taskInput: 12020001`）
- 线上只读核对：`/data/game/realms/1/data/game.local-only.sqlite`（角色 1 模块 8 `pb_mission: {"mission_id":"40210","pass_count":{"count":21}}`）
- 权威游标与原表：`personal-server/game/mission-fight-service.mjs`（`mission_id` 记录最近已通关关卡，含本关）、`personal-server/game/elite-mission-service.mjs`（`pb_elite_mission.mission_id` 同样记录最近已通关精英关）、`personal-server/assets/tables/TaskTable.CommonTask.1202.data.lua.bin`（`12020001` 字节码中通过 `TSETB` 写入 `award = {2002}`, `award_n = {10}`）

## 根因

1. **通关游标语义相差一关（off-by-one）**：`pb_mission.mission_id` 与 `pb_elite_mission.mission_id` 均保存“最近已通关关卡（含本关）”，而 `task-service.mjs` 的 `passedChapterCount`（`max < cursorKey`）与 `PASSED_SECTION_PROGRESS`（`key - 1`）、`function-manual-service.mjs` 的 `passedChapterCount`（`max < key`）、`mission-extra-service.mjs` 的 `chapterState`（`index < currentIndex`）仍按“下一未通关关卡”计算，导致通关第四章末关 `40210`（`key = 426`）后 `passedChapterCount` 仍为 `3` 而非 `4`，`12020001`（`target_count: 4`）被拒。
2. **通用任务表奖励在 LuaJIT 字节码解析时全部丢失**：`personal-server/config/common-task-tables.mjs` 仅读取 `TDUP` 常量模板数组（其中 `award/award_n/effect` 槽位为 `null`），未执行后续把子表通过 `TGETB`/`TSETB` 写回行数组的 13 条直线字节码指令，导致 `1202`（179 行）、`1602`（1800 行）、`9001`（230 行）全部 `award/award_n` 被读成 `null`；若只修游标，玩家领取 `12020001` 将拿不到 `2002 × 10`。

## 修复范围

- `personal-server/config/common-task-tables.mjs`：按直线 LuaJIT 字节码（`TNEW/TDUP/GGET/MOV/KNUM/TSETB/TGETB/TSETS/TSETV/CALL/RET1`）求值还原全部四组通用任务表的 `award`、`award_n`、`effect` 字段；校验全部 2774 行奖励项均可由 `grantResources` 发放。
- `personal-server/game/task-service.mjs`：`passedChapterCount` 改为 `max <= cursorKey`，`PASSED_SECTION_PROGRESS` 改为直接返回 `key`（不再 `key - 1`），`claimCommonTask` 传入 `{ codec }` 给 `grantResources`。
- `personal-server/game/function-manual-service.mjs`：`passedChapterCount` 改为 `max <= key`。
- `personal-server/game/mission-extra-service.mjs`：`chapterState` 改为 `index <= currentIndex`。
- `personal-server/test/item-commontask-service.test.mjs`：新增 `40209/40210 → 12020001`（含 `2002 × 10` 发放、重开库与重复领取 310）、`10205/10206 → 12010001`、精英第 2 章末关 `→ 90010001`（含 `808002 × 5` 发放）边界回归测试。

## 验证等级

- **组件与回归测试**：`item-commontask-service.test.mjs`（9/9）、`item-mission-service.test.mjs`（10/10）、`function-manual-service.test.mjs`（6/6）、`task-service.test.mjs`（20/20）、`gameplay-gateway.test.mjs`（10/10）合计 55/55 通过。
- **部署验证**：合并至 `main` 后仅切换命运一服 `/data/game/realms/1/release`（保留存档并先做一致 SQLite 备份），重启服务并核对 PID、五端口与就绪日志。
- **APK 真机验收**：待用户上线点击领取主线第四章通关奖励确认到账 `2002 × 10` 且红点消除。

## 防复发措施

- `pb_mission.mission_id` 与 `pb_elite_mission.mission_id` 在全服务端统一按“最近已通关关卡（含本关）”处理，章节/关卡进度边界测试必须精确覆盖“末关前一关拒绝、末关当关通过”，禁止只用下一章第一关做夹具掩盖 off-by-one。
- 直接读取 LuaJIT `.data.lua.bin` 字节码的配置加载器不得只扫描 `TDUP` 常量池而忽略 `TSETB` 回填的嵌套子表；测试必须断言至少一行具体 `award/award_n` 数值，不允许只断言 `award === null`。
