# DG1：半神招募（常驻 226 与限时 DemigodDraw）点击报配置出错（errCode 5）

- 日期：2027-01-01
- 编号：DG1
- 状态：服务端修复与本地测试完成，待合入 `main` 并部署命运一服；APK 真机待用户验收

## 1. 现象与触发

- 用户反馈：`半神招募点击配置出错`。
- 线上触发记录（`/data/game/realms/1/data/events.jsonl`，`2027-01-01T05:40:35.757Z`–`05:41:05Z`，`seq=39/42/43/45`）：
  ```json
  {"event":"fantasy_shared_draw_rejected","type":601,"seq":39,"code":5,"message":"Resident fantasy draw group 60101 has no configured rewards"}
  ```
- 玩家在半神常驻招募（`FunOpen 1530`、`HeroTable.Draw[226]`，消耗 `808002`）点击招募发送 `type: 601`（`pb_draw_hero { draw_lib: 226 }`）时，服务端返回 `errCode: 5`（客户端提示“配置出错”）。
- 同步审计发现：限时半神招募（`DemigodDraw` 全部 38 个版本、26 个 `draw_lib`、56 个组，如 `draw_lib: 94` / 组 `10076`）存在完全相同的 `DrawGroup.lib_range: []` 空组阻断问题；此外常驻池解锁 100 抽多心愿槽（`FantasyDrawNormalWish` 4 槽）后，未注入 `pickWish` 时多心愿选择也会抛 `errCode: 5`（`Resident fantasy wish selection is ambiguous`）。

## 2. 证据路径

- 线上日志：`/data/game/realms/1/data/events.jsonl`（`fantasy_shared_draw_rejected`，`type=601`，`code=5`，`Resident fantasy draw group 60101 has no configured rewards`）
- 静态表资产：
  - `HeroTable.Draw[226]`：`cost_item=[808002]`、`most_draw_count=5`、`guaranteed=103`（`guaranteed_num=40`）、`group_weight=169`
  - `DrawLibWeight[169]`：`weight_group=[[300, 60101], [9700, 60102]]`、`guaranteed_group=[60101]`
  - `DrawTable.DrawGroup`：`60101`、`60102` 及 `DemigodDraw` 全部 56 个组在客户端静态表中均被剥离为 `lib_range: []`
  - `FantasyDrawUnlock`（23 行，其中 14 行为 `draw_times=0` 基础解锁，9 行为 `200..1500` 抽解锁）、`FantasyChipByPointItem`（32 行碎片映射）、`FantasyMaterial`（`139002/140002/141002/142002`）、`DemigodDraw`（38 版本）与 `DemigodDrawFantasy`（每版本候选半神列表）
- 源码位置：
  - `personal-server/game/gateway.mjs`（原 `createLocalGame` 仅在外部传入 `relicDrawGroupResolver` 时才向 `createDemigodDrawPool` / `createResidentFantasyDrawPool` 传入 `resolveGroup`，且未给 `createResidentFantasyDrawPool` 传入 `pickWish`；线上 `local-server.mjs` 未传 `relicDrawGroupResolver`）
  - `personal-server/game/resident-fantasy-draw-pool.mjs`（原逻辑将全部抽取结果强制按 `FantasyDrawUnlock` 校验并全部走 `equipmentRewardChanges`，未区分 `60101` 整卡与 `60102` 碎片/材料）
  - `personal-server/game/demigod-draw-pool.mjs`（`groupResolver` 未透传版本/候选上下文，`grantResources` 未透传 `{ codec }`）

## 3. 根因

1. 客户端包内 `DrawTable.DrawGroup` 剥离了半神常驻池（`60101/60102`）与限时半神池（56 个组）的服务端掉落池 `lib_range`，而 `gateway.mjs` 未提供基于权威静态表（`FantasyDrawUnlock` / `DemigodDrawFantasy` / `FantasyChipByPointItem` / `FantasyMaterial`）的默认 `relicDrawGroupResolver`，导致生产 `local-server.mjs` 每次调用 `601` 都在 `assertGroups()` 直接抛 `GameError(5)`。
2. `resident-fantasy-draw-pool.mjs` 原实现假定每次抽取都必出 `FantasyEquip`，既无法承接 `60102`（97% 非保底组）的碎片与养成材料发放，也会在 97% 普通组触发心愿单替换，且 `gateway.mjs` 未配置多心愿选择器 `pickWish`（选 2–4 个心愿即报 `errCode: 5`）。

## 4. 修复内容与影响范围

- `personal-server/game/fantasy-shared-draw-service.mjs`：
  - 新增 `createDefaultRelicDrawGroupResolver({ tables, heroTables })`：若静态 `DrawGroup.lib_range` 非空则优先原样返回；为空时，常驻 `resident_fantasy` 的保底组 `60101` 按玩家当前 `totalDraws` 动态取已解锁 `FantasyDrawUnlock` 整卡，普通组 `60102` 取对应已解锁半神碎片（`FantasyChipByPointItem`）与 `FantasyMaterial`；限时 `demigod` 的保底组取 `DemigodDrawFantasy[version].draw_fantasy` 整卡，非保底组按主/次档位取对应版本碎片与 `FantasyMaterial`。
- `personal-server/game/resident-fantasy-draw-pool.mjs`：
  - `groupResolver` 透传 `{ totalDraws }` 上下文；仅对 `tables.FantasyEquip.has(reward.tid)` 校验 `FantasyDrawUnlock` 并触发 `wish_ratio` 心愿替换；将产出拆分为 `equipmentAwards`（`equipmentRewardChanges`）与 `resourceAwards`（`grantResources(..., { codec })`），合并进 `hero_draw_back.res.changes`。
- `personal-server/game/demigod-draw-pool.mjs`：
  - `groupResolver` 透传 `{ version, drawLib, weightConfig, candidateTids }` 上下文；`grantResources` 透传 `{ codec }`。
- `personal-server/game/gateway.mjs`：
  - 当 `relicDrawGroupResolver === undefined` 时默认装配 `createDefaultRelicDrawGroupResolver({ tables: relicTables, heroTables })`（仍允许显式传 `relicDrawGroupResolver: null` 关闭以便保留显式 fail-closed 测试）；向 `createResidentFantasyDrawPool` 注入 `pickWish` 支持多心愿槽随机选择。
- `personal-server/scripts/audit-command-dispatch.mjs` 产物同步校验通过。

## 5. 验证等级

- **组件测试**：`node --test test/fantasy-shared-draw-service.test.mjs test/draw-pool-production.test.mjs` 通过（保持直接构造无 `resolveGroup` 时 fail-closed 契约不变）。
- **临时 TCP 测试**：`node --test test/relic-divine-gateway.test.mjs` 新增默认 `createLocalGame`（不传 `relicDrawGroupResolver`）真实 TCP 回归，覆盖常驻 `226` 单抽、五连（`draw_type=1`）、第 40 抽保底出整卡、200 抽多心愿不报 `ambiguous`、`10101` 推送、重开持久化和限时半神 `94` 抽取与 `9160` 推送，24/24 全部通过。
- **命令调度审计**：`npm run audit:command-dispatch` 与 `npm run check:command-dispatch` 通过（`unrouted: 0`）。
- **全量快速回归**：`npm test`（146 个测试文件）通过（`tests=855 pass=848 fail=0 skipped=7`）。
- **部署验证**：待提交推送 `origin/main` 后在命运一服执行备份、远端冒烟、重启与五端口/SQLite 完整性核验。
- **APK 真机验收**：未操作设备/APK，待用户线上实测验收。

## 6. 防复发措施

- `personal-server/test/relic-divine-gateway.test.mjs` 固化默认网关（不注入自定义 `relicDrawGroupResolver`）的 `type: 601`（`draw_lib: 226` 与 `draw_lib: 94`）真实 TCP 回归，同时保留显式 `relicDrawGroupResolver: null` 的 fail-closed 回滚断言。
- 凡客户端静态表剥离 `DrawGroup.lib_range` 的抽卡池，网关必须提供基于权威静态表的默认解析器并覆盖多心愿槽 `pickWish`，不得让生产默认配置直接落入 `errCode: 5`。

## 7. 未验证项与已知边界

- 原服 `60101/60102` 及 `DemigodDraw` 56 个组内各单品精确权重与数量未出现在客户端静态表中，当前采用原表 `DrawLibWeight` 大组概率（如 3% / 97%、40 抽保底与 50%/100% 心愿概率）叠加基于 `FantasyDrawUnlock` / `DemigodDrawFantasy` / `FantasyChipByPointItem` / `FantasyMaterial` 的组内配置；若后续取得原服服务端 `DrawGroup` 真实行数据，静态非空行将自动优先覆盖默认解析。
- APK 真机界面展示与抽卡动画待用户实测确认。
