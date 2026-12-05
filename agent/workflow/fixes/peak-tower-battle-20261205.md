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
