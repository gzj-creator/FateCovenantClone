import test from 'node:test';
import assert from 'node:assert/strict';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readFightAbilityTypes } from '../config/fight-ability-types.mjs';
import { FIGHT_ENERGY_MAX, simulateBattle } from '../game/battle-engine.mjs';
import { EffectExecutor } from '../game/effects/effect-executor.mjs';
import { loadSkillDatabase, processTriggers, registerPassiveTriggers, resolveActionSkill, skillToEffects } from '../game/effects/skill-integration.mjs';
import { buildHeroSkillLoadout, selectFightActionIds } from '../game/hero-skill-loadout.mjs';
import { actionList } from '../game/mission-fight-service.mjs';
import { createGameCodec } from '../protocol/game-codec.mjs';

const heroTables = readHeroTables();
const database = loadSkillDatabase();
const damageEffect = { damageType: 'physical', multiplier: 1, canCrit: false, variance: 1 };

function loadPassives(tid, breakthrough, ids) {
  const hero = { tid, quality: heroTables.Hero.get(tid).quality, star: 0, breakthrough_level: breakthrough };
  const { skills } = buildHeroSkillLoadout({ hero, heroTables, skillDatabase: database });
  return ids.map(id => {
    const passive = skills.find(skill => Number(skill.id) === id);
    assert.equal(passive?.skillSource, 'breakthrough', `${tid}/${id}`);
    return passive;
  });
}

function fighter(id, overrides = {}) {
  return {
    id, loc: 1, team: 2, hp: 10000, maxHp: 10000, attack: 1000, defense: 0,
    energy: 0, critChance: 0, critMultiplier: 2, alive: true, buffs: [], debuffs: [], skills: [],
    ...overrides
  };
}

test('both inspire IDs give each eligible owner 25 per friendly normal and ultimate at breakthrough five', () => {
  const failures = [];
  let count = 0;
  for (const tid of heroTables.Hero.keys()) {
    const id = heroTables.UpStageTalent.get(tid * 100 + 5)?.potential_skill;
    if (![120000009, 120000054].includes(id)) continue;
    count++;
    const inspire = breakthrough_level => buildHeroSkillLoadout({
      hero: { tid, breakthrough_level }, heroTables, skillDatabase: database
    }).skills.filter(skill => Number(skill.id) === id);
    assert.equal(inspire(4).length, 0);
    const skills = inspire(5);
    const { events } = simulateBattle({
      attackers: [
        fighter(101, { loc: 2, speed: 10, initialEnergy: 0, skills }),
        fighter(102, { loc: 1, speed: 80, initialEnergy: 0 }),
        fighter(103, { loc: 3, speed: 85, initialEnergy: FIGHT_ENERGY_MAX, activeAbilityId: 2 })
      ],
      defenders: [fighter(201, { speed: 95 })],
      seed: 2, maxRounds: 1
    });
    for (const [source, type] of [[102, 1], [103, 2], [201, 1]]) {
      const cast = events.find(event => event.kind === 'action-start' && event.srcId === source);
      assert.equal(cast?.actionType, type);
      const gains = events.filter(event => event.kind === 'effect' && event.type === 'energy'
        && event.id === cast.id && event.target === 101).map(event => event.newEnergy - event.oldEnergy);
      if (skills.length !== 1 || gains.join() !== (source === 201 ? '' : '25')) failures.push({ tid, id, source, gains });
    }
  }
  assert.equal(count, 36);
  assert.deepEqual(failures, []);
});

test('shared breakthrough and profession references resolve when the hero catalog omits them', () => {
  for (const tid of [4040101, 1040201, 2030701, 5040601]) {
    const result = buildHeroSkillLoadout({ hero: { tid, breakthrough_level: 20 }, heroTables });
    assert.deepEqual(result.warnings.filter(value => value.startsWith('passive-effect-unresolved:120')), []);
  }
});

function combat(skills, opponents, allies = []) {
  const actor = fighter(101, { team: 1, skills });
  const allUnits = [actor, ...allies, ...opponents];
  const state = { round: 1, allUnits, random: () => 0.1 };
  registerPassiveTriggers(actor, database, state);
  processTriggers(actor, 'on-battle-start', allUnits, state, []);
  processTriggers(actor, 'on-round-start', allUnits, state, []);
  return { actor, state, executor: new EffectExecutor(state) };
}

test('the full configured hero and rank matrix keeps original action IDs and type-matched effects', () => {
  const types = readFightAbilityTypes();
  let rows = 0;
  for (const [tid, { ability }] of heroTables.Ability) {
    const config = heroTables.Hero.get(tid);
    for (const [key, { level }] of heroTables.AbilityLevel) {
      const quality = Math.floor(key / 100);
      const star = key % 100;
      if (quality < config.quality || star > config.max_star) continue;
      const original = ability.flatMap((id, slot) => id && level[slot] > 0 ? [Math.floor(id / 10) * 10 + level[slot]] : []);
      const { abilityIds, skills } = buildHeroSkillLoadout({ hero: { tid, quality, star }, heroTables, skillDatabase: database });
      const actions = selectFightActionIds(abilityIds);
      const identity = `${tid}/${key}`;
      assert.equal(actions.abilityId, original.find(id => types.get(id)?.type === 1), identity);
      assert.equal(actions.activeAbilityId, original.find(id => types.get(id)?.type === 2 && types.get(id).runType !== 5) ?? null, identity);
      for (const [active, type, originalId] of [[false, 'Normal', actions.abilityId], [true, 'Ultimate', actions.activeAbilityId]]) {
        const skill = resolveActionSkill({ ...actions, skills }, active, database);
        if (!skill || skill.implementation?.fallback === true) continue;
        assert.equal(Number(skill.id), originalId, identity);
        assert.equal(skill.type, type, identity);
        assert.ok(skillToEffects(skill, database).length, identity);
      }
      rows++;
    }
  }
  assert.equal(rows, 2739);
});

test('shared attack passives respect target health, enemy row and defense profession', () => {
  const probes = [
    [2010201, 3, 120000002, [{ hp: 5001 }, { hp: 5000 }, { hp: 4999 }], [1100, 1000, 1000]],
    [5040101, 3, 120000017, [{ hp: 5001 }, { hp: 5000 }, { hp: 4999 }], [1000, 1000, 1100]],
    [1040301, 3, 120000033, [{ loc: 3 }, { loc: 4 }], [1100, 1000]],
    [2040101, 3, 120000018, [{ profession: 4 }, { profession: 1 }], [1150, 1000]]
  ];
  for (const [tid, breakthrough, id, entries, expected] of probes) {
    const targets = entries.map((overrides, index) => fighter(201 + index, overrides));
    const { actor, executor } = combat(loadPassives(tid, breakthrough, [id]), targets);
    assert.deepEqual(targets.map(target => executor.executeDamage(damageEffect, actor, target).value), expected, String(id));
  }
});

test('conditional crit and healing use the recipient health before each hit or heal', () => {
  const highHp = fighter(201, { hp: 5001 });
  const halfHp = fighter(202, { hp: 5000 });
  const attack = combat(loadPassives(5040101, 8, [120000020]), [highHp, halfHp]);
  const critical = { ...damageEffect, canCrit: true };
  assert.deepEqual([highHp, halfHp].map(target => attack.executor.executeDamage(critical, attack.actor, target).crit), [true, false]);
  const wounded = fighter(102, { team: 1, hp: 4999 });
  const halfAlly = fighter(103, { team: 1, hp: 5000 });
  const healing = combat(loadPassives(1040301, 5, [120000036]), [], [wounded, halfAlly]);
  const heal = { healType: 'flat', magnitude: 1000 };
  assert.deepEqual([wounded, halfAlly, wounded].map(target => healing.executor.executeHeal(heal, healing.actor, target).actualHeal), [1150, 1000, 1000]);
});

test('teamwork counts living teammates dynamically and does not count its owner', () => {
  const target = fighter(201);
  const allies = Array.from({ length: 6 }, (_, index) => fighter(102 + index, { team: 1 }));
  const { actor, executor } = combat(loadPassives(1040301, 8, [120000035]), [target], allies);
  const value = () => {
    target.hp = target.maxHp;
    return executor.executeDamage(damageEffect, actor, target).value;
  };
  assert.equal(value(), 1150);
  for (const ally of allies.slice(1)) ally.alive = false;
  assert.equal(value(), 1030);
  allies[0].alive = false;
  assert.equal(value(), 1000);
});

test('composure is not its own buff and only reduces damage while a gain is active', () => {
  const opponent = fighter(201);
  const { actor, executor } = combat(loadPassives(5040401, 3, [120000031]), [opponent]);
  const hit = () => executor.executeDamage(damageEffect, opponent, actor).value;
  assert.equal(hit(), 1000);
  executor.executeStatModifier({ statType: 'attack-percent', magnitude: 0.2, duration: { durationType: 'timed', rounds: 1 } }, actor, actor);
  assert.equal(hit(), 900);
  actor.buffs = actor.buffs.filter(buff => buff.statType !== 'attack-percent');
  assert.equal(hit(), 1000);
});

test('all-out strike applies on the first ultimate to only the highest-health enemy and never stacks', () => {
  const first = fighter(201, { hp: 7500 });
  const second = fighter(202, { loc: 2, hp: 6000 });
  const { actor, state, executor } = combat(loadPassives(2020401, 1, [120001008]), [first, second]);
  const hit = target => executor.executeDamage(damageEffect, actor, target).value;
  state.actionContext = { actorId: actor.id, actionType: 'ultimate', phase: 'action', damage: new Map() };
  assert.equal(hit(first), 1300);
  assert.equal(hit(second), 1000);
  for (const round of [2, 3]) {
    state.round = round;
    processTriggers(actor, 'on-ultimate-use', state.allUnits, state, []);
  }
  second.hp = 9500;
  assert.equal(hit(second), 1300);
  state.actionContext.actionType = 'attack';
  assert.equal(hit(second), 1000);
  state.actionContext.actionType = 'tianji';
  assert.equal(hit(second), 1000);
});

test('fallback battle damage respects the same front-only bonus without following the back-row fallback', () => {
  const skills = loadPassives(1040301, 3, [120000033]);
  const play = (loc, passive) => {
    const simulation = simulateBattle({
      attackers: [fighter(101, { role: 1040301, speed: 100, skills: passive })],
      defenders: [fighter(201, { loc, speed: 1 })],
      seed: 23, maxRounds: 1
    });
    return simulation.events.find(event => event.kind === 'damage' && event.harms[0].srcId === 101).harms[0].value;
  };
  assert.ok(play(1, skills) > play(1, []));
  assert.equal(play(5, skills), play(5, []));
});

test('friendly normal and ordinary ultimate restore the equipped owner’s anger, not enemy or Tianji actions', () => {
  const codec = createGameCodec();
  const vell = buildHeroSkillLoadout({
    hero: { tid: 4030801, quality: 50, star: 0 }, heroTables, skillDatabase: database
  }).skills.find(skill => skill.id === '120001028');
  assert.equal(vell?.skillSource, 'profession');
  const inspire = loadPassives(2010201, 5, [120000009])[0];
  const tianji = database.heroes.flatMap(hero => hero.skills).find(skill => skill.id === '2504010123');
  assert.ok(tianji);
  const simulation = simulateBattle({
    attackers: [
      fighter(101, { loc: 2, speed: 10, initialEnergy: 0, activeAbilityId: null, skills: [vell] }),
      fighter(102, { loc: 3, speed: 5, initialEnergy: 0, activeAbilityId: null, skills: [inspire] }),
      fighter(103, { loc: 1, speed: 80, initialEnergy: 0, activeAbilityId: null }),
      fighter(104, { loc: 4, speed: 85, initialEnergy: FIGHT_ENERGY_MAX, activeAbilityId: 2 }),
      fighter(105, { loc: 5, speed: 90, initialEnergy: 0, initialTianji: 3, activeAbilityId: null,
        tianjiAbilityId: Number(tianji.id), skills: [tianji] }),
    ],
    defenders: [fighter(201, { loc: 1, speed: 95, maxHp: 40000, initialEnergy: 0, activeAbilityId: null })],
    seed: 2, maxRounds: 1
  });
  const casts = simulation.events.filter(event => event.kind === 'action-start');
  const tianjiCast = casts.find(event => event.abilityId === Number(tianji.id));
  assert.ok(tianjiCast, 'Tianji counterexample must actually cast');
  const anger = actionList(codec, simulation).map(packet => codec.unpack('pb_generic', packet))
    .filter(packet => Number(packet.proto) === 116)
    .map(packet => codec.unpack('pb_fat_attr_sync', Buffer.from(packet.bin, 'base64')));
  const ownerGains = (actionId, ownerId) => simulation.events.filter(event =>
    event.kind === 'effect' && event.type === 'energy' && event.id === actionId && event.target === ownerId);
  for (const [source, owner, gain] of [[104, 101, 50], [104, 102, 25], [103, 101, 50], [103, 102, 25]]) {
    const cast = casts.find(event => event.srcId === source);
    assert.equal(cast.actionType, source === 103 ? 1 : 2);
    const events = ownerGains(cast.id, owner);
    assert.equal(events.length, 1, `${source} -> ${owner}`);
    assert.equal(events[0].newEnergy - events[0].oldEnergy, gain);
    const sync = anger.find(packet => Number(packet.id) === cast.id);
    assert.equal(Number(sync?.attr_list.find(entry => Number(entry.aim_id) === owner)?.attr_val), events[0].newEnergy);
  }
  for (const cast of [tianjiCast, casts.find(event => event.srcId === 201)]) {
    assert.equal(ownerGains(cast.id, 101).length + ownerGains(cast.id, 102).length, 0);
  }
});
