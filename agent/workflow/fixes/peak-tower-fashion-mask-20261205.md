# FT1 熔岩之塔模型加载失败后挑战遮罩不消失

日期：2026-12-05（UTC+08:00）。工作树 `main@6305f52`，保留已有其他改动。

## 触发与证据

- PKR110、隔离客户端 `com.jzyx.ps` `1.55.090365`（362155，R2+代金券候选）。Android 输入窗口快照的全屏触摸目标为游戏，未见拦截点击的系统悬浮窗。真机截图和原始日志在 `%TEMP%/fate-tower-ui-b8961ae33be2462c9932435a650bb50d/`。
- `Info_2026_12_05- -15_33_44.txt:213`、`:421` 显示进塔时 `LoadingLead` → `GetFashionStyleId` → `GetLvTidByLv` → `ipairs(nil)`；`:255` 在点「开始挑战」时，`PeakTowerScene.lua:272` 的 `captainModel` 仍为空。登录属性汇总也走同一时装等级查找。命运一服 `1112/seq12` 有回包，故障窗口未观察到 `201` 开战请求。
- 一服角色 1 登录模块 110 的已存 `pb_fashion_data` 为 `080b120200101a04080b1001`：时装 11 正穿戴且有激活状态 `00 10`，`info_list` 却给它 `lv=1`。仓内结构种子模块 110 为空，现有 82602–82604 为受限入口；历史正等级的写入源未定位。
- 候选包双 ABI 的 `FashionTable.data.lua` 解出相同的 24 条 `Fashion`、10 条 `Lv`，全部等级行属于 25。时装 11 的男女基础样式均为 `400027`，既有基础属性仍有效。32/64 位原表 SHA256 分别为 `4d87133ba8a40d8c4d8cf67991a15da4945956b943511b3f6ccc8dbc0c1eec11`、`6110ebfa9a8ada911c29fba15ac86de291a070472df1dd689f18fa9de9313cd1`。

## 根因与修复

无等级配置的时装收到正等级，导致模型没加载；挑战函数启用 `_goMask` 后访问空模型，未到 `OnChallengeAnimOver` 关闭遮罩。修复 `909103` 共用的登录投影：已知无等级配置的时装不下发正等级，不论是否穿戴，令客户端回到基础样式与属性。保留同一 `info_list` 项以更新重登时仍在内存中的 `lvMap`。不改穿戴、激活位、合法时装等级、未知时装或 protobuf 未识别字段，不写存档，不跳过引导 226，不改 APK 或战斗规则。

### 上线后同症状复盘：1112 回包类型错误

- 真机在 2026-12-05 18:22:34（UTC+08:00）重进。`analysis/test-runs/fashion-tower-20261205/device.local-only.data/Info_2026_12_05- -18_22_34.txt:263`、`:271`、`:377` 记录点击后 `Challenge` → `IsCanInstantKill` → `GetPowerMul`，在 `PeakTowerMgr.lua.txt:1169` 抛出 `bad argument #1 to 'max' (number expected, got table)`；该次日志未再出现上述时装查找或空模型异常。
- 一服 `events.jsonl` 在 18:22:45.876 收到 `1112/seq12`，平均层为 0、人数为 0；该次点击窗口无 `201`。`analysis/scratchpad/time-temple-20261108/project/754175308395861200-PeakTowerMgr.lua.bin` 的原型 110 把回包直接存入 `avgLayer`，原型 69 将它传给 `math.max`。旧代码发单元素 ETF 元组 `[0]`，Lua 得到表，在发 `201` 前报错。
- 上次为何没拦住：FT1 修了登录时装投影，但演练只看 `1112` 成功和平均值；组件、临时 TCP 都把元组当成正确回包，没有按 Lua 调用方断言数值类型。这是触发同一按钮症状的第二个根因，不是时装回归。先改用例，要求空塔为整数 `0`、有进度时为聚合整数，临时 TCP 也断言解码为标量，随后只修 `1112` 序列化。
- `peak-tower-service.mjs` 改用 `encodeEtfInteger(summary.average)`。不改人数、平均值和取整算法，不改存档或 APK；两个新增断言在修改前分别收到 `[0]`、`[5]` 而失败，修改后空服回 `0`、多角色组件回 `7`、临时 TCP 回 `5`。

## 验证与防复发

| 级别 | 结果 |
| --- | --- |
| 修复前 | 临时 SQLite/TCP 用真机模块字节复现 `909103` 回 `11/lv=1`；见 `analysis/test-runs/fashion-tower-20261205/before.local-only.log` |
| 组件 | `personal-server/test/fashion-login.test.mjs` 覆盖无等级时装的错误正等级、合法时装等级、未知时装、激活状态、未知 protobuf 字段和幂等性；本地定向测试含临时 TCP 共 34/34 通过 |
| 临时 TCP | `personal-server/test/battle-peaktower-service.test.mjs` 验证 `909103` 登录/重登、模块 110 存档字节不变、`1112` 严格解码为整数；本地时装、塔与主线定向 47/47。日志 `avg-layer-red.local-only.log`、`avg-layer-green.local-only.log` 均在 `analysis/test-runs/fashion-tower-20261205/` |
| 发布演练 | 时装补丁使用一致性生产库副本（`integrity_check=ok`）两次登录，均收到 `11/lv=0`、穿戴/激活保留、模块 110 存档字节不变；当时只验 `1112` 的值，未验类型。第二次使用线上同版源码和隔离测试库，时装、塔与 `1112` 标量回归 15/15 |
| 正式一服 | 2026-12-05 18:16:24（UTC+08:00）向 `140.143.142.251` 的 `/data/game/realms/1/release` 直接发布时装修正，PID `1004193 → 1081654`，网关 SHA256 `584a4ddadee00040d6b69622d19bafb592fc127c913759ba4452691d07406d6b`。18:47:44 仅替换 `game/peak-tower-service.mjs` 并重启同一单元 `fate-covenant-realm-1@data-game.service`，PID `1081654 → 1103269`，文件 SHA256 `7c066e94755653b26d4e6aacd008c6fcc47a44be00e52be403855c7468d8be7a`。五端口及 SDK 健康检查正常，管理口仍仅回环。未改正式存档或 APK，未提交或推送 Git。第二次代码回滚件在 `/data/game/backups/peak-tower-avg-layer-20261205.KnjyyB5P/before/` |
| APK 真机 | 时装补丁后重登触发上述 `1112` 类型错误。第二次发布后截至 18:53:30 未观察到新登录或挑战请求；真机未验收，`201` 另见下文 |

### 尚未修复：开战 201 误分流

- 用线上同版网关与战斗服务、开启正式版的战报播放设置，在回环临时 TCP 完成握手、登录和 `1112` 标量 `0`；再按客户端 Lua 原型 28，发送第一层（`fight_tid=1010001`，`peak_tower_req.challenge_tid=1`）的 `201`，收到 `err=5`、无战报，服务记录 `Elite mission configuration is missing`。见 `analysis/test-runs/fashion-tower-20261205/peak-tower-live-candidate-tcp.local-only.log`；这是隔离复现，不是真机点击或生产存档写入。
- `peak_tower_req.challenge_tid` 与 `pb_elite_mission_req.mission_id` 都是字段号 1 的 varint。`mission-fight-service.mjs` 先调用精英识别，`elite-mission-battle.mjs` 按请求体能解码来识别，未依据外层 `fight_tid` 对应的玩法；爬塔请求就被当成精英关卡 1，且现有公共战斗入口未接爬塔结算。`1112` 修复不能替代此路径。
- 后续应按真实 `PeakTowerTable` 层到 `FightTable`/队伍链分流，不借主线或精英战报、不凭猜测写进度。回归至少覆盖真实形状 `1112 → 201 → 207`、同字段号的真实精英请求不串路由、败北/重复结算不误发，再在原真机验收。当前保留临时取证和此任务回滚件。

### 真机复现「配置出错」：开战分流

- 2026-12-05 19:00:45（UTC+08:00）真机重登 `140.143.142.251:19090`。设备 `LogFiles/Info_2026_12_05- -18_56_56.txt:259`、`:269`、`:277` 显示开始挑战已触发第一层战斗；一服 `events.jsonl` 与 `fate-covenant-realm-1@data-game.service` 日志记录 `1112/seq12`，随后 19:01:01、19:01:03 两次 `201/seq15,16` 都误进精英逻辑，返回 `err=5`、`Elite mission configuration is missing`；没有 `207`。这次弹窗不是启动时的 SDK「配置出错」，也不是透明遮罩拦截。
- 前两次为什么没拦住：模块 110 与 `1112` 已验证，但未把真实点击走到 `201` 战报和 `207` 结算作为发版条件。先补首层临时 TCP 回归，断言报表玩法、原敌阵、无提前通关和重复结算；资产不能仅查已有主线子集，必须追 `PeakTowerTable[1].fight → FightTable.Fight[1010001].def_team → Team[1010001]`。

恢复或新增模块 110 写入方时，先按目标 APK 的 `FashionTable.Lv.fashion` 核对 ID，再下发等级。避免只清遮罩、删穿戴或删整条 `info_list`；上线后需由用户重新登录、进塔、开始挑战及返回重进，并观察新日志。

按用户要求，真机确认后清理本次本地取证/测试临时文件，以及远程候选、演练副本和本次回滚备份。不清理正式数据、APK 快照或其他任务的备份。
