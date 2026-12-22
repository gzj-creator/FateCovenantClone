# DR1 / CM2 命运梦境 1155 漏校 60 级、模块 519 裸二进制导致周目剩余时间 0 / 通关奖励空、魔灵大陆 90601 缺 new_play

日期：2026-12-22（Asia/Shanghai）。基线：`42a33bd`（`main`）及线上 `/data/game/realms/1/release`（含 `origin/main@32b5fc4`）。

## 现象与触发

用户登录命运一服角色 `100001`（57 级，`2026-12-22T08:42:56Z`，开服第 25 天）反馈：
1. 进入游戏时命运梦境引导（`10380/10381/10382`）无条件引导未满 60 级的角色（`100001` 57 级与 `300001` 8 级均被开放 `FunOpen 1155`）。
2. 进入命运梦境后周目剩余时间显示 `0`，通关奖励显示为空。
3. 魔灵大陆引导点击进入（`90601(1)`，`08:44:39.942Z`）后进不去地图。

## 证据路径

- `personal-server/config/fun-open-rules.json`（`FunOpen 1155` / `955132601155`）：原第 2 分支仅为 `server_day >= 24 && server_open_time >= 1757451600`，缺少 `role_level >= 60`（`tools/extract-fun-open-rules.mjs:224` 将 43 指令短路的 `lv>=60 AND (oldServer OR (day>=24 AND newServer))` 误拆为 `(lv>=60 AND oldServer) OR (day>=24 AND newServer)`）。
- `personal-server/fixtures/login-modules.seed.json` 与只读库 `login_modules[519]`：官方抓包模块 `519` 为 **1 元 ETF 列表 `[pb_dream_role]`**（`isArray: true, len: 1`）；而 `exploration-act-service.mjs:3064` 写入裸 `Buffer`，导致 `gateway.mjs:1581` 下发 `binary(payload)` 而非 `[binary(payload)]`，客户端 `DreamMgr.LoginParse(data[1])` 在 Lua string 上索引取 `nil`，使 `start_stamp=0`（周目剩余时间 0）且 `week/period/data_version=0`（通关奖励为空）。
- `personal-server/assets/protobuf/pet_play.db.proto.bin` 与线上 `/data/game/realms/1/release/game/common-map-service.mjs:127,167`：`pb_pet_play_master` 同时包含 `old_play = 1` 与 `new_play = 2` 两个字段；`32b5fc4`（`CM1`）仅填充了 `old_play` 而留空 `new_play`，导致新服客户端读取 `new_play` 仍为 `nil`，点击进入无响应。

## 根因

1. `FunOpen 1155` 第二分支丢失 `role_level >= 60`，导致开服第 24 天起所有低级号被 `reconcileModel` 强制开启命运梦境并触发引导。
2. `exploration-act-service.mjs:3064` 将模块 `519` 设为裸 `Buffer` 而非 1 元列表 `[built.dreamPayload]`，且登录未持久化 `dream` 状态。
3. `common-map-service.mjs`（`origin/main@32b5fc4`）的 `pb_pet_play_master` 仅填 `old_play` 未填 `new_play`。

## 修复内容与影响范围

- `personal-server/config/fun-open-rules.json` & `personal-server/test/fun-open-rules.test.mjs`：为 `FunOpen 1155`（及断言 `955132601155`）第二分支补回 `role_level >= 60`，低级号重登后 `reconcileModel` 自动清除陈旧 `1155` 位图。
- `personal-server/game/exploration-act-service.mjs` & `personal-server/test/exploration-act-service-remaining.test.mjs`：模块 `519` 改为 `[built.dreamPayload]`（1 元 ETF 列表）并在登录时持久化 `dream` 状态。
- `personal-server/game/common-map-service.mjs` & `personal-server/test/arena-guide-commonmap-20261208.test.mjs`：`loginPayload()` 与 `initMap()` 均同时填充 `{ old_play: play, new_play: play }` 并补齐 `new_play` 断言。

## 验证等级

- **组件与临时 TCP**：`fun-open-rules`、`command-fun-open-gates`、`feature-rules`、`feature-overrides`、`line-first-recharge-gateway`、`tutorial-skip`、`sdk-service`、`arena-guide-commonmap-20261208`、`exploration-act-service-remaining` 回归验证（见本轮运行结果）。
- **部署与 APK 真机**：合并并推送 `origin/main` 后备份上线命运一服，重启校验服务、五端口与 SQLite；真机待用户验收。

## 防复发措施

- `exploration-act-service-remaining.test.mjs` 固定断言登录模块 `519` 为长度为 `1` 的数组 `[pb_dream_role]`。
- `fun-open-rules.test.mjs` 固定断言 `1155` 第二分支包含 `role_level >= 60`。
- 新增/修改登录模块时必须对照 `login-modules.seed.json` 核验是裸二进制还是 ETF 列表；实现 `pb_pet_play_master` 须同时考虑 `old_play`/`new_play`。
