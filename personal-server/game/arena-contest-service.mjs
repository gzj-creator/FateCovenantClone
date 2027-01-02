import { contestStage, createContestBracket } from './arena-contest-bracket.mjs';
import { GameError } from './hero-progression.mjs';
import { grantResources } from './resources.mjs';
import { recordCountStatistic } from './activity-vitality.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { DEFAULT_TIMEZONE_OFFSET_SECONDS } from './time.mjs';
import {
  arenaAwardPairs,
  arenaContestStateAt,
  readArenaContestTables
} from '../config/arena-tables.mjs';
import { encodeEtf } from '../protocol/game-codec.mjs';

// ArenaContestCmd.lua declares the fifteen commands below in this order and
// ArenaContestMgr.LoginParse decodes module 113 as three binaries. The client
// prototype indexes them role, act, match; preserving that order is required
// because an act payload decoded as role bytes throws at field 5.
// See agent/workflow/gameplay-completion/BATTLE-ARENACONTEST/implementation.md.
const COMMAND_ENTER = 83301;
const COMMAND_LEAVE = 83302;
const COMMAND_SIGN_UP = 83303;
const COMMAND_GUESS = 83304;
const COMMAND_REV_FIGHT_AWARD = 83305;
const COMMAND_GET_GUESS_INFO = 83306;
const COMMAND_GET_ROLE_FIGHT_REPORT = 83307;
const COMMAND_GET_FINAL_INFO = 83308;
const COMMAND_GET_FINAL_POWER_INFO = 83309;
const COMMAND_CONGRATULATE = 83310;
const COMMAND_GET_TOP_ROLES = 83311;
const COMMAND_WATCH_FIGHT = 83312;
const COMMAND_REV_TASK_AWARD = 83313;
const COMMAND_REV_GUESS_AWARD = 83314;
const COMMAND_WATCH_AWARD = 83315;
const SUPPORTED = [
  COMMAND_ENTER, COMMAND_LEAVE, COMMAND_SIGN_UP, COMMAND_GUESS, COMMAND_REV_FIGHT_AWARD,
  COMMAND_GET_GUESS_INFO, COMMAND_GET_ROLE_FIGHT_REPORT, COMMAND_GET_FINAL_INFO,
  COMMAND_GET_FINAL_POWER_INFO, COMMAND_CONGRATULATE, COMMAND_GET_TOP_ROLES,
  COMMAND_WATCH_FIGHT, COMMAND_REV_TASK_AWARD, COMMAND_REV_GUESS_AWARD, COMMAND_WATCH_AWARD
];

const CODE_INVALID = 1;
const CODE_LIMIT = 3;
const CODE_STATE = 5;

// ArenaContestTable.State.state 1 is the sign-up window before the daily
// contest starts; big_state 1 is also the resting phase, so sign-up is open
// while the current phase is big_state 1.
const SIGN_UP_BIG_STATE = 1;
const RUNNING_BIG_STATE = 2;

const DEFAULT_TIMEZONE_OFFSET = DEFAULT_TIMEZONE_OFFSET_SECONDS; // login reply carries UTC+8

function fail(code, message) { throw new GameError(code, message); }

function integer(value, min, max, message) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) fail(CODE_INVALID, message);
  return number;
}

function isoSeconds(milliseconds) {
  return new Date(Math.floor(milliseconds / 1000) * 1000).toISOString();
}

function secondsOf(iso) {
  const value = new Date(iso).getTime();
  return Number.isFinite(value) ? Math.floor(value / 1000) : 0;
}

function ensureTables(db) {
  db.exec('CREATE TABLE IF NOT EXISTS arena_contest_state (' +
    'role_id INTEGER PRIMARY KEY,' +
    'period INTEGER NOT NULL,' +
    'sign_up_time INTEGER NOT NULL,' +
    'sign_up_num INTEGER NOT NULL,' +
    'congratulate_period INTEGER NOT NULL,' +
    'congratulate_states TEXT NOT NULL,' +
    'fight_award_states TEXT NOT NULL,' +
    'task_rev_states TEXT NOT NULL,' +
    'daily_time INTEGER NOT NULL,' +
    'guess TEXT NOT NULL,' +
    'watch_enter_time INTEGER NOT NULL,' +
    'watch_award_time INTEGER NOT NULL,' +
    'updated_at TEXT NOT NULL)'
  );
  db.exec('CREATE TABLE IF NOT EXISTS arena_contest_claims (' +
    'role_id INTEGER NOT NULL,' +
    'claim_type TEXT NOT NULL,' +
    'claim_key TEXT NOT NULL,' +
    'created_at TEXT NOT NULL,' +
    'PRIMARY KEY(role_id, claim_type, claim_key))'
  );
}

export function createArenaContestService({
  store,
  codec,
  tables = readArenaContestTables(),
  gameTables = null,
  ranks = null,
  globalAttrsForModel = () => ({}),
  combatSnapshot = () => ({}),
  serverOpenedAt = null,
  timezoneOffsetSeconds = DEFAULT_TIMEZONE_OFFSET,
  now = Date.now,
  logger = () => {}
}) {
  const log = (event) => { try { logger(event); } catch {} };
  const resourceTables = () => (gameTables ? gameTables : readGameTables());
  const constant = tables.const || {};
  const openLevel = integer(constant.player_lv ?? 0, 0, 999, 'Arena contest level gate is invalid');
  const openServerDay = integer(constant.server_day ?? 1, 1, 999, 'Arena contest server day gate is invalid');
  const guessInterval = integer(constant.guess_interval ?? 0, 0, 86400, 'Arena contest guess interval is invalid');
  const guessShowCount = integer(constant.guess_record_show_count ?? 7, 1, 50, 'Arena contest guess record count is invalid');
  const congratulateMax = integer(constant.congratulate_num_max ?? 0, 0, 99, 'Arena contest congratulate limit is invalid');

  const bracket = createContestBracket({ store, codec, tables, ranks, globalAttrsForModel, combatSnapshot, log, now });
  const cutoff = tables.timer.find(row => row.tid === 103).time;
  store.inspect(db => {
    ensureTables(db);
    // Adopt current registrations written before the per-period entry ledger existed.
    const period = periodAt(now());
    const insert = db.prepare('INSERT OR IGNORE INTO arena_contest_entries VALUES (?,?)');
    for (const row of db.prepare('SELECT role_id,sign_up_time FROM arena_contest_state WHERE period>=? AND sign_up_time>0').all(period - 1)) {
      const target = periodAt(row.sign_up_time * 1000) + Number((row.sign_up_time + timezoneOffsetSeconds) % 86400 >= cutoff);
      if (target >= period) insert.run(target, row.role_id);
    }
  });

  function tick(mail) {
    const at = now();
    return bracket.tick(periodAt(at), phaseAt(at).secondsOfDay, mail);
  }

  function hexBuffer(value) {
    try { return value ? Buffer.from(String(value), 'hex') : Buffer.alloc(0); } catch { return Buffer.alloc(0); }
  }

  function emptyState(roleId, period) {
    return {
      roleId,
      period,
      signUpTime: 0,
      signUpNum: 0,
      congratulatePeriod: 0,
      congratulateStates: Buffer.alloc(0),
      fightAwardStates: Buffer.alloc(0),
      taskRevStates: Buffer.alloc(0),
      dailyTime: 0,
      guess: [],
      watchEnterTime: 0,
      watchAwardTime: 0
    };
  }

  function readState(db, roleId, period) {
    const row = db.prepare('SELECT * FROM arena_contest_state WHERE role_id=?').get(roleId);
    const state = emptyState(roleId, period);
    if (!row) return state;
    let guesses = [];
    try { guesses = JSON.parse(row.guess || '[]'); } catch { guesses = []; }
    Object.assign(state, {
      period: Number(row.period ?? period),
      signUpTime: Number(row.sign_up_time ?? 0),
      signUpNum: Number(row.sign_up_num ?? 0),
      congratulatePeriod: Number(row.congratulate_period ?? 0),
      congratulateStates: hexBuffer(row.congratulate_states),
      fightAwardStates: hexBuffer(row.fight_award_states),
      taskRevStates: hexBuffer(row.task_rev_states),
      dailyTime: Number(row.daily_time ?? 0),
      guess: Array.isArray(guesses) ? guesses : [],
      watchEnterTime: Number(row.watch_enter_time ?? 0),
      watchAwardTime: Number(row.watch_award_time ?? 0)
    });
    // Sign-up and contest records belong to one period; a new period starts
    // from a clean local record instead of carrying the previous contest,
    // while preserving the cumulative sign_up_num counter used by tasks (pf=177).
    if (state.period !== period) {
      const carry = state.period;
      const cumulativeSignUps = state.signUpNum;
      Object.assign(state, emptyState(roleId, period));
      state.signUpNum = cumulativeSignUps;
      if (db.prepare('SELECT 1 FROM arena_contest_entries WHERE period=? AND role_id=?').get(period, roleId)) {
        state.signUpTime = Number(row.sign_up_time);
      }
      log({ event: 'arena_contest_period_rolled', from: carry, to: period });
    }
    return state;
  }

  function writeState(db, state, nowMs) {
    db.prepare('INSERT INTO arena_contest_state (role_id, period, sign_up_time, sign_up_num,' +
      ' congratulate_period, congratulate_states, fight_award_states, task_rev_states,' +
      ' daily_time, guess, watch_enter_time, watch_award_time, updated_at)' +
      ' VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(role_id) DO UPDATE SET' +
      ' period=excluded.period, sign_up_time=excluded.sign_up_time,' +
      ' sign_up_num=excluded.sign_up_num, congratulate_period=excluded.congratulate_period,' +
      ' congratulate_states=excluded.congratulate_states,' +
      ' fight_award_states=excluded.fight_award_states, task_rev_states=excluded.task_rev_states,' +
      ' daily_time=excluded.daily_time, guess=excluded.guess,' +
      ' watch_enter_time=excluded.watch_enter_time, watch_award_time=excluded.watch_award_time,' +
      ' updated_at=excluded.updated_at')
      .run(
        state.roleId, state.period, state.signUpTime, state.signUpNum, state.congratulatePeriod,
        state.congratulateStates.toString('hex'), state.fightAwardStates.toString('hex'),
        state.taskRevStates.toString('hex'), state.dailyTime, JSON.stringify(state.guess),
        state.watchEnterTime, state.watchAwardTime, isoSeconds(nowMs)
      );
  }

  function periodAt(nowMs) {
    // ArenaContest opens on server day 3 and runs one contest per day; the
    // period number is the server day count.
    if (!serverOpenedAt) return 1;
    const opened = Number(serverOpenedAt);
    const start = (opened + timezoneOffsetSeconds) % 86400;
    // Morning launches count pre-opening-hour registrations toward today's noon draw.
    const epoch = start < cutoff ? opened - start : opened;
    return Math.max(1, Math.floor((nowMs / 1000 - epoch) / 86400) + 1);
  }

  function phaseAt(nowMs) {
    const seconds = Math.floor(nowMs / 1000) + timezoneOffsetSeconds;
    const secondsOfDay = ((seconds % 86400) + 86400) % 86400;
    const arenaType = Number(contestStage(tables, periodAt(nowMs)) > 0);
    const row = arenaContestStateAt({ state: tables.state.filter(item => item.arena_type === arenaType) }, secondsOfDay);
    // ArenaContestTable.State ends at 75600 (21:00 UTC+8). After 21:00 the daily
    // contest is finished (is_act_running = false). During 12:30-21:00 (big_state >= 2)
    // the client shows "报名下一届" (sign up for next session) and still sends 83303,
    // so signUpOpen stays true across all daily phases; duplicate sign-up in the
    // same period is still guarded by state.signUpTime > 0.
    if (!row) return { secondsOfDay, phase: null, running: false, signUpOpen: true };
    const bigState = Number(row.big_state);
    return {
      secondsOfDay,
      row,
      phase: Number(row.state),
      arenaType: Number(row.arena_type),
      bigState,
      running: bigState >= RUNNING_BIG_STATE,
      signUpOpen: true
    };
  }

  function standings(race) {
    return (race?.players ?? []).slice(0, 8).map((player, index) => ({ role_id: String(player.id), rank: index + 1 }));
  }

  function actData(state, phase, race) {
    return {
      period: state.period,
      top_roles: standings(race),
      round: race?.round ?? 0,
      start_time: Math.floor(now() / 1000) - phase.secondsOfDay + cutoff,
      enter_round_time: state.dailyTime,
      is_act_running: Boolean(phase.running),
      is_first_match: true,
      watch_num: state.watchEnterTime > 0 ? 1 : 0
    };
  }

  function roleData(state) {
    return {
      period: state.period,
      sign_up_time: state.signUpTime,
      sign_up_num: state.signUpNum,
      congratulate_period: state.congratulatePeriod,
      congratulate_states: state.congratulateStates,
      fight_award_states: state.fightAwardStates,
      task_rev_states: state.taskRevStates,
      daily_time: state.dailyTime,
      guess: state.guess.slice(-guessShowCount),
      watch_award_time: state.watchAwardTime
    };
  }

  function lastMatchData(state, race) {
    const match = race?.matches.findLast(row => [row.role1.role_id, row.role2.role_id].includes(String(state.roleId)));
    if (match) return match;
    return { match_id: '0', fight_id: '0', winner_id: '0', round: 0, role1: null, role2: null };
  }

  function loginPayloads() {
    return store.inspect((db) => {
      ensureTables(db);
      const nowMs = now();
      const phase = phaseAt(nowMs);
      const state = readState(db, store.state().roleId, periodAt(nowMs));
      const race = bracket.read(db, state.period);
      return [
        codec.pack('pb_arena_contest_role', roleData(state)),
        codec.pack('pb_arena_contest_act', actData(state, phase, race)),
        codec.pack('pb_arena_contest_match', lastMatchData(state, race))
      ];
    });
  }

  function resPacket(changes) {
    return codec.pack('pb_res_to_client', { changes: changes ? changes : [], is_overflow: false });
  }

  function supports(type) { return SUPPORTED.includes(type); }

  async function enter() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const state = readState(db, model.state.roleId, periodAt(nowMs));
      state.watchEnterTime = Math.floor(nowMs / 1000);
      writeState(db, state, nowMs);
      log({ event: 'arena_contest_entered', period: state.period });
      return { value: { period: state.period }, data: encodeEtf([1]) };
    });
  }

  async function leave() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const state = readState(db, model.state.roleId, periodAt(nowMs));
      state.watchEnterTime = 0;
      writeState(db, state, nowMs);
      log({ event: 'arena_contest_left', period: state.period });
      return { value: { period: state.period }, data: encodeEtf([0]) };
    });
  }

  async function signUp() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const phase = phaseAt(nowMs);
      const state = readState(db, model.state.roleId, periodAt(nowMs));
      const level = Number(model.role?.level ?? 0);
      if (level < openLevel) fail(CODE_STATE, 'Arena contest requires role level ' + openLevel);
      if (serverOpenedAt) {
        const serverDay = Math.floor((nowMs / 1000 - Number(serverOpenedAt)) / 86400) + 1;
        if (serverDay < openServerDay) fail(CODE_STATE, 'Arena contest opens on server day ' + openServerDay);
      }
      if (!phase.signUpOpen) fail(309, 'Arena contest sign-up window is closed');
      // Saving a revised lineup (208) resubmits 83303 for the same period.
      const response = () => ({
        value: { period: state.period, signUpNum: state.signUpNum },
        data: codec.pack('pb_arena_contest_role', roleData(state))
      });
      const entryPeriod = state.period + Number(phase.secondsOfDay >= cutoff);
      const added = db.prepare('INSERT OR IGNORE INTO arena_contest_entries VALUES (?,?)')
        .run(entryPeriod, state.roleId).changes;
      if (!added) {
        if (!state.signUpTime) {
          state.signUpTime = Math.floor(nowMs / 1000);
          writeState(db, state, nowMs);
        }
        return response();
      }
      state.signUpTime = Math.floor(nowMs / 1000);
      state.signUpNum += 1;
      state.dailyTime = Math.floor(nowMs / 1000);
      writeState(db, state, nowMs);
      recordCountStatistic({
        model,
        codec,
        gameTables: resourceTables(),
        slot: 34,
        expandIds: [3],
        amount: 1,
        seconds: Math.floor(nowMs / 1000)
      });
      log({ event: 'arena_contest_signed_up', period: state.period, phase: phase.phase });
      return response();
    });
  }

  // Guesses are stored per period. The contest bracket is produced by a
  // cross-server settle that this deployment does not run, so guess correctness
  // stays empty and the guess award stays closed.
  async function guess(input) {
    const list = Array.isArray(input?.role_id_list) ? input.role_id_list.map(Number) : [];
    if (!list.length) fail(CODE_INVALID, 'Arena contest guess list is empty');
    for (const roleId of list) integer(roleId, 1, Number.MAX_SAFE_INTEGER, 'Invalid arena contest guess role');
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const state = readState(db, model.state.roleId, periodAt(nowMs));
      const nowSeconds = Math.floor(nowMs / 1000);
      const latest = state.guess[state.guess.length - 1];
      if (latest && nowSeconds - Number(latest.guess_time) < guessInterval) {
        fail(CODE_LIMIT, 'Arena contest guess interval is not reached');
      }
      state.guess.push({
        guess_role_id: list.map((roleId) => String(roleId)),
        guess_time: String(nowSeconds),
        guess_correct: [],
        got_guess_award: false,
        period: state.period
      });
      if (state.guess.length > guessShowCount) state.guess = state.guess.slice(-guessShowCount);
      writeState(db, state, nowMs);
      recordCountStatistic({
        model,
        codec,
        gameTables: resourceTables(),
        slot: 34,
        expandIds: [1],
        amount: 1,
        seconds: nowSeconds
      });
      log({ event: 'arena_contest_guess_recorded', period: state.period, roles: list.length });
      return {
        value: { period: state.period, guesses: state.guess.length },
        data: codec.pack('pb_arena_contest_guess_rsp', { guess_role_list: [], guess: state.guess })
      };
    });
  }

  // No contest fight is simulated here, so the award set is empty and the reply
  // returns the stored award block unchanged.
  async function revFightAward() {
    return store.inspect((db) => {
      ensureTables(db);
      const nowMs = now();
      const state = readState(db, store.state().roleId, periodAt(nowMs));
      log({ event: 'arena_contest_fight_award_served', period: state.period });
      return {
        value: { period: state.period, granted: 0 },
        data: codec.pack('pb_arena_contest_fight_award_back', {
          res: { changes: [], is_overflow: false },
          fight_award_states: state.fightAwardStates
        })
      };
    });
  }

  async function getGuessInfo() {
    return store.inspect((db) => {
      ensureTables(db);
      const nowMs = now();
      const state = readState(db, store.state().roleId, periodAt(nowMs));
      log({ event: 'arena_contest_guess_info_served', period: state.period });
      return {
        value: { period: state.period, guesses: state.guess.length },
        data: codec.pack('pb_arena_contest_guess_info', {
          guess_role_list: [],
          flush_time: Math.floor(nowMs / 1000)
        })
      };
    });
  }

  function contestInfo(type, input) {
    const period = periodAt(now());
    const roleId = store.currentRoleId();
    const race = store.inspect(db => bracket.read(db, period));
    const players = race?.players ?? [];
    const matches = race?.matches ?? [];
    if (type === COMMAND_GET_ROLE_FIGHT_REPORT) {
      const requested = Number(Array.isArray(input) ? input[0] : input);
      const id = String(players.some(player => player.id === requested) ? requested : roleId);
      const reports = matches.filter(match => match.fight_id !== '0' && [match.role1.role_id, match.role2.role_id].includes(id))
        .map(match => ({
          enemy_role_id: match.role1.role_id === id ? match.role2.role_id : match.role1.role_id,
          fight_id: match.fight_id, round: match.round, is_win: match.winner_id === id
        }));
      return { value: { period, reports: reports.length },
        data: codec.pack('pb_arena_contest_fight_report_role', { role_id: id, reports }) };
    }
    if (type === COMMAND_GET_FINAL_INFO) {
      const levels = new Map();
      let self = 0;
      for (const match of matches) {
        const row = tables.roundState.get(match.round);
        const stage = race.stage ? row.cross_big_state : row.local_big_state;
        if (stage < 4) continue;
        if (!levels.has(match.round)) levels.set(match.round, { level: match.round, stage_idx: String(stage), match_list: [] });
        levels.get(match.round).match_list.push(match);
        if ([match.role1.role_id, match.role2.role_id].includes(String(roleId))) self = stage;
      }
      return { value: { period, levels: levels.size }, data: codec.pack('pb_arena_contest_final_match_info',
        { final_level_list: [...levels.values()], self_stage_index: self }) };
    }
    if (type === COMMAND_GET_FINAL_POWER_INFO) {
      const list = players.map(player => ({ role_id: String(player.id), power: String(player.power) }));
      return { value: { period, roles: list.length }, data: codec.pack('pb_arena_contest_role_power_ret', { role_power_list: list }) };
    }
    const list = standings(race);
    return { value: { period, roles: list.length }, data: codec.pack('pb_arena_contest_top_info', { top_role_list: list }) };
  }

  async function congratulate() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const state = readState(db, model.state.roleId, periodAt(nowMs));
      if (state.congratulatePeriod !== state.period) {
        state.congratulatePeriod = state.period;
        state.congratulateStates = Buffer.alloc(0);
      }
      const sent = state.congratulateStates.length ? countBits(state.congratulateStates) : 0;
      if (sent >= congratulateMax) fail(CODE_LIMIT, 'Arena contest congratulate limit is reached');
      const row = tables.congratulateAward.get(sent + 1) ?? tables.congratulateAward.get(1);
      if (!row) fail(CODE_STATE, 'Arena contest congratulate award configuration is missing');
      const awards = arenaAwardPairs(row.award, 'Arena contest congratulate award');
      const reward = grantResources(model, awards, resourceTables());
      state.congratulateStates = setBitFor(state.congratulateStates, sent + 1);
      writeState(db, state, nowMs);
      recordCountStatistic({
        model,
        codec,
        gameTables: resourceTables(),
        slot: 34,
        expandIds: [4],
        amount: 1,
        seconds: Math.floor(nowMs / 1000)
      });
      log({ event: 'arena_contest_congratulated', period: state.period, count: sent + 1, changes: reward.changes.length });
      return {
        value: { period: state.period, count: sent + 1, changes: reward.changes },
        data: codec.pack('pb_arena_contest_congratulate_back', {
          res: { changes: reward.changes, is_overflow: false },
          popularity: sent + 1,
          congratulate_period: state.period,
          congratulate_states: state.congratulateStates
        })
      };
    });
  }

  async function watchFight() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const state = readState(db, model.state.roleId, periodAt(nowMs));
      if (!state.watchEnterTime) state.watchEnterTime = Math.floor(nowMs / 1000);
      writeState(db, state, nowMs);
      recordCountStatistic({
        model,
        codec,
        gameTables: resourceTables(),
        slot: 34,
        expandIds: [5, 6],
        amount: 1,
        seconds: Math.floor(nowMs / 1000)
      });
      log({ event: 'arena_contest_watch_started', period: state.period });
      return { value: { period: state.period }, data: encodeEtf([1]) };
    });
  }

  // ArenaContestTable.ArenaDailyTask is empty in the shipped bundle, so the task
  // award cannot be priced and the command stays closed.
  async function revTaskAward() {
    if (!tables.arenaDailyTask.length) {
      fail(CODE_STATE, 'Arena contest daily task configuration is missing');
    }
    fail(CODE_STATE, 'Arena contest daily task progress is not produced by this server');
  }

  async function revGuessAward(input) {
    const times = Array.isArray(input?.award_guess_time) ? input.award_guess_time.map(Number) : [];
    if (!times.length) fail(CODE_INVALID, 'Arena contest guess award list is empty');
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const state = readState(db, model.state.roleId, periodAt(nowMs));
      for (const value of times) integer(value, 0, Number.MAX_SAFE_INTEGER, 'Invalid arena contest guess time');
      // The contest result per guess is produced by the bracket settle, so no
      // guess can be marked correct here.
      fail(CODE_STATE, 'Arena contest guess results are not produced by this server');
    });
  }

  async function watchAward() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const state = readState(db, model.state.roleId, periodAt(nowMs));
      const row = tables.watchAward.get(1);
      if (!row) fail(CODE_STATE, 'Arena contest watch award configuration is missing');
      const need = integer(row.need_time ?? 0, 0, 86400, 'Arena contest watch time is invalid');
      const nowSeconds = Math.floor(nowMs / 1000);
      if (!state.watchEnterTime) fail(CODE_STATE, 'Arena contest watch has not started');
      if (nowSeconds - state.watchEnterTime < need) fail(CODE_STATE, 'Arena contest watch time is not reached');
      if (state.watchAwardTime >= state.watchEnterTime) fail(CODE_LIMIT, 'Arena contest watch award was already received');
      const awards = arenaAwardPairs(row.res_list, 'Arena contest watch award');
      const reward = grantResources(model, awards, resourceTables());
      state.watchAwardTime = nowSeconds;
      writeState(db, state, nowMs);
      log({ event: 'arena_contest_watch_award_committed', period: state.period, changes: reward.changes.length });
      return { value: { period: state.period, changes: reward.changes }, data: resPacket(reward.changes) };
    });
  }

  async function execute(type, input) {
    if (type === COMMAND_ENTER) return enter();
    if (type === COMMAND_LEAVE) return leave();
    if (type === COMMAND_SIGN_UP) return signUp();
    if (type === COMMAND_GUESS) return guess(input);
    if (type === COMMAND_REV_FIGHT_AWARD) return revFightAward();
    if (type === COMMAND_GET_GUESS_INFO) return getGuessInfo();
    if ([COMMAND_GET_ROLE_FIGHT_REPORT, COMMAND_GET_FINAL_INFO, COMMAND_GET_FINAL_POWER_INFO, COMMAND_GET_TOP_ROLES].includes(type)) return contestInfo(type, input);
    if (type === COMMAND_CONGRATULATE) return congratulate();
    if (type === COMMAND_WATCH_FIGHT) return watchFight();
    if (type === COMMAND_REV_TASK_AWARD) return revTaskAward();
    if (type === COMMAND_REV_GUESS_AWARD) return revGuessAward(input);
    if (type === COMMAND_WATCH_AWARD) return watchAward();
    fail(CODE_INVALID, 'Unsupported arena contest command');
  }

  return {
    supports, execute, loginPayloads, tick,
    commands: SUPPORTED,
    moduleId: 113,
    constants: { openLevel, openServerDay, guessInterval, guessShowCount, congratulateMax, serverOpenedAt }
  };
}

// Congratulations are counted through the congratulate bit block; the setter
// lives here so the service keeps one canonical key order.
function setBitFor(buffer, bit) {
  const bits = Buffer.from(buffer);
  const size = Math.max(bits.length, Math.ceil((bit + 1) / 8));
  const out = Buffer.alloc(size);
  bits.copy(out);
  const index = size - 1 - Math.floor((bit - 1) / 8);
  out[index] |= 1 << ((bit - 1) % 8);
  return out;
}

function countBits(buffer) {
  let total = 0;
  for (const byte of Buffer.from(buffer)) {
    let value = byte;
    while (value) { total += value & 1; value >>= 1; }
  }
  return total;
}

