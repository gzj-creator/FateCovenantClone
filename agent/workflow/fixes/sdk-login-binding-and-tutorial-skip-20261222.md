# S5 已有角色密码登录绑定错误、SDK 辅助路由 404 与直入主题引导键覆盖

日期：2026-12-22（Asia/Shanghai）。基线：`bb8d1a4`（worktree `.worktree/fix-batch-20261207`）。

## 现象与触发

1. 用户反馈忘记旧账号登录名，且登录时显示“配置出错”。
2. 用户新号（手机号 `17607270093`，`role_id = 300001`）触发「直入主题」（`111` seq 12 / `112` seq 13，2026-12-22T07:56:48Z–07:56:51Z）后感觉缺少角色且状态不对劲。

## 证据路径

- 实时日志 `/data/game/realms/1/data/events.jsonl`：
  - `POST /v1/users/updateGameRoleInfo`（路径 SHA256 `6d51c09b...`）累计 **423** 次返回 HTTP 404（最新 `2026-12-22T07:56:45.264Z`）。
  - `POST /sdk/tracker/log`（路径 SHA256 `d3774da1...`）累计 **126** 次返回 HTTP 404（最新 `2026-12-22T07:56:38.213Z`）。
  - `2026-12-22T07:58:09.456Z` 记录 `userStatus` 返回 HTTP 405（客户端实际 `POST /user/userStatus` 在 `07:56:38.566Z` 已返回 200）。
- 只读数据库 `/data/game/realms/1/data/game.local-only.sqlite` 与配置 `/data/game/realms/1/data/sdk-password-login.local-only.json`：
  - `sdk-password-login.local-only.json` 记录 `loginCode: "galay123"`、`roleId: 1`，但库内该 `account_id`（`local-quick-5ca5ab03...`）实际绑定 `role_id = 100001`（57 级，51 英雄），`role_id = 1` 不存在。
  - `role_id = 300001` 持有 `2010101`、`2010201`、`1020601`（`104:106004:1`）、`2020601`（`108:110004:2`）；`module 16` 已完整标记 12 个 `EARLY_PROCESSES` 结束，但 `guides` 表因 `113`/`114` 覆盖 `106008`/`110008` 丢失了 `104`/`108` 的记录。

## 根因

1. `sdk-password-login.mjs:37` 按 `record.roleId` 校验 `accountForRole(roleId)`，而线上配置文件仍写着 `roleId: 1`，导致即便密码正确也必然以 `role_binding_mismatch`（`rcode: 1002`）拒绝。
2. `sdk-service.mjs` 未实现 `POST /v1/users/updateGameRoleInfo` 和 `POST /sdk/tracker/log`，客户端每次登录与进服均触发 `unimplemented_route` 404。
3. `tutorial-skip-service.mjs` 的 `EARLY_PROCESSES` 把别名流程 `113`/`114` 排在正式流程 `104`/`108` 之后，写入 `model.state.guides` 时后写者覆盖了共用末键 `106008`/`110008`。按 R15（[G8](tutorial-skip-popup-20261202.md)），`VeteranConst.res_pkg` 40/41 与无 `GuideAwardStep` 引用的 `GuideAward` 3–10/12 不做无依据伪造。

## 修复内容与影响范围

- `personal-server/sdk-service.mjs`：新增 `POST /v1/users/updateGameRoleInfo`（返回 `200 { result: true, message: 'ok', data: {} }`）与 `POST /sdk/tracker/log`（返回 `200 { rcode: 0, rdesc: 'ok', result: {} }`，允许查询串），不再记录 `unimplemented_route`。保留 `POST /user/userStatus` 方法校验不变。
- `personal-server/game/tutorial-skip-service.mjs`：调整 `EARLY_PROCESSES` 顺序为 `[102, 113, 104, 105, 106, 107, 114, 108, 109, 110, 115, 111]`，让别名流程先写，确保 `guides` 表保留归属 `GuideAward 1/2` 的 `104`/`108`，同时 `module 16` 仍标记全部 12 个流程完成。
- `personal-server/test/sdk-service.test.mjs`：新增 `updateGameRoleInfo` 与 `trackerLog` 回归测试（断言 HTTP 200 且无 `unimplemented_route`）。
- 线上数据配置 `/data/game/realms/1/data/sdk-password-login.local-only.json`（备份后修改）：`roleId` 由 `1` 修正为 `100001`。不重置用户密码哈希，不修改数据库存档。

## 验证等级

- **组件与临时 TCP**：`node --test test/sdk-service.test.mjs test/tutorial-skip.test.mjs` 31/31 通过（0 失败）。
- **部署**：备份 `sdk-service.mjs`、`game/tutorial-skip-service.mjs`、`sdk-password-login.local-only.json` 及 SQLite 在线一致性备份后上线命运一服并重启；校验服务 `active`、五端口（`18883` 仅回环）、SQLite `quick_check` 与新路由 HTTP 200 冒烟。
- **APK 真机**：待用户使用 `galay123` 重新登录验收（若忘记密码需由用户确认后另行重置）。

## 防复发措施

- `sdk-service.test.mjs` 固定回归 `POST /v1/users/updateGameRoleInfo` 与 `POST /sdk/tracker/log`，断言 200 且无 `unimplemented_route`。
- 密码登录配置须校验 `roleId` 与当前区服 `accounts` 表真实 `role_id` 一致（命运一服从 `100001` 起）。
- `tutorial-skip-service.mjs` 保证共用 `guide_key` 的别名流程先于正式流程写入 `guides`。

## 未验证项与已知边界

- `VeteranConst.res_pkg` 40/41 原表明细尚未恢复，按 R15 保持不伪造；`role_id = 300001` 已正常发放 `GuideAward 1/2`（`1020601`、`2020601`）。
- `galay123` 原密码为加盐 scrypt 哈希，无法反查明文；本次只修复 `roleId` 绑定错误。
- `GET /` 扫描流量保持 404 不做放开；`userStatus` 保持仅接受 `POST`。
