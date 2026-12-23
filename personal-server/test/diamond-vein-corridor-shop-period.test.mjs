import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, encodeEtf, rawBinary } from '../protocol/game-codec.mjs';
import { decodeModuleLoginBlocks } from '../game/relic-divine-login.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { createShopService } from '../game/shop-service.mjs';
import { corridorWindow } from '../game/destiny-pve-service.mjs';
import { grantResources } from '../game/resources.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const heroTables = readHeroTables();

test('SH3: ShopPeriod decouples pb_shop_period.period (Activity.version) from itemLib (534 -> period=4/lib=1, 504 -> period=73/lib=23) and enforces period-scoped limits', t => {
  const serverOpenedAt = 1795852476; // 2026-11-28
  let nowMs = 1798005507 * 1000;     // 2026-12-23 (within renewed 181028: 1797213600..1798423200, version=4)
  const fixture = createGameFixture(t, codec, { serverOpenedAt });
  fixture.store.transaction(model => {
    grantResources(model, [[6811900, 20000]], tables, { codec });
  });

  const shop = createShopService({
    store: fixture.store,
    codec,
    tables,
    now: () => nowMs,
    periodResolver: (shopId, nowSec) => {
      if (Number(shopId) === 534) {
        const period = corridorWindow(nowSec, serverOpenedAt);
        if (!period) return { inactive: true };
        const version = Number(tables.Activity?.get?.(period.id)?.version ?? 4);
        return { period: version, itemLib: 1, deadlineTime: period.end, actId: 0, cycleKey: period.start };
      }
      if (Number(shopId) === 504) {
        // Official Module 14 Slot 9 capture: Activity 77066 version=73, shop=5040023 -> itemLib=23
        return { period: 73, itemLib: 23, deadlineTime: 1798423200, actId: 0, cycleKey: 1797213600 };
      }
      return null;
    }
  });

  const info534 = shop.shopInfo(534);
  assert.equal(info534.id, 534);
  assert.equal(info534.version, 1733882400);
  assert.equal(info534.items_groups.length, 1);
  assert.equal(info534.items_groups[0].item_list.length, 16);
  assert.ok(info534.items_groups[0].group_data_bin.length > 0);
  const period534 = codec.unpack('pb_shop_period', info534.items_groups[0].group_data_bin);
  assert.equal(Number(period534.period), 4, 'Shop 534 period must equal DestinyPveActMgr.GetVersion() (4), not itemLib (1)');
  assert.equal(String(period534.deadline_time), '1798423200');
  assert.equal(Number(period534.act_id ?? 0), 0, 'Official Module 14 ShopPeriod omits act_id (0)');

  // Official capture parity: Shop 504 with period=73 and itemLib=23 selects all 7 50423xx001 items without clamping period to 23
  const info504 = shop.shopInfo(504);
  const period504 = codec.unpack('pb_shop_period', info504.items_groups[0].group_data_bin);
  assert.equal(Number(period504.period), 73);
  assert.equal(info504.items_groups[0].item_list.length, 7);
  assert.ok(info504.items_groups[0].item_list.every(item => Math.floor((item.tid % 10000000) / 100000) === 23));

  // Buy purchase_limit=1 item 5340102001 (cost 5000 of 6811900)
  shop.purchase([{ shopId: 534, shopItemId: 5340102001, count: 1 }], {
    type: 1201,
    context: { connection: 'c1', seq: 1 }
  });
  assert.equal(
    shop.shopInfo(534).items_groups[0].item_list.find(item => item.tid === 5340102001)?.buy_count,
    1
  );

  // Advance 2 days within the SAME 14-day corridor period (181028): limit=1 must remain enforced!
  nowMs += 2 * 86400 * 1000;
  assert.equal(
    shop.shopInfo(534).items_groups[0].item_list.find(item => item.tid === 5340102001)?.buy_count,
    1
  );
  assert.throws(
    () => shop.purchase([{ shopId: 534, shopItemId: 5340102001, count: 1 }], {
      type: 1201,
      context: { connection: 'c1', seq: 2 }
    }),
    error => Number(error?.code) === 307
  );

  // Advance into the NEXT 14-day corridor period (181029 at 1798423200, also version=4): limit resets cleanly!
  nowMs = 1798423205 * 1000;
  const nextInfo534 = shop.shopInfo(534);
  const nextPeriod534 = codec.unpack('pb_shop_period', nextInfo534.items_groups[0].group_data_bin);
  assert.equal(Number(nextPeriod534.period), 4);
  assert.equal(String(nextPeriod534.deadline_time), String(1798423200 + 14 * 86400));
  assert.equal(
    nextInfo534.items_groups[0].item_list.find(item => item.tid === 5340102001)?.buy_count,
    0
  );

  // When corridor is inactive (before server_day 10), Shop 534 exposes empty items_groups
  nowMs = (serverOpenedAt + 86400) * 1000;
  assert.deepEqual(shop.shopInfo(534).items_groups, []);
});

test('TCP 909103 login syncs cross_type 7 & 11, upgrades incomplete 1-team corridor lineup 159 to 3 non-overlapping 6-hero teams, preloads Module 14 Shop 534 (period=4), and runs 3-team 201/207', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-dv-corridor-shop-'));
  const serverOpenedAt = 1795852476; // 2026-11-28 -> serverDay 26 at 2026-12-23
  const nowMs = 1798005507 * 1000;     // 2026-12-23T05:58:27Z
  const game = createLocalGame({
    databasePath: path.join(dir, 'game.sqlite'),
    statePath: path.join(dir, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    serverId: 1,
    serverName: '命运一服',
    serverOpenedAt,
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    now: () => nowMs
  });
  let socket;
  t.after(async () => {
    socket?.destroy();
    await game.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // Reproduce live role 100001 state: 20 real playable heroes + incomplete 1-team lineup 159 left by DP3 (096f2a7)
  game.store.transaction(model => {
    const playableTids = [
      5040101, 5040201, 3040101, 1040201, 2040101, 2040201, 3030501,
      4040201, 5040401, 3010201, 4030401, 3020401, 1020401, 3020501, 4030801
    ];
    for (const tid of playableTids) {
      if (!model.heroInfo.hero_list.some(h => String(h.uid) === String(tid))) {
        grantResources(model, [[tid, 1]], tables, { codec });
      }
    }
    const mainTeam = structuredClone(model.playLineups.find(row => Number(row.type) === 1).team_list[0]);
    mainTeam.team_id = 1;
    model.playLineups = [
      ...(model.playLineups ?? []).filter(row => Number(row.type) !== 159),
      { type: 159, team_list: [mainTeam], custom_attr: [] }
    ];
  });

  const address = await game.listen(0);
  const openClient = async () => {
    const client = net.connect(address.port, '127.0.0.1');
    const decoder = new GameFrameDecoder({ maxPayloadBytes: 2 * 1024 * 1024 });
    const queue = [], waiters = [];
    client.on('data', chunk => {
      for (const payload of decoder.push(chunk)) {
        if (waiters.length) waiters.shift()(payload);
        else queue.push(payload);
      }
    });
    const nextRaw = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Gateway response timeout')), 8000);
      waiters.push(payload => { clearTimeout(timer); resolve(payload); });
    });
    const send = bytes => client.write(encodeGameFrame(bytes));
    await once(client, 'connect');
    send(Buffer.from('verify'));
    const challenge = parseServerChallenge(await nextRaw()), key = 'ClientKey1234567';
    send(Buffer.concat([
      Buffer.from(key),
      localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
      challenge.rawFlags,
      Buffer.from('1.55.090365')
    ]));
    const request = async (type, seq, data) => {
      send(codec.pack('pb_c2s', { type, seq, data }));
      while (true) {
        const msg = codec.unpack('pb_s2c', await nextRaw());
        if (Number(msg.seq) === seq) return msg;
      }
    };
    return { client, request };
  };

  const session1 = await openClient();
  socket = session1.client;
  const loginRsp = await session1.request(909103, 1, codec.pack('login', {
    server_id: 1,
    channel_uid: 'local-user',
    verify_code: 'test-session',
    channel_extra: ''
  }));
  const loginTerm = await decodeEtf(Buffer.from(loginRsp.data, 'base64'));
  assert.equal(loginTerm[0], 1);
  const byMod = new Map(loginTerm[2].value.map(([id, value]) => [Number(id), value]));
  const modBytes = v => Buffer.isBuffer(v) ? v : v?.value ? Buffer.from(v.value) : rawBinary(v);

  // 1) Module 63 contains BOTH cross_type=7 (700001 for 1051013) AND cross_type=11 (1100001 for 181028)
  const mod63 = codec.unpack('pb_cross_login', modBytes(byMod.get(63)));
  const crossEntries = mod63.cross_infos.map(bytes =>
    codec.unpack('pb_cross_to_client', Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, 'base64'))
  );
  const cross7 = crossEntries.find(entry => Math.floor(Number(entry.cross_id) / 100000) === 7);
  assert.ok(cross7, 'Module 63 must include single-server cross_type=7 group for 1051013');
  assert.equal(Number(cross7.cross_id), 700001);
  assert.equal(Number(cross7.stage), 2);
  const cross11 = crossEntries.find(entry => Math.floor(Number(entry.cross_id) / 100000) === 11);
  assert.ok(cross11, 'Module 63 must include single-server cross_type=11 group for DestinyPve 181028');
  assert.equal(Number(cross11.cross_id), 1100001);

  // 2) Module 183 1051013 has all 17 Build maps (601..617)
  const mod183List = byMod.get(183).value;
  const actRoleLogin = codec.unpack('pb_act_role_login', modBytes(mod183List[0]));
  const dvEntry = actRoleLogin.data_list.find(row => Number(row.act_stage?.act_id) === 1051013);
  assert.ok(dvEntry, 'Module 183 must contain 1051013');
  const [dvBlock] = decodeModuleLoginBlocks(dvEntry.module_login_data);
  const dvLogin = codec.unpack('pb_diamond_vein_act_login', dvBlock);
  assert.equal(dvLogin.server_data.map_list.length, 17);

  // 3) DP4: Module 9 upgrades incomplete 1-team type=159 to 3 full non-empty teams with 0 cross-team duplicates
  const mod9 = codec.unpack('pb_lineup_login', modBytes(byMod.get(9)));
  const playLineups = mod9.lineups.map(b => codec.unpack('pb_lineup', Buffer.from(b, 'base64')));
  const corridorLineup = playLineups.find(row => Number(row.type) === 159);
  assert.ok(corridorLineup, 'Module 9 must contain Destiny PvE lineup type 159');
  assert.deepEqual(corridorLineup.team_list.map(team => Number(team.team_id)), [1, 2, 3]);
  assert.ok(corridorLineup.team_list.every(team => (team.fighter_list?.length ?? 0) > 0), 'All 3 corridor teams must be non-empty');
  assert.equal(corridorLineup.team_list[1].fighter_list.length, 6);
  assert.equal(corridorLineup.team_list[2].fighter_list.length, 6);
  const allCorridorHeroes = corridorLineup.team_list.flatMap(team => team.fighter_list.map(f => String(f.hero_id)));
  assert.equal(new Set(allCorridorHeroes).size, allCorridorHeroes.length, 'Heroes must never duplicate across corridor teams 1..3');

  // 4) SH3: Login Module 14 (ShopMgr) already preloads Shop 534 with period=4 and 16 items
  const mod14Slots = (byMod.get(14)?.value ?? []).slice(1).map(slot => codec.unpack('pb_shop_info', modBytes(slot)));
  const loginShop534 = mod14Slots.find(s => Number(s.id) === 534);
  assert.ok(loginShop534, 'Login Module 14 must preload Shop 534 while Destiny PvE is running');
  assert.equal(loginShop534.items_groups[0].item_list.length, 16);
  const loginPeriod534 = codec.unpack('pb_shop_period', Buffer.from(loginShop534.items_groups[0].group_data_bin, 'base64'));
  assert.equal(Number(loginPeriod534.period), 4);
  assert.equal(String(loginPeriod534.deadline_time), '1798423200');
  assert.equal(Number(loginPeriod534.act_id ?? 0), 0);

  // 5) 1202 for Shop 534 over TCP returns identical period=4 + 16 items
  const shopRsp = await session1.request(1202, 2, await encodeEtf([534]));
  assert.equal(shopRsp.err, undefined);
  const shopBack = codec.unpack('pb_query_shops_back', Buffer.from(shopRsp.data, 'base64'));
  assert.equal(shopBack.shops[0].items_groups[0].item_list.length, 16);
  const tcpPeriod = codec.unpack('pb_shop_period', Buffer.from(shopBack.shops[0].items_groups[0].group_data_bin, 'base64'));
  assert.equal(Number(tcpPeriod.period), 4);
  assert.equal(Number(tcpPeriod.act_id ?? 0), 0);
  assert.equal(String(tcpPeriod.deadline_time), '1798423200');

  // 6) 201 -> 207 corridor fight runs with the seeded 3-team lineup without throwing duplicate/missing lineup errors
  const fightRsp = await session1.request(201, 3, codec.pack('pb_fight_request', {
    fight_tid: 12030001,
    req: codec.pack('pb_destiny_pve_fight_req', { activity_id: 181028 })
  }));
  assert.equal(fightRsp.err, undefined);
  const settleRsp = await session1.request(207, 4, codec.pack('pb_fight_settlement_request', { fight_type: 137 }));
  assert.equal(settleRsp.err, undefined);
});
