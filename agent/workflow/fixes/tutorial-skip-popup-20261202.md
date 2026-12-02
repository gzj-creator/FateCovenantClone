# G8 新角色跳过引导弹窗与确认

日期：2026-12-02（Asia/Singapore）。基线：`c03fd87`。仅在新 worktree 处理。

## 现象与证据

- 新号进入初始主线时，原客户端 `MissionMap1.lua` proto 13 调用 `GuideMgr.TryPopOldPlayerJumpGuideForm`。`GuideMgr.lua` proto 47/54/55 按 `111` 的 ETF 整数是否大于 0 选择原弹窗的档位；普通路线由客户端确认并记录，不提交 `112`。
- `OldPlayerJumpGuideForm.lua` proto 3/4/7 和 `GuideMgr.lua` proto 51/52：只有点击跳过才发送 `112`，请求不传档位；成功解析 `pb_res_to_client` 后重登。档位参数留在客户端回调用于 `back_home`。弹窗的本地显示标记和已选标记不是服务端资格。
- 见 [11 月 29 日原排查](../gameplay-completion/ROLE-ROLE/implementation.md#2026-11-29-跳过新手引导排查) 的线上历史 `111` 请求、空确认和临时 TCP 复现。此轮复核 `analysis/tmp/lua-bundles/64_lua_project.bundle` 的 TextAsset 和 LuaJIT 指令；它与 `apk/release/com.jzyx.ps.v11-public-140.143.142.251.apk` 的同名内嵌包 SHA256 一致（`2b1fd41f3fb40ea3d3dcd1b7d1591d3d17ffacbc6422c028de4dc02ad04ecdc7`）。APK 中也有 `oldplayerjumpguideform_common.bundle`；仅静态确认，并未运行设备上的包。
- [原 `VeteranConst` 两行](../../../docs/gameplay-operations/rules/tables/RoleTable.json#L1977) 给出等级、级内经验、主线、体力、星火、圣器及 `res_pkg` 引用。没有原服资格函数或包 40/41 明细。

## 根因

旧 `111` 返回空确认；客户端需要可与 `0` 比较的值。旧 `112` 则用当前角色 10 级/7 日和空奖励占位，无法给还没有首次通关的角色迁移原表状态。重复 `111` 还会覆写本地跳过记号。

## R15 自选跳过引导

- 只给未通关主线且未用过跳过的角色返回 `111` 数值。普通账号得 `0`，显示「从头开始／直入主题」。由管理员基于已核实的玩家身份配置到 `FC_TUTORIAL_VETERAN_ACCOUNTS` 的 SDK 账号得 `1`，显示「新手教程／跳过新手」。这是本地资格策略，不以角色年龄/等级或客户端自报认定原服老玩家。
- `111` 冻结每角色的选项档位，不提升进度或发奖。`112` 以当前角色和已记录的档位为准，再检查尚未通关，仅确认后在同一事务内写入原表状态与奖励账本；重复确认不再发放。不会追改已有进度的角色。
- 短档用 `VeteranConst[2]`：等级 8／经验 40，最后通关 `20204`，体力 120；保留接蜜雪儿的引导。长档用 `[1]`：等级 15／经验 225，最后通关 `40210`，体力 105，星火当前第 2 阶，原引导圣器 `200110`。只结束对应已跳过的引导，不批量开启玩法；正常规则按新进度在重登时投影。
- 资源只发有来源且被本次跳过的引导奖励：短档 Award 1/2，长档再补 Award 11。领取位与账本一起提交。无依据的 `res_pkg` 40/41、`ignore_task` 消费方不猜；不冒充实际战斗次数，不预领章节宝箱、主线首通奖和通用任务。

## 验证与防复发

- **组件与临时 TCP**：专项 57/57 通过。[回归测试](../../../personal-server/test/tutorial-skip.test.mjs) 从临时空库走 `909103→111→112→909103`，断言 `111` 是整数、未确认不改进度、两档状态隔离且重启不换档。检查模块 2/3/8/10/16/50/107、重复 `112`/`8001` 不发奖、通关后拒绝及回包编码失败整笔回滚。两档重登后的下一关 `201` 都返回战报。
- **全量**：在 `personal-server` 运行 `node --test --test-concurrency=1 --test-reporter=spec 'test/*.test.mjs'`，3447 项：3442 通过、5 跳过、0 失败。Windows 上 `npm run test:all` 的文件参数列表超长；直接给 Node 传 glob 避开。按 Git 的 LF 内容核对命令审计，1407 条路由归属不变。
- **部署与 APK**：未部署、未改正式存档或 APK、未操作设备。真机还需验证首次入场弹窗、选择从头开始、两档跳转。原 [5-1 `50201`](../../../docs/gameplay-operations/rules/tables/MissionTable.json#L3834) 的 `679396/679397` 提示要求上阵 6 人并可前往招募；服务端 `201` 出战报不代表客户端能直接开打。保留门槛，仍需验证跳过后能否经正常招募和编队继续，不预发额外英雄或货币绕过。
