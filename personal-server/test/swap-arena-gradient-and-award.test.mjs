import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGameCodec } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { createSeed } from './helpers/game-fixture.mjs';
import { readSwapArenaTables, swapArenaRobotDetailForRank } from '../config/arena-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { grantResources } from '../game/resources.mjs';
import { createSwapArenaService, swapArenaTierStep } from '../game/swap-arena-service.mjs';
import { createSwapArenaBattle } from '../game/swap-arena-battle.mjs';

const codec = createGameCodec();
const tables = readSwapArenaTables();
const OPENED_AT = 1792789200;
const NOW_MS = (OPENED_AT + 3600) * 1000;

function makeEnv(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swap-arena-grad-'));
  const dbPath = path.join(dir, 'game.sqlite');
  let clock = NOW_MS;
  const store = createGameStore({ databasePath: dbPath, seed: () => createSeed(codec), codec, serverOpenedAt: OPENED_AT });
  const service = createSwapArenaService({
    store,
    codec,
    tables,
    serverOpenedAt: OPENED_AT,
    now: () => clock
  });
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    store,
    service,
    roleId: store.state().roleId,
    advanceMs: (ms) => { clock += ms; }
  };
}

test('swapArenaTierStep maps all 13 SwapArenaTable.Match buckets monotonically', () => {
  const samples = [
    [1, 1], [4, 1], [5, 1], [10, 1],
    [11, 1], [20, 1], [21, 1],
    [22, 3], [50, 3],
    [51, 6], [100, 6],
    [101, 12], [200, 12],
    [201, 28], [499, 28],
    [500, 55], [999, 55],
    [1000, 90], [1499, 90],
    [1500, 120], [1999, 120],
    [2000, 180], [2999, 180],
    [3000, 250], [3999, 250],
    [4000, 300], [5000, 300]
  ];
  let prev = 0;
  for (const [rank, expected] of samples) {
    const step = swapArenaTierStep(tables, rank);
    assert.equal(step, expected, `rank ${rank} step`);
    assert.ok(step >= prev, `step must be non-decreasing with rank (${rank})`);
    prev = step;
  }
});

test('SwapArena 4031 uses gradient opponent span from 5000 and climbs to top 10 in <= 18 wins', async (t) => {
  const { store, service, roleId } = makeEnv(t);

  // Initial 4031 at rank 5000: 15 slots, bottom 5 = [3800, 4100, 4400, 4700, 5000].
  const res = await service.execute(4031);
  const toc = codec.unpack('pb_swap_arena_match_toc', res.data);
  assert.equal(toc.match_list.length, 15);
  const ranks = toc.match_list.map(e => Number(e.rank));
  assert.deepEqual(ranks.slice(0, 10), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(ranks.slice(10), [3800, 4100, 4400, 4700, 5000]);
  assert.equal(String(toc.match_list[14].role_id), String(roleId));

  // Simulate climbing from 5000 to <= 15 picking slot 11 (index 10) each fight.
  let fights = 0;
  let curRank = 5000;
  let currentList = toc.match_list;
  while (curRank > 15 && fights < 25) {
    // Keep extra fight attempts topped up for simulation.
    store.inspect((db) => {
      db.prepare('UPDATE swap_arena_state SET extra_fight_times = 100 WHERE role_id = ?').run(roleId);
    });
    const highest = Number(currentList[10].rank);
    assert.ok(highest < curRank && highest > 10, `slot 11 (${highest}) must be in (10, ${curRank})`);
    const settled = service.settleFight({ won: true, enemyRank: highest }).value;
    curRank = settled.rank;
    currentList = settled.matchList;
    assert.equal(currentList.length, 15);
    fights += 1;
  }
  assert.ok(curRank <= 15, `expected to reach top 15, got ${curRank}`);
  assert.ok(fights <= 18, `expected <= 18 wins from 5000 to top 15, took ${fights}`);

  // At rank <= 15, match_list must be [1..15] with self role_id at curRank.
  assert.deepEqual(currentList.map(e => Number(e.rank)), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  const selfSlot = currentList.find(e => String(e.role_id) === String(roleId));
  assert.equal(Number(selfSlot?.rank), curRank);
});

test('SwapArena 4032 refreshMatch produces valid sorted 15-slot tiered opponents', async (t) => {
  const { service, roleId, advanceMs } = makeEnv(t);
  await service.execute(4031);
  advanceMs(10_000);
  const refreshed = await service.execute(4032);
  const toc = codec.unpack('pb_swap_arena_match_toc', refreshed.data);
  assert.equal(toc.match_list.length, 15);
  const bottom = toc.match_list.slice(10).map(e => Number(e.rank));
  assert.equal(bottom[4], 5000);
  assert.equal(String(toc.match_list[14].role_id), String(roleId));
  for (let i = 0; i < 4; i += 1) {
    assert.ok(bottom[i] > 10 && bottom[i] < bottom[i + 1], `bottom ranks must be strictly increasing: ${bottom}`);
  }
  // Top challengable slot at rank 5000 must jump at least 1000 ranks ahead (<= 4000).
  assert.ok(bottom[0] <= 4000, `expected top opponent <= 4000, got ${bottom[0]}`);
});

test('SwapArena 4038 rejects FirstRankAward tid=1 (rank 5000) before first win, and grants it after climbing below 5000', async (t) => {
  const { store, service, roleId } = makeEnv(t);

  // Login payload starts with rank=5000, history_rank=5001 (> 5000).
  const loginBefore = codec.unpack('pb_swap_arena_login', service.loginPayload());
  assert.equal(Number(loginBefore.rank), 5000);
  assert.equal(Number(loginBefore.role_data.history_rank), 5001);

  // Claiming tid=1 (rank 5000) before any win must fail with code 5.
  await assert.rejects(
    () => service.execute(4038, { tid_list: [1] }),
    (err) => Number(err.code) === 5 && /not reached/i.test(err.message)
  );

  // Legacy unparticipated DB row (rank=5000, history_rank=5000, win_times=0) must also be normalized and rejected.
  store.inspect((db) => {
    db.prepare(`INSERT OR REPLACE INTO swap_arena_state (
      role_id, rank, history_rank, last_rank, fight_times, buy_fight_times, extra_fight_times,
      refresh_match_times, reset_day, match_list, init_match, refresh_time, show_rank_change_red,
      rank_award, cross_stage, win_times, defend_times, report_read_time, updated_at
    ) VALUES (?, 5000, 5000, 0, 0, 0, 0, 0, '2026-12-27', '[]', 0, '1970-01-01T00:00:00.000Z', 0, '', 0, 0, 0, 0, '2026-12-27T00:00:00.000Z')`)
      .run(roleId);
  });
  await assert.rejects(
    () => service.execute(4038, { tid_list: [1] }),
    (err) => Number(err.code) === 5 && /not reached/i.test(err.message)
  );

  // Win first fight to rank 3800: history_rank becomes 3800.
  const settled = service.settleFight({ won: true, enemyRank: 3800 }).value;
  assert.equal(settled.rank, 3800);
  assert.equal(settled.historyRank, 3800);

  // Now tid=1 (rank 5000) succeeds, while tid=2 (rank 3500) is still rejected.
  const claim1 = await service.execute(4038, { tid_list: [1] });
  assert.deepEqual(claim1.value.tids, [1]);
  assert.ok(claim1.value.changes.some(c => String(c.tid) === '101500' && String(c.diff_num) === '100'));

  await assert.rejects(
    () => service.execute(4038, { tid_list: [2] }),
    (err) => Number(err.code) === 5 && /not reached/i.test(err.message)
  );
});

test('SwapArena Plan A enforces fight_top_rank=20 for Top 10 and match_list membership for >10', async (t) => {
  const { store, service, roleId } = makeEnv(t);
  await service.execute(4031);

  // At rank 5000 (> 20): challenging Top 10 (rank 1 or 10) must fail with code 5.
  assert.throws(() => service.assertChallengeAllowed(1), (err) => Number(err.code) === 5 && /top 20/i.test(err.message));
  assert.throws(() => service.assertChallengeAllowed(10), (err) => Number(err.code) === 5 && /top 20/i.test(err.message));
  // Challenging self or a rank outside match_list must fail with code 5.
  assert.throws(() => service.assertChallengeAllowed(5000), (err) => Number(err.code) === 5);
  assert.throws(() => service.assertChallengeAllowed(2000), (err) => Number(err.code) === 5 && /match list/i.test(err.message));
  // Challenging a rank inside match_list (3800) is allowed.
  assert.equal(service.assertChallengeAllowed(3800), 3800);

  // At rank 21 (> 20): still cannot challenge Top 10.
  store.inspect((db) => {
    db.prepare('UPDATE swap_arena_state SET rank = 21, history_rank = 21, match_list = ?, init_match = 1 WHERE role_id = ?')
      .run(JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 17, 18, 19, 20, 21]), roleId);
  });
  assert.throws(() => service.assertChallengeAllowed(10), (err) => Number(err.code) === 5 && /top 20/i.test(err.message));
  assert.equal(service.assertChallengeAllowed(17), 17);

  // At rank 20 (<= fight_top_rank=20): challenging Top 10 (1..10) is allowed.
  store.inspect((db) => {
    db.prepare('UPDATE swap_arena_state SET rank = 20, history_rank = 20, match_list = ?, init_match = 1 WHERE role_id = ?')
      .run(JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 16, 17, 18, 19, 20]), roleId);
  });
  assert.equal(service.assertChallengeAllowed(10), 10);
  assert.equal(service.assertChallengeAllowed(1), 1);
  const wonTop = service.settleFight({ won: true, enemyRank: 10 }).value;
  assert.equal(wonTop.rank, 10);
});

test('SwapArena 4033 buyFightTimes returns actual remaining new_num from consumeResources instead of hardcoded 0', async (t) => {
  const { store, service } = makeEnv(t);
  let before = 0n;
  store.transaction((model) => {
    grantResources(model, [[101500, 10000]], readGameTables(), { codec });
    before = BigInt(model.resources.get('101500')?.num ?? 0);
  });
  const res = await service.execute(4033);
  const packet = codec.unpack('pb_res_to_client', res.data);
  assert.equal(packet.changes.length, 1);
  assert.equal(String(packet.changes[0].tid), '101500');
  assert.equal(String(packet.changes[0].diff_num), '-30');
  assert.equal(String(packet.changes[0].new_num), String(before - 30n), 'must report real remaining diamond balance, never hardcoded 0');
});

test('SwapArena battle resolves defender robot power by enemyRank rather than outer fight_tid 5400001', async (t) => {
  const rank1 = swapArenaRobotDetailForRank(tables, 1);
  const rank4100 = swapArenaRobotDetailForRank(tables, 4100);
  const rank4800 = swapArenaRobotDetailForRank(tables, 4800);
  assert.equal(Number(rank1?.fight_id), 5400001);
  assert.equal(Number(rank1?.power), 550000);
  assert.equal(Number(rank4100?.fight_id), 5400045);
  assert.equal(Number(rank4100?.power), 42000);
  assert.equal(Number(rank4800?.fight_id), 5400046);
  assert.equal(Number(rank4800?.power), 41000);

  const { store, service } = makeEnv(t);
  await service.execute(4031);
  // Boost attacker heroes so they exceed 42,000 (rank 4100) while remaining far below 550,000 (rank 1).
  store.transaction((model) => {
    for (const hero of model.heroInfo?.hero_list ?? []) {
      hero.level = 55;
      hero.star = 5;
      hero.breakthrough_level = 3;
    }
    for (const cell of model.heroInfo?.hero_cell_list ?? []) {
      cell.level = 55;
      cell.break_level = 3;
    }
  });
  const battle = createSwapArenaBattle({
    store,
    codec,
    swapArena: service,
    tables,
    now: () => NOW_MS
  });
  // Even if caller passes outer fight_tid=5400001, challenging enemyRank=4100 must use rank 4100 robot (42k power).
  const res = battle.start({
    fight_tid: 5400001,
    stm_type: 1,
    req: codec.pack('pb_swap_arena_fight_req', { rank: 4100, role_id: '0' })
  });
  assert.equal(res.value.enemyRank, 4100);
  assert.equal(res.value.won, true, 'rank 4100 challenge must fight rank-4100 42k robot, not rank-1 550k boss');
  assert.equal(res.value.curRank, 4100);
});
