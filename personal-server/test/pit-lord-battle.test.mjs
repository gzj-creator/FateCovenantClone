import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, encodeEtf, rawBinary } from '../protocol/game-codec.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';
import { createPitLordService, PIT_LORD_MODULE_ID, PIT_LORD_BOARD_RANK_IDS } from '../game/pit-lord-service.mjs';
import { createPitLordBattle, PIT_LORD_REPORT_TYPE, decodePitLordReqLevelId } from '../game/pit-lord-battle.mjs';
import { createMissionFightService } from '../game/mission-fight-service.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readPitLordTables } from '../config/pit-lord-tables.mjs';
import { readPitLordFightTables } from '../config/pit-lord-fight-tables.mjs';
import { gameDayIndex } from '../game/time.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const pitLordTables = readPitLordTables();
const pitLordFightTables = readPitLordFightTables();
const NOW = 1796550000000;

function bytesOf(value) {
  if (!value) return Buffer.alloc(0);
  return Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'base64');
}

test('PitLordFightTable contains all 32 PitLord fights and decodes ETF level request', async () => {
  assert.equal(pitLordFightTables.Fight.size, 32);
  assert.equal(pitLordFightTables.Team.size, 32);
  for (const level of pitLordTables.levels.values()) {
    const fight = pitLordFightTables.Fight.get(Number(level.fight_tid));
    assert.ok(fight, `Missing fight ${level.fight_tid} for level ${level.tid}`);
    assert.equal(Number(fight.type), PIT_LORD_REPORT_TYPE);
  }
  const req2001 = await encodeEtf(2001);
  assert.equal(decodePitLordReqLevelId(req2001), 2001);
});

test('PitLord battle 201 -> 207 computes damage, updates state/ranks, advances level on kill, and persists', async t => {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-pitlord-battle-' });
  const pitLord = createPitLordService({
    store: fixture.store,
    codec,
    gameTables: tables,
    serverOpenedAt: Math.floor(NOW / 1000) - 86400 * 5,
    now: () => NOW
  });
  const pitLordBattle = createPitLordBattle({
    store: fixture.store,
    codec,
    pitLord,
    now: () => NOW
  });
  const fightService = createMissionFightService({
    store: fixture.store,
    codec,
    gameTables: tables,
    now: () => NOW,
    playbackEnabled: true,
    pitLordBattle
  });

  // Initial login payload has all 4 lords [1001, 2001, 3001, 4001]
  const initialSys = codec.unpack('pb_pit_lord_sys', pitLord.loginPayload(fixture.store.state().roleId));
  assert.deepEqual(initialSys.lords.map(row => row.level_id), [1001, 2001, 3001, 4001]);

  // Locked level 2002 is rejected
  const lockedReq = codec.pack('pb_fight_request', {
    fight_tid: 9500010,
    req: await encodeEtf(2002),
    stm_type: 0
  });
  assert.throws(() => fightService.execute(201, lockedReq), err => err.code === 5);

  // Start level 2001 (fight_tid 9500009, req = ETF 2001)
  const req2001 = codec.pack('pb_fight_request', {
    fight_tid: 9500009,
    req: await encodeEtf(2001),
    stm_type: 0
  });
  const startRes = await fightService.execute(201, req2001);
  const fightRsp = codec.unpack('pb_fight_response', startRes.data);
  assert.equal(Number(fightRsp.report.tid), 9500009);
  assert.equal(Number(fightRsp.report.type), PIT_LORD_REPORT_TYPE);
  const defenders = fightRsp.report.battle_list[0].fighter_list.filter(f => f.team === 2);
  assert.ok(defenders.length >= 1);
  const totalDefHp = defenders.reduce((sum, f) => sum + Number(f.max_hp), 0);
  assert.equal(totalDefHp, 10000000);

  // Settle via 207
  const settleReq = codec.pack('pb_fight_settlement_request', { fight_type: PIT_LORD_REPORT_TYPE });
  const settleRes = await fightService.execute(207, settleReq);
  const settlePb = codec.unpack('pb_fight_settlement_response', settleRes.data);
  const pitRsp = codec.unpack('pb_pit_lord_fight_rsp', bytesOf(settlePb.stm.stm_data));
  assert.ok(BigInt(pitRsp.turn_damage) > 0n);
  assert.equal(Number(pitRsp.lord.last_fight_day_index), gameDayIndex(Math.floor(NOW / 1000)));
  assert.equal(pitRsp.rank, 1);

  // Idempotent 207 repeat
  const repeatRes = await fightService.execute(207, settleReq);
  assert.deepEqual(repeatRes.data, settleRes.data);

  // Clearing max_hp (10,000,000) grants all 5 progress awards and advances 2001 -> 2002
  const clearResult = pitLord.recordFightResult({ levelId: 2001, turnDamage: 10000000 });
  assert.deepEqual(clearResult.value.award_progress_tid, [200101, 200102, 200103, 200104, 200105]);
  assert.ok(clearResult.value.res.changes.length > 0);
  const lord2 = clearResult.value.lord.lords.find(l => l.level_id === 2002);
  assert.ok(lord2, 'Lord 2 should advance to level 2002');
  assert.equal(lord2.level_max_award, 200105);
  assert.equal(lord2.max_damage, '10000000');

  // Reopen DB and verify persistence + RankTable entries
  fixture.open();
  const reloaded = createPitLordService({
    store: fixture.store,
    codec,
    gameTables: tables,
    serverOpenedAt: Math.floor(NOW / 1000) - 86400 * 5,
    now: () => NOW
  });
  const sysAfter = codec.unpack('pb_pit_lord_sys', reloaded.loginPayload(fixture.store.state().roleId));
  assert.deepEqual(sysAfter.lords.map(l => l.level_id), [1001, 2002, 3001, 4001]);
  for (const rankId of PIT_LORD_BOARD_RANK_IDS) {
    const row = fixture.store.inspect(db =>
      db.prepare('SELECT value FROM rank_entries WHERE rank_id=? AND scope_key=? AND period_key=?')
        .get(rankId, 'server:1', 'persistent')
    );
    assert.equal(row?.value, '10000000', `Rank ${rankId} should persist best damage`);
  }
});

test('PitLord full TCP wiring: login module 530, 201/207 battle, 92804 free award, and 2000 leaderboard', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-pitlord-tcp-'));
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: Math.floor(NOW / 1000) - 86400 * 5,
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
  const request = async (type, data = Buffer.alloc(0)) => {
    const currentSeq = seq++;
    send(codec.pack('pb_c2s', { type, seq: currentSeq, data }));
    while (true) {
      const msg = codec.unpack('pb_s2c', await next());
      if (Number(msg.seq) === currentSeq) return msg;
    }
  };

  const login = await request(909103, codec.pack('login', {
    server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: ''
  }));
  const loginDecoded = await decodeEtf(bytesOf(login.data));
  assert.equal(loginDecoded[0], 1);
  const modMap = new Map(loginDecoded[2].value);
  const mod530Payload = modMap.get(PIT_LORD_MODULE_ID);
  assert.ok(mod530Payload, 'Login response must include Module 530 (PitLordMgr)');
  const sys530 = codec.unpack('pb_pit_lord_sys', Buffer.from(mod530Payload.value ?? mod530Payload));
  assert.deepEqual(sys530.lords.map(l => l.level_id), [1001, 2001, 3001, 4001]);
  assert.equal(String(sys530.free_award ?? 0), '0');

  // 201 fight start + 207 settle over TCP
  const req2001 = codec.pack('pb_fight_request', {
    fight_tid: 9500009,
    req: await encodeEtf(2001),
    stm_type: 0
  });
  const fightRes = await request(201, req2001);
  assert.equal(fightRes.err, undefined);
  const fightRsp = codec.unpack('pb_fight_response', bytesOf(fightRes.data));
  assert.equal(Number(fightRsp.report.type), PIT_LORD_REPORT_TYPE);

  const settleRes = await request(207, codec.pack('pb_fight_settlement_request', { fight_type: PIT_LORD_REPORT_TYPE }));
  assert.equal(settleRes.err, undefined);
  const settlePb = codec.unpack('pb_fight_settlement_response', bytesOf(settleRes.data));
  const pitRsp = codec.unpack('pb_pit_lord_fight_rsp', bytesOf(settlePb.stm.stm_data));
  assert.ok(BigInt(pitRsp.turn_damage) > 0n);

  // 92804 free award succeeds once, then rejects on repeat
  const freeRes = await request(92804, Buffer.alloc(0));
  assert.equal(freeRes.err, undefined);
  const freeAgain = await request(92804, Buffer.alloc(0));
  assert.equal(freeAgain.err?.err, 5);

  // 2000 PitLord leaderboard query (113 & 228) returns the player's real damage
  for (const rankId of [113, 228]) {
    const rankRes = await request(2000, await encodeEtf([rankId]));
    assert.equal(rankRes.err, undefined);
    const rankPb = codec.unpack('rank_to_client', bytesOf(rankRes.data));
    assert.ok(rankPb.rank_list.length >= 1, `Rank ${rankId} should have player entry`);
    const topObj = codec.unpack('rank_info', bytesOf(rankPb.rank_list[0]));
    assert.equal(String(topObj.value), String(pitRsp.turn_damage));
  }
});
