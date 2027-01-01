# RA4 兔兔助手执行到一半弹出“仅显示物品不可操作”（竞技场大赛 `83303` 21:00 后休赛期拒 `309` 与回包 schema 错位）

日期：2026-12-23（Asia/Shanghai）

分支/worktree：`main`（`/data/projects/FateCovenantClone`）

基线提交：`118893b`

状态：组件通过，待提交推送并部署命运一服；APK 真机待验收

## 现象与触发

- 2026-12-23 21:47:47–21:47:52 CST（UTC `13:47:47Z–13:47:52Z`），角色 `100001` 执行兔兔助手一键处理：
  - `88902(tid=8)`、`78201`、`88902(tid=10)`、`208`、`88902(tid=53)` 均成功提交。
  - `13:47:52.383Z` 兔兔助手继续发送竞技场大赛报名 `type=83303`（`seq=34`），服务端触发 `arena_contest_period_rolled`（`10 → 26`）后返回 `errCode=309`（`Arena contest sign-up window is closed`），客户端将 `309` 渲染为弹窗“仅显示物品不可操作”并中断执行。

## 证据

- 命运一服日志 `/data/game/realms/1/data/events.jsonl`：
  - `2026-12-23T13:47:52.388Z`：`arena_contest_rejected`，`type=83303, seq=34, code=309, message="Arena contest sign-up window is closed"`；历史同故障 `2026-12-06T13:45:51Z / 13:46:16Z`（21:45–21:46 CST）均发生在 `21:00–24:00 CST`。
- 静态表 `ArenaContestTable.State`：
  - `0..45000`（`00:00–12:30`）：`state=1, big_state=1`（休赛/报名期）
  - `45000..75600`（`12:30–21:00`）：`state=2..18, big_state=2..6`（比赛进行中）
  - `75600..86400`（`21:00–24:00`）：无表行（当天决赛于 21:00 结束，进入休赛期）
- 命令审计 `personal-server/config/command-dispatch-audit.json` 第 10106–10124 行：`83303`（`req_arena_contest_sign_up`）响应 schema 为 `pb_arena_contest_role`。

## 复发复盘与根因

1. **赛后休赛期 `21:00–24:00` 服务端前后矛盾**：`HK1 / RA3`（2026-12-06）仅把 `83303` 非报名期错误码从 `5` 改为 `309`，未排查为何客户端在 `21:45–21:47` 主动发 `83303`。根因在于 `arena-contest-service.mjs` 的 `phaseAt` 在 `secondsOfDay >= 75600`（21:00 后，`arenaContestStateAt` 返回 `null`）时返回 `{ running: false, signUpOpen: false }`：登录模块 `113` 下发的 `pb_arena_contest_act.is_act_running = false` 使客户端（含兔兔助手）判定当前为非比赛休赛期可报名，发 `83303` 后服务端却因 `signUpOpen = false` 拒 `309`。
2. **`83303` 回包 schema 错位**：`arena-contest-service.mjs:302` 返回空的 `pb_res_to_client` 而非协议声明的 `pb_arena_contest_role`，导致客户端无法在报名成功后同步 `sign_up_time`/`sign_up_num`。同时换期重置时不应清零累计报名次数 `sign_up_num`（任务 `progress_fun=177` 依赖该累计值）。

## 修复

- `personal-server/game/arena-contest-service.mjs`：
  - `phaseAt` 在 `!row`（`21:00–24:00` 赛后休赛期，`running = false`）时返回 `signUpOpen: true`，与登录下发的 `is_act_running = false` 严格一致；比赛进行中（`12:30–21:00`，`big_state >= 2`）继续拒 `309`。
  - `83303` 成功回包改为 `codec.pack('pb_arena_contest_role', roleData(state))`。
  - 换期清空当期状态时保留累计 `sign_up_num`。
- `personal-server/test/arena-contest-login.test.mjs`：新增回归测试，覆盖 `21:47:52 CST`（`78472s >= 75600s`）登录 `is_act_running=false`、`83303` 报名成功返回 `pb_arena_contest_role`、同届重复报名拒 `3` 以及 `15:00 CST` 进行中窗口拒 `309`。

## 验证

| 级别 | 内容 | 结果 |
| --- | --- | --- |
| 组件与临时 TCP | `arena-contest-login.test.mjs`、`assistant-service.test.mjs`、`world-boss-and-red-envelope.test.mjs` + `npm run check:command-dispatch` | 全部通过；审计 1407/0 未路由 |
| 部署 | 命运一服（`140.143.142.251`，`fate-covenant-realm-1@data-game.service`） | 合入推送 `origin/main` 后备份部署 |
| APK 真机 | 21:00 后执行兔兔助手一键处理，确认不再弹出“仅显示物品不可操作”并顺利完成队列 | 待用户验收 |

## 防复发

- `arena-contest-login.test.mjs` 锁定 `21:00–24:00` 休赛期 `is_act_running=false` 与 `83303` 报名成功返回 `pb_arena_contest_role` 的一致性，以及 `12:30–21:00` 进行期拒 `309`。
- 已记入 [BUG-MEMORY.md](BUG-MEMORY.md) 与 [README.md](README.md)。

## 未验证项与边界

- 比赛对阵引擎、竞猜结算与 `83313/83314` 仍按 R1 维持原状；本轮未操作 APK/真机/模拟器。

---

## RA5 复发复盘（2027-01-01：争霸武道会 `12:30–21:00` 点击“报名下一届”仍弹“仅显示物品不可操作”）

- **现象与触发**：2027-01-01 `13:42:25–13:42:30 CST`（UTC `05:42:25Z / 05:42:30Z`），角色 `700001` 进入争霸武道会（`83301`，`period=6`，`sign_up_time=0`），点击“报名下一届”触发 `208` + `83303`（`seq=66/69`），服务端返回 `errCode=309`（`Arena contest sign-up window is closed`），客户端渲染为“仅显示物品不可操作”。
- **为什么 RA4 没拦住**：`RA4` 仅针对 `21:00–24:00` 赛后休赛期把 `signUpOpen` 改为 `true`，但沿用了 `bigState === SIGN_UP_BIG_STATE`（`00:00–12:30`）假设并在测试中把 `15:00` 写死为拒 `309`。实际上客户端在 `12:30–21:00` 比赛进行期间（`is_act_running=true`）对未报名玩家展示“报名下一届”并照常发送 `83303`。
- **修复**：`arena-contest-service.mjs:phaseAt` 将全时段 `signUpOpen` 均设为 `true`（仅保留等级 `>=25`、开服日 `>=3` 与同届重复报名 `signUpTime > 0` 拒 `3` 校验）；`arena-contest-login.test.mjs` 更新为验证 `13:42:25 CST` 进行中窗口点击 `83303` 报名成功返回 `pb_arena_contest_role` 并累加 `sign_up_num`，同届二次点击仍拒 `3`。
- **验证**：`arena-contest-login.test.mjs`、`daily-task-statistics.test.mjs`、`assistant-service.test.mjs` 共 `6/6` 通过；全量快速回归 `npm test` 通过（`tests=855 pass=848 fail=0 skipped=7`）；合入推送 `origin/main` 后部署命运一服，APK 真机待用户验收。
