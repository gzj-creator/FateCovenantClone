# CE1 冲锋型开场缺少 600 能量

## 圣器测试复发复盘

首次远端冒烟 105/106。前一次只移出两名英雄，仍会在第二回合结束前清场。一服 `artifact-battle.mjs` 在回合末检查施放，本地还在行动后检查。`GR2-fe49cfd/baseline` 用原线上代码重现同一失败。保留一服调度，专项改用 2010101 单人应战，继续严格断言团长 101、106 和气势同步。远端 `solo-1020601.log` 通过。

201 主线与 PvP 统一填 500，忽略 Profession[2] 和 Npc_Ability.profession_ab 的 120001026。AbilityDes 601509004 表示初始加成。`battle-engine.mjs` 按该能力在入场时加 600 并封顶 1000。`mission-fight-service.mjs` 和 `pvp-battle.mjs` 同步模拟值和战报属性 67。

`hero-skill-selection.test.mjs` 断言 2020601 未突破时主线及 PvP 两侧首招 2202060112、9005700 满能量和非冲锋 2010101 仍为 500。关联测试覆盖首轮击杀后的换目标和团长蓄势。五文件专项 106 通过，组件及临时 TCP 全量 `analysis/gr2-final-20261227.log` 2567 通过、4 跳过、0 失败。APK 画面待验收。

## 一服部署

2026-12-27 已推送 main fe49cfd、f2879ad。最终全量 analysis/gr2-release-20261227.log 2567 通过、4 跳过、0 失败。原文件及两库在线备份、smoke-final.log 位于 /data/game/realms/1/backups/GR2-fe49cfd，重启前 106/106 通过。服务及机器人 active，五端口正常，18883 仅回环，两库 integrity_check ok，启动至 local_server_ready，重启后检查时无 journal 警告。APK 待用户验收。
