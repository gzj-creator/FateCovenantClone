# SC1 / SM1 / HM1：妖灵庭院种植配置出错、妖灵集市无限刷新及家园全量排查修复（2026-12-06）

## 现象与触发

用户反馈：“作物种植显示配置出错，妖灵集市进入就一直刷新，然后整个家园活动排查一下还有没有其他bug”。

一服实时日志 `events.jsonl`（`2026-12-05T15:48:52Z–15:49:48Z`）记录到两处直接故障：
1. **作物种植报错**：`type=105001, seq=10, payloadHead="CgUQoQYIAQ=="`（`plant_list: [{ id: 1, tree_tid: 801 }]`）被服务端拒绝：`minigame_rejected code=5, message="Spirit courtyard crop is not configured: 801"`（客户端弹出“配置出错”）。
2. **妖灵集市无限刷新**：进入妖灵集市后客户端每秒向 `type=1202` 连续发送数十次 `ordinary: [301]`（`seq=163..202+`，间隔约 150ms），页面不停刷新。

## 证据路径

- 实时日志与数据库：命运一服 `events.jsonl` 与 `/data/game/realms/1/data/game.local-only.sqlite`（只读核对）。
- 协议与表资产：
  - `personal-server/assets/protobuf/shop.db.proto.bin`（`pb_shop_manual_refresh`、`pb_shop_cell_auto_refresh`）
  - `personal-server/assets/protobuf/spirit_courtyard.db.proto.bin`（`pb_spirit_courtyard_land.crop_tid` 注释明确标明《妖灵庭院作物产出表》）
  - `personal-server/assets/protobuf/homeland.db.proto.bin`（`pb_homeland_depot`）
  - `personal-server/assets/tables/ShopTable.data.lua.json.gz`（`ManualRefresh`、`ManualRefreshSetting`、`CellLib`、`CellAutoRefresh`、`CellRefresh`）
  - `personal-server/assets/tables/SpiritCourtyardTable.data.lua.json.gz`、`HomelandTable.data.lua.json.gz`
- 客户端 LuaJIT 字节码反汇编：
  - `14300640618469607000-ShopManualRefresh.lua.bin`（proto 4/7/16/18/19/22/24）
  - `5221289698481004000-ShopCellAutoRefresh.lua.bin`（proto 6/13/16/19）
  - `8120513227041933000-SpiritCourtyardShopForm.lua.bin`（商店 `301`、`413`、`415`）
  - `10811066593658943000-SpiritCourtyardCropObj.lua.bin`、`3686864408007507000-SpiritCourtyardLandObj.lua.bin`
  - `16213812617589710000-SpiritCourtyardIntimacyTaskNode.lua.bin`、`1176217873448778200-SpiritCourtyardComposeForm.lua.bin`
  - `10691341213809865000-SpiritCourtyardUtil.lua.bin`、`2302740857737892000-HomelandMgr.lua.bin`

## 根因

### 一、妖灵集市（Shop 301 / 413 / 415，SM1）
1. **Shop 301 无限触发 `1202`**：`Shop 301` 是 `ManualRefresh` 商店（`version=1762117200`, `auto_refresh_time=28800`, `free_refresh_time=86400`, `max_free_refresh_count=1`, `max_pay_count=5`, `refresh_currency=101500`），但 `config/game-tables.mjs` 从未加载 `ManualRefresh`/`ManualRefreshSetting`/`CellLib`。`shop-service.mjs` 返回 `version=0` 与空 `group_data_bin`，客户端 `ShopManualRefresh._InitData` 解出 `lastAutoRefreshTime=0`，`_CalcAutoRefresh` 判定 `0 + 28800 <= NowSec()` 立即调用 `_AutoRefresh → ShopMgr.QueryShops({301})` 形成死循环。
2. **Shop 301 `1208` 手动刷新不可用 & `1201` 购买格位校验失败**：`refreshShop` 仅允许 `ShopAutoRefresh`，直接以 `code=5` 拒绝 `301`；`resolveRequest` 用全量 80 行 `ShopItem` 排序下标校验 `cell_index`，对 `Shop 301` 按 `CellLib` 随机抽取的 24 格货架必然错位报 `code=1`。
3. **妖灵集市其余两页签 `Shop 413` / `Shop 415` 缺 `CellAutoRefresh` 配置**：同在 `SpiritCourtyardShopForm` 内的 `413`（`version=1673852400`）与 `415`（`version=1782766800`）属于 `ShopCellAutoRefresh`，此前同样未加载 `CellAutoRefresh`/`CellRefresh`，导致 `version=0` 与空 `pb_shop_cell_auto_refresh`。

### 二、妖灵庭院（`PLAY-SPIRITCOURTYARD` 105001–105016 / 登录模块 553，SC1）
4. **`105001` / `105011` 查错表**：客户端发送的 `tree_tid=801` 是 `CropOutput.tid`（普通 `101..805`、灵田 `10000..10009`），代码却查 `t.spirit.Crop`（`1..8, 1000..1009`），必报 `code=5`；且未校验土地/作物 `type` 匹配与扣除灵田种子 `crop.consume`。
5. **`105002` 收获逻辑与原版不符**：未读客户端传入的 ETF 地块 ID 列表；普通田（`type=1`）本应按 `output_interval=3600s`（上限 `total_duration=28800s`）结算产出并**保持种植不清空**，且每次产出须抽 `CropOutFruitLib` 果实（`20014100..20074100`）并填充 `show_res`，旧代码却强等 8 小时并清零 `crop_tid`、漏发果实与 `show_res`。
6. **`105003` 开垦忽略目标地块且不扣材**：忽略 ETF 地块参数，也未扣除 `Land.cost`/`cost_num`（如 `41002 × 5`）。
7. **`105004` 移除假设标量**：客户端发送 ETF 列表 `[id, ...]`，`Number(request.value)` 仅兼容单值。
8. **`105005` / `105006` 委托初始为空且刷新漏回 `res`**：新号 `entrusts` 为空（应按 `EntrustQuality` 生成初始 4 单）；`spiritRole` 漏填 `entrust_update_times`、`day_update_time` 等字段；`105006` 扣钻后返回空 `res`。
9. **`105010` 灵物合成公式错误**：把 `FruitMerge.level`（目标阶 `maxStage + 1`）当成投入道具数量，且忽略 `ItemStage`、`Crop.rage`、`MergeNumAddW` 与 `FruitMergeLib`，响应 `res` 漏扣投入变更。
10. **`105014` 亲密度任务彻底错误**：把 `row.add_value`（亲密度经验如 `100`）当道具 TID 发奖直接崩 `code=5`；用 `state.intimacy >= target_count` 代替 `TaskType` 真实进度；`is_get_task_rewards` 用 LSB-first 且按 `rows.length=131` 截断，而客户端 `Core.BitBlock:Get(tid)` 为 MSB-first 且 `IntimacyTask` 最大 `tid=520`。
11. **`105016` 加速道具时间单位错位**：普通田加速 `819002`（`value=1`）含义为 `1 × output_interval`（3600 秒），旧代码只减 1 秒且 `res` 返回空变更。

### 三、常驻家园（`PLAY-HOMELAND` 110904–110913，HM1）
12. **`homelandDepot` 与每日任务联动缺失**：`refresh_time` 恒为 `0`、`house_list` 恒为空（打扫状态与房间家具坐标丢失）；`110912` 打扫房间未累计当日打扫次数导致 `110904` 任务 1（`task_type=1307`）无法达标；`taskProgress` 未向 `currentTaskProgress` 传递 `ctx.db` 且未兼容 `IntimacyTask` 的 `type`/`target_count` 字段名。

## 修复内容与影响范围

- `personal-server/config/game-tables.mjs`：加载 `ShopManualRefresh`、`ShopManualRefreshSetting`、`ShopCellLib`、`ShopCellAutoRefresh`、`ShopCellRefresh`。
- `personal-server/game/shop-service.mjs`：
  - 完整实现 `ManualRefresh`（`Shop 301`）：`version`、`pb_shop_manual_refresh`、北京 05:00 对齐的 8h 自动刷新槽、`free_refresh_time=86400` 免费次数恢复、按 `ShopCellLib` 抽取 24 格货架、`1208` 免费与阶梯付费刷新（`101500`）及刷新清零本轮货架限购、`1201` 对持久货架按 `shop_cells` 校验 `cell_index`。
  - 完整实现 `CellAutoRefresh`（`Shop 413`、`415` 及全部 `402..415`）：返回配置 `version` 与按 `ShopCellRefresh.refresh_type`（永久/日/周/月）计算的 `pb_shop_cell_auto_refresh`。
- `personal-server/game/minigame-act-service.mjs`：
  - `PLAY-SPIRITCOURTYARD`：初始开放普通田 `1` 与灵田 `13` 并持久化生成初始 4 个委托；全量修复 `105001/105002/105003/105004/105006/105010/105011/105014/105016` 及模块 `553` 字段与 MSB-first `BitBlock`。
  - `PLAY-HOMELAND`：补齐 `house_list`、`refresh_time`、跨日重置与 `110912 → 110904` 打扫/拜访任务计数；`taskProgress` 透传 `ctx.db` 并兼容 `type`/`target_count`。

## 验证等级

- **组件测试（本地 + 远端 Linux）**：通过。本地 `item-shop-service.test.mjs` + `minigame-act-service.test.mjs` + `exploration-act-service.test.mjs` **72/72** 通过；远端 Linux 加 `dup-hero-rank-shop-actshop.test.mjs` **77/77** 通过；`npm run check:command-dispatch` 通过（`unrouted: 0`）。
- **临时 TCP 测试**：通过。覆盖真实握手 + `909103` 模块 `553` + `1202 [301, 413, 415]` + `1208 [301]` + `105001 (id=1, tree_tid=801)`。
- **线上角色 1 存档副本演练**：通过。基于 `/data/game/backups/homeland-spirit-20261206-002434/game.local-only.sqlite` 副本在远端执行真实角色 1 登录（模块 553 返回地块 `[1, 13]` 与 4 委托）、`1202 [301, 413, 415]`（`version=1762117200`、24 格、`last_auto_refresh_time + 28800 > nowSec`）、`1208` 免费刷新、`105001` 种植 `801`、`105014` 领每日亲密度任务升至 2 级全部通过。
- **命运一服部署**：已上线。备份于 `/data/game/backups/homeland-spirit-20261206-002434/`；已替换 `/data/game/realms/1/release/` 的 `config/game-tables.mjs`、`game/shop-service.mjs`、`game/minigame-act-service.mjs`（保留 `activity-calendar.json` 与 `public-server.json`），重启 `fate-covenant-realm-1@data-game.service`（`MainPID=1297776`, `active/running`），五端口 `18880/18881/18882/18883/19090` 正常监听，SQLite `PRAGMA quick_check = ok`。
- **APK 真机验收**：待用户真机进家园、妖灵庭院种植与妖灵集市确认。

## 防复发措施

1. `test/item-shop-service.test.mjs` 新增 Shop `301` 完整生命周期测试（`version`、`pb_shop_manual_refresh` 防死循环不变量 `last_auto_refresh_time + 28800 > nowSec`、`1201` 货架格位购买、`1208` 免费+5档付费+上限+跨8h自动刷新+跨24h恢复）及 `413/415` `pb_shop_cell_auto_refresh` 校验与真实 TCP 端到端测试。
2. `test/minigame-act-service.test.mjs` 新增妖灵庭院 `105001/105002/105003/105004/105006/105010/105011/105014/105016` 与常驻家园 `110912/110904/110911` 回归测试，固定 `CropOutput.tid=801`、普通田持续种植、果实产出、MSB-first BitBlock、加速道具 3600s/43200s 倍率与 `homelandDepot.house_list`/`refresh_time`。

## 未验证项与已知边界

- 妖灵庭院跨玩家/公会协作与盛宴接口（`105008`、`105009`、`105015`）仍因单角色模式无公会宴会数据保持明确拒绝（`code=5`）。
- 亲密度任务中 `type=8104`（名人堂 `progress_fun=241`）在未接入名人堂计数前安全返回 `0`（拒绝 `311` 不再报 `code=5`）。
- APK 真机界面展示与交互手感待用户实测反馈。
