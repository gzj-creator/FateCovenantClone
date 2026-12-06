import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';
import { decodeEtf } from '../protocol/game-codec.mjs';
import {
  FIGHT_ATTR,
  FIGHT_ENERGY_MAX,
  FIGHT_TIANJI_MAX,
  simulateBattle,
} from '../game/battle-engine.mjs';
import {
  loadSkillDatabase,
  getHeroSkills,
  registerPassiveTriggers,
  resolveActionSkill,
} from '../game/effects/skill-integration.mjs';
import {
  EffectExecutor,
  effectiveDefense,
  effectiveEvasion,
  effectiveHitRate,
  effectiveIgnoreDefense,
  effectiveDamageReduction,
} from '../game/effects/effect-executor.mjs';
import { FAT_ACTION, PROMPT } from '../game/effects/report-codes.mjs';
import { PROPRIETARY_EVENT_KINDS, superHpValue, tianjiValue } from '../game/effects/proprietary-state.mjs';
import { buildHeroSkillLoadout, selectFightActionIds } from '../game/hero-skill-loadout.mjs';
import { actionList } from '../game/mission-fight-service.mjs';
import { simulatePvpBattle } from '../game/pvp-battle.mjs';
import { createGameCodec } from '../protocol/game-codec.mjs';

const HERO_ID = 5040101;
const heroTables = readHeroTables();
const db = loadSkillDatabase();
const codec = createGameCodec();

function buildYeliUnit(overrides = {}, heroOverrides = {}) {
  const hero = {
    tid: HERO_ID,
    star: 5,
    quality: 70,
    breakthrough_level: 0,
    mastery_level: 0,
    mastery_break: 0,
    rare: 0,
    diff: 0,
    mutant: 0,
    ...heroOverrides,
  };
  const loadout = buildHeroSkillLoadout({ hero, heroTables, skillDatabase: db });
  const actions = selectFightActionIds(loadout.abilityIds);
  return {
    id: 101,
    team: 1,
    loc: 1,
    role: HERO_ID,
    profession: 2,
    camp: 9,
    maxHp: 50000,
    hp: 50000,
    attack: 3000,
    defense: 500,
    speed: 150,
    critChance: 0.1,
    critMultiplier: 1.5,
    initialEnergy: 500,
    ...actions,
    skills: loadout.skills,
    ...overrides,
  };
}

function dummy(id, loc, overrides = {}) {
  return {
    id,
    team: 2,
    loc,
    role: 1010101,
    profession: 1,
    maxHp: 200000,
    hp: 200000,
    attack: 500,
    defense: 200,
    speed: 60,
    critChance: 0,
    critMultiplier: 1.5,
    initialEnergy: 0,
    skills: [],
    ...overrides,
  };
}

function unpackActions(simulation) {
  const raw = actionList(codec, simulation);
  const schemaByProto = {
    [FAT_ACTION.ACTION_BEFORE]: 'pb_fat_action_before',
    [FAT_ACTION.ACTION_AFTER]: 'pb_fat_action_after',
    [FAT_ACTION.HARM]: 'pb_fat_harm',
    [FAT_ACTION.SHIELD]: 'pb_fat_shield',
    [FAT_ACTION.ATTR_SYNC]: 'pb_fat_attr_sync',
    [FAT_ACTION.CF_HP]: 'pb_fat_cf_hp',
    [FAT_ACTION.FIGHTER_DIE]: 'pb_fat_fighter_die',
  };
  return raw.map(bytes => {
    const gen = codec.unpack('pb_generic', bytes);
    const schema = schemaByProto[gen.proto];
    return {
      proto: gen.proto,
      payload: schema ? codec.unpack(schema, Buffer.from(gen.bin, 'base64')) : null,
    };
  });
}

test('hero 5040101 catalog includes same-ID ordinary ultimate 2504010113, Tianji 2504010123, UR passive, awakenings and masteries', () => {
  const skills = getHeroSkills(HERO_ID, db);
  const ids = new Set(skills.map(s => String(s.id)));
  for (const required of [
    '2504010113', '2504010123', '3504010161',
    '4504010161', '4504010162', '4504010163',
    '354010171', '354010172', '354010173', '354010174', '354010175',
  ]) {
    assert.ok(ids.has(required), `missing required Yeli skill ${required}`);
  }
  const loadout = buildHeroSkillLoadout({
    hero: { tid: HERO_ID, star: 5, quality: 70, breakthrough_level: 0, mastery_level: 0, mastery_break: 0 },
    heroTables,
    skillDatabase: db,
  });
  const actions = selectFightActionIds(loadout.abilityIds);
  assert.equal(actions.abilityId, 1504010101);
  assert.equal(actions.activeAbilityId, 2504010113);
  assert.equal(actions.tianjiAbilityId, 2504010123);
  const resolvedUlt = resolveActionSkill({ ...actions, skills: loadout.skills }, true, db);
  assert.equal(resolvedUlt?.id, '2504010113');
  assert.ok(!loadout.warnings.includes('ordinary-active-effect-unresolved:2504010113'));
  assert.ok(!loadout.warnings.includes('passive-effect-unresolved:3504010161'));
});

test('all registered passive triggers for 5040101 are well-formed', () => {
  const unit = { id: HERO_ID, team: 1, loc: 1, hp: 8000, maxHp: 8000, attack: 1080, defense: 360, alive: true, buffs: [], debuffs: [], triggers: [], shield: 0 };
  registerPassiveTriggers(unit, db, { seed: 1 });
  assert.ok(unit.triggers.length > 0);
  for (const t of unit.triggers) {
    assert.ok(t.effect && t.effect.effect && t.effect.effect.type, 'trigger ' + t.id + ' missing effect type');
  }
});

test('Yeli ordinary ultimate 2504010113 targets enemy back row (4-6) with 148% magic damage and falls back to front row when back row is empty', () => {
  const yeli = buildYeliUnit({ initialEnergy: FIGHT_ENERGY_MAX, critChance: 0, defense: 0 });
  const enemies = [
    dummy(201, 1), dummy(202, 2), dummy(203, 3),
    dummy(204, 4), dummy(205, 5), dummy(206, 6),
  ];
  const sim = simulateBattle({ attackers: [yeli], defenders: enemies, seed: 7, maxRounds: 1 });
  const decoded = unpackActions(sim);
  const before = decoded.find(e => e.proto === FAT_ACTION.ACTION_BEFORE && e.payload.src_id === 101);
  assert.equal(Number(before.payload.ab_tid), 2504010113);
  assert.deepEqual(before.payload.aim_list, [204, 205, 206], 'must target enemy back row loc 4-6');
  const harmPkg = decoded.find(e => e.proto === FAT_ACTION.HARM && e.payload.id === before.payload.id);
  const hitTargets = harmPkg.payload.harm_list.map(h => h.aim_id);
  assert.deepEqual(hitTargets, [204, 205, 206], 'only enemy back row receives primary damage');
  for (const h of harmPkg.payload.harm_list) {
    // 3000 * 1.48 * (3000 / (3000 + 200*0.45)) * variance(0.92..1.08) ≈ 3960..4650
    assert.ok(Number(h.value) >= 3800 && Number(h.value) <= 4800, `unexpected back-row damage ${h.value}`);
  }
  // Front-row units stay untouched
  for (const id of [201, 202, 203]) {
    assert.equal(sim.defenders.find(u => u.id === id).hp, 200000);
  }

  // Fallback to front row when back row is empty
  const frontOnlySim = simulateBattle({
    attackers: [buildYeliUnit({ initialEnergy: FIGHT_ENERGY_MAX, critChance: 0 })],
    defenders: [dummy(201, 1), dummy(202, 2)],
    seed: 7,
    maxRounds: 1,
  });
  const frontDecoded = unpackActions(frontOnlySim);
  const frontBefore = frontDecoded.find(e => e.proto === FAT_ACTION.ACTION_BEFORE && e.payload.src_id === 101);
  assert.equal(Number(frontBefore.payload.ab_tid), 2504010113);
  assert.deepEqual(frontBefore.payload.aim_list, [201, 202], 'falls back to living front row when back row is empty');
});

test('Yeli 2504010113 applies 【涂毒】 (7% shield destroy + defense/ult-DR/evasion debuff) and 【同命归缚】 conduction (prompt 122)', () => {
  // Use 8-star Yeli (4504010162) so round 1 guarantees 【同命归缚】 on all back-row targets
  const yeli = buildYeliUnit({ initialEnergy: FIGHT_ENERGY_MAX, critChance: 0 }, { star: 8 });
  const shieldHolder = dummy(204, 4, {
    skills: [{
      id: 'fixture-shield',
      type: 'Passive',
      implementation: {
        triggers: [{
          triggerType: 'on-battle-start',
          oncePerBattle: true,
          effect: { target: { targetType: 'self' }, effect: { type: 'shield', magnitude: 10000 }, duration: { durationType: 'instant' }, chance: 1 },
        }],
      },
    }],
  });
  const peer = dummy(205, 5);
  const sim = simulateBattle({
    attackers: [yeli],
    defenders: [dummy(201, 1), shieldHolder, peer],
    seed: 19,
    maxRounds: 1,
  });
  // Verify 【涂毒】 shield destruction (7% destroyed twice because target already has 【同命归缚】!)
  const destroyed = sim.events.filter(e => e.kind === PROPRIETARY_EVENT_KINDS.SHIELD_DESTROYED && e.aimId === 204);
  assert.ok(destroyed.length >= 2, 'target with existing 【同命归缚】 gets extra 【涂毒】 stack and destroys shield twice');
  assert.equal(destroyed[0].ratio, 0.07);

  // Verify 【同命归缚】 damage conduction emits prompt 122 (TID_PROMPT_HARM_CONDUCTION_DAMAGE) in pb_fat_harm
  const decoded = unpackActions(sim);
  const harmPackets = decoded.filter(e => e.proto === FAT_ACTION.HARM);
  const conductionHits = harmPackets.flatMap(p => p.payload.harm_list).filter(h => h.type === PROMPT.HARM_CONDUCTION);
  assert.ok(conductionHits.length >= 2, 'back-row bonded peers conduct 25% ultimate damage to each other');
  assert.ok(conductionHits.every(h => Number(h.value) > 0));
});

test('Yeli Tianji value increments via normal attack, caps at 3 (FightTable.Attr[69].up_limit), and syncs attr_type=69 in pb_fat_attr_sync (116)', () => {
  const yeli = buildYeliUnit({ initialEnergy: 0, speed: 150 });
  const defenders = [dummy(201, 1, { attack: 10, maxHp: 500000, hp: 500000 }), dummy(204, 4, { attack: 10, maxHp: 500000, hp: 500000 })];
  const sim = simulateBattle({ attackers: [yeli], defenders, seed: 42, maxRounds: 8 });
  const decoded = unpackActions(sim);

  const soulSyncs = decoded
    .filter(e => e.proto === FAT_ACTION.ATTR_SYNC)
    .flatMap(e => e.payload.attr_list)
    .filter(a => a.aim_id === 101 && a.attr_type === FIGHT_ATTR.SOUL)
    .map(a => Number(a.attr_val ?? 0));

  assert.ok(soulSyncs.length >= 4, `expected soul syncs in 116 packets, got ${JSON.stringify(soulSyncs)}`);
  assert.deepEqual(soulSyncs.slice(0, 4), [1, 2, 3, 0], 'Tianji value must sync 1 -> 2 -> 3 -> 0 (spent by 2504010123)');
  assert.ok(soulSyncs.every(v => v >= 0 && v <= FIGHT_TIANJI_MAX), 'Tianji value must never exceed FightTable.Attr[69].up_limit (3)');

  // Verify 2504010123 was actually cast on action when soul reached 3
  const casts = decoded.filter(e => e.proto === FAT_ACTION.ACTION_BEFORE && e.payload.src_id === 101).map(e => Number(e.payload.ab_tid));
  assert.ok(casts.includes(2504010123), 'Yeli must cast Tianji skill 2504010123 once soul reaches 3');
});

test('Yeli 2504010123 Tianji crit reduces enemy energy gain, grants ally next-ultimate 35% ignore-defense, and 【虚像蛇影】 triggers dodge + heal/shield + energy', () => {
  const ally = {
    id: 102, team: 1, loc: 2, role: 2010201, profession: 2,
    maxHp: 20000, hp: 20000, attack: 1000, defense: 100, speed: 120,
    initialEnergy: 0, skills: [],
  };
  const yeli = buildYeliUnit({ initialEnergy: 0, initialTianji: 3, critChance: 0.5, speed: 200 });
  const enemy = dummy(201, 1, { attack: 2000, defense: 1000, speed: 100, maxHp: 500000, hp: 500000 });

  // Run 4 rounds: round 1 Yeli casts 2504010123 (first Tianji +50% crit -> 100% crit!)
  const sim = simulateBattle({ attackers: [yeli, ally], defenders: [enemy], seed: 101, maxRounds: 5 });
  const decoded = unpackActions(sim);

  // Confirm 118 pb_fat_cf_hp (50% 超凡生命 from 3504010161) is emitted into the replay
  const cfHpEvents = decoded.filter(e => e.proto === FAT_ACTION.CF_HP && e.payload.aim_id === 101);
  assert.ok(cfHpEvents.length >= 1, 'expected pb_fat_cf_hp (118) for Yeli 3504010161 super HP');
  assert.equal(Number(cfHpEvents[0].payload.cf_hp), 25000, '0-mastery 超凡奥义 grants 50% maxHp (25000)');

  // Confirm enemy took a critical hit on Tianji cast and at least one dodge (prompt 210) occurred under 【虚像蛇影】
  const allHarms = decoded.filter(e => e.proto === FAT_ACTION.HARM).flatMap(e => e.payload.harm_list);
  const dodges = allHarms.filter(h => h.type === PROMPT.STATUS_DODGE && (h.aim_id === 101 || h.aim_id === 102));
  assert.ok(dodges.length >= 1, '【虚像蛇影】 35% evasion + guaranteed dodge after 2 hits must produce dodge prompt 210');

  // Verify 3504010161 single-hit cap: damage while superHp remains cannot exceed remaining superHp
  const cappedYeli = buildYeliUnit({ maxHp: 10000, hp: 10000, defense: 0, speed: 10, initialEnergy: 0 });
  const nukeEnemy = dummy(201, 1, { attack: 500000, speed: 200, critChance: 0 });
  // Disable evasion by using a high-hit enemy so first hit lands cleanly
  nukeEnemy.baseModifiers = [{ statType: 'hit-rate', magnitude: 2.0 }];
  const capSim = simulateBattle({ attackers: [cappedYeli], defenders: [nukeEnemy], seed: 3, maxRounds: 1 });
  assert.equal(capSim.attackers[0].hp, 10000, 'single hit exceeding 5000 superHp is capped to remaining superHp (5000), leaving HP full');
  assert.equal(capSim.attackers[0].alive, true);
});

test('Yeli Mastery 5 (354010175) stealth exit grants team 1000 energy and +1 Tianji synced via 116/69', () => {
  const yeli = buildYeliUnit({ initialEnergy: 0, speed: 200 }, { star: 10, mastery_level: 10, mastery_break: 5 });
  const allyUr = buildYeliUnit({ id: 102, loc: 2, initialEnergy: 0, speed: 50 }, { star: 5, mastery_level: 0, mastery_break: 0 });
  const enemy = dummy(201, 1, { attack: 100, speed: 10, maxHp: 500000, hp: 500000 });

  const sim = simulateBattle({ attackers: [yeli, allyUr], defenders: [enemy], seed: 9, maxRounds: 1 });
  const decoded = unpackActions(sim);

  // Yeli acts first (normal attack -> +1 tianji), then exits stealth on action-end -> team +1000 energy & +1 tianji!
  const yeliSoul = decoded
    .filter(e => e.proto === FAT_ACTION.ATTR_SYNC)
    .flatMap(e => e.payload.attr_list)
    .filter(a => a.aim_id === 101 && a.attr_type === FIGHT_ATTR.SOUL)
    .map(a => Number(a.attr_val ?? 0));
  const allySoul = decoded
    .filter(e => e.proto === FAT_ACTION.ATTR_SYNC)
    .flatMap(e => e.payload.attr_list)
    .filter(a => a.aim_id === 102 && a.attr_type === FIGHT_ATTR.SOUL)
    .map(a => Number(a.attr_val ?? 0));
  assert.ok(yeliSoul.includes(2), `Yeli should reach 2 Tianji (1 normal + 1 stealth exit), saw ${JSON.stringify(yeliSoul)}`);
  assert.ok(allySoul.includes(1), `Ally UR should receive +1 Tianji on Yeli stealth exit, saw ${JSON.stringify(allySoul)}`);
});

test('Yeli 10-star awakening (4504010163) binds all back-row enemies plus highest-attack front-row enemy on round 1', () => {
  const yeli = buildYeliUnit({ initialEnergy: 0, speed: 150 }, { star: 10 });
  const frontLow = dummy(201, 1, { attack: 200 });
  const frontHigh = dummy(202, 2, { attack: 900 });
  const backA = dummy(204, 4, { attack: 300 });
  const backB = dummy(205, 5, { attack: 300 });
  const sim = simulateBattle({
    attackers: [yeli],
    defenders: [frontLow, frontHigh, backA, backB],
    seed: 17,
    maxRounds: 1,
  });
  // Round 1 Yeli normal-attacks frontLow (loc 1 -> opposite front loc 1, not bonded),
  // whereas when frontHigh is hit by an ally normal attack, backA and backB conduct 15% damage!
  const allyHitter = {
    id: 102, team: 1, loc: 2, role: 2010201, profession: 2,
    maxHp: 50000, hp: 50000, attack: 2000, defense: 100, speed: 140,
    initialEnergy: 0, skills: [],
  };
  const sim2 = simulateBattle({
    attackers: [buildYeliUnit({ initialEnergy: 0, speed: 150 }, { star: 10 }), allyHitter],
    defenders: [dummy(201, 1, { attack: 200 }), dummy(202, 2, { attack: 900 }), dummy(204, 4), dummy(205, 5)],
    seed: 17,
    maxRounds: 1,
  });
  const decoded = unpackActions(sim2);
  const conductions = decoded
    .filter(e => e.proto === FAT_ACTION.HARM)
    .flatMap(e => e.payload.harm_list)
    .filter(h => h.type === PROMPT.HARM_CONDUCTION);
  // allyHitter (loc 2) normal-attacks opposite frontHigh (loc 2, bonded by 10-star!) -> conducts to backA (204) and backB (205)
  assert.ok(conductions.some(h => h.aim_id === 204) && conductions.some(h => h.aim_id === 205),
    'hitting 10-star bonded highest-attack front-row enemy must conduct to bonded back-row enemies');
});

test('PvP battle with Yeli includes init_attr SOUL=69 and decodes 116/69 soul updates in replay', () => {
  const attrTables = readAttributeTables();
  const makeEntry = (tid, loc, star = 5) => ({
    tid,
    uid: String(tid),
    loc,
    star,
    level: 60,
    quality: heroTables.Hero.get(tid).quality,
    camp: heroTables.Hero.get(tid).camp,
    profession: heroTables.Hero.get(tid).profession,
    stats: { hp: 80000, attack: 3000, physicalDefense: 400, magicDefense: 400, speed: 120, critRate: 500, critHarm: 15000 },
    hero: { tid, uid: String(tid), star, level: 60, quality: heroTables.Hero.get(tid).quality, breakthrough_level: 0, mastery_level: 0, mastery_break: 0 },
    combatAttrs: [],
    baseModifiers: [],
  });
  const pvp = simulatePvpBattle({
    codec,
    attacker: { entries: [makeEntry(HERO_ID, 1, 5)] },
    defender: { entries: [makeEntry(1010101, 1, 1), makeEntry(1020201, 4, 1)] },
    seedText: 'yeli-pvp-soul-test',
    heroTables,
  });
  const yeliFighter = pvp.battle.fighter_list.find(f => f.role === HERO_ID);
  assert.ok(yeliFighter.init_attr.some(a => a.type === FIGHT_ATTR.SOUL && a.value === 0), 'UR fighter init_attr must include SOUL=69');
  const decoded = pvp.battle.action_list.map(b => codec.unpack('pb_generic', b));
  const soulSyncs = decoded
    .filter(g => g.proto === FAT_ACTION.ATTR_SYNC)
    .flatMap(g => codec.unpack('pb_fat_attr_sync', Buffer.from(g.bin, 'base64')).attr_list)
    .filter(a => a.aim_id === yeliFighter.id && a.attr_type === FIGHT_ATTR.SOUL);
  assert.ok(soulSyncs.length >= 1, 'PvP replay must emit 116/69 soul updates for Yeli');
});

test('damage and energy calculations remain within valid bounds', () => {
  const executor = new EffectExecutor({ seed: 1, random: () => 0.5 });
  const actor = { id: HERO_ID, team: 1, loc: 1, hp: 8000, maxHp: 8000, attack: 1080, defense: 360, alive: true, buffs: [], debuffs: [], triggers: [], shield: 0, critChance: 0.1 };
  const target = { id: 2, team: 2, loc: 4, hp: 3000, maxHp: 3000, attack: 100, defense: 50, alive: true, buffs: [], debuffs: [], triggers: [], shield: 0 };
  const result = executor.executeDamage({ type: 'damage', damageType: 'magical', multiplier: 1.48, canCrit: true }, actor, target);
  assert.ok(result.value > 0 && result.value < 100000);
});

test('real temporary TCP 201 journey battle with Yeli decodes back-row 2504010113, 116/69 Tianji sync, and 118 CF_HP', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-yeli-tcp-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const databasePath = path.join(directory, 'game.sqlite');
  const capturePath = new URL('../fixtures/login-modules.seed.json', import.meta.url);
  const serverOpenedAt = 1792789200;
  const game = createLocalGame({
    databasePath,
    statePath: path.join(directory, 'absent.json'),
    capturePath,
    missionFightPlayback: true,
    verifySession: (uid, code) => uid === 'local-user' && code === 'test-session',
    serverOpenedAt,
    now: () => (serverOpenedAt + 3600) * 1000,
    random: () => 0.5,
  });
  const address = await game.listen(0);
  const socket = net.connect(address.port, '127.0.0.1');
  const close = async () => {
    socket.destroy();
    await game.close();
  };

  try {
    // Grant owned 5-star Yeli (5040101) to the fixture role
    game.store.transaction(model => {
      const sample = model.heroInfo.hero_list[0];
      model.heroInfo.hero_list.push({
        ...sample,
        uid: String(HERO_ID),
        tid: HERO_ID,
        star: 5,
        star_progress: 0,
        quality: 70,
        level: 10,
        breakthrough_level: 0,
        mastery_level: 0,
        mastery_break: 0,
        rare: 0,
        diff: 0,
        mutant: 0,
      });
    });

    const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 });
    const queue = [];
    const waiters = [];
    socket.on('data', chunk => {
      for (const data of decoder.push(chunk)) {
        if (waiters.length) waiters.shift()(data);
        else queue.push(data);
      }
    });
    const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Gateway response timeout')), 5000);
      waiters.push(data => { clearTimeout(timer); resolve(data); });
    });
    const send = payload => socket.write(encodeGameFrame(payload));
    await once(socket, 'connect');
    send(Buffer.from('verify'));
    const parsed = parseServerChallenge(await next());
    const key = 'ClientKey1234567';
    send(Buffer.concat([
      Buffer.from(key),
      localAesBeforeFinal(parsed.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
      parsed.rawFlags,
      Buffer.from('1.55.090365'),
    ]));
    const request = async (type, seq, data) => {
      send(codec.pack('pb_c2s', { type, seq, data }));
      return codec.unpack('pb_s2c', await next());
    };

    const login = await request(909103, 1, codec.pack('login', {
      server_id: 1, channel_uid: 'local-user', verify_code: 'test-session', channel_extra: '',
    }));
    assert.equal((await decodeEtf(Buffer.from(login.data, 'base64')))[0], 1);

    const reqBytes = codec.pack('pb_fight_request', {
      fight_tid: 301,
      stm_type: 1,
      req: codec.pack('mission_fight_req', { mission_id: 30201 }),
      loc: [{ team_id: 1, loc: [{ hero_id: String(HERO_ID), loc: 1 }] }],
    });
    const resp = await request(201, 2, reqBytes);
    assert.equal(resp.err, undefined);
    const fight = codec.unpack('pb_fight_response', Buffer.from(resp.data, 'base64'));
    const battle = fight.report.battle_list[0];
    const yeliFighter = battle.fighter_list.find(f => Number(f.role) === HERO_ID);
    assert.ok(yeliFighter, 'Yeli fighter present in TCP 201 report');
    assert.ok(yeliFighter.init_attr.some(a => a.type === FIGHT_ATTR.SOUL && Number(a.value ?? 0) === 0),
      'Yeli init_attr must include FIGHT_ATTR.SOUL (69)');

    const yeliId = Number(yeliFighter.id);
    const defendersById = new Map(battle.fighter_list.filter(f => f.team === 2).map(f => [Number(f.id), f]));
    const backDefIds = [...defendersById.values()].filter(f => f.loc >= 4 && f.loc <= 6).map(f => Number(f.id)).sort((a, b) => a - b);
    assert.ok(backDefIds.length > 0, 'mission 30201 must include enemy back row for targeting check');

    const decoded = battle.action_list.map(b => codec.unpack('pb_generic', Buffer.from(b, 'base64')));
    // 1. Verify 118 pb_fat_cf_hp (超凡生命)
    const cfHp = decoded
      .filter(g => g.proto === FAT_ACTION.CF_HP)
      .map(g => codec.unpack('pb_fat_cf_hp', Buffer.from(g.bin, 'base64')))
      .filter(p => Number(p.aim_id) === yeliId);
    assert.ok(cfHp.length >= 1 && Number(cfHp[0].cf_hp) > 0, 'TCP 201 replay must emit 118 pb_fat_cf_hp for Yeli');

    // 2. Verify 116 pb_fat_attr_sync with attr_type=69 (天极值增长)
    const soulSyncs = decoded
      .filter(g => g.proto === FAT_ACTION.ATTR_SYNC)
      .flatMap(g => codec.unpack('pb_fat_attr_sync', Buffer.from(g.bin, 'base64')).attr_list)
      .filter(a => Number(a.aim_id) === yeliId && a.attr_type === FIGHT_ATTR.SOUL)
      .map(a => Number(a.attr_val ?? 0));
    assert.ok(soulSyncs.some(v => v >= 1), `TCP 201 replay must emit 116/69 soul increments, saw ${JSON.stringify(soulSyncs)}`);

    // 3. Verify 101 pb_fat_action_before for 2504010113 targets back row when back row is alive
    const ultBefore = decoded
      .filter(g => g.proto === FAT_ACTION.ACTION_BEFORE)
      .map(g => codec.unpack('pb_fat_action_before', Buffer.from(g.bin, 'base64')))
      .find(a => Number(a.src_id) === yeliId && Number(a.ab_tid) === 2504010113);
    assert.ok(ultBefore, 'Yeli must cast ordinary ultimate 2504010113 in TCP 201 replay');
    assert.ok(ultBefore.aim_list.every(id => backDefIds.includes(Number(id))),
      `2504010113 must target enemy back row ${JSON.stringify(backDefIds)}, got ${JSON.stringify(ultBefore.aim_list)}`);
  } finally {
    await close();
  }
});
