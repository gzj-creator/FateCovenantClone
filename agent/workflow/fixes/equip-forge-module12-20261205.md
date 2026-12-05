# EQ1 装备锻造与一键锻造点击无反应（`1002` 报配置缺失且读写错位模块 16/26）

日期：2026-12-05（Asia/Shanghai）

分支/worktree：`fix/peak-tower-full-20261205`（`.worktree/fix-peak-tower-20261205`）；远端同步至 `/data/projects/FateCovenantClone/.worktree/fix-chapter4-common-task-20261203`

基线提交：`0ade27f`（叠加 `PT1` 爬塔修复）

状态：已部署（命运一服，APK 真机待验收）

## 现象与触发

- 真机（OnePlus PKR110 `cf103355`，`com.jzyx.ps` `1.55.090365`）进入装备锻造弹窗（`EquipOneKeyForgeForm`），分别点击“一键锻造”（`_ctnOneKey`，2026-12-05 21:15:38.894 / 21:15:40.722）和单个“锻造”（`_ctnForge`，2026-12-05 21:16:12.544），界面无任何锻造效果。
- 命运一服 `events.jsonl` 对应收到 `type=1002`（`req_equip_forge`）：
  - `2026-12-05T13:15:38Z` `seq=40` `bytes=32` → `equip_rejected` `code=5` `message="Equip configuration is missing"`
  - `2026-12-05T13:15:40Z` `seq=43` `bytes=32` → `equip_rejected` `code=5` `message="Equip configuration is missing"`
  - `2026-12-05T13:16:11Z` `seq=46` `bytes=8` → `equip_rejected` `code=5` `message="Equip configuration is missing"`

## 证据

- 真机客户端日志：`C:\Users\gzj\.gemini\antigravity\brain\54481c5b-85ee-4cf7-99e5-9d73fd2a6406\scratch\device-equip-20261205\latest.txt`（原始 `Info_2026_12_05- -21_04_55.txt`）
- 命运一服日志：`/data/game/realms/1/data/events.jsonl`（`type=1002` `seq=40/43/46`）
- 客户端 LuaJIT 字节码（`analysis/scratchpad/time-temple-20261108/project/`）：
  - `6493522568552869000-EquipMgr.lua.bin`：`LoginParse`（proto[1]）解包 **登录模块 12** 的二元 ETF 列表 `[pb_role_equip, pb_role_equip_res]`；`ReqForge` 回调（proto[14]）调用 `EquipDataMgr.RefreshEquipData` 与 `EquipUtils.RefreshLineupByPb`。
  - `17864697566148708000-EquipDataMgr.lua.bin`：`InitEquipInfo`（proto[0]）仅在 `pb_role_equip.equips` 为空时调用 `CreateDefEquipData`（proto[40]）生成 `cell_count(6) × TypeCount(4) = 24` 个槽位（`id = 1..24`）；若 `equips` 非空则直接以返回列表填充 `equipDic`。
  - `8912195572690739000-EquipUtils.lua.bin`：`GetTypeByIdx`（proto[5]）为 `((equipId - 1) % 4) + 1`；`ConvertToPb`（proto[26]）发送 `pb_equip_forge_one { index: cellIdx (1..6), equip_id: equipId (1..24), times: 1 }`；`RefreshLineupByPb`（proto[2]）将 `cur_pre_lineup` 与 `change_lineup` 写入 `PreLineupMgr`/`RoleLineupMgr`。
  - `15116708584029637000-EquipQualityHandler.lua.bin`：`NextCfg`（proto[13]）沿 `EquipTable.Equip` 同 `type` 按 `quality` 升序推进（未锻造 `tid=0` → `quality=1`，如 `10103`）；`CanUpQuality`（proto[12]）与 `EquipStrengthHandler.StrengthLimited`（proto[9]/[14]）要求已锻造槽位达到 `currentCfg.lv_max` 且角色等级满足 `nextCfg.unlock_args[0]`。
  - 官方抓包基线 `personal-server/fixtures/login-modules.seed.json`：模块 12 确为 2 元 ETF 列表，槽 0 含全部 24 条 `pb_equip`（`id = 1..24`），模块 9 `fighter.equip_ids` 绑定各阵位 4 件槽位 ID。
- 命运一服只读核对：角色 1 等级 `15`、模块 12 为 `[pb_role_equip{equips:[]}, pb_role_equip_res{equips:[]}]`、全部 `fighter.equip_ids=[]`、`157002=467000`、`201500=1300864`。

## 根因

1. **`equip-service.mjs` 读写错位模块 16 与 26**：原代码硬编码 `ROLE_EQUIP_MODULE = 26`、`BAG_EQUIP_MODULE = 16`。实际模块 16 为新手指引（`Guide`）、模块 26 为常驻商城礼包（`RegularGift`），真正装备模块是 **模块 12**（2 元 ETF 列表 `[pb_role_equip, pb_role_equip_res]`）。不仅重登丢装备，还会破坏模块 16/26。同类调用点 `first-week-goal-service.mjs:167`（`progress_fun` 148/149/150）也误读 `[16, 26]`。
2. **`1002` 数据模型与索引基数全错**：原 `equip-service.mjs:178-179` 将 `equip_id`（槽位 ID `1..24`）当成配置表 `tid`（`10103..42003`）查 `tables.Equip.get(equipId)`，导致恒报 `Equip configuration is missing`；同时将 1-based `index`（`1..6`）按 `index >= cellCount` 校验，会误拒第 6 阵位；且错误按背包新增道具语义自增 `nextId`，未按同类型品质链原地升级槽位、未物化全部 24 槽、未同步 `fighter.equip_ids` 到 `cur_pre_lineup` / `playLineups`。
3. **`gateway.mjs` 漏解 `1007/1008/1009` 请求体**：原 `gateway.mjs:3538-3545` 只解 `1001..1006`，导致锻造材料自动转换 `1008`（`pb_equip_res_exchange_req`）、觉醒 `1007`（ETF）、批量精炼 `1009`（`pb_equip_refine_one_key_batch_req`）收到空对象 `{}`。

## 修复

- `personal-server/game/equip-service.mjs`：
  - 统一读写登录模块 12 槽 0（`pb_role_equip`），保留槽 1（`pb_role_equip_res`），并导出 `readRoleEquipList`。
  - 每次写入模块 12 槽 0 时确保 1..24 全部槽位完整物化（未锻造槽 `tid=0, level=0`），避免客户端 `EquipDataMgr.InitEquipInfo` 在非空列表下跳过 `CreateDefEquipData` 导致缺失其余槽位。
  - 重写 `1002`（`req_equip_forge`）：校验 1-based `index`（`1..6`）与槽位 `equip_id`（`1..24`）；按 `((equip_id - 1) % 4) + 1` 查同类型按 `quality` 排序的 `EquipTable.Equip` 链；校验已锻造强满（`level >= lv_max`）与角色等级解锁（`unlock_args[0]`）；原子扣耗并更新槽位 `tid`/`level`；同步绑定 `fighter.equip_ids` 到当前预设阵容与单队玩法阵容，回包返回 `pb_equip_forge_rsp`（含 `equip`、`cur_pre_lineup`、`change_lineup`、`res_change`）。
  - 同步将 `1001/1003/1004/1005/1006/1007/1009` 迁移至模块 12 槽 0，不再触碰模块 16/26；`1009` 兼容 `pb_equip_refine_one_key_batch_req.equips` 与空参全量精炼。
- `personal-server/game/first-week-goal-service.mjs`：`progress_fun` 148/149/150 改用 `readRoleEquipList` 读取模块 12 槽 0 中已锻造装备（`tid > 0`）。
- `personal-server/game/gateway.mjs` & `personal-server/config/command-dispatch-audit.json`：补齐 `1007`（ETF）、`1008`（`pb_equip_res_exchange_req`）、`1009`（`pb_equip_refine_one_key_batch_req`）解包并在 Linux 刷新分派审计。

## 验证

| 级别 | 内容 | 结果 |
| --- | --- | --- |
| 组件测试 | 本地 `equip-service`、`endgame-develop`、`equipment-attr-scope`、`battle-peaktower-loop`、`task-service`、`regular-gift-service`、`item-guide-service`、`item-firstweekgoal-*`、`week-hunt-service` 共 70 项 | 通过（70/70） |
| 临时 TCP | 本地与远端 Linux 真实 TCP `909103` → `1002` 一键 4 槽锻造 → `1001` 强化到满级 → `1002` 升品至 `10203` → `1008` 材料兑换 → 重登 `909103` 校验模块 12（24 槽）、模块 9 `equip_ids` 及模块 16/26 未被修改；远端 Linux 专项 44/44 + `check:command-dispatch` | 通过（44/44 + audit 通过） |
| 真实存档副本演练 | 命运一服角色 1 `VACUUM INTO` 备份副本（等级 15，`157002=467000`，`201500=1300864`）跑真实 `909103` → `1002` 一键锻造 1..4 槽 + 单槽锻造 5 槽 → 重登验证 24 槽与 `equip_ids` | 通过 |
| 部署 | 备份 `/data/game/backups/equip-forge-20261205-213636/`；更新 `/data/game/realms/1/release/game/{equip-service,first-week-goal-service,gateway}.mjs` 与 `config/command-dispatch-audit.json`，重启 `fate-covenant-realm-1@data-game.service`（新 PID `1206864`，五端口监听，SQLite `quick_check=ok`，SHA256 一致，保留区服配置） | 已部署 |
| APK 真机 | 真机重登后在装备锻造界面测试一键锻造、单个锻造与重登持久化 | 待用户真机验收 |

## 防复发

- `personal-server/test/equip-service.test.mjs` 新增：
  - 1-based 阵位 `1..6`（含 `index=6, equip_id=21`）、槽位 `1..24` 品质链升级、未强满拒升、等级未解锁拒锻、材料不足事务回滚断言；
  - 模块 12 二元 ETF 结构与 24 槽完整物化断言；
  - 模块 16（Guide）与模块 26（RegularGift）字节完全不变断言；
  - 真实 TCP `909103 → 1002 → 1001 → 1002 → 1008 → 909103` 重登闭环测试。
- 同步在 `BUG-MEMORY.md` 追加装备模块 12、24 槽物化与 `1002` 槽位品质链防复发条目。

## 未验证项与边界

- 真机 PKR110 实际点击锻造弹窗动画、一键锻造、单个锻造及重登后界面回显待用户验收。
- 本轮未将装备属性并入 `attribute-service.mjs` / 战斗数值计算（`equipment-attr-scope.test.mjs` 仍锁定未并入边界），待后续单独按原表 `EquipAttrCollect` 完整取证后再接入。
