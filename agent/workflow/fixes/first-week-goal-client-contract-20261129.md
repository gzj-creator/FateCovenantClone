# A3 新号七日指引未初始化、领奖协议不匹配

2026-11-29（Asia/Singapore）。基线 `origin/main@47ec505`，worktree `fix/first-week-goal-text-20261129`。

## 触发与证据

新号完成新手引导后打开七日指引，用户看到 `{0}` 并反馈活动整体不可用。命运一服日志 `/data/game/realms/1/data/events.jsonl` 的 12:59:27 UTC 主线结算到 `30203`，12:59:29 UTC 的 `7000 seq=94` 获准开 1030。随后有重登，检查窗口内没有 `67004/67005` 到达。见 [A1 复发复盘](first-week-goal-login-20261122.md#2026-11-29-复发复盘)。

客户端静态证据来自已留存的 Android 64 位 UnityFS。项目包 SHA256 为 `75141577b84b070b9163a60753db5d89eab36e44d84ddfb69109a9fd963b85c9`。`ActivityServerData.LoginParse` 先用 ETF 解码 `module_login_data`，`FirstWeekGoalMgr.LoginParse` 才绑定 `actData`、活动版本和领取位。`AdventureNoteForm` 以该版本查表，`AdventureNoteTaskNode.SetTask` 向 `TaskMgr.GetFormatDes` 传本地表的 type、target_count、task_param。奖励命令 Lua 使用 ETF 二元列表，`67005=[dayTid,taskTid]`，`67004=[dayTid,selection]`，普通奖的 selection 为 0。重登领取位分别用 `taskTid % 1000` 与 `dayTid % 100` 索引。

## 根因与修复

- 正式源码只拼装顶层 `92027`，缺少真正被客户端消费的模块 92 活动行。新号满足门槛后同连接的 `53001` 此前只能从存档旧快照找行，返回空结果。登录与在线阶段进入改为按同一当期和功能门槛实时构造。退出旧期时先按原阶段 50→99 回包，再初始化新期。现行一服用 `46003/v5`，第八天换 `46002/v2`，第十五天退出。
- 原断言 `955132601030` 的短路条件为 `(PassedSection >= 2 && OpenTime <= 1774817999) || (PassedSection >= 30203 && OpenTime >= 1774818000)`。本次只补该条业务映射。来源 `64_lua_general.bundle` 中 `MethodScript.data.lua` SHA256 `87150411aeea6471a4d058534cb48429303a52cf9f24306fec5d6a8d6d5acce6`、原型 198，动态参数 2/356 的读源为 `MissionMgr.GetPassedSection`、`ServerInfo.OpenTime`。
- 客户端领奖包改按活动日与任务或选择参数解析，按客户端索引投影领取位。登录任务使用 `ONLY_STATE + progress_fun=0`，部分进度读取权威养成、主线、公会、爬塔和统计数据。领奖和资源仍在同一事务中，原完整 ID 领取记录无需迁移。
- 七日礼包按原表关联当期、活动日与 SKU。原 `RechargeTable.Handle[38].recharge_type=31`。订单与钻石消费、奖励和 flag 38 回包同事务，按订单恢复已购数量。

## 验证与防复发

- 旧版空库真实握手可以登录，实际模块 92 只带捕获期 `46004`，专项回归先红后绿。修后用实际一服开服锚点核首日新号、解锁前的拒绝、同连接 `7000→53001`、`67005`、积分门槛、`16005` 钻石价格与防重、重登领取位、不同角色隔离和第 8/15 日边界。组件另外覆盖 67004 合法领取及事务回滚。
- 组件与临时 TCP 专项 81/81，快测 641 通过、5 跳过、0 失败。四项协议结构分别断言模块 92 ETF、模块 183 时间、在线进入 protobuf 和退出包装。
- 发布以集成后的 main 为准，备份和实际部署结果另附。真机视觉、跨日挑战结算、第二周可选进度奖和未接权威进度的任务待补。同一症状再次出现时应保留客户端画面和脚本日志，当前占位符与初始化失败的联系来自静态调用与当前回包缺口，未直接观察客户端控件渲染。
