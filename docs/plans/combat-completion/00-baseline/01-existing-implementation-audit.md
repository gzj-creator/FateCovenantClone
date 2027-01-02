# 实现审查

基线 b47f16d2。assembleHeroAttributes 和 assembleLineup 汇总属性，buildHeroSkillLoadout 处理等级、突破和职业，simulateBattle 内 processUnitTriggers 派发，EffectExecutor 结算。312个装备技能在原目录缺少执行定义。

equipment.json 记录原处理器、导出和原有技能。复用原行动，只替换指定段。注册与实战触发分别验证。
