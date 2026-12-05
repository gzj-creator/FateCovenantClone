# S3 隔离 APK 私服端点覆盖复盘

日期：2026-12-05（UTC+08:00）。范围：隔离包 `com.jzyx.ps` 构建和 PKR110 保数据覆盖；不修改原版、账号、线上库或服务。

## 复发原因

[S2](sdk-login-endpoints-20261204.md) 验证了 `classes6.dex` 的两个字符串以及其他成员字节不变；这证明改动范围，不证明私服配置覆盖完整。用户要求不能留原厂配置后，按同一签名候选（SHA256 `19394bcbf9e86eef4ef175d0cba516f9c328549dee2085ab141c3dadc7669855`）检查，确认还有以下相互独立的来源：

- `assets/jzyx_config.json` 和 `resources.arsc` 中的隐私及协议 URL，`assets/game_config.json` 中的可点击备案链接。
- `classes.dex` 的原厂根地址与 QuickSDK 发现、回调及上报地址；`classes6.dex` 的客服、公告、隐私、协议与支付附加路由。`res/xml/network_security_config.xml` 仍声明四个第三方明文域，APK 的 `application` 只声明了全局允许明文，未引用该 XML。
- 32/64 位 `*_lua_core.bundle` 各有 `NetTable.data.lua` 的 20 条 URL，包括账号状态和 IP 探测；两者仍用原厂 `156.224.19.202`。通用 Lua、业务表和原生库另有推送、遥测、活动、第三方登录或支付相关字符串，不能因启动入口改址就认定不会访问。
- 来源证据：REA APK 清单 `ev_b52af095533f82e39153155dc31cd7c21344cf582f7516ec55e51844f2de3895`；本机抽取件见 `analysis/scratchpad/private-endpoint-inventory-20261205.local-only.data/`。静态字符串证明配置或字节存在，不证明运行时发出请求。

## 防复发验收口径

按文本、DEX、编译资源、双 ABI Lua、原生依赖、在线发现和缓存分层复核。受管 QuickSDK、更新、选服和 Lua 账号状态须使用明确的私服配置；可选 IP 探测和不支持的集成不转发。每个替换 bundle 都要用实际字节核对 `assets/update.txt` 的长度和 MD5，并与线上及设备缓存清单区分。未观测真机出站不能声称全局封锁；保数据覆盖安装也不能代替旧角色重登。

## 续修：适配现网 HTTP，不走 HTTPS

前一版离线暂存把 HTTPS 当作私服必要条件，并迁移了非必需 IP 探测，不能适配现网。R2 按用户要求只改 APK：在受管启动配置中，SDK、选服、更新分别使用 `140.143.142.251:18880/18881/18882` 的 HTTP，游戏网关仍为 TCP `19090`。已识别的可选外连不降级或转发到私服，不修改证书校验。

## 构建与验证

- **组件：** `node --test tools/test-stage-private-apk-config.mjs` 6/6 通过。[暂存工具](../../../tools/stage-private-apk-config.mjs) 限定受管 SDK/更新 origin 为同主机 HTTP。双 ABI 保留私服 `/user/userStatus`，对 IP 探测、推送、日志上传的已识别路径提前返回；清理已识别的公告和活动外链，重算 `assets/update.txt` 的六条记录。暂存件本身不可安装。
- **DEX 与资源：** [Java 补丁工具](../../../tools/patch-private-apk-java.mjs) 校验三份 D8 重排后的类清单、端点替换和编译资源；两处 QuickSDK 遥测入口提前返回。无本服实现的已识别集成不转发。隐私/协议替换不是实际隐私流程，不能用于对外发布。
- **签包：** [R2 构建工具](../../../tools/build-private-http-apk.ps1) 校验替换 15 个成员，另 11,891 个非签名载荷内容不变。`resources.arsc` 保持不压缩，16 KB 对齐和 v1/v2/v3 签名通过，证书与 S2 一致。包为 `apk/private-http-20261205-r2.local-only.data/com.jzyx.ps.signed.apk`，4,263,390,929 字节，SHA256 `f3af0a7d7462e73c4815cd1b8813b2091434a58ff847db8aff3f8a675d750fea`；同目录 `private-http-verification.json`、`signed-artifact.json` 和 `signature-verification.txt` 为构建证据。
- **APK 真机安装：** PKR110 (`cf103355`) 于 2026-12-05 09:31:53 覆盖安装返回 `Success`。装后 `base.apk` 哈希与 R2 一致，`ceDataInode=2662625`、`deDataInode=2662774`、首次安装时间 `2026-11-10 21:33:03` 前后不变。未卸载、清数据或启动游戏。独立回退包 `apk/release/com.jzyx.ps.before-private-http-20261205.apk` 已核对为 4,185,681,257 字节，SHA256 与上文 S2 基线一致。
- **真机链路（非游戏进程）：** 用设备 shell 实测四端口 TCP 可连，版本接口和 SDK 发现均返回 HTTP 200，分别下发 `1.55.090365.364110` 和 `http://140.143.142.251:18880`；未发送凭据。这不证明应用内网络路径、SDK 验证或游戏握手通过。
- **残余缺口：** 线上和包内清单同为 `364110`，六条 Lua 记录的长度/MD5 都不同；未能读取应用私有缓存，未证实客户端实际采用哪份清单。原生或动态出站、启动和原角色进大厅都未验收。保留 SDK 自动登录配置及 [S2 记录](sdk-login-endpoints-20261204.md) 的历史账号校验风险，未用旧身份试登或通过公网 HTTP 发送密码。未部署、重启或改库，不把此候选标成可用快照。
