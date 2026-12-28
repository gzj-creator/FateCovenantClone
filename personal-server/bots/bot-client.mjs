import net from 'node:net';
import { once } from 'node:events';
import { binary, createGameCodec, decodeEtf, encodeEtf } from '../protocol/game-codec.mjs';
import { openFeatureIds } from '../game/feature-service.mjs';

export { binary, encodeEtf };
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';
import { signSdkParameters } from '../sdk-signing.mjs';

const DEFAULT_APP_ID = 'fc-local';
const DEFAULT_APP_KEY = 'fc-local-development-key';
const DEFAULT_APP_VERSION = '1.55.090365';

function moduleBuffer(entry, slot = 0) {
  if (!entry) return null;
  const val = entry.value ?? entry;
  if (Buffer.isBuffer(val)) return val;
  if (Array.isArray(val)) {
    const item = val[slot];
    if (!item) return null;
    return Buffer.from(item.value ?? item);
  }
  if (val instanceof Uint8Array) return Buffer.from(val);
  return null;
}

export function createBotClient({
  sdkUrl,
  gameHost = '127.0.0.1',
  gamePort,
  adminUrl = null,
  adminToken = null,
  serverId = 1,
  appId = DEFAULT_APP_ID,
  appKey = DEFAULT_APP_KEY,
  appVersion = DEFAULT_APP_VERSION,
  codec = createGameCodec(),
  timeoutMs = 10000
}) {
  if (!sdkUrl) throw new TypeError('sdkUrl is required');
  if (!Number.isSafeInteger(Number(gamePort)) || Number(gamePort) <= 0) throw new TypeError('gamePort is required');

  let socket = null;
  let seqCounter = 0;
  let connected = false;
  const queue = [];
  const waiters = [];
  const pushes = [];

  async function adminFetch(pathname, body = null) {
    if (!adminUrl || !adminToken) throw new Error('Admin URL and token are required');
    const url = new URL(pathname, adminUrl);
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs)
    });
    const text = await response.text();
    let json;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    if (!response.ok) {
      const error = new Error(json?.error || `Admin HTTP ${response.status}`);
      error.status = response.status;
      error.code = json?.code;
      throw error;
    }
    return json;
  }

  async function sdkPhoneLogin(phone, verifyCode = '1234') {
    const params = { appid: appId, phone: String(phone), verifyCode: String(verifyCode) };
    const sign = signSdkParameters(params, appKey);
    const form = new URLSearchParams({ ...params, sign });
    const response = await fetch(new URL('/user/phoneLogin', sdkUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(timeoutMs)
    });
    const body = await response.json();
    if (!response.ok || Number(body?.rcode) !== 0) {
      throw new Error(`SDK phoneLogin failed (${response.status}): ${body?.rdesc ?? JSON.stringify(body)}`);
    }
    const result = body.result ?? {};
    const userId = String(result.userId ?? result.userid ?? `local-phone-${phone}`);
    const accessToken = String(result.access_token ?? result.token ?? '');
    if (!accessToken) throw new Error('SDK phoneLogin returned no access_token');
    return { userId, accessToken };
  }

  function nextFrame() {
    if (queue.length) return Promise.resolve(queue.shift());
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = waiters.indexOf(onFrame);
        if (idx >= 0) waiters.splice(idx, 1);
        reject(new Error('Gateway response timeout'));
      }, timeoutMs);
      const onFrame = data => {
        clearTimeout(timer);
        resolve(data);
      };
      waiters.push(onFrame);
    });
  }

  function sendRaw(payload) {
    if (!socket || socket.destroyed) throw new Error('BotClient socket is not connected');
    socket.write(encodeGameFrame(payload));
  }

  async function connectAndLogin({ phone, verifyCode = '1234', userId: explicitUserId = null, accessToken: explicitToken = null } = {}) {
    close();
    queue.length = 0;
    waiters.length = 0;
    pushes.length = 0;
    seqCounter = 0;
    const auth = explicitUserId && explicitToken
      ? { userId: explicitUserId, accessToken: explicitToken }
      : await sdkPhoneLogin(phone, verifyCode);

    socket = net.connect(Number(gamePort), gameHost);
    const activeSocket = socket;
    activeSocket.setNoDelay(true);
    const decoder = new GameFrameDecoder({ maxPayloadBytes: 4 * 1024 * 1024 });
    activeSocket.on('data', chunk => {
      if (socket !== activeSocket) return;
      try {
        for (const frame of decoder.push(chunk)) {
          if (waiters.length) waiters.shift()(frame);
          else queue.push(frame);
        }
      } catch {
        activeSocket.destroy();
      }
    });
    activeSocket.on('error', () => { if (socket === activeSocket) connected = false; });
    activeSocket.on('close', () => { if (socket === activeSocket) connected = false; });

    await once(activeSocket, 'connect');
    connected = true;

    // 1. Handshake
    sendRaw(Buffer.from('verify'));
    const challenge = parseServerChallenge(await nextFrame());
    const clientKey = 'ClientKey1234567';
    sendRaw(Buffer.concat([
      Buffer.from(clientKey),
      localAesBeforeFinal(challenge.clientVerify, clientKey, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
      challenge.rawFlags,
      Buffer.from(appVersion)
    ]));

    // 2. 909103 Login
    const reply = await rpc(909103, codec.pack('login', {
      server_id: Number(serverId),
      channel_uid: auth.userId,
      verify_code: auth.accessToken,
      channel_extra: ''
    }));
    if (reply.err) {
      throw new Error(`909103 login rejected with err=${reply.err}`);
    }
    const loginEtf = await decodeEtf(reply.bytes);
    const moduleEntries = loginEtf?.[2]?.value ?? [];
    const modules = new Map();
    for (const pair of moduleEntries) {
      if (Array.isArray(pair) && pair.length >= 2) {
        modules.set(Number(pair[0]), pair[1]);
      }
    }
    const parsed = parseLoginSnapshot(modules, codec);
    return { auth, modules, snapshot: parsed };
  }

  async function rpc(type, data = Buffer.alloc(0)) {
    const seq = ++seqCounter;
    sendRaw(codec.pack('pb_c2s', { type: Number(type), seq, data }));
    for (;;) {
      const response = codec.unpack('pb_s2c', await nextFrame());
      if (Number(response.seq ?? 0) === seq) {
        const bytes = Buffer.from(response.data ?? '', 'base64');
        return {
          seq,
          err: response.err ? (Number(response.err?.err ?? response.err?.code ?? response.err) || 1) : 0,
          bytes,
          raw: response
        };
      }
      pushes.push(response);
    }
  }

  async function etfRpc(type, value) {
    return rpc(type, await encodeEtf(value));
  }

  async function etfSend(type, value) {
    const seq = ++seqCounter;
    sendRaw(codec.pack('pb_c2s', { type: Number(type), seq, data: await encodeEtf(value) }));
    return { seq, err: 0, bytes: Buffer.alloc(0) };
  }

  async function pbRpc(type, schema, value) {
    return rpc(type, codec.pack(schema, value));
  }

  function drainPushes() {
    return pushes.splice(0, pushes.length);
  }

  function close() {
    connected = false;
    queue.length = 0;
    waiters.length = 0;
    pushes.length = 0;
    if (socket && !socket.destroyed) socket.destroy();
    socket = null;
  }

  return {
    codec,
    get connected() { return connected; },
    sdkPhoneLogin,
    connectAndLogin,
    rpc,
    etfRpc,
    etfSend,
    pbRpc,
    drainPushes,
    adminGet: path => adminFetch(path, null),
    adminPost: (path, body) => adminFetch(path, body),
    close
  };
}

export function parseLoginSnapshot(modules, codec) {
  const safeUnpack = (schema, buf) => {
    if (!buf || !buf.length) return null;
    try { return codec.unpack(schema, buf); } catch { return null; }
  };

  // Module 1: [version, roleId, loginTime, serverId, serverOpenedAt, serverName, ...]
  const mod1 = modules.get(1)?.value ?? modules.get(1);
  const roleIdFromMod1 = Array.isArray(mod1) ? Number(mod1[1] ?? 0) : 0;

  // Module 2: to_client_role_info
  const roleInfo = safeUnpack('to_client_role_info', moduleBuffer(modules.get(2), 0)) ?? {};
  const roleId = roleIdFromMod1 || Number(roleInfo.role_id ?? roleInfo.id ?? 0);
  const nickNameRaw = roleInfo.nick_name;
  const nickname = Buffer.isBuffer(nickNameRaw)
    ? nickNameRaw.toString('utf8')
    : (typeof nickNameRaw === 'string' ? Buffer.from(nickNameRaw, 'base64').toString('utf8') : '');

  // Module 3: FunOpen unlocked feature IDs (res_fun_open_login)
  const funOpenLogin = safeUnpack('res_fun_open_login', moduleBuffer(modules.get(3), 0));
  const openFeatures = funOpenLogin ? openFeatureIds(funOpenLogin) : new Set();

  // Module 6: resources (ETF list of groups -> list of pb_res_obj binaries)
  const resources = new Map();
  const mod6 = modules.get(6)?.value;
  if (Array.isArray(mod6)) {
    for (const group of mod6) {
      const list = group?.value ?? group;
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const buf = moduleBuffer(item);
        const obj = safeUnpack('pb_res_obj', buf);
        if (obj?.tid != null) {
          resources.set(String(obj.tid), BigInt(obj.num ?? 0));
        }
      }
    }
  }

  // Module 8: mission
  const mission = safeUnpack('pb_mission', moduleBuffer(modules.get(8), 0)) ?? {};
  const missionId = Number(mission.mission_id ?? 0);

  // Module 9: lineup
  const lineup = safeUnpack('pb_lineup_login', moduleBuffer(modules.get(9), 0)) ?? {};

  // Module 10: heroes (slot 0 is pb_hero_info { hero_list, cell_list })
  const mod10Slot0 = moduleBuffer(modules.get(10), 0);
  const heroInfo = safeUnpack('pb_hero_info', mod10Slot0) ?? {};
  const heroes = Array.isArray(heroInfo.hero_list) ? heroInfo.hero_list : [];
  const cells = Array.isArray(heroInfo.cell_list) ? heroInfo.cell_list : [];

  // Module 13: peak tower
  const peakTower = safeUnpack('pb_peak_tower_data', moduleBuffer(modules.get(13), 0)) ?? {};

  // Module 24: guild
  const guild = safeUnpack('pb_res_guild_login', moduleBuffer(modules.get(24), 0)) ?? {};
  const guildId = String(guild.guildId ?? guild.guild?.id ?? '') || null;

  // Module 50: artifacts
  const artifactInfo = safeUnpack('pb_artifact_info', moduleBuffer(modules.get(50), 0)) ?? {};
  const artifacts = Array.isArray(artifactInfo.artifact_list) ? artifactInfo.artifact_list : [];
  const artifactFetters = Array.isArray(artifactInfo.fetter_list) ? artifactInfo.fetter_list : [];

  // Module 162: mystery shop
  const mysteryShop = safeUnpack('pb_mystery_shop_login', moduleBuffer(modules.get(162), 0)) ?? null;

  // Module 164: world boss (slot 0 is pb_world_boss_server)
  const worldBoss = safeUnpack('pb_world_boss_server', moduleBuffer(modules.get(164), 0)) ?? null;

  // Module 183: ActFrame active activity IDs (pb_act_role_login)
  const actFrameLogin = safeUnpack('pb_act_role_login', moduleBuffer(modules.get(183), 0));
  const actFrameIds = (actFrameLogin?.data_list ?? [])
    .map(entry => Number(entry?.act_stage?.act_id ?? entry?.act_stage?.tid ?? 0))
    .filter(id => Number.isSafeInteger(id) && id > 0);

  // Module 530: pit lord (pb_pit_lord_sys)
  const pitLord = safeUnpack('pb_pit_lord_sys', moduleBuffer(modules.get(530), 0)) ?? null;

  return {
    roleId,
    nickname,
    level: Number(roleInfo.level ?? 1),
    power: Number(roleInfo.power ?? 0),
    roleInfo,
    openFeatures,
    resources,
    mission,
    missionId,
    lineup,
    heroes,
    cells,
    peakTowerLayer: Number(peakTower.layer ?? 0),
    guild,
    guildId: guildId && guildId !== '0' ? guildId : null,
    artifacts,
    artifactFetters,
    mysteryShop,
    worldBoss,
    actFrameIds,
    pitLord
  };
}
