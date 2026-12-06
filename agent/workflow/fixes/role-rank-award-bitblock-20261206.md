# RR1 — 团长评级战力达标任务无法领奖、等级奖领完红点不消

更新时间：2026-12-06（Asia/Shanghai）。分支：`fix/role-rank-award-20261206`。

## 1. 现象与触发
- **用户反馈**：2026-12-06 18:45 团长评级界面战力达到目标后，等级任务领了星钻，但红点一直在，战力达标奖励怎么点都无法领取。
- **真实请求（`/data/game/realms/1/data/events.jsonl`）**：
  - `2026-12-06T10:44:43.725Z`：`1313`（seq 39，3 字节 ETF）返回 22 字节（只发了 50 钻等级奖）。
  - `2026-12-06T10:44:45.046Z`、`10:45:40.337Z`：`1313`（seq 40/45）均返回 10 字节空奖励，红点始终不消。

## 2. 证据路径
- 线上只读数据库 `/data/game/realms/1/data/game.local-only.sqlite`：`roles.profile_json` 中 `level=52, figure_simple_info.rank=1`，但 `figure_simple_info.rank_award_bin` 缺失，反而错写在 `figure_have_info.rank_award_bin = "QAA="`（仅置 bit 1）。
- 客户端 Lua 字节码：
  - `RoleMgr.lua.bin`（P22/P23）：`GetFigureRankAward()` / `SetFigureRankAward()` 读写 `userData.figureSimple.rank_award_bin`（对应 `pb_figure_simple_info` 字段 10，而非 `pb_figure_have_info`）。
  - `RoleFigureMgr.lua.bin`（P42/P43/P63/P69）：`ReqGetRankAward(tagType)` 发送 `1313`（`LEVEL=1, POWER=2`）；`GetRankAwardIsGot(cfg, tagType)` 计算位号为 **`cfg.tid * 2 + (tagType - 1)`**（即 `rank=1` 的等级奖为 bit `2`、战力奖为 bit `3`）。

## 3. 根因
1. **位号公式少加 1**：`role-service.mjs` 原按 `(rank - 1) * 2 + 1 / + 2` 置位（rank 1 为 bit 1/2），比客户端 `cfg.tid * 2 + (tagType - 1)`（rank 1 为 bit 2/3）整体错位 1 位，导致客户端判未领、红点常亮。
2. **字段写错消息体**：`rankAward()` 把 `rank_award_bin` 写到了 `figure_have_info`（proto 无该字段），未写进 `figure_simple_info.rank_award_bin`，导致重登后位图永久丢失。
3. **未调 `1314` 时 `currentPower` 返回 `'0'`**：`currentPower(model)` 仅读 `model.state.rolePower?.power ?? '0'`，未融合实时阵容战力 `lineupPower(model)`，导致玩家战力已远超 `150,000` 但 `1313` 始终判战力为 `0` 而拒发战力奖。
4. **`1313` 未读取客户端传入的 `tagType`**：原 `case 1313` 忽略 `context.etf`。

## 4. 修复内容与影响范围
- `personal-server/game/role-service.mjs`：
  - `currentPower(model)` 改为取 `Math.max(savedPower, liveLineupPower)`（数值版本变更时直接取 `liveLineupPower`），同时修复 `1312` 升阶与 `1313` 领奖的战力判定。
  - `rankAward(input)` 解析可选 `tagType`（`1=LEVEL, 2=POWER`，缺省全领），改用客户端精确位号 `levelBit = rank * 2`、`powerBit = rank * 2 + 1`，并持久化到 `figure_simple_info.rank_award_bin`。
  - 新增 `migrateLegacyRankAwardBits(role)` 并在 `ensureLoginState()` 与 `rankAward()` 中调用，无损将线上旧档错写在 `figure_have_info.rank_award_bin` 的位（`bit + 1`）迁移至 `figure_simple_info.rank_award_bin` 并清理旧字段。
- `personal-server/test/block-j-role-support.test.mjs`：验证 `1313` 分别按 `[1]`/`[2]` 领取等级/战力奖、位号为 `2`/`3`、持久化至 `figure_simple_info.rank_award_bin` 且 `figure_have_info.rank_award_bin` 为空。

## 5. 验证等级
- **组件 & 临时 TCP**：通过 — `block-j-role-support.test.mjs` 全量通过，`npm run check:command-dispatch` 通过。
- **线上部署**：合入 `origin/main` 并部署至命运一服，核验五端口与 SQLite 完整性。
- **APK 真机**：待用户重登确认等级奖已领（无红点）、战力奖可正常领取且领完红点消失。

## 6. 防复发措施
- `block-j-role-support.test.mjs` 断言 `rank=1` 的 `1313([1])`/`1313([2])` 精确置位 `bit 2`/`bit 3` 并持久化在 `figure_simple_info.rank_award_bin`。
- 记入 [BUG-MEMORY.md](BUG-MEMORY.md) 与 [README.md](README.md)。
