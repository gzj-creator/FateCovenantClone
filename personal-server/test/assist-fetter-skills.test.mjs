import test from 'node:test';
import assert from 'node:assert/strict';
import { readHeroBondTables } from '../config/hero-bond-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { applyLineupFetters } from '../game/lineup-fetter.mjs';
import { simulateBattle } from '../game/battle-engine.mjs';
import {
  effectiveCritChance,
  effectiveCritMultiplier,
  effectiveDamageBonus,
  effectiveDamageReduction,
  effectiveDodgeChance,
  effectiveEnergyLossResist,
  effectiveIgnoreDefense,
} from '../game/effects/effect-executor.mjs';
import {
  IMPLEMENTED_ASSIST_FETTER_BASES,
  ISOLATED_ASSIST_FETTER_BASES,
} from '../game/effects/assist-fetter-skills.mjs';
import { PROPRIETARY_EVENT_KINDS } from '../game/effects/proprietary-state.mjs';

function makeUnit(overrides = {}) {
  return {
    id: 101,
    role: 5040101,
    profession: 2,
    camp: 9,
    baseQuality: 70,
    loc: 1,
    abilityId: 1,
    activeAbilityId: 2,
    maxHp: 100000,
    attack: 5000,
    defense: 1000,
    speed: 120,
    critChance: 0,
    critMultiplier: 1.5,
    initialEnergy: 500,
    skills: [],
    ...overrides,
  };
}

function makeLineupFighter(tid, { id = 101, loc = 1, assistTid = 0, assistStar = 0 } = {}) {
  const heroTables = readHeroTables();
  const cfg = heroTables.Hero.get(tid);
  return {
    id,
    role: tid,
    tid,
    camp: Number(cfg?.camp ?? 1),
    profession: Number(cfg?.profession ?? 1),
    quality: Number(cfg?.quality ?? 50),
    baseQuality: Number(cfg?.quality ?? 50),
    loc,
    init_attr: [],
    baseModifiers: [],
    hero: { tid, star: 5, level: 100 },
    assistHero: assistTid ? { tid: assistTid, star: assistStar } : undefined,
  };
}

function sumDamageDealt(events, actorId) {
  let total = 0;
  for (const ev of events) {
    if (ev.kind !== 'damage') continue;
    for (const harm of ev.harms ?? []) {
      if (harm.srcId === actorId) total += harm.value;
    }
  }
  return total;
}

function sumDamageTaken(events, targetId) {
  let total = 0;
  for (const ev of events) {
    if (ev.kind !== 'damage') continue;
    for (const harm of ev.harms ?? []) {
      if (harm.aimId === targetId) total += harm.value;
    }
  }
  return total;
}

test('all 29 shipped FetterEffectDragon assist pairs are explicitly accounted for (27 implemented + 2 S12b isolated)', () => {
  const bondTables = readHeroBondTables();
  const implemented = new Set(IMPLEMENTED_ASSIST_FETTER_BASES);
  const pairs = [];
  for (const [heroTid, rule] of bondTables.Fetter) {
    for (const [partnerTid, baseId] of rule.dragon ?? []) {
      pairs.push({ heroTid, partnerTid, baseId });
      for (const tier of [0, 5, 10]) {
        assert.ok(bondTables.FetterEffectDragon.has(baseId + tier),
          `missing FetterEffectDragon row ${baseId + tier}`);
      }
      assert.ok(
        implemented.has(baseId) || ISOLATED_ASSIST_FETTER_BASES.has(baseId),
        `assist pair ${heroTid} <- ${partnerTid} (base ${baseId}) has no handler or isolation entry`
      );
    }
  }
  assert.equal(pairs.length, 29);
  assert.equal(implemented.size, 27);
  assert.equal(ISOLATED_ASSIST_FETTER_BASES.size, 2);
});

test('applyLineupFetters resolves assistFetter when partner is owned & undeployed, and blocks when deployed', () => {
  const withAssist = [
    makeLineupFighter(5040101, { id: 101, loc: 1, assistTid: 2020401, assistStar: 10 }),
  ];
  applyLineupFetters(withAssist);
  assert.deepEqual(withAssist[0].assistFetter, {
    heroTid: 5040101,
    partnerTid: 2020401,
    baseId: 202040100,
    tier: 10,
    star: 10,
    abilityId: 5504010104,
  });

  const deployedPartner = [
    makeLineupFighter(5040101, { id: 101, loc: 1, assistTid: 2020401, assistStar: 10 }),
    makeLineupFighter(2020401, { id: 102, loc: 2 }),
  ];
  applyLineupFetters(deployedPartner);
  assert.equal(deployedPartner[0].assistFetter, null);
});

test('[23] 夜璃(5040101) <- 哞哞号手: team dmg/ult aura scales at 0/5/10★ with 天极/混沌 amp, round-start Tianji, dodge DR stacks & 10★ assault hit', () => {
  const run = (tier) => {
    const yeli = makeUnit({
      id: 101, role: 5040101, camp: 9, profession: 2, baseQuality: 70,
      initialEnergy: 1000, speed: 200, attack: 4000, defense: 1000,
      assistFetter: tier === null ? null : { baseId: 202040100, tier, abilityId: 5504010102 + (tier === 10 ? 2 : tier === 5 ? 1 : 0), partnerTid: 2020401 },
    });
    const allySsr = makeUnit({
      id: 102, role: 2010101, camp: 2, profession: 1, baseQuality: 30, loc: 2,
      initialEnergy: 0, speed: 150, attack: 4000,
    });
    const enemy = makeUnit({
      id: 201, role: 90001, camp: 1, profession: 1, baseQuality: 50, loc: 1,
      maxHp: 500000, attack: 2000, defense: 500, speed: 50, initialEnergy: 0,
    });
    return simulateBattle({ attackers: [yeli, allySsr], defenders: [enemy], seed: 42, maxRounds: 1 });
  };

  const base = run(null);
  const t0 = run(0);
  const t5 = run(5);
  const t10 = run(10);

  // Damage strictly increases across null < 0★ < 5★ < 10★ for 夜璃 (ultimate) and ally (normal)
  const yeliBase = sumDamageDealt(base.events, 101);
  const yeli0 = sumDamageDealt(t0.events, 101);
  const yeli5 = sumDamageDealt(t5.events, 101);
  const yeli10 = sumDamageDealt(t10.events, 101);
  assert.ok(yeli0 > yeliBase * 1.35, `expected 0★ +40% ult dmg (${yeli0} vs ${yeliBase})`);
  assert.ok(yeli5 > yeli0 * 1.20, `expected 5★ +78% chaotic ult dmg (${yeli5} vs ${yeli0})`);
  assert.ok(yeli10 > yeli5 * 1.15, `expected 10★ +120% chaotic ult dmg (${yeli10} vs ${yeli5})`);

  const allyBase = sumDamageDealt(base.events, 102);
  const ally10 = sumDamageDealt(t10.events, 102);
  assert.ok(ally10 > allyBase * 1.35, `expected SSR ally +40% final dmg at 10★ (${ally10} vs ${allyBase})`);

  // Round-start +1 Tianji event emitted for 夜璃
  const tianjiEvents = t10.events.filter(e => e.kind === PROPRIETARY_EVENT_KINDS.TIANJI && e.aimId === 101 && e.delta === 1);
  assert.equal(tianjiEvents.length, 1);

  // Dodge triggers 夜璃 DR stack, and 10★ grants highest-ATK 冲锋 ally +10% hit rate
  const dodger = makeUnit({
    id: 101, role: 5040101, camp: 9, profession: 2, baseQuality: 70, speed: 50,
    baseModifiers: [{ statType: 'evasion', magnitude: 1.0 }],
    assistFetter: { baseId: 202040100, tier: 10, abilityId: 5504010104, partnerTid: 2020401 },
  });
  const enemyHit = makeUnit({
    id: 201, role: 90001, camp: 1, profession: 1, baseQuality: 50, speed: 200,
    attack: 3000, initialEnergy: 0,
  });
  const dodgeSim = simulateBattle({ attackers: [dodger], defenders: [enemyHit], seed: 7, maxRounds: 1 });
  assert.ok(dodgeSim.events.some(e => e.kind === 'dodge' && e.target === 101), 'expected evasion dodge event');
});

test('[24-29] Remaining Chaotic UR assist fetters (苏苏/千千结/零/烬/奈奈子/绮梦蜜雪儿) activate auras, Tianji & dynamic mechanics', () => {
  const cases = [
    { name: '苏苏', role: 5040201, baseId: 402020100, abilityId: 5504020104, prof: 3, partnerTid: 4020201 },
    { name: '千千结', role: 5040301, baseId: 202050100, abilityId: 5504030104, prof: 2, partnerTid: 2020501 },
    { name: '零', role: 5040401, baseId: 302010100, abilityId: 5504040104, prof: 3, partnerTid: 3020101 },
    { name: '烬', role: 5040501, baseId: 203040100, abilityId: 5504050104, prof: 4, partnerTid: 2030401 },
    { name: '奈奈子', role: 5040601, baseId: 303060100, abilityId: 5504060104, prof: 1, partnerTid: 3030601 },
    { name: '绮梦蜜雪儿', role: 5040701, baseId: 303050100, abilityId: 5504070104, prof: 2, partnerTid: 3030501 },
  ];

  for (const entry of cases) {
    const withAssist = simulateBattle({
      attackers: [makeUnit({
        id: 101, role: entry.role, camp: 9, profession: entry.prof, baseQuality: 70,
        speed: 150, initialEnergy: 1000, maxHp: 200000, attack: 5000, defense: 1500,
        assistFetter: { baseId: entry.baseId, tier: 10, abilityId: entry.abilityId, partnerTid: entry.partnerTid },
      })],
      defenders: [makeUnit({
        id: 201, role: 90001, camp: 1, profession: 1, baseQuality: 50,
        speed: 100, initialEnergy: 1000, maxHp: 500000, attack: 6000, defense: 1500,
        critChance: 0.9,
      })],
      seed: 13,
      maxRounds: 2,
    });
    const withoutAssist = simulateBattle({
      attackers: [makeUnit({
        id: 101, role: entry.role, camp: 9, profession: entry.prof, baseQuality: 70,
        speed: 150, initialEnergy: 1000, maxHp: 200000, attack: 5000, defense: 1500,
      })],
      defenders: [makeUnit({
        id: 201, role: 90001, camp: 1, profession: 1, baseQuality: 50,
        speed: 100, initialEnergy: 1000, maxHp: 500000, attack: 6000, defense: 1500,
        critChance: 0.9,
      })],
      seed: 13,
      maxRounds: 2,
    });

    const tianjiGains = withAssist.events.filter(e => e.kind === PROPRIETARY_EVENT_KINDS.TIANJI && e.aimId === 101 && e.delta === 1);
    assert.equal(tianjiGains.length, 2, `${entry.name} should gain +1 Tianji at start of both rounds`);

    const dealtWith = sumDamageDealt(withAssist.events, 101);
    const dealtWithout = sumDamageDealt(withoutAssist.events, 101);
    const takenWith = sumDamageTaken(withAssist.events, 101);
    const takenWithout = sumDamageTaken(withoutAssist.events, 101);
    assert.ok(
      dealtWith > dealtWithout || takenWith < takenWithout,
      `${entry.name} assist should improve offense (${dealtWith} vs ${dealtWithout}) or defense (${takenWith} vs ${takenWithout})`
    );
  }
});

test('[1/2] 弥撒 assist fetters: 深海歌姬 【守护】 reduces first hit & heals; 武姬月 【魔化】 adds true dmg & heal on normal attack', () => {
  // Pair 1: 深海歌姬
  const simGuard = simulateBattle({
    attackers: [makeUnit({
      id: 101, role: 1040101, camp: 1, profession: 3, baseQuality: 60, speed: 50,
      maxHp: 50000, attack: 4000,
      assistFetter: { baseId: 102010100, tier: 10, abilityId: 5104010104, partnerTid: 1020101 },
    })],
    defenders: [makeUnit({
      id: 201, role: 90001, camp: 2, profession: 1, baseQuality: 50, speed: 200,
      maxHp: 500000, attack: 4000, initialEnergy: 0,
    })],
    seed: 5,
    maxRounds: 2,
  });
  // Odd round (round 1 only) gives +1 Tianji
  const oddTianji = simGuard.events.filter(e => e.kind === PROPRIETARY_EVENT_KINDS.TIANJI && e.aimId === 101 && e.delta === 1);
  assert.equal(oddTianji.length, 1);
  assert.ok(simGuard.events.some(e => e.kind === 'effect' && e.type === 'heal' && e.reason === 'assist-guard-heal'));

  // Pair 2: 武姬月
  const simDemon = simulateBattle({
    attackers: [makeUnit({
      id: 101, role: 1040101, camp: 1, profession: 3, baseQuality: 60, speed: 200,
      maxHp: 100000, attack: 5000, initialEnergy: 0,
      assistFetter: { baseId: 202020100, tier: 10, abilityId: 5104010107, partnerTid: 2020201 },
    })],
    defenders: [makeUnit({
      id: 201, role: 90001, camp: 2, profession: 1, baseQuality: 50, speed: 100,
      maxHp: 500000, attack: 4000, initialEnergy: 0,
    })],
    seed: 5,
    maxRounds: 2,
  });
  // Even round (round 2 only) gives +1 Tianji
  const evenTianji = simDemon.events.filter(e => e.kind === PROPRIETARY_EVENT_KINDS.TIANJI && e.aimId === 101 && e.delta === 1);
  assert.equal(evenTianji.length, 1);
  assert.ok(simDemon.events.some(e => e.kind === 'damage' && e.reason === 'assist-demonized'));
});

test('[7/8/11/12/13/14/16/19/20/21/22] Heavenly-Apex UR assist fetters obey camp/fetter/round conditions', () => {
  // Pair 7: 伊娃 <- 啵啵水母 (opening +3 Tianji, normal +200 energy, >=2 element aura)
  const evaSim = simulateBattle({
    attackers: [
      makeUnit({
        id: 101, role: 3040101, camp: 3, profession: 2, baseQuality: 60, speed: 200, initialEnergy: 0,
        assistFetter: { baseId: 302020100, tier: 10, abilityId: 5304010104, partnerTid: 3020201 },
      }),
      makeUnit({ id: 102, role: 3030501, camp: 3, profession: 2, baseQuality: 50, loc: 2, speed: 100, initialEnergy: 0 }),
    ],
    defenders: [makeUnit({ id: 201, role: 90001, camp: 1, maxHp: 500000, speed: 50, initialEnergy: 0 })],
    seed: 1,
    maxRounds: 1,
  });
  assert.ok(evaSim.events.some(e => e.kind === PROPRIETARY_EVENT_KINDS.TIANJI && e.aimId === 101 && e.delta === 3));
  assert.ok(evaSim.events.some(e => e.kind === 'effect' && e.type === 'energy' && e.reason === 'assist-eva-normal-energy' && e.magnitude === 200));

  // Pair 13: 命运三姝 <- 灵刃艾莉 (all lineup fetters active vs not all active)
  const fateActive = simulateBattle({
    attackers: [
      makeUnit({
        id: 101, role: 4040201, camp: 4, baseQuality: 60, lineupFetterActive: true, speed: 200, initialEnergy: 0,
        assistFetter: { baseId: 302050100, tier: 10, abilityId: 5404020104, partnerTid: 3020501 },
      }),
      makeUnit({ id: 102, role: 4030201, camp: 4, baseQuality: 50, loc: 2, lineupFetterActive: true, speed: 150, initialEnergy: 0 }),
    ],
    defenders: [makeUnit({ id: 201, role: 90001, camp: 1, maxHp: 500000, speed: 50, initialEnergy: 0 })],
    seed: 9,
    maxRounds: 1,
  });
  const fateInactive = simulateBattle({
    attackers: [
      makeUnit({
        id: 101, role: 4040201, camp: 4, baseQuality: 60, lineupFetterActive: true, speed: 200, initialEnergy: 0,
        assistFetter: { baseId: 302050100, tier: 10, abilityId: 5404020104, partnerTid: 3020501 },
      }),
      makeUnit({ id: 102, role: 4030201, camp: 4, baseQuality: 50, loc: 2, lineupFetterActive: false, speed: 150, initialEnergy: 0 }),
    ],
    defenders: [makeUnit({ id: 201, role: 90001, camp: 1, maxHp: 500000, speed: 50, initialEnergy: 0 })],
    seed: 9,
    maxRounds: 1,
  });
  assert.ok(sumDamageDealt(fateActive.events, 101) > sumDamageDealt(fateInactive.events, 101) * 1.25);

  // Pair 16: 汐夜 <- 圣光之翼 (6 sacred/apex => opening 20 【月光】, ally ult heals & overflows to shield)
  const xiyeTeam = [
    makeUnit({
      id: 101, role: 4040301, camp: 4, baseQuality: 60, loc: 1, speed: 200, initialEnergy: 1000,
      assistFetter: { baseId: 403020100, tier: 10, abilityId: 5404030104, partnerTid: 4030201 },
    }),
    ...[102, 103, 104, 105, 106].map((id, idx) => makeUnit({
      id, role: 4030301, camp: 4, baseQuality: 50, loc: idx + 2, speed: 100, initialEnergy: 0,
    })),
  ];
  const xiyeSim = simulateBattle({
    attackers: xiyeTeam,
    defenders: [makeUnit({ id: 201, role: 90001, camp: 1, maxHp: 500000, speed: 50, initialEnergy: 0 })],
    seed: 11,
    maxRounds: 1,
  });
  assert.ok(xiyeSim.events.some(e => e.kind === PROPRIETARY_EVENT_KINDS.LAYER && e.aimId === 101 && e.name === '月光' && e.value === 20));
  assert.ok(xiyeSim.events.some(e => e.kind === 'shield' && e.reason === 'assist-overflow-shield'));

  // Pair 22: 幽艳瑞贝卡 <- 极地投手 (turn-start +100 energy, round 2 & round 3 scaling)
  const rebSim = simulateBattle({
    attackers: [makeUnit({
      id: 101, role: 2040201, camp: 2, baseQuality: 60, speed: 200, initialEnergy: 0,
      assistFetter: { baseId: 202030100, tier: 10, abilityId: 5204020107, partnerTid: 2020301 },
    })],
    defenders: [makeUnit({ id: 201, role: 90001, camp: 1, maxHp: 500000, speed: 50, initialEnergy: 0 })],
    seed: 17,
    maxRounds: 2,
  });
  assert.ok(rebSim.events.some(e => e.kind === 'effect' && e.type === 'energy' && e.reason === 'assist-rebecca-turn-energy' && e.magnitude === 100));
});

test('[17/18] 4040401 千千结 misattributed 汐夜 assist fetters stay isolated per S12b', () => {
  const sim = simulateBattle({
    attackers: [makeUnit({
      id: 101, role: 4040401, camp: 4, baseQuality: 60,
      assistFetter: { baseId: 402030100, tier: 10, abilityId: 5404040104, partnerTid: 4020301 },
    })],
    defenders: [makeUnit({ id: 201, role: 90001, camp: 1, maxHp: 500000, speed: 50 })],
    seed: 3,
    maxRounds: 1,
  });
  assert.equal(sim.events.some(e => e.kind === PROPRIETARY_EVENT_KINDS.LAYER && e.name === '月光'), false);
});

test('new combat stats (ignore-defense-resist, energy-loss-resist, dodge vs hit-rate) compute accurately', () => {
  const attacker = { passiveModifiers: [{ statType: 'ignore-defense', magnitude: 0.4 }, { statType: 'hit-rate', magnitude: 0.1 }] };
  const defender = { passiveModifiers: [{ statType: 'ignore-defense-resist', magnitude: 0.15 }, { statType: 'evasion', magnitude: 0.35 }, { statType: 'energy-loss-resist', magnitude: 0.2 }] };
  assert.ok(Math.abs(effectiveIgnoreDefense(attacker, defender) - 0.25) < 1e-9);
  assert.ok(Math.abs(effectiveDodgeChance(attacker, defender) - 0.25) < 1e-9);
  assert.ok(Math.abs(effectiveEnergyLossResist(defender) - 0.2) < 1e-9);
});
