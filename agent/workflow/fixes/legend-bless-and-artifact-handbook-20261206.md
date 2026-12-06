# 天极/超凡图鉴庇护者解锁与圣器图鉴点亮提示配置出错（HB1）

更新时间：2026-12-06（Asia/Shanghai）。分支：`fix/handbook-bless-artifact-20261206`。

## 现象与触发

1. 天极/超凡图鉴点击庇护者解锁（`89802 req_hero_legend_book_handle_bless`）全部提示“配置出错”。
2. 圣器图鉴点击点亮/升星（`37073 req_artifact_handbook_level_up`）提示“配置出错”。

## 证据路径

- 天极/超凡图鉴客户端 Lua 字节码：
  - `analysis/scratchpad/command-closure-46-20261115/hero/HeroLegendBlessHeroNode.prototypes.json`（proto 4 `_OnClickBless`）：先查 `blessHeroTid = HeroLegendTable.Book(heroTid).bless_hero[slot]`，再调用 `HeroLegendBookMgr.SeqBookBless(heroTid, blessHeroTid)`，实际发出 ETF `[heroTid, blessHeroTid]`（例如夜璃 `[5040101, 2030601]`），而非 `[heroTid, slot]`。
  - `analysis/scratchpad/command-closure-46-20261115/hero/HeroLegendBookUtil.prototypes.json`（proto 5 `IsCanBless`）：仅检查 `active.star >= HeroLegendTable.BookBlessOpen(slot).need_star` 且未解锁该槽，不要求当前拥有 `blessHeroTid`。
- 圣器图鉴协议与表资产：
  - `personal-server/assets/protobuf/artifact.net.proto.bin`：`pb_artifact_handbook_level_up_req { tid, times }` / `pb_artifact_handbook_level_up_rsp { pb_u64_kv handbook }`；模块 50 `pb_artifact_info.handbook_list` 持久化 `圣约 tid => 图鉴节点 tid`。
  - `ArtifactTable.HandbookAddition`（30 行）：节点规则为 `tid = quality * 100 + star`（品质 30/40/50 初始星 0 → `3000/4000/5000`；品质 60/70 初始星 5 → `6005/7005`），沿 `next` 链表递增至 `0`。
  - `ArtifactHandbookMgr.lua.bin`：点亮/升星无资源消耗，按当前已拥有圣器的品质与星级校验是否满足目标节点。

## 根因

1. `personal-server/game/hero-legend-service.mjs` 的 `handleBless` 把 `89802` 第二个参数固定当成槽位号 `1..3` 查 `blessOpenForSlot`，收到真实客户端发出的 7 位 `blessHeroTid` 时必抛 `GameError(5, 'Hero legend blessing slot ... is not configured')`；同时多余地调用了 `ownedHero(model, blessHeroTid, 'Blessing hero')`，在未拥有庇护英雄但满足星级时也会抛 `code 5`。
2. `personal-server/game/artifact-service.mjs` 的 `37073` 仍指向 `unsupported('Artifact handbook level is not recovered')`，固定返回 `code 5`。

## 修复内容与影响范围

- `personal-server/game/hero-legend-service.mjs`：`handleBless` 优先在 `config.bless_hero` 中按 `blessHeroTid` 反查 `slot = idx + 1`（保留 `1..N` 槽位号兼容），校验 `active.star >= need_star`、配置存在与不重复，移除多余的庇护英雄持有门禁。
- `personal-server/game/artifact-service.mjs`：实现 `handbookLevelUp`（`37073`），校验圣器持有与初始/目标节点 `quality * 100 + star` 门槛，沿 `HandbookAddition.next` 推进 `times` 步，写回模块 50 `handbook_list` 并返回 `pb_artifact_handbook_level_up_rsp`。

## 验证等级

- 组件、临时 TCP 与重开库：`personal-server/test/hero-legend-service.test.mjs` 与 `personal-server/test/artifact-service.test.mjs` 共 21/21 通过。
- 线上部署：见命运一服 `/data/game/realms/1/release` 备份与重启验证。
- APK 真机：待用户实测天极/超凡庇护解锁与圣器图鉴点亮确认。

## 防复发措施

- `hero-legend-service.test.mjs` 新增夜璃 `5040101` 使用真实 `[bookTid, blessHeroTid]` 且未拥有庇护英雄时的解锁、星级门槛、重复与非法目标断言。
- `artifact-service.test.mjs` 新增 `37073` 首次点亮（品质 40 → `4000`、UR 品质 60 → `6005`）、升星前后门槛校验、未拥有拒绝及重开库模块 50 `handbook_list` 持久化断言。

## 未验证项与边界

- 圣器品质升级（`37062`）、注灵（`37072`）与圣器皮肤（`37075`）仍保持 fail closed，不在本轮范围。
- 真机界面点亮动画与战力刷新待用户验收。
