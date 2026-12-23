# GE1 / DP1 龙息之地和命运回廊

2026-12-23 用户报告 09:28:58 `75001 map_id=90000114` 进入空图，09:29:08 `75002` 离开。旧修复 `guild-create-module24-sundry-20261206.md` 只检查启动字段，未断言首次进入的节点。线上社交服务直接返回完成态空列表，仓库旧实现返回空字节。两处都使前置图丢失内容。

## 证据与实现

- `analysis/scratchpad/time-temple-20261108/project/` 的 `RealtimeMapTable.lua.bin` 将 `TID_MAP_GUILD_EXPLORE_PRE` 定为 14，主图为 10。`GuildExploreMapPreData` 原型 1、7–9 从 `pre_person` 建立节点，`GuildExploreMgr` 原型 71–75 从 `map_person` 建立主图私有节点。`GuildExploreTable.data.lua.bin` 经 `tools/extract-shipped-table.mjs` 解析出 60 子表。前置图 8 箱、5 怪和客户端自建出口。原表坐标实际为列乘 10000 加行，直接传 tid。
- `guild-explore-map.mjs` 接 `75001`、`89319/89320`、`89302/89303/89304/89317`，校验公会与在图状态，固定奖励和角色领取位同事务保存。模块 24 第四项及 24045 同源。蓝紫橙箱按模型映射 49/50/51，充能石按模型映射 8。主图四组共 28 个 `BatchPickUpBox` 坐标采用 8 号充能石，属于本服推定。公共事件、随机奖励池、怪物阵容快照与战斗、建筑及豺狼人生成仍缺服务端证据。
- `ActivityTable` 最后一期 181030 于 2026-12-14 10:00 UTC+8 结束。按用户续期策略从该时刻轮换 181028–181030，开服第 10 业务日起可参加，按起始秒隔离进度。`DestinyPveActMgr` 原型 1 读取角色 PB，模块 92 配定制时间和活动块，183 同步阶段。`DestinyPveTable.Layer` 的版本 4 共 300 层，重复使用 `FightTable.Fight.1203` 的 100 战与 `Team.1203` 的 300 队。`104701` 使用多队引擎、队数继承、人数弱化、压制模板中的圣器禁用、失败窗口和冷却，`104702` 按层查询首通。敌方基础属性与 `custom_power_rate` 的组合及失败计时属于本服推定，其他压制系统、跨服排名和跨期在线推送待补。
- `DestinyPveMgr` 原型 32 无匹配时返回空值。`DestinyPveActMainForm` 原型 21 与 `DestinyPvePopupForm` 原型 3 直接读取 `show_treasure`。`tools/extend-destiny-treasure.mjs` 将独立客户端表第 30 行结束时间改成客户端支持的 0，重新解析比对。线上服务端排期不能替换已安装客户端本地表，旧包存在界面报错风险。

## 验证与防复发

`5172fd0` 已推送 `origin/main` 并部署命运一服。备份 `/data/game/realms/1/backups/ge-dp-5172fd0-20261223T032829` 含原文件和 SQLite 在线一致副本。网关逐段应用该提交增量，保留线上独有逻辑。远端语法、网关导入、前置图 PB 和续期冒烟通过。重启 PID 2694328，服务 active，18880/18881/18882/19090 公网监听，18883 仅 127.0.0.1，正式库及副本 integrity_check 均 ok。journal 未见启动错误。events.jsonl 仍有历史活动族结算处理器缺口，抽查近 4 MB 中 862 个 `activity_settle_failed`，涉及 181028 的为 0。

`guild-activity-service.test.mjs` 锁定两图 PB、越权、领取防重、完成态及切换。`camp-tower-destiny-pve-service.test.mjs` 覆盖期界、期号复用、冷却、最后一层、弱化测试敌阵下胜利发奖和编码回滚、真实临时 TCP 登录及 104701。离线检查 48 个 NPC 全部有英雄和技能映射。首次全量发现网关审计摘要过期，重建 `config/command-dispatch-audit.json` 后全量 2524 项通过 2520、跳过 4、失败 0，追加胜利回滚专项后该文件 8/8。日志 `analysis/scratchpad/explore-corridor-final-20261223.local-only.log`。部署须保留线上网关独有的宠物、公会 Boss 和爬塔记录逻辑。APK 真机待验收。
