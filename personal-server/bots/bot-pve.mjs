import { encodeEtf } from './bot-client.mjs';

function isBossClearedFromBin(bossBin, bossTid) {
  if (!bossBin || !bossTid) return false;
  const buf = Buffer.isBuffer(bossBin)
    ? bossBin
    : (typeof bossBin === 'string' && bossBin.length ? Buffer.from(bossBin, 'base64') : null);
  if (!buf || !buf.length) return false;
  const bitIdx = Number(bossTid) - 1;
  const byteIdx = Math.floor(bitIdx / 8);
  if (byteIdx < 0 || byteIdx >= buf.length) return false;
  // Core.BitBlock uses MSB-first bit ordering (bit 0 = 0x80).
  return (buf[byteIdx] & (0x80 >> (bitIdx % 8))) !== 0;
}

// Dragon Bounty (恶龙悬赏: MissionTable.Boss 1..10)
export async function runDragonBounty({ client, tables, snapshot, activeLoc, missionId, serverDay }) {
  if (!activeLoc.length || !tables.orderedBosses?.length) return false;
  const currentChapter = Math.floor(Number(missionId || 0) / 10000);
  let clearedAny = false;
  for (const boss of tables.orderedBosses) {
    const bossTid = Number(boss.tid);
    const openChapter = Number(boss.open_chapter ?? 0);
    const openServerDay = Number(boss.open_server_day ?? 0);
    if (openChapter > 0 && currentChapter < openChapter) continue;
    if (openServerDay > 0 && serverDay < openServerDay) continue;
    if (isBossClearedFromBin(snapshot.mission?.boss_bin, bossTid)) continue;
    const startRes = await client.pbRpc(201, 'pb_fight_request', {
      fight_tid: Number(boss.fight),
      stm_type: 1,
      req: client.codec.pack('mission_fight_req', { mission_id: 0, boss_tid: bossTid }),
      loc: [{ team_id: 1, loc: activeLoc }]
    });
    if (startRes.err) continue;
    const fightRsp = client.codec.unpack('pb_fight_response', startRes.bytes);
    const result = Number(fightRsp?.report?.final_result ?? fightRsp?.stm?.result ?? 1);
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
  // 91802 (leaveMap) is a one-way notification (noReply: true); do not await a response frame.
  await client.etfSend(91802, []);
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

// Tournament (巅峰对决: 88505 fight + 88502 daily award + 88503 season award)
export async function runTournament({ client }) {
  let didWork = false;
  for (let i = 0; i < 2; i++) {
    const r = await client.etfRpc(88505, []);
    if (!r.err) didWork = true;
    else break;
  }
  for (const cmd of [88502, 88503]) {
    const r = await client.etfRpc(cmd, []);
    if (!r.err) didWork = true;
  }
  return didWork;
}

// Arena Contest (竞技场大赛: 83303 sign-up + 83305 fight award + 83313 task award)
export async function runArenaContest({ client }) {
  let didWork = false;
  for (const cmd of [83303, 83305, 83313]) {
    const r = await client.etfRpc(cmd, []);
    if (!r.err) didWork = true;
  }
  return didWork;
}
