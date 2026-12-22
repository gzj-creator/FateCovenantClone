# HF1 / RA3 招募中断与兔兔助手复发复盘

2026-12-22 真机 `com.jzyx.ps` 的 `LogFiles/Info_2026_12_22- -22_31_34.txt` 和 `21_04_25` 会话，摘录见本地 `analysis/tmp/recruit-assistant-20261222.local-only.txt`。登录 909103 后，招募显示面包、页签无响应，未观察到抽卡请求。助手 88901 回调在 `PremiumAssistantMgr:493` 刷红点时中断，客户端日志没有记录 seq。

## 修前证据与复发原因

- 22:31:51 模块 10 的 `HeroDataMgr:99 → HeroFavorMgr:153/468/477/489/971` 读取 `breakCfg.max_favor_level` 失败。22:32:15 `HeroDrawBtnNode:936` 比较空上限，随后 `HeroDrawForm:684` 的 `curPlugin` 为空。只读核对一服 `login_modules`，100001 的模块 10 槽 9/10 已有 1200/60，槽 4 的 5040101、5040201 好感分别为 500/100，突破档却为 4/3。服务把英雄战斗突破写入好感档，`HeroTable.FavourBreak` 只有 0/1/2。此前低突破样本漏掉此边界。原先怀疑模块 89 的推断撤回。
- RA2 识别了外层两槽，但把首槽误定为空二进制，测试只验 `.length`，空串和空列表均通过。`CarnivalMgr:759 → CarnivalRes:52 → ResContainer:97` 对字符串执行 `ipairs` 失败，跳过第二槽。21:08:24 `AssistantCarnival:105 → CarnivalMgr:308/1500 → TimeKit:216` 因时间为空中断。字节码见 `analysis/scratchpad/time-temple-20261108/project/` 下 HeroFavorMgr、HeroDrawBtnNode、CarnivalRes。RA3 覆盖 RA2 首槽旧结论。

## 防复发

先断言高突破存档重登与赠礼的好感档合法，再从临时 TCP 解码原始 ETF 首槽，校验列表类型和 `pb_res_obj`，禁止先转 Buffer 后仅检查长度。

## 修复范围与验证

- `hero-favor-service.mjs` 读取已有合法档，新记录从 0 开始。对越界旧值，按总好感等级选择满足 `need_all_favor_level` 的最高配置档。这是存档兼容策略，原服迁移算法未知。100001 总好感 600 对应等级 8，越界两行均恢复到档 1，战斗突破独立保存。
- `exploration-act-service.mjs` 在登录事务内复用骰子同步，`gateway.mjs` 将资源槽编码为 ETF 列表。`hero-favor-service`、`exploration-act-service`、`exploration-act-service-remaining`、`recruit-service` 测试覆盖组件、SQLite 和临时 TCP。修前两个专项断言均失败，修后 69/69。真机需重新登录验证顶栏、页签和助手执行。
- TS2：干净 `f7550aa` 和修复版全量首次各失败 23 项，逐项比对测试名一致。记录见 `analysis/tmp/hf-ra-{baseline,all,final}.local-only.log`。Windows 两个套件先删库后关连接引发 EPERM，调整清理顺序。701/702 已有派发，补 `commandSupportOwners` 并重新生成审计。按 TD1、BF1、DH1、BB1 和 `Uid.Compose` 修正 104502 四阵营与塔层前置、645 图鉴、158 重复转碎片、509/512 原始位图、78202 爬塔预览与三服首个 ID。110201 改用确实缺处理器的表内奖励测试待发记录。仅修测试及审计，不改上述玩法。

全量 378 个测试文件，2515 项中 2511 通过、0 失败、4 跳过（缺可选充值与代金券客户端包）。命令审计 1407 条、未路由 0。

## 部署验收

2026-12-22 23:30（UTC+8），确认 origin/main 为 b73550e 后，命运一服备份目录 /data/game/realms/1/backups/pre-hf1-ra3-20261222T153027Z，含三份源码、SQLite 在线备份和 smoke.log。线上 gateway 存在额外功能，按已提交差异应用并保留线上其他代码。隔离副本专项 69/69，重启后服务 active、PID 2376849，18880/18881/18882/19090 公网监听，18883 仅回环，备份及正式库 integrity_check 均 ok，启动错误日志为空。APK 待用户重登验收。
