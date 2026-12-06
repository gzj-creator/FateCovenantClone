# 个人服务器修复记录

基线提交 `26982a4`；2026-10-30 活动修复 worktree 基线 `5aa0a21`。本目录逐项记录“用户反馈 → 证据 → 根因 → 实现边界 → 测试 → 验收级别”。

**持久规则：每个修复都必须登记到本表，并按 [BUG-MEMORY.md](BUG-MEMORY.md) 的流程补充防复发措施；开工前先查防复发清单，禁止重复犯同一类错误。新条目用 [TEMPLATE.md](TEMPLATE.md)。**

统一测试：`npm test --prefix personal-server`；合并前定向 68/68 通过，本轮全量 `npm run test:all` 实测 2898 项、
pass 2896、fail 0、skipped 2（两项均等待 `FC_RECHARGE_CLIENT_BUNDLE`），日志
`analysis/test-runs/up-star-gift-20261112/main-merge-all.log`。

| 编号 | 故障 | 本文档 | 本轮结论 |
|---|---|---|---|
| T3 | 14 日指引每日目标（`67005`）领取报「配置出错」及全表同类任务 `progress_fun` 缺失 | [first-week-and-global-task-progress-20261206.md](first-week-and-global-task-progress-20261206.md) | 对照 `MethodTable.DynamicArgs` 与 Lua 字节码补齐 `task-service` 全部 18 个缺失 `progress_fun`（`147/177/183/252/254/266/269/275/280/290/291/295/322/323/352/353/354/366`，含 14 日指引 `2206` 全员 UR 目标点与 `2205` 星魂历练）及 `custom_login` 统计与槽 0 最大值；`first-week-goal`/`every-task`/`activity-read` 全链路透传 `db`；全表 1,414 项任务零未实现、75/75 回归通过，合入 `main` 后部署一服，待 APK 真机验收 |
| SP2 | 源点一键穿戴报「服务器参数出错」（`110101` 拒绝 6 槽空槽 `0` 及 `110102` 实时同步） | [source-point-one-key-wear-20261206.md](source-point-one-key-wear-20261206.md) | `110101`/`sourcePointRemoveFromHeroes`/`sourcePointChangeList` 改用 `min: 0n` 接受 6 槽按位数组中的空槽 `0`、跨英雄移除原槽置 `0` 不左移并校槽数/重复/`repel` 互斥；`110102` 补发消耗（`new_num=0`）与新建 `pb_source_point` `new_bin` 并完整合入 `SP1`（原始 BitBlock + 模块 `559` 同步）；51/51 单元及真实 TCP 回归通过，合入 `main` 后部署一服，待 APK 真机验收 |
| PL1 | 深渊首领（`PitLord`）点击开始挑战报配置出错（`201` 缺分流/表资产与全链路接线核查） | [pit-lord-battle-and-wiring-20261206.md](pit-lord-battle-and-wiring-20261206.md) | 提取 32 场 `PitLordFightTable`（`9500001..9500032`）、新增 `pit-lord-battle.mjs`（`type=99` `201/207` + `pb_pit_lord_fight_rsp`）、NPC 技能加载器兼容全 `type=2` 首领、补齐登录模块 `530` 四首领进度/进度奖/`gameDayIndex`/`free_award` 时间戳与真实 `RankTable` `113/114/171/172/228` 榜单同步；定向 28/28 + 战斗技能 526/526 + `check:command-dispatch` 通过，合入 `main` 并部署命运一服，待 APK 真机验收 |
| GR1 | 命运蜕变/全员非凡（`GrowthRoad 17001`）打开空白且任务进度不累计（`Func[17].func_open=1035` 被误判暂停、缺 `CountStatistics TID 2` 与 `1111..1113`） | [growth-road-pause-and-hero-stats-20261206.md](growth-road-pause-and-hero-stats-20261206.md) | `game-tables` 导出 `ActivityFunc`、`activity-runtime` 改按 `ActivityFunc.func_open` 校验传统活动门禁使 `17001`（及 `18003/20001/25xxx/180015`）不再误入 `act_pause_list`；`growth-road-service` 补齐 `CountStatistics TID 2` 9 键登录回填与 `601/614/639/640/641/666` 实时 `2000` 推送、接通 `progress_type=1`（`1111..1113`）并按 `serverOpenedAt` 对齐 `cutting_time`；定向 41/41 及相关网关回归通过，合入 `main` 后部署一服，待 APK 真机验收 |
| RK3 / RK4 | 蜜雪儿蛋糕小店/梦中小屋榜未上榜及真机显示 `[战区4]名字最多6个字` 占位符（`2000` `rank_to_client`） | [activity-leaderboard-rules-20261206.md](activity-leaderboard-rules-20261206.md) | 修复 `collectMinigameScores`/`collectExplorationActScores` 与无碰撞 `TypeConfig` 镜像；`boardValue` 改用 `rank_info`（非 `pb_rank_obj`）编码 `rank_list`、`rankInfoExtra` 仅透传 `0x83` ETF（避免 `DecodeErl` 崩溃）并修复 `playerExtra` 昵称双重编码；50/50 通过并部署命运一服，待 APK 真机验收 |
| W1 | 余额充值联调 | [wallet-balance.md](wallet-balance.md) | 代码无需改动；组件/临时集成已覆盖，缺用户真实购买与视觉确认 |
| VC1 / EN2 | 累充宝藏 11 级 `0/2000` 无法领奖（`82701`）与今日消耗体力任务不累计（槽 `40`） | [vip-city-and-stamina-stat-20261206.md](vip-city-and-stamina-stat-20261206.md) | 导出 `VipTable`、接入 `1001900` 发放与幂等回填及 `82701` 重建；`consumeResources` 补写槽 `40/10001290000` 并推 `2000`；50/50 测试通过并上线一服（`29622` 已回填），待 APK 真机验收 |
| FG2 | 团长装扮穿戴提示“形象不存在”与领取头像框等个性化物品未同步 | [fashion-figure-sync-20261206.md](fashion-figure-sync-20261206.md) | `grantFigure` 补发 `pb_figure_have_info` `new_bin`；`82602/82603` 及启动修复补写 `FigureHead` 位；`1310` 放行装扮/皮肤/头像形象并修复 `gateway` 静默不回包；43/43 测试通过并上线一服（自动解锁 `113308/108608`） |
| W9b | 代金券付款被龙晶入口抢先 | [voucher-payment-priority-20261205.md](voucher-payment-priority-20261205.md) | 恢复足额券优先；双 ABI、隔离库 `16004`、签名包差异及真机保数据安装通过，确认框待验 |
| FT1 | 熔岩之塔遮罩卡住、开始挑战无响应 | [peak-tower-fashion-mask-20261205.md](peak-tower-fashion-mask-20261205.md) | 模块 110 时装投影与 `1112` 标量整数已合入主线并上线一服（完整 201/207 与 9005 见 `PT1`） |
| G1 | 旅途战斗服务器错误 | [mission-fight.md](mission-fight.md) | 开始/退出/结算服务已就绪；APK 实测确认客户端必须播放战报动作流，回放未实现前 201 明确拒绝，未验收 |
| G2 | 背包宝箱开启报错 | [item-box.md](item-box.md) | 新增配置化随机宝箱开启；选择/付费/重复箱明确拒绝 |
| G3 | 海岛垂钓活动报错 | [fishing-act.md](fishing-act.md) | 110305 岛屿解锁已实现；垂钓与其余奖励仍明确拒绝 |
| G4 | 超凡冒险者活动打不开 | [helpup-act.md](helpup-act.md) | 新增助力次数读取；任务/阶段/助力明确拒绝；入口活动数据仍缺证据 |
| G5 | 新超凡魔灵服务器错误 | [pet-activity/implementation.md](../pet-activity/implementation.md) | 83028 活动、专属商城和现世礼包已接入同一开服活动日历；组件/TCP 通过，实时 APK 未验收 |
| H1 | 进入大厅显示服务器错误 | [hall-entry.md](hall-entry.md) | 大厅商店读取按请求 id 空组回包、活动阶段同步空变更回执 |
| H2 | 点击头像显示服务器错误 | [avatar-rank-info.md](avatar-rank-info.md) | 2001 单条排名查询已实现；同分支另补 2002/2005/2006/2007/2009/2010，[详情](../activity-ranking/leaderboard-api.md)；267/267 测试通过，尚未部署与 APK 验收 |
| E1 | 进入游戏提示“仅显示物品不可操作”或“配置出错了” | [entry-display-config-error-20261111.md](entry-display-config-error-20261111.md) | 关闭活动和开放但未入会的 `107703` 均返回零态；2026-11-18 复发专项 53/53，已部署本机并复验隔离 APK 正常进服、同请求不再返回 5 |
| U1 | 独立“限时升星/升星礼包”空白 | [up-star-gift-20261111.md](up-star-gift-20261111.md) | 登录版本块补齐当前开放版本并修复选中版本；31053 仅选当前开放版本；31052 按英雄/魔灵/精灵真实星级、静态奖励与 award_bin 同事务结算；当前开放行均为充值礼包，充值仍走 RechargeMgr |
| U2 | 块 I 同类活动“有入口但只有拒绝” | [benefit-command-decode-20261111.md](benefit-command-decode-20261111.md) | 27 条仍由 benefit 处理的 protobuf 命令按 schema 解码；104801 拆到 ActShop；拒绝原因按最新 APK/Lua/表复核，Fashion 与红包的旧缺失文案已纠正 |
| U3 | 活动商店读取与同类资产缺口 | [act-shop-20261112.md](act-shop-20261112.md)、[activity-asset-audit-20261112.md](activity-asset-audit-20261112.md) | 104801 返回当前 ActFrame 商店并持久化 ETF/protobuf 玩家状态；104802/104803 保留具体拒绝；43 家族/83 命令逐项登记资产、入口和持久化缺口 |
| E2 | 登录后及活动轮询提示“配置出错” | [activity-server-vitality-20261111.md](activity-server-vitality-20261111.md) | `105702` 由无条件 code 5 改为模块 21 槽 29 维度 2 的真实全服聚合；日任务领取补齐统计链路，100701 全服任务复用同一口径；定向 77/77 通过，待部署与 APK 验收 |
| W2 | daily discount batch purchase limit | [daily-discount-batch-limit.md](daily-discount-batch-limit.md) | 46003 batch_update sync, restart backfill and real TCP verified; 192/192 tests |
| W3 | 首充购买后仍显示 ¥6 | [first-recharge-status.md](first-recharge-status.md) | 历史订单状态已修复；自动回填与 TCP 测试通过，首充面板待用户确认 |
| W4 | 限购礼包错误日志 ID | [purchase-limit-error.md](purchase-limit-error.md) | 限购先于余额校验；真实 QuickSDK 返回 307/80001，275/275 测试通过 |
| W5 | 03:00 后每日折扣购买报 310 | [wish-tree-rebate-cycle-20261108.md](wish-tree-rebate-cycle-20261108.md) | wallet-service 捕获 310 只跳过返利记录，购买成功；全量 2481 项 0 失败，未部署 |
| W6 | 限时招募礼包显示不可操作 | [limited-recruit-gift-week-hunt-20261110.md](limited-recruit-gift-week-hunt-20261110.md) | 40008/40010 的已关闭 Week Hunt 上下文只跳过任务记账；真实 16004 购买成功，全量 2808 项 0 失败，待部署 |
| W7 | 必买返利红点有提示却无法领、每日特惠补到开服前 | [daily-discount-rebate-and-makeup-20261129.md](daily-discount-rebate-and-makeup-20261129.md) | 按本角色成功订单恢复返利；补买只计已开服的最近 20 个历史业务日内的漏买档。 |
| W8 | 通关主线 3-3 后没有新首充入口 | [line-first-recharge-entrance-20261129.md](line-first-recharge-entrance-20261129.md) | 修复模块 547 继承旧时间及 1413 实时解锁缺少数据，组件、临时 TCP 和命运一服备份副本通过，已上线命运一服，APK 待验。 |
| W9 | 领航永久卡买后未刷新、每日一波免费抽报错、圣器弓上阵未解锁、迎新礼包未显示已售完及线上报错 | [permanent-raffle-artifact-welcome-20261203.md](permanent-raffle-artifact-welcome-20261203.md) | 补齐永久卡 `flag 22` 实时同步与 `490001`/`87301`、实现 `draw_lib=23` 每日免费/券抽与 `8701/92101` 联动、圣器重复转碎片并归一化存量、迎新礼包下发未来 `refresh_time`、修 `1308`/结算备份刷屏/关服竞态与线性任务 `1801/1807`；全量回归待上线与 APK 验收。 |
| RT1 / HD1 / HD2 / US1 | 永久卡「来九波」不弹奖励、夜璃限时升星 `544701` 购买报参数出错、非凡二星 `544702` `16004` 购买显示已过期及同类活动升星礼包同步缺失 | [raffle-nine-pull-and-star-gifts-20261205.md](raffle-nine-pull-and-star-gifts-20261205.md) | `drawRaffleTicket` 保留 9 抽独立变更；`16005/16004` 兼容 `"[actId]"` 与 `[{meta}, actId]`；百抽 `assertGiftAvailable` 在 `20001/1102002` 并行时优先匹配达标新场次；百抽升星 `type 141`（`flag 135`）与限时升星 `type 54`（`flag 54`）完整接入 `wallet`；远端 Linux 83/83 通过并上线命运一服（PID `1222083`），待 APK 验收。 |
| DH1 / RK1 / RK2 / SH1 / AS1 | 重复夜璃不转碎片、梦中小屋/烘焙屋进入报参数出错（含 `RK2` 复发：嵌套 ETF 复合榜键与 `TypeConfig` 独立榜号）、峡谷飞车兑换空白与活动兑换商店无法购买 | [dup-hero-rank-shop-actshop-20261205.md](dup-hero-rank-shop-actshop-20261205.md) | `grantResources` 统一实现重复英雄/魔灵/精灵转碎片并自动补发存量 `count>1`；`rank-service`（`2000/2001/2002/2003/2006/2007/2008/2010/2011`）统一解包嵌套 `OtpErlangList` 复合活动榜键按 `periodKey` 隔离且 `configFor` 兼容仅存于 `TypeConfig` 的 42 个动态活动榜（含 `392/402/416`）；`shop-service` 支持 7 位 `shop_group`（`5080001`→`508`）；`act-shop-service` 实现 `104802/104803`；定向与 Linux 回归通过，上线命运一服待 APK 验收。 |
| BK1 | 蜜雪儿烘焙室（`1101002`）制作蛋糕报已过期、美食礼包（`186802`）显示已结束、特权（`1410001`）买后仍可点报次数不足、使用道具（`111008`）报配置出错 | [baking-act-workshop-fixes-20261206.md](baking-act-workshop-fixes-20261206.md) | 烘焙全部查表改按 `Version.{area,lv,cheat_item,privilege}_library` 索引；`186802` 加入新服第 8 天启动组注入模块 `183`；`pb_baking_act_data.buy_limit_info` 从权威 `recharge_orders` 实时重建使 `1410001` 生效并加 `+10%` 积分；`111008` 改读 `cheat_tid` 实现完单/放酵母大军，`111007/111009/111014` 与自动升级同步补齐；本地与远端 Linux 回归通过并上线一服，待真机复测。 |
| BK2 | 蜜雪儿烘焙屋两个团子合并报参数错误（`111003/111004` 误判相邻与 proto3 零值坐标/模式缺失） | [baking-act-merge-zero-coords-20261206.md](baking-act-merge-zero-coords-20261206.md) | `111003/111004` 移除错误相邻限制并按 `BakingActUtil.CanMerge` 支持酵母万能合成；`bakingCellAtRequest`（`111002/111003/111011`）、`111012` 与 `111015` 统一补齐 proto3 零值 `?? 0` 且允许已存在棋盘格交互；本地与远端 Linux 47/47 通过并上线命运一服（PID `1328854`），待真机验收。 |
| DH2 / DH3 / DH4 | 梦中小屋巅峰对决任务 `808` 误判传奇可领、重登清扫按钮复现报已过期、幸福值明细为空、点击 `+` 夜璃无法入住、`11503` 保存装修报配置出错 | [dream-house-tournament-stage-and-module183-20261206.md](dream-house-tournament-stage-and-module183-20261206.md) | `tournament-service` 下发 0-based 段位索引修复 `100+100=200` 误判传奇；`gateway` 将模块 92 活动登录数据同步写入模块 `183`；单英雄版本自动入住 `selected_hero_tid=5040101` 与 `hero_records`；`11503` 支持空槽 `furniture_tid=0`、合并 `suit` 套装家具、`furniture_type 1..12` 与双层编码 `y 0..15` 且保持 `is_cleaned`；补齐 `7001/12403` 与 5 项 `happiness_detail`；回归通过并上线一服，待真机验收。 |
| PT1 | 勇士之塔 `1112` 返回格式导致页面卡死、`201` 被误判为精英关卡报 `err=5`、模块 110 时装投影被覆盖复发卡死、原表敌阵还原与冲塔奖励 `9005`（组 `1602`）领取失败 | [peak-tower-battle-20261205.md](peak-tower-battle-20261205.md) | 合并 FT1 时装投影并根治 `82602/82604`；提取原 `PeakTowerFightTable`（9,000 层 / 33,550 原敌队）并支持 `stm_type=1` 与 `lineup=2`，PKR110 真机 1–7 层开战与结算验收通过；补齐 `task-service.mjs` `progress_fun=12` 接通全部 1,800 条 `1602xxxx` 冲塔奖励，定向 27/27 通过并上线一服，冲塔领奖待真机确认。 |
| AF1 / AF2 / SK1 | 助战羁绊界面图鉴显示 `[已激活] 文本文本` 且点击助阵报错、29 组助战羁绊战斗能力未实装且主线 `Fight.lineup=76` 丢 `fetter_tid`、全 77 英雄 573 技能高危缺失 | [assist-fetter-and-skill-audit-20261205.md](assist-fetter-and-skill-audit-20261205.md) | `TeamSuggest` 默认 `select=100` 自动修复 `0`；新增 `assist-fetter-skills.mjs` 完整覆盖 29 组 87 档助战能力（27 实现 + 2 组 `4040401` 按 S12b 隔离）并修主线 `fetter_tid` 读取；补齐夜璃 `【虚像蛇影】` 等 10 项高危技能使全 77 英雄审计 `errors` 从 12 降至 2（仅 S12b 隔离项）；本地 1622/1622 + 远端 Linux 278/278 通过并上线命运一服（PID `1212797`），待真机重登验收。 |
| SK2 | 剩余 142 项英雄专精与终结技/稀有技近似项（A/B/C/D 四批次）及若干目标/数值错位（如圣棺 `343040175` 误降自身抗暴、咩咩医生错治最高血量、蜜雪儿冰冻缺暴伤等） | [skill-refinement-142-batches-20261205.md](skill-refinement-142-batches-20261205.md) | 拆分为 4 个模块化专有规则文件（`ults`/`chaos-mastery`/`apex-mastery`/`ssr-mastery`）+ 共享原语 `proprietary-helpers.mjs`，补齐控制免疫/免死/真伤转换/无视护盾/真伤倍率原语与 `supersededByProprietary` 零冲突替换；本地 106 文件 1749/1749（3 skip）、远端 Linux 1624/1624 与 `check:command-dispatch` 全过，审计 `errors=2`（仅 S12b），已上线命运一服（PID `1241498`），待真机实战验收。 |
| EQ1 | 装备锻造与一键锻造点击无反应（`1002` 报配置缺失且读写错位模块 16/26） | [equip-forge-module12-20261205.md](equip-forge-module12-20261205.md) | `equip-service` 与 `first-week-goal-service` 统一迁移至登录模块 12（2 元 ETF 列表 `[pb_role_equip, pb_role_equip_res]`），非空写回完整物化 24 槽且不触碰模块 16/26；重写 `1002` 按 1-based 阵位 `1..6` 与槽位 `1..24` 沿同类型品质链锻造并同步 `fighter.equip_ids`；补齐 `gateway` `1007/1008/1009` 解包；本地 70/70、远端 Linux 44/44、一服角色 1 副本演练通过并已上线命运一服，待真机验收。 |
| TG1 | 热门阵容收集度领取后红点不消且再次点击报错 | [team-genre-bitblock-cycle-20261205.md](team-genre-bitblock-cycle-20261205.md) | 修复 `team-genre-service` `receiveAward` 位图误减 1（改为直接 `setBit(bits, awardId)` 对齐客户端 `bitBlock:Get(award.tid)`），并按 `MethodScript.data.lua.bin` 完整实现 26 条 `TeamGenreCycle` `asserts`/`new_asserts`（`OpenDay`/`OpenTime`/`NowSec`/`CheckGenreTypeIsLock(60)`）按最大通过 `tid` 选周期；本地 15/15、远端 Linux 24/24、一服角色 1 副本演练通过并已上线命运一服，待真机验收。 |
| SC1 / SM1 / HM1 | 妖灵庭院种植报配置出错、妖灵集市进入无限刷新及家园全量缺陷 | [homeland-spirit-courtyard-shop301-20261205.md](homeland-spirit-courtyard-shop301-20261205.md) | `game-tables`/`shop-service` 接入 `ManualRefresh`（`301` 24 格货架、`pb_shop_manual_refresh` 8h 槽位与 `1208` 免费/付费刷新、`1201` 持久格位校验）及 `CellAutoRefresh`（`413/415`）；`minigame-act-service` 全面修复妖灵庭院 `105001–105016`（`CropOutput.tid` 种植、普通田按小时结算不清空+抽果实+`show_res`、开垦扣材、初始4委托、灵物合成公式、亲密度任务经验与 MSB-first `BitBlock`、加速 3600s/43200s）及常驻家园 `house_list`/`refresh_time`/打扫任务联动；本地 72/72、远端 Linux 77/77、角色 1 副本演练通过并上线命运一服（PID `1297776`），待真机验收。 |
| HM2 | 家园等级升级报 `{0}不足`、建筑管理空白、家园挂机异常（缺模块 `560/561/89` 及 `78201/78202`） | [homeland-modules-hook-20261206.md](homeland-modules-hook-20261206.md) | `gateway` `909103` 补齐权威登录模块 `560`（`pb_homeland_depot`，初始 `level=1` 与 1 号房/1 号室）、`561` 与 `89`（`type=27` `homeland_hook`）；`minigame-act-service` 实现 `78202`（结算写入 `cache_list` 并推进 `last_reap_time`、保持 `last_gather_time`）与 `78201`（发放 `833502` 整件并保留小数余量）、升级结算与 `Level.award` 及 `110913` 房/层排序风格持久化，非 `27` 挂机维持 R1 fail-closed；本地与远端 Linux 80/80、`check:command-dispatch` 及角色 1 真实副本 TCP 演练通过，上线命运一服（PID `1341879`），待真机验收。 |
| FG1 / EN1 / TW1 | 团长装扮穿戴报形象不存在、任务累计消耗体力不叠加、爬塔开始战斗报阵容类型错误 | [figure-energy-tower-20261205.md](figure-energy-tower-20261205.md) | `1304` 兼容 `[kind, tid]`/多槽位数组并补全形象拥有判定；`consumeResources` 消耗 `301500` 自动累进模块 21 `CountStatistics 62/id 1`（`TaskType 1203`）；`lineup 208` 自动接纳全部 130 种 `LineupTable.Type`；定向回归通过，上线命运一服待 APK 验收。 |
| P1 | 636/82601/640/503 后期养成与扫荡 | [endgame-progression.md](endgame-progression.md) | 四接口已实现并集成部署；228/228 测试通过；四项 APK 操作与视觉验收待完成 |
| PF1 | 领奖、代金券支付和通用接口延迟 | [server-latency-20261201.md](server-latency-20261201.md) | 直查商品和角色模块，精简事务写回和活动快照。1407 条 TCP 命令与 58 条 HTTP 路由测得逐项耗时，全量 3439 通过、5 跳过，已上线命运一服。 |
| P2 | 点击激活星火显示“仅显示物品不可操作” | [destiny-activation-20261129.md](destiny-activation-20261129.md) | `82601→1022` 按主线 3-4（30204）开放，修正 LuaJIT 常量提取。组件与临时 TCP 69/69，待部署与 APK 验收 |
| L1 | 团长装备穿戴返回未开放 | [leader-equip-wear.md](leader-equip-wear.md) | 98401 已接模块 175 事务穿戴、替换与持久化；315/315 通过，未部署、未做 APK 验收 |
| F5 | 线性任务缺少星火阶段进度 | [f5-linear-task-destiny-progress.md](f5-linear-task-destiny-progress.md) | 5901/155 读取模块 107 的原始 `cur_stage`；六个任务、临时 TCP 与 307/307 测试通过；未部署、未做 APK 验收 |
| B1 | 薇尔几百面板攻击却普攻 3k | [vell-basic-attack-attributes-20261116.md](vell-basic-attack-attributes-20261116.md) | 星级索引误用阵营、固定加值与比例互换、成长精度和小段缓存遗漏已修；初始薇尔恢复 HP1530/攻击245/双防105/战力408；组件、1316/201/207 临时 TCP 与重开通过，未部署/未做 APK |
| B2 | 战斗丢基础暴击、暴伤、阵营和完整战力 | [combat-numeric-projection-20261117.md](combat-numeric-projection-20261117.md) | 基础暴击/暴伤、阵营和完整权威战力已接入主线与 PvP；`projection-development-after.log` 9/9、`focused-final.log` 82/82；未部署/未做 APK |
| B3 | 专精与突破天赋扣料后不增加属性 | [hero-development-attribute-sources-20261117.md](hero-development-attribute-sources-20261117.md) | 天赋逐级、专精等级逐行、专精突破当前行和 44 交换已接入；组件、659/660 临时 TCP 与重开通过；未部署/未做 APK |
| B4 | 新服 2-1 四回合败北，已知同号 NPC 普攻仍用职业倍率 | [journey-2-1-npc-normal-20261121.md](journey-2-1-npc-normal-20261121.md) | 复现线上两次败北；接入已证同号普攻与实击回归，正常升级离线通关。命运一服 `release-20261121T120023Z` 已部署，原库保留；其他 NPC 效果缺证，APK 待验 |
| B5 | 2-1 默认普攻跳过前排或不打对位 | [journey-normal-targeting-20261121.md](journey-normal-targeting-20261121.md) | 共用对位前排、其他前排、后排的顺序；`101/106`、原存档副本换靶及格蕾丝 3 级通关已验证；未部署 |
| B7 | 女仆格蕾丝的前排终结技在前排全灭后无伤害或只打后排单体 | [grace-front-row.md](grace-front-row.md) | 两档 `101/106`、兼容路径与同次施法不跨排；固定/特殊目标不变，APK 待验 |
| S01 | 普通主动执行另一个状态的技能 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s01-普通主动串技复发复盘) | 9 人主线/PvP 不再串用 `Rare.skill`，薇尔同号治疗保留；专项 70/70，未部署/未做 APK |
| B8 | 五位角色八档同类排攻前排全灭后打空 | [同类排攻](hero-skill-target-and-condition-audit-20261122.md#b8-同类排攻) | 逐档 `101/106`、两段和致死对照，保留固定排与专用目标 |
| B9 | 九项条件被动在不满足血线、职业、排位等时仍生效 | [条件被动](hero-skill-target-and-condition-audit-20261122.md#b9-条件被动) | 真实突破档装配、逐击条件、动态队友/增益、普通终结技窗口及职业兼容路径 |
| B10 | 友方普通动作不触发两项回怒被动 | [友方动作回怒](hero-skill-target-and-condition-audit-20261122.md#b10-友方动作回怒) | 队友的普攻和普通终结技回 25/50 点怒气，`116` 同动作同步，敌方或天极不触发 |
| B11 | 两名初始英雄同队漏算羁绊，首战容错偏低 | [journey-starter-fetter-20261128.md](journey-starter-fetter-20261128.md) | R9 已在命运一服部署。空库首次 `201` 成功和结算已验证，首次点击回大厅仍待 APK 对照。 |
| B12 | 图鉴、非初始上阵及助阵羁绊漏算 | [hero-fetters-combat-20261128.md](hero-fetters-combat-20261128.md) | R10 属性、助阵校验已在命运一服部署。同场技能及 APK 待验。 |
| B13 | 圣器培养属性和上阵技能未进入战斗数据 | [artifact-combat-20261128.md](artifact-combat-20261128.md) | R11 的养成属性、羁绊和主动技 ID 已在命运一服部署。施放增补见 B17。 |
| B14 | 蜜雪儿前一关 20204 中途退出、需要重打 | [新手战斗调查](journey-starter-fetter-20261128.md#b14) | 隐藏 Bug，按用户要求暂缓。两场战报内容相同，已确认首次收到客户端强退并重打通过，触发点待客户端日志。 |
| B15 | 主线 4-1（40201）强退后丢失待结算战斗 | [journey-40201-force-exit-20261129.md](journey-40201-force-exit-20261129.md) | 已随 `main@f7e4e46` 部署命运一服。同连接保留原战报并由 `207` 结算，临时 TCP、备份复算和上线检查通过，客户端提前关场待实机定位。 |
| B16 | 主线 4-2（40202）首打在圣器气势引导后退场 | [待办](journey-40202-interruption-todo-20261129.md) | 引导 218002 已保存，同一连接强退后重打通关。两次战报内容一致，待设备堆栈确认关场入口。 |
| B17 | 圣器虽已上阵但战斗中没有实际施放 | [artifact-active-cast-20261128.md](artifact-active-cast-20261128.md) | R12 实现八件圣器的主动效果、两组气势、冷却及战报。临时 TCP 覆盖重登后施放、卸下及结算，部署与 APK 待验。 |
| B18 | 首充入口资源加载失败，其他包内 bundle 未登记 | [apk-bundle-manifest-coverage-20261202.md](apk-bundle-manifest-coverage-20261202.md) | 合包补齐 14 条清单遗漏，9,930 个包内 bundle 全登记，签名和依赖校验通过；真机保数据覆盖安装已验证，待冷缓存全验 |
| S02 | 按 ID 首位误判主动或被动 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s02-动作类型复盘) | 10,466 行原类型随包；梦魅和引导反例已修，专项 102/102；未部署/未做 APK |
| S03 | 离线表提取丢失整个技能数组 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s03-原引用丢失复盘) | 77 角色/333 NPC 原数组一致，按成员建引用，验证原分片；未改手工效果、未部署 |
| S04 | 星档等级只开槽却不换号 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s04-技能档位复盘) | 847 档逐项一致，影之菖蒲三路同号，专项 38/38；未部署/未做 APK |
| S05 | 未突破就获得天赋，已突破却不下发 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s05-突破被动复盘) | 77 人门槛、鼠鼠首轮 1→2 次，专项 80/80；六个同号效果缺证，未部署 |
| S06 | 专精首次突破漏发、升级后仍使用首档 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s06-专精档位复盘) | 380 档、660/659/1316 临时 TCP 与重开通过；8 个档效果缺证，未部署 |
| S07 | 稀有状态未加入自己的被动 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s07-稀有技能复盘) | 9 条被动独立装配，露奈尔回合末护盾回放；专项 45/45，未部署 |
| S08 | 661 异化成功但技能与战报未同步 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s08-异化技能复盘) | 68 个原 ID、真实事务、1316 缓存和重开通过；精确效果缺证，未部署 |
| S09 | 已异变仍不装配，战报永远未异变 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s09-异变技能复盘) | 两个原配置按所属角色匹配；两路战报和烛光之影护盾，专项 54/54，未部署 |
| S10 | 稀有状态错误替换普通主动、天极误扣怒气 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s10-天极技能复盘) | 18 人双槽，10 条按证据扣天极值、8 条未猜消耗；实际 PvP 与专项 100/100，未部署 |
| S11 | 精英注入敌人借玩家成长技能 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s11-精英注入敌阵复盘) | 六 NPC 与同 TID 对照通过；1871 项相关回归、临时 TCP 与独立启动通过，未部署 |
| S12a | 三消战报把所有角色动作发成棋盘技能 1 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12a-三消技能-id-复盘) | 156 组原配置、115001/115006 临时 TCP、升星和重开通过；不宣称效果复原，未部署 |
| S12b | 千千结 `2404040123` 执行了归属存疑的汐夜描述 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12b-千千结天极错属复盘) | 保留原引用，隔离破盾/月光与效果猜测；110/110，实际效果缺证，未部署 |
| S12c | 目录复制键误作原文案来源，漏报真错招及误报名称 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12c-文案审计来源复盘) | 162 分片/5655 原行、933 条引用按同号复审，3/3；未部署 |
| S12d | 狂暴玛丽恶性疗法被换成自身加伤 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12d-狂暴玛丽恶性疗法复盘) | 原名、目标、概率、层数、回合与战报 `11003` 通过，76/76；毒伤公式缺证，未部署 |
| S12e | 三个第五档技能被换成目标最大生命额外伤害 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12e-终结技暴击专精复盘) | 同次暴击、免费终结技和天极/普攻对照通过，125/125，未部署 |
| S12f | 糖果侦探伟大创造误加自身双暴 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12f-糖果侦探伟大创造复盘) | 只给己方后排暴伤，53/53，未部署 |
| S12g | 梦语预言梦境误加自身双暴 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12g-梦语预言梦境复盘) | 全体队友两回合暴伤减免，60/60，未部署 |
| S12h | 目录沿用别的专精键、TID、图标和显示名 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12h-原行元数据复盘) | 933 条同号引用的元数据及名称一致，37/37；不宣称效果复原 |
| S12i | 露奈尔普通主动继续走职业兜底 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12i-露奈尔猩红领域复盘) | 同号装配、前排魔法伤害和有上限的防御真伤；66/66，未部署 |
| S12j | 爱蜜莉迷情永久叠减伤、伪造固定真伤 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12j-爱蜜莉迷情复盘) | 前三回合 8% 减伤，第三回合末回血，停用固定真伤；55/55，未部署 |
| S12k | 鼠鼠埃文一锤定音误打前排并给护盾 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12k-鼠鼠埃文一锤定音复盘) | 同号三档后排伤害及本击增伤；81/81，未部署 |
| S12l | 兔兔瑞贝卡萝卜强袭用重击兜底，缺少削减伤 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12l-兔兔瑞贝卡普通主动复盘) | 同号三档、单体承伤对照和到期复原；82/82，未部署 |
| S12m | 普攻普遍走职业物理占位、110% 普攻不回天极 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12m-普攻同号单体规则复盘) | 75 个单体原 ID/类型/倍率，16 个加天极，2 个列攻未勾；99/99，未部署 |
| S12o | 绮梦·蜜雪儿潜能蕴养错误扣怒气 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12o-绮梦蜜雪儿潜能蕴养复盘) | 只随机扣 1 天极、每回合首次普通终结技；74/74，未部署 |
| S12p | 旧回归把 1 级队伍固定为 2-1 必胜 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12p-新号二章一关复验) | 保留真实单人败北，正常升级扣料、敌阵不变、胜再领奖；15/15，未部署 |
| S12q.1 | 吟游诗人无弦咏叹调仍走职业兼容 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q1-吟游诗人无弦咏叹调复盘) | 三档同号群伤、概率扣怒、怒气同步和 1316/PvP；67/67，未部署 |
| S12q.2 | 猎魔人暗黑榴弹炮仍走职业兼容 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q2-猎魔人暗黑榴弹炮复盘) | 两档同号后排物理伤、命中组概率扣怒及同步；79/79，未部署 |
| S12q.3 | 赏金猎人致命子弹不执行本击破防或增暴击 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q3-赏金猎人致命子弹复盘) | 三档同号前排伤害、本击破防/暴击、后续普攻对照；74/74，未部署 |
| S12q.4 | 灵刃艾莉锋刃之舞变成一次角色兜底攻击 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q4-灵刃艾莉锋刃之舞复盘) | 两档后排两段、只在该技增暴击、不转打前排；72/72，未部署 |
| S12q.5 | 梦语普通主动未按本技能治疗及给队友免伤/抗暴 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q5-梦语睡饱饱喽复盘) | 施法者上限、全队加成、到期伤害对照；78/78，未部署 |
| S12q.6 | 女仆格蕾丝饮茶先啦仍用职业倍率、无入场盾 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q6-女仆格蕾丝饮茶先啦复盘) | 两档范围/免伤、入场盾独立回放与到期、临时 TCP 201/207；107/107，未部署 |
| S12q.7 | 影之菖蒲杀意暴走使用最低血职业追击，无限瞬杀额外冒出 50% 伤害 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q7-影之菖蒲杀意暴走复盘) | 224/248% 首击、150% 追击、两次上限、合法异变才解上限；105/105，未部署 |
| S12q.8 | 爱心箭雨未按原两档群攻或提高本击暴击 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q8-爱心射手爱心箭雨复盘) | 75/83% 全体物理伤害、仅本击加 30% 暴击，含实际伤害及普攻对照；69/69，未部署 |
| S12q.9 | 撼地重拳同号出招但未群伤或概率削最终减伤 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q9-铁拳莫林撼地重拳复盘) | 两档全敌伤害、70% 判定、两回合弱化及复原；76/76，未部署 |
| S12q.10 | 群鸦风暴缺同号全体法伤与叠层削弱 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q10-黑鸦女爵群鸦风暴复盘) | 两排实际受击、敌方双削弱及第四次上限、普通/异化分开；91/91，未部署 |
| S12q.11 | 煦日之怜报普通 ID 但不治疗全队或增伤 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q11-咩咩医生煦日之怜复盘) | 三档治疗、施法者血量上限及最高攻击队友限层增伤；103/103，未部署 |
| S12q.12 | 生命之歌未用原单体治疗，旧回归把倍率钉死在 100% 以下 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q12-深海歌姬生命之歌复盘) | 两档治疗和精确 25% 门槛、封顶、HP 回放；99/99，未部署 |
| S12q.13 | 随机动作宣告目标和实际命中不一致 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q13-随机目标回放复盘) | 单次选择固定目标给 101/106/116，79/79；赫拉扣怒取值仍未证 |
| S12q.14 | 治愈泡泡普通档缺少独立治疗及驱散 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q14-啵啵水母治愈泡泡复盘) | 两档单疗和施法者生命封顶，固定同组移除一个减益，106/103；96/96，未部署 |
| S12q.15 | 公主驾到给薇尔本人回能被行动末尾清零覆盖 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q15-薇尔公主驾到回能复盘) | 先扣普通怒气，圣堂/非圣堂与自身同组治疗、回能和回放；96/96，未部署 |
| S12q.16 | 爱之抱抱缺同号效果，且普通回能未走比例修正 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q16-抱抱信使爱之抱抱复盘) | 三档实伤、扣怒与受击/普攻回能到期，实际 116；118/118，未部署 |
| S12q.17 | 影盾骑士怒火冲锋仍走职业兼容 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q17-影盾骑士怒火冲锋复盘) | 两档前排、逐目标防御上限、等额转移和到期；86/86，未部署 |
| S12q.18 | 辉光神女普通主动缺同号效果，原 `{0}` 脆弱未关联 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q18-辉光神女教宗圣礼复盘) | 两档魔伤、实际输出降低与到期、原特性描述；100/100，未部署 |
| S12q.19 | 流沙王子普通主动仍走职业兼容，缺封顶真伤与等额治疗 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q19-流沙王子聚沙成塔复盘) | 两档物伤、独立真伤、解码治疗和首击击杀反例；122/122，未部署 |
| S12q.20 | 狂暴玛丽噬骨之毒缺两档，终结技和专精毒伤不扣血 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q20-狂暴玛丽噬骨之毒复盘) | 同目标魔伤、回合初毒伤、施法者封顶、层数与解码回放；122/122，原服叠层边界待验 |
| S12q.21 | 伊比利斯启示降临仍走职业兼容，缺光之虚弱 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q21-伊比利斯启示降临复盘) | 前排 127% 物伤、永久削弱输出到十层、同号回放；115/115，未部署 |
| S12q.22 | 银爵艾伦缺同号普通终结技，惊惧不提高实际承伤 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q22-银爵艾伦四步将杀复盘) | 首击、后续承伤、3/6/6 层、到期、同号回放；116/116，专精另验 |
| S12q.23 | 罪欲夜影仍走职业兼容，缺普通终结技的鞭挞 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q23-罪欲夜影无情鞭挞复盘) | 同号群攻、单状态同步削输出和双暴、十层；116/116，未部署 |
| S12q.24 | 天启之子时间炸弹缺同号魔伤，也不扣圣裁血量 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q24-天启之子时间炸弹复盘) | 群伤、概率反例、两次回合初扣血、施法者封顶；129/129，含临时 TCP |
| S12q.25 | 龙之澜明月潮生缺原群伤和祈福，回合外怒气未同步 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q25-龙之澜明月潮生复盘) | 两次回合末回能、满怒截断和独立回放；106/106，原服首次应计回合待验 |
| S12q.26 | 圣棺裁决未按攻击选人，缺赎罪之棺的禁动、禁回能及削减免 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12q26-圣棺裁决圣棺之审判复盘) | 三选二、受影响和未受影响对照、实伤与怒气、到期；103/103，含临时 TCP |
| S12r.1 | 裸表无普攻可能被误判为实际 NPC 错技 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12r1-按真实遭遇核-npc-动作引用) | 842 单队关/4992 守方出场、4 引导 35 出场位；88/88，效果未验 |
| S12s.1 | 三消操作前按普通战斗发胜负，重试重写战报 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12s1-三消借普通胜负复盘) | 事务前拒 115001–115004，无新结算、扣料，旧 115006 可读；21/21，未部署 |
| S12t | 目录与 TCP 回归仍断言旧占位技能 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12t-技能变更后回归断言复盘) | 原 type 分档及按行动 ID 解码伤害、怒气、结算；85/85，未部署 |
| S12t.1 | 格蕾丝等四个角色的旧总数与异变伪追击断言复发 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12t1-旧目录数量与异变假追击复发复盘) | 逐人专项、同号战报及普通/异变追击对照；126/126，未部署 |
| S12u | 审计误把多段技能的段数当伤害百分比 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12u-多段伤害倍率审计复盘) | 两档逐段事件和百分号紧前数字回归；88/88，只改离线审计 |
| S12v | 连击或附带治疗给同一行动发多个伤害包，原客户端解析拒绝 | [角色技能纠错清单](hero-skill-corrections-20261119.md#s12v-同行动伤害包复盘) | 单行动单 `106`，保留有序 `harm_list` 和各血量快照；129/129，含临时 TCP，未部署 |
| N1 | 独立奖励数量溢出协议位宽、精灵珠 UID 精度丢失 | [reward-quantity-boundaries-20261117.md](reward-quantity-boundaries-20261117.md) | int32/uint32/int64 边界、事务回滚和下游长 UID 已修；多组专项与重开日志通过，最终全量见验收文档；未部署/未做 APK |
| N2 | 道具重试二进制回执和全量旧测试前置失效 | [item-receipt-and-audit-fixtures-20261117.md](item-receipt-and-audit-fixtures-20261117.md) | 回执递归恢复、合法业务日、真实公会状态和派发清单已修；`receipt-and-validation-after.log` 17/17；未部署/未做 APK |
| N3 | 代金券余额与管理页大整数精度 | [voucher-integer-precision-20261117.md](voucher-integer-precision-20261117.md) | BigInt 金额/张数、JSON 字符串边界、管理页格式化和全账本累计已修；`downstream-after.log` 37/37；未部署/未做 APK |
| PT1 | 通行证无经验可领取、领取后红线、新号继承进度 | [permit-day-exp-reddot-20261117.md](permit-day-exp-reddot-20261117.md) | 经验总式、空奖励领取位和新号全字段重置已修；专项 12/12、相关 35/35、fast 534 项 0 失败；已随 `main@20dc167` 部署且健康检查通过，APK 待用户验收 |
| D1 | 梦中小屋错误开放与每日登录活跃奖励提示已过期 | [dream-house-schedule-login-20261118.md](dream-house-schedule-login-20261118.md) | 新区第 8 天/老服第 29 天门禁、1085 当前代际过滤、ActFrame 50→90 窗口和 TaskType 1803 登录任务已修；合并后专项 72/72、全量 541 项中 539 通过/0 失败/2 跳过；已部署，客户端入口与领奖待用户验收 |
| S1 | SDK 启动辅助 IP 探测返回 HTTP 404 | [sdk-ip-discovery-404-20261118.md](sdk-ip-discovery-404-20261118.md) | 本机 GET 已返回 200；隔离 APK 请求仍发往外部地址并得 404，本次未阻断进服，不等同 E1 |
| S2 | 公网 APK 改址遗漏 DEX SDK 根地址 | [sdk-login-endpoints-20261204.md](sdk-login-endpoints-20261204.md) | `patch-sdk-endpoints-dex.mjs` 与 `build-sdk-endpoints-apk.ps1` 已合入主线；DEX `getOauth`/`getStatusUrl` 与签名基线校验补齐 |
| S3 | 私服 APK 改址未覆盖全量 DEX/资源/双 ABI 路由 | [apk-private-endpoint-coverage-20261205.md](apk-private-endpoint-coverage-20261205.md) | `patch-private-apk-java.mjs` / `stage-private-apk-config.mjs` / `build-private-http-apk.ps1` 与 `unityfs-byte-patch.mjs` `replaceTextAssets` 已合入主线 |
| S4 | 已有角色缺少账号密码登录入口且错密返回 401 报网络错误 | [sdk-existing-role-password-login-20261205.md](sdk-existing-role-password-login-20261205.md) | 新增 `sdk-password-login.mjs`（scrypt + 角色归属重核），`/user/login` 凭据拒绝改为 `200/1002` 空结果不签发会话；回归通过并上线命运一服 |
| M1 | 家园任务已领取仍显示可领，点击无反应 | [only-state-task-state-20261118.md](only-state-task-state-20261118.md) | `TaskType 1803 ONLY_STATE` 误用选人/计数条件；家园、宠物、神器三入口已修，含首次、重复和重开库断言；已部署，任务界面验收待用户重登 |
| G6 | 引导 205020 完成后不接 364070 | [guide-adventure-node-955-20261118.md](guide-adventure-node-955-20261118.md) | 隔离 APK 已复现；旅途地图未触发 364070，节点 955 由独立冒险笔记页面注册；后续未验收，未改业务 |
| G7 | 四柱后点击「轻轻触碰」引导停住 | [guide-light-touch-artifact-20261129.md](guide-light-touch-artifact-20261129.md) | 圣器实时回包补齐对象，已领的旧档重登恢复中间检查点；107/107，含临时 TCP 与线上备份副本，未部署、真机待验 |
| G8 | 新号不弹原版节奏选择，确认跳过不能迁移 | [tutorial-skip-popup-20261202.md](tutorial-skip-popup-20261202.md) | R15 原弹窗接入；组件与临时 TCP 通过，未部署或做 APK 验收 |
| T1 | 设备网络 `Restore` 在缺失 ADB reverse 时提前中断 | [local-device-restore-20261118.md](local-device-restore-20261118.md) | 反向端口清理改为先删后查的幂等处理；reverse 已清场景 Restore→Setup、五条 NAT、四条 reverse 和客户端启动均通过 |
| EL1 | 公网空服首个角色连接后立即断线 | [empty-realm-login-mask-20261118.md](empty-realm-login-mask-20261118.md) | `909103` 回包前功能服务接口缺失；空库首登及模块 3 遮罩纳入发布门禁，三服已部署，真机待重登 |
| LT1 | 主线 3-4 已领，重登仍亮可领红点 | [main-linear-task-relogin-20261118.md](main-linear-task-relogin-20261118.md) | 模块 90 登录首槽下发线性领取状态；重开库 TCP 与 35 项专项通过，重复无奖励；未部署、APK 待验收 |
| R3 | 抽到新英雄后小队不显示 | [recruit-squad-live-sync-20261118.md](recruit-squad-live-sync-20261118.md) | 601 首获与 614 合成都按本体 TID 发放，重复抽取仍转碎片；50 项专项通过，含同连接 601→209 和重登；未部署、APK 待验收 |
| ER1 | 空服首个账号建立前重启触发迁移唯一键冲突 | [empty-realm-restart-idempotent-20261121.md](empty-realm-restart-idempotent-20261121.md) | `empty-realm-v1` 改为幂等写入，空库连续两次打开后仍可首登；专项 7/7、部署测试 1/1、正式一服连续重启通过，APK 待验收 |
| L2 | 主服首次签发或重置后从服 SDK 登录失败 | [realm-reset-sdk-sessions-20261128.md](realm-reset-sdk-sessions-20261128.md) | 持续检查配置的会话来源，部署时使用稳定的外部账号标识 |
| L3 | systemd 启动中误报 `kill EPERM` | [realm-deploy-systemd-startup-20261128.md](realm-deploy-systemd-startup-20261128.md) | 等待同一 PID 写就绪文件，保留退出和超时检测 |
| A1 | 旧版七日指引活动缺行 | [first-week-goal-login-20261122.md](first-week-goal-login-20261122.md) | 旧补丁留在源码副本，后续正式回归见 [A4](first-week-goal-client-contract-20261129.md) |
| A2 | 通用任务、消消乐等历史新服版本同时开放 | [activity-opening-versions-20261128.md](activity-opening-versions-20261128.md) | R8 当期选择贯通登录、领奖、商品和定时器。前 90 天审计、临时 TCP 及命运一服部署通过，APK 待验收 |
| A3 | 低等级角色收到钻石储蓄罐活动，免费特权功能位与活动状态不一致 | [new-account-activity-popups-20261129.md](new-account-activity-popups-20261129.md) | 修复正式排期的角色门槛。储蓄罐角色 20 级且当期开放，免费特权从开服第 1 日可用。未部署，APK 弹出时机待确认。 |
| A4 | 新号七日指引显示 `{0}`、活动不可用 | [first-week-goal-client-contract-20261129.md](first-week-goal-client-contract-20261129.md) | 恢复当期模块 92 和在线入场，接通 1030、领奖、短位图及钻石礼包；89 项专项通过，已部署命运一服，APK 待验收 |
| A5 | 旧账号登录携带采集账号的委托、首领和活动数据 | [login-template-residue-20261130.md](login-template-residue-20261130.md) | 命运一服已处理六个模块（含首充），真实账本逐行一致，定向 80/80，APK 待验。 |
| GM1 | GM 页面空库读取、排期功能门槛、玩家查询和投递一致性 | [gm-operations-state-20261129.md](gm-operations-state-20261129.md) | 独立 HTTP/TCP 和 Chromium 通过，正式一服已部署，APK 待验收 |
| GM2 | 英雄数值发布时的属性缓存和同号技能效果 | [hero-number-publish-20261129.md](hero-number-publish-20261129.md) | 同连接属性与战报、持久化和回滚通过，正式一服已部署，APK 待验收 |
| CT1 | 主线第四章通关奖励（9005 / 12020001）无法领取与通用任务奖励丢失 | [chapter-common-task-claim-20261203.md](chapter-common-task-claim-20261203.md) | 修复 `passedChapterCount`/`chapterState`/`PASSED_SECTION_PROGRESS` 包含已通关末关，还原四组 CommonTask 字节码奖励（`12020001` 发 `2002×10`）；55/55 专项通过，部署后待 APK 验收 |
| AF1/DF1 | 圣器共鸣（37069）配置出错与钻石基金（532 / 93201 / 93202）买后全显示已领取 | [artifact-fetter-and-diamond-fund-20261204.md](artifact-fetter-and-diamond-fund-20261204.md) | `37069` 改为支持直接传 `Fetter.tid`；钻石基金购买与登录回填按日生成 `day_award` 并接入 `93201/93202` 领奖；专项回归通过，部署后待 APK 验收 |
| BF1 | 商城通行证、图鉴一键提升、七日指引英雄计数、团长装扮与热门阵容位图 | [batch-five-live-fixes-20261204.md](batch-five-live-fixes-20261204.md) | 补齐 `401600` 战令经验与虚红点清理、`645` 多星一步提升、七日指引 `progress_fun`、`82602-82604` 模块 110 装扮、`91402` 0-based 领取位图；专项通过，部署后待 APK 验收 |
| RA1 | 兔兔助手高级版点击“开始处理”显示配置出错 | [rabbit-assistant-config-error-20261206.md](rabbit-assistant-config-error-20261206.md) | 导出 `AssistantTable`，新增模块 `151` 与 `88901/88902/88903` 服务；7/7 临时 TCP 及 `check:command-dispatch` 通过，已部署一服、APK 待验收 |
| RK1 | 活动排行榜未上榜、`TypeConfig` 索引错位与世界 Boss `self_rank=0` | [activity-leaderboard-rules-20261206.md](activity-leaderboard-rules-20261206.md) | 修复 `config.type` 外键与 `max_rank=0` 截断，补齐冲榜/小游戏/烘焙小屋/大厅养成/公会红包榜同步与烘焙结算邮件；30/30 通过，已部署一服、APK 待验收 |
| SC1 | 妖灵祝福购买后不生效且可无限购买、收获作物后 105101 报错 | [spirit-bless-ones-reward-20261206.md](spirit-bless-ones-reward-20261206.md) | 接入 `Recharge.type=129`（`630041/630042`）上限校验、持久到期日、`flag=115` 推送与四项祝福效果；修复 `105101` 按 `OnesReward.tid` 领取及模块 `554` `BitBlock` 同步；90/90 与临时 TCP 通过，已部署一服、APK 待验收 |

| B19 | 夜璃技能未还原且天极角色天极值从未同步给客户端 | [yeli-skills-and-tianji-sync-20261206.md](yeli-skills-and-tianji-sync-20261206.md) | 接入 `FIGHT_ATTR.SOUL=69`（上限 3）`116` 同步与 `118 pb_fat_cf_hp`；还原夜璃后排终结技 `2504010113`、涂毒/同命归缚传导 `122`、噬世之宴与虚像蛇影闪避 `210`、超凡奥义/觉醒/潜伏专精；163/163 含临时 TCP `201` 通过，已随 B20 部署命运一服（PID `57178`），APK 真机待验收 |
| B20 | 全 77 位英雄按单角色单文件 1:1 还原技能实现 | [all-77-heroes-per-hero-skills-20261206.md](all-77-heroes-per-hero-skills-20261206.md) | 全部 77 位英雄拆为独立 `heroes/hero-<tid>.mjs`（958 技能/678 规则/562 处理器），`proprietary-rules.mjs` 去重并加专属覆盖全局守卫；普攻 77/77、普通终结技 76/77+梦魅 S02、元数据零差异；本地 795/795 及远端 77/77 冒烟通过，已上线命运一服（PID `57178`，保留线上助阵羁绊与爬塔分流），APK 真机待验收 |
| B21 | 战斗未按 1-6 交替出手且满天极点未立即施放天极技 | [turn-order-and-instant-tianji-20261206.md](turn-order-and-instant-tianji-20261206.md) | `compatibilitySpeed` 统一为 100，`buildTurnOrder` 同速层按 `firstTeam`（PVE 攻方/PvP 高战力方）1→6 交替并保留显式优先级状态；`flushFullTianji` 满 3 点立即先扣后放且不吞正常回合，17 名可用 UR 均默认 3 点（S12b `2404040123` 保持隔离）；860/860 及远端 77/77 冒烟通过，已部署命运一服（PID `107869`），APK 真机待验收 |
| B22 | 圣装槽位界面隐藏/显示为空且服务端漏算已穿戴圣装属性与战力 | [leader-equip-slots-open-and-attrs-20261206.md](leader-equip-slots-open-and-attrs-20261206.md) | `feature-service` 同步开放 `1319 (TID_FUN_LEADER_EQUIP)`、`gateway` 补 `extraForOpen(1319)`；加载 6 张 `LeaderEquipTable` 按 `LeaderEquipAttributeMgr` 1:1 接入 `1316`/`803`/`201` 与缓存键；穿戴/升级同步 `equip.level` 与强化字段 `intensify_level`；定向 87/87 含临时 TCP `909103→1316→98401→201→重登` 通过，随主线部署命运一服后待 APK 真机验收 |
| RA1 | 兔兔助手高级版点击“开始处理”显示配置出错 | [rabbit-assistant-config-error-20261206.md](rabbit-assistant-config-error-20261206.md) | 导出 `AssistantTable`，新增模块 `151` 与 `88901/88902/88903` 服务；7/7 临时 TCP 及 `check:command-dispatch` 通过，未部署、APK 待验收 |
| RK1 | 活动排行榜未上榜、`TypeConfig` 索引错位与世界 Boss `self_rank=0` | [activity-leaderboard-rules-20261206.md](activity-leaderboard-rules-20261206.md) | 修复 `config.type` 外键与 `max_rank=0` 截断，接入冲榜积分道具/扩展进度榜同步与世界 Boss 真实排名；24/24 通过，未部署、APK 待验收 |
| AS2 | 夜璃百抽兑换商店购买提示“仅显示商品不可操作” | [yeli-act-shop-shadow-20261206.md](yeli-act-shop-shadow-20261206.md) | 过滤被正式运行 ActShop 同 version 遮蔽的旧 companion（`182810` 不再遮蔽 `182811`），补齐 `104802/104803` 与模块 183 同步；临时 TCP 回归通过，待部署与 APK 验收 |
| SKH1 | 装扮图鉴团长点亮收集度不变 | [skin-handbook-captain-fashion-20261206.md](skin-handbook-captain-fashion-20261206.md) | 导出 `FashionTable` 评分，补齐 `76007/76008` 对模块 110 团长时装 (`point_role`) 的点亮、评分累加与模块 65 槽 1 同步；16/16 通过，待部署与 APK 验收 |
| HB1 | 天极/超凡图鉴庇护者解锁与圣器图鉴点亮提示配置出错 | [legend-bless-and-artifact-handbook-20261206.md](legend-bless-and-artifact-handbook-20261206.md) | `89802` 支持客户端 `[bookTid, blessHeroTid]` 且按 `IsCanBless` 仅验星级门槛；实现 `37073` 圣器图鉴点亮/升星与模块 50 持久化；21/21 通过，待部署与 APK 验收 |
| IB1 | 背包一键开启提示配置出错与全量道具支持审计 | [item-box-full-support-20261206.md](item-box-full-support-20261206.md) | 支持被剥离 `lib_range` 的随机池组与 `batch_use_num` 碎片合卡（含一键开启发原始余数 `70→扣60留10`）、`11200`/`401200` 英雄整卡箱及全部可计数道具族（Designated 63/63、Optional 344/344、Suit 8/8）；13/13 通过，已部署命运一服，APK 待验收 |
| SC2 | 妖灵庭院作物种植点击显示“已过期” | [spirit-courtyard-free-lands-20261206.md](spirit-courtyard-free-lands-20261206.md) | `spiritState` 按亲密度与普通/高级祝福自动补齐 `cost=0` 免费地块（2/4/8/12/16）而不解锁付费地块，兼容 `CropOutput.tid` 种植；43/43 通过，已部署命运一服，APK 待验收 |
| R4 | 冒险/精英/友情/限定招募 SSR 概率过高 | [recruit-original-rates-20261206.md](recruit-original-rates-20261206.md) | 按原版 `DrawTable.LibWeight[101/102/103/110]` 还原权重（冒险 2.07%、精英 4%、友情 2%、限定 4%）；38/38 通过，已部署命运一服，APK 待验收 |
| R5 | 设置自选冒险者完成选择显示“已达上限” | [recruit-wish-unlock-20261206.md](recruit-wish-unlock-20261206.md) | 精英招募 `lib=2` 心愿按 `FunOpen 1243`（`adventure>=30`）随池开放 SSR 槽 1/2、UR 槽 3 独立校 `elite>=100`（`419271000003`）；冒险招募 `lib=1` 改按 `adventure>=100` 与 `NormalDrawWishCell`（`955132601228/306289200002/955132601241`）并允许 `642` 提交全 3 槽；75/75（含临时 TCP）通过，已部署命运一服，APK 待验收 |
| R6 | 精英招募招募次数领奖进度没有增加 | [recruit-draw-achieve-20261206.md](recruit-draw-achieve-20261206.md) | 修正 `TID_COUNT_DRAW_ACHIEVE` 为 `76`（`75` 为全服招募 `TID_COUNT_SERVER_HERO_DRAW`），模块 21 槽 49 与 `2000` 实时推送均按 `id = String(lib)` 同步并在 `909103` 自动回填存量抽数；`662` 改按 `lib=2` 抽数校验并修复 `Core.BitBlock` 0-based 偏移（`libTid % 1000`）；64/64 组件 + 2/2 临时 TCP 通过，待上线命运一服与 APK 验收 |
| RF1 | 个性化进去就点不动、全部空白并显示“头像名称呀呀呀” | [personalization-figure-crash-20261206.md](personalization-figure-crash-20261206.md) | 剥离并禁止写入 `tid=0` 的 `title_info`/`new_chat_bubble`（修复 `GetFigureDue→ShowTitleByTid(0)` 崩溃并在读/登层自愈线上旧档）；`1304` 完整支持 `[figureType,tid,isUnload]` 四类佩戴/卸下，修正 `stable_bubble_info` 偏移 `4000`，移除 `1304/1308/1309/1310/1315` 误报 `FunOpen 1051` 门禁；专项与临时 TCP 回归通过，待合并部署与 APK 验收 |
| T2 | 主线线性任务（第五章奖励等）/日常任务配置出错与公主历练空白 | [task-progress-and-princess-trial-20261206.md](task-progress-and-princess-trial-20261206.md) | 按 `MethodTable.DynamicArgs` 补齐 `currentTaskProgress` 全量 `progress_type=0/1/2/3` 及 `437`/`1803`/`148-154`/`54`/`162`/`163`/`175`/`185`/`187`/`240`/`241`/`257`/`279`/`321`/`329`（全 536 条 LinearTask 及全部 Daily/Weekly/MainTask 零未实现报错）；修复 `GrowthTarget` (`18003` 公主历练) 与 `GrowthRoad` (`17001`) 写入模块 92 `act_parallel_list` 及 `% 1000`/`% 100` 位图；63/63（含临时 TCP）及 `check:command-dispatch` 通过，已合入 `origin/main` 并部署命运一服，APK 真机待验收 |
| EN3 | 使用面包（505）显示参数出错 | [bread-energy-exchange-20261206.md](bread-energy-exchange-20261206.md) | `505` 支持客户端二元 ETF `[energyTid, count]`（如 `[100012900, 2]`）批量消耗面包 `122702` 并按 `EnergyRes.GetEnergyMaxUseNum` 仅受 `EnergyConst.max`（`3000`）上限约束；10/10 + TCP 通过，已合入 `origin/main` 并部署命运一服，APK 真机待验收 |
| TD1 | 千抽好礼（104501/104502）十连抽仅返 1 卡、阵营互相覆盖且未同步模块 551 | [thousand-draw-ten-pull-20261206.md](thousand-draw-ten-pull-20261206.md) | 统一单角色状态（`version=0`）并放行全部 4 阵营（`1..4`）；`104501` 按 `tid=camp*1000+round` 从 `one/two/three_draw_lib` 生成完整 10 张卡并保留全阵营 `type_info_list`；`104502` 校验 4 阵营抽完与爬塔 `tower_layer` 后发奖推进 `round+1` 并清空 `pending`；同步登录模块 `551`；57/57 + 3/3 临时 TCP 与 `check:command-dispatch` 通过，待上线命运一服与 APK 验收 |
| PT2 | 通行证领取后消失仅剩冒险招募协定且可领取红点消不掉 | [permit-period-discard-reddot-20261206.md](permit-period-discard-reddot-20261206.md) | 修复 `permit-service` 按 `PermitUtil.AnalysisPermitLevelTid` 过滤 `period` 与 `tid % 100` 校验（根治 60 经验误领 0–3 期 46 档），普通领奖省略 `pb_permit_receive_back.permit` 防 `is_discard=true` 当场删页卡红点；修复 `wallet-service` 错调 `permits.prunePhantomPermits?.()` 使 `2201/7106` 真实清理，并幂等自愈受损 `1101/2501` 等级位；83/83 含临时 TCP 通过，已合入主线并部署命运一服，APK 待验收 |
| WH1 | 福利入口常亮红点但点进去无可领取内容 | [welfare-week-hunt-reddot-20261206.md](welfare-week-hunt-reddot-20261206.md) | 将模块 `533`（`pb_week_hunt`）纳入 `CAPTURED_PLAYER_MODULES` 并支持识别 `protobufjs` 重编捕获载荷以清理角色 1/2 过期模板残留（`start_day=20745`），`week-hunt-service` `ensureLoginState` 过滤已过期 `cur_versions` 防隐藏页签卡亮福利红点（`10556`）；50/50 含临时 TCP 及 `check:command-dispatch` 通过，待部署命运一服与 APK 验收 |
| FH1 | 勇闯名人堂点击没有反应 | [fame-hall-entrance-click-20261206.md](fame-hall-entrance-click-20261206.md) | 恢复 `1105`（`TID_RED_CLIFF`）原版 `955132601105` 新老服双分支条件（新服开服第 4 天起开放，不再误绑 `1218` 32 级），`91101–91111` 命令门禁对齐 `1105`，登录与变更同步模块 `161`；39/39（含临时 TCP）及 `check:command-dispatch` 通过，已部署命运一服，APK 待验收 |
| SR1 | 招募冲榜 53036 领取配置出错与招募冲榜（rank 269）未上榜 | [sprint-tasks-and-recruit-rank-20261206.md](sprint-tasks-and-recruit-rank-20261206.md) | `sprint-service` 补齐全部 `SprintRankTask` `progress_fun`（含 `469` 限时超凡招募与 `428–468` 英雄/魔灵/精灵/专武升星升品）；`rank-service` 按 `SprintUseItemAddScore` 权重及 `hundred_draw_act_state` 同步写入 `rank_id=269`；专项及 rank 回归通过，已部署命运一服，APK 待验收 |
| MS1 | 7-10 通关及每次重登弹出“配置出错了”（神秘商店 `91501`） | [mystery-shop-auto-refresh-20261206.md](mystery-shop-auto-refresh-20261206.md) | 移出 `R1_FAIL_CLOSED_COMMAND_REASONS`，在 `mystery-shop-service` 实现 `91501` 自动刷新（东八区 05:00 周期、同日幂等、写回模块 `162`）与 `91502` 手动刷新（5 档阶梯扣钻与上限），修正 `91503` 按 `MysteryShopMgr.GetItemPrice` 1-based `discount_price[discount_idx - 1]` 扣费；29/29 含临时 TCP 与 `check:command-dispatch` 通过，已上线命运一服，APK 待验收 |
| SH2 | 刚开神秘商店显示有面包补领，点击补领报“仅显示物品不可操作” | [shop-history-buyback-window-20261206.md](shop-history-buyback-window-20261206.md) | `shop-service` 新增 `buyBackHistory` 统一口径，将 `1202/1206` 的 `items_history_bought` 严格过滤为 `buy_history_item` 且 `today - buy_history_turn * 86400 <= day < today`，禁止将当日 `day === today` 购买记录下发为历史补领；回归与 `check:command-dispatch` 通过，已上线命运一服，APK 待验收 |
| RR1 | 团长评级战力达标任务无法领奖、等级奖领完红点不消 | [role-rank-award-bitblock-20261206.md](role-rank-award-bitblock-20261206.md) | 修正 `1313` 位号为客户端 `RoleFigureMgr.GetRankAwardIsGot` 公式 `rank*2`/`rank*2+1`、持久化到 `figure_simple_info.rank_award_bin`（字段 10）并无损迁移旧档错位；`currentPower` 融合实时 `lineupPower` 避免未调 `1314` 时战力为 0；回归与 `check:command-dispatch` 通过，待部署命运一服与 APK 验收 |
| ST1 | 星魂圣殿开始挑战显示“配置出错” | [soul-trial-battle-and-module141-20261206.md](soul-trial-battle-and-module141-20261206.md) | 提取 4000 场 `SoulTrialFightTable`（`Fight.171..174`/`Team.171..178`/`Fighter.17`），新增 `soul-trial-battle.mjs` 接入 `201/207`（`type=71`、`pb_soul_trial_fight_rsp`、每 4 关宝箱与跨日次数恢复）并在 `909103` 同步模块 `141` 双槽；17/17 含临时 TCP 与 `check:command-dispatch` 通过，待部署命运一服与 APK 验收 |
| EM1 | 噩梦之旅（EliteMission）开始挑战显示“配置出错” | [elite-mission-fight-tables-20261206.md](elite-mission-fight-tables-20261206.md) | 从原版 `FightTable` 分片提取全部 4,675 场战斗（4,585 关 + 90 Boss / 15,025 队 / 900 覆盖）至 `EliteMissionFightTable.data.json.gz` 并接入默认 `elite-mission-battle`；补齐 `MULTI_FIGHT_ORDER` 多队/多波战斗（`team_count=atk*100+def`）、`STM_TYPE_SYNC (1)` 同步结算、Boss 末关门槛与原始 `Core.BitBlock`；74/74（含临时 TCP）及 `check:command-dispatch` 通过，已合入主线并部署命运一服，APK 待验收 |
| GC1 | 创建公会点击无反应 | [guild-create-module24-sundry-20261206.md](guild-create-module24-sundry-20261206.md) | `guild-roster-service` 登录模块 `24`（`pb_res_guild_login`）补齐非空 `sundry`（`day_refresh_stamp`）、`guild_active` 与 `guild_box_receive`，修复 `GuildMgr.ReqCreateGuild` 访问 `guildData.sundry.can_create_stamp` 报 nil 异常；`21001` 补齐 `GuildTable.Param[1]` 800 钻扣除及回包 `res`/`sundry`；37/37 含临时 TCP 与 `check:command-dispatch` 通过，待部署命运一服与 APK 验收 |
| INT1 | 船舱战力暴涨点击后显示“配置出错”（情报 `701/702`） | [intelli-cabin-unlock-and-batch-20261206.md](intelli-cabin-unlock-and-batch-20261206.md) | 按 `MethodScript.lua`（`id * 2`）恢复 `389242300001..8 → Method 168 CampsiteMgr.CampsiteHeroCMoreThan(type, 3)`，移出 R1 fail-closed 并新增 `intelli-service.mjs` 实现 `701` 增量解锁、`702` 开始/2h 领奖及模块 `27` 东八区 05:00 跨日刷新；27/27 含临时 TCP 与 `check:command-dispatch` 通过，待部署命运一服与 APK 验收 |

验收级别定义见 `docs/07-private-server-feature-execution-plan.md`。活动修复逐项勾选见 `docs/08-activity-fix-checklist.md`。**2026-11-18 E1 在本机 `main@eb1e8ce` 加本轮修复的工作树部署并复验进服；D1/M1 具体玩法界面未在本轮验收。**

## 2026-10-30 海岛垂钓岛屿解锁

- 用户进入海岛垂钓后点击岛屿，真实请求为 110305 `req_fishing_act_unlock_map`，旧服务固定返回 code 5。
- 新增活动版本到岛屿版本的校验、积分等级判定、首解锁奖励、SQLite 幂等存档和完整 `pb_fishing_act_data_res` 回包。
- 组件测试与临时 TCP 通过，APK/视觉验收待部署后由用户执行。
- 包括 1074011 地图 601 在内，已用两组版本映射验证；详见 [fishing-act.md](fishing-act.md)。
