# GE2 / DP2 入口复盘

GE1 / DP1 只测了直接调用 104701、75001 私有列表和独立表文件，漏掉了客户端战斗入口、阵容镜像及实际双 ABI 资源。`DestinyPveActFightMgr` 原型 7 调用 FightMgr，原型 9 解码 `stm_data`。`GuildExploreMgr` 原型 48、78 需要 `snapshot_key` 和 ETF 节点号。回归必须通过 201 和结算包解码、实际 APK 内两份项目 bundle 逐项比对，覆盖重试和奖励事务。

## 触发和复现

2026-12-23 接续用户 09:28:58 进入 `75001/90000114` 的反馈。修复前用 `node --test --test-name-pattern 'gateway routes 93602|90000114' personal-server/test/camp-tower-destiny-pve-service.test.mjs personal-server/test/guild-activity-service.test.mjs` 复现两项失败。回廊 `201` 返回错误 5，前置怪物没有 `snapshot_key`。修复后同一用例经本地临时端口 `909103 → 104702 → 104701 → 201 → 207 → 207 → 75001 → 201 → 201 → 207` 解码，重复结算相同，重复挑战扣精力一次，50 变为 40。

## 原始证据与实现边界

客户端文件位于 `analysis/scratchpad/time-temple-20261108/project/`。64 位候选包内 `GuildExploreMgr`、`GuildExploreMapPreData`、`GuildExploreTable.data`、`LineupSnapshotMgr`、`DestinyPveActFightMgr`、`DestinyPveMgr` 六个 Lua 文件与分析输入逐字节相等。

| 原始分片 | SHA256 |
| --- | --- |
| `FightTable.Fight.830` | `d79833611b1eb1e3a8bab2320beed6cdaf6d63a8c78beb582778d06a43112227` |
| `FightTable.Team.211` | `fabb57905824036164b6026646487557531d57e3ee429332034fb5b601ddbfdb` |
| `FightTable.Team.230` | `2ce3adb56ef36b247cb04379bfe0957d0a94d359785358f6a8d797fca456a979` |

用 `tools/read-fight-shard.mjs` 的 `readFightShard` 读取 8300001–8300005 和 8300101–8300120，按 `def_team` 收集 21 队。`GuildExploreFightTable.data.lua.json.gz` SHA256 为 `0b5af4afe979e6f6a5ce4c9a75ed79d05ea1c16245e9a2984f7ecea3179fc8fd`。

- `LineupSnapshotMgr` 原型 2–5 和 `RobotTable.CustomRobotFigure[1]` 支持客户端机器人展示。补模块 146 及怪物镜像键。服务端按表中 `2110101` 对战。前置战斗 `8300004`、主图 `8300002`、建筑 `8300101..8300120` 都校验地图、节点和进度。建筑共享占领顺序，个人 `89311` 按位领取，`7405` 同步升级。
- `GuildExploreJackal` 原型 7、17、19 对应攻击人数、耗时、`89321/89322`。`Wolf` 和 `AttackWolf` 首档 180000 血，每 5 秒 50 点。测试推进 18000 秒，验证提前和重复领取都拒绝，结算按 `fixed_award` 发放。第 3 业务日起由主图拾取触发，`4101/7406` 通知。
- 主图两个建筑与四个巡逻点是本服固定位置，均校验 `Range`。机器人选择、触发位置、精力日补足和按队换算属性是本服推定。原服务端布点、宝箱随机池 661–663 与公会共享箱 89301 仍缺证据，宝箱只发已知固定项。小游戏、图鉴、商店、共享 Boss 属于原有未接通命令。
- `DestinyPveActFightMgr` 原型 9、15 以敌队序号取 10000/8800/7500。按队下发 `npc_attr_list`，保存首通阵容供 `DestinyPveMgr` 原型 19 访问 `lineup_list[1].team_list`。旧库增加可空快照列。压制模板实际影响当前引擎接入的圣器，其他尚未接入战斗的系统缺少原服数值比对。回廊胜利测试将敌方基础生命调至 100、攻击调至 1，以真实三队和技能逐层走完 300 层、900 场，检查首通、奖励、层号、队伍系数和封顶。原始强度另测败北、冷却和第 300 层敌阵。

## APK 候选验证

`node tools/stage-destiny-treasure.mjs apk/private-http-20261205-voucher.local-only.data/staging/assets <新目录>`。每个架构重新读取并比对 10928 个 TextAsset，仅修改展示表最后一行结束时间。两份表在 1797181199、1797181200、1797213600、1798000000、1798423200、1893456000、2147483647 均唯一命中第 30 行。双 ABI 新 bundle 的 SHA256 依次为 `cb779373e5db3b0305d703162cb2d6db75ad86ec0124bfc49e9527804c204a30`、`1300a22ec316e7c73a2c91b5b3c113c697fed5ca51174018efd3509470a1a740`。

复核签名包 11906 个非签名条目，差异仅两份项目 bundle 和 `assets/update.txt`，三项均与 staging 哈希一致。`apk/ge-dp-20261223.local-only.data/` 中 `signed-artifact.json`、`signature-verification.txt`、`signed-badging.txt` 记录包身份、签名和对齐。包和备份哈希见 [APK 记录](../../../apk/README.md)。本次按要求仅本地验证并推送代码与证据。部署、设备登录和界面验收待后续执行。

## 全量验证

使用 v9 APK 提取的 64 位项目 bundle 设置 `FC_RECHARGE_CLIENT_BUNDLE`，R2 双架构目录设置 `FC_VOUCHER_PROJECT_BUNDLES`，执行 `npm run test:all --prefix personal-server -- --test-concurrency=6`。原始日志 `analysis/scratchpad/ge2-dp2-verified.local-only.log` SHA256 `ee7c6e2da9f49ffe261171c686ca3c950358fd9479d44086019d09a1d7055a5a`，以下为原始输出节选。

```text
✔ corridor renewal isolates reused IDs, emits both login blocks and simulates the shipped encounter (673.5481ms)
✔ corridor win commits rewards and first pass together, encoding failure rolls both back (375.946ms)
✔ all 300 v4 layers resolve their three defender teams, rewards and first passes (44351.8122ms)
✔ gateway routes 93602, 93603, 104702 and the renewed 104701 on a temporary port (1850.1389ms)
✔ checked-in dispatch audit matches live supports and gateway routing (3151.0694ms)
✔ 90000114 returns the private pre-map, persists pickup and transitions to 90000110 (1445.5281ms)
✔ v9 daily UI uses daily stock despite expired Week Hunt and routes both paid offers (76.5732ms)
✔ v9 voucher success increases shared total, day and max amounts while compensation stays excluded (146.6287ms)
✔ 32-bit paid offer prefers sufficient vouchers without changing deliberate alternatives (236.6132ms)
✔ 64-bit paid offer prefers sufficient vouchers without changing deliberate alternatives (242.4477ms)
ℹ tests 2526
ℹ suites 0
ℹ pass 2526
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 173797.676
```
