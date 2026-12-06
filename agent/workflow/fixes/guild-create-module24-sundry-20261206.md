# 修复记录 GC1：创建公会点击无反应（模块 24 空包与 21001 契约补齐）

- **日期**：2026-12-06
- **编号**：`GC1`
- **状态**：组件与临时 TCP 回归通过，待合入 `origin/main` 与部署命运一服；APK 真机待验收

## 1. 现象与触发

- **用户反馈**：「创建公会创建不了」；进一步确认：「1. 创建按钮可点击；2. 点击没反应（无弹窗提示）；3. 多次点击仍无反应」。
- **线上证据**（命运一服 `/data/game/realms/1/data/events.jsonl` 与 `/data/game/realms/1/data/game.local-only.sqlite`）：
  - 全量 `events.jsonl` 中从未收到过任何 `21001`（`req_create_guild`）请求，`guild_directory` 为空。
  - `login_modules` 中 `role_id=1` 与 `role_id=2` 的模块 `24`（`pb_res_guild_login`）存储与登录下发均为 0 字节空包：`{"value":{"type":"Buffer","data":[]},"bits":8}`。

## 2. 证据路径

- 客户端字节码：
  - `analysis/scratchpad/time-temple-20261108/project/18040358779148128000-CreateGuildNode.lua.bin`（`OnCreateClick` PROTO 8/7/6、`SetCreateLimitPower` PROTO 9）
  - `analysis/scratchpad/time-temple-20261108/project/17742175181654671000-GuildMgr.lua.bin`（登录解码 PROTO 7、`ReqCreateGuild` PROTO 14、`21001` 回包 PROTO 13）
  - `analysis/scratchpad/time-temple-20261108/project/3594838009062550500-GuildTable.data.lua.bin`（`Param[1]`：`create_cost_item=101500`、`create_cost_item_count=800`、`name_min_length=2`、`name_max_length=5`、`notice_max_length=40`、`create_check=701495200001`、`create_limit_power=160000`、`create_limit_recharge_lv=1`）
  - `analysis/tmp/lua-bundles/64_lua_general.bundle`（`WordsUtil.lua`、`NetEasyYiDunUtil.lua`、`LegalTable.data.lua`）
- 服务端代码与协议：
  - `personal-server/game/guild-roster-service.mjs`
  - `personal-server/game/guild-society-service.mjs`
  - `personal-server/assets/protobuf/guild.net.proto.bin`（`pb_res_guild_login`、`pb_req_create_guild`、`pb_guild_create_back`）
  - `personal-server/assets/protobuf/guild.db.proto.bin`（`pb_guild_sundry_role`、`pb_guild_day_active`、`pb_guild_box`）

## 3. 根因

1. **模块 24 登录下发 0 字节空包导致客户端 `GuildMgr.ReqCreateGuild` 第 1 行 nil 崩溃**：
   - `guild-roster-service.mjs` 的 `emptyLogin()` 仅返回 `{ guildId: '0', last_leave_time: 0, guild_applies: [] }`，在 proto3 中全部为默认值，经 `codec.pack('pb_res_guild_login', ...)` 序列化为 **0 字节**；`loginPayload()` 也直接下发 0 字节。
   - 客户端 `GuildMgr` 登录解码（PROTO 7）执行 `guildData.sundry = Codec.DecodePB('pb_guild_sundry_role', loginData.sundry)`；当 `pb_res_guild_login` 或 `sundry` 为空时，`guildData.sundry` 为 `nil`。
   - 玩家点击「创建公会」通过门槛和 `WordsUtil.ReqCheckNameLegalWithYiDun` 回调后调用 `GuildMgr.ReqCreateGuild`（PROTO 14），PC 0–2 直接索引 `guildData.sundry.can_create_stamp`，抛出 Lua nil-index 异常并在异步回调中被吞掉，表现为点击完全无反应且不发送 `21001`。
2. **`21001`（`createGuild`）缺少扣钻与回包 `res`/`sundry`**：
   - 原版 `GuildTable.Param[1]` 要求创建公会扣除 `101500 × 800` 钻石，且 `GuildMgr` PROTO 13 收到 `pb_guild_create_back` 后会执行 `AwardKit.Parse(back.res)` 并覆写 `guildData.sundry = back.sundry`。
   - 旧实现未扣钻石且 `pb_guild_create_back` 仅返回 `{ guild, func_data }`，缺少 `res` 与 `sundry`。

## 4. 修复范围

- `personal-server/game/guild-roster-service.mjs`：
  - 新增 `hydrateLoginSubfields(login, codec, nowSec)`，确保 `pb_res_guild_login` 始终携带非空且合法的 `sundry`（`pb_guild_sundry_role` 含正数 `day_refresh_stamp`）、`guild_active`（`pb_guild_day_active`）与 `guild_box_receive`（`pb_guild_box`）。
  - `emptyLogin()`、`ensureLoginState()` 与 `loginPayload()` 统一经 `hydrateLoginSubfields` 规范化，存量 0 字节线上存档在下次登录时即刻自愈。
- `personal-server/game/guild-society-service.mjs`：
  - `createGuild`（`21001`）按 `GuildTable.Param[1]` 经 `consumeResources` 扣除 `101500 × 800` 钻石（不足返 `301` 并回滚事务），持久化非空 `sundry` 与 `guild_active` 到模块 24，并在 `pb_guild_create_back` 中完整返回 `{ guild, func_data, res, sundry }`。

## 5. 验证等级

- **组件测试**：`personal-server/test/member-roster.test.mjs`、`guild-society-service.test.mjs`、`dragon-land-service.test.mjs`、`guild-activity-service.test.mjs` 全部通过。
- **临时 TCP 测试**：`personal-server/test/guild-society-gateway.test.mjs` 新增无公会角色 `909103` 登录核验非空模块 24 及 `pb_guild_sundry_role`，随后经真实 TCP 握手发送 `21001` 验证扣 800 钻与 `pb_guild_create_back`（`guild`/`res`/`sundry`）；总计 37/37 通过，`npm run check:command-dispatch` 通过（`total=1407, unrouted=0`）。
- **部署**：合入 `origin/main` 后部署至命运一服并执行远端冒烟（见本次提交后部署验证）。
- **APK 真机**：待用户在客户端重登后实测创建公会。

## 6. 防复发措施

- `member-roster.test.mjs` 断言无公会角色的模块 24 载荷必须非空（`length > 0`），且 `sundry` 能解出 `day_refresh_stamp > 0`、`can_create_stamp === 0`。
- `guild-society-service.test.mjs` 断言 `21001` 扣除 800 钻并返回 `res`/`sundry`，钻石不足 800 时返回 `301` 且不创建公会。
- `guild-society-gateway.test.mjs` 覆写并保留无公会角色经临时 TCP `909103 → 21001` 的端到端回归。

## 7. 未验证项与已知边界

- 隔离客户端创建公会前还会调用网易易盾文本审核（`https://as.dun.163.com/v5/text/check`，`LegalTable.WordParam.use_yidun=true`，失败重试 3 次后容错放行）；本修复不修改客户端 APK，真机需重登拉取新的模块 24 后验收。

## 8. 2026-12-06 真机 ADB 复测补充（`UID1`：`Uid.lua:53 invalid uid : 1`）

- **真机日志证据**（设备 `cf103355` `/sdcard/Android/data/com.jzyx.ps/files/LogFiles/Info_2026_12_06- -19_16_15.txt`）：
  - 点击 `NoGuildBgForm._ctnCreate(创建)` 立即抛出：
    `LuaException: input\Uid.lua.txt:53: invalid uid : 1`
    调用链：`CreateGuildNode.lua.txt:183 → WordsUtil.ReqCheckNameLegalWithYiDun → NetEasyYiDunUtil.ReqCheckLegal → RoleBaseMgr.GetServerId → Uid.ExtractServer(1)`。
- **客户端 `Uid.lua` 证据**（`64_lua_core.bundle/Uid.lua`）：
  - `RESERVED_SERVER = 100000`；`Uid.Compose(seq, serverId) = seq * 100000 + serverId`；`Uid.ExtractServer(uid)` 对任何 `uid <= 100000` 直接抛 `error("invalid uid : %d")`！
  - 空服建角逻辑 `game-store.mjs` 原先用 `max(role_id) + 1` 从 `1` 开始分配，导致命运一服线上角色为 `role_id = 1, 2`，所有调用 `Uid.ExtractServer(roleId)` 的客户端入口（创建公会、改名、易盾、聊天、评论等）都会直接崩溃。
- **修复与迁移**：
  - `personal-server/storage/game-store.mjs`：`resolveAccount` 改为按 `Uid.Compose(seq, serverId) = nextSeq * 100000 + serverId` 分配新角色 ID（1 服从 `100001, 200001, ...` 起）。
  - 新增 `personal-server/scripts/migrate-role-uids.mjs`：事务化将存量 `role_id <= 100000` 迁移为 `seq * 100000 + server_id`（`1 → 100001`、`2 → 200001`），遍历全部含 `role_id` 列的表以及 `rank_entries`/`rank_score_reached`/`rank_backups`/`gm_mail_batches`/`roles.metadata_json`，提交前强校验 `PRAGMA foreign_key_check` 为空且 `PRAGMA quick_check = ok`。
  - 新增测试 `personal-server/test/role-uid-migration.test.mjs`，并更新 `launch-profile.test.mjs`、`diamond-bank-gateway.test.mjs`；20/20 通过。

## 9. 2026-12-06 进公会后弹窗“正在解除公会”/公会任务空白/龙息之地无反应/红包报错（`func_data` ETF 子功能初始化）

- **真机日志证据**（设备 `cf103355` `Info_2026_12_06- -19_16_15.txt` 19:31:07–19:32:14）：
  - 创建公会成功进入后连续触发 4 处同源 Lua 崩溃：
    1. `GuildVoteMgr.lua.txt:108/124/152`：`ipairs(nil)`，触发误弹 `GuildDissolveVoteForm`（正在解除公会）且点击「拒绝解散」继续报 `ipairs(nil)`；
    2. `GuildActiveMgr.lua.txt:277`：`attempt to index field 'loginData' (a nil value)` → 公会任务界面空白；
    3. `GuildExploreMapPreData.lua.txt:65`：`attempt to index field 'personData' (a nil value)` → 龙息之地点击无反应；
    4. `GuildRedEnvelopeActiveMgr.lua.txt:201/308`：`pairs(nil)` → 公会红包入口与主界面报错。
- **根因**：
  - `pb_res_guild_login.func_data` 与 `pb_guild_create_back.func_data` 此前返回空字节 `Buffer.alloc(0)`，`GuildMgr.ParseFuncData` 跳过解码与回调，导致 `GuildTable.FuncByIndex(1..11)` 中所有子管理器均未收到 `LoginParse`/`CreateHandle` 初始化。
- **修复**：
  - `personal-server/game/guild-roster-service.mjs` 新增同步 ETF 编码器 `encodeGuildFuncData(codec, { day, nowSec })`，按 `GuildTable.FuncByIndex(1..11)` 位置顺序编码 11 项子功能数据：
    - `1` (`tid=7` `GuildRedEnvelopeMgr`)：单二进制 `pb_client_red_envelope_login`；
    - `2` (`tid=12` `GuildActiveMgr`)：单元素列表 `[pb_role_guild_active]`；
    - `4` (`tid=16` `GuildExploreMgr`)：单二进制 `pb_guild_explore_login`（含 `explore_guild_bin`、`explore_person_bin`、`explore_pre_person`）；
    - `11` (`tid=24` `GuildVoteMgr`)：单元素列表 `[pb_guild_vote_list]`。
  - `hydrateLoginSubfields` 在角色已有公会且 `func_data` 为空时自动补齐；`guild-society-service.mjs` 的 `21001` 同步持久化并在 `pb_guild_create_back.func_data` 返回该 ETF 载荷。
  - `guild-society-gateway.test.mjs` 新增 `decodeEtf(func_data)` 11 槽结构与子 PB 解包断言，37/37 通过。


