# FH1：勇闯名人堂点击没有反应（FunOpen 1105 误绑 1218 与模块 161 同步缺失）

日期：2026-12-06

## 1. 现象与触发

- 用户反馈：在命运一服点击“勇闯名人堂”入口没有任何反应（不打开界面，也不弹出未开启提示）。
- 线上证据（`140.143.142.251:/data/game/realms/1/data/events.jsonl` 与只读核对 `game.local-only.sqlite`）：
  - 角色 `role_id=1` 当前等级 `18`，开服时间 `serverOpenedAt=1795852476`（2026-11-21），当前为开服第 16 天。
  - 客户端多次发送 `type=7000` 请求开放 `[1105]`，但服务端全部返回 `fun_open_denied: [{funId: 1105, type: "rule", reason: "condition_not_met"}]`。
  - 线上 `login_modules` 中角色 1 的模块 `3` 未开启 `1105` 与 `1218`；模块 `161`（`pb_fame_hall_role`）为空字节（`Buffer([])`）；`fame_hall_state` 为空。
  - 用户点击入口时未发出任何 `9110x` 命令。

## 2. 证据路径

- 入口链路（`analysis/scratchpad/time-temple-20261108/project/`）：
  - `EntranceTable.Entrance[360]`（`name_chi=60850`“勇闯名人堂”）→ `skip_func=172`
  - `FunJumpTable.FunJump[172]` → `fun_open=1105`（`FunOpenTable.TID_RED_CLIFF`）→ `RedCliffUILogic.Open()` → `FameHallDifficultyForm.StaticOpen()`
  - `FormEntranceLockNode.OnClick()`（proto 3）：当 `_isLock=true` 时调用 `FunOpenMgr.GetFunOpenFailedTip(1105)`，若客户端判定所有条件已满足（无失败提示）则不弹提示也不跳转，表现为点击完全无反应。
- 原版开放条件（`analysis/scratchpad/game-rules-20261114/MethodScript.data.lua.bin` proto 229 = `955132601105` 与 `FunOpenTable.Show[1105]`）：
  - 54 条指令精确实现 `(ServerOpenDay >= 2 && RoleLv >= 34 && ServerOpenTime <= 1763326799) || (ServerOpenDay >= 4 && ServerOpenTime >= 1763326800)`。
  - 对应新服（2025-11-17 05:00+08 后开服，含命运一服 `1795852476`）在开服第 4 天起无需 32/34 级即开放 `1105`；而 `1218`（`TID_FAME_HALL`）仍是 `RoleLv >= 32 && ServerOpenDay >= 2`。
- 客户端登录解析与命令门禁：
  - `FameHallMgr.LoginParse`（proto 1）：先尝试 `Codec.DecodePB("pb_fame_hall_role", bytes)`，若模块 `161` 为空且 `1218` 未开放则跳过 `FameHallDataMgr.InitData()`。
  - `personal-server/config/command-gate-rules.json` 此前按同文件启发式将 `91101–91111` 绑定到 `[1218]`，导致开放 `1105` 但未达 32 级时 `91101` 被拒（`err=309`）。

## 3. 根因

1. `personal-server/config/fun-open-rules.json` 此前将 `1105` 设为 `aliasOf: 1218`（`role_level >= 32 && server_day >= 2`），覆盖了其真实字节码条件 `955132601105`（新服开服第 4 天起即开放）。客户端在新服第 4 天+ 已认为 `1105` 达标并发 `7000 [1105]`，但服务端拒绝，导致入口处于“未开放但无失败条件提示”的死锁状态，点击无反应。
2. `personal-server/config/command-gate-rules.json` 将 `91101–91111` 门禁绑在 `1218` 而非真实入口门禁 `1105`，使新服 4 天+ 但不足 32 级的玩家即使进入界面也会在 `91101` 收到 `309`。
3. `personal-server/game/fame-hall-service.mjs` 只写 SQLite `fame_hall_state`，未在登录与状态变更时同步模块 `161`（`pb_fame_hall_role`），当 `1105` 已开而 `1218` 未开时客户端登录收不到非空 `pb_fame_hall_role`。

## 4. 修复内容与影响范围

- `tools/extract-fun-open-rules.mjs`：支持已逐指令核验的 54 指令 `955132601105` 复合条件 `(a && b && c) || (d && e)`、放行已核验的 `Show[1105]`，并补齐 `CONDITION_BINDINGS[1573]` 保持 `1573` 一致；重新生成 `personal-server/config/fun-open-rules.json`（`1105` 恢复原版双分支条件，`1218` 保持 `level >= 32 && server_day >= 2`）。
- `personal-server/config/command-gate-rules.json`：将 `91101–91111` 的 `requires` 由 `[1218]` 修正为 `[1105]`（与 `EntranceTable[360] -> FunJumpTable[172]` 一致）。
- `personal-server/game/fame-hall-service.mjs` & `personal-server/game/gateway.mjs`：新增 `synchronizeModel(model, db, { ensureInitialized })`，在 `909103` 登录调和（当 `1105` 或 `1218` 开放或已有进度时）及所有 `fameHall` 写操作事务内将 `rolePb(state)` 同步写回模块 `161`。
- `personal-server/config/command-dispatch-audit.json`：刷新网关指纹并通过 `check:command-dispatch`。

## 5. 验证等级

- **组件测试**：`fun-open-rules.test.mjs`、`fame-hall-fidelity.test.mjs`、`boss-rank-services.test.mjs`、`feature-rules.test.mjs`、`feature-overrides.test.mjs`、`event-bus.test.mjs`、`command-fun-open-gates.test.mjs`、`command-gate-gateway.test.mjs`、`empty-realm-login.test.mjs` 共 39/39 通过；`npm run check:command-dispatch` 通过（1407/1381/18/8/0）。
- **临时 TCP**：新增真实回环 TCP 用例，验证新服开服第 16 天 1 级角色登录 `909103` 自动开启 `1105`（不提前开 `1218`）、模块 `161` 下发非空 `pb_fame_hall_role`、`7000 [1105]` 成功、`91101` 进入难度 1 成功且模块 `161` 持久同步。
- **部署**：已合并 `main` 并部署命运一服（见下方记录）。
- **APK 真机**：待用户在客户端重登后点击“勇闯名人堂”验收。

## 6. 防复发措施

- 在 `fame-hall-fidelity.test.mjs` 固定 `1105` 全部 7 组老服/新服边界矩阵及真实 TCP `909103 -> 7000 [1105] -> 91101 -> module 161` 端到端断言。
- 凡 `FunOpenTable.Show` 存在双分支（`ServerOpenTime` 切分新老服）的功能，禁止手工 `aliasOf` 覆盖其真实 `MethodScript` 字节码；入口 `FunJumpTable.fun_open` 与 `command-gate-rules.json` 必须对齐同一功能 ID。

## 7. 未验证项和已知边界

- 仅验证了入口解锁（`1105`）、登录模块 `161` 同步与 `91101` 进入难度；勇闯名人堂完整掉落池配置与战斗结算（`FameHallTable.Difficulty.fight` 到 `Fight` 的映射）仍保持原有 fail-closed 边界。
- APK 真机视觉与点击验收待用户完成。
