# MC2 四柱个人挑战开战回包复发复盘

真机 `LogFiles/Info_2027_01_02- -17_27_03.txt`，18:33:24.904 点击个人挑战，24.906 发起 4000001，25.176 在 FightMgr.lua:218 读取空 stm。`analysis/scratchpad/time-temple-20261108/project/12292012319987352000-FightMgr.lua.bin` 原型 12 指令 36–37 在同步分支之外读取 stm.exception。

MC1 临时 TCP 只检查 201 的 report 和 207 的结算，漏掉异步 201 本身的 stm，客户端在进入战斗前中断。先在 battle-core-gateway.test.mjs 解包 201 断言 stm.exception=false 和 finish=false，继续检查 207 的首通与重试。

修前断言失败。martial-club-service 异步 201 返回带实际 result 和 exception=false 的 stm，207 提交进度和奖励。首轮修后测试以普通对象检查 false 仍失败，因 protobuf 省略默认值，改用消息实例读取并显式断言 stm 存在和结果一致。临时 TCP 5/5，全量 `analysis/mc2-final.log` 2637 通过、4 跳过、0 失败。真机修后待验。

命运一服已从 `origin/main@1f448928` 发布该服务文件。`/var/backups/fc-1f448928` 保存原文件、会话、两库在线一致备份及 smoke.log。远端冒烟 5/5，重启后双服务 active、五端口正常、18883 仅回环、双库完整性 ok，启动日志无告警或错误。
