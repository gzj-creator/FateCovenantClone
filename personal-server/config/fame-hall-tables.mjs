import { readGeneratedTables } from './hero-tables.mjs';
import { tableAsset } from '../assets.mjs';

const defaultPath = tableAsset('FameHallTable.data.lua.json.gz');
let cached;

// FameHallTable.data.lua rows used by the command subset. Each name mirrors the
// client table exactly; rows that are only used by UI are intentionally absent.
export function readFameHallTables(file = defaultPath) {
  if (file === defaultPath && cached) return cached;
  const raw = readGeneratedTables(file, [
    'Fight', 'DevType', 'Attr', 'DevBadge', 'DevBadgeType', 'HeroBuff',
    'FameHalFantasyEquipStar', 'Hero', 'Shop', 'DevDropArtifact', 'DevDropType',
    'DevDropChangeHero', 'DevDropHero', 'ResetType', 'EnemyStar', 'EnemyFormatLoc',
    'EnemyTeamFormat', 'Const', 'EndPassAward', 'Difficulty', 'DifficultyShow'
  ]);
  const tables = {
    fights: raw.Fight,
    devTypes: raw.DevType,
    attrs: raw.Attr,
    devBadges: raw.DevBadge,
    devBadgeTypes: raw.DevBadgeType,
    heroBuffs: raw.HeroBuff,
    fantasyEquipStars: raw.FameHalFantasyEquipStar,
    heroes: raw.Hero,
    shops: raw.Shop,
    dropArtifacts: raw.DevDropArtifact,
    dropTypes: raw.DevDropType,
    dropChangeHeroes: raw.DevDropChangeHero,
    dropHeroes: raw.DevDropHero,
    resetTypes: raw.ResetType,
    enemyStars: raw.EnemyStar,
    enemyFormatLocs: raw.EnemyFormatLoc,
    enemyTeamFormats: raw.EnemyTeamFormat,
    constants: raw.Const,
    endPassAwards: raw.EndPassAward,
    difficulties: raw.Difficulty,
    difficultyShows: raw.DifficultyShow
  };
  if (!tables.constants.size || !tables.difficulties.size) throw new Error('FameHall table configuration is incomplete');
  if (file === defaultPath) cached = tables;
  return tables;
}

export function fameHallDifficultyByFightTid(tables, fightTid) {
  const target = Number(fightTid);
  if (!Number.isSafeInteger(target) || target <= 0) return null;
  for (const row of tables.difficulties.values()) {
    if (Number(row.fight) === target) return row;
  }
  return null;
}

export function fameHallFirstStage(tables, difficult) {
  const candidate = Number(difficult) * 100 + 1;
  if (tables.fights.has(candidate)) return candidate;
  const rows = [...tables.fights.keys()].map(Number).filter(id => Math.floor(id / 100) === Number(difficult)).sort((a, b) => a - b);
  return rows[0] ?? 0;
}

export function fameHallNextStage(tables, difficult, stage) {
  const cfg = tables.difficulties.get(Number(difficult));
  const maxStage = Number(cfg?.max_stage ?? 0);
  const next = Number(stage) + 1;
  if (maxStage > 0 && next > maxStage) return 0;
  return tables.fights.has(next) ? next : 0;
}
