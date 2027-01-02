# 个人服务器 APK 快照

## 2027-01-02 龙息之地 GE5 真机已安装候选

- 覆盖前 PKR110 的 `com.jzyx.ps` 与 `hero-position-20261227.local-only.data/com.jzyx.ps.signed.apk` 及独立备份 `release/com.jzyx.ps.before-dragon-20270102.apk` 一致，4,269,977,333 字节，SHA256 `7beaae8c05b08a86af9c5039d7043300e5dcf2e37163925dfb2cacce80d3adbf`。
- `dragon-20270102.local-only.data/com.jzyx.ps.signed.apk`，4,269,977,333 字节，SHA256 `ee0bca6fccba18f05255c3d4424cfbbafa780e24f43ea1ad21250394d7c8408e`，`com.jzyx.ps` 1.55.090365（362155）。由上述备份经 `tools/stage-dragon-monster.mjs` 修改双 ABI 点怪回调和清单。签名 v1/v2/v3、对齐及安装后哈希通过，见同目录 signed-artifact.json、signature-verification.txt 和 [GE5](../agent/workflow/fixes/cabin-dragon-20270102.md)。依赖已有 PlayerPrefs `SubDownloadFinish=1`。保数据覆盖成功，游戏内点击、确认和战斗待用户验收。

## 2026-12-27 停用 SP 千千结离线候选

- 来源 `hero-position-20261227.local-only.data/com.jzyx.ps.signed.apk`，独立备份 `release/com.jzyx.ps.before-retire-sp-20261227.apk`，均 4,269,977,333 字节，SHA256 `7beaae8c05b08a86af9c5039d7043300e5dcf2e37163925dfb2cacce80d3adbf`。
- `retire-sp-20261227.local-only.data/com.jzyx.ps.signed.apk`，4,269,977,333 字节，SHA256 `8eacc3debecfb9123eed46aebcdd29c5efec71c239f76dc3f53715bea6b3af41`。`com.jzyx.ps` 1.55.090365（362155），同证书 v1/v2/v3 和 16 KB 对齐通过。见目录内 `signed-artifact.json`、`signature-verification.txt`、`signed-badging.txt` 与 [SP1](../agent/workflow/fixes/retire-sp-qianqianjie-20261227.md)。需 `SubDownloadFinish=1`，未安装，图鉴和缓存待真机验收。

## 2026-12-27 普通升星定位候选，PKR110 保数据覆盖通过

- 真机更新前核对设备 `com.jzyx.ps` 的 base.apk 与 `private-http-20261205-voucher.local-only.data/com.jzyx.ps.signed.apk` 一致，独立备份 `release/com.jzyx.ps.before-pkr110-hp1-20261227.apk`，三者均为 4,263,390,929 字节，SHA256 `3a9014a7272736ef6d3631effd7813fa9efc078cb4b9a7846ffe7670f014aa59`。
- 2026-12-27 18:28:36 设备时间，ADB 增量模式读取本地包时报 `Bad file descriptor`，改用 `install --no-incremental -r --streaming` 成功。安装后设备包大小、SHA256 与下方候选一致，appId 10454、用户 0 的 ceDataInode 2662625、deDataInode 2662774、首次安装时间 2026-11-10 21:33:03 均与原记录一致。保留数据覆盖通过，游戏内缓存、登录及界面待验收。

- 来源 `ge-dp-20261223.local-only.data/com.jzyx.ps.signed.apk`，独立备份 `release/com.jzyx.ps.before-hero-position-20261227.apk`，均 4,263,390,929 字节，SHA256 `63f2d637f32fe93e8017228b6de1ce3b8c64870079ed620c90a594b6df48a6f4`。
- `hero-position-20261227.local-only.data/com.jzyx.ps.signed.apk`，4,269,977,333 字节，SHA256 `7beaae8c05b08a86af9c5039d7043300e5dcf2e37163925dfb2cacce80d3adbf`。`com.jzyx.ps` 1.55.090365（362155）。同证书 v1/v2/v3 与 16 KB 对齐通过。目录内 `signed-artifact.json`、`signature-verification.txt`、`signed-badging.txt` 及 [HP1](../agent/workflow/fixes/hero-position-battle-20261227.md) 记录验证。需 `SubDownloadFinish=1`，设备缓存、安装及 UI 待用户验收。

2026-11-07 用户最终规则：**APK 只放在本目录，不进入 Git 历史，也不通过 Git LFS 提交**。每次修改前先保留上一版的独立备份并校验大小、SHA256，验收后再保存新版本。保留至少上一版，不覆盖唯一备份，不自动删除旧备份。只提交说明文档和代码；签名材料、密码和设备数据备份仍仅本地保存。

## 2026-12-23 命运回廊离线候选

| 项目 | 记录 |
| --- | --- |
| 原包与独立备份 | `private-http-20261205-voucher.local-only.data/com.jzyx.ps.signed.apk`、`release/com.jzyx.ps.before-ge-dp-20261223.apk`，均为 4,263,390,929 字节，SHA256 `3a9014a7272736ef6d3631effd7813fa9efc078cb4b9a7846ffe7670f014aa59` |
| 候选 | `ge-dp-20261223.local-only.data/com.jzyx.ps.signed.apk`，4,263,390,929 字节，SHA256 `63f2d637f32fe93e8017228b6de1ce3b8c64870079ed620c90a594b6df48a6f4` |
| 身份 | `com.jzyx.ps` 1.55.090365，versionCode 362155。原隔离证书签名，v1/v2/v3 与 16 KB 对齐通过 |
| 内容 | 双 ABI `DestinyPveTable.data.lua` 的 `TreasureCfg[30].end_time` 设为 0，继续展示 141417，同步 `assets/update.txt` 两行 |
| 验收与前置 | [GE2 / DP2 离线证据](../agent/workflow/fixes/explore-corridor-entry-20261223.md)。需要 `SubDownloadFinish=1`，升级后缓存优先级及设备表现待验收。仅本地保存候选，未安装。 |

## 当前快照

| 项目 | 值 |
| --- | --- |
| 文件 | `release/com.jzyx.ps.v11-public-140.143.142.251.apk` |
| 大小 | 4,185,759,009 字节 |
| SHA256 | `3caa14ca150f8259f5e83d263e6a0a43f9b94df7eb9e3d3f58e0fdc494970d95` |
| 包名 / 版本 | `com.jzyx.ps` / `1.55.090365`，versionCode `362155` |
| 签名 | v1/v2/v3 重签；16 KB zipalign |
| 证书 SHA256 | `994c7d946fc38c8d7fff2cb77be9847a73eb248920d57185f355ce7059729fc7` |
| 来源 | `com.jzyx.ps.v10-recharge-fix.apk` |
| 内容 | v10 功能不变；`game_config.json` 与 `quicksdk.xml` 的服务地址改为 `140.143.142.251`，原有端口不变 |
| 状态 | 已生成并签名；按用户要求未做设备登录或逐文件复核 |

## 使用条件

- 只操作隔离包 `com.jzyx.ps`，设备 `127.0.0.1:16448`；原版 `com.jzyx.my` 不操作。
- 使用 `tools/local-server-device.ps1` 配置端口和启动；服务状态以 `personal-server/runtime.local-only.data/server.local-only.json` 为准。
- 看板娘仍依赖 `/data/user/0/com.jzyx.ps/shared_prefs/com.jzyx.ps.v2.playerprefs.xml` 中的 `SubDownloadFinish=1`，未烘焙进 APK。
- 数据恢复需按实际 UID 修复 owner、缓存 group、SELinux 标签，不要硬编码旧 UID。
- 原证书私钥缺失，本次完整备份后重装并恢复数据。新旧证书不同，不能直接相互 `install -r`。
- 新签名材料位于 `personal-server/secrets/apk-signing.local-only.data/`，后续更新需保留该目录，不提交私钥或密码。
- Git 不保存 APK，本目录需要随项目另外备份。
- APK 基于原客户端修改、包含原资源，仅供本地个人服务器联调，不作最终发行包。

## SDK 改址候选

| 项目 | 值 |
| --- | --- |
| 文件 | `sdk-endpoints-r1-20261204.local-only.data/com.jzyx.ps.signed.apk` |
| 大小 | 4,185,681,257 字节 |
| SHA256 | `19394bcbf9e86eef4ef175d0cba516f9c328549dee2085ab141c3dadc7669855` |
| 包名 / 版本 | `com.jzyx.ps` / `1.55.090365`，versionCode `362155`，证书与 B16+B18 相同 |
| 来源 | `b16-b18-20261202.local-only.data/com.jzyx.ps.signed.apk`；前置独立备份 `release/com.jzyx.ps.b16-b18-before-sdk-endpoints-20261204.apk`，4,185,763,141 字节，SHA256 `1d1e8636bc3ed50020495364ff5f022c787564e1d0b931f4663f398effe88f7f` |
| 内容 | 登录和状态根地址由旧主机改为 `http://140.143.142.251:18880`，保留原末尾斜杠；资产和其他 APK 载荷不变 |
| 验证 | v1/v2/v3 签名、16 KB 对齐、目标 DEX 和其余 11,905 个非签名成员校验通过；2026-12-04 PKR110 保数据覆盖安装通过，包哈希一致。未启动或验收登录，不替换当前快照。见 [S2 记录](../agent/workflow/fixes/sdk-login-endpoints-20261204.md) |
| 前置及限制 | 保留 B16+B18 的资源与缓存前置条件；不改 `SubDownloadFinish`。本包不修复历史账号校验失败删缓存，原身份重登尚未验证。 |

该候选不是私服独占包。后续确认双 ABI `NetTable`、其他 SDK 回退与编译资源仍有原厂端点；它是下方 R2 的构建基线。

## 私服 HTTP 真机候选

| 项目 | 值 |
| --- | --- |
| 文件 | `private-http-20261205-r2.local-only.data/com.jzyx.ps.signed.apk` |
| 大小 | 4,263,390,929 字节 |
| SHA256 | `f3af0a7d7462e73c4815cd1b8813b2091434a58ff847db8aff3f8a675d750fea` |
| 包名 / 版本 | `com.jzyx.ps` / `1.55.090365`，versionCode `362155`；同证书，v1/v2/v3 与 16 KB 对齐通过 |
| 来源 / 回退 | 基于上方 S2；独立备份 `release/com.jzyx.ps.before-private-http-20261205.apk` 的大小、SHA256 与 S2 一致 |
| 内容 | 受管 SDK/选服/更新使用现网私服 HTTP，保留游戏 TCP；屏蔽已识别的可选外连，重算双 ABI 六条 Lua bundle 清单 |
| 验证 | 15 个替换成员和 11,891 个未变载荷校验通过。2026-12-05 PKR110 同签名保数据覆盖通过，装后包哈希、数据目录标识均已核对。见 [S3 记录](../agent/workflow/fixes/apk-private-endpoint-coverage-20261205.md#构建与验证) |
| 前置及限制 | 不改 `SubDownloadFinish`；线上/缓存清单的实际优先级、应用出站、旧角色登录和玩法未验收。不替换上方快照。 |

## 代金券支付候选

| 项目 | 值 |
| --- | --- |
| 文件 | `private-http-20261205-voucher.local-only.data/com.jzyx.ps.signed.apk` |
| 大小 / SHA256 | 4,263,390,929 字节；`3a9014a7272736ef6d3631effd7813fa9efc078cb4b9a7846ffe7670f014aa59` |
| 包名 / 版本 | `com.jzyx.ps` / `1.55.090365`，versionCode `362155`；同证书，v1/v2/v3 和 16 KB 对齐通过 |
| 来源 / 回退 | 从上方 R2 构建。独立备份 `release/com.jzyx.ps.r2-before-voucher-20261205.apk` 与 R2 大小、SHA256 一致 |
| 真机状态 | 2026-12-05 11:33:57（UTC+08:00）PKR110 同签名保数据覆盖成功；装后 SHA256、原数据目录标识和首次安装时间已核对。未打开游戏或下单 |
| 证据 | 同目录 `lua-verification.json`、`voucher-apk-verification.json`、`signature-verification.txt`、`device-install-verification.json`；见 [W9 支付修复](../agent/workflow/fixes/voucher-payment-priority-20261205.md) |
| 前置及限制 | 沿用 R2 私服配置和既有数据，不改 `SubDownloadFinish`。支付确认框须真机复验，暂不标为可用快照。 |

### 这轮 APK 改了什么

- **SDK 改址（S2）：** `classes6.dex` 只替换登录和状态请求共用的两条根地址字符串，未改登录方法或历史账号处理逻辑。
- **私服 HTTP（R2，相对 S2 共 15 个载荷）：** `assets/game_config.json`、`assets/jzyx_config.json`、`assets/quicksdk.xml` 改受管配置；SDK、选服、更新走 `140.143.142.251:18880/18881/18882` 的 HTTP，游戏仍走 TCP `19090`。32/64 位 `core`、`general`、`project` 共六个 Lua bundle 改账号状态地址、停用已识别的可选 IP 探测、推送、日志上传及外链，重算 `assets/update.txt` 对应六条记录。`classes.dex`、`classes4.dex`、`classes6.dex` 改 SDK 端点及两处遥测入口；`resources.arsc` 与 `res/xml/network_security_config.xml` 清理对应编译配置。不改证书校验；没有证据表明所有动态或原生出站均已禁用。
- **代金券优先（W9，相对 R2 仅 3 个载荷）：** 两个 `assets/Android/script/lua/{32,64}_lua_project.bundle` 各只改 `RechargeMgr.lua` 的现金商品支付方式选择；券足额时默认先弹券确认。`assets/update.txt` 仅同步这两个 bundle 的大小/MD5 记录。另 11,903 个非签名载荷逐项 SHA256 不变；没有再次改地址、登录、商品表、价格、龙晶或钻石商品、奖励和限购，也没有修改服务端或存档。

## 本地回退

当前 v11 的独立备份为 `release/com.jzyx.ps.v11-before-b16-20261201.apk`，大小及 SHA256 与当前快照一致。B16 与 B16+B18 签名候选均保留，未替换当前快照；验收状态见 [B18 构建记录](../agent/workflow/fixes/apk-bundle-manifest-coverage-20261202.md#构建与验证)。

2026-12-02 目录清理：移除 `b16-20261201.local-only.data/` 和 `b16-b18-20261202.local-only.data/` 中可重建的未签名 APK、对齐中间包及 `staging/`，共 16,740,919,242 字节。删除前复核两份签名候选的 SHA256，并确认暂存的 `assets/update.txt` 与各自签名包内副本逐字节一致。签名候选和构建、校验证据均保留，当前快照和验收状态不变。

2026-12-02 按用户要求清理旧包：移除 v8b，以及与 `com.jzyx.ps.v10-recharge-fix.apk` 字节相同的 `com.jzyx.ps.v10-before-public-endpoint-20261110.apk`、`com.jzyx.ps.v10-before-public-repro-20261130.apk`。保留的 v10 为 4,185,758,937 字节，SHA256 `d7beb6464ed305336704c5e1150093e66eed8a66ff41fdee45b5256d1ad0ecae`。

保留 `com.jzyx.ps.v9-working.apk`。与它内容不同、含冲榜配置修正的旧设备安装包，现仅保留已核对的原始副本 `analysis/experiments/recharge-fix-20261107/device-backup.local-only.data/com.jzyx.ps.installed-before.local-only.apk`（4,185,758,901 字节，SHA256 `70d0f7d6e01e95e62d4616cf51882c1373a299cffed7917e65b3722fa8667620`），移除了 `apk/` 里的同哈希副本 `com.jzyx.ps.v9-before-recharge-fix.apk`。

完整数据备份及逐文件恢复校验在上述来源目录，保留 `SubDownloadFinish=1`。回退前再次备份当前数据，避免覆盖之后的进度。

验证证据位于 `analysis/experiments/recharge-fix-20261107/`：构建记录 `apk-installed-base/recharge-fix-apk.json`、签名记录 `signed-installed-base/`、恢复记录 `device-backup.local-only.data/restore-verification.local-only.json`，大厅截图 `device-validation.local-only.data/login/screen.png`。组件修复和 2239 项服务测试见 [修复记录](../agent/workflow/fixes/daily-discount-acc-recharge-20261107.md)。
