import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGameCodec, decodeEtf, encodeEtf, E, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readActShopTables } from '../config/act-shop-tables.mjs';
import { grantResources, repairLegacyDuplicateHeroCounts } from '../game/resources.mjs';
import { createRankService } from '../game/rank-service.mjs';
import { createShopService } from '../game/shop-service.mjs';
import { createActShopService } from '../game/act-shop-service.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const actShopTables = readActShopTables();
const capture = JSON.parse(fs.readFileSync(new URL('../fixtures/login-modules.seed.json', import.meta.url)));

function setupStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-dup-rank-shop-'));
  const seed = () => ({
    version: 1, roleId: 100001, serverId: 1, createdAt: 1700000000,
    modules: structuredClone(capture.privateFlows.find(x => x.messageId === 'game:tcp-69:s2c:103').decoded[2]),
    rolePb: codec.pack('to_client_role_info', { level: 30, nick_name: Buffer.from('Local Test') }).toString('base64'),
    guides: {}, lineups: null
  });
  const store = createGameStore({ databasePath: path.join(dir, 'game.sqlite'), seed, codec });
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, store };
}

test('DH1: duplicate hero grant (5040101 Yeli) converts to 80 chips (21500104) and legacy count > 1 repairs idempotently', t => {
  const { store } = setupStore(t);

  // 1. First grant adds hero with count=1
  let first;
  store.transaction(model => {
    first = grantResources(model, [[5040101, 1]], tables, { codec });
  });
  assert.ok(first.changes.some(c => c.tid === '5040101' && c.diff_num === '1' && c.extra));
  assert.equal(store.read().heroInfo.hero_list.find(h => Number(h.tid) === 5040101)?.count, 1);

  // 2. Second grant of owned hero 5040101 converts directly into 80 x 21500104 chips
  let second;
  store.transaction(model => {
    second = grantResources(model, [[5040101, 1]], tables, { codec });
  });
  assert.equal(second.changes.some(c => c.tid === '5040101'), false, 'duplicate hero must emit chip change only');
  assert.ok(second.changes.some(c => c.tid === '21500104' && c.diff_num === '80'));
  assert.equal(BigInt(store.read().resources.get('21500104')?.num ?? 0), 80n);

  // 3. Legacy count=5 repair converts 4 extra copies -> +320 chips and resets count=1 idempotently
  store.transaction(model => {
    const hero = model.heroInfo.hero_list.find(h => Number(h.tid) === 5040101);
    hero.count = 5;
  });
  let repaired;
  store.transaction(model => {
    repaired = repairLegacyDuplicateHeroCounts(model, tables, codec);
  });
  assert.equal(repaired.changed, true);
  assert.equal(repaired.repaired[0].chipDelta, 320);
  assert.equal(BigInt(store.read().resources.get('21500104')?.num ?? 0), 400n);
  assert.equal(store.read().heroInfo.hero_list.find(h => Number(h.tid) === 5040101)?.count, 1);

  let secondRepair;
  store.transaction(model => {
    secondRepair = repairLegacyDuplicateHeroCounts(model, tables, codec);
  });
  assert.equal(secondRepair.changed, false);
});

test('RK1: rank 2000 accepts activity rank requests with extra parameters like [439, 1101002]', t => {
  const { store } = setupStore(t);
  const ranks = createRankService({ store, codec });
  const result = ranks.execute(2000, [439, 1101002]);
  const board = codec.unpack('rank_to_client', result.data);
  assert.equal(String(board.rank_id), '439');
});

test('RK2: rank 2000 and sibling commands handle nested ETF composite keys and TypeConfig-only IDs (392/402/416)', async t => {
  const { store } = setupStore(t);
  const ranks = createRankService({ store, codec });

  // Exact wire-level ETF round-trips matching live client RankCmd.get_rank_data({ rankParam }):
  // - 12-byte scalar [439] (Baking Room total score)
  // - 20-byte nested [[402, 1]] (Dream House compact form observed in live events.jsonl)
  // - 25-byte nested [[402, 1085008, 1]] / [[392, 1085008, 1]] (Dream House)
  // - 25-byte nested [[416, 1101002, 2]] (Baking Room daily score)
  const scalarWire = await encodeEtf(new E.OtpErlangList([439]));
  assert.equal(scalarWire.length, 12);
  assert.equal(String(codec.unpack('rank_to_client', ranks.execute(2000, await decodeEtf(scalarWire)).data).rank_id), '439');

  const compact20Wire = await encodeEtf(new E.OtpErlangList([new E.OtpErlangList([402, 1])]));
  assert.equal(compact20Wire.length, 20);
  assert.equal(String(codec.unpack('rank_to_client', ranks.execute(2000, await decodeEtf(compact20Wire)).data).rank_id), '402');

  for (const [rankType, extra] of [[402, [1085008, 1]], [392, [1085008, 1]], [416, [1101002, 2]]]) {
    const nestedWire = await encodeEtf(new E.OtpErlangList([new E.OtpErlangList([rankType, ...extra])]));
    const decoded = await decodeEtf(nestedWire);
    const board = codec.unpack('rank_to_client', ranks.execute(2000, decoded).data);
    assert.equal(String(board.rank_id), String(rankType));

    // Plain nested JS array form also succeeds.
    const plainBoard = codec.unpack('rank_to_client', ranks.execute(2000, [[rankType, ...extra]]).data);
    assert.equal(String(plainBoard.rank_id), String(rankType));
  }

  // Composite periodKey isolates different days/stages of the same TypeConfig rank.
  ranks.recordScore({ rankId: 416, periodKey: 'composite:1101002:1', participantId: 100001, value: 120 });
  ranks.recordScore({ rankId: 416, periodKey: 'composite:1101002:2', participantId: 100001, value: 350 });
  const day1 = codec.unpack('rank_to_client', ranks.execute(2000, [[416, 1101002, 1]]).data);
  const day2 = codec.unpack('rank_to_client', ranks.execute(2000, [[416, 1101002, 2]]).data);
  assert.equal(day1.self_value, '120');
  assert.equal(day2.self_value, '350');

  // Sibling rank commands accept composite keys too.
  const info2001 = codec.unpack('rank_info', ranks.execute(2001, [[416, 1101002, 2], 100001]).data);
  assert.deepEqual([info2001.rank_id, info2001.value], ['416', '350']);
  const top2002 = codec.unpack('rank_to_client', ranks.execute(2002, [[416, 1101002, 1], 10]).data);
  assert.equal(top2002.self_value, '120');
  const top2006 = codec.unpack('rank_to_client', ranks.execute(2006, [[416, 1101002, 2]]).data);
  assert.equal(top2006.self_value, '350');
  const backup2008 = codec.unpack('rank_to_client', ranks.execute(2008, [416, 1101002, 2]).data);
  assert.equal(backup2008.self_value, '350');
  const batch2011 = codec.unpack('rank_to_client_list', ranks.execute(2011, [[416, 1101002, 1], [416, 1101002, 2]]).data);
  assert.deepEqual(batch2011.client_list.map(b => b.self_value), ['120', '350']);

  // Malformed nested/unconfigured rank keys are still rejected with code 1.
  for (const bad of [[], [[]], [[0, 1]], [[999999, 1]], [[402, -1]], [[402, 'abc']]]) {
    assert.throws(() => ranks.execute(2000, bad), err => err.code === 1);
  }
});

test('SH1: shop 5080001 (GrandTourer / 峡谷飞车兑换) resolves to ShopItem 508* catalogue and supports purchase', t => {
  const { store } = setupStore(t);
  const shop = createShopService({ store, codec, tables, now: () => 1796448000 * 1000 });
  assert.equal(shop.isOrdinaryShop(5080001), true);
  const info = shop.shopInfo(5080001);
  assert.equal(Number(info.id), 5080001);
  assert.equal(info.items_groups[0].item_list.length, 13);
  assert.ok(info.items_groups[0].item_list.some(item => item.tid === 5080101001));
});

test('AS1: ActShop 104802 buys configured goods (182609 ver 608), deducts currency, grants reward, and enforces buyLimit', t => {
  const { store } = setupStore(t);
  const nowSec = 1796448000;
  const calendar = {
    mode: 'all-open',
    isActivityRunning: () => true
  };
  const actShop = createActShopService({ store, codec, tables, actShopTables, calendar, now: () => nowSec * 1000 });
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const activity = codec.unpack('pb_act_login', rawBinary(modules.get(92)));
    actShop.synchronizeLogin(activity, nowSec);
    modules.set(92, serializedBinary(codec.pack('pb_act_login', activity)));
    model.state.modules.value = [...modules];
    grantResources(model, [[836702, 10000]], tables, { codec });
  });

  const bought = actShop.execute(104802, { act_tid: 182609, goods_tid: 60801, count: 1 });
  const rsp = codec.unpack('pb_act_buy_goods_rsp', bought.data);
  assert.ok(rsp.res.changes.some(c => c.tid === '836702' && c.diff_num === '-4000'));
  assert.ok(rsp.res.changes.some(c => c.tid === '830802' && c.diff_num === '1'));
  assert.equal(rsp.shop_info.goods_list.find(g => Number(g.goods_id) === 60801)?.times, '1');
});
