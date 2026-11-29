import { GameError } from './hero-progression.mjs';
import { sqliteTransaction } from '../storage/sqlite-transaction.mjs';

const PAGE_SIZE = 50;
const MAX_BAN_TIME = 4294967295;

const playerColumns = `r.role_id, r.server_id, r.created_at,
  gm_nickname(json_extract(r.profile_json, '$.nick_name')) nickname,
  json_extract(r.profile_json, '$.level') level, json_extract(r.profile_json, '$.exp') exp,
  coalesce(a.account_id,w.account_id) account_id, a.phone, w.balance_cents, b.banned_at, b.expires_at, b.reason`;
const playerTables = `FROM roles r
  LEFT JOIN accounts a ON a.role_id=r.role_id
  LEFT JOIN local_wallets w ON w.role_id=r.role_id
  LEFT JOIN gm_player_bans b ON b.role_id=r.role_id`;

function positiveId(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^[1-9]\d*$/.test(value))) {
    throw new GameError(1, '请输入有效的角色 ID');
  }
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new GameError(1, '请输入有效的角色 ID');
  return id;
}

function reasonText(value) {
  const reason = typeof value === 'string' ? value.trim() : '';
  if (!reason || reason.length > 200) throw new GameError(1, '请填写操作原因，最多 200 字');
  return reason;
}

export function createPlayerOperations({ store, serverId, audit, now = Date.now, isOnline, disconnect }) {
  const at = () => Math.floor(now() / 1000);
  store.inspect(db => {
    db.exec(`CREATE TABLE IF NOT EXISTS gm_player_bans (
      role_id INTEGER PRIMARY KEY REFERENCES roles(role_id),
      banned_at INTEGER NOT NULL,
      expires_at INTEGER,
      reason TEXT NOT NULL
    )`);
    db.function('gm_nickname', { deterministic: true }, name => typeof name === 'string' ? Buffer.from(name, 'base64').toString() : '');
  });

  function publicPlayer(row) {
    const { banned_at, expires_at, reason, ...player } = row;
    return {
      ...player, online: isOnline(row.role_id),
      ban: banned_at == null ? null : {
        banned_at, expires_at, reason, active: expires_at == null || expires_at > at()
      }
    };
  }

  function list({ query = '', after = 0 } = {}) {
    const term = String(query).trim();
    if (term.length > 128) throw new GameError(1, '搜索条件最多 128 字');
    const cursor = Number(after);
    if (!Number.isSafeInteger(cursor) || cursor < 0) throw new GameError(1, '无效的分页位置');
    const exact = /^[1-9]\d*$/.test(term) && Number.isSafeInteger(Number(term)) ? Number(term) : null;
    const rows = store.inspect(db => db.prepare(`SELECT ${playerColumns} ${playerTables}
      WHERE r.server_id=$server AND r.role_id>$after AND (
        $q='' OR CASE WHEN EXISTS (SELECT 1 FROM roles WHERE server_id=$server AND role_id=$exact)
        THEN r.role_id=$exact
        ELSE instr(lower(coalesce(a.account_id,w.account_id,'')),lower($q))>0 OR instr(coalesce(a.phone,''),$q)>0
          OR instr(lower(gm_nickname(json_extract(r.profile_json,'$.nick_name'))),lower($q))>0
        END
      ) ORDER BY r.role_id LIMIT $limit`).all({ server: serverId, after: cursor, q: term, exact, limit: PAGE_SIZE + 1 }));
    const players = rows.slice(0, PAGE_SIZE).map(publicPlayer);
    return { players, next: rows.length > PAGE_SIZE ? players.at(-1).role_id : null };
  }

  function detail(value) {
    const id = positiveId(value);
    return store.inspect(db => {
      const row = db.prepare(`SELECT ${playerColumns} ${playerTables} WHERE r.server_id=? AND r.role_id=?`).get(serverId, id);
      if (!row) throw new GameError(1, '该区服没有此角色');
      const heroes = db.prepare('SELECT count(*) n FROM heroes WHERE role_id=?').get(id).n;
      const balances = db.prepare('SELECT tid, amount FROM resources WHERE role_id=? AND tid IN (?,?,?)')
        .all(id, '101500', '201500', '701500');
      const history = db.prepare(`SELECT action,operator,reason,at FROM ops_audit
        WHERE target=? AND action IN ('player.ban','player.unban','player.kick') ORDER BY id DESC LIMIT 20`).all(String(id));
      return { ...publicPlayer(row), heroes, balances, history };
    });
  }

  function ban({ roleId, reason, expiresAt = null }) {
    const id = positiveId(roleId);
    const why = reasonText(reason);
    const time = at();
    const expires = expiresAt == null ? null : Number(expiresAt);
    if (expires != null && (!Number.isSafeInteger(expires) || expires <= time || expires > MAX_BAN_TIME)) {
      throw new GameError(1, '解封时间必须晚于当前时间');
    }
    store.inspect(db => sqliteTransaction(db, () => {
      if (!db.prepare('SELECT 1 FROM roles WHERE server_id=? AND role_id=?').get(serverId, id)) {
        throw new GameError(1, '该区服没有此角色');
      }
      const before = db.prepare('SELECT * FROM gm_player_bans WHERE role_id=?').get(id);
      if (before && before.expires_at === expires && before.reason === why) return;
      db.prepare(`INSERT INTO gm_player_bans (role_id,banned_at,expires_at,reason) VALUES (?,?,?,?)
        ON CONFLICT(role_id) DO UPDATE SET banned_at=excluded.banned_at,expires_at=excluded.expires_at,reason=excluded.reason`)
        .run(id, time, expires, why);
      audit('admin', 'player.ban', id, before, { banned_at: time, expires_at: expires }, why);
    }));
    const disconnected = disconnect(id);
    return { player: detail(id), disconnected };
  }

  function unban({ roleId, reason }) {
    const id = positiveId(roleId);
    const why = reasonText(reason);
    store.inspect(db => sqliteTransaction(db, () => {
      if (!db.prepare('SELECT 1 FROM roles WHERE server_id=? AND role_id=?').get(serverId, id)) {
        throw new GameError(1, '该区服没有此角色');
      }
      const before = db.prepare('DELETE FROM gm_player_bans WHERE role_id=? RETURNING *').get(id);
      if (before) audit('admin', 'player.unban', id, before, {}, why);
    }));
    return { player: detail(id) };
  }

  function kick({ roleId, reason }) {
    const id = positiveId(roleId);
    const why = reasonText(reason);
    const player = detail(id);
    if (!player.online) throw new GameError(1, '该角色当前离线');
    audit('admin', 'player.kick', id, { online: true }, { online: false }, why);
    const disconnected = disconnect(id);
    return { player: detail(id), disconnected };
  }

  const isBanned = roleId => store.inspect(db => Boolean(db.prepare(`SELECT 1 FROM gm_player_bans
    WHERE role_id=? AND (expires_at IS NULL OR expires_at>?)`).get(roleId, at())));
  const isAccountBanned = accountId => store.inspect(db => Boolean(db.prepare(`SELECT 1 FROM gm_player_bans b
    JOIN roles r ON r.role_id=b.role_id
    WHERE b.role_id=coalesce((SELECT role_id FROM accounts WHERE account_id=$id),
      (SELECT role_id FROM local_wallets WHERE account_id=$id))
      AND r.server_id=$server AND (b.expires_at IS NULL OR b.expires_at>$now)`)
    .get({ id: accountId, server: serverId, now: at() })));

  return { list, detail, ban, unban, kick, isBanned, isAccountBanned };
}
