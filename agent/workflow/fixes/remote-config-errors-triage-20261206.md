# 2026-12-06 远端命运一服两项“配置出错”（code 5）排查记录（待修复）

- 排查时间：2026-12-06 21:30（UTC+8）
- 远端日志源：`140.143.142.251:/data/game/realms/1/data/events.jsonl`（只读查看，未修改任何代码、数据库或远端服务）
- 现象窗口：2026-12-06 21:20–21:28（UTC+8，对应日志 `2026-12-06T13:20:09Z`–`2026-12-06T13:28:09Z`），出现两类 `code: 5`（客户端提示“配置出错”）报错。

---

## 问题 1：公会红包创建 `83104`（`req_guild_red_envelope_create`）报 `code: 5`

### 线上日志证据
- `2026-12-06T13:20:09.488Z` (`conn=f526772e...`, `type=83104`, `seq=33`)
- `2026-12-06T13:21:54.500Z` (`conn=f526772e...`, `type=83104`, `seq=90`)
- `2026-12-06T13:26:43.166Z` (`conn=bd16d51b...`, `type=83104`, `seq=13`)
- `2026-12-06T13:28:09.588Z` (`conn=bd16d51b...`, `type=83104`, `seq=54`)
- 事件：`guild_activity_command_rejected`
- 响应：`code: 5`, `message: "Guild activity gap: GuildRedEnvelopeTable amounts are not extracted"`

### 初步根因与现状
1. [guild-activity-service.mjs](../../../personal-server/game/guild-activity-service.mjs#L481-L485) 将公会红包写操作（`83101` 领取、`83102` 一键领取、`83104` 发红包、`83105` 领取记录）列入 `GAPS` 显式返回 `code: 5`，理由是红包配置表未提取（及 `83105` 缺 `pb_guild_red_envelope_fetch_log` schema）。
2. 当前仅实现只读查询 `83103`（空列表）与 `83107`（排行榜），发红包/领红包尚未接入。
3. **资产线索**：原始字节码中该表实际名为 `RedEnvelopeTable`（而非 `GuildRedEnvelopeTable`），本地已有原始 LuaJIT 字节码文件，但尚未提取为 JSON 表资产：
   - `analysis/scratchpad/time-temple-20261108/project/6865095431114361000-RedEnvelopeTable.lua.bin`
   - `analysis/scratchpad/time-temple-20261108/project/9498037319896770000-RedEnvelopeTable.data.lua.bin`
   - 客户端逻辑与协议：`8793303598428877000-GuildRedEnvelopeCmd.lua.bin`、`6139159877542829000-GuildRedEnvelopeMgr.lua.bin`、`14153729545042516000-GuildRedEnvelopeInactiveMgr.lua.bin`、`9311991953248637000-GuildRedEnvelopeActiveMgr.lua.bin` 等。

### 后续修复方向（待确认）
- 从 `RedEnvelopeTable(.data).lua.bin` 提取红包配置表到 `personal-server/assets/tables/`。
- 反编译 `GuildRedEnvelopeCmd` / `GuildRedEnvelopeMgr` 确认 `83104`（及 `83101/83102/83103`、登录模块）的精确请求参数、触发来源、金额/份数拆分规则与回包结构，接入 SQLite 持久化与资源扣发。

---

## 问题 2：世界 Boss 开战 `201`（`fight_tid=9300027`）报 `code: 5`

### 线上日志证据
- `2026-12-06T13:25:24.528Z` (`conn=f526772e...`, `type=201`, `seq=162`)
- 事件：`fight_rejected`
- 响应：`code: 5`, `message: "Only ordinary mission fights are implemented"`
- 请求 `payloadHead`（base64）：`CLvQtwQYASo2EgcQAQjlz7MCEgcQAgjJ0LMCEgcQAwjlxrkBEgYQBAjJvj8SBxAFCInM9gESBhAGCKXCfAgBKg==`
  - 解码 field 1：`fight_tid = 9300027`
  - field 3：`1`
  - field 5：6 人编队数据

### 初步根因与现状
1. `fight_tid = 9300027` 对应 `WorldBossTable.json` 中 `tid = 3` 的**周日世界 Boss**（`open_date: [7, 7]`，`fight_tid: [9300027, 9300027]`，`base_hp: 10000000000`，`hp_rate: 40000`，`alive_award` 等均已完整提取在 [WorldBossTable.json](../../../docs/gameplay-operations/rules/tables/WorldBossTable.json) 和 `personal-server/assets/tables/WorldBossTable.data.lua.json.gz`）。
2. 目前 [world-boss-service.mjs](../../../personal-server/game/world-boss-service.mjs) 仅处理了世界 Boss 的非战斗协议（进/离地图、击杀奖、历史榜、成就奖，以及内部 `recordDamage` 方法），但 [gateway.mjs](../../../personal-server/game/gateway.mjs) / [mission-fight-service.mjs](../../../personal-server/game/mission-fight-service.mjs#L853) 的 `201/207` 战斗分流目前只接入了普通主线、精英关卡、熔岩之塔（`peakTower`）和四柱试炼（`soulTrial`），**未对世界 Boss 的 `fight_tid`（如 `9300027`）进行分流**。
3. 因此 `201` 请求一路落到 `mission-fight-service.mjs:853`，找不到对应主线关卡，直接抛出 `GameError(5, 'Only ordinary mission fights are implemented')`。

### 后续修复方向（待确认）
- 参照 `peakTowerBattle` / `soulTrialBattle` 的模式，新增 `worldBossBattle` 分流，按外层 `fight_tid` 匹配 `WorldBossTable` 中的 Boss 战斗配置（避免内层 protobuf 形状冲突，遵循 `FT1` 规范）。
- 核对客户端世界 Boss `201/207` 的内外层 protobuf（开战、战报类型 `reportType`、伤害统计、结算 `207` 回包及 `worldBoss.recordDamage` 写库与排行榜同步）。
