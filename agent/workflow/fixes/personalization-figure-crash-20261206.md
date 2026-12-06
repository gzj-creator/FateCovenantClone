# RF1 — 个性化进入后点不动、列表空白并显示“头像名称呀呀呀”占位文本

更新时间：2026-12-06（Asia/Shanghai）。分支：`fix/personalization-figure-crash-20261206`（独立 worktree `.worktree/fix-personalization-20261206`）。

## 1. 现象与触发
- **用户反馈**：2026-12-06 15:23 用户在命运一服点击头像进入个人资料后打开“个性化”页面，界面全部空白、所有页签与按钮均点不动，头像下方残留 Prefab 默认占位文案“头像名称呀呀呀”。
- **真实日志（`/data/game/realms/1/data/events.jsonl`）**：
  - 时间：`2026-12-06T07:22:28.421Z`（北京时间 `15:22:28`）收到 `type: 2001`（`seq: 205`）进入个人资料页，随后打开个性化未发出任何新业务请求（客户端 Lua 在 `OnOpen`/`_Init` 阶段直接异常中断）。
- **线上只读存档（`/data/game/realms/1/data/game.local-only.sqlite`）**：
  - `role_id=1`（17 级）：`roles.profile_json.figure_simple_info` 中被写入了 `"title_info":{"tid":"0","expire_time":"0","is_red":false,"level":0}` 与 `"new_chat_bubble":{"tid":"0","expire_time":"0","is_red":false,"level":0}`；`figure_have_info` 携带 `stable_head_info="AAAAAAAABAAAAAIAAAAAAAQ="`（位 53/86/133 → `105308/108608/113308`）、`stable_frame_info="RAM="`（位 1/5/14/15 → `200108/200508/201408/201508`）、`stable_title_info`（位 557 → `355708`）、`stable_bubble_info="YAA="`（位 1/2 → `400108/400208`）。
  - `role_id=2`（1 级新号）：`figure_simple_info` 无 `title_info` 与 `new_chat_bubble`，但 `figure_have_info` 的 `stable_head_info`/`stable_frame_info` 为空，未置位初始头像 `105308` 与初始头像框 `200108`。

## 2. 证据路径
- 线上事件日志：`/data/game/realms/1/data/events.jsonl`（`2026-12-06T07:22:28Z`）
- 线上只读 SQLite：`/data/game/realms/1/data/game.local-only.sqlite`（`roles.profile_json`、`role_figure_items`、`client_diagnostic_logs`）
- 客户端 Lua 字节码（`analysis/scratchpad/time-temple-20261108/project/`）：
  - `3267369702584959000-SkinMainForm.lua.bin`（proto#2/3/8/13）：`FIGURE_TYPE = { HEAD=1, FRAME=2, TITLE=3, CHAT_BUBBLE=4 }`，点击个性化走 `_OpenFigureNode` → `_ndmRoleFigure:InitShow({1, nil})`。
  - `15050062425744482000-RoleFigureNode.lua.bin`（proto#5/7/8/12/15/17/19/23/26/29/32）：
    - `_Init` 先调用 `_RefreshShouForm` → `_ShowHeadDetail` → `_RefreshFigureSimple`，之后才执行 `_lvHead:Launch(...)` 和 `for i=0,_ctnTag.Length-1 do _ctnTag[i].Click = ... end`。
    - `_RefreshFigureSimple`（proto#8 pc 117–130）当 `RoleMgr.GetFigureDue()` 返回 `titleDue == false` 时，直接调用 `_ndRoleTitleShow.LuaModule:ShowTitleByTid(simple.title_info.tid)`。
  - `9050213115419949000-RoleMgr.lua.bin`（proto#78 `GetFigureDue`）：仅判断 `title_info == nil` 或 `expire_time > 0 and expire_time <= nowSec`，**不判断 `tid == 0`**；因此 `title_info = { tid: 0, expire_time: 0 }` 会返回 `titleDue = false`。
  - `16472583347417068000-RoleTitleShowNode.lua.bin`（proto#1 `ShowTitleByTid`、proto#4 `SetTitleImage`）：`RoleTable.FigureTitle(0)` 返回 `nil`，紧接着 `SetTitleImage` 访问 `cfg.img` 触发 Lua nil 索引崩溃。
  - `17674965087217110000-RoleFigureMgr.lua.bin`（proto#15/16/21/22/40/41/51–54/73）：
    - `RoleFigureType = { HEAD=1, FRAME=2, TITLE=3, STYLE=4, CHAT_BUBBLE=5 }`。
    - `ReqSetFigure(figureType, item, isUnload)` 向 `1304 req_set_role_figure` 发送 3 元 ETF 列表 `[figureType, tid, isUnload]`。
    - `StableChatBubbleIdxToTid(idx)`（proto#54）公式为 `(idx + 4000) * 100 + 8`（偏移 `4000`，与原服抓包 `stable_bubble_info="YAA="` 位 1/2 对应 `400108/400208` 一致）。
    - `FunOpenTable.TID_ROLE_FIGURE_RANK`（`1051`，33 级头衔晋升）仅出现在头衔晋升相关原型（`proto#30/38/49/69/71`），`1304/1308/1309/1310/1315` 无此功能门禁。

## 3. 根因
1. **未佩戴称号/气泡被序列化为 `{ tid: '0' }`（直接崩溃根因）**：`personal-server/game/role-service.mjs` 的 `ensureFigure()` 在任意角色命令（如 `1310/1312/1313/1315/161`）调用时无条件补齐 `title_info = { tid: '0', expire_time: '0' }` 和 `new_chat_bubble = { tid: '0', expire_time: '0' }` 并写回 `roles.profile_json` 与登录模块 2。客户端 `GetFigureDue()` 把非 `nil` 且 `expire_time == 0` 的 `title_info` 判为有效称号，驱动 `ShowTitleByTid(0)` 对 `nil` 配置索引 `cfg.img` 抛错，阻断列表 `Launch` 与所有页签 `Click` 绑定，造成空白、点不动并停留 Prefab 占位文本“头像名称呀呀呀”。
2. **`1304 req_set_role_figure` 参数与分支严重错位**：原 `setFigure` 用 `firstInt(input)` 把客户端 3 元 ETF `[figureType, tid, isUnload]` 的第 1 项 `figureType`（`1/2/3/5`）当成 `tid` 且仅查头像表，导致切换头像、头像框、称号、聊天气泡以及卸下称号/气泡全部失败（`420`）。
3. **聊天气泡位图偏移错误**：`resources.mjs` 与 `role-service.mjs` 此前将 `stable_bubble_info` 偏移误写为 `3000` 而非客户端 `StableChatBubbleIdxToTid` 与原服一致的 `4000`，导致发奖落错位（1001 而非 1）且原服已拥有的 `400108/400208` 无法被 `ownedFigure` 识别。
4. **静态提取误将 `1304/1308/1309/1310/1315` 绑定到 33 级头衔门禁 `FunOpen 1051`**：`command-gate-rules.json` 因 `same_file_unique` 启发式把 `RoleFigureMgr.lua.bin` 中仅用于头衔晋升（`1312/1313`）的 `TID_ROLE_FIGURE_RANK`（`1051`）误挂到个性化的 5 条基础命令，导致 33 级以下角色（线上 `role_id=1` 为 17 级）发 `1304` 直接被网关拒为 `309`。
5. **新号初始头像/头像框未置位**：`new-account-state.mjs` 创建新号时未将默认头像 `105308` 与默认头像框 `200108` 写入 `stable_head_info`/`stable_frame_info`。

## 4. 修复内容与影响范围
- 新增 `personal-server/game/figure-utils.mjs`：
  - 统一常量 `DEFAULT_FIGURE_HEAD=105308`、`DEFAULT_FIGURE_FRAME=200108`、四类位图偏移（`head: 1000, frame: 2000, title: 3000, bubble: 4000`）与 `figureStableBit`。
  - 提供 `sanitizeFigureSimple`（删除 `tid<=0` 的 `title_info`/`new_chat_bubble`，兜底非法 `head_info`/`frame_info` 到默认有效 ID）与 `sanitizeRoleFigure`（同时为 `stable_head_info`/`stable_frame_info` 为空的角色补齐当前佩戴初始项位图）。
- `personal-server/storage/game-store.mjs` 与 `personal-server/game/message-service.mjs`：
  - 在 `read()`、`modelFromState()`、`projectState()`（登录模块 2 打包前）及聊天玩家资料投影中统一执行 `sanitizeRoleFigure`/`sanitizeFigureSimple`，保证线上既有受损存档（如 `role_id=1`）下次登录 `909103` 自动自愈，不改 `PRAGMA user_version`。
- `personal-server/game/role-service.mjs`：
  - `ensureFigure()` 改用 `sanitizeFigureSimple(..., { ensureDefaults: true })`，禁止再写入 `{ tid: '0' }` 占位称号/气泡。
  - `1304 setFigure` 完整支持客户端 `[figureType, tid, isUnload]`（`1=head, 2=frame, 3=title, 4/5=bubble`，含卸下删除 `title_info`/`new_chat_bubble`）并兼容旧单参 `[tid]`。
  - `ownedFigure` 统一按默认项 + 稳定位图（含 `bubble` 偏移 `4000`）+ 限时列表 + `role_figure_items` 判定；`1308 refreshFigureRed` 同步清除对应 `stable_*_red`；`1315 setChatBubble` 卸下时删除 `new_chat_bubble` 并返回 `etfTerm: tid`。
- `personal-server/game/resources.mjs`、`personal-server/game/new-account-state.mjs`：
  - 统一使用 `figureStableBit`（修正 `stable_bubble_info` 偏移为 `4000`）；新号创角自动置位默认头像与头像框。
- `personal-server/config/command-gate-rules.json`：
  - 移除 `1304/1308/1309/1310/1315` 的误报 `FunOpen 1051` 门禁（保留 `1312/1313` 头衔晋升门禁）。

## 5. 验证等级
- **组件测试**：通过 — `block-j-role-support.test.mjs`、`reward-handlers.test.mjs`、`command-fun-open-gates.test.mjs`、`new-account-state.test.mjs`、`message-service.test.mjs`、`rank-service.test.mjs`、`gameplay-gateway.test.mjs` 与 `personalization-figure-tcp.test.mjs` 共 62/62 全通过；worktree 跑 `npm test`（669 项：660 通过 / 5 跳过 / 3 项既有 `main@f66653c` 基线失败：`command-registry.test.mjs`、`guide-original-rules.test.mjs`、`time-base.test.mjs`，均与本修复无关）。
- **临时 TCP**：通过 — 新增 `personal-server/test/personalization-figure-tcp.test.mjs`，使用线上 `role_id=1` 同形受损 SQLite 存档验证 `909103` 登录模块 2 剥离 `tid=0` 的 `title_info`/`new_chat_bubble`，真实 TCP 依次完成 17 级角色 `1304` 换头像 `[1,108608,false]`、换头像框 `[2,201408,false]`、装备并卸下称号 `[3,355708,false/true]`、装备并卸下聊天气泡 `[5,400108,false/true]`、`1308` 清红点及重连 `909103` 持久化一致。
- **部署**：合并 `main` 并推送 `origin/main` 后部署至命运一服并校验服务、端口、SQLite 完整性与日志。
- **APK 真机**：待用户重登命运一服后点击头像 → 个性化，验证四个页签正常展示与切换佩戴/卸下。

## 6. 防复发措施
- `game-store.mjs` 在读取与登录模块 2 序列化层强制执行 `sanitizeRoleFigure`，任何写入路径都无法再将 `tid=0` 的 `title_info` 或 `new_chat_bubble` 发给客户端。
- 新增真实临时 TCP 回归 `personalization-figure-tcp.test.mjs` 锁定受损存档自愈、`1304` 四类佩戴/卸下（含 `bubble` 偏移 4000）与 33 级以下非 `309` 放行。
- `command-fun-open-gates.test.mjs` 显式断言 `1304/1308/1309/1310/1315` 不在 `command-gate-rules.json` 误报列表中，同时保留 `1312/1313 -> 1051`。
- 记入 [BUG-MEMORY.md](BUG-MEMORY.md) 与 [README.md](README.md)。

## 7. 未验证项与已知边界
- 客户端真机视觉呈现（动态头像/头像框特效、称号样式与聊天气泡预览）待用户重登验收。
- 限时称号未激活列表（`inactive_title_list`）及通过获取英雄自动解锁对应 `HeroTable.HeadAward` 头像的扩展链路未在本轮改动范围内。
