# VC1 / EN2：累充宝藏 11 级显示 0/2000 且无法领取（82701）与今日消耗体力任务不累计（CountStatistics 40）

- 编号：`VC1`（累充宝藏 / VIP 城市重建 `82701` + `1001900` 充值积分）、`EN2`（体力消耗统计 `CountStatistics 40 / 10001290000`）
- 日期：2026-12-06（UTC+8）
- 目标服务器：`ubuntu@140.143.142.251:/data/game/realms/1/release`（`fate-covenant-realm-1@data-game.service`）

## 现象与触发

1. **累充宝藏 11 级 `0/2000` 且无法领取**：用户反馈“累充宝藏，我现在2万多分但是奖励不能领取，就是累充积分到10级就能领取，但是到11级就变成0/2000了”。
2. **今日消耗 10 点体力任务卡住**：用户反馈“今日消耗10点体力的任务一直卡着，消耗了根本就不累计”。

## 证据路径

- 客户端 Lua 与配置表：
  - `analysis/scratchpad/time-temple-20261108/project/14830500433494352000-VipTreasureItemNode.lua.bin`（1–10 级走 `HundredAccMgr.ReqGetAward`，11 级起走 `VipCityMgr.ReqVipCityRebuild`）
  - `analysis/scratchpad/time-temple-20261108/project/7280961096574410000-VipCityMgr.lua.bin`（模块 `25001` `pb_vip_city_data`，`IsUnLock`/`IsCanRebuild` 校 `cost_item=1001900` 与 `cost`，`GetBuildCostOwnNum` = `ResMgr.GetNum(cost_item)` + 已建档位成本和，点击发送 `VipCityCmd.req_vip_city_rebuild` `82701`）
  - `analysis/scratchpad/time-temple-20261108/project/9700387231136280000-VipTable.data.lua.bin`（`CityBuild 1001` 为 11 级 `cost_item=1001900, cost=2000`，`1002` `cost=3000` 含 `special_award=[408002,1]`；`Param.vip_exp_exchange=[1001900,1]`）
  - `personal-server/test/fixtures/ModuleTable.data.lua.json`（模块 `25001` → `VipCityMgr`）
  - `TaskType 8301/8302`：`progress_type=2, data=40, stat_expand=[10001290000]`；`LinearTask 10002`（`target_count=10, task_type=8301`）、`DailyTask 33/64/68/95/99`、`MonthPermitTask 202` 均读取槽 `40` 维度 `10001290000`。
- 远端只读数据库核对（`/data/game/realms/1/data/game.local-only.sqlite`）：
  - 角色 1：`recharge_orders` 149 单，`module 19 total_amount = 2,962,200` 分（`29,622` 元），`module 166`（百元累充）10 档全领，`module 25001` 为空字节，`resources` 中无 `1001900`。

## 根因

1. **`VC1`（累充宝藏 11 级 `0/2000`）**：
   - `wallet-service.mjs` 在 `pay_type=0` 真实充值记账时未发放 `1001900`（`TID_VIP_PRINCESS_ITEM`，1 元 = 1 点）；
   - `VipTable.data.lua.json.gz` 未导出并载入 `game-tables.mjs`，且 `benefit-commerce-service.mjs` 将 `82701`（`PAY-VIPCITY`）留在 `REFUSAL_FAMILIES` 直接拒绝。
2. **`EN2`（今日消耗 10 点体力不累计）**：
   - `resources.mjs` `consumeResources` 消耗体力 `100012900` 时只更新了模块 21 的 `CountStatistics 62 / id=1`（`TaskType 1203`），遗漏了 `CountStatistics 40 / id=10001290000`（`TaskType 8301/8302`），导致 `LinearTask 10002`、每日任务与月战令消耗体力任务进度始终为 0。

## 修复内容与影响范围

- `personal-server/assets/tables/VipTable.data.lua.json.gz` + `personal-server/config/game-tables.mjs`：导出并载入 `VipCity`、`VipCityBuild`、`VipCityPhase`、`VipLevel`、`VipParam`。
- `personal-server/game/wallet-service.mjs`：`pay_type=0` 充值成交按 `floor(nextTotal/100) - floor(prevTotal/100)` 同步发放 `1001900` 并并入 `res.changes`。
- `personal-server/game/benefit-commerce-service.mjs`：
  - 将 `82701` 移出 `REFUSAL_FAMILIES` 接入 `BENEFIT_COMMANDS.VIP_CITY_REBUILD`；按 `VipCity`/`VipCityBuild` 校验等级、开服天数、`HundredAcc` 终档（City 1 首档）、`condition_build` 顺序与 `reward_claims` 防重，扣 `cost_item` 发 `award + special_award`，更新模块 `25001` `pb_vip_city_data` 并返回 `pb_res_to_client`。
  - 新增幂等修复 `repairVipCityRechargePoints({ model })`：按 `floor(total_amount/100) - (owned(1001900) + 已建 City 1 成本和)` 补足历史充值积分，并在 `gateway.mjs` 启动时执行。
- `personal-server/game/resources.mjs`：`consumeResources` 消耗 `100012900` 时同时更新模块 21 的 `CountStatistics 62/id=1` 与 `CountStatistics 40/id=10001290000`，并分别触发 `countStat.updated` 推送 `2000`。
- `personal-server/config/command-dispatch-audit.json`：刷新并校验通过（`unrouted=0`）。

## 验证等级

- **组件与临时 TCP 测试**：新增 `personal-server/test/vip-city-and-stamina-stat.test.mjs`，与 `wallet-service.test.mjs`、`task-service.test.mjs`、`every-task-service.test.mjs`、`spirit-bless-ones-reward.test.mjs` 联合运行 **50/50 通过**；`npm run check:command-dispatch` 通过（`unrouted=0`）。
- **远端部署**：
  - 部署前一致备份 `/data/game/backups/pre-vip-city-stamina-20261206/game.sqlite`（`2,195,456` 字节，`PRAGMA quick_check: ok`）。
  - 上传 6 个文件并对远端 `gateway.mjs` 做 5 行原位补丁（保留远端 10:01 `effectiveHundredDrawActFrameGroups` 热修）。
  - 重启 `fate-covenant-realm-1@data-game.service`（`MainPID=8209`，`active`），5 端口监听正常，启动日志确认 `vip_city_recharge_points_repaired: granted=29622, expectedTotal=29622, ownedAfter=29622` 与 `local_server_ready`；只读核对角色 1 `resources.1001900 = 29622`。
- **APK 真机验收**：待用户上线点击累充宝藏 11 级领奖及消耗体力观察任务进度确认。

## 防复发措施

- `personal-server/test/vip-city-and-stamina-stat.test.mjs` 固定验证：历史累充幂等回填、禁跳级 `309`、1001/1002 扣分+普通/特殊奖励、防重 `310`、重开库不重复补发且模块 `25001` 持久化；以及体力消耗同时累进槽 `40`（`10001290000`）和槽 `62`（`1`）、推送 `2000` 并完成 `LinearTask 10002`（`9010`）。
- 同步写入 `agent/workflow/fixes/BUG-MEMORY.md`。

## 未验证项与已知边界

- `PAY-VIP`（`33001/33002/76301`）特惠礼包与 VIP 经验兑换仍保持明确拒绝；City 2（开服第 30 天开放，消耗 `1011900`）已支持 `82701` 重建，但其积分发放周期规则待开服 30 天后补充确认。
