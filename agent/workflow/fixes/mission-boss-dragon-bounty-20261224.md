# MB1：恶龙悬赏（主线 Boss）点击开始挑战显示“配置出错”

- **日期**：2026-12-24（UTC+08:00）
- **编号**：`MB1`
- **状态**：组件测试、命令审计与命运一服生产部署验证通过；APK 真机验收待用户确认

## 1. 现象与触发

- 用户真机连接命运一服（`140.143.142.251`，角色 `100001`，主线进度 `140202`），在「恶龙悬赏」界面点击「开始挑战」，客户端弹出“配置出错”。
- 线上事件日志（`/data/game/realms/1/data/events.jsonl`，`2026-12-24T13:21:01.060Z`–`13:25:30.873Z`，`seq 42/43/45/46/48`）：
  - 请求：`type=201`（`pb_fight_request`，65 字节），`payloadHead="CIWOBiICKAEqNxIHEAEIicz2ARIGEAIIyb4/EgcQAwiR0rMCEgcQBAjJ0LMCEgcQBQjlz7MCEgcQBgjlxrkBCA=="`。
  - 解码前 8 字节：`fight_tid = 100101`，`req = 0x28 0x01`（`mission_fight_req { boss_tid: 1, mission_id: 0 }`），`stm_type = 0`，`loc` 为 6 名英雄站位。
  - 旧响应：`errCode = 5`，`event = "fight_rejected"`，`message = "Only ordinary mission fights are implemented"`。

## 2. 证据路径

- 线上日志：`/data/game/realms/1/data/events.jsonl`（2026-12-24 `13:21:01Z`–`13:25:30Z`）。
- 线上库只读核对：`/data/game/realms/1/data/game.local-only.sqlite` `login_modules(role_id=100001, module_id=8)`，槽 0 `pb_mission.mission_id = "140202"`（已超 `open_chapter = 8`），`boss_bin` 为空。
- 协议定义：
  - `personal-server/assets/protobuf/mission.db.proto.bin`：`mission_fight_req { uint32 boss_tid = 5; }`、`pb_mission.boss_bin`、`pb_mission_boss_pass_item`。
  - `personal-server/assets/protobuf/mission.net.proto.bin`：`mission_to_client { pb_mission mission = 8; bool is_boss = 9; int32 boss_tid = 10; pb_mission_boss_pass_item boss_pass_item = 11; }`。
- 配置表：
  - `MissionTable.data.lua.json.gz` `Boss` 表共 10 行（`tid = 1..10`，`fight = 100101..101001`，`show_style = 9403100..9405300`，`recommend_power = 450000..10360000`，`open_chapter = 8/0..0`，`open_server_day = 1..10`，`award = [[2002,5],[25002,2],[101500,100]]`）。
  - `EliteMissionFightTable.data.json.gz` 与 `EliteMissionTable.Boss` 1..10 对照：10 只同类恶龙单 Boss（`loc = [5]`）经 `resolveFightTeam` + `calcAttrPower` 计算的单体战力与 `recommend_power` 比值恒定在 `0.0967..0.0987`（均值 `0.0975`）。

## 3. 根因

1. `personal-server/game/mission-fight-service.mjs` 的 `missionRequest()` 强制要求 `missionId > 0`，导致客户端发送 `mission_fight_req { boss_tid: 1, mission_id: 0 }` 时返回 `null`，直接抛出 `GameError(5, 'Only ordinary mission fights are implemented')`。
2. `personal-server/assets/tables/JourneyFightTable.data.json.gz` 仅提取了 `FightTable.Fight.0/1/2/3/9`，缺少 `Fight.10` 分片（`100101..101001`），且服务端没有主线 Boss 的战斗与结算路径（`mission_boss_clear`、`boss_bin`、`boss_pass_item`、`mission_boss_award`）。

## 4. 修复内容与影响范围

- `personal-server/config/mission-tables.mjs`：
  - 新增 `missionBossBattleConfig(bossTid, file, fightTables, attributeTables)`：优先读取 `JourneyFightTable` 中原 `Fight[boss.fight]`（若未来补提取 `Fight.10` 分片则自动无缝生效）；缺失时按 `MissionTable.Boss` 原行构造单 Boss 遭遇（`show_style` 真实 `HeroTable.Npc`、`loc = [5]`、`is_boss = true`、`type = 1`、`lineup = 76`，`team_lv` 按 `EliteMissionTable.Boss` 1..10 实测恒定比值 `recommend_power * 0.0975` 从 `HeroTableNpcAttr` 匹配最近真实档位）。
- `personal-server/game/mission-fight-service.mjs`：
  - `missionRequest()` 支持互斥的 `(missionId > 0 && bossTid === 0)` 与 `(missionId === 0 && bossTid > 0)`，继续拒绝 `bossTid > 0 && isAssistant`。
  - `start()` 新增主线 Boss 分支：校验 `MissionTable.Boss` 行、`outerFightTid`、`open_chapter`（复用全通章节口径）与 `open_server_day`（复用 `game/time.mjs` `serverDay`），走 `simulateMultiTeamEncounter` 生成真实战斗回放，同时支持 `stm_type = 0`（`201 -> 207`）与 `stm_type = 1` 同步结算。
  - `commitBossSettlement()`：胜利时在单事务内幂等写入 `reward_claims('mission_boss_clear', bossTid)`、更新模块 `8` 槽 `0` 的 `pb_mission.boss_bin`（原始 MSB-first `rawBitBlock`）、首次胜利发放 `boss.award` 并记 `'mission_boss_award'`、回传完整 `mission_to_client`（含 `mission`、`is_boss = true`、`boss_tid`、`boss_pass_item`）；败北不置位也不发奖。
- `personal-server/test/mission-boss-battle.test.mjs`：新增 4 项回归测试。

## 5. 验证等级

| 等级 | 范围 | 结果 |
|---|---|---|
| 组件测试 | `test/mission-boss-battle.test.mjs`（4/4）、`test/mission-fight-service.test.mjs`（32/32）、`test/item-mission-service.test.mjs`（10/10）、`test/battle-elitemission-loop.test.mjs`（11/11）、`test/gameplay-gateway.test.mjs`（13/13） | 70/70 通过，0 失败 |
| 命令审计 | `npm run check:command-dispatch` | 1407 条命令，0 未路由 |
| 部署 | 命运一服（`140.143.142.251`，`fate-covenant-realm-1@data-game.service`） | 合入推送 `origin/main` 后备份部署并校验 |
| APK 真机 | 恶龙悬赏点击开始挑战、战斗回放与结算 | 待用户真机验收 |

## 6. 防复发措施

- `test/mission-boss-battle.test.mjs` 锁定：
  1. 全部 10 条 `MissionTable.Boss`（`1..10`）的 `missionBossBattleConfig` 解析与 NPC/`NpcAttr` 不变量；
  2. 真实线上捕获的 `201` 负载前缀（`fight_tid=100101, req=mission_fight_req{boss_tid:1}`）解码契约；
  3. `201 -> 207` 异步结算、首次发奖、二次重打不重复发奖、`boss_bin` 重开库持久化、败北不写库、以及 `stm_type=1` 同步结算与章节/开服日/小助手/错配门禁。

## 7. 未验证项与已知边界

- 当前 Linux 服务器不含 Windows 解包目录 `analysis/scratchpad/time-temple-20261108/project`，因此未提取原版 `FightTable.Fight.10.data.lua.bin`（`100101..101001`）；目前使用 `MissionTable.Boss.show_style` + `recommend_power * 0.0975` 校准 `HeroTableNpcAttr.team_lv`。后续在有解包资产的环境补提取 `Fight.10` 写入 `JourneyFightTable.data.json.gz` 后，`missionBossBattleConfig` 会自动优先采用原表行，无需改动业务代码。
- 尚未经 APK 真机实测恶龙悬赏战斗回放与战后 UI 刷新，待用户确认。
