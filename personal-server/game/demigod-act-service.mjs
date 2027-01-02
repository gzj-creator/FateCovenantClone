import { ACTIVITY_LOGIN_MODULE_ID, createFantasyActSharedService } from './fantasy-act-shared-service.mjs';
import { gameDay } from './time.mjs';

const SUPPORTED = new Set([98301, 98302, 98303, 98304, 98305, 98306, 98307, 98308]);
export const DEMIGOD_GIFT_RECHARGE_HANDLE = 84;
const DAY_SECONDS = 86400;

function activeGiftIdsForVersion(tables, version) {
  const row = tables?.DemigodGift?.get?.(Number(version));
  if (!row) return [];
  const ids = [];
  for (const tid of row.gift ?? []) {
    const n = Number(tid);
    if (Number.isSafeInteger(n) && n > 0 && !ids.includes(n)) ids.push(n);
  }
  for (const extra of [row.piece_buy_gift, row.draw_gift]) {
    const n = Number(extra);
    if (Number.isSafeInteger(n) && n > 0 && !ids.includes(n)) ids.push(n);
  }
  return ids;
}

function resolveAccountId(db, roleId, explicitAccountId = null) {
  if (explicitAccountId) return String(explicitAccountId);
  if (!db) return null;
  try {
    const row = db.prepare('SELECT account_id FROM accounts WHERE role_id=?').get(roleId);
    if (row?.account_id) return String(row.account_id);
  } catch {}
  return null;
}

function buildDemigodBuyLimitInfo({ tables, db, roleId, accountId = null, version, seconds }) {
  const giftIds = activeGiftIdsForVersion(tables, version);
  const nextDailyRefresh = gameDay(seconds) + DAY_SECONDS;
  if (!giftIds.length || !db) {
    return { refresh_time: nextDailyRefresh, buy_num_list: [] };
  }
  let hasOrders = false;
  try {
    hasOrders = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='recharge_orders'").get());
  } catch {
    hasOrders = false;
  }
  if (!hasOrders) return { refresh_time: nextDailyRefresh, buy_num_list: [] };
  const resolvedAccountId = resolveAccountId(db, roleId, accountId);
  const dayStart = gameDay(seconds);
  const buyNumList = [];
  for (const giftId of giftIds) {
    const recharge = tables?.Recharge?.get?.(giftId);
    const isDaily = Number(recharge?.buy_cycle_limit ?? 0) === 1;
    const since = isDaily ? dayStart : 0;
    let count = 0;
    try {
      const rows = resolvedAccountId
        ? db.prepare('SELECT payload_json, created_at FROM recharge_orders WHERE account_id=? AND product_id=?').all(resolvedAccountId, giftId)
        : db.prepare('SELECT payload_json, created_at FROM recharge_orders WHERE product_id=?').all(giftId);
      for (const order of rows) {
        const createdSec = Math.floor(Date.parse(order.created_at) / 1000);
        if (since > 0 && Number.isFinite(createdSec) && createdSec < since) continue;
        let buyNum = 1;
        try {
          const payload = JSON.parse(order.payload_json || '{}');
          buyNum = Math.max(1, Number(payload.buy_num ?? 1));
        } catch {}
        count += buyNum;
      }
    } catch {}
    if (count > 0) {
      buyNumList.push({
        recharge_id: giftId,
        buy_num: count,
        refresh_time: isDaily ? nextDailyRefresh : (seconds + 30 * DAY_SECONDS),
        used_extra_times: 0
      });
    }
  }
  return { refresh_time: nextDailyRefresh, buy_num_list: buyNumList };
}

/** Thin protocol adapter. State and validation live in fantasy-act-shared-service. */
export function createDemigodActService({ store, codec, tables, now, activityTid = null, ...options }) {
  const allGiftProductIds = new Set();
  for (const row of tables?.DemigodGift?.values?.() ?? []) {
    for (const id of activeGiftIdsForVersion(tables, row?.tid)) allGiftProductIds.add(id);
  }
  const shared = createFantasyActSharedService({
    store,
    codec,
    tables,
    now,
    demigodActTid: activityTid,
    buyLimitInfoFor: ({ model, db, businessVersion, seconds }) =>
      buildDemigodBuyLimitInfo({ tables, db, roleId: model.state.roleId, version: businessVersion, seconds }),
    ...options
  });

  function resolveCurrentAct() {
    const raw = typeof activityTid === 'function' ? activityTid() : Number(activityTid?.valueOf?.() ?? activityTid ?? 0);
    if (!Number.isSafeInteger(raw) || raw < 1) return null;
    const version = tables?.DemigodActVersionByActivityTid?.get?.(raw) ?? null;
    if (!Number.isSafeInteger(version) || version < 1) return null;
    return { actTid: raw, version };
  }

  function isGiftProduct(productId) {
    return allGiftProductIds.has(Number(productId));
  }

  function rechargeExtra({ model = null, db, roleId, accountId = null, productId, at }) {
    if (!isGiftProduct(productId)) return null;
    const active = resolveCurrentAct();
    if (!active) return null;
    const info = buildDemigodBuyLimitInfo({
      tables, db, roleId, accountId, version: active.version, seconds: Number(at ?? now())
    });
    const persisted = model?.state?.fantasyActivities?.demigod?.activities?.[String(active.actTid)]
      ?? model?.state?.fantasyActivities?.demigod?.activities?.[active.actTid]
      ?? null;
    const draw = persisted?.draw ?? null;
    const drawAwards = Array.isArray(draw?.draw_awards) ? draw.draw_awards.map(Number) : [];
    const demigodPayload = {
      buy_limit_info: info,
      act_tid: Number(active.actTid),
      draw_num: Number(draw?.draw_num ?? 0),
      draw_award_id: Number(drawAwards.at(-1) ?? 0),
      draw_awards: drawAwards,
      wish_tid: String(draw?.wish_tid ?? '0'),
      wish_list: Array.isArray(draw?.wish_list) ? draw.wish_list : [],
      version_draw_num: String(draw?.version_draw_num ?? '0')
    };
    return {
      activityId: active.actTid,
      extra: {
        flag: DEMIGOD_GIFT_RECHARGE_HANDLE,
        data: codec.pack('pb_demigod_act', demigodPayload)
      }
    };
  }

  function execute(type, input) {
    switch (Number(type)) {
      case 98301: return shared.claimDailyMarbles('demigod');
      case 98302: return shared.claimBigMarbles('demigod');
      case 98303: return shared.claimTrialReward('demigod', input);
      case 98304: return shared.wearTrialEquipment('demigod', input);
      case 98305: return shared.wearTrialBless('demigod', input);
      case 98306: return shared.copyTrial('demigod', input);
      case 98307: return shared.claimDemoGodDrawAward(null, input);
      case 98308: return shared.setWish('demigod', input);
      default: throw Object.assign(new Error('Unsupported demigod activity command'), { code: 1 });
    }
  }

  return {
    moduleId: ACTIVITY_LOGIN_MODULE_ID, shared, inventory: shared.inventory, execute,
    ensureLoginState: () => shared.ensureState('demigod'),
    serializeLoginBlocks: () => shared.serializeLoginBlocks('demigod'),
    recordDraw: (model, event, actTid) => shared.recordDraw(model, 'demigod', event, actTid),
    recordTrialDamage: (model, tid, damage, actTid) => shared.recordTrialDamage(model, 'demigod', tid, damage, actTid),
    recordTaskEvent: (model, event, actTid) => shared.recordTaskEvent(model, 'demigod', event, actTid),
    createReferenceProvider: shared.createReferenceProvider,
    isGiftProduct,
    rechargeExtra,
    supports: type => SUPPORTED.has(Number(type))
  };
}
