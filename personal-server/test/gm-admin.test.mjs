import assert from 'node:assert/strict';
import { on, once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAdminService } from '../admin/server.mjs';
import { loginSeedPath } from '../assets.mjs';
import { readActActivityTables } from '../config/act-activity-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readTaskActivityTables } from '../config/item-task-tables.mjs';
import { FIGHT_ATTR } from '../game/attribute-service.mjs';
import { FAT_ACTION } from '../game/effects/report-codes.mjs';
import { createHeroNumbers } from '../game/hero-numbers.mjs';
import { decodeModuleLoginBlocks } from '../game/relic-divine-login.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';
import { createLocalGame } from '../local-game.mjs';
import { createGameCodec, decodeEtf, encodeEtf, serializedBinary } from '../protocol/game-codec.mjs';
import { createSdkService } from '../sdk-service.mjs';
import { signSdkParameters } from '../sdk-signing.mjs';

const codec = createGameCodec();
const DAY = 86400;
const OPENED_AT = Date.parse('2026-11-15T05:00:00+08:00');
const ADMIN_KEY = 'isolated-gm-test';
const SDK_KEY = 'isolated-gm-sdk';
const AUTH = { Authorization: 'Bearer ' + ADMIN_KEY };

function frameData(response) {
  return Buffer.from(response.data ?? '', 'base64');
}

async function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-gm-test-'));
  let time = Date.parse('2026-11-29T10:00:00+08:00');
  const now = () => time;
  const sdk = createSdkService({
    localTestOtp: true, appId: 'fc-gm-test', appKey: SDK_KEY,
    account: { loginCode: 'gm-fixture', passwordMd5: '00000000000000000000000000000000' },
    nowSeconds: () => Math.floor(now() / 1000),
    sessionTtlSeconds: 604800
  });
  const sdkAddress = await sdk.listen();
  const sockets = new Set();
  let game;
  let admin;
  let gamePort;
  let base;
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await admin?.close();
    await game?.close();
    await sdk.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  async function start() {
    game = createLocalGame({
      serverId: 1, serverName: '运营测试区', roleName: '运营旅者', now, resolveSession: sdk.resolveSession,
      databasePath: path.join(directory, 'game.sqlite'),
      statePath: path.join(directory, 'state.json'), capturePath: loginSeedPath,
      launchProfileId: 'gm-test', serverOpenedAt: OPENED_AT, emptyRealm: true, localWallet: true, missionFightPlayback: true
    });
    sdk.attachWallet(game.wallet, { isAccountBanned: game.playerOperations.isAccountBanned });
    gamePort = (await game.listen(0)).port;
    admin = createAdminService({
      token: ADMIN_KEY, now, realm: { id: 1, name: '运营测试区' }, wallet: game.wallet, voucher: game.voucher, mail: game.mail,
      activityStore: game.activityStore, activityRuntime: game.activityRuntime, featureOverrides: game.featureOverrides, scheduler: game.scheduler,
      players: game.playerOperations, mailOperations: game.mailOperations, schedules: game.scheduleOperations,
      heroNumbers: game.heroNumbers
    });
    base = 'http://127.0.0.1:' + (await admin.listen(0)).port;
  }

  async function sdkCall(route, fields) {
    const params = new URLSearchParams({ appid: 'fc-gm-test', ...fields });
    params.set('sign', signSdkParameters(new Map(params), SDK_KEY));
    const response = await fetch(sdkAddress.url + route, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: params,
      signal: AbortSignal.timeout(10000)
    });
    return { status: response.status, body: await response.json() };
  }

  async function phone(phone) {
    const result = await sdkCall('/user/phoneLogin', { phone, verifyCode: '1234' });
    assert.equal(result.status, 200);
    return result.body.result;
  }

  async function login(identity) {
    const socket = net.connect(gamePort, '127.0.0.1');
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    socket.setTimeout(20000, () => socket.destroy(new Error('Gateway response timed out')));
    const decoder = new GameFrameDecoder();
    const chunks = on(socket, 'data', { close: ['end', 'close'] });
    const frames = (async function* () { for await (const [chunk] of chunks) yield* decoder.push(chunk); })();
    const pendingFrames = [];
    const send = bytes => socket.write(encodeGameFrame(bytes));
    let seq = 0;
    async function receive(predicate) {
      const pendingIndex = pendingFrames.findIndex(predicate);
      if (pendingIndex !== -1) return pendingFrames.splice(pendingIndex, 1)[0];
      while (true) {
        const next = await frames.next();
        if (next.done) throw new Error('Gateway disconnected before the expected response');
        const frame = codec.unpack('pb_s2c', next.value);
        if (predicate(frame)) return frame;
        pendingFrames.push(frame);
      }
    }
    async function request(type, data) {
      const id = ++seq;
      send(codec.pack('pb_c2s', { type, seq: id, data }));
      return receive(frame => frame.seq === id);
    }
    await once(socket, 'connect');
    send(Buffer.from('verify'));
    const challenge = parseServerChallenge((await frames.next()).value);
    const key = 'ClientKey1234567';
    send(Buffer.concat([
      Buffer.from(key), localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
      challenge.rawFlags, Buffer.from('1.55.090365')
    ]));
    const response = await request(909103, codec.pack('login', {
      server_id: 1, channel_uid: identity.userid, verify_code: identity.token
    }));
    const login = response.err ? null : await decodeEtf(frameData(response));
    return {
      socket, response, request, receive,
      roleId: login ? Number(new Map(login[2].value).get(1)[1]) : null,
      modules: login ? new Map(login[2].value) : new Map()
    };
  }

  async function call(route, body, status = 200) {
    const response = await fetch(base + route, {
      method: body == null ? 'GET' : 'POST',
      headers: { ...AUTH, ...(body == null ? {} : { 'Content-Type': 'application/json', Origin: base }) },
      ...(body == null ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(12000)
    });
    const result = await response.json();
    assert.equal(response.status, status, route + ' ' + JSON.stringify(result).slice(0, 300));
    return result;
  }

  await start();
  return {
    get game() { return game; },
    get base() { return base; },
    phone, login, call, sdkCall,
    now: () => Math.floor(time / 1000),
    advanceTo: seconds => { time = seconds * 1000; },
    async restart() {
      for (const socket of sockets) socket.destroy();
      await admin.close();
      await game.close();
      admin = game = null;
      await start();
    }
  };
}

test('GM searches real players, delivers item mail once, bans and restores realm access', { timeout: 70000 }, async t => {
  const f = await fixture(t);
  const { call } = f;
  const page = await fetch(f.base + '/');
  assert.match(await page.text(), /玩家管理[\s\S]+道具与邮件/);
  assert.equal((await fetch(f.base + '/gm.js')).status, 200);
  assert.equal((await fetch(f.base + '/api/players')).status, 401);
  assert.equal((await fetch(f.base + '/api/audit')).status, 401);
  await call('/api/activity?serverId=2', undefined, 400);
  assert.deepEqual((await call('/api/state')).accounts, []);
  assert.deepEqual(await call('/api/players?after=0'), { players: [], next: null });
  const identity = await f.phone('19900000801');
  const secondIdentity = await f.phone('19900000802');
  const first = await f.login(identity);
  const second = await f.login(secondIdentity);
  assert.ok(first.roleId);
  assert.ok(second.roleId > first.roleId);
  const playerPath = '/api/player?roleId=' + first.roleId;
  const roleIds = [first.roleId, second.roleId];
  for (const q of [String(first.roleId), identity.userid, '19900000801']) {
    const res = await call('/api/players?q=' + encodeURIComponent(q) + '&after=0');
    assert.deepEqual(res.players.map(player => player.role_id), [first.roleId]);
  }
  assert.equal((await call('/api/players?q=' + encodeURIComponent('旅者'))).players.length, 2);
  assert.equal((await call(playerPath)).online, true);
  assert.equal((await call(playerPath)).level, 1);

  const single = {
    request_id: 'item-single', scope: 'single', roleIds: [first.roleId], title: '材料补偿', content: '运营测试',
    reason: '测试玩家领取', expireAt: f.now() + 3600,
    awards: [{ tid: 101500, count: 8 }, { tid: 101500, count: 4 }, { tid: 324002, count: 2 }]
  };
  const expectedAwards = [[101500, 12], [324002, 2]];
  const preview = await call('/api/mail/preview', single);
  assert.deepEqual(preview.awards.map(({ tid, count }) => [tid, count]), expectedAwards);
  await call('/api/mail/send', { ...single, request_id: 'invalid', awards: [{ tid: 701500, count: 1 }] }, 400);
  await call('/api/mail/preview', { ...single, awards: [{ tid: 1000122, count: 101 }] }, 400);
  await call('/api/mail/send', { ...single, request_id: 'missing', scope: 'batch', roleIds: [first.roleId, 9999] }, 400);
  assert.deepEqual((await call('/api/mail/batches')).batches, []);
  const failedBatch = { ...single, scope: 'batch', roleIds, request_id: 'rollback' };
  f.game.store.inspect(db => db.exec(`CREATE TRIGGER reject_test_batch BEFORE INSERT ON game_mails
    WHEN NEW.request_id='gm-mail.rollback' AND NEW.role_id=${second.roleId} BEGIN SELECT RAISE(ABORT,'test rollback'); END;`));
  await call('/api/mail/send', failedBatch, 500);
  assert.equal(f.game.store.inspect(db => db.prepare('SELECT count(*) n FROM game_mails').get().n), 0);
  assert.deepEqual((await call('/api/audit?group=mail')).entries, []);
  f.game.store.inspect(db => db.exec('DROP TRIGGER reject_test_batch'));
  const delivered = await call('/api/mail/send', single);
  assert.equal(delivered.recipient_count, 1);
  const mailbox = codec.unpack('pb_rev_new_mail_info', frameData(await first.receive(frame => frame.type === 900)));
  const mail = codec.unpack('pb_mail', Buffer.from(mailbox.res.changes[0].new_bin, 'base64'));
  assert.deepEqual(mail.award.map(row => [Number(row.tid), Number(row.num)]), expectedAwards);
  assert.equal((await call('/api/mail/send', single)).duplicate, true);
  await call('/api/mail/send', { ...single, title: '不同邮件' }, 400);
  const claimed = await first.request(3004, await encodeEtf([Number(mail.id)]));
  assert.equal(claimed.err, undefined);
  const rewards = codec.unpack('pb_rev_award_mail', frameData(claimed)).res.changes;
  assert.deepEqual(rewards.map(change => [Number(change.tid), Number(change.diff_num)]), expectedAwards);
  assert.equal((await first.request(3004, await encodeEtf([Number(mail.id)]))).err.err, 5);
  assert.equal((await call('/api/mail/deliveries?id=item-single')).deliveries[0].received, 1);

  const batch = { ...single, request_id: 'item-batch', scope: 'batch', roleIds: [second.roleId, first.roleId, second.roleId] };
  assert.equal((await call('/api/mail/send', batch)).recipient_count, 2);
  assert.deepEqual((await call('/api/mail/deliveries?id=item-batch')).deliveries.map(row => row.role_id), roleIds);
  const broadcast = { ...single, request_id: 'realm-notice', scope: 'realm', roleIds: [], awards: [], title: '活动通知' };
  const stale = await call('/api/mail/preview', broadcast);
  assert.equal(stale.count, 2);
  const offline = f.game.store.resolveAccount('gm-test-offline');
  await call('/api/mail/send', { ...broadcast, confirm: true, recipientCount: stale.count, maxRoleId: stale.max_role_id }, 400);
  const reviewed = await call('/api/mail/preview', broadcast);
  const outgoing = { ...broadcast, confirm: true, recipientCount: reviewed.count, maxRoleId: reviewed.max_role_id };
  assert.equal((await call('/api/mail/send', outgoing)).recipient_count, 3);
  assert.equal((await call('/api/mail/send', outgoing)).duplicate, true);
  assert.deepEqual((await call('/api/mail/deliveries?id=realm-notice')).deliveries.map(row => row.role_id), [...roleIds, offline.roleId]);

  f.game.store.inspect(db => db.prepare("UPDATE sqlite_sequence SET seq=? WHERE name='game_mails'").run(9007199254740991n));
  const highBatch = { ...outgoing, request_id: 'wide-id', title: '长编号全服通知' };
  assert.equal((await call('/api/mail/send', highBatch)).recipient_count, 3);
  const wideIds = (await call('/api/mail/deliveries?id=wide-id')).deliveries.map(row => row.mail_id);
  assert.deepEqual(wideIds, ['9007199254740992', '9007199254740993', '9007199254740994']);
  assert.deepEqual((await call('/api/audit?group=mail')).entries.map(entry => entry.target), ['wide-id', 'realm-notice', 'item-batch', 'item-single']);

  const orderFields = { userid: identity.userid, server: '1', role_id: String(first.roleId), product_id: '11', amount: '6.00', channel: 'test' };
  await call('/api/credit', { account_id: identity.userid, amount_cents: 1200, request_id: 'gm-test-balance' });
  const purchase = await f.sdkCall('/pay/recharge/order', { ...orderFields, cp_order: 'gm-paid' });
  assert.equal(purchase.status, 200);

  const ended = once(first.socket, 'close');
  const banned = await call('/api/player/ban', { roleId: first.roleId, reason: '测试封禁', expiresAt: f.now() + 60 });
  assert.equal(banned.disconnected, 1);
  assert.equal(banned.player.online, false);
  await ended;
  assert.equal((await call('/api/player?roleId=' + second.roleId)).online, true);
  const reject = await f.login(identity);
  assert.match(reject.response.err.stacktrace, /banned/);
  reject.socket.destroy();
  const order = await f.sdkCall('/pay/recharge/order', { ...orderFields, cp_order: 'ban-wallet' });
  assert.equal(order.status, 403);
  for (const cp_order of ['gm-paid', purchase.body.result.order_no]) {
    const confirmation = await f.sdkCall('/pay/recharge/order', { ...orderFields, cp_order });
    assert.equal(confirmation.status, 200);
    assert.equal(confirmation.body.result.order_no, purchase.body.result.order_no);
  }
  await f.restart();
  const persisted = await f.login(identity);
  assert.match(persisted.response.err.stacktrace, /banned/);
  persisted.socket.destroy();
  assert.equal((await call('/api/mail/send', batch)).duplicate, true);
  const unban = await call('/api/player/unban', { roleId: first.roleId, reason: '审核通过' });
  assert.equal(unban.player.ban, null);
  assert.deepEqual(unban.player.history.map(row => row.action), ['player.unban', 'player.ban']);
  const relogin = await f.login(identity);
  const mails = codec.unpack('pb_rev_login_mail_info', Buffer.from(relogin.modules.get(93).value)).mail_list;
  assert.deepEqual(mails.map(row => row.title), [highBatch.title, broadcast.title, batch.title, single.title]);
  assert.equal(mails.at(-1).received, true);
  assert.equal(mails[0].id, wideIds[0]);
  assert.deepEqual(mails[0].award, []);
  const expiresAt = f.now() + 60;
  await call('/api/player/ban', { roleId: first.roleId, expiresAt, reason: '测试自动解封' });
  f.advanceTo(expiresAt);
  const restored = await f.login(identity);
  const kicked = once(restored.socket, 'close');
  const result = await call('/api/player/kick', { roleId: restored.roleId, reason: '测试踢下线' });
  assert.equal(result.disconnected, 1);
  assert.equal(result.player.ban.active, false);
  assert.equal(result.player.history[0].action, 'player.kick');
  assert.equal((await call('/api/audit?group=player')).entries[0].action, 'player.kick');
  await kicked;
  assert.equal((await f.login(identity)).roleId, first.roleId);
});

function readActivity(connection, actId) {
  const activity = codec.unpack('pb_act_login', Buffer.from(connection.modules.get(92).value));
  return { role: activity.act_list.find(row => row.state_data.act_id === actId), activity };
}

function setTaskStatistic(game, roleId, task) {
  const type = game.tables.TaskType.get(task.type);
  const slots = [...game.tables.CountStatistics.values()].filter(row => !row.custom_login && Number(row.type) === 0);
  const index = slots.findIndex(row => Number(row.tid) === Number(type.data));
  assert.ok(index >= 0 && type.stat_expand.length > 0);
  game.store.runWithRole(roleId, () => game.store.transaction(model => {
    const statistics = new Map(model.state.modules.value).get(21);
    statistics.value[index + 1] = serializedBinary(codec.pack('pb_count_statics_data', {
      list: [{ id: String(type.stat_expand[0]), total: String(task.targetCount) }]
    }));
  }));
}

test('operational schedules open in TCP and keep each round independent across restart', { timeout: 70000 }, async t => {
  const f = await fixture(t);
  const { call } = f;
  const actId = 1003006;
  const config = f.game.tables.ActFrameAct.get(actId);
  const funId = f.game.tables.ActFrameType.get(config.type).func_open;
  const task = readTaskActivityTables().versions.get(config.version).get(93);
  const start = f.now() + 600;
  const input = { actId, startAt: start, endAt: start + 3600, repeatDays: 1, repeatCount: 3, reason: '运营任务活动' };
  const route = '/api/activity/calendar?from=' + (start - DAY) + '&to=' + (start + 4 * DAY);
  const identity = await f.phone('19900000803');
  const player = await f.login(identity);
  assert.equal(readActivity(player, actId).role, undefined);
  await call('/api/activity/schedule', { ...input, startAt: f.now() - 1 }, 400);
  await call('/api/activity/schedule', { ...input, actId: 175001 }, 400);
  await call('/api/activity/schedule', { ...input, actId: 1060014 }, 400);
  const { plan } = await call('/api/activity/schedule', input);
  await call('/api/activity/schedule', { ...input, actId: 1003002 }, 400);
  const later = (await call('/api/activity/schedule', { ...input, startAt: start + 10 * DAY, endAt: start + 11 * DAY - 1 })).plan;
  await call('/api/activity/schedule/cancel', { id: later.id, revision: later.revision, reason: '取消待开展排期' });
  const edited = (await call('/api/activity/schedule', {
    ...input, id: plan.id, revision: plan.revision, endAt: input.endAt + 60
  })).plan;
  await call('/api/activity/schedule/cancel', { id: plan.id, revision: plan.revision, reason: '过期版本' }, 400);
  const calendar = await call(route);
  assert.ok(calendar.templates.some(row => row.actId === 1060014));
  assert.deepEqual(calendar.events.filter(event => event.planId === plan.id).map(event => [event.start, event.end]), [
    [start, edited.end_at], [start + DAY, edited.end_at + DAY], [start + 2 * DAY, edited.end_at + 2 * DAY]
  ]);

  f.advanceTo(start);
  const finish = codec.pack('pb_task_activity_finish_req', { activity_id: actId, task_id_list: [task.tid] });
  const locked = await call('/api/feature/override', { funId, mode: 'force_close', reason: '测试保留玩家门槛' });
  assert.equal((await player.request(105701, finish)).err.err, 309);
  await call('/api/feature/override/revoke', { id: locked.id, reason: '恢复原功能开放规则' });
  assert.deepEqual((await call('/api/scheduler/run', {})).processed, [
    { key: 'activity.tick', ok: true },
    { key: 'arena_contest.round', ok: true }
  ]);
  const opening = (await call('/api/activity')).instances.find(row => row.act_id === actId && row.period_no === start);
  assert.equal(opening.stage, 'running');
  const openingPacket = await player.receive(frame => frame.type === 3304
    && codec.unpack('pb_act_frame_stage_push', frameData(frame)).act_stage_list.some(row => row.act_id === actId));
  const opened = codec.unpack('pb_act_frame_stage_push', frameData(openingPacket)).act_stage_list[0];
  assert.deepEqual([Number(opened.start_time), Number(opened.end_time), opened.ignore_fix_time], [start, edited.end_at, true]);
  const actArg = await encodeEtf([actId]);
  const lookup = await player.request(53006, actArg);
  assert.equal(lookup.err, undefined);
  assert.equal(codec.unpack('pb_act_frame_stage_push', frameData(lookup)).act_stage_list[0].act_id, actId);
  const stage = await player.request(53002, actArg);
  const activation = codec.unpack('pb_act_role_stage_change_back', frameData(stage)).change_list[0];
  assert.equal(activation.is_login, true);
  const [welcome] = decodeModuleLoginBlocks(activation.login_data);
  assert.deepEqual(codec.unpack('pb_task_activity_role_info', welcome).act_list[0].finish_task_list, []);

  setTaskStatistic(f.game, player.roleId, task);
  const completed = await player.request(105701, finish);
  assert.equal(completed.err, undefined);
  assert.deepEqual(codec.unpack('pb_task_activity_finish_rsp', frameData(completed)).act_info.finish_task_list.map(Number), [task.tid]);
  assert.equal((await player.request(105701, finish)).err.err, 310);
  const reconnected = await f.login(identity);
  const { role, activity } = readActivity(reconnected, actId);
  assert.deepEqual(codec.unpack('pb_task_activity_role_info', decodeModuleLoginBlocks(role.module_login_data)[0]).act_list[0].finish_task_list.map(Number), [task.tid]);
  assert.equal(activity.act_custom_list.find(row => row.act_id === actId).start_time, start);
  const actFrame = codec.unpack('pb_act_server_data', Buffer.from(reconnected.modules.get(183).value[1].value));
  assert.equal(actFrame.act_stage_list.find(row => row.act_id === actId).ignore_fix_time, true);
  reconnected.socket.destroy();

  f.advanceTo(start + 5);
  const preview = await call('/api/activity/preview', { actId, kind: 'close_early' });
  assert.equal(preview.after.status, 'closed');
  assert.equal((await call(route)).events.find(event => event.planId === plan.id).stage, 'running');
  await call('/api/activity/override', { actId, periodNo: start, kind: 'pause', reason: '测试本期暂停' });
  assert.equal((await call(route)).events.find(event => event.planId === plan.id).stage, 'paused');
  assert.equal((await player.request(105701, finish)).err.err, 309);
  const pausedPacket = await player.receive(frame => frame.type === 3304
    && codec.unpack('pb_act_frame_stage_push', frameData(frame)).act_stage_list.some(row => row.act_id === actId && row.is_pause));
  assert.equal(codec.unpack('pb_act_frame_stage_push', frameData(pausedPacket)).act_stage_list[0].is_pause, true);
  await call('/api/activity/override', { actId, kind: 'resume', reason: '测试本期恢复' });

  f.advanceTo(start + DAY);
  await f.restart();
  const previous = await call('/api/activity/tick', {});
  assert.ok(previous.changes.some(change => change.actId === actId && change.periodNo === start && change.to === 'closed'));
  assert.ok(previous.changes.some(change => change.actId === actId && change.periodNo === start + DAY && change.to === 'running'));
  const next = await f.login(identity);
  const nextRow = readActivity(next, actId).role;
  const [nextInfo] = decodeModuleLoginBlocks(nextRow.module_login_data);
  assert.deepEqual(codec.unpack('pb_task_activity_role_info', nextInfo).act_list[0].finish_task_list, []);
  assert.equal((await next.request(105701, finish)).err, undefined);
  await call('/api/activity/override', { actId, periodNo: start, kind: 'pause', reason: '页面停在上一期' }, 400);
  f.advanceTo(start + DAY + 10);
  await call('/api/activity/override', { actId, kind: 'close_early', confirm: true, reason: '测试提前结束' });
  assert.equal((await next.request(105701, finish)).err.err, 309);
  await call('/api/activity/override', { actId, kind: 'resume', reason: '测试已结束不可重新开放' }, 400);
  const cancelled = await call('/api/activity/schedule/cancel', { id: plan.id, revision: edited.revision, reason: '取消未开始的第三期' });
  assert.equal(cancelled.plan.repeat_count, 2);
  assert.equal((await call(route)).events.filter(event => event.planId === plan.id).length, 2);
  const instances = (await call('/api/activity')).instances.filter(row => row.baseline === 'gm-schedule');
  assert.deepEqual(instances.filter(row => row.act_id === actId).map(row => [row.period_no, row.stage]), [[start, 'closed'], [start + DAY, 'closed']]);
  assert.deepEqual((await call('/api/audit?group=schedule')).entries.map(entry => entry.action),
    ['schedule.cancel', 'schedule.update', 'schedule.cancel', 'schedule.create', 'schedule.create']);

  const signId = 1060014;
  const signConfig = f.game.tables.ActFrameAct.get(signId);
  const signStart = Math.floor(OPENED_AT / 1000) + 35 * DAY - 3600;
  const signAwards = [...readActActivityTables().heroSign.Award.values()].filter(row => row.version === signConfig.version);
  await call('/api/activity/schedule', { actId, startAt: signStart - 120, endAt: signStart - 30, reason: '停机期间错过整期' });
  await call('/api/activity/schedule', { actId: signId, startAt: signStart, endAt: signStart + 3 * DAY, reason: '单次签到' });
  f.advanceTo(signStart);
  assert.ok((await call('/api/activity/tick', {})).changes.some(change =>
    change.actId === actId && change.periodNo === signStart - 120 && change.from === 'scheduled' && change.to === 'closed'));
  const signIdentity = await f.phone('19900000803');
  const signPlayer = await f.login(signIdentity);
  const sign = readActivity(signPlayer, signId).role;
  assert.equal(Number(codec.unpack('pb_hero_sign_act_role_data', decodeModuleLoginBlocks(sign.module_login_data)[0]).act_id), signId);
  const signRequest = codec.pack('pb_hero_sign_act_req', { act_id: signId, tid_list: [signAwards.find(row => row.day === 1).tid] });
  const dayThree = codec.pack('pb_hero_sign_act_req', { act_id: signId, tid_list: [signAwards.find(row => row.day === 3).tid] });
  assert.equal((await signPlayer.request(110501, signRequest)).err, undefined);
  assert.equal((await signPlayer.request(110501, signRequest)).err.err, 310);
  const thirdDayStart = signStart + DAY + 3600;
  f.advanceTo(thirdDayStart - 1);
  assert.equal((await signPlayer.request(110501, dayThree)).err.err, 309);
  f.advanceTo(thirdDayStart);
  assert.equal((await signPlayer.request(110501, dayThree)).err, undefined);
});

test('GM publishes and rolls back realm hero numbers while a live journey fight keeps its original report', { timeout: 70000 }, async t => {
  const f = await fixture(t);
  const { call, login, phone, restart } = f;
  const api = '/api/hero-numbers';
  const heroId = 2010101;
  const otherHeroId = 2010201;
  const normalId = 1201010101;
  assert.equal((await fetch(f.base + api)).status, 401);
  const catalog = await call(api);
  assert.equal(catalog.version, 0);
  assert.deepEqual(catalog.heroes.find(hero => hero.id === heroId), { id: heroId, name: '鼠鼠埃文' });
  const heroRoute = api + '/hero?heroId=' + heroId;
  const details = await call(heroRoute);
  assert.ok(details.skills.some(row => row.skillId === normalId && row.value === 1));
  const vell = await call(api + '/hero?heroId=4030801');
  assert.deepEqual(vell.skills.filter(row => row.skillId === 2403080113).map(row => [row.label, row.value]), [['治疗倍率', 1.2]]);
  const quality = details.defaultQuality;
  const attributes = details.attributes.find(tier => tier.quality === quality).fields;
  const baseValue = field => attributes.find(row => row.field === field).base;
  const hp = { kind: 'attribute', heroId, quality, field: 'hp', value: baseValue('hp') + 50 };
  const growth = { kind: 'attribute', heroId, quality, field: 'attack_grow', value: baseValue('attack_grow') + 100 };
  const normal = { kind: 'skill', heroId, skillId: normalId, effectIndex: 0, value: 1.5 };
  const input = { serverId: 1, version: 0, changes: [hp, growth, normal] };

  await call(api + '/preview', { ...input, serverId: 2 }, 400);
  for (const change of [
    { ...hp, value: 0 }, { ...hp, value: 1.5 }, { ...hp, value: 0x80000000 },
    { ...hp, field: 'crit' }, { ...normal, heroId: otherHeroId }, { ...normal, effectIndex: 99 },
    { ...normal, value: 0 }, { ...normal, value: '1.5' }
  ]) await call(api + '/preview', { ...input, changes: [change] }, 400);
  await call(api + '/preview', { ...input, changes: [hp, hp] }, 400);
  await call(api + '/publish', { ...input, reason: '没有预览' }, 400);
  const draft = await call(api + '/preview', input);
  assert.equal(draft.nextVersion, 1);
  assert.ok(draft.changes.some(change => change.skillId === normalId && change.before === 1 && change.value === 1.5));
  assert.equal(draft.samples.find(row => row.level === 1).after.hp - draft.samples.find(row => row.level === 1).before.hp, 50);
  const intermediate = draft.samples.find(row => row.level === 100);
  assert.equal(intermediate.after.attack - intermediate.before.attack, 99);
  assert.equal((await call(api + '/history')).versions.length, 0);
  const publication = { ...input, previewToken: draft.previewToken, reason: '校正英雄生命、成长和普攻' };
  await call(api + '/publish', { ...publication, changes: [{ ...hp, value: hp.value + 1 }] }, 400);

  const identity = await phone('19900000804');
  let player = await login(identity);
  assert.equal(player.response.err, undefined);
  f.game.store.transaction(model => {
    model.state.gmEnabled = true;
    // Isolate the hero override from the figure-rank bonus included in GM status.
    model.role.figure_simple_info.rank = 0;
    model.state.rolePower = { lineup_type: 1, power: '999' };
  }, player.roleId);
  async function packet(type, schema, bytes) {
    const reply = await player.request(type, bytes);
    assert.equal(reply.err, undefined, 'game command ' + type);
    return codec.unpack(schema, frameData(reply));
  }
  const panel = async () => (await packet(1316, 'pb_attr_lineup_all_info')).lineup_attr;
  async function currentPower() {
    const reply = await player.request(10, await encodeEtf('status'));
    assert.equal(reply.err, undefined);
    const entries = (await decodeEtf(frameData(reply))).value;
    const power = [...entries].find(([key]) => key.value.toString() === 'power')[1];
    return Number(power.value.toString());
  }
  const attr = (lineup, hero, key) => Number(lineup.attr_list.find(entry => Number(entry.tid) === hero)
    .base_attr_list.find(entry => entry.key === key).value);
  const fight = async () => (await packet(201, 'pb_fight_response', codec.pack('pb_fight_request', {
    fight_tid: 102, stm_type: 1, req: codec.pack('mission_fight_req', { mission_id: 10202 })
  }))).report;
  const fighter = (report, hero) => report.battle_list[0].fighter_list.find(unit => Number(unit.role) === hero && unit.team === 1);
  function firstNormalDamage(report) {
    const actor = fighter(report, heroId);
    const actions = report.battle_list[0].action_list.map(bytes => codec.unpack('pb_generic', Buffer.from(bytes, 'base64')));
    const before = actions.filter(action => action.proto === FAT_ACTION.ACTION_BEFORE)
      .map(action => codec.unpack('pb_fat_action_before', Buffer.from(action.bin, 'base64')))
      .find(action => action.src_id === Number(actor.id) && Number(action.ab_tid) === normalId);
    assert.ok(before);
    const harm = actions.filter(action => action.proto === FAT_ACTION.HARM)
      .map(action => codec.unpack('pb_fat_harm', Buffer.from(action.bin, 'base64'))).find(action => action.id === before.id);
    return Number(harm.harm_list.find(hit => hit.src_id === Number(actor.id)).value);
  }

  const baseline = await panel();
  assert.deepEqual(await panel(), baseline);
  assert.equal(await currentPower(), 999);
  const started = await fight();
  assert.equal(started.final_result, 1);
  const damage = firstNormalDamage(started);
  f.game.store.inspect(db => db.exec(`CREATE TRIGGER fail_hero_number_audit BEFORE INSERT ON ops_audit
    WHEN NEW.action = 'hero_numbers.publish' BEGIN SELECT RAISE(ABORT, 'forced audit failure'); END`));
  await call(api + '/publish', publication, 500);
  assert.equal((await call(api + '/history')).versions.length, 0);
  assert.deepEqual(await panel(), baseline);
  f.game.store.inspect(db => db.exec('DROP TRIGGER fail_hero_number_audit'));
  const repeated = await Promise.all([call(api + '/publish', publication), call(api + '/publish', publication)]);
  assert.deepEqual(repeated, [{ version: 1, activeVersion: 1 }, { version: 1, activeVersion: 1 }]);
  await call(api + '/publish', { ...publication, changes: [{ ...hp, value: hp.value + 1 }] }, 400);
  await call(api + '/preview', input, 400);
  const updated = await panel();
  assert.equal(attr(updated, heroId, FIGHT_ATTR.HP) - attr(baseline, heroId, FIGHT_ATTR.HP), 54);
  assert.equal(attr(updated, otherHeroId, FIGHT_ATTR.HP), attr(baseline, otherHeroId, FIGHT_ATTR.HP));
  assert.ok(Number(updated.lineup_power) > Number(baseline.lineup_power));
  assert.equal(await currentPower(), Number(updated.lineup_power));
  const replay = await packet(203, 'pb_fight_report_res', codec.pack('pb_get_fight_report', { fight_id: [started.id] }));
  assert.deepEqual(replay.report[0], started);
  const settle = () => packet(207, 'pb_fight_settlement_response', codec.pack('pb_fight_settlement_request', { fight_type: 1 }));
  assert.equal((await settle()).stm.result, started.final_result);
  const current = await fight();
  assert.equal(Number(fighter(current, heroId).max_hp), attr(updated, heroId, FIGHT_ATTR.HP));
  assert.equal(Number(fighter(started, heroId).max_hp), attr(baseline, heroId, FIGHT_ATTR.HP));
  assert.ok(firstNormalDamage(current) > damage);

  await restart();
  player = await login(identity);
  assert.equal((await call(api)).version, 1);
  assert.equal(attr(await panel(), heroId, FIGHT_ATTR.HP), attr(updated, heroId, FIGHT_ATTR.HP));
  assert.equal(firstNormalDamage(await fight()), firstNormalDamage(current));

  const baseAttributeTables = readAttributeTables();
  const numericConfig = (serverId, base = baseAttributeTables) => createHeroNumbers({
    serverId, store: f.game.store, heroTables: readHeroTables(), baseAttributeTables: base, audit: f.game.activityStore.audit
  });
  assert.equal(numericConfig(2).list().version, 0);
  const baseRows = new Map(baseAttributeTables.BaseAttrNew);
  const key = heroId * 100 + quality;
  baseRows.set(key, { ...baseRows.get(key), hp: hp.value + 10 });
  const upgraded = numericConfig(1, { ...baseAttributeTables, BaseAttrNew: baseRows });
  assert.equal(upgraded.list().ignored, 1);
  const upgradedFields = upgraded.detail(heroId).attributes.find(tier => tier.quality === quality).fields;
  assert.equal(upgradedFields.find(row => row.field === 'hp').value, hp.value + 10);
  assert.equal(upgradedFields.find(row => row.field === 'attack_grow').value, growth.value);

  const rollback = { serverId: 1, version: 1, rollbackVersion: 0 };
  const rollbackDraft = await call(api + '/preview', rollback);
  assert.equal(rollbackDraft.changes.length, 3);
  assert.deepEqual(await call(api + '/publish', {
    ...rollback, previewToken: rollbackDraft.previewToken, reason: '恢复原始数值'
  }), { version: 2, activeVersion: 2 });
  assert.deepEqual(await panel(), baseline);
  assert.equal(await currentPower(), Number(baseline.lineup_power));
  assert.equal(firstNormalDamage(await fight()), damage);
  assert.equal(numericConfig(1, { ...baseAttributeTables, BaseAttrNew: baseRows })
    .preview({ serverId: 1, version: 2, rollbackVersion: 1 }).skipped, 1);
  assert.deepEqual((await call(api + '/history')).versions.map(row => [row.version, row.rollbackVersion]), [[2, 0], [1, null]]);
  assert.deepEqual((await call('/api/audit?group=hero_numbers')).entries.map(row => row.action),
    ['hero_numbers.rollback', 'hero_numbers.publish']);
});
