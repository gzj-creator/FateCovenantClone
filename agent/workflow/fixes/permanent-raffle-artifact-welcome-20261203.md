# 永久卡同步、每日一波抽奖、圣器弓重复转碎片、迎新礼包售罄与线上报错修复（2026-12-03）

## 现象与触发

1. **领航永久卡购买后仍显示可购买，再点报“充值次数不够”**：2026-12-02 23:42:06（CST），角色 1 通过 `16004`（seq `120`）购买 `490003`（98 元领航永久卡折扣档）成功，模块 62 已写入 `tid: 2`；同连接 5 秒后再次点击 `16004`（seq `126`），服务端返回 `16016`（`Permanent card is already active`）。
2. **永久卡“每日一波”点击免费显示“配置出错”**：23:42:17（CST），角色 1 进入频道 `10502`（`channelId: 11000001`）后发送 `type: 601`（seq `129`），服务端返回 `errCode: 5`（`Draw library is not available on the local server`）。
3. **圣器弓（`300310` 银月之弓）获取后上阵显示未解锁**：23:41:48（CST），角色 1 购买迎新礼包 `2090008`（`reward_tid: [300310, 2002, 101500]`, `reward_count: [2, 20, 3280]`），SQLite 模块 50 写入了 `num: 2`，导致客户端判定该圣器状态异常。
4. **迎新礼包（`2090006`–`2090015`）买完未显示“已售完”**：`16004` 购买后虽推送了 `flag: 7`（模块 26 `pb_regular_gift_info`），但 `type: 25`（`refresh_type: 0`）的 `refresh_time` 为 `0`，客户端将其视为已刷新过期，再次点击报 `16016`。
5. **线上其余报错**：`activity_settle_failed` 对未证明结算器的 6 个活动族反复刷屏 5000+ 条且每 tick 触发 `backupSqlite`；`type: 1308`（头像红点清除）被过严的 `funId 1051` 拦截返回 `309`；`gateway.close()` 偶发 `online_gift_session_close_failed`（`statement has been finalized`）。

## 证据路径

- 线上日志：`/data/game/realms/1/data/events.jsonl`（2026-12-02 15:39Z–15:50Z）
- 线上只读核对：`/data/game/realms/1/data/game.local-only.sqlite`（`login_modules` 模块 26/50/62，`recharge_orders`）
- 原表与协议：`RechargeTable.Handle[22]`（`recharge_type: 29`）、`PermanentCardTable`、`DrawTable[23]`、`RaffleTicketTable`、`ItemTable.Chip[428002]`（`need_num: 60`）、`fixtures/login-modules.seed.json` 模块 26（`type: 25` 为非零未来 `refresh_time`）

## 根因

1. **永久卡**：`permanent-card-service.mjs` 未返回 `extraRetList: [{ flag: 22, data }]`，`wallet-service.mjs` 也未将其合入 `res_recharge_success.extra_ret_list`；同时过滤掉了 `pay_type: 2`（启航永久卡 `490001`，消耗 `431002 × 1`）；`benefit-commerce-service.mjs` 的 `87301` 在多卡共存时单卡已领即整体抛 `310` 回滚。
2. **每日一波**：`recruit-service.mjs` 未实现 `draw_lib = 23`（`Draw[23]` + `LibWeight[125]` + `RaffleTicketTable`）的每日免费抽（`daily_free_count: 1`）、券抽（`393002`）、`8701` 推送与 `draw_activity_state`（`raffle_ticket`）抽数联动；`draw-activity-families.mjs` 的 `92101` 将 `award_state` 硬编码为 `Buffer.alloc(0)`。
3. **圣器弓**：`resources.mjs` 的 `grantArtifact` 直接累加 `updated.num += amount` 写出 `num: 2`，未将多余拷贝按 `Artifact.chip` × `Chip.need_num` 转为碎片。
4. **迎新礼包**：`regular-gift-service.mjs` 的 `refreshTimeFor` 对 `refresh_type` 为 `0/4/6` 返回 `0`，与原服抓包非零未来时间戳不符。
5. **线上报错与任务**：`gateway.mjs` 的 `onSettle` 在 `activitySettlement.settle` 前先 `backupSqlite`，且 `activity-runtime.mjs` 每 tick 重复打日志；`command-gate-rules.json` 对 `1308` 误挂 `1051`；`gateway.mjs:close()` 异步销毁 socket 晚于 `store.close()`；`task-service.mjs` 缺少 `progress_fun: 1`（角色等级 `1801`）和 `154`（角色爵位 `1807`）。

## 修复范围

- `personal-server/game/permanent-card-service.mjs`、`wallet-service.mjs`、`benefit-commerce-service.mjs`
- `personal-server/game/recruit-service.mjs`、`draw-activity-families.mjs`
- `personal-server/game/resources.mjs`、`artifact-service.mjs`
- `personal-server/game/regular-gift-service.mjs`
- `personal-server/game/activity-settlement-service.mjs`、`activity-runtime.mjs`、`gateway.mjs`、`config/command-gate-rules.json`
- `personal-server/game/task-service.mjs`

## 验证等级

- **组件与回归测试**：新增 `personal-server/test/permanent-raffle-abc-fixes.test.mjs`（6 项）并更新 `purchase-flow-regression.test.mjs`、`welfare-service.test.mjs`、`regular-gift-service.test.mjs`、`command-fun-open-gates.test.mjs`；全量 `npm test` 回归。
- **部署验证**：合并至 `main` 后归档发布至命运一服，验证服务就绪与端口监听。
- **APK 真机视觉验收**：待用户实测确认领航永久卡即时变已购买、每日一波免费/券抽、圣器弓上阵解锁与迎新礼包显示“已售完”。

## 防复发措施

- 永久卡购买（含 `490002/490003` 和道具激活 `490001`）必须返回 `flag: 22` 的 `pb_permanent_card` 同步项并持久化模块 62。
- 唯一圣器发放固定 `pb_artifact.num = 1`，多余拷贝自动按 `Artifact.chip × Chip.need_num` 转碎片；登录归一化自动修复历史 `num > 1` 存档。
- `RegularGift` 终身/不重置礼包必须下发未来时间戳 `refresh_time > at`，禁止下发 `0`。
- `onSettle` 必须先通过 `assertCanSettle` 再备份 SQLite；`gateway.close()` 必须先同步结束在线礼包会话再关闭数据库。

## 2026-12-03 下午增补修复（个性化、87301 传参、UR 图鉴提升）

1. **永久卡每日领奖 `87301` 报参数错误**：实机日志 `events.jsonl` 证实客户端发 `87301` 时带 3 字节 ETF 整数参数（如 `2`），原 `assertNoArgument` 误拒。已改为 `optionalSingleId` 同时兼容单个 `cardTid` 和无参。
2. **个性化头像框/聊天气泡未解锁与穿戴失败**：
   - `FigureChatBubble` 位图偏移由误写的 `3000` 修正为 `4000`（`resources.mjs` / `role-service.mjs`），`roleService.ensureLoginState()` 自动将存量误写的高位气泡 bit（如 `400108` 的 bit `1001`）迁回 `bit - 1000`（bit `1`），并补齐默认/已穿戴头像与头像框位图；
   - `new-account-state.mjs` 新号初始化即置位默认头像 `105308` 与默认头像框 `200108`；
   - `1304` (`setFigure`) 改为按 `tid` 自动识别 `head/frame/title/bubble` 写入对应槽位；
   - 从 `command-gate-rules.json` 移除 `1304/1309/1310/1315` 上误挂的 Lv31 `funId 1051` 门禁（保留 `1312/1313`）。
3. **图鉴点亮后点击提升无反应**：`HeroTable.Handbook` 中 UR（60）/SP（70）英雄从 `star = 5` 开始（不存在 `6006000..6006004`）。`hero-handbook-service.mjs` 的 `initialRecord` 改为使用 `target.config.star`，`advanceRecord` 与 `ensureLoginState` 自动将存量低于基础星级的记录（如角色 1 的 `5040201` `star: 2 -> 5`）修复至基础星级，下次 `644` 正常升至 `6`。

