# LG30 公会数据读取导致登录配置出错

LG29 复发复盘。上次只核对 10507 和 91307，漏掉重连后 seq19 的 171。2027-01-02 15:45:32 一服 `data/events.jsonl` 连接 `6158c958-16f3-420e-a152-1081ab350a02` 前两条正常，15:45:33.221 唯一 errCode=5 来自 171，原服务无条件拒绝，旧测试反而断言缺口。`analysis/scratchpad/time-temple-20261108/project/2243463679245163800-GuildDataTable.data.lua.bin` 原型 2 和 5 给出 1/2/3 对应 base、simple、detail。补临时 TCP 批量取本公会、对手及缺失 ID，以及三种结构的解码断言。

修前两条断言复现 5。guild-society-service 按公会目录、模块 24、会长资料和成员战力榜返回请求块，缺失 ID 返回空块。`guild-society-service.test.mjs` 及 `guild-society-gateway.test.mjs` 17/17，`analysis/lg30-all.log` 全量 2632 通过，4 跳过，0 失败。客户端界面待用户验收。
