# AT1：穿戴圣装后 C 级晋升（`1312`）及战力计算提示“配置出错”（`Exchanged attribute target missing for 13`）

## 现象与触发

- 用户在命运一服穿戴圣装（`98401`, slot 5, uid 92）后，点击团长评级 C 级晋升（`1312`），客户端弹出“配置出错”。
- 线上日志 `/data/game/realms/1/data/events.jsonl`（2026-12-06T11:49:59Z–11:51:12Z）：
  - `98401`（seq 190）`leader_equip_wear_committed`：`slotTypes: [5], subUids: ["92"]`
  - `1312`（seq 208/210/211/213）`role_support_command_rejected`：`code: 5`，`message: "Exchanged attribute target missing for 13"`

## 证据路径

- `personal-server/game/attribute-service.mjs`：
  - 第 146 行 `captainFightAttrs()` 已正确支持直接属性：`const displayKeys = row?.fight_attr > 0 ? [attr] : row?.exchange ?? [];`。
  - 第 170–171 行 `addExchangedSources()` 未处理 `exchange: []` 的直接属性，一律 `if (!exchange.length) fail(5, 'Exchanged attribute target missing for ' + sourceAttr)`。
- `personal-server/config/attribute-tables.mjs` 全量审计 284 条 `AttrType` 行：
  - 103 条为直接战斗属性（`fight_attr > 0, exchange: []`），包含 `13`（增伤 `DAMAGE_BONUS`, `fight_attr: 42`）、`11`（暴击）、`12`（暴伤）、`23`（减伤）等；
  - 132 条为映射属性（`exchange` 非空）；4 条两者皆有；45 条为战力/展示系数属性（如 `89/100`）。

## 根因

- `addExchangedSources` 被 `global:leader-equip`、`global:tactics`、`global:artifact` 和英雄养成共用；一旦穿戴的圣装等全局属性源包含任意直接 `AttrType`（如 `13` 增伤，`exchange: []`），`addExchangedSources` 直接抛出 `GameError(5)`，导致所有依赖 `lineupPower` / `assembleHeroAttributes` 的接口（`1312` 晋升、`1313` 领奖、`1314/1316` 战力与属性、`201` 战斗）全部报“配置出错”。

## 修复内容与影响范围

- `personal-server/game/attribute-service.mjs`：`addExchangedSources()` 中当 `sourceRow.exchange` 为空时直接回退到 `[sourceAttr]`，与 `captainFightAttrs()` 保持一致；直接属性 `13` 等按 `EXCHANGED_FIGHT_ATTR[targetAttr]` 写入 `rate`/`flat` 并记录到 `sources` 账本参与 `calcAttrPower`。
- `personal-server/test/attribute-service.test.mjs`：新增回归测试，验证 `leaderEquipHeroAttrs` 含直接属性 `13/11/12/23` 正常提升战力并写入 `FIGHT_ATTR.DAMAGE_BONUS`，且遍历全表 284 条 `AttrType` 均不再抛错。

## 验证等级

- **组件 & 临时 TCP**：`attribute-service.test.mjs`、`leader-equip-attributes-and-open.test.mjs`、`block-j-role-support.test.mjs` 合计 29/29 通过；`npm run check:command-dispatch` 通过。
- **线上部署**：备份后部署 `attribute-service.mjs` 至命运一服并核验五端口与 SQLite 完整性。
- **APK 真机**：待用户重试 C 级晋升验收。

## 防复发措施

- `attribute-service.test.mjs` 锁定全部 284 条 `AttrType` 通过 `addExchangedSources` 均不抛错。
- 记入 [BUG-MEMORY.md](BUG-MEMORY.md) 与 [README.md](README.md)。
