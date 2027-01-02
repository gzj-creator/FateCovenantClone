# REF-01 源点与参考战斗

## 1. 最终目标

源点与参考战斗，100284300 合法职业188增加280，卸装恢复；A12锁定6层23000，B01首附攻击13000

## 2. 前置依赖

B01

## 3. 必读文件

[当前规则](../../03-equipment/06-source-point.md) 与 [执行规则](../../EXECUTION-RULES.md)

## 4. 允许修改的文件

game/source-point-attributes.mjs、test/combat-REF-01.test.mjs，相对 personal-server/。

## 5. 原始证据

[证据表](../../10-registers/evidence.json) HeroTable、FantasyEquipTable 与 FightTable

## 6. 当前实现及缺口

接入前通过失败测试定位 sourcePointAttributes 对目标行为的覆盖。

## 7. 唯一实施规则

100284300 合法职业188增加280，卸装恢复；A12锁定6层23000，B01首附攻击13000

## 8. 完整数值表

[当前规则](../../03-equipment/06-source-point.md)，[公式](../../10-registers/formulas.json)

## 9. 输入输出结构

以本卡正常场景为输入输出基准，见对应测试预期。

## 10. 战斗事件接入位置

game/source-point-attributes.mjs → sourcePointAttributes

## 11. 伪代码

核验来源与前置 → sourcePointAttributes → 校验预期 → 记录来源和结果。

## 12. 正常场景

100284300 合法职业188增加280，卸装恢复；A12锁定6层23000，B01首附攻击13000

## 13. 异常和边界场景

重复相同来源和事件只写一次，非法实例不写入，结束后临时状态0。

## 14. 必须避免的错误

禁止改动无关档位、写死胜负、套统一倍率或删原断言。

## 15. 测试文件与执行命令

在 personal-server/ 执行 node --test test/combat-REF-01.test.mjs，再执行 npm run test:all。

## 16. 每个测试的预期结果

100284300 合法职业188增加280，卸装恢复；A12锁定6层23000，B01首附攻击13000。重复输入比较相同结果，战斗结束后临时状态0。

## 17. 关联回归范围

hero-skill-audit、hero-skill-gates、相关入口及前置卡。

## 18. 完成条件

专项、关联、覆盖审计通过，保存原始测试输出与验证等级。

## 19. 提交要求

只提交当前卡代码、测试、进度和修复记忆，执行仓库合并规则。

## 20. 下一任务

A01
