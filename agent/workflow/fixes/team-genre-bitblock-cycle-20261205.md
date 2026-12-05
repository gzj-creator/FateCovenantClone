# TG1 热门阵容收集度领取后红点不消且再次点击报错（位图偏移 `-1` 与周期选择未校验 `asserts`/`new_asserts`）

日期：2026-12-05（Asia/Shanghai）

分支/worktree：`fix/peak-tower-full-20261205`（`.worktree/fix-peak-tower-20261205`）；远端同步至 `/data/projects/FateCovenantClone/.worktree/fix-chapter4-common-task-20261203`

基线提交：`0ade27f`（叠加 `PT1`、`EQ1`）

状态：已部署（命运一服，APK 真机待验收）

## 现象与触发

- 真机点击热门阵容（流派收集度）奖励领取后，红点依然残留，再次点击提示异常（未解锁/已领取）。
- 命运一服 `events.jsonl` 证据：
  - `2026-12-05T13:44:44.488Z` 登录刚完成客户端即主动发出 `type=91403`（`ReqCrossRefresh`）`seq=3`，说明登录模块 `10[8]` 下发的 `cycle_id` 与客户端 `GetCycleTid` 不一致。
  - `2026-12-05T13:46:09.248Z` `type=91402` `seq=22` 成功领取 `type=59, cycleTid=5901, progress=2, awardIds=[1,2]`；
  - `2026-12-05T13:46:10.679Z` `seq=24`、`13:46:12.103Z` `seq=25` 客户端因红点未消重复点击，服务端均返回 `errCode=310 ("Reward already claimed")`；
  - 同批 `type=57 (5701)`、`type=58 (5801)` 同样出现领取成功但红点不消。

## 证据

- 命运一服日志：`/data/game/realms/1/data/events.jsonl`（`91403 seq=3`、`91402 seq=22/24/25/27/30`）
- 命运一服只读数据库核对：角色 1 `serverOpenedAt=1795852476`（`2026-11-28T07:54:36Z`，第 8 天）；模块 `10[8]` `pb_team_genre_role` 存为 `51->5104(8000)`、`52->5204(e000)`、`53->5303(8000)`、`54->5402(e000)`、`55->5501(0000)`、`56->5601(0000)`、`57->5701(e000)`、`58->5801(8000)`、`59->5901(c000)`。
- 客户端 LuaJIT 字节码（`analysis/scratchpad/time-temple-20261108/project/`）：
  - `8010790841164025000-TeamGenreMgr.lua.bin`：
    - `proto[3]`（`GetProgressAwardCfgByType`）直接调用 `bitBlock:Get(award.tid)`（`award.tid = 1..6`，不减 1）；`proto[14]`（`ReqGetAward` 回调）直接调用 `bitBlock:Set(awardId, true)`。
    - `proto[1]`（`InitTeamGenrePb`）逐项比对 `row.cycle_id == GetCycleTid(row.team_id)`，任一不一致即触发 `91403`；`proto[16]`（`ReqGetAwardQuick` 回调）将 `rsp.team.receive_award` 写入 `collect_awards[team.team_id][team.cycle_id]`，而 UI 通过 `GetCollectAwardByTeamType`（`proto[24]`）读取 `collect_awards[type][GetCycleTid(type)]`。
    - `proto[9]`（`GetCycleTid`）与 `proto[28]`（`CheckSeverTimeLimit`）对同 `type` 全部周期评估 `MethodScript.ScriptEval(cfg.asserts)` 与 `cfg.new_asserts`，取满足条件的最大 `tid`。
  - `analysis/scratchpad/game-rules-20261114/MethodScript.data.lua.bin` 与 `MethodTable.data.lua.bin`：完整解出 `TeamGenreCycle` 全部 26 条 `asserts`/`new_asserts` 脚本，含 `OpenDay`、`ServerInfo.OpenTime`（`1759870799 / 1759870800 / 1763326800 / 1774817999 / 1774818000 / 1789074000`）、`TimeKit.NowSec()` 及 `Method(329)(60) = TeamGenreMgr.CheckGenreTypeIsLock(60)`。

## 根因

1. **位图索引多减了 1**：[team-genre-service.mjs](file:///f:/projects/FateCovenantClone/.worktree/fix-peak-tower-20261205/personal-server/game/team-genre-service.mjs) 第 118 行将 `awardId`（`1..6`）写为 `setBit(bits, awardId - 1)`，而客户端 `Core.BitBlock` 与仓库其余全部服务一样直接用 `award.tid`（`1..6`）索引。领取 `1..N` 档后服务端只置了 `0..N-1` 位，客户端查 `bitBlock:Get(N)` 恒为 `false`，导致红点永不消除，再次点击触发服务端 `errCode=310`。
2. **`selectCurrentCycle` 忽略 `TeamGenreCycle.asserts` 与 `new_asserts`**：原逻辑仅筛选 `unlock_open_day <= day` 并按 `(unlock_open_day, tid)` 取末尾，导致在 `serverOpenedAt >= 2026-09-10` 的命运一服上：`type=54` 错选旧服周期 `5402`（客户端选 `5403`）、`type=55` 未隐藏（`5501` 要求 `OpenTime <= 2026-03-29`）、`type=56..59` 错选 `5601/5701/5801/5901`（客户端选 `5608/5707/5807/5907`）。服务端返回的 `receive_award` 写入了旧 `cycle_id`，客户端 UI 读新 `cycle_id` 永远为空，且 `5901` 缺少夜璃 `5040201` 导致进度少算 1 档。

## 修复

- `personal-server/game/team-genre-service.mjs`：
  - `receiveAward` 改为 `setBit(bits, awardId)`，与客户端 `bitBlock:Get(award.tid)` 1:1 对齐。
  - 新增 `CYCLE_ASSERT_RULES` 与 `checkCycleTimeLimit`，完整按 `MethodScript.data.lua.bin` 原始条件求值 26 条 `TeamGenreCycle` `asserts` / `new_asserts`（含 `OpenDay`、`ServerInfo.OpenTime`、`TimeKit.NowSec()` 与 `CheckGenreTypeIsLock(60)`），`selectCurrentCycle` 取满足条件的最大 `tid`，与 `TeamGenreMgr.GetCycleTid` 完全一致。
- `personal-server/test/team-genre-service.test.mjs`：修正位图与周期断言，新增 `2025-09-20`（旧时间窗口）、`2026-10-24`（新时间窗口）与第 29 天 `CheckGenreTypeIsLock(60)` 切换回归测试。

## 验证

| 级别 | 内容 | 结果 |
| --- | --- | --- |
| 组件测试 | 本地 `team-genre-service`、`team-suggest-service` 共 15 项 | 通过（15/15） |
| 临时 TCP | 远端 Linux `team-genre-service`（含真实 TCP `909103 → 91402 → 91401 → 91403`）、`team-suggest-service`、`equip-service` 共 24 项 | 通过（24/24） |
| 真实存档副本演练 | 命运一服角色 1 `VACUUM INTO` 副本（`OpenTime=2026-11-28`，第 8 天）登录 `909103`：`51/52/53` 自动修正为 `4000/7000/4000`（位 `1`/`1,2,3`/`1`，位 `0` 为 `false`），`54/56/57/58/59` 返回 `5403/5608/5707/5807/5907`；`91402 type=59` 正确按 `5907` 发放 60 钻并置位 `7000` | 通过 |
| 部署 | 备份 `/data/game/backups/team-genre-20261205-220244/`；更新 `/data/game/realms/1/release/game/team-genre-service.mjs`（SHA256 `85648a7e...` 一致），重启 `fate-covenant-realm-1@data-game.service`（新 PID `1217803`，五端口监听，SQLite `quick_check=ok`） | 已部署 |
| APK 真机 | 重登后验证热门阵容不再触发 `91403` 刷新、已领档位无红点、未领档位领取后红点立即消失 | 待用户真机验收 |

## 防复发

- `test/team-genre-service.test.mjs` 显式断言 `hasBit(bits, 0) === false` 且 `hasBit(bits, awardId) === true`，以及开服时间窗口与第 29 天 `CheckGenreTypeIsLock(60)` 切换，防止再次引入 `-1` 位移或漏判 `asserts`。
- 同步在 `BUG-MEMORY.md` 追加 `Core.BitBlock` 与 `TeamGenreCycle` 周期条件防复发规则。

## 未验证项与边界

- 真机 PKR110 界面实测待用户验收。
- `TeamGenreCycleOld`（开服早于 `2025-09-07` 的老服旧表）保留 `unlock_open_day <= day` 兜底，未单独接入 `Dyn396` 老服脚本。
