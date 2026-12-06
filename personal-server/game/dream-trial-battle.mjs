import { GameError } from './hero-progression.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { readMinigameActTables } from '../config/minigame-act-tables.mjs';
import { readDreamTrialFightTables } from '../config/dream-trial-fight-tables.mjs';
import { grantResources } from './resources.mjs';
import { reportBattle } from './mission-fight-service.mjs';

export const DREAM_TRIAL_REPORT_TYPE = 203;
const STM_TYPE_SYNC = 1;
const DEFAULT_BOSS_BATTLE_HP = 100000000000000;

function bytesOf(value) {
  if (!value) return Buffer.alloc(0);
  return Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(String(value), 'base64');
}

function beijingDayStart(nowSec) {
  const offset = 8 * 3600 - 5 * 3600;
  return Math.floor((nowSec + offset) / 86400) * 86400 - offset;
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

export function scoreForDreamTrialDamage(dreamTables, harmType, damage) {
  const dmg = Math.max(0, Math.floor(Number(damage) || 0));
  const rows = (dreamTables.Damage?.rows ?? [])
    .filter(r => Number(r.type) === Number(harmType))
    .sort((a, b) => Number(a.hit_Interval?.[0] ?? 0) - Number(b.hit_Interval?.[0] ?? 0));
  if (!rows.length) return { score: 0, lostHp: 0 };
  let matched = rows[0];
  for (const row of rows) {
    const low = Number(row.hit_Interval?.[0] ?? 0);
    const high = Number(row.hit_Interval?.[1] ?? Number.MAX_SAFE_INTEGER);
    if (dmg >= low && dmg <= high) {
      matched = row;
      break;
    }
    if (dmg >= low) matched = row;
  }
  const basePoints = Number(matched.base_points ?? 0);
  const moreDamage = Number(matched.more_damage ?? 0);
  const moreValue = Number(matched.more_value ?? 0);
  const low = Number(matched.hit_Interval?.[0] ?? 0);
  const extra = moreDamage > 0 && dmg > low ? Math.floor((dmg - low) / moreDamage) * moreValue : 0;
  const lostHp = Number(matched.harm?.[0] ?? 0);
  return { score: Math.max(0, basePoints + extra), lostHp: Math.max(0, lostHp) };
}

export function parseDreamTrialFightRequest(dreamTables, codec, request) {
  const outerFightTid = Number(request?.fight_tid ?? 0);
  if (!Number.isSafeInteger(outerFightTid) || outerFightTid <= 0) return null;
  const monsterByFight = (dreamTables.Monster?.rows ?? []).find(r => Number(r.fight_tid) === outerFightTid);
  if (!monsterByFight) return null;
  const reqBytes = bytesOf(request?.req);
  if (!reqBytes.length) return null;
  let req;
  try {
    req = codec.unpack('pb_dream_trial_challenge_boss_req', reqBytes);
  } catch {
    return null;
  }
  const activityId = Number(req?.activity_id ?? 0);
  const bossId = Number(req?.boss_id ?? monsterByFight.tid);
  if (!Number.isSafeInteger(activityId) || activityId <= 0) return null;
  const monster = dreamTables.Monster?.byTid?.get(bossId) ?? monsterByFight;
  if (Number(monster.fight_tid) !== outerFightTid) return null;
  const version = dreamTables.Version?.byTid?.get(Number(monster.belong)) ?? dreamTables.Version?.rows?.[0];
  return { activityId, bossId: Number(monster.tid), fightTid: outerFightTid, monster, version };
}

function readDreamState(db, roleId, key) {
  db.exec(`CREATE TABLE IF NOT EXISTS minigame_act_state (
    role_id INTEGER NOT NULL,
    act_key TEXT NOT NULL,
    kind TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(role_id, act_key, kind)
  )`);
  const row = db.prepare("SELECT data FROM minigame_act_state WHERE role_id=? AND act_key=? AND kind='main'")
    .get(Number(roleId), key);
  if (!row?.data) return {};
  try { return JSON.parse(row.data); } catch { return {}; }
}

function writeDreamState(db, roleId, key, state, nowSec) {
  db.prepare(`INSERT OR REPLACE INTO minigame_act_state (role_id, act_key, kind, data, updated_at)
    VALUES (?, ?, 'main', ?, ?)`)
    .run(Number(roleId), key, JSON.stringify(state), nowSec);
}

function toRoleData(state) {
  const damageList = Object.entries(state.boss_damages ?? {}).map(([bossId, dmg]) => ({
    boss_id: String(bossId),
    damage: String(Math.max(0, Math.floor(Number(dmg) || 0)))
  }));
  return {
    version: Number(state.version ?? 0),
    challenge_score: String(Math.max(0, Math.floor(Number(state.challenge_score ?? 0)))),
    seize_score: String(Math.max(0, Math.floor(Number(state.seize_score ?? 0)))),
    challenge_times: String(Math.max(0, Math.floor(Number(state.challenge_times ?? 0)))),
    last_challenge_time: String(Math.max(0, Math.floor(Number(state.last_challenge_time ?? 0)))),
    raided_times: String(Math.max(0, Math.floor(Number(state.raided_times ?? 0)))),
    last_update_time: String(Math.max(0, Math.floor(Number(state.last_update_time ?? 0)))),
    rob_times: String(Math.max(0, Math.floor(Number(state.rob_times ?? 0)))),
    last_rob_time: String(Math.max(0, Math.floor(Number(state.last_rob_time ?? 0)))),
    enemy_list: (state.enemy_list ?? []).map(String),
    report_list: state.report_list ?? [],
    damage_list: damageList
  };
}

function rankSnapshotFor(rankService, rankId, roleId, fallbackValue = 0) {
  if (!rankService || !rankId) {
    return { id: String(roleId), rank_id: Number(rankId ?? 0), rank: 0, value: String(fallbackValue) };
  }
  try {
    const view = rankService.queryBoard?.(Number(rankId), { roleId: Number(roleId) });
    if (view?.selfRank) {
      return {
        id: String(roleId),
        rank_id: Number(rankId),
        rank: Number(view.selfRank.rank ?? 0),
        value: String(view.selfRank.value ?? fallbackValue)
      };
    }
  } catch {}
  return { id: String(roleId), rank_id: Number(rankId), rank: 0, value: String(fallbackValue) };
}

export function createDreamTrialBattle({
  store,
  codec,
  rankService = null,
  gameTables = readGameTables(),
  dreamTables = readMinigameActTables().dreamTrial,
  fightTables = readDreamTrialFightTables(),
  missionTables = readMissionTables(),
  attributeTables = readAttributeTables(),
  now = Date.now,
  logger = () => {}
}) {
  const log = event => { try { logger({ service: 'dream_trial_battle', ...event }); } catch {} };
  let pending = null;
  let lastSettlement = null;
  let fightIds = 0;

  function matches(request) {
    try {
      return Boolean(parseDreamTrialFightRequest(dreamTables, codec, request));
    } catch {
      return false;
    }
  }

  function buildEncounter(target) {
    const fight = fightTables.Fight.get(target.fightTid);
    if (!fight) throw new GameError(5, `DreamTrial fight configuration is missing (${target.fightTid})`);
    const attrHp = (target.monster.attr ?? []).find(pair => Number(pair?.[0]) === 1)?.[1];
    const defenderTotalHp = Math.max(1, Number(attrHp ?? DEFAULT_BOSS_BATTLE_HP));
    return {
      mission: { fight: target.fightTid },
      fight,
      fightTables,
      tables: missionTables,
      defenderTotalHp
    };
  }

  function commitResult(target, turnDamage) {
    const nowSec = Math.floor(Number(now()) / 1000);
    const dayStart = beijingDayStart(nowSec);
    const constRow = dreamTables.Const?.rows?.[0] ?? {};
    const harmType = Number(target.version?.harm_type ?? target.monster.belong ?? 1);
    const { score: scoreGain, lostHp } = scoreForDreamTrialDamage(dreamTables, harmType, turnDamage);
    const awards = Array.isArray(target.version?.award) ? target.version.award.map(([id, n]) => [Number(id), Number(n)]) : [];
    const playerRankId = Number(target.version?.player_rank ?? 0);

    return store.transaction((model, db) => {
      const roleId = Number(model.state.roleId);
      const key = 'dream:' + target.activityId;
      const state = readDreamState(db, roleId, key);
      const prevScore = Number(state.challenge_score ?? 0);
      const preRank = rankSnapshotFor(rankService, playerRankId, roleId, prevScore);

      if (Number(state.last_update_time ?? 0) < dayStart) {
        state.challenge_times = 0;
        state.rob_times = 0;
        state.raided_times = 0;
      }
      state.version = Number(target.version?.tid ?? target.monster.belong ?? state.version ?? 1);
      state.challenge_times = Number(state.challenge_times ?? 0) + 1;
      state.challenge_score = prevScore + scoreGain;
      state.last_challenge_time = nowSec;
      state.last_update_time = nowSec;
      state.boss_damages = { ...(state.boss_damages ?? {}) };
      const bossKey = String(target.bossId);
      state.boss_damages[bossKey] = Number(state.boss_damages[bossKey] ?? 0) + Math.max(0, Math.floor(turnDamage));
      state.boss_lost_hp = { ...(state.boss_lost_hp ?? {}) };
      state.boss_lost_hp[bossKey] = Number(state.boss_lost_hp[bossKey] ?? 0) + lostHp;
      writeDreamState(db, roleId, key, state, nowSec);

      const res = awards.length ? grantResources(model, awards, gameTables, { codec }) : { changes: [] };

      if (rankService && playerRankId > 0 && typeof rankService.recordScore === 'function') {
        try {
          rankService.recordScore({
            rankId: playerRankId,
            participantId: String(roleId),
            serverId: Number(model.state.serverId ?? 1),
            value: state.challenge_score,
            db
          });
        } catch {}
      }
      const afterRank = rankSnapshotFor(rankService, playerRankId, roleId, state.challenge_score);
      const roleData = toRoleData(state);
      const stmData = codec.pack('pb_dream_trial_challenge_boss_rsp', {
        act_info: roleData,
        res,
        pre_self_rank_info: preRank,
        after_self_rank_info: afterRank,
        damage: String(Math.max(0, Math.floor(turnDamage))),
        activity_id: String(target.activityId)
      });
      return { stmData, scoreGain, totalScore: state.challenge_score, challengeTimes: state.challenge_times };
    });
  }

  function start(request, { attributeTables: fightAttributeTables = attributeTables, heroSkillMultipliers } = {}) {
    const target = parseDreamTrialFightRequest(dreamTables, codec, request);
    if (!target) throw new GameError(1, 'Invalid dream trial fight request');
    const model = store.read();
    const encounter = buildEncounter(target);
    const mission = { missionId: target.bossId, bossTid: target.bossId };
    const battle = reportBattle(codec, model, mission, request, fightAttributeTables, encounter, heroSkillMultipliers, Number(now()));
    const { simulation, ...battleReport } = battle;
    const turnDamage = computeTurnDamage(simulation);
    const reportType = Number(encounter.fight?.type ?? DREAM_TRIAL_REPORT_TYPE);
    const settleType = Number(request?.stm_type ?? 0);
    const isSync = settleType === STM_TYPE_SYNC;
    const id = String(++fightIds);
    const report = {
      id,
      tid: String(target.fightTid),
      type: reportType,
      atk_role_id: String(model.state.roleId),
      def_role_id: '0',
      battle_list: [battleReport],
      time: String(Math.floor(Number(now()) / 1000)),
      final_result: simulation.result,
      finish: isSync,
      req: request.req,
      team_count: 101
    };

    if (isSync) {
      const committed = commitResult(target, turnDamage);
      const stm = {
        result: simulation.result,
        stm_data: committed.stmData,
        exception: false
      };
      pending = null;
      lastSettlement = {
        fightId: id,
        fightTid: target.fightTid,
        data: codec.pack('pb_fight_settlement_response', { stm })
      };
      log({
        event: 'dream_trial_sync_battle_committed',
        activityId: target.activityId,
        bossId: target.bossId,
        fightTid: target.fightTid,
        turnDamage,
        scoreGain: committed.scoreGain
      });
      return {
        report,
        data: codec.pack('pb_fight_response', { report, stm }),
        value: {
          fightId: id,
          activityId: target.activityId,
          bossId: target.bossId,
          fightTid: target.fightTid,
          turnDamage,
          scoreGain: committed.scoreGain,
          sync: true
        }
      };
    }

    pending = {
      fightId: id,
      target,
      turnDamage,
      result: simulation.result,
      settled: false,
      settlementData: null
    };
    lastSettlement = null;
    log({
      event: 'dream_trial_battle_started',
      activityId: target.activityId,
      bossId: target.bossId,
      fightTid: target.fightTid,
      turnDamage
    });
    return {
      report,
      data: codec.pack('pb_fight_response', { report }),
      value: {
        fightId: id,
        activityId: target.activityId,
        bossId: target.bossId,
        fightTid: target.fightTid,
        turnDamage,
        sync: false
      }
    };
  }

  function settlement(bytes) {
    if (pending) {
      if (pending.settled && pending.settlementData) {
        return { data: pending.settlementData, value: { fightId: pending.fightId, idempotent: true } };
      }
      const committed = commitResult(pending.target, pending.turnDamage);
      const stm = {
        result: pending.result,
        stm_data: committed.stmData,
        exception: false
      };
      const settlementData = codec.pack('pb_fight_settlement_response', { stm });
      pending.settled = true;
      pending.settlementData = settlementData;
      lastSettlement = {
        fightId: pending.fightId,
        fightTid: pending.target.fightTid,
        data: settlementData
      };
      const done = pending;
      pending = null;
      log({
        event: 'dream_trial_battle_settled',
        activityId: done.target.activityId,
        bossId: done.target.bossId,
        turnDamage: done.turnDamage,
        scoreGain: committed.scoreGain
      });
      return {
        data: settlementData,
        value: {
          fightId: done.fightId,
          activityId: done.target.activityId,
          bossId: done.target.bossId,
          turnDamage: done.turnDamage,
          scoreGain: committed.scoreGain
        }
      };
    }
    if (lastSettlement) {
      return { data: lastSettlement.data, value: { fightId: lastSettlement.fightId, idempotent: true } };
    }
    throw new GameError(5, 'No pending dream trial battle to settle');
  }

  return {
    matches,
    start,
    settlement,
    exit() { pending = null; },
    hasPending() { return Boolean(pending); },
    hasLastSettlement() { return Boolean(lastSettlement); }
  };
}
