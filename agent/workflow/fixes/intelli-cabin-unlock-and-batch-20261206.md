# INT1：船舱战力暴涨点击后显示“配置出错”（情报 `701/702` 与模块 `27`）

## 现象与触发

- 用户在船舱（`Campsite`）解锁第 1 组第 4 格并放入英雄（“船舱战力暴涨”）后，客户端弹出“配置出错”。
- 命运一服实时日志 `/data/game/realms/1/data/events.jsonl`（2026-12-06T10:56:07Z–10:56:12Z）：
  - `83201`（`seq: 19`）`cabin_committed`：`groupId: 1, cell: 4, resourceTid: 101500, resourceDiff: -1000`
  - `83202`（`seq: 21`）`cabin_committed`：`groups: [1], placements: [{ groupId: 1, cell: 4, uid: "1010101" }]`
  - `701`（`seq: 22`, `bytes: 3`）`r1_command_refused`：`errCode: 5`，`R1 command 701 is fail-closed: HERO-INTELLI: unlock script evaluation, camp eligibility and unlock cost are not recovered [HERO-INTELLI-701]`

## 证据路径

- 客户端字节码（已反汇编核验）：
  - `analysis/scratchpad/command-closure-46-20261115/hero/IntelliMgr.prototypes.json`：
    - `LoginFinish`（#3）监听 `CampsiteMgr.PLACE_EVT` → 回调 `CheckUnLockIntelli`（#36）
    - `GetCanUnLockTypeL`（#49）遍历 `IntelliTable.Type`（`tid = 1..8`），调用 `MethodScript.ScriptEval(cfg.unlock)`（`389242300001..8`），收集未解锁且满足条件的槽位发送 `701 req_intelli_unlock`
    - `GetAwardType`（#27）：`award_type - star * 100`
    - `ParseLogin`（#8）：直接对登录模块 `27` 调用 `Codec.DecodePB('pb_intelli_info', bytes)`
    - `CheckAddData`（#19）：`701` 成功回包把 `rsp.intelli_list` **追加**到 `intelliL`；`UpdateData`（#18）：`702` 成功回包用 `rsp.intelli_list` **整表替换** `intelliL`
  - `analysis/scratchpad/activity-schedule-20261115/method461/assets/64-17847633969713463000-MethodScript.lua.bin`：
    - `ScriptEval(id)` 通过 `MULVN` 将 `id * 2` 作为键索引 `MethodScript.data`（原 2026-11-15 A 组复核直接搜索未乘 2 的 `389242300001..8` 导致误判脚本缺失）
  - `analysis/scratchpad/activity-schedule-20261115/method461/assets/64-11681858132935029000-MethodScript.data.lua.bin`：
    - 键 `778484600002..778484600016`（`389242300001..8 * 2`）对应 proto `1219..1226`，全部执行 `Method(168)(groupId, 3, role_id)`
  - `analysis/scratchpad/activity-schedule-20261115/method461/method-tables.decoded.json`：
    - `Method 168` = `CampsiteMgr.CampsiteHeroCMoreThan`（船舱第 `groupId` 组已放置英雄数 ≥ `3`），无任何解锁费用
  - `analysis/scratchpad/command-closure-46-20261115/hero/IntelliListNode.prototypes.json`：
    - `ShowAward`（#10）：`Award(info.award_type)`（`tid = star * 100 + awardTypeIdx`）与 `AwardType(award_type - star * 100).award`，发放 `fixed_award_n` + `extra_award_n`
    - `HandleDispatch`（#19）与 `HandleGetAward`（#17）：直接以 `start_list: [type]` / `finish_list: [type]` 发送 `702 req_intelli_batch_handle`，不涉及旧版 `IntelliDispatchForm` 选将
- 静态表与协议：
  - `personal-server/assets/tables/IntelliTable.data.json.gz`（`Type` 8、`Refresh` 41、`Quality` 4、`Award` 164、`AwardType` 4、`Const` 1、`Intelli` 24）
  - `personal-server/assets/protobuf/intelli.db.proto.bin`（`pb_intelli_info`）、`intelli.net.proto.bin`（`pb_intelli_unlock_req`、`pb_intelli_batch_handle`、`intelli_to_client`）

## 根因

1. `MethodScript.lua` 的 `ScriptEval(id)` 会先计算 `id * 2` 再索引 `MethodScript.data`，此前证据审计未乘 2 导致误判 `389242300001..8` 缺失并将 `701/702` 留在 `R1_FAIL_CLOSED_COMMAND_REASONS`。
2. 玩家在船舱第 1 组放置满 3 名英雄后，客户端 `CampsiteMgr.PLACE_EVT` 自动触发 `IntelliMgr:CheckUnLockIntelli()` 发送 `701 req_intelli_unlock({ intelli_id_list: [1] })`，被服务端以 `errCode: 5` 拒绝并弹出“配置出错”。

## 修复内容与影响范围

- 新增 `personal-server/game/intelli-service.mjs`（模块 `27`，命令 `701/702`）：
  - `701 req_intelli_unlock`：按 `CampsiteMgr.CampsiteHeroCMoreThan(type, 3)` 校验模块 `114` 对应船舱组放置英雄数 ≥ `unlock_params[0]`（3），按组内英雄总星级（上限 40）查 `Refresh.quality`、`Intelli`、`Const.fixed_award` / `AwardType.weight` 与 `Award[star * 100 + awardTypeIdx]` 生成槽位，持久化到模块 `27`；按 `CheckAddData` 契约仅返回本次新解锁条目（重复解锁幂等返回空列表）。
  - `702 req_intelli_batch_handle`：原子校验 `finish_list`（已开始且 `now >= finish_time`、未领奖）与 `start_list`（未开始、写入 `finish_time = now + Quality.finish_time(7200)`），通过 `grantResources` 发放 `fixed_award_n + extra_award_n`，写回模块 `27` 并按 `UpdateData` 契约返回完整 `intelli_list`。
  - `ensureLoginState`：按东八区 05:00 业务日跨日刷新已解锁槽位并重算船舱组星级。
- `personal-server/game/r1-fail-closed-command-service.mjs`：移出 `701/702`。
- `personal-server/game/gateway.mjs`：接入 `intelli` 服务实例、登录 `ensureLoginState()` 及 `701/702` protobuf 派发。
- `personal-server/config/intelli-tables.mjs` 与 `personal-server/config/command-dispatch-audit.json`：更新 `gameplayReady`、`unlockMethod` 及派发清单。

## 验证等级

- **组件测试**：`personal-server/test/intelli-service.test.mjs`、`intelli-evidence.test.mjs`、`r1-group-a-evidence.test.mjs`、`r1-fail-closed-command-service.test.mjs`、`cabin-service.test.mjs` 合计 27/27 通过；`npm run check:command-dispatch` 通过。
- **临时 TCP**：`intelli-service.test.mjs` 真实 TCP `909103 → 701 → 702(start) → 关服重开 → 909103` 验证模块 `27` 持久化通过。
- **部署**：合入 `origin/main` 后部署至命运一服，核对服务健康与 SQLite 完整性。
- **APK 真机**：待用户重登并在船舱放置/打开情报界面验收。

## 防复发措施

- 新增 `personal-server/test/intelli-service.test.mjs` 锁定 `<3` 英雄拒绝、`>=3` 英雄解锁与星级映射、重复 `701` 返回空增量、`702` 2 小时倒计时/发奖/防重领、05:00 跨日刷新及真实 TCP 重登模块 `27` 持久化。
- 更新 `BUG-MEMORY.md`：记录 `MethodScript.ScriptEval(id)` 查 `MethodScript.data[id * 2]` 的索引规则，以及 `701`（增量 `CheckAddData`）与 `702`（全量 `UpdateData`）的回包差异。

## 未验证项与已知边界

- 未在真机 APK 中实际点击验证情报界面展示、2 小时倒计时结束后一键领取与跨日 05:00 自动刷新表现。
