# HK1 / RA3 挂机收益 78201/78202、兔兔助手自定义模块 8/10/53 与竞技场大赛报名 83303 配置出错修复

## 现象与触发

- 时间：2026-12-06 21:44–21:46（UTC+8，对应线上日志 `2026-12-06T13:44:08Z`–`13:46:16Z`）
- 触发操作：用户点击挂机收益预览与兔兔助手一键处理时，远端连续返回 `code: 5`（“配置出错”）：
  - `13:44:08.711Z` `type=78202`（预览挂机奖励）与 `13:45:50.544Z` / `13:46:14.963Z` `type=78201`（收取挂机奖励）：`r1_command_refused` `code: 5`。
  - `13:45:50` / `13:46:14–15` `type=88902`（兔兔助手执行自定义模块）：模块 `8`（`AssistantPeakTowerChallenge`）、模块 `10`（`AssistantPeakTowerBuyAward`）、模块 `53`（`AssistantCampTowerAutoFight`）均返回 `assistant_rejected` `code: 5`。
  - `13:45:51` / `13:46:16` `type=83303`（竞技场大赛报名）：非报名窗口返回 `arena_contest_rejected` `code: 5` `"Arena contest sign-up window is closed"`。

## 证据路径

- 线上日志：`140.143.142.251:/data/game/realms/1/data/events.jsonl`（`13:44:08Z`–`13:46:16Z`）
- 客户端 LuaJIT 字节码与表资产：
  - `personal-server/assets/tables/HookTable.data.json.gz`（`Type` 12 行、`Stage` 5593 行、`FastHookType` 3 行）
  - `personal-server/assets/protobuf/hook.{db,net}.proto.bin`（`pb_hook_info`、`pb_hook_gather_or_preview_req`、`pb_hook_gather_rsp`、`pb_hook_preview_rsp`、`pb_hook_fast_rsp`）
  - `analysis/scratchpad/time-temple-20261108/project/11092844602214736000-AssistantPeakTowerChallenge.lua.bin`（解码 `pb_peak_tower_assistant_back`）
  - `analysis/scratchpad/time-temple-20261108/project/8950309055332943000-AssistantPeakTowerBuyAward.lua.bin`（解码 `pb_hook_fast_rsp`）
  - `analysis/scratchpad/time-temple-20261108/project/4027651267652167000-AssistantCampTowerAutoFight.lua.bin`（解码 `pb_camp_tower_assist_fight_back`）

## 根因

1. `78201`/`78202`/`78203` 停留在 `r1-fail-closed-command-service.mjs` 直接拒绝返回 `code: 5`，未接入已提取的 `HookTable.data.json.gz`。
2. `assistant-service.mjs` 的 `doCommand` 对所有 `needCustomized=true` 模块无条件抛 `code: 5`，未给模块 `8/10/53` 注入对应的 protobuf 回包处理器。
3. `arena-contest-service.mjs:295` 将非报名窗口状态误返回 `CODE_STATE (5)`（客户端映射为“配置出错”），而非活动/窗口未开启错误码 `309`。

## 修复内容与影响范围

- 新增 [personal-server/game/hook-service.mjs](../../../personal-server/game/hook-service.mjs)：基于 `HookTable.data.json.gz` 与 SQLite `hook_state` 表实现 `78201`（收取并保留小数缓存）、`78202`（只读预览不推进游标）、`78203`（快速挂机扣费与发奖）以及登录模块 `89`（`pb_hook_info`）同步。
- 更新 [personal-server/game/r1-fail-closed-command-service.mjs](../../../personal-server/game/r1-fail-closed-command-service.mjs)：移除 `78201/78202/78203`（保留 `78204/78205`）。
- 更新 [personal-server/game/assistant-service.mjs](../../../personal-server/game/assistant-service.mjs) 与 [personal-server/game/gateway.mjs](../../../personal-server/game/gateway.mjs)：`assistant` 支持 `customHandlers`，注入模块 `8`（`pb_peak_tower_assistant_back`）、模块 `10`（复用 `hookService.fastGather` 返回 `pb_hook_fast_rsp`，次数/货币不足时返回空变更不阻断助手队列）、模块 `53`（`pb_camp_tower_assist_fight_back`）；在 `gateway.mjs` 路由并导出 `hookService`、同步模块 `89`，刷新 `command-dispatch-audit.json`。
- 更新 [personal-server/game/arena-contest-service.mjs](../../../personal-server/game/arena-contest-service.mjs)：`83303` 非报名期改为返回 `309`。

## 验证等级

- 组件测试：通过（`world-boss-and-red-envelope.test.mjs`、`assistant-service.test.mjs`、`arena-contest-login.test.mjs` 等 7 组共 27/27 通过；`npm run check:command-dispatch` 通过，`unrouted: 0`）。
- 临时 TCP 测试：通过（真实握手验证 `78202` 预览、`78201` 收取、`88902` 模块 `8/10/53` 解码对应 `pb_peak_tower_assistant_back`/`pb_hook_fast_rsp`/`pb_camp_tower_assist_fight_back` 均无报错）。
- 部署验证：通过（已随 RE1/WB1 增量部署至命运一服 `/data/game/realms/1/release/`，保留远端 `homelandHook` 优先分流，全文件语法校验通过并重启 `fate-covenant-realm-1@data-game.service`，新 PID `367540` 正常运行，5 端口 `18880/18881/18882/18883/19090` 监听就绪；按用户要求未做部署前备份）。
- APK 真机验证：未验收（待用户重登命运一服后复验挂机收益预览/收取与兔兔助手一键处理）。

## 防复发措施

- `world-boss-and-red-envelope.test.mjs` 在真实临时 TCP 会话中覆盖 `78202`、`78201` 与 `88902`（模块 `8/10/53`）回包解码断言。
- 写入 `BUG-MEMORY.md`。

## 未验证项和已知边界

- `78204`（道具快速挂机）与 `78205` 仍保持 R1 fail-closed。
- 兔兔助手模块 `8` 与 `53` 当前以合法停止态回包确保一键处理队列不中断，未自动模拟多层连续战斗。
