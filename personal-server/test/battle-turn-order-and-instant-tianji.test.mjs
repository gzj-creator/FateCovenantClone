import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTurnOrder,
  FIGHT_ATTR,
  FIGHT_ENERGY_MAX,
  FIGHT_TIANJI_MAX,
  simulateBattle,
} from '../game/battle-engine.mjs';
import { compatibilitySpeed, assembleLineup } from '../game/attribute-service.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { loadSkillDatabase } from '../game/effects/skill-integration.mjs';
import { buildHeroSkillLoadout, selectFightActionIds } from '../game/hero-skill-loadout.mjs';
import { actionList } from '../game/mission-fight-service.mjs';
import { simulatePvpBattle } from '../game/pvp-battle.mjs';
import { FAT_ACTION } from '../game/effects/report-codes.mjs';
import { PROPRIETARY_EVENT_KINDS } from '../game/effects/proprietary-state.mjs';
import { createGameCodec } from '../protocol/game-codec.mjs';

const heroTables = readHeroTables();
const attributeTables = readAttributeTables();
const database = loadSkillDatabase();
const codec = createGameCodec();

function plainUnit(id, team, loc, overrides = {}) {
  return {
    id,
    team,
    role: 1010101,
    profession: (loc % 5) + 1,
    loc,
    maxHp: 500000,
    attack: 10,
    defense: 0,
    speed: 100,
    initialEnergy: 0,
    abilityId: 1101010101,
    activeAbilityId: null,
    skills: [],
    ...overrides,
  };
}

function buildRealUnit(id, tid, loc, heroOverrides = {}, unitOverrides = {}) {
  const cfg = heroTables.Hero.get(tid);
  const hero = {
    uid: String(id),
    tid,
    quality: cfg.quality,
    star: 10,
    level: 80,
    breakthrough_level: 5,
    mastery_level: 10,
    mastery_break: 5,
    rare: 0,
    diff: 0,
    mutant: 0,
    ...heroOverrides,
  };
  const loadout = buildHeroSkillLoadout({ hero, heroTables, skillDatabase: database });
  const actions = selectFightActionIds(loadout.abilityIds);
  return {
    id,
    role: tid,
    profession: Number(cfg.profession ?? 0),
    camp: Number(cfg.camp ?? 0),
    loc,
    maxHp: 500000,
    attack: 1000,
    defense: 0,
    speed: compatibilitySpeed(cfg),
    initialEnergy: 0,
    ...actions,
    skills: loadout.skills,
    ...unitOverrides,
  };
}

test('compatibilitySpeed is uniform (100) across all professions and indices', () => {
  for (const [tid, cfg] of heroTables.Hero.entries()) {
    assert.equal(compatibilitySpeed(cfg), 100, `hero ${tid} (profession ${cfg.profession}) must have uniform base speed 100`);
  }
});

test('default 6v6 turn order alternates 1->6 between attacker and defender regardless of profession', () => {
  const attackers = [1, 2, 3, 4, 5, 6].map(loc => plainUnit(100 + loc, 1, loc, { profession: [1, 5, 2, 4, 3, 1][loc - 1] }));
  const defenders = [1, 2, 3, 4, 5, 6].map(loc => plainUnit(200 + loc, 2, loc, { profession: [3, 4, 2, 5, 1, 3][loc - 1] }));
  const sim = simulateBattle({ attackers, defenders, seed: 1, maxRounds: 1 });
  const order = sim.events.filter(e => e.kind === 'action-start').map(e => e.srcId);
  assert.deepEqual(order, [101, 201, 102, 202, 103, 203, 104, 204, 105, 205, 106, 206]);
});

test('firstTeam=2 and higher-power PvP defender alternate 1->6 starting with team 2', () => {
  const attackers = [1, 2, 3].map(loc => plainUnit(100 + loc, 1, loc));
  const defenders = [1, 2, 3].map(loc => plainUnit(200 + loc, 2, loc));
  const sim = simulateBattle({ attackers, defenders, firstTeam: 2, seed: 2, maxRounds: 1 });
  const order = sim.events.filter(e => e.kind === 'action-start').map(e => e.srcId);
  assert.deepEqual(order, [201, 101, 202, 102, 203, 103]);

  // Real simulatePvpBattle: defender has higher level/power -> defender slot 1 acts first.
  const makeModel = (roleId, level) => ({
    state: { roleId, modules: { value: [] } },
    role: { level },
    heroInfo: {
      hero_list: [
        { uid: `${roleId}-1`, tid: 1010101, quality: heroTables.Hero.get(1010101).quality, star: 1, level, breakthrough_level: 0, mastery_level: 0, mastery_break: 0 },
        { uid: `${roleId}-2`, tid: 1010201, quality: heroTables.Hero.get(1010201).quality, star: 1, level, breakthrough_level: 0, mastery_level: 0, mastery_break: 0 },
      ]
    },
    playLineups: [{
      type: 1,
      team_list: [{ team_id: 1, fighter_list: [{ hero_id: `${roleId}-1`, loc: 1 }, { hero_id: `${roleId}-2`, loc: 2 }] }]
    }]
  });
  const weakAtk = assembleLineup({ model: makeModel(1, 5), lineupType: 1, heroTables, attributeTables });
  const strongDef = assembleLineup({ model: makeModel(2, 40), lineupType: 1, heroTables, attributeTables });
  assert.ok(strongDef.totalPower > weakAtk.totalPower);
  const pvp = simulatePvpBattle({ codec, attacker: weakAtk, defender: strongDef, seedText: 'b21-pvp-order', heroTables });
  const firstAction = pvp.simulation.events.find(e => e.kind === 'action-start');
  assert.equal(firstAction.srcId, 201, 'higher-power PvP defender slot 1 acts before weaker attacker slot 1');
});

test('explicit priority modifiers reorder units ahead of or behind 1->6 baseline', () => {
  // 千千结 (5040301) M1 【先发制人】 on slot 5 acts before everyone else in round 1.
  const qianqianjie = buildRealUnit(105, 5040301, 5, { star: 10, mastery_break: 1 }, { initialEnergy: 0 });
  const ally1 = plainUnit(101, 1, 1);
  const enemy1 = plainUnit(201, 2, 1);
  const simFirstStrike = simulateBattle({
    attackers: [ally1, qianqianjie],
    defenders: [enemy1],
    seed: 3,
    maxRounds: 1,
  });
  const firstStrikeOrder = simFirstStrike.events.filter(e => e.kind === 'action-start').map(e => e.srcId);
  assert.equal(firstStrikeOrder[0], 105, '千千结【先发制人】 on loc 5 must act before loc 1');

  // 绮梦·蜜雪儿 (5040701) M3 reduces enemy action priority at battle start -> all allies act before enemies.
  const michelle = buildRealUnit(102, 5040701, 2, { star: 10, mastery_break: 3 }, { initialEnergy: 0 });
  const simPrioDown = simulateBattle({
    attackers: [plainUnit(101, 1, 1), michelle, plainUnit(103, 1, 3)],
    defenders: [plainUnit(201, 2, 1), plainUnit(202, 2, 2)],
    seed: 4,
    maxRounds: 1,
  });
  const prioOrder = [...new Set(simPrioDown.events
    .filter(e => e.kind === 'action-start' || e.kind === 'status-skip')
    .map(e => e.srcId))];
  assert.deepEqual(prioOrder, [101, 102, 103, 201, 202], 'priority-reduced enemies must act after all normal-priority allies');
});

test('UR hero reaching 3/3 Tianji via normal attack immediately casts Tianji before the next unit acts and syncs 116/69', () => {
  const yeli = buildRealUnit(101, 5040101, 1, { star: 5, mastery_break: 0 }, { initialTianji: 2, initialEnergy: 0 });
  const enemy1 = plainUnit(201, 2, 1);
  const enemy2 = plainUnit(202, 2, 4);
  const sim = simulateBattle({
    attackers: [yeli],
    defenders: [enemy1, enemy2],
    seed: 5,
    maxRounds: 1,
  });
  const actions = sim.events.filter(e => e.kind === 'action-start').map(e => [e.srcId, e.abilityId]);
  assert.deepEqual(actions.slice(0, 3), [
    [101, 1504010101], // Yeli loc 1 normal attack: Tianji 2 -> 3
    [101, 2504010123], // Immediately triggers Yeli Tianji (3 -> 0) BEFORE enemy loc 1 acts!
    [201, 1101010101], // Enemy loc 1 acts next
  ]);
  const soulSyncs = actionList(codec, sim)
    .map(bin => codec.unpack('pb_generic', bin))
    .filter(g => g.proto === FAT_ACTION.ATTR_SYNC)
    .flatMap(g => codec.unpack('pb_fat_attr_sync', Buffer.from(g.bin, 'base64')).attr_list)
    .filter(a => a.aim_id === 101 && a.attr_type === FIGHT_ATTR.SOUL)
    .map(a => Number(a.attr_val ?? 0));
  assert.deepEqual(soulSyncs, [2, 3, 0], '116/69 SOUL stream must report opening 2 -> normal 3 -> instant Tianji 0');
});

test('Rebecca A2 refunds 1 Tianji cleanly (3->0->1) after immediate Tianji cast without cap clipping', () => {
  const rebeccaSkills = database.heroes.find(h => Number(h.id) === 2040201).skills;
  const rebecca = buildRealUnit(101, 2040201, 1, { star: 10, mastery_break: 0 }, {
    initialTianji: 3,
    initialEnergy: 0,
    skills: [
      ...buildRealUnit(101, 2040201, 1, { star: 10, mastery_break: 0 }).skills,
      ...rebeccaSkills.filter(s => ['4204020162', '4204020163'].includes(String(s.id))),
    ],
  });
  const enemy = plainUnit(201, 2, 1);
  const sim = simulateBattle({
    attackers: [rebecca],
    defenders: [enemy],
    seed: 6,
    maxRounds: 1,
  });
  const tjEvents = sim.events
    .filter(e => e.kind === PROPRIETARY_EVENT_KINDS.TIANJI && e.aimId === 101)
    .map(e => [e.reason, e.before, e.after]);
  assert.deepEqual(tjEvents.slice(0, 2), [
    ['deity-skill', 3, 0],
    ['h2040201-a2-refund', 0, 1],
  ]);
});

test('stunned UR hero at 3/3 holds Tianji until stun expires, then immediately triggers', () => {
  const stunner = plainUnit(201, 2, 1, {
    speed: 200,
    skills: [{
      id: 'test-opening-stun',
      type: 'Passive',
      implementation: {
        triggers: [{
          triggerType: 'on-round-start',
          oncePerBattle: true,
          effect: {
            target: { targetType: 'single' },
            effect: { type: 'status', statusType: 'stun' },
            duration: { durationType: 'timed', rounds: 1 },
            chance: 1,
          }
        }]
      }
    }]
  });
  const yeli = buildRealUnit(101, 5040101, 1, { star: 5, mastery_break: 0 }, { initialTianji: 3, initialEnergy: 0 });
  const sim = simulateBattle({
    attackers: [yeli],
    defenders: [stunner],
    seed: 7,
    maxRounds: 3,
  });
  let round = 0;
  const yeliByRound = [];
  for (const e of sim.events) {
    if (e.kind === 'round-start') round = e.round;
    if (e.kind === 'action-start' && e.srcId === 101) yeliByRound.push([round, e.abilityId]);
  }
  assert.equal(yeliByRound.filter(([r]) => r === 1).length, 0, 'stunned hero cannot cast Tianji in round 1');
  assert.equal(yeliByRound[0]?.[1], 2504010123, 'Tianji immediately triggers the instant stun expires');
  assert.equal(yeliByRound[1]?.[1], 1504010101, 'hero still takes its normal turn once free');
});

test('buildTurnOrder helper handles uneven formations cleanly', () => {
  const units = [
    { id: 104, team: 1, loc: 4, speed: 100, alive: true, buffs: [], debuffs: [] },
    { id: 106, team: 1, loc: 6, speed: 100, alive: true, buffs: [], debuffs: [] },
    { id: 201, team: 2, loc: 1, speed: 100, alive: true, buffs: [], debuffs: [] },
    { id: 202, team: 2, loc: 2, speed: 100, alive: true, buffs: [], debuffs: [] },
    { id: 203, team: 2, loc: 3, speed: 100, alive: true, buffs: [], debuffs: [] },
    { id: 205, team: 2, loc: 5, speed: 100, alive: true, buffs: [], debuffs: [] },
  ];
  assert.deepEqual(buildTurnOrder(units, 1).map(u => u.id), [104, 201, 106, 202, 203, 205]);
  assert.deepEqual(buildTurnOrder(units, 2).map(u => u.id), [201, 104, 202, 106, 203, 205]);
});
