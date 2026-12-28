# SA5 / BOT6 竞技场按名次匹配守方机器人、人机 91802 超时与高级招募单抽脱困

- 日期：2026-12-28
- 编号：SA5 / BOT6
- 关联：`SA2 / SA3`、`BOT3 / BOT4 / BOT5`、`WB3`、`TS1`

## 1. 现象与触发
- 用户反馈命运一服“天梯之王排行榜（活动 `12016` / `SprintType 51` / `rank_id = 53`）还是没看见人”，查询实时库 `game.local-only.sqlite` 与 `bots.local-only.sqlite` 发现：
  1. 23 个进入竞技场的人机合计战斗 70+ 场，**全部 0 胜（`win_times = 0`）**，全员卡死在初始排名 `5000`（如 50,133 战力的 `bot-001 星落长空` 0 胜 8 负，44,157 战力的 `bot-005 夜阑听雪` 0 胜 8 负）。
  2. 7 个高活跃人机在 `bot_profiles.last_error` 持续记录 `world_boss: Gateway response timeout`。
  3. 3 个付费人机（`bot-003 墨染青衫`、`bot-004 浮生若梦`、`bot-012 北辰星河`）长期卡在 `Lv.1 / 1-6 (10206)`，身上持有 5 张高级招募券（`3002`）却未抽卡。

## 2. 证据路径
- 实时只读库：`/data/game/realms/1/data/game.local-only.sqlite`（`swap_arena_state`、`swap_arena_reports`、`rank_entries`）与 `/data/game/realms/1/data/bots.local-only.sqlite`（`bot_profiles`、`bot_logs`）
- 原表：`SwapArenaTable.Robot`（166 档排名区间）与 `SwapArenaTable.RobotDetail`（`tid=1 -> fight_id=5400001, power=550000`；`tid=165 -> fight_id=5400045, power=42000`；`tid=166 -> fight_id=5400046, power=41000`）
- 源码：`personal-server/bots/bot-brain.mjs:1134`、`personal-server/game/swap-arena-battle.mjs:241`、`personal-server/bots/bot-pve.mjs:112`、`personal-server/game/world-boss-service.mjs:372`

## 3. 根因
1. **竞技场守方战力错配（SA5）**：`bot-brain.mjs` 硬编码 `fight_tid: 5400001`（第 1 名 550,000 战力机器人）挑战 3800–4100 名对手，且 `swap-arena-battle.mjs:start` 直接使用外层 `fight_tid` 查得的 `target.detail`，未按挑战目标 `enemyRank` 查 `SwapArenaTable.Robot` 对应排名区间的机器人战力，导致全服人机挑战 4100 名时撞上 55 万战力 Boss 必败。
2. **单向命令等待回包超时（BOT6）**：`world-boss-service.mjs` 的 `91802`（`leaveMap`）返回 `{ data: null, noReply: true }`，而 `bot-pve.mjs:112` 使用 `client.etfRpc(91802, [])` 等待响应帧，每次均白等至超时报错。
3. **高级招募券不足 10 连不抽卡（BOT6）**：`bot-brain.mjs:runRecruitPass` 仅在 `eliteTickets >= 10` 时抽 `draw_lib: 2`，未覆盖 `eliteTickets >= 1` 单抽，导致仅持 5 张 `3002` 且未解锁 `Shop 207` 的 Lv.1 人机无法抽新英雄上阵突破 2-1。

## 4. 修复范围
- `personal-server/config/arena-tables.mjs`：新增导出 `swapArenaRobotDetailForRank(tables, rank, crossStage = 1)` 按 `SwapArenaTable.Robot` 区间精准解析守方 `RobotDetail`。
- `personal-server/game/swap-arena-battle.mjs`：`start()` 优先按 `enemyRank` 解析 `rankDetail`（`swapArenaRobotDetailForRank`）构造守方机器人，防止外层 `fight_tid` 与目标名次错位。
- `personal-server/bots/bot-brain.mjs`：加载 `SwapArenaTable`，竞技场挑战按 `enemyRank` 降序优先选最易取胜的合法对手、传对应 `robotDetail.fight_id` 并打满 5 次免费挑战；`runRecruitPass()` 补齐 `eliteTickets >= 1` 单抽。
- `personal-server/bots/bot-client.mjs` & `personal-server/bots/bot-pve.mjs`：新增单向发包 `etfSend(type, value)`，`91802` 改用 `etfSend` 不再阻塞等待回包。

## 5. 验证等级
- 组件与 E2E 测试：`node --test personal-server/test/swap-arena-gradient-and-award.test.mjs personal-server/test/swap-arena-daily-mail.test.mjs personal-server/test/bot-ecosystem.test.mjs`（13/13 通过）与 `npm --prefix personal-server run check:command-dispatch`（通过）。
- 部署验证：合入 `origin/main` 并备份后部署命运一服，重启后校验服务状态、五端口（`18883` 仅回环）、SQLite 完整性与日志。
- APK 真机：待用户在游戏内验收天梯之王排行榜与人机进度。

## 6. 防复发措施
- `swap-arena-gradient-and-award.test.mjs` 新增测试，断言 `swapArenaRobotDetailForRank` 映射（1/4100/4800 名）以及即使外层 `fight_tid=5400001`、挑战 `enemyRank=4100` 仍按 4100 名（42k 战力）机器人结算并胜出。
- `bot-ecosystem.test.mjs` 新增断言，验证跑完 WorldBoss 后所有 bot 的 `last_error` 不含 `Gateway response timeout`。
