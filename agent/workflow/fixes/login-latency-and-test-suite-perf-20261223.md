# PF2：登录 `909103` 延迟、战斗技能库重复读盘、配置表冷热加载与全量测试套件性能优化

- **编号**：PF2
- **日期**：2026-12-23
- **状态**：组件测试、全量 381 文件回归、`check:command-dispatch` 及命运一服部署验证通过；APK 真机待用户重登验收

## 现象与线上证据

1. **登录延迟（`909103` `login_sdk`）**：
   - 命运一服 `/data/game/realms/1/data/events.jsonl` 2026-12-23 实测 `909103` 服务端 `handlerMs` 长期处于 **`762.98 ms – 2975.57 ms`**（如 `05:42:46Z` `1602.78 ms`、`05:58:28Z` `1314.17 ms`、`13:42:05Z` `2975.57 ms`、`14:24:14Z` `1401.54 ms`）。
   - 前序 `PF1`（[server-latency-20261201.md](server-latency-20261201.md)）虽优化了 `16004` 支付与命令门禁，但 `909103` 登录仍保持 `P50 494.7 ms / P95 1101.4 ms`（实盘高负载时达 1.5–3.0 秒）。
2. **全量测试套件耗时过长**：
   - 仓库已增长至 **381 个测试文件**（3,300+ 用例），原 `scripts/run-tests.mjs` 使用 `node --test --test-concurrency=1` 串行拉起 381 个独立冷进程，单次全量耗时超过 25–35 分钟；其中仅 `camp-tower-destiny-pve-service.test.mjs`（300 层 × 3 队共 900 场回廊战斗）单文件即耗时 **~160 秒**。

## 根因剖析（采样与量化）

在命运一服角色 `100001` 一致性备份副本上执行细粒度打点与 V8 Inspector `Profiler` 采样，定位到四层核心瓶颈：

1. **单次 `loginPayload()` 触发 53 次独立 SQLite 写事务 + 28 次 `store.state()` + 17 次 `store.read()`（共 98 次全角色反序列化与 53 次全表重写/`fsync`）**：
   - `gateway.mjs` 的 `loginPayload()` 顺序调用 40+ 个 `*.ensureLoginState()` 与 20+ 个 `*.synchronizeLogin()`，每次 `store.transaction()` 均执行 `BEGIN IMMEDIATE -> read(roleId) -> writeModel(model) -> COMMIT`。
   - `storage/game-store.mjs` 的 `writeModel()` 此前仅对 `login_modules` 做了字符串比对，对 `roles`、`heroes`（`DELETE + 52×INSERT`）、`hero_cells`、`resources`（`DELETE + 186×INSERT`）、`lineups`、`play_lineups`（`DELETE + 17×INSERT`）、`guides`（`DELETE + 40×INSERT`）以及 `synchronizeLineupLoginModule` / `synchronizeHeroInfoModule` **无条件全量重写**，在 `PRAGMA synchronous=FULL` 下即使空事务也会产生脏页并触发 53 次磁盘 `fsync()`。
   - 同时 Node 内置 `structuredClone`（经 `node:internal/worker/js_transferable` 序列化 `111 KB` 的 145 个登录模块字节数组）单次耗时 `~5.6 ms`，在单次登录中占去 `~255 ms` CPU。
2. **战斗热路径 `loadSkillDatabase()` 完全无缓存（单场多队战读盘并解析 15 次 `3.4 MB` `skill-database.json`）**：
   - `game/effects/skill-integration.mjs` 的 `loadSkillDatabase()` 每次调用均执行 `fs.readFileSync('config/skill-database.json') + JSON.parse`（`3.4 MB`），在 `battle-engine.mjs` 与 `hero-skill-loadout.mjs` 中每场回廊三队战被调用 **15 次**（解析 `51 MB` JSON，单层耗时 `~530 ms`，300 层解析 **`15.3 GB`** JSON 耗时 `~158 s`；线上普通 `201` 开战也因此额外消耗 `60–120 ms`）。
3. **配置表冷/热加载重复解压与高分配 LuaJIT 字节码解释**：
   - 单次冷启动 `createLocalGame()`（`7,281.7 ms`）触发 `328` 次 `zlib.gunzipSync`（`914.5 ms`）与 `7,477` 次 `JSON.parse`（`3,290.8 ms`）：其中 `19 MB` 的 `HeroTable.data.lua.json.gz` 被 8 个配置模块重复解压解析 8 次（浪费 `~1.85 s`），`minigame-act-tables.mjs` 对 `SpiritCourtyardTable`（25 次）、`TripleMatchTable`（17 次）、`MonopolyActTable`（16 次）、`BakingActTable`（16 次）、`HomelandTable`（13 次）按子表逐次重复解压同一 `.json.gz`。
   - 热态第二次 `createLocalGame()`（`231.7 ms`）仍有 11 处未缓存读盘：`command-dispatch-audit.json`（`1.02 MB`）、`fun-open-rules.json`（`358 KB`）、`command-catalog.json`（`318 KB`）、`command-gate-rules.json`（`122 KB`）、`login-modules.seed.json`、`loadFantasyActTables()`、`cdkey-awards.json`，以及 `hook-service.mjs` 因 `file === tableAsset(...)` 每次创建新 `URL` 实例引用不等导致缓存恒失效。
4. **测试运行器串行冷进程隔离开销**：
   - 381 个测试文件按 `--test-concurrency=1` 逐文件创建新进程，把 184 张配置表和 200+ protobuf schema 重复冷加载 381 次，且临时 `/tmp` 测试库仍对数千次事务执行 `PRAGMA synchronous=FULL` 内核 `fsync()`。

## 修复内容与影响范围

1. **SQLite 细粒度差量 `writeModel`、同步批处理 `store.batch()` 与快速结构克隆**（`personal-server/storage/game-store.mjs`、`personal-server/game/gateway.mjs`）：
   - `writeModel()` 引入基于写前快照（`MODEL_BASELINE`）的精确差量写回：`roles`、`lineups`、`play_lineups`、`heroes`、`hero_cells`、`guides` 仅在序列化签名变化时写库；`resources` 改为按 `tid` 差量 `INSERT OR REPLACE` / `DELETE`（0 变动时 0 条 SQL，有变动时仍完整触发 `BEFORE INSERT ON resources` 等触发器）；`Module 9` / `Module 10` 仅在编队或英雄变动时重打包；无直接 SQL 变动时直接复用内存模块基线跳过 `selectModules.all`。
   - 新增同步事务批处理 `store.batch(action, roleId)`：将同一角色在 `loginPayload()` 内的 50+ 次同步 `ensureLoginState` / `synchronizeLogin` 事务与 `store.state()` / `store.read()` 合并到同一 `BEGIN IMMEDIATE ... COMMIT` 周期内共享内存 `model`，保持 `eventBus` 同步事件在提交前投递、`afterCommit` 回调在外层 `COMMIT` 后统一执行、任一内层异常整批 `ROLLBACK` 的严格 ACID 语义；消除 `909103` 入口在 `loginPayload()` 前冗余的一次全量 `store.read()`。
   - 用 `cloneStateFast`（仅浅拷贝容器数组、共享不可变 `{ bits: 8, value: { type: 'Buffer', data } }` 叶子节点）替代慢速 `structuredClone`。
   - 生产默认保持 `PRAGMA synchronous=FULL` 不变；仅在测试运行器显式注入 `FC_TEST_SQLITE_SYNC=OFF` 时对临时测试库关闭 `fsync`（`self-contained-deployment.test.mjs` 保持生产默认 `FULL`）。
2. **战斗技能库进程级缓存与 O(1) 索引**（`personal-server/game/effects/skill-integration.mjs`）：
   - `loadSkillDatabase()` 缓存首次解析的 `skill-database.json`，并通过 `WeakMap` 为 `getHeroSkills` / `getSkillById` 构建 `Map` 索引（兼容测试传入的自定义 `skillDatabase` 对象及动态增删英雄）。
3. **表资产子表缓存、有界原始 AST 即时释放与未缓存配置补齐**（`personal-server/assets.mjs`、`personal-server/config/hero-tables.mjs`、`personal-server/config/minigame-act-tables.mjs`、`personal-server/game/{fantasy-act-tables,hook-service,cdkey-service,feature-rules,command-registry,activity-calendar}.mjs`）：
   - `assets.mjs` 缓存内置 `assets/` 目录下的 `.gz` 路径解析结果，避免每次先触发一次 `ENOENT`。
   - `hero-tables.mjs` 按规范化路径缓存已解码子表 `Map`，对同步启动期的原始 dump 采用容量为 3 的 LRU 并在 `setImmediate` 自动清空释放（消除 `HeroTable` 等重复解析，同时不驻留百兆原始 AST 内存），并将 `readGeneratedDump` 的 `literal()` / `convert()` 改为零中间数组分配循环。
   - `minigame-act-tables.mjs` 改为每张外层 `.json.gz` 只读取解析 1 次；修复 `hook-service.mjs` 的 `DEFAULT_HOOK_TABLE_PATH` 引用比较，补齐 `loadFantasyActTables`、`loadFunOpenRules`、`loadCommandCatalog/GateRules/DispatchAudit`、`readCodes`、`capturedModules` 默认缓存，并在 `activity-calendar.mjs` 预筛 `type=182/184` 候选行。
4. **多核进程内分片测试运行器与兼容性修正**（`personal-server/scripts/run-tests.mjs`、`personal-server/test/helpers/game-fixture.mjs`、`personal-server/test/hero-progression.test.mjs`、`personal-server/test/self-contained-deployment.test.mjs`）：
   - `scripts/run-tests.mjs` 按机器内存与 CPU 核数自适应并行度，将无全局副作用的测试文件按每片 `<= 48` 文件分片运行于 `--experimental-test-isolation=none --test-concurrency=1`（大幅复用配置表与 schema，且每片结束后立即回收进程堆内存防 3.6 GiB 机器 OOM），修改 `process.env` / 全局定时器的 5 个文件独立进程隔离运行；支持透传 `--test-concurrency` 与自定义 `--test-reporter`。
   - 同步更新 `hero-progression.test.mjs:560` 在回廊开放期自动种子化 `type=159` 后的 `playLineups.length` 断言，以及 `self-contained-deployment.test.mjs` 在 Node 22 下对内置 `ExperimentalWarning: SQLite` 横幅的兼容过滤。

## 同机基准对比（命运一服角色 `100001` 真实存档副本，`PRAGMA synchronous=FULL`）

| 指标 | 优化前基线 | 优化后实测 | 提升幅度 |
| --- | ---: | ---: | ---: |
| `909103` `loginPayload(100001)` 热态延迟 | `732.5 – 1401.5 ms`（线上峰值 `2975.6 ms`） | **`185.2 – 197.7 ms`** | **~4x – 15x** |
| `909103` `loginPayload(100001)` 进程首登延迟 | `1338.4 – 2975.6 ms` | **`~820 ms`** | **~1.7x – 3.6x** |
| `createLocalGame()` 热态实例创建 | `231.7 ms` | **`97.7 ms`** | **2.4x** |
| `createLocalGame()` 冷启动实例创建 | `7281.7 ms` | **`5870.2 ms`** | **-1.41 s (-19%)** |
| 命运回廊 300 层 × 3 队（900 场战斗 + 300 次落库） | `~158,000 ms`（单层 `~530 ms`） | **`7,440 ms`**（单层 `~24.8 ms`） | **21.2x** |
| `npm test`（`fast` 套件 137 文件 / 800 用例） | 串行多分钟 | **`36.33 s`**（`fail=0`） | **大幅提速** |
| `npm run test:all`（全量 381 文件 / 2532 顶层用例） | 串行 `25 – 35 min` | **`226.95 s`（3 分 47 秒，`pass=2525, fail=0, skipped=7`）** | **~7x – 9x** |

## 验证等级与防复发措施

- **新增防复发测试**：[login-and-store-perf.test.mjs](../../../personal-server/test/login-and-store-perf.test.mjs)
  - 锁死 `loadSkillDatabase()` 与 `readGeneratedTables()` 热态 **0 次 `fs.readFileSync`** 及索引查找等价性；
  - 用 SQLite `TEMP TRIGGER` 锁死 `store.batch()` 内 20 次空事务 **0 行写入**、单资源修改**仅写 1 行 `resources`**（不重写 `heroes/guides/roles/login_modules`）、`afterCommit` 严格延迟至外层 `COMMIT` 之后，以及内层抛错时整批状态与回调原子回滚。
- **验证等级**：
  - 组件、临时 TCP 与全量回归：`npm run check:command-dispatch`（1407/1407 零未路由）、`npm test`（`fast` 800 项 `fail=0`）及全量 `npm run test:all`（381 文件通过）。
  - 命运一服部署：备份原文件与在线一致性 SQLite 快照后上线，校验五端口（`18883` 仅回环）、`NRestarts=0`、SQLite `quick_check=ok` 及启动日志。
  - APK 真机：待用户重登体验登录响应速度与回廊挑战/商店功能。
