import { readLeaderEquipTables } from '../config/hero-tables.mjs';
import { createGameCodec, rawBinary } from '../protocol/game-codec.mjs';

export const LEADER_EQUIP_MODULE_ID = 175;
export const LEADER_EQUIP_FEATURE_ID = 1319; // FunOpenTable.TID_FUN_LEADER_EQUIP
export const LEADER_EQUIP_DRAW_FEATURE_ID = 1322; // FunOpenTable.TID_FUN_LEADER_EQUIP_DRAW
export const LEADER_EQUIP_DRAW_LIB_FEATURE_ID = 1348;

// AttributeTable.lua.bin: TID_ROLE_ATTR = 1, TID_HERO_ATTR = 2
export const LEADER_EQUIP_UNIT_ROLE = 1;
export const LEADER_EQUIP_UNIT_HERO = 2;
// HeroTable.TID_ATTR_RATING = 108 (display-only rating, no fight_attr / exchange)
const DISPLAY_ONLY_RATING_ATTR = 108;
const ATTR_PERCENT_SCALE = 10000;

let defaultCodec;

export function leaderEquipModuleBytes(model) {
  const entry = model?.state?.modules?.value?.find(([id]) => Number(id) === LEADER_EQUIP_MODULE_ID)?.[1];
  return entry ? rawBinary(entry) : Buffer.alloc(0);
}

export function readLeaderEquipsData(model, codec) {
  const bytes = leaderEquipModuleBytes(model);
  if (!bytes.length) return { slots: [], equip_list: [] };
  return (codec ?? (defaultCodec ??= createGameCodec())).unpack('pb_leader_equips_data', bytes);
}

export function effectiveLeaderEquipLevel(slot, equip, tables = readLeaderEquipTables()) {
  const cfg = tables.LeaderEquip?.get(Number(equip?.tid ?? 0));
  const grade = cfg ? tables.Grade?.get(Number(cfg.grade ?? 0)) : null;
  const maxLevel = Number(grade?.max_level ?? 0);
  const raw = Math.max(1, Number(equip?.level || slot?.level || 1));
  return maxLevel > 0 ? Math.min(raw, maxLevel) : raw;
}

function addPairs(target, pairs) {
  for (const pair of pairs ?? []) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const key = Number(pair[0]);
    const val = Number(pair[1] ?? 0);
    if (!Number.isSafeInteger(key) || key <= 0 || !Number.isFinite(val) || val === 0) continue;
    target.set(key, (target.get(key) ?? 0) + val);
  }
}

// AttributeKit.MergeAttr(dst, src, ratio): dst[k] = (dst[k] ?? 0) + Math.floor(v * ratio)
function mergeAttrScaled(dst, src, ratio = 1) {
  for (const [key, val] of src) {
    if (key === DISPLAY_ONLY_RATING_ATTR) continue;
    const scaled = Math.floor(val * ratio);
    if (scaled !== 0) dst.set(key, (dst.get(key) ?? 0) + scaled);
  }
}

function mergeSecondaryByUnit(row, heroAttrs, captainAttrs) {
  const effects = row?.second_attr_effect;
  const attrs = row?.secondary_attr;
  if (!Array.isArray(effects) || !Array.isArray(attrs)) return;
  for (let i = 0; i < effects.length; i++) {
    const unit = Number(effects[i]);
    const pair = attrs[i];
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const key = Number(pair[0]);
    const val = Number(pair[1] ?? 0);
    if (!Number.isSafeInteger(key) || key <= 0 || key === DISPLAY_ONLY_RATING_ATTR || !Number.isFinite(val) || val === 0) continue;
    if (unit === LEADER_EQUIP_UNIT_HERO) heroAttrs.set(key, (heroAttrs.get(key) ?? 0) + val);
    else if (unit === LEADER_EQUIP_UNIT_ROLE) captainAttrs.set(key, (captainAttrs.get(key) ?? 0) + val);
  }
}

// 1:1 port of client LeaderEquipAttributeMgr.CollectHeroAttrGlobal &
// CollectRoleAttrGlobal (2784264507675836400-LeaderEquipAttributeMgr.lua.bin).
// Only worn slots (pb_leader_equips_data.slots with slot.equip) contribute;
// unequipped backpack items in equip_list grant zero combat stats.
export function collectLeaderEquipAttributes({ model, codec, tables = readLeaderEquipTables() } = {}) {
  const data = readLeaderEquipsData(model, codec);
  const heroAttrs = new Map();
  const captainAttrs = new Map();
  const equippedSlots = [];

  for (const slot of data?.slots ?? []) {
    const equip = slot?.equip;
    if (!equip) continue;
    const tid = Number(equip.tid ?? 0);
    const slotType = Number(slot.type ?? 0);
    const equipCfg = tables.LeaderEquip?.get(tid);
    if (!equipCfg || !Number.isSafeInteger(slotType) || slotType <= 0) continue;

    const star = Math.max(0, Number(equip.star ?? 0));
    const intensifyLevel = Math.max(0, Number(equip.intensify_info?.intensify_level ?? equip.intensify_info?.level ?? 0));
    const equipLevel = effectiveLeaderEquipLevel(slot, equip, tables);

    const levelRow = tables.Level?.get(slotType * 10000 + equipLevel);
    const starRow = tables.StarAttr?.get(tid * 1000 + star);
    const intensifyRow = tables.Intensify?.get(tid * 1000 + intensifyLevel);

    const baseAttrMap = new Map();
    addPairs(baseAttrMap, levelRow?.attr);
    addPairs(baseAttrMap, equipCfg.attr);
    addPairs(baseAttrMap, starRow?.attr);
    addPairs(baseAttrMap, intensifyRow?.attr);

    const baseRatio = 1 + Number(intensifyRow?.attr_percent ?? 0) / ATTR_PERCENT_SCALE;
    mergeAttrScaled(heroAttrs, baseAttrMap, baseRatio);

    mergeSecondaryByUnit(equipCfg, heroAttrs, captainAttrs);
    mergeSecondaryByUnit(starRow, heroAttrs, captainAttrs);

    equippedSlots.push({ slotType, tid, star, level: equipLevel, intensifyLevel });
  }

  return { slots: equippedSlots, heroAttrs, captainAttrs };
}
