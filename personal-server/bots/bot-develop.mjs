// Full combat-power maximization helpers for bots:
// Hero Handbook (655/645), Hero Bonds (654), Team Genre (91402), Skin Handbook (76008),
// 5-Star Awakening (640), Equip Forge/LevelUp/Refine/Inscription (1002/1001/1004/1005),
// Artifacts (37060/37070/37071/37069/37073), Elves (93701/93703),
// and Phase 4C endgame systems (803/103101/84501/82601/83201/701/702/85701/89801-89804/653).

import { readHeroTables } from '../config/hero-tables.mjs';
import { readHeroBondTables } from '../config/hero-bond-tables.mjs';
import { readEquipTables } from '../config/equip-tables.mjs';
import { readTacticsTables } from '../config/tactics-tables.mjs';
import { readDestinyTables } from '../config/destiny-tables.mjs';
import { campsiteGroupsForRoleLevel } from '../config/cabin-tables.mjs';
import { gatherFetterRequirements } from '../game/hero-fetter-rules.mjs';
import { hasBit, readRawBitBlock } from '../game/bit-block.mjs';

export async function developHeroHandbookAndBonds({ client, snapshot }) {
  let progressed = false;
  const configs = readHeroTables().Hero;
  const owned = new Set(snapshot.heroes.map(hero => Number(hero.tid)));
  const heroTids = [...owned].filter(id => configs.has(id) && !configs.get(id).not_in_guide);
  if (!heroTids.length) return false;

  // 1. Hero Handbook own awards (655): claim one-time diamond/stat reward per owned hero.
  const awards = await client.rpc(655, Buffer.alloc(0));
  if (!awards.err && client.codec.unpack('pb_hero_handbook_own_award_back', awards.bytes).res_change?.changes.length) progressed = true;

  // 2. Hero Handbook one-key raise-up (645): permanent all-hero stat boost.
  const raiseRes = await client.pbRpc(645, 'pb_hero_handbook_raise_one_key_req', { hero_id: heroTids });
  if (!raiseRes.err) progressed = true;

  const fetters = readHeroBondTables().Fetter;
  for (const tid of heroTids) {
    const rule = fetters.get(tid);
    for (let slot = 0; slot < (rule?.gather_args?.length ?? 0); slot++) {
      const needed = gatherFetterRequirements(rule, slot);
      if (!needed.length || !needed.every(id => owned.has(id))) continue;
      const r = await client.pbRpc(654, 'pb_active_fetter_req', { hero_tid: tid, fetter_idx: slot + 1 });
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

export async function developEquipFull({ client, activeCount, snapshot }) {
  let progressed = false;
  const count = Math.min(Number(activeCount || 0), 6);
  if (count <= 0) return false;

  const tables = readEquipTables();
  const equips = new Map(snapshot.equips.map(row => [row.id, row]));
  for (let id = 1; id <= count * 4; id++) {
    let equip = equips.get(id);
    let config = tables.Equip.get(equip?.tid);
    if (!config || equip.level >= config.lv_max) {
      const forge = await client.pbRpc(1002, 'pb_equip_forge_req', {
        equips: [{ index: Math.ceil(id / 4), equip_id: id, times: 1 }]
      });
      if (!forge.err) {
        [equip] = client.codec.unpack('pb_equip_forge_rsp', forge.bytes).equip;
        equips.set(id, equip);
        config = tables.Equip.get(equip.tid);
        progressed = true;
      }
    }
    if (!config) continue;
    const add = Math.min(10, config.lv_max - equip.level);
    if (add > 0) {
      const level = add_level => client.pbRpc(1001, 'pb_equip_level_up_req', { equips: [{ id, add_level }] });
      let result = await level(add);
      if (result.err && add > 1) result = await level(1);
      if (!result.err) {
        Object.assign(equip, client.codec.unpack('pb_equip_level_up_rsp', result.bytes).equips[0]);
        progressed = true;
      }
    }
    for (const [cmd, field, schema] of [[1004, 'refine', 'pb_equip_refine_one_key_req'], [1005, 'inscription', 'pb_equip_inscription_req']]) {
      const target = (equip[field] ?? 0) + 1;
      if (target > config[`${field}_limit_lv`]) continue;
      const r = await client.pbRpc(cmd, schema, { equip_id: id, target_level: target });
      if (!r.err) {
        equip[field] = target;
        progressed = true;
      }
    }
  }
  snapshot.equips = [...equips.values()];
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

async function spendTacticsPoints(client, snapshot) {
  const tables = readTacticsTables();
  let points = Number(snapshot.resources.get(String(tables.tacticsPointItem)) ?? 0);
  if (!points) return false;
  const levels = new Map(snapshot.tactics.flatMap(chapter => chapter.sub_list.map(node => [node.node_tid, node.level ?? 0])));
  let changed = false;
  for (const chapter of tables.chapterTids) {
    const root = tables.rootForChapter(chapter);
    if (chapter > 1 && !levels.get(root.tid) &&
        tables.totalPoints(levels, chapter - 1) < tables.chapterForTid(chapter - 1).openNext) break;
    for (const node of tables.nodesByChapter.get(chapter)) {
      const parent = tables.nodeForTid(node.parentNode);
      if (parent && (levels.get(parent.tid) ?? 0) < parent.openNext) continue;
      let level = levels.get(node.tid) ?? 0;
      while (level < tables.levelsPerNode) {
        const cost = tables.attrForTid(node.levelAttrs[level]).cost;
        if (points < cost) break;
        const result = await client.etfRpc(84501, node.tid);
        if (result.err) break;
        levels.set(node.tid, ++level);
        points -= cost;
        changed = true;
      }
    }
  }
  return changed;
}

async function developCabin(client, snapshot, ctx, mark) {
  const groups = snapshot.cabins;
  const used = new Set(groups.flatMap(group => group.hero_list.map(String)));
  const heroes = snapshot.heroes.filter(hero => !used.has(String(hero.uid)))
    .sort((a, b) => (b.star ?? 0) - (a.star ?? 0));
  const heroTable = readHeroTables().Hero;
  const placements = [];
  for (const rule of campsiteGroupsForRoleLevel(snapshot.level)) {
    const group = groups.find(row => row.group_id === rule.groupId);
    const bits = readRawBitBlock(group?.cell_states);
    const request = { group_id: rule.groupId, cell_index_list: [], hero_uid_list: [] };
    for (let cell = 1; cell <= rule.gridNum; cell++) {
      if (!hasBit(bits, cell) || Number(group.hero_list[cell - 1]) > 0) continue;
      const index = heroes.findIndex(hero => {
        const cfg = heroTable.get(Number(hero.tid));
        return cfg && (!rule.camp || cfg.camp === rule.camp) && (!rule.profession || cfg.profession === rule.profession);
      });
      if (index < 0) break;
      request.cell_index_list.push(cell);
      request.hero_uid_list.push(heroes.splice(index, 1)[0].uid);
    }
    if (request.hero_uid_list.length) placements.push(request);
  }
  if (placements.length) {
    const result = await client.pbRpc(83202, 'pb_campsite_place', { place_groups: placements });
    if (!result.err) {
      for (const row of client.codec.unpack('pb_campsite_data', result.bytes).groups_data) {
        Object.assign(groups.find(group => group.group_id === row.group_id), row);
      }
      mark('cabin_place_83202');
    }
  }
  const slots = snapshot.intelligence;
  const unlock = groups.filter(group => group.group_id <= 8 && group.hero_list.filter(id => Number(id) > 0).length >= 3
    && !slots.some(entry => entry.type === group.group_id)).map(group => group.group_id);
  if (unlock.length) {
    const result = await client.pbRpc(701, 'pb_intelli_unlock_req', { intelli_id_list: unlock });
    if (!result.err) {
      slots.push(...client.codec.unpack('intelli_to_client', result.bytes).intelli_list);
      mark('intelli_701');
    }
  }
  const active = slots.filter(entry => !entry.finished && entry.tid);
  const start_list = active.filter(entry => !entry.finish_time).map(entry => entry.type);
  const finish_list = active.filter(entry => entry.finish_time > 0 && entry.finish_time <= ctx.nowSec).map(entry => entry.type);
  if (start_list.length || finish_list.length) {
    const result = await client.pbRpc(702, 'pb_intelli_batch_handle', { start_list, finish_list });
    if (!result.err) {
      snapshot.intelligence = client.codec.unpack('intelli_to_client', result.bytes).intelli_list;
      mark('intelli_702');
    }
  }
}

async function advanceDestiny(client, snapshot) {
  const tables = readDestinyTables();
  const funds = new Map(snapshot.resources);
  let progressed = false;
  while (snapshot.destiny) {
    const { cur_stage, slot_state } = snapshot.destiny;
    const bits = readRawBitBlock(slot_state);
    const ids = [];
    for (const [id, row] of tables.up) {
      if (Math.floor(id / 100) !== cur_stage || hasBit(bits, id % 100)) continue;
      if (row.active_res_list.some(([tid, count]) => (funds.get(String(tid)) ?? 0n) < BigInt(count))) continue;
      for (const [tid, count] of row.active_res_list) funds.set(String(tid), funds.get(String(tid)) - BigInt(count));
      ids.push(id);
    }
    if (!ids.length) break;
    const result = await client.etfRpc(82601, ids);
    if (result.err) break;
    snapshot.destiny = client.codec.unpack('pb_destiny_up_back', result.bytes).destiny;
    progressed = true;
    if (snapshot.destiny.cur_stage <= cur_stage) break;
  }
  return progressed;
}

// Phase 4C: Mid/late-game progression systems (Pre-Lineup Power sync 803, Camp Halo,
// Tactics, Destiny, Cabin & Intelli, Museum, Hero Legend, and Hero Favor awards).
export async function developEndgameSystems({ client, snapshot, gates, ctx = null }) {
  let progressed = false;
  const g = gates ?? {};
  const mark = tag => { progressed = true; ctx?.recordCoverage?.('develop', tag); };

  // 2. Camp Halo (103101): upgrade camps 1..4 when unlocked.
  if (g.campHalo) {
    for (let camp = 1; camp <= 4; camp++) {
      const r = await client.etfRpc(103101, camp);
      if (!r.err) mark('camp_halo_103101');
    }
  }

  if (g.tactics && await spendTacticsPoints(client, snapshot)) mark('tactics_84501');
  if (g.destiny && await advanceDestiny(client, snapshot)) mark('destiny_82601');
  if (g.cabin && snapshot.cabins.length) await developCabin(client, snapshot, ctx, mark);
  const syncRes = await client.etfRpc(803, snapshot.lineup.cur_pre_index || 1);
  if (!syncRes.err) ctx?.recordCoverage('develop', 'power_sync_803');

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
