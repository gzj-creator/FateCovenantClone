# RA1 兔兔助手高级版点击“开始处理”显示配置出错

日期：2026-12-06

## 现象与触发

- 用户在兔兔助手高级版（`AssistantSettingForm` / `AssistantPage`）点击“开始处理”（`_ctnStart` → `_StartExecute`）时，客户端弹出“配置出错”（`Err.CONFIG_ERROR = 5`），无法进入 `AssistantExecuteForm` 执行流程。
- 触发链路：`AssistantPage._StartExecute` 先调用 `PremiumAssistantMgr.ReqSaveAssistantSetting`，对所有 `needSave == true` 的助手功能模块发出 `88901 req_assistant_set_func`（`pb_assistant_setting_req`），且调用 `Seq:Send` 时不传自定义错误回调。服务端返回业务码 `5` 后触发全局默认错误弹窗。

## 证据路径

- 客户端字节码：
  - `analysis/scratchpad/time-temple-20261108/project/5535465916928883000-AssistantPage.lua.bin`（`_StartExecute` 先调 `ReqSaveAssistantSetting`，再打开 `AssistantExecuteForm`）
  - `analysis/scratchpad/time-temple-20261108/project/512812808786270140-PremiumAssistantMgr.lua.bin`（`LoginParse` 解析模块 `151` `pb_assistant_data`；`ReqSaveAssistantSetting` 发 `88901`；`ReqExecuteModule` 发 `88902` 并带错误回调；`ReqStartTryUse` 发 `88903` 接收时间戳）
  - `analysis/scratchpad/time-temple-20261108/project/9212747486765066000-AssistantCmd.lua.bin`
  - `analysis/scratchpad/time-temple-20261108/project/13158560822523400000-AssistantModuleBase.lua.bin`（非 `need_customized` 且 `day_count_limit > 0` 的功能先调 `88902` 记次再走客户端命令）
  - `analysis/scratchpad/time-temple-20261108/project/17762012092142297000-AssistantTable.data.lua.bin`（`Const` 1 行 `try_time=259200`、`Setting` 18 行、`Func` 65 行）
- 协议定义：`personal-server/assets/protobuf/assistant.db.proto.bin`、`assistant.net.proto.bin`、`flush_time.db.proto.bin`（`pb_count_flush { uint32 flush_time = 1; uint32 count = 2; }`）
- 模块编号：`personal-server/test/fixtures/ModuleTable.data.lua.json`（模块 `151` `小助手` `project/assistant`）
- 旧拒绝代码：`personal-server/game/benefit-commerce-service.mjs` `REFUSAL_FAMILIES` 中 `PAY-ASSISTANT` 将 `88901/88902/88903` 一律以 `GameError(5, 'AssistantTable 未导出...')` 拒绝。

## 根因

`benefit-commerce-service.mjs` 将 `PAY-ASSISTANT`（`88901/88902/88903`）统一 fail-closed 为 `code 5`（配置出错），且未导出 `AssistantTable` 资产及模块 `151` 持久化服务。用户点击“开始处理”时发出的 `88901` 立即命中 `code 5` 并中断执行；`pb_count_flush` 使用字段 `flush_time` / `count` 也必须按原协议精确读写。

## 修复内容与影响范围

- 导出静态表资产：`personal-server/assets/tables/AssistantTable.data.lua.json.gz`（从 `17762012092142297000-AssistantTable.data.lua.bin` 生成，含 `Const`/`Setting`/`Func`）。
- 新增表加载器：`personal-server/config/assistant-tables.mjs`（校验 `Const.try_time`、18 条 `Setting`、65 条 `Func`）。
- 新增服务：`personal-server/game/assistant-service.mjs`：
  - `88901 req_assistant_set_func`：校验 `pb_assistant_setting_req.setting_list` 的 `tid` 属于 `AssistantTable.Func` 且无重复，合并写入模块 `151` `pb_assistant_data`（保留已有 `count_data`），返回完整 `pb_assistant_setting_back`。
  - `88903 req_assistant_start_try`：单次激活试用，写入模块 `151` `open_time` 并返回 ETF 整数时间戳；已激活则拒绝 `code 1`。
  - `88902 req_assistant_do_command`：非 `need_customized` 功能（如 `tid=2 AssistantChat`）按 `gameDayIndex` 校验并递增 `pb_count_flush { flush_time, count }`；`need_customized=true` 的服务端批量执行功能保持明确 fail-closed（`code 5`，客户端 `ReqExecuteModule` 带错误回调会平滑跳过单模块而不弹全局配置出错）。
- 网关与新号重置：
  - `personal-server/game/gateway.mjs` 接入 `assistant` 服务及 `commandSupportOwners`。
  - `personal-server/game/benefit-commerce-service.mjs` 移除 `PAY-ASSISTANT` 拒绝条目。
  - `personal-server/game/new-account-state.mjs` 创角时将模块 `151` 重置为空 `pb_assistant_data`。
  - 刷新 `personal-server/config/command-dispatch-audit.json`（`unrouted: 0`）。

## 验证等级

- **组件与临时 TCP**：通过。`node --test test/assistant-service.test.mjs test/benefit-commerce-gateway.test.mjs` 共 7/7 通过（覆盖 `AssistantTable` 装载、真实 TCP `88901` 保存与重开库 `909103` 模块 `151` 持久化、非法 `tid` 拒绝、`88903` 试用与防重、`88902` 每日上限与跨日重置、`need_customized` fail-closed）；`npm run check:command-dispatch` 通过（`total=1407, serviceRoute=1383, unrouted=0`）。
- **部署**：未部署（仅合入 `main`）。
- **APK 真机**：未验收。

## 防复发措施

- 新增 `personal-server/test/assistant-service.test.mjs` 端到端验证 `88901/88902/88903`、模块 `151` 重开库持久化和 `pb_count_flush` 跨日重置。
- 在 `BUG-MEMORY.md` 登记：实现 `pb_count_flush` 等通用协议时必须直接核对 `.proto.bin` 字段名（`flush_time` / `count`），并用真实 TCP 限次与跨日用例验证。

## 未验证项与已知边界

- `need_customized=true` 的服务端批量执行子功能（如主线/精英自动推图 `26/27`、熔岩之塔挑战 `8`、偶遇 `7`、商店购买 `28/29`、命运梦境 `36` 等）仍保持 fail-closed，待按各自返回协议逐项实现。
- 尚未部署到实时服或进行 APK 真机点击“开始处理”验收。
