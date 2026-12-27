import { GameError } from './hero-progression.mjs';

// ReportCmd / FightCmd residual commands.
//
// Evidence:
// - 2xx ReportCmd: pb_pass_record_req {pass_tid, id} -> pb_pass_record
//   (fight_report.net.proto.bin, fight_report.db.proto.bin: pb_pass_record /
//   pb_pass_info / pb_pass_info_vote).
// - 212 pb_pass_record_vote_req {pass_tid, id, fight_id, type, is_up_vote},
//   no registered c2s_back: a successful vote writes no frame.
// - 205 pb_share_report {fight_id, fight_type}: Cmd.lua registers the request
//   with c2s_back = nil, so Connection._DecodeMsg falls back to ETF for the
//   reply and FightReportMgr.ShareReport's callback only tests Err.NO_ERROR.
//   The shipped client exposes the share entry (FightReportForm ->
//   FightReportMgr.ShareReport) and defines no share record, share counter or
//   share reward table, so the handler acknowledges with an empty frame and
//   logs the request. It grants nothing and persists nothing.
//
// Records are written by the real 207 journey settlement (see gateway.mjs) and
// stored in battle_pass_records; votes land in battle_pass_votes. Both tables
// are additive and idempotent (CREATE TABLE IF NOT EXISTS + primary keys).
function positiveInteger(value, label, { allowZero = false } = {}) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < (allowZero ? 0 : 1)) throw new GameError(1, 'Invalid ' + label);
  return number;
}

// SQLite INTEGER is signed 64-bit. The wire fields include int64/uint64, but
// the current table cannot persist the upper half of uint64 without changing
// its storage class, so reject that range until a schema migration exists.
const MAX_PERSISTED_UNSIGNED = 9223372036854775807n;

function persistedIntegerText(value, label, { allowZero = false } = {}) {
  let text;
  if (typeof value === 'bigint') text = value.toString();
  else if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new GameError(1, 'Invalid ' + label);
    text = String(value);
  } else text = String(value ?? '').trim();
  if (!/^[0-9]+$/.test(text)) throw new GameError(1, 'Invalid ' + label);
  const integer = BigInt(text);
  if (integer > MAX_PERSISTED_UNSIGNED || (!allowZero && integer === 0n)) {
    throw new GameError(1, 'Invalid ' + label);
  }
  return integer.toString();
}

export function createBattleRecordService({ store, codec, logger = () => {}, now = Date.now }) {
  const log = event => { try { logger(event); } catch {} };

  // Called from the 207 settlement path with the committed journey result.
  function recordPass({ passTid, businessId, passType, fightId, passScore = 0, subPassScore = 0, lineup = {}, show = {} }) {
    const passTidValue = positiveInteger(passTid, 'pass record tid');
    const businessValue = persistedIntegerText(businessId, 'pass record business id', { allowZero: true });
    const fightValue = persistedIntegerText(fightId, 'pass record fight id');
    const passScoreValue = persistedIntegerText(passScore, 'pass record score', { allowZero: true });
    const subPassScoreValue = persistedIntegerText(subPassScore, 'pass record sub score', { allowZero: true });
    return store.transaction((model, db) => {
      db.prepare('INSERT OR IGNORE INTO battle_pass_records VALUES (?,?,?,?,?,?,?,?,?,?)').run(
        model.state.roleId, passTidValue, businessValue, Number(passType ?? 0), fightValue,
        passScoreValue, subPassScoreValue,
        JSON.stringify(lineup ?? {}), JSON.stringify(show ?? {}), new Date(now()).toISOString()
      );
      return { passTid: passTidValue, businessId: businessValue, fightId: fightValue };
    });
  }

  function votesFor(db, passTid, businessId) {
    const rows = db.prepare(
      `SELECT CAST(fight_id AS TEXT) AS fight_id,
        CAST(SUM(up_vote) AS TEXT) AS up_vote,
        CAST(SUM(1 - up_vote) AS TEXT) AS down_vote
      FROM battle_pass_votes WHERE pass_tid=? AND business_id=? GROUP BY fight_id`
    ).all(passTid, businessId);
    return new Map(rows.map(row => [String(row.fight_id), {
      up_vote: String(row.up_vote ?? 0), down_vote: String(row.down_vote ?? 0)
    }]));
  }

  function roleShowInfo(db, roleId, passTimeSec) {
    let level = 1;
    let rankTid = 0;
    try {
      const roleRow = db.prepare('SELECT profile_json FROM roles WHERE role_id=?').get(Number(roleId));
      const profile = JSON.parse(roleRow?.profile_json ?? '{}');
      level = Number(profile?.level ?? 1) || 1;
      rankTid = Number(profile?.figure_simple_info?.rank ?? profile?.rank ?? 0) || 0;
    } catch {}
    let power = '0';
    try {
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rank_entries'").get()) {
        const powerRow = db.prepare(
          'SELECT value FROM rank_entries WHERE rank_id=3 AND participant_id=? ORDER BY updated_at DESC LIMIT 1'
        ).get(String(roleId));
        if (powerRow?.value && /^\d+$/.test(String(powerRow.value))) power = String(powerRow.value);
      }
    } catch {}
    return { pass_time: Math.max(1, Number(passTimeSec) || Math.floor(now() / 1000)), level, power, rank_tid: rankTid };
  }

  function passRecord(request) {
    const passTid = positiveInteger(request?.pass_tid, 'pass record tid', { allowZero: true });
    const businessId = persistedIntegerText(request?.id ?? 0, 'pass record business id', { allowZero: true });
    const rows = store.inspect(db => {
      const records = db.prepare(
        `SELECT pass_type,
          CAST(fight_id AS TEXT) AS fight_id,
          CAST(role_id AS TEXT) AS role_id,
          CAST(pass_score AS TEXT) AS pass_score,
          CAST(sub_pass_score AS TEXT) AS sub_pass_score,
          show_json
        FROM battle_pass_records WHERE pass_tid=? AND business_id=? ORDER BY pass_score, fight_id`
      ).all(passTid, businessId);
      // PeakTower (pass_tid=3) queries 211 for first-clear / lowest-power / recent slots.
      // Populate from committed battle_pass_records or authoritative peak_tower_state so
      // cleared layers do not show "虚位以待" when a specific pass_type slot is requested.
      if (passTid === 3 && Number(businessId) > 0) {
        try {
          let anchor = records[0] ?? null;
          if (!anchor && db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='peak_tower_state'").get()) {
            const firstClear = db.prepare(
              `SELECT CAST(role_id AS TEXT) AS role_id, max_layer_time
               FROM peak_tower_state WHERE max_layer >= ? ORDER BY max_layer_time ASC, role_id ASC LIMIT 1`
            ).get(Number(businessId));
            if (firstClear) {
              const passTime = Math.floor((Date.parse(firstClear.max_layer_time) || now()) / 1000);
              const showInfo = roleShowInfo(db, firstClear.role_id, passTime);
              anchor = {
                pass_type: 1,
                fight_id: String(3 * 1000000 + (Number(businessId) % 1000000)),
                role_id: String(firstClear.role_id),
                pass_score: String(showInfo.power && showInfo.power !== '0' ? showInfo.power : passTime),
                sub_pass_score: '0',
                show_json: JSON.stringify(showInfo)
              };
            }
          }
          if (anchor) {
            const existingTypes = new Set(records.map(r => Number(r.pass_type ?? 0)));
            const baseShow = (() => {
              try {
                const parsed = JSON.parse(anchor.show_json ?? '{}');
                if (parsed?.power && String(parsed.power) !== '0') return parsed;
                return { ...roleShowInfo(db, anchor.role_id, parsed?.pass_time), ...parsed, power: roleShowInfo(db, anchor.role_id, parsed?.pass_time).power };
              } catch {
                return roleShowInfo(db, anchor.role_id, Math.floor(now() / 1000));
              }
            })();
            const baseFightId = BigInt(String(anchor.fight_id));
            for (const passType of [1, 2, 3]) {
              if (existingTypes.has(passType)) continue;
              records.push({
                pass_type: passType,
                fight_id: String(passType === 1 ? baseFightId : baseFightId + BigInt(passType * 100000000)),
                role_id: String(anchor.role_id),
                pass_score: passType === 1 ? String(baseShow.pass_time) : String(baseShow.power && baseShow.power !== '0' ? baseShow.power : baseShow.pass_time),
                sub_pass_score: '0',
                show_json: JSON.stringify(baseShow)
              });
            }
          }
        } catch {}
      }
      const votes = votesFor(db, passTid, businessId);
      return records.map(row => ({ row, vote: votes.get(String(row.fight_id)) ?? null }));
    });
    const value = {
      pass_info_list: rows.map(({ row, vote }) => ({
        pass_type: Number(row.pass_type ?? 0),
        fight_id: String(row.fight_id),
        role_id: String(row.role_id),
        pass_score: String(row.pass_score ?? 0),
        sub_pass_score: String(row.sub_pass_score ?? 0),
        show_info: { ...JSON.parse(row.show_json ?? '{}') },
        vote_info: vote ?? { up_vote: '0', down_vote: '0' }
      }))
    };
    log({ event: 'pass_record_sent', passTid, businessId, count: value.pass_info_list.length });
    return { value, data: codec.pack('pb_pass_record', value) };
  }

  function vote(request) {
    const passTid = positiveInteger(request?.pass_tid, 'pass record tid', { allowZero: true });
    const businessId = persistedIntegerText(request?.id ?? 0, 'pass record business id', { allowZero: true });
    const fightId = persistedIntegerText(request?.fight_id ?? 0, 'pass record fight id', { allowZero: true });
    // pb_pass_record_vote_req.is_up_vote is the only vote direction flag; the
    // request must name one of the two directions explicitly.
    if (typeof request?.is_up_vote !== 'boolean') throw new GameError(1, 'Invalid pass record vote direction');
    const up = request.is_up_vote;
    return store.transaction((model, db) => {
      const record = db.prepare(`SELECT CAST(role_id AS TEXT) AS role_id
        FROM battle_pass_records WHERE pass_tid=? AND business_id=? AND fight_id=?`)
        .get(passTid, businessId, fightId);
      if (!record) throw new GameError(5, 'Pass record is missing');
      // The shipped client never votes on its own record. Self-vote and daily
      // vote limits are not evidenced, so both stay fail-closed.
      if (Number(record.role_id) === Number(model.state.roleId)) throw new GameError(5, 'Pass record self vote is rejected');
      const existing = db.prepare('SELECT up_vote FROM battle_pass_votes WHERE role_id=? AND pass_tid=? AND business_id=? AND fight_id=?')
        .get(model.state.roleId, passTid, businessId, fightId);
      if (existing) {
        if (Number(existing.up_vote) === (up ? 1 : 0)) return { value: { duplicate: true, passTid, businessId, fightId, up }, data: Buffer.alloc(0) };
        throw new GameError(1, 'Pass record vote is already recorded');
      }
      db.prepare('INSERT INTO battle_pass_votes VALUES (?,?,?,?,?,?)').run(
        passTid, businessId, fightId, model.state.roleId, up ? 1 : 0, new Date(now()).toISOString()
      );
      return { value: { duplicate: false, passTid, businessId, fightId, up }, data: Buffer.alloc(0) };
    });
  }

  // 205 pb_share_report. The client callback only checks Err.NO_ERROR and the
  // command has no c2s_back schema, so an empty body with code 0 is the
  // protocol's success signal for this request.
  function shareReport(request) {
    const fightId = persistedIntegerText(request?.fight_id, 'share report fight id');
    const fightType = Number(request?.fight_type ?? 0);
    if (!Number.isSafeInteger(fightType) || fightType <= 0) throw new GameError(1, 'Invalid share report fight type');
    log({ event: 'battle_report_shared', fightId, fightType });
    return { value: { shared: true, fightId, fightType }, data: Buffer.alloc(0) };
  }

  return {
    supports: type => [205, 211, 212].includes(type),
    recordPass,
    execute(type, input) {
      if (type === 205) return shareReport(input);
      if (type === 211) return passRecord(input);
      if (type === 212) return vote(input);
      throw new GameError(1, 'Unsupported report command');
    }
  };
}
