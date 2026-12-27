# SR5 冲榜已领按钮复发复盘

2026-12-27 角色 700001 对 180015/53001、53007 与 12014/49001 重复请求 79104。SR3 的测试只构造一个并行组，且把普通 task_list 的抓包推论套到 rank_task_list。原记录所称四组合已验收被用户反馈推翻。SR4 的塔层进度修复独立有效。

一服 data/game.local-only.sqlite 只读核验 activity_claims 三行 once，东八区分别 14:22:12、19:11:15、22:23:33。login_modules 92 中招募组仅 180015/cf4=，勇士组仅 12014/gA==。客户端只有一份 taskData，各组分别赋值会丢失其他组的领取行。先用两个并行组和旧键复现，逐组验证完整领取集合及未领位。

## 客户端证据及修复

本地 analysis/scratchpad/time-temple-20261108/project/15843191221634017000-OpenServerSprintMgr.lua.bin，SHA256 880f9d8b097cb385dad86ce01030201bfc11fd05aa9e0511eb77ddcf3c55be0d。使用 tools/dump-luajit-prototypes.mjs 分析，解析时在内存中按 proto.upvalueCount 选择常量边界（headerUpvalueCount 此时尚未赋值）。

- ActivityMgr 原型 6 逐组 DecodeErl 后调 LoginParse。OpenServerSprintMgr 原型 1 用第二个元素 DecodePB(pb_sprint_task_data) 覆盖 taskData。
- 原型 50 取 SprintType(SprintRankTask(tid).type).activity 到寄存器 3，对比 row.type_tid。寄存器 4 为 floor(tid/1000)，仅用于查块。寄存器 5 为余数，直接调用 block:Reset(row.receive_data) 后 block:Get(余数)。原型 89 构造 Core.BitBlock，原型 53 更新领取回包。字节内部顺序沿用 game/bit-block.mjs 的 MSB-first。
- sprint-service.mjs 在登录及 79104 发奖事务中按角色和周期从 activity_claims 重建所有组的榜单领取行，迁移旧键，保留每日记录和其他槽。重复领取仍由账本拒绝。测试锁定单组返回键、两组共享、跨字节未领位、幂等和防重。

## 验证

旧实现新增断言失败 3 项。修复后冲榜与钱包 30/30，临时 TCP gameplay-gateway 13/13，npm run test:all 2585 通过、4 跳过、0 失败，见 analysis/sr5-verified.local-only.log。APK 按钮待用户验收。

## 一服部署验证

2026-12-27 23:05（东八区），origin/main 1c23699 原文件与 SQLite 在线备份在 /data/game/realms/1/backups/sr5-20261227-230551，远端专项 30/30。使用备份中 700001 的模块 92 和账本执行 synchronizeLogin 并重新编解码，两个并行组均含 180015/71fe、12014/40，三项取位均为真。部署文件 SHA256 9e274e0a329092b1ea697f0ffb0607f54079f66c322cba02a81e3be6a87c61c4。服务 active/running，18880/18881/18882/19090 监听，18883 仅回环，SQLite integrity_check ok，三项各一行，重启日志无错误。实际 APK 按钮待验收。
