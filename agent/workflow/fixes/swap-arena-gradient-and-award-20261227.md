# SA2 抢占天梯挑战跨度固定上限 20/格与初始 5000 名提前领取首达奖励

日期：2026-12-27（Asia/Shanghai）；基线：`origin/main@457528a`。

## 现象与触发

用户真机连接命运一服（角色 `700001`）反馈两项问题并要求回退当前 4 次挑战及奖励后重新从 5000 名开始：
1. 抢占天梯（`SwapArena` `4031`/`4032`）从初始 5000 名开始挑战，每次可选对手跨度极小（实测 `5000 → 4940 → 4880 → 4820 → 4760`，每场仅前进 60 名），缺乏按排名分段的梯度跨度，从 5000 打到第 1 名需要 60+ 场。
2. 首次达到前 5000 名奖励（`FirstRankAward` `tid=1`，`rank=5000`，`101500×100`）在尚未挑战、停留在初始 5000 名时即可直接领取（`4038 { tid_list: [1] }` 成功发奖）。

## 证据路径

- 命运一服实时日志 `/data/game/realms/1/data/events.jsonl`（2026-12-27 13:41–13:43Z）：
  - `4038` `tids=[1]` 在 `rank=5000`、未战斗前即提交发放 `101500×100`（余额 `65933 → 66033`）。
  - 随后 4 次 `201` 胜利依次为 `5000→4940`、`4940→4880`、`4880→4820`、`4820→4760`，累计获得 `2001900×480`（`120×4`）。
- 命运一服只读库 `/data/game/realms/1/data/game.local-only.sqlite`：`swap_arena_state` 角色 `700001` `match_list=[1..10,4680,4700,4720,4740,4760]`、`rank_award=4000`、`swap_arena_claims` 仅含 `claim_key='1'`。
- 原表资产 `personal-server/assets/tables/SwapArenaTable.data.lua.json.gz`：
  - `Base.init_rank = 5000`、`Base.top_num = 10`、`Base.fight_top_rank = 20`。
  - `Match` 共有 13 个排名分段（`[1,4]`、`[5,10]`、`[11,21]`、`[22,50]`、`[51,100]`、`[101,200]`、`[201,499]`、`[500,999]`、`[1000,1499]`、`[1500,1999]`、`[2000,2999]`、`[3000,3999]`、`[4000,99999]`）。
  - `FirstRankAward` `tid=1` 为 `rank=5000, stage=7, award=[[101500,100]]`。
- 服务端代码 `personal-server/game/swap-arena-service.mjs`：
  - `buildOpponents()` 硬编码 `step = Math.max(1, Math.min(20, Math.floor(span / 4)))`，且已导入 `swapArenaMatchBucket` 却未使用。
  - `emptyState()` 将 `historyRank` 初始化为 `initRank`（`5000`），且 `4038` 校验 `state.historyRank > targetRank && state.rank > targetRank`，导致未胜任何一场即满足 `<= 5000`。

## 根因

1. `swap-arena-service.mjs:buildOpponents` 将对手步长硬编码封顶为 `20`（4 格最大仅 80 名、第 12 槽仅 60 名），未按 `SwapArenaTable.Match` 13 个排名区间梯度放大跨度，且 `4032 refreshMatch` 未在区间内随机刷新。
2. `swap-arena-service.mjs:emptyState` 与 `readState` 将未获胜角色的 `historyRank` 设为 `initRank`（`5000`）而非 `initRank + 1`（`5001`），且 `rankAward`（`4038`）额外用 `&& state.rank > targetRank` 放行了当前初始名次 `5000`，导致客户端与服务端均在未挑战前允许领取 `FirstRankAward[1]`（前 5000 名）。

## 修复范围

- `personal-server/game/swap-arena-service.mjs`：
  - 新增 `swapArenaTierStep(tables, selfRank)`，按 `SwapArenaTable.Match` 13 档分段映射每格梯度步长（`4000+`: `300`/格最高跨 1200 名、`3000-3999`: `250`、`2000-2999`: `200`、`1500-1999`: `125`、`1000-1499`: `100`、`500-999`: `75`、`201-499`: `40`、`101-200`: `20`、`51-100`: `10`、`22-50`: `5`、`11-21`: `2`、`1-10`: `1`），从 5000 打到前 15 约 15 场。
  - `4032 refreshMatch` 开启区间内随机扰动，同时保证最高可挑战槽位保持在分段前部。
  - `emptyState` 将初始 `historyRank` 改为 `initRank + 1`（`5001`），`readState` 对存量 `win_times === 0 && rank >= initRank && history_rank === initRank` 的未胜角色归一化为 `initRank + 1`；`4038` 严格仅按 `state.historyRank > 0 && state.historyRank <= targetRank` 放行，首次胜利名次 `< 5000` 后立即解锁 `tid=1`。
- `personal-server/test/swap-arena-gradient-and-award.test.mjs`：新增梯度分段、5000→前 15 攀爬场次、4032 刷新和 4038 初始 5000 拒绝/首胜后领取回归测试。

## 验证

| 级别 | 内容 | 结果 |
| --- | --- | --- |
| 新增专项回归 | `swap-arena-gradient-and-award.test.mjs`（4 项：13 档单调性、5000→前 15 ≤16 场、4032 刷新、4038 初始 5000 拒绝与首胜领取） | 4/4 通过 |
| 关联回归 + 审计 | `arena-guide-commonmap-20261208`、`int64-report-id`、`rank-service`、`task-service` + `check:command-dispatch` | 50/50 + audit 通过 |
| 部署与数据回退 | 推送 `origin/main` 后备份并部署命运一服，回退角色 `700001` 的 `swap_arena_state`/`claims`/`reports`/`rank_entries` 与奖励资源（`-100` `101500`、`-480` `2001900`），清空旧 `match_list` | 见部署校验结果 |
| APK 真机 | 角色 `700001` 重登查看 5000 名不可领首达奖、对手呈梯度跨度并重新挑战 | 待用户真机验收 |

## 防复发与边界

- `SwapArena` 对手生成必须通过 `SwapArenaTable.Match` 分段步长（`swapArenaTierStep`）驱动，严禁再硬编码固定小步长上限（如 `Math.min(20, ...)`）。
- `SwapArena` 未胜新号与存量零胜角色的初始 `historyRank` 必须为 `initRank + 1`（`5001`），且 `4038` 仅校验 `historyRank <= targetRank`（严禁以 `state.rank <= targetRank` 放行初始 5000 名），避免未战斗即可领取 `FirstRankAward[1]`。
- 客户端 `SwapArenaTable.Match` 仅下发 `tid` 与 `rank_rang`，原服私有跨度列未随客户端分发，当前 13 档步长表为按原表区间宽度对齐的工程实现。
