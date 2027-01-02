# AR3 圣器突破点击无响应

## 复发复盘与证据

AR1 修复 37060 碎片激活时手填 stage=1，测试只检查碎片与星级，漏掉客户端突破前遍历全部圣器的锻造属性。先补激活阶段、旧档重登与有效锻造保留断言，再修状态。

命运一服 data/events.jsonl 2027-01-02 10:14:22–10:15:14（北京时间）记录 400210 激活、37070 升至 40、37069 共鸣，期间无 37071。SQLite login_modules 模块 50 该件 stage=1、锻造计数全零，团长 52 级、392002 有 23 个，首突要求 5 级和 20 个。

analysis/scratchpad/time-temple-20261108/project 下 Artifact.lua 原型 7 初始化 forgeStage=0，37/60 构造阶段键。ArtifactMgr.lua 原型 7 在 Send 前调用 ArtifactAttr.ActLead，ArtifactAttr.lua 原型 23/8 遍历已持有圣器并读取 Forge 行 attr_lead。ArtifactTable 缺少 40021001，异常阶段可阻断发包。具体客户端堆栈待真机核验。

## 修复和验证

artifact-service.mjs 将新激活设为 0 阶。登录或读取持有项时，将缺少配置或计数全零的历史 1 阶回置 0，保留等级、星级和已有合法锻造。artifact-service.test.mjs 两条断言修前失败，修后含 400210 重登幂等及 23→3 扣料通过。圣器组件、战斗和临时 TCP 共 33 项通过。全量 2614 通过、4 跳过、0 失败。部署后需用户重登验收。
