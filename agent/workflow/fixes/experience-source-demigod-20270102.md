# MS3 / SP3 / DG16 扫荡经验、源点动画及耀升回包

复发复盘。真机 `Info_2027_01_02- -17_27_03.txt` 的 RoleExpRes:75 在 MissionSweepMgr:233 解码 extra 失败。MS2 只检查经验增量和落库，combinedChanges 丢弃 ETF 最终等级和经验。17:53:42 一服已提交 503，角色 700001 存档 58 级、10925 经验。

SP2 只检查六格落库。17:41:44–46 从 12115631 回到 12484353，用户确认格子生效，增加 368722 却无提示。SourcePointMgr 原型 4、5 先 ApplyHeroAndLineup，再 UpdateSourcePointPower。RoleLineupMgr 原型 22、62 重置全队属性和战力缓存，AttrUpdate 原型 13 取不到之前的数值。110101 只改变英雄，测试限制响应只返回变化的英雄。动画需真机复测。

DG11 只查 87601 后 76006 确认。17:47:11 87610/219 已合成 1201219，回包 15 字节，FantasyEquipMgr:173 取装备为空。旧测试只验扣片，未验 FantasyEquipRes:81 读取新装备 extra。补合成后直接按回包 UID 穿戴。700001 的菖蒲 2020601 尚未穿戴，库存 UID 17。

三条回归修前失败。mission-fight-service 合并时保留最终 extra；minigame-act-service 只发改动英雄；fantasy-equipment-service 同步新装备实例。组件及临时 TCP 67/67，全量 `analysis/ms3-all.log` 2637 通过、4 跳过、0 失败。视觉及耀升连贯操作待真机复验。

`origin/main@c2238f3b` 已部署命运一服，`/var/backups/fc-c2238f3b` 保留原文件、会话及 SQLite 在线一致副本。远端 67/67，双服务 active、五端口正常、18883 仅回环，双库 integrity_check ok，启动日志无 warning。18:05 用户重连，存档 58 级、10925 经验。

半神技审查：FantasyEquipAttrCollect 原型 5、8、9 取最高激活档。FantasyEquipTable 类型 2 共 24 件 264 档、类型 3 共 8 件 48 档，312 个不同技能 ID 均有 FightAbilityTypes 条目，skill-integration.getSkillById 可执行命中为 0。线上读取 3040101 佩戴 1202919、UID 1、10 星；战斗 buildHeroSkillLoadout 无 210900510。仅审查，半神技能战斗效果仍缺实现。
