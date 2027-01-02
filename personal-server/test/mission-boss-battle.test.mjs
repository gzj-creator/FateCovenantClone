import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameCodec, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createMissionFightService } from '../game/mission-fight-service.mjs';
import { missionBossBattleConfig, readMissionTables } from '../config/mission-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { hasBit, readRawBitBlock } from '../game/bit-block.mjs';
import { BATTLE_RESULT } from '../game/battle-engine.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';
import { createTaskService } from '../game/task-service.mjs';
import { readGameTables } from '../config/game-tables.mjs';

const codec = createGameCodec();
const missionTables = readMissionTables();
const attributeTables = readAttributeTables();

const OPEN_AT_SEC = Math.floor(Date.parse('2026-12-01T00:00:00+08:00') / 1000);

function setup(t, { missionId = 140202, openedAtSec = OPEN_AT_SEC, nowMs = (OPEN_AT_SEC + 15 * 86400) * 1000, heroLevel = 120, heroStar = 10 } = {}) {
  const fixture = createGameFixture(t, codec, { prefix: 'mission-boss-battle-', serverOpenedAt: openedAtSec });
  let store = fixture.store;
  store.transaction(model => {
    model.state.serverOpenedAt = openedAtSec;
    const modules = new Map(model.state.modules.value);
    const mod8 = modules.get(8);
    const mission = codec.unpack('pb_mission', rawBinary(mod8.value[0]));
    mission.mission_id = String(missionId);
    mod8.value[0] = serializedBinary(codec.pack('pb_mission', mission));
    modules.set(8, mod8);
    model.state.modules.value = [...modules];
    for (const hero of (model.heroInfo?.hero_list ?? [])) {
      hero.lv = heroLevel;
      hero.level = heroLevel;
      hero.star = heroStar;
      hero.stage = 10;
    }
    for (const cell of (model.lineup?.cells ?? [])) {
      cell.lv = heroLevel;
      cell.level = heroLevel;
      cell.stage = 10;
    }
  });
  const makeService = () => createMissionFightService({
    store,
    codec,
    missionTables,
    attributeTables,
    now: () => nowMs,
    playbackEnabled: true
  });
  let service = makeService();
  return {
    get store() { return store; },
    get service() { return service; },
    reopen() {
      store = fixture.open();
      service = makeService();
    }
  };
}

function readMission(store) {
  const mod8 = new Map(store.state().modules.value).get(8);
  return codec.unpack('pb_mission', rawBinary(mod8.value[0]));
}

function resourceAmount(store, tid) {
  return BigInt(store.read().resources.get(String(tid))?.num ?? 0);
}

function buildBossFightWire({ bossTid, fightTid, stmType = 0, isAssistant = false }) {
  const req = codec.pack('mission_fight_req', {
    boss_tid: bossTid,
    ...(isAssistant ? { is_assistant: true } : {})
  });
  return codec.pack('pb_fight_request', {
    fight_tid: String(fightTid),
    stm_type: stmType,
    req
  });
}

test('all 10 MissionTable.Boss rows resolve valid boss encounters with calibrated NPC attrs', () => {
  assert.equal(missionTables.bosses.size, 10);
  for (const [tid, boss] of missionTables.bosses.entries()) {
    const config = missionBossBattleConfig(tid, undefined, undefined, attributeTables);
    assert.ok(config, `Boss ${tid} should resolve`);
    assert.equal(Number(config.fight.tid), Number(boss.fight));
    assert.equal(Number(config.fight.type), 1);
    assert.ok(Array.isArray(config.fight.def_team) && config.fight.def_team.length >= 1);
    const team = config.fightTables.Team.get(config.fight.def_team[0]);
    assert.ok(team, `Boss ${tid} defender team missing`);
    assert.ok(team.npc.includes(Number(boss.show_style)));
    assert.ok(attributeTables.NpcAttr.has(Number(team.team_lv)));
  }
});

test('201->207 mission boss fight (恶龙悬赏) commits clear, boss_bin bit, one-time award, and survives reopen', t => {
  const env = setup(t, { missionId: 140202, heroLevel: 260, heroStar: 5 });
  const beforeDiamonds = resourceAmount(env.store, 101500);
  const beforeItem2002 = resourceAmount(env.store, 2002);

  // Start Boss 1 (fight_tid 100101, boss_tid 1) with async 201->207 contract
  const start = env.service.execute(201, buildBossFightWire({ bossTid: 1, fightTid: 100101, stmType: 0 }));
  const startRsp = codec.unpack('pb_fight_response', start.data);
  assert.equal(Number(startRsp.report.tid), 100101);
  assert.equal(Number(startRsp.report.type), 1);
  assert.equal(Boolean(startRsp.report.finish), false);
  assert.ok(startRsp.report.battle_list.length >= 1);
  assert.ok(startRsp.report.battle_list[0].action_list.length > 0);
  const preview = codec.unpack('mission_to_client', Buffer.from(startRsp.stm.stm_data, 'base64'));
  assert.equal(preview.is_boss, true);
  assert.equal(Number(preview.boss_tid), 1);
  // Before 207 settlement, boss_bin and diamonds have not changed.
  assert.equal(hasBit(readRawBitBlock(readMission(env.store).boss_bin ?? ''), 1), false);
  assert.equal(resourceAmount(env.store, 101500), beforeDiamonds);

  // Settle via 207
  const settle = env.service.execute(207, codec.pack('pb_fight_settlement_request', { fight_type: 1 }));
  const settleRsp = codec.unpack('pb_fight_settlement_response', settle.data);
  const settled = codec.unpack('mission_to_client', Buffer.from(settleRsp.stm.stm_data, 'base64'));
  assert.equal(Number(settleRsp.stm.result), BATTLE_RESULT.WIN);
  assert.equal(settled.is_boss, true);
  assert.equal(Number(settled.boss_tid), 1);
  assert.equal(Number(settled.boss_pass_item?.key), 1);
  assert.equal(settle.pushes[0].type, 8801);
  assert.equal(codec.unpack('pb_mission_boss_pass_item', settle.pushes[0].data).value, 1);
  assert.ok(Number(settled.boss_pass_item?.value) >= 1);
  assert.equal(hasBit(readRawBitBlock(settled.mission?.boss_bin ?? ''), 1), true);
  assert.equal(String(settled.mission?.mission_id), '140202');

  // Verify persisted module 8, rewards, and reward_claims
  assert.equal(hasBit(readRawBitBlock(readMission(env.store).boss_bin ?? ''), 1), true);
  assert.equal(resourceAmount(env.store, 101500), beforeDiamonds + 100n);
  assert.equal(resourceAmount(env.store, 2002), beforeItem2002 + 5n);
  const clearRows = env.store.inspect(db => db.prepare("SELECT claim_key FROM reward_claims WHERE claim_type='mission_boss_clear'").all());
  assert.deepEqual(clearRows.map(r => r.claim_key), ['1']);

  // Re-fighting Boss 1 succeeds but does NOT duplicate first-clear rewards
  env.service.execute(201, buildBossFightWire({ bossTid: 1, fightTid: 100101, stmType: 0 }));
  const secondSettle = env.service.execute(207, codec.pack('pb_fight_settlement_request', { fight_type: 1 }));
  assert.deepEqual(secondSettle.pushes, []);
  const secondDecoded = codec.unpack('mission_to_client', Buffer.from(
    codec.unpack('pb_fight_settlement_response', secondSettle.data).stm.stm_data, 'base64'
  ));
  assert.equal((secondDecoded.res?.changes ?? []).length, 0);
  assert.equal(resourceAmount(env.store, 101500), beforeDiamonds + 100n);

  // Reopen DB preserves boss_bin
  env.reopen();
  assert.equal(hasBit(readRawBitBlock(readMission(env.store).boss_bin ?? ''), 1), true);
  assert.equal(String(readMission(env.store).mission_id), '140202');
});

test('201 mission boss fight supports sync settlement (stm_type=1) and enforces gates', t => {
  // Chapter 3 < open_chapter 8 rejects Boss 1
  const lockedCh = setup(t, { missionId: 30201 });
  assert.throws(
    () => lockedCh.service.execute(201, buildBossFightWire({ bossTid: 1, fightTid: 100101 })),
    error => error.code === 5
  );

  // Day 1 < open_server_day 2 rejects Boss 2
  const lockedDay = setup(t, { missionId: 140202, nowMs: OPEN_AT_SEC * 1000 + 3600 * 1000 });
  assert.throws(
    () => lockedDay.service.execute(201, buildBossFightWire({ bossTid: 2, fightTid: 100201 })),
    error => error.code === 5
  );

  // Fight tid mismatch, unknown boss, and assistant flag reject with code 5
  const env = setup(t, { missionId: 140202, heroLevel: 260, heroStar: 5 });
  assert.throws(
    () => env.service.execute(201, buildBossFightWire({ bossTid: 1, fightTid: 100201 })),
    error => error.code === 5
  );
  assert.throws(
    () => env.service.execute(201, buildBossFightWire({ bossTid: 99, fightTid: 100101 })),
    error => error.code === 5
  );
  assert.throws(
    () => env.service.execute(201, buildBossFightWire({ bossTid: 1, fightTid: 100101, isAssistant: true })),
    error => error.code === 5
  );

  // Sync settlement (stm_type=1) commits immediately on 201
  const tasks = createTaskService({ store: env.store, codec, tables: readGameTables() });
  assert.throws(() => tasks.execute(9010, 10130), /not complete/);
  const syncRes = env.service.execute(201, buildBossFightWire({ bossTid: 2, fightTid: 100201, stmType: 1 }));
  assert.equal(tasks.execute(9010, 10130).value.task.receive_tid, 10130);
  assert.equal(tasks.execute(9010, 10130).value.res_change.changes.length, 0);
  assert.throws(() => tasks.execute(9010, 10158), /not complete/);
  const syncRsp = codec.unpack('pb_fight_response', syncRes.data);
  assert.equal(Boolean(syncRsp.report.finish), true);
  assert.equal(hasBit(readRawBitBlock(readMission(env.store).boss_bin ?? ''), 2), true);
});

test('201->207 mission boss loss leaves boss_bin and rewards untouched and accepts live captured payload shape', t => {
  const env = setup(t, { missionId: 140202, heroLevel: 1, heroStar: 1 });
  const beforeDiamonds = resourceAmount(env.store, 101500);
  // Real captured 201 payload prefix from realm 1 events.jsonl (2026-12-24T13:21:01Z, seq 42):
  // bytes 0..7 are field 1 (fight_tid=100101) + field 4 (req=0x28 0x01 = mission_fight_req{boss_tid:1}).
  const capturedPrefix = Buffer.from(
    'CIWOBiICKAEqNxIHEAEIicz2ARIGEAIIyb4/EgcQAwiR0rMCEgcQBAjJ0LMCEgcQBQjlz7MCEgcQBgjlxrkBCA==',
    'base64'
  ).subarray(0, 8);
  const captured = codec.unpack('pb_fight_request', capturedPrefix);
  assert.equal(Number(captured.fight_tid), 100101);
  const inner = codec.unpack('mission_fight_req', Buffer.from(captured.req, 'base64'));
  assert.equal(Number(inner.boss_tid), 1);
  assert.equal(Number(inner.mission_id ?? 0), 0);

  env.service.execute(201, buildBossFightWire({ bossTid: 1, fightTid: 100101, stmType: 0 }));
  const settle = env.service.execute(207, codec.pack('pb_fight_settlement_request', { fight_type: 1 }));
  const settleRsp = codec.unpack('pb_fight_settlement_response', settle.data);
  assert.equal(Number(settleRsp.stm.result), BATTLE_RESULT.LOSS);
  assert.equal(hasBit(readRawBitBlock(readMission(env.store).boss_bin ?? ''), 1), false);
  assert.equal(resourceAmount(env.store, 101500), beforeDiamonds);
});
