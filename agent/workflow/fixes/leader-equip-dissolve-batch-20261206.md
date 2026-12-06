# LE2：圣装分解（98404）显示服务器参数出错与返还材料缺失（2026-12-06）

## 现象与触发

- **用户反馈**：圣装分解显示服务器参数出错。
- **线上真实请求**（命运一服 `/data/game/realms/1/data/events.jsonl`）：
  - `2026-12-06T11:51:43.928Z`、`type=98404`、`seq=216`、`bytes=57` → `errCode=1`：`Invalid leader equipment uid`。
  - `2026-12-06T11:52:04.982Z`（`seq=217`）、`11:52:10.482Z`（`seq=219`）同报错。

## 证据路径

- 服务端事件日志：`/data/game/realms/1/data/events.jsonl`
- 客户端 Lua 字节码：
  - `analysis/scratchpad/time-temple-20261108/project/9857105563871693000-LeaderEquipCmd.lua.bin`（`p3` `req_leader_equip_dissolve` 经 `EncodeErl` 发送）
  - `analysis/scratchpad/time-temple-20261108/project/1439152918992266800-LeaderEquipDissolveForm.lua.bin`（`p13` 遍历 `_selectMap` 组装 UID 列表传给 `LeaderEquipDissolveMgr.ReqDissolve`；`p4`/`p14` 读取 `LeaderEquipTable.DismissConst[1].dis_item` 与单件返还量）
- 表资产：`docs/gameplay-operations/rules/tables/LeaderEquipTable.json`（`DismissConst[1].dis_item=514002`、`Star[grade*100000+quality*1000+star].dismiss_num`、`Intensify[tid*1000+intensify_level].dismiss_num`）。

## 根因

1. `personal-server/game/leader-equip-develop-service.mjs` 的 `98404`（`dissolve`）仅用 `int64(input)` 解析单个 UID，未支持客户端 `LeaderEquipDissolveForm` 发送的批量 UID 数组（ETF 列表），导致一次选择多件圣装分解时触发 `code=1 Invalid leader equipment uid`。
2. `98404` 原实现写死返回空资源变更（`resourceChange([])`），未按 `LeaderEquipTable.DismissConst`、`Star` 与 `Intensify` 返还 `514002` 材料。

## 修复内容与影响范围

- `personal-server/config/hero-tables.mjs`：`readLeaderEquipTables` 增加加载 `Star` 与 `DismissConst` 两张子表。
- `personal-server/game/leader-equip-develop-service.mjs`：
  - `98404` 支持单 UID、平面数组 `[u1, u2, ...]` 与嵌套数组 `[[u1, u2, ...]]`，校验非空、无重复且全部存在于模块 `175` `equip_list` 后原子删除。
  - 按 `DismissConst[1].dis_item`（`514002`）、`Star[grade*100000+quality*1000+star].dismiss_num` + `Intensify[tid*1000+intensify_level].dismiss_num` 累计计算返还量，经 `grantResources(..., { codec })` 发奖并在 `pb_res_to_client` 中返回。
- `personal-server/test/leader-equip-dissolve.test.mjs`：新增批量/单件分解、精确返还、原子回滚与真实 TCP `909103→98404` 回归。

## 验证等级

- **组件测试**：`leader-equip-dissolve.test.mjs`、`leader-equip-attributes-and-open.test.mjs`、`leader-equip-service.test.mjs` 合计 13/13 通过。
- **临时 TCP**：已通过真实网关 `909103 → 98404 (ETF [11, 12])`，验证返回 `514002×150` 及模块 `175` 持久化。
- **部署**：合入 `origin/main` 后部署命运一服并完成重启前冒烟、重启、五端口与 SQLite `integrity_check` 验证。
- **APK 真机**：待用户在隔离客户端中实测批量圣装分解与材料到账。

## 防复发措施

- `leader-equip-dissolve.test.mjs` 锁定批量 ETF 列表、重复/空/部分缺失原子回滚、`Star + Intensify` 返还公式与真实 TCP 持久化。

## 未验证项与已知边界

- `98407`（自动分解品质配置 `ReqSaveQualityDissolve`）本次未改，保留既有实现。
