import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameCodec } from '../protocol/game-codec.mjs';
import { serializedBinary } from '../protocol/game-codec.mjs';
import { createFirstWeekGoalService } from '../game/first-week-goal-service.mjs';
import { readFirstWeekGoalTables } from '../config/first-week-goal-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';

const codec = createGameCodec();
const tables = readFirstWeekGoalTables();
const gameTables = readGameTables();
const serverOpenedAt = '2026-10-24T05:00:00+08:00';
const fixedNow = Date.UTC(2026, 9, 26, 0, 0, 0);

function setup(t, options = {}) {
  const fixture = createGameFixture(t, codec, {
    prefix: 'fc-first-week-goal-',
    serverOpenedAt,
    now: () => fixedNow
  });
  let service = createFirstWeekGoalService({
    store: fixture.store,
    codec: options.codec ?? codec,
    tables,
    gameTables,
    serverOpenedAt,
    now: () => options.now ?? fixedNow,
    progressForTask: options.progressForTask
  });
  return {
    fixture,
    get store() { return fixture.store; },
    get service() { return service; },
    reopen(nextOptions = {}) {
      const store = fixture.open();
      service = createFirstWeekGoalService({
        store,
        codec: nextOptions.codec ?? codec,
        tables,
        gameTables,
        serverOpenedAt,
        now: () => nextOptions.now ?? options.now ?? fixedNow,
        progressForTask: nextOptions.progressForTask ?? options.progressForTask
      });
      return store;
    }
  };
}

function setStatistic(store, total) {
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const module = modules.get(21);
    assert.ok(module && Array.isArray(module.value));
    module.value[1] = serializedBinary(codec.pack('pb_count_statics_data', {
      list: [{ id: '1', total: String(total) }]
    }));
    modules.set(21, module);
    model.state.modules.value = [...modules];
  });
}

function resource(store, tid) {
  return BigInt(store.read().resources.get(String(tid))?.num ?? 0);
}

function claimCount(store) {
  return store.inspect(db => Number(db.prepare('SELECT COUNT(*) AS count FROM first_week_goal_claims').get().count));
}

function decodedInfo(data) {
  return codec.unpack('pb_first_week_goal_back', data).info;
}

test('67005 uses authoritative statistics, grants the configured reward and survives reopening', t => {
  const { store, service, fixture } = setup(t);
  setStatistic(store, 20);
  const itemBefore = resource(store, 101800), chipBefore = resource(store, 101900), scoreBefore = resource(store, 1901900);
  const result = service.execute(67005, [1103, 1106]);
  assert.deepEqual(result.value.ids, [1103, 1106]);
  assert.equal(result.value.score, 10);
  assert.equal(resource(store, 101800), itemBefore + 18000n);
  assert.equal(resource(store, 101900), chipBefore + 300n);
  assert.equal(resource(store, 1901900), scoreBefore + 10n);
  const info = decodedInfo(result.data);
  assert.ok(Buffer.from(info.task_award, 'base64').length > 0);
  const login = codec.unpack('pb_first_week_goal', service.loginPayload());
  assert.equal(Buffer.from(login.task_award ?? '', 'base64').toString('base64'), Buffer.from(info.task_award ?? '', 'base64').toString('base64'));
  assert.throws(() => service.execute(67005, [1103]), error => error.code === 310);
  assert.throws(() => service.execute(67005, [1109]), error => error.code === 5);
  assert.throws(() => service.execute(67005, [999999]), error => error.code === 1);
  assert.equal(claimCount(store), 2);

  fixture.open();
  const reopened = createFirstWeekGoalService({
    store: fixture.store, codec, tables, gameTables, serverOpenedAt, now: () => fixedNow
  });
  assert.throws(() => reopened.execute(67005, [1103]), error => error.code === 310);
  assert.equal(claimCount(fixture.store), 2);
});

test('67004 claims score-gated progress once and 67005 claims all currently eligible tasks', t => {
  const { store, service } = setup(t, { progressForTask: () => 999 });
  service.execute(67005, [1101, 1102, 1103, 1104, 1105, 1106, 1107, 1108]);
  const targetBefore = resource(store, 23300504);
  const progress = service.execute(67004, [501, 0], { clientRequest: true });
  assert.deepEqual(Buffer.from(decodedInfo(progress.data).progress_award, 'base64'), Buffer.from([0x40]));
  assert.equal(progress.value.score, 40);
  assert.equal(resource(store, 23300504), targetBefore + 60n);
  assert.throws(() => service.execute(67004, [501]), error => error.code === 310);

  const allTasks = service.execute(67005, undefined);
  assert.ok(allTasks.value.ids.length > 0);
  assert.equal(allTasks.value.ids.includes(1101), false);
});

test('explicit multi-id rejection is atomic', t => {
  const { store, service } = setup(t, { progressForTask: () => 999 });
  service.execute(67005, [1101]);
  const before = resource(store, 201500);
  assert.throws(() => service.execute(67005, [1102, 1101]), error => error.code === 310);
  assert.equal(resource(store, 201500), before);
  assert.equal(claimCount(store), 1);
});

test('an inactive period rejects without granting rewards', t => {
  const { store, service } = setup(t, { progressForTask: () => 999, now: Date.UTC(2026, 10, 10) });
  const before = resource(store, 201500);
  assert.throws(() => service.execute(67005, [1101]), error => error.code === 5);
  assert.equal(resource(store, 201500), before);
  const inactive = codec.unpack('pb_first_week_goal', service.loginPayload());
  assert.equal(Buffer.from(inactive.task_award ?? '', 'base64').length, 0);
  assert.equal(claimCount(store), 0);
});

test('response encoding and SQLite failures roll back reward and claim writes', t => {
  let failEncoding = true;
  const badCodec = {
    ...codec,
    pack(name, value) {
      if (failEncoding && name === 'pb_first_week_goal_back') throw new Error('forced encoding failure');
      return codec.pack(name, value);
    }
  };
  const first = setup(t, { codec: badCodec, progressForTask: () => 999 });
  const before = resource(first.store, 201500);
  assert.throws(() => first.service.execute(67005, [1101]), /forced encoding failure/);
  assert.equal(resource(first.store, 201500), before);
  assert.equal(claimCount(first.store), 0);
  failEncoding = false;

  first.store.inspect(db => db.exec(`CREATE TRIGGER fail_first_week_claim BEFORE INSERT ON first_week_goal_claims
    BEGIN SELECT RAISE(ABORT, 'forced sqlite failure'); END;`));
  assert.throws(() => first.service.execute(67005, [1101]), /forced sqlite failure/);
  assert.equal(resource(first.store, 201500), before);
  assert.equal(claimCount(first.store), 0);
});

test('arena contest task 1306 and reverse swap-arena task 1307 evaluate real state instead of throwing unimplemented', t => {
  const { store, service } = setup(t);
  const roleId = store.state().roleId;
  setStatistic(store, 999);
  // Before signing up for ArenaContest or ranking in SwapArena, both are cleanly incomplete (not unimplemented).
  assert.throws(() => service.execute(67005, [1306]), error => error.code === 5 && /is not complete/.test(error.message));
  assert.throws(() => service.execute(67005, [1307]), error => error.code === 5 && /is not complete/.test(error.message));
  assert.equal(claimCount(store), 0);

  // Seed authoritative SQLite state for arena_contest_state (pf=177) and swap_arena_state (pf=147, reverse).
  store.inspect(db => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS arena_contest_state (role_id INTEGER PRIMARY KEY, sign_up_num INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS swap_arena_state (role_id INTEGER PRIMARY KEY, history_rank INTEGER NOT NULL);
    `);
    db.prepare('INSERT OR REPLACE INTO arena_contest_state (role_id, sign_up_num) VALUES (?, 1)').run(roleId);
    db.prepare('INSERT OR REPLACE INTO swap_arena_state (role_id, history_rank) VALUES (?, 1500)').run(roleId);
  });
  const claimed = service.execute(67005, [1306, 1307]);
  assert.deepEqual(claimed.value.ids, [1306, 1307]);
  assert.equal(claimCount(store), 2);
});

test('T3: 14-day guide (version 2 / 46002) day 2 tasks 2206 (GrowthRoad pf=254) and 2205 (SoulTrial pf=252) claim via real db and module 141', t => {
  // Day 9 of server = day 2 of 14-day guide (46002 starts on server day 8).
  const day9Now = Date.parse('2026-11-01T12:00:00+08:00');
  const { store, service } = setup(t, { now: day9Now });
  const roleId = store.state().roleId;
  const wire = { clientRequest: true };

  // Without GrowthRoad points or SoulTrial clears, 2206 and 2205 reject cleanly as incomplete (not unimplemented).
  assert.throws(() => service.execute(67005, [202, 2206], wire), error => error.code === 5 && /is not complete/.test(error.message));
  assert.throws(() => service.execute(67005, [202, 2205], wire), error => error.code === 5 && /is not complete/.test(error.message));

  // Seed GrowthRoad version 1 progress_value=670 (target 450) and SoulTrial module 141 with 12 total passes (target 10).
  store.inspect(db => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS growth_road_state (
        role_id INTEGER PRIMARY KEY, road_version INTEGER NOT NULL,
        progress_value INTEGER NOT NULL DEFAULT 0, rev_overdue INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
      );
    `);
    db.prepare("INSERT OR REPLACE INTO growth_road_state VALUES (?, 1, 670, 0, '2026-11-01T04:00:00.000Z')").run(roleId);
  });
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(141, {
      value: [serializedBinary(codec.pack('pb_soul_trial_role', {
        camps: [{ camp: 1, pass_tid: 10007 }, { camp: 2, pass_tid: 20005 }],
        left_times: 0, stamp: 0, day_fight_times: 0
      }))],
      improper: false
    });
    model.state.modules.value = [...modules];
  });

  const c2206 = service.execute(67005, [202, 2206], wire);
  assert.deepEqual(c2206.value.ids, [2206]);
  assert.equal(c2206.value.version, 2);
  const c2205 = service.execute(67005, [202, 2205], wire);
  assert.deepEqual(c2205.value.ids, [2205]);
  assert.equal(claimCount(store), 2);
});

test('client reward pairs validate the configured day, future day and reward selection', t => {
  const { store, service } = setup(t);
  const wire = { clientRequest: true };
  assert.throws(() => service.execute(67005, [501, 1201], wire), error => error.code === 1);
  assert.throws(() => service.execute(67005, [201, 2101], wire), error => error.code === 1);
  assert.throws(() => service.execute(67005, [504, 1401], wire), error => error.code === 5 && /locked/.test(error.message));
  assert.throws(() => service.execute(67005, [501, 1151], wire), error => error.code === 5 && /settlement/.test(error.message));
  assert.throws(() => service.execute(67004, [501, 1], wire), error => error.code === 1);
  assert.equal(claimCount(store), 0);
  const claimed = service.execute(67005, [501, 1101], wire);
  assert.deepEqual(claimed.value.ids, [1101]);
  assert.equal(claimed.value.score, 5);
});
