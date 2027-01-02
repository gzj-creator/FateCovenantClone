import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, encodeEtf, rawBinary } from '../protocol/game-codec.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';
import { createWorldBossService, WORLD_BOSS_LOGIN_MODULE_ID } from '../game/world-boss-service.mjs';
import { createWorldBossBattle, DEFAULT_WORLD_BOSS_BATTLE_HP, parseWorldBossFightRequest, sumSimulationDamage, WORLD_BOSS_REPORT_TYPE } from '../game/world-boss-battle.mjs';
import { createItemBoxService } from '../game/item-box-service.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { createMissionFightService } from '../game/mission-fight-service.mjs';
import { readWorldBossTables } from '../config/world-boss-tables.mjs';
import { readWorldBossFightTables } from '../config/world-boss-fight-tables.mjs';
import { readGuildRedEnvelopeTables } from '../config/guild-red-envelope-tables.mjs';
import { GUILD_RED_ENVELOPE_LOGIN_MODULE_ID } from '../game/guild-activity-service.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();

test('WorldBossFightTable contains 9300025-9300027 with type=96 and GuildRedEnvelopeTable loads 128 envelopes', () => {
  const wbTables = readWorldBossTables();
  const wbFightTables = readWorldBossFightTables();
  const reTables = readGuildRedEnvelopeTables();

  assert.equal(wbFightTables.Fight.size, 81);
  assert.ok(wbFightTables.Team.size >= 576);
  for (const ft of [9300025, 9300026, 9300027]) {
    const row = wbFightTables.Fight.get(ft);
    assert.ok(row, `Fight ${ft} missing`);
    assert.equal(Number(row.type), WORLD_BOSS_REPORT_TYPE);
    for (const teamId of row.def_team) {
      assert.ok(wbFightTables.Team.get(Number(teamId)), `Team ${teamId} missing`);
    }
  }
  const parsed = parseWorldBossFightRequest(wbTables, wbFightTables, { fight_tid: 9300027 });
  assert.ok(parsed);
  assert.equal(Number(parsed.boss.tid), 3);
  assert.equal(parseWorldBossFightRequest(wbTables, wbFightTables, { fight_tid: 101 }), null);

  assert.equal(reTables.envelopes.size, 128);
  assert.equal(Number(reTables.constRow.receive_count), 50);
  assert.equal(Number(reTables.envelopes.get(1).total_gold), 100);
});

test('WorldBoss 201/207 battle handles fight_tid=9300027, grants alive_award once per day, and syncs module 164', async t => {
  const serverOpenedAt = Date.parse('2026-11-28T05:00:00+08:00') / 1000;
  const nowMs = Date.parse('2026-12-06T13:25:24.000Z');
  const fixture = createGameFixture(t, codec, { prefix: 'fc-wb-battle-', serverOpenedAt });
  const worldBoss = createWorldBossService({ store: fixture.store, codec, serverOpenedAt, now: () => nowMs });
  const worldBossBattle = createWorldBossBattle({ store: fixture.store, codec, worldBoss, now: () => nowMs });
  const fight = createMissionFightService({
    store: fixture.store,
    codec,
    now: () => nowMs,
    playbackEnabled: true,
    worldBossBattle
  });

  // First attack (day 9 -> boss 3, fight_tid=9300027): effective attack
  const reqBytes = codec.pack('pb_fight_request', { fight_tid: 9300027, stm_type: 0 });
  const startRes = await fight.execute(201, reqBytes);
  const fightRsp = codec.unpack('pb_fight_response', startRes.data);
  assert.equal(Number(fightRsp.report.tid), 9300027);
  assert.equal(Number(fightRsp.report.type), WORLD_BOSS_REPORT_TYPE);
  assert.ok(fightRsp.report.battle_list.length >= 1);
  assert.ok(fightRsp.report.battle_list[0].action_list.length > 0);
  // Defender must use large boss battle HP (not static NpcAttr 94,485)
  const bossDefenders = fightRsp.report.battle_list[0].fighter_list.filter(f => Number(f.team) === 2);
  assert.equal(bossDefenders.length, 1);
  assert.ok(BigInt(bossDefenders[0].max_hp) >= BigInt(DEFAULT_WORLD_BOSS_BATTLE_HP), `expected boss max_hp >= ${DEFAULT_WORLD_BOSS_BATTLE_HP}, got ${bossDefenders[0].max_hp}`);
  assert.ok(BigInt(bossDefenders[0].final_hp) > 0n, 'boss should survive single challenge instead of dying at 94,485 HP');

  const settleReq = codec.pack('pb_fight_settlement_request', { fight_type: WORLD_BOSS_REPORT_TYPE });
  const diamondsBefore = BigInt(fixture.store.read().resources.get('101500')?.num ?? '0');
  const settleRes = await fight.execute(207, settleReq);
  const stmRsp = codec.unpack('pb_fight_settlement_response', settleRes.data);
  const atkBack = codec.unpack('pb_world_boss_atk_back', Buffer.from(stmRsp.stm.stm_data, 'base64'));
  assert.equal(atkBack.is_effect_atk, true);
  assert.equal(Number(atkBack.atk_count.count), 1);
  assert.ok(Number(atkBack.atk_count.flush_time) > 0, 'pb_count_flush must set flush_time (not dropped time field)');
  assert.ok(BigInt(atkBack.max_damage) > 0n);
  // alive_award diamonds are granted to the role, while pb_world_boss_atk_back.res.changes
  // must contain ONLY damage_box items so the settlement "open boxes" button never sends 151 for non-boxes.
  const diamondsAfter = BigInt(fixture.store.read().resources.get('101500')?.num ?? '0');
  assert.equal(diamondsAfter, diamondsBefore + 100n, 'alive_award diamonds must still be granted on effective attack');
  const validBoxTids = new Set([1621200, 1521200, 1511200]);
  for (const ch of atkBack.res?.changes ?? []) {
    assert.ok(validBoxTids.has(Number(ch.tid)), `atk_back.res.changes must only contain damage boxes, got ${ch.tid}`);
  }

  // Second attack same day: non-effective attack (still playable, no duplicate alive_award)
  await fight.execute(201, reqBytes);
  const secondSettle = await fight.execute(207, settleReq);
  const secondBack = codec.unpack('pb_world_boss_atk_back', Buffer.from(codec.unpack('pb_fight_settlement_response', secondSettle.data).stm.stm_data, 'base64'));
  assert.equal(Boolean(secondBack.is_effect_atk), false);
  assert.equal(Number(secondBack.atk_count.count), 1);
  assert.equal((secondBack.res?.changes ?? []).length, 0);

  // Module 164 login payload is synced to model.state.modules as a 2-slot [pb_world_boss_server, pb_world_boss_person] list
  const mod164 = new Map(fixture.store.read().state.modules.value).get(WORLD_BOSS_LOGIN_MODULE_ID);
  assert.ok(mod164 && Array.isArray(mod164.value) && mod164.value.length === 2);
  const serverPb = codec.unpack('pb_world_boss_server', rawBinary(mod164.value[0]));
  const personPb = codec.unpack('pb_world_boss_person', rawBinary(mod164.value[1]));
  assert.equal(Number(serverPb.cur_boss.tid), 3);
  assert.ok(BigInt(serverPb.cur_boss.cur_hp) < BigInt(serverPb.cur_boss.max_hp));
  assert.equal(Number(personPb.period_fight_times), 2);
});

test('Temporary TCP handshake verifies 83104/83102/83101 red envelope and 201/207 world boss 9300027 end-to-end', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-wb-re-tcp-'));
  const serverOpenedAt = Math.floor(Date.parse('2026-11-28T05:00:00+08:00') / 1000);
  const nowMs = Date.parse('2026-12-06T13:25:24.000Z');
  const game = createLocalGame({
    databasePath: path.join(dir, 'game.sqlite'),
    statePath: path.join(dir, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    seedInitialGuild: true,
    missionFightPlayback: true,
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt,
    now: () => nowMs
  });
  const sockets = [];
  t.after(async () => {
    for (const s of sockets) s.destroy();
    await game.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const address = await game.listen(0);

  async function openSession() {
    const socket = net.connect(address.port, '127.0.0.1');
    sockets.push(socket);
    const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 }), queue = [], waiters = [];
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
    let seq = 0;
    const pushes = [];
    const rpc = async (type, data) => {
      const s = ++seq;
      send(codec.pack('pb_c2s', { type, seq: s, data: data ?? Buffer.alloc(0) }));
      while (true) {
        const msg = codec.unpack('pb_s2c', await next());
        if (Number(msg.seq) === s) return msg;
        pushes.push(msg);
      }
    };
    const waitPush = async (pushType, timeoutMs = 2000) => {
      const existing = pushes.findIndex(m => Number(m.type) === pushType);
      if (existing !== -1) return pushes.splice(existing, 1)[0];
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const msg = codec.unpack('pb_s2c', await next());
        if (Number(msg.type) === pushType) return msg;
        pushes.push(msg);
      }
      throw new Error(`Timed out waiting for push ${pushType}`);
    };
    const login = await rpc(909103, codec.pack('login', {
      server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: ''
    }));
    assert.equal(login.err, undefined);
    const decodedLogin = await decodeEtf(Buffer.from(login.data, 'base64'));
    const modules = new Map(decodedLogin[2].value.map(entry => {
      const pair = Array.isArray(entry) ? entry : entry.value;
      return [Number(pair[0]), pair[1]];
    }));
    return { socket, rpc, waitPush, pushes, modules };
  }

  const s1 = await openSession();

  // Verify module 24037 is single binary and module 164 is 2-slot list
  const raw24037 = s1.modules.get(GUILD_RED_ENVELOPE_LOGIN_MODULE_ID);
  assert.ok(raw24037 && !Array.isArray(raw24037), 'module 24037 must be a single binary');
  const loginRE = codec.unpack('pb_client_red_envelope_login', Buffer.from(raw24037.value));
  assert.ok(loginRE.info);

  const raw164 = s1.modules.get(WORLD_BOSS_LOGIN_MODULE_ID);
  const list164 = Array.isArray(raw164) ? raw164 : raw164?.value;
  assert.ok(Array.isArray(list164) && list164.length === 2, 'module 164 must be a 2-slot ETF list');

  // Module 89 must NOT be overwritten by hookService (ModuleTable tid 89 is not
  // HookMgr's login slot; overwriting it corrupts recruitment login data).
  const raw89 = s1.modules.get(89);
  if (raw89 && !Array.isArray(raw89)) {
    assert.notDeepEqual(Buffer.from(raw89.value), codec.pack('pb_hook_info', { hooks: [{ type: 10 }], fast_hooks: [] }));
  }

  // 83104 create red envelope (simulating peak tower milestone sending ETF list [1])
  const createRsp = await s1.rpc(83104, await encodeEtf([1]));
  assert.equal(createRsp.err, undefined);
  const createdInfo = codec.unpack('pb_role_guild_red_envelope', Buffer.from(createRsp.data, 'base64'));
  assert.equal(createdInfo.inactive_envelope.length, 1);
  assert.equal(Number(createdInfo.inactive_envelope[0].tid), 1);

  // 83102 send red envelope and verify 5180 sync_guild_red_envelope_add push is delivered
  const sendRsp = await s1.rpc(83102, await encodeEtf(1));
  assert.equal(sendRsp.err, undefined);
  const addPushFrame = await s1.waitPush(5180);
  const addSync = codec.unpack('pb_guild_red_envelope_add_sync', Buffer.from(addPushFrame.data, 'base64'));
  assert.equal(Number(addSync.envelope.tid), 1);
  assert.equal(Number(addSync.count), 1);
  const completed = await s1.waitPush(6101);
  assert.equal(codec.unpack('pb_guild_active_finish', Buffer.from(completed.data, 'base64')).tid, 4);

  // 201 world boss fight_tid=9300027 + 207 settlement
  const wbStart = await s1.rpc(201, codec.pack('pb_fight_request', { fight_tid: 9300027, stm_type: 0 }));
  assert.equal(wbStart.err, undefined);
  const wbFightRsp = codec.unpack('pb_fight_response', Buffer.from(wbStart.data, 'base64'));
  assert.equal(Number(wbFightRsp.report.tid), 9300027);
  assert.equal(Number(wbFightRsp.report.type), WORLD_BOSS_REPORT_TYPE);

  const wbSettle = await s1.rpc(207, codec.pack('pb_fight_settlement_request', { fight_type: WORLD_BOSS_REPORT_TYPE }));
  assert.equal(wbSettle.err, undefined);
  const wbAtkBack = codec.unpack('pb_world_boss_atk_back', Buffer.from(codec.unpack('pb_fight_settlement_response', Buffer.from(wbSettle.data, 'base64')).stm.stm_data, 'base64'));
  assert.equal(wbAtkBack.is_effect_atk, true);
  assert.equal(Number(wbAtkBack.atk_count.count), 1);

  // Query single-server WorldBoss rank 92 (and cross ranks 187/188) immediately via 2000
  for (const rankId of [92, 187, 188]) {
    const rankRsp = await s1.rpc(2000, await encodeEtf([rankId]));
    assert.equal(rankRsp.err, undefined, `rank ${rankId} must succeed`);
    const board = codec.unpack('rank_to_client', Buffer.from(rankRsp.data, 'base64'));
    assert.equal(Number(board.rank_id), rankId);
    assert.equal(Number(board.self_rank), 1, `player must appear on world boss rank ${rankId}`);
    assert.equal(String(board.self_value), String(wbAtkBack.max_damage));
    assert.equal(board.rank_list.length, 1);
  }
  s1.socket.destroy();

  // Relogin verifies persistence of both module 24037 (active envelope) and module 164 (atk_count=1)
  const s2 = await openSession();
  const guild = codec.unpack('pb_res_guild_login', s2.modules.get(24).value);
  const functions = await decodeEtf(Buffer.from(guild.func_data, 'base64'));
  const active = codec.unpack('pb_role_guild_active', functions.value[1].value[0].value);
  assert.ok(active.active_finish.some(item => item.tid === 4 && item.finish_times === 1));
  const reloginRE = codec.unpack('pb_client_red_envelope_login', Buffer.from(s2.modules.get(GUILD_RED_ENVELOPE_LOGIN_MODULE_ID).value));
  assert.equal(reloginRE.active_red_envelopes.length, 1);
  assert.equal(Number(reloginRE.active_red_envelopes[0].tid), 1);

  const reloginWBMod = s2.modules.get(WORLD_BOSS_LOGIN_MODULE_ID);
  const reloginWBList = Array.isArray(reloginWBMod) ? reloginWBMod : reloginWBMod?.value;
  assert.ok(Array.isArray(reloginWBList) && reloginWBList.length === 2, 'relogin module 164 must be a 2-slot ETF list');
  const reloginWBPerson = codec.unpack('pb_world_boss_person', Buffer.from(reloginWBList[1].value));
  assert.ok(BigInt(reloginWBPerson.max_damage) > 0n);
  assert.equal(Number(reloginWBPerson.atk_count?.count ?? 0), 1);
  assert.ok(Number(reloginWBPerson.atk_count?.flush_time ?? 0) > 0, 'relogin module 164 atk_count.flush_time must be non-zero');

  // 78202 preview & 78201 gather hook rewards (type=10 PeakTower)
  const hookPreview = await s2.rpc(78202, codec.pack('pb_hook_gather_or_preview_req', { type_list: ['10'] }));
  assert.equal(hookPreview.err, undefined);
  const previewRsp = codec.unpack('pb_hook_preview_rsp', Buffer.from(hookPreview.data, 'base64'));
  assert.equal(previewRsp.hook.length, 1);

  const hookGather = await s2.rpc(78201, codec.pack('pb_hook_gather_or_preview_req', { type_list: ['10'] }));
  assert.equal(hookGather.err, undefined);
  const gatherRsp = codec.unpack('pb_hook_gather_rsp', Buffer.from(hookGather.data, 'base64'));
  assert.equal(gatherRsp.hooks.length, 1);

  // 88902 customized assistant modules 8, 10, 53 succeed without code 5
  for (const [tid, schema] of [[8, 'pb_peak_tower_assistant_back'], [10, 'pb_hook_fast_rsp'], [53, 'pb_camp_tower_assist_fight_back']]) {
    const assistRsp = await s2.rpc(88902, codec.pack('pb_assistant_execute_req', { tid }));
    assert.equal(assistRsp.err, undefined, `assistant module ${tid} must not error`);
    const back = codec.unpack('pb_assistant_execute_back', Buffer.from(assistRsp.data, 'base64'));
    const inner = codec.unpack(schema, Buffer.from(back.func_to_client ?? '', 'base64'));
    assert.ok(inner);
  }
});

test('sumSimulationDamage sums battle-engine kind=damage harms against defenders and ignores dodged/attacker hits', () => {
  const sim = {
    defenders: [{ id: 201, maxHp: 94485, hp: 0 }],
    events: [
      { kind: 'damage', id: 1, harms: [{ aimId: 201, srcId: 101, value: 120000, oldHp: 94485, hp: 0 }] },
      { kind: 'damage', id: 2, harms: [{ aimId: 201, srcId: 102, value: 85000, oldHp: 0, hp: 0 }] },
      { kind: 'damage', id: 3, harms: [{ aimId: 201, srcId: 103, value: 50000, dodged: true }] },
      { kind: 'damage', id: 4, harms: [{ aimId: 101, srcId: 201, value: 30000, oldHp: 50000, hp: 20000 }] }
    ]
  };
  assert.equal(sumSimulationDamage(sim), 205000);
});

test('WorldBoss recordFight grants WorldBossTable.Damage boxes on effective attack and resets atkCount next day', async t => {
  const serverOpenedAt = Date.parse('2026-12-27T05:00:00+08:00') / 1000;
  let nowMs = Date.parse('2026-12-27T13:00:00.000Z'); // server day 1 (boss 1)
  const fixture = createGameFixture(t, codec, { prefix: 'fc-wb-boxes-', serverOpenedAt });
  const worldBoss = createWorldBossService({ store: fixture.store, codec, serverOpenedAt, now: () => nowMs });
  const boss1 = worldBoss.tables.bosses.get(1);

  const first = worldBoss.recordFight({ boss: boss1, damage: 10000000 });
  assert.equal(first.value.isEffectAtk, true);
  const diffByTid = new Map(first.value.changes.map(c => [Number(c.tid), Number(c.diff_num)]));
  assert.equal(first.value.changes.length, 3, 'atk_back.res.changes must only contain the 3 damage boxes (no non-box alive_award)');
  assert.equal(diffByTid.get(1621200), 12, 'Boss 1 max damage should grant 12 blue boxes');
  assert.equal(diffByTid.get(1521200), 8, 'Boss 1 max damage should grant 8 purple boxes');
  assert.equal(diffByTid.get(1511200), 4, 'Boss 1 max damage should grant 4 orange boxes');
  // Every entry returned in pb_world_boss_atk_back.res.changes must open cleanly via type 151 (ItemBox)
  const itemBox = createItemBoxService({ store: fixture.store, codec, tables: readGameTables(), heroTables: readHeroTables() });
  for (const ch of first.value.changes) {
    const opened = itemBox.open([{ tid: Number(ch.tid), num: Number(ch.diff_num) }]);
    assert.ok(opened.value.changes.length >= 2, `damage box ${ch.tid} x${ch.diff_num} must open cleanly`);
  }

  // Same day second attack: non-effective attack grants 0 boxes
  const second = worldBoss.recordFight({ boss: boss1, damage: 20000000 });
  assert.equal(second.value.isEffectAtk, false);
  assert.equal(second.value.changes.length, 0);

  // Next server day (same boss 1 period on day 2): atkCount resets and effective attack grants boxes again
  nowMs += 24 * 3600 * 1000;
  const nextDay = worldBoss.recordFight({ boss: boss1, damage: 30000 });
  assert.equal(nextDay.value.isEffectAtk, true);
  const nextDiff = new Map(nextDay.value.changes.map(c => [Number(c.tid), Number(c.diff_num)]));
  assert.equal(nextDiff.get(1621200), 2, '30,000 damage crosses 10k and 20k blue boxes');
  assert.equal(nextDiff.get(1521200), 1, '30,000 damage crosses 30k purple box');
  assert.equal(nextDiff.get(1511200), undefined);
});
