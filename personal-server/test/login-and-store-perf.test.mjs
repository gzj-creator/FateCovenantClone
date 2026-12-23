import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createGameCodec } from '../protocol/game-codec.mjs';
import { readGeneratedTables, readHeroTables } from '../config/hero-tables.mjs';
import { readMinigameActTables } from '../config/minigame-act-tables.mjs';
import { tableAsset } from '../assets.mjs';
import { loadSkillDatabase, getHeroSkills, getSkillById } from '../game/effects/skill-integration.mjs';
import { createEventBus } from '../game/event-bus.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';

const codec = createGameCodec();

test('PF2: loadSkillDatabase and table readers memoize parsed assets without duplicate disk reads', () => {
  const db1 = loadSkillDatabase();
  assert.ok(db1 && Array.isArray(db1.heroes) && db1.heroes.length > 0);
  readHeroTables();
  readMinigameActTables();

  let diskReads = 0;
  const origReadFileSync = fs.readFileSync;
  fs.readFileSync = function patchedReadFileSync(...args) {
    diskReads += 1;
    return origReadFileSync.apply(this, args);
  };
  try {
    const db2 = loadSkillDatabase();
    assert.equal(db2, db1);
    const sampleHero = db1.heroes[0];
    assert.deepEqual(getHeroSkills(sampleHero.id, db2), sampleHero.skills);
    if (sampleHero.skills.length > 0) {
      assert.equal(getSkillById(sampleHero.skills[0].id, db2), sampleHero.skills[0]);
    }
    const sub = readGeneratedTables(tableAsset('HeroTable.data.lua.json'), ['Hero', 'Quality']);
    assert.equal(sub.Hero, readHeroTables().Hero);
    assert.equal(diskReads, 0, 'memoized skill database and subtable caches must perform zero disk reads');
  } finally {
    fs.readFileSync = origReadFileSync;
  }
});

test('PF2: store.batch coalesces nested transactions, skips unchanged tables, defers afterCommit, and rolls back atomically', t => {
  const events = [];
  const eventBus = createEventBus({ logger: () => {} });
  eventBus.on('test.domain', ev => events.push(`sync:${ev.step}`));

  const fixture = createGameFixture(t, codec, { eventBus });
  const { store } = fixture;

  store.inspect(db => db.exec(`
    CREATE TEMP TABLE write_audit (tbl TEXT, key TEXT);
    CREATE TEMP TRIGGER tr_roles BEFORE INSERT ON roles BEGIN INSERT INTO write_audit VALUES ('roles', CAST(NEW.role_id AS TEXT)); END;
    CREATE TEMP TRIGGER tr_modules BEFORE INSERT ON login_modules BEGIN INSERT INTO write_audit VALUES ('login_modules', CAST(NEW.module_id AS TEXT)); END;
    CREATE TEMP TRIGGER tr_heroes BEFORE INSERT ON heroes BEGIN INSERT INTO write_audit VALUES ('heroes', NEW.uid); END;
    CREATE TEMP TRIGGER tr_resources BEFORE INSERT ON resources BEGIN INSERT INTO write_audit VALUES ('resources', NEW.tid); END;
    CREATE TEMP TRIGGER tr_guides BEFORE INSERT ON guides BEGIN INSERT INTO write_audit VALUES ('guides', NEW.guide_key); END;
    CREATE TEMP TRIGGER tr_play_lineups BEFORE INSERT ON play_lineups BEGIN INSERT INTO write_audit VALUES ('play_lineups', CAST(NEW.lineup_type AS TEXT)); END;
  `));

  // 20 nested no-op transactions inside store.batch must emit zero SQLite writes.
  store.batch(() => {
    for (let i = 0; i < 20; i += 1) {
      store.transaction(() => {});
    }
  });
  assert.deepEqual(
    store.inspect(db => db.prepare('SELECT tbl, key FROM write_audit').all()),
    [],
    'no-op batched transactions must write zero rows'
  );

  // Mutating a single resource across two nested transactions writes only that resource and defers afterCommit until outer COMMIT.
  const firstTid = [...store.read().resources.keys()][0];
  const beforeAmount = String(store.read().resources.get(firstTid).num);
  const nextAmount = String(BigInt(beforeAmount) + 77n);

  store.batch(() => {
    store.transaction(model => {
      model.resources.get(firstTid).num = nextAmount;
      eventBus.emit('test.domain', { step: 1 });
      eventBus.afterCommit(() => {
        // When afterCommit runs, outer COMMIT must already be finished.
        events.push('afterCommit:1');
      });
    });
    // In-batch state() and read() must immediately reflect uncommitted changes.
    assert.equal(String(store.read().resources.get(firstTid).num), nextAmount);
    assert.deepEqual(events, ['sync:1'], 'afterCommit must not fire before outer batch commits');
    store.transaction(() => {
      eventBus.emit('test.domain', { step: 2 });
      eventBus.afterCommit(() => events.push('afterCommit:2'));
    });
  });

  assert.deepEqual(events, ['sync:1', 'sync:2', 'afterCommit:1', 'afterCommit:2']);
  const written = store.inspect(db => db.prepare('SELECT tbl, key FROM write_audit').all());
  assert.deepEqual(
    written.map(r => ({ tbl: r.tbl, key: r.key })),
    [{ tbl: 'resources', key: String(firstTid) }],
    'dirty-diff writeModel must only upsert the single modified resource without rewriting heroes, guides, roles or modules'
  );

  // Failure in a later nested transaction rolls back earlier mutations and discards deferred callbacks.
  events.length = 0;
  assert.throws(() => {
    store.batch(() => {
      store.transaction(model => {
        model.resources.get(firstTid).num = '999999999';
        eventBus.afterCommit(() => events.push('must-not-run'));
      });
      store.transaction(() => {
        throw new Error('batch-abort');
      });
    });
  }, /batch-abort/);

  assert.equal(String(store.read().resources.get(firstTid).num), nextAmount);
  assert.deepEqual(events, []);
  fixture.open();
  assert.equal(String(fixture.store.read().resources.get(firstTid).num), nextAmount);
});
