# PT5 / R7 — 通行证菖蒲升星（501）领奖报已领取与冒险招募心愿单显示“再招募-1次解锁”修复（2026-12-27）

## 现象与触发

1. **通行证菖蒲升星第四章显示可领取，点击领取提示已经领取过了**：
   - 2026-12-27 14:20:30–14:21:58（CST），命运一服角色 `700001`（主线已通关 `40210` 第四章末关、已购买通行证 `501` `is_pay: true`）点击领取菖蒲升星第四章奖励，发送 `35002`（seq `16/19/24/25`）与 `35005`（seq `13/15`），服务端返回 `errCode: 25002`（`PERMIT_HAS_RECEIVED`）/ `25003`（`Permit reward is not claimable`）。
2. **冒险招募心愿单显示“再招募-1次解锁”**：
   - 角色 `700001` 冒险招募（`draw_lib = 1`）累计已抽 `draw_count = 101` 次，但客户端冒险招募心愿单仍处于未解锁状态，按 `100 - 101 = -1` 渲染为“再招募-1次解锁”。

## 证据路径

- 线上日志：`journalctl -u fate-covenant-realm-1@data-game.service`（`2026-12-27T06:20:30Z–06:21:58Z` `permit_reward_rejected` `type: 35002/35005` `code: 25002/25003`）
- 线上只读 SQLite：`/data/game/realms/1/data/game.local-only.sqlite`（角色 `700001` 模块 `38` 含 `id: "501", is_pay: true, levels: []`；模块 `8` `mission_id: "40210"`；模块 `10` 槽 `2` `tid: 1, draw_lib: "1", draw_count: 101`；模块 `3` 未包含 `FunOpen 1228` 与 `1243`）
- 原表与配置：
  - `PermitBase[501/2901/5101]`：`exp_item: 10`，`PermitLevel[501001..501007]` `exp: [4, 6, 10, 15, 20, 25, 30]`，对应 `MethodTable.DynamicArgs[10]`（`PASSED_CHAPTER_PROGRESS = 10`，主线已通关章节数）。
  - `personal-server/config/fun-open-rules.json`：`FunOpen 1228`（`TID_NORMAL_DRAW_WISH`, `955132601228` `GetNormalDrawCount() >= 100`）与 `FunOpen 1243`（`TID_HERO_QUALITY_DRAW`, `955132601225` `GetNormalDrawCount() >= 30`）仍处于 `status: "evidence_gap"`（`unmapped_dynamic_arg_GetNormalDrawCount`）。

## 根因与 R5 复发复盘

1. **PT5（通行证 `501` 章节经验未求值）**：
   - `permit-service.mjs:currentExperience` 仅特判了 `PermitDynamicArgs[38001]`（`PermitUtil.CalcOpenDay`），对其余 `exp_item` 一律按资源表 `model.resources.get(String(permit.exp_item))` 查询；`PermitBase[501/2901/5101]` 的 `exp_item = 10` 是 `MethodTable.DynamicArgs[10]`（已通关主线章节数），资源表查得 `0`，导致 `exp: 4 > 0`、`changed.length === 0`，误抛 `25002`（客户端提示“已经领取过了”）。
2. **R7（冒险招募心愿单 `FunOpen 1228` 未解锁 — R5 复盘）**：
   - **为什么上一条记录（[R5](recruit-wish-unlock-20261206.md)）没有拦住**：R5 仅修复了 `recruit-service.mjs` / `recruit-pool-rules.mjs` 中 `642 req_choose_wish_hero` 的服务端校验门槛（`adventure >= 100` / `>= 30`），但未将 `DynamicArgs[80]`（`GetNormalDrawCount`）接入 `fun-open-rules.json` / `feature-rules.mjs` / `feature-service.mjs`。因此全新建号（不带旧采集模块 `3` 位图）在抽满 100 次后，模块 `3` 始终缺少 `FunOpen 1228` 位，客户端据此仍判定心愿单未开放并显示 `100 - 101 = -1` 次解锁。

## 修复范围

- `personal-server/game/permit-service.mjs`：`currentExperience` 接入 `exp_item === 10`（复用 `task-service.mjs` 的 `missionCursorRow`/`journeyKey`/`passedChapterCount` 计算已通关主线章节数），同时覆盖 `501`（菖蒲升星）、`2901` 与 `5101`。
- `personal-server/config/fun-open-rules.json`：将 `955132601228` / `FunOpen 1228`（`normal_draw_count >= 100`）与 `955132601225` / `FunOpen 1243`（`normal_draw_count >= 30`）升级为 `status: "ready"` 并同步 `summary`。
- `personal-server/game/feature-rules.mjs`：`numericCondition` 支持 `args.count`，新增 `normal_draw_count` 条件求值。
- `personal-server/game/feature-service.mjs`：`roleForEvaluation` 从登录模块 `10`（`pb_hero_draw_info`）读取冒险招募 `tid=1 / draw_lib="1"` 的 `draw_count` 作为 `normalDrawCount`。
- `personal-server/game/gateway.mjs`：`601` 招募提交后调用 `features.reconcileModel(model)` 并推送新增 `FunOpen` 通知，使跨过 30/100 抽时同连接实时解锁 `1243`/`1228` 无需重登。
- 回归测试：`personal-server/test/permit-receive.test.mjs`、`personal-server/test/fun-open-rules.test.mjs`。

## 验证等级

- **组件与回归测试**：`permit-receive.test.mjs`、`permit-dynamic-open.test.mjs`、`fun-open-rules.test.mjs`、`recruit-service.test.mjs`、`check:command-dispatch` 全部通过。
- **部署验证**：先合入 `origin/main` 并推送，再备份原文件与 SQLite 一致快照，部署至命运一服 `/data/game/realms/1/release`，重启前跑远端专项回归，重启后校验服务、五端口（`18883` 仅回环）、SQLite 完整性与日志。
- **APK 真机验收**：待用户重新登录后分别验证通行证菖蒲升星第四章领奖与冒险招募心愿单解锁状态。

## 防复发措施

- `permit-receive.test.mjs` 锁定通行证 `501` 在第 3 章（`30210`）拒领、第 4 章（`40210`）可领 1 档且 2 档（6 章）仍拒领。
- `fun-open-rules.test.mjs` 锁定 `FunOpen 1243`（29 关 / 30 开）与 `FunOpen 1228`（99 关 / 100 与 101 开）的精确边界，防止仅修命令侧校验而漏修模块 `3` 功能位。
