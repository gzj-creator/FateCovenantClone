# DV1 / DP3 / SH2：星钻矿脉界面占位符与战令提示、命运回廊缺初始阵容与布阵无响应、命运回廊商店 534 空白修复

- **编号**：DV1 / DP3 / SH2
- **日期**：2026-12-23
- **状态**：组件测试、临时 TCP、`check:command-dispatch` 及命运一服部署通过；APK 真机待用户重登验收（回廊主界面布阵按钮另需更新含 `TreasureCfg[30].end_time=0` 补丁的候选 APK）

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
- **APK 真机**：待用户重新登录命运一服验收；命运回廊主界面“布阵”按钮完整交互另需安装已生成的 `ge-dp-20261223` 离线候选 APK（修复客户端本地表 `TreasureCfg[30].end_time`）。
