import { readGeneratedTables } from './hero-tables.mjs';
import { tableAsset } from '../assets.mjs';

let cached;
export function readPeakTowerFightTables() {
  return cached ??= readGeneratedTables(tableAsset('PeakTowerFightTable.data.json.gz'), ['Fight', 'Team', 'Fighter']);
}
