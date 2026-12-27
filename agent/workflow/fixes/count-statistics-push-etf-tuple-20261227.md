# CS1 — 全服 `type: 2000`（`rev_count_statistics_change`）推送漏包 ETF `{PB binary, 0}` 元组复发根治（2026-12-27）

## 现象与触发
- 2026-12-27 15:06–15:21（CST），命运一服角色 `700001` 连续执行精英招募十连（`601`，`lib = 2`，累计 10 → 20 → 40 抽），服务端虽正常落库并推送 `type: 2000`（`stat_tid = 1 / 76`），但客户端界面上的招募次数始终停在旧值，必须重新登录拉取模块 `21` 才刷新。

## 证据路径
- 历史原服协议证据：`agent/workflow/recruitment/implementation.md`（2026-11-07 `3135d80`）：`tcp:s2c:2000:rev_count_statistics_change` 在客户端 `Cmd.s2c` 中无直接 protobuf schema，客户端先按 ETF 解码为二元组 `{PB binary, 0}`，再由 `CountStatisticsMgr.RevCountStatisticsChange` 对第一个元素执行 `Codec.DecodePB("pb_count_statics_send_list", data)`。直接发裸 protobuf 会导致客户端 ETF 解码报 `invalid version` 并丢弃整条推送。
- 回归提交证据：`git show 4300461`（2026-11-15 `fix: repair launch guide rewards and open rules`）误将 `recruit-service.mjs` 中 `3135d80` 的 `encodeEtfBinaryAndSmallIntegerTuple(...)` 回退为裸 `codec.pack('pb_count_statics_send_list', value)`。

## 复发复盘（为什么 `3135d80` 没拦住）
1. `3135d80`（2026-11-07）修复了 `recruit-service.mjs` 的 `2000` 推送编码，但未写入 `BUG-MEMORY.md` 强制清单。
2. 2026-11-15 提交 `4300461` 合并时把 `recruit-service.mjs` 与对应测试一起回退成了裸 protobuf；之后新增的 `gateway.mjs`（`countStat.updated` 体力消耗 `40/62`）、`growth-road-service.mjs`（英雄养成 `2`）、`every-task-service.mjs`（日常/周活跃 `29`）全部沿用了裸 protobuf 写法，导致全服 4 处 `type: 2000` 实时推送全部被客户端静默丢弃，只有重登拉取模块 `21` 才看似“正常”。

## 修复范围
- 全量 4 处 `type: 2000`（`pb_count_statics_send_list`）推送统一改为 `encodeEtfBinaryAndSmallIntegerTuple(codec.pack('pb_count_statics_send_list', ...))`（ETF `{PB binary, 0}`）：
  - `personal-server/game/recruit-service.mjs`
  - `personal-server/game/gateway.mjs`
  - `personal-server/game/growth-road-service.mjs`
  - `personal-server/game/every-task-service.mjs`
- 回归测试：`personal-server/test/recruit-service.test.mjs`、`personal-server/test/vip-city-and-stamina-stat.test.mjs`、`personal-server/test/gameplay-gateway.test.mjs`、`personal-server/test/item-everytask-service.test.mjs` 全部改为强制先 `decodeEtf` 校验二元组 `[binary, 0]` 再解 `pb_count_statics_send_list`。

## 验证等级
- **组件与临时 TCP 测试**：上述 4 份测试及 `growth-road` 专项全部通过。
- **部署验证**：先推送 `origin/main`，再备份原文件与 SQLite 一致快照，同步至命运一服 `/data/game/realms/1/release`（保留线上 `gateway.mjs` 的多队战报 `2 MiB` 帧上限），重启前跑远端专项回归，重启后校验服务、五端口与 SQLite 完整性。
- **APK 真机验收**：待用户在精英招募再抽一次（不重登）实时确认招募次数立即增长。

## 防复发措施
- 写入 `BUG-MEMORY.md`：凡 `type: 2000`（`rev_count_statistics_change`）推送必须外包 `wrapEtfBinary(codec.pack('pb_count_statics_send_list', ...))`（6 字节头 `0x83 0x6d <uint32be len>`），严禁发裸 protobuf，也严禁包成 2-tuple `{PB, 0}`。

## 2026-12-27 15:31 复盘更正（ETF 单二进制 `0x83 0x6d` vs 误读二元组）
- 实测发现发 2-tuple `{PB, 0}`（10 字节头尾）后客户端下方招募次数仍不实时刷新。
- 逐字节复核 `agent/workflow/interface-catalog/interfaces.json` 中全部 5 条原服抓包（`tcp:s2c:2000:rev_count_statistics_change`）：`dataBytes` 与 `fieldIndex 0` 的字节差均为精确的 **6 字节**（`50-44=6`、`68-62=6`、`28-22=6`、`34-28=6`、`44-38=6`）。
- 根因：`erlang_js` 把单个 ETF Binary（`0x83 0x6d <len32> <bytes>`，恰好 6 字节头）解为 `{ value: Buffer, bits: 8 }` 两个属性的 JS 对象，摘要工具据此记为 `fields: 2 (bytes + number)`，导致 `3135d80` 与本轮首版误包成了 10 字节 2-tuple `{PB, 0}`（客户端收到 Lua table 而非 binary string，无法解码）。
- 全量 4 处 `type: 2000` 推送已切换为 `wrapEtfBinary(codec.pack('pb_count_statics_send_list', ...))`，4 份测试改为直接断言首两字节 `0x83 0x6d` 并由 `decodeEtf` 还原单个 binary。
