import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createGameCodec, decodeEtf, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';
import { createRoleService } from '../game/role-service.mjs';
import { createWalletService } from '../game/wallet-service.mjs';
import { createVoucherService } from '../game/voucher-service.mjs';
import { REGULAR_GIFT_HANDLE } from '../game/regular-gift-service.mjs';
import { createSocialCommunityService } from '../game/social-community-service.mjs';
import { createGuildActivityService } from '../game/guild-activity-service.mjs';
import { createGuildRosterService, guildDuelSchedule } from '../game/guild-roster-service.mjs';
import { createMissionFightService, ensureMissionBossPassBits } from '../game/mission-fight-service.mjs';
import { createDevelopExtraService } from '../game/develop-extra-service.mjs';
import { createExplorationActService } from '../game/exploration-act-service.mjs';
import { createFantasyEquipmentService } from '../game/fantasy-equipment-service.mjs';
import { equipmentRewardChanges } from '../game/fantasy-shared-draw-service.mjs';
import { readExplorationActTables } from '../config/exploration-act-tables.mjs';
import { createShopService } from '../game/shop-service.mjs';
import { createSwapArenaService } from '../game/swap-arena-service.mjs';
import { readSwapArenaTables } from '../config/arena-tables.mjs';
import { grantResources } from '../game/resources.mjs';
import { hasBit, rawBitBlock, setBit } from '../game/bit-block.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const heroTables = readHeroTables();
const attributeTables = readAttributeTables();
const missionTables = readMissionTables();
const capture = JSON.parse(fs.readFileSync(new URL('../fixtures/login-modules.seed.json', import.meta.url)));
const template = structuredClone(capture.privateFlows.find(flow => flow.messageId === 'game:tcp-69:s2c:103').decoded[2]);

function makeStore(t, { roleId = 700001, level = 51, rank = 4, rankAwardBin = 'fwA=', createdAt = 1798346331 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-six-fixes-'));
  const databasePath = path.join(dir, 'game.sqlite');
  const legacyStatePath = path.join(dir, 'legacy.json');
  fs.writeFileSync(legacyStatePath, JSON.stringify({
    version: 1,
    roleId,
    serverId: 1,
    createdAt,
    modules: template,
    rolePb: codec.pack('to_client_role_info', {
      level,
      nick_name: Buffer.from('Tester'),
      create_time: createdAt,
      figure_simple_info: {
        sex: 1,
        rank,
        rank_award_bin: Buffer.from(rankAwardBin, 'base64'),
        head_info: { tid: '105308' },
        frame_info: { tid: '200108' },
        title_info: { tid: '0' }
      }
    }).toString('base64'),
    guides: {},
    lineups: null
  }));
  const store = createGameStore({ databasePath, legacyStatePath, codec });
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { dir, databasePath, store };
}

test('RR2: 1313(0) claims eligible powerBit when levelBit is already claimed so red dot clears', async t => {
  const { store } = makeStore(t, { level: 51, rank: 4, rankAwardBin: 'fwA=' });
  store.transaction(model => {
    model.state.rolePower = { lineup_type: 1, power: '910456', computed_at: 1798853455, hero_number_version: 0 };
  });
  const roleService = createRoleService({ store, codec, tables, heroTables, attributeTables, now: () => 1798853455000 });

  // levelBit (7) is already set in 'fwA=' (0x7f 0x00), powerBit (8) is unset.
  // Sending tagType=0 must fall back to granting the eligible powerBit (8).
  const res1 = await roleService.execute(1313, { etf: 0 });
  assert.equal(res1.value.changes, 1);
  const back1 = codec.unpack('pb_role_figure_rank_award_back', res1.data);
  const bits1 = Buffer.from(back1.rank_award_bin, 'base64');
  assert.equal(hasBit(bits1, 7), true);
  assert.equal(hasBit(bits1, 8), true);

  // Subsequent 1313(0) or 1313(1) is idempotent (0 changes, no double grant).
  const res2 = await roleService.execute(1313, { etf: 0 });
  assert.equal(res2.value.changes, 0);
  const res3 = await roleService.execute(1313, { etf: 1 });
  assert.equal(res3.value.changes, 0);

  // RR3: At rank 5 (FigureRank[5].power=1,200,000), when server partial power (922,611)
  // lags behind full client power (>=1.2M), explicit 1313(1) must still grant the one-time
  // 50-diamond power milestone, set bit 10, stay idempotent, and unblock 1312 once level>=54.
  store.transaction(model => {
    model.role.figure_simple_info.rank = 5;
    model.role.level = 52;
    model.state.rolePower = { lineup_type: 1, power: '922611', computed_at: 1798855608, hero_number_version: 0 };
  });
  const rank5Power = await roleService.execute(1313, { etf: 1 });
  assert.equal(rank5Power.value.changes, 1);
  const rank5Back = codec.unpack('pb_role_figure_rank_award_back', rank5Power.data);
  assert.equal(rank5Back.res.changes.find(c => c.tid === '101500')?.diff_num, '50');
  const rank5Bits = Buffer.from(rank5Back.rank_award_bin, 'base64');
  assert.equal(hasBit(rank5Bits, 9), false);
  assert.equal(hasBit(rank5Bits, 10), true);
  // Idempotent repeat
  assert.equal((await roleService.execute(1313, { etf: 1 })).value.changes, 0);
  // Once level reaches 54 and items are owned, 1312 must not fail with 431
  store.transaction(model => {
    model.role.level = 54;
    grantResources(model, [[36002, 10]], tables, { codec });
  });
  const up6 = await roleService.execute(1312, {});
  assert.equal(up6.value.rank, 6);
});

test('W10: RegularGift 2090001 cash purchase double-wraps extra_params as [[25001001]] and updates buy_num 1 -> 2', async t => {
  const { store } = makeStore(t);
  const voucher = createVoucherService({ store, codec, tables });
  const wallet = createWalletService({
    store, codec, tables, voucher, now: () => 1798853660
  });
  wallet.credit({ account_id: 'local-1', amount_cents: 10000, request_id: 'fund-2090001' });

  const buy1 = wallet.buy({ product_id: 2090001, request_id: 'welcome-rune-1' });
  const n1 = codec.unpack('res_recharge_success', Buffer.from(buy1.notification, 'base64'));
  const ep1 = await decodeEtf(Buffer.from(n1.extra_params, 'base64'));
  assert.equal(ep1.value.length, 1);
  assert.ok(Array.isArray(ep1.value[0]?.value), 'extra_params[0] must be a 1-element list for RegularGiftMgr');
  assert.deepEqual(ep1.value[0].value, [25001001]);

  const flag7_1 = n1.extra_ret_list.find(e => Number(e.flag) === REGULAR_GIFT_HANDLE);
  assert.ok(flag7_1);
  const info1 = codec.unpack('pb_regular_gift_info', Buffer.from(flag7_1.data, 'base64'));
  const row25_1 = info1.gift_list.find(g => Number(g.type) === 25);
  assert.equal(row25_1.buy_limit_info.buy_num_list.find(x => Number(x.recharge_id) === 2090001).buy_num, 1);

  const buy2 = wallet.buy({ product_id: 2090001, request_id: 'welcome-rune-2' });
  const n2 = codec.unpack('res_recharge_success', Buffer.from(buy2.notification, 'base64'));
  const flag7_2 = n2.extra_ret_list.find(e => Number(e.flag) === REGULAR_GIFT_HANDLE);
  const info2 = codec.unpack('pb_regular_gift_info', Buffer.from(flag7_2.data, 'base64'));
  const row25_2 = info2.gift_list.find(g => Number(g.type) === 25);
  assert.equal(row25_2.buy_limit_info.buy_num_list.find(x => Number(x.recharge_id) === 2090001).buy_num, 2);
  assert.ok(Number(row25_2.buy_limit_info.refresh_time) > 1798853660);

  assert.throws(
    () => wallet.buy({ product_id: 2090001, request_id: 'welcome-rune-3' }),
    error => error.code === 307
  );
});

function seedGuild(store, roleId = 700001, guildId = 900001) {
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(24, serializedBinary(codec.pack('pb_res_guild_login', {
      guildId: String(guildId),
      guild: {
        id: String(guildId),
        name: 'galay',
        level: 1,
        member_list: [{ role_id: String(roleId), job: 1, join_time: '1798346331' }]
      }
    })));
    model.state.modules.value = [...modules];
  });
}

test('GE4: RealtimeMap 75004/75005/75003 deliver MOVE via 4104 UpdateDecorations', t => {
  const { store } = makeStore(t);
  seedGuild(store, 700001, 900001);
  const guildRoster = createGuildRosterService({ store, codec, now: () => 1798853885000 });
  guildRoster.ensureLoginState();
  const community = createSocialCommunityService({ store, codec, now: () => 1798853885000 });

  const mapId = 90000114;
  community.execute(75001, { map_id: mapId });

  const move = community.execute(75004, { map_id: mapId, dest_loc: 30024, point: ['10', '20'] });
  function decodeMove(result) {
    assert.equal(result.pushes.length, 1);
    assert.equal(result.pushes[0].type, 4104);
    const { update_list } = codec.unpack('pb_realtime_map_update_node_back_list', result.pushes[0].data);
    assert.equal(Number(update_list[0].map_id), mapId);
    const [node] = update_list[0].update_infos;
    assert.equal(node.update_type, 2);
    const movement = codec.unpack('pb_realtime_map_node_move_back', Buffer.from(node.extra_data, 'base64'));
    assert.equal(Number(movement.map_id), mapId);
    assert.equal(Number(movement.node_id), 700001);
    return movement;
  }
  const moveBack = decodeMove(move);
  assert.equal(moveBack.loc_index, 30024);
  assert.equal(Boolean(moveBack.direct_position), false);

  const tp = community.execute(75005, { map_id: mapId, dest_loc: 10027 });
  assert.equal(decodeMove(tp).direct_position, true);

  const born = community.execute(75003, undefined);
  const bornBack = decodeMove(born);
  assert.equal(bornBack.loc_index, 10027);
  assert.equal(bornBack.direct_position, true);
});

test('GD1: GuildDuel schedule (Mon 05:00 - Sun 22:00), login func_data slot 7, and 90701 match data', t => {
  // Saturday 2027-01-02 09:41+08:00 (UTC 01:41) => open, curStage=2, round=6
  const satSec = Math.floor(Date.parse('2027-01-02T01:41:00Z') / 1000);
  const sat = guildDuelSchedule(satSec);
  assert.equal(sat.isOpen, true);
  assert.equal(sat.curStage, 2);
  assert.equal(sat.round, 6);

  // Sunday 2027-01-03 23:00+08:00 (UTC 15:00) => closed, curStage=3
  const sunLateSec = Math.floor(Date.parse('2027-01-03T15:00:00Z') / 1000);
  const sunLate = guildDuelSchedule(sunLateSec);
  assert.equal(sunLate.isOpen, false);
  assert.equal(sunLate.curStage, 3);

  const { store } = makeStore(t);
  seedGuild(store, 700001, 900001);
  const guildRoster = createGuildRosterService({ store, codec, now: () => satSec * 1000 });
  guildRoster.ensureLoginState();
  const guildActivity = createGuildActivityService({ store, codec, now: () => satSec * 1000 });

  // Seed a second guild in guild_directory
  store.transaction((model, db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS guild_directory (
      guild_id INTEGER PRIMARY KEY, name TEXT, badge INTEGER, level INTEGER, active INTEGER,
      audit_type INTEGER, level_limit INTEGER, power_limit INTEGER, leader_role_id INTEGER,
      member_count INTEGER, impeach_uid INTEGER, created_at TEXT, updated_at TEXT
    )`);
    db.prepare(`INSERT OR REPLACE INTO guild_directory VALUES (900002,'星辰殿',1,1,0,0,0,0,200001,1,0,'2027-01-01','2027-01-01')`).run();
  });

  const blocks = guildActivity.guildDuelLoginPayloads();
  assert.equal(blocks.length, 3);
  assert.equal(Number(codec.unpack('pb_guild_duel_guild', blocks[0]).opponent_guild), 900002);
  assert.equal(Number(codec.unpack('pb_guild_duel_person', blocks[1]).role_id), store.currentRoleId());
  const duelServer = codec.unpack('pb_guild_duel_server', blocks[2]);
  assert.equal(duelServer.cur_stage, 2);
  assert.equal(duelServer.determine_eligibility, 1);

  const matchRes = guildActivity.execute(90701, undefined);
  const match = codec.unpack('pb_guild_duel_match_data_back', matchRes.data);
  assert.ok(match.duel_guild);
  assert.ok((match.duel_guild.entry_member_list ?? []).length >= 1);
  assert.equal(Number(match.duel_guild.opponent_guild), 900002);
  assert.ok(match.opponent_duel_guild);
  assert.equal(Number(match.opponent_duel_guild.opponent_guild), 900001);
});

test('MB2: Dragon Bounty persists boss_pass_bin, normal stage preserves it, and ensureMissionBossPassBits backfills legacy', t => {
  const { store } = makeStore(t);
  store.transaction((model, db) => {
    const modules = new Map(model.state.modules.value);
    const mod = modules.get(8);
    const current = codec.unpack('pb_mission', rawBinary(mod.value[0]));
    current.mission_id = '120209';
    // Simulate legacy state: boss 1,2,3 cleared in boss_bin only, boss_pass_bin missing
    let bits = Buffer.alloc(0);
    bits = setBit(bits, 1);
    bits = setBit(bits, 2);
    bits = setBit(bits, 3);
    current.boss_bin = rawBitBlock(bits);
    delete current.boss_pass_bin;
    mod.value[0] = serializedBinary(codec.pack('pb_mission', current));
    modules.set(8, mod);
    model.state.modules.value = [...modules];
    db.exec('CREATE TABLE IF NOT EXISTS reward_claims (role_id INTEGER NOT NULL, claim_type TEXT NOT NULL, claim_key TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(role_id, claim_type, claim_key))');
  });

  const repaired = ensureMissionBossPassBits({ store, codec });
  assert.equal(repaired, true);
  const afterRepair = codec.unpack('pb_mission', rawBinary(new Map(store.read().state.modules.value).get(8).value[0]));
  assert.equal(hasBit(Buffer.from(afterRepair.boss_pass_bin, 'base64'), 1), true);
  assert.equal(hasBit(Buffer.from(afterRepair.boss_pass_bin, 'base64'), 2), true);
  assert.equal(hasBit(Buffer.from(afterRepair.boss_pass_bin, 'base64'), 3), true);

  // Idempotent on second run
  assert.equal(ensureMissionBossPassBits({ store, codec }), false);

  // Verify passStory (508) preserves boss_bin and boss_pass_bin in response
  const storySection = [...missionTables.sections.values()].find(row => Number(row.fight ?? 0) === 0);
  assert.ok(storySection, 'expected at least one story mission section');
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const mod = modules.get(8);
    const cur = codec.unpack('pb_mission', rawBinary(mod.value[0]));
    cur.mission_id = String(storySection.tid);
    mod.value[0] = serializedBinary(codec.pack('pb_mission', cur));
    modules.set(8, mod);
    model.state.modules.value = [...modules];
  });
  const fight = createMissionFightService({
    store, codec, tables: missionTables, gameTables: tables, heroTables, attributeTables,
    playbackEnabled: true, now: () => 1798854000000
  });
  const story = fight.passStory(storySection.tid);
  const rsp = codec.unpack('pb_mission_rsp', story.data);
  assert.equal(hasBit(Buffer.from(rsp.mission.boss_bin, 'base64'), 1), true);
  assert.equal(hasBit(Buffer.from(rsp.mission.boss_pass_bin, 'base64'), 3), true);
});

test('SA7: SwapArena 4034 sweeps N remaining attempts and grants battle rewards instead of rejecting err 3', async t => {
  const { store } = makeStore(t);
  const swapArena = createSwapArenaService({
    store, codec, tables: readSwapArenaTables(), gameTables: tables,
    serverOpenedAt: 1798346331, now: () => 1798855816000
  });
  await swapArena.execute(4031);
  // Bare integer ETF count (e.g. 5) sweeps 5 attempts and grants 5x award
  const sweep1 = await swapArena.execute(4034, 5);
  assert.equal(sweep1.value.swept, 5);
  assert.equal(sweep1.value.used, 5);
  const res1 = codec.unpack('pb_res_to_client', sweep1.data);
  assert.ok((res1.changes ?? []).length >= 1, '4034 sweep must return granted resource changes');

  // Requesting 5 again with only 3 remaining clamps to 3
  const sweep2 = await swapArena.execute(4034, 5);
  assert.equal(sweep2.value.swept, 3);
  assert.equal(sweep2.value.used, 8);

  // Exhausted attempts reject with CODE_LIMIT (3)
  await assert.rejects(() => swapArena.execute(4034, 1), error => error.code === 3);
});

test('GT1 / SH4: GrandTourer module 145 syncs daily task vitality from module 91 and Shop 5080001/508 returns 13 items', t => {
  const { store } = makeStore(t);
  const nowSec = 1798856000; // 2027-01-02 10:13:20 CST
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(91, {
      value: [serializedBinary(codec.pack('pb_daily_task', { vitality: 120, finish_tid_list: '', vitality_stage: '', refresh_time: String(nowSec + 3600) }))],
      improper: false
    });
    model.state.modules.value = [...modules];
  });
  const exploration = createExplorationActService({
    store, codec, tables, explorationTables: readExplorationActTables(),
    serverOpenedAt: 1797627600, now: () => nowSec * 1000
  });
  const synced = exploration.synchronizeLogin({ act_list: [] }, nowSec);
  const mod145 = synced.modules.get(145);
  assert.ok(Array.isArray(mod145) && mod145.length >= 1, 'module 145 must include pb_weekend_bonus');
  const weekend = codec.unpack('pb_weekend_bonus', mod145[0]);
  assert.equal(Number(weekend.active_progress), 120);
  assert.ok(Number(weekend.active_ref_time) > 0, 'active_ref_time must be set to current game day');

  const shop = createShopService({ store, codec, tables, now: () => nowSec * 1000 });
  const info5080001 = shop.shopInfo(5080001);
  assert.equal(Number(info5080001.id), 5080001);
  assert.equal(info5080001.items_groups?.[0]?.item_list?.length, 13);
  const info508 = shop.shopInfo(508);
  assert.equal(Number(info508.id), 508);
  assert.equal(info508.items_groups?.[0]?.item_list?.length, 13);
});

test('FH3: FantasyHandbook 89001 and ensureLoginState sync pb_fantasy_handbook into login module 520', t => {
  const { store } = makeStore(t);
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(518, {
      value: [
        serializedBinary(codec.pack('pb_fantasy_equip_res', {
          equips: [{ tid: '1202919', uid: '1', level: '1', star: '5', quality: '60', bless: [] }],
          raw_equips: [],
          max_equip_id: 1
        }))
      ],
      improper: false
    });
    modules.set(520, serializedBinary(Buffer.alloc(0)));
    model.state.modules.value = [...modules];
  });
  const developExtra = createDevelopExtraService({ store, codec, tables, now: () => 1798858000000 });
  const res = developExtra.execute(89001, { tid: 1202919 });
  assert.equal(res.valueForLog.star, 5);

  const mod520AfterActivate = codec.unpack('pb_fantasy_handbook', rawBinary(new Map(store.read().state.modules.value).get(520)));
  assert.deepEqual(mod520AfterActivate.equips, [{ tid: 1202919, star: 5 }]);

  // Simulate legacy save where module 520 was empty while develop_module_state holds activated stars
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    modules.set(520, serializedBinary(Buffer.alloc(0)));
    model.state.modules.value = [...modules];
  });
  const synced = developExtra.ensureLoginState();
  assert.equal(synced.fantasyHandbookCount, 1);
  const mod520AfterLogin = codec.unpack('pb_fantasy_handbook', rawBinary(new Map(store.read().state.modules.value).get(520)));
  assert.deepEqual(mod520AfterLogin.equips, [{ tid: 1202919, star: 5 }]);
});

test('DG7: duplicate demigod/unique FantasyEquip (1202919) converts to chips (6008002 x80) on draw and login repair', t => {
  const { store } = makeStore(t);
  const fantasyEquipment = createFantasyEquipmentService({ store, codec, tables });

  // First draw grants instance uid=1; second draw of 1202919 converts to 6008002 x80
  let changes;
  store.transaction(model => {
    const current = fantasyEquipment.inventory.read(model);
    changes = equipmentRewardChanges({
      inventory: fantasyEquipment.inventory,
      current,
      awards: [{ tid: 1202919, num: 1 }, { tid: 1202919, num: 1 }],
      codec,
      model,
      tables,
      maxInstances: 10
    });
    fantasyEquipment.inventory.save(model, current);
  });
  const afterDraw = store.transaction(model => ({
    equips: fantasyEquipment.inventory.read(model).data.equips.filter(e => Number(e.tid) === 1202919),
    chips: Number(model.resources.get('6008002')?.num ?? 0)
  }));
  assert.equal(afterDraw.equips.length, 1);
  assert.equal(afterDraw.chips, 80);
  assert.ok(changes.some(c => String(c.tid) === '6008002' && String(c.diff_num) === '80'));

  // Legacy duplicate uid in module 518 is automatically converted to 6008002 x80 on ensureLoginState()
  store.transaction(model => {
    const current = fantasyEquipment.inventory.read(model);
    fantasyEquipment.inventory.create(current, 1202919);
    fantasyEquipment.inventory.save(model, current);
  });
  fantasyEquipment.ensureLoginState();
  const afterRepair = store.transaction(model => ({
    equips: fantasyEquipment.inventory.read(model).data.equips.filter(e => Number(e.tid) === 1202919),
    chips: Number(model.resources.get('6008002')?.num ?? 0)
  }));
  assert.equal(afterRepair.equips.length, 1);
  assert.equal(afterRepair.chips, 160);
});
