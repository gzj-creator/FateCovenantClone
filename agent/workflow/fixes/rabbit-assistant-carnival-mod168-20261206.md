# RA2 兔兔助手高级版点击“开始处理”无反应（模块 168 黄金小镇单槽格式致客户端 Lua 报错）

日期：2026-12-06

2026-12-22 更正：真机 `ResContainer:97` 确认首槽要求 ETF 资源列表，本文所有空二进制首槽结论及对应断言已废止，见 [RA3](recruit-favour-carnival-login-20261222.md)。

## 现象与触发

- 用户在兔兔助手高级版（`AssistantSettingForm` / `AssistantPage`）点击“开始处理”（`_ctnStart` → `_StartExecute`）时界面完全无反应，既不关闭设置弹窗也不打开 `AssistantExecuteForm`；连续点击仅重复发出 `88901`。
- 命运一服实时日志 `/data/game/realms/1/data/events.jsonl`（连接 `fab3973f-1e40-4a5d-a5d1-f10ec80c529d`）：
  - `2026-12-06T11:39:45.211Z` `88901` `seq=28`（118 字节）→ `assistant_set_func_committed`（`updatedTids=[2,11,12,14,15,20,21,22,23,27,28,29,30,31,35,41,42,45,65,69]`，`totalFuncs=39`）→ `s2c_frame_sent` 296 字节，无业务错误码。
  - `2026-12-06T11:39:47.470Z` `88901` `seq=30` 与 `2026-12-06T11:39:49.213Z` `88901` `seq=31` 发出完全相同的 20 个 `tid`，均返回 296 字节，客户端无任何后续请求。

## 证据路径

- 线上日志与只读数据库：
  - `/data/game/realms/1/data/events.jsonl`（`2026-12-06T11:39:45–49Z`）
  - `/data/game/realms/1/data/game.local-only.sqlite`（`role_id=100001` 模块 `151` 含 `tid=42` `setting_extra=CAEQAQ==` 即 `auto_buy_dice=true, auto_collect=true`；模块 `168` 原始值为空字节）
- 客户端 LuaJIT 字节码：
  - `analysis/scratchpad/time-temple-20261108/project/512812808786270140-PremiumAssistantMgr.lua.bin`（`PROTO 35` `88901` 回调先调 `InitSettingData` → `RefreshRedDot` → 再 `Call(cb)`；`PROTO 56` `RefreshSettingExecuteRedDot` 遍历全部已解锁 Setting 并调用 `mod:CheckCanExecute()`）
  - `analysis/scratchpad/time-temple-20261108/project/5535465916928883000-AssistantPage.lua.bin`（`PROTO 10` `_StartExecute` → `PROTO 9` 回调里执行 `AssistantSettingForm.StaticClose()` + `AssistantExecuteForm.StaticOpen(tidList)`）
  - `analysis/scratchpad/time-temple-20261108/project/14204582660267217000-AssistantCarnival.lua.bin`（`_BeforeExecuteCheck`：当骰子数为 0 且 `_autoBuyDice=true` 时调用 `CarnivalMgr.CanBuyDice()`）
  - `analysis/scratchpad/time-temple-20261108/project/CarnivalMgr.lua.bin`：
    - `PROTO 61`（`LoginParse`）：读取模块 `168` 为 **2 槽列表** `[data[1], data[2]]`；若 `ArrayKit.IsEmpty(data)` 或 `string.isEmptyOrNil(data[2])` 则把 `_data.monopolyData` 置为空表 `{}` 并返回；否则 `CarnivalRes:ParseLogin(data[1])`、`Codec.DecodePB("pb_monopoly", data[2])`，并要求 `pb.open_time > 0` 才写入 `_data.monopolyData`。
    - `PROTO 23`（`CanBuyDice`）→ `PROTO 126`（`GetDiceBuyNum`）：直接调用 `FlushTime.IsSameDay(_data.monopolyData.last_daily_flush_time, TimeKit.NowSec())`，不判空。
    - `PROTO 37`（`CheckAchieveRedDot`）：将 `monopolyData.achieve_data.achieve_rev_states` 传入 `Core.BitBlock(bytes)`。
  - `analysis/scratchpad/time-temple-20261108/core/3862134482850994700-TimeKit.lua.bin`（`PROTO 16` `SameDay` 直接执行 `t1 - t2`，传入 `nil` 立即抛出 Lua 算术异常）
  - `analysis/scratchpad/time-temple-20261108/project/16298947531229170000-CarnivalRes.lua.bin`（`PROTO 1` `ParseLogin` 调 `_container:ParsePbBytes(data[1])`，与 `ItemRes` 一致接受空二进制 `Buffer.alloc(0)`）

## 根因

`personal-server/game/exploration-act-service.mjs` 的 `synchronizeLogin` 将登录模块 `168`（黄金小镇 `CarnivalMgr`）写成单个 `Buffer`（`modules.set(168, built.carnivalPayload)`），而 `gateway.mjs` 原样编码为单二进制而非 2 槽 ETF 列表。客户端 `CarnivalMgr.LoginParse` 收到非列表后 `ArrayKit.IsEmpty(data)` / `string.isEmptyOrNil(data[2])` 命中，导致 `_data.monopolyData` 被初始化为空表 `{}`（`last_daily_flush_time = nil`）。

当玩家解锁黄金小镇（Setting 19 / `tid=42`，默认 `auto_buy_dice=true`）且点击兔兔助手高级版“开始处理”时，`88901` 回调 `PremiumAssistantMgr` `PROTO 35` 先执行 `RefreshRedDot()` → `AssistantCarnival._BeforeExecuteCheck()` → `CarnivalMgr.CanBuyDice()` → `GetDiceBuyNum()` → `FlushTime.IsSameDay(nil, NowSec())`，在 `TimeKit.SameDay` 抛出未捕获 Lua 异常，中断回调在 `Call(cb)` 之前，致使 `AssistantSettingForm.StaticClose()` 和 `AssistantExecuteForm.StaticOpen(tidList)` 永远无法执行。同时 `carnivalState`/`carnivalRefreshDice` 此前将 `last_daily_flush_time` 错填为业务日序号而非 Unix 秒时间戳，`achieve_rev_states` 未按原始 `BitBlock` 编码。

## 修复内容与影响范围

- `personal-server/game/exploration-act-service.mjs`：
  - `synchronizeLogin` 将模块 `168` 改为 2 槽数组：`modules.set(168, [Buffer.alloc(0), built.carnivalPayload])`（槽 0 对应 `CarnivalRes:ParseLogin(data[1])`，槽 1 对应 `Codec.DecodePB("pb_monopoly", data[2])`）。
  - `carnivalState`、`carnivalDailyFlushTime`、`carnivalRefreshDice`、`carnivalMonopoly` 与 `carnivalBuyDice` 统一输出 Unix 秒时间戳作为 `last_daily_flush_time` / `daily_flush_time`（兼容已有 SQLite 中的旧日序号字段）。
  - `carnivalMonopoly` 的 `achieve_data.achieve_rev_states` 改用 `rawBitBlock(state.achievements ?? [])`（对齐 `BB1`）。
  - 新增导出 `carnivalLoginPayload(model, db)` 供在线解锁 `FunOpen 1239` 复用。
- 测试更新：
  - `personal-server/test/exploration-act-service-remaining.test.mjs` 与 `personal-server/test/exploration-act-service.test.mjs` 断言模块 `168` 为 2 槽数组 `[Buffer(0), pb_monopoly]` 且 `open_time > 0`、`last_daily_flush_time >= 1_000_000_000`。

## 验证等级

- **组件测试**：通过。`node --test personal-server/test/exploration-act-service-remaining.test.mjs` **14/14 通过**；`exploration-act-service.test.mjs` 与 `assistant-service.test.mjs` 非网关组件用例 **11/11 通过**（本地 `gateway.mjs` 既有未提交的 `openFeatureIds` 缺失差异导致 3 项本地临时 TCP 用例超时，未改动该既有差异；线上命运一服无此差异）。
- **部署**：已外科手术式部署到命运一服（`140.143.142.251`）。部署前完成一致备份 `/data/game/backups/carnival-mod168-assistant-20261206T124536Z`（`VACUUM INTO` + `PRAGMA integrity_check = ok` + 源码备份）；`node --check` 通过；`fate-covenant-realm-1@data-game.service` 重启后 `active`、PID `334212`，五端口 `18880/18881/18882/18883/19090` 监听正常、`server.local-only.json` 核验通过。
- **APK 真机**：待验收（需玩家重登刷新模块 `168` 后，在兔兔助手高级版点击“开始处理”确认正常进入 `AssistantExecuteForm` 执行流程）。

## 防复发措施

- 在 `exploration-act-service-remaining.test.mjs` 和 `exploration-act-service.test.mjs` 中锁定模块 `168` 必须为 2 槽数组 `[emptyBuf, pb_monopoly]` 且 `open_time > 0`、`last_daily_flush_time` 为真实 Unix 秒时间戳。
- 在 `BUG-MEMORY.md` 登记 `RA2`：凡客户端 `LoginParse` 按 `data[1]/data[2]` 解包的多槽登录模块（如模块 `168` 黄金小镇 `[CarnivalRes, pb_monopoly]`）禁止写成单二进制，且 `FlushTime.IsSameDay` 消费的 `*_flush_time` 字段必须下发 Unix 秒时间戳而非业务日序号。

## 未验证项与已知边界

- 需用户重登后真机验收兔兔助手高级版点击“开始处理”进入执行界面及各子模块执行表现。
- 兔兔助手中 `need_customized=true` 的服务端批量执行子模块（见 `RA1`）仍保持 fail-closed，客户端 `ReqExecuteModule` 带错误回调会跳过单模块而不阻断整体流程。
