# SA6：抢占天梯进不去、显示“暂无数据”（空服未下发 target=2 服务端功能位 FunOpen 2005）

- 日期：2027-01-01
- 编号：SA6
- 状态：服务端修复与本地测试完成，待合入 `main` 并部署命运一服；APK 真机待用户验收

## 1. 现象与触发

- 用户反馈：`抢占天梯进不去，显示暂无数据`。
- 线上日志（`/data/game/realms/1/data/events.jsonl`，`2027-01-01T05:41:51.655Z`–`05:42:16.316Z`，role `700001`，`seq=51/52/54/55/57/60`）：
  ```json
  {"event":"command","type":4031,"seq":51,"bytes":6}
  {"event":"fun_open_command_denied","type":4031,"access":"write","requires":[2005],"missing":[2005]}
  {"event":"s2c_frame_sent","seq":51,"errCode":309,"type":4031}
  ```
- 玩家点击抢占天梯入口发出 `4031`（`req_swap_arena_get_match`）时被网关门禁以 `errCode: 309` 拒绝，客户端拉不到对手列表因而显示“暂无数据”。

## 2. 证据路径

- 线上日志：`/data/game/realms/1/data/events.jsonl`（`fun_open_command_denied`，`type=4031`，`requires=[2005]`，`missing=[2005]`）
- 线上库只读核对（`/data/game/realms/1/data/game.local-only.sqlite`）：
  - `login_modules` 模块 `3`（`res_fun_open_login`）：全服 29 个角色中 `has 2005: 0`；真实玩家 `role 700001` 的 `FunOpen 1040`（`TID_ARENA`）已开启（`has 1040: true`），但 `target_tid=2` 位图为空。
- 原服抓包对照（`personal-server/fixtures/login-modules.seed.json`，9 级新号登录模块 `3`）：
  - 原服登录即在 `target_tid=2` 下发 `[2002, 2003, 2004, 2005, 2008]`（`has 2005: true`，而 `has 1040: false`）；客户端个人竞技场入口 UI 门禁为 `1040`（`TID_ARENA`），服务端全局功能开关为 `2005`（`TID_SWAP_ARENA`，`target=2`）。
- 源码与配置：
  - `personal-server/config/fun-open-rules.json`：`FunOpen 2005` 标为 `target: 2`、`status: "evidence_gap"`（`target_2_not_client_requested`），客户端 `7000` 仅允许 `1001..1999` 永不请求 `2005`。
  - `personal-server/game/feature-service.mjs`：`reconcileModel()` 在空服新号与存量角色登录时未下发 `2005`，导致 `command-gate-rules.json` 对 `4031–4040` 的 `requires: [2005]` 永久拒绝。

## 3. 根因

`FunOpen 2005`（`TID_SWAP_ARENA`）属于 `target=2` 服务端侧功能开关（原服抓包中 9 级号登录即由服务端下发，客户端 `type 7000` 永不申请）。空服创角（`emptyRealm: true`）模块 `3` 初始为空，`feature-service.mjs:reconcileModel` 因 `2005` 处于 `evidence_gap` 未将其写入模块 `3`，导致所有真实角色模块 `3` 均缺少 `2005` 位，点击抢占天梯发 `4031` 被门禁拒为 `309`，客户端显示“暂无数据”。

## 4. 修复内容与影响范围

- `personal-server/game/feature-service.mjs`：在 `reconcileModel` 中，若未对 `2005` 配置 `force_close` 覆盖，则自动向模块 `3` 补齐 `FunOpen 2005`（`target_tid=2`），与原服登录抓包保持一致，同时保留管理员 `force_close` 关闭能力与客户端个人入口 `1040` 门禁。
- `personal-server/test/command-gate-gateway.test.mjs`：新增 `emptyRealm: true` 真实回环 TCP 回归，验证新号登录后自动获得 `2005` 位并成功执行 `4031` 返回 15 条 `pb_swap_arena_match_toc`，以及配置 `featureOverrides.set(..., funId: 2005, mode: 'force_close')` 后仍正确拒为 `309`。

## 5. 验证等级

- **组件与临时 TCP 测试**：`command-fun-open-gates.test.mjs`、`command-gate-gateway.test.mjs`、`arena-guide-commonmap-20261208.test.mjs`、`swap-arena-gradient-and-award.test.mjs`、`fun-open-rules.test.mjs` 共 `24/24` 通过。
- **全量快速回归**：`npm test`（146 个测试文件）通过（`tests=855 pass=848 fail=0 skipped=7`）。
- **部署验证**：待合入 `origin/main` 后在命运一服备份、冒烟、重启并校验五端口与 SQLite 完整性。
- **APK 真机验收**：未操作设备/APK，待用户线上重登后进入抢占天梯确认。

## 6. 防复发措施

- `command-gate-gateway.test.mjs` 使用 `emptyRealm: true`（不依赖带历史 `target_tid=2` 位图的 `login-modules.seed.json`）真实 TCP 断言登录自动下发 `2005`、`4031` 返回 15 名对手，且 `force_close` 仍可关闭。

## 7. 未验证项与已知边界

- 原服抓包其余 `target_tid=2` 位（`2002/2003/2004/2008`）目前未阻断核心命令，本轮仅按实证精准补齐 `2005`，不盲目批量放开其他未核验 `target=2` 功能位。
- APK 真机进入抢占天梯界面与挑战待用户验收。
