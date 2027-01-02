# R9 / R10 / DG4 / GT1 / SH4 招募心愿、半神常驻抽卡与峡谷飞车修复（2027-01-02）

## 现象与触发

1. **R9 — 冒险招募心愿单次日 05:00 未刷新**：
   - 用户反馈（2027-01-02）：冒险招募（`draw_lib=1`）当天心愿实现并显示“已完成”后，次日未恢复可用状态。
   - 线上只读证据（`/data/game/realms/1/data/game.local-only.sqlite` 角色 `700001` 模块 `10` 槽 `2` `pb_hero_draw_info`）：`draw_lib=1` 的 `daily_flush_time=1798848000`、`daily_draw_count=0`、`daily_ssr_draw_num=0`，但 `wish_hero_list` 仍残留旧日 `draw_num`（`4030501: 3`、`4030401: 1`、`3030501: 1`）。
2. **R10 — 精英招募天极（`quality=60`）心愿永远抽不中（实际概率 0%）**：
   - 用户反馈（2027-01-02）：精英招募（`draw_lib=2`）抽了一百多次全部是 SSR 心愿英雄，天极心愿（`2040201`）一次未中。
   - 根因核查：`recruit-pool-rules.mjs:buildRecruitPoolCatalog` 执行 `rule.qualityWeights.filter(([quality]) => byQuality.get(quality).length > 0)`，因普通随机池 `byQuality.get(60)` 排除了 `NEW_HERO_EXCLUSIVE_GROUP` 为空数组，把 `[60, 50]` 整个删掉，导致玩家即使解锁第 3 槽并选中天极心愿 `2040201`，`pickQuality` 也永远不会摇出 `quality=60`。
3. **DG4 — 常驻半神招募（`draw_lib=226`）报“参数出错”（`errCode: 1`）**：
   - 线上日志（`/data/game/realms/1/data/events.jsonl` `2027-01-02T02:23:35Z` / `02:23:45Z`，`seq 76/79`，`type: 601`）：`fantasy_shared_draw_rejected`，`code: 1`，`message: "Invalid activity tid"`。
   - 根因核查：`gateway.mjs` `fantasySharedDraw.onDraw` 的 `detail.pool === 'resident_fantasy'` 无条件调用 `fantasyEquipAct.recordDraw(model, { count }, currentRelicActivityId('fantasy', model, detail.seconds))`，无限时幻武活动开启时 `currentRelicActivityId('fantasy')` 返回 `0`，触发 `fantasy-act-shared-service.mjs` `integer(0, 'activity tid', { min: 1 })` 抛 `GameError(1, 'Invalid activity tid')`。
4. **GT1 / SH4 — 峡谷飞车日常活跃度未同步日常任务，且兑换商店空白**：
   - 根因核查：
     - `exploration-act-service.mjs:loginModules` 打包模块 `145`（`pb_weekend_bonus`）时硬编码 `active_progress: 0, active_ref_time: 0`，未同步模块 `91` 槽 `0`（`pb_daily_task.vitality`）当日活跃度。
     - `gateway.mjs` 登录模块 `14` 未预载峡谷飞车兑换商店 `5080001` / `508`（`WeekendBonusTable.Shop[1].shop_group=5080001` → `Shop 508` 13 件商品），客户端直接读登录缓存而未发 `1202` 导致兑换页为空。

## 修复范围

- [recruit-pool-rules.mjs](../../../personal-server/game/recruit-pool-rules.mjs)：
  - 为 `RECRUIT_POOL_RULES[1].wish` 增加 `dailyLimitPerSlot: 1`。
  - `buildRecruitPoolCatalog` 保留有心愿候选的品质权重（如 `lib=2` 的 `[60, 50]`），`availableQualityWeights`/`pickQuality` 支持传入 `eligibleQualities` 动态按当前是否有可用候选过滤（未选天极心愿时不摇 `60`、绝不替代限定英雄；选中且解锁天极心愿时按原表权重 `[60, 50]` 正常产出，基础 0.5%、保底 `50/450 ≈ 11.11%`）。
- [recruit-service.mjs](../../../personal-server/game/recruit-service.mjs)：
  - `refreshDailyState` 改为按游戏日 05:00（`gameDay`/`gameDayIndex`）跨日重置，跨日清空 `dailyLimitPerSlot > 0` 卡池的 `wish_hero_list`/`extra_wish_list` `draw_num`，并对 `daily_draw_count === 0 && daily_ssr_draw_num === 0` 的存量旧档自动清零残留 `draw_num`。
  - `drawOne` 先收集当前解锁且未达当日上限的 `wishCandidatesByQuality`，据此构造 `eligibleQualities` 传给 `pickQuality`。
- [gateway.mjs](../../../personal-server/game/gateway.mjs)：
  - `fantasySharedDraw.onDraw` 中 `resident_fantasy` 仅在 `currentRelicActivityId('fantasy', model, detail.seconds)` 有效（非 0）时才调用 `fantasyEquipAct.recordDraw`。
  - 登录模块 `14` 预载 `shop.shopInfo(5080001)` 与 `shop.shopInfo(508)`。
- [exploration-act-service.mjs](../../../personal-server/game/exploration-act-service.mjs)：
  - 模块 `145`（`pb_weekend_bonus`）从模块 `91` 槽 `0`（`pb_daily_task.vitality`）读取当日活跃度写入 `active_progress`，并将 `active_ref_time` 设为 `gameDay(stamp)`。
- 回归测试：[recruit-service.test.mjs](../../../personal-server/test/recruit-service.test.mjs)（`R9` + `R10`）、[six-fixes-20270102.test.mjs](../../../personal-server/test/six-fixes-20270102.test.mjs)（`GT1 / SH4`）、[relic-divine-gateway.test.mjs](../../../personal-server/test/relic-divine-gateway.test.mjs)（`DG4`）。

## 验证等级

- **组件与回归测试**：`recruit-service.test.mjs`、`six-fixes-20270102.test.mjs`、`relic-divine-gateway.test.mjs`、`time.test.mjs` 及 `npm run check:command-dispatch` 全通过。
- **部署验证**：先提交推送 `origin/main`，在线 `VACUUM INTO` 备份 SQLite 与原发布文件后部署至 `/data/game/realms/1/release`，重启 `fate-covenant-realm-1@data-game.service` 并校验健康、五端口（`18883` 仅回环）与 SQLite 完整性。
- **APK 真机验收**：待用户重登验证冒险招募心愿刷新、精英招募天极心愿、常驻半神招募与峡谷飞车活跃度及兑换商店。

## 防复发措施

- 冒险招募心愿单每日 05:00 重置、精英招募天极心愿权重保留与按需 `eligibleQualities` 门控、常驻半神抽卡无活动时不抛 `Invalid activity tid`、峡谷飞车模块 `145` 活跃度与模块 `14` `5080001/508` 预载均纳入自动化回归测试。
