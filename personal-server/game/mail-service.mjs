import { GameError } from './hero-progression.mjs';
import { grantResources, partitionGrantableResources, rewardHandlerFor } from './resources.mjs';
import { INT64_MAX, int64 } from './develop-support.mjs';
import { sqliteTransaction } from '../storage/sqlite-transaction.mjs';

const MAIL_COMMANDS = new Set([3000, 3001, 3002, 3003, 3004, 3005, 3006]);
// MailTable.data row 11400 is the first ordinary (type=1) system mail. tid=0 is
// not a valid config and makes the native client throw at Mail.lua:173, which
// drops the whole module 93 mail list (observed 2026-10-28).
const MAIL_CONFIG_TID = 11400;
// ResTable.Type[1400] is MailRes. A 900 push reaches MailMgr.RevNewMail ->
// ResMgr.Parse, which dispatches each pb_res_change by tid to MailRes.ResChange.
// new_bin is a packed pb_mail; new_num=0 means delete, any nonzero value adds.
const MAIL_RESOURCE_TID = 1400;
const MAX_MAIL_AWARD_COUNT = 1000000000;
const MAX_GM_BEADS_PER_MAIL = 100;
const fail = (code, message) => { throw new GameError(code, message); };
const integer = (value, min, max, message) => {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail(1, message);
  return value;
};
const mailIdText = (value, message = 'Invalid mail ID') => int64(value, message, { min: 1n, max: INT64_MAX });
const mailIdValue = value => {
  const text = mailIdText(value);
  return BigInt(text) <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(text) : text;
};
const MAIL_COLUMNS = `CAST(mail_id AS TEXT) AS mail_id, role_id, request_id, tid, send_name, title, content,
  send_time, expire_at, read, received, deleted, award_json, created_at`;
const text = (value, name, max) => {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) fail(1, 'Invalid mail ' + name);
  return value;
};
const requestKey = value => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.:-]{1,120}$/.test(value)) fail(1, 'Invalid mail request ID');
  return value;
};

function awards(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > 32) fail(1, 'Invalid mail awards');
  return value.map(row => ({
    tid: integer(Number(row?.tid ?? row?.id), 1, 2147483647, 'Invalid mail award item'),
    count: integer(Number(row?.count ?? row?.num), 1, MAX_MAIL_AWARD_COUNT, 'Invalid mail award count')
  }));
}

function assertGrantableMailAwards(rows, tables) {
  const { pending } = partitionGrantableResources(rows.map(row => [row.tid, row.count]), tables);
  if (pending.length) {
    fail(5, 'Mail award has no production resource handler: ' + pending.map(row => row.tid).join(','));
  }
}

function awardMessage(rows) {
  return rows.map(row => ({ id: row.tid, count: row.count }));
}

export function createMailService({ store, codec, tables, voucher, publish = () => {}, now = () => Math.floor(Date.now() / 1000), logger = () => {} }) {
  function roleForAccount(db, accountId) {
    const row = db.prepare('SELECT role_id FROM accounts WHERE account_id=?').get(accountId)
      ?? db.prepare('SELECT role_id FROM local_wallets WHERE account_id=?').get(accountId);
    if (!row) fail(1, 'Unknown local account for mail');
    return row.role_id;
  }
  function mailRow(db, roleId, mailId) {
    const row = db.prepare(`SELECT ${MAIL_COLUMNS} FROM game_mails WHERE role_id=? AND mail_id=? AND deleted=0`)
      .get(roleId, mailIdText(mailId));
    if (!row) fail(5, 'Mail does not exist');
    return row;
  }
  function expiry(value, allowExpired = false) {
    if (value === undefined || value === null || value === '' || value === 0 || value === '0') return 0;
    let seconds;
    if (typeof value === 'number') seconds = value;
    else if (typeof value === 'string' && /^\d+$/.test(value)) seconds = Number(value);
    else if (typeof value === 'string') seconds = Math.floor(Date.parse(value) / 1000);
    else fail(1, 'Invalid mail expiry');
    if (!Number.isSafeInteger(seconds) || seconds <= 0) fail(1, 'Invalid mail expiry');
    if (!allowExpired && seconds <= now()) fail(1, 'Mail expiry must be in the future');
    return seconds;
  }
  function brief(row, current = now()) {
    const award = JSON.parse(row.award_json);
    return {
      tid: row.tid, id: mailIdValue(row.mail_id), send_time: row.send_time,
      read: Boolean(row.read), received: Boolean(row.received), title: row.title,
      award: awardMessage(award), is_full_info: true,
      expire_time: row.expire_at > 0 ? Math.max(0, row.expire_at - current) : 0,
      expire_convert_time: row.expire_at
    };
  }
  function fullMail(row, current = now()) {
    const award = JSON.parse(row.award_json);
    return {
      ...brief(row, current), send_name: row.send_name, content: row.content,
      award: award.map(item => ({ tid: item.tid, num: item.count })),
      params: Buffer.alloc(0), common_ref: 0
    };
  }
  function publishNewMail(mailId, roleId) {
    try {
      const row = store.inspect(db => db.prepare(`SELECT ${MAIL_COLUMNS} FROM game_mails WHERE mail_id=? AND deleted=0`)
        .get(mailIdText(mailId)));
      if (!row) return;
      const newBin = codec.pack('pb_mail', fullMail(row)).toString('base64');
      publish(900, codec.pack('pb_rev_new_mail_info', {
        res: {
          changes: [{ tid: String(MAIL_RESOURCE_TID), new_num: '1', diff_num: '0', new_bin: newBin }],
          is_overflow: false
        }
      }), roleId);
    } catch (error) {
      try { logger({ event: 'mail_notification_pending', mailId, message: error.message }); } catch {}
    }
  }

  function normalizeIssue(
    { request_id, title = '代金券到账', content = '', awards: rawAwards, expire_at = 0, send_name = '系统', voucherGrant = null },
    { allowEmpty = false, allowExpired = false } = {}
  ) {
    requestKey(request_id);
    const normalizedAwards = allowEmpty && Array.isArray(rawAwards) && !rawAwards.length ? [] : awards(rawAwards);
    text(title, 'title', 80);
    if (typeof content !== 'string' || content.length > 1000) fail(1, 'Invalid mail content');
    text(send_name, 'sender', 40);
    const expireAt = expiry(expire_at, allowExpired);
    assertGrantableMailAwards(normalizedAwards, tables);
    if (voucherGrant) {
      if (!voucher) fail(5, 'Voucher mail service is unavailable');
      const sku = voucher.sku();
      if (voucherGrant.item_tid !== sku.item_tid || voucherGrant.face_value_cents !== sku.face_value_cents) fail(5, 'Voucher mail SKU mismatch');
      if (normalizedAwards.length !== 1 || normalizedAwards[0].tid !== sku.item_tid || normalizedAwards[0].count !== voucherGrant.quantity) fail(5, 'Voucher mail award mismatch');
    }
    return { request_id, title, content, awards: normalizedAwards, expireAt, send_name, voucherGrant };
  }

  // Activity settlement calls this from inside its own store.transaction so the
  // mail row and the settlement-step marker commit atomically. Notification is
  // intentionally deferred to publishNewMail after that transaction commits.
  function enqueueToRoleInTransaction({ db, roleId, ...message }) {
    if (!db?.prepare) throw new TypeError('Mail transaction database is required');
    const id = integer(Number(roleId), 1, Number.MAX_SAFE_INTEGER, 'Invalid mail role ID');
    if (!db.prepare('SELECT 1 FROM roles WHERE role_id=?').get(id)) fail(5, 'Unknown role for mail');
    const normalized = normalizeIssue(message);
    return insertMailForRole(db, id, normalized);
  }

  function insertMailForRole(db, id, normalized) {
    const old = db.prepare(`SELECT CAST(mail_id AS TEXT) AS mail_id, title, content, award_json, expire_at
      FROM game_mails WHERE role_id=? AND request_id=?`).get(id, normalized.request_id);
    if (old) {
      const grant = db.prepare('SELECT quantity, face_value_cents FROM voucher_grants WHERE mail_id=?').get(old.mail_id);
      const same = old.title === normalized.title && old.content === normalized.content
        && old.award_json === JSON.stringify(normalized.awards) && old.expire_at === normalized.expireAt
        && (!normalized.voucherGrant || (grant && grant.quantity === normalized.voucherGrant.quantity));
      if (!same) fail(1, 'Mail request ID already used');
      return {
        mail_id: mailIdValue(old.mail_id), duplicate: true, role_id: id, awards: normalized.awards,
        quantity: grant?.quantity ?? 0,
        amount_cents: (grant?.quantity ?? 0) * (grant?.face_value_cents ?? 0)
      };
    }
    const sendTime = now();
    const row = db.prepare(`INSERT INTO game_mails(role_id,request_id,tid,send_name,title,content,send_time,expire_at,award_json,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING CAST(mail_id AS TEXT) mail_id`)
      .get(id, normalized.request_id, MAIL_CONFIG_TID, normalized.send_name, normalized.title, normalized.content,
        sendTime, normalized.expireAt, JSON.stringify(normalized.awards), new Date(sendTime * 1000).toISOString());
    const mailId = mailIdValue(row.mail_id);
    if (normalized.voucherGrant) voucher.recordGrant({ db, mailId, roleId: id, quantity: normalized.voucherGrant.quantity });
    return {
      mail_id: mailId, duplicate: false, role_id: id, awards: normalized.awards,
      quantity: normalized.voucherGrant?.quantity ?? 0,
      amount_cents: (normalized.voucherGrant?.quantity ?? 0) * (normalized.voucherGrant?.face_value_cents ?? 0)
    };
  }

  function issue({ account_id, request_id, title = '代金券到账', content = '', awards: rawAwards, expire_at = 0, send_name = '系统', voucherGrant = null }) {
    const roleId = store.inspect(db => roleForAccount(db, account_id));
    const result = store.runWithRole(roleId, () => store.transaction((model, db) => enqueueToRoleInTransaction({
      db, roleId, request_id, title, content, awards: rawAwards, expire_at, send_name, voucherGrant
    })));
    if (!result.duplicate) {
      try { logger({ event: 'mail_issued', mailId: result.mail_id, accountId: account_id }); } catch {}
      publishNewMail(result.mail_id, roleId);
    }
    return result;
  }

  function issueVoucher({ account_id, request_id, quantity, amount_cents, title = '代金券到账', content, expire_at = 0, send_name = '系统' }) {
    if (!voucher) fail(5, 'Voucher mail service is unavailable');
    const sku = voucher.sku();
    let count;
    if (quantity !== undefined) {
      count = integer(Number(quantity), 1, 1000000000, 'Invalid voucher quantity');
      if (amount_cents !== undefined && Number(amount_cents) !== count * sku.face_value_cents) fail(1, 'Voucher amount does not match its face value');
    } else {
      const amount = integer(Number(amount_cents), 1, 1000000000, 'Invalid voucher amount');
      if (amount % sku.face_value_cents !== 0) fail(1, 'Voucher amount is not divisible by its face value');
      count = amount / sku.face_value_cents;
    }
    const message = content ?? `您收到 ${count} 张代金券，可在付款时抵扣 ${(count * sku.face_value_cents / 100).toFixed(2)} 元。`;
    return issue({ account_id, request_id, title, content: message, send_name, expire_at,
      awards: [{ tid: sku.item_tid, count }],
      voucherGrant: { item_tid: sku.item_tid, face_value_cents: sku.face_value_cents, quantity: count } });
  }

  function operations(serverId, audit, onlineRoleIds) {
    const keyPrefix = 'gm-mail.';
    store.inspect(db => db.exec(`CREATE TABLE IF NOT EXISTS gm_mail_batches (
      request_id TEXT PRIMARY KEY,
      server_id INTEGER NOT NULL,
      scope TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      award_json TEXT NOT NULL,
      expire_at INTEGER NOT NULL,
      reason TEXT NOT NULL,
      recipient_count INTEGER NOT NULL,
      signature TEXT NOT NULL,
      sent_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS gm_mail_recipients ON game_mails(request_id,role_id)
      WHERE request_id GLOB 'gm-mail.*';`));

    function normalize(input, requestId) {
      const scope = input.scope;
      if (!['single', 'batch', 'realm'].includes(scope)) fail(1, '请选择收件范围');
      const ids = Array.isArray(input.roleIds) ? [...new Set(input.roleIds.map(value => {
        if (typeof value !== 'number' && (typeof value !== 'string' || !/^[1-9]\d*$/.test(value))) fail(1, '无效的角色 ID');
        return integer(Number(value), 1, Number.MAX_SAFE_INTEGER, '无效的角色 ID');
      }))].sort((a, b) => a - b) : [];
      if ((scope === 'single' && ids.length !== 1) || (scope === 'batch' && (ids.length < 1 || ids.length > 500))
        || (scope === 'realm' && ids.length)) fail(1, '单人需要 1 个角色 ID，批量最多 500 个，全服无需填写角色 ID');
      const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
      text(reason, 'reason', 200);
      const normalized = normalizeIssue({
        request_id: keyPrefix + requestId, title: typeof input.title === 'string' ? input.title.trim() : '', content: input.content,
        awards: input.awards ?? [], expire_at: input.expireAt
      }, { allowEmpty: true, allowExpired: true });
      if (normalized.expireAt > 4294967295) fail(1, '有效期超出游戏支持范围');
      const totals = new Map();
      for (const { tid, count } of normalized.awards) {
        if (tid === voucher?.itemTid) fail(1, '代金券请从代金券页面发放');
        totals.set(tid, integer((totals.get(tid) ?? 0) + count, 1, MAX_MAIL_AWARD_COUNT, '单种道具数量超出上限'));
      }
      let beadCount = 0;
      for (const [tid, count] of totals) {
        const kind = rewardHandlerFor(tid, tables).kind;
        if ((kind === 'pet' || kind === 'elves') && count !== 1) fail(1, `道具 #${tid} 每封邮件只能发放 1 个`);
        if (kind === 'elvesBead') beadCount += count;
      }
      if (beadCount > MAX_GM_BEADS_PER_MAIL) fail(1, `每封邮件最多可发放 ${MAX_GM_BEADS_PER_MAIL} 个灵珠`);
      normalized.awards = [...totals].sort(([left], [right]) => left - right).map(([tid, count]) => ({ tid, count }));
      return { scope, roleIds: ids, reason, mail: normalized };
    }

    function recipients(db, scope, ids) {
      if (scope === 'realm') {
        // The high-water mark freezes the set of existing characters reviewed for a realm delivery.
        const row = db.prepare('SELECT count(*) count, coalesce(max(role_id),0) max_role_id FROM roles WHERE server_id=?').get(serverId);
        return { ...row, role_ids: null };
      }
      const rows = db.prepare(`SELECT role_id FROM roles WHERE server_id=? AND role_id IN (${ids.map(() => '?').join(',')}) ORDER BY role_id`)
        .all(serverId, ...ids).map(row => row.role_id);
      if (rows.length !== ids.length) fail(1, `该区服没有以下角色 ID：${ids.filter(id => !rows.includes(id)).join('、')}`);
      return { count: rows.length, role_ids: rows };
    }

    function preview(input) {
      const { scope, roleIds, mail } = normalize(input, 'preview');
      if (mail.expireAt > 0) expiry(mail.expireAt);
      return store.inspect(db => ({ ...recipients(db, scope, roleIds), server_id: serverId, scope, awards: mail.awards }));
    }

    function batchResponse(row, duplicate) {
      const { signature, award_json, ...rest } = row;
      return { ...rest, awards: JSON.parse(award_json), duplicate };
    }

    function insertRealmMails(db, mail, sentAt, maxRoleId) {
      const insert = db.prepare(`INSERT INTO game_mails (role_id,request_id,tid,send_name,title,content,send_time,expire_at,award_json,created_at)
        SELECT role_id,?,?,?,?,?,?,?,?,? FROM roles WHERE server_id=? AND role_id<=? ORDER BY role_id`);
      insert.setReadBigInts(true);
      const result = insert.run(mail.request_id, MAIL_CONFIG_TID, mail.send_name, mail.title, mail.content, sentAt, mail.expireAt,
        JSON.stringify(mail.awards), new Date(sentAt * 1000).toISOString(), serverId, maxRoleId);
      return Number(result.changes);
    }

    function send(input) {
      const requestId = requestKey(input.request_id);
      if (requestId.length > 100) fail(1, 'Invalid mail batch request ID');
      const { scope, roleIds, reason, mail } = normalize(input, requestId);
      const signature = JSON.stringify({ scope, roleIds, reason, mail });
      const result = store.inspect(db => sqliteTransaction(db, () => {
        const previous = db.prepare('SELECT * FROM gm_mail_batches WHERE request_id=?').get(requestId);
        if (previous) {
          if (previous.signature !== signature) fail(1, '该发放请求编号已用于其他邮件');
          return batchResponse(previous, true);
        }
        if (mail.expireAt > 0) expiry(mail.expireAt);
        const selection = recipients(db, scope, roleIds);
        if (!selection.count) fail(1, '该区服还没有可投递的角色');
        if (scope === 'realm' && (input.confirm !== true || input.recipientCount !== selection.count
          || input.maxRoleId !== selection.max_role_id)) fail(1, '请重新预览全服收件人数并确认发放');
        const sentAt = now();
        const delivered = scope === 'realm'
          ? insertRealmMails(db, mail, sentAt, selection.max_role_id)
          : roleIds.filter(roleId => !insertMailForRole(db, roleId, mail).duplicate).length;
        if (delivered !== selection.count) fail(1, '该发放请求编号已被使用');
        const row = db.prepare(`INSERT INTO gm_mail_batches (request_id,server_id,scope,title,content,award_json,expire_at,
          reason,recipient_count,signature,sent_at) VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING *`)
          .get(requestId, serverId, scope, mail.title, mail.content, JSON.stringify(mail.awards), mail.expireAt,
            reason, selection.count, signature, sentAt);
        audit('admin', 'mail.send', requestId, {}, { scope, recipient_count: selection.count, awards: mail.awards }, reason);
        return batchResponse(row, false);
      }));
      if (!result.duplicate) {
        const deliveries = store.inspect(db => {
          const find = db.prepare('SELECT CAST(mail_id AS TEXT) mail_id,role_id FROM game_mails WHERE role_id=? AND request_id=?');
          return [...onlineRoleIds()].map(roleId => find.get(roleId, mail.request_id)).filter(Boolean);
        });
        for (const delivery of deliveries) publishNewMail(delivery.mail_id, delivery.role_id);
      }
      return result;
    }

    function list() {
      return store.inspect(db => db.prepare('SELECT * FROM gm_mail_batches WHERE server_id=? ORDER BY rowid DESC LIMIT 100')
        .all(serverId).map(row => batchResponse(row, false)));
    }

    function deliveries(requestId, after = 0) {
      const id = requestKey(requestId);
      const cursor = integer(Number(after), 0, Number.MAX_SAFE_INTEGER, '无效的角色 ID');
      return store.inspect(db => {
        const batch = db.prepare('SELECT * FROM gm_mail_batches WHERE request_id=? AND server_id=?').get(id, serverId);
        if (!batch) fail(1, '找不到此发放记录');
        const rows = db.prepare(`SELECT CAST(mail_id AS TEXT) mail_id,role_id,read,received,deleted,expire_at FROM game_mails
          WHERE request_id GLOB 'gm-mail.*' AND request_id=? AND role_id>? ORDER BY role_id LIMIT 51`).all(keyPrefix + id, cursor);
        return {
          batch: batchResponse(batch, false),
          deliveries: rows.slice(0, 50).map(row => ({ ...row, mail_id: mailIdValue(row.mail_id) })),
          next: rows.length > 50 ? rows[49].role_id : null
        };
      });
    }

    return { preview, send, list, deliveries };
  }

  function loginPayload(roleId = store.read().state.roleId) {
    const rows = store.inspect(db => db.prepare(`SELECT ${MAIL_COLUMNS} FROM game_mails
      WHERE role_id=? AND deleted=0 ORDER BY send_time DESC, mail_id DESC`).all(roleId));
    const current = now();
    return codec.pack('pb_rev_login_mail_info', { mail_list: rows.map(row => brief(row, current)) });
  }

  function mailUpdate(db, sql) {
    const statement = db.prepare(sql);
    statement.setReadBigInts(true);
    return statement;
  }

  function read(mailId) {
    const roleId = store.read().state.roleId;
    store.transaction((model, db) => {
      const row = mailRow(db, roleId, mailId);
      mailUpdate(db, 'UPDATE game_mails SET read=1 WHERE mail_id=?').run(row.mail_id);
    });
    return { mail_id: mailIdValue(mailId) };
  }

  function readOneKey(ids) {
    const roleId = store.read().state.roleId;
    const selected = Array.isArray(ids) && ids.length ? new Set(ids.map(value => mailIdText(value))) : null;
    store.transaction((model, db) => {
      const rows = db.prepare('SELECT CAST(mail_id AS TEXT) AS mail_id FROM game_mails WHERE role_id=? AND deleted=0 AND read=0').all(roleId);
      const update = mailUpdate(db, 'UPDATE game_mails SET read=1 WHERE mail_id=?');
      for (const row of rows) if (!selected || selected.has(String(row.mail_id))) update.run(row.mail_id);
    });
    return {};
  }

  function claim(mailId) {
    const roleId = store.read().state.roleId;
    return store.transaction((model, db) => {
      const row = mailRow(db, roleId, mailId);
      if (row.received) fail(5, 'Mail award already received');
      if (row.expire_at > 0 && now() > row.expire_at) fail(5, 'Mail has expired');
      const award = JSON.parse(row.award_json);
      if (!award.length) fail(5, 'Mail has no awards');
      const result = grantResources(model, award.map(item => [item.tid, item.count]), tables, { codec, db, now: () => now() * 1000 });
      mailUpdate(db, 'UPDATE game_mails SET received=1,read=1 WHERE mail_id=?').run(row.mail_id);
      mailUpdate(db, 'UPDATE voucher_grants SET claimed_at=? WHERE mail_id=? AND claimed_at IS NULL').run(new Date().toISOString(), row.mail_id);
      const value = { res: result, award: awardMessage(award) };
      return { data: codec.pack('pb_rev_award_mail', value), value };
    });
  }

  function claimOneKey(ids) {
    const roleId = store.read().state.roleId;
    const selected = Array.isArray(ids) && ids.length ? new Set(ids.map(value => mailIdText(value))) : null;
    return store.transaction((model, db) => {
      const rows = db.prepare(`SELECT ${MAIL_COLUMNS} FROM game_mails
        WHERE role_id=? AND deleted=0 AND received=0 AND award_json<>'[]' ORDER BY mail_id`).all(roleId)
        .filter(row => !selected || selected.has(String(row.mail_id)))
        .filter(row => !(row.expire_at > 0 && now() > row.expire_at));
      if (!rows.length) fail(5, 'No mail awards available');
      const totals = new Map();
      for (const row of rows) for (const item of JSON.parse(row.award_json)) totals.set(String(item.tid), (totals.get(String(item.tid)) ?? 0) + item.count);
      const result = grantResources(model, [...totals].map(([tid, count]) => [Number(tid), count]), tables, { codec, db, now: () => now() * 1000 });
      const timestamp = new Date().toISOString(), current = now(), claimed = [];
      for (const row of rows) {
        mailUpdate(db, 'UPDATE game_mails SET received=1,read=1 WHERE mail_id=?').run(row.mail_id);
        mailUpdate(db, 'UPDATE voucher_grants SET claimed_at=? WHERE mail_id=? AND claimed_at IS NULL').run(timestamp, row.mail_id);
        claimed.push(brief({ ...row, received: 1, read: 1 }, current));
      }
      const revIdList = rows.map(row => row.mail_id);
      const value = { res: result, rev_id_list: revIdList, rev_mail_list: claimed };
      return { data: codec.pack('pb_rev_one_key_award_mail', value), value };
    });
  }

  function del(mailId) {
    const roleId = store.read().state.roleId;
    store.transaction((model, db) => {
      const row = mailRow(db, roleId, mailId);
      const award = JSON.parse(row.award_json);
      const expired = row.expire_at > 0 && now() > row.expire_at;
      if (award.length && !row.received && !expired) fail(5, 'Mail award has not been received');
      mailUpdate(db, 'UPDATE game_mails SET deleted=1 WHERE mail_id=?').run(row.mail_id);
    });
    return {};
  }

  function delOneKey(ids) {
    const roleId = store.read().state.roleId;
    const selected = Array.isArray(ids) && ids.length ? new Set(ids.map(value => mailIdText(value))) : null;
    store.transaction((model, db) => {
      const rows = db.prepare(`SELECT CAST(mail_id AS TEXT) AS mail_id, received, award_json, expire_at
        FROM game_mails WHERE role_id=? AND deleted=0`).all(roleId);
      const update = mailUpdate(db, 'UPDATE game_mails SET deleted=1 WHERE mail_id=?');
      for (const row of rows) {
        if (selected && !selected.has(String(row.mail_id))) continue;
        const expired = row.expire_at > 0 && now() > row.expire_at;
        if (row.received || row.award_json === '[]' || expired) update.run(row.mail_id);
      }
    });
    return {};
  }

  function detail(mailId) {
    const roleId = store.read().state.roleId;
    const row = store.inspect(db => db.prepare(`SELECT ${MAIL_COLUMNS}
      FROM game_mails WHERE role_id=? AND mail_id=? AND deleted=0`).get(roleId, mailIdText(mailId)));
    if (!row) fail(5, 'Mail does not exist');
    return codec.pack('pb_mail', fullMail(row));
  }

  return {
    supports: type => MAIL_COMMANDS.has(type), issue, issueVoucher, operations,
    enqueueToRoleInTransaction, publishNewMail,
    loginPayload, read, readOneKey, claim, claimOneKey, delete: del, deleteOneKey: delOneKey, detail
  };
}
