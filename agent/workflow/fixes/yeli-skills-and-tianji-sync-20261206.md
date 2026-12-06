# B19 夜璃（5040101）技能未还原且天极角色天极值从未同步给客户端

日期：2026-12-06（Asia/Shanghai）

分支/worktree：主工作区 `F:\projects\FateCovenantClone`

基线提交：`d856bd0`

状态：组件与临时 TCP 通过，待部署与 APK 真机验收

## 现象与触发

用户反馈两项战斗异常：
1. 夜璃（`5040101`）战斗表现与原版完全不符：原版终结技是对敌方后排造成伤害，当前服务端实际打敌方前排单体。
2. 所有天极角色（基础品质 60/70）在战斗中血条下的天极值豆子从未增加过。

## 证据

1. 原版技能清单进度：`agent/workflow/fixes/hero-ordinary-skill-status-20261120.md` 记录 S12q 此前仅完成 77 人中的 28 人（+梦魅无主动），夜璃 `5040101` 的普通终结技 `2504010113` 仍处于“仅出招 ID 已对齐，效果仍走兼容”清单。
2. 原版客户端表与语言文件（`analysis/scratchpad/time-temple-20261108/project/`、`analysis/scratchpad/defeat-power-20261114/base-language.bin` & `sub-first-language.bin`）：
   - `FightTable.Attr[69]`（`TID_FIGHT_ATTR_SOUL = 69`）：`{"des":"龙魂值","up_limit":3,"no_negative":true,"sync_update_harm":true,"local_sync":true}`。
   - `FightTable.Attr[172]`（`TID_FIGHT_ATTR_CF_HP_VALUE = 172`）：`{"des":"超凡生命值","up_limit":0,"no_negative":true,"local_sync":true}`。
   - `FightTable.lua.bin` Prompt 常量：`TID_PROMPT_HARM_CONDUCTION_DAMAGE = 122`、`TID_PROMPT_STATUS_DODGE = 210`。
   - `2384439797316771000-FightBloodNode.lua.bin` proto #11 (`OnAttrChange` PC59–85)：当收到 `attr.tid == FightTable.TID_FIGHT_ATTR_SOUL` (69) 且 `self._fighter.isSpHero` 为真时，遍历 `1.._soulPointCount` 点亮 `_vmgSoulPoint[i-1]:SetSprite(i <= val and 1 or 0)`；proto #2 (`Init`) 只读取 `ANGER`，不读取 `SOUL`。
   - `9317081103506498000-ActionAttrSync.lua.bin` 与 `18176057452140827000-FightAttrChangeStep.lua.bin`：`116 pb_fat_attr_sync` 在 `id > 0` 时挂载到对应 `actionData:AddAttrSync`，在 `id == 0` 时直接插入独立 `FightAttrChangeStep`。
   - `17323532586441443000-ActionCfHp.lua.bin` 与 `16687934591639153000-EntityFighter.lua.bin`：`118 pb_fat_cf_hp` (`{ id, aim_id, cf_hp }`) 驱动血条超凡生命显示。
   - `HeroTable.Ability[5040101]` 与 `FightTable.AbilityDes` / `AbilityBuffDes`：
     - `1504010101` 蛇刺：敌方单体 110% 魔法伤害，并获取 1 点天极值。
     - `2504010113` 渊起玄蛇（`feature=[197, 198]`）：敌方后排 148% 法术伤害，添加 1 层【涂毒】（`197`：获得时立即摧毁目标 7% 护盾，每层 -10% 终结技减免/-3% 防御/-3% 闪避，上限 5 层，3 回合），35% 概率添加【同命归缚】（`198`：受普攻/终结技伤害向同队其他同命归缚单位传导 15%/25% 伤害，每回合 6 次，2 回合，不可净化，死亡清除），已拥有时额外添加 1 层【涂毒】。
     - `2504010123` 噬世之宴：消耗 3 点天极值，敌方全体 130% 法术伤害，首放 +50% 暴击；暴击降目标 10% 能量恢复率（上限 50%，2 回合）并使我方全体下次终结技无视 35% 防御；开战激活【虚像蛇影】光环（全队 +35% 闪避、连中 2 次下次必闪每人每回合限 5 次、闪避回 15% 最大生命溢出转盾限 5 次、夜璃回 250 怒限 2500 并 +10% 无视防御上限 100% 回合末移除、夜璃死亡移除）。
     - `3504010161` 超凡奥义（0 星即有）：开战 50% 超凡生命，超凡生命存在期间单次伤害不超过剩余超凡生命；专精 1（`354010171`）提升至 100% 并开战进入【潜伏】（`199`：队友存活时不可被群体技能选中，持续至自身行动回合结束或造成击杀后退出）。
     - `4504010161/62/63` 非凡觉醒（6/8/10 星）及专精 `354010171–354010175`。

## 根因

1. **天极值从未下发给客户端（全部 18 名天极角色通用）**：
   - `personal-server/game/battle-engine.mjs` 的 `FIGHT_ATTR` 只有 `{ ANGER: 67, MAX_ANGER: 180 }`，缺少 `SOUL: 69`；`emitAngerSync` 只同步 `unit.energy`（67），从未同步 `tianjiValue(unit)`（69）。
   - `personal-server/game/mission-fight-service.mjs` 的 `actionList` 丢弃了 `proprietary-tianji` 与 `proprietary-super-hp` 事件，导致战报中既没有 `116/69` 天极值更新，也没有 `118 pb_fat_cf_hp` 超凡生命更新。
   - `battle-engine.mjs` 的 `normalizeUnit` 未给天极单位默认设置原表上限 `FightTable.Attr[69].up_limit = 3`。
2. **夜璃 `5040101` 缺失同号终结技及专属机制**：
   - `personal-server/config/skill-database.json` 中缺失 `2504010113` 渊起玄蛇、`3504010161` 超凡奥义、`354010171` 本源感知、`4504010161/62/63` 非凡觉醒，导致 `2504010113` 落入刺客职业兼容分支（打前排单体）。
   - `personal-server/game/effects/proprietary-rules.mjs` 此前把夜璃 100% 超凡生命错挂在 `2504010123` 上，且未实现【涂毒】、【同命归缚】传导、【虚像蛇影】闪避光环与【潜伏】退出链路。
   - `effect-executor.mjs` 缺少闪避判定、无视防御的 `actionType` 作用域、能量削减免疫、控制免疫及 `120000026` 刺杀的 `enemy-back` 条件作用域。

## 修复

1. **天极值与超凡生命战报同步（所有天极角色受益）**：
   - `personal-server/game/battle-engine.mjs`：新增 `FIGHT_TIANJI_MAX = 3` 与 `FIGHT_ATTR.SOUL = 69` / `CF_HP = 172`；天极单位默认上限为 3（保留显式 `tianjiMax` 覆盖）；扩展 `emitAngerSync` 在每次行动（普通/追加/圣器）及开局/回合初/回合末同步 `attrType: 69` (`FIGHT_ATTR.SOUL`)。
   - `personal-server/game/mission-fight-service.mjs` 与 `personal-server/game/pvp-battle.mjs`：`initialFightAttributes` 对天极单位加入 `{ type: 69, value: 0 }`；`actionList` 编码 `proprietary-super-hp` 为 `118 pb_fat_cf_hp` 并在 `pb_harm_obj` 透传 `old_cf_hp`/`cf_hp`。
   - `personal-server/game/effects/report-codes.mjs`：新增原表常量 `PROMPT.HARM_CONDUCTION = 122`、`PROMPT.STATUS_DODGE = 210`。
2. **夜璃（`5040101`）全套技能还原**：
   - `personal-server/game/effects/effect-types.mjs`、`target-selector.mjs`：新增 `priority-back-row`（优先敌方存活后排 `loc 4-6`，后排全灭时回退存活前排 `loc 1-3`）及【潜伏】群体选敌保护。
   - `personal-server/game/effects/effect-executor.mjs`、`common-skill-rules.mjs`、`proprietary-state.mjs`：补齐 `enemy-back` 作用域、`effectiveIgnoreDefense(unit, actionType)`、仅对具闪避单位激活的 `shouldDodgeAttack`（不改变无闪避单位 RNG）、超凡生命单次伤害不超过剩余超凡生命的截断、能量削减免疫与控制免疫。
   - `personal-server/config/skill-database.json`：为 `5040101` 补齐同号原元数据技能 `2504010113`、`3504010161`、`354010171`、`4504010161/62/63`。
   - 新增 `personal-server/game/effects/yeli-rules.mjs` 并接入 `personal-server/game/effects/proprietary-rules.mjs`，实现渊起玄蛇【涂毒】/【同命归缚】传导、噬世之宴首放暴击/暴击减能回/全队下次终结技无视防御/【虚像蛇影】光环、超凡奥义 50%/100% 超凡生命、潜伏与专精 1/3/5、以及 6/8/10 星非凡觉醒。

## 验证

| 级别 | 内容 | 结果 |
| --- | --- | --- |
| 组件测试 | `hero-5040101-skill-validation`、`battle-proprietary-*`、`hero-skill-*`、`battle-report-consistency`、`mission-fight-service`、`pvp-battle` 共 163 项；全量 77 英雄 `hero-*-skill-validation` + `battle-*` + `skill-*` 1609 项相关用例 | 163/163 通过；1609 项全绿（另工作区未提交的 FT1 `battle-peaktower-loop.test.mjs` 既有 1 项失败与本改动无关） |
| 临时 TCP | 隔离临时 SQLite + 真实 TCP 网关 `909103 -> 201`（主线 30201，上阵 5 星夜璃），解码 `pb_fight_response` 核验 `init_attr` 含 `69`、`101` 施放 `2504010113` 命中敌方后排、`116/69` 同步 `1→2→3`、`118 pb_fat_cf_hp` 下发超凡生命 | 通过 |
| 部署 | 未修改或重启线上实时服务 | 未部署 |
| APK 真机 | 客户端血条天极豆点亮、超凡生命条、闪避/传导浮字与夜璃后排大招视觉表现 | 未验收 |

## 防复发

- `personal-server/test/battle-proprietary-tianji.test.mjs` 新增跨多位天极英雄（`1040101`、`5040101`、`5040201`）的 `actionList` 解码回归，强制校验 `116 pb_fat_attr_sync` 下发 `attr_type = 69` (`1→2→3→0`) 且不超过 `FIGHT_TIANJI_MAX = 3`。
- `personal-server/test/hero-5040101-skill-validation.test.mjs` 全面重写为真实装配 + 战报解包 + 临时 TCP `201` 回归，覆盖后排 `2504010113`、空后排回退、【涂毒】/【同命归缚】传导 `122`、天极技暴击与【虚像蛇影】闪避 `210`、超凡生命单次伤害截断与 `118`、专精 5 潜伏退出 `116/69` 及 10 星觉醒。
- 写入 `BUG-MEMORY.md`：天极值（`69`）与超凡生命（`172`/`118`）必须随战报协议同步，不得只改内存状态；单测不能只断言 `proprietary-tianji` 内存事件，必须解码 `pb_fat_attr_sync` (`116`)。

## 未验证项与边界

- 其余 47 名在 `hero-ordinary-skill-status-20261120.md` 中标注为“仅出招 ID 已对齐，效果仍走兼容”的英雄普通终结技仍待按 S12q 逐一补齐。
- 汐夜（`1404030101`）、千千结（`1404040101`）的 80% 物理列普攻（S12n）尚未接入列选敌与天极值获取。
- 涂毒/同命归缚/潜伏的头顶图标 Buff TID 尚未在 `FightTable.Buff` 中找到直接关联行，当前只生效权威数值与战报伤害/传导/闪避/资源包，不臆造 `103` Buff TID。
- 未部署线上服务，未在 APK 真机验收血条视觉表现。
