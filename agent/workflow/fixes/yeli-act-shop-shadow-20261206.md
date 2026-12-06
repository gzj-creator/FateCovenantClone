# 夜璃百抽兑换商店购买提示“仅显示商品不可操作”（AS2）

更新时间：2026-12-06（Asia/Shanghai）。分支：`fix/yeli-act-shop-20261206`。

## 现象与触发

- 用户在命运一服（开服第 9 天，`serverOpenedAt=1795852476`）进入超凡夜璃百抽活动的兑换商店点击购买商品，界面提示“仅显示商品不可操作”。
- 远程实时日志 `/data/game/realms/1/data/events.jsonl` 记录：
  - `2026-12-06T01:40:32.597Z` `type=104802 seq=64 bytes=10` → `s2c_frame_sent errCode=309`，`act_shop_rejected: code=309, message="ActShop activity is not running"`
  - `2026-12-06T01:41:01.783Z` `type=104802 seq=66 bytes=10` → `s2c_frame_sent errCode=309`，`act_shop_rejected: code=309, message="ActShop activity is not running"`

## 证据路径

- 实时日志：`/data/game/realms/1/data/events.jsonl`（登录 `2026-12-06T01:30:07Z` 的 `act_shop_login_synced`、`hundred_draw_login_synced`、`activity_login_calendar_applied` 与 `01:40:32Z`/`01:41:01Z` 的 `104802` 拒绝记录）
- 实时只读数据库：`/data/game/realms/1/data/game.local-only.sqlite`（`activity_instance` 中 `1102002` 与 `182811` 均为 `running`，`hundred_draw_act_state` 角色 1 刚在 `01:40:28Z` 抽取 `1102002`）
- 客户端 Lua 字节码：`analysis/incoming/activity-ticket-20261111/ActShopMgr.lua.prototypes.json`（proto 6 `GetActDataByVersion` 调用 `ActMgr:GetActDataByBigTypeAndVersion(ActFrameTable.TID_BIG_ACT_SHOP_FUNC, version)`；proto 11 `ReqBuyGoods` 以该 `actData.cfg.tid` 作为 `104802 pb_act_buy_goods_req.act_tid`）
- 表资产：`ActFrameAct` 中 `182810`（`百抽活动_首发兑换商店`，`server_day_limit=29`）与 `182811`（`百抽活动_兑换商店_首发_超凡夜璃新服0911`，`refer_day=8`）均为 `type=182 / big_type=6 / version=801`；`HundredDrawActTable.Version` 中 `version=1`（`20001`）关联 `shop=182810`，`version=2`（`1102002`）关联 `shop=182811`。

## 根因

1. `gateway.mjs` 登录组装模块 183 时，将 `hundredDraw.loginActFrameGroups` 原样传给 `calendar.normalizeActFrameLogin`。开服第 9 天时，`182811`（`version=801`）已按正式排期开放，但旧常驻百抽 `20001` 仍将其未到期的 companion 商店 `182810`（同为 `big_type=6, version=801`）注入模块 183。
2. 客户端 `ActMgr` 同时收到运行中的 `182810` 与 `182811`（同 `version=801`），`ActShopMgr:ReqBuyGoods` 调用 `GetActDataByVersion(801)` 时错选了 `182810` 并发出 `104802 { act_tid: 182810, ... }`。
3. 服务端 `act-shop-service.mjs` 的 `runningFrames` 仅认可真正开放的 `182811`，`182810` 在第 9 天未开放，因此抛出 `GameError(309, 'ActShop activity is not running')`，客户端将错误码 `309` 显示为“仅显示商品不可操作”。
4. 同时，`main` 分支的 `act-shop-service.mjs` 尚未合入 `104802`/`104803` 的真实购买与多层领奖实现，且模块 183 登录同步未回填 `actShopLogin.activityIds` 的 ETF-wrapped `pb_act_shop_db_info`。

## 修复内容与影响范围

- `personal-server/game/act-shop-service.mjs`：在 `main` 补齐 `104802 req_act_buy_goods`（限购 `307` 先于货币不足 `301`、扣币发奖、写回 `goods_list.times` 与模块 92）与 `104803 req_act_shop_level_rewards` 事务实现。
- `personal-server/game/gateway.mjs`：
  - 派发 `104802`/`104803` 至 `actShop` 并按协议解码 `pb_act_buy_goods_req` / `pb_act_shop_level_rewards_req`；
  - 将 `actShopLogin.activityIds` 的 ETF-wrapped `module_login_data` 同步到模块 183 `player.data_list`，保证重登后已购次数不丢失；
  - 过滤 `hundredDrawActFrameGroups` 的 `companionIds`：当某 companion 为未独立开放的 `ActShop`（`big_type=6`）且其 `version` 已有正式排期运行中的 `ActShop`（如第 8 天起的 `182811/version=801`）时，不再将其注入模块 183；无同版本正式商店时（如开服第 1–7 天 `20001→182810`）保持原逻辑不变。
- `personal-server/config/command-dispatch-audit.json`：刷新命令派发审计。

## 验证等级

- 组件与临时 TCP：通过（`act-shop-service.test.mjs`、`benefit-commerce-gateway.test.mjs`、`premium-act.test.mjs`、`hundred-draw-service.test.mjs`、`hundred-draw-gateway.test.mjs`、`activity-calendar.test.mjs` 与 `npm run check:command-dispatch`）。
- 线上部署：见本轮命运一服 `/data/game/realms/1/release` 备份与重启验证。
- APK 真机：待用户重登进入夜璃兑换商店点击购买确认。

## 防复发措施

- `personal-server/test/act-shop-service.test.mjs` 新增命运一服第 9 天临时 TCP 回归：断言模块 183 含 `1102002`/`182811` 且不含被遮蔽的 `182810`；验证 `182810` 仍拒 `309`、`182811` 成功扣 `836802` 并发放 `4371200`、超限购优先报 `307`、余额不足报 `301`、关库重开重登后模块 92 与模块 183 均保留 `times=1`。
- `personal-server/test/premium-act.test.mjs` 保持通过，确保无正式同版本商店时旧百抽 `20001→182810/1841001` 仍正常同步。

## 未验证项与边界

- 真机点击夜璃兑换商店购买后的视觉与货币刷新待用户确认。
- 本轮未验证 `104803` 多层等级领奖在真实客户端界面的展示。
