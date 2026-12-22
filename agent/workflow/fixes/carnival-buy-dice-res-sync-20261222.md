# CD1 黄金小镇购买骰子 43014 未发放 402000 资源且日切时间戳滞留

日期：2026-12-22（Asia/Shanghai）。基线：`cbd8f98`（`main`）。

## 现象与触发

- 用户登录命运一服主号 `100001`（57 级，开服第 25 天）在黄金小镇点击购买骰子（`2026-12-22T13:11:50.918Z` `43016` → `13:11:57.842Z` `43014`），服务端返回成功，但客户端骰子数量与当日已购次数均无变化。

## 证据路径

- 线上日志与只读库：`/data/game/realms/1/data/events.jsonl`（`13:11:50–57Z` `43016/43014`）；`/data/game/realms/1/data/game.local-only.sqlite` 中 `exploration_act_state(role_id=100001, module='carnival')` 显示 `dice=13, daily_buy=1, last_daily_flush=20809, last_daily_flush_time=1796640860`（2026-12-07 旧时间戳），且 `resources` 表无任何 `402000` 记录。
- 静态配置与协议：`ItemTable.Item[402000]`（`type=71`, `res_type=2000`, `ItemBase`, `Icon_Equip_touzi.png`）；`personal-server/assets/protobuf/carnival.net.proto.bin`（`pb_mono_buy_dice_back` 携带 `res`, `daily_flush_time`, `today_buy_num`）。
- 服务端源码：`personal-server/game/exploration-act-service.mjs`（`carnivalRefreshDice`、`carnivalBuyDice`、`carnivalThrow`、`carnivalLatest`、`carnivalAutoFlush`）。

## 根因

1. `carnivalBuyDice`（`43014`）调用 `consumeResources` 扣钻后丢弃了返回的 `changes`，从未调用 `grantResources` 发放 `402000`（`CarnivalRes` 骰子道具），并硬编码返回 `res: { changes: [], is_overflow: false }`；同时 `carnivalThrow`（`43006`）、`carnivalLatest`（`43016`）、`carnivalAutoFlush`（`43010`）也未将 `state.dice` 同步到 `model.resources[402000]` 及回包 `res.changes`。
2. `carnivalRefreshDice` 在 `state.last_daily_flush === day` 时仅校验 `last_daily_flush_time >= 1_000_000`，未校验 `dayOf(last_daily_flush_time) === day`，导致历史存档中滞留在旧日期的 `last_daily_flush_time`（如 `1796640860`）未被刷新，客户端 `CarnivalMgr.GetDiceBuyNum()` 经 `FlushTime.IsSameDay` 判为非今日而忽略 `today_buy_num`。

## 修复内容与影响范围

- [personal-server/game/exploration-act-service.mjs](../../../personal-server/game/exploration-act-service.mjs)：
  - 新增 `CARNIVAL_DICE_TID = 402000` 与 `syncCarnivalDiceResource(model, state)`，按 `model.resources` 幂等补齐存量/刷新骰子并返回带完整 `pb_res_obj` `new_bin` 的 `pb_res_change`。
  - `carnivalRefreshDice` 补齐 `dayOf(last_daily_flush_time) !== day` 校正。
  - `carnivalBuyDice`（`43014`）合并返回扣钻与发放 `402000` 的 `res.changes`，并同步刷新 `state.dice` 与 `state.last_daily_flush_time`。
  - `carnivalLatest`（`43016`）、`carnivalAutoFlush`（`43010`）返回补齐后的 `402000` 变更；`carnivalThrow`（`43006`）通过 `consumeResources` 扣除 `402000` 并返回扣减变更。
- [personal-server/test/exploration-act-service-remaining.test.mjs](../../../personal-server/test/exploration-act-service-remaining.test.mjs)：补充断言 `43014` 返回 `402000` 发放（含 `new_bin`）、`101500` 扣钻与当日 Unix `daily_flush_time`，以及 `43006` 返回 `402000` 扣减。

## 验证等级

- **组件与临时 TCP**：`exploration-act-service-remaining.test.mjs` 与 `exploration-act-service.test.mjs` 26/26 通过，`npm run check:command-dispatch` 通过。
- **部署验证**：先合入并推送 `origin/main`，再备份线上文件与 SQLite（`VACUUM INTO`）后部署至命运一服并校验服务、五端口与数据库完整性。
- **APK 真机**：待用户在主号重登并打开黄金小镇购买/掷骰验收。

## 防复发措施

- `exploration-act-service-remaining.test.mjs` 固定校验 `43014` 回包 `res.changes` 同时含 `402000`（带 `new_bin`）与 `101500`，`43006` 含 `402000` 扣减。
- 写入 `BUG-MEMORY.md`：黄金小镇骰子是 `CarnivalRes` 道具 `402000`（`type=71, res_type=2000`），`43014/43016/43010/43006` 必须同步 `model.resources[402000]` 并在 `res.changes` 返回，禁止只改 `state.dice` 返回空 `res.changes`。

## 未验证项与已知边界

- 未操作 APK/真机；`43014` 单次购骰价格与数量沿用既有 `CarnivalTable.Level[1]` 口径，真机需用户复验购买与投掷表现。
