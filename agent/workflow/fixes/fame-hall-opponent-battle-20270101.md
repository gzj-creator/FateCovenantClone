# FH2：勇闯名人堂对手全是占位符且无法挑战（`91101` 漏配对手/英雄/关卡、`161` 禁查他人、缺 `201/207` 战斗与掉落）

日期：2027-01-01

## 1. 现象与触发

- 用户反馈：勇闯名人堂挑战还不能用，对手全是占位符。
- 线上真实证据（`2027-01-01T02:18:40.293Z`，`/data/game/realms/1/data/events.jsonl` 与只读核对 `game.local-only.sqlite`）：
  - 角色 `700001` 发送 `type=91101`（`pb_fame_hall_enter_difficult`，27 字节，携带 `difficult=1` 及所选 `hero_id`）。
  - 线上 `fame_hall_state` 落库为 `{"heroes":[],"artifacts":[],"badges":[],"stage":1,"maxStage":0,"dropStage":0,"curDifficult":1,"resetTimes":0,"lastSweepTime":0,"clientShow":false,"active":true,"pendingDrop":{"type":1,"options":[],"source":"configuration-pending"},"teamArtifacts":{}}`。
  - `rolePb` 恒返回 `enemy_role_id: '0'`、`enemy_team_format: 0`、`stage: '1'`、`heroes: []` 及空 `pendingDrop`。

## 2. 证据路径

- `personal-server/assets/tables/FameHallTable.data.lua.json.gz`（及 `docs/gameplay-operations/rules/tables/FameHallTable.json`）：
  - `Difficulty`（12 难度）：`init_hero_count=6`、`enemy_lineup=58`、`fight=9200001..9200012`、`enemy_team_format=[1]`（难度 1–6）与 `[2,3,4]`（难度 7–12）、`max_stage=125..1250`。
  - `Fight`（450 行）：各难度关卡号为 `difficult * 100 + 1 .. max_stage`（如难度 1 为 `101..125`），每关定义 `attr`、`team_star`（指向 `EnemyStar`）与 `drop`（指向 `DevDropType` `0/2/3/4/5/6`）。
  - `Attr`（`0..10` 星公平属性）、`EnemyTeamFormat`、`EnemyFormatLoc`、`DevBadge`、`Hero`、`Const`。
- `personal-server/assets/protobuf/fame_hall.net.proto.bin` / `fame_hall.db.proto.bin`：
  - `pb_fame_hall_enter_difficult` 携带 `hero_id` 与 `difficult`；
  - `pb_fame_hall_fight_rsp`（`error, drop, res, stage, enemy_id, drop_stage, max_stage, enemy_team_format`）为 `207` 结算回包 `stm.stm_data`。
- `personal-server/game/role-service.mjs:935`：`playerDataBlock` 写死 `if (String(itemId) !== String(model.state.roleId)) return null;`，导致客户端发 `161`（`pb_function_cache_req`）查询他人对手信息时全部返回空块。

## 3. 根因

1. `fame-hall-service.mjs` 的 `enterDifficult` 忽略了 `input.hero_id`，将 `stage` 误写成 `1`（应为 `difficult * 100 + 1 = 101`），将 `enemy_role_id` 写死 `'0'`、`enemy_team_format` 写死 `0`，并塞入空选项占位 `pendingDrop`，导致客户端查不到对手且界面全是占位符。
2. `role-service.mjs` 的 `161`（`playerData`）仅允许查询当前连接角色自身，且只处理了 `blockId === 3`，未能返回其他角色/人机的 `pb_player_info` 与 `pb_player_lineup`。
3. `mission-fight-service.mjs` 与 `gateway.mjs` 尚未接入名人堂 `201/207` 战斗（`fight_tid: 9200001..9200012`，`reportType: 92`）与战后 3 选 1 掉落生成/生效（`91102`）。

## 4. 修复内容与影响范围

- `personal-server/config/fame-hall-tables.mjs`：导出 `Attr`、`HeroBuff`、`FameHalFantasyEquipStar`、`EnemyStar`、`EnemyFormatLoc`、`EnemyTeamFormat`、`Shop`、`DifficultyShow`，并新增 `fameHallDifficultyByFightTid`、`fameHallFirstStage`、`fameHallNextStage`。
- `personal-server/game/role-service.mjs`：`161`（`playerData`）支持按 `roles` 表查询其他真实角色/人机的 `targetModel`，统一支持所有 `pb_player_lineup` 块（缺专用编队时投影主线编队 `type=1`）并补齐 `block 6`（爬塔层数）与 `block 20`（竞技场排名）。
- `personal-server/game/fame-hall-service.mjs`：
  - `91101` 按 `input.hero_id`（不足补主阵容/已拥有/`FameHallTable.Hero`）初始化 6 名英雄、置 `stage = difficult * 100 + 1`（`101..1201`）、匹配全服真实对手 `enemy_role_id` 与 `enemy_team_format`、清除虚假初始 `pendingDrop`；
  - 新增 `recordFightResult` 在战斗胜利后推进 `stage`/`max_stage`、发积分并按 `Fight.drop` 生成真实 3 选 1 掉落选项，`91102` 实际应用英雄升星/招募、圣器、徽章、换英雄与幻武；
  - `91103` 与模块 `161` 同步真实 `pass_award` / `award_bin` 位图；
  - `normalizeState` 在登录模块 `161` 同步与 `91109` 读取时幂等自愈存量旧脏数据（如线上 `role_id=700001` 的 `stage=1, enemyRoleId=0, heroes=[], configuration-pending`）。
- `personal-server/game/fame-hall-battle.mjs`（新增）、`personal-server/game/mission-fight-service.mjs`、`personal-server/game/gateway.mjs`：实现名人堂 `201/207` 战斗（按 `Difficulty.fight` `9200001..9200012` 分流、`reportType=92`、公平属性 `Attr`/`Fight.attr` + `EnemyStar` + `EnemyTeamFormat` 阵位、支持 `stm_type=0/1`），接入 `clearSubBattles` 防劫持主线结算，并更新 `command-dispatch-audit.json`。

## 5. 验证等级

- **组件测试**：`fame-hall-fidelity.test.mjs`、`boss-rank-services.test.mjs`、`block-j-role-support.test.mjs`、`block-j-role-gateway.test.mjs`、`mission-fight-service.test.mjs` 共 68/68 通过；`npm run check:command-dispatch` 通过；`npm run test:fast` 通过。
- **临时 TCP**：新增真实回环 TCP 多角色端到端用例，覆盖 `91101` 匹配真实对手与 6 英雄 → `161` 查询对手 `pb_player_info` 与 `pb_player_lineup` → `201(9200001)` → `207(fight_type=92)` 解码 `pb_fame_hall_fight_rsp` → `91102` 选择掉落 → 存量脏数据 `91109` 自动自愈。
- **部署**：合入 `origin/main` 并部署命运一服（见提交与部署校验）。
- **APK 真机**：待用户重登点击勇闯名人堂验收对手展示与挑战流程。

## 6. 防复发措施

- `fame-hall-fidelity.test.mjs` 锁定多角色真实对手 `enemy_role_id !== self`、`161` 查询他人 `pb_player_info`/`pb_player_lineup`、`201/207`（`9200001` / `reportType=92`）与 `91102` 掉落闭环及存量脏状态自愈断言。
- `role-service.mjs` 的 `161`（`playerData`）禁止再限制仅查本连接角色，必须支持按 `roles` 表读取任意真实角色块。

## 7. 未验证项和已知边界

- 难度 7–12 多队阵型（`EnemyTeamFormat[2..4]` 双 3 人队）当前首队按 `team_format[0]` 参与单场对战；后续若有真机多波证据再按双波扩展。
- APK 真机视觉与挑战验收待用户完成。

## 8. 2027-01-02 FH4 复发复盘：开始战斗报“未拥有的冒险者无法在名人堂使用”

- **现象**：角色 `700001` 打开名人堂点“开始战斗”未发 `201`，客户端直接弹“未拥有的冒险者无法在名人堂使用”。
- **为什么 FH2 没拦住**：`fame-hall-service.mjs:resolveInitialHeroes` 与 `fame-hall-battle.mjs:resolveDefenderHeroTids` 读取 `model.playLineups` 主阵容时写错了字段名（读 `cur_pre_lineup[0].fighter_list` 的 `hero_tid`/`hero_uid`，实际 `pb_lineup` 存于 `team_list[0].fighter_list` 且英雄字段为 `hero_id`），导致主阵容读取永远为空并回退到 `hero_list` 前 6 名新手英雄；而 `FH2` 回归用例中测试角色主阵容与新手英雄重合，未测出两者不重合的场景。
- **修复**：统一从 `team_list[0].fighter_list`（兼容 `cur_pre_lineup`）读取 `hero_tid ?? hero_id ?? hero_uid`；`91101` 记录 `heroesSource`，`normalizeState` 对无 `heroesSource` 且未开打（`stage === firstStage && maxStage === 0 && dropStage === 0`）的存量档自动重同步为主阵容。
- **新增断言**：`fame-hall-fidelity.test.mjs` 新增主阵容 `[5040201, 4030401, 3040101, 4030501, 2040201, 3030501]` 与旧新手 `heroes` 不重合时的 `91109` 自愈回归断言。
