import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGameCodec, decodeEtf, rawBinary } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { createPeakTowerService, PEAK_TOWER_MODULE } from '../game/peak-tower-service.mjs';
import { createPeakTowerBattle, PEAK_TOWER_REPORT_TYPE } from '../game/peak-tower-battle.mjs';
import { createEliteMissionBattle } from '../game/elite-mission-battle.mjs';
import { createMissionFightService } from '../game/mission-fight-service.mjs';
import { BATTLE_RESULT } from '../game/battle-engine.mjs';
import { createHookService } from '../game/hook-service.mjs';
import { sumStatisticDays } from '../game/activity-vitality.mjs';
import { readGameTables } from '../config/game-tables.mjs';

const codec = createGameCodec();
const capture = JSON.parse(fs.readFileSync(new URL('../fixtures/login-modules.seed.json', import.meta.url)));

function setupStore(t, { heroLevel = 60 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-pt-battle-'));
  const seed = () => ({
    version: 1, roleId: 100001, serverId: 1, createdAt: 1700000000,
    modules: structuredClone(capture.privateFlows.find(x => x.messageId === 'game:tcp-69:s2c:103').decoded[2]),
    rolePb: codec.pack('to_client_role_info', { level: heroLevel, nick_name: Buffer.from('Tower Test') }).toString('base64'),
    guides: {}, lineups: null
  });
  const store = createGameStore({ databasePath: path.join(dir, 'game.sqlite'), seed, codec });
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  store.transaction(model => {
    for (const hero of model.heroInfo.hero_list ?? []) {
      hero.level = heroLevel;
      hero.star = heroLevel >= 50 ? 6 : 1;
    }
  });
  return { dir, store };
}

test('PT1: 1112 returns single ETF integer and 201/207 runs PeakTower layer 1 without elite misclassification', async t => {
  const { store } = setupStore(t, { heroLevel: 80 });
  const peakTower = createPeakTowerService({ store, codec });
  const eliteBattle = createEliteMissionBattle({ store, codec });
  const peakTowerBattle = createPeakTowerBattle({ store, codec, peakTower });
  const fight = createMissionFightService({
    store, codec, playbackEnabled: true, eliteBattle, peakTowerBattle
  });

  // 1. 1112 returns a single ETF integer (0), not a tuple/list
  const avgRes = await peakTower.execute(1112, undefined);
  assert.equal(await decodeEtf(avgRes.data), 0);

  // 2. 201 with fight_tid=1010001 and peak_tower_req{challenge_tid:1} is dispatched to PeakTower, NOT eliteBattle
  const reqBytes = codec.pack('pb_fight_request', {
    fight_tid: '1010001',
    req: codec.pack('peak_tower_req', { challenge_tid: 1 })
  });
  const startRes = await fight.execute(201, reqBytes);
  const fightResp = codec.unpack('pb_fight_response', startRes.data);
  assert.equal(fightResp.report.type, PEAK_TOWER_REPORT_TYPE);
  assert.equal(String(fightResp.report.tid), '1010001');
  assert.equal(Boolean(fightResp.report.finish), false);
  assert.equal(fightResp.report.battle_list.length, 1);
  const defenders = fightResp.report.battle_list[0].fighter_list.filter(fighter => fighter.team === 2);
  assert.deepEqual(defenders.map(fighter => String(fighter.role)), ['3030200', '3030400', '3020400', '2030500', '3030300', '3010200']);
  assert.deepEqual(defenders.map(fighter => fighter.loc), [1, 2, 3, 4, 5, 6]);
  // Layer must NOT advance before 207 settlement
  assert.equal(peakTower.state(100001).layer, 0);

  // 3. 207 settlement with fight_type=3 advances layer on win and returns peak_tower_back
  const settleReq = codec.pack('pb_fight_settlement_request', { fight_type: PEAK_TOWER_REPORT_TYPE });
  const settleRes1 = await fight.execute(207, settleReq);
  const settleResp1 = codec.unpack('pb_fight_settlement_response', settleRes1.data);
  assert.equal(settleResp1.stm.result, BATTLE_RESULT.WIN);
  const ptBack1 = codec.unpack('peak_tower_back', Buffer.from(settleResp1.stm.stm_data, 'base64'));
  assert.equal(ptBack1.peak_tower_data.layer, 1);
  assert.ok((ptBack1.res.changes ?? []).length > 0, 'layer 1 win grants configured pass_award');
  assert.equal(peakTower.state(100001).layer, 1);

  // 4. Module 13 in stored login_modules and loginPayload matches layer 1
  const mod13 = new Map(store.read().state.modules.value).get(PEAK_TOWER_MODULE);
  const unpackedMod13 = codec.unpack('pb_peak_tower_data', rawBinary(mod13));
  assert.equal(unpackedMod13.layer, 1);
  const loginMod13 = codec.unpack('pb_peak_tower_data', rawBinary(peakTower.loginPayload(100001)));
  assert.equal(loginMod13.layer, 1);

  // 5. Duplicate 207 is idempotent (no second layer advance or duplicate reward)
  const settleRes2 = await fight.execute(207, settleReq);
  const settleResp2 = codec.unpack('pb_fight_settlement_response', settleRes2.data);
  assert.equal(codec.unpack('peak_tower_back', Buffer.from(settleResp2.stm.stm_data, 'base64')).peak_tower_data.layer, 1);
  assert.equal(peakTower.state(100001).layer, 1);
});

test('PT1: PeakTower loss in 207 does not advance layer or grant pass_award', async t => {
  const { store } = setupStore(t, { heroLevel: 1 });
  const peakTower = createPeakTowerService({ store, codec });
  const eliteBattle = createEliteMissionBattle({ store, codec });
  const peakTowerBattle = createPeakTowerBattle({ store, codec, peakTower });
  const fight = createMissionFightService({
    store, codec, playbackEnabled: true, eliteBattle, peakTowerBattle
  });

  const reqBytes = codec.pack('pb_fight_request', {
    fight_tid: '1010001',
    req: codec.pack('peak_tower_req', { challenge_tid: 1 })
  });
  await fight.execute(201, reqBytes);
  const settleReq = codec.pack('pb_fight_settlement_request', { fight_type: PEAK_TOWER_REPORT_TYPE });
  const settleRes = await fight.execute(207, settleReq);
  const settleResp = codec.unpack('pb_fight_settlement_response', settleRes.data);
  assert.equal(settleResp.stm.result, BATTLE_RESULT.LOSS);
  const ptBack = codec.unpack('peak_tower_back', Buffer.from(settleResp.stm.stm_data, 'base64'));
  assert.equal(Number(ptBack.peak_tower_data.layer ?? 0), 0);
  assert.equal((ptBack.res.changes ?? []).length, 0);
  assert.equal(peakTower.state(100001).layer, 0);
});

test('PT7: PeakTower win increments CountStatistics slot 9 (expand_id 1 & 2) with 2000 ETF binary push and backfills today clears', async t => {
  const { store } = setupStore(t, { heroLevel: 80 });
  const nowMs = Date.parse('2026-12-27T15:00:00Z');
  const peakTower = createPeakTowerService({ store, codec, now: () => nowMs });
  const eliteBattle = createEliteMissionBattle({ store, codec });
  const peakTowerBattle = createPeakTowerBattle({ store, codec, peakTower, now: () => nowMs });
  const fight = createMissionFightService({
    store, codec, playbackEnabled: true, eliteBattle, peakTowerBattle
  });

  const reqBytes = codec.pack('pb_fight_request', {
    fight_tid: '1010001',
    req: codec.pack('peak_tower_req', { challenge_tid: 1 })
  });
  await fight.execute(201, reqBytes);
  const settleRes = await fight.execute(207, codec.pack('pb_fight_settlement_request', { fight_type: PEAK_TOWER_REPORT_TYPE }));
  const statPush = (settleRes.pushes ?? []).find(p => p.type === 2000);
  assert.ok(statPush, 'PeakTower win must emit 2000 CountStatistics push');
  assert.equal(statPush.data[0], 0x83, '2000 push must be single ETF binary');
  assert.equal(statPush.data[1], 0x6d, '2000 push must be single ETF binary');
  const decodedPush = await decodeEtf(statPush.data);
  const sendList = codec.unpack('pb_count_statics_send_list', Buffer.from(decodedPush.value));
  const slot9 = sendList.data_list.find(d => Number(d.stat_tid) === 9);
  assert.ok(slot9, 'slot 9 must be included in 2000 push');
  assert.deepEqual(slot9.expand_id_list.map(Number), [1, 2]);

  const gameTables = readGameTables();
  const model = store.read();
  const seconds = Math.floor(nowMs / 1000);
  assert.equal(sumStatisticDays({ model, codec, gameTables, slot: 9, id: '1', days: 1, seconds }), 1);
  assert.equal(sumStatisticDays({ model, codec, gameTables, slot: 9, id: '2', days: 1, seconds }), 1);

  // Simulate legacy role that cleared 30 layers today before PT7 (slot 9 empty)
  store.transaction((m, db) => {
    db.prepare('UPDATE peak_tower_state SET layer=30, max_layer=30, max_layer_time=? WHERE role_id=?')
      .run(new Date(nowMs).toISOString(), 100001);
    const mods = new Map(m.state.modules.value);
    mods.set(21, { type: 'list', value: [] });
    m.state.modules.value = [...mods];
  });
  assert.equal(peakTower.ensureTodayStatistics(), true);
  assert.equal(peakTower.ensureTodayStatistics(), false, 'backfill must be idempotent');
  const afterBackfill = store.read();
  assert.equal(sumStatisticDays({ model: afterBackfill, codec, gameTables, slot: 9, id: '2', days: 1, seconds }), 30);
});

test('HK1: HookService persists PeakTower type=10 hook_state so elapsed time and cache_list grow over time', t => {
  const { store } = setupStore(t, { heroLevel: 80 });
  let nowMs = Date.parse('2026-12-27T15:00:00Z');
  const hookService = createHookService({
    store,
    codec,
    peakTowerLayer: () => 65,
    now: () => nowMs
  });

  // First login persists initial hook_state for type 10
  const login1 = codec.unpack('pb_hook_info', hookService.loginPayload());
  const hook10Login1 = login1.hooks.find(h => Number(h.type) === 10);
  assert.ok(hook10Login1, 'loginPayload must include PeakTower hook type=10');
  const initialGatherTime = Number(hook10Login1.last_gather_time);
  assert.equal(initialGatherTime, Math.floor(nowMs / 1000));

  // Advance clock by 3600s and call 78202 preview: last_gather_time stays fixed, last_reap_time advances, awards accumulate
  nowMs += 3600 * 1000;
  const previewRes = hookService.execute(78202, codec.pack('pb_hook_gather_or_preview_req', { type_list: [10] }));
  const preview = codec.unpack('pb_hook_preview_rsp', previewRes.data);
  const hook10Preview = preview.hook.find(h => Number(h.type) === 10);
  assert.equal(Number(hook10Preview.last_gather_time), initialGatherTime, 'preview must NOT reset last_gather_time');
  assert.equal(Number(hook10Preview.last_reap_time), initialGatherTime + 3600);
  assert.ok((preview.award ?? []).length > 0, '1 hour of PeakTower hook must produce awards');
  assert.ok((hook10Preview.cache_list ?? []).length > 0, 'cache_list must contain accrued items');

  // Relogin preserves the same last_gather_time
  const login2 = codec.unpack('pb_hook_info', hookService.loginPayload());
  const hook10Login2 = login2.hooks.find(h => Number(h.type) === 10);
  assert.equal(Number(hook10Login2.last_gather_time), initialGatherTime);
});
