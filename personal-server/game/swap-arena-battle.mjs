import { GameError } from './hero-progression.mjs';
import { readSwapArenaTables, swapArenaRobotDetailForRank } from '../config/arena-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { buildFightReport, battleSeed, rosterFor, simulatePvpBattle } from './pvp-battle.mjs';
import { assembleHeroAttributes } from './attribute-service.mjs';
import { RANK_IDS } from '../config/rank-tables.mjs';

export const SWAP_ARENA_REPORT_TYPE = 54;
const STM_TYPE_SYNC = 1;
const LINEUP_TYPE_SWAP_ARENA = 40;

export function parseSwapArenaFightRequest(tables, codec, request) {
  const outerFightTid = Number(request?.fight_tid ?? 0);
  if (!Number.isSafeInteger(outerFightTid) || outerFightTid <= 0) return null;
  let detail = null;
  for (const row of (tables?.robotDetail?.values?.() ?? [])) {
    if (Number(row.fight_id) === outerFightTid) {
      detail = row;
      break;
    }
  }
  const inRange = outerFightTid >= 5400000 && outerFightTid <= 5499999;
  if (!detail && !inRange) return null;
  let req = {};
  const raw = request?.req;
  const rawBuf = Buffer.isBuffer(raw) ? raw : (typeof raw === 'string' && raw.length ? Buffer.from(raw, 'base64') : null);
  if (rawBuf && rawBuf.length) {
    try {
      req = codec.unpack('pb_swap_arena_fight_req', rawBuf);
    } catch {
      if (!detail) return null;
    }
  }
  const enemyRank = Number(req?.rank ?? 0);
  const enemyRoleId = Number(req?.role_id ?? 0);
  if (!detail && (!Number.isSafeInteger(enemyRank) || enemyRank <= 0)) return null;
  return { fightTid: outerFightTid, detail, enemyRank, enemyRoleId };
}

export function createSwapArenaBattle({
  store,
  codec,
  swapArena,
  ranks = null,
  tables = readSwapArenaTables(),
  heroTables = readHeroTables(),
  attributeTables = readAttributeTables(),
  now = Date.now,
  logger = () => {}
}) {
  const log = event => { try { logger({ service: 'swap_arena_battle', ...event }); } catch {} };
  let pending = null;
  let lastSettlement = null;
  let fightSeq = 0;

  function matches(request) {
    try {
      return Boolean(parseSwapArenaFightRequest(tables, codec, request));
    } catch {
      return false;
    }
  }

  function buildAttackerRoster(model, fightAttributeTables, nowMs) {
    try {
      return rosterFor({ model, lineupType: LINEUP_TYPE_SWAP_ARENA, heroTables, attributeTables: fightAttributeTables, at: nowMs });
    } catch {
      return rosterFor({ model, lineupType: 1, heroTables, attributeTables: fightAttributeTables, at: nowMs });
    }
  }

  const robotHeroPool = [...(heroTables?.Hero?.values?.() ?? [])]
    .filter(h => Number(h.tid) > 1000000 && Number(h.quality ?? 0) >= 20 && Number(h.quality ?? 0) <= 50 && (heroTables?.Ability?.get?.(Number(h.tid))?.ability?.length ?? 0) > 0)
    .sort((a, b) => Number(a.tid) - Number(b.tid));

  function buildDefenderRoster(attacker, detail, fightTid, enemyRank, fightAttributeTables) {
    const targetPower = Math.max(1000, Number(detail?.power ?? 41000));
    const botLv = Math.max(1, Number(detail?.robot_lv ?? 18));
    const teamSize = Math.min(6, Math.max(1, robotHeroPool.length));
    let seed = battleSeed(`swap_bot:${fightTid}:${enemyRank}`) >>> 0;
    const picked = [];
    const used = new Set();
    if (robotHeroPool.length >= teamSize) {
      for (let i = 0; i < robotHeroPool.length && picked.length < teamSize; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const candidate = robotHeroPool[seed % robotHeroPool.length];
        if (!used.has(Number(candidate.tid))) {
          used.add(Number(candidate.tid));
          picked.push(candidate);
        }
      }
      for (const candidate of robotHeroPool) {
        if (picked.length >= teamSize) break;
        if (!used.has(Number(candidate.tid))) {
          used.add(Number(candidate.tid));
          picked.push(candidate);
        }
      }
    }
    if (!picked.length) {
      const atkPower = Math.max(1, Number(attacker.power ?? 1));
      const scale = Math.max(0.05, Math.min(2.0, targetPower / atkPower));
      return {
        ...attacker,
        power: targetPower,
        entries: attacker.entries.map((entry, idx) => ({
          ...entry,
          uid: String(900000 + idx + 1),
          hero: { ...entry.hero, uid: String(900000 + idx + 1), level: botLv },
          stats: {
            ...entry.stats,
            hp: Math.max(100, Math.round(Number(entry.stats?.hp ?? 1000) * scale)),
            attack: Math.max(50, Math.round(Number(entry.stats?.attack ?? 200) * scale)),
            physicalDefense: Math.max(20, Math.round(Number(entry.stats?.physicalDefense ?? 100) * scale)),
            magicDefense: Math.max(20, Math.round(Number(entry.stats?.magicDefense ?? 100) * scale))
          }
        }))
      };
    }
    const rawEntries = picked.map((cfg, idx) => {
      const uid = String(900000 + idx + 1);
      const hero = {
        tid: String(cfg.tid),
        uid,
        count: 1,
        level: botLv,
        star: Math.min(5, Math.max(0, Math.floor(botLv / 20))),
        star_progress: 0,
        breakthrough_level: Math.min(5, Math.floor(botLv / 20)),
        quality: Number(cfg.quality ?? 30),
        relic: [],
        source_point_list: [],
        pendant_select_list: [],
        up_star_high_consume: []
      };
      let stats = { hp: 2000 * botLv, attack: 300 * botLv, physicalDefense: 120 * botLv, magicDefense: 120 * botLv, speed: 100 };
      let power = Math.max(100, Math.round(targetPower / picked.length));
      try {
        const assembled = assembleHeroAttributes({ hero, heroTables, attributeTables: fightAttributeTables });
        if (assembled?.stats) stats = assembled.stats;
        if (Number(assembled?.power ?? 0) > 0) power = Number(assembled.power);
      } catch {}
      return {
        loc: idx + 1,
        index: idx + 1,
        tid: Number(cfg.tid),
        uid,
        hero,
        stats,
        power,
        equipIds: [],
        relicIds: []
      };
    });
    const rawTotalPower = Math.max(1, rawEntries.reduce((sum, e) => sum + Number(e.power ?? 0), 0));
    const scale = Math.max(0.1, Math.min(5.0, targetPower / rawTotalPower));
    const entries = rawEntries.map(entry => ({
      ...entry,
      power: Math.max(100, Math.round(entry.power * scale)),
      stats: {
        ...entry.stats,
        hp: Math.max(100, Math.round(Number(entry.stats?.hp ?? 1000) * scale)),
        attack: Math.max(50, Math.round(Number(entry.stats?.attack ?? 200) * scale)),
        physicalDefense: Math.max(20, Math.round(Number(entry.stats?.physicalDefense ?? 100) * scale)),
        magicDefense: Math.max(20, Math.round(Number(entry.stats?.magicDefense ?? 100) * scale))
      }
    }));
    return {
      lineupType: LINEUP_TYPE_SWAP_ARENA,
      power: targetPower,
      entries,
      artifactIds: [],
      artifactSlots: 0
    };
  }

  function commitSettlement(entry) {
    const settled = swapArena.settleFight({
      won: entry.won,
      enemyRank: entry.enemyRank,
      enemyRoleId: entry.enemyRoleId,
      fightId: entry.fightId,
      nowMs: entry.nowMs
    }).value;
    if (ranks && settled.rank > 0) {
      try {
        ranks.recordScore(RANK_IDS.SWAP_ARENA, store.state().roleId, settled.rank);
      } catch {}
    }
    const toc = {
      res: { changes: settled.resChanges ?? [], is_overflow: false },
      fight_award: settled.fightAward ?? { award_group: [], award_index: 0 },
      rank_award: [],
      match_list: settled.matchList ?? [],
      cur_rank: settled.rank,
      history_rank: settled.historyRank,
      fight_report: settled.fightReport,
      start_rank: settled.startRank
    };
    const stm = {
      result: entry.result,
      stm_data: codec.pack('pb_swap_arena_fight_toc', toc),
      exception: false,
      finish: true
    };
    const response = {
      value: {
        fightTid: entry.fightTid,
        enemyRank: entry.enemyRank,
        won: entry.won,
        startRank: settled.startRank,
        curRank: settled.rank,
        historyRank: settled.historyRank
      },
      stm,
      data: codec.pack('pb_fight_settlement_response', { stm })
    };
    log({
      event: 'swap_arena_battle_settled',
      fightTid: entry.fightTid,
      enemyRank: entry.enemyRank,
      won: entry.won,
      startRank: settled.startRank,
      curRank: settled.rank
    });
    return response;
  }

  function start(request, { attributeTables: fightAttributeTables = attributeTables } = {}) {
    const target = parseSwapArenaFightRequest(tables, codec, request);
    if (!target) throw new GameError(1, 'Invalid swap arena fight request');
    const nowMs = now();
    const nowSec = Math.floor(nowMs / 1000);
    const model = store.read();
    const attacker = buildAttackerRoster(model, fightAttributeTables, nowMs);
    const enemyRank = target.enemyRank > 0 ? target.enemyRank : 4999;
    if (typeof swapArena?.assertChallengeAllowed === 'function') {
      swapArena.assertChallengeAllowed(enemyRank, nowMs);
    }
    const rankDetail = swapArenaRobotDetailForRank(tables, enemyRank);
    const effectiveDetail = rankDetail ?? target.detail;
    const effectiveFightTid = Number(effectiveDetail?.fight_id ?? target.fightTid);
    const defender = buildDefenderRoster(attacker, effectiveDetail, effectiveFightTid, enemyRank, fightAttributeTables);
    const fightId = nowSec * 1000 + (++fightSeq);
    const battleRes = simulatePvpBattle({
      codec,
      attacker,
      defender,
      heroTables,
      seedText: `swap_arena:${model.state.roleId}:${target.fightTid}:${enemyRank}:${fightId}`
    });
    const won = Boolean(battleRes.won);
    const result = battleRes.simulation.result;
    const report = buildFightReport({
      id: String(fightId),
      fightTid: target.fightTid,
      reportType: SWAP_ARENA_REPORT_TYPE,
      atkRoleId: model.state.roleId,
      defRoleId: target.enemyRoleId,
      battle: battleRes.battle,
      result,
      nowSeconds: nowSec
    });
    const rawReq = Buffer.isBuffer(request?.req)
      ? request.req
      : (typeof request?.req === 'string' && request.req.length ? Buffer.from(request.req, 'base64') : null);
    if (rawReq && rawReq.length) report.req = rawReq;
    const syncSettlement = Number(request?.stm_type ?? 0) === STM_TYPE_SYNC;
    report.finish = syncSettlement;
    const entry = {
      fightId,
      fightTid: target.fightTid,
      enemyRank,
      enemyRoleId: target.enemyRoleId,
      won,
      result,
      nowMs
    };
    if (syncSettlement) {
      pending = null;
      const settled = commitSettlement(entry);
      lastSettlement = settled;
      return {
        value: { fightTid: target.fightTid, enemyRank, won, sync: true, curRank: settled.value.curRank },
        data: codec.pack('pb_fight_response', { report, stm: settled.stm })
      };
    }
    pending = entry;
    return {
      value: { fightTid: target.fightTid, enemyRank, won, sync: false },
      data: codec.pack('pb_fight_response', {
        report,
        stm: { result, stm_data: Buffer.alloc(0), exception: false, finish: false }
      })
    };
  }

  function settlement(bytes) {
    if (pending) {
      const current = pending;
      pending = null;
      const settled = commitSettlement(current);
      lastSettlement = settled;
      return settled;
    }
    if (lastSettlement) return lastSettlement;
    throw new GameError(5, 'No pending swap arena battle to settle');
  }

  return {
    matches,
    start,
    settlement,
    hasPending: () => pending !== null,
    hasLastSettlement: () => lastSettlement !== null,
    exit: () => { pending = null; }
  };
}
