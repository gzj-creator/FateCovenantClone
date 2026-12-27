import { GameError } from './hero-progression.mjs';
import { grantResources } from './resources.mjs';
import { recordCountStatistic } from './activity-vitality.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readPitLordTables } from '../config/pit-lord-tables.mjs';
import { gameDayIndex } from './time.mjs';

export const PIT_LORD_MODULE_ID = 530;
export const PIT_LORD_BOARD_RANK_IDS = Object.freeze([113, 114, 171, 172, 228]);

// PitLordCmd.lua routes all four commands through EncodeErl, so every request
// is an empty ETF argument list. Ranking state reuses the BATTLE-RANK SQLite
// table (rank_entries) as the authoritative board; this service owns only the
// PitLord period/settlement bookkeeping around it.
const COMMAND_RANK_AWARD = 92801;
const COMMAND_HISTORY_RANK = 92802;
const COMMAND_REISSUE_AWARD = 92803;
const COMMAND_FREE_AWARD = 92804;
const SUPPORTED = [COMMAND_RANK_AWARD, COMMAND_HISTORY_RANK, COMMAND_REISSUE_AWARD, COMMAND_FREE_AWARD];

// Internal rank namespace for pit-lord damage. RankTable does not publish a
// PitLord id in the captured rows, so this value is deliberately outside the
// client RankTable space and is used only inside rank_entries.
const PIT_LORD_RANK_ID = 990001;
const CODE_INVALID = 1;
const CODE_STATE = 5;

function fail(code, message) { throw new GameError(code, message); }

function pairs(rows, label = 'PitLord reward') {
  if (!Array.isArray(rows)) return [];
  return rows.map(pair => {
    if (!Array.isArray(pair) || pair.length !== 2) fail(CODE_STATE, label + ' configuration is invalid');
    const tid = Number(pair[0]), count = Number(pair[1]);
    if (!Number.isSafeInteger(tid) || tid <= 0 || !Number.isSafeInteger(count) || count <= 0) {
      fail(CODE_STATE, label + ' configuration is invalid');
    }
    return [tid, count];
  });
}

function ensureTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS rank_entries (
      rank_id INTEGER NOT NULL,
      scope_key TEXT NOT NULL,
      period_key TEXT NOT NULL,
      participant_id TEXT NOT NULL,
      server_id INTEGER NOT NULL,
      value TEXT NOT NULL,
      extra BLOB NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY(rank_id,scope_key,period_key,participant_id)
    );
    CREATE TABLE IF NOT EXISTS pit_lord_state (
      role_id INTEGER NOT NULL PRIMARY KEY,
      state_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pit_lord_history (
      day_index INTEGER NOT NULL PRIMARY KEY,
      entries_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reward_claims (
      role_id INTEGER NOT NULL,
      claim_type TEXT NOT NULL,
      claim_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY(role_id,claim_type,claim_key)
    );
  `);
}

function initialLordsByTid(tables) {
  const byLord = new Map();
  for (const row of tables.levels.values()) {
    const lordId = Number(row.lord);
    const tid = Number(row.tid);
    const current = byLord.get(lordId);
    if (!current || tid < current.level_id) {
      byLord.set(lordId, { level_id: tid, level_max_award: 0, max_damage: '0' });
    }
  }
  return Object.fromEntries([...byLord.entries()].sort((a, b) => a[0] - b[0]).map(([id, entry]) => [String(id), entry]));
}

function normalizeState(raw, tables) {
  const defaults = initialLordsByTid(tables);
  const lords = {};
  const existingLords = raw?.lords && typeof raw.lords === 'object' ? raw.lords : {};
  for (const [lordKey, def] of Object.entries(defaults)) {
    const saved = existingLords[lordKey];
    const savedLevelId = Number(saved?.level_id ?? def.level_id);
    const validLevel = tables.levels.has(savedLevelId) ? savedLevelId : def.level_id;
    lords[lordKey] = {
      level_id: validLevel,
      level_max_award: Math.max(0, Number(saved?.level_max_award ?? 0)),
      max_damage: String(saved?.max_damage ?? '0')
    };
  }
  return {
    settles: raw?.settles && typeof raw.settles === 'object' ? raw.settles : {},
    freeAwardDay: Number(raw?.freeAwardDay ?? 0),
    freeAwardAt: Number(raw?.freeAwardAt ?? 0),
    lastFightDayIndex: Number(raw?.lastFightDayIndex ?? raw?.lastFightDay ?? 0),
    lastSettleDay: Number(raw?.lastSettleDay ?? 0),
    lords
  };
}

function readState(db, roleId, tables) {
  const row = db.prepare('SELECT state_json FROM pit_lord_state WHERE role_id=?').get(roleId);
  if (!row) return normalizeState(null, tables);
  const parsed = JSON.parse(row.state_json);
  if (!parsed || typeof parsed !== 'object' || !parsed.settles || typeof parsed.settles !== 'object') {
    fail(CODE_STATE, 'PitLord state is corrupt');
  }
  return normalizeState(parsed, tables);
}

function writeState(db, roleId, state, nowMs) {
  db.prepare(`INSERT INTO pit_lord_state(role_id,state_json,updated_at) VALUES(?,?,?)
    ON CONFLICT(role_id) DO UPDATE SET state_json=excluded.state_json,updated_at=excluded.updated_at`)
    .run(roleId, JSON.stringify(state), new Date(nowMs).toISOString());
}

function iso(nowMs) { return new Date(nowMs).toISOString(); }

export function createPitLordService({
  store, codec, tables = readPitLordTables(), gameTables = null, now = Date.now,
  serverOpenedAt = 0, logger = () => {}
}) {
  const log = event => { try { logger(event); } catch {} };
  store.inspect(ensureTables);
  const resourceTables = () => gameTables ?? readGameTables();
  const constant = tables.constants.get(1) ?? [...tables.constants.values()][0];
  if (!constant) throw new Error('PitLord Const table is empty');

  function dayIndex(nowMs = now()) {
    const opened = Number(serverOpenedAt) > 0 ? Number(serverOpenedAt) * 1000 : 0;
    return Math.max(1, Math.floor((nowMs - opened) / 86400000) + 1);
  }

  function rankGroup(day) {
    const groups = [...tables.rankGroups.values()].sort((a, b) => Number(a.open_server_day) - Number(b.open_server_day));
    let selected = groups[0];
    for (const group of groups) if (day >= Number(group.open_server_day)) selected = group;
    if (!selected) fail(CODE_STATE, 'PitLord rank group configuration is missing');
    return Number(selected.tid);
  }

  function recordDamage(roleId, damage, options = {}) {
    const amount = Number(damage);
    if (!Number.isSafeInteger(amount) || amount <= 0) fail(CODE_INVALID, 'Invalid PitLord damage');
    return store.transaction((model, db) => {
      ensureTables(db);
      const day = Number(options.dayIndex ?? dayIndex());
      const scope = `pit-lord:${day}`, period = `day:${day}`;
      const existing = db.prepare(`SELECT value FROM rank_entries
        WHERE rank_id=? AND scope_key=? AND period_key=? AND participant_id=?`)
        .get(PIT_LORD_RANK_ID, scope, period, String(model.state.roleId));
      const total = BigInt(existing?.value ?? '0') + BigInt(amount);
      db.prepare(`INSERT INTO rank_entries
        (rank_id,scope_key,period_key,participant_id,server_id,value,extra,updated_at)
        VALUES(?,?,?,?,?,?,?,?)
        ON CONFLICT(rank_id,scope_key,period_key,participant_id) DO UPDATE SET
          value=excluded.value,updated_at=excluded.updated_at`)
        .run(PIT_LORD_RANK_ID, scope, period, String(model.state.roleId), Number(model.state.serverId ?? 1), total.toString(), Buffer.alloc(0), Math.floor(now() / 1000));
      log({ event: 'pit_lord_damage_recorded', day, damage: amount });
      return { dayIndex: day, value: total.toString() };
    });
  }

  function snapshot(day) {
    return store.transaction((model, db) => {
      ensureTables(db);
      const rows = db.prepare(`SELECT participant_id,server_id,value FROM rank_entries
        WHERE rank_id=? AND scope_key=? ORDER BY CAST(value AS INTEGER) DESC, participant_id ASC`)
        .all(PIT_LORD_RANK_ID, `pit-lord:${day}`);
      db.prepare(`INSERT INTO pit_lord_history(day_index,entries_json,created_at) VALUES(?,?,?)
        ON CONFLICT(day_index) DO UPDATE SET entries_json=excluded.entries_json,created_at=excluded.created_at`)
        .run(day, JSON.stringify(rows.map(row => ({ roleId: String(row.participant_id), serverId: Number(row.server_id), value: String(row.value) }))), iso(now()));
      return rows.length;
    });
  }

  function historyRows(day) {
    const row = store.inspect(db => {
      ensureTables(db);
      return db.prepare('SELECT entries_json FROM pit_lord_history WHERE day_index=?').get(day);
    });
    return row ? JSON.parse(row.entries_json) : null;
  }

  function rankListValue(day) {
    const rows = historyRows(day) ?? [];
    return rows.map(row => codec.pack('pb_rank_obj', { id: String(row.roleId), value: String(row.value), extra: Buffer.alloc(0) }));
  }

  function historyRankList() {
    return store.inspect(db => {
      ensureTables(db);
      const days = db.prepare('SELECT day_index FROM pit_lord_history ORDER BY day_index ASC').all().map(row => Number(row.day_index));
      const history = days.map(day => ({ day_index: String(day), rank_list: rankListValue(day) }));
      const settle = db.prepare("SELECT claim_key FROM reward_claims WHERE claim_type='pit_lord_rank_award' ORDER BY claim_key DESC LIMIT 1").get();
      const settleDay = settle ? Number(String(settle.claim_key).split(':')[0]) : 0;
      const value = { history_rank_list: history, settle_day_index: String(settleDay), clear_double_cache: false, clear_quadruple_cache: false, clear_single_cache: false };
      return { value, data: codec.pack('pb_pit_lord_history_rank_list', value) };
    });
  }

  function rankAwardRow(group, rank) {
    for (const row of tables.ranks.values()) {
      if (Number(row.rank_group) !== Number(group)) continue;
      const rangeValue = row.rank_range;
      const range = Array.isArray(rangeValue) ? rangeValue.map(Number)
        : Number.isSafeInteger(Number(rangeValue)) ? [Number(rangeValue), Number(rangeValue)] : [];
      if (range.length >= 2 && rank >= range[0] && rank <= range[1]) return row;
    }
    return null;
  }

  function latestSettledDay(day) {
    const target = Number(day ?? dayIndex() - 1);
    return Math.max(1, target);
  }

  function snapshotIn(db, day) {
    const rows = db.prepare(`SELECT participant_id,server_id,value FROM rank_entries
      WHERE rank_id=? AND scope_key=? ORDER BY CAST(value AS INTEGER) DESC, participant_id ASC`)
      .all(PIT_LORD_RANK_ID, `pit-lord:${day}`);
    db.prepare(`INSERT INTO pit_lord_history(day_index,entries_json,created_at) VALUES(?,?,?)
      ON CONFLICT(day_index) DO UPDATE SET entries_json=excluded.entries_json,created_at=excluded.created_at`)
      .run(day, JSON.stringify(rows.map(row => ({ roleId: String(row.participant_id), serverId: Number(row.server_id), value: String(row.value) }))), iso(now()));
    return rows.map(row => ({ roleId: String(row.participant_id), serverId: Number(row.server_id), value: String(row.value) }));
  }

  function grantRankAward(db, model, day, reissue = false) {
    const row = db.prepare('SELECT entries_json FROM pit_lord_history WHERE day_index=?').get(day);
    const rows = row ? JSON.parse(row.entries_json) : snapshotIn(db, day);
    if (!rows.length) fail(CODE_STATE, 'PitLord rank data is missing');
    const index = rows.findIndex(row => String(row.roleId) === String(model.state.roleId));
    if (index < 0) fail(CODE_STATE, 'Player has no PitLord rank');
    const rank = index + 1, group = rankGroup(day), config = rankAwardRow(group, rank);
    if (!config) fail(CODE_STATE, 'PitLord rank reward is not configured');
    const claimKey = `${day}:${group}:${rank}`;
    const claimed = db.prepare("SELECT 1 FROM reward_claims WHERE role_id=? AND claim_type='pit_lord_rank_award' AND claim_key=?").get(model.state.roleId, claimKey);
    if (claimed) fail(CODE_STATE, reissue ? 'PitLord rank award was already reissued' : 'PitLord rank award was already received');
    const awards = pairs(config.award, 'PitLord rank reward');
    const result = grantResources(model, awards, resourceTables(), { codec });
    db.prepare("INSERT INTO reward_claims(role_id,claim_type,claim_key,created_at) VALUES(?,'pit_lord_rank_award',?,?)")
      .run(model.state.roleId, claimKey, iso(now()));
    const state = readState(db, model.state.roleId, tables);
    state.settles[String(day)] = { rank, group, award: true, reissue };
    state.lastSettleDay = day;
    writeState(db, model.state.roleId, state, now());
    log({ event: reissue ? 'pit_lord_rank_award_reissued' : 'pit_lord_rank_award_committed', day, rank, awards });
    return { day, rank, group, changes: result.changes };
  }

  function statePb(day, db, roleId) {
    const state = readState(db, roleId, tables);
    const settle = state.settles[String(day)];
    const lords = Object.keys(state.lords)
      .map(Number)
      .sort((a, b) => a - b)
      .map(lordId => {
        const entry = state.lords[String(lordId)];
        return {
          level_id: Number(entry.level_id),
          level_max_award: Number(entry.level_max_award ?? 0),
          max_damage: String(entry.max_damage ?? '0')
        };
      });
    const nowSec = Math.floor(now() / 1000);
    const freeAwardAt = Number(state.freeAwardAt ?? 0);
    const freeAwardValue = freeAwardAt > 0
      ? freeAwardAt
      : (Number(state.freeAwardDay) === dayIndex() ? nowSec : 0);
    const settleList = settle
      ? [{ day_index: String(day), rank: Number(settle.rank ?? 0), award: Boolean(settle.award) }]
      : [];
    return {
      lords,
      settle_award: settleList,
      cross_settle_award: [],
      last_fight_day_index: String(state.lastFightDayIndex ?? 0),
      free_award: String(freeAwardValue)
    };
  }

  function loginPayload(roleId) {
    return store.inspect(db => {
      ensureTables(db);
      return codec.pack('pb_pit_lord_sys', statePb(latestSettledDay(), db, roleId));
    });
  }

  function stateFor(roleId) {
    return store.inspect(db => {
      ensureTables(db);
      return readState(db, roleId, tables);
    });
  }

  function nextLevelForLord(lordId, currentLevelId) {
    const levels = [...tables.levels.values()]
      .filter(row => Number(row.lord) === Number(lordId))
      .sort((a, b) => Number(a.tid) - Number(b.tid));
    const idx = levels.findIndex(row => Number(row.tid) === Number(currentLevelId));
    if (idx >= 0 && idx + 1 < levels.length) return Number(levels[idx + 1].tid);
    return null;
  }

  function progressAwardsForLevel(levelId) {
    return [...tables.progressAwards.values()]
      .filter(row => Number(row.level) === Number(levelId))
      .sort((a, b) => Number(a.tid) - Number(b.tid));
  }

  function upsertBoardRanks(db, roleId, serverId, damageBigInt, nowSec) {
    const scopeKey = `server:${serverId}`;
    const periodKey = 'persistent';
    const selectStmt = db.prepare(`SELECT value FROM rank_entries
      WHERE rank_id=? AND scope_key=? AND period_key=? AND participant_id=?`);
    const upsertStmt = db.prepare(`INSERT INTO rank_entries
      (rank_id,scope_key,period_key,participant_id,server_id,value,extra,updated_at)
      VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(rank_id,scope_key,period_key,participant_id) DO UPDATE SET
        value=excluded.value,updated_at=excluded.updated_at`);
    for (const rankId of PIT_LORD_BOARD_RANK_IDS) {
      const existing = selectStmt.get(rankId, scopeKey, periodKey, String(roleId));
      const prev = existing ? BigInt(existing.value) : 0n;
      const best = damageBigInt > prev ? damageBigInt : prev;
      upsertStmt.run(rankId, scopeKey, periodKey, String(roleId), serverId, best.toString(), Buffer.alloc(0), nowSec);
    }
    const rows = db.prepare(`SELECT participant_id FROM rank_entries
      WHERE rank_id=? AND scope_key=? AND period_key=?
      ORDER BY CAST(value AS INTEGER) DESC, participant_id ASC`)
      .all(PIT_LORD_BOARD_RANK_IDS[0], scopeKey, periodKey);
    const idx = rows.findIndex(row => String(row.participant_id) === String(roleId));
    return idx >= 0 ? idx + 1 : 0;
  }

  function recordFightResult({ levelId, turnDamage }) {
    const level = tables.levels.get(Number(levelId));
    if (!level) fail(CODE_STATE, `PitLord level configuration is missing (${levelId})`);
    const damageBig = BigInt(Math.max(0, Math.floor(Number(turnDamage ?? 0))));
    return store.transaction((model, db) => {
      ensureTables(db);
      const roleId = model.state.roleId;
      const serverId = Number(model.state.serverId ?? 1);
      const nowMs = now();
      const nowSec = Math.floor(nowMs / 1000);
      const todayGameDay = gameDayIndex(nowSec);
      const openDay = dayIndex(nowMs);
      const state = readState(db, roleId, tables);
      const lordKey = String(level.lord);
      const lordState = state.lords[lordKey] ?? { level_id: Number(level.tid), level_max_award: 0, max_damage: '0' };

      if (Number(level.tid) > Number(lordState.level_id)) {
        fail(CODE_STATE, `PitLord level is not unlocked (current ${lordState.level_id}, requested ${level.tid})`);
      }

      const newlyClaimedTids = [];
      const rewardPairs = [];
      let maxAwardTid = Number(lordState.level_max_award ?? 0);
      for (const row of progressAwardsForLevel(level.tid)) {
        const tid = Number(row.tid);
        const threshold = BigInt(Math.max(0, Number(row.damage_value ?? 0)));
        if (tid > maxAwardTid && damageBig >= threshold) {
          newlyClaimedTids.push(tid);
          maxAwardTid = tid;
          for (const pair of pairs(row.award, `PitLord progress award ${tid}`)) {
            rewardPairs.push(pair);
          }
        }
      }

      const granted = rewardPairs.length
        ? grantResources(model, rewardPairs, resourceTables(), { codec })
        : { changes: [] };

      const prevMaxDamage = BigInt(lordState.max_damage ?? '0');
      const nextMaxDamage = damageBig > prevMaxDamage ? damageBig : prevMaxDamage;
      lordState.level_max_award = maxAwardTid;
      lordState.max_damage = nextMaxDamage.toString();

      const maxHpBig = BigInt(Math.max(0, Number(level.max_hp ?? 0)));
      if (!level.is_endless && maxHpBig > 0n && damageBig >= maxHpBig && Number(level.tid) === Number(lordState.level_id)) {
        const nextTid = nextLevelForLord(level.lord, level.tid);
        if (nextTid) lordState.level_id = nextTid;
      }

      state.lords[lordKey] = lordState;
      state.lastFightDayIndex = todayGameDay;
      writeState(db, roleId, state, nowMs);
      recordCountStatistic({
        model,
        codec,
        gameTables: resourceTables(),
        slot: 61,
        expandIds: [1],
        amount: 1,
        seconds: nowSec
      });

      if (damageBig > 0n) {
        const scope = `pit-lord:${openDay}`, period = `day:${openDay}`;
        const existing = db.prepare(`SELECT value FROM rank_entries
          WHERE rank_id=? AND scope_key=? AND period_key=? AND participant_id=?`)
          .get(PIT_LORD_RANK_ID, scope, period, String(roleId));
        const prevDaily = existing ? BigInt(existing.value) : 0n;
        const bestDaily = damageBig > prevDaily ? damageBig : prevDaily;
        db.prepare(`INSERT INTO rank_entries
          (rank_id,scope_key,period_key,participant_id,server_id,value,extra,updated_at)
          VALUES(?,?,?,?,?,?,?,?)
          ON CONFLICT(rank_id,scope_key,period_key,participant_id) DO UPDATE SET
            value=excluded.value,updated_at=excluded.updated_at`)
          .run(PIT_LORD_RANK_ID, scope, period, String(roleId), serverId, bestDaily.toString(), Buffer.alloc(0), nowSec);
      }
      const rank = damageBig > 0n ? upsertBoardRanks(db, roleId, serverId, nextMaxDamage, nowSec) : 0;
      const lordSys = statePb(latestSettledDay(), db, roleId);
      const value = {
        lord: lordSys,
        award_progress_tid: newlyClaimedTids,
        rank,
        res: { changes: granted.changes, is_overflow: false },
        turn_damage: damageBig.toString()
      };
      log({
        event: 'pit_lord_fight_recorded',
        levelId: Number(level.tid),
        nextLevelId: lordState.level_id,
        turnDamage: damageBig.toString(),
        awardProgressTids: newlyClaimedTids,
        rank
      });
      return { value, data: codec.pack('pb_pit_lord_fight_rsp', value) };
    });
  }

  function rankAward(input, reissue = false) {
    return store.transaction((model, db) => {
      ensureTables(db);
      const day = latestSettledDay();
      const result = grantRankAward(db, model, day, reissue);
      const value = { res: { changes: result.changes, is_overflow: false }, lord_sys: statePb(day, db, model.state.roleId) };
      return { value, data: codec.pack('pb_pit_lord_rank_award_rsp', value) };
    });
  }

  function freeAward() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const nowSec = Math.floor(nowMs / 1000);
      const day = dayIndex(nowMs);
      const todayGameDay = gameDayIndex(nowSec);
      const state = readState(db, model.state.roleId, tables);
      const alreadyClaimedToday = (Number(state.freeAwardAt) > 0 && gameDayIndex(Number(state.freeAwardAt)) === todayGameDay)
        || Number(state.freeAwardDay) === day;
      if (alreadyClaimedToday) fail(CODE_STATE, 'PitLord free award was already received');
      const awards = pairs(constant.free_award, 'PitLord free reward');
      if (!awards.length) fail(CODE_STATE, 'PitLord free reward configuration is missing');
      const result = grantResources(model, awards, resourceTables(), { codec });
      state.freeAwardDay = day;
      state.freeAwardAt = nowSec;
      writeState(db, model.state.roleId, state, nowMs);
      log({ event: 'pit_lord_free_award_committed', day, awards });
      return { value: { changes: result.changes }, data: codec.pack('pb_res_to_client', { changes: result.changes, is_overflow: false }) };
    });
  }

  function supports(type) { return SUPPORTED.includes(Number(type)); }

  async function execute(type, input) {
    switch (Number(type)) {
      case COMMAND_RANK_AWARD: return rankAward(input, false);
      case COMMAND_HISTORY_RANK: return historyRankList();
      case COMMAND_REISSUE_AWARD: return rankAward(input, true);
      case COMMAND_FREE_AWARD: return freeAward();
      default: fail(CODE_INVALID, 'Unsupported PitLord command');
    }
  }

  return {
    moduleId: PIT_LORD_MODULE_ID,
    supports, execute, recordDamage, recordFightResult, loginPayload, stateFor,
    snapshot, historyRankList, dayIndex, rankGroup, tables
  };
}
