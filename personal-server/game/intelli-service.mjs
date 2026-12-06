import { rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { CAMPSITE_MODULE_ID } from '../config/cabin-tables.mjs';
import { readIntelliTables } from '../config/intelli-tables.mjs';
import { GameError } from './hero-progression.mjs';
import { grantResources } from './resources.mjs';

export const INTELLI_MODULE_ID = 27;
export const INTELLI_COMMANDS = Object.freeze({ unlock: 701, batchHandle: 702 });

const BUSINESS_DAY_OFFSET_SECONDS = 3 * 3600;
const SECONDS_PER_DAY = 86400;
const MAX_STAR_LIMIT = 40;

const fail = (code, message) => { throw new GameError(code, message); };

function businessDayOf(unixSeconds) {
  return Math.floor((Number(unixSeconds) + BUSINESS_DAY_OFFSET_SECONDS) / SECONDS_PER_DAY);
}

function nowSeconds(now) {
  const ms = Number(now());
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : Math.floor(Date.now() / 1000);
}

function moduleBytes(module) {
  if (!module?.value?.data) return Buffer.alloc(0);
  return Buffer.from(rawBinary(module));
}

function positiveIntList(rawList, label) {
  if (rawList === undefined || rawList === null) return [];
  if (!Array.isArray(rawList)) fail(1, `Invalid ${label}`);
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    const value = Number(item);
    if (!Number.isSafeInteger(value) || value <= 0) fail(1, `Invalid ${label} entry`);
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

function normalizeEntry(raw) {
  return {
    tid: Number(raw?.tid ?? 0),
    type: Number(raw?.type ?? 0),
    finish_time: Number(raw?.finish_time ?? 0),
    finished: Boolean(raw?.finished),
    award_type: Number(raw?.award_type ?? 0),
    star: Number(raw?.star ?? 0)
  };
}

function readCabinGroups(model, codec) {
  const modules = new Map(model.state.modules.value);
  const bytes = moduleBytes(modules.get(CAMPSITE_MODULE_ID));
  const groups = new Map();
  if (!bytes.length) return groups;
  let data;
  try {
    data = codec.unpack('pb_campsite_data', bytes);
  } catch {
    fail(5, 'Campsite login module is corrupt');
  }
  for (const raw of data?.groups_data ?? []) {
    const groupId = Number(raw?.group_id ?? 0);
    if (!Number.isSafeInteger(groupId) || groupId <= 0) continue;
    const placed = [];
    for (const uid of raw?.hero_list ?? []) {
      const id = String(uid ?? '0');
      if (id !== '0' && id !== '') placed.push(id);
    }
    groups.set(groupId, placed);
  }
  return groups;
}

function heroStarMap(model) {
  const stars = new Map();
  const list = model.heroInfo?.hero_list ?? model.heroes ?? [];
  for (const hero of list) {
    const uid = String(hero?.uid ?? '');
    if (!uid) continue;
    stars.set(uid, Math.max(0, Number(hero?.star ?? 0)));
  }
  return stars;
}

function cabinGroupStarSum(placedUids, stars) {
  let sum = 0;
  for (const uid of placedUids) sum += stars.get(uid) ?? 0;
  return Math.max(0, Math.min(MAX_STAR_LIMIT, sum));
}

function pickWeightedAwardType(tables, existingAwardTypeCounts, random) {
  const fixedAward = tables.rows.Const.get(1)?.fixed_award ?? [];
  for (const [awardTypeIdx, minCount] of fixedAward) {
    if ((existingAwardTypeCounts.get(awardTypeIdx) ?? 0) < minCount) {
      return awardTypeIdx;
    }
  }
  const awardTypes = [...tables.rows.AwardType.values()];
  const totalWeight = awardTypes.reduce((acc, row) => acc + row.weight, 0);
  let roll = Math.floor(Math.max(0, Math.min(0.999999999, Number(random()))) * totalWeight);
  for (const row of awardTypes) {
    if (roll < row.weight) return row.tid;
    roll -= row.weight;
  }
  return awardTypes[0].tid;
}

function buildSlotEntry(tables, type, starSum, existingAwardTypeCounts, random) {
  const refreshRow = tables.refreshForStarLimit(starSum);
  if (!refreshRow) fail(5, `Intelli refresh row missing for star ${starSum}`);
  const candidates = [...tables.rows.Intelli.values()].filter(row => row.quality === refreshRow.quality);
  if (!candidates.length) fail(5, `Intelli rows missing for quality ${refreshRow.quality}`);
  const intelliRow = candidates[Math.floor(Math.max(0, Math.min(0.999999999, Number(random()))) * candidates.length)];
  const awardTypeIdx = pickWeightedAwardType(tables, existingAwardTypeCounts, random);
  const awardTypeTid = starSum * 100 + awardTypeIdx;
  if (!tables.rows.Award.has(awardTypeTid)) {
    fail(5, `Intelli award row missing for award_type ${awardTypeTid}`);
  }
  existingAwardTypeCounts.set(awardTypeIdx, (existingAwardTypeCounts.get(awardTypeIdx) ?? 0) + 1);
  return {
    tid: intelliRow.tid,
    type,
    finish_time: 0,
    finished: false,
    award_type: awardTypeTid,
    star: starSum
  };
}

function countAwardTypes(entries) {
  const counts = new Map();
  for (const entry of entries) {
    if (entry.tid <= 0) continue;
    const idx = entry.award_type - entry.star * 100;
    if (idx > 0) counts.set(idx, (counts.get(idx) ?? 0) + 1);
  }
  return counts;
}

export function createIntelliService({
  store,
  codec,
  gameTables,
  intelliTables = readIntelliTables(),
  now = () => Date.now(),
  random = Math.random,
  logger = () => {}
}) {
  const log = event => { try { logger(event); } catch {} };

  function readState(model) {
    const modules = new Map(model.state.modules.value);
    const bytes = moduleBytes(modules.get(INTELLI_MODULE_ID));
    if (!bytes.length) {
      return { modules, state: { intelli_list: [], last_refresh_stamp: 0 }, hadBytes: false };
    }
    let decoded;
    try {
      decoded = codec.unpack('pb_intelli_info', bytes);
    } catch {
      fail(5, 'Intelli login module is corrupt');
    }
    const list = (decoded?.intelli_list ?? [])
      .map(normalizeEntry)
      .filter(entry => entry.tid > 0 && entry.type > 0)
      .sort((a, b) => a.type - b.type);
    return {
      modules,
      state: {
        intelli_list: list,
        last_refresh_stamp: Math.max(0, Number(decoded?.last_refresh_stamp ?? 0))
      },
      hadBytes: true
    };
  }

  function saveState(model, modules, state) {
    const sorted = [...state.intelli_list].sort((a, b) => a.type - b.type);
    const payload = {
      intelli_list: sorted,
      last_refresh_stamp: Math.max(0, Number(state.last_refresh_stamp ?? 0))
    };
    const packed = codec.pack('pb_intelli_info', payload);
    modules.set(INTELLI_MODULE_ID, serializedBinary(packed));
    model.state.modules.value = [...modules];
    return { payload, packed };
  }

  function rolloverIfNeeded(model, state, currentSec) {
    if (!state.intelli_list.length) return false;
    if (state.last_refresh_stamp <= 0) {
      state.last_refresh_stamp = currentSec;
      return true;
    }
    if (businessDayOf(state.last_refresh_stamp) >= businessDayOf(currentSec)) {
      return false;
    }
    const cabinGroups = readCabinGroups(model, codec);
    const stars = heroStarMap(model);
    const unlockedTypes = [...new Set(state.intelli_list.map(entry => entry.type))].sort((a, b) => a - b);
    const counts = new Map();
    state.intelli_list = unlockedTypes.map(type => {
      const placed = cabinGroups.get(type) ?? [];
      const starSum = cabinGroupStarSum(placed, stars);
      return buildSlotEntry(intelliTables, type, starSum, counts, random);
    });
    state.last_refresh_stamp = currentSec;
    return true;
  }

  function ensureLoginState() {
    const currentSec = nowSeconds(now);
    return store.transaction(model => {
      const { modules, state } = readState(model);
      const changed = rolloverIfNeeded(model, state, currentSec);
      if (changed) {
        saveState(model, modules, state);
        log({ event: 'intelli_daily_rollover', slots: state.intelli_list.map(e => e.type) });
      }
      return { changed, count: state.intelli_list.length };
    });
  }

  function unlock(input) {
    const requestedTypes = positiveIntList(input?.intelli_id_list, 'intelli_id_list');
    if (!requestedTypes.length) fail(1, 'intelli_id_list must not be empty');
    for (const type of requestedTypes) {
      if (!intelliTables.typeForTid(type)) fail(1, `Unknown intelli type ${type}`);
    }
    const currentSec = nowSeconds(now);
    return store.transaction(model => {
      const { modules, state } = readState(model);
      rolloverIfNeeded(model, state, currentSec);
      const cabinGroups = readCabinGroups(model, codec);
      const stars = heroStarMap(model);
      const existingTypes = new Set(state.intelli_list.map(entry => entry.type));
      const awardTypeCounts = countAwardTypes(state.intelli_list);
      const added = [];

      for (const type of requestedTypes) {
        if (existingTypes.has(type)) continue;
        const typeRow = intelliTables.typeForTid(type);
        const minHeroes = Number(typeRow.unlock_params?.[0] ?? 3);
        const placed = cabinGroups.get(type) ?? [];
        if (placed.length < minHeroes) {
          fail(1, `Campsite group ${type} requires ${minHeroes} heroes to unlock intelli (has ${placed.length})`);
        }
        const starSum = cabinGroupStarSum(placed, stars);
        const entry = buildSlotEntry(intelliTables, type, starSum, awardTypeCounts, random);
        state.intelli_list.push(entry);
        existingTypes.add(type);
        added.push(entry);
      }

      if (state.intelli_list.length && state.last_refresh_stamp <= 0) {
        state.last_refresh_stamp = currentSec;
      }
      saveState(model, modules, state);
      const responseValue = { res: { changes: [] }, intelli_list: added };
      const data = codec.pack('intelli_to_client', responseValue);
      return {
        data,
        valueForLog: {
          requested: requestedTypes,
          unlocked: added.map(entry => ({ type: entry.type, tid: entry.tid, star: entry.star, awardType: entry.award_type }))
        }
      };
    });
  }

  function batchHandle(input) {
    const finishTypes = positiveIntList(input?.finish_list, 'finish_list');
    const startTypes = positiveIntList(input?.start_list, 'start_list');
    const isAssistant = Boolean(input?.is_assistant);
    if (!finishTypes.length && !startTypes.length) {
      fail(1, 'finish_list and start_list cannot both be empty');
    }
    const finishSet = new Set(finishTypes);
    for (const type of startTypes) {
      if (finishSet.has(type)) fail(1, `Intelli type ${type} cannot be in both finish_list and start_list`);
    }
    const currentSec = nowSeconds(now);
    return store.transaction(model => {
      const { modules, state } = readState(model);
      rolloverIfNeeded(model, state, currentSec);
      const byType = new Map(state.intelli_list.map(entry => [entry.type, entry]));

      const pendingFinishes = [];
      for (const type of finishTypes) {
        const entry = byType.get(type);
        if (!entry || entry.tid <= 0) fail(1, `Intelli type ${type} is not unlocked`);
        if (entry.finished) fail(1, `Intelli type ${type} is already finished`);
        if (entry.finish_time <= 0) fail(1, `Intelli type ${type} has not started`);
        if (currentSec < entry.finish_time) fail(1, `Intelli type ${type} is not ready to claim yet`);
        const awardRow = intelliTables.rows.Award.get(entry.award_type);
        const awardTypeIdx = entry.award_type - entry.star * 100;
        const awardTypeRow = intelliTables.rows.AwardType.get(awardTypeIdx);
        if (!awardRow || !awardTypeRow) fail(5, `Intelli award configuration missing for type ${type}`);
        pendingFinishes.push({
          entry,
          itemTid: awardTypeRow.award,
          quantity: awardRow.fixed_award_n + awardRow.extra_award_n
        });
      }

      const pendingStarts = [];
      for (const type of startTypes) {
        const entry = byType.get(type);
        if (!entry || entry.tid <= 0) fail(1, `Intelli type ${type} is not unlocked`);
        if (entry.finished) fail(1, `Intelli type ${type} is already finished`);
        if (entry.finish_time > 0) fail(1, `Intelli type ${type} is already underway`);
        const intelliRow = intelliTables.intelliForTid(entry.tid);
        const qualityRow = intelliRow ? intelliTables.qualityForTid(intelliRow.quality) : null;
        if (!qualityRow) fail(5, `Intelli quality configuration missing for tid ${entry.tid}`);
        pendingStarts.push({ entry, duration: qualityRow.finish_time });
      }

      const grantTotals = new Map();
      for (const item of pendingFinishes) {
        item.entry.finished = true;
        grantTotals.set(item.itemTid, (grantTotals.get(item.itemTid) ?? 0) + item.quantity);
      }
      for (const item of pendingStarts) {
        item.entry.finish_time = currentSec + item.duration;
      }

      let resPayload = { changes: [] };
      if (grantTotals.size > 0) {
        const grants = [...grantTotals.entries()].map(([tid, num]) => [tid, num]);
        const granted = grantResources(model, grants, gameTables, { codec });
        resPayload = granted?.changes ? granted : (granted?.res ?? { changes: [] });
      }

      const { payload } = saveState(model, modules, state);
      const responseValue = { res: resPayload, intelli_list: payload.intelli_list };
      const data = codec.pack('intelli_to_client', responseValue);
      return {
        data,
        valueForLog: {
          finished: finishTypes,
          started: startTypes,
          isAssistant,
          grants: [...grantTotals.entries()].map(([tid, num]) => ({ tid, num }))
        }
      };
    });
  }

  return {
    moduleId: INTELLI_MODULE_ID,
    commands: Object.freeze([INTELLI_COMMANDS.unlock, INTELLI_COMMANDS.batchHandle]),
    supports: type => Number(type) === INTELLI_COMMANDS.unlock || Number(type) === INTELLI_COMMANDS.batchHandle,
    ensureLoginState,
    execute(type, input) {
      const commandType = Number(type);
      if (commandType === INTELLI_COMMANDS.unlock) return unlock(input);
      if (commandType === INTELLI_COMMANDS.batchHandle) return batchHandle(input);
      fail(1, `Unsupported intelli command ${type}`);
    }
  };
}
