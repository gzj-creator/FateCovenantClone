# SR1：招募冲榜（53036）领取显示配置出错与招募冲榜（rank 269）未上榜

日期：2026-12-06

## 1. 现象与触发

- 用户反馈：
  1. 招募冲榜（`act_id = 180015`）中“进行 50 次限时超凡招募”领取显示配置出错；
  2. 抽了一千多抽（满足招募积分 ≥ 1500）却未上招募冲榜（`rank_id = 269`）；
  3. 每个排行榜上玩家自己的名字都不一样。
- 线上证据（`140.143.142.251:/data/game/realms/1/data/events.jsonl` 与只读核对 `game.local-only.sqlite`）：
  - `2026-12-06T10:35:10Z`：`type=79104, seq=48, actId=180015, taskIds=[53036]` 连续 4 次返回 `errCode=5`（`Task progress needs an additional gameplay handler`），而同活动 `53007–53011` 全部成功。
  - 线上 `role_id=1` 在 `hundred_draw_act_state(act_id=1102002)` 累计 `1385` 抽，模块 `21` 槽 `1` 普通招募 `111` 抽、精英招募 `80` 抽；但 `rank_entries` 中无 `rank_id=269` 记录。
  - 客户端 `FunctionCachePlayerHandle.MakeDataListByCache`（proto 11）先判定 `RoleMgr.IsPlayer(id)`（`id >= Uid.GetReservedServer()`），早于 `id == RoleMgr.GetRoleId()`；线上 `role_id=1` 小于玩家起始阈值，被客户端判为机器人并在每个榜调用 `MakeSimpleRobot → RandomName`。

## 2. 证据路径

- `docs/gameplay-operations/rules/tables/OpenServerSprintTable.json`：
  - `SprintType[53]`（`activity=180015`, `rank_type=269`）与 `SprintUseItemAddScore[43..48]`（`2002:+1`, `3002:+2`, `808002:+4`, `174302:+8`, `817002:+10`, `835802:+8`）。
  - `SprintRankTask[53036..53043]`：`task_type=101003`, `task_param=1102002`。
- `analysis/tmp/g2-residual/MethodTable.data.lua.json`（`DynamicArgs 428–469`）与 `11016445455392889000-HundredDrawActMgr.lua.bin`（proto 7）：
  - `progress_fun=469` 为 `HundredDrawActMgr.GetCumulativeDrawTimes(actId)`；
  - `428–434` 为 `HeroDataUtils.GetReachStarXNum/GetReachQualityXNum`（R=30/SR=40/SSR=50/UR=60）；
  - `435` 为 `FantasyEquipMgr.GetDemigodReachStarXNum`；
  - `438–444, 467` 为 `PetMgr.GetReachXStarNum/QualityNum`（含 BeYong=70）；
  - `445–451, 468` 为 `ElvesUtil.GetReachXStarNum/QualityNum`（含 BeYong=70）。
- `9050213115419949000-RoleMgr.lua.bin`（proto 83）与 `18116482707731266000-FunctionCachePlayerHandle.lua.bin`（proto 11/18）。

## 3. 根因

1. `personal-server/game/sprint-service.mjs` 仅处理了 `progress_type===2`、`progress_fun===12` 与 `452–455`，未实现 `469`（限时超凡招募累计抽数）及 `428–435/438–451/467/468`（英雄/专武/魔灵/精灵升星升品冲榜），导致 `53036` 等直接抛 `code 5`。
2. `personal-server/game/rank-service.mjs` 仅将模块 `21` 抽数写入旧榜 `rank_id=23`，未按 `SprintUseItemAddScore` 权重及 `hundred_draw_act_state` 汇总写入招募冲榜 `rank_id=269`（`min_valid_score=1500`）。
3. 线上 `role_id=1` 小于客户端 `Uid.GetReservedServer()`，被 `FunctionCachePlayerHandle` 判为机器人并随机生成名字（因涉及 180+ 张表主键迁移，本轮不擅自改库，留待用户确认方案）。

## 4. 修复内容与影响范围

- `personal-server/game/sprint-service.mjs`：新增 `sprintFunctionProgress`，补齐全部 `SprintRankTask` 使用的 `progress_fun`（`12, 428–435, 438–455, 467–469`），覆盖全部 58 种 `SprintRankTask.task_type`；`grantResources` 补传 `{ codec }`。
- `personal-server/game/rank-service.mjs`：新增 `hundredDrawTotal` 与 `recruitSprintScore`，严格按 `SprintUseItemAddScore` 权重（`1:×1, 2:×2, 226:×4, 230:×8, 233:×10, hundred_draw:×8`）同步写入 `rank_id=269`（并将百抽抽数并入 `rank_id=23`）。

## 5. 验证等级

- **组件测试**：新增 `personal-server/test/sprint-tasks-and-recruit-rank.test.mjs`，连同 `rank-service.test.mjs`、`boss-rank-services.test.mjs` 全部通过。
- **部署**：合入 `origin/main` 并部署命运一服（备份原文件与 SQLite，远端冒烟通过后重启验证五端口与 SQLite 完整性）。
- **APK 真机**：待用户在招募冲榜点击领取 `53036` 及查看招募冲榜排名验收。

## 6. 防复发措施

- `sprint-tasks-and-recruit-rank.test.mjs` 遍历全部 `SprintRankTask` 行断言零 `Task progress needs an additional gameplay handler` 缺口，并固定 `53036`（`49→311`、`1385→成功→310`）与 `rank_id=269`（`271→未上榜`、`11351→第 1 名`）边界。

## 7. 未验证项和已知边界

- `role_id=1` 在排行榜被客户端判为机器人（随机名）的根因已查清，但涉及线上库主键迁移，未在本轮自动改写 `role_id`。
- APK 真机视觉与点击验收待用户完成。
