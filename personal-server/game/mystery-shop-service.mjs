import { rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { readMysteryShopTables } from '../config/mystery-shop-tables.mjs';
import { GameError } from './hero-progression.mjs';
import { consumeResources, grantResources } from './resources.mjs';

export const MYSTERY_SHOP_COMMANDS = Object.freeze({ autoRefresh: 91501, manualRefresh: 91502, buy: 91503 });
export const MYSTERY_SHOP_MODULE_ID = 162;
export const MYSTERY_SHOP_DECISION_ID = 'R1-ITEM-MYSTERYSHOP-20261115';

// R1 requires code 5 for failure branches whose original server error code is
// unavailable.  Keep malformed ETF and invalid cell ids on the same boundary.
const CODE_INVALID = 5;
const CODE_UNAVAILABLE = 5;
const fail = (code, message) => { throw new GameError(code, `${message} decisionId=${MYSTERY_SHOP_DECISION_ID}`); };

function positiveInteger(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) fail(CODE_INVALID, `Invalid ${label}`);
  return number;
}

function scalarBytes(module) {
  if (!module) return Buffer.alloc(0);
  if (Array.isArray(module.value) || module.value?.type !== 'Buffer' || module.bits !== 8) {
    fail(CODE_UNAVAILABLE, 'Mystery shop login module is not a scalar binary payload');
  }
  try { return rawBinary(module); }
  catch { fail(CODE_UNAVAILABLE, 'Mystery shop login module is malformed'); }
}

function lowerInteger(value, label) {
  const number = Number(value ?? 0);
  if (!Number.isSafeInteger(number) || number < 0) fail(CODE_UNAVAILABLE, `Mystery shop ${label} is invalid`);
  return number;
}

function normalizeState(state) {
  if (!state || typeof state !== 'object' || !Array.isArray(state.discount_items)) {
    fail(CODE_UNAVAILABLE, 'Mystery shop login data is invalid');
  }
  const seen = new Set();
  const discountItems = state.discount_items.map(row => {
    const cellId = positiveInteger(row?.cell_id, 'mystery shop cell id');
    if (seen.has(cellId)) fail(CODE_UNAVAILABLE, `Mystery shop cell ${cellId} is duplicated`);
    seen.add(cellId);
    return {
      cell_id: cellId,
      discount_item_tid: String(positiveInteger(row?.discount_item_tid, 'mystery shop item tid')),
      discount_price_index: String(positiveInteger(row?.discount_price_index, 'mystery shop discount tid')),
      is_bought: Boolean(row?.is_bought)
    };
  }).sort((left, right) => left.cell_id - right.cell_id);
  return {
    ...state,
    next_auto_refresh_time: String(lowerInteger(state.next_auto_refresh_time, 'next auto refresh time')),
    last_manual_refresh_time: String(lowerInteger(state.last_manual_refresh_time, 'last manual refresh time')),
    manual_refresh_count: lowerInteger(state.manual_refresh_count, 'manual refresh count'),
    buy_times: String(lowerInteger(state.buy_times, 'buy times')),
    customize_auto_refresh_times: lowerInteger(state.customize_auto_refresh_times, 'customized auto refresh times'),
    all_times_data: Array.isArray(state.all_times_data) ? state.all_times_data : [],
    discount_items: discountItems
  };
}

function requestKey(context, cellId) {
  const raw = context?.requestId ?? `mystery-shop:${context?.connection ?? 'direct'}:${context?.seq ?? cellId}`;
  const value = String(raw);
  if (!/^[A-Za-z0-9_.:-]{1,160}$/.test(value)) fail(CODE_INVALID, 'Invalid mystery shop request ID');
  return value;
}

// 东八区每日 05:00 业务日刷新边界：UTC+8 的 05:00 对应 UTC 前一日 21:00，
// 因此 (unixSec + 3 * 3600) / 86400 向下取整即业务日编号。
const BUSINESS_DAY_OFFSET_SECONDS = 3 * 3600;
const SECONDS_PER_DAY = 86400;

function businessDayOf(unixSeconds) {
  return Math.floor((Number(unixSeconds) + BUSINESS_DAY_OFFSET_SECONDS) / SECONDS_PER_DAY);
}

function nextAutoRefreshTimeFor(unixSeconds) {
  return (businessDayOf(unixSeconds) + 1) * SECONDS_PER_DAY - BUSINESS_DAY_OFFSET_SECONDS;
}

function emptyShopState() {
  return {
    next_auto_refresh_time: '0',
    last_manual_refresh_time: '0',
    manual_refresh_count: 0,
    discount_items: [],
    all_times_data: [],
    customize_auto_refresh_times: 0,
    buy_times: '0'
  };
}

function pickWeighted(entries, weightOf, random) {
  let total = 0;
  for (const entry of entries) {
    const w = Math.max(0, Number(weightOf(entry) ?? 0));
    total += w;
  }
  if (total <= 0) return entries[entries.length - 1] ?? null;
  const r = Math.min(Math.max(Number(random()), 0), 0.999999999999) * total;
  let acc = 0;
  for (const entry of entries) {
    const w = Math.max(0, Number(weightOf(entry) ?? 0));
    if (w <= 0) continue;
    acc += w;
    if (r < acc) return entry;
  }
  return entries[entries.length - 1] ?? null;
}

function manualStageWeight(row, manualCount) {
  const pairs = Array.isArray(row?.manual_refresh_cw) ? row.manual_refresh_cw : [];
  if (!pairs.length) return Number(row?.auto_refresh_weight ?? 0);
  for (const [stage, weight] of pairs) {
    if (manualCount <= Number(stage)) return Number(weight ?? 0);
  }
  return Number(pairs[pairs.length - 1]?.[1] ?? 0);
}

export function createMysteryShopService({
  store,
  codec,
  tables = readMysteryShopTables(),
  gameTables,
  now = Date.now,
  random = Math.random,
  logger = () => {}
}) {
  if (!store?.transaction || !store?.inspect) throw new Error('Mystery shop store is unavailable');
  if (!gameTables?.Item?.size) throw new Error('Mystery shop resource tables are unavailable');
  const log = event => { try { logger(event); } catch {} };

  store.inspect(db => db.exec(`
    CREATE TABLE IF NOT EXISTS mystery_shop_purchases (
      role_id INTEGER NOT NULL,
      request_id TEXT NOT NULL,
      cell_id INTEGER NOT NULL,
      discount_item_tid INTEGER NOT NULL,
      discount_price_index INTEGER NOT NULL,
      cost_item INTEGER NOT NULL,
      price INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY(role_id, request_id)
    );
  `));

  function readState(model, { require = true } = {}) {
    const modules = new Map(model.state.modules.value);
    const bytes = scalarBytes(modules.get(MYSTERY_SHOP_MODULE_ID));
    if (!bytes.length) {
      if (require) fail(CODE_UNAVAILABLE, 'Mystery shop has no authoritative login state');
      return { modules, state: null };
    }
    let decoded;
    try { decoded = codec.unpack('pb_mystery_shop', bytes); }
    catch { fail(CODE_UNAVAILABLE, 'Mystery shop login data is invalid'); }
    return { modules, state: normalizeState(decoded) };
  }

  function writeState(model, modules, state) {
    modules.set(MYSTERY_SHOP_MODULE_ID, serializedBinary(codec.pack('pb_mystery_shop', state)));
    model.state.modules.value = [...modules];
  }

  function resolvedOffer(state, cellId) {
    const offer = state.discount_items.find(row => Number(row.cell_id) === cellId);
    if (!offer) fail(CODE_UNAVAILABLE, `Mystery shop cell ${cellId} is not present in authoritative state`);
    if (offer.is_bought) fail(CODE_UNAVAILABLE, `Mystery shop cell ${cellId} was already bought`);
    const cell = tables.cell(cellId);
    const item = tables.item(offer.discount_item_tid);
    const discount = tables.discount(offer.discount_price_index);
    if (!cell) fail(CODE_UNAVAILABLE, `Mystery shop cell ${cellId} is missing from configuration`);
    if (!item) fail(CODE_UNAVAILABLE, `Mystery shop item ${offer.discount_item_tid} is missing from configuration`);
    if (!discount) fail(CODE_UNAVAILABLE, `Mystery shop discount ${offer.discount_price_index} is missing from configuration`);
    if (cell.pre_condition !== undefined || item.pre_condition !== undefined) {
      fail(
        CODE_UNAVAILABLE,
        `Mystery shop eligibility pre_condition for cell ${cellId} and item ${item.tid} is not recovered`
      );
    }
    const itemLibraryType = Math.floor(Number(item.tid) / 10000000);
    if (itemLibraryType !== Number(cell.cell_lib_type) || Number(discount.discount_lib_type) !== Number(cell.cell_lib_type)) {
      fail(CODE_UNAVAILABLE, `Mystery shop cell ${cellId} has mismatched item and discount families`);
    }
    // MysteryShopMgr.GetItemPrice (PROTOTYPE 19):
    // Lua 1-based lookup itemCfg.discount_price[discountCfg.discount_idx]
    // directly yields the final discounted price (no secondary multiplication).
    const discountIdx = Number(discount.discount_idx);
    const priceIndex = discountIdx - 1;
    const price = Number(item.discount_price[priceIndex]);
    if (!Number.isSafeInteger(price) || price <= 0) {
      fail(CODE_UNAVAILABLE, `Mystery shop item ${item.tid} has no price at discount index ${discount.discount_idx}`);
    }
    return { offer, cell, item, discount, price };
  }

  function eligibleItemsByLib() {
    const grouped = new Map();
    for (const row of tables.rows.ItemLib.values()) {
      if (row.pre_condition !== undefined) continue;
      const libType = Math.floor(Number(row.tid) / 10000000);
      if (!grouped.has(libType)) grouped.set(libType, []);
      grouped.get(libType).push(row);
    }
    for (const list of grouped.values()) {
      list.sort((left, right) => Number(left.tid) - Number(right.tid));
    }
    return grouped;
  }

  function generateDiscountItems({ mode = 'auto', manualRefreshCount = 0 } = {}) {
    const byLib = eligibleItemsByLib();
    const cells = [...tables.rows.Cell.values()].sort((left, right) => Number(left.tid) - Number(right.tid));
    const usedByLib = new Map();
    const items = [];
    for (const cell of cells) {
      if (cell.pre_condition !== undefined) continue;
      const libType = Number(cell.cell_lib_type);
      const pool = byLib.get(libType) ?? [];
      if (!pool.length) continue;
      let used = usedByLib.get(libType);
      if (!used) {
        used = new Set();
        usedByLib.set(libType, used);
      }
      const available = pool.filter(row => !used.has(Number(row.tid)));
      const candidates = available.length ? available : pool;
      const chosenItem = candidates[Math.floor(Math.min(Math.max(Number(random()), 0), 0.999999999999) * candidates.length)];
      used.add(Number(chosenItem.tid));

      const discountPool = tables.discountByType.get(libType) ?? [];
      const chosenDiscount = pickWeighted(
        discountPool,
        row => mode === 'manual' ? manualStageWeight(row, manualRefreshCount) : Number(row.auto_refresh_weight ?? 0),
        random
      );
      if (!chosenDiscount) continue;
      items.push({
        cell_id: Number(cell.tid),
        discount_item_tid: String(chosenItem.tid),
        discount_price_index: String(chosenDiscount.tid),
        is_bought: false
      });
    }
    return items;
  }

  function manualRefreshTier(count) {
    const target = count + 1;
    const tiers = [...tables.rows.ManualRefresh.values()].sort((left, right) => Number(left.tid) - Number(right.tid));
    let chosen = null;
    for (const tier of tiers) {
      if (Number(tier.tid) <= target) chosen = tier;
    }
    return chosen;
  }

  function autoRefresh() {
    const nowSec = Math.floor(Number(now()) / 1000);
    return store.transaction(model => {
      const { modules, state: existing } = readState(model, { require: false });
      const current = existing ? { ...existing, discount_items: existing.discount_items.map(row => ({ ...row })) } : emptyShopState();
      const nextRefresh = Number(current.next_auto_refresh_time ?? 0);
      const hasValidItems = current.discount_items.length > 0 && nextRefresh > nowSec;
      const lastManual = Number(current.last_manual_refresh_time ?? 0);
      const crossedDay = current.manual_refresh_count > 0 && businessDayOf(lastManual) !== businessDayOf(nowSec);

      if (hasValidItems) {
        if (crossedDay) {
          current.manual_refresh_count = 0;
          writeState(model, modules, current);
        }
        const data = codec.pack('pb_mystery_shop', current);
        return {
          schema: 'pb_mystery_shop',
          value: current,
          data,
          refreshed: false,
          valueForLog: { refreshed: false, itemCount: current.discount_items.length, nextAutoRefreshTime: current.next_auto_refresh_time }
        };
      }

      const nextState = {
        ...current,
        next_auto_refresh_time: String(nextAutoRefreshTimeFor(nowSec)),
        manual_refresh_count: crossedDay || !existing ? 0 : current.manual_refresh_count,
        discount_items: generateDiscountItems({ mode: 'auto' })
      };
      writeState(model, modules, nextState);
      const data = codec.pack('pb_mystery_shop', nextState);
      log({
        event: 'mystery_shop_auto_refreshed',
        roleId: model.state.roleId,
        itemCount: nextState.discount_items.length,
        nextAutoRefreshTime: nextState.next_auto_refresh_time
      });
      return {
        schema: 'pb_mystery_shop',
        value: nextState,
        data,
        refreshed: true,
        valueForLog: { refreshed: true, itemCount: nextState.discount_items.length, nextAutoRefreshTime: nextState.next_auto_refresh_time }
      };
    });
  }

  function manualRefresh() {
    const nowSec = Math.floor(Number(now()) / 1000);
    return store.transaction(model => {
      const { modules, state: existing } = readState(model, { require: false });
      const current = existing ? { ...existing, discount_items: existing.discount_items.map(row => ({ ...row })) } : emptyShopState();
      const lastManual = Number(current.last_manual_refresh_time ?? 0);
      if (current.manual_refresh_count > 0 && businessDayOf(lastManual) !== businessDayOf(nowSec)) {
        current.manual_refresh_count = 0;
      }
      const maxManual = Number(tables.rows.Const.get(1)?.max_manual_refresh ?? 5);
      if (current.manual_refresh_count >= maxManual) {
        fail(CODE_UNAVAILABLE, 'Mystery shop manual refresh daily limit reached');
      }
      const tier = manualRefreshTier(current.manual_refresh_count);
      if (!tier) fail(CODE_UNAVAILABLE, 'Mystery shop manual refresh price tier is missing');
      const consumed = consumeResources(model, [[Number(tier.currency_type), Number(tier.price)]], CODE_UNAVAILABLE, { codec, now });
      const nextCount = current.manual_refresh_count + 1;
      const nextRefresh = Number(current.next_auto_refresh_time ?? 0);
      const nextState = {
        ...current,
        next_auto_refresh_time: String(nextRefresh > nowSec ? nextRefresh : nextAutoRefreshTimeFor(nowSec)),
        last_manual_refresh_time: String(nowSec),
        manual_refresh_count: nextCount,
        discount_items: generateDiscountItems({ mode: 'manual', manualRefreshCount: nextCount })
      };
      writeState(model, modules, nextState);
      const value = {
        shop: nextState,
        res_change: { changes: consumed.changes, is_overflow: false }
      };
      const data = codec.pack('pb_mystery_shop_manual_refresh_back', value);
      log({
        event: 'mystery_shop_manual_refreshed',
        roleId: model.state.roleId,
        manualRefreshCount: nextCount,
        costItem: Number(tier.currency_type),
        price: Number(tier.price),
        itemCount: nextState.discount_items.length
      });
      return {
        schema: 'pb_mystery_shop_manual_refresh_back',
        value,
        data,
        valueForLog: { manualRefreshCount: nextCount, price: Number(tier.price), itemCount: nextState.discount_items.length }
      };
    });
  }

  function buy(input, context = {}) {
    const raw = input && typeof input === 'object' && !Array.isArray(input) ? (input.value ?? input.cell_id ?? input.cellId) : input;
    const cellId = positiveInteger(raw, 'mystery shop cell id');
    const key = requestKey(context, cellId);
    return store.transaction((model, db) => {
      const previous = db.prepare('SELECT payload_json FROM mystery_shop_purchases WHERE role_id=? AND request_id=?')
        .get(model.state.roleId, key);
      if (previous) {
        const previousValue = JSON.parse(previous.payload_json);
        return {
          schema: 'pb_res_to_client',
          value: previousValue,
          data: codec.pack('pb_res_to_client', previousValue),
          duplicate: true,
          cellId
        };
      }

      const { modules, state } = readState(model);
      const offer = resolvedOffer(state, cellId);
      const consumed = consumeResources(model, [[Number(offer.item.cost_item), offer.price]], CODE_UNAVAILABLE, { codec, now });
      const granted = grantResources(model, [[Number(offer.item.item), Number(offer.item.count)]], gameTables, { codec });
      const value = { changes: [...consumed.changes, ...granted.changes], is_overflow: false };

      const index = state.discount_items.findIndex(row => Number(row.cell_id) === cellId);
      state.discount_items[index].is_bought = true;
      state.buy_times = String(BigInt(state.buy_times) + 1n);
      writeState(model, modules, state);
      const data = codec.pack('pb_res_to_client', value);
      db.prepare(`INSERT INTO mystery_shop_purchases
        (role_id,request_id,cell_id,discount_item_tid,discount_price_index,cost_item,price,payload_json,created_at)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(
        model.state.roleId,
        key,
        cellId,
        Number(offer.offer.discount_item_tid),
        Number(offer.offer.discount_price_index),
        Number(offer.item.cost_item),
        offer.price,
        JSON.stringify(value),
        new Date(Number(now())).toISOString()
      );
      log({
        event: 'mystery_shop_purchase_committed',
        roleId: model.state.roleId,
        cellId,
        itemTid: Number(offer.item.item),
        count: Number(offer.item.count),
        costItem: Number(offer.item.cost_item),
        price: offer.price
      });
      return { schema: 'pb_res_to_client', value, data, duplicate: false, cellId };
    });
  }

  async function decode(type, data, { etf } = {}) {
    const commandType = Number(type);
    if (!Object.values(MYSTERY_SHOP_COMMANDS).includes(commandType)) fail(CODE_INVALID, 'Unsupported mystery shop command');
    const bytes = Buffer.from(data ?? Buffer.alloc(0));
    if (commandType === MYSTERY_SHOP_COMMANDS.autoRefresh || commandType === MYSTERY_SHOP_COMMANDS.manualRefresh) {
      if (!bytes.length) return null;
      if (typeof etf !== 'function') return null;
      try {
        const decoded = await etf(bytes);
        return decoded?.value ?? decoded ?? null;
      } catch {
        return null;
      }
    }
    if (typeof etf !== 'function') fail(CODE_UNAVAILABLE, 'Mystery shop ETF decoder is unavailable');
    if (!bytes.length) fail(CODE_INVALID, 'Mystery shop request is empty');
    let decoded;
    try { decoded = await etf(bytes); }
    catch { fail(CODE_INVALID, 'Mystery shop request is not valid ETF'); }
    return decoded?.value ?? decoded;
  }

  function execute(type, input, context) {
    const commandType = Number(type);
    if (commandType === MYSTERY_SHOP_COMMANDS.buy) return buy(input, context);
    if (commandType === MYSTERY_SHOP_COMMANDS.autoRefresh) return autoRefresh();
    if (commandType === MYSTERY_SHOP_COMMANDS.manualRefresh) return manualRefresh();
    fail(CODE_INVALID, 'Unsupported mystery shop command');
  }

  function loginPayload() {
    return store.transaction(model => {
      const { state } = readState(model, { require: false });
      return state ? { present: true, data: codec.pack('pb_mystery_shop', state) } : { present: false, data: Buffer.alloc(0) };
    });
  }

  const supportedTypes = new Set(Object.values(MYSTERY_SHOP_COMMANDS));

  return {
    supports: type => supportedTypes.has(Number(type)),
    isEtfRequest: type => supportedTypes.has(Number(type)),
    requestSchema: type => Number(type) === MYSTERY_SHOP_COMMANDS.buy
      ? 'etf_integer_cell_id'
      : supportedTypes.has(Number(type)) ? 'etf_nil' : null,
    responseSchema: type => Number(type) === MYSTERY_SHOP_COMMANDS.buy ? 'pb_res_to_client'
      : Number(type) === MYSTERY_SHOP_COMMANDS.manualRefresh ? 'pb_mystery_shop_manual_refresh_back'
        : Number(type) === MYSTERY_SHOP_COMMANDS.autoRefresh ? 'pb_mystery_shop' : null,
    decode,
    execute,
    loginPayload,
    moduleId: MYSTERY_SHOP_MODULE_ID
  };
}
