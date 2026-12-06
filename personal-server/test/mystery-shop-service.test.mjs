import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createGameCodec, decodeEtf, serializedBinary, encodeEtf } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { createSeed } from './helpers/game-fixture.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import {
  MYSTERY_SHOP_EXPECTED_COUNTS,
  MYSTERY_SHOP_SOURCE_SHA256,
  readMysteryShopTables
} from '../config/mystery-shop-tables.mjs';
import {
  createMysteryShopService,
  MYSTERY_SHOP_COMMANDS,
  MYSTERY_SHOP_MODULE_ID
} from '../game/mystery-shop-service.mjs';
import { grantResources } from '../game/resources.mjs';

const codec = createGameCodec();
const gameTables = readGameTables();
const shopTables = readMysteryShopTables();
const FIXED_NOW = 1_792_789_200_000;

const BASE_STATE = Object.freeze({
  next_auto_refresh_time: '0',
  last_manual_refresh_time: '0',
  manual_refresh_count: 0,
  discount_items: [],
  all_times_data: [],
  customize_auto_refresh_times: 0,
  buy_times: '7'
});

function setup(t, offer = {
  cell_id: 1,
  discount_item_tid: '10101001',
  discount_price_index: '7',
  is_bought: false
}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-mystery-shop-'));
  const databasePath = path.join(directory, 'game.sqlite');
  const seed = options => createSeed(codec, { ...options, createdAt: FIXED_NOW / 1000, roleName: 'Mystery Shop' });
  let store = createGameStore({ databasePath, seed, codec, now: () => FIXED_NOW });
  store.transaction(model => {
    grantResources(model, [[101500, 100_000], [201500, 100_000]], gameTables, { codec });
    const modules = new Map(model.state.modules.value);
    modules.set(MYSTERY_SHOP_MODULE_ID, serializedBinary(codec.pack('pb_mystery_shop', {
      ...BASE_STATE,
      discount_items: [offer]
    })));
    model.state.modules.value = [...modules];
  });
  const service = createMysteryShopService({ store, codec, tables: shopTables, gameTables, now: () => FIXED_NOW });
  t.after(() => {
    try { store.close(); } catch {}
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return {
    databasePath,
    seed,
    service,
    get store() { return store; },
    reopen() {
      store.close();
      store = createGameStore({ databasePath, seed, codec, now: () => FIXED_NOW });
      return createMysteryShopService({ store, codec, tables: shopTables, gameTables, now: () => FIXED_NOW });
    }
  };
}

function amount(store, tid) {
  return Number(store.read().resources.get(String(tid))?.num ?? 0);
}

function loginState(service) {
  const payload = service.loginPayload();
  assert.equal(payload.present, true);
  return codec.unpack('pb_mystery_shop', payload.data);
}

test('MysteryShop table evidence preserves all original families and client relations', () => {
  assert.equal(shopTables.sourceSha256, MYSTERY_SHOP_SOURCE_SHA256);
  assert.deepEqual(shopTables.counts, MYSTERY_SHOP_EXPECTED_COUNTS);
  assert.equal(shopTables.cell(1).cell_lib_type, 1);
  assert.equal(shopTables.cell(6).cell_lib_type, 2);
  assert.equal(shopTables.item(10101001).item, 21300104);
  assert.equal(shopTables.discount(7).discount, 100);
  assert.deepEqual(shopTables.discountByType.get(2).map(row => row.tid), [8, 9, 10, 11, 12, 13, 14]);
  assert.equal(shopTables.manualRefresh(5).price, 150);
  assert.equal(shopTables.rows.ItemLib.size, 418);
});

test('91503 buys the exact persisted offer, marks the cell, increments buy_times and survives reopen', async t => {
  const env = setup(t);
  const beforeCurrency = amount(env.store, 101500);
  const beforeItem = amount(env.store, 21300104);
  const request = await env.service.decode(MYSTERY_SHOP_COMMANDS.buy, await encodeEtf(1), { etf: decodeEtf });
  const result = env.service.execute(MYSTERY_SHOP_COMMANDS.buy, request, { requestId: 'buy-cell-1' });
  assert.equal(result.schema, 'pb_res_to_client');
  assert.equal(result.duplicate, false);
  assert.equal(amount(env.store, 101500), beforeCurrency - 600);
  assert.equal(amount(env.store, 21300104), beforeItem + 5);
  const state = loginState(env.service);
  assert.equal(state.discount_items[0].is_bought, true);
  assert.equal(state.buy_times, '8');

  const reopened = env.reopen();
  const persisted = loginState(reopened);
  assert.equal(persisted.discount_items[0].is_bought, true);
  assert.equal(persisted.buy_times, '8');
});

test('91503 request id is idempotent and a later request cannot rebuy the same cell', t => {
  const env = setup(t);
  const before = [amount(env.store, 101500), amount(env.store, 21300104)];
  const first = env.service.execute(91503, 1, { requestId: 'same-request' });
  const duplicate = env.service.execute(91503, 1, { requestId: 'same-request' });
  assert.equal(first.duplicate, false);
  assert.equal(duplicate.duplicate, true);
  assert.deepEqual([amount(env.store, 101500), amount(env.store, 21300104)], [before[0] - 600, before[1] + 5]);
  assert.throws(
    () => env.service.execute(91503, 1, { requestId: 'new-request' }),
    error => error.code === 5 && /already bought/.test(error.message) && /R1-ITEM-MYSTERYSHOP/.test(error.message)
  );
  assert.deepEqual([amount(env.store, 101500), amount(env.store, 21300104)], [before[0] - 600, before[1] + 5]);
  assert.equal(loginState(env.service).buy_times, '8');
});

test('91503 uses 1-based discount_price[discount_idx - 1] matching MysteryShopMgr.GetItemPrice and rejects unknown/bought offers', t => {
  const unknown = setup(t);
  assert.throws(() => unknown.service.execute(91503, 2, { requestId: 'unknown-cell' }), error => error.code === 5 && /not present/.test(error.message));

  // discount_price_index 13 => lib 2, discount_idx 2 (95% discount) => discount_price[1] = 1187
  const nonHundred = setup(t, {
    cell_id: 6,
    discount_item_tid: '20101001',
    discount_price_index: '13',
    is_bought: false
  });
  const before = amount(nonHundred.store, 101500);
  const res = nonHundred.service.execute(91503, 6, { requestId: 'non-hundred-price' });
  assert.equal(res.schema, 'pb_res_to_client');
  assert.equal(amount(nonHundred.store, 101500), before - 1187);
  assert.equal(Boolean(loginState(nonHundred.service).discount_items[0].is_bought), true);

  const bought = setup(t, {
    cell_id: 1,
    discount_item_tid: '10101001',
    discount_price_index: '7',
    is_bought: true
  });
  assert.throws(() => bought.service.execute(91503, 1, { requestId: 'bought' }), error => error.code === 5 && /already bought/.test(error.message));
});

test('91503 malformed ETF and invalid cell parameters use the R1 error-5 boundary', async t => {
  const env = setup(t);
  await assert.rejects(
    env.service.decode(91503, Buffer.from([0xff]), { etf: decodeEtf }),
    error => error.code === 5 && /not valid ETF/.test(error.message) && /R1-ITEM-MYSTERYSHOP/.test(error.message)
  );
  assert.throws(
    () => env.service.execute(91503, 0, { requestId: 'invalid-cell' }),
    error => error.code === 5 && /Invalid mystery shop cell id/.test(error.message)
  );
  assert.equal(amount(env.store, 101500), 100_000);
  assert.equal(Boolean(loginState(env.service).discount_items[0].is_bought), false);
});

test('91503 unresolved cell or item pre_condition fails before payment', t => {
  for (const offer of [
    { cell_id: 1, discount_item_tid: '10301043', discount_price_index: '7', is_bought: false },
    { cell_id: 8, discount_item_tid: '10301001', discount_price_index: '15', is_bought: false }
  ]) {
    const env = setup(t, offer);
    const before = amount(env.store, 101500);
    assert.throws(
      () => env.service.execute(91503, offer.cell_id, { requestId: `precondition-${offer.cell_id}` }),
      error => error.code === 5 && /pre_condition/.test(error.message) && /R1-ITEM-MYSTERYSHOP/.test(error.message)
    );
    assert.equal(amount(env.store, 101500), before);
    assert.equal(Boolean(loginState(env.service).discount_items[0].is_bought), false);
  }
});

test('91503 insufficient currency uses the R1 boundary and changes neither state nor ledger', t => {
  const env = setup(t);
  env.store.transaction(model => { model.resources.get('101500').num = '100'; });
  assert.throws(() => env.service.execute(91503, 1, { requestId: 'insufficient' }), error => error.code === 5 && /Insufficient/.test(error.message));
  assert.equal(amount(env.store, 101500), 100);
  assert.equal(amount(env.store, 21300104), 0);
  assert.equal(Boolean(loginState(env.service).discount_items[0].is_bought), false);
  const count = env.store.inspect(db => db.prepare('SELECT count(*) AS n FROM mystery_shop_purchases').get().n);
  assert.equal(count, 0);
});

test('91501 auto-refreshes empty or expired shop, persists module 162, stays idempotent within business day and refreshes after 05:00', t => {
  let currentNow = Date.parse('2026-12-06T18:15:00+08:00');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-mystery-shop-auto-'));
  const databasePath = path.join(directory, 'game.sqlite');
  const seed = options => createSeed(codec, { ...options, createdAt: Math.floor(currentNow / 1000), roleName: 'Mystery Auto' });
  const store = createGameStore({ databasePath, seed, codec, now: () => currentNow });
  t.after(() => { try { store.close(); } catch {} fs.rmSync(directory, { recursive: true, force: true }); });
  store.transaction(model => {
    grantResources(model, [[101500, 100_000]], gameTables, { codec });
  });
  const service = createMysteryShopService({ store, codec, tables: shopTables, gameTables, now: () => currentNow, random: () => 0.25 });
  assert.equal(service.supports(91501), true);
  assert.equal(service.supports(91502), true);

  const first = service.execute(91501, null);
  assert.equal(first.schema, 'pb_mystery_shop');
  assert.equal(first.refreshed, true);
  const expectedNext = Math.floor(Date.parse('2026-12-07T05:00:00+08:00') / 1000);
  assert.equal(Number(first.value.next_auto_refresh_time), expectedNext);
  assert.equal(first.value.discount_items.length, 11);

  // Buying cell 1 and calling 91501 again on the same business day preserves is_bought.
  service.execute(91503, 1, { requestId: 'buy-after-auto' });
  const second = service.execute(91501, null);
  assert.equal(second.refreshed, false);
  assert.equal(second.value.discount_items.find(i => i.cell_id === 1).is_bought, true);

  // Crossing 05:00 triggers a fresh auto-refresh.
  currentNow = Date.parse('2026-12-07T05:00:01+08:00');
  const third = service.execute(91501, null);
  assert.equal(third.refreshed, true);
  assert.equal(Number(third.value.next_auto_refresh_time), Math.floor(Date.parse('2026-12-08T05:00:00+08:00') / 1000));
  assert.equal(third.value.discount_items.find(i => i.cell_id === 1).is_bought, false);
});

test('91502 manual refresh consumes ladder price [100,100,120,120,150], enforces max 5 and resets next business day', t => {
  let currentNow = Date.parse('2026-12-06T18:15:00+08:00');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-mystery-shop-manual-'));
  const databasePath = path.join(directory, 'game.sqlite');
  const seed = options => createSeed(codec, { ...options, createdAt: Math.floor(currentNow / 1000), roleName: 'Mystery Manual' });
  const store = createGameStore({ databasePath, seed, codec, now: () => currentNow });
  t.after(() => { try { store.close(); } catch {} fs.rmSync(directory, { recursive: true, force: true }); });
  store.transaction(model => {
    grantResources(model, [[101500, 10_000]], gameTables, { codec });
  });
  const service = createMysteryShopService({ store, codec, tables: shopTables, gameTables, now: () => currentNow, random: () => 0.4 });
  const expectedCosts = [100, 100, 120, 120, 150];
  let expectedBalance = 10_000;
  for (let i = 0; i < expectedCosts.length; i += 1) {
    const res = service.execute(91502, null);
    expectedBalance -= expectedCosts[i];
    assert.equal(res.schema, 'pb_mystery_shop_manual_refresh_back');
    assert.equal(res.value.shop.manual_refresh_count, i + 1);
    assert.equal(res.value.shop.discount_items.length, 11);
    assert.equal(amount(store, 101500), expectedBalance);
  }
  assert.throws(
    () => service.execute(91502, null),
    error => error.code === 5 && /daily limit/.test(error.message)
  );
  assert.equal(amount(store, 101500), expectedBalance);

  // Next business day resets manual refresh count.
  currentNow = Date.parse('2026-12-07T05:00:05+08:00');
  const nextDay = service.execute(91502, null);
  assert.equal(nextDay.value.shop.manual_refresh_count, 1);
  assert.equal(amount(store, 101500), expectedBalance - 100);
});

test('91503 response encoding failure rolls back resources, purchase ledger and module state', t => {
  const env = setup(t);
  const before = [amount(env.store, 101500), amount(env.store, 21300104)];
  const originalPack = codec.pack;
  codec.pack = (name, value) => {
    if (name === 'pb_res_to_client') throw new Error('forced mystery shop encode failure');
    return originalPack(name, value);
  };
  try {
    assert.throws(() => env.service.execute(91503, 1, { requestId: 'encode-failure' }), /forced mystery shop encode failure/);
  } finally {
    codec.pack = originalPack;
  }
  assert.deepEqual([amount(env.store, 101500), amount(env.store, 21300104)], before);
  assert.equal(Boolean(loginState(env.service).discount_items[0].is_bought), false);
  const count = env.store.inspect(db => db.prepare('SELECT count(*) AS n FROM mystery_shop_purchases').get().n);
  assert.equal(count, 0);
});

test('91503 SQLite ledger failure rolls back every purchase mutation', t => {
  const env = setup(t);
  env.store.inspect(db => db.exec(`
    CREATE TRIGGER fail_mystery_shop_purchase BEFORE INSERT ON mystery_shop_purchases
    BEGIN SELECT RAISE(ABORT, 'forced mystery shop SQLite failure'); END;
  `));
  const before = [amount(env.store, 101500), amount(env.store, 21300104)];
  assert.throws(() => env.service.execute(91503, 1, { requestId: 'sqlite-failure' }), /forced mystery shop SQLite failure/);
  assert.deepEqual([amount(env.store, 101500), amount(env.store, 21300104)], before);
  assert.equal(Boolean(loginState(env.service).discount_items[0].is_bought), false);
});
