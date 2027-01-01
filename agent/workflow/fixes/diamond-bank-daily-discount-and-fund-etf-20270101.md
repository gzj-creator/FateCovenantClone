# DB5 / DF2：钻石储蓄罐每日特惠 `16004` 跨天误报 `16016`（充值次数不够）与钻石基金 `93201/93202` ETF 解包报 `errCode: 1`

日期：2027-01-01

## 1. 现象与触发

1. **钻石储蓄罐每日特惠购买显示“充值次数不够”**：`2027-01-01T05:38:27Z–05:38:54Z`（CST `13:38`），角色 `700001` 通过 `16004`（seq `15/16/19`）购买 `138005`（此前仅在 2026-12-27 买过一次，当日 0 次），服务端返回 `errCode: 16016`（`Product purchase limit reached`）。
2. **钻石基金领取显示“参数出错”**：`2027-01-01T05:39:21Z–05:39:28Z`（CST `13:39`），角色 `700001` 发送 `type: 93201`（seq `25/27/28`，`bytes: 7`），服务端返回 `errCode: 1`（`Invalid diamond fund day`）。

## 2. 证据路径

- 线上日志：`/data/game/realms/1/data/events.jsonl`（`voucher_recharge_rejected code:16016`、`benefit_command_rejected type:93201 code:1 message:"Invalid diamond fund day"`）。
- `personal-server/game/wallet-service.mjs`：`buy()`（`16004` 路径）第 796 行缺少 `else if (diamondBankActivity?.isGiftProduct?.(product_id))` 分支（`purchaseDirect()` 第 1210 行和 `assertPurchaseAvailable()` 第 662 行均有），导致 `138002..138005`（`can_buy_times=1, buy_cycle_limit=undefined`）掉入 `scopedPurchaseQuantity` 按全历史终身限购 1 次校验。
- `personal-server/game/diamond-fund-service.mjs`：`claim()` 仅处理标量与长度 1 的数组，客户端 `93201` 发送的 7 字节 ETF（如嵌套数组 `[[1]]`、多元素数组、布尔值或 `OtpErlangString`）触发 `Number(...) === NaN` 抛 `GameError(1)`。

## 3. 修复内容与影响范围

- `personal-server/game/wallet-service.mjs`：在 `buy()` 事务内补齐 `else if (diamondBankActivity?.isGiftProduct?.(product_id))` 调用 `diamondBankActivity.assertGiftAvailable`，按当日 `dayZero` 与 `batch_update` 校验限购。
- `personal-server/game/diamond-fund-service.mjs`：新增 `parseRequestedDays(dayInput)`，递归展开嵌套数组、`OtpErlangList`/`OtpErlangTuple`/`OtpErlangString`、`Buffer` 与布尔值，支持单日、多日数组及无参/布尔一键领取所有已解锁未领天数。
- `personal-server/game/gateway.mjs`：`benefit_command_rejected` 日志补齐 `payloadHead`，同步更新 `command-dispatch-audit.json`。
- `personal-server/test/purchase-flow-regression.test.mjs`：新增 `138005` 跨天通过 `wallet.buy`（`16004`）复购断言，以及 `93201/93202` 嵌套/多元素/布尔/`OtpErlangString` 参数断言。

## 4. 验证等级

- **组件测试**：`purchase-flow-regression.test.mjs`、`benefit-command-decode.test.mjs`、`diamond-bank-act-service.test.mjs` 全部通过，`npm run check:command-dispatch` 通过。
- **部署**：推送 `origin/main` 后备份并部署至命运一服 `/data/game/realms/1/release`，在发布目录直跑 `purchase-flow-regression.test.mjs` 通过，重启并校验五端口与 SQLite 完整性。
- **APK 真机**：待用户复测钻石储蓄罐每日特惠购买与稳健基金领取。
