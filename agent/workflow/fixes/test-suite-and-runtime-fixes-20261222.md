# TS1 回归测试全量修复与 3 处业务根因（单向命令空帧、主线 `lineup=76` 丢圣器、裸时间偏移）

日期：2026-12-22（Asia/Shanghai）。基线：`origin/main@6336772`。

## 现象与触发

拉取 `origin/main@6336772` 后运行 `npm run check:command-dispatch` 与 `fast` 测试套件（792 项）及部分网关测试，检出 10 项 `fast` 失败、1 项审计过期与 5 项慢测失败：
1. `command-dispatch-audit.json` 过期，且 `command-registry.test.mjs` 仍断言旧计数（`serviceRoute: 1383 / multiOwner: 6 / unrouted: 0`）。
2. `block-j-role-gateway.test.mjs`：`39001/304/305/98201` 单向命令（`data: null`）被 `gateway.mjs:2353` 注入空回包帧。
3. `artifact-gateway.test.mjs`：普通主线 `30201`（`Fight.lineup=76`）开战 `201` 时团长 `ability_list` 为空，丢失 `type=1` 阵容装备的圣器。
4. `time-base.test.mjs`：4 个业务文件（`dream-trial-battle.mjs`、`guild-roster-service.mjs`、`minigame-act-service.mjs`、`shop-service.mjs`）存在裸 `10800`/`28800`/`8 * 3600`/`5 * 3600` 偏移常量。
5. 若干旧测试断言未随既有已证修复同步：`guide-original-rules`（`100614400` 家具已支持）、`hook-evidence`/`r1-fail-closed-command-service`（`78201-78203` 已迁至 `hookService`）、`live-batch-five-fixes-20261204`（`5801/5802` 按 `heroInfo.cell_list` 计数）、`reward-quantity-boundaries`（重复英雄转碎片并归一化 `count=1`）、`world-boss-gate-schedule-sync-20261206`/`account-isolation`（UID1 角色 ID 规则）、`benefit-command-decode`（25 项）、`benefit-commerce-gateway`（`87301` 支持单 `cardTid`）、`exploration-act-service-remaining`（单英雄版本自动选中 `4040301`）。

## 根因

1. `gateway.mjs:2353`（FG2）将 `else if (result?.data)` 改为无条件 `else send(seq, result?.data ?? Buffer.alloc(0))`，误向明确返回 `data: null` 的单向命令发空帧。
2. `mission-fight-service.mjs:1074` 传给 `reportBattle` 的普通主线 `encounter` 携带了 `Fight.lineup=76`，导致 `requestedMembers` 选到旧 `type=76` 阵容而非主线 `type=1` 阵容，丢失已装备圣器。
3. 4 个业务服务直接手写 `10800`/`8*3600`/`5*3600` 而未复用 `game/time.mjs` 的 `gameDay`/`gameDayIndex`/`gameWeek`。

## 修复内容与影响范围

- `personal-server/game/gateway.mjs:2353`：改为 `else if (result?.data !== null && result?.data !== undefined) send(seq, result.data);`，保留 `1310`（`Buffer.alloc(0)`）回包同时恢复 `data: null` 单向命令静默。
- `personal-server/game/mission-fight-service.mjs:468,1074`：普通主线 `start()` 显式传 `lineupType: 1`，`reportBattle` 优先使用 `config.lineupType`（不影响爬塔 `lineup=2` 等外部 encounter）。
- `personal-server/game/dream-trial-battle.mjs`、`guild-roster-service.mjs`、`minigame-act-service.mjs`、`shop-service.mjs`：统一改用 `game/time.mjs` 辅助函数及命名常量 `EIGHT_HOURS_SECONDS = 8 * 60 * 60`。
- `personal-server/config/command-dispatch-audit.json`：执行 `npm run audit:command-dispatch` 刷新快照。
- 同步上述 11 份测试文件的过期断言。

## 验证等级

- **组件与临时 TCP**：`npm run check:command-dispatch` 通过；15 份修复及关联测试文件（`command-registry`、`guide-original-rules`、`hook-evidence`、`live-batch-five-fixes-20261204`、`r1-fail-closed-command-service`、`reward-quantity-boundaries`、`time-base`、`world-boss-gate-schedule-sync-20261206`、`account-isolation`、`benefit-command-decode`、`benefit-commerce-gateway`、`block-j-role-gateway`、`exploration-act-service-remaining`、`fashion-figure-sync-20261206`、`artifact-gateway`、`peak-tower-battle`）全部通过。
- **部署**：合入并推送 `origin/main` 后备份上线命运一服，校验服务、五端口与 SQLite。
- **APK 真机**：待用户复测。

## 防复发措施

- `block-j-role-gateway.test.mjs` 与 `fashion-figure-sync-20261206.test.mjs` 同时守护 `data: null` 单向命令不回空帧与 `1310`（`Buffer.alloc(0)`）必回帧。
- `artifact-gateway.test.mjs` 与 `peak-tower-battle.test.mjs` 同时守护普通主线 `type=1` 圣器不丢失与爬塔 `lineup=2` 独立阵容。
- `time-base.test.mjs` 静态扫描禁止在业务代码手写裸日切偏移。
