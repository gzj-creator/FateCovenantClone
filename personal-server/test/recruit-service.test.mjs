import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createGameCodec, decodeEtf, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readRecruitHeroExclusionGroups } from '../config/recruit-hero-groups.mjs';
import { readFantasyEquipTables, readHeroTables, readLeaderEquipTables } from '../config/hero-tables.mjs';
import { grantResources } from '../game/resources.mjs';
import { createRecruitService, GUIDE_FIRST_RECRUIT_HERO_TID } from '../game/recruit-service.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';
import {
  NEW_HERO_EXCLUSIVE_GROUP,
  RECRUIT_POOL_RULES,
  availableQualityWeights,
  buildRecruitPoolCatalog,
  completedDrawCounts
} from '../game/recruit-pool-rules.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const heroTables = readHeroTables();
const fantasyEquipTables = readFantasyEquipTables();
const leaderEquipTables = readLeaderEquipTables();
const recruitHeroExclusionGroups = readRecruitHeroExclusionGroups().groups;
const capture = JSON.parse(fs.readFileSync(new URL('../fixtures/login-modules.seed.json', import.meta.url)));
const now = () => Date.UTC(2026, 9, 29, 12, 0, 0) / 1000;

function fixture() {
  return {
    version: 1,
    roleId: 100001,
    serverId: 1,
    createdAt: 1700000000,
    modules: structuredClone(capture.privateFlows.find(flow => flow.messageId === 'game:tcp-69:s2c:103').decoded[2]),
    rolePb: codec.pack('to_client_role_info', { level: 30, nick_name: Buffer.from('Recruitment Test') }).toString('base64'),
    guides: {},
    lineups: null
  };
}

function setup(t, random = () => 0) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-recruit-'));
  const databasePath = path.join(directory, 'game.sqlite'), legacyStatePath = path.join(directory, 'legacy.json');
  fs.writeFileSync(legacyStatePath, JSON.stringify(fixture()));
  let store = createGameStore({ databasePath, legacyStatePath, codec });
  const make = (override = {}) => createRecruitService({ store, codec, tables, heroTables, fantasyEquipTables, leaderEquipTables, random, now, ...override });
  let service = make();
  service.ensureLoginState();
  t.after(() => { store.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  return {
    directory,
    databasePath,
    legacyStatePath,
    get store() { return store; },
    get service() { return service; },
    make,
    reopen() {
      store.close();
      store = createGameStore({ databasePath, legacyStatePath, codec });
      service = make();
      service.ensureLoginState();
    },
    seed(id, amount = 100000) {
      store.transaction(model => {
        if (model.resources.has(String(id))) model.resources.get(String(id)).num = String(amount);
        else grantResources(model, [[id, amount]], tables);
      });
    }
  };
}

function recruitInfo(env, lib) {
  const module = new Map(env.store.state().modules.value).get(10);
  return codec.unpack('pb_hero_draw_info', rawBinary(module.value[2])).recruit_list.find(info => Number(info.draw_lib) === lib);
}

function drawInfo(env) {
  const module = new Map(env.store.state().modules.value).get(10);
  return codec.unpack('pb_hero_draw_info', rawBinary(module.value[2]));
}

function setRecruitRecord(env, record) {
  env.store.transaction(model => {
    const modules = new Map(model.state.modules.value), module = modules.get(10);
    const info = codec.unpack('pb_hero_draw_info', rawBinary(module.value[2]));
    info.recruit_list = (info.recruit_list ?? []).filter(entry =>
      Number(entry.tid) !== Number(record.tid) && Number(entry.draw_lib) !== Number(record.draw_lib)
    );
    info.recruit_list.push(record);
    module.value[2] = serializedBinary(codec.pack('pb_hero_draw_info', info));
    model.state.modules.value = [...modules];
  });
}

function loginItem(env, tid) {
  const module = new Map(env.store.state().modules.value).get(6);
  return module.value.flatMap(group => Array.isArray(group.value) ? group.value.map(item => codec.unpack('pb_res_obj', rawBinary(item))) : [])
    .find(item => Number(item.tid) === tid);
}

const roleStatistics = [...tables.CountStatistics.values()]
  .filter(row => !row.custom_login && Number(row.type) === 0);

function statisticsData(env, statTid) {
  const slot = roleStatistics.findIndex(row => Number(row.tid) === statTid) + 1;
  const module = new Map(env.store.state().modules.value).get(21);
  return codec.unpack('pb_count_statics_data', rawBinary(module.value[slot]));
}

async function decodeHeroExtra(bytes) {
  const list = await decodeEtf(Buffer.from(bytes, 'base64'));
  assert.equal(list.value.length, 1);
  return codec.unpack('hero', Buffer.from(list.value[0].value));
}

async function customStatistics(env) {
  const decoded = await decodeEtf(env.service.execute(77901, [env.store.read().state.roleId]).data);
  return decoded.value.map(item => codec.unpack('pb_count_statics_data', Buffer.from(item.value)));
}

async function statisticsPush(push) {
  const bytes = Buffer.from(push.data);
  assert.equal(bytes[0], 0x83);
  assert.equal(bytes[1], 0x6d);
  const decoded = await decodeEtf(bytes);
  return codec.unpack('pb_count_statics_send_list', Buffer.from(decoded.value));
}

function statisticsTid75(data) {
  const customTids = [...tables.CountStatistics.values()].filter(row => row.custom_login).map(row => Number(row.tid));
  return data[customTids.indexOf(75)];
}

function setPity(env, lib, value) {
  updateRecruitInfo(env, lib, info => { info.guaranteed_count = value; });
}

function updateRecruitInfo(env, lib, update) {
  env.store.transaction(model => {
    const modules = new Map(model.state.modules.value), module = modules.get(10);
    const info = codec.unpack('pb_hero_draw_info', rawBinary(module.value[2]));
    update(info.recruit_list.find(entry => Number(entry.draw_lib) === lib));
    module.value[2] = serializedBinary(codec.pack('pb_hero_draw_info', info));
    model.state.modules.value = [...modules];
  });
}

function setDrawCounts(env, counts) {
  env.store.transaction(model => {
    const modules = new Map(model.state.modules.value), module = modules.get(10);
    const info = codec.unpack('pb_hero_draw_info', rawBinary(module.value[2]));
    for (const [lib, count] of Object.entries(counts)) {
      info.recruit_list.find(entry => Number(entry.draw_lib) === Number(lib)).draw_count = count;
    }
    module.value[2] = serializedBinary(codec.pack('pb_hero_draw_info', info));
    model.state.modules.value = [...modules];
  });
}

function demigodModule(env) {
  return new Map(env.store.state().modules.value).get(518);
}

function demigodDraw(env) {
  return codec.unpack('pb_fantasy_draw', rawBinary(demigodModule(env).value[2]));
}

function demigodEquips(env) {
  return codec.unpack('pb_fantasy_equip_res', rawBinary(demigodModule(env).value[0]));
}

function updateDemigodDraw(env, update) {
  env.store.transaction(model => {
    const modules = new Map(model.state.modules.value), module = modules.get(518);
    const draw = module.value[2].value.data.length
      ? codec.unpack('pb_fantasy_draw', rawBinary(module.value[2]))
      : {};
    update(draw);
    module.value[2] = serializedBinary(codec.pack('pb_fantasy_draw', draw));
    model.state.modules.value = [...modules];
  });
}

function leaderEquipData(env) {
  const module = new Map(env.store.state().modules.value).get(175);
  return codec.unpack('pb_leader_equips_data', rawBinary(module));
}

const rejected = (action, code) => assert.throws(action, error => error.code === code);

test('fresh accounts do not inherit recruitment counters from the captured template', t => {
  const fixture = createGameFixture(t, codec, {
    prefix: 'fc-recruit-fresh-',
    seed: { freshAccount: true }
  });
  const heroModule = new Map(fixture.store.state().modules.value).get(10);
  assert.equal(rawBinary(heroModule.value[2]).length, 0);

  const service = createRecruitService({
    store: fixture.store,
    codec,
    tables,
    heroTables,
    fantasyEquipTables,
    leaderEquipTables,
    firstRecruitHeroTid: GUIDE_FIRST_RECRUIT_HERO_TID,
    random: () => 0,
    now
  });
  service.ensureLoginState();
  const draw = codec.unpack('pb_hero_draw_info', rawBinary(new Map(fixture.store.state().modules.value).get(10).value[2]));
  for (const lib of [1, 2, 3, 10]) {
    const info = draw.recruit_list.find(entry => Number(entry.draw_lib) === lib);
    assert.ok(info, `library ${lib} must exist`);
    for (const field of ['free_count', 'draw_count', 'guaranteed_count', 'high_guaranteed_count', 'daily_draw_count', 'daily_ssr_draw_num']) {
      assert.equal(Number(info[field] ?? 0), 0, `library ${lib} ${field} must start at zero`);
    }
  }
});

test('ticket purchases deduct diamonds, persist limits and reject insufficient funds', t => {
  const env = setup(t);
  env.seed(101500, 10000);
  const normal = codec.unpack('pb_draw_normal_buy_ret', env.service.execute(600, 2).data);
  assert.deepEqual(normal.res.changes.map(change => [change.tid, change.diff_num]), [['101500', '-500'], ['2002', '2']]);
  assert.deepEqual(
    codec.unpack('pb_res_obj', Buffer.from(normal.res.changes.find(change => change.tid === '2002').new_bin, 'base64')),
    { tid: '2002', num: '2' }
  );
  assert.equal(normal.buy_info.buy_max_num, 1198);
  const magic = codec.unpack('pb_draw_normal_buy_ret', env.service.execute(599, 2).data);
  assert.deepEqual(magic.res.changes.map(change => [change.tid, change.diff_num]), [['101500', '-1600'], ['4002', '2']]);
  assert.deepEqual(
    codec.unpack('pb_res_obj', Buffer.from(magic.res.changes.find(change => change.tid === '4002').new_bin, 'base64')),
    { tid: '4002', num: '2' }
  );
  assert.equal(magic.buy_info.buy_max_num, 58);
  env.reopen();
  assert.equal(env.store.read().resources.get('2002').num, '2');
  assert.equal(env.store.read().resources.get('4002').num, '2');
  assert.equal(env.store.read().resources.has('3002'), false);
  env.seed(101500, 100);
  rejected(() => env.service.execute(600, 1), 301);
  env.store.transaction(model => { model.state.recruitPurchases.normal.daily = 1200; });
  rejected(() => env.service.execute(600, 1), 305);
});

test('special ticket purchases feed the special draw library end to end', t => {
  const env = setup(t);
  env.seed(101500, 10000);
  const purchase = codec.unpack('pb_draw_normal_buy_ret', env.service.execute(599, 2).data);
  assert.deepEqual(purchase.res.changes.map(change => [change.tid, change.diff_num]), [
    ['101500', '-1600'],
    ['4002', '2']
  ]);
  assert.equal(loginItem(env, 4002).num, '2');

  const drawResult = env.service.execute(601, { draw_lib: 10, point_draw_num: 1 });
  const draw = codec.unpack('hero_draw_back', drawResult.data);
  assert.equal(draw.recruit_info.draw_lib, '10');
  assert.equal(draw.recruit_info.draw_count, 1);
  assert.equal(draw.res.changes.find(change => change.tid === '4002').diff_num, '-1');
  assert.equal(draw.res.changes.some(change => change.tid === '3002'), false);

  env.reopen();
  assert.equal(env.store.read().resources.get('4002').num, '1');
  assert.equal(loginItem(env, 4002).num, '1');
  assert.equal(env.store.read().resources.has('3002'), false);
  assert.equal(recruitInfo(env, 10).draw_count, 1);
});

test('special recruit uses the client record tid and updates its thirty-draw pity counter', t => {
  const env = setup(t, () => 0);
  env.seed(4002, 3);
  const response = codec.unpack('hero_draw_back', env.service.execute(601, { draw_lib: 10, point_draw_num: 3 }).data);
  assert.equal(Number(response.recruit_info.tid), 1011);
  assert.equal(Number(response.recruit_info.draw_lib), 10);
  assert.equal(Number(response.recruit_info.guaranteed_count), 3);
  assert.equal(Number(recruitInfo(env, 10).tid), 1011);
  assert.equal(Number(recruitInfo(env, 10).guaranteed_count), 3);
});

test('special ticket purchase encoding failure rolls back diamonds and tickets', t => {
  const env = setup(t);
  env.seed(101500, 10000);
  const before = env.store.state();
  const failing = {
    ...codec,
    pack(name, value) {
      if (name === 'pb_draw_normal_buy_ret') throw new Error('Injected purchase encoding failure');
      return codec.pack(name, value);
    }
  };
  const service = env.make({ codec: failing });
  assert.throws(() => service.execute(599, 2), /Injected purchase encoding failure/);
  assert.deepEqual(env.store.state(), before);
});

test('demigod five-ticket purchase credits tickets without drawing and survives reopen', t => {
  const env = setup(t);
  const formationBefore = structuredClone(demigodModule(env).value[1]);
  env.seed(101500, 5000);
  const result = env.service.execute(87618, [5]);
  const response = codec.unpack('pb_fantasy_equip_draw_buy_rsp', result.data);
  assert.deepEqual(response.res.changes.map(change => [change.tid, change.diff_num]), [
    ['101500', '-2000'],
    ['808002', '5']
  ]);
  const ticketAfterFive = codec.unpack('pb_res_obj', Buffer.from(response.res.changes.find(change => change.tid === '808002').new_bin, 'base64'));
  assert.equal(ticketAfterFive.tid, '808002');
  assert.equal(Number(ticketAfterFive.num ?? 0), 5);
  assert.equal(response.res.changes.some(change => change.extra), false);
  assert.equal(Number(response.draw.total_draw_times ?? 0), 0);
  assert.equal(response.draw.left_buy_times, 5);
  assert.equal(result.pushes, undefined);
  assert.equal(Number(env.store.read().resources.get('808002').num), 5);

  const persisted = demigodEquips(env);
  assert.equal(persisted.equips.length, 0);
  assert.equal(Number(persisted.max_equip_id ?? 0), 0);
  assert.deepEqual(demigodModule(env).value[1], formationBefore);

  env.reopen();
  assert.equal(Number(demigodDraw(env).total_draw_times ?? 0), 0);
  assert.equal(demigodDraw(env).left_buy_times, 5);
  assert.equal(demigodEquips(env).equips.length, 0);
  assert.deepEqual(demigodModule(env).value[1], formationBefore);
});

test('demigod purchase spends diamonds, credits one ticket and rejects a zero-ticket request', t => {
  const single = setup(t);
  single.seed(101500, 1000);
  let response = codec.unpack('pb_fantasy_equip_draw_buy_rsp', single.service.execute(87618, [1]).data);
  assert.deepEqual(response.res.changes.map(change => [change.tid, change.diff_num]), [
    ['101500', '-400'],
    ['808002', '1']
  ]);
  const ticketAfterOne = codec.unpack('pb_res_obj', Buffer.from(response.res.changes.find(change => change.tid === '808002').new_bin, 'base64'));
  assert.equal(ticketAfterOne.tid, '808002');
  assert.equal(Number(ticketAfterOne.num ?? 0), 1);
  assert.equal(Number(response.draw.total_draw_times ?? 0), 0);
  assert.equal(response.draw.left_buy_times, 9);
  assert.equal(demigodEquips(single).equips.length, 0);
  rejected(() => single.service.execute(87618, [0]), 1);

  const multi = setup(t);
  multi.seed(101500, 5000);
  response = codec.unpack('pb_fantasy_equip_draw_buy_rsp', multi.service.execute(87618, [5]).data);
  assert.deepEqual(response.res.changes.map(change => [change.tid, change.diff_num]), [
    ['101500', '-2000'],
    ['808002', '5']
  ]);
  assert.equal(Number(response.draw.total_draw_times ?? 0), 0);
  assert.equal(demigodDraw(multi).left_buy_times, 5);
});

test('demigod wishes persist and reject locked or duplicate items', t => {
  const env = setup(t);
  updateDemigodDraw(env, draw => { draw.total_draw_times = 100; });
  const wishList = [1200819, 1200919, 1201019, 1201719];
  assert.deepEqual(
    codec.unpack('pb_fantasy_draw', env.service.execute(87617, { wish_list: wishList }).data).wish_list,
    wishList
  );
  rejected(() => env.service.execute(87617, { wish_list: [1200119] }), 5);
  rejected(() => env.service.execute(87617, { wish_list: [wishList[0], wishList[0]] }), 5);
  rejected(() => env.service.execute(87617, { wish_list: [999999999] }), 5);
  assert.deepEqual(demigodDraw(env).wish_list, wishList);
});

test('demigod state migrates from metadata into module 518 and encoding failure rolls back', t => {
  const env = setup(t);
  const formationBefore = structuredClone(demigodModule(env).value[1]);
  env.store.transaction(model => {
    const modules = new Map(model.state.modules.value), module = modules.get(518);
    module.value[2] = serializedBinary(Buffer.alloc(0));
    model.state.demigodDraw = { wish_list: [], total_draw_times: 100, wish_fail_times: 2, refresh_stamp: now(), left_buy_times: 10 };
    model.state.modules.value = [...modules];
  });
  env.service.ensureLoginState();
  assert.equal(demigodDraw(env).total_draw_times, '100');
  assert.deepEqual(demigodModule(env).value[1], formationBefore);

  env.seed(101500, 5000);
  const before = env.store.state();
  const failing = {
    ...codec,
    pack(name, value) {
      if (name === 'pb_fantasy_equip_draw_buy_rsp') throw new Error('Injected demigod purchase encoding failure');
      return codec.pack(name, value);
    }
  };
  const service = env.make({ codec: failing });
  assert.throws(() => service.execute(87618, [1]), /Injected demigod purchase encoding failure/);
  assert.deepEqual(env.store.state(), before);
});

test('all four local draw libraries consume configured prices and return recruit state', t => {
  const env = setup(t);
  setDrawCounts(env, { 1: 30 });
  assert.equal(Number(recruitInfo(env, 2).daily_can_draw_num), 1000000);
  assert.equal(Number(recruitInfo(env, 10).daily_can_draw_num), 10000);
  for (const id of [2002, 3002, 4002, 401900]) env.seed(id, 10000);
  const cases = [[1, 2, 2002, '-2'], [2, 2, 3002, '-2'], [3, 2, 401900, '-200'], [10, 2, 4002, '-2']];
  for (const [lib, count, cost, expected] of cases) {
    const response = codec.unpack('hero_draw_back', env.service.execute(601, { draw_lib: lib, point_draw_num: count }).data);
    assert.equal(response.res.changes[0].tid, String(cost));
    assert.equal(response.res.changes[0].diff_num, expected);
    assert.equal(Number(response.recruit_info.draw_lib), lib);
    if (lib === 2) assert.equal(Number(response.recruit_info.daily_can_draw_num), 999998);
    if (lib === 10) assert.equal(Number(response.recruit_info.daily_can_draw_num), 9998);
    assert.equal(response.recruit_info.wish_hero_list.length, 0);
  }
  const multi = codec.unpack('hero_draw_back', env.service.execute(601, { draw_lib: 1, draw_type: 1 }).data);
  assert.equal(multi.res.changes[0].diff_num, '-10');
  rejected(() => env.service.execute(601, { draw_lib: 99, draw_type: 0 }), 5);
  rejected(() => env.service.execute(601, { draw_lib: 1, point_draw_num: 11 }), 1);
});

test('novice first adventure draw is fixed to Weier and only applies once per account', async t => {
  const env = setup(t, () => 0);
  setDrawCounts(env, { 1: 0, 2: 0, 3: 0, 10: 0 });
  env.seed(2002, 12);
  const service = env.make({ firstRecruitHeroTid: GUIDE_FIRST_RECRUIT_HERO_TID });

  const first = service.execute(601, { draw_lib: 1, point_draw_num: 1 });
  assert.equal(first.valueForLog.results[0].tid, GUIDE_FIRST_RECRUIT_HERO_TID);
  assert.equal(first.valueForLog.results[0].quality, 50);
  assert.equal(first.valueForLog.results[0].firstRecruit, true);
  assert.equal(Number(recruitInfo(env, 1).draw_count), 1);
  assert.equal(env.store.read().heroInfo.hero_list.some(hero => Number(hero.tid) === GUIDE_FIRST_RECRUIT_HERO_TID), true);

  const second = service.execute(601, { draw_lib: 1, point_draw_num: 1 });
  assert.equal(second.valueForLog.results[0].firstRecruit ?? false, false);
  assert.equal(Number(recruitInfo(env, 1).draw_count), 2);

  env.reopen();
  const afterReopen = env.make({ firstRecruitHeroTid: GUIDE_FIRST_RECRUIT_HERO_TID });
  const third = afterReopen.execute(601, { draw_lib: 1, point_draw_num: 1 });
  assert.equal(third.valueForLog.results[0].firstRecruit ?? false, false);
  assert.equal(Number(recruitInfo(env, 1).draw_count), 3);
});

test('first-recruit rule is limited to an untouched adventure account and the first card of a ten draw', t => {
  const untouched = setup(t, () => 0);
  setDrawCounts(untouched, { 1: 0, 2: 0, 3: 0, 10: 0 });
  untouched.seed(2002, 20);
  const service = untouched.make({ firstRecruitHeroTid: GUIDE_FIRST_RECRUIT_HERO_TID });
  const ten = service.execute(601, { draw_lib: 1, point_draw_num: 10 });
  assert.equal(ten.valueForLog.results.length, 10);
  assert.deepEqual(ten.valueForLog.results.map(result => result.firstRecruit ?? false), [true, false, false, false, false, false, false, false, false, false]);
  assert.equal(ten.valueForLog.results[0].tid, GUIDE_FIRST_RECRUIT_HERO_TID);
  assert.equal(Number(recruitInfo(untouched, 1).draw_count), 10);

  const usedOtherBanner = setup(t, () => 0);
  setDrawCounts(usedOtherBanner, { 1: 0, 2: 0, 3: 0, 10: 1 });
  usedOtherBanner.seed(2002, 2);
  const normal = usedOtherBanner.make({ firstRecruitHeroTid: GUIDE_FIRST_RECRUIT_HERO_TID })
    .execute(601, { draw_lib: 1, point_draw_num: 1 });
  assert.equal(normal.valueForLog.results[0].firstRecruit ?? false, false);
});

test('leader-equipment ten draw consumes tickets, returns real equipment and survives reopen', t => {
  const env = setup(t);
  env.seed(2002, 10);
  const before = leaderEquipData(env);
  const result = env.service.execute(601, { draw_lib: 116, point_draw_num: 10 });
  const response = codec.unpack('hero_draw_back', result.data);
  assert.equal(Number(response.recruit_info.draw_lib), 116);
  assert.deepEqual(response.decompose_args, []);
  assert.deepEqual(response.res.changes[0] && [response.res.changes[0].tid, response.res.changes[0].diff_num], ['2002', '-10']);

  const equipChanges = response.res.changes.slice(1);
  assert.equal(equipChanges.length, 10);
  const decoded = equipChanges.map(change => {
    assert.equal(change.diff_num, '1');
    assert.equal(change.new_num, '1');
    assert.equal(change.new_bin, change.extra);
    const equip = codec.unpack('pb_leader_equip', Buffer.from(change.new_bin, 'base64'));
    assert.equal(change.tid, equip.tid);
    assert.equal(equip.level, 1);
    // proto3 omits scalar zero values on the wire; the client treats an absent
    // star field as zero.
    assert.equal(equip.star ?? 0, 0);
    assert.equal(leaderEquipTables.LeaderEquip.get(Number(equip.tid)).grade, 1);
    return equip;
  });
  assert.equal(new Set(decoded.map(equip => equip.uid)).size, 10);
  assert.deepEqual(result.valueForLog.results.map(entry => entry.tid), decoded.map(equip => Number(equip.tid)));

  const persisted = leaderEquipData(env);
  assert.equal(persisted.equip_list.length, before.equip_list.length + 10);
  assert.deepEqual(persisted.equip_list.slice(-10), decoded);
  assert.equal(persisted.max_uid, decoded.at(-1).uid);
  assert.equal(persisted.draw_info.lv, 1);
  env.reopen();
  assert.deepEqual(leaderEquipData(env), persisted);
});

test('leader-equipment libraries 116 through 121 share a persistent forty-draw pity record', t => {
  const env = setup(t);
  env.seed(2002, 100);
  setRecruitRecord(env, { tid: 1031, draw_lib: '116', draw_count: '35', guaranteed_count: 35, high_guaranteed_count: 35 });

  let result = env.service.execute(601, { draw_lib: 116, point_draw_num: 5 });
  assert.equal(result.valueForLog.results[4].guaranteed, true);
  assert.equal(result.valueForLog.results[4].tid, 5109018);
  let record = drawInfo(env).recruit_list.find(entry => Number(entry.tid) === 1031);
  assert.equal(Number(record.draw_count), 40);
  assert.equal(Number(record.guaranteed_count ?? 0), 0);

  result = env.service.execute(601, { draw_lib: 117, point_draw_num: 5 });
  assert.equal(result.valueForLog.results.every(entry => entry.guaranteed === false), true);
  record = drawInfo(env).recruit_list.find(entry => Number(entry.tid) === 1031);
  assert.equal(Number(record.draw_lib), 117);
  assert.equal(Number(record.draw_count), 45);
  assert.equal(Number(record.guaranteed_count), 5);
  assert.equal(drawInfo(env).recruit_list.filter(entry => Number(entry.tid) === 1031).length, 1);

  env.reopen();
  record = drawInfo(env).recruit_list.find(entry => Number(entry.tid) === 1031);
  assert.equal(Number(record.draw_count), 45);
  assert.equal(Number(record.guaranteed_count), 5);
});

test('draw statistics backfill historical counts and publish both draw and achievement totals', async t => {
  const env = setup(t);
  setDrawCounts(env, { 1: 5, 2: 61 });
  env.service.ensureLoginState();
  let statistics = statisticsData(env, 1);
  assert.equal(Number(statistics.list.find(row => Number(row.id) === 1).total), 5);
  assert.equal(Number(statistics.list.find(row => Number(row.id) === 2).total), 61);
  // TID_COUNT_DRAW_ACHIEVE = 76 is a non-custom E_ROLE statistic (module 21 slot 49),
  // keyed by draw_lib so DrawAchievementMgr.GetAchievementDrawCount(2) reads id="2".
  let achieveStats = statisticsData(env, 76);
  assert.equal(Number(achieveStats.list.find(row => Number(row.id) === 1).total), 5);
  assert.equal(Number(achieveStats.list.find(row => Number(row.id) === 2).total), 61);

  env.seed(2002, 10);
  env.seed(3002, 10);
  let result = env.service.execute(601, { draw_lib: 1, point_draw_num: 2 });
  assert.equal(result.pushes.length, 2);
  assert.equal(result.pushes[0].type, 2000);
  let pushed = (await statisticsPush(result.pushes[0])).data_list[0];
  assert.equal(pushed.stat_tid, 1);
  assert.deepEqual(pushed.expand_id_list, ['1']);
  assert.equal(Number(pushed.data.list.find(row => Number(row.id) === 1).total), 7);
  let achievementPush = (await statisticsPush(result.pushes[1])).data_list[0];
  assert.equal(achievementPush.stat_tid, 76);
  assert.deepEqual(achievementPush.expand_id_list, ['1']);
  assert.equal(Number(achievementPush.data.list.find(row => Number(row.id) === 1).total), 7);
  assert.equal(Number(achievementPush.data.list.find(row => Number(row.id) === 2).total), 61);

  // Pulling on elite (lib 2) increments both stat_tid 1 and stat_tid 76 with expand_id_list=['2'].
  result = env.service.execute(601, { draw_lib: 2, point_draw_num: 10 });
  assert.equal(result.pushes.length, 2);
  pushed = (await statisticsPush(result.pushes[0])).data_list[0];
  assert.equal(pushed.stat_tid, 1);
  assert.deepEqual(pushed.expand_id_list, ['2']);
  assert.equal(Number(pushed.data.list.find(row => Number(row.id) === 2).total), 71);
  achievementPush = (await statisticsPush(result.pushes[1])).data_list[0];
  assert.equal(achievementPush.stat_tid, 76);
  assert.deepEqual(achievementPush.expand_id_list, ['2']);
  assert.equal(Number(achievementPush.data.list.find(row => Number(row.id) === 2).total), 71);
  assert.equal(Number(statisticsTid75(await customStatistics(env)).list[0].total), 78);

  env.reopen();
  statistics = statisticsData(env, 1);
  assert.equal(Number(statistics.list.find(row => Number(row.id) === 1).total), 7);
  assert.equal(Number(statistics.list.find(row => Number(row.id) === 2).total), 71);
  achieveStats = statisticsData(env, 76);
  assert.equal(Number(achieveStats.list.find(row => Number(row.id) === 1).total), 7);
  assert.equal(Number(achieveStats.list.find(row => Number(row.id) === 2).total), 71);
  assert.equal(Number(statisticsTid75(await customStatistics(env)).list[0].total), 78);
});

test('draw achievement awards validate elite progress, persist Core.BitBlock bits and reject duplicate claims', t => {
  const env = setup(t);
  // Adventure draws alone do not satisfy DrawAchievementAward[2] (elite recruitment).
  setDrawCounts(env, { 1: 111, 2: 0 });
  rejected(() => env.service.execute(662, [2001]), 305);

  setDrawCounts(env, { 1: 111, 2: 20 });
  rejected(() => env.service.execute(662, [2002]), 305);
  let response = codec.unpack('pb_res_to_client', env.service.execute(662, [2001]).data);
  assert.deepEqual(response.changes.map(change => [change.tid, change.diff_num]), [['391002', '400']]);
  let achievement = drawInfo(env).achieve_list.find(row => Number(row.tid) === 2);
  // Core.BitBlock is zero-based MSB-first: index 1 (2001 % 1000) sets bit 1 = 0x40.
  assert.equal(Buffer.from(achievement.award_state, 'base64')[0], 0x40);

  setDrawCounts(env, { 1: 111, 2: 40 });
  response = codec.unpack('pb_res_to_client', env.service.execute(662, [2002]).data);
  assert.deepEqual(response.changes.map(change => [change.tid, change.diff_num]), [['392002', '10']]);
  achievement = drawInfo(env).achieve_list.find(row => Number(row.tid) === 2);
  // Bits 1 and 2 set: 0x40 | 0x20 = 0x60.
  assert.equal(Buffer.from(achievement.award_state, 'base64')[0], 0x60);
  rejected(() => env.service.execute(662, [2001]), 305);
  rejected(() => env.service.execute(662, [9999]), 5);

  env.reopen();
  achievement = drawInfo(env).achieve_list.find(row => Number(row.tid) === 2);
  assert.equal(Buffer.from(achievement.award_state, 'base64')[0], 0x60);
  rejected(() => env.service.execute(662, [2002]), 305);
});

test('draw achievement encoding failure rolls back reward and claim state', t => {
  const env = setup(t);
  setDrawCounts(env, { 2: 20 });
  const before = env.store.state();
  const failing = {
    ...codec,
    pack(name, value) {
      if (name === 'pb_res_to_client') throw new Error('Injected achievement response failure');
      return codec.pack(name, value);
    }
  };
  assert.throws(() => env.make({ codec: failing }).execute(662, [2001]), /Injected achievement response failure/);
  assert.deepEqual(env.store.state(), before);
});

test('single draws merge into the legacy default-key draw counter', t => {
  const env = setup(t);
  setDrawCounts(env, { 1: 30 });
  updateRecruitInfo(env, 2, info => {
    info.draw_num_kv_list = [{ key: 1, value: '60' }, { value: '1' }];
  });
  env.seed(3002, 10);
  env.service.execute(601, { draw_lib: 2, point_draw_num: 1 });
  const rows = recruitInfo(env, 2).draw_num_kv_list;
  assert.equal(rows.find(row => Number(row.key ?? 0) === 1)?.value, '60');
  assert.equal(rows.find(row => Number(row.key ?? 0) === 0)?.value, '2');
});

test('pool rules use different weights, gate the limited quality-60 pool and never expose quality 70', () => {
  const catalog = buildRecruitPoolCatalog(heroTables, { excludedHeroGroups: recruitHeroExclusionGroups });
  const signatures = new Set();
  for (const lib of [1, 2, 3, 10]) {
    const pool = catalog.get(lib);
    assert.ok(pool);
    assert.equal(pool.rule.qualityWeights.some(([quality]) => quality === 70), false);
    assert.equal(pool.heroes.some(hero => hero.quality === 70), false);
    signatures.add(JSON.stringify(pool.rule.qualityWeights));
  }
  assert.equal(signatures.size, 4);
  assert.equal(catalog.get(3).rule.qualityWeights.some(([quality]) => quality === 60), false);

  const at99 = completedDrawCounts(new Map([[1, { draw_count: 50 }], [2, { draw_count: 49 }], [3, { draw_count: 0 }], [10, { draw_count: 0 }]]));
  const at100 = completedDrawCounts(new Map([[1, { draw_count: 50 }], [2, { draw_count: 50 }], [3, { draw_count: 0 }], [10, { draw_count: 0 }]]));
  assert.equal(at99.total, 99);
  assert.equal(at100.total, 100);
  for (const lib of [1]) {
    assert.equal(availableQualityWeights(catalog.get(lib).rule, at99).some(([quality]) => quality === 60), false);
    assert.equal(availableQualityWeights(catalog.get(lib).rule, at100).some(([quality]) => quality === 60), false);
  }
  // Elite pool (lib 2) keeps quality-60 weight [60, 50] for its UR wish slot once unlocked,
  // but excludes quality 60 when eligibleQualities has no quality-60 wish candidate selected.
  assert.equal(availableQualityWeights(catalog.get(2).rule, at99).some(([quality]) => quality === 60), false);
  assert.equal(availableQualityWeights(catalog.get(2).rule, at100).some(([quality]) => quality === 60), true);
  assert.equal(
    availableQualityWeights(catalog.get(2).rule, at100, { eligibleQualities: new Set([30, 40, 50]) }).some(([quality]) => quality === 60),
    false
  );
  for (const lib of [10]) {
    assert.equal(availableQualityWeights(catalog.get(lib).rule, at99).some(([quality]) => quality === 60), false);
    assert.equal(availableQualityWeights(catalog.get(lib).rule, at100).some(([quality]) => quality === 60), true);
  }
  for (const lib of [1, 2, 3]) {
    for (const tid of recruitHeroExclusionGroups.get(NEW_HERO_EXCLUSIVE_GROUP)) {
      assert.equal(catalog.get(lib).byTid.has(tid), false);
    }
  }
});

test('elite draw excludes quality 70 and cannot substitute limited heroes for quality 60', t => {
  const env = setup(t, () => 0.999999999999);
  setDrawCounts(env, { 1: 60, 2: 39, 3: 0, 10: 0 });
  setPity(env, 2, 0);
  env.seed(3002, 10);
  let result = env.service.execute(601, { draw_lib: 2, point_draw_num: 1 });
  assert.equal(result.valueForLog.results[0].quality, 50);
  setDrawCounts(env, { 1: 60, 2: 38 });
  setPity(env, 2, 29);
  result = env.service.execute(601, { draw_lib: 2, point_draw_num: 1 });
  assert.equal(result.valueForLog.results[0].quality, 50);
  assert.equal(result.valueForLog.results[0].guaranteed, true);
  setDrawCounts(env, { 1: 60, 2: 40 });
  setPity(env, 2, 0);
  result = env.service.execute(601, { draw_lib: 2, point_draw_num: 1 });
  assert.equal(result.valueForLog.results[0].quality, 50);
  assert.equal([1040101, 4040101].includes(result.valueForLog.results[0].tid), false);
  assert.equal(result.valueForLog.results.some(draw => draw.quality === 70), false);
});

test('elite unlock is enforced for new state and preserves existing progressed pools', t => {
  const fresh = setup(t);
  setDrawCounts(fresh, { 1: 0, 2: 0 });
  fresh.seed(3002, 10);
  rejected(() => fresh.service.execute(601, { draw_lib: 2, point_draw_num: 1 }), 305);
  setDrawCounts(fresh, { 1: 30 });
  const response = fresh.service.execute(601, { draw_lib: 2, point_draw_num: 1 });
  assert.equal(response.value.recruit_info.daily_draw_count, 1);

  const legacy = setup(t);
  setDrawCounts(legacy, { 1: 0, 2: 1 });
  legacy.seed(3002, 10);
  assert.doesNotThrow(() => legacy.service.execute(601, { draw_lib: 2, point_draw_num: 1 }));
});

test('elite wish selections persist per library and replace matching SSR draws', t => {
  const env = setup(t, () => 0.98);
  setDrawCounts(env, { 1: 50, 2: 50 });
  setPity(env, 2, 0);
  rejected(() => env.service.execute(642, {
    draw_lib: 2,
    choose_item_list: [{ index: 2, hero_tid: 1040101 }]
  }), 5);
  env.service.execute(642, { draw_lib: 2, choose_item_list: [{ index: 0, hero_tid: 1030101 }] });
  env.seed(3002, 10);
  const result = env.service.execute(601, { draw_lib: 2, point_draw_num: 1 });
  assert.deepEqual(result.valueForLog.results[0], {
    tid: 1030101,
    quality: 50,
    guaranteed: false,
    wishHero: true
  });
});

test('elite pity resets only when the selected target adventurer is drawn', t => {
  let roll = 0.05;
  const env = setup(t, () => roll);
  setDrawCounts(env, { 1: 50, 2: 50, 10: 0 });
  updateRecruitInfo(env, 2, info => {
    info.guaranteed_count = 4;
    info.daily_ssr_draw_num = 0;
  });
  env.service.execute(642, {
    draw_lib: 2,
    choose_item_list: [{ index: 0, hero_tid: 1030101 }]
  });
  env.seed(3002, 10);

  let result = env.service.execute(601, { draw_lib: 2, point_draw_num: 1 });
  assert.equal(result.valueForLog.results[0].quality, 30);
  assert.equal(result.valueForLog.results[0].wishHero, false);
  assert.equal(Number(result.value.recruit_info.guaranteed_count), 5);
  assert.equal(Number(result.value.recruit_info.daily_ssr_draw_num), 0);

  roll = 0.98;
  result = env.service.execute(601, { draw_lib: 2, point_draw_num: 1 });
  assert.equal(result.valueForLog.results[0].quality, 50);
  assert.equal(result.valueForLog.results[0].tid, 1030101);
  assert.equal(result.valueForLog.results[0].wishHero, true);
  assert.equal(Number(result.value.recruit_info.daily_ssr_draw_num), 1);
  assert.equal(Number(result.value.recruit_info.guaranteed_count ?? 0), 0);
});

test('elite pity continues when an SSR is drawn without a selected target', t => {
  const env = setup(t, () => 0.98);
  setDrawCounts(env, { 1: 50, 2: 50 });
  updateRecruitInfo(env, 2, info => {
    info.guaranteed_count = 4;
    info.daily_ssr_draw_num = 0;
  });
  env.seed(3002, 10);

  const result = env.service.execute(601, { draw_lib: 2, point_draw_num: 1 });
  assert.equal(result.valueForLog.results[0].quality, 50);
  assert.equal(result.valueForLog.results[0].wishHero, false);
  assert.equal(Number(result.value.recruit_info.guaranteed_count), 5);
  assert.equal(Number(result.value.recruit_info.daily_ssr_draw_num), 1);
});

test('a first recruit routes to the hero roster and a repeat converts to chips', async t => {
  const env = setup(t);
  env.seed(2002, 10);
  const before = env.store.read().heroInfo.hero_list.length;
  const chipsBefore = BigInt(env.store.read().resources.get('21100104')?.num ?? 0);
  const first = codec.unpack('hero_draw_back', env.service.execute(601, { draw_lib: 1, point_draw_num: 1 }).data);
  const [newChange] = first.res.changes.filter(change => BigInt(change.diff_num) > 0n);
  const quality = Number(heroTables.Hero.get(1010101).quality);
  const convertCount = Number(heroTables.Quality.get(quality).convert_piece_new);
  assert.deepEqual(first.res.changes.map(change => [change.tid, change.diff_num]), [['2002', '-1'], ['1010101', '1']]);
  assert.equal(newChange.new_num, '1');
  assert.deepEqual(first.decompose_args, []);
  const syncedHero = await decodeHeroExtra(newChange.extra);
  assert.equal(syncedHero.tid, '1010101');
  assert.equal(syncedHero.uid, '1010101');
  assert.equal(syncedHero.count, 1);
  assert.equal(BigInt(env.store.read().resources.get('21100104')?.num ?? 0), chipsBefore);
  assert.equal(env.store.read().heroInfo.hero_list.length, before + 1);
  const persistedHeroes = codec.unpack('pb_hero_info', rawBinary(new Map(env.store.read().state.modules.value).get(10).value[0]));
  assert.equal(persistedHeroes.hero_list.find(hero => Number(hero.tid) === 1010101)?.uid, '1010101');
  const loginHeroes = codec.unpack('pb_hero_info', rawBinary(new Map(env.store.state().modules.value).get(10).value[0]));
  const recruited = loginHeroes.hero_list.find(hero => Number(hero.tid) === 1010101);
  assert.ok(recruited);
  assert.equal(recruited.uid, recruited.tid);
  assert.equal(recruited.uid, '1010101');
  env.reopen();
  assert.equal(env.store.read().heroInfo.hero_list.find(hero => hero.tid === recruited.tid)?.uid, recruited.uid);
  const reopenedHeroes = codec.unpack('pb_hero_info', rawBinary(new Map(env.store.read().state.modules.value).get(10).value[0]));
  assert.equal(reopenedHeroes.hero_list.find(hero => Number(hero.tid) === 1010101)?.uid, '1010101');
  const second = codec.unpack('hero_draw_back', env.service.execute(601, { draw_lib: 1, point_draw_num: 1 }).data);
  const duplicate = second.res.changes.find(change => change.tid === '21100104');
  assert.equal(duplicate.diff_num, String(convertCount));
  assert.deepEqual(second.decompose_args, []);
  assert.equal(duplicate.extra, undefined);
  assert.equal(BigInt(env.store.read().resources.get('21100104').num), chipsBefore + BigInt(convertCount));
  assert.equal(env.store.read().heroInfo.hero_list.length, before + 1);
});

test('ten draws produce exactly one hero or chip card per pull, including repeats in the batch', async t => {
  const env = setup(t);
  env.seed(2002, 10);
  const owned = new Set(env.store.read().heroInfo.hero_list.map(hero => Number(hero.tid)));
  const result = env.service.execute(601, { draw_lib: 1, point_draw_num: 10 });
  const response = codec.unpack('hero_draw_back', result.data);
  const cardChanges = response.res.changes.filter(change => BigInt(change.diff_num) > 0n);
  assert.equal(cardChanges.length, 10);
  const newlyOwned = [];
  for (const [index, change] of cardChanges.entries()) {
    const { tid, quality } = result.valueForLog.results[index];
    if (!owned.has(tid)) {
      assert.equal(change.tid, String(tid));
      assert.equal(change.diff_num, '1');
      assert.equal((await decodeHeroExtra(change.extra)).uid, String(tid));
      owned.add(tid);
      newlyOwned.push(String(tid));
    } else {
      assert.equal(Number(tables.Chip.get(Number(change.tid))?.point_item), tid);
      assert.equal(change.diff_num, String(heroTables.Quality.get(quality).convert_piece_new));
      assert.equal(change.extra, undefined);
    }
  }
  assert.ok(newlyOwned.length > 0 && newlyOwned.length < cardChanges.length);
  assert.deepEqual(result.valueForLog.newHeroes, newlyOwned);
  assert.deepEqual(response.decompose_args, []);
});

test('pity persists across reopen and forces a quality-five hero at the configured threshold', async t => {
  const env = setup(t, () => 0);
  env.seed(2002, 10);
  setPity(env, 1, 49);
  const response = codec.unpack('hero_draw_back', env.service.execute(601, { draw_lib: 1, point_draw_num: 1 }).data);
  const heroChange = response.res.changes.find(change => change.extra);
  const hero = await decodeHeroExtra(heroChange.extra);
  assert.ok(heroTables.Hero.get(Number(hero.tid)).quality >= 50);
  assert.equal(Number(response.recruit_info.guaranteed_count ?? 0), 0);
  env.reopen();
  assert.equal(Number(recruitInfo(env, 1).guaranteed_count ?? 0), 0);
});

test('draw encoding failure rolls back costs, heroes and recruit state', t => {
  const env = setup(t);
  env.seed(2002, 10);
  const before = env.store.state();
  const failing = {
    ...codec,
    pack(name, value) {
      if (name === 'hero_draw_back') throw new Error('Injected recruit encoding failure');
      return codec.pack(name, value);
    }
  };
  const service = env.make({ codec: failing });
  assert.throws(() => service.execute(601, { draw_lib: 1, point_draw_num: 1 }), /Injected recruit encoding failure/);
  assert.deepEqual(env.store.state(), before);
});

test('statistics push encoding failure rolls back the entire draw', t => {
  const env = setup(t);
  env.seed(2002, 10);
  const before = env.store.state();
  const failing = {
    ...codec,
    pack(name, value) {
      if (name === 'pb_count_statics_send_list') throw new Error('Injected statistics push failure');
      return codec.pack(name, value);
    }
  };
  const service = env.make({ codec: failing });
  assert.throws(() => service.execute(601, { draw_lib: 1, point_draw_num: 1 }), /Injected statistics push failure/);
  assert.deepEqual(env.store.state(), before);
});

test('wish selection uses the client exchange catalog for adventure and elite pools', t => {
  const env = setup(t);
  const setRechargeAndOpenTime = (totalAmount, openTime) => {
    env.store.transaction(model => {
      const modules = new Map(model.state.modules.value);
      const m1 = modules.get(1);
      if (Array.isArray(m1)) m1[4] = openTime;
      else if (Array.isArray(m1?.value)) m1.value[4] = openTime;
      const m19 = modules.get(19);
      const login = m19 ? codec.unpack('res_recharge_login', rawBinary(m19)) : {};
      login.total_amount = totalAmount;
      modules.set(19, serializedBinary(codec.pack('res_recharge_login', login)));
      model.state.modules.value = [...modules];
    });
  };
  setRechargeAndOpenTime(0, 1795122000);
  // Both pools start locked below their FunOpen thresholds (lib 2: normal >= 30, lib 1: normal >= 100).
  rejected(() => env.service.execute(642, { draw_lib: 2, choose_item_list: [{ index: 1, hero_tid: 1030101 }] }), 305);
  rejected(() => env.service.execute(642, { draw_lib: 1, choose_item_list: [{ index: 1, hero_tid: 1030101 }] }), 305);

  // FunOpen 1243 (955132601225): normal draw >= 30 unlocks elite (lib 2) SSR wish slots 1 & 2 immediately,
  // while DrawExchangeSlot 3 (quality 60, 419271000003) still requires elite draw >= 100.
  setDrawCounts(env, { 1: 41, 2: 0 });
  rejected(() => env.service.execute(642, { draw_lib: 1, choose_item_list: [{ index: 1, hero_tid: 1030101 }] }), 305);
  rejected(() => env.service.execute(642, {
    draw_lib: 2,
    choose_item_list: [{ index: 1, hero_tid: 1030601 }, { index: 3, hero_tid: 2040201 }]
  }), 305);
  let response = codec.unpack('pb_hero_recruit', env.service.execute(642, {
    draw_lib: 2,
    choose_item_list: [
      { index: 1, hero_tid: 1030601 },
      { index: 2, hero_tid: 3030501 }
    ]
  }).data);
  assert.deepEqual(response.wish_hero_list.map(item => item.tid), ['1030601', '3030501']);

  // FunOpen 1228 (955132601228) counts only normal (lib 1) draws, not total draws across pools.
  setDrawCounts(env, { 1: 50, 2: 50 });
  rejected(() => env.service.execute(642, { draw_lib: 1, choose_item_list: [{ index: 1, hero_tid: 1030101 }] }), 305);

  // Normal draw >= 100 with 0 recharge on a modern server unlocks NormalDrawWishCell 1 only.
  setDrawCounts(env, { 1: 100, 2: 50 });
  rejected(() => env.service.execute(642, {
    draw_lib: 1,
    choose_item_list: [
      { index: 1, hero_tid: 1030601 },
      { index: 2, hero_tid: 3030501 }
    ]
  }), 305);
  response = codec.unpack('pb_hero_recruit', env.service.execute(642, {
    draw_lib: 1,
    choose_item_list: [{ index: 1, hero_tid: 1030601 }]
  }).data);
  assert.deepEqual(response.wish_hero_list.map(item => item.tid), ['1030601']);

  // MethodScript 306289200002 unlocks NormalDrawWishCell 2 at 300 normal draws or >= 10000 cents recharge.
  setRechargeAndOpenTime(10000, 1795122000);
  rejected(() => env.service.execute(642, {
    draw_lib: 1,
    choose_item_list: [
      { index: 1, hero_tid: 1030601 },
      { index: 2, hero_tid: 3030501 },
      { index: 3, hero_tid: 4030601 }
    ]
  }), 305);
  response = codec.unpack('pb_hero_recruit', env.service.execute(642, {
    draw_lib: 1,
    choose_item_list: [
      { index: 1, hero_tid: 1030601 },
      { index: 2, hero_tid: 3030501 }
    ]
  }).data);
  assert.deepEqual(response.wish_hero_list.map(item => item.tid), ['1030601', '3030501']);

  // MethodScript 955132601241 unlocks NormalDrawWishCell 3 at >= 50000 cents recharge;
  // HeroDrawNewBucketListForm._HandleNormalDrawWishCache sends all 3 slots in 642.
  setRechargeAndOpenTime(50000, 1795122000);
  response = codec.unpack('pb_hero_recruit', env.service.execute(642, {
    draw_lib: 1,
    choose_item_list: [
      { index: 1, hero_tid: 1030601 },
      { index: 2, hero_tid: 3030501 },
      { index: 3, hero_tid: 4030601 }
    ]
  }).data);
  assert.deepEqual(response.wish_hero_list.map(item => item.tid), ['1030601', '3030501', '4030601']);
  response = codec.unpack('pb_hero_recruit', env.service.execute(642, {
    draw_lib: 1,
    choose_item_list: [
      { index: 1, hero_tid: 1030601 },
      { index: 2, hero_tid: 3030501 },
      { index: 3, hero_tid: 1030601 }
    ]
  }).data);
  assert.deepEqual(response.wish_hero_list.map(item => item.tid), ['1030601', '3030501', '4030601']);
  rejected(() => env.service.execute(642, {
    draw_lib: 1,
    choose_item_list: [
      { index: 1, hero_tid: 1030601 },
      { index: 2, hero_tid: 3030501 },
      { index: 3, hero_tid: 4030601 },
      { index: 4, hero_tid: 2030601 }
    ]
  }), 5);

  // Clear slot 3 so extra_wish_list (657) can independently test non-overlapping extra wish behavior.
  env.service.execute(642, {
    draw_lib: 1,
    choose_item_list: [
      { index: 1, hero_tid: 1030601 },
      { index: 2, hero_tid: 3030501 }
    ]
  });
  rejected(() => env.service.execute(657, {
    draw_lib: 1,
    choose_item_list: [
      { index: 0, hero_tid: 4030601 },
      { index: 1, hero_tid: 2030601 }
    ]
  }), 5);
  response = codec.unpack('pb_hero_recruit', env.service.execute(657, {
    draw_lib: 1,
    choose_item_list: [{ index: 0, hero_tid: 4030601 }]
  }).data);
  assert.deepEqual(response.extra_wish_list.map(item => item.tid), ['4030601']);
  response = codec.unpack('pb_hero_recruit', env.service.execute(642, {
    draw_lib: 1,
    choose_item_list: [{ index: 1, hero_tid: 4030601 }]
  }).data);
  assert.deepEqual(response.wish_hero_list.map(item => item.tid), ['1030601', '3030501']);
  response = codec.unpack('pb_hero_recruit', env.service.execute(643, [1, 1]).data);
  assert.deepEqual(response.wish_hero_list.map(item => item.tid), ['3030501']);

  // Elite draw >= 100 unlocks DrawExchangeSlot 3 (quality 60 UR 2040201).
  setDrawCounts(env, { 1: 100, 2: 100 });
  response = codec.unpack('pb_hero_recruit', env.service.execute(642, {
    draw_lib: 2,
    choose_item_list: [
      { index: 1, hero_tid: 1030601 },
      { index: 2, hero_tid: 3030501 },
      { index: 3, hero_tid: 2040201 }
    ]
  }).data);
  assert.deepEqual(response.wish_hero_list.map(item => item.tid), ['1030601', '3030501', '2040201']);
  rejected(() => env.service.execute(642, {
    draw_lib: 2,
    choose_item_list: [
      { index: 1, hero_tid: 1030101 },
      { index: 2, hero_tid: 1030201 },
      { index: 3, hero_tid: 1030301 }
    ]
  }), 5);
  rejected(() => env.service.execute(642, {
    draw_lib: 2,
    choose_item_list: [{ index: 3, hero_tid: 1040101 }]
  }), 5);
  rejected(() => env.service.execute(642, {
    draw_lib: 2,
    choose_item_list: [{ index: 1, hero_tid: 5040601 }]
  }), 5);
  response = codec.unpack('pb_hero_recruit', env.service.execute(657, {
    draw_lib: 2,
    choose_item_list: [{ index: 1, hero_tid: 2030101 }]
  }).data);
  assert.equal(response.extra_wish_list[0].tid, '2030101');
  response = codec.unpack('pb_hero_recruit', env.service.execute(643, [2, 1]).data);
  assert.deepEqual(response.wish_hero_list.map(item => item.tid), ['3030501', '2040201']);
  response = codec.unpack('pb_hero_recruit', env.service.execute(658, [2, 1]).data);
  assert.equal(response.extra_wish_list.length, 0);
  // 651/652/673 are covered by test/hero-support-service.test.mjs.
});

test('elite wish works immediately after 30 adventure draws and participates in targeted draws', t => {
  const env = setup(t, () => 0.98);
  setDrawCounts(env, { 1: 41, 2: 0 });
  setPity(env, 2, 0);
  const chosen = codec.unpack('pb_hero_recruit', env.service.execute(642, {
    draw_lib: 2,
    choose_item_list: [
      { index: 1, hero_tid: 1030101 },
      { index: 2, hero_tid: 3030501 }
    ]
  }).data);
  assert.deepEqual(chosen.wish_hero_list.map(item => item.tid), ['1030101', '3030501']);
  env.reopen();
  assert.deepEqual(recruitInfo(env, 2).wish_hero_list.map(item => item.tid), ['1030101', '3030501']);

  env.seed(3002, 10);
  const result = env.service.execute(601, { draw_lib: 2, point_draw_num: 1 });
  assert.equal(result.valueForLog.results[0].quality, 50);
  assert.equal(result.valueForLog.results[0].wishHero, true);
  assert.ok([1030101, 3030501].includes(result.valueForLog.results[0].tid));

  // Legacy account with existing elite progress (adventure=0, elite=1) can also set elite SSR wish.
  const legacy = setup(t);
  setDrawCounts(legacy, { 1: 0, 2: 1 });
  const legacyResp = codec.unpack('pb_hero_recruit', legacy.service.execute(642, {
    draw_lib: 2,
    choose_item_list: [{ index: 1, hero_tid: 1030101 }]
  }).data);
  assert.deepEqual(legacyResp.wish_hero_list.map(item => item.tid), ['1030101']);
});

test('adventure wish can target a client-listed hero outside the random pool', t => {
  const env = setup(t, () => 0.99);
  setDrawCounts(env, { 1: 100, 2: 0 });
  env.service.execute(642, {
    draw_lib: 1,
    choose_item_list: [{ index: 1, hero_tid: 1030601 }]
  });
  env.seed(2002, 10);

  const result = env.service.execute(601, { draw_lib: 1, point_draw_num: 1 });
  assert.deepEqual(result.valueForLog.results[0], {
    tid: 1030601,
    quality: 50,
    guaranteed: false,
    wishHero: true
  });
  assert.equal(codec.unpack('pb_hero_recruit', env.service.execute(642, {
    draw_lib: 1,
    choose_item_list: []
  }).data).wish_hero_list.length, 0);
});

test('extra wishes participate in targeted draws and record satisfaction', t => {
  const env = setup(t, () => 0);
  setDrawCounts(env, { 1: 100, 2: 0 });
  env.service.execute(657, {
    draw_lib: 1,
    choose_item_list: [{ index: 0, hero_tid: 3030501 }]
  });
  env.seed(2002, 10);
  setPity(env, 1, 49);

  const result = env.service.execute(601, { draw_lib: 1, point_draw_num: 1 });
  assert.deepEqual(result.valueForLog.results[0], {
    tid: 3030501,
    quality: 50,
    guaranteed: true,
    wishHero: true
  });
  const info = recruitInfo(env, 1);
  assert.equal(info.wish_hero_list.length, 0);
  assert.equal(Number(info.extra_wish_list[0].draw_num), 1);
  env.reopen();
  assert.equal(Number(recruitInfo(env, 1).extra_wish_list[0].draw_num), 1);
});

test('adventure recruit wish slots cap at 1 fulfillment per game day, reset at 05:00, and heal legacy stale draw_num (R9)', t => {
  // Day 1: 2027-01-01 10:00:00 CST (02:00:00 UTC) -> gameDay = 2027-01-01 05:00 CST
  let clock = 1798768800;
  const env = setup(t, () => 0);
  const makeAt = () => env.make({ random: () => 0, now: () => clock });
  let service = makeAt();
  setDrawCounts(env, { 1: 300, 2: 0 });
  service.execute(642, {
    draw_lib: 1,
    choose_item_list: [
      { index: 1, hero_tid: 4030501 },
      { index: 2, hero_tid: 4030401 }
    ]
  });
  env.seed(2002, 20);

  // First guaranteed SSR fulfills slot 1 (4030501) -> draw_num = 1.
  setPity(env, 1, 49);
  const first = service.execute(601, { draw_lib: 1, point_draw_num: 1 });
  assert.equal(first.valueForLog.results[0].tid, 4030501);
  assert.equal(first.valueForLog.results[0].wishHero, true);
  assert.deepEqual(
    recruitInfo(env, 1).wish_hero_list.map(item => [item.tid, Number(item.draw_num ?? 0)]),
    [['4030501', 1], ['4030401', 0]]
  );

  // Second guaranteed SSR same day skips fulfilled slot 1 and fulfills slot 2 (4030401) -> draw_num = 1.
  setPity(env, 1, 49);
  const second = service.execute(601, { draw_lib: 1, point_draw_num: 1 });
  assert.equal(second.valueForLog.results[0].tid, 4030401);
  assert.equal(second.valueForLog.results[0].wishHero, true);
  assert.deepEqual(
    recruitInfo(env, 1).wish_hero_list.map(item => [item.tid, Number(item.draw_num ?? 0)]),
    [['4030501', 1], ['4030401', 1]]
  );

  // Third guaranteed SSR same day has no unfulfilled wish slot left -> wishHero=false, draw_num stays capped at 1.
  setPity(env, 1, 49);
  const third = service.execute(601, { draw_lib: 1, point_draw_num: 1 });
  assert.equal(third.valueForLog.results[0].wishHero, false);
  assert.deepEqual(
    recruitInfo(env, 1).wish_hero_list.map(item => [item.tid, Number(item.draw_num ?? 0)]),
    [['4030501', 1], ['4030401', 1]]
  );

  // Next game day after 05:00 CST (2027-01-02 06:00:00 CST = 1798840800): login resets wish draw_num to 0.
  clock = 1798840800;
  service = makeAt();
  service.ensureLoginState();
  assert.deepEqual(
    recruitInfo(env, 1).wish_hero_list.map(item => [item.tid, Number(item.draw_num ?? 0)]),
    [['4030501', 0], ['4030401', 0]]
  );

  // Legacy save healing: daily_flush_time already rolled to today (UTC 00:00) with daily_draw_count=0 but stale draw_num>0.
  env.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const mod10 = modules.get(10);
    const drawInfo = codec.unpack('pb_hero_draw_info', rawBinary(mod10.value[2]));
    const lib1 = drawInfo.recruit_list.find(row => Number(row.draw_lib) === 1);
    lib1.daily_flush_time = 1798848000;
    lib1.daily_draw_count = 0;
    lib1.daily_ssr_draw_num = 0;
    lib1.wish_hero_list[0].draw_num = 3;
    lib1.wish_hero_list[1].draw_num = 1;
    mod10.value[2] = serializedBinary(codec.pack('pb_hero_draw_info', drawInfo));
    model.state.modules.value = [...modules];
  });
  clock = 1798856000; // 2027-01-02 10:13:20 CST
  service = makeAt();
  service.ensureLoginState();
  assert.deepEqual(
    recruitInfo(env, 1).wish_hero_list.map(item => [item.tid, Number(item.draw_num ?? 0)]),
    [['4030501', 0], ['4030401', 0]]
  );
});

test('elite recruit quality-60 UR wish hero drops at configured weight when selected and unlocked (R10)', t => {
  // Random = 0.999 lands in the final quality-60 weight bucket ([60, 50]) for both normal and guaranteed draws.
  const env = setup(t, () => 0.999);
  setDrawCounts(env, { 1: 100, 2: 120 });
  env.service.execute(642, {
    draw_lib: 2,
    choose_item_list: [
      { index: 1, hero_tid: 4030501 },
      { index: 2, hero_tid: 4030401 },
      { index: 3, hero_tid: 2040201 }
    ]
  });
  env.seed(3002, 10);

  // Normal pull hitting quality-60 bucket drops UR wish 2040201.
  setPity(env, 2, 0);
  const normal = env.service.execute(601, { draw_lib: 2, point_draw_num: 1 });
  assert.equal(normal.valueForLog.results[0].tid, 2040201);
  assert.equal(normal.valueForLog.results[0].quality, 60);
  assert.equal(normal.valueForLog.results[0].wishHero, true);

  // Guaranteed pity pull hitting quality-60 bucket (50 / 450 = 11.11%) also drops UR wish 2040201.
  setPity(env, 2, 29);
  const pity = env.service.execute(601, { draw_lib: 2, point_draw_num: 1 });
  assert.equal(pity.valueForLog.results[0].tid, 2040201);
  assert.equal(pity.valueForLog.results[0].quality, 60);
  assert.equal(pity.valueForLog.results[0].guaranteed, true);
  assert.equal(pity.valueForLog.results[0].wishHero, true);
  assert.equal(Number(recruitInfo(env, 2).wish_hero_list.find(item => item.tid === '2040201')?.draw_num ?? 0), 2);
});

test('demigod ticket purchase 87618 accepts quantities up to buy_daily_max_num (e.g. 10) instead of capping at 5 (DG6)', t => {
  const env = setup(t);
  env.seed(101500, 100000);
  const result = env.service.execute(87618, 10);
  assert.equal(result.valueForLog.buyCount, 10);
  assert.equal(result.valueForLog.leftBuyTimes, 0);
  const rsp = codec.unpack('pb_fantasy_equip_draw_buy_rsp', result.data);
  assert.equal(Number(rsp.draw.left_buy_times ?? 0), 0);
  // Buying again after exhausting daily limit rejects with 305 (not err 1)
  rejected(() => env.service.execute(87618, 1), 305);
});
