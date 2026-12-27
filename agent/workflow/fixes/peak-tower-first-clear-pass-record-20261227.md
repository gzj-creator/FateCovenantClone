# PT6 试炼之塔（PeakTower）首通仍显示“虚位以待”

## 现象与触发

- 时间：2026-12-27 21:27–21:28（UTC+8，对应线上日志 `2026-12-27T13:27:50Z`–`13:28:00Z`）
- 用户反馈：试炼之塔首通（第 60 层），但首通展示仍然显示“虚位以待”。
- 触发链路：
  - `13:27:50.666Z`（`type=207`）`peak_tower_fight_settled layer=60, won=true`。
  - `13:27:59.672Z`（`type=211 seq=72 bytes=4`）客户端发送 `pb_pass_record_req { pass_tid: 3, id: 60 }` 查询通关记录，线上旧热修仅返回单条 `pass_type: 1` 且缺少 `show_info.power`。

## 证据路径

- 线上日志：`/data/game/realms/1/data/events.jsonl`（连接 `22760a4a-41b0-4df6-8213-f5c76d0d3d08`，行 66249–66256）
- 线上只读 SQLite：`/data/game/realms/1/data/game.local-only.sqlite`（`peak_tower_state` 显示 `role_id=700001 layer=60 max_layer=60`；`battle_pass_records` 中 `pass_tid=3` 为空）
- Protobuf 资产：`personal-server/assets/protobuf/fight_report.db.proto.bin`（`pb_pass_info{ pass_type, fight_id, role_id, pass_score, show_info{ pass_time, level, power, rank_tid } }`）
- 代码差异：线上 `/data/game/realms/1/release/game/battle-record-service.mjs` 存在 2026-12-08 未合入 `main` 的热修，仅合成单条 `pass_type: 1` 且未填 `show_info.power`；`gateway.mjs` 中 `createPeakTowerBattle` 未传入 `onWin` 写入 `battle_pass_records`。

## 根因

1. `personal-server/game/battle-record-service.mjs` 在 `main` 分支中缺少对 `pass_tid === 3`（试炼之塔）的通关记录合成与持久化；线上旧热修只返回了 `pass_type: 1` 单槽且缺少 `show_info.power`，客户端按首通/最低战力/最近通关对应 `pass_type` 索引时未匹配到目标槽位，导致首通位显示“虚位以待”。
2. `gateway.mjs` 创建 `peakTowerBattle` 时未接入 `onWin` 回调，通关胜利未写入 `battle_pass_records`。

## 修复内容与影响范围

- [personal-server/game/battle-record-service.mjs](../../../personal-server/game/battle-record-service.mjs)：新增 `roleShowInfo` 从 `roles.profile_json` 与 `rank_entries`（`rank_id=3`）读取真实等级、战力与头衔；对 `passTid === 3 && businessId > 0` 优先取 `battle_pass_records` 或回退 `peak_tower_state`（`max_layer >= businessId` 最早通关者），补齐 `pass_type` `1/2/3` 槽位及完整 `show_info`（含 `power`）。
- [personal-server/game/gateway.mjs](../../../personal-server/game/gateway.mjs)：为 `createPeakTowerBattle` 接入 `onWin` 回调，胜利时写入 `battle_pass_records`（`passTid: 3, businessId: layer`）；同步刷新 `personal-server/config/command-dispatch-audit.json`。

## 验证等级

- 组件与临时 TCP 测试：通过（`battle-record-service.test.mjs`、`battle-core-gateway.test.mjs` 共 10/10 通过；`npm run check:command-dispatch` 通过，`unrouted: 0`）。
- 部署验证：待执行（合入 `origin/main` 后备份并部署命运一服）。
- APK 真机验证：未验收（待用户重开试炼之塔第 60 层首通展示复测）。

## 防复发措施

- 在 [personal-server/test/battle-record-service.test.mjs](../../../personal-server/test/battle-record-service.test.mjs) 新增回归测试锁定 `211 { pass_tid: 3, id: 60 }` 返回 `pass_type: [1, 2, 3]`、`role_id`、`show_info.power` 与 `pass_time`。
- 写入 `agent/workflow/fixes/README.md` 与 `agent/workflow/fixes/BUG-MEMORY.md`。

## 未验证项和已知边界

- `pb_pass_lineup_info` 战报阵容回放详情未在本轮构造，首通展示页的头像/名字/等级/战力/时间由 `role_id` 与 `show_info` 驱动；APK 真机待用户复测确认。
