# 重复英雄/精灵/魔灵转碎片、活动榜 2000 参数、峡谷飞车兑换商店 5080001 与 ActShop 104802/104803 修复（DH1 / RK1 / SH1 / AS1）

更新时间：2026-12-05（Asia/Shanghai）。分支 `fix/chapter4-common-task-20261203`，worktree `.worktree/fix-chapter4-common-task-20261203`。

## 1. 现象与触发

1. **重复夜璃不转碎片（DH1）**：
   - 百抽（`117001`）等通过 `grantResources` 发放已拥有英雄（如 `5040101` 夜璃）时未转碎片；只读核查命运一服库发现角色 1 的 `5040101` 与 `3040101` 的 `payload_json.count = 5`（各被吞掉 4 个重复本体）。
2. **梦中小屋（`1085008`）与蜜雪儿的烘焙屋（`1101002`）进入报“服务器参数出错”（RK1）**：
   - 线上日志 `2026-12-05T05:03:43Z / 05:03:47Z / 05:04:58Z`：`type: 2000`（`bytes: 20`，多参数活动榜请求）全部触发 `rank_rejected` `code: 1`。
3. **峡谷飞车兑换（`WeekendBonusTable.Shop` `5080001..5080004`）进入空白（SH1）**：
   - `ShopTable.ShopItem` 的 `5080101001..5080113001`（共 13 件，货币 `4001900`）按 `floor(tid / 1e7) = 508` 建索引，客户端请求 7 位 `shop_group`（`5080001`）未命中 `catalogue`，回退返回空 `items_groups: []`。
4. **所有 `ActShop` 兑换商店（`182609` 梦中小屋商店、`186703/186704` 烘焙屋商店、`182811` 夜璃百抽商店等）无法购买（AS1）**：
   - `act-shop-service.mjs` 此前仅支持 `104801` 读取，`104802`（购买）与 `104803`（层级领奖）被 `benefit-commerce-service.mjs` 统一拒绝。

## 2. 根因与修复

- [resources.mjs](../../../personal-server/game/resources.mjs) + [gateway.mjs](../../../personal-server/game/gateway.mjs)：
  - `grantRawHero` 对已拥有或 `amount > 1` 的英雄不再累加无用 `count`，改为按 `Hero.chip × Quality.convert_piece_new`（回退 `Chip.need_num`）发放对应碎片并下发碎片 `pb_res_change`（UR 夜璃 `5040101` → `21500104 × 80`）。
  - 同类 `pet`（模块 158）与 `elves`（模块 538）重复发放改为按 `ItemTable.Chip.point_item` 自动转碎片。
  - 新增幂等启动修复 `repairLegacyDuplicateHeroCounts`，自动把存量 `hero.count > 1` 补发为对应碎片并归 1（角色 1 将自动补发 `5040101` 320 碎片 + `3040101` 320 碎片）。
- [rank-service.mjs](../../../personal-server/game/rank-service.mjs) + [gateway.mjs](../../../personal-server/game/gateway.mjs)：`type: 2000` 兼容 `[rankId, ...extra]`（活动榜多参数请求），并在 `rank_rejected` 日志输出 `message`。
- [shop-service.mjs](../../../personal-server/game/shop-service.mjs)：新增 `resolveCatalogueShopId`，对 7 位 `shop_group`（如 `5080001..5080004`，排除 `PET_SHOP_IDS`）映射到 `Math.floor(id / 10000)`（`508`）目录，使峡谷飞车兑换完整展示 13 件商品并支持购买。
- [act-shop-service.mjs](../../../personal-server/game/act-shop-service.mjs) + [gateway.mjs](../../../personal-server/game/gateway.mjs)：完整实现 `104802`（`pb_act_buy_goods_req/rsp`，扣货币、发奖、记限购写模块 92）与 `104803`（`pb_act_shop_level_rewards_req/rsp`），并刷新 `command-dispatch-audit.json`。

## 3. 验证等级

- **组件与定向回归**：[dup-hero-rank-shop-actshop.test.mjs](../../../personal-server/test/dup-hero-rank-shop-actshop.test.mjs)（4/4）、`rank-service.test.mjs`、`shop-service.test.mjs`、`act-shop-service.test.mjs` 全部通过；`npm run check:command-dispatch` 通过。
- **部署验证**：命运一服 SQLite 一致备份 + `rsync` + 重启 + `deploy-realm.mjs ready` + 五端口 + 启动修复日志核对角色 1 碎片到账。
- **APK 真机视觉验收**：待用户重登游戏后实测。
