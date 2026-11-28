# B17 圣器主动技已上阵但战斗中不施放

2026-11-28 至 29（Asia/Singapore）。基线 `83bfed5`，分支 `feat/artifact-casting-20261128`。用户先要求确认缺口，再要求实现。复现入口为 208/209 保存圣器、201 开战、207 结算，以及共用 PvP 模拟器。

## 复盘和修前证据

B13 接入了团长初始技能列表与圣器减伤作用域。修前专项仅核对了属性与初始技能列表。主线、精英和共用 PvP 调用 `simulateBattle` 时仅传两方英雄/NPC。部署包 `73a16e5` 的本地副本复验中，双方上阵圣器打满 30 回合，120 条动作里没有团长施放，换成备战后动作流及结算相同。本轮先加出手、消耗与伤害回归，修前日志 `analysis/test-runs/artifact-active-cast-20261128/before.log` 首先报告团长攻击缺失。 [B13](artifact-combat-20261128.md) [回归](../../../personal-server/test/artifact-combat.test.mjs)

### 2026-12-01 主线合入复盘

在基于 `main@3135dc1` 的新 worktree 重放施放改动时，核查 `208` 保存后的重登。上一轮临时 TCP 在同次登录中直接从装备走到开战，未覆盖模块 9 的登录修复。该修复源于玩法阵容英雄名单过期，会把整队从当前预设重新复制，连带覆盖由 `208` 单独保存的 `artifact_list`。修前临时 TCP 读回 `[]`，预期为 `[200110]`。登录修复现保留玩法队伍已有的圣器列表，包括主动卸下留下的空数组。未存该字段的旧队伍沿用当前预设，缺队号的旧单队存档按默认队号配对。显式 `209` 复制仍同步新预设。新回归在保存后先重走 `909103`，核对登录模块 9、`201` 实际命中及 `207` 结算，再验证换预设、卸下、重登和重新开战。 [原阵容修复](../journey-quickrun-supply-20261031/implementation.md) [临时 TCP 用例](../../../personal-server/test/artifact-gateway.test.mjs)

合入时保留主线中断后的原战报结算及 GM 英雄数值快照。普通、精英和共用 PvP 同时传入该快照与团长装备，并用战斗服务时钟判断第二组开放日。 [主线](../../../personal-server/game/mission-fight-service.mjs) [精英](../../../personal-server/game/elite-mission-battle.mjs) [PvP](../../../personal-server/game/pvp-battle.mjs)

全量回归发现网关新增时钟参数后，派发审计仍记录旧源码 SHA。用仓库生成器重建，1407 个命令的派发结果一致。修改网关源码时应同时通过审计的 `--check`。 [派发审计](../../../personal-server/config/command-dispatch-audit.json)

## 原客户端证据

- APK 只读分析使用小米官方渠道 `com.woobest.mysq.mi` 364257 的几个 ZIP 成员。逐个核对 ZIP CRC 和资产 SHA256。它的 `ArtifactTable.data.lua`（`fd19930c5ef5b9a1b8cd4a41bae070ec611a2e4772787eec19f881791139cece`）与仓库 364110 表构造解码完全相同，`FightTable.Ability.7.data.lua`（`f8704e3a1e388cdcb868136438dbd1e3f5906a1d2652d333d7b008c4c809da55`）与原证据字节一致。 [小米发行页](https://app.mi.com/details?id=com.woobest.mysq.mi) [原数据](../../../docs/gameplay-operations/rules/tables/ArtifactTable.md)
- `FightTable.AbilityDes.70020/70030.data.lua` 配 `text_zh_cn.bin`（`6c5d5b8cbe55c665579c6a9ad0ca2c78ea3c64c80f7bdecf24aaeb0d18a61027`）提取 165 条气势消耗档的描述。文本 70299、666311、666314 说明普攻、敌方败退增加气势，五星技能说明给出第二回合末额外回复 10 点。两组各三格、上限 150、冷却独立。`CaptainFighter.InitGroupSkillList` 按原槽号分组，`GetSkillCostAttr` 取 66/128，`GetSkillNowCD` 取 136–141。`ActionAttrSync` 接收绝对属性值。 [原技能动作分类](../../../personal-server/assets/tables/FightAbilityTypes.data.json.gz) [协议](../../../personal-server/assets/protobuf/fight.db.proto.bin)
- `AttributeHero.CalcHeroAveAttack` 对真实出战英雄求攻击均值向下取整；`AttributeLead.CalcFinalValues` 叠加团长攻击 69，再按 70 比例计算。双组门禁 `1310` 为开服第 12 天、团长至少 58 级，槽 5/6 还分别要求 63/69 级。 [功能 1310](../../../docs/gameplay-operations/appendices/feature-unlocks.md) [Wear 原表](../../../docs/gameplay-operations/rules/tables/ArtifactTable.md#wear)
- `ActionAfter` 原型 0 在无有效 `ab_tid` 时走 `ParseOther`。有技能 ID 的团长动作会按该 ID 记录施放回合。两版卡片都按消耗档 ID 查最后施放，再读取冷却属性。银夜长弓的消耗档 `run_type=1` 没有演出，映射档 `run_type=4` 有 `MutableAimHit`。该演出按 `aim_list` 与 `harm_list` 较短者取箭数，`FightActionData.SetFatHarm` 拒绝同一行动的第二个 `106`。 [原演出映射](../../../docs/gameplay-operations/rules/tables/ArtifactTable.md#abilityredirect)

## R12 圣器主动技施放

主线、精英及共用 PvP 在模拟前装配团长。团长攻击读取出战均值、圣器培养与羁绊属性，行动队列和胜负仍由冒险者和 NPC 推进。实际出手从存档的所属队伍、圣器品质、星级和槽位取原技号，空槽保留原索引。消耗与冷却逐档读取 `ArtifactTable.Ability`。 [编队装配](../../../personal-server/game/mission-fight-service.mjs) [调度](../../../personal-server/game/artifact-battle.mjs)

气势采用兼容推定。初始为 0，每次实际普攻加 5，敌方每名败退加 10，同一结算窗口内立即复活的目标跳过，双方按各自事件计数。每件已接入的五星圣器为所属组在第二回合末加 10。调度检查英雄行动与回合起止边界，优先尝试首个未施放的有效槽。该槽气势不足时可重放此前已完成冷却的槽。普攻增量、败退增量、天赋作用域及具体调度边界仍缺原服逐步数值。 [施放顺序的玩家观察](https://www.taptap.cn/moment/624009521655711714) [五星天赋的玩家观察](https://www.taptap.cn/moment/641594378841751557)

| 圣器 | 已实现的主动效果 |
| --- | --- |
| 破晓法杖 | 群伤、空位增伤、本击暴击和暴伤、高星降低最终减伤 |
| 纯白之刃 | 取生命比例最高的三名目标，目标不足时飞剑循环，按星档附加真伤及低血队友治疗 |
| 炽魂赤斩 | 前排优先、扣怒、降低最终减伤，随星档加入防御、回怒速度与最终伤害削弱 |
| 日冕圣杯 | 全队治疗、增伤、减伤，随星档净化和后续愈合 |
| 银夜长弓 | 按已释放的普通终结技增加箭数，逐箭抽目标，三层燃烧、星档扣怒和减益 |
| 命运之矛 | 群伤、后排加伤、永久圣器伤害易伤，按星档施加行动前后的限额生命流失 |
| 夺魂冥月镰 | 锁定最高能量的敌方，给我方最高攻击者转移能量，按星档执行攻击转移、相邻溅射与噬魂 |
| 忘川浮梦琴 | 复活队友、三个低血队友治疗和回能、高星净化、全队音律减伤及回合末恢复 |

这八件圣器对应 90 条气势消耗档，包含破晓法杖和纯白之刃的两个五星品质进阶档。倍率来自发行动作的原始文案。伤害沿用现有兼容引擎的防御及波动公式，圣器命中不触发通用受击回怒。纯白之刃的生命比例排序依据同版本目标规则。持续效果的时序、通用减益抗性与数值叠加仍采用当前兼容引擎。

夺魂冥月镰 `601800084–601800094` 的相邻关系采用六格阵型的同行相邻或同列，溅射跟在主击的 `sub_harm_list`。忘川浮梦琴 `601800095–601800105` 先按槽顺序复活，再选定生命比例最低的三个存活目标。每次最多复活两人，每侧全场最多四人。音律的最终减伤与圣器减伤按当前引擎叠加。十星音律还声明魔灵减伤，当前战斗无独立魔灵伤害来源。 [效果实现](../../../personal-server/game/effects/artifact-skills.mjs)

主动技用 `101/102` 包住施放，`106` 同行动写一次并保留逐段顺序，`116` 同步气势和冷却绝对值。纯白之刃的三段演出为 `AbilityShowConfig[80/81]`，每剑的附加真伤随该击写入 `sub_harm_list`。长弓依客户端消费者采用先消耗档、后映射演出档的兼容报法，前一窗只写气势和冷却，后一窗写逐箭目标与伤害。后续持续伤害和治疗使用独立行动 ID，`ab_tid=0` 进入客户端无技能演出的处理。燃烧、愈合和损伤缺该技能绑定的原 Buff ID，其数值进入战斗和战报，图标待证。 [战报投影](../../../personal-server/game/mission-fight-service.mjs)

其余 10 件圣器的原上阵技能列表可读，主动技拼接与运行时触发仍待实现。待证分支包括能量回复限制和溅射防递归、霜冻层数和控制移除、重伤及回溯、开局庇护和追加施放。额外技能 `sp_ability`、飞升、特殊对局团长配置和原服团长战力换算待证。

## 验证

- 组件覆盖 90 个已接入档位、双方团长出手、伤害变化、每槽冷却、独立气势、第二组门槛、五星天赋作用域和复活后的气势。另逐包解码弓的消耗和演出、分段伤害、镰的相邻溅射及琴的复活和回合末治疗。 [组件测试](../../../personal-server/test/artifact-combat.test.mjs)
- 临时 TCP 先用 `208` 保存圣器，再经 `201` 生成含团长伤害和冷却的战报，用 `207` 完成结算。独立服务器包启动测试在临时目录执行。生产部署、APK 装备与回放均待验收。 [TCP 测试](../../../personal-server/test/artifact-gateway.test.mjs) [启动测试](../../../personal-server/test/self-contained-deployment.test.mjs)
- Node 26 串行运行 13 份专项文件，105 项全部通过。串行 `npm test` 共 654 项，649 通过、5 跳过。日志见 `analysis/test-runs/artifact-active-cast-20261128/serial-targeted.log` 和 `serial-fast.log`。首轮并行时阵营光环网关测试超过 10 秒，串行复验通过。
- 复发检查必须经真实出战入口等到团长的 `101`，按行动 ID 关联伤害或治疗、消耗、冷却及 `102`，并和备战结果比较。面板、`ability_list` 或协议编码成功只能覆盖装配。新增多段技能同时断言序列中的目标重复项与每行动的 `106` 包数。

## 2026-12-01 合入前验证

- 基于 `3135dc1` 的全量回归覆盖 3440 项。首轮 3429 项通过、5 项跳过、3 项 TCP 超时、3 项断言失败。派发指纹重建后通过检查，三个超时用例均串行通过。
- 最终旧队号回归通过。串行专项 61 项中 60 项通过，涵盖 208/209、909103、201/207、精英临时 TCP、共用 PvP、GM 数值快照和独立发布包启动。专精 659/660 的面板生命断言，以及白绫活动暂停断言，在未接入本轮改动的 `3135dc1` 上复现同样结果。
- 验证期间本地 `main` 前进到 `9e5cbbb`。候选变基后重新生成派发指纹，并在最终代码上串行通过 69/69。覆盖圣器换装、旧队号、主线、精英、PvP、存档重登、GM 数值、ETF 及独立包启动。 [最终专项日志](../../../analysis/test-runs/artifact-combat-20261201/rebased-main.log)
- 本轮的测试日志位于新 worktree 的 `analysis/test-runs/artifact-combat-20261201/`。正式区服和 APK 回放待验收。
