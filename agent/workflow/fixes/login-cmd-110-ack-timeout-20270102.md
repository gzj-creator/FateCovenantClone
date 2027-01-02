# R11 登录卡住并超时断线重连（`110` `req_role_set_recommend_lv` 漏回空 ACK 帧，DG11 同类复发）

日期：2027-01-02（Asia/Shanghai）。基线：`origin/main@a227a0c`。

## 复发复盘（为什么 DG11 没拦住）

- [DG11](demigod-act-login-module92-and-gifts-20270101.md)（`1429f94`）定位了 `gateway.mjs:2736` 在 `result?.data === null` 时跳过回帧导致客户端等待 `76006` 超时 7.4 秒断线重连，但当时只修复了 `skin-service.mjs` 的 `76006`/`76004`，未对同走 `roleSupportServices` 派发块的 `role-service.mjs` 中其余 `data: null` 命令逐一审计与加 TCP 回帧回归测试。
- `block-j-role-support.test.mjs` 和 `block-j-role-gateway.test.mjs` 从未调用过 `110`（`req_role_set_recommend_lv`），导致该命令自上线起一直返回 `data: null`。

## 现象与触发

- 玩家（`roleId=700001`）冷启动登录时界面长时间转圈卡住，约 7.2–8.3 秒后客户端强制断线并重连 `909103`（部分登录甚至连续触发两次 8 秒超时重连）。
- 命运一服 `journalctl -u fate-covenant-realm-1@data-game.service` 实测证据（UTC）：
  - `2027-01-02T04:49:43.329Z` `[e66fafb6]` `CMD type=110 seq=12 bytes=3` 无 `s2c_frame_sent` → `04:49:50.430Z` `game_closed`（7.10s）→ 重连 `[2812d333]` → `04:49:51.646Z` `CMD type=110 seq=12` 无回包 → `04:49:59.075Z` `game_closed`（7.43s）。
  - `2027-01-02T05:38:04.827Z` `[fb97f907]` `CMD type=110 seq=12 bytes=3` 无 `s2c_frame_sent` → `05:38:12.320Z` `game_closed`（7.49s）→ 重连 `[e58be79f]`。
  - `2027-01-02T05:38:56.207Z` `[47f76e87]` `CMD type=110 seq=12 bytes=3` 无 `s2c_frame_sent` → `05:39:03.372Z` `game_closed`（7.16s）→ 重连 `[1387bc68]`。
  - 当日日志中共检出 12 次 `type=110`，全部无 `s2c_frame_sent`。

## 根因

- `personal-server/game/role-service.mjs:454` 的 `setRecommendLevel`（命令 `110` `req_role_set_recommend_lv`）返回 `{ value: { recommendLv: level }, data: null }`。
- `personal-server/game/gateway.mjs:2743` 对 `roleSupportServices` 仅在 `result?.data !== null && result?.data !== undefined` 时调用 `send(seq, result.data)`，导致 `110` 被静默吞掉回包，客户端 RPC 等待器 7.4 秒超时触发断线重连。
- 同文件审计发现 `105`（`record_pass_all_mission`）、`1306`（`req_role_title_attr`）、`1314`（`req_role_refresh_power`）也错误返回 `data: null`（而 `39001`/`78901`/`98201` 与 `story-service` `304`/`305` 为单向 `Cast` 保持 `data: null`）。

## 修复内容与影响范围

- `personal-server/game/role-service.mjs`：
  - `setRecommendLevel`（`110`）、`recordPassAllMission`（`105`）、`roleTitleAttr`（`1306`）、`refreshPower`（`1314`）返回值由 `data: null` 改为 `data: Buffer.alloc(0)`，确保经 `gateway.mjs` 立即回传 `pb_s2c { seq }` 空 ACK 帧。
  - 保留已证实单向 `Cast` 命令 `39001`、`78901`、`98201` 返回 `data: null`。
- `personal-server/test/block-j-role-support.test.mjs` 与 `personal-server/test/block-j-role-gateway.test.mjs`：
  - 新增 `110`（及 `105`/`1306`/`1314`）单元与真实 TCP 网关回包断言（校验 `seq` 匹配、无 `err`、空 `data` ACK 帧及 `recommend_lv` 持久化）。

## 验证等级

- **组件与临时 TCP**：`block-j-role-support.test.mjs`、`block-j-role-gateway.test.mjs`、`npm run check:command-dispatch` 及关联套件全部通过。
- **部署**：提交合入 `origin/main` 后备份上线命运一服，校验服务、五端口与 SQLite 完整性。
- **APK 真机**：待用户重新登录复测。

## 防复发措施

- `block-j-role-gateway.test.mjs` 真实 TCP 用例锁定 `110` 必须立即返回匹配 `seq` 的空 `pb_s2c` ACK 帧，同时继续守护 `39001/304/305/98201` 单向命令不误发空帧。
- `block-j-role-support.test.mjs` 锁定 `105/110/1306/1314` 返回 `Buffer`（非 `null`）。

## 未验证项与已知边界

- 未操作 APK/模拟器，真机冷启动登录流程待用户验收。
