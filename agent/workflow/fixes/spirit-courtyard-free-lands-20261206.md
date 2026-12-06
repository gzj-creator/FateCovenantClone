# SC2 — 妖灵庭院作物种植点击显示“已过期”

## 1. 现象与触发
- **用户反馈**：2026-12-06 14:00+ 用户在命运一服妖灵庭院点击空地块种植作物时，客户端提示“已过期”。
- **真实请求（`/data/game/realms/1/data/events.jsonl`）**：
  - 时间：`2026-12-06T06:00:01Z`–`06:01:51Z`
  - 命令：`type: 105001` (`pb_req_spirit_courtyard_tree_plant`)
  - 请求载荷：
    - `CgQQZQgC` → `plant_list: [{ id: 2, tree_tid: 101 }]`
    - `CgUQoQYIAg==` → `plant_list: [{ id: 2, tree_tid: 801 }]`
    - `CgUQyQEIAg==` → `plant_list: [{ id: 2, tree_tid: 201 }]`
    - `CgUQoQYIBA==` → `plant_list: [{ id: 4, tree_tid: 801 }]`
  - 旧响应：`errCode: 311`（客户端将 311 映射为“已过期”），`message: "Spirit courtyard land is not unlocked"`。

## 2. 证据路径
- 线上事件日志：`/data/game/realms/1/data/events.jsonl`（2026-12-06 06:00–06:01 UTC）
- 线上只读 SQLite 核对：`/data/game/realms/1/data/game.local-only.sqlite` 表 `minigame_act_state`（`role_id=1, act_key='spirit:1'`）：
  - `intimacy: 100, intimacy_lv: 2, base_vip_expire_day: 20823, high_vip_expire_day: 20823`（当日业务日 `20793`，普通祝福与高级祝福均有效）
  - `lands` 仅含 `[{ id: 1, ... }, { id: 13, ... }]`，缺少 2 级与祝福已满足条件的免费地块 `2, 4, 8, 12, 16`。
- 静态表 `personal-server/assets/minigame-act-tables/SpiritCourtyardTable.Land`：
  - `cost === 0 && cost_num === 0` 的免费地块共 7 块：
    - `tid: 1, 13`（`intimacy_level: 1`）
    - `tid: 2`（`intimacy_level: 2`）
    - `tid: 4, 8, 12`（`intimacy_level: 2, need_normal_bless: true`）
    - `tid: 16`（`intimacy_level: 2, need_high_bless: true`）
  - 其余地块 `3, 5, 6, 7, 9, 10, 11, 14, 15` 为 `cost: 41002, cost_num > 0` 的付费地块。

## 3. 根因
1. `personal-server/game/minigame-act-service.mjs` 中 `spiritState(ctx)` 仅在初始空状态时写入 `intimacy_level <= 1` 且无祝福要求的地块（`1, 13`）。当玩家升级亲密度（`intimacy_lv >= 2`）或激活普通/高级祝福（`base_vip_expire_day` / `high_vip_expire_day` 有效）后，客户端按 `SpiritCourtyardTable.Land` 将这些 `cost=0` 的免费地块渲染为可直接种植状态，不再发起额外解锁请求；但服务端 `state.lands` 未随亲密度与祝福自动补齐这些免费地块，导致 `105001` 查不到对应地块并抛出 `GameError(311, 'Spirit courtyard land is not unlocked')`。
2. `main` 分支上的 `105001/105002` 还直接用 `t.spirit.Crop.byTid` 查找 `item.tree_tid`，未兼容真实客户端发送的 `CropOutput.tid`（如 `101/201/801`）。

## 4. 修复内容与影响范围
- `personal-server/game/minigame-act-service.mjs`：
  - 新增 `ensureSpiritFreeLands(state, at)` 并在 `spiritState(ctx)` 中调用：按 `t.spirit.Land.rows` 自动补齐所有满足 `cost === 0 && cost_num === 0`、`intimacy_lv >= intimacy_level` 以及普通/高级祝福生效条件的免费地块，不解锁任何 `cost > 0` 付费地块。
  - 新增 `spiritResolveCrop(treeTid)` 供 `105001/105002` 使用，同时兼容真实客户端发送的 `CropOutput.tid`（`101/201/801`）与旧测试的 `Crop.tid`。
- `personal-server/test/minigame-act-service.test.mjs`：新增回归测试，覆盖亲密度 2 级 + 普通/高级祝福生效时登录态与 `105001` 对地块 `2/4/8/12/16` 的自动解锁与种植，并断言付费地块 `3` 仍拒绝（`311`）。

## 5. 验证等级
- **组件测试**：通过 — `node --test test/minigame-act-service.test.mjs` 共 43/43 通过。
- **临时 TCP**：本次无新增网关路由，由 `minigame-act-service.test.mjs` 内存+SQLite 持久化验证覆盖。
- **部署**：已按热补丁方式合入命运一服 `/data/game/realms/1/release/game/minigame-act-service.mjs`（保留线上 `SC1/BK1/BK2/HM1/HM2` 逻辑），`node --check` 与 `fate-covenant-realm-1@data-game.service` 重启后五端口健康检查通过。
- **APK 真机**：待用户重登并在地块 `2/4/8/12/16` 实测种植确认。

## 6. 防复发措施
- 新增回归测试 `spirit courtyard auto-unlocks free lands for intimacy level and active blessings without unlocking paid lands`，锁定免费地块自动补齐与付费地块仍需解锁的不变量。
- 记入 [BUG-MEMORY.md](BUG-MEMORY.md) 与 [README.md](README.md)。

## 7. 未验证项与已知边界
- 祝福到期后是否隐藏或保留已种作物的地块，遵循现有 `lands` 持久行为，本次未强制收回已有地块。
- 真机界面种植、成熟收获及红点表现待用户实测。
