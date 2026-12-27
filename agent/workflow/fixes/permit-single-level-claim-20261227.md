# PT3 通行证单档领取（35001/35002）报“参数出错”（ETF 二元列表 `[permitId, level]`）

日期：2026-12-27（Asia/Singapore）。基线：`8c8f833`。

## 现象与触发

- 命运一服玩家（`role_id=100001`）在登录通行证（`1401`）界面点击单个档位领取免费奖励时，服务端连续返回 `errCode: 1`（客户端提示「服务器参数出错」）。

## 证据路径

- 命运一服只读 `events.jsonl`（`2026-12-27T03:35:04Z–03:36:21Z`，`seq: 33/34/36/39/40/42`）：
  - `command type: 35001, bytes: 14` → `permit_reward_rejected type: 35001, code: 1, message: "Invalid permit id"`。
  - 14 字节 ETF 编码精确对应二元列表 `[permitId, level]`（`83 6c 00 00 00 02 62 <4B permitId> 61 <1B level> 6a`）。

## 根因

[gateway.mjs](../../../personal-server/game/gateway.mjs) 处理 `35001`（`req_permit_receive_free`）与 `35002`（`req_permit_receive_pay`）时直接执行 `Number(await etfArgument(request.data))`，仅能处理单元素/标量 `permitId`（如 `35005` 一键领取 `[1401]`）；面对真实客户端单档领取发送的二元 ETF 列表 `[permitId, level]`，`Number(...)` 转为 `NaN`，触发 `permit-service.mjs` 抛出 `GameError(1, 'Invalid permit id')`。

## 修复内容与影响范围

- [gateway.mjs](../../../personal-server/game/gateway.mjs)：`35001`/`35002`/`35005` 统一解包单值、`[permitId]` 及 `[permitId, level]`（`35001`/`35002`）并透传 `level` 参数。
- [permit-service.mjs](../../../personal-server/game/permit-service.mjs)：`claim()`、`claimFree()`、`claimPaid()` 支持可选 `level` 参数（兼容 `1..99` 等级号与 `>=1000` `levelTid`），指定时仅校验并领取该单档，未指定时保持原全量可领逻辑。
- [permit-receive.test.mjs](../../../personal-server/test/permit-receive.test.mjs)：补充真实 TCP 往返校验 `35001([1401, 1])` 单档领取、`35002([1401, 1])` 未购返 `25001` 及后续 `35005([1401])` 领取剩余 6 档。

## 验证等级

- **组件与临时 TCP**：`permit-receive.test.mjs`、`permit-period-discard-reddot-20261206.test.mjs`、`permit-dynamic-exp-reddot-repair.test.mjs`、`check:command-dispatch` 与 `npm test`（`fast`）全量通过。
- **部署**：推送 `origin/main` 后备份并部署至命运一服（`140.143.142.251`）。
- **APK 真机**：待用户在通行证界面点击单档领取复测确认。

## 防复发措施

- `permit-receive.test.mjs` 覆盖真实 TCP `35001([1401, 1])`、`35002([1401, 1])` 与 `35005([1401])` 完整链路，锁死单档二元 ETF 列表解码与幂等剩余领取行为。
