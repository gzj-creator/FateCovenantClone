import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateBattle, FIGHT_ATTR, FIGHT_ENERGY_MAX, FIGHT_TIANJI_MAX } from '../game/battle-engine.mjs';
import { loadSkillDatabase } from '../game/effects/skill-integration.mjs';
import { PROPRIETARY_EVENT_KINDS } from '../game/effects/proprietary-state.mjs';
import { buildHeroSkillLoadout, selectFightActionIds } from '../game/hero-skill-loadout.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { actionList } from '../game/mission-fight-service.mjs';
import { FAT_ACTION } from '../game/effects/report-codes.mjs';
import { createGameCodec } from '../protocol/game-codec.mjs';

const database = loadSkillDatabase();

function catalogSkill(id) {
  const skill = database.heroes.flatMap(hero => hero.skills).find(row => String(row.id) === String(id));
  assert.ok(skill, 'Missing production skill ' + id);
  return skill;
}

function fighter(id, overrides = {}) {
  return {
    id, role: 2010201, profession: 2, loc: 1, maxHp: 100000,
    attack: 100, defense: 0, speed: id === 101 ? 200 : 50,
    initialEnergy: 0, skills: [], ...overrides
  };
}

const tianjiEvents = battle => battle.events.filter(event => event.kind === PROPRIETARY_EVENT_KINDS.TIANJI);
const actionStarts = battle => battle.events.filter(event => event.kind === 'action-start');

test('a 天极技 costs 天极值 instead of energy', () => {
  const battle = simulateBattle({
    attackers: [fighter(101, {
      maxHp: 5000, attack: 200, initialEnergy: 0, initialTianji: 3,
      abilityId: 1504010101, activeAbilityId: 2504010123,
      skills: [catalogSkill('2504010123')]
    })],
    defenders: [fighter(201, { maxHp: 200000, attack: 1, speed: 10 })],
    seed: 11, maxRounds: 1
  });
  const casts = actionStarts(battle).filter(event => event.srcId === 101);
  assert.equal(casts[0].abilityId, 2504010123, 'the 天极技 fires immediately when full');
  assert.equal(casts[0].actionType, 2);
  assert.equal(casts[1].abilityId, 1504010101, 'the unit still takes its normal turn after instant 天极技');
  const spent = tianjiEvents(battle).filter(event => event.aimId === 101 && event.delta < 0);
  assert.equal(spent.length, 1);
  assert.equal(spent[0].delta, -3, 'the described price is 3 天极值');
  assert.equal(battle.attackers[0].energy, 330, 'energy reflects normal attack (+250) and hit taken (+80), never spent by 天极技');
});

test('a 天极技 without enough 天极值 does not fall back to energy', () => {
  const battle = simulateBattle({
    attackers: [fighter(101, {
      maxHp: 5000, attack: 200, initialEnergy: FIGHT_ENERGY_MAX, initialTianji: 2,
      abilityId: 1504010101, activeAbilityId: 2504010123,
      skills: [catalogSkill('2504010123')]
    })],
    defenders: [fighter(201, { maxHp: 200000, attack: 1, speed: 10 })],
    seed: 12, maxRounds: 1
  });
  const first = actionStarts(battle).find(event => event.srcId === 101);
  assert.equal(first.abilityId, 1504010101, 'the unit uses its normal action instead');
  assert.equal(tianjiEvents(battle).filter(event => event.aimId === 101 && event.delta < 0).length, 0);
});

test('the described mastery grants one 天极值 after its round action', () => {
  const battle = simulateBattle({
    attackers: [fighter(101, { maxHp: 5000, attack: 100, skills: [catalogSkill('354010174')] })],
    defenders: [fighter(201, { maxHp: 200000, attack: 1, speed: 10 })],
    seed: 13, maxRounds: 2
  });
  const gains = tianjiEvents(battle).filter(event => event.aimId === 101 && event.delta > 0);
  assert.equal(gains.length, 2, 'one gain per round');
  assert.ok(gains.every(event => event.delta === 1));
});

test('the described ultimate drain takes one 天极值 from a random enemy and skips the energy stand-in', () => {
  const battle = simulateBattle({
    attackers: [fighter(101, {
      maxHp: 5000, attack: 100, initialEnergy: FIGHT_ENERGY_MAX,
      abilityId: 1504010101, activeAbilityId: 2504010113, tianjiAbilityId: 2504010123, initialTianji: 2,
      skills: [catalogSkill('354030172'), catalogSkill('2504010123')]
    })],
    defenders: [fighter(201, { maxHp: 200000, attack: 1, speed: 10, initialTianji: 5, tianjiMax: 5 })],
    seed: 14, maxRounds: 1
  });
  const drains = tianjiEvents(battle).filter(event => event.srcId === 101 && event.delta < 0);
  assert.equal(drains.length, 1);
  assert.equal(drains[0].aimId, 201);
  assert.equal(drains[0].delta, -1);
  assert.equal(actionStarts(battle)[0].abilityId, 2504010113);
  assert.equal(battle.defenders[0].energy, 330);
  const energyStandIn = battle.events.filter(event => event.kind === 'effect'
    && event.type === 'energy' && event.energyType === 'loss');
  assert.equal(energyStandIn.length, 0, 'the catalog 1-point energy approximation no longer runs');
});

test('双重攻击 repeats the round-one action without paying energy again', () => {
  const battle = simulateBattle({
    attackers: [fighter(101, {
      maxHp: 5000, attack: 100, initialEnergy: FIGHT_ENERGY_MAX,
      abilityId: 1504010101, activeAbilityId: 2504010113, tianjiAbilityId: 2504010123, initialTianji: 3,
      skills: [catalogSkill('120001001'), catalogSkill('2504010123')]
    })],
    defenders: [fighter(201, { maxHp: 400000, attack: 1, speed: 10 })],
    seed: 15, maxRounds: 2
  });
  const roundOne = [];
  let round = 0;
  for (const event of battle.events) {
    if (event.kind === 'round-start') round = event.round;
    if (event.kind === 'action-start' && event.srcId === 101) roundOne.push({ round, abilityId: event.abilityId });
  }
  assert.equal(roundOne.filter(entry => entry.round === 1).length, 3, 'round one fires instant 天极技 plus turn ultimate and its repeat');
  assert.equal(roundOne.filter(entry => entry.round === 2).length, 1, 'later rounds do not repeat it');
  assert.deepEqual(roundOne.filter(entry => entry.round === 1).map(entry => entry.abilityId), [2504010123, 2504010113, 2504010113]);
  assert.equal(roundOne.find(entry => entry.round === 2).abilityId, 1504010101, 'anger was spent by the round-one ordinary ultimate');
  assert.deepEqual(tianjiEvents(battle).filter(event => event.aimId === 101 && event.delta < 0).map(event => event.delta), [-3]);
});

test('送别礼物 casts a free ultimate and destroys 20% shield first', () => {
  const battle = simulateBattle({
    attackers: [fighter(101, {
      maxHp: 5000, attack: 100, initialEnergy: 0, initialTianji: 3,
      abilityId: 1504010101, activeAbilityId: 2504010113, tianjiAbilityId: 2504010123,
      skills: [catalogSkill('324020173'), catalogSkill('2504010123')]
    })],
    defenders: [fighter(201, {
      maxHp: 400000, attack: 1, speed: 10,
      skills: [{
        id: 'fixture-opening-shield', type: 'Passive', implementation: {
          triggers: [{
            triggerType: 'on-round-start', oncePerBattle: true,
            effect: {
              target: { targetType: 'self' },
              effect: { type: 'shield', magnitude: 2000 },
              duration: { durationType: 'instant' }, chance: 1
            }
          }]
        }
      }]
    })],
    seed: 16, maxRounds: 1
  });
  const destroyed = battle.events.filter(event => event.kind === PROPRIETARY_EVENT_KINDS.SHIELD_DESTROYED);
  assert.ok(destroyed.some(event => event.ratio === 0.2 && event.srcId === 101));
  const starts = actionStarts(battle).filter(event => event.srcId === 101);
  assert.equal(starts.length, 3, 'instant 天极技 fires, then turn action is followed by a free ultimate');
  assert.deepEqual(starts.map(event => event.abilityId), [2504010123, 1504010101, 2504010113]);
});

test('all UR heroes sync 天极值 changes via pb_fat_attr_sync (116) with attr_type=69 (TID_FIGHT_ATTR_SOUL) and cap at 3', () => {
  const heroTables = readHeroTables();
  const codec = createGameCodec();
  for (const tid of [1040101, 5040101, 5040201]) {
    const hero = { tid, star: 5, quality: heroTables.Hero.get(tid).quality, breakthrough_level: 0, mastery_level: 0, mastery_break: 0 };
    const loadout = buildHeroSkillLoadout({ hero, heroTables, skillDatabase: database });
    const actions = selectFightActionIds(loadout.abilityIds);
    const battle = simulateBattle({
      attackers: [fighter(101, {
        role: tid, maxHp: 50000, attack: 1000, initialEnergy: 0, speed: 200,
        ...actions, skills: loadout.skills,
      })],
      defenders: [fighter(201, { maxHp: 500000, attack: 1, speed: 10 })],
      seed: 21, maxRounds: 8,
    });
    const decoded = actionList(codec, battle)
      .map(bin => codec.unpack('pb_generic', bin))
      .filter(g => g.proto === FAT_ACTION.ATTR_SYNC)
      .flatMap(g => codec.unpack('pb_fat_attr_sync', Buffer.from(g.bin, 'base64')).attr_list)
      .filter(a => a.aim_id === 101 && a.attr_type === FIGHT_ATTR.SOUL)
      .map(a => Number(a.attr_val ?? 0));
    assert.deepEqual(decoded.slice(0, 4), [1, 2, 3, 0], `UR hero ${tid} must emit 116/69 soul sequence 1->2->3->0`);
    assert.ok(decoded.every(v => v >= 0 && v <= FIGHT_TIANJI_MAX), `UR hero ${tid} soul must stay within 0..3`);
  }
});
