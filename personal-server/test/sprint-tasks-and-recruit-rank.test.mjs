import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameCodec, E, binary, encodeEtf, decodeEtf, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { createSprintService } from '../game/sprint-service.mjs';
import { createRankService } from '../game/rank-service.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const NOW = Date.UTC(2026, 11, 6, 10, 35, 0);

async function seedSprintActivity(fixture, actId) {
  const sprintTaskData = codec.pack('pb_sprint_task_data', {
    rank_task_list: [{ type_tid: actId, receive_data: '', day_tasks: [], day_scores: [], refresh_day: 0 }]
  });
  const etf = await encodeEtf(new E.OtpErlangList([binary(Buffer.alloc(0)), binary(sprintTaskData)], false));
  fixture.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const actLogin = {
      act_parallel_list: [{
        group_id: 1,
        states_data: [{ act_id: actId, cur_state_id: 50, stage_time_list: [] }],
        module_login_data: etf.toString('base64')
      }],
      act_pause_list: []
    };
    modules.set(92, serializedBinary(codec.pack('pb_act_login', actLogin)));
    model.state.modules.value = [...modules];
  });
}

function seedHundredDraw(fixture, actId, cumulative) {
  fixture.store.transaction((model, db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS hundred_draw_act_state (
      role_id INTEGER NOT NULL,
      act_id INTEGER NOT NULL,
      cumulative_draw_times TEXT NOT NULL DEFAULT '0',
      PRIMARY KEY(role_id, act_id)
    )`);
    db.prepare(`INSERT INTO hundred_draw_act_state(role_id, act_id, cumulative_draw_times) VALUES(?,?,?)
      ON CONFLICT(role_id, act_id) DO UPDATE SET cumulative_draw_times=excluded.cumulative_draw_times`)
      .run(model.state.roleId, actId, String(cumulative));
  });
}

function seedDrawStats(fixture, entries) {
  const roleStats = [...tables.CountStatistics.values()].filter(row => !row.custom_login && Number(row.type) === 0);
  const slot = roleStats.findIndex(row => Number(row.tid) === 1);
  assert.ok(slot >= 0);
  fixture.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const mod21 = modules.get(21) ?? { value: [] };
    const list = Array.isArray(mod21.value) ? [...mod21.value] : [];
    while (list.length <= slot + 1) list.push(serializedBinary(Buffer.alloc(0)));
    list[slot + 1] = serializedBinary(codec.pack('pb_count_statics_data', {
      list: entries.map(([id, total]) => ({ id: String(id), total: String(total), count_list: [String(total)], mod_day: 20793 }))
    }));
    modules.set(21, { ...mod21, value: list });
    model.state.modules.value = [...modules];
  });
}

test('SprintRankTask 53036 (101003 / progress_fun 469) checks hundred_draw_act_state 1102002 and commits reward', async t => {
  const fixture = createGameFixture(t, codec, { seed: { freshAccount: true } });
  await seedSprintActivity(fixture, 180015);
  const sprint = createSprintService({ store: fixture.store, codec, tables, now: () => NOW });

  seedHundredDraw(fixture, 1102002, 49);
  await assert.rejects(() => sprint.execute({ act_id: 180015, task_tid_list: [53036] }), err => err.code === 311);

  seedHundredDraw(fixture, 1102002, 1385);
  const res = await sprint.execute({ act_id: 180015, task_tid_list: [53036] });
  assert.equal(res.value.task_data.type_tid, 180015);
  assert.ok(res.value.res.changes.length >= 2);

  await assert.rejects(() => sprint.execute({ act_id: 180015, task_tid_list: [53036] }), err => err.code === 310);
});

test('SprintRankTask 49001 (Warrior Sprint 12014 / progress_fun 12) reads peak_tower_state max_layer instead of role.level', async t => {
  const fixture = createGameFixture(t, codec, { seed: { freshAccount: true } });
  await seedSprintActivity(fixture, 12014);
  const sprint = createSprintService({ store: fixture.store, codec, tables, now: () => NOW });

  // Role Lv.25 with Peak Tower layer 43 (< 60) must be rejected with 311.
  fixture.store.transaction((model, db) => {
    model.role.level = 25;
    db.exec(`CREATE TABLE IF NOT EXISTS peak_tower_state (
      role_id INTEGER PRIMARY KEY, layer INTEGER NOT NULL DEFAULT 0, max_layer INTEGER NOT NULL DEFAULT 0
    )`);
    db.prepare('INSERT OR REPLACE INTO peak_tower_state(role_id, layer, max_layer) VALUES (?, ?, ?)').run(model.state.roleId, 43, 43);
  });
  await assert.rejects(() => sprint.execute({ act_id: 12014, task_tid_list: [49001] }), err => err.code === 311);

  // Reaching Peak Tower layer 60 (>= 60) must succeed even at Role Lv.25, return activity 12014, and set bit (49001 % 1000 = 1 -> 0x40).
  fixture.store.transaction((model, db) => {
    db.prepare('UPDATE peak_tower_state SET layer = 60, max_layer = 60 WHERE role_id = ?').run(model.state.roleId);
  });
  const res = await sprint.execute({ act_id: 12014, task_tid_list: [49001] });
  assert.equal(res.value.task_data.type_tid, 12014);
  const bits = Buffer.from(res.value.task_data.receive_data, 'base64');
  assert.deepEqual(bits, Buffer.from([0x40]));
});

test('all parallel sprint groups restore shared client taskData from claims', async t => {
  const fixture = createGameFixture(t, codec, { seed: { freshAccount: true } });
  await seedSprintActivity(fixture, 180015);
  fixture.store.transaction((model, db) => {
    const insert = db.prepare('INSERT INTO activity_claims VALUES (?,?,?,?,?)');
    for (const tid of [53001, 53007, 53008]) {
      insert.run(model.state.roleId, 180015, tid, 'once', new Date(NOW).toISOString());
    }
  });
  const sprint = createSprintService({ store: fixture.store, codec, tables, now: () => NOW });
  const act = codec.unpack('pb_act_login', rawBinary(new Map(fixture.store.state().modules.value).get(92)));
  const legacy = codec.pack('pb_sprint_task_data', {
    rank_task_list: [{ type_tid: 49, receive_data: 'gA==', day_tasks: [{ day_index: 7 }] }]
  });
  const bytes = await encodeEtf(new E.OtpErlangList([binary(Buffer.alloc(0)), binary(legacy)], false));
  act.act_parallel_list.push({ states_data: [{ act_id: 12014 }], module_login_data: bytes.toString('base64') });
  fixture.store.transaction((model, db) => {
    db.prepare('INSERT INTO activity_claims VALUES (?,?,?,?,?)').run(model.state.roleId, 12014, 49001, 'once', new Date(NOW).toISOString());
  });
  sprint.synchronizeLogin(act);
  const snapshot = structuredClone(act);
  sprint.synchronizeLogin(act);
  assert.deepEqual(act, snapshot);
  for (const group of act.act_parallel_list) {
    const tuple = await decodeEtf(Buffer.from(group.module_login_data, 'base64'));
    const tasks = codec.unpack('pb_sprint_task_data', Buffer.from(tuple.value[1].value));
    const rows = tasks.rank_task_list;
    assert.equal(rows.length, 2);
    const recruit = rows.find(r => r.type_tid === 180015);
    assert.deepEqual(Buffer.from(recruit.receive_data, 'base64'), Buffer.from([0x41, 0x80]));
    const warrior = rows.find(r => r.type_tid === 12014);
    assert.equal(warrior.receive_data, 'QA==');
    assert.equal(warrior.day_tasks[0].day_index, 7);
  }
});

test('all SprintRankTask non-statistic progress_fun values are handled without code 5 handler gaps', async t => {
  const fixture = createGameFixture(t, codec, { seed: { freshAccount: true } });
  const seen = new Set();
  for (const row of tables.SprintRankTask.values()) {
    const tt = tables.TaskType.get(row.task_type);
    if (!tt || tt.progress_type === 2 || seen.has(tt.progress_fun)) continue;
    seen.add(tt.progress_fun);
    const sprintCfg = tables.SprintType.get(row.type);
    if (!sprintCfg?.activity) continue;
    await seedSprintActivity(fixture, sprintCfg.activity);
    const sprint = createSprintService({ store: fixture.store, codec, tables, now: () => NOW });
    try {
      await sprint.execute({ act_id: sprintCfg.activity, task_tid_list: [row.tid] });
    } catch (err) {
      assert.notEqual(err.message, 'Task progress needs an additional gameplay handler',
        `progress_fun ${tt.progress_fun} (task_type ${row.task_type}, tid ${row.tid}) still unhandled`);
    }
  }
  assert.ok(seen.has(469));
  assert.ok(seen.has(428));
  assert.ok(seen.has(438));
  assert.ok(seen.has(445));
  assert.ok(seen.has(467));
  assert.ok(seen.has(468));
});

test('rank_id 269 aggregates recruit sprint score by SprintUseItemAddScore weights including hundred_draw_act_state', t => {
  const fixture = createGameFixture(t, codec, { seed: { freshAccount: true } });
  const ranks = createRankService({ store: fixture.store, codec, gameTables: tables, now: () => NOW });

  // Below min_valid_score (1500): 111*1 + 80*2 = 271 -> self_rank 0, self_value 271
  seedDrawStats(fixture, [[1, 111], [2, 80]]);
  const low = codec.unpack('rank_to_client', ranks.execute(2000, [269, 1]).data);
  assert.equal(Number(low.self_rank ?? 0), 0);
  assert.equal(low.self_value, '271');
  assert.equal((low.rank_list ?? []).length, 0);

  // With 1385 limited beyond draws (835802 -> +8/draw): 271 + 1385*8 = 11351 >= 1500 -> rank 1
  seedHundredDraw(fixture, 1102002, 1385);
  const high = codec.unpack('rank_to_client', ranks.execute(2000, [269, 1]).data);
  assert.equal(high.self_rank, 1);
  assert.equal(high.self_value, '11351');
  assert.equal(high.rank_list.length, 1);
});
