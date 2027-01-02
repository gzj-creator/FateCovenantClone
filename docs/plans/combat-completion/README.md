# 战斗设计与离线校验

本目录记录现有项目的数据完整性、已批准的本服公式及原创战斗设计的验收格式。

- [基线与检查范围](00-baseline/00-project-baseline.md)
- [本服公式与适用条件](00-baseline/05-local-formula-decisions.md)
- [进度与验证等级](PROGRESS.md)
- [原创设计交接](HANDOFF.md)

在仓库根目录运行以下命令。

```powershell
node tools/combat-completion/audit-data.mjs
node tools/combat-completion/validate-design.mjs docs/plans/combat-completion/10-registers/example-design.json
node --test tools/combat-completion/combat-completion.test.mjs
```

审计输出 JSON，记录文件指纹、实际计数、预期计数与发现的问题。审计或设计校验出现错误时，命令退出码为 `1`。
