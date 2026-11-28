# B12 英雄羁绊属性漏算

2026-11-28。用户在 B11 后要求核对其他英雄羁绊激活后的战斗效果。按 HERO-HERO 命令 654、HERO-LINEUP 和 R1 的战斗与养成规则核对原 HeroTable、AttrType 和阵容协议。

## 复盘

B11 仅覆盖 `lineup_name=921017` 及属性 13、23。其测试只使用初始两人，无法发现其余上阵羁绊漏算，也未验证图鉴持有变化或助阵绑定。旧 654 用例验证的是回执和存档记录，属性组装阶段没有读取图鉴条件。本轮先加非初始双人、图鉴伙伴在后备和已绑定助阵三条回归，修前均在预期的属性断言失败，再改属性和战斗入口。

原表包括 79 行 `Fetter`、3 行 `FetterEffectNormal`、61 行 `FetterEffectLineup` 和 90 行 `FetterEffectDragon`。原客户端 `Hero:IsFetterActive()` 是空判断，图鉴羁绊按实际持有自动计算，`654` 的历史服务端记录不构成加成前置条件。[原消费者记录](../gameplay-completion/HERO-HERO-B/bond.md)

原 `pb_lineup_fighter.fetter_tid` 保存龙魂助阵伙伴。界面截图显示四个图鉴槽位分别加生命、攻击、物防、法防。助阵伙伴按星级对应三档且不能上阵。上阵属性作用于对应英雄，界面另有随技能或时机触发的同场效果。[图鉴羁绊截图](https://img2-tc.tapimg.com/moment/etag/FqZ337Qu0FsSO2avZi1VI_g-V3-6.jpg/_tap_ugc.jpg) [上阵羁绊截图](https://img2-tc.tapimg.com/moment/etag/ForvZ35gmkLYY7gHaBTFHF-aY4ZZ.jpg/_tap_ugc.jpg) [助阵羁绊截图](https://img2-tc.tapimg.com/moment/etag/Fn-n4XXmzGIQhpflK6BaLvFOrD7u.jpg/_tap_ugc.jpg)

## R10 英雄羁绊属性增补

- 图鉴沿 `Fetter.gather_args` 的 308 个槽位逐个判断。每槽只加 `FetterEffectNormal.attr` 同序号的一项。计算使用实际拥有的英雄，伙伴在后备时同样有效。当前品质 30、40、50 取原行的 7%、10%、16%，高于 50 暂复用最高原行，属兼容取值。图鉴比例在基础属性合成时叠加，参与面板、战斗初始属性与战力计算。654 的空回包和旧账本保留兼容。
- 上阵对全部 61 行按同一方实战名单求值。201 指定英雄，202 不同职业种类数，203 指定职业人数，204 指定阵营人数。205–207 在当前 `Fetter` 无消费者。原表两条 `fantasy_lineup_condition` 在佩戴对应专属半神时切换，影之菖蒲按 3 名古域冒险者计算。`FetterEffectLineup.attr` 逐英雄记账，`eff_range=0/1/2` 的属性行都读取。 [HeroTable 原配置](../../../docs/gameplay-operations/rules/tables/HeroTable.json) [原官方调整公告](https://www.taptap.cn/moment/674715673678579172)
- 龙魂助阵从队伍存档选定的 `fetter_tid` 对照 `Fetter.dragon`，核对己方真实名册和实际出战名单。助阵英雄星级分别取 0–4、5–9、10 及以上的原行。29 个绑定关联 87 行，`202060100/105/110` 在现有版本的 `Fetter.dragon` 无入口。上阵和助阵属性随 1316、战斗初始属性一并下发。普通开战请求只带站位时，从同一已存队伍按英雄取绑定。
- 已有伤害、暴击、抗暴、治疗、穿透和终结技增伤消费常驻修正。敌对负面状态按 `clamp(异常抗性−异常命中, 0, 1)` 增加一次抵抗判定，沿原技能几率先判定，属于服务端兼容公式。预设 803 和出租快照使用同一图鉴属性，1316 缓存纳入后备持有、助阵星级和专属半神字段。普通、精英、固定配置引导演示及共用常规 PvP 入口使用实际各侧阵容。

## 复验与边界

- 验证入口为 [hero-fetters-combat.test.mjs](../../../personal-server/test/hero-fetters-combat.test.mjs)。覆盖全部 308 槽、61 条上阵条件及 87 条可绑定的助阵阶；包括掉档、拆队和对侧、缓存持有变化、半神切换与属性实际消费。其中埃文持有后备瑞贝卡时生命 480→513，瑞贝卡入队才追加同队减伤。672 挂件回归同时校验其原数值列表语义。
- 临时 TCP 用 208 保存有效助阵，验证助阵角色同时上阵被拒绝。1316 返回弥撒 30% 抗暴，显式站位的 201 战报初始属性同值，207 可结算。Vell 的 1316/201/207 与 803 重开校验图鉴数值同步。 [临时 TCP 测试](../../../personal-server/test/hero-bond-gateway.test.mjs)
- 工作区专项 189/189，发布版本独立源码副本 185/185，快速套件 553 通过、2 跳过、0 失败。发布副本回归发现合并属性源码时需保留变异缓存字段 `diff/mutant`，补齐后 661 的缓存变异技能检查通过，工作区重跑属性和羁绊 28/28。[修前断言](../../../analysis/test-runs/hero-fetters-20261128/before.log) [工作区专项](../../../analysis/test-runs/hero-fetters-20261128/focused.log) [发布副本](../../../analysis/test-runs/hero-fetters-20261128/release-copy.log) [工作区复验](../../../analysis/test-runs/hero-fetters-20261128/final-attributes.log) [快速套件](../../../analysis/test-runs/hero-fetters-20261128/fast.log)
- 3 个纯技能上阵条目 `3030501/4020401/4020501`，以及 21 条只有零值属性的助阵阶需要 `ability` 的原触发、目标与变体。带属性的其余行也可能有独立同场技能。战斗键 94 随面板和开战数据投影，当前模拟器缺对应的圣器出手消费。客户端同场技能及表现待原战报或 APK 校验。独立圣器 `ArtifactTable.Fetter` 与英雄纹章 `HeroBlazonBondTable` 各有自己的养成状态和消费，当前范围是英雄图鉴、编队及助阵。
- 命运一服已运行 `73a16e5`，APK 待验收。已结算结果以落盘战报和业务实例为准。 [发布验收](../public-deployment-20261110/20261128-combat-attributes-realm-1.md)

后续 B13 已为战斗键 94 接入圣器伤害作用域，并核验 35% 减伤对普通英雄技能的影响范围。圣器的实际施放仍待补证。 [B13 圣器属性与技能](artifact-combat-20261128.md)
