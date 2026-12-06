import { readGeneratedTables } from './hero-tables.mjs';
import { tableAsset } from '../assets.mjs';

let cached;
export function readSoulTrialFightTables() {
  return cached ??= readGeneratedTables(tableAsset('SoulTrialFightTable.data.json.gz'), ['Fight', 'Team', 'Fighter']);
}
