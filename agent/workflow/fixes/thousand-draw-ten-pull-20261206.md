# TD1 — 千抽好礼（104501/104502）十连抽仅返 1 卡、阵营互相覆盖且未同步模块 551

更新时间：2026-12-06（Asia/Shanghai）。分支：`fix/thousand-draw-20261206`。

## 1. 现象与触发
- **用户反馈**：2026-12-06 16:35 用户在命运一服反馈“千抽好礼活动有问题，十连抽的有问题”。
- **真实请求与线上只读核对（`/data/game/realms/1/data/events.jsonl` 与 `/data/game/realms/1/data/game.local-only.sqlite`）**：
  - 时间：`2026-12-06T08:34:33.324Z`、`08:34:36.914Z`、`08:34:40.892Z`（北京时间 `16:34:33`–`16:34:40`）
  - 命令：`type: 104501`（`ThousandDrawCmd.req_thousand_draw`），`seq: 66 / 67 / 69`，回包仅 `20 / 20 / 28` 字节。
  - 线上数据库 `role_id = 1` 现状：
    - `draw_activity_state`：`module='thousand_draw', version=1` 仅存 `{"pending":{"1":[[1030401,1],[1030401,1]]},"drawTimes":2}`；`version=2` 仅存 `{"pending":{"2":[[2020201,1]]},"drawTimes":1}`；未发生 `104502` 领取。
    - `login_modules` 模块 `551` 为空字节（`[]`）；`peak_tower_state.layer = 19`（首轮领奖门槛为 `40` 层）。

## 2. 证据路径
- 线上事件日志与只读数据库：`/data/game/realms/1/data/events.jsonl`、`/data/game/realms/1/data/game.local-only.sqlite`
- 静态配置与模块映射：
  - `personal-server/assets/tables/ThousandDrawTable.data.lua.json.gz`：
    - `Const[1]`：`max_round = 25, recommend = 4`
    - `thousandDraw`（100 行）：4 个阵营（`1=圣堂, 2=元素, 3=古域, 4=极夜`）× 25 轮，`tid = camp * 1000 + round`（`1001..4025`），每行 `total_times = 10`、`tower_layer = 40..2300`；`one_draw_lib`（`Group 1..16`，SSR，`[one_random_min_times..one_random_max_times] = 1..1`）、`two_draw_lib`（`Group 17..20`，SR，`[two_random_min_times..two_random_max_times]`）、`three_draw_lib`（`Group 21`，R，补足至 10 张）。
  - `analysis/tmp/item-block-tables/ModuleTable.json.gz`：`Module[551]` = `千抽豪礼`（`e_dir = project/thousand_draw`），对应 `FunOpen 1531`（`sysSwitch = 551`）。
- 客户端 LuaJIT 字节码：
  - `3806732621737670000-ThousandDrawMgr.lua.bin`：
    - `LoginParse`（proto 0）：从模块 `551` 直接 `Codec.DecodePB("pb_thousand_draw_role_info", data)`。
    - `CAMP_TYPE_LIST`（proto 22）：4 个阵营 `{ TID_CAMP_DARK(4), TID_CAMP_WIND(3), TID_CAMP_FIRE(2), TID_CAMP_LIGHT(1) }`。
    - `GetRoundCfg(camp)`（proto 9）：`camp * 1000 + roleData.round`。
    - `IsCanDraw()`（proto 11）：`#roleData.type_info_list < 4`；`IsTowerLayerEnough()`（proto 12）：`PeakTowerMgr.GetTowerLayer() >= cfg.tower_layer`；`IsDrawOver()`（proto 7）：`roleData.round > CONST.max_round`。
    - `ReqDrawCampHero` / `ReqGetCampHeroAward`（proto 14/15/17/18）：`pb_response_thousand_draw.role_info` 与 `pb_response_thousand_award.role_info` 直接整包替换客户端 `roleData`。
  - `12349711207037622000-ThousandDrawItemNode.lua.bin`（proto 4/5/6/12）：
    - `_GetSSRCardHero` 从 `award_list` 查首个品质为 `TID_QA_GOLD` 的英雄展示阵营立绘；
    - `_OnClickDraw` 回包后打开 `ThousandDrawResultForm` 展示 10 连结果；`_OnClickGet` 要求全部 4 阵营抽完且爬塔层数达标才发 `104502`。
  - `14713871324016232000-ThousandDrawResultForm.lua.bin`（proto 8/10）：按 `award_list`（最多 10 张）逐张播放十连卡片动画。

## 3. 根因
`personal-server/game/draw-activity-families.mjs` 原实现存在六处与原版契约的偏差：
1. **单次仅抽 1 张且误把稀有度列当阵营列**：`104501` 误按 `type === 1 ? one_draw_lib : type === 2 ? two_draw_lib : three_draw_lib` 仅抽 1 张卡，导致阵营 1 仅出 1 张 SSR、阵营 2 仅出 1 张 SR（无 SSR 导致卡面立绘查询返回 0）、阵营 3 仅出 1 张 R，完全不是 10 连抽。
2. **禁止阵营 4（极夜）**：`intOf(input.type, ..., { max: 3 })` 将第 4 阵营 `type = 4` 直接拒为参数错。
3. **按阵营拆表存储导致互相覆盖**：以 `version = type` 分行存储，导致每次 `104501` 返回的 `role_info.type_info_list` 只含当前单个阵营，客户端 `InitData(rsp.role_info)` 立即清掉其他已抽阵营；且未拦截同轮重复抽取同一阵营，导致重复点阵营 1 时往 `pending` 累加卡片。
4. **`pairs(group.lib_range)` 截断三元组**：`pairs()` 只保留 `[entry[0], entry[1]]`，丢弃了 `lib_range` 的数量位 `entry[2]`。
5. **`104502` 缺少四阵营全抽、勇士之塔层数与轮次推进逻辑**：未校验 4 阵营均已抽取及 `PeakTower.layer >= row.tower_layer`，未在领奖后推进 `round + 1` 并清空全 4 阵营 `pending`，且调用 `grantResources` 未透传 `{ codec }`。
6. **未同步登录模块 `551`**：既未在 `104501/104502` 事务中写回模块 `551`，也未在 `gateway.mjs` `909103` 登录中投影模块 `551`，导致重登后进度丢失。

## 4. 修复内容与影响范围
- `personal-server/game/draw-activity-families.mjs`：
  - 千抽改为单角色统一权威状态（`draw_activity_state` `module='thousand_draw', version=0`），自然隔离旧版残缺的 `version=1/2` 单卡脏行；支持全部 4 个阵营（`1..4`）。
  - `104501` 按 `tid = type * 1000 + round` 读取 `ThousandDrawTable.thousandDraw`，按 `one_draw_lib`（`[one_random_min_times..one_random_max_times]`）、`two_draw_lib`（`[two_random_min_times..two_random_max_times]`）与 `three_draw_lib`（补齐至 `total_times = 10`）生成完整 10 张卡并洗牌，拒绝同轮重复抽同一阵营及 `round > max_round`；返回含全部已抽阵营的完整 `pb_thousand_draw_role_info` 并同事务写回模块 `551`。
  - `104502` 校验 `round <= max_round`、4 阵营均已抽完、勇士之塔 `layer >= row.tower_layer`，经 `grantResources(model, awards, tables, { codec })` 发放 10 卡（自动处理重复英雄转碎片），推进 `round = round + 1`、清空全 4 阵营 `pending` 并写回模块 `551`。
- `personal-server/game/draw-activity-service.mjs`：新增 `THOUSAND_DRAW_LOGIN_MODULE_ID = 551`、`peakTowerLayer` 注入与 `thousandDrawLoginPayload(roleId)`。
- `personal-server/game/gateway.mjs`：向 `createDrawActivityService` 注入 `peakTowerLayer: roleId => peakTower.state(roleId).layer`，并在 `909103` 登录同步投影模块 `551`；按规则运行 `npm run audit:command-dispatch` 刷新 `personal-server/config/command-dispatch-audit.json` 网关指纹。
- `personal-server/test/draw-activity-service.test.mjs`、`personal-server/test/gameplay-gateway.test.mjs`：新增单元与真实临时 TCP 回归。

## 5. 验证等级
- **组件测试**：通过 — `draw-activity-service.test.mjs` + `recruit-service.test.mjs` + `recruit-pool-restrictions.test.mjs` 共 57/57 通过（覆盖旧 `version=1` 脏行隔离、4 阵营 10 连抽、重复抽拒 `310`、未抽满 4 阵营与爬塔层数不足拒 `311`、达标领奖推进至第 2 轮、模块 `551` 持久化、`round=26` 关停）。
- **临时 TCP**：通过 — `gameplay-gateway.test.mjs` 定向回归 3/3 通过，端到端覆盖 `909103` 模块 `551` → 4 阵营 `104501` → 重登 `909103` 恢复 4 阵营 10 卡 → 爬塔不足拒 `104502` → 达 40 层领 `104502` 进第 2 轮并重登一致。
- **网关派发审计**：通过 — `npm run check:command-dispatch`（`total=1407, serviceRoute=1381, gatewayRoute=18, multiOwner=8, unrouted=0`）。
- **部署**：合入 `origin/main` 后部署至命运一服并完成隔离备份副本冒烟、重启与健康检查。
- **APK 真机**：待用户重登客户端，验证 4 阵营十连抽、十连展示界面、重登保留及达 40 层后领奖进入第 2 轮。

## 6. 防复发措施
- 单元与临时 TCP 测试锁定：4 阵营（含 `type=4`）均返回 10 张卡、`type_info_list` 累积不互相覆盖、同轮重复抽拒 `310`、未满 4 阵营与爬塔未达 `tower_layer` 拒 `311`、领奖后 `round+1` 并清空 4 阵营 `pending`、登录模块 `551` 持久化与 `round>25` 完结拦截。
- 记入 [BUG-MEMORY.md](BUG-MEMORY.md) 与 [README.md](README.md)。

## 7. 未验证项与已知边界
- 客户端真机十连抽卡片翻转动画、阵营立绘渲染、红点与达 40 层领奖表现待用户实机重登确认。
- 线上角色 1 此前在旧版中产生的残缺单卡 `version=1/2` 行未发生领奖，新版以 `version=0` 从第 1 轮干净起算。
