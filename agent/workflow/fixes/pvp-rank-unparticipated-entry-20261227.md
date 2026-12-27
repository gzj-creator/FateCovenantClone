# RK5 未解锁/未参与巅峰对决与荣耀排位赛却默认上榜排名第一（`rank_id 95/101/178/194`）

日期：2026-12-27（Asia/Singapore）。基线：`f8408ef`。

## 现象与触发

- 命运一服玩家（`role_id=100001`）尚未解锁或打过巅峰对决/武道王者挑战，但打开排行榜却显示自己以 `100` 分排名第一。

## 证据路径

- 命运一服只读 SQLite：
  - `tournament_role` 表角色 `100001`：`score=100, fight_times=0, win_times=0, last_join_season=0`（登录初始化默认底分，从未开打）。
  - `rank_entries` 表角色 `100001` 被写入 `rank_id=95/101/178/194, value='100'`。

## 根因

[rank-service.mjs](../../../personal-server/game/rank-service.mjs) 的 `tournamentScore()`、`hunterArenaScore()` 与 `authoritativeScores()` 直接读取 `tournament_role.score` / `hunter_arena_state.score`，未校验玩家是否实际参与过挑战（`fight_times > 0 || win_times > 0 || last_join_season > 0`），把登录初始化的 `100` 底分直接同步进了 `rank_entries`。

## 修复内容与影响范围

- [rank-service.mjs](../../../personal-server/game/rank-service.mjs)：
  - `tournamentScore()` 与 `hunterArenaScore()` 仅在 `fight_times > 0 || win_times > 0 || last_join_season > 0` 时返回积分，否则返回 `0`。
  - `authoritativeScores()` 复用 `hunterScore`，不再绕过参与校验重复查表。
  - `synchronizeInTransaction()` 对未参与的 PvP 榜单（`95/101/178/194` 及 `ARENA`/`HUNTER_ARENA_*`）自动清理残留的未参与记录。

## 验证等级

- **组件与临时 TCP**：排行榜专项回归、`check:command-dispatch` 与 `npm test`（`fast`）全量通过。
- **部署**：推送 `origin/main` 后备份并部署至命运一服（`140.143.142.251`）。
- **APK 真机**：待用户重登打开排行榜确认未参与前不再默认排第一，并核对人机上线后的全服榜单。

## 防复发措施

- `tournamentScore` / `hunterArenaScore` 统一要求实际参战记录（`fight_times > 0 || win_times > 0 || last_join_season > 0`），并在同步事务中清理未参与历史记录。
