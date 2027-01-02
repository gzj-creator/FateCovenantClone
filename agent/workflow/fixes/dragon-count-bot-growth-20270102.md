# MB3 / BOT5 恶龙本服人数和人机养成

DB6 复盘。DB2 只验证开罐后领奖，未核对真机展示通道。700001 的 diamondSpendDaily 在业务日 20820 已记 49282，CurrencyMgr 原型 0 却从模块 5 的 statistics 读 21/1015001，CountStatisticsMgr 原型 9 按 mod_day 和 count_list 取值。开罐另有秒再次除 1000 的错误，导致日键 20。先测登录、实时推送和跨日后改代码。

复发复盘。MB2 只检查模块 8 首块个人位图，漏测 MissionMgr 原型 26 登录读取第 5 块 pb_mission_boss_pass 和 8801。角色 700001 在 16:07:22 通过第 4 只，命运一服 reward_claims 还有 200001 的通关。16:07:21 的 211 查询 pass_tid=8 是战报。BOT3 将 boss_tid 减一读取位图，导致第 2 只胜后跳过第 3 只。原测试只统计 RPC 和个别成功操作。增加重复结算、旧档登录、相邻位和实际请求编码检查。

bot_profiles 与 recharge_orders 核对 200001 已花 756100 分，184 单。人机月卡 day 传标量导致后续福利中断，158 传碎片数而服务端再乘 need_num，645/654/701/702 错用 ETF，803 空数组，209 丢失预设装备，84501 只尝试前六个节点。按一服 events.jsonl 及 bot_profiles.last_error 核验。

## MB4 / MC1 / SH6 复发复盘

修复结果与范围如下。

- 201/207 首通过滤同服角色并按 Boss 去重，下发 8801 和模块 8 第五块，begin_time=0 使用实际数。修正机器人的 MSB 位号和 9010 普通、精英的 Boss 参数。211 战报档案仍与人数分开。
- 个人四柱按原 80 个 Fight、300 个 Team 及 NpcAttr 装配 3/4/5 队，201 同步或 207 延迟提交，更新 pass_boss、模块 123 和首通奖励位。战斗类型 61。重试不重发奖励。`tools/extract-martial-club-fights.mjs` 从本地 40 分片抽取，Fighter 没有匹配行。组队、随机额外掉落及后续关卡真机未验。
- 固定格按 CellLib 一一对应的项目排序，验证 412 全 30 格、购买、拒绝错误格及限购。钻石统计以 31 个业务日为窗口，登录投影到模块 5，开罐角色实时收 2000。初版全量 8 项未预期额外推送，收窄为开罐角色并验证普通交易回包。取消开罐后每天重复计入 1000 的回退。
- 人机读取真实预设、按装备槽强化、激活图鉴羁绊、使用天赋点和命运节点、放置船舱并派遣情报。月卡按已购买 ID 及未领日期请求，邮件改 3002，主线任务和箱子读取游标，补精英实战及奖励。按既有排期和预算配置运行。未覆盖所有活动、所有养成路线及目标战力。
- 专项 `analysis/mb3-regression.log` 49/49，含临时 TCP、机器人端到端和事务回滚。全量 `analysis/mb3-final.log` 2636 通过、4 跳过、0 失败。ADB 当前离线，界面待验。

一服 16:36:29、31 9010/10130 领取冰封帝王报 5。MB2 只验位图持久化，未验 task-service 读的是不存在的 task_param。LinearTask 的 13401 使用 target_param=2，另有 3、4、5。16:37:10–33 个人四柱 201 报普通关卡不支持，头部解出 fight_tid=4000001、pb_martial_club_fight_req.boss_id=1。原 844xx 队伍分支未覆盖此入口。16:41:09、11、19 三次 1201 返回 Shop cell does not match its item，BOT3 只修人机 207。ShopTable 月卡 412 的固定格按 CellLib 和 CellRefresh 配置，旧排序按 sort_weight 导致 30 格位置错乱。请求日志没有完整货品 ID，需真机复验。
