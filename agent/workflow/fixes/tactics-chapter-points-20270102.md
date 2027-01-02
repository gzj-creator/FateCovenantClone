# TA2 天赋跨章升级配置出错

一服 events.jsonl 2027-01-02 15:22:18、21、29，700001 的 84501/187、189、190 均以 29/30 返回 5。真机 `Info_2027_01_02- -14_57_48.txt` 对应 TacticsUpLevelForm。模块 125 第一章等级 3、3、3、5、3、3、3、3、3，等级和 29，实耗 30。旧测试把 6 个满级节点误断言为 30，实际为 36。

`analysis/scratchpad/time-temple-20261108/project` 的 TacticsMgr 原型 28 累加 Attr.sub_count，原型 5 对首次升级的跨章根节点查前章总点，子节点查父节点等级。TacticsErr 原型 1 对应未开放 52601、满级 52602、空章重置 52603。先加三道门槛及重置后的回归。

修前重现 29 != 30。tactics-tables 和 tactics-service 共用逐级点数，四章 52 节点、260 级，首次开章检查 30/48/54，已解锁根节点继续升级，父节点按等级检查。84502 按同一金额退还。`test/tactics-service.test.mjs` 组件及临时 TCP 13/13，`analysis/ta2-all.log` 全量 2631 通过、4 跳过、0 失败。真机再次升级待验。
