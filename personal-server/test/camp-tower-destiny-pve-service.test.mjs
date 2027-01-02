import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, decodeEtf, encodeEtfInteger } from '../protocol/game-codec.mjs';
import { createCampTowerService } from '../game/camp-tower-service.mjs';
import { createDestinyPveService, corridorWindow } from '../game/destiny-pve-service.mjs';
import { readCampTowerTables, readDestinyPveTables } from '../config/dungeon-activity-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { simulateBattle } from '../game/battle-engine.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';

const codec = createGameCodec();
const campTables = readCampTowerTables();
const destinyTables = readDestinyPveTables();
const gameTables = readGameTables();
const FIXED_NOW = 1792792800000;
const firstRow = campTables.firstPass.values().next().value;

function unit(id, team, overrides = {}) {
  return {
    id, role: 1010101, profession: 1, loc: 1, abilityId: 1, activeAbilityId: 1,
    maxHp: 1000, attack: 100, defense: 10, speed: 100, initialEnergy: 500, ...overrides
  };
}

function simulation() {
  return simulateBattle({
    attackers: [unit(101, 1, { maxHp: 6000, attack: 4000, speed: 220 })],
    defenders: [unit(201, 2, { maxHp: 1, attack: 1, defense: 0, speed: 1, loc: 2 })],
    seed: 7
  });
}

function setup(t) {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-campdestiny-' });
  let camp = createCampTowerService({ store: fixture.store, codec, tables: campTables, gameTables, now: () => FIXED_NOW });
  let destiny = createDestinyPveService({ store: fixture.store, codec, tables: destinyTables, now: () => FIXED_NOW });
  return {
    get store() { return fixture.store; },
    get camp() { return camp; },
    get destiny() { return destiny; },
    reopen() {
      const store = fixture.open();
      camp = createCampTowerService({ store, codec, tables: campTables, gameTables, now: () => FIXED_NOW });
      destiny = createDestinyPveService({ store, codec, tables: destinyTables, now: () => FIXED_NOW });
      return { store, camp, destiny };
    }
  };
}

test('93602 pays the personal first award once and survives a reopen', async t => {
  const { camp, reopen } = setup(t);
  await assert.rejects(camp.firstAward({ first_tid: firstRow.tid }), /not reached/);
  await camp.recordPass({ firstTid: firstRow.tid, level: firstRow.level, simulation: simulation() });
  const result = await camp.firstAward({ first_tid: firstRow.tid });
  const packet = codec.unpack('pb_camp_tower_first_award_rsp', result.data);
  assert.ok(packet.res_change.changes.length > 0);
  assert.ok(packet.camp_tower_data.first_award.length > 0);
  await assert.rejects(camp.firstAward({ first_tid: firstRow.tid }), /already received/);
  const { camp: reopened } = reopen();
  await assert.rejects(reopened.firstAward({ first_tid: firstRow.tid }), /already received/);
  await assert.rejects(reopened.firstAward({ first_tid: 999999 }), /configuration/);
});

test('93601 pays the cross award and 93603 lists authoritative passes', async t => {
  const { camp } = setup(t);
  await camp.recordPass({ firstTid: firstRow.tid, level: firstRow.level, simulation: simulation() });
  const cross = await camp.crossAward({ first_tid: firstRow.tid });
  assert.ok(codec.unpack('pb_camp_tower_cross_award_rsp', cross.data).res_change.changes.length > 0);
  await assert.rejects(camp.crossAward({ first_tid: firstRow.tid }), /already received/);
  const list = await camp.firstPassList();
  const packet = codec.unpack('pb_camp_tower_get_first_pass_list_rsp', list.data);
  assert.equal(packet.pb_camp_tower_pass_list.length, 1);
  assert.equal(packet.pb_camp_tower_pass_list[0].id, firstRow.tid);
  assert.equal(packet.pb_camp_tower_pass_list[0].total_level, firstRow.level);
});

test('recordPass only advances on a real winning simulation', async t => {
  const { camp } = setup(t);
  const lost = await camp.recordPass({ firstTid: firstRow.tid, level: firstRow.level, simulation: simulateBattle({
    attackers: [unit(101, 1, { maxHp: 50, attack: 1, defense: 0, speed: 1 })],
    defenders: [unit(201, 2, { maxHp: 50000, attack: 4000, defense: 100, speed: 220, loc: 2 })],
    seed: 7
  }) });
  assert.equal(lost.value.won, false);
  assert.equal(camp.state(100001).passes[String(firstRow.tid)], undefined);
  await assert.rejects(camp.recordPass({ firstTid: firstRow.tid, level: firstRow.level }), /battle engine simulation/);
});

test('104702 reports legacy layer info and 104701 rejects inactive periods', async t => {
  const { destiny } = setup(t);
  const layer = Math.min(...destinyTables.layers.keys());
  await assert.rejects(destiny.fight(), /inactive/);
  await assert.rejects(destiny.layerInfo({ layer_list: [] }), /empty/);
  const empty = await destiny.layerInfo({ layer_list: [layer] });
  const emptyPacket = codec.unpack('pb_destiny_pve_layer_info_rsq', empty.data);
  // proto3 omits a zero default count on the wire.
  assert.equal(Number(emptyPacket.layer_info_list[0].count ?? 0), 0);
  await destiny.recordPass({ layer, simulation: simulation(), power: 12345 });
  const passed = codec.unpack('pb_destiny_pve_layer_info_rsq', (await destiny.layerInfo({ layer_list: [layer] })).data);
  assert.equal(Number(passed.layer_info_list[0].count), 1);
  assert.equal(Number(passed.layer_info_list[0].power), 12345);
});

test('corridor renewal isolates reused IDs, emits both login blocks and simulates the shipped encounter', async t => {
  const serverOpenedAt = Date.parse('2026-11-21T05:00:00+08:00') / 1000;
  let at = Date.parse('2026-12-14T10:00:00+08:00');
  const { store } = createGameFixture(t, codec, { serverOpenedAt });
  const service = createDestinyPveService({ store, codec, now: () => at, serverOpenedAt });
  const activity = {};
  const login = () => service.synchronizeLogin(activity, at / 1000);
  const first = login();
  assert.equal(corridorWindow(first.start - 1, serverOpenedAt), null);
  assert.equal(corridorWindow(first.start, first.start), null);
  assert.equal(corridorWindow(first.end, serverOpenedAt).id, 181029);
  assert.equal(corridorWindow(first.end + 1209600, serverOpenedAt).id, 181030);
  assert.equal(first.id, 181028);
  const player = { data_list: [] }, server = { act_stage_list: [] };
  service.synchronizeFrame(player, server, first);
  assert.equal(first.end - first.start, 1209600);
  assert.deepEqual(player.data_list[0].module_login_data, activity.act_list[0].module_login_data);
  assert.equal(server.act_stage_list[0].end_time, first.end);
  await assert.rejects(service.fight({ activity_id: 181029 }), /inactive/);
  const result = await service.execute(104701, { activity_id: first.id });
  const reply = codec.unpack('pb_destiny_pve_fight_rsp', result.data);
  assert.equal(reply.reports[0].tid, '12030001');
  assert.ok(reply.reports[0].battle_list.length);
  assert.equal(Number(reply.role_info.layer ?? 0), reply.is_win ? 1 : 0);
  const seed = state => store.inspect(db => db.prepare(
    'UPDATE dungeon_activity_state SET state_json=? WHERE activity=?'
  ).run(JSON.stringify(state), first.key));
  seed({ layer: 0, failures: 49, since: first.start });
  const loss = await service.fight({ activity_id: first.id });
  assert.equal(loss.value.won, false);
  await assert.rejects(service.fight({ activity_id: first.id }), /cooldown/);
  at += 900000;
  assert.equal(Number(codec.unpack('pb_destiny_pve_role', login().payload.subarray(6)).cd_time ?? 0), 0);
  seed({ layer: 299 });
  const last = await service.fight({ activity_id: first.id });
  assert.equal(codec.unpack('pb_destiny_pve_fight_rsp', last.data).reports[0].tid, '12030100');
  seed({ layer: 300 });
  await assert.rejects(service.fight({ activity_id: first.id }), /final layer/);
  at += 3 * 1209600000;
  const reused = login();
  assert.equal(reused.id, first.id);
  assert.notEqual(reused.key, first.key);
  assert.equal(activity.act_list.length, 1);
  assert.equal(Number(codec.unpack('pb_destiny_pve_role', reused.payload.subarray(6)).layer ?? 0), 0);
});

test('corridor win commits rewards and first pass together, encoding failure rolls both back', async t => {
  const serverOpenedAt = 1795208400;
  const { store } = createGameFixture(t, codec, { serverOpenedAt });
  const tables = structuredClone(destinyTables);
  tables.const.fight_attr_list = [[1, 1], [2, 1], [24, 0], [25, 0]];
  const options = { store, tables, serverOpenedAt, now: () => 1798000000000 };
  const broken = createDestinyPveService({ ...options, codec: {
    ...codec, pack(name, value) {
      if (name === 'pb_destiny_pve_fight_rsp') throw new Error('encode failure');
      return codec.pack(name, value);
    }
  } });
  const req = { activity_id: 181028 };
  const before = store.read().resources;
  await assert.rejects(broken.fight(req), /encode failure/);
  assert.deepEqual(store.read().resources, before);
  const service = createDestinyPveService({ ...options, codec });
  const response = codec.unpack('pb_destiny_pve_fight_rsp', (await service.fight(req)).data);
  assert.equal(response.is_win, true);
  assert.equal(response.role_info.layer, '1');
  assert.equal(response.res.changes.length, 3);
  const query = await service.layerInfo({ layer_list: [1] });
  const pass = codec.unpack('pb_destiny_pve_layer_info_rsq', query.data).layer_info_list[0];
  assert.equal(pass.count, '1');
  assert.ok(pass.lineup_list[0].team_list[0].fighter_list.length);
  assert.ok(pass.hero_list.some(h => h.uid === pass.lineup_list[0].team_list[0].fighter_list[0].hero_id));
});

test('all 300 v4 layers resolve their three defender teams, rewards and first passes', async t => {
  const serverOpenedAt = 1795208400;
  const fixture = createGameFixture(t, codec, { serverOpenedAt });
  const tables = structuredClone(destinyTables);
  // Isolate the victory path from roster strength. Keep all original teams and rewards.
  tables.const.fight_attr_list = [[1, 100], [2, 1], [24, 0], [25, 0]];
  fixture.store.transaction(model => {
    for (const hero of model.heroInfo.hero_list) {
      hero.level = 500;
      hero.star = 10;
      hero.breakthrough_level = 5;
    }
  });
  let at = 1798000000000;
  const service = createDestinyPveService({ store: fixture.store, codec, tables, serverOpenedAt, now: () => at });
  for (let layer = 1; layer <= 300; layer++) {
    const row = tables.layers.get(400 + layer);
    const reply = await service.execute(104701, { activity_id: 181028 });
    const packet = codec.unpack('pb_destiny_pve_fight_rsp', reply.data);
    assert.equal(Number(packet.role_info.layer), layer, `layer ${layer}`);
    assert.equal(Number(packet.reports[0].tid), row.fight_id);
    assert.equal(packet.reports[0].battle_list.length, 3);
    const hp = [1, 2, 3].map(index => packet.server_info.npc_attr_list
      .find(npc => npc.team_index === index).fixed_attr_list.find(attr => attr.key === 1).value);
    assert.deepEqual(hp.map(Number), [10000, 8800, 7500].map(rate => Math.floor(100 * row.custom_power_rate * rate / 1e8)));
    assert.equal(packet.res.changes.length, row.layer_award.filter(([id]) => id > 0).length);
    at += 1000;
  }
  const all = codec.unpack('pb_destiny_pve_layer_info_rsq', (await service.layerInfo({})).data);
  assert.equal(all.layer_info_list.length, 300);
  assert.ok(all.layer_info_list.every(row => Number(row.count) === 1));
  await assert.rejects(service.fight({ activity_id: 181028 }), /final layer/);
});

test('a SQLite failure rolls back the camp tower award and an encoding failure the state', async t => {
  const { store, camp } = setup(t);
  camp.state(100001);
  await camp.recordPass({ firstTid: firstRow.tid, level: firstRow.level, simulation: simulation() });
  const rewardTid = firstRow.first_pass_award[0][0];
  const before = BigInt(store.read().resources.get(String(rewardTid))?.num ?? 0);
  store.inspect(db => db.exec("CREATE TRIGGER camp_first_boom BEFORE INSERT ON dungeon_activity_claims WHEN NEW.claim_type='camp_tower_first_award' BEGIN SELECT RAISE(ABORT, 'boom'); END"));
  await assert.rejects(camp.firstAward({ first_tid: firstRow.tid }), /boom/);
  assert.equal(BigInt(store.read().resources.get(String(rewardTid))?.num ?? 0), before);
  store.inspect(db => db.exec('DROP TRIGGER camp_first_boom'));
  const failingCodec = {
    pack(schema, value) { if (schema === 'pb_camp_tower_first_award_rsp') throw new Error('encode failed'); return codec.pack(schema, value); },
    unpack: (schema, bytes) => codec.unpack(schema, bytes)
  };
  const failing = createCampTowerService({ store, codec: failingCodec, tables: campTables, gameTables, now: () => FIXED_NOW });
  await assert.rejects(failing.firstAward({ first_tid: firstRow.tid }), /encode failed/);
  assert.equal(BigInt(store.read().resources.get(String(rewardTid))?.num ?? 0), before);
  assert.ok((await camp.firstAward({ first_tid: firstRow.tid })).value.changes.length > 0);
});

test('gateway routes 93602, 93603, 104702 and the renewed 104701 on a temporary port', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-campdestiny-gateway-'));
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: 1792789200,
    seedInitialGuild: true,
    now: () => Date.parse('2026-12-23T10:00:00+08:00'),
    random: () => 0
  });
  let socket;
  t.after(async () => { socket?.destroy(); await game.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const seeder = createCampTowerService({ store: game.store, codec, tables: campTables, gameTables, now: () => FIXED_NOW });
  await seeder.recordPass({ firstTid: firstRow.tid, level: firstRow.level, simulation: simulation() });
  const layer = Math.min(...destinyTables.layers.keys());

  const address = await game.listen(0);
  socket = net.connect(address.port, '127.0.0.1');
  const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 }), queue = [], waiters = [];
  socket.on('data', chunk => { for (const data of decoder.push(chunk)) { if (waiters.length) waiters.shift()(data); else queue.push(data); } });
  const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Gateway response timeout')), 5000);
    waiters.push(data => { clearTimeout(timer); resolve(data); });
  });
  const send = payload => socket.write(encodeGameFrame(payload));
  await once(socket, 'connect');
  send(Buffer.from('verify'));
  const parsed = parseServerChallenge(await next()), key = 'ClientKey1234567';
  send(Buffer.concat([Buffer.from(key), localAesBeforeFinal(parsed.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }), parsed.rawFlags, Buffer.from('1.55.090365')]));
  const request = async (type, seq, data) => { send(codec.pack('pb_c2s', { type, seq, data })); return codec.unpack('pb_s2c', await next()); };
  const login = await request(909103, 1, codec.pack('login', { server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: '' }));
  assert.equal((await decodeEtf(Buffer.from(login.data, 'base64')))[0], 1);

  const awarded = await request(93602, 2, codec.pack('pb_camp_tower_first_award_req', { first_tid: firstRow.tid }));
  assert.equal(awarded.err, undefined);
  assert.ok(codec.unpack('pb_camp_tower_first_award_rsp', Buffer.from(awarded.data, 'base64')).res_change.changes.length > 0);
  const list = await request(93603, 3, Buffer.alloc(0));
  assert.equal(codec.unpack('pb_camp_tower_get_first_pass_list_rsp', Buffer.from(list.data, 'base64')).pb_camp_tower_pass_list.length, 1);
  const info = await request(104702, 4, codec.pack('pb_destiny_pve_layer_info_req', { layer_list: [layer] }));
  assert.equal(info.err, undefined);
  assert.equal(codec.unpack('pb_destiny_pve_layer_info_rsq', Buffer.from(info.data, 'base64')).layer_info_list[0].layer, String(layer));
  game.store.transaction(model => { model.state.rolePower = { ...model.state.rolePower, power: 123456 }; });
  const empty = await request(104702, 40, codec.pack('pb_destiny_pve_layer_info_req', { layer_list: [] }));
  assert.equal(empty.err, undefined);
  const update = codec.unpack('pb_s2c', await next());
  assert.equal(update.type, 10301);
  const server = codec.unpack('pb_destiny_pve_server', Buffer.from(update.data, 'base64'));
  assert.equal(Number(server.power), 123456);
  assert.deepEqual(server.layer_info_list, []);
  const fight = await request(104701, 5, codec.pack('pb_destiny_pve_fight_req', { activity_id: 1 }));
  assert.equal(fight.err.err, 5);
  const valid = await request(104701, 6, codec.pack('pb_destiny_pve_fight_req', { activity_id: 181028 }));
  assert.equal(valid.err, undefined);
  assert.ok(codec.unpack('pb_destiny_pve_fight_rsp', Buffer.from(valid.data, 'base64')).reports[0].battle_list.length);
  const start = await request(201, 7, codec.pack('pb_fight_request', {
    fight_tid: 12030001, req: codec.pack('pb_destiny_pve_fight_req', { activity_id: 181028 })
  }));
  assert.equal(start.err, undefined);
  const report = codec.unpack('pb_fight_response', Buffer.from(start.data, 'base64')).report;
  assert.equal(report.type, 137);
  const finish = async seq => {
    const result = await request(207, seq, codec.pack('pb_fight_settlement_request', { fight_type: 137 }));
    assert.equal(result.err, undefined);
    return codec.unpack('pb_fight_settlement_response', Buffer.from(result.data, 'base64')).stm;
  };
  const stm = await finish(8);
  assert.deepEqual(await finish(9), stm);
  const payload = codec.unpack('pb_destiny_pve_fight_rsp', Buffer.from(stm.stm_data, 'base64'));
  assert.equal(payload.reports[0].id, report.id);
  assert.equal(Number(payload.role_info.fight_count), 2);
  const map = await request(75001, 10, codec.pack('pb_realtime_enter_map_req', { map_id: 90000114 }));
  assert.equal(map.err, undefined);
  const entry = codec.unpack('pb_realtime_enter_map_back', Buffer.from(map.data, 'base64'));
  const self = entry.role_list.find(row => String(row.id) === String(game.store.state().roleId));
  assert.equal(self.type ?? 0, 0);
  assert.equal(self.state, 1);
  assert.equal(self.loc_index, 10027);
  assert.ok(self.extra_data);
  const moved = await request(75004, 40, codec.pack('pb_realtime_map_role_move_req', {
    map_id: 90000114, dest_loc: 30024, point: ['10', '20']
  }));
  assert.equal(moved.err, undefined);
  const push = codec.unpack('pb_s2c', await next());
  assert.equal(push.type, 4104);
  const updates = codec.unpack('pb_realtime_map_update_node_back_list', Buffer.from(push.data, 'base64'));
  const [mapUpdate] = updates.update_list;
  assert.equal(Number(mapUpdate.map_id), 90000114);
  const [nodeUpdate] = mapUpdate.update_infos;
  assert.equal(nodeUpdate.update_type, 2);
  const movement = codec.unpack('pb_realtime_map_node_move_back', Buffer.from(nodeUpdate.extra_data, 'base64'));
  assert.equal(movement.node_id, self.id);
  assert.equal(movement.loc_index, 30024);
  assert.deepEqual(movement.point, ['10', '20']);
  const pre = codec.unpack('pb_guild_explore_enter_pre_back', Buffer.from(entry.func_data, 'base64')).pre_person;
  const node = pre.monster_list.find(row => row.map_node_id === 30017);
  const challenge = codec.pack('pb_fight_request', { fight_tid: 8300004, req: encodeEtfInteger(node.map_node_id) });
  const first = await request(201, 11, challenge);
  assert.equal(first.err, undefined);
  const firstFightRsp = codec.unpack('pb_fight_response', Buffer.from(first.data, 'base64'));
  assert.ok(firstFightRsp.stm, 'GuildExplore 201 must include stm for exit=false fights');
  assert.equal(firstFightRsp.stm.result, firstFightRsp.report.final_result);
  assert.equal((await request(201, 12, challenge)).data, first.data);
  const settle = await request(207, 13, codec.pack('pb_fight_settlement_request', { fight_type: 81 }));
  assert.equal(settle.err, undefined);
  const guildStm = codec.unpack('pb_fight_settlement_response', Buffer.from(settle.data, 'base64')).stm;
  const monster = codec.unpack('pb_guild_explore_atk_monster', Buffer.from(guildStm.stm_data, 'base64'));
  assert.equal(monster.res.changes.find(row => Number(row.tid) === 100032900).diff_num, '-10');
  assert.equal(game.store.read().resources.get('100032900').num, '40');
});
