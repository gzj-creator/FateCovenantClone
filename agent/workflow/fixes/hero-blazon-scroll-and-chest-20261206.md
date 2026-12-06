# HBZ1：星魂宝匣开启配置出错与星魂卷轴全系统排查修复（2026-12-06）

## 现象与触发

- **用户反馈**：星魂宝匣开启显示配置出错了，排查整个星魂卷轴系统是否功能都是对的。
- **线上真实请求**（命运一服 `/data/game/realms/1/data/events.jsonl`）：
  - `2026-12-06T10:54:23.927Z`、`type=92201`、`seq=7`、`payloadHead="EAEIAw=="`（`pb_hero_blazon_draw_req { draw_type: 3, times: 1, is_open_replace: false }`）→ `errCode=5`：`HeroBlazonDraw libs 3201-3204 resolve to empty DrawTable groups`。
  - `2026-12-06T10:54:45.766Z`、`type=92201`、`seq=13`、`payloadHead="EAEIAw=="` → 同报错。

## 证据路径

- 服务端事件日志：`/data/game/realms/1/data/events.jsonl`
- 线上库（只读核对）：`/data/game/realms/1/data/game.local-only.sqlite`（角色 1 模块 `152`、`182`、`525` 均为空缓冲）
- 客户端 Lua 与表资产：
  - `analysis/scratchpad/helpupact-20261107/64_lua_general.bundle` → `HelpTable.data.lua`（`ProbabilityPreviewType[11711..11714]` + `ProbabilityItems`，各 53 项、总概率 `10000`）
  - `personal-server/assets/tables/HeroBlazonDrawTable.data.lua.json.gz`（`Const` + `HeroBlazonDraw[1..4]`）
  - `personal-server/assets/tables/HeroBlazonTable.data.json.gz`（`Skill` 88 行 = 8 个技能 × `0..10` 星，`BondAttr` 3200 行，`BondGroup` 128 行，`BondItemNeed` 492 行）
  - `analysis/scratchpad/command-closure-46-20261115/hero/HeroBlazonSkillUtil.prototypes.json`（`p14` 常量 `100`，`p0`/`p1`/`p6` 为 `floor(tid/100)` / `tid%100` / `source*100+star`）
  - `analysis/scratchpad/time-temple-20261108/project/5066668195324765000-HeroBlazonDrawMgr.lua.bin` 与 `359452937248540700-HeroDrawBlazonForm.lua.bin`
  - `personal-server/test/fixtures/ModuleTable.data.lua.json`（模块 `152=HeroBlazonMgr`、`182=CampHaloMgr`、`525=HeroBlazonDrawMgr`）
  - `docs/gameplay-operations/rules/tables/ShopTable.json`（`ItemQuickBuy[397002/398002]`）

## 根因

1. **星魂宝匣 `92201` 写死拒绝**：`personal-server/game/draw-activity-families.mjs:466` 因客户端剥离了 `DrawTable.Group[3201..3204]` 而直接 `fail(5)`，未读取客户端 `HeroDrawBlazonForm` 实际使用的 `HelpTable.ProbabilityPreviewType[11711..11714]` 53 项全量概率池，也未持久化登录模块 `525`（`pb_hero_blazon_draw`）。
2. **星魂技能 `SKILL_INDEX_SCALE` 错写为 `10`**：`personal-server/config/hero-blazon-tables.mjs:37` 将 `SKILL_INDEX_SCALE` 写为 `10`（客户端 `HeroBlazonSkillUtil` 为 `100`），导致 10 星技能 `1110/1210/.../4210` 被错误算成 `star=0` 并切到错误的 `source`。
3. **星魂技能 `88955` 无法从空列表激活 1 星**：`HeroBlazonTable.Skill` 中 `star=0`（如 `1100`）是未激活占位行，客户端首次激活直接发 1 星 `1101`；`hero-blazon-service.mjs:124` 要求 `skill_list` 先存在 `1100`，同时 `star=0` 又被禁止激活，导致 8 个星魂技能全部无法激活（必报 code 5）。
4. **星魂羁绊 `88957` 未同步 `max_chart`**：`bondUp` 更新 `bond_list` 后未更新 `pb_hero_blazon.max_chart`。

## 修复内容与影响范围

- `personal-server/config/hero-blazon-draw-pools.json`：从 `HelpTable.data.lua` 提取并固化 4 个星魂宝匣（`1..4` 对应 `11711..11714`）全部 53 种星魂道具（21 橙 `quality=50` + 22 紫 + 10 蓝）与精确万分比概率。
- `personal-server/game/draw-activity-families.mjs`：实现 `92201`（`pb_hero_blazon_draw_req` → `pb_hero_blazon_draw_rsp`），校验 `draw_type`/`times`/`can_more_draw`/`max_daily_draw`、按东八区 05:00 跨日清零 `daily_draw_times`/`daily_replace_times`、支持 `is_open_replace` 按 `ShopTable.ItemQuickBuy` 补足差额、执行 `positive_guarantee` 橙色保底、经 `grantResources(..., { codec })` 发奖并写回模块 `525`（`pb_hero_blazon_draw`）。
- `personal-server/config/hero-blazon-tables.mjs`：将 `SKILL_INDEX_SCALE` 修正为 `100`（8 个技能 × `0..10` 星）。
- `personal-server/game/hero-blazon-service.mjs`：`88955` 支持从空 `skill_list` 直接激活 1 星（`1101..4201`）并连续升至 10 星（`1110..4210`），同源技能在 `skill_list` 中更新为最新星级；`88957` 同步更新 `max_chart`。
- `personal-server/test/hero-blazon-service.test.mjs` 与新增 `personal-server/test/hero-blazon-draw-and-scroll.test.mjs`：覆盖 `92201` 真实线上包 `EAEIAw==`、保底、替代消耗、跨日重置、`88955` 空列表 1→10 星、以及真实 TCP `909103→7000(1247)→92201→88957→88955→重登模块 152/525`。

## 验证等级

- **组件测试**：`hero-blazon-draw-and-scroll.test.mjs`、`hero-blazon-service.test.mjs`、`camp-halo-service.test.mjs`、`r1-group-a-evidence.test.mjs` 合计 33/33 通过。
- **临时 TCP**：已通过真实网关 `909103 → 7000([1247]) → 92201 → 88957 → 88955 → 重登 909103`（核验模块 `152` 与 `525`）。
- **部署**：合入 `origin/main` 后部署至命运一服并执行远端冒烟、重启、五端口与 SQLite `integrity_check` 验证。
- **APK 真机**：待用户在隔离客户端中实测星魂宝匣开启、羁绊升星与技能激活。

## 防复发措施

- `hero-blazon-draw-and-scroll.test.mjs` 锁定线上真实抓包 `EAEIAw==`、`positive_guarantee` 触发与清零、`is_open_replace` 扣费、跨日重置、`88955` 从空列表 1→10 星及真实 TCP 重登模块 `152/525` 持久化。

## 未验证项与已知边界

- `88951`（已废弃格子镶嵌）、`88953`（本版客户端天赋产额恒为 0）、`88956`（全客户端无发送者）仍按 R1 维持 fail-closed。
- 星魂卷轴羁绊/技能与阵营光环（模块 `152`/`182`）当前完成权威养成与登录持久化，尚未接入服务端战斗/战力属性投影。
- `counter_guarantee`（如 `[20,3]`）字段已保留在 `pb_hero_blazon_guarantee` 中，具体反保底算法原服未取证，暂仅执行已证的 `positive_guarantee` 橙色保底。
