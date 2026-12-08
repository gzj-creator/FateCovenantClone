# PL2 绯娅抽中后小队里没有及同类 *Res:ResChange 实时同步缺失

日期：2026-12-08（UTC+08:00）
编号：`PL2`
基线提交：`main@4ab97b3`

## 现象与触发

- 用户反馈：「绯娅抽中了小队里面没有，排查类似问题」。
- 线上命运一服（`140.143.142.251:/data/game/realms/1/data/events.jsonl`）：
  - `2026-12-08T14:39:54.722Z`（`seq 63`）与 `14:39:57.763Z`（`seq 64`），角色 `100001` 执行 `117001`（`act_id=1102005` 百抽活动_魔灵招募_首发_超凡绯娅新服0911，各 10 抽，共 20 抽），命中大奖 `500113`（超凡绯娅）共 2 次（`hundred_draw_act_state.draw_target_time=2`，`hundred_draw_marquees` `id=30, 31`）。
  - 线上 SQLite 只读核对：`login_modules[158]` 存有 `{ tid: "500113", quality: 70, book_quality: 70, level: 1 }`（缺少 `star: 5`），`resources` 中绯娅碎片 `500114` 数量为 `0`。

## 证据路径

- 线上日志与只读库：`140.143.142.251:/data/game/realms/1/data/events.jsonl` 与 `game.local-only.sqlite`。
- 客户端 `*Res.lua.bin` 字节码反汇编（`analysis/scratchpad/time-temple-20261108/project/`）：
  - `5271765873774806000-PetRes.lua.bin`（proto 3 `ResChange`）：`diff_num > 0` 调用 `Codec.DecodePB("pb_pet", change.new_bin)` 后 `AddPet`/`UpdateWithPb`；**`0 >= diff_num`（`ISGE`，即 `diff_num <= 0`）直接将 `_ownPetDic[tid] = nil` 并从 `_ownPetList` 移除**。
  - `15485594525034557000-Pet.lua.bin`（proto 5 `CreatePetByTid`）与 `analysis/scratchpad/command-closure-46-20261115/item-b/PetTable.data.rows.json`：`Pet[500113]` 的 `init_star=5, chip=500114, init_quality=70`；`PetTable.Quality` 的 `convert_chip` 为 `30→60, 40→60, 50→80, 60→100, 70→100`；`ItemTable.Chip` 中无魔灵碎片条目（0 条）。
  - `3430949884967090000-ElvesRes.lua.bin`（proto 5 `ResChange`）与 `7671245373212285000-Elves.lua.bin`（proto 8）+ `ElvesTable.data.rows.json`：与 `PetRes` 完全同构（`diff_num > 0` 解码 `pb_elves` `new_bin`，`diff_num <= 0` 删除；UR/SP 精灵 `init_star=5`）。
  - `10783975665052970000-ElvesBeadRes.lua.bin`（proto 3）：按每条 `change.new_bin` 解码 `pb_elves_bead` 并以 `uid` 注册。
  - `8064316763703606000-SkinRes.lua.bin`（proto 2）：解码 `change.extra` 为 `pb_skin` 调用 `UpdateSkin`。
  - `13837979807984996000-FantasyEquipRes.lua.bin`（proto 3）：`diff_num > 0` 解码 `change.extra` 为 `pb_fantasy_equip` 调用 `AddEquip`。

## 根因

1. `personal-server/game/resources.mjs` 中 `case 'pet'` 发出的 `pb_res_change` 缺少 `new_bin`（`pb_pet`），客户端 `PetRes:ResChange` 解码空字节得 `tid=0`，无法写入 `_ownPetDic[500113]`，不重登时小队/魔灵界面看不到绯娅。
2. `pointItemChipConversion` 仅查 `ItemTable.Chip`，未涵盖魔灵碎片（`PetTable.Pet.chip = tid + 1`、`PetTable.Quality.convert_chip`）。重复抽中 `500113` 时既吞掉 `500114 × 100` 碎片，又落入 `if (!alreadyOwned || !chipChange)` 发出了 `diff_num: '0'`，**直接触发 `PetRes:ResChange` 的删除分支把内存中的绯娅移除**。
3. 魔灵与精灵首次构造缺少原版 `init_star`（UR/SP `quality >= 60` 应为 `5`）与 `quality`/`book_quality`。
4. 全量 `*Res.lua.bin` 同类审计：`elves`、`elvesBead`、`skin`、`fantasyEquip` 在 `resources.mjs` 中均缺少对应的 `new_bin`/`extra` 实时负载；`item-box-service.mjs`、`shop-service.mjs`、`minigame-act-service.mjs` 的 `mergeChanges` 会丢弃合并后的 `new_bin`/`extra`；`hundred-draw-service.mjs` 调用 `grantResources` 未显式透传 `{ codec }`。

## 修复内容与影响范围

- [resources.mjs](../../../personal-server/game/resources.mjs)：
  - 新增 `petChipConversion`（按 `PetTable.Pet.chip` + `PetTable.Quality.convert_chip` 转化重复魔灵为 `60/60/80/100/100` 碎片）、`defaultPetRecord` 与 `defaultElvesRecord`（填齐 `quality`/`book_quality` 与 UR/SP `init_star=5`）。
  - `case 'pet'` / `case 'elves'`：首获补发 `new_bin`（`pb_pet` / `pb_elves`）；已拥有时只发碎片变更，**绝不发 `diff_num: '0'`**。
  - `case 'elvesBead'`：为每颗新建精灵珠分别发一条带 `pb_elves_bead` `new_bin` 的独立 `pb_res_change`。
  - `case 'skin'` / `case 'fantasyEquip'`：分别补发 `extra`（`pb_skin` / `pb_fantasy_equip`）。
  - 新增幂等修复 `repairLegacyPetAndElvesInitStats`，并在 [gateway.mjs](../../../personal-server/game/gateway.mjs) 启动时执行，补齐存量 UR/SP 魔灵/精灵缺失的 `quality`/`book_quality`/`star=5`。
- [item-box-service.mjs](../../../personal-server/game/item-box-service.mjs)、[shop-service.mjs](../../../personal-server/game/shop-service.mjs)、[minigame-act-service.mjs](../../../personal-server/game/minigame-act-service.mjs)：`mergeChanges` 保留最新 `new_bin` 与 `extra`。
- [hundred-draw-service.mjs](../../../personal-server/game/hundred-draw-service.mjs)：`117001`/`117002`/`117004` 调用 `grantResources` 显式透传 `{ codec }`。
- [command-dispatch-audit.json](../../../personal-server/audit/command-dispatch-audit.json)：随 `gateway.mjs` 改动刷新快照。

## 验证等级

- **组件与集成测试**：新增 [pet-elves-live-sync.test.mjs](../../../personal-server/test/pet-elves-live-sync.test.mjs)，与 `reward-handlers`、`dup-hero-rank-shop-actshop`、`hundred-draw-service`、`hundred-draw-gateway`、`endgame-develop`、`item-box-service`、`shop-service`、`minigame-act-service` 共 **106/106 通过**；`npm run check:command-dispatch` 通过（`1407` 命令）。
- **生产部署（命运一服 `140.143.142.251`）**：合入 `origin/main` 后备份并部署上线（见本轮部署结论）。
- **APK 真机验收**：待用户重登并实测抽中魔灵/精灵/皮肤后的小队即时显示。

## 防复发措施

- 新增 `pet-elves-live-sync.test.mjs` 强制断言：`pet`/`elves` 首获必须带可解码的 `pb_pet`/`pb_elves` `new_bin`（且 UR/SP `star=5`）、重复获得绝不发 `diff_num='0'` 且魔灵按品质转 `60/80/100` 碎片、`elvesBead` 逐颗发独立 `pb_elves_bead` `new_bin`、`skin`/`fantasyEquip` 带 `extra`、`repairLegacyPetAndElvesInitStats` 幂等不降星。

## 未验证项与已知边界

- 线上角色 `100001` 此前第二次抽中绯娅时因旧代码漏发的 100 个 `500114` 碎片未自动篡改背包（`500113` 的初始星级 `0 → 5` 会在重启启动修复时自动幂等补齐）；如需补发历史漏发碎片可由管理端按需处理。
- APK 真机视觉与操作验收仍待用户确认。
