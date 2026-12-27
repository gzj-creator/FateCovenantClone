# A6 同连接通关 3-3 解锁七日指引（1030）后未推送 3301 导致界面显示空 `{0}`

日期：2026-12-27（Asia/Singapore）。基线：`f82bd75`。

## 现象与触发

- 命运一服玩家（`role_id=100001`）在同一次 TCP 连接中通关主线 3-3（`30203`）完成新手引导后，大厅解锁「七日指引」入口，但点击打开后所有任务条目均为空 `{0}` 占位符。

## 证据路径

- 命运一服只读 `events.jsonl`（`2026-12-27T02:30:52.595Z`）：`207` 提交 `mission_fight_committed missionId: 30203` 后，客户端再未发送 `7000` 或 `53001` 请求，而登录前角色未通关 `30203`，因此 `909103` 模块 `92` 不含 `46003`。
- 命运一服只读 SQLite：角色 `100001` 的模块 `3`（`res_fun_open_login`）已含 `FunOpen 1030`，`46003`（version `5`）在当前服龄下处于 `running` 状态，但该连接从未收到 `46003` 的活动进入数据（`pb_first_week_goal`）。
- 客户端契约（见 [A4](first-week-goal-client-contract-20261129.md)）：`AdventureNoteForm` 依赖 `FirstWeekGoalMgr` 绑定 `actData` 与活动版本号；无活动数据时渲染空 `{0}`。

## 根因

`FO1`（`2026-12-22`）将 [gateway.mjs](../../../personal-server/game/gateway.mjs) 的 `mission.progress` 改为全量 `features.reconcileModel(model)` 并直接推送 `7201`（`FunOpen 1030`）。客户端收到 `7201` 直接开启七日指引入口，不再走旧路径 `7000 → 53001`；而 `mission.progress` 未在解锁 `1030` 时同步推送 `3301`（`ACTIVITY_PUSH_TYPES.LEGACY_STATE_CHANGE`、`pb_act_state_change_back` 携 `module_enter_data: pb_first_week_goal`），导致同连接内客户端内存缺少 `46003` 活动数据（仅重登后模块 `92` 才恢复）。

## 修复内容与影响范围

- [first-week-goal-service.mjs](../../../personal-server/game/first-week-goal-service.mjs)：新增 `onlineEnterPush(at)`，返回 `type: 3301`（`pb_act_state_change_back`）携当期 `46003`/`46002` 的 `enter_state: 50` 与 `module_enter_data: pb_first_week_goal`。
- [gateway.mjs](../../../personal-server/game/gateway.mjs)：`eventBus.on('mission.progress')` 在 `added.includes(FIRST_WEEK_GOAL_FEATURE_ID)` 时于事务提交后同步向该角色推送 `3301`。
- [item-firstweekgoal-gateway.test.mjs](../../../personal-server/test/item-firstweekgoal-gateway.test.mjs)：新增真实 TCP 回归测试，从 `30202` 走 `201 → 207` 通关 `30203`，断言同连接实时收到 `3301` 推送并正确解包 `46003` 与 `pb_first_week_goal`。

## 验证等级

- **组件与临时 TCP**：`item-firstweekgoal-gateway.test.mjs`、`hero-skill-selection.test.mjs`、`journey-fidelity.test.mjs`、`check:command-dispatch` 与 `npm test`（`fast`）全量通过。
- **部署**：随 `B19` 一并推送 `origin/main` 后备份并部署至命运一服（`140.143.142.251`）。
- **APK 真机**：已过 3-3 的玩家重登即可通过模块 `92` 正常显示七日指引；新号同连接过 3-3 后直接打开七日指引待真机复测。

## 防复发措施

- `item-firstweekgoal-gateway.test.mjs` 新增真实 `201 → 207`（而非手工写库 + 手工发 `7000/53001`）的同连接推进测试，强制校验 `3301` 推送携带 `46003` 与 `pb_first_week_goal`。
