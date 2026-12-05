# RK1 活动排行榜未上榜、`TypeConfig` 索引错位与世界 Boss `self_rank` 固定为 0

日期：2026-12-06

## 现象与触发

- 用户反馈：服务器只有自己一个人，按理所有活动排行榜都应该是第一，但实际查看多个活动榜/冲榜时未上榜或排序异常。
- 触发接口：统一排行查询 `2000/2002/2008/2011`（`RankService`）、冲榜任务领取 `79104`（`SprintService`）及世界 Boss 击杀领奖 `91803`（`WorldBossService`）。

## 证据路径

- `personal-server/game/rank-service.mjs`：`configFor()` 曾用 `tables.typeConfigs.get(rankId)`，而 `RankTable.Config`（312 行）到 `RankTable.TypeConfig`（284 行）的外键是 `config.type`（311/312 行 `config.type !== rankId`，70 行用 `rankId` 查不到）；且 `TypeConfig.max_rank === 0`（6 个类型，含 `TypeConfig[36]` `SWAP_ARENA`）被 `Math.max(1, 0)` 误截断为 1。
- `personal-server/game/rank-service.mjs`：`authoritativeScores()` 此前只同步 5 个常驻榜（`10/31/44/3/2`），`ranks.recordScore()` 全库 0 处调用，导致冲榜积分道具（`SprintRankTask.rank_score_item`: `1581000/1591000/1611000/1601000` 对应 `rankType 265/266/267/268`）、开服冲榜（`28/29`）、精英主线（`18`）、圣器总星（`47`）、交换竞技场（`53`）、跨服熔岩之塔（`108`）均无 `rank_entries` 记录。
- `personal-server/game/world-boss-service.mjs`：`receive()` 中 `rank_list[0].self_rank` 曾硬编码为 `0`。

## 根因

1. `RankTable.Config → TypeConfig` 索引键误用 `rankId` 而非 `config.type`，且 `max_rank=0`（无上限）被截断为 `1`。
2. `rank-service.mjs` 未从权威存档同步冲榜积分道具及其他已落地的养成/玩法进度，导致 `rank_entries` 为空。
3. `world-boss-service.mjs` 未按 `world_boss_daily` 伤害榜计算 `self_rank`。

## 修复内容与影响范围

- `personal-server/game/rank-service.mjs`：
  - `configFor()` 改按 `Number(config.type ?? rankId)` 查询 `TypeConfig`（312/312 全命中），并兼容仅存在于 `TypeConfig` 的榜（如家园 `392/402`）；`max_rank === 0` 按无上限处理（`Math.max(showCount, 5000)`）。
  - `authoritativeScores()` 补齐四类权威榜同步：
    1. 开服与限时高频榜：招募冲榜（`23`）、冲榜积分道具榜（`265/266/267/268`）、开服阵容等级/战力（`28/29`）、竞技场/冠位/锦标赛与跨服冲榜（`1/53/95/100/101/152/178/193/194`）、寻宝（`19`）。
    2. 大厅养成常驻榜：精英主线（`18`）、圣器星级（`47`）、跨服熔岩之塔（`108`）、装备（`45`）、圣遗物数量与战力（`46/14`）、魔灵（`115`）、秘宝（`119`）、时光圣殿（`16`）、英雄养成（`97`）及六阵营单英雄战力榜（`4/5/6/7/8/39`）。
    3. 小游戏与家园活动榜：`minigame_act_state` 中的烘焙小屋总/日榜（`439/440/441/442`）、打地鼠（`233`）、三消总/日榜（`281/282/424`、`275/276/423`）、大富翁（`286/288/307`）、梦境试炼（`283/290/293/299`）、蘑菇怪（`227`）、家园（`392/402`）；新号空表安全跳过，日榜跨 05:00 业务日自动清零。
- `personal-server/game/guild-activity-service.mjs`：`83107` 公会红包榜改为按 `guild_activity_events` 聚合真实记录。
- `personal-server/game/activity-settlement-families.mjs` + `gateway.mjs`：新增烘焙小屋排行榜结算家族（`baking`），支持快照 `rank_entries` 并按 `BakingActTable.RankAward` 幂等下发排名奖励邮件。
- `personal-server/game/world-boss-service.mjs`：
  - `receive()` 按 `world_boss_daily` 累计伤害降序计算真实 1-based `self_rank`。
- `personal-server/test/rank-service.test.mjs` 与 `personal-server/test/boss-rank-services.test.mjs`：
  - 修正旧测试把 `SWAP_ARENA (53)` 当降序榜的错误断言，改用 `ARENA (1)` 验降序、`SWAP_ARENA (53)` 验升序与 `max_rank=0` 不截断；新增冲榜积分道具榜与扩展进度榜回归；新增世界 Boss `self_rank === 1` 断言。

## 验证等级

- **组件与临时 TCP**：通过。`node --test test/rank-service.test.mjs test/boss-rank-services.test.mjs test/item-rankachieve-service.test.mjs` 共 24/24 通过。
- **部署**：未部署（仅合入 `main`）。
- **APK 真机**：未验收。

## 防复发措施

- 在 `rank-service.test.mjs` 固定验证 `Config.type → TypeConfig` 方向（`SWAP_ARENA 53` 升序、`ARENA 1` 降序）、`max_rank=0` 不截断及冲榜积分道具 `265/268` 自动上榜。
- 在 `BUG-MEMORY.md` 登记 `RankTable.Config.type` 外键规则与 `max_rank=0` 语义。

## 未验证项与已知边界

- 原版表本身的上榜门槛（`min_rank_value >= 1`、`min_valid_score`、`SprintType.condition_limit`）以及交换竞技场机器人占位仍按原版规则保留，未在单人服强行绕过。
- 尚未有独立权威数据源的活动榜（如公会红包榜、部分小游戏榜、无专属统计字段的限时活动榜）及活动结束自动结算发奖邮件仍需按具体活动逐项补齐。
- 尚未部署到实时服或进行 APK 真机验收。
