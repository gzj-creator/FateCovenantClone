import { readGeneratedTables } from './hero-tables.mjs';
import { tableAsset } from '../assets.mjs';

let cached;
export function readWorldBossFightTables() {
  return cached ??= readGeneratedTables(tableAsset('WorldBossFightTable.data.json.gz'), ['Fight', 'Team', 'Fighter']);
}
