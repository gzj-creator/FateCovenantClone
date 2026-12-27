# B19 关卡 Boss 蜜雪儿（及同类英雄模板 NPC）大招只打单体未按原表全体攻击

日期：2026-12-27（Asia/Singapore）。基线：`f82bd75`。

## 现象与触发

- 关卡 Boss 蜜雪儿（`3030500`，出现在 1-5 `10205`/Fight `105`、2-5 `20205`/Fight `205` 等主线与精英关卡）满怒释放大招 `2303050113`（寒霜风暴）时，客户端播放全屏冰霜风暴特效，但战报 `action-start` 的 `aimList` 仅为单体 `[1]`，未对敌方全体造成伤害。

## 证据路径

- 原 NPC 技能表 `HeroTable.Npc_Ability[3030500]`：`ability = [1303050101, 2303050113, 3303050111, ...]`，主动终结技 `activeAbilityId = 2303050113` 与英雄蜜雪儿（`3030501`）完全同号。
- 原技能库 `personal-server/config/skill-database.json` 与 [hero-3030501.mjs](../../../personal-server/game/effects/heroes/hero-3030501.mjs)：`2303050113`（寒霜风暴，`type: "Ultimate", status: "Executable"`）定义为对敌方全体（`targetType: "all-enemies"`）造成 `83%` 魔法伤害并附带 `30%` 最终暴击率。
- 全表扫描 `HeroTable.Npc_Ability` 全部 333 个 NPC：共 106 个 NPC 的 `activeAbilityId` 在 `skill-database.json` 中存在同号 `Executable` 终结技（其中 97 个为全体/排/列多目标大招）；而 2-1 杂兵 `9105000`（`2900780111`）和 `9301600`（`2990160111`）不在目录中，不受影响。

## 根因

[hero-skill-loadout.mjs](../../../personal-server/game/hero-skill-loadout.mjs) 的 `buildNpcSkillLoadout(abilityIds)` 在 `B4` 仅补齐了同号普攻 `sourcedNormal(actions.abilityId)`，未从 `skill-database.json` 加载同号 `Executable` 终结技 `actions.activeAbilityId`。NPC 满怒施放 `activeAbilityId` 时，`skill-integration.mjs` 的 `resolveActionSkill()` 因 `unit.skills` 中找不到该技能 ID 返回 `null`，战斗引擎退回通用单体主动兜底，导致所有英雄模板 Boss 的全屏/排/列大招全部退化为单体攻击。

## 修复内容与影响范围

- [hero-skill-loadout.mjs](../../../personal-server/game/hero-skill-loadout.mjs)：
  - 新增 `sourcedNpcUltimate(id, skillDatabase)`：仅当 `id` 为非天极技、在 `skill-database.json` 中按精确同号命中且 `type === 'Ultimate'`、`status === 'Executable'`、非 `metadata fallback` 且含有效 `effects` 时，以 `source: 'npc-ability-active'` 加载该技能。
  - `buildNpcSkillLoadout()` 同时装配同号普攻与同号 `Executable` 终结技；不装配玩家突破/专精/天极/被动，且未取证的杂兵主动技（如 2-1 `9105000`/`9301600`）仍不虚构目录条目。
- [journey-fidelity.test.mjs](../../../personal-server/test/journey-fidelity.test.mjs)：新增回归测试断言 Boss 蜜雪儿（`3030500`）装配 `1303050101` + `2303050113`（`all-enemies`），满怒施放 `2303050113` 时 `aimList` 命中全部 4 名存活对手 `[1, 2, 3, 4]`。

## 验证等级

- **组件与临时 TCP**：`journey-fidelity.test.mjs`、`battle-engine.test.mjs`、`mission-fight-service.test.mjs`、`elite-mission-fight-tables.test.mjs`、`tutorial-skip.test.mjs` 全部通过；`check:command-dispatch` 与 `npm test`（`fast`）全量通过。
- **部署**：推送 `origin/main` 后备份并部署至命运一服（`140.143.142.251`），重启并校验健康状态。
- **APK 真机**：待用户实战进入含蜜雪儿 Boss 的关卡（如 1-5 / 2-5）确认满怒释放大招全屏命中我方全体。

## 防复发措施

- `journey-fidelity.test.mjs` 新增 `boss Michelle NPC (3030500) loads its same-ID AoE ultimate 2303050113 and hits all living enemies` 断言，同时保留 `B4` 2-1 `9105000`/`9301600` 仅加载已证同号普攻的反例保护。

## 未验证项与已知边界

- 其余 226 个非英雄模板杂兵 NPC 的专属主动技（如 `2900780111`、`2990160111`）未在客户端英雄技能目录中定义，仍维持兼容执行，不凭猜测虚构倍率或目标。
