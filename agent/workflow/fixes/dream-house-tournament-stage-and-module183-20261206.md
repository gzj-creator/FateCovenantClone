# 梦中小屋巅峰对决任务误判传奇、重登清扫按钮复现报已过期、幸福值明细缺失与烘焙拖拽合成修复（DH2 / BK2）

更新时间：2026-12-06（Asia/Shanghai）。分支 `fix/peak-tower-full-20261205`，worktree `.worktree/fix-peak-tower-20261205`。

## 1. 现象与触发

1. **梦中小屋（`1085008`）任务 808“活动期间巅峰对决达到传奇”显示可领取**：角色 1 实际未打过巅峰对决（`fight_times=0, score=100`），但客户端直接显示可领取；点击领取（`11502`, `2026-12-05T16:17:17Z`）报 `code: 5, "Homeland task progress rule is not recovered"`。
2. **梦中小屋重登后点击清扫按钮又显示“已过期”**：角色 1 已在 `16:16:29Z` 成功清扫（`11505`，SQLite `is_cleaned=true`），但重登后清扫按钮仍显示，再次点击（`16:41:26Z–16:41:55Z`）报 `code: 311, "Homeland room is already cleared"`（客户端映射为“已过期”）。
3. **梦中小屋幸福值明细为空**：`pb_homeland_act_role_data.happiness_detail` 硬编码为 `[]`，导致客户端 `HomelandActData:GetHappiness()` 始终显示 0 且幸福值弹窗无 5 项来源明细。
4. **蜜雪儿烘焙室拖拽合成蛋糕报错（`BK2`）**：一服日志 `16:42:57Z–16:43:09Z` `type: 111003`（`seq: 72/73/76/78`）对斜向/非相邻拖拽 `{x1:4,y1:4,x2:5,y2:3}` 报 `code: 1, "Baking synthesis positions are not adjacent"`，且对 proto3 省略的 `0` 坐标 `{x1:5,y1:3,x2:1}`（`y2=0`）报 `code: 1, "Baking position is outside the board"`。

## 2. 证据路径

- 线上日志：`/data/game/realms/1/data/events.jsonl` `2026-12-05T16:16:29Z–16:17:18Z`、`16:41:26Z–16:43:09Z`。
- 只读数据库：`/data/game/realms/1/data/game.local-only.sqlite` `tournament_role`（`role_id=1, score=100, fight_times=0, stage=100`）与 `exploration_act_state`（`homeland_act/1085008, is_cleaned=true, clear_count=1`）。
- 客户端 Lua 字节码：
  - `TournamentMgr.lua.bin`（`proto=30` `GetStageTidByIdx(idx) = TID_TOURNAMENT_CONST * 100 + idx = 100 + idx`；`proto=52` `UpdateStageId(stage)` 在 `stage > 0` 时计算 `100 + stage`，`stage == 0` 才回退 `TID_TOURNAMENT_INIT = 100`）。
  - `HomelandActTable.lua.bin`（`proto=72` 定义 5 项幸福值来源枚举：`TID_HOMELAND_HERO=1, TID_HOMELAND_FAVOUR_INTIMACY=2, TID_HOMELAND_ALBUM=3, TID_HOMELAND_PROSPERITY=4, TID_HOMELAND_RUNE=5`）。
  - `HomelandActData.lua.bin`（`proto=5` `GetHappiness()` 直接累加 `happiness_detail[].score`）与 `HomelandActMgr.lua.bin`（`proto=3` `EnterState` 从 ActFrame 模块 `183` 接收 `module_login_data`）。

## 3. 根因与修复

- [tournament-service.mjs](../../../personal-server/game/tournament-service.mjs)：`rolePacket()` 原直接下发内部段位 TID `state.stage = 100`，导致客户端 `100 + 100 = 200 >= 106` 误判全员已达传奇；新增 `wireStageIndex(stage)`（`>=100` 减 `100`），使初始段位 `100` 下发 `0`（客户端 `100 < 106`），真正晋级传奇 `106` 时下发 `6`（客户端 `106`）。
- [gateway.mjs](../../../personal-server/game/gateway.mjs)：登录构建模块 `183`（`pb_act_role_login`）时，同步把 `activity.act_list` 中由 `minigameAct` / `explorationAct` / `actShop` 写入的非空 ETF 包装 `module_login_data` 复制到对应 `player.data_list` 行，使 `1085008`（梦中小屋）重登即携带真实 `is_cleaned`、`finish_tasks`、`decorate_list`、`happiness_detail`（同时惠及 `1101002` 与 `182609/186703/186704`）。
- [exploration-act-service.mjs](../../../personal-server/game/exploration-act-service.mjs)：补齐 `homelandProgress` 的 `7001`（`hunter_arena_role`）与 `12403`（`tournament_role.stage`）真实校验；补齐 `homelandHappinessDetail` 生成 5 项幸福值来源（`src_type: 1..5`）；**`DH3`**：对 `HomelandActTable.Version` 中单英雄版本（`rank_up_hero.length === 1`，含 Version 8 `1085008 → [5040101]` 夜璃），自动补默认 `selected_hero_tid = rank_up_hero[0]` 与 `hero_records`；**`DH4`**：修复 `11503` 保存装修报 `code: 5`（“配置出错”）与坐标/类型误拦——客户端一次提交全部 12 槽位（空槽 `furniture_tid=0`）、套装家具来自 `HomelandTable.Furniture` 匹配 `HomelandActTable.Furniture[version].suit`（108 件）+ `furniture`、`furniture_type` 为 `HomelandTable.FurnitureType.tid`（`1..12`，非楼层 `0..1`）、`y` 按 `_EncodeSaveY=(layer-1)*gridHeight+y` 编码覆盖 2 楼 `0..15`；同时保持 `is_cleaned` 不被重置。
- [minigame-act-service.mjs](../../../personal-server/game/minigame-act-service.mjs)：`bakingCellAtRequest` 为 proto3 省略的 `0` 坐标补默认 `?? 0`；`111003` 移除不合理的正交相邻限制（只禁同格），`111004` 一键合成支持棋盘任意两枚同级同型蛋糕合并。

## 4. 验证等级

- **组件与网关登录回归**：[exploration-act-service.test.mjs](../../../personal-server/test/exploration-act-service.test.mjs) 新增 `DH2` 用例覆盖模块 `150` `stage=0`、模块 `183` `HomelandAct` 非空同步、`happiness_detail` 5 项明细与任务 `808` 门禁；[minigame-act-service.test.mjs](../../../personal-server/test/minigame-act-service.test.mjs) 补充 `111003` 非相邻斜向拖拽合成；远端 Linux 回归与 `npm run check:command-dispatch` 通过。
- **部署验证**：命运一服 `VACUUM INTO` 一致备份 + `rsync` + 重启 + 五端口 + SQLite `quick_check = ok`。
- **APK 真机验收**：待用户重登游戏复测梦中小屋任务状态、清扫按钮消失、幸福值明细及烘焙室拖拽合成。
