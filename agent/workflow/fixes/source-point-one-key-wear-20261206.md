# SP2 源点一键穿戴报错「服务器参数出错」（110101 空槽 0 与 110102 实时同步）

日期：2026-12-06（Asia/Shanghai）

分支/worktree：`fix/source-point-wear-20261206`（`.worktree/fix-source-point-wear-20261206`）

基线提交：`341f069`

状态：组件与临时 TCP 通过，合入 `main` 后立即部署命运一服，APK 真机待验收

## 现象与触发

- **用户反馈**：「源点，一键穿戴显示橘屋（服务器）参数出错」。
- **线上真实请求（命运一服 `/data/game/realms/1/data/events.jsonl`）**：
  - 时间：`2026-12-06T10:26:40.325Z`（`seq=18`）、`10:26:41.666Z`（`seq=19`）、`10:27:53.745Z`（`seq=10`）。
  - 请求：`type: 110101`（`req_source_point_change`），15 字节载荷 `payloadHead: "Cg0KBgEAAAAAABDJ0LMC"`（hex `0a0d0a0601000000000010c9d0b302`）。
  - 解码结果：`pb_source_point_change_req = { change_list: [{ hero_uid: "5040201", changes: ["1", "0", "0", "0", "0", "0"] }] }`。
  - 旧响应：`errCode: 1`，日志 `minigame_rejected: {"code":1,"message":"Invalid source point uid"}`。

## 证据

- 线上只读 SQLite：`/data/game/realms/1/data/game.local-only.sqlite` 表 `minigame_act_state`（`role_id=1, act_key='source_point:1'`）：`{"source_point_list":[{"tid":100364300,"uid":"1"}],"max_uid":"1","hero_task_claims":[701]}`。
- 客户端 Lua 字节码与表资产：
  - `analysis/scratchpad/time-temple-20261108/project/9655153002698842000-SourcePointWearLogic.lua.bin`：`WearOne`（proto 4）、`UnWear`（proto 5）、`OneKeyWear`（proto 7）、`OneKeyUnWear`（proto 8）均构造长度为 `SourcePointTable.SlotCount()`（6）的按位槽位数组 `changes[1..6]`，空槽填 `0`，一键卸下发 `[0,0,0,0,0,0]`。
  - `analysis/scratchpad/time-temple-20261108/project/2100712981957541600-SourcePointRes.lua.bin`：`RebuildEquipMap`（proto 1）遍历 `hero:GetSourcePointIds()` 忽略 `<= 0` 的空槽；`ResChange`（proto 2）以 `change.new_num == 0` 触发按 `new_bin`（`pb_source_point`）中 `uid` 移除旧源点实例，以 `new_num != 0` 创建新源点实例。
  - `personal-server/assets/tables/SourcePointTable.data.lua.json.gz`：`Slot` 共 6 槽（`1..6`），`SourcePoint.repel` 定义同英雄互斥源点对（如 `100404300`/`100414300`）。

## 根因

1. **`110101` 将空槽 `"0"` 误判为非法 UID**：
   - `personal-server/game/minigame-act-service.mjs` 的 `110101` 对 `entry.changes` 逐项调用 `int64(value, 'source point uid', { min: 1n })`，遇到客户端固定 6 槽数组中的空槽 `"0"` 立即抛出 `GameError(1, 'Invalid source point uid')`。
2. **`sourcePointRemoveFromHeroes` 与 `sourcePointChangeList` 同根因缺口**：
   - 两处同样对 `hero.source_point_list` 调用 `{ min: 1n }`，导致任何英雄已存有 `"0"` 空槽后，跨英雄换装或 `110102` 升华合成也会报 `Invalid source point uid`；且 `sourcePointRemoveFromHeroes` 使用 `.filter()` 直接删元素，会把后方槽位左移错位，而非在原槽位置 `"0"`。
3. **`110102` 升华合成未在 `res.changes` 同步消耗与新建的 `pb_source_point` 实例**：
   - `110102` 仅返回材料消耗 `spent`，未按 `SourcePointRes:ResChange` 契约补发被消耗实例（`new_num: '0', diff_num: '-1', new_bin`）与新升华实例（`new_num: String(newCount), diff_num: '1', new_bin`）。
4. **同步保留线上已生效的 `SP1` 修复**：
   - `origin/main` 尚未包含线上已部署的 `SP1`（`sourcePointTaskBytes` 原始 `Core.BitBlock` 字节、`syncSourcePointModule` 同步模块 `559`、`110103` 下发 `pb_source_point` `new_bin` 与登录同步），本轮一并纳入，防止覆盖线上热修。

## 修复

- `personal-server/game/minigame-act-service.mjs`：
  - `110101`：`entry.changes` 改为 `int64(value, 'source point uid', { min: 0n })` 允许空槽 `"0"`，校验槽位数 `<= SlotCount`（6）；对非零 `uid` 校验归属、跨请求唯一、同英雄不重复 `tid` 与不违反 `repel` 互斥；保存完整按位数组到 `hero.source_point_list` 并同步模块 `559`。
  - `sourcePointRemoveFromHeroes` 与 `sourcePointChangeList`：改用 `{ min: 0n }`；移除源点时在原槽位置 `"0"`（仅当全部槽位均归零时规整为 `[]`），保证其他槽位索引绝不左移。
  - `110102`：在 `res.changes` 补齐每个被消耗源点实例（`new_num: '0', diff_num: '-1', new_bin`）与新建高阶实例（`new_num`, `diff_num: '1'`, `new_bin`）的 `pb_source_point` 变更。
  - 完整合入并保留 `SP1`（原始 `Core.BitBlock`、`syncSourcePointModule` 含 `max_uid`、`110103` `new_bin`、登录同步模块 `559`）。
- `personal-server/test/minigame-act-service.test.mjs` & `personal-server/test/source-point-gateway.test.mjs`：补齐单元与真实 TCP 回归（直接回放线上捕获的 15 字节 `Cg0KBgEAAAAAABDJ0LMC` 载荷）。

## 验证

| 级别 | 内容 | 结果 |
| --- | --- | --- |
| 组件测试 | `minigame-act-service.test.mjs`（50/50，含 `SP1` 与 `SP2`：6 槽空槽 `0` 穿戴/一键卸下、跨英雄抢占保槽位、超 6 槽/重复/未拥有/`repel` 互斥拦截、`110102` 含空槽 `0` 合并与 remove/add `new_bin`） | 通过（50/50） |
| 临时 TCP | `source-point-gateway.test.mjs`（1/1：真实 TCP 回放线上 15 字节载荷 `Cg0KBgEAAAAAABDJ0LMC` + 重登验证模块 `10` `pb_hero_info` 与模块 `559` 持久化） | 通过（1/1） |
| 部署 | 合入 `main` 并推送 `origin/main` 后，备份并部署至命运一服，且在重启前用线上库隔离副本直接回放 `Cg0KBgEAAAAAABDJ0LMC` 冒烟 | 待执行（紧随本提交上线） |
| APK 真机 | 客户端在源点界面点击「一键穿戴 / 单独穿戴 / 一键卸下 / 重登」确认无报错且槽位持久化 | 未验收（待用户实测） |

## 防复发

- `minigame-act-service.test.mjs` 锁定 `110101` 接受 6 槽含 `"0"` 空槽数组、跨英雄转移原槽置 `"0"` 不左移、`110102` 在英雄持空槽 `"0"` 时正常合并并下发 `new_num='0'`/`new_num='1'` 的 `pb_source_point` `new_bin`，以及 `SP1` 原始 BitBlock 与模块 `559`。
- `source-point-gateway.test.mjs` 固化线上捕获的真实 `110101` 线缆载荷 `Cg0KBgEAAAAAABDJ0LMC` 与 `909103` 重登持久化断言。
- 已同步登记至 `agent/workflow/fixes/README.md` 与 `agent/workflow/fixes/BUG-MEMORY.md`。

## 未验证项与边界

- 客户端真机点击「一键穿戴 / 单独穿戴 / 一键卸下 / 升华合成」及战力面板实时刷新待用户实测验收。
- `Slot` 4/5/6 的客户端断言解锁门槛（等级 70/75/85）当前由客户端 UI 控制，服务端暂按总槽位上限 6 校验，未单独求值 `Slot.assert`。
