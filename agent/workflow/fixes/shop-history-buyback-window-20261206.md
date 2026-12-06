# SH2 — 刚开神秘商店显示有面包补领，点击补领提示“仅显示物品不可操作”

更新时间：2026-12-06（Asia/Shanghai）。分支：`fix/shop-history-buyback-20261206`。

## 1. 现象与触发
- **用户反馈**：2026-12-06 18:33 刚开启神秘商店（`Shop 207` 每日限购面包），界面显示有“面包补领”，点击补领购买时客户端提示“仅显示物品不可操作”。
- **真实请求（`/data/game/realms/1/data/events.jsonl`）**：
  - `2026-12-06T10:18:07Z`：`1201` 购买当日免费面包（`shop_id=207, shop_item_id=2070101001, day=1796515200, count=1`）。
  - `2026-12-06T10:32:32Z`：`1202` 拉取 `Shop 207`，`pb_shop_auto_refresh.items_history_bought` 下发了当日记录 `[{ buy_count: 1, day: 1796515200 }]`。
  - `2026-12-06T10:32:42Z`、`10:33:18Z`：`1206`（seq 12/15）提交补领，服务端返回 `errCode: 309`（`Shop history day is outside the buy-back window`）。

## 2. 证据路径
- 线上只读数据库 `/data/game/realms/1/data/game.local-only.sqlite`：`shop_purchases` 仅包含当日 `day=1796515200` 的 `Shop 207 / 2070101001` 购买记录，无任何历史日记录。
- 客户端 Lua 字节码 `ShopAutoRefresh.lua.bin`（P15 `CouldReissueCount`、P20/P21 `_ParseBuyHistory`）：客户端直接将 `pb_shop_auto_refresh.items_history_bought` 中满足 `entry.buy_count < purchase_limit`（9）的条目放入 `validShopItemHistory` 并展示“面包补领”入口，点击后将 `entry.day` 原样发给 `1206`。
- `ShopTable.ShopAutoRefresh[207]`：`buy_history_item = 2070101001`、`buy_history_turn = 9`。

## 3. 根因
`shop-service.mjs` 在构造 `pb_shop_auto_refresh.items_history_bought`（第 446 行）及 `1206` 回包 `pb_rev_buy_history_item.items_history_bought`（第 613 行）时，直接查询了 `shop_purchases` 全量记录（包含当日 `day === today`、超窗历史日及其他商品），与 `buyHistoryItem` 的窗口校验（`today - turns * 86400 <= day < today` 且 `shop_item_id === buy_history_item`）口径不一致。导致玩家当天刚买 1 个免费面包时，当日记录被当成“未买满的历史天”下发给客户端，客户端展示虚假的“面包补领”，点击后发 `1206(day=today)` 被服务端以 `309` 拒绝。

## 4. 修复内容与影响范围
- `personal-server/game/shop-service.mjs`：新增统一辅助函数 `buyBackHistory(shopId, auto, today, db)`，严格限定 `shop_item_id === auto.buy_history_item` 且 `today - turns * DAY_SECONDS <= day < today`，同时供 `groupDataBytes`（`1202`）与 `buyHistoryItem`（`1206`）复用。
- `personal-server/test/item-shop-service.test.mjs`：补充回归断言，验证当日 `1201` 购买 `2070101001` 不会进入 `pb_shop_auto_refresh.items_history_bought`，而窗口内历史日 `1206` 正常记录并返回。

## 5. 验证等级
- **组件测试**：通过 — `item-shop-service.test.mjs` 全量通过，`npm run check:command-dispatch` 通过。
- **线上部署**：合入 `origin/main` 并部署至命运一服，核验五端口与 SQLite 完整性。
- **APK 真机**：待用户重登确认 `Shop 207` 当日不再出现虚假“面包补领”提示。

## 6. 防复发措施
- `item-shop-service.test.mjs` 新增“当日购买不泄露到 `items_history_bought`”回归断言。
- 记入 [BUG-MEMORY.md](BUG-MEMORY.md) 与 [README.md](README.md)。
