# DV1 / DP3 / DP4 / SH2 / SH3：星钻矿脉界面占位符与战令提示、命运回廊三队初始阵容与布阵无响应、命运回廊商店 534 周期版本号匹配修复

- **编号**：DV1 / DP3 / DP4 / SH2 / SH3
- **日期**：2026-12-23
- **状态**：组件测试、临时 TCP、`check:command-dispatch` 及命运一服部署验证通过；APK 真机待用户重登验收

## 复发复盘（关联 CO1：登录模块 63 单服跨服组）

- **前序记录为什么没拦住**：`CO1`（[cross-login-funopen-1066-20261206.md](cross-login-funopen-1066-20261206.md)）在修复模块 `63` `pb_cross_login` 空 `cross_infos` 时，仅硬编码了 `cross_type = 1`（荣耀排位战 `100000+serverId`）与 `cross_type = 2`（巅峰对决 `200000+serverId`），未扫描当前运行中的 `ActFrame` 活动引用的 `ActFrameType.cross_type`（如开服第 25 天开启的 `1051013` `星钻矿脉_新服_四极1期_0904新服` 对应 `ActFrameType[1052].cross_type = 7` 四极跨服）。
- **防复发加固**：`gateway.mjs` 改为在活动排期归一化后动态收集所有当前运行 `ActFrame` 活动的 `ActFrameType.cross_type > 0`（并入基础 `[1, 2]`），按 `crossType * 100000 + serverId`（`cross_type=7` 置 `stage=2`、`cross_type=9` 置 `stage=3`）自动下发单服跨服组，不提前在低开服天数伪造未开启阶段，也不遗漏任何运行中的四极/神域/战区活动；新增 TCP 登录断言锁死 `1051013` 运行期间模块 `63` 必含 `700001`。

## 现象与线上日志证据

2026-12-23 13:58–14:01（UTC `05:58:28Z`–`06:00:40Z`），命运一服（`serverDay = 26`，角色 `100001`，线上当时仍运行 `5172fd0 + 3fcaecd`、尚未发布 `main@5523219`）`/data/game/realms/1/data/events.jsonl` 精确轨迹：

1. **星钻矿脉**（`1051013`，`type=1052`，`version=11`，`refer_day=25, duration_day=4`）：
   - `05:58:30Z`（`seq 13`）与 `05:58:38Z`（`seq 16`）：客户端发 `109007`（`req_diamond_vein_act_guild_rank_info`）。
   - `05:59:35Z`（`seq 18`）：客户端进入矿区发 `109001`（`pb_diamond_vein_act_base_req`，7 字节携带 `act_id=1051013, value=mapId`），服务端忽略 `request.value` 直接返回空 `pb_diamond_vein_act_map_data`（`map_id=0`，`payloadBytes: 2`）。
   - 用户界面出现 `命能{0}/{1}` 等多处未格式化预制体占位符，且点击“战令”提示“已结束”。
2. **命运回廊**（`181028`，14 天续期周期 `2026-12-14 10:00`–`2026-12-28 10:00+08:00`）：
   - `05:59:45Z`（`seq 21`）与 `06:00:34Z`（`seq 24`）：客户端发 `104702`。
   - 点击“开始挑战”客户端提示“没有阵容数据，请先布阵”，点击“布阵”无响应且无 TCP 上行包（且线上当时尚未部署 `5523219` 的 `201/207` 回廊战斗路由）。
3. **命运回廊商店**（`Shop 534`，`ShopTable.ShopPeriod`）：
   - `06:00:36.610Z..646Z`（`seq 25, 27, 28, 30`）：客户端在 36ms 内连续发送 4 次 `1202 [534]`，服务端每次返回 `148` 字节商品列表但界面显示为空。

## 根因

1. **星钻矿脉（`DV1`）**：
   - 登录模块 `63` 缺少 `ActFrameType[1052].cross_type = 7`（四极跨服组 `700001`），客户端 `CrossMgr` 查询四极跨服组为空。
   - `minigame-act-service.mjs` 登录下发 `pb_diamond_vein_act_login` 时将 `server_data.map_list` 硬编码为空数组 `[]`（原表 `Version[11].build_type = 6` 配有 `601..617` 共 17 个浮岛矿脉及 `HighRateDraw` 盛产倍率），且 `role_data` 更新时间戳全为 `'0'`。
   - `109001`（`req_diamond_vein_act_get_map`）完全忽略请求的 `request.value`（目标 `map_id`），在玩家未入驻时返回 `map_id = 0` 的空结构，导致客户端表单读取地图配置与数据失败中断渲染，残留预制体默认占位文本（`命能{0}/{1}` 等）。
   - **关于星钻矿脉内“战令”提示“已结束”的原表核实**：原版 `ActFrameTable` 仅为早期 `refer_day=3` 双子 1 期配过 `1051002`（`type=1055`，持续 3 天至开服第 5 天结束）及 `2026-05-04` 战区 1 期 `1051032`，在 `0904新服` 批次的 `1051012`（第 11 天）与 `1051013`（第 25 天，`Version[11].permit_version = 0`）均**未配置任何配套 `NewPermitAct` 战令活动**（`type=1056` `新通行证活动_四极` 在 `ActFrameTable` 中为 0 行）。按 R1 1:1 还原基线不伪造原表不存在的战令排期。
2. **命运回廊阵容与布阵（`DP3`）**：
   - `DestinyPveFightTable` 全部关卡使用 `LineupTable.Type[159]`（`team_count=3, edit_lineup_type=2, same_with_pre=false, need_copy_when_empty=false`）。角色 `100001` 的 `play_lineups` 无 `type=159` 记录，客户端不会自动从预设复制，因此点“开始挑战”在本地直接拦截提示“没有阵容数据，请先布阵”。
   - 点击“布阵”无响应源于已安装旧 APK 本地 `DestinyPveTable.data.lua` 中 `TreasureCfg[30].end_time = 1797181200`（`2026-12-14 01:00`），`DestinyPveActMainForm` 原型 21 在 `OnOpen` 期间索引空 `show_treasure` 报错中断后续“布阵”按钮事件绑定（见 [GE1/DP1](guild-explore-destiny-20261223.md) 与 [GE2/DP2](explore-corridor-entry-20261223.md) 离线候选包 `ge-dp-20261223`）。
3. **命运回廊商店 `534`（`SH2`）**：
   - `Shop 534`（及 `501..534` 共 28 个周期商店）属于 `ShopTable.ShopPeriod`，客户端按 `pb_shop_period { period, deadline_time, act_id }` 解码 `items_groups[0].group_data_bin`，并按商品 `tid` 的周期段 `floor((tid % 1e7) / 1e5)`（`5340101001..5340116001` 均为 `period = 1`）及 `deadline_time > now` 渲染货架。
   - `shop-service.mjs` 的 `groupData()` 此前对非 `AutoRefresh/ManualRefresh/CellAutoRefresh` 商店一律返回空 `Buffer.alloc(0)`，客户端解出 `{ period: 0, deadline_time: 0, act_id: 0 }`，既不匹配 `period = 1` 又判定已过期，触发 36ms 内 4 次 `1202` 重刷并显示空货架。

## 修复范围

- `personal-server/game/gateway.mjs`：
  - 登录模块 `63` 动态汇总 `[1, 2]` 及全部当前激活 `ActFrame` 活动的 `ActFrameType.cross_type > 0`，下发对应单服跨服组（如 `1051013` → `700001`、`stage=2`）。
  - 登录阶段调用 `destinyPve.ensureLoginState(...)`。
  - `createShopService` 注入 `periodResolver`，将 `Shop 534` 绑定至当前 `corridorWindow`（`period: 1, deadlineTime: period.end, actId: period.id, cycleKey: period.start`）。
- `personal-server/game/minigame-act-service.mjs`：
  - 星钻矿脉按 `DiamondVeinActTable.Version[version].build_type` 与 `HighRateDraw` 物化完整 `server_data.map_list`（`Version[11]` 共 17 张地图 `601..617`）、真实非零时间戳与入驻角色信息。
  - 修复 `109001` 按 `request.value`（回退已入驻地图或首张合法地图）返回真实 `pb_diamond_vein_act_map_data` 并拒绝非法 `map_id`；`109002` 校验合法地图并写入 `role_list`；`109007` 联动模块 `24` 真实公会信息；`refreshStoredLogin` 同步刷新模块 `92` 与模块 `183`。
- `personal-server/game/destiny-pve-service.mjs`：
  - 新增 `ensureLoginState(seconds)`：当命运回廊处于开放期且角色尚未保存非空 `type=159` 阵容时，自动以当前预设阵容（或 `type=1` 主队）初始化 `type=159` 第 1 队，使未换新 APK 前也可直接点击“开始挑战”进入 `201/207` 回廊战斗，且绝不覆盖玩家已编辑的 `type=159` 多队阵容。
- `personal-server/game/shop-service.mjs`：
  - 为全部 `ShopPeriod` 商店实现 `pb_shop_period` 编码、复合 `shopId`（如 `5080001`）配置解析、多期货架按当前 `period` 过滤及按周期 `cycleKey` 跨日持久化限购计数。

## 验证等级

- **组件与临时 TCP 测试**：
  - 新增 `personal-server/test/diamond-vein-corridor-shop-period.test.mjs`：覆盖 `Shop 534` 14 天周期限购保持与跨期重置、多期 `Shop 502` 周期过滤、真实临时 TCP `909103` 模块 `63` `cross_id=700001`、模块 `183` `1051013` 17 张地图与盛产倍率、模块 `9` `type=159` 自动种子阵容、`109001`/`109002` 地图查询入驻及 `1202 [534]` 周期回包。
  - 既有 `minigame-act-service`、`camp-tower-destiny-pve-service`（含 300 层全通）、`guild-activity-service`、`item-shop-service`、`dup-hero-rank-shop-actshop`、`cross-login-funopen-1066` 全部通过。
  - `npm --prefix personal-server run check:command-dispatch` 通过（`unrouted: 0`）。
- **部署**：连同 `5523219`（`GE2/DP2`）一并先推送 `origin/main` 再备份并发布至命运一服（保留线上独有钩子与技能扩展文件）。
- **APK 真机**：2026-12-23 21:48 用户重登命运一服实测反馈：星钻矿脉已恢复，但**命运回廊点“开始挑战”仍提示“没有阵容数据，请先布阵”（点“布阵”仍无响应）**，且**命运回廊商店 `534` 仍为空**，触发下方 `DP4 / SH3` 复发复盘。

---

## DP4 / SH3 复发复盘（2026-12-23 21:55：三队完整非重阵容、`ShopPeriod.period = Activity.version` 与模块 14 / 63 同步）

### 1. 复发线上证据与官方抓包对照

- **命运一服实时日志 `/data/game/realms/1/data/events.jsonl`（`13:42:15Z`–`13:48:38Z`，连接 `1962eb6d-17a7-41a4-bb80-3861e9629053`，角色 `100001`）与只读库核对**：
  - `13:42:15Z` 登录时 `destinyPve.ensureLoginState` 已执行，库内 `play_lineups(role_id=100001, lineup_type=159)` 与模块 `9` 均写入了 `type=159`，但**只有 `team_id=1` 单队（6 人）**，缺少 `team_id=2` 与 `team_id=3`（对比该角色通过客户端真实保存的双队玩法 `lineup_type=103` 同时含 `team_id=1` 与 `team_id=2` 各 6 名不重复英雄）。`13:48:32Z` 用户发 `104702` 进入回廊后点击“开始挑战”，客户端本地直接拦截报“没有阵容数据，请先布阵”，未发出 `104701` 或 `201`。
  - `13:48:38.175Z` 用户点击回廊商店打开 `ShopMainForm`（`group=103, shop_id=534`），因登录模块 `14`（`ShopMgr`）未预载 `534`，客户端同一帧内触发 4 次缓存未命中 `1202 [534]`（`seq 39, 40, 42, 43`，`queueMs` 依次为 `0.09 / 11.86 / 20.85 / 29.69ms`）；服务端回包 `162` 字节（`pb_shop_period { period: 1, deadline_time: 1798423200, act_id: 181028 }`），客户端收到后货架仍渲染为空。
- **官方原服抓包铁证 `personal-server/fixtures/login-modules.seed.json` 模块 `14`（`ShopMgr`）槽 `7..13` 与模块 `92` 对照**：
  - 槽 7 `Shop 502`：商品 `5020501001`（第 4–5 位库号 `05`），`pb_shop_period = { period: 33, deadline_time: '1792962000' }` ↔ 模块 92 运行活动 `102033`（`func=102, version=33`）；
  - 槽 9 `Shop 504`：商品 `5042305001`（库号 `23`，对应 `NewHeroExclusiveShopVersion[73].shop=5040023`），`pb_shop_period = { period: 73, deadline_time: '1792962000' }` ↔ 运行活动 `77066`（`func=77, version=73`）；
  - 槽 10 `Shop 507`：商品 `5070121001..`（库号 `01`），`pb_shop_period = { period: 28, deadline_time: '1792962000' }` ↔ 运行活动 `83028`（`func=83, version=28`）；
  - 槽 11 `Shop 510`：商品 `5100205001..`（库号 `02`，对应 `ElvesExclusiveShop[22].shop=5100002`），`pb_shop_period = { period: 22, deadline_time: '1792962000' }` ↔ 运行活动 `99022`（`func=99, version=22`）；
  - 全部 7 个官方 `ShopPeriod` 实例中，`act_id` 均为 `0`（proto3 省略 tag 3）。

### 2. 上一条记录（`DP3 / SH2`）为什么没拦住

1. **`SH2` 未解码核对 `login-modules.seed.json` 模块 `14` 的真实官方 `ShopPeriod` 样本，混淆了“货架商品库号 `itemLib`”与“周期号 `pb_shop_period.period`”**：
   - `ShopTable.Main[17]`（`shop_id=534`）与 `Main[16]`（`shop_id=514`）是全表仅有的两行 `ShopPeriod` 主商城页签，且均显式配置了 `get_extra_func = DestinyPveActMgr.GetVersion` / `StockUpActMgr.GetVersion`。当 `181028` 运行时，`DestinyPveActMgr.GetVersion()` 返回 `Activity[181028].version = 4`，客户端 `ShopMainForm` 以 `extra = 4` 在 `Shop 534` 的 `items_groups` 中查找 `pb_shop_period.period == 4` 的分组。
   - 商品 `tid` 第 4–5 位（`53401xx001` 的 `01`）并非 `pb_shop_period.period`，而是服务端选货用的 `DestinyPveTable.Act[4].shop_lib % 10000`（`5340001 % 10000 = 1`）。`SH2` 不仅在 `gateway.mjs` 误传了 `period: 1, actId: 181028`，还在 `shop-service.mjs` 用 `configuredPeriods.includes(Number(custom.period))` 把 `period` 强行钳制在商品 `tid` 第 4–5 位集合 `[1]` 内，且未在登录模块 `14` 预载运行中的 `Shop 534`。
2. **`DP3` 忽略了 `LineupTable.Type[159]` 的 `fight_team_count = 3` 三队硬门槛**：
   - `LineupTable.Type[159]` 配置为 `team_count = 3, fight_team_count = 3, edit_lineup_type = 2, same_with_pre = false, need_copy_when_empty = false`，且 `DestinyPveFightTable` 全 300 层 `def_team` 均为 3 支守军。客户端开战前校验 `1..3` 三队全部非空且英雄跨队不重复；`DP3` 只种子化了 `team_id = 1` 单队，测试也只断言了 `team_list[0]` 非空，导致线上 `team_id = 2/3` 为空继续触发“没有阵容数据，请先布阵”。
3. **`DV1` 模块 `63` 跨服组扫描漏掉了 `ActivityTable.Func.cross_type`**：
   - `096f2a7` 只扫描了 `ActFrameAct -> ActFrameType.cross_type`，漏掉了传统活动 `Activity -> ActivityFunc.cross_type`（命运回廊 `181028` 对应 `ActivityFunc[181].cross_type = 11` 战区跨服组 `1100001`）。
4. **客户端主界面“布阵”按钮无响应的物理边界说明**：
   - 手机已安装的旧 APK（`2026-12-05` 包）内嵌字节码表 `DestinyPveTable.data.lua` 中 `TreasureCfg[30].end_time = 1797181200`（`2026-12-14 01:00`），`2026-12-14` 之后打开 `DestinyPveActMainForm` 会在原型 21 索引空 `show_treasure` 抛 Lua 异常，中断主界面“布阵”按钮绑定；该本地表固化在 APK 内，无法通过服务端回包热改。但 `DestinyPveFightTable` 配置 `skip_lineup = false`，只要服务端补齐合法的 3 队非重 `type = 159` 阵容，旧 APK 点击“开始挑战”即可通过校验直接进入备战/三队战斗（若需回廊主界面“布阵”按钮本身及顶部秘宝预览恢复，仍需覆盖安装 `ge-dp-20261223` 候选 APK）。

### 3. `DP4 / SH3` 修复与防复发措施

- **先补防复发测试**（`personal-server/test/diamond-vein-corridor-shop-period.test.mjs`）：
  1. 锁定 `Shop 534` 的 `pb_shop_period` 为 `{ period: 4, deadline_time: String(period.end) }`（`period` 等于 `Activity[period.id].version = 4`、`act_id` 为 `0`/省略，同时商品由 `itemLib = 5340001 % 10000 = 1` 选出全部 16 件 `5340101001..5340116001`），并新增 `Shop 504`（`period = 73, itemLib = 23`）对照官方模块 `14` 槽 `9` 抓包断言 `period` 不被 `itemLib` 错误钳制。
  2. 锁定 `909103` 登录模块 `14`（`ShopMgr`）在回廊开放期自动预载 `Shop 534`（`period = 4`、16 件商品与持久化已购次数），且模块 `63` 同时包含 `700001`（`ActFrame` `1051013` `cross_type=7`）与 `1100001`（`Activity` `181028` `ActivityFunc[181].cross_type=11`）。
  3. 锁定 `destinyPve.ensureLoginState` 在角色拥有 `>= 3` 名英雄时不仅为缺 `type = 159` 的账号生成完整 `team_id = 1, 2, 3` 三支跨队无重复英雄队伍，还能**幂等升级 `096f2a7` 遗留的仅含 `team_id = 1` 的残缺存档**（如线上 52 英雄角色自动补齐 3 队 × 6 人共 18 名不重复主力，优先复用 `type = 103` 第 2 队配置，且绝不覆盖已完整的 3 队手动阵容），并经真实 TCP `201 -> 207` 跑通 3 队回廊战斗结算。
- **服务端代码修复**：
  - `personal-server/game/shop-service.mjs`：拆分 `pb_shop_period.period`（活动 `version` / 周期 ID）与货架商品库号 `itemLib`（`floor((tid % 1e7) / 1e5)`），移除对 `custom.period` 的错误库号钳制；当 `actId === 0` 时不写非零 `act_id`，严格对齐官方模块 `14` 编码；当 `periodResolver` 标记活动未开放（`inactive: true`）时返回空 `items_groups: []`。
  - `personal-server/game/destiny-pve-service.mjs`：重写 `ensureLoginState(seconds)`，对缺失或有效非空队数 `< 3`（或跨队重复/含不存在英雄）的 `type = 159` 存档，按角色预设/主队、已有双队阵容（如 `type = 103`）及剩余高练度英雄自动补齐 `team_id = 1, 2, 3` 三支无重复英雄队伍（英雄总数 `3..7` 时动态预留名额确保 3 队均非空，`>= 18` 时满编 3×6）。
  - `personal-server/game/gateway.mjs`：
    - `createShopService` 的 `periodResolver(534)` 按 `corridorWindow` 读取 `Activity.get(period.id).version`（`4`）与 `DestinyPveTable.Act.get(version).shop_lib`（`5340001 -> itemLib = 1`），未开放时返回 `{ inactive: true }`；
    - 登录模块 `14` 在回廊开放期注入/更新 `Shop 534` 的 `pb_shop_info`（未开放时剔除）；
    - 登录模块 `63` 同时汇总 `ActFrameAct -> ActFrameType.cross_type` 与 `Activity -> ActivityFunc.cross_type`（补齐 `181028` 战区 `1100001`）。

### 4. `DP4 / SH3` 验证等级与未验证项

- **已通过验证**：
  - 组件与真实临时 TCP 测试（`test/diamond-vein-corridor-shop-period.test.mjs` 2/2）：覆盖 `Shop 534`（`period=4, itemLib=1`）与 `Shop 504`（`period=73, itemLib=23`）、模块 `14` 预载、模块 `63` `700001 + 1100001`、`type=159` 单队残缺存档升级为 3×6 跨队无重复阵容，以及 `201 -> 207` 三队回廊战斗结算。
  - 关联回归测试套（86/86）：`account-isolation`、`camp-tower-destiny-pve-service`、`cross-login-funopen-1066`、`dup-hero-rank-shop-actshop`、`item-shop-service`、`minigame-act-service` 全部通过。
  - 命令派发审计：`npm run audit:command-dispatch && npm run check:command-dispatch` 零未路由（`1407/1407`）。
  - 线上命运一服部署前副本演练与部署后健康检查：在线一致性备份、角色 `100001` 真实存档副本登录演练（`type=159` 升级 `[6,6,6]`、模块 `14` 预载 `Shop 534 period=4`、模块 `63` 含 `1100001`）、服务五端口（`18883` 仅回环）、`NRestarts=0` 与 SQLite `quick_check=ok`。
- **待用户验收 / 边界说明**：
  - APK 真机需用户**完全重登（触发 `909103`）**后验收命运回廊“开始挑战”与命运回廊商店商品展示；旧 APK 回廊主界面“布阵”按钮本身受本地固化 `DestinyPveTable.data.lua` 影响，如需主界面直接点击“布阵”需安装离线候选包 `ge-dp-20261223`。
