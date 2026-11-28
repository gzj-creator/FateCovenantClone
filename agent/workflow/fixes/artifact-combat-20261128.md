# B13 圣器养成属性和上阵技能缺失

2026-11-28。用户要求在新手和英雄羁绊修复中一并静态检查圣器技能、养成属性与羁绊。触发入口为圣器培养 `37060/37061/37068/37069/37070/37071/37074`、布阵 `208/209`、属性 `1316` 与普通/精英 `201`、共用 PvP 战报。当前无该问题的客户端日志或请求序号。

## 复盘

B3 对专精与突破先扣料后无收益的问题补了属性读写闭环，测试范围为英雄养成。EQUIP-ARTIFACT 的旧专项只验证模块 50、消耗、回执与重登，未从养成请求复验 1316、战报初始值和实际战斗。B12 的英雄羁绊专项使用不携带圣器养成的阵容，留下圣器减伤消费者缺口。本轮先加覆盖已拥有及未上阵圣器的属性断言、同一战斗两方的归属断言和上阵技能原档位断言。

原 `pb_artifact_info` 与 `pb_lineup_team` 分别保存养成状态和每队圣器。`assembleHeroAttributes` 一直未读取圣器属性。`mission-fight-service` 和 `pvp-battle` 的虚拟团长曾固定输出空 `init_attr` 和空 `ability_list`。 [模块 50](../../../personal-server/assets/protobuf/artifact.db.proto.bin) [队伍协议](../../../personal-server/assets/protobuf/lineup.db.proto.bin) [团长战报协议](../../../personal-server/assets/protobuf/fight.db.proto.bin)

技能目录中的「坚毅」`120000045` 旧版用通用减伤近似前两回合圣器减伤。战斗引擎计算减伤时未检查动作类型。通用定时状态在施加的回合末跳过扣计，把回合初施加的两回合状态拖到第三回合。 [技能目录](../../../personal-server/config/skill-database.json) [修前属性和装备断言](../../../analysis/test-runs/artifact-combat-20261128/before.log) [修前减伤断言](../../../analysis/test-runs/artifact-combat-20261128/damage-scope-before.log)

## R11 圣器属性与上阵技能增补

- 从模块 50 槽 0 读取原存档。按 `star/quality/star_node`、`level` 取各自累计行，突破和神锻阶奖励按已达成行累加，神锻材料已用数量乘 `ForgeType.attr_value`。品质读取同一 TID 和当前品质的 `QualityAddition`，跃升读取已保存的 `is_fly_up` 及原星级条件，图鉴取 `handbook_list` 已保存的节点。此为按表形状与当前存档语义采用的服务端兼容口径。 [原配置](../../../docs/gameplay-operations/rules/tables/ArtifactTable.md) [升级分表](../../../docs/gameplay-operations/rules/tables/ArtifactLevelUp.md)
- 羁绊使用 `37069` 激活的 `fetter_list`，逐行核对拥有和星级，重复 ID 只生效一次。各阶按配置累加，`attr_hero` 走所有已出战英雄的属性，`attr_lead` 走团长。属性 201–204、209 由 `AttrType.exchange` 投影到生命、攻击和两项防御，212、213 投影到增伤、减伤。上述养成与羁绊属性可由未上阵的圣器提供。原客户端属性表的 `effect_rang`、字段名和交换关系支持归属区分，账号全局属性的外部说明是早期公测玩家稿，未作为同版技能时序证据。 [归属与换算](../../../personal-server/game/artifact-rules.mjs) [官方账号发布的公测说明](https://www.taptap.cn/moment/586240794927563629)
- 1316、803、主线与共用普通 PvP 使用同一属性来源，精英模式复用 `reportBattle`。同一场 PvP 覆盖两方的属性归属。1316 缓存包含模块 50 的原始内容。主线和 PvP 的减伤、增伤读取常驻属性，并把同一个战斗属性键合并后下发。团长初始属性读取 `Normal.lead_def_attr`、培养和羁绊的团长贡献，键号取 `AttrType.fight_attr` 或 `exchange`。团长属性专用的战力换算和主动技能实际消费仍待证。 [英雄与阵容组装](../../../personal-server/game/attribute-service.mjs) [主线战报](../../../personal-server/game/mission-fight-service.mjs) [PvP 战报](../../../personal-server/game/pvp-battle.mjs)
- `ArtifactTable.Ability` 的 195 行中，165 行有 `momentum_cost`、30 行消耗为 0。开战用各队保存的 `artifact_list`、已拥有对象、星级及当前品质选有消耗的主动技。三星首次读取两回合间隔，五星开始读取 25 气势。两件初始圣器五星各有升品前后同星独立 ID，按已保存品质选取。按编队顺序下发原技能 ID，识别团长时不计其为出战英雄。 [技能表](../../../docs/gameplay-operations/rules/tables/ArtifactTable.md#ability) [开战技能选择](../../../personal-server/game/artifact-rules.mjs)
- 女王露奈尔同场圣器减伤及「坚毅」的 35% 减伤接入伤害的圣器动作作用域。坚毅在首轮开始前设置两回合状态，第二轮末结束。测试对比相同种子的普通伤害，独立用伤害执行器验证圣器伤害 100→65。 [减伤计算](../../../personal-server/game/effects/effect-executor.mjs) [羁绊投影](../../../personal-server/game/lineup-fetter.mjs)

## 验证与待证

- 组件回归逐行核对 130 条圣器羁绊、18 件圣器和 165 条主动技选择，覆盖低星小段、两项防御、团长属性、旧存档图鉴节点、重复激活、对侧、减伤作用域和到期。 [组件测试](../../../personal-server/test/artifact-combat.test.mjs)
- 临时 TCP 使用隔离 SQLite 测试 208 布阵、37060 升星、37061 神锻、37069 激活、37071 突破、37074 跃升，并走 1316→37070→1316→201→207 校验扣料后生命和战力变化、开战读取持久状态和正确星级技能 ID。 [临时 TCP 测试](../../../personal-server/test/artifact-gateway.test.mjs)
- 专项 167/167、发布源码副本 133/133、快速套件 560 通过、2 跳过、0 失败。保留旧存档默认主线队伍序号后，两份源码的最终主线、圣器、803 与临时 TCP 回归各 45/45。 [专项](../../../analysis/test-runs/artifact-combat-20261128/focused.log) [发布副本](../../../analysis/test-runs/artifact-combat-20261128/release-copy.log) [快速套件](../../../analysis/test-runs/artifact-combat-20261128/fast.log) [工作区复验](../../../analysis/test-runs/artifact-combat-20261128/final-workspace.log) [发布副本复验](../../../analysis/test-runs/artifact-combat-20261128/final-release-copy.log)
- 主动技的匹配已进战报初始数据。运行时仍缺气势积累、首次与随后的释放顺序、原动作类型和每件圣器的效果实现。额外技能包括 `sp_ability`、`beyong_ab`、`FlyUpSkill` 与零消耗变体，只有标识或部分原配置。保留这些缺口的待证状态。勇闯名人堂 91104 的独立选择、租借圣器与活动特殊阵容仍需各自的战斗证据。品质、注入、图鉴升阶、皮肤原命令的存量证据缺口见现有养成记录。 [现有养成记录](../gameplay-completion/EQUIP-ARTIFACT/implementation.md)
- 防复发要求同时核对培养并扣料后战力、战斗初始值和实际结算数值。战报技能列表和实际释放分别断言。含圣器前后两方、旧档、无圣器与冷却档位的场景纳入定向回归。
- 命运一服已运行 `73a16e5`，APK 待验收。 [发布验收](../public-deployment-20261110/20261128-combat-attributes-realm-1.md)

2026-12-01 更新。主线、精英和共用 PvP 的实际施放，以及登录修复覆盖圣器列表的问题见 [B17](artifact-active-cast-20261128.md)。
