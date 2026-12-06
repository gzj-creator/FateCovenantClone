# B22：圣装槽位界面未显示（缺功能位 1319）且服务端漏算圣装属性与战力

- **日期**：2026-12-06（Asia/Singapore）
- **编号**：B22
- **状态**：组件与临时 TCP 验证通过；待提交合并 `origin/main` 并部署命运一服（`140.143.142.251`），APK 真机验收待用户确认

## 1. 现象与触发

- **用户反馈**：「圣装招募的圣装是不是没装备？那为什么提升了战力？」「补齐，而且客户端是看圣装槽为空的」。
- **触发路径**：玩家在圣装招募（`601`，`draw_lib=116..121`）抽到团长圣装并通过 `98401` 穿戴后，客户端主界面本地战力上升（客户端 `LeaderEquipAttributeMgr` 实时按已穿戴槽位重算），但：
  1. 团长界面（`RoleInfoShowNode`）圣装 6 槽未展示/显示为空；
  2. 服务端 `1316`（阵容属性）、`803`（编队战力）与 `201`（主线/PvP 真实战斗）完全未接入模块 `175`（`pb_leader_equips_data`）的已穿戴圣装属性，导致客户端显示战力与服务端真实战斗数值脱节。

## 2. 证据路径

- **线上命运一服只读核对**（`140.143.142.251:/data/game/realms/1/data/game.local-only.sqlite`，Role 1）：
  - 模块 `175`（`pb_leader_equips_data`）实际已有 **5 件已穿戴橙色圣装**（槽位 `1:5109018/uid 40`、`2:5110018/uid 46`、`3:5111018/uid 6`、`4:5112018/uid 24`、`6:5114018/uid 16`，背包另存 95 件未穿戴）。
  - 模块 `3`（`res_fun_open_login`）中 `1322`（`TID_FUN_LEADER_EQUIP_DRAW`）与 `1348` 为 `true`，但 **`1319`（`TID_FUN_LEADER_EQUIP`）为 `false`**。
- **客户端 LuaJIT 字节码与表资产**：
  - `analysis/scratchpad/time-temple-20261108/project/9386301199760480000-RoleInfoShowNode.lua.bin`：
    - proto 13（`_ShowOtherEnter`）用 `TID_FUN_LEADER_EQUIP_DRAW (1322)` 控制锻造/分解入口；
    - proto 17（`_ShowDestinyLeaderEquip`）用 `TID_FUN_LEADER_EQUIP (1319)` 控制 `_goEquip`（6 个圣装槽位节点），未开启时直接隐藏 `_goEquip` 且不初始化 `LeaderEquipSlotNode`。
  - `analysis/scratchpad/time-temple-20261108/project/17065416474148446000-LeaderEquipLoginMgr.lua.bin`：
    - `IsOpen()` 校验 `1319`；`LoginFinish` 依据 `1319` 初始化红点或监听 `EVENT_FUNC_OPEN`（并从 `extraDataMap[1319]` 读 `pb_leader_equips_data`）。
  - `personal-server/config/fun-open-rules.json`：`1319` 与 `1322` 共用 `sysSwitch: 175` 与 `asserts: [955132601319]`。
  - `analysis/scratchpad/time-temple-20261108/project/2784264507675836400-LeaderEquipAttributeMgr.lua.bin`：
    - 完整定义 `CollectHeroAttrGlobal` 与 `CollectRoleAttrGlobal` 公式：遍历已穿戴槽位（`slot.equip != null`），有效等级 `min(equip.level || slot.level || 1, Grade[grade].max_level)`，基础属性合计 `Level[type*10000+level].attr + LeaderEquip[tid].attr + StarAttr[tid*1000+star].attr + Intensify[tid*1000+intensify_level].attr` 后乘以 `1 + Intensify.attr_percent / 10000` 并 `Math.floor` 合入全体上阵英雄；`LeaderEquip` 与 `StarAttr` 的 `secondary_attr` 按 `second_attr_effect`（`2=TID_HERO_ATTR` 合入英雄、`1=TID_ROLE_ATTR` 合入团长），忽略仅作评分展示的属性 `108`（`TID_ATTR_RATING`）。
  - `analysis/scratchpad/time-temple-20261108/project/3951265722856091600-LeaderEquip.lua.bin`（proto 4 `GetIntensifyLv`）与 `leader_equip.db.proto.bin`：`pb_leader_equip_intensify` 字段 1 为 `intensify_level`（非 `level`）。

## 3. 根因

1. `feature-service.mjs` 的 `sprintPreview` 启动列表只开放 `[1039, 1322, 1348, 1537]`，遗漏了与 `1322` 共用 `sysSwitch=175`/断言 `955132601319` 的主功能位 `1319`（`TID_FUN_LEADER_EQUIP`），且 `reconcileModel` 也未在 `1322/1348` 已开时同步补齐 `1319`，同时 `gateway.mjs` 的 `extraForOpen` 缺少 `1319 -> 模块 175` 的动态开服附带包。
2. `readLeaderEquipTables()` 仅加载 `['LeaderEquip', 'Grade', 'Type']`，缺少 `Level`（3000 行）、`StarAttr`（576 行）、`Intensify`（1224 行）。
3. `attribute-service.mjs`、`mission-fight-service.mjs` 与 `pre-lineup-power-service.mjs` 均未接入 `LeaderEquip` 属性收集与缓存键失效。
4. `leader-equip-service.mjs` 穿戴未同步 `equip.level = min(slot.level, grade.max_level)`，`leader-equip-develop-service.mjs` 槽位升级未同步 `slot.equip.level`，且 `98405` 强化误写 `.level` 未写实际 proto3 字段 `intensify_info.intensify_level`。

## 4. 修复范围

- `personal-server/config/hero-tables.mjs`：`readLeaderEquipTables()` 完整加载 6 张表 `LeaderEquip/Grade/Type/Level/StarAttr/Intensify`。
- `personal-server/game/leader-equip-rules.mjs`（新增）：按 `LeaderEquipAttributeMgr.lua.bin` 1:1 实现 `leaderEquipModuleBytes`、`readLeaderEquipsData`、`effectiveLeaderEquipLevel`、`collectLeaderEquipAttributes`（过滤仅展示属性 `108`，按 `second_attr_effect` 分流英雄与团长属性，忽略未穿戴背包圣装）。
- `personal-server/game/leader-equip-service.mjs`：`98401` 穿戴时同步 `equip.level = min(slot.level, grade.max_level)`，换下回背包时重置为 `1`。
- `personal-server/game/leader-equip-develop-service.mjs`：接收共享 `tables`，`98402` 槽位升级同步更新 `slot.equip.level`，`98405` 强化同时写权威 proto3 字段 `intensify_info.intensify_level`。
- `personal-server/game/attribute-service.mjs`：`assembleHeroAttributes` 合并 `global:leader-equip`、`assembleLineup` 合并 `leaderEquips.captainAttrs` 并在 `lineupAttributeStateKey` 纳入 `leaderEquipState`（模块 175 字节快照）。
- `personal-server/game/mission-fight-service.mjs`、`personal-server/game/pre-lineup-power-service.mjs`：将 `leaderEquipHeroAttrs` 与 `captainAttrs` 贯通至 `201` 真实战斗与 `803` 编队战力重算。
- `personal-server/game/feature-service.mjs`：`sprintPreview` 与 `reconcileModel` 同步开放 `1319`（`TID_FUN_LEADER_EQUIP`，尊重 `force_close` 覆盖）。
- `personal-server/game/gateway.mjs`：`extraForOpen(1319)` 返回模块 `175` 载荷，并向 `createLeaderEquipDevelopService` 传入已加载的 `leaderEquipTables`。
- `personal-server/test/leader-equip-attributes-and-open.test.mjs`（新增）：覆盖 6 表加载、1:1 属性公式与未穿戴隔离、穿戴/升级联动 `1316`/`803`、`1319` 自动补齐及完整临时 TCP `909103 → 1316 → 98401 → 1316 → 201 → 重登 909103` 验证。

## 5. 验证等级

- **组件与临时 TCP 测试（已通过）**：
  - 新增 `leader-equip-attributes-and-open.test.mjs` 5/5 通过（含完整临时 TCP 登录、穿戴、重算、201 真实战报 `max_hp` 一致性与重登模块 `3`/`175` 验证）。
  - 定向联合套件（`leader-equip-attributes-and-open`、`leader-equip-service`、`attribute-service`、`hero-attribute-fidelity`、`pre-lineup-power-service`、`artifact-combat`、`battle-turn-order-and-instant-tianji`、`recruit-service`）：87/87 通过。
  - 关联回归（`feature-overrides`、`feature-rules`、`mission-fight-service`、`battle-core-gateway`、`hero-develop-gateway`）：全部通过；`gameplay-gateway.test.mjs` 的 `leader equipment wear equips gear through the gateway and persists it` 通过（注：`origin/main@bcfd729` 基线中存在 2 条与本修复无关的既有失败 `block-j-role-gateway.test.mjs:153` 与 `gameplay-gateway.test.mjs:258`）。
- **部署与远端冒烟（本轮提交合入 `origin/main` 后执行）**：
  - 将在线上命运一服执行备份、部署、Role 1 只读冒烟校验（验证 5 件已穿戴圣装属性、战力增幅与 `1319` 开启）、重启及五端口/SQLite 完整性校验。
- **APK 真机验收（待用户确认）**：
  - 本轮不操作 APK/设备；部署上线后请用户重登客户端确认团长界面 6 个圣装槽位已正常显示 5 件已穿戴圣装且战斗血量/攻击与面板一致。

## 6. 防复发措施

1. 新增 `personal-server/test/leader-equip-attributes-and-open.test.mjs` 锁死 6 张 `LeaderEquipTable` 完整性、`LeaderEquipAttributeMgr` 1:1 公式（含强化百分比向下取整、忽略 108 展示评分、英雄/团长副属性分流、未穿戴不生效）、`1319` 自动补齐以及临时 TCP 穿戴→`1316`→`201`→重登模块 `3`/`175` 全链。
2. `BUG-MEMORY.md` 登记规则：`TID_FUN_LEADER_EQUIP (1319)` 与 `TID_FUN_LEADER_EQUIP_DRAW (1322)` 不可拆分开放；`pb_leader_equip_intensify` 强化等级字段名为 `intensify_level`；所有全局团长养成（圣器/圣装）改动必须同步接入 `1316` 缓存键、`803` 与 `201`。

## 7. 未验证项与边界

- 圣装的分解（`98404`）、升星（`98403`）、强化（`98405`）与槽位升级（`98402`）交互及团长界面 UI 渲染待用户在真机/模拟器重登实测。
- 未直接修改线上数据库角色记录；Role 1 的 `1319` 功能位在下次登录经 `reconcileModel` 自动补齐并随 `909103` 模块 `3`/`175` 下发。
