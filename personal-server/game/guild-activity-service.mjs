import { finishGuildTask } from './guild-active.mjs';
import { GameError } from './hero-progression.mjs';
import { expeditionLogin } from './guild-expedition-schedule.mjs';
import { guildDuelSchedule } from './guild-roster-service.mjs';
import { exploreAction, exploreState, prePerson, guildMapData, buildClaims } from './guild-explore-map.mjs';
import { rawBinary } from '../protocol/game-codec.mjs';
import { serverDayNumber } from './activity-calendar.mjs';
import { rawBitBlock } from './bit-block.mjs';
import { grantResources } from './resources.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readGuildRedEnvelopeTables } from '../config/guild-red-envelope-tables.mjs';

// E1 guild activity commands:
//   GuildRedEnvelopeCmd  83101-83108
//   GuildTrialCmd        83401-83411
//   GuildExploreCmd      89301-89328, 893289
//   GuildExploreTrialCmd 89351-89352
//   GuildWarCmd          90001-90016
//   GuildDuelCmd         90701-90707
//   GuildRacingCmd       91201-91209
//
// Depth per family is deliberately uneven and recorded in the block report:
// commands whose reward rows, map nodes or battle configuration live in
// Guild*Table data that is not extracted in this workspace fail closed with an
// explicit business error. Everything else persists real member state in SQLite
// and answers with the shipped protobuf schema.
export const GUILD_ACTIVITY_COMMANDS = Object.freeze({
  redEnvelopeFetch: 83101,
  redEnvelopeSend: 83102,
  redEnvelopeData: 83103,
  redEnvelopeCreate: 83104,
  redEnvelopeShowLog: 83105,
  redEnvelopeThanks: 83106,
  redEnvelopeRank: 83107,
  redEnvelopeFetchJoin: 83108,
  trialHelpInfo: 83401,
  trialHelpLog: 83402,
  trialHelp: 83403,
  trialSetNotice: 83404,
  trialGainPassAward: 83405,
  trialGainBoxAward: 83406,
  trialGainFightLog: 83407,
  trialRevFail: 83408,
  trialSuppress: 83409,
  trialReadHelpLog: 83410,
  trialThankHelp: 83411
});

// Explore, explore trial, war, duel and racing are declared as numeric ranges so
// the router can answer every shipped type without a 79-line literal.
const EXPLORE_TYPES = Object.freeze([
  89301, 89302, 89303, 89304, 89305, 89306, 89307, 89308, 89309, 89310, 89311,
  89312, 89313, 89314, 89315, 89316, 89317, 89318, 89319, 89320, 89321, 89322,
  89323, 89324, 89326, 89327, 89328, 893289
]);
const EXPLORE_TRIAL_TYPES = Object.freeze([89351, 89352]);
const WAR_TYPES = Object.freeze([90001, 90002, 90005, 90006, 90007, 90008, 90009, 90010, 90011, 90012, 90013, 90014, 90015, 90016]);
const DUEL_TYPES = Object.freeze([90701, 90702, 90703, 90704, 90705, 90706, 90707]);
const RACING_TYPES = Object.freeze([91201, 91202, 91203, 91204, 91205, 91206, 91207, 91208, 91209]);

export const GUILD_ACTIVITY_REQUEST_SCHEMAS = Object.freeze({
  83101: 'pb_guild_red_envelope_fetch_req',
  83105: 'pb_guild_red_envelope_show_log_req',
  83406: 'pb_guild_trial_gain_box_tos',
  83409: 'pb_guild_trial_fight_tos',
  83410: 'pb_guild_trial_read_help_log_req',
  89303: 'pb_guild_explore_portal_req',
  89304: 'pb_guild_explore_move_req',
  89307: 'pb_guild_explore_play_game_req',
  89308: 'pb_guild_explore_finish_game_req',
  89309: 'pb_guild_explore_get_game_award_req',
  89311: 'pb_guild_explore_build_award_req',
  90001: 'pb_guild_war_guess_req',
  90007: 'pb_guild_war_fight_req',
  90008: 'pb_guild_war_fight_req',
  90013: 'pb_guild_war_fight_req',
  91203: 'pb_guild_racing_buff_use_req'
});

const CODE_INVALID = 1;
const CODE_UNAVAILABLE = 5;
const GUILD_MODULE_ID = 24;
// ModuleTable row 24047 is project/guild_war. GuildWarMgr.LoginParse consumes
// four binaries in the order below. MainHouseForm calls GetRealTimeMap during
// the guide-to-home transition, so this module must be present even when the
// activity gate is closed.
export const GUILD_RED_ENVELOPE_LOGIN_MODULE_ID = 24037;
export const GUILD_TRIAL_LOGIN_MODULE_ID = 24039;
export const GUILD_RACING_LOGIN_MODULE_ID = 24041;
export const GUILD_WAR_LOGIN_MODULE_ID = 24047;
export const GUILD_EXPLORE_LOGIN_MODULE_ID = 24045;
export const GUILD_EXPLORE_TRIAL_LOGIN_MODULE_ID = 24048;
export const GUILD_VOTE_LOGIN_MODULE_ID = 24053;
export const GUILD_EXPEDITION_LOGIN_MODULE_ID = 24055;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS guild_activity_state (
  guild_id INTEGER NOT NULL,
  role_id INTEGER NOT NULL,
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(guild_id,role_id,scope,key)
);
CREATE TABLE IF NOT EXISTS guild_activity_events (
  event_id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id INTEGER NOT NULL,
  role_id INTEGER NOT NULL,
  scope TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS guild_activity_events_idx
  ON guild_activity_events(guild_id,scope,kind,event_id DESC);
CREATE TABLE IF NOT EXISTS guild_red_envelopes (
  envelope_id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id INTEGER NOT NULL,
  tid INTEGER NOT NULL,
  sender_role_id INTEGER NOT NULL,
  end_time INTEGER NOT NULL,
  extra_hex TEXT NOT NULL DEFAULT '',
  total_gold INTEGER NOT NULL,
  total_num INTEGER NOT NULL,
  claims_json TEXT NOT NULL DEFAULT '[]',
  finished INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS guild_red_envelopes_guild_idx
  ON guild_red_envelopes(guild_id,finished,envelope_id DESC);
`;

function fail(code, message) {
  throw new GameError(code, message);
}

function textOf(value) {
  if (typeof value === 'string') return value;
  if (Buffer.isBuffer(value)) return value.toString('utf8');
  if (value instanceof Uint8Array) return Buffer.from(value).toString('utf8');
  if (value && typeof value === 'object' && value.value instanceof Uint8Array) return Buffer.from(value.value).toString('utf8');
  if (value && typeof value === 'object' && value.value && Array.isArray(value.value.data)) return Buffer.from(value.value.data).toString('utf8');
  if (Array.isArray(value) && value.length && value.every(entry => Number.isInteger(entry) && entry >= 0 && entry <= 0x10ffff)) return String.fromCodePoint(...value);
  return null;
}

function numeric(value, label, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) fail(CODE_INVALID, 'Invalid ' + label);
  return parsed;
}

export function createGuildActivityService({
  store,
  codec,
  serverOpenedAt,
  gameTables = null,
  redEnvelopeTables = readGuildRedEnvelopeTables(),
  now = Date.now,
  logger = () => {}
}) {
  if (!store?.transaction || !store?.inspect) throw new Error('Guild activity store is unavailable');
  const openedAt = serverOpenedAt ?? store.serverOpenedAt;
  const resourceTables = () => gameTables ?? readGameTables();
  const log = event => { try { logger(event); } catch {} };
  store.inspect(db => db.exec(SCHEMA));

  function clockMilliseconds() {
    const value = Number(now());
    if (!Number.isFinite(value) || value < 0) fail(CODE_UNAVAILABLE, 'Guild activity clock is invalid');
    return Math.floor(value);
  }

  const nowSeconds = () => Math.trunc(clockMilliseconds() / 1000);
  const isoNow = () => new Date(clockMilliseconds()).toISOString();
  const today = () => serverDayNumber(openedAt, clockMilliseconds());
  const actorOf = model => String((model.state ?? model).roleId);
  const guildIdOf = model => String((model.state ?? model).guildId ?? '0');

  // The local server has exactly one guild membership; guild activities key their
  // state by that guild id so several members could share a board.
  function guildIdFor(model, db) {
    const direct = guildIdOf(model);
    if (/^[0-9]+$/.test(direct) && BigInt(direct) > 0n) return Number(direct);
    // Module 24 (pb_res_guild_login) is the authority for the current guild.
    const modules = new Map((model.state ?? model).modules?.value ?? []);
    const module = modules.get(GUILD_MODULE_ID);
    if (module) {
      try {
        const login = codec.unpack('pb_res_guild_login', rawBinary(module));
        const guildId = String(login?.guildId ?? '0');
        if (/^[0-9]+$/.test(guildId) && BigInt(guildId) > 0n) return Number(guildId);
      } catch {
        // Fall through to the directory lookup below.
      }
    }
    const row = db.prepare('SELECT guild_id FROM guild_directory ORDER BY guild_id LIMIT 1').get();
    return row ? Number(row.guild_id) : 0;
  }

  function pack(schema, value) {
    try {
      return codec.pack(schema, value);
    } catch (error) {
      log({ event: 'guild_activity_pack_failed', schema, message: error.message });
      return Buffer.alloc(0);
    }
  }

  function getState(db, guildId, roleId, scope, key) {
    const row = db.prepare('SELECT value_json FROM guild_activity_state WHERE guild_id=? AND role_id=? AND scope=? AND key=?')
      .get(guildId, roleId, scope, key);
    if (!row) return null;
    try {
      return JSON.parse(row.value_json);
    } catch {
      return null;
    }
  }

  function setState(db, guildId, roleId, scope, key, value) {
    db.prepare(`INSERT INTO guild_activity_state(guild_id,role_id,scope,key,value_json,updated_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT(guild_id,role_id,scope,key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`)
      .run(guildId, roleId, scope, key, JSON.stringify(value ?? {}), isoNow());
    return value;
  }

  function recordEvent(db, guildId, roleId, scope, kind, payload) {
    db.prepare('INSERT INTO guild_activity_events(guild_id,role_id,scope,kind,payload_json,created_at) VALUES (?,?,?,?,?,?)')
      .run(guildId, roleId, scope, kind, JSON.stringify(payload ?? {}), isoNow());
  }

  function listEvents(db, guildId, scope, kind, limit = 50) {
    return db.prepare('SELECT * FROM guild_activity_events WHERE guild_id=? AND scope=? AND kind=? ORDER BY event_id DESC LIMIT ?')
      .all(guildId, scope, kind, limit);
  }

  const emptyRes = () => ({ changes: [] });
  const DIAMOND_TID = 101500;
  const RED_ENVELOPE_TYPE_BIG = 2;

  function normalizeTidList(input) {
    if (input === null || input === undefined) return [];
    if (typeof input === 'number') return Number.isSafeInteger(input) && input > 0 ? [input] : [];
    if (typeof input === 'string') {
      return [...input].map(ch => ch.charCodeAt(0)).filter(n => Number.isSafeInteger(n) && n > 0);
    }
    if (Buffer.isBuffer(input) || input instanceof Uint8Array) {
      return [...input].filter(n => Number.isSafeInteger(n) && n > 0);
    }
    if (Array.isArray(input)) {
      return input.flatMap(entry => normalizeTidList(entry));
    }
    if (typeof input === 'object') {
      if (Array.isArray(input.value) || typeof input.value === 'string' || typeof input.value === 'number' || Buffer.isBuffer(input.value)) {
        return normalizeTidList(input.value);
      }
      if (input.tid !== undefined) return normalizeTidList(input.tid);
    }
    return [];
  }

  function defaultRedEnvelopeRoleState() {
    return {
      createdTids: [],
      inactive: [],
      createEndTimes: [],
      fetchCount: { count: 0, day: 0, time: 0 },
      fetchGoldCount: { count: 0, day: 0, time: 0 },
      typeFetch: {},
      thanksCount: { count: 0, day: 0, time: 0 },
      fetchJoin: 0,
      bigEnvelopeCount: 0
    };
  }

  function readRedEnvelopeRoleState(db, guildId, roleId) {
    const raw = getState(db, guildId, roleId, 'red_envelope', 'role') ?? {};
    const state = { ...defaultRedEnvelopeRoleState(), ...raw };
    const currentDay = today();
    const nowSec = nowSeconds();
    const normalizeFlush = entry => {
      if (!entry || Number(entry.day ?? 0) !== currentDay) {
        return { count: 0, day: currentDay, time: nowSec };
      }
      return { count: Number(entry.count ?? 0), day: currentDay, time: Number(entry.time ?? nowSec) };
    };
    state.fetchCount = normalizeFlush(state.fetchCount);
    state.fetchGoldCount = normalizeFlush(state.fetchGoldCount);
    state.thanksCount = normalizeFlush(state.thanksCount);
    const normalizedTypeFetch = {};
    for (const [typeKey, entry] of Object.entries(state.typeFetch ?? {})) {
      const next = normalizeFlush(entry);
      if (next.count > 0) normalizedTypeFetch[typeKey] = next;
    }
    state.typeFetch = normalizedTypeFetch;
    state.createdTids = Array.isArray(state.createdTids) ? state.createdTids.map(Number).filter(n => n > 0) : [];
    state.inactive = Array.isArray(state.inactive)
      ? state.inactive.filter(item => Number(item?.tid ?? 0) > 0 && Number(item?.end_time ?? 0) > nowSec)
      : [];
    state.createEndTimes = Array.isArray(state.createEndTimes)
      ? state.createEndTimes.filter(item => Number(item?.tid ?? 0) > 0 && Number(item?.end_time ?? 0) > nowSec)
      : [];
    state.fetchJoin = Number(state.fetchJoin ?? 0) ? 1 : 0;
    state.bigEnvelopeCount = Number(state.bigEnvelopeCount ?? 0);
    return state;
  }

  function roleRedEnvelopePb(state) {
    return {
      fetch_count: { count: Number(state.fetchCount.count ?? 0), flush_time: Number(state.fetchCount.time ?? nowSeconds()) },
      fetch_gold_count: { count: Number(state.fetchGoldCount.count ?? 0), flush_time: Number(state.fetchGoldCount.time ?? nowSeconds()) },
      created_envelope: rawBitBlock(state.createdTids),
      inactive_envelope: state.inactive.map(item => ({
        tid: Number(item.tid),
        end_time: Number(item.end_time),
        extra: item.extra_hex ? Buffer.from(item.extra_hex, 'hex') : Buffer.alloc(0)
      })),
      create_end_times: state.createEndTimes.map(item => ({
        tid: Number(item.tid),
        end_time: Number(item.end_time),
        extra: item.extra_hex ? Buffer.from(item.extra_hex, 'hex') : Buffer.alloc(0)
      })),
      type_fetch_list: Object.entries(state.typeFetch ?? {}).map(([typeKey, entry]) => ({
        type: Number(typeKey),
        count: { count: Number(entry.count ?? 0), flush_time: Number(entry.time ?? nowSeconds()) }
      })),
      thanks_count: { count: Number(state.thanksCount.count ?? 0), flush_time: Number(state.thanksCount.time ?? nowSeconds()) },
      fetch_join: Number(state.fetchJoin ?? 0),
      big_envelope_count: Number(state.bigEnvelopeCount ?? 0)
    };
  }

  function envelopeRowToPb(row) {
    let claims = [];
    try {
      const parsed = JSON.parse(row.claims_json || '[]');
      if (Array.isArray(parsed)) claims = parsed;
    } catch {
      claims = [];
    }
    return {
      id: Number(row.envelope_id),
      tid: Number(row.tid),
      end_time: Number(row.end_time ?? 0),
      sender_role_id: String(row.sender_role_id),
      role_id: claims.map(entry => String(entry.roleId)),
      gold: claims.map(entry => Number(entry.gold ?? 0)),
      extra: row.extra_hex ? Buffer.from(row.extra_hex, 'hex') : Buffer.alloc(0)
    };
  }

  function computeEnvelopeShare(row, cfg, claims) {
    const claimedGold = claims.reduce((sum, entry) => sum + Number(entry.gold ?? 0), 0);
    const remainingGold = Math.max(1, Number(row.total_gold ?? 0) - claimedGold);
    const totalNum = Math.max(1, Number(row.total_num ?? cfg?.num ?? 1));
    const remainingNum = Math.max(1, totalNum - claims.length);
    if (remainingNum <= 1) return remainingGold;
    const guaranteed = Math.max(1, Math.min(Number(cfg?.guaranteed_gold ?? 1), Math.floor(remainingGold / remainingNum)));
    const maxShare = Math.max(guaranteed, remainingGold - (remainingNum - 1));
    const average = Math.max(guaranteed, Math.floor(remainingGold / remainingNum));
    return Math.min(maxShare, average);
  }

  function buildRedEnvelopeLoginPayload(db, model) {
    const guildId = model ? guildIdFor(model, db) : 0;
    const actor = model ? Number(actorOf(model)) : 0;
    const roleState = actor > 0 ? readRedEnvelopeRoleState(db, guildId, actor) : defaultRedEnvelopeRoleState();
    const activeRows = guildId > 0
      ? db.prepare('SELECT * FROM guild_red_envelopes WHERE guild_id=? AND finished=0 ORDER BY envelope_id DESC LIMIT 100').all(guildId)
      : [];
    return codec.pack('pb_client_red_envelope_login', {
      info: roleRedEnvelopePb(roleState),
      active_red_envelopes: activeRows.map(envelopeRowToPb),
      chat_list: { chat_list: [] }
    });
  }

  function redEnvelope(model, db, command, input) {
    const guildId = guildIdFor(model, db);
    const actor = Number(actorOf(model));
    const constRow = redEnvelopeTables.constRow;
    const nowSec = nowSeconds();
    switch (command) {
      case 83104: {
        const tids = [...new Set(normalizeTidList(input))];
        if (!tids.length) fail(CODE_INVALID, 'Red envelope tid list is empty');
        const state = readRedEnvelopeRoleState(db, guildId, actor);
        const createdSet = new Set(state.createdTids);
        const createdNow = [];
        for (const tid of tids) {
          const cfg = redEnvelopeTables.envelopes.get(tid);
          if (!cfg) fail(CODE_INVALID, `Unknown red envelope tid ${tid}`);
          if (createdSet.has(tid)) continue;
          createdSet.add(tid);
          const rawExpire = Number(cfg.expire ?? 0);
          const ttl = rawExpire > 0
            ? (rawExpire <= 365 ? rawExpire * 86400 : rawExpire)
            : Number(constRow.inactive_resident ?? 172800);
          const endTime = nowSec + ttl;
          state.inactive.push({ tid, end_time: endTime, extra_hex: '' });
          if (Number(cfg.expire ?? 0) > 0) {
            state.createEndTimes.push({ tid, end_time: endTime, extra_hex: '' });
          }
          createdNow.push(tid);
        }
        state.createdTids = [...createdSet].sort((a, b) => a - b);
        setState(db, guildId, actor, 'red_envelope', 'role', state);
        if (createdNow.length) {
          recordEvent(db, guildId, actor, 'red_envelope', 'create', { tids: createdNow });
        }
        const info = roleRedEnvelopePb(state);
        return { data: pack('pb_role_guild_red_envelope', info), value: { guildId, created: createdNow, totalCreated: state.createdTids.length } };
      }
      case 83102: {
        if (guildId <= 0) fail(CODE_INVALID, 'Join a guild before sending red envelopes');
        const tids = normalizeTidList(input);
        if (!tids.length) fail(CODE_INVALID, 'Invalid red envelope tid');
        const tid = tids[0];
        const cfg = redEnvelopeTables.envelopes.get(tid);
        if (!cfg) fail(CODE_INVALID, `Unknown red envelope tid ${tid}`);
        const state = readRedEnvelopeRoleState(db, guildId, actor);
        const idx = state.inactive.findIndex(item => Number(item.tid) === tid);
        if (idx === -1) fail(CODE_INVALID, `Red envelope ${tid} is not available to send`);
        const [removed] = state.inactive.splice(idx, 1);
        const totalGold = Math.max(1, Number(cfg.total_gold ?? 100));
        const totalNum = Math.max(1, Number(cfg.num ?? 10));
        const endTime = nowSec + Number(constRow.inactive_resident ?? 172800);
        const createdAt = isoNow();
        const extraHex = String(removed.extra_hex ?? '');
        const inserted = db.prepare(`INSERT INTO guild_red_envelopes(guild_id,tid,sender_role_id,end_time,extra_hex,total_gold,total_num,claims_json,finished,created_at)
          VALUES (?,?,?,?,?,?,?,'[]',0,?)`)
          .run(guildId, tid, actor, endTime, extraHex, totalGold, totalNum, createdAt);
        const envelopeId = Number(inserted.lastInsertRowid);
        const insertedRow = {
          envelope_id: envelopeId,
          guild_id: guildId,
          tid,
          sender_role_id: actor,
          end_time: endTime,
          extra_hex: extraHex,
          total_gold: totalGold,
          total_num: totalNum,
          claims_json: '[]',
          finished: 0,
          created_at: createdAt
        };
        const activeCount = Number(
          db.prepare('SELECT COUNT(*) AS cnt FROM guild_red_envelopes WHERE guild_id=? AND finished=0').get(guildId)?.cnt ?? 1
        );
        setState(db, guildId, actor, 'red_envelope', 'role', state);
        recordEvent(db, guildId, actor, 'red_envelope', 'send', { id: envelopeId, tid, totalGold, day: today() });
        const pushes = [{
          type: 5180,
          data: pack('pb_guild_red_envelope_add_sync', {
            envelope: envelopeRowToPb(insertedRow),
            count: activeCount
          })
        }];
        pushes.push(...finishGuildTask(db, codec, actor, nowSec, 4));
        return { data: Buffer.alloc(0), pushes, value: { guildId, id: envelopeId, tid, totalGold, totalNum } };
      }
      case 83101: {
        if (guildId <= 0) fail(CODE_INVALID, 'Join a guild before claiming red envelopes');
        const envelopeId = numeric(input?.id, 'red envelope id', { min: 1 });
        const row = db.prepare('SELECT * FROM guild_red_envelopes WHERE envelope_id=? AND guild_id=?').get(envelopeId, guildId);
        if (!row) fail(CODE_INVALID, `Red envelope ${envelopeId} not found`);
        const cfg = redEnvelopeTables.envelopes.get(Number(row.tid));
        if (!cfg) fail(CODE_UNAVAILABLE, `Red envelope configuration missing for tid ${row.tid}`);
        let claims = [];
        try {
          const parsed = JSON.parse(row.claims_json || '[]');
          if (Array.isArray(parsed)) claims = parsed;
        } catch {
          claims = [];
        }
        if (Number(row.finished) || claims.length >= Number(row.total_num)) {
          fail(305, 'Red envelope is already finished');
        }
        if (claims.some(entry => String(entry.roleId) === String(actor))) {
          fail(310, 'Red envelope already claimed');
        }
        const state = readRedEnvelopeRoleState(db, guildId, actor);
        const dailyLimit = Number(constRow.receive_count ?? 50);
        if (dailyLimit > 0 && state.fetchCount.count >= dailyLimit) {
          fail(305, 'Daily red envelope receive limit reached');
        }
        const envType = Number(cfg.red_envelope_type ?? 1);
        const typeCfg = redEnvelopeTables.types.get(envType);
        const typeDayLimit = Number(typeCfg?.day_limit ?? 0);
        const currentTypeEntry = state.typeFetch[String(envType)] ?? { count: 0, day: today(), time: nowSec };
        if (typeDayLimit > 0 && currentTypeEntry.count >= typeDayLimit) {
          fail(305, 'Daily red envelope type limit reached');
        }
        const gold = computeEnvelopeShare(row, cfg, claims);
        const granted = grantResources(model, [[DIAMOND_TID, gold]], resourceTables(), { codec });
        claims.push({ roleId: String(actor), gold });
        const finished = claims.length >= Number(row.total_num) ? 1 : 0;
        const endTime = finished ? nowSec : Number(row.end_time);
        db.prepare('UPDATE guild_red_envelopes SET claims_json=?,finished=?,end_time=? WHERE envelope_id=?')
          .run(JSON.stringify(claims), finished, endTime, envelopeId);
        state.fetchCount = { count: state.fetchCount.count + 1, day: today(), time: nowSec };
        state.fetchGoldCount = { count: state.fetchGoldCount.count + gold, day: today(), time: nowSec };
        if (typeDayLimit > 0) {
          state.typeFetch[String(envType)] = { count: currentTypeEntry.count + 1, day: today(), time: nowSec };
        }
        if (envType === RED_ENVELOPE_TYPE_BIG) {
          state.bigEnvelopeCount += 1;
        }
        setState(db, guildId, actor, 'red_envelope', 'role', state);
        recordEvent(db, guildId, actor, 'red_envelope', 'fetch', { id: envelopeId, tid: Number(row.tid), gold });
        const updatedRow = { ...row, claims_json: JSON.stringify(claims), finished, end_time: endTime };
        const updatedPb = envelopeRowToPb(updatedRow);
        const rsp = {
          envelope: updatedPb,
          res_changes: { changes: granted.changes, is_overflow: false },
          fetch_gold_count: { count: state.fetchGoldCount.count, flush_time: Number(state.fetchGoldCount.time) }
        };
        const pushes = [];
        if (finished) {
          pushes.push({ type: 5181, data: pack('pb_guild_red_envelope_info', updatedPb) });
        }
        if (envType === RED_ENVELOPE_TYPE_BIG) {
          pushes.push({
            type: 5185,
            data: pack('pb_guild_red_envelope_fetch_sync', { id: envelopeId, role_id: String(actor) })
          });
        }
        pushes.push(...finishGuildTask(db, codec, actor, nowSec, 4));
        return { data: pack('pb_guild_red_envelope_fetch_rsp', rsp), pushes, value: { guildId, id: envelopeId, tid: Number(row.tid), gold, finished: Boolean(finished) } };
      }
      case 83103: {
        const stateRows = guildId > 0
          ? db.prepare("SELECT role_id, value_json FROM guild_activity_state WHERE guild_id=? AND scope='red_envelope' AND key='role'").all(guildId)
          : [];
        const inactiveEnvelope = [];
        for (const item of stateRows) {
          let parsed = null;
          try { parsed = JSON.parse(item.value_json); } catch { parsed = null; }
          const pending = Array.isArray(parsed?.inactive)
            ? parsed.inactive.filter(e => Number(e?.tid ?? 0) > 0 && Number(e?.end_time ?? 0) > nowSec)
            : [];
          if (pending.length) {
            inactiveEnvelope.push({
              role_id: String(item.role_id),
              envelope: pending.map(e => ({
                tid: Number(e.tid),
                end_time: Number(e.end_time),
                extra: e.extra_hex ? Buffer.from(e.extra_hex, 'hex') : Buffer.alloc(0)
              }))
            });
          }
        }
        const fetchedRows = guildId > 0
          ? db.prepare('SELECT * FROM guild_red_envelopes WHERE guild_id=? AND finished=1 ORDER BY envelope_id DESC LIMIT 50').all(guildId)
          : [];
        return {
          data: pack('pb_guild_red_envelope_get_data_rsp', {
            inactive_envelope: inactiveEnvelope,
            fetched_red_envelopes: fetchedRows.map(envelopeRowToPb)
          }),
          value: { guildId, inactiveRoles: inactiveEnvelope.length, envelopes: fetchedRows.length }
        };
      }
      case 83107: {
        const rows = db.prepare(`SELECT sender_role_id AS role_id, SUM(total_gold) AS total_gold, COUNT(*) AS cnt
          FROM guild_red_envelopes WHERE guild_id=? GROUP BY sender_role_id ORDER BY total_gold DESC, role_id ASC LIMIT 100`).all(guildId);
        const rankList = rows.map(row => ({
          role_id: String(row.role_id),
          rank_val: Number(row.total_gold ?? 0),
          day_gold: String(row.total_gold ?? 0),
          flush_stamp: String(nowSec),
          last_day_gold: '0'
        }));
        return { data: pack('pb_guild_red_envelope_rank_list', { rank_list: rankList }), value: { guildId, ranks: rankList.length } };
      }
      case 83106: {
        const id = numeric(input?.id ?? (Array.isArray(input) ? input[0] : input), 'red envelope id', { min: 1 });
        const state = readRedEnvelopeRoleState(db, guildId, actor);
        const maxThanks = Number(constRow.day_thanks_count ?? 100);
        let changes = [];
        if (state.thanksCount.count < maxThanks) {
          const awards = Array.isArray(constRow.thanks_award) ? constRow.thanks_award : [];
          if (awards.length) {
            const granted = grantResources(model, awards, resourceTables(), { codec });
            changes = granted.changes;
          }
          state.thanksCount = { count: state.thanksCount.count + 1, day: today(), time: nowSec };
          setState(db, guildId, actor, 'red_envelope', 'role', state);
        }
        recordEvent(db, guildId, actor, 'red_envelope', 'thanks', { id });
        return { data: pack('pb_res_to_client', { changes, is_overflow: false }), value: { guildId, id, thanks: true, changes: changes.length } };
      }
      case 83108: {
        const state = readRedEnvelopeRoleState(db, guildId, actor);
        state.fetchJoin = 1;
        setState(db, guildId, actor, 'red_envelope', 'role', state);
        recordEvent(db, guildId, actor, 'red_envelope', 'fetch_join', {});
        return { data: pack('pb_res_to_client', emptyRes()), value: { guildId, fetchJoin: 1 } };
      }
      default:
        fail(CODE_UNAVAILABLE, 'Guild activity command is not implemented');
    }
  }

  function trial(model, db, command, input) {
    const guildId = guildIdFor(model, db);
    const actor = Number(actorOf(model));
    switch (command) {
      case 83401:
        return { data: pack('pb_guild_trial_help_info', { help_list: [] }), value: { guildId, help: 0 } };
      case 83402: {
        const rows = listEvents(db, guildId, 'trial', 'help');
        return {
          data: pack('pb_guild_trial_help_log_toc', {
            log_list: rows.map(row => {
              const payload = JSON.parse(row.payload_json);
              return {
                role_id: Number(payload.role_id ?? 0),
                time: Number(payload.time ?? 0),
                times: Number(payload.times ?? 1),
                type: Number(payload.type ?? 0),
                read: Boolean(payload.read),
                thank: Boolean(payload.thank)
              };
            })
          }),
          value: { guildId, logs: rows.length }
        };
      }
      case 83403: {
        const type = numeric(input?.type ?? (Array.isArray(input) ? input[0] : 0) ?? 0, 'trial help type', { min: 0, max: 99 });
        const monTid = numeric(input?.mon_tid ?? (Array.isArray(input) ? input[1] : 0) ?? 0, 'trial monster tid', { min: 0 });
        recordEvent(db, guildId, actor, 'trial', 'help', { role_id: actor, type, times: 1, mon_tid: monTid, read: false, thank: false, time: nowSeconds() });
        return { data: pack('pb_guild_trial_help_toc', { exception: false, res: emptyRes() }), value: { guildId, type, monTid } };
      }
      case 83404: {
        const notice = (textOf(input) ?? '').trim();
        if (notice.length > 120) fail(CODE_INVALID, 'Trial notice is too long');
        setState(db, guildId, actor, 'trial', 'notice', { notice, time: nowSeconds() });
        return { data: Buffer.alloc(0), value: { guildId, noticeLength: notice.length } };
      }
      case 83407: {
        recordEvent(db, guildId, actor, 'trial', 'fight_log', {});
        return { data: Buffer.alloc(0), value: { guildId } };
      }
      case 83408: {
        const current = getState(db, guildId, actor, 'trial', 'rev_fail') ?? { count: 0 };
        const next = { count: Number(current.count ?? 0) + 1, time: nowSeconds() };
        setState(db, guildId, actor, 'trial', 'rev_fail', next);
        return { data: pack('pb_guild_trial_rev_fail_toc', {}), value: { guildId, count: next.count } };
      }
      case 83410: {
        const type = numeric(input?.type ?? 0, 'help log type', { min: 0, max: 99 });
        const roleId = numeric(input?.role_id ?? 0, 'help log role id', { min: 0 });
        setState(db, guildId, actor, 'trial', 'help_read', { type, role_id: roleId, time: nowSeconds() });
        return { data: pack('pb_guild_trial_read_help_log_rsp', { help_log_list: [] }), value: { guildId, type, roleId } };
      }
      case 83411: {
        recordEvent(db, guildId, actor, 'trial', 'thank_help', {});
        return { data: Buffer.alloc(0), value: { guildId } };
      }
      default:
        fail(CODE_UNAVAILABLE, 'Guild activity command is not implemented');
    }
  }

  function explore(model, db, command, input) {
    if ([89302, 89303, 89304, 89311, 89317, 89319, 89320, 89321, 89322].includes(command)) {
      const result = exploreAction(model, db, codec, command, input, clockMilliseconds(), resourceTables, today());
      if (command === 89302 || command === 89319) {
        result.pushes.push(...finishGuildTask(db, codec, model.state.roleId, nowSeconds(), 6));
      }
      return result;
    }
    const guildId = guildIdFor(model, db);
    const actor = Number(actorOf(model));
    switch (command) {
      case 89305:
      case 89318:
        return { data: pack('pb_guild_explore_task_back', { res: emptyRes() }), value: { guildId, kind: command === 89305 ? 'task' : 'guide_task' } };
      case 89306: {
        const wish = getState(db, guildId, actor, 'explore', 'wish') ?? { round: 0 };
        const round = Number(wish.round ?? 0) + 1;
        setState(db, guildId, actor, 'explore', 'wish', { round, day: today() });
        return { data: pack('pb_guild_explore_wish_back', { round, res: emptyRes() }), value: { guildId, round } };
      }
      case 89310: {
        recordEvent(db, guildId, actor, 'explore', 'camp', { camp: numeric(Array.isArray(input) ? input[0] : (input?.camp ?? 0), 'camp', { min: 0, max: 99 }) });
        return { data: pack('pb_res_to_client', emptyRes()), value: { guildId } };
      }
      case 89315: {
        const rows = listEvents(db, guildId, 'explore', 'camp', 200);
        const counts = new Map();
        for (const row of rows) {
          const camp = Number(JSON.parse(row.payload_json).camp ?? 0);
          counts.set(camp, (counts.get(camp) ?? 0) + 1);
        }
        return {
          data: pack('pb_guild_explore_camp_stat', { event_stat_list: [...counts].map(([key, value]) => ({ key, value })) }),
          value: { guildId, camps: counts.size }
        };
      }
      case 89323: {
        recordEvent(db, guildId, actor, 'explore', 'person_task', {});
        return { data: pack('pb_res_to_client', emptyRes()), value: { guildId } };
      }
      case 89326:
        return {
          data: pack('pb_guild_explore_guild', {
            explore_exp: '0', wish_item_count: '0', wish_item_fetch_role: [], build_list: [],
            unlock_list: [], event_stat_list: [], wish_item_touch_list: [], join_item_count: 0
          }),
          value: { guildId }
        };
      case 893289:
        return { data: pack('pb_guild_explore_get_boss_box_back', { box_list: [], res: emptyRes() }), value: { guildId, boxes: 0 } };
      default:
        fail(CODE_UNAVAILABLE, 'Guild activity command is not implemented');
    }
  }

  function exploreTrial(model, db, command) {
    const guildId = guildIdFor(model, db);
    if (command === 89352) {
      return { data: pack('pb_guild_explore_trial_member_back', { member_list: [] }), value: { guildId, members: 0 } };
    }
    fail(CODE_UNAVAILABLE, 'Guild activity command is not implemented');
  }

  function guildWar(model, db, command, input) {
    const guildId = guildIdFor(model, db);
    const actor = Number(actorOf(model));
    switch (command) {
      case 90001: {
        const tid = numeric(input?.tid, 'guess tid', { min: 1 });
        const obj = numeric(input?.support_obj_id ?? 0, 'guess target', { min: 0 });
        const area = numeric(input?.area_idx ?? 0, 'guess area', { min: 0, max: 255 });
        setState(db, guildId, actor, 'war', 'guess', { tid, support_obj_id: String(obj), area_idx: area, time: nowSeconds() });
        const pushes = finishGuildTask(db, codec, actor, nowSeconds(), 11);
        return { pushes, data: pack('pb_guild_war_guess', { tid, select_list: [{ key: String(obj), value: String(area) }] }), value: { guildId, tid, obj } };
      }
      case 90005: {
        const loc = numeric(Array.isArray(input) ? input[0] : input, 'gather location', { min: 0 });
        setState(db, guildId, actor, 'war', 'gather_loc', { loc, time: nowSeconds() });
        return { data: Buffer.alloc(0), value: { guildId, loc } };
      }
      case 90006: {
        const roleId = numeric(Array.isArray(input) ? input[0] : input, 'gather role id', { min: 1 });
        setState(db, guildId, actor, 'war', 'gather_role', { role_id: roleId, time: nowSeconds() });
        return { data: Buffer.alloc(0), value: { guildId, roleId } };
      }
      case 90009:
        return { data: pack('pb_guild_war_entry', { area_list: [], refresh_time: '0', cur_phase: 0, stage: 0, calc_power_time: '0', start_time: '0' }), value: { guildId, areas: 0 } };
      case 90010: {
        const guess = getState(db, guildId, actor, 'war', 'guess');
        if (!guess) return { data: pack('pb_guild_war_guess', { select_list: [] }), value: { guildId, guessed: false } };
        return {
          data: pack('pb_guild_war_guess', {
            tid: Number(guess.tid ?? 0),
            select_list: [{ key: String(guess.support_obj_id ?? '0'), value: String(guess.area_idx ?? 0) }]
          }),
          value: { guildId, guessed: true }
        };
      }
      case 90012:
        return { data: pack('pb_guild_war_person', { guess_list: [], stat_list: [], add_stat_list: [], is_receive_rank: false, have_operate: false }), value: { guildId } };
      case 90014: {
        setState(db, guildId, actor, 'war', 'host', { role_id: actor, time: nowSeconds() });
        recordEvent(db, guildId, actor, 'war', 'host', { role_id: actor });
        return { data: Buffer.alloc(0), value: { guildId, host: actor } };
      }
      case 90015: {
        db.prepare("DELETE FROM guild_activity_state WHERE guild_id=? AND role_id=? AND scope='war' AND key='host'").run(guildId, actor);
        return { data: Buffer.alloc(0), value: { guildId, host: 0 } };
      }
      case 90016: {
        recordEvent(db, guildId, actor, 'war', 'share', {});
        return { data: Buffer.alloc(0), value: { guildId } };
      }
      default:
        fail(CODE_UNAVAILABLE, 'Guild activity command is not implemented');
    }
  }

  function duelMembersForGuild(db, guildId, fallbackMemberList = []) {
    const ids = [];
    for (const m of fallbackMemberList) {
      const id = Number(m?.role_id ?? m);
      if (Number.isSafeInteger(id) && id > 0 && !ids.includes(id)) ids.push(id);
    }
    if (!ids.length && db) {
      try {
        const dir = db.prepare('SELECT leader_role_id FROM guild_directory WHERE guild_id=?').get(Number(guildId));
        if (dir?.leader_role_id) {
          const modRow = db.prepare('SELECT payload_json FROM login_modules WHERE role_id=? AND module_id=24').get(Number(dir.leader_role_id));
          if (modRow?.payload_json) {
            const login = codec.unpack('pb_res_guild_login', rawBinary(JSON.parse(modRow.payload_json)));
            for (const m of login?.guild?.member_list ?? []) {
              const id = Number(m?.role_id ?? 0);
              if (Number.isSafeInteger(id) && id > 0 && !ids.includes(id)) ids.push(id);
            }
          }
          if (!ids.length) ids.push(Number(dir.leader_role_id));
        }
      } catch {}
    }
    return ids.map((roleId, idx) => ({
      id: String(roleId),
      cur_hp: 100,
      sur_atk_n: 2,
      is_elite: idx === 0,
      add_score: 0,
      atk_team_list: [],
      def_team_list: []
    }));
  }

  function buildGuildDuelState(db, model, guildId) {
    const sec = nowSeconds();
    const sched = guildDuelSchedule(sec);
    let ownMembersRaw = [];
    try {
      const mod = new Map(model?.state?.modules?.value ?? []).get(24);
      if (mod) {
        const login = codec.unpack('pb_res_guild_login', rawBinary(mod));
        ownMembersRaw = login?.guild?.member_list ?? [];
      }
    } catch {}
    const ownEntries = duelMembersForGuild(db, guildId, ownMembersRaw);
    if (!ownEntries.length && model?.state?.roleId) {
      ownEntries.push({
        id: String(model.state.roleId), cur_hp: 100, sur_atk_n: 2, is_elite: true,
        add_score: 0, atk_team_list: [], def_team_list: []
      });
    }
    let opponentGuildId = 0;
    try {
      const opp = db?.prepare('SELECT guild_id FROM guild_directory WHERE guild_id<>? ORDER BY guild_id LIMIT 1').get(Number(guildId));
      if (opp?.guild_id) opponentGuildId = Number(opp.guild_id);
    } catch {}
    const oppEntries = opponentGuildId > 0 ? duelMembersForGuild(db, opponentGuildId) : [];
    const rolePower = Number(model?.state?.rolePower?.power ?? 0) || 100000;
    const duelGuild = {
      cur_score: 1000,
      cur_power: String(rolePower * Math.max(1, ownEntries.length)),
      fight_score: 0,
      entry_member_list: ownEntries,
      opponent_guild: String(opponentGuildId),
      is_win: false,
      max_score: 1000,
      season_settle_day: sched.dayIdx,
      zone_id: 1,
      last_zone_id: 1,
      last_rank: 1
    };
    const opponentDuelGuild = opponentGuildId > 0 ? {
      cur_score: 1000,
      cur_power: String(rolePower * Math.max(1, oppEntries.length)),
      fight_score: 0,
      entry_member_list: oppEntries,
      opponent_guild: String(guildId),
      is_win: false,
      max_score: 1000,
      season_settle_day: sched.dayIdx,
      zone_id: 1,
      last_zone_id: 1,
      last_rank: 2
    } : null;
    const duelServer = {
      last_open_day: sched.dayIdx,
      cur_stage: sched.curStage,
      next_stage_time: String(sched.nextStageTime),
      round: sched.round,
      is_cross: false,
      season_settle_time: String(sched.seasonSettleTime),
      server_stage: 1,
      version_change_time: 0,
      season_version: 1,
      determine_eligibility: 1,
      is_peak: false,
      regroup_n: 0,
      divine_flag: 0
    };
    const duelPerson = {
      role_id: String(model?.state?.roleId ?? 0),
      gain_score: 0,
      win_id_list: [],
      atk_win_n: 0,
      def_win_n: 0,
      win_total_power: '0',
      power: String(rolePower),
      level_award: Buffer.alloc(0),
      receive_award_round: 0
    };
    return { duelServer, duelGuild, opponentDuelGuild, duelPerson, opponentGuildId };
  }

  function guildDuel(model, db, command) {
    const guildId = guildIdFor(model, db);
    switch (command) {
      case 90701: {
        const { duelGuild, opponentDuelGuild, opponentGuildId } = buildGuildDuelState(db, model, guildId);
        return {
          data: pack('pb_guild_duel_match_data_back', {
            duel_guild: duelGuild,
            ...(opponentDuelGuild ? { opponent_duel_guild: opponentDuelGuild } : {})
          }),
          value: { guildId, matched: opponentGuildId > 0, opponentGuildId }
        };
      }
      case 90705:
        return { data: pack('pb_guild_duel_report_back', { report_list: [] }), value: { guildId, reports: 0 } };
      case 90706:
        return { data: pack('pb_guild_duel_guild_record', { acc_win_n: 0, max_win_streak_n: 0, win_streak_n: 0, acc_entry_n: 0, report_list: [] }), value: { guildId } };
      case 90707:
        return { data: pack('pb_guild_duel_zone_back_list', { list: [] }), value: { guildId, zones: 0 } };
      default:
        fail(CODE_UNAVAILABLE, 'Guild activity command is not implemented');
    }
  }

  function guildRacing(model, db, command, input) {
    const guildId = guildIdFor(model, db);
    const actor = Number(actorOf(model));
    const state = getState(db, guildId, actor, 'racing', 'role') ?? {
      attend_time: '0', support_times: 0, vote_buff_tid: 0, vote_event_tid: 0, day: today()
    };
    const roleInfo = () => ({
      attend_time: String(state.attend_time ?? '0'),
      support_times: Number(state.support_times ?? 0),
      vote_buff_tid: Number(state.vote_buff_tid ?? 0),
      vote_event_tid: Number(state.vote_event_tid ?? 0),
      power: '0'
    });
    switch (command) {
      case 91201: {
        state.attend_time = String(nowSeconds());
        state.day = today();
        setState(db, guildId, actor, 'racing', 'role', state);
        recordEvent(db, guildId, actor, 'racing', 'attend', { role_id: actor });
        const pushes = finishGuildTask(db, codec, actor, nowSeconds(), 3);
        return { pushes, data: pack('pb_guild_racing_attend_back', { role_info: roleInfo(), res: emptyRes() }), value: { guildId, attend_time: state.attend_time } };
      }
      case 91202: {
        state.support_times = Number(state.support_times ?? 0) + 1;
        setState(db, guildId, actor, 'racing', 'role', state);
        return { data: pack('pb_guild_racing_support', { role_info: roleInfo(), res: emptyRes() }), value: { guildId, support_times: state.support_times } };
      }
      case 91204: {
        const buffTid = numeric(Array.isArray(input) ? input[0] : (input?.buff_tid ?? 0), 'vote buff tid', { min: 0 });
        const eventTid = numeric(Array.isArray(input) ? input[1] : (input?.event_tid ?? 0) ?? 0, 'vote event tid', { min: 0 });
        state.vote_buff_tid = buffTid;
        state.vote_event_tid = eventTid;
        setState(db, guildId, actor, 'racing', 'role', state);
        return { data: pack('pb_guild_racing_r', roleInfo()), value: { guildId, buffTid, eventTid } };
      }
      case 91205:
        return { data: pack('pb_guild_racing_role_info_list', { role_list: [] }), value: { guildId, roles: 0 } };
      case 91207:
        return { data: pack('pb_guild_racing_score', { score_list: [], expire_time: '0', is_cross: false }), value: { guildId, scores: 0 } };
      default:
        fail(CODE_UNAVAILABLE, 'Guild activity command is not implemented');
    }
  }

  // Reward, map-node, buff and battle commands need Guild*Table rows that are not
  // extracted in this workspace. They answer with an explicit business error and
  // are listed as gaps in agent/workflow/gameplay-completion/BLOCK-E1.
  const GAPS = new Map([
    [83105, 'pb_guild_red_envelope_fetch_log schema is absent from the shipped protobuf assets'],
    [83405, 'GuildTrialTable pass award rows are not extracted'],
    [83406, 'GuildTrialTable box award rows are not extracted'],
    [83409, 'GuildTrialTable monster battle configuration is not extracted'],
    [89301, 'No shared chest placement or claim record for this node'],
    [89307, 'GuildExploreTable minigame configuration is not extracted'],
    [89308, 'GuildExploreTable minigame configuration is not extracted'],
    [89309, 'GuildExploreTable minigame award rows are not extracted'],
    [89312, 'GuildExploreTable boss configuration is not extracted'],
    [89313, 'GuildExploreTable handbook rows are not extracted'],
    [89314, 'GuildExploreTable handbook award rows are not extracted'],
    [89316, 'GuildExploreTable shop goods are not extracted'],
    [89324, 'GuildExploreTable boss box rows are not extracted'],
    [89327, 'GuildExploreTable boss instance configuration is not extracted'],
    [89328, 'GuildExploreTable boss sweep rules are not extracted'],
    [89351, 'GuildExploreTrialTable award rows are not extracted'],
    [90002, 'GuildWarTable guess award rows are not extracted'],
    [90007, 'GuildWarTable battle configuration is not extracted'],
    [90008, 'GuildWarTable battle configuration is not extracted'],
    [90011, 'GuildWarTable rank award rows are not extracted'],
    [90013, 'GuildWarTable monster battle configuration is not extracted'],
    [90702, 'GuildDuelTable round award rows are not extracted'],
    [90703, 'GuildDuelTable level award rows are not extracted'],
    [90704, 'GuildDuelTable battle configuration is not extracted'],
    [91203, 'GuildRacingTable buff rows are not extracted'],
    [91206, 'GuildRacingTable award rows are not extracted'],
    [91208, 'GuildRacingTable buff award rows are not extracted'],
    [91209, 'GuildRacingTable score award rows are not extracted']
  ]);

  const SUPPORTED = new Set([
    ...Object.values(GUILD_ACTIVITY_COMMANDS),
    ...EXPLORE_TYPES, ...EXPLORE_TRIAL_TYPES, ...WAR_TYPES, ...DUEL_TYPES, ...RACING_TYPES
  ]);

  function guildWarLoginPayloads() {
    return [
      codec.pack('pb_guild_war_entry', {
        area_list: [],
        refresh_time: '1',
        cur_phase: 0,
        stage: 0,
        calc_power_time: '2147483647',
        start_time: '1'
      }),
      codec.pack('pb_guild_war_data', { war_list: [{ area_idx: 0, is_over: true }] }),
      codec.pack('pb_guild_war_record', { settle_list: [{ phase: 0, activity_time: 1 }] }),
      codec.pack('pb_guild_war_person', {
        guess_list: [],
        stat_list: [],
        add_stat_list: [],
        is_receive_rank: false,
        have_operate: false,
        guess_area: 1
      })
    ];
  }

  // These four module managers run LoginFinish red-dot checks even while their
  // activities are closed. Each receives a decoded neutral object instead of
  // a zero-byte protobuf, which the client treats as nil.
  async function guildLoginModulePayloads() {
    const role = store.state().roleId;
    const mapState = store.inspect(db => exploreState(db, role, clockMilliseconds()));
    // These fields are decoded by Core.BitBlock.New(rawBytes), not by the ETF
    // codec. A zero-length protobuf bytes field is omitted and becomes nil in
    // the client, while an ETF-wrapped buffer is interpreted as an invalid bit
    // block. One zero byte is the canonical non-nil empty BitBlock.
    const emptyTaskBits = Buffer.alloc(1);
    const loginState = store.state();
    const guildModule = new Map(loginState.modules.value).get(24);
    const guildId = guildModule ? Number(codec.unpack('pb_res_guild_login', rawBinary(guildModule)).guildId ?? 0) : 0;
    const exploreGuild = codec.pack('pb_guild_explore_guild', store.inspect(db => guildMapData(db, guildId)));
    const explorePerson = codec.pack('pb_guild_explore_person', {
      portal_list: mapState.unlocked,
      build_list: buildClaims(mapState),
      wolf_count: mapState.wolfCount,
      map_person: { refresh_sec: '1' },
      task_data: {
        person_task: emptyTaskBits,
        ref_guild_day_time: '1',
        guild_glory_task: emptyTaskBits,
        person_glory_task: emptyTaskBits,
        guide_task: emptyTaskBits
      }
    });
    const explore = codec.pack('pb_guild_explore_login', {
      explore_guild_bin: exploreGuild,
      explore_person_bin: explorePerson,
      explore_game_bin: codec.pack('pb_guild_explore_game_data', { last_touch_time: '1' }),
      explore_shop_bin: codec.pack('pb_guild_explore_shop', { next_reset_time: '1' }),
      explore_pre_person: codec.pack('pb_guild_explore_pre_person', prePerson(mapState))
    });
    const trialRefreshTime = String(nowSeconds());
    let redEnvelopeLogin = null;
    try {
      const model = store.read();
      redEnvelopeLogin = store.inspect(db => buildRedEnvelopeLoginPayload(db, model));
    } catch {
      redEnvelopeLogin = store.inspect(db => buildRedEnvelopeLoginPayload(db, null));
    }
    return new Map([
      // GuildRedEnvelopeMgr.LoginParse(isReconnect, bin) passes arg1 directly
      // to Codec.DecodePB("pb_client_red_envelope_login", bin) (single binary).
      [GUILD_RED_ENVELOPE_LOGIN_MODULE_ID, redEnvelopeLogin],
      // GuildTrialMgr.LoginParse(isReconnect, data) calls RefreshByBinL(data)
      // which decodes data[1..3] as pb_guild_trial_s, pb_guild_trial_g and
      // pb_guild_trial_r. AssistantGuildTrial / AssistantGuildTrialGive read
      // roleData directly without nil-guarding when GuildMgr.IsJoinGuild() is
      // true, and SetAwardRedDot indexes GuildTrialTable.MonGroup(group).
      [GUILD_TRIAL_LOGIN_MODULE_ID, [
        codec.pack('pb_guild_trial_s', {
          cycle_th: 1,
          refresh_time: trialRefreshTime,
          mon: { camp: 1, group_tid_list: [1] }
        }),
        codec.pack('pb_guild_trial_g', {
          play_level: 1,
          last_cycle_play_level: 0,
          mon_group: { group: 1, mon_list: [] },
          box_lv_list: [],
          score: '0',
          notice: '',
          report_list: []
        }),
        codec.pack('pb_guild_trial_r', {
          refresh_time: trialRefreshTime,
          fight_times: 0,
          helped_list: [],
          help_times: 0,
          level_gain: emptyTaskBits,
          box_list: [],
          score: '0',
          help_log_list: [],
          defeat_mon_list: [],
          cost_free_times: 0
        })
      ]],
      // GuildRacingMgr.LoginParse(isReconnect, bin) decodes arg1 directly as
      // pb_guild_racing_login (single binary).
      [GUILD_RACING_LOGIN_MODULE_ID, codec.pack('pb_guild_racing_login', {
        is_arrive: false,
        award_tid: 0,
        score_mark: false
      })],
      // GuildExploreMgr.LoginParse(isReconnect, bin) passes arg1 directly to
      // Codec.DecodePB("pb_guild_explore_login", bin), NOT bin[1]. Wrapping in
      // an array makes LoginParse fail and leaves GuildExploreMapPreData
      // unfinished (state != 2), causing Dragon Land entry to enter pre-map
      // and black-screen after GuildExploreCutToScene.
      [GUILD_EXPLORE_LOGIN_MODULE_ID, explore],
      // GuildExploreTrialMgr.LoginParse indexes data[1] and data[2].
      [GUILD_EXPLORE_TRIAL_LOGIN_MODULE_ID, [
        codec.pack('pb_guild_explore_trial', { end_time: '1' }),
        codec.pack('pb_guild_explore_trial_person', { atk_info: {}, receive_list: [] })
      ]],
      // GuildVoteMgr.LoginParse indexes data[1].
      [GUILD_VOTE_LOGIN_MODULE_ID, [
        codec.pack('pb_guild_vote_list', { vote_list: [] })
      ]],
      // GuildExpeditionMgr.LoginParse(isReconnect, bin) passes arg1 directly to
      // Codec.DecodePB("pb_guild_expedition_login", bin), NOT bin[1].
      [GUILD_EXPEDITION_LOGIN_MODULE_ID, expeditionLogin(codec, nowSeconds())]
    ]);
  }

  function guildDuelLoginPayloads() {
    let model = null;
    try { model = store.read(); } catch {}
    const loginState = model?.state ?? store.state();
    const guildModule = new Map(loginState.modules.value).get(24);
    const guildId = guildModule ? Number(codec.unpack('pb_res_guild_login', rawBinary(guildModule)).guildId ?? 0) : 0;
    const { duelServer, duelGuild, duelPerson } = store.inspect(db => buildGuildDuelState(db, model, guildId));
    return [
      codec.pack('pb_guild_duel_guild', duelGuild),
      codec.pack('pb_guild_duel_person', duelPerson),
      codec.pack('pb_guild_duel_server', duelServer)
    ];
  }

  return {
    supports: type => SUPPORTED.has(Number(type)),
    requestSchema: type => GUILD_ACTIVITY_REQUEST_SCHEMAS[Number(type)] ?? null,
    gap: type => GAPS.get(Number(type)) ?? null,
    loginPayloads: guildWarLoginPayloads,
    loginModulePayloads: guildLoginModulePayloads,
    guildDuelLoginPayloads,
    execute(type, input) {
      const command = Number(type);
      const gap = GAPS.get(command);
      if (gap) fail(CODE_UNAVAILABLE, 'Guild activity gap: ' + gap);
      return store.transaction((model, db) => {
        if (command >= 83101 && command <= 83108) return redEnvelope(model, db, command, input);
        if (command >= 83401 && command <= 83411) return trial(model, db, command, input);
        if (EXPLORE_TYPES.includes(command)) return explore(model, db, command, input);
        if (EXPLORE_TRIAL_TYPES.includes(command)) return exploreTrial(model, db, command);
        if (WAR_TYPES.includes(command)) return guildWar(model, db, command, input);
        if (DUEL_TYPES.includes(command)) return guildDuel(model, db, command);
        if (RACING_TYPES.includes(command)) return guildRacing(model, db, command, input);
        fail(CODE_UNAVAILABLE, 'Guild activity command is not implemented');
      });
    }
  };
}
