import { createMailService } from '../game/mail-service.mjs';
import { createRankService } from '../game/rank-service.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameCodec } from '../protocol/game-codec.mjs';
import { createArenaContestService } from '../game/arena-contest-service.mjs';
import { createMissionFightService } from '../game/mission-fight-service.mjs';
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

test('83303 sign-up succeeds in both post-21:00 resting window and 12:30-21:00 next-session window, and replays duplicate sign-up', async t => {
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

  assert.deepEqual((await service.execute(83303)).data, result.data);

  // During active match window on the next period (13:42:25 UTC+8 = 05:42:25 UTC, secondsOfDay = 49345 in [45000, 75600)),
  // the client shows "报名下一届" and sends 83303; next-period sign-up succeeds and preserves cumulative sign_up_num.
  const runningMs = Date.parse('2026-12-25T05:42:25.000Z');
  const runningService = createArenaContestService({
    store: fixture.store,
    codec,
    serverOpenedAt: openedAt,
    now: () => runningMs
  });
  const runningAct = codec.unpack('pb_arena_contest_act', runningService.loginPayloads()[1]);
  assert.equal(Boolean(runningAct.is_act_running), true);
  const nextSignUp = await runningService.execute(83303);
  const nextRole = codec.unpack('pb_arena_contest_role', nextSignUp.data);
  assert.equal(Number(nextRole.period), 27);
  assert.equal(Number(nextRole.sign_up_num), 2);
  assert.equal(Number(nextRole.sign_up_time), Math.floor(runningMs / 1000));
  assert.deepEqual((await runningService.execute(83303)).data, nextSignUp.data);
});

test('cross contest plays saved rosters, survives restart and settles one mail per entrant', async t => {
  const fixture = createGameFixture(t, codec, { seed: { freshAccount: true } });
  const opened = Date.parse('2026-12-01T00:00:00+08:00') / 1000;
  let at = (opened + 14 * 86400 + 40000) * 1000;
  const now = () => at;
  const create = () => {
    const store = fixture.store;
    const mail = createMailService({ store, codec, tables: readGameTables(), now: () => at / 1000 });
    const ranks = createRankService({ store, codec, now });
    return { service: createArenaContestService({ store, codec, now, serverOpenedAt: opened, ranks }), mail };
  };
  let { service, mail } = create();
  const ids = [fixture.store.currentRoleId(), fixture.store.resolveAccount('competitor').roleId,
    fixture.store.resolveAccount('third').roleId];
  for (const roleId of ids) {
    await fixture.store.runWithRole(roleId, async () => {
      fixture.store.transaction(model => { model.role.level = 50; });
      await service.execute(83303);
    });
  }
  at += 10000 * 1000;
  service.tick(mail);
  const records = codec.unpack('pb_arena_contest_fight_report_role', (await service.execute(83307)).data).reports;
  assert.ok(records.length);
  function fetchReports() {
    const fight = createMissionFightService({ store: fixture.store, codec });
    const fightIds = records.map(row => row.fight_id);
    const response = fight.execute(203, codec.pack('pb_get_fight_report', { fight_id: fightIds }));
    const reports = codec.unpack('pb_fight_report_res', response.data).report;
    assert.deepEqual(reports.map(row => row.id), fightIds);
    for (const [i, row] of reports.entries()) {
      assert.equal(row.type, 55);
      assert.ok(row.battle_list[0].action_list.length);
      const winner = row.final_result === 1 ? row.atk_role_id : row.def_role_id;
      assert.equal(Number(winner) === ids[0], !!records[i].is_win);
    }
    return response.data;
  }
  const savedReports = fetchReports();
  assert.equal(fixture.store.inspect(db => db.prepare('SELECT count(*) n FROM game_mails').get().n), 0);
  fixture.open();
  ({ service, mail } = create());
  assert.deepEqual(fetchReports(), savedReports);
  fixture.store.inspect(db => {
    db.exec('DELETE FROM arena_contest_reports');
    db.exec("UPDATE arena_contest_races SET data=json_remove(data,'$.reportsSaved')");
  });
  service.tick(mail);
  assert.deepEqual(fetchReports(), savedReports);
  fixture.store.inspect(db => {
    assert.equal(db.prepare('SELECT count(*) n FROM arena_contest_reports WHERE reconstructed=1').get().n, 9);
  });
  at += 26000 * 1000;
  assert.throws(() => service.tick({ enqueueToRoleInTransaction() { throw new Error('mail failure'); } }), /mail failure/);
  service.tick(mail);
  service.tick(mail);
  const top = codec.unpack('pb_arena_contest_top_info', (await service.execute(83311)).data);
  assert.deepEqual(top.top_role_list.map(row => row.rank), [1, 2, 3]);
  const finals = codec.unpack('pb_arena_contest_final_match_info', (await service.execute(83308)).data);
  assert.equal(finals.final_level_list.at(-1).match_list.at(-1).winner_id, top.top_role_list[0].role_id);
  assert.equal(codec.unpack('pb_arena_contest_role_power_ret', (await service.execute(83309)).data).role_power_list.length, 3);
  fixture.store.inspect(db => {
    assert.equal(db.prepare('SELECT count(*) n FROM game_mails').get().n, 3);
    assert.equal(db.prepare('SELECT count(*) n FROM rank_entries WHERE rank_id=99').get().n, 3);
  });
});
