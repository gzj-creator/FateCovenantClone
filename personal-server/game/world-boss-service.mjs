import { GameError } from './hero-progression.mjs';
import { grantResources } from './resources.mjs';
import { recordCountStatistic } from './activity-vitality.mjs';
import { setBit } from './bit-block.mjs';
import { serverDay } from './time.mjs';
import { serializedBinary } from '../protocol/game-codec.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readWorldBossTables } from '../config/world-boss-tables.mjs';

export const WORLD_BOSS_MODULE_ID = 164;
export const WORLD_BOSS_LOGIN_MODULE_ID = WORLD_BOSS_MODULE_ID;
export const WORLD_BOSS_FEATURE_ID = 1224;

// WorldBossCmd.lua: enter/leave/receive/history are EncodeErl (ETF) commands;
// receive_achievement is EncodePB(pb_world_boss_achieve_reward_req).
const COMMAND_ENTER_MAP = 91801;
const COMMAND_LEAVE_MAP = 91802;
const COMMAND_RECEIVE = 91803;
const COMMAND_HISTORY_RANK = 91804;
const COMMAND_ACHIEVEMENT = 91805;
const SUPPORTED = [COMMAND_ENTER_MAP, COMMAND_LEAVE_MAP, COMMAND_RECEIVE, COMMAND_HISTORY_RANK, COMMAND_ACHIEVEMENT];

const CODE_INVALID = 1;
const CODE_STATE = 5;

function fail(code, message) { throw new GameError(code, message); }

function pairs(rows, label = 'World boss reward') {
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
    CREATE TABLE IF NOT EXISTS world_boss_state (
      role_id INTEGER NOT NULL PRIMARY KEY,
      state_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS world_boss_daily (
      day_index INTEGER NOT NULL,
      boss_tid INTEGER NOT NULL,
      role_id INTEGER NOT NULL,
      damage TEXT NOT NULL,
      PRIMARY KEY(day_index,boss_tid,role_id)
    );
    CREATE TABLE IF NOT EXISTS world_boss_kills (
      day_index INTEGER NOT NULL,
      boss_tid INTEGER NOT NULL,
      role_id INTEGER NOT NULL,
      damage TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY(day_index,boss_tid,role_id)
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

function emptyState() {
  return {
    inMap: false,
    received: {},
    receiveBossTid: 0,
    receiveRefDay: '0',
    maxDamage: '0',
    historyMaxDamage: '0',
    atkCount: 0,
    atkTime: '0',
    lastAtkTime: '0',
    periodFightTimes: 0,
    achievements: {}
  };
}

function readState(db, roleId) {
  const row = db.prepare('SELECT state_json FROM world_boss_state WHERE role_id=?').get(roleId);
  if (!row) return emptyState();
  const parsed = JSON.parse(row.state_json);
  if (!parsed || typeof parsed !== 'object') fail(CODE_STATE, 'World boss state is corrupt');
  return { ...emptyState(), ...parsed };
}

function writeState(db, roleId, state, nowMs) {
  db.prepare(`INSERT INTO world_boss_state(role_id,state_json,updated_at) VALUES(?,?,?)
    ON CONFLICT(role_id) DO UPDATE SET state_json=excluded.state_json,updated_at=excluded.updated_at`)
    .run(roleId, JSON.stringify(state), new Date(nowMs).toISOString());
}

export function createWorldBossService({
  store, codec, tables = readWorldBossTables(), gameTables = null, now = Date.now,
  serverOpenedAt = 0, bossTid = 0, logger = () => {}
}) {
  const log = event => { try { logger(event); } catch {} };
  store.inspect(ensureTables);
  const resourceTables = () => gameTables ?? readGameTables();
  const constant = tables.constants.get(1) ?? [...tables.constants.values()][0];
  if (!constant) throw new Error('WorldBoss Const table is empty');

  // WorldBossMgr.GetBossSplitIdx (proto 81): openTime >= boss_cut_time uses
  // open_date[2] (index 1); older realms use open_date[1] (index 0).
  function splitIndex() {
    return Number(serverOpenedAt) >= Number(constant.boss_cut_time ?? 0) ? 1 : 0;
  }

  function dayIndex(nowMs = now()) {
    if (Number(serverOpenedAt) > 0) return serverDay(serverOpenedAt, nowMs);
    return 1;
  }

  function resolveSchedule(nowMs = now()) {
    if (Number(bossTid) > 0) {
      const configured = tables.bosses.get(Number(bossTid));
      if (!configured) fail(CODE_STATE, 'World boss deployment configuration names an unknown boss');
      const day = dayIndex(nowMs);
      return { day, boss: configured, refreshDay: day };
    }
    if (Number(serverOpenedAt) <= 0) {
      fail(CODE_STATE, 'World boss current-boss configuration is missing for this period');
    }
    const day = serverDay(serverOpenedAt, nowMs);
    if (day <= 0) return { day: 0, boss: null, refreshDay: 0 };
    const idx = splitIndex();
    const ordered = [...tables.bosses.values()]
      .sort((a, b) => Number(a.tid) - Number(b.tid))
      .map(row => ({ row, openDay: Number(row.open_date?.[idx]) }));
    if (!ordered.length || ordered.some(entry => !Number.isSafeInteger(entry.openDay) || entry.openDay <= 0)) {
      fail(CODE_STATE, 'World boss open_date configuration is invalid');
    }
    if (day < ordered[0].openDay) return { day, boss: null, refreshDay: 0 };
    let selected = ordered[0];
    for (const entry of ordered) {
      if (entry.openDay <= day) selected = entry;
      else break;
    }
    let refreshDay = selected.openDay;
    if (selected === ordered[ordered.length - 1]) {
      const loopDays = Math.max(1, Number(constant.auto_loop_day ?? 4));
      refreshDay = selected.openDay + Math.floor((day - selected.openDay) / loopDays) * loopDays;
    }
    return { day, boss: selected.row, refreshDay };
  }

  function dailyTotal(db, periodDay, boss) {
    const rows = db.prepare('SELECT role_id,damage FROM world_boss_daily WHERE day_index=? AND boss_tid=?').all(periodDay, Number(boss.tid));
    const order = rows.map(row => ({ roleId: String(row.role_id), damage: BigInt(String(row.damage)) }))
      .sort((a, b) => a.damage === b.damage ? (a.roleId < b.roleId ? -1 : 1) : (a.damage > b.damage ? -1 : 1));
    const total = rows.reduce((sum, row) => sum + BigInt(String(row.damage)), 0n);
    return { order, total };
  }

  function bossPb(boss, damage, refreshDay, currentDay) {
    const maxHp = BigInt(String(boss.base_hp ?? 0));
    const curHp = maxHp > damage ? maxHp - damage : 0n;
    return {
      tid: Number(boss.tid), cur_hp: curHp.toString(), max_hp: maxHp.toString(),
      refresh_day: String(refreshDay), auto_hurt_time: '0',
      alive_day: String(Math.max(0, Number(currentDay) - Number(refreshDay))),
      atk: '0', kill_boss_time: '0'
    };
  }

  function mapRoleIds(db) {
    const ids = [];
    for (const row of db.prepare('SELECT role_id, state_json FROM world_boss_state ORDER BY role_id ASC').all()) {
      try {
        if (JSON.parse(row.state_json)?.inMap) ids.push(String(row.role_id));
      } catch {}
    }
    return ids;
  }

  function serverPb(db, schedule) {
    const value = {
      map_role_list: mapRoleIds(db),
      damage_list: [],
      refresh_day: String(schedule.day),
      skill_list: [],
      calc_hp_rate: false,
      cross_state: 0,
      is_close: false,
      last_active_num: Number(constant.init_active_num ?? 0)
    };
    if (schedule.boss) {
      const { order, total } = dailyTotal(db, schedule.refreshDay, schedule.boss);
      value.cur_boss = bossPb(schedule.boss, total, schedule.refreshDay, schedule.day);
      value.damage_list = order.map(row => ({ role_id: row.roleId, damage: row.damage.toString() }));
    }
    return value;
  }

  function roleRankList(db, roleId, fallbackBossTid = 0, fallbackDamage = null) {
    const selfKey = String(roleId);
    const bossTids = new Set(
      db.prepare('SELECT DISTINCT boss_tid FROM world_boss_daily WHERE role_id=?').all(Number(roleId)).map(r => Number(r.boss_tid))
    );
    if (fallbackBossTid > 0) bossTids.add(Number(fallbackBossTid));
    const list = [];
    for (const tid of [...bossTids].sort((a, b) => a - b)) {
      const totals = new Map();
      for (const row of db.prepare('SELECT role_id,damage FROM world_boss_daily WHERE boss_tid=?').all(tid)) {
        const rid = String(row.role_id);
        totals.set(rid, (totals.get(rid) ?? 0n) + BigInt(String(row.damage)));
      }
      if (!totals.has(selfKey) && tid === Number(fallbackBossTid) && fallbackDamage != null) {
        totals.set(selfKey, BigInt(String(fallbackDamage)));
      }
      const selfDamage = totals.get(selfKey);
      if (selfDamage == null) continue;
      const order = [...totals].sort((a, b) => a[1] === b[1] ? (a[0] < b[0] ? -1 : 1) : (a[1] > b[1] ? -1 : 1));
      const selfRankIndex = order.findIndex(([rid]) => rid === selfKey);
      list.push({
        boss_tid: tid,
        self_rank: selfRankIndex >= 0 ? selfRankIndex + 1 : 0,
        self_value: selfDamage.toString()
      });
    }
    return list;
  }

  function achievementBitBlock(db, roleId, state) {
    let bits = Buffer.alloc(0);
    for (const [tid, claimed] of Object.entries(state?.achievements ?? {})) {
      const id = Number(tid);
      if (claimed && Number.isSafeInteger(id) && id > 0) bits = setBit(bits, id);
    }
    for (const row of db.prepare("SELECT claim_key FROM reward_claims WHERE role_id=? AND claim_type='world_boss_achievement'").all(Number(roleId))) {
      const id = Number(row.claim_key);
      if (Number.isSafeInteger(id) && id > 0) bits = setBit(bits, id);
    }
    return bits;
  }

  function damageBoxAwards(boss, damage) {
    const boxIds = Array.isArray(constant.damage_box) ? constant.damage_box.map(Number) : [];
    if (!boxIds.length) return [];
    const dmgBig = BigInt(Math.max(0, Math.floor(Number(damage) || 0)));
    const counts = new Map();
    for (const row of tables.damages.values()) {
      if (Number(row.boss) !== Number(boss.tid)) continue;
      const threshold = BigInt(Math.max(0, Number(row.damage ?? 0)));
      if (dmgBig < threshold) continue;
      const weights = Array.isArray(row.box_weight) ? row.box_weight.map(Number) : [];
      let bestIdx = -1;
      let bestWeight = 0;
      for (let i = 0; i < weights.length; i++) {
        if (weights[i] > bestWeight) {
          bestWeight = weights[i];
          bestIdx = i;
        }
      }
      if (bestIdx >= 0 && Number.isSafeInteger(boxIds[bestIdx]) && boxIds[bestIdx] > 0) {
        counts.set(boxIds[bestIdx], (counts.get(boxIds[bestIdx]) ?? 0) + 1);
      }
    }
    return [...counts.entries()].filter(([, count]) => count > 0);
  }

  function personPb(db, roleId, state, { fallbackBossTid = 0, fallbackDamage = null, currentDay = dayIndex() } = {}) {
    const maxDamage = String(state.maxDamage ?? '0');
    const historyMax = BigInt(String(state.historyMaxDamage ?? '0')) >= BigInt(maxDamage)
      ? String(state.historyMaxDamage ?? '0')
      : maxDamage;
    const sameAtkDay = Number(state.atkDay ?? 0) === Number(currentDay);
    const flushTime = sameAtkDay ? Math.max(0, Math.floor(Number(state.atkTime ?? 0) || 0)) : 0;
    return {
      atk_count: { count: sameAtkDay ? Number(state.atkCount ?? 0) : 0, flush_time: flushTime },
      receive_boss_tid: Number(state.receiveBossTid ?? 0),
      attach_skill: '0',
      max_damage: maxDamage,
      rank_list: roleRankList(db, roleId, fallbackBossTid, fallbackDamage),
      history_max_damage: historyMax,
      last_atk_time: String(state.lastAtkTime ?? '0'),
      receive_ref_day: String(state.receiveRefDay ?? '0'),
      period_fight_times: Number(state.periodFightTimes ?? 0),
      achievements: achievementBitBlock(db, roleId, state)
    };
  }

  function writeLoginModule(model, serverBytes, personBytes) {
    const modules = new Map(model.state.modules.value);
    modules.set(WORLD_BOSS_MODULE_ID, {
      value: [serializedBinary(serverBytes), serializedBinary(personBytes)],
      improper: false
    });
    model.state.modules.value = [...modules];
  }

  function synchronizeModel(model, db) {
    if (Number(serverOpenedAt) <= 0 && Number(bossTid) <= 0) return null;
    ensureTables(db);
    const schedule = resolveSchedule(now());
    const state = readState(db, model.state.roleId);
    const serverValue = serverPb(db, schedule);
    const personValue = personPb(db, model.state.roleId, state, { currentDay: schedule.day });
    const serverBytes = codec.pack('pb_world_boss_server', serverValue);
    const personBytes = codec.pack('pb_world_boss_person', personValue);
    writeLoginModule(model, serverBytes, personBytes);
    return { serverValue, personValue, serverBytes, personBytes, schedule };
  }

  function recordDamage(roleId, damage, options = {}) {
    const amount = Number(damage);
    if (!Number.isSafeInteger(amount) || amount <= 0) fail(CODE_INVALID, 'Invalid world boss damage');
    return store.transaction((model, db) => {
      ensureTables(db);
      const schedule = options.bossTid ? null : resolveSchedule(now());
      const bossRow = options.bossTid
        ? (tables.bosses.get(Number(options.bossTid)) ?? fail(CODE_STATE, 'World boss deployment configuration names an unknown boss'))
        : (schedule?.boss ?? fail(CODE_STATE, 'World boss is not active for this period'));
      const day = Number(options.dayIndex ?? schedule?.refreshDay ?? dayIndex());
      const existing = db.prepare('SELECT damage FROM world_boss_daily WHERE day_index=? AND boss_tid=? AND role_id=?')
        .get(day, Number(bossRow.tid), Number(roleId));
      const total = BigInt(String(existing?.damage ?? '0')) + BigInt(amount);
      db.prepare(`INSERT INTO world_boss_daily(day_index,boss_tid,role_id,damage) VALUES(?,?,?,?)
        ON CONFLICT(day_index,boss_tid,role_id) DO UPDATE SET damage=excluded.damage`)
        .run(day, Number(bossRow.tid), Number(roleId), total.toString());
      const raidTotal = dailyTotal(db, day, bossRow).total;
      const maxHp = BigInt(String(bossRow.base_hp ?? 0));
      if (raidTotal >= maxHp) {
        db.prepare(`INSERT OR IGNORE INTO world_boss_kills(day_index,boss_tid,role_id,damage,created_at) VALUES(?,?,?,?,?)`)
          .run(day, Number(bossRow.tid), Number(roleId), total.toString(), new Date(now()).toISOString());
        log({ event: 'world_boss_kill_recorded', day, bossTid: Number(bossRow.tid), roleId: String(roleId) });
      }
      const state = readState(db, model.state.roleId);
      const previousMax = BigInt(String(state.maxDamage ?? '0'));
      if (total > previousMax) state.maxDamage = total.toString();
      const previousHistory = BigInt(String(state.historyMaxDamage ?? '0'));
      if (total > previousHistory) state.historyMaxDamage = total.toString();
      writeState(db, model.state.roleId, state, now());
      if (Number(serverOpenedAt) > 0 || Number(bossTid) > 0) synchronizeModel(model, db);
      log({ event: 'world_boss_damage_recorded', day, bossTid: Number(bossRow.tid), damage: amount });
      return { dayIndex: day, bossTid: Number(bossRow.tid), damage: total.toString() };
    });
  }

  function enterMap() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const schedule = resolveSchedule(now());
      const state = readState(db, model.state.roleId);
      state.inMap = true;
      writeState(db, model.state.roleId, state, now());
      const value = serverPb(db, schedule);
      const serverBytes = codec.pack('pb_world_boss_server', value);
      const personBytes = codec.pack('pb_world_boss_person', personPb(db, model.state.roleId, state, { currentDay: schedule.day }));
      writeLoginModule(model, serverBytes, personBytes);
      log({ event: 'world_boss_map_entered', day: schedule.day, refreshDay: schedule.refreshDay, bossTid: Number(schedule.boss?.tid ?? 0) });
      return { value, data: serverBytes };
    });
  }

  function leaveMap() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const state = readState(db, model.state.roleId);
      state.inMap = false;
      writeState(db, model.state.roleId, state, now());
      log({ event: 'world_boss_map_left' });
      return { value: { left: true }, data: Buffer.alloc(0) };
    });
  }

  function killRowFor(bossTid) {
    const rows = [...tables.kills.values()].filter(row => Number(row.relation_boss) === Number(bossTid));
    if (!rows.length) fail(CODE_STATE, 'World boss kill reward configuration is missing');
    // The captured rows carry three reward tiers per boss. Until the client
    // evidence pins the tier rule, grant the first (largest) configured tier
    // and keep the claim keyed per kill so it can never be duplicated.
    return rows.sort((a, b) => Number(a.tid) - Number(b.tid))[0];
  }

  function receive() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const kills = db.prepare('SELECT day_index,boss_tid,damage FROM world_boss_kills WHERE role_id=? ORDER BY day_index ASC').all(model.state.roleId);
      if (!kills.length) fail(CODE_STATE, 'World boss kill record is missing');
      const unclaimed = kills.find(kill => !db.prepare("SELECT 1 FROM reward_claims WHERE role_id=? AND claim_type='world_boss_kill' AND claim_key=?")
        .get(model.state.roleId, `${kill.day_index}:${kill.boss_tid}`));
      if (!unclaimed) fail(CODE_STATE, 'World boss kill reward was already received');
      const config = killRowFor(unclaimed.boss_tid), awards = pairs(config.award, 'World boss kill reward');
      if (!awards.length) fail(CODE_STATE, 'World boss kill reward configuration is missing');
      const result = grantResources(model, awards, resourceTables(), { codec });
      db.prepare("INSERT INTO reward_claims(role_id,claim_type,claim_key,created_at) VALUES(?,'world_boss_kill',?,?)")
        .run(model.state.roleId, `${unclaimed.day_index}:${unclaimed.boss_tid}`, new Date(now()).toISOString());
      const state = readState(db, model.state.roleId);
      state.received[String(unclaimed.boss_tid)] = true;
      state.receiveBossTid = Number(unclaimed.boss_tid);
      state.receiveRefDay = String(unclaimed.day_index);
      writeState(db, model.state.roleId, state, now());
      recordCountStatistic({
        model,
        codec,
        gameTables: resourceTables(),
        slot: 58,
        expandIds: [3],
        amount: 1,
        seconds: Math.floor(now() / 1000)
      });
      const person = personPb(db, model.state.roleId, state, {
        fallbackBossTid: Number(unclaimed.boss_tid),
        fallbackDamage: unclaimed.damage ?? 0
      });
      if (Number(serverOpenedAt) > 0 || Number(bossTid) > 0) {
        const schedule = resolveSchedule(now());
        writeLoginModule(model, codec.pack('pb_world_boss_server', serverPb(db, schedule)), codec.pack('pb_world_boss_person', person));
      }
      const value = {
        person,
        res: { changes: result.changes, is_overflow: false }
      };
      log({ event: 'world_boss_kill_reward_committed', bossTid: Number(unclaimed.boss_tid), awards });
      return { value, data: codec.pack('pb_world_boss_receive_kill_back', value) };
    });
  }

  function historyRank() {
    return store.inspect(db => {
      ensureTables(db);
      const rankList = [];
      for (const boss of tables.bosses.values()) {
        const totals = new Map();
        for (const row of db.prepare('SELECT role_id,damage FROM world_boss_daily WHERE boss_tid=?').all(Number(boss.tid))) {
          const roleId = String(row.role_id);
          totals.set(roleId, (totals.get(roleId) ?? 0n) + BigInt(String(row.damage)));
        }
        if (!totals.size) continue;
        const order = [...totals].sort((a, b) => a[1] === b[1] ? (a[0] < b[0] ? -1 : 1) : (a[1] > b[1] ? -1 : 1));
        rankList.push({ boss_tid: Number(boss.tid), rank_list: order.map(([roleId, damage]) => codec.pack('pb_rank_obj', { id: roleId, value: damage.toString(), extra: Buffer.alloc(0) })) });
      }
      const value = { rank_list: rankList };
      return { value, data: codec.pack('pb_world_boss_history_rank', value) };
    });
  }

  function achievement(input) {
    const requested = Array.isArray(input?.tid_list) ? input.tid_list.map(Number) : [];
    if (!requested.length) fail(CODE_INVALID, 'World boss achievement list is empty');
    return store.transaction((model, db) => {
      ensureTables(db);
      const state = readState(db, model.state.roleId), awards = [];
      for (const tid of requested) {
        const row = tables.achievements.get(tid);
        if (!row) fail(CODE_STATE, 'World boss achievement is not configured');
        const best = BigInt(String(state.historyMaxDamage ?? '0')) >= BigInt(String(state.maxDamage ?? '0'))
          ? BigInt(String(state.historyMaxDamage ?? '0'))
          : BigInt(String(state.maxDamage ?? '0'));
        if (best < BigInt(String(row.damage ?? 0))) {
          fail(CODE_STATE, 'World boss achievement condition is not met');
        }
        if (db.prepare("SELECT 1 FROM reward_claims WHERE role_id=? AND claim_type='world_boss_achievement' AND claim_key=?")
          .get(model.state.roleId, String(tid))) fail(CODE_STATE, 'World boss achievement was already received');
        awards.push(...pairs(row.award, 'World boss achievement reward'));
      }
      const result = grantResources(model, awards, resourceTables(), { codec });
      for (const tid of requested) {
        db.prepare("INSERT INTO reward_claims(role_id,claim_type,claim_key,created_at) VALUES(?,'world_boss_achievement',?,?)")
          .run(model.state.roleId, String(tid), new Date(now()).toISOString());
        state.achievements[String(tid)] = true;
      }
      writeState(db, model.state.roleId, state, now());
      if (Number(serverOpenedAt) > 0 || Number(bossTid) > 0) synchronizeModel(model, db);
      const value = { changes: result.changes, is_overflow: false };
      log({ event: 'world_boss_achievement_committed', tids: requested });
      return { value, data: codec.pack('pb_res_to_client', value) };
    });
  }

  function previewFightResponse(boss, damage) {
    const nowMs = now();
    const nowSec = Math.floor(nowMs / 1000);
    const schedule = resolveSchedule(nowMs);
    const currentDay = Number(schedule.day || dayIndex(nowMs));
    const day = Number(schedule.refreshDay || currentDay);
    const dmgBig = BigInt(Math.max(1, Math.floor(Number(damage) || 1)));
    return store.inspect(db => {
      ensureTables(db);
      const roleId = store.read().state.roleId;
      const state = readState(db, roleId);
      const maxAtk = Math.max(1, Number(constant.atk_n ?? 1));
      const sameDay = Number(state.atkDay ?? 0) === currentDay;
      const curAtk = sameDay ? Number(state.atkCount ?? 0) : 0;
      const { total, order } = dailyTotal(db, day, boss);
      const isEffectAtk = total < BigInt(String(boss.base_hp ?? 0)) && curAtk < maxAtk;
      const prevMax = BigInt(String(state.maxDamage ?? '0'));
      const prevHist = BigInt(String(state.historyMaxDamage ?? state.maxDamage ?? '0'));
      const nextMax = dmgBig > prevMax ? dmgBig : prevMax;
      const nextHist = nextMax > prevHist ? nextMax : prevHist;
      const idx = order.findIndex(r => r.roleId === String(roleId));
      return {
        max_damage: nextMax.toString(),
        rank: idx >= 0 ? idx + 1 : 1,
        atk_count: { count: isEffectAtk ? curAtk + 1 : curAtk, flush_time: nowSec },
        res: { changes: [], is_overflow: false },
        is_effect_atk: isEffectAtk,
        history_max_damage: nextHist.toString()
      };
    });
  }

  function recordFight({ boss, damage }) {
    const amount = Math.max(1, Math.floor(Number(damage) || 1));
    const dmgBig = BigInt(amount);
    const nowMs = now();
    const nowSec = Math.floor(nowMs / 1000);
    const schedule = resolveSchedule(nowMs);
    const currentDay = Number(schedule.day || dayIndex(nowMs));
    const day = Number(schedule.refreshDay || currentDay);
    return store.transaction((model, db) => {
      ensureTables(db);
      const roleId = model.state.roleId;
      const state = readState(db, roleId);
      const maxAtk = Math.max(1, Number(constant.atk_n ?? 1));
      const sameDay = Number(state.atkDay ?? 0) === currentDay;
      let curAtk = sameDay ? Number(state.atkCount ?? 0) : 0;
      const beforeRaid = dailyTotal(db, day, boss);
      const maxHp = BigInt(String(boss.base_hp ?? 0));
      const isEffectAtk = beforeRaid.total < maxHp && curAtk < maxAtk;

      let changes = [];
      if (isEffectAtk) {
        const existing = db.prepare('SELECT damage FROM world_boss_daily WHERE day_index=? AND boss_tid=? AND role_id=?')
          .get(day, Number(boss.tid), Number(roleId));
        const nextTotal = BigInt(String(existing?.damage ?? '0')) + dmgBig;
        db.prepare(`INSERT INTO world_boss_daily(day_index,boss_tid,role_id,damage) VALUES(?,?,?,?)
          ON CONFLICT(day_index,boss_tid,role_id) DO UPDATE SET damage=excluded.damage`)
          .run(day, Number(boss.tid), Number(roleId), nextTotal.toString());
        const afterRaid = dailyTotal(db, day, boss);
        if (afterRaid.total >= maxHp) {
          db.prepare(`INSERT OR IGNORE INTO world_boss_kills(day_index,boss_tid,role_id,damage,created_at) VALUES(?,?,?,?,?)`)
            .run(day, Number(boss.tid), Number(roleId), nextTotal.toString(), new Date(nowMs).toISOString());
          log({ event: 'world_boss_kill_recorded', day, bossTid: Number(boss.tid), roleId: String(roleId) });
        }
        const aliveAwards = pairs(boss.alive_award, 'World boss alive reward');
        const boxAwards = damageBoxAwards(boss, dmgBig);
        if (aliveAwards.length) {
          grantResources(model, aliveAwards, resourceTables(), { codec });
        }
        if (boxAwards.length) {
          const granted = grantResources(model, boxAwards, resourceTables(), { codec });
          changes = granted.changes;
        }
        curAtk += 1;
      }

      const prevMax = BigInt(String(state.maxDamage ?? '0'));
      const prevHist = BigInt(String(state.historyMaxDamage ?? state.maxDamage ?? '0'));
      const nextMax = dmgBig > prevMax ? dmgBig : prevMax;
      const nextHist = nextMax > prevHist ? nextMax : prevHist;
      state.atkDay = currentDay;
      state.atkCount = curAtk;
      state.atkTime = nowSec;
      state.maxDamage = nextMax.toString();
      state.historyMaxDamage = nextHist.toString();
      state.periodFightTimes = Number(state.periodFightTimes ?? 0) + 1;
      state.lastAtkTime = nowSec;
      writeState(db, roleId, state, nowMs);
      if (Number(serverOpenedAt) > 0 || Number(bossTid) > 0) synchronizeModel(model, db);
      recordCountStatistic({
        model,
        codec,
        gameTables: resourceTables(),
        slot: 58,
        expandIds: isEffectAtk ? [1, 3] : [1],
        amount: 1,
        seconds: nowSec
      });

      const { order } = dailyTotal(db, day, boss);
      const idx = order.findIndex(r => r.roleId === String(roleId));
      const rank = idx >= 0 ? idx + 1 : 1;
      const payload = {
        max_damage: nextMax.toString(),
        rank,
        atk_count: { count: curAtk, flush_time: nowSec },
        res: { changes, is_overflow: false },
        is_effect_atk: isEffectAtk,
        history_max_damage: nextHist.toString()
      };
      log({ event: 'world_boss_fight_committed', day, bossTid: Number(boss.tid), damage: amount, isEffectAtk, rank, changes: changes.length });
      return {
        value: { ...payload, isEffectAtk, changes },
        data: codec.pack('pb_world_boss_atk_back', payload)
      };
    });
  }

  function supports(type) { return SUPPORTED.includes(Number(type)); }

  async function execute(type, input) {
    switch (Number(type)) {
      case COMMAND_ENTER_MAP: return enterMap();
      case COMMAND_LEAVE_MAP: return leaveMap();
      case COMMAND_RECEIVE: return receive();
      case COMMAND_HISTORY_RANK: return historyRank();
      case COMMAND_ACHIEVEMENT: return achievement(input);
      default: fail(CODE_INVALID, 'Unsupported world boss command');
    }
  }

  return {
    supports,
    execute,
    recordDamage,
    recordFight,
    previewFightResponse,
    enterMap,
    leaveMap,
    receive,
    historyRank,
    achievement,
    synchronizeModel,
    resolveSchedule,
    dayIndex,
    tables
  };
}
