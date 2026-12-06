# SC1: 妖灵祝福购买后不生效且可无限购买、收获作物后 105101 一次性奖励报错

日期：2026-12-06（Asia/Shanghai）
分支：`fix/spirit-bless-ones-reward-20261206`（基于 `origin/main@0102ed0`）

## 现象与触发

1. **妖灵祝福购买后仍能购买并且不生效**
   - 2026-12-06 `09:33:59`、`09:34:02`、`09:34:06`（CST），线上角色 1 连续发起 3 次 `16004`（seq `24/28/33`，`productId=630042`，`itemTid=701500`，每次消耗 198 代金券）。
   - 三次均落单 `wallet_purchase_committed`，但妖灵祝福界面仍显示未激活、可继续购买，且祝福效果不生效。
2. **收获作物后弹窗/点击报错**
   - `09:32:19` `105002`（seq `18`，`req_spirit_courtyard_tree_get`）成功收获灵田 1（`crop_tid=801`），客户端回调立即打开 `SpiritCourtyardOnesRewardForm`。
   - `09:32:21`（2.8 秒后）点击领取发送 `105101`（seq `19`，`req_get_ones_reward`，ETF 载荷 `g2EB` 即整数 `1`），服务端返回 `errCode=1`（`act_reward_rejected: Unknown activity`）。
   - 另注：普通灵田（`crop.type=1`）为持续产出型作物，收获只推进 `update_time` 并清空当前可收产出，不会移除作物；客户端刷新后 `IsCanHarvest()` 变为 `false`，再次点击地块会打开作物详情，不再重复发 `105002`。

## 证据路径

- 远端运行日志：`ssh ubuntu@140.143.142.251` `/data/game/realms/1/data/events.jsonl` 与 `journalctl -u fate-covenant-realm-1@data-game.service`（2026-12-06 `09:32:12`–`09:34:07` CST）
- 远端只读 SQLite 核对：`/data/game/realms/1/data/game.local-only.sqlite`（`minigame_act_state` `spirit:1` 与 `recharge_orders` 3 条 `630042` 订单）
- 客户端 Lua 字节码与表资产：
  - `SpiritCourtyardMgr.lua.bin`（proto#12–16, #80, #94：`base_vip_expire_day` / `high_vip_expire_day`、`RechargeTable.TID_HANDLE_SPIRIT_COURTYARD_RECHARGE` = `115` 解码 `pb_spirit_courtyard_role` 并触发 `EVENT_ACTIVE_BLESS`）
  - `SpiritCourtyardBlessForm.lua.bin`（proto#4–5：剩余天数 `expire_day - GetDayIndex(NowSec, FlushTime)`，超过 `base_add` 即 `>= 31` 天时提示 `SPIRIT_COURTYARD_BLESS_MAX_TIP`）
  - `SpiritCourtyardUtil.lua.bin`（proto#18 `add_base_land` 普通产出 `ceil` 加成；proto#27 `GetBlessRemainDay`；proto#31–32 `add_intimacy` 亲密度任务 `floor` 加成）
  - `SpiritCourtyardTable.data.lua.json.gz`（`Vip`：`tid=1` -> `630041`/`base_add=30`/`add_base_land=1000`/`add_shop_up_num=3`；`tid=2` -> `630042`/`base_add=30`/`del_high_land_time=2000`/`add_intimacy=2000`）
  - `RechargeTable.data.lua.json.gz`（`630041`/`630042` 均为 `type=129`，`RechargeHandle` `tid=115` 对应 `recharge_type=129`）
  - `OnesRewardMgr.lua.bin`、`SpiritCourtyardOnesRewardForm.lua.bin`、`SpiritCourtyardUILogic.lua.bin`（模块 `554`，`LoginParse` 和 `105101` `pb_get_ones_reward_rsp.get_list` 均为 `BitBlock` 字节，参数为 `OnesRewardTable.OnesReward.tid`，如 `TID_SPIRIT_COURTYARD=1`）

## 根因

1. `wallet-service.mjs` 未接入 `Recharge.type === 129`（`630041`/`630042`），购买落入普通现金商品分支，既不校验剩余天数上限、也不更新 `spirit:1` 的 `base_vip_expire_day` / `high_vip_expire_day`，更未在 `16005` 通知中推送 `flag=115` 的 `pb_spirit_courtyard_role`。同时 `minigame-act-service.mjs` 未应用祝福对地块解锁（`need_normal_bless`/`need_high_bless`）、特殊作物成熟时间（`del_high_land_time`）、普通作物产出（`add_base_land`）与亲密度任务（`add_intimacy`）的加成。
2. `act-reward-service.mjs` 将 `105101`（`req_get_ones_reward`）的 ETF 参数误当作 `ActFrame` `act_id` 调用 `resolve(1)` 导致 `Unknown activity`；且将 `pb_get_ones_reward_rsp.get_list` 误编码为 `packUint32List` 而非 `BitBlock`；`gateway.mjs` 登录回包 `909103` 也未下发模块 `554`（`OnesRewardMgr`）。

## 修复内容与影响范围

- `personal-server/game/minigame-act-service.mjs`：
  - 新增 `supportsSpiritBlessProduct`、`assertSpiritBlessPurchaseAvailable`、`purchaseSpiritBless`，按 05:00 业务日历更新 `base_vip_expire_day`/`high_vip_expire_day`（单次 +30 天，剩余天数 `> base_add` 时以 `code=307` 拒绝），并构建 `flag=115` 的 `pb_spirit_courtyard_role` 通知载荷。
  - 在 `105001`/`105011` 应用高级祝福 `-20%` 特殊作物成熟时间；在 `105002` 应用普通祝福 `+10%`（`ceil`）普通作物产出；在 `105003` 校验 `need_normal_bless`/`need_high_bless`；在 `105014` 应用高级祝福 `+20%`（`floor`）亲密度任务经验。
- `personal-server/game/wallet-service.mjs`：
  - 在预检与事务内余额校验之前接入 `assertSpiritBlessPurchaseAvailable`（确保 `307` 限购优先于 `301` 余额不足），事务内调用 `purchaseSpiritBless` 并将 `flag=115` 载荷加入 `extra_ret_list`。
- `personal-server/game/act-reward-service.mjs` & `personal-server/game/gateway.mjs`：
  - `105101` 改为按 `OnesRewardTable.OnesReward.get(tid)` 解析与持久化领取（`act_id=554, period='permanent'`），`get_list` 使用 `setBit` 生成 `BitBlock` 字节；新增 `onesRewardLoginPayload(roleId)` 并接入 `909103` 模块 `554`。
- `personal-server/config/command-dispatch-audit.json`：刷新网关指纹并通过 `check:command-dispatch`。

## 验证等级

- **组件与临时 TCP 测试（通过）**：
  - 新增 `personal-server/test/spirit-bless-ones-reward.test.mjs`（3/3 通过），覆盖 `630042`/`630041` 激活、续费、上限 `307` 优先于余额 `301`、`flag=115` 推送、重登模块 `553`、四项玩法效果，以及真实 TCP `105101` 领取、重复拒绝 `310`、未知 ID 拒绝 `1` 与重登模块 `554`。
  - 关联回归 `minigame-act-service.test.mjs`、`act-reward-service.test.mjs`、`wallet-service.test.mjs`、`monthly-card-reward.test.mjs` 与新测试共 **90/90 通过**；`npm run check:command-dispatch` 通过（`unrouted=0`）。
- **远端部署（通过）**：
  - 上线前创建一致备份 `/data/game/backups/pre-spirit-bless-20261206/game.sqlite`（`PRAGMA quick_check: ok`）。
  - 发布到 `/data/game/realms/1/release/`，重启 `fate-covenant-realm-1@data-game.service`（PID `22845`），`command_dispatch_audit_loaded`、`local_server_ready` 及五端口（`18880/18881/18882/19090` + `127.0.0.1:18883`）验证通过。
- **APK 真机验收（待完成）**：需用户重登后在妖灵庭院复验祝福购买/续费/效果与收获后一次性奖励领取。

## 防复发措施

- `spirit-bless-ones-reward.test.mjs` 固定回归 `Recharge.type=129` 的 `flag=115` 推送、`307` 优先于 `301`、重登模块 `553` 与玩法数值效果，以及真实 TCP `105101` 与模块 `554` `BitBlock` 持久化。
- 已同步追加到 `BUG-MEMORY.md`。

## 未验证项与已知边界

- 线上角色 1 此前已支付的 3 笔 `630042` 订单未自动改写运行库（保持只读安全），如需按已付订单补发 `high_vip_expire_day` 或退还第 3 笔重复代金券，需用户确认后执行。
- 远端日志 `09:32:12` 另有一条引导奖励 `8001` 拒绝（`Reward resource has no explicit handler: 100614400`），与本单无直接因果，未在本轮顺带修改。
