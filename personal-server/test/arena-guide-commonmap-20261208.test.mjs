import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, encodeEtf, encodeEtfInteger, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { createLocalGame } from '../local-game.mjs';
import { createSeed } from './helpers/game-fixture.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';
import { RANK_IDS } from '../config/rank-tables.mjs';

const codec = createGameCodec();
const OPENED_AT = 1792789200;
const NOW_MS = (OPENED_AT + 3600) * 1000;

function seedDatabase(databasePath) {
  const store = createGameStore({ databasePath, seed: () => createSeed(codec), codec, serverOpenedAt: OPENED_AT });
  store.close();
}

function openGame(databasePath, options = {}) {
  return createLocalGame({
    databasePath,
    statePath: path.join(path.dirname(databasePath), 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: OPENED_AT,
    activityMode: 'all-open',
    now: () => NOW_MS,
    ...options
  });
}

async function connectClient(t, game) {
  const address = await game.listen(0);
  const socket = net.connect(address.port, '127.0.0.1');
  t.after(() => socket.destroy());
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 }), queue = [], waiters = [];
  socket.on('data', chunk => {
    for (const data of decoder.push(chunk)) {
      if (waiters.length) waiters.shift()(data); else queue.push(data);
    }
  });
  const nextFrame = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Gateway response timeout')), 5000);
    waiters.push(data => { clearTimeout(timer); resolve(data); });
  });
  const send = payload => socket.write(encodeGameFrame(payload));
  await once(socket, 'connect');
  send(Buffer.from('verify'));
  const challenge = parseServerChallenge(await nextFrame()), key = 'ClientKey1234567';
  send(Buffer.concat([
    Buffer.from(key),
    localAesBeforeFinal(challenge.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
    challenge.rawFlags,
    Buffer.from('1.55.090365')
  ]));
  const request = async (type, seq, data = Buffer.alloc(0)) => {
    send(codec.pack('pb_c2s', { type, seq, data }));
    for (;;) {
      const reply = codec.unpack('pb_s2c', await nextFrame());
      if (Number(reply.seq ?? 0) === seq) return reply;
    }
  };
  const loginReply = await request(909103, 1, codec.pack('login', {
    server_id: 1,
    channel_uid: 'local-user',
    verify_code: 'test-session',
    channel_extra: ''
  }));
  const payloadOf = reply => Buffer.from(reply.data ?? '', 'base64');
  const errorCode = reply => Number(reply.err?.err ?? reply.err ?? 0);
  assert.equal(errorCode(loginReply), 0);
  return { request, loginReply, payloadOf, errorCode, close: () => socket.destroy() };
}

test('SwapArena 4031 returns 15 slots with self role_id, 201 returns 1-based award_index and updates rank, and Guide 213 checkpoint restores only for established roles', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-guide-'));
  const dbPath = path.join(dir, 'game.sqlite');
  seedDatabase(dbPath);

  const game = openGame(dbPath, { missionFightPlayback: true });
  let game1Closed = false;
  let game2 = null;
  t.after(async () => {
    if (!game1Closed) await game.close();
    if (game2) await game2.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  // Ensure seeded fixture starts without Guide 213 completed.
  game.store.transaction((model, db) => {
    delete model.state.guides['213'];
    db.prepare('DELETE FROM guides WHERE role_id = ? AND process_id = 213').run(model.state.roleId);
    const mods = new Map(model.state.modules.value);
    const raw16 = mods.get(16);
    if (raw16) {
      const g = codec.unpack('pb_guide', rawBinary(raw16));
      g.process_list = (g.process_list ?? []).filter(p => Number(p.process_id) !== 213);
      mods.set(16, serializedBinary(codec.pack('pb_guide', g)));
      model.state.modules.value = [...mods];
    }
  });
  const { request, loginReply, payloadOf, errorCode, close } = await connectClient(t, game);

  // Brand-new role should NOT have Guide 213 auto-completed.
  const loginDecoded = await decodeEtf(payloadOf(loginReply));
  const modMap = new Map(loginDecoded[2].value);
  const guideBefore = codec.unpack('pb_guide', Buffer.from(modMap.get(16).value));
  assert.equal((guideBefore.process_list ?? []).some(d => Number(d.process_id) === 213 && Number(d.key_id) === 213005), false);

  const roleId = String(game.store.state().roleId);

  // 4031 must return 15 match_list entries (Top 10 + 4 challengable + self at slot 15 with self role_id).
  const infoReply = await request(4031, 2);
  assert.equal(errorCode(infoReply), 0);
  const info = codec.unpack('pb_swap_arena_match_toc', payloadOf(infoReply));
  assert.equal(info.match_list.length, 15);
  const selfEntry = info.match_list.find(e => String(e.role_id) === roleId);
  assert.ok(selfEntry, 'match_list must include self entry with role_id');
  const initialRank = Number(selfEntry.rank);
  const target = info.match_list[10]; // index 10 (Lua 11) is the guide-806 target slot
  assert.ok(Number(target.rank) < initialRank, 'slot 11 must be a challengable rank ahead of self');

  // 201 SwapArena fight (fight_tid 5400001, sync stm_type=1)
  const reqBytes = codec.pack('pb_swap_arena_fight_req', {
    rank: Number(target.rank),
    role_id: String(target.role_id ?? '0'),
    is_skip: true
  });
  const fightReply = await request(201, 3, codec.pack('pb_fight_request', {
    fight_tid: 5400001,
    stm_type: 1,
    req: reqBytes
  }));
  assert.equal(errorCode(fightReply), 0);
  const fightRes = codec.unpack('pb_fight_response', payloadOf(fightReply));
  assert.equal(Boolean(fightRes.report?.finish), true);
  assert.deepEqual(Buffer.from(fightRes.report?.req ?? '', 'base64'), reqBytes, 'report.req must preserve pb_swap_arena_fight_req');

  const swapRsp = codec.unpack('pb_swap_arena_fight_toc', Buffer.from(fightRes.stm.stm_data, 'base64'));
  assert.ok(swapRsp.fight_award.award_group.length >= 1, 'fight_award.award_group must be non-empty');
  assert.equal(Number(swapRsp.fight_award.award_index), 1, 'award_index must be Lua 1-based index 1');
  if (Number(fightRes.stm.result) === 1) {
    assert.ok(Number(swapRsp.cur_rank) < initialRank, 'winning must improve cur_rank');
    const afterInfo = codec.unpack('pb_swap_arena_match_toc', payloadOf(await request(4031, 4)));
    assert.equal(afterInfo.match_list.length, 15);
    const updatedSelf = afterInfo.match_list.find(e => String(e.role_id) === roleId);
    assert.ok(updatedSelf);
    assert.equal(Number(updatedSelf.rank), Number(swapRsp.cur_rank));
  }

  // Simulate established role with claimed rank_award and reopen: Guide 213 should be idempotently completed on login.
  game.store.inspect(db => {
    db.prepare('UPDATE swap_arena_state SET fight_times = MAX(fight_times, 1), rank_award = ? WHERE role_id = ?')
      .run('01', Number(roleId));
  });
  close();
  game1Closed = true;
  await game.close();

  game2 = openGame(dbPath);
  const { loginReply: login2, payloadOf: payloadOf2, close: close2 } = await connectClient(t, game2);
  const modMap2 = new Map((await decodeEtf(payloadOf2(login2)))[2].value);
  const guideAfter = codec.unpack('pb_guide', Buffer.from(modMap2.get(16).value));
  assert.equal((guideAfter.process_list ?? []).some(d => Number(d.process_id) === 213 && Number(d.key_id) === 213005), true);
  close2();
});

test('HunterArena 84005 settles immediately without stall and updates leaderboard ranks 60/61', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hunter-arena-'));
  const dbPath = path.join(dir, 'game.sqlite');
  seedDatabase(dbPath);

  const game = openGame(dbPath, { now: () => (OPENED_AT + 5 * 86400) * 1000 });
  game.featureOverrides.set({ serverId: 1, funId: 1066, mode: 'force_open', reason: 'test', operator: 'test' });
  t.after(async () => {
    await game.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { request, payloadOf, errorCode, close } = await connectClient(t, game);

  const fightReply = await request(84005, 2);
  assert.equal(errorCode(fightReply), 0);
  const fightRes = codec.unpack('pb_fight_response', payloadOf(fightReply));
  assert.equal(Boolean(fightRes.report?.finish), true, 'report.finish must be true to prevent client stall');
  const reqStr = Buffer.from(fightRes.report?.req ?? '', 'base64').toString('utf8');
  assert.match(reqStr, /^-\d+$/, 'report.req should carry negative bot enemy id');

  const hunterRsp = codec.unpack('pb_hunter_arena_fight_rsp', Buffer.from(fightRes.stm.stm_data, 'base64'));
  const newScore = Number(hunterRsp.atk_change.new_score);
  assert.notEqual(newScore, Number(hunterRsp.atk_change.old_score), 'score must change after fight');
  assert.equal(Number(hunterRsp.atk_change.new_rank), 1);

  // Verify 2001 (self rank) on RANK_IDS.HUNTER_ARENA_LOCAL (60) reflects newScore and rank 1.
  const roleId = game.store.state().roleId;
  const rankReply = await request(2001, 3, await encodeEtf([RANK_IDS.HUNTER_ARENA_LOCAL, roleId]));
  assert.equal(errorCode(rankReply), 0);
  const selfRank = codec.unpack('rank_info', payloadOf(rankReply));
  assert.equal(Number(selfRank.rank), 1);
  assert.equal(Number(selfRank.value), newScore);
  close();
});

test('CommonMap 90601/90602/90603 initializes PetPlay (map_tid=1), syncs module 160 across reopen, and fails closed for unsupported map_tid', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'common-map-petplay-'));
  const dbPath = path.join(dir, 'game.sqlite');
  seedDatabase(dbPath);

  const game = openGame(dbPath, { missionFightPlayback: true });
  let game1Closed = false;
  let game2 = null;
  t.after(async () => {
    if (!game1Closed) await game.close();
    if (game2) await game2.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { request, payloadOf, errorCode, close } = await connectClient(t, game);

  // Unsupported map_tid still fails closed with code 5.
  const badReply = await request(90601, 2, await encodeEtfInteger(99));
  assert.equal(errorCode(badReply), 5);

  // PetPlay map_tid = 1 succeeds and grants initial award [[807002, 10]] once.
  const initReply = await request(90601, 3, await encodeEtfInteger(1));
  assert.equal(errorCode(initReply), 0);
  const initBack = codec.unpack('pb_common_map_init_back', payloadOf(initReply));
  const master = codec.unpack('pb_pet_play_master', Buffer.from(initBack.fun_bin, 'base64'));
  assert.equal(Number(master.old_play.period), 1);
  assert.equal(Number(master.new_play.period), 1);
  assert.equal(Number(master.old_play.map_index), 1);
  assert.equal(Number(master.new_play.map_index), 1);
  assert.equal(Number(master.old_play.map.x), 8);
  assert.equal(Number(master.old_play.map.y), 40);
  assert.equal(Number(master.new_play.map.x), 8);
  assert.equal(Number(master.new_play.map.y), 40);
  assert.equal(initBack.res.changes.length, 1);

  // Repeat 90601(1) in same week is idempotent and does not re-grant award.
  const initReply2 = await request(90601, 4, await encodeEtfInteger(1));
  assert.equal(errorCode(initReply2), 0);
  const initBack2 = codec.unpack('pb_common_map_init_back', payloadOf(initReply2));
  assert.equal((initBack2.res?.changes ?? []).length, 0);

  // 90602 moves player and persists; 90603 returns updated map_info.
  const trigReply = await request(90602, 5, codec.pack('pb_common_map_node_trigger', {
    map_tid: 1, sub_id: 1, is_line: true, x: 8, y: 39
  }));
  assert.equal(errorCode(trigReply), 0);
  const sweepReply = await request(90603, 6, codec.pack('pb_common_map_sweep_trigger', {
    map_tid: 1, sub_id: 1
  }));
  assert.equal(errorCode(sweepReply), 0);
  const sweepBack = codec.unpack('pb_common_map_sweep_trigger_back', payloadOf(sweepReply));
  assert.equal(Number(sweepBack.map_info.x), 8);
  assert.equal(Number(sweepBack.map_info.y), 39);

  // Reopen and verify login module 160 carries persisted pb_pet_play_master.
  close();
  game1Closed = true;
  await game.close();
  game2 = openGame(dbPath);
  const { loginReply, payloadOf: payloadOf2, close: close2 } = await connectClient(t, game2);
  const modMap = new Map((await decodeEtf(payloadOf2(loginReply)))[2].value);
  const mod160 = codec.unpack('pb_pet_play_master', Buffer.from(modMap.get(160).value));
  assert.equal(Number(mod160.old_play.period), 1);
  assert.equal(Number(mod160.old_play.map.x), 8);
  assert.equal(Number(mod160.old_play.map.y), 39);
  assert.equal(Number(mod160.new_play.period), 1);
  assert.equal(Number(mod160.new_play.map.x), 8);
  assert.equal(Number(mod160.new_play.map.y), 39);
  close2();
});
