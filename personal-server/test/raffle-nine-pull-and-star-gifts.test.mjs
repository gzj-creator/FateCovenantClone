import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGameCodec, decodeEtf, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readUpStarGiftTables } from '../config/up-star-gift-tables.mjs';
import { createRecruitService } from '../game/recruit-service.mjs';
import { createHundredDrawService } from '../game/hundred-draw-service.mjs';
import { createUpStarGiftService, unwrapEtfBinary } from '../game/up-star-gift-service.mjs';
import { createWalletService } from '../game/wallet-service.mjs';
import { createWelfareService } from '../game/welfare-service.mjs';
import { grantResources } from '../game/resources.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const heroTables = readHeroTables();
const upStarTables = readUpStarGiftTables();
const capture = JSON.parse(fs.readFileSync(new URL('../fixtures/login-modules.seed.json', import.meta.url)));

function setupStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-rt1-star-gift-'));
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

test('RT1: draw_lib 23 nine-pull keeps 9 unmerged positive reward changes so client 9-wave popup renders', t => {
  const { store } = setupStore(t);
  const nowSec = 1796442268;
  const recruit = createRecruitService({
    store, codec, tables, heroTables,
    random: () => 0.5, // forces all 9 pulls to roll the exact same item
    now: () => nowSec
  });
  recruit.ensureLoginState();

  // Consume daily free draw first
  const onePull = recruit.execute(601, { draw_lib: 23, draw_type: 0, point_draw_num: 1 });
  assert.equal(onePull.value.res.changes.filter(c => BigInt(c.diff_num) > 0n).length, 1);

  // Grant 9 tickets and run a 9-pull ("来九波")
  store.transaction(model => {
    grantResources(model, [[393002, 9]], tables, { codec });
  });
  const beforeItem = BigInt(store.read().resources.get(onePull.value.res.changes[0].tid)?.num ?? 0);
  const ninePull = recruit.execute(601, { draw_lib: 23, draw_type: 1, point_draw_num: 9 });
  const costChanges = ninePull.value.res.changes.filter(c => BigInt(c.diff_num) < 0n);
  const rewardChanges = ninePull.value.res.changes.filter(c => BigInt(c.diff_num) > 0n);
  assert.equal(costChanges.length, 1);
  assert.equal(costChanges[0].tid, '393002');
  assert.equal(costChanges[0].diff_num, '-9');
  assert.equal(rewardChanges.length, 9, 'nine-pull must preserve all 9 individual reward entries');
  const unitDiff = BigInt(onePull.value.res.changes[0].diff_num);
  for (const change of rewardChanges) {
    assert.equal(BigInt(change.diff_num), unitDiff);
  }
  const afterItem = BigInt(store.read().resources.get(rewardChanges[0].tid)?.num ?? 0);
  assert.equal(afterItem - beforeItem, unitDiff * 9n);
  assert.equal(ninePull.pushes.length, 1);
  assert.equal(ninePull.pushes[0].type, 8701);
  const push = codec.unpack('pb_raffle_ticket', ninePull.pushes[0].data);
  assert.equal(String(push.draw_num), '10');
});

test('HD1: HundredDraw StarTask 544701 (16005 with extra_param "[1102002]") and 544702 (cash) enforce star, grant StarTask rewards, and sync flag 135', async t => {
  const { store } = setupStore(t);
  const nowSec = 1796442268;
  const calendar = {
    mode: 'all-open',
    serverOpenedAt: nowSec - 86400 * 10,
    isActivityRunning: () => true,
    windowFor: () => ({ start: nowSec - 3600, end: nowSec + 86400 * 7 })
  };
  const hundredDraw = createHundredDrawService({ store, codec, tables, calendar, now: () => nowSec * 1000 });
  const published = [];
  const wallet = createWalletService({
    store, codec, tables, hundredDrawActivity: hundredDraw,
    publish: (type, data) => published.push({ type, data }),
    now: () => nowSec
  });
  const welfare = createWelfareService({ store, codec, tables, wallet, calendar, now: () => nowSec * 1000 });

  // Sync login so 1102002 window is active
  const loginModules = new Map(store.state().modules.value);
  const loginActivity = codec.unpack('pb_act_login', rawBinary(loginModules.get(92)));
  hundredDraw.synchronizeLogin(loginActivity, nowSec);
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(92, serializedBinary(codec.pack('pb_act_login', loginActivity)));
    model.state.modules.value = [...modules];
    grantResources(model, [[101500, 5000]], tables, { codec });
  });

  // 1. Before owning target hero 5040601 (夜璃) at 5★, 16005 with "[1102002]" rejects with 311 (not code 1!)
  await assert.rejects(
    () => welfare.execute(16005, codec.pack('pb_recharge_buy_or_rev_req', {
      recharge_id: 544701, extra_param: '[1102002]', buy_num: 1
    }), { connection: 'conn-1', seq: 1 }),
    error => error.code === 311
  );

  // 2. Grant 夜璃 (5040101) at 5★ -> 544701 succeeds via 16005 with "[1102002]"
  store.transaction(model => {
    model.heroInfo.hero_list.push({
      tid: 5040101, uid: '999001', level: 1, star: 5, star_progress: 0, break_lv: 0,
      quality: 70, camp: 5, equip_list: [], skill_list: [], attr_list: []
    });
  });
  const diamondsBefore = BigInt(store.read().resources.get('101500')?.num ?? 0);
  const gift544701 = await welfare.execute(16005, codec.pack('pb_recharge_buy_or_rev_req', {
    recharge_id: 544701, extra_param: '[1102002]', buy_num: 1
  }), { connection: 'conn-1', seq: 2 });
  assert.equal(BigInt(store.read().resources.get('101500')?.num ?? 0), diamondsBefore - 1500n);
  assert.ok(gift544701.value.res.changes.some(c => c.tid === '22002' && c.diff_num === '1'), '544701 must grant StarTask pay_award1 (22002 x 1)');
  const flag135 = gift544701.value.extra_ret_list.find(e => Number(e.flag) === 135);
  assert.ok(flag135, '544701 must emit flag 135 HundredDrawActMgr sync');
  const syncActData = codec.unpack('pb_hundred_draw_act_data', Buffer.isBuffer(flag135.data) ? flag135.data : Buffer.from(flag135.data, 'base64'));
  assert.equal(String(syncActData.act_id), '1102002');
  const row544701 = syncActData.buy_limit_info.buy_num_list.find(r => Number(r.recharge_id) === 544701);
  assert.equal(row544701?.buy_num, 1);
  assert.ok(Number(row544701?.refresh_time) > nowSec, 'refresh_time must be in the future');

  // Repeat purchase rejects with 307
  await assert.rejects(
    () => welfare.execute(16005, codec.pack('pb_recharge_buy_or_rev_req', {
      recharge_id: 544701, extra_param: '[1102002]', buy_num: 1
    }), { connection: 'conn-1', seq: 3 }),
    error => error.code === 307
  );

  // Relogin loginPayload carries buy_limit_info for 544701
  const loginBlock = hundredDraw.loginPayload(1102002, nowSec);
  const unpackedLogin = codec.unpack('pb_hundred_draw_act_data', unwrapEtfBinary(loginBlock));
  assert.equal(unpackedLogin.buy_limit_info.buy_num_list.find(r => Number(r.recharge_id) === 544701)?.buy_num, 1);

  // 3. Raise 夜璃 to 6★ -> cash gift 544702 succeeds via wallet.buy, grants [[6031200, 1], [830702, 3]], emits flag 135 and echoes [1102002]
  store.transaction(model => {
    const hero = model.heroInfo.hero_list.find(h => Number(h.tid) === 5040101);
    hero.star = 6;
  });
  wallet.credit({ account_id: 'local-1', amount_cents: 50000, request_id: 'credit-544702' });
  assert.ok(wallet.paymentProduct(544702), '544702 must be a supported cash product when 1102002 is running');
  wallet.buy({ product_id: 544702, activity_id: 1102002, request_id: 'buy-544702' });
  const push1900 = published.filter(p => p.type === 1900).at(-1);
  const recharge = codec.unpack('res_recharge_success', push1900.data);
  assert.ok(recharge.res.changes.some(c => c.tid === '6031200' && c.diff_num === '1'));
  assert.ok(recharge.res.changes.some(c => c.tid === '830702' && c.diff_num === '3'));
  assert.ok(recharge.extra_ret_list.some(e => Number(e.flag) === 135));
  const echoed = await decodeEtf(Buffer.from(recharge.extra_params, 'base64'));
  assert.equal(Number(echoed.value[0]), 1102002);
  assert.throws(
    () => wallet.buy({ product_id: 544702, activity_id: 1102002, request_id: 'buy-544702-dup' }),
    error => error.code === 307
  );
});

test('US1: UpStarGift type 54 accepts bracketed "[actId]" extra_param, updates module 92 buy_limit_info and emits flag 54', async t => {
  const { store } = setupStore(t);
  const nowSec = 1796442268;
  const calendar = {
    mode: 'all-open',
    serverOpenedAt: nowSec - 86400 * 10,
    isActivityRunning: () => true,
    windowFor: () => ({ start: nowSec - 3600, end: nowSec + 86400 * 7 })
  };
  const upStarGift = createUpStarGiftService({ store, codec, tables, upStarTables, calendar, now: () => nowSec * 1000 });
  const wallet = createWalletService({ store, codec, tables, upStarGift, now: () => nowSec });
  const welfare = createWelfareService({ store, codec, tables, wallet, calendar, now: () => nowSec * 1000 });

  // Find a diamond-priced type 54 UpStarGift product
  const diamondUpStarRow = [...upStarTables.giftsById.values()].find(row => {
    const r = row.gift > 0 ? tables.Recharge.get(row.gift) : null;
    return r && Number(r.type) === 54 && Number(r.pay_type) === 1;
  });
  assert.ok(diamondUpStarRow, 'must have a diamond-priced type 54 UpStarGift row');
  const product = tables.Recharge.get(diamondUpStarRow.gift);

  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const activity = codec.unpack('pb_act_login', rawBinary(modules.get(92)));
    upStarGift.synchronizeLogin(activity, nowSec);
    modules.set(92, serializedBinary(codec.pack('pb_act_login', activity)));
    model.state.modules.value = [...modules];
    grantResources(model, [[Number(product.cost_item), Number(product.price) * 2]], tables, { codec });
  });

  const res = await welfare.execute(16005, codec.pack('pb_recharge_buy_or_rev_req', {
    recharge_id: product.tid, extra_param: '[25002]', buy_num: 1
  }), { connection: 'conn-2', seq: 1 });
  const flag54 = res.value.extra_ret_list.find(e => Number(e.flag) === 54);
  assert.ok(flag54, 'type 54 UpStarGift must emit flag 54 sync');
  const syncUpStar = codec.unpack('pb_time_limit_up_star', Buffer.isBuffer(flag54.data) ? flag54.data : Buffer.from(flag54.data, 'base64'));
  const upStarRow = syncUpStar.buy_limit_info.buy_num_list.find(r => Number(r.recharge_id) === product.tid);
  assert.equal(upStarRow?.buy_num, 1);
  assert.ok(Number(upStarRow?.refresh_time) > nowSec, 'refresh_time must be in the future');
});

test('HD2: 16004 [{meta}, 1102002] buys 夜璃非凡二星 544702 even when legacy 20001 also shares star_task_lib 101', async t => {
  const { store } = setupStore(t);
  const nowSec = 1796478706;
  const calendar = {
    mode: 'schedule',
    serverOpenedAt: nowSec - 86400 * 8,
    isActivityRunning: id => id === 20001 || id === 1102002,
    windowFor: () => ({ start: nowSec - 3600, end: nowSec + 86400 * 7 })
  };
  const hundredDraw = createHundredDrawService({ store, codec, tables, calendar, now: () => nowSec * 1000 });
  const published = [];
  const wallet = createWalletService({
    store, codec, tables, hundredDrawActivity: hundredDraw,
    publish: (type, data) => published.push({ type, data }),
    now: () => nowSec
  });
  const welfare = createWelfareService({ store, codec, tables, wallet, calendar, now: () => nowSec * 1000 });

  const initialModules = new Map(store.read().state.modules.value);
  const activity = codec.unpack('pb_act_login', rawBinary(initialModules.get(92)));
  hundredDraw.synchronizeLogin(activity, nowSec);
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(92, serializedBinary(codec.pack('pb_act_login', activity)));
    model.state.modules.value = [...modules];
    // Give 夜璃 (5040101) 6★ (非凡二星), while legacy 20001's target hero stays unowned (0★)
    model.heroInfo.hero_list.push({
      uid: '5040101', tid: 5040101, level: 1, star: 6, star_progress: 0, quality: 70,
      stage: 0, breakthrough_level: 0, rare: 0, diff: 0, mutant: 0, mastery_level: 0,
      mastery_break: 0, count: 1, favour_level: 0, favour_exp: 0, fantasy_equip: 0,
      fantasy_tid: 0, equip_ids: [], source_point_list: [], pendant_select_list: []
    });
  });

  // 1. Even with requestedActivityId=null, assertGiftAvailable picks 1102002 (whose target 夜璃 is 6★) instead of legacy 20001
  const resolved = hundredDraw.assertGiftAvailable(544702, null);
  assert.equal(resolved.activityId, 1102002);
  assert.equal(resolved.target, 5040101);

  // 2. 16005 with [{meta}, 1102002] envelope extracts activity_id=1102002 cleanly
  const gift544701 = tables.Recharge.get(544701);
  store.transaction(model => grantResources(model, [[Number(gift544701.cost_item), Number(gift544701.price) * 2]], tables, { codec }));
  const res16005 = await welfare.execute(16005, codec.pack('pb_recharge_buy_or_rev_req', {
    recharge_id: 544701,
    extra_param: '[{"ipv4":"172.30.200.240","channel_extra_cfg":"","channel_id":"160092","mac_address":""},1102002]',
    buy_num: 1
  }), { connection: 'conn-hd2', seq: 1 });
  const flag135 = res16005.value.extra_ret_list.find(e => Number(e.flag) === 135);
  assert.ok(flag135);
  const syncData = codec.unpack('pb_hundred_draw_act_data', flag135.data);
  assert.equal(String(syncData.act_id), '1102002');
  assert.equal(syncData.buy_limit_info.buy_num_list.find(r => Number(r.recharge_id) === 544701)?.buy_num, 1);

  // 3. Real gateway 16004 with exact captured wire payload [544702, '[{"ipv4":...},1102002]', 701500]
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const net = await import('node:net');
  const { once } = await import('node:events');
  const { createLocalGame } = await import('../local-game.mjs');
  const { encodeEtf } = await import('../protocol/game-codec.mjs');
  const { GameFrameDecoder, encodeGameFrame, parseServerChallenge } = await import('../game-framing.mjs');
  const { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } = await import('../game-handshake.mjs');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-hd2-tcp-'));
  const game = createLocalGame({
    databasePath: path.join(dir, 'game.sqlite'),
    statePath: path.join(dir, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    localWallet: true,
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: nowSec - 86400 * 7,
    now: () => nowSec * 1000
  });
  const addr = await game.listen(0);
  const socket = net.connect(addr.port, '127.0.0.1');
  t.after(async () => {
    socket.destroy();
    await game.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 }), queue = [], waiters = [];
  socket.on('data', chunk => {
    for (const data of decoder.push(chunk)) {
      if (waiters.length) waiters.shift()(data); else queue.push(data);
    }
  });
  const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Gateway timeout')), 5000);
    waiters.push(data => { clearTimeout(timer); resolve(data); });
  });
  const send = payload => socket.write(encodeGameFrame(payload));
  await once(socket, 'connect');
  send(Buffer.from('verify'));
  const parsed = parseServerChallenge(await next()), key = 'ClientKey1234567';
  send(Buffer.concat([
    Buffer.from(key),
    localAesBeforeFinal(parsed.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
    parsed.rawFlags,
    Buffer.from('1.55.090365')
  ]));
  const req = async (type, seq, data) => {
    send(codec.pack('pb_c2s', { type, seq, data }));
    while (true) {
      const msg = codec.unpack('pb_s2c', await next());
      if (Number(msg.seq) === seq) return msg;
    }
  };
  await req(909103, 1, codec.pack('login', {
    server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: ''
  }));
  // Grant 夜璃 6★ and 200 vouchers (701500)
  game.store.transaction(model => {
    const existing = model.heroInfo.hero_list.find(h => Number(h.tid) === 5040101);
    if (existing) existing.star = 6;
    else model.heroInfo.hero_list.push({
      uid: '5040101', tid: 5040101, level: 1, star: 6, star_progress: 0, quality: 70,
      stage: 0, breakthrough_level: 0, rare: 0, diff: 0, mutant: 0, mastery_level: 0,
      mastery_break: 0, count: 1, favour_level: 0, favour_exp: 0, fantasy_equip: 0,
      fantasy_tid: 0, equip_ids: [], source_point_list: [], pendant_select_list: []
    });
    grantResources(model, [[701500, 200]], tables, { codec });
  });
  // Exact wire bytes captured from live realm 1 events.jsonl seq:39 for 16004 buying 544702
  const payload16004 = Buffer.from(
    'g2wAAAADYgAIT75tAAAAYVt7ImlwdjQiOiIxNzIuMzAuMjAwLjI0MCIsImNoYW5uZWxfZXh0cmFfY2ZnIjoiIiwiY2hhbm5lbF9pZCI6IjE2MDA5MiIsIm1hY19hZGRyZXNzIjoiIn0sMTEwMjAwMl1iAAq0PGo=',
    'base64'
  );
  const res16004 = await req(16004, 2, payload16004);
  assert.equal(res16004.err, undefined, `expected 16004 544702 to succeed, got err ${res16004.err?.err}`);
  const rsp = codec.unpack('res_recharge_success', Buffer.from(res16004.data, 'base64'));
  assert.ok(rsp.res.changes.some(c => c.tid === '6031200' && c.diff_num === '1'));
  assert.ok(rsp.res.changes.some(c => c.tid === '830702' && c.diff_num === '3'));
  const f135 = rsp.extra_ret_list.find(e => Number(e.flag) === 135);
  assert.ok(f135, 'must return flag 135 sync');
  const hdSync = codec.unpack('pb_hundred_draw_act_data', Buffer.from(f135.data, 'base64'));
  assert.equal(String(hdSync.act_id), '1102002');
  assert.equal(hdSync.buy_limit_info.buy_num_list.find(r => Number(r.recharge_id) === 544702)?.buy_num, 1);
});
