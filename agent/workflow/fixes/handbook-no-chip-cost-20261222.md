# HB1 魔灵/精灵/幻武图鉴提升误扣碎片报 `{0}不足，请稍后重试`

## 1. 现象与触发请求

- 用户反馈：魔灵图鉴点击提升显示 `{0}不足，请稍后重试`，要求排查精灵及其他图鉴是否存在同类问题并一并修复。
- 线上命运一服日志证据（`/data/game/realms/1/data/events.jsonl`，`2026-12-22T15:34:51Z–15:38:08Z`）：
  - 客户端发送 `type=90740`（`PET_COMMANDS.bookUpgrade`），服务端连续 5 次返回 `errCode=301`（`endgame_develop_rejected: Insufficient resource`）。
- 线上角色 `100001` 只读核对（`/data/game/realms/1/data/game.local-only.sqlite`）：
  - `login_modules[158]`（`pb_pet_develop_data`）：拥有 SP 魔灵 `500113`（`star=5, quality=70, book_quality=70, book_level=0`）与 R 魔灵 `100113`（`star=0, quality=30, book_quality=30, book_level=0`）。
  - `login_modules[538]`（`pb_elves_develop`）：拥有精灵 `100120`（`star=0, quality=30, book_quality=30, book_level=0`）。

## 2. 证据路径

- `personal-server/assets/protobuf/pet.net.proto.bin`：`pb_pet_book_rsp` 仅有 `pb_pet pet = 1`，**无任何资源变更字段**（图鉴提升不消耗任何道具）。
- `personal-server/assets/protobuf/elves.net.proto.bin`：`pb_elves_develop_rsp` 与其他精灵养成命令共用，图鉴提升 `93703` 不消耗碎片，`res_change` 应为空列表。
- `personal-server/assets/protobuf/fantasy_handbook.db.proto.bin`：`pb_fantasy_handbook_equip` 仅有 `uint32 tid = 1; uint32 star = 2;`，**无任何资源变更字段**。
- 全服其余图鉴逐一复核：
  - 英雄图鉴（`hero-handbook-service.mjs` `644/645/655`）：不扣道具，按已拥有英雄最高星级/品质单步推进。
  - 圣器图鉴（`artifact-service.mjs` `37073`）：不扣道具，按 `HandbookAddition` 门槛推进。
  - 皮肤图鉴（`skin-service.mjs` `76007/76008`）：不扣道具，按已拥有皮肤/时装激活并同步模块 `65` 槽 `2`。
  - 天极/超凡图鉴（`hero-legend-service.mjs` `89801/89802/89803`）：`89801/89802` 不扣道具；`89803` 按 `HeroLegendTable` 真实配置扣材料。
  - 秘宝套装图鉴（`treasure-service.mjs` `93303`）：不扣道具，推进套装星级。
  - 藏品馆（`museum-service.mjs` `85701/85702`）：`85702` 按客户端提交藏品清单扣道具，`85701` 领人气奖不扣道具。

## 3. 根因

1. `personal-server/game/pet-service.mjs`（`90740 bookUpgrade`）：早期开发时伪造了 `consumeResources(model, [[chipOf(tid), 2]])` 且硬编码 `book_level >= 10`；客户端发起 `90740` 时因没有该图鉴消耗道具的 `{0}` 占位映射，收到 `code=301` 直接弹出 `{0}不足，请稍后重试`。
2. `personal-server/game/elves-service.mjs`（`93703 upBook`）：存在完全同源的伪造扣费 `consumeResources(model, [[chipOf(tid), 2]])` 与硬编码 `BOOK_MAX = 10`，且未联动 `elf.star` / `elf.quality` / `elf.book_quality`。
3. `personal-server/game/develop-extra-service.mjs`（`89001 fantasyHandbookStar`）：存在完全同源的伪造扣费 `consumeResources(model, [[HANDBOOK_CHIP(434002), 1]])`，且未校验模块 `518`（`pb_fantasy_equip_res`）是否拥有该幻武及其星级上限。

## 4. 修复范围

- `personal-server/game/resources.mjs`：参照冒险者图鉴（`hero-handbook-service.mjs` `initialRecord` / `ensureLoginState`），`defaultPetRecord`、`defaultElvesRecord` 与 `repairLegacyPetAndElvesInitStats` 在首次获得与启动对账时统一将 `book_level` 初始化为 `init_star`（R/SR/SSR `0`；UR/SP `60/70` 为 `5`，即界面 **UR 0星** 基线，`6..10` 才对应界面 **UR 下 1..5 颗星**），既让首获 UR/SP 立即生效基础图鉴战力，又避免未升星的 UR 0星魔灵/精灵误亮虚假“提升”按钮。
- `personal-server/game/pet-service.mjs`（同步对齐线上 `release` 差异）：
  - 移除 `90740` 的伪造 `consumeResources` 与硬编码上限 `10`；`advanceBookProgress` 完全对齐冒险者图鉴阶梯（R/SR/SSR `0..5` → 品质 `30→40→50` → `(60,6)` → `6..15`；UR/SP 在本体升至 `star=6..10` 后逐次点亮 `book_level=6..10` 即 UR 下 1..5 星，兼容存量 `<5` 一步归位 `5`）。
  - `90731 combine` 与 `ensureStarterPet` 统一按 `initStar` 初始化/修复 `star` 与 `book_level`；移除线上 `90741 upQuality` 误自动覆写 `pet.book_quality = nextQ` 的逻辑（留给 `90740` 图鉴提升处理）。
- `personal-server/game/elves-service.mjs`：移除 `93703` 的伪造 `consumeResources` 与硬编码 `BOOK_MAX=10`，`advanceElfBookProgress` 与 `ensureStarterElf` 同步对齐冒险者 `init_star` 基线及 `(50,5)→(60,6)` 品质星级阶梯。
- `personal-server/game/develop-extra-service.mjs`：移除 `89001` 的伪造 `consumeResources(434002)`，读取模块 `518`（`pb_fantasy_equip_res`）校验该 `tid` 已拥有及星级上限，且对 `Item.quality >= 60` 的 UR/SP 幻武首档对齐 `init_star=5`（`FantasyEquipTable.SpAttr` `606005`），未拥有拒 `5`，已追平拒 `305`。
- `personal-server/test/endgame-develop.test.mjs`、`personal-server/test/pet-elves-live-sync.test.mjs`：覆盖首获与启动修复 `book_level=init_star`、0 碎片下 UR `6..10` 逐星提升、R/SR/SSR 品质星级阶梯、未拥有拒 `5`、已追平拒 `305` 与 SQLite 重开持久化。

## 5. 验证等级

- **组件回归（已通过）**：`endgame-develop.test.mjs`、`pet-elves-live-sync.test.mjs`、`hero-handbook.test.mjs`、`artifact-service.test.mjs` 共 45/45 通过；`npm run check:command-dispatch` 通过（`unrouted: 0`）。
- **部署上线**：按规则先提交并推送 `origin/main`，再备份命运一服线上文件与 SQLite 后部署重启并核验。
- **未验证项**：APK 真机交互（需用户在命运一服点击魔灵图鉴/精灵图鉴/幻武图鉴复测验收）。

## 6. 防复发措施

- 写入 `agent/workflow/fixes/BUG-MEMORY.md`：任何图鉴激活/升级命令（特别是回包 PB 不含 `res`/`res_change` 字段的命令，如 `pb_pet_book_rsp`、`pb_fantasy_handbook_equip`）严禁伪造 `consumeResources` 扣碎片，避免客户端无 `{0}` 道具占位时把 `301` 渲染为 `{0}不足，请稍后重试`；图鉴等级/品质上限必须对齐玩家真实拥有的 `star`/`quality`，不得硬编码低于养成上限的魔法数字。
