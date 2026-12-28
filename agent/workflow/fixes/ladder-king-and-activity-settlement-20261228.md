# AS2 天梯之王（12016）提前消失未发奖及同类排行活动结算补齐

日期：2026-12-28（Asia/Shanghai）。

## 现象与触发

- 用户反馈：天梯之王活动（`12016` `day1_天梯之王_260904`）已结束/消失，但排名奖励未通过邮箱发放，要求排查同类活动奖励发放问题并确保触发邮箱红点（`900`）。
- 命运一服实时日志 `/data/game/realms/1/data/events.jsonl`（`2026-12-28T04:59:13Z`）：`activity_login_calendar_applied` 将 `12016` 列入 `runtimeHiddenActivityIds`；只读库 `activity_instance(act_id=12016, period_no=1)` 仍滞留在 `stage='running'`、`settled_at=NULL`、`stage_windows_json='[]'`，而 `rank_score_reached(rank_id=53)` 已有角色 `700001` 排名 `1` 的真实记录。

## 证据路径

- 静态配置：`docs/gameplay-operations/rules/tables/ActivityTable.json`（`12016`：`func=12`, `server_day=1`, `duration_day=1`, `end_time=82800`, `state=[50,60,90]`, `state_end_day=[1,0,0]`, `state_end_time=[75600,79200,82800]`）；`OpenServerSprintTable`（`SprintType[51]` `activity=12016`, `rank_type=53`, `effect_rank=100`；`SprintAward[51001..51100]` 全部可发放）；`MonopolyActTable.Ver[13]`/`RoleRank`、`TripleMatchTable.Act[14]`/`RankAccumulatedAward`、`BakingActTable.Version[2]`/`RankAward`。
- 规则基线：`docs/gameplay-operations/rules/activities.md`（`12016` 窗口为开服第 1 日 05:00 → 第 2 日 23:00，其中阶段 50 至第 2 日 21:00、阶段 60 21:00–22:00、阶段 90 22:00–23:00）。
- 服务端源码：`personal-server/game/activity-calendar.mjs`（`activityStageWindows`）、`personal-server/game/activity-lifecycle.mjs`（`activityStateAt`）、`personal-server/game/activity-settlement-families.mjs`（`sprintSettlement`、`createBakingSettlementFamily`）、`personal-server/game/mail-service.mjs`（`enqueueToRoleInTransaction` + `publishNewMail` 推送 `900`）。

## 根因

1. **传统 `ActivityTable` 阶段时间忽略 `state_end_time` 致活动提前 16 小时关闭**：`activityStageWindows` 仅读取 `ActFrameTable` 字段（`stage`/`stage_duration_day`/`stage_end_time`），未读取 `ActivityTable` 同构字段（`state`/`state_end_day`/`state_end_time`），导致 `12016` 等 201 条带阶段配置的 `ActivityTable` 活动回退到 `activityStateAt` 的粗略 `start + state_end_day * 86400` 循环（且跳过 `days === 0` 的阶段 `60/90`）。结果 `12016` 在第 2 日 `05:00` 即被判为 `closed('after_last_state')` 并从登录列表隐藏（而非原表的第 2 日 `21:00` 进结算、`22:00` 进展示、`23:00` 关闭）。
2. **`sprintSettlement` 仅匹配 `family === '13'` 漏掉 `12/14/15/180`**：`activity-settlement-families.mjs` 中 `sprintSettlement` 写死 `id: '13'` 且无 `matches`，导致 `family: '12'`（`12016` 天梯之王、`12014` 勇士冲榜、`12017` 武道王者）和 `family: '180'`（`180015` 招募冲榜）结算时抛出 `Activity settlement handler is not proven for family 12`，实例卡在 `running` 且不发邮件。
3. **同类排行活动结算缺陷与缺口**：
   - `createBakingSettlementFamily`（`1101` 烘焙小屋）：`matches` 误写 `'baking'`（实例实际 `family='1101'`）、读取不存在的 `ctx.instance.version`（应为 `act_version`），且调用不存在的 `ctx.runGlobalStep`/`ctx.runRoleStep`（应为 `ctx.globalStep`/`ctx.roleStep`）。
   - 当前线上在运的排行活动 `1039013`（`family='1033'` 大富翁个人榜 `RoleRank`）与 `1017015`（`family='1007'` 消消乐积分榜 `RankAccumulatedAward`）缺少结算处理器。
   - `settlementWindow` 仅读 `stage_windows_json`，未兼容旧存量实例空数组回退到 `ctx.change.stages`。

## 修复内容与影响范围

- [personal-server/game/activity-calendar.mjs](../../../personal-server/game/activity-calendar.mjs)：`activityStageWindows` 兼容读取 `ActivityTable` 的 `state`/`state_end_day`/`state_end_time` 并保留 `override-extend` 延长尾部，全表 201 条 `ActivityTable` 阶段活动均按原表精确切分阶段。
- [personal-server/game/activity-settlement-families.mjs](../../../personal-server/game/activity-settlement-families.mjs)：
  - `sprintSettlement` 改为按 `SprintType.activity` 集合匹配全部 `12/13/14/15/180` 冲榜/天梯之王活动，按活动名称生成邮件标题（如“天梯之王排名奖励”），经 `settleBoard → tx.enqueueMail → mail.publishNewMail` 写入 `game_mails` 并对在线角色实时推送 `900`（`pb_rev_new_mail_info`）触发邮箱红点。
  - `settlementWindow` 优先使用 `stage_windows_json`，为空时回退 `ctx.change.stages`。
  - 修复 `createBakingSettlementFamily`（匹配 `'1101'`/`'baking'`、`act_version`、改走 `settleBoard`）。
  - 新增 `monopolySettlement`（`family='1033'` 大富翁个人排名奖励）与 `tripleMatchSettlement`（`family='1007'` 消消乐积分排名奖励），统一接入 `createDefaultSettlementFamilies`。
- [personal-server/test/activity-lifecycle.test.mjs](../../../personal-server/test/activity-lifecycle.test.mjs) 与 [personal-server/test/activity-settlement.test.mjs](../../../personal-server/test/activity-settlement.test.mjs)：补充 `12016` 阶段边界与全表 201 条不变量测试，以及 `12016`（`family 12` 倒序榜 `53` + `900` 红点推送 + 幂等）、`180015`（`family 180`）、`1101002`（`family 1101`）、`1039013`（`family 1033`）、`1017015`（`family 1007`）结算回归。

## 验证等级

- **组件与专项测试**：`activity-lifecycle.test.mjs`、`activity-settlement.test.mjs`、`activity-explicit-occurrences.test.mjs` 23/23 通过，`npm run check:command-dispatch` 通过，`npm test`（`fast` 套件）全量通过。
- **部署验证**：先合入并推送 `origin/main`，再备份线上源码与 SQLite（`VACUUM INTO`），部署至命运一服并校验服务状态、五端口（`18883` 仅回环）、SQLite 完整性与日志。
- **APK 真机**：待用户在今晚 21:00（`12016` 阶段 `50 → 60`）后或重登查收邮箱与红点确认。

## 防复发措施

- `activity-lifecycle.test.mjs` 锁定 `12016` 在第 2 日 05:00/14:00 仍为 `running`、21:00 进 `claim`、22:00 进 `show`、23:00 进 `closed`，并遍历全表 201 条带 `state` 的 `ActivityTable` 行。
- `activity-settlement.test.mjs` 锁定 `12016`（`family 12`）、`180015`（`family 180`）、`1101002`（`family 1101`）、`1039013`（`family 1033`）、`1017015`（`family 1007`）全部可结算、防重且触发 `900` 新邮件推送。
- 写入 `BUG-MEMORY.md`（`AS2`）：`activityStageWindows` 须同时支持 `ActFrame` 与 `ActivityTable.state_end_time`；冲榜结算必须按 `SprintType.activity` 覆盖全部家族（`12/13/14/15/180`），所有排行榜活动结算必须走 `settleBoard`（`ctx.globalStep`/`ctx.roleStep` → `enqueueMail` → `publishNewMail` 推 `900`）。

## 未验证项与已知边界

- 同步核查了用户反馈的“黄金小镇购买骰子数量未增加”：线上日志证实 `2026-12-28 13:31:42+08:00` 角色 `700001` 发送 `43014`（`seq=73`, `count=5`）已扣钻 `1000` 并将 SQLite `resources[402000]` 与 `carnival.dice` 从 `10` 更新为 `15`（`daily_buy=5`），回包字节与 `pb_mono_buy_dice_back`（含 `402000` `new_num=15, diff_num=5, new_bin=pb_res_obj(402000,15)`）SHA256 逐字节一致；本机无客户端 `CarnivalMgr.lua.bin`/`CarnivalRes.lua.bin`，待用户确认重登是否显示 `15` 或提供客户端 `Info_*.txt` 日志再定位 UI 刷新问题。
- 跨服公会榜（如大富翁 `GuildRank`）与星钻矿脉公会榜结算未在本次范围，后续按需扩展。
