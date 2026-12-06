# BB1 — 全服 6 处 protobuf `Core.BitBlock` 字段误包 ETF 头批量修复

更新时间：2026-12-06（Asia/Shanghai）。分支：`fix/bitblock-raw-bytes-all-20261206`。

## 1. 现象与背景
- 继 [SP1](source-point-trial-bitblock-20261206.md) 修复源点试炼 `110103` 的 `hero_tasks` 误包 ETF 头后，按 `AGENTS.md` 同类问题全局排查规则，扫描全部 `personal-server/game/*.mjs` 中 `wrapEtfBinary` 与 `encodeBitBlock` 调用点。
- 发现剩余 6 个业务的 protobuf `bytes` 字段（客户端均直接传入 `Core.BitBlock(bytes)` 而非 `Codec.DecodeErl`）仍错误地使用 `encodeBitBlock` / `encodeBitBlockSync` 写入 `0x83 0x6d <uint32BE len>`（6 字节 = 48 位偏移），其中巅峰竞技场与锦标赛甚至遗漏了 `await`。

## 2. 证据路径
- 客户端 Lua 字节码核对：
  - `CombatPowerMgr.lua.bin`（proto 24/42）：`gain_award_data` 直接交由 `Core.BitBlock`。
  - `MissionMgr.lua.bin`（proto 27）：`box_award`、`boss_bin` 直接交由 `Core.BitBlock`。
  - `EliteMissionMgr.lua.bin`（proto 2/16）：`boss_bin`、`box_award_bin` 直接交由 `Core.BitBlock`。
  - `StarMissionMgr.lua.bin`：`mission_star`、`chapter_star_award` 直接交由 `Core.BitBlock`。
  - `TopArenaSemiMgr.lua.bin`（proto 0/5）：`server_help_award`、`help_exchange` 直接交由 `Core.BitBlock`。
  - `TournamentMgr.lua.bin`（proto 49）：`got_day_award`、`got_season_award` 直接交由 `Core.BitBlock`。

## 3. 修复内容与影响范围
- `personal-server/game/bit-block.mjs`：新增同步工具 `rawBitBlock(bits)`（输出原始 MSB-first 位图字节，空时返回 `Buffer.alloc(1)` 防 protobuf 省略）与 `readRawBitBlock(raw)`（兼容读取原始字节与历史库中残留的 `0x83 0x6d` ETF 包装字节，无缝迁移不丢已领位）。
- 切换 6 个业务共 7 个文件全部改为 `rawBitBlock` / `readRawBitBlock`：
  1. `combat-power-service.mjs`（`802` `gain_award_data`）
  2. `mission-fight-service.mjs`（`box_award`）与 `mission-extra-service.mjs`（`boss_bin`）
  3. `elite-mission-service.mjs`（`box_award_bin`）与 `elite-mission-battle.mjs`（`boss_bin`）
  4. `star-mission-service.mjs`（`mission_star`、`chapter_star_award`）
  5. `top-arena-service.mjs`（`server_help_award`、`help_exchange`，同步修复原漏 `await`）
  6. `tournament-service.mjs`（`got_day_award`、`got_season_award`，同步修复原漏 `await`）
- 保留 `welfare-service.mjs` 与其他活动 `module_login_data` 的 ETF 包装（模块 92/183 客户端确实走 `Codec.DecodeErl`）。
- 同步更新 `combat-power-service.test.mjs`、`mission-fight-service.test.mjs`、`star-mission-service.test.mjs`、`battle-elitemission-loop.test.mjs` 断言首字节不为 `0x83`。

## 4. 验证等级
- **组件与临时 TCP 测试**：通过 — 8 个相关测试集共 **64/64 通过**（含 `802` 真实网关 TCP 与 `87001→201→207` 精英关临时端口链路）。
- **线上部署**：已备份 SQLite 与原文件，同步部署到命运一服 `/data/game/realms/1/release/game/`，`node --check` 与 `fate-covenant-realm-1@data-game.service` 重启五端口检查通过。
- **APK 真机**：待用户在对应玩法界面（战力领奖/主线宝箱/精英关/星级关/巅峰/锦标赛）实测确认。

## 5. 防复发措施
- `bit-block.mjs` 明确分离 `encodeBitBlock`（仅用于 ETF 包装的 `module_login_data`）与 `rawBitBlock` / `readRawBitBlock`（用于所有 protobuf `Core.BitBlock` 字段）。
- 记入 [BUG-MEMORY.md](BUG-MEMORY.md) 与 [README.md](README.md)。
