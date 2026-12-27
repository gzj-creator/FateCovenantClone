import test from 'node:test';
import assert from 'node:assert/strict';
import { readHeroTables } from '../config/hero-tables.mjs';
import { buildHeroSkillLoadout, selectFightActionIds } from '../game/hero-skill-loadout.mjs';
import { simulateBattle } from '../game/battle-engine.mjs';
import { actionList } from '../game/mission-fight-service.mjs';
import { createGameCodec } from '../protocol/game-codec.mjs';
import { readFightAbilityTypes } from '../config/fight-ability-types.mjs';

const codec = createGameCodec();
const heroTables = readHeroTables();

function hero(tid, star, overrides = {}) {
  const config = heroTables.Hero.get(tid);
  const loadout = buildHeroSkillLoadout({
    hero: { uid: String(tid), tid, star, quality: config.quality, level: 80 }, heroTables
  });
  return {
    id: 101, role: tid, loc: 2, profession: config.profession, camp: config.camp,
    speed: 200, attack: 1000, defense: 0, maxHp: 1000000, initialEnergy: 0,
    critChance: 0, skills: loadout.skills, ...selectFightActionIds(loadout.abilityIds), ...overrides
  };
}

function replay(actor, rounds = 1, allies = []) {
  const simulation = simulateBattle({
    attackers: [actor, ...allies],
    defenders: [1, 2, 3, 4, 5, 6].map(loc => ({
      id: 200 + loc, loc, role: 9002100, speed: 1, attack: 10, maxHp: 10000000,
      abilityId: 1, activeAbilityId: null, skills: []
    })),
    seed: 27, maxRounds: rounds
  });
  const casts = [];
  let open;
  for (const packet of actionList(codec, simulation)) {
    const { proto, bin } = codec.unpack('pb_generic', Buffer.from(packet, 'base64'));
    const decode = name => codec.unpack(name, Buffer.from(bin, 'base64'));
    if (proto === 101) {
      assert.equal(open, undefined);
      const data = decode('pb_fat_action_before');
      open = { id: data.id, source: data.src_id, type: data.type, tid: Number(data.ab_tid), aims: data.aim_list ?? [], hits: [] };
      casts.push(open);
    } else if (proto === 106) {
      const harm = decode('pb_fat_harm');
      assert.ok(harm.id > 0);
      assert.equal(open?.id, harm.id);
      assert.equal(open.hits.length, 0, 'one hit packet per action');
      open.hits.push(...harm.harm_list);
    } else if (proto === 102) {
      assert.equal(open?.id, decode('pb_fat_action_after').id);
      open = undefined;
    }
  }
  assert.equal(open, undefined);
  assert.equal(new Set(casts.map(c => c.id)).size, casts.length);
  return casts.filter(c => c.source === actor.id && c.tid);
}

test('Dream replaces the single thorn at the unlocked slot and keeps the passive out of 101', () => {
  for (const [star, expected] of [[0, 1103060101], [1, 6103060101], [5, 6103060102]]) {
    const [cast] = replay(hero(1030601, star, { initialEnergy: 1000 }));
    assert.equal(cast.tid, expected);
    assert.deepEqual(cast.aims, [202]);
    assert.equal(cast.hits[0].aim_id, 202);
  }
  const casts = replay(hero(1030601, 8), 2);
  const thorns = casts.find(c => c.tid === 6103060106);
  assert.equal(thorns.aims.length, 3);
  assert.deepEqual(thorns.aims, thorns.hits.map(hit => hit.aim_id));
  assert.ok(thorns.hits.every(hit => hit.sub_harm_list?.[0]?.aim_id === hit.aim_id));
  assert.ok(casts.every(c => c.tid !== 2103060113));
});

test('Iblis uses the special timeline and a separate sword hit', () => {
  const casts = replay(hero(4040101, 5, { initialTianji: 3 }));
  assert.equal(casts[0].tid, 6404010116);
  assert.deepEqual(casts[0].aims, [201, 202, 203, 204, 205, 206]);
  assert.ok(casts.some(c => c.tid === 6404010101 && c.hits.length === 1));
});

test('Eva pursuit gets its own caster, aims and hit packet after an ally moves', () => {
  const eva = hero(3040101, 5, { initialEnergy: 1000 });
  const ally = hero(2010101, 0, { id: 102, loc: 1, speed: 100 });
  const pursuit = replay(eva, 1, [ally]).find(c => c.tid === 6304010101);
  assert.ok(pursuit);
  assert.equal(pursuit.hits.length, 3);
  assert.deepEqual(pursuit.aims, pursuit.hits.map(hit => hit.aim_id));
});

test('Xi Ye anchors the enhanced attack on one target and hits only its neighbors', () => {
  const actor = hero(4040301, 10, { initialTianji: 3 });
  const ally = hero(2010101, 0, { id: 102, loc: 1, speed: 100 });
  const casts = replay(actor, 10, [ally]);
  const enhanced = casts.find(c => c.tid === 6404030101);
  assert.ok(enhanced);
  assert.deepEqual(enhanced.aims, [202, 201, 203, 205]);
  assert.deepEqual(enhanced.hits.filter(hit => hit.is_ab_aim).map(hit => hit.aim_id), enhanced.aims);
  const [normal] = replay(hero(4040301, 5));
  assert.equal(normal.tid, 1404030101);
  assert.deepEqual(normal.aims, [202, 205]);
});

test('Nanaiko counter is a type 7 cast with its own attacker as the aim', () => {
  const casts = replay(hero(5040601, 8), 2);
  const counter = casts.find(c => c.tid === 6504060103);
  assert.equal(counter?.type, 7);
  assert.deepEqual(counter.aims, [counter.hits[0].aim_id]);
  assert.equal(counter.hits[0].src_id, 101);
});

test('all hero replays keep primary hit targets and action boundaries consistent', () => {
  const types = readFightAbilityTypes();
  assert.equal(heroTables.Ability.size, 77);
  for (const tid of heroTables.Ability.keys()) {
    for (const star of [6, 8, 10]) {
      const actor = hero(tid, star, { initialEnergy: 1000, initialTianji: 3 });
      const ally = hero(2010101, 0, { id: 102, loc: 1, speed: 100 });
      for (const cast of replay(actor, 5, [ally])) {
        assert.ok(types.has(cast.tid), `${tid} unknown action ${cast.tid}`);
        for (const hit of cast.hits) {
          if (!hit.is_ab_aim || hit.type === 107 || hit.src_id !== actor.id) continue;
          assert.ok(cast.aims.includes(hit.aim_id), `${tid} action ${cast.tid} misses ${hit.aim_id}`);
        }
      }
    }
  }
});
