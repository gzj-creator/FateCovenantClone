# Grace Front-Row Active Skill Fix

Date: 2026-10-28

## Symptom

The APK showed Grace (女仆格蕾丝) using her active skill, but only one enemy
received damage. Her configured skill is a front-row area attack.

## Identity and client evidence

- `HeroTable.lua` maps `TID_GRACE` to hero id `1020601`.
- The current lineup's Grace ability list contains `2102060112`; its
  `FightTable.Ability.2` row is type `2` (active).
- The client formation uses six slots: `loc` 1-3 are the front row and `loc`
  4-6 are the back row. Grace's target rule resolves the enemy front row as a
  whole rather than selecting one lowest-HP target.

## Change

- `personal-server/game/battle-engine.mjs` adds a `front-row-all` target mode.
- The hunter profile used by `1020601` now uses that mode for its active skill.
- The old single-target execute branch is retained for future configurations,
  but is no longer selected for Grace.
- `personal-server/test/battle-engine.test.mjs` verifies all three front-row
  units take damage and two back-row units remain untouched.
- `personal-server/test/mission-fight-service.test.mjs` decodes the actual
  `pb_fat_action_before` and `pb_fat_harm` packets for Grace and requires both
  configured defenders in the live mission fixture to be present.

## Verification

- Battle-engine tests: 6/6 passed.
- Mission-fight packet tests: 8/8 passed.
- Full personal-server suite: 128/128 passed.
- `node --check` passed for changed production and test files.
- Service restarted as PID `12640`; all five ports `18880`, `18881`, `18882`,
  `18883`, and `19090` listen only on `127.0.0.1`.
- APK visual confirmation that every front-row enemy reacts and loses HP is
  pending user testing.

## 2026-11-22 前排清空后选敌复盘

用户反馈女仆格蕾丝 `1020601` 的终结技在敌方没有存活前排时也应命中后排；没有特殊选敌条件的攻击仍应优先前排。未提供故障对局的网关 `type/seq` 或战报号。取证基线为命运一服 `release-20261121T120023Z` 的同号 `2102060112/113`，原文引用见 `docs/gameplay-operations/rules/tables/HeroTable.md` 和目录内 `FightTable.AbilityDes` 键。

上次只断言有前排时命中整排，后来两档同号效果回归甚至把空前排零伤害固化成预期。没有核对开场空前排或前排已阵亡的 `101/106`，目录的固定 `front-row` 可返回空列表，职业兼容分支也可悄悄退化到后排单体。先加实际两档目录、兼容和多段施法的战报断言；修前的空前排 `101.aim_list=[]` 与预期的两个后排不符。

### 修复与验证

- 将两个同号主动效果指定为 `priority-enemy-row`，与格蕾丝职业兼容动作共用活前排/活后排整排选择。施法内复用首次选择，不因上一段致死改排。正常有前排时不跨排。固定前排被动、我方前排及显式特殊目标保持原义。
- 保留 [R5](../../../docs/gameplay-operations/16-normal-targeting-r5-amendment.md) 的默认普攻对位顺序；无特殊规则的单体主动和影之菖蒲的兼容追击也优先前排，不凭职业寻找最低血量。影之菖蒲已有同号首击与追击、格蕾丝两档倍率与盾不变，见 [R6](../../../docs/gameplay-operations/17-priority-row-r6-amendment.md)。
- `battle-report-consistency.test.mjs` 解码两档同号和兼容路径的 `101/106` 并对照活前排、空前排、动作前阵亡、同次施法击杀。`hero-skill-selection.test.mjs` 保留真实技能档位、伤害、护盾持续时间及主线/PvP 装配断言。没有改引导回包、数值表、正式库或 APK；尚无真机验收。
- 早期工作区专项 90/90，另有主线和精英临时 TCP 2/2。并行快速套件一项租赁升星 TCP 超时，单独串行复跑通过。
- 发布基线上的战斗、目标选择、技能档位、主线及战报专项 147/147。未把旧快照的组件结果算作当前发布验收。
