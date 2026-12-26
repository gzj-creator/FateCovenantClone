import http from 'node:http';
import fs from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';

const assets = new Map([
  ['/', ['index.html', 'text/html;charset=utf-8']],
  ['/admin.js', ['admin.js', 'text/javascript;charset=utf-8']],
  ['/gm.js', ['gm.js', 'text/javascript;charset=utf-8']],
  ['/pending-request.js', ['pending-request.js', 'text/javascript;charset=utf-8']],
  ['/numeric-format.js', ['numeric-format.js', 'text/javascript;charset=utf-8']],
  ['/admin.css', ['admin.css', 'text/css;charset=utf-8']]
]);

export function createAdminService({
  wallet, mail, voucher, activityStore = null, featureOverrides = null,
  activityRuntime = null, scheduler = null,
  realm = null, players = null, mailOperations = null, schedules = null,
  heroNumbers = null, bots = null,
  now = Date.now, logger = () => {},
  token = randomBytes(32).toString('hex')
}) {
  const bad = message => { const error = new Error(message); error.code = 1; throw error; };
  const serverId = value => {
    const id = Number(value ?? realm?.id ?? 1);
    if (!Number.isSafeInteger(id) || id <= 0) bad('Invalid server ID');
    if (realm && id !== realm.id) bad('请选择当前管理端对应的区服');
    return id;
  };
  function activityOverride(input) {
    const id = serverId(input.serverId);
    const actId = Number(input.actId);
    if (!Number.isSafeInteger(actId) || actId <= 0) bad('Invalid activity ID');
    const current = Math.floor(now() / 1000);
    const occurrence = schedules?.occurrenceFor(actId, current);
    if (input.periodNo != null && input.periodNo !== occurrence?.periodNo) bad('当前场次已变化，请刷新活动月历');
    if (occurrence) {
      if (schedules.stage(occurrence, current) === 'closed') bad('该运营场次已结束');
      if (!['pause', 'resume', 'close_early'].includes(input.kind)) bad('当前运营场次支持暂停、恢复或提前结束');
    }
    return { id, actId, current, occurrence };
  }
  const reads = new Map([
    ['/api/realm', () => ({ realm, scheduling: Boolean(schedules), heroNumbers: Boolean(heroNumbers), bots: Boolean(bots) })],
    ['/api/players', players && (query => players.list({ query: query.get('q') ?? '', after: query.get('after') ?? 0 }))],
    ['/api/player', players && (query => players.detail(query.get('roleId')))],
    ['/api/audit', activityStore && (query => activityStore.listAudit(query.get('group') ?? '', query.get('before')))],
    ['/api/mail/batches', mailOperations && (() => ({ batches: mailOperations.list() }))],
    ['/api/mail/deliveries', mailOperations && (query => mailOperations.deliveries(query.get('id'), query.get('after') ?? 0))],
    ['/api/activity/calendar', schedules && (query => schedules.view(query.get('from'), query.get('to')))],
    ['/api/hero-numbers', heroNumbers?.list],
    ['/api/hero-numbers/hero', heroNumbers && (query => heroNumbers.detail(query.get('heroId')))],
    ['/api/hero-numbers/history', heroNumbers && (query => heroNumbers.history(query.get('before')))],
    ['/api/bots', bots && (() => bots.snapshot())],
    ['/api/bots/social-hints', bots && (query => bots.socialHints(query.get('roleId')))]
  ]);
  const writes = new Map([
    ['/api/player/ban', players?.ban], ['/api/player/unban', players?.unban], ['/api/player/kick', players?.kick],
    ['/api/mail/preview', mailOperations?.preview], ['/api/mail/send', mailOperations?.send],
    ['/api/activity/schedule', schedules?.save], ['/api/activity/schedule/cancel', schedules?.cancel],
    ['/api/hero-numbers/preview', heroNumbers?.preview], ['/api/hero-numbers/publish', heroNumbers?.publish],
    ['/api/bots/config', bots && (input => bots.updateConfig(input))],
    ['/api/bots/toggle', bots && (input => bots.toggle(input))],
    ['/api/bots/reset', bots && (input => bots.reset(input))]
  ]);
  const postPaths = new Set([
    ...writes.keys(), '/api/credit', '/api/purchase', '/api/vouchers/issue',
    '/api/activity/override', '/api/activity/override/revoke', '/api/activity/preview', '/api/activity/tick',
    '/api/feature/override', '/api/feature/override/revoke', '/api/scheduler/run'
  ]);
  const server = http.createServer(async (req, res) => {
    const send = (status, value) => {
      if (res.headersSent) return;
      res.writeHead(status, { 'Content-Type': 'application/json;charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify(value));
    };
    try {
      const host = req.headers.host;
      if (!/^127[.]0[.]0[.]1:[0-9]+$/.test(host ?? '')) return send(403, { error: 'Invalid host' });
      const url = new URL(req.url, 'http://' + host);
      if (req.method === 'GET' && assets.has(url.pathname)) {
        const [file, type] = assets.get(url.pathname);
        const body = fs.readFileSync(new URL(file, import.meta.url));
        res.writeHead(200, {
          'Content-Type': type, 'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'",
          'X-Content-Type-Options': 'nosniff'
        });
        res.end(body);
        return;
      }
      const received = Buffer.from(req.headers.authorization?.replace(/^Bearer /, '') ?? '');
      const expected = Buffer.from(token);
      if (received.length !== expected.length || !timingSafeEqual(received, expected)) return send(401, { error: 'Management key required' });
      if (req.method === 'GET' && reads.has(url.pathname)) {
        const read = reads.get(url.pathname);
        return read ? send(200, read(url.searchParams)) : send(503, { error: '当前区服未启用该功能' });
      }
      if (req.method === 'GET' && url.pathname === '/api/state') {
        if (!wallet) return send(503, { error: 'Wallet service is not configured' });
        const state = wallet.snapshot();
        if (voucher) state.vouchers = voucher.snapshot();
        if (realm) state.realm = realm;
        return send(200, state);
      }
      if (req.method === 'GET' && url.pathname === '/api/vouchers') {
        if (!voucher) return send(503, { error: 'Voucher service is not configured' });
        return send(200, voucher.snapshot());
      }
      if (req.method === 'GET' && url.pathname === '/api/activity') {
        if (!activityStore) return send(503, { error: 'Activity store is not configured' });
        const id = serverId(url.searchParams.get('serverId'));
        return send(200, {
          instances: activityStore.listInstances(id),
          overrides: activityStore.listOverrides(id),
          settlements: activityStore.listSettlements(id)
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/feature/overrides') {
        if (!featureOverrides) return send(503, { error: 'Feature override store is not configured' });
        return send(200, { overrides: featureOverrides.list(serverId(url.searchParams.get('serverId'))) });
      }
      if (req.method === 'GET' && url.pathname === '/api/scheduler') {
        if (!scheduler) return send(503, { error: 'Scheduler is not configured' });
        return send(200, { jobs: scheduler.list() });
      }
      if (req.method !== 'POST' || !postPaths.has(url.pathname)) return send(404, { error: 'Not found' });
      if (req.headers.origin && req.headers.origin !== 'http://' + host) return send(403, { error: 'Invalid origin' });
      if (!/^application\/json(?:;|$)/.test(req.headers['content-type'] ?? '')) return send(415, { error: 'JSON required' });
      const parts = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 24 * 1024) return send(413, { error: 'Request too large' });
        parts.push(chunk);
      }
      let input;
      try { input = JSON.parse(Buffer.concat(parts).toString()); }
      catch { return send(400, { error: 'Invalid JSON' }); }
      if (!input || typeof input !== 'object' || Array.isArray(input)) return send(400, { error: 'Expected JSON object' });
      if (writes.has(url.pathname)) {
        const write = writes.get(url.pathname);
        return write ? send(200, write(input)) : send(503, { error: '当前区服未启用该功能' });
      }
      if (url.pathname === '/api/vouchers/issue') {
        if (!mail) return send(503, { error: 'Mail service is not configured' });
        return send(200, mail.issueVoucher(input));
      }
      if (url.pathname === '/api/activity/override') {
        if (!activityStore) return send(503, { error: 'Activity store is not configured' });
        if (['close_early', 'force_open'].includes(input.kind) && input.confirm !== true) bad('This override requires confirm=true');
        const { id, actId, occurrence } = activityOverride(input);
        const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
        if (occurrence && (!reason || reason.length > 200)) bad('请填写操作原因，最多 200 字');
        const overrideId = activityStore.recordOverride({ ...input, reason, actId, serverId: id, periodNo: occurrence?.periodNo ?? null,
          operator: input.operator ?? 'admin' });
        if (occurrence) activityRuntime?.tick();
        return send(200, { id: overrideId });
      }
      if (url.pathname === '/api/activity/preview') {
        if (!activityStore || !activityRuntime) return send(503, { error: 'Activity runtime is not configured' });
        const { id, actId, current, occurrence } = activityOverride(input);
        const row = occurrence ? activityStore.instance(id, actId, occurrence.periodNo) : activityStore.latestConfiguredInstance(id, actId);
        const window = occurrence ?? (row ? { start: Number(row.open_at ?? row.preview_at), end: Number(row.show_until ?? row.close_at) } : null);
        return send(200, {
          before: row?.stage ?? null,
          after: activityRuntime.evaluate(actId, current, {
            window,
            override: { kind: input.kind, startAt: input.startAt, endAt: input.endAt, conditions: input.conditions ?? [], at: current }
          })
        });
      }
      if (url.pathname === '/api/activity/override/revoke') {
        if (!activityStore) return send(503, { error: 'Activity store is not configured' });
        const id = Number(input.id);
        if (!Number.isSafeInteger(id) || id <= 0) bad('Invalid override ID');
        activityStore.revokeOverride(id, input.operator ?? 'admin', input.reason ?? '', realm?.id);
        if (schedules) activityRuntime?.tick();
        return send(200, { revoked: id });
      }
      if (url.pathname === '/api/activity/tick') {
        if (!activityRuntime) return send(503, { error: 'Activity runtime is not configured' });
        return send(200, { changes: activityRuntime.tick() });
      }
      if (url.pathname === '/api/feature/override') {
        if (!featureOverrides) return send(503, { error: 'Feature override store is not configured' });
        return send(200, { id: featureOverrides.set({ ...input, serverId: serverId(input.serverId), operator: input.operator ?? 'admin' }) });
      }
      if (url.pathname === '/api/feature/override/revoke') {
        if (!featureOverrides) return send(503, { error: 'Feature override store is not configured' });
        const id = Number(input.id);
        if (!Number.isSafeInteger(id) || id <= 0) bad('Invalid override ID');
        featureOverrides.revoke(id, input.operator ?? 'admin', input.reason ?? '');
        return send(200, { revoked: id });
      }
      if (url.pathname === '/api/scheduler/run') {
        if (!scheduler) return send(503, { error: 'Scheduler is not configured' });
        return send(200, { processed: scheduler.runDue(job => {
          if (job.key === 'activity.tick' && activityRuntime) {
            activityRuntime.tick();
            return { nextDueAt: Math.floor(now() / 1000) + 60 };
          }
          return undefined;
        }) });
      }
      send(200, url.pathname === '/api/credit' ? wallet.credit(input) : wallet.buy(input));
    } catch (error) {
      const handled = Number.isInteger(error.code);
      if (!handled) logger({ event: 'admin_request_failed', method: req.method, message: error.message });
      if (!res.headersSent) send(handled ? 400 : 500, handled ? { error: error.message, code: error.code } : { error: 'Internal error' });
      else res.destroy(error);
    }
  });
  server.requestTimeout = 5000;
  server.headersTimeout = 5000;
  return {
    token,
    listen(port = 18883, host = '127.0.0.1') {
      if (typeof host !== 'string' || host.length === 0) return Promise.reject(new TypeError('Invalid host'));
      return new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => resolve(server.address())); });
    },
    close() { return new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }); }
  };
}
