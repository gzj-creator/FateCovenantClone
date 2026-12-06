# CO1：巅峰币商店（FunOpen 1066 荣耀排位战）显示“-5天后开启”与登录模块 63 单服跨服组缺失

- **编号**：CO1
- **日期**：2026-12-06
- **状态**：组件测试、临时 TCP 与 `check:command-dispatch` 通过，待部署命运一服与 APK 真机验收

## 现象与触发

- 用户在 57 级、命运一服开服第 9 天（`serverOpenedAt=1795852476`，`2026-11-28 15:54:36+08:00`）查看精进石（`ItemTable.Item[710002]`，`get_way=461`）的获取方式时：
  - **巅峰币商店**（`GetWay 214` → `FunJump 193` → `FunOpen 1066` / `ShopTable.CellAutoRefresh[408]`）显示 **`-5天后开启`**，无法进入。
  - **周礼包**（`GetWay 436` → `RegularGift 2001`，内含 `2001012` → `112031` 精进石礼包）暂未显示精进石礼包（经查原表 `show_condition=563498640817` 为 `GetServerOpenDay() >= 10`，属于原版第 10 天自然解锁，非 bug）。

## 证据路径

- `personal-server/assets/tables/ItemTable.data.lua.json.gz`：`Item[710002]`（`name=808604` 精进石、`get_way=461`），`GetWayGroup[461]`（`get_way=[[214,0],[436,0]]`），`GetWay[214]`（`show_title=8983` 巅峰币商店、`skip_func=193`）。
- `analysis/scratchpad/time-temple-20261108/project/4377260168247190000-FunJumpTable.data.lua.bin`：`FunJump[193]` 指向 `fun_open=1066`、`static_param=[408]`。
- `analysis/scratchpad/time-temple-20261108/project/2127792237940904700-FunOpenTable.data.lua.bin`：`FunOpen[1066]`（`fun_name=8430` 荣耀排位战、`sys_switch=121`、`asserts=[955132601066, 187548001066]`、`tips=[3933, 66713]`、`tip_params=[[38], [4]]`）。
- `analysis/scratchpad/game-rules-20261114/MethodScript.data.lua.bin` 与 `MethodTable.data.lua.bin`：
  - `955132601066`：`GetRoleLv() >= 38`
  - `187548001066`：`GetServerOpenDay() >= 4 and (CrossMgr.GetCrossMainServerOpenDayTournament() >= 1 or CrossMgr.GetDivineOrDoubleOpenTime() > 1)`（DynamicArgs `350` 与 `378`）
  - `563498640817`：`GetServerOpenDay() >= 10`（周礼包 `2001012` / 日礼包 `1001015`）
- `analysis/scratchpad/time-temple-20261108/project/13705542638753688000-CrossMgr.lua.bin`：
  - `LoginParse` 解码模块 `63` `pb_cross_login` 的 `cross_infos`（每项为 `pb_cross_to_client`），`_ParseSingleCrossInfoWithPb` 按 `math.floor(cross_id / 100000)` 识别 `CrossTable.TID_CROSS_TYPE_*`（`1=HUNTER`、`2=TOURNAMENT`）。
  - `GetCrossMainServerOpenDayTournament()` 查 `type=2` 的 `servers[1].openTime`（`release_time`）并换算开服天数。
- 远端只读 SQLite `/data/game/realms/1/data/game.local-only.sqlite`：角色 `100001` 为 57 级，模块 `3`（`res_fun_open_login`）中位 `1066` 为 `false`。

## 根因

1. `personal-server/game/gateway.mjs:1284` 在 `909103` 登录回包中将模块 `63`（`pb_cross_login`）硬编码为 `{ cross_infos: [], role_info: pack('pb_cross_role', {}) }`，违反 R1“单区显式建真实单服组”契约。客户端 `CrossMgr.GetCrossMainServerOpenDayTournament()` 因此恒返 `0`，导致 `187548001066` 恒为 `false`；客户端既不会自动发 `7000 [1066]`，又因等级条件（57 >= 38）已过而落到第二条提示 `tip_params[2] = [4]`，算出 `4 - 9 = -5`，界面直接显示 **`-5天后开启`**。
2. `personal-server/config/fun-open-rules.json` 中 `funId=1066` 因复合 `and/or` 表达式被标为 `status: "evidence_gap"`，服务端 `reconcileModel` 也未自动补开位 `1066`。

## 修复内容与影响范围

- `personal-server/game/gateway.mjs`：登录模块 `63`（`pb_cross_login`）改按当前服真实 `serverId`、`serverName` 与 `calendar.serverOpenedAt` 显式下发单服跨服组 `pb_cross_to_client`（`TID_CROSS_TYPE_HUNTER=1` → `100000+serverId`，`TID_CROSS_TYPE_TOURNAMENT=2` → `200000+serverId`，`stage=1`、`create_day=max(1, floor(openedAt/86400))`）。
- `personal-server/game/feature-rules.mjs`：新增 `cross_tournament_open_day`（默认取单服 `context.crossTournamentOpenDay ?? context.serverDay`）与 `cross_divine_or_double_open_time` 条件求值。
- `personal-server/config/fun-open-rules.json`：将 `funId=1066` 更新为 `status: "ready"`，写入与原字节码一致的双断言条件（`role_level >= 38` 且 `server_day >= 4 and (cross_tournament_open_day >= 1 or cross_divine_or_double_open_time > 1)`），并同步更新 `summary`（`ready: 186`, `evidenceGap: 337`, `readyAsserts: 97`）。
- `personal-server/config/command-dispatch-audit.json`：按 `npm run audit:command-dispatch` 刷新。
- `personal-server/test/fun-open-rules.test.mjs` 与 `personal-server/test/cross-login-funopen-1066.test.mjs`：补充规则单元测试与真实临时 TCP `909103` 登录回归。

## 验证等级

- **组件测试**：`node --test test/cross-login-funopen-1066.test.mjs test/fun-open-rules.test.mjs test/command-fun-open-gates.test.mjs test/fame-hall-fidelity.test.mjs` 22/22 通过；`npm run check:command-dispatch` 通过。
- **临时 TCP 测试**：`cross-login-funopen-1066.test.mjs` 通过真实加密握手与 `909103` 验证模块 `63` 解出单服 `HUNTER`/`TOURNAMENT` 跨服组，且角色 1 级时 `1066` 关闭、57 级第 9 天重登后模块 `3` 自动开启 `1066`。
- **部署**：待部署命运一服。
- **APK 真机**：待用户重登验证巅峰币商店入口开启及商品兑换。

## 防复发措施

- 新增 `test/cross-login-funopen-1066.test.mjs` 锁定模块 `63` 单服跨服组编码（`cross_id = 100000/200000 + serverId`、`servers[0].release_time = serverOpenedAt`）与 `FunOpen 1066` 门槛边界（`lv=37/38`、`day=3/4`、`crossTournamentOpenDay=0/1`）。
- `BUG-MEMORY.md` 新增条目：禁止将单服登录模块 `63`（`pb_cross_login`）硬编码为空 `cross_infos: []`。

## 未验证项与边界

- 巅峰币（`801900`）自身玩法产出来源（荣耀排位战/锦标赛实时结算）与 APK 真机进入巅峰币商店 `408` 购买 `4081501001` 仍待用户重登真机确认。
