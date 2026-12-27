# MF2 — 同连接打过子玩法后再打主线（如 8-6）207 报参数出错（被勇士之塔残留 pending 劫持）（2026-12-27）

## 1. 现象与触发

- **用户反馈**：8-6 战斗显示配置出错 / 参数出错。
- **线上事件日志**（`/data/game/realms/1/data/events.jsonl`，`2026-12-27T12:45:35Z` & `12:45:53Z`）：
  - `type: 201`（`seq: 214/217`）成功启动主线 `80206`（`fightTid: 806, reportType: 1, result: 1`）。
  - 紧接着 `type: 207`（`seq: 216/219`, `payloadHead: "CAE="` -> `fight_type: 1`）被拒绝：`errCode: 1`, `message: "Settlement fight type does not match peak tower"`。

## 2. 根因

`personal-server/game/mission-fight-service.mjs` 中：
1. `start(bytes)` 进入普通主线（`mission`）、恶龙悬赏（`mission_boss`）或新手演示战（`guide_demo`）分支前，未清空 7 个子战斗服务（`swapArenaBattle`/`dreamTrialBattle`/`soulTrialBattle`/`pitLordBattle`/`peakTowerBattle`/`worldBossBattle`/`eliteBattle`）的残留 `pending` 状态（且 `peakTowerBattle.start` 也漏清了 `worldBossBattle`）。
2. `settlement(bytes)` 先按固定顺序检查 7 个子战斗的 `hasPending()`，直接把 `fight_type = 1` 的主线结算请求路由给了残留的 `peakTowerBattle.settlement(bytes)`，触发 `code=1` 参数出错。

## 3. 修复内容与影响范围

- `personal-server/game/mission-fight-service.mjs`：
  - 新增统一 `clearSubBattles(except = null)`，在 `start(bytes)` 进入主线/Boss/引导演示战与子战斗前统一清空其余子战斗的残留 `pending`。
  - `settlement(bytes)` 预先解包 `pb_fight_settlement_request.fight_type`，当 `requestedFightType === 1 && pending` 时直接走主线结算，杜绝被任何子战斗残留 `pending` 劫持。

## 4. 验证与防复发

- `personal-server/test/mission-fight-service.test.mjs` 新增 `starting an ordinary mission clears stale sub-battle pending state so 207 fight_type=1 is never hijacked`。
- 记入 `BUG-MEMORY.md` 与 `agent/workflow/fixes/README.md`。
