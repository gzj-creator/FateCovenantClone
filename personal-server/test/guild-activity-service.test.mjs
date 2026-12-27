import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameCodec, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createGuildActivityService, GUILD_ACTIVITY_COMMANDS as C } from '../game/guild-activity-service.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';
import { createSocialCommunityService } from '../game/social-community-service.mjs';
import { exploreFight } from '../game/guild-explore-map.mjs';
import { readGameTables } from '../config/game-tables.mjs';

const codec = createGameCodec();
const serverOpenedAt = Date.parse('2026-10-24T05:00:00+08:00') / 1000;
const fixedNow = Date.UTC(2026, 9, 26, 0, 0, 0);
const ACTOR = 100001;
const GUILD = '900001';
const MODULE = 24;

function seedGuild(store) {
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(MODULE, serializedBinary(codec.pack('pb_res_guild_login', { guildId: GUILD, last_leave_time: 0, guild_applies: [] })));
    model.state.modules.value = [...modules];
  });
}

function setup(t, options = {}) {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-guild-activity-', serverOpenedAt });
  seedGuild(fixture.store);
  let now = options.now ?? fixedNow;
  let service = createGuildActivityService({
    store: fixture.store, codec: options.codec ?? codec, serverOpenedAt, now: () => now, logger: options.logger
  });
  return {
    fixture,
    get store() { return fixture.store; },
    get service() { return service; },
    setNow(value) { now = value; },
    reopen(next = {}) {
      const store = fixture.open();
      service = createGuildActivityService({
        store, codec: next.codec ?? options.codec ?? codec, serverOpenedAt, now: () => next.now ?? now, logger: options.logger
      });
      return service;
    }
  };
}

const count = (store, sql, ...args) => Number(store.inspect(db => db.prepare(sql).get(...args).count));

test('90000114 returns the private pre-map, persists pickup and transitions to 90000110', async t => {
  const { store, service, setNow } = setup(t);
  store.transaction(model => {
    for (const hero of model.heroInfo.hero_list) {
      hero.level = 500;
      hero.star = 10;
      hero.breakthrough_level = 5;
    }
    const modules = new Map(model.state.modules.value);
    modules.set(24, serializedBinary(codec.pack('pb_res_guild_login', { guildId: GUILD, guild: { member_list: [{ role_id: ACTOR }] } })));
    model.state.modules.value = [...modules];
  });
  const social = createSocialCommunityService({ store, codec, serverOpenedAt, now: () => fixedNow });
  function enter(map_id, schema) {
    const result = social.execute(75001, { map_id });
    const map = codec.unpack('pb_realtime_enter_map_back', result.data);
    return codec.unpack(schema, Buffer.from(map.func_data, 'base64'));
  }
  const pre = () => enter(90000114, 'pb_guild_explore_enter_pre_back').pre_person;
  assert.throws(() => enter(90000214, 'pb_guild_explore_enter_pre_back'), /membership/);
  assert.equal(pre().monster_list.length, 5);
  assert.ok(pre().monster_list.every(row => Number(row.snapshot_key.role_id) < 0));
  assert.equal(pre().box_list.length, 8);
  const box = service.execute(89319, 20018);
  assert.ok(codec.unpack('pb_res_to_client', box.data).changes.length);
  const task = box.pushes.find(push => push.type === 6101);
  assert.equal(codec.unpack('pb_guild_active_finish', task.data).tid, 6);
  assert.throws(() => service.execute(89319, 20018), /collected/);
  assert.equal(pre().box_list.length, 7);
  const battle = (fight_tid, node) => exploreFight(store, codec, { fight_tid, stm_type: 1 }, node, fixedNow, readGameTables());
  const monster = battle(8300004, 30017);
  assert.equal(codec.unpack('pb_fight_response', monster.data).stm.result, 1);
  assert.equal(pre().monster_list.length, 4);
  assert.throws(() => battle(8300004, 30017), /monster/);
  assert.equal(store.read().resources.get('100032900').num, '40');
  service.execute(89320);
  const login = codec.unpack('pb_guild_explore_login', (await service.loginModulePayloads()).get(24045));
  assert.equal(codec.unpack('pb_guild_explore_pre_person', Buffer.from(login.explore_pre_person, 'base64')).state, 2);
  const main = enter(90000110, 'pb_guild_explore_enter_map_back');
  assert.equal(main.map_person.box_list.length, 28);
  assert.equal(main.guild_data.build_list.length, 2);
  assert.ok(main.map_person.monster_list.length);
  const build = main.guild_data.build_list[0].map_node_id;
  const claim = () => service.execute(89311, { map_node_id: build, level: 1 });
  assert.throws(claim, /unavailable/);
  const upgraded = battle(8300101, build);
  assert.equal(upgraded.pushes[0].type, 7405);
  assert.throws(() => battle(8300101, build), /level/);
  assert.ok(codec.unpack('pb_guild_explore_build_award_back', claim().data).res.changes.length);
  assert.throws(claim, /unavailable/);
  assert.equal(battle(8300002, 180033).reportType, 81);
  assert.equal(service.execute(89302, [60029, 70028]).pushes[0].type, 4101);
  assert.throws(() => service.execute(89302, [60029]), /collected/);
  assert.equal(service.execute(89321, 60029).pushes[0].type, 7406);
  assert.throws(() => service.execute(89322, 60029), /unavailable/);
  setNow(fixedNow + 18000000);
  assert.ok(codec.unpack('pb_res_to_client', service.execute(89322, 60029).data).changes.length);
  assert.throws(() => service.execute(89322, 60029), /unavailable/);
});

test('module 24 guild id scopes red envelope reads, thanks and fetch join', t => {
  const harness = setup(t);
  const data = codec.unpack('pb_guild_red_envelope_get_data_rsp', harness.service.execute(83103).data);
  assert.deepEqual(data.inactive_envelope, []);
  assert.deepEqual(data.fetched_red_envelopes, []);
  assert.equal(harness.service.execute(83103).value.guildId, 900001);
  assert.deepEqual(codec.unpack('pb_guild_red_envelope_rank_list', harness.service.execute(83107).data).rank_list, []);

  const thanks = harness.service.execute(83106, { id: 5 });
  assert.equal(thanks.value.thanks, true);
  assert.equal(harness.service.execute(83108).value.fetchJoin, 1);

  // 83104 create (including ETF string_ext byte-string encoding for small tids like [1, 10])
  const created = harness.service.execute(83104, String.fromCharCode(1, 10));
  assert.deepEqual(created.value.created, [1, 10]);
  const roleInfo = codec.unpack('pb_role_guild_red_envelope', created.data);
  assert.equal(roleInfo.inactive_envelope.length, 2);

  // 83104 with expire=1 (days, e.g. tid 165) must not expire after 1 second
  const createdDayExpire = harness.service.execute(83104, [165]);
  assert.deepEqual(createdDayExpire.value.created, [165]);
  const dayExpireInfo = codec.unpack('pb_role_guild_red_envelope', createdDayExpire.data);
  const entry165 = dayExpireInfo.inactive_envelope.find(e => Number(e.tid) === 165);
  assert.ok(entry165, 'tid 165 must remain in inactive_envelope');
  assert.equal(Number(entry165.end_time), Math.floor(fixedNow / 1000) + 86400, 'expire=1 means 1 day (86400s), not 1 second');

  // Idempotent duplicate 83104 does not error or duplicate inactive entries
  const dup = harness.service.execute(83104, [1, 10]);
  assert.deepEqual(dup.value.created, []);

  // 83103 reflects inactive envelopes
  const afterCreateData = codec.unpack('pb_guild_red_envelope_get_data_rsp', harness.service.execute(83103).data);
  assert.equal(afterCreateData.inactive_envelope.length, 1);
  assert.equal(afterCreateData.inactive_envelope[0].envelope.length, 3);

  // 83102 send moves tid 1 from inactive to active board and pushes 5180 sync_guild_red_envelope_add
  const sent = harness.service.execute(83102, 1);
  assert.equal(sent.value.tid, 1);
  assert.ok(sent.value.id >= 1);
  const addPush = (sent.pushes ?? []).find(p => p.type === 5180);
  assert.ok(addPush, '83102 must emit 5180 sync_guild_red_envelope_add push');
  const addSync = codec.unpack('pb_guild_red_envelope_add_sync', addPush.data);
  assert.equal(Number(addSync.envelope.id), sent.value.id);
  assert.equal(Number(addSync.envelope.tid), 1);
  assert.equal(Number(addSync.count), 1);

  // 83101 fetch grants diamonds and rejects duplicate claim by same actor
  const fetched = harness.service.execute(83101, { id: sent.value.id, tid: 1 });
  assert.ok(fetched.value.gold > 0);
  const fetchRsp = codec.unpack('pb_guild_red_envelope_fetch_rsp', fetched.data);
  assert.equal(fetchRsp.envelope.id, sent.value.id);
  assert.equal(fetchRsp.res_changes.changes.length, 1);
  assert.throws(() => harness.service.execute(83101, { id: sent.value.id, tid: 1 }), error => error.code === 310);

  // 83107 rank reflects sent envelope gold
  const rank = codec.unpack('pb_guild_red_envelope_rank_list', harness.service.execute(83107).data);
  assert.equal(rank.rank_list.length, 1);
  assert.equal(Number(rank.rank_list[0].day_gold), 100);

  // 83105 still fails closed due to absent pb_guild_red_envelope_fetch_log schema
  assert.throws(() => harness.service.execute(83105, {}), error => error.code === 5);
  assert.ok(harness.service.gap(83105));
});

test('83401-83411 trial reads and writes persist real event state', t => {
  const harness = setup(t);
  assert.deepEqual(codec.unpack('pb_guild_trial_help_info', harness.service.execute(83401).data).help_list, []);
  harness.service.execute(83403, { type: 1, mon_tid: 7001 });
  const log = codec.unpack('pb_guild_trial_help_log_toc', harness.service.execute(83402).data);
  assert.equal(log.log_list.length, 1);
  assert.equal(Number(log.log_list[0].type), 1);
  assert.equal(String(log.log_list[0].role_id), String(ACTOR));
  assert.equal(Number(log.log_list[0].times), 1);
  assert.equal(harness.service.execute(83404, 'a notice').value.noticeLength, 8);
  assert.equal(harness.service.execute(83408).value.count, 1);
  assert.equal(harness.service.execute(83408).value.count, 2);
  assert.deepEqual(codec.unpack('pb_guild_trial_read_help_log_rsp', harness.service.execute(83410, { type: 1, role_id: 100002 }).data).help_log_list, []);
  harness.service.execute(83411);
  harness.service.execute(83407);
  for (const type of [83405, 83406, 83409]) {
    assert.throws(() => harness.service.execute(type, {}), error => error.code === 5, 'type ' + type);
  }
});

test('893xx explore reads wish/camp state and stays truthful about empty boards', t => {
  const harness = setup(t);
  assert.equal(harness.service.execute(89306).value.round, 1);
  const wish = codec.unpack('pb_guild_explore_wish_back', harness.service.execute(89306).data);
  assert.equal(wish.round, 2);
  harness.service.execute(89310, [3]);
  harness.service.execute(89310, [3]);
  harness.service.execute(89310, [5]);
  const stat = codec.unpack('pb_guild_explore_camp_stat', harness.service.execute(89315).data);
  const camps = new Map(stat.event_stat_list.map(row => [Number(row.key), Number(row.value)]));
  assert.equal(camps.get(3), 2);
  assert.equal(camps.get(5), 1);
  assert.deepEqual(codec.unpack('pb_guild_explore_task_back', harness.service.execute(89305).data).res.changes, []);
  assert.deepEqual(codec.unpack('pb_guild_explore_task_back', harness.service.execute(89318).data).res.changes, []);
  const guild = codec.unpack('pb_guild_explore_guild', harness.service.execute(89326).data);
  assert.deepEqual(guild.build_list, []);
  assert.deepEqual(codec.unpack('pb_guild_explore_get_boss_box_back', harness.service.execute(893289).data).box_list, []);
  assert.deepEqual(codec.unpack('pb_guild_explore_trial_member_back', harness.service.execute(89352).data).member_list, []);
  for (const type of [89301, 89303, 89304, 89307]) {
    assert.throws(() => harness.service.execute(type, {}), error => error.code === 5, 'type ' + type);
  }
});

test('900xx guild war guess, gather, entry and host round-trip through state', t => {
  const harness = setup(t);
  assert.deepEqual(codec.unpack('pb_guild_war_guess', harness.service.execute(90010).data).select_list, []);
  const guess = harness.service.execute(90001, { tid: 44, support_obj_id: 9001, area_idx: 2 });
  assert.equal(guess.value.tid, 44);
  const reread = codec.unpack('pb_guild_war_guess', harness.service.execute(90010).data);
  assert.equal(Number(reread.tid), 44);
  assert.deepEqual(reread.select_list.map(row => [row.key, row.value]), [['9001', '2']]);
  assert.equal(harness.service.execute(90005, [7]).value.loc, 7);
  assert.equal(harness.service.execute(90006, [100002]).value.roleId, 100002);
  assert.deepEqual(codec.unpack('pb_guild_war_entry', harness.service.execute(90009).data).area_list, []);
  const person = codec.unpack('pb_guild_war_person', harness.service.execute(90012).data);
  assert.ok(!person.have_operate);
  assert.equal(harness.service.execute(90014).value.host, ACTOR);
  assert.equal(harness.service.execute(90015).value.host, 0);
  harness.service.execute(90016);
  for (const type of [90002, 90007, 90008, 90011, 90013]) {
    assert.throws(() => harness.service.execute(type, {}), error => error.code === 5, 'type ' + type);
  }
});

test('907xx duel and 912xx racing reads and attends keep their own state', t => {
  const harness = setup(t);
  assert.deepEqual(codec.unpack('pb_guild_duel_report_back', harness.service.execute(90705).data).report_list, []);
  assert.deepEqual(codec.unpack('pb_guild_duel_zone_back_list', harness.service.execute(90707).data).list, []);
  assert.ok(!codec.unpack('pb_guild_duel_guild_record', harness.service.execute(90706).data).acc_win_n);
  for (const type of [90702, 90703, 90704]) {
    assert.throws(() => harness.service.execute(type, {}), error => error.code === 5, 'type ' + type);
  }

  const attended = codec.unpack('pb_guild_racing_attend_back', harness.service.execute(91201).data);
  assert.ok(String(attended.role_info.attend_time) !== '0');
  assert.equal(codec.unpack('pb_guild_racing_support', harness.service.execute(91202).data).role_info.support_times, 1);
  const voted = codec.unpack('pb_guild_racing_r', harness.service.execute(91204, { buff_tid: 11, event_tid: 22 }).data);
  assert.equal(voted.vote_buff_tid, 11);
  assert.equal(voted.vote_event_tid, 22);
  assert.deepEqual(codec.unpack('pb_guild_racing_role_info_list', harness.service.execute(91205).data).role_list, []);
  assert.deepEqual(codec.unpack('pb_guild_racing_score', harness.service.execute(91207).data).score_list, []);
  for (const type of [91203, 91206, 91208, 91209]) {
    assert.throws(() => harness.service.execute(type, {}), error => error.code === 5, 'type ' + type);
  }
});

test('guild activity state survives a SQLite reopen', t => {
  const harness = setup(t);
  harness.service.execute(83104, [1]);
  harness.service.execute(83108);
  harness.service.execute(89306);
  harness.service.execute(90005, [9]);
  harness.reopen();
  assert.deepEqual(harness.service.execute(83104, [1]).value.created, []);
  assert.equal(harness.service.execute(83108).value.fetchJoin, 1);
  assert.equal(harness.service.execute(89306).value.round, 2);
  const gather = harness.store.inspect(db => db.prepare("SELECT value_json FROM guild_activity_state WHERE guild_id=900001 AND scope='war' AND key='gather_loc'").get());
  assert.equal(JSON.parse(gather.value_json).loc, 9);
});

test('request schemas and gap metadata are exposed for the shipped types', () => {
  const harness = {
    service: null
  };
  const fixtureService = createGuildActivityService({
    store: {
      transaction: fn => fn({ state: { roleId: ACTOR, modules: { value: [] } } }, null),
      inspect: fn => fn({ exec() {}, prepare() { return { get() {}, all() { return []; }, run() {} }; } })
    },
    codec,
    serverOpenedAt,
    now: () => fixedNow
  });
  assert.equal(fixtureService.requestSchema(90001), 'pb_guild_war_guess_req');
  assert.equal(fixtureService.requestSchema(83103), null);
  assert.equal(fixtureService.supports(893289), true);
  assert.equal(fixtureService.supports(1), false);
});
