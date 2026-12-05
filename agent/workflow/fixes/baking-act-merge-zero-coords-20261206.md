# BK2 蜜雪儿烘焙屋两个团子合并报参数错误（`111003/111004` 误判相邻与 proto3 零值坐标/模式缺失）

日期：2026-12-06（Asia/Shanghai）

分支/worktree：`fix/baking-merge-20261206`（`.worktree/fix-baking-merge-20261206`）

基线提交：`691e89d`（`origin/main`）

状态：已部署（命运一服，APK 真机待验收）

## 现象与触发

- 真机在蜜雪儿的烘焙屋（`act_id=1101002`）拖动两个相同团子合并时提示参数错误。
- 命运一服 `events.jsonl` 证据（`2026-12-05T16:42:57Z–16:43:09Z`）：
  - `seq=72` / `seq=73`（`payloadHead=GAQQBAjKmUMoAyAF` → `{act_id:1101002, x1:4, y1:4, x2:5, y2:3}`）→ `minigame_rejected` `code=1` `"Baking synthesis positions are not adjacent"`
  - `seq=76`（`payloadHead=GAMQBQjKmUMoBCAE` → `{act_id:1101002, x1:5, y1:3, x2:4, y2:4}`）→ `minigame_rejected` `code=1` `"Baking synthesis positions are not adjacent"`
  - `seq=78`（`payloadHead=GAMQBQjKmUMgAQ==` → `{act_id:1101002, x1:5, y1:3, x2:1, y2:undefined(0)}`）→ `minigame_rejected` `code=1` `"Baking position is outside the board"`

## 证据

- 命运一服日志：`/data/game/realms/1/data/events.jsonl`（`type=111003` `seq=72/73/76/78`）
- 客户端 LuaJIT 字节码：`analysis/scratchpad/time-temple-20261108/project/17402309268283705000-BakingActUtil.lua.bin`（`CanMerge` proto[22]、`GetMergeableList` proto[23]）、`2588005792025995300-BakingActCmd.lua.bin`、`13213994323196944000-BakingActOneKeySettingForm.lua.bin`
- 服务端源码审计：`personal-server/game/minigame-act-service.mjs`（全文件 3,375 行逐项排查同类 proto3 零值与相邻限制）

## 根因

1. **`111003`（`req_baking_synthesize`）错误限制必须相邻**：第 2915 行校验 `Math.abs(x1 - x2) + Math.abs(y1 - y2) !== 1`，而烘焙屋允许棋盘上任意两格不同位置合并（包括斜角 `(4,4)↔(5,3)` 与跨盘 `(5,3)→(1,0)`）；同时未按 `BakingActUtil.CanMerge` 支持酵母（`item_type=2`）与同级普通蛋糕万能合成。
2. **同类问题 `111004`（`req_baking_batch_synthesize`）同样只配对相邻格**：第 2945 行只扫描 `[[1, 0], [0, 1]]` 四邻，导致非相邻的同级团子无法一键合成。
3. **同类 proto3 零值省略导致 `NaN` 报参数错误（3 处）**：
   - `bakingCellAtRequest`（第 2847 行）写为 `Number(request.x ?? request.x1), Number(request.y ?? request.y1)` 未兜底 `?? 0`，导致任何落在第 0 列（`x=0`）或第 0 行（`y=0`）的 `111002`（交换）、`111003`（合并）、`111011`（事件）均解出 `NaN` 报 `Baking position is outside the board`；
   - `111012`（`submit_order` 第 3144 行）`Number(position.x), Number(position.y)` 未兜底 `?? 0`，提交第 0 行/列蛋糕会失败；
   - `111015`（`select_batch_synthesize_model` 第 3212 行）`Number(request.model ?? request.batch_synthesize_model)` 未兜底 `?? 0`，切换回普通模式 `model=0` 时解出 `NaN` 报 `Baking batch model must be 0 or 1`。
4. **外圈已存在蛋糕被误判未解锁边界**：当棋盘数量从 10 合并降为 9 时，已落在 `[0,0]` 外圈的既有蛋糕在 `bakingCellAtRequest`/`111012` 应允许交互提交，避免被卡死。

## 修复

- `personal-server/game/minigame-act-service.mjs`：
  - `bakingCellAtRequest`、`111012` 坐标与 `111015` 模式统一补齐 `?? 0` 兼容 proto3 零值省略；对已存在棋盘格的 `cell` 允许交互/提交。
  - `111003` 取消相邻限制（仅拒绝同格 `x1===x2 && y1===y2`），并按 `BakingActUtil.CanMerge` 补齐酵母（`CakeItem.item_type === 2`）与同级普通蛋糕万能合成。
  - `111004` 一键合成改为配对棋盘上任意两格同类型同等级蛋糕（`< level_max`）。
- `personal-server/test/minigame-act-service.test.mjs`：新增 `BK2` 回归用例，覆盖斜角/跨盘合并、proto3 省略 `y2=0`/`x=0`/`model=0` 真实编码解码、酵母万能合成、非相邻一键合成及 `111002/111011/111012/111015` 零值路径。

## 验证

| 级别 | 内容 | 结果 |
| --- | --- | --- |
| 组件测试 | 本地 `test/minigame-act-service.test.mjs`（含 `BK1` + `BK2`） | 通过（47/47） |
| 远端 Linux 测试 | 远端 Linux `test/minigame-act-service.test.mjs` | 通过（47/47） |
| 部署 | 备份 `/data/game/backups/baking-bk2-20261206-005712/`；更新 `/data/game/realms/1/release/game/minigame-act-service.mjs`（SHA256 `0eb349ce...` 一致），重启 `fate-covenant-realm-1@data-game.service`（新 PID `1328854`，SQLite `quick_check=ok`） | 已部署 |
| APK 真机 | 烘焙屋拖动任意两团子（含非相邻与顶行/左列 `x=0/y=0`）合并、一键合成与提交订单 | 待用户真机验收 |

## 防复发

- `test/minigame-act-service.test.mjs` `BK2` 显式用 `codec.pack` + `service.decode` 走真实 proto3 编解码，断言 `zeroYReq.y2 === undefined` 与 `m0Req.model === undefined` 仍能正确执行，防止再次漏写 `?? 0` 或重新引入相邻限制。
- 同步更新 `BUG-MEMORY.md` 追加烘焙屋与 proto3 零值防复发条目。

## 未验证项与边界

- 真机 PKR110 界面合并动画与外圈零坐标操作待用户实机验收。
