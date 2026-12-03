import { rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { GameError } from './hero-progression.mjs';
import { grantResources } from './resources.mjs';
import { gameDayIndex } from './time.mjs';

const DIAMOND_FUND_MODULE = 532;
const DIAMOND_FUND_RECHARGE = 89;
const DIAMOND_FUND_HANDLE_FLAG = 76;
const DIAMOND_FUND_CYCLE_DAYS = 15;
const DIAMOND_FUND_CYCLE_SECONDS = DIAMOND_FUND_CYCLE_DAYS * 86400;

const slotForType = type => {
  if (Number(type) === 1) return 'steady';
  if (Number(type) === 2) return 'fortune';
  return null;
};

function emptySlot() {
  return { day_award: [], day_award_history: [] };
}

function normalizeSlot(slot) {
  const normalized = slot ?? emptySlot();
  normalized.day_award ??= [];
  normalized.day_award_history ??= [];
  return normalized;
}

function normalizeInfo(info) {
  const normalized = info ?? {};
  normalized.steady = normalizeSlot(normalized.steady);
  normalized.fortune = normalizeSlot(normalized.fortune);
  return normalized;
}

function purchaseTimestamp(row) {
  const timestamp = Math.floor(Date.parse(row.created_at) / 1000);
  return Number.isSafeInteger(timestamp) && timestamp > 0 ? timestamp : null;
}

function mergeAwards(pairs) {
  const totals = new Map();
  for (const [tid, count] of pairs) {
    const id = Number(tid), amount = Number(count);
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(amount) || amount <= 0) continue;
    totals.set(id, (totals.get(id) ?? 0) + amount);
  }
  return [...totals].map(([tid, num]) => ({ tid: String(tid), num: String(num) }));
}

function pickWeightedIndex(weights, rng) {
  const positive = (weights ?? []).map(w => Math.max(0, Number(w) || 0));
  const total = positive.reduce((sum, w) => sum + w, 0);
  if (total <= 0) return -1;
  let roll = rng() * total;
  for (let i = 0; i < positive.length; i++) {
    roll -= positive[i];
    if (roll < 0) return i;
  }
  return positive.length - 1;
}

function buildDayAwardList(tables, slotKey, day, rng) {
  if (slotKey === 'steady') {
    const row = tables?.DiamondFundSteadyAward?.get?.(day);
    if (!row) return day === 15 ? [{ tid: '22002', num: '2' }] : [{ tid: '101500', num: '1200' }];
    const awards = Array.isArray(row.award) ? row.award : [];
    const counts = Array.isArray(row.count) ? row.count : [];
    return mergeAwards(awards.map((tid, idx) => [tid, counts[idx] ?? 0]));
  }
  const row = tables?.DiamondFundFortuneAward?.get?.(day);
  if (!row) return day === 15 ? [{ tid: '22002', num: '2' }] : [{ tid: '101500', num: '900' }];
  const pairs = [];
  if (Number(row.minimum_award) > 0 && Number(row.minimum_count) > 0) {
    pairs.push([row.minimum_award, row.minimum_count]);
  }
  const awards = Array.isArray(row.award) ? row.award : [];
  const counts = Array.isArray(row.count) ? row.count : [];
  const weights = Array.isArray(row.weight) ? row.weight : [];
  if (awards.length && awards.length === counts.length && weights.length === awards.length) {
    const picked = pickWeightedIndex(weights, rng);
    if (picked >= 0) pairs.push([awards[picked], counts[picked]]);
  }
  return mergeAwards(pairs);
}

// RechargeTable type 89 is consumed by DiamondFundMgr. Login module 532 owns
// the fund state, while flag 76 carries the same pb_diamond_fund message in a
// recharge response. The client treats cycle_time as the end of the active
// cycle, so reconstruct it from the order time instead of the server restart
// time; otherwise a restart silently shortens or extends the fund.
export function createDiamondFundService({ codec, tables, rng = Math.random }) {
  const fundByRecharge = new Map();
  for (const row of tables.DiamondFundType?.values?.() ?? []) {
    const slot = slotForType(row.tid);
    const rechargeTid = Number(row.recharge_tid);
    if (!slot || !Number.isSafeInteger(rechargeTid) || rechargeTid <= 0) continue;
    if (!fundByRecharge.has(rechargeTid)) fundByRecharge.set(rechargeTid, { slot, rechargeTid });
  }
  // Keep these generated-table fallbacks so a reduced fixture can still test a
  // real client purchase without inventing a second source of fund ids.
  if (!fundByRecharge.has(155001)) fundByRecharge.set(155001, { slot: 'steady', rechargeTid: 155001 });
  if (!fundByRecharge.has(155002)) fundByRecharge.set(155002, { slot: 'fortune', rechargeTid: 155002 });

  function supports(product) {
    return Number(product?.type) === DIAMOND_FUND_RECHARGE
      && fundByRecharge.has(Number(product?.tid));
  }

  function readInfo(modules) {
    const moduleValue = modules.get(DIAMOND_FUND_MODULE);
    if (!moduleValue) throw new GameError(5, 'Diamond fund login data is unavailable');
    return normalizeInfo(codec.unpack('pb_diamond_fund', rawBinary(moduleValue)));
  }

  function isActive(slot, at) {
    const cycleTime = Number(slot?.cycle_time ?? 0);
    return Number.isSafeInteger(cycleTime) && cycleTime > at;
  }

  function unlockedDayCount(slot, at) {
    if (!isActive(slot, at)) return 0;
    const cycleStart = Number(slot.cycle_time) - DIAMOND_FUND_CYCLE_SECONDS;
    const days = gameDayIndex(at) - gameDayIndex(cycleStart) + 1;
    return Math.min(DIAMOND_FUND_CYCLE_DAYS, Math.max(1, days));
  }

  function syncSlotDays(slot, slotKey, at) {
    const unlocked = unlockedDayCount(slot, at);
    if (unlocked <= 0) return false;
    slot.day_award ??= [];
    slot.day_award_history ??= [];
    let changed = false;
    for (let day = 1; day <= unlocked; day++) {
      const idx = day - 1;
      const alreadyClaimed = (slot.day_award_history[idx]?.award_list?.length ?? 0) > 0;
      const alreadyPending = (slot.day_award[idx]?.award_list?.length ?? 0) > 0;
      if (idx >= slot.day_award.length) {
        slot.day_award.push({ award_list: alreadyClaimed ? [] : buildDayAwardList(tables, slotKey, day, rng) });
        changed = true;
      } else if (!alreadyClaimed && !alreadyPending) {
        slot.day_award[idx] = { award_list: buildDayAwardList(tables, slotKey, day, rng) };
        changed = true;
      }
    }
    return changed;
  }

  function setPurchased(info, fund, purchasedAt, at = purchasedAt) {
    const cycleTime = purchasedAt + DIAMOND_FUND_CYCLE_SECONDS;
    const slot = info[fund.slot];
    slot.cycle_time = cycleTime;
    slot.day_award = [];
    slot.day_award_history = [];
    slot.buy_limit_info = {
      refresh_time: cycleTime,
      buy_num_list: [{
        recharge_id: fund.rechargeTid,
        buy_num: 1,
        refresh_time: cycleTime,
        used_extra_times: 0
      }]
    };
    syncSlotDays(slot, fund.slot, Math.max(purchasedAt, at));
    return { cycleTime, slot };
  }

  function assertPurchaseAvailable({ modules, product, at }) {
    if (!supports(product)) throw new GameError(5, 'Unsupported diamond fund product');
    const info = readInfo(modules);
    const fund = fundByRecharge.get(Number(product.tid));
    if (isActive(info[fund.slot], at)) throw new GameError(307, 'Diamond fund is already active');
  }

  function purchase({ model, product, at }) {
    if (!supports(product)) throw new GameError(5, 'Unsupported diamond fund product');
    const modules = new Map(model.state.modules.value);
    assertPurchaseAvailable({ modules, product, at });
    const info = readInfo(modules);
    const fund = fundByRecharge.get(Number(product.tid));
    const { cycleTime } = setPurchased(info, fund, at, at);
    const data = codec.pack('pb_diamond_fund', info);
    modules.set(DIAMOND_FUND_MODULE, serializedBinary(data));
    model.state.modules.value = [...modules];
    return {
      slot: fund.slot,
      cycleTime,
      info,
      extraRetList: [{ flag: DIAMOND_FUND_HANDLE_FLAG, data }]
    };
  }

  function claim({ model, slotKey, dayInput, at }) {
    if (slotKey !== 'steady' && slotKey !== 'fortune') throw new GameError(1, 'Invalid diamond fund type');
    const modules = new Map(model.state.modules.value);
    const info = readInfo(modules);
    const slot = info[slotKey];
    if (!isActive(slot, at)) throw new GameError(5, 'Diamond fund is not active');
    syncSlotDays(slot, slotKey, at);

    const rawDay = Array.isArray(dayInput) && dayInput.length === 1 ? dayInput[0] : dayInput;
    const requestedDay = (rawDay === undefined || rawDay === null || rawDay === '' || Number(rawDay) === 0)
      ? null
      : Number(rawDay);
    if (requestedDay !== null && (!Number.isSafeInteger(requestedDay) || requestedDay < 1 || requestedDay > DIAMOND_FUND_CYCLE_DAYS)) {
      throw new GameError(1, 'Invalid diamond fund day');
    }

    const indices = [];
    if (requestedDay !== null) {
      const idx = requestedDay - 1;
      if (idx >= slot.day_award.length) throw new GameError(5, 'Diamond fund day is not unlocked');
      if (!(slot.day_award[idx]?.award_list?.length > 0)) {
        throw new GameError(310, 'Diamond fund reward already claimed');
      }
      indices.push(idx);
    } else {
      for (let idx = 0; idx < slot.day_award.length; idx++) {
        if ((slot.day_award[idx]?.award_list?.length ?? 0) > 0) indices.push(idx);
      }
      if (!indices.length) throw new GameError(310, 'Diamond fund reward already claimed');
    }

    const pairs = [];
    for (const idx of indices) {
      const list = slot.day_award[idx].award_list;
      for (const item of list) pairs.push([Number(item.tid), Number(item.num)]);
      while (slot.day_award_history.length <= idx) slot.day_award_history.push({ award_list: [] });
      slot.day_award_history[idx] = { award_list: list.map(item => ({ tid: String(item.tid), num: String(item.num) })) };
      slot.day_award[idx] = { award_list: [] };
    }

    const res = grantResources(model, pairs, tables, { codec });
    const data = codec.pack('pb_diamond_fund', info);
    modules.set(DIAMOND_FUND_MODULE, serializedBinary(data));
    model.state.modules.value = [...modules];
    return {
      slot: slotKey,
      days: indices.map(i => i + 1),
      diamond_fund: info,
      res_change: { changes: res.changes, is_overflow: false }
    };
  }

  function restoreFromOrders({ modules, rows, at }) {
    const purchases = rows
      .filter(row => fundByRecharge.has(Number(row.product_id)))
      .map(row => ({ row, purchasedAt: purchaseTimestamp(row) }))
      .filter(row => row.purchasedAt !== null)
      .sort((left, right) => left.purchasedAt - right.purchasedAt);
    if (!purchases.length) return false;

    const info = modules.has(DIAMOND_FUND_MODULE)
      ? readInfo(modules)
      : normalizeInfo({});
    let changed = false;

    // The normal purchase path has no business changing once the order is
    // committed. Repair missing or partial state by replaying purchases from
    // their original timestamps in chronological order.
    for (const { row, purchasedAt } of purchases) {
      const fund = fundByRecharge.get(Number(row.product_id));
      const slot = info[fund.slot];
      const hasLimit = slot.buy_limit_info?.buy_num_list?.some(entry =>
        Number(entry.recharge_id) === fund.rechargeTid && Number(entry.buy_num ?? 0) > 0
      );
      if (isActive(slot, at) && hasLimit) {
        if (syncSlotDays(slot, fund.slot, at)) changed = true;
        continue;
      }
      setPurchased(info, fund, purchasedAt, at);
      changed = true;
    }

    if (!changed && modules.has(DIAMOND_FUND_MODULE)) return false;
    modules.set(DIAMOND_FUND_MODULE, serializedBinary(codec.pack('pb_diamond_fund', info)));
    return true;
  }

  return {
    moduleId: DIAMOND_FUND_MODULE,
    handleFlag: DIAMOND_FUND_HANDLE_FLAG,
    supports,
    assertPurchaseAvailable,
    purchase,
    claim,
    restoreFromOrders,
    readInfo,
    fundByRecharge
  };
}
