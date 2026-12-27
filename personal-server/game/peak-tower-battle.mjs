import { GameError } from './hero-progression.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { peakTowerLayer, readPeakTowerTables } from '../config/peak-tower-tables.mjs';
import { readPeakTowerFightTables } from '../config/peak-tower-fight-tables.mjs';
import { effectiveFightLineupType, simulateMultiTeamEncounter } from './mission-fight-service.mjs';

export const PEAK_TOWER_REPORT_TYPE = 3;
const STM_TYPE_SYNC = 1;

function bytesOf(value) {
  if (!value) return Buffer.alloc(0);
  return Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(String(value), 'base64');
}

export function parsePeakTowerFightRequest(codec, tables, request) {
  const outerFightTid = Number(request?.fight_tid ?? 0);
  if (!Number.isSafeInteger(outerFightTid) || outerFightTid <= 0) return null;
  const bytes = bytesOf(request?.req);
  if (!bytes.length) return null;
  let decoded;
  try {
    decoded = codec.unpack('peak_tower_req', bytes);
  } catch {
    return null;
  }
  const challengeTid = Number(decoded?.challenge_tid ?? 0);
  if (!Number.isSafeInteger(challengeTid) || challengeTid <= 0) return null;
  const row = peakTowerLayer(tables, challengeTid);
  if (!row) return null;
  if (Number(row.fight ?? 0) !== outerFightTid) return null;
  return { layer: challengeTid, fightTid: outerFightTid, row };
}

export function createPeakTowerBattle({
  store,
  codec,
  peakTower,
  tables = readPeakTowerTables(),
  fightTables = readPeakTowerFightTables(),
  missionTables = readMissionTables(),
  attributeTables = readAttributeTables(),
  now = Date.now,
  logger = () => {},
  enemyProvider = null,
  onWin = null
}) {
  const log = event => { try { logger({ service: 'peak_tower_battle', ...event }); } catch {} };
  let pending = null;
  let lastSettlement = null;
  let fightIds = 0;

  function matches(request) {
    try {
      return Boolean(parsePeakTowerFightRequest(codec, tables, request));
    } catch {
      return false;
    }
  }

  function buildEncounter(target) {
    if (enemyProvider) {
      const provided = enemyProvider(target.fightTid, target.row);
      if (Array.isArray(provided) && provided.length > 0 && provided.length <= 6) {
        const ids = provided.map(Number);
        if (ids.every(id => Number.isSafeInteger(id) && id > 0)) {
          return {
            mission: { fight: target.fightTid },
            enemies: ids,
            tables: missionTables
          };
        }
      }
    }
    const fight = fightTables.Fight.get(target.fightTid);
    if (!fight) throw new GameError(5, `Peak tower fight configuration is missing (${target.fightTid})`);
    return {
      mission: { fight: target.fightTid },
      fight,
      fightTables,
      tables: missionTables
    };
  }

  function start(request, { attributeTables: fightAttributeTables = attributeTables, heroSkillMultipliers } = {}) {
    const target = parsePeakTowerFightRequest(codec, tables, request);
    if (!target) throw new GameError(1, 'Invalid peak tower fight request');
    const model = store.read();
    const state = peakTower.state(model.state.roleId);
    if (target.layer !== state.layer + 1) {
      throw new GameError(5, `Peak tower layer is not the next challenge layer (current ${state.layer}, requested ${target.layer})`);
    }
    const encounter = buildEncounter(target);
    const mission = { missionId: target.layer, bossTid: 0 };
    const lineupType = encounter.fight ? effectiveFightLineupType(encounter.fight) : 2;
    const outcome = simulateMultiTeamEncounter({
      codec,
      model,
      mission,
      request,
      attributeTables: fightAttributeTables,
      encounter: { ...encounter, lineupType },
      heroSkillMultipliers,
      at: now()
    });
    const simulation = {
      ...outcome.lastSimulation,
      result: outcome.finalResult,
      overRound: outcome.rounds
    };
    const reportType = Number(encounter.fight?.type ?? PEAK_TOWER_REPORT_TYPE);
    const settleType = Number(request?.stm_type ?? 0);
    const syncSettlement = settleType === STM_TYPE_SYNC;
    const report = {
      id: String(++fightIds),
      tid: String(target.fightTid),
      type: reportType,
      atk_role_id: String(model.state.roleId),
      def_role_id: '0',
      battle_list: outcome.battleList,
      time: String(Math.floor(now() / 1000)),
      final_result: outcome.finalResult,
      finish: syncSettlement,
      req: request.req,
      team_count: outcome.teamCount
    };

    if (syncSettlement) {
      return Promise.resolve(peakTower.challenge({
        layer: target.layer,
        simulation,
        grantPassAward: true
      })).then(settled => {
        const stm = {
          result: outcome.finalResult,
          stm_data: settled.data,
          exception: false
        };
        pending = null;
        lastSettlement = {
          value: { stm, layer: target.layer, won: settled.value.won, changes: settled.value.changes ?? [] },
          data: codec.pack('pb_fight_settlement_response', { stm })
        };
        if (settled.value.won && onWin) {
          try { onWin({ layer: target.layer, fightTid: target.fightTid, rounds: outcome.rounds }); } catch {}
        }
        log({
          event: 'peak_tower_fight_started',
          layer: target.layer,
          fightTid: target.fightTid,
          reportType: report.type,
          settleType,
          enemySource: encounter.fight ? 'Fight->Team->NpcAttr' : 'enemyProvider',
          battleCount: outcome.battleList.length,
          teamCount: outcome.teamCount,
          attackerCount: outcome.attackerCount,
          defenderCount: outcome.defenderCount,
          actionCount: outcome.actionCount,
          rounds: outcome.rounds,
          result: outcome.finalResult,
          committed: true,
          changes: (settled.value.changes ?? []).length
        });
        return {
          value: { stm, layer: target.layer, fightTid: target.fightTid, reportType: report.type, committed: true },
          data: codec.pack('pb_fight_response', { report, rsp: {}, stm }),
          pushes: settled.pushes ?? [],
          report
        };
      });
    }

    const preview = peakTower.back(state, []);
    const stm = {
      result: outcome.finalResult,
      stm_data: codec.pack('peak_tower_back', preview),
      exception: false
    };
    pending = {
      layer: target.layer,
      fightTid: target.fightTid,
      simulation,
      result: outcome.finalResult,
      committed: false
    };
    lastSettlement = null;
    log({
      event: 'peak_tower_fight_started',
      layer: target.layer,
      fightTid: target.fightTid,
      reportType: report.type,
      settleType,
      enemySource: encounter.fight ? 'Fight->Team->NpcAttr' : 'enemyProvider',
      battleCount: outcome.battleList.length,
      teamCount: outcome.teamCount,
      attackerCount: outcome.attackerCount,
      defenderCount: outcome.defenderCount,
      actionCount: outcome.actionCount,
      rounds: outcome.rounds,
      result: outcome.finalResult,
      committed: false
    });
    return {
      value: { stm, layer: target.layer, fightTid: target.fightTid, reportType: report.type, committed: false },
      data: codec.pack('pb_fight_response', { report, rsp: {}, stm }),
      report
    };
  }

  async function settlement(bytes) {
    if (bytes && bytes.length) {
      const req = codec.unpack('pb_fight_settlement_request', bytes);
      if (Number(req?.fight_type ?? 0) !== PEAK_TOWER_REPORT_TYPE) {
        throw new GameError(1, 'Settlement fight type does not match peak tower');
      }
    }
    if (!pending) {
      if (lastSettlement) return lastSettlement;
      throw new GameError(1, 'No pending peak tower settlement');
    }
    if (pending.committed) return lastSettlement;
    const settled = await peakTower.challenge({
      layer: pending.layer,
      simulation: pending.simulation,
      grantPassAward: true
    });
    const stm = {
      result: pending.result,
      stm_data: settled.data,
      exception: false
    };
    const data = codec.pack('pb_fight_settlement_response', { stm });
    pending.committed = true;
    lastSettlement = {
      value: { stm, layer: pending.layer, won: settled.value.won, changes: settled.value.changes ?? [] },
      data,
      pushes: settled.pushes ?? []
    };
    if (settled.value.won && onWin) {
      try { onWin({ layer: pending.layer, fightTid: pending.fightTid, rounds: pending.simulation?.overRound ?? 0 }); } catch {}
    }
    log({
      event: 'peak_tower_fight_settled',
      layer: pending.layer,
      won: settled.value.won,
      changes: (settled.value.changes ?? []).length
    });
    return lastSettlement;
  }

  function exit() {
    if (pending && !pending.committed) lastSettlement = null;
    if (pending) {
      log({
        event: 'peak_tower_fight_exited',
        layer: pending.layer,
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
