import { GameError } from './hero-progression.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { readSoulTrialTables } from '../config/dungeon-activity-tables.mjs';
import { readSoulTrialFightTables } from '../config/soul-trial-fight-tables.mjs';
import { reportBattle } from './mission-fight-service.mjs';

export const SOUL_TRIAL_REPORT_TYPE = 71;
const STM_TYPE_SYNC = 1;
const TID_GAP = 10000;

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

export function decodeSoulTrialReqTid(bytes) {
  if (!bytes || bytes.length < 3 || bytes[0] !== 131) return null;
  const decoded = decodeEtfIntAt(bytes, 1);
  if (!decoded || decoded.next !== bytes.length) return null;
  const tid = Number(decoded.value);
  return Number.isSafeInteger(tid) && tid > 0 ? tid : null;
}

export function parseSoulTrialFightRequest(tables, request) {
  const outerFightTid = Number(request?.fight_tid ?? 0);
  if (!Number.isSafeInteger(outerFightTid) || outerFightTid <= 0) return null;
  const trialTid = decodeSoulTrialReqTid(bytesOf(request?.req));
  if (!trialTid) return null;
  const row = tables.fights.get(trialTid);
  if (!row) return null;
  if (Number(row.fight ?? 0) !== outerFightTid) return null;
  const camp = Math.floor(trialTid / TID_GAP);
  return { trialTid, camp, fightTid: outerFightTid, row };
}

export function createSoulTrialBattle({
  store,
  codec,
  soulTrial,
  tables = readSoulTrialTables(),
  fightTables = readSoulTrialFightTables(),
  missionTables = readMissionTables(),
  attributeTables = readAttributeTables(),
  now = Date.now,
  logger = () => {}
}) {
  const log = event => { try { logger({ service: 'soul_trial_battle', ...event }); } catch {} };
  let pending = null;
  let lastSettlement = null;
  let fightIds = 0;

  function matches(request) {
    try {
      return Boolean(parseSoulTrialFightRequest(tables, request));
    } catch {
      return false;
    }
  }

  function buildEncounter(target) {
    const fight = fightTables.Fight.get(target.fightTid);
    if (!fight) throw new GameError(5, `SoulTrial fight configuration is missing (${target.fightTid})`);
    return {
      mission: { fight: target.fightTid },
      fight,
      fightTables,
      tables: missionTables
    };
  }

  function start(request, { attributeTables: fightAttributeTables = attributeTables, heroSkillMultipliers } = {}) {
    const target = parseSoulTrialFightRequest(tables, request);
    if (!target) throw new GameError(1, 'Invalid soul trial fight request');
    const model = store.read();
    const state = soulTrial.battleStateFor(model.state.roleId, model);
    const campEntry = state.camps.get(target.camp) ?? { camp: target.camp, pass_tid: 0, got_box_award: false };
    const expectedTid = campEntry.pass_tid > 0 ? campEntry.pass_tid + 1 : target.camp * TID_GAP + 1;
    if (target.trialTid !== expectedTid) {
      throw new GameError(5, `SoulTrial stage is not unlocked (expected ${expectedTid}, requested ${target.trialTid})`);
    }
    if (state.leftTimes <= 0) {
      throw new GameError(305, 'SoulTrial has no remaining challenge times');
    }

    const encounter = buildEncounter(target);
    const mission = { missionId: target.trialTid, bossTid: 0 };
    const battle = reportBattle(codec, model, mission, request, fightAttributeTables, encounter, heroSkillMultipliers, now());
    const { simulation, ...battleReport } = battle;
    const reportType = Number(encounter.fight?.type ?? SOUL_TRIAL_REPORT_TYPE);
    const settleType = Number(request?.stm_type ?? 0);
    const syncSettlement = settleType === STM_TYPE_SYNC;
    const won = Number(simulation.result) === 1;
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
      const settled = soulTrial.settleBattle({ trialTid: target.trialTid, won });
      const stm = {
        result: simulation.result,
        stm_data: settled.data,
        exception: false
      };
      pending = null;
      lastSettlement = {
        value: { stm, trialTid: target.trialTid, camp: target.camp, won, changes: settled.value.changes ?? [] },
        data: codec.pack('pb_fight_settlement_response', { stm })
      };
      log({
        event: 'soul_trial_fight_started',
        trialTid: target.trialTid,
        camp: target.camp,
        fightTid: target.fightTid,
        reportType: report.type,
        settleType,
        rounds: simulation.overRound,
        result: simulation.result,
        committed: true
      });
      return {
        value: { stm, trialTid: target.trialTid, camp: target.camp, fightTid: target.fightTid, reportType: report.type, committed: true },
        data: codec.pack('pb_fight_response', { report, rsp: {}, stm }),
        report
      };
    }

    const preview = {
      camp: campEntry,
      left_times: state.leftTimes,
      stamp: state.stamp,
      res_changes: { changes: [], is_overflow: false },
      fight_award_list: [],
      box_award_list: []
    };
    const stm = {
      result: simulation.result,
      stm_data: codec.pack('pb_soul_trial_fight_rsp', preview),
      exception: false
    };
    pending = {
      trialTid: target.trialTid,
      camp: target.camp,
      fightTid: target.fightTid,
      won,
      result: simulation.result,
      committed: false
    };
    lastSettlement = null;
    log({
      event: 'soul_trial_fight_started',
      trialTid: target.trialTid,
      camp: target.camp,
      fightTid: target.fightTid,
      reportType: report.type,
      settleType,
      rounds: simulation.overRound,
      result: simulation.result,
      committed: false
    });
    return {
      value: { stm, trialTid: target.trialTid, camp: target.camp, fightTid: target.fightTid, reportType: report.type, committed: false },
      data: codec.pack('pb_fight_response', { report, rsp: {}, stm }),
      report
    };
  }

  function settlement(bytes) {
    if (bytes && bytes.length) {
      const req = codec.unpack('pb_fight_settlement_request', bytes);
      if (Number(req?.fight_type ?? 0) !== SOUL_TRIAL_REPORT_TYPE) {
        throw new GameError(1, 'Settlement fight type does not match soul trial');
      }
    }
    if (!pending) {
      if (lastSettlement) return lastSettlement;
      throw new GameError(1, 'No pending soul trial settlement');
    }
    if (pending.committed) return lastSettlement;
    const settled = soulTrial.settleBattle({
      trialTid: pending.trialTid,
      won: pending.won
    });
    const stm = {
      result: pending.result,
      stm_data: settled.data,
      exception: false
    };
    const data = codec.pack('pb_fight_settlement_response', { stm });
    pending.committed = true;
    lastSettlement = {
      value: { stm, trialTid: pending.trialTid, camp: pending.camp, won: pending.won, changes: settled.value.changes ?? [] },
      data
    };
    log({
      event: 'soul_trial_fight_settled',
      trialTid: pending.trialTid,
      camp: pending.camp,
      won: pending.won,
      changes: (settled.value.changes ?? []).length
    });
    return lastSettlement;
  }

  function exit() {
    if (pending && !pending.committed) lastSettlement = null;
    if (pending) {
      log({
        event: 'soul_trial_fight_exited',
        trialTid: pending.trialTid,
        camp: pending.camp,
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
