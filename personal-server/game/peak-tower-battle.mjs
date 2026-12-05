import { GameError } from './hero-progression.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { peakTowerLayer, readPeakTowerTables } from '../config/peak-tower-tables.mjs';
import { reportBattle } from './mission-fight-service.mjs';

export const PEAK_TOWER_REPORT_TYPE = 3;

// Default 6-unit NPC lineup used when the client's PeakTower FightTable.Fight /
// Team rows (type=3, e.g. Fight[1010001] -> Team[1010001]) are not bundled in
// JourneyFightTable. All six TIDs exist in HeroTable/NpcAttr with valid models
// and skills, and their combat stats are scaled to PeakTower[layer].fighting_power.
const DEFAULT_PEAK_TOWER_NPCS = Object.freeze([9002900, 9002900, 9002900, 9002900, 2030400, 9002900]);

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
  missionTables = readMissionTables(),
  attributeTables = readAttributeTables(),
  now = Date.now,
  logger = () => {},
  enemyProvider = null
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

  function resolveEnemies(target) {
    if (enemyProvider) {
      const provided = enemyProvider(target.fightTid, target.row);
      if (Array.isArray(provided) && provided.length > 0 && provided.length <= 6) {
        const ids = provided.map(Number);
        if (ids.every(id => Number.isSafeInteger(id) && id > 0)) return ids;
      }
    }
    return [...DEFAULT_PEAK_TOWER_NPCS];
  }

  function start(request, { attributeTables: fightAttributeTables = attributeTables, heroSkillMultipliers } = {}) {
    const target = parsePeakTowerFightRequest(codec, tables, request);
    if (!target) throw new GameError(1, 'Invalid peak tower fight request');
    const model = store.read();
    const state = peakTower.state(model.state.roleId);
    if (target.layer !== state.layer + 1) {
      throw new GameError(5, `Peak tower layer is not the next challenge layer (current ${state.layer}, requested ${target.layer})`);
    }
    const enemies = resolveEnemies(target);
    const targetPower = Number(target.row.fighting_power ?? 0);
    const encounter = {
      mission: { fight: target.fightTid },
      enemies,
      tables: missionTables,
      targetPower: Number.isFinite(targetPower) && targetPower > 0 ? targetPower : null
    };
    const mission = { missionId: target.layer, bossTid: 0 };
    const battle = reportBattle(codec, model, mission, request, fightAttributeTables, encounter, heroSkillMultipliers, now());
    const { simulation, ...battleReport } = battle;
    const report = {
      id: String(++fightIds),
      tid: String(target.fightTid),
      type: PEAK_TOWER_REPORT_TYPE,
      atk_role_id: String(model.state.roleId),
      def_role_id: '0',
      battle_list: [battleReport],
      time: String(Math.floor(now() / 1000)),
      final_result: simulation.result,
      finish: false,
      req: request.req,
      team_count: 101
    };
    const preview = peakTower.back(state, []);
    const stm = {
      result: simulation.result,
      stm_data: codec.pack('peak_tower_back', preview),
      exception: false
    };
    pending = {
      layer: target.layer,
      fightTid: target.fightTid,
      simulation,
      result: simulation.result,
      committed: false
    };
    lastSettlement = null;
    log({
      event: 'peak_tower_fight_started',
      layer: target.layer,
      fightTid: target.fightTid,
      reportType: report.type,
      targetPower,
      attackerCount: battleReport.atk_brief_lineup.team_list[0].fighter_list.length,
      defenderCount: battleReport.def_brief_lineup.team_list[0].fighter_list.length,
      actionCount: battleReport.action_list.length,
      rounds: simulation.overRound,
      result: simulation.result,
      committed: false
    });
    return {
      value: { stm, layer: target.layer, fightTid: target.fightTid, reportType: report.type },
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
      data
    };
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
