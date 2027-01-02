import { encodeEtf } from './bot-client.mjs';
import { swapArenaRobotDetailForRank } from '../config/arena-tables.mjs';
import { buildCampLineup } from './bot-persona.mjs';
import { hasBit, readRawBitBlock } from '../game/bit-block.mjs';

export async function claimJourneyBoxes(ctx) {
  const { mission } = ctx.tables;
  const current = mission.sections.get(ctx.missionId);
  if (!current) return false;
  const bits = readRawBitBlock(ctx.snapshot.mission.box_award);
  const passes = new Map();
  for (const row of mission.sections.values()) {
    if (row.belong_chapter > current.belong_chapter) continue;
    if (row.belong_chapter === current.belong_chapter && row.index > current.index) continue;
    passes.set(row.belong_chapter, (passes.get(row.belong_chapter) ?? 0) + 1);
  }
  const ids = [...mission.boxes.values()].filter(box => !hasBit(bits, box.tid) &&
    (passes.get(box.belong_chapter) ?? 0) >= box.need_pass).map(box => box.tid);
  if (!ids.length) return false;
  const result = await ctx.client.etfRpc(506, ids);
  if (result.err) return false;
  ctx.snapshot.mission = ctx.client.codec.unpack('pb_mission_rsp', result.bytes).mission;
  ctx.recordCoverage('rewards', 'journey_boxes_506');
  return true;
}

export async function advanceElite(ctx) {
  const { client, snapshot, tables } = ctx;
  const current = tables.game.EliteMission.get(Number(snapshot.elite.mission_id))?.index ?? 0;
  let progress = current;
  for (const row of tables.eliteStages) {
    if (row.index <= current) continue;
    if (row.index !== progress + 1 || progress >= current + 6 || ctx.isBudgetExhausted()) break;
    const result = await client.pbRpc(201, 'pb_fight_request', {
      fight_tid: row.fight, stm_type: 1,
      req: client.codec.pack('pb_elite_mission_req', { mission_id: row.tid }),
      loc: [{ team_id: 1, loc: ctx.activeLoc }]
    });
    if (result.err || client.codec.unpack('pb_fight_response', result.bytes).stm?.result !== 1) break;
    snapshot.elite.mission_id = String(row.tid);
    progress = row.index;
  }
  const received = readRawBitBlock(snapshot.elite.box_award_bin);
  const eligible = [...tables.game.Box.values()].filter(row =>
    !hasBit(received, row.tid) && tables.game.EliteMission.get(row.open_mission_id)?.index <= progress);
  if (eligible.length) {
    const result = await client.pbRpc(87002, 'pb_elite_mission_box_award_req', { box_id_list: eligible.map(row => row.tid) });
    if (!result.err) ctx.recordCoverage('rewards', 'elite_boxes_87002');
  }
  if (progress > current) ctx.recordCoverage('pve', 'elite_fight');
  return progress > current;
}

// Dragon Bounty (恶龙悬赏: MissionTable.Boss 1..10)
export async function runDragonBounty({ client, tables, snapshot, activeLoc, missionId, serverDay }) {
  if (!activeLoc.length || !tables.orderedBosses?.length) return false;
  const currentChapter = Math.floor(Number(missionId || 0) / 10000);
  const cleared = readRawBitBlock(snapshot.mission?.boss_bin);
  let clearedAny = false;
  for (const boss of tables.orderedBosses) {
    const bossTid = Number(boss.tid);
    const openChapter = Number(boss.open_chapter ?? 0);
    const openServerDay = Number(boss.open_server_day ?? 0);
    if (openChapter > 0 && currentChapter < openChapter) continue;
    if (openServerDay > 0 && serverDay < openServerDay) continue;
    if (hasBit(cleared, bossTid)) continue;
    const startRes = await client.pbRpc(201, 'pb_fight_request', {
      fight_tid: Number(boss.fight),
      stm_type: 1,
      req: client.codec.pack('mission_fight_req', { mission_id: 0, boss_tid: bossTid }),
      loc: [{ team_id: 1, loc: activeLoc }]
    });
    if (startRes.err) continue;
    const fightRsp = client.codec.unpack('pb_fight_response', startRes.bytes);
    const result = Number(fightRsp?.report?.final_result ?? fightRsp?.stm?.result);
    if (result === 1) {
      clearedAny = true;
    } else {
      break;
    }
  }
  return clearedAny;
}

// Peak Tower (勇士之塔: FunOpen 1056) + daily & milestone rewards (1104/1111/9005[1602])
export async function runPeakTower({ client, tables, activeLoc, peakTowerLayer, maxSteps }) {
  let layer = Number(peakTowerLayer || 0);
  let cleared = 0;
  for (let step = 0; step < maxSteps; step++) {
    const nextLayer = layer + 1;
    const row = tables.orderedTower[nextLayer - 1];
    if (!row) break;
    const fightTid = Number(row.fight ?? (1010000 + nextLayer));
    const startRes = await client.pbRpc(201, 'pb_fight_request', {
      fight_tid: fightTid,
      stm_type: 1,
      req: client.codec.pack('peak_tower_req', { challenge_tid: nextLayer }),
      loc: [{ team_id: 1, loc: activeLoc }]
    });
    if (startRes.err) break;
    const fightRsp = client.codec.unpack('pb_fight_response', startRes.bytes);
    const result = Number(fightRsp?.report?.final_result ?? fightRsp?.stm?.result ?? 1);
    if (result !== 1) break;
    layer = nextLayer;
    cleared++;
  }
  if (layer > 0) {
    await client.etfRpc(1104, []);
    await client.etfRpc(1111, []);
    await client.etfRpc(9005, [1602]);
  }
  return { cleared, peakTowerLayer: layer };
}

// World Boss (魔王讨伐战: 91801 enter -> 201 fight -> 91803 kill -> 91805 achieve -> 91802 leave)
export async function runWorldBoss({ client, tables, snapshot, activeLoc }) {
  if (!activeLoc.length || !tables.worldBoss?.bosses?.size) return false;
  let didWork = false;
  const enterRes = await client.etfRpc(91801, []);
  let bossTid = Number(snapshot.worldBoss?.boss_tid ?? snapshot.worldBoss?.tid ?? 0);
  if (!enterRes.err && enterRes.bytes.length) {
    try {
      const serverData = client.codec.unpack('pb_world_boss_server', enterRes.bytes);
      if (Number(serverData?.boss_tid ?? 0) > 0) bossTid = Number(serverData.boss_tid);
    } catch {}
  }
  const boss = (bossTid > 0 ? tables.worldBoss.bosses.get(bossTid) : null)
    ?? [...tables.worldBoss.bosses.values()][0];
  const fightTid = Array.isArray(boss?.fight_tid) ? Number(boss.fight_tid[0] ?? 0) : Number(boss?.fight_tid ?? 0);
  if (fightTid > 0) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await client.pbRpc(201, 'pb_fight_request', {
        fight_tid: fightTid,
        stm_type: 1,
        req: Buffer.alloc(0),
        loc: [{ team_id: 1, loc: activeLoc }]
      });
      if (res.err) break;
      didWork = true;
    }
  }
  const killRes = await client.etfRpc(91803, []);
  if (!killRes.err) didWork = true;
  const achieveIds = [...(tables.worldBoss.achievements?.keys?.() ?? [])].map(Number).filter(id => id > 0);
  if (achieveIds.length > 0) {
    const achRes = await client.pbRpc(91805, 'pb_world_boss_achieve_reward_req', {
      tid_list: achieveIds
    });
    if (!achRes.err) didWork = true;
  }
  await client.etfRpc(91802, []);
  return didWork;
}

// Pit Lord (深渊首领: 92804 free award -> 201 fight each lord -> 92801 rank award)
export async function runPitLord({ client, tables, snapshot, activeLoc }) {
  if (!activeLoc.length || !tables.pitLord?.levels?.size) return false;
  let didWork = false;
  const freeRes = await client.etfRpc(92804, []);
  if (!freeRes.err) didWork = true;

  // Determine active level IDs from login module 530 (pb_pit_lord_sys.lords) or default first levels [1001,2001,3001,4001].
  const lordLevels = [];
  const stateLords = snapshot.pitLord?.lords ?? [];
  if (Array.isArray(stateLords) && stateLords.length > 0) {
    for (const entry of stateLords) {
      const lvId = Number(entry?.level_id ?? entry?.cur_level_id ?? entry?.tid ?? 0);
      if (lvId > 0 && tables.pitLord.levels.has(lvId)) lordLevels.push(lvId);
    }
  }
  if (!lordLevels.length) {
    for (const fallbackId of [1001, 2001, 3001, 4001]) {
      if (tables.pitLord.levels.has(fallbackId)) lordLevels.push(fallbackId);
    }
  }

  for (const levelId of lordLevels) {
    const row = tables.pitLord.levels.get(levelId);
    const fightTid = Number(row?.fight_tid ?? 0);
    if (fightTid <= 0) continue;
    const reqBytes = await encodeEtf(levelId);
    const res = await client.pbRpc(201, 'pb_fight_request', {
      fight_tid: fightTid,
      stm_type: 1,
      req: reqBytes,
      loc: [{ team_id: 1, loc: activeLoc }]
    });
    if (!res.err) didWork = true;
  }

  for (const lordId of [1, 2, 3, 4]) {
    const r = await client.etfRpc(92801, lordId);
    if (!r.err) didWork = true;
  }
  return didWork;
}

// Reserve a bounded daily set of ranked fights even after long development sessions.
export async function runTournament({ client, ctx, rand, fight = 88505 }) {
  const rounds = rand() < 0.5 ? 1 : 2;
  let completed = 0;
  for (let i = 0; i < 5 && completed < rounds; i++) {
    const key = `${fight}:${i}`;
    if (ctx.isDoneToday(key)) continue;
    const result = await client.etfRpc(fight, []);
    if (result.err) {
      ctx.errors.push(`${fight}: ${result.err}`);
      break;
    }
    ctx.markDoneToday(key);
    ctx.recordCoverage('pve', String(fight));
    completed++;
  }
  if (completed) {
    const rewards = fight === 88505 ? [88502, 88503] : [84002, 84003];
    for (const cmd of rewards) await client.etfRpc(cmd, []);
  }
  return completed > 0;
}

export async function runArenaContest({ client, ctx }) {
  const result = await client.etfRpc(83303, []);
  if (result.err) {
    ctx.errors.push(`83303: ${result.err}`);
    return false;
  }
  ctx.markDoneToday('83303');
  ctx.recordCoverage('pve', 'arena_contest');
  return true;
}

// Swap Arena (抢占天梯: 4031 match -> 201 fight easiest climbable opponent -> 4038 first-rank award)
// Peaks during 20:00-21:55 UTC+8 right before the 22:00 daily settlement window.
export async function runSwapArenaSmart({ client, tables, activeLoc, nowSec = Math.floor(Date.now() / 1000), rand = Math.random, ctx = null }) {
  if (!activeLoc.length) return false;
  const utc8Hour = Math.floor(((nowSec + 8 * 3600) % 86400) / 3600);
  const isPreSettleRush = utc8Hour >= 20 && utc8Hour < 22;
  const maxAttempts = isPreSettleRush ? 7 : 5;
  let fought = 0;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const matchRes = await client.etfRpc(4031, []);
    if (matchRes.err || !matchRes.bytes.length) break;
    let matchData;
    try { matchData = client.codec.unpack('pb_swap_arena_match_toc', matchRes.bytes); } catch { break; }
    const allEntries = (matchData?.match_list ?? []).filter(m => Number(m?.rank ?? 0) > 0);
    const selfEntry = allEntries.find(m => Number(m?.role_id ?? 0) === Number(client.roleId));
    const selfRank = Number(selfEntry?.rank ?? 5000);
    const list = allEntries.filter(m => {
      const r = Number(m.rank);
      if (r === selfRank) return false;
      if (selfRank > 20 && r <= 10) return false;
      return r < selfRank;
    });
    if (!list.length) break;
    const sorted = [...list].sort((a, b) => Number(b.rank ?? 0) - Number(a.rank ?? 0));
    const target = sorted[Math.min(sorted.length - 1, Math.floor(rand() * Math.min(2, sorted.length)))];
    const robotDetail = swapArenaRobotDetailForRank(tables.swapArena, Number(target.rank));
    const fightTid = Number(robotDetail?.fight_id ?? 5400046);
    const fightRes = await client.pbRpc(201, 'pb_fight_request', {
      fight_tid: fightTid,
      stm_type: 1,
      req: client.codec.pack('pb_swap_arena_fight_req', {
        rank: Number(target.rank),
        role_id: String(Number(target.role_id ?? 0))
      }),
      loc: [{ team_id: 1, loc: activeLoc }]
    });
    if (fightRes.err) break;
    fought++;
  }

  // Claim first-rank milestone awards (4038) after climbing.
  if (fought > 0) {
    ctx?.recordCoverage?.('pve', 'swap_arena');
    for (let awardId = 1; awardId <= 12; awardId++) {
      const r = await client.etfRpc(4038, awardId);
      if (!r.err) ctx?.recordCoverage?.('rewards', 'swap_arena_4038');
    }
  }
  return fought > 0;
}

// Phase 4D: Mid/late-game PVE/PVP sweepers (Elite Mission, Camp Tower, Trials, Hunter/Top/Overall PVP, Martial Club, Tower Defense).
export async function runExpandedPveAndPvp({ client, snapshot, tables, gates, ctx = null }) {
  let didWork = false;
  const g = gates ?? {};
  const mark = (cat, tag) => { didWork = true; ctx?.recordCoverage?.(cat, tag); };

  if (g.eliteMission && snapshot.elite.mission_id) {
    const stage = tables.game.EliteMission.get(Number(snapshot.elite.mission_id));
    if (stage) {
      const result = await client.etfRpc(87003, stage.belong_chapter);
      if (!result.err) mark('pve', 'elite_mission_87003');
    }
  }

  // 2. Camp Tower (93601 cross award / 93602 first award) — verifies camp lineup availability first
  if (g.campTower) {
    for (let camp = 1; camp <= 4; camp++) {
      const { activeLoc: campLoc } = buildCampLineup(snapshot, tables.hero?.Hero, camp);
      if (!campLoc.length) continue;
      const firstRes = await client.pbRpc(93602, 'pb_camp_tower_first_award_req', { first_tid: String(camp * 1000 + 1) });
      if (!firstRes.err) mark('pve', 'camp_tower_93602');
      const crossRes = await client.pbRpc(93601, 'pb_camp_tower_cross_award_req', { first_tid: String(camp * 1000 + 1) });
      if (!crossRes.err) mark('pve', 'camp_tower_93601');
    }
  }

  // 3. Soul Trial (87104/87105) & Scarlet Trial (89101)
  if (g.soulTrial) {
    for (const cmd of [87104, 87105]) {
      const r = await client.etfRpc(cmd, []);
      if (!r.err) mark('pve', `soul_trial_${cmd}`);
    }
  }
  if (g.scarletTrial) {
    const r = await client.etfRpc(89101, []);
    if (!r.err) mark('pve', 'scarlet_trial_89101');
  }

  // 4. Fame Hall stage awards (91103) — strictly gated by FunOpen 1218 (Lv.32 + Day 2)
  if (g.fameHall) {
    const r = await client.etfRpc(91103, []);
    if (!r.err) mark('pve', 'fame_hall_91103');
  }

  if (g.martialClub) {
    for (const cmd of [84401, 84431, 84432]) {
      const r = await client.etfRpc(cmd, []);
      if (!r.err) mark('pve', `martial_club_${cmd}`);
    }
  }
  if (g.towerDefense) {
    const r = await client.etfRpc(97603, []);
    if (!r.err) mark('pve', 'tower_defense_97603');
  }
  if (g.swapArena) {
    for (const cmd of [98505, 98527, 101102, 101103]) {
      const r = await client.etfRpc(cmd, []);
      if (!r.err) mark('pve', `pvp_award_${cmd}`);
    }
  }

  return didWork;
}
