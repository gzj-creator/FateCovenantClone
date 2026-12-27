# SKR1 — 皮肤活动按开服天数轮换开放与购买链路闭合（2026-12-27）

## 现象与触发
- 用户反馈：之前老服跑了几十天几乎只有“皮肤商店（10 款）”一种皮肤获取方式，大量原游戏皮肤活动未开放。
- 涉及模块/活动：
  - 皮肤团购 `GroupBuyAct`（`func=135`，命令 `100601/100602`，`RechargeTable type=107` 覆盖 33 款皮肤）
  - 夏日购皮肤 `BuySkinAct`（`175001`，命令 `104001`，`RechargeTable type=120` 覆盖 11 款皮肤）
  - 累充皮肤活动 `AccRechargeAct`（`ActFrame type=106`：`106018/106019/106020/106021/106033`，覆盖 5 款皮肤）

## 证据路径
- `docs/gameplay-operations/rules/tables/SkinTable.json`（共 103 款皮肤）、`RechargeTable.json`（360 条皮肤礼包覆盖 86 款皮肤）、`ActivityTable.json`（`time_type=1` 395 期中 389 期 `world_time` 为 2024–2025 已过期日期）、`GroupBuyActTable.json`（`v13` 含全部 33 款皮肤、`v9` 含 11 款皮肤及 6 档星钻团购 + 5 档人数奖）。
- `personal-server/game/group-buy-act-service.mjs`（`selectActivity` 仅筛选 `groupGifts(version).length > 0`，导致 `v10..v14` 33 款直购皮肤版本全部被忽略，且未优先读取 `calendar.occurrenceFor`）。
- `personal-server/game/acc-recharge-service.mjs`（未把显式轮换期次纳入 `synchronizeLogin` 与 `rechargeRangeTotal` 窗口）。
- `personal-server/game/activity-calendar.mjs`（`isScheduledActivity` / `configuredWindows` 对显式轮换期次仍套用过期的 `server_mini_open_limited/server_max_open_limited`）。

## 根因
1. 正式排期保留原表 `world_time`（2024–2025）且 `135013` 带有 2026-06~08 的 `server_mini/max_open_limited`，导致新服开服后皮肤类活动全部关闭。
2. `group-buy-act-service.mjs` 在 `schedule` 模式下用 `groupGifts(act.version).length > 0` 过滤候选，误排除了 `135013`（v13，33 款皮肤，`groupGifts=0`），且读取窗口时未优先取 `calendar.occurrenceFor(actId, at)`。
3. `acc-recharge-service.mjs` 未从 `calendar.explicitOccurrences` 收集运行中的 `ACT_TYPE=106` 活动，且 `rechargeRangeTotal` / `synchronizeLogin` 仅调用 `activityWindow(...)` 而忽略 `calendar.occurrenceFor`。

## 修复范围
- `personal-server/config/activity-calendar-config.mjs`：新增可选布尔配置 `skinActivityRotation`（未配置时不注入键以兼容既有配置校验测试）。
- `personal-server/config/activity-explicit-occurrences.mjs`：新增 `resolveSkinRotationOccurrences`，按开服业务日循环生成显式期次（带 `bypassServerLimits: true`）：
  - `135013`（v13，33 款皮肤，每 30 天第 1–25 天）+ `135009`（v9，11 款含 6 档星钻与拼团人数奖，每 30 天第 26–30 天）；
  - `175001`（v1，11 款皮肤，每 65 天一轮，保留第 1/3/17/31/45 天解锁节奏）；
  - `106018/106019/106020/106021/106033`（5 款累充皮肤，按 16/14/14/18/5 天共 67 天顺序轮换）。
- `personal-server/game/activity-calendar.mjs`：对带 `bypassServerLimits: true` 的显式期次跳过原表过期开服日期上下限检查。
- `personal-server/game/gateway.mjs` & `personal-server/local-server.mjs`：透传 `skinActivityRotation` 并在启用时追加 `resolveSkinRotationOccurrences`。
- `personal-server/game/group-buy-act-service.mjs`：`schedule` 模式按 `versionGiftIds(act).length > 0` 筛选，窗口优先取 `calendar.occurrenceFor(act.actId, at)`。
- `personal-server/game/acc-recharge-service.mjs`：`synchronizeLogin` 纳入 `calendar.explicitOccurrences` 中运行中的 `ACT_TYPE=106` 活动，登录窗口与累充统计均优先取 `calendar.occurrenceFor(actId, at)`。
- `personal-server/test/skin-rotation-and-purchase.test.mjs`：新增轮换排期与端到端购买（`135013` 现金、`135009` 星钻 `16005`、`type=109` 直购皮肤）测试。

## 验证等级
- 组件与集成测试通过：
  - `check:command-dispatch`（1407 命令，`unrouted=0`）
  - 专项测试 `skin-rotation-and-purchase` / `group-buy` / `buy-skin` / `acc-recharge` / `activity-calendar`：**62/62 pass, 0 fail**
  - 全量 `fast` 套件（142 文件）：**tests=819, pass=812, fail=0, skipped=7**
- 部署验证：待合并 `main` 后部署至命运一服并启用 `/data/game/realms/1/release/config/activity-calendar.json` 的 `"skinActivityRotation": true`。
- 未验证项：APK 真机界面验收待用户重登确认。

## 防复发措施
- 任何支持显式轮换期次的活动服务（如 `GroupBuyAct`、`AccRechargeAct`、`BuySkinAct`）计算窗口和有效时间范围时必须优先使用 `calendar.occurrenceFor(actId, at)`，禁止绕过 `calendar` 直接只调 `activityWindow(...)`。
- `GroupBuyAct` 在 `schedule` 模式下不得仅按 `is_group_gift`（`groupGifts.length > 0`）过滤版本，否则会永久屏蔽 `v10..v14` 的 33 款直购狂欢皮肤版本。
- `skin-rotation-and-purchase.test.mjs` 钉住开服第 1/26/31/66 天轮换窗口及 `135013`/`135009`/`type=109` 实际发皮到模块 `65`。
