# AR2 — 圣器共鸣（37069）反复要求重新共鸣且共鸣失效（2026-12-27）

## 1. 现象与触发

- **用户反馈**：圣器共鸣还是有问题，之前共鸣过的又要重新共鸣并且共鸣还无效。
- **线上日志**（`/data/game/realms/1/data/events.jsonl`，`2026-12-27T12:47:33Z–12:47:40Z`）：
  - 角色 `700001` 原已共鸣 `[1]`，依次点击 `37069(tid=45)`（返 `[45]`）→ `37069(tid=46)`（返 `[46]`）→ 再次点击 `45/45/46/1`（服务端见已存在，均返空 `[]`）。

## 2. 根因

`personal-server/game/artifact-service.mjs` 的 `fetter(input)`（`37069`）返回 `pb_artifact_fetter { fetter_list: newly }`（仅本次增量），而客户端 `ArtifactMgr` 收到 `pb_artifact_fetter` 后直接用 `fetter_list` 全量覆盖本地已激活共鸣表：激活新共鸣会抹掉旧共鸣，重复点击已激活共鸣则收到 `[]` 直接清空全部共鸣。

## 3. 修复与验证

- `personal-server/game/artifact-service.mjs`：`37069` 改为始终返回完整 `info.fetter_list`。
- `personal-server/test/artifact-service.test.mjs`：更新 `37069` 用例，断言连续激活 `[1]` → `[1, 45]` 及重复激活均返回全量 `fetter_list`。
- 记入 `BUG-MEMORY.md` 与 `agent/workflow/fixes/README.md`。
