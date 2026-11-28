# L3 区服部署等待 systemd 启动时权限错误

2026-11-28，在含空格的临时部署路径为在线一服新增二服。空库 `909103` 门禁通过，`systemctl start` 已提交启动，脚本随即在 `waitForStatus` 的 `process.kill(pid, 0)` 遇到 `EPERM` 并回滚了新服。

`Type=simple` 的 `MainPID` 可以在 systemd 子进程切换到服务用户前出现。进程存在但当前用户不能发信号，`EPERM` 不能当作退出。健康检查仍应等待该 PID 的状态文件，随后核对区服、端口和 SQLite。

验收覆盖真实 systemd 新开与重置、目标进程启动失败时恢复旧数据，以及另一服进程持续在线。

已在同一 Linux 主机通过新开二区、重置二区、重置主服及强制 `ExecStartPre` 失败回滚。正式一服的 systemd 单元运行并已启用，完整性检查通过。APK 真机待验。实际发布证据见[重开记录](../public-deployment-20261110/20261128-reopen-realm-1.md)。
