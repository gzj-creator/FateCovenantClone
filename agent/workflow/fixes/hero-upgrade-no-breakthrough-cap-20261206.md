# HP1：角色升级（636）无法升级并提示“等级未提升”（移除 636 伪造的突破上限 `331` 拦截）

日期：2026-12-06

## 1. 现象与触发

- 用户反馈：在命运一服点击角色升级按钮无法升级，客户端弹出“等级未提升”（错误码 `331`）。
- 线上证据（`140.143.142.251:/data/game/realms/1/data/events.jsonl` 与只读核对 `game.local-only.sqlite`）：
  - `2026-12-06T11:52:27.920Z`（`seq=222`）、`11:52:29.342Z`（`seq=223`）、`11:52:32.502Z`（`seq=225`）、`11:52:41.582Z`（`seq=226`）：客户端连续发送 4 次 `type=636`（`req_develop_up_lv`），服务端全部记录 `hero_progression_rejected`（`code: 331`）并返回 `errCode: 331`。
  - 只读核对命运一服 SQLite：角色 `role_id=100001` 团长等级为 `57`，6 个 `hero_cells` 均为 `level=18, break_level=2`。

## 2. 证据路径

- 客户端字节码（`analysis/scratchpad/hero-extra-20261107/HeroDevelopMgr.json` 与 `analysis/scratchpad/time-temple-20261108/project/11101215136729014000-CultivateUpgradeBtnNode.lua.bin`）：
  - `HeroDevelopMgr.MaxLevel`（proto 75）：`HeroTable.UpLevelCount() + 1`（`299 + 1 = 300`）。
  - `HeroDevelopMgr.HeroMaxLimit`（proto 62）：`RoleMgr.GetRoleLv() * HeroTable.DevelopConst(1).hero_lv_rate`（`hero_lv_rate = 1`）。
  - `HeroDevelopMgr.CanUpgrade`（proto 49）与 `GetHeroUpgradeLevel`（proto 57）：计算单次点击升级级数 `up_lv_count` 时，仅遍历 `lv = hero.level .. UpLevelCount()`，并仅在 `lv >= HeroMaxLimit()` 或 `HeroTable.UpLevel(lv).cost_item` 材料不足时停止——**完全不检查 `breakthroughLevel` 或 `UpStage`**。
  - `HeroDevelopMgr.SeqBreach`（proto 25）与 `BreachCheckHeroLv`（proto 68）：`HeroTable.UpStage[breakthroughLevel].need_hero_lv`（`0→1: Lv1`、`1→2: Lv17`、`2→3: Lv22`、`3→4: Lv26`、…、`49→50: Lv300`）仅用于突破（`638`）的最低英雄等级校验，而非升级（`636`）的等级上限。

## 3. 根因

- `personal-server/game/hero-progression.mjs` 第 49–50 行存在早期未核对字节码的臆断校验：
  ```js
  const nextStage = tables.UpStage.get((cell.break_level ?? 0) + 1);
  if (nextStage && target > nextStage.need_hero_lv) fail(331, 'Hero breakthrough required');
  ```
- 当团长等级（`57`）高于 `UpStage[break_level + 1].need_hero_lv`（`UpStage[3] = 26`）且背包经验/金币充足时，`CultivateUpgradeBtnNode` 按 `GetHeroUpgradeLevel` 直接请求一键升级到 `> 26` 级；服务端将其拦截并报 `331`（“等级未提升”）。更严重的是，角色格子当前为 18 级，尚未达到 `UpStage[2].need_hero_lv = 22` 无法突破，从而在 18 级形成彻底死锁。

## 4. 修复内容与影响范围

- `personal-server/game/hero-progression.mjs`：移除 `upgrade()`（`636`）中伪造的 `UpStage[break_level + 1]` 拦截（`331`），严格对齐原版 `HeroDevelopMgr.CanUpgrade / GetHeroUpgradeLevel`——仅校验最大等级 `tables.UpLevel.size + 1`（`300`，超限 `3010`）、团长等级上限 `role.level * hero_lv_rate`（超限 `3023`）以及 `UpLevel` 材料扣减；`breakthrough()`（`638`）继续保留 `UpStage[break_level].need_hero_lv` 最低等级校验（`3025`）。
- `personal-server/test/hero-progression.test.mjs`：更新回归用例，覆盖线上同构场景（团长 57 级、格子 18 级 / `break_level=2` 一次 `636` 直升 57 级跨过 `UpStage[3]=26`、重开 SQLite 持久化），同时保留超团长等级 `3023`、超 300 级 `3010` 与突破等级不足 `3025` 断言。

## 5. 验证等级

- **组件测试 & 临时 TCP**：`hero-progression.test.mjs`、`attribute-service.test.mjs`、`hero-development-attribute-sources.test.mjs` 共 **29/29 通过、0 失败**（含真实回环 TCP `636` 升级）。
- **部署**：合入 `origin/main` 后备份并部署命运一服，基于线上库备份副本演练真实角色 `100001`（57 级、格子 18 级 / 突破 2）发送 `636` 升级成功（无 `331`），重启后五端口与 SQLite 完整性通过。
- **APK 真机**：待用户在真机点击角色升级验收。

## 6. 防复发措施

- `hero-progression.test.mjs` 固化团长 57 级 / 格子 18 级 / 突破 2 跨越 `UpStage[3]=26` 直升 57 级的回归，以及 `3023`（超团长等级）、`3010`（超 300 级）与 `3025`（突破等级不足）边界。
- 在 `BUG-MEMORY.md` 新增规则：`636` 英雄升级不得再用 `UpStage` 拦等级，`UpStage[break_level].need_hero_lv` 只作用于 `638` 突破门禁。

## 7. 未验证项和已知边界

- 仅修复 `636` 升级上限校验；APK 真机升级动画与界面刷新待用户重登验证。

## 根治补充（2026-12-06 复审）

- 全量审计 `personal-server/game/*.mjs` 的升级/突破/阶数门禁：英雄专精 `659`（`MasteryBreak.mastery_level_limit` 表驱动，未突破上限 0 属表内语义，线上 `3015` 属合法拒绝）、圣器 `37070/37071`（`up_level_limit` 表驱动）、幻装突破、魔法阵（`break_level_interval` 常量）、好感度（`FavourBreak` 表）均有表/常量依据；**唯一无依据的自造门禁是 `636` 的 `UpStage[break_level+1]`，已移除**。
- 防复发测试（`test/hero-progression.test.mjs`）：
  - `636 is never rejected by breakthrough state for any break_level`：遍历全部 `UpStage` 突破阶（含超出末阶），断言团长等级允许时 `636` 一律成功且不改突破阶。
  - `source guard`：断言 `hero-progression.mjs` 的 `upgrade()`（去注释后）不得出现 `UpStage`、`break_level`、`breakthrough_level`、`331`。
- 规则：新增任何养成门禁前，必须先在客户端 Lua/静态表中找到对应字段或函数依据并在注释写明来源；无依据一律不加。
