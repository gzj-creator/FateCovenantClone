# LG30 公会数据读取导致登录配置出错

LG29 复发复盘。上次只核对 10507 和 91307，漏掉重连后 seq19 的 171。2027-01-02 15:45:32 一服 `data/events.jsonl` 连接 `6158c958-16f3-420e-a152-1081ab350a02` 前两条正常，15:45:33.221 唯一 errCode=5 来自 171，原服务无条件拒绝，旧测试反而断言缺口。`analysis/scratchpad/time-temple-20261108/project/2243463679245163800-GuildDataTable.data.lua.bin` 原型 2 和 5 给出 1/2/3 对应 base、simple、detail。补临时 TCP 批量取本公会、对手及缺失 ID，以及三种结构的解码断言。

修前两条断言复现 5。guild-society-service 按公会目录、模块 24、会长资料和成员战力榜返回请求块，缺失 ID 返回空块。`guild-society-service.test.mjs` 及 `guild-society-gateway.test.mjs` 17/17，`analysis/lg30-all.log` 全量 2632 通过，4 跳过，0 失败。客户端界面待用户验收。

`origin/main@b77314c` 部署命运一服，`/var/backups/fc-b77314c/` 原文件、会话与双库在线备份。远端 17/17、双服务 active、五端口正常、18883 仅回环、双库 ok，重启后 journal 无 warning。用正式库只读数据在内存副本执行 171，900001、900002 均返回三个可解码块。15:59 最近一次用户登录仍为部署前的 15:45。
