import { finishGuildTask } from './guild-active.mjs';
import { rawBinary } from '../protocol/game-codec.mjs';
import { readHeroLeaseTables } from '../config/hero-lease-tables.mjs';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { GameError } from './hero-progression.mjs';
import { consumeResources, grantResources } from './resources.mjs';
import { recordCountStatistic } from './activity-vitality.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { tableAsset } from '../assets.mjs';
import { gameDayIndex } from './time.mjs';

export const HOOK_LOGIN_MODULE_ID = 89;
export const HOOK_COMMANDS = Object.freeze({
  GATHER: 78201,
  PREVIEW: 78202,
  FAST_GATHER: 78203
});

const SUPPORTED = new Set(Object.values(HOOK_COMMANDS));
const CODE_INVALID = 1;
const CODE_STATE = 5;
const CODE_LIMIT = 305;

function fail(code, message) { throw new GameError(code, message); }

const DEFAULT_HOOK_TABLE_PATH = tableAsset('HookTable.data.json.gz');
let cachedHookTables = null;
export function readHookTables(file = DEFAULT_HOOK_TABLE_PATH) {
  if (file === DEFAULT_HOOK_TABLE_PATH && !process.env.FC_ASSET_ROOT && cachedHookTables) return cachedHookTables;
  const parsed = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
  const raw = parsed?.tables ?? parsed ?? {};
  const toMap = list => {
    const map = new Map();
    const rows = Array.isArray(list) ? list : (list?.rows ?? Object.values(list ?? {}));
    for (const row of rows) {
      const tid = Number(row?.tid ?? 0);
      if (Number.isSafeInteger(tid) && tid > 0) map.set(tid, row);
    }
    return map;
  };
  const types = toMap(raw.Type);
  const stages = toMap(raw.Stage);
  const fastTypes = toMap(raw.FastHookType);
  const firstStageByType = new Map();
  const stagesByType = new Map();
  for (const row of stages.values()) {
    const bt = Number(row.belong_hook_type ?? 0);
    if (bt > 0) {
      if (!firstStageByType.has(bt)) firstStageByType.set(bt, row);
      let list = stagesByType.get(bt);
      if (!list) {
        list = [];
        stagesByType.set(bt, list);
      }
      list.push(row);
    }
  }
  for (const list of stagesByType.values()) {
    list.sort((a, b) => Number(a.tid) - Number(b.tid));
  }
  const result = { types, stages, fastTypes, firstStageByType, stagesByType };
  if (file === DEFAULT_HOOK_TABLE_PATH && !process.env.FC_ASSET_ROOT) cachedHookTables = result;
  return result;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS hook_state (
  role_id INTEGER NOT NULL,
  hook_type INTEGER NOT NULL,
  last_reap_time INTEGER NOT NULL,
  last_gather_time INTEGER NOT NULL,
  rand_reap_time INTEGER NOT NULL,
  cache_json TEXT NOT NULL DEFAULT '[]',
  fast_count_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  PRIMARY KEY(role_id,hook_type)
);
`;

export function createHookService({
  store,
  codec,
  tables = readHookTables(),
  gameTables = null,
  peakTowerLayer = () => 1,
  now = Date.now,
  logger = () => {}
}) {
  const log = event => { try { logger(event); } catch {} };
  store.inspect(db => db.exec(SCHEMA));
  const resourceTables = () => gameTables ?? readGameTables();
  const nowSec = () => Math.floor(Number(now()) / 1000);
  const isoNow = () => new Date(Number(now())).toISOString();

  const campSlots = new Map(readHeroLeaseTables().hooks.map(row => [row.tid, row.index]));

  function campPlacements(state) {
    const modules = new Map(state.modules.value);
    const slot = modules.get(143)?.value?.[0];
    const guild = modules.get(24);
    if (!slot || !guild || !Number(codec.unpack('pb_res_guild_login', rawBinary(guild)).guildId)) return new Map();
    const lease = codec.unpack('pb_role_lease_hero', rawBinary(slot));
    return new Map((lease.place_heroes ?? []).map(place => [place.index, place]));
  }

  // HookGuildCampData uses a full-period yield and clears the cache on harvest.
  function campEntry(entry, hookType, place, currentSec) {
    const stageId = hookType * 100000 + place.hero.quality * 1000 + Number(place.hero.star ?? 0);
    const stage = tables.stages.get(stageId);
    if (!stage || stage.belong_hook_type !== hookType) fail(CODE_STATE, 'Camp production stage unavailable');
    const start = Number(place.place_stamp);
    if (!Number.isSafeInteger(start) || start <= 0) fail(CODE_STATE, 'Invalid camp placement time');
    const since = entry._missing ? start : Math.max(start, entry.lastGatherTime);
    const period = tables.types.get(hookType).max_fixed_period;
    const elapsed = Math.max(0, Math.min(period, currentSec - since));
    const integerAwards = stage.fixed_award.map(([tid, count]) => [tid, Math.floor(count * elapsed / period)])
      .filter(([, count]) => count > 0);
    return {
      entry: { ...entry, lastGatherTime: since, lastReapTime: since, randReapTime: since, cache: [] },
      integerAwards, remainderCache: []
    };
  }

  function stageForType(hookType, roleId) {
    if (hookType === 10) {
      const layer = Math.max(1, Math.min(9000, Number(peakTowerLayer(roleId) || 1)));
      const targetTid = 1000000 + layer;
      const exact = tables.stages.get(targetTid);
      if (exact) return exact;
      const list = tables.stagesByType?.get(10) ?? [];
      let matched = null;
      for (const row of list) {
        if (Number(row.tid) <= targetTid) matched = row;
        else break;
      }
      return matched ?? tables.stages.get(1000001) ?? tables.firstStageByType.get(10) ?? null;
    }
    if (hookType === 20) {
      return tables.stages.get(2000001) ?? tables.firstStageByType.get(20) ?? null;
    }
    return tables.firstStageByType.get(hookType) ?? null;
  }

  function initialHookTime(db, roleId, hookType, currentSec) {
    if (hookType === 10 && roleId > 0) {
      try {
        const hasPeak = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='peak_tower_state'").get();
        if (hasPeak) {
          const pt = db.prepare('SELECT max_layer, max_layer_time FROM peak_tower_state WHERE role_id=?').get(roleId);
          if (Number(pt?.max_layer ?? 0) >= 1 && pt?.max_layer_time) {
            const parsedSec = Math.floor(Date.parse(String(pt.max_layer_time)) / 1000);
            if (Number.isFinite(parsedSec) && parsedSec > 0) {
              const typeCfg = tables.types.get(hookType);
              const maxSec = Number(typeCfg?.max_fixed_period ?? 86400);
              return Math.max(currentSec - maxSec, Math.min(currentSec, parsedSec));
            }
          }
        }
      } catch {}
    }
    return currentSec;
  }

  function readRow(db, roleId, hookType, currentSec, { persistIfMissing = false } = {}) {
    const row = db.prepare('SELECT * FROM hook_state WHERE role_id=? AND hook_type=?').get(roleId, hookType);
    if (!row) {
      const startSec = initialHookTime(db, roleId, hookType, currentSec);
      const created = {
        hookType,
        lastReapTime: startSec,
        lastGatherTime: startSec,
        randReapTime: startSec,
        cache: [],
        fastCount: { day: 0, free: 0, paid: 0, time: currentSec },
        _missing: true
      };
      if (persistIfMissing && roleId > 0) {
        writeRow(db, roleId, created);
        created._missing = false;
      }
      return created;
    }
    let cache = [];
    let fastCount = { day: 0, free: 0, paid: 0, time: currentSec };
    try {
      const parsed = JSON.parse(row.cache_json || '[]');
      if (Array.isArray(parsed)) cache = parsed;
    } catch {}
    try {
      const parsed = JSON.parse(row.fast_count_json || '{}');
      if (parsed && typeof parsed === 'object') fastCount = { ...fastCount, ...parsed };
    } catch {}
    return {
      hookType,
      lastReapTime: Number(row.last_reap_time ?? currentSec),
      lastGatherTime: Number(row.last_gather_time ?? currentSec),
      randReapTime: Number(row.rand_reap_time ?? currentSec),
      cache,
      fastCount,
      _missing: false
    };
  }

  function reapEntry(hookType, roleId, entry, currentSec) {
    const typeCfg = tables.types.get(hookType);
    const maxSec = Number(typeCfg?.max_fixed_period ?? 86400);
    const cappedEnd = Math.min(currentSec, Number(entry.lastGatherTime ?? currentSec) + maxSec);
    const prevReap = Number(entry.lastReapTime ?? currentSec);
    const elapsed = Math.max(0, cappedEnd - prevReap);
    const { totals, integerAwards, remainderCache } = computeAccrual(hookType, roleId, entry, elapsed);
    const nextCache = [];
    for (const [tid, total] of totals) {
      if (total > 1e-6) nextCache.push({ tid: String(tid), num: Number(total.toFixed(4)) });
    }
    const nextReap = Math.max(prevReap, cappedEnd);
    const changed = Boolean(entry._missing) || elapsed > 0 || nextReap !== prevReap;
    const updated = {
      ...entry,
      lastReapTime: nextReap,
      cache: elapsed > 0 ? nextCache : entry.cache,
      _missing: false
    };
    return { entry: updated, changed, integerAwards, remainderCache };
  }

  function writeRow(db, roleId, entry) {
    db.prepare(`INSERT INTO hook_state(role_id,hook_type,last_reap_time,last_gather_time,rand_reap_time,cache_json,fast_count_json,updated_at)
      VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(role_id,hook_type) DO UPDATE SET
        last_reap_time=excluded.last_reap_time,
        last_gather_time=excluded.last_gather_time,
        rand_reap_time=excluded.rand_reap_time,
        cache_json=excluded.cache_json,
        fast_count_json=excluded.fast_count_json,
        updated_at=excluded.updated_at`)
      .run(
        roleId, entry.hookType, entry.lastReapTime, entry.lastGatherTime, entry.randReapTime,
        JSON.stringify(entry.cache ?? []), JSON.stringify(entry.fastCount ?? {}), isoNow()
      );
  }

  function computeAccrual(hookType, roleId, entry, elapsedSec) {
    const typeCfg = tables.types.get(hookType);
    const stageCfg = stageForType(hookType, roleId);
    const maxSec = Number(typeCfg?.max_fixed_period ?? 86400);
    const cappedSec = Math.max(0, Math.min(maxSec, elapsedSec));
    const totals = new Map();
    for (const item of entry.cache ?? []) {
      const tid = Number(item?.tid ?? 0);
      const num = Number(item?.num ?? 0);
      if (tid > 0 && num > 0) totals.set(tid, (totals.get(tid) ?? 0) + num);
    }
    const fixedAwards = Array.isArray(stageCfg?.fixed_award) ? stageCfg.fixed_award : [];
    for (const pair of fixedAwards) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const tid = Number(pair[0]);
      const hourlyRate = Number(pair[1]);
      if (tid > 0 && hourlyRate > 0 && cappedSec > 0) {
        totals.set(tid, (totals.get(tid) ?? 0) + (hourlyRate * cappedSec) / 3600);
      }
    }
    const integerAwards = [];
    const remainderCache = [];
    for (const [tid, total] of totals) {
      const whole = Math.floor(total);
      const frac = Number((total - whole).toFixed(4));
      if (whole > 0) integerAwards.push([tid, whole]);
      if (frac > 0) remainderCache.push({ tid: String(tid), num: frac });
    }
    return { totals, integerAwards, remainderCache, cappedSec };
  }

  function hookPb(entry) {
    return {
      type: Number(entry.hookType),
      cache_list: (entry.cache ?? []).map(item => ({ tid: String(item.tid), num: Number(item.num ?? 0) })),
      last_reap_time: Number(entry.lastReapTime ?? 0),
      last_gather_time: Number(entry.lastGatherTime ?? 0),
      old_stage: [],
      rand_reap_time: Number(entry.randReapTime ?? 0)
    };
  }

  function fastHookPb(fastTypeTid, fastCount, currentSec) {
    const day = gameDayIndex(currentSec);
    const sameDay = Number(fastCount?.day ?? 0) === day;
    const free = sameDay ? Number(fastCount?.free ?? 0) : 0;
    const paid = sameDay ? Number(fastCount?.paid ?? 0) : 0;
    return {
      type: Number(fastTypeTid),
      fast_count: { flush_time: Number(currentSec), count_list: [free, paid] }
    };
  }

  function preview(bytes) {
    const req = codec.unpack('pb_hook_gather_or_preview_req', bytes ?? Buffer.alloc(0));
    const typeList = (req?.type_list ?? []).map(Number).filter(n => Number.isSafeInteger(n) && n > 0);
    if (!typeList.length) fail(CODE_INVALID, 'Hook type_list is empty');
    const currentSec = nowSec();
    return store.inspect(db => {
      db.exec(SCHEMA);
      const { state } = store.read();
      const roleId = state.roleId;
      const placements = campPlacements(state);
      const awardsMap = new Map();
      const hooks = [];
      for (const hookType of typeList) {
        if (!tables.types.has(hookType)) fail(CODE_INVALID, `Unknown hook type ${hookType}`);
        const place = placements.get(campSlots.get(hookType));
        if (campSlots.has(hookType) && !place) continue;
        const entry = readRow(db, roleId, hookType, currentSec);
        const reaped = place
          ? campEntry(entry, hookType, place, currentSec)
          : reapEntry(hookType, roleId, entry, currentSec);
        if (reaped.changed && roleId > 0) writeRow(db, roleId, reaped.entry);
        for (const [tid, num] of reaped.integerAwards) {
          awardsMap.set(tid, (awardsMap.get(tid) ?? 0) + num);
        }
        hooks.push(hookPb(reaped.entry));
      }
      const award = [...awardsMap.entries()].map(([tid, num]) => ({
        tid: String(tid),
        num: String(num),
        uid: '0',
        extra: Buffer.alloc(0)
      }));
      const value = { award, hook: hooks };
      log({ event: 'hook_previewed', types: typeList, awardCount: award.length });
      return { value, data: codec.pack('pb_hook_preview_rsp', value) };
    });
  }

  function gather(bytes) {
    const req = codec.unpack('pb_hook_gather_or_preview_req', bytes ?? Buffer.alloc(0));
    const typeList = (req?.type_list ?? []).map(Number).filter(n => Number.isSafeInteger(n) && n > 0);
    if (!typeList.length) fail(CODE_INVALID, 'Hook type_list is empty');
    const currentSec = nowSec();
    return store.transaction((model, db) => {
      db.exec(SCHEMA);
      const roleId = model.state.roleId;
      const placements = campPlacements(model.state);
      let harvestedCamp = false;
      const awards = [];
      const hooks = [];
      for (const hookType of typeList) {
        if (!tables.types.has(hookType)) fail(CODE_INVALID, `Unknown hook type ${hookType}`);
        const place = placements.get(campSlots.get(hookType));
        if (campSlots.has(hookType) && !place) continue;
        const entry = readRow(db, roleId, hookType, currentSec);
        const { integerAwards, remainderCache } = place
          ? campEntry(entry, hookType, place, currentSec)
          : reapEntry(hookType, roleId, entry, currentSec);
        if (place) harvestedCamp = true;
        awards.push(...integerAwards);
        const updated = {
          ...entry,
          lastReapTime: currentSec,
          lastGatherTime: currentSec,
          randReapTime: currentSec,
          cache: remainderCache
        };
        writeRow(db, roleId, updated);
        hooks.push(hookPb(updated));
        recordCountStatistic({
          model,
          codec,
          gameTables: resourceTables(),
          slot: 4,
          expandIds: [1000 + hookType],
          amount: 1,
          seconds: currentSec
        });
      }
      const changes = awards.length
        ? grantResources(model, awards, resourceTables(), { codec }).changes
        : [];
      const value = {
        res_changes: { changes, is_overflow: false },
        hooks
      };
      log({ event: 'hook_gathered', types: typeList, changes: changes.length });
      const pushes = harvestedCamp ? finishGuildTask(db, codec, roleId, currentSec, 7) : [];
      return { pushes, value, data: codec.pack('pb_hook_gather_rsp', value) };
    });
  }

  function fastGather(bytesOrParams) {
    const req = Buffer.isBuffer(bytesOrParams) || bytesOrParams instanceof Uint8Array
      ? codec.unpack('pb_hook_fast_gather_req', bytesOrParams)
      : (bytesOrParams ?? {});
    const hookType = Number(req?.type ?? 10);
    const count = Math.max(1, Number(req?.count ?? 1));
    const typeCfg = tables.types.get(hookType);
    if (!typeCfg) fail(CODE_INVALID, `Unknown hook type ${hookType}`);
    const fastCfg = tables.fastTypes.get(Number(typeCfg.fast_gather_type ?? 0));
    if (!fastCfg) fail(CODE_STATE, `Fast hook configuration missing for type ${hookType}`);
    const currentSec = nowSec();
    const day = gameDayIndex(currentSec);
    return store.transaction((model, db) => {
      db.exec(SCHEMA);
      const roleId = model.state.roleId;
      const entry = readRow(db, roleId, hookType, currentSec);
      const sameDay = Number(entry.fastCount?.day ?? 0) === day;
      let freeUsed = sameDay ? Number(entry.fastCount?.free ?? 0) : 0;
      let paidUsed = sameDay ? Number(entry.fastCount?.paid ?? 0) : 0;
      const maxFree = Number(fastCfg.fast_gather_n?.[0] ?? 0);
      const maxPaid = Number(fastCfg.fast_gather_n?.[1] ?? 0);
      const prices = Array.isArray(fastCfg.fast_gather_price) ? fastCfg.fast_gather_price.map(Number) : [];
      const costItem = Number(fastCfg.fast_gather_cost_item ?? 101500);
      const fastTime = Math.max(60, Number(fastCfg.fast_gather_time ?? 7200));

      const changes = [];
      let executed = 0;
      for (let i = 0; i < count; i++) {
        if (freeUsed < maxFree) {
          freeUsed += 1;
        } else if (paidUsed < maxPaid) {
          const price = prices[Math.min(paidUsed, Math.max(0, prices.length - 1))] ?? 0;
          if (price > 0) {
            const currentQty = Number(model.resources?.get?.(String(costItem))?.num ?? 0);
            if (currentQty < price) {
              if (executed > 0) break;
              fail(301, 'Insufficient currency for fast hook');
            }
            const deducted = consumeResources(model, [[costItem, price]]);
            changes.push(...deducted.changes);
          }
          paidUsed += 1;
        } else {
          if (executed > 0) break;
          fail(CODE_LIMIT, 'Daily fast hook limit reached');
        }
        const { integerAwards } = computeAccrual(hookType, roleId, { cache: [] }, fastTime);
        if (integerAwards.length) {
          const granted = grantResources(model, integerAwards, resourceTables(), { codec });
          changes.push(...granted.changes);
        }
        executed += 1;
      }

      const updated = {
        ...entry,
        fastCount: { day, free: freeUsed, paid: paidUsed, time: currentSec }
      };
      writeRow(db, roleId, updated);
      if (executed > 0) {
        recordCountStatistic({
          model,
          codec,
          gameTables: resourceTables(),
          slot: 4,
          expandIds: [2000 + Number(fastCfg.tid)],
          amount: executed,
          seconds: currentSec
        });
      }
      const value = {
        res_changes: { changes, is_overflow: false },
        hooks: [hookPb(updated)],
        fast_hooks: fastHookPb(fastCfg.tid, updated.fastCount, currentSec)
      };
      log({ event: 'hook_fast_gathered', hookType, executed, changes: changes.length });
      return { value, data: codec.pack('pb_hook_fast_rsp', value) };
    });
  }

  function loginPayload() {
    const currentSec = nowSec();
    return store.inspect(db => {
      db.exec(SCHEMA);
      let roleId = 0;
      try { roleId = store.read().state.roleId; } catch { roleId = 0; }
      const rows = roleId > 0
        ? db.prepare('SELECT * FROM hook_state WHERE role_id=?').all(roleId)
        : [];
      const byType = new Map();
      const placements = roleId > 0 ? campPlacements(store.read().state) : new Map();
      for (const [type, index] of campSlots) {
        const place = placements.get(index);
        if (place && tables.types.has(type)) {
          const entry = readRow(db, roleId, type, currentSec);
          const since = Math.max(Number(place.place_stamp), entry._missing ? 0 : entry.lastGatherTime);
          byType.set(type, { ...entry, lastGatherTime: since, lastReapTime: since, cache: [] });
        }
      }
      for (const row of rows) {
        if (campSlots.has(Number(row.hook_type))) continue;
        const entry = readRow(db, roleId, Number(row.hook_type), currentSec);
        const reaped = reapEntry(entry.hookType, roleId, entry, currentSec);
        if (reaped.changed && roleId > 0) writeRow(db, roleId, reaped.entry);
        byType.set(reaped.entry.hookType, reaped.entry);
      }
      // HookMgr.ParseHookInfo returns early when info.hooks is empty/nil,
      // leaving fastHookDataMap = nil and breaking AssistantPeakTowerBuyAward.
      // Always include at least the baseline PeakTower (10) and SoulTrial (20)
      // hook entries so HookMgr initializes hookDataMap and fastHookDataMap.
      for (const defaultType of [10, 20]) {
        if (!byType.has(defaultType) && tables.types.has(defaultType)) {
          const entry = readRow(db, roleId, defaultType, currentSec, { persistIfMissing: true });
          const reaped = reapEntry(defaultType, roleId, entry, currentSec);
          if (reaped.changed && roleId > 0) writeRow(db, roleId, reaped.entry);
          byType.set(defaultType, reaped.entry);
        }
      }
      const hooks = [];
      const fastHooks = [];
      for (const entry of byType.values()) {
        hooks.push(hookPb(entry));
        const typeCfg = tables.types.get(entry.hookType);
        const fastTid = Number(typeCfg?.fast_gather_type ?? 0);
        if (fastTid > 0) fastHooks.push(fastHookPb(fastTid, entry.fastCount, currentSec));
      }
      return codec.pack('pb_hook_info', { hooks, fast_hooks: fastHooks });
    });
  }

  function supports(type) { return SUPPORTED.has(Number(type)); }

  function execute(type, bytes) {
    switch (Number(type)) {
      case HOOK_COMMANDS.GATHER: return gather(bytes);
      case HOOK_COMMANDS.PREVIEW: return preview(bytes);
      case HOOK_COMMANDS.FAST_GATHER: return fastGather(bytes);
      default: fail(CODE_INVALID, `Unsupported hook command ${type}`);
    }
  }

  return {
    moduleId: HOOK_LOGIN_MODULE_ID,
    commands: HOOK_COMMANDS,
    supports,
    execute,
    preview,
    gather,
    fastGather,
    loginPayload
  };
}
