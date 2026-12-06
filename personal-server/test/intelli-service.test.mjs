import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { once } from 'node:events';
import { createGameCodec, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { CAMPSITE_MODULE_ID } from '../config/cabin-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readIntelliTables } from '../config/intelli-tables.mjs';
import { createIntelliService, INTELLI_MODULE_ID } from '../game/intelli-service.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const gameTables = readGameTables();
const intelliTables = readIntelliTables();

function createMemoryStore(initialModel) {
  let model = structuredClone(initialModel);
  return {
    read: () => structuredClone(model),
    transaction(fn) {
      const draft = structuredClone(model);
      const result = fn(draft);
      model = draft;
      return result;
    }
  };
}

function packCabin(groups) {
  return serializedBinary(codec.pack('pb_campsite_data', {
    groups_data: groups.map(g => ({
      group_id: g.groupId,
      cell_states: Buffer.from([0xff]).toString('base64'),
      hero_list: g.heroList
    }))
  }));
}

function makeFixtureModel({ cabinGroups = [], heroes = [] } = {}) {
  const modules = [
    [6, { value: [], improper: false }],
    [CAMPSITE_MODULE_ID, packCabin(cabinGroups)]
  ];
  return {
    role: { role_id: 1, level: 52 },
    heroInfo: { hero_list: heroes },
    resources: new Map(),
    state: { modules: { value: modules } }
  };
}

test('701 rejects when cabin group has fewer than 3 placed heroes and unlocks once 3 heroes are placed', () => {
  let currentMs = Date.UTC(2026, 11, 6, 10, 0, 0);
  const store = createMemoryStore(makeFixtureModel({
    cabinGroups: [{ groupId: 1, heroList: ['101', '102', '0', '0'] }],
    heroes: [
      { uid: '101', tid: 2010101, star: 3 },
      { uid: '102', tid: 2010201, star: 4 },
      { uid: '103', tid: 1010101, star: 5 }
    ]
  }));
  const service = createIntelliService({
    store,
    codec,
    gameTables,
    now: () => currentMs,
    random: () => 0
  });

  assert.throws(
    () => service.execute(701, { intelli_id_list: [1] }),
    err => err.code === 1 && /requires 3 heroes/.test(err.message)
  );

  // Place 3rd hero into cabin group 1 (total stars = 3 + 4 + 5 = 12 -> Refresh quality 30)
  store.transaction(model => {
    const mods = new Map(model.state.modules.value);
    mods.set(CAMPSITE_MODULE_ID, packCabin([{ groupId: 1, heroList: ['101', '102', '103', '0'] }]));
    model.state.modules.value = [...mods];
  });

  const first = service.execute(701, { intelli_id_list: [1] });
  const unpacked = codec.unpack('intelli_to_client', first.data);
  assert.equal(unpacked.intelli_list.length, 1);
  const entry = unpacked.intelli_list[0];
  assert.equal(entry.type, 1);
  assert.equal(entry.star, 12);
  assert.equal(entry.finish_time ?? 0, 0);
  assert.equal(Boolean(entry.finished), false);
  assert.equal(intelliTables.intelliForTid(entry.tid).quality, 30);
  assert.equal(entry.award_type, 1201); // star 12 * 100 + fixed awardType 1

  // Repeat unlock is idempotent and returns empty intelli_list so CheckAddData does not duplicate
  const repeat = service.execute(701, { intelli_id_list: [1] });
  const repeatUnpacked = codec.unpack('intelli_to_client', repeat.data);
  assert.equal(repeatUnpacked.intelli_list.length, 0);

  // Verify module 27 persisted pb_intelli_info
  const mod27 = new Map(store.read().state.modules.value).get(INTELLI_MODULE_ID);
  const persisted = codec.unpack('pb_intelli_info', rawBinary(mod27));
  assert.equal(persisted.intelli_list.length, 1);
  assert.equal(persisted.intelli_list[0].type, 1);
  assert.equal(persisted.last_refresh_stamp, Math.floor(currentMs / 1000));
});

test('702 starts, enforces 2-hour finish_time, grants fixed + extra award on claim, and rolls over at 05:00 UTC+8', () => {
  let currentMs = Date.UTC(2026, 11, 6, 10, 0, 0); // 18:00 UTC+8
  const store = createMemoryStore(makeFixtureModel({
    cabinGroups: [{ groupId: 1, heroList: ['101', '102', '103'] }],
    heroes: [
      { uid: '101', tid: 2010101, star: 2 },
      { uid: '102', tid: 2010201, star: 2 },
      { uid: '103', tid: 1010101, star: 1 }
    ]
  }));
  const service = createIntelliService({
    store,
    codec,
    gameTables,
    now: () => currentMs,
    random: () => 0
  });

  service.execute(701, { intelli_id_list: [1] });

  // Start slot 1
  const started = codec.unpack('intelli_to_client', service.execute(702, {
    finish_list: [],
    start_list: [1],
    is_assistant: false
  }).data);
  assert.equal(started.intelli_list.length, 1);
  const expectedFinish = Math.floor(currentMs / 1000) + 7200;
  assert.equal(started.intelli_list[0].finish_time, expectedFinish);
  assert.equal(Boolean(started.intelli_list[0].finished), false);

  // Cannot claim before finish_time
  currentMs += 3600 * 1000;
  assert.throws(
    () => service.execute(702, { finish_list: [1], start_list: [], is_assistant: false }),
    err => err.code === 1 && /not ready/.test(err.message)
  );

  // Advance past finish_time and claim
  currentMs += 3600 * 1000;
  const claimed = codec.unpack('intelli_to_client', service.execute(702, {
    finish_list: [1],
    start_list: [],
    is_assistant: false
  }).data);
  assert.equal(claimed.intelli_list[0].finished, true);
  // star=5, awardType=1 (31002): Award[501] fixed_award_n + extra_award_n
  const awardRow = intelliTables.rows.Award.get(501);
  const expectedQty = awardRow.fixed_award_n + awardRow.extra_award_n;
  const resItem = store.read().resources.get('31002');
  assert.ok(resItem, 'award item 31002 must be granted');
  assert.equal(Number(resItem.num), expectedQty);
  assert.ok(claimed.res?.changes?.length > 0, 'pb_res_to_client must carry reward changes');

  // Double-claim rejected
  assert.throws(
    () => service.execute(702, { finish_list: [1], start_list: [], is_assistant: false }),
    err => err.code === 1 && /already finished/.test(err.message)
  );

  // Cross 05:00 UTC+8 next business day -> ensureLoginState refreshes slot 1
  currentMs = Date.UTC(2026, 11, 6, 21, 5, 0); // 2026-12-07 05:05 UTC+8
  const rollover = service.ensureLoginState();
  assert.equal(rollover.changed, true);
  const mod27 = new Map(store.read().state.modules.value).get(INTELLI_MODULE_ID);
  const afterRollover = codec.unpack('pb_intelli_info', rawBinary(mod27));
  assert.equal(afterRollover.intelli_list.length, 1);
  assert.equal(Boolean(afterRollover.intelli_list[0].finished), false);
  assert.equal(afterRollover.intelli_list[0].finish_time ?? 0, 0);
});

test('gateway temp TCP handles 701 unlock, 702 start, and persists module 27 across relogin', { timeout: 15000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-intelli-tcp-'));
  let nowMs = 1796550000000;
  const dbPath = path.join(directory, 'game.sqlite');
  const makeGame = () => createLocalGame({
    databasePath: dbPath,
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: 1795852476,
    now: () => nowMs
  });

  async function connectAndLogin(game) {
    const address = await game.listen(0);
    const socket = net.connect(address.port, '127.0.0.1');
    const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 });
    const queue = [], waiters = [];
    socket.on('data', chunk => {
      for (const data of decoder.push(chunk)) {
        if (waiters.length) waiters.shift()(data);
        else queue.push(data);
      }
    });
    const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Gateway response timeout')), 5000);
      waiters.push(data => { clearTimeout(timer); resolve(data); });
    });
    const send = payload => socket.write(encodeGameFrame(payload));
    const request = async (type, seq, data = Buffer.alloc(0)) => {
      send(codec.pack('pb_c2s', { type, seq, data }));
      for (;;) {
        const response = codec.unpack('pb_s2c', await next());
        if (response.seq === seq) return response;
      }
    };
    await once(socket, 'connect');
    send(Buffer.from('verify'));
    const parsed = parseServerChallenge(await next());
    const key = 'ClientKey1234567';
    send(Buffer.concat([
      Buffer.from(key),
      localAesBeforeFinal(parsed.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
      parsed.rawFlags,
      Buffer.from('1.55.090365')
    ]));
    const login = await request(909103, 1, codec.pack('login', {
      server_id: 1,
      channel_uid: 'local-user',
      verify_code: 'test-session',
      channel_extra: ''
    }));
    assert.equal(login.err, undefined);
    return { socket, request, login };
  }

  let game = makeGame();
  let socket;
  t.after(async () => {
    socket?.destroy();
    await game?.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  // Seed cabin group 1 with 3 heroes directly in store after initial login
  let session = await connectAndLogin(game);
  socket = session.socket;
  game.store.transaction(model => {
    const mods = new Map(model.state.modules.value);
    const heroUids = model.heroInfo.hero_list.slice(0, 3).map(h => String(h.uid));
    while (heroUids.length < 3) {
      const uid = String(900001 + heroUids.length);
      model.heroInfo.hero_list.push({ uid, tid: 1010101, level: 1, star: 2 });
      heroUids.push(uid);
    }
    mods.set(CAMPSITE_MODULE_ID, packCabin([{ groupId: 1, heroList: heroUids }]));
    model.state.modules.value = [...mods];
  });

  // Send 701 req_intelli_unlock({ intelli_id_list: [1] })
  const unlockRsp = await session.request(701, 2, codec.pack('pb_intelli_unlock_req', { intelli_id_list: [1] }));
  assert.equal(unlockRsp.err, undefined);
  const unlockBody = codec.unpack('intelli_to_client', Buffer.from(unlockRsp.data, 'base64'));
  assert.equal(unlockBody.intelli_list.length, 1);
  assert.equal(unlockBody.intelli_list[0].type, 1);

  // Send 702 req_intelli_batch_handle({ start_list: [1] })
  const startRsp = await session.request(702, 3, codec.pack('pb_intelli_batch_handle', {
    finish_list: [],
    start_list: [1],
    is_assistant: false
  }));
  assert.equal(startRsp.err, undefined);
  const startBody = codec.unpack('intelli_to_client', Buffer.from(startRsp.data, 'base64'));
  assert.equal(startBody.intelli_list.length, 1);
  assert.ok(startBody.intelli_list[0].finish_time > 0);

  // Close and reopen server to verify module 27 persists across restart + relogin
  socket.destroy();
  await game.close();
  game = makeGame();
  session = await connectAndLogin(game);
  socket = session.socket;
  const mod27 = new Map(game.store.read().state.modules.value).get(INTELLI_MODULE_ID);
  const persisted = codec.unpack('pb_intelli_info', rawBinary(mod27));
  assert.equal(persisted.intelli_list.length, 1);
  assert.equal(persisted.intelli_list[0].type, 1);
  assert.equal(persisted.intelli_list[0].finish_time, startBody.intelli_list[0].finish_time);
});
