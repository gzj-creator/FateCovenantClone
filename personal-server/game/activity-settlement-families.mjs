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

function awardForRank(awardRows, rank) {
  for (const row of awardRows ?? []) {
    const range = Array.isArray(row.rank_range) ? row.rank_range : [];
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

export function createBakingSettlementFamily({
  minigameTables = readMinigameActTables(),
  rankTables = readRankTables()
} = {}) {
  return {
    id: 'baking',
    currencyPolicy: 'clear_on_settle',
    matches: instance => String(instance?.family ?? '').toLowerCase() === 'baking',
    settle(ctx) {
      const version = Number(ctx.instance?.version ?? ctx.change?.version ?? 2);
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

      let ordered = [];
      ctx.runGlobalStep('snapshot_baking_rank', tx => {
        ordered = rankOrderedRows(tx.db, rankId, scopeKey, rules);
        tx.snapshotRanking(`baking_score_${rankId}`, ordered.map((row, idx) => ({
          roleId: Number(row.participant_id),
          rank: idx + 1,
          score: String(row.value)
        })));
      });

      for (let idx = 0; idx < ordered.length; idx += 1) {
        const rank = idx + 1;
        const roleId = Number(ordered[idx].participant_id);
        const awards = awardForRank(awardsPool, rank);
        if (!awards) continue;
        ctx.runRoleStep(roleId, `baking_rank_mail_${rank}`, tx => {
          tx.enqueueMail({
            tag: `baking_rank_${rankId}`,
            title: '蜜雪儿的烘焙小屋排行榜奖励',
            content: `恭喜您在蜜雪儿的烘焙小屋总积分排行榜中获得第${rank}名！`,
            awards
          });
        });
      }
    }
  };
}

function settlementWindow(ctx) {
  const stages = JSON.parse(ctx.instance.stage_windows_json || '[]');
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

function sprintSettlement(tables, rankTables) {
  return {
    id: '13', currencyPolicy: 'none',
    settle(ctx) {
      const sprint = [...tables.SprintType.values()].find(row => Number(row.activity) === ctx.actId);
      if (!sprint) throw new Error('Sprint award configuration missing');
      const rankId = Number(sprint.rank_type);
      const rules = rankRules(rankTables, rankId);
      const { start, end } = settlementWindow(ctx);
      settleBoard(ctx, `sprint_${rankId}`, '限时冲榜排名奖励', db => {
        const rows = db.prepare(`SELECT participant_id,value,first_reached_at FROM rank_score_reached
          WHERE rank_id=? AND scope_key=? AND period_key='persistent' AND first_reached_at>=? AND first_reached_at<?
          ORDER BY first_reached_at`).all(rankId, `server:${ctx.serverId}`, start * 1000, end * 1000);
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
      }, rank => {
        if (rank > sprint.effect_rank) return null;
        const award = tables.SprintAward.get(sprint.tid * 1000 + rank);
        return award?.rank === rank ? award.award : null;
      }, rules.reverse);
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
  minigameTables = readMinigameActTables(),
  rankTables = readRankTables()
} = {}) {
  return [
    sprintSettlement(readGameTables(), rankTables),
    fishingSettlement(readGameTables()),
    createBakingSettlementFamily({ minigameTables, rankTables })
  ];
}
