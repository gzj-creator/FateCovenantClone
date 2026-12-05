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
