# GA1 公会活跃与雇佣营地

DT1 复发复盘。上次仅修 pit-lord 的测试收包，遗漏好友 20007 和商店 1203，整套测试 analysis/ga1-all.log 记录了错误解码和 seq 缺失。两个 TCP 用例均须确认统计推送 2000 和请求序号。公会 BOSS 91309 后同样须明确验收 6101 再读下一帧。

进入场景、收发橘包和收获后任务未完成，首次收获可能为空。RE1 只断言了 5180 广播，PT7 只覆盖爬塔首次计时，均未检查角色 6101、重登和营地上阵时刻。先补 guild-society-service.test.mjs 的独立进度、批量回滚和跨日断言。

证据见 personal-server/assets/tables/GuildActiveTable.data.json.gz 的 Point、Award 及来自 GuildTable 的 SpecialTask，assets/protobuf/guild_active.*，analysis/scratchpad/defeat-power-20261114/sub-first-language.bin 的 667147、668299、667169，以及 HeroLeaseTable.Hook 17–19。原先模块 24 第二项固定为空，85502 误读外层日汇总，收获游标首次从请求时刻开始。

## 修复和证据

- `game/guild-active.mjs` 在业务事务内写 `guild_active_roles`，角色维度按业务日、周一刷新。网关重登填充模块 24 的 `func_data[1]`。角色 6101 对应进度，85503 领取任务奖励和积分并写日常 2407 的 64/40，85501 领取周档 201–204，85502 查明细。`GuildActiveMgr` 原型 20、24、25 对应周档按 tid % 100、任务按 tid 取位。批量失败回滚。
- 已接通 21023 场景、83101/83102 收发橘包、78201 营地、91309 公会 BOSS、91201 赛车、91604 夺宝采集、89319/89302 宝箱、90001 竞猜。收发共用一次，发包时保留 5180。旧日志不回填，未代玩家领取橘包。
- `HookGuildCampData` 原型 0、1、4、6 和 `HookBaseData` 对应 `type * 100000 + quality * 1000 + star`，每个槽按完整周期产出乘经过秒数再除以周期，取整。预览与登录不消耗收益，收取后清缓存。未放英雄的空槽跳过。
- `GuildTable.SpecialTaskType` 的 666549–666551 对应 BOSS 道具、赛车道具、夺宝挂机秒数。91303 按 Skill 有道具配置的技能计次，91623 按实际攻击 tick 累加并私推 9182，21027 据进度领特殊贡献。既有 BOSS 技能处理未覆盖完整道具消耗。91203 赛车道具和 90704 对决仍缺结算，无法累计这两项。动态奖励用 Point 2/3 的脚本与 FunOpenTable 1217/2004 对应关系推定，原脚本等价性、特殊贡献刷新周期和真机显示待核。
- `analysis/ga1-verified.log` 的烘焙 111012 曾随机抽到原模板 10001。`bakingGenerateOrder` 有放回抽取，修正 `minigame-act-service.test.mjs` 的 111012、111008 和 111013 断言，固定旧时间并校验新生成时间、提交次数或有效期。

## 验证

组件和临时 TCP 专项 129/129，见 `analysis/ga1-release-focus.log`。覆盖 5180 与 6101、重登、9182、营地首收和重复收取、跨日跨周与批量领奖。全量 `npm run test:all` 2595 项，2591 通过、4 跳过、0 失败，日志 `analysis/ga1-release.log`。APK 真机待用户验收。

`origin/main@3243e43` 已部署命运一服。备份 `/data/game/realms/1/backups/ga1-3243e43/` 含原文件、两个 SQLite 在线备份与 `smoke.log`。远端冒烟 29/29，9 个发布文件 SHA256 与提交一致。服务 PID 1472884，重启后五端口就绪，18883 仅回环，两库完整性均 ok，服务日志 `local_server_ready`，启动后 journal 无 error。
