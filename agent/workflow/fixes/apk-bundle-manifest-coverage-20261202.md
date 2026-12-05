# B18 APK 包内资源未登记：首充入口及同类清单漏项

日期：2026-12-02（UTC+8）。基线：公网 v11 原包；代码 `main@c03fd87`。状态：14 条漏项已补齐，候选包签名、静态校验和 PKR110 保数据覆盖安装通过，待运行验收。

## 复发复盘

- [B16](journey-40202-interruption-todo-20261129.md) 的定向断言只检查两条战斗特效路径，能防住已知退场，却不能拦截其他功能的同类清单遗漏。用原 v11 和 B16 候选重查全部 `assets/Android/**/*.bundle`：共 9,930 个（`sub_first` 644 个），原包漏 14 条，B16 尚漏 12 条。Unity 索引的 9,874 个路径均有包内文件；两者不是同一张清单。
- 原包及 B16 候选在加载首充入口时均记录四次 `SyncAssetLackPreCheck IsEmpty`。候选证据 `analysis/scratchpad/b16-client-bundle-20261201.local-only.data/run-40204-b16-clean/Info-after-fight.log:125`，后续为 `MainHouseForm` / `LineFirstRechargeEntrance` 导航异常。该次 4-4 仍以 `207` 正常结算，不把大厅报错计作新的战斗退场。
- 同版 `Assembly.Framework.UniCore.dll`（REA `ev_8dd58833d2b551829577151b347dd0c586c94b839626b31b13dc9c39fa5750b6`；CIL `analysis/scratchpad/b16-client-bundle-20261201.local-only.data/unicore.cil.txt:3742`）：`RemoteLoadMgr.LocalExistAsset` 用完整平台路径查生效的 `PackManifest`，再查缓存文件。包内物理存在但清单无记录、且无缓存时，`NeedRemoteLoad` 将资源交给下载预检。不能把同名文件互换，也不能凭 ZIP 有文件就预设 `SubDownloadFinish=1`。

## 修复清单

路径均相对于 `assets/Android/`。只补实际存在的 14 个本地资源；现有清单行、清单版本、其他 APK 内容、更新优先级和错误处理保持不变。

| 范围 | 路径 | 改前证据 |
| --- | --- | --- |
| B16 战斗 | `sub_first/effects/heros/new_kuixinjianshi_skill_common.bundle`、`sub_first/effects/heros/shenbing_fazhang_scommon.bundle` | 4-1/4-2/4-4 英雄特效、4-5 破晓法杖，手机关场堆栈 |
| 首充入口 | `uires/pic_sc_susu01.bundle`、`uires/pic_sc_susu02.bundle`、`uires/pic_sc_tutu02.bundle`、`uires/picn_sc_susu.bundle` | APK 日志和 `ui/project/recharge.bundle` 依赖 |
| 妖灵庭院 / 兑换 | `uires/bg_ylty_dhsd.bundle`、`uires/dk_ylty_dhsd_bjg.bundle`、`uires/dk_ylty_dhsd_bt.bundle`、`uires/icon_ylty_dhsd_npc.bundle` | 索引引用，未观测运行故障 |
| 三消 | `uires/bg_sanxiao_hd_zjm.bundle`、`uires/zz_sanxiao_qmjj_disanming.bundle` | 三消抽奖和对战的索引引用，未观测运行故障 |
| 魔法旅程 | `effects/ui/missionworldform_common.bundle` | 魔法旅程索引引用，非同名 `sub_first` 项 |
| 通用 UI 粒子 | `commonres/external/coffeeuiparticle_scommon.bundle` | 检查到包内未登记；未找到索引反向依赖，不推断未使用 |

## 构建与验证

- 新候选：`apk/b16-b18-20261202.local-only.data/com.jzyx.ps.signed.apk`，4,185,763,141 字节，SHA256 `1d1e8636bc3ed50020495364ff5f022c787564e1d0b931f4663f398effe88f7f`。包名 `com.jzyx.ps`，版本 `1.55.090365`（362155）；v1/v2/v3 签名及 16 KB 对齐通过，证书与原 v11 一致。
- 构建前重新校验原 v11 与独立备份 `apk/release/com.jzyx.ps.v11-before-b16-20261201.apk`：均为 4,185,759,009 字节，SHA256 `3caa14ca150f8259f5e83d263e6a0a43f9b94df7eb9e3d3f58e0fdc494970d95`。原包、备份和上一轮 B16 候选均保留，未替换当前快照。
- 先运行 `tools/build-b16-battle-resources-apk.ps1` 构建，再用 `tools/sign-isolated-apk.ps1` 和既有 v11 证书签名。用构建脚本的 `-VerifyOnly -SourceApk <新包> -CompareToApk <原v11>` 复核签名后的包。默认全量模式；`-BattleOnly` 只用于重现历史 B16 两行包，不能用来验收合包。

| 级别 | 结果 |
| --- | --- |
| 清单断言 | 原 v11、旧 B16 候选分别因 14、12 条漏项被拒绝；新包 9,930 个包内 Android bundle 全登记。14 行长度、MD5 与对应文件一致，包内文件 SHA256 与原包一致。 |
| 归档与依赖 | 除签名材料和 `assets/update.txt` 的 14 条新增行外，11,905 个归档成员内容与原包一致。B16 两条原修复行未改；Unity 索引 9,874 条路径、88,694 条依赖边均能在包内和新清单定位。 |
| 临时 TCP | 本轮无业务改动，未重跑；[B16 的 4-4 完整 43 动作对照](journey-40202-interruption-todo-20261129.md#2026-12-01-至-12-02构建与-4-4-改前改后对照) 仅继承为历史证据。 |
| APK 安装／真机 | PKR110 通过 USB 从已核对哈希的原 v11 保数据覆盖安装合包，`adb install -r --no-incremental --user 0` 返回 `Success`。安装后的 `base.apk` SHA256 与本地候选一致，用户 0 的 `ceDataInode=2662625`、`deDataInode=2662774` 安装前后不变。未卸载、清数据或启动游戏；缓存命中和玩法待复验。原 B16 候选曾通过专用 MuMu 的 4-4 冷缓存首打；本次未操作 MuMu。 |
| 部署 | 未部署；未改正式服、正式库或服务端 `202/207`。 |

构建证据都在 `apk/b16-b18-20261202.local-only.data/`：`b16-b18-build.json`、`signed-artifact.json`、`b16-b18-signed-verification.json`、`signature-verification.txt`、`unity-index-coverage.local-only.json`、`rea-bundle-manifest.local-only.json`。

## 防复发

- 发行构建枚举所有包内 Android bundle，精确匹配 `update.txt` 路径。原包及仅补两条的 B16 包必须拒绝；新包每个路径都须唯一登记，新增行从已校验的原包内容计算长度和 MD5。未审查的额外漏项应让构建停止，而不是随版本自动写入。
- 签名后再次比较原包，验证新增行、原清单字节、签名身份和其他归档成员；不得将清单行数或版本号相同视为资源完整。

## 未验证项与边界

- 首充入口的异常已观测，另八条是清单完整性修复，不声称相关活动曾崩溃。既有元数据差异（六个 bundle 与 `Boot.Update.bytes` 的包内长度不同于清单）在原包和 B16 均存在，不属于路径漏项，不重写。
- [B14 主线 2-4](journey-starter-fetter-20261128.md#b14) 首打的 `201 → 202` 症状相似，但缺少当时的客户端关场堆栈，没有证据归为本根因。待用同战报和日志定位；不吞导航异常、不改战报或服务端 `202/207`。
- 待用同一签名包验证首充入口不再出现四条预检错误，庭院／兑换、三消、魔法旅程入口可打开。继续验 B16 4-2 原引导 218、4-4 43 动作首打、4-5 法杖施放及合法主动退出。
- 静态 CIL 显示 `FileUtils.GetAssetPath` 优先加载 `Updates/update.txt`；原覆盖安装识别后会删旧清单，但同版本保数据覆盖是否触发，尚未验证。需分别验冷缓存、旧清单下覆盖安装、真正缺失资源。未经 PKR110 真机验收，不更新可用快照。不预置 `SubDownloadFinish=1`，不改圣器怒气或领奖逻辑。
