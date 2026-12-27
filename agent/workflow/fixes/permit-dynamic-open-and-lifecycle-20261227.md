# PT4 全量中后期与活动绑定通行证按原表周期动态开放及 35008–35011 生命周期命令

日期：2026-12-27（Asia/Singapore）。基线：`b22f010`。

## 现象与触发

- `PermitTable.PermitBase` 共定义 173 个标准通行证（57 种 `PermitType`），但此前新号模块 `38` 仅静态继承模板中的 9 个，其余 164 个中后期轮换、前置完结接续及活动绑定通行证从未动态写入模块 `38`，且 `35008`/`35009`/`35010`/`35011` 全部由 `benefit-commerce-service.mjs` 返回 `err: 5` 拒绝。

## 证据路径

- `personal-server/assets/tables/PermitTable.data.lua.json.gz`（`PermitBase`/`PermitType`/`PermitCycle`/`PermitLevel`/`PermitDynamicArgs`）：
  - `PermitCycle.func_open`、`fix_by_server_open`、`fix_day`、`cycle_type`（`0` 定长、`1` 15 日、`2` 轮换、`4` 满期切下期、`5` 活动绑定）、`cycle`、`is_keep_loop`、`next_cycle_interval`。
  - `PermitType.show_open_limit_type`（如 `1401 → 4401 → 4701 → 6101`、`1101 → 2501 → 6201`、`1201 → 2601 → 6401`、`5401 → 6501`）。
  - `PermitBase.relation_act`（55 个 `cycle_type=5` 活动绑定通行证）与 `select_title`（33 个自选/换期通行证）。
- 协议定义：`pb_permit_manual_update_back`（`35008`）、`pb_permit_settle_back`（`35009`）、`pb_permit_select_award_req/back`（`35010`）、`pb_permit_choose_req` / `pb_permit_info`（`35011`）。

## 修复内容与影响范围

- [permit-service.mjs](../../../personal-server/game/permit-service.mjs)：
  - 新增 `synchronizeOpenPermits({ modules, openFeatureIds, readyFeatureIds, serverOpenedAt, runningActivityWindows, at })`：
    - `cycle_type=5` 仅在对应 `relation_act` 处于 `running` 阶段时以活动窗口起始日作为 `open_day` 开放；
    - 非活动通行证严格按 `PermitCycle.func_open`（已证 `ready` 规则必须通过 `FunOpen`）、`fix_by_server_open + fix_day`、`PermitType.show_open_limit_type` 前置完结校验及 `cycle_type=2` 周期轮换计算 `open_day` 并幂等写入模块 `38`，不自动生成同 `PermitType` 的兄弟自选变体（`func_open=0`，交由 `35011` 切换），且不提前注入未开放通行证（保留 `PT2` 零虚红点约束）。
  - 新增 `manualUpdate`（`35008` 满期切下期）、`manualSettle`（`35009` 结算并联动开启接续通行证）、`selectAward`（`35010` 保存自选奖励位）与 `choosePermit`（`35011` 同类切换通行证）。
- [gateway.mjs](../../../personal-server/game/gateway.mjs) 与 [benefit-commerce-service.mjs](../../../personal-server/game/benefit-commerce-service.mjs)：
  - 在 `909103` 登录、`role.levelUp`、`mission.progress` 与 `35001/35002/35005/35008/35009` 后调用 `syncPermitsInModel(model)`；
  - 将 `35008/35009/35010/35011` 迁至 `gateway.mjs` 路由（从 `benefit-commerce-service.mjs` 拒绝列表移除），刷新 `command-dispatch-audit.json`。
- [permit-dynamic-open.test.mjs](../../../personal-server/test/permit-dynamic-open.test.mjs)：覆盖首日零虚红点、第 8/15/16 日按服龄开启、`1401 → 4401` 前置完结接续、活动 `62001 → 2301` 联动开启及真实 TCP `35008/35009/35010/35011` 往返。

## 验证等级

- **组件与临时 TCP**：`permit-dynamic-open.test.mjs`、`permit-receive.test.mjs`、`permit-period-discard-reddot-20261206.test.mjs`、`benefit-commerce-gateway.test.mjs`、`check:command-dispatch` 与 `npm test`（`fast`）全量通过。
- **部署**：推送 `origin/main` 后备份并部署至命运一服（`140.143.142.251`）。
- **APK 真机**：待后续随服龄推进、前置通行证完结及活动开启在真机复测确认。

## 防复发措施

- `permit-dynamic-open.test.mjs` 强制断言 Day 1 不会提前注入 `2201`/`7106`/`2901`/`4401`/`5401`，仅在服龄/前置/活动满足时开放，且同类型兄弟变体不重复注入。
