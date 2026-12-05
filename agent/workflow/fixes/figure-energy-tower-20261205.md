# 团长装扮穿戴 1304、任务体力消耗统计 1203 与爬塔阵容类型 208/51552 修复（FG1 / EN1 / TW1）

更新时间：2026-12-05（Asia/Shanghai）。分支 `fix/chapter4-common-task-20261203`，worktree `.worktree/fix-chapter4-common-task-20261203`。

## 1. 现象与触发

1. **团长装扮穿戴显示形象不存在（FG1）**：
   - 线上日志 `2026-12-05T05:09:27Z`：`type: 1304`（`bytes: 22`）`seq: 46/48` 返回 `errCode: 420`（`Figure is not owned`）。
2. **任务累计消耗 10 点体力不叠加（EN1）**：
   - 日任务 `DayTask 2/31`（`TaskType 1203` → `CountStatistics 62`, `stat_expand: [1]`）消耗体力（`301500`）后进度不增长。
3. **古域之塔/勇士之塔等爬塔类开始战斗报“阵容类型错误”（TW1）**：
   - 线上日志 `2026-12-05T05:13:44Z–05:14:33Z`：`type: 208` `seq: 24/25/39/40/42` 连续返回 `errCode: 51552`（`Unknown lineup type`）。

## 2. 根因与修复

- [role-service.mjs](../../../personal-server/game/role-service.mjs)：
  - `1304` 的 `setFigure` 原先只取 `firstInt(input)`，客户端传入 `[kind, tid]` 或多槽位 `[head, frame, title, bubble]` 时把 `kind` 当作 `tid` 导致 420；现新增 `figureTargetsFromInput` 兼容单值、`[kind, tid]` 及多槽位数组。
  - `ownedFigure` 补齐全部 4 类形象的 `stable_*_info`、`role_figure_items`、`limit_*_list`、当前穿戴、默认框 `200108`，以及 `head` 的已拥有英雄与已激活装扮（模块 110）判定。
- [resources.mjs](../../../personal-server/game/resources.mjs)：
  - `consumeResources` 消耗体力（`301500`）时，自动通过 `addActivityVitality` 写入模块 21 `CountStatistics` 槽 `62`（`id: '1'`），同步更新 `total` 与当日 `count_list`，驱动 `TaskType 1203` 等体力消耗任务。
- [lineup-service.mjs](../../../personal-server/game/lineup-service.mjs)：
  - `208`（`EDIT_PLAY_LINEUP`）与 `bindLineupTypes` 对 `LineupTable.Type`（全部 130 种已配置阵容类型，含古域之塔/勇士之塔/各类爬塔与玩法）中已配置但尚未预置在 `model.playLineups` 的 `type` 自动新增，不再报 `51552`；未配置非法类型仍保持 `51552` 拒绝。

## 3. 验证等级

- **组件与定向回归**：新增 [figure-energy-tower-fixes.test.mjs](../../../personal-server/test/figure-energy-tower-fixes.test.mjs)（3/3）+ `role-service.test.mjs` + `lineup-service.test.mjs` + `every-task-service.test.mjs` 全部通过。
- **部署验证**：命运一服 SQLite 一致备份 + `rsync` + 重启 + `deploy-realm.mjs ready` + 五端口监听验证。
- **APK 真机视觉验收**：待用户重登游戏后实测三项功能。
