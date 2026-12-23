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
import { createShopService } from '../game/shop-service.mjs';
import { corridorWindow } from '../game/destiny-pve-service.mjs';
import { grantResources } from '../game/resources.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const tables = readGameTables();

test('ShopPeriod 534 (命运回廊商店) and multi-period ShopPeriod 502 pack pb_shop_period and enforce period-scoped limits', t => {
  const serverOpenedAt = 1795852476; // 2026-11-28
  let nowMs = 1798005507 * 1000;     // 2026-12-23 (within renewed 181028: 1797213600..1798423200)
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
        if (period) return { period: 1, deadlineTime: period.end, actId: period.id, cycleKey: period.start };
      }
      return null;
    }
  });

  const info534 = shop.shopInfo(534);
  assert.equal(info534.items_groups.length, 1);
  assert.equal(info534.items_groups[0].item_list.length, 16);
  assert.ok(info534.items_groups[0].group_data_bin.length > 0);
  const period534 = codec.unpack('pb_shop_period', info534.items_groups[0].group_data_bin);
  assert.equal(Number(period534.period), 1);
  assert.equal(String(period534.deadline_time), '1798423200');
  assert.equal(String(period534.act_id), '181028');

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

  // Advance into the NEXT 14-day corridor period (181029 at 1798423200): limit resets cleanly!
  nowMs = 1798423205 * 1000;
  const nextInfo534 = shop.shopInfo(534);
  const nextPeriod534 = codec.unpack('pb_shop_period', nextInfo534.items_groups[0].group_data_bin);
  assert.equal(String(nextPeriod534.act_id), '181029');
  assert.equal(
    nextInfo534.items_groups[0].item_list.find(item => item.tid === 5340102001)?.buy_count,
    0
  );

  // Multi-period ShopPeriod 502 only exposes period 1 rows instead of mixing all 7 periods
  const info502 = shop.shopInfo(502);
  const period502 = codec.unpack('pb_shop_period', info502.items_groups[0].group_data_bin);
  assert.equal(Number(period502.period), 1);
  assert.ok(Number(period502.deadline_time) > Math.floor(nowMs / 1000));
  assert.ok(info502.items_groups[0].item_list.every(item => Math.floor((item.tid % 10000000) / 100000) === 1));
});

test('TCP 909103 login syncs DiamondVein 1051013 (cross_type=7 + 17 Build maps), seeds corridor lineup 159, and serves 109001/109002/1202(534)', async t => {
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

  // Ensure lineup 159 is absent before login so login seeding is exercised
  game.store.transaction(model => {
    model.playLineups = (model.playLineups ?? []).filter(row => Number(row.type) !== 159);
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

  // 1) Module 63 contains cross_type=7 (700001, stage=2) for 1051013 (星钻矿脉_四极)
  const mod63 = codec.unpack('pb_cross_login', modBytes(byMod.get(63)));
  const crossEntries = mod63.cross_infos.map(bytes =>
    codec.unpack('pb_cross_to_client', Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, 'base64'))
  );
  const cross7 = crossEntries.find(entry => Math.floor(Number(entry.cross_id) / 100000) === 7);
  assert.ok(cross7, 'Module 63 must include single-server cross_type=7 group for 1051013');
  assert.equal(Number(cross7.cross_id), 700001);
  assert.equal(Number(cross7.stage), 2);
  assert.equal(Number(cross7.servers[0].release_time), serverOpenedAt);

  // 2) Module 183 1051013 has all 17 Build maps (601..617) and non-zero timestamps
  const mod183List = byMod.get(183).value;
  const actRoleLogin = codec.unpack('pb_act_role_login', modBytes(mod183List[0]));
  const dvEntry = actRoleLogin.data_list.find(row => Number(row.act_stage?.act_id) === 1051013);
  assert.ok(dvEntry, 'Module 183 must contain 1051013');
  const [dvBlock] = decodeModuleLoginBlocks(dvEntry.module_login_data);
  const dvLogin = codec.unpack('pb_diamond_vein_act_login', dvBlock);
  assert.equal(Number(dvLogin.role_data.action_point), 100);
  assert.equal(Number(dvLogin.role_data.attack_point), 30);
  assert.ok(Number(dvLogin.role_data.action_point_update_time) > 0);
  assert.ok(Number(dvLogin.role_data.day_update_time) > 0);
  assert.equal(dvLogin.server_data.map_list.length, 17);
  assert.deepEqual(
    dvLogin.server_data.map_list.map(m => Number(m.map_id)),
    Array.from({ length: 17 }, (_, i) => 601 + i)
  );
  assert.ok(dvLogin.server_data.map_list.some(m => Number(m.high_rate) >= 2));

  // 3) Module 9 play_lineups automatically includes seeded type=159 Team 1
  const mod9 = codec.unpack('pb_lineup_login', modBytes(byMod.get(9)));
  const playLineups = mod9.lineups.map(b => codec.unpack('pb_lineup', Buffer.from(b, 'base64')));
  const corridorLineup = playLineups.find(row => Number(row.type) === 159);
  assert.ok(corridorLineup, 'Module 9 must seed Destiny PvE lineup type 159 when corridor is open');
  assert.ok(corridorLineup.team_list[0]?.fighter_list?.length > 0);

  // 4) 109001 returns requested map_id 601 (never map_id=0) and rejects unknown map 999
  const map601Rsp = await session1.request(109001, 2, codec.pack('pb_diamond_vein_act_base_req', { act_id: 1051013, value: 601 }));
  assert.equal(map601Rsp.err, undefined);
  const map601 = codec.unpack('pb_diamond_vein_act_map_data', Buffer.from(map601Rsp.data, 'base64'));
  assert.equal(Number(map601.map_id), 601);

  const badMapRsp = await session1.request(109001, 3, codec.pack('pb_diamond_vein_act_base_req', { act_id: 1051013, value: 999 }));
  assert.equal(Number(badMapRsp.err?.err), 1);

  // 5) 109002 enters map 605 and includes the player in role_list
  const enter605Rsp = await session1.request(109002, 4, codec.pack('pb_diamond_vein_act_base_req', { act_id: 1051013, value: 605 }));
  assert.equal(enter605Rsp.err, undefined);
  const enter605 = codec.unpack('pb_diamond_vein_act_enter_rsp', Buffer.from(enter605Rsp.data, 'base64'));
  assert.equal(Number(enter605.map_data.map_id), 605);
  assert.equal(enter605.map_data.role_list.length, 1);

  // 6) 1202 for Shop 534 over TCP returns 16 items + pb_shop_period with act_id=181028
  const shopRsp = await session1.request(1202, 5, await encodeEtf([534]));
  assert.equal(shopRsp.err, undefined);
  const shopBack = codec.unpack('pb_query_shops_back', Buffer.from(shopRsp.data, 'base64'));
  assert.equal(shopBack.shops.length, 1);
  assert.equal(shopBack.shops[0].items_groups[0].item_list.length, 16);
  const tcpPeriod = codec.unpack('pb_shop_period', Buffer.from(shopBack.shops[0].items_groups[0].group_data_bin, 'base64'));
  assert.equal(Number(tcpPeriod.period), 1);
  assert.equal(String(tcpPeriod.act_id), '181028');
  assert.equal(String(tcpPeriod.deadline_time), '1798423200');
});
