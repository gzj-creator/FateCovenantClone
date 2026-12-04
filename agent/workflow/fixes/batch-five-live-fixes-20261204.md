# BF1 商城通行证、图鉴一键提升、七日指引英雄计数、团长装扮与热门阵容位图修复（2026-12-04）

## 现象与触发

1. **商城通行证虚红点与任务星钻协定无经验**：角色 1 购买任务星钻协定（`2501`）后，`401600` 余额为 0；模块 38 仍带未开放的 `2201`/`7106`（按开服天数触发免费可领红点）。
2. **图鉴一键提升只提升一个**：2026-12-04 08:22:07–08:22:09（CST，UTC `00:22:07Z`），`type: 645`（seq `33/34`）每次只推进 1 档。
3. **七日指引“拥有 N 个冒险者”任务领取报配置出错**：08:23:56–08:24:58（CST，UTC `00:23:56Z`），`type: 67005`（seq `130/132/133/144`）返回 `errCode: 5`（`First-week goal task progress is unavailable: Linear task progress is not implemented`）。
4. **装扮/团长形象激活报配置出错**：08:26:05（CST，UTC `00:26:05Z`），`type: 82602`（seq `163`，ETF 单参数）被 `PAY-FASHION` 拒绝返回 `errCode: 5`。
5. **热门阵容收集度 3/6 界面显示红点，点击报“未解锁”**：08:27:08–08:27:19（CST，UTC `00:27:08Z`），`type: 91402`（seq `168/169/171/172`）成功发奖后，随后 `seq 174/175/177/178` 均返回 `code: 310`（客户端映射为“未解锁”）。

## 证据路径

- 线上日志：`/data/game/realms/1/data/events.jsonl`（`2026-12-04T00:22Z`–`00:27Z`）
- 线上只读核对：`/data/game/realms/1/data/game.local-only.sqlite`（模块 10 槽 8 `pb_team_genre_role`、模块 38 通行证、模块 110 `pb_fashion_data`、角色 1 英雄表）

## 根因

1. **通行证**：`resources.mjs` 未注册 `res_type: 1600`（战令经验 `401600`）货币处理器，`every-task-service.mjs` 日常活跃未同步发放 `401600`；模块 38 继承自初始模板的未开放 `2201`/`7106`（`CalcOpenDay`）触发虚红点。
2. **图鉴一键提升**：`hero-handbook-service.mjs:raiseOneKey` 对每个英雄只调用了一次 `advanceRecord`，多星跨档需反复点击。
3. **七日指引**：`task-service.mjs:currentTaskProgress` 缺少英雄计数与章节进度函数（`progress_fun` `10/247/82/149/150/152/153/203`）。
4. **团长形象**：`benefit-commerce-service.mjs` 将 `82602/82603/82604` 置于拒绝表，未读写模块 110 `pb_fashion_data`。
5. **热门阵容**：`team-genre-service.mjs:receiveAward` 用 1-based 位索引 `setBit(bits, awardId)` 写入 `receive_award`（例如 1–3 档写 `0x70`，bit 0 为 0），客户端按 0-based 位（`awardId - 1`）判定档位 1 仍未领，红点常亮，再点触发服务端 `310`。

## 修复范围

- `personal-server/game/resources.mjs`、`every-task-service.mjs`、`permit-service.mjs`、`wallet-service.mjs`：注册 `res_type: 1600` 货币处理，日常活跃同步发放 `401600`，登录清理未付费未领取的 `2201/7106`。
- `personal-server/game/hero-handbook-service.mjs`：`raiseOneKey` 循环推进每个英雄直到达到其拥有的最高星级/品质。
- `personal-server/game/task-service.mjs`：`currentTaskProgress` 补齐 `progress_fun` `10/247/82/149/150/152/153/203`。
- `personal-server/game/benefit-commerce-service.mjs`：实现 `82602/82603/82604` 读写模块 110 `pb_fashion_data`（注：`FashionTable` 尚未导出，材料消耗扣除待后续补表）。
- `personal-server/game/team-genre-service.mjs`：`receiveAward` 改为按 `awardId - 1`（0-based）从 `reward_claims` 重建位图。

## 验证等级

- **组件与回归测试**：新增 `personal-server/test/live-batch-five-fixes-20261204.test.mjs`，并回归 `item-everytask-service.test.mjs`、`team-genre-service.test.mjs`、`benefit-command-decode.test.mjs`、`hero-handbook-service.test.mjs`。
- **部署验证**：合入 `main` 后热更新命运一服 `/data/game/realms/1/release`（先做 SQLite 一致备份），重启服务并核对 PID 与五端口监听。
- **APK 真机验收**：待用户重登客户端逐项验收。

## 防复发措施

- `BitBlock` 0-based 与 1-based 映射须按具体协议核对，服务端回包位图必须从权威 `reward_claims` 重建，禁止混入旧格式位图字节。
- `raiseOneKey` 回归测试须使用跨多星英雄（如 `star=3`）验证单次调用一步到位。
- `currentTaskProgress` 新增 `progress_fun` 须在回归测试中同时验证 `FirstWeekGoal` 常用英雄品质/星级/章节任务类型。
