# MF1：主线 10-10（`100210`）挑战报“配置出错”与全表多波/多队战斗及剧情推进根治（2026-12-23）

## 现象与触发

- **用户反馈**：“10-10关挑战显示配置出错，根治一下”。
- **线上触发日志**（命运一服 `140.143.142.251`，`/data/game/realms/1/data/events.jsonl`，`2026-12-23T01:37:13.550Z` / `01:37:14.775Z`，角色 `100001`，`seq 166 / 168`）：
  - 角色 `100001` 在 `01:37:05Z–01:37:11Z` 连续通关 `100206..100209`（10-6 至 10-9，`fightTid=1006..1009`）后，向 10-10（`missionId=100210`、`fightTid=1010`）连续两次发起 `type=201`（`pb_fight_request`）。
  - 服务端均返回 `errCode=5`（客户端弹窗“配置出错”）：
    ```json
    {"event":"fight_rejected","type":201,"seq":166,"code":5,"message":"Mission multi-team battle is not implemented"}
    ```

## 证据路径

- 线上日志与只读库核对：
  - `/data/game/realms/1/data/events.jsonl`（`seq 154..168`）。
  - `/data/game/realms/1/data/game.local-only.sqlite`：角色 `100001` 登录模块 `8` `pb_mission.mission_id = "100209"`。
- 原版配置表全量审计（共 **21,289** 场战斗，`0` 条缺表/缺 NPC/缺技能）：
  - `MissionTable.Section`（3,491 关 = 3,483 战斗关 + 8 纯剧情关）× `JourneyFightTable`（3,566 `Fight` / 10,744 `Team` / 4,518 `Fighter`）× `LineupTable.Type`：
    - `1-1..86-10`（除 1-2 与 **10-10**）：`841` 关为 `lineup=76`（`team_count=1, fight_team_count=1, same_with_pre=true`）、`def_team.length=1`；`1-2`（`10202`）为 `lineup=0, def_team.length=1`。
    - **10-10（`100210`，`Fight 1010`）**：`type=1, lineup=76`（单队预设 `team_count=1, same_with_pre=true`），但 **`def_team=[1010, 1011]`** 为双波 Boss 车轮战（第 1 波 `Team 1010`：`npc=[9402700], loc=[5], team_lv=349`；第 2 波 `Team 1011`：`npc=[9402800], loc=[5], team_lv=349`），紧随其后为纯剧情关 **10-11（`100211`，`story=121`）** 与 **11-1（`110201`）**。
    - `87-1..126-10`（`870201..1260210`）：`400` 关 `lineup=92`（`team_count=2, fight_team_count=2, same_with_pre=false`）、`def_team.length=2`（2v2）。
    - `127-1..162-10`（`1270201..1620210`）：`360` 关 `lineup=93`（`team_count=3, fight_team_count=3, same_with_pre=false`）、`def_team.length=3`（3v3）。
    - `163-1..350-10`（`1630201..3500210`）：`1,880` 关 `lineup=143`（`team_count=4, fight_team_count=4, same_with_pre=false`）、`def_team.length=4`（4v4）。
  - `PeakTowerFightTable`（9,000 层）：`1..1150` 层为单队（`lineup=2, def=1`），`1151..9000` 层（共 **7,850 层**）为 2–5 队多队战（`lineup=28/29/145/146`，`def=2/3/4/5`）。
  - `EliteMissionFightTable`（4,675 场）、`SoulTrialFightTable`（4,000 场）、`DreamTrialFightTable`（18 场）、`PitLordFightTable`（32 场）、`WorldBossFightTable`（81 场）全量 `resolveFightTeam` + `buildNpcSkillLoadout` 核验均为 `0` 错误。

## 根因

1. **普通主线与勇士之塔未接入多波/多队战斗调度**：此前 `EM1` 仅在 `elite-mission-battle.mjs` 实现了 `MULTI_FIGHT_ORDER` 多波/多队循环，而 `mission-fight-service.mjs:start()`（第 1074 行）与 `peak-tower-battle.mjs:start()`（第 94 行）仍按单场调用 `reportBattle`（不传 `atkTeamIndex/defTeamIndex`），在 `configuredNpcTeam` 第 406 行命中 `resolved.teams.length !== 1` 直接抛 `GameError(5, 'Mission multi-team battle is not implemented')`，阻断了主线 **10-10（`100210`）**、**87–350 章全部 2,640 关**以及勇士之塔 **1151–9000 层全部 7,850 层**。
2. **主线 `lineupType` 硬编码与跨队重复英雄校验缺失**：`TS1` 为保留 `lineup=76` 的 `type=1` 圣器装备，在主线 `start()` 硬编码了 `lineupType: 1`，若直接沿用到 87 章起 `same_with_pre=false` 的独立多队阵容（`92/93/143`）会丢失已保存的 2–4 队编队、助阵羁绊与分队圣器；同时多队请求缺少 `fight_team_count` 队数下限与跨队英雄去重校验。
3. **车轮战败北枚举拼写缺陷**：`elite-mission-battle.mjs` 第 21 行误写 `BATTLE_RESULT.LOSE`（实际导出键名为 `BATTLE_RESULT.LOSS = 2`），导致不等队数车轮战（如 1v2 Boss 战）战败时 `finalResult` 变成 `undefined`（线型落为 `0` 平局而非 `2` 战败）。
4. **纯剧情节点 `508`（`passStory`）漏发 `mission.progress` 事件**：10-10 通关后紧接纯剧情节点 10-11（`100211`），且 3-5（`30205`，关联 7 项 `FunOpen` 功能）等 9 个剧情节点走 `508` 推进 `pb_mission.mission_id` 时未触发 `emitModelEvent(model, 'mission.progress', ...)`，导致关联 `FunOpen` 不会在剧情通关当下实时推送 `7201`。

## 修复内容与影响范围

- `personal-server/game/mission-fight-service.mjs`：
  - 新增并导出 `effectiveFightLineupType(fight, lineupTables)`：对 `same_with_pre === true && team_count === 1` 的单队共享预设（主线 `76` 含 10-10、噩梦 `77`、爬塔 `2` 等）统一映射 `type=1` 以保留主阵容圣器，对独立多队阵容（主线 `92/93/143`、噩梦 `94/95/144`、爬塔 `28/29/145/146`）保留各自 `playLineups` 类型。
  - 新增并导出通用多波/多队模拟器 `simulateMultiTeamEncounter`：单波（`def_team.length <= 1`）保持原有种子与战报完全不变；多波/多队校验 `atkTeamIds.length >= fight_team_count` 与跨队英雄 UID 唯一性，同队数（2v2..5v5）逐对交战遇败即停，不等队数（如 10-10 的 1v2 双波 Boss、噩梦 Boss 的 1v2/3v4）顺序车轮战，败北统一返回 `BATTLE_RESULT.LOSS (2)`，`report.team_count = atkCount * 100 + defCount`。
  - 主线 `start()` 接入 `simulateMultiTeamEncounter`，保持 `report.finish = false` 与 `201 → 207` 原子结算契约。
  - `passStory`（`508`）推进 `current.mission_id` 时同步触发 `emitModelEvent(model, 'mission.progress', { previous, completed: id })`。
- `personal-server/game/peak-tower-battle.mjs`：
  - 接入 `effectiveFightLineupType` 与 `simulateMultiTeamEncounter`，打通 1151–9000 层 2–5 队爬塔战斗与同步/异步结算，并合入线上 `onWin` 回调钩子消除仓库与线上差异。
- `personal-server/game/elite-mission-battle.mjs`：
  - 修正 `BATTLE_RESULT.LOSS` 常量并统一复用 `effectiveFightLineupType` + `simulateMultiTeamEncounter`。
- `personal-server/test/mission-fight-all-stages.test.mjs`（新增）：全表不变量与端到端多波/多队及真实 TCP 回归测试。

## 验证等级

- **组件与临时 TCP 测试**：
  - `mission-fight-all-stages.test.mjs`（4/4）+ `mission-fight-service.test.mjs` + `journey-fidelity.test.mjs` + `elite-mission-fight-tables.test.mjs` + `battle-elitemission-loop.test.mjs` + `peak-tower-battle.test.mjs` + `battle-peaktower-loop.test.mjs` + `artifact-gateway.test.mjs` + `gameplay-gateway.test.mjs`（共 **74/74 全部通过**），以及 `pit-lord` / `world-boss` / `item-mission` 关联回归全部通过。
  - `npm run check:command-dispatch`：`total=1407, serviceRoute=1381, gatewayRoute=18, multiOwner=8, unrouted=0` 通过。
- **部署验证**：先提交并推送 `origin/main`，再备份命运一服原文件与在线 SQLite（`VACUUM INTO`），同步变更文件、`node --check` 冒烟后重启 `fate-covenant-realm-1@data-game.service`，核验服务 `active`、五端口（`18883` 仅回环）、SQLite `quick_check=ok` 与启动日志。
- **APK 真机验收**：待用户在命运一服真机挑战 10-10（`100210`）双波 Boss 战、观看 10-11 剧情并进入第 11 章验收。

## 防复发措施

- `personal-server/test/mission-fight-all-stages.test.mjs` 永久锁死：
  1. `MissionTable.Section` 全部 **3,491 关**（842 单波 + 1 双波 Boss `100210` + 2,640 多队 + 8 剧情）与 `PeakTowerFightTable` 全部 **9,000 层** 100% 通过 `resolveFightTeam`、NPC/Hero 映射与 `buildNpcSkillLoadout` 校验。
  2. `10-10`（`100210`）1v2 双波战败（第 1 波即停、`final_result === 2`、不推游标）与双波全胜（`team_count=102`、`9402700 → 9402800`、`207` 推进至 `100210` → `508` 过 `100211` → `110201` 通关）。
  3. 主线 2v2（`870201`）/ 3v3（`1270201`）/ 4v4（`1630201`）与爬塔 2v2（`1151`）/ 5v5（`4501`）全波通关、单队绕过拦截、跨队重复英雄拦截，以及真实临时 TCP `30205` `508` 实时推送 `7201` 与 `100209 → 100210 → 100211 → 110201` 重登持久化。

## 未验证项与已知边界

- 1v2 / 3v4 顺序车轮战当前各波以满状态开战（与 `EM1` 边界一致），若后续真机回放证明跨波需继承残血/怒气，再按实测证据扩展初始状态注入。
- `MissionTable.Boss`（`512` 对应的 `100101..101001` 独立章节 Boss 战）原 `Fight.10` 分片未随仓提取，按 R1 继续保持明确 fail-closed，不伪造敌阵。
