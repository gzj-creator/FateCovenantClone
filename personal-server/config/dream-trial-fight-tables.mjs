import fs from 'node:fs';
import zlib from 'node:zlib';

const DEFAULT_PATH = new URL('../assets/tables/DreamTrialFightTable.data.json.gz', import.meta.url);
let cached = null;

function indexRows(rows = []) {
  const byTid = new Map();
  for (const row of rows) byTid.set(Number(row.tid), row);
  return byTid;
}

export function readDreamTrialFightTables(tablePath = DEFAULT_PATH) {
  if (tablePath === DEFAULT_PATH && cached) return cached;
  const parsed = JSON.parse(zlib.gunzipSync(fs.readFileSync(tablePath)).toString('utf8'));
  const tables = parsed.tables ?? parsed;
  const result = {
    Fight: indexRows(tables.Fight?.rows ?? []),
    Team: indexRows(tables.Team?.rows ?? []),
    Fighter: indexRows(tables.Fighter?.rows ?? [])
  };
  if (tablePath === DEFAULT_PATH) cached = result;
  return result;
}
