# SC3 / ET1 — 妖灵庭院委托提交报 `{0}不足` 与日常任务未发放团长经验（2026-12-27）

## 1. 现象与触发

1. **SC3（妖灵庭院委托提交 `{0}不足，请补充后重试`）**：
   - 用户反馈：在命运一服妖灵庭院点击委托提交时弹窗提示 `{0}不足，请补充后重试`。
   - 线上日志 `/data/game/realms/1/data/events.jsonl`（`2026-12-27T12:07:31Z–12:08:59Z`）：
     - `type: 105005`（`pb_req_spirit_courtyard_submit_entrust`），`seq: 12/15/16/18`，`payloadHead: "CAg="`（`uid: 8`）
     - 服务端返回 `errCode: 301`（`minigame_rejected`, `message: "Insufficient resource"`）；因错误响应无 `{0}` 道具占位参数，客户端直接渲染 `{0}不足，请补充后重试`。
2. **ET1（日常任务奖励经验未加到团长经验）**：
   - 用户反馈：领取日常任务奖励后，奖励中的团长经验没有加到团长经验条里。
   - 线上日志 `/data/game/realms/1/data/events.jsonl`（`2026-12-27T12:09:43Z–12:09:44Z`）：
     - 角色 `700001`（Lv.18）连续提交 `type: 9000`（`seq: 7/10/12`，领取 `DailyTask` `1/2/3`），`every_task_claims` 均记录成功，但角色经验未增加。

## 2. 证据路径

- 线上事件日志：`/data/game/realms/1/data/events.jsonl`（`2026-12-27T12:07Z–12:09Z`）。
- 线上只读 SQLite：`/data/game/realms/1/data/game.local-only.sqlite`
  - `minigame_act_state`（`role_id=700001, act_key='spirit:1'`）：`uid=8, tid=109, lib=[105, 105], is_finish=false`；同期 `resources` 中 7 种 lib-1 果实（`20014100..20074100`）均恰好持有 `15` 个；全库共 11 条未完成委托存在重复 `lib`（如 `[105,105]`、`[107,107]`、`[103,103]`、`[104,104]`、`[101,101]`）。
  - `roles`（`role_id=700001`）：`level=18`，`every_task_claims` 记录 `task_id=1,2,3`。
- 原表资产：
  - `personal-server/assets/tables/SpiritCourtyardTable.data.lua.json.gz`：`EntrustOrder` 全表 `num <= 2`，`EntrustOrderLib` 全部 5 个 `lib` 各自有 7 行不同果实。
  - `personal-server/assets/tables/TaskTable.data.lua.json.gz` / `docs/gameplay-operations/rules/tables/TaskTable.json`：`DailyTask` 共 117 行，其中 113 行配置 `is_award_role_exp: true`（4 行为 `false`：`97/181/201/222`），而 `task.award` 仅含钻石/道具，不含团长经验 `1140000`。
  - `personal-server/assets/tables/RoleTable.data.lua.json.gz` / `docs/gameplay-operations/rules/tables/RoleTable.json`：`RoleTable.LvExpProduce` 共 300 行（`tid: 1..300`），字段 `single_task_exp` 为对应等级单条日常任务的团长经验（如 Lv.18 为 `1800`，Lv.19 为 `1900`）。

## 3. 根因

1. **SC3**：`personal-server/game/minigame-act-service.mjs` 的 `generateSpiritEntrusts` 在抽取 `order.num` 个 `EntrustOrderLib` 时采用**有放回抽样**，导致单个委托内抽中两个相同 `lib_tid`（如 `[105, 105]`，两个 `20054100 × 15`）。客户端按格独立判断 `owned(15) >= 15` 判定可提交并放行 `105005`，服务端合并相同果实扣除 `30` 个导致 `301 Insufficient resource`。
2. **ET1**：
   - `personal-server/config/game-tables.mjs` 未从 `RoleTable.data.lua.json` 加载 `LvExpProduce`。
   - `personal-server/game/every-task-service.mjs` 的 `claimTasks` 仅发放 `task.award` 与活跃度通行证经验 `401600`，完全忽略了 `DailyTask.is_award_role_exp === true`，未按 `RoleTable.LvExpProduce[role.level].single_task_exp` 发放团长经验 `1140000`。

## 4. 修复内容与影响范围

- `personal-server/game/minigame-act-service.mjs`：
  - `generateSpiritEntrusts` 改为**无放回抽样**（移除已选 `tid` 与同 `fruit` 候选），确保单个委托不再生成重复果实。
  - 新增 `dedupeSpiritEntrustLibs(state)` 并在 `spiritState(ctx)` 中调用，对存量未完成（`!is_finish`）且存在重复 `lib_tid`/`fruit` 的委托按原 `order.lib` 池幂等原地替换为不同果实并落盘（已完成委托保持不变）。
- `personal-server/config/game-tables.mjs`：
  - 从 `RoleTable.data.lua.json` 导出 `LvExpProduce` 为 `RoleLvExpProduce`。
- `personal-server/game/every-task-service.mjs`：
  - 新增 `dailyRoleExpAmount(model)` 读取 `tables.RoleLvExpProduce.get(level).single_task_exp`。
  - `claimTasks` 对 `scope === 'daily'` 且 `task.is_award_role_exp === true` 的每条已达成任务追加 `[1140000, dailyRoleExp]` 到 `awards`（同时进入 `grantResources(..., { codec, roleExpSource: 'daily_task' })` 推进团长等级/经验并触发 `role.levelUp` 与 `7201` 推送，进入 `res.changes` 携带 ETF `{level, exp}` `extra` 实时刷新经验条，并进入 `normal_res_list` 供领奖弹窗显示）；`is_award_role_exp === false` 与非日常任务不额外发放。

## 5. 验证等级

- **组件与临时 TCP 测试**：通过。
  - `node --test personal-server/test/minigame-act-service.test.mjs personal-server/test/item-everytask-service.test.mjs`：**63/63** 通过（含真实 TCP `9000` 领取日任务验证 `1140000` 变更与升级、`is_award_role_exp=true/false` 回归、以及妖灵庭院重复 `lib` 刷新与存量 `[105, 105]` 登录自愈+提交回归）。
  - `npm run check:command-dispatch --prefix personal-server`：通过（`total: 1407, unrouted: 0`）。
  - `npm test --prefix personal-server`（`fast` 143 文件）：**833 项，pass 826，fail 0，skipped 7**。
- **命运一服部署**：按标准闭环推送 `origin/main` 后备份并部署至 `/data/game/realms/1/release`（详见部署核验）。
- **APK 真机验收**：待用户重登游戏在妖灵庭院提交委托及领取日常任务确认。

## 6. 防复发措施

1. `personal-server/test/minigame-act-service.test.mjs` 新增 `spirit courtyard entrust generation never duplicates fruits and repairs legacy duplicate libs on login/submit`，锁定生成/刷新无重复果实及存量未完成重复 `lib` 自动去重提交不变量。
2. `personal-server/test/item-everytask-service.test.mjs` 更新 `9000` 单领与真实 TCP 断言并新增 `daily task grants RoleTable.LvExpProduce single_task_exp when is_award_role_exp is true and skips when false`，锁定 `1140000` 发放、`extra` 二元 ETF `{level, exp}`、升级与重登持久化。
3. 记入 `BUG-MEMORY.md` 与 `agent/workflow/fixes/README.md`。

## 7. 未验证项与已知边界

- 角色 `700001` 在本次修复前已领取的今日 3 条日常任务未做手工经验回补，仅对修复后新领取的日常任务即时生效。
- `DailyTask.dynamic_award` 全表为空数组、`weekend_bonus_item` 周末额外加成不在本轮改动范围。
- APK 真机弹窗与经验条实时增长表现待用户实测确认。

## SC4 妖灵庭院刷新单条委托误刷全部委托（`105006`，2027-01-02）
- **现象与触发**：在妖灵庭院点击任意一条委托的刷新按钮，其余未完成委托也被全部刷新。
- **证据**：线上 `/data/game/realms/1/data/events.jsonl`（`03:34:24`、`03:35:10`）显示 `105006`（`req_spirit_courtyard_update_task`）携带 3 字节 ETF 小整数（目标委托 `uid`），而 `minigame-act-service.mjs:1271` 的 handler 写成 `() => ...` 完全忽略请求参数并整表调用 `generateSpiritEntrusts(..., { keepFinished: true })`。
- **修复**：抽出 `createSingleSpiritEntrust` 与 `nextSpiritEntrustUid`，`105006` 读取 `request?.value ?? request?.values?.[0]` 定位目标委托并仅原地替换该条目（已完成报 `311`、未知报 `1`），保持其余委托不变；`minigame-act-service.test.mjs` 补齐单条定向刷新回归断言。
- **验证等级**：组件与网关回归通过 + 命运一服部署校验通过；APK 真机待用户验收。
