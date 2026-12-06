import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, decodeEtf } from '../protocol/game-codec.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import {
  ACTOR_ATTR, assembleHeroAttributes, assembleLineup, attrValue, buildLineupAttrInfo,
  calcAttrPower, calcAttrValues, FIGHT_ATTR
} from '../game/attribute-service.mjs';
import { createMissionFightService } from '../game/mission-fight-service.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';
import { FAT_ACTION, PROMPT } from '../game/effects/report-codes.mjs';

const codec = createGameCodec();
const heroTables = readHeroTables();
const attributeTables = readAttributeTables();
const SERVER_OPENED_AT = 1792789200;

const hero = (overrides = {}) => ({ uid: '1', tid: 1040101, level: 1, star: 1, breakthrough_level: 0, ...overrides });

test('AttrCalculator.CalcValues and AttributeKit.GetAttrValue preserve fixed-point semantics', () => {
  assert.equal(attributeTables.NpcAttr.size, 10571);
  assert.equal(attrValue(ACTOR_ATTR.HP, new Map([[ACTOR_ATTR.HP, 1234]]), 0, attributeTables), 1234);
  assert.equal(attrValue(ACTOR_ATTR.LIFE_PERCENT, new Map([[ACTOR_ATTR.LIFE_PERCENT, 2500]]), 0, attributeTables), 0.25);
  assert.equal(attrValue(ACTOR_ATTR.HIT, new Map(), 1250, attributeTables), 0.125);

  const values = calcAttrValues(new Map([
    [ACTOR_ATTR.HP, 1000], [ACTOR_ATTR.LIFE_PERCENT, 2500],
    [ACTOR_ATTR.ATTACK, 100], [ACTOR_ATTR.ATTACK_PERCENT, 5000],
    [ACTOR_ATTR.PHYSICAL_DEFENSE, 10], [ACTOR_ATTR.PHYSICAL_DEFENSE_PERCENT, 3000],
    [ACTOR_ATTR.MAGIC_DEFENSE, 20], [ACTOR_ATTR.MAGIC_DEFENSE_PERCENT, 4000]
  ]), attributeTables);
  assert.deepEqual(Object.fromEntries(values), {
    [ACTOR_ATTR.HP]: 1250,
    [ACTOR_ATTR.ATTACK]: 150,
    [ACTOR_ATTR.PHYSICAL_DEFENSE]: 13,
    [ACTOR_ATTR.MAGIC_DEFENSE]: 28
  });
});

test('PowerCalculator.CalcAttrPower applies the recovered weights and final ceil', () => {
  const power = calcAttrPower(new Map([
    [ACTOR_ATTR.HP, 1000], [ACTOR_ATTR.ATTACK, 100],
    [ACTOR_ATTR.PHYSICAL_DEFENSE, 40], [ACTOR_ATTR.MAGIC_DEFENSE, 60],
    [ACTOR_ATTR.CRIT, 500], [ACTOR_ATTR.HIT, 1000], [ACTOR_ATTR.HIT_FINAL, 500],
    [ACTOR_ATTR.POWER_BONUS_FACTOR, 1000], [ACTOR_ATTR.POWER_FINAL_BONUS_FACTOR, 1000]
  ]), attributeTables);
  // base=210; hit=.015; crit=.005625; own bonus=.01;
  // ceil(210 * 1.030625 * 1.1) = 239.
  assert.equal(power, 239);
});

test('assembles configured level, star, break and quality attribute rows', () => {
  const base = assembleHeroAttributes({ hero: hero(), heroTables, attributeTables });
  assert.equal(base.stats.hp, 7500);
  assert.equal(base.stats.attack, 1050);
  assert.equal(base.stats.physicalDefense, 345);
  assert.ok(base.sources.some(source => source.play === 'base' && source.key === FIGHT_ATTR.HP));
  assert.ok(base.sources.some(source => source.play === 'battle' && source.key === FIGHT_ATTR.HP));
  assert.equal(base.fightAttrs[FIGHT_ATTR.HP], base.stats.hp);

  const levelled = assembleHeroAttributes({ hero: hero({ level: 60 }), heroTables, attributeTables });
  assert.ok(levelled.stats.hp > base.stats.hp, 'level growth adds HP');
  assert.ok(levelled.stats.attack > base.stats.attack, 'level growth adds attack');
  assert.ok(levelled.sources.some(source => source.play === 'base' && source.displayAttr === 1));

  const starred = assembleHeroAttributes({ hero: hero({ star: 6 }), heroTables, attributeTables });
  const fiveStar = assembleHeroAttributes({ hero: hero({ star: 5 }), heroTables, attributeTables });
  assert.ok(starred.stats.hp > fiveStar.stats.hp, 'high star rows add HP at the same level');
  assert.ok(starred.sources.some(source => source.play === 'high-star:6'));

  const broken = assembleHeroAttributes({ hero: hero({ breakthrough_level: 6 }), heroTables, attributeTables });
  assert.ok(broken.stats.hp > base.stats.hp, 'breakthrough rows add HP at the same level');
  assert.ok(broken.sources.some(source => source.play === 'break' && source.value > 0));

  // Deterministic for identical state.
  assert.deepEqual(assembleHeroAttributes({ hero: hero({ level: 60, star: 6, breakthrough_level: 6 }), heroTables, attributeTables }).stats,
    assembleHeroAttributes({ hero: hero({ level: 60, star: 6, breakthrough_level: 6 }), heroTables, attributeTables }).stats);

  // Quality changes the authoritative BaseAttrNew row (q50 -> q60 doubles 3040201).
  const quality50 = assembleHeroAttributes({ hero: hero({ tid: 3040201 }), heroTables, attributeTables, overrides: { quality: 50 } });
  const quality60 = assembleHeroAttributes({ hero: hero({ tid: 3040201 }), heroTables, attributeTables, overrides: { quality: 60 } });
  const persistedQuality60 = assembleHeroAttributes({ hero: hero({ tid: 3040201, quality: 60 }), heroTables, attributeTables });
  assert.equal(quality50.quality, 50);
  assert.equal(quality60.quality, 60);
  const baseHp = assembled => assembled.sources.find(source => source.play === 'base' && source.displayAttr === 1).value;
  assert.equal(baseHp(quality50), 3000);
  assert.equal(baseHp(quality60), 6000);
  assert.equal(persistedQuality60.quality, 60, 'persisted quality must override the static Hero.quality tier');
  assert.equal(baseHp(persistedQuality60), 6000);

  assert.throws(() => assembleHeroAttributes({ hero: hero({ tid: 1 }), heroTables, attributeTables }), error => error.code === 5);
});

test('Vell uses one cumulative row for low and high star attributes', () => {
  const vell = hero({ tid: 4030801, level: 1, star: 0 });
  const assembled = assembleHeroAttributes({ hero: vell, heroTables, attributeTables });
  assert.equal(assembled.star, 1, 'stored star 0 is displayed as the default 1 star');
  assert.deepEqual(assembled.stats, {
    hp: 1530,
    attack: 245,
    physicalDefense: 105,
    magicDefense: 105,
    critRate: 500,
    critHarm: 15000,
    speed: 100
  });
  assert.equal(assembled.power, 408);
  assert.equal(assembled.powerSource, 'PowerCalculator.CalcAttrPower');
  assert.deepEqual(
    [...new Set(assembled.sources.filter(source => source.play.startsWith('star:')).map(source => source.play))],
    [],
    'the zero-valued initial row 5000 adds no synthetic star 1 or camp 4 bonus'
  );

  const highStar = assembleHeroAttributes({ hero: { ...vell, star: 8 }, heroTables, attributeTables });
  assert.deepEqual(
    [...new Set(highStar.sources
      .filter(source => source.play.startsWith('star:') || source.play.startsWith('high-star:'))
      .map(source => source.play))],
    ['star:5', 'high-star:8'],
    'high-star rows are also cumulative rather than incremental'
  );
});

test('attribute query and mission battle use one authoritative lineup power', t => {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-attr-' });
  const model = fixture.store.read();
  const lineup = assembleLineup({ model, heroTables, attributeTables });
  assert.ok(lineup.entries.length > 0);
  const info = buildLineupAttrInfo({ model, heroTables, attributeTables });
  assert.equal(info.lineup_attr.lineup_power, String(lineup.totalPower));
  assert.equal(info.lineup_attr.attr_list.length, lineup.entries.length);
  const encoded = codec.pack('pb_attr_lineup_all_info', info);
  assert.deepEqual(codec.unpack('pb_attr_lineup_all_info', encoded).lineup_attr.lineup_power, String(lineup.totalPower));
  for (const entry of info.lineup_attr.attr_list) {
    const hp = entry.fight_attr_list.find(attr => Number(attr.key) === FIGHT_ATTR.HP);
    assert.ok(hp && Number(hp.value) > 0);
  }

  const service = createMissionFightService({ store: fixture.store, codec, playbackEnabled: true });
  const request = codec.pack('pb_fight_request', {
    fight_tid: 301, stm_type: 1,
    req: codec.pack('mission_fight_req', { mission_id: 30201 }),
    loc: [{ team_id: 1, loc: [
      { hero_id: '2010101', loc: 6 },
      { hero_id: '2010201', loc: 4 },
      { hero_id: '1020601', loc: 2 },
      { hero_id: '2020601', loc: 5 }
    ] }]
  });
  const response = codec.unpack('pb_fight_response', service.execute(201, request).data);
  const battle = response.report.battle_list[0];
  const assembled = new Map(lineup.entries.map(entry => [entry.uid, entry]));
  for (const unit of battle.fighter_list.filter(fighter => Number(fighter.role_type) === 1)) {
    const entry = assembled.get(String(unit.uid));
    assert.ok(entry, 'mission fighter is part of the assembled lineup');
    assert.equal(Number(unit.max_hp), entry.stats.hp);
  }
  assert.equal(Number(battle.atk_power), lineup.totalPower);
});

test('attribute assembly follows persisted hero state across SQLite reopen', t => {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-attr-store-' });
  const before = fixture.store.read();
  const target = before.heroInfo.hero_list.find(value => String(value.uid) === '2020601');
  const beforeStats = assembleHeroAttributes({ hero: target, heroTables, attributeTables }).stats;
  fixture.store.transaction(model => {
    const stored = model.heroInfo.hero_list.find(value => String(value.uid) === '2020601');
    stored.level = Number(stored.level ?? 1) + 5;
  });
  const store = fixture.open();
  const reloaded = store.read().heroInfo.hero_list.find(value => String(value.uid) === '2020601');
  const afterStats = assembleHeroAttributes({ hero: reloaded, heroTables, attributeTables }).stats;
  assert.ok(afterStats.hp > beforeStats.hp);
  assert.ok(afterStats.attack > beforeStats.attack);
  assert.equal(afterStats.hp, assembleHeroAttributes({ hero: reloaded, heroTables, attributeTables }).stats.hp);
});

test('1316 and 201/207 use Vell original attributes and owned collection fetters over real gateway framing', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-attr-gateway-'));
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt: SERVER_OPENED_AT,
    now: () => (SERVER_OPENED_AT + 3600) * 1000,
    random: () => 0.5,
    missionFightPlayback: true
  });
  let socket;
  t.after(async () => { socket?.destroy(); await game.close(); fs.rmSync(directory, { recursive: true, force: true }); });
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
  const request = async (type, seq, data) => {
    send(codec.pack('pb_c2s', { type, seq, data }));
    for (;;) {
      const reply = codec.unpack('pb_s2c', await next());
      if (reply.seq === seq) return reply;
    }
  };
  const login = await request(909103, 1, codec.pack('login', { server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: '' }));
  assert.equal((await decodeEtf(Buffer.from(login.data, 'base64')))[0], 1);

  game.store.transaction(model => {
    const initialVell = {
      uid: '4030801', tid: '4030801', level: 1, quality: 50, star: 0,
      star_progress: 0, breakthrough_level: 0, count: 1
    };
    const owned = model.heroInfo.hero_list.find(hero => String(hero.uid) === initialVell.uid);
    if (owned) Object.assign(owned, initialVell);
    else model.heroInfo.hero_list.push(initialVell);
    const lineup = model.playLineups.find(value => value.type === 1);
    if (!lineup.team_list[0].fighter_list.some(fighter => String(fighter.hero_id) === initialVell.uid)) {
      lineup.team_list[0].fighter_list.push({ hero_id: initialVell.uid, loc: 1 });
    }
  });

  const response = await request(1316, 2, Buffer.from([131, 106]));
  assert.equal(response.err, undefined);
  const info = codec.unpack('pb_attr_lineup_all_info', Buffer.from(response.data, 'base64'));
  const expected = assembleLineup({ model: game.store.read(), heroTables, attributeTables });
  assert.equal(info.lineup_attr.lineup_power, String(expected.totalPower));
  assert.equal(info.lineup_attr.attr_list.length, expected.entries.length);
  assert.equal(info.lineup_attr.lineup_type, 1);
  const first = info.lineup_attr.attr_list[0];
  const expectedFirst = expected.entries.find(entry => String(entry.uid) === String(first.tid));
  assert.ok(expectedFirst, 'attribute entity tid is the persisted hero uid');
  assert.equal(Number(first.fight_attr_list.find(attr => Number(attr.key) === FIGHT_ATTR.HP).value), expectedFirst.stats.hp);
  assert.equal(Number(info.lineup_attr.team_power_list[0].power), expected.entries.reduce((sum, entry) => sum + entry.power, 0));
  const vell = info.lineup_attr.attr_list.find(entry => String(entry.tid) === '4030801');
  assert.ok(vell);
  assert.equal(Number(vell.fight_attr_list.find(attr => attr.key === FIGHT_ATTR.ATTACK).value), Math.floor(245 * 1.16));

  const start = await request(201, 3, codec.pack('pb_fight_request', {
    fight_tid: 301, stm_type: 1,
    req: codec.pack('mission_fight_req', { mission_id: 30201 }),
    loc: [{ team_id: 1, loc: [{ hero_id: '4030801', loc: 1 }] }]
  }));
  assert.equal(start.err, undefined);
  const battle = codec.unpack('pb_fight_response', Buffer.from(start.data, 'base64')).report.battle_list[0];
  const fighter = battle.fighter_list.find(unit => String(unit.uid) === '4030801');
  assert.ok(fighter);
  assert.equal(Number(fighter.max_hp), Math.floor(1530 * 1.16));
  const harms = battle.action_list.map(bytes => codec.unpack('pb_generic', Buffer.from(bytes, 'base64')))
    .filter(action => action.proto === FAT_ACTION.HARM)
    .flatMap(action => codec.unpack('pb_fat_harm', Buffer.from(action.bin, 'base64')).harm_list)
    .filter(harm => Number(harm.src_id) === Number(fighter.id) && harm.type !== PROMPT.HEAL);
  assert.ok(harms.length > 0);
  assert.ok(harms.every(harm => Number(harm.value) > 0 && Number(harm.value) < 500));
  const settlement = await request(207, 4, codec.pack('pb_fight_settlement_request', { fight_type: 1 }));
  assert.equal(settlement.err, undefined);
  assert.ok(codec.unpack('pb_fight_settlement_response', Buffer.from(settlement.data, 'base64')).stm);
});

test('addExchangedSources accepts direct AttrType rows (e.g. 13 DAMAGE_BONUS) without throwing', () => {
  const base = assembleHeroAttributes({ hero: hero(), heroTables, attributeTables });
  const withDirect13 = assembleHeroAttributes({
    hero: hero(),
    heroTables,
    attributeTables,
    leaderEquipHeroAttrs: new Map([[13, 500], [11, 300], [12, 1000], [23, 250]])
  });
  assert.ok(withDirect13.power > base.power, 'direct leader-equip attributes must contribute to power');
  const dmgBonus = withDirect13.sources.find(s => s.play === 'global:leader-equip' && s.displayAttr === 13);
  assert.ok(dmgBonus, 'attr 13 (DAMAGE_BONUS) must be recorded in source ledger');
  assert.equal(dmgBonus.key, FIGHT_ATTR.DAMAGE_BONUS);
  assert.equal(dmgBonus.value, 500);
  assert.equal(dmgBonus.kind, 'rate');

  // Every valid AttrType row in AttributeTable (direct or exchanged) must be accepted cleanly
  for (const [tid] of attributeTables.AttrType) {
    assert.doesNotThrow(
      () => assembleHeroAttributes({
        hero: hero(),
        heroTables,
        attributeTables,
        leaderEquipHeroAttrs: new Map([[tid, 100]])
      }),
      `AttrType ${tid} must not throw in addExchangedSources`
    );
  }
});
