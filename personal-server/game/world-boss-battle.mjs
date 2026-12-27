import { GameError } from './hero-progression.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { readWorldBossTables } from '../config/world-boss-tables.mjs';
import { readWorldBossFightTables } from '../config/world-boss-fight-tables.mjs';
import { reportBattle } from './mission-fight-service.mjs';

export const WORLD_BOSS_REPORT_TYPE = 96;
const STM_TYPE_SYNC = 1;
// World Boss is a damage-challenge encounter: keep the battle defender HP
// large enough that players fight the full encounter instead of killing the
// static NpcAttr (94,485 HP) in round 1.
export const DEFAULT_WORLD_BOSS_BATTLE_HP = 100000000000000;

export function parseWorldBossFightRequest(tables, fightTables, request) {
  const outerFightTid = Number(request?.fight_tid ?? 0);
  if (!Number.isSafeInteger(outerFightTid) || outerFightTid <= 0) return null;
  const fight = fightTables.Fight?.get?.(outerFightTid);
  if (!fight || Number(fight.type ?? 0) !== WORLD_BOSS_REPORT_TYPE) return null;
  let boss = null;
  for (const row of tables.bosses.values()) {
    const tids = Array.isArray(row.fight_tid) ? row.fight_tid.map(Number) : [];
    if (tids.includes(outerFightTid)) {
      boss = row;
      break;
    }
  }
  if (!boss) return null;
  return { fightTid: outerFightTid, fight, boss };
}

export function sumSimulationDamage(simulation) {
  const defenderIds = new Set((simulation?.defenders ?? []).map(unit => Number(unit.id)));
  let total = 0;
  for (const event of simulation?.events ?? []) {
    if (!event || typeof event !== 'object') continue;
    if (event.kind === 'damage' && Array.isArray(event.harms)) {
      for (const harm of event.harms) {
        if (!harm || harm.dodged) continue;
        const aimId = Number(harm.aimId ?? harm.targetId ?? harm.target?.id ?? 0);
        if (defenderIds.size ? !defenderIds.has(aimId) : aimId < 200) continue;
        const amount = Number(harm.value ?? harm.damage ?? harm.harm ?? 0);
        if (Number.isFinite(amount) && amount > 0) total += Math.floor(amount);
      }
      continue;
    }
    const targetId = Number(event.targetId ?? event.target?.id ?? 0);
    if (defenderIds.size ? !defenderIds.has(targetId) : targetId < 200) continue;
    const amount = Number(event.damage ?? event.value ?? event.harm ?? 0);
    if (Number.isFinite(amount) && amount > 0) total += Math.floor(amount);
  }
  let hpLost = 0;
  for (const def of simulation?.defenders ?? []) {
    const lost = Math.max(0, Number(def.maxHp ?? def.max_hp ?? 0) - Number(def.hp ?? 0));
    hpLost += Math.floor(lost);
  }
  return Math.max(1, total, hpLost);
}

export function createWorldBossBattle({
  store,
  codec,
  worldBoss,
  rankService = null,
  tables = readWorldBossTables(),
  fightTables = readWorldBossFightTables(),
  missionTables = readMissionTables(),
  attributeTables = readAttributeTables(),
  now = Date.now,
  logger = () => {}
}) {
  const log = event => { try { logger({ service: 'world_boss_battle', ...event }); } catch {} };
  let pending = null;
  let lastSettlement = null;
  let fightIds = 0;

  function matches(request) {
    try {
      return Boolean(parseWorldBossFightRequest(tables, fightTables, request));
    } catch {
      return false;
    }
  }

  function start(request, { attributeTables: fightAttributeTables = attributeTables, heroSkillMultipliers } = {}) {
    const target = parseWorldBossFightRequest(tables, fightTables, request);
    if (!target) throw new GameError(1, 'Invalid world boss fight request');
    const model = store.read();
    const defTeams = Array.isArray(target.fight.def_team) && target.fight.def_team.length
      ? target.fight.def_team.map(Number)
      : [];
    if (!defTeams.length) {
      throw new GameError(5, `World boss fight ${target.fightTid} has no configured defender team`);
    }

    const reqLineups = Array.isArray(request?.lineup_list) && request.lineup_list.length
      ? request.lineup_list
      : [null];
    const waveCount = Math.min(defTeams.length, Math.max(1, reqLineups.length));
    const battleReports = [];
    let totalDamage = 0;
    let totalActions = 0;
    let totalRounds = 0;
    let attackerCount = 0;
    let defenderCount = 0;

    const defenderTotalHp = Math.max(DEFAULT_WORLD_BOSS_BATTLE_HP, Number(target.boss.base_hp ?? 0));
    for (let i = 0; i < waveCount; i++) {
      const waveFight = { ...target.fight, def_team: [defTeams[i]] };
      const encounter = {
        mission: { fight: target.fightTid },
        fight: waveFight,
        fightTables,
        tables: missionTables,
        defenderTotalHp
      };
      const waveRequest = reqLineups[i]
        ? { ...request, lineup_list: [reqLineups[i]] }
        : request;
      const mission = { missionId: Number(target.boss.tid), bossTid: Number(target.boss.tid) };
      const battle = reportBattle(codec, model, mission, waveRequest, fightAttributeTables, encounter, heroSkillMultipliers, now());
      const { simulation, ...battleReport } = battle;
      battleReports.push(battleReport);
      totalDamage += sumSimulationDamage(simulation);
      totalActions += battleReport.action_list.length;
      totalRounds += Number(simulation.overRound ?? 0);
      attackerCount += battleReport.atk_brief_lineup?.team_list?.[0]?.fighter_list?.length ?? 0;
      defenderCount += battleReport.def_brief_lineup?.team_list?.[0]?.fighter_list?.length ?? 0;
    }

    const reportType = Number(target.fight.type ?? WORLD_BOSS_REPORT_TYPE);
    const settleType = Number(request?.stm_type ?? 0);
    const syncSettlement = settleType === STM_TYPE_SYNC;
    const teamCount = waveCount * 100 + waveCount;
    const report = {
      id: String(++fightIds),
      tid: String(target.fightTid),
      type: reportType,
      atk_role_id: String(model.state.roleId),
      def_role_id: '0',
      battle_list: battleReports,
      time: String(Math.floor(now() / 1000)),
      final_result: 1,
      finish: syncSettlement,
      req: request.req ?? Buffer.alloc(0),
      team_count: teamCount
    };

    if (syncSettlement) {
      const settled = worldBoss.recordFight({ boss: target.boss, damage: totalDamage });
      try { rankService?.synchronize?.(); } catch {}
      const stm = {
        result: 1,
        stm_data: settled.data,
        exception: false
      };
      pending = null;
      lastSettlement = {
        value: { stm, bossTid: Number(target.boss.tid), damage: totalDamage, isEffectAtk: settled.value.isEffectAtk, changes: settled.value.changes },
        data: codec.pack('pb_fight_settlement_response', { stm })
      };
      log({
        event: 'world_boss_fight_started',
        bossTid: Number(target.boss.tid),
        fightTid: target.fightTid,
        reportType,
        settleType,
        waves: waveCount,
        attackerCount,
        defenderCount,
        actionCount: totalActions,
        rounds: totalRounds,
        damage: totalDamage,
        committed: true,
        isEffectAtk: settled.value.isEffectAtk
      });
      return {
        value: { stm, bossTid: Number(target.boss.tid), fightTid: target.fightTid, reportType, damage: totalDamage, committed: true },
        data: codec.pack('pb_fight_response', { report, rsp: {}, stm }),
        report
      };
    }

    const preview = worldBoss.previewFightResponse(target.boss, totalDamage);
    const stm = {
      result: 1,
      stm_data: codec.pack('pb_world_boss_atk_back', preview),
      exception: false
    };
    pending = {
      boss: target.boss,
      fightTid: target.fightTid,
      damage: totalDamage,
      committed: false
    };
    lastSettlement = null;
    log({
      event: 'world_boss_fight_started',
      bossTid: Number(target.boss.tid),
      fightTid: target.fightTid,
      reportType,
      settleType,
      waves: waveCount,
      attackerCount,
      defenderCount,
      actionCount: totalActions,
      rounds: totalRounds,
      damage: totalDamage,
      committed: false
    });
    return {
      value: { stm, bossTid: Number(target.boss.tid), fightTid: target.fightTid, reportType, damage: totalDamage, committed: false },
      data: codec.pack('pb_fight_response', { report, rsp: {}, stm }),
      report
    };
  }

  function settlement(bytes) {
    if (bytes && bytes.length) {
      const req = codec.unpack('pb_fight_settlement_request', bytes);
      if (Number(req?.fight_type ?? 0) !== WORLD_BOSS_REPORT_TYPE) {
        throw new GameError(1, 'Settlement fight type does not match world boss');
      }
    }
    if (!pending) {
      if (lastSettlement) return lastSettlement;
      throw new GameError(1, 'No pending world boss settlement');
    }
    if (pending.committed) return lastSettlement;
    const settled = worldBoss.recordFight({ boss: pending.boss, damage: pending.damage });
    try { rankService?.synchronize?.(); } catch {}
    const stm = {
      result: 1,
      stm_data: settled.data,
      exception: false
    };
    const data = codec.pack('pb_fight_settlement_response', { stm });
    pending.committed = true;
    lastSettlement = {
      value: { stm, bossTid: Number(pending.boss.tid), damage: pending.damage, isEffectAtk: settled.value.isEffectAtk, changes: settled.value.changes },
      data
    };
    log({
      event: 'world_boss_fight_settled',
      bossTid: Number(pending.boss.tid),
      fightTid: pending.fightTid,
      damage: pending.damage,
      isEffectAtk: settled.value.isEffectAtk,
      changes: settled.value.changes.length
    });
    return lastSettlement;
  }

  function exit() {
    if (pending && !pending.committed) lastSettlement = null;
    if (pending) {
      log({
        event: 'world_boss_fight_exited',
        bossTid: Number(pending.boss.tid),
        fightTid: pending.fightTid,
        committed: pending.committed
      });
    }
    pending = null;
  }

  return {
    matches,
    start,
    settlement,
    exit,
    hasPending: () => Boolean(pending && !pending.committed),
    hasLastSettlement: () => Boolean(lastSettlement)
  };
}
