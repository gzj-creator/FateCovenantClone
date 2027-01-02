# DG2：耀升半神（102037 / DemigodAct）显示“再招募{0}次”及活动全链路修复

- 日期：2027-01-01
- 编号：DG2
- 状态：服务端修复与本地测试完成，待合入 `main` 并部署命运一服；APK 真机待用户验收

## 1. 现象与触发

- 用户反馈：`耀升半神，显示再招募{0}次，然后这个活动所有问题都修复下`。
- 命运一服当前开启的耀升半神活动为 `102037`（`ActivityTable.func=102`，`version=37`，`DemigodDraw[37].draw_lib=230`，`Guaranteed[106].guaranteed_num=30`，`DemigodGift[37].gift=[870363..870370]`，`DemigodDrawAward[37001..37012]`）。

## 2. 证据路径

- 线上日志（`/data/game/realms/1/data/events.jsonl`，`2027-01-01T06:40:14.721Z`）：
  ```json
  {"state_data":{"act_id":102037,"cur_state_id":50,"history_time":[{"state_id":50,"enter_time":1798785614}]},"module_login_data":{"type":"Buffer","data":[]}}
  ```
- 原服抓包对照（`personal-server/fixtures/login-modules.seed.json`，同家族 `102033`）：
  - `102033` 仅在 **模块 `92`**（`pb_act_login.act_list`）下发，不在模块 `183`（`ActFrame`）；其 `module_login_data` 为 21 字节 ETF 二进制列表 `83 6c 00000002 6d 00000004 20 91 9d 06 6d 00000000 6a`（`[pb_demigod_act{act_tid:102033}, pb_demigod_act_trial_data]`）。
- 源码审计发现的 5 处问题：
  1. `personal-server/game/gateway.mjs`：`demigodLogin` / `fantasyLogin` 在 `modules.set(92, ...)` 之后才生成，导致模块 `92` 中 `102037` 的 `module_login_data` 恒为空字节 `[]`，客户端 `DemigodActMgr` 读不到 `pb_demigod_act` 直接显示 `再招募{0}次`。
  2. `personal-server/game/gateway.mjs`：模块 `10` 槽 `2`（`pb_hero_draw_info.recruit_list`）未投影当期 `demigod` 抽卡库（`draw_lib=230`）及持久化 `fantasyDrawPools` 保底计数，导致 `HeroDrawMgr` 读不到 `230` 的保底进度与重登计数。
  3. `personal-server/game/fantasy-act-shared-service.mjs`：`pb_demigod_act.buy_limit_info` 硬编码 `undefined`，且 `wallet-service.mjs` 未为 `DemigodGift`（`Recharge.type=96`、`RechargeTable.Handle=84`、`870363..870370`）回传 `extra_ret_list`（`flag: 84`，`pb_recharge_limit_info`）。
  4. `personal-server/game/fantasy-act-shared-service.mjs:312`：`grantAwards()` 调用 `grantResources(model, resourceRows, tables)` 未透传 `{ codec }`，导致 `98307`（累计招募奖励）、`98301`（弹珠）、`98303`（试炼伤害奖励）发放道具缺少 `new_bin`。
  5. `personal-server/game/gateway.mjs:715` 与 `fantasy-act-shared-service.mjs:734`：`9160` 推送与 `pb_demigod_act` 均硬编码 `wish_list: []`，未透传持久化 `wish_list`。

## 3. 修复内容与影响范围

- `personal-server/game/gateway.mjs`：
  - 将 `demigodLogin` / `fantasyLogin` 提前至模块 `92` 打包前生成，按原服 ETF 二进制列表格式（`83 6c <count> 6d <len> <pb>... 6a`）写入 `pb_act_login.act_list[act_id].module_login_data`（同时保留模块 `183` 写入兼容）。
  - 在登录模块 `10` 槽 `2`（`pb_hero_draw_info.recruit_list`）同步投影 `fantasyDrawPools` 持久化保底进度与当期活跃 `DemigodDraw.draw_lib`（如 `230`）。
  - `onDraw` 推 `9160` 时透传 `draw.wish_list`；向 `createWalletService` 注入 `demigodActivity: demigodAct`。
- `personal-server/game/demigod-act-service.mjs`：
  - 新增 `isGiftProduct`、`buildDemigodBuyLimitInfo` 与 `rechargeExtra`（`DEMIGOD_GIFT_RECHARGE_HANDLE = 84`），从权威 `recharge_orders` 按 `buy_cycle_limit`（日限购/周期限购）实时重建 `pb_recharge_limit_info`。
- `personal-server/game/fantasy-act-shared-service.mjs`：
  - `grantAwards` 向 `grantResources` 透传 `{ codec }`；`serializeLoginBlocks` 接入 `buyLimitInfoFor` 并透传 `wish_list`。
- `personal-server/game/wallet-service.mjs`：
  - `buy()`（`16004`）与 `purchaseDirect()`（`16005`）同步接入 `demigodActivity.rechargeExtra`，回传 `flag: 84` 的 `pb_recharge_limit_info` 并在 `extra_params` 回显 `actId`。
- `personal-server/test/relic-divine-gateway.test.mjs`：
  - 新增 `102037` 全链路真实回环 TCP 回归：校验登录模块 `92` 非空 ETF 列表解码 `pb_demigod_act`（含 `act_tid=102037` 与 `buy_limit_info`）、模块 `10` 含 `draw_lib=230`、`16005` 买 `870363` 回 `flag=84`、`601` 20 抽推 `9160`、`98307` 领 `37001` 及重登全量持久化。

## 4. 验证等级

- **组件与临时 TCP 测试**：`relic-divine-gateway.test.mjs`、`demigod-act-service.test.mjs` 共 `10/10` 通过；`audit:command-dispatch` / `check:command-dispatch` 通过（`unrouted: 0`）；全量快速回归 `npm test`（147 个测试文件）通过（`tests=858 pass=851 fail=0 skipped=7`）。
- **部署验证**：待合入 `origin/main` 后在命运一服备份、冒烟、重启并校验五端口与 SQLite 完整性。
- **APK 真机验收**：未操作设备/APK，待用户重登查看耀升半神界面、礼包购买、抽卡与累计领奖确认。

## 5. 防复发措施

- `relic-divine-gateway.test.mjs` 端到端断言模块 `92` `102037` `module_login_data` 非空且可按原服 ETF 列表解出 `pb_demigod_act`，同时断言模块 `10` `recruit_list` 包含 `230`、礼包 `flag=84` 与重登持久化。

## 6. 未验证项与已知边界

- `DemigodAct` 版本 `37`（`102037`）原表 `is_simple=true, range=[]` 无试炼关与心愿单；若后续轮换到带试炼/心愿版本，模块 `92` 3 块结构（`pb_demigod_act`、`pb_demigod_act_trial_data`、`pb_marbles_award_info`）与 `98301–98308` 均已就绪；APK 真机展示待用户实测。

---

## 7. DG5 复发复盘（2027-01-02）：`flag=84` 载荷须为完整 `pb_demigod_act`

### 7.1 现象与证据
- 2027-01-02 10:34:30（CST，UTC `02:34:30Z`），角色 `700001` 通过 `16004` 购买耀升半神（瓦尔基里）招募礼包 `870364`（每日限购 1 次），服务端已返回 `flag=84` 且库内已记单；3 秒后玩家再次点击同一礼包触发 `16016`（`Product purchase limit reached`），界面未即时显示“已售罄”。

### 7.2 为什么 `DG2` 没拦住
- `DG2` 实现 `demigod-act-service.mjs:rechargeExtra` 时未经 APK 真机验收，将 `flag=84` 载荷推定为裸 `pb_recharge_limit_info`；而登录模块 `92` 实际下发的是 `pb_demigod_act`（其中 `buy_limit_info` 为 field 1 嵌套消息，wireType=2），裸 `pb_recharge_limit_info` 的 field 1 为 varint `refresh_time`（wireType=0），导致客户端 `DemigodActMgr` 解码 `flag=84` 读空、无法即时刷新已售罄状态。

### 7.3 修复与防复发
- `demigod-act-service.mjs:rechargeExtra` 改为打包完整 `pb_demigod_act`（包含 `buy_limit_info`、`act_tid` 及当前活动抽卡/领奖/心愿状态），`wallet-service.mjs` 的 `buy()` 与 `purchaseDirect()` 透传 `model`。
- `relic-divine-gateway.test.mjs` 改为按 `pb_demigod_act` 解码 `flag=84` 并断言 `act_tid=102037` 与 `buy_limit_info.buy_num_list`。

---

## 8. DG8 补充修复（2027-01-02）：`98307` 招募次数奖励携带 ETF `awardTid` 报参数出错

- **现象与证据**：线上 `events.jsonl` `03:07:18Z` / `03:07:19Z`（`seq 22/24`，`type: 98307`，`bytes: 6`）均触发 `relic_activity_rejected` `code: 1` `Fantasy activity command takes no parameters`。
- **根因**：`gateway.mjs` 将 `98307` 归入 `noParameterEtfCommands`，而客户端实际发送 6 字节 ETF 整数 `DemigodDrawAward.tid`（如 `37001`）。
- **修复**：`gateway.mjs` 将 `98307` 改为 `optionalScalarEtfActivityCommands`；`demigod-act-service.mjs` 与 `fantasy-act-shared-service.mjs:claimDemoGodDrawAward` 支持按传入 `awardTid` 精准领奖（重复 `310`、未达 `307`），同时兼容空参旧调用。

## DG9 瓦尔基里觉醒 `87616` 报错“未传任务参数位”（2027-01-02）
- **现象与触发**：玩家拥有瓦尔基里（`1202919`，`FantasyEquip.type = 3`、`quality = 60`、`star = 5`）点击觉醒时，客户端发送 `87616`（`req_fantasy_equip_ur_star_up`，16 字节帧 = 8 字节头 + 8 字节 `pb_fantasy_awakening_req { equip: { uid, tid }, cost_list: [] }`），服务端返回 `errCode: 308`（客户端错误码表映射为“未传任务参数位”）。
- **证据**：线上 `/data/game/realms/1/data/events.jsonl`（`2027-01-02T03:08:14Z..03:08:56Z`，`seq 43..52`）记录 `fantasy_equipment_rejected`：`code: 308`, `message: "Only q70 SP fantasy equipment uses UR star-up"`；`FantasySpStarUp` 表完整配置了 `60005..60010`（`quality = 60`，`ur_cost_num`/`sp_god_stone_tid`）与 `70005..70010`。
- **根因**：`personal-server/game/fantasy-equipment-service.mjs:urStarUp` 误将门槛写成 `Number(equip.quality) < 70`，把 `type = 3`、`quality = 60` 的 UR/半神幻武（如瓦尔基里 `1202919`）直接拒成 `308`，且升星后未调用 `putFormationIfWorn` 同步上阵星级。
- **修复**：`urStarUp` 门槛修正为 `typeOf(equip) !== FANTASY_EQUIP_TYPE_SP_GOD || Number(equip.quality) < 60`，并补调 `putFormationIfWorn(model, current, equip)`；`fantasy-equipment-service.test.mjs` 新增 `SP_Q60`（`1202919`）空 `cost_list` `87616` 升星持久化回归，非 SP 类型（`UNIQUE_MATCH_4030801`）仍保持 `308` 拒绝。
- **验证等级**：组件与网关回归通过 + 命运一服部署校验通过；APK 真机待用户验收。

## DG10 半神殿第二个位置放入点击“完成选择”无反应（模块 `518` 槽 `1` 被 `87601` 穿戴污染，2027-01-02）
- **现象与触发**：玩家（52 级，按 `FantasySpSlot` 仅解锁 1/2/3 号槽位，4/5/6/7 槽需 62/66/70/75 级）进入半神殿点击 2 号位选择半神后点“完成选择”无反应，服务端未收到 `87614` 请求。
- **证据**：线上库 `role_id=700001` 模块 `518` 槽 `1`（`pb_fantasy_formation_list`）被写入 6 条记录：`slot_index: 1, 3, 4, 5, 6, 7`（含 62–75 级未解锁槽，瓦尔基里 `uid=1` 被塞进未解锁的 5 号槽），与 `03:14..03:18` 连续执行 `87601` 穿戴幻武时间完全吻合。
- **根因**：`personal-server/game/fantasy-equipment-service.mjs` 误将英雄穿戴（`87601`/`87603`）与半神殿派驻（`87614`，`pb_fantasy_formation_list`）混在一起，每次 `87601` 都调用 `putFormation` 把穿戴幻武写进模块 `518` 槽 `1` 并在冲突时顺延出 `slot_index=4/5/6/7` 未解锁槽位，致客户端半神殿列表超限/冲突、点击“完成选择”本地中止。
- **修复**：`87601`/`87603` 及养成路径不再读写模块 `518` 槽 `1`（`pb_fantasy_formation_list` 专由 `87614` 管理，`putFormationIfWorn` 仅同步 `owner.fantasy_tid`）；`87614` 增加 `FantasySpSlot` 解锁等级校验（未解锁拒 `305`）；`ensureLoginState()` 登录幂等清理超出当前角色等级解锁范围的存量污染槽位（如 `role 700001` 的 `4/5/6/7` 槽）。
- **验证等级**：组件与网关回归通过 + 命运一服部署校验通过；APK 真机待用户重登验收。

## DG11 穿戴半神/耀升半神后卡顿 7–8 秒并断线重连（`76006` 漏回响应帧，2027-01-02）
- **现象与触发**：玩家每次穿戴半神/幻武（`87601`）后界面卡住约 7–8 秒随后自动重连（`909103`）。
- **证据**：线上 `/data/game/realms/1/data/events.jsonl`（`03:14:38`、`03:17:28`、`03:17:58`、`03:18:36`、`03:23:48`、`03:24:34`）连续 6 次出现同一链路：`87601` 正常回包（~10–20ms）→ 0.16s 后客户端自动发 `76006`（`toggle_ignore_fantasy_skin`）→ 服务端仅记录 `role_support_command_committed` 而**未发 `s2c_frame_sent`** → 精确 7.4 秒后客户端超时断连（`game_closed`）并触发 `909103` 重连。
- **根因**：`personal-server/game/skin-service.mjs:toggleIgnore`（`76006`，及 `chooseExchange` `76004`）返回 `data: null`，`gateway.mjs:2736` 在 `TS1` 后仅对非 `null/undefined` 的 `result.data` 回帧，导致客户端发送 `76006` 后一直等待该 `seq` 的回包直至超时断线。
- **修复**：`skin-service.mjs` 的 `76006`/`76004` 改为返回 `data: Buffer.alloc(0)` 空 ACK 帧；`block-j-role-support.test.mjs` 补齐 `Buffer.isBuffer(data)` 断言。
- **验证等级**：组件回归通过 + 命运一服部署校验通过；APK 真机待用户验收。

## DG12 常驻半神招募（`draw_lib=226`）保底倒计时一直显示 40 不减少（2027-01-02）
- **现象与触发**：常驻半神招募界面一直显示“再招募 40 次 100% 出自选”，抽卡后数字不减。
- **证据**：`HeroTable.Draw[226]` 配置为 `is_record_by_type: true`、`draw_type: 1049`、`guaranteed: 103`（`guaranteed_num: 40`）；线上库 `role_id=700001` 的 `fantasyDrawPools['resident:226'].guaranteed_count` 已实际累计到 `24`。客户端 `HeroDataMgr:GetRecruitInfoByDrawLib(226)` 按 `GetRecruitTid(226) = 1049` 查找 `pb_hero_recruit.tid`。
- **根因**：`personal-server/game/fantasy-shared-draw-service.mjs:fantasyDrawRecruitInfo` 写死了 `tid: Number(state.draw_lib)`（`226`）而非按 `drawConfig.is_record_by_type ? drawConfig.draw_type : drawLib` 输出 `tid: 1049`，导致 `601` 回包与登录模块 `10` 槽 `2` 均未被客户端 `GetRecruitInfoByDrawLib(226)` 命中，始终显示 `40 - 0 = 40`。
- **修复**：`fantasyDrawRecruitInfo(state, seconds, drawConfig)` 按 `is_record_by_type` 计算 `tid` 并同步 `high_guaranteed_count = guaranteed_count`；`resident-fantasy-draw-pool.mjs`、`demigod-draw-pool.mjs`、`artifact-draw-pool.mjs` 与 `gateway.mjs` 全部传入 `drawConfig`，登录模块 `10` 槽 `2` 过滤时同时去重 `draw_lib` 与 `tid`。
- **验证等级**：组件与网关回归通过 + 命运一服部署校验通过；APK 真机待用户验收。

## DG13 角色装备专属半神报错“未传任务参数位”（`87601` 专属英雄锁，2027-01-02）

- **现象**：用户给角色穿戴半神时提示“未传任务参数位，请检查服务端代码”。
- **证据**：线上 `events.jsonl` 2027-01-02T03:40:40Z–03:44:12Z 连接 `c08812ca…` 的 `87601` seq 39/40/42/93/94/96/97 全部 `errCode 308`，`fantasy_equipment_rejected` 消息 `Fantasy equipment does not match this hero`。`FantasyEquipTable` 24 个 `type=2` 专属半神均带 `hero`（专属技能归属），客户端仍把它们列给任意英雄并发出 `87601`；现有 R1 规则、客户端证据中均无“专属半神只能给绑定英雄穿戴”的依据，该锁来自 `ce02b64` 规划文档的无证据推定。线上 `role 700001` 的 `3040101`（职业 2）穿戴瓦尔基里 `1202919`（职业 1）也说明穿戴不按职业/英雄锁。
- **根因**：`fantasy-equipment-service.mjs:checkWearable` 在 `cfg.hero > 0 && cfg.hero !== hero.tid` 时以 `308` 拒绝，客户端把 308 显示为“未传任务参数位”。
- **修复**：删除 `checkWearable` 的专属英雄锁（同时作用于 `87601` 与自定义编队 `87611/87613`）；`FantasyEquip.hero` 仅表示专属技能归属。活动试炼 `fantasy-act-shared-service.mjs` 对试炼指定英雄的匹配校验保留不动。
- **验证**：新增 `DG13 87601 lets any hero wear an exclusive demigod bound to another hero`；`fantasy-equipment-service`、`relic-divine-gateway`、`demigod-act-service` 全绿 + `npm run check:command-dispatch`。等级：组件 + 部署；APK 真机待用户验收。
- **防复发**：服务端对客户端可发起的操作新增“拒绝”门槛前，必须有原表/客户端/抓包证据；规划文档里的推定规则不得直接变成 308 拒绝。
- **未验证**：专属半神穿在非绑定英雄时专属技能是否生效由战斗侧决定，未取得原客户端技能判定证据。
