# LG29 登录配置出错复发

2027-01-02 14:57:54 真机 `Info_2027_01_02- -14_57_48.txt` 出现 ShowMsgView，命运一服 `data/events.jsonl` 连接 `867eecbf-f163-470c-8400-d87c1d349c7c` 的 10507/4 返回 5，紧接 91307/6 返回 310。14:58:17 同一连接 9010 领取 10105 成功。

复盘 `entry-display-config-error-20261111.md` 只覆盖 12。GD2 修正公会对决解码后触发登录自动进频道。`analysis/scratchpad/time-temple-20261108/project` 的 GuildDuelData 在匹配和进行阶段调用 ReqGetChannelIdAndEnter，MsgTable 的 TID_GUILD_DUEL_CHAT_CHL=16。旧服务一律拒绝跨服类型。先锁定 16 进频道、重登、错误频道隔离，以及 91307 同日重试不再发物品。

两条断言修前分别复现 5 和 310。message-service 按一服实际对阵双方和业务日分配五位频道尾号，与 guild-activity-service 共用 guild-roster-service 的对手查询。读取、写入、重登均核对成员与当前场次。guild-boss-service 同日重复申请返回原响应结构、空资源变更。message-service、message-gateway、guild-coop-services 和 six-fixes-20270102 专项 33/33，`analysis/lg29-all.log` 全量 2630 通过、4 跳过、0 失败。跨区互联及真机重登表现未验。

7c0064d 与 RA8 同批上线，部署见 [RA8](contest-reports-20270102.md)。15:16:56 真机重连成功进入 11600001（16），10507 和 91307 均无 errCode，后者 duplicate=true。10105 至 10108 已于 14:58:17–22 依次领取。
