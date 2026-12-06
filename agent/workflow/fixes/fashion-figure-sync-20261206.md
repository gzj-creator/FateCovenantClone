# FG2：团长装扮穿戴提示“形象不存在”与领取头像框/气泡等个性化物品未同步

- 编号：`FG2`
- 日期：2026-12-06（UTC+8）
- 目标服务器：`ubuntu@140.143.142.251:/data/game/realms/1/release`（`fate-covenant-realm-1@data-game.service`）

## 现象与触发

1. 激活并穿戴团长装扮（如 `Fashion 2`，`male_style = 400013`）后，在形象界面切换穿戴时提示“形象不存在”（`RoleErr.ROLE_STYLE_NOT_EXIST` / `420`）。
2. 领取累充宝藏的头像框（如 `CityBuild 1003` 奖励 `201408`）后，打开个性化界面看不到刚领取的头像框，甚至已有个性化条目也暂时消失。

## 证据路径

- 客户端 Lua 字节码：
  - `analysis/scratchpad/time-temple-20261108/project/17674965087217110000-RoleFigureMgr.lua.bin`（proto 26 `ReqSetStyle`）：对在 `RoleTable.FigureHeadValueIndex().style[styleId]` 中有对应头像的形象（如 `400013 → 108608`），会校验 `BitBlock(RoleMgr.GetFigureHave().stable_head_info):Get(StableHeadTidToIdx(108608))`，未置位直接本地报错 `RoleErr.ROLE_STYLE_NOT_EXIST`；通过后发送 `1310 req_set_figure_style`。
  - `analysis/scratchpad/time-temple-20261108/project/13847256311257592000-RoleFigureRes.lua.bin`（proto 1 `ResChange`）：收到任何 `res_type=8`（头像/头像框/称号/气泡）的 `pb_res_change` 时，直接执行 `RoleMgr.SetFigureHave(Codec.DecodePB("pb_figure_have_info", change.new_bin))`。
- 服务端代码：
  - `personal-server/game/resources.mjs`：`case 'figure'` 未填写 `changeExtra.new_bin`，导致客户端用空 `new_bin` 覆盖整个内存 `figure_have_info`，刚领的头像框不仅不显示，还会把已有个性化列表清空。
  - `personal-server/game/benefit-commerce-service.mjs`：`82602/82603` 激活/穿戴团长装扮时未将 `FashionTable.Fashion` 对应的 `active_head` / `FigureHead.style` 位写入 `stable_head_info`，也未在 `82602` 回包里附带 `pb_figure_have_info` `new_bin`。
  - `personal-server/game/role-service.mjs`：`1310 setFigureStyle` 仅校验 `Hero.has(style) || FigureHead.get(style)`，拒绝所有 `Fashion` 形象 ID（如 `400013`）与 `FigureHead.style` / `Skin` ID，且返回 `data: null`。
  - `personal-server/game/gateway.mjs`：`roleService` 分支 `else if (result?.data) send(...)` 对 `data: null` 静默不回 S2C 帧，导致 `1310` 客户端请求挂起。

## 修复内容与影响范围

- `personal-server/game/resources.mjs`：新增 `packFigureHaveInfo(figureHaveInfo, codec)`，`grantResources` 发放 `kind === 'figure'`（头像/头像框/称号/气泡）时一律在 `pb_res_change.new_bin` 返回完整 `pb_figure_have_info`。
- `personal-server/game/benefit-commerce-service.mjs`：新增 `unlockFashionFigureHeads` 与启动幂等修复 `repairFashionFigureHeads`；`82602`/`82603` 同步解锁对应 `FigureHead` 位（`active_head` 及 `male_style/female_style/advance_style` 匹配行），并在 `82602` 返回带 `new_bin` 的资源变更。
- `personal-server/game/role-service.mjs`：`1310 setFigureStyle` 通过 `isConfiguredStyle` 放行 `Hero`、`FigureHead`（`tid` 与 `.style`）、`Fashion`（`male_style/female_style/advance_style`）及 `Skin` 形象，并返回 `Buffer.alloc(0)`。
- `personal-server/game/gateway.mjs`：启动时调用 `benefitCommerce.repairFashionFigureHeads`；`roleService` 分支改为 `else send(seq, result?.data ?? Buffer.alloc(0))`。

## 验证等级

- **组件与临时 TCP 测试**：`personal-server/test/vip-city-and-stamina-stat.test.mjs`、`block-j-role-support.test.mjs`、`wallet-service.test.mjs` 共 **43/43 通过**，`npm run check:command-dispatch` 通过（`unrouted=0`）。
- **远端部署**：
  - 部署前一致备份 `/data/game/backups/pre-fashion-figure-20261206/game.sqlite`（`2,203,648` 字节，`PRAGMA quick_check: ok`）。
  - 上传 `resources.mjs`、`benefit-commerce-service.mjs`、`role-service.mjs`、`command-dispatch-audit.json` 并原位更新远端 `gateway.mjs`，重启 `fate-covenant-realm-1@data-game.service`（`MainPID=113584`，5 端口正常监听）。
  - 启动日志确认角色 1 自动补齐 `fashion_figure_heads_repaired: unlocked=[113308, 108608]`，`stable_frame_info="RAI="` 已含 `201408`。
- **APK 真机验收**：待用户重新登录实测团长装扮穿戴及个性化头像框显示。

## 防复发措施

- `personal-server/test/vip-city-and-stamina-stat.test.mjs` 固定断言：
  1. `82602` 激活 Fashion 2 返回含 `108608` bit 86 的 `pb_figure_have_info` `new_bin`；
  2. `1310` 设置形象 `400013` 立即返回 S2C 应答（不超时、不报 `420`）并持久化；
  3. `82701` 领取 `1003`（头像框 `201408`）返回的 `new_bin` 解出 `pb_figure_have_info` 含 bit 14，且同连接 `1304` 立即可穿戴。
- 同步登记到 `agent/workflow/fixes/README.md` 与 `agent/workflow/fixes/BUG-MEMORY.md`。
