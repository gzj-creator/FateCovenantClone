# B16 主线首打与破晓法杖施放中途退场

2026-11-29（UTC+8），命运一服。事发版本 `f7e4e4645a6966fd7ebfd222c3af1d2555b6965f`。已核实客户端提前发出强退，重打已保存通关。12 月 1 日从事发手机确认：4-1、4-2、4-4 英雄技能特效和 4-5 破晓法杖时间线加载失败，导航异常保底关闭战斗场景。已打包并签名，4-4 冷缓存首打的改前、改后对照已通过，完整验收仍待完成。

## 现场证据

命运一服 `/data/game/realms/1/data/events.jsonl` 第 3053–3077 行，同一条连接。关卡 Section `40202`，Fight `402`。

| 本地时间 | 请求 | 结果 |
| --- | --- | --- |
| 23:39:34.597 | `201` seq 12 | 首场回包，2 回合胜利、50 条动作，待客户端结算 |
| 23:39:38.424 | `8000` seq 13 | 成功保存引导 218 的最终键 218002，`is_over=true` |
| 23:39:41.648 | `202` seq 15 | 客户端发 `is_force=true`，服务端确认退出，首场未收到 `207` |
| 23:40:05.070 | `201` seq 16 | 重打回包，仍是 2 回合胜利和同样的 50 条动作 |
| 23:40:19.256 | `207` seq 19 | 提交通关和首通奖励，通关战报 ID `402040202` |

首场引导回包距强退 3.224 秒。同一连接继续重打并结算，23:43:53 才关闭。两次开战完整 TCP 帧已用发布源码和 23:39:50 的 SQLite 备份副本复算。SHA256 分别匹配 `3f32060b26218707e8af84f59e7f2b2f1131d4e98af9a97c5c4ff530219611e7` 和 `d8a210b6faf56f2fa3788bc39c5c396f9b11dc384603d53cdd6a8ab59cd33d5b`。解码后仅战报 ID 和时间不同，两次均无 `stm.exception`。`8000` 的 9 字节请求形状和重建的成功回包也与日志吻合，回包帧 SHA256 为 `04e6739adac5d533c479076c06dc706d78174f812c23c00df23f09d5d48a283d`。

备份在 `/data/game/realms/1/data/backups/`，文件名为 `activity-12016-1-2026-11-29T<时间戳>Z.sqlite`。

| 时间戳 | 模块 8 最后通关 | 模块 16 引导 218 | 4-2 首通及通关战报 |
| --- | --- | --- | --- |
| `153850199` | 40201 | 无 | 无 |
| `153950204` | 40201 | 218002，已完成 | 无 |
| `154050205` | 40202 | 218002，已完成 | 各一条 |

可访问环境缺事发设备的 Unity 日志，23:40:50 备份也无客户端诊断上报记录。现有证据可确认战斗播放中断，是否发生过 Android 进程异常需要设备日志。

## 复发复盘

- [4-1 的 B15 修复](journey-40201-force-exit-20261129.md#命运一服部署)已在事发版本上线。它保留 `Fight.exit=false` 的未结算战报。4-2 的原配置为 `exit=true`，此前回归明确覆盖了 4-2 合法放弃。两条客户端路径都能发送相同的 `202 is_force=true`：主动退出按钮，以及结算前的 `FightSceneFightState.OnLeave`。协议缺少来源字段。旧回归能验证待结算状态，无法观测是谁关闭了客户端场景。
- 首打独有的已知业务步骤是圣器气势引导。客户端 `GuideTable.Process[218]` 含 `218001`（`GuideTalkStep`，剧情 1988）与 `218002`（`GuideHollowTipStep`，节点 508）。两步监听 `IFight.Event.FightActionBegin`。脚本 `773245200218` 检查正在进行主线战斗且已通关至少 30205。步骤脚本 `688831918001` 另检查当前行动者位置编码为 100，并调用 `FighterIsAction(100, true)`。218002 的完成条件 `746074030001` 是已通关至少 40201。剧情 1988 的文本 605522 说明此处为圣器气势演示。重打未再次发送该引导保存请求。
- 现存 bundle 中 `StoryTalkForm` 打开时暂停战斗，关闭时恢复。`GuideHollowClickForm` 也会暂停计时，节点缺失时记录错误并安排 `HandleOver`。两步配置的 `over_jump` 均为 0。应先看场景关闭堆栈、节点注册和暂停恢复顺序。引导保存成功只证明客户端提交了检查点，无法区分节点点击、脚本结束或异常跳过。
- 客户端静态证据来自 `/tmp/fc-artifact-apk-wire.aisLRgIR/` 下的 `64_lua_project.bundle`（SHA256 `75141577b84b070b9163a60753db5d89eab36e44d84ddfb69109a9fd963b85c9`）与 `64_lua_general.bundle`（`abd7f858fa62b062640fce8224dab96aef7507f2e49fb66e8d7230054f3642c1`）。用户安装包和热更资源尚未做同版核验。可从 [原引导表](../../../docs/gameplay-operations/appendices/guide-processes-and-steps.md) 与 [战斗配置](../../../docs/gameplay-operations/appendices/early-missions.md) 起查。

## 2026-11-30 只读补证

- 本地 `127.0.0.1:16448` 初查时的隔离包最近一次进程退出记录是 11 月 18 日，崩溃日志缓冲为空。这不是事发设备的日志，不能排除玩家端崩溃。初查遇到 SSH 指纹不符而未继续；下文续查已通过严格主机校验，只读检查线上日志和备份。
- 本地公网 v11 APK 的 `64_lua_project.bundle` SHA256 为 `2b1fd41f3fb40ea3d3dcd1b7d1591d3d17ffacbc6422c028de4dc02ad04ecdc7`。`FightActionBeforeStep` 读取战报设置行动者后触发 `FightActionBegin`；`FightPlayingKit.FighterIsAction` 检查 `team*100+loc` 和行动者 ID 的正负。直接满足该条件需有己方团长动作。只看到 `218002` 保存，不能反推圣器已释放。事发设备实际加载的资源与关场调用者仍未知。
- [B13 圣器](artifact-combat-20261128.md)是另一条已确认缺口：当前主线先用普通战斗单位模拟，再向战报加入带圣器技能 ID 的团长，未生成施放及气势变化动作。`artifact-combat.test.mjs` 的主线/PvP 技能列表专项 1/1 通过，其中明确断言主线模拟无团长动作。这不算释放验收，也不证明它导致退场。本轮未改业务、线上服务、设备数据或 APK。

## 2026-12-01 续查：4-4 的应用恢复事件

- 线上 `ca950306` 的 `events.jsonl` 第 4777–4798 行：11 月 30 日 **22:55:18.560** 下发 4-4（Section `40204`、Fight `404`）的 `201` seq 75 战报，**22:55:26.288** 收到 `202` seq 76、`is_force=true`，两者相隔 7.728 秒。中间无 `8000`、无同连接其他回包或断线。随后同一连接于 22:55:33.628 仍发心跳，22:55:36.927 发 `109` seq 78，22:55:44.483 发 `8000`。该连接 22:56:30.533 才关闭，23:00:38.803 由新连接重打后 `207` 提交通关。这里的时间均为 UTC+8。
- v11 的 `Session.lua`（proto 24，行 430）发送 `Session.EVT_APP_RESUME`；`ReconnectListener.lua`（proto 1/16，行 65/236）监听它，并在已有会话上用 `LoginCmd.req_ensure_net_ok` 发 `109`。两个回调分别记录 `ensure net ok/error when app resume`。同版三份 Lua bundle 中仅找到该调用点。4-4 的 `109` 比 `202` 晚 10.639 秒，表明客户端随后进入应用恢复检查；**不表明发生了断线，也不能倒推切后台先于、或造成了退场**。同份线上日志中，2-4、4-1 和 4-2 的退场窗口未观察到 `109`，不能给四场套用同一生命周期结论。4-4 没有 `218002` 夹在开战与取消之间，不能把 218 引导保存当成通用触发条件。
- 下载并用 SHA256 和 SQLite `quick_check` 校验 4-4 首打退出后 `145533594` 与重打结算前 `150033608` 两份活动备份，均仍是游标 `40203`。用副本、各自战报时刻和客户端序号分别复算，完整 TCP 帧 SHA256 与线上第 4779、4859 行精确匹配。两场均为胜利、2 回合、43 条动作、无 `stm.exception`，但不能称内容相同：中间有 `640` 养成操作，`5040201` 从 5 星变 6 星，多出 `4504020161`，血量、攻击方战力和两条 `pb_fat_harm` 的数值也变化。证据见 `analysis/scratchpad/battle-interruption-20261130.local-only.data/report-40204-LBBIAR/report-proof.json`。这仅证明线上实际生成的战报内容，不证明客户端播放路径没有错误。
- 11 月 30 日晚已用隔离 v11 APK 和 4-2 前备份副本实际打通 4-2、4-3、4-4，三场均收到 `207`。4-2 首打仍发 `8000`，报 2 回合、50 动作，未提前退出；该次未补 `82601/67005`。本地 4-4 为 66 动作，与线上 43 动作不同，不算同态实机复现。`run-40202-first-20261130/` 中 `events.jsonl` 及 Unity 日志显示，本地关战斗场景是结算界面确认后的 `FightResultBaseForm` 路径，不是提前退场。上述为备份副本上的组件复算和既有本地 APK 对照；未修改业务、正式服务、正式库或 APK，未取得事发设备关场堆栈。

## 2026-12-01 续查：回关卡界面与同战报对照

- 用户确认 4-4 中途直接回到游戏内的关卡界面，没有回桌面。结合首场未发 `207`、客户端发 `202` 后原连接继续收发，将此场记为战斗场景提前退场，不记为 Android 进程崩溃或服务端判负。这个现象还不能区分退出按钮和场景被其他逻辑关闭。
- 主动退出由 `FightCtrlForm.OnExit` 调 `Cancel(true)`，`202` 成功回包后才标记 `hasCanceled`、调用 `OutFightScene`；场景被提前关闭或状态被切换时，`FightSceneFightState.OnLeave` 先记「战斗未正常结束场景就被关闭了」及堆栈，再发 `202`。以实际调用栈为准；如果没有 `FightScene.OnClose`，也要检查状态切换入口。
- 本机 MuMu 的 `LogFiles` 现存 23:23、23:49 两次会话，`logcat` 未保留 22:55 事发窗口。11 月 30 日 `145433593`、`145533594`、`150033608` 三份库副本的 `client_diagnostic_logs` 均为零。还缺事发设备同一场的 `LogFiles/Info_*.txt`，不能把本机无错误当成事发设备无错误。
- 从 `145533594` 新建临时 SQLite 副本，经真实 loopback TCP 登录，以 64 字节请求开 4-4。只对齐新会话的战报 ID 和生成时间后，完整 `201` 帧 SHA256 与线上首打一致，含同样的 43 条动作；等待 8.501 秒未自动退出。探针主动发 `202` 后才执行放弃，游标仍是 40203、4-4 首通领取为零。这不是 APK 播放复现。证据见 `analysis/scratchpad/battle-interruption-20261130.local-only.data/tcp-40204-exact-QsrMT2/tcp-proof.json`。已另存未运行的 `run-40204-first-exact-20261201/game.local-only.sqlite` 供实机对照，未切换当前模拟器或本地服务。

## 2026-12-01 事发手机：确认关场原因

只读连接用户的 USB 实体手机（PKR110），Windows USB 枚举与 ADB 序列一致，并非两条 MuMu 连接。读取的仅是 `com.jzyx.ps` 的应用版本、退出记录及三份指定 Unity 日志；手机版本为 `1.55.090365`（362155），未重启应用、修改数据或安装新包。以下时间是手机日志的 UTC+8，不能与服务器时间逐毫秒比较。

| 关卡 | 同步加载失败 | 导航调用关闭 | `OnLeave` 发现未结束 | 原日志 |
| --- | --- | --- | --- | --- |
| 4-1 | 11-29 22:45:54.872 | 22:45:54.927 | 22:45:54.929 | `incident-40201/Info_2026_11_29- -22_45_07.txt`，379–387 行 |
| 4-2 | 11-29 23:39:42.003 | 23:39:42.066 | 23:39:42.068 | `incident-40202/Info_2026_11_29- -23_38_54.txt`，405–413 行 |
| 4-4 | 11-30 22:55:26.779 | 22:55:26.833 | 22:55:26.838 | `incident-40204/Info_2026_11_30- -22_53_23.txt`，453–461 行 |

三个样本均为 `BulletEffectStep._InitEffectSprite` → `FightEffectSprite.Load` → `FightEffectPool.Get`。同步加载依赖 `sub_first/effects/heros/new_kuixinjianshi_skill_common.bundle` 时，`UpdateDownloader.SyncAssetLackPreCheck IsEmpty` 紧接着引发 `Core.NavigationOpenException`（`FS_Snow` 加载资源异常）。`NavigationException.HandleNavigationOpenException` 调用 `Close`，进入 `FightScene.OnClose → FightSceneFightState.OnLeave` 发 `202`。这不是退出按钮，也不是服务端判负或圣器出招故障。4-4 同一手机日志的 `ensure net ok when app resume` 在 **22:55:37.556**，在关场之后。原始日志仅保存在忽略目录 `analysis/scratchpad/battle-interruption-20261130.local-only.data/phone-20261201.local-only.data/`。

**复发复盘：** 10 月看板娘的[同类加载失败](../client-resource/implementation.md)只在 MuMu 的 `PlayerPrefs` 设置 `SubDownloadFinish=1`，没有修发行包首次初始化；之前 B15 的 TCP 回归也只检查 `202` 后的待结算状态。当前 v11 快照内有报错的 `assets/Android/sub_first/effects/heros/new_kuixinjianshi_skill_common.bundle`（9,232 字节），另有不同大小的非 `sub_first` 同名项，不能混用。安装包哈希和依赖证据见下节；不能以真机日志直接断言私有偏好值为 0，也不能跳过缺失资源校验。

## 2026-12-01 补证：4-5 圣器播放同类退场

- PKR110 安装包经设备侧 `stat`、`sha256sum` 验证为 4,185,759,009 字节，SHA256 `3caa14ca150f8259f5e83d263e6a0a43f9b94df7eb9e3d3f58e0fdc494970d95`，与本地 v11 完全一致。外部应用目录未找到缓存 `update.txt`；应用不可 `run-as`，不推断私有偏好值。手机只读。
- 12 月 1 日 13:03:39.900 和 13:42:53.904，两次打开 `fightTid=405`（主线 4-5）。在 13:03:46.676 和 13:43:00.780 分别报 `SyncAssetLackPreCheck IsEmpty!:sub_first/effects/heros/shenbing_fazhang_scommon.bundle`；两次均是 `TimelineEffectStep → FightEffectSprite → FightEffectPool` 的技能时间线加载，随后 `NavigationOpenException → FightScene.OnClose → OnLeave`。不是圣器怒气计算或 Android 进程崩溃。原始日志在 `analysis/scratchpad/b16-client-bundle-20261201.local-only.data/phone-readonly-20261201-224940/`，`Info_2026_12_01- -13_03_16.txt` 第 221、235–243 行和 `Info_2026_12_01- -13_42_38.txt` 第 207、221–229 行。
- **复发复盘：** 此前 4-1 和 4-4 中，破晓法杖的同类错误只见于 `LeadShow` / `WorldMapScene`，不能据此确认施法关场。补取的 4-5 日志首次将该依赖与战斗中的关场对齐，归入 B16 同修。看板娘历史偏好值绕行与 B15 服务端兜底均不能拦住此类清单遗漏。
- 同版 APK 的 `Android.bundle` 引用两个完整 `sub_first` 路径，而 `assets/update.txt` 仅有不同内容的同名非 `sub_first` 条目。英雄、法杖参考闭包分别为 8 个直接引用方 / 79 个资源、11 个直接引用方 / 184 个资源；全集 216 项可离线解包，非目标项包内大小和 MD5 各自与已有清单一致；目标无下级依赖，UnityFS 数据 CRC 各自与索引一致。部分既有资源的索引 CRC 与离线数据 CRC 不同，不在本补丁范围。证据 `analysis/scratchpad/b16-client-bundle-20261201.local-only.data/fx-closures-before.local-only.json`。
- `RemoteLoadMgr.LocalExistAsset` 按完整路径查 `PackManifest`，找不到再查缓存，不会直接枚举 APK。`SubDownloadFinish` 未完成且下载器已初始化时，两个条目缺失导致走远程同步预检；空队列报错后导航关闭战斗。只补两行精确大小、MD5 和分类 `OTHER`，不挪用同名资源，不改技能、导航异常处理、奖励或协议。首充大厅的 `uires` 错误是另一条调用路径，不与战斗退场混修。
- 复发断言：`tools/build-b16-battle-resources-apk.ps1` 的 `-VerifyOnly` 在原 v11 必须拒绝这两个漏项；修包后同时校验两个完整路径、包内 SHA256、清单大小和 MD5，并确认其他成员/清单字节不变。`PackManifest` 仍按原逻辑缓存优先；覆盖安装须另证新清单实际生效。

## 2026-12-01 至 12-02：构建与 4-4 改前、改后对照

- 原 v11 及独立备份 `apk/release/com.jzyx.ps.v11-before-b16-20261201.apk` 均核对为 4,185,759,009 字节、SHA256 `3caa14ca150f8259f5e83d263e6a0a43f9b94df7eb9e3d3f58e0fdc494970d95`。用 `tools/build-b16-battle-resources-apk.ps1` 补清单，再用 `tools/sign-isolated-apk.ps1` 对齐并以原证书签名。原包 `-VerifyOnly` 拒绝两个漏项；候选包通过验证，除签名材料和清单中追加的两行外，11905 个归档成员的内容一致。
- 候选包 `apk/b16-20261201.local-only.data/com.jzyx.ps.signed.apk` 为 4,185,759,045 字节，SHA256 `446b8d82490a7212d61d6e78f353b8f5c9d439504e1453e90557a1649508b555`，包名 `com.jzyx.ps`、版本 `1.55.090365`（362155）、v1/v2/v3 签名通过、16 KB 对齐。隔离 MuMu 实际安装的 `base.apk` 哈希一致；未替换当前快照。
- 改前、改后分别从同一 4-4 首打存档的独立副本起跑，未预置 `SubDownloadFinish=1`，未发现缓存 `update.txt` 或 bundle。两场都是 `201` 后下发 2 回合、43 动作；解码战报仅归一化 `id/time`，其余字段与已对齐线上完整帧的首打战报一致。临时 TCP 与 APK 连接均为本机隔离。两场使用同步 `origin/main` 前的服务源码，不把 B17 的战报修改混入 B16 的前后对照。
- 原 v11 在 12 月 1 日 23:42:51.601 报英雄依赖同步预检为空，23:42:51.643 记录战斗未正常结束而关场；首场同连接 `201 → 202`、无 `207`。同一测试库后来重打成功，不算首打通过。候选包在 12 月 2 日 00:10 首打无提前 `202`，正常打开胜利界面并发 `207`，副本库的 `mission_first_clear` 和 `battle_pass_records` 各新增一条。证据见 `analysis/scratchpad/b16-client-bundle-20261201.local-only.data/40204-apk-comparison.local-only.json`、`run-40204-baseline-225448/Info-after-start.log`、`run-40204-b16-clean/Info-after-fight.log` 及 `view-in-fight.png`、`view-after-fight.png`。
- **实机：** 已从 PKR110 取原包日志和哈希；测试候选包没有装到手机。当前手机与专用 MuMu 均不在线，余项待重新连接后验收。当前仅证实无缓存清单的覆盖安装，不能覆盖旧缓存清单优先级的专项测试。

## 待验收

2026-12-02 已生成 [B16+B18 合包](apk-bundle-manifest-coverage-20261202.md#构建与验证)。两条战斗修复行原样保留，另外补齐 12 条清单漏项；新包仅通过签名与静态核对。上面的 4-4 播放结论属于两行 B16 候选，合包的 APK 播放和真机验收仍待完成。重新验证历史两行包时，构建脚本需显式加 `-BattleOnly`；新包验收不得加此参数。

- [x] 取事发手机 4-1、4-2、4-4 的 Unity 日志，对齐关场堆栈和服务器 `202/109`，确认为英雄特效加载异常触发客户端导航保底。
- [x] 4-4 用事发存档的 43 动作战报完成冷缓存 APK 首打对照；修前提前 `202`，修后正常 `207`，首通奖励和战报各一条。
- [ ] 4-2 从 11 月 29 日 23:38:50 的副本（游标 40201、引导 218 未完成）起跑，对齐星火 `82601` seq 9 与七日指引领奖 `67005` seq 10。验证完整引导、正常 `207`、首通奖励和战报各一条；补验 4-5 破晓法杖实际施放与结算，不把 B17 服务端施放验收当作客户端实测。
- [ ] 复测 4-2、4-4 合法主动退出不扣体力、不推进、不发奖；对照 4-1 和 2-4 的禁主动退出行为，补测可控切后台回前台、旧缓存清单覆盖安装、真正缺失资源仍走原处理。
- [ ] PKR110 真机复验通过后，再按 [APK 快照规则](../../../apk/README.md) 更新可用快照记录。备份和签名已完成，候选包不进 Git/LFS。

线上和事发手机只读；本地仅使用历史库副本、临时 TCP 与专用 MuMu。B16 未修改服务端 `202/207`、战报、圣器怒气或领奖逻辑，未触碰正式服务、正式库或当前 APK 快照。
