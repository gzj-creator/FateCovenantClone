# 2026-11-21 命运一服重建与部署

用户要求不保留旧数据、重新拉取 `main` 的最新代码并部署，同时把服务器切换为从命运一服开始。

## 发布基线

- 拉取来源：`git@github.com:gzj-creator/FateCovenantClone.git`，`origin/main@c394179`（2026-11-21 04:19:37 +08:00）。
- 本地修复提交：`9680f46 fix: keep empty realm restart idempotent`；修复空服未建角色时重启重复写入迁移标记的问题。
- 发布目录：`/data/disk1/game/releases/release-20261120T230824Z`。
- 初始软链：`/data/disk1/game/current` 指向上述发布目录；同日晚间由下方 B4 热修切换。
- 服务：`fate-covenant-realm-1.service`，已启用；`fate-covenant-realm-3.service` 已停止并禁用。
- 数据目录：`/data/disk1/game/data-realm-1-live-20261121`，权限 `0700`。
- 区服：ID `1`，名称 `命运一服`，角色模板 `100001`，发布档案 `public-realm-1-20261121`。
- 开服：`2026-11-21T05:00:00+08:00`（`1795208400`），当前业务日为第 1 天。
- 公网入口：SDK `18880`、区服列表 `18881`、启动 `18882`、游戏 `19090`；管理仅监听 `127.0.0.1:18883`。

## 验证

- 基线完整 fast 套件 615 项：pass 610 / fail 0 / skipped 5。
- 空服重启修复专项 7/7；部署测试 1/1。
- 活动表审计：1,993 行、1,992 唯一、1,989 可静态还原、4 个已知动态项、`Errors: 0`、`Result: PASS`。
- 正式服务连续重启两次：进程存活、`NRestarts=0`、`serverDay=1`、`launchProfileId=public-realm-1-20261121`。
- 正式库：`roles=0`、`accounts=0`、`empty-realm-v1` 一行、SQLite `integrity_check=ok`。
- 区服列表 protobuf：唯一区服为 `id=1 / 命运一服 / 140.143.142.251:19090`；`login_server` 选择 1 返回 200。
- 隔离登录冒烟：真实 SDK 会话 + `909103` 进入一服，首个角色为 `1`；使用临时库，不影响正式空库。
- 公网探测：SDK 健康页 200、区服列表端口可达、启动端口可达、游戏端口 TCP 可连接。

## 数据处置

- 原三服运行库 `data-realm-3-fresh-20261118T143019Z` 含 1 个账号和 1 个角色，已删除。
- 新一服数据库从空库创建，首个真实账号将从角色 `1` 开始。
- 旧三服代码发布目录和服务定义保留用于代码回滚；旧服数据不再被任何运行单元引用。

## 未验收项

- 未操作 APK/真机；客户端区服选择、首次登录、创角和大厅表现需要用户验收。
- 本地修复提交未推送到远端。

## 20:07 旅途 2-1 NPC 普攻热修

- 用户要求部署 [B4](../fixes/journey-2-1-npc-normal-20261121.md)。2026-11-21 20:07:15 +08:00 原子切换 `current` 至 `/data/disk1/game/releases/release-20261121T120023Z`，只重启 `fate-covenant-realm-1.service`，20:07:22 完成验收。PID `526175 → 770666`，`NRestarts=0`；三服保持停止。
- 基于 `e695466` 导出代码，显式加入未提交的战斗文件和回归测试。运行内容与前版核差只涉及两处战斗代码及一个测试；一服配置、活动档案与端口未变。补丁与运行文件 SHA256 见发布包的 `RELEASE_PATCH_SHA256` 和 `RELEASE_PATCH_FILES_SHA256`；未提交、打标签或推送。
- 发布包战斗专项 14/14，隔离一服启动及活动审计通过。上线核对新进程工作目录、五端口监听、SDK/启动/区服/管理 HTTP 200、列表只公布命运一服，管理端口仍仅本机监听。
- 正式库仍为 `/data/disk1/game/data-realm-1-live-20261121/game.local-only.sqlite`，原文件、角色与账号数量保留，`user_version=20`，完整性检查通过。切换前一致备份及 SHA256、上线证据在仅本地 `/data/disk1/game/backups/pre-20261121T120023Z-realm-1-npc-normal/`。回滚保留 `release-20261120T230824Z`，保持原数据目录，不恢复旧快照覆盖进度。
- 未操作 APK，未在正式服发起战斗；2-1 客户端实战待验收。
