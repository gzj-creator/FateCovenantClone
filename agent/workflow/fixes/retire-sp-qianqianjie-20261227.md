# SP1 停用 SP 千千结

用户确认废弃 4040401。两条同名配置的证据见 [HP2](hero-action-visuals-20261227.md)。此前只隔离了争议天极，SP 仍有 614 碎片合成、心愿行、活动和图鉴等入口。

`personal-server/config/retired-heroes.mjs` 固定停用 4040401、碎片 24400404 及 25064、76025、77051、81024、93050。覆盖奖励预检、箱子、招募、编队、养成、图鉴、租借、助阵、机器人选人和后台英雄数值入口。历史原表与库存保留，旧编队不能携带 SP 进入主线，1316 和 PvP 排除该成员。NPC 及离线源表校验仍可读取原配置。超凡 5040301 继续从 25500304 ×80 合成，版本 73/81 的候选独立。

部署比对发现线上 `lineup-service.mjs` 和 `item-box-service.mjs` 与基线有差异。合并保留线上空位、tid、无格子编号及宠物和魔灵槽兼容和皮肤兑换 pb_skin 回执，避免发布时回退。专项 `analysis/retire-sp-smoke.log` 126/126，全量 `analysis/retire-sp-release-20261227.log` 2570 项，2566 通过、4 跳过、0 失败。

客户端 `HeroHandbookMgr` 原型 13/28/52/56/65 读取 not_in_guide。`tools/stage-retired-sp-hero.mjs` 仅修改每种架构 HeroTable.data 的 SP 行第 18 列。回读每种架构 337 个原始行、10928 个 TextAsset，验证超凡仍可见。签名包按大小及 CRC 比较 11906 个非 META-INF 条目，变化仅两份 Lua project 与 update.txt，逐项比对 staging 内容。备份和候选见 [APK 记录](../../../apk/README.md)。图鉴缓存及设备视觉表现待验收。
