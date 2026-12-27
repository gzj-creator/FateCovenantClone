# BOT1：人机进度全部卡在 Lv.1 / 1-3 / 1-6 且未抽卡、战力为 0、公会审批未生效

- **编号**：`BOT1`
- **日期**：2026-12-27
- **现象与触发**：命运一服开服第 1 天启用 28 人机后，21 名已入服人机全部停留在 `Lv.1`、`last_power=0`、仅 2 名 1 级初始英雄、主线停在 `10203`（1-3）或 `10206`（1-6）；头部大佬 `星落长空` 已充 ¥708（持有 20,290 钻）仍未抽卡、未升级；3 个机器人公会成员数全为 1。
- **证据路径**：
  - 只读核对 `/data/game/realms/1/data/bots.local-only.sqlite`（`bot_profiles`、`bot_logs`）与 `/data/game/realms/1/data/game.local-only.sqlite`（`roles`、`heroes`、`hero_cells`、`resources`、`guild_directory`、`rank_entries`）。
  - 源码核对：[personal-server/bots/bot-client.mjs](../../../personal-server/bots/bot-client.mjs)、[personal-server/bots/bot-brain.mjs](../../../personal-server/bots/bot-brain.mjs)、[personal-server/bots/bot-store.mjs](../../../personal-server/bots/bot-store.mjs)、[personal-server/game/hero-progression.mjs](../../../personal-server/game/hero-progression.mjs)、[personal-server/game/mission-fight-service.mjs](../../../personal-server/game/mission-fight-service.mjs)、[personal-server/config/peak-tower-tables.mjs](../../../personal-server/config/peak-tower-tables.mjs)。
- **根因**：
  1. `bot-client.mjs` 将 `pb_s2c.err`（`pb_net_err` 对象 `{ err, vars, stacktrace }`）直接 `Number(response.err)` 得到 `NaN`，使 `if (res.err)` / `if (!res.err)` 静默吞掉所有服务端错误；同时重连时未清空旧 socket 的 `queue`/`waiters`/`pushes`。
  2. `bot-brain.mjs` 存在多处表字段与协议契约错位：
     - `MissionTable.Section` 未过滤 `is_discard=true`（`10201`/`10203`/`20203`）且错读 `fight_id`/`fight_tid`（原字段为 `fight`），导致全部战斗关被当剧情关发 `508`；且未读 `pb_fight_report.final_result`；
     - `209`（`pb_edit_pre_lineup_req`）错发扁平对象而非 `{ index, lineup: { team_id, fighter_list: [{ index, hero_id, loc }] } }`，导致 `hero-progression.mjs` `636`/`638` 全部报 `3001` 拒绝；
     - `601` 招募券 TID 误写为 `1001001/1001002`（实际为 `2002/3002`），未通过 `1201`（Shop `207` `cell_index=2` `2070201001`）用富余钻石购券，且 `parseLoginSnapshot` 未能从模块 `6` 解出最新资源余额；
     - `PeakTowerTable` 错读 `.tower`/`.fight_id`（实际为 `.layers`/`.fight`）；
     - `1002` 装备锻造（`pb_equip_forge_req`）、`4031` 竞技场匹配（`pb_swap_arena_match_toc`）、`21003` 公会审批（`pb_req_handle_join_apply` 的 `applies/guild_id/agree`）schema 错位；
     - 缺少引导赠将（`8001`）、体力领取/兑换/购买（`504`/`505`/`510`）、主线扫荡（`503`）、线性/主线/周常/成就任务（`9010`/`9007`/`9009`/`9003`/`9005`）及战力榜同步（`2001 [3, roleId]`）。
- **修复内容与影响范围**：
  - [personal-server/bots/bot-client.mjs](../../../personal-server/bots/bot-client.mjs)：修正 `pb_net_err.err` 错误码解析，并在 `close()`/`connectAndLogin()` 清空帧队列与旧 socket 监听。
  - [personal-server/bots/bot-store.mjs](../../../personal-server/bots/bot-store.mjs)：`socialHints(roleId)` 补充只读返回 `roleLevel`、`rolePower`（`rank_id=3`）与关键资源余额 `resources`。
  - [personal-server/bots/bot-brain.mjs](../../../personal-server/bots/bot-brain.mjs)：修复上述全部表字段与协议 schema，补齐引导领将、商店购券与抽卡、6 格均衡养成与装备锻造、35 关主线推进+扫荡后二次推进、体力餐/面包/购买/扫荡、勇士之塔、竞技场、公会审批与线性/日常/周常/成就任务闭环，并在会话末调用 `2001 [3, roleId]` 实时刷新榜单。
  - [personal-server/test/bot-ecosystem.test.mjs](../../../personal-server/test/bot-ecosystem.test.mjs)：新增回归断言，要求 whale 与 f2p 人机首轮即推进过第一章（`>= 20201`）、等级 `> 1`、真实战力 `> 0` 且 whale 英雄数 `> 2`。
- **验证等级**：
  - 组件 / 临时 TCP：`node --test personal-server/test/bot-ecosystem.test.mjs` 3/3 通过；`npm --prefix personal-server run check:command-dispatch` 通过。
  - 部署：合入 `origin/main` 后部署至命运一服（`/data/game/realms/1/release`），重启 `fate-covenant-realm-1@data-game.service` 与 `fate-covenant-bots-realm-1.service` 并校验五端口、SQLite 完整性与线上人机实测进度。
  - APK 真机：待用户在大厅排行榜 / 公会界面肉眼验收。
- **防复发措施**：
  - `bot-client.mjs` 严格解包 `pb_net_err.err`，杜绝 `NaN` 吞错；
  - `bot-ecosystem.test.mjs` 强制校验 whale 与 f2p 的章节、等级、战力与英雄数增长，不再只校验 `status === 'active'`。
- **未验证项与已知边界**：
  - 仅覆盖人机正常日清与养成节奏，不涉及限时主题活动小游戏与跨服战区玩法。

## 2026-12-27 补充（BOT2：严格遵循原版 `FunOpen` 解锁条件）

- **现象**：真人玩家 Lv.15 尚未解锁公会，而人机在 Lv.1–15 时直接发送 `21001/21002` 创建并加入了 `星辰殿` 等 3 个公会。
- **根因**：`21001/21002` 等命令在服务端未挂 `command-gate-rules.json`，真实客户端靠登录模块 `3`（`res_fun_open_login`）隐藏入口，而 `bot-brain.mjs` 绕过 UI 直接发包。
- **原版 `FunOpen` 核对（`fun-open-rules.json` + 真人号 `700001` Lv.15/4-10 模块 `3` 实测）**：
  - 公会 `1053`（`mod=24`）：`role_level >= 27`
  - 装备锻造 `1059`（`mod=12`）：`role_level >= 24`
  - 竞技场 `1040`（`mod=109`）：Lv.15 未解锁（`>= 20`）
  - 日常任务 `1049`（`mod=91`）：`role_level >= 18`
  - 勇士之塔 `1056`（`mod=13`）：`Lv.15` + 3-3（`30203`）
  - 好友 `1012`（`mod=20`）与商店 207 `1227`（`mod=14`）：通关 3-3（`mission >= 30203`）
- **修复**：`bot-client.mjs` 解码模块 `3` 暴露 `openFeatures`；`bot-brain.mjs` 全部按上述 `FunOpen` 条件严格门控；`bot-ecosystem.test.mjs` 新增断言校验 `< Lv.27` 人机不得申请/创建公会、达到 `Lv.27` 后才可申请入会；线上备份后清理 3 个未达 Lv.27 建出的人机历史公会，待人机正常升到 Lv.27 后自然建会与入会。
