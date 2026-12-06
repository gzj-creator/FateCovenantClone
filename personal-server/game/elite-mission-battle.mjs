import { GameError } from './hero-progression.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { readEliteMissionFightTables } from '../config/elite-mission-fight-tables.mjs';
import { reportBattle, requestedTeamIndices } from './mission-fight-service.mjs';
import { configuredAwards, ensureTables, readModule, writeModule } from './elite-mission-service.mjs';
import { consumeResources, grantResources } from './resources.mjs';
import { energyMaxForRole, refreshEnergyResources } from './energy.mjs';
import { hasBit, rawBitBlock, readRawBitBlock, setBit } from './bit-block.mjs';
import { BATTLE_RESULT } from './battle-engine.mjs';

// Elite mission (噩梦之旅 / 精英任务) battles. The client opens the normal
// FightScene for both entries: EliteMissionMgr.AttackMission sends
// pb_fight_request.req = EncodePB('pb_elite_mission_req', { mission_id }) and
// EliteMissionMgr.AttackBoss sends { boss_id }. AttackResult then decodes
// stm.stm_data as pb_elite_mission_back. Normal battles use STM_TYPE_ASYNC (0)
// and commit on 207; instant-kill battles use STM_TYPE_SYNC (1) and commit on
// 201 with report.finish = true.
const WIN = BATTLE_RESULT.WIN;
const LOSE = BATTLE_RESULT.LOSE;
const STM_TYPE_SYNC = 1;

// FightTable.Fight rows for elite stages ship as type 6; bosses 1..10 ship as
// type 114 and bosses 11..90 ship as type 6. Both TypeClient rows use
// multi_fight_model = 0 (MULTI_FIGHT_ORDER). The report advertises the fight
// row's exact type id so the client selects the matching TypeClient config.
const STAGE_REPORT_TYPE = 6;
const BOSS_REPORT_TYPE = 114;
const CLEAR_CLAIM_TYPE = 'elite_mission_clear';
const BOSS_CLAIM_TYPE = 'elite_mission_boss';

function bytesOf(value) {
  if (!value) return Buffer.alloc(0);
  return Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(String(value), 'base64');
}

function sameBytes(left, right) {
  return bytesOf(left).equals(bytesOf(right));
}

// pb_elite_mission_req { uint64 mission_id = 1; int32 boss_id = 2 }
// The journey payload (mission_fight_req) reuses the low field numbers for
// chapter_tid/section_idx, so a fight is only treated as an elite fight when the
// elite decode names one target and the journey decode names no mission.
function parseRequest(codec, request) {
  const bytes = bytesOf(request?.req);
  if (!bytes.length) return null;
  let elite;
  try {
    elite = codec.unpack('pb_elite_mission_req', bytes);
  } catch {
    return null;
  }
  const missionId = Number(elite?.mission_id ?? 0), bossId = Number(elite?.boss_id ?? 0);
  if (!Number.isSafeInteger(missionId) || !Number.isSafeInteger(bossId)) return null;
  try {
    if (Number(codec.unpack('mission_fight_req', bytes)?.mission_id ?? 0) > 0) return null;
  } catch {
    return null;
  }
  if (missionId > 0 && bossId > 0) return null;
  if (missionId > 0) return { kind: 'stage', id: missionId };
  if (bossId > 0) return { kind: 'boss', id: bossId };
  return null;
}

export function createEliteMissionBattle({
  store,
  codec,
  tables = readGameTables(),
  fightTables = readEliteMissionFightTables(),
  missionTables = readMissionTables(),
  attributeTables = readAttributeTables(),
  now = Date.now,
  logger = () => {},
  enemyProvider = null
}) {
  const log = event => { try { logger({ service: 'elite_mission_battle', ...event }); } catch {} };
  let pending = null, lastSettlement = null, fightIds = 0;

  const eliteTable = () => {
    if (!(tables?.EliteMission instanceof Map)) throw new GameError(5, 'Elite mission configuration is unavailable');
    return tables.EliteMission;
  };
  const stageConfig = id => eliteTable().get(Number(id));
  const progressIndex = info => Number(stageConfig(info?.mission_id)?.index ?? 0);
  const progressChapter = info => Number(stageConfig(info?.mission_id)?.belong_chapter ?? 0);
  const chapterLastIndex = chapterId => {
    let max = 0;
    for (const row of eliteTable().values()) {
      if (Number(row.belong_chapter) === Number(chapterId)) {
        const idx = Number(row.index ?? 0);
        if (idx > max) max = idx;
      }
    }
    return max;
  };

  // EliteMissionTable.Base row 1 owns the challenge price next to the red-dot
  // and boss-power settings of the same screen: cost_item 100012900 (stamina),
  // cost_num 5. The journey tables use the same item through SweepConst, so the
  // elite challenge reuses the ordinary stamina refresh/cap path.
  function staminaCost() {
    const base = tables.Base?.get(1);
    const item = Number(base?.cost_item), amount = Number(base?.cost_num);
    if (!Number.isSafeInteger(item) || item <= 0 || !Number.isSafeInteger(amount) || amount <= 0) {
      throw new GameError(5, 'Elite mission stamina configuration is invalid');
    }
    return [item, amount];
  }

  function assertStamina(model) {
    const refreshed = structuredClone(model);
    refreshEnergyResources(refreshed, { missionTables, now });
    const [item, amount] = staminaCost();
    if (BigInt(refreshed.resources.get(String(item))?.num ?? 0) < BigInt(amount)) {
      throw new GameError(301, 'Insufficient resource');
    }
  }

  function resolveTarget(info, target) {
    if (target.kind === 'boss') {
      const boss = tables.Boss?.get(target.id);
      if (!boss) throw new GameError(5, 'Elite boss configuration is missing');
      const fightTid = Number(boss.fight);
      if (!Number.isSafeInteger(fightTid) || fightTid <= 0) throw new GameError(5, 'Elite boss fight configuration is missing');
      const openChapter = Number(boss.open_chapter ?? 0);
      if (!Number.isSafeInteger(openChapter) || openChapter < 0) throw new GameError(5, 'Elite boss chapter gate is not configured');
      const curChapter = progressChapter(info);
      if (openChapter > curChapter) throw new GameError(5, 'Elite boss is not open');
      if (openChapter > 0 && curChapter === openChapter) {
        const lastIdx = chapterLastIndex(openChapter);
        if (lastIdx > 0 && progressIndex(info) < lastIdx) throw new GameError(5, 'Elite boss is not open');
      }
      return {
        kind: 'boss', row: boss, missionId: target.id, fightTid, reportType: BOSS_REPORT_TYPE,
        awards: configuredAwards(boss, 'Elite boss'), claimType: BOSS_CLAIM_TYPE, claimKey: String(target.id)
      };
    }
    const row = stageConfig(target.id);
    if (!row) throw new GameError(5, 'Elite mission configuration is missing');
    if (!tables.Chapter?.get(Number(row.belong_chapter))) throw new GameError(5, 'Elite mission chapter configuration is missing');
    const targetIndex = Number(row.index);
    if (!Number.isSafeInteger(targetIndex) || targetIndex <= 0) throw new GameError(5, 'Elite mission progression configuration is invalid');
    const currentIndex = progressIndex(info);
    if (currentIndex > 0) {
      // The cursor is the furthest selectable stage (87001 enforces the same
      // rule), so only a cleared stage or its immediate successor may fight.
      if (targetIndex > currentIndex + 1) throw new GameError(5, 'Elite mission is not unlocked');
    } else {
      const firstIndex = Math.min(...[...eliteTable().values()].map(value => Number(value.index)).filter(Number.isSafeInteger));
      if (targetIndex !== firstIndex) throw new GameError(5, 'Elite mission is not unlocked');
    }
    const fightTid = Number(row.fight);
    if (!Number.isSafeInteger(fightTid) || fightTid <= 0) throw new GameError(5, 'Elite mission fight configuration is missing');
    return {
      kind: 'stage', row, missionId: target.id, fightTid, reportType: STAGE_REPORT_TYPE, index: targetIndex,
      awards: configuredAwards(row, 'Elite mission'), claimType: CLEAR_CLAIM_TYPE, claimKey: String(target.id)
    };
  }

  // Shipped FightTable shards (Fight 1500..1504/1590, Team 1500..1593, Fighter
  // 150/159) provide all 4,675 elite stage and boss encounters. An explicit
  // enemyProvider override is honored first for isolated unit tests; when
  // neither enemyProvider nor fightTables resolves the fight, refuse cleanly.
  function resolveEncounter(target) {
    if (enemyProvider) {
      let enemies = null;
      try {
        enemies = enemyProvider(target.fightTid, target.row);
      } catch (error) {
        if (error instanceof GameError) throw error;
        throw new GameError(5, 'Elite mission enemy configuration is missing');
      }
      if (!Array.isArray(enemies) || enemies.length === 0 || enemies.length > 6) {
        throw new GameError(5, 'Elite mission enemy configuration is missing');
      }
      const ids = enemies.map(Number);
      if (ids.some(id => !Number.isSafeInteger(id) || id <= 0)) {
        throw new GameError(5, 'Elite mission enemy configuration is missing');
      }
      return { mission: { fight: target.fightTid }, enemies: ids, tables: missionTables, fallback: null };
    }
    const fight = fightTables?.Fight instanceof Map ? fightTables.Fight.get(target.fightTid) : null;
    if (!fight || !Array.isArray(fight.def_team) || !fight.def_team.length) {
      throw new GameError(5, 'Elite mission enemy configuration is missing');
    }
    return { mission: { fight: target.fightTid }, fight, fightTables, tables: missionTables };
  }

  function simulateEncounter(model, resolved, mission, request, fightAttributeTables, encounter, heroSkillMultipliers, at) {
    const defTeams = Array.isArray(encounter.fight?.def_team) ? encounter.fight.def_team : [];
    if (defTeams.length <= 1) {
      const battle = reportBattle(codec, model, mission, request, fightAttributeTables, encounter, heroSkillMultipliers, at);
      const { simulation, ...battleReport } = battle;
      return {
        battleList: [battleReport],
        finalResult: simulation.result,
        teamCount: 101,
        rounds: simulation.overRound,
        actionCount: battleReport.action_list.length,
        attackerCount: battleReport.atk_brief_lineup.team_list[0].fighter_list.length,
        enemyCount: battleReport.def_brief_lineup.team_list[0].fighter_list.length
      };
    }

    // MULTI_FIGHT_ORDER (multi_fight_model = 0):
    // - When attacker team count equals defender team count (2v2, 3v3, 4v4
    //   chapters and bosses 11..30), pair team i vs wave i and require every
    //   pair to win (stop on first loss so FightReportKit.GetFailTeamIdx points
    //   to the failing team).
    // - When counts differ (e.g. bosses 1..10: 1 player team vs 2 boss waves;
    //   bosses 31..90: 3 player teams vs 4 boss waves), run a sequential
    //   gauntlet advancing defIdx on win and atkIdx on loss.
    const atkTeamIds = requestedTeamIndices(model, request, encounter.fight?.lineup ?? 1);
    if (!atkTeamIds.length) throw new GameError(5, 'Journey lineup is missing');
    const atkCount = atkTeamIds.length;
    const defCount = defTeams.length;
    const battleList = [];
    let rounds = 0;
    let actionCount = 0;
    let finalResult = LOSE;

    if (atkCount === defCount) {
      finalResult = WIN;
      for (let i = 0; i < defCount; i += 1) {
        const atkTeamIndex = atkTeamIds[i];
        const defTeamIndex = i + 1;
        const battle = reportBattle(codec, model, mission, request, fightAttributeTables, {
          ...encounter,
          atkTeamIndex,
          defTeamIndex,
          seedKey: `${resolved.missionId}:${atkTeamIndex}:${defTeamIndex}`
        }, heroSkillMultipliers, at);
        const { simulation, ...battleReport } = battle;
        battleList.push(battleReport);
        rounds += simulation.overRound;
        actionCount += battleReport.action_list.length;
        if (simulation.result !== WIN) {
          finalResult = simulation.result;
          break;
        }
      }
    } else {
      let ai = 0, di = 0;
      while (ai < atkCount && di < defCount) {
        const atkTeamIndex = atkTeamIds[ai];
        const defTeamIndex = di + 1;
        const battle = reportBattle(codec, model, mission, request, fightAttributeTables, {
          ...encounter,
          atkTeamIndex,
          defTeamIndex,
          seedKey: `${resolved.missionId}:${atkTeamIndex}:${defTeamIndex}`
        }, heroSkillMultipliers, at);
        const { simulation, ...battleReport } = battle;
        battleList.push(battleReport);
        rounds += simulation.overRound;
        actionCount += battleReport.action_list.length;
        if (simulation.result === WIN) di += 1;
        else ai += 1;
      }
      finalResult = di === defCount ? WIN : LOSE;
    }

    return {
      battleList,
      finalResult,
      teamCount: atkCount * 100 + defCount,
      rounds,
      actionCount,
      attackerCount: battleList[0]?.atk_brief_lineup?.team_list?.[0]?.fighter_list?.length ?? 0,
      enemyCount: battleList[0]?.def_brief_lineup?.team_list?.[0]?.fighter_list?.length ?? 0
    };
  }

  function missionBack(info, resolved, res) {
    return {
      mission_info: {
        mission_id: String(info.mission_id ?? '0'),
        boss_bin: info.boss_bin ?? Buffer.alloc(0),
        box_award_bin: info.box_award_bin ?? Buffer.alloc(0),
        difficulty: info.difficulty ?? undefined
      },
      res,
      is_boss: resolved?.kind === 'boss',
      boss_tid: resolved?.kind === 'boss' ? resolved.missionId : 0
    };
  }

  function matches(request) {
    try {
      const target = request ? parseRequest(codec, request) : null;
      if (!target) return false;
      const outerFightTid = Number(request?.fight_tid ?? 0);
      if (Number.isSafeInteger(outerFightTid) && outerFightTid > 0) {
        const expectedFightTid = target.kind === 'boss'
          ? Number(tables.Boss?.get?.(target.id)?.fight ?? 0)
          : Number(tables.EliteMission?.get?.(target.id)?.fight ?? 0);
        if (expectedFightTid <= 0 || expectedFightTid !== outerFightTid) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  function claimed(db, roleId, claimType, claimKey) {
    return Boolean(db.prepare('SELECT 1 FROM reward_claims WHERE role_id=? AND claim_type=? AND claim_key=?')
      .get(roleId, claimType, claimKey));
  }

  function commitPending(targetPending) {
    const snapshot = readModule(store.read(), codec);
    const expectedMissionId = String(snapshot.info.mission_id ?? '0');
    const expectedBossBin = bytesOf(snapshot.info.boss_bin);
    let nextBossBin = null;
    if (targetPending.kind === 'boss' && targetPending.result === WIN && !hasBit(readRawBitBlock(expectedBossBin), targetPending.missionId)) {
      nextBossBin = rawBitBlock(setBit(readRawBitBlock(expectedBossBin), targetPending.missionId));
    }
    const committed = store.transaction((model, db) => {
      ensureTables(db);
      const { info } = readModule(model, codec);
      if (String(info.mission_id ?? '0') !== expectedMissionId || !sameBytes(info.boss_bin, expectedBossBin)) {
        throw new GameError(1, 'Elite mission data changed; retry settlement');
      }
      const [item, amount] = staminaCost();
      refreshEnergyResources(model, { missionTables, now });
      const spent = consumeResources(model, [[item, amount]], 301, {
        codec,
        now,
        energyMax: tid => energyMaxForRole(missionTables, tid, model.role?.level)
      });
      let changes = spent.changes;
      let newlyCleared = false, awarded = false;
      if (targetPending.result === WIN) {
        if (targetPending.kind === 'boss' && nextBossBin) info.boss_bin = nextBossBin;
        if (targetPending.kind === 'stage' && targetPending.index > progressIndex(info)) {
          info.mission_id = String(targetPending.missionId);
          newlyCleared = true;
        }
        if (!claimed(db, model.state.roleId, targetPending.claimType, targetPending.claimKey)) {
          db.prepare('INSERT INTO reward_claims VALUES (?,?,?,?)').run(
            model.state.roleId, targetPending.claimType, targetPending.claimKey,
            new Date(Math.floor(now() / 1000) * 1000).toISOString()
          );
          const reward = grantResources(model, targetPending.awards, tables);
          changes = [...changes, ...reward.changes];
          awarded = true;
        }
      }
      writeModule(model, codec, info);
      const res = { changes, is_overflow: false };
      const back = missionBack(info, targetPending, res);
      const stm = { result: targetPending.result, stm_data: codec.pack('pb_elite_mission_back', back), exception: false };
      const data = codec.pack('pb_fight_settlement_response', { stm });
      return {
        value: { stm, mission: info, isBoss: targetPending.kind === 'boss', newlyCleared, awarded, changes },
        stm,
        data
      };
    });
    targetPending.committed = true;
    lastSettlement = { value: committed.value, data: committed.data };
    log({
      event: 'elite_mission_fight_committed',
      kind: targetPending.kind,
      missionId: targetPending.missionId,
      result: targetPending.result,
      newlyCleared: committed.value.newlyCleared,
      awarded: committed.value.awarded,
      changes: committed.value.changes.length
    });
    return lastSettlement;
  }

  function start(request, { attributeTables: fightAttributeTables = attributeTables, heroSkillMultipliers } = {}) {
    const target = parseRequest(codec, request);
    if (!target) throw new GameError(1, 'Invalid elite mission fight request');
    const model = store.read();
    const { info } = readModule(model, codec);
    const resolved = resolveTarget(info, target);
    assertStamina(model);
    const encounter = resolveEncounter(resolved);
    const mission = { missionId: resolved.missionId, bossTid: resolved.kind === 'boss' ? resolved.missionId : 0 };
    const at = now();
    const outcome = simulateEncounter(model, resolved, mission, request, fightAttributeTables, encounter, heroSkillMultipliers, at);
    const reportType = Number(encounter.fight?.type ?? resolved.reportType);
    const settleType = Number(request.stm_type ?? 0);
    const syncSettlement = settleType === STM_TYPE_SYNC;
    const report = {
      id: String(++fightIds),
      tid: String(resolved.fightTid),
      type: reportType,
      atk_role_id: String(model.state.roleId),
      def_role_id: '0',
      battle_list: outcome.battleList,
      time: String(Math.floor(at / 1000)),
      final_result: outcome.finalResult,
      // FightMgr requests pb_fight_settlement_request (207) only when the report
      // is unfinished; STM_TYPE_SYNC (1) settles immediately on 201.
      finish: syncSettlement,
      req: request.req,
      team_count: outcome.teamCount
    };
    pending = { ...resolved, result: outcome.finalResult, committed: false };
    lastSettlement = null;
    let stm;
    let responseMission = info;
    if (syncSettlement) {
      const settled = commitPending(pending);
      stm = settled.value.stm;
      responseMission = settled.value.mission;
    } else {
      const preview = missionBack(info, resolved, { changes: [], is_overflow: false });
      stm = { result: outcome.finalResult, stm_data: codec.pack('pb_elite_mission_back', preview), exception: false };
    }
    log({
      event: 'elite_mission_fight_started',
      kind: resolved.kind,
      missionId: resolved.missionId,
      fightTid: resolved.fightTid,
      reportType: report.type,
      previousMissionId: Number(info.mission_id ?? 0),
      settleType,
      requestFightTid: Number(request.fight_tid ?? 0),
      battleCount: outcome.battleList.length,
      teamCount: outcome.teamCount,
      enemyCount: outcome.enemyCount,
      attackerCount: outcome.attackerCount,
      actionCount: outcome.actionCount,
      rounds: outcome.rounds,
      result: outcome.finalResult,
      committed: syncSettlement
    });
    return {
      value: { stm, mission: responseMission, isBoss: resolved.kind === 'boss', bossTid: mission.bossTid },
      data: codec.pack('pb_fight_response', { report, rsp: {}, stm }),
      report
    };
  }

  async function settlement() {
    if (!pending) {
      if (lastSettlement) return lastSettlement;
      throw new GameError(1, 'No pending elite mission settlement');
    }
    if (pending.committed) return lastSettlement;
    return commitPending(pending);
  }

  function exit() {
    if (pending && !pending.committed) lastSettlement = null;
    if (pending) log({ event: 'elite_mission_fight_exited', kind: pending.kind, missionId: pending.missionId, result: pending.result, committed: pending.committed });
    pending = null;
    lastSettlement = null;
  }

  return {
    matches,
    start,
    settlement,
    exit,
    hasPending: () => Boolean(pending)
  };
}
