import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createAdminService } from '../admin/server.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';
import { createGameCodec, decodeEtf } from '../protocol/game-codec.mjs';
import { createSdkService } from '../sdk-service.mjs';
import { createServerListService } from '../server-list.mjs';
import { createProtobufJsCodec } from '../server-list-codec.mjs';
import { createStartupService } from '../startup-service.mjs';

if (!process.env.FC_INTERFACE_TIMINGS_DIR || process.env.FC_INTERFACE_TIMINGS_MODE !== 'probe') {
  throw new Error('Set FC_INTERFACE_TIMINGS_DIR and FC_INTERFACE_TIMINGS_MODE=probe');
}

const requests = JSON.parse(fs.readFileSync(new URL('../config/command-catalog.json', import.meta.url))).commands;
const codec = createGameCodec();
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-interface-ingress-'));
const serverOpenedAt = 1795852476;
const now = () => Date.parse('2026-11-30T12:00:00Z');
const login = codec.pack('login', {
  server_id: 1, channel_uid: 'perf-fixture', verify_code: 'perf-session', channel_extra: ''
});
const game = createLocalGame({
  databasePath: path.join(directory, 'game.sqlite'),
  capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
  verifySession: (uid, code) => uid === 'perf-fixture' && code === 'perf-session',
  serverOpenedAt, now, localWallet: true, missionFightPlayback: true
});

function nextSample(type, seq) {
  const response = channel('fate-covenant.gateway.response');
  return new Promise((resolve, reject) => {
    const finish = sample => {
      if (sample.type !== type || sample.seq !== seq) return;
      clearTimeout(timer);
      response.unsubscribe(finish);
      resolve(sample);
    };
    const timer = setTimeout(() => {
      response.unsubscribe(finish);
      reject(new Error('No gateway timing for command ' + type));
    }, 10000);
    response.subscribe(finish);
  });
}

async function connect(port, seq) {
  const socket = net.connect(port, '127.0.0.1');
  socket.setNoDelay(true);
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 });
  const send = payload => socket.write(encodeGameFrame(payload));
  socket.on('error', () => socket.destroy());
  try {
    await once(socket, 'connect');
    const waitForFrame = () => new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        socket.off('data', receive);
        reject(new Error('Handshake or login response timed out'));
      }, 10000);
      function receive(chunk) {
        const [frame] = decoder.push(chunk);
        if (frame === undefined) return;
        clearTimeout(timeout);
        socket.off('data', receive);
        resolve(frame);
      }
      socket.on('data', receive);
    });
    const challengeResponse = waitForFrame();
    send(Buffer.from('verify'));
    const challenge = parseServerChallenge(await challengeResponse);
    const key = 'ClientKey1234567';
    send(Buffer.concat([
      Buffer.from(key), localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
      challenge.rawFlags, Buffer.from('1.55.090365')
    ]));
    const loginResponse = waitForFrame();
    send(codec.pack('pb_c2s', { type: 909103, seq, data: login }));
    const response = codec.unpack('pb_s2c', await loginResponse);
    assert.equal(response.seq, seq);
    assert.equal((await decodeEtf(Buffer.from(response.data, 'base64')))[0], 1);
    socket.on('data', () => {});
    return { socket, send };
  } catch (error) {
    socket.destroy();
    throw error;
  }
}

const productCode = 'fc-perf-fixture';
const sdk = createSdkService({
  appId: productCode, appKey: 'test-app-key',
  account: { loginCode: 'perf-fixture', passwordMd5: '0'.repeat(32), userId: 'fixture', nickname: 'Fixture' },
  platform: { appId: productCode, appKey: 'test-platform-key' },
  quickSdk: { productCode, productKey: 'perfkey1' },
  localTestOtp: true
});
sdk.attachWallet(game.wallet);
const startup = createStartupService({ appVersion: '1.55.090365', assetVersion: 364110, updateManifest: Buffer.from('fixture') });
const list = createServerListService({
  signingKey: 'test-server-list-key', codec: createProtobufJsCodec(), servers: [
    { id: 1, name: 'Fixture', extranetIp: '127.0.0.1:19090', releaseTime: serverOpenedAt }
  ]
});
const admin = createAdminService({
  wallet: game.wallet, mail: game.mail, voucher: game.voucher, activityStore: game.activityStore, featureOverrides: game.featureOverrides,
  activityRuntime: game.activityRuntime, scheduler: game.scheduler, players: game.playerOperations,
  mailOperations: game.mailOperations, schedules: game.scheduleOperations, heroNumbers: game.heroNumbers,
  realm: { id: 1, name: 'Fixture' }, now
});
const services = [
  [startup, ['/update/res/version_adr.txt', '/update/res/Android/FixAll/update.txt_364110'], []],
  [list, [], ['/server_list']],
  [sdk, ['/ad/api/ip_address//', '/banner/fixture/android-banner.json', '/' + productCode + '-1088.html'], [
    '/user/login', '/user/tokenVerifySdk', '/user/phoneAccountCheck', '/sms/send', '/user/phoneLogin',
    '/user/loginReg', '/user/phoneRegist', '/v2/users/checkLogin', '/v1/order/orderpay',
    '/user/userStatus', '/pay/recharge/paytips', '/pay/recharge/order'
  ]],
  [admin, [
    '/', '/admin.js', '/gm.js', '/pending-request.js', '/numeric-format.js', '/admin.css',
    '/api/realm', '/api/players', '/api/player', '/api/audit', '/api/mail/batches', '/api/mail/deliveries',
    '/api/activity/calendar', '/api/hero-numbers', '/api/hero-numbers/hero', '/api/hero-numbers/history',
    '/api/state', '/api/vouchers', '/api/activity', '/api/feature/overrides', '/api/scheduler'
  ], [
    '/api/player/ban', '/api/player/unban', '/api/player/kick', '/api/mail/preview', '/api/mail/send',
    '/api/activity/schedule', '/api/activity/schedule/cancel', '/api/hero-numbers/preview', '/api/hero-numbers/publish',
    '/api/credit', '/api/purchase', '/api/vouchers/issue', '/api/activity/override', '/api/activity/override/revoke',
    '/api/activity/preview', '/api/activity/tick', '/api/feature/override', '/api/feature/override/revoke', '/api/scheduler/run'
  ]]
];

let client;
let seq = 0;
try {
  const { port } = await game.listen(0);
  for (let round = 0; round < 3; round++) {
    for (const { type } of requests) {
      if (type === 909103) {
        client?.socket.destroy();
        client = await connect(port, ++seq);
        continue;
      }
      if (!client || client.socket.destroyed) client = await connect(port, ++seq);
      const sample = nextSample(type, ++seq);
      client.send(codec.pack('pb_c2s', { type, seq }));
      await sample;
    }
  }
  for (const [service, reads, writes] of services) {
    const address = await service.listen(0);
    const base = 'http://127.0.0.1:' + address.port;
    for (const [method, routes] of [['GET', reads], ['POST', writes]]) {
      for (const route of routes) {
        for (let sample = 0; sample < 3; sample++) {
          const headers = service === admin ? { authorization: 'Bearer ' + admin.token } : {};
          const options = method === 'POST'
            ? { method, headers: { ...headers, 'content-type': service === admin ? 'application/json' : 'application/x-www-form-urlencoded' }, body: service === admin ? '{}' : '' }
            : { method, headers };
          const response = await fetch(base + route, { ...options, signal: AbortSignal.timeout(10000) });
          await response.arrayBuffer();
        }
      }
    }
  }
  console.log(JSON.stringify({ tcpCatalog: requests.length, rounds: 3, httpRoutes: services.reduce((n, [, gets, posts]) => n + gets.length + posts.length, 0) }));
} finally {
  client?.socket.destroy();
  await Promise.allSettled(services.map(([service]) => service.close()));
  await game.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
