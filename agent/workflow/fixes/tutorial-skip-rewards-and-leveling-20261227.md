# G9 点击“直入主题”跳过引导后缺少主线首通资源、英雄上阵与角色升级导致 2-5 卡关

日期：2026-12-27（Asia/Singapore）。基线：`d90b6fc`。

## 现象与触发

- 新建角色点击新手跳过弹窗「直入主题」（`111` 返回 `0`，确认 `112` `req_role_veteran_skip` 走 `VeteranConst[2]`，主线跳至 `20204`，下一关 `20205` 2-5）并重登后，未获得 `10202..20204` 正常流程应发放的主线首通资源（金币 `201500`、冒险者经验 `101800`、星梦券 `25002`、初级装备材料 `122802`），赠送的薇尔（`1020601`）和菖蒲（`2020601`）也未按引导步骤上阵且角色格全为 1 级。
- 重登后直接挑战 2-5（`20205`）：2 名初始 1 级英雄战力 `298` vs 敌方 `872` 战败；即使玩家手动将 4 名英雄全部上阵，因持有 `0` 点 `101800` 冒险者经验且已无法重打 `10202..20204`，4 人 1 级战力仅 `676 < 872` 仍必败，导致直接卡关。

## 证据路径

- 原主线奖励表 `MissionTable.Section`（`personal-server/config/mission-tables.mjs`）：
  - `10202..20204`（7 关，其中 6 关含奖励）：累计发放 `201500` 金币 `51,460`、`101800` 冒险者经验 `3,650`、`25002` 星梦券 `2`、`122802` `2`。
  - `10202..40210`（23 关，其中 21 关含奖励）：累计发放 `201500` 金币 `104,270`、`101800` 冒险者经验 `19,250`、`25002` `6`、`2002` `1`、`122802` `12`、`123002` `8`、`123102` `7`、`22300204` `60`。
- 原引导上阵步骤 `docs/gameplay-operations/rules/tables/GuideTable.json`：
  - `106008`（`GuideClickLineupStep`，`ref_int_param: 1020601`，`param: [3, 2]`）：将薇尔（`1020601`）布阵到 `index=3, loc=2`。
  - `110008`（`GuideClickLineupStep`，`ref_int_param: 2020601`，`param: [4, 5]`）：将菖蒲（`2020601`）布阵到 `index=4, loc=5`。
  - `112001..112010`（`Process 111`）：正常流程引导使用关卡经验升级角色格。
- 原升级消耗表 `HeroTable.UpLevel`（`personal-server/config/hero-tables.mjs`）：
  - 1 级升至 5 级单格需 `110+150+190+230 = 680` 点 `101800`（4 格合计 `2,720`，由跳过关卡发放的 `3,650` 支付后余 `930`）。
  - 1 级升至 10 级单格需 `2,470` 点 `101800`（4 格合计 `9,880`，由跳过关卡发放的 `19,250` 支付后余 `9,370`）。
- 战斗实测：`20205`（2-5）敌方战力 `872`，4 英雄 1 级战力 `676`（败北 `result=2`），4 英雄 5 级战力 `1,720`（胜利 `result=1`）。

## 根因

`personal-server/game/tutorial-skip-service.mjs` 在 `skip()`（`112`）中按 R15 仅把 `mission_id` 推进到 `20204`/`40210` 并只发放 `GuideAward` `[1, 2]`（老玩家再加 `11`），完全跳过了被跨越主线关卡的首通奖励 `MissionTable.Section.award/award_n`（且推进 `mission_id` 后玩家再也无法重打这些关卡），也未按已标记完成的引导步骤 `106008/110008/112007` 将赠角上阵并用所获经验升级初始 4 格。

## 修复内容与影响范围

- [tutorial-skip-service.mjs](../../../personal-server/game/tutorial-skip-service.mjs)：
  - 新增 `grantSkippedMissionRewards()`：在同一事务内按原 `MissionTable.Section`（`!is_discard && tid <= targetMissionId`）补发所有未领取主线首通奖励并写入 `reward_claims`（`claim_type='mission_first_clear'`），杜绝重复领取。
  - 新增 `deployGuideHeroes()`：按原 `GuideTable.Step` `106008`/`110008` 将 `1020601`（`index=3, loc=2`）与 `2020601`（`index=4, loc=5`）幂等部署到 `pre_lineups` 与 `playLineups`。
  - 新增 `upgradeStarterCells()`：严格从刚发放的 `101800` 冒险者经验中按原 `HeroTable.UpLevel` 消耗表扣除，将上阵前 4 格升至目标等级（短档「直入主题」Lv 5，消耗 `2,720` 余 `930`；长档「跳过新手」Lv 10，消耗 `9,880` 余 `9,370`），同步 `hero.level` 并通过 `adjustNetExpChange()` 在 `112` 回包 `pb_res_to_client` 中返回精确净余量。
  - 新增 `reconcileLegacySkip()`：对线上在本次修复前已点击跳过且尚未标记 `mission_rewards_granted` 的存量角色，在登录时幂等补发未领主线首通奖励、补齐未上阵的赠角，并在前 4 格仍全为 1 级时自动升级（若玩家已自行升级则保留其等级并将全部经验发到背包）。
- [role-service.mjs](../../../personal-server/game/role-service.mjs)：`ensureLoginState()` 接入 `tutorialSkip.reconcileLegacySkip(model, db)`。
- [tutorial-skip.test.mjs](../../../personal-server/test/tutorial-skip.test.mjs)：补充跳过后首通资源、`reward_claims`、4 人布阵、前 4 格与英雄等级、直入主题重登首战 2-5 必胜（`result === 1`）及存量跳过角色登录幂等回填回归。

## 验证等级

- **组件与临时 TCP**：`tutorial-skip.test.mjs` + `block-j-role-support.test.mjs` 20/20 通过；`check:command-dispatch` 1407 条命令通过；`npm test` fast 全量通过。
- **部署**：合并推送 `origin/main` 后备份并部署至命运一服（`140.143.142.251`），待后续步骤核验。
- **APK 真机**：待用户实测验证点击「直入主题」或存量卡关角色重登后通关 2-5。

## 防复发措施

- `tutorial-skip.test.mjs` 强制校验 `112` 跳过后重登模块 `5` 金币、模块 `10[1]` 冒险者经验净余量、模块 `9` 4 人布阵、模块 `10[0]` 前 4 格与英雄等级、`mission_first_clear` 账本计数，以及重登直接挑战 `20205` 返回 `battle_list[0].result === 1`；同时覆盖存量未回填跳过角色的登录幂等修复。

## 未验证项与已知边界

- 原服私有 `VeteranConst.res_pkg` `40`/`41` 明细仍未取得，本修复严格限定在原表已证的主线首通奖励（`MissionTable.Section`）、引导布阵（`GuideTable.Step` `106008`/`110008`）与原表升级消耗（`HeroTable.UpLevel`）范围内，不虚构额外货币或英雄。
- 长档「跳过新手」（`40210 → 50201`）保留 `50201` 原 6 人上阵门槛与招募流程，4 英雄 10 级不绕过 6 人门槛；剩余 `9,370` 经验足够招募第 5、6 名英雄后直接拉平至 10 级。
