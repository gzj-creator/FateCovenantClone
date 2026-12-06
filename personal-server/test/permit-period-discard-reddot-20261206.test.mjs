import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, encodeEtf, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { createPermitService } from '../game/permit-service.mjs';
import { grantResources } from '../game/resources.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const capture = JSON.parse(fs.readFileSync(new URL('../fixtures/login-modules.seed.json', import.meta.url)));

const TASK_PERMIT = 1101;
const TASK_PERMIT_NEXT = 2501;
const LOGIN_PERMIT = 1401;
const TASK_EXP_ITEM = 401600;
const TASK_PRODUCT = 192001;
const STANDARD_DAY = 20793;

function seedState() {
  return {
    version: 1,
    roleId: 100001,
    serverId: 1,
    createdAt: 1700000000,
    modules: structuredClone(capture.privateFlows.find(row => row.messageId === 'game:tcp-69:s2c:103').decoded[2]),
    rolePb: codec.pack('to_client_role_info', { level: 18, nick_name: Buffer.from('Permit Test') }).toString('base64'),
    guides: {},
    lineups: null
  };
}

function readPermitListFromModules(modulesMap) {
  const m38 = modulesMap.get(38);
  const elements = Array.isArray(m38) ? m38 : m38?.value;
  assert.ok(Array.isArray(elements), 'module 38 missing');
  for (const element of elements) {
    try {
      const bytes = element instanceof Uint8Array
        ? Buffer.from(element)
        : element?.value instanceof Uint8Array
          ? Buffer.from(element.value)
          : rawBinary(element);
      const data = codec.unpack('pb_permit_data', bytes);
      if ((data.permit_list?.length ?? 0) > 0) return data.permit_list;
    } catch {}
  }
  return [];
}

function mutatePermitList(model, mutator) {
  const modules = new Map(model.state.modules.value);
  const m38 = modules.get(38);
  for (let i = 0; i < m38.value.length; i++) {
    let data;
    try {
      data = codec.unpack('pb_permit_data', rawBinary(m38.value[i]));
    } catch {
      continue;
    }
    if ((data.permit_list?.length ?? 0) === 0) continue;
    mutator(data.permit_list);
    m38.value[i] = serializedBinary(codec.pack('pb_permit_data', data));
    modules.set(38, m38);
    model.state.modules.value = [...modules];
    return;
  }
  throw new Error('permit_list slot not found');
}

function buildCorrupted46Levels() {
  const out = [];
  for (const base of [0, 100, 200]) {
    for (let lv = 1; lv <= 15; lv++) {
      out.push({ level: base + lv, receive_free: true, receive_permit: true });
    }
  }
  out.push({ level: 301, receive_free: true, receive_permit: true });
  return out;
}

test('multi-period permit (1101/2501) filters PermitLevel by period, claims only reachable levels, and omits rsp.permit', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-permit-period-'));
  const store = createGameStore({ databasePath: path.join(directory, 'game.sqlite'), seed: seedState, codec });
  const permits = createPermitService({ codec, tables, now: () => STANDARD_DAY * 86400 });
  t.after(() => {
    store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  // 401600 = 60 exp => period 0 level 1 (exp=50) only; level 2 requires 100.
  store.transaction(model => {
    grantResources(model, [[TASK_EXP_ITEM, 60]], tables, { codec });
    permits.purchase({ model, product: tables.Recharge.get(TASK_PRODUCT) });
  });

  const first = store.transaction(model => permits.claimAll({ model, permitId: TASK_PERMIT }));
  assert.equal(first.period, 0);
  assert.equal(first.experience, 60);
  assert.equal(first.level, 1);
  assert.deepEqual(first.levels, [{ level: 1, receive_free: true, receive_permit: true }]);
  assert.equal(first.response.permit, undefined, 'normal claim must omit pb_permit_receive_back.permit');

  // Re-claiming without more exp must reject with PERMIT_NO_ONE_KEY_AWARD (25003).
  assert.throws(
    () => store.transaction(model => permits.claimAll({ model, permitId: TASK_PERMIT })),
    error => error.code === 25003
  );

  // Granting 60 more exp (total 120) unlocks level 2 (exp=100) only.
  store.transaction(model => grantResources(model, [[TASK_EXP_ITEM, 60]], tables, { codec }));
  const second = store.transaction(model => permits.claimAll({ model, permitId: TASK_PERMIT }));
  assert.equal(second.level, 2);
  assert.deepEqual(second.levels, [{ level: 2, receive_free: true, receive_permit: true }]);
  assert.equal(second.response.permit, undefined);

  // Period 1 isolation: only period=1 rows (1101101..1101115) are evaluated.
  store.transaction(model => {
    mutatePermitList(model, list => {
      const row = list.find(entry => Number(entry.id) === TASK_PERMIT);
      row.period = 1;
      row.levels = [];
    });
  });
  const period1Claim = store.transaction(model => permits.claimAll({ model, permitId: TASK_PERMIT }));
  assert.equal(period1Claim.period, 1);
  assert.equal(period1Claim.level, 2);
  assert.deepEqual(period1Claim.levels.map(r => Number(r.level)), [1, 2]);
  assert.equal(period1Claim.response.permit, undefined);
});

test('TCP startup + login prunes phantom permits (2201/7106), repairs legacy corrupted 1101/2501 levels, and keeps 1101 open after 35005', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-permit-tcp-pt2-'));
  const databasePath = path.join(directory, 'game.sqlite');

  // Pre-seed a SQLite database reproducing realm-1 role_id=1's exact damaged state:
  // - 1101 & 2501 with 46 corrupted levels (1..15, 101..115, 201..215, 301) and 401600=60
  // - 1401 legitimately completed (levels 1..7, is_pay=true)
  // - 2201 & 7106 unpruned phantom CalcOpenDay permits
  {
    const preStore = createGameStore({ databasePath, seed: seedState, codec });
    preStore.transaction(model => {
      grantResources(model, [[TASK_EXP_ITEM, 60]], tables, { codec });
      mutatePermitList(model, list => {
        const p1101 = list.find(r => Number(r.id) === TASK_PERMIT);
        const p2501 = list.find(r => Number(r.id) === TASK_PERMIT_NEXT);
        const p1401 = list.find(r => Number(r.id) === LOGIN_PERMIT);
        assert.ok(p1101 && p2501 && p1401, 'expected 1101, 2501, 1401 in fixture');
        p1101.is_pay = true;
        p1101.levels = buildCorrupted46Levels();
        p2501.is_pay = true;
        p2501.levels = buildCorrupted46Levels();
        p1401.is_pay = true;
        p1401.levels = Array.from({ length: 7 }, (_, idx) => ({ level: idx + 1, receive_free: true, receive_permit: true }));
      });
    });
    preStore.close();
  }

  const events = [];
  const game = createLocalGame({
    databasePath,
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    localWallet: true,
    activityMode: 'all-open',
    now: () => STANDARD_DAY * 86400 * 1000,
    verifySession: (uid, code) => uid === 'permit-pt2-user' && code === 'permit-pt2-session',
    logger: event => events.push(event)
  });

  let socket;
  t.after(async () => {
    socket?.destroy();
    await game.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  // Verify startup wallet.ensureAccount() pruned 2201/7106 AND repaired 1101/2501.
  const listAfterStartup = readPermitListFromModules(new Map(game.store.state().modules.value));
  const idsAfterStartup = listAfterStartup.map(r => Number(r.id));
  assert.ok(!idsAfterStartup.includes(2201), '2201 must be pruned via wallet synchronizeAccount');
  assert.ok(!idsAfterStartup.includes(7106), '7106 must be pruned via wallet synchronizeAccount');
  const p1101After = listAfterStartup.find(r => Number(r.id) === TASK_PERMIT);
  const p2501After = listAfterStartup.find(r => Number(r.id) === TASK_PERMIT_NEXT);
  const p1401After = listAfterStartup.find(r => Number(r.id) === LOGIN_PERMIT);
  assert.deepEqual(p1101After.levels, [{ level: 1, receive_free: true, receive_permit: true }]);
  assert.deepEqual(p2501After.levels, [{ level: 1, receive_free: true, receive_permit: true }]);
  assert.equal(p1401After.levels.length, 7, 'legitimate 1401 levels 1..7 must remain untouched');
  assert.ok(events.some(e => e.event === 'standard_permit_levels_repaired'));

  // Repair must be idempotent on a second synchronizeAccount().
  const repairEventsBefore = events.filter(e => e.event === 'standard_permit_levels_repaired').length;
  game.wallet.ensureAccount();
  assert.equal(events.filter(e => e.event === 'standard_permit_levels_repaired').length, repairEventsBefore);

  // Grant 60 more exp (total 120) so 1101 unlocks level 2 (exp=100), then run real TCP login + 35005.
  game.store.transaction(model => grantResources(model, [[TASK_EXP_ITEM, 60]], tables, { codec }));

  const address = await game.listen(0);
  socket = net.connect(address.port, '127.0.0.1');
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 });
  const queue = [];
  const waiters = [];
  socket.on('data', chunk => {
    for (const frame of decoder.push(chunk)) {
      if (waiters.length) waiters.shift()(frame);
      else queue.push(frame);
    }
  });
  const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Gateway response timeout')), 5000);
    waiters.push(frame => { clearTimeout(timer); resolve(frame); });
  });
  const send = payload => socket.write(encodeGameFrame(payload));
  const request = async (type, seq, data) => {
    send(codec.pack('pb_c2s', { type, seq, data }));
    return codec.unpack('pb_s2c', await next());
  };

  await once(socket, 'connect');
  send(Buffer.from('verify'));
  const challenge = parseServerChallenge(await next());
  const key = 'ClientKey1234567';
  send(Buffer.concat([
    Buffer.from(key),
    localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
    challenge.rawFlags,
    Buffer.from('1.55.090365')
  ]));

  const login = await request(909103, 1, codec.pack('login', {
    server_id: 1, channel_uid: 'permit-pt2-user', verify_code: 'permit-pt2-session', channel_extra: ''
  }));
  assert.equal(login.err, undefined);

  // Inspect module 38 directly in the 909103 wire payload sent to client.
  const loginTerm = await decodeEtf(Buffer.from(login.data, 'base64'));
  const rawModules = loginTerm[2];
  const wireModules = rawModules instanceof Map ? rawModules : new Map(rawModules.value);
  const wirePermits = readPermitListFromModules(wireModules);
  assert.ok(!wirePermits.some(r => Number(r.id) === 2201 || Number(r.id) === 7106));
  assert.deepEqual(
    wirePermits.find(r => Number(r.id) === TASK_PERMIT).levels,
    [{ level: 1, receive_free: true, receive_permit: true }]
  );

  // Claim 35005 on 1101: must claim ONLY level 2 and omit rsp.permit.
  const claim = await request(35005, 2, await encodeEtf([TASK_PERMIT]));
  assert.equal(claim.err, undefined);
  const claimRsp = codec.unpack('pb_permit_receive_back', Buffer.from(claim.data, 'base64'));
  assert.equal(claimRsp.permit, undefined, '35005 must omit rsp.permit so client keeps is_discard=true permit open and clears red dot');
  assert.deepEqual(claimRsp.levels, [{ level: 2, receive_free: true, receive_permit: true }]);

  // Persisted SQLite state reflects levels [1, 2] only.
  const persisted = readPermitListFromModules(new Map(game.store.state().modules.value))
    .find(r => Number(r.id) === TASK_PERMIT);
  assert.deepEqual(persisted.levels, [
    { level: 1, receive_free: true, receive_permit: true },
    { level: 2, receive_free: true, receive_permit: true }
  ]);
});
