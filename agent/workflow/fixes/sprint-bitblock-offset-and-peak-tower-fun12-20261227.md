> SR3 的键、位偏移与验收结论已撤回，见 [SR5 复盘](sprint-shared-task-data-20261227.md)。SR4 塔层修复仍有效。

# SR3 / SR4 — 招募冲榜位图偏移 +1 导致已领任务重现、勇士冲榜 progress_fun=12 误读团长等级报 311

- 日期：2026-12-27
- 编号：`SR3 / SR4`
- 关联：`PT1`、`A4`

## 1. 现象与触发
- 2026-12-27 21:48–21:49（UTC+8），角色 `700001`（连接 `a07a4b46-2c8f-4dd0-b259-ce8e51a54fe1`）：
  1. **招募冲榜（`act_id: 180015`）**：已领过的 `53001`（进行 40 次招募）与 `53007` 在重登后再次显示可领取；点击发 `79104`（seq 34/37）被服务端返回 `errCode: 310`（`Reward already claimed`，客户端显示“未解锁”）。
  2. **勇士冲榜（`act_id: 12014`）**：`700001` 勇士之塔已打通至 **60 层**，点击领取 `49001`（要求 60 层，`task_type: 1602`，`progress_fun: 12`）发 `79104`（seq 45/46），被服务端返回 `errCode: 311`（`Task progress is insufficient`，客户端显示“已过期”）。

## 2. 证据路径
- `/data/game/realms/1/data/events.jsonl`（seq 34/37 `actId=180015 taskIds=[53001]/[53007] errCode=310`；seq 45/46 `actId=12014 taskIds=[49001] errCode=311`）。
- `/data/game/realms/1/data/game.local-only.sqlite`：`peak_tower_state`（`role_id=700001, layer=60, max_layer=60`）、`activity_claims`（`180015` 已领 `53001..53003, 53007..53014`）、`login_modules(92)`（`receive_data: 'cf4='` = `0x71 0xfe`，bit 0 和 bit 6 均为 `0`）。
- 源码：[sprint-service.mjs](../../../personal-server/game/sprint-service.mjs)、[gateway.mjs](../../../personal-server/game/gateway.mjs)。

## 3. 根因
1. **`SR3` 招募冲榜位图偏移 +1**：客户端 `Core.BitBlock:Get(pos)`（`pos = tid % 1000`，1-based）映射 0-based 位索引 `pos - 1`（`pos=1 → byte 0, 0x80`；`pos=7 → byte 0, 0x02`）。而 `sprint-service.mjs` 原先直接用 `Math.floor(tid%1000/8)` 和 `128 >> (tid % 8)` 写入，全体右偏 1 位，导致 `53001` 写入 bit 1（bit 0 为 0）、`53007` 写入 bit 7（bit 6 为 0），客户端始终把 `53001`/`53007` 判为未领，点击又被数据库 `activity_claims` 以 `310` 拦截。
2. **`SR4` 勇士冲榜 `progress_fun === 12` 错读角色等级**：`sprint-service.mjs:60` 写死 `if (fun === 12) return Number(model.role.level ?? 1)`，而 `TaskType 1602`（`progress_fun = 12`）实为**勇士之塔最高层数**（`peak_tower_state.max_layer` / 模块 13）。`700001` 团长 25 级但塔已 60 层，服务端误按 `25 < 60` 抛 `311`（客户端文案误译为“已过期”，并非活动时间过期）。

## 4. 修复内容与影响范围
- [sprint-service.mjs](../../../personal-server/game/sprint-service.mjs)：
  - `progress_fun === 12` 改为 `peakTowerMaxLayer(model, db, codec)`，同时读取 `peak_tower_state.max_layer/layer` 与模块 `13` 取最大值；
  - 新增 `sprintBitPosition(tid)` / `encodeSprintReceiveBits(taskIds)`，按 `index = (tid % 1000) - 1`（0-based MSB-first）编码 `receive_data`；
  - 新增同步 `synchronizeLogin(activity, atSeconds)`，每次 `909103` 登录从权威 `activity_claims` 自动重建全部冲榜 `receive_data`，自愈存量偏移位图。
- [gateway.mjs](../../../personal-server/game/gateway.mjs)：登录组装模块 `92` 时调用 `sprint.synchronizeLogin?.(activity, loginSeconds)`，并同步更新 `command-dispatch-audit.json`。

## 5. 验证等级
- 单元测试 + 服务回归：`sprint-tasks-and-recruit-rank.test.mjs` + `wallet-service.test.mjs` 30/30 通过（新增 `49001` 60 层塔校验、`53001/53007` 0-based 位图与 `synchronizeLogin` 存量自愈用例）；`check:command-dispatch` 通过（`unrouted: 0`）。
- 线上部署：随本轮合入 `origin/main` 后部署至命运一服并校验五端口与 SQLite 完整性（APK 真机待用户验收）。

## 6. 防复发措施
- `sprint-tasks-and-recruit-rank.test.mjs` 永久断言 `49001`（`progress_fun=12`）在 `role.level=25, max_layer=60` 时通过且返回 `type_tid: 49`（`SprintType.tid`）与 `bit 1`（`0x40`），以及 `synchronizeLogin` 清理旧 `type_tid=180015` 并按 `type_tid=53` 重建 `53001/53007` 得 `0x41`。
- 写入 `BUG-MEMORY.md` `[SR3 / SR4]`。

---

## 7. 复盘修正（`SR3` 复发根因：`pb_sprint_rank_task.type_tid` 实为 `SprintType.tid`，非 `act_id`）
- **复发经过**：首版 `SR3` 仅调整了位偏移未修正 `type_tid`，真机实测 `14:23:33Z` 领取 `12014/49001` 成功后回包携带 `type_tid: 12014`，客户端仍立即保持“可领取”并在 2 秒后重复发 `79104` 报 `310`。
- **原服与源码证据**：
  1. 原服真实抓包 `loginSeedPath`：`act_id=77066` 对应的 `pb_sprint_task_data.task_list` 为 `{ type_tid: 38 }`（即 `SprintType.tid = 38`，而非 `77066`）；
  2. `open_server_sprint.db.proto.bin:46` 注释明确写明 `uint32 type_tid = 1; // 开服冲榜表-冲榜类型表id`；
  3. `first-week-goal-service.mjs:107`、`team-genre-service.mjs:119` 与 `bit-block.mjs:38` 证实客户端 `Core.BitBlock` 直接按 `tid % 1000` 索引 0-based MSB-first 位（`53001 → bit 1 = 0x40`、`49001 → bit 1 = 0x40`、`53007 → bit 7 = 0x01`），此前误信 `activity-ranking/implementation.md` 未经 APK 视觉验收的旧结论把 `type_tid` 写成了 `act_id`。
- **最终修复**：`sprint-service.mjs` 的 `execute` 与 `synchronizeLogin` 同时采用 **`type_tid = sprint.tid`**（`49`/`53`/`55` 等，清除旧 `type_tid === act_id` 残留项）**与 0-based 位索引 `(tid % 1000) - 1`**（`53001/49001 → bit 0 = 0x80`、`53007 → bit 6 = 0x02`）；真机 2×2 排查实证仅当两项同时满足时 `53001`/`53007`/`49001` 才全量对齐客户端；`sprint-tasks-and-recruit-rank.test.mjs` 与 `wallet-service.test.mjs` 30/30 通过。
