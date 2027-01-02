import { GameError } from './hero-progression.mjs';
import {
  fameHallDifficultyByFightTid,
  readFameHallTables
} from '../config/fame-hall-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { isRetiredHero } from '../config/retired-heroes.mjs';
import { assembleHeroAttributes, powerFromStats } from './attribute-service.mjs';
import { battleSeed, buildFightReport, simulatePvpBattle } from './pvp-battle.mjs';

export const FAME_HALL_REPORT_TYPE = 92;
const STM_TYPE_SYNC = 1;

function bytesOf(value) {
  if (!value) return Buffer.alloc(0);
  return Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(String(value), 'base64');
}

function attrMapFromPairs(pairs) {
  const map = new Map();
  for (const pair of (Array.isArray(pairs) ? pairs : [])) {
    if (Array.isArray(pair) && pair.length >= 2) {
      map.set(Number(pair[0]), Number(pair[1]));
    }
  }
  return map;
}

export function parseFameHallFightRequest(tables, request) {
  const outerFightTid = Number(request?.fight_tid ?? 0);
  if (!Number.isSafeInteger(outerFightTid) || outerFightTid <= 0) return null;
  const difficulty = fameHallDifficultyByFightTid(tables, outerFightTid);
  if (!difficulty) return null;
  return {
    fightTid: outerFightTid,
    difficult: Number(difficulty.tid),
    difficulty,
    enemyId: Number(request?.enemy_id ?? 0)
  };
}

function makeStatsFromBase(baseAttrPairs, starBoost = 1, assembled = null) {
  const map = attrMapFromPairs(baseAttrPairs);
  const hp = Math.max(1000, Math.round(Number(map.get(1) ?? 264000) * starBoost));
  const attack = Math.max(200, Math.round(Number(map.get(2) ?? 44000) * starBoost));
  const defense = Math.max(100, Math.round(Number(map.get(76) ?? 26400) * starBoost));
  return {
    ...(assembled?.stats ?? {}),
    hp,
    attack,
    physicalDefense: defense,
    magicDefense: defense,
    speed: Number(assembled?.stats?.speed ?? 100)
  };
}

function buildEntry({ tid, uid, loc, star, quality, baseAttrPairs, starBoost, heroTables, attributeTables }) {
  const heroCfg = heroTables.Hero.get(Number(tid));
  const hero = {
    tid: String(tid),
    uid: String(uid),
    count: 1,
    level: 100,
    star: Math.max(0, Number(star ?? 0)),
    star_progress: 0,
    breakthrough_level: 5,
    quality: Number(quality ?? heroCfg?.quality ?? 50),
    relic: [],
    source_point_list: [],
    pendant_select_list: [],
    up_star_high_consume: []
  };
  let assembled = null;
  try {
    assembled = assembleHeroAttributes({ hero, heroTables, attributeTables });
  } catch {}
  const stats = makeStatsFromBase(baseAttrPairs, starBoost, assembled);
  const power = Math.max(1000, Math.round(powerFromStats(stats) || (stats.hp / 20 + stats.attack * 2)));
  return {
    loc,
    index: loc,
    tid: Number(tid),
    uid: String(uid),
    hero,
    stats,
    power,
    equipIds: [],
    relicIds: []
  };
}

export function createFameHallBattle({
  store,
  codec,
  fameHall,
  tables = readFameHallTables(),
  heroTables = readHeroTables(),
  attributeTables = readAttributeTables(),
  now = Date.now,
  logger = () => {}
}) {
  const log = event => { try { logger({ service: 'fame_hall_battle', ...event }); } catch {} };
  let pending = null;
  let lastSettlement = null;
  let fightSeq = 0;

  function matches(request) {
    try {
      return Boolean(parseFameHallFightRequest(tables, request));
    } catch {
      return false;
    }
  }

  function buildAttackerRoster(state, request, fightAttributeTables) {
    const heroes = Array.isArray(state.heroes) ? state.heroes : [];
    if (!heroes.length) {
      throw new GameError(5, 'Fame hall attacker lineup is empty');
    }
    const byTid = new Map(heroes.map(h => [Number(h.tid), h]));
    const requestedLocs = Array.isArray(request?.loc?.[0]?.fighter_list)
      ? request.loc[0].fighter_list
      : [];
    const chosen = [];
    const usedTids = new Set();
    for (const f of requestedLocs) {
      const tid = Number(f?.hero_tid ?? f?.tid ?? 0);
      const loc = Number(f?.loc ?? 0);
      const entry = byTid.get(tid);
      if (entry && !usedTids.has(tid) && loc >= 1 && loc <= 6) {
        usedTids.add(tid);
        chosen.push({ hero: entry, loc });
      }
    }
    if (!chosen.length) {
      heroes.slice(0, 6).forEach((hero, index) => {
        chosen.push({ hero, loc: index + 1 });
      });
    }
    const artifactBonus = 1 + Math.min(0.5, (state.artifacts ?? []).reduce((sum, a) => sum + Math.max(1, Number(a.star ?? 1)) * 0.03, 0));
    const badgeBonus = 1 + Math.min(0.5, (state.badges ?? []).length * 0.04);
    const totalBoost = artifactBonus * badgeBonus;

    const entries = chosen.map(({ hero, loc }, idx) => {
      const star = Math.max(0, Math.min(10, Number(hero.star ?? 0)));
      const attrRow = tables.attrs.get(star) ?? tables.attrs.get(0);
      return buildEntry({
        tid: Number(hero.tid),
        uid: `fh_atk_${idx + 1}`,
        loc,
        star,
        quality: hero.quality,
        baseAttrPairs: attrRow?.attr,
        starBoost: totalBoost,
        heroTables,
        attributeTables: fightAttributeTables
      });
    });
    const power = entries.reduce((sum, e) => sum + e.power, 0);
    return { entries, power, artifactIds: [], captain: { level: 100 } };
  }

  function resolveDefenderHeroTids(enemyRoleId, stage) {
    const tids = [];
    const seen = new Set();
    const add = tid => {
      const id = Number(tid);
      if (tids.length >= 6 || seen.has(id) || !Number.isSafeInteger(id) || id <= 0 || isRetiredHero(id) || !heroTables.Hero.has(id)) return;
      seen.add(id);
      tids.push(id);
    };

    if (Number.isSafeInteger(enemyRoleId) && enemyRoleId > 0) {
      try {
        const exists = store.inspect(db => db.prepare('SELECT 1 FROM roles WHERE role_id=?').get(enemyRoleId));
        if (exists) {
          const enemyModel = store.read(enemyRoleId);
          const mainLineup = (enemyModel.playLineups ?? []).find(l => Number(l?.type) === 1) ?? (enemyModel.playLineups ?? [])[0];
          const uidToTid = new Map((enemyModel.heroInfo?.hero_list ?? []).map(h => [String(h?.uid), Number(h?.tid)]));
          const fighters = mainLineup?.team_list?.[0]?.fighter_list
            ?? mainLineup?.cur_pre_lineup?.[0]?.fighter_list
            ?? [];
          for (const fighter of fighters) {
            const rawId = fighter?.hero_tid ?? fighter?.hero_id ?? fighter?.hero_uid;
            const tid = uidToTid.get(String(rawId ?? '')) || Number(rawId ?? 0);
            if (tid) add(tid);
          }
          for (const hero of (enemyModel.heroInfo?.hero_list ?? [])) {
            add(Number(hero?.tid));
          }
        }
      } catch {}
    }

    if (tids.length < 6) {
      const pool = [...tables.heroes.keys()].map(Number).filter(id => !isRetiredHero(id) && heroTables.Hero.has(id));
      let seed = battleSeed(`fame_def:${enemyRoleId}:${stage}`) >>> 0;
      for (let i = 0; i < pool.length && tids.length < 6; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        add(pool[seed % pool.length]);
      }
      for (const id of pool) {
        if (tids.length >= 6) break;
        add(id);
      }
    }
    return tids;
  }

  function buildDefenderRoster(state, fightRow, fightAttributeTables) {
    const enemyRoleId = Number(state.enemyRoleId ?? 0);
    const stage = Number(state.stage ?? 0);
    const teamStarTid = Number(fightRow?.team_star?.[0] ?? 0);
    const starRow = tables.enemyStars.get(teamStarTid);
    const locStarMap = new Map(
      (starRow?.hero_loc_star ?? []).map(pair => [Number(pair[0]), Number(pair[1])])
    );

    const formatRow = tables.enemyTeamFormats.get(Number(state.enemyTeamFormat ?? 1)) ?? tables.enemyTeamFormats.get(1);
    const firstFormatLocId = Number(formatRow?.team_format?.[0] ?? 1);
    const formatLocRow = tables.enemyFormatLocs.get(firstFormatLocId) ?? tables.enemyFormatLocs.get(1);
    const locs = Array.isArray(formatLocRow?.loc) && formatLocRow.loc.length
      ? formatLocRow.loc.map(Number)
      : [1, 2, 3, 4, 5, 6];

    const tids = resolveDefenderHeroTids(enemyRoleId, stage);
    const entries = locs.slice(0, tids.length).map((loc, idx) => {
      const star = Math.max(0, Number(locStarMap.get(loc) ?? 0));
      const starBoost = 1 + star * 0.04;
      return buildEntry({
        tid: tids[idx],
        uid: `fh_def_${idx + 1}`,
        loc,
        star,
        quality: null,
        baseAttrPairs: fightRow?.attr,
        starBoost,
        heroTables,
        attributeTables: fightAttributeTables
      });
    });
    const power = entries.reduce((sum, e) => sum + e.power, 0);
    return { entries, power, artifactIds: [], captain: { level: 100 } };
  }

  function start(request, { attributeTables: fightAttributeTables = attributeTables, heroSkillMultipliers } = {}) {
    const target = parseFameHallFightRequest(tables, request);
    if (!target) throw new GameError(1, 'Invalid fame hall fight request');
    const model = store.read();
    const state = fameHall.stateFor(model.state.roleId);
    if (!state.active || Number(state.curDifficult) !== target.difficult) {
      throw new GameError(5, `Fame hall difficulty ${target.difficult} is not active`);
    }
    const stage = Number(state.stage ?? 0);
    const fightRow = tables.fights.get(stage);
    if (!fightRow) {
      throw new GameError(5, `Fame hall stage ${stage} is not configured`);
    }

    const attacker = buildAttackerRoster(state, request, fightAttributeTables);
    const defender = buildDefenderRoster(state, fightRow, fightAttributeTables);
    const nowMs = now();
    const nowSec = Math.floor(nowMs / 1000);
    const seedText = `fame_hall:${model.state.roleId}:${target.difficult}:${stage}:${state.enemyRoleId}:${fightSeq + 1}`;
    const sim = simulatePvpBattle({
      codec,
      attacker,
      defender,
      heroTables,
      seedText,
      heroSkillMultipliers
    });

    const settleType = Number(request?.stm_type ?? 0);
    const syncSettlement = settleType === STM_TYPE_SYNC;
    const report = buildFightReport({
      id: ++fightSeq,
      fightTid: target.fightTid,
      reportType: FAME_HALL_REPORT_TYPE,
      atkRoleId: model.state.roleId,
      defRoleId: state.enemyRoleId,
      battle: sim.battle,
      result: sim.simulation.result,
      nowSeconds: nowSec,
      requestBytes: bytesOf(request?.req)
    });
    report.finish = syncSettlement;

    if (syncSettlement) {
      const settled = fameHall.recordFightResult({
        difficult: target.difficult,
        stage,
        won: sim.won
      });
      const stm = {
        result: sim.simulation.result,
        stm_data: settled.data,
        exception: false
      };
      pending = null;
      lastSettlement = {
        value: { stm, difficult: target.difficult, stage, won: sim.won },
        data: codec.pack('pb_fight_settlement_response', { stm })
      };
      log({
        event: 'fame_hall_fight_started',
        difficult: target.difficult,
        stage,
        enemyRoleId: state.enemyRoleId,
        fightTid: target.fightTid,
        reportType: FAME_HALL_REPORT_TYPE,
        won: sim.won,
        committed: true
      });
      return {
        report,
        value: {
          stm,
          difficult: target.difficult,
          stage,
          fightTid: target.fightTid,
          reportType: FAME_HALL_REPORT_TYPE,
          won: sim.won,
          committed: true
        },
        data: codec.pack('pb_fight_response', { report, stm })
      };
    }

    pending = {
      difficult: target.difficult,
      stage,
      enemyRoleId: state.enemyRoleId,
      fightTid: target.fightTid,
      result: sim.simulation.result,
      won: sim.won,
      committed: false
    };
    lastSettlement = null;
    const stm = { result: sim.simulation.result, stm_data: Buffer.alloc(0), exception: false };
    log({
      event: 'fame_hall_fight_started',
      difficult: target.difficult,
      stage,
      enemyRoleId: state.enemyRoleId,
      fightTid: target.fightTid,
      reportType: FAME_HALL_REPORT_TYPE,
      won: sim.won,
      committed: false
    });
    return {
      report,
      value: {
        stm,
        difficult: target.difficult,
        stage,
        fightTid: target.fightTid,
        reportType: FAME_HALL_REPORT_TYPE,
        won: sim.won,
        committed: false
      },
      data: codec.pack('pb_fight_response', { report, stm })
    };
  }

  function settlement(bytes) {
    if (bytes?.length) {
      const req = codec.unpack('pb_fight_settlement_request', bytes);
      if (Number(req?.fight_type ?? 0) !== FAME_HALL_REPORT_TYPE) {
        throw new GameError(1, 'Settlement fight type does not match FameHall');
      }
    }
    if (!pending && lastSettlement) return lastSettlement;
    if (!pending) throw new GameError(1, 'No pending fame hall fight settlement');
    if (pending.committed && lastSettlement) return lastSettlement;
    const settled = fameHall.recordFightResult({
      difficult: pending.difficult,
      stage: pending.stage,
      won: pending.won
    });
    const stm = {
      result: pending.result,
      stm_data: settled.data,
      exception: false
    };
    pending.committed = true;
    lastSettlement = {
      value: { stm, difficult: pending.difficult, stage: pending.stage, won: pending.won },
      data: codec.pack('pb_fight_settlement_response', { stm })
    };
    log({
      event: 'fame_hall_fight_committed',
      difficult: pending.difficult,
      stage: pending.stage,
      won: pending.won
    });
    return lastSettlement;
  }

  function exit() {
    const hadPending = Boolean(pending);
    pending = null;
    return { hadPending };
  }

  return {
    matches,
    start,
    settlement,
    exit,
    hasPending: () => Boolean(pending && !pending.committed),
    hasLastSettlement: () => Boolean(lastSettlement)
  };
}
