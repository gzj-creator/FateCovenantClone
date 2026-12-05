# 永久卡「来九波」不弹奖励 & 夜璃限时升星礼包（`type 141` / `type 54`）购买参数出错修复（RT1 / HD1 / US1）

更新时间：2026-12-05（Asia/Shanghai）。分支 `fix/chapter4-common-task-20261203`，worktree `.worktree/fix-chapter4-common-task-20261203`。

## 1. 现象与触发

1. **永久卡「每日一波 / 来九波」不弹奖励（RT1）**：
   - 线上日志 `/data/game/realms/1/data/events.jsonl`：
     - `2026-12-05T03:44:28.647Z`：`type: 601, seq: 69, lib: 23, count: 1, usedFree: 1` → 正常弹出奖励。
     - `2026-12-05T03:44:31.940Z`：`type: 601, seq: 70, lib: 23, count: 9, paidCount: 9`，9 抽中出现重复物品（`201500`×2、`17002`×2、`101800`×2、`21002`×2、`157002`×1）→ 客户端不弹奖励界面。
2. **夜璃限时升星（百抽升星礼包 `544701`）购买报“服务器参数出错”（HD1 / US1）**：
   - 线上日志 `/data/game/realms/1/data/events.jsonl`：
     - `2026-12-05T03:59:48.311Z`（`seq: 175`）与 `2026-12-05T04:00:36.516Z`（`seq: 178`）：`type: 16005`，`recharge_id: 544701`，`extra_param: "[1102002]"`，`buy_num: 1`。
     - 服务端返回 `code: 1`（`Recharge extra parameter must contain one [is_extra_buy, period, day] tuple`）。

## 2. 证据路径

- 实时事件日志：`/data/game/realms/1/data/events.jsonl`（`seq: 69/70/175/178`）
- 静态配置表：`RaffleTicketTable.json`、`DrawTable.json`（`tid: 23`）、`HundredDrawActTable.json`（`StarTask` `10101–10304`，`gift: 544701–544904`）、`RechargeTable.json`（`type: 141` `Handle: 135` `HundredDrawActMgr`；`type: 54` `Handle: 54` `UpStarGiftMgr`）
- 协议定义：`personal-server/assets/protobuf/hero.net.proto.bin`、`hundred_draw_act.db.proto.bin`

## 3. 根因

1. **RT1（`recruit-service.mjs:1024`）**：`drawRaffleTicket` 是所有 `hero_draw_back` 处理器中唯一调用 `mergeResourceChanges(changes, model, codec)` 的路径（`drawLeaderEquip` 与 `draw` 均直接返回未合并的 `changes`）。单抽时不会触发合并，9 抽时重复物品被合并成 5 条且 `diff_num` 翻倍，既不满足 9 连抽条数，也与 `RaffleTicketTable.Award.award_n` 不匹配，导致客户端 9 连奖励弹窗失效。
2. **HD1（`welfare-service.mjs:161-170`、`gateway.mjs:1563-1591`、`hundred-draw-service.mjs`、`wallet-service.mjs`）**：
   - `welfare-service.mjs` 与 `gateway.mjs:rechargeOptions` 仅识别裸整数 `"1102002"`，未识别客户端活动礼包传入的单元素数组 `"[1102002]"`，导致 `buy_cycle_limit = 5` 的活动礼包落入每日特惠三元组解析并报 `code: 1`。
   - `Recharge.type = 141`（`544701–544904`，共 12 档百抽升星付费礼包）在 `RechargeTable` 中 `reward_tid` 为空，实际奖励配置在 `HundredDrawActTable.StarTask.pay_award_*`；`hundred-draw-service.mjs` 未接入 `wallet-service.mjs`，既未校验星级门槛、发放 `StarTask` 奖励，也未写入 `activity_purchases`、`pb_hundred_draw_act_data.buy_limit_info` 和回执 `flag: 135`（`pb_recharge_limit_info`）。
3. **US1（同类问题：`UpStarGiftMgr` `type: 54`、`Handle: 54`）**：
   - 532 档独立限时升星礼包同样为 `buy_cycle_limit = 5`，在 `16005` 传 `"[actId]"` 时会被同样的 `extra_param` 解析拒绝；且购买后未回写模块 92 `pb_time_limit_up_star.buy_limit_info` 与 `flag: 54` 实时同步。

## 4. 修复范围

- [recruit-service.mjs](../../../personal-server/game/recruit-service.mjs)：`drawRaffleTicket` 返回未合并的 `res: { changes, is_overflow: false }`，保留每次抽取的独立 `pb_res_change`。
- [welfare-service.mjs](../../../personal-server/game/welfare-service.mjs) 与 [gateway.mjs](../../../personal-server/game/gateway.mjs)：兼容单元素正整数数组 `"[actId]"`（JSON 与 ETF 列表），并识别 `isHundredDrawGift` / `isUpStarGift`。
- [hundred-draw-service.mjs](../../../personal-server/game/hundred-draw-service.mjs)：新增 `isConfiguredGift` / `isGiftRunning` / `assertGiftAvailable`（含星级门槛 `311` 与 `pay_award_1..3` 解析）/ `giftPurchaseCount` / `recordGiftPurchase` / `rechargeExtra`（`flag: 135` 下发完整 `pb_hundred_draw_act_data` 且 `buy_limit_info.refresh_time > at`），并在 `actData` 中下发 `buy_limit_info`。
- [up-star-gift-service.mjs](../../../personal-server/game/up-star-gift-service.mjs)：新增 `isConfiguredGift` 与 `recordGiftPurchase`，购买 `type: 54` 礼包时同步更新模块 92 `buy_limit_info`（`refresh_time > at`）并返回 `flag: 54`（完整 `pb_time_limit_up_star`）。
- [wallet-service.mjs](../../../personal-server/game/wallet-service.mjs) 与 [gateway.mjs](../../../personal-server/game/gateway.mjs)：将 `hundredDraw` 与 `upStarGift` 接入 `wallet`（`supported`、`assertPurchaseAvailable`、`buy`、`purchaseGift`、`extra_params` 活动 ID 回显），并刷新 `command-dispatch-audit.json`。

## 5. 验证等级

- **组件与定向回归**：
  - 新增 [raffle-nine-pull-and-star-gifts.test.mjs](../../../personal-server/test/raffle-nine-pull-and-star-gifts.test.mjs)：3/3 通过（9 连抽重复物品保 9 条正变更；`544701` `16005` `"[1102002]"` 星级门禁/发奖/`flag: 135`/重登 `buy_limit_info`/限购 `307`；`544702` 现金购买与 `extra_params` 回显；`type: 54` `UpStarGift` `"[actId]"` 购买与 `flag: 54`）。
  - 既有定向套件（`permanent-raffle-abc-fixes`、`recruit-service`、`hundred-draw-service`、`hundred-draw-gateway`、`up-star-gift-service`、`welfare-service`、`wallet-service`）：120/120 通过。
  - `npm run check:command-dispatch`：通过。
- **部署验证**：命运一服（`fate-covenant-realm-1@data-game.service`）SQLite `VACUUM INTO` 一致备份 + `rsync` 发布 + `deploy-realm.mjs ready` + 五端口监听验证。
- **APK 真机视觉验收**：待用户重登游戏后实测「来九波」弹窗及夜璃限时升星 `544701` 购买。

## 6. 防复发措施

- `hero_draw_back` 的 `res.changes` 不得对多抽结果做 `mergeResourceChanges` 合并，回归固定强制重复物品的 9 抽断言 9 条独立正变更。
- `16005`/`16004` 解析 `extra_param` 必须同时兼容裸整数与单元素整数数组 `"[actId]"`；任何 `RechargeTable` 中 `reward_tid` 为空但由活动表承载奖励的礼包类型（如 `type: 141` `HundredDrawActTable.StarTask`）必须同时接入 `wallet.buy`、`wallet.purchaseGift` 与登录 `buy_limit_info`。

## 7. 未验证项与已知边界

- `HundredDrawActTable.StarTask` 中魔灵/精灵主题的 `pay_award_type = 104`（专属道具）仍与免费领奖一致按缺表明确拒绝（`code: 5`），不猜奖励；英雄主题（夜璃 `10101–10104`）四档均已完整闭合。
- 真机 UI 弹窗表现待用户实机确认。
