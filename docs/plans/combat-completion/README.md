# 战斗设计与离线验收

[交接](HANDOFF.md) · [进度](PROGRESS.md) · [执行规则](EXECUTION-RULES.md) · [变更](CHANGELOG.md)

[基线](00-baseline/00-project-baseline.md) · [证据](00-baseline/02-original-evidence-index.md) · [冲突](00-baseline/04-conflict-decisions.md) · [本服公式](00-baseline/05-local-formula-decisions.md)

[属性](01-attributes/01-attribute-register.md) · [引擎](02-engine/03-battle-phases.md) · [装备](03-equipment/01-equipment-instance.md) · [专属](04-unique/README.md) · [神灵](05-divine/README.md) · [效果](06-effects/README.md)

[入口](07-integration/01-pve.md) · [验收](08-acceptance/11-final-checklist.md) · [任务](09-tasks/execution-order.md) · [矩阵](10-registers/acceptance.json) · [总控](prompts/01-main-controller.md)

根目录执行 node tools/combat-completion/validate-design.mjs 和 node --test tools/combat-completion/combat-completion.test.mjs。重提先准备[本地证据](00-baseline/02-original-evidence-index.md)，执行 node tools/combat-completion/build-design.mjs。生成器覆盖清单、装备、效果、任务和进度页，保留tasks.json中的任务状态和证据。

矩阵是设计输入。运行覆盖执行 node tools/combat-completion/audit-skill-coverage.mjs --runtime，缺失实现或轨迹应失败。审核时须复核条款切分和自动标注的阶段。

## 核验范围

`node tools/combat-completion/validate-design.mjs --sources` 额外核对本地文件指纹。`--runtime` 读取 `FC_COMBAT_TRACE` 指定的 JSON 数组。每条事件含 testId、abilityId、actionId、sourceUid、phase 和 actual。actual 必须来自独立测试观察值。对应执行代码、测试及证据须同时存在。

初版含 2,840 个属性输入、3,120 个档位输入、252 个组合和 32 个满星数值样例。效果条款按标点与关键词分解，复合条款可能包含多个操作。正反用例核对派发和参数，部分条款仍需补充独立的战斗结果断言。属性说明键为空的18行中，47按现有能量映射，其余17行按原键保留为专用槽，缺少原始名称及用途证据。
