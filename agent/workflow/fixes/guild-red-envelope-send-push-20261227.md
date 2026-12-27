# RE2 公会橘包发送后重复点击报参数错误（`83102` 缺 `5180` 推送）与 `83104` 过期时间按秒误算修复

## 现象与触发

- 时间：2026-12-27 23:14–23:15（UTC+8，对应线上日志 `2026-12-27T15:14:50Z`–`15:15:24Z`）
- 玩家（`role_id=700001`，`guild_id=900001`）创建公会后由客户端自动触发 `83104`（`seq=22`）创建 12 个橘包 `[1,2,3,4,5,6,7,8,63,86,165,201]`，随后点击发送 `tid=1`（`83102` `seq=27`）和 `tid=6`（`83102` `seq=28`），服务端均已提交；但客户端界面未刷新，玩家继续点击发送同一橘包（`seq=30/33/34/36/37/39/40`）全部收到 `errCode=1`（`"Red envelope 1/6 is not available to send"`），弹出「参数错误」。
- 同时发现 `83104` 创建的 `tid=165` 与 `tid=201`（`RedEnvelop.expire=1`）在 1 秒后即被当作已过期从 `inactive` 移除。

## 证据路径

- 线上日志：`/data/game/realms/1/data/events.jsonl.1.gz`（连接 `c313030b-ee4d-4db5-9047-eeb82c463d3c`，`15:14:50Z`–`15:15:24Z`）
- 线上只读 SQLite：`/data/game/realms/1/data/game.local-only.sqlite`（`guild_red_envelopes` 表已有 `envelope_id=1 (tid=1)` 与 `envelope_id=2 (tid=6)`；`guild_activity_state` 的 `inactive` 中 `1/6` 已移除，且 `165/201` 因 `end_time = now + 1` 已过期消失）
- 协议资产：
  - `personal-server/assets/protobuf/guild_red_envelope.net.proto.bin`：`pb_guild_red_envelope_add_sync { envelope, count }`、`pb_guild_red_envelope_fetch_sync { id, role_id }`
  - `agent/workflow/interface-catalog/server-pushes.md`：`5180 sync_guild_red_envelope_add`、`5181 sync_guild_red_envelope_remove`、`5185 sync_guild_red_envelope_fetch`
- 配置表：`personal-server/assets/tables/GuildRedEnvelopeTable.data.lua.json.gz`（`RedEnvelop.expire` 分布为 `0: 106, 1: 10, 2: 1, 3: 6, 4: 5`，单位为天）

## 根因

1. **`83102` 缺少 `5180` 实时推送**：`guild-activity-service.mjs` 的 `case 83102` 提交后仅返回 `{ data: Buffer.alloc(0) }`、未返回 `pushes`。虽然 `gateway.mjs:2486` 已调用 `publishResultPushes(result.pushes, { kind: 'guild', guildId })`，但由于未产生 `5180 sync_guild_red_envelope_add` 推送，客户端既不会把新橘包加入可抢列表，也不会将已发出的 `tid` 从未发放列表中移除，导致玩家重复点击已发出的 `tid` 触发服务端 `CODE_INVALID (1)`。
2. **`83101` 缺少领完移除推送**：最后一份被领取（`finished=1`）时未推 `5181 sync_guild_red_envelope_remove`（大额未推 `5185 sync_guild_red_envelope_fetch`），导致同公会成员界面不同步。
3. **`83104` 过期时间单位错误**：`guild-activity-service.mjs:396` 将 `cfg.expire`（`1/2/3/4` 天）直接作为秒数加到 `nowSec`，导致带 `expire > 0` 的橘包（如 `165/201`）1–4 秒即过期。

## 修复内容与影响范围

- `personal-server/game/guild-activity-service.mjs`：
  - `83102` 发送成功后通过 `pushes` 广播 `5180`（`pb_guild_red_envelope_add_sync { envelope, count }`）至当前公会全部在线成员（含发送者）。
  - `83101` 领完最后一份时广播 `5181`（`pb_guild_red_envelope_info`），大额橘包附带 `5185`（`pb_guild_red_envelope_fetch_sync`）。
  - `83104` 将 `cfg.expire > 0 && cfg.expire <= 365` 按天换算为 `cfg.expire * 86400` 秒。

## 验证等级

- 组件测试：通过（`guild-activity-service.test.mjs` 断言 `83102` 返回 `5180` 推送且 `pb_guild_red_envelope_add_sync` 载荷完整、`83104` `tid=165` 的 `end_time === fixedNow + 86400`）。
- 临时 TCP 测试：通过（`world-boss-and-red-envelope.test.mjs`、`guild-society-gateway.test.mjs` 真实握手验证 `83102` 后客户端实时收到 `5180` 推送及 `909103` 重登持久化，15/15 通过，`npm run check:command-dispatch` 通过）。
- 部署验证：合入 `origin/main` 并部署命运一服后核验服务与端口。
- APK 真机验证：待用户在命运一服复测橘包发送与领取。

## 防复发措施

- 更新 `personal-server/test/guild-activity-service.test.mjs` 与 `personal-server/test/world-boss-and-red-envelope.test.mjs`，显式校验 `83102 → 5180` 推送与 `expire` 天数换算。
- 写入 `agent/workflow/fixes/BUG-MEMORY.md` 与 `agent/workflow/fixes/README.md`。

## 未验证项和已知边界

- 本轮同步排查了用户反馈的「公会任务『进入公会场景』不是完成态」：确认原表 `GuildActiveTable`（公会活跃任务与奖励行）尚未提取到仓库资产，当前 `guild-roster-service.mjs` 中 `pb_role_guild_active.active_finish` 仍为空、`21027/85501/85503` 按 R1 规则保持 fail-closed，待提取原表后统一补齐。
- APK 真机视觉与点击验收待用户完成。
