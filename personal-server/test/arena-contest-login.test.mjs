import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameCodec } from '../protocol/game-codec.mjs';
import { createArenaContestService } from '../game/arena-contest-service.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';

const codec = createGameCodec();
const NOW = 1794756200000;

test('module 113 follows ArenaContestMgr role, act, match binary order', t => {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-arena-login-' });
  const service = createArenaContestService({
    store: fixture.store,
    codec,
    serverOpenedAt: NOW / 1000 - 12 * 3600,
    now: () => NOW
  });

  const payloads = service.loginPayloads();
  assert.equal(payloads.length, 3);

  const role = codec.unpack('pb_arena_contest_role', payloads[0]);
  const act = codec.unpack('pb_arena_contest_act', payloads[1]);
  const match = codec.unpack('pb_arena_contest_match', payloads[2]);
  assert.equal(Number(role.period), Number(act.period));
  assert.ok(Number(act.start_time) > 0);
  assert.equal(match.role1, undefined);
});

test('83303 sign-up succeeds in post-21:00 resting window (21:47 CST) and returns pb_arena_contest_role, rejects during running 12:30-21:00', async t => {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-arena-signup-' });
  fixture.store.transaction(model => {
    model.role.level = 57;
  });
  // 2026-12-23T13:47:52Z = 21:47:52 UTC+8 (secondsOfDay = 78472 >= 75600, post-finals resting window)
  const postFinalsMs = Date.parse('2026-12-23T13:47:52.000Z');
  const openedAt = Math.floor(postFinalsMs / 1000) - 25 * 86400;
  const service = createArenaContestService({
    store: fixture.store,
    codec,
    serverOpenedAt: openedAt,
    now: () => postFinalsMs
  });

  const loginAct = codec.unpack('pb_arena_contest_act', service.loginPayloads()[1]);
  assert.equal(Boolean(loginAct.is_act_running), false);

  const result = await service.execute(83303);
  const roleResp = codec.unpack('pb_arena_contest_role', result.data);
  assert.equal(Number(roleResp.period), 26);
  assert.equal(Number(roleResp.sign_up_num), 1);
  assert.equal(Number(roleResp.sign_up_time), Math.floor(postFinalsMs / 1000));

  // Duplicate sign-up in same period is rejected with code 3.
  await assert.rejects(() => service.execute(83303), err => err.code === 3);

  // During active match window (15:00 UTC+8 = 07:00 UTC, secondsOfDay = 54000 in [45000, 75600)), 83303 is rejected with 309.
  const runningMs = Date.parse('2026-12-24T07:00:00.000Z');
  const runningService = createArenaContestService({
    store: fixture.store,
    codec,
    serverOpenedAt: openedAt,
    now: () => runningMs
  });
  const runningAct = codec.unpack('pb_arena_contest_act', runningService.loginPayloads()[1]);
  assert.equal(Boolean(runningAct.is_act_running), true);
  await assert.rejects(() => runningService.execute(83303), err => err.code === 309);
});
