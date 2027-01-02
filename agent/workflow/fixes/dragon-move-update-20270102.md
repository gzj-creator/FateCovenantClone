# GE4 龙息之地移动复发

GE3 只验证生成 4103，遗漏客户端处理函数。命运一服 data/events.jsonl 在 2027-01-02 10:44:46–47（北京时间）收到 75004，目标 30024、20027，用户反馈仍在原地。空应答的帧长无法证明是否下发推送。

analysis/scratchpad/time-temple-20261108/core/Port.lua 原型 50 调用 RevMoveMapNode，project/RTMapMgr.lua 原型 21 直接抛出未实现异常。原型 22 经 4104 调用 UpdateDecorations，GuildExploreRTMap.lua 原型 2 解码 extra_data，RTMap.lua 原型 30 的 UPDATE_TYPE.MOVE=2，原型 10 执行 MoveNode。先在临时 TCP 加入双层解码断言，覆盖实际移动入口。

全量回归另发现旧测试依赖过期。烘焙结算模拟需要 globalStep、ranking、roleStep，精英招募应保留 R10 心愿权重，GM 英雄数值测试需隔离 RR2 团长评级加成。

social-community-service.mjs 的移动、传送、回出生点共用 4104 MOVE=2，保留角色、位置、路径与直接定位标记。camp-tower-destiny-pve-service.test.mjs 临时 TCP 修前收到 4103，修后解出 4104、30024 和两个路径点。six-fixes-20270102.test.mjs 覆盖三种移动。连同 rank-service、gm-admin、recruit-pool-restrictions 测试共 40 项通过，全量 2614 通过、4 跳过、0 失败。APK 移动表现待用户验收。
