import { rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { GameError } from './hero-progression.mjs';
import { grantResources } from './resources.mjs';
import { gameDay, gameDayIndex } from './time.mjs';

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
// recharge response.
// Per diamond_fund.db.proto.bin:
// - cycle_time (field 1): 周期开启时间 (cycle start timestamp, aligned to 05:00 gameDay)
// - day_award (field 2): 奖励领取数据 (claimed rewards for the current 15-day cycle; empty when newly purchased)
// - buy_limit_info (field 3): 限购数据 (refresh_time = cycle_time + 15 * 86400)
// - day_award_history (field 4): 历史奖励领取数据 (archived claims from prior cycles)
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

  function cycleEndOf(slot) {
    const cycleStart = Number(slot?.cycle_time ?? 0);
    if (!Number.isSafeInteger(cycleStart) || cycleStart <= 0) return 0;
    return cycleStart + DIAMOND_FUND_CYCLE_SECONDS;
  }

  function isActive(slot, at) {
    const cycleStart = Number(slot?.cycle_time ?? 0);
    if (!Number.isSafeInteger(cycleStart) || cycleStart <= 0) return false;
    return at >= cycleStart && at < cycleStart + DIAMOND_FUND_CYCLE_SECONDS;
  }

  function unlockedDayCount(slot, at) {
    if (!isActive(slot, at)) return 0;
    const cycleStart = Number(slot.cycle_time);
    const days = gameDayIndex(at) - gameDayIndex(cycleStart) + 1;
    return Math.min(DIAMOND_FUND_CYCLE_DAYS, Math.max(1, days));
  }

  function setPurchased(info, fund, purchasedAt) {
    const cycleStart = gameDay(purchasedAt);
    const cycleEnd = cycleStart + DIAMOND_FUND_CYCLE_SECONDS;
    const slot = info[fund.slot];
    if (Array.isArray(slot.day_award) && slot.day_award.some(entry => (entry?.award_list?.length ?? 0) > 0)) {
      slot.day_award_history = [
        ...(slot.day_award_history ?? []),
        ...slot.day_award.filter(entry => (entry?.award_list?.length ?? 0) > 0)
      ];
    }
    slot.cycle_time = cycleStart;
    slot.day_award = [];
    slot.buy_limit_info = {
      refresh_time: cycleEnd,
      buy_num_list: [{
        recharge_id: fund.rechargeTid,
        buy_num: 1,
        refresh_time: cycleEnd,
        used_extra_times: 0
      }]
    };
    return { cycleTime: cycleStart, cycleEnd, slot };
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
    const { cycleTime, cycleEnd } = setPurchased(info, fund, at);
    const data = codec.pack('pb_diamond_fund', info);
    modules.set(DIAMOND_FUND_MODULE, serializedBinary(data));
    model.state.modules.value = [...modules];
    return {
      slot: fund.slot,
      cycleTime,
      cycleEnd,
      info,
      extraRetList: [{ flag: DIAMOND_FUND_HANDLE_FLAG, data }]
    };
  }

  function parseRequestedDays(dayInput) {
    if (dayInput === undefined || dayInput === null || dayInput === '' || typeof dayInput === 'boolean') {
      return null;
    }
    const unwrap = value => {
      if (value === undefined || value === null || value === '' || typeof value === 'boolean') return [];
      if (Buffer.isBuffer(value)) return [...value].filter(n => n > 0);
      if (typeof value === 'string') {
        const asNum = Number(value);
        if (Number.isSafeInteger(asNum)) return [asNum];
        return [...Buffer.from(value, 'latin1')].filter(n => n > 0);
      }
      if (typeof value === 'number') return [value];
      if (typeof value === 'bigint') return [Number(value)];
      if (Array.isArray(value)) return value.flatMap(unwrap);
      if (typeof value === 'object' && 'value' in value) return unwrap(value.value);
      return [];
    };
    const flat = unwrap(dayInput);
    if (!flat.length) return null;
    const nonZero = flat.filter(n => n !== 0);
    if (!nonZero.length) return null;
    // Reject explicitly out-of-range single day arguments (e.g. -1 or 99).
    if (nonZero.length === 1 && (!Number.isSafeInteger(nonZero[0]) || nonZero[0] < 1 || nonZero[0] > DIAMOND_FUND_CYCLE_DAYS)) {
      throw new GameError(1, 'Invalid diamond fund day');
    }
    const valid = [...new Set(nonZero.filter(n => Number.isSafeInteger(n) && n >= 1 && n <= DIAMOND_FUND_CYCLE_DAYS))];
    return valid.length ? valid : null;
  }

  function claim({ model, slotKey, dayInput, at }) {
    if (slotKey !== 'steady' && slotKey !== 'fortune') throw new GameError(1, 'Invalid diamond fund type');
    const modules = new Map(model.state.modules.value);
    const info = readInfo(modules);
    const slot = info[slotKey];
    if (!isActive(slot, at)) throw new GameError(5, 'Diamond fund is not active');
    const unlocked = unlockedDayCount(slot, at);

    const requestedDays = parseRequestedDays(dayInput);

    slot.day_award ??= [];
    const isClaimed = idx => (slot.day_award[idx]?.award_list?.length ?? 0) > 0;
    const indices = [];
    if (requestedDays !== null) {
      for (const day of requestedDays) {
        if (day > unlocked) throw new GameError(5, 'Diamond fund day is not unlocked');
        const idx = day - 1;
        if (!isClaimed(idx)) indices.push(idx);
      }
      if (!indices.length) throw new GameError(310, 'Diamond fund reward already claimed');
    } else {
      for (let idx = 0; idx < unlocked; idx++) {
        if (!isClaimed(idx)) indices.push(idx);
      }
      if (!indices.length) throw new GameError(310, 'Diamond fund reward already claimed');
    }

    const pairs = [];
    for (const idx of indices) {
      const day = idx + 1;
      const list = buildDayAwardList(tables, slotKey, day, rng);
      for (const item of list) pairs.push([Number(item.tid), Number(item.num)]);
      while (slot.day_award.length <= idx) slot.day_award.push({ award_list: [] });
      slot.day_award[idx] = { award_list: list.map(item => ({ tid: String(item.tid), num: String(item.num) })) };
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

    // Repair missing, partial, or legacy inverted-semantics state (where
    // cycle_time was mistakenly stored as purchasedAt + 15*86400 and day_award
    // was pre-populated before claiming).
    for (const { row, purchasedAt } of purchases) {
      const fund = fundByRecharge.get(Number(row.product_id));
      const slot = info[fund.slot];
      const expectedStart = gameDay(purchasedAt);
      const expectedEnd = expectedStart + DIAMOND_FUND_CYCLE_SECONDS;
      const hasLimit = slot.buy_limit_info?.buy_num_list?.some(entry =>
        Number(entry.recharge_id) === fund.rechargeTid && Number(entry.buy_num ?? 0) > 0
      );
      const storedCycleTime = Number(slot.cycle_time ?? 0);
      const isLegacyFutureCycle = storedCycleTime > at && storedCycleTime >= purchasedAt + DIAMOND_FUND_CYCLE_SECONDS - 86400;
      if (isLegacyFutureCycle) {
        // Migrate legacy DF1 state: cycle_time becomes cycle start, real claims
        // that were stored in day_award_history move back into day_award, and
        // synthetic unclaimed entries in day_award are cleared.
        const migratedClaims = (slot.day_award_history ?? []).map(entry => ({
          award_list: (entry?.award_list ?? []).map(item => ({ tid: String(item.tid), num: String(item.num) }))
        }));
        slot.cycle_time = expectedStart;
        slot.day_award = migratedClaims;
        slot.day_award_history = [];
        slot.buy_limit_info = {
          refresh_time: expectedEnd,
          buy_num_list: [{
            recharge_id: fund.rechargeTid,
            buy_num: 1,
            refresh_time: expectedEnd,
            used_extra_times: 0
          }]
        };
        changed = true;
        continue;
      }
      if (isActive(slot, at) && hasLimit) {
        continue;
      }
      if (at >= expectedStart && at < expectedEnd) {
        setPurchased(info, fund, purchasedAt);
        changed = true;
      }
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
    cycleEndOf,
    fundByRecharge
  };
}
