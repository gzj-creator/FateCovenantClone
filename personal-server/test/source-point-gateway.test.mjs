import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, rawBinary } from '../protocol/game-codec.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const NOW = Date.UTC(2026, 11, 6, 10, 30, 0);
const OPENED_AT = Math.floor(Date.parse('2026-11-28T05:00:00+08:00') / 1000);

test('SP2 gateway: 110101 OneKeyWear with 6-slot 0 empty slots succeeds over real TCP and persists in module 10 across relogin', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-source-point-gw-'));
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: OPENED_AT,
    now: () => NOW
  });
  let socket;
  t.after(async () => {
    socket?.destroy();
    await game.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const address = await game.listen(0);
  socket = net.connect(address.port, '127.0.0.1');
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 2 * 1024 * 1024 });
  const queue = [], waiters = [];
  socket.on('data', chunk => {
    for (const data of decoder.push(chunk)) {
      if (waiters.length) waiters.shift()(data);
      else queue.push(data);
    }
  });
  const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Gateway timeout')), 5000);
    waiters.push(data => { clearTimeout(timer); resolve(data); });
  });
  const send = payload => socket.write(encodeGameFrame(payload));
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
  const request = async (type, seq, data) => {
    send(codec.pack('pb_c2s', { type, seq, data }));
    while (true) {
      const frame = codec.unpack('pb_s2c', await next());
      if (Number(frame.seq ?? 0) === seq) return frame;
    }
  };

  const login = await request(909103, 1, codec.pack('login', {
    server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: ''
  }));
  assert.equal(login.err, undefined);

  // Seed hero 5040201 and source point instance uid=1 (tid=100364300), mirroring live realm 1 state.
  game.store.transaction((model, db) => {
    model.heroInfo.hero_list.push({
      tid: '5040201', uid: '5040201', count: 1, level: 1, star: 10, quality: 70, source_point_list: []
    });
    game.minigameAct.grantSourcePointRewards({
      model, db, awards: [[100364300, 1]], at: Math.floor(NOW / 1000)
    });
  });

  // Send the exact 15-byte wire payload captured from live realm 1 (OneKeyWear: ["1","0","0","0","0","0"] on 5040201).
  const liveCapturedPayload = Buffer.from('Cg0KBgEAAAAAABDJ0LMC', 'base64');
  const wear = await request(110101, 2, liveCapturedPayload);
  assert.equal(wear.err, undefined, '110101 must accept live captured OneKeyWear payload with 0 empty slots');
  const wearRsp = codec.unpack('pb_source_point_change_rsp', Buffer.from(wear.data, 'base64'));
  assert.equal(wearRsp.role_lineup, undefined);
  assert.deepEqual(wearRsp.lineup_list, []);
  const heroRsp = wearRsp.hero_list.find(h => String(h.uid) === '5040201');
  assert.ok(heroRsp);
  assert.deepEqual(heroRsp.source_point_list, ['1', '0', '0', '0', '0', '0']);

  // Relogin over TCP and verify module 10 pb_hero_info preserves the 6-slot source_point_list.
  const relogin = await request(909103, 3, codec.pack('login', {
    server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: ''
  }));
  assert.equal(relogin.err, undefined);
  const decodedRelogin = await decodeEtf(Buffer.from(relogin.data, 'base64'));
  const modules = new Map(decodedRelogin[2].value.map(entry => {
    const pair = Array.isArray(entry) ? entry : entry.value;
    return [Number(pair[0]), pair[1]];
  }));
  const mod10 = modules.get(10);
  const mod10Slots = Array.isArray(mod10) ? mod10 : mod10.value;
  const heroInfo = codec.unpack('pb_hero_info', Buffer.isBuffer(mod10Slots[0].value) ? mod10Slots[0].value : rawBinary(mod10Slots[0]));
  const persistedHero = heroInfo.hero_list.find(h => String(h.uid) === '5040201');
  assert.deepEqual(persistedHero.source_point_list, ['1', '0', '0', '0', '0', '0']);

  // Module 559 must also carry the synced source point depot.
  const mod559 = modules.get(559);
  const mod559Slots = Array.isArray(mod559) ? mod559 : mod559.value;
  const depot = codec.unpack('pb_source_point_depot', Buffer.isBuffer(mod559Slots[0].value) ? mod559Slots[0].value : rawBinary(mod559Slots[0]));
  assert.deepEqual(depot.source_point_list, [{ tid: '100364300', uid: '1' }]);
});
