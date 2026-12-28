import { readMinigameActTables } from '../config/minigame-act-tables.mjs';
import { readRankTables } from '../config/rank-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';

function rankOrderedRows(db, rankId, scopeKey, { reverse = false, minValue = 1n } = {}) {
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rank_entries'").get()) return [];
  } catch {
    return [];
  }
  const rows = db.prepare(`SELECT e.participant_id, e.value, COALESCE(r.first_reached_at, 0) AS first_reached_at
    FROM rank_entries e
    LEFT JOIN rank_score_reached r
      ON r.rank_id=e.rank_id AND r.scope_key=e.scope_key AND r.period_key=e.period_key
     AND r.participant_id=e.participant_id AND r.value=e.value
    WHERE e.rank_id=? AND e.scope_key=? AND e.period_key='persistent'`).all(rankId, scopeKey);
  return rows
    .filter(row => BigInt(String(row.value)) >= minValue)
    .sort((a, b) => {
      const av = BigInt(String(a.value)), bv = BigInt(String(b.value));
      if (av !== bv) return reverse ? (av < bv ? -1 : 1) : (av > bv ? -1 : 1);
      const ar = Number(a.first_reached_at ?? 0), br = Number(b.first_reached_at ?? 0);
      if (ar !== br) return ar < br ? -1 : 1;
      const ai = BigInt(String(a.participant_id)), bi = BigInt(String(b.participant_id));
      return ai < bi ? -1 : ai > bi ? 1 : 0;
    });
}

function awardForRange(awardRows, rank, rangeField = 'rank_range') {
  for (const row of awardRows ?? []) {
    const range = Array.isArray(row?.[rangeField]) ? row[rangeField] : [];
    const min = Number(range[0] ?? 0);
    const max = Number(range[1] ?? min);
    if (rank >= min && rank <= max && Array.isArray(row.award) && row.award.length) {
      return row.award;
    }
  }
  return null;
}

function rankRules(rankTables, rankId) {
  const cfg = rankTables?.configs?.get?.(rankId) ?? null;
  const tc = (cfg?.type != null ? rankTables?.typeConfigs?.get?.(Number(cfg.type)) : null)
    ?? rankTables?.typeConfigs?.get?.(rankId) ?? null;
  return {
    reverse: Boolean(tc?.is_reverse_rank),
    minValue: BigInt(Math.max(1, Number(tc?.min_rank_value ?? 1), Number(cfg?.min_valid_score ?? 0)))
  };
}

function settlementWindow(ctx) {
  let storedStages = [];
  try { storedStages = JSON.parse(ctx.instance.stage_windows_json || '[]'); } catch {}
  const stages = storedStages.length ? storedStages : (Array.isArray(ctx.change?.stages) ? ctx.change.stages : []);
  const running = stages.find(stage => Number(stage.stageId) === 50);
  const start = Number(running?.start ?? ctx.instance.open_at);
  const end = Math.min(Number(running?.end ?? ctx.instance.close_at), Number(ctx.change.at ?? ctx.now()));
  if (!(start > 0 && end > start)) throw new Error('Invalid ranking settlement window');
  return { start, end };
}

function settleBoard(ctx, key, title, scores, rewards, reverse = false) {
  ctx.globalStep(`freeze_${key}`, tx => {
    const rows = scores(tx.db).sort((left, right) => {
      if (left.score !== right.score) return (left.score < right.score ? 1 : -1) * (reverse ? -1 : 1);
      return left.reached - right.reached || left.roleId - right.roleId;
    });
    tx.snapshotRanking(key, rows);
  });
  for (const row of ctx.ranking(key)) {
    const awards = rewards(row.rank_no, BigInt(row.score));
    if (!awards?.length) continue;
    ctx.roleStep(row.role_id, `mail_${key}`, tx => tx.enqueueMail({
      tag: key, title, content: `本期排名第${row.rank_no}名，请查收奖励。`, awards
    }));
  }
}

function rankReachedScores(db, rankId, serverId, start, end, rules) {
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rank_score_reached'").get()) return [];
  } catch {
    return [];
  }
  const rows = db.prepare(`SELECT participant_id,value,first_reached_at FROM rank_score_reached
    WHERE rank_id=? AND scope_key=? AND period_key='persistent' AND first_reached_at>=? AND first_reached_at<?
    ORDER BY first_reached_at`).all(rankId, `server:${serverId}`, start * 1000, end * 1000);
  const best = new Map();
  for (const row of rows) {
    const roleId = Number(row.participant_id);
    const score = BigInt(row.value);
    if (!Number.isSafeInteger(roleId) || roleId <= 0 || score < rules.minValue) continue;
    const previous = best.get(roleId);
    if (!previous || (rules.reverse ? score < previous.score : score > previous.score)) {
      best.set(roleId, { roleId, score, reached: row.first_reached_at });
    }
  }
  return [...best.values()];
}

export function createBakingSettlementFamily({
  tables = readGameTables(),
  minigameTables = readMinigameActTables(),
  rankTables = readRankTables()
} = {}) {
  return {
    id: '1101',
    currencyPolicy: 'clear_on_settle',
    matches: instance => {
      const fam = String(instance?.family ?? '').toLowerCase();
      return fam === '1101' || fam === 'baking';
    },
    settle(ctx) {
      const version = Number(ctx.instance?.act_version ?? tables.ActFrameAct.get(ctx.actId)?.version ?? 2);
      const cfg = minigameTables.baking?.Version?.byTid?.get(version) ?? minigameTables.baking?.Version?.rows?.[0];
      if (!cfg) return;
      const rankId = Number(cfg.score_rank_key ?? 0);
      if (!Number.isSafeInteger(rankId) || rankId <= 0) return;
      const scopeKey = `server:${ctx.serverId}`;
      const rules = rankRules(rankTables, rankId);
      const rankAwards = (minigameTables.baking?.RankAward?.rows ?? []).filter(
        row => Number(row.library ?? row.belonging_version ?? cfg.rank_library) === Number(cfg.rank_library)
      );
      const awardsPool = rankAwards.length ? rankAwards : (minigameTables.baking?.RankAward?.rows ?? []);
      settleBoard(ctx, `baking_score_${rankId}`, '蜜雪儿的烘焙小屋排行榜奖励', db => {
        return rankOrderedRows(db, rankId, scopeKey, rules).map(row => ({
          roleId: Number(row.participant_id),
          score: BigInt(String(row.value)),
          reached: Number(row.first_reached_at ?? 0)
        }));
      }, rank => awardForRange(awardsPool, rank, 'rank_range'), rules.reverse);
    }
  };
}

function sprintTitle(tables, actId) {
  const ref = String(tables.Activity.get(actId)?.ref_name ?? '');
  if (ref.includes('跨服天梯之王')) return '跨服天梯之王排名奖励';
  if (ref.includes('天梯之王')) return '天梯之王排名奖励';
  if (ref.includes('武道王者')) return '武道王者排名奖励';
  if (ref.includes('招募冲榜')) return '招募冲榜排名奖励';
  if (ref.includes('勇士冲榜')) return '勇士冲榜排名奖励';
  return '限时冲榜排名奖励';
}

function sprintSettlement(tables, rankTables) {
  const sprintByActId = new Map();
  for (const row of tables.SprintType.values()) {
    const actId = Number(row?.activity ?? 0);
    if (actId > 0) sprintByActId.set(actId, row);
  }
  return {
    id: 'sprint', currencyPolicy: 'none',
    matches: instance => sprintByActId.has(Number(instance?.act_id ?? 0)),
    settle(ctx) {
      const sprint = sprintByActId.get(Number(ctx.actId));
      if (!sprint) throw new Error('Sprint award configuration missing');
      const rankId = Number(sprint.rank_type);
      const rules = rankRules(rankTables, rankId);
      const { start, end } = settlementWindow(ctx);
      settleBoard(ctx, `sprint_${rankId}`, sprintTitle(tables, ctx.actId),
        db => rankReachedScores(db, rankId, ctx.serverId, start, end, rules),
        rank => {
          if (rank > sprint.effect_rank) return null;
          const award = tables.SprintAward.get(sprint.tid * 1000 + rank);
          return award?.rank === rank ? award.award : null;
        }, rules.reverse);
    }
  };
}

function monopolySettlement(tables, minigameTables, rankTables) {
  return {
    id: '1033', currencyPolicy: 'none',
    matches: instance => String(instance?.family ?? '') === '1033',
    settle(ctx) {
      const version = Number(ctx.instance?.act_version ?? tables.ActFrameAct.get(ctx.actId)?.version ?? 0);
      const ver = minigameTables.monopoly?.Ver?.byTid?.get(version);
      if (!ver) throw new Error('Monopoly settlement version missing');
      const rankId = Number(ver.role_rank ?? 0);
      if (!Number.isSafeInteger(rankId) || rankId <= 0) throw new Error('Monopoly role rank missing');
      const awards = (minigameTables.monopoly?.RoleRank?.rows ?? []).filter(row => Number(row.ver) === version);
      if (!awards.length) throw new Error('Monopoly role rank awards missing');
      const rules = rankRules(rankTables, rankId);
      const { start, end } = settlementWindow(ctx);
      settleBoard(ctx, `monopoly_role_${rankId}`, '大富翁个人排名奖励',
        db => rankReachedScores(db, rankId, ctx.serverId, start, end, rules),
        rank => awardForRange(awards, rank, 'map_tid'), rules.reverse);
    }
  };
}

function tripleMatchSettlement(tables, minigameTables, rankTables) {
  return {
    id: '1007', currencyPolicy: 'none',
    matches: instance => String(instance?.family ?? '') === '1007',
    settle(ctx) {
      const version = Number(ctx.instance?.act_version ?? tables.ActFrameAct.get(ctx.actId)?.version ?? 0);
      const actCfg = minigameTables.tripleMatch?.Act?.byTid?.get(version);
      if (!actCfg) throw new Error('TripleMatch settlement version missing');
      const rankId = Number(actCfg.rank_tid ?? 0);
      if (!Number.isSafeInteger(rankId) || rankId <= 0) throw new Error('TripleMatch rank missing');
      const allAwards = minigameTables.tripleMatch?.RankAccumulatedAward?.rows ?? [];
      const scoped = allAwards.filter(row => Number(row.version) === version);
      const awards = scoped.length ? scoped : allAwards.filter(row => Number(row.version) === 1);
      if (!awards.length) throw new Error('TripleMatch rank awards missing');
      const rules = rankRules(rankTables, rankId);
      const { start, end } = settlementWindow(ctx);
      settleBoard(ctx, `triple_match_${rankId}`, '消消乐积分排名奖励',
        db => rankReachedScores(db, rankId, ctx.serverId, start, end, rules),
        rank => awardForRange(awards, rank, 'rank_range'), rules.reverse);
    }
  };
}

function fishingSettlement(tables) {
  return {
    id: '1074', currencyPolicy: 'none',
    settle(ctx) {
      const version = tables.FishingVersion.get(tables.ActFrameAct.get(ctx.actId)?.version);
      if (!version) throw new Error('Fishing settlement version missing');
      const { start, end } = settlementWindow(ctx);
      for (const high of [false, true]) {
        const library = high ? version.high_score_rank_lib : version.score_rank_lib;
        const pool = high ? tables.FishingHighScoreRank : tables.FishingScoreRank;
        const awards = [...pool.values()].filter(row => row.ver === library);
        if (!awards.length) throw new Error('Fishing rank library missing');
        settleBoard(ctx, high ? 'fish_size' : 'fish_score', high ? '海岛垂钓特殊鱼排名奖励' : '海岛垂钓积分排名奖励', db => {
          const totals = new Map();
          const catches = db.prepare(`SELECT role_id,fish_id,size,score,caught_at FROM fishing_act_catches
            WHERE act_id=? AND caught_at>=? AND caught_at<? ORDER BY caught_at`).iterate(ctx.actId, start, end);
          for (const row of catches) {
            if (high && tables.FishingFish.get(row.fish_id)?.value_type !== 1) continue;
            const amount = BigInt(high ? row.size : row.score);
            if (amount <= 0n) continue;
            const score = (totals.get(row.role_id)?.score ?? 0n) + amount;
            totals.set(row.role_id, { roleId: row.role_id, score, reached: row.caught_at });
          }
          return [...totals.values()];
        }, rank => awards.find(row => rank >= row.map_tid[0] && rank <= row.map_tid[1])?.award);
      }
    }
  };
}

export function createDefaultSettlementFamilies({
  tables = readGameTables(),
  minigameTables = readMinigameActTables(),
  rankTables = readRankTables()
} = {}) {
  return [
    sprintSettlement(tables, rankTables),
    fishingSettlement(tables),
    monopolySettlement(tables, minigameTables, rankTables),
    tripleMatchSettlement(tables, minigameTables, rankTables),
    createBakingSettlementFamily({ tables, minigameTables, rankTables })
  ];
}
