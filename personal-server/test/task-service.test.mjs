import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameCodec, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { createTaskService, currentTaskProgress } from '../game/task-service.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';

const codec = createGameCodec(), tables = readGameTables();
const fixedNow = 1793300000000;
// Module 90 carries the four common-task groups first; the linear group follows them.
const LINEAR_SLOT = 4;

function setMission(store, missionId) {
  store.transaction(model => {
    const module = new Map(model.state.modules.value).get(8);
    const mission = codec.unpack('pb_mission', rawBinary(module.value[0]));
    mission.mission_id = String(missionId);
    module.value[0] = serializedBinary(codec.pack('pb_mission', mission));
    const modules = new Map(model.state.modules.value);
    modules.set(8, module);
    model.state.modules.value = [...modules];
  });
}

function setup(t) {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-task-' });
  let store = fixture.store;
  let service = createTaskService({ store, codec, tables, now: () => fixedNow });
  return {
    get store() { return store; },
    get service() { return service; },
    reopen() {
      store = fixture.open();
      service = createTaskService({ store, codec, tables, now: () => fixedNow });
    }
  };
}

function taskModule(store) {
  const raw = new Map(store.state().modules.value).get(90).value[LINEAR_SLOT];
  return codec.unpack('pb_linear_task_data', rawBinary(raw));
}

function setLinearTask(store, task) {
  store.transaction(model => {
    const module = new Map(model.state.modules.value).get(90);
    const value = codec.unpack('pb_linear_task_data', rawBinary(module.value[LINEAR_SLOT]));
    value.task_list = [task];
    module.value[LINEAR_SLOT] = serializedBinary(codec.pack('pb_linear_task_data', value));
    const modules = new Map(model.state.modules.value);
    modules.set(90, module);
    model.state.modules.value = [...modules];
  });
}

function setLegacyLinearCommonSlot(store, task) {
  store.transaction(model => {
    const module = new Map(model.state.modules.value).get(90);
    module.value[0] = serializedBinary(codec.pack('pb_linear_task_data', { task_list: [task] }));
    const modules = new Map(model.state.modules.value);
    modules.set(90, module);
    model.state.modules.value = [...modules];
  });
}

function addLinearClaims(store, ids) {
  const roleId = store.read().state.roleId;
  store.inspect(db => {
    for (const id of ids) {
      db.prepare('INSERT INTO reward_claims VALUES (?,?,?,?)')
        .run(roleId, 'linear_task', String(id), new Date(fixedNow).toISOString());
    }
  });
}

function setDestiny(store, value, moduleId = 107) {
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(moduleId, serializedBinary(codec.pack('pb_destiny_data', value)));
    model.state.modules.value = [...modules];
  });
}

function setDestinyBytes(store, bytes, moduleId = 107) {
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(moduleId, serializedBinary(bytes));
    model.state.modules.value = [...modules];
  });
}

function removeModule(store, moduleId) {
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.delete(moduleId);
    model.state.modules.value = [...modules];
  });
}

const destinyModule = store => codec.unpack('pb_destiny_data', rawBinary(new Map(store.state().modules.value).get(107)));

const claimCount = store => store.inspect(db => db.prepare("SELECT COUNT(*) AS n FROM reward_claims WHERE claim_type='linear_task'").get().n);

const destinyTasks = [
  [10004, 2, 201500, 2000],
  [10020, 3, 2002, 2],
  [10030, 4, 101500, 20],
  [10041, 5, 201500, 1000],
  [10055, 6, 101500, 20],
  [10069, 7, 157002, 100]
];

for (const [taskId, targetStage, rewardTid, rewardCount] of destinyTasks) {
  test(`claims linear task ${taskId} at destiny stage ${targetStage}`, t => {
    const env = setup(t), config = tables.LinearTask.get(taskId);
    const typeConfig = tables.TaskType.get(config.task_type);
    assert.equal(typeConfig.progress_type, 1);
    assert.equal(typeConfig.progress_fun, 155);
    assert.equal(config.target_count, targetStage);
    assert.deepEqual(config.award, [[rewardTid, rewardCount]]);

    setDestiny(env.store, { cur_stage: targetStage - 1, slot_state: Buffer.alloc(13) });
    const before = env.store.state();
    assert.throws(
      () => env.service.execute(9010, taskId),
      error => error.code === 5 && error.message === 'Linear task is not complete'
    );
    assert.deepEqual(env.store.state(), before);
    assert.equal(claimCount(env.store), 0);

    setDestiny(env.store, { cur_stage: targetStage, slot_state: Buffer.alloc(13) });
    const resourceBefore = BigInt(env.store.read().resources.get(String(rewardTid))?.num ?? 0);
    const result = env.service.execute(9010, taskId);
    const response = codec.unpack('pb_linear_task_receive_back', result.data);
    assert.deepEqual(response.task, { type: 1, receive_tid: taskId });
    assert.deepEqual(
      response.res_change.changes.map(change => [change.tid, change.diff_num]),
      [[String(rewardTid), String(rewardCount)]]
    );
    assert.equal(BigInt(env.store.read().resources.get(String(rewardTid)).num), resourceBefore + BigInt(rewardCount));
    assert.deepEqual(taskModule(env.store).task_list, [{ type: 1, receive_tid: taskId }]);
    assert.equal(destinyModule(env.store).cur_stage, targetStage);
    assert.equal(claimCount(env.store), 1);
  });
}

test('reads the authoritative destiny stage from module 107 instead of legacy module 100', t => {
  const current = setup(t);
  setDestiny(current.store, { cur_stage: 7, slot_state: Buffer.alloc(13) }, 100);
  setDestiny(current.store, { cur_stage: 2, slot_state: Buffer.alloc(13) });
  current.service.execute(9010, 10004);
  assert.equal(claimCount(current.store), 1);

  const stale = setup(t);
  setDestiny(stale.store, { cur_stage: 7, slot_state: Buffer.alloc(13) }, 100);
  setDestiny(stale.store, { cur_stage: 1, slot_state: Buffer.alloc(13) });
  const before = stale.store.state();
  assert.throws(() => stale.service.execute(9010, 10069), error => error.code === 5);
  assert.deepEqual(stale.store.state(), before);
  assert.equal(claimCount(stale.store), 0);
});

test('rejects missing, corrupt or invalid destiny stage state without changing the claim', t => {
  const env = setup(t);
  removeModule(env.store, 107);
  let before = env.store.state();
  assert.throws(
    () => env.service.execute(9010, 10004),
    error => error.code === 5 && error.message === 'Destiny login module is missing'
  );
  assert.deepEqual(env.store.state(), before);

  setDestinyBytes(env.store, Buffer.from([0xff]));
  before = env.store.state();
  assert.throws(
    () => env.service.execute(9010, 10004),
    error => error.code === 5 && error.message === 'Destiny login module is invalid'
  );
  assert.deepEqual(env.store.state(), before);

  setDestiny(env.store, { slot_state: Buffer.alloc(13) });
  before = env.store.state();
  assert.throws(
    () => env.service.execute(9010, 10004),
    error => error.code === 5 && error.message === 'Destiny login module is invalid'
  );
  assert.deepEqual(env.store.state(), before);

  env.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(107, { malformed: true });
    model.state.modules.value = [...modules];
  });
  before = env.store.state();
  assert.throws(
    () => env.service.execute(9010, 10004),
    error => error.code === 5 && error.message === 'Destiny login module is invalid'
  );
  assert.deepEqual(env.store.state(), before);
  assert.equal(claimCount(env.store), 0);
});

test('keeps unsupported direct progress functions explicitly rejected', t => {
  const env = setup(t), customTables = {
    ...tables,
    TaskType: new Map(tables.TaskType),
    LinearTask: new Map(tables.LinearTask)
  };
  customTables.TaskType.set(5902, { ...tables.TaskType.get(5901), tid: 5902, progress_fun: 999 });
  customTables.LinearTask.set(109999, { ...tables.LinearTask.get(10004), tid: 109999, task_type: 5902 });
  const custom = createTaskService({ store: env.store, codec, tables: customTables, now: () => fixedNow });
  setDestiny(env.store, { cur_stage: 7, slot_state: Buffer.alloc(13) });
  const before = env.store.state();
  assert.throws(
    () => custom.execute(9010, 109999),
    error => error.code === 5 && error.message === 'Linear task progress is not implemented'
  );
  assert.deepEqual(env.store.state(), before);
  assert.equal(claimCount(env.store), 0);
});

test('rolls back destiny task claims on encoding or SQLite failure', t => {
  const env = setup(t);
  setDestiny(env.store, { cur_stage: 2, slot_state: Buffer.alloc(13) });
  const before = env.store.state();
  const brokenCodec = {
    ...codec,
    pack(name, value) {
      if (name === 'pb_linear_task_receive_back') throw new Error('encode fail');
      return codec.pack(name, value);
    }
  };
  const broken = createTaskService({ store: env.store, codec: brokenCodec, tables, now: () => fixedNow });
  assert.throws(() => broken.execute(9010, 10004), /encode fail/);
  assert.deepEqual(env.store.state(), before);
  assert.equal(claimCount(env.store), 0);

  env.store.inspect(db => db.exec("CREATE TRIGGER reject_destiny_task BEFORE INSERT ON reward_claims WHEN NEW.claim_type='linear_task' BEGIN SELECT RAISE(ABORT, 'deny destiny task'); END"));
  assert.throws(() => env.service.execute(9010, 10004), /deny destiny task/);
  assert.deepEqual(env.store.state(), before);
  assert.equal(claimCount(env.store), 0);
});

test('claims a completed main linear task into the backpack and persists its high-water mark', t => {
  const env = setup(t);
  setMission(env.store, 30204);
  const before = BigInt(env.store.read().resources.get('101500')?.num ?? 0);

  const result = env.service.execute(9010, 10001);
  const response = codec.unpack('pb_linear_task_receive_back', result.data);
  assert.deepEqual(response.task, { type: 1, receive_tid: 10001 });
  assert.deepEqual(response.res_change.changes.map(change => ({ tid: change.tid, diff_num: change.diff_num })), [
    { tid: '101500', diff_num: '50' }
  ]);
  assert.equal(BigInt(env.store.read().resources.get('101500').num), before + 50n);
  assert.deepEqual(taskModule(env.store).task_list, [{ type: 1, receive_tid: 10001 }]);
  assert.equal(claimCount(env.store), 1);

  env.reopen();
  assert.deepEqual(taskModule(env.store).task_list, [{ type: 1, receive_tid: 10001 }]);
  assert.equal(BigInt(env.store.read().resources.get('101500').num), before + 50n);
  const replay = env.service.execute(9010, 10001);
  assert.equal(codec.unpack('pb_linear_task_receive_back', replay.data).res_change.changes.length, 0);
  assert.equal(BigInt(env.store.read().resources.get('101500').num), before + 50n);
  assert.equal(claimCount(env.store), 1);
});

test('repairs the legacy module 90 slot layout and replays the 4-3 reward as a no-op success', t => {
  const env = setup(t);
  setMission(env.store, 40204);
  setLinearTask(env.store, { type: 1, receive_tid: 10004, snapshot_val: 0 });
  setLegacyLinearCommonSlot(env.store, { type: 1, receive_tid: 10002, snapshot_val: 0 });
  addLinearClaims(env.store, [10001, 10002, 10003, 10004]);

  const repaired = env.service.ensureLoginState();
  assert.deepEqual(repaired.repairedCommonSlots, [1201]);
  assert.equal(repaired.linearReceiveTid, 10004);
  assert.equal(repaired.linearRepaired, false);
  const module = new Map(env.store.state().modules.value).get(90);
  const common = codec.unpack('pb_common_task', rawBinary(module.value[0]));
  assert.equal(Buffer.from(common.receive_list ?? '', 'base64').length, 0);
  assert.deepEqual(taskModule(env.store).task_list, [{ type: 1, receive_tid: 10004 }]);

  const rewardBefore = String(env.store.read().resources.get('157002')?.num ?? 0);
  const result = env.service.execute(9010, 10003);
  const response = codec.unpack('pb_linear_task_receive_back', result.data);
  assert.deepEqual(response.task, { type: 1, receive_tid: 10004 });
  assert.equal(response.res_change.changes.length, 0);
  assert.equal(String(env.store.read().resources.get('157002')?.num ?? 0), rewardBefore);
  assert.equal(claimCount(env.store), 4);
  assert.deepEqual(taskModule(env.store).task_list, [{ type: 1, receive_tid: 10004 }]);

  env.reopen();
  assert.equal(env.service.ensureLoginState().changed, false);
  const replay = env.service.execute(9010, 10003);
  assert.deepEqual(codec.unpack('pb_linear_task_receive_back', replay.data).task, { type: 1, receive_tid: 10004 });
  assert.equal(claimCount(env.store), 4);
});

test('rejects unfinished or unknown linear tasks without changing career state', t => {
  const env = setup(t);
  setMission(env.store, 30203);
  const before = env.store.state();
  assert.throws(() => env.service.execute(9010, 10001), error => error.code === 5);
  assert.throws(() => env.service.execute(9010, 999999), error => error.code === 1);
  assert.deepEqual(env.store.state(), before);
  assert.equal(claimCount(env.store), 0);
});

test('acknowledges a task already marked received in legacy login data without rewarding it again', t => {
  const env = setup(t);
  setMission(env.store, 30204);
  setLinearTask(env.store, { type: 1, receive_tid: 10001, snapshot_val: '30204' });
  const resourceBefore = BigInt(env.store.read().resources.get('101500')?.num ?? 0);

  const result = env.service.execute(9010, 10001);
  const response = codec.unpack('pb_linear_task_receive_back', result.data);
  assert.deepEqual(response.task, { type: 1, receive_tid: 10001 });
  assert.equal(response.res_change.changes.length, 0);
  assert.deepEqual(taskModule(env.store).task_list, [{ type: 1, receive_tid: 10001 }]);
  assert.equal(BigInt(env.store.read().resources.get('101500')?.num ?? 0), resourceBefore);
  assert.equal(claimCount(env.store), 1);
});

test('acknowledges a request behind the legacy linear-task high-water mark', t => {
  const env = setup(t);
  setMission(env.store, 40210);
  setLinearTask(env.store, { type: 1, receive_tid: 10020, snapshot_val: 0 });
  const resourceBefore = BigInt(env.store.read().resources.get('101500')?.num ?? 0);

  const result = env.service.execute(9010, 10001);
  const response = codec.unpack('pb_linear_task_receive_back', result.data);
  assert.deepEqual(response.task, { type: 1, receive_tid: 10020 });
  assert.equal(response.res_change.changes.length, 0);
  assert.deepEqual(taskModule(env.store).task_list, [{ type: 1, receive_tid: 10020 }]);
  assert.equal(BigInt(env.store.read().resources.get('101500')?.num ?? 0), resourceBefore);
  assert.equal(claimCount(env.store), 1);
});

test('claiming a mission task leaves no baseline for the stamina task', t => {
  const env = setup(t);
  setMission(env.store, 40210);
  env.service.execute(9010, 10001);

  const stamina = tables.LinearTask.get(10183);
  assert.equal(stamina.task_type, 1002);
  assert.equal(stamina.need_active, true);
  assert.equal(stamina.target_count, 10);

  const task = taskModule(env.store).task_list.find(row => Number(row.type) === Number(stamina.type));
  assert.equal(Number(task.snapshot_val ?? 0), 0);

  const stat = new Map(env.store.state().modules.value).get(21).value
    .map(slot => rawBinary(slot))
    .filter(bytes => bytes.length)
    .map(bytes => codec.unpack('pb_count_statics_data', bytes).list)
    .flat()
    .find(row => row.id === '10001290000');
  assert.equal(stat.total, '40');
  assert.equal(Number(stat.total) - Number(task.snapshot_val ?? 0), 40);
});

test('claims a completed stamina task from its configured statistic group', t => {
  const env = setup(t);
  const stamina = tables.LinearTask.get(10002);
  assert.equal(stamina.task_type, 8301);
  assert.equal(stamina.target_count, 10);

  const before = BigInt(env.store.read().resources.get('101800').num);
  const result = env.service.execute(9010, 10002);
  const response = codec.unpack('pb_linear_task_receive_back', result.data);
  assert.equal(response.task.type, 1);
  assert.equal(response.task.receive_tid, 10002);
  assert.equal(response.res_change.changes.find(change => change.tid === '101800').diff_num, '1000');
  assert.equal(BigInt(env.store.read().resources.get('101800').num), before + 1000n);
  assert.equal(taskModule(env.store).task_list.find(task => task.type === 1).receive_tid, 10002);
  assert.equal(claimCount(env.store), 1);
  const replay = env.service.execute(9010, 10002);
  const replayResponse = codec.unpack('pb_linear_task_receive_back', replay.data);
  assert.equal(replayResponse.task.receive_tid, 10002);
  assert.equal(replayResponse.res_change.changes.length, 0);
  assert.equal(BigInt(env.store.read().resources.get('101800').num), before + 1000n);
  assert.equal(claimCount(env.store), 1);
});

test('reports insufficient progress for another role statistic task', t => {
  const env = setup(t);
  const otherStaminaTask = tables.LinearTask.get(10183);
  assert.equal(otherStaminaTask.task_type, 1002);
  assert.equal(otherStaminaTask.target_count, 10);

  assert.throws(
    () => env.service.execute(9010, 10183),
    error => error.code === 5 && error.message === 'Linear task is not complete'
  );
  assert.equal(claimCount(env.store), 0);
});

test('v5 migration clears stale linear-task progress baselines', t => {
  const env = setup(t);
  setLinearTask(env.store, { type: 1, receive_tid: 10001, snapshot_val: '40210' });
  env.store.inspect(db => {
    db.exec("DELETE FROM migrations WHERE name='linear-task-snapshot-v5'; PRAGMA user_version=4;");
  });

  env.reopen();

  assert.deepEqual(taskModule(env.store).task_list, [{ type: 1, receive_tid: 10001 }]);
  assert.equal(env.store.inspect(db => db.prepare('PRAGMA user_version').get().user_version), 20);
});

test('rolls back the claim marker and reward on encoding or SQLite failure', t => {
  const env = setup(t);
  setMission(env.store, 30204);
  const before = env.store.state();
  const brokenCodec = {
    ...codec,
    pack(name, value) {
      if (name === 'pb_linear_task_receive_back') throw new Error('encode fail');
      return codec.pack(name, value);
    }
  };
  const broken = createTaskService({ store: env.store, codec: brokenCodec, tables, now: () => fixedNow });
  assert.throws(() => broken.execute(9010, 10001), /encode fail/);
  assert.deepEqual(env.store.state(), before);
  assert.equal(claimCount(env.store), 0);

  env.store.inspect(db => db.exec("CREATE TRIGGER reject_linear_task BEFORE INSERT ON reward_claims WHEN NEW.claim_type='linear_task' BEGIN SELECT RAISE(ABORT, 'deny linear task'); END"));
  assert.throws(() => env.service.execute(9010, 10001), /deny linear task/);
  assert.deepEqual(env.store.state(), before);
  assert.equal(claimCount(env.store), 0);
});

test('all 536 LinearTask, DailyTask, WeeklyTask and MainTask rows evaluate without unimplemented progress errors', t => {
  const env = setup(t);
  env.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(107, serializedBinary(codec.pack('pb_destiny_data', { cur_stage: 1, slot_state: Buffer.alloc(0) })));
    model.state.modules.value = [...modules];
  });
  const model = env.store.read();
  env.store.inspect(db => {
    for (const [label, map] of [
      ['LinearTask', tables.LinearTask],
      ['DailyTask', tables.DailyTask],
      ['WeeklyTask', tables.WeeklyTask],
      ['MainTask', tables.MainTask]
    ]) {
      for (const row of map.values()) {
        const progress = currentTaskProgress(
          model,
          { ...row, task_type: row.task_type ?? row.type },
          codec,
          tables,
          db
        );
        assert.equal(Number.isSafeInteger(progress) && progress >= 0, true, `${label} ${row.tid} (type ${row.task_type ?? row.type})`);
      }
    }
  });
});

test('claims linear task 10018 (chapter 5 award, task_type=1204, pf=437) only after normal chapter award is claimed', t => {
  const env = setup(t);
  assert.throws(
    () => env.service.execute(9010, 10018),
    error => error.code === 5 && error.message === 'Linear task is not complete'
  );
  // Advance past chapter 6 so common task 12020003 (chapter 6 award) can be claimed via 9005.
  setMission(env.store, 70201);
  env.service.execute(9005, 12020003);

  const result = env.service.execute(9010, 10018);
  assert.equal(result.value.task.receive_tid, 10018);
  assert.ok(result.value.res_change.changes.length > 0);
  env.reopen();
  assert.equal(taskModule(env.store).task_list.find(entry => entry.type === 1)?.receive_tid, 10018);
});

test('evaluates MethodTable DynamicArgs 152/153 hero cells, 154 figure rank, and 1803 daily login accurately', t => {
  const env = setup(t);
  env.store.transaction(model => {
    model.role.figure_simple_info = { ...(model.role.figure_simple_info ?? {}), rank: 3 };
    model.heroInfo.cell_list = [
      { index: 1, level: 20, break_level: 2 },
      { index: 2, level: 15, break_level: 1 },
      { index: 3, level: 10, break_level: 1 },
      { index: 4, level: 5, break_level: 0 }
    ];
  });
  const model = env.store.read();
  assert.equal(currentTaskProgress(model, { task_type: 5801, task_param: 10 }, codec, tables), 3);
  assert.equal(currentTaskProgress(model, { task_type: 5802, task_param: 1 }, codec, tables), 3);
  assert.equal(currentTaskProgress(model, { task_type: 1807, task_param: 0 }, codec, tables), 3);
  assert.equal(currentTaskProgress(model, { task_type: 1803, task_param: 0 }, codec, tables), 1);
});

test('T3: all FirstWeekGoal, GrowthTarget, and GrowthRoad task rows evaluate without unimplemented errors and cover pf 147..366', async t => {
  const { readFirstWeekGoalTables } = await import('../config/first-week-goal-tables.mjs');
  const { readGrowthTargetTables } = await import('../config/growth-target-tables.mjs');
  const { readGrowthRoadTables } = await import('../config/growth-road-tables.mjs');
  const env = setup(t);
  env.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(107, serializedBinary(codec.pack('pb_destiny_data', { cur_stage: 2, slot_state: Buffer.alloc(0) })));
    modules.set(140, { value: [serializedBinary(codec.pack('pb_elite_mission', { mission_id: 10201 }))], improper: false });
    modules.set(141, { value: [serializedBinary(codec.pack('pb_soul_trial_role', { camps: [{ camp: 1, pass_tid: 10012 }] }))], improper: false });
    modules.set(157, { value: [serializedBinary(codec.pack('pb_magic_circle_role', { magic_circle: [{ id: 1, level: 12 }] }))], improper: false });
    modules.set(158, { value: [serializedBinary(codec.pack('pb_pet_develop_data', { pets: [{ tid: '1', quality: 40 }, { tid: '2', quality: 20 }] }))], improper: false });
    modules.set(518, { value: [serializedBinary(codec.pack('pb_fantasy_equip_res', { equips: [{ uid: '7', tid: '1', quality: '50', star: '3' }] }))], improper: false });
    modules.set(538, { value: [serializedBinary(codec.pack('pb_elves_develop', { elves: [{ tid: '1', quality: 30 }, { tid: '2', quality: 40 }] }))], improper: false });
    model.state.modules.value = [...modules];
    model.heroInfo.hero_list[0].fantasy_equip = 7;
    model.heroInfo.hero_list[0].relic = [101, 102, 103, 104];
    model.resources.set('5501900', { tid: '5501900', num: '45', location: [1, 1, 0] });
  });
  const roleId = env.store.read().state.roleId;
  env.store.inspect(db => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS swap_arena_state (role_id INTEGER PRIMARY KEY, history_rank INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS arena_contest_state (role_id INTEGER PRIMARY KEY, sign_up_num INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS hunter_arena_state (role_id INTEGER PRIMARY KEY, max_score INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS growth_road_state (role_id INTEGER PRIMARY KEY, road_version INTEGER NOT NULL, progress_value INTEGER NOT NULL, rev_overdue INTEGER NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tournament_role (role_id INTEGER PRIMARY KEY, stage INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS world_boss_state (role_id INTEGER PRIMARY KEY, state_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS fame_hall_state (role_id INTEGER PRIMARY KEY, state_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS relic_depot (role_id INTEGER NOT NULL, uid TEXT NOT NULL, tid INTEGER NOT NULL, star INTEGER NOT NULL DEFAULT 0, stage INTEGER NOT NULL DEFAULT 0);
    `);
    db.prepare('INSERT OR REPLACE INTO swap_arena_state VALUES (?, 888)').run(roleId);
    db.prepare('INSERT OR REPLACE INTO arena_contest_state VALUES (?, 2)').run(roleId);
    db.prepare('INSERT OR REPLACE INTO hunter_arena_state VALUES (?, 1600)').run(roleId);
    db.prepare("INSERT OR REPLACE INTO growth_road_state VALUES (?, 1, 670, 0, '2026-12-06T00:00:00.000Z')").run(roleId);
    db.prepare('INSERT OR REPLACE INTO tournament_role VALUES (?, 6)').run(roleId);
    db.prepare(`INSERT OR REPLACE INTO world_boss_state VALUES (?, '{"maxDamage":"500000"}', '2026-12-06T00:00:00.000Z')`).run(roleId);
    db.prepare(`INSERT OR REPLACE INTO fame_hall_state VALUES (?, '{"curDifficult":2,"maxStage":0}', '2026-12-06T00:00:00.000Z')`).run(roleId);
    db.prepare('DELETE FROM relic_depot WHERE role_id=?').run(roleId);
    const insRelic = db.prepare('INSERT INTO relic_depot VALUES (?,?,?,?,0)');
    for (const [uid, tid, star] of [['101', 4001109, 2], ['102', 4001209, 2], ['103', 4001309, 1], ['104', 4001409, 0]]) {
      insRelic.run(roleId, uid, tid, star);
    }
  });

  const model = env.store.read();
  env.store.inspect(db => {
    for (const [label, rows] of [
      ['FirstWeekGoal', [...readFirstWeekGoalTables().tasks.values()]],
      ['GrowthTarget', [...readGrowthTargetTables().tasks.values()]],
      ['GrowthRoad', [...readGrowthRoadTables().tasks.values()]]
    ]) {
      for (const row of rows) {
        const val = currentTaskProgress(model, { ...row, task_type: row.type }, codec, tables, db);
        assert.equal(Number.isSafeInteger(val) && val >= 0, true, `${label} ${row.tid} (type ${row.type})`);
      }
    }
    assert.equal(currentTaskProgress(model, { task_type: 1405, task_param: 0 }, codec, tables, db), 888);
    assert.equal(currentTaskProgress(model, { task_type: 6503, task_param: 0 }, codec, tables, db), 2);
    assert.ok(currentTaskProgress(model, { task_type: 7001, task_param: 0 }, codec, tables, db) >= 2);
    assert.equal(currentTaskProgress(model, { task_type: 10002, task_param: 0 }, codec, tables, db), 12);
    assert.equal(currentTaskProgress(model, { task_type: 11001, task_param: 0 }, codec, tables, db), 670);
    assert.equal(currentTaskProgress(model, { task_type: 12204, task_param: 0 }, codec, tables, db), 1);
    assert.equal(currentTaskProgress(model, { task_type: 12208, task_param: 2 }, codec, tables, db), 1);
    assert.equal(currentTaskProgress(model, { task_type: 12403, task_param: 0 }, codec, tables, db), 106);
    assert.equal(currentTaskProgress(model, { task_type: 12702, task_param: 40 }, codec, tables, db), 1);
    assert.equal(currentTaskProgress(model, { task_type: 12712, task_param: 2 }, codec, tables, db), 2);
    assert.equal(currentTaskProgress(model, { task_type: 12713, task_param: 40 }, codec, tables, db), 4);
    assert.equal(currentTaskProgress(model, { task_type: 12901, task_param: 1 }, codec, tables, db), 12);
    assert.equal(currentTaskProgress(model, { task_type: 12904, task_param: 0 }, codec, tables, db), 45);
    assert.equal(currentTaskProgress(model, { task_type: 13004, task_param: 30 }, codec, tables, db), 1);
    assert.equal(currentTaskProgress(model, { task_type: 13202, task_param: 0 }, codec, tables, db), 1);
    assert.equal(currentTaskProgress(model, { task_type: 13501, task_param: 0 }, codec, tables, db), 500000);
    assert.equal(currentTaskProgress(model, { task_type: 14702, task_param: 30 }, codec, tables, db), 1);
    assert.equal(currentTaskProgress(model, { task_type: 1, task_param: 0 }, codec, tables, db), 0);
  });
});

test('LT2: LinearTask 10061 (pf=54 join guild) reads pb_res_guild_login.guildId and claims 101500x20', t => {
  const env = setup(t);
  env.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(24, serializedBinary(codec.pack('pb_res_guild_login', { guildId: '0', guild_applies: [] })));
    model.state.modules.value = [...modules];
  });
  assert.throws(
    () => env.service.execute(9010, 10061),
    error => error.code === 5 && /not complete/i.test(error.message)
  );

  const beforeDiamond = Number(env.store.read().resources.get('101500')?.num ?? 0);
  env.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(24, serializedBinary(codec.pack('pb_res_guild_login', { guildId: '900001', guild_applies: [] })));
    model.state.modules.value = [...modules];
  });
  const claimed = env.service.execute(9010, 10061);
  const response = codec.unpack('pb_linear_task_receive_back', claimed.data);
  assert.equal(Number(response.task.receive_tid), 10061);
  assert.equal(response.res_change.changes.length, 1);
  assert.equal(Number(env.store.read().resources.get('101500')?.num ?? 0), beforeDiamond + 20);

  // Also verify worldBossHistoryMaxDamageProgress reads slot 1 (pb_world_boss_person) of 2-slot module 164.
  env.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(164, {
      value: [
        serializedBinary(codec.pack('pb_world_boss_server', {})),
        serializedBinary(codec.pack('pb_world_boss_person', { history_max_damage: '777000' }))
      ],
      improper: false
    });
    model.state.modules.value = [...modules];
  });
  assert.equal(currentTaskProgress(env.store.read(), { task_type: 13501, task_param: 0 }, codec, tables, null), 777000);
});
