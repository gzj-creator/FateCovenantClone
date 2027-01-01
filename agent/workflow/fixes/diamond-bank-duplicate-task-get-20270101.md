# DB4：钻石储蓄罐每日任务跨天重复追加 `task_get` 致客户端读旧时间戳无法变灰、连点领不到星钻

日期：2027-01-01

## 1. 现象与触发

- 用户反馈：钻石储蓄罐领取的星钻领取不到。
- 线上真实证据（`2027-01-01T02:27:06Z–02:27:10Z`，`/data/game/realms/1/data/events.jsonl` 与只读核对 `game.local-only.sqlite`）：
  - 角色 `700001` 连续点击每日任务 `105`（`type: 110201`, `seq: 64/66/67/69`）4 次：第 1 次入账 `820902 x 200`，后 3 次全部走 `diamond_bank_task_duplicate_acknowledged` 返回 `res: { changes: [] }`。
  - 只读查库 `diamond_bank_role_state`：`task_get_json` 中 `tid: 105` 和 `tid: 106` 各重复保留了 3 条旧天+今日记录（`1798375115` / `1798519150` / `1798770426`），旧时间戳排在数组最前面。

## 2. 证据路径

- `personal-server/game/diamond-bank-act-service.mjs`：`claimTasks` 第 581 行直接 `claims.push({ tid: entry.tid, get_time: at })`，跨天重新领取每日任务时未替换同 `tid` 旧记录，且第 570 行 `grantResources` 未透传 `{ codec }`。
- `personal-server/assets/protobuf/diamond_bank_act.db.proto.bin`：`pb_diamond_bank_act_task_info { uint64 tid; uint64 get_time; }`。

## 3. 根因

`diamond-bank-act-service.mjs` 在每日任务跨天重新领取时往 `task_get` 数组末尾追加新项，把前几天的同 `tid` 旧记录留在数组前面。客户端按 `tid` 查找首条记录判断 `get_time >= dayBegin` 时命中旧时间戳，误判当日任务仍未领取、按钮不变灰；玩家重复点击后服务端走幂等分支返回空 `changes: []`，表现为星钻领不到。

## 4. 修复内容与影响范围

- `personal-server/game/diamond-bank-act-service.mjs`：
  - `parseClaims` 按 `tid` 去重并仅保留最大 `get_time`（自动清洗线上 `700001` 等存量重复记录）；
  - `claimTasks` 写入时按 `tid` 覆盖更新 `get_time` 而非重复 `push`，并向 `grantResources` 显式透传 `{ codec }`。
- `personal-server/test/diamond-bank-act-service.test.mjs`：新增跨天每日任务重复领取去重与存量重复 `task_get_json` 清洗回归测试。

## 5. 验证等级

- **组件测试**：`diamond-bank-act-service.test.mjs`、`diamond-bank-gateway.test.mjs` 与 `npm test`（fast 套件）全部通过。
- **部署**：推送 `origin/main` 后备份并部署至命运一服 `/data/game/realms/1/release`，在发布目录直跑 `diamond-bank-act-service.test.mjs` 通过，重启并校验五端口与 SQLite 完整性。
- **APK 真机**：待用户重登打开钻石储蓄罐验收。

## 6. 防复发措施

- `diamond-bank-act-service.test.mjs` 固定断言：跨天重新领取每日任务后 `task_get` 每个 `tid` 仅保留 1 条且 `get_time` 为最新时间戳；存量重复 `task_get_json` 读取时自动去重。
