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
  let roleIdRef = 0;
  const queue = [];
  const waiters = [];
  const pushes = [];
  const stats = {
    rpcCount: 0,
    okCount: 0,
    errCount: 0,
    errorsByCmd: Object.create(null)
  };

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
    roleIdRef = parsed.roleId || roleIdRef;
    return { auth, modules, snapshot: parsed };
  }

  async function rpc(type, data = Buffer.alloc(0)) {
    const cmdType = Number(type);
    const seq = ++seqCounter;
    stats.rpcCount += 1;
    sendRaw(codec.pack('pb_c2s', { type: cmdType, seq, data }));
    for (;;) {
      const response = codec.unpack('pb_s2c', await nextFrame());
      if (Number(response.seq ?? 0) === seq) {
        const bytes = Buffer.from(response.data ?? '', 'base64');
        const err = response.err ? (Number(response.err?.err ?? response.err?.code ?? response.err) || 1) : 0;
        if (err) {
          stats.errCount += 1;
          stats.errorsByCmd[cmdType] = (stats.errorsByCmd[cmdType] ?? 0) + 1;
        } else {
          stats.okCount += 1;
        }
        return {
          seq,
          err,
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
    stats,
    get roleId() { return roleIdRef; },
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
  const lineupLogin = safeUnpack('pb_lineup_login', moduleBuffer(modules.get(9)));
  const lineup = safeUnpack('pb_role_lineup', Buffer.from(lineupLogin?.pre_lineup ?? '', 'base64')) ?? {};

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

  // Module 38: active standard permits (pb_permit_login / pb_permit_data)
  const permitLogin = safeUnpack('pb_permit_login', moduleBuffer(modules.get(38), 0))
    ?? safeUnpack('pb_role_permit_info', moduleBuffer(modules.get(38), 0));
  const activePermitIds = [];
  const rawPermits = permitLogin?.permits ?? permitLogin?.permit_list ?? permitLogin?.list ?? [];
  if (Array.isArray(rawPermits)) {
    for (const entry of rawPermits) {
      const pid = Number(entry?.tid ?? entry?.permit_tid ?? entry?.id ?? 0);
      if (Number.isSafeInteger(pid) && pid > 0) activePermitIds.push(pid);
    }
  }

  // Module 50: artifacts
  const artifactInfo = safeUnpack('pb_artifact_info', moduleBuffer(modules.get(50), 0)) ?? {};
  const artifacts = Array.isArray(artifactInfo.artifact_list) ? artifactInfo.artifact_list : [];
  const artifactFetters = Array.isArray(artifactInfo.fetter_list) ? artifactInfo.fetter_list : [];

  // Module 51: first recharge
  const firstRecharge = safeUnpack('pb_first_recharge_login', moduleBuffer(modules.get(51), 0))
    ?? safeUnpack('pb_first_recharge', moduleBuffer(modules.get(51), 0))
    ?? null;

  // Module 62: permanent card
  const permanentCard = safeUnpack('pb_permanent_card', moduleBuffer(modules.get(62), 0)) ?? null;

  // Module 162: mystery shop
  const mysteryShop = safeUnpack('pb_mystery_shop_login', moduleBuffer(modules.get(162), 0)) ?? null;

  // Module 164: world boss (slot 0 is pb_world_boss_server)
  const worldBoss = safeUnpack('pb_world_boss_server', moduleBuffer(modules.get(164), 0)) ?? null;

  // Module 183: ActFrame active activity entries (pb_act_role_login)
  const actFrameLogin = safeUnpack('pb_act_role_login', moduleBuffer(modules.get(183), 0));
  const actFrameEntries = [];
  const actFrameIds = [];
  for (const entry of actFrameLogin?.data_list ?? []) {
    const stageObj = entry?.act_stage ?? {};
    const actId = Number(stageObj.act_id ?? stageObj.tid ?? 0);
    if (!Number.isSafeInteger(actId) || actId <= 0) continue;
    actFrameIds.push(actId);
    actFrameEntries.push({
      actId,
      stage: Number(stageObj.stage ?? 0),
      endTime: Number(stageObj.end_time ?? stageObj.stage_end_time ?? 0)
    });
  }

  // Module 530: pit lord (pb_pit_lord_sys)
  const pitLord = safeUnpack('pb_pit_lord_sys', moduleBuffer(modules.get(530), 0)) ?? null;

  // Module 532: diamond fund (pb_diamond_fund_data)
  const diamondFund = safeUnpack('pb_diamond_fund_data', moduleBuffer(modules.get(532), 0)) ?? null;

  // Module 547: linear first recharge (pb_line_first_recharge)
  const lineFirstRecharge = safeUnpack('pb_line_first_recharge', moduleBuffer(modules.get(547), 0)) ?? null;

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
    equips: safeUnpack('pb_role_equip', moduleBuffer(modules.get(12)))?.equips ?? [],
    monthlyCards: safeUnpack('pb_monthly_card_info', moduleBuffer(modules.get(20)))?.card_list ?? [],
    intelligence: safeUnpack('pb_intelli_info', moduleBuffer(modules.get(27)))?.intelli_list ?? [],
    linearTasks: safeUnpack('pb_linear_task_data', moduleBuffer(modules.get(90)))?.task_list ?? [],
    destiny: safeUnpack('pb_destiny_data', moduleBuffer(modules.get(107))),
    cabins: safeUnpack('pb_campsite_data', moduleBuffer(modules.get(114)))?.groups_data ?? [],
    tactics: safeUnpack('pb_tactics_master', moduleBuffer(modules.get(125)))?.info_list ?? [],
    elite: safeUnpack('pb_elite_mission', moduleBuffer(modules.get(140))) ?? {},
    linearLevels: safeUnpack('pb_linear_level_role', moduleBuffer(modules.get(535)))?.linear_levels ?? [],
    heroes,
    cells,
    peakTowerLayer: Number(peakTower.layer ?? 0),
    guild,
    guildId: guildId && guildId !== '0' ? guildId : null,
    activePermitIds,
    artifacts,
    artifactFetters,
    firstRecharge,
    permanentCard,
    mysteryShop,
    worldBoss,
    actFrameIds,
    actFrameEntries,
    pitLord,
    diamondFund,
    lineFirstRecharge
  };
}
