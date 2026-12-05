# S4 为已有角色增加账号密码登录

2026-12-05（UTC+08:00）。用户要用 6–50 位账号名 `galay123` 登录命运一服的原角色，不重建角色、不替换 QuickSDK 绑定。

## 定位与防复发

- SSH 核对 `fate-covenant-realm-1@data-game.service` 才是实时一服，运行目录 `/data/game/realms/1/release`，数据目录 `/data/game/realms/1/data`。旧部署文档的单元和路径不可复用。
- 实时库只读核对：一服角色 1 为 15 级、33 英雄，有既有账户和 QuickSDK 绑定；角色 2 为 1 级、2 英雄。`galay123` 未占用。`accounts.login_code` 是资料而不是认证凭据，SDK `/user/login` 只认配置里的静态测试账户，直接更新该列无效。
- 新口令登录要签发给原 `account_id`，授权时重新校验角色归属。旧 QuickSDK 映射、`accounts`、存档与 APK 不改。变更前后按旧账号 ID 校验，不以 HTTP 200 代替身份比对；错密码、归属漂移不得签发会话。

## 证据与验收

- SDK 可选读取当前区服数据目录中的 `sdk-password-login.local-only.json`。只保存盐和 scrypt 校验值；每次验证成功后再次核对角色绑定，再给同一个 `account_id` 签发会话。原静态测试账户、QuickSDK 和手机号路径不变，不改 SQLite 资料。配置只在启动时读取，轮换仅重启对应区服。
- 组件与临时 TCP：`node --test personal-server/test/sdk-service.test.mjs personal-server/test/account-isolation.test.mjs` 31/31。新用例覆盖名称校验、错密码、旧身份签发、跨账号 token 拒绝、绑定漂移拒绝、原测试账号仍可用。
- 线上：校验原两份源码 SHA256，定点更新 SDK 三个文件及私有配置；只重启 `fate-covenant-realm-1@data-game.service`。PID `199208 → 834104`，保留现有目录，代码回退件位于 `/data/game/backups/sdk-login-20261205.ALTW578w/before/`，不恢复旧库覆盖存档。
- 仅经 SSH 在远端回环测试：错密码返回 401，`galay123` 正确口令返回旧角色 1 的账户 ID，`tokenVerifySdk` 通过；库中仍为 2 个角色／2 个账户，原角色仍为 15 级、33 英雄。未测试 APK 入大厅，不改设备。新口令仅写当前 Windows 用户可读的忽略文件，不复用聊天口令，不把口令或 token 写进记录、命令参数或公网请求。

## 真机复查：401 被 SDK 显示为网络错误

- 2026-12-05（UTC+08:00）一服 `/data/game/realms/1/data/events.jsonl`：10:04:09.938、10:04:31.616 两次 `/user/login` 均走完表单与签名验证，返回 `HTTP 401 / rcode 1002`；真机 `LogFiles/Info_2026_12_05- -09_39_46.txt` 在 10:04:10.894、10:04:32.547 记录 `onLoginFailed`。10:03 的两条 404 匹配 `/sdk/tracker/log`，不是登录路由。未观察到这两次尝试后的 token 校验或游戏连接。
- `analysis/scratchpad/sdk-login-20261204.local-only.data/classes6.disasm.txt`：`ResponseHandler.processResponse`（`0x468350`）只将 2xx 交给正文解析；`JZService$q.onFailure`（`0x48a438`）使用 `jzyx_request_fail`，R2 包字符串为“网络发生错误 请重新尝试”。因此 `401` 的 `rdesc` 未显示。R2 `res/layout/jzyx_activity_common_login.xml` 允许 32 位密码及大小写字母和数字，现有 16 位密码未超过限制；`JZService.commonLogin`（`0x48ad54`）发标准 MD5。
- 用已部署的 resolver、现行配置和只读 SQLite 核对，本机私有口令仍通过并映射原角色 1。历史日志不能区分真机这次是账号不匹配、密码校验未过还是其他拒绝分支。后续诊断仅记录失败类别，不写口令、摘要或 token；若适配 SDK 失败回包，保持非零业务码、不签发会话，分别验拒绝提示和原角色进大厅。本次未改服务、配置、数据库、设备或 APK。

## SDK 拒绝回包修复与部署

- 旧 S4 测试的 HTTP 客户端会读取 401 正文，没覆盖真机 SDK 的 2xx 门槛。已签名的 `/user/login` 凭据拒绝现在回 HTTP 200、`rcode=1002`、可显示的通用提示和空 `result`，不签发会话。无效签名 `401/1001`、无效 token `401/1003` 不变。仅服务端记录固定拒绝类别，客户端不区分未知账号与密码错误。
- 回归断言覆盖错误账号、密码、摘要格式和归属变化；拒绝请求不创建或写入会话文件。正确口令签发原身份，跨账号 token 仍被拒绝。`sdk-service.test.mjs`、`account-isolation.test.mjs`、`multi-realm-gateway.test.mjs` 共 32/32。
- 2026-12-05 一服仅替换 `sdk-service.mjs`、`sdk-password-login.mjs`，重启该单元（PID `834104 → 854963`）；核对线上原包源码摘要，备份在 `/data/game/backups/sdk-login-response-20261205.QT86bx`。没有改账号配置、角色库、QuickSDK 映射、APK 或设备。
- 10:42:21（UTC+08:00）的回环请求是经 SSH 的受控验收，不是真机点击：错密码 `200/1002`、无会话、日志仅 `password_mismatch`；本机私有口令 `200/0`，会话对应原角色 1，`tokenVerifySdk` 为 `200/0`，角色和账户各仍 2。真机的新错误提示及原角色入大厅仍待玩家验证。
