# 背包一键开启提示配置出错与全量道具支持审计（IB1）

更新时间：2026-12-06（Asia/Shanghai）。分支：`fix/item-box-full-support-20261206`。

## 现象与触发

- 玩家点击背包一键开启（`159 req_one_key_use_item`）提示“配置出错了”。
- 命运一服实时日志 `/data/game/realms/1/data/events.jsonl` 记录：
  - `2026-12-06T05:44:13.861Z` / `05:44:15.088Z` / `05:44:41.489Z` `type=159 errCode=5` → `item_box_rejected: message="Box draw award list is empty"`。

## 证据路径

- 实时只读数据库：`/data/game/realms/1/data/game.local-only.sqlite` 角色 1 背包持有 `1581200`（随机 SSR 冒险者碎片 × 70，`Random_Box.draw_lib=401`，`use_style=1`，`batch_use_num=60`）、`11200`（整卡自选 × 2）、`1221200`（整卡自选 × 12）。
- 客户端 Lua 字节码：`ItemBoxUseNewForm.lua.bin`（proto 12/13）证明 `use_style == RANDOM_EXCHANGE_USE(1)` 时客户端按 `batch_use_num` 倍数传入消耗数量（例如 `60`），服务端应消耗 `num` 个碎片并抽取 `num / batch_use_num` 次。
- 全表审计（`ItemTable.Item` 4,171 行、`Designated_Box` 63、`OptionalBox` 344、`OptionalSuitBox` 8、`Random_Box` 146、`DrawGroup` 820）：
  1. 64 个 `Random_Box` 指向客户端 `DrawTable` 中被剥离 `lib_range: []` 的服务端随机组（如 `101/102/103` SSR/SR/R 英雄、`151..154` 阵营 SSR 英雄、`104..106` 英雄碎片、`201..203/3003..3005` 圣物、`601..603` 秘宝、`34001..34004` 珍品原石、`47003..47004` 圣器、`611/621` 半神/钻品）；
  2. 20 个 `OptionalBox`（如 `11200/21200/31200/1221200`）与 1 个 `Designated_Box`（`401200`）的奖励为英雄整卡，原 `item-box-service.mjs` 校验 `!tables.Item.has(rewardTid)` 且向 `grantResources` 传 `tables` 而非 `grantTables`（缺 `Hero` 表与 `codec`）；
  3. 6 类出现在宝箱奖励中的可计数道具（`17:TreasureChip`、`15:PetEquip`、`4400:Furniture`、`4300:SourcePoint`、`3600:ItemBase`、`3700:ItemBase`）以及其余可计数 `ItemBase`/`Embryo`/`ItemWarRune`/`ItemLottery`/`ItemTimeBox` 未登记在 `resources.mjs` 的 `ITEM_GROUP_HANDLERS`。

## 根因

1. `item-box-service.mjs` 的 `roll()` 在 `DrawGroup.lib_range` 为空时直接抛 `Box draw award list is empty`；`open()` 未按 `use_style=1 && batch_use_num>0` 折算抽取次数；`optionalRule`/`designatedRule`/`roll` 拒绝英雄整卡，且调用 `grantResources` 未传 `grantTables` 与 `codec`。
2. `resources.mjs` 的 `ITEM_GROUP_HANDLERS` 缺少 `17:TreasureChip`、`15:PetEquip`、`4400:Furniture`、`4300:SourcePoint`、`3600/3700:ItemBase` 等可计数道具族映射。

## 修复内容与影响范围

- `personal-server/game/resources.mjs`：在 `ITEM_GROUP_HANDLERS` 补齐全部可计数道具族（`11:Embryo`、`11:EmbryoChip`、`15:PetEquip`、`16:ItemWarRune`、`17:TreasureChip`、`23:ItemTimeBox`、`1600/2000/2300/2500/2900/3500/3600/3700/3800/3900/4500:ItemBase`、`3100:TreasureHuntItem`、`3400:ItemLottery`、`4300:SourcePoint`、`4400:Furniture`）。
- `personal-server/game/item-box-service.mjs`：
  - 新增 `resolveStrippedGroupRanges(groupId)`，为客户端剥离 `lib_range` 的随机池组按静态表构建确定池（英雄池复用 `buildRecruitPoolCatalog(heroTables)` 标准池）；
  - `open()` 按 `use_style === 1 && batch_use_num > 0` 校验倍数并折算抽取次数；
  - `optionalRule`/`designatedRule`/`roll` 支持英雄整卡奖励，`open`/`openSelected`/`openSuitBox` 统一传 `grantTables` 与 `{ db, codec }`。

## 全量道具排查结论

- `Designated_Box`：**63 / 63（100%）** 全部支持；
- `OptionalBox`：**344 / 344（100%）** 全部支持；
- `OptionalSuitBox`：**8 / 8（100%）** 全部支持；
- `ItemTable.Item`：**3,946 / 4,171** 已可由 `grantResources` 发放；剩余 225 项为独立装备模块物件（`3:Equip` 80 件、`18:LeaderEquip` 144 件，均不作为宝箱直接产出）及 1 个空图标占位项 `1150000`；
- `Random_Box`：**138 / 146** 已支持；剩余 8 项为 4 个 `draw_lib=0` 的纹章占位箱（`861200..891200`）和 4 个无静态池映射的剥离组（`581200/591200/1491200/2231200`）。

## 验证等级

- 组件与临时 TCP：`item-box-service.test.mjs` 与 `gameplay-gateway.test.mjs` 23/23 通过（含 `1581200` 60 碎片合成、非倍数拒绝、`11200`/`401200` 英雄箱、`1931200`/`2331200` 与全量 63/344/8 宝箱不变量断言）。
- 线上部署：见命运一服 `/data/game/realms/1/release` 备份、补丁与重启验证。
- APK 真机：待用户在背包点击一键开启确认。

## 防复发措施

- `personal-server/test/item-box-service.test.mjs` 新增全量不变量断言：每次测试自动遍历全部 `Designated_Box`（63）、`OptionalBox`（344）、`OptionalSuitBox`（8），确保任意一项失去 `rewardHandlerFor` 都会立即失败。

## 2026-12-06 14:25 复发复盘（一键开启仍提示“服务器参数出错”）

- **现象与真实日志**：
  - 用户点击背包一键开启，客户端提示“服务器参数出错”（`errCode: 1`）。
  - `/data/game/realms/1/data/events.jsonl`（`2026-12-06T06:24:42Z`–`06:25:44Z`，`type: 159`，seq 21/24/25）记录：`item_box_rejected: code=1, message="Box use count must be a multiple of 60"`。
  - 只读数据库角色 1 持有 `1581200` 数量为 **70**。
- **上一条记录为何没拦住**：
  - IB1 仅核对了单次使用弹窗 `ItemBoxUseNewForm.lua.bin`（传入 `batch_use_num` 倍数 `60`），未检查一键开启逻辑 `BagpackOneKeyUtils.lua.bin` 的 `JudgeRandomBox(tid)`（proto 0）：客户端仅校验 `num >= boxCfg.batch_use_num` 后直接返回**原始持有数量 `num`（`70`）**发给 `159`，没有先向下取整。
  - 之前的测试 `item-box-service.test.mjs` 虽然给背包加了 70 个，却手工传 `num: 60` 而不是真实一键开启发送的 `num: 70`，导致漏网。
- **修复与防复发**：
  - `personal-server/game/item-box-service.mjs`：对 `batchUseNum > 1` 的随机箱，不再拒绝非倍数请求，改为 `rolls = Math.floor(request.num / batchUnit)`；若 `rolls <= 0` 拒绝（`code 1`），否则实际扣除 `consumeCount = rolls * batchUnit`（如传 `70` 扣 `60`、保留 `10` 余数在背包）并抽取 `rolls` 次。
  - `personal-server/test/item-box-service.test.mjs`：将 `1581200` 回归断言改为传入真实一键开启载荷 `num: 70`，断言 `diff_num === '-60'`、`new_num === '10'` 且抽出 1 次，同时保留 `num: 1 / 59` 拒绝断言。
  - 验证：`node --test test/item-box-service.test.mjs` 13/13 通过；合入 `main` 并部署命运一服；APK 真机待用户实测。
