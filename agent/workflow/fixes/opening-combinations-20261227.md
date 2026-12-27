# CW2 开场合击漏结算

## 复发复盘

CW1 只查 CombinationShow 和终结技，遗漏 HeroTable.FetterEffectLineup 中由战斗开始触发的羁绊。旧测试只检查阵容属性和瑞贝卡施法，无法发现普通行动前缺少的伤害。修复前固定种子 7 分别模拟两对角色，只出现各自普通攻击。先补双阵营、跨队、开场一次、燃烧与战报断言。

## 证据与边界

`docs/gameplay-operations/rules/tables/HeroTable.json` 条件 201、羁绊 921018 和 921030。`analysis/scratchpad/defeat-power-20261114/sub-first-language.bin` 的 6200099、6200103、6200118、6200119 明确伤害、概率与持续时间。`analysis/scratchpad/decompiled-fighttable.lua` 的 CombinationShow 仅有瑞贝卡两行，`battle-interruption-20261130.local-only.data/project-FightTable.Ability.5.data.lua.bin` 中四人的羁绊能力均为 type 5。避免拿其他角色的终结技充当合击，使用现有无施法动画被动战报窗口。

## 实现与验证

`personal-server/game/battle-engine.mjs` 按先手方顺序，每组存活同队成员开场结算一次，双方有效攻击之和乘 20% 后进入伤害管线。兼容选择为莉莉丝和爱心射手主发，开场直伤固定系数、无随机浮动和暴击。爆裂风暴逐个存活命中目标以 70% 概率尝试添加不可净化燃烧，沿用状态抗性，首两回合按莉莉丝攻击的 20% 无视防御结算。两个角色的阵容属性沿用既有原表装配。原服主发顺序、专属动画和具体表现 ID 未取得。

修改前新增用例实际收到空协战列表。`battle-engine.test.mjs` 与 `hero-fetters-combat.test.mjs` 专项 20/20，覆盖分队、回合、双方同阵、主线及 PvP 的 101/106/102 战报。额外 200 个固定种子触发 141 次燃烧，逐次净化均未移除，守方先手击杀后攻方未反放。全量 `analysis/cw2-full-20261227.log` 2557 项，2553 通过、4 跳过、0 失败。组件和战报编码验证，APK 实机待用户验收。

`origin/main@ed8a35d` 已部署命运一服。`/data/game/realms/1/backups/CW2-ed8a35d/` 保存原文件、在线一致快照和远端专项日志，20/20 通过。发布文件与已测试版本逐字节一致，服务 active/running，五端口正常，18883 仅回环，SQLite 完整性 ok，日志 local_server_ready，启动后无告警。
