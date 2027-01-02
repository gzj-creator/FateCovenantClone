# CB1 / GE5 船舱主线与龙息之地怪物

复发复盘。AR4 覆盖 10104 累计次数，未覆盖下一条 10105 的历史最高值。10105 → 6101 → progress_type 3 / data 11，目标 9。命运一服 700001 已于 14:30:29 领取 10104。83202 只写 114，需按实际非空人数维护 21 首块，不能把解锁格或反复移动当新增人数。先补旧档、领奖及移除守卫。

GE4 只测 75004 和移动推送。真机 `Info_2027_01_02- -14_30_06.txt` 点怪后 GuildExploreMapPreMonsterRTNode:106 → GuildExploreMapPreMgr:235 → GuildExploreMapPreScene:129，操作参数表被当作特效开关，第二参数 pos 为空，尚未发送 201。补 32/64 位调用链断言，复用原查看与确认回调，保留玩家确认后移动和发起战斗。

修前两条专项断言失败。cabin-service 在登录、放置前后按非零格数保存历史最高，gateway 向本角色发 2001。gameplay-gateway 原测试把推送当作后续响应，现逐帧验证角色、11 和人数后再换位。组件、临时 TCP 共 28+1 项通过，`analysis/cabin-dragon-final.log` 全量 2628 通过、4 跳过、0 失败。

GE5 使用原先绑定的 leftCb 打开怪物详情，确认后调用 _SurveyMonster。`tools/stage-dragon-monster.mjs` 核对 32/64 各 10928 个 TextAsset。安装前核对设备包、本地源包与独立备份，签名和哈希见 `apk/README.md`。用户授权 ADB 保数据覆盖，安装后 appId 10454、ceDataInode 2662625、deDataInode 2662774、初装时间 2026-11-10 21:33:03 保留。游戏内由用户操作，实际 201、结算和界面待验收。

LG28 真机冷启动 14:30:18 登录后进入 MainInfoForm、CampsiteRootForm 与公会探索，9010 领取 10104 成功。公会红包红点仍见独立的 `GuildRedEnvelopeActiveMgr:108` 报错。

`origin/main@07c1471` 已部署命运一服，`/var/backups/fc-07c1471` 留存原文件、会话和双库在线一致备份，远端专项 24/24。双服务 active，五端口正常，18883 仅回环，双库完整性 ok，重启日志无 warning。正式库只读解码 700001 模块 114 共 33 个非零位置，重登应补足 10105 的 9 人门槛，待用户领取。
