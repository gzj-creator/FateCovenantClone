import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, rawBinary } from '../protocol/game-codec.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';
import { readSoulTrialTables } from '../config/dungeon-activity-tables.mjs';
import { readSoulTrialFightTables } from '../config/soul-trial-fight-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { resolveFightTeam } from '../game/fight-team-resolver.mjs';
import { createSoulTrialService, SOUL_TRIAL_MODULE_ID } from '../game/soul-trial-service.mjs';
import {
  createSoulTrialBattle,
  decodeSoulTrialReqTid,
  parseSoulTrialFightRequest,
  SOUL_TRIAL_REPORT_TYPE
} from '../game/soul-trial-battle.mjs';
import { createMissionFightService } from '../game/mission-fight-service.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const soulTrialTables = readSoulTrialTables();
const soulTrialFightTables = readSoulTrialFightTables();
const attributeTables = readAttributeTables();
const NOW = Date.parse('2026-12-06T10:48:00Z');

function bytesOf(value) {
  if (!value) return Buffer.alloc(0);
  return Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'base64');
}

function encodeEtfInt(value) {
  const n = Number(value);
  if (n >= 0 && n <= 255) return Buffer.from([131, 97, n]);
  const buf = Buffer.alloc(6);
  buf[0] = 131;
  buf[1] = 98;
  buf.writeInt32BE(n, 2);
  return buf;
}

test('SoulTrialFightTable covers all 4000 SoulTrial fights and resolves every defender team', () => {
  assert.equal(soulTrialTables.fights.size, 4000);
  assert.equal(soulTrialFightTables.Fight.size, 4000);
  assert.equal(soulTrialFightTables.Team.size, 4000);

  for (const row of soulTrialTables.fights.values()) {
    const fightTid = Number(row.fight);
    const fight = soulTrialFightTables.Fight.get(fightTid);
    assert.ok(fight, `Missing Fight row ${fightTid} for stage ${row.tid}`);
    assert.equal(Number(fight.type), SOUL_TRIAL_REPORT_TYPE);
    const resolved = resolveFightTeam({
      fight,
      side: 'def',
      teams: soulTrialFightTables.Team,
      npcAttrs: attributeTables.NpcAttr,
      ratios: attributeTables.NpcAttrRatio,
      fighters: soulTrialFightTables.Fighter,
      attributeTables
    });
    assert.equal(resolved.resolved, true, `Failed to resolve team for stage ${row.tid} fight ${fightTid}: ${resolved.reason}`);
    assert.ok(resolved.teams.length === 1 && resolved.teams[0].entries.length > 0);
  }
});

test('decodeSoulTrialReqTid and parseSoulTrialFightRequest match live 40001/1740001 payload', () => {
  // Exact ETF bytes from live events.jsonl seq 57: 836200009c41 -> 40001
  const liveReq = Buffer.from('836200009c41', 'hex');
  assert.equal(decodeSoulTrialReqTid(liveReq), 40001);
  const parsed = parseSoulTrialFightRequest(soulTrialTables, { fight_tid: 1740001, req: liveReq });
  assert.ok(parsed);
  assert.equal(parsed.trialTid, 40001);
  assert.equal(parsed.camp, 4);
  assert.equal(parsed.fightTid, 1740001);
  assert.equal(parseSoulTrialFightRequest(soulTrialTables, { fight_tid: 1740002, req: liveReq }), null);
});

test('SoulTrial 201->207 runs real battle, rejects locked stage, settles rewards, and persists module 141', t => {
  let clockMs = NOW;
  const fixture = createGameFixture(t, codec, { prefix: 'fc-soultrial-battle-' });
  const soulTrial = createSoulTrialService({ store: fixture.store, codec, now: () => clockMs });
  const soulTrialBattle = createSoulTrialBattle({ store: fixture.store, codec, soulTrial, now: () => clockMs });
  const fightService = createMissionFightService({
    store: fixture.store,
    codec,
    playbackEnabled: true,
    soulTrialBattle,
    now: () => clockMs
  });

  // Locked stage 40002 must be rejected before 40001 is cleared
  assert.throws(() => {
    fightService.execute(201, codec.pack('pb_fight_request', {
      fight_tid: 1740002,
      req: encodeEtfInt(40002),
      stm_type: 0
    }));
  }, err => err.code === 5 && /not unlocked/i.test(err.message));

  // Start stage 40001 (exact live fight_tid=1740001, req=40001)
  const startRes = fightService.execute(201, codec.pack('pb_fight_request', {
    fight_tid: 1740001,
    req: encodeEtfInt(40001),
    stm_type: 0
  }));
  const fightRsp = codec.unpack('pb_fight_response', startRes.data);
  assert.equal(Number(fightRsp.report.tid), 1740001);
  assert.equal(Number(fightRsp.report.type), SOUL_TRIAL_REPORT_TYPE);
  assert.equal(Boolean(fightRsp.report.finish), false);
  assert.ok(fightRsp.report.battle_list.length === 1);
  assert.ok(fightRsp.report.battle_list[0].action_list.length > 0);

  // Settle via 207
  const settleRes = fightService.execute(207, codec.pack('pb_fight_settlement_request', {
    fight_type: SOUL_TRIAL_REPORT_TYPE
  }));
  const settlePb = codec.unpack('pb_fight_settlement_response', bytesOf(settleRes.data));
  const stRsp = codec.unpack('pb_soul_trial_fight_rsp', bytesOf(settlePb.stm.stm_data));
  assert.equal(Number(stRsp.camp.camp), 4);

  const won = Number(fightRsp.report.final_result) === 1;
  if (won) {
    assert.equal(Number(stRsp.camp.pass_tid ?? 0), 40001);
    assert.equal(Number(stRsp.left_times ?? 0), 29);
    assert.ok(stRsp.fight_award_list.length > 0);
    assert.equal(Number(stRsp.fight_award_list[0].key), 2201900);
    assert.equal(Number(stRsp.fight_award_list[0].value), 16);
    assert.ok((stRsp.res_changes?.changes ?? []).length > 0);
  } else {
    assert.equal(Number(stRsp.camp.pass_tid ?? 0), 0);
    assert.equal(Number(stRsp.left_times ?? 0), 30);
  }

  // Idempotent duplicate 207 must return the same settlement without double deduction
  const dupRes = fightService.execute(207, codec.pack('pb_fight_settlement_request', {
    fight_type: SOUL_TRIAL_REPORT_TYPE
  }));
  assert.deepEqual(dupRes.data, settleRes.data);

  // Module 141 loginPayloads must reflect persisted role + poker slots
  const [roleBuf, pokerBuf] = soulTrial.loginPayloads(fixture.store.read().state.roleId, fixture.store.read());
  const rolePb = codec.unpack('pb_soul_trial_role', roleBuf);
  assert.equal(rolePb.camps.length, 4);
  const camp4 = rolePb.camps.find(c => Number(c.camp) === 4);
  assert.ok(camp4);
  assert.equal(Number(camp4.pass_tid ?? 0), won ? 40001 : 0);
  assert.equal(Number(rolePb.left_times ?? 0), won ? 29 : 30);
  assert.ok(codec.unpack('pb_soul_trial_poker', pokerBuf));
});

test('SoulTrial settleBattle grants box_award_list on every 4th stage (40004) and recovers daily times', t => {
  let clockMs = NOW;
  const fixture = createGameFixture(t, codec, { prefix: 'fc-soultrial-box-' });
  const soulTrial = createSoulTrialService({ store: fixture.store, codec, now: () => clockMs });
  for (const tid of [40001, 40002, 40003]) {
    const r = soulTrial.settleBattle({ trialTid: tid, won: true });
    assert.equal(r.value.camp.pass_tid, tid);
    assert.equal(r.value.boxAwardList.length, 0);
  }
  const r4 = soulTrial.settleBattle({ trialTid: 40004, won: true });
  assert.equal(r4.value.camp.pass_tid, 40004);
  assert.equal(r4.value.camp.got_box_award, true);
  assert.ok(r4.value.boxAwardList.length > 0, 'Stage 40004 must emit box_award_list');
  assert.equal(r4.value.leftTimes, 26);

  // Next business day adds day_times (30) up to acc_times_max (300)
  clockMs += 24 * 3600 * 1000;
  const nextDay = soulTrial.battleStateFor(fixture.store.read().state.roleId, fixture.store.read());
  assert.equal(nextDay.leftTimes, 56);
});

test('SoulTrial full TCP wiring: login module 141 and 201->207 battle', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-soultrial-tcp-'));
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: Math.floor(NOW / 1000) - 86400 * 15,
    now: () => NOW,
    random: () => 0.5,
    missionFightPlayback: true
  });
  let socket;
  t.after(async () => {
    socket?.destroy();
    await game.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const address = await game.listen(0);
  socket = net.connect(address.port, '127.0.0.1');
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 2 * 1024 * 1024 }), queue = [], waiters = [];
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
  await once(socket, 'connect');
  send(Buffer.from('verify'));
  const parsed = parseServerChallenge(await next()), key = 'ClientKey1234567';
  send(Buffer.concat([
    Buffer.from(key),
    localAesBeforeFinal(parsed.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
    parsed.rawFlags,
    Buffer.from('1.55.090365')
  ]));

  let seq = 1;
  async function rpc(type, data = Buffer.alloc(0)) {
    const cur = seq++;
    send(codec.pack('pb_c2s', { type, seq: cur, data }));
    while (true) {
      const msg = codec.unpack('pb_s2c', await next());
      if (Number(msg.seq) === cur) return msg;
    }
  }

  const loginMsg = await rpc(909103, codec.pack('login', {
    server_id: 1,
    channel_uid: 'local-user',
    verify_code: 'test-session',
    channel_extra: ''
  }));
  assert.equal(loginMsg.err, undefined);
  const loginDecoded = await decodeEtf(Buffer.isBuffer(loginMsg.data) ? loginMsg.data : Buffer.from(loginMsg.data, 'base64'));
  assert.equal(loginDecoded[0], 1);
  const loginMods = new Map(loginDecoded[2].value);
  const mod141 = loginMods.get(SOUL_TRIAL_MODULE_ID);
  assert.ok(mod141 && Array.isArray(mod141) && mod141.length === 2, 'Module 141 must be a 2-slot ETF list');
  const slotBuf = slot => Buffer.isBuffer(slot) ? slot : Buffer.from(slot?.value ?? slot ?? []);
  const rolePb = codec.unpack('pb_soul_trial_role', slotBuf(mod141[0]));
  assert.equal(rolePb.camps.length, 4);
  assert.equal(Number(rolePb.left_times), 30);
  assert.ok(codec.unpack('pb_soul_trial_poker', slotBuf(mod141[1])));

  // Live 201 request for SoulTrial stage 40001 / fight_tid 1740001
  const fightMsg = await rpc(201, codec.pack('pb_fight_request', {
    fight_tid: 1740001,
    req: encodeEtfInt(40001),
    stm_type: 0
  }));
  assert.equal(fightMsg.err, undefined);
  const fightRsp = codec.unpack('pb_fight_response', bytesOf(fightMsg.data));
  assert.equal(Number(fightRsp.report.tid), 1740001);
  assert.equal(Number(fightRsp.report.type), SOUL_TRIAL_REPORT_TYPE);

  // Settle via 207
  const settleMsg = await rpc(207, codec.pack('pb_fight_settlement_request', {
    fight_type: SOUL_TRIAL_REPORT_TYPE
  }));
  assert.equal(settleMsg.err, undefined);
  const settlePb = codec.unpack('pb_fight_settlement_response', bytesOf(settleMsg.data));
  const stRsp = codec.unpack('pb_soul_trial_fight_rsp', bytesOf(settlePb.stm.stm_data));
  assert.equal(Number(stRsp.camp.camp), 4);
});
