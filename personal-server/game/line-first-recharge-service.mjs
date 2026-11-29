import { rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { hasBit, setBit } from './bit-block.mjs';
import { GameError } from './hero-progression.mjs';
import { rechargeClaimKey, rechargeDayIndex, requireRechargeRequestTuple, timestampSeconds } from './recharge-rules.mjs';
import { openFeatureIds } from './feature-service.mjs';
import { grantResources } from './resources.mjs';

const MODULE_ID = 547;
const SELECT_COMMAND = 102101;
const CLAIM_COMMAND = 102102;
const EXTRA_RET_HANDLE = 99;
const ACTIVE_RECHARGE_TYPE = 113;

export const LINE_FIRST_RECHARGE_FEATURE_ID = 1413;
export const LINE_FIRST_RECHARGE_SECTION = 30203;

function readInfo(modules, codec) {
  const module = modules.get(MODULE_ID);
  const bytes = module ? rawBinary(module) : Buffer.alloc(0);
  if (!bytes.length) return { tid: 0, open_time: 0, end_time: 0, choose_tid: 0, buy_list: [] };
  return codec.unpack('pb_line_first_recharge', bytes);
}

function writeInfo(modules, info, codec) {
  modules.set(MODULE_ID, serializedBinary(codec.pack('pb_line_first_recharge', info)));
}

function groupList(tables) {
  return [...tables.LineFirstRechargeGroup.values()].sort((left, right) => Number(left.start_time) - Number(right.start_time));
}

function realmGroup(tables, openedAt) {
  return groupList(tables).find(group => Number(group.start_time) <= openedAt
    && (!Number(group.end_time) || openedAt < Number(group.end_time))) ?? null;
}

function stageDeadline(stage, group, opensAt) {
  const groupEnd = Number(group.end_time);
  const duration = Number(stage.duration);
  const stageEnd = duration > 0 ? opensAt + duration * 86400 : 0;
  return groupEnd && stageEnd ? Math.min(groupEnd, stageEnd) : groupEnd || stageEnd;
}

function stagesForGroup(tables, group) {
  const groups = groupList(tables);
  const index = groups.findIndex(item => Number(item.tid) === Number(group.tid));
  const nextStart = Number(groups[index + 1]?.start_tid ?? Number.MAX_SAFE_INTEGER);
  const start = Number(group.start_tid);
  return [...tables.LineFirstRecharge.values()]
    .filter(stage => Number(stage.tid) >= start && Number(stage.tid) < nextStart)
    .sort((left, right) => Number(left.tid) - Number(right.tid));
}

function chooseList(tables, tid) {
  return [...tables.LineFirstRechargeChoose.values()]
    .filter(choose => Number(choose.belong) === Number(tid))
    .sort((left, right) => Number(left.tid) - Number(right.tid));
}

function defaultChoose(tables, tid) {
  return Number(chooseList(tables, tid)[0]?.tid ?? 0);
}

function nextStage(stages, tid) {
  return stages.find(stage => Number(stage.tid) > Number(tid)) ?? null;
}

function backfillPurchases(db, role, info, group, stages, tables) {
  if (!db) return;
  const products = new Map();
  for (const stage of stages) {
    for (const choose of chooseList(tables, stage.tid)) {
      products.set(Number(choose.gift), { stage: Number(stage.tid), choose: Number(choose.tid) });
    }
  }
  const bought = new Set(info.buy_list.map(row => Number(row.tid)));
  const start = Math.max(Number(group.start_time), Number(role.createdAt));
  const end = Number(group.end_time);
  const orders = db.prepare(`
    SELECT orders.product_id,orders.created_at
    FROM recharge_orders AS orders
    JOIN local_wallets AS wallets ON wallets.account_id=orders.account_id
    WHERE wallets.role_id=? ORDER BY orders.rowid
  `).all(role.roleId);
  for (const order of orders) {
    const purchase = products.get(Number(order.product_id));
    if (!purchase || bought.has(purchase.stage)) continue;
    const buyTime = Math.floor(Date.parse(order.created_at) / 1000);
    if (!Number.isSafeInteger(buyTime) || buyTime < start || end && buyTime >= end) continue;
    info.buy_list.push({ tid: purchase.stage, buy_time: buyTime, rev_bin: Buffer.alloc(0), choose_tid: purchase.choose });
    bought.add(purchase.stage);
  }
}

export function createLineFirstRechargeService({ store, codec, tables, now = Date.now, logger = () => {} }) {
  if (!tables.LineFirstRechargeGroup || !tables.LineFirstRechargeChoose || !tables.LineFirstRecharge) {
    throw new Error('Linear first-recharge configuration is missing');
  }
  const log = event => { try { logger(event); } catch {} };
  const currentSeconds = () => timestampSeconds(now());

  function initialOpenTime(role, at, db) {
    const firstClear = db?.prepare(`
      SELECT created_at FROM reward_claims WHERE role_id=? AND claim_type='mission_first_clear' AND claim_key=?
    `).get(role.roleId, String(LINE_FIRST_RECHARGE_SECTION));
    const clearedAt = Math.floor(Date.parse(firstClear?.created_at) / 1000);
    return clearedAt >= Number(role.createdAt) && clearedAt <= at ? clearedAt : at;
  }

  function normalizeState(modules, role, at, db = null) {
    const current = readInfo(modules, codec);
    const feature = modules.get(3);
    const open = openFeatureIds(codec.unpack('res_fun_open_login', feature ? rawBinary(feature) : Buffer.alloc(0)));
    const group = realmGroup(tables, Number(role.serverOpenedAt));
    if (!open.has(LINE_FIRST_RECHARGE_FEATURE_ID) || !group) {
      return { info: current, group: null, stages: [], changed: false };
    }

    const stages = stagesForGroup(tables, group);
    const savedStage = stages.find(stage => Number(stage.tid) === Number(current.tid));
    const info = { ...current, buy_list: [...(current.buy_list ?? [])] };
    backfillPurchases(db, role, info, group, stages, tables);
    const purchases = new Map(info.buy_list.map(row => [Number(row.tid), row]));
    let stage = savedStage || stages[0];
    while (stage && purchases.has(Number(stage.tid))) {
      const following = nextStage(stages, stage.tid);
      if (!following) break;
      stage = following;
    }
    if (!stage) return { info: current, group: null, stages, changed: false };

    const stageId = Number(stage.tid);
    const savedOpen = Number(current.open_time ?? 0);
    const savedEnd = Number(current.end_time ?? 0);
    const groupEnd = Number(group.end_time);
    const validDeadline = savedEnd > 0
      ? savedEnd > savedOpen || savedEnd === groupEnd
      : !groupEnd && !Number(stage.duration);
    const savedWindow = stage === savedStage && validDeadline && savedOpen <= at
      && savedOpen >= Math.max(Number(role.createdAt), Number(group.start_time));
    if (!savedWindow) {
      const previousStage = stages[stages.indexOf(stage) - 1];
      const previousPurchase = previousStage && purchases.get(Number(previousStage.tid));
      info.open_time = Number(previousPurchase?.buy_time ?? initialOpenTime(role, at, db));
      info.end_time = stageDeadline(stage, group, info.open_time);
    }
    info.tid = stageId;
    const choices = chooseList(tables, stageId);
    if (!choices.some(choose => Number(choose.tid) === Number(info.choose_tid))) info.choose_tid = Number(choices[0]?.tid ?? 0);

    const data = codec.pack('pb_line_first_recharge', info);
    const existing = modules.get(MODULE_ID);
    const changed = !existing || !data.equals(rawBinary(existing));
    if (changed) modules.set(MODULE_ID, serializedBinary(data));
    return { info, group, stages, changed };
  }

  function synchronizeModel(model, db) {
    const modules = new Map(model.state.modules.value);
    const result = normalizeState(modules, model.state, currentSeconds(), db);
    if (result.changed) model.state.modules.value = [...modules];
    return result;
  }

  function ensureLoginState() {
    return store.transaction(synchronizeModel);
  }

  function repairExistingWindows() {
    const staleRoles = store.inspect(db => db.prepare(`
      SELECT roles.role_id, roles.created_at, login_modules.payload_json
      FROM roles JOIN login_modules USING (role_id)
      WHERE login_modules.module_id=? AND roles.server_id=?
    `).all(MODULE_ID, store.serverId).filter(row => {
      const info = readInfo(new Map([[MODULE_ID, JSON.parse(row.payload_json)]]), codec);
      return Number(info.tid) > 0 && Number(info.open_time) < row.created_at;
    }));
    for (const row of staleRoles) {
      const repaired = store.transaction(synchronizeModel, row.role_id);
      if (repaired.changed) log({ event: 'line_first_recharge_window_repaired', roleId: row.role_id });
    }
  }

  function assertStageOpen(info, group, at) {
    if (!group || at < Number(info.open_time) || at < Number(group.start_time)
      || (Number(group.end_time) > 0 && at >= Number(group.end_time))
      || (Number(info.end_time) > 0 && at >= Number(info.end_time))) {
      throw new GameError(309, 'Linear first-recharge is not open');
    }
  }

  function select(value) {
    const [chooseTid] = requireRechargeRequestTuple(value, 1, 'Linear first-recharge choice');
    const at = currentSeconds();
    return store.transaction((model, db) => {
      const modules = new Map(model.state.modules.value);
      const { info, group } = normalizeState(modules, model.state, at, db);
      assertStageOpen(info, group, at);
      if ((info.buy_list ?? []).some(row => Number(row.tid) === Number(info.tid))) throw new GameError(310, 'Current linear first-recharge stage is already purchased');
      const choose = tables.LineFirstRechargeChoose.get(chooseTid);
      if (!choose || Number(choose.belong) !== Number(info.tid)) throw new GameError(5, 'Linear first-recharge choice is not configured for the current stage');
      info.choose_tid = chooseTid;
      writeInfo(modules, info, codec);
      model.state.modules.value = [...modules];
      const data = codec.pack('pb_line_first_recharge', info);
      log({ event: 'line_first_recharge_choice_selected', stage: Number(info.tid), chooseTid });
      return { value: { info }, data };
    });
  }

  function validatePurchase({ modules, role, product, at, db }) {
    const { info, group, stages } = normalizeState(modules, role, at, db);
    assertStageOpen(info, group, at);
    if (Number(product?.type) !== ACTIVE_RECHARGE_TYPE) throw new GameError(5, 'Linear first-recharge product type is invalid');
    if ((info.buy_list ?? []).some(row => Number(row.tid) === Number(info.tid))) throw new GameError(307, 'Linear first-recharge stage was already purchased');
    const choose = tables.LineFirstRechargeChoose.get(Number(info.choose_tid));
    if (!choose || Number(choose.belong) !== Number(info.tid)) throw new GameError(5, 'Linear first-recharge choice is missing');
    if (Number(choose.gift) !== Number(product.tid)) throw new GameError(5, 'Linear first-recharge product does not match the selected gift');
    const stage = tables.LineFirstRecharge.get(Number(info.tid));
    if (!stage || !stages.some(row => Number(row.tid) === Number(stage.tid))) throw new GameError(5, 'Linear first-recharge stage is missing');
    return { info, group, stages, stage, choose };
  }

  function assertPurchaseAvailable({ modules, role, product, at = currentSeconds(), db }) {
    return validatePurchase({ modules, role, product, at, db });
  }

  function purchase({ modules, at, context }) {
    const { info, group, stages, stage, choose } = context;
    const buyInfo = {
      tid: Number(stage.tid),
      buy_time: at,
      rev_bin: Buffer.alloc(0),
      choose_tid: Number(choose.tid)
    };
    info.buy_list.push(buyInfo);
    const following = nextStage(stages, stage.tid);
    if (following) {
      info.tid = Number(following.tid);
      info.choose_tid = defaultChoose(tables, following.tid);
      info.open_time = at;
      info.end_time = stageDeadline(following, group, at);
    }
    writeInfo(modules, info, codec);
    const data = codec.pack('pb_line_first_recharge', info);
    log({ event: 'line_first_recharge_purchase_recorded', stage: Number(stage.tid), productId: Number(choose.gift), nextStage: Number(info.tid) });
    return {
      info,
      buyInfo,
      extraRetList: [{ flag: EXTRA_RET_HANDLE, data }],
      data
    };
  }

  function claim(value) {
    const [tid, awardIndex] = requireRechargeRequestTuple(value, 2, 'Linear first-recharge claim');
    if (awardIndex <= 0) throw new GameError(1, 'Linear first-recharge award index must be positive');
    const at = currentSeconds();
    return store.transaction((model, db) => {
      const modules = new Map(model.state.modules.value);
      const { info, group } = normalizeState(modules, model.state, at, db);
      if (!group) throw new GameError(309, 'Linear first-recharge is not open');
      const buyInfo = (info.buy_list ?? []).find(row => Number(row.tid) === tid);
      if (!buyInfo) throw new GameError(1, 'Linear first-recharge stage has not been purchased');
      const stage = tables.LineFirstRecharge.get(tid);
      const award = stage?.award?.[awardIndex - 1];
      if (!stage || !Array.isArray(award) || award.length !== 2) throw new GameError(5, 'Linear first-recharge award is not configured');
      const elapsedDays = rechargeDayIndex(at) - rechargeDayIndex(buyInfo.buy_time);
      if (awardIndex > elapsedDays) throw new GameError(1, 'Linear first-recharge award is not open yet');
      const bits = Buffer.from(buyInfo.rev_bin ?? '', 'base64');
      if (hasBit(bits, awardIndex)) throw new GameError(310, 'Linear first-recharge award was already claimed');
      const key = rechargeClaimKey('line_first_recharge', tid, awardIndex);
      if (db.prepare('SELECT 1 FROM reward_claims WHERE role_id=? AND claim_type=? AND claim_key=?').get(model.state.roleId, 'line_first_recharge', key)) {
        throw new GameError(310, 'Linear first-recharge award was already claimed');
      }
      const res = grantResources(model, [[Number(award[0]), Number(award[1])]], tables, { codec });
      buyInfo.rev_bin = setBit(bits, awardIndex).toString('base64');
      const updatedModules = new Map(model.state.modules.value);
      writeInfo(updatedModules, info, codec);
      model.state.modules.value = [...updatedModules];
      db.prepare('INSERT INTO reward_claims VALUES (?,?,?,?)').run(
        model.state.roleId, 'line_first_recharge', key, new Date(at * 1000).toISOString()
      );
      const response = { res, buy_info: buyInfo };
      log({ event: 'line_first_recharge_award_claimed', stage: tid, awardIndex, changes: res.changes.length });
      return { value: response, data: codec.pack('pb_line_first_recharge_rev_back', response) };
    });
  }

  function supportsProduct(productOrId) {
    const product = typeof productOrId === 'object' ? productOrId : tables.Recharge?.get(Number(productOrId));
    return Number(product?.type) === ACTIVE_RECHARGE_TYPE
      && [...tables.LineFirstRechargeChoose.values()].some(choose => Number(choose.gift) === Number(product.tid));
  }

  return {
    supports: type => type === SELECT_COMMAND || type === CLAIM_COMMAND,
    execute(type, value) { return type === SELECT_COMMAND ? select(value) : claim(value); },
    ensureLoginState,
    repairExistingWindows,
    synchronizeModel,
    assertPurchaseAvailable,
    purchase,
    supportsProduct,
    moduleId: MODULE_ID
  };
}
