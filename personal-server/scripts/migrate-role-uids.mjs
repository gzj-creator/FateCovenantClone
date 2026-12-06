import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const UID_RESERVED_SERVER = 100000;

export function composeRoleUid(seq, serverId) {
  const s = Number(seq);
  const sid = Number(serverId);
  if (!Number.isSafeInteger(s) || s <= 0) throw new Error(`Invalid role uid sequence: ${seq}`);
  if (!Number.isSafeInteger(sid) || sid < 0 || sid >= UID_RESERVED_SERVER) {
    throw new Error(`Invalid server id for role uid: ${serverId}`);
  }
  return s * UID_RESERVED_SERVER + sid;
}

const ROLE_ID_COLUMNS = new Set([
  'role_id',
  'target_role_id',
  'applicant_role_id',
  'blocked_role_id',
  'giver_role_id',
  'receiver_role_id',
  'friend_role_id',
  'leader_role_id',
  'requester_role_id',
  'win_role_id',
  'atk_role_id',
  'def_role_id',
  'attack_role_id',
  'leader_id',
  'impeach_uid'
]);

export function planRoleUidMigration(db) {
  const roles = db.prepare('SELECT role_id, server_id FROM roles ORDER BY role_id ASC').all();
  const existing = new Set(roles.map(r => Number(r.role_id)));
  const maxValidSeq = roles.reduce((acc, r) => {
    const id = Number(r.role_id);
    return id > UID_RESERVED_SERVER ? Math.max(acc, Math.floor(id / UID_RESERVED_SERVER)) : acc;
  }, 0);
  let nextSeq = maxValidSeq;
  const mapping = [];
  for (const row of roles) {
    const oldId = Number(row.role_id);
    const serverId = Number(row.server_id);
    if (oldId > UID_RESERVED_SERVER && (oldId % UID_RESERVED_SERVER) === serverId) continue;
    let newId;
    do {
      nextSeq += 1;
      newId = composeRoleUid(nextSeq, serverId);
    } while (existing.has(newId));
    existing.add(newId);
    mapping.push({ oldId, newId, serverId });
  }
  return mapping;
}

export function migrateRoleUids(db, { apply = false } = {}) {
  const mapping = planRoleUidMigration(db);
  if (!mapping.length || !apply) {
    return { applied: false, mapping, updatedTables: [], fkErrors: [] };
  }

  const tables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  ).all().map(r => r.name);

  const updatedTables = [];
  const prevFk = db.prepare('PRAGMA foreign_keys').get().foreign_keys;
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const table of tables) {
      const cols = db.prepare(`PRAGMA table_info("${table}")`).all().map(c => c.name);
      for (const col of cols) {
        if (!ROLE_ID_COLUMNS.has(col)) continue;
        let changed = 0;
        for (const { oldId, newId } of mapping) {
          const res = db.prepare(`UPDATE "${table}" SET "${col}"=? WHERE "${col}"=?`).run(newId, oldId);
          changed += Number(res.changes ?? 0);
          // Also handle TEXT columns storing stringified role ids (e.g. requester_role_id).
          const resText = db.prepare(`UPDATE "${table}" SET "${col}"=? WHERE "${col}"=?`).run(String(newId), String(oldId));
          changed += Number(resText.changes ?? 0);
        }
        if (changed > 0) updatedTables.push({ table, column: col, changes: changed });
      }
    }

    // Update roles.metadata_json roleId field if present.
    for (const { oldId, newId } of mapping) {
      const row = db.prepare('SELECT metadata_json FROM roles WHERE role_id=?').get(newId);
      if (row?.metadata_json) {
        try {
          const meta = JSON.parse(row.metadata_json);
          if (Number(meta.roleId) === oldId) {
            meta.roleId = newId;
            db.prepare('UPDATE roles SET metadata_json=? WHERE role_id=?').run(JSON.stringify(meta), newId);
            updatedTables.push({ table: 'roles', column: 'metadata_json', changes: 1 });
          }
        } catch {}
      }
    }

    // Update rank tables storing participant_id as text.
    for (const table of ['rank_entries', 'rank_score_reached']) {
      if (!tables.includes(table)) continue;
      let changed = 0;
      for (const { oldId, newId } of mapping) {
        const res = db.prepare(`UPDATE "${table}" SET participant_id=? WHERE participant_id=?`).run(String(newId), String(oldId));
        changed += Number(res.changes ?? 0);
      }
      if (changed > 0) updatedTables.push({ table, column: 'participant_id', changes: changed });
    }

    // Update rank_backups entries_json participantId references.
    if (tables.includes('rank_backups')) {
      const rows = db.prepare('SELECT backup_id, entries_json FROM rank_backups').all();
      const mapByOld = new Map(mapping.map(m => [String(m.oldId), String(m.newId)]));
      let changed = 0;
      for (const row of rows) {
        try {
          const entries = JSON.parse(row.entries_json);
          if (!Array.isArray(entries)) continue;
          let dirty = false;
          for (const entry of entries) {
            const next = mapByOld.get(String(entry.participantId));
            if (next) {
              entry.participantId = next;
              dirty = true;
            }
          }
          if (dirty) {
            db.prepare('UPDATE rank_backups SET entries_json=? WHERE backup_id=?').run(JSON.stringify(entries), row.backup_id);
            changed += 1;
          }
        } catch {}
      }
      if (changed > 0) updatedTables.push({ table: 'rank_backups', column: 'entries_json', changes: changed });
    }

    // Update gm_mail_batches signature roleIds if present.
    if (tables.includes('gm_mail_batches')) {
      const rows = db.prepare('SELECT request_id, signature FROM gm_mail_batches').all();
      const mapByOld = new Map(mapping.map(m => [m.oldId, m.newId]));
      let changed = 0;
      for (const row of rows) {
        try {
          const sig = JSON.parse(row.signature);
          if (Array.isArray(sig.roleIds)) {
            let dirty = false;
            sig.roleIds = sig.roleIds.map(id => {
              const next = mapByOld.get(Number(id));
              if (next !== undefined) { dirty = true; return next; }
              return id;
            });
            if (dirty) {
              db.prepare('UPDATE gm_mail_batches SET signature=? WHERE request_id=?').run(JSON.stringify(sig), row.request_id);
              changed += 1;
            }
          }
        } catch {}
      }
      if (changed > 0) updatedTables.push({ table: 'gm_mail_batches', column: 'signature', changes: changed });
    }

    const fkErrors = db.prepare('PRAGMA foreign_key_check').all();
    if (fkErrors.length > 0) {
      throw new Error(`Foreign key check failed after role UID migration: ${JSON.stringify(fkErrors.slice(0, 5))}`);
    }
    const quick = db.prepare('PRAGMA quick_check').all();
    if (!quick.length || quick[0].quick_check !== 'ok') {
      throw new Error(`SQLite quick_check failed after role UID migration: ${JSON.stringify(quick)}`);
    }

    db.exec('COMMIT');
    return { applied: true, mapping, updatedTables, fkErrors: [] };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  } finally {
    if (prevFk) db.exec('PRAGMA foreign_keys = ON');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const dbPath = args.find(a => !a.startsWith('--'));
  const apply = args.includes('--apply');
  if (!dbPath) {
    console.error('Usage: node scripts/migrate-role-uids.mjs <sqlite-path> [--apply]');
    process.exit(2);
  }
  const db = new DatabaseSync(dbPath, { readOnly: !apply });
  try {
    const result = migrateRoleUids(db, { apply });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    db.close();
  }
}
