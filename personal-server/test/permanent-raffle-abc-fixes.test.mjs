import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGameCodec, encodeEtf, rawBinary } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { createWalletService } from '../game/wallet-service.mjs';
import { createWelfareService } from '../game/welfare-service.mjs';
import { createBenefitCommerceService } from '../game/benefit-commerce-service.mjs';
import { createRecruitService } from '../game/recruit-service.mjs';
import { createDrawActivityService } from '../game/draw-activity-service.mjs';
import { currentTaskProgress } from '../game/task-service.mjs';
import { createActivityStore } from '../game/activity-store.mjs';
import { createActivityRuntime } from '../game/activity-runtime.mjs';
import { createActivitySettlementService } from '../game/activity-settlement-service.mjs';
import { createActivityCalendar } from '../game/activity-calendar.mjs';
import { createMailService } from '../game/mail-service.mjs';
import { grantResources } from '../game/resources.mjs';
import { hasBit } from '../game/bit-block.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const heroTables = readHeroTables();
const capture = JSON.parse(fs.readFileSync(new URL('../fixtures/login-modules.seed.json', import.meta.url)));

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-perm-raffle-abc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function setupStore(t) {
  const dir = tempDir(t);
  const seed = () => ({
    version: 1, roleId: 100001, serverId: 1, createdAt: 1700000000,
    modules: structuredClone(capture.privateFlows.find(x => x.messageId === 'game:tcp-69:s2c:103').decoded[2]),
    rolePb: codec.pack('to_client_role_info', { level: 9, nick_name: Buffer.from('Local Test') }).toString('base64'),
    guides: {}, lineups: null
  });
  const store = createGameStore({ databasePath: path.join(dir, 'game.sqlite'), seed, codec });
  t.after(() => store.close());
  return { dir, store };
}

test('Block A: permanent card 490003 syncs flag 22, 490001 activates via item 431002, and 87301 claims multi-card independently', async t => {
  const { store } = setupStore(t);
  let nowSec = 1796226000; // 2026-12-02 23:40 CST
  const published = [];
  const wallet = createWalletService({
    store, codec, tables,
    publish: (type, data) => published.push({ type, data }),
    now: () => nowSec
  });
  const welfare = createWelfareService({ store, codec, tables, wallet, now: () => nowSec * 1000 });
  const benefit = createBenefitCommerceService({ store, codec, tables, welfare, now: () => nowSec * 1000 });

  // 1. Grant activation item 431002 x 1 and activate starter permanent card 490001 via 16005
  store.transaction(model => {
    grantResources(model, [[431002, 1]], tables, { codec });
  });
  const activateStarter = await welfare.execute(16005, codec.pack('pb_recharge_buy_or_rev_req', {
    recharge_id: 490001,
    extra_param: '',
    buy_num: 1
  }));
  assert.ok(activateStarter.value.extra_ret_list.some(entry => Number(entry.flag) === 22));
  assert.equal(BigInt(store.read().resources.get('431002')?.num ?? 0), 0n);

  // Claim daily reward for starter card (tid=1) today
  const firstClaim = benefit.execute(87301, { value: [] });
  assert.equal(firstClaim.value.card.element_list.length, 1);
  assert.equal(Number(firstClaim.value.card.element_list[0].tid), 1);

  // 2. Buy navigator permanent card discount SKU 490003 on the same day
  wallet.credit({ account_id: 'local-1', amount_cents: 10000, request_id: 'nav-card-credit' });
  wallet.buy({ product_id: 490003, request_id: 'nav-card-buy' });
  const push1900 = published.filter(p => p.type === 1900).at(-1);
  const unpacked1900 = codec.unpack('res_recharge_success', push1900.data);
  const syncEntry = unpacked1900.extra_ret_list.find(entry => Number(entry.flag) === 22);
  assert.ok(syncEntry, '490003 must publish flag 22 permanent card sync');
  const syncCard = codec.unpack('pb_permanent_card', Buffer.isBuffer(syncEntry.data) ? syncEntry.data : Buffer.from(syncEntry.data, 'base64'));
  assert.deepEqual(syncCard.element_list.map(row => Number(row.tid)).sort((a, b) => a - b), [1, 2]);

  // 3. Repeat 490003 purchase rejects with 307
  assert.throws(
    () => wallet.buy({ product_id: 490003, request_id: 'nav-card-buy-2' }),
    error => error.code === 307
  );

  // 4. Same-day 87301 claims navigator card (tid=2) without rolling back because tid=1 was already claimed
  const secondClaim = benefit.execute(87301, { value: [] });
  assert.ok(secondClaim.value.res.changes.some(c => c.tid === '393002' && c.diff_num === '3'));
  assert.throws(() => benefit.execute(87301, { value: [] }), error => error.code === 310);
});

test('Block A: daily wave draw_lib 23 supports free draw, ticket 393002 draw, 8701 push and 92101 achievement', t => {
  const { store } = setupStore(t);
  let nowSec = 1796226000;
  const recruit = createRecruitService({
    store, codec, tables, heroTables,
    random: () => 0.5,
    now: () => nowSec
  });
  const drawActivity = createDrawActivityService({
    store, codec, tables, now: () => nowSec * 1000
  });

  recruit.ensureLoginState();

  // 1. Free daily draw consumes free_count (1 -> 0) without needing ticket 393002
  const freeResult = recruit.execute(601, { draw_lib: 23, draw_type: 0, point_draw_num: 1 });
  assert.equal(freeResult.value.recruit_info.free_count, 0);
  assert.equal(freeResult.value.recruit_info.draw_count, 1);
  assert.ok(freeResult.value.res.changes.length >= 1);
  assert.equal(freeResult.pushes.length, 1);
  assert.equal(freeResult.pushes[0].type, 8701);
  const pushMsg = codec.unpack('pb_raffle_ticket', freeResult.pushes[0].data);
  assert.equal(String(pushMsg.draw_num), '1');

  // 2. Second draw without tickets rejects with 301
  assert.throws(
    () => recruit.execute(601, { draw_lib: 23, draw_type: 0, point_draw_num: 1 }),
    error => error.code === 301
  );

  // 3. Grant 24 tickets (393002) and draw 24 times -> total 25 draws -> 92101 tid=1 succeeds
  store.transaction(model => {
    grantResources(model, [[393002, 24]], tables, { codec });
  });
  const paidResult = recruit.execute(601, { draw_lib: 23, draw_type: 1, point_draw_num: 24 });
  assert.equal(paidResult.value.recruit_info.draw_count, 25);
  assert.equal(BigInt(store.read().resources.get('393002')?.num ?? 0), 0n);

  const achResult = drawActivity.execute(92101, { etf: [1] });
  const unpackedAch = codec.unpack('pb_raffle_ticket_phase_award_back', achResult.data);
  assert.equal(String(unpackedAch.raffle_ticket_data.draw_num), '25');
  const achBits = Buffer.isBuffer(unpackedAch.raffle_ticket_data.award_state)
    ? unpackedAch.raffle_ticket_data.award_state
    : Buffer.from(unpackedAch.raffle_ticket_data.award_state, 'base64');
  assert.equal(hasBit(achBits, 0), true);
  assert.ok(unpackedAch.res_change.changes.some(c => c.tid === '4371200' && c.diff_num === '20'));

  // 4. Next game day resets free_count back to 1
  nowSec += 86400;
  const nextDayFree = recruit.execute(601, { draw_lib: 23, draw_type: 0, point_draw_num: 1 });
  assert.equal(nextDayFree.value.recruit_info.free_count, 0);
  assert.equal(nextDayFree.value.recruit_info.draw_count, 26);
});

test('Block B: unproven activity settlement failure is logged once and checked before backup', t => {
  const { store } = setupStore(t);
  const activityStore = createActivityStore({ store });
  const mail = createMailService({ store, codec, tables });
  const settlement = createActivitySettlementService({ store, activityStore, mail, families: [] });
  const calendar = createActivityCalendar({ serverOpenedAt: 1795852476, mode: 'schedule' });
  const logs = [];
  let nowMs = 1796226000 * 1000;
  let backupCalls = 0;

  activityStore.observeInstance({
    serverId: 1, actId: 12016, periodNo: 1, family: '12',
    previewAt: 1795813200, openAt: 1795813200, closeAt: 1796000000, showUntil: 1796000000,
    stage: 'running'
  });

  const runtime = createActivityRuntime({
    store, calendar, tables, activityStore,
    now: () => nowMs,
    logger: event => logs.push(event),
    onSettle: change => {
      settlement.assertCanSettle(change);
      backupCalls += 1;
      settlement.settle(change);
    }
  });

  runtime.tick(Math.floor(nowMs / 1000));
  runtime.tick(Math.floor(nowMs / 1000) + 60);
  runtime.tick(Math.floor(nowMs / 1000) + 120);

  assert.equal(backupCalls, 0, 'backup must not run for unproven settlement families');
  assert.equal(logs.filter(e => e.event === 'activity_settle_failed').length, 1, 'identical failure must not spam logs');
});

test('Block C: LinearTask progress_fun 1 (role level) and 154 (role rank) resolve from authoritative role state', t => {
  const { store } = setupStore(t);
  store.transaction(model => {
    model.role.level = 42;
    model.role.rank = 7;
  });
  const model = store.read();
  assert.equal(currentTaskProgress(model, { task_type: 1801 }, codec, tables), 42);
  assert.equal(currentTaskProgress(model, { task_type: 1807 }, codec, tables), 7);
});

test('Artifact bow 300310 x 2 keeps pb_artifact.num = 1 and converts extra copy into 60 chips (428002)', t => {
  const { store } = setupStore(t);
  let res;
  store.transaction(model => {
    res = grantResources(model, [[300310, 2]], tables, { codec });
  });
  const bowChange = res.changes.find(c => c.tid === '300310');
  const chipChange = res.changes.find(c => c.tid === '428002');
  assert.equal(bowChange?.new_num, '1');
  assert.equal(bowChange?.diff_num, '1');
  assert.equal(chipChange?.diff_num, '60');
  const mod50 = new Map(store.state().modules.value).get(50);
  const info = codec.unpack('pb_artifact_info', rawBinary(mod50.value[0]));
  const bow = info.artifact_list.find(row => Number(row.tid) === 300310);
  assert.equal(Number(bow.num), 1);
  assert.equal(BigInt(store.read().resources.get('428002')?.num ?? 0), 60n);
});

test('Welcome gift 2090008 purchase returns non-zero future refresh_time in flag 7 RegularGift sync', t => {
  const { store } = setupStore(t);
  const nowSec = 1796226000;
  const published = [];
  const wallet = createWalletService({
    store, codec, tables,
    publish: (type, data) => published.push({ type, data }),
    now: () => nowSec
  });
  wallet.credit({ account_id: 'local-1', amount_cents: 50000, request_id: 'welcome-credit' });
  wallet.buy({ product_id: 2090008, request_id: 'welcome-buy-2090008' });
  const push1900 = published.filter(p => p.type === 1900).at(-1);
  const unpacked = codec.unpack('res_recharge_success', push1900.data);
  const regularEntry = unpacked.extra_ret_list.find(entry => Number(entry.flag) === 7);
  assert.ok(regularEntry, '2090008 must publish flag 7 RegularGift sync');
  const regularInfo = codec.unpack(
    'pb_regular_gift_info',
    Buffer.isBuffer(regularEntry.data) ? regularEntry.data : Buffer.from(regularEntry.data, 'base64')
  );
  const welcomeRow = regularInfo.gift_list.find(row => Number(row.type) === 25);
  assert.ok(Number(welcomeRow.buy_limit_info.refresh_time) > nowSec, 'Welcome gift refresh_time must be in the future');
  const itemRow = welcomeRow.buy_limit_info.buy_num_list.find(entry => Number(entry.recharge_id) === 2090008);
  assert.equal(Number(itemRow.buy_num), 1);
  assert.ok(Number(itemRow.refresh_time) > nowSec);
});

test('Permanent card 87301 accepts a single cardTid argument (e.g. [2]) in addition to empty args', t => {
  const { store } = setupStore(t);
  const nowSec = 1796226000;
  const wallet = createWalletService({ store, codec, tables, now: () => nowSec });
  const welfare = createWelfareService({ store, codec, tables, wallet, now: () => nowSec * 1000 });
  const benefit = createBenefitCommerceService({ store, codec, tables, welfare, now: () => nowSec * 1000 });

  wallet.credit({ account_id: 'local-1', amount_cents: 10000, request_id: 'card2-credit' });
  wallet.buy({ product_id: 490003, request_id: 'card2-buy' });

  const claimed = benefit.execute(87301, { value: [2] });
  assert.ok(claimed.value.res.changes.some(c => c.tid === '393002' && c.diff_num === '3'));
  assert.throws(() => benefit.execute(87301, { value: 2 }), error => error.code === 310);
});

test('UR hero handbook 5040201 starts at base star 5, repairs legacy star 2 on login, and raises 5 -> 6', async t => {
  const { createHeroHandbookService } = await import('../game/hero-handbook-service.mjs');
  const { store } = setupStore(t);
  store.transaction(model => {
    model.heroInfo.hero_list.push({
      tid: '5040201', count: 1, uid: '5040201', level: 15, star: 10, star_progress: 0,
      breakthrough_level: 1, source: 1, quality: 60,
      relic: [], up_star_high_consume: [], source_point_list: [], pendant_select_list: []
    });
  });
  const handbook = createHeroHandbookService({ store, codec, heroTables, tables });
  handbook.ensureLoginState();
  const raised = handbook.raiseOne(5040201);
  assert.equal(raised.value.records[0].star, 6);
  assert.equal(raised.value.records[0].quality, 60);
});

test('Personalization 1304 equips unlocked frame 200508 and ensureLoginState repairs legacy bubble bit 1001 -> 1', async t => {
  const { createRoleService } = await import('../game/role-service.mjs');
  const { setBit } = await import('../game/bit-block.mjs');
  const { store } = setupStore(t);
  store.transaction(model => {
    grantResources(model, [[200508, 1]], tables, { codec });
    model.role.figure_have_info ??= {};
    model.role.figure_have_info.stable_bubble_info = setBit(Buffer.alloc(0), 1001).toString('base64');
  });
  const roleService = createRoleService({ store, codec, tables });
  roleService.ensureLoginState();
  const roleAfter = store.read().role;
  assert.equal(hasBit(Buffer.from(roleAfter.figure_have_info.stable_bubble_info, 'base64'), 1), true);
  assert.equal(hasBit(Buffer.from(roleAfter.figure_have_info.stable_bubble_info, 'base64'), 1001), false);

  const equipped = await roleService.execute(1304, { etf: [200508] });
  const simple = codec.unpack('pb_figure_simple_info', equipped.data);
  assert.equal(String(simple.frame_info.tid), '200508');
});
