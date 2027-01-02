import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, encodeEtf, rawBinary } from '../protocol/game-codec.mjs';
import { createLocalGame } from '../local-game.mjs';
import { grantResources } from '../game/resources.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const NOW = Date.UTC(2026, 9, 26, 0, 0, 0);
const OPENED_AT = Math.floor(Date.parse('2026-10-24T05:00:00+08:00') / 1000);
const ACTOR = 100001;

function profile(level, name) {
  return JSON.stringify(codec.unpack('to_client_role_info', codec.pack('to_client_role_info', {
    level, nick_name: Buffer.from(name, 'utf8')
  })));
}

test('guild society and community commands dispatch over the temporary handshake', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-guild-gateway-'));
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    seedInitialGuild: true,
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: OPENED_AT,
    now: () => NOW
  });
  let socket;
  t.after(async () => { socket?.destroy(); await game.close(); fs.rmSync(directory, { recursive: true, force: true }); });

  game.store.inspect(db => db.prepare('INSERT INTO roles VALUES (?,?,?,?,?)')
    .run(100002, 1, 1700000000, profile(12, 'Peer Two'), JSON.stringify({})));
  game.store.inspect(db => db.prepare('INSERT INTO guild_directory (guild_id,name,badge,level,active,audit_type,level_limit,power_limit,leader_role_id,member_count,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(900002, 'Rival', 1, 2, 7, 1, 1, 0, 200002, 4, '2026-01-01', '2026-01-01'));

  const address = await game.listen(0);
  socket = net.connect(address.port, '127.0.0.1');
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
  const send = payload => socket.write(encodeGameFrame(payload));
  await once(socket, 'connect');
  send(Buffer.from('verify'));
  const challenge = parseServerChallenge(await next()), key = 'ClientKey1234567';
  send(Buffer.concat([
    Buffer.from(key),
    localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
    challenge.rawFlags,
    Buffer.from('1.55.090365')
  ]));
  const request = async (type, seq, data) => {
    send(codec.pack('pb_c2s', { type, seq, data }));
    return codec.unpack('pb_s2c', await next());
  };
  const etfRequest = async (type, seq, value) => request(type, seq, await encodeEtf(value));
  const pbRequest = async (type, seq, schema, value) => request(type, seq, codec.pack(schema, value));
  const payloadOf = reply => Buffer.from(reply.data ?? '', 'base64');

  const login = await request(909103, 1, codec.pack('login', {
    server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: ''
  }));
  assert.equal(login.err, undefined);
  const decodedLogin = await decodeEtf(Buffer.from(login.data, 'base64'));
  assert.ok(decodedLogin[2].value.length > 0);

  const search = await etfRequest(21012, 2, ['name', 'Riv']);
  assert.equal(search.err, undefined);
  assert.deepEqual(codec.unpack('pb_res_recommends', payloadOf(search)).guild_infos.map(row => row.name), ['Rival']);

  // The captured login already seeds the actor as president of guild 900001.
  const contributed = await etfRequest(21016, 3, []);
  assert.equal(contributed.err, undefined);
  const snapshot = codec.unpack('pb_res_guild_info', payloadOf(contributed));
  assert.equal(snapshot.guild.name, 'Local Covenant');
  assert.ok(snapshot.contribute_info.count_info.count_list[0] >= 1);

  const renamed = await pbRequest(21021, 4, 'pb_guild_rename_req', { name: 'Renamed' });
  assert.equal(renamed.err, undefined);
  assert.equal(codec.unpack('pb_guild_rename_back', payloadOf(renamed)).name, 'Renamed');
  const stored = codec.unpack('pb_res_guild_login', rawBinary(new Map(game.store.state().modules.value).get(24)));
  assert.equal(stored.guild.name, 'Renamed');

  const logs = await etfRequest(21019, 5, []);
  assert.equal(logs.err, undefined);
  assert.ok(codec.unpack('pb_guild_log_data', Buffer.from(payloadOf(logs)).subarray(6)).log_list.length >= 1);

  const active = await etfRequest(85502, 6, []);
  assert.equal(active.err, undefined);
  assert.ok(Number(codec.unpack('pb_guild_active_info', payloadOf(active)).active_refresh_day) >= 1);

  const guildData = await pbRequest(171, 7, 'pb_function_cache_req', {
    type: 1, item_list: ['900001', '900002', '999999'].map(id => ({ id, block_id_list: [1] }))
  });
  assert.equal(guildData.err, undefined);
  const items = codec.unpack('pb_function_cache_back', payloadOf(guildData)).item_list;
  assert.deepEqual(items.map(row => row.id), ['900001', '900002', '999999']);
  const names = items.slice(0, 2).map(row => codec.unpack('pb_guild_data_base',
    Buffer.from(row.block_list[0].block_bin, 'base64')).name);
  assert.deepEqual(names, ['Renamed', 'Rival']);
  assert.deepEqual(items[2].block_list, []);
  const duplicate = await pbRequest(21001, 8, 'pb_req_create_guild', { name: 'New' });
  assert.equal(duplicate.err.err, 310);

  const supported = await etfRequest(46001, 9, [1, 100002]);
  assert.equal(supported.err, undefined);
  assert.equal(String(codec.unpack('support_to_client', payloadOf(supported)).info.support_list[0].support[0].role_id), '100002');

  const fetchJoin = await etfRequest(83108, 10, []);
  assert.equal(fetchJoin.err, undefined);
});

test('guildless login hydrates module 24 sundry and 21001 creates a guild over temporary TCP', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-guild-create-tcp-'));
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    seedInitialGuild: false,
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: OPENED_AT,
    now: () => NOW
  });
  let socket;
  t.after(async () => { socket?.destroy(); await game.close(); fs.rmSync(directory, { recursive: true, force: true }); });

  const tables = readGameTables();
  game.store.transaction(model => {
    const existing = Number(model.resources.get('101500')?.num ?? 0);
    if (2000 > existing) grantResources(model, [[101500, 2000 - existing]], tables, { codec });
  });

  const address = await game.listen(0);
  socket = net.connect(address.port, '127.0.0.1');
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
  const send = payload => socket.write(encodeGameFrame(payload));
  await once(socket, 'connect');
  send(Buffer.from('verify'));
  const challenge = parseServerChallenge(await next()), key = 'ClientKey1234567';
  send(Buffer.concat([
    Buffer.from(key),
    localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
    challenge.rawFlags,
    Buffer.from('1.55.090365')
  ]));
  const request = async (type, seq, data) => {
    send(codec.pack('pb_c2s', { type, seq, data }));
    return codec.unpack('pb_s2c', await next());
  };

  const login = await request(909103, 1, codec.pack('login', {
    server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: ''
  }));
  assert.equal(login.err, undefined);
  const decodedLogin = await decodeEtf(Buffer.from(login.data, 'base64'));
  const mod24Entry = decodedLogin[2].value.find(([id]) => Number(id) === 24);
  assert.ok(mod24Entry, 'login must include module 24');
  const mod24Bytes = Buffer.from(mod24Entry[1]?.value ?? mod24Entry[1]);
  assert.ok(mod24Bytes.length > 0, 'module 24 must be non-empty when guildless');
  const guildLogin = codec.unpack('pb_res_guild_login', mod24Bytes);
  assert.equal(Number(guildLogin.guildId ?? 0), 0);
  const sundry = codec.unpack('pb_guild_sundry_role', Buffer.from(guildLogin.sundry, 'base64'));
  assert.ok(Number(sundry.day_refresh_stamp ?? 0) > 0);
  assert.equal(Number(sundry.can_create_stamp ?? 0), 0);

  const created = await request(21001, 2, codec.pack('pb_req_create_guild', {
    name: '星辰社', badge: 2, notice: '欢迎加入'
  }));
  assert.equal(created.err, undefined);
  const back = codec.unpack('pb_guild_create_back', Buffer.from(created.data, 'base64'));
  assert.equal(back.guild.name, '星辰社');
  assert.equal(Number(back.guild.badge), 2);
  assert.equal(back.res.changes.find(c => String(c.tid) === '101500')?.diff_num, '-800');
  assert.equal(back.res.changes.find(c => String(c.tid) === '101500')?.new_num, '1200');
  assert.ok(Number(back.sundry?.day_refresh_stamp ?? 0) > 0);
  const funcDataBytes = Buffer.from(back.func_data ?? '', 'base64');
  assert.ok(funcDataBytes.length > 0, '21001 create must include ETF func_data for guild sub-managers');
  const decodedFunc = (await decodeEtf(funcDataBytes)).value;
  assert.ok(decodedFunc.length >= 13);
  const expedition = codec.unpack('pb_guild_expedition_login', decodedFunc[12].value);
  assert.equal(expedition.server_info.round_list.length, 11);
  assert.ok(codec.unpack('pb_client_red_envelope_login', Buffer.from(decodedFunc[0].value)).info);
  assert.ok(Buffer.isBuffer(decodedFunc[7].value));
  assert.ok(codec.unpack('pb_guild_racing_login', decodedFunc[7].value));
  const activeEntry = codec.unpack('pb_role_guild_active', Buffer.from(decodedFunc[1].value[0].value));
  assert.ok(Number(activeEntry.active_refresh_day) > 0);
  const exploreEntry = codec.unpack('pb_guild_explore_login', Buffer.from(decodedFunc[3].value));
  assert.ok(Buffer.from(exploreEntry.explore_person_bin, 'base64').length > 0);
  const voteEntry = codec.unpack('pb_guild_vote_list', Buffer.from(decodedFunc[10].value[0].value));
  assert.deepEqual(voteEntry.vote_list ?? [], []);
});
