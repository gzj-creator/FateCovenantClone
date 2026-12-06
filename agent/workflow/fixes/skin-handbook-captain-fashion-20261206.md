# 装扮图鉴团长点亮收集度不变（SKH1）

更新时间：2026-12-06（Asia/Shanghai）。分支：`fix/skin-handbook-captain-20261206`。

## 现象与触发

- 用户在装扮图鉴切换到团长页签点击点亮已拥有的团长时装（id=11，`SkinHandbookShow.tid=36`），收集度与点亮状态均不变。
- 命运一服实时日志 `/data/game/realms/1/data/events.jsonl` 记录：
  - `2026-12-06T02:02:05.095Z` `type=76007 seq=10 bytes=3` → `role_support_command_committed`
  - `2026-12-06T02:02:12.881Z` `type=76007 seq=13 bytes=3` → `role_support_command_committed`

## 证据路径

- 实时只读数据库：`/data/game/realms/1/data/game.local-only.sqlite`
  - `role_skin_handbook` 仅含 `handbook_id=11`（英雄皮肤 `170112`）；
  - 模块 110 `pb_fashion_data` 为 `{ cur_id: 11, state: "ABA=", info_list: [{ id: 11, lv: 1 }] }`；
  - 模块 65 槽 1 (`m65[1]`) 为 `0` 字节，重登后客户端读到的 `pb_skin_handbook` 为空。
- 协议定义：`personal-server/assets/protobuf/skin.db.proto.bin`（`pb_skin_handbook.skin_list` 存 `SkinHandbookShow.tid`，`pb_skin_handbook.score` 为 `英雄皮肤评分 + 团长时装评分`）。
- 客户端 Lua 与表资产：`SkinHandBookMgr.lua.bin`（同时读取 `point_skin`/`SkinTable.Skin` 与 `point_role`/`FashionTable.Fashion`）、`SkinHandbookShow`（86 条 `point_skin > 0` + 20 条 `point_role > 0`）、`FashionTable.data.lua.bin`（24 行 `Fashion` 均含 `score` 字段，其中 `tid=11` 为 `360`）。

## 根因

1. `personal-server/game/skin-service.mjs` 的 `handbook()` 仅过滤 `SkinHandbookShow.point_skin > 0`，完全忽略了 `point_role > 0` 的 20 条团长装扮图鉴，且未读取模块 110（`pb_fashion_data`）中的团长时装所有权。
2. `handbook()` 计算 `score` 时仅累加英雄皮肤评分，未累加 `FashionTable.Fashion.score`，也未将 `pb_skin_handbook` 同步写回模块 65 槽 1（`m65[1]`）。
3. `76007` 未读取请求中的 ETF `handbook_id` 参数，点击单个团长图鉴点亮时不会写入 `role_skin_handbook`。

## 修复内容与影响范围

- `personal-server/assets/tables/FashionTable.data.lua.json.gz`：从原包 `13432824254606758000-FashionTable.data.lua.bin` 导出完整 `Fashion`/`Lv`/`Show` 表（24 行 `Fashion` 含 `score`）。
- `personal-server/config/game-tables.mjs`：加载 `Fashion`、`FashionLv`、`FashionShow`。
- `personal-server/game/skin-service.mjs`：
  - 新增 `ownedFashions(model)` 读取模块 110 `pb_fashion_data`（`cur_id`、`info_list`、`state` 位图）；
  - `76007` 支持单个 `handbook_id`（校验所有权后点亮）与空参批量点亮，同时覆盖 `point_skin` 与 `point_role`；
  - `score` 累加英雄皮肤评分与团长时装 `Fashion.score`；
  - `syncModuleSkinHandbook` 将 `pb_skin_handbook` 写回模块 65 槽 1，保证重登一致。

## 验证等级

- 组件与持久库重开：`personal-server/test/block-j-role-support.test.mjs` 16/16 通过（含新增团长时装 `11 → handbook_id=36` 点亮、`+360` 评分、未拥有拒 `420`、模块 65 槽 1 与重开库持久化断言）。
- 线上部署：见命运一服 `/data/game/realms/1/release` 备份、同步、语法校验与重启验证。
- APK 真机：待用户进入装扮图鉴团长页签点击点亮确认。

## 防复发措施

- `block-j-role-support.test.mjs` 新增 `skin handbook activates captain fashions from module 110, adds FashionTable score, and syncs module 65 slot 1`，钉住 `point_role` 点亮、`Fashion.score` 累加、未拥有拒绝 `420`、模块 65 槽 1 写回与重开库持久化。

## 未验证项与边界

- 装扮图鉴点亮后的团长/全队属性战力加成（`SkinHandbookAttr`）接入战斗属性不在本轮范围。
- 真机界面点亮后的收集度与红点刷新待用户验收。

## 2026-12-06 18:21 复发复盘（每次登录上号装扮图鉴都要重新点亮）

- **现象与真实证据**：
  - 用户反馈每次重新登录，装扮图鉴都要重新点亮。
  - 线上数据库角色 1 的模块 `65` 有 3 个槽位：`slot 0`（8 字节）、`slot 1`（`pb_skin_handbook: { skin_list: [11, 27, 36], score: 900 }`）、`slot 2`（**0 字节为空**）。
  - 反汇编 `4497159346882619400-SkinMgr.lua.bin` proto 0 (`LoginParse`) 确认模块 `65` 三槽顺序（Lua 1-based）：
    - `moduleData[1]`（JS `value[0]`）→ `pb_skin_info`
    - `moduleData[2]`（JS `value[1]`）→ `pb_skin_exchange`
    - `moduleData[3]`（JS `value[2]`）→ `pb_skin_handbook` → `SkinHandBookMgr.SetParseData(...)`
- **上一条记录为何没拦住**：
  - SKH1 未反汇编 `SkinMgr.LoginParse` 核实模块 `65` 的槽位下标，误把 `pb_skin_handbook` 写进 JS `value[1]`（对应 `pb_skin_exchange`），并把测试也写成了断言 `value[1]`，导致每次登录 `SkinMgr.LoginParse` 读 `value[2]` 都是空的。
- **修复与防复发**：
  - `personal-server/game/skin-service.mjs`：`syncModuleSkinHandbook` 改为写入 `module.value[2]`（不足 3 槽自动补齐空 `serializedBinary`）。
  - `personal-server/test/block-j-role-support.test.mjs`：断言改查 `m65.value[2]`。
  - 线上同步修复角色 1 的 `login_modules` 模块 `65`：将已点亮的 `[11, 27, 36], score: 900` 移入 `slot 2` 并将 `slot 1` 恢复为空，重登即可直接保留点亮状态。
