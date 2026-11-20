# ER1 空服首次建库后重启触发迁移唯一键冲突

日期：2026-11-21（Asia/Shanghai）

分支/worktree：`main`，`/data/disk1/game/source/fate-covenant-main-20261121T0643`

基线提交：`c394179c27dac1b077d9b881cde2f57b079f3204`

状态：已修复并部署；APK 真机待验收

## 现象与触发

命运一服使用全新空库首次启动成功，`roles=0`、`accounts=0`。首次手工重启 `fate-covenant-realm-1.service` 后，进程立即退出并进入 systemd 自动重启循环。

## 证据

- `journalctl -u fate-covenant-realm-1.service`：`storage/game-store.mjs:330` 抛出 `UNIQUE constraint failed: migrations.name`，事务尝试重复写入 `empty-realm-v1`。
- 重启前数据库：`roles=0`、`accounts=0`、`migrations` 中 `empty-realm-v1` 恰有一行，`PRAGMA integrity_check=ok`。
- 首次发布目录：`/data/disk1/game/releases/release-20261120T225548Z`。

## 根因

`createGameStore` 在 `emptyRealm` 且没有角色时，每次启动都执行普通 `INSERT INTO migrations`。空服在首个账号建立前仍没有 `roles` 行，所以第二次启动会重复插入同一个迁移名并违反主键约束。原回归只在空库上创建一次 store，或先创建角色再重开，没有覆盖“roles 仍为 0 时重启”。

## 修复

- `empty-realm-v1` 标记改为 `INSERT OR IGNORE`，使空服在第一个账号出现前可以任意次重启。
- `test/launch-profile.test.mjs` 在同一个数据库上连续打开两次空服 store，再执行首账号创建、重开和第二账号分配。

## 验证

| 级别 | 内容 | 结果 |
| --- | --- | --- |
| 组件测试 | `node --test --test-concurrency=1 test/launch-profile.test.mjs`，7 项 | 通过 |
| 部署测试 | `npm run test:deployment`，独立空目录启动与首账号登录 | 1/1 通过 |
| 部署 | `/data/disk1/game/releases/release-20261120T230824Z`，连续重启两次 | 通过；`roles=0/accounts=0`、标记 1 行、`NRestarts=0` |
| 临时 TCP | 隔离端口启动真实 SDK 会话并通过 `909103` 登录 | 通过；首角色 `1`，临时库 `roles=1/accounts=1` |
| APK 真机 | 正式客户端登录一服 | 未验收 |

## 防复发

空服持久化回归必须覆盖“首次建库成功 → 首个账号前关闭 → 同一路径重开”的顺序，并断言迁移标记只有一行。不能只验证空库首次创建或已有角色后的重开。

## 未验证项与边界

- 本次未操作 APK/真机，客户端区服选择和大厅表现待用户验收。
- 本地修复提交尚未推送到 `origin/main`；部署产物已基于该修复构建。
