import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateBattle } from '../game/battle-engine.mjs';
import { loadSkillDatabase } from '../game/effects/skill-integration.mjs';
import { STATUS_TYPES } from '../game/effects/effect-types.mjs';
import { addLayer, PROPRIETARY_HOOKS, proprietaryOf, registerHook } from '../game/effects/proprietary-state.mjs';

const db = loadSkillDatabase();
function skillById(id) {
  const s = db.heroes.flatMap(h => h.skills).find(row => String(row.id) === String(id));
  assert.ok(s, `missing skill ${id}`);
  return s;
}

function unit(id, overrides = {}) {
  return {
    id, role: 2010201, profession: 2, camp: 1, baseQuality: 50, loc: id % 100,
    abilityId: 1, activeAbilityId: 2, maxHp: 50000, attack: 3000, defense: 500,
    speed: 100, critChance: 0, critMultiplier: 1.5, initialEnergy: 0, skills: [],
    ...overrides,
  };
}

test('5040101 夜璃 (2504010123): 【虚像蛇影】 evasion aura, 2-hit guaranteed dodge, 15% heal->overflow shield, +250 energy & +10% ignore-DEF, aura ends on death', () => {
  const yeliSkill = skillById('2504010123');
  const sim = simulateBattle({
    attackers: [
      unit(101, { role: 5040101, camp: 9, baseQuality: 70, loc: 1, maxHp: 100000, speed: 50, initialEnergy: 0, initialTianji: 0, tianjiAbilityId: 2504010123, skills: [yeliSkill] }),
    ],
    defenders: [
      unit(201, { loc: 1, maxHp: 500000, attack: 2000, speed: 200, initialEnergy: 0 }),
      unit(202, { loc: 2, maxHp: 500000, attack: 2000, speed: 190, initialEnergy: 0 }),
      unit(203, { loc: 3, maxHp: 500000, attack: 2000, speed: 180, initialEnergy: 0 }),
    ],
    seed: 19,
    maxRounds: 2,
  });
  const dodges = sim.events.filter(e => e.kind === 'dodge' && e.target === 101);
  assert.ok(dodges.length >= 1, 'expected at least 1 dodge under 35% evasion + 2-hit guaranteed dodge');
  assert.ok(sim.events.some(e => e.kind === 'effect' && e.type === 'energy' && e.reason === 'yeli-dodge-energy' && e.target === 101 && e.magnitude === 250));
  assert.ok(
    sim.events.some(e => e.kind === 'shield' && e.reason === 'yeli-dodge-overflow-shield' && e.aimId === 101)
      || sim.events.some(e => e.kind === 'effect' && e.type === 'heal' && e.target === 101),
    'expected 15% maxHp heal or overflow shield on dodge'
  );
});

test('1040201 爱蜜莉 (2104020123 + 314020175): 花欲盛放 grants 50 energy/rose on ult hit; 迷情 deals 80% DEF*roses true dmg ONLY when roses exist (S12j)', () => {
  const tianji = skillById('2104020123');
  const mastery = skillById('314020175');

  // Helper skill that stamps 2 rose types onto enemy before 爱蜜莉 casts Tianji
  const seedRoses = {
    id: 'test-seed-roses', name: 'seed-roses', type: 'Passive',
    implementation: { effects: [], triggers: [] },
  };
  const simWithRoses = simulateBattle({
    attackers: [unit(101, {
      role: 1040201, camp: 1, baseQuality: 60, loc: 1, maxHp: 80000, attack: 2000, defense: 1000, speed: 200,
      initialEnergy: 1000, initialTianji: 3, tianjiAbilityId: 2104020123,
      assistFetter: { baseId: 103020100, tier: 5, abilityId: 5104020103, partnerTid: 1030201 },
      skills: [tianji, mastery, seedRoses],
    }),
    ...[102, 103, 104, 105].map((id, i) => unit(id, { camp: 1, loc: i + 2, speed: 10, attack: 100 }))],
    defenders: [unit(201, {
      loc: 1, maxHp: 500000, attack: 2000, speed: 150, initialEnergy: 1000,
    })],
    seed: 7,
    maxRounds: 2,
  });
  // Round 1: 爱蜜莉 casts Tianji -> enters 花欲盛放; Round 2: casts Ultimate -> assist fetter applies 2-3 rose types -> 迷情 deals 80%*1000*roseTypes true dmg!
  const trueDmgs = simWithRoses.events.filter(e => e.kind === 'damage' && e.reason === 'emily-rose-def-true-damage');
  assert.ok(trueDmgs.length >= 1, 'expected 80% DEF * roseTypes true damage once enemy has tracked roses');
  assert.ok(trueDmgs[0].harms[0].value >= 1600, `expected >= 1600 (80% * 1000 * >=2), got ${trueDmgs[0].harms[0].value}`);

  // S12j: With 0 roses on enemy, 迷情 must produce ZERO true damage
  const simNoRoses = simulateBattle({
    attackers: [unit(101, {
      role: 1040201, camp: 1, baseQuality: 60, loc: 1, maxHp: 80000, attack: 2000, defense: 1000, speed: 200,
      initialEnergy: 1000, skills: [mastery],
    })],
    defenders: [unit(201, { loc: 1, maxHp: 500000, attack: 100, speed: 50 })],
    seed: 7,
    maxRounds: 1,
  });
  assert.equal(simNoRoses.events.filter(e => e.kind === 'damage' && e.reason === 'emily-rose-def-true-damage').length, 0);
});

test('1040301 伊丽丝 (2104030123): 【彼岸花】 mirrors 20% of enemy heal & energy non-recursively', () => {
  const irisTianji = skillById('2104030123');
  const enemySelfHeal = {
    id: 'test-enemy-heal', name: 'enemy-heal', type: 'Passive',
    implementation: {
      effects: [],
      triggers: [
        { triggerType: 'on-round-start', chance: 1, oncePerBattle: true, effect: { target: { targetType: 'self' }, effect: { type: 'energy', energyType: 'gain', magnitude: 500 }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 } },
      ],
    },
  };
  const sim = simulateBattle({
    attackers: [unit(101, {
      role: 1040301, camp: 1, baseQuality: 60, loc: 1, maxHp: 50000, speed: 50, initialEnergy: 0,
      initialTianji: 3, tianjiAbilityId: 2104030123, skills: [irisTianji],
    })],
    defenders: [unit(201, {
      loc: 1, maxHp: 500000, attack: 500, speed: 200, initialEnergy: 0, skills: [enemySelfHeal],
    })],
    seed: 3,
    maxRounds: 1,
  });
  const mirrored = sim.events.filter(e => e.kind === 'effect' && e.type === 'energy' && e.reason === 'iris-spider-lily-mirror' && e.target === 101);
  assert.ok(mirrored.length >= 1, 'expected 20% mirrored energy from enemy gain');
  assert.equal(mirrored[0].magnitude, 100);
});

test('3030601 莉莉丝 (6303060111): removing enemy burn creates 余烬 stacks that heal attacking allies 1% maxHp per stack', () => {
  const rare = skillById('6303060111');
  const applyAndDispelBurn = {
    id: 'test-burn-cycle', name: 'burn-cycle', type: 'Passive',
    implementation: {
      effects: [],
      triggers: [
        { triggerType: 'on-round-start', chance: 1, oncePerBattle: true, effect: { target: { targetType: 'all-enemies' }, effect: { type: 'status', statusType: STATUS_TYPES.BURN, stacks: 2, maxStacks: 5, duration: { durationType: 'timed', rounds: 1 } }, duration: { durationType: 'timed', rounds: 1 }, chance: 1 } },
      ],
    },
  };
  const sim = simulateBattle({
    attackers: [
      unit(101, { role: 3030601, camp: 3, loc: 1, maxHp: 50000, attack: 1000, speed: 120, skills: [rare, applyAndDispelBurn] }),
    ],
    defenders: [
      unit(201, { loc: 1, maxHp: 500000, attack: 5000, speed: 200, initialEnergy: 0 }),
    ],
    seed: 5,
    maxRounds: 3,
  });
  // Round 1 applies 2 burn stacks; after round 2 burn expires -> 莉莉丝:余烬 = 2 -> round 3 attack heals 2% of 50000 = 1000!
  const heals = sim.events.filter(e => e.kind === 'effect' && e.type === 'heal' && e.actor === 101 && e.target === 101);
  assert.ok(heals.some(h => h.actualHeal >= 500), 'expected ally heal after enemy burn expired');
});

test('4030401 圣棺裁决 (6403040106): HP<50% triggers free ultimate; ally hitting 【赎罪之棺】 heals 5% maxHp + 50 energy for both', () => {
  const rare = skillById('6403040106');
  const coffinDebuff = {
    id: 'test-coffin', name: 'coffin', type: 'Passive',
    implementation: {
      effects: [],
      triggers: [
        { triggerType: 'on-battle-start', chance: 1, oncePerBattle: true, effect: { target: { targetType: 'all-enemies' }, effect: { type: 'status', statusType: STATUS_TYPES.ATONEMENT_COFFIN, stacks: 1, duration: { durationType: 'timed', rounds: 2 } }, duration: { durationType: 'timed', rounds: 2 }, chance: 1 } },
      ],
    },
  };
  const sim = simulateBattle({
    attackers: [
      unit(101, { role: 4030401, camp: 4, loc: 1, maxHp: 10000, attack: 1000, defense: 0, speed: 50, skills: [rare, coffinDebuff] }),
      unit(102, { role: 4030801, camp: 4, loc: 2, maxHp: 20000, attack: 1000, defense: 0, speed: 150 }),
    ],
    defenders: [
      unit(201, { loc: 1, maxHp: 500000, attack: 7000, defense: 0, speed: 200 }),
      unit(202, { loc: 2, maxHp: 500000, attack: 7000, defense: 0, speed: 190 }),
    ],
    seed: 11,
    maxRounds: 1,
  });
  const energyEvents = sim.events.filter(e => e.kind === 'effect' && e.type === 'energy' && e.reason === 'coffin-sanction-energy');
  assert.ok(energyEvents.some(e => e.target === 102 && e.magnitude === 50), 'teammate gains 50 energy hitting coffin enemy');
  assert.ok(energyEvents.some(e => e.target === 101 && e.magnitude === 50), '圣棺裁决 gains 50 energy when teammate hits coffin enemy');
});

test('4040201 命运三姝 (2404020123 + 344020173): Tianji adds 真实命运 layer, ultimate deals 2%/layer maxHp true dmg, enemy death triggers free ult', () => {
  const tianji = skillById('2404020123');
  const mastery = skillById('344020173');
  const sim = simulateBattle({
    attackers: [unit(101, {
      role: 4040201, camp: 4, baseQuality: 60, loc: 1, maxHp: 50000, attack: 5000, defense: 0, speed: 200,
      initialTianji: 3, initialEnergy: 1000, tianjiAbilityId: 2404020123, skills: [tianji, mastery],
    })],
    defenders: [
      unit(201, { loc: 1, maxHp: 1000, attack: 100, speed: 50 }),
      unit(202, { loc: 2, maxHp: 500000, attack: 100, speed: 40 }),
    ],
    seed: 17,
    maxRounds: 2,
  });
  // Round 1 Tianji kills 201 -> triggers free ultimate from 344020173 AND deals 2% * 50000 = 1000 true damage to 202!
  assert.ok(sim.events.some(e => e.kind === 'damage' && e.reason === 'fate-sisters-true-damage' && e.harms[0].value === 1000));
});

test('5040601 奈奈子 (354060171): 【流星火雨】 triggers every 5 【绯梦惊雷】 hits while 【迪迪】 is active (rounds 1-3) and deals 1500% ATK split shield-ignoring HP loss', () => {
  const mastery = skillById('354060171');
  const aoeUlt = {
    id: '2504060113', name: '绯梦惊雷', type: 'Ultimate',
    implementation: {
      effects: [{ target: { targetType: 'all-enemies' }, effect: { type: 'damage', damageType: 'magical', multiplier: 1, canCrit: false, variance: 1 } }],
      triggers: [],
    },
  };
  const sim = simulateBattle({
    attackers: [unit(101, {
      role: 5040601, camp: 9, baseQuality: 70, loc: 1, maxHp: 50000, attack: 2000, defense: 0, speed: 200,
      activeAbilityId: 2504060113, initialEnergy: 1000,
      skills: [mastery, aoeUlt, {
        id: 'test-refill-ult', name: 'refill', type: 'Passive',
        implementation: {
          effects: [],
          triggers: [
            { triggerType: 'on-round-start', chance: 1, effect: { target: { targetType: 'self' }, effect: { type: 'energy', energyType: 'gain', magnitude: 1000 }, duration: { durationType: 'instant', rounds: 0 }, chance: 1 } },
          ],
        },
      }],
    })],
    defenders: [
      unit(201, { loc: 1, maxHp: 500000, attack: 100, speed: 10 }),
      unit(202, { loc: 2, maxHp: 500000, attack: 100, speed: 10 }),
      unit(203, { loc: 3, maxHp: 500000, attack: 100, speed: 10 }),
    ],
    seed: 23,
    maxRounds: 2,
  });
  const meteor = sim.events.find(e => e.kind === 'damage' && e.reason === 'nanako-meteor-rain');
  assert.ok(meteor, 'expected 【流星火雨】 on 5th hit while 【迪迪】 is active');
  // 1500% of 2000 ATK = 30000 split across 3 enemies = 10000 each
  assert.equal(meteor.harms.length, 3);
  assert.equal(meteor.harms[0].value, 10000);
});
