# B20：全 77 位英雄按单角色单文件 1:1 还原技能实现（2026-12-06）

## 现象与触发请求

- 紧接 [B19](yeli-skills-and-tianji-sync-20261206.md)（夜璃技能与天极值同步），用户要求：
  > 仿照 yeli 这种一个角色一个技能文件的形式，重新核对并 1 比 1 按照文本实现所有对应技能实现
- 此前 77 位英雄中仅有 29 位（含 B19 夜璃）具备同号普通终结技定义，47 位仍走职业倍率兼容，2 位 UR 列攻普攻（汐夜 `1404030101`、千千结 `1404040101`）缺失，且大量星级被动、非凡觉醒、专精 1–5 档与稀有/异变技能仅为 `requiresInvestigation` 占位或散落在 `proprietary-rules.mjs` 中。

## 证据路径

- 原始客户端战斗表分片：`analysis/scratchpad/time-temple-20261108/project/`（`FightTable.Ability.*`、`FightTable.AbilityDes.*`）
- 原始特性/状态定义：`10532970480104772000-FightTable.data.lua.bin`（`AbilityBuffDes` 221 行）
- 原始语言表：`analysis/scratchpad/defeat-power-20261114/sub-first-language.bin` 与 `base-language.bin`
- 离线描述审计工具：`tools/audit-skill-descriptions.mjs`
- 英雄模块同步工具：`tools/sync-hero-skill-modules.mjs`

## 根因与问题归类

1. **目录与规则脱节**：旧 `skill-database.json` 混杂大量历史占位/近似触发，缺少 47 位英雄的同号普通终结技、缺失 2 位 UR 列攻普攻与 1 位 UR 天极技（伊比利斯 `2404010123`），也未按英雄模块化维护。
2. **共享规则与角色规则重复触发风险**：旧 `proprietary-rules.mjs` 内联了 35 条英雄专属规则，且全局 `tianji-gain`/`tianji-drain` 正则与单英雄显式绑定存在双触发风险。
3. **无回退行选敌导致二次施放打空**：`2010101`（鼠鼠埃文）、`1020201`（猎魔人）、`1040101`（弥撒）、`2040201`（幽艳瑞贝卡）、`3020501`（灵刃艾莉）使用裸 `'back-row'`/`'front-row'`，当目标排全灭后（如双重攻击重复施放）目标为空。
4. **ESM 循环依赖**：`hero-helpers.mjs` 直接从 `battle-engine.mjs` 导入 `FIGHT_ENERGY_MAX`，经 `proprietary-rules.mjs → heroes/index.mjs` 触发初始化顺序异常。

## 修复范围

- **77 个单角色技能模块**：`personal-server/game/effects/heroes/hero-<tid>.mjs`（覆盖全部 18 UR + 27 SSR + 22 SR + 10 R，共 77 位英雄），每个模块统一导出 `{ HERO_ID, HERO_NAME, CATALOG_SKILLS, RULES, HANDLERS }`，所有自定义处理器与状态/计数器 ID 均以 `h<tid>-` 为前缀，零冲突。
- **共享辅助与注册表**：
  - `personal-server/game/effects/heroes/hero-helpers.mjs`：消除与 `battle-engine.mjs` 的循环导入，统一提供伤害、治疗、护盾、能量、复活、驱散、计数与 `makeCatalogSkill`。
  - `personal-server/game/effects/heroes/index.mjs`：由 `tools/sync-hero-skill-modules.mjs` 自动汇总全部 77 个模块（958 条目录技能、678 条规则、562 个自定义处理器）。
  - `personal-server/game/effects/proprietary-rules.mjs`：迁出全部 35 条英雄专属内联规则，仅保留跨角色通用规则（`120001001` 双重攻击、全局 `tianji-gain`、`tianji-drain`），并在 `proprietaryRulesFor` 增加同技能同 `kind` 专属覆盖全局的去重守卫。
  - `personal-server/config/skill-database.json`：经 `tools/sync-hero-skill-modules.mjs` 同步全部 77 位英雄的原文案、原始 `ability`/`abilityDes` 元数据与可执行定义；所有敌方排攻统一使用 `priority-back-row` / `priority-enemy-row` 避免空排打空。
- **既有红线守卫完整保留**：
  - **S02**（`1030601` 梦魅）：`2103060113` 保持 `type: 'Passive'`、`energyCost: 0`，不误出主动技、不误扣怒气。
  - **S10**（天极值消耗）：不凭空编造未写明消耗的天极技费用（`2404030123`/`2504030123`/`2504040123`/`2504050123`/`2504070123` 保持无编造费用；伊比利斯 `2404010123` 按原文 `消耗3点天极值` 记为 3 点，共 11 项明确定价 + 7 项未标价）。
  - **S12b**（`4040401` 千千结 q=60）：`2404040123` 保持 `MetadataOnly` / `metadata fallback`、零 `RULES`。
  - **S12e/S12q**：保留 3 个第五档暴击专精（`312030175`/`333030175`/`333070175`）、薇尔 `2403080113`、影之菖蒲击杀追击与全部已核同号公式。
- **测试套件**：
  - 新增 `personal-server/test/hero-all-77-modules.test.mjs`（校验 77 模块注册、处理器零冲突、全规则原文匹配、S02/S10/S12b 守卫，以及含 9 稀有 + 2 异变形态的全 77 英雄 3 回合实跑战斗与战报编码）。
  - 按 S12t.1 升级 68 份写死旧目录条数与 `requiresInvestigation === true` 的历史 `hero-*-skill-validation.test.mjs` 为真实模块契约 + `buildHeroSkillLoadout` + `simulateBattle` + `actionList` 回放验证测试。
  - 更新 5 处断言“尚未实现”的旧测试期望（`hero-skill-gates.test.mjs` `1040201`、`hero-skill-selection.test.mjs` 77 普攻/11 定价天极、`hero-skill-source-tables.test.mjs` 77 普攻、`battle-common-effects.test.mjs` `2504050123` 回合初 50% 护盾、`battle-proprietary-mechanics.test.mjs` `2504030123` 致盲条件、`battle-proprietary-production.test.mjs` 埃文+瑞贝卡左膀开局回能）。

## 验证等级与结果

- **组件与临时 TCP 测试（已通过）**：
  - 全量战斗 + 77 英雄验证 + 技能选技/审计/门禁/源码表 + 主线/PvP 套件（排除工作树既有未提交 FT1 `battle-peaktower-loop.test.mjs`）：**795/795 通过、0 失败、0 跳过**（含 `battle-proprietary-production.test.mjs` 与 `hero-5040101-skill-validation.test.mjs` 真实临时 TCP `201/207` 战报解码）。
  - `node tools/audit-skill-descriptions.mjs` 核验：`productionSlots.normal['same-id-definition'] = 77/77`，`productionSlots.ordinary['same-id-definition'] = 76/77`（加梦魅 S02 `no-original-action = 1`），`catalogMetadataDifferences = []`（0 差异），`nameSourceMismatches = []`（0 差异）。
- **部署验证（已上线命运一服）**：
  - 2026-12-06 11:44:46（UTC+08:00）定向发布至 `140.143.142.251` 的 `/data/game/realms/1/release`，完整保留线上既有的 `assist-fetter-skills.mjs`、`mission-fight-service.mjs` 熔岩之塔分流（`peakTowerBattle` / `lineupType` / `targetPower` / 助阵字段）与 `pvp-battle.mjs` 助阵字段；仅重启 `fate-covenant-realm-1@data-game.service`（PID `8209 → 57178`，`ActiveState=active`，`SubState=running`，`NRestarts=0`）。
  - 五端口监听正常（`0.0.0.0:18880/18881/18882/19090`，管理口 `127.0.0.1:18883` 仅回环且 HTTP 200）；启动日志 `command_catalog_loaded=1407`、`unrouted=0`、`local_server_ready`（`serverDay=9`）。
  - 远端运行目录实跑冒烟：77 英雄模块、678 规则、562 处理器与 `assist-fetter-skills.mjs` 全部加载通过；夜璃首动 `2504010113` 命中后排 `202` 并解码 `116/69` 天极值与 `118` 超凡生命；远端全 77 英雄 3 回合战斗与战报编解码 `77/77` 通过。
  - 上线前代码回退件与 SQLite 一致性备份位于 `/data/game/backups/b20-77-heroes-20261206/`（备份库 `integrity_check=ok`，SHA256 `87c9f88ca000dae637b3a3896f5e671e0f24e990ccf7e0483a947dacf8980ce8`）；重启后正式库只读核对仍为 `integrity_check=ok`、`roles=2`、`accounts=2`。
  - 线上关键文件 SHA256：`config/skill-database.json` `02f8f83797f5...`、`game/battle-engine.mjs` `67103ca41e93...`、`game/mission-fight-service.mjs` `a8694b287cd0...`、`game/pvp-battle.mjs` `1f535fad1a28...`、`game/effects/proprietary-rules.mjs` `0d44d17f7a3e...`、`game/effects/heroes/index.mjs` `eeaf1c03f18e...`。
- **APK 真机验证**：未生成或安装新 APK，真机进入战斗后的夜璃/全英雄技能与天极豆表现待玩家实测验收。

## 防复发措施

1. 任何新增或调整英雄技能必须在对应 `personal-server/game/effects/heroes/hero-<tid>.mjs` 内修改，再执行 `node tools/sync-hero-skill-modules.mjs` 同步 `heroes/index.mjs` 与 `skill-database.json`，禁止手工散改 `skill-database.json` 或回退到 `proprietary-rules.mjs` 堆砌内联规则。
2. 所有自定义处理器、buff/debuff ID、计数器键统一加 `h<tid>-` 前缀；`hero-all-77-modules.test.mjs` 永久断言 77 模块完整注册、零处理器重名、100% 规则 `requires` 匹配原描述及 S02/S10/S12b 红线。
3. 敌方前排/后排主动技统一使用 `priority-enemy-row` / `priority-back-row`（空排自动回退另一排），禁止对敌方主动排攻使用裸 `front-row` / `back-row`。
4. `proprietaryRulesFor` 对同 `skillId` 已绑定具体 `kind` 时自动跳过无 `skillId` 的全局兜底规则，杜绝 `tianji-gain` / `tianji-drain` 双触发。

## 未验证项

- 线上实时服部署与全量客户端真机回放演出验证尚未执行。
- 原服未在 `FightTable` 文本中写明的极个别隐含边界（如无 `AbilityBuffDes` 条目的命名层 `【狂野】` 具体数值、赫拉扣怒 100–200 具体分布、千千结 q=60 存疑天极技 `2404040123` 归属）按证据边界严格保底，未凭空臆造。
