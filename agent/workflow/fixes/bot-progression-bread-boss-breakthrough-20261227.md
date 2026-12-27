# BOT3 — 人机养成、面包/体力优先级、638 突破传参、商店 207 cell_index 与恶龙悬赏补全

- 日期：2026-12-27
- 编号：`BOT3`
- 关联：`BOT1 / BOT2`、`ET1`、`MS2`、`MB1`、`AR1`、`AR2`

## 1. 现象与触发
- 线上命运一服全部 26 个人机：
  - `peak_tower_state` 全员 0 层（`events.jsonl` 显示每次挑战第 1 层 `fightTid: 1010001` 均在 2~3 回合战败 `result: 2`）；
  - `shop_purchases` 全员 0 条（从未在商店 `207` 买过面包或招募券）；
  - `hero_cells.break_level` 全员 0（最高级人机 `200001` Lv.21 仍为 6 个 Lv.19/0星/0突破）；
  - `mission_boss_clear` 全员 0 条（从未挑战恶龙悬赏）；
  - `first_week_goal_claims`、`growth_road_claims` 全员 0 条；
  - `every_task_claims` 620 条中有 618 条发生在 `ET1`（日常任务补团长经验）之前，叠加 `MS2`（扫荡经验）修复前的漏发，导致人机等级普遍停留在 Lv.15~21。

## 2. 证据路径
- 线上只读库 `/data/game/realms/1/data/game.local-only.sqlite`（`peak_tower_state`、`shop_purchases`、`hero_cells`、`every_task_claims`、`first_week_goal_claims`、`growth_road_claims`）与 `/data/game/realms/1/data/events.jsonl`。
- 源码：[bot-brain.mjs](../../../personal-server/bots/bot-brain.mjs)、[bot-gates.mjs](../../../personal-server/bots/bot-gates.mjs)、[bot-client.mjs](../../../personal-server/bots/bot-client.mjs)、[hero-progression.mjs](../../../personal-server/game/hero-progression.mjs)、[shop-service.mjs](../../../personal-server/game/shop-service.mjs)。

## 3. 根因
1. **`638` 英雄突破传参错误**：`bot-brain.mjs` 发送 `etfRpc(638, [cellIndex])`（单元素数组），而 `hero-progression.mjs:64` 要求裸整数 `cellIndex`，导致全员突破每次均被 `GameError(1)` 拒绝。
2. **商店 `207` 硬编码 `cell_index` 错位**：`shop-service.mjs:190` 按 `sort_weight` 排序货架（`2070101001` 的 `sort_weight=200`），`bot-brain.mjs` 传入硬编码 `cell_index: 2`（及 `1`）被 `shop-service.mjs:602` 以 `Shop cell does not match its item` 拒绝，导致 26 个人机 `shop_purchases = 0`。
3. **扫荡未按突破材料定向刷取**：`bestSweepTid` 只扫最高关，不刷 `UpStage` 所需突破材料（如 `122802` 仅掉落于 `30202`、`123002/123102` 掉落于 `70203/70204`）。
4. **核心玩法与免费资源链路缺失**：未在商店 `207` 优先买每日面包（`2070101001`，首份免费、每日上限 9 份）、未接入神秘商店 `91501/91503`（`FunOpen 1219`）、未挑战恶龙悬赏 `201`（`boss_tid: 1..10`）、未开随机箱 `159` / 合成碎片 `158`、未激活/升级/共鸣圣器 `37060/37070/37069`、未领七日指引 `67005/67004` 与成长之路 `69002/69001`、未领爬塔奖励 `1104/1111`；日常任务在会话末尾才领，错过当次提升团长等级上限再养成推图的闭环。
5. **历史 `ET1`/`MS2` 漏发经验**：人机 618/620 条日常任务及早期扫荡在修复前未获团长经验。

## 4. 修复内容与影响范围
- [bot-gates.mjs](../../../personal-server/bots/bot-gates.mjs)：新增 `MYSTERY_SHOP: 1219`（`70210`）与 `GROWTH_ROAD: 1035`（`30203`）门控。
- [bot-client.mjs](../../../personal-server/bots/bot-client.mjs)：登录快照透出 `mission`（含 `boss_bin`）、模块 `50`（`artifacts`/`artifactFetters`）与模块 `162`（`mysteryShop`）。
- [bot-brain.mjs](../../../personal-server/bots/bot-brain.mjs)：
  - 修复 `638` 为裸整数 `etfRpc(638, cellIndex)`，并将单次 `639` 升星轮次上限扩至 `18`；
  - 商店 `207` 全部改传 `cell_index: 0` 由服务端按 `shop_item_id` 解析，优先买满每日面包 `2070101001`（首份 0 钻必买、后续按钻石余量买至 9 份），单次吃面包上限提升至 `12`（体力 `< 1500`）；
  - 新增 `findNeededBreakthroughSweep` 定向扫荡缺失突破材料关卡，再扫最高关拿满团长经验；
  - 新增神秘商店 `91501/91503`（面包与流派/上阵核心英雄碎片）、恶龙悬赏 `201`（`boss_tid: 1..10`）、开箱/合片 `159/158`、圣器激活/升级/共鸣 `37060/37070/37069`、七日指引 `67005([])/67004([])`、成长之路 `69002/69001` 与爬塔奖励 `1104/1111`；
  - 扫荡后立即领取日常/目标/七日指引/成长之路以当次抬升团长等级，再执行二次养成与推图。

## 5. 验证等级
- 单元测试 + 临时真实 HTTP/TCP 端到端测试：`node --test personal-server/test/bot-ecosystem.test.mjs`（3/3 通过，新增断言覆盖 `findNeededBreakthroughSweep`、`MYSTERY_SHOP`/`GROWTH_ROAD` 门控、真实 `shop_purchases` 购买 `2070101001`、真实 `hero_cells.break_level >= 1` 与 `first_week_goal_claims >= 1`）。
- 命令派发审计：`npm run check:command-dispatch --prefix personal-server`（`unrouted: 0`）。
- 线上部署：随本轮合入 `origin/main` 后部署至命运一服并校验服务/五端口/SQLite 完整性（APK 真机待用户验收）。

## 6. 防复发措施
- `bot-ecosystem.test.mjs` 永久断言真实 bot 会话后必须存在 `shop_purchases(shop_id=207, shop_item_id=2070101001) >= 1`、`hero_cells(break_level >= 1) >= 1` 与 `first_week_goal_claims >= 1`，防止 `638` 参数类型或 `1201` `cell_index` 再次静默失败。
- 写入 `BUG-MEMORY.md` `[BOT3]`。

---

## 7. 二期扩展（`BOT4`：模块化拆分 + 魔王讨伐战/深渊首领/全免费活动 + 零跳过策略）
- **模块化拆分**：新增 [bot-pve.mjs](../../../personal-server/bots/bot-pve.mjs)（恶龙悬赏、勇士之塔+领奖、魔王讨伐战 `91801→201→91803/91805→91802`、深渊首领 `92804→201→92801`）与 [bot-activities.mjs](../../../personal-server/bots/bot-activities.mjs)（在线礼包 `37010`、开服宝箱 `69301/69302`、功能手册 `82301`、排行成就 `43101`、公主历练 `69007/69006`、钻石储蓄罐 `110201/110202`、免费特权 `110601`）。
- **零跳过最优策略**：[bot-persona.mjs](../../../personal-server/bots/bot-persona.mjs) 全档位 `skipStaminaBuyChance = 0`、`skipArenaChance = 0`，保证全档位策略最优、仅由预算差异产生战力与排行梯队。
- **登录快照扩展**：[bot-client.mjs](../../../personal-server/bots/bot-client.mjs) 透出模块 `164`（`worldBoss`）、模块 `183`（`actFrameIds`）、模块 `530`（`pitLord`）并导出 `encodeEtf`。
- **验证**：`node --test personal-server/test/bot-ecosystem.test.mjs` 3/3 通过（新增端到端断言 `world_boss_daily(damage > 0) >= 1`、`pit_lord_state >= 1` 与全档位零跳过不变量）；`check:command-dispatch` 通过（`unrouted: 0`）。

---

## 8. 三期扩展（`BOT5`：全维度战力拉满 + 巅峰对决/竞技场大赛/挂机收菜）
- **新增 [bot-develop.mjs](../../../personal-server/bots/bot-develop.mjs)**：
  - 英雄图鉴首次领奖 `655` + 一键升级 `645` + 英雄羁绊 `654` + 热门阵容 `91402` + 装扮图鉴 `76008`；
  - 5 星英雄觉醒 `640`（`pb_hero_wake_req` 按 `UpStarCost` / `UpStarStone` 自动配石觉醒）；
  - 装备锻造 `1002`（多轮拉满）+ 装备强化 `1001`（`pb_equip_level_up_req`）；
  - 圣器完整链：碎片激活/升星 `37060` + 升级 `37070` + 突破 `37071` + 共鸣 `37069` + 圣器图鉴 `37073`；
  - 精灵碎片激活/升星 `93701` + 精灵图鉴 `93703`。
- **扩展 [bot-pve.mjs](../../../personal-server/bots/bot-pve.mjs) 与 [bot-activities.mjs](../../../personal-server/bots/bot-activities.mjs)**：
  - 巅峰对决 `88505`（挑战）+ `88502/88503`（每日/赛季奖励）；
  - 竞技场大赛 `83303`（报名）+ `83305/83313`（战斗/任务奖励）；
  - 挂机收菜与免费快速挂机：`78202/78201`（`pb_hook_gather_or_preview_req` `type_list: [10, 27]`）+ `78203`（`pb_hook_fast_gather_req`）。
- **验证**：`node --test personal-server/test/bot-ecosystem.test.mjs` 3/3 通过（新增端到端断言 `hook_state >= 1` 与 `tournament_role >= 1`）；`check:command-dispatch` 通过（`unrouted: 0`）。
