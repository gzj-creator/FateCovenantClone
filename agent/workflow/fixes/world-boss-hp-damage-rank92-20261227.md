# WB3 魔王讨伐战（世界 Boss）一回合打死退出、历史伤害卡在 94485 且排行无法上榜

## 现象与触发

- 时间：2026-12-27 21:06–21:07（UTC+8，对应线上日志 `2026-12-27T13:06:00Z`–`13:07:06Z`）
- 用户反馈：魔王讨伐战只能打二十万就退出，个人历史伤害还显示 `94485`，另外排行也上不了。
- 触发链路：
  - `13:06:17.234Z`（`type=201 seq=61`）挑战当日世界 Boss 1（`fight_tid=9300025`），`world_boss_fight_started` 记录 `rounds: 1, actionCount: 14, damage: 94485, isEffectAtk: true`。
  - `13:06:29.008Z`（`type=201 seq=70`）再次挑战，同样 `rounds: 1, damage: 94485, isEffectAtk: false`。
  - `13:06:15`、`13:06:27`、`13:06:36`、`13:06:38`、`13:07:06` 五次 `type=2000`（`bytes: 9`）查询排行，服务端均返回 6 字节空榜（`payloadBytes: 6, boardCount: 1`）。

## 证据路径

- 线上日志：`/data/game/realms/1/data/events.jsonl`（连接 `92aeb5ea-c6ef-413b-a3ce-fd6c0f55ca1f` 与 `88cdeee2-eb14-4a85-b92a-84d4828d9a46`）
- 线上只读 SQLite：`/data/game/realms/1/data/game.local-only.sqlite`（`world_boss_state`、`world_boss_daily`、`rank_entries`）
- 配置表与代码：
  - `personal-server/assets/tables/WorldBossFightTable.data.json.gz`（`9300025` → `Team 92002` `team_lv=300` `npc=[9401700]`，`resolveFightTeam` 解析 `NpcAttr[300]` 得静态血量 `ACTOR_ATTR.HP = 94485`）
  - `personal-server/game/battle-engine.mjs:419,434-456`（伤害事件结构为 `{ kind: 'damage', id, harms: [{ aimId, srcId, value, dodged, ... }] }`）
  - `personal-server/assets/tables/RankTable.data.lua.json`（`Config 92` / `TypeConfig 76` `server_type=1, cross_type=0, type=1, max_rank=5000` 为单服魔王讨伐战榜；`Config 187` / `188` 为跨服榜 `server_type=2`）
  - 通过五次 `type=2000` 响应帧的 `frameSha256`（如 `seq=10` 的 `e846de4920302146d150ecf9598f16193fb95d665b270e42bb6a22467d1df278`）精确匹配确认客户端单服状态（`cross_state=0`）请求的是 `rank_id = 92`。

## 根因

1. **Boss 战斗血量未放大导致第 1 回合被打死退出**：`world-boss-battle.mjs` 构造 `encounter` 时未传 `defenderTotalHp`，导致世界 Boss 直接沿用 `NpcAttr[300]` 静态血量 `94,485`；玩家 6 人队第一回合打出约 20 万伤害即把 Boss 击杀，触发 `!living(defenderTeam).length` 提前结束战斗退出。
2. **伤害汇总读错事件字段导致历史伤害卡在 `94485`**：`world-boss-battle.mjs` 的 `sumSimulationDamage(simulation)` 读取了不存在的 `event.targetId` / `event.damage`，未遍历 `battle-engine.mjs` 输出的 `event.kind === 'damage'` 下的 `event.harms`（`harm.aimId` / `harm.value`），事件累加恒为 `0`，被迫回退到 `def.maxHp - def.hp = 94485 - 0 = 94485`。
3. **单服排行榜 `rank_id = 92` 漏同步**：`rank-tables.mjs` / `rank-service.mjs` 只写了跨服榜 `WORLD_BOSS (187)` 与 `CROSS_WORLD_BOSS (188)`，遗漏了单服魔王讨伐榜 `WORLD_BOSS_LOCAL (92)`；同时 `rank-service.mjs` 在 `world_boss_daily > 0` 时未再取 `world_boss_state.maxDamage` 较大值（导致当日无效攻击刷高伤害后排行不更新），且 `world-boss-battle.mjs` 结算后未主动调用 `rankService.synchronize()`。
4. **伤害宝箱漏发与跨日攻击次数未重置（追加修复）**：`world-boss-service.mjs` 的 `recordFight` 在有效攻击（`isEffectAtk === true`）时仅发放了 `boss.alive_award`，未按 `WorldBossTable.Damage`（576 行全为确定性权重）与 `Const.damage_box`（`[1621200, 1521200, 1511200]` 蓝/紫/橙宝箱）结算发放伤害宝箱；同时 `atkDay` 误用 `schedule.refreshDay`（期号起始日）而非 `schedule.day`（当前业务日），导致多日 Boss 期间每日 1 次有效攻击次数不会跨日重置。
5. **剩余挑战次数恒显 1 且红点常亮（追加修复）**：`world-boss-service.mjs` 的 `personPb`、`previewFightResponse`、`recordFight` 三处将 `pb_count_flush` 的字段名误写为 `time` 而非 proto 定义的 `flush_time`，protobuf 编码时静默丢弃导致下发 `flush_time = 0`，客户端判定每日计数已过期而将本地已用次数重置为 0，从而一直显示“剩余次数 1”并常亮红点。

## 修复内容与影响范围

- [personal-server/game/world-boss-battle.mjs](../../../personal-server/game/world-boss-battle.mjs)：
  - 新增 `DEFAULT_WORLD_BOSS_BATTLE_HP = 100000000000000`，向 `reportBattle` 的 `encounter` 传入 `defenderTotalHp = Math.max(DEFAULT_WORLD_BOSS_BATTLE_HP, Number(target.boss.base_hp ?? 0))`，防止 Boss 在单场挑战中被一回合击杀退出。
  - 修复并导出 `sumSimulationDamage(simulation)`，正确遍历 `event.kind === 'damage'` 的 `event.harms`（排除 `dodged` 与攻方目标），并与 `hpLost` 取最大值。
  - 接收可选 `rankService`，在同步（`stm_type=1`）和异步（`207`）结算提交后即时调用 `rankService.synchronize()`。
- [personal-server/config/rank-tables.mjs](../../../personal-server/config/rank-tables.mjs)：新增 `RANK_IDS.WORLD_BOSS_LOCAL = 92`。
- [personal-server/game/rank-service.mjs](../../../personal-server/game/rank-service.mjs)：世界 Boss 伤害取 `world_boss_daily` 与 `world_boss_state.maxDamage` 的较大值，并同步写入 `WORLD_BOSS_LOCAL (92)`、`WORLD_BOSS (187)` 与 `CROSS_WORLD_BOSS (188)`。
- [personal-server/game/gateway.mjs](../../../personal-server/game/gateway.mjs)：创建 `worldBossBattle` 时注入 `rankService: ranks`；同步刷新 `personal-server/config/command-dispatch-audit.json`。
- [personal-server/game/world-boss-service.mjs](../../../personal-server/game/world-boss-service.mjs)：新增 `damageBoxAwards(boss, dmgBig)`，在有效攻击（`isEffectAtk === true`）时按 `WorldBossTable.Damage` + `Const.damage_box`（`[1621200, 1521200, 1511200]`）与 `boss.alive_award` 一并发放并返回 `pb_world_boss_atk_back.res.changes`；将 `atkDay` 及 `personPb.atk_count` 改为按 `schedule.day` 每日刷新（保留 `world_boss_daily.day_index = schedule.refreshDay`）。

## 验证等级

- 组件测试：通过（`world-boss-and-red-envelope.test.mjs`、`boss-rank-services.test.mjs`、`rank-service.test.mjs` 共 26/26 通过；`npm run check:command-dispatch` 通过，`unrouted: 0`）。
- 临时 TCP 测试：通过（`world-boss-and-red-envelope.test.mjs` 真实握手执行 `201/207` 世界 Boss 战斗，断言 Boss `max_hp >= 1e14`、`final_hp > 0`，并立即通过 `2000` 查询 `[92]`、`[187]`、`[188]` 均返回 `self_rank=1` 且 `self_value === max_damage`）。
- 全量快测：`npm test --prefix personal-server`（`fast` 143 文件）`tests=834, pass=827, fail=0, skipped=7`。
- 部署验证：待执行（合入 `origin/main` 后备份并部署至命运一服）。
- APK 真机验证：未验收（待用户重进魔王讨伐战复测战斗回合、伤害记录与单服排行）。

## 防复发措施

- 在 [personal-server/test/world-boss-and-red-envelope.test.mjs](../../../personal-server/test/world-boss-and-red-envelope.test.mjs) 新增单元测试锁定 `sumSimulationDamage` 对 `battle-engine.mjs` `{ kind: 'damage', harms: [{ aimId, value }] }` 的真实累加（覆盖溢出伤害、闪避与攻方受击过滤），并在 `201/207` 与临时 TCP 回归中锁定 Boss `max_hp >= 1e14`、`final_hp > 0` 以及 `2000([92/187/188])` 上榜结果。
- 写入 `agent/workflow/fixes/README.md` 与 `agent/workflow/fixes/BUG-MEMORY.md`。

## 未验证项和已知边界

- 存量线上角色 `700001` 此前已记录的 `94485` 伤害会在重登或刷新排行榜时同步到单服榜 `92`，玩家再次挑战打出更高伤害后将自动刷新 `max_damage`、`history_max_damage` 与单服榜 `92` 分数。
- APK 真机视觉验收待用户完成。
