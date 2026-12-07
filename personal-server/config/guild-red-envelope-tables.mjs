import fs from 'node:fs';
import zlib from 'node:zlib';
import { tableAsset } from '../assets.mjs';

const defaultPath = tableAsset('GuildRedEnvelopeTable.data.lua.json.gz');

function mapByTid(rows = []) {
  const map = new Map();
  for (const row of rows) {
    const tid = Number(row?.tid ?? 0);
    if (Number.isSafeInteger(tid) && tid > 0) map.set(tid, row);
  }
  return map;
}

let cachedDefault = null;

export function readGuildRedEnvelopeTables(file = defaultPath) {
  if (file === defaultPath && cachedDefault) return cachedDefault;
  const parsed = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
  const raw = parsed?.tables ?? {};
  const constants = mapByTid(raw.RedEnvelopeConst);
  const envelopes = mapByTid(raw.RedEnvelop);
  const types = mapByTid(raw.RedEnvelopeType);
  const dailyCounts = mapByTid(raw.RedEnvelopeDailyCount);
  const constRow = constants.get(1) ?? [...constants.values()][0] ?? null;
  if (!constRow || !envelopes.size) {
    throw new Error('GuildRedEnvelopeTable configuration is incomplete');
  }
  const result = {
    constants,
    constRow,
    envelopes,
    types,
    dailyCounts
  };
  if (file === defaultPath) cachedDefault = result;
  return result;
}
