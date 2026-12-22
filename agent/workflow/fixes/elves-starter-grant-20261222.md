# EL1 引导领取精灵球球（`100120`）后上阵背包为空（`FunOpen 1297` 缺少初始精灵发放）

日期：2026-12-22（Asia/Shanghai）。基线：`origin/main@c14e0e1`。

## 现象与触发

- 用户反馈（命运一服角色 `100001`，开服第 25 天）：引导领取精灵球球后，进入上阵背包里看不到球球。

## 证据路径

- 只读数据库 `/data/game/realms/1/data/game.local-only.sqlite`：
  - `role_id = 100001` 的 `login_modules[538]`（`pb_elves_develop`）为 `0` 字节空包，且已开放 `FunOpen 1297`（`sysSwitch = 538`，条件 `server_day >= 22`）。
- 静态配置与引导表：
  - `docs/gameplay-operations/appendices/guide-processes-and-steps.md:691,693`：引导流程 `351` 在 `351002`（`GuideElvesDisplayStep`，参数 `100120`）展示初始精灵球球，随后 `351004`（`GuideFunOpenStep`，参数 `1297`）开放精灵系统，并引导 `351005–351009` 进入上阵界面装备。
  - `ItemTable[100120]`：`tid: 100120`、`type: 191`（`Elves`）、`quality: 30`、`icon: Icon_Elves_xiaoboqi.png`。

## 根因

`gateway.mjs` 与 `elves-service.mjs` 未实现对应 `FunOpen 1297`（`ELVES_FEATURE_ID = 1297`）的初始精灵发放（类似 `PET_FEATURE_ID = 1209` 的 `petService.ensureStarterPet`），导致 `1297` 开放时 `extraForOpen(1297)` 返回空且登录模块 `538` 保持空包，引导展示完球球后上阵背包无数据。

## 修复内容与影响范围

- `personal-server/game/elves-service.mjs`：导出 `ELVES_FEATURE_ID = 1297` 与 `ELVES_STARTER_TID = 100120`，新增幂等方法 `ensureStarterElf(model, db)`（经 `reward_claims` `elves_starter_grant:100120` 防重，将 `100120` 写入模块 `538` `pb_elves_develop` 并返回序列化字节）。
- `personal-server/game/gateway.mjs`：在 `features.extraForOpen` 接入 `ELVES_FEATURE_ID`，并在登录 `reconcileModel` 后若 `openIds.has(ELVES_FEATURE_ID)` 自动调用 `elvesService.ensureStarterElf(model, db)`（同时覆盖存量已解锁角色如 `100001` 与后续新解锁角色）。
- `personal-server/config/command-dispatch-audit.json`：随 `gateway.mjs` 改动刷新快照。
- `personal-server/test/pet-elves-live-sync.test.mjs`：新增 `EL1` 回归测试，验证 `ensureStarterElf` 写入 `100120` 到模块 `538` 及二次调用幂等不重复。

## 验证等级

- **组件**：`pet-elves-live-sync.test.mjs`、`command-registry.test.mjs` 与 `npm run check:command-dispatch` 通过。
- **部署**：推送 `origin/main` 后备份并上线命运一服，重启校验服务、五端口与 SQLite。
- **APK 真机**：待用户重登确认精灵背包与上阵可见球球。

## 防复发措施

- `pet-elves-live-sync.test.mjs` 固定验证 `ELVES_STARTER_TID = 100120` 写入模块 `538` 及幂等性。
- 凡 `GuideFunOpenStep` 配套展示初始伙伴/魔灵/精灵的系统（如 `1209` 魔灵、`1297` 精灵），必须在 `extraForOpen` 与登录对账中同步提供幂等初始发放。
