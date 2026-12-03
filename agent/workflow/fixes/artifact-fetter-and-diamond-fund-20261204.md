# AF1 / DF1 圣器共鸣（37069）参数错判与钻石基金（532 / 93201 / 93202）购买后全显示已领取修复（2026-12-04）

## 现象与触发

1. **圣器共鸣配置出错**：2026-12-04 00:25:13–00:25:14（CST，UTC `16:25:13Z`），角色 1 点击圣器共鸣激活 `Fetter[1]`（`200110 + 200210`），发送 `type: 37069`（seq `27/28`，ETF 整数 `1`），服务端返回 `errCode: 5`（`Unknown artifact 1`）。
2. **商城钻石基金购买后全部显示已领取但未到账**：2026-12-04 00:33:58–00:34:03（CST，UTC `16:33:58Z`/`16:34:03Z`），角色 1 购买稳健基金 `155001` 与幸运基金 `155002`，客户端全部显示已领取，未获得任何钻石。

## 证据路径

- 线上日志：`/data/game/realms/1/data/events.jsonl`（`2026-12-03T16:25:13.095Z` `artifact_command_rejected` `type: 37069` `Unknown artifact 1`）
- 线上只读核对：`/data/game/realms/1/data/game.local-only.sqlite`（角色 1 模块 50 拥有 `200110/200210/300310`；模块 532 `steady/fortune` 的 `cycle_time` 已写入未来 15 天但 `day_award: []`、`day_award_history: []`）
- 原表与协议：`ArtifactTable.Fetter[1]`（`tid: 1, artifact: [[200110,0],[200210,0]]`）、`DiamondFundTable`（`SteadyFundAward` 15 行、`FortuneFundAward` 15 行）、`pb_diamond_fund`、`pb_diamond_award_rsp`、`93201 req_steady_award`、`93202 req_fortune_award`

## 根因

1. **圣器共鸣 `37069`**：`artifact-service.mjs:fetter` 将请求 ETF 单参数当成圣器 `tid`（如 `200110`）调用 `ownedRow(info, tid)`，而客户端实际传的是 `ArtifactTable.Fetter.tid`（`1..130`）。
2. **钻石基金**：`diamond-fund-service.mjs:setPurchased` 购买后只写 `cycle_time` 与 `buy_limit_info`，把 `day_award` 留空 `[]`，客户端在周期内读不到待领 `day_award` 项即显示“已领取”；同时 `93201/93202` 尚未接入实际领奖逻辑，`game-tables.mjs` 也只加载了 `DiamondFundType` 而未加载 `SteadyFundAward` / `FortuneFundAward`。

## 修复范围

- `personal-server/game/artifact-service.mjs`：`37069` 优先按 `tables.fetters.get(tid)` 校验并激活对应共鸣行，保留按圣器 `tid` 批量激活的旧路径兼容。
- `personal-server/config/game-tables.mjs`：加载 `DiamondFundTable` 的 `SteadyFundAward`（`DiamondFundSteadyAward`）与 `FortuneFundAward`（`DiamondFundFortuneAward`）。
- `personal-server/game/diamond-fund-service.mjs`：购买及登录回填（`restoreFromOrders`）按已解锁天数（1–15）生成未领取的 `day_award`（稳健按 `SteadyFundAward`，幸运按 `minimum_award/minimum_count` 加权重随机），并实现 `claim`（发放资源、写入 `day_award_history`、清空对应 `day_award`、重复返回 `310`）。
- `personal-server/game/benefit-commerce-service.mjs`：将 `93201`（稳健基金领奖）与 `93202`（幸运基金领奖）接入 `diamondFund.claim` 并返回 `pb_diamond_award_rsp`。
- 回归测试：`personal-server/test/artifact-service.test.mjs`、`personal-server/test/purchase-flow-regression.test.mjs`、`personal-server/test/benefit-command-decode.test.mjs`。

## 验证等级

- **组件与回归测试**：`artifact-service.test.mjs`、`purchase-flow-regression.test.mjs`、`benefit-command-decode.test.mjs` 全部通过（含 `37069` 直接传 `Fetter.tid=1`、稳健/幸运基金购买 `day_award` 生成、空 `day_award` 登录修复、`93201/93202` 领奖到账与重复 `310`）。
- **部署验证**：合入 `main` 后热更新命运一服 `/data/game/realms/1/release`（先做 SQLite 一致备份），重启服务并核对 PID 与五端口监听。
- **APK 真机验收**：待用户重登后分别点击圣器共鸣与商城稳健/幸运基金第 1 天领奖确认。

## 防复发措施

- `37069` 回归测试同时覆盖客户端真实传参（`Fetter.tid`）与条件未满足拒绝，不以旧的圣器 `tid` 测试代替。
- 钻石基金购买与登录回填必须同步生成当前已解锁天数的 `day_award` 且不覆盖已写入 `day_award_history` 的领取记录。
