# 项目数据基线

`audit-data.mjs` 读取本地打包的 `HeroTable`、`FantasyEquipTable`、`FightAbilityTypes` 和战斗技能目录。每次运行记录输入文件 SHA-256。

| 检查项 | 实际值 |
| --- | ---: |
| 属性配置 | 284 |
| 正数战斗属性编号 | 104 |
| 含转换的属性配置 | 136 |
| 属性作用范围 | 13 |
| 英雄基础战斗属性 | 77 |
| 转换规则 | 6 |
| 玩法削弱配置 | 28 |
| 专属装备及其技能档位 | 24 件，264 档 |
| 另一装备组及其技能档位 | 8 件，48 档 |
| 独立技能编号及调度元数据 | 312，312 |
| 技能目录的对应条目及可执行条目 | 0，0 |

属性检查从每条转换递归遍历到终点，报告缺失目标、循环与重复终点。`fight_attr` 为零的记录仍参与转换检查。装备档位检查使用装备初始星级和有序配置槽位。多条技能配置可以有相同的 `need_star`。装配时的激活条件和实际触发路径需要各自的行为测试。

战斗代码定位包括 `personal-server/game/attribute-service.mjs` 的属性汇总、`hero-skill-loadout.mjs` 的英雄技能装配、`battle-engine.mjs` 的战斗循环及 `effects/effect-executor.mjs` 的效果处理。技能目录检查仅覆盖 `getSkillById` 的查找路径。
