import protobuf from 'protobufjs';
import { tableAsset } from '../assets.mjs';
import { readGeneratedTables } from '../config/hero-tables.mjs';

export const FASHION_LOGIN_MODULE_ID = 110;

const { Fashion, Lv } = readGeneratedTables(tableAsset('FashionTable.data.rows.json'), ['Fashion', 'Lv']);
const maxLevelByFashion = new Map();
for (const row of Lv.values()) {
  const id = Number(row.fashion);
  const lv = Number(row.lv);
  if (Number.isSafeInteger(id) && Number.isSafeInteger(lv)) {
    maxLevelByFashion.set(id, Math.max(maxLevelByFashion.get(id) ?? 0, lv));
  }
}
const levelledFashionIds = new Set(maxLevelByFashion.keys());

export function hasFashionLevelConfig(fashionId) {
  return levelledFashionIds.has(Number(fashionId));
}

export function fashionMaxLevel(fashionId) {
  return maxLevelByFashion.get(Number(fashionId)) ?? 0;
}

export function projectFashionLoginModule(bytes, codec) {
  if (!bytes.length) return bytes;
  const type = codec.root.lookupType('pb_fashion_data');
  const reader = protobuf.Reader.create(bytes);
  reader.discardUnknown = false;
  let fashion;
  try {
    fashion = type.decode(reader);
  } catch {
    return bytes;
  }
  let changed = false;
  for (const row of fashion.info_list) {
    if (row.lv > 0 && Fashion.has(row.id) && !levelledFashionIds.has(row.id)) {
      row.lv = 0;
      changed = true;
    }
  }
  return changed ? Buffer.from(type.encode(fashion).finish()) : bytes;
}
