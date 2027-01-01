// Full combat-power maximization helpers for bots:
// Hero Handbook (655/645), Hero Bonds (654), Team Genre (91402), Skin Handbook (76008),
// 5-Star Awakening (640), Equip Forge/LevelUp/Refine/Inscription (1002/1001/1004/1005),
// Artifacts (37060/37070/37071/37069/37073), Elves (93701/93703),
// and Phase 4C endgame systems (803/103101/84501/82601/83201/701/702/85701/89801-89804/653).

export async function developHeroHandbookAndBonds({ client, snapshot }) {
  let progressed = false;
  const heroTids = [...new Set((snapshot.heroes ?? []).map(h => Number(h.tid)).filter(id => id > 0))];
  if (!heroTids.length) return false;

  // 1. Hero Handbook own awards (655): claim one-time diamond/stat reward per owned hero.
  for (const tid of heroTids) {
    const r = await client.etfRpc(655, tid);
    if (!r.err) progressed = true;
  }

  // 2. Hero Handbook one-key raise-up (645): permanent all-hero stat boost.
  const raiseRes = await client.etfRpc(645, heroTids);
  if (!raiseRes.err) progressed = true;

  // 3. Hero Fetter / Bond activation (654): try fetter indices 1..3 for active heroes.
  for (const tid of heroTids.slice(0, 12)) {
    for (let idx = 1; idx <= 3; idx++) {
      const r = await client.etfRpc(654, [tid, idx]);
      if (!r.err) progressed = true;
    }
  }

  // 4. Team Genre quick claim (91402) & Skin Handbook claim (76008).
  const tgRes = await client.etfRpc(91402, []);
  if (!tgRes.err) progressed = true;
  const skRes = await client.etfRpc(76008, []);
  if (!skRes.err) progressed = true;

  return progressed;
}

export async function wakeFiveStarHeroes({ client, tables, snapshot, fetchHints }) {
  await fetchHints();
  let progressed = false;
  for (const hero of snapshot.heroes ?? []) {
    const heroTid = Number(hero.tid ?? 0);
    const star = Number(hero.star ?? 0);
    const cfg = tables.hero.Hero?.get?.(heroTid);
    if (!cfg || star < 5 || star >= Number(cfg.max_star ?? 10)) continue;
    const cost = tables.hero.UpStarCost?.get?.(Number(cfg.quality) * 100 + star);
    const stoneCfg = tables.hero.UpStarStone?.get?.(Number(cfg.camp) * 1000 + Number(cfg.quality));
    if (!cost || !cfg.chip || !stoneCfg) continue;
    const chipOwned = Number(snapshot.resources.get(String(cfg.chip)) ?? 0n);
    if (chipOwned < Number(cost.piece_num ?? 0)) continue;
    const stoneNeed = Number(cost.stone_num ?? 0);
    if (stoneNeed <= 0) continue;
    const allowedStones = (stoneCfg.item ?? []).map(Number).filter(id => id > 0);
    const chosenStone = allowedStones.find(sTid => Number(snapshot.resources.get(String(sTid)) ?? 0n) >= stoneNeed);
    if (!chosenStone) continue;
    const r = await client.pbRpc(640, 'pb_hero_wake_req', {
      hero_tid: heroTid,
      res: [{ tid: String(chosenStone), num: String(stoneNeed) }]
    });
    if (!r.err) progressed = true;
  }
  return progressed;
}

export async function developEquipFull({ client, activeCount }) {
  let progressed = false;
  const count = Math.min(Number(activeCount || 0), 6);
  if (count <= 0) return false;

  // 1. Forge (1002) across all 4 slots x active heroes (up to 3 rounds).
  for (let round = 0; round < 3; round++) {
    let roundHit = false;
    for (let i = 0; i < count; i++) {
      const cellIndex = i + 1;
      const baseEquipId = (cellIndex - 1) * 4 + 1;
      for (let slotOffset = 0; slotOffset < 4; slotOffset++) {
        const forge = await client.pbRpc(1002, 'pb_equip_forge_req', {
          equips: [{ index: cellIndex, equip_id: baseEquipId + slotOffset, times: 1 }],
          is_one_key: false
        });
        if (!forge.err) {
          progressed = true;
          roundHit = true;
        }
      }
    }
    if (!roundHit) break;
  }

  // 2. Equip Level-Up / Enhance (1001) across active slots (up to 3 rounds).
  for (let round = 0; round < 3; round++) {
    let roundHit = false;
    for (let equipId = 1; equipId <= count * 4; equipId++) {
      const lv = await client.pbRpc(1001, 'pb_equip_level_up_req', {
        equips: [{ id: equipId, add_level: 1 }]
      });
      if (!lv.err) {
        progressed = true;
        roundHit = true;
      }
    }
    if (!roundHit) break;
  }

  // 3. Equip Refine (1004) & Inscription (1005) across active slots.
  for (let equipId = 1; equipId <= count * 4; equipId++) {
    const ref = await client.pbRpc(1004, 'pb_equip_refine_one_key_req', {
      equip_id: equipId,
      target_level: 1
    });
    if (!ref.err) progressed = true;
    const ins = await client.pbRpc(1005, 'pb_equip_inscription_req', {
      equip_id: equipId,
      target_level: 1
    });
    if (!ins.err) progressed = true;
  }
  return progressed;
}

export async function developArtifactsFull({ client, tables, snapshot, fetchHints }) {
  await fetchHints();
  let progressed = false;
  const ownedArtifactIds = new Set((snapshot.artifacts ?? []).map(a => Number(a.tid)));

  // 1. Activate / star-up artifacts from owned chips (37060).
  for (const [chipTid, cfg] of tables.artifactChipByTid ?? []) {
    const owned = Number(snapshot.resources.get(chipTid) ?? 0n);
    if (owned >= cfg.needNum) {
      const r = await client.pbRpc(37060, 'pb_artifact_star_up_req', { tid: cfg.artifactTid, times: 1 });
      if (!r.err) {
        ownedArtifactIds.add(cfg.artifactTid);
        progressed = true;
      }
    }
  }

  // 2. Level-up (37070), Breakthrough (37071), and Handbook (37073) for owned artifacts.
  for (const artTid of ownedArtifactIds) {
    for (let step = 0; step < 8; step++) {
      const r = await client.pbRpc(37070, 'pb_artifact_level_up_req', { tid: artTid, times: 1 });
      if (!r.err) progressed = true;
      else break;
    }
    const brk = await client.etfRpc(37071, artTid);
    if (!brk.err) progressed = true;
    const hb = await client.pbRpc(37073, 'pb_artifact_handbook_level_up_req', { tid: artTid, times: 1 });
    if (!hb.err) progressed = true;
  }

  // 3. Activate all eligible artifact resonances / fetters (37069).
  const activeFetters = new Set((snapshot.artifactFetters ?? []).map(Number));
  for (const fetter of tables.artifactFetters ?? []) {
    const fTid = Number(fetter.tid);
    if (activeFetters.has(fTid)) continue;
    const reqList = Array.isArray(fetter.artifact) ? fetter.artifact : [];
    if (reqList.length > 0 && reqList.every(([aTid]) => ownedArtifactIds.has(Number(aTid)))) {
      const r = await client.etfRpc(37069, fTid);
      if (!r.err) {
        activeFetters.add(fTid);
        progressed = true;
      }
    }
  }
  return progressed;
}

export async function developElves({ client, tables, snapshot, fetchHints }) {
  if (!tables.elfChipByTid?.size) return false;
  await fetchHints();
  let progressed = false;
  for (const [chipTid, cfg] of tables.elfChipByTid) {
    const owned = Number(snapshot.resources.get(chipTid) ?? 0n);
    if (owned < cfg.needNum) continue;
    const r = await client.pbRpc(93701, 'pb_elves_up_star_req', { elves_tid: String(cfg.elfTid) });
    if (!r.err) {
      progressed = true;
      await client.pbRpc(93703, 'pb_elves_up_book_req', { elves_tid: String(cfg.elfTid) });
    }
  }
  return progressed;
}

// Phase 4C: Mid/late-game progression systems (Pre-Lineup Power sync 803, Camp Halo,
// Tactics, Destiny, Cabin & Intelli, Museum, Hero Legend, and Hero Favor awards).
export async function developEndgameSystems({ client, snapshot, gates, ctx = null }) {
  let progressed = false;
  const g = gates ?? {};
  const mark = tag => { progressed = true; ctx?.recordCoverage?.('develop', tag); };

  // 1. Sync pre-lineup combat power (803) so power milestones & rankings reflect latest strength.
  const syncRes = await client.etfRpc(803, []);
  if (!syncRes.err) mark('power_sync_803');

  // 2. Camp Halo (103101): upgrade camps 1..4 when unlocked.
  if (g.campHalo) {
    for (let camp = 1; camp <= 4; camp++) {
      const r = await client.etfRpc(103101, camp);
      if (!r.err) mark('camp_halo_103101');
    }
  }

  // 3. Tactics (84501): level up available tactic nodes.
  if (g.tactics) {
    for (let nodeId = 1; nodeId <= 6; nodeId++) {
      const r = await client.etfRpc(84501, nodeId);
      if (!r.err) mark('tactics_84501');
    }
  }

  // 4. Destiny (82601)
  if (g.destiny) {
    const r = await client.etfRpc(82601, []);
    if (!r.err) mark('destiny_82601');
  }

  // 5. Cabin (83201) + Intelli (701 unlock / 702 batch handle)
  if (g.cabin) {
    for (let cell = 1; cell <= 3; cell++) {
      const u = await client.etfRpc(83201, cell);
      if (!u.err) mark('cabin_unlock_83201');
    }
  }
  if (g.intelli) {
    const i1 = await client.etfRpc(701, []);
    if (!i1.err) mark('intelli_701');
    const i2 = await client.etfRpc(702, []);
    if (!i2.err) mark('intelli_702');
  }

  // 6. Museum popularity awards (85701)
  if (g.museum) {
    const mRes = await client.etfRpc(85701, []);
    if (!mRes.err) mark('museum_85701');
  }

  // 7. Hero Legend book awards (89801..89804)
  if (g.heroLegend) {
    for (const cmd of [89801, 89802, 89803, 89804]) {
      const r = await client.etfRpc(cmd, []);
      if (!r.err) mark(`hero_legend_${cmd}`);
    }
  }

  // 8. Hero Favor level awards (653) for top owned heroes
  const heroTids = [...new Set((snapshot?.heroes ?? []).map(h => Number(h.tid)).filter(id => id > 0))].slice(0, 6);
  for (const tid of heroTids) {
    const r = await client.pbRpc(653, 'pb_hero_favour_level_award_req', {
      hero_tid: tid,
      tid_list: [1, 2, 3, 4, 5]
    });
    if (!r.err) mark('hero_favor_653');
  }

  return progressed;
}
