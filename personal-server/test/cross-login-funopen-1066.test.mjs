import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createGameCodec, rawBinary } from '../protocol/game-codec.mjs';
import { openFeatureIds } from '../game/feature-service.mjs';
import { evaluateFunOpen, loadFunOpenRules } from '../game/feature-rules.mjs';
import { createLocalGame, decodeEtf } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

test('1159 checks both the tournament start day and the player level', () => {
  const unlocked = (level, serverDay) => evaluateFunOpen({ level }, loadFunOpenRules(), { serverDay }).open.has(1159);
  assert.equal(unlocked(57, 15), false);
  assert.equal(unlocked(58, 14), false);
  assert.equal(unlocked(58, 15), true);
});

test('FunOpen 1066 rule enforces lv>=38, serverDay>=4, and Tournament/Divine cross condition', () => {
  const rules = loadFunOpenRules();
  const r1066 = rules.find(r => Number(r.funId) === 1066);
  assert.equal(r1066?.status, 'ready');
  assert.deepEqual(r1066.asserts, [955132601066, 187548001066]);

  assert.equal(evaluateFunOpen({ level: 38 }, rules, { serverDay: 4 }).open.has(1066), true);
  assert.equal(evaluateFunOpen({ level: 57 }, rules, { serverDay: 9 }).open.has(1066), true);
  assert.equal(evaluateFunOpen({ level: 37 }, rules, { serverDay: 9 }).open.has(1066), false);
  assert.equal(evaluateFunOpen({ level: 57 }, rules, { serverDay: 3 }).open.has(1066), false);
  assert.equal(
    evaluateFunOpen({ level: 57 }, rules, { serverDay: 9, crossTournamentOpenDay: 0, crossDivineOrDoubleOpenTime: 0 }).open.has(1066),
    false
  );
  assert.equal(
    evaluateFunOpen({ level: 57 }, rules, { serverDay: 9, crossTournamentOpenDay: 0, crossDivineOrDoubleOpenTime: 2 }).open.has(1066),
    true
  );
});

test('TCP login 909103 populates single-server module 63 cross_infos and reconciles FunOpen 1066', async t => {
  const codec = createGameCodec();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-cross-1066-'));

  const serverOpenedAt = Math.floor(Date.parse('2026-11-28T07:54:36.000Z') / 1000);
  const nowMs = Date.parse('2026-12-06T12:00:00.000Z'); // Day 9
  const game = createLocalGame({
    databasePath: path.join(dir, 'game.sqlite'),
    statePath: path.join(dir, 'legacy.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    launchProfileId: 'cross-1066-test',
    serverId: 1,
    serverName: '命运一服',
    serverOpenedAt,
    activityWindowAnchor: serverOpenedAt - 86400,
    emptyRealm: true,
    resolveSession: () => ({ userId: 'cross-1066-user' }),
    now: () => nowMs
  });
  t.after(async () => { await game.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  const address = await game.listen(0);
  const connectAndLogin = async () => {
    const socket = net.connect(address.port, '127.0.0.1');
    t.after(() => socket.destroy());
    const decoder = new GameFrameDecoder({ maxPayloadBytes: 2 * 1024 * 1024 });
    const queue = [], waiters = [];
    socket.on('data', chunk => {
      for (const payload of decoder.push(chunk)) {
        if (waiters.length) waiters.shift()(payload);
        else queue.push(payload);
      }
    });
    const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('TCP response timeout')), 10000);
      waiters.push(payload => { clearTimeout(timer); resolve(payload); });
    });
    const send = bytes => socket.write(encodeGameFrame(bytes));
    await once(socket, 'connect');
    send(Buffer.from('verify'));
    const challenge = parseServerChallenge(await next()), key = 'ClientKey1234567';
    send(Buffer.concat([
      Buffer.from(key),
      localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
      challenge.rawFlags,
      Buffer.from('1.55.090365')
    ]));
    send(codec.pack('pb_c2s', {
      type: 909103,
      seq: 1,
      data: codec.pack('login', {
        server_id: 1,
        channel_uid: 'cross-1066-user',
        verify_code: 'test-session',
        channel_extra: ''
      })
    }));
    const rsp = codec.unpack('pb_s2c', await next());
    const login = await decodeEtf(Buffer.from(rsp.data, 'base64'));
    assert.equal(login[0], 1);
    const byMod = new Map(login[2].value.map(([id, value]) => [Number(id), value]));
    const roleId = Number(byMod.get(1)[1]);
    socket.destroy();
    return { byMod, roleId };
  };

  const modBytes = v => Buffer.isBuffer(v) ? v : v?.value ? Buffer.from(v.value) : rawBinary(v);

  // First login at lv 1: module 63 has single-server Hunter, Tournament & GuildDuel cross entries; 1066 stays closed.
  const first = await connectAndLogin();
  const mod63 = codec.unpack('pb_cross_login', modBytes(first.byMod.get(63)));
  assert.equal(mod63.cross_infos.length, 3);
  const decodedCross = mod63.cross_infos.map(bytes =>
    codec.unpack('pb_cross_to_client', Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, 'base64'))
  );
  const hunter = decodedCross.find(c => Math.floor(Number(c.cross_id) / 100000) === 1);
  const tournament = decodedCross.find(c => Math.floor(Number(c.cross_id) / 100000) === 2);
  const guildDuel = decodedCross.find(c => Math.floor(Number(c.cross_id) / 100000) === 3);
  assert.ok(hunter, 'Hunter single-server cross entry missing');
  assert.ok(tournament, 'Tournament single-server cross entry missing');
  assert.ok(guildDuel, 'GuildDuel single-server cross entry missing');
  assert.equal(Number(tournament.cross_id), 200001);
  assert.equal(tournament.servers.length, 1);
  assert.equal(Number(tournament.servers[0].server_id), 1);
  assert.equal(Number(tournament.servers[0].release_time), serverOpenedAt);

  const mod3Low = codec.unpack('res_fun_open_login', modBytes(first.byMod.get(3)));
  assert.equal(openFeatureIds(mod3Low).has(1066), false);

  // Raise role to lv 57 and relogin on Day 9: FunOpen 1066 reconciles open.
  game.store.transaction(model => {
    model.role.level = 57;
  }, first.roleId);
  const second = await connectAndLogin();
  const mod3High = codec.unpack('res_fun_open_login', modBytes(second.byMod.get(3)));
  assert.equal(openFeatureIds(mod3High).has(1066), true);
});
