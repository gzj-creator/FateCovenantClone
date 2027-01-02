# LG27 / GD2 / SH5 真机登录加载停滞

复发复盘。SH4 只验证单独查询，遗漏登录时 ShopMgr 按 floor(id/100) 查模块。GD1 只用服务端自己的顺序解码了首块。真机 LogFiles/Info_2027_01_02- -14_03_52.txt 和 13_48_47 记录 909103 后 ShopMgr:801 的 50800 缺表、模块 14 LoginParse 异常，GuildDuelData:390 第 14 字节类型错误。服务端 events.jsonl 06:03:58 UTC 已发送登录，仍有心跳。此前进入大厅的日志也有这两项，须在修复后继续核对加载进度。

回归先断言登录模块 14 只放 508，保留独立查询 5080001。按本地 `analysis/scratchpad/time-temple-20261108/project/5428673847989881000-GuildDuelData.lua.bin` 第 389 行原型的 TGETB 1/2/3，逐块解码公会、个人、服务器。

gateway 登录缓存只下发商店 508，guild-activity-service 和 guild-roster-service 的实时与初始数据统一顺序。relic-divine-gateway、six-fixes-20270102、guild-activity-service 组件与临时 TCP 共 22/22。analysis/phone-login-all.log 全量 2626 通过、4 跳过、0 失败。真机重登待核。
