# RA8 前往赛场反复提示战斗数据已过期

复发复盘。RA7 断言了 83307 条数和决赛胜者，漏测客户端随后用每个 fight_id 请求 203。真机 `Info_2027_01_02- -14_57_48.txt` 15:07:27 点击 `_ctnPlay`，一服 events.jsonl 同一连接 seq544 返回 7 条索引，seq547 起多次 203 仅 3 字节。第 7 届已产生 9 场比赛。原 playRound 丢弃了模拟结果，203 只能读取本连接最近一场。回归先验证按 83307 的 ID 跨重启读取动作、双方和结果，再改代码。

修前取 5 个索引返回空数组。arena-contest-bracket 在比赛事务内保存 pb_fight_report，mission-fight-service 支持批量读取。FightTable 常量 55、1300008/1300009，积分和淘汰分别采用两个模板为工程推定。未结算旧场次缺原阵容，按现有队伍和原种子重算，标记 reconstructed，胜者冲突时隐藏无效回放。排名和邮件沿用原对局结果。arena-contest-login、mission-fight-service 组件 36/36，`analysis/ra8-all.log` 全量 2630 通过、4 跳过、0 失败。正式服真机展示待验收。
