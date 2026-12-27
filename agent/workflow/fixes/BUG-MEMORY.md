# Bug 记忆与防复发清单

- [SC3 / ET1](spirit-entrust-dup-and-daily-role-exp-20261227.md) 妖灵庭院 `generateSpiritEntrusts` 抽取 `EntrustOrderLib` 必须无放回按 `tid`/`fruit` 去重（并在 `spiritState` 幂等修复存量未完成重复 `lib`），严禁单委托出现重复果实导致客户端逐格判够而服务端合并扣倍报 `301`（`{0}不足`）；日常任务 `9000/9006` 须按 `DailyTask.is_award_role_exp === true` 与 `RoleTable.LvExpProduce[level].single_task_exp` 发放团长经验 `1140000`（`game-tables.mjs` 导出 `RoleLvExpProduce`），严禁只发 `task.award` 漏发团长经验。
- [GR2](growth-road-login-20261227.md) 17001 检查未解锁 1035 的首次 909103 模块 92 并行组、暂停列表和第 1 期，覆盖 69002 后重登。
- [CE1](charge-opening-energy-20261227.md) 120001026 入场加 600 封顶 1000，核查 201、PvP 双侧、NPC 属性 67 和首招。

- [SP1](retire-sp-qianqianjie-20261227.md) 千千结按 ID 区分。禁用 4040401、24400404、活动 77051 及配套链路。保留 5040301、25500304 和活动版本 73/81，核查 614、1316、主线、PvP、图鉴和全开模式。

- [HP2](hero-action-visuals-20261227.md) 201 核查 AbilityShow 双方配置及 AbilityShowConfig 帧，覆盖 type 4 替换槽、羁绊、独立追击和反击。每个 106 只属于一个已开启的 101，重复目标逐击保留，附加真伤挂到对应主击。同步跑 77 人回放和 NPC 反例。

- [HP1](hero-position-battle-20261227.md) 普通升星看名称节点实际脚本和定位引用。4030501 检查 2/3/6/10 星的 101、106，溅射目标与主伤害分开。103 按两队实际层差检查增减、刷新、死亡，区分被动展示窗口和出手。

- [CW2](opening-combinations-20261227.md) 201 开场羁绊须按队伍和角色对去重，核查 921018、921030 的全体伤害、燃烧归属、回合数及主线/PvP 编码，不能只查 CombinationShow。

- [CW1](starter-combination-wish-jackpot-20261227.md) 201 仅瑞贝卡终结技由存活埃文协战，校验动画表与全体目标。91701/91704 模块 165 头奖清剩余格，保底、自选与跨轮消费次数分别校验，补发须匹配原抽取并防重。


更新时间：2026-12-27（Asia/Singapore）

- [BOT1 / BOT2](bot-progression-and-schemas-20261227.md) `bot-client.mjs` 必须读取 `pb_s2c.err.err`（`pb_net_err` 对象，禁止 `Number(response.err)` 产生 `NaN` 吞错）、重连清空帧队列并解码登录模块 `3`（`res_fun_open_login`）得到 `openFeatures`；`1301` 中文改名必须传 `binary(Buffer.from(name, 'utf8'))`（严禁传裸 JS 字符串触发 Erlang Latin-1 乱码）；`bot-gates.mjs` 统一门控公会 `1053`（`Lv.27`）、装备 `1059`（`Lv.24`）、竞技场 `1040`（`Lv.20`）、日常 `1049`（`Lv.18`）、勇士之塔 `1056`（`Lv.15` + 3-3）、好友 `1012` / 商店 207 `1227`（3-3）与心愿单 `1243/1228`；`bot-persona.mjs` 负责四维画像、权重消费与流派布阵。

- [RK5](pvp-rank-unparticipated-entry-20261227.md) `rank-service.mjs` 同步 `tournament_role` 与 `hunter_arena_state` 积分至 `rank_entries`（`95/101/178/194`、`ARENA`、`HUNTER_ARENA_*`）时，必须校验 `fight_times > 0 || win_times > 0 || last_join_season > 0`，严禁将登录初始化的默认 100 底分直接入榜并在未解锁挑战时把玩家排成第一；未参与角色的历史行须在 `synchronizeInTransaction` 中清理。

- [CS1](count-statistics-push-etf-tuple-20261227.md) 全服 `type: 2000`（`rev_count_statistics_change`）推送在客户端 `Cmd.s2c` 中无直接 protobuf schema，原服抓包外层为单个 **6 字节头 ETF Binary**（`wrapEtfBinary(codec.pack('pb_count_statics_send_list', ...))`，`0x83 0x6d <len32>`）；严禁发裸 protobuf（报 `invalid version`），也严禁包成 10 字节 2-tuple `{PB, 0}`（`interfaces.json` 的 2 字段实为 `OtpErlangBinary` 的 `{value, bits:8}`），所有测试须断言 `0x83 0x6d` 并由 `decodeEtf` 还原单 binary。
- [R8](recruit-wish-conflict-no-config-error-20261227.md) 招募心愿单 `642`/`657`（`recruit-service.mjs:chooseWish`）遇到额外心愿与普通心愿英雄/槽位冲突时，不保存冲突、直接返回当前未修改的 `pb_hero_recruit`，禁止抛 `errCode: 5` 让客户端弹“配置出错”。
- [PT5 / R7](permit-chapter-exp-and-normal-wish-funopen-20261227.md) `PermitBase.exp_item=10`（如 `501` 菖蒲升星、`2901`、`5101`）是 `MethodTable.DynamicArgs[10]`（已通关主线章节数）而非资源表道具，必须走 `passedChapterCount` 计算经验；解锁依赖 `GetNormalDrawCount` 的客户端功能（`FunOpen 1243` ≥30 抽、`1228` ≥100 抽）必须同时在 `fun-open-rules.json`/`feature-service.mjs` 与 `601` 后 `reconcileModel` 写入模块 `3` 位图，不能只修 `642` 命令校验，否则新号抽超 100 次会因 `FunOpen 1228` 未开而显示“再招募-1次解锁”。
- [PT4](permit-dynamic-open-and-lifecycle-20261227.md) 标准通行证模块 `38` 由 `permit-service.synchronizeOpenPermits` 按原表 `PermitCycle`（`func_open`、`fix_by_server_open+fix_day`、`cycle_type`）、`PermitType.show_open_limit_type` 前置完结及 `relation_act` 活动运行窗口动态准时开放；不得提前注入未到服龄/未开活动/前置未完结通行证（防止 `PT2` 虚红点复发），不得自动注入 `func_open=0` 的同类兄弟选择变体（交由 `35011` 切换），且 `35008/35009/35010/35011` 由 `gateway.mjs` 直接路由（不再挂在 `benefit-commerce-service` 拒绝表）。

- [PT3](permit-single-level-claim-20261227.md) 标准通行证单档领奖 `35001`（`req_permit_receive_free`）与 `35002`（`req_permit_receive_pay`）的真实客户端发送 14 字节二元 ETF 列表 `[permitId, level]`（而非 `35005` 一键领的单元素 `[permitId]`）；`gateway.mjs` 不得直接 `Number(await etfArgument(...))`，须解析 `[permitId, level]` 并将 `level` 透传给 `permit-service.mjs` 按单档精准领取。

- [A6](first-week-goal-online-push-20261227.md) `mission.progress` 在同连接通关 `30203` 并推送 `7201`（`FunOpen 1030` 七日指引）后，客户端不会再发 `7000 → 53001`，必须同步通过 `firstWeekGoal.onlineEnterPush()` 推送 `3301`（`pb_act_state_change_back`，携带 `46003` 与 `module_enter_data: pb_first_week_goal`），否则客户端内存缺少活动版本导致界面全显空 `{0}`；TCP 回归必须走真实 `201 → 207` 通关，严禁仅靠手工写库 + 手工 `7000/53001` 代替。

- [B19](npc-same-id-ultimate-michelle-20261227.md) `buildNpcSkillLoadout` 除按 `B4` 装配同号普攻外，必须同时从 `skill-database.json` 按精确同号加载非天极、`type === 'Ultimate'`、`status === 'Executable'` 且非 `metadata fallback` 的主动终结技（如 Boss 蜜雪儿 `3030500` 的 `2303050113` 寒霜风暴 `all-enemies`，全表覆盖 106 个英雄模板 NPC），否则 `resolveActionSkill` 返回 `null` 会退回单体兜底，导致全屏/排/列大招全部只打单体；未入目录的杂兵主动技仍保持不虚构。

- [G9](tutorial-skip-rewards-and-leveling-20261227.md) 新手跳过 `112`（`VeteranConst[2]`「直入主题」至 `20204`、`VeteranConst[1]`「跳过新手」至 `40210`）推进 `mission_id` 后玩家无法再重打已跨越关卡，因此不能只发 `GuideAward` 英雄本体而丢弃 `MissionTable.Section` 首通奖励（金币 `201500`、冒险者经验 `101800` 等），否则 4 英雄 1 级（战力 `676 < 872`）在 2-5 直接卡关；`tutorial-skip-service` 须同事务补发已跨越主线首通奖励并写 `mission_first_clear` 账本、按 `GuideTable.Step` `106008`/`110008` 将 `1020601`/`2020601` 编入阵容、按 `HeroTable.UpLevel` 从所获 `101800` 支付升级前 4 格（短档 Lv 5 余 `930`、长档 Lv 10 余 `9,370`），并通过 `role-service.ensureLoginState` 对存量已跳过角色幂等回填；回归须校验重登后模块 `5`/`9`/`10` 与首战 `20205` 胜利（`result === 1`）。

- [WT1](daily-task-weekly-vitality-20261226.md) 日常任务活跃度同时驱动 `CountStatistics` 槽 `29` 的两个维度：`id=1`（`TaskType 4701` 日活跃与 `4702` `WeeklyTask` 特权周活跃度）与 `id=2`（`TaskType 14301` / `105702` 活动累计活跃）。`every-task-service` 在 `9000/9006` 领奖时必须同时写入两个维度并在单条 `2000` 推送中携带 `expand_id_list: [1, 2]`，`ensureLoginState` 须幂等从存量 `id=2` 回填缺失的 `id=1`，`WeeklyTask 4702` 须按本周 `count_list` 累加校验；严禁测试只靠手工 `setStatistics` 跳过日常领取到周任务的真实统计闭环。

- [GE2/GA2/FS2/SR2/W8](remaining-20261226.md)：75001 玩家类型为 0，不是装饰 1；拍卖 res_tid 用 Lib，实发另取资源。钓鱼、冲榜结算先冻期内榜再按角色幂等发信，重试只读冻结结果；钓鱼上榜手领奖不可重复附送。补买验证 108、172、9132 目标日，165 按实际付款日去重，跨 14 天不清已领位。

- [MB1](mission-boss-dragon-bounty-20261224.md) 恶龙悬赏（主线 Boss `MissionTable.Boss` `1..10`）走 `201` `pb_fight_request{fight_tid: 100101..101001, req: mission_fight_req{boss_tid: 1..10, mission_id: 0}}`：`mission-fight-service.mjs` 的 `missionRequest()` 不得仅要求 `missionId > 0` 而拒掉 `boss_tid > 0`，结算须返回 `mission_to_client{mission, is_boss: true, boss_tid, boss_pass_item, res}` 并写 `mission_boss_clear`/`mission_boss_award` 与原始 `rawBitBlock` 的 `pb_mission.boss_bin`（同时支持 `stm_type=0` 异步与 `stm_type=1` 同步）；缺失 `Fight.10` 分片时按 `show_style` + `recommend_power * 0.0975` 校准 `HeroTableNpcAttr`，不可直接按 `recommend_power` 1:1 匹配单 Boss 战力。

- [LT3/G24/DP5/M24](login-task-guild-20261224.md)：重登主线必须先验证 140 单 binary，再验 90 首槽；公会 24 的 func_data 第 1/8/13 项和独立模块分别验，远征 11 阶段合计七日。回廊 104702 空列表首战前要同步 10301 战力；邮件 UPDATE 同样须保护连接上次大 rowid，不能只保护 INSERT。

- [RA4](arena-contest-signup-post-finals-20261223.md) 竞技场大赛 `ArenaContestTable.State` 仅覆盖 `0..75600`（`00:00–21:00`），`21:00–24:00` 赛后休赛期 `is_act_running=false` 必须同步开放 `signUpOpen=true`（仅 `12:30–21:00` 进行中拒 `309`），否则兔兔助手在 21:00 后发 `83303` 会弹“仅显示物品不可操作”中断；`83303` 回包须为 `pb_arena_contest_role` 且换期保留累计 `sign_up_num`。

- [LT2](linear-task-guild-join-20261223.md) `pb_res_guild_login`（模块 `24`）的公会 ID 字段为驼峰 `guildId`（及 `guild.id`），不是 `guild_info.guild_id`/`guild_id`；`task-service.mjs` 的 `guildJoinedProgress`（`progress_fun=54`，如主线 `10061`）必须读取 `guildId`/`guild.id`，且模块 `164` 双槽 `[pb_world_boss_server, pb_world_boss_person]` 的个人伤害回退须读槽 `1`。

- [GE2 / DP2](explore-corridor-entry-20261223.md) 点挑战先查 `FightMgr.Start` 和 `Settlement`。回廊用 `201` 内嵌 `pb_destiny_pve_fight_req`，龙息怪物和建筑用 ETF 节点号。回归须解码 `207.stm_data`，重发不重扣，首通阵容随首次胜利保存。继承系数按敌队序号核对。客户端时间修补须在双 ABI 实际 bundle 和签名包内验证。

- [GE1 / DP1](guild-explore-destiny-20261223.md) `75001` 尾号 14 按 `pb_guild_explore_enter_pre_back` 解码，尾号 10 按 `pb_guild_explore_enter_map_back` 解码。模块 24 第四项与 24045 同步，前置图私有节点由客户端从 `func_data` 创建。`181028..181030` 复用期号时按起始秒隔离存档，验证 `104701` 编码失败回滚、冷却和 `104702` 首通。网关变动后重建 dispatch audit，原客户端宝物表需单独核验。

用户 2026-11-16 持久规则：**每个修过的 bug 都要记进持久记忆，之后不允许再犯同类错误。** 本文件是修复入口和防复发清单；逐项证据仍写在 `agent/workflow/fixes/` 下的单独文档里。

## 每次修复的必做流程

1. **开工前**：先读本清单和 `agent/workflow/fixes/README.md`，按症状、命令号、模块号、活动 ID 搜索 `rg -n "关键词" agent/workflow/fixes docs`。已有结论优先复用证据；不能凭印象否定旧结论。
2. **定位时**：用真实证据确认触发路径（`events.jsonl`、抓包、客户端 Lua/表资产、只读数据库），记录请求 type、seq、时间和旧响应。禁止只按命令名或旧文档猜行为。
3. **修复时**：同类问题要一次性审计全部调用点，不只修用户当前点到的入口。
4. **完成后**：在 `agent/workflow/fixes/` 新建或更新记录，按 [TEMPLATE.md](TEMPLATE.md) 至少写清：
   - 现象与触发（用户操作、请求 type/seq、时间）
   - 证据路径（日志、抓包、Lua/表资产、数据库只读核对）
   - 根因（具体到代码行、字段或时序，不写“配置问题”这类空话）
   - 修复内容与影响范围
   - 验证等级：组件、临时 TCP、部署、APK 真机，分别写明
   - 防复发措施：新增的测试、断言、校验或不变量
   - 未验证项和已知边界
5. **同步索引**：更新 `agent/workflow/fixes/README.md` 表格；若产生新的错误类别，追加到本文件“防复发清单”。
6. **复发处理**：同一根因第二次出现时，先写复发复盘（为什么上一条记录和测试没拦住），补上能抓住它的测试或断言，再改代码。禁止只改代码不补记忆。

**没有记录、没有索引、没有防复发措施的修复，视为未完成。**

## 防复发清单

### 1. 客户端数据契约

- 登录模块编号按客户端 `ModuleTable` 查证：星火是模块 107，不是 100；模块号写错时客户端读到空字节并显示未激活。[destiny-star-regression-handoff.md](destiny-star-regression-handoff.md)
- 模块 92、183 的 `module_login_data` 必须用 `0x836d + uint32BE length + protobuf` 包装，客户端会再执行 `Codec.DecodeErl`；写入裸 protobuf 会导致活动空白或静默失败。[hundred-draw-spirit-star-20261111.md](hundred-draw-spirit-star-20261111.md)
- 七日指引模块 92 的首周活动要按同一角色和当期版本初始化。新号通关后同连接走 `7000→53001`，重登核 `909103` 模块 92；`53001` 的进入/退出分别核裸 `pb_first_week_goal` 和 `pb_first_week_goal_back`。客户端 `67005`、`67004` 的双参数和 `taskTid % 1000`、`dayTid % 100` 领取位须端到端验证。钻石礼包限购从实际订单重建，`16005` 回执核 flag 38。发布候选必须跑该 TCP 回归，避免本地补丁未合入而再次缺失。 [A4](first-week-goal-client-contract-20261129.md)
- 线性首充模块 547 新号置空。通关 30203 开启 1413 时，7201 与 7000 都应携带 flag 1413 的 `pb_line_first_recharge`，重登应一致。测试覆盖结算时未升级、模板时间早于创角、真实到期后重登不续期、已成交订单和领取位保留。 [W8](line-first-recharge-entrance-20261129.md)
- 排查模板污染时同时检查 SQLite 和解码后的登录回包。只清理有字段证据且完整匹配模板的模块，保留容器和不同于模板的已玩存档。福利抽奖 546 和妖灵庭院 553 从权威 SQLite 状态生成，定向测试同时覆盖新号、旧快照和已有玩家进度；凡会被 `ensureLoginState()` 解包再 `pack` 的捕获模块（如模块 `533` `pb_week_hunt`，过期 `start_day=20745` 会使隐藏的周周探宝页签在 `WeekHuntRedDotMgr.OnLogin` 常亮福利入口 `10556` 红点），`repairCapturedLoginModules` 必须同时比对原始与规范化重编模板载荷，且 `week-hunt-service` 须从 `cur_versions` 过滤过期期数。 [A5](login-template-residue-20261130.md)、[WH1](welfare-week-hunt-reddot-20261206.md)
- 资源发放的 `pb_res_change` 要带完整 `pb_res_obj` 的 `new_bin`，否则服务端已扣款发券，客户端券对象仍不刷新。[recruit-purchase-ticket-sync.md](recruit-purchase-ticket-sync.md)
- 圣器奖励的 `pb_res_change.new_bin` 需要能解出与模块 50 一致的 `pb_artifact`，用新号同连接的首次 `8001` 和其他圣器奖励入口覆盖。四柱引导恢复须同时核实 Award 11 账本、领取位和圣器存档，重登只补中间键 `206002`。唯一圣器发放必须固定 `pb_artifact.num = 1`，多余拷贝按 `Artifact.chip × Chip.need_num` 转碎片，不能写出 `num > 1` 导致上阵未解锁。[G7](guide-light-touch-artifact-20261129.md)、[W9](permanent-raffle-artifact-welcome-20261203.md)
- 永久卡购买（`490001/490002/490003`）必须同步 `extra_ret_list` 的 `flag: 22`（`pb_permanent_card`）并写模块 62；`87301` 须兼容客户端传入单个 `cardTid`；`RegularGift` 终身限购礼包（`refresh_type` 为 `0/4/6`，如迎新礼包 `type: 25`）必须下发未来 `refresh_time > at`，禁止下发 `0` 导致客户端将已售罄商品判为已刷新。[W9](permanent-raffle-artifact-welcome-20261203.md)
- `hero_draw_back` 的 `res.changes` 不得对多抽结果调用 `mergeResourceChanges`（如 `draw_lib=23` 来九波），必须保留每抽独立 `pb_res_change` 供客户端多连奖励弹窗渲染；`16005`/`16004` 解析 `extra_param` 必须同时兼容裸整数、单元素数组 `"[actId]"` 以及原生 `16004` 设备元数据双元包裹 `[{meta}, actId]` / `[{meta}, [actId]]`；多代同库百抽活动（如 `20001` 与 `1102002` 共享 `star_task_lib=101`）并行时，`assertGiftAvailable` 不得盲目取最小 `actId` 导致已达标的新场次误报 `311`（客户端显示“已过期”）；活动升星礼包（百抽 `type 141 / flag 135` 下发 `pb_hundred_draw_act_data`、`UpStarGift` `type 54 / flag 54` 下发 `pb_time_limit_up_star`，且 `buy_limit_info.refresh_time > at`）必须完整接入 `wallet` 发奖与 `buy_limit_info` 同步。[RT1 / HD1 / HD2 / US1](raffle-nine-pull-and-star-gifts-20261205.md)
- `grantResources` 发放已拥有英雄/魔灵/精灵时不得累加无用 `count` 或吞掉重复本体，必须按 `Hero.chip × Quality.convert_piece_new` / `ItemTable.Chip.point_item × need_num` 自动转碎片；活动复合榜请求由 `RankCmd.get_rank_data({ rankParam })` 包装为**嵌套 `OtpErlangList`**（如 `[[402, 1]]`/`[[402, 1085008, 1]]`/`[[416, 1101002, 2]]`），且复合键首位是 `RankTable.TypeConfig` 的 `tid`（全表 42 项不在 `RankTable.Config` 主键内），因此 `rank-service`（`2000` 及 `2001/2002/2003/2006/2007/2008/2010/2011`）必须递归拆外/内层 `OtpErlangList` 按 `composite:...` 隔离 `periodKey` 且 `configFor` 同时认 `configs` 与 `typeConfigs`，测试须用真实 `encodeEtf`/`decodeEtf` 往返验证；`shop-service` 须将 7 位 `shop_group`（如 `5080001`）映射到基础 `ShopItem` 目录（`508`）；`ActShop` `104802/104803` 由 `act-shop-service` 统一处理。[DH1 / RK1 / RK2 / SH1 / AS1](dup-hero-rank-shop-actshop-20261205.md)
- `minigame_act_state` 全表真实写入的 `kind` 列均为 `'main'`（活动家族在 `act_key` 冒号前缀，如 `baking:1101002`、`triple:1017015`、`dream:1024001`），且 `state.day` 为相对开服天数而非纪元日；梦中小屋（`homeland_act`）状态存于 `exploration_act_state` 而非 `minigame_act_state`；`RankTable.Config.type` 有 269 条与其他 `Config.tid` 重合，镜像时必须严格限定 `!configs.has(typeId) && typeConfigs.has(typeId)`（仅 42 个 `TypeConfig`-only 动态榜），禁止盲目覆写其他 `Config.tid` 或用 `roleId` 写入公会榜（`TypeConfig.type === 2`）。**`rank_to_client.rank_list` 的每条字节必须用 `rank.net.proto.bin` 的 `rank_info`（`id, rank_id, rank, value, extra`）编码，严禁使用数据库消息 `pb_rank_obj`（会导致字段 3 线型冲突）；且 `rank_info.extra` 只能为空或合法 Erlang ETF（首字节 `0x83`），严禁塞入 `pb_player_info`（首字节 `0x08`），否则客户端 `RankCommon.ParseRankData` 在 `DecodePB`/`DecodeErl` 失败并阻断 `161` 玩家信息拉取，界面停留 `[战区4]名字最多6个字` 占位符。**[RK3 / RK4](activity-leaderboard-rules-20261206.md)
- 活动表带独立 `*_library` 字段时（如 `BakingActTable.Version[2]` 的 `area_library=1, cheat_item_library=1, privilege_library=1, lv_library=2`），严禁用外层 `state.version` 直接过滤子表 `belonging_version`；子活动 `type=184` 付费礼包（如 `186802`）必须纳入 `SELECTED_LAUNCH_ACTIVITY_IDS` 或父活动登录同步以注入模块 `183`；活动数据里的 `buy_limit_info`（`pb_recharge_limit_info`）不得硬编码空 `{}`，须从权威 `recharge_orders` 实时重建；新接 PB 命令（`111007`/`111008`）必须按真实 `.proto.bin` 字段名（`cheat_tid`、`num`）解码并覆盖非 `version=1` 实测。[BK1](baking-act-workshop-fixes-20261206.md)
- 烘焙屋 `111003`（合成）与 `111004`（一键合成）允许棋盘任意两格不同位置合并并支持酵母（`item_type=2`）与同级普通蛋糕万能合成，禁止施加四邻相邻限制；所有允许合法 `0` 值的 proto3 字段（如烘焙棋盘坐标 `x/y/x1/y1/x2/y2` 与 `111015` 的 `model=0`）在线上会被省略为 `undefined`，服务端解码必须写 `?? 0` 并用真实 `codec.pack`/`decode` 回归验证零值。[BK2](baking-act-merge-zero-coords-20261206.md)
- `pb_tournament_role.stage` 在客户端 `TournamentMgr.UpdateStageId` 会被加上 `100`（`GetStageTidByIdx(idx) = 100 + idx`），服务端必须下发 0-based 段位索引（初始 `0`、传奇 `6`），严禁直接下发内部 TID `100` 导致客户端误算成 `200` 提前触发“巅峰对决达到传奇”；凡 `ActFrame` 活动（如 `1085008` 梦中小屋、`1101002` 烘焙室）的 `module_login_data` 必须同时写入模块 `183`（`pb_act_role_login`），不可只写模块 `92` 导致重登后客户端读空状态；`HomelandAct` 单英雄版本（`rank_up_hero.length === 1`，如 Version 8 `1085008` 的 `[5040101]` 夜璃）客户端不弹选人窗且 `+` 无点击事件，服务端必须自动填充 `selected_hero_tid = rank_up_hero[0]` 与 `hero_records`；`11503` 保存装修允许空槽 `furniture_tid=0`、须合并 `HomelandActTable.Furniture.suit` 对应的 `HomelandTable.Furniture` 套装家具、`furniture_type` 为 `1..12`（非楼层）、`y` 覆盖双层编码 `0..height*layer_count-1`（`0..15`），且不得重置 `is_cleaned`。[DH2 / DH3 / DH4](dream-house-tournament-stage-and-module183-20261206.md)
- `1304` 须兼容 `[kind, tid]` 与多槽位数组，且 `ownedFigure` 须统一核验 `stable_*_info`、`role_figure_items`、`limit_*_list`、默认框 `200108`、已拥有英雄及模块 110 装扮；`consumeResources` 消耗体力（`100012900`）须同时累进模块 21 `CountStatistics 62/id 1`（`TaskType 1203`）与 `CountStatistics 40/id 10001290000`（`TaskType 8301/8302`，含 `LinearTask 10002`、每日与月战令消耗体力任务）并分别推送 `2000`；`lineup 208` 对 `LineupTable.Type` 已配置但未预置的玩法阵容类型应自动新增而非报 `51552`。[FG1 / EN1 / EN2 / TW1](figure-energy-tower-20261205.md)、[vip-city-and-stamina-stat-20261206.md](vip-city-and-stamina-stat-20261206.md)
- 累充宝藏 1–10 级由 `HundredAcc`（模块 `166`）按 `module 19 total_amount` 判定，11 级起由 `VipCityMgr`（模块 `25001` `pb_vip_city_data` + `82701` `req_vip_city_rebuild`）按 `VipTable.CityBuild` 消耗 `1001900`（`TID_VIP_PRINCESS_ITEM`，1 元 = 1 点）结算；`wallet-service` 真实充值必须同步发放 `1001900` 且启动修复须按 `floor(total_amount/100) - (owned + 已建成本)` 幂等补齐，严禁仅记 `total_amount` 导致 11 级显示 `0/2000`。[VC1](vip-city-and-stamina-stat-20261206.md)
- 客户端 `RoleFigureRes:ResChange` 收到任何 `res_type=8`（头像/头像框/称号/气泡）变更时会直接用 `change.new_bin` 解码 `pb_figure_have_info` 覆盖内存态，因此 `resources.mjs` 的 `grantFigure` 必须始终填充完整 `pb_figure_have_info` 到 `new_bin`（严禁留空导致客户端清空已有个性化条目）；激活/穿戴团长装扮（`82602/82603`）须同步解锁 `FashionTable.Fashion` 对应的 `FigureHead`（`active_head` 与 `style` 匹配行）位到 `stable_head_info`，否则 `RoleFigureMgr.ReqSetStyle` 本地报 `ROLE_STYLE_NOT_EXIST`；`1310` 须放行 `Fashion`/`FigureHead.style`/`Skin` 形象且 `gateway` 对 `roleService` 空 `data` 必须回空帧而非静默挂起。[FG2](fashion-figure-sync-20261206.md)
- `pb_hero_team_suggest.select` 必须默认并自愈为 `HeroTable.TeamSuggest` 首个有效行（`100`），严禁下发 `0`，否则 `SoulHeroLineupFetterForm` 打开和点击「助阵」均在 `TeamSuggestUtil.GetCurTeamCamp()` 报 nil 异常，导致图鉴羁绊残留 `[已激活] 文本文本` 且助阵无法保存。[AF1](assist-fetter-and-skill-audit-20261205.md)
- `201` 战斗内层请求（如 `peak_tower_req.challenge_tid` 与 `pb_elite_mission_req.mission_id`）共用低位字段号，禁止仅凭“能解码”分流玩法，必须同时核对外层 `fight_tid` 与对应玩法配置表；爬塔 `1112` 须回单个 ETF 整数，`201` 须走原 `PeakTowerFightTable`（`Fight→Team→Fighter→NpcAttr`）敌阵并区分 `stm_type=1` 同步结算（`finish=true`）与普通异步 `201→207`（`finish=false`），模块 13 须与 `peak_tower_state` 同步；冲塔成就 `9005`（组 `1602`，`progress_fun=12`）须按模块 13 / `peak_tower_state` 层数校验并持久化到模块 90 槽 2。[PT1](peak-tower-battle-20261205.md)
- 模块 110 装扮的激活、穿戴与等级独立：仅 `FashionTable.Lv` 有行的时装（如 `25`）允许正等级；`82602` 激活无等级行时装必须写 `lv=0`、`82604` 拒绝升级，且 `909103` 登录投影须持续保护存量损坏字节（不改库内字节）。禁止在未合入 `origin/main` 的情况下直接覆盖远端 `gateway.mjs`，否则会冲掉线上已生效热修导致真机进塔 `captainModel=nil` 遮罩卡死复发。[PT1 复发复盘](peak-tower-battle-20261205.md)
- 装备登录模块是模块 12 的 2 元 ETF 列表 `[pb_role_equip, pb_role_equip_res]`，禁止读写模块 16（新手指引）或模块 26（常驻商城礼包）；`EquipDataMgr.InitEquipInfo` 仅在 `equips` 为空时自动创建 24 槽，因此写回非空 `pb_role_equip` 时必须完整物化 `id=1..24` 全部槽位。`1002`（`req_equip_forge`）的 `index` 为 1-based 阵位 `1..6`、`equip_id` 为槽位 ID `1..24`（类型 `((id-1)%4)+1`），沿 `EquipTable.Equip` 同类型品质链升级并同步绑定 `fighter.equip_ids` 到 `cur_pre_lineup`/`change_lineup`；`gateway` 须同步解包 `1007/1008/1009`。[EQ1](equip-forge-module12-20261205.md)
- 热门阵容 `team-genre`（模块 `10[8]` / `91401-91403`）客户端 `Core.BitBlock` 直接以 `award.tid`（`1..6`）调用 `Get/Set`，服务端必须用 `setBit(bits, awardId)` 而非 `awardId - 1`；选周期必须按 `TeamGenreCycle.asserts` 与 `new_asserts`（`OpenDay`/`ServerInfo.OpenTime`/`NowSec`/`CheckGenreTypeIsLock(60)`）取最大通过 `tid`，禁止仅看 `unlock_open_day` 导致 `cycle_id` 与客户端 `GetCycleTid` 错位。[TG1](team-genre-bitblock-cycle-20261205.md)
- 商店家族除 `AutoRefresh`/`Period` 外还包含 `ManualRefresh`（`Shop 301` 妖灵集市）与 `CellAutoRefresh`（`Shop 413/415` 等 13 个商店）：`shop-service` 必须返回对应表 `version` 与 `pb_shop_manual_refresh`（确保 `last_auto_refresh_time + auto_refresh_time > nowSec`，满免费次数时 `next_free_count_time = 0`、不满时严格 `> nowSec`，否则客户端陷入 `1202` 无限刷新死循环或报 `"free refresh error"`）/`pb_shop_cell_auto_refresh`；对随机货架商店，`1201` 必须按持久化的 `shop_cells` 校验 `cell_index` 而非全量 `ShopItem` 下标。[SM1](homeland-spirit-courtyard-shop301-20261205.md)
- 神秘商店 `91501`（`req_mystery_shop_auto_refresh`）会在通关 7-10 解锁功能 `1219` 及每次重登模块 `162` 为空/过期时由客户端自动发送，不可继续挂在 `R1_FAIL_CLOSED_COMMAND_REASONS` 返回 `err=5`（“配置出错了”）；`mystery-shop-service` 须落盘模块 `162` 并设置东八区次日 05:00 的 `next_auto_refresh_time`；`91503` 价格按客户端 `MysteryShopMgr.GetItemPrice`（proto 19）取 Lua 1-based `item.discount_price[discount.discount_idx - 1]`，禁止 0-based 偏移或二次乘 `discount/100`。[MS1](mystery-shop-auto-refresh-20261206.md)
- 自动刷新商店（如 `Shop 207` 面包）的 `pb_shop_auto_refresh.items_history_bought` 与 `1206`（`buyHistoryItem`）必须共用同一窗口过滤口径（`shop_item_id === auto.buy_history_item` 且 `today - buy_history_turn * 86400 <= day < today`），严禁把当日 `day === today` 购买记录下发进 `items_history_bought`，否则客户端 `ShopAutoRefresh:_ParseBuyHistory` 会把当天未买满的面包展示为“补领”，玩家点击发 `1206(day=today)` 被服务端以 `309` 拒绝。[SH2](shop-history-buyback-window-20261206.md)
- 团长评级领奖 `1313`（`rankAward`）的位图字段位于 `pb_figure_simple_info.rank_award_bin`（字段 10，严禁写进无此字段的 `figure_have_info`）；客户端 `RoleFigureMgr.lua.bin` 根原型定义 **`RoleFigureReqTagType = { LEVEL = 0, POWER = 1 }`**（严禁凭习惯假设 1/2 而不核枚举字节码），代入 `GetRankAwardIsGot`（P63：`cfg.tid * 2 + (tagType - 1)`）得 `LEVEL(0) → rank * 2 - 1`、`POWER(1) → rank * 2`（rank 1 为 bit 1/2）；`currentPower` 须融合实时 `lineupPower(model)`；`1312`（`upRank`）按 `ReqUpRank → CheckUpLevelCondition(curRank)` 在 `curRank > 0` 时查 `FigureRank(curRank)`（`0 → 1` 免检激活），禁止查 `curRank + 1`。[RR1 复盘](role-rank-award-bitblock-20261206.md)
- 排查 `MethodScript.data.lua.bin` 中的条件脚本时，`MethodScript.lua:ScriptEval(id)` 会先乘 `2` 再查表（`id * 2`），严禁直接按原 ID 搜不到就判定脚本缺失；情报 `701`（`req_intelli_unlock`）会在船舱任意组放满 3 名英雄（`Method 168 CampsiteMgr.CampsiteHeroCMoreThan`）后由 `CampsiteMgr.PLACE_EVT` 自动触发，回包走 `IntelliMgr.CheckAddData`（仅返回新解锁增量、重复返回空列表），而 `702`（`req_intelli_batch_handle`）走 `IntelliMgr.UpdateData`（须返回完整 `intelli_list`），登录模块 `27` 为裸 `pb_intelli_info`。[INT1](intelli-cabin-unlock-and-batch-20261206.md)
- 源点穿戴/卸下 `110101`（`SourcePointWearLogic` `WearOne/UnWear/OneKeyWear/OneKeyUnWear`）发送固定 6 槽按位数组（如 `["1","0","0","0","0","0"]`、`["0","0","0","0","0","0"]`），`"0"` 表示空槽：`110101`、`sourcePointRemoveFromHeroes` 与 `sourcePointChangeList` 必须用 `int64(..., { min: 0n })` 接纳空槽 `"0"`、移除时原地置 `"0"` 保持其余槽位索引不左移，严禁 `min: 1n` 拒空槽或 `.filter()` 移位；`110102` 升华合成须按 `SourcePointRes:ResChange` 契约在 `res.changes` 下发消耗实例（`new_num: '0', diff_num: '-1', new_bin`）与新建实例（`new_num >= 1, diff_num: '1', new_bin`）；`110103` 与模块 `559` 同步保持原始 `Core.BitBlock` 字节。[SP2](source-point-one-key-wear-20261206.md)
- 妖灵庭院 `105001/105011` 请求的 `tree_tid` 与 `pb_spirit_courtyard_land.crop_tid` 均为 `CropOutput.tid`（非 `Crop.tid`）；普通田（`type=1`）收获按 `output_interval`（3600s）结算并保持种植、抽 `CropOutFruitLib` 果实并填 `show_res`，加速道具 `819002` `value=1` 表示 `1 × output_interval`（3600s）；`105014` 亲密度任务加的是 `intimacy` 经验（禁止当道具 TID 发放），`is_get_task_rewards` 须用 MSB-first `setBit(bits, tid)`（`tid` 最大 520，禁止按 `rows.length` 截断或 LSB-first）；`105010` 灵物合成须按 `ItemStage.stage + Crop.rage + MergeNumAddW → FruitMerge.level = maxStage + 1` 计算成功率与 `FruitMergeLib`；常驻家园 `homelandDepot` 须填充 `house_list` 与当日 `refresh_time`。[SC1 / HM1](homeland-spirit-courtyard-shop301-20261205.md)
- 常驻家园登录模块为 `560`（`pb_homeland_depot`，初始 `level=1` 与 1 号房/1 号室）、`561`（`pb_homeland_album_role`）和 `89`（`pb_hook_info`，含 `type=27` `homeland_hook`），严禁留 0 字节空包导致客户端将家园等级判为 `0`（放行 `110911` 报字面量 `{0}不足`）及建筑管理空白；挂机预览 `78202` 与模块 `89` 登录必须把截至 `min(now, last_gather_time + max_fixed_period)` 的产出结算写入 `hook.cache_list` 并推进 `last_reap_time`（不推进 `last_gather_time`），否则 `HookMgr.ParseHookData` → `HookBaseData:GetCacheAward()` 始终读空且在 `flush_interval` 后死循环轮询 `78202`；非 `27` 挂机与 `78203–78205` 继续保持 R1 fail-closed。[HM2](homeland-modules-hook-20261206.md)
- 个性化位图偏移须按表区间区分：头像 `1000`、头像框 `2000`、称号 `3000`、聊天气泡 `4000`；`1304` 须按 `tid` 路由 `head/frame/title/bubble` 且不得被 Lv31 形象榜门禁 `1051` 拦截；UR/SP 英雄图鉴起始星级必须取 `Hero.star`（`5`），禁止硬编码 `0`。[W9](permanent-raffle-artifact-welcome-20261203.md)
- 装扮图鉴 `76007/76008` 同时覆盖 `SkinHandbookShow.point_skin`（英雄皮肤，模块 65）与 `point_role`（团长时装，模块 110 `pb_fashion_data`），`pb_skin_handbook.score` 须合计英雄皮肤与 `FashionTable.Fashion.score`，并同步写回模块 65 **槽 2（JS `value[2]` / Lua `[3]`，`value[0]=pb_skin_info`、`value[1]=pb_skin_exchange`、`value[2]=pb_skin_handbook`）**以保证重登一致。[SKH1](skin-handbook-captain-fashion-20261206.md)
- 天极/超凡图鉴 `89802` 真实客户端发 `[bookTid, blessHeroTid]`（而非槽位号），且 `IsCanBless` 仅验图鉴星级不要求先拥有庇护英雄；圣器图鉴 `37073` 按 `HandbookAddition`（`quality * 100 + star`）推进并写回模块 50 `handbook_list`。[HB1](legend-bless-and-artifact-handbook-20261206.md)
- `currentTaskProgress` 的所有 `progress_fun` 必须逐一对照 `MethodTable.DynamicArgs` 与 `TaskMgr.GetCurTaskProgress` 核验（禁止凭编号猜测：`148/149/150/151` 是装备精炼/强化/品质/铭文计数，`152/153` 是英雄槽位等级/突破计数，`154` 读 `role.figure_simple_info.rank`，`437` 读 `CommonTask[1202]` 已领最高 `target_count`，`progress_type=0, progress_fun=0` 如 `1803` 每日登录直接返回 `1`），并通过全表不变量测试保证全部 536 条 `LinearTask` 与 `DailyTask`/`WeeklyTask`/`MainTask` 零未实现报错；凡 `ActivityTable.Func.is_parallel=true` 的活动（如 `Func[18]` `GrowthTarget` `18003` 公主历练、`Func[17]` `GrowthRoad` `17001`）必须写入模块 92 的 `act_parallel_list`（并清除 `act_list` 同 ID 项），严禁写入 `act_list` 导致 `ParseSimpleAct` 传单个对象触发 `LoginParse` 异常与界面空白。[T2](task-progress-and-princess-trial-20261206.md)
- 全表任务进度审计必须覆盖 `FirstWeekGoal`（含 7 日/14 日全版本）、`GrowthTarget`、`GrowthRoad`、`HomelandActTable.Task` 等全部活动任务表（不仅是 `TaskTable`），并逐项实现 `MethodTable.DynamicArgs` 剩余 `progress_fun`（`147` 天梯最高排名未上榜返 `9999`、`177` 武道会报名、`183` 荣耀排位、`252` 星魂历练按模块 `141` `pass_tid % 10000`、`254` 全员 UR 目标点、`266` 星魂总值、`269/295` 神使、`275` 巅峰段位 `100+stage`、`280/290/354` 符纹、`291/353` 法阵按 `pb_magic_circle.id` 与道具 `5501900`、`322` 世界魔王、`323` 名人堂、`352` 魔灵、`366` 精灵）且所有调用 `currentTaskProgress` 的服务（`first-week-goal`/`every-task`/`activity-read`/`growth-target`/`minigame-act`）必须透传事务 `db`。[T3](first-week-and-global-task-progress-20261206.md)
- 体力兑换 `505`（`mission_energy_exchange`）由客户端 `EnergyBuyForm` 发送二元 ETF `[energyTid, count]`（如 `[100012900, 2]`），服务端必须支持批量 `count` 扣除面包 `122702` 与发放 `rate * count` 体力，且按 `EnergyRes.GetEnergyMaxUseNum` 仅受 `EnergyConst.max`（`3000`）限制，严禁套用 `EnergyConst.limit=800` 作为日使用上限；同时 `pb_res_change` 必须携带 `pb_mission_energy_res` 的 `new_bin` 且 `mergeChanges` 不得丢弃 `new_bin`/`extra`，否则 `EnergyRes:ResChange` 解码出 `tid=0` 导致客户端体力不刷新。[EN3](bread-energy-exchange-20261206.md)
- `Random_Box` 中 `use_style=1 && batch_use_num>0` 的碎片随机箱（如 `1581200`）在一键开启 `159` 中会由 `BagpackOneKeyUtils.JudgeRandomBox` 直接发送原始持有量（如 `num=70` 而非 60 的倍数）；服务端须按 `rolls = Math.floor(num / batch_use_num)` 计算抽取次数（`rolls <= 0` 拒绝）并仅扣除 `rolls * batch_use_num`（保留余数在背包），禁止要求 `num % batch_use_num === 0`；客户端剥离 `lib_range` 的随机池组须从静态表重建；宝箱调用 `grantResources` 须传含 `Hero` 的 `grantTables` 与 `codec`。[IB1](item-box-full-support-20261206.md)
- 妖灵庭院 `SpiritCourtyardTable.Land` 中 `cost=0 && cost_num=0` 的免费地块在亲密度等级与普通/高级祝福条件满足时由客户端直接视为可种植（无单独解锁协议），`spiritState` 必须自动补齐满足条件的免费地块并严格排除付费地块；`105001` 真实客户端发 `CropOutput.tid`（如 `101/201/801`），须兼容解析。[SC2](spirit-courtyard-free-lands-20261206.md)
- 深渊首领（`PitLord`）开战走 `201/207`（外层 `fight_tid=9500001..9500032`、`req` 为 ETF `level_id`、`report.type=99`、结算 `stm_data` 为 `pb_pit_lord_fight_rsp`），登录模块为 `530`（`pb_pit_lord_sys`：`lords` 须按 4 首领各自首关 `[1001,2001,3001,4001]` 初始化而非 `slice(0,4)`、`last_fight_day_index` 为 `gameDayIndex`、`free_award` 为 Unix 秒时间戳）；排行榜对应真实 `RankTable` `113/114/171/172/228`；部分首领 NPC（`9404700..9405300`）仅配 `type=2` 技能，`buildNpcSkillLoadout` 须允许 NPC 回退首个非天机 `type=2` 技能。[PL1](pit-lord-battle-and-wiring-20261206.md)
- 梦境试炼（`DreamTrialAct`）挑战 Boss 走 `201/207`（外层 `fight_tid=16010011..16010513`、`req` 为 `pb_dream_trial_challenge_boss_req{activity_id, boss_id}`、`report.type=203`、`stm_data` 为 `pb_dream_trial_challenge_boss_rsp`），须支持 `stm_type=1` 同步结算与异步 `201→207`、按 `DreamTrialActTable.Damage` 换算积分并写回 `minigame_act_state`（`dream:<actId>`）；公会拍卖读取 `107603` 须兼容客户端传入可选 ETF 参数，严禁对非空参数直接报 `code=1`。[DT1 / GA1](dream-trial-battle-and-guild-auction-20261206.md)
- 公会红包表位于 `GuildTable` 的 `RedEnvelop*` 7 个子表，`83104` 客户端 ETF 小整数列表可能编为 `string_ext` 字节串须同时兼容 `string`/`Buffer`/`Array`/整数，`pb_count_flush` 字段名为 `flush_time`/`count`，登录模块 `24037` 为单二进制 `pb_client_red_envelope_login`。世界 Boss 战斗 `201/207` 按外层 `fight_tid`（`FightTable.Fight.930`，`type=96`）分流并支持多队 `def_team` 逐队生成 `battle_list`，结算打包 `pb_world_boss_atk_back`。挂机收益 `78201/78202/78203` 须保留 `homelandHook` 优先分流且**严禁在 `gateway.mjs` 覆写登录模块 `89`**；兔兔助手自定义模块 `8/10/53` 按各自客户端 protobuf 契约打包 `func_to_client`，竞技场大赛 `83303` 非报名期返 `309` 而非 `5`。[RE1 / WB2](guild-red-envelope-and-world-boss-battle-20261206.md)、[HK1 / RA3](hook-and-assistant-custom-20261206.md)
- 登录模块 `24`（`pb_res_guild_login`）在无公会时严禁序列化为 0 字节空包：客户端 `GuildMgr.ReqCreateGuild`（PROTO 14）首行直接读取 `guildData.sundry.can_create_stamp`，空包会导致 `guildData.sundry == nil` 并在异步回调中静默报错（点击创建公会无反应且不发 `21001`）；`guild-roster-service` 必须在 `emptyLogin`/`ensureLoginState`/`loginPayload` 中填充非空 `sundry`（含正数 `day_refresh_stamp`）、`guild_active` 与 `guild_box_receive`，并在已有公会登录与 `21001` 回包 `pb_guild_create_back` 中填充按 `GuildTable.FuncByIndex(1..11)` 对齐的 Erlang ETF `func_data`（`1` 红包单二进制、`2` 活跃任务 `[pb_role_guild_active]`、`4` 龙息之地单二进制 `pb_guild_explore_login`、`11` 投票 `[pb_guild_vote_list]`），严禁留空 `Buffer.alloc(0)` 导致进公会误弹解散投票、公会任务空白、龙息之地无反应与红包报错；`21001` 创建公会须按 `GuildTable.Param[1]` 扣除 `101500 × 800` 钻石并在 `pb_guild_create_back` 返回完整 `res` 与 `sundry`。同时，客户端 `Uid.lua`（`64_lua_core.bundle`）规定角色 UID 必须遵守 `Uid.Compose(seq, serverId) = seq * 100000 + serverId`（`Uid.ExtractServer(uid)` 对任何 `uid <= 100000` 直接抛 `invalid uid`，阻断创建公会/易盾/聊天/改名等全部调用 `RoleBaseMgr.GetServerId` 的入口），`game-store.mjs` 严禁从 `1` 开始自增分配 `role_id`。[GC1 / UID1](guild-create-module24-sundry-20261206.md)
- 招募池 `recruit-pool-rules.mjs` 品质权重须与原版 `DrawTable.LibWeight[101/102/103/110]` 一致（冒险 SSR `205/9925≈2.07%`、精英 `4%`、友情 `2%`、限定 `4%`），禁止保留早期联调高爆率兼容矩阵。[R4](recruit-original-rates-20261206.md)
- 所有直接交给客户端 `Core.BitBlock(bytes)` 读取的 protobuf `bytes` 字段（战力 `gain_award_data`、主线/精英 `box_award`/`boss_bin`、星级关 `mission_star`/`chapter_star_award`、巅峰 `server_help_award`/`help_exchange`、锦标赛 `got_day_award`/`got_season_award`、源点 `hero_tasks` 等）一律使用 `bit-block.mjs` 的 `rawBitBlock`/`readRawBitBlock`（原始 MSB-first 位图字节，空时 `Buffer.alloc(1)`），严禁调用 `encodeBitBlock`/`wrapEtfBinary`；只有模块 92/183 的 `module_login_data` 才走 ETF 包装。[BB1](bitblock-raw-bytes-all-20261206.md)
- 自选冒险者心愿门槛须逐池逐槽按原版 `MethodScript` 与客户端 `HeroDrawNewBucketListForm` 契约校验：精英招募（`lib=2`）心愿随 `FunOpen 1243`（冒险 `>=30` 抽）即刻开放 SSR 槽 1/2，仅质量 60 天极槽 3 校精英 `>=100` 抽（`419271000003`）；冒险招募（`lib=1`）校 `adventure>=100` 且按 `NormalDrawWishCell`（`955132601228/306289200002/955132601241`）支持客户端通过 `642` 合并提交全部 3 槽，严禁用 `total>=100` 笼统拦精英 SSR 槽导致客户端把 `305` 显示为“已达上限”。[R5](recruit-wish-unlock-20261206.md)
- 招募次数领奖统计 ID 是 `TID_COUNT_DRAW_ACHIEVE = 76`（模块 21 非自定义 `E_ROLE` 槽 49），不是 `75`（`TID_COUNT_SERVER_HERO_DRAW` 为 `E_SERVER` 自定义统计，仅走 `77901`）；槽 49 与 `2000` 实时推送必须按卡池 `id = String(lib)`、`expand_id_list = [String(lib)]` 写入并在 `ensureLoginState` 回填存量，严禁写 `id = "0"` 导致 `DrawAchievementMgr.GetAchievementDrawCount(2)` 永远读 0；`662` 领奖仅校 `lib = 2` 精英招募次数，且 `award_state` 须按客户端 `Core.BitBlock:Get(libTid % 1000)` 直接使用 0-based `index`（`2001 → bit 1 = 0x40`），不可 `index - 1`。[R6](recruit-draw-achieve-20261206.md)
- 千抽豪礼（模块 `551` `pb_thousand_draw_role_info`，`104501/104502`）为单角色共享状态（4 阵营 `1..4` 共用 `round=1..25` 与同一 `type_info_list`），严禁按 `version=type` 分行存储导致每次抽取清空其他阵营或拒绝阵营 `4`；`ThousandDrawTable.thousandDraw[camp*1000+round]` 的 `one/two/three_draw_lib` 是同一次十连抽内的 SSR/SR/R 品质分层库（共 `total_times=10` 张，且 `Group.lib_range` 为三元组不可用 2 元 `pairs()` 截断），每轮每阵营限抽一次；`104502` 须校验 4 阵营全部抽完且勇士之塔 `layer >= tower_layer`，发奖须传 `{ codec }` 并推进 `round + 1`、清空全 4 阵营 `pending` 且同步写回登录模块 `551`。[TD1](thousand-draw-ten-pull-20261206.md)
- `pb_figure_simple_info` 中未佩戴的 `title_info` 与 `new_chat_bubble` 必须省略（`undefined`），严禁写入 `{ tid: '0' }` 占位：客户端 `RoleMgr.GetFigureDue()` 仅判 `title_info == nil` 不判 `tid == 0`，会导致 `RoleFigureNode._RefreshFigureSimple` 调 `ShowTitleByTid(0)` 崩溃，阻断列表 `Launch` 与页签点击绑定（个性化空白、点不动并停留“头像名称呀呀呀”）。同时 `1304` 真实客户端发 3 元 ETF `[figureType, tid, isUnload]`（`1=HEAD, 2=FRAME, 3=TITLE, 5=CHAT_BUBBLE`），`stable_bubble_info` 位偏移为 `4000`（`StableChatBubbleIdxToTid`），且 `1304/1308/1309/1310/1315` 不得被 `same_file_unique` 误挂 33 级头衔门禁 `FunOpen 1051`。[RF1](personalization-figure-crash-20261206.md)
- 标准通行证（模块 `38`、`35001/35002/35005`）的 `PermitLevel.tid` 编码为 `permitId*1000 + period*100 + level`（`PermitUtil.AnalysisPermitLevelTid`），必须按当期 `info.period` 过滤并用 `tid % 100` 逐行核验 `row.exp <= experience`，严禁用 `tid % 1000` 混扫多期（会以 60 经验误领 46 档）；普通领奖回包 `pb_permit_receive_back` 必须省略 `permit` 字段，否则 `PermitNewMgr.ParseReceiveData` 对 `is_discard=true` 通行证（`1101/1201/1301/1401/2401/2501`）直接执行 `permitInfos[id] = nil` 删页且跳过 `CheckRedDot` 清红点导致红点永驻；`wallet-service` 清理虚红点通行证（`2201/7106`）与自愈受损等级位必须调用 `standardPermits`（非 `monthPermit`）且禁挂静默 `?.`，并通过 `createLocalGame({ localWallet: true })` 真实 `909103` 回包端到端验证。[PT2](permit-period-discard-reddot-20261206.md)
- 单服登录模块 `63`（`pb_cross_login`）严禁硬编码 `cross_infos: []`；须按 R1 显式构建单服 `pb_cross_to_client`（`cross_id = 100000/200000 + serverId` 对应 `HUNTER`/`TOURNAMENT`，`servers[0].release_time = serverOpenedAt`），否则客户端 `CrossMgr.GetCrossMainServerOpenDayTournament()` 恒返 `0`，导致 `FunOpen 1066`（荣耀排位战 / 巅峰币商店 `408`）的 `187548001066` 恒败并在第 5 天起显示负天数“-N天后开启”。[CO1](cross-login-funopen-1066-20261206.md)
- 圣器奖励的 `pb_res_change.new_bin` 需要能解出与模块 50 一致的 `pb_artifact`，用新号同连接的首次 `8001` 和其他圣器奖励入口覆盖。四柱引导恢复须同时核实 Award 11 账本、领取位和圣器存档，重登只补中间键 `206002`。 [G7](guide-light-touch-artifact-20261129.md)
- `111` 成功回包须为 ETF 整数，空确认或布尔值不能替代；新手跳过只由 `112` 确认，服务端冻结档位、复核未通关，并原子写入进度和领取状态；用真实重登回包验证，禁止补写未取证的资源包。 [G8 / R15](tutorial-skip-popup-20261202.md)
- `fun-open-rules.json` 中 `target=1` 且全部断言已证 `status='ready'` 的规则不得长期停留在 `assert_condition_mapping_not_enabled_for_business_rule`（否则 `reconcileModel` 永不自动开启）；`gateway.mjs` 的 `mission.progress` 须执行全量 `features.reconcileModel(model)` 并推送全部新增 `7201`，禁止硬编码 `{ only: LINE_FIRST_RECHARGE_FEATURE_ID }` 遗漏其他主线门槛功能。 [FO1](fun-open-mission-reconcile-20261222.md)
- 招募顶栏显示面包、页签无提示且 `HeroDrawBtnNode:936` 报空时，先查模块 10 的首个 LoginParse 异常。好感 `break_level` 只允许 `FavourBreak` 表键，不能从战斗突破复制。回归必须包含突破 4、好感存档重登与赠礼。[HF1](recruit-favour-carnival-login-20261222.md)
- 模块 `168` 两槽为 `[ETF 列表<pb_res_obj 二进制>, pb_monopoly]`，无资源也要传空列表。`ResContainer:97` 会调用 `ipairs`，禁止用空二进制或只断言长度。校验 `402000` 数量、Unix 秒 `last_daily_flush_time` 与原始位图。该结论覆盖 RA2 首槽假设。[RA3](recruit-favour-carnival-login-20261222.md)
- 全量回归遇到历史断言冲突先在相同 Node 和干净基线复现。Windows 测试先关 SQLite 再删除目录，审计要登记实际 `supports` 服务，位图和角色 ID 按对应协议断言。[TS2](recruit-favour-carnival-login-20261222.md)
- 登录模块 `519`（命运梦境）在真实抓包 `login-modules.seed.json` 中是 1 元 ETF 列表 `[pb_dream_role]`，严禁写入裸 `Buffer` 导致 `DreamMgr.LoginParse` 读空（周目剩余时间 0、通关奖励为空）；`FunOpen 1155` 第二分支须保留 `role_level >= 60`，否则开服第 24 天起会强制给低级号开启命运梦境引导；`pb_pet_play_master`（魔灵大陆模块 `160` 与 `90601`）同时含 `old_play` 与 `new_play`，不可只填 `old_play` 留空 `new_play`。 [DR1 / CM2](dream-funopen-module519-petplay-20261222.md)
- `gateway.mjs` 派发 `roleService`/`storyService`/`skinService` 时，仅在 `result?.data !== null && result?.data !== undefined` 时发送回包（区分 `1310` 返回 `Buffer.alloc(0)` 与单向命令 `39001/304/305/98201/76004` 返回 `data: null`）；战斗阵容类型必须经 `effectiveFightLineupType` 按 `LineupTable.Type` 区分 `same_with_pre && team_count===1`（如 `76/77/2` 映射 `type=1` 保主阵容圣器）与独立多队（如主线 `92/93/143`、噩梦 `94/95/144`、爬塔 `28/29/145/146`），且主线（含 10-10 `100210` 1v2 双波 Boss 与 87–350 章 2–4 队）、噩梦之旅、勇士之塔（含 1151–9000 层 2–5 队）统一走 `simulateMultiTeamEncounter`（校验 `fight_team_count` 队数下限、跨队英雄 UID 唯一性，战败统一用 `BATTLE_RESULT.LOSS=2` 严禁误写不存在的 `BATTLE_RESULT.LOSE`），`508` `passStory` 推进纯剧情关（如 `30205`、`100211`）时必须同步触发 `mission.progress` 以实时推送 `7201`；所有业务日切/周切计算必须复用 `game/time.mjs`，禁止手写裸 `10800`/`8*3600`/`5*3600`。 [TS1](test-suite-and-runtime-fixes-20261222.md)、[MF1](mission-multiteam-10-10-and-tower-20261223.md)
- 精灵系统 `FunOpen 1297`（`sys=538`）配套引导 `351`（`351002 GuideElvesDisplayStep -> 100120` 球球）必须在 `extraForOpen(1297)` 与登录对账中通过 `elvesService.ensureStarterElf` 幂等发放 `100120` 到模块 `538`（`pb_elves_develop`），严禁留空包导致引导后上阵背包无球球。 [EL1](elves-starter-grant-20261222.md)
- 黄金小镇骰子在客户端由 `CarnivalRes` 管理（`Item 402000`, `type=71, res_type=2000`）；`43014`（购骰）、`43016`（拉取）、`43010`（自动刷新）与 `43006`（掷骰）必须同步 `model.resources[402000]` 并在 `res.changes` 返回含 `pb_res_obj` `new_bin` 的变更（`43014` 同时返回扣钻变更），且 `carnivalRefreshDice` 须校验 `dayOf(last_daily_flush_time) === day`，严禁只改 `state.dice` 返回空 `res.changes`。 [CD1](carnival-buy-dice-res-sync-20261222.md)
- 图鉴激活/提升命令（如魔灵 `90740` `pb_pet_book_rsp`、精灵 `93703` `upBook`、幻武 `89001` `pb_fantasy_handbook_equip`）本身不消耗碎片道具，严禁在无原表证据时伪造 `consumeResources` 扣碎片，否则客户端因无 `{0}` 道具占位会把 `301` 渲染为 `{0}不足，请稍后重试`；必须参照冒险者图鉴（`hero-handbook-service.mjs`）：**在品质 `60/70`（UR/超凡）下，内部 `star=5 / book_level=5` 对应界面「UR 0颗星」，`6..10` 才对应「UR 下 1..5 颗星」**，因此首获与启动对账必须将 `book_level` 初始化为 `init_star`（UR/SP 为 `5`，避免未升星 UR 0星本体误出“提升”按钮），且升品命令（`90741`）不得自动覆写 `book_quality`。[HB1](handbook-no-chip-cost-20261222.md)
- 601 首获和 614 合成的 `pb_res_change` 必须用英雄本体 TID 触发 `HeroRes`，`extra` 是含英雄 PB 的 ETF 列表，不能挂在碎片变化上。重复抽取才转碎片；同连接用回包中的 UID 测 209，另测重登模块 10，不能用存档替代实时回包。[R3](recruit-squad-live-sync-20261118.md)
- 客户端 `PetRes:ResChange` 与 `ElvesRes:ResChange` 在 `diff_num > 0` 时直接 `DecodePB("pb_pet"/"pb_elves", change.new_bin)` 注册到 `_ownPetDic`/`_ownElvesDic`，而在 **`diff_num <= 0`（含 `0`）时直接从字典和列表删除该本体**！`resources.mjs` 发放 `pet`/`elves` 首获必须带完整 `new_bin`（含 `quality`/`book_quality` 及 UR/SP `init_star=5`），重复获得必须按 `PetTable.Pet.chip`/`PetTable.Quality.convert_chip`（`30/40→60, 50→80, 60/70→100`，不在 `ItemTable.Chip` 中）与 `ItemTable.Chip` 转碎片并**严禁再发 `diff_num: '0'`**；同类 `elvesBead` 须逐颗发带 `pb_elves_bead` `new_bin` 的独立变更，`skin` 与 `fantasyEquip` 须在 `change.extra` 传 `pb_skin` / `pb_fantasy_equip`；任何 `mergeChanges` 均不得丢弃 `new_bin`/`extra`。[PL2](pet-elves-live-sync-20261208.md)
- `snapshot_val` 按客户端 `CalcItemState` 的语义填写，不能把当前 `mission_id` 直接当快照值。[linear-task-snapshot.md](linear-task-snapshot.md)
- 登录模块 90 在传输时是 ETF 列表，顺序为线性任务、普通组 `1201/1602/1202/9001`；SQLite 顺序不同。必须用非空 `receive_tid` 和各组位图验证真实重登回包，不能从全空抓包推断槽序或拿存储下标验回包。[LT1](main-linear-task-relogin-20261118.md)
- `SwapArena`（`4031`）必须返回 15 槽 `match_list`（前 10 名 + 4 名可挑战对手 + 第 15 位自身 `role_id=String(selfRoleId)`），否则客户端 `SwapArenaForm` 不注册引导节点 `806`（导致引导 `213` 每次登录循环）且 `SwapArenaMgr` 不更新 `selfRank`；`pb_swap_arena_fight_toc.fight_award.award_index` 为 Lua 1-based 下标（须为 `1`，严禁发 `0` 导致胜利奖励弹窗为空），且 `report.req` 须保留 `pb_swap_arena_fight_req`。同步结算战斗（含 `HunterArena 84005`）必须显式置 `report.finish=true` 与 `report.req`，并同步 `RankTable 60/61/62` 榜单分数。`CommonMap 90601(1)`（魔灵大陆 `TID_PET_PLAY`）须初始化 `pb_pet_play_master`（`x=8, y=40`）并同步登录模块 `160`。[SA1 / HA1 / CM1](arena-guide-commonmap-20261208.md)

### 2. 事务与持久化

- SQLite 权威表与登录模块快照必须在同一事务里重建；写回前先 materialize 派生模块，避免旧快照反复覆盖新数据（模块 10 招募问题）。[recruit-first-hero-ownership.md](recruit-first-hero-ownership.md)
- 发奖、领取位、模块写回、订单记录放在同一事务；编码或数据库失败整体回滚。通知推送失败不回滚已提交订单。[wallet-balance.md](wallet-balance.md)
- GM 批量邮件用第二名投递失败验证全批回滚；全服预览后出现新角色要重新确认。封禁校验置于新订单分支，已提交订单继续按原请求或订单号确认。[GM1](gm-operations-state-20261129.md)

### 3. 校验顺序与错误码

- LuaJIT `KSTR` 的常量索引读 16 位 D，回归覆盖索引 290 和 `TSETV`。FunOpen 门禁要从实际发包原型追到常量及断言，再验证未通关拒绝、通关后激活与重登。星火 `82601` 使用 `1022` 和通关 `30204` 条件。 [P2](destiny-activation-20261129.md)
- 含 `FunOpenTable.Show` 新老服切分（`ServerOpenTime`）的功能（如 `1105 TID_RED_CLIFF` 勇闯名人堂入口）严禁用 `aliasOf` 覆盖真实 `MethodScript` 字节码；否则客户端判定已达标（无失败提示）而服务端拒绝 `7000`，导致入口点击完全无反应。命令门禁 `command-gate-rules.json` 须对齐实际入口 `FunJumpTable.fun_open`（`91101–91111` 对齐 `1105`），且依赖登录模块（如模块 `161`）须随登录与写操作同步写回。 [FH1](fame-hall-entrance-click-20261206.md)
- 预告/场景进出类命令（如 `WorldBossScene.StaticOpen/StaticClose` 在 `FunOpen 1224` 通关 8-10 解锁前就会发出的 `91801/91802`）严禁按 `same_file_unique` 启发式挂上功能门禁，否则玩家进入预告页会报 `309`（仅显示物品不可操作）；`WorldBossTable.WorldBoss.open_date` 是按 `boss_cut_time (1748379600)` 切分的 1-based 开服业务日（末只后每 `auto_loop_day=4` 天循环），禁止按公历月/日匹配，`pb_world_boss_server` 须保证 `map_role_list` 为 `uint64[]`、`is_close=false`，`pb_world_boss_person` 须保证 `attach_skill='0'` 与原始 `Core.BitBlock` `achievements`，并在 `909103` 模块 `164` 与 `7000 [1224]` `extraForOpen` 同步。[WB1](world-boss-gate-schedule-sync-20261206.md)
- 英雄升级 `636`（`HeroDevelopMgr.CanUpgrade / GetHeroUpgradeLevel`）只受 `MaxLevel = UpLevelCount + 1 (300)`（`3010`）、`HeroMaxLimit = role.level * hero_lv_rate`（`3023`）和 `UpLevel` 材料约束，严禁用 `UpStage[break_level + 1].need_hero_lv` 拦截 `636` 抛 `331`（“等级未提升”），否则当团长等级高于下一突破门槛且客户端一键多级升级时会把角色死锁在低等级；`UpStage[break_level].need_hero_lv` 仅用于 `638` 突破最低等级校验（`3025`）。[HP1](hero-upgrade-no-breakthrough-cap-20261206.md)
- 限时冲榜 `sprint-service.mjs` 必须覆盖全部 `SprintRankTask` 的 `progress_fun`（含 `469` `HundredDrawActMgr.GetCumulativeDrawTimes` 与 `428–468` 英雄/专武/魔灵/精灵星级品质，基础品质 `30/40/50/60/70`）；招募冲榜 `rank_id=269` 无 `rank_score_item`，须按 `OpenServerSprintTable.SprintUseItemAddScore` 权重聚合模块 21 抽数与 `hundred_draw_act_state`（`835802` 为 `×8`）同步写入 `rank_id=269`。 [SR1](sprint-tasks-and-recruit-rank-20261206.md)
- 限购、活动限购、日折扣状态检查放在余额检查之前，否则余额不足 301 会盖住限购 307，客户端收到错误提示。[purchase-limit-error.md](purchase-limit-error.md)
- 妖灵祝福（`Recharge.type=129`，`630041/630042`）必须接入 `wallet-service` 限购校验（剩余天数 `> base_add` 拒 `307` 且优先于 `301`）、写入 `base_vip_expire_day`/`high_vip_expire_day` 并经 `16005` `flag=115`（`TID_HANDLE_SPIRIT_COURTYARD_RECHARGE`）推送 `pb_spirit_courtyard_role`；`105101`（`OnesRewardMgr` 模块 `554`）参数为 `OnesRewardTable.OnesReward.tid`（非 `ActFrame` ID），登录与回包 `get_list` 均为 `BitBlock` 字节。[SC1](spirit-bless-ones-reward-20261206.md)
- 明确区分用户输入错误、已达上限和服务端缺口；不要把不同原因都返回同一个 code 5。

### 4. 活动读取与生命周期

- 客户端会遍历探测未开放活动；读取接口（107703、104801 等）应返回空状态或关闭标志，不能抛全局“配置出错”。[entry-display-config-error-20261111.md](entry-display-config-error-20261111.md)、[act-shop-20261112.md](act-shop-20261112.md)
- 大厅自动读取的回归必须同时覆盖“已开放 × 无公会”等正常空状态。`107703` 不把合法的模块 24 `guildId=0` 当作损坏配置，不写公会或发奖；`107702` 仍要求已有公会和真实贡献。必须对真实登录后的请求及 protobuf 回包做 TCP 断言。[E1 复盘](entry-display-config-error-20261111.md)
- 同一活动可能存在新旧两代 ID/type（20001 与 1102 都指向百抽），版本表要做代际映射，不能只接受新 type。[activity-ticket-audit-20261111.md](activity-ticket-audit-20261111.md)
- 客户端 `ActShopMgr:ReqBuyGoods` 按 `GetActDataByVersion(version)` 查找运行中的商店 `act_tid`。当某 `ActShop` version（如 `801`）已有正式排期运行中的活动（如 `182811`）时，禁止把旧百抽 `20001` 下未开放的同 version companion（如 `182810`）继续注入模块 183，否则客户端会错发旧 `act_tid` 触发 `309`（仅显示商品不可操作）；同时模块 183 须同步 `ActShop` 的 ETF-wrapped `pb_act_shop_db_info`。[AS2](yeli-act-shop-shadow-20261206.md)
- 世界时间活动按“目标服开服 + (world_time - 参考服开服)”换算；同一行同时有明确 `world_time` 和默认 `refer_day/server_day` 时以 `world_time` 为准。[activity-relative-time-20261111.md](activity-relative-time-20261111.md)
- 登录模块 1 第 5 项 `ServerInfo.OpenTime` 使用活动日历的开服时间，不能用角色 `createdAt`；区服列表的 `release_time/show_time/open_time` 必须同一基准，不允许隐式回退 `now - 1`。[sprint-claim-expired.md](sprint-claim-expired.md)
- Type 1085 梦中小屋必须按 `ServerInfo.OpenTime` 推导的开服天数判断：新区第 8 天起、老服世界时间期第 29 天起；不能按绝对公历日或旧 `refer_day=1` 行决定入口。新区只选择当前已到达的最新第 8/15/22 天代际，00:00—05:00 间隙不回退旧版本。[dream-house-schedule-login-20261118.md](dream-house-schedule-login-20261118.md)
- 新服历史配置的 `refer_day=1` 代表该版本的候选窗口。正式服按已确认的活动版本和配套 ID 选择，同一规则应用于模块 92、183、直接领奖/购买与持久实例。相同显示名的独立玩法或商店各按原窗口。前 90 天的同名重叠审计须通过。[activity-opening-versions-20261128.md](activity-opening-versions-20261128.md)
- 通用任务与英雄签到的运营场次取 `ActFrameType.func_open`。覆盖、领取和结束都按期号，验证正常功能位、跨期重启、上一期表单提交及 `3304` 异步推送。[GM1](gm-operations-state-20261129.md)
- 常规场次同样沿 `ActFrameAct.type → ActFrameType.func_open` 查角色门槛。用正式排期回归模块 3/92/183、`53002/53006`、直接操作命令和跨过等级门槛后的在线状态。区服当前窗口不因单个角色被锁而关闭。[A4](new-account-activity-popups-20261129.md)
- 传统 `ActivityTable.Activity`（无 `config.type`）的功能门禁必须经 `ActivityTable.Func[config.func].func_open` 解析（如 `Func[17]` 全员 UR `17001 → FunOpen 1035`、`Func[18]` 公主历练 `18003 → 1250`），严禁回退使用原始 `config.func`（如 `17`）去查模块 3 位图，否则会把已解锁活动误塞入 `act_pause_list` 导致客户端跳过 `LoginParse` 打开完全空白；同时 `GrowthRoad` 依赖模块 `21` 槽 `2`（`CountStatistics TID 2` 的 9 个英雄养成键）与 `progress_type=1`（`1111..1113` 委托 `currentTaskProgress`），须在登录读态前单调回填并在 `601/614/639/640/heroDevelop` 后推送 `type: 2000`，里程碑 `cutting_time` 对齐 `serverOpenedAt`。[GR1](growth-road-pause-and-hero-stats-20261206.md)
- `110501` 的 `Award.day` 用活动业务日差计算，选非 05:00 开场并跨越奖励配置日的 05:00 验证解锁。[GM1](gm-operations-state-20261129.md)
- 2026-11-18 已由 `main@4e6f8ad` 部署并通过新进程、五端口、管理页、SQLite 和客户端启动检查；第 4 天登录隐藏 1085、第 8 天入口阶段和 `11502` 每日登录领奖仍须真机确认。[D1](dream-house-schedule-login-20261118.md)
- ActFrame 的非空 `stage/stage_duration_day/stage_end_time` 必须按原 `GetStageTime` 的数组顺序和阶段 ID 比较生成窗口，并让登录 `stage_time_list`、持久实例和 scheduler 共用同一结果；不完整数组 fail closed。[dream-house-schedule-login-20261118.md](dream-house-schedule-login-20261118.md)
- `TaskType=1803` 是活动内“每日登录游戏”，与选英雄、选宠物、试炼战报等局部选择无关。客户端显示“奖励已过期”可能只是服务端 `311 任务未完成` 的文案映射，先核 1803 进度语义，不要用放开领奖时限掩盖。[dream-house-schedule-login-20261118.md](dream-house-schedule-login-20261118.md)
- 附加账本（Week Hunt、希望树返利）在活动关闭或周期结束时只跳过记账，不能否决仍在开放的主购买。[limited-recruit-gift-week-hunt-20261110.md](limited-recruit-gift-week-hunt-20261110.md)、[wish-tree-rebate-cycle-20261108.md](wish-tree-rebate-cycle-20261108.md)
- 许愿树和每日特惠创角时清空模板的模块 165/108。返利必须从该角色真实订单验到 91701，早于开服或创角的空周期不能当作已参加。历史补买逐档核对开服、订单和同业务日组件占用；额度展示与扣款前使用同一日期集合。[W7](daily-discount-rebate-and-makeup-20261129.md)
- 客户端会定时轮询的读取命令不是预留接口；缺实现时返回真实聚合或空状态，不能无条件拒绝（105702 全服活跃值）。[activity-server-vitality-20261111.md](activity-server-vitality-20261111.md)

### 5. 活动版本与奖励

- 版本号、活动 ID、表 tid 是不同概念：31053 的参数是版本，31052.ids 是 `UpStarGift.tid`；`gift=0` 才是免费任务奖励，`gift>0` 必须走 RechargeMgr。[up-star-gift-20261111.md](up-star-gift-20261111.md)
- 发奖前核对静态表与 `award_bin`，按真实英雄/魔灵/精灵养成数据判断达标，不能只看活动行是否存在。

### 6. 网关与命令

- 用户报“服务器错误”时先查 `events.jsonl` 的真实 type/seq 和旧响应；`unsupported_command` 通常只是缺 handler，不能凭界面猜接口（2001 头像排行）。[avatar-rank-info.md](avatar-rank-info.md)
- 新 handler 按 `agent/workflow/interface-catalog/` 的 schema 解码请求，字段名和类型以协议和客户端 Lua 为准。
- 空服启动只能跳过依赖角色的预载，不可返回永久残缺的服务接口；首号创建后同一进程须正常使用所有功能服务方法。模块 3 的登录遮罩先操作序列化副本，再还原 ETF，不改库内位图。[EL1](empty-realm-login-mask-20261118.md)
- 共享 SDK 会话每次按配置路径检查，覆盖启动时缺失、文件移除和主服重建。跨服账号 ID 用稳定的外部 UID 派生，避免主服重置后其他区服角色被重新绑定。[L2](realm-reset-sdk-sessions-20261128.md)

- 网关源码变动后运行 `npm run check:command-dispatch`。如只有指纹过期，使用仓库生成器刷新，并核对命令所有者和统计结果。 [B17](artifact-active-cast-20261128.md)
- 给已有角色加账号密码入口，先只读核对实时单元、区服、旧 `account_id` 和角色特征。`accounts.login_code` 不是鉴权；凭据校验后重核角色归属，复用旧 ID 签发会话，不调整 QuickSDK 映射、不创角。`/user/login` 凭据拒绝须按实际 Android SDK 返回 `200/1002`、空结果且不生成会话（非 2xx 会丢正文并报网络错误），错误签名和无效 token 保持 401；私服日志只记固定原因类别，不记录账号/密码/摘要/token。[S4](sdk-existing-role-password-login-20261205.md)
- 公网/私服 APK 改址按文本、全部 DEX（`getOauth`/`getStatusUrl`）、编译资源、双 ABI Lua 与 `assets/update.txt` 全量 bundle 清单分层复核；支付回归须在龙晶替代支付功能已开时实跑双 ABI 分流，确认足额券优先走代金券并核对订单道具变更与代金券赎回记录。[B18](apk-bundle-manifest-coverage-20261202.md)、[S2](sdk-login-endpoints-20261204.md)、[S3](apk-private-endpoint-coverage-20261205.md)、[W9b](voucher-payment-priority-20261205.md)

### 7. 验证与发布

- 组件测试、临时 TCP、部署、APK 真机是四个不同等级；记录里必须写清哪一级通过，不能把组件通过写成可玩验收。
- APK 修改前先备份当前可用包并核对 SHA256；验收通过后更新 `apk/README.md`；未验收构建不得标“可用快照”。
- 操作实时服务、运行库或设备前先读当前状态文件和进程，不继承旧 PID、旧路径和旧通过数字。
- systemd `Type=simple` 报告 PID 后仍可能处在权限切换中。探测返回 `EPERM` 时继续等待同一 PID 的就绪文件并校验状态，检测到退出或超时再回滚。[L3](realm-deploy-systemd-startup-20261128.md)
- 空服发布门禁必须用临时空库、真实 SDK 会话与 `909103` 验证首号和重登完整回包；端口、握手、区服列表与 SDK 200 不代表可登录。[EL1](empty-realm-login-mask-20261118.md)
- 空服在首个账号建立前也必须能够重启；`empty-realm-v1` 标记写入必须幂等。回归要按“空库首次打开 → roles 仍为 0 时关闭 → 同路径重开”验证，不能只测首次创建或已有角色后的重开。[ER1](empty-realm-restart-idempotent-20261121.md)
- ADB/iptables 恢复必须对“已经没有目标资源”幂等；对已经清除的 reverse/chain 报错不能阻止其他资源清理和 `network-state` 状态归档。验收同时查退出码、实际规则和状态文件。[T1](local-device-restore-20261118.md)

- 已有区服保留存档的版本更新须单独切换 `release`，核对原开服档案、共用区服列表、数据目录和上线前的 SQLite 一致备份。新建或重开脚本会重建所选区服。 [命运一服发布记录](../public-deployment-20261110/20261128-combat-attributes-realm-1.md)

### 8. 文档与基线

- 当前源码为 R1 加[数值 R2](../../../docs/gameplay-operations/13-numeric-r2-amendment.md)、[技能 R3](../../../docs/gameplay-operations/14-combat-skills-r3-amendment.md)、[NPC 普攻 R4](../../../docs/gameplay-operations/15-npc-normal-r4-amendment.md)、[普攻选敌 R5](../../../docs/gameplay-operations/16-normal-targeting-r5-amendment.md)、[优先整排 R6](../../../docs/gameplay-operations/17-priority-row-r6-amendment.md)、[同类排攻与条件被动 R7](../../../docs/gameplay-operations/18-hero-skill-target-r7-amendment.md)与[新服排期 R8](activity-opening-versions-20261128.md#r8-新服版本选择增补)，另见[新手与英雄羁绊 R9–R10](../../../docs/gameplay-operations/12-final-rule-baseline.md#battle)、[圣器属性 R11](artifact-combat-20261128.md#r11-圣器属性与上阵技能增补)和[圣器施放 R12](artifact-active-cast-20261128.md#r12-圣器主动技施放)。实际部署版本另核。旧规划、旧 defaults 与导出副本不能覆盖现行基线；冻结实例和历史 SHA 不追改。
- 新证据改变推定必须升级 R 版本，不混改已冻结实例。

### 9. 英雄属性与战斗数值

- `GetHeroStarAddAttrTid` 的参数为星级、品质、升星小段，索引为 `min(star,5)*10000+quality*100+star_progress`，与阵营无关。低星 `*_sum_add` 是累计平值，高星四维是百分比；基础成长除以 100，百分比才除以 10000。必须从原消费者核对参数和单位，禁止仅凭字段名推断。[vell-basic-attack-attributes-20261116.md](vell-basic-attack-attributes-20261116.md)
- 属性缓存必须包含 `star_progress` 等全部实际贡献字段。回归固定原数值并覆盖阵营独立、小段升星、成长和高星比例，禁止把错误的当前输出写成正确期望。
- `attribute-service.mjs` 的 `addExchangedSources` 必须对 `exchange: []` 的直接 `AttrType`（全表 103 条，如圣装附带的 `13` 增伤、`11` 暴击、`12` 暴伤、`23` 减伤）回退映射 `[sourceAttr]`，与 `captainFightAttrs` 一致，严禁因 `exchange` 为空抛 `Exchanged attribute target missing` 阻断 `1312/1313/1316/201`。[AT1](attribute-direct-exchange-fallback-20261206.md)
- GM 数值发布在事务提交后切换属性表并清除已缓存的阵容结果。回归先命中 `1316` 缓存、开战，再发布并复查同一连接的属性、原战报及结算。技能按效果序号改倍率，同号追加动作须保留自己的倍率。 [GM2](hero-number-publish-20261129.md)
- 属性到主线/PvP 战斗的每次对象转换都要保留基础暴击、暴伤和阵营；明确的 0 不得被职业默认值覆盖。战报复用完整权威战力，不能只拿四维重算。[B2](combat-numeric-projection-20261117.md)
- 养成测试必须验证扣料后的属性或技能结果；专精等级逐行累计、专精突破只取当前累计行、突破天赋逐级累计，并按 AttrType.exchange 处理聚合属性。[B3](hero-development-attribute-sources-20261117.md)
- 明确传入技能列表的战斗主动只允许同号效果，禁止按目录 `Ultimate` 借稀有或其他状态技能。回归要装配真实角色、解码实际出招并核对执行选择，保留薇尔同号治疗对照。无同号效果仍是兼容，不算原版。[S01](hero-skill-corrections-20261119.md#s01-普通主动串技复发复盘)
- 主线、引导和 PvP 从 `FightTable.Ability.type` 查动作类型，不按十进制首位或显示 `type_des`。必须同时回归首位是 2 的被动和首位不是 2 的主动；无主动不制造出招或扣怒气。[S02](hero-skill-corrections-20261119.md#s02-动作类型复盘)
- 离线技能目录必须执行受限的生成表构造语义，逐行对原槽数组；数组逐成员建引用，不将总行数相等当完整。原类型元数据与推断效果分开，不用元数据生成虚构倍率。[S03](hero-skill-corrections-20261119.md#s03-原引用丢失复盘)
- `AbilityLevel` 的正等级是换号参数，不只是可用布尔位。按 `floor(id/10)*10+level` 核对完整档位，并同时检查 1316、主线和 PvP 的回放 ID。[S04](hero-skill-corrections-20261119.md#s04-技能档位复盘)
- `UpStageTalent` 从 1 到当前突破取技能，禁止把整份目录 Passive 作为兜底。必须同时验证没突破不注册、突破后下发/触发，并用合法突破状态构造战报测试。[S05](hero-skill-corrections-20261119.md#s05-突破被动复盘)
- 专精首次突破即给技能，指定 `mastery_ability+mastery_break-1`，不依赖 `mastery_level>0`，不借相邻档效果。回归同时测等级 0 的第 1 档和切第 2 档。[S06](hero-skill-corrections-20261119.md#s06-专精档位复盘)
- 稀有被动按 `hero.rare` 查 `Rare.skill`；目录显示为 `Ultimate` 不改变原 type 3。必须测未稀有不触发、稀有实际触发和普通主动不被替换。[S07](hero-skill-corrections-20261119.md#s07-稀有技能复盘)
- `661` 的 `diff`、异变配置 `mutant`、稀有 `rare` 是独立 state。新增装配输入还要纳入 1316 缓存与战报；不能只测试扣料或列出占位效果。[S08](hero-skill-corrections-20261119.md#s08-异化技能复盘)
- `hero.mutant` 必须匹配 `HeroMutant.belong_hero`，不得用任意非零值触发。缓存、完整和简要战报都要验证未变、错属及合法三态，并至少核对一个实际效果。[S09](hero-skill-corrections-20261119.md#s09-异变技能复盘)
- 天极按角色基础品质 60/70，不按 `rare` 或养成后的品质。原 `type=2/run_type=5` 与普通主动分别选 ID、扣资源；缺定义/消耗不能改用怒气。测试须同时覆盖双槽共存、目录误标/缺失以及追加动作的实际报文 ID。[S10](hero-skill-corrections-20261119.md#s10-天极技能复盘)
- 没有玩家持久成长状态的敌阵必须显式传 `skills: []` 或经已证 NPC 装配，不能省略导致按 TID 载入玩家目录。保留同 TID 双边实战对照，以及不靠错误被动的正常胜败检验。[S11](hero-skill-corrections-20261119.md#s11-精英注入敌阵复盘)
- NPC `type=1` 普攻的具体 ID 有同号独立效果时不能仅下发正确 ID 后走职业兜底。验证实际执行及 `101/106` 伤害，同时保留无证普攻和同外观玩家被动不混入的反例；复现失败以真实阵容、等级和发布版为输入。部署未提交热修时需校验发布包实际含补丁，保留区服配置和一致备份；上线健康检查不能代替 APK 实战。[B4](journey-2-1-npc-normal-20261121.md)
- 默认单体普攻不按职业绕前排或找最低血量。兼容与目录两条路径要同时断言对位、其他存活前排、前排全灭后排，并在真实关卡核 `101.aim_list` 与 `106.harm_list`。技能自带目标不覆盖，不能只验伤害倍率或用“击中一人”代替站位断言。[B5](journey-normal-targeting-20261121.md)
- “优先活前排整排”不等于“固定前排范围”。格蕾丝两档与兼容路径回归都要核 `101/106` 的前排在场、初始为空、先阵亡三个状态；同次施法的多段效果锁定该排，不临时跨排，显式后排、我方前排、固定位置被动不套回退。[B7](grace-front-row.md)
- 同号的原文也可能复制别的角色名称和机制。保留按 `AbilityDes` 原键取得的证据，但不能据此注册效果或借另一形态；隔离项要验证装配、效果转换、钩子和正常角色对照。[S12b](hero-skill-corrections-20261119.md#s12b-千千结天极错属复盘)
- 同类整排主动按同号效果逐一筛查，伤害与同目标减益共用该次选定的排；两段伤害须用致死首段验证不起第二排。[B8](hero-skill-target-and-condition-audit-20261122.md#b8-同类排攻)
- 条件被动按受击或受疗前实际对象、站位、职业、血线和行动类型求值；在场队友变动与增益移除要即时反映。不是常驻无条件属性，也不能将被动自身作为增益、发出获得增益触发或被驱散。[B9](hero-skill-target-and-condition-audit-20261122.md#b9-条件被动)
- “友方普攻/绝招回怒”不能只测施法者自己出手。要用友方与敌方、普攻与普通终结技、天极反例，确认只给存活持有者回怒并出现在实际动作的 `116`。[B10](hero-skill-target-and-condition-audit-20261122.md#b10-友方动作回怒)
- 三消普攻/怒气技由独立 `Ability.type` 匹配当前 `UpStar` 或 `NpcAbility`，不能发共享引擎占位 ID `1`（棋盘技）。要解码实际 `115006`，核对升星换号、NPC 不变及旧战报字节不变。[S12a](hero-skill-corrections-20261119.md#s12a-三消技能-id-复盘)
- 原文案复审须以同 ID 原 `AbilityDes` 行与语言表连接，禁止使用目录里的克隆键冒充原证据；无行明示，名称、文案、执行分别比较。[S12c](hero-skill-corrections-20261119.md#s12c-文案审计来源复盘)
- 移除未经证明的毒伤时不得把整个技能换成另一专精。状态附加按本次动作的实际目标，验证概率只掷一次、层数增量到顶、持续回合和天极不误触发；没有证据不补毒伤倍率。[S12d](hero-skill-corrections-20261119.md#s12d-狂暴玛丽恶性疗法复盘)
- “释放终结技时额外增加暴击/暴伤”必须在该击之前生效，动作后消费，不等同追加伤害或跨回合叠层。付费和免费普通终结技都测，另测普攻、天极及独立触发不继承。[S12e](hero-skill-corrections-20261119.md#s12e-终结技暴击专精复盘)
- 专精后排增益须实测己方前后排与敌方同位置，不可套用常用自身增益或敌方后排目标选择。[S12f](hero-skill-corrections-20261119.md#s12f-糖果侦探伟大创造复盘)
- 暴伤减免不是暴伤，己方全体不等于自身。记录并比较实际战斗对象、属性键、幅度和时长，不只测技能是否有触发。[S12g](hero-skill-corrections-20261119.md#s12g-梦语预言梦境复盘)
- 两招原文相同仍有独立原行。目录的 `tid/type_des/show_name/skill_icon/text/detail_text` 按 ID 逐字段验；克隆或补元数据不得静默改执行效果。[S12h](hero-skill-corrections-20261119.md#s12h-原行元数据复盘)
- 补同号主动须在主线/PvP 装配并打出，不只检查技能下发；防御力真伤按施法者基数和生命上限截断，前后排和封顶前后都做对照。[S12i](hero-skill-corrections-20261119.md#s12i-露奈尔猩红领域复盘)
- “前 N 回合”须同时断言每回合实际承伤及第 N+1 回合复原；不能用每回合叠永久减伤代替。逐目标的状态种类缺证时不填常数伤害，实际战斗要能检测该伪伤害是否残留。[S12j](hero-skill-corrections-20261119.md#s12j-爱蜜莉迷情复盘)
- 玩家普通主动缺同号目录定义时，即使包内 ID 正确也可能套用职业攻击和护盾。原分档需做前后排实际受击、伤害倍率、本击增伤与无额外盾的对照。[S12k](hero-skill-corrections-20261119.md#s12k-鼠鼠埃文一锤定音复盘)
- “降低伤害减免”须修改受击目标的减伤，而非给施法者加攻击或降低全体防御；比较队友对受击与未受击对象的实际伤害，并验到期复原。[S12l](hero-skill-corrections-20261119.md#s12l-兔兔瑞贝卡普通主动复盘)
- 同 ID 普攻的物理/魔法、单体/列和倍率以原文分类，不以职业推断或只核对包 ID。资源条款要打出伤害、再实际消费该资源测试；列选敌无证不并入单体。[S12m](hero-skill-corrections-20261119.md#s12m-普攻同号单体规则复盘)
- 天极扣点匹配原文“一人”与“1人”，不拿怒气替代。每回合首次普通终结技不等于所有 `useSkill`；实际事件同时比较敌方天极和怒气，同回合重放不能多扣。[S12o](hero-skill-corrections-20261119.md#s12o-绮梦蜜雪儿潜能蕴养复盘)
- 修战斗不能靠错招维持旧样本固定胜率，也不能后台加级或改怪防红。新手通关用例要保留真实失败及损失，再用已获得资源执行正式养成，验对手不变、重开和后置领取。[S12p](hero-skill-corrections-20261119.md#s12p-新号二章一关复验)
- 同号群攻概率扣怒必须在受击目标组验证伤害、触发和未触发、怒气同步及天极不变；定向群攻还要验组外不误伤、不扣怒。目录存在与报文同号都不能代替实际伤害和资源断言。[S12q.1](hero-skill-corrections-20261119.md#s12q1-吟游诗人无弦咏叹调复盘) [S12q.2](hero-skill-corrections-20261119.md#s12q2-猎魔人暗黑榴弹炮复盘)
- 主动描述的“附加暴击率/无视防御”必须只进本击计算。回放要覆盖非零防御下暴击和非暴击，以及同一场下回合普攻未借前一次加成。[S12q.3](hero-skill-corrections-20261119.md#s12q3-赏金猎人致命子弹复盘)
- 多段终结技验同一次出招下的逐段事件、暴击和首段击杀，不用翻倍一击代替，不从原目标组之外补目标。[S12q.4](hero-skill-corrections-20261119.md#s12q4-灵刃艾莉锋刃之舞复盘)
- 治疗上限区分施法者与被治疗者的最大生命；整队终结技要验证治疗实际量、队友抗暴/免伤分别生效和免伤到期，不拿专精的暴伤减免顶替。[S12q.5](hero-skill-corrections-20261119.md#s12q5-梦语睡饱饱喽复盘)
- 入场盾不属于终结技施放，开场和到期各自发独立 `109`，不造 `ab_tid` 动画；只扣该盾未消耗余额。前排攻击与自身免伤要分别验，不能把自身加入攻击目标。[S12q.6](hero-skill-corrections-20261119.md#s12q6-女仆格蕾丝饮茶先啦复盘)
- 以击杀为前提的追击只能由该招直接伤害触发，每次独立动作但同用技能 ID；验非致死、两次上限、多于两次和未装备异变。不用无条件额外伤害模拟“解上限”。[S12q.7](hero-skill-corrections-20261119.md#s12q7-影之菖蒲杀意暴走复盘)
- “本次”暴击率写在该技能的伤害效果上，不写成长存属性。跨前后排断言群攻的暴击与未暴击，并用下一回合普攻断言不继承。[S12q.8](hero-skill-corrections-20261119.md#s12q8-爱心射手爱心箭雨复盘)
- 群伤附带概率削最终减伤时，首击、各目标中或不中、后续承伤和到期分开验。验到期须确保未回满怒气重放，不能拿重新挂上的 debuff 当成未过期。[S12q.9](hero-skill-corrections-20261119.md#s12q9-铁拳莫林撼地重拳复盘)
- “攻击力”和“最终增伤”是两个不同数值，不能合并为一个倍数。持续到战斗结束的可叠加削弱须验不刷新也不消失，且多放一次不会突破层数；旧角色目录总数不作效果证据。[S12q.10](hero-skill-corrections-20261119.md#s12q10-黑鸦女爵群鸦风暴复盘)
- 群疗和单体增益须分开取目标；最高攻击只在存活己方比较有效攻击。验治疗未触顶与已触顶、敌方攻击更高、受益者伤害及三层上限，不拿技能总数代替。[S12q.11](hero-skill-corrections-20261119.md#s12q11-咩咩医生煦日之怜复盘)
- 治疗倍率可以大于 100%，和按施法者生命算出的上限是两个数。低血提升看受治疗者，严格验证低于、恰好等于和高于阈值，并解码实际恢复量。[S12q.12](hero-skill-corrections-20261119.md#s12q12-深海歌姬生命之歌复盘)
- 随机多目标须逐动作只抽一次，动作前预览、101 声明、106 命中与 116 扣怒都复用同组；用敌人数大于目标数、不同种子和同种子重放校验。目标组通过不等于扣怒取值规则已获证。[S12q.13](hero-skill-corrections-20261119.md#s12q13-随机目标回放复盘)
- 单体治疗兼净化必须锁同一受疗者；回归应使治疗改变血量排序，检查仍只净化原目标一个减益、不清增益，106 恢复与 103 层数移除一致。[S12q.14](hero-skill-corrections-20261119.md#s12q14-啵啵水母治愈泡泡复盘)
- 有消耗的普通终结技先扣怒气，不能在自己的回能效果后清零；同时测目标为自身、圣堂队友和非圣堂队友，区分职业回能与本技能，免费终结技和天极维持独立通道。[S12q.15](hero-skill-corrections-20261119.md#s12q15-薇尔公主驾到回能复盘)
- 回能减少要区分一次扣怒与后续回能倍率；分别验证受击和普通行动增量、未中目标、到期后恢复以及怒气 `116`；不影响天极，不造减益图标。[S12q.16](hero-skill-corrections-20261119.md#s12q16-抱抱信使爱之抱抱复盘)
- 等额防御转移按同一次施法的防御快照逐目标封顶，不让先收到的防御抬高下一目标上限，也不在双方分别放大转移值；回归需验双方实伤、未命中排与到期。[S12q.17](hero-skill-corrections-20261119.md#s12q17-影盾骑士怒火冲锋复盘)
- 技能 `{0}` 等占位先按原 `AbilityDes.feature` 的顺序关联 `AbilityBuffDes`，保留模板和来源，描述 ID 不当战报 Buff TID。减伤要验证是输出还是承伤改变，并跑到到期。[S12q.18](hero-skill-corrections-20261119.md#s12q18-辉光神女教宗圣礼复盘)
- “附加真伤并等额治疗”应限定伤害来源为该段真伤，不能读取整次动作合计。验证目标与施法者不同血量、封顶、真伤未发生、独立的回血 Prompt。[S12q.19](hero-skill-corrections-20261119.md#s12q19-流沙王子聚沙成塔复盘)
- 有原文的回合初持续伤害不走回合末通用计时，伤害来源与受害者用不同生命上限验封顶；用连续两次扣血、到期/死亡、`101/106/102` 及不额外回怒钉住，不能仍用无依据的毒伤夹具验生产技能。[S12q.20](hero-skill-corrections-20261119.md#s12q20-狂暴玛丽噬骨之毒复盘)
- 永久输出削弱用敌方实际出手验证，分开查未命中后排、跨回合、上限层及再施放，不用伤害浮字或目录状态名代替。[S12q.21](hero-skill-corrections-20261119.md#s12q21-伊比利斯启示降临复盘)
- “伤害后施加三层承伤”先验首击未经增幅，再用队友打出实际承伤，验三/六/六层与到期；单独区分技能描述、战报 Buff ID 和其他模式同名状态。[S12q.22](hero-skill-corrections-20261119.md#s12q22-银爵艾伦四步将杀复盘)
- 一个状态同时改多项时共用层数、持续期和存储项；分别断言不暴击伤害、暴击伤害与翻转临界掷骰，别把三项加成当成三层。[S12q.23](hero-skill-corrections-20261119.md#s12q23-罪欲夜影无情鞭挞复盘)
- 多目标概率持续伤害验同一场内的触发与未触发、不同血量封顶和到期，不把兼容普攻误当持续扣血；没有专用战报证据时用通用持续伤害 Prompt，不借另一状态的 ID。[S12q.24](hero-skill-corrections-20261119.md#s12q24-天启之子时间炸弹复盘)
- 回合末回能不写进施放时的 `116`。验证回合位置、只作用己方、恢复上限、到期不再变化，并为实际回能另开 `101/116/102`；不能用服务端资源变化代替回放同步。[S12q.25](hero-skill-corrections-20261119.md#s12q25-龙之澜明月潮生复盘)
- “无法回复能量”不等于把现有怒气清零。要同时检查兼容伤害、目录伤害、给能及追加动作入口；用未中对照和到期后复验，不拿眩晕 ID 代替原状态。[S12q.26](hero-skill-corrections-20261119.md#s12q26-圣棺裁决圣棺之审判复盘)
- NPC 不能用裸表预警计运行故障。先连接 Section/Fight/Team/Fighter、合并 `add_ab`，区分无战斗和多队以及实际进引擎的单队；只核动作引用不算验证倍率。[S12r.1](hero-skill-corrections-20261119.md#s12r1-按真实遭遇核-npc-动作引用)
- 三消没可验证的棋盘及结算规则时，事务前拒绝开局、交换、重试和就绪，不能按普通战斗胜负发奖；回放独立用已有字节，不能以造新局测试旧局读取。[S12s.1](hero-skill-corrections-20261119.md#s12s1-三消借普通胜负复盘)
- 技能修复后，目录回归按原 type 检验动作档，另断言原被动占位不混入；TCP 按行动 ID 关联真实出招、目标、伤害及资源，不以旧占位护盾的包序作为正确答案。[S12t](hero-skill-corrections-20261119.md#s12t-技能变更后回归断言复盘)
  修改单角色时必须加跑对应 `hero-*-skill-validation`（若有），不能只跑共享技能回归。异变检查击杀后真实追加及次数门槛，不固定目录/触发总数，不要求注册已撤掉的伪追击。[S12t.1](hero-skill-corrections-20261119.md#s12t1-旧目录数量与异变假追击复发复盘)
- 读“2段57%”这类文本时，段数和 `%` 紧前的倍率分别看，不能取整句首数字。误报消失还要保留真正缺伤害的诊断。[S12u](hero-skill-corrections-20261119.md#s12u-多段伤害倍率审计复盘)
- 原 `FightActionData.SetFatHarm` 拒收同一行动的第二个 `106`。回归先按行动 ID 断言包数，再查各段伤害/治疗、来源、目标和 HP 快照；只摊平 `harm_list` 会漏掉回放错误。[S12v](hero-skill-corrections-20261119.md#s12v-同行动伤害包复盘)

- 初始两英雄的编队羁绊从 `Fetter.lineup_args` 和 `FetterEffectLineup.attr` 计算。回归同时校验同队增减伤、单人或对侧不触发、战报初始属性与实际伤害。单独通过 `654` 收集羁绊测试或看到 `assist_list` 均不足以验证伤害。[B11](journey-starter-fetter-20261128.md)
- 英雄羁绊按整张配置表检查来源和实际消费者。图鉴逐槽且读取后备持有，阵容按当前一方出战列表，助阵校验绑定、所有权、星级和未出战。缓存必须包含后备持有及助阵星级，回归需同时断言 1316、201 和实际数值公式，空属性的技能行须单独证实实际触发。[B12](hero-fetters-combat-20261128.md)
- 助阵羁绊 `Fetter.dragon` 的 `baseId` 编码为 `partnerTid * 100`（非 `heroTid * 100`），29 组 87 档的 `ability` 须在战斗引擎实装（混沌/超凡 UR 组 `attr` 全为 0，100% 效果在 `ability`），仅 `4040401` 两组错属汐夜文案按 S12b 隔离；主线 `Fight.lineup=76` 不得覆盖玩家在主线阵容 `type=1` 保存的 `fetter_tid`；新增闪避/命中判定仅在 `evasion > 0` 或 `guaranteedDodge > 0` 时消耗 RNG，避免漂移既有战斗种子；全 77 英雄高危技能缺失须通过 `PROPRIETARY_SKILL_RULES` + 实测 `simulateBattle` 与 `audit-skill-descriptions.mjs` 联合锁死。[AF2 / SK1](assist-fetter-and-skill-audit-20261205.md)
- 专有规则替代目录近似触发时，禁止在 `registerUnitTriggers` 阶段删除 `unit.triggers` 条目（会破坏 77 英雄静态触发计数回归），统一标记 `supersededByProprietary: true` 并在 `processTriggers` 跳过执行；对已有精确 `passive-action-start` 客户端动画的回合初/末目录触发（如露奈尔 `6103010109`、苏苏 `354020172`），专有规则只补增量条件而不覆写原触发；真伤倍率缩放必须加 `+ 1e-9` 防 IEEE-754 浮点向下取整少 1；涉及 `207` 结算的临时 TCP 测试须按 `msg.seq === seq` 跳过 `EN1` 异步 `seq=0` 体力推送包。[SK2](skill-refinement-142-batches-20261205.md)
- 圣器培养复验必须从模块 50 走到 1316、803、201 和实际战斗属性。养成与羁绊按英雄和团长的原字段归属，主动技按各队已上阵的对象、品质和星级读取。分别校验战报技能列表、释放、资源消耗和伤害作用域，期初技能的回合数验到结束边界。[B13](artifact-combat-20261128.md)
- 圣器主动技回归要等到团长施放，按同一行动 ID 核对目标、扣血或治疗、气势余额、槽位冷却和动作结束，并与备战结果比较。空槽保留位置，双组分别验收。银夜长弓按消耗档登记冷却，演出档每支箭保留自己的目标，整个行动只发一个 `106`。持续效果走自己的行动窗口，技能 ID 为 0。编队回归从 `208` 保存走 `909103` 模块 9 再进战斗，覆盖装备、空槽和卸下；`209` 显式复制也要核对。 [B17](artifact-active-cast-20261128.md)

- 天极值在原表 `FightTable.Attr[69]` 为“龙魂值”（`TID_FIGHT_ATTR_SOUL = 69`，`up_limit = 3`），客户端 `FightBloodNode:OnAttrChange` 仅靠 `116 pb_fat_attr_sync` 的 `attr_type = 69` 点亮天极豆；超凡生命靠 `118 pb_fat_cf_hp` 刷新。严禁只改内存 `proprietary.tianji` 而不发 `116/69`，回归必须解码实际 `pb_fight_report` 的 `116/69`、`118` 与 `init_attr`。夜璃 `2504010113` 须走 `priority-back-row` 后排选敌（空后排回退前排）并验证涂毒/同命归缚传导 `122`、虚像蛇影闪避 `210` 及专精潜伏退出同步。 [B19](yeli-skills-and-tianji-sync-20261206.md)
- 全 77 位英雄技能统一维护在 `personal-server/game/effects/heroes/hero-<tid>.mjs`，修改后必须执行 `node tools/sync-hero-skill-modules.mjs` 同步 `heroes/index.mjs` 与 `skill-database.json`，不得散改目录或在 `proprietary-rules.mjs` 重复内联英雄规则；自定义处理器与状态 ID 统一带 `h<tid>-` 前缀；敌方排攻一律用 `priority-enemy-row` / `priority-back-row` 避免空排打空；`proprietaryRulesFor` 已对同技能同 `kind` 的专属与全局规则去重，改动后必跑 `hero-all-77-modules.test.mjs` 与 `hero-skill-source-tables.test.mjs` 核验零冲突、零元数据差异及 S02/S10/S12b 红线。 [B20](all-77-heroes-per-hero-skills-20261206.md)
- 战斗基础速度严禁按职业或英雄索引区分（`compatibilitySpeed` 统一 100），默认回合顺序必须经 `buildTurnOrder(allUnits, firstTeam)` 在同速层内按阵位 `1→6` 双边交替（PVE 攻方先手、PvP 高战力先手），仅显式速度/优先级状态（如千千结先发制人、绮梦·蜜雪儿行动优先级-1）可改变先后。所有非 `MetadataOnly` 的天极技默认消耗 3 点天极值（S12b `2404040123` 保持隔离），满 3 点后必须由 `flushFullTianji` 在回合初、每次行动后及解控后立即先扣 3 点再施放且不占用正常回合；付费天极技的 `extra` 须为 `false` 以保留领域/回能/返点等 `ACTION_END` 钩子，同时专精 4 充能与普通回合复动须跳过 `actionType === 'tianji'`。回归必跑 `battle-turn-order-and-instant-tianji.test.mjs`。 [B21](turn-order-and-instant-tianji-20261206.md)
- 团长圣装主功能 `1319 (TID_FUN_LEADER_EQUIP)` 与招募 `1322 (TID_FUN_LEADER_EQUIP_DRAW)` 共用 `sysSwitch=175` 与 `955132601319`，严禁只开 `1322/1348` 而漏开 `1319`（否则 `RoleInfoShowNode._ShowDestinyLeaderEquip` 隐藏 6 槽位且客户端看不到已穿戴圣装），`gateway` 的 `extraForOpen(1319)` 须同步返回模块 `175` `pb_leader_equips_data`；服务端必须完整加载 6 张 `LeaderEquipTable`（`LeaderEquip/Grade/Type/Level/StarAttr/Intensify`）按 `LeaderEquipAttributeMgr` 1:1 计入 `1316`（含模块 175 缓存键）、`803` 与 `201`（忽略 `108` 评分展示项、未穿戴背包不生效、副属性按 `second_attr_effect` 分流英雄 `2`/团长 `1`）；穿戴与槽位升级须同步 `slot.equip.level`，强化 `98405` 须写入真实 proto3 字段 `intensify_info.intensify_level`。回归必跑 `leader-equip-attributes-and-open.test.mjs`。 [B22](leader-equip-slots-open-and-attrs-20261206.md)
- 噩梦之旅（`EliteMission`）的 4,585 关与 90 Boss 的敌方配置完整存在于客户端原版 `FightTable.Fight.{1500..1504,1590}` / `Team.{1500..1593}` / `Fighter.{150,159}` 分片中，严禁再以旧注释声称 `def_team` 为空而拒绝 `201`；`elite-mission-battle` 默认从 `EliteMissionFightTable.data.json.gz` 解析全部 4,675 场（41 章起 2/3/4 队及全部 90 Boss 走 `MULTI_FIGHT_ORDER`、`team_count = atkCount * 100 + defCount`、`report.type = fight.type`），同时区分 `STM_TYPE_ASYNC=0`（207 结算）与 `STM_TYPE_SYNC=1`（201 秒杀立即结算且 `report.finish=true`），Boss 解锁须校 `open_chapter` 末关通关，且 `boss_bin`/`box_award_bin` 一律用 `rawBitBlock`/`readRawBitBlock`。回归必跑 `elite-mission-fight-tables.test.mjs`。 [EM1](elite-mission-fight-tables-20261206.md)
- 单服登录模块 `63`（`pb_cross_login`）不能只硬编码 `cross_type = 1/2`，必须同时动态扫描全部当前运行 `ActFrame` 活动的 `ActFrameType.cross_type > 0` 与传统 `Activity` 活动的 `ActivityFunc.cross_type > 0`（如四极 `7`、神域 `9`、命运回廊战区 `11`、战区 `12`）并按 `crossType * 100000 + serverId` 下发单服组；星钻矿脉 `pb_diamond_vein_act_login` 须按 `Version.build_type` 物化全部 `Build` 地图且 `109001` 严禁忽略 `request.value` 返回 `map_id=0`；`ShopTable.ShopPeriod`（`501..534`）的 `pb_shop_period.period` 必须与商品库号 `itemLib = floor((tid % 1e7) / 1e5)` 解耦——对 `ShopTable.Main` 配有 `get_extra_func = *.GetVersion` 及官方抓包模块 `14` 已证的活动周期店（如 `502/504/507/510/514/534`），`period` 必须填当前活动 `Activity.version`（如命运回廊 `181028` 为 `period = 4`、`itemLib = 5340001 % 10000 = 1`、`act_id = 0` 省略）并同步预载进登录模块 `14`，严禁用商品 `tid` 第 4–5 位钳制 `period`；`same_with_pre=false && need_copy_when_empty=false` 的独立多队玩法（如命运回廊 `lineup=159`，`fight_team_count=3`）在角色存档缺失或有效非空队数不足 `fight_team_count` 时，须于登录期自动补齐全部 `1..fight_team_count` 支跨队不重复英雄的队伍（不得只填第 1 队，也不得覆盖已完整的多队手动编队）。 [DV1 / DP3 / DP4 / SH2 / SH3](diamond-vein-corridor-shop-period-20261223.md)

### 10. 数量与协议边界

- 数量按原 protobuf 字段分别限制 int32、uint32、int64；`protobufjs.fromObject` 会截断越界值，编码成功不能代替范围检查。既有值加奖励也必须检查总量；int64 UID 全程用 BigInt/字符串，不能先转 Number。[N1](reward-quantity-boundaries-20261117.md)
- 大整数必须沿发奖、养成查找、JSON/HTTP与显示整条链核对。数量尚为安全整数不代表乘面值后的金额安全；超出安全整数的JSON字段使用十进制字符串，显示直接格式化整数分。[N3](voucher-integer-precision-20261117.md)
- JSON回执必须递归恢复所有Buffer字段，不能只修new_bin而漏extra；第一次、重试和重开库后的响应必须一致且只扣料一次。测试显式建立合法开服日/门禁和真实公会状态，不恢复已撤回的虚构业务来满足旧断言。[N2](item-receipt-and-audit-fixtures-20261117.md)
- SQLite 的 int64 UID 列不能用裸 `SELECT *` 交给默认 Number 解码；查询用 `CAST(uid AS TEXT)`/`setReadBigInts(true)`，插入自增 ID 时单独读取返回行，业务层保持 BigInt 或十进制字符串。低 ID 可继续返回 Number，高 ID 必须返回字符串，禁止先转 Number 再查库。[N1](reward-quantity-boundaries-20261117.md)
- SQLite `StatementSync.run()` 即使只使用 `changes`，也会读取 `lastInsertRowid`。全服邮件批量写入须在 `run()` 前启用 `setReadBigInts(true)`，并用 `2^53` 以上的邮件编号做投递和重登回归。[GM1](gm-operations-state-20261129.md#长邮件编号复盘)
- 修复一个发奖入口不代表长 ID 链闭合；必须按“生成 → 执行命令 → 引用/消耗 → 重开库”反查所有下游服务。已验证的实例 UID 链路同样适用于邮件、拍卖、家园、三消、战报和英雄借用/租借。[N1](reward-quantity-boundaries-20261117.md)

### 11. 通行证进度与领取状态

- 通行证经验必须按客户端 `PermitCycleTypeBase.GetExp` 计算为 `基础经验 + buy_exp`；动态开服日经验和资源经验都不能绕过购买经验。[PT1](permit-day-exp-reddot-20261117.md)
- 客户端领取红点只检查 `receive_free` / `receive_permit`，不检查奖励数组。只要达到等级的对应轨道尚未领取，服务端就必须写入领取位；奖励数组为空时只跳过资源追加，不能跳过状态变更。[PT1](permit-day-exp-reddot-20261117.md)
- 新建账号必须显式清空 `pb_permit_info` 的全部账号字段和外层补偿日，不能以展开模板对象的方式只覆盖少数字段。[PT1](permit-day-exp-reddot-20261117.md)
- 2026-11-18 已随 `main@20dc167` 部署并通过进程、端口、启动日志与 SQLite `quick_check`；领取后红点和新号通行证状态仍须由用户做 APK 验收。后续操作先实时读取运行状态，不复用旧 PID。[PT1](permit-day-exp-reddot-20261117.md)

### 12. 客户端状态镜像与辅助接口

- 主线中途退出先按同连接对齐 `201 → 202/207`，校验首打与重打的战报内容。客户端 `OnLeave` 在 `Fight.exit=false` 时仍可发送强退，服务端须保留匹配的原战报，结算由合法 `207` 提交。回归验证原包重试、结算幂等、编码回滚和 `exit=true` 的放弃。客户端关场原因需对照 `OnLeave` 与 `OnClose` 堆栈。[B15](journey-40201-force-exit-20261129.md)
- 首打中断的复现保留未完成的原引导和事发养成。将 `8000` 的实际检查点和设备堆栈对齐，区分节点点击、自动完成、异常跳过和主动退出。4-2 的 `exit=true` 及正常放弃路径纳入验收。[B16 待办](journey-40202-interruption-todo-20261129.md)
- SDK 辅助地址要核实真实目的地址、HTTP 方法及精确路径（含末尾斜杠），并把网关业务错误与 HTTP 失败分别关联到界面。`/ad/api/ip_address//` 本机 GET 200 不代表客户端实际请求命中；实采出现过 POST，19:04 外部探测 404 未阻断 19:10 进服。[S1](sdk-ip-discovery-404-20261118.md)、[E1](entry-display-config-error-20261111.md)
- 任务进度先看 `TaskType` 的 `progress_type`/`progress_fun`。`ONLY_STATE + progress_fun=0` 的状态进度为 1，不得附加选英雄、选宠物或战斗计数；修复时必须审计该 Type 的全部调用点，并覆盖首次领取、重复领取和重开库。[M1](only-state-task-state-20261118.md)
- `pb_mission.mission_id` 与 `pb_elite_mission.mission_id` 均表示“最近已通关关卡（含本关）”，章节通关数与已通关节点判定必须使用 `<=`（含本关），并在“末关前一关拒绝、末关当关通过”的精确边界测试；直接读 LuaJIT `.data.lua.bin` 的加载器须执行 `TSETB` 等直线构建指令还原嵌套奖励数组，不能只读 `TDUP` 常量模板。[CT1](chapter-common-task-claim-20261203.md)
- 圣器共鸣 `37069` 客户端实传 `ArtifactTable.Fetter.tid`（非圣器 tid）；钻石基金模块 532 购买与登录回填必须同步生成当前已解锁天数的 `day_award` 并在 `93201/93202` 领奖后迁入 `day_award_history`，空 `day_award` 会让客户端把全部天数显示为已领取；**2026-12-27 复盘**：严禁用未合入 `main` 的并行工作树文件覆盖 `/data/game/realms/1/release/`，部署前必须在目标发布目录直接跑远端对应专项测试校验文件与 `origin/main` 一致。[AF1/DF1](artifact-fetter-and-diamond-fund-20261204.md)
- 图鉴一键提升 `645` 须循环推进至拥有上限；热门阵容 `receive_award` 位图按 0-based（`awardId - 1`）由 `reward_claims` 重建；`res_type: 1600` 战令经验货币（如 `401600`）需注册货币处理器并由日常活跃同步发放。[BF1](batch-five-live-fixes-20261204.md)
- 引导 MethodScript 等待 `GuideNodeEnable` 时核对实际打开的表单和目标 step 日志，不能用大厅字幕代替成功证据。`364070` 的节点 `955` 由冒险笔记表单注册，旅途地图不是该表单；非持久化 step `205020` 无 8000 请求属正常，不改库跳过。[G6](guide-adventure-node-955-20261118.md)
- 兔兔助手高级版“开始处理”先发 `88901 req_assistant_set_func`（无自定义失败回调），服务端须按 `AssistantTable.Func` 持久化到模块 `151` `pb_assistant_data` 并返回 `pb_assistant_setting_back`，不能再由 `benefit-commerce-service` 统一拒 5。`pb_count_flush` 字段为 `flush_time`/`count`，须通过同日限次与跨日重置 TCP 回归核对。[RA1](rabbit-assistant-config-error-20261206.md)
- `RankTable.Config` 到 `RankTable.TypeConfig` 的外键是 `config.type` 而非 `rankId`，且 `max_rank=0` 表示无上限不能截断为 1；冲榜积分道具（`SprintRankTask.rank_score_item`）、小游戏活动积分（`minigame_act_state`，含烘焙小屋 `439-442` 及日榜跨 05:00 清零）与已落地的进度榜须由 `rank-service` 权威同步，世界 Boss `91803` 不得硬编码 `self_rank=0`。[RK1](activity-leaderboard-rules-20261206.md)
- 星魂圣殿（`SoulTrial`，模块 `141` 双槽 `[pb_soul_trial_role, pb_soul_trial_poker]`）走 `201/207`（`type=71`，`req` 为 ETF 整数 `trialTid` 如 `40001`，`fight_tid` 为 `1710001..1741000`，`stm_data` 为 `pb_soul_trial_fight_rsp`）；须全量提取 `SoulTrialFightTable`（4000 场 `Fight`/`Team`）并在 `soul-trial-service` 独立持久化 4 阵营 `pass_tid` 与按 05:00 业务日恢复的 `left_times`（翻牌日切不得覆盖战斗进度）。[ST1](soul-trial-battle-and-module141-20261206.md)
- 星魂宝匣（`92201`，模块 `525` `pb_hero_blazon_draw`）客户端已剥离 `DrawTable.Group[3201..3204]`，须使用 `HelpTable.ProbabilityPreviewType[11711..11714]` 的 53 项精确概率池并同步模块 `525`；星魂技能（`88955`，模块 `152`）的 `tid` 缩放为 `100`（`source * 100 + star`，`0..10` 星，0 星为未激活占位行），必须允许从空 `skill_list` 直接激活 1 星并连续升至 10 星，严禁用 `10` 做缩放或要求前置 `star=0` 占位行。[HBZ1](hero-blazon-scroll-and-chest-20261206.md)
- 圣装分解（`98404`，`LeaderEquipCmd.req_leader_equip_dissolve`）客户端 `LeaderEquipDissolveForm` 发送的是批量 UID 的 ETF 列表（非单 UID），必须原子校验并删除整批，且按 `LeaderEquipTable.DismissConst[1].dis_item`（`514002`）与 `Star[grade*100000+quality*1000+star].dismiss_num + Intensify[tid*1000+intensify_level].dismiss_num` 真实发奖。[LE2](leader-equip-dissolve-batch-20261206.md)
- 支持显式轮换期次的活动服务（`GroupBuyAct`、`AccRechargeAct`、`BuySkinAct`）计算窗口与有效累充区间时必须优先使用 `calendar.occurrenceFor(actId, at)`，不得绕过 `calendar` 仅调 `activityWindow(...)`；`GroupBuyAct` 在 `schedule` 模式下须按 `versionGiftIds(act).length > 0` 筛选，避免误排掉 `v10..v14` 的 33 款直购皮肤版本。[SKR1](skin-activity-rotation-20261227.md)
- 七日指引（`46003`/`46002`）属于服务器周期活动，真实客户端只通过登录模块 `92`（`ActivityServerData.LoginParse → FirstWeekGoalMgr.LoginParse`）初始化版本与任务表，不认服务端主动 `3301` 推送；`synchronizeLogin`/`loginPayload` 严禁按 `FunOpen 1030` 过滤掉模块 `92` 的 `46003`/`46002` 行，`FunOpen 1030` 仅控制入口显隐与 `67004/67005/16005` 领奖/购买校验。[A7](first-week-goal-online-push-20261227.md)

### 13. 请求延迟与热路径

- 线上按同一连接和 seq 核对收到请求和准备回包的时间。记录排队与处理耗时，使用相同夹具、时钟和操作做基线与候选比较。临时 TCP 数据只覆盖测试机和服务端。 [PF1](server-latency-20261201.md)
- 单商品支付只使用订单对应的商品和账户。共享命令门禁先确认条件，再读取角色的权威功能位。按活动快照复用查询结果时，每个新请求重新核对当前活动和账号。 [PF1](server-latency-20261201.md)
- 登录模块只写发生变化的行，在事务内对照 SQLite 的当前值。回归覆盖模块更新、重开库、重复领取、限购和故障回滚。 [PF1](server-latency-20261201.md) 故障注入先确保本次操作确实会写目标模块，断言事务内其他写入一起回滚，撤掉触发器后操作正常。
- 新增配置表或 JSON 规则加载函数必须在默认路径做模块级缓存（注意 `tableAsset()` 每次返回新 `URL` 实例，默认参数常量须提取到模块顶层才能用 `===` 命中缓存；大体积原始 LuaJIT AST 解码为子表 `Map` 后须在 `setImmediate` 释放原始 AST 防多进程 OOM），严禁在战斗/请求热路径内无缓存调用 `fs.readFileSync + JSON.parse`（如 `3.4 MB` `skill-database.json`）；`loginPayload()` 新增同步 `ensureLoginState`/`synchronizeLogin` 调用必须放入 `store.batch()` 块内共享单次 SQLite 事务与差量 `writeModel`，禁止在热路径对 `111 KB` 登录模块字节数组高频调用 `structuredClone`。改动存储或测试器后必跑 `login-and-store-perf.test.mjs`。 [PF2](login-latency-and-test-suite-perf-20261223.md)

## 记录索引

全部修复条目及结论见 [README.md](README.md)。新增条目时按“编号、故障、文档、当前结论”补一行；编号取下一个未使用的字母/数字组合，不重复使用。
