import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGameCodec } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { createEventBus } from '../game/event-bus.mjs';
import { createHookService } from '../game/hook-service.mjs';
import { createSwapArenaService } from '../game/swap-arena-service.mjs';
import { createWorldBossService } from '../game/world-boss-service.mjs';
import { createArenaContestService } from '../game/arena-contest-service.mjs';
import { sumStatisticDays } from '../game/activity-vitality.mjs';
import { grantResources } from '../game/resources.mjs';
import { readGameTables } from '../config/game-tables.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const capture = JSON.parse(fs.readFileSync(new URL('../fixtures/login-modules.seed.json', import.meta.url)));

function createFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-daily-stats-'));
  const eventBus = createEventBus();
  const statEvents = [];
  eventBus.on('countStat.updated', payload => statEvents.push(payload));
  const seed = () => ({
    version: 1, roleId: 100001, serverId: 1, createdAt: 1700000000,
    modules: structuredClone(capture.privateFlows.find(x => x.messageId === 'game:tcp-69:s2c:103').decoded[2]),
    rolePb: codec.pack('to_client_role_info', { level: 50, nick_name: Buffer.from('Daily Stats') }).toString('base64'),
    guides: {}, lineups: null
  });
  const store = createGameStore({ databasePath: path.join(dir, 'game.sqlite'), seed, codec, eventBus });
  store.transaction(model => {
    grantResources(model, [[101500, 1000]], tables, { codec });
  });
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { store, statEvents };
}

test('DT1: Hook 78201/78203, SwapArena settleFight, and WorldBoss recordFight increment daily CountStatistics slots and emit countStat.updated', t => {
  const { store, statEvents } = createFixture(t);
  const nowMs = Date.parse('2026-12-27T15:00:00Z');
  const nowSec = Math.floor(nowMs / 1000);

  // 1. Hook 78201 gather (type 10 -> slot 4 expand 1010, DailyTask 5 / TaskType 1302)
  //    and 78203 fastGather (type 10 -> slot 4 expand 2002, DailyTask 36 / TaskType 1304)
  const hookService = createHookService({ store, codec, gameTables: tables, peakTowerLayer: () => 65, now: () => nowMs });
  hookService.execute(78201, codec.pack('pb_hook_gather_or_preview_req', { type_list: [10] }));
  hookService.execute(78203, codec.pack('pb_hook_fast_gather_req', { type: 10, count: 1 }));

  let model = store.read();
  assert.equal(sumStatisticDays({ model, codec, gameTables: tables, slot: 4, id: '1010', days: 1, seconds: nowSec }), 1);
  assert.equal(sumStatisticDays({ model, codec, gameTables: tables, slot: 4, id: '2002', days: 1, seconds: nowSec }), 1);
  assert.ok(statEvents.some(e => e.statTid === 4 && e.expandIds.includes(1010)));
  assert.ok(statEvents.some(e => e.statTid === 4 && e.expandIds.includes(2002)));

  // 2. SwapArena settleFight -> slot 5 expand [1, 2] on win (DailyTask 11 / TaskType 1402)
  const swapArena = createSwapArenaService({ store, codec, resourceTables: tables, now: () => nowMs });
  swapArena.settleFight({ won: true, enemyRank: 4990, nowMs });
  model = store.read();
  assert.equal(sumStatisticDays({ model, codec, gameTables: tables, slot: 5, id: '1', days: 1, seconds: nowSec }), 1);
  assert.equal(sumStatisticDays({ model, codec, gameTables: tables, slot: 5, id: '2', days: 1, seconds: nowSec }), 1);
  assert.ok(statEvents.some(e => e.statTid === 5 && e.expandIds.includes(2)));

  // 3. WorldBoss recordFight -> slot 58 expand [1, 3] on effective attack (DailyTask 6 / 210)
  const worldBoss = createWorldBossService({ store, codec, resourceTables: tables, serverOpenedAt: nowSec - 8 * 86400, now: () => nowMs });
  worldBoss.recordFight({ boss: { tid: 1, base_hp: 1000000 }, damage: 50000 });
  model = store.read();
  assert.equal(sumStatisticDays({ model, codec, gameTables: tables, slot: 58, id: '1', days: 1, seconds: nowSec }), 1);
  assert.equal(sumStatisticDays({ model, codec, gameTables: tables, slot: 58, id: '3', days: 1, seconds: nowSec }), 1);
  assert.ok(statEvents.some(e => e.statTid === 58 && e.expandIds.includes(1) && e.expandIds.includes(3)));

  // 4. ArenaContest signUp -> slot 34 expand [3] (DailyTask 63 / TaskType 6508)
  const arenaContest = createArenaContestService({ store, codec, resourceTables: tables, serverOpenedAt: nowSec - 10 * 86400, now: () => nowMs });
  return arenaContest.execute(83303).then(() => {
    const afterSignUp = store.read();
    assert.equal(sumStatisticDays({ model: afterSignUp, codec, gameTables: tables, slot: 34, id: '3', days: 1, seconds: nowSec }), 1);
    assert.ok(statEvents.some(e => e.statTid === 34 && e.expandIds.includes(3)));
  });
});
