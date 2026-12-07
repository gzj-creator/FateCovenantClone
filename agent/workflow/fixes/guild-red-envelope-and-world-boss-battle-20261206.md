# RE1 / WB1 公会红包创建（含爬塔里程碑自动触发）与世界 Boss 开战配置出错修复

## 现象与触发

- 时间：2026-12-06 21:20–21:35（UTC+8，对应线上日志 `2026-12-06T13:20:09Z`–`13:35:10Z`）
- 现象 1（**RE1：公会红包 `83104` / 爬塔里程碑自动触发**）：
  - 用户游玩以及爬塔通关 50 层后（`13:35:10.069Z` `peak_tower_fight_settled layer=50` → `13:35:10.852Z` `type=83104` `seq=87`），客户端 `GuildRedEnvelopeTriggerMgr` 自动调用 `83104`（`req_guild_red_envelope_create`），服务端返回 `code: 5` `"Guild activity gap: GuildRedEnvelopeTable amounts are not extracted"`，客户端弹出“配置出错”。
  - 同窗口内共触发 7 次（`13:20:09`、`13:21:54`、`13:26:43`、`13:28:09`、`13:32:03`、`13:34:17`、`13:35:10`）。
- 现象 2（**WB1：世界 Boss 开战 `201` `fight_tid=9300027`**）：
  - `13:25:24.528Z`（`type=201` `seq=162`）玩家挑战当日世界 Boss（开服第 9 天 → `WorldBossTable.WorldBoss[3]` `open_date=[7,7]`，`fight_tid=9300027`），服务端落入 `mission-fight-service.mjs:853` 返回 `code: 5` `"Only ordinary mission fights are implemented"`，客户端弹出“配置出错”。

## 证据路径

- 线上日志：`140.143.142.251:/data/game/realms/1/data/events.jsonl`（只读查看，另见 [remote-config-errors-triage-20261206.md](remote-config-errors-triage-20261206.md)）
- 客户端 LuaJIT 字节码与表资产（`analysis/scratchpad/time-temple-20261108/project/`）：
  - `3594838009062550500-GuildTable.data.lua.bin`：包含全部 7 个公会红包子表（`RedEnvelopeConst`、`RedEnvelopeDailyCount`、`RedEnvelopeBless`、`RedEnvelopeType`、`RedEnvelop` 128 行、`RedEnvelopeShield`、`RedEnvelopeUnpackShow`）
  - `879330359842887700-GuildRedEnvelopeCmd.lua.bin`、`6139159877542829000-GuildRedEnvelopeMgr.lua.bin`：`LoginParse` 直接 `Codec.DecodePB("pb_client_red_envelope_login", bin)`（单二进制，模块 `24037`）；`83104` 发送 ETF 编码的 `tid` 列表并返回 `pb_role_guild_red_envelope`
  - `2772636796047012400-FightTable.Fight.930.data.lua.bin`、`5626889432206924000-FightTable.Team.9.data.lua.bin`、`7000868013837048000-FightTable.Fighter.0.data.lua.bin`：全部 81 场世界 Boss 战斗（`type=96`，如 `9300027` `def_team=[92008,92009]`，`Npc` `9401700/9401800`）
  - `15826776243903015000-WorldBossMgr.lua.bin`：`LoginParse` 消费 2 槽 ETF 列表 `[pb_world_boss_server, pb_world_boss_person]`（模块 `164`）；`Settlement` 解码 `pb_world_boss_atk_back`
- Protobuf 资产：`personal-server/assets/protobuf/guild_red_envelope.{db,net}.proto.bin`、`world_boss.{db,net}.proto.bin`

## 根因

1. **RE1（公会红包）**：
   - 公会红包配置表实际位于 `GuildTable.data.lua.bin` 内的 `RedEnvelop*` 子表，此前误按 `GuildRedEnvelopeTable` 查找未果而把 `83101/83102/83104` 列为缺口直接返回 `code: 5`。
   - 客户端在爬塔 50 层等成就达标时会自动触发 `83104`（且 ETF 编码 `[1..128]` 小整数列表时可能编为 `string_ext`，`decodeEtf` 返回单字节字符串）。
   - 登录模块 `24037`（`project/guild_red_envelope`）尚未下发单二进制 `pb_client_red_envelope_login`。
2. **WB1（世界 Boss 战斗）**：
   - `gateway.mjs` / `mission-fight-service.mjs` 未对世界 Boss 的 `201/207` 进行按外层 `fight_tid`（`type=96`）的分流，也未提取 `FightTable.Fight.930` 资产。
   - 世界 Boss 战斗（如 `9300027`）包含双 `def_team`（`[92008, 92009]`），直接进入 `mission-fight-service` 单队校验会报 multi-team 拒绝。
   - 世界 Boss NPC（`9401700/9401800`）的 `Npc_Ability` 使用 `100000001`（`type=2, runType=3`）作为基础动作槽而没有 `type=1` 普攻，`buildNpcSkillLoadout` 会抛出 `Battle normal action configuration missing`。
   - `world-boss-service.mjs` 的 `serverPb` 将 `map_role_list`（`repeated uint64`）误填为 `pb_rank_obj` Buffer，`resolveBoss` 未传入 `serverOpenedAt` 且未按开服天数匹配 `open_date`，也未同步登录模块 `164`。

## 修复内容与影响范围

- **RE1（公会红包）**：
  - 提取 `personal-server/assets/tables/GuildRedEnvelopeTable.data.lua.json.gz`，新增 [personal-server/config/guild-red-envelope-tables.mjs](../../../personal-server/config/guild-red-envelope-tables.mjs)。
  - 更新 [personal-server/game/guild-activity-service.mjs](../../../personal-server/game/guild-activity-service.mjs)：新增 `guild_red_envelopes` SQLite 表，完整实现 `83104`（含 ETF `string_ext` 字节串与幂等去重）、`83102`、`83101`（发放钻石与每日/类型限次防重）、`83103`、`83106`、`83107`、`83108`；新增登录模块 `GUILD_RED_ENVELOPE_LOGIN_MODULE_ID (24037)` 单二进制下发（`83105` 仍因缺少 `pb_guild_red_envelope_fetch_log` schema 保留明确拒绝）。
- **WB1（世界 Boss 战斗）**：
  - 新增 [tools/extract-world-boss-fights.mjs](../../../tools/extract-world-boss-fights.mjs)，提取 `personal-server/assets/tables/WorldBossFightTable.data.json.gz`（81 Fight / 576 Team / 4771 Fighter），新增 [personal-server/config/world-boss-fight-tables.mjs](../../../personal-server/config/world-boss-fight-tables.mjs)。
  - 新增 [personal-server/game/world-boss-battle.mjs](../../../personal-server/game/world-boss-battle.mjs)：按外层 `fight_tid`（`type=96`）分流 `201/207`，支持多队 `def_team` 逐队生成 `battle_list` 与伤害汇总，返回 `pb_world_boss_atk_back`。
  - 更新 [personal-server/game/hero-skill-loadout.mjs](../../../personal-server/game/hero-skill-loadout.mjs)：`buildNpcSkillLoadout` 在无 `type=1` 普攻时识别世界 Boss NPC 的 `type=2 && runType=3`（`100000001`）基础动作槽。
  - 更新 [personal-server/game/world-boss-service.mjs](../../../personal-server/game/world-boss-service.mjs)：新增 `WORLD_BOSS_LOGIN_MODULE_ID (164)` 2 槽 `[pb_world_boss_server, pb_world_boss_person]` 登录同步（`achievements` 使用 `rawBitBlock`、`map_role_list` 修正为 `uint64` 字符串数组）、`recordFight` / `previewFightResponse`（按 `atk_n=1` 区分有效/无效攻击并仅在有效攻击时扣 Boss 血量及发放 `alive_award`）、并在 `serverOpenedAt > 0` 时按开服天数匹配 `open_date`。
  - 更新 [personal-server/game/mission-fight-service.mjs](../../../personal-server/game/mission-fight-service.mjs) 与 [personal-server/game/gateway.mjs](../../../personal-server/game/gateway.mjs) 接入 `worldBossBattle`、传入 `serverOpenedAt` 与同步模块 `164`；刷新 `personal-server/config/command-dispatch-audit.json`。

## 验证等级

- 组件测试：通过（`world-boss-and-red-envelope.test.mjs`、`boss-rank-services.test.mjs`、`guild-activity-service.test.mjs`、`guild-war-login.test.mjs`、`soul-trial-battle.test.mjs` 共 27/27 通过；`npm run check:command-dispatch` 通过，`unrouted: 0`）。
- 临时 TCP 测试：通过（`world-boss-and-red-envelope.test.mjs` 与 `guild-society-gateway.test.mjs` 真实握手验证 `909103` 模块 `24037` 单二进制与模块 `164` 2 槽列表、`83104` ETF 列表创建 → `83102` 发放 → `201` 世界 Boss `9300027` → `207` `fight_type=96` 结算 → 重登 `909103` 持久化一致）。
- 部署验证：通过（已保留远端既有 `peakTowerBattle`/`pitLordBattle`/`dreamTrialBattle`/`homelandHook` 热修，增量部署至命运一服 `/data/game/realms/1/release/`，全文件语法校验通过并重启 `fate-covenant-realm-1@data-game.service`，新 PID `367540` 正常运行，5 端口 `18880/18881/18882/18883/19090` 监听就绪；按用户要求未做部署前备份）。
- APK 真机验证：未验收（待用户重登命运一服后复验爬塔里程碑触发 `83104`、公会红包收发与世界 Boss 开战 `201/207`）。

## 防复发措施

- 新增 [personal-server/test/world-boss-and-red-envelope.test.mjs](../../../personal-server/test/world-boss-and-red-envelope.test.mjs)，覆盖 `WorldBossFightTable` / `GuildRedEnvelopeTable` 资产加载、`fight_tid=9300027` 双队开战与有效/无效攻击结算、`83104` ETF `string_ext` 字节串与重复幂等、以及临时 TCP 登录/重登模块 `24037`（单二进制）和 `164`（2 槽列表）。
- 更新 `guild-activity-service.test.mjs` 与 `guild-war-login.test.mjs` 断言 `24037` 单二进制及 `83104/83102/83101/83107` 完整闭环。
- 写入 `BUG-MEMORY.md`。

## 未验证项和已知边界

- `83105`（`req_guild_red_envelop_show_log`）仍因客户端 shipped protobuf 缺少 `pb_guild_red_envelope_fetch_log` 定义而保持显式拒绝。
- 世界 Boss 跨服拍卖/流派榜与伤害宝箱细则未在本轮改动范围内，仅修复开战 `201/207`、有效/无效攻击与 `alive_award` 结算及登录模块 `164` 同步。
- 尚未部署到远端命运一服，也未做 APK 真机验收。
