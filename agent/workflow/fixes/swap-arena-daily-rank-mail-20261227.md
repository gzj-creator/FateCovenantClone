# SA4 竞技场每日 22:00 排名奖励邮件自动结算

## 现象与触发
- **用户反馈**：2026-12-27 22:28（UTC+8）用户询问竞技场每日排名奖励何时发放到邮箱，并要求补齐自动发放并上线。
- **既有缺口**：服务端 `swap-arena-service.mjs` 仅实现 `4038` 历史最高排名首达奖（`FirstRankAward`）和单场战斗奖励，未按 `SwapArenaTable.Base.settle_time=79200`（每日 22:00）结算 `SwapArenaTable.RankAward` 并发放邮件。

## 证据路径
- 配置表：`docs/gameplay-operations/rules/tables/SwapArenaTable.md` / `SwapArenaTable.json`（`Base.settle_time = 79200`、`settle_sec = 300`、`settle_award_off_day = 14`；`RankAward` 60 行覆盖 `cross_stage 0..3`、`rank_range [1,1]..[2001,9000]`，附件道具 `[2001900, 201500, 391002]` 均已验证为可发放资源）。
- 规则基线：`docs/gameplay-operations/system-rulebooks/modes-guild-social.md`。
- 服务端架构：`personal-server/game/swap-arena-service.mjs`、`personal-server/game/mail-service.mjs`、`personal-server/game/scheduler.mjs`、`personal-server/game/gateway.mjs`。

## 根因
- `swap-arena-service.mjs` 未接入 `mail-service` 与持久化 `scheduler.mjs`，缺少每日 22:00 结算任务与幂等结算表。

## 修复内容与影响范围
1. `personal-server/config/arena-tables.mjs`：新增 `swapArenaDailyRankAwardRow(tables, crossStage, rank)`，按 `cross_stage` 与 `rank_range` 精确匹配 `SwapArenaTable.RankAward`。
2. `personal-server/game/swap-arena-service.mjs`：
   - 新增 SQLite 幂等表 `swap_arena_daily_settlements(settle_day PRIMARY KEY, settle_at, settled_count, completed_at)`。
   - 新增 `setMail(nextMail)`、`nextDailySettleAt(nowMs)` 与同步方法 `settleDailyRankAwards(nowMs)`：
     - 严格按东八区自然日 `naturalDay(nowSec) + settle_time(79200)`（每日 22:00）判定结算时机。
     - 单次 `sqliteTransaction` 内为所有存在 `swap_arena_state` 且角色存在的账号按当前 `cross_stage`/`rank` 匹配 `RankAward`，通过 `mail.enqueueToRoleInTransaction` 写入 `request_id = swap_arena.daily.${settleDay}.${roleId}` 的系统邮件（有效期 `settle_award_off_day = 14` 天），并写入当日结算完成标记；提交后对每封新邮件调用 `mail.publishNewMail` 实时推送 `900` 新邮件通知。
     - 当日已结算则跳过并返回次日 22:00；不补发历史旧日期；未进入过竞技场的角色不发放；中途抛错时事务整体回滚。
3. `personal-server/game/gateway.mjs`：
   - 在 `mail` 创建后调用 `swapArena.setMail(mail)` 并注册 `scheduler.schedule('swap_arena.daily_settle', swapArena.nextDailySettleAt(clock()))`。
   - `scheduler.start` 回调处理 `swap_arena.daily_settle` 并按 `settled.nextDueAt` 续约至次日 22:00。
   - 重建 `personal-server/analysis/command-dispatch-audit.json`（由 `npm run audit:command-dispatch` 生成）。

## 验证等级
- **组件/专项测试**：新增 `personal-server/test/swap-arena-daily-mail.test.mjs`（3 项）并联动运行 `swap-arena-gradient-and-award.test.mjs`、`arena-guide-commonmap-20261208.test.mjs`、`mail-voucher.test.mjs`（22/22 通过）、`activity-settlement.test.mjs` 与 `scheduler.test.mjs`（11/11 通过）。
- **审计与快速全量**：`npm run check:command-dispatch` 通过；`npm test`（`fast` 套件 145 文件）846 项通过（pass 839 / fail 0 / skipped 7）。
- **部署上线**：已合入并推送 `origin/main`，部署至线上命运一服并校验服务、五端口、SQLite 完整性与日志。
- **APK 真机验收**：待用户真机打开邮箱确认。

## 防复发措施
- `personal-server/test/swap-arena-daily-mail.test.mjs` 锁定：
  1. `SwapArenaTable.RankAward` 跨阶段与边界排名匹配及越界拒发；
  2. 21:59 不提前发、22:00 触发 `scheduler.runDue` 推 `900` 邮件且模块 `93` 可见；
  3. 同日重跑幂等、次日 22:00 按最新排名再次结算；
  4. 无 `swap_arena_state` 跳过与邮件异常时 SQLite 事务原子回滚。

## 未验证项与边界
- 尚未包含 14 天周期的 `clean_rank=600` 赛季排名重置与 `cross_stage` 跨服自动晋级（仅负责每日 22:00 排名奖励邮件结算）。
- APK 真机邮箱视觉与领奖弹窗待用户实机确认。
