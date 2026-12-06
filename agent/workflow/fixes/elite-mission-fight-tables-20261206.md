# EM1：噩梦之旅（EliteMission）开始挑战报“配置出错”与全量战斗表/多队战报接线修复（2026-12-06）

## 现象与触发

- **用户反馈**：“噩梦之旅开始挑战显示配置出错”。
- **线上触发日志**（命运一服 `140.143.142.251`，`/data/game/realms/1/data/events.jsonl`，`2026-12-06T10:50:53Z`–`10:51:14Z`，`seq 78/81/82`）：
  - 客户端发送 `type=201`（`pb_fight_request`）：`fight_tid=15000101`、`stm_type=0`（`STM_TYPE_ASYNC`）、`req=pb_elite_mission_req{ mission_id: 101 }`、`loc=[team_id=1, 6 heroes]`。
  - 服务端连续三次拒绝：`errCode=5, event="fight_rejected", message="Elite mission enemy configuration is missing"`。

## 证据路径

- 线上日志：`/data/game/realms/1/data/events.jsonl`（`2026-12-06T10:50:53.287Z`、`10:50:54.405Z`、`10:51:14.673Z`）。
- 客户端脚本与原版表资产（`analysis/scratchpad/time-temple-20261108/project/`）：
  - `FightTable.Fight.{1500,1501,1502,1503,1504,1590}.data.lua.bin`：包含全部 4,675 场噩梦之旅战斗（4,585 关 `EliteMission` + 90 个 `Boss`），`def_team` 全部非空（1–40 章单队 385 关、41–131 章 2 队 910 关、132–189 章 3 队 580 关、190–460 章 4 队 2,710 关；Boss 1–10 为 `type=114 / lineup=77 / def_team=2`、Boss 11–30 为 `type=6 / lineup=94 / def_team=2`、Boss 31–90 为 `type=6 / lineup=95 / def_team=4`）。
  - `FightTable.Team.{1500..1593}.data.lua.bin`（15,025 队）与 `FightTable.Fighter.{150,159}.data.lua.bin`（900 条覆盖行）：经 `resolveFightTeam` 与 `HeroTable.NpcAttr`/`NpcAttrRatio`/`Npc`/`Npc_Ability` 核验 **4,675 / 4,675（100%）全部解析通过**，全部 73 名唯一 NPC 经 `buildNpcSkillLoadout` 均有效。
  - `FightTable.lua.bin`（P514）：`MULTI_FIGHT_ORDER=0`、`MULTI_FIGHT_PARALLEL=1`、`STM_TYPE_ASYNC=0`、`STM_TYPE_SYNC=1`。
  - `FightTable.data.lua.bin`（`TypeClient[6]` 与 `TypeClient[114]`）：均为 `multi_fight_model=0`（顺序多队战）。
  - `FightReportKit.lua.bin`（P8 `GetReportAtkDefTeamCount`）：`team_count = atkCount * 100 + defCount`；P9 `GetFailTeamIdx` 按 `battle_list` 查失败队伍。
  - `EliteMissionMgr.lua`：
    - 第 56–57 行：`boss_bin` 与 `box_award_bin` 直接传给 `Core.BitBlock(...)`（原始 MSB-first 字节，非 ETF 包装）。
    - 第 85–86、269–273 行与 `FightMgr.lua.bin` P12：秒杀/无演出模式发 `stm_type=1`（`STM_TYPE_SYNC`），客户端走 `FightSettlementMgr.ImmediateSettlement(report, stm)` 不再发 `207`。
    - 第 239–251 行：Boss 解锁须通关对应 `open_chapter` 的**最后一关**（仅在章节内推进未过末关仍锁定）。

## 根因

1. **早期误判 `FightTable.Fight.def_team` 为空，未导出噩梦之旅战斗表**：`elite-mission-battle.mjs` 仅依赖外部注入的 `enemyProvider`（生产部署 `gateway.mjs` 传 `eliteEnemies = null`），未接入 `FightTable.Fight/Team/Fighter` 资产，导致所有真实挑战在 `resolveEnemies` 直接抛 `GameError(5, 'Elite mission enemy configuration is missing')`。
2. **多队/多波战斗未实现**：`mission-fight-service.mjs` 的 `configuredNpcTeam` 仅允许 `resolved.teams.length === 1`，而噩梦之旅 41 章起为 2/3/4 队、全部 90 个 Boss 为 2 波或 4 波，且 Boss 11–90 的真实 `Fight.type` 为 `6`（原代码硬编码 `114`）。
3. **缺少 `STM_TYPE_SYNC (1)` 同步结算与 Boss 末关门槛**：原 `elite-mission-battle.mjs` 忽略 `request.stm_type === 1` 一律 `finish=false` 不落盘，会导致战力碾压秒杀不给奖励/进度；Boss 门禁原仅比较 `belong_chapter`，未校验已通关该章末关；`origin/main` 侧 `bit-block.mjs`/`elite-mission-battle.mjs`/`elite-mission-service.mjs` 尚未合入线上 BB1 的原始 `Core.BitBlock` 编码。

## 修复内容与影响范围

- `tools/extract-elite-mission-fight-table.mjs` + `personal-server/assets/tables/EliteMissionFightTable.data.json.gz`（174,797 字节，4,675 `Fight` / 15,025 `Team` / 900 `Fighter`）+ `personal-server/config/elite-mission-fight-tables.mjs`：从客户端原版分片提取并加载全部噩梦之旅关卡与 Boss 战斗表。
- `personal-server/game/mission-fight-service.mjs`：导出 `requestedTeamIndices`，为 `requestedMembers` / `configuredNpcTeam` / `reportBattle` 增加可选 1-based `atkTeamIndex` / `defTeamIndex` / `seedKey` 支持，保留未显式传参时普通主线单队 fail-closed 不变。
- `personal-server/game/elite-mission-battle.mjs`：
  - 默认加载 `readEliteMissionFightTables()`，保留显式 `enemyProvider` 覆盖供单测使用，缺失时仍 fail closed。
  - 实现 `MULTI_FIGHT_ORDER`（`multi_fight_model=0`）多队/多波战斗：同队数（2v2/3v3/4v4）逐对交战遇败即停，不等队数（如 Boss 1–10 的 1v2、Boss 31–90 的 3v4）顺序车轮战，`team_count = atkCount * 100 + defCount`，`report.type` 取 `fight.type`。
  - 支持 `STM_TYPE_SYNC (1)` 在 `201` 同步提交体力、进度、`boss_bin` 与首通奖励（`report.finish = true`），并保持 `207` 幂等重放。
  - 补齐 Boss `open_chapter` 末关通关门槛。
- `personal-server/game/bit-block.mjs` & `personal-server/game/elite-mission-service.mjs`：合入并统一 `rawBitBlock`/`readRawBitBlock`（与线上 BB1 对齐），确保 `boss_bin` 与 `box_award_bin` 均为原始 `Core.BitBlock` 字节。
- `personal-server/config/command-dispatch-audit.json`：按 `npm run audit:command-dispatch` 刷新校验快照。

## 验证等级

- **组件与临时 TCP 测试**（`personal-server`）：
  - 新增 `test/elite-mission-fight-tables.test.mjs`（5/5）并更新 `test/battle-elitemission-loop.test.mjs`（11/11）；连同 `elite-mission-service`、`mission-fight-service`、`peak-tower-battle`、`battle-peaktower-loop`、`pit-lord-battle`、`battle-turn-order-and-instant-tianji`、`leader-equip-attributes-and-open` 共 **74/74 通过**。
  - `npm run check:command-dispatch`：`total=1407, serviceRoute=1381, gatewayRoute=18, multiOwner=8, unrouted=0` 通过。
- **部署验证**：先合入并推送 `origin/main`，再备份命运一服（代码 + SQLite 一致备份）、在 Role 1 备份副本上实测 `15000101` 开战冒烟，重启 `fate-covenant-realm-1@data-game.service` 并核验五端口、`ActiveState=active`、`NRestarts=0` 及 SQLite `integrity_check=ok`。
- **APK 真机验收**：待用户真机点击噩梦之旅 1-1 开始挑战、观察战斗演出与结算进度/奖励验收。

## 防复发措施

- `personal-server/test/elite-mission-fight-tables.test.mjs` 强制锁死：
  - 全部 4,585 关 + 90 Boss 共 4,675 场战斗在 `EliteMissionFightTable` 100% 存在、100% 通过 `resolveFightTeam`、全部 73 名唯一 NPC 通过 `buildNpcSkillLoadout`。
  - 真实 `15000101` 异步 `201→207` 与同步 `stm_type=1`（含重复 `207` 幂等）、Boss 1 `15900001` 末关门禁与 `1v2`（`type=114, team_count=102`）、4101 `2v2`（`type=6, team_count=202`）及 Boss 11（`type=6`）。
  - 临时 TCP 网关在不注入 `eliteEnemies` 的默认配置下跑通 `909103 → 201 (15000101) → 207 → 重登 909103`。

## 未验证项与已知边界

- 多队车轮战（Boss 1–10 的 1v2、Boss 31–90 的 3v4）当前每波之间以满状态进入下一波，未做跨波残血/怒气继承；若后续真机回放或抓包证实 Boss 多波需要跨波继承 HP/怒气，再按新证据补强。
- APK 真机视觉展示（噩梦之旅 1-1 战斗动画、结算与 Boss 界面）待用户实测确认。
