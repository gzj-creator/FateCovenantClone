# AR1 / DB1 / DB2 / MS2 — 圣器/精灵碎片激活、钻石储蓄罐每日特惠与任务、主线扫荡团长经验（2026-12-27）

## 1. 现象与触发

1. **AR1（圣器碎片激活显示配置出错及同类碎片激活审计）**：
   - 用户反馈：“圣器碎片激活显示配置出错，同类问题都修下，从根本上修复”。
   - 线上日志 `/data/game/realms/1/data/events.jsonl`（`2026-12-27T12:22:05Z`）：
     - `type: 37060`（`pb_artifact_star_up_req`），`seq: 37`，`bytes: 6`
     - 服务端返回 `errCode: 5`：`artifact_command_rejected`, `message: "Artifact 300410 is not owned"`。
2. **DB1（钻石储蓄罐每日特惠可重复购买且不显示已售完）**：
   - 用户反馈：“钻石储蓄罐每日特惠购买了可以重复购买并且没有显示已售完”。
   - 线上日志（`2026-12-27T12:23:15Z–12:23:21Z`）：同一连接先后购买 `138005`（30 元一键礼包，`batch_update: [2,3,4]`）、`138001`（免费礼包 `16005`，`extra_param: "[[1059001,false]]"`）与 `138002`（9 元，属于 `138005` 的 `batch_update` 子项），均未拦截且界面不显示已售完。
3. **DB2（钻石储蓄罐领取任务奖励显示配置出错）**：
   - 用户反馈：“领取奖励显示配置出错”。
   - 线上日志（`2026-12-27T12:23:56Z–12:24:05Z`）：`type: 110201`（`seq: 61/63/64/66`）返回 `errCode: 5`：`diamond_bank_rejected`, `message: "Diamond bank task progress_fun 464 is unavailable"`。
4. **MS2（主线扫荡无团长经验奖励）**：
   - 用户反馈：“扫荡的经验奖励好像也没有”。

## 2. 证据路径

- 线上事件日志：`/data/game/realms/1/data/events.jsonl`（`2026-12-27T12:22Z–12:24Z`）。
- 原表与协议资产：
  - `personal-server/assets/tables/ArtifactTable` + `ItemTable.Chip`（`type=121` 18 件圣器全覆盖，`need_num=60/80`；`type=191` 16 个精灵全覆盖，`need_num=60/80/100`）。
  - `personal-server/assets/protobuf/diamond_bank_act.db.proto.bin`（`pb_diamond_bank_daily_discount_data{recharge_tid, buy_times, refresh_time, buy_additionally}`）。
  - `docs/gameplay-operations/rules/tables/RechargeTable.json`：`Handle[121]` 明确绑定 `recharge_type: 137`（`138001..138005`）。
  - `personal-server/config/diamond-bank-act-tables.mjs`：`VerRecharge` 5 行（`tid: 1..5`, `day_buy_times: 1`, `tid=5` `batch_update: [2, 3, 4]`）；`LiveTask` 14 行覆盖 `4701`（日活跃）、`1`（槽 21 消耗钻石）、`2604`（`progress_fun=464` 今日累充金额分）、`2603`（`progress_fun=463` 活动累充天数）、`1802`（`progress_fun=13` 活动累登天数）。
  - `MissionTable.Sweep` 全表 76 行均不含 `1140000`，单次消耗 `5` 体力对应 `RoleTable.Level[level].mission_award_num`（`level * 5`）。

## 3. 根因

1. **AR1**：
   - `artifact-service.mjs` 的 `37060`（`synthesis`）无条件调用 `ownedRow(info, tid)`，未处理未拥有圣器的碎片激活分支。
   - 同类审计发现 `elves-service.mjs` 无独立激活命令，其 `93701`（`upStar`）同样对未拥有精灵直接 `fail(5, 'Elf is not owned')`；`item-box-service.mjs` 的 `156/158` 通用碎片合成调用 `grantResources` 时漏传 `codec`。
2. **DB1**：
   - `diamond-bank-act-service.mjs` 的 `dailyDiscountList` 将 `pb_diamond_bank_daily_discount_data.recharge_tid` 误填为 6 位 `recharge_id`（`138001..138005`）而非短 `VerRecharge.tid`（`1..5`），且未按当日 `dayZero` 过滤、未展开 `batch_update: [2, 3, 4]`、未下发 `refresh_time`。
   - `wallet-service.mjs` 与 `welfare-service.mjs` 未接入 `diamondBankActivity` 的购买前限购校验（`307`）与购买后 `extra_ret_list` `flag: 121`（`pb_diamond_bank_act_role_data`）同步。
3. **DB2**：`diamond-bank-act-service.mjs` 的 `taskProgress` 仅支持非 `custom_login` 的 `progress_type=2`，将 `464/463/13` 与槽 `21` 全部直接抛 `code=5`。
4. **MS2**：`mission-fight-service.mjs` 的 `sweepPassed`（`503`）只发放了 `MissionTable.Sweep.award`，漏调 `grantMissionExperience` 发放 `1140000` 团长经验。

## 4. 修复内容与影响范围

- `personal-server/game/artifact-service.mjs`：`37060` 在未拥有圣器时按 `ItemTable.Chip[config.chip].need_num`（60/80）扣碎片并按 `artifactResourceRow`（`num=1, star=init_star, stage=1`）激活入库。
- `personal-server/game/elves-service.mjs`：`93701` 在未拥有精灵时按 `ItemTable.Chip[tid+1].need_num`（60/80/100）扣碎片并按 `elfBaseQuality`（UR/SP 初始 5 星）激活入库。
- `personal-server/game/item-box-service.mjs`：`composeEntries` 透传 `codec` 给 `consumeResources`/`grantResources`。
- `personal-server/game/resources.mjs`：`consumeResources` 消耗 `101500` 钻石时在 `model.state.diamondSpendDaily` 累计当日钻石消耗（保留近 14 日）。
- `personal-server/game/diamond-bank-act-service.mjs`：
  - `dailyDiscountList` 改为下发短 `recharge_tid: VerRecharge.tid`（`1..5`）、按当日 `dayZero` 过滤、展开 `batch_update: [2, 3, 4]` 并填充次日 05:00 `refresh_time`。
  - 新增 `isGiftProduct`、`assertGiftAvailable`（校验自身与 `batch_update` 子项当日限购，超限抛 `307`）与 `recordGiftPurchase`（刷新模块 `92` 并返回 `flag: 121` `pb_diamond_bank_act_role_data`）。
  - `taskProgress` 完整实现 `progress_fun 464`（今日累充金额分）、`463`（活动累充天数）、`13`（活动累登天数）与槽 `21`（今日消耗钻石，兼容已开罐老存档保底 1000 钻）。
- `personal-server/game/wallet-service.mjs`、`welfare-service.mjs`、`gateway.mjs`：将 `diamondBankAct` 提前创建并注入 `wallet-service`，在 `16004` 与 `16005` 购买链路接入 `assertGiftAvailable` 与 `flag: 121` 同步，并在 `welfare-service` 兼容 `extra_param: "[[1059001,false]]"`。
- `personal-server/game/mission-fight-service.mjs`：`503` 扫荡逐次调用 `grantMissionExperience` 发放 `1140000` 团长经验，合并写入 `changes.changes` 并在每项 `sweep_award[i].award` 中附带 `{ tid: '1140000', num }`。

## 5. 验证等级

- **组件与临时 TCP 测试**：定向 6 文件（`artifact-service`、`artifact-gateway`、`diamond-bank-act-service`、`diamond-bank-gateway`、`mission-fight-service`、`handbook-no-chip-cost`）、`check:command-dispatch`（`unrouted: 0`）与 `fast` 全量套件全部通过。
- **命运一服部署**：推送 `origin/main` 后备份原文件与 SQLite 并部署重启验证。
- **APK 真机验收**：待用户重登验证圣器激活、钻石储蓄罐特惠售罄与任务领奖、主线扫荡经验。

## 6. 防复发措施

1. `test/artifact-service.test.mjs` 新增 `37060 activates unowned SSR/UR artifacts from ItemTable.Chip need_num and then stars them up`。
2. `test/diamond-bank-act-service.test.mjs` 全面覆盖 4 类任务进度、`VerRecharge` 短 `tid`、`batch_update` 联动 `307` 限购、`flag: 121` 同步及次日重置。
3. `test/mission-fight-service.test.mjs` 锁定 `503` 扫荡 `1140000` 团长经验发放、跨级累计与 `sweep_award` 展示。
4. 记入 `BUG-MEMORY.md` 与 `agent/workflow/fixes/README.md`。

## MS2 补充回归（2026-12-27）

SR5 全量测试发现 gameplay-gateway.test.mjs:489 仍仅预期三项扫荡掉落。原 MS2 只覆盖服务专项，遗漏临时 TCP 503 断言。按既有发奖契约同时校验单次奖励及增量 1140000 × 50。证据 analysis/sr5-full.local-only.log。
临时 TCP 13/13，全量 2585 通过、4 跳过、0 失败，见 analysis/sr5-verified.local-only.log。
