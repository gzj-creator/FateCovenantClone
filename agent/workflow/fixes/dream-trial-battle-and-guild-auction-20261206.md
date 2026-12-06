# 修复记录 DT1 / GA1：梦境试炼挑战配置出错与公会拍卖参数出错

- **日期**：2026-12-06
- **编号**：`DT1`（梦境试炼 `201/207` 挑战）、`GA1`（公会拍卖 `107603` 读取参数）
- **状态**：组件与临时 TCP 回归通过，待合入 `origin/main` 与部署命运一服；APK 真机待验收

## 1. 现象与触发

- **用户反馈**：
  1. 「梦境试炼挑战显示配置出错」
  2. 「公会拍卖显示参数出错」
- **线上证据**（命运一服 `/data/game/realms/1/data/events.jsonl`）：
  - `2026-12-06T11:46:07–11:46:59Z`：`type=201`（`fight_tid=16010111`，`stm_type=1`，`req=pb_dream_trial_challenge_boss_req{activity_id:1024002, boss_id:21}`）连续被拒：`fight_rejected 201 5 Only ordinary mission fights are implemented`。
  - `2026-12-06T11:48:56–11:49:05Z`：`type=107603` 连续被拒：`guild_coop_rejected 107603 1 Auction get takes no parameters`。

## 2. 证据路径

- 梦境试炼：
  - `personal-server/assets/tables/DreamTrialActTable.data.json.gz`（18 个 `Monster`，`fight_tid=16010011..16010513`，60 条 `Damage`，6 个 `Version`）
  - `analysis/scratchpad/time-temple-20261108/project/*FightTable.{Fight.1601,Team.1601,Fighter.160}.data.lua.bin`（`Fight.type = 203`）
  - `personal-server/assets/protobuf/dream_trial_act.net.proto.bin`（`pb_dream_trial_challenge_boss_req` / `pb_dream_trial_challenge_boss_rsp`）与 `dream_trial_act.db.proto.bin`（`pb_dream_trial_role_data`）
  - `analysis/scratchpad/time-temple-20261108/project/3868932897775487500-DreamTrialMgr.lua.bin`
- 公会拍卖：
  - `personal-server/game/guild-auction-service.mjs`（`107603` `get`）

## 3. 根因

1. **`DT1`**：`mission-fight-service.mjs` 未接入梦境试炼 `201/207` 战斗分流且缺少 `DreamTrialFightTable` 18 场战斗表资产，导致 `16010011..16010513` 落入普通主线分支返回 `code=5`（配置出错）。
2. **`GA1`**：`guild-auction-service.mjs` 的 `107603` 强制校验 `if (etfArgs(input).length) throw new GameError(1, 'Auction get takes no parameters')`，而真实客户端请求 `107603` 携带可选 ETF 参数导致报 `code=1`（参数出错）。

## 4. 修复范围

- 新增 `tools/extract-dream-trial-fight-table.mjs`、`personal-server/assets/tables/DreamTrialFightTable.data.json.gz`（18 `Fight` / 18 `Team` / 18 `Fighter`，`type=203`）与 `personal-server/config/dream-trial-fight-tables.mjs`。
- 新增 `personal-server/game/dream-trial-battle.mjs`：
  - 匹配 `DreamTrialActTable.Monster.fight_tid` + `pb_dream_trial_challenge_boss_req`，支持 `stm_type=1` 同步结算与 `201 → 207` 异步结算，使用 `Monster.attr` 的 `1e14` 血量记录伤害，按 `DreamTrialActTable.Damage` 换算积分与 `lost_hp`，经 `grantResources` 发放 `Version.award`，持久化至 `minigame_act_state`（`dream:<actId>`），同步玩家排行（`Version.player_rank`）并打包 `pb_dream_trial_challenge_boss_rsp`。
- `personal-server/game/mission-fight-service.mjs` 与 `personal-server/game/gateway.mjs` 接入 `dreamTrialBattle` 路由；`personal-server/game/minigame-act-service.mjs` 的 `dreamRoleData` 与 `108002` 输出真实持久化次数、时间与伤害。
- `personal-server/game/guild-auction-service.mjs`：`107603` 允许可选 ETF 参数。

## 5. 验证等级

- **组件与临时 TCP 测试**：新增 `personal-server/test/dream-trial-battle.test.mjs` 校验全部 18 场表资产以及真实 TCP `909103 → 201(stm_type=1)` 与 `201(stm_type=0) → 207`；`guild-coop-services.test.mjs` 新增 `107603` 带参读取回归；连同 `pit-lord-battle`、`soul-trial-battle` 共 18/18 通过。
- **部署**：合入 `origin/main` 后部署至命运一服并执行远端冒烟。
- **APK 真机**：待用户在真机实测梦境试炼挑战与公会拍卖打开。

## 6. 防复发措施

- `dream-trial-battle.test.mjs` 校验全部 18 场 `Monster.fight_tid`、`Team`、`Fighter` 与 `type=203`，并端到端覆盖 `stm_type=1` 与 `201→207` 两种结算路径。
- `guild-coop-services.test.mjs` 覆盖 `107603` 空参 `[]` 与带参 `[1]` 两种 ETF 请求。
