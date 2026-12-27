# GR2 全员 UR 首次打开空白、显示第三期和 600 目标点

## 复发复盘

GR1 修正了 17 到 1035 的映射，但 `item-growthroad-gateway.test.mjs` 先写解锁位再重新登录，甚至要求初次登录暂停 17001。漏掉了同连接解锁，和 A7 的七日指引属于同类问题。

本地 `analysis/scratchpad/time-temple-20261108/project/` 中 ActivityMgr 原型 6 在暂停时跳过并行活动 LoginParse。GrowthRoadMgr 原型 1、20 从并行载荷建立 infoMap，GrowthRoadForm 原型 6、11 按此表初始化期数。仅测试 53696 无法发现缺失。先断言首次 909103 模块 92 可解析第 1 期，再修登录视图。

## 修复与验证

`gateway.mjs` 仅在 GrowthRoad 已下发且服务端处于 running 时跳过 function_locked 造成的登录暂停。保留运营暂停。首次登录断言修前失败，修后临时 TCP 首登、解锁后 69002 和重登通过。更新命令审计中的网关摘要。

一服 700001 的 growth_road_state 为第 1 期、已领取进度 0。用户看到的第三期和 600 点与库中记录不符，具体画面待 APK 验收。五文件专项 106 通过，全量见 `analysis/gr2-final-20261227.log`，2567 通过、4 跳过、0 失败。

## 一服部署

2026-12-27 已推送 main fe49cfd、f2879ad。最终全量 analysis/gr2-release-20261227.log 2567 通过、4 跳过、0 失败。原文件及两库在线备份、smoke-final.log 位于 /data/game/realms/1/backups/GR2-fe49cfd，重启前 106/106 通过。服务及机器人 active，五端口正常，18883 仅回环，两库 integrity_check ok，启动至 local_server_ready，重启后检查时无 journal 警告。APK 待用户验收。
