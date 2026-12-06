# PT2 通行证领取后消失仅剩冒险招募协定且可领取红点消不掉

- **日期**：2026-12-06
- **编号**：`PT2`（关联旧记录：[PT1](permit-day-exp-reddot-20261117.md)、[BF1](batch-five-live-fixes-20261204.md)）
- **复发复盘（相对 BF1）**：`BF1` 在 `permit-service.mjs` 新增了 `prunePhantomPermits` 清理未开放虚红点通行证（`2201`/`7106`），并在 `live-batch-five-fixes-20261204.test.mjs` 单独直调了 `permits.prunePhantomPermits(modules)`，但未通过 `createWalletService` / `createLocalGame` 端到端验证。实际接入点 `wallet-service.mjs:305` 误写成 `permits.prunePhantomPermits?.(modules)`——其中 `permits` 是 `MonthPermitService`（没有该方法）而非 `standardPermits`（`PermitService`），叠加 `?.` 可选链导致线上从未执行过一次清理。同时 `permit-receive.test.mjs:215` 与 `permit-dynamic-exp-reddot-repair.test.mjs:149` 将错误的“每次普通领奖都返回 `pb_permit_receive_back.permit`”固化为了旧断言。

## 现象与触发

- **用户反馈**：通行证有问题，原本是两个通行证（任务通行证、登录通行证），领取完就剩冒险招募协定了，然后通行证可领取的红色通知还消不掉。
- **线上真实请求（命运一服 `/data/game/realms/1/data/events.jsonl`）**：
  - `2026-12-03T04:23:43Z` `seq=28` `35005`（`req_permit_receive_all`）`permitId="1401"`，提交 `levels=[1..6]`；`2026-12-04T00:04:43Z` `seq=15` `35005` 领完第 7 天 `levels=[7]`（7 日登录通行证自然完结）。
  - `2026-12-06T09:28:02.666Z` `seq=76` `16004` 购买 `productId=192001`（任务通行证 `1101`，68 代金券）。
  - `2026-12-06T09:28:04.610Z` `seq=81` `35005` `permitId="1101"`：在 `role_id=1` 仅有经验 `401600 = 60`（仅 1 级，2 级需 `100`）的情况下，服务端提交 **`level: 301`**、一次性标记并下发 **46 档** `[1..15, 101..115, 201..215, 301]`，并附带 `rsp.permit`。
  - `2026-12-06T09:28:07.771Z` `seq=82` `35005` `permitId="2501"`：因 `1101` 被客户端当场删除，`show_open_limit_type=[11]` 的 `2501` 立即顶替出现，点击一键领取后同样提交 **`level: 301`**、46 档 `[1..15, 101..115, 201..215, 301]` 并附带 `rsp.permit`，随后 `2501` 亦当场消失，界面仅剩冒险招募协定（`MonthPermit`）。

## 证据路径

- 线上日志：`/data/game/realms/1/data/events.jsonl`（`2026-12-03` 与 `2026-12-06T09:28:02Z–09:28:07Z`）
- 线上库只读核对：`/data/game/realms/1/data/game.local-only.sqlite`（`roles`、`recharge_orders`、`resources.401600=60`、`login_modules` 模块 `38` 槽 1：`1101`/`2501` 各含 46 条受损等级，`2201`/`7106` 仍残留在 `permit_list`）
- 协议定义：`personal-server/assets/protobuf/permit.net.proto.bin`（`pb_permit_receive_back.permit = 3 // 完整的通行证数据(完成开启下期类型会返回该值)`）与 `permit.db.proto.bin`
- 客户端 Lua 字节码（`analysis/scratchpad/time-temple-20261108/project/`）：
  - `6398770379544680000-PermitNewMgr.lua.bin`：`ParseReceiveData`（proto#27）、`CheckRedDot`（proto#33）、`ParseLogin`（proto#25）
  - `13981504185066738000-PermitUtil.lua.bin`：`GetPhaseConfigs`（proto#4）、`AnalysisPermitLevelTid`（proto#6）、`MakePermitLevelTid`（proto#7）、`CalcPermitLv`（proto#8）
  - `5979698041866817000-PermitCycleTypeBase.lua.bin`：`IsOpen`（proto#22，检查 `show_open_limit_type`）、`IsGotAllReward`（proto#26）、`CheckHaveAward`（proto#27）
  - `16588350004860885000-PermitCycleTypeFinishNext.lua.bin`：`CheckIsNeedHandSetting`（proto#2）
  - `17582804260678142000-PermitWelfareMgr.lua.bin`：`CheckWelfareRedDot`（proto#5）、`IsBeforeSplitTime`（proto#13，确认 `ServerInfo.OpenTime >= 1757278800` 不会触发全民福利红点）
- 表资产：`personal-server/assets/tables/PermitTable.data.lua.json.gz`（`PermitBase`、`PermitType.is_discard`、`PermitCycle`、`PermitLevel` 多期 `tid = permitId*1000 + period*100 + level`）

## 根因

1. **普通领奖无条件回传 `pb_permit_receive_back.permit` 触发 `is_discard=true` 当场删除并遗留红点**（`personal-server/game/permit-service.mjs:165`）：
   - `PermitNewMgr.ParseReceiveData` 在 `rsp.permit ~= nil` 时读取 `PermitTable.Type(baseCfg.type).is_discard`。对 `1101/1201/1301/1401/2401/2501` 该值为 `true`，客户端直接执行 **`self.permitInfos[rsp.permit.id] = nil`**，把通行证从 UI 删除；紧随其后的 `CheckRedDot()` 仅遍历 `pairs(self.permitInfos)`，因此永远不会对已删除的 `id` 调用 `RedDotMgr.SetState(TID_PERMIT_PAGE_ONE_KEY, false, tid)`，导致通行证入口红点永久卡亮。
   - 当 `rsp.permit == nil` 时，客户端走 `GetPermitInfo(permitId):UpLevelInfo(rsp.levels)` 原地刷新，通行证保持打开且 `CheckRedDot()` 立刻清掉红点。
2. **多期 `PermitLevel.tid` 未按 `period` 过滤且误用 `tid % 1000`**（`personal-server/game/permit-service.mjs:59-63, 104-110, 128-130`）：
   - 客户端 `PermitUtil.AnalysisPermitLevelTid` 约定 `tid = permitId * 1000 + period * 100 + level`（`period = floor((tid % 1000) / 100)`，`level = tid % 100`）。
   - `1101`/`2501` 含 4 期（`period=0..3`）各 15 级。服务端未过滤 `period` 且用 `tid % 1000` 当等级，导致 `401600=60` 命中 `1101301`（`period=3, level=1, exp=50 <= 60`）算出 `maxLevel = 301`，又未逐行校验 `row.exp <= experience`，一次 `35005` 误把 0–3 期共 46 档（含 1250 经验档）全部领完并写入 SQLite，使重登后仍被判为 `IsGotAllReward() == true`。
3. **`wallet-service.mjs:305` 调用错服务实例导致虚红点通行证 `2201`/`7106` 从未清理**：
   - `wallet-service.mjs:74-75` 定义 `permits` 为 `MonthPermitService`、`standardPermits` 为 `PermitService`，第 305 行误写 `if (permits.prunePhantomPermits?.(modules))`，因 `?.` 静默跳过，导致未开放 `CalcOpenDay` 通行证 `2201`（9 档未领）与 `7106`（5 档未领）持续残留在角色 1 的模块 38 中。

## 修复内容与影响范围

- `personal-server/game/permit-service.mjs`：
  - 新增 `parsePermitLevelTid(tid)`，将 `levelRows(permitId, period)` 严格按 `period = Number(found.info.period ?? 0)` 过滤并以 `tid % 100` 升序排列；`currentLevel` 与 `claim` 逐行核验 `level = tid % 100` 且 `Number(row.exp) <= experience`。
  - `claim` 返回的 `pb_permit_receive_back` 省略 `permit` 字段（仅返回 `{ levels: changed, res }`），使客户端执行 `UpLevelInfo(rsp.levels)` 并清理红点，不再误删 `is_discard=true` 通行证。
  - 新增幂等自愈方法 `repairCorruptedPermits({ model, modules })`：仅对 `levels` 中存在超出当期有效等级集（如 `level >= 100` 的 `101..301` 受损指纹）的行，按当期实际经验裁剪回 `1..maxLevel` 的合法已领记录（完好的 `1401` 1–7 级原样保留）。
- `personal-server/game/wallet-service.mjs`：
  - `createPermitService` 兜底构造补传 `now`。
  - `synchronizeAccount()` 改为非可选调用 `standardPermits.prunePhantomPermits(modules)`，并同步调用 `standardPermits.repairCorruptedPermits({ model, modules })` 记录 `standard_permit_levels_repaired` 日志（覆盖启动与每次 `909103` 登录）。
- 测试文件：
  - 新增 `personal-server/test/permit-period-discard-reddot-20261206.test.mjs`（多期 `1101`/`2501` `exp=60` 仅领 1 级、`period=1` 隔离、真实 `localWallet: true` 启动与临时 TCP `909103 → 35005` 端到端验证清理 `2201`/`7106`、修复受损 46 档并验证回包省略 `rsp.permit` 与重登幂等）。
  - 更新 `personal-server/test/permit-receive.test.mjs`、`personal-server/test/permit-dynamic-exp-reddot-repair.test.mjs` 断言 `rsp.permit === undefined`。

## 验证等级

- **组件与临时 TCP 测试（通过）**：
  - 定向通行证/月战令/钱包/代金券/登录回归 `83/83` 通过、`0` 失败（含 `permit-period-discard-reddot-20261206.test.mjs` 真实临时 TCP `909103 → 35005`）。
- **部署验证（待本轮上线后补充具体备份路径、远端冒烟结果与 PID）**：合并 `origin/main` 后备份上线命运一服验证角色 1 模块 38 自愈与服务健康。
- **APK 真机验收（待用户验收）**：需用户重登游戏核验任务通行证（`1101`）恢复展示 1/15 已领、后续领奖不消失且红点正常消退。

## 防复发措施

1. `pb_permit_receive_back.permit` 在普通领奖中必须保持 `undefined`，并在 `permit-receive.test.mjs`、`permit-dynamic-exp-reddot-repair.test.mjs` 与 `permit-period-discard-reddot-20261206.test.mjs` 中双向锁死。
2. 禁止用 `tid % 1000` 解算 `PermitLevel.tid`；必须统一按 `PermitUtil.AnalysisPermitLevelTid`（`permitId = floor(tid/1000)`、`period = floor((tid%1000)/100)`、`level = tid%100`）过滤当期并逐行校验 `row.exp <= experience`。
3. `wallet-service.mjs` 对 `standardPermits.prunePhantomPermits(modules)` 取消 `?.` 静默吞错，并在 `permit-period-discard-reddot-20261206.test.mjs` 中经 `createLocalGame({ localWallet: true })` 真实 `909103` 线缆载荷端到端断言 `2201`/`7106` 不存在。

## 未验证项与边界

- `35008`（`req_permit_manual_update`，`cycle_type=4` 满期切下期）与 `35009`（`req_permit_manual_settle`）因跨期 `exp_item`（如 `401600`）清零/扣减规则尚缺原服抓包，本轮未臆测实现；正常满级前领奖不会触发 `35008`/`35009`。
- 角色 1 在 `2026-12-06 09:28` 误领 46 档时已发放的道具不主动倒扣，仅修复模块 38 领取位使通行证与红点恢复正常。
