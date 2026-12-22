# FO1 56 条已证 FunOpen 规则未接入业务及主线通关未实时对账

日期：2026-12-22（Asia/Shanghai）。基线：`0287e0e`（`main`）。

## 现象与触发

- 新号 `300001`（`17607270093`）执行「直入主题」（`111` seq 12 / `112` seq 13，`VeteranConst[2]` → `level=8, exp=40, mission_id=20204`）并重登后，反馈「新号队伍都跳过了，队伍还要通过 3-3 才能打开，而且冒险也没开」。
- `300001` 在 `2026-12-22T07:57:14Z` 挑战 `2-5`（`20205`），2 回合战败（`result: 2`）。

## 证据路径

- 只读数据库 `/data/game/realms/1/data/game.local-only.sqlite`：
  - `role_id = 300001` 的 `login_modules[3]`（`res_fun_open_login`）在 `1001..1035` 仅开放 `[1003, 1004, 1015, 1016]`，远少于 `100001`。
  - `login_modules[8]` `mission_id = 20204`；`resources` 仅有体力 `100012900=115` 和垂钓饵 `821202=25`，无金币/经验书。
  - `heroes` 持有 `2010101/2010201/1020601/2020601` 四名 1 级英雄，但 `lineups` 仅上阵 `2010101/2010201`。
- 实时日志 `/data/game/realms/1/data/events.jsonl`：
  - `07:56:51.092Z` `112` 后重登 `07:56:51.338Z` `909103`，客户端未再发 `7000` 请求开启 `1005/1007/1020/1021` 等功能。
  - `07:57:16.442Z` `mission_fight_started`：`missionId=20205, prev=20204, result=2, rounds=2`。
- `personal-server/config/fun-open-rules.json`：
  - 57 条 `evidence_gap` 规则原因为 `assert_condition_mapping_not_enabled_for_business_rule`；其中 56 条（排除含 `null` 断言的 `1130`）均为 `target=1` 且其全部断言 `status='ready'`，含 `1005`（`mission>=20205`）、40 条 `955132601007`（`mission>=30203`，如 `1007/1008/1009/1010/1011/1012/1013/1014/1018/1020/1021/1025/1031/1032`）、`1023/1244/1251`（`30204`）、`1024/1027/1098/1108/1378/1379/1570`（`30205`）、`1046`（`lv>=10 && 30203`）、`1064`（`day>=3 && lv>=25 && 80208`）、`1142`（`30201`）、`1242`（`30202`）、`1265`（`80210`）。
- `personal-server/game/gateway.mjs:1106-1114`：`mission.progress` 仅在跨越 `30203` 时对 `only: 1413` 调用 `reconcileModel`，其余主线门槛功能通关后不会实时对账并推送 `7201`。

## 根因

1. `fun-open-rules.json` 有 56 条字节码已证 `target=1` 规则仍停留在 `assert_condition_mapping_not_enabled_for_business_rule`，导致 `features.reconcileModel()` 在登录、升级和通关时永远不会自动开启它们（包括 `1005` 2-5 和 `1007/1020/1021` 等 40 条 3-3 功能）。
2. `gateway.mjs` 的 `mission.progress` 事件监听器硬编码了 `{ only: LINE_FIRST_RECHARGE_FEATURE_ID }`，主线推进时不会对账其他已就绪的功能开放规则或推送 `7201`。
3. **非 bug（原表规则，按 R15 保持不变）**：`VeteranConst[2]`（「直入主题」）原表确实将 `mission_id` 设为 `20204`（2-4）、`new_role_lv=8`、`new_role_exp=40`、`mission_energy=120`；`res_pkg=41` 原表明细未恢复，按 R15 不伪造资源。

## 修复内容与影响范围

- `personal-server/config/fun-open-rules.json`：启用 56 条 `target=1` 且全部断言 `status='ready'` 的规则（`ready: 186 -> 242`，`evidenceGap: 337 -> 281`），保留含未证断言 `null` 的 `1130` 为 `evidence_gap`。
- `personal-server/game/gateway.mjs`：`eventBus.on('mission.progress')` 改为在 `completed > previous` 时执行全量 `features.reconcileModel(model)` 并仅在 `added.length > 0` 时推送 `7201`（`extraForOpen` 继续按 `funId` 为 `1413` 等补充数据）。
- `personal-server/test/fun-open-rules.test.mjs`：更新 `summary` 与 `1005/1007/1020/1021/1130` 断言，并新增逐关阈值推进测试（`20204 → 20205 → 30201 → 30202 → 30203 → 30204 → 30205`）。

## 验证等级

- **组件与临时 TCP**：运行 `fun-open-rules.test.mjs`、`command-fun-open-gates.test.mjs`、`feature-rules.test.mjs`、`tutorial-skip.test.mjs`、`line-first-recharge.test.mjs`（见本轮运行结果）。
- **部署**：合入并推送 `origin/main` 后备份上线命运一服，校验服务、五端口与 SQLite。
- **APK 真机**：待用户通关 `2-5`/`3-3` 后复测实时解锁与重登一致性。

## 防复发措施

- `fun-open-rules.test.mjs` 固定验证 56 条已启用规则的精确门槛、`summary` 计数及 `1130` 未证项维持 `evidence_gap`。
- `mission.progress` 不得再硬编码 `only: LINE_FIRST_RECHARGE_FEATURE_ID`，主线推进统一走 `features.reconcileModel(model)` 并按新增集合推送 `7201`。

## 未验证项与已知边界

- `VeteranConst.res_pkg` 40/41 原表明细未恢复；按 R15 不伪造初始资源或提前将 `QUICK_START` 跳到 `30203`。
- `role_id = 300001` 的 `guides` 表旧记录（`113`/`114` 覆盖 `104`/`108`）由 `0287e0e`（S5）防复发，不擅自改写线上角色存档。
- APK 真机尚未复测。
