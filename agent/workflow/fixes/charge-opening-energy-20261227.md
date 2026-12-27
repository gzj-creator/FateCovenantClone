# CE1 冲锋型开场缺少 600 能量

201 主线与 PvP 统一填 500，忽略 Profession[2] 和 Npc_Ability.profession_ab 的 120001026。AbilityDes 601509004 表示初始加成。`battle-engine.mjs` 按该能力在入场时加 600 并封顶 1000。`mission-fight-service.mjs` 和 `pvp-battle.mjs` 同步模拟值和战报属性 67。

`hero-skill-selection.test.mjs` 断言 2020601 未突破时主线及 PvP 两侧首招 2202060112、9005700 满能量和非冲锋 2010101 仍为 500。关联测试覆盖首轮击杀后的换目标和团长蓄势。五文件专项 106 通过，组件及临时 TCP 全量 `analysis/gr2-final-20261227.log` 2567 通过、4 跳过、0 失败。APK 画面待验收。
