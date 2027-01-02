import { GameError } from './hero-progression.mjs';
import { consumeResources, grantResources } from './resources.mjs';
import { recordCountStatistic } from './activity-vitality.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import {
  arenaAwardPairs,
  arenaRange,
  readSwapArenaTables,
  swapArenaDailyRankAwardRow,
  swapArenaMatchBucket
} from '../config/arena-tables.mjs';
import { encodeEtf } from '../protocol/game-codec.mjs';
import { sqliteTransaction } from '../storage/sqlite-transaction.mjs';
import { hasBit, setBit } from './bit-block.mjs';
import { localDateKey, naturalDay } from './time.mjs';

// SwapArenaCmd.lua: 4031-4037 are EncodeErl(nil) commands, 4038 carries
// pb_swap_arena_rank_award_req, 4039 sends an empty ETF table and 4040 sends
// the target role id. See agent/workflow/gameplay-completion/BATTLE-SWAPARENA.
const COMMAND_GET_MATCH = 4031;
const COMMAND_REFRESH_MATCH = 4032;
const COMMAND_BUY_FIGHT_TIMES = 4033;
const COMMAND_MORE_FIGHT = 4034;
const COMMAND_FIGHT_REPORT = 4035;
const COMMAND_READ_RANK_CHANGE = 4036;
const COMMAND_SET_READ_REPORT_TIME = 4037;
const COMMAND_RANK_AWARD = 4038;
const COMMAND_UPDATE_CROSS_STAGE = 4039;
const COMMAND_INIT_DOUBLE_TEAM = 4040;
const SUPPORTED = [
  COMMAND_GET_MATCH, COMMAND_REFRESH_MATCH, COMMAND_BUY_FIGHT_TIMES, COMMAND_MORE_FIGHT,
  COMMAND_FIGHT_REPORT, COMMAND_READ_RANK_CHANGE, COMMAND_SET_READ_REPORT_TIME,
  COMMAND_RANK_AWARD, COMMAND_UPDATE_CROSS_STAGE, COMMAND_INIT_DOUBLE_TEAM
];

// LineupTable.lua TID_LINEUP_TYPE_SWAP_ARENA = 40, TID_LINEUP_TYPE_SWAP_ARENA_66 = 66.
const LINEUP_TYPE_SWAP_ARENA = 40;
const LINEUP_TYPE_SWAP_ARENA_DOUBLE = 66;

const CODE_INVALID = 1;
const CODE_LIMIT = 3;
const CODE_STATE = 5;
const CODE_INSUFFICIENT = 301;

const CLAIM_RANK_AWARD = 'swap_arena_rank_award';

// Tiered opponent step per slot (4 challengable slots above selfRank -> max span = 4 * step),
// keyed by the 13 rank brackets in SwapArenaTable.Match (`rank_rang`).
// Calibrated to a consistent ~24%-35% max jump per tier (aligned with FirstRankAward milestone
// spacing and SwapArenaTable.Robot power curve), giving ~15-16 wins from 5000 to Top 10.
const MATCH_TIER_STEP_BY_TID = new Map([
  [1, 1],    // [1, 4]
  [2, 1],    // [5, 10]
  [3, 1],    // [11, 21]      (4 slots: self-4..self-1; Top 10 also open <= fight_top_rank=20)
  [4, 3],    // [22, 50]      (max jump 12)
  [5, 6],    // [51, 100]     (max jump 24)
  [6, 12],   // [101, 200]    (max jump 48)
  [7, 28],   // [201, 499]    (max jump 112)
  [8, 55],   // [500, 999]    (max jump 220)
  [9, 90],   // [1000, 1499]  (max jump 360)
  [10, 120], // [1500, 1999]  (max jump 480)
  [11, 180], // [2000, 2999]  (max jump 720)
  [12, 250], // [3000, 3999]  (max jump 1000)
  [13, 300]  // [4000, 99999] (max jump 1200)
]);

export function swapArenaTierStep(tables, selfRank) {
  const rank = Math.max(1, Number(selfRank) || 1);
  const bucket = swapArenaMatchBucket(tables, rank);
  if (bucket) {
    const mapped = MATCH_TIER_STEP_BY_TID.get(Number(bucket.tid));
    if (mapped) return mapped;
    const [from, to] = arenaRange(bucket.rank_rang, 'Swap arena match');
    return Math.max(1, Math.floor((to - from + 1) / 4));
  }
  return rank >= 4000 ? 300 : Math.max(1, Math.floor(rank / 20));
}

function fail(code, message) { throw new GameError(code, message); }

function integer(value, min, max, message) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) fail(CODE_INVALID, message);
  return number;
}

function dayKey(milliseconds) {
  return new Date(milliseconds).toISOString().slice(0, 10);
}

function isoSeconds(milliseconds) {
  return new Date(Math.floor(milliseconds / 1000) * 1000).toISOString();
}

function secondsOf(iso) {
  const value = new Date(iso).getTime();
  return Number.isFinite(value) ? Math.floor(value / 1000) : 0;
}

function ensureTables(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS swap_arena_state (
    role_id INTEGER PRIMARY KEY,
    rank INTEGER NOT NULL,
    history_rank INTEGER NOT NULL,
    last_rank INTEGER NOT NULL,
    fight_times INTEGER NOT NULL,
    buy_fight_times INTEGER NOT NULL,
    extra_fight_times INTEGER NOT NULL,
    refresh_match_times INTEGER NOT NULL,
    reset_day TEXT NOT NULL,
    match_list TEXT NOT NULL,
    init_match INTEGER NOT NULL,
    refresh_time TEXT NOT NULL,
    show_rank_change_red INTEGER NOT NULL,
    rank_award TEXT NOT NULL,
    cross_stage INTEGER NOT NULL,
    win_times INTEGER NOT NULL,
    defend_times INTEGER NOT NULL,
    report_read_time INTEGER NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS swap_arena_reports (
    role_id INTEGER NOT NULL,
    fight_id INTEGER NOT NULL,
    before_rank INTEGER NOT NULL,
    after_rank INTEGER NOT NULL,
    fight_time INTEGER NOT NULL,
    attack_role_id INTEGER NOT NULL,
    def_role_id INTEGER NOT NULL,
    self_fight_result INTEGER NOT NULL,
    enemy_rank INTEGER NOT NULL,
    PRIMARY KEY(role_id, fight_id)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS swap_arena_claims (
    role_id INTEGER NOT NULL,
    claim_type TEXT NOT NULL,
    claim_key TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY(role_id, claim_type, claim_key)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS swap_arena_daily_settlements (
    settle_day TEXT PRIMARY KEY,
    settle_at INTEGER NOT NULL,
    settled_count INTEGER NOT NULL,
    completed_at INTEGER NOT NULL
  )`);
}

export function createSwapArenaService({
  store,
  codec,
  tables = readSwapArenaTables(),
  gameTables = null,
  mail = null,
  serverOpenedAt = null,
  now = Date.now,
  logger = () => {}
}) {
  const log = (event) => { try { logger(event); } catch {} };
  let mailService = mail;
  const resourceTables = () => gameTables ?? readGameTables();
  const base = tables.base ?? {};
  const freeFightTimes = integer(base.free_fight_times ?? 0, 0, 9999, 'Swap arena free fight times are invalid');
  const refreshLimit = integer(base.refresh_match_times ?? 0, 0, 9999, 'Swap arena refresh limit is invalid');
  const refreshCd = integer(base.refresh_cd ?? 0, 0, 86400, 'Swap arena refresh cooldown is invalid');
  const topNum = integer(base.top_num ?? 0, 0, 100, 'Swap arena opponent count is invalid');
  const fightTopRank = integer(base.fight_top_rank ?? 20, 1, 1000, 'Swap arena fight top rank is invalid');
  const initRank = integer(base.init_rank ?? 0, 1, 100000000, 'Swap arena initial rank is invalid');
  const currencyTid = integer(base.bft_cost ?? 0, 1, Number.MAX_SAFE_INTEGER, 'Swap arena fight cost resource is missing');
  const settleTime = integer(base.settle_time ?? 79200, 0, 86399, 'Swap arena settle time is invalid');
  const settleAwardOffDay = integer(base.settle_award_off_day ?? 14, 1, 365, 'Swap arena settle award expiry days are invalid');

  function emptyState(roleId, nowMs) {
    return {
      roleId,
      rank: initRank,
      // Start historyRank at initRank + 1 (5001) so FirstRankAward[1] (rank <= 5000)
      // is NOT claimable before the player wins a match and enters the top 5000.
      historyRank: initRank + 1,
      lastRank: 0,
      fightTimes: 0,
      buyFightTimes: 0,
      extraFightTimes: 0,
      refreshMatchTimes: 0,
      resetDay: dayKey(nowMs),
      matchList: [],
      initMatch: false,
      refreshTime: isoSeconds(0),
      showRankChangeRed: false,
      rankAward: Buffer.alloc(0),
      crossStage: 0,
      winTimes: 0,
      defendTimes: 0,
      reportReadTime: 0
    };
  }

  function readState(db, roleId, nowMs) {
    const row = db.prepare('SELECT * FROM swap_arena_state WHERE role_id=?').get(roleId);
    const state = emptyState(roleId, nowMs);
    if (!row) return state;
    let matchList = [];
    try { matchList = JSON.parse(row.match_list || '[]'); } catch { matchList = []; }
    let rankAward = Buffer.alloc(0);
    try { rankAward = row.rank_award ? Buffer.from(row.rank_award, 'hex') : Buffer.alloc(0); } catch { rankAward = Buffer.alloc(0); }
    const parsedRank = Number(row.rank ?? initRank);
    const parsedWinTimes = Number(row.win_times ?? 0);
    let parsedHistoryRank = Number(row.history_rank ?? (initRank + 1));
    if (parsedWinTimes === 0 && parsedRank >= initRank && parsedHistoryRank === initRank) {
      parsedHistoryRank = initRank + 1;
    }
    Object.assign(state, {
      rank: parsedRank,
      historyRank: parsedHistoryRank,
      lastRank: Number(row.last_rank ?? 0),
      fightTimes: Number(row.fight_times ?? 0),
      buyFightTimes: Number(row.buy_fight_times ?? 0),
      extraFightTimes: Number(row.extra_fight_times ?? 0),
      refreshMatchTimes: Number(row.refresh_match_times ?? 0),
      resetDay: row.reset_day || dayKey(nowMs),
      matchList: Array.isArray(matchList) ? matchList.map(Number).filter(Number.isSafeInteger) : [],
      initMatch: Number(row.init_match ?? 0) === 1,
      refreshTime: row.refresh_time || isoSeconds(0),
      showRankChangeRed: Number(row.show_rank_change_red ?? 0) === 1,
      rankAward,
      crossStage: Number(row.cross_stage ?? 0),
      winTimes: parsedWinTimes,
      defendTimes: Number(row.defend_times ?? 0),
      reportReadTime: Number(row.report_read_time ?? 0)
    });
    // SwapArenaData.reset_time resets the challenge counters and the refresh
    // allowance; the operator resets them at the stored day boundary.
    const today = dayKey(nowMs);
    if (state.resetDay !== today) {
      state.resetDay = today;
      state.fightTimes = 0;
      state.buyFightTimes = 0;
      state.extraFightTimes = 0;
      state.refreshMatchTimes = 0;
      state.matchList = [];
      state.initMatch = false;
    }
    return state;
  }

  function writeState(db, state, nowMs) {
    db.prepare(`INSERT INTO swap_arena_state (
      role_id, rank, history_rank, last_rank, fight_times, buy_fight_times, extra_fight_times,
      refresh_match_times, reset_day, match_list, init_match, refresh_time, show_rank_change_red,
      rank_award, cross_stage, win_times, defend_times, report_read_time, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(role_id) DO UPDATE SET
        rank=excluded.rank, history_rank=excluded.history_rank, last_rank=excluded.last_rank,
        fight_times=excluded.fight_times, buy_fight_times=excluded.buy_fight_times,
        extra_fight_times=excluded.extra_fight_times, refresh_match_times=excluded.refresh_match_times,
        reset_day=excluded.reset_day, match_list=excluded.match_list, init_match=excluded.init_match,
        refresh_time=excluded.refresh_time, show_rank_change_red=excluded.show_rank_change_red,
        rank_award=excluded.rank_award, cross_stage=excluded.cross_stage, win_times=excluded.win_times,
        defend_times=excluded.defend_times, report_read_time=excluded.report_read_time,
        updated_at=excluded.updated_at`)
      .run(
        state.roleId, state.rank, state.historyRank, state.lastRank, state.fightTimes,
        state.buyFightTimes, state.extraFightTimes, state.refreshMatchTimes, state.resetDay,
        JSON.stringify(state.matchList), state.initMatch ? 1 : 0, state.refreshTime,
        state.showRankChangeRed ? 1 : 0, state.rankAward.toString('hex'), state.crossStage,
        state.winTimes, state.defendTimes, state.reportReadTime, isoSeconds(nowMs)
      );
  }

  function claimed(db, roleId, type, key) {
    return !!db.prepare('SELECT 1 FROM swap_arena_claims WHERE role_id=? AND claim_type=? AND claim_key=?')
      .get(roleId, type, key);
  }

  function recordClaim(db, roleId, type, key, createdAt) {
    db.prepare('INSERT INTO swap_arena_claims VALUES (?,?,?,?)').run(roleId, type, key, createdAt);
  }

  // pb_swap_arena_match.role_id = 0 means "robot": the shipped client renders a
  // robot figure for those rows (SwapArenaMgr.GetRobotDataByRank).
  // SwapArenaForm lays out TOP_PLAYER_NUM (10) top ranks + BOTTOM_PLAYERS (5)
  // around the player's own rank (15 total). SwapArenaForm P11 registers
  // TID_SWAP_ARENA_FIRST_CHALLENGE_TARGET (guide 213 node 806) only at index
  // `_trPlayer.Length - BOTTOM_PLAYERS + 1` (index 11), and SwapArenaMgr P83
  // (SetPlayerData) updates selfRank only when it finds `entry.role_id ==
  // RoleMgr.GetRoleId()` inside match_list.
  function buildOpponents(state, { randomize = false } = {}) {
    const TOP_COUNT = 10;
    const BOTTOM_COUNT = 5;
    const selfRank = Math.max(1, Number(state.rank ?? initRank));
    const ranks = [];
    const seen = new Set();
    const pushRank = (r) => {
      if (!Number.isSafeInteger(r) || r < 1 || seen.has(r)) return;
      seen.add(r);
      ranks.push(r);
    };
    for (let r = 1; r <= TOP_COUNT; r += 1) pushRank(r);
    if (selfRank <= TOP_COUNT + BOTTOM_COUNT) {
      for (let r = TOP_COUNT + 1; r <= TOP_COUNT + BOTTOM_COUNT; r += 1) pushRank(r);
    } else {
      // Pick 4 challengable opponents strictly between TOP_COUNT and selfRank using
      // the rank-tiered step from SwapArenaTable.Match, then append selfRank at
      // index 15 so SwapArenaForm renders 10 top + 5 bottom.
      const available = selfRank - TOP_COUNT - 1;
      const tierStep = swapArenaTierStep(tables, selfRank);
      const step = Math.max(1, Math.min(tierStep, Math.floor(available / 4)));
      const challengers = [];
      for (let i = 4; i >= 1; i -= 1) {
        const low = Math.max(TOP_COUNT + 1, selfRank - i * step);
        const high = Math.max(low, Math.min(selfRank - i, selfRank - (i - 1) * step - 1));
        let candidate = low;
        if (randomize && high > low) {
          const span = i === 4 ? Math.max(1, Math.floor((high - low) * 0.4)) : (high - low);
          candidate = low + Math.floor(Math.random() * (span + 1));
        }
        if (candidate < selfRank && !seen.has(candidate)) {
          seen.add(candidate);
          challengers.push(candidate);
        }
      }
      // Backfill adjacent ranks just ahead of selfRank if needed so we always have 4.
      for (let r = selfRank - 1; r > TOP_COUNT && challengers.length < BOTTOM_COUNT - 1; r -= 1) {
        if (!seen.has(r)) {
          seen.add(r);
          challengers.push(r);
        }
      }
      challengers.sort((a, b) => a - b);
      for (const r of challengers) ranks.push(r);
      pushRank(selfRank);
    }
    return ranks.map((rank) => ({
      rank,
      role_id: rank === selfRank ? String(state.roleId) : '0'
    }));
  }

  function matchListOf(state) {
    const selfRank = Math.max(1, Number(state.rank ?? initRank));
    if (
      !state.matchList.length
      || state.matchList.length < 15
      || !state.matchList.includes(selfRank)
    ) {
      return buildOpponents(state);
    }
    return state.matchList.map((rank) => ({
      rank,
      role_id: Number(rank) === selfRank ? String(state.roleId) : '0'
    }));
  }

  function refreshOpponents(state, nowMs, { randomize = false } = {}) {
    const opponents = buildOpponents(state, { randomize });
    state.matchList = opponents.map((entry) => Number(entry.rank));
    state.initMatch = true;
    state.refreshTime = isoSeconds(nowMs);
    return opponents;
  }

  function allowedFightTimes(state) {
    return freeFightTimes + state.buyFightTimes + state.extraFightTimes;
  }

  function remainingFightTimes(state) {
    return allowedFightTimes(state) - state.fightTimes;
  }

  function botList() {
    const rows = [];
    for (const robot of tables.robot) {
      if (Number(robot.cross_stage) !== 0) continue;
      const detail = tables.robotDetail.get(Number(robot.detail_id));
      if (!detail) continue;
      const [from, to] = Array.isArray(robot.range) && robot.range.length === 2 ? robot.range.map(Number) : [0, 0];
      rows.push({ tid: String(robot.tid ?? 0), level: Number(detail.robot_lv ?? 0), power: Number(detail.power ?? 0), from, to });
      if (rows.length >= 32) break;
    }
    return rows.map((row) => ({ tid: row.tid, level: row.level, power: row.power }));
  }

  function roleData(state) {
    return {
      reset_time: secondsOf(state.resetDay + 'T00:00:00.000Z'),
      fight_times: state.fightTimes,
      buy_fight_times: state.buyFightTimes,
      refresh_match_times: state.refreshMatchTimes,
      match_list: state.matchList,
      show_rank_change_red: state.showRankChangeRed,
      refresh_match_time: secondsOf(state.refreshTime),
      init_match: state.initMatch,
      history_rank: state.historyRank,
      last_rank: state.lastRank,
      rank_award: state.rankAward,
      cross_stage: state.crossStage,
      win_times: state.winTimes,
      defend_times: state.defendTimes
    };
  }

  function reportData(db, roleId) {
    const rows = db.prepare(`SELECT
        CAST(fight_id AS TEXT) AS fight_id,
        before_rank,
        after_rank,
        CAST(fight_time AS TEXT) AS fight_time,
        CAST(attack_role_id AS TEXT) AS attack_role_id,
        CAST(def_role_id AS TEXT) AS def_role_id,
        self_fight_result,
        enemy_rank
      FROM swap_arena_reports WHERE role_id=? ORDER BY fight_time DESC LIMIT 20`).all(roleId);
    return {
      fight_report_list: rows.map((row) => ({
        fight_id: String(row.fight_id),
        before_fight_rank: Number(row.before_rank),
        after_fight_rank: Number(row.after_rank),
        time: String(row.fight_time),
        attack_role_id: String(row.attack_role_id),
        def_role_id: String(row.def_role_id),
        self_fight_result: Number(row.self_fight_result),
        enemy_rank: Number(row.enemy_rank)
      })),
      read_time: String(0)
    };
  }

  function loginPayload() {
    return store.inspect((db) => {
      ensureTables(db);
      const state = readState(db, store.state().roleId, now());
      const report = reportData(db, state.roleId);
      report.read_time = String(state.reportReadTime);
      return codec.pack('pb_swap_arena_login', {
        role_data: roleData(state),
        report_data: report,
        rank: state.rank,
        bot_list: botList()
      });
    });
  }

  function resPacket(changes) {
    return codec.pack('pb_res_to_client', { changes: changes ?? [], is_overflow: false });
  }

  function supports(type) { return SUPPORTED.includes(type); }

  async function getMatch() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const state = readState(db, model.state.roleId, nowMs);
      if (!state.matchList.length || !state.initMatch) refreshOpponents(state, nowMs);
      writeState(db, state, nowMs);
      log({ event: 'swap_arena_match_served', rank: state.rank, opponents: state.matchList.length });
      return {
        value: { rank: state.rank, opponents: state.matchList.length },
        data: codec.pack('pb_swap_arena_match_toc', { match_list: matchListOf(state) })
      };
    });
  }

  async function refreshMatch() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const state = readState(db, model.state.roleId, nowMs);
      if (state.refreshMatchTimes >= refreshLimit) fail(CODE_LIMIT, 'Swap arena refresh count is insufficient');
      const lastRefresh = new Date(state.refreshTime).getTime();
      if (Number.isFinite(lastRefresh) && lastRefresh > 0 && Math.floor(nowMs / 1000) - Math.floor(lastRefresh / 1000) < refreshCd) {
        fail(CODE_LIMIT, 'Swap arena refresh is cooling down');
      }
      const opponents = refreshOpponents(state, nowMs, { randomize: true });
      state.refreshMatchTimes += 1;
      writeState(db, state, nowMs);
      log({ event: 'swap_arena_match_refreshed', rank: state.rank, times: state.refreshMatchTimes });
      return {
        value: { rank: state.rank, refreshTimes: state.refreshMatchTimes },
        data: codec.pack('pb_swap_arena_match_toc', { match_list: opponents })
      };
    });
  }

  // SwapArenaMgr.BuyChallengeCount prices the next purchase with
  // SwapArenaTable.Cost[GetBuyChallengeCount()+1].bft_cost_num paid in the
  // resource Base.bft_cost, capped by the number of configured Cost rows.
  async function buyFightTimes() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const state = readState(db, model.state.roleId, nowMs);
      const next = state.buyFightTimes + 1;
      const row = tables.cost.get(next);
      if (!row) fail(CODE_LIMIT, 'Swap arena fight purchase limit is reached');
      const price = integer(row.bft_cost_num, 1, Number.MAX_SAFE_INTEGER, 'Swap arena fight price is invalid');
      const spent = consumeResources(model, [[currencyTid, price]], CODE_INSUFFICIENT, { codec });
      state.buyFightTimes = next;
      writeState(db, state, nowMs);
      log({ event: 'swap_arena_fight_bought', price, currencyTid, buyFightTimes: next });
      return {
        value: { currencyTid, price, buyFightTimes: next },
        data: resPacket(spent.changes)
      };
    });
  }

  // 4034 (req_swap_arena_more_fight): sweep N times using remaining challenge attempts.
  // Client sends bare ETF integer count (3 bytes, e.g. 83 61 05) or [count] and expects
  // pb_res_to_client with the aggregated battle rewards.
  async function moreFight(input) {
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const state = readState(db, model.state.roleId, nowMs);
      const remaining = remainingFightTimes(state);
      if (remaining <= 0) fail(CODE_LIMIT, 'Swap arena challenge attempts are exhausted');
      const raw = Array.isArray(input) ? input[0] : (input?.value ?? input);
      const parsed = Number(raw);
      const maxAuto = Number(tables.base?.auto_challenge ?? 5) || 5;
      const requested = Number.isSafeInteger(parsed) && parsed > 0 ? parsed : Math.min(remaining, maxAuto);
      const sweepCount = Math.min(remaining, requested);
      state.fightTimes += sweepCount;
      state.winTimes += sweepCount;
      const awardRow = (tables.awardLib ?? [])[0];
      const awardPairs = [];
      if (awardRow && Array.isArray(awardRow.award) && awardRow.award.length) {
        const first = awardRow.award.find(entry => Array.isArray(entry) && entry.length >= 2 && Number(entry[0]) > 0 && Number(entry[1]) > 0);
        if (first) awardPairs.push([Number(first[0]), Number(first[1]) * sweepCount]);
      }
      const reward = awardPairs.length ? grantResources(model, awardPairs, resourceTables(), { codec }) : { changes: [] };
      writeState(db, state, nowMs);
      recordCountStatistic({
        model,
        codec,
        gameTables: resourceTables(),
        slot: 5,
        expandIds: [1, 2],
        amount: sweepCount,
        seconds: Math.floor(nowMs / 1000)
      });
      log({ event: 'swap_arena_more_fight_committed', swept: sweepCount, used: state.fightTimes, allowed: allowedFightTimes(state) });
      return {
        value: { swept: sweepCount, allowed: allowedFightTimes(state), used: state.fightTimes, changes: reward.changes },
        data: resPacket(reward.changes)
      };
    });
  }

  async function fightReport() {
    return store.inspect((db) => {
      ensureTables(db);
      const roleId = store.state().roleId;
      const state = readState(db, roleId, now());
      const report = reportData(db, roleId);
      report.read_time = String(state.reportReadTime);
      log({ event: 'swap_arena_reports_served', reports: report.fight_report_list.length });
      return {
        value: { reports: report.fight_report_list.length },
        data: codec.pack('pb_swap_arena_fight_report_data', report)
      };
    });
  }

  async function readRankChange() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const state = readState(db, model.state.roleId, nowMs);
      state.showRankChangeRed = false;
      const previousRank = state.lastRank > 0 ? state.lastRank : state.rank;
      writeState(db, state, nowMs);
      log({ event: 'swap_arena_rank_change_read', rank: state.rank });
      // pb_swap_arena_rank_chang_toc carries last_rank, cur_rank and the new
      // opponent list, which is what SwapArenaMgr repaints after the red dot
      // is cleared.
      return {
        value: { rank: state.rank, previousRank, opponents: state.matchList.length },
        data: codec.pack('pb_swap_arena_rank_chang_toc', {
          last_rank: previousRank,
          cur_rank: state.rank,
          match_list: matchListOf(state)
        })
      };
    });
  }

  async function setReadReportTime() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const state = readState(db, model.state.roleId, nowMs);
      state.reportReadTime = Math.floor(nowMs / 1000);
      writeState(db, state, nowMs);
      log({ event: 'swap_arena_report_read_time_set', readTime: state.reportReadTime });
      return { value: { readTime: state.reportReadTime }, data: encodeEtf([state.reportReadTime]) };
    });
  }

  async function rankAward(input) {
    const tids = Array.isArray(input?.tid_list) ? input.tid_list.map(Number) : [];
    if (!tids.length) fail(CODE_INVALID, 'Swap arena rank award list is empty');
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const state = readState(db, model.state.roleId, nowMs);
      const pending = [];
      let bits = Buffer.from(state.rankAward);
      for (const tid of tids) {
        if (!Number.isSafeInteger(tid) || tid <= 0) fail(CODE_INVALID, 'Invalid swap arena rank award id');
        const row = (tables.firstRankAward ?? []).find((candidate) => Number(candidate.tid) === tid);
        if (!row) fail(CODE_STATE, 'Swap arena rank award configuration is missing');
        if (Number(row.cross_stage) !== state.crossStage) fail(CODE_STATE, 'Swap arena rank award belongs to another cross stage');
        const targetRank = Number(row.rank ?? 0);
        if (!Number.isSafeInteger(targetRank) || targetRank <= 0) fail(CODE_STATE, 'Swap arena rank award configuration is invalid');
        if (state.historyRank <= 0 || state.historyRank > targetRank) fail(CODE_STATE, 'Swap arena rank award was not reached');
        if (hasBit(bits, tid) || claimed(db, state.roleId, CLAIM_RANK_AWARD, String(tid))) {
          fail(CODE_LIMIT, 'Swap arena rank award was already received');
        }
        pending.push({ tid, award: arenaAwardPairs(row.award, 'Swap arena rank award ' + tid) });
        bits = setBit(bits, tid);
      }
      const reward = grantResources(model, pending.flatMap((entry) => entry.award), resourceTables(), { codec });
      const createdAt = isoSeconds(nowMs);
      for (const entry of pending) recordClaim(db, state.roleId, CLAIM_RANK_AWARD, String(entry.tid), createdAt);
      state.rankAward = bits;
      writeState(db, state, nowMs);
      log({ event: 'swap_arena_rank_award_committed', tids: pending.map((entry) => entry.tid), changes: reward.changes.length });
      return {
        value: { tids: pending.map((entry) => entry.tid), changes: reward.changes },
        data: resPacket(reward.changes)
      };
    });
  }

  // 4039 is requested after the cross stage rolls over. The persisted stage is
  // authoritative here; the seasonal rollover itself is a scheduled settle that
  // this card does not own (no settle command exists in 4031-4040).
  async function updateCrossStage() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const state = readState(db, model.state.roleId, nowMs);
      writeState(db, state, nowMs);
      log({ event: 'swap_arena_cross_stage_served', crossStage: state.crossStage, rank: state.rank });
      return {
        value: { crossStage: state.crossStage, rank: state.rank },
        data: codec.pack('pb_swap_arena_update_cross', {
          arena: roleData(state),
          res: { changes: [], is_overflow: false },
          bot_list: botList()
        })
      };
    });
  }

  // SwapArenaMgr.ReqInitOtherDoubleTeam sends the role id and the client adds the
  // returned pb_lineup to the local lineup list, so the reply must be the
  // multi-team arena lineup of LineupTable type 66.
  async function initDoubleTeam(input) {
    const target = Array.isArray(input) ? input[0] : input;
    return store.transaction((model, db) => {
      ensureTables(db);
      const roleId = model.state.roleId;
      const requested = target === undefined || target === null || target === '' ? roleId : Number(target);
      if (!Number.isSafeInteger(requested) || requested <= 0) fail(CODE_INVALID, 'Invalid swap arena double team role');
      if (requested !== roleId) fail(CODE_STATE, 'Swap arena double team belongs to another role');
      const lineups = Array.isArray(model.playLineups) ? model.playLineups : [];
      let lineup = lineups.find((candidate) => Number(candidate.type) === LINEUP_TYPE_SWAP_ARENA_DOUBLE);
      if (!lineup) {
        const single = lineups.find((candidate) => Number(candidate.type) === LINEUP_TYPE_SWAP_ARENA);
        const preset = (model.lineups?.pre_lineups ?? []).find((entry) => Number(entry.index) === Number(model.lineups?.cur_pre_index ?? 1));
        const team = single?.team_list?.[0] ?? preset?.lineup ?? null;
        if (!team) fail(CODE_STATE, 'Swap arena double team lineup source is missing');
        lineup = { type: LINEUP_TYPE_SWAP_ARENA_DOUBLE, team_list: [structuredClone(team), structuredClone(team)], custom_attr: [] };
        lineups.push(lineup);
        model.playLineups = lineups;
        log({ event: 'swap_arena_double_team_created', type: LINEUP_TYPE_SWAP_ARENA_DOUBLE });
      }
      return { value: { type: Number(lineup.type), teams: lineup.team_list?.length ?? 0 }, data: codec.pack('pb_player_lineup', { lineup_list: [lineup] }) };
    });
  }

  function validateTarget(state, enemyRank) {
    const target = integer(enemyRank, 1, Number.MAX_SAFE_INTEGER, 'Invalid swap arena enemy rank');
    if (target === state.rank) fail(CODE_STATE, 'Cannot challenge self rank in swap arena');
    if (target <= topNum) {
      if (state.rank > fightTopRank) {
        fail(CODE_STATE, `Swap arena rank must be within top ${fightTopRank} to challenge top ${topNum}`);
      }
      return target;
    }
    if (state.initMatch && state.matchList.length && !state.matchList.includes(target)) {
      fail(CODE_STATE, 'Swap arena target is not in current match list');
    }
    return target;
  }

  function assertChallengeAllowed(enemyRank, nowMs = now()) {
    return store.inspect((db) => {
      ensureTables(db);
      const state = readState(db, store.state().roleId, nowMs);
      if (remainingFightTimes(state) <= 0) fail(CODE_LIMIT, 'Swap arena challenge attempts are exhausted');
      return validateTarget(state, enemyRank);
    });
  }

  // Settlement seam for the arena battle pipeline (201/207 via swap-arena-battle.mjs).
  function settleFight({ won, enemyRank, enemyRoleId = 0, fightId = null, nowMs = now() } = {}) {
    return store.transaction((model, db) => {
      ensureTables(db);
      const state = readState(db, model.state.roleId, nowMs);
      if (remainingFightTimes(state) <= 0) fail(CODE_LIMIT, 'Swap arena challenge attempts are exhausted');
      const startRank = state.rank;
      const target = validateTarget(state, enemyRank);
      state.fightTimes += 1;
      if (won) {
        if (target < state.rank) {
          state.lastRank = state.rank;
          state.rank = target;
          state.showRankChangeRed = true;
          if (state.historyRank <= 0 || target < state.historyRank) state.historyRank = target;
          refreshOpponents(state, nowMs);
        }
        state.winTimes += 1;
      }
      const nowSec = Math.floor(nowMs / 1000);
      const reportFightId = fightId != null ? Number(fightId) : (nowSec * 1000 + state.fightTimes);
      const selfFightResult = won ? 1 : 2;
      db.prepare(`INSERT OR REPLACE INTO swap_arena_reports (
        role_id, fight_id, before_rank, after_rank, fight_time, attack_role_id, def_role_id, self_fight_result, enemy_rank
      ) VALUES (?,?,?,?,?,?,?,?,?)`).run(
        state.roleId, reportFightId, startRank, state.rank, nowSec,
        state.roleId, Number(enemyRoleId ?? 0), selfFightResult, target
      );
      const awardRow = (tables.awardLib ?? [])[0];
      const awardGroup = [];
      let awardPairs = [];
      if (awardRow && Array.isArray(awardRow.award) && awardRow.award.length) {
        for (const entry of awardRow.award) {
          if (Array.isArray(entry) && entry.length >= 2 && Number(entry[0]) > 0 && Number(entry[1]) > 0) {
            awardGroup.push({ tid: String(entry[0]), num: String(entry[1]) });
          }
        }
        if (awardGroup.length) awardPairs = [[Number(awardGroup[0].tid), Number(awardGroup[0].num)]];
      }
      const reward = awardPairs.length ? grantResources(model, awardPairs, resourceTables(), { codec }) : { changes: [] };
      writeState(db, state, nowMs);
      recordCountStatistic({
        model,
        codec,
        gameTables: resourceTables(),
        slot: 5,
        expandIds: won ? [1, 2] : [2],
        amount: 1,
        seconds: nowSec
      });
      const fightReport = {
        fight_id: String(reportFightId),
        before_fight_rank: startRank,
        after_fight_rank: state.rank,
        time: String(nowSec),
        attack_role_id: String(state.roleId),
        def_role_id: String(enemyRoleId ?? 0),
        self_fight_result: selfFightResult,
        enemy_rank: target
      };
      // SwapArenaMgr P75 indexes `fight_award.award_group[fight_award.award_index]`
      // with Lua 1-based indexing; sending 0 yields nil and an empty reward popup.
      const awardIndex = awardGroup.length ? 1 : 0;
      return {
        value: {
          rank: state.rank,
          startRank,
          historyRank: state.historyRank,
          fightTimes: state.fightTimes,
          won: !!won,
          matchList: matchListOf(state),
          fightReport,
          resChanges: reward.changes,
          fightAward: { award_group: awardGroup, award_index: awardIndex }
        }
      };
    });
  }

  async function execute(type, input) {
    if (type === COMMAND_GET_MATCH) return getMatch();
    if (type === COMMAND_REFRESH_MATCH) return refreshMatch();
    if (type === COMMAND_BUY_FIGHT_TIMES) return buyFightTimes();
    if (type === COMMAND_MORE_FIGHT) return moreFight(input);
    if (type === COMMAND_FIGHT_REPORT) return fightReport();
    if (type === COMMAND_READ_RANK_CHANGE) return readRankChange();
    if (type === COMMAND_SET_READ_REPORT_TIME) return setReadReportTime();
    if (type === COMMAND_RANK_AWARD) return rankAward(input);
    if (type === COMMAND_UPDATE_CROSS_STAGE) return updateCrossStage();
    if (type === COMMAND_INIT_DOUBLE_TEAM) return initDoubleTeam(input);
    fail(CODE_INVALID, 'Unsupported swap arena command');
  }

  function setMail(nextMail) {
    mailService = nextMail;
  }

  function nextDailySettleAt(nowMs = now()) {
    const nowSec = Math.floor(Number(nowMs) / 1000);
    const todayZero = naturalDay(nowSec);
    const todaySettleAt = todayZero + settleTime;
    if (nowSec < todaySettleAt) return todaySettleAt;
    const settleDay = localDateKey(todayZero);
    const alreadySettled = store.inspect((db) => {
      ensureTables(db);
      return Boolean(db.prepare('SELECT 1 FROM swap_arena_daily_settlements WHERE settle_day=?').get(settleDay));
    });
    return alreadySettled ? todaySettleAt + 86400 : todaySettleAt;
  }

  // Daily rank award settlement at SwapArenaTable.Base.settle_time (79200 = 22:00 UTC+8).
  // Runs synchronously for scheduler.mjs, atomically writes all eligible role mails and
  // the daily settlement marker, then publishes real-time 900 mail pushes after commit.
  function settleDailyRankAwards(nowMs = now()) {
    if (!mailService?.enqueueToRoleInTransaction) {
      fail(CODE_STATE, 'Swap arena daily settlement mail service is unavailable');
    }
    const nowSec = Math.floor(Number(nowMs) / 1000);
    const todayZero = naturalDay(nowSec);
    const todaySettleAt = todayZero + settleTime;
    if (nowSec < todaySettleAt) {
      return {
        settled: false,
        alreadySettled: false,
        reason: 'before_settle_time',
        settleDay: null,
        settleAt: todaySettleAt,
        nextDueAt: todaySettleAt,
        count: 0,
        deliveries: []
      };
    }
    const settleDay = localDateKey(todayZero);
    const expireAt = nowSec + settleAwardOffDay * 86400;
    const outcome = store.inspect((db) => sqliteTransaction(db, () => {
      ensureTables(db);
      if (db.prepare('SELECT 1 FROM swap_arena_daily_settlements WHERE settle_day=?').get(settleDay)) {
        return { alreadySettled: true, deliveries: [] };
      }
      const rows = db.prepare(`SELECT s.role_id, s.rank, s.cross_stage
        FROM swap_arena_state s
        INNER JOIN roles r ON r.role_id = s.role_id
        ORDER BY s.rank ASC, s.role_id ASC`).all();
      const deliveries = [];
      for (const row of rows) {
        const roleId = Number(row.role_id);
        const rank = Number(row.rank);
        const crossStage = Number(row.cross_stage ?? 0);
        const awardRow = swapArenaDailyRankAwardRow(tables, crossStage, rank);
        if (!awardRow) continue;
        const pairs = arenaAwardPairs(awardRow.award, `Swap arena daily rank award ${awardRow.tid}`);
        if (!pairs.length) continue;
        const result = mailService.enqueueToRoleInTransaction({
          db,
          roleId,
          request_id: `swap_arena.daily.${settleDay}.${roleId}`,
          title: '竞技场每日排名奖励',
          content: `恭喜你在今日竞技场结算中获得第${rank}名，以下是你的每日排名奖励，请查收！`,
          awards: pairs.map(([tid, count]) => ({ tid, count })),
          expire_at: expireAt,
          send_name: '系统'
        });
        if (!result.duplicate) {
          deliveries.push({
            mailId: result.mail_id,
            roleId,
            rank,
            crossStage,
            awardTid: Number(awardRow.tid),
            awards: pairs
          });
        }
      }
      db.prepare(`INSERT INTO swap_arena_daily_settlements (settle_day, settle_at, settled_count, completed_at)
        VALUES (?,?,?,?)`).run(settleDay, todaySettleAt, deliveries.length, nowSec);
      return { alreadySettled: false, deliveries };
    }));
    if (outcome.alreadySettled) {
      return {
        settled: false,
        alreadySettled: true,
        reason: 'already_settled',
        settleDay,
        settleAt: todaySettleAt,
        nextDueAt: todaySettleAt + 86400,
        count: 0,
        deliveries: []
      };
    }
    for (const delivery of outcome.deliveries) {
      mailService.publishNewMail?.(delivery.mailId, delivery.roleId);
    }
    log({
      event: 'swap_arena_daily_rank_award_settled',
      settleDay,
      settleAt: todaySettleAt,
      count: outcome.deliveries.length
    });
    return {
      settled: true,
      alreadySettled: false,
      settleDay,
      settleAt: todaySettleAt,
      nextDueAt: todaySettleAt + 86400,
      count: outcome.deliveries.length,
      deliveries: outcome.deliveries
    };
  }

  return {
    supports, execute, loginPayload, settleFight, assertChallengeAllowed,
    setMail, nextDailySettleAt, settleDailyRankAwards,
    commands: SUPPORTED,
    lineupTypes: { single: LINEUP_TYPE_SWAP_ARENA, double: LINEUP_TYPE_SWAP_ARENA_DOUBLE },
    constants: { freeFightTimes, refreshLimit, refreshCd, topNum, fightTopRank, initRank, currencyTid, settleTime, settleAwardOffDay, serverOpenedAt }
  };
}

