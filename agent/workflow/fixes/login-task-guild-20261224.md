# LT3 / G24 登录任务、公会子模块复发复盘

M24 全量失败复盘：`analysis/tmp/lt3-full.local-only.log` 和单跑 `mail-voucher.test.mjs:120` 在 Node 26.12/26.13 均复现。旧精度修复只保护 INSERT，UPDATE.run 仍转换连接的 lastInsertRowid=9007199254740993。增补单读与批量删除断言；此异常不是冲榜未结算的证据。命令审计同时受 Windows CRLF 影响，按 Git LF 文本计算摘要。

DP5 复盘：DP4 只断言 159 三队，未模拟开窗 `104702` 空列表后、首战前 `DestinyPveActFightMgr:236` 读取 `customPower`。同期 `209` 成功，`104702` 返回 0 行；`DestinyPveMgr` proto 34 读 serverData.power。需在首战前以 `10301` 同步战力，不伪造首通。另有 TreasureCfg 空值，单列待查。

`GuildTable.data` proto 47 显示 11 项并非完整功能表，12 为国度、13 为远征。`GuildExpeditionTable.data` proto 71 的 11 个阶段合计七日；原测试反而写死时间 1。回归必须验证第 13 项、完整时长和独立模块一致。

2026-12-23 真机 `analysis/tmp/login-23_38_30.local-only.txt`，登录 `909103` 后反复出现 3-4 红点，`9010(10001)` 仅回放到 10060。LT1/LT2 只验模块 90 首槽，没验它的上游：模块 140 的列表使 EliteMissionMgr:85 DecodePB 收到 table，:470 对 nil missionID 运算，CommonTaskMgr:71 构造普通任务时中断，尚未执行主线解析。需在真实 TCP 重登前注入旧单槽列表，直接检查 ETF 类型及进度。

同一日志 GuildRacingMgr:136 收到 table，GuildRedEnvelopeActiveMgr:201 对 nil 遍历。此前只检查独立公会模块，未检查模块 24 内嵌 func_data 第 8 和第 1 项。新建与旧公会都需验证。远征 IsPlayRunning:145 比较 nil；登录占位时间均为 1，不能视作有效赛程。

## 修复与验证

部署：`d8b76eb` 推送 origin/main 后，命运一服备份 `/data/game/realms/1/backups/pre-lt3-d8b76eb`（原文件、baseline、SQLite 在线备份完整性 ok）。线上 gateway 与 6b597b9 已有差异，保留宠物、公会 Boss、塔战等既有逻辑，只应用本提交网关增量；网关全文摘要与 main 审计基线不同。隔离副本初次缺 admin，补齐后 `smoke2.log` 5/5。2026-12-24 00:35 UTC+8 重启，active、五端口（18883 仅回环）、SQLite integrity_check ok、local_server_ready，未做 APK 真机验收。

140 新写使用单 binary，网关兼容存量单槽，不改 9010 发奖。模块 24 对新建和旧 11 槽登录补齐红包、赛车、国度基础结构、远征；远征沿用本服原周锚点，101601 与登录共用分段。回廊仅在窗口内空层请求且角色战力正数时追加 10301，采用与战斗回包相同的角色战力来源，不声称恢复原服计算公式。邮件更新启用 BigInt，审计摘要统一 LF。

组件及临时 TCP：先复现 140 容器和公会创建失败；`analysis/tmp/lt3-focused.local-only.log` 47/47，邮件专项 10/10，`analysis/tmp/lt3-after.local-only.log` 全量 2532、通过 2528、跳过 4、失败 0。部署单独核验，APK 待用户冷启动及挑战验收。

未关闭：龙息地图实体、拍卖 Lib、回廊 TreasureCfg、限时榜结算邮件、垂钓结束后入口、特惠周期及补买显示。命运一服 1074010 第 22 期关闭于 12-23 23:59（UTC+8），23:38 登录仍在窗口内；40010 同期日志显示返利周期关闭、补买日 20809 已成交。未改订单、补发奖励或重置周期。
