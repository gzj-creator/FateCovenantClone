# B21：战斗 1-6 交替出手顺序与满天极点立即触发天极技

- **编号**：B21
- **日期**：2026-12-06
- **状态**：组件与部署验证通过（命运一服 `140.143.142.251` 已上线，PID `107869`）；APK 真机验收待用户确认

## 1. 现象与用户反馈

用户在线上命运一服实测战斗后反馈两项战斗规则偏差：
1. **出手顺序不对**：角色并未按阵位 `1→6` 交替出手；实测原游戏没有职业基础速度区分，加速/减速（行动优先级）仅由特定角色技能状态提供，无此类状态时应由先手方与后手方按 `1→6` 阵位交替行动。
2. **满天极点未立即施放天极技**：此前引擎把天极技做在“轮到该角色回合时替换普攻/普通终结技”，且 6 个文案省略“消耗3点天极值”的 UR 角色（阿涅斯 `3040201`、汐夜 `4040301`、千千结 `5040301`、零 `5040401`、烬 `5040501`、绮梦·蜜雪儿 `5040701`）因 `tianjiCostFor` 返回 `null` 而永远不施放天极技；实际规则是天极角色天极点满（3/3）就立即扣除 3 点天极值并施放天极技，不占用其正常回合。

## 2. 根因分析

1. **`compatibilitySpeed(heroConfig)` 人为按职业和 `index` 区分基础速度**：
   - `personal-server/game/attribute-service.mjs` 按职业返回 `112/104/98/92/88 + (index % 7)`，导致相同条件下辅助/防御永远抢在输出之前，打乱了 1-6 阵位交替顺序。
   - `personal-server/game/battle-engine.mjs` 回合排序仅按 `effectiveSpeed(b) - effectiveSpeed(a) || a.id - b.id`，未在同速层按 `firstTeam` 与阵位 `loc`（1→6）双边交替。
   - `personal-server/game/pvp-battle.mjs` 未将总战力比较得出的 `firstTeam` 传入 `simulateBattle`。
2. **天极技被绑定在 `executeTurn` 的回合内分支且 6 名 UR 缺默认消耗**：
   - `executeTurn` 仅在轮到自己出手时检查 `deityReady`，导致普攻/专精/助阵羁绊/队友给点满 3/3 后必须拖到下一回合才放，而且吞掉当回合正常普攻/普通终结技。
   - `tianjiCostFor(skill)` 仅正则匹配 `"消耗(\d+)点天极值"`，漏掉了 6 位文案省略该短语但有完整实现的 UR 天极技。
   - 若将立即触发天极技标为 `extra: true` 还会误拦截 `魔能领域`（`hero-1040101`）和 `220401` 无击杀回能等 `ACTION_END` 钩子；同时若在行动结束后再扣 3 点天极值，瑞贝卡觉醒 2（`h2040201-a2-refund`）或赤霄/汐夜助阵羁绊的“释放天极技后回复 1 点天极值”会被上限 3 截断清零。

## 3. 修复范围

- `personal-server/game/attribute-service.mjs`
  - `compatibilitySpeed()` 统一返回 `100`，消除职业与 `index` 速度差。
- `personal-server/game/battle-engine.mjs`
  - 新增并导出 `buildTurnOrder(units, firstTeam = 1)`：按 `effectiveSpeed` 降序分层，同速层内由 `firstTeam` 与对侧分别按 `loc` 升序（1→6）交替排布；保留千千结 `【先发制人】`（`+10000`）与绮梦·蜜雪儿 `行动优先级-1`（`-50`）等显式速度/优先级状态的插队/后置效果。
  - `simulateBattle` 新增 `firstTeam = 1` 参数。
  - 新增 `readyTianjiCost(unit)` 与 `flushFullTianji(events, allUnits, state)`（含重入保护与单轮链式上限 12），在回合初结算后、每次 `executeTurn` / `executeArtifactAction` 后及回合末状态过期后立即触发所有未受控（无眩晕/冰冻/沉默/赎罪之棺/禁动）且满天极点角色的天极技。
  - `executeExtraAction` 支持付费天极技（`tianjiCost > 0`）：先扣 3 点天极值再执行技能与 `ACTION_END` 钩子（使回点效果从 `0→1` 正常生效且同步 `116/69`），且付费天极技设 `extra: false` 以保留全部天极技 `ACTION_END` 钩子；`executeTurn` 专注执行普攻/普通终结技，不再吞掉正常回合。
- `personal-server/game/effects/proprietary-rules.mjs`
  - `tianjiCostFor(skill)`：对 `MetadataOnly`/`metadata fallback` 返回 `null`（严守 S12b `4040401/2404040123` 隔离），其余非元数据兜底的天极技未写明点数时默认返回 `3`。
  - `tianji-gain`（专精 4）与 `extra-action`（`action-end` 类如双重攻击/送别礼物）对 `actionType === 'tianji'` 显式跳过，防止天极技自我充能或被普通回合复动翻倍。
- `personal-server/game/pvp-battle.mjs`
  - 按 `atkPower >= defPower ? 1 : 2` 计算 `firstTeam` 并传入 `simulateBattle`（部署时基于线上版本增量合并，完整保留线上 `assistFetter` / `baseQuality` / `lineupFetterActive`）。
- 测试更新与新增：
  - 新增 `personal-server/test/battle-turn-order-and-instant-tianji.test.mjs`（8 项专项回归）。
  - 同步更新 `attribute-service.test.mjs`、`hero-attribute-fidelity.test.mjs`、`battle-common-effects-production.test.mjs`、`battle-proprietary-production.test.mjs`、`battle-proprietary-domain.test.mjs`、`battle-proprietary-tianji.test.mjs`、`hero-all-77-modules.test.mjs`、`hero-skill-selection.test.mjs`。

## 4. 验证记录

### 本地组件验证
- 覆盖全部战斗、属性、主线、PvP、圣器、效果与 77 位英雄测试（排除工作区既有未跟踪的 `battle-peaktower-loop.test.mjs`）：
  - **860/860 通过，0 失败，0 跳过**（耗时 21.2s）。

### 生产部署与远端验证（命运一服 `140.143.142.251`）
- 备份目录：`/data/game/backups/b21-turn-order-tianji-20261206/`（含全部 4 个修改文件旧副本及 `python3 sqlite3.backup` 在线一致性备份 `game.local-only.sqlite`）。
- 部署文件 SHA256（`/data/game/realms/1/release/`）：
  - `game/attribute-service.mjs`: `39f3b142a9d4a371c4f93e9e4b1ea0987fe818c4c22e9c22bd4296a24df639eb`
  - `game/battle-engine.mjs`: `8a5740f78563ec4964dc8f87dc3f5f38c60c52255672e31b32e92f20b4d11fcc`
  - `game/effects/proprietary-rules.mjs`: `cd12db35ac29df9b750fd5848b19d9092f735d7190536e792d788bd9b21c6eb1`
  - `game/pvp-battle.mjs`: `7b57630c823b06444438a549e774a7678a5382d44bd3e6d35b8a9cd90f78c6a1`
- 重启前远端冒烟：`REMOTE_B21_SMOKE_PASS: 77`（覆盖全职业速度 100、6v6 1-6 交替顺序、夜璃 2→3 普攻后立即触发天极技及 `116/69` `[2,3,0]` 同步、全 77 英雄 3 回合战报与 `assist-fetter-skills.mjs` 语法检查）。
- 服务健康：`fate-covenant-realm-1@data-game.service` `ActiveState=active`, `SubState=running`, `MainPID=107869`, `NRestarts=0`；五端口 `18880/18881/18882/19090` 与回环 `127.0.0.1:18883` 正常监听；SQLite `integrity_check=ok`，`roles=2`，`accounts=2`。

## 5. 防复发措施与未验证项

- **防复发**：
  1. `compatibilitySpeed` 禁止再引入职业/索引基础速度差；默认出手必须走 `buildTurnOrder(allUnits, firstTeam)` 同速层 1-6 交替，仅显式速度/优先级 buff/debuff 分层。
  2. 满天极点必须由 `flushFullTianji` 在回合初、每次行动后及回合末状态过期后立即触发，且先扣 3 点再跑技能与 `ACTION_END`（付费天极技 `extra: false`，不吞正常回合，且普通回合复动/专精 4 充能显式忽略 `actionType === 'tianji'`）。
  3. 非 `MetadataOnly` 天极技统一默认消耗 3 点天极值，严守 S12b `4040401/2404040123` 隔离与“天极技永不扣怒气”红线。
  4. `battle-turn-order-and-instant-tianji.test.mjs` 持续锁定上述全部不变量。
- **未验证项**：
  - 未操作 APK/模拟器/ADB，主线与竞技场客户端回放表现需由用户真机验收确认。
