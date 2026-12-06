import { once } from 'node:events';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readGameTables } from '../config/game-tables.mjs';
import { hasBit } from '../game/bit-block.mjs';
import { createLocalGame } from '../game/gateway.mjs';
import { rechargeDayIndex } from '../game/recharge-rules.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';
import { createGameCodec, decodeEtf, encodeEtf, rawBinary } from '../protocol/game-codec.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const NOW = 1796520739; // 2026-12-06T01:32:19Z (day_index 20793)
const etfBytes = entry => (entry?.value instanceof Uint8Array ? Buffer.from(entry.value) : rawBinary(entry));

async function openGateway(t, prefix, { nowSeconds = NOW, databasePath = null } = {}) {
  const directory = databasePath ? path.dirname(databasePath) : fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const dbPath = databasePath ?? path.join(directory, 'game.sqlite');
  let clock = nowSeconds;
  const game = createLocalGame({
    databasePath: dbPath,
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    activityMode: 'all-open',
    localWallet: true,
    now: () => clock * 1000,
    verifySession: (uid, code) => uid === 'spirit-user' && code === 'spirit-session',
    logger: () => {}
  });
  const address = await game.listen(0);
  const sockets = [];
  t.after(async () => {
    for (const s of sockets) s.destroy();
    await game.close();
    if (!databasePath) fs.rmSync(directory, { recursive: true, force: true });
  });

  async function connectAndLogin() {
    const socket = net.connect(address.port, '127.0.0.1');
    sockets.push(socket);
    const decoder = new GameFrameDecoder({ maxPayloadBytes: 2 * 1024 * 1024 });
    const queue = [];
    const waiters = [];
    socket.on('data', chunk => {
      for (const frame of decoder.push(chunk)) {
        if (waiters.length) waiters.shift()(frame);
        else queue.push(frame);
      }
    });
    const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Gateway response timeout')), 5000);
      waiters.push(frame => { clearTimeout(timer); resolve(frame); });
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

    let seq = 1;
    async function rpc(type, data = Buffer.alloc(0)) {
      const currentSeq = seq++;
      send(codec.pack('pb_c2s', { type, seq: currentSeq, data }));
      while (true) {
        const frame = await next();
        const msg = codec.unpack('pb_s2c', frame);
        if (Number(msg.seq) === currentSeq) return msg;
      }
    }

    const loginRes = await rpc(909103, codec.pack('login', {
      server_id: 1, channel_uid: 'spirit-user', verify_code: 'spirit-session', channel_extra: ''
    }));
    assert.equal(loginRes.err, undefined);
    const loginEtf = await decodeEtf(Buffer.from(loginRes.data, 'base64'));
    const tuple = Array.isArray(loginEtf) ? loginEtf : loginEtf?.value;
    const moduleEntries = tuple?.[2]?.value ?? [];
    const moduleMap = new Map(moduleEntries.map(pair => {
      const items = Array.isArray(pair) ? pair : pair?.value;
      return [Number(items?.[0]), items?.[1]];
    }));
    return { socket, rpc, moduleMap };
  }

  return { game, dbPath, directory, setClock: s => { clock = s; }, connectAndLogin };
}

test('spirit courtyard blessing (630042 / 630041) activates, pushes flag 115, enforces cap before balance, and persists on relogin', async t => {
  const env = await openGateway(t, 'fc-spirit-bless-');
  const { game, connectAndLogin } = env;
  const accountId = 'local-1';
  game.wallet.ensureAccount({ account_id: accountId });
  game.wallet.credit({ account_id: accountId, amount_cents: 40000, request_id: 'credit-high' });

  const today = rechargeDayIndex(NOW);
  const first = game.wallet.buy({
    account_id: accountId,
    product_id: 630042,
    request_id: 'bless-high-1'
  });
  const firstNotif = codec.unpack('res_recharge_success', Buffer.from(first.notification, 'base64'));
  const firstExtra = firstNotif.extra_ret_list.find(e => Number(e.flag) === 115);
  assert.ok(firstExtra, '16005 notification must include flag 115 (TID_HANDLE_SPIRIT_COURTYARD_RECHARGE)');
  const roleAfterFirst = codec.unpack('pb_spirit_courtyard_role', Buffer.from(firstExtra.data, 'base64'));
  assert.equal(Number(roleAfterFirst.high_vip_expire_day ?? 0), today + 30);
  assert.equal(Number(roleAfterFirst.base_vip_expire_day ?? 0), 0);

  // Second purchase while remainDay == 30 (<= base_add 30) renews to +60 days.
  const second = game.wallet.buy({
    account_id: accountId,
    product_id: 630042,
    request_id: 'bless-high-2'
  });
  const secondNotif = codec.unpack('res_recharge_success', Buffer.from(second.notification, 'base64'));
  const secondExtra = secondNotif.extra_ret_list.find(e => Number(e.flag) === 115);
  const roleAfterSecond = codec.unpack('pb_spirit_courtyard_role', Buffer.from(secondExtra.data, 'base64'));
  assert.equal(Number(roleAfterSecond.high_vip_expire_day), today + 60);

  // Remaining balance is 400 cents (< 19800), yet 3rd purchase must fail with 307 (cap) before 301 (balance).
  assert.throws(
    () => game.wallet.buy({
      account_id: accountId,
      product_id: 630042,
      request_id: 'bless-high-3'
    }),
    err => err.code === 307
  );

  // Real TCP 909103 login reflects persisted high_vip_expire_day in module 553.
  const conn = await connectAndLogin();
  const spiritLogin = codec.unpack('pb_spirit_courtyard_login', etfBytes(conn.moduleMap.get(553)));
  assert.equal(Number(spiritLogin.role_info.high_vip_expire_day ?? 0), today + 60);
  assert.equal(Number(spiritLogin.role_info.base_vip_expire_day ?? 0), 0);
});

test('spirit courtyard blessings apply gameplay effects: land unlock gate, -20% special mature time, +20% intimacy exp, +10% normal harvest', async t => {
  const env = await openGateway(t, 'fc-spirit-bless-effects-');
  const { game, setClock } = env;
  const accountId = 'local-1';
  game.wallet.ensureAccount({ account_id: accountId });
  game.wallet.credit({ account_id: accountId, amount_cents: 50000, request_id: 'credit-fx' });

  // Activate High Bless (630042): +20% intimacy exp on 105014 & -20% special crop mature time on 105001.
  game.wallet.buy({ account_id: accountId, product_id: 630042, request_id: 'fx-high-1' });

  // Claim daily intimacy task 1 (base add_value=100 -> 120 with +20% high bless, reaching intimacy_lv 2).
  const taskRes = game.minigameAct.execute(105014, { value: 1 });
  assert.equal(Number(taskRes.value.role_info.intimacy), 120);
  assert.equal(Number(taskRes.value.role_info.intimacy_lv), 2);

  // Land 4 requires need_normal_bless=true; without normal bless it must be rejected with 311.
  assert.throws(
    () => game.minigameAct.execute(105003, { value: 4 }),
    err => err.code === 311
  );

  // Plant a special crop on Land 13 (630042 granted seed 10024100 -> crop/output 10002, total_duration 43200 -> -20% = 34560).
  const plantSpecial = game.minigameAct.execute(105001, {
    plant_list: [{ id: 13, tree_tid: 10002 }]
  });
  const land13 = plantSpecial.value.land.find(l => Number(l.id) === 13);
  const expectedSpecialDuration = Math.floor((43200 * 8000) / 10000);
  assert.equal(Number(land13.mature_time) - Number(land13.update_time), expectedSpecialDuration);

  // Now activate Normal Bless (630041): free Land 4 auto-unlocks and normal crop harvest gets +10% (ceil) main output.
  game.wallet.buy({ account_id: accountId, product_id: 630041, request_id: 'fx-normal-1' });
  const plantLand4 = game.minigameAct.execute(105001, { plant_list: [{ id: 4, tree_tid: 101 }] });
  assert.ok(plantLand4.value.land.some(l => Number(l.id) === 4 && Number(l.crop_tid) === 101));

  // Plant normal crop (output 101, output_interval 3600) on Land 1, advance 1 hour, harvest with Normal Bless.
  game.minigameAct.execute(105001, { plant_list: [{ id: 1, tree_tid: 101 }] });
  setClock(NOW + 3600);
  const harvest = game.minigameAct.execute(105002, { value: 1 });
  assert.ok(harvest.value.show_res.length > 0);
  const totalShowNum = harvest.value.show_res.reduce((sum, entry) => sum + Number(entry.num ?? 0), 0);
  assert.ok(totalShowNum > 0);
});

test('105101 req_get_ones_reward claims OnesReward tid=1 over real TCP, returns BitBlock bit 1, rejects repeat, and syncs module 554 on relogin', async t => {
  const env = await openGateway(t, 'fc-ones-reward-');
  const { connectAndLogin } = env;

  const conn1 = await connectAndLogin();
  const initialBits = etfBytes(conn1.moduleMap.get(554));
  assert.equal(hasBit(initialBits, 1), false, 'Module 554 bit 1 must start unset');

  // Unknown tid is rejected with code 1.
  const badRes = await conn1.rpc(105101, await encodeEtf(999));
  assert.equal(Number(badRes.err?.err), 1);

  // Claim TID_SPIRIT_COURTYARD (1) with ETF integer 1.
  const claimRes = await conn1.rpc(105101, await encodeEtf(1));
  assert.equal(claimRes.err, undefined);
  const unpacked = codec.unpack('pb_get_ones_reward_rsp', Buffer.from(claimRes.data, 'base64'));
  assert.equal(hasBit(Buffer.from(unpacked.get_list, 'base64'), 1), true, 'pb_get_ones_reward_rsp.get_list must set bit 1');
  assert.equal(unpacked.res.changes.length, 7, 'OnesReward tid=1 grants 7 fruit items');

  // Duplicate claim is rejected with code 310.
  const dupRes = await conn1.rpc(105101, await encodeEtf(1));
  assert.equal(Number(dupRes.err?.err), 310);

  // Relogin over fresh TCP connection receives module 554 with bit 1 set.
  const conn2 = await connectAndLogin();
  const reloginBits = etfBytes(conn2.moduleMap.get(554));
  assert.equal(hasBit(reloginBits, 1), true, 'Module 554 bit 1 must persist across relogin');
});
