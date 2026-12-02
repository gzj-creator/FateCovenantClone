import { rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { GameError } from './hero-progression.mjs';

const PERMANENT_CARD_MODULE = 62;
const PERMANENT_CARD_RECHARGE = 29;
export const PERMANENT_CARD_HANDLE_FLAG = 22;

// RechargeTable.Handle[22] binds recharge_type 29 (permanent cards) to the
// client's recharge sync pipeline. Persist login module 62 and return flag 22
// in extraRetList so both the live session and subsequent relogins show the
// card as active immediately.
export function createPermanentCardService({ codec, tables }) {
  const unpack = moduleValue => codec.unpack('pb_permanent_card', rawBinary(moduleValue));
  const cardByRecharge = new Map();
  for (const card of tables.PermanentCard?.values?.() ?? []) {
    const cardTid = Number(card.tid);
    if (!Number.isSafeInteger(cardTid) || cardTid <= 0) continue;
    for (const rechargeTid of [Number(card.recharge), Number(card.discount_recharge)]) {
      if (!Number.isSafeInteger(rechargeTid) || rechargeTid <= 0) continue;
      const product = tables.Recharge.get(rechargeTid);
      if (!product || Number(product.type) !== PERMANENT_CARD_RECHARGE) continue;
      const payType = Number(product.pay_type);
      const itemActivation = payType === 2 && Number(card.active_item) > 0 && Number(card.active_num) > 0;
      if (payType !== 0 && !itemActivation) continue;
      if (!cardByRecharge.has(rechargeTid)) cardByRecharge.set(rechargeTid, { ...card, tid: cardTid });
    }
  }

  function supports(product) {
    return Number(product?.type) === PERMANENT_CARD_RECHARGE
      && cardByRecharge.has(Number(product?.tid));
  }

  function isCashProduct(product) {
    return supports(product) && Number(product?.pay_type) === 0;
  }

  function activationCost(product) {
    if (!supports(product) || Number(product?.pay_type) !== 2) return [];
    const card = cardByRecharge.get(Number(product.tid));
    return Number(card?.active_item) > 0 && Number(card?.active_num) > 0
      ? [[Number(card.active_item), Number(card.active_num)]]
      : [];
  }

  function readInfo(modules) {
    const moduleValue = modules.get(PERMANENT_CARD_MODULE);
    if (!moduleValue) throw new GameError(5, 'Permanent card login data is unavailable');
    const info = unpack(moduleValue);
    info.element_list ??= [];
    info.record_list ??= [];
    return info;
  }

  function active(info, cardTid) {
    return info.element_list.some(row => Number(row.tid) === Number(cardTid));
  }

  function assertPurchaseAvailable({ modules, product }) {
    if (!supports(product)) throw new GameError(5, 'Unsupported permanent card product');
    const card = cardByRecharge.get(Number(product.tid));
    if (active(readInfo(modules), card.tid)) throw new GameError(307, 'Permanent card is already active');
  }

  function purchase({ model, product }) {
    if (!supports(product)) throw new GameError(5, 'Unsupported permanent card product');
    const modules = new Map(model.state.modules.value);
    assertPurchaseAvailable({ modules, product });
    const info = readInfo(modules);
    const card = cardByRecharge.get(Number(product.tid));
    info.element_list.push({ tid: Number(card.tid), last_reward_day: 0, data_version: 0 });
    const data = codec.pack('pb_permanent_card', info);
    modules.set(PERMANENT_CARD_MODULE, serializedBinary(data));
    model.state.modules.value = [...modules];
    return {
      cardId: Number(card.tid),
      info,
      extraRetList: [{ flag: PERMANENT_CARD_HANDLE_FLAG, data }]
    };
  }

  function restoreFromOrders({ modules, rows }) {
    const purchasedCards = new Set();
    for (const row of rows) {
      const product = tables.Recharge.get(row.product_id);
      if (supports(product)) purchasedCards.add(Number(cardByRecharge.get(Number(product.tid)).tid));
    }
    if (!purchasedCards.size) return false;

    const info = modules.has(PERMANENT_CARD_MODULE)
      ? readInfo(modules)
      : { element_list: [], record_list: [], free_endtime: 0 };
    let changed = false;
    for (const cardTid of purchasedCards) {
      if (active(info, cardTid)) continue;
      info.element_list.push({ tid: cardTid, last_reward_day: 0, data_version: 0 });
      changed = true;
    }
    if (!changed && modules.has(PERMANENT_CARD_MODULE)) return false;
    modules.set(PERMANENT_CARD_MODULE, serializedBinary(codec.pack('pb_permanent_card', info)));
    return true;
  }

  return {
    supports, isCashProduct, activationCost, assertPurchaseAvailable, purchase, restoreFromOrders, readInfo, cardByRecharge,
    handleFlag: PERMANENT_CARD_HANDLE_FLAG
  };
}
