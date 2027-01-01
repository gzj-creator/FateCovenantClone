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

## 2026-12-27 复发复盘（AF1 线上发布漂移）

### 复发现象
- 2026-12-27 13:15:25 / 13:15:54（CST，UTC `05:15:25Z`/`05:15:54Z`），命运一服角色 `700001` 点击圣器共鸣（`type: 37069`，`seq: 273/276`），服务端再次返回 `errCode: 5`（`Unknown artifact 1`）。

### 为什么上一条记录（AF1）没有拦住
1. `origin/main` 源码与回归测试本身未回退：`personal-server/game/artifact-service.mjs`（含 `a233b50` AF1 与 `a5d0e31` 重复圣器转碎片补偿）及 `personal-server/test/artifact-service.test.mjs`（14/14 通过，含 `37069` 直传 `Fetter.tid = 1`）一直正确。
2. 真正原因是 **线上发布文件漂移**：`/data/game/realms/1/release/game/artifact-service.mjs`（修改时间 `2026-12-06 14:00:09 +0800`，CRLF）在 2026-12-06 并行合入 `bcfd729`（`14:14:42`）之前，被一份尚未包含 `a233b50`（12-04 AF1）与 `a5d0e31`（12-03）的分支副本覆盖，回退为旧版 `ownedRow(info, tid)`；后续增量发布未覆盖该文件，导致线上一直运行旧实现。

### 补救与防复发措施
- 本轮不改业务语义，先将复发复盘提交推送 `origin/main`，再从 `origin/main` 精确同步 `game/artifact-service.mjs` 与 `test/artifact-service.test.mjs` 到 `/data/game/realms/1/release/`（同步前备份原文件与 SQLite 在线一致快照）。
- 重启前直接在 `/data/game/realms/1/release/` 运行远端 `node --test /data/game/realms/1/release/test/artifact-service.test.mjs`（14/14 通过），确保发布目录实际运行代码通过 `37069` `Fetter.tid` 断言，不再只跑工作区本地测试。
- 严格执行“先合并 `origin/main` 再从 `main` 部署”，禁止用未合入 `main` 的并行工作树覆盖 `/data/game/realms/1/release/`。

## 2027-01-01 复发复盘（DF1 `cycle_time` 与 `day_award` 语义写反）

### 复发现象
- 2027-01-01 10:24:51（CST，UTC `02:24:51Z`），命运一服角色 `700001` 使用 98 张代金券购买稳健基金 `155001`（`16004` `seq=57`），客户端收到 `flag 76` `pb_diamond_fund` 后界面仍全部显示“已领取”。

### 为什么上一条记录（DF1）没有拦住
1. 2026-12-04 `a233b50` 修复 DF1 时未核对 `personal-server/assets/protobuf/diamond_fund.db.proto.bin` 的原版字段注释，且当时仅有组件测试、未经过 APK 真机验收。
2. 原版 `diamond_fund.db.proto.bin` 明确注明：
   - `uint64 cycle_time = 1; //周期开启时间`
   - `repeated pb_diamond_day_award day_award = 2; //奖励领取数据`
   - `pb_recharge_limit_info buy_limit_info = 3; //限购数据`
   - `repeated pb_diamond_day_award day_award_history = 4; //历史奖励领取数据`
3. 旧代码把两项语义全部写反：
   - 把 `cycle_time` 写成了周期结束时间（`purchasedAt + 15 * 86400`，未来 15 天）；
   - 把 `day_award` 当成“待领取列表”，购买时直接塞入第 1 天 `[{tid:101500, num:1200}]`，客户端将 `day_award` 识别为已领取记录且 `cycle_time` 在未来，导致买完即全部显示“已领取”。

### 修复与防复发措施
- `personal-server/game/diamond-fund-service.mjs`：
  - `setPurchased` 将 `cycle_time` 修正为购买当日 05:00 游戏日起点 `gameDay(purchasedAt)`（`buy_limit_info.refresh_time` 保持为 `cycleStart + 15 * 86400`），新购时 `day_award = []`（未领取任何一天）；
  - `claim`（`93201/93202`）按 `gameDayIndex(at) - gameDayIndex(cycle_time) + 1` 计算已解锁天数（1–15），检查 `day_award[idx]` 为空时才发放奖励并写入 `day_award[idx]`（重复报 `310`）；
  - `restoreFromOrders` 自动识别并无损迁移线上旧版脏数据（`cycle_time > at` 的未来结束时间 → 改回 `gameDay(purchasedAt)`，将旧版 `day_award_history` 真实已领记录迁回 `day_award` 并清除旧版预填的未领假记录）。
- `personal-server/test/purchase-flow-regression.test.mjs`：新增断言锁定 `cycle_time === gameDay(purchasedAt) <= at`、刚购买 `day_award.length === 0`、领取后 `day_award[0]` 写入且重复报 `310`、以及旧版 `cycle_time > at` + 预填 `day_award` 自动迁移。
