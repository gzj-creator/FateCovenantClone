# ST1：星魂圣殿（SoulTrial）开始挑战报“配置出错”与模块 141 接线修复（2026-12-06）

## 现象与触发

- **用户反馈**：星魂圣殿点击“开始挑战 / 开始战斗”显示“配置出错”。
- **线上触发日志**（命运一服 `140.143.142.251`，PID `252969`，`2026-12-06 10:48:05 / 10:48:38 / 10:48:54 UTC`）：
  - 客户端发送 `type=201`（`pb_fight_request`，seq 57/63/64），`fight_tid=1740001`，`req` 为 ETF 整数 `40001`（`83 62 00 00 9c 41`，对应 `SoulTrialTable.Fight.tid=40001`）。
  - 服务端返回 `errCode=5, message="Only ordinary mission fights are implemented"`。

## 证据路径

- 客户端脚本与表资产（`analysis/scratchpad/time-temple-20261108/project/`）：
  - `SoulTrialMgr.lua.bin`：P2 `LoginParse` 解包模块 `141` 为 2 槽 ETF 列表 `[pb_soul_trial_role, pb_soul_trial_poker]`；P15 `StartAttack` 发送 `201` + `fight_tid` + ETF `trialTid`；P18/P19/P48 `Settlement` / `ParseFightBackData` 解包 `stm.stm_data` 为 `pb_soul_trial_fight_rsp`（含 `camp`, `left_times`, `stamp`, `res_changes`, `fight_award_list`, `box_award_list`）。
  - `SoulTrialUtil.lua.bin`：P8 `GetLeftTimesByStamp` 按 `min(left_times + gapDays * day_times(30), acc_times_max(300))` 恢复挑战次数；P2 `CurCampLoopOpenState` 按 `OpenDayCount` 轮换 4 阵营。
  - `ModuleTable.json.gz`：`tid=141` 对应 `SoulTrialMgr`（灵魂历练 / 星魂圣殿）。
  - `FightTable.Fight.171..174`、`FightTable.Team.171..178`、`FightTable.Fighter.17`：全部 4000 场（4 阵营 × 1000 关，`type=71`，单队守方）100% 存在且 `team_lv` 全部命中 `NpcAttr`。
- 协议定义：`soul_trial.db/net.proto.bin`（`pb_soul_trial_role`, `pb_soul_trial_camp`, `pb_soul_trial_poker`, `pb_soul_trial_fight_rsp`）。

## 根因

1. **缺少星魂圣殿 `201`/`207` 战斗分流与 4000 场战斗表资产**：`mission-fight-service.mjs` 与 `gateway.mjs` 未接入 `soulTrialBattle`，也未提取 `FightTable.Fight.171..174` / `Team.171..178` / `Fighter.17`，导致星魂圣殿开战落入普通主线校验返回 `code 5`。
2. **`soul-trial-service.mjs` 仅实现翻牌 `87104/87105`，未持久化 4 阵营通关进度/挑战次数，也未在登录模块 `141` 下发权威状态**：`gateway.mjs` `909103` 未用 `soulTrial` 状态重建模块 `141` 双槽 `[pb_soul_trial_role, pb_soul_trial_poker]`。

## 修复内容与影响范围

- `tools/extract-soul-trial-fight-table.mjs` + `personal-server/assets/tables/SoulTrialFightTable.data.json.gz` + `personal-server/config/soul-trial-fight-tables.mjs`：提取全部 4000 场 `Fight`、4000 队 `Team`、2880 条 `Fighter`。
- `personal-server/game/soul-trial-service.mjs`：导出 `SOUL_TRIAL_MODULE_ID=141`，持久化 4 阵营 `pass_tid`/`got_box_award`、按 05:00 业务日恢复的 `left_times`/`stamp`/`day_fight_times`（翻牌日切不覆盖战斗进度），实现 `settleBattle`（推进关卡、扣次数、同事务发 `award` 与每 4 关 `box` 奖励、同步模块 `141`），新增 `loginPayloads(roleId)`。
- `personal-server/game/soul-trial-battle.mjs`：新增 `createSoulTrialBattle`（`SOUL_TRIAL_REPORT_TYPE=71`），按外层 `fight_tid` + ETF `trialTid` 精确路由，校验关卡解锁与次数，调用 `reportBattle` 生成可回放战报，支持异步 `201→207` 与同步 `stm_type=1`，回包 `pb_soul_trial_fight_rsp`。
- `personal-server/game/mission-fight-service.mjs` & `personal-server/game/gateway.mjs`：接入 `soulTrialBattle` 分流（`start`/`settlement`/`exit`，`fight_type=71`），在 `909103` 同步模块 `141` 双槽，并更新 `command-dispatch-audit.json`。

## 验证等级

- **组件与临时 TCP 测试**：
  - `test/soul-trial-battle.test.mjs`、`test/trial-activities-service.test.mjs`、`test/pit-lord-battle.test.mjs`、`test/peak-tower-battle.test.mjs`：**17/17 通过**（含全 4000 场表解析校验、`40001/1740001` 真实 `201→207` 战斗与模块 `141` 双槽 TCP 登录回归）。
  - `audit-command-dispatch.mjs --check`：`total=1407, unrouted=0` 通过。
- **部署**：合入 `origin/main` 后备份、远端冒烟并发布命运一服。
- **APK 真机验收**：待用户在真机点击星魂圣殿开始挑战、播放战报、结算奖励与重登确认。

## 防复发措施

- 新增 `personal-server/test/soul-trial-battle.test.mjs` 锁死：4000 场 `SoulTrialFightTable` 全量 `resolveFightTeam` 解析、线上 `836200009c41` (`40001/1740001`) 解码匹配、未解锁关拒绝、`201→207` 真实战斗与幂等结算、每 4 关（`40004`）宝箱 `box_award_list` 发放、跨日次数恢复及 TCP 登录模块 `141` 双槽校验。

## 未验证项与已知边界

- 付费翻牌（超过每日免费 4 次的 `87104` 扣费语义）与挂机模块 `soul_trial_hook`（type 20）仍保持原有显式边界。
- APK 真机战报回放与每 4 关宝箱弹窗动画待用户实测验收。
