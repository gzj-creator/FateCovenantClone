import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { parseActivityCalendarConfig } from '../config/activity-calendar-config.mjs';
import { loadPublicServerConfig, parsePublicServerConfig } from '../config/server-config.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';
import { createGameCodec, decodeEtf } from '../protocol/game-codec.mjs';
import { signQuickSdk } from '../quick-sdk.mjs';
import { createProtobufJsCodec } from '../server-list-codec.mjs';
import { encodeServerListRequest } from '../server-list.mjs';

const release = new URL('../', import.meta.url);
const publicConfigPath = new URL('config/public-server.json', release);
const calendarPath = new URL('config/activity-calendar.json', release);
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const portKeys = ['sdk', 'list', 'startup', 'game', 'admin'];

function allocatePorts(base, servers) {
  const listeners = execFileSync('ss', ['-Hltn'], { encoding: 'utf8' }).trim().split('\n');
  const used = new Set(listeners.map(line => Number(line.trim().split(/\s+/)[3]?.match(/:(\d+)$/)?.[1])));
  for (const server of servers) for (const port of Object.values(server.ports)) used.add(port);
  for (let slot = 0; ; slot++) {
    const ports = Object.fromEntries(portKeys.map(key => [key, base[key] + slot * (key === 'game' ? 1 : 10)]));
    const values = Object.values(ports);
    if (values.some(port => port > 65535)) throw new Error('No free group of realm ports');
    if (new Set(values).size === values.length && values.every(port => !used.has(port))) return ports;
  }
}

function prepare(stage, root, id, user, requestedIp) {
  const source = loadPublicServerConfig();
  const registry = path.join(root, 'server-list.json');
  const previous = fs.existsSync(registry) ? readJson(registry) : null;
  if (previous) parsePublicServerConfig(previous);
  const servers = previous?.servers ?? [];
  const existing = servers.find(server => server.id === id);
  const realm = path.join(root, 'realms', String(id));
  assert.equal(fs.existsSync(realm), Boolean(existing), 'Realm directory and server list disagree');
  const app = path.join(realm, 'release');
  const data = path.join(realm, 'data');

  const primary = previous?.activeServerId ?? id;
  const oldIp = previous && new URL(previous.publicSdkUrl).hostname;
  const ip = requestedIp || oldIp || new URL(source.publicSdkUrl).hostname;
  assert.equal(net.isIPv4(ip), true, 'The public address must be IPv4');
  if (oldIp) assert.equal(ip, oldIp, 'The deployment path already has a different public address');
  const ports = existing?.ports ?? allocatePorts(source.ports, servers);
  const launchAt = Math.floor(Date.now() / 1000) - 1;
  const ordinal = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'][id] ?? id;
  const entry = {
    id, name: existing?.name ?? `命运${ordinal}服`,
    roleId: id, roleName: '命运旅者',
    launchAt, launchProfileId: `public-realm-${id}-${launchAt}-${randomBytes(4).toString('hex')}`,
    extranetIp: `${ip}:${ports.game}`, ports
  };
  const shared = {
    listen: { publicHost: ip.startsWith('127.') ? ip : '0.0.0.0', adminHost: '127.0.0.1' },
    ports: previous?.ports ?? ports, publicSdkUrl: previous?.publicSdkUrl ?? `http://${ip}:${ports.sdk}`,
    activeServerId: primary,
    servers: [...servers.filter(server => server.id !== id), entry].sort((a, b) => a.id - b.id)
  };
  const config = { ...shared, ports, activeServerId: id, servers: [entry] };
  parsePublicServerConfig(shared);
  parsePublicServerConfig(config);
  const calendar = { ...readJson(calendarPath), mode: 'schedule', windowPolicy: 'absolute', serverOpenedAt: launchAt };
  parseActivityCalendarConfig(calendar);
  writeJson(publicConfigPath, config);
  writeJson(calendarPath, calendar);
  writeJson(path.join(stage, 'server-list.json'), shared);

  const env = {
    NODE_ENV: 'production', TZ: 'Asia/Shanghai', FC_LOCAL_DATA: data,
    FC_PUBLIC_SERVER_LIST_CONFIG: registry
  };
  if (primary !== id) {
    env.FC_SDK_SESSION_SOURCE = path.join(root, 'realms', String(primary), 'data', 'sdk-sessions.local-only.json');
  }
  const quote = value => JSON.stringify(value.replaceAll('%', '%%'));
  fs.writeFileSync(path.join(stage, 'realm.service'), [
    '[Unit]', `Description=Fate Covenant Realm ${id}`,
    'After=network-online.target', 'Wants=network-online.target',
    '', '[Service]', 'Type=simple', `User=${user}`,
    `WorkingDirectory=${app.replaceAll('%', '%%')}`,
    ...Object.entries(env).map(([key, value]) => `Environment=${quote(`${key}=${value}`)}`),
    `ExecStart=:${quote(process.execPath)} ${quote(path.join(app, 'local-server.mjs'))} --public`,
    'Restart=on-failure', 'RestartSec=3s', 'TimeoutStopSec=20s',
    'UMask=0077', 'NoNewPrivileges=true', 'ProtectSystem=strict', 'ProtectHome=read-only',
    'PrivateDevices=true', 'CapabilityBoundingSet=', `ReadWritePaths=${quote(data)}`,
    '', '[Install]', 'WantedBy=multi-user.target', ''
  ].join('\n'));
}

async function waitForStatus(directory, pid, config) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    try {
      const status = readJson(path.join(directory, 'server.local-only.json'));
      if (status.pid === pid) {
        assert.equal(status.activeServerId, config.activeServerId);
        assert.equal(status.launchProfileId, config.activeServer.launchProfileId);
        assert.equal(status.serverOpenedAt, config.activeServer.launchAt);
        assert.equal(status.listenHosts.admin, '127.0.0.1');
        return status;
      }
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
    try { process.kill(pid, 0); }
    catch (error) { if (error.code !== 'EPERM') throw error; }
    await delay(200);
  }
  throw new Error('Realm startup timed out');
}

function inspectDatabase(directory, expectedPlayers) {
  const db = new DatabaseSync(path.join(directory, 'game.local-only.sqlite'), { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    assert.equal(db.prepare("SELECT source FROM migrations WHERE name = 'empty-realm-v1'").get()?.source, 'no-player-rows');
    if (expectedPlayers !== undefined) {
      for (const table of ['roles', 'accounts']) {
        assert.equal(db.prepare(`SELECT count(*) AS count FROM ${table}`).get().count, expectedPlayers, table);
      }
    }
  } finally { db.close(); }
}

async function verifyHttp(ports, config, sharedConfig) {
  const get = (port, route, options) => fetch(`http://127.0.0.1:${port}${route}`, {
    signal: AbortSignal.timeout(5000), ...options
  });
  const responses = await Promise.all([
    get(ports.sdk, '/fc-local-1088.html'),
    get(ports.startup, '/update/res/version_adr.txt'),
    get(ports.admin, '/')
  ]);
  for (const response of responses) assert.equal(response.status, 200, response.url);
  const sdkUrls = await responses[0].text();
  assert.ok(sdkUrls.includes(config.publicSdkUrl), 'SDK advertised address mismatch');
  await Promise.all(responses.slice(1).map(response => response.arrayBuffer()));

  const method = 'channel_login_servers';
  const signKey = readJson(new URL('config/server-list-signing-key.json', release)).key;
  const body = encodeServerListRequest(method, { channel_id: 'deploy', channel_uid: 'deploy', device_label: 'deploy' }, signKey);
  const response = await get(ports.list, '/server_list', { method: 'POST', body });
  assert.equal(response.status, 200);
  const list = createProtobufJsCodec().decode('pb_login_servers', Buffer.from(await response.arrayBuffer()));
  assert.deepEqual(list.servers.map(item => [item.id, item.extranet_ip, item.release_time]),
    sharedConfig.servers.map(item => [item.id, item.extranetIp, item.launchAt]));
}

async function quickLogin(port) {
  const userId = randomBytes(6).toString('hex');
  const key = 'fclocal1';
  const cipher = createCipheriv('des-ede3', Buffer.from(key.repeat(3)), null);
  const payload = Buffer.concat([cipher.update(JSON.stringify({ uid: userId, token: randomBytes(6).toString('hex') })), cipher.final()]);
  const fields = new Map([['product_code', 'fc-local'], ['json_data', payload.toString('base64')]]);
  const response = await fetch(`http://127.0.0.1:${port}/v2/users/checkLogin`, {
    method: 'POST', body: new URLSearchParams([...fields, ['sign', signQuickSdk(fields, key)]]),
    signal: AbortSignal.timeout(5000)
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.result, true, 'QuickSDK login failed');
  assert.equal(result.data.uid, 'local-quick-' + createHash('sha256').update(userId).digest('hex'));
  return result.data;
}

async function loginGateway(port, config, identity, codec) {
  const socket = net.connect({ host: '127.0.0.1', port, timeout: 10000 });
  socket.once('timeout', () => socket.destroy(new Error('909103 timed out')));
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
            server_id: config.activeServerId, channel_uid: identity.uid, verify_code: identity.user_token, channel_extra: ''
          });
          send(codec.pack('pb_c2s', { type: 909103, seq: 1, data: login }));
          continue;
        }
        const response = codec.unpack('pb_s2c', frame);
        assert.equal(response.seq, 1);
        assert.equal(response.err, undefined, '909103 returned an error');
        const login = await decodeEtf(Buffer.from(response.data, 'base64'));
        assert.equal(login[0], 1);
        const modules = new Map(login[2].value);
        const role = modules.get(1);
        assert.equal(Number(role[1]), 1, 'First role must have ID 1');
        assert.equal(Number(role[3]), config.activeServerId);
        assert.equal(Number(role[4]), config.activeServer.launchAt);
        assert.ok(modules.size >= 100 && [3, 9, 10, 92].every(id => modules.has(id)));
        codec.unpack('res_fun_open_login', Buffer.from(modules.get(3).value));
        return modules.size;
      }
    }
    throw new Error('Gateway closed before returning 909103');
  } finally { socket.destroy(); }
}

async function smoke(stage) {
  const original = fs.readFileSync(publicConfigPath);
  const config = loadPublicServerConfig();
  const local = JSON.parse(original);
  local.listen.publicHost = '127.0.0.1';
  writeJson(publicConfigPath, local);
  const directory = path.join(stage, 'smoke');
  const listPath = path.join(stage, 'server-list.json');
  const child = spawn(process.execPath, ['local-server.mjs', '--public'], {
    cwd: release, stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      NODE_ENV: 'production', TZ: 'Asia/Shanghai', FC_LOCAL_DATA: directory, FC_PUBLIC_SERVER_LIST_CONFIG: listPath,
      FC_SDK_PORT: '0', FC_SERVER_LIST_PORT: '0', FC_STARTUP_PORT: '0', FC_GAME_PORT: '0', FC_ADMIN_PORT: '0'
    }
  });
  const exited = new Promise(resolve => {
    child.once('exit', resolve);
    child.once('error', resolve);
  });
  try {
    if (!child.pid) throw new Error('Unable to launch smoke server');
    const { boundPorts } = await waitForStatus(directory, child.pid, config);
    await verifyHttp(boundPorts, config, loadPublicServerConfig(listPath));
    inspectDatabase(directory, 0);
    const identity = await quickLogin(boundPorts.sdk);
    const codec = createGameCodec();
    const first = await loginGateway(boundPorts.game, config, identity, codec);
    assert.equal(await loginGateway(boundPorts.game, config, identity, codec), first);
    inspectDatabase(directory, 1);
    console.log(`[deploy] 909103 first login and re-login passed (${first} modules, role 1)`);
  } finally {
    const kill = setTimeout(() => child.kill('SIGKILL'), 5000);
    child.kill('SIGTERM');
    await exited;
    clearTimeout(kill);
    fs.writeFileSync(publicConfigPath, original);
  }
}

async function ready(directory, pid) {
  const config = loadPublicServerConfig();
  const status = await waitForStatus(directory, pid, config);
  assert.deepEqual(status.boundPorts, config.ports);
  const host = config.listen.publicHost === '0.0.0.0' ? '127.0.0.1' : config.listen.publicHost;
  const socket = net.connect({ host, port: status.boundPorts.game, timeout: 3000 });
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('error', reject);
    socket.once('timeout', () => reject(new Error('Game port did not accept a connection')));
  }).finally(() => socket.destroy());
  inspectDatabase(directory);
}

const [command, ...args] = process.argv.slice(2);
if (command === 'prepare') prepare(args[0], args[1], Number(args[2]), args[3], args[4]);
else if (command === 'smoke') await smoke(args[0]);
else if (command === 'ready') await ready(args[0], Number(args[1]));
else throw new Error('Expected prepare, smoke or ready');
