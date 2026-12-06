# R5 — 设置自选冒险者完成选择显示“已达上限”

更新时间：2026-12-06（Asia/Shanghai）。分支：`fix/recruit-wish-unlock-20261206`。

## 1. 现象与触发
- **用户反馈**：2026-12-06 14:29 用户在命运一服设置自选冒险者并点击“完成选择”时，客户端提示“已达上限”。
- **真实请求（`/data/game/realms/1/data/events.jsonl`）**：
  - 时间：`2026-12-06T06:28:51.065Z`、`06:28:52.954Z`、`06:28:57.118Z`、`06:29:26.240Z`（北京时间 `14:28:51`–`14:29:26`）
  - 命令：`type: 642`（`HeroCmd.req_choose_wish_hero`），`seq: 46 / 48 / 49 / 52`，`bytes: 20`
  - 旧响应：`errCode: 305`（客户端语言表 `200071=已达上限`），日志 `recruit_rejected: {"code":305,"message":"Wish list is not unlocked"}`。
  - 事发时 `role_id=1` 冒险招募（`lib=1`）已抽 `41` 次（`11 + 30`，随后用户在 `06:29:54`–`06:31:13` 又补抽 70 次达到 `111` 次），精英招募（`lib=2`）已抽 `0` 次，累充 `total_amount = 2988800` 分。

## 2. 证据路径
- 线上事件日志：`/data/game/realms/1/data/events.jsonl`（2026-12-06 06:28–06:31 UTC）
- 线上只读 SQLite：`/data/game/realms/1/data/game.local-only.sqlite`（`login_modules` 模块 10 `pb_hero_draw_info`、模块 19 `res_recharge_login`、模块 21 `pb_count_statics_data`）
- 客户端 Lua 字节码与静态表：
  - `analysis/scratchpad/time-temple-20261108/HeroDrawExchangeMgr.json`：
    - `WishListIsOpen(drawLib)`（proto 22）：`lib=1` 查 `FunOpen 1228`（`TID_NORMAL_DRAW_WISH`），`lib=2` 查 `FunOpen 1243`（`TID_HERO_QUALITY_DRAW`）。
    - `IsHeroWishDrawUnlock(drawLib, slotId)`（proto 42）：`lib=1` 读 `HeroTable.NormalDrawWishCell[slotId].condition`，`lib=2` 读 `HeroTable.DrawExchangeSlot[slotId].condition`（无 condition 时直接返回已解锁）。
  - `analysis/scratchpad/time-temple-20261108/project/3435057331288511000-HeroDrawNewBucketListForm.lua.bin`（proto 17/38/39）：
    - `lib=1` 与 `lib=2` 点击“完成选择”均调用 `HeroDrawExchangeMgr.ReqSelectExchangeHero` 发送 `642 req_choose_wish_hero`。
    - `_HandleNormalDrawWishCache`（proto 39）会将 `lib=1` 全部 3 个 `NormalDrawWishCell`（含 `group=1` 槽 1/2 与 `group=2, is_extra_wish=true` 槽 3）合并进同一次 `642` 的 `choose_item_list` 写入 `wish_hero_list`。
  - `personal-server/assets/tables/HeroTable.data.lua.json` + `analysis/scratchpad/game-rules-20261114/MethodScript.data.lua.bin` + `analysis/tmp/g2-residual/MethodTable.data.lua.json`：
    - `FunOpen 1243` → `MethodScript 955132601225`：`GetNormalDrawCount() >= 30`（`DynamicArgs[80]`）。
    - `DrawExchangeSlot`（`lib=2`）：槽 1/2（`slot_type=1`, SSR）无额外条件；槽 3（`slot_type=2`, 天极 UR `2040201`）→ `MethodScript 419271000003`：`GetQualityDrawCount() >= 100`（`DynamicArgs[56]`）。
    - `FunOpen 1228` / `NormalDrawWishCell[1]` → `MethodScript 955132601228`：`GetNormalDrawCount() >= 100`。
    - `NormalDrawWishCell[2]` → `MethodScript 306289200002`：`(ServerInfo.OpenTime < 1738961999 && GetNormalDrawCount() >= 100) || GetNormalDrawCount() >= 300 || RechargeMgr.GetTotalAmount() >= 10000`（`DynamicArgs[356/80/40]`）。
    - `NormalDrawWishCell[3]`（`show_cond=306289200002`, `condition=955132601241`）：槽 2 解锁且 `RechargeMgr.GetTotalAmount() >= 50000`。
  - 本地化文本：`analysis/scratchpad/defeat-power-20261114/sub-first-language.bin`（`200071=已达上限`，`60934/670771/670778/692259`）。

## 3. 根因
1. `personal-server/game/recruit-pool-rules.mjs` 将 `lib=2`（精英招募）的 `wish` 门槛错误写死为 `unlockScope: 'total', minCompletedDraws: 100`（而池本身 `unlock` 为 `adventure >= 30`）。玩家冒险招募达 30–99 次（本例 41 次）时，客户端已按 `FunOpen 1243` 与无条件的 `DrawExchangeSlot[1/2]` 开放精英自选并允许点击“完成选择”，服务端 `chooseWish` 却因 `isWishUnlocked` 误判返回 `305`（客户端显示“已达上限”），同时 `drawOne` 也会因此忽略已选心愿。
2. 同类审计发现 `lib=1`（冒险招募）亦存在两处偏差：
   - `wish.unlockScope` 原为 `'total'` 而非原版 `GetNormalDrawCount()`（`'adventure'`）；
   - `wish.fieldMaxByQuality.wish_hero_list` 原限 `[[50, 2]]`，但客户端 `HeroDrawNewBucketListForm._HandleNormalDrawWishCache` 会将全部 3 个 `NormalDrawWishCell`（含累充 ¥500 解锁的槽 3）合并走 `642` 写入 `wish_hero_list`，达到 3 槽解锁后（线上 `role_id=1` 累充 `2988800` 分已满足）提交第 3 槽会触发 `Too many wish heroes`。
3. `lib=2` 的第 3 槽（质量 60 天极 `2040201`）原未按 `MethodScript 419271000003` 单独校 `elite >= 100`。

## 4. 修复内容与影响范围
- `personal-server/game/recruit-pool-rules.mjs`：
  - `completedDrawCounts` 补齐 `elite`（`lib=2` 抽数）计数。
  - `lib=2` `wish` 改为 `unlockScope: 'adventure', minCompletedDraws: 30, allowExistingPoolProgress: true`，并新增 `qualityUnlock: { 60: { scope: 'elite', minCompletedDraws: 100 } }`。
  - `lib=1` `wish` 改为 `unlockScope: 'adventure', minCompletedDraws: 100`，`fieldMaxByQuality.wish_hero_list` 放宽为 `[[50, 3]]` 以承接客户端 3 槽合并提交。
  - 新增导出 `isWishQualityUnlocked` 与 `unlockedNormalWishCells`（完整还原 `MethodScript 955132601228 / 306289200002 / 955132601241`）。
- `personal-server/game/recruit-service.mjs`：
  - `chooseWish` 与 `drawOne` 统一传 `info`/`state` 调用 `isWishUnlocked` 并校验 `isWishQualityUnlocked`。
  - `chooseWish` 对 `lib=1`（`642`）从模块 1（开服时间）与模块 19（`res_recharge_login.total_amount`）求值 `unlockedNormalWishCells`，逐槽校验解锁状态（未解锁返回 `305`，超 3 槽上限返回 `5`）。
- `personal-server/test/recruit-pool-restrictions.test.mjs`、`personal-server/test/recruit-service.test.mjs`、`personal-server/test/gameplay-gateway.test.mjs`：补齐单元与真实临时 TCP 回归。

## 5. 验证等级
- **组件测试**：通过 — `recruit-pool-restrictions.test.mjs` + `recruit-service.test.mjs` + `draw-activity-service.test.mjs` + `hero-support-service.test.mjs` 全部通过。
- **临时 TCP**：通过 — `gameplay-gateway.test.mjs` 新增真实 TCP 回归（75/75 全通过），复现 `41` 抽冒险后发 `642` 设精英 2 SSR 成功、UR 槽 3 仍拒绝 `305`、`111` 抽+累充 `50000` 分后发 `642` 设冒险 3 SSR 成功、重登 `909103` 模块 10 持久化一致。
- **部署**：待合并 `main` 并推送 `origin/main` 后部署命运一服验证（注意保留线上既有 `drawRaffleTicket` 逻辑）。
- **APK 真机**：待用户在客户端重测精英/冒险“设置自选冒险者 → 完成选择”验收。

## 6. 防复发措施
- 新增单元测试覆盖 `lib=2` 在 29/30/41 抽边界、老号 `elite=1` 保留、质量 60 槽位 `elite<100` 拒 `305` 与 `elite>=100` 放行，以及 `lib=1` 的 50+50 不越权、100 抽 1 槽、300 抽/累充 10000 分 2 槽、累充 50000 分 3 槽经 `642` 提交。
- 新增真实临时 TCP 回归锁定 `642 → 909103` 重登持久化。
- 记入 [BUG-MEMORY.md](BUG-MEMORY.md) 与 [README.md](README.md)。

## 7. 未验证项与已知边界
- 客户端真机视觉弹窗、红点及精英/冒险心愿保底演出待用户实测。
- 常规池仍按 `R4` 与限定排除规则运行，精英池未注入非限定质量 60 随机候选时不改变 `LibWeight[102]` 权重。
