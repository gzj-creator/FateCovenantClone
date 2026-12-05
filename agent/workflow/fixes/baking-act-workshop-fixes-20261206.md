# 蜜雪儿的烘焙室四项故障修复（BK1）

更新时间：2026-12-06（Asia/Shanghai）。分支 `fix/peak-tower-full-20261205`，worktree `.worktree/fix-peak-tower-20261205`。

## 1. 现象与触发

用户 2026-12-06 00:14–00:16（UTC `2026-12-05T16:14:14Z–16:16:02Z`）在命运一服真机进入蜜雪儿的烘焙室（`1101002`，Version 2）后反馈四项故障：

1. **点击制作蛋糕显示“已过期”**：`type: 111005`（`seq: 13/16/18/28`，`pb_baking_make_cake_req { act_id: 1101002, num: 1 }`）全部返回 `code: 311, "Baking board or stamina cannot fit another cake"`（客户端将错误码 `311` 映射为“已过期”文案）。
2. **点击美食礼包显示“活动已结束”**：`BakingActTable.Version[2].gift = 186802`（`美食礼包_烘焙活动_0904新服`，`type: 184, version: 801`）在登录日志 `premium_act_login_synced` 与 `actFrameAdjustedActivityIds` 中缺失。
3. **特权购买了仍能购买，再点显示“充值次数不足”**：`16:15:05Z` `type: 16004, seq: 21` 成功购买 `productId: 1410001`（`BakingActTable.Vip.base_recharge`），随后客户端立即请求 `111010` 刷新活动数据，但界面仍可点击购买；`16:15:09Z` 再次 `16004, seq: 27` 触发 `code: 16016, "Product purchase limit reached"`。
4. **使用道具显示“配置出错”**：`16:15:39Z / 16:15:55Z / 16:16:02Z` `type: 111008`（`seq: 30/31/33`，`pb_baking_use_cheat_item_req { act_id: 1101002, cheat_tid: 2/1 }`）全部返回 `code: 5, "Baking cheat item is not configured: undefined"`。

## 2. 证据路径

- 线上日志：命运一服 `/data/game/realms/1/data/events.jsonl` `2026-12-05T16:14:01Z–16:16:13Z`。
- 只读数据库：`/data/game/realms/1/data/game.local-only.sqlite` `recharge_orders` 表确认角色 1 已成交 `product_id = 1410001` 订单 `local-98dff60f-fd20-4a8a-9c3d-ee20a08cb70e`（`price_cents: 6800, acknowledged: 1`）。
- 客户端 Lua 字节码（`analysis/scratchpad/time-temple-20261108/project/`）：
  - `BakingActUtil.lua.bin`（`proto=21/27` 证实 `GetOpenAreas` 查 `versionCfg.area_library`、`0..width-1` 坐标；`proto=18` 查 `cheat_item_library`；`proto=45` 证实特权加分 `floor(score * add_score_per / 10000)`）。
  - `BakingActData.lua.bin`（`proto=10` `HasPrivilege` 查 `actData.buy_limit_info.buy_num_list` 是否含 `vipCfg.base_recharge`；`proto=16` 查 `lv_library`）。
  - `BakingActGameForm.lua.bin`（`proto=29/110/113` 区分 `FINISH_ORDER=1` 与 `YEAST_ITEM=2`）与 `BakingActTable.lua.bin`（`proto=106` 枚举 `TID_CAKE_COMMON=1, TID_CAKE_YEAST=2, TID_CAKE_YEAST_ARMY=3, TID_SPECIAL_EVENT=4`）。
- 配置表与协议：`BakingActTable.data.lua.json`（Version 2 的 `area_library=1, cheat_item_library=1, privilege_library=1, lv_library=2, gift=186802`）、`ActFrameTable`（`186802` `type=184, time_type=1, refer_day=8, duration_day=4, version=801`）、`PremiumActTable`（version `801` 已配置 10 档礼包）、`pb_baking_use_cheat_item_req`（字段 `cheat_tid`）、`pb_baking_use_item_req`（字段 `act_id/num`）。

## 3. 根因

1. **`minigame-act-service.mjs` 混用 `state.version` 与 `Version.*_library`**：`bakingOpenCells` 用 `state.version`（`2`）过滤仅含 `belonging_version=1` 的 `BakingAct.Area` 导致开放格为 0；`111001` 与 `bakingLv` 同样未按 `lv_library` 索引；且 `111014` 一键整理把格子放回 `(0, 0)`（未解锁区）。
2. **`activity-launch-versions.mjs` 缺少烘焙新服第 8 天启动组**：`186802` 虽然在日历上处于运行期且表配置完整，但不在 `SELECTED_LAUNCH_ACTIVITY_IDS` 中，导致 `premiumAct.openActivityIds()` 在登录时未将其注入模块 `183`。
3. **`bakingData()` 将 `buy_limit_info` 硬编码为 `{}`**：即使 `wallet-service` 已在 `recharge_orders` 落库并拦截重复购买，客户端 `111010` 始终拿到空 `buy_limit_info`，`HasPrivilege()` 永远为 `false`。
4. **`111008` / `111007` 协议字段与业务逻辑错位**：`111008` 读了不存在的 `request.tid`（实为 `request.cheat_tid`）且把 `CakeItem.tid=6` 当背包资源发放；`111007` 读了不存在的 `request.item_tid` 且未恢复体力；`111009` 仅匹配 `type===2` 未兼容酵母大军 `type===3` 与生成蛋糕；`111012` 未随积分自动升级 `state.lv` 及发放 `score_item`（`834502`）。

## 4. 修复范围与防复发措施

- [activity-launch-versions.mjs](../../../personal-server/config/activity-launch-versions.mjs)：新增烘焙第 8 天启动组 `{ selected: [1101002, 186703, 186704, 186802], superseded: [] }`，使 `186802` 美食礼包随登录自动注入模块 `183` 并可在 `wallet` 正常购买。
- [minigame-act-service.mjs](../../../personal-server/game/minigame-act-service.mjs)：
  - `bakingOpenCells` / `bakingLv` / `111001` / `111008` / `bakingVipRows` 全部改按 `Version.{area,lv,cheat_item,privilege}_library` 索引；
  - 新增 `bakingBuyLimitInfo` 从权威 `recharge_orders JOIN local_wallets`（及模块 19 回退）实时生成 `pb_recharge_limit_info`，使角色 1 已购 `1410001` 立即生效（显示已购买 + 订单 `+10%` 积分加成）；
  - 修复 `111008` 按 `request.cheat_tid` 执行 `FINISH_ORDER=1`（直接完单+发分+升级）与 `YEAST_ITEM=2`（棋盘放置 `type=3, cake_type=6, clicks=5` 酵母大军）；
  - 修复 `111007` 消耗 `config.item`（`834602`）恢复体力、`111009` 兼容 `type=2/3` 点击生成蛋糕并耗尽移除、`111014` 仅在已解锁格内整理，以及 `bakingCompleteOrder` 自动按 `Lv.up_need_exp` 升级并下发 `score_item`（`834502`）。
- 防复发测试：[minigame-act-service.test.mjs](../../../personal-server/test/minigame-act-service.test.mjs) 新增 `BK1` 端到端测试（直接基于 Version 2 `1101002` 验证 `111005/111014/111007/111008/111009/111010`、`recharge_orders` 同步 `1410001` 特权与 `+10%` 积分、自动升 2 级与 `834502` 到账）。

## 5. 验证等级

- **组件与排期审计**：`minigame-act-service.test.mjs`、`premium-act.test.mjs`、`activity-schedule-audit.test.mjs`、`activity-calendar.test.mjs` 本地与远端 Linux 全通；`npm run check:command-dispatch` 通过。
- **部署验证**：命运一服 `VACUUM INTO` 一致备份 + `rsync` + 重启 + 五端口 + SQLite `quick_check = ok`。
- **APK 真机验收**：待用户重新进入蜜雪儿的烘焙室复测制作蛋糕、美食礼包、特权状态与道具使用。
