# R8 — 招募额外心愿与普通心愿冲突时不再弹“配置出错”（2026-12-27）

## 现象与触发
- 2026-12-27 14:36:14 / 14:36:16（CST），命运一服角色 `700001` 在冒险招募（`lib = 1`）将同一名英雄同时选入普通心愿与额外心愿并点击“完成选择”（`642`，`seq: 39/40`），服务端返回 `errCode: 5`（`Wish hero or slot is duplicated`），客户端弹出“配置出错”。

## 证据路径
- 线上日志：`journalctl -u fate-covenant-realm-1@data-game.service`（`2026-12-27T06:36:14Z / 06:36:16Z` `recruit_rejected` `type: 642` `code: 5` `Wish hero or slot is duplicated`）
- 代码位置：`personal-server/game/recruit-service.mjs` `chooseWish`

## 根因
- `chooseWish` 检测到 `seen.has(tid) || seenIndexes.has(index) || occupiedTids.has(tid)` 时抛出 `errCode: 5`（客户端 `Err.CONFIG_ERROR` 统一显示“配置出错”）。

## 修复范围
- `personal-server/game/recruit-service.mjs`：`chooseWish` 遇到英雄或槽位冲突时，不写入冲突选择，直接返回当前未修改的 `pb_hero_recruit`（不保存冲突、也不弹“配置出错”）。
- `personal-server/test/recruit-service.test.mjs`：覆盖 `642` 槽 3 与槽 1 重复及 `642` 与 `extra_wish_list` 冲突均返回原心愿单且不报错。

## 验证等级
- **组件测试**：`recruit-service.test.mjs` 全量通过。
- **部署验证**：推送 `origin/main` 后备份原文件与 SQLite 一致快照，部署至命运一服 `/data/game/realms/1/release` 并跑远端 `recruit-service.test.mjs`，重启校验服务、五端口与 SQLite 完整性。
- **APK 真机验收**：待用户在客户端重测额外心愿与普通心愿冲突提交确认。

## 防复发措施
- `recruit-service.test.mjs` 锁定重复心愿与跨表冲突均返回原 `wish_hero_list` 且不抛 `errCode: 5`。
