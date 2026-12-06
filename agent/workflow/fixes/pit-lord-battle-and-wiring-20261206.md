# PL1：深渊首领（PitLord）开始挑战报“配置出错”与全链路接线修复（2026-12-06）

## 现象与触发

- **用户反馈**：深渊 boss 点击“开始挑战”显示“配置出错了”，并要求核查整个活动是否都已接线。
- **线上触发日志**（命运一服 `140.143.142.251`，PID `244634`，`2026-12-06 18:07:53` 与 `18:08:35`）：
  - 客户端发送 `type=201`（`fight_req`），`fight_tid=9500009`，`req` 为 ETF 整数 `2001`（`PitLordTable.Level.tid=2001`）。
  - 服务端返回 `errCode=5, message="Only ordinary mission fights are implemented"`。

## 证据路径

- 客户端脚本与表资产（`analysis/scratchpad/time-temple-20261108/project/`）：
  - `PitLordMgr.lua.bin`（P32 开战发送 `201` + `fight_tid` + ETF `level_id`；P33 `OnFightOver` 解包 `stm.stm_data` 为 `pb_pit_lord_fight_rsp`）。
  - `PitLordData.lua.bin`（P0 登录模块 `530` 解包 `pb_pit_lord_sys`；P12 排行榜查 `RankTable` `113/114/171/172/228`；P13/P14 `free_award` 用 `FlushTime.IsSameDay(free_award, TimeKit.NowSec())`、`last_fight_day_index` 对齐 `FlushTime.NowDay()`）。
  - `FightTable.Fight.950` / `FightTable.Team.280` / `FightTable.Fighter.28`（全部 32 场深渊首领战 `9500001..9500032`，`type=99`，`lineup=[65, 78, 79, 80]`，全部 32 队可 100% 经 `resolveFightTeam` 解析）。
  - `Npc_Ability`：深渊首领 NPC（如 `9405100`/`9404700`/`9405200`/`9404800`/`9405300`/`9404900`）全部主动技能为 `type=2`（无 `type=1` 普攻槽）。
- 协议定义：`pit_lord.db/net.proto.bin`（`pb_pit_lord_sys`、`pb_pit_lord`、`pb_pit_lord_fight_rsp`）。

## 根因

1. **缺少 `201`/`207` 深渊首领战斗分流与表资产**：`gateway.mjs` 仅将 `eliteBattle` 与 `peakTowerBattle` 传入 `createMissionFightService`，未提取 `FightTable.Fight.950`（`9500001..9500032`）且未接 `pitLordBattle`，导致所有深渊首领开战回落到普通主线校验报 `code 5`。
2. **NPC 技能加载器拒绝全 `type=2` 首领 NPC**：`hero-skill-loadout.mjs` 的 `buildNpcSkillLoadout` 调用 `selectFightActionIds` 强求 `type===1` 普攻，而 6 个深渊首领/爪牙 NPC 仅配置 `type===2` 主动技能，导致真实开战抛 `Battle normal action configuration missing`。
3. **登录模块 `530` 未下发且 `pit-lord-service.mjs` 状态/时间/榜号多处缺口**：
   - `gateway.mjs` `909103` 登录未写入模块 `530`（`PitLordMgr`）且创建 `createPitLordService` 未传 `serverOpenedAt`。
   - `statePb` 原代码用 `[...tables.levels.values()].slice(0, 4)` 错发了 `1001..1004`（全为首领 1）且硬编码 `max_damage=0, level_max_award=0`，未持久化 4 名首领各自进度 `[1001, 2001, 3001, 4001]`。
   - `free_award` 原返回 `1/0` 而非 Unix 秒时间戳，与客户端 `FlushTime.IsSameDay` 不一致；`last_fight_day_index` 未按 `gameDayIndex`（05:00 北京业务日）记录。
   - 排行榜仅写入内部假榜号 `990001`，未同步 `RankTable` 真实深渊首领榜 `113/114/171/172/228`。

## 修复内容与影响范围

- `tools/extract-pit-lord-fight-table.mjs` + `personal-server/assets/tables/PitLordFightTable.data.json.gz` + `personal-server/config/pit-lord-fight-tables.mjs`：提取全部 32 场 `Fight`（`9500001..9500032`）、32 队 `Team`（`2800101..2800408`）与 72 条 `Fighter`。
- `personal-server/game/pit-lord-battle.mjs`：新增 `createPitLordBattle`（`type=99`），按外层 `fight_tid` + ETF `level_id` 精确匹配，按 `PitLordTable.Level.max_hp`（无尽模式 `×100`）配置守方总血量，计算 `turn_damage`，支持异步 `201→207` 与同步 `stm_type=1`，回包 `pb_pit_lord_fight_rsp`。
- `personal-server/game/pit-lord-service.mjs`：补齐 `PIT_LORD_MODULE_ID=530` `loginPayload`、4 首领独立持久化进度与解锁推进、伤害进度奖（`PitLordTable.ProgressAward`）同事务发奖、`last_fight_day_index`（`gameDayIndex`）、`free_award` 秒时间戳，以及真实 `RankTable` 榜号 `113/114/171/172/228` 同步；保留原 `92801..92804` 语义兼容。
- `personal-server/game/hero-skill-loadout.mjs`：`buildNpcSkillLoadout` 允许无 `type=1` 槽位的 NPC 回退到首个非天机 `type=2` 技能（玩家英雄仍严格要求 `type=1`）。
- `personal-server/game/mission-fight-service.mjs` & `personal-server/game/gateway.mjs`：`reportBattle` 支持 `defenderTotalHp`，接入 `pitLordBattle`，登录注入模块 `530`，传入 `serverOpenedAt`。

## 验证等级

- **组件与临时 TCP 测试**：
  - `test/pit-lord-battle.test.mjs`、`test/boss-rank-services.test.mjs`、`test/peak-tower-battle.test.mjs`、`test/battle-peaktower-loop.test.mjs`、`test/rank-service.test.mjs`：**28/28 通过**。
  - `test/mission-fight*.test.mjs` + `test/*skill*.test.mjs`：**526/526 通过**（3 skipped）。
  - `npm run check:command-dispatch`：`total=1407, unrouted=0` 通过。
- **部署**：合入 `origin/main` 后发布命运一服，待本轮部署校验完成更新。
- **APK 真机验收**：待用户真机点击深渊首领开战、领免费奖、查看排行榜验收。

## 防复发措施

- 新增 `personal-server/test/pit-lord-battle.test.mjs` 强制校验：32 场 `PitLordFightTable` 全量可解析、登录模块 `530` 四首领 `[1001, 2001, 3001, 4001]`、未解锁关卡拒绝、`201→207` 真实 NPC 战斗与 `turn_damage` 结算、满血通关发全部 5 档进度奖并推进 `2001→2002`、`92804` 幂等、以及 `2000 [113]/[228]` 排行榜真实伤害查询。

## 未验证项与已知边界

- 跨服双服/四服/神域分组（`CrossMgr`）在单服模式下均以本服 `server:1` 榜单承载；跨服定时日结推送仍按单服结算表执行。
- APK 真机视觉展示（战报回放动画、伤害进度条与结算弹窗）待用户实测确认。
