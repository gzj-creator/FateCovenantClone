# WH1 福利入口常亮红点但点进去无可领取内容（模块 533 周周探宝模板残留与过期 `cur_versions`）

- **日期**：2026-12-06
- **编号**：`WH1`（复发关联：[A5](login-template-residue-20261130.md)）
- **复发复盘（相对 A5）**：`A5` 在 `new-account-state.mjs` 建立了 `CAPTURED_PLAYER_MODULES = [162, 164, 524, 546, 553]` 清理捕获模板残留，但遗漏了模块 `533`（`pb_week_hunt`，周周探宝）。此外 `repairCapturedLoginModules` 此前只比对 `login-modules.seed.json` 的原始 JSON 字符串；而 `weekHunt.ensureLoginState()` 启动时会把模块 `533` 解包后按 `protobufjs` 标准字段顺序重新序列化写回（字段 `8,1,16,137,162,1,74,32,...` 不同于原始抓包顺序 `74,32,...,8,1,16,137,162,1`），导致即使补入 `533`，若不比对规范化重编字节也会在线上静默 0 行命中。

## 现象与触发

- **用户反馈**：大厅「福利」入口一直亮红点，但点进去全部页签都没有可领取的东西。
- **线上复现条件（命运一服角色 1，等级 18，开服第 9 天 `day=20793`）**：
  - 角色 1 升到 18 级后自动解锁 `FunOpen 1281`（`TID_WEEK_HUNT`）。
  - 实际 `909103` 登录下发模块 `533`（`pb_week_hunt`）为：`{"cur_versions":[1],"week_period_info":[{"version":1,"start_day":20745,"discount_task_list":[{"task_id":3,"task_daily_list":[{"day_index":1,"count":40},...]}]}]}`（2026-10-19 采集模板残留，已过期 48 天）。

## 证据路径

- 线上只读核对与真实 `909103` 线缆载荷审计：`/data/game/realms/1/data/game.local-only.sqlite` 及备份副本 `/data/game/backups/pre-pt2-20261206-20261206T095122Z/game.local-only.sqlite`
- 模板对照：`personal-server/fixtures/login-modules.seed.json`（模块 `533` 与线上角色 1/2 解码内容完全一致，仅经 `weekHunt.ensureLoginState()` 重排 protobuf 字段顺序）
- 客户端表与 Lua 字节码（`analysis/scratchpad/time-temple-20261108/project/`）：
  - `7933246565228196000-EntranceTable.data.lua.bin`：福利主入口 `tid=20001`（`red_path=10556`），子分组 4 为 `WelfareWeekHuntEntry.prefab`（`tid=4001`, `fun_open=1281`, `red_dot=172896140564`）
  - `5895273542364043000-WeekHuntDataMgr.lua.bin`：`IsValid()`（proto#4）逐项校验 `WeekHuntData:IsInPeriod()`（`nowDay < start_day + duration_day(14)`），过期返回 `false`，导致 `WelfareWeekHuntEntry` 页签在福利内完全隐藏
  - `5674860964913040000-WeekHuntRedDotMgr.lua.bin`：`OnLogin()`（proto#0）在 `FunOpenMgr.IsOpen(1281)` 为真时直接遍历 `WeekHuntDataMgr.GetPeriodL()`（即 `cur_versions`，**未校验 `IsInPeriod()`**），对 `period=1` 调用 `RefreshCommonUnlockRedDot`（proto#7：`NowDay() ~= GetPeriodDay()` → `RedDotMgr.SetState(TID_WEEK_HUNT_VIEW, true, 1)`）与 `RefreshTodayUpgradeTaskUnlockRedDot`（proto#6：`RedDotMgr.SetState(TID_WEEK_HUNT_UPGRADE_UNLOCK_TASK, true, 1)`）

## 根因

1. **新号模板清理遗漏模块 `533`**（`personal-server/game/new-account-state.mjs:15`）：`CAPTURED_PLAYER_MODULES` 未包含 `533`，使所有新账号继承捕获账号的过期周周探宝周期 `version=1, start_day=20745`。
2. **`repairCapturedLoginModules` 未识别 `protobufjs` 规范化重编后的捕获载荷**：`weekHunt.ensureLoginState()` 将模板 `533` 重新 `pack` 写回后字节顺序变化，仅比对原始 JSON 无法清理线上存量角色 1/2。
3. **`week-hunt-service.mjs` 未从 `cur_versions` 移除已过期期数**：即使未来真实参与过周周探宝，14 天周期结束后若 `cur_versions` 仍保留过期 `version`，客户端 `WeekHuntRedDotMgr.OnLogin()` 仍会在页签隐藏状态下常亮福利红点。

## 修复内容与影响范围

- `personal-server/game/new-account-state.mjs`：
  - 将 `533` 加入 `CAPTURED_PLAYER_MODULES = [162, 164, 524, 533, 546, 553]`，新号创建自动清空模块 `533`。
  - `repairCapturedLoginModules(db, template, { codec } = {})` 对 `CAPTURED_REPACK_PROTO` 登记模块（`533 -> pb_week_hunt`）同时比对原始模板与 `protobufjs` 重编模板，精准清理未游玩残留且保留任何真实游玩存档。
- `personal-server/game/gateway.mjs` & `personal-server/config/command-dispatch-audit.json`：
  - 启动调用改为 `repairCapturedLoginModules(db, template, { codec })`，刷新命令派发审计指纹（`unrouted: 0`）。
- `personal-server/game/week-hunt-service.mjs`：
  - `ensureLoginState()` 过滤 `info.cur_versions`，仅保留当前仍处于 `inActivityDays(week, today)` 内的期数，同时完整保留 `info.week_period_info` 历史记录。
- 测试：
  - 更新 `personal-server/test/account-isolation.test.mjs` 纳入模块 `533`。
  - 新增 `personal-server/test/welfare-week-hunt-reddot-20261206.test.mjs`（覆盖新号置空、规范化重编模板修复 vs 真实游玩保留、14 天到期自动剥离 `cur_versions` 以及真实临时 TCP `909103` 线缆验证）。

## 验证等级

- **组件与临时 TCP 测试（通过）**：福利/周周探宝/账号隔离/钱包专项 `50/50` 通过、`0` 失败，`npm run check:command-dispatch` 通过（`unrouted: 0`）。
- **部署验证（待本轮上线后补充备份路径、远端冒烟结果与 PID）**：合并 `origin/main` 后备份部署至命运一服，核实角色 1/2 模块 `533` 自动清空。
- **APK 真机验收（待用户验收）**：需用户重登游戏核验大厅「福利」入口红点不再空亮（注：18:00–21:00 晚餐体力面包开放时段会有真实可领红点，领取后应消退）。

## 防复发措施

1. 新增 `welfare-week-hunt-reddot-20261206.test.mjs` 锁定新号模块 `533` 置空、重编模板自愈、真实游玩保留、过期 `cur_versions` 过滤与临时 TCP `909103` 线缆载荷。
2. 凡被服务 `ensureLoginState()` 解包再 `pack` 的捕获模块，纳入 `CAPTURED_PLAYER_MODULES` 时必须同步登记 `CAPTURED_REPACK_PROTO` 并用重编载荷单测核对。

## 未验证项与边界

- 其余福利子项（午餐/晚餐面包 `126`、功能手册 `106`、冒险生涯 `153`、资源找回 `144`）经线缆核对在 17:56 时段均无隐形红点；18:00–21:00 晚餐面包开放属于正常可领红点。
- 本轮未操作真机/APK（本机 ADB 未枚举到设备），真机视觉确认待用户重登验证。
