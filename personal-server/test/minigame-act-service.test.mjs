import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameCodec, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readMinigameActTables } from '../config/minigame-act-tables.mjs';
import { readGeneratedTables } from '../config/hero-tables.mjs';
import { tableAsset } from '../assets.mjs';
import { createMinigameActService } from '../game/minigame-act-service.mjs';
import { grantResources } from '../game/resources.mjs';
import { GameError } from '../game/hero-progression.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';

const codec = createGameCodec();
const baseTables = readGameTables();
const minigameTables = readMinigameActTables();

// The exploration block reads the same HomelandActTable dump through the
// prototype reader, so a row-level dump has to stay readable for both.
test('row-level table dumps feed the prototype reader used by other blocks', () => {
  const families = ['Task', 'Furniture', 'Const', 'Version', 'Happiness', 'RankUpAward', 'Module'];
  const tables = readGeneratedTables(tableAsset('HomelandActTable.data.lua.json.gz'), families);
  assert.equal(tables.Task.size, 72);
  assert.deepEqual(tables.Furniture.get(2).suit.slice(0, 3), [1, 2, 3]);
  assert.equal(tables.Version.size, 9);
});
const SERVER_OPENED_AT = 1792789200;
const NOW = SERVER_OPENED_AT + 4000;
const DIAMOND = 101500;
const MUSHROOM_AWARD_ITEM = 678002;

const ACTS = {
  tower: 2000176,
  monopoly: 2001033,
  baking: 2001101
};

function tableSet(entries) {
  const ActFrameAct = new Map(baseTables.ActFrameAct ?? []);
  for (const [actId, row] of Object.entries(entries)) ActFrameAct.set(Number(actId), row);
  return { ...baseTables, ActFrameAct };
}

function setup(t, { nowSeconds = NOW, running = () => true, extraActs = {} } = {}) {
  let clock = nowSeconds;
  const fixture = createGameFixture(t, codec, {
    prefix: 'fc-minigame-',
    serverOpenedAt: SERVER_OPENED_AT,
    now: () => clock * 1000
  });
  const tables = tableSet({
    [ACTS.tower]: { type: 176, version: 1 },
    [ACTS.monopoly]: { type: 1033, version: 1 },
    [ACTS.baking]: { type: 1101, version: 1 },
    ...extraActs
  });
  const make = () => createMinigameActService({
    store: fixture.store,
    codec,
    tables,
    minigameTables,
    calendar: { serverOpenedAt: SERVER_OPENED_AT, mode: 'all-open', isActivityRunning: running },
    now: () => clock * 1000,
    random: () => 0.25
  });
  // Creating the service installs the mini-game tables. Tests that seed state
  // before the first command need those tables to be present already.
  void make();
  return {
    fixture,
    get store() { return fixture.store; },
    get service() { return make(); },
    setTime(value) { clock = value; },
    reopen() { return fixture.open(); }
  };
}

function resource(store, tid) {
  return BigInt(store.read().resources.get(String(tid))?.num ?? 0);
}

function seed(store, awards) {
  store.transaction(model => grantResources(model, awards, baseTables));
}

function seedCurrency(store, tid, num) {
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const module = modules.get(5);
    const data = codec.unpack('pb_currency_data', rawBinary(module));
    data.res_list ??= [];
    let entry = data.res_list.find(candidate => String(candidate.tid) === String(tid));
    if (!entry) {
      entry = { tid: String(tid), num: '0' };
      data.res_list.push(entry);
    }
    entry.num = String(num);
    modules.set(5, serializedBinary(codec.pack('pb_currency_data', data)));
    model.state.modules.value = [...modules];
    model.resources.set(String(tid), { ...entry, location: [5, null, data.res_list.indexOf(entry)] });
  });
}

function module92(store) {
  return new Map(store.state().modules.value).get(92);
}

function seedStatistic(store, taskType, total) {
  const config = baseTables.TaskType.get(Number(taskType));
  if (!config) throw new Error('Unknown task type ' + taskType);
  const rows = [...baseTables.CountStatistics.values()].filter(row => !row.custom_login && Number(row.type) === 0);
  const index = rows.findIndex(row => Number(row.tid) === Number(config.data));
  if (index < 0) throw new Error('Missing statistics row for task type ' + taskType);
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const module = modules.get(21);
    const data = module.value[index + 1]
      ? codec.unpack('pb_count_statics_data', rawBinary(module.value[index + 1]))
      : { list: [] };
    data.list ??= [];
    const id = String(config.stat_expand[0]);
    const item = data.list.find(row => String(row.id) === id);
    if (item) item.total = String(total);
    else data.list.push({ id, total: String(total) });
    module.value[index + 1] = serializedBinary(codec.pack('pb_count_statics_data', data));
    modules.set(21, module);
    model.state.modules.value = [...modules];
  });
}

function setMiniState(store, actKey, data) {
  store.transaction((model, db) => {
    db.prepare('INSERT INTO minigame_act_state (role_id, act_key, kind, data, updated_at) VALUES (?,?,?,?,?)' +
      ' ON CONFLICT(role_id,act_key,kind) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at')
      .run(Number(model.state.roleId), actKey, 'main', JSON.stringify(data), new Date().toISOString());
  });
}

function setHero(store, tid, values) {
  store.transaction(model => {
    const hero = (model.heroInfo.hero_list ?? []).find(candidate => Number(candidate.tid) === Number(tid));
    if (!hero) throw new Error('Hero is not owned: ' + tid);
    Object.assign(hero, values);
  });
}

function call(service, type, payload = Buffer.alloc(0)) {
  return service.execute(type, service.decodeSync ? service.decodeSync(type, payload) : {});
}

test('puzzle cells pay the version award and refuse a repeated cell', async t => {
  const world = setup(t);
  const service = world.service;
  const before = resource(world.store, 8301900);
  const request = await service.decode(102001, codec.pack('pb_puzzle_act_req', { act_id: '1', tid: 101 }));
  const result = service.execute(102001, request);
  const decoded = codec.unpack('pb_puzzle_act_back', result.data);
  assert.equal(decoded.puzzle_act.act_id, '1');
  assert.ok(decoded.res.changes.length >= 1);
  assert.equal(resource(world.store, 8301900), before + 50n);

  const again = await service.decode(102001, codec.pack('pb_puzzle_act_req', { act_id: '1', tid: 101 }));
  assert.throws(() => world.service.execute(102001, again), error => error instanceof GameError && error.code === 311);
});

test('puzzle progress award needs two finished cells and cannot be claimed twice', async t => {
  const world = setup(t);
  for (const tid of [101, 102]) {
    const request = await world.service.decode(102001, codec.pack('pb_puzzle_act_req', { act_id: '1', tid }));
    world.service.execute(102001, request);
  }
  const before = resource(world.store, 8301900);
  const claim = await world.service.decode(102002, codec.pack('pb_puzzle_act_req', { act_id: '1', tid: 101 }));
  const result = world.service.execute(102002, claim);
  assert.ok(codec.unpack('pb_res_to_client', result.data).changes.length >= 1);
  assert.equal(resource(world.store, 8301900), before + 200n);
  const again = await world.service.decode(102002, codec.pack('pb_puzzle_act_req', { act_id: '1', tid: 101 }));
  assert.throws(() => world.service.execute(102002, again), error => error instanceof GameError && error.code === 311);
});

test('tile swap rotates through the configured turn list', async t => {
  const world = setup(t);
  const first = world.service.execute(102501, await world.service.decode(102501, Buffer.alloc(0)));
  const decoded = codec.unpack('pb_tile_swap', first.data);
  assert.equal(Number(decoded.version), 1);
  assert.equal(Number(decoded.cur_turn), 101);
  assert.deepEqual(decoded.group_list.map(Number), [1, 2, 3]);
  const second = world.service.execute(102501, await world.service.decode(102501, Buffer.alloc(0)));
  assert.equal(Number(codec.unpack('pb_tile_swap', second.data).cur_turn), 102);
});

test('mushroom run charges a daily attempt, records the score and pays the award once', async t => {
  const world = setup(t);
  const start = world.service.execute(102601, {});
  assert.equal(Number(codec.unpack('pb_mushroom_monster', start.data).cur_day_times), 1);
  assert.throws(() => world.service.execute(102601, {}), error => error instanceof GameError && error.code === 311);

  const end = world.service.execute(102602, { value: 4200 });
  assert.equal(Number(codec.unpack('pb_mushroom_monster_end_rev', end.data).monster_data.max_score), 4200);

  const before = resource(world.store, MUSHROOM_AWARD_ITEM);
  world.service.execute(102603, { value: 1001 });
  assert.equal(resource(world.store, MUSHROOM_AWARD_ITEM), before + 300n);
  assert.throws(() => world.service.execute(102603, { value: 1001 }), error => error instanceof GameError && error.code === 311);
});

test('gopher score award is paid once per day and rejects out-of-range scores', async t => {
  const world = setup(t);
  const before = resource(world.store, 709002);
  const request = await world.service.decode(103201, codec.pack('pb_beat_gopher_req', { version: 1, score: 5500 }));
  const result = world.service.execute(103201, request);
  assert.equal(Number(codec.unpack('pb_beat_gopher_back', result.data).person.score), 5500);
  assert.equal(resource(world.store, 709002), before + 45n);

  const repeat = await world.service.decode(103201, codec.pack('pb_beat_gopher_req', { version: 1, score: 5600 }));
  world.service.execute(103201, repeat);
  assert.equal(resource(world.store, 709002), before + 45n);

  const invalid = await world.service.decode(103201, codec.pack('pb_beat_gopher_req', { version: 1, score: 999999 }));
  assert.throws(() => world.service.execute(103201, invalid), error => error instanceof GameError && error.code === 1);
});

test('tower step charges the step cost and pays the step award', async t => {
  const world = setup(t);
  seed(world.store, [[800002, 2000]]);
  const request = await world.service.decode(104301, codec.pack('pb_tower_act_step_req', { act_tid: String(ACTS.tower), step: 30 }));
  const result = world.service.execute(104301, request);
  const decoded = codec.unpack('pb_tower_act_slot_rsp', result.data);
  assert.equal(Number(decoded.act_data.step), 30);
  assert.equal(resource(world.store, 800002), 2000n - 30n);
  assert.equal(resource(world.store, 391002), 1000n);
});

test('tower step without step currency fails closed', async t => {
  const world = setup(t);
  const request = await world.service.decode(104301, codec.pack('pb_tower_act_step_req', { act_tid: String(ACTS.tower), step: 2 }));
  assert.throws(() => world.service.execute(104301, request), error => error instanceof GameError && error.code === 301);
});

test('tower only-state task can be claimed once', async t => {
  const world = setup(t);
  const request = await world.service.decode(104303, codec.pack('pb_tower_act_task_req', { act_tid: String(ACTS.tower), task_id: [101] }));
  const before = resource(world.store, 800002);
  const result = world.service.execute(104303, request);
  const decoded = codec.unpack('pb_tower_act_task_rsp', result.data);
  assert.ok(decoded.act_data.got_task_award.length >= 1);
  assert.equal(resource(world.store, 800002), before + 5n);
  const again = await world.service.decode(104303, codec.pack('pb_tower_act_task_req', { act_tid: String(ACTS.tower), task_id: [101] }));
  assert.throws(() => world.service.execute(104303, again), error => error instanceof GameError && error.code === 311);
});

test('tower statistic task checks the shared counter before paying', async t => {
  const world = setup(t);
  const request = await world.service.decode(104303, codec.pack('pb_tower_act_task_req', { act_tid: String(ACTS.tower), task_id: [102] }));
  assert.throws(() => world.service.execute(104303, request), error => error instanceof GameError && error.code === 311);
  seedStatistic(world.store, 1002, 50);
  const before = resource(world.store, 800002);
  const claim = await world.service.decode(104303, codec.pack('pb_tower_act_task_req', { act_tid: String(ACTS.tower), task_id: [102] }));
  world.service.execute(104303, claim);
  assert.equal(resource(world.store, 800002), before + 5n);
});

test('album activation requires the owned furniture and pays the suit award once', async t => {
  const world = setup(t);
  const furniture = minigameTables.homeland.Furniture.rows.find(row => Number(row.suit) === 1);
  const suit = Number(furniture.suit);
  const members = minigameTables.homeland.Furniture.rows.filter(row => Number(row.suit) === suit);
  assert.throws(
    () => world.service.execute(110401, { value: Number(furniture.tid) }),
    error => error instanceof GameError && error.code === 311
  );
  world.service.execute(110913, await world.service.decode(110913, codec.pack('pb_homeland_replace_req', {
    house_list: [{
      house_tid: 1,
      room_list: [{ room_tid: 1, furniture_list: members.map((row, index) => ({ furniture_uid: index + 1, furniture_tid: Number(row.tid), x: 0, y: 0 })) }]
    }]
  })));
  for (const member of members) world.service.execute(110401, { value: Number(member.tid) });
  const active = world.service.execute(110402, { value: suit });
  assert.ok(codec.unpack('pb_homeland_album_role', active.data).furniture_suit_list.map(Number).includes(suit));
  const before = resource(world.store, DIAMOND);
  const award = world.service.execute(110403, { value: suit });
  assert.ok(codec.unpack('pb_res_to_client', award.data).changes.length >= 1);
  assert.equal(resource(world.store, DIAMOND), before + 1000n);
  assert.throws(() => world.service.execute(110403, { value: suit }), error => error instanceof GameError && error.code === 311);
});

test('homeland level up spends the level cost and adds prosperity', async t => {
  const world = setup(t);
  seed(world.store, [[41002, 5]]);
  const result = world.service.execute(110911, {});
  const decoded = codec.unpack('pb_homeland_level_up_rsp', result.data);
  assert.equal(Number(decoded.homeland.level), 2);
  assert.equal(Number(decoded.homeland.prosperity), 100);
  assert.equal(resource(world.store, 41002), 3n);
});

test('homeland furniture keeps adjacent int64 uids and the exact depot counter', async t => {
  const world = setup(t);
  const furniture = minigameTables.homeland.Furniture.rows[0];
  const adjacent = ['9007199254740992', '9007199254740993'];
  const request = await world.service.decode(110913, codec.pack('pb_homeland_replace_req', {
    house_list: [{
      house_tid: 1,
      room_list: [{
        room_tid: 1,
        furniture_list: adjacent.map(uid => ({
          furniture_uid: uid,
          furniture_tid: Number(furniture.tid),
          x: 0,
          y: 0
        }))
      }]
    }]
  }));
  const decoded = codec.unpack('pb_homeland_depot', world.service.execute(110913, request).data);
  assert.equal(decoded.max_uid, adjacent[1]);
  assert.deepEqual(decoded.furniture_list.map(item => item.uid).sort(), adjacent);

  const persisted = world.store.transaction((model, db) => JSON.parse(
    db.prepare('SELECT data FROM minigame_act_state WHERE act_key=?').get('homeland:1').data
  ));
  assert.equal(persisted.max_uid, adjacent[1]);
  world.reopen();
  const reopened = world.store.transaction((model, db) => JSON.parse(
    db.prepare('SELECT data FROM minigame_act_state WHERE act_key=?').get('homeland:1').data
  ));
  assert.deepEqual(Object.keys(reopened.furniture).sort(), adjacent);
});

test('homeland like pays the configured award once per role per day', async t => {
  const world = setup(t);
  const before = resource(world.store, 201500);
  world.service.execute(110908, { value: 900001 });
  assert.equal(resource(world.store, 201500), before + 1000n);
  assert.throws(() => world.service.execute(110908, { value: 900001 }), error => error instanceof GameError && error.code === 311);
});

test('monopoly day award is paid once per day', async t => {
  const world = setup(t);
  const before = resource(world.store, DIAMOND);
  world.service.execute(107809, {});
  assert.equal(resource(world.store, DIAMOND), before + 50n);
  assert.throws(() => world.service.execute(107809, {}), error => error instanceof GameError && error.code === 311);
});

test('monopoly event counter and event targeting preserve adjacent int64 uids', async t => {
  const world = setup(t);
  const previous = '9007199254740992';
  const next = '9007199254740993';
  setMiniState(world.store, 'monopoly:' + ACTS.monopoly, {
    cur_index: 0, event_uid: previous, events: [], score: 0, next_multiple: 1,
    day_free_used: 0, role_total_award_gets: [], role_live_award_gets: [], role_guild_task_award_gets: []
  });
  const go = await world.service.decode(107801, codec.pack('pb_monopoly_act_go_req', {
    act_tid: String(ACTS.monopoly), is_high: false, need_point: 0
  }));
  world.service.execute(107801, go);
  const moved = world.store.transaction((model, db) => JSON.parse(
    db.prepare('SELECT data FROM minigame_act_state WHERE act_key=?').get('monopoly:' + ACTS.monopoly).data
  ));
  assert.equal(moved.event_uid, next);
  assert.deepEqual(moved.events.map(event => event.uid), [next]);

  setMiniState(world.store, 'monopoly:' + ACTS.monopoly, {
    cur_index: 5, event_uid: next, events: [
      { tid: 105, uid: previous, finish_stage: 0, param: 10501 },
      { tid: 105, uid: next, finish_stage: 0, param: 10501 }
    ],
    score: 0, next_multiple: 1, role_total_award_gets: [], role_live_award_gets: [], role_guild_task_award_gets: []
  });
  const fight = await world.service.decode(107802, codec.pack('pb_monopoly_act_base_req', {
    act_tid: String(ACTS.monopoly), tid: next
  }));
  const finished = codec.unpack('pb_monopoly_act_base_back', world.service.execute(107802, fight).data);
  assert.equal(finished.event_uid, next);
  assert.deepEqual(finished.act_role_data.event_list.map(event => Number(event.finish_stage ?? 0)), [0, 2]);
});

test('monopoly event counter fails without wrapping at the int64 limit', async t => {
  const world = setup(t);
  setMiniState(world.store, 'monopoly:' + ACTS.monopoly, {
    cur_index: 0, event_uid: '9223372036854775807', events: [], score: 0,
    next_multiple: 1, day_free_used: 0,
    role_total_award_gets: [], role_live_award_gets: [], role_guild_task_award_gets: []
  });
  const go = await world.service.decode(107801, codec.pack('pb_monopoly_act_go_req', {
    act_tid: String(ACTS.monopoly), is_high: false, need_point: 0
  }));
  assert.throws(() => world.service.execute(107801, go), error => error instanceof GameError && error.code === 305);
  const persisted = world.store.transaction((model, db) => JSON.parse(
    db.prepare('SELECT data FROM minigame_act_state WHERE act_key=?').get('monopoly:' + ACTS.monopoly).data
  ));
  assert.equal(persisted.event_uid, '9223372036854775807');
  assert.deepEqual(persisted.events, []);
});

test('baking make cake spends stamina and adds a board cell', async t => {
  const world = setup(t);
  const result = world.service.execute(111005, {});
  const decoded = codec.unpack('pb_baking_make_cake_rsp', result.data);
  assert.equal(Number(decoded.act_data.res.stamina), 49);
  assert.equal(decoded.act_data.grids.length, 1);
  assert.equal(Number(decoded.act_data.grids[0].grid_type), 1);
});

test('source point change moves owned instances between heroes', async t => {
  const world = setup(t);
  seed(world.store, [[1040101, 1], [1040201, 1]]);
  setMiniState(world.store, 'source_point:1', {
    max_uid: 3,
    source_point_list: [{ tid: 100014300, uid: 1 }, { tid: 100014300, uid: 2 }, { tid: 100024300, uid: 3 }],
    hero_task_claims: []
  });
  setHero(world.store, 1040101, { source_point_list: ['1', '2'] });
  setHero(world.store, 1040201, { source_point_list: ['3'] });
  const request = await world.service.decode(110101, codec.pack('pb_source_point_change_req', {
    change_list: [{ hero_uid: '1040101', changes: [3] }]
  }));
  const result = world.service.execute(110101, request);
  const decoded = codec.unpack('pb_source_point_change_rsp', result.data);
  assert.ok(decoded.hero_list.some(hero => String(hero.uid) === '1040101' && hero.source_point_list.map(Number).includes(3)));
  const first = world.store.read().heroInfo.hero_list.find(hero => String(hero.uid) === '1040101');
  const second = world.store.read().heroInfo.hero_list.find(hero => String(hero.uid) === '1040201');
  assert.deepEqual(first.source_point_list.map(Number), [3]);
  assert.deepEqual(second.source_point_list, []);
});

test('source point rewards allocate persistent depot instances with client binaries', t => {
  const world = setup(t);
  assert.equal(world.service.isSourcePointReward(100334300), true);
  assert.equal(world.service.isSourcePointReward(DIAMOND), false);

  const result = world.store.transaction((model, db) => world.service.grantSourcePointRewards({
    model,
    db,
    awards: [[100334300, 2], [100344300, 1]],
    at: NOW
  }));
  assert.deepEqual(result.changes.map(change => [change.tid, change.diff_num]), [
    ['100334300', '1'],
    ['100334300', '1'],
    ['100344300', '1']
  ]);
  assert.deepEqual(
    result.changes.map(change => codec.unpack('pb_source_point', Buffer.from(change.new_bin, 'base64'))),
    [
      { tid: '100334300', uid: '1' },
      { tid: '100334300', uid: '2' },
      { tid: '100344300', uid: '3' }
    ]
  );

  const readState = store => JSON.parse(store.transaction((model, db) =>
    db.prepare('SELECT data FROM minigame_act_state WHERE act_key=?').get('source_point:1').data
  ));
  assert.deepEqual(readState(world.store), {
    max_uid: '3',
    source_point_list: [
      { tid: 100334300, uid: '1' },
      { tid: 100334300, uid: '2' },
      { tid: 100344300, uid: '3' }
    ],
    hero_task_claims: []
  });
  world.reopen();
  assert.deepEqual(readState(world.store).source_point_list, [
    { tid: 100334300, uid: '1' },
    { tid: 100334300, uid: '2' },
    { tid: 100344300, uid: '3' }
  ]);
});

test('source point int64 allocation and hero selection distinguish adjacent values above 2^53', async t => {
  const world = setup(t);
  seed(world.store, [[1040101, 1]]);
  const previous = '9007199254740992';
  setMiniState(world.store, 'source_point:1', {
    max_uid: previous, source_point_list: [], hero_task_claims: []
  });
  const granted = world.store.transaction((model, db) => world.service.grantSourcePointRewards({
    model, db, awards: [[100334300, 2]], at: NOW
  }));
  assert.deepEqual(
    granted.changes.map(change => codec.unpack('pb_source_point', Buffer.from(change.new_bin, 'base64')).uid),
    ['9007199254740993', '9007199254740994']
  );
  const readState = store => JSON.parse(store.transaction((model, db) =>
    db.prepare('SELECT data FROM minigame_act_state WHERE act_key=?').get('source_point:1').data
  ));
  assert.deepEqual(readState(world.store), {
    max_uid: '9007199254740994',
    source_point_list: [
      { tid: 100334300, uid: '9007199254740993' },
      { tid: 100334300, uid: '9007199254740994' }
    ],
    hero_task_claims: []
  });

  setHero(world.store, 1040101, { source_point_list: [] });
  const target = '9007199254740993';
  const request = await world.service.decode(110101, codec.pack('pb_source_point_change_req', {
    change_list: [{ hero_uid: '1040101', changes: [target] }]
  }));
  world.service.execute(110101, request);
  const hero = world.store.read().heroInfo.hero_list.find(candidate => String(candidate.tid) === '1040101');
  assert.deepEqual(hero.source_point_list, [target]);
});

test('source point allocation refuses int64 overflow and leaves the depot unchanged', t => {
  const world = setup(t);
  setMiniState(world.store, 'source_point:1', {
    max_uid: '9223372036854775807', source_point_list: [], hero_task_claims: []
  });
  const before = world.store.transaction((model, db) =>
    db.prepare('SELECT data FROM minigame_act_state WHERE act_key=?').get('source_point:1').data
  );
  assert.throws(() => world.store.transaction((model, db) => world.service.grantSourcePointRewards({
    model, db, awards: [[100334300, 1]], at: NOW
  })), error => error.code === 305);
  const after = world.store.transaction((model, db) =>
    db.prepare('SELECT data FROM minigame_act_state WHERE act_key=?').get('source_point:1').data
  );
  assert.deepEqual(after, before);
});

test('source point combine consumes matching instances and creates the elevated instance', async t => {
  const world = setup(t);
  seed(world.store, [[1040101, 1]]);
  seedCurrency(world.store, 2, 1);
  setMiniState(world.store, 'source_point:1', {
    max_uid: 5,
    source_point_list: [1, 2, 3, 4, 5].map(uid => ({ tid: 100314300, uid })),
    hero_task_claims: []
  });
  setHero(world.store, 1040101, { source_point_list: ['1', '2', '3', '4', '5'] });
  const before = resource(world.store, 2);
  const request = await world.service.decode(110102, codec.pack('pb_source_point_combine_req', {
    tid: 100334300, source_point_list: [1, 2, 3, 4, 5]
  }));
  world.service.execute(110102, request);
  assert.equal(resource(world.store, 2), before - 1n);
  const hero = world.store.read().heroInfo.hero_list.find(candidate => String(candidate.uid) === '1040101');
  assert.deepEqual(hero.source_point_list, []);
  const stateRows = world.store.transaction((model, db) => db.prepare('SELECT data FROM minigame_act_state WHERE act_key=?').get('source_point:1'));
  const state = JSON.parse(stateRows.data);
  assert.ok(state.source_point_list.some(entry => Number(entry.tid) === 100334300 && Number(entry.uid) === 6));
});

test('source point trial uses hero star and mastery progress and records the claim bit', async t => {
  const world = setup(t);
  seed(world.store, [[1040101, 1]]);
  setHero(world.store, 1040101, { star: 10, mastery_break: 3 });
  setMiniState(world.store, 'source_point:1', { max_uid: 0, source_point_list: [], hero_task_claims: [] });
  const first = await world.service.decode(110103, codec.pack('pb_source_point_task_req', { tid: 101 }));
  const result = world.service.execute(110103, first);
  const decoded = codec.unpack('pb_source_point_task_rsp', result.data);
  assert.ok(decoded.hero_tasks.length > 0);
  const second = await world.service.decode(110103, codec.pack('pb_source_point_task_req', { tid: 102 }));
  world.service.execute(110103, second);
  const duplicate = await world.service.decode(110103, codec.pack('pb_source_point_task_req', { tid: 101 }));
  assert.throws(() => world.service.execute(110103, duplicate), error => error instanceof GameError && error.code === 311);
  const rows = world.store.transaction((model, db) => db.prepare('SELECT data FROM minigame_act_state WHERE act_key=?').get('source_point:1'));
  const state = JSON.parse(rows.data);
  assert.deepEqual(state.hero_task_claims, [101, 102]);
  assert.ok(state.source_point_list.some(entry => Number(entry.tid) === 100264300));
  // SP1 assertions: raw Core.BitBlock bytes (no 0x83 ETF wrapper), new_bin in res.changes, module 559 sync.
  const taskBits = Buffer.from(decoded.hero_tasks, 'base64');
  assert.notEqual(taskBits[0], 0x83, 'hero_tasks must be raw Core.BitBlock bytes, not ETF-wrapped');
  assert.ok(taskBits[Math.floor(101 / 8)] & (0x80 >> (101 % 8)), 'bit 101 must be set in raw BitBlock');
  assert.ok((decoded.res?.changes ?? []).some(c => Number(c.tid) === 100264300 && c.new_bin), '110103 must emit pb_source_point new_bin');
  const mod559 = new Map(world.store.state().modules.value).get(559);
  assert.ok(mod559?.value?.[0], 'module 559 must be synced');
});

test('SP2: 110101 accepts 6-slot positional arrays with 0 empty slots, preserves slots on cross-hero transfer, and 110102 emits remove/add new_bin with 0-safe change_list', async t => {
  const world = setup(t);
  seed(world.store, [[1040101, 1], [1040201, 1]]);
  seedCurrency(world.store, 2, 1);
  setMiniState(world.store, 'source_point:1', {
    max_uid: 8,
    source_point_list: [
      { tid: 100364300, uid: 1 },
      { tid: 100024300, uid: 2 },
      { tid: 100404300, uid: 3 },
      { tid: 100414300, uid: 4 },
      { tid: 100314300, uid: 5 },
      { tid: 100314300, uid: 6 },
      { tid: 100314300, uid: 7 },
      { tid: 100314300, uid: 8 }
    ],
    hero_task_claims: []
  });

  // Exact real client OneKeyWear payload shape: ["1", "0", "0", "0", "0", "0"]
  const oneKeyWear = await world.service.decode(110101, codec.pack('pb_source_point_change_req', {
    change_list: [{ hero_uid: '1040101', changes: [1, 0, 0, 0, 0, 0] }]
  }));
  const wearRsp = codec.unpack('pb_source_point_change_rsp', world.service.execute(110101, oneKeyWear).data);
  const wornHero = wearRsp.hero_list.find(h => String(h.uid) === '1040101');
  assert.deepEqual(wornHero.source_point_list, ['1', '0', '0', '0', '0', '0']);

  // Equip second instance into slot 2 -> ["1", "2", "0", "0", "0", "0"], then steal uid 1 onto hero 1040201.
  // Hero 1040101 must keep uid 2 at slot index 1 (["0", "2", "0", "0", "0", "0"]), NOT shift it to index 0!
  await world.service.execute(110101, await world.service.decode(110101, codec.pack('pb_source_point_change_req', {
    change_list: [{ hero_uid: '1040101', changes: [1, 2, 0, 0, 0, 0] }]
  })));
  const transferRsp = codec.unpack('pb_source_point_change_rsp', world.service.execute(110101, await world.service.decode(110101, codec.pack('pb_source_point_change_req', {
    change_list: [{ hero_uid: '1040201', changes: [0, 0, 1, 0, 0, 0] }]
  }))).data);
  assert.deepEqual(transferRsp.hero_list.find(h => String(h.uid) === '1040101').source_point_list, ['0', '2', '0', '0', '0', '0']);
  assert.deepEqual(transferRsp.hero_list.find(h => String(h.uid) === '1040201').source_point_list, ['0', '0', '1', '0', '0', '0']);

  // Reopen SQLite and confirm positional 6-slot source_point_list persists in module 10.
  world.reopen();
  assert.deepEqual(world.store.read().heroInfo.hero_list.find(h => String(h.uid) === '1040101').source_point_list, ['0', '2', '0', '0', '0', '0']);
  assert.deepEqual(world.store.read().heroInfo.hero_list.find(h => String(h.uid) === '1040201').source_point_list, ['0', '0', '1', '0', '0', '0']);

  // OneKeyUnWear sends [0, 0, 0, 0, 0, 0].
  const unwearRsp = codec.unpack('pb_source_point_change_rsp', world.service.execute(110101, await world.service.decode(110101, codec.pack('pb_source_point_change_req', {
    change_list: [{ hero_uid: '1040201', changes: [0, 0, 0, 0, 0, 0] }]
  }))).data);
  assert.deepEqual(unwearRsp.hero_list.find(h => String(h.uid) === '1040201').source_point_list, ['0', '0', '0', '0', '0', '0']);

  // Validation guards: >6 slots, duplicate non-zero uid, unowned uid, mutually exclusive repel pair (100404300/100414300).
  assert.throws(() => world.service.execute(110101, {
    change_list: [{ hero_uid: '1040101', changes: [0, 0, 0, 0, 0, 0, 0] }]
  }), err => err instanceof GameError && err.code === 1);
  assert.throws(() => world.service.execute(110101, {
    change_list: [{ hero_uid: '1040101', changes: [1, 1, 0, 0, 0, 0] }]
  }), err => err instanceof GameError && err.code === 1);
  assert.throws(() => world.service.execute(110101, {
    change_list: [{ hero_uid: '1040101', changes: [999, 0, 0, 0, 0, 0] }]
  }), err => err instanceof GameError && err.code === 1);
  assert.throws(() => world.service.execute(110101, {
    change_list: [{ hero_uid: '1040101', changes: [3, 4, 0, 0, 0, 0] }]
  }), err => err instanceof GameError && err.code === 1);

  // 110102 combine when hero 1040101 holds ["0", "2", "5", "0", "0", "0"] (has 0 empty slots):
  // must NOT crash on 0 in sourcePointChangeList/sourcePointRemoveFromHeroes, must keep uid 2 at slot index 1,
  // and must emit per-instance remove (new_num='0') and add (new_num='1') pb_source_point new_bin changes.
  setMiniState(world.store, 'source_point:1', {
    max_uid: 9,
    source_point_list: [
      { tid: 100024300, uid: 2 },
      { tid: 100314300, uid: 5 },
      { tid: 100314300, uid: 6 },
      { tid: 100314300, uid: 7 },
      { tid: 100314300, uid: 8 },
      { tid: 100314300, uid: 9 }
    ],
    hero_task_claims: []
  });
  setHero(world.store, 1040101, { source_point_list: ['0', '2', '5', '0', '0', '0'] });
  const combineRsp = codec.unpack('pb_source_point_combine_rsp', world.service.execute(110102, await world.service.decode(110102, codec.pack('pb_source_point_combine_req', {
    tid: 100334300, source_point_list: [5, 6, 7, 8, 9]
  }))).data);
  assert.deepEqual(combineRsp.change_list, [{ hero_uid: '1040101', changes: ['0', '2', '0', '0', '0', '0'] }]);
  const spChanges = (combineRsp.res?.changes ?? []).filter(c => c.new_bin);
  assert.equal(spChanges.filter(c => Number(c.new_num ?? 0) === 0 && c.diff_num === '-1').length, 5, '5 consumed instances removed via new_num=0');
  const added = spChanges.find(c => Number(c.tid) === 100334300 && c.diff_num === '1');
  assert.ok(added && Number(added.new_num) === 1);
  assert.deepEqual(codec.unpack('pb_source_point', Buffer.from(added.new_bin, 'base64')), { tid: '100334300', uid: '10' });
});

test('login synchronisation writes module 92 payloads for running activities', async t => {
  const world = setup(t);
  setMiniState(world.store, 'monopoly:' + ACTS.monopoly, {
    cur_index: 0, event_uid: 0, events: [], score: 12, next_multiple: 1,
    role_total_award_gets: [], role_live_award_gets: [], role_guild_task_award_gets: [],
    guild_count_stats: {
      1006: {
        stat_tid: 1006,
        expand_id_list: ['8490028303'],
        data: { list: [{ id: '8490028303', total: '100' }] }
      }
    }
  });
  const activity = { act_list: [] };
  const synced = world.service.synchronizeLogin(activity, NOW);
  for (const actId of [ACTS.tower, ACTS.monopoly, ACTS.baking]) assert.ok(synced.includes(actId), 'missing login entry for ' + actId);
  const entry = activity.act_list.find(item => Number(item.state_data.act_id) === ACTS.tower);
  const raw = Buffer.from(entry.module_login_data, 'base64');
  assert.equal(raw[0], 0x83);
  assert.equal(raw[1], 0x6d);
  assert.equal(Number(codec.unpack('pb_tower_act_role', raw.subarray(6)).act_tid), ACTS.tower);
  const monopolyEntry = activity.act_list.find(item => Number(item.state_data.act_id) === ACTS.monopoly);
  const monopolyRaw = Buffer.from(monopolyEntry.module_login_data, 'base64');
  const monopolyPayload = codec.unpack('pb_monopoly_act_login', monopolyRaw.subarray(6));
  assert.equal(Number(monopolyPayload.act_role_data.score), 12);
  assert.equal(Number(monopolyPayload.guild_data.score), 12);
  assert.equal(Number(monopolyPayload.guild_count_statics_send.stat_tid), 1006);
});

test('state survives a database reopen and an encoding failure rolls back', async t => {
  const world = setup(t);
  const request = await world.service.decode(102001, codec.pack('pb_puzzle_act_req', { act_id: '1', tid: 101 }));
  world.service.execute(102001, request);
  world.reopen();
  const before = resource(world.store, 8301900);
  assert.throws(() => world.service.execute(102001, {}), error => error instanceof GameError);
  assert.equal(resource(world.store, 8301900), before);
  const again = await world.service.decode(102001, codec.pack('pb_puzzle_act_req', { act_id: '1', tid: 101 }));
  assert.throws(() => world.service.execute(102001, again), error => error instanceof GameError && error.code === 311);
});

test('homeland daily tasks pay once per completed task', async t => {
  const world = setup(t);
  seedStatistic(world.store, 1307, 1);
  seedStatistic(world.store, 100817, 5);
  const before = resource(world.store, DIAMOND);
  const first = world.service.execute(110904, {});
  const decoded = codec.unpack('pb_homeland_task_finish_rsp', first.data);
  assert.deepEqual(decoded.task_tid_list.map(Number), [1, 2]);
  assert.equal(resource(world.store, DIAMOND), before + 200n);
  const again = world.service.execute(110904, {});
  assert.deepEqual(codec.unpack('pb_homeland_task_finish_rsp', again.data).task_tid_list, []);
});

test('diamond vein action-point purchase follows the table formula', async t => {
  const diamondAct = 2002001;
  const world = setup(t, { extraActs: { [diamondAct]: { type: 1051, version: 1 } } });
  setMiniState(world.store, 'diamond:' + diamondAct, { action_point: 50, attack_point: 30, merit: 0, maps: [] });
  seed(world.store, [[DIAMOND, 1000]]);
  const request = await world.service.decode(109005, codec.pack('pb_diamond_vein_act_base_req', { act_id: String(diamondAct), value: 50 }));
  const result = world.service.execute(109005, request);
  const decoded = codec.unpack('pb_diamond_vein_act_role_res_rsp', result.data);
  assert.equal(Number(decoded.role_data.action_point), 100);
  assert.equal(resource(world.store, DIAMOND), 950n);
  const over = await world.service.decode(109005, codec.pack('pb_diamond_vein_act_base_req', { act_id: String(diamondAct), value: 1 }));
  assert.throws(() => world.service.execute(109005, over), error => error instanceof GameError && error.code === 311);
});

test('monopoly fight event completes once and pays its score', async t => {
  const world = setup(t);
  setMiniState(world.store, 'monopoly:' + ACTS.monopoly, {
    cur_index: 5, event_uid: 1, events: [{ tid: 105, uid: 1, finish_stage: 0, param: 10501 }],
    score: 0, next_multiple: 1, role_total_award_gets: [], role_live_award_gets: [], role_guild_task_award_gets: []
  });
  const request = await world.service.decode(107802, codec.pack('pb_monopoly_act_base_req', { act_tid: String(ACTS.monopoly), tid: 1 }));
  const result = world.service.execute(107802, request);
  const decoded = codec.unpack('pb_monopoly_act_base_back', result.data);
  assert.equal(Number(decoded.act_role_data.score), 2000);
  assert.equal(Number(decoded.act_role_data.event_list[0].finish_stage), 2);
  const again = await world.service.decode(107802, codec.pack('pb_monopoly_act_base_req', { act_tid: String(ACTS.monopoly), tid: 1 }));
  assert.throws(() => world.service.execute(107802, again), error => error instanceof GameError && error.code === 311);
});

test('monopoly guild task uses its task counter and records the claim', async t => {
  const world = setup(t);
  setMiniState(world.store, 'monopoly:' + ACTS.monopoly, {
    cur_index: 0, event_uid: 0, events: [], score: 0, next_multiple: 1,
    role_total_award_gets: [], role_live_award_gets: [], role_guild_task_award_gets: [],
    guild_count_stats: {
      1006: {
        stat_tid: 1006,
        expand_id_list: ['8490028303'],
        data: { list: [{ id: '8490028303', total: '100' }] }
      }
    }
  });
  const request = await world.service.decode(107804, codec.pack('pb_monopoly_act_get_reward_req', { act_tid: String(ACTS.monopoly), tid_list: [101] }));
  const result = world.service.execute(107804, request);
  assert.ok(codec.unpack('pb_res_to_client', result.data).changes.length >= 2);
  const again = await world.service.decode(107804, codec.pack('pb_monopoly_act_get_reward_req', { act_tid: String(ACTS.monopoly), tid_list: [101] }));
  assert.throws(() => world.service.execute(107804, again), error => error instanceof GameError && error.code === 311);
});

test('monopoly guild score task compares the accumulated score with target_count', async t => {
  const world = setup(t);
  setMiniState(world.store, 'monopoly:' + ACTS.monopoly, {
    cur_index: 0, event_uid: 0, events: [], score: 1400000, next_multiple: 1,
    role_total_award_gets: [], role_live_award_gets: [], role_guild_task_award_gets: []
  });
  const request = await world.service.decode(107804, codec.pack('pb_monopoly_act_get_reward_req', { act_tid: String(ACTS.monopoly), tid_list: [110] }));
  const result = world.service.execute(107804, request);
  assert.ok(codec.unpack('pb_res_to_client', result.data).changes.length >= 2);
  const rows = world.store.transaction((model, db) => db.prepare('SELECT data FROM minigame_act_state WHERE act_key=?').get('monopoly:' + ACTS.monopoly));
  assert.ok(JSON.parse(rows.data).role_guild_task_award_gets.includes(110));
});

test('monopoly guild task rejects malformed persisted statistics', async t => {
  const world = setup(t);
  setMiniState(world.store, 'monopoly:' + ACTS.monopoly, {
    cur_index: 0, event_uid: 0, events: [], score: 0, next_multiple: 1,
    role_total_award_gets: [], role_live_award_gets: [], role_guild_task_award_gets: [],
    guild_count_stats: {
      1006: { stat_tid: 1006, data: { list: [{ id: '8490028303', total: 'not-a-number' }] } }
    }
  });
  const request = await world.service.decode(107804, codec.pack('pb_monopoly_act_get_reward_req', { act_tid: String(ACTS.monopoly), tid_list: [101] }));
  assert.throws(() => world.service.execute(107804, request), error => error instanceof GameError && error.code === 5);
});

test('baking swap moves and swaps board cells', async t => {
  const world = setup(t);
  setMiniState(world.store, 'baking:' + ACTS.baking, {
    lv: 1, stamina: 50, stamina_time: NOW, score: 0, daily_score: 0, day: 0, grid: [
      { x: 3, y: 3, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 4, y: 3, type: 1, cake_type: 2, lv: 1, clicks: 0 }
    ], received_lv: [], batch_model: 0
  });
  const request = await world.service.decode(111002, codec.pack('pb_baking_swap_req', { act_id: String(ACTS.baking), x1: 3, y1: 3, x2: 5, y2: 3 }));
  const result = world.service.execute(111002, request);
  const cells = codec.unpack('pb_baking_swap_rsp', result.data).act_data.grids;
  assert.ok(cells.some(cell => Number(cell.x) === 5 && Number(cell.y) === 3 && Number(cell.cake_type_tid) === 1));
});

test('baking synthesis and batch synthesis merge matching cakes', async t => {
  const world = setup(t);
  setMiniState(world.store, 'baking:' + ACTS.baking, {
    lv: 1, stamina: 50, stamina_time: NOW, score: 0, daily_score: 0, day: 0, grid: [
      { x: 3, y: 3, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 4, y: 3, type: 1, cake_type: 1, lv: 1, clicks: 0 }
    ], received_lv: [], batch_model: 0
  });
  const synth = await world.service.decode(111003, codec.pack('pb_baking_synthesize_req', { act_id: String(ACTS.baking), x1: 3, y1: 3, x2: 4, y2: 3 }));
  const synthResult = world.service.execute(111003, synth);
  const merged = codec.unpack('pb_baking_synthesize_rsp', synthResult.data).act_data.grids;
  assert.equal(merged.length, 1);
  assert.equal(Number(merged[0].cake_lv), 2);
  setMiniState(world.store, 'baking:' + ACTS.baking, {
    lv: 1, stamina: 50, stamina_time: NOW, score: 0, daily_score: 0, day: 0, grid: [
      { x: 3, y: 3, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 4, y: 3, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 3, y: 4, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 4, y: 4, type: 1, cake_type: 1, lv: 1, clicks: 0 }
    ], received_lv: [], batch_model: 0
  });
  const batch = await world.service.decode(111004, codec.pack('pb_baking_batch_synthesize_req', { act_id: String(ACTS.baking) }));
  const batchResult = world.service.execute(111004, batch);
  const batchData = codec.unpack('pb_baking_batch_synthesize_rsp', batchResult.data);
  assert.ok(batchData.synthesizes.length >= 2);
  assert.equal(Number(batchData.min_lv), 1);
});

test('baking make cake fills multiple open cells and charges each cake', async t => {
  const world = setup(t);
  setMiniState(world.store, 'baking:' + ACTS.baking, {
    lv: 1, stamina: 50, stamina_time: NOW, score: 0, daily_score: 0, day: 0, grid: [], received_lv: [], batch_model: 0
  });
  const request = await world.service.decode(111005, codec.pack('pb_baking_make_cake_req', { act_id: String(ACTS.baking), num: 3 }));
  const result = world.service.execute(111005, request);
  const data = codec.unpack('pb_baking_make_cake_rsp', result.data).act_data;
  assert.equal(data.grids.length, 3);
  assert.equal(Number(data.res.stamina), 47);
});

test('baking order submit matches cakes and advances the order', async t => {
  const world = setup(t);
  setMiniState(world.store, 'baking:' + ACTS.baking, {
    lv: 1, stamina: 50, stamina_time: NOW, score: 0, daily_score: 0, day: 0,
    order_tid: 10001, order_time: NOW - 60, order_end: 0, finish_times: 0, continuous: 0, give_up_list: [],
    grid: [{ x: 3, y: 3, type: 1, cake_type: 3, lv: 4, clicks: 0 }], received_lv: [], batch_model: 0
  });
  const request = await world.service.decode(111012, codec.pack('pb_baking_submit_order_req', { act_id: String(ACTS.baking), pos: [{ x: 3, y: 3 }] }));
  const result = world.service.execute(111012, request);
  const data = codec.unpack('pb_baking_submit_order_rsp', result.data).act_data;
  assert.equal(Number(data.res.score), 80);
  assert.equal(data.grids.length, 0);
  // Weighted draws may select the same template again.
  assert.equal(Number(data.order.order_gen_time), NOW);
  assert.equal(Number(data.order.finish_order_times), 1);
  assert.ok(Number(data.order.cur_order_tid) > 0);
});

test('baking give up order records the order and spends the abandon item', async t => {
  const world = setup(t);
  seed(world.store, [[834702, 1]]);
  setMiniState(world.store, 'baking:' + ACTS.baking, {
    lv: 1, stamina: 50, stamina_time: NOW, score: 0, daily_score: 0, day: 0,
    order_tid: 10001, order_time: NOW, order_end: 0, finish_times: 0, continuous: 0, give_up_list: [],
    grid: [], received_lv: [], batch_model: 0
  });
  const result = world.service.execute(111006, { act_id: ACTS.baking });
  const data = codec.unpack('pb_baking_give_up_order_rsp', result.data).act_data;
  assert.equal(data.order.give_up_order_list.length, 1);
  assert.equal(Number(data.order.give_up_order_list[0].order_tid), 10001);
  assert.equal(resource(world.store, 834702), 0n);
});

test('baking timed order refresh replaces a timed order', async t => {
  const world = setup(t);
  setMiniState(world.store, 'baking:' + ACTS.baking, {
    lv: 2, stamina: 50, stamina_time: NOW, score: 0, daily_score: 0, day: 0,
    order_tid: 20003, order_time: NOW - 60, order_end: NOW + 900, finish_times: 0, continuous: 0, give_up_list: [],
    grid: [], received_lv: [], batch_model: 0
  });
  const result = world.service.execute(111013, { act_id: ACTS.baking });
  const data = codec.unpack('pb_baking_refresh_time_limit_order_rsp', result.data).act_data;
  assert.equal(Number(data.order.order_gen_time), NOW);
  assert.ok(Number(data.order.cur_order_tid) > 0);
  assert.ok(Number(data.order.order_end_time) > Number(data.order.order_gen_time));
});

test('baking board event pays the selected special award', async t => {
  const world = setup(t);
  setMiniState(world.store, 'baking:' + ACTS.baking, {
    lv: 1, stamina: 50, stamina_time: NOW, score: 0, daily_score: 0, day: 0,
    grid: [{ x: 3, y: 3, type: 4, cake_type: 8, lv: 1, clicks: 0 }], received_lv: [], batch_model: 0
  });
  const before = resource(world.store, 4371200);
  const request = await world.service.decode(111011, codec.pack('pb_baking_handle_event_req', { act_id: String(ACTS.baking), x: 3, y: 3, param1: 1 }));
  const result = world.service.execute(111011, request);
  const data = codec.unpack('pb_baking_handle_event_rsp', result.data).act_data;
  assert.equal(data.grids.length, 0);
  assert.equal(resource(world.store, 4371200), before + 5n);
});

test('spirit courtyard entrust submit consumes fruit and pays the order award', async t => {
  const world = setup(t);
  seed(world.store, [[20014100, 15]]);
  setMiniState(world.store, 'spirit:1', {
    intimacy: 0, intimacy_lv: 1, lands: [{ id: 1, crop_tid: 0, update_time: 0, mature_time: 0 }],
    entrusts: [{ uid: 1, tid: 101, lib: [101], is_public: false, is_finish: false, role_id: 100001 }],
    task_claims: [], publish_count: 0
  });
  const request = await world.service.decode(105005, codec.pack('pb_req_spirit_courtyard_submit_entrust', { uid: 1 }));
  const result = world.service.execute(105005, request);
  const decoded = codec.unpack('pb_res_spirit_courtyard_submit_entrust', result.data);
  assert.equal(decoded.role_info.entrust_task_list[0].is_finish, true);
  assert.equal(resource(world.store, 20014100), 0n);
  assert.equal(resource(world.store, 2002), 1n);
  assert.equal(resource(world.store, 101500), 50n);
});

test('spirit courtyard actions select adjacent int64 entrust uids exactly', async t => {
  const world = setup(t);
  seed(world.store, [[20014100, 15]]);
  const first = '9007199254740992';
  const second = '9007199254740993';
  setMiniState(world.store, 'spirit:1', {
    intimacy: 0, intimacy_lv: 1, lands: [{ id: 1, crop_tid: 0, update_time: 0, mature_time: 0 }],
    entrusts: [first, second].map(uid => ({
      uid, tid: 101, lib: [101], is_public: false, is_finish: false, role_id: 100001
    })),
    task_claims: [], publish_count: 0
  });
  const publish = await world.service.decode(105007, codec.pack('pb_req_spirit_courtyard_publish_collaboration', { uid: second }));
  assert.equal(codec.unpack('pb_res_spirit_courtyard_publish_collaboration', world.service.execute(105007, publish).data).entrust_info.uid, second);
  let stored = world.store.transaction((model, db) => JSON.parse(
    db.prepare('SELECT data FROM minigame_act_state WHERE act_key=?').get('spirit:1').data
  ));
  assert.deepEqual(stored.entrusts.map(entry => entry.is_public), [false, true]);

  const cancel = await world.service.decode(105013, codec.pack('pb_req_spirit_courtyard_cancel_collaboration', { uid: second }));
  assert.equal(codec.unpack('pb_res_spirit_courtyard_cancel_collaboration', world.service.execute(105013, cancel).data).entrust_info.uid, second);
  const submit = await world.service.decode(105005, codec.pack('pb_req_spirit_courtyard_submit_entrust', { uid: second }));
  const submitted = codec.unpack('pb_res_spirit_courtyard_submit_entrust', world.service.execute(105005, submit).data);
  assert.equal(submitted.role_info.entrust_task_list.find(entry => entry.uid === second).is_finish, true);
  assert.equal(Boolean(submitted.role_info.entrust_task_list.find(entry => entry.uid === first).is_finish), false);
  stored = world.store.transaction((model, db) => JSON.parse(
    db.prepare('SELECT data FROM minigame_act_state WHERE act_key=?').get('spirit:1').data
  ));
  assert.deepEqual(stored.entrusts.map(entry => entry.is_finish), [false, true]);
  assert.equal(resource(world.store, 20014100), 0n);
});

test('spirit assist, banquet and banquet award remain explicit evidence gaps', async t => {
  const world = setup(t);
  assert.throws(() => world.service.execute(105008, { uid: 1, role_id: 2 }), error => error instanceof GameError && error.code === 5);
  assert.throws(() => world.service.execute(105009, { fruit_list: [] }), error => error instanceof GameError && error.code === 5);
  assert.throws(() => world.service.execute(105015, {}), error => error instanceof GameError && error.code === 5);
});

test('spirit courtyard 105001/105002/105004/105011/105016 support CropOutput tids, hourly ticks, fruit drops, and speed items', async t => {
  let clock = 1796485700;
  const world = setup(t, { now: () => clock * 1000 });
  seed(world.store, [[10014100, 2], [819002, 3], [820002, 2]]);

  // Fresh login payload initializes lands 1 & 13 and 4 entrust orders
  const login = codec.unpack('pb_spirit_courtyard_login', world.service.spiritLoginPayload(world.store.read().state.roleId));
  assert.deepEqual(login.role_info.land_list.map(l => Number(l.id)), [1, 13]);
  assert.equal(login.role_info.entrust_task_list.length, 4);

  // Plant CropOutput.tid=801 on normal land 1 and special CropOutput.tid=10001 on land 13
  const plantReq = await world.service.decode(105001, codec.pack('pb_req_spirit_courtyard_tree_plant', {
    plant_list: [{ id: 1, tree_tid: 801 }, { id: 13, tree_tid: 10001 }]
  }));
  const plantRes = codec.unpack('pb_rsp_spirit_courtyard_tree_plant', world.service.execute(105001, plantReq).data);
  assert.equal(Number(plantRes.land.find(l => Number(l.id) === 1).crop_tid), 801);
  assert.equal(Number(plantRes.land.find(l => Number(l.id) === 13).crop_tid), 10001);
  assert.equal(resource(world.store, 10014100), 1n, 'special crop must consume its seed');
  assert.ok(plantRes.res.changes.some(c => c.tid === '10014100' && c.diff_num === '-1'));

  // Mismatched crop/land type is rejected
  const badPlant = await world.service.decode(105001, codec.pack('pb_req_spirit_courtyard_tree_plant', {
    plant_list: [{ id: 1, tree_tid: 10001 }]
  }));
  assert.throws(() => world.service.execute(105001, badPlant), error => error instanceof GameError && error.code === 311);

  // Use 2x normal speed item (819002) on land 1 -> advances 2 * 3600s and returns spent res
  const useNormal = await world.service.decode(105016, codec.pack('pb_req_spirit_courtyard_use_item', {
    item_tid: 819002, land_tid: 1, use_num: 2
  }));
  const speedNormal = codec.unpack('pb_rsp_spirit_courtyard_tree_get', world.service.execute(105016, useNormal).data);
  assert.ok(speedNormal.res.changes.some(c => c.tid === '819002' && c.diff_num === '-2'));
  assert.equal(resource(world.store, 819002), 1n);

  // Harvest land 1 -> yields 2 ticks of output + fruits, populates show_res, keeps crop 801 planted
  const harvest1 = codec.unpack('pb_rsp_spirit_courtyard_tree_get', world.service.execute(105002, { value: 1, values: [1] }).data);
  assert.equal(Number(harvest1.land.find(l => Number(l.id) === 1).crop_tid), 801, 'normal land stays planted after harvest');
  assert.ok(harvest1.show_res.length >= 2, 'harvest populates show_res including fruit drops');
  assert.ok(harvest1.show_res.some(entry => Number(entry.tid) >= 20014100 && Number(entry.tid) <= 20074100), 'normal land harvest drops entrust fruits');

  // Speed special land 13 with 820002 (43200s per item) until mature, then harvest clears land 13
  const useSpecial = await world.service.decode(105016, codec.pack('pb_req_spirit_courtyard_use_item', {
    item_tid: 820002, land_tid: 13, use_num: 2
  }));
  world.service.execute(105016, useSpecial);
  const harvest13 = codec.unpack('pb_rsp_spirit_courtyard_tree_get', world.service.execute(105002, { value: 13, values: [13] }).data);
  assert.equal(Number(harvest13.land.find(l => Number(l.id) === 13).crop_tid ?? 0), 0, 'special land clears after harvest');
  assert.ok(harvest13.show_res.length >= 1);

  // 105011 change crop on land 1 to 101 and 105004 remove via ETF list
  const changeReq = await world.service.decode(105011, codec.pack('pb_req_spirit_courtyard_tree_plant', {
    plant_list: [{ id: 1, tree_tid: 101 }]
  }));
  const changed = codec.unpack('pb_rsp_spirit_courtyard_tree_get', world.service.execute(105011, changeReq).data);
  assert.equal(Number(changed.land.find(l => Number(l.id) === 1).crop_tid ?? 0), 101);
  const removed = codec.unpack('pb_rsp_spirit_courtyard_tree_plant', world.service.execute(105004, { value: 1, values: [1] }).data);
  assert.equal(Number(removed.land.find(l => Number(l.id) === 1).crop_tid ?? 0), 0);
});

test('spirit courtyard 105014 adds intimacy exp with MSB-first BitBlock, 105003 unlocks requested land with cost, 105006 & 105010 return res', async t => {
  const world = setup(t);
  seed(world.store, [[41002, 10], [101500, 200], [10014100, 3]]);

  // Claim daily login intimacy task tid=1 (add_value=100 -> intimacy=100 -> intimacy_lv=2)
  const taskRes = codec.unpack('pb_spirit_courtyard_in_task_res', world.service.execute(105014, { value: 1, values: [1] }).data);
  assert.equal(Number(taskRes.role_info.intimacy), 100);
  assert.equal(Number(taskRes.role_info.intimacy_lv), 2);
  const bits = Buffer.from(taskRes.role_info.is_get_task_rewards, 'base64');
  assert.equal((bits[0] & 0x40) !== 0, true, 'bit 1 must be set MSB-first to match Core.BitBlock:Get(1)');
  assert.throws(() => world.service.execute(105014, { value: 1, values: [1] }), error => error instanceof GameError && error.code === 311);

  // Unlock specific land 3 (requires intimacy_lv>=2 and cost 41002 x5)
  const addLand = codec.unpack('pb_rsp_spirit_courtyard_tree_get', world.service.execute(105003, { value: 3, values: [3] }).data);
  assert.ok(addLand.land.some(l => Number(l.id) === 3));
  assert.equal(resource(world.store, 41002), 5n);
  assert.ok(addLand.res.changes.some(c => c.tid === '41002' && c.diff_num === '-5'));

  // 105006 entrust refresh with specific uid refreshes ONLY that entrust and keeps others intact
  const beforeList = taskRes.role_info.entrust_task_list;
  assert.equal(beforeList.length, 4);
  const targetUid = Number(beforeList[1].uid);
  const refreshRes = codec.unpack('pb_res_spirit_courtyard_update_task', world.service.execute(105006, { value: targetUid, values: [targetUid] }).data);
  assert.equal(Number(refreshRes.role_info.entrust_update_times), 1);
  assert.ok(refreshRes.res.changes.some(c => c.tid === '101500' && c.diff_num === '-50'));
  assert.equal(refreshRes.role_info.entrust_task_list.length, 4);
  assert.equal(String(refreshRes.role_info.entrust_task_list[0].uid), String(beforeList[0].uid));
  assert.notEqual(String(refreshRes.role_info.entrust_task_list[1].uid), String(beforeList[1].uid));
  assert.equal(String(refreshRes.role_info.entrust_task_list[2].uid), String(beforeList[2].uid));
  assert.equal(String(refreshRes.role_info.entrust_task_list[3].uid), String(beforeList[3].uid));

  // 105010 fruit merge uses ItemStage + Crop.rage + MergeNumAddW -> target level 3
  const mergeReq = await world.service.decode(105010, codec.pack('pb_req_spirit_courtyard_fruit_merge', {
    item_list: [{ key: '10014100', value: '3' }]
  }));
  const mergeRes = codec.unpack('pb_res_to_client', world.service.execute(105010, mergeReq).data);
  assert.ok(mergeRes.changes.some(c => c.tid === '10014100' && c.diff_num === '-3'));
  assert.ok(mergeRes.changes.some(c => ['10024100', '10064100', '30124100'].includes(c.tid) && c.diff_num === '1'));
});

test('homeland 110912 room clean updates house_list, refresh_time, and completes homeland daily task 1', async t => {
  const world = setup(t);
  world.service.execute(110912, { value: 1 });
  const taskRes = codec.unpack('pb_homeland_task_finish_rsp', world.service.execute(110904, { value: 1, values: [1] }).data);
  assert.deepEqual(taskRes.task_tid_list.map(Number), [1]);
  assert.equal(resource(world.store, 101500), 50n);

  seed(world.store, [[41002, 5]]);
  const lvRes = codec.unpack('pb_homeland_level_up_rsp', world.service.execute(110911, {}).data);
  assert.ok(Number(lvRes.homeland.refresh_time) > 0, 'homeland depot must set non-zero daily refresh_time');
  assert.ok(lvRes.homeland.house_list.length >= 1, 'homeland depot must populate unlocked houses');
  const room1 = lvRes.homeland.house_list[0].room_list.find(r => Number(r.room_tid) === 1);
  assert.equal(room1.is_cleaned, true);
});

test('homeland login modules 560/561/89 and homeland hook 78202/78201 preview, gather, preserve remainder, and settle on level up', async t => {
  let clock = 1796485700;
  const world = setup(t);
  world.setTime(clock);
  const roleId = world.store.read().state.roleId;

  // Module 560 (HomelandMgr) starts at level 1 with unlocked house 1 & room 1
  const mod560 = codec.unpack('pb_homeland_depot', world.service.homelandLoginPayload(roleId));
  assert.equal(Number(mod560.level), 1);
  assert.equal(mod560.house_list.length, 1);
  assert.equal(Number(mod560.house_list[0].house_tid), 1);
  assert.equal(mod560.house_list[0].room_list.length, 1);
  assert.equal(Number(mod560.house_list[0].room_list[0].room_tid), 1);

  // Module 561 (HomelandAlbumMgr) decodes cleanly
  const mod561 = codec.unpack('pb_homeland_album_role', world.service.homelandAlbumLoginPayload(roleId));
  assert.deepEqual(mod561.furniture_list, []);

  // Module 89 (HookMgr) initializes type 27 homeland_hook at stage 2700000
  const mod89 = codec.unpack('pb_hook_info', world.service.homelandHookLoginPayload(roleId));
  const hook27 = mod89.hooks.find(h => Number(h.type) === 27);
  assert.ok(hook27, 'module 89 must include homeland_hook type 27');
  assert.equal(Number(hook27.last_gather_time), clock);
  assert.deepEqual(hook27.old_stage.map(Number), [2700000]);

  // Advance 4.5 hours (16200s): lv1 rate = 8 / 28800s -> 4.5 of item 833502
  clock += 16200;
  world.setTime(clock);
  const previewReq = codec.pack('pb_hook_gather_or_preview_req', { type_list: ['27'] });
  const previewRes = world.service.tryExecuteHomelandHook(78202, previewReq);
  assert.ok(previewRes);
  const preview = codec.unpack('pb_hook_preview_rsp', previewRes.data);
  assert.equal(Number(preview.award.find(a => a.tid === '833502').num), 4);
  assert.equal(Number(preview.hook[0].last_gather_time), 1796485700, 'preview must not advance last_gather_time');
  assert.equal(Number(preview.hook[0].last_reap_time), clock, 'preview must advance last_reap_time so HomelandHookPreviewForm stops polling');
  const previewCache = preview.hook[0].cache_list.find(c => c.tid === '833502');
  assert.ok(previewCache && Math.abs(Number(previewCache.num) - 4.5) < 0.01, 'preview must populate hook[0].cache_list for HookBaseData:GetCacheAward()');

  // Repeating preview at the same timestamp must be idempotent (no double-counting)
  const previewAgain = codec.unpack('pb_hook_preview_rsp', world.service.tryExecuteHomelandHook(78202, previewReq).data);
  const previewAgainCache = previewAgain.hook[0].cache_list.find(c => c.tid === '833502');
  assert.ok(previewAgainCache && Math.abs(Number(previewAgainCache.num) - 4.5) < 0.01, 'repeated preview must not double-count');

  // Gather grants whole 4 of 833502 and preserves 0.5 remainder in cache_list
  const gatherRes = world.service.tryExecuteHomelandHook(78201, previewReq);
  const gathered = codec.unpack('pb_hook_gather_rsp', gatherRes.data);
  assert.equal(resource(world.store, 833502), 4n);
  assert.equal(Number(gathered.hooks[0].last_gather_time), clock);
  assert.equal(Number(gathered.hooks[0].last_reap_time), clock);
  const cachedRem = gathered.hooks[0].cache_list.find(c => c.tid === '833502');
  assert.ok(cachedRem && Math.abs(Number(cachedRem.num) - 0.5) < 0.01, 'fractional remainder must be preserved');

  // Login module 89 after 2h offline also settles cache_list immediately
  clock += 7200; // +2h at lv1 (+2 -> total 2.5 cached)
  world.setTime(clock);
  const reloginMod89 = codec.unpack('pb_hook_info', world.service.homelandHookLoginPayload(roleId));
  const reloginHook27 = reloginMod89.hooks.find(h => Number(h.type) === 27);
  const reloginCache = reloginHook27.cache_list.find(c => c.tid === '833502');
  assert.ok(reloginCache && Math.abs(Number(reloginCache.num) - 2.5) < 0.01, 'module 89 login must settle offline accrual into cache_list');

  // Level up 1 -> 2 -> 3 -> 4 grants Level(4).award (833502 x300, 101500 x100, 830602 x2) and settles accrued hook
  seed(world.store, [[41002, 20]]);
  clock += 3600; // +1h at lv1 (+1 -> total 3.5 cached)
  world.setTime(clock);
  world.service.execute(110911, {}); // lv 2 (cost 2)
  world.service.execute(110911, {}); // lv 3 (cost 3)
  const lv4 = codec.unpack('pb_homeland_level_up_rsp', world.service.execute(110911, {}).data); // lv 4 (cost 5, award 833502 x300)
  assert.equal(Number(lv4.homeland.level), 4);
  assert.equal(resource(world.store, 833502), 304n);
  assert.equal(resource(world.store, 830602), 2n);

  // Non-homeland hook type returns null so gateway keeps R1 fail-closed refusal
  const otherReq = codec.pack('pb_hook_gather_or_preview_req', { type_list: ['10'] });
  assert.equal(world.service.tryExecuteHomelandHook(78201, otherReq), null);
  assert.equal(world.service.tryExecuteHomelandHook(78202, otherReq), null);
});

test('BK1: baking version 2 (1101002) uses area_library=1 for 111005, supports 111007/111008/111009, syncs privilege 1410001 buy_limit_info & +10% score, and keeps 111014 inside open cells', async t => {
  const world = setup(t, {
    extraActs: { 1101002: { type: 1101, version: 2 } }
  });
  seed(world.store, [[834602, 2], [834802, 2], [834902, 2]]);

  // 1. 111005 make cake on Version 2 (area_library=1, not state.version=2) must succeed!
  const makeReq = await world.service.decode(111005, codec.pack('pb_baking_make_cake_req', { act_id: '1101002', num: 2 }));
  const makeRsp = codec.unpack('pb_baking_make_cake_rsp', world.service.execute(111005, makeReq).data);
  assert.equal(makeRsp.act_data.grids.length, 2);
  assert.equal(Number(makeRsp.act_data.res.stamina), 48);
  for (const g of makeRsp.act_data.grids) {
    assert.ok(Number(g.x) >= 3 && Number(g.x) <= 6 && Number(g.y) >= 3 && Number(g.y) <= 6);
  }

  // 2. 111014 one-key sort keeps cells inside unlocked Area 1 (3..6, 3..6), never (0,0)
  const sortReq = await world.service.decode(111014, codec.pack('pb_baking_one_key_sort_req', { act_id: '1101002' }));
  const sortRsp = codec.unpack('pb_baking_one_key_sort_rsp', world.service.execute(111014, sortReq).data);
  for (const g of sortRsp.act_data.grids) {
    assert.ok(Number(g.x) >= 3 && Number(g.x) <= 6 && Number(g.y) >= 3 && Number(g.y) <= 6);
  }

  // 3. 111007 use stamina item 834602 consumes item and restores stamina (+10 per item)
  const useItemReq = await world.service.decode(111007, codec.pack('pb_baking_use_item_req', { act_id: '1101002', num: 1 }));
  const useItemRsp = codec.unpack('pb_baking_use_item_rsp', world.service.execute(111007, useItemReq).data);
  assert.equal(Number(useItemRsp.act_data.res.stamina), 58);
  assert.equal(resource(world.store, 834602), 1n);

  // 4. 111008 cheat_tid=2 (YEAST_ITEM) spends 834902 and spawns yeast army cell (type 3, cake 6, clicks 5)
  const yeastCheatReq = await world.service.decode(111008, codec.pack('pb_baking_use_cheat_item_req', { act_id: '1101002', cheat_tid: 2 }));
  const yeastCheatRsp = codec.unpack('pb_baking_use_cheat_item_rsp', world.service.execute(111008, yeastCheatReq).data);
  assert.equal(resource(world.store, 834902), 1n);
  const yeastCell = yeastCheatRsp.act_data.grids.find(g => Number(g.cake_type_tid) === 6);
  assert.ok(yeastCell, 'cheat_tid=2 must spawn yeast army cell (cake_type_tid=6)');
  assert.equal(Number(yeastCell.grid_type), 3);
  assert.equal(Number(yeastCell.can_click_times), 5);

  // 5. 111009 clicking the yeast army cell spawns a cake and decrements clicks (5 -> 4)
  const clickReq = await world.service.decode(111009, codec.pack('pb_baking_yeast_click_req', {
    act_id: '1101002', x: Number(yeastCell.x), y: Number(yeastCell.y)
  }));
  const clickRsp = codec.unpack('pb_baking_yeast_click_rsp', world.service.execute(111009, clickReq).data);
  assert.equal(clickRsp.act_data.grids.length, yeastCheatRsp.act_data.grids.length + 1);
  const yeastAfter = clickRsp.act_data.grids.find(g => Number(g.cake_type_tid) === 6);
  assert.equal(Number(yeastAfter.can_click_times), 4);

  // 6. Seed a committed recharge_orders row for privilege 1410001 and verify buy_limit_info + 111008 cheat_tid=1 (+10% score & lv up)
  world.store.inspect(db => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS local_wallets (account_id TEXT PRIMARY KEY, role_id INTEGER NOT NULL, balance_cents INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS recharge_orders (order_id TEXT PRIMARY KEY, account_id TEXT NOT NULL, request_id TEXT, product_id INTEGER NOT NULL, price_cents INTEGER NOT NULL DEFAULT 0, payload_json TEXT, created_at TEXT, acknowledged INTEGER DEFAULT 1);
    `);
    db.prepare('INSERT OR REPLACE INTO local_wallets (account_id, role_id, balance_cents) VALUES (?, ?, 0)').run('acc-test-1', 100001);
    db.prepare('INSERT OR REPLACE INTO recharge_orders (order_id, account_id, request_id, product_id, price_cents, payload_json, created_at, acknowledged) VALUES (?, ?, ?, ?, ?, ?, ?, 1)')
      .run('ord-1410001', 'acc-test-1', 'req-1', 1410001, 6800, '{}', new Date(NOW * 1000).toISOString());
  });
  setMiniState(world.store, 'baking:1101002', {
    lv: 1, stamina: 50, stamina_time: NOW, score: 0, daily_score: 0, day: 0,
    order_tid: 10001, order_time: NOW - 60, order_end: 0, finish_times: 0, continuous: 0, give_up_list: [],
    grid: [], received_lv: [], batch_model: 0
  });
  const refreshRsp = codec.unpack('pb_baking_get_new_act_data_rsp', world.service.execute(111010, { act_id: 1101002 }).data);
  const buyEntry = refreshRsp.act_data.buy_limit_info.buy_num_list.find(e => Number(e.recharge_id) === 1410001);
  assert.ok(buyEntry && Number(buyEntry.buy_num) === 1, '1410001 purchase must populate pb_baking_act_data.buy_limit_info');
  assert.ok(Number(refreshRsp.act_data.buy_limit_info.refresh_time) > NOW);

  // cheat_tid=1 (FINISH_ORDER) spends 834802, adds 80 + 10% = 88 score, grants 834502 x88, and levels lv 1 -> 2
  const finishCheatReq = await world.service.decode(111008, codec.pack('pb_baking_use_cheat_item_req', { act_id: '1101002', cheat_tid: 1 }));
  const finishCheatRsp = codec.unpack('pb_baking_use_cheat_item_rsp', world.service.execute(111008, finishCheatReq).data);
  assert.equal(resource(world.store, 834802), 1n);
  assert.equal(Number(finishCheatRsp.act_data.res.score), 88);
  assert.equal(Number(finishCheatRsp.act_data.lv), 2);
  assert.equal(resource(world.store, 834502), 88n);
  assert.equal(Number(finishCheatRsp.act_data.order.order_gen_time), NOW);
  assert.equal(Number(finishCheatRsp.act_data.order.finish_order_times), 1);

  // 7. 111003 supports diagonal/non-adjacent drag merge and omitted proto3 zero coords
  setMiniState(world.store, 'baking:1101002', {
    lv: 2, stamina: 50, stamina_time: NOW, score: 88, daily_score: 88, day: 0,
    order_tid: 10001, order_time: NOW, order_end: 0, finish_times: 1, continuous: 1, give_up_list: [],
    grid: [
      { x: 4, y: 4, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 5, y: 3, type: 1, cake_type: 1, lv: 1, clicks: 0 }
    ], received_lv: [], batch_model: 0
  });
  const diagReq = await world.service.decode(111003, codec.pack('pb_baking_synthesize_req', { act_id: '1101002', x1: 4, y1: 4, x2: 5, y2: 3 }));
  const diagRsp = codec.unpack('pb_baking_synthesize_rsp', world.service.execute(111003, diagReq).data);
  assert.equal(diagRsp.act_data.grids.length, 1);
  assert.equal(Number(diagRsp.act_data.grids[0].cake_lv), 2);
});

test('BK2: baking 111003/111004 allow non-adjacent merges, yeast wildcard, and proto3 zero coords/model across 111002/111003/111011/111012/111015', async t => {
  const world = setup(t, { extraRunning: { 1101002: { type: 1101, version: 2 } } });
  const order = minigameTables.baking.Order.byTid.get(10001);
  const [reqCakeType, reqCakeLv] = order.cake_list[0].map(Number);

  // 1. Non-adjacent 111003 merges: diagonal (4,4)->(5,3) and across-board (5,3)->(1,0) where proto3 omits y2=0.
  setMiniState(world.store, 'baking:1101002', {
    lv: 1, stamina: 50, stamina_time: NOW, score: 0, daily_score: 0, day: 0,
    order_tid: 10001, order_time: NOW, order_end: 0, finish_times: 0, continuous: 0, give_up_list: [],
    grid: [
      { x: 4, y: 4, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 5, y: 3, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 1, y: 0, type: 1, cake_type: 1, lv: 2, clicks: 0 },
      { x: 0, y: 1, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 2, y: 2, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 3, y: 2, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 3, y: 3, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 3, y: 4, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 4, y: 2, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 4, y: 3, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 2, y: 3, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 2, y: 4, type: 1, cake_type: 1, lv: 1, clicks: 0 }
    ],
    received_lv: [], batch_model: 1
  });

  // Diagonal merge (4,4) -> (5,3) (exact live failure seq=72/73)
  const diagReq = await world.service.decode(111003, codec.pack('pb_baking_synthesize_req', {
    act_id: '1101002', x1: 4, y1: 4, x2: 5, y2: 3
  }));
  const diagRsp = codec.unpack('pb_baking_synthesize_rsp', world.service.execute(111003, diagReq).data);
  const at53 = diagRsp.act_data.grids.find(g => Number(g.x ?? 0) === 5 && Number(g.y ?? 0) === 3);
  assert.equal(Number(at53.cake_lv), 2);

  // Across-board merge (5,3) -> (1,0) where proto3 omits y2=0 (exact live failure seq=78)
  const zeroYReq = await world.service.decode(111003, codec.pack('pb_baking_synthesize_req', {
    act_id: '1101002', x1: 5, y1: 3, x2: 1, y2: 0
  }));
  assert.equal(zeroYReq.y2, undefined, 'proto3 must omit y2=0 so the test exercises real wire decoding');
  const zeroYRsp = codec.unpack('pb_baking_synthesize_rsp', world.service.execute(111003, zeroYReq).data);
  const at10 = zeroYRsp.act_data.grids.find(g => Number(g.x ?? 0) === 1 && Number(g.y ?? 0) === 0);
  assert.equal(Number(at10.cake_lv), 3);

  // Identical position is still rejected with code 1
  const sameReq = await world.service.decode(111003, codec.pack('pb_baking_synthesize_req', {
    act_id: '1101002', x1: 1, y1: 0, x2: 1, y2: 0
  }));
  assert.throws(() => world.service.execute(111003, sameReq), err => err.code === 1);

  // 2. Yeast wildcard merge (BakingActUtil.CanMerge): yeast item_type=2 merges onto common cake of same level
  const yeastRow = minigameTables.baking.CakeItem.rows.find(r => Number(r.item_type) === 2);
  if (yeastRow) {
    setMiniState(world.store, 'baking:1101002', {
      lv: 1, stamina: 50, stamina_time: NOW, score: 0, daily_score: 0, day: 0,
      order_tid: 10001, order_time: NOW, order_end: 0, finish_times: 0, continuous: 0, give_up_list: [],
      grid: [
        { x: 3, y: 3, type: 2, cake_type: Number(yeastRow.tid), lv: 2, clicks: 0 },
        { x: 5, y: 5, type: 1, cake_type: 1, lv: 2, clicks: 0 }
      ],
      received_lv: [], batch_model: 0
    });
    const yReq = await world.service.decode(111003, codec.pack('pb_baking_synthesize_req', {
      act_id: '1101002', x1: 3, y1: 3, x2: 5, y2: 5
    }));
    const yRsp = codec.unpack('pb_baking_synthesize_rsp', world.service.execute(111003, yReq).data);
    assert.equal(yRsp.act_data.grids.length, 1);
    assert.equal(Number(yRsp.act_data.grids[0].cake_type_tid), 1);
    assert.equal(Number(yRsp.act_data.grids[0].cake_lv), 3);
  }

  // 3. 111004 batch synthesize merges non-adjacent cakes anywhere on the board
  setMiniState(world.store, 'baking:1101002', {
    lv: 1, stamina: 50, stamina_time: NOW, score: 0, daily_score: 0, day: 0,
    order_tid: 10001, order_time: NOW, order_end: 0, finish_times: 0, continuous: 0, give_up_list: [],
    grid: [
      { x: 2, y: 2, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 4, y: 4, type: 1, cake_type: 1, lv: 1, clicks: 0 }
    ],
    received_lv: [], batch_model: 0
  });
  const batchReq = await world.service.decode(111004, codec.pack('pb_baking_batch_synthesize_req', { act_id: '1101002' }));
  const batchRsp = codec.unpack('pb_baking_batch_synthesize_rsp', world.service.execute(111004, batchReq).data);
  assert.equal(batchRsp.act_data.grids.length, 1);
  assert.equal(Number(batchRsp.act_data.grids[0].cake_lv), 2);
  assert.equal(batchRsp.synthesizes.length, 1);

  // 4. Proto3 zero coordinates/values on 111002 swap, 111011 event, 111012 submit_order, and 111015 model=0
  const eventRow = minigameTables.baking.SpecialEvent.rows[0];
  setMiniState(world.store, 'baking:1101002', {
    lv: 1, stamina: 50, stamina_time: NOW, score: 0, daily_score: 0, day: 0,
    order_tid: 10001, order_time: NOW, order_end: 0, finish_times: 0, continuous: 0, give_up_list: [],
    grid: [
      { x: 0, y: 0, type: 1, cake_type: reqCakeType, lv: reqCakeLv, clicks: 0 },
      { x: 0, y: 1, type: 4, cake_type: Number(eventRow.item), lv: Number(eventRow.reward_version), clicks: 0 },
      { x: 1, y: 0, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 2, y: 2, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 2, y: 3, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 2, y: 4, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 3, y: 2, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 3, y: 3, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 3, y: 4, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 4, y: 2, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 4, y: 3, type: 1, cake_type: 1, lv: 1, clicks: 0 },
      { x: 4, y: 4, type: 1, cake_type: 1, lv: 1, clicks: 0 }
    ],
    received_lv: [], batch_model: 1
  });

  // 111002 swap involving (0,0) and (1,0)
  const swapReq = await world.service.decode(111002, codec.pack('pb_baking_swap_req', {
    act_id: '1101002', x1: 0, y1: 0, x2: 1, y2: 0
  }));
  const swapRsp = codec.unpack('pb_baking_swap_rsp', world.service.execute(111002, swapReq).data);
  assert.ok(swapRsp.act_data.grids.some(g => Number(g.x ?? 0) === 1 && Number(g.y ?? 0) === 0 && Number(g.cake_type_tid) === reqCakeType));

  // 111011 handle_event at (0,1)
  const evReq = await world.service.decode(111011, codec.pack('pb_baking_handle_event_req', {
    act_id: '1101002', x: 0, y: 1, param1: 1
  }));
  const evRsp = codec.unpack('pb_baking_handle_event_rsp', world.service.execute(111011, evReq).data);
  assert.equal(evRsp.act_data.grids.some(g => Number(g.grid_type) === 4), false);

  // 111012 submit_order for cake now at (1,0) (y=0 omitted by proto3)
  if (order.cake_list.length === 1 && Number(order.cake_list[0][2]) === 1) {
    const subReq = await world.service.decode(111012, codec.pack('pb_baking_submit_order_req', {
      act_id: '1101002', pos: [{ x: 1, y: 0 }]
    }));
    const subRsp = codec.unpack('pb_baking_submit_order_rsp', world.service.execute(111012, subReq).data);
    assert.equal(Number(subRsp.act_data.order.finish_order_times), 1);
  }

  // 111015 select_batch_synthesize_model with model=0 (omitted by proto3)
  const m0Req = await world.service.decode(111015, codec.pack('pb_baking_select_batch_synthesize_model_req', {
    act_id: '1101002', model: 0
  }));
  assert.equal(m0Req.model, undefined, 'proto3 must omit model=0');
  const m0Rsp = codec.unpack('pb_baking_select_batch_synthesize_model_rsp', world.service.execute(111015, m0Req).data);
  assert.equal(Number(m0Rsp.act_data.batch_synthesize_model ?? 0), 0);
});


test('spirit courtyard auto-unlocks free lands for intimacy level and active blessings without unlocking paid lands', async t => {
  const world = setup(t);
  const futureDay = Math.floor((Date.now() / 1000 + 8 * 3600) / 86400) + 30;
  world.store.transaction((model, db) => {
    db.prepare('INSERT OR REPLACE INTO minigame_act_state (role_id,act_key,kind,data,updated_at) VALUES (?,?,?,?,?)')
      .run(model.state.roleId, 'spirit:1', 'main', JSON.stringify({
        intimacy: 100,
        intimacy_lv: 2,
        lands: [{ id: 1, crop_tid: 0, update_time: 0, mature_time: 0, fix_award_list: [] }],
        entrusts: [],
        task_claims: [],
        base_vip_expire_day: futureDay,
        high_vip_expire_day: futureDay
      }), new Date().toISOString());
  });
  const login = codec.unpack('pb_spirit_courtyard_login', world.service.spiritLoginPayload(world.store.state().roleId));
  const landIds = login.role_info.land_list.map(row => Number(row.id)).sort((a, b) => a - b);
  assert.deepEqual(landIds, [1, 2, 4, 8, 12, 13, 16]);
  assert.equal(landIds.includes(3), false, 'paid land 3 must not auto-unlock');

  // Planting on free intimacy-2 land 2 and normal-bless land 4 succeeds.
  const plantReq = await world.service.decode(105001, codec.pack('pb_req_spirit_courtyard_tree_plant', {
    plant_list: [{ id: 2, tree_tid: 101 }, { id: 4, tree_tid: 801 }]
  }));
  const planted = codec.unpack('pb_rsp_spirit_courtyard_tree_plant', world.service.execute(105001, plantReq).data);
  assert.equal(Number(planted.land.find(l => Number(l.id) === 2)?.crop_tid), 101);
  assert.equal(Number(planted.land.find(l => Number(l.id) === 4)?.crop_tid), 801);

  // Planting on locked paid land 3 still rejects with 311.
  const lockedReq = await world.service.decode(105001, codec.pack('pb_req_spirit_courtyard_tree_plant', {
    plant_list: [{ id: 3, tree_tid: 101 }]
  }));
  assert.throws(() => world.service.execute(105001, lockedReq), error => error instanceof GameError && error.code === 311);
});

test('spirit courtyard entrust generation never duplicates fruits and repairs legacy duplicate libs on login/submit', async t => {
  const world = setup(t);
  seed(world.store, [[101500, 5000]]);

  // Repeated refreshes must never emit duplicate lib tids within a single entrust.
  for (let round = 0; round < 10; round += 1) {
    const refreshed = codec.unpack('pb_res_spirit_courtyard_update_task', world.service.execute(105006, null).data);
    assert.ok(refreshed.role_info.entrust_task_list.length >= 4);
    for (const entrust of refreshed.role_info.entrust_task_list) {
      const libs = (entrust.lib_tid_list ?? []).map(Number);
      assert.equal(new Set(libs).size, libs.length, `entrust ${entrust.uid} must not duplicate lib tids: ${libs}`);
    }
  }

  // Inject legacy duplicate entrust [105, 105] (unfinished) and [105, 105] (finished).
  setMiniState(world.store, 'spirit:1', {
    intimacy: 0,
    intimacy_lv: 1,
    lands: [{ id: 1, crop_tid: 0, update_time: 0, mature_time: 0, fix_award_list: [] }],
    entrusts: [
      { uid: '8', tid: 109, lib: [105, 105], is_public: false, is_finish: false, role_id: '100001', assist_role_id: '0' },
      { uid: '9', tid: 109, lib: [105, 105], is_public: false, is_finish: true, role_id: '100001', assist_role_id: '0' }
    ],
    task_claims: [],
    publish_count: 0,
    day_update_time: Math.floor(Date.now() / 1000)
  });

  // Login payload repairs unfinished duplicate libs and persists them; finished entrust stays untouched.
  const login = codec.unpack('pb_spirit_courtyard_login', world.service.spiritLoginPayload(world.store.state().roleId));
  const repaired8 = login.role_info.entrust_task_list.find(e => String(e.uid) === '8');
  const untouched9 = login.role_info.entrust_task_list.find(e => String(e.uid) === '9');
  assert.equal(repaired8.lib_tid_list.length, 2);
  assert.equal(Number(repaired8.lib_tid_list[0]), 105);
  assert.notEqual(Number(repaired8.lib_tid_list[1]), 105);
  assert.deepEqual(untouched9.lib_tid_list.map(Number), [105, 105]);

  // Seed 15 of every lib-1 fruit (matching live role 700001) and submit entrust 8 -> succeeds instead of 301.
  seed(world.store, [
    [20014100, 15], [20024100, 15], [20034100, 15],
    [20044100, 15], [20054100, 15], [20064100, 15], [20074100, 15]
  ]);
  const submitReq = await world.service.decode(105005, codec.pack('pb_req_spirit_courtyard_submit_entrust', { uid: 8 }));
  const submitted = codec.unpack('pb_res_spirit_courtyard_submit_entrust', world.service.execute(105005, submitReq).data);
  assert.equal(submitted.role_info.entrust_task_list.find(e => String(e.uid) === '8').is_finish, true);
});
