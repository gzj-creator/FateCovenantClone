import assert from 'node:assert/strict';
import test from 'node:test';
import { createGameCodec } from '../protocol/game-codec.mjs';
import { createRankService } from '../game/rank-service.mjs';
import { createBakingSettlementFamily } from '../game/activity-settlement-families.mjs';
import { readRankTables, RANK_IDS } from '../config/rank-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { grantResources } from '../game/resources.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';

const codec = createGameCodec(), tables = readRankTables();

function setup(t, options = {}) {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-rank-', ...options });
  const service = createRankService({ codec, store: fixture.store, tables, now: () => 1_800_000_000_000 });
  return { fixture, service };
}

function unpack(service, type, input, schema) {
  const result = service.execute(type, input);
  assert.equal(result.schema, schema);
  return codec.unpack(schema, result.data);
}

function objs(board) {
  return board.rank_list.map(bytes => codec.unpack('rank_info', Buffer.from(bytes, 'base64')));
}

test('authoritative mission state produces a persistent real rank and survives reopen', t => {
  const { fixture, service } = setup(t);
  assert.ok(service.synchronize() > 0);
  const board = unpack(service, 2000, [RANK_IDS.MISSION], 'rank_to_client');
  assert.equal(board.rank_id, String(RANK_IDS.MISSION));
  assert.equal(board.self_rank, 1);
  assert.equal(board.self_value, '20205');
  assert.equal(board.total, '1');
  assert.deepEqual(objs(board).map(item => [item.id, item.value]), [['100001', '20205']]);

  fixture.open();
  const reopened = createRankService({ codec, store: fixture.store, tables });
  assert.deepEqual(objs(unpack(reopened, 2000, [RANK_IDS.MISSION], 'rank_to_client')), objs(board));
});

test('score ordering uses value, configured direction via Config.type, minimum value and numeric tie breaker', t => {
  const { service } = setup(t);
  for (const [participantId, value] of [[100003, 50], [100002, 50], [100004, 100], [100005, -1]]) {
    if (value < 0) continue;
    service.recordScore({ rankId: RANK_IDS.ARENA, participantId, value, serverId: 1 });
  }
  const board = unpack(service, 2002, [RANK_IDS.ARENA, 2], 'rank_to_client');
  assert.deepEqual(objs(board).map(item => item.id), ['100004', '100002']);
  assert.equal(board.total, '3');

  // SWAP_ARENA (rankId=53) has Config.type=36 -> TypeConfig[36].is_reverse_rank=true
  // (smaller rank number beats larger rank number).
  service.recordScore({ rankId: RANK_IDS.SWAP_ARENA, participantId: 100002, value: 2 });
  service.recordScore({ rankId: RANK_IDS.SWAP_ARENA, participantId: 100003, value: 1 });
  const reverse = unpack(service, 2002, [RANK_IDS.SWAP_ARENA, 10], 'rank_to_client');
  assert.deepEqual(objs(reverse).map(item => item.value), ['1', '2']);
  assert.throws(() => service.recordScore({ rankId: RANK_IDS.ARENA, participantId: 100002, value: -1 }), error => error.code === 1);
  assert.throws(() => service.execute(2000, [999999]), error => error.code === 1);
});

test('R1 tie-break uses the first submitted time at the same score and keeps it after a downgrade', t => {
  let clock = 1_800_000_000_000;
  const fixture = createGameFixture(t, codec, { prefix: 'fc-rank-tie-' });
  const service = createRankService({ codec, store: fixture.store, tables, now: () => clock });
  const rankId = RANK_IDS.ARENA;

  for (const participantId of [100003, 100002, 100001]) {
    clock += 1_000;
    service.recordScore({ rankId, participantId, value: 50 });
  }
  let board = unpack(service, 2002, [rankId, 10], 'rank_to_client');
  assert.deepEqual(objs(board).map(item => item.id), ['100003', '100002', '100001']);

  // A later event on the same value does not refresh the original time. A
  // value change then a return to the old value reuses the old score's first
  // traversal time, so the participant does not jump ahead of earlier ties.
  clock += 1_000;
  service.recordScore({ rankId, participantId: 100001, value: 50 });
  clock += 1_000;
  service.recordScore({ rankId, participantId: 100001, value: 60 });
  board = unpack(service, 2002, [rankId, 10], 'rank_to_client');
  assert.deepEqual(objs(board).map(item => [item.id, item.value]), [
    ['100001', '60'], ['100003', '50'], ['100002', '50']
  ]);
  clock += 1_000;
  service.recordScore({ rankId, participantId: 100001, value: 50 });
  board = unpack(service, 2002, [rankId, 10], 'rank_to_client');
  assert.deepEqual(objs(board).map(item => [item.id, item.value]), [
    ['100003', '50'], ['100002', '50'], ['100001', '50']
  ]);

  const reached = fixture.store.inspect(db => db.prepare(`SELECT participant_id,value,first_reached_at,source
    FROM rank_score_reached WHERE rank_id=? ORDER BY participant_id,value`).all(rankId));
  assert.deepEqual(reached.map(row => [row.participant_id, row.value, row.source]), [
    ['100001', '50', 'submitted-event'],
    ['100001', '60', 'submitted-event'],
    ['100002', '50', 'submitted-event'],
    ['100003', '50', 'submitted-event']
  ]);
  assert.equal(Number(reached[0].first_reached_at), 1_800_000_003_000);
  assert.equal(Number(reached[1].first_reached_at), 1_800_000_005_000);
  assert.equal(Number(reached[2].first_reached_at), 1_800_000_002_000);
  assert.equal(Number(reached[3].first_reached_at), 1_800_000_001_000);
});

test('legacy rank rows without an event ledger migrate to one snapshot time and use role ID', t => {
  let clock = 1_800_000_000_000;
  const fixture = createGameFixture(t, codec, { prefix: 'fc-rank-migrate-' });
  const service = createRankService({ codec, store: fixture.store, tables, now: () => clock });
  const rankId = RANK_IDS.SWAP_ARENA;
  clock += 1_000;
  service.recordScore({ rankId, participantId: 100003, value: 50 });
  clock += 1_000;
  service.recordScore({ rankId, participantId: 100002, value: 50 });

  fixture.store.inspect(db => {
    db.exec('DELETE FROM rank_score_reached; DELETE FROM rank_schema_meta; DELETE FROM rank_backups;');
  });
  clock = 1_800_100_000_000;
  const migrated = createRankService({ codec, store: fixture.store, tables, now: () => clock });
  const board = unpack(migrated, 2002, [rankId, 10], 'rank_to_client');
  assert.deepEqual(objs(board).map(item => item.id), ['100002', '100003']);
  const reached = fixture.store.inspect(db => db.prepare(`SELECT participant_id,first_reached_at,source
    FROM rank_score_reached WHERE rank_id=? ORDER BY participant_id`).all(rankId));
  assert.deepEqual(reached.map(row => [row.participant_id, Number(row.first_reached_at), row.source]), [
    ['100002', 1_800_100_000_000, 'migration-snapshot'],
    ['100003', 1_800_100_000_000, 'migration-snapshot']
  ]);
});

test('current, appointed, cross, batch ETF and protobuf views read the same ranking rows', t => {
  const { service } = setup(t);
  for (const [participantId, serverId, value] of [[100001, 1, 100], [100002, 2, 200], [100003, 1, 300]]) {
    service.recordScore({ rankId: RANK_IDS.PET_SCORE, participantId, value, serverId });
  }

  const current = unpack(service, 2007, [RANK_IDS.PET_SCORE, 100002], 'rank_info');
  assert.deepEqual([current.id, current.rank, current.value], ['100002', 2, '200']);
  const etfBatch = unpack(service, 2003, [100001, [RANK_IDS.PET_SCORE, RANK_IDS.MISSION]], 'pb_rev_rank');
  assert.deepEqual(etfBatch.infos.map(info => [info.rank_id, info.value]), [
    [String(RANK_IDS.PET_SCORE), '100'],
    [String(RANK_IDS.MISSION), '20205']
  ]);
  const legacyBatch = unpack(service, 2010, [100003, [RANK_IDS.PET_SCORE]], 'pb_rev_rank');
  assert.deepEqual([legacyBatch.id, legacyBatch.infos[0].rank, legacyBatch.infos[0].value], ['100003', 1, '300']);

  const pb = codec.unpack('pb_batch_seq_rank', codec.pack('pb_batch_seq_rank', {
    seq_ranks: [{ id: '100002', rank_id_list: [String(RANK_IDS.PET_SCORE)] }]
  }));
  const pbBatch = unpack(service, 2004, pb, 'pb_batch_rev_rank');
  assert.deepEqual(pbBatch.rev_ranks.map(rev => [rev.id, rev.infos[0].rank, rev.infos[0].value]), [['100002', 2, '200']]);

  const cross = unpack(service, 2005, [RANK_IDS.PET_SCORE, RANK_IDS.PET_SCORE], 'pb_rank_cross_group_top');
  assert.deepEqual(cross.top_list.map(top => [top.server_id, top.rank_list.map(info => info.id)]), [
    ['1', ['100003', '100001']], ['2', ['100002']]
  ]);
});

test('backup readers prefer the last pre-update board and only empty when no participant exists', t => {
  const { service } = setup(t);
  service.recordScore({ rankId: RANK_IDS.SWAP_ARENA, participantId: 100001, value: 100 });
  service.recordScore({ rankId: RANK_IDS.SWAP_ARENA, participantId: 100001, value: 200 });
  const current = unpack(service, 2000, [RANK_IDS.SWAP_ARENA], 'rank_to_client');
  const backup = unpack(service, 2008, RANK_IDS.SWAP_ARENA, 'rank_to_client');
  assert.equal(objs(current)[0].value, '200');
  assert.equal(objs(backup)[0].value, '100');
  const batch = unpack(service, 2011, [RANK_IDS.SWAP_ARENA, RANK_IDS.MISSION], 'rank_to_client_list');
  assert.deepEqual(batch.client_list.map(board => board.rank_id), [String(RANK_IDS.SWAP_ARENA), String(RANK_IDS.MISSION)]);
  assert.equal(objs(batch.client_list[0])[0].value, '100');
  assert.equal(batch.client_list[1].rank_list.length, 1);
  assert.deepEqual(unpack(service, 2011, [], 'rank_to_client_list').client_list, []);
});

test('bubble updates remain bounded, transactional and visible on later boards', t => {
  const { fixture, service } = setup(t);
  const result = service.execute(2009, '  Local banner  ');
  assert.equal(result.schema, 'etf-fallback');
  assert.deepEqual(result.value, { id: '100001', notice: 'Local banner' });
  assert.deepEqual(fixture.store.read().state.rankBubble, { id: '100001', notice: 'Local banner' });
  const board = unpack(service, 2000, [RANK_IDS.MISSION], 'rank_to_client');
  assert.deepEqual(board.bubbles, [{ id: '100001', notice: 'Local banner' }]);
  fixture.open();
  const reopened = createRankService({ codec, store: fixture.store, tables });
  assert.deepEqual(unpack(reopened, 2000, [RANK_IDS.MISSION], 'rank_to_client').bubbles, board.bubbles);
  for (const input of [null, '', '   ', 'x'.repeat(57), 42]) assert.throws(() => service.execute(2009, input), error => error.code === 1);
});

test('encoding and SQLite failures roll back synchronisation in the same transaction', t => {
  const first = setup(t);
  const failingCodec = Object.create(codec);
  failingCodec.pack = (schema, ...args) => {
    if (schema === 'rank_to_client') throw new Error('encode fail');
    return codec.pack(schema, ...args);
  };
  const encodedFailure = createRankService({ codec: failingCodec, store: first.fixture.store, tables });
  assert.throws(() => encodedFailure.execute(2000, [RANK_IDS.MISSION]), /encode fail/);
  assert.equal(first.fixture.store.inspect(db => db.prepare('SELECT COUNT(*) AS count FROM rank_entries').get().count), 0);

  const second = setup(t);
  second.fixture.store.inspect(db => db.exec("CREATE TRIGGER reject_rank_insert BEFORE INSERT ON rank_entries BEGIN SELECT RAISE(ABORT,'deny'); END"));
  assert.throws(() => second.service.execute(2000, [RANK_IDS.MISSION]), /deny/);
  assert.equal(second.fixture.store.inspect(db => db.prepare('SELECT COUNT(*) AS count FROM rank_entries').get().count), 0);
});

test('malformed rank requests are rejected without client supplied state', t => {
  const { service } = setup(t);
  for (const [type, input] of [[2000, []], [2000, [0]], [2002, [RANK_IDS.POWER]], [2002, [RANK_IDS.POWER, 0]], [2005, [RANK_IDS.PET_SCORE]], [2006, []], [2007, [RANK_IDS.POWER]], [2008, [RANK_IDS.POWER]], [2010, [100001, []]], [2011, [0]]]) {
    assert.throws(() => service.execute(type, input), error => error.code === 1);
  }
});

test('sprint score items and extended progression ranks sync authoritatively for sole player', t => {
  const { fixture, service } = setup(t);
  const gameTables = readGameTables();
  fixture.store.transaction(model => {
    grantResources(model, [[1581000, 120], [1601000, 60]], gameTables);
  });

  const sprint265 = unpack(service, 2000, [265], 'rank_to_client');
  assert.equal(sprint265.self_rank, 1);
  assert.equal(sprint265.self_value, '120');
  assert.deepEqual(objs(sprint265).map(item => [item.id, item.value]), [['100001', '120']]);

  const sprint268 = unpack(service, 2000, [268], 'rank_to_client');
  assert.equal(sprint268.self_rank, 1);
  assert.equal(sprint268.self_value, '60');

  const lineupPower = unpack(service, 2000, [29], 'rank_to_client');
  assert.equal(lineupPower.self_rank, 1);
  assert.ok(BigInt(lineupPower.self_value) > 0n);

  const lineupLv = unpack(service, 2000, [28], 'rank_to_client');
  assert.equal(lineupLv.self_rank, 1);
  assert.ok(BigInt(lineupLv.self_value) > 0n);
});

test('baking house and minigame activity scores sync to rank_entries and reset daily board across game day', t => {
  let clock = Date.parse('2026-12-06T02:00:00Z'); // 10:00 UTC+8
  const fixture = createGameFixture(t, codec, { prefix: 'fc-rank-baking-' });
  const service = createRankService({ codec, store: fixture.store, tables, now: () => clock });
  const dayNow = Math.floor((clock / 1000 + 8 * 3600 - 5 * 3600) / 86400);

  // Fresh account without minigame_act_state table returns empty board cleanly
  const before = unpack(service, 2000, [439], 'rank_to_client');
  assert.equal(Number(before.self_rank ?? 0), 0);
  assert.equal((before.rank_list ?? []).length, 0);

  fixture.store.inspect(db => {
    db.exec(`CREATE TABLE IF NOT EXISTS minigame_act_state (
      role_id INTEGER NOT NULL, act_key TEXT NOT NULL, kind TEXT NOT NULL,
      data TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(role_id, act_key)
    )`);
    db.prepare('INSERT INTO minigame_act_state VALUES (?,?,?,?,?)').run(
      100001, 'baking:1101002', 'baking',
      JSON.stringify({ act_id: 1101002, version: 2, lv: 2, score: 110, daily_score: 110, day: dayNow }),
      Math.floor(clock / 1000)
    );
    db.prepare('INSERT INTO minigame_act_state VALUES (?,?,?,?,?)').run(
      100001, 'gopher:1001', 'gopher',
      JSON.stringify({ version: 1, score: 45, day: dayNow }),
      Math.floor(clock / 1000)
    );
  });

  // Baking House version 2 total (439) and daily (440) + Gopher (233) all rank #1
  const bakingTotal = unpack(service, 2000, [439], 'rank_to_client');
  assert.equal(bakingTotal.self_rank, 1);
  assert.equal(bakingTotal.self_value, '110');

  const bakingDaily = unpack(service, 2000, [440], 'rank_to_client');
  assert.equal(bakingDaily.self_rank, 1);
  assert.equal(bakingDaily.self_value, '110');

  const gopherBoard = unpack(service, 2000, [233], 'rank_to_client');
  assert.equal(gopherBoard.self_rank, 1);
  assert.equal(gopherBoard.self_value, '45');

  // Next game day: total score (439) stays #1, daily score (440) clears out of ranked list
  clock += 24 * 60 * 60 * 1000;
  const nextTotal = unpack(service, 2000, [439], 'rank_to_client');
  assert.equal(nextTotal.self_rank, 1);
  assert.equal(nextTotal.self_value, '110');

  const nextDaily = unpack(service, 2000, [440], 'rank_to_client');
  assert.equal(Number(nextDaily.self_rank ?? 0), 0);
  assert.equal((nextDaily.rank_list ?? []).length, 0);
});

test('categories 1-3: PvP, exploration, progression, camp hero power, and homeland 392 sync cleanly', t => {
  const { fixture, service } = setup(t);
  fixture.store.inspect(db => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS swap_arena_state (role_id INTEGER PRIMARY KEY, rank INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS hunter_arena_state (role_id INTEGER PRIMARY KEY, score INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS exploration_act_state (
        role_id INTEGER NOT NULL, module TEXT NOT NULL, act_id INTEGER NOT NULL,
        payload TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY(role_id, module, act_id)
      );
      CREATE TABLE IF NOT EXISTS relic_depot (role_id INTEGER NOT NULL, uid TEXT NOT NULL, level INTEGER NOT NULL, star INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS minigame_act_state (
        role_id INTEGER NOT NULL, act_key TEXT NOT NULL, kind TEXT NOT NULL,
        data TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(role_id, act_key)
      );
    `);
    db.prepare('INSERT OR REPLACE INTO swap_arena_state VALUES (?,?)').run(100001, 1);
    db.prepare('INSERT OR REPLACE INTO hunter_arena_state VALUES (?,?)').run(100001, 1250);
    db.prepare('INSERT OR REPLACE INTO exploration_act_state VALUES (?,?,?,?,?,?)').run(
      100001, 'treasure_hunt', 1, JSON.stringify({ box_award_num: 3, normal_award_num: 12 }), '2026-12-06', '2026-12-06'
    );
    db.prepare('INSERT INTO relic_depot VALUES (?,?,?,?)').run(100001, 'r1', 5, 2);
    db.prepare('INSERT OR REPLACE INTO minigame_act_state VALUES (?,?,?,?,?)').run(
      100001, 'homeland:1', 'homeland', JSON.stringify({ version: 1, score: 88, lv: 3 }), 1800000000
    );
  });

  // Swap arena + cross swap arena (53, 100, 152, 193)
  for (const id of [53, 100, 152, 193]) {
    const b = unpack(service, 2000, [id], 'rank_to_client');
    assert.equal(b.self_rank, 1, `rank ${id} should be #1`);
    assert.equal(b.self_value, '1');
  }
  // Arena + Tournament/Hunter cross sprint (1, 95, 101, 178, 194)
  for (const id of [1, 95, 101, 178, 194]) {
    const b = unpack(service, 2000, [id], 'rank_to_client');
    assert.equal(b.self_rank, 1, `rank ${id} should be #1`);
    assert.equal(b.self_value, '1250');
  }
  // Treasure Hunt (19), Relic (46, 14), Hero Dev (97), Homeland TypeConfig-only (392)
  assert.equal(unpack(service, 2000, [RANK_IDS.TREASURE_HUNT], 'rank_to_client').self_value, '15');
  assert.equal(unpack(service, 2000, [RANK_IDS.RELIC], 'rank_to_client').self_value, '1');
  assert.equal(unpack(service, 2000, [RANK_IDS.RELIC_POWER], 'rank_to_client').self_value, '150');
  assert.equal(unpack(service, 2000, [RANK_IDS.HERO_DEV], 'rank_to_client').self_rank, 1);
  assert.equal(unpack(service, 2000, [392], 'rank_to_client').self_value, '88');
});

test('category 4: baking settlement family snapshots rank_entries and enqueues #1 reward mail', t => {
  const { fixture, service } = setup(t);
  service.recordScore({ rankId: 439, participantId: 100001, value: 110, serverId: 1 });
  const family = createBakingSettlementFamily();
  assert.equal(family.matches({ family: 'baking' }), true);
  assert.equal(family.currencyPolicy, 'clear_on_settle');

  const snapshots = [], mails = [];
  const ctx = {
    serverId: 1,
    instance: { family: 'baking', version: 2 },
    globalStep: (_name, fn) => fixture.store.inspect(db => fn({
      db,
      snapshotRanking: (boardKey, rows) => snapshots.push({
        boardKey,
        rows: rows.map((row, index) => ({ roleId: row.roleId, rank: index + 1, score: String(row.score) }))
      })
    })),
    ranking: key => snapshots.find(s => s.boardKey === key).rows.map(row => ({
      role_id: row.roleId, rank_no: row.rank, score: row.score
    })),
    roleStep: (roleId, _name, fn) => fn({
      enqueueMail: msg => mails.push({ roleId, ...msg })
    })
  };
  family.settle(ctx);
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].boardKey, 'baking_score_439');
  assert.deepEqual(snapshots[0].rows, [{ roleId: 100001, rank: 1, score: '110' }]);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].roleId, 100001);
  assert.ok(Array.isArray(mails[0].awards) && mails[0].awards.length > 0);
});

test('baking minigame_act_state (act_key=baking:1101002, kind=main, relative day) syncs total rank 439 and daily composite [416, day]', t => {
  let clock = Date.parse('2026-12-06T09:53:11Z'); // 17:53:11 UTC+8
  const fixture = createGameFixture(t, codec, { prefix: 'fc-rank-baking-main-' });
  const service = createRankService({ codec, store: fixture.store, tables, now: () => clock });
  const roleId = fixture.store.state().roleId;
  fixture.store.inspect(db => {
    db.exec(`CREATE TABLE IF NOT EXISTS minigame_act_state (
      role_id INTEGER NOT NULL,
      act_key TEXT NOT NULL,
      kind TEXT NOT NULL,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY(role_id, act_key)
    )`);
    db.prepare('INSERT OR REPLACE INTO minigame_act_state VALUES (?,?,?,?,?)').run(
      roleId,
      'baking:1101002',
      'main',
      JSON.stringify({ act_id: 1101002, version: 2, score: 5632, daily_score: 3828, day: 8, updated: Math.floor(clock / 1000) }),
      new Date(clock).toISOString()
    );
  });

  const totalBoard = unpack(service, 2000, [439], 'rank_to_client');
  assert.equal(totalBoard.self_rank, 1);
  assert.equal(totalBoard.self_value, '5632');
  assert.equal(totalBoard.rank_list.length, 1);
  const firstEntry = objs(totalBoard)[0];
  assert.equal(firstEntry.id, String(roleId));
  assert.equal(firstEntry.rank_id, '439');
  assert.equal(firstEntry.rank, 1);
  assert.equal(firstEntry.value, '5632');
  assert.equal(firstEntry.extra ?? '', '');

  // BakingActEnterForm queries daily rank with composite [RankTable.Config[440].type, activityDay] = [416, 2].
  const dailyBoard = unpack(service, 2000, [[416, 2]], 'rank_to_client');
  assert.equal(dailyBoard.self_rank, 1);
  assert.equal(dailyBoard.self_value, '3828');
  assert.equal(dailyBoard.rank_list.length, 1);

  // Next game day: total board keeps 5632, daily composite [416, 2] clears out.
  clock += 24 * 60 * 60 * 1000;
  const nextTotal = unpack(service, 2000, [439], 'rank_to_client');
  assert.equal(nextTotal.self_rank, 1);
  assert.equal(nextTotal.self_value, '5632');
  const nextDaily = unpack(service, 2000, [[416, 2]], 'rank_to_client');
  assert.equal(Number(nextDaily.self_rank ?? 0), 0);
  assert.equal((nextDaily.rank_list ?? []).length, 0);
});

test('homeland_act exploration state syncs happiness to 402 composite board and safe TypeConfig-only mirroring works', t => {
  const { fixture, service } = setup(t);
  const roleId = fixture.store.state().roleId;
  fixture.store.inspect(db => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS exploration_act_state (
        role_id INTEGER NOT NULL, module TEXT NOT NULL, act_id INTEGER NOT NULL,
        payload TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY(role_id, module, act_id)
      );
      CREATE TABLE IF NOT EXISTS swap_arena_state (role_id INTEGER PRIMARY KEY, rank INTEGER NOT NULL);
    `);
    db.prepare('INSERT OR REPLACE INTO exploration_act_state VALUES (?,?,?,?,?,?)').run(
      roleId,
      'homeland_act',
      1085008,
      JSON.stringify({
        selected_hero_tid: 5040101,
        is_cleaned: true,
        clear_count: 1,
        task_score: 10,
        decorate_list: [{ furniture_tid: 1 }, { furniture_tid: 2 }]
      }),
      '2026-12-06',
      '2026-12-06'
    );
    db.prepare('INSERT OR REPLACE INTO swap_arena_state VALUES (?,?)').run(roleId, 1);
  });

  // Dream House version 8 (act_id=1085008) queries composite [[402, 1085008, 1]]
  const dreamHouse = unpack(service, 2000, [[402, 1085008, 1]], 'rank_to_client');
  assert.equal(dreamHouse.self_rank, 1);
  assert.equal(dreamHouse.self_value, '30');

  // Swap Arena (Config 53 -> TypeConfig-only 36) mirrors safely without colliding with other Config.tid
  const swapComposite = unpack(service, 2000, [[36, 1]], 'rank_to_client');
  assert.equal(swapComposite.self_rank, 1);
  assert.equal(swapComposite.self_value, '1');
});
