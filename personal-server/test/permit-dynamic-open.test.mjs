import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, encodeEtf, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { createPermitService } from '../game/permit-service.mjs';
import { grantResources } from '../game/resources.mjs';
import { loadFunOpenRules } from '../game/feature-rules.mjs';
import { gameDayIndex } from '../game/time.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const capture = JSON.parse(fs.readFileSync(new URL('../fixtures/login-modules.seed.json', import.meta.url)));
const readyFeatureIds = new Set((loadFunOpenRules().rules ?? []).filter(r => r.status === 'ready').map(r => Number(r.funId)));
const DAY_SEC = 86400;
const OPENED_AT = Math.floor(Date.parse('2026-12-27T05:00:00+08:00') / 1000);

function makePermitData(ids, openDay) {
  return {
    permit_list: ids.map(id => ({
      id: String(id), period: 0, open_day: String(openDay), is_pay: false, buy_num: 0,
      is_settle: false, levels: [], buy_exp: '0', award_idx: 0, is_choose: false, is_join_compensate: false
    })),
    compensate_day: '0',
    new_compensate_day: '0'
  };
}

function createModulesWithPermits(ids, openDay) {
  const modules = new Map(structuredClone(capture.privateFlows.find(row => row.messageId === 'game:tcp-69:s2c:103').decoded[2]).value);
  const mod38 = modules.get(38);
  mod38.value[1] = serializedBinary(codec.pack('pb_permit_data', makePermitData(ids, openDay)));
  modules.set(38, mod38);
  return modules;
}

function listPermitIds(modules) {
  const mod38 = modules.get(38);
  const data = codec.unpack('pb_permit_data', rawBinary(mod38.value[1]));
  return new Map((data.permit_list ?? []).map(p => [Number(p.id), p]));
}

test('synchronizeOpenPermits opens permits strictly when server day, prerequisites, and linked activities are met', () => {
  const openDay = gameDayIndex(OPENED_AT);
  const service = createPermitService({ codec, tables, now: () => OPENED_AT });
  const modules = createModulesWithPermits([1401, 1101, 1201], openDay);

  // Day 1: only Day-1 open permits; no phantom 2201/7106 or future-day 2901/5401/4401.
  const day1 = service.synchronizeOpenPermits({
    modules,
    openFeatureIds: new Set([1240]),
    readyFeatureIds,
    serverOpenedAt: OPENED_AT,
    runningActivityWindows: new Map(),
    at: OPENED_AT
  });
  assert.equal(day1.added.includes(2201), false);
  assert.equal(day1.added.includes(7106), false);
  assert.equal(day1.added.includes(2901), false);
  assert.equal(day1.added.includes(4401), false);
  assert.equal(day1.added.includes(5401), false);

  // Day 8 with FunOpen 1423/1459/1533 unlocked: 5701 and 5401 open; 2901 waits for prereqs [17,18]; 4401 opens once 1401 expires at Day 8.
  const day8At = OPENED_AT + 7 * DAY_SEC;
  const day8 = service.synchronizeOpenPermits({
    modules,
    openFeatureIds: new Set([1240, 1423, 1459, 1510, 1533]),
    readyFeatureIds,
    serverOpenedAt: OPENED_AT,
    runningActivityWindows: new Map([[62001, { start: day8At, end: day8At + 5 * DAY_SEC }]]),
    at: day8At
  });
  const map8 = listPermitIds(modules);
  assert.equal(map8.has(2901), false, '2901 must wait for show_open_limit_type [17, 18]');
  assert.ok(map8.has(5701), 'Day 8 permit 5701 must open');
  assert.ok(map8.has(5401), 'Day 5 permit 5401 must open');
  assert.ok(map8.has(4401), '4401 must open once prerequisite 1401 cycle finishes');
  assert.ok(map8.has(2301), 'Activity-linked permit 2301 must open when activity 62001 is running');
  assert.equal(Number(map8.get(2301).open_day), gameDayIndex(day8At));
  assert.equal(map8.has(2302), false, 'Unstarted activity 62002 permit 2302 must stay closed');
  assert.equal(map8.has(2201), false, 'Unopened 2201 must stay closed');

  // Day 16: fix_by_server_open permits like 1701 (fix_day 15) and 1602 (fix_day 16) open on schedule.
  const day17At = OPENED_AT + 16 * DAY_SEC;
  service.synchronizeOpenPermits({
    modules,
    openFeatureIds: new Set([1240, 1423, 1424, 1458, 1459, 1510, 1533]),
    readyFeatureIds,
    serverOpenedAt: OPENED_AT,
    runningActivityWindows: new Map(),
    at: day17At
  });
  const map17 = listPermitIds(modules);
  assert.ok(map17.has(1701), 'fix_day=15 permit 1701 must open on Day 17');
  assert.ok(map17.has(1602), 'fix_day=16 permit 1602 must open on Day 17');
  assert.ok(map17.has(5601), 'Day 15 permit 5601 must open');
  assert.equal(map17.has(5602), false, 'Sibling choice variant 5602 must not auto-spawn alongside 5601');
});

test('35008 manualUpdate, 35009 manualSettle, 35010 selectAward and 35011 choosePermit work over real TCP', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-permit-lifecycle-tcp-'));
  let nowSec = OPENED_AT + 14 * DAY_SEC; // Day 15
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    resolveSession: (uid, token) => token === 'permit-lc-session' ? { userId: uid } : null,
    serverOpenedAt: OPENED_AT,
    launchProfileId: 'permit-lifecycle-test',
    emptyRealm: true,
    localWallet: true,
    now: () => nowSec * 1000
  });
  const sockets = [];
  t.after(async () => {
    for (const s of sockets) s.destroy();
    await game.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const address = await game.listen(0);
  const socket = net.connect(address.port, address.host);
  sockets.push(socket);
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 2 * 1024 * 1024 });
  const frames = [];
  let waiter = null;
  socket.on('data', chunk => {
    for (const payload of decoder.push(chunk)) {
      if (waiter) { const fn = waiter; waiter = null; fn(payload); }
      else frames.push(payload);
    }
  });
  const nextRaw = () => frames.length ? Promise.resolve(frames.shift()) : new Promise(resolve => { waiter = resolve; });
  await once(socket, 'connect');
  socket.write(encodeGameFrame(Buffer.from('verify')));
  const challenge = parseServerChallenge(await nextRaw());
  const key = 'ClientKey1234567';
  socket.write(encodeGameFrame(Buffer.concat([
    Buffer.from(key),
    localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
    challenge.rawFlags,
    Buffer.from('1.55.090365')
  ])));
  const request = async (type, seq, data) => {
    socket.write(encodeGameFrame(codec.pack('pb_c2s', { type, seq, data })));
    for (;;) {
      const frame = codec.unpack('pb_s2c', await nextRaw());
      if (frame.seq === seq) return frame;
    }
  };
  const login = await request(909103, 1, codec.pack('login', {
    server_id: 1, channel_uid: 'permit-lc-user', verify_code: 'permit-lc-session', channel_extra: ''
  }));
  assert.equal(login.err, undefined);

  // Give 1101 enough exp (401600 = 2000) to finish period 0, and verify 35008 advances to period 1.
  const roleId = game.store.roleForAccount('permit-lc-user');
  game.store.transaction(model => {
    grantResources(model, [[401600, 2000]], tables, { codec });
  }, roleId);

  const upd = await request(35008, 2, await encodeEtf([1101]));
  assert.equal(upd.err, undefined);
  const updBody = codec.unpack('pb_permit_manual_update_back', Buffer.from(upd.data, 'base64'));
  assert.equal(Number(updBody.permit[0].id), 1101);
  assert.equal(Number(updBody.permit[0].period), 1);

  // 35009 settles 1401 and opens 4401 in the returned pb_permit_data.
  const settled = await request(35009, 3, await encodeEtf([1401]));
  assert.equal(settled.err, undefined);
  const settledBody = codec.unpack('pb_permit_settle_back', Buffer.from(settled.data, 'base64'));
  assert.equal(settledBody.permit_data.permit_list.find(p => Number(p.id) === 1401)?.is_settle, true);
  assert.ok(settledBody.permit_data.permit_list.some(p => Number(p.id) === 4401), '4401 opens upon settling 1401');

  // 35010 selectAward & 35011 choosePermit on Day-15 permit 5601 -> 5602.
  const sel = await request(35010, 4, codec.pack('pb_permit_select_award_req', { tid: '5601', select_idx: 2 }));
  assert.equal(sel.err, undefined);
  assert.equal(codec.unpack('pb_permit_select_award_back', Buffer.from(sel.data, 'base64')).award_idx, 2);

  const chosen = await request(35011, 5, codec.pack('pb_permit_choose_req', { cur_permit_id: 5601, choose_permit_id: 5602, award_index: 1 }));
  assert.equal(chosen.err, undefined);
  const chosenBody = codec.unpack('pb_permit_info', Buffer.from(chosen.data, 'base64'));
  assert.equal(Number(chosenBody.id), 5602);
  assert.equal(chosenBody.is_choose, true);
  assert.equal(chosenBody.award_idx, 1);
});
