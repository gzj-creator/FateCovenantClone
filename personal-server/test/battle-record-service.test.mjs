import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameCodec } from '../protocol/game-codec.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';
import { createBattleRecordService } from '../game/battle-record-service.mjs';

const codec = createGameCodec();
const FIXED_NOW = 1794000000000;
const FIRST_LONG_ID = '9007199254740992';
const SECOND_LONG_ID = '9007199254740993';

function setup(t) {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-battle-record-', now: () => FIXED_NOW });
  const build = store => createBattleRecordService({ store, codec, now: () => FIXED_NOW });
  return { fixture, open: build.bind(null, fixture.store), build };
}

function otherRole(store, roleId) {
  store.inspect(db => db.prepare('INSERT INTO roles VALUES (?,?,?,?,?)').run(
    roleId, 1, 1700000000, JSON.stringify({ level: 12, nick_name: 'Peer' }), JSON.stringify({})
  ));
}

test('211 returns an authoritative empty list before any clear', t => {
  const env = setup(t);
  const service = env.open();
  const result = service.execute(211, { pass_tid: 77001, id: 20201 });
  const value = codec.unpack('pb_pass_record', result.data);
  assert.deepEqual(value.pass_info_list, []);
});

test('207-style recordPass is listed by 211, voted over 212 and persists across reopen', t => {
  const env = setup(t);
  const store = env.fixture.store;
  otherRole(store, 100099);
  let service = env.open();
  service.recordPass({
    passTid: 77001, businessId: 20201, passType: 1, fightId: 7700120201,
    passScore: 7, show: { pass_time: 1794000000, level: 12 }
  });
  store.inspect(db => db.prepare('INSERT INTO battle_pass_records VALUES (?,?,?,?,?,?,?,?,?,?)').run(
    100099, 77001, 20201, 1, 7700120202, 5, 0, '{}', JSON.stringify({ pass_time: 1794000100, level: 15 }), new Date(FIXED_NOW).toISOString()
  ));

  const listed = codec.unpack('pb_pass_record', service.execute(211, { pass_tid: 77001, id: 20201 }).data);
  assert.equal(listed.pass_info_list.length, 2);
  assert.equal(String(listed.pass_info_list[0].fight_id), '7700120202');
  assert.equal(Number(listed.pass_info_list[1].show_info.level), 12);
  assert.equal(Number(listed.pass_info_list[0].vote_info?.up_vote ?? 0), 0);
  assert.equal(Number(listed.pass_info_list[0].vote_info?.down_vote ?? 0), 0);

  // Self votes are fail-closed: the shipped client never votes its own record.
  assert.throws(() => service.execute(212, {
    pass_tid: 77001, id: 20201, fight_id: 7700120201, type: 1, is_up_vote: true
  }), /self vote/);

  const voted = service.execute(212, { pass_tid: 77001, id: 20201, fight_id: 7700120202, type: 1, is_up_vote: true });
  assert.equal(voted.value.up, true);
  assert.equal(voted.value.duplicate, false);
  assert.equal(voted.data.length, 0, '212 writes no reply frame');
  // Replaying the same direction is idempotent; flipping it is rejected.
  assert.equal(service.execute(212, { pass_tid: 77001, id: 20201, fight_id: 7700120202, type: 1, is_up_vote: true }).value.duplicate, true);
  assert.throws(() => service.execute(212, {
    pass_tid: 77001, id: 20201, fight_id: 7700120202, type: 1, is_up_vote: false
  }), /already recorded/);
  assert.throws(() => service.execute(212, {
    pass_tid: 77001, id: 20201, fight_id: 12345, type: 1, is_up_vote: true
  }), /Pass record is missing/);

  const reopened = codec.unpack('pb_pass_record', env.build(env.fixture.open()).execute(211, { pass_tid: 77001, id: 20201 }).data);
  assert.equal(reopened.pass_info_list.length, 2);
  assert.equal(Number(reopened.pass_info_list[0].vote_info.up_vote), 1);
  assert.equal(Number(reopened.pass_info_list[0].vote_info.down_vote ?? 0), 0);
});

test('205 share_report acknowledges with an empty frame and 211 rejects malformed ids', t => {
  const env = setup(t);
  const service = env.open();
  const request = codec.unpack('pb_share_report', codec.pack('pb_share_report', { fight_id: '7700120201', fight_type: 1 }));
  const shared = service.execute(205, request);
  assert.equal(shared.value.shared, true);
  assert.equal(String(shared.value.fightId), '7700120201');
  assert.equal(shared.value.fightType, 1);
  assert.equal(shared.data.length, 0, '205 has no c2s_back schema: success is an empty frame');
  assert.throws(() => service.execute(205, {}), /Invalid share report fight id/);
  assert.throws(() => service.execute(205, { fight_id: 'not-a-number', fight_type: 1 }), /Invalid share report fight id/);
  assert.throws(() => service.execute(205, { fight_id: '1', fight_type: -1 }), /Invalid share report fight type/);
  assert.throws(() => service.execute(211, { pass_tid: -1, id: 1 }), /Invalid pass record tid/);
  assert.throws(() => service.execute(211, { pass_tid: 1, id: -5 }), /Invalid pass record business id/);
});

test('a failed vote insert rolls the whole statement back', t => {
  const env = setup(t);
  const store = env.fixture.store;
  otherRole(store, 100099);
  const service = env.open();
  store.inspect(db => {
    db.prepare('INSERT INTO battle_pass_records VALUES (?,?,?,?,?,?,?,?,?,?)').run(
      100099, 88001, 30301, 1, 8800130301, 0, 0, '{}', '{}', new Date(FIXED_NOW).toISOString()
    );
    db.exec("CREATE TRIGGER reject_vote BEFORE INSERT ON battle_pass_votes BEGIN SELECT RAISE(ABORT,'forced vote failure'); END;");
  });
  assert.throws(() => service.execute(212, { pass_tid: 88001, id: 30301, fight_id: 8800130301, type: 1, is_up_vote: true }), /forced vote failure/);
  assert.equal(store.inspect(db => db.prepare('SELECT count(*) AS n FROM battle_pass_votes').get().n), 0);
});

test('pass records preserve adjacent int64 fight and business IDs through vote and reopen', t => {
  const env = setup(t);
  const store = env.fixture.store;
  otherRole(store, 100099);
  let service = env.open();
  service.recordPass({
    passTid: 99001,
    businessId: SECOND_LONG_ID,
    passType: 1,
    fightId: FIRST_LONG_ID,
    passScore: SECOND_LONG_ID,
    show: { level: 12 }
  });
  store.inspect(db => db.prepare('INSERT INTO battle_pass_records VALUES (?,?,?,?,?,?,?,?,?,?)').run(
    100099, 99001, SECOND_LONG_ID, 1, SECOND_LONG_ID, SECOND_LONG_ID, '0', '{}', '{}', new Date(FIXED_NOW).toISOString()
  ));

  let listed = codec.unpack('pb_pass_record', service.execute(211, { pass_tid: 99001, id: SECOND_LONG_ID }).data);
  assert.deepEqual(listed.pass_info_list.map(row => [row.fight_id, row.pass_score]), [
    [FIRST_LONG_ID, SECOND_LONG_ID],
    [SECOND_LONG_ID, SECOND_LONG_ID]
  ]);

  const voted = service.execute(212, {
    pass_tid: 99001,
    id: SECOND_LONG_ID,
    fight_id: SECOND_LONG_ID,
    type: 1,
    is_up_vote: true
  });
  assert.equal(voted.value.duplicate, false);

  service = env.build(env.fixture.open());
  listed = codec.unpack('pb_pass_record', service.execute(211, { pass_tid: 99001, id: SECOND_LONG_ID }).data);
  assert.deepEqual(listed.pass_info_list.map(row => [row.fight_id, row.vote_info?.up_vote ?? '0']), [
    [FIRST_LONG_ID, '0'],
    [SECOND_LONG_ID, '1']
  ]);
});

test('211 for PeakTower (pass_tid=3) populates pass_type 1/2/3 with power from peak_tower_state', t => {
  const env = setup(t);
  const store = env.fixture.store;
  const roleId = store.read().state.roleId;
  store.inspect(db => {
    db.exec(`CREATE TABLE IF NOT EXISTS peak_tower_state (
      role_id INTEGER PRIMARY KEY, layer INTEGER NOT NULL, max_layer INTEGER NOT NULL,
      max_layer_time TEXT NOT NULL, award_time TEXT NOT NULL, buy_goods TEXT NOT NULL,
      sweep_day TEXT NOT NULL, sweep_used INTEGER NOT NULL, tower_award TEXT NOT NULL, updated_at TEXT NOT NULL
    )`);
    db.prepare('INSERT INTO peak_tower_state VALUES (?,?,?,?,?,?,?,?,?,?)').run(
      roleId, 60, 60, new Date(FIXED_NOW).toISOString(), new Date(0).toISOString(), '[]', '2026-12-27', 0, '', new Date(FIXED_NOW).toISOString()
    );
    db.exec(`CREATE TABLE IF NOT EXISTS rank_entries (
      rank_id INTEGER NOT NULL, scope_key TEXT NOT NULL, period_key TEXT NOT NULL,
      participant_id TEXT NOT NULL, server_id INTEGER NOT NULL, value TEXT NOT NULL,
      extra BLOB NOT NULL, updated_at INTEGER NOT NULL,
      PRIMARY KEY(rank_id,scope_key,period_key,participant_id)
    )`);
    db.prepare('INSERT INTO rank_entries VALUES (3, ?, ?, ?, 1, ?, ?, ?)').run(
      'server:1', 'persistent', String(roleId), '415346', Buffer.alloc(0), FIXED_NOW
    );
  });
  const service = env.open();
  const listed = codec.unpack('pb_pass_record', service.execute(211, { pass_tid: 3, id: 60 }).data);
  const types = listed.pass_info_list.map(entry => Number(entry.pass_type)).sort((a, b) => a - b);
  assert.deepEqual(types, [1, 2, 3]);
  for (const entry of listed.pass_info_list) {
    assert.equal(String(entry.role_id), String(roleId));
    assert.equal(String(entry.show_info.power), '415346');
    assert.ok(Number(entry.show_info.pass_time) > 0);
  }
});
