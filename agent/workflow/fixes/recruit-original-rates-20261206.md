# R4 — 冒险/精英/友情/限定招募概率恢复原版 `DrawTable.LibWeight` 权重

更新时间：2026-12-06（Asia/Shanghai）。分支：`fix/recruit-original-rates-20261206`。

## 1. 现象与触发
- **用户反馈**：2026-12-06 14:32 用户在命运一服抽冒险招募时感觉 SSR 出率明显过高，确认按原版 1:1 还原。

## 2. 证据路径
- 当前实现：`personal-server/game/recruit-pool-rules.mjs` 早期联调兼容矩阵（文档登记为 `FID-011`）：
  - `lib=1`（冒险）：R 5000 / SR 3000 / SSR 1500 / 天极 500（不含保底 SSR 15%~15.8%、满百抽后高阶合计 20%）；
  - `lib=2`（精英）：R 3500 / SR 4500 / SSR 1850 / 天极 150（高阶合计 20%）；
  - `lib=3`（友情）：R 6200 / SR 2900 / SSR 900（SSR 9%）；
  - `lib=10`（限定）：R 3800 / SR 3400 / SSR 2500 / 天极 300（高阶合计 28%）。
- 原版表证据：`HeroTable.Draw[1/2/3/10].group_weight` 分别指向 `DrawTable.LibWeight[101/102/103/110]`（见 `docs/gameplay-operations/rules/draw-pools.md`）：
  - `LibWeight[101]`（冒险，`lib=1`）：`[[205, 6], [5000, 7], [4720, 8]]`（总权重 `9925`，SSR `205/9925 ≈ 2.07%`，SR `50.38%`，R `47.56%`；50 抽保底）；
  - `LibWeight[102]`（精英，`lib=2`）：`[[400, 1], [5000, 7], [4600, 8]]`（SSR `4.0%`，SR `50.0%`，R `46.0%`；30 抽保底）；
  - `LibWeight[103]`（友情，`lib=3`）：`[[200, 9], [5000, 10], [4800, 11]]`（SSR `2.0%`，SR `50.0%`，R `48.0%`；200 抽保底）；
  - `LibWeight[110]`（限定，`lib=10`）：`[[400, 1], [800, 30], [1200, 31], [2000, 32], [5600, 33]]`（SSR+UR 合计 `4.0%`；30 抽保底）。

## 3. 根因
- 早期私服联调阶段为方便测试，在 `recruit-pool-rules.mjs` 写入了 4.5～10 倍于原版的品质权重，一直未按 `DrawTable.LibWeight` 还原。

## 4. 修复内容与影响范围
- `personal-server/game/recruit-pool-rules.mjs`：
  - `lib=1`：`[[30, 4720], [40, 5000], [50, 205], [60, 75]]`（常规池无非限定 60 品质英雄时自动归一化为原版 `4720 / 5000 / 205`）；
  - `lib=2`：`[[30, 4600], [40, 5000], [50, 400], [60, 50]]`（常规池实际生效为原版 `4600 / 5000 / 400`）；
  - `lib=3`：`[[30, 4800], [40, 5000], [50, 200]]`；
  - `lib=10`：`[[30, 5600], [40, 4000], [50, 350], [60, 50]]`（高阶合计 `400/10000 = 4.0%`）。
- `personal-server/test/recruit-pool-restrictions.test.mjs`：新增断言锁定四个池的实际生效权重与 `DrawTable.LibWeight` 一致。
- `personal-server/test/recruit-service.test.mjs`：更新 4 处固定随机点（`0.90/0.95 → 0.98/0.99`）以匹配真实 2.07%/4% 区间。

## 5. 验证等级
- **组件测试**：通过 — `node --test test/recruit-pool-restrictions.test.mjs test/recruit-service.test.mjs` 38/38 通过。
- **线上部署**：已备份并更新命运一服 `/data/game/realms/1/release/game/recruit-pool-rules.mjs`，`node --check` 与 `fate-covenant-realm-1@data-game.service` 重启健康检查通过。
- **APK 真机**：待用户在招募界面实际抽卡体验确认。

## 6. 防复发措施
- `recruit-pool-restrictions.test.mjs` 永久断言 `lib=1/2/3/10` 生效权重等于 `DrawTable.LibWeight[101/102/103/110]`，防止权重再被改成联调高爆率。
