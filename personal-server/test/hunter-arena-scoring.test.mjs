import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameCodec } from '../protocol/game-codec.mjs';
import { readHunterArenaTables } from '../config/arena-tables.mjs';
import {
  computeHunterArenaScoreChange,
  createHunterArenaService,
  hunterArenaLevelForScore
} from '../game/hunter-arena-service.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';

const codec = createGameCodec();
const tables = readHunterArenaTables();
const NOW = 1798785900000;

test('computeHunterArenaScoreChange follows ELO direction, min_win_gain, min_score floor, and Lv.16 elo_index_fix=0', () => {
  const lv1 = hunterArenaLevelForScore(tables.level, 1100);
  const equalWin = computeHunterArenaScoreChange({ atkScore: 1100, defScore: 1100, won: true, constant: tables.const, levelRow: lv1 });
  const higherWin = computeHunterArenaScoreChange({ atkScore: 1100, defScore: 1200, won: true, constant: tables.const, levelRow: lv1 });
  const lowerWin = computeHunterArenaScoreChange({ atkScore: 1100, defScore: 1000, won: true, constant: tables.const, levelRow: lv1 });
  assert.ok(higherWin.atkDelta > equalWin.atkDelta && equalWin.atkDelta > lowerWin.atkDelta);
  assert.ok(lowerWin.atkDelta >= Number(tables.const.min_win_gain));
  assert.equal(equalWin.atkDelta, -equalWin.defDelta);
  // Defender at min_score (1000) cannot drop below 1000
  assert.equal(lowerWin.defNewScore, 1000);
  assert.equal(lowerWin.defDelta, 0);

  // Attacker at min_score (1000) losing clamps atkDelta to 0 while defender still gains
  const floorLoss = computeHunterArenaScoreChange({ atkScore: 1000, defScore: 1050, won: false, constant: tables.const, levelRow: lv1 });
  assert.equal(floorLoss.atkNewScore, 1000);
  assert.equal(floorLoss.atkDelta, 0);
  assert.ok(floorLoss.defDelta >= Number(tables.const.min_win_gain));
  assert.equal(floorLoss.defNewScore, 1050 + floorLoss.defDelta);

  // Top tier (Lv.16, elo_index_fix = 0) must not divide by zero
  const lv16 = hunterArenaLevelForScore(tables.level, 6500);
  assert.equal(Number(lv16.elo_index_fix), 0);
  const topWin = computeHunterArenaScoreChange({ atkScore: 6500, defScore: 6600, won: true, constant: tables.const, levelRow: lv16 });
  assert.ok(Number.isSafeInteger(topWin.atkDelta) && topWin.atkDelta >= Number(tables.const.min_win_gain));
  assert.equal(topWin.defDelta, -topWin.atkDelta);
});

test('HunterArena 84005 matches tier-range opponent score and persists distinct atk_change / def_change in reports', async t => {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-hunter-score-' });
  const service = createHunterArenaService({
    store: fixture.store,
    codec,
    tables,
    serverOpenedAt: Math.floor(NOW / 1000) - 5 * 86400,
    now: () => NOW
  });

  const res = await service.execute(84005);
  const fight = codec.unpack('pb_fight_response', res.data);
  const rsp = codec.unpack('pb_hunter_arena_fight_rsp', Buffer.from(fight.stm.stm_data, 'base64'));
  const atkOld = Number(rsp.atk_change.old_score);
  const atkNew = Number(rsp.atk_change.new_score);
  const defOld = Number(rsp.def_change.old_score);
  const defNew = Number(rsp.def_change.new_score);

  assert.equal(atkOld, 1100);
  assert.ok(defOld >= 1000 && defOld <= 1200, `expected opponent score in [1000, 1200], got ${defOld}`);
  assert.ok(atkNew >= 1000 && defNew >= 1000);
  if (res.value.won) {
    assert.ok(atkNew > atkOld);
    assert.ok(defNew <= defOld);
  } else {
    assert.ok(atkNew <= atkOld);
    assert.ok(defNew > defOld);
  }

  // Persisted report in loginPayload must match distinct atk_change and def_change
  const login = codec.unpack('pb_hunter_arena_login', service.loginPayload());
  assert.equal(login.hunter_arena.fight_reports.length, 1);
  const rep = login.hunter_arena.fight_reports[0];
  assert.equal(Number(rep.atk_change.old_score), atkOld);
  assert.equal(Number(rep.atk_change.new_score), atkNew);
  assert.equal(Number(rep.def_change.old_score), defOld);
  assert.equal(Number(rep.def_change.new_score), defNew);
  assert.equal(Number(rep.score_change), atkNew - atkOld);
});

test('HunterArena migrates legacy hunter_arena_reports schema and derives opposite-sign def_change fallback', t => {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-hunter-legacy-' });
  fixture.store.inspect(db => {
    db.exec('DROP TABLE IF EXISTS hunter_arena_reports');
    db.exec('CREATE TABLE hunter_arena_reports (' +
      'role_id INTEGER NOT NULL, fight_uid INTEGER NOT NULL, score_change INTEGER NOT NULL,' +
      'fight_stamp INTEGER NOT NULL, enemy_id INTEGER NOT NULL, is_atk INTEGER NOT NULL,' +
      'is_win INTEGER NOT NULL, locked INTEGER NOT NULL, old_score INTEGER NOT NULL, new_score INTEGER NOT NULL,' +
      'PRIMARY KEY(role_id, fight_uid))');
    db.prepare('INSERT INTO hunter_arena_reports VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(fixture.store.state().roleId, 1798785851001, -10, 1798785851, -303, 1, 0, 0, 1100, 1090);
  });

  const service = createHunterArenaService({
    store: fixture.store,
    codec,
    tables,
    serverOpenedAt: Math.floor(NOW / 1000) - 5 * 86400,
    now: () => NOW
  });
  const login = codec.unpack('pb_hunter_arena_login', service.loginPayload());
  assert.equal(login.hunter_arena.fight_reports.length, 1);
  const rep = login.hunter_arena.fight_reports[0];
  assert.equal(Number(rep.atk_change.old_score), 1100);
  assert.equal(Number(rep.atk_change.new_score), 1090);
  assert.equal(Number(rep.def_change.old_score), 1100);
  assert.equal(Number(rep.def_change.new_score), 1110);
});
