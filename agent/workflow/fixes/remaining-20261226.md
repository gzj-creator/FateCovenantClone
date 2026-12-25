# GE2 / FS2 / SR2 / W8 复发复盘

## 范围与验收

2026-12-26 00:58 UTC+8：`9f9073c` 已推送并部署命运一服，`/data/game/realms/1/backups/pre-9f9073c` 含原件、哈希、在线一致库和隔离冒烟日志（7/7）。钱包按提交增量保留线上既有 regularGiftGroupId 结构。服务 active、五端口正常、18883 仅回环，SQLite 完整性 ok；00:59:39 调度后复核 1074003/5/7/10 均 closed，13015 为 show，冻结榜 0 行、该期邮件 0 封。APK 仍待用户验收。

75001 玩家 type 0、state 1，透传形象与自身战力；拍卖 Lib 与发奖资源分离，未出价旧条目按 UID 更新，旧已出价条目保留结算，不将无效库号传给客户端。活动 1074 按期内收鱼流水分别冻结积分、特殊鱼尺寸榜，保留单独手领的上榜奖励；关闭通过 3304 暂停入口。13 族按 rank_score_reached 本服期内首达记录、榜门槛及方向冻结，按 SprintAward 发信；进程中断重试按冻结排名，不重复发信。不拿当前持久榜冒充旧期成绩。

模块 165 按角色真实付款日去重，修复首次 14 天后永久停止累计，保留历史位图、按剩余奖数封顶；这是本服兼容策略，非原服周期重置证据。模块 172、9132 记录补买目标日，重登按本角色订单补回；仍拒绝重复付款。未手工改库或补奖。

证据：`analysis/tmp/remaining.local-only.log` 专项 60 通过，公会专项 8 通过；`analysis/tmp/remaining-all.local-only.log` 全量 2540，2536 通过、4 跳过、0 失败，命令审计通过。临时 TCP、组件通过，部署另验，真机待用户验收。线上只读核对 13015 第 24 期角色 100001 在 267 榜记录值 1，配置 min_valid_score=100，不可据此补发；缺历史名次时不捏造。客户端本地 TreasureCfg 不在服务端改动范围。

GA2：旧拍卖测试仅验 UID 和价格，未验 107603 的 `res_tid`。同份日志 GuildAuctionGoods:102 对 Lib(101500) 索引失败。GuildAuctionTable.data proto 8 的 10101/10104 分别奖励 20400504/4591200 ×1。回归同时检查竞拍、重登和记录中的库号。

基线 7005a8d。先核 GE1、LT3、W7、冲榜与钓鱼记录。`analysis/tmp/login-23_38_30.local-only.txt` 中 FreeMoveRTMapNode:550 缺自己位置，旧测试只看 func_data，未验证 75001 role_list 的节点类型。`analysis/scratchpad/time-temple-20261108/project` 中 RTMapUIMgr proto 15 与根表明确 ROLE=0、OTHER=1；RTMapRoleMgr ACTIVE=1，RTMapGrid proto 21 解 extra_data。

命运一服 `events.jsonl` 显示 1074010 第22期 settlement handler 1074 缺失，关闭失败保持 running。旧冲榜回归仅覆盖 79104，不覆盖 13 族榜单结算。须断言跨期排除、失败重试读取冻结榜、奖励邮件防重、无参赛者不虚构名次。

12-23 23:51 的 40010 订单被旧 14 日锚点拒绝累计，91701 返回 310；补买 20809 成交后再次请求同日 16004 被防重。W7 验了 108 数量但未验 172/9132 的 add_day，且没有测试超过首个 14 日窗口。补买日期与实际支付日必须分账，不能通过重复扣款解决显示。
