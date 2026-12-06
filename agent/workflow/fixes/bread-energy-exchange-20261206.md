# EN3 — 使用面包（505）显示参数出错

更新时间：2026-12-06（Asia/Shanghai）。分支：`fix/bread-energy-exchange-20261206`。

## 1. 现象与触发
- **用户反馈**：使用面包恢复体力时客户端提示“参数出错”。
- **真实请求（命运一服 `/data/game/realms/1/data/events.jsonl`）**：
  - 时间：`2026-12-06T08:32:49.990Z`（北京时间 `16:32:49`）
  - 命令：`type: 505`（`mission_energy_exchange`），`seq: 52`，`payloadHead: "g2wAAAACYgX2E2RhAmo="`（ETF 解码为 `[100012900, 2]`）
  - 旧响应：`errCode: 1`，日志 `mission_extra_rejected: {"code":1,"message":"Invalid energy exchange payload"}`。

## 2. 证据路径
- 线上事件日志：`/data/game/realms/1/data/events.jsonl`（2026-12-06 08:32:49 UTC）
- 客户端 Lua 字节码与静态表：
  - `analysis/scratchpad/time-temple-20261108/project/9655342879352637000-EnergyBuyForm.lua.bin`（proto 0/2/4）：调用 `MissionMgr.ExchangeEnergy(energyTid, count)` 发送二元 ETF 列表 `[energyTid, count]`。
  - `analysis/scratchpad/time-temple-20261108/project/17275719846208715000-EnergyRes.lua.bin`（proto 10 `GetEnergyMaxUseNum`）：单次可用最大数量为 `math.min(ResMgr.GetNum(cfg.src), math.floor((cfg.max - cur) / cfg.rate))`，仅受 `EnergyConst.max`（`3000`）限制，无日兑换 `800` 上限。
  - `EnergyConst[100012900]`：`src = 122702`（面包），`rate = 50`，`max = 3000`。

## 3. 根因
1. `personal-server/game/mission-extra-service.mjs` 的 `exchangeEnergy` 调用 `optionalEtfInteger(bytes)` 仅接受单个整数或单元素列表，客户端批量使用面包发送 `[100012900, 2]` 时直接抛出 `GameError(1, 'Invalid energy exchange payload')`（客户端映射为“参数出错”）。
2. 同函数原先将 `EnergyConst.limit`（`800`）误作每日面包使用上限，导致单日使用超过 16 个面包（如一次吃 20 个）会被误拒。

## 4. 修复内容与影响范围
- `personal-server/game/mission-extra-service.mjs`：
  - 新增 `parseEnergyExchangePayload(bytes)`，支持真实客户端 `[energyTid, count]` 二元 ETF 列表，同时兼容单整数/`[energyTid]`（默认 `count=1`），严格校验 `tid > 0`、`count >= 1` 与 `rate * count` 安全整数范围。
  - 按 `count` 扣除 `[[src, count]]`、发放 `rate * count` 体力，仅以 `EnergyConst.max`（`3000`）校体力上限并移除错误的 `limit=800` 日上限拦截。
- `personal-server/test/item-mission-service.test.mjs`：新增 `[100012900, 2]`、`[100012900, 20]` 批量使用、`max=3000` 上限、非法数量（`0/-1`）、余额不足（`301`）与 SQLite 重开回归测试。

## 5. 验证等级
- **组件测试**：通过 — `item-mission-service.test.mjs` 10/10 通过。
- **临时 TCP**：通过 — `gameplay-gateway.test.mjs` `505` 专项通过。
- **部署**：合入 `origin/main` 后备份并部署命运一服验证。
- **APK 真机**：待用户在客户端使用面包验收。

## 6. 防复发措施
- `item-mission-service.test.mjs` 锁定真实客户端 `[100012900, 2]` 与 `[100012900, 20]` 批量扣料与体力增量，以及 `max=3000` 与 `count<=0` 拒绝。
- 记入 [BUG-MEMORY.md](BUG-MEMORY.md) 与 [README.md](README.md)。

## 7. 未验证项与已知边界
- 客户端真机批量滑块使用面包及邮件领取 1000 个面包待用户实测验收。

## 8. 追加修复：面包使用后体力不刷新（2026-12-06 17:28）
- **现象**：用户实测 `505`（`seq=72/73`，使用 4 个/1 个面包）扣面包成功但客户端体力数值未增加。
- **根因**：
  1. 客户端 `EnergyRes:ResChange`（`EnergyRes.lua.bin` proto 1）直接调用 `Codec.DecodePB("pb_mission_energy_res", change.new_bin)` 覆盖 `self._data[item.tid]`；
  2. `mission-extra-service.mjs` 的 `applyStamina` 未填充 `new_bin`，且 `mergeChanges` 合并 `pb_res_change` 时丢弃了 `new_bin` 与 `extra`，导致客户端收到空 `new_bin` 解码出 `tid=0` 而未刷新 `100012900`。
- **修复**：`applyStamina` 刷新自然回复、同步写回模块 8 槽 2（`pb_role_energy_res`）并在返回变更中携带 `missionEnergyBin(codec, ...)` 生成的 `pb_mission_energy_res` `new_bin`；`mergeChanges` 保留并更新 `new_bin` 与 `extra`。
- **验证**：`item-mission-service.test.mjs` 新增断言从 `505` 响应解码 `change.new_bin` 为 `pb_mission_energy_res`（`tid=100012900, num=250`），10/10 + TCP 回归通过。
