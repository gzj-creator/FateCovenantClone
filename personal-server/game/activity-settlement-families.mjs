import { readMinigameActTables } from '../config/minigame-act-tables.mjs';
import { readRankTables } from '../config/rank-tables.mjs';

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
    minValue: BigInt(Math.max(1, Number(tc?.min_rank_value ?? 1)))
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

export function createDefaultSettlementFamilies({
  minigameTables = readMinigameActTables(),
  rankTables = readRankTables()
} = {}) {
  return [
    createBakingSettlementFamily({ minigameTables, rankTables })
  ];
}
