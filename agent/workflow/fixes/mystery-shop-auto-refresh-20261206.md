# MS1 — 7-10 通关与重登弹出“配置出错了”（神秘商店 `91501`/`91502` 刷新与 `91503` 价格修复）

更新时间：2026-12-06（Asia/Shanghai）。分支：`fix/mystery-shop-refresh-20261206`。

## 1. 现象与触发
- **用户反馈**：
  1. 2026-12-06 18:16 用户通关主线 7-10（`70210`）后立刻弹出“配置出错了”，顺带打断了紧随其后的 7-11 剧情关（`70211`，`story: 101, fight: 0`）。
  2. 2026-12-06 18:18 之后每次重新进入游戏大厅都会自动弹出一次“配置出错了”。
- **真实请求（`/data/game/realms/1/data/events.jsonl`）**：
  - `2026-12-06T10:15:51.956Z`：`207`（seq 27）正常结算 `missionId: 70210`。
  - `2026-12-06T10:15:53.285Z`：`7000`（seq 30）解锁功能 `1219`（`TID_MYSTERY_REFRESH_SHOP` 神秘商店）。
  - `2026-12-06T10:15:53.470Z`：`91501`（seq 31，`req_mystery_shop_auto_refresh`，7 字节 ETF）被 `r1-fail-closed-command-service.mjs` 拒绝返回 `errCode: 5`。
  - `2026-12-06T10:16:30.447Z`、`10:18:01.165Z`、`10:18:54.647Z`、`10:19:46.584Z`：每次重登 `909103` 后客户端均自动发送 `91501`（seq 6），均返回 `errCode: 5`。

## 2. 证据路径
- 线上只读数据库 `/data/game/realms/1/data/game.local-only.sqlite`：
  - `login_modules`（`role_id=1, module_id=162`）：`{"value":{"type":"Buffer","data":[]},"bits":8}` 为空。
- 客户端 Lua 字节码（`analysis/scratchpad/command-closure-46-20261115/item-a/prototypes/2978148339313972000-MysteryShopMgr.lua.asm.txt`）：
  - `LoginParse`（proto 0）读模块 `162` 解码 `pb_mystery_shop`；
  - `LoginFinish`（proto 1）与 `OnFunOpen`（proto 24）在 `TID_MYSTERY_SHOP` / `TID_MYSTERY_REFRESH_SHOP`（1219）开启时调用 `Start()`（proto 32）；
  - `IsInValidReqServer`（proto 26）在 `nextAutoRefreshTime == nil` 或 `NowSec() >= nextAutoRefreshTime` 时自动发 `91501`；
  - `GetItemPrice`（proto 19）按 Lua 1-based 下标直接取 `itemCfg.discount_price[discountCfg.discount_idx]` 作为最终折后价（不再二次乘 `discount / 100`）；
  - `CheckTimelinessAndReset`（proto 27）用 `FlushTime.IsSameDay(NowSec(), lastManualRefreshTime)` 判定跨业务日重置手动刷新次数。
- 表资产：`personal-server/assets/tables/MysteryShopTable.data.json.gz`（`Cell` 14 行含 11 个无 `pre_condition` 基础格、`ItemLib` 418 行按 `floor(tid/10000000)` 分 5 组、`DiscountLib` 35 行含 `auto_refresh_weight` 与 `manual_refresh_cw`、`ManualRefresh` 5 档 `[100,100,120,120,150]`、`Const.max_manual_refresh=5`）。

## 3. 根因
1. **`91501`/`91502` 滞留在 `R1_FAIL_CLOSED_COMMAND_REASONS`**：`91501` 是客户端在 7-10 解锁 `1219` 及每次重登（模块 `162` 为空或过期）时自动发起的刷新拉取，服务端直接返回 `errCode: 5`，导致 7-10 结算后和每次进大厅必弹“配置出错了”。
2. **`91503` 价格计算存在 0-based 偏移与二次打折错误**：`mystery-shop-service.mjs` 原先用 JS 0-based `item.discount_price[discount.discount_idx]` 且再乘 `discount / 100`，与客户端 `GetItemPrice`（1-based `discount_price[discount_idx - 1]` 直接为最终折后价）不一致，且会导致非整百折后价（如 `1187`）被错误拒绝。

## 4. 修复内容与影响范围
- `personal-server/game/mystery-shop-service.mjs`：
  - 新增 `91501` 自动刷新（`autoRefresh`）：当模块 `162` 为空、货架为空或已过东八区次日 05:00 时，按 `Cell`（11 个无 `pre_condition` 基础格）× `ItemLib`（无 `pre_condition` 且同货架不重复）× `DiscountLib.auto_refresh_weight` 生成 `discount_items`，设置 `next_auto_refresh_time` 为下一个东八区 05:00 并持久化到模块 `162`；同业务日内重复调用幂等返回当前货架并保留 `is_bought`。
  - 新增 `91502` 手动刷新（`manualRefresh`）：跨业务日自动重置 `manual_refresh_count`，校验 `Const.max_manual_refresh`（5 次），按 `ManualRefresh` 阶梯 `[100,100,120,120,150]` 扣钻，按 `DiscountLib.manual_refresh_cw` 档位权重重生成货架，写回模块 `162` 并返回 `pb_mystery_shop_manual_refresh_back`。
  - 修复 `resolvedOffer` 价格计算为 `item.discount_price[discount.discount_idx - 1]`（与客户端 `MysteryShopMgr.GetItemPrice` 1:1 一致）。
  - `supports` / `isEtfRequest` / `decode` 统一支持 `91501`/`91502`/`91503`（`91501`/`91502` 兼容 ETF `nil` 与空 payload）。
- `personal-server/game/r1-fail-closed-command-service.mjs`：移除 `91501`/`91502`。
- `personal-server/config/command-dispatch-audit.json`：执行 `npm run audit:command-dispatch` 刷新路由与指纹。
- 测试更新：`mystery-shop-service.test.mjs`、`mystery-shop-gateway.test.mjs`、`mystery-shop-refresh-evidence.test.mjs`、`r1-fail-closed-command-service.test.mjs`。

## 5. 验证等级
- **组件测试**：通过 — `mystery-shop-service.test.mjs`、`mystery-shop-refresh-evidence.test.mjs`、`r1-fail-closed-command-service.test.mjs`、`r1-group-a-evidence.test.mjs`、`e-residual-evidence.test.mjs` 全部通过。
- **临时 TCP**：通过 — `mystery-shop-gateway.test.mjs` 实测 `909103 → 91503 → 重登模块 162 → 91501 → 91502` 全链路通过；`npm run check:command-dispatch` 通过。
- **线上部署**：合入 `main` 并推送 `origin/main` 后部署至命运一服并核验五端口与 SQLite 完整性。
- **APK 真机**：待用户重登验证进大厅不再弹“配置出错了”，且神秘商店展示、购买、手动刷新正常。

## 6. 防复发措施
- `mystery-shop-service.test.mjs` 覆盖 `91501` 空库初始化/同日幂等/跨 05:00 刷新、`91502` 五档阶梯扣费/上限拦截/跨日重置，以及 `91503` 1-based 折后价（含非整百价 `1187`）。
- `mystery-shop-gateway.test.mjs` 覆盖真实 TCP `91501`/`91502`/`91503` 与模块 `162` 持久化。
- 记入 [BUG-MEMORY.md](BUG-MEMORY.md) 与 [README.md](README.md)。

## 7. 未验证项与已知边界
- 带 `pre_condition` 的 3 个扩展格子（Cell 8/9/10）与 116 条扩展商品行、以及 `all_times_data`/`customize_auto_refresh_times` 细化保底机制暂未启用；当前稳定产出 11 个无 `pre_condition` 基础格子。
- APK 真机视觉与点击验收待用户完成。
