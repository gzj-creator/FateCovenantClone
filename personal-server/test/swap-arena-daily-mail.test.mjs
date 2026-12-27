import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGameCodec } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { createSeed } from './helpers/game-fixture.mjs';
import { readSwapArenaTables, swapArenaDailyRankAwardRow } from '../config/arena-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { createMailService } from '../game/mail-service.mjs';
import { createScheduler } from '../game/scheduler.mjs';
import { createSwapArenaService } from '../game/swap-arena-service.mjs';

const codec = createGameCodec();
const swapTables = readSwapArenaTables();
const gameTables = readGameTables();
const OPENED_AT = Math.floor(Date.parse('2026-12-20T05:00:00+08:00') / 1000);

function msOf(iso) {
  return Date.parse(iso);
}

function makeEnv(t, startIso = '2026-12-27T21:59:00+08:00') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swap-arena-daily-mail-'));
  const dbPath = path.join(dir, 'game.sqlite');
  let clockMs = msOf(startIso);
  const clock = () => clockMs;
  const secondsClock = () => Math.floor(clockMs / 1000);
  const store = createGameStore({ databasePath: dbPath, seed: () => createSeed(codec), codec, serverOpenedAt: OPENED_AT });
  const pushes = [];
  const publish = (type, data, target) => pushes.push({ type, data, target });
  const mail = createMailService({ store, codec, tables: gameTables, publish, now: secondsClock });
  const scheduler = createScheduler({ store, now: clock });
  const swapArena = createSwapArenaService({
    store,
    codec,
    tables: swapTables,
    gameTables,
    mail,
    serverOpenedAt: OPENED_AT,
    now: clock
  });
  t.after(() => {
    scheduler.stop();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    store,
    mail,
    scheduler,
    swapArena,
    pushes,
    roleId: store.state().roleId,
    setTime(iso) { clockMs = msOf(iso); },
    nowSec: secondsClock
  };
}

test('swapArenaDailyRankAwardRow resolves brackets across cross stages and rejects out-of-range', () => {
  const r1 = swapArenaDailyRankAwardRow(swapTables, 0, 1);
  assert.equal(Number(r1?.tid), 1);
  assert.deepEqual(r1?.award, [[2001900, 32000], [201500, 30000], [391002, 1200]]);

  const r5000 = swapArenaDailyRankAwardRow(swapTables, 0, 5000);
  assert.equal(Number(r5000?.tid), 15);
  assert.deepEqual(r5000?.award, [[2001900, 8000], [201500, 2000], [391002, 500]]);

  const stage1Top1 = swapArenaDailyRankAwardRow(swapTables, 1, 1);
  assert.equal(Number(stage1Top1?.tid), 1001);
  assert.deepEqual(stage1Top1?.award, [[2001900, 32000], [201500, 30000], [391002, 1250]]);

  assert.equal(swapArenaDailyRankAwardRow(swapTables, 0, 9001), null);
  assert.equal(swapArenaDailyRankAwardRow(swapTables, 0, 0), null);
});

test('SwapArena daily rank award settles at 22:00 UTC+8, pushes mail 900, is idempotent, and advances to next day', async (t) => {
  const env = makeEnv(t, '2026-12-27T21:59:30+08:00');
  // Enter swap arena (creates swap_arena_state) and place role at rank 1.
  await env.swapArena.execute(4031);
  env.store.inspect((db) => {
    db.prepare('UPDATE swap_arena_state SET rank = 1, history_rank = 1, win_times = 1 WHERE role_id = ?').run(env.roleId);
  });

  // Before 22:00 UTC+8: does not settle, schedules for 22:00:00+08:00.
  const expectedSettleAt = Math.floor(msOf('2026-12-27T22:00:00+08:00') / 1000);
  assert.equal(env.swapArena.nextDailySettleAt(), expectedSettleAt);
  const before = env.swapArena.settleDailyRankAwards();
  assert.equal(before.settled, false);
  assert.equal(before.reason, 'before_settle_time');
  assert.equal(before.nextDueAt, expectedSettleAt);
  assert.equal(env.pushes.length, 0);

  // Schedule and advance to 22:00:05+08:00 -> scheduler executes daily settlement.
  env.scheduler.schedule('swap_arena.daily_settle', env.swapArena.nextDailySettleAt());
  env.setTime('2026-12-27T22:00:05+08:00');
  const ran = env.scheduler.runDue((job) => {
    if (job.key === 'swap_arena.daily_settle') {
      const settled = env.swapArena.settleDailyRankAwards();
      return { nextDueAt: settled.nextDueAt };
    }
  });
  assert.equal(ran.length, 1);
  assert.equal(ran[0].ok, true);

  // Verify 900 real-time mail push.
  const mailPushes = env.pushes.filter((p) => p.type === 900);
  assert.equal(mailPushes.length, 1);
  assert.equal(mailPushes[0].target, env.roleId);
  const pushed = codec.unpack('pb_rev_new_mail_info', mailPushes[0].data);
  const pbMail = codec.unpack('pb_mail', Buffer.from(pushed.res.changes[0].new_bin, 'base64'));
  assert.equal(pbMail.title, '竞技场每日排名奖励');
  assert.match(pbMail.content, /第1名/);
  assert.deepEqual(
    pbMail.award.map((a) => [Number(a.tid), Number(a.num)]),
    [[2001900, 32000], [201500, 30000], [391002, 1200]]
  );

  // Verify mail appears in login module 93 and is claimable.
  const loginMail = codec.unpack('pb_rev_login_mail_info', env.mail.loginPayload());
  assert.equal(loginMail.mail_list.length, 1);
  assert.equal(loginMail.mail_list[0].title, '竞技场每日排名奖励');

  // Re-running on same day after 22:00 is idempotent and schedules tomorrow 22:00.
  env.setTime('2026-12-27T22:30:00+08:00');
  const tomorrowSettleAt = expectedSettleAt + 86400;
  assert.equal(env.swapArena.nextDailySettleAt(), tomorrowSettleAt);
  const dup = env.swapArena.settleDailyRankAwards();
  assert.equal(dup.settled, false);
  assert.equal(dup.alreadySettled, true);
  assert.equal(dup.nextDueAt, tomorrowSettleAt);
  assert.equal(env.pushes.filter((p) => p.type === 900).length, 1);

  // Next day 22:00 settles again with current rank.
  env.store.inspect((db) => {
    db.prepare('UPDATE swap_arena_state SET rank = 50 WHERE role_id = ?').run(env.roleId);
  });
  env.setTime('2026-12-28T22:00:01+08:00');
  const nextDay = env.swapArena.settleDailyRankAwards();
  assert.equal(nextDay.settled, true);
  assert.equal(nextDay.settleDay, '2026-12-28');
  assert.equal(nextDay.count, 1);
  assert.deepEqual(nextDay.deliveries[0].awards, [[2001900, 11500], [201500, 13000], [391002, 850]]);
  assert.equal(env.pushes.filter((p) => p.type === 900).length, 2);
});

test('SwapArena daily settlement skips roles without swap_arena_state and rolls back atomically on mail error', async (t) => {
  const env = makeEnv(t, '2026-12-27T22:15:00+08:00');
  // Role has never entered swap arena -> 0 mails, day marked settled.
  const emptyRun = env.swapArena.settleDailyRankAwards();
  assert.equal(emptyRun.settled, true);
  assert.equal(emptyRun.count, 0);
  assert.equal(env.pushes.length, 0);

  // Next day: enter arena, inject failing mail service -> must roll back settlement marker.
  env.setTime('2026-12-28T22:05:00+08:00');
  await env.swapArena.execute(4031);
  env.swapArena.setMail({
    enqueueToRoleInTransaction() { throw new Error('injected mail failure'); }
  });
  assert.throws(() => env.swapArena.settleDailyRankAwards(), /injected mail failure/);

  const marker = env.store.inspect((db) =>
    db.prepare('SELECT 1 FROM swap_arena_daily_settlements WHERE settle_day = ?').get('2026-12-28')
  );
  assert.equal(marker, undefined);

  // Restore real mail service -> retry succeeds cleanly.
  env.swapArena.setMail(env.mail);
  const retried = env.swapArena.settleDailyRankAwards();
  assert.equal(retried.settled, true);
  assert.equal(retried.count, 1);
  assert.deepEqual(retried.deliveries[0].awards, [[2001900, 8000], [201500, 2000], [391002, 500]]);
});
