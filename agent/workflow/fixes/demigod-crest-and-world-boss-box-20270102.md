# DG14 / WB4 神灵降世招募漏发神灵徽记（6831900）与魔王讨伐战结算打开宝箱报错（151）及 91802 离开超时

## 现象与触发

1. **神灵降世神灵徽记招募未发放（DG14）**：
   - 时间：2027-01-02 12:08–12:10（UTC+8，对应线上日志 `2027-01-02T04:08:50Z`–`04:10:03Z`）
   - 用户反馈：神灵降世招募这么多次，神灵徽记数量还是 `0`。
   - 触发链路：角色 `700001` 在神灵降世（`DemigodAct 102037`，`draw_lib=230`，version `37`）连续执行 `type=601` 累计 `212` 抽，`awards` 仅包含本体/碎片/强化材料，未发放 `DemigodShop[37].shop_item = 6831900`（神灵徽记，`Icon_Item_shenlinghuodongjifen.png`），背包余额为 `0`。
2. **魔王讨伐战结算打开宝箱显示错误（WB4）**：
   - 时间：2027-01-02 12:16:40–12:17:05（UTC+8，对应线上日志 `2027-01-02T04:16:40Z`–`04:17:05Z`）
   - 用户反馈：魔王讨伐战打开宝箱显示错误。
   - 触发链路：`04:16:40.639Z` `world_boss_fight_committed`（`bossTid=3, damage=531178197, isEffectAtk=true, changes=8`）；`04:17:05Z` 玩家点击结算界面的“打开宝箱”后，客户端在 10ms 内遍历 `pb_world_boss_atk_back.res.changes` 的全部 8 项连发 8 次 `type=151`（`seq=456,457,459,460,462,463,465,466`）：3 个伤害宝箱（`1621200×12`、`1511200×4`、`1521200×8`）成功打开，但混入的 5 项 `boss.alive_award` 非宝箱道具导致 2 次 `errCode=1`（`Invalid box request`，`201500/101800` 数量 `5000 > MAX_USE=999`）与 3 次 `errCode=5`（`This item is not an openable box`，`101500/392002/391002`）。
3. **魔王讨伐战离开地图 `91802` 7 秒超时断线（WB4 附带实证）**：
   - 时间：`2027-01-02T04:24:18.189Z`（`connection=a90edb56`）发送 `type=91802 seq=19`，服务端因 `noReply: true` 未回 ACK 帧，客户端精确等待 `7.002s` 后于 `04:24:25.191Z` 断开重连（`909103`），与 `DG11`（`76006`）完全同因。

## 证据路径

- 线上日志：`/data/game/realms/1/data/events.jsonl`（连接 `e6825e54` `04:08:50Z–04:17:05Z`、连接 `a90edb56` `04:24:14Z–04:24:25Z`）
- 线上只读 SQLite：`/data/game/realms/1/data/game.local-only.sqlite`（`roles.metadata_json` 中 `fantasyDrawPools.pools['demigod:37:230'].draw_count='212'`、`resources` 缺失 `6831900`、`item_request_receipts` 中 `seq 456/459/462`）
- 静态表与代码：
  - `DemigodActTable.Shop[37]`（`shop_item: 6831900`）与 `ShopTable.ShopItem 5020201001..5020207001`（瓦尔基里 `1202919` 售价 `10000` 神灵徽记、材料 `100..3000`）
  - `personal-server/game/demigod-draw-pool.mjs`、`personal-server/game/fantasy-act-shared-service.mjs`、`personal-server/game/gateway.mjs`
  - `personal-server/game/world-boss-service.mjs`、`personal-server/bots/bot-pve.mjs`

## 根因

1. **DG14**：客户端静态表剥离了 `DrawTable.DrawGroup` 服务端 `lib_range`，`demigod-draw-pool.mjs` 在执行 `DemigodDraw`（`601`）时仅结算组掉落的幻武/碎片/强化材料，遗漏了对应版本 `DemigodShop[version].shop_item`（`6831900`/`3601900`/`6911900`）的每抽附赠发放。
2. **WB4（宝箱报错）**：`world-boss-service.mjs:recordFight()` 将非宝箱参与奖励 `boss.alive_award`（5 项货币/材料）与 `damageBoxAwards(boss, dmgBig)`（3 项 `Const.damage_box` 宝箱）合并放入 `pb_world_boss_atk_back.res.changes`；真实客户端结算界面的“打开宝箱”按钮会无过滤地遍历 `pb_world_boss_atk_back.res.changes` 对每项发 `type=151`，导致 5 项非宝箱全部触发 `errCode=1/5`。
3. **WB4（`91802` 超时）**：`world-boss-service.mjs:leaveMap()` 返回 `{ data: null, noReply: true }` 跳过回帧，真实客户端对 `91802` 等待 RPC ACK，7 秒超时触发断线重连。

## 修复内容与影响范围

- [personal-server/game/demigod-draw-pool.mjs](../../../personal-server/game/demigod-draw-pool.mjs)：新增 `DEMIGOD_SHOP_ITEM_PER_DRAW = 100`，`execute` 时读取 `DemigodShop[version].shop_item`，每抽附赠 `100` 个对应商店代币（如 `v37` 发放 `6831900` 神灵徽记）并写入 `hero_draw_back.res.changes`，同步记录 `state.shop_item_granted_draws`。
- [personal-server/game/fantasy-act-shared-service.mjs](../../../personal-server/game/fantasy-act-shared-service.mjs) & [personal-server/game/gateway.mjs](../../../personal-server/game/gateway.mjs)：`ensureState('demigod')` 新增幂等 `backfillDemigodShopItems`，并在登录 `store.state()` 快照前调用 `demigodAct.ensureLoginState()`，为存量已抽角色（如 `700001` 的 `212` 抽）在重登首帧模块 `6` 自动补发差额 `(total_draw_count - shop_item_granted_draws) * 100` 个 `shop_item`（绝不重复补发）。
- [personal-server/game/world-boss-service.mjs](../../../personal-server/game/world-boss-service.mjs) & [personal-server/bots/bot-pve.mjs](../../../personal-server/bots/bot-pve.mjs)：
  - `recordFight()` 仍正常发放 `boss.alive_award` 到角色资源，但 `pb_world_boss_atk_back.res.changes` **仅返回 `damageBoxAwards(boss, dmgBig)`（`1621200`/`1521200`/`1511200`）**，确保结算界面点击“打开宝箱”发出的每条 `151` 均为合法 `ItemBox`。
  - `leaveMap()`（`91802`）改为返回 `{ value: { left: true }, data: Buffer.alloc(0) }` 空 ACK 帧，同步更新 `bot-pve.mjs` 使用 `etfRpc(91802, [])`。
- 同步刷新 `personal-server/config/command-dispatch-audit.json`。

## 验证等级

- 组件测试：通过（`relic-divine-gateway.test.mjs`、`demigod-act-service.test.mjs`、`world-boss-and-red-envelope.test.mjs`、`world-boss-gate-schedule-sync-20261206.test.mjs`、`boss-rank-services.test.mjs` 共 24/24 通过；`check:command-dispatch` 通过）。
- 临时 TCP 测试：通过（覆盖 `601` 抽卡实时下发 `6831900` + 重登幂等补发、魔王讨伐战 `201/207` 仅返伤害宝箱并全部经 `151` 打开成功、以及 `91802` 返回空 ACK 帧）。
- 全量快测：`npm test --prefix personal-server` 执行验证。
- 部署验证：合入 `origin/main` 后备份并部署至命运一服并校验五端口与服务健康。
- APK 真机验证：待用户重登验收（重登后自动补发 `21,200` 个神灵徽记，次日或下次魔王讨伐战结算开箱无报错）。

## 防复发措施

- `relic-divine-gateway.test.mjs` 锁定 `DemigodDraw 230` 每次抽卡发放 `100` 个 `6831900` 以及存量重登幂等补发不重发。
- `world-boss-and-red-envelope.test.mjs` 锁定 `pb_world_boss_atk_back.res.changes` 严禁包含非宝箱 `alive_award`、且每项均可经 `itemBox.open`（`151`）成功打开。
- `world-boss-gate-schedule-sync-20261206.test.mjs` 与 `boss-rank-services.test.mjs` 锁定 `91802` 返回空 ACK 帧。

## 未验证项和已知边界

- 原服 `DemigodDraw` 每抽附赠 `DemigodShop.shop_item` 的服务端精确单抽数值未落入客户端静态表，当前按 `Shop 502` 瓦尔基里 `10,000` 售价与 `100` 最小档梯度设为 `100/抽`（100 抽可兑换 1 个本体）；若后续取得原服抓包精确值可按新证据调整常量。
- APK 真机验收待用户完成。
