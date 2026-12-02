# ROLE-ROLE 实现记录

日期：2026-11-08。分支：`feat/block-j-role-support`。范围：J 块 #266。

## 状态

服务端完成，客户端静态表与字节码证据已补。未做 APK 验收。

## 客户端证据

- `RoleTable.data.lua`：`ChangeName[1]` 为 `101500 x200`，名字长度 1–6；`WatchVideoAward[1].reward` 为 `101500 x50`；`FigureRank` 含等级、战力、道具与奖励门槛；`FigureConst`、姓名前后缀及 `VeteranConst` 可解析。
- `RoleFigureMgr.lua`：稳定外观 BitBlock 的 head/frame/title/bubble offset 分别为 1000/2000/3000；位序号由 `floor((tid-8)/100)-offset` 得到。
- `RoleCmd.lua` 与 `RoleMgr.lua`：确认 1301–1317 及 111/112 的客户端入口。`VeteranConst` 只提供跳过后的角色/任务/背包初始化内容，不提供新旧账号资格门槛。

## 实现

- 命令：104–112、1301–1315、1317；1316 沿用共享属性实现。
- 改名、等级奖、FigureRank、视频奖励、姓名词缀均从客户端表读取。
- 权威状态落在 `roles.profile_json`、`role_profile_extra`、`role_figure_items`、`reward_claims`，同一事务内完成状态和回包编码。
- 修复稳定外观已有 BitBlock 时 `ownedFigure()` 仍判未拥有的缺陷；称号位图使用正确偏移。
- 111/112 在未显式提供 `veteranConfig` 时使用本地保守策略；资格规则没有客户端权威来源。

## 验证

- `test/block-j-role-support.test.mjs` 覆盖改名、随机名、等级奖、FigureRank、视频奖励、姓名占用、稳定 BitBlock 与 Veteran 显式策略。
- 专项 13/13 通过；临时 loopback TCP 覆盖登录和 161，不把 ROLE-ROLE 的其余命令宣称为 APK 实测。
- 合并最新 main 后全量 `npm test`：2734 项，pass 2732、fail 0、skipped 2；日志 `analysis/test-runs/gameplay-20261106/block-j-after-main-full.log`。

## 缺口

- 111/112 的“旧账号等级/天数/任务条件”没有客户端规则。当前本地策略和空奖励只用于安全兜底，不能视为原服事实。
- 未操作 APK，未验证客户端实际动画、红点与奖励展示。未启停实时服务、未读写运行数据库。

## 2026-11-29 跳过新手引导排查

现存客户端 `64_lua_project.bundle`（SHA256 `75141577b84b070b9163a60753db5d89eab36e44d84ddfb69109a9fd963b85c9`）及同轮 `64_lua_core.bundle` 使用仓库的 UnityFS 读取器和 LuaJIT 指令导出进行静态核对。此轮未核对用户设备安装包的版本同一性。

- `MissionMap1.lua` proto 13 的首段入场调用 `GuideMgr.TryPopOldPlayerJumpGuideForm`。`GuideMgr.lua` proto 55 检查主线尚无已通关记录，且本地尚无已处理该弹窗的标记，然后发 `111`。`GUIDE_SKIP_IS_OPENED` 由弹窗打开时写入角色本地存储。
- `GuideMgr.lua` proto 47 判断 `111` 成功回包的值是否大于 `0`。proto 54 据此选择 `RoleTable.VeteranConst[1]` 或 `[2]`。中文资源将第一档显示为「冒险老司机／跳过新手」，可跳过前四章。第二档显示为「快节奏／直入主题」，可跳过初章、直接相遇蜜雪儿。两档分别配置团长等级 `15`、`8`，主线节点 `40210`、`20204`，资源包 `40`、`41`。详见 [VeteranConst 原表行](../../../../docs/gameplay-operations/rules/tables/RoleTable.json#L1977)。
- `Cmd.lua` 为 `112` 注册 `pb_res_to_client`，`111` 的非空成功载荷走 ETF 解码。`Connection.lua` proto 24 对无数据且无回包 schema 的成功回包返回空表。现行 `111` 的空确认无法提供 proto 47 所需的数值。这一界面后果来自静态调用链，尚未做 APK 复现。
- `OldPlayerJumpGuideForm.lua` proto 3 进入 `GuideMgr.ReqOldPlayerJump`，随后发 `112`。`GuideMgr.lua` proto 51 解析资源回包并重登，以读取已提交的角色状态。当时 `112` 使用本地 10 级、角色第 7 日的资格记录和默认空奖，只写跳过标记及可选奖励，缺少 `VeteranConst` 的进度、等级和引导状态迁移。

命运一服发布 `f7e4e4645a6966fd7ebfd222c3af1d2555b6965f` 保留上述实现。线上日志 `/data/game/realms/1/data/events.jsonl` 第 130、161–170 行记录了 11 月 28 日新号登录后两次 `111`（seq 10、13），两次均收到仅含 seq 的空确认。所查日志中没有 `112`。用同一发布源码启动独立空库，经临时 TCP 创建 1 级角色，复现 `111` 成功、数据长度 0，`112` 拒绝码 1。角色专项和网关现有测试 16/16 通过，覆盖当前兼容行为。

11 月 29 日只更新调查记录。原服两档资格规则、`111` 的实测回值和 `112` 完成后重登的模块状态仍待原始证据。未改业务、部署、运行库或 APK。

2026-12-02 已在新 worktree 按 [G8 / R15](../../fixes/tutorial-skip-popup-20261202.md) 接通 `111` 整数选档和 `112` 确认；旧 10 级/7 日配置不是当前实现。原服资格及资源包明细仍未取得；未部署、未操作 APK 或设备。
