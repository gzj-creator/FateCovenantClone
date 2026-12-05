# PT1：勇士之塔 / 天极之塔 `1112`、`201/207` 战斗分流与模块 13 同步（2026-12-05）

## 现象与触发
- **进塔**：APK 进入勇士之塔发送 `1112`（`peak_tower_avg_layer`），原服务端返回 ETF 单元素元组 `{0}`（`encodeEtfIntegerTuple([0])`）导致客户端页面卡死；改为单个 ETF 整数 `encodeEtfInteger(summary.average)` 后按钮可点。
- **开战**：2026-12-05 19:01 真机两次对第 1 层发送 `201`（外层 `fight_tid=1010001`，内层 `peak_tower_req.challenge_tid=1`），服务端误识别为精英关卡并返回 `err=5`（“配置出错”），未返回战报。

## 证据路径
- 线上 `1112` 修复差异：`/data/game/realms/1/release/game/peak-tower-service.mjs`
- 误判入口：`personal-server/game/mission-fight-service.mjs:805` 与 `personal-server/game/elite-mission-battle.mjs:45-65`
- 协议定义：`personal-server/assets/protobuf/peak_tower.db.proto.bin`（`pb_peak_tower_data`、`peak_tower_req`）、`peak_tower.net.proto.bin`（`peak_tower_back`）
- 配置表：`personal-server/assets/tables/PeakTowerTable.data.lua.json.gz`（`PeakTower[1].fight = 1010001`, `fighting_power = 15009`, `pass_award = [157002, 201500, 101800]`）

## 根因
1. `peak_tower_req.challenge_tid` 与 `pb_elite_mission_req.mission_id` 共用 protobuf 字段号 1（varint），`eliteBattle.matches(request)` 仅凭能否解码就抢占了 `201`，未校验外层 `fight_tid` 是否属于精英表。
2. `mission-fight-service` 此前没有挂载 PeakTower 的 `201/207` 战斗/结算路径。
3. `peak-tower-service.mjs` 的 `1112` 仍在仓库中返回 `encodeEtfIntegerTuple`，且 `peak_tower_state` 变更后未同步写入登录模块 13（`pb_peak_tower_data`）。

## 修复范围
- `personal-server/game/peak-tower-service.mjs`：
  - `1112` 改为返回单个 ETF 整数 `encodeEtfInteger(summary.average)`；
  - 新增 `PEAK_TOWER_MODULE = 13`、`syncModule13` 与 `loginPayload`，每次状态写入及 `909103` 重登均同步模块 13；
  - `challenge` 支持 `grantPassAward: true` 在首次通关胜利时发放 `PeakTower.pass_award` 并写入 `peak_tower_back.res.changes`。
- `personal-server/game/peak-tower-battle.mjs`（新增）：
  - 按外层 `fight_tid === PeakTower[challenge_tid].fight` 精确分流；
  - `201` 模拟 6-NPC 守方战斗（按 `PeakTower[layer].fighting_power` 缩放战力，若未来补入 `Fight[1010001]->Team[1010001]` 原表则可直接走 `enemyProvider`），返回 `pb_fight_response`（`report.type = 3`, `tid = '1010001'`, `finish = false`）；
  - `207`（`fight_type = 3`）仅在胜利时推进层数并发放通关奖，重复 `207` 幂等返回缓存结算，失败不推进层数。
- `personal-server/game/elite-mission-battle.mjs`：`matches(request)` 校验外层 `fight_tid` 与精英/BOSS 配置一致，禁止抢占其他玩法。
- `personal-server/game/mission-fight-service.mjs` & `personal-server/game/gateway.mjs`：接入 `peakTowerBattle`（`201/207/202`）并在 `909103` 登录时同步模块 13。

## 验证等级
- 组件与临时 TCP 测试：`test/peak-tower-battle.test.mjs`、`test/battle-peaktower-service.test.mjs`、`test/elite-mission-battle.test.mjs` 与 `npm run check:command-dispatch` 全部通过。
- 部署验证：命运一服 `VACUUM INTO` 备份后重启并通过 `deploy-realm.mjs ready` 与五端口核验。
- APK 真机验收：待用户在命运一服重登实测第 1 层开战、回放、结算与重登模块 13 同步。

## 防复发措施
- 新增 `personal-server/test/peak-tower-battle.test.mjs` 固定验证：`1112` 单整数 ETF、`201` 共用字段号不被精英误判、`report.type=3` & `finish=false`、胜利 `207` 推进层数与幂等、失败不推进、模块 13 与 `loginPayload` 一致。

## 未验证项与已知边界
- 当前仓库 `JourneyFightTable` 不含爬塔 `Fight[1010001] -> Team[1010001]` 原 6 NPC 资产，现阶段用已验证可渲染的 6-NPC 阵容按 `PeakTower[layer].fighting_power` 缩放战力；后续导出完整爬塔 `Fight/Team` 表后可通过 `enemyProvider` 无缝替换为原 NPC 站位。

---

## 复发复盘与彻底修复（2026-12-05 20:50，FT1 + PT1 合并与原表敌阵还原）

### 复发经过与真机证据
- 2026-12-05 19:33–19:38 一服部署 `0ade27f`（PT1）时，覆盖了 `/data/game/realms/1/release/game/gateway.mjs`，将 18:16 线上升级的 FT1 时装登录投影（`fashion-login.mjs` + `FashionTable.data.rows.json` + `gateway.mjs` 模块 110 投影）冲掉。
- 2026-12-05 19:49–19:51 真机 PKR110（`cf103355`，`com.jzyx.ps` `1.55.090365`）日志 `Info_2026_12_05- -19_49_54.txt` 复现卡死：
  - `19:50:04.733` / `.778` 登录属性汇总阶段 `FashionUtil.lua.txt:96 GetLvTidByLv` 再次报 `ipairs(nil)`；
  - `19:50:09.136` / `19:50:22.059` 进入 `PeakTowerForm` 时 `PeakTowerScene.lua.txt:565 LoadingLead` 报同样错误，`captainModel` 为 `nil`；
  - `19:50:12.368` 点击「开始挑战」后 `PeakTowerScene.lua.txt:272: attempt to index upvalue 'captainModel' (a nil value)`，未发 `201` 请求（一服 `events.jsonl` 在 `11:50:08` 正常返回 `1112/seq12 = 0` 后无 `201`），遮罩不消失。
- **为什么上次记录和测试没拦住**：
  1. FT1 热修直接打在了远端 `/data/game/realms/1/release`，未提交进 `origin/main`，导致基于 `origin/main` 发布的 PT1 覆盖丢失了 `fashion-login.mjs`；
  2. 此前未能定位角色 1 模块 110 写入 `时装 11 lv=1` 的源头。本次核对 `ce0cd32`（`benefit-commerce-service.mjs`）发现 `82602 fashionActivate` 硬编码写入 `lv: 1`、`82604 fashionLevelUp` 未校验 `FashionTable.Lv`，且旧单测用无等级时装 `1` 断言 `lv=2`；
  3. PT1 上线版本使用了硬编码占位怪 `DEFAULT_PEAK_TOWER_NPCS`，且 `targetPower` 未被 `reportBattle` 消费，实际退回玩家均值 × 0.88。

### 本轮彻底修复范围
- **时装登录投影 + 源头根治**：
  - 合入 `personal-server/assets/tables/FashionTable.data.rows.json`、`personal-server/game/fashion-login.mjs`（新增 `hasFashionLevelConfig` / `fashionMaxLevel`）并在 `personal-server/game/gateway.mjs` 登录 `909103` 恢复模块 110 投影（只投影无等级配置时装的正等级为 `0`，不改存档字节）。
  - 修复 `personal-server/game/benefit-commerce-service.mjs`：`82602` 激活无 `FashionTable.Lv` 行时装时写 `lv=0`（有等级配置如 `25` 写 `1`）；`82604` 拒绝无等级配置或已满级时装升级。
- **原版爬塔敌阵 + 完整战斗契约**：
  - `tools/read-fight-shard.mjs` 补齐 `TGETV` opcode；新增 `tools/extract-peak-tower-fight-table.mjs` 从原客户端 `FightTable` 分片提取全部 9,000 层 `Fight`、33,550 支原 `Team` 与 212 条 `Fighter` 到 `personal-server/assets/tables/PeakTowerFightTable.data.json.gz`（全部 9,000 层经 `resolveFightTeam` 验证 9,000/9,000 通过；1–1150 层为单队，1151–9000 层为 2–5 队）。
  - 新增 `personal-server/config/peak-tower-fight-tables.mjs`；重构 `personal-server/game/peak-tower-battle.mjs` 移除占位怪 `DEFAULT_PEAK_TOWER_NPCS`，直接走原表 `Fight → Team → Fighter → NpcAttr × NpcAttrRatio`（第 1 层 `1010001` 原敌阵 `3030200/3030400/3020400/2030500/3030300/3010200`、loc `1..6`、`team_lv=20151`；第 2 层 `1010002` 原敌阵 `2010100/4020500/3030300/2020200/3020100/1020500`）。
  - `personal-server/game/peak-tower-battle.mjs` 适配 `FightMgr` 原型 12 的 `STM_TYPE_SYNC (stm_type=1)` 同步结算（直接提交并返回 `finish=true` 与真实 `stm`）及普通 `201 → 207` 异步结算（`finish=false`）。
  - `personal-server/game/mission-fight-service.mjs` 的 `requestedMembers` 优先读取 `fight.lineup` 对应的 `play_lineups`（爬塔为 `type=2`），缺失时回退主线 `type=1`。

### 验证等级与防复发
- **组件 + 临时 TCP（本地）**：`fashion-login.test.mjs`、`live-batch-five-fixes-20261204.test.mjs`、`battle-peaktower-service.test.mjs`、`peak-tower-battle.test.mjs`、`battle-peaktower-loop.test.mjs`、`elite-mission-battle.test.mjs`、`mission-fight-service.test.mjs` 共 55/55 通过；`npm run check:command-dispatch` 通过（1407 条命令，0 未路由）。
- **防复发测试**：`battle-peaktower-loop.test.mjs` 注入一服角色 1 真实损坏模块 110 字节 `080b120200101a04080b1001`，同连接端到端断言 `909103` 模块 110 投影为 `lv=0`（库内字节不变）→ `1112` 标量整数 `0` → 第 1 层 `201` 原敌阵与不提前推层 → `207` 原子结算与幂等 → 重登模块 13 为第 1 层 → 第 2 层 `stm_type=1` 原敌阵同步结算到第 2 层与 `1112=2`。
- **已知边界**：1151–9000 层为 2–5 队多队战斗，当前 `configuredNpcTeam` 明确 fail closed（code 5），不静默丢队。
- **生产库副本演练**：使用 `/data/game/backups/peak-tower-full-20261205-205225/game.before.sqlite` 副本，以真实角色 1 账号走完整 TCP：`909103` 模块 110 时装 11 投影为 `lv=0`（库内字节不变）→ `1112=0` → 第 1 层 `201 (1010001)` 返回原 6 守方、56 动作胜利 → `207` 原子结算推进第 1 层并返 3 项奖励、重复 `207` 幂等 → 重登模块 13 为第 1 层。
- **正式一服部署**：2026-12-05 20:54:26（UTC+08:00）同步 9 个文件至 `140.143.142.251:/data/game/realms/1/release` 并重启 `fate-covenant-realm-1@data-game.service`（PID `1122711 → 1187615`，`active`），五端口（`18880/18881/18882/19090` 与回环 `127.0.0.1:18883`）及 `command_dispatch_audit`（1407/0 未路由）就绪，线上库 `PRAGMA quick_check=ok`（`roles=2/accounts=2` 未改动）。回滚件与库备份位于 `/data/game/backups/peak-tower-full-20261205-205225/`。
  - `gateway.mjs`: `0d00310972f7f06d2ae13a91044d3114d24acfc35f00250650e56fff1128241a`
  - `fashion-login.mjs`: `43225a15329fb043b1b432f0f15e8b376613d69edd9764759eca3663842f1e48`
  - `peak-tower-battle.mjs`: `047928c47ff85aa6f09de55562233742610cfbf29c0319953cbfc5bea9164b52`
  - `mission-fight-service.mjs`: `37f4deeae1869a5b9e998c2c3629aada5194e27b3701c824973ba49e864e58aa`
  - `benefit-commerce-service.mjs`: `4391c7d6545cd9ee328cdfaf75ffe512fc04d8581bcd8fe33fd6b910afe977be`
  - `PeakTowerFightTable.data.json.gz`: `5ea2613522e7bb33f4e43351bf98ac2664d0b110eac3c8e3da62adebfe752194`
- **APK 真机验收（1–7 层开战与结算通过）**：2026-12-05 21:04–21:06 真机 PKR110（`Info_2026_12_05- -21_04_55.txt`）重登命运一服后，0 条 `FashionUtil`/`captainModel` 异常，丝滑连打第 1–7 层并完成 `PeakTowerLineupEditForm`、结算弹窗 `FightResultPeakTowerForm` 与「下一层」切换；一服 `events.jsonl` 证实每层均走原表 `Fight->Team->NpcAttr`、原 6 守方、`201 → 207` 正常提交。

---

## 冲塔奖励 `9005`（组 `1602`）领取失败修复（2026-12-05 21:10）

### 现象与证据
- 玩家真机通关第 1–7 层后，21:06:05–21:06:07 连续点击冲塔成就奖励，客户端发送 `type=9005, taskInput=16020001`（seq 40/42/43/45/46），一服 `events.jsonl` 全部记录 `common_task_rejected, code=5, message="Common task progress is not implemented"`。
- 核对 `CommonTask` 全部 4 个组（`1201/1202/1602/9001`）与 `TaskType`：`1602`（`TID_TASK_PEAK_TOWER_CHALLENGE_TO`，1,800 行，每 5 层一档，全部带有效 `award/award_n`）使用 `progress_type=1, progress_fun=12`，`task-service.mjs` 尚未实现 `progress_fun=12`。

### 修复范围与验证
- `personal-server/game/task-service.mjs`：新增 `PEAK_TOWER_MODULE=13`、`PEAK_TOWER_LAYER_PROGRESS=12` 与 `peakTowerLayerProgress(model, codec, db)`（读取模块 13 `pb_peak_tower_data.layer` 并以 `peak_tower_state.layer` 兜底校验），同时接入 `commonTaskProgress` 与 `currentTaskProgress`，覆盖全部 1,800 条 `1602xxxx` 冲塔任务。
- `personal-server/test/battle-peaktower-loop.test.mjs`：新增同连接临时 TCP 端到端回归：2 层领 `16020001` 报 `5` → 连打至 5 层领 `16020001` 成功获 `[157002×3000, 201500×10000]` 与 `receive_list` 位 1 → 重复领报 `310` → 未达 10 层领 `16020002` 报 `5` → 重登模块 90 槽 2（组 `1602`）位 1 持久化。
- 本地定向回归：`battle-peaktower-loop.test.mjs`、`task-service.test.mjs`、`peak-tower-battle.test.mjs`、`fashion-login.test.mjs` 共 27/27 通过。
- 远端一服部署与真机领取验收：随本轮部署更新。
