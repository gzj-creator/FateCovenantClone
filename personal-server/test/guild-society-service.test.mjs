import { finishGuildTask, progressSpecialTask } from '../game/guild-active.mjs';
﻿import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameCodec, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createGuildSocietyService, GUILD_SOCIETY_COMMANDS as C } from '../game/guild-society-service.mjs';
import { grantResources } from '../game/resources.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const serverOpenedAt = Date.parse('2026-10-24T05:00:00+08:00') / 1000;
const fixedNow = Date.UTC(2026, 9, 26, 0, 0, 0);
const ACTOR = 100001;
const MODULE = 24;

function writeLogin(store, login) {
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(MODULE, serializedBinary(codec.pack('pb_res_guild_login', login)));
    model.state.modules.value = [...modules];
  });
}

function readLogin(store) {
  const login = codec.unpack('pb_res_guild_login', rawBinary(new Map(store.state().modules.value).get(MODULE)));
  login.guildId = String(login.guildId ?? '0');
  login.guild_applies = login.guild_applies ?? [];
  return login;
}

function mutateLogin(store, fn) {
  const login = readLogin(store);
  fn(login);
  writeLogin(store, login);
  return login;
}

function setup(t, options = {}) {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-guild-society-', serverOpenedAt });
  writeLogin(fixture.store, { guildId: '0', last_leave_time: 0, guild_applies: [] });
  if (options.diamonds !== false) {
    const diamonds = options.diamonds ?? 1600;
    fixture.store.transaction(model => {
      const existing = Number(model.resources.get('101500')?.num ?? 0);
      if (diamonds > existing) {
        grantResources(model, [[101500, diamonds - existing]], tables, { codec });
      } else if (model.resources.has('101500')) {
        model.resources.get('101500').num = String(diamonds);
      }
    });
  }
  let now = options.now ?? fixedNow;
  let service = createGuildSocietyService({
    store: fixture.store,
    codec: options.codec ?? codec,
    tables,
    serverOpenedAt,
    now: () => now,
    logger: options.logger
  });
  return {
    fixture,
    get store() { return fixture.store; },
    get service() { return service; },
    setNow(value) { now = value; },
    reopen(next = {}) {
      const store = fixture.open();
      service = createGuildSocietyService({
        store,
        codec: next.codec ?? options.codec ?? codec,
        tables,
        serverOpenedAt,
        now: () => next.now ?? now,
        logger: options.logger
      });
      return service;
    }
  };
}

function directoryRow(store, guildId) {
  return store.inspect(db => db.prepare('SELECT * FROM guild_directory WHERE guild_id=?').get(Number(guildId)));
}

function seedDirectory(store, guildId, name, extra = {}) {
  store.inspect(db => db.prepare(
    'INSERT INTO guild_directory (guild_id,name,badge,level,active,audit_type,level_limit,power_limit,leader_role_id,member_count,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)'
  ).run(guildId, name, extra.badge ?? 1, extra.level ?? 2, extra.active ?? 7, extra.audit_type ?? 1,
    extra.level_limit ?? 1, extra.power_limit ?? 0, extra.leader_role_id ?? 200002, extra.member_count ?? 4, '2026-01-01', '2026-01-01'));
}

test('21001 create deducts 800 diamonds, returns res/sundry, and seeds module 24, directory and log', t => {
  const harness = setup(t, { diamonds: 1000 });
  seedDirectory(harness.store, 900002, 'Rival');
  const created = harness.service.execute(C.create, { name: 'Test Guild', badge: 3, notice: 'hello' });
  assert.equal(created.value.name, 'Test Guild');
  assert.equal(created.value.memberCount, 1);
  assert.equal(created.value.costDiamond, 800);
  const back = codec.unpack('pb_guild_create_back', created.data);
  assert.equal(back.guild.name, 'Test Guild');
  assert.equal(Number(back.sundry?.day_refresh_stamp ?? 0) > 0, true);
  assert.equal(Number(back.sundry?.can_create_stamp ?? 0), 0);
  const diamondChange = (back.res?.changes ?? []).find(c => String(c.tid) === '101500');
  assert.equal(diamondChange?.diff_num, '-800');
  assert.equal(diamondChange?.new_num, '200');
  const guildId = created.value.guildId;
  const login = readLogin(harness.store);
  assert.equal(login.guildId, guildId);
  assert.equal(login.guild.name, 'Test Guild');
  assert.deepEqual(login.guild.member_list.map(m => [String(m.role_id), Number(m.job)]), [[String(ACTOR), 1]]);
  const row = directoryRow(harness.store, guildId);
  assert.equal(row.name, 'Test Guild');
  assert.equal(Number(row.member_count), 1);
  assert.equal(Number(harness.store.inspect(db => db.prepare('SELECT COUNT(*) AS c FROM guild_logs WHERE guild_id=? AND log_key=?').get(Number(guildId), 'create').c)), 1);

  // A second create is rejected as a duplicate, and names are unique.
  assert.throws(() => harness.service.execute(C.create, { name: 'Second' }), error => error.code === 310);
});

test('21001 rejects creation when diamonds are below 800 and leaves guild state empty', t => {
  const harness = setup(t, { diamonds: 799 });
  assert.throws(() => harness.service.execute(C.create, { name: 'Poor Guild', badge: 1, notice: '' }), error => error.code === 301);
  assert.equal(readLogin(harness.store).guildId, '0');
  assert.equal(Number(harness.store.inspect(db => db.prepare('SELECT COUNT(*) AS c FROM guild_directory').get().c)), 0);
});

test('21001 rejects names already taken by another guild', t => {
  const harness = setup(t);
  seedDirectory(harness.store, 900002, 'Taken');
  assert.throws(() => harness.service.execute(C.create, { name: 'Taken' }), error => error.code === 310);
  assert.throws(() => harness.service.execute(C.create, { name: 'x' }), error => error.code === 1);
  assert.equal(readLogin(harness.store).guildId, '0');
});

test('21002 apply, 21003 accept and 21004/21012 recommendations project the real inbox', t => {
  const harness = setup(t);
  seedDirectory(harness.store, 900002, 'Rival', { active: 9 });
  harness.service.execute(C.applyJoin, [900002]);
  assert.deepEqual(readLogin(harness.store).guild_applies, ['900002']);
  assert.equal(Number(harness.store.inspect(db => db.prepare('SELECT COUNT(*) AS c FROM guild_apply_inbox WHERE guild_id=?').get(900002).c)), 1);
  assert.throws(() => harness.service.execute(C.applyJoin, [900002]), error => error.code === 310);
  assert.throws(() => harness.service.execute(C.applyJoin, [999999]), error => error.code === 5);

  const recommend = codec.unpack('pb_res_recommends', harness.service.execute(C.recommends).data);
  assert.deepEqual(recommend.guild_infos.map(row => String(row.id ?? row.guild_id)), ['900002']);
  const search = codec.unpack('pb_res_recommends', harness.service.execute(C.search, ['name', 'Riv']).data);
  assert.deepEqual(search.guild_infos.map(row => String(row.id ?? row.guild_id)), ['900002']);

  // Creating a fresh guild clears the application ledger, then approvals add members.
  harness.service.execute(C.create, { name: 'Home' });
  assert.deepEqual(readLogin(harness.store).guild_applies, []);
  harness.store.inspect(db => db.prepare('INSERT INTO guild_apply_inbox(guild_id,role_id,apply_time) VALUES (?,?,?)')
    .run(Number(readLogin(harness.store).guildId), 100002, 1));
  const handled = harness.service.execute(C.handleApplies, { agree: true, applies: [100002] });
  assert.equal(handled.value.processed, 1);
  assert.equal(handled.value.members, 2);
  const owned = Number(readLogin(harness.store).guildId);
  assert.equal(Number(harness.store.inspect(db => db.prepare('SELECT COUNT(*) AS c FROM guild_apply_inbox WHERE guild_id=?').get(owned).c)), 0);
  const members = readLogin(harness.store).guild.member_list.map(m => String(m.role_id));
  assert.ok(members.includes('100002'));
});

test('21016 contribute and 21015 recruit bump the daily counters and guild activity', t => {
  const harness = setup(t);
  harness.service.execute(C.create, { name: 'Home' });
  for (let i = 0; i < 3; i += 1) harness.service.execute(C.contribute);
  assert.throws(() => harness.service.execute(C.contribute), error => error.code === 5);
  const login = readLogin(harness.store);
  const contribute = codec.unpack('pb_guild_contribute', Buffer.from(login.contribute_info, 'base64'));
  assert.equal(contribute.count_info.count_list[0], 3);
  assert.equal(Number(directoryRow(harness.store, login.guildId).active), 3);

  for (let i = 0; i < 3; i += 1) harness.service.execute(C.sendRecruit, {});
  assert.throws(() => harness.service.execute(C.sendRecruit, {}), error => error.code === 5);
  const countInfo = readLogin(harness.store).count_info;
  assert.equal(Number(countInfo.count_list[0]), 3);
});

test('21008 edits, 21021 rename, 21022 social stamp, 21024 mail, 21025/21028/21029/85502/85504/85505 reads persist', t => {
  const harness = setup(t);
  const guildId = harness.service.execute(C.create, { name: 'Home' }).value.guildId;
  harness.service.execute(C.changeBaseInfo, { notice: 'new notice', audit_type: 2, level_limit: 5 });
  const base = readLogin(harness.store).guild;
  assert.equal(base.notice, 'new notice');
  assert.equal(Number(base.audit_type), 2);

  harness.service.execute(C.renameNormal, { name: 'Renamed' });
  assert.equal(directoryRow(harness.store, guildId).name, 'Renamed');
  assert.equal(readLogin(harness.store).guild.name, 'Renamed');

  const social = codec.unpack('pb_guild_social_role', harness.service.execute(C.setSocialStamp).data);
  assert.equal(String(social.guild_id), guildId);

  const mail = harness.service.execute(C.sendNoticeMail, { title: 'T', content: 'Body' });
  assert.equal(mail.value.titleLength, 1);

  const transfer = harness.service.execute(C.setReadTransfer);
  assert.ok(transfer.value.read_transfer_stamp);
  const ratio = harness.service.execute(C.setDistributionRatio, 40);
  assert.equal(ratio.value.distribution_ratio, 40);
  assert.throws(() => harness.service.execute(C.setDistributionRatio, 120), error => error.code === 1);
  const record = codec.unpack('pb_req_guild_pay_record', harness.service.execute(C.payRecord).data);
  assert.deepEqual(record.add_record, []);
  const active = codec.unpack('pb_guild_active_info', harness.service.execute(C.activePoint).data);
  assert.ok(Number(active.active_refresh_day) >= 1);
  const dissolveRead = codec.unpack('pb_guild_auto_dissolve_role', harness.service.execute(C.autoDissolveRead).data);
  assert.equal(dissolveRead.dissolve_read, true);
  const preRead = codec.unpack('pb_guild_auto_dissolve_role', harness.service.execute(C.preAutoDissolveRead).data);
  assert.equal(preRead.pre_dissolve_read, true);

  harness.service.execute(C.enterScene);
  const logs = harness.service.execute(C.guildLog).data;
  const logData = codec.unpack('pb_guild_log_data', Buffer.from(logs).subarray(6));
  assert.ok(logData.log_list.length >= 3);
});

test('21018 forced rename requires the server rename flag', t => {
  const harness = setup(t);
  harness.service.execute(C.create, { name: 'Home' });
  assert.throws(() => harness.service.execute(C.renameForce, { name: 'Forced' }), error => error.code === 5);
  mutateLogin(harness.store, login => { login.need_rename = true; });
  assert.equal(harness.service.execute(C.renameForce, { name: 'Forced' }).value.name, 'Forced');
  assert.ok(!readLogin(harness.store).need_rename);
});

test('21026 box award pays real resources once; 21030 pay award rejects without a pending row', t => {
  const harness = setup(t);
  harness.service.execute(C.create, { name: 'Home' });
  mutateLogin(harness.store, login => {
    login.pay_and_box = codec.pack('pb_guild_pay_box', {
      pb_role_box_award: [{ role_id: ACTOR, pb_box_award: [{ tid: 401900, num: 5 }], is_get: false }]
    });
  });
  const box = codec.unpack('pb_guild_box_rsp', harness.service.execute(C.boxAward).data);
  assert.equal(box.pb_role_box_award.is_get, true);
  assert.equal(box.res.changes.length, 1);
  assert.equal(String(box.res.changes[0].tid), '401900');
  assert.equal(Number(harness.store.inspect(db => db.prepare("SELECT COUNT(*) AS c FROM resources WHERE role_id=? AND tid='401900'").get(ACTOR).c)), 1);
  assert.throws(() => harness.service.execute(C.boxAward), error => error.code === 5);
  assert.throws(() => harness.service.execute(C.payAward), error => error.code === 5);
});

test('21013 dissolve clears module 24, the directory row and pending applications', t => {
  const harness = setup(t);
  const guildId = harness.service.execute(C.create, { name: 'Home' }).value.guildId;
  harness.store.inspect(db => db.prepare('INSERT INTO guild_apply_inbox(guild_id,role_id,apply_time) VALUES (?,?,?)').run(Number(guildId), 100002, 1));
  harness.service.execute(C.dissolve);
  const login = readLogin(harness.store);
  assert.equal(login.guildId, '0');
  assert.equal(login.guild, undefined);
  assert.equal(directoryRow(harness.store, guildId), undefined);
  assert.equal(Number(harness.store.inspect(db => db.prepare('SELECT COUNT(*) AS c FROM guild_apply_inbox WHERE guild_id=?').get(Number(guildId)).c)), 0);
  assert.equal(Number(codec.unpack('pb_guild_leave', Buffer.from(login.leave_count, 'base64')).count), 1);
});

test('171 resolves the three public guild cache blocks from the guild directory', t => {
  const harness = setup(t);
  const id = harness.service.execute(C.create, { name: 'Home', badge: 3 }).value.guildId;
  const result = harness.service.execute(C.guildData, {
    type: 3, item_list: [{ id, block_id_list: [1, 2, 3, 3, 999] }]
  });
  const [item] = codec.unpack('pb_function_cache_back', result.data).item_list;
  assert.deepEqual(item.block_list.map(row => row.block_id), [1, 2, 3]);
  for (const [index, schema] of ['base', 'simple', 'detail'].entries()) {
    const row = codec.unpack('pb_guild_data_' + schema, Buffer.from(item.block_list[index].block_bin, 'base64'));
    assert.equal(row.id ?? row.guild_id, id);
    assert.equal(row.name ?? row.guild_name, 'Home');
    assert.equal(Number(row.badge ?? row.guild_badge), 3);
  }
  assert.equal(harness.service.gap(C.guildData), null);
});

test('unrecovered commands fail closed with business code 5 and leave state untouched', t => {
  const harness = setup(t);
  const guildId = harness.service.execute(C.create, { name: 'Home' }).value.guildId;
  const before = readLogin(harness.store);
  for (const type of [C.receiveActBox, C.levelAward]) {
    assert.throws(() => harness.service.execute(type, {}), error => error.code === 5, 'type ' + type);
    assert.ok(harness.service.gap(type), 'gap metadata for ' + type);
  }
  assert.equal(readLogin(harness.store).guildId, guildId);
  assert.deepEqual(readLogin(harness.store).guild, before.guild);
});

test('guild profile survives a SQLite reopen', t => {
  const harness = setup(t);
  const guildId = harness.service.execute(C.create, { name: 'Home', notice: 'persist me' }).value.guildId;
  harness.service.execute(C.renameNormal, { name: 'Stable' });
  harness.reopen();
  const login = readLogin(harness.store);
  assert.equal(login.guildId, guildId);
  assert.equal(login.guild.name, 'Stable');
  assert.equal(directoryRow(harness.store, guildId).name, 'Stable');
});

test('PB encoding failure rolls back a guild rename', t => {
  const failing = {
    ...codec,
    pack(name, value) {
      if (name === 'pb_guild_rename_back') throw new Error('guild encode failure');
      return codec.pack(name, value);
    }
  };
  const harness = setup(t, { codec: failing });
  const guildId = harness.service.execute(C.create, { name: 'Home' }).value.guildId;
  assert.throws(() => harness.service.execute(C.renameNormal, { name: 'Rolled Back' }), /guild encode failure/);
  assert.equal(readLogin(harness.store).guild.name, 'Home');
  assert.equal(directoryRow(harness.store, guildId).name, 'Home');
});

test('guild task progress survives reopen, rejects partial batches and resets at 05:00', t => {
  const h = setup(t);
  h.service.execute(C.create, { name: 'Home' });
  const enter = () => h.service.execute(21023);
  const claim = (...tid_list) => h.service.execute(85503, { tid_list });
  const frame = enter().pushes[0];
  assert.equal(frame.type, 6101);
  assert.equal(frame.target.kind, 'role');
  assert.deepEqual(codec.unpack('pb_guild_active_finish', frame.data), { tid: 1, finish_times: 1 });
  assert.equal(enter().pushes.length, 0);
  h.reopen();
  assert.throws(() => claim(1, 4));
  assert.throws(() => claim(1, 1));
  const award = codec.unpack('pb_guild_active_award_rsp', claim(1).data);
  assert.equal(award.active, 10);
  assert.equal(award.week_active, 10);
  assert.equal(award.res_change.changes.find(c => c.tid == 501600).diff_num, '10');
  assert.throws(() => claim(1));
  assert.throws(() => h.service.execute(85501, { tid_list: [201] }));
  h.setNow(fixedNow + 86400000);
  assert.throws(() => claim(1));
  enter();
  assert.equal(codec.unpack('pb_guild_active_award_rsp', claim(1).data).week_active, 20);
});

test('weekly and special guild awards require earned points and reject duplicate claims', t => {
  const h = setup(t);
  h.service.execute(C.create, { name: 'Home' });
  const weekly = () => h.service.execute(85501, { tid_list: [201] });
  const special = () => h.service.execute(21027, 4);
  assert.throws(special);
  h.store.transaction((model, db) => {
    for (const tid of [1, 4, 7]) finishGuildTask(db, codec, model.state.roleId, fixedNow / 1000, tid);
    progressSpecialTask(db, codec, model.state.roleId, fixedNow / 1000, 3, 10);
  });
  assert.equal(codec.unpack('pb_guild_active_special_rsp', special().data).special_active, 5);
  assert.throws(special);
  assert.throws(weekly);
  h.service.execute(85503, { tid_list: [1, 4, 7] });
  const res = codec.unpack('pb_guild_active_award_rsp', weekly().data);
  assert.equal(res.week_active, 30);
  assert.equal(res.res_change.changes[0].tid, '3002');
  assert.throws(weekly);
  h.setNow(fixedNow + 7 * 86400000);
  assert.throws(weekly);
  assert.throws(special);
});

test('auto_open Random_Box 1631200 and 1641200 expand into guild boss and racing items on grant while non-auto-open 1621200 stays intact', async t => {
  const h = setup(t);
  const { grantResources } = await import('../game/resources.mjs');
  const { readGameTables } = await import('../config/game-tables.mjs');
  const tables = readGameTables();
  const bossSkillTids = new Set(['303300', '403300', '503300', '603300']);
  const raceItemTids = new Set(['403002', '404002', '405002', '406002']);

  let granted;
  h.store.transaction(model => {
    granted = grantResources(model, [[1631200, 3], [1641200, 2], [1621200, 1]], tables, { codec });
  });
  assert.equal(granted.changes.some(c => c.tid === '1631200'), false, '1631200 auto_open box should not remain unopened');
  assert.equal(granted.changes.some(c => c.tid === '1641200'), false, '1641200 auto_open box should not remain unopened');
  assert.equal(granted.changes.find(c => c.tid === '1621200')?.diff_num, '1', 'non-auto-open 1621200 must stay a box');
  const bossTotal = granted.changes.filter(c => bossSkillTids.has(c.tid)).reduce((s, c) => s + Number(c.diff_num), 0);
  const raceTotal = granted.changes.filter(c => raceItemTids.has(c.tid)).reduce((s, c) => s + Number(c.diff_num), 0);
  assert.equal(bossTotal, 3);
  assert.equal(raceTotal, 2);
});
