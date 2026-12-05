import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, encodeEtf, rawBinary } from '../protocol/game-codec.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';
import { readAssistantTables } from '../config/assistant-tables.mjs';
import { ASSISTANT_COMMANDS, ASSISTANT_MODULE_ID } from '../game/assistant-service.mjs';

const codec = createGameCodec();
const BASE_MS = Date.parse('2026-12-06T00:00:00Z'); // 08:00 UTC+8

function game(directory, { now }) {
  return createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: Math.floor(BASE_MS / 1000),
    now
  });
}

async function connect(t, instance) {
  const address = await instance.listen(0);
  const socket = net.connect(address.port, '127.0.0.1');
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 }), queue = [], waiters = [];
  socket.on('data', chunk => {
    for (const data of decoder.push(chunk)) {
      if (waiters.length) waiters.shift()(data); else queue.push(data);
    }
  });
  const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Gateway response timeout')), 5000);
    waiters.push(data => { clearTimeout(timer); resolve(data); });
  });
  t.after(async () => { socket.destroy(); });
  await once(socket, 'connect');
  socket.write(encodeGameFrame(Buffer.from('verify')));
  const challenge = parseServerChallenge(await next()), key = 'ClientKey1234567';
  socket.write(encodeGameFrame(Buffer.concat([
    Buffer.from(key),
    localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
    challenge.rawFlags,
    Buffer.from('1.55.090365')
  ])));
  let seq = 0;
  const request = async (type, data) => {
    socket.write(encodeGameFrame(codec.pack('pb_c2s', { type, seq: ++seq, data })));
    return codec.unpack('pb_s2c', await next());
  };
  const login = await request(909103, codec.pack('login', {
    server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: ''
  }));
  const loginDecoded = await decodeEtf(Buffer.from(login.data, 'base64'));
  assert.equal(loginDecoded[0], 1);
  return { request, socket, loginDecoded };
}

function findLoginModule(loginDecoded, moduleId) {
  const list = loginDecoded[2]?.value ?? loginDecoded[2] ?? [];
  for (const entry of list) {
    const tuple = entry?.value ?? entry;
    if (Array.isArray(tuple) && Number(tuple[0]) === moduleId) return tuple[1];
  }
  return null;
}

test('AssistantTable loads Const, Setting, and Func rows cleanly', () => {
  const tables = readAssistantTables();
  assert.equal(tables.constCfg.tryTime, 259200);
  assert.equal(tables.settings.size, 18);
  assert.equal(tables.funcs.size, 65);
  assert.equal(tables.funcs.get(1).luaModule, 'AssistantFriendship');
  assert.equal(tables.funcs.get(1).needCustomized, false);
  assert.equal(tables.funcs.get(2).dayCountLimit, 1);
  assert.equal(tables.funcs.get(26).luaModule, 'AssistantMission');
  assert.equal(tables.funcs.get(26).needCustomized, true);
});

test('88901 saves Rabbit Assistant settings, persists across reopen, and rejects unknown tid', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-assistant-set-func-'));
  let now = BASE_MS;
  let instance = game(directory, { now: () => now });
  let reopened;
  t.after(async () => {
    await reopened?.close();
    if (instance) await instance.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const { request } = await connect(t, instance);

  // Save settings for Friendship (tid=1), Campsite (tid=11), and Mission (tid=26 with extra bytes)
  const missionExtra = codec.pack('pb_assistant_set_mission', { fail_retry: true, auto_add_energy: true });
  const reqPayload = codec.pack('pb_assistant_setting_req', {
    setting_list: [
      { tid: 1, is_off: false, setting_extra: Buffer.alloc(0) },
      { tid: 11, is_off: true, setting_extra: Buffer.alloc(0) },
      { tid: 26, is_off: false, setting_extra: missionExtra }
    ]
  });
  const reply = await request(ASSISTANT_COMMANDS.SET_FUNC, reqPayload);
  assert.equal(reply.err, undefined, '88901 must succeed without CONFIG_ERROR');
  const back = codec.unpack('pb_assistant_setting_back', Buffer.from(reply.data, 'base64'));
  assert.equal(back.func_list.length, 3);
  const row11 = back.func_list.find(row => row.tid === 11);
  assert.equal(row11.is_off, true);
  const row26 = back.func_list.find(row => row.tid === 26);
  const decodedExtra = codec.unpack('pb_assistant_set_mission', Buffer.from(row26.setting_extra, 'base64'));
  assert.equal(decodedExtra.fail_retry, true);
  assert.equal(decodedExtra.auto_add_energy, true);

  // Unknown tid must be rejected with code 1 without corrupting saved state
  const badReply = await request(ASSISTANT_COMMANDS.SET_FUNC, codec.pack('pb_assistant_setting_req', {
    setting_list: [{ tid: 999999, is_off: false, setting_extra: Buffer.alloc(0) }]
  }));
  assert.equal(badReply.err.err, 1);

  // Reopen database and verify module 151 in 909103 login payload
  await instance.close();
  instance = undefined;
  reopened = game(directory, { now: () => now });
  const { loginDecoded } = await connect(t, reopened);
  const mod151 = findLoginModule(loginDecoded, ASSISTANT_MODULE_ID);
  assert.ok(mod151, 'login payload must include module 151');
  const slot0 = Array.isArray(mod151) ? mod151[0] : (Array.isArray(mod151.value) ? mod151.value[0] : mod151);
  const mod151Bytes = Buffer.isBuffer(slot0) ? slot0 : (slot0?.value ? Buffer.from(slot0.value) : rawBinary(slot0));
  const persisted = codec.unpack('pb_assistant_data', mod151Bytes);
  assert.equal(persisted.func_list.length, 3);
  assert.equal(persisted.func_list.find(r => r.tid === 11).is_off, true);
});

test('88903 starts trial once and 88902 tracks daily limit while customized modules fail closed', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-assistant-exec-'));
  let now = BASE_MS;
  const instance = game(directory, { now: () => now });
  t.after(async () => { await instance.close(); fs.rmSync(directory, { recursive: true, force: true }); });

  const { request } = await connect(t, instance);

  // Start trial (88903)
  const tryReply = await request(ASSISTANT_COMMANDS.START_TRY, await encodeEtf([]));
  assert.equal(tryReply.err, undefined);
  const openTime = await decodeEtf(Buffer.from(tryReply.data, 'base64'));
  assert.equal(Number(openTime), Math.floor(BASE_MS / 1000));

  // Duplicate trial start rejected
  const dupTry = await request(ASSISTANT_COMMANDS.START_TRY, await encodeEtf([]));
  assert.equal(dupTry.err.err, 1);

  // Non-customized daily-limited func (tid=2 AssistantChat, day_count_limit=1)
  const chatExec = await request(ASSISTANT_COMMANDS.DO_COMMAND, codec.pack('pb_assistant_execute_req', {
    tid: 2, ex_data: Buffer.alloc(0)
  }));
  assert.equal(chatExec.err, undefined);
  const chatBack = codec.unpack('pb_assistant_execute_back', Buffer.from(chatExec.data, 'base64'));
  assert.equal(chatBack.count_data.count, 1);

  // Second execution same game day hits daily limit 307
  const chatLimit = await request(ASSISTANT_COMMANDS.DO_COMMAND, codec.pack('pb_assistant_execute_req', {
    tid: 2, ex_data: Buffer.alloc(0)
  }));
  assert.equal(chatLimit.err.err, 307);

  // Next game day resets daily count
  now += 24 * 60 * 60 * 1000;
  const chatNextDay = await request(ASSISTANT_COMMANDS.DO_COMMAND, codec.pack('pb_assistant_execute_req', {
    tid: 2, ex_data: Buffer.alloc(0)
  }));
  assert.equal(chatNextDay.err, undefined);
  const nextDayBack = codec.unpack('pb_assistant_execute_back', Buffer.from(chatNextDay.data, 'base64'));
  assert.equal(nextDayBack.count_data.count, 1);

  // Customized server-side module (tid=26 AssistantMission) fails closed cleanly
  const customExec = await request(ASSISTANT_COMMANDS.DO_COMMAND, codec.pack('pb_assistant_execute_req', {
    tid: 26, ex_data: Buffer.alloc(0)
  }));
  assert.equal(customExec.err.err, 5);
});
