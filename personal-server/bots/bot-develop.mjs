// Full combat-power maximization helpers for bots:
// Hero Handbook (655/645), Hero Bonds (654), Team Genre (91402), Skin Handbook (76008),
// 5-Star Awakening (640), Equip Forge/LevelUp (1002/1001), Artifacts (37060/37070/37071/37069/37073),
// and Elves (93701/93703).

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
