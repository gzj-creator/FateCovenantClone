import { readGeneratedTables } from './hero-tables.mjs';
import { tableAsset } from '../assets.mjs';

let cached;
export function readPitLordFightTables() {
  return cached ??= readGeneratedTables(tableAsset('PitLordFightTable.data.json.gz'), ['Fight', 'Team', 'Fighter']);
}
