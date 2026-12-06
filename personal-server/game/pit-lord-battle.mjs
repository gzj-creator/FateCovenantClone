import { GameError } from './hero-progression.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { readPitLordTables } from '../config/pit-lord-tables.mjs';
import { readPitLordFightTables } from '../config/pit-lord-fight-tables.mjs';
import { reportBattle } from './mission-fight-service.mjs';

export const PIT_LORD_REPORT_TYPE = 99;
const STM_TYPE_SYNC = 1;

function bytesOf(value) {
  if (!value) return Buffer.alloc(0);
  return Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(String(value), 'base64');
}

function decodeEtfIntAt(bytes, offset) {
  if (offset >= bytes.length) return null;
  const tag = bytes[offset];
  if (tag === 97 && offset + 1 < bytes.length) {
    return { value: bytes[offset + 1], next: offset + 2 };
  }
  if (tag === 98 && offset + 4 < bytes.length) {
    return { value: bytes.readInt32BE(offset + 1), next: offset + 5 };
  }
  if (tag === 108 && offset + 4 < bytes.length) {
    const len = bytes.readUInt32BE(offset + 1);
    if (len !== 1) return null;
    const inner = decodeEtfIntAt(bytes, offset + 5);
    if (!inner || bytes[inner.next] !== 106) return null;
    return { value: inner.value, next: inner.next + 1 };
  }
  return null;
}

export function decodePitLordReqLevelId(bytes) {
  if (!bytes || bytes.length < 3 || bytes[0] !== 131) return null;
  const decoded = decodeEtfIntAt(bytes, 1);
  if (!decoded || decoded.next !== bytes.length) return null;
  const id = Number(decoded.value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function parsePitLordFightRequest(tables, request) {
  const outerFightTid = Number(request?.fight_tid ?? 0);
  if (!Number.isSafeInteger(outerFightTid) || outerFightTid <= 0) return null;
  const levelId = decodePitLordReqLevelId(bytesOf(request?.req));
  if (!levelId) return null;
  const row = tables.levels.get(levelId);
  if (!row) return null;
  if (Number(row.fight_tid ?? 0) !== outerFightTid) return null;
  return { levelId, lordId: Number(row.lord), fightTid: outerFightTid, row };
}

function computeTurnDamage(simulation) {
  const defenderIds = new Set((simulation?.defenders ?? []).map(unit => unit.id));
  let netHpLoss = 0;
  for (const unit of simulation?.defenders ?? []) {
    netHpLoss += Math.max(0, Math.floor(Number(unit.maxHp ?? 0) - Number(unit.hp ?? 0)));
  }
  let eventDamage = 0;
  for (const event of simulation?.events ?? []) {
    if (!event || typeof event !== 'object') continue;
    const targets = Array.isArray(event.targets) ? event.targets : [event];
    for (const target of targets) {
      const targetId = target?.targetId ?? target?.unitId ?? target?.id;
      if (defenderIds.has(targetId) && Number(target?.damage ?? 0) > 0) {
        eventDamage += Math.floor(Number(target.damage));
      }
    }
  }
  return Math.max(netHpLoss, eventDamage);
}

export function createPitLordBattle({
  store,
  codec,
  pitLord,
  tables = readPitLordTables(),
  fightTables = readPitLordFightTables(),
  missionTables = readMissionTables(),
  attributeTables = readAttributeTables(),
  now = Date.now,
  logger = () => {}
}) {
  const log = event => { try { logger({ service: 'pit_lord_battle', ...event }); } catch {} };
  let pending = null;
  let lastSettlement = null;
  let fightIds = 0;

  function matches(request) {
    try {
      return Boolean(parsePitLordFightRequest(tables, request));
    } catch {
      return false;
    }
  }

  function buildEncounter(target) {
    const fight = fightTables.Fight.get(target.fightTid);
    if (!fight) throw new GameError(5, `PitLord fight configuration is missing (${target.fightTid})`);
    const baseMaxHp = Math.max(1, Number(target.row.max_hp ?? 0));
    const defenderTotalHp = target.row.is_endless ? baseMaxHp * 100 : baseMaxHp;
    return {
      mission: { fight: target.fightTid },
      fight,
      fightTables,
      tables: missionTables,
      defenderTotalHp
    };
  }

  function start(request, { attributeTables: fightAttributeTables = attributeTables, heroSkillMultipliers } = {}) {
    const target = parsePitLordFightRequest(tables, request);
    if (!target) throw new GameError(1, 'Invalid pit lord fight request');
    const model = store.read();
    const state = pitLord.stateFor(model.state.roleId);
    const currentLevelId = Number(state.lords?.[String(target.lordId)]?.level_id ?? target.levelId);
    if (target.levelId > currentLevelId) {
      throw new GameError(5, `PitLord level is not unlocked (current ${currentLevelId}, requested ${target.levelId})`);
    }
    const encounter = buildEncounter(target);
    const mission = { missionId: target.levelId, bossTid: target.lordId };
    const battle = reportBattle(codec, model, mission, request, fightAttributeTables, encounter, heroSkillMultipliers, now());
    const { simulation, ...battleReport } = battle;
    const turnDamage = computeTurnDamage(simulation);
    const reportType = Number(encounter.fight?.type ?? PIT_LORD_REPORT_TYPE);
    const settleType = Number(request?.stm_type ?? 0);
    const syncSettlement = settleType === STM_TYPE_SYNC;
    const report = {
      id: String(++fightIds),
      tid: String(target.fightTid),
      type: reportType,
      atk_role_id: String(model.state.roleId),
      def_role_id: '0',
      battle_list: [battleReport],
      time: String(Math.floor(now() / 1000)),
      final_result: simulation.result,
      finish: syncSettlement,
      req: request.req,
      team_count: 101
    };

    if (syncSettlement) {
      const settled = pitLord.recordFightResult({ levelId: target.levelId, turnDamage });
      const stm = {
        result: simulation.result,
        stm_data: settled.data,
        exception: false
      };
      pending = null;
      lastSettlement = {
        value: { stm, levelId: target.levelId, turnDamage, changes: settled.value.res?.changes ?? [] },
        data: codec.pack('pb_fight_settlement_response', { stm })
      };
      log({
        event: 'pit_lord_fight_started',
        levelId: target.levelId,
        fightTid: target.fightTid,
        reportType: report.type,
        settleType,
        turnDamage,
        rounds: simulation.overRound,
        result: simulation.result,
        committed: true
      });
      return {
        value: { stm, levelId: target.levelId, fightTid: target.fightTid, reportType: report.type, turnDamage, committed: true },
        data: codec.pack('pb_fight_response', { report, rsp: {}, stm }),
        report
      };
    }

    const preview = {
      lord: codec.unpack('pb_pit_lord_sys', pitLord.loginPayload(model.state.roleId)),
      award_progress_tid: [],
      rank: 0,
      res: { changes: [], is_overflow: false },
      turn_damage: String(turnDamage)
    };
    const stm = {
      result: simulation.result,
      stm_data: codec.pack('pb_pit_lord_fight_rsp', preview),
      exception: false
    };
    pending = {
      levelId: target.levelId,
      fightTid: target.fightTid,
      turnDamage,
      result: simulation.result,
      committed: false
    };
    lastSettlement = null;
    log({
      event: 'pit_lord_fight_started',
      levelId: target.levelId,
      fightTid: target.fightTid,
      reportType: report.type,
      settleType,
      turnDamage,
      rounds: simulation.overRound,
      result: simulation.result,
      committed: false
    });
    return {
      value: { stm, levelId: target.levelId, fightTid: target.fightTid, reportType: report.type, turnDamage, committed: false },
      data: codec.pack('pb_fight_response', { report, rsp: {}, stm }),
      report
    };
  }

  function settlement(bytes) {
    if (bytes && bytes.length) {
      const req = codec.unpack('pb_fight_settlement_request', bytes);
      if (Number(req?.fight_type ?? 0) !== PIT_LORD_REPORT_TYPE) {
        throw new GameError(1, 'Settlement fight type does not match pit lord');
      }
    }
    if (!pending) {
      if (lastSettlement) return lastSettlement;
      throw new GameError(1, 'No pending pit lord settlement');
    }
    if (pending.committed) return lastSettlement;
    const settled = pitLord.recordFightResult({
      levelId: pending.levelId,
      turnDamage: pending.turnDamage
    });
    const stm = {
      result: pending.result,
      stm_data: settled.data,
      exception: false
    };
    const data = codec.pack('pb_fight_settlement_response', { stm });
    pending.committed = true;
    lastSettlement = {
      value: { stm, levelId: pending.levelId, turnDamage: pending.turnDamage, changes: settled.value.res?.changes ?? [] },
      data
    };
    log({
      event: 'pit_lord_fight_settled',
      levelId: pending.levelId,
      turnDamage: pending.turnDamage,
      changes: (settled.value.res?.changes ?? []).length
    });
    return lastSettlement;
  }

  function exit() {
    if (pending && !pending.committed) lastSettlement = null;
    if (pending) {
      log({
        event: 'pit_lord_fight_exited',
        levelId: pending.levelId,
        result: pending.result,
        committed: pending.committed
      });
    }
    pending = null;
    lastSettlement = null;
  }

  return {
    matches,
    start,
    settlement,
    exit,
    hasPending: () => Boolean(pending),
    hasLastSettlement: () => Boolean(lastSettlement)
  };
}
