import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameCodec, E, binary, encodeEtf, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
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
