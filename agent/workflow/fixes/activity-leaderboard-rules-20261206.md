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

---

## 2026-12-06 复发复盘与修复（RK3：蜜雪儿蛋糕小店累计积分 5631/5632 未上榜）

### 现象与触发
- 用户反馈：蜜雪儿的蛋糕小店（烘焙小屋 `act_id=1101002`，`version=2`）累计积分已达 5631+，但排行榜第一不是自己。
- 触发接口：`2000`（`RankMgr.ReqRankData`）总榜请求 `[439]` 与日榜复合请求 `[[416, activityDay]]`。

### 证据路径
- 线上只读 SQLite（`/data/game/realms/1/data/game.local-only.sqlite`）：
  - `minigame_act_state` 全表记录（含 `baking:1101002`、`dream:1024001`、`monopoly:1039013`、`triple:1017015`、`homeland:1`）的 `kind` 列均为 `'main'`，活动家族前缀保存在 `act_key`（`<family>:<act_id>`）。
  - 线上 `role_id=1` 行 `baking:1101002`：`score=5632`、`daily_score=3828`、`day=8`（相对开服天数，非纪元日 `gameDayIndex`）、`updated=1796550791`、`updated_at='2026-12-06T09:53:11.000Z'`；而 `rank_entries` 中 `rank_id IN (416, 439, 440, 441, 442)` 为空。
- 客户端反编译（`BakingActEnterForm.lua.bin` proto 16/18、`BakingActUtil.lua.bin` proto 11-13、`RankTable.Config`）：
  - `BakingActTable.Version[2]`：`score_rank_key=439`（`Config[439].type=415`），`daily_score_rank_key=440`（`Config[440].type=416`）。
  - 总榜发送 `[439]`；日榜发送 `[[416, BakingActUtil.GetActivityDay(1101002)]]`，即 `rankId=416`、`periodKey='composite:<day>'`。

### 复发复盘（为何上一轮未拦住）
1. 上一轮测试手工 `INSERT` 了 `kind='baking'` 与纪元日 `day=dayNow`，未对齐 `minigame-act-service.mjs` 线上真实写入的 `kind='main'`、`act_key='baking:1101002'` 与相对天数 `day=ctx.day`（如 `8`）。
2. 上一轮仅测了 `2000 [440]`，未测客户端实际发送的复合日榜 `2000 [[416, day]]`（`Config[440].type = 416` 且 `periodKey = 'composite:<day>'`）。

### 根因与修复
- `personal-server/game/rank-service.mjs`：
  1. `collectMinigameScores` 改查 `SELECT act_key, kind, data, updated_at`，优先按 `act_key` 冒号前缀解析家族（兼容 `'baking'`/`'triple'`/`'triple_match'`/`'dream'`/`'dream_trial'`/`'monopoly'`/`'mushroom'`/`'gopher'`/`'homeland'`），避免全表 `kind='main'` 漏同步。
  2. 新增 `isSameMinigameDay(state, row.updated_at, currentDay)`：同时支持纪元日 `state.day === currentDay` 与 `minigame-act-service.mjs` 写入的相对开服天数（`< 10000` 时按 `state.updated` / `row.updated_at` 折算 UTC+8 05:00 业务日），跨日仍自动清零日榜。
  3. `addWithTypeMirror` 将每个小游戏榜分数同时镜像写入 `Config.tid` 与 `Config.type`（如 `439→415`、`440→416`）。
  4. `currentRows` 在复合 `periodKey`（如 `composite:2`）尚无分期专属行时回退读取 `DEFAULT_PERIOD` 权威行。
- `personal-server/test/rank-service.test.mjs`：新增贴合线上真实行格式（`act_key='baking:1101002'`、`kind='main'`、`day=8`、`updated`/`updated_at`）的回归测试，覆盖总榜 `[439]`、复合日榜 `[[416, 2]]` 及跨业务日自动清零。

### 验证等级
- **组件测试**：`node --test test/rank-service.test.mjs test/boss-rank-services.test.mjs test/item-rankachieve-service.test.mjs` 28/28 通过（0 失败）。
- **部署与远端冒烟**：已上线命运一服（`dcc30c4`），真实存档冒烟 `439=5632`、`[416,2]=3828`。
- **APK 真机**：待用户验收。

---

## 2026-12-06 同类榜全量排查补强（RK3b：梦中小屋 `homeland_act` 幸福值与安全 `TypeConfig` 镜像）

### 排查与根因
- 全量核查线上 `game.local-only.sqlite` 与 `RankTable.Config/TypeConfig` 后发现：
  1. 梦中小屋（`homeland_act`，如 `1085008`）权威状态存于 `exploration_act_state`（`module='homeland_act'`），原 `rank-service.mjs` 只查了 `minigame_act_state` 的 `homeland:1`（常驻家园，字段为 `prosperity`/`level` 而非 `score`/`lv`），导致梦中小屋幸福值榜（`402`/`392`）未同步。
  2. `RankTable.Config` 312 条中有 269 条的 `Config.type` 与其他 `Config.tid` 重合（如 `DiamondVein` 公会榜 `306` 的 `type=275` 与三消榜重合），而另有 42 条仅存在于 `TypeConfig`（`!configs.has(typeId) && typeConfigs.has(typeId)`，如 `36`/`30`/`22`/`415`/`416`）。
  3. 晶矿 `diamond` 仅配置 `guild_rank`（`TypeConfig.type=2` 公会榜），不可误用 `roleId` 写入个人行。

### 修复与验证
- `personal-server/game/rank-service.mjs`：
  - 新增 `collectExplorationActScores()` 读取 `exploration_act_state(module='homeland_act')`，按与 `exploration-act-service.mjs` 一致的 5 项幸福值公式（`task_score + favour_intimacy + albumScore + prosperity + rune_happiness`）同步到 `HomelandActTable.Version[act_id % 1000].rank_type`（`402`/`392`）；常驻家园 `homeland:1` 补读 `prosperity ?? level`。
  - 在 `authoritativeScores()` 末尾及 `addWithTypeMirror` 统一采用无碰撞镜像规则：仅当 `!configs.has(typeId) && typeConfigs.has(typeId)` 时镜像 `Config.type`，覆盖全部 42 个动态复合 `TypeConfig` 榜且杜绝跨榜覆盖。
- `personal-server/test/rank-service.test.mjs`：新增梦中小屋 `1085008` 复合查询 `[[402, 1085008, 1]]` 与 `SwapArena 53 → [[36, 1]]` 安全镜像测试，**29/29 通过**。

---

## 2026-12-06 真机验收发现与修复（RK4：排行榜显示 `[战区4]名字最多6个字` 占位符）

### 现象与触发
- 用户真机反馈：打开烘焙小屋等排行榜时，界面显示 Unity 预制体默认占位文本 `[战区4]名字最多6个字`。
- 触发接口：`2000`（`rank_to_client`）返回后，客户端未发起后续 `161`（`PlayerDataMgr.ReqDataListByType`）请求。

### 证据路径
- 客户端 `RankCommon.lua.bin`（`ParseRankData`）：
  1. 对 `rank_to_client.rank_list` 的每项执行 `Codec.DecodePB("rank_info", bytes)`（`rank.net.proto.bin`：`1:id, 2:rank_id, 3:rank(uint32), 4:value(uint64), 5:extra(bytes)`）。
  2. 若 `not string.isEmptyOrNil(rankInfo.extra)`，则对 `rankInfo.extra` 执行 `Codec.DecodeErl(extra)`（Erlang ETF，首字节 `0x83`）。
  3. 解析完 `rank_list` 后，再通过 `PlayerDataMgr.ReqDataListByType`（命令 `161`）批量拉取角色昵称、头像、头像框等 `pb_player_info`。
- 服务端旧代码（`rank-service.mjs`）：
  1. `boardValue()` 错误使用数据库结构 `pb_rank_obj`（`rank.db.proto.bin`：`1:id, 2:value, 3:extra(bytes)`）打包 `rank_list`，导致字段 3 线型冲突（`bytes` vs `uint32 rank`），客户端 `DecodePB("rank_info")` 直接失败并中断渲染。
  2. `rowInfo()` 将 `pb_player_info`（首字节 `0x08`）写入 `rank_info.extra`，即使外层解码成功也会在客户端 `DecodeErl` 崩溃。
  3. `playerExtra()` 对已为 base64 字符串的 `role.nick_name` 直接做 UTF-8 `Buffer.from`，导致库内 `extra` 昵称被双重编码。

### 修复与验证
- `personal-server/game/rank-service.mjs`：
  - `boardValue()` 改用 `codec.pack('rank_info', rowInfo(row, rankId, index + 1))` 编码 `rank_to_client.rank_list`。
  - 新增 `rankInfoExtra(raw)`：仅放行首字节为 `0x83` 的合法 Erlang ETF，否则返回空 `Buffer.alloc(0)`，杜绝 `DecodeErl` 崩溃。
  - `playerExtra()` 对字符串 `role.nick_name` 按 `base64` 解码还原真实 UTF-8 昵称。
- `personal-server/test/rank-service.test.mjs`：`objs()` 改按客户端真实契约 `rank_info` 解码，新增 `id`/`rank_id`/`rank`/`value`/`extra` 断言；`rank-service` + `boss-rank-services` + `item-rankachieve-service` + `hero-progression` 共 **50/50 通过**。
