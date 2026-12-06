import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createGameCodec } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { createSeed } from './helpers/game-fixture.mjs';
import { composeRoleUid, migrateRoleUids } from '../scripts/migrate-role-uids.mjs';

const codec = createGameCodec();
const OPENED_AT = Math.floor(Date.parse('2026-11-28T05:00:00+08:00') / 1000);

test('empty realm allocates Uid.Compose(seq, serverId) role IDs compatible with client Uid.ExtractServer', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-role-uid-alloc-'));
  const dbPath = path.join(dir, 'game.sqlite');

  const profile = Object.freeze({
    roleId: 100001,
    serverId: 1,
    serverName: 'Realm 1',
    roleName: 'Adventurer',
    launchProfileId: 'uid-alloc-realm-1',
    activityWindowAnchor: OPENED_AT,
    serverOpenedAt: OPENED_AT,
    emptyRealm: true
  });
  const store = createGameStore({
    databasePath: dbPath,
    seed: opts => createSeed(codec, { ...profile, ...opts }),
    codec,
    serverOpenedAt: OPENED_AT,
    launchProfile: profile
  });
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const first = store.resolveAccount('acct-1');
  const second = store.resolveAccount('acct-2');
  assert.equal(first.roleId, composeRoleUid(1, 1));
  assert.equal(second.roleId, composeRoleUid(2, 1));
  assert.ok(first.roleId > 100000 && first.roleId % 100000 === 1);
  assert.ok(second.roleId > 100000 && second.roleId % 100000 === 1);
});

test('migrateRoleUids atomically remaps legacy role_id <= 100000 across all tables with clean FK check', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-role-uid-mig-'));
  const dbPath = path.join(dir, 'game.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const store = createGameStore({
    databasePath: dbPath,
    seed: () => createSeed(codec, { roleId: 1, serverId: 1 }),
    codec,
    serverOpenedAt: OPENED_AT
  });
  store.inspect(db => {
    db.prepare('INSERT INTO accounts (account_id, role_id, login_code, phone, created_at, updated_at) VALUES (?,?,?,?,?,?)')
      .run('acct-legacy-1', 1, 'code-1', '', '2026-12-01', '2026-12-01');
    db.exec(`CREATE TABLE IF NOT EXISTS rank_entries (
      rank_id INTEGER, scope_key TEXT, period_key TEXT, participant_id TEXT, server_id INTEGER, value TEXT, extra BLOB, updated_at INTEGER
    )`);
    db.prepare("INSERT INTO rank_entries VALUES (10, 'server:1', 'persistent', '1', 1, '52', NULL, 1)").run();
  });
  store.close();

  const db = new DatabaseSync(dbPath);
  const dry = migrateRoleUids(db, { apply: false });
  assert.equal(dry.applied, false);
  assert.deepEqual(dry.mapping, [{ oldId: 1, newId: 100001, serverId: 1 }]);

  const res = migrateRoleUids(db, { apply: true });
  assert.equal(res.applied, true);
  assert.deepEqual(res.fkErrors, []);
  assert.equal(db.prepare('SELECT role_id FROM roles').get().role_id, 100001);
  assert.equal(db.prepare('SELECT role_id FROM accounts WHERE account_id=?').get('acct-legacy-1').role_id, 100001);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM login_modules WHERE role_id=100001').get().c > 0, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM login_modules WHERE role_id=1').get().c, 0);
  assert.equal(db.prepare('SELECT participant_id FROM rank_entries WHERE rank_id=10').get().participant_id, '100001');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
  db.close();
});
