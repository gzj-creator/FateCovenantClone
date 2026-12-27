# HP1 普通升星、武神蕾娜普攻、双方状态

## 普通升星

2026-12-27 PKR110 用户 0 同证书保数据覆盖成功。ADB 增量模式读取本地文件失败后使用流式覆盖，装后包 SHA256 和大小与 HP1 一致，原 appId、数据目录 inode 和首次安装时间保留。独立回退包见 `apk/README.md`。未启动游戏，升星定位仍待用户视觉验收。

用户反馈 639 普通升星界面三个“回复”。`analysis/scratchpad/time-temple-20261108/project` 的 `HeroUpStarForm` 通过 `_ndmHeroName.ShowName` 更新，`HeroNameExtraInfo` 才调 `_ndmPosition.SetDataByHeroTid`，`HeroPosition` 按 `hero_position` 设置文本和可见性。APK 的 `Android/ui/project/hero/cultivate.bundle` 内该节点名称为 HeroNameExtraInfo，实际脚本却为 HeroNameInfo。另两处同名模块绑定正常。

`tools/stage-hero-position.mjs` 校验表单、名称和定位组件双向引用，将偏移 3856720 的脚本绑定改成 HeroNameExtraInfo，调整长度、对象偏移和清单。回读 14356 个对象，其余对象及 resS 一致。签名包 11906 个非 META-INF 条目按大小和 CRC 对比仅 bundle 与 update.txt 变化，二者内容与 staging 一致。32/64 位脚本读取器回归各 10928 项。备份、签名和前置见 `apk/README.md`。待用户确认 0–5 星两个标签、切人、高星与缓存覆盖。

## 201 战报

蕾娜已解锁 3403050131 时原先仍发 1403050101 单目标。`analysis/scratchpad/decompiled-fighttable.lua` 39613 和 39620 的两行 AbilityShow 攻守均引用 slot4[313] 即 1688620148。`analysis/scratchpad/defeat-power-20261114/sub-first-language.bin` 的 609000048、601503134 支持主目标 100%、其余 25% 或强化 35%。现以 6403050101 播放，4403050163 强化选 6403050103，具体分工属兼容推定。101 主目标在前，106 溅射标为攻击目标，计算仍只走一次原钩子。新增测试修前 3 星实际收到初始 ID，修后 2/3/6/10 星主次目标与命中逐项一致。

`tools/read-fight-shard.mjs` 解上述 project 的 `FightTable.Buff.1..9.data.lua.bin` 得 5423 个唯一 tid。`readGeneratedDump` 读 FightTable.data 的 StatusEffect、Prompt，关联语言与 AbilityBuffDes。原 103 通路遗漏直接写入的属性及专属层。`modifier-report.mjs` 在双方动作及回合边界比较净增减，主被动分开，原五种已上报状态跳过。共熠 21349→1254→541、神决 21374→1273→554 有名称证据。攻击、防御、增伤、免伤按正负提示选代表行。其余为图标、类型、相邻效果组与驱散属性匹配的展示选择，具体原服施加行待实战对照。

| 专属 | Buff → StatusEffect | 描述图标 |
| --- | --- | --- |
| 灵犀协狩 | 21347 → 1252 | 148 |
| 撕裂 | 11164 → 1256 | 152 |
| 狐佑 | 21750、21751 → 3298 | 200 |
| 狐祈 | 21758 → 3299 | 202 |
| 断罪 | 22064 → 3232 | 52 |

103 专项验证双队、封顶刷新、消耗和死亡。临时 TCP 回归验证网关与双重攻击，旧断言把纯展示窗口计为施法，现按技能与 103 校验。`analysis/valkyrie-focused.log` 144 项通过，另 `battle-report-buff-change` 11 项通过。首轮烘焙随机订单断言失败，专项重跑通过，随后一次全量分片 7 进程退出 3221226505。最终 `analysis/valkyrie-final-20261227.log` 全量 2561，2557 通过，4 跳过，0 失败。真机待用户验收，动作内部瞬时增减只呈现净变化。

## 命运一服部署

推送 `origin/main@01b4fa0` 后从该提交打包。`/data/game/realms/1/backups/HP1-01b4fa0/` 保存原文件、game 和 bots 在线一致快照及 `smoke.log`。两库备份完整性 ok，远端隔离冒烟 105/105，四个发布文件逐字节一致。重启后服务 active/running，18880、18881、18882、19090 对外监听，18883 仅 127.0.0.1。两库在线完整性 ok，事件 `local_server_ready`，启动日志告警数 0。
