import { readGeneratedTables } from './hero-tables.mjs';
import { tableAsset } from '../assets.mjs';

let cached;
export function readEliteMissionFightTables() {
  return cached ??= readGeneratedTables(tableAsset('EliteMissionFightTable.data.json.gz'), ['Fight', 'Team', 'Fighter']);
}
