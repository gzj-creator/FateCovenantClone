import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, encodeEtf } from '../protocol/game-codec.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const capturePath = new URL('../fixtures/login-modules.seed.json', import.meta.url);
const SERVER_OPENED_AT = 1792789200;
const GAME_NOW = (SERVER_OPENED_AT + 3600) * 1000;

async function connectClient(port) {
  const socket = net.connect(port, '127.0.0.1');
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 });
  const queue = [];
  const waiters = [];
  socket.on('data', chunk => {
    for (const data of decoder.push(chunk)) {
      if (waiters.length) waiters.shift()(data);
      else queue.push(data);
    }
  });
  const next = () => queue.length
    ? Promise.resolve(queue.shift())
    : new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Gateway response timeout')), 5000);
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
    for (;;) {
      const response = codec.unpack('pb_s2c', await next());
      if (response.seq === seq) return response;
    }
  };
  return { socket, request };
}

async function loginRoleInfo(client, seq = 1) {
  const login = await client.request(909103, seq, codec.pack('login', {
    server_id: 1,
    channel_uid: 'local-user',
    verify_code: 'test-session',
    channel_extra: ''
  }));
  assert.equal(login.err, undefined);
  const decoded = await decodeEtf(Buffer.from(login.data, 'base64'));
  assert.equal(decoded[0], 1);
  const mod2 = decoded[2].value.find(entry => Number(entry[0]) === 2);
  assert.ok(mod2, 'login module 2 must exist');
  return codec.unpack('to_client_role_info', Buffer.from(mod2[1].value));
}

test('temporary TCP: damaged zero-tid title/bubble role sanitizes on 909103 and supports 1304/1308/1315 equip/unload', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-figure-tcp-'));
  const databasePath = path.join(directory, 'game.sqlite');
  const game = createLocalGame({
    databasePath,
    statePath: path.join(directory, 'absent.json'),
    capturePath,
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: SERVER_OPENED_AT,
    now: () => GAME_NOW
  });
  const sockets = [];
  t.after(async () => {
    for (const s of sockets) s.destroy();
    await game.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  // Reproduce the exact realm-1 role_id=1 damaged profile_json in SQLite:
  // title_info={tid:'0'} and new_chat_bubble={tid:'0'}, plus owned stable bitmaps.
  game.store.inspect(db => {
    const row = db.prepare('SELECT role_id, profile_json FROM roles ORDER BY role_id LIMIT 1').get();
    const profile = JSON.parse(row.profile_json);
    profile.figure_simple_info = {
      head_info: { tid: '105308' },
      frame_info: { tid: '200508', expire_time: '0', is_red: true, level: 0 },
      default_head: '105308',
      style_id: '400013',
      rank: 1,
      title_info: { tid: '0', expire_time: '0', is_red: false, level: 0 },
      new_chat_bubble: { tid: '0', expire_time: '0', is_red: false, level: 0 },
      sex: 1,
      set_sex_times: 0
    };
    profile.figure_have_info = {
      limit_head_list: [],
      limit_frame_list: [],
      limit_title_list: [],
      inactive_title_list: [],
      limit_bubble_list: [],
      stable_head_info: 'AAAAAAAABAAAAAIAAAAAAAQ=',   // bits 53 (105308), 86 (108608), 133 (113308)
      stable_frame_info: 'RAM=',                      // bits 1 (200108), 5 (200508), 14 (201408), 15 (201508)
      stable_title_info: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABA==', // bit 557 (355708)
      stable_bubble_info: 'YAA='                      // bits 1 (400108), 2 (400208)
    };
    db.prepare('UPDATE roles SET profile_json=? WHERE role_id=?').run(JSON.stringify(profile), row.role_id);
  });

  const address = await game.listen(0);
  const client1 = await connectClient(address.port);
  sockets.push(client1.socket);

  // 1. Login module 2 must omit zero-tid title_info and new_chat_bubble so RoleFigureNode does not crash on ShowTitleByTid(0).
  const loginRole = await loginRoleInfo(client1, 1);
  assert.equal(loginRole.figure_simple_info.head_info.tid, '105308');
  assert.equal(loginRole.figure_simple_info.frame_info.tid, '200508');
  assert.equal(loginRole.figure_simple_info.title_info, undefined);
  assert.equal(loginRole.figure_simple_info.new_chat_bubble, undefined);

  // 2. Equip owned head [1, 108608, false] via 1304.
  const headRsp = await client1.request(1304, 2, await encodeEtf([1, 108608, false]));
  assert.equal(headRsp.err, undefined);
  const headSimple = codec.unpack('pb_figure_simple_info', Buffer.from(headRsp.data, 'base64'));
  assert.equal(headSimple.head_info.tid, '108608');
  assert.equal(headSimple.title_info, undefined);
  assert.equal(headSimple.new_chat_bubble, undefined);

  // 3. Equip owned frame [2, 201408, false] via 1304.
  const frameRsp = await client1.request(1304, 3, await encodeEtf([2, 201408, false]));
  assert.equal(frameRsp.err, undefined);
  assert.equal(codec.unpack('pb_figure_simple_info', Buffer.from(frameRsp.data, 'base64')).frame_info.tid, '201408');

  // 4. Equip owned title [3, 355708, false], then unload [3, 355708, true].
  const titleOn = await client1.request(1304, 4, await encodeEtf([3, 355708, false]));
  assert.equal(titleOn.err, undefined);
  assert.equal(codec.unpack('pb_figure_simple_info', Buffer.from(titleOn.data, 'base64')).title_info.tid, '355708');

  const titleOff = await client1.request(1304, 5, await encodeEtf([3, 355708, true]));
  assert.equal(titleOff.err, undefined);
  assert.equal(codec.unpack('pb_figure_simple_info', Buffer.from(titleOff.data, 'base64')).title_info, undefined);

  // 5. Equip owned chat bubble [5, 400108, false] (from stable_bubble_info='YAA=' offset 4000!), then unload [5, 400108, true].
  const bubbleOn = await client1.request(1304, 6, await encodeEtf([5, 400108, false]));
  assert.equal(bubbleOn.err, undefined);
  assert.equal(codec.unpack('pb_figure_simple_info', Buffer.from(bubbleOn.data, 'base64')).new_chat_bubble.tid, '400108');

  const bubbleOff = await client1.request(1304, 7, await encodeEtf([5, 400108, true]));
  assert.equal(bubbleOff.err, undefined);
  assert.equal(codec.unpack('pb_figure_simple_info', Buffer.from(bubbleOff.data, 'base64')).new_chat_bubble, undefined);

  // 6. Refresh figure red dots via 1308.
  const redRsp = await client1.request(1308, 8, await encodeEtf([1, 2, 3, 5]));
  assert.equal(redRsp.err, undefined);
  const haveInfo = codec.unpack('pb_figure_have_info', Buffer.from(redRsp.data, 'base64'));
  assert.equal(haveInfo.stable_bubble_info, 'YAA=');

  // 7. Reconnect and verify relogin module 2 persists head/frame and omits unset title/bubble.
  client1.socket.destroy();
  const client2 = await connectClient(address.port);
  sockets.push(client2.socket);
  const reloginRole = await loginRoleInfo(client2, 1);
  assert.equal(reloginRole.figure_simple_info.head_info.tid, '108608');
  assert.equal(reloginRole.figure_simple_info.frame_info.tid, '201408');
  assert.equal(reloginRole.figure_simple_info.title_info, undefined);
  assert.equal(reloginRole.figure_simple_info.new_chat_bubble, undefined);
});
