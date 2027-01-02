# GT2 / GB1 / GA3 / GE6 / DG17 峡谷飞车结算、公会讨伐技能购买、公会任务自动开箱、龙息之地进战与半神淬炼负经验

## 现象与触发

2027-01-02 命运一服（`roleId: 700001`，连接 `e5ebeef9-1401-4dc0-bb17-5021ee230892`）用户反馈五项问题：

1. **GT2（峡谷飞车完成后提示配置出错）**：`11:04:10Z` `type: 83702`（`seq: 54`）进入小游戏 `tid=30` 后，`11:04:43Z` `type: 83701`（`seq: 55`，`payloadHead: "EgMIuQIIHg=="`，解码 `tid=30`、`pb_grand_tourer_mini_game_req{award_num: 313}`）被拒 `errCode: 5`（`Mini game settle rule is not recovered: pb_grand_tourer_mini_game_req`）。
2. **GB1（公会讨伐购买火球术等道具提示配置出错）**：`11:03:46Z`、`11:03:47Z` `type: 91311`（`seq: 45/46`，14 字节 ETF `[403300, 1]`）被拒 `errCode: 5`（`Guild boss item is not sold`）。
3. **GA3（公会任务获取的公会 BOSS 道具未自动打开）**：`11:07:09Z–11:07:12Z` `type: 85503`（`seq: 66/67/69`，`tids: [1],[6],[2]`）发放 `GuildActiveTable.Point.dynamic_award_id` 中的 `1631200`（公会 BOSS 技能随机箱）与 `1641200`（公会赛车道具随机箱），背包直接落入未开启箱子。
4. **GE6（龙息之地挑战不进入战斗画面，再次进入已战胜）**：`11:03:27Z`/`11:03:29Z` `type: 201`（`seq: 30/31`）与 `11:08:04Z`/`11:08:13Z` `type: 201`（`seq: 88/90`）发 `8300004` 后均未发 `207`，客户端未进战，重进 `75001` 时 `30017`/`100017` 已标记为 `defeated`。
5. **DG17（半神淬炼进度条显示 `-7800/1280`）**：升级至 16 级后经验条显示 `-7800/1280` 而非 `0/1280`。

## 证据路径

- 实时日志：`/data/game/realms/1/data/events.jsonl`（`2027-01-02T11:03:17Z–11:08:30Z`）
- 实时只读核对：`/data/game/realms/1/data/game.local-only.sqlite` `dungeon_activity_state`（`guild_explore_map` `defeated: [30017, 100017]`）
- 静态表与协议：
  - `GrandTourerTable.Const`（`award_item: 101500`、`award_num_range: [300, 450]`）与 `grand_tourer.net.proto.bin`（`pb_grand_tourer_mini_game_req`/`pb_grand_tourer_mini_game_rsp`）
  - `ItemTable.Item` `type=15`（`res_type=3300`：`103300/203300/303300/403300/503300/603300/703300`）
  - `ItemTable.Random_Box` `1631200`（`auto_open: true`、`draw_lib: 461` → `DrawGroup 141` → `303300/403300/503300/603300`）与 `1641200`（`auto_open: true`、`draw_lib: 462` → `DrawGroup 142` → `403002..406002`）；魔王讨伐战宝箱 `1511200/1521200/1621200` 均为 `auto_open: false`
  - `GuildExploreFightTable.Fight`（`8300001..8300005`、`8300101..8300120` 全部 `exit: false`）与 `fight.net.proto.bin`（`pb_fight_response.stm` 注释：“不能退出的战斗，后台就直接结算掉了”）
  - `FantasyLevelUp`（`360001..360016`：`lv 1=0, lv 2=200, ..., lv 16=7800, lv 17=9080`，`need_exp` 为累计总经验）

## 根因

1. **GT2**：`exploration-act-service.mjs:miniSettle` 对所有 `row.settle_bin !== 'none'` 直接抛 `GameError(5)`，未实现 `pb_grand_tourer_mini_game_req` 结算。
2. **GB1**：`guild-coop-tables.mjs` 的 `boss.skillItems` 仅包含占位 `3002`，遗漏 `ItemTable` 全部 7 个真实公会讨伐技能道具 `103300..703300`。
3. **GA3**：`resources.mjs:grantResources` 未展开 `Random_Box.auto_open === true` 的随机箱，导致 `85503` 等发放 `1631200`/`1641200` 时直接入包而不自动开出技能道具。
4. **GE6**：`activity-fight-response.mjs` 在 `Number(request.stm_type) !== 1` 时省略了 `pb_fight_response.stm`（全服其余 5 个战斗服务均始终包含 `stm`），而 `GuildExploreFightTable` 全部战斗 `exit: false`，客户端 `FightMgr` 因缺 `stm` 未切入战斗画面；同时 `exploreFight` 已在 `201` 持久化 `defeated`，导致重进时怪物已战胜；且 `exploreFight` 未透传 `request`（忽略客户端 `loc`）。
5. **DG17**：`fantasy-equipment-service.mjs:levelUp`（`87606`）把 `FantasyLevelUp.need_exp` 误当单级增量，每升一级执行 `remaining -= need`，将 `equip.level_exp` 清为 `0`/余数；客户端按 `equip.level_exp - FantasyLevelUp[level].need_exp` 计算当前进度，16 级即显示 `0 - 7800 = -7800 / 1280`。

## 修复范围

- `personal-server/game/exploration-act-service.mjs`：`miniSettle` 实现 `pb_grand_tourer_mini_game_req` 结算（按 `GrandTourerTable.Const.award_num_range[1]` 封顶发放 `101500` 星钻、累加 `play_times`/`today_play_count` 并同步模块 `145` `pb_weekend_bonus`）。
- `personal-server/config/guild-coop-tables.mjs`、`personal-server/game/guild-boss-service.mjs`：`boss.skillItems` 补全 `103300..703300` 全部 7 个真实技能道具，`buyItem` 透传 `{ codec }`。
- `personal-server/game/resources.mjs`：`grantResources` 自动展开 `Random_Box.auto_open === true` 且 `DrawGroup.lib_range` 完整可发放的随机箱（保留 `noAutoOpen` 逃生阀，不展开 `auto_open: false` 宝箱如 `1621200` 与 `Designated_Box`）。
- `personal-server/game/activity-fight-response.mjs`、`personal-server/game/guild-explore-map.mjs`：`activityFightResponse` 始终在 `pb_fight_response` 携带 `stm`；`exploreFight` 透传 `request`。
- `personal-server/game/fantasy-equipment-service.mjs`：`87606` 改为累计经验不减 `need`，新增 `normalizeLevelExp` 在 `87606`、`87615` 与 `ensureLoginState()` 幂等自愈存量装备的 `level_exp < curRow.need_exp`。

## 验证等级

- **组件与临时 TCP**：7 份专项测试文件 102/102 通过（含 `exploration-act-service`、`guild-coop-services`、`guild-society-service`、`guild-activity-service`、`camp-tower-destiny-pve-service`、`item-box-service`、`fantasy-equipment-service`）；`npm run check:command-dispatch` 通过（`unrouted: 0`）；`npm test --prefix personal-server`（fast 148 文件）875 项（pass 868 / fail 0 / skipped 7）。
- **部署**：提交合入 `origin/main` 后部署至命运一服并完成远端冒烟、五端口（`18883` 仅回环）、SQLite 完整性与重启日志校验。
- **APK 真机**：待用户真机复测确认五项界面与交互。

## 防复发措施

- `exploration-act-service.test.mjs`：覆盖 `83701` `tid=30` 发放 313 钻与 450 封顶。
- `guild-coop-services.test.mjs`：覆盖 `91311` 购买 `103300..703300` 全部 7 个 `ItemTable` `type=15` 技能道具。
- `guild-society-service.test.mjs`：覆盖 `1631200`/`1641200` 自动展开为真实技能道具且 `1621200` 不被误展开。
- `camp-tower-destiny-pve-service.test.mjs`：断言龙息之地 `201`（`stm_type: 0`）回包必含 `stm` 且 `207` 幂等。
- `fantasy-equipment-service.test.mjs`：覆盖 `87606` 累计 `level_exp >= curNeed` 与 `ensureLoginState()` 自愈 16 级 `level_exp=0 → 7800`。
