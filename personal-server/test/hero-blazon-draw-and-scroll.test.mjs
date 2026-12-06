import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, encodeEtf, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { createSeed } from './helpers/game-fixture.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readHeroBlazonTables } from '../config/hero-blazon-tables.mjs';
import { createDrawActivityService } from '../game/draw-activity-service.mjs';
import { createHeroBlazonService } from '../game/hero-blazon-service.mjs';
import { grantResources } from '../game/resources.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const gameTables = readGameTables();
const blazonTables = readHeroBlazonTables();
const FIXED_SECONDS = 1_796_554_454;
const FIXED_NOW = FIXED_SECONDS * 1000;

function readModule(store, moduleId, schema) {
  const mod = new Map(store.read().state.modules.value).get(moduleId);
  if (!mod) return null;
  const bytes = rawBinary(mod);
  return bytes.length ? codec.unpack(schema, bytes) : null;
}

function setupDraw(t, { random = () => 0.99, now = () => FIXED_NOW } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-blazon-draw-'));
  const databasePath = path.join(directory, 'game.sqlite');
  const seed = options => createSeed(codec, { ...options, createdAt: FIXED_SECONDS, roleName: 'Blazon Scroll Test' });
  let store = createGameStore({ databasePath, seed, codec, now });
  const drawService = createDrawActivityService({ store, codec, tables: gameTables, now, random });
  const blazonService = createHeroBlazonService({ store, codec, tables: blazonTables });
  t.after(() => {
    try { store.close(); } catch {}
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return {
    get store() { return store; },
    drawService,
    blazonService,
    grant(awards) {
      store.transaction(model => grantResources(model, awards, gameTables, { codec }));
    },
    reopen(nextNow = now) {
      store.close();
      store = createGameStore({ databasePath, seed, codec, now: nextNow });
      return {
        drawService: createDrawActivityService({ store, codec, tables: gameTables, now: nextNow, random }),
        blazonService: createHeroBlazonService({ store, codec, tables: blazonTables })
      };
    }
  };
}

test('92201 draws Star Soul items using HelpTable 11711-11714 pools, enforces positive_guarantee, and persists module 525', t => {
  const env = setupDraw(t, { random: () => 0.999 }); // always picks last (blue quality 30) unless guaranteed orange
  env.grant([[395002, 10], [397002, 10], [398002, 10]]);

  // Exact live failure payload: EAEIAw== -> 0x10 0x01 0x08 0x03 -> draw_type=3 (Gold), times=1
  const liveBytes = Buffer.from('EAEIAw==', 'base64');
  const first = env.drawService.execute(92201, { bytes: liveBytes });
  const rsp = codec.unpack('pb_hero_blazon_draw_rsp', first.data);
  assert.equal(rsp.blazon_draw_group.draw_type, 3);
  assert.equal(rsp.blazon_draw_group.daily_draw_times, 1);
  assert.equal(rsp.blazon_draw_group.guarantee.open_count, 1);
  assert.equal(rsp.blazon_draw_group.guarantee.without_guarantee_count, 1);
  assert.equal(String(rsp.blazon_draw_group.guarantee.total_open_count), '1');
  assert.ok(rsp.res_change.changes.some(c => Number(c.tid) === 397002 && Number(c.diff_num) === -1));
  assert.ok(rsp.res_change.changes.some(c => Number(c.diff_num) > 0 && gameTables.Item.get(Number(c.tid))?.type === 211));
  assert.equal(Number(env.store.read().resources.get('397002')?.num), 9);

  // Bronze chest (draw_type=1) 3-draw
  const bronzeRes = env.drawService.execute(92201, { bytes: codec.pack('pb_hero_blazon_draw_req', { draw_type: 1, times: 3, is_open_replace: false }) });
  const bronzeRsp = codec.unpack('pb_hero_blazon_draw_rsp', bronzeRes.data);
  assert.equal(bronzeRsp.blazon_draw_group.draw_type, 1);
  assert.equal(bronzeRsp.blazon_draw_group.daily_draw_times, 3);
  assert.equal(Number(env.store.read().resources.get('395002')?.num), 7);

  // Rainbow chest (draw_type=4) has can_more_draw=false and positive_guarantee=8
  assert.throws(
    () => env.drawService.execute(92201, { bytes: codec.pack('pb_hero_blazon_draw_req', { draw_type: 4, times: 2, is_open_replace: false }) }),
    err => err.code === 1
  );
  let lastRsp;
  for (let i = 1; i <= 8; i++) {
    const res = env.drawService.execute(92201, { bytes: codec.pack('pb_hero_blazon_draw_req', { draw_type: 4, times: 1, is_open_replace: false }) });
    lastRsp = codec.unpack('pb_hero_blazon_draw_rsp', res.data);
    if (i < 8) {
      assert.equal(lastRsp.blazon_draw_group.guarantee.without_guarantee_count, i);
    } else {
      // 8th draw must trigger positive_guarantee (quality=50 orange) and reset without_guarantee_count to 0
      assert.equal(Number(lastRsp.blazon_draw_group.guarantee.without_guarantee_count ?? 0), 0);
      const awarded = lastRsp.res_change.changes.find(c => Number(c.diff_num) > 0);
      assert.equal(gameTables.Item.get(Number(awarded.tid))?.quality, 50);
    }
  }

  // Persists across reopen in module 525
  env.reopen();
  const persisted = readModule(env.store, 525, 'pb_hero_blazon_draw');
  assert.equal(persisted.draw_group_list.length, 3);
  assert.equal(persisted.draw_group_list.find(g => g.draw_type === 1).daily_draw_times, 3);
  assert.equal(persisted.draw_group_list.find(g => g.draw_type === 3).daily_draw_times, 1);
  assert.equal(persisted.draw_group_list.find(g => g.draw_type === 4).daily_draw_times, 8);
});

test('92201 supports is_open_replace with ShopTable.ItemQuickBuy and resets daily counters on next business day', t => {
  let currentNow = FIXED_NOW;
  const env = setupDraw(t, { random: () => 0.5, now: () => currentNow });
  env.grant([[397002, 1], [101500, 2000]]);

  // Without replace, requesting 3 gold keys with only 1 owned fails with 301
  assert.throws(
    () => env.drawService.execute(92201, { bytes: codec.pack('pb_hero_blazon_draw_req', { draw_type: 3, times: 3, is_open_replace: false }) }),
    err => err.code === 301
  );

  // With replace, consumes 1 gold key + 2 * 300 diamonds = 600 diamonds
  const beforeDiamond = Number(env.store.read().resources.get('101500')?.num ?? 0);
  const res = env.drawService.execute(92201, { bytes: codec.pack('pb_hero_blazon_draw_req', { draw_type: 3, times: 3, is_open_replace: true }) });
  const rsp = codec.unpack('pb_hero_blazon_draw_rsp', res.data);
  assert.equal(rsp.blazon_draw_group.daily_draw_times, 3);
  assert.equal(rsp.blazon_draw_group.daily_replace_times, 2);
  assert.equal(Number(env.store.read().resources.get('397002')?.num ?? 0), 0);
  assert.equal(Number(env.store.read().resources.get('101500')?.num ?? 0), beforeDiamond - 600);

  // Advance by 24 hours -> daily counters reset on next draw while total_open_count persists
  currentNow += 86400 * 1000;
  env.grant([[397002, 1]]);
  const nextDay = env.drawService.execute(92201, { bytes: codec.pack('pb_hero_blazon_draw_req', { draw_type: 3, times: 1, is_open_replace: false }) });
  const nextRsp = codec.unpack('pb_hero_blazon_draw_rsp', nextDay.data);
  assert.equal(nextRsp.blazon_draw_group.daily_draw_times, 1);
  assert.equal(Number(nextRsp.blazon_draw_group.daily_replace_times ?? 0), 0);
  assert.equal(String(nextRsp.blazon_draw_group.guarantee.total_open_count), '4');
});

test('88955 activates 1-star skill from empty skill_list and upgrades all the way to 10-star (1110)', t => {
  const env = setupDraw(t);
  // Grant enough bonds in campus 1 so chart_value >= 2900 (max skill requirement)
  const campus1Groups = blazonTables.bondGroupsByCampus.get(1);
  const maxedBonds = campus1Groups.map(groupId => groupId * 100 + blazonTables.bondMaxStar(groupId));
  env.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(152, serializedBinary(codec.pack('pb_hero_blazon', {
      chapter_list: [],
      skill_list: [],
      talent_list: [],
      bond_list: [{ chapter_id: 1, bond_list: maxedBonds }],
      reset_times: 0,
      reset_timestamp: 0,
      max_chart: '0'
    })));
    model.state.modules.value = [...modules];
  });
  env.grant([[24002, 100]]);

  for (let star = 1; star <= 10; star++) {
    const tid = 1100 + star;
    const res = env.blazonService.execute(88955, tid);
    const back = codec.unpack('pb_hero_blazon_update_skill_back', res.data);
    assert.equal(Number(back.skill_tid), tid);
    const state = readModule(env.store, 152, 'pb_hero_blazon');
    assert.deepEqual(state.skill_list.map(Number), [tid]);
  }
});

test('real TCP end-to-end Star Soul Scroll: 92201 draw -> 88957 bond -> 88955 skill 1★ -> relogin modules 152 & 525', { timeout: 10000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-blazon-tcp-'));
  const databasePath = path.join(directory, 'game.sqlite');
  const statePath = path.join(directory, 'state.json');
  const seed = options => createSeed(codec, {
    ...options,
    createdAt: FIXED_SECONDS,
    role: { level: 60, nick_name: Buffer.from('Blazon TCP') }
  });
  const preStore = createGameStore({ databasePath, seed, codec, now: () => FIXED_NOW });
  const bondItems = blazonTables.bondNeedsForGroup(1001).map(r => [r.special_item, 1]);
  preStore.transaction(model => {
    grantResources(model, [[395002, 5], [24002, 5], ...bondItems], gameTables, { codec });
  });
  const roleId = preStore.state().roleId;
  preStore.inspect(db => {
    db.prepare('DELETE FROM accounts').run();
    db.prepare('INSERT INTO accounts(account_id,role_id,login_code,phone,created_at,updated_at) VALUES(?,?,?,?,?,?)')
      .run('blazon-tcp', roleId, 'blazon-tcp', '', new Date(FIXED_NOW).toISOString(), new Date(FIXED_NOW).toISOString());
  });
  preStore.close();

  const game = createLocalGame({
    databasePath,
    statePath,
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    serverOpenedAt: FIXED_SECONDS - 10 * 86400,
    now: () => FIXED_NOW,
    resolveSession: (uid, token) => token === 'blazon-tcp-session' && uid === 'blazon-tcp'
      ? { userId: uid, loginCode: uid }
      : null
  });
  const address = await game.listen(0);
  t.after(async () => {
    await game.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  async function openClient() {
    const socket = net.connect(address.port, '127.0.0.1');
    const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 }), queue = [], waiters = [];
    socket.on('data', chunk => {
      for (const data of decoder.push(chunk)) {
        if (waiters.length) waiters.shift()(data);
        else queue.push(data);
      }
    });
    const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Gateway response timeout')), 5000);
      waiters.push(data => { clearTimeout(timer); resolve(data); });
    });
    const send = payload => socket.write(encodeGameFrame(payload));
    const request = async (type, seq, data = Buffer.alloc(0)) => {
      send(codec.pack('pb_c2s', { type, seq, data }));
      for (;;) {
        const response = codec.unpack('pb_s2c', await next());
        if (response.seq === seq) return response;
      }
    };
    await once(socket, 'connect');
    send(Buffer.from('verify'));
    const parsed = parseServerChallenge(await next()), key = 'ClientKey1234567';
    send(Buffer.concat([
      Buffer.from(key),
      localAesBeforeFinal(parsed.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
      parsed.rawFlags,
      Buffer.from('1.55.090365')
    ]));
    const login = await request(909103, 1, codec.pack('login', {
      server_id: 1,
      channel_uid: 'blazon-tcp',
      verify_code: 'blazon-tcp-session',
      channel_extra: ''
    }));
    assert.equal(login.err, undefined);
    const decodedLogin = await decodeEtf(Buffer.from(login.data, 'base64'));
    const rawMods = decodedLogin[2];
    const entries = rawMods instanceof Map
      ? [...rawMods.entries()]
      : Array.isArray(rawMods)
        ? rawMods
        : Array.isArray(rawMods?.value)
          ? rawMods.value
          : Object.entries(rawMods ?? {});
    const moduleMap = new Map(entries.map(([k, v]) => [Number(k), v]));
    return { socket, request, moduleMap };
  }

  const c1 = await openClient();
  t.after(() => c1.socket.destroy());

  // 0) Open HeroBlazonDraw (1247) via 7000
  const openRsp = await c1.request(7000, 10, await encodeEtf([1247]));
  assert.equal(openRsp.err, undefined);

  // 1) 92201 Star Soul Chest 3-draw
  const drawRsp = await c1.request(92201, 2, codec.pack('pb_hero_blazon_draw_req', { draw_type: 1, times: 3, is_open_replace: false }));
  assert.equal(drawRsp.err, undefined);
  const drawVal = codec.unpack('pb_hero_blazon_draw_rsp', Buffer.from(drawRsp.data, 'base64'));
  assert.equal(drawVal.blazon_draw_group.daily_draw_times, 3);

  // 2) 88957 Bond 1001 activate (chart_value = 12 >= 5 required for skill 1101)
  const bondRsp = await c1.request(88957, 3, await encodeEtf([1001]));
  assert.equal(bondRsp.err, undefined);

  // 3) 88955 Skill 1101 activate from empty skill_list
  const skillRsp = await c1.request(88955, 4, await encodeEtf([1101]));
  assert.equal(skillRsp.err, undefined);
  const skillVal = codec.unpack('pb_hero_blazon_update_skill_back', Buffer.from(skillRsp.data, 'base64'));
  assert.equal(Number(skillVal.skill_tid), 1101);
  c1.socket.destroy();

  // 4) Relogin and verify modules 152 and 525
  const c2 = await openClient();
  t.after(() => c2.socket.destroy());
  const modBytes = id => {
    const entry = c2.moduleMap.get(id);
    assert.ok(entry !== undefined, `login module ${id} missing from relogin payload`);
    if (Buffer.isBuffer(entry)) return entry;
    if (entry instanceof Uint8Array) return Buffer.from(entry);
    if (Buffer.isBuffer(entry?.value)) return entry.value;
    if (entry?.value instanceof Uint8Array) return Buffer.from(entry.value);
    return rawBinary(entry);
  };
  const mod152 = codec.unpack('pb_hero_blazon', modBytes(152));
  assert.deepEqual(mod152.skill_list.map(Number), [1101]);
  assert.equal(Number(mod152.max_chart), 12);
  const mod525 = codec.unpack('pb_hero_blazon_draw', modBytes(525));
  assert.equal(mod525.draw_group_list.find(g => g.draw_type === 1).daily_draw_times, 3);
});
