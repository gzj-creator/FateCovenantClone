# S2 QuickSDK 登录和状态地址仍指向旧服务

日期：2026-12-04（UTC+08:00）。状态：离线验证、真机保数据覆盖安装通过；真机登录待验，未修改线上服务。

## 现象与根因

真机打开隔离包时报网络错误，选中历史账号后本地记录可能消失。排查时私服有启动请求但无该次登录请求。v11 发布只改了 `assets/game_config.json` 和 `assets/quicksdk.xml`，未覆盖 `classes6.dex` 内独立的 SDK 根地址。B16+B18 所含 `AsyncHttpClient.getOauth`（`0x467f40`）仍将手机号登录、验证码及 `POST /user/tokenVerifySdk` 指向 `http://156.224.19.202`；其 `getStatusUrl`（`0x467fb8`）使用同源的带斜杠地址。真机辅助探测旧地址失败，未捕获事发时那一次校验回调。不是已有修复 [S1](sdk-ip-discovery-404-20261118.md) 的辅助探测路由。

## 修复与备份

- 原 B16+B18 签名包未动。改包前独立备份到 `apk/release/com.jzyx.ps.b16-b18-before-sdk-endpoints-20261204.apk`，与原包均为 4,185,763,141 字节，SHA256 `1d1e8636bc3ed50020495364ff5f022c787564e1d0b931f4663f398effe88f7f`。
- `tools/build-sdk-endpoints-apk.ps1` 用锁定的 B16+B18 包构建。`tools/patch-sdk-endpoints-dex.mjs` 只把索引 25426、25427 的根地址改为 `http://140.143.142.251:18880` 及带斜杠版本；复用这两个常量的回退地址同步改变。独立的支付、公告、隐私等 URL 未整体替换。未修改登录、删缓存、页面恢复逻辑，也未修改任何资产和区服配置。
- 候选包、SHA256、签名及历史前置条件见 [APK 快照记录](../../../apk/README.md#sdk-改址候选)。取证 DEX 位于 `analysis/scratchpad/sdk-login-20261204.local-only.data/classes6.dex`；离线产物的 `signed-artifact.json` 和 `sdk-endpoints-verification.json` 同候选包保存。

## 验证与防复发

- **离线组件与包完整性：** 比较全部 37,591 个 DEX 字符串，仅两条变更；两个方法的指令与引用索引保持原样，Android SDK `dexdump` 读取和校验通过；非基线 DEX 拒绝。签名包逐项核对，另 11,905 个非签名成员的 SHA256 全部一致，包括 B16+B18 更新清单。证书与安装基线一致，v1/v2/v3、16 KB 对齐、包名和版本通过。
- **APK 真机安装：** 2026-12-04 23:58:44（UTC+08:00）在 PKR110 通过 USB 执行 `adb install -r --no-incremental --user 0`，返回 `Success`。覆盖前包哈希匹配 B16+B18，覆盖后 `base.apk` 的 SHA256 与改址候选一致；用户 0 的 `ceDataInode=2662625`、`deDataInode=2662774` 和首次安装时间前后不变。依用户要求未另做备份；未卸载、清数据、启动或登录。
- **未验证：** 未做临时 TCP、远端部署或 APK 真机登录。旧账号的服务端身份映射及历史 token 是否可用不能由改址、端口通或 HTTP 200 推断。SDK 在校验失败时删除本地历史账号的逻辑仍在；不要清数据或用正式旧账号直接验证。先在隔离环境确认实际目的地址、同一账号在旧存档下重登，再验收真机。
- **复发门禁：** 公网改址不能只查 XML/JSON 和启动流程；同时核对签名包 DEX 的登录/状态根地址、实际方法和路径，并将有效会话进入原角色与仅到达 SDK 入口分开记录。
