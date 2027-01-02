# AR4 / PT4 / RA7 / DG15 圣器、推塔、武道会与觉醒

## 复发复盘与证据

命运一服 2027-01-02，data/game.local-only.sqlite 中 700001 的 linear_task 已领至 10103。10104 → TaskType 14501 → CountStatistics 13 扩展 3，目标累计升级 10。37070 只写模块 50，原回归只核材料与等级，漏掉 21 及 9010。回归覆盖历史存档、重复登录、批量升级和领奖。

DG9 只测空成本。data/events.jsonl 05:00:06、05:00:08 UTC 的 87616 均为 16 字节，成本不匹配。analysis/scratchpad/time-temple-20261108/project 的 FantasyEquipAwakeNode 原型 6、10 传 _stoneCostResL，碎片由服务端另算。补仅石头与伪造数量断言。

04:56–04:57 UTC 第 290 层连续单人失败，手选后同层单人胜。模块 9 共享阵容战力有 0 和几百的旧值。PeakTowerMgr 原型 62–66、116 读取历史阵容、power、层段系数和人数限制。原 803 只写预设，漏了推塔副本。避免覆盖玩家手选英雄。

RA6 只查报名。原 83307/8/9/11 固定空，缺少赛程、榜单和发奖。LineupTable 原型 112 对应 67/97/105，ArenaContestTable 本服和跨服阶段分别按原表。1159 的 187548001159 要求等级 58，955132601159 参数 351 未映射，按 MatchPvp.Type 1 的 start_day 作为本服工程推定。

## 修复与复验

- 圣器登录按现有等级合计补足历史累计，37070 按升级次数记账，使用 9010 验证领奖。87616 接受只选觉醒石或完整消耗清单，实际扣除石头和碎片。
- 模块 9 登录和 803 将当前预设单人战力同步到人员匹配的共享阵容。旧预设引用已失去英雄时跳过登录重算，防止 hero-intimacy-gateway 中 909103 超时。保留手选阵容。第 290 层胜负、源点穿戴动画待 APK 验收。
- 83303 分届入账，按 12:30 分界登记下一届，定时推进积分赛、三局两胜淘汰赛和排名邮件。保留 83301–83315 分发，gm-admin 覆盖新定时任务。三人测试覆盖跨服阶段、重开、发奖失败回滚和重试。当前仅使用一服报名池，多区互联未验证。1159 暂按 58 级且第 15 天开放。
- 组件和临时 TCP 专项 65/65。`analysis/contest-20270102-final.log` 全量 2630，2626 通过，4 跳过，0 失败。测试入口为 personal-server/test 下 arena-contest-login、artifact-service、fantasy-equipment-service、pre-lineup-power-service、cross-login-funopen-1066、hero-intimacy-gateway。

## 命运一服部署

`origin/main@027c6c4` 发布前完成 `/var/backups/fc-027c6c4/` 原文件、会话和 game、bots 在线一致备份，远端 smoke.log 65/65。重启后两服务 active，五端口正常，18883 仅回环，双库 integrity_check ok，服务日志无 warning 及以上记录。scheduler_job 的 arena_contest.round 无错误，第 7 届 3 人 9 场，第 8 届已报名 5 人。正式服晚间淘汰赛及发信待赛程推进，APK 待用户验收。
