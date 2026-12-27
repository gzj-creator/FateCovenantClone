import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { loginSeedPath } from '../assets.mjs';
import { parseActivityCalendarConfig } from '../config/activity-calendar-config.mjs';
import { resolveR1ActivityOccurrences, resolveSkinRotationOccurrences } from '../config/activity-explicit-occurrences.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readGroupBuyActTables } from '../config/group-buy-act-tables.mjs';
import { createActivityCalendar } from '../game/activity-calendar.mjs';
import { createLocalGame } from '../game/gateway.mjs';
import { grantResources } from '../game/resources.mjs';
import { gameDay } from '../game/time.mjs';
import { createGameCodec, rawBinary } from '../protocol/game-codec.mjs';

const CAPTURE_PATH = loginSeedPath;
const DAY = 86400;
const SERVER_OPEN = Math.floor(Date.parse('2026-12-27T05:00:00+08:00') / 1000);

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('parseActivityCalendarConfig parses optional skinActivityRotation flag safely', () => {
  const base = { mode: 'schedule', windowPolicy: 'absolute', serverOpenedAt: SERVER_OPEN };
  assert.equal(parseActivityCalendarConfig(base).skinActivityRotation, undefined);
  assert.equal(parseActivityCalendarConfig({ ...base, skinActivityRotation: true }).skinActivityRotation, true);
  assert.throws(() => parseActivityCalendarConfig({ ...base, skinActivityRotation: 'yes' }), /skinActivityRotation must be a boolean/);
});

test('resolveSkinRotationOccurrences schedules GroupBuy 135013, BuySkin 175001, and AccRecharge skin chain without colliding with R1', () => {
  const tables = readGameTables();
  const r1 = resolveR1ActivityOccurrences({ tables, serverId: 1, serverOpenedAt: SERVER_OPEN });
  const rot = resolveSkinRotationOccurrences({ tables, serverId: 1, serverOpenedAt: SERVER_OPEN, cycles: 3 });
  const combined = [...r1, ...rot];
  const keys = new Set(combined.map(o => o.instanceKey));
  assert.equal(keys.size, combined.length, 'all instanceKeys must be unique');

  const origin = gameDay(SERVER_OPEN);
  const calendar = createActivityCalendar({
    tables,
    serverOpenedAt: SERVER_OPEN,
    windowPolicy: 'absolute',
    mode: 'schedule',
    explicitOccurrences: combined,
    now: () => (origin + 3600) * 1000
  });

  // Day 1: 135013, 175001, 106018 all running; 135009 waiting for days 26..30
  const day1 = origin + 3600;
  assert.equal(calendar.isActivityRunning(135013, null, null, day1), true);
  assert.equal(calendar.isActivityRunning(135009, null, null, day1), false);
  assert.equal(calendar.isActivityRunning(175001, null, null, day1), true);
  assert.equal(calendar.isActivityRunning(106018, null, null, day1), true);
  assert.equal(calendar.isActivityRunning(106019, null, null, day1), false);

  // Day 26: 135013 rests and 135009 (star-diamond group-buy) runs days 26..30; 106019 runs days 17..30
  const day26 = origin + 25 * DAY + 3600;
  assert.equal(calendar.isActivityRunning(135013, null, null, day26), false);
  assert.equal(calendar.isActivityRunning(135009, null, null, day26), true);
  assert.equal(calendar.isActivityRunning(106018, null, null, day26), false);
  assert.equal(calendar.isActivityRunning(106019, null, null, day26), true);

  // Day 31: 135013 starts cycle 2; 106020 starts (days 31..44)
  const day31 = origin + 30 * DAY + 3600;
  assert.equal(calendar.isActivityRunning(135013, null, null, day31), true);
  assert.equal(calendar.isActivityRunning(106020, null, null, day31), true);

  // Day 66: 175001 starts cycle 2; 106033 is running (days 63..67)
  const day66 = origin + 65 * DAY + 3600;
  assert.equal(calendar.isActivityRunning(175001, null, null, day66), true);
  assert.equal(calendar.isActivityRunning(106033, null, null, day66), true);
});

test('skinActivityRotation enables GroupBuy 135013 (cash + star-diamond), BuySkin 175001, and direct skin packs end-to-end', async () => {
  const dir = tempDir('fc-skin-rot-');
  const origin = gameDay(SERVER_OPEN);
  let nowMs = (origin + 3600) * 1000;
  const game = createLocalGame({
    databasePath: path.join(dir, 'game.sqlite'),
    statePath: path.join(dir, 'state.json'),
    capturePath: CAPTURE_PATH,
    serverOpenedAt: SERVER_OPEN,
    activityMode: 'schedule',
    activityWindowPolicy: 'absolute',
    skinActivityRotation: true,
    localWallet: true,
    now: () => nowMs
  });

  try {
    const tables = readGameTables();
    const gbTables = readGroupBuyActTables();
    const v13Gifts = gbTables.giftsByVersion.get(13) ?? [];
    const v9Gifts = gbTables.giftsByVersion.get(9) ?? [];
    assert.equal(v13Gifts.length, 33, 'GroupBuy v13 should expose all 33 skins');

    const cashGbGift = v13Gifts.find(g => Number(tables.Recharge.get(g.tid)?.pay_type) === 0);
    const diamondGbGift = v9Gifts.find(g => Number(tables.Recharge.get(g.tid)?.pay_type) === 1);
    assert.ok(cashGbGift, 'v13 must have a cash (pay_type=0) skin gift');
    assert.ok(diamondGbGift, 'v9 must have a star-diamond (pay_type=1) skin gift');

    // Fund local wallet
    const accountId = game.wallet.accountId;
    game.wallet.credit({ account_id: accountId, amount_cents: 500000, request_id: 'fund-skin-test', note: 'test' });

    const codec = createGameCodec();
    // Helper to read owned skin IDs from module 65
    const ownedSkinIds = () => {
      const m65 = new Map(game.store.state().modules.value).get(65);
      if (!m65) return new Set();
      const raw = Array.isArray(m65.value) ? m65.value[0] : m65;
      const info = codec.unpack('pb_skin_info', rawBinary(raw));
      return new Set((info.skin_list ?? []).map(s => Number(s.id)));
    };

    // 1. Day 1: Buy cash GroupBuy v13 skin gift via wallet.buy
    const cashOrder = game.wallet.buy({
      account_id: accountId,
      product_id: cashGbGift.tid,
      request_id: 'gb-cash-1',
      activity_id: 135013
    });
    assert.equal(cashOrder.product_id, cashGbGift.tid);
    assert.equal(ownedSkinIds().has(Number(cashGbGift.skin)), true, 'cash GroupBuy skin should be granted to module 65');

    // 2. Buy direct skin pack (RechargeTable type=109, pay_type=0)
    const direct109 = [...tables.Recharge.values()].find(r => Number(r.type) === 109 && Number(r.pay_type) === 0);
    assert.ok(direct109, 'RechargeTable should have type=109 direct skin pack');
    const directOrder = game.wallet.buy({
      account_id: accountId,
      product_id: direct109.tid,
      request_id: 'direct-109-1'
    });
    assert.equal(directOrder.product_id, direct109.tid);
    assert.equal(ownedSkinIds().has(Number(direct109.reward_tid[0])), true, 'type=109 direct skin should be granted to module 65');

    // 3. Day 26: Advance clock into 135009 (v9) window, grant star diamonds (401500), and buy via wallet.buyGift (16005)
    nowMs = (origin + 25 * DAY + 3600) * 1000;
    const diamondProd = tables.Recharge.get(diamondGbGift.tid);
    assert.equal(Number(diamondProd.cost_item), 401500);
    game.store.transaction(model => {
      grantResources(model, [[401500, Number(diamondProd.price) + 1000]], tables, { codec });
      return { value: null, data: Buffer.alloc(0) };
    });
    const diamondOrder = game.wallet.purchaseGift({
      account_id: accountId,
      product_id: diamondGbGift.tid,
      request_id: 'gb-diamond-1',
      activity_id: 135009
    });
    assert.equal(diamondOrder.product_id, diamondGbGift.tid);
    assert.equal(ownedSkinIds().has(Number(diamondGbGift.skin)), true, 'star-diamond GroupBuy skin should be granted to module 65');
    assert.ok((diamondOrder.extra_ret_list ?? []).some(entry => Number(entry.flag) === 93), 'GroupBuy purchase should emit handle flag 93');
  } finally {
    await game.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
