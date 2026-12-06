import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec } from '../protocol/game-codec.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';
import { readDreamTrialFightTables } from '../config/dream-trial-fight-tables.mjs';
import { readMinigameActTables } from '../config/minigame-act-tables.mjs';
import { DREAM_TRIAL_REPORT_TYPE, scoreForDreamTrialDamage } from '../game/dream-trial-battle.mjs';

const codec = createGameCodec();
const OPENED_AT = Math.floor(Date.parse('2026-11-28T05:00:00+08:00') / 1000);
const NOW = Date.parse('2026-12-06T12:00:00+08:00');

test('DreamTrialFightTable loads all 18 Monster fights with Team and Fighter rows', () => {
  const fightTables = readDreamTrialFightTables();
  const dream = readMinigameActTables().dreamTrial;
  assert.equal(dream.Monster.rows.length, 18);
  for (const monster of dream.Monster.rows) {
    const fight = fightTables.Fight.get(Number(monster.fight_tid));
    assert.ok(fight, `missing Fight ${monster.fight_tid}`);
    assert.equal(Number(fight.type), DREAM_TRIAL_REPORT_TYPE);
    for (const teamTid of fight.def_team ?? []) {
      const team = fightTables.Team.get(Number(teamTid));
      assert.ok(team, `missing Team ${teamTid}`);
      for (const loc of team.loc ?? []) {
        assert.ok(fightTables.Fighter.get(Number(teamTid) * 100 + Number(loc)), `missing Fighter ${teamTid}/${loc}`);
      }
    }
  }
  const scored = scoreForDreamTrialDamage(dream, 1, 2000000);
  assert.ok(scored.score >= 50);
  assert.ok(scored.lostHp > 0);
});

test('DreamTrial 201 sync and 201->207 async challenges commit score, damage, awards, and persist over TCP', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-dream-trial-tcp-'));
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    missionFightPlayback: true,
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: OPENED_AT,
    now: () => NOW
  });
  let socket;
  t.after(async () => { socket?.destroy(); await game.close(); fs.rmSync(directory, { recursive: true, force: true }); });

  const address = await game.listen(0);
  socket = net.connect(address.port, '127.0.0.1');
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 2 * 1048576 }), queue = [], waiters = [];
  socket.on('data', chunk => {
    for (const data of decoder.push(chunk)) {
      if (waiters.length) waiters.shift()(data); else queue.push(data);
    }
  });
  const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Gateway response timeout')), 5000);
    waiters.push(data => { clearTimeout(timer); resolve(data); });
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
  const request = async (type, seq, data) => {
    send(codec.pack('pb_c2s', { type, seq, data }));
    return codec.unpack('pb_s2c', await next());
  };

  const login = await request(909103, 1, codec.pack('login', {
    server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: ''
  }));
  assert.equal(login.err, undefined);

  const reqPayload = codec.pack('pb_dream_trial_challenge_boss_req', {
    activity_id: '1024002',
    boss_id: '21'
  });

  // 1) Sync challenge (stm_type = 1, matching live client request)
  const syncFight = await request(201, 2, codec.pack('pb_fight_request', {
    fight_tid: 16010111,
    stm_type: 1,
    req: reqPayload
  }));
  assert.equal(syncFight.err, undefined);
  const syncResp = codec.unpack('pb_fight_response', Buffer.from(syncFight.data, 'base64'));
  assert.equal(syncResp.report.finish, true);
  assert.equal(Number(syncResp.report.type), DREAM_TRIAL_REPORT_TYPE);
  const syncStm = codec.unpack('pb_dream_trial_challenge_boss_rsp', Buffer.from(syncResp.stm.stm_data, 'base64'));
  assert.equal(String(syncStm.activity_id), '1024002');
  assert.equal(Number(syncStm.act_info.challenge_times), 1);
  assert.ok(Number(syncStm.act_info.challenge_score) >= 50);
  assert.ok(Number(syncStm.damage) >= 0);
  assert.ok((syncStm.res?.changes ?? []).length > 0);

  // 2) Async challenge (stm_type = 0 -> 207 settlement)
  const asyncFight = await request(201, 3, codec.pack('pb_fight_request', {
    fight_tid: 16010111,
    stm_type: 0,
    req: reqPayload
  }));
  assert.equal(asyncFight.err, undefined);
  const asyncResp = codec.unpack('pb_fight_response', Buffer.from(asyncFight.data, 'base64'));
  assert.equal(Boolean(asyncResp.report.finish), false);

  const settled = await request(207, 4, codec.pack('pb_fight_settlement_request', {
    fight_type: DREAM_TRIAL_REPORT_TYPE
  }));
  assert.equal(settled.err, undefined);
  const settledResp = codec.unpack('pb_fight_settlement_response', Buffer.from(settled.data, 'base64'));
  const settledStm = codec.unpack('pb_dream_trial_challenge_boss_rsp', Buffer.from(settledResp.stm.stm_data, 'base64'));
  assert.equal(Number(settledStm.act_info.challenge_times), 2);
  assert.ok(Number(settledStm.act_info.challenge_score) > Number(syncStm.act_info.challenge_score));
});
