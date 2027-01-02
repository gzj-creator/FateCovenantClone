# LG27 / GD2 / SH5 真机登录加载停滞

复发复盘。SH4 只验证单独查询，遗漏登录时 ShopMgr 按 floor(id/100) 查模块。GD1 只用服务端自己的顺序解码了首块。真机 LogFiles/Info_2027_01_02- -14_03_52.txt 和 13_48_47 记录 909103 后 ShopMgr:801 的 50800 缺表、模块 14 LoginParse 异常，GuildDuelData:390 第 14 字节类型错误。服务端 events.jsonl 06:03:58 UTC 已发送登录，仍有心跳。此前进入大厅的日志也有这两项，须在修复后继续核对加载进度。

回归先断言登录模块 14 只放 508，保留独立查询 5080001。按本地 `analysis/scratchpad/time-temple-20261108/project/5428673847989881000-GuildDuelData.lua.bin` 第 389 行原型的 TGETB 1/2/3，逐块解码公会、个人、服务器。

gateway 登录缓存只下发商店 508，guild-activity-service 和 guild-roster-service 的实时与初始数据统一顺序。relic-divine-gateway、six-fixes-20270102、guild-activity-service 组件与临时 TCP 共 22/22。analysis/phone-login-all.log 全量 2626 通过、4 跳过、0 失败。真机重登待核。

## LG28 / 随机箱复发复盘

复现两条失败断言后改为传入招募排除组，去除全表回退。仅从模块 10 的发送副本过滤图鉴外且 chip=0 的模板，保留 SQLite 原记录。item-box-service 和 relic-divine-gateway 19/19，含模拟旧库登录、验证持久行保留和重复转碎片。analysis/phone-login-npc.log 全量零失败。冷启动登录和战力界面待真机核验。

13c0f6d 已含 R11，合并全量 2626/0/4，远端 `/var/backups/fc-13c0f6d`，冒烟 22/22、双服务和五端口正常、双库 ok。14:13 同进程重连仍停在加载页。`Info_2027_01_02- -14_03_52.txt` 的 ResKit:195 报 invalid res tid 0。HeroDevelopMgr:849 直接读 config.chip，ProjectBehaviour:195 协程直接调用 BagpackMgr.OnItemLoginEvent → CheckAllGetHeroRedDot。700001 最近新增 8 个图鉴外零碎片模板，23050b3 备份中没有。旧 1581200 测试只用随机值 0 且只计返回条数，漏掉池尾 NPC。实测未传 newHeroExclusive 会抛错，item-box-service 捕获后退至全表。补池尾与登录模块 10 断言。

8a31d2c 已推送并部署一服，`/var/backups/fc-8a31d2c/` 原文件和双库在线备份，远端 19/19。双服务 active、五端口正常、18883 仅回环、双库 ok。14:26:01 一服 events.jsonl 显示 700001 登录过滤 8 行。14:03:52 启动的旧进程仍在加载页，重连后仍见 SdkLoginForm:563 和 GuildRedEnvelopeActiveMgr:108，待用户冷启动。后台另有 175001、182503、1024001、1051005、1095003 结算处理缺口。

真机 `Info_2027_01_02- -12_49_35.txt` 12:59 源点穿卸的 fight_power 10514202 → 11226724 → 10870463 → 10514202。SourcePointUtil:223 对主队调用 AttrUpdate.UpdateDesignated，日志无法验证弹窗和动画。
