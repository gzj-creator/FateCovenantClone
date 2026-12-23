import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { createCipheriv } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { openFeatureIds } from '../game/feature-service.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';
import { createGameCodec, decodeEtf, rawBinary } from '../protocol/game-codec.mjs';
import { createProtobufJsCodec } from '../server-list-codec.mjs';
import { encodeServerListRequest } from '../server-list.mjs';
import { signQuickSdk } from '../quick-sdk.mjs';

const sourceRoot = fileURLToPath(new URL('..', import.meta.url));

function copyServer(target) {
  const sourceDependencies = path.join(sourceRoot, 'node_modules');
  const skipped = new Set([
    sourceDependencies,
    path.join(sourceRoot, 'runtime.local-only.data')
  ]);
  fs.cpSync(sourceRoot, target, {
    recursive: true,
    filter(source) {
      const name = path.basename(source);
      return !skipped.has(source)
        && !/\.sqlite(?:-shm|-wal)?$/i.test(name)
        && !/\.local-only\./i.test(name);
    }
  });
  fs.symlinkSync(sourceDependencies, path.join(target, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
}

async function waitForReady(file, child, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Deployment server exited with code ${child.exitCode}`);
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Deployment server did not write its ready status');
}

async function loginThroughGateway(codec, port, identity) {
  const socket = net.createConnection({ host: '127.0.0.1', port, timeout: 10000 });
  socket.once('timeout', () => socket.destroy(new Error('Game gateway login timed out')));
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 });
  const send = payload => socket.write(encodeGameFrame(payload));
  let challenge;
  try {
    send(Buffer.from('verify'));
    for await (const chunk of socket) {
      for (const frame of decoder.push(chunk)) {
        if (!challenge) {
          challenge = parseServerChallenge(frame);
          const key = 'CovenantKey12345';
          send(Buffer.concat([Buffer.from(key),
            localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
            challenge.rawFlags, Buffer.from('1.55.090365')]));
          const login = codec.pack('login', {
            server_id: 3, channel_uid: identity.uid, verify_code: identity.user_token, channel_extra: ''
          });
          send(codec.pack('pb_c2s', { type: 909103, seq: 1, data: login }));
          continue;
        }
        const response = codec.unpack('pb_s2c', frame);
        assert.equal(response.seq, 1);
        assert.equal(response.err, undefined);
        const login = await decodeEtf(Buffer.from(response.data, 'base64'));
        assert.equal(login[0], 1);
        const modules = new Map(login[2].value);
        const features = codec.unpack('res_fun_open_login', Buffer.from(modules.get(3).value));
        return { roleId: Number(modules.get(1)[1]), features: openFeatureIds(features) };
      }
    }
    assert.fail('Game gateway closed before returning the login response');
  } finally {
    socket.destroy();
  }
}

test('a clean personal-server copy boots and admits the first public account without the repository analysis tree', { timeout: 60000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-self-contained-'));
  const serverCopy = path.join(directory, 'personal-server');
  const dataDirectory = path.join(directory, 'runtime');
  let child;
  t.after(async () => {
    if (child && child.exitCode === null) child.kill('SIGTERM');
    fs.rmSync(directory, { recursive: true, force: true });
  });

  copyServer(serverCopy);
  const stderr = [];
  child = spawn(process.execPath, [path.join(serverCopy, 'local-server.mjs'), '--public'], {
    cwd: directory,
    env: {
      ...process.env,
      FC_LOCAL_DATA: dataDirectory,
      FC_ACTIVITY_CALENDAR_CONFIG: path.join(serverCopy, 'config', 'activity-calendar-realm-3.json'),
      FC_SDK_PORT: '0',
      FC_SERVER_LIST_PORT: '0',
      FC_STARTUP_PORT: '0',
      FC_GAME_PORT: '0',
      FC_ADMIN_PORT: '0'
    },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => stderr.push(chunk));

  const status = await waitForReady(path.join(dataDirectory, 'server.local-only.json'), child);
  assert.deepEqual(Object.keys(status.boundPorts).sort(), ['admin', 'game', 'list', 'sdk', 'startup']);
  assert.equal(status.activeServerId, 3);
  assert.equal(status.launchProfileId, 'public-realm-3-20261112');
  assert.equal(status.activityWindowAnchor, 1792789200);
  assert.equal(status.ports.length, 5);
  assert.ok(status.ports.every(port => Number.isInteger(port) && port > 0 && port <= 65535));
  assert.equal(status.serverOpenedAt, 1794477600);
  assert.deepEqual(status.servers, [
    { id: 3, name: '命运三服', extranetIp: '140.143.142.251:19090', releaseTime: 1794477600 }
  ]);
  assert.deepEqual(status.listenHosts, { sdk: '0.0.0.0', list: '0.0.0.0', startup: '0.0.0.0', game: '0.0.0.0', admin: '127.0.0.1' });
  assert.ok(fs.existsSync(path.join(dataDirectory, 'game.local-only.sqlite')));
  assert.ok(fs.existsSync(path.join(dataDirectory, 'admin-key.local-only.txt')));
  const packagedSqlite = [];
  for (const entry of fs.readdirSync(serverCopy, { recursive: true })) {
    if (/\.sqlite(?:-shm|-wal)?$/i.test(entry)) packagedSqlite.push(entry);
  }
  assert.deepEqual(packagedSqlite, []);

  const signingKey = JSON.parse(fs.readFileSync(path.join(serverCopy, 'config', 'server-list-signing-key.json'), 'utf8')).key;
  const form = encodeServerListRequest('channel_login_servers', { channel_id: 'local-channel', channel_uid: 'local-account', device_label: 'local-device' }, signingKey);
  const listResponse = await fetch(`http://127.0.0.1:${status.boundPorts.list}/server_list`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: form.toString(),
    signal: AbortSignal.timeout(5000)
  });
  assert.equal(listResponse.status, 200);
  const decoded = createProtobufJsCodec().decode('pb_login_servers', Buffer.from(await listResponse.arrayBuffer()));
  assert.deepEqual(decoded.servers.map(server => [server.id, server.name, server.extranet_ip]), [
    [3, '命运三服', '140.143.142.251:19090']
  ]);
  const realmThreeForm = encodeServerListRequest('login_server', { server_id: 3 }, signingKey);
  const realmThreeResponse = await fetch(`http://127.0.0.1:${status.boundPorts.list}/server_list`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: realmThreeForm.toString(),
    signal: AbortSignal.timeout(5000)
  });
  assert.equal(realmThreeResponse.status, 200);
  const realmThree = createProtobufJsCodec().decode('pb_login_server', Buffer.from(await realmThreeResponse.arrayBuffer()));
  assert.equal(realmThree.id, 3);
  assert.equal(realmThree.extranet_ip, '140.143.142.251:19090');

  const quickSdkKey = 'fclocal1';
  const cipher = createCipheriv('des-ede3', Buffer.concat([Buffer.from(quickSdkKey), Buffer.from(quickSdkKey), Buffer.from(quickSdkKey)]), null);
  const carrier = Buffer.concat([
    cipher.update(JSON.stringify({ uid: '9768a7c5ad00', token: '97170cea8a25' }), 'utf8'),
    cipher.final()
  ]).toString('base64');
  const quickFields = new Map([['product_code', 'fc-local'], ['json_data', carrier]]);
  const quickResponse = await fetch(`http://127.0.0.1:${status.boundPorts.sdk}/v2/users/checkLogin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: new URLSearchParams([...quickFields, ['sign', signQuickSdk(quickFields, quickSdkKey)]]).toString(),
    signal: AbortSignal.timeout(5000)
  });
  assert.equal(quickResponse.status, 200);
  const quickLogin = await quickResponse.json();
  assert.equal(quickLogin.result, true);
  assert.equal(quickLogin.data.uid, 'local-1');
  assert.match(quickLogin.data.user_token, /^[0-9a-f]{64}$/);

  const inspect = sql => {
    const database = new DatabaseSync(path.join(dataDirectory, 'game.local-only.sqlite'), { readOnly: true });
    try { return database.prepare(sql).get(); } finally { database.close(); }
  };
  const roleCount = () => inspect('SELECT COUNT(*) AS count FROM roles').count;
  const codec = createGameCodec();
  const login = () => loginThroughGateway(codec, status.boundPorts.game, quickLogin.data);
  assert.equal(roleCount(), 0);
  const firstRoleId = 100003; // Uid.Compose(1, 3)
  assert.equal((await login()).roleId, firstRoleId);
  assert.equal(roleCount(), 1);

  const funId = 1054;
  const adminToken = fs.readFileSync(path.join(dataDirectory, 'admin-key.local-only.txt'), 'utf8').trim();
  const setOverride = async mode => {
    const response = await fetch(`http://127.0.0.1:${status.boundPorts.admin}/api/feature/override`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ serverId: 3, funId, mode }),
      signal: AbortSignal.timeout(5000)
    });
    assert.equal(response.status, 200);
    await response.json();
  };
  await setOverride('force_open');
  const opened = await login();
  assert.equal(opened.roleId, firstRoleId);
  assert.ok(opened.features.has(funId));
  await setOverride('force_close');
  const closed = await login();
  assert.equal(closed.roleId, firstRoleId);
  assert.equal(closed.features.has(funId), false);
  assert.equal(roleCount(), 1);
  const stored = inspect(`SELECT payload_json FROM login_modules WHERE role_id=${firstRoleId} AND module_id=3`);
  const storedFeatures = codec.unpack('res_fun_open_login', rawBinary(JSON.parse(stored.payload_json)));
  assert.ok(openFeatureIds(storedFeatures).has(funId));

  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  const stopTimeout = new Promise((_, reject) => {
    const timer = setTimeout(() => reject(new Error('Deployment server did not stop')), 10000);
    timer.unref();
  });
  await Promise.race([exited, stopTimeout]);
  const unexpectedStderr = stderr
    .join('')
    .replace(/^\(node:\d+\) ExperimentalWarning: SQLite is an experimental feature and might change at any time\r?\n\(Use `node --trace-warnings \.\.\.` to show where the warning was created\)\r?\n/gm, '');
  assert.equal(unexpectedStderr, '');

  const publicEnvironment = { ...process.env };
  delete publicEnvironment.FC_LOCAL_DATA;
  publicEnvironment.FC_ACTIVITY_CALENDAR_CONFIG = path.join(serverCopy, 'config', 'activity-calendar-realm-3.json');
  const missingData = spawnSync(process.execPath, [path.join(serverCopy, 'local-server.mjs'), '--public'], {
    cwd: directory,
    env: publicEnvironment,
    encoding: 'utf8'
  });
  assert.notEqual(missingData.status, 0);
  assert.match(missingData.stderr, /FC_LOCAL_DATA is required in public mode/);

  const insideSource = spawnSync(process.execPath, [path.join(serverCopy, 'local-server.mjs'), '--public'], {
    cwd: directory,
    env: { ...process.env, FC_LOCAL_DATA: path.join(serverCopy, 'runtime'), FC_ACTIVITY_CALENDAR_CONFIG: path.join(serverCopy, 'config', 'activity-calendar-realm-3.json') },
    encoding: 'utf8'
  });
  assert.notEqual(insideSource.status, 0);
  assert.match(insideSource.stderr, /must be outside the deployed source tree/);
});
