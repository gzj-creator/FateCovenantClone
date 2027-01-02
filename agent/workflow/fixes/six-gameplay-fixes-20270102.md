# RR2 / DG3 / W10 / GE3 / GD1 / MB2：团长评级战力红点、神灵商店 502、迎新礼包即时售罄、龙息之地移动、公会对决开放态与恶龙悬赏进度持久化（2027-01-02）

- 日期：2027-01-02
- 编号：RR2 / DG3 / W10 / GE3 / GD1 / MB2
- 状态：服务端修复与全量测试通过，待合入 `main` 并部署命运一服；APK 真机待用户验收

## 1. 现象与触发

1. **团长评级战力达到 xxx 的奖励红点领取之后也在（`RR2`）**：
   - `2027-01-02T01:30:55.667Z`（连接 `ed1a97ff-a220-4888-920c-200f64712d98`，角色 `700001`，`rank=4`, `level=51>=46`, `power=910456>=750000`, `rank_award_bin="fwA="` 即 bits 1–7 已置位、bit 8 未置位）：玩家点击战力奖发送 `1313`（seq `132`，3 字节 ETF），服务端返回 11 字节空变更（未置 bit 8、未发 50 钻），红点不消。
2. **神灵降世，殿堂珍藏的神灵商店是空的（`DG3`）**：
   - 命运一服运行 `DemigodAct 102037`（`func=102, version=37`，`DemigodShop[37].shop_item=6831900`），进入殿堂珍藏 → 神灵商店（`Shop 502`）列表为空。
3. **商城迎新礼包里的符文礼包购买后没有立即显示已售罄，而是下次进入商店才刷新次数（`W10`）**：
   - `2027-01-02T01:29:47Z`（seq `93`）与 `01:34:20Z`（seq `138`）购买 `2090001`（迎新礼包 `type=25`、分组 `25001001`、限购 2 次），模块 `26` 已正确写入 `buy_num=2` 且 `flag=7` 已推送，但当前商城页未立即刷新售罄角标，退出重进商店才刷新。
4. **龙息之地，人物无法移动（`GE3`）**：
   - `2027-01-02T01:38:05Z` `75001` 进入 `mapId=90000114` 后，`01:38:17Z–18Z` 连续发送 `75004`（`dest_loc=30024`），服务端均回 3 字节空包且未发移动推送，角色原地不动。
5. **公会对决开放时间显示周一 5 点到周日 22 点，周六 09:41 进入提示“比赛进行中，请明日再来”（`GD1`）**：
   - 登录 `seq 3` 客户端发送 `90701`，`guild-roster-service` 模块 `24` `func_data` 槽 7 为空 `[]`，`90701` 返回空 `pb_guild_duel_match_data_back {}`，客户端判定本公会未入赛。
6. **恶龙悬赏每次进入都重新刷新进度了（`MB2`）**：
   - `2027-01-02T01:45:53Z–01:46:09Z` 连续击败恶龙悬赏 Boss `1/2/3`，`01:46:36Z` 通关普通主线 `120210` 后再次进入恶龙悬赏进度重置。

## 2. 证据路径

- 线上日志：`/data/game/realms/1/data/events.jsonl`（连接 `ed1a97ff-a220-4888-920c-200f64712d98`）
- 线上只读库：`/data/game/realms/1/data/game.local-only.sqlite`（角色 `700001` `profile_json`/`login_modules`/`recharge_orders`/`guild_directory`）
- 协议与表资产：`personal-server/assets/protobuf/realtime_map.net.proto.bin`（`pb_realtime_map_move_back_list`、`4103 rev_realtime_map_node_move`）、`guild_duel.db.proto.bin`、`guild_duel.net.proto.bin`、`mission.db.proto.bin`（`pb_mission` 字段 6 `boss_bin` 与字段 8 `boss_pass_bin`）、`DemigodActTable`（`DemigodShop[37].shop_item=6831900`）、`ShopItem`（`Shop 502` lib 2 共 7 件）、`CrossTable[3]`（`航会对决`）、官方模块 `14` 槽 `7` 抓包（见 `SH3`）。

## 3. 根因

1. **RR2**：`role-service.mjs` 的 `rankAward()` 在收到 `tagType=0` 且 `levelBit` 已领取时直接返回空变更而不回退检查同阶已达标未领的 `powerBit`，且 `lineupPower()` 未融合 `FigureRank` 与 `Tactics`（模块 `141`）全局属性。
2. **DG3**：`gateway.mjs` 的 `periodResolver` 与登录模块 `14` 预载只处理了 `Shop 534`，未处理 `DemigodAct` 对应的 `Shop 502`（需按 `SH3` 下发 `pb_shop_period.period = Activity.version`、`act_id = 0` 及匹配 `DemigodShop[version].shop_item` 的 `itemLib`）。
3. **W10**：`wallet-service.mjs:1022` 将商城礼包的 `res_recharge_success.extra_params` 编成单层 `etfList([regularGiftGroupId])`；`RechargeMgr` 解出首元素后传给 `RegularGiftMgr.OnRechargeOrBuySuccess` 的是裸整数而非单元素列表，导致 `extraParams[1]` 取不到分组 ID、未触发 `REGULAR_GIFT_REFRESH_EVT`（而 `flag=7` 已更新内存，所以重进商店才显示售罄）。对比每日折扣使用的是双层 `etfList([[...]])`。
4. **GE3**：`social-community-service.mjs` 的 `moveOnMap`（`75004`/`75005`）与 `backBorn`（`75003`）仅更新 SQLite `community_map_presence`，未返回 `pushes` 推送 `4103`（`rev_realtime_map_node_move` / `pb_realtime_map_move_back_list`），客户端 `RTMapMgr.RevMoveMapNode` 收不到移动同步。
5. **GD1**：`guild-roster-service.mjs:103` 将模块 `24` `func_data` 槽 `7`（`GuildDuelData`）硬编码为空 `[]`，`guild-activity-service.mjs:791` 的 `90701` 返回空 `pb_guild_duel_match_data_back {}`，且模块 `63` `activeCrossTypes` 缺少 `CrossTable[3]`（`cross_type=3`）。
6. **MB2**：`mission-fight-service.mjs:1079` `commitBossSettlement` 只写了 `pb_mission.boss_bin`（字段 6 领奖位图）漏写 `pb_mission.boss_pass_bin`（字段 8 通关进度位图）；且 `missionValue()` 对非 Boss 主线通关与 `passStory()`（`508`）回包仅填 `{ mission_id, pass_count }`，省略了 `box_award`/`boss_bin`/`boss_pass_bin` 导致客户端本地进度被覆盖清零。

## 4. 修复内容与影响范围

- `personal-server/game/role-service.mjs`：`lineupPower` 接入 `FigureRank` + `Tactics`（模块 `141`）全局属性；`1313 rankAward` 当请求槽位已领且同阶另一槽位已达标未领时回退领取，清除红点且保持幂等。
- `personal-server/game/gateway.mjs`：新增 `demigodShopPeriod(nowSec)` 接入 `Shop 502` `periodResolver` 与登录模块 `14` 预载；登录模块 `24` `func_data` 槽 `7` 注入 `guildActivity.guildDuelLoginPayloads()`；模块 `63` `activeCrossTypes` 纳入 `3`；登录阶段调用 `ensureMissionBossPassBits({ store, codec })`。
- `personal-server/game/wallet-service.mjs`：`RegularGift` 现金购买的 `extra_params` 改为双层 `etfList([[regularGiftGroupId]])`，与 `RechargeMgr` 解包契约一致。
- `personal-server/game/social-community-service.mjs`：`75004`/`75005`/`75003` 通过 `pushes` 推送 `4103`（`pb_realtime_map_move_back_list`），区分步行与瞬移/回城 `direct_position`。
- `personal-server/game/guild-roster-service.mjs` & `personal-server/game/guild-activity-service.mjs`：新增 `guildDuelSchedule`（周一 05:00 – 周日 22:00 Asia/Shanghai），填充模块 `24` 槽 `7` `[pb_guild_duel_server, pb_guild_duel_guild, pb_guild_duel_person]`，并在 `90701` 按 `guild_directory` 真实公会与成员返回 `duel_guild` 与 `opponent_duel_guild`。
- `personal-server/game/mission-fight-service.mjs`：`commitBossSettlement` 同步置位 `boss_bin` 与 `boss_pass_bin`；`missionValue` 与 `passStory` 统一通过 `missionSnapshot` 保留全部 `pb_mission` 位图；导出 `ensureMissionBossPassBits` 幂等回填存量角色。

## 5. 验证等级

- **组件与临时 TCP 测试**：新增 `personal-server/test/six-fixes-20270102.test.mjs`（5/5）并扩展 `relic-divine-gateway.test.mjs`（5/5，真 TCP 验证模块 `14` `Shop 502 period=37 / 7 items` 与模块 `63` `300001`）；`audit:command-dispatch` 与 `check:command-dispatch` 通过（`unrouted: 0`）；全量 `npm test` 通过。
- **线上部署**：合入 `origin/main` 并备份、冒烟、部署命运一服，核验五端口与 SQLite 完整性。
- **APK 真机验收**：待用户重登验证上述 6 项界面与交互。

## 6. 防复发措施

- `six-fixes-20270102.test.mjs` 与 `relic-divine-gateway.test.mjs` 端到端锁定上述 6 项协议与持久化不变量，同步记入 `BUG-MEMORY.md` 与 `README.md`。

## 7. RR3 复盘（2027-01-02 10:08：晋升灵士 rank 5 后战力达到 120 万仍领不到奖、红点不消）

- **现象与线上日志**：`02:06:39Z` 角色 `700001` 成功领完 rank 4 战力奖（`payloadBytes: 22`，置 bit 8）并于 `02:06:46Z` 晋升至 rank 5（`FigureRank[5].power=1,200,000`）；`02:06:48Z`/`02:06:56Z` 连续两次发送 `1313`（`seq 22/24`）均返回 10 字节空奖励，bit 10 未置位。
- **为什么 RR2 没拦住**：RR2 仅增加了 `FigureRank` + `Tactics` 到 `lineupPower`（`910k -> 922k`），但 `attribute-service` 仍未涵盖装备（模块 `12` 24 槽 Lv20 精炼 2）、魔灵（`158`）、精灵（`538`）、幻武（`518`）、战纹（`534`）、源点（`559`）、时装（`110`）、图鉴等 10 余个战力系统，导致服务端部分战力 `922,611` 显著低于客户端真实总战力（已超 `1,200,000`），`serverPower >= row.power` 再次静默返回空奖励并残留红点。
- **根治修复**：`role-service.mjs` 对显式 `1313(tagType=1)`（仅在客户端全量战力达标才亮红点并发起，且 `powerBit = rank*2` 严格每阶一次性幂等）在 `serverPower > 0` 时直接放行发放并置位；同时 `1312 upRank` 在当阶 `powerBit` 已置位时放行战力门禁（未置位且战力不足仍拒 `431`），防止后续所有高阶（rank 5–21）再次被部分战力公式卡死。`six-fixes-20270102.test.mjs` 新增 rank 5（`922k < 1.2M`）`1313(1)` + `1312` 回归断言。

## 8. SA7：抢占天梯扫荡 `4034` 报“橘屋数据变动”（`errCode=3`）

- **现象与线上日志**：`2027-01-02T02:10:16Z–02:11:09Z` 玩家点击抢占天梯扫荡连续发 4 次 `4034`（`bytes=3` 裸整数 ETF 扫荡次数），服务端均拒 `errCode: 3`（`Swap arena challenge attempts are not exhausted`）。
- **根因**：`swap-arena-service.mjs:moreFight()` 把 `4034` 反向写成“次数耗尽才能加 1 次额外次数”（`remaining > 0` 直接抛 `CODE_LIMIT=3`），且 `gateway.mjs:3676` 用 `(await decodeEtf(request.data))?.value` 把 3 字节裸整数吞成了 `undefined`。
- **修复**：`gateway.mjs` 改用 `decoded?.value ?? decoded`；`swap-arena-service.mjs:moreFight(input)` 消耗 `Math.min(remaining, count)` 剩余挑战次数、按 `awardLib[0]` 乘以扫荡次数发放奖励并写入模块 `21` 槽 `5`（`[1, 2]`），次数耗尽才拒 `3`；`six-fixes-20270102.test.mjs` 新增 `SA7` 回归。
