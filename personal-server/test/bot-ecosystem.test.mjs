import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createSdkService } from '../sdk-service.mjs';
import { createLocalGame } from '../local-game.mjs';
import { createAdminService } from '../admin/server.mjs';
import { loginSeedPath } from '../assets.mjs';
import {
  DEFAULT_BOT_CONFIG,
  allowedCumulativeBudgetCents,
  allocateTierCounts,
  normalizeBotConfig,
  resolveBotBuildRoute
} from '../bots/bot-config.mjs';
import { selectCandidateProducts, heroScore, findNeededBreakthroughSweep } from '../bots/bot-brain.mjs';
import { evaluateBotGates, BOT_FUN_OPEN } from '../bots/bot-gates.mjs';
import { resolveBotPersona, selectWishlistHeroes, buildActiveLineup, buildCampLineup } from '../bots/bot-persona.mjs';
import { createBotOperations, createBotStore } from '../bots/bot-store.mjs';
import { createBotClient } from '../bots/bot-client.mjs';
import { createBotRunner } from '../bots/bot-runner.mjs';
import { claimJourneyBoxes, runDragonBounty } from '../bots/bot-pve.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';
import { createGameCodec } from '../protocol/game-codec.mjs';

test('12-5 claims only unlocked chapter boxes despite section index 106', async () => {
  let requested;
  const client = { etfRpc: async (type, ids) => { requested = ids; return { err: 5 }; } };
  await claimJourneyBoxes({ client, tables: { mission: readMissionTables() }, missionId: 120205, snapshot: { mission: {} } });
  assert.deepEqual(requested.filter(id => id >= 26), [26]);
});

test('dragon bounty reads boss tid bits without skipping the next boss', async () => {
  const codec = createGameCodec();
  const attempts = [];
  const client = {
    codec,
    async pbRpc(type, schema, input) {
      attempts.push(codec.unpack('mission_fight_req', input.req).boss_tid);
      return { bytes: codec.pack('pb_fight_response', { report: { final_result: 1 } }) };
    }
  };
  await runDragonBounty({ client, activeLoc: [{}], missionId: 120205, serverDay: 7,
    tables: { orderedBosses: [1, 2, 3, 4].map(tid => ({ tid, fight: 100001 + tid * 100 })) },
    snapshot: { mission: { boss_bin: Buffer.from([0x68]) } } });
  assert.deepEqual(attempts, [3]);
});

const SERVER_OPENED_AT = Math.floor(Date.parse('2026-12-26T05:00:00+08:00') / 1000);

test('bot config defaults, tier allocation, and daily budget release curve', () => {
  const cfg = normalizeBotConfig();
  assert.equal(cfg.enabled, false);
  assert.equal(cfg.botCount, 28);
  assert.equal(cfg.whaleBudgetMinYuan, 3000);
  assert.equal(cfg.whaleBudgetMaxYuan, 8000);

  const counts = allocateTierCounts(28, cfg.tiers);
  assert.equal(counts.whale + counts.dolphin + counts.monthly + counts.f2p, 28);
  assert.ok(counts.whale >= 1, '28-bot roster must include at least 1 whale');

  // Day 1 releases 22% of total budget; Day 7+ releases 100%, never exceeding total.
  const total = 500000; // 5000 yuan
  const day1 = allowedCumulativeBudgetCents(total, 1, cfg.pacing.dailyBudgetWeights);
  const day3 = allowedCumulativeBudgetCents(total, 3, cfg.pacing.dailyBudgetWeights);
  const day7 = allowedCumulativeBudgetCents(total, 7, cfg.pacing.dailyBudgetWeights);
  const day30 = allowedCumulativeBudgetCents(total, 30, cfg.pacing.dailyBudgetWeights);
  assert.ok(day1 > 0 && day1 < day3 && day3 < day7);
  assert.equal(day7, total);
  assert.equal(day30, total);

  // Top whale daily support: ¥10,000/day cumulative (Day 1 = 10k, Day 2 = 20k, Day 3 = 30k).
  assert.equal(cfg.topWhaleDailyYuan, 10000);
  assert.equal(allowedCumulativeBudgetCents(total, 1, cfg.pacing.dailyBudgetWeights, { dailySupportCents: 1000000 }), 1000000);
  assert.equal(allowedCumulativeBudgetCents(total, 2, cfg.pacing.dailyBudgetWeights, { dailySupportCents: 1000000 }), 2000000);
  assert.equal(allowedCumulativeBudgetCents(total, 3, cfg.pacing.dailyBudgetWeights, { dailySupportCents: 1000000 }), 3000000);

  // Weighted pack selection: ¥6 first recharge (type 55) must beat expensive follow-up packs (type 80) & top-ups (type 1).
  const catalog = [
    { id: 16, type: 1, price_cents: 64800 },
    { id: 357004, type: 80, price_cents: 6800 },
    { id: 46003, type: 46, price_cents: 900 },
    { id: 500001, type: 55, price_cents: 600 },
    { id: 860004, type: 7, price_cents: 1000000 }
  ];
  const picked = selectCandidateProducts(catalog, 10000, 'monthly', 10, { spendingRouteId: 'value_card', rand: () => 0.5 });
  assert.equal(picked[0].id, 500001, '¥6 first recharge must have highest weight');
  assert.equal(picked[1].id, 46003, 'daily discount must rank above expensive follow-up pack');
  assert.ok(!picked.some(p => p.type === 7), 'type 7 special products must be excluded');

  // Genre routes: different bots diverge across genres and prefer core heroes of their route.
  const genres = new Set(Array.from({ length: 20 }, (_, i) => resolveBotBuildRoute(`bot-${String(i + 1).padStart(3, '0')}`, 'f2p').genre.id));
  assert.ok(genres.size >= 4, 'bots must spread across at least 4 distinct genre routes');
  const burnRoute = { id: 'burn', camp: 3, coreHeroes: [3030701] };
  const fakeHeroTable = new Map([
    [3030701, { tid: 3030701, quality: 50, camp: 3 }],
    [1030101, { tid: 1030101, quality: 50, camp: 1 }]
  ]);
  assert.ok(
    heroScore({ tid: 3030701, star: 1, lv: 10 }, fakeHeroTable, burnRoute) >
    heroScore({ tid: 1030101, star: 1, lv: 10 }, fakeHeroTable, burnRoute),
    'burn-route bot must prioritize burn core hero over equal-star off-camp hero'
  );

  // 4D persona & FunOpen gate matrix verification (zero gate bypasses from 0).
  const activities = new Set(Array.from({ length: 28 }, (_, i) => resolveBotPersona(`bot-${String(i + 1).padStart(3, '0')}`, 'f2p').activity.id));
  assert.equal(activities.size, 3, '28 bots should span hardcore, regular, and casual activity archetypes');
  const wish = selectWishlistHeroes(burnRoute, fakeHeroTable, 2);
  assert.deepEqual(wish, [3030701]);

  const idx = new Map([[10202, 0], [20201, 4], [30202, 9], [30203, 10], [70210, 50]]);
  const g0 = evaluateBotGates({ openFeatures: new Set(), level: 1, missionId: 0, sectionOrderIndex: idx });
  assert.equal(g0.recruit, false);
  assert.equal(g0.shop207, false);
  assert.equal(g0.friends, false);
  assert.equal(g0.peakTower, false);
  assert.equal(g0.dailyTasks, false);
  assert.equal(g0.swapArena, false);
  assert.equal(g0.equipForge, false);
  assert.equal(g0.guild, false);
  assert.equal(g0.mysteryShop, false);
  assert.equal(g0.growthRoad, false);

  const g15 = evaluateBotGates({ openFeatures: new Set(), level: 15, missionId: 30203, sectionOrderIndex: idx, normalDrawCount: 35 });
  assert.equal(g15.recruit, true);
  assert.equal(g15.shop207, true);
  assert.equal(g15.friends, true);
  assert.equal(g15.peakTower, true);
  assert.equal(g15.eliteWish, true);
  assert.equal(g15.growthRoad, true);
  assert.equal(g15.mysteryShop, false);
  assert.equal(g15.dailyTasks, false);
  assert.equal(g15.swapArena, false);
  assert.equal(g15.equipForge, false);
  assert.equal(g15.guild, false);

  const g27 = evaluateBotGates({ openFeatures: new Set([BOT_FUN_OPEN.GUILD]), level: 27, missionId: 70210, sectionOrderIndex: idx, normalDrawCount: 100 });
  assert.equal(g27.dailyTasks, true);
  assert.equal(g27.swapArena, true);
  assert.equal(g27.equipForge, true);
  assert.equal(g27.guild, true);
  assert.equal(g27.mysteryShop, true);
  assert.equal(g27.normalWish, true);

  // Breakthrough-material targeted sweep selector.
  const fakeTables = {
    sectionOrderIndex: new Map([[30202, 1], [70203, 2]]),
    hero: { UpStage: new Map([[0, { need_hero_lv: 1, cost_item: [[201500, 3000], [122802, 2]] }]]) },
    matToSweepTids: new Map([[122802, [30202]]])
  };
  const missingMat = findNeededBreakthroughSweep(
    fakeTables,
    { cells: [{ index: 1, level: 10, break_level: 0 }], resources: new Map([['122802', 1n]]) },
    1,
    30202
  );
  assert.deepEqual(missingMat, { sweepTid: 30202, matTid: 122802, deficit: 1 });
  const enoughMat = findNeededBreakthroughSweep(
    fakeTables,
    { cells: [{ index: 1, level: 10, break_level: 0 }], resources: new Map([['122802', 2n]]) },
    1,
    30202
  );
  assert.equal(enoughMat, null);
});

test('bot store generates unique natural nicknames and respects admin config updates', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-bot-store-'));

  const store = createBotStore({
    databasePath: path.join(dir, 'bots.sqlite'),
    serverOpenedAt: SERVER_OPENED_AT,
    seed: 42
  });
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const cfg = store.saveConfig({ ...DEFAULT_BOT_CONFIG, botCount: 30, whaleBudgetMinYuan: 3500, whaleBudgetMaxYuan: 7500 });
  const roster = store.syncRoster(cfg, { openedAt: SERVER_OPENED_AT });
  assert.equal(roster.length, 30);

  const names = new Set(roster.map(b => b.nickname));
  assert.equal(names.size, 30, 'all 30 bot nicknames must be unique');
  for (const bot of roster) {
    assert.ok(!/bot/i.test(bot.nickname), `nickname ${bot.nickname} should look natural`);
    if (bot.tier === 'whale') {
      assert.ok(bot.total_budget_cents >= 350000 && bot.total_budget_cents <= 750000);
    }
  }
});

test('end-to-end fresh server: bots register, spend within budget, fight, accept real player friend request and apply to real player guild', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-bot-e2e-'));
  let nowMs = (SERVER_OPENED_AT + 120) * 1000;
  const nowFn = () => nowMs;

  const primaryAccount = Object.freeze({
    loginCode: 'localtest',
    passwordMd5: createHash('md5').update('Local2026!').digest('hex'),
    userId: 'local-1',
    nickname: 'Local Adventurer'
  });
  const phoneIdentity = phone => Object.freeze({
    userId: 'local-phone-' + phone,
    loginCode: 'phone-' + phone,
    nickname: '命运旅者'
  });

  const sdk = createSdkService({
    localTestOtp: true,
    sessionTtlSeconds: 604800,
    sessionPath: path.join(dir, 'sdk-sessions.json'),
    phoneIdentityResolver: phoneIdentity,
    appId: 'fc-local',
    appKey: 'fc-local-development-key',
    account: primaryAccount
  });

  const game = createLocalGame({
    databasePath: path.join(dir, 'game.sqlite'),
    statePath: path.join(dir, 'absent.json'),
    capturePath: loginSeedPath,
    verifySession: sdk.verifySession,
    resolveSession: sdk.resolveSession,
    serverOpenedAt: SERVER_OPENED_AT,
    serverId: 1,
    serverName: '命运测试服',
    localWallet: true,
    emptyRealm: true,
    missionFightPlayback: true,
    now: nowFn
  });
  sdk.attachWallet(game.wallet, { isAccountBanned: game.playerOperations.isAccountBanned });

  const botDbPath = path.join(dir, 'bots.sqlite');
  const botOps = createBotOperations({
    databasePath: botDbPath,
    serverOpenedAt: SERVER_OPENED_AT,
    gameStore: game.store,
    now: nowFn
  });

  const admin = createAdminService({
    wallet: game.wallet,
    mail: game.mail,
    voucher: game.voucher,
    realm: { id: 1, name: '命运测试服' },
    players: game.playerOperations,
    bots: botOps,
    now: nowFn,
    token: 'test-admin-token'
  });

  const sdkAddr = await sdk.listen(0, '127.0.0.1');
  const gameAddr = await game.listen(0, '127.0.0.1');
  const adminAddr = await admin.listen(0, '127.0.0.1');

  const sdkUrl = `http://127.0.0.1:${sdkAddr.port}`;
  const adminUrl = `http://127.0.0.1:${adminAddr.port}`;
  const adminHeaders = { Authorization: 'Bearer test-admin-token', 'Content-Type': 'application/json' };

  const runner = createBotRunner({
    databasePath: botDbPath,
    sdkUrl,
    gameHost: '127.0.0.1',
    gamePort: gameAddr.port,
    adminUrl,
    adminToken: 'test-admin-token',
    serverId: 1,
    serverOpenedAt: SERVER_OPENED_AT,
    now: nowFn,
    rand: () => 0.25,
    maxPerTick: 6,
    logger: () => {}
  });

  t.after(async () => {
    runner.stop();
    botOps.close();
    await admin.close();
    await game.close();
    await sdk.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // 1. Configure 5 bots via Admin API (disabled initially -> then enabled).
  const initialRes = await fetch(`${adminUrl}/api/bots`, { headers: { Authorization: 'Bearer test-admin-token' } });
  assert.equal(initialRes.status, 200);
  const initialJson = await initialRes.json();
  assert.equal(initialJson.config.enabled, false);
  assert.equal(initialJson.config.botCount, 28);

  const updateRes = await fetch(`${adminUrl}/api/bots/config`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      enabled: true,
      botCount: 5,
      whaleBudgetMinYuan: 3000,
      whaleBudgetMaxYuan: 5000,
      social: {
        autoJoinRealPlayerGuilds: true,
        autoAcceptFriendRequests: true,
        autoExchangeFriendship: true,
        allowBotCreateGuilds: false // leave bots unguilded so we can test joining real player's guild
      },
      pacing: {
        staggerJoinHours: 0,
        minSessionIntervalSec: 60,
        maxSessionIntervalSec: 120
      }
    })
  });
  assert.equal(updateRes.status, 200);

  // Reset roster with stagger=0 so all 5 bots are immediately due on Day 1.
  const resetRes = await fetch(`${adminUrl}/api/bots/reset`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ reason: 'test_fresh_launch' })
  });
  assert.equal(resetRes.status, 200);

  // 2. Run first tick: all 5 bots register, login via real TCP 909103, spend within Day 1 cap, and play!
  const tick1 = await runner.runOneTick({ limit: 5 });
  assert.equal(tick1.skipped, null);
  assert.equal(tick1.processed.length, 5);
  for (const item of tick1.processed) {
    assert.equal(item.ok, true, `bot ${item.botId} session failed: ${item.errors.join(', ')}`);
    assert.ok(item.bot.role_id > 100000, `bot ${item.botId} must receive valid Uid.Compose role_id`);
    assert.equal(item.bot.status, 'active');
  }

  // Verify whale spent real money through wallet.buy() without exceeding Day 1 cap,
  // recruited heroes via 1201+601, pushed past Chapter 1, and recorded real level/power.
  const whale = tick1.processed.find(p => p.bot.tier === 'whale')?.bot;
  assert.ok(whale, 'roster must contain a whale bot');
  const day1Cap = allowedCumulativeBudgetCents(whale.total_budget_cents, 1, undefined, { dailySupportCents: 1000000 });
  assert.ok(whale.spent_cents > 0, 'whale bot should have made Day 1 purchases');
  assert.ok(whale.spent_cents <= day1Cap, `whale spent ${whale.spent_cents} > Day 1 cap ${day1Cap}`);
  assert.ok(whale.last_mission_id >= 20201, `whale should push past Chapter 1, got ${whale.last_mission_id}`);
  assert.ok(whale.last_level > 1, `whale should level up past Lv.1, got Lv.${whale.last_level}`);
  assert.ok(whale.last_power > 0, `whale should record positive combat power, got ${whale.last_power}`);
  const whaleHeroCount = game.store.inspect(db =>
    Number(db.prepare('SELECT COUNT(*) AS cnt FROM heroes WHERE role_id=?').get(whale.role_id)?.cnt ?? 0)
  );
  assert.ok(whaleHeroCount > 2, `whale should recruit/claim heroes beyond starter 2, got ${whaleHeroCount}`);
  // Verify UTF-8 binary rename persisted clean Chinese nickname (no garbled Latin-1 or default name).
  const whaleRoleName = game.store.inspect(db => {
    const r = db.prepare('SELECT profile_json FROM roles WHERE role_id=?').get(whale.role_id);
    const pj = JSON.parse(r.profile_json);
    return Buffer.from(pj.nick_name, 'base64').toString('utf8');
  });
  assert.equal(whaleRoleName, whale.nickname, `whale UTF-8 nickname must match ${whale.nickname}, got ${whaleRoleName}`);

  // Even f2p bots must push past Chapter 1 and level up on Day 1.
  const f2p = tick1.processed.find(p => p.bot.tier === 'f2p')?.bot;
  assert.ok(f2p, 'roster must contain an f2p bot');
  assert.ok(f2p.last_mission_id >= 20201, `f2p should push past Chapter 1, got ${f2p.last_mission_id}`);
  assert.ok(f2p.last_level > 1, `f2p should level up past Lv.1, got Lv.${f2p.last_level}`);
  assert.ok(f2p.last_power > 0, `f2p should record positive combat power, got ${f2p.last_power}`);

  // Verify real player connects, creates a guild, and sends a friend request to bot-001!
  const humanClient = createBotClient({
    sdkUrl,
    gameHost: '127.0.0.1',
    gamePort: gameAddr.port,
    adminUrl,
    adminToken: 'test-admin-token',
    serverId: 1
  });
  t.after(() => humanClient.close());

  const humanLogin = await humanClient.connectAndLogin({ phone: '13900009999' });
  const humanRoleId = humanLogin.snapshot.roleId;
  assert.ok(humanRoleId > 100000);

  // Give human player enough diamonds to create a guild (800 diamonds) via real wallet credit + purchase.
  const humanAccountId = 'local-phone-13900009999';
  const stateResp = await fetch(`${adminUrl}/api/state`, { headers: { Authorization: 'Bearer test-admin-token' } });
  const stateJson = await stateResp.json();
  const diamondPack = stateJson.products.find(p => Number(p.type) === 1 && Number(p.price_cents) >= 6800) ?? stateJson.products[0];
  await fetch(`${adminUrl}/api/credit`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ account_id: humanAccountId, amount_cents: diamondPack.price_cents * 2, request_id: 'human-seed-credit', note: 'test' })
  });
  await fetch(`${adminUrl}/api/purchase`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ account_id: humanAccountId, product_id: diamondPack.id, request_id: 'human-seed-buy-1' })
  });
  await fetch(`${adminUrl}/api/purchase`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ account_id: humanAccountId, product_id: diamondPack.id, request_id: 'human-seed-buy-2' })
  });

  const createGuild = await humanClient.pbRpc(21001, 'pb_req_create_guild', {
    name: '真人铁血盟',
    badge: 1,
    notice: '欢迎活人',
    audit_type: 1,
    level_limit: 1,
    power_limit: 0
  });
  assert.equal(createGuild.err, 0, 'real player should create guild cleanly');

  const targetBotRoleId = whale.role_id;
  const friendApply = await humanClient.etfRpc(20001, [targetBotRoleId]);
  assert.equal(friendApply.err, 0, 'real player should send friend request to bot');

  // 3. Advance time so all bots are due for their next session -> run tick 2!
  // Bots below Lv.27 (FunOpen 1053) must NOT apply to guilds yet, while bots
  // past 3-3 (FunOpen 1012) must auto-accept the real player's friend request!
  nowMs += 15 * 3600 * 1000;
  const tick2 = await runner.runOneTick({ limit: 5 });
  assert.equal(tick2.processed.length, 5);

  const isFriend = game.store.inspect(db =>
    Boolean(db.prepare('SELECT 1 FROM friend_links WHERE role_id=? AND friend_role_id=?').get(humanRoleId, targetBotRoleId))
  );
  assert.equal(isFriend, true, 'bot past 3-3 (FunOpen 1012) must auto-accept incoming friend request from real player');

  const guildAppliesBefore27 = game.store.inspect(db =>
    db.prepare(`SELECT a.role_id, r.profile_json FROM guild_apply_inbox a
      JOIN guild_directory g ON g.guild_id = a.guild_id
      JOIN roles r ON r.role_id = a.role_id
      WHERE g.leader_role_id = ?`).all(humanRoleId)
      .filter(row => Number(JSON.parse(row.profile_json).level ?? 1) < 27)
  );
  assert.equal(guildAppliesBefore27.length, 0, 'bots below Lv.27 (FunOpen 1053) must NOT apply to or create guilds');

  // 4. Advance the whale bot to Lv.40 (unlocking FunOpen 1053 Guild) -> run tick 3 -> must auto-apply to real player's guild!
  game.store.inspect(db => {
    const row = db.prepare('SELECT profile_json FROM roles WHERE role_id=?').get(targetBotRoleId);
    const pj = JSON.parse(row.profile_json);
    pj.level = 40;
    db.prepare('UPDATE roles SET profile_json=? WHERE role_id=?').run(JSON.stringify(pj), targetBotRoleId);
  });
  nowMs += 3 * 86400 * 1000;
  for (const funId of [1064, 1159]) {
    game.featureOverrides.set({ serverId: 1, funId, mode: 'force_open', reason: 'test', operator: 'test' });
  }
  await runner.runOneTick({ limit: 5 });

  const guildAppliesAfter27 = game.store.inspect(db =>
    db.prepare(`SELECT a.role_id FROM guild_apply_inbox a
      JOIN guild_directory g ON g.guild_id = a.guild_id
      WHERE g.leader_role_id = ?`).all(humanRoleId)
  );
  assert.ok(guildAppliesAfter27.length >= 1, 'bot at Lv.27+ (FunOpen 1053) must auto-apply to join real player created guild');

  // 5. Verify upgraded bot progression: Shop 207 bread purchase (2070101001), hero breakthrough (638), and first-week goals (67005).
  const breadBuys = game.store.inspect(db =>
    db.prepare('SELECT COUNT(*) AS c FROM shop_purchases WHERE role_id != ? AND shop_id = 207 AND shop_item_id = 2070101001').get(humanRoleId).c
  );
  assert.ok(breadBuys >= 1, 'bots past 3-3 must prioritize buying daily bread (2070101001) from Shop 207');
  const brokenCells = game.store.inspect(db =>
    db.prepare('SELECT COUNT(*) AS c FROM hero_cells WHERE role_id != ? AND break_level >= 1').get(humanRoleId).c
  );
  assert.ok(brokenCells >= 1, 'bots must successfully execute 638 hero breakthrough (bare cellIndex) after sweeping breakthrough mats');
  const fwClaims = game.store.inspect(db =>
    db.prepare('SELECT COUNT(*) AS c FROM first_week_goal_claims WHERE role_id != ?').get(humanRoleId).c
  );
  assert.ok(fwClaims >= 1, 'bots past 3-3 must claim First-Week Goal (67005) rewards');

  // 6. Verify Phase 2 modular PVE & activities: World Boss (魔王讨伐战), Pit Lord (深渊首领), and zero-skip optimal personas.
  const wbFights = game.store.inspect(db =>
    db.prepare('SELECT COUNT(*) AS c FROM world_boss_daily WHERE role_id != ? AND damage > 0').get(humanRoleId).c
  );
  assert.ok(wbFights >= 1, 'bots must participate in World Boss (魔王讨伐战 91801->201) and record real damage');
  const plRows = game.store.inspect(db =>
    db.prepare('SELECT COUNT(*) AS c FROM pit_lord_state WHERE role_id != ?').get(humanRoleId).c
  );
  assert.ok(plRows >= 1, 'bots must participate in Pit Lord (深渊首领 201/92804) battles');
  for (const tier of ['f2p', 'monthly', 'dolphin', 'whale']) {
    const p = resolveBotPersona(`bot-opt-${tier}`, tier);
    assert.equal(p.activity.skipStaminaBuyChance, 0, 'all tiers must follow zero-skip optimal stamina policy');
    assert.equal(p.activity.skipArenaChance, 0, 'all tiers must follow zero-skip optimal arena policy');
  }

  // 7. Verify Phase 3 deep progression: Homeland Hook (78202/78201) & Tournament (88505).
  const hookRows = game.store.inspect(db =>
    db.prepare('SELECT COUNT(*) AS c FROM hook_state WHERE role_id != ?').get(humanRoleId).c
  );
  assert.ok(hookRows >= 1, 'bots must harvest Homeland Hook (78202/78201)');
  const tourRows = game.store.inspect(db =>
    db.prepare('SELECT COUNT(*) AS c FROM tournament_role WHERE fight_times > 0 AND role_id != ?').get(humanRoleId).c
  );
  assert.ok(tourRows >= 1, 'bots at Lv.20+ must participate in Tournament (88505)');

  game.store.inspect(db => {
    assert.ok(db.prepare('SELECT 1 FROM arena_contest_state WHERE role_id=? AND sign_up_num=1').get(targetBotRoleId));
    assert.ok(db.prepare('SELECT 1 FROM hunter_arena_state WHERE role_id=? AND fight_times>0').get(targetBotRoleId));
    assert.ok(db.prepare('SELECT 1 FROM tournament_fight WHERE role_id=?').get(targetBotRoleId));
    assert.ok(db.prepare('SELECT 1 FROM rank_entries WHERE rank_id=95 AND participant_id=?').get(String(targetBotRoleId)));
  });

  // 8. Verify 91802 one-way WorldBoss leave no longer triggers Gateway response timeout.
  const timedOutBots = botOps.store.listBots().filter(b => String(b.last_error ?? '').includes('Gateway response timeout'));
  assert.equal(timedOutBots.length, 0, 'bots must not time out awaiting one-way 91802 leaveMap');

  // 9. Verify Phase 4 Smart Bot v2: dailyLedger, structured coverage metrics, full socialHints, and camp/positioning lineup helpers.
  const activeBots = botOps.store.listBots().filter(b => b.status === 'active');
  assert.ok(activeBots.length >= 1, 'at least one bot should be active');
  const whaleAfter = activeBots.find(b => b.bot_id === whale.bot_id) ?? activeBots[0];
  assert.ok(whaleAfter.stats?.dailyLedger && Array.isArray(whaleAfter.stats.dailyLedger.done), 'Phase 4 bot must persist dailyLedger in stats');
  assert.ok(whaleAfter.stats?.coverage && Array.isArray(whaleAfter.stats.coverage.rewards), 'Phase 4 bot must record structured coverage metrics');
  assert.ok(whaleAfter.stats.coverage.rewards.length >= 2, 'Phase 4 bot must claim multiple reward families');
  assert.ok(whaleAfter.stats.coverage.develop.length >= 1, 'Phase 4 bot must record development coverage');
  assert.ok(Number(whaleAfter.stats.rpcCount ?? 0) > 0, 'Phase 4 bot must track session rpcCount');

  const fullHints = botOps.socialHints(whaleAfter.role_id);
  assert.ok(Array.isArray(fullHints.activeActivities), 'socialHints must expose activeActivities array');
  assert.ok(Object.keys(fullHints.resources ?? {}).length >= 3, 'socialHints must expose full non-zero resources');

  // Camp lineup & frontline positioning verification.
  const fakeHeroes = [
    { uid: 'u1', tid: 1001, star: 3, lv: 20 },
    { uid: 'u2', tid: 1002, star: 3, lv: 20 },
    { uid: 'u3', tid: 2001, star: 3, lv: 20 }
  ];
  const fakeTable = new Map([
    [1001, { tid: 1001, quality: 50, camp: 1, profession: 3, hero_position: 2 }],
    [1002, { tid: 1002, quality: 50, camp: 1, profession: 1, hero_position: 1 }],
    [2001, { tid: 2001, quality: 50, camp: 2, profession: 1, hero_position: 1 }]
  ]);
  const { rankedHeroes } = buildActiveLineup({ heroes: fakeHeroes }, fakeTable);
  assert.equal(rankedHeroes[0].tid, 1002, 'frontline tank/defender must be placed ahead of backline DPS');
  const camp1 = buildCampLineup({ heroes: fakeHeroes }, fakeTable, 1);
  assert.equal(camp1.rankedHeroes.length, 2, 'buildCampLineup must filter to requested camp');
  assert.equal(camp1.rankedHeroes[0].tid, 1002, 'camp lineup must keep frontline priority');

  const locked = evaluateBotGates({ openFeatures: new Set(), level: 50, serverDay: 7 });
  assert.equal(locked.tournament, false);
  assert.equal(locked.hunterArena, false);
  assert.equal(locked.arenaContest, false);
  const g32d1 = evaluateBotGates({ openFeatures: new Set(), level: 32, missionId: 70210, sectionOrderIndex: new Map([[70210, 50]]), serverDay: 1 });
  assert.equal(g32d1.fameHall, false, 'FameHall must remain locked on Day 1 without FunOpen 1218');
  const g32d2 = evaluateBotGates({ openFeatures: new Set(), level: 32, missionId: 70210, sectionOrderIndex: new Map([[70210, 50]]), serverDay: 2 });
  assert.equal(g32d2.fameHall, true, 'FameHall unlocks at Lv.32 + Day 2');
});
