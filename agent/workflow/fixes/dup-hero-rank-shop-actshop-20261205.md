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
- **APK 真机视觉验收**：用户 2026-12-05 23:45 实测发现进入梦中小屋与蜜雪儿的烘焙室仍报“服务器参数出错”，触发下方 `RK2` 复发复盘。

---

## 4. RK2 复发复盘（2026-12-06）：嵌套复合活动榜键与 `TypeConfig` 独立榜号

### 4.1 为什么 `RK1` 记录与测试没拦住

1. **只看了日志字节数 `bytes: 20`，未按客户端 Lua 字节码与真实 ETF 编码核对嵌套结构**：
   - 客户端 `RankMgr.ReqRankData(rankId)` 固定以 `{ rankId }` 调用 `RankCmd.get_rank_data`，经 `Codec.EncodeErl` 编码为外层 1 元 `OtpErlangList`。
   - 标量榜（如烘焙室总榜 `439`）编码为 `OtpErlangList([439])`（`12` 字节，已通过）；而复合活动榜传入 Lua 数组（如梦中小屋 `HomelandActUtil.GetRankReqParam` 的 `{402, ...}` / `{392, ...}`、烘焙室每日榜 `BakingActEnterForm` 的 `{416, actTid, day}`），经外层 `{ rankId }` 包装后在线路上是**嵌套 `OtpErlangList`**（如 `OtpErlangList([OtpErlangList([402, 1])])` 恰好 `20` 字节）。
   - `RK1` 仅按扁平 `[439, 1101002]` 写了解析与测试，未走 `encodeEtf`/`decodeEtf` 验证真实嵌套 `OtpErlangList`，导致线上 `listValue(input)` 只拆了外层列表，`Number(request[0])` 为 `NaN`，继续报 `rank_rejected` `code: 1, "Invalid rank ID"`（命运一服 `events.jsonl` `2026-12-05T15:45:26Z–15:45:36Z`，`type: 2000, seq: 10/13/18/21, bytes: 20`）。
2. **`configFor` 只查 `RankTable.Config`，漏掉仅存在于 `RankTable.TypeConfig` 的动态活动榜类型 ID**：
   - `RankMgr.lua.bin`（`proto=40` `GetRankType`）明确约定：复合表参数的第一项是 `RankTable.TypeConfig` 的 `tid`（即 `Config.type`），而不是 `Config.tid`。
   - 核查 `RankTable.data.lua.json`：全表 284 条 `TypeConfig` 中有 42 条不在 `Config` 主键集合内，正包含梦中小屋 `392`（对应 `Config 421`）、`402`（对应 `Config 426`）与蜜雪儿烘焙室每日榜 `416`（对应 `Config 440`）。`RK1` 只测了同时存在于 `Config` 的 `439`，没测 `392/402/416`。

### 4.2 证据路径

- 线上日志：命运一服 `/data/game/realms/1/data/events.jsonl` `2026-12-05T15:45:26Z / 15:45:31Z / 15:45:35Z / 15:45:36Z`（`type: 2000, bytes: 20` → `rank_rejected, code: 1, "Invalid rank ID"`；同秒 `bytes: 12` → `rank_sent, boardCount: 1`）。
- 客户端 Lua 字节码：`analysis/scratchpad/time-temple-20261108/project/` 下 `RankCmd.lua.bin`、`RankMgr.lua.bin`（`proto=0/1/2/39/40`）、`HomelandActUtil.lua.bin`（`proto=24..27`）、`HomelandActSmallRankNode.lua.bin`（`proto=5`）、`BakingActEnterForm.lua.bin`（`proto=16/18/24/27`）。
- 配置表：`RankTable.data.lua.json`（`Config 421→type 392`、`Config 426→type 402`、`Config 439→type 415`、`Config 440→type 416`）、`HomelandActTable.data.lua.json`、`BakingActTable.data.lua.json`。

### 4.3 `RK2` 修复范围与防复发措施

- [rank-service.mjs](../../../personal-server/game/rank-service.mjs)：
  - 新增 `parseRankSpec` / `parseRank2000Spec` / `rankSpecs`，统一解包标量、扁平多参以及嵌套 `OtpErlangList`/数组复合榜键（`[[rankType, ...extra]]`），以 `periodKey = "composite:" + extra.join(":")` 在 SQLite `rank_entries`/`rank_backups`/`rank_score_reached` 按期/按天/按关隔离，并推广到 `2000/2001/2002/2003/2006/2007/2008/2010/2011` 全部读命令（保持对空列表、非正数、非法子参及 `2008` 单元素数组的严格 `code: 1` 拒绝）。
  - `configFor(tables, rankId)` 同时支持 `tables.configs` 与 `tables.typeConfigs`（优先 `typeConfigs.get(rankId)`，回退 `typeConfigs.get(config.type)`，两者皆无才抛 `Ranking is not configured`），完整覆盖 42 个仅在 `TypeConfig` 定义的动态活动榜。
- 防复发测试：[dup-hero-rank-shop-actshop.test.mjs](../../../personal-server/test/dup-hero-rank-shop-actshop.test.mjs) 新增 `RK2` 真实 `encodeEtf`/`decodeEtf` 往返测试，直接构造 20 字节与 25 字节嵌套 `OtpErlangList` 覆盖 `392/402/416/439`、按期隔离、`2001/2002/2006/2007/2008/2011` 复合键与非法嵌套输入拒绝。
- 验证等级与待验项：见本轮提交与部署核验记录；APK 真机进入梦中小屋与蜜雪儿的烘焙室视觉验收待用户复测。
