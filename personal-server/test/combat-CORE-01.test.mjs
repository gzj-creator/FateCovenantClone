import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameCodec, serializedBinary } from '../protocol/game-codec.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { assembleLineup, buildLineupAttrInfo, lineupAttributeStateKey } from '../game/attribute-service.mjs';
import { simulatePvpBattle } from '../game/pvp-battle.mjs';
import { simulateBattle } from '../game/battle-engine.mjs';
import { actionList, reportBattle } from '../game/mission-fight-service.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';

const codec = createGameCodec();
const heroTables = readHeroTables();
const tables = readGameTables();
const valkyrie = { uid: 17, tid: 1202919, star: 10, quality: 60, level: 19 };

function setup(equip, tid = 3040101) {
  const hero = { tid, uid: '101', level: 67, star: 5, fantasy_equip: 17, fantasy_tid: equip.tid };
  const inventory = codec.pack('pb_fantasy_equip_res', { equips: [equip], max_equip_id: 17 });
  const model = {
    state: { modules: { value: [[518, { value: [serializedBinary(inventory)] }]] } },
    heroInfo: { hero_list: [hero] },
    playLineups: [{ type: 1, team_list: [{ team_id: 1, fighter_list: [{ hero_id: hero.uid, loc: 1 }] }] }]
  };
  return { model, hero, heroTables, codec };
}

test('518 inventory selection, duplicate owner, missing UID and same UID upgrades', () => {
  const args = setup(valkyrie);
  const current = assembleLineup(args).entries[0];
  const key = lineupAttributeStateKey(args);
  assert.notEqual(key, lineupAttributeStateKey(setup({ ...valkyrie, level: 18 })));
  args.hero.fantasy_equip = 0;
  const baseline = assembleLineup(args).entries[0];
  assert.equal(current.stats.attack, Math.floor((baseline.stats.attack + 149040) * 1.2));
  assert.equal(current.stats.hp, Math.floor((baseline.stats.hp + 894240) * 1.2));
  assert.ok(current.power > baseline.power);
  args.hero.fantasy_equip = 18;
  assert.equal(assembleLineup(args).totalPower, baseline.power);
  args.hero.fantasy_equip = 17;
  args.model.heroInfo.hero_list.push({ ...args.hero, tid: 2020601, uid: '102' });
  assert.equal(assembleLineup(args).totalPower, baseline.power);
});

test('all 312 tiers select one set of static bonuses and enforce exclusive owner', () => {
  let checked = 0;
  for (const row of tables.FantasyEquip.values()) {
    if (![2,3].includes(row.type)) continue;
    for (const [i,config] of row.skill.entries()) {
      const star = row.star + i;
      const equip = { uid: 17, tid: row.tid, level: 1, quality: star >= 6 || row.type === 3 ? 60 : 50, star };
      const args = setup(equip, row.hero || 3040101);
      const entry = assembleLineup(args).entries[0];
      assert.equal(entry.equipment.abilityId, tables.FantasySkill.get(config).skill[0]);
      assert.deepEqual(entry.equipment.skillAttrs, tables.FantasySkill.get(config).add_attr);
      if (row.type === 2) {
        const other = assembleLineup(setup(equip, 5040201)).entries[0];
        assert.equal(other.equipment.abilityId, null);
        assert.ok(other.sources.some(s => s.play.startsWith('fantasy-star:')));
      }
      checked++;
    }
  }
  assert.equal(checked, 312);
});

test('Valkyrie enters combat on both sides, empowers the owner once and keeps a readable report', () => {
  const args = setup(valkyrie);
  const roster = assembleLineup(args);
  const info = buildLineupAttrInfo(args).lineup_attr.attr_list[0];
  assert.deepEqual(info.skills.filter(id => id >= 210900505 && id <= 210900510), [210900510]);
  const { simulation, battle } = simulatePvpBattle({ codec, attacker: roster, defender: roster, seedText: 'fc1' });
  const entries = simulation.events.filter(e => e.kind === 'equipment-enter');
  assert.equal(entries.length, 2);
  for (const event of entries) {
    assert.equal(event.attack, Math.floor(roster.entries[0].stats.attack * 1.3));
    assert.equal(event.maxHp, Math.floor(roster.entries[0].stats.hp * 1.3));
    assert.equal(battle.fighter_list.find(f => f.id === event.srcId).max_hp, event.maxHp);
  }
  assert.ok(battle.action_list.length > 0);
});

test('main mission 201 projection uses the owned equipment and removes it on unequip', () => {
  const { model, hero } = setup(valkyrie);
  const fight = () => reportBattle(codec, model, { missionId: 10202 }, {}, readAttributeTables());
  const equipped = fight();
  const unit = equipped.fighter_list.find(f => f.role === hero.tid);
  assert.ok(unit.ability_list.includes(210900510));
  assert.equal(unit.max_hp, equipped.simulation.attackers[0].maxHp);
  assert.ok(equipped.action_list.length);
  hero.fantasy_equip = 0;
  const after = fight().fighter_list.find(f => f.role === hero.tid);
  assert.ok(!after.ability_list.includes(210900510));
  assert.ok(after.attack < unit.attack);
});

function duel(equipment, rounds, overrides = {}) {
  const unit = { id: 101, role: 2020601, initialEnergy: 0, activeAbilityId: null, abilityId: 1,
    maxHp: 5000000, defense: 0, attack: 10000, speed: 110, critChance: 0, skills: [] };
  return simulateBattle({
    attackers: [{ ...unit, equipment, ...overrides }],
    defenders: [{ ...unit, id: 201, role: 1, speed: 90, attack: 1 }],
    maxRounds: rounds, seed: 23
  });
}

test('A12 checks the pre-hit lock count and reports capped true damage from the seventh hit', () => {
  const item = { tid: 1201219, star: 10, abilityId: 210200510 };
  const battle = duel(item, 10);
  const locks = battle.events.filter(e => e.statusType === 'fantasy-lock');
  assert.deepEqual(locks.map(e => e.stacks), [1, 2, 3, 4, 5, 6, 7, 8, 8, 8]);
  const extra = battle.events.filter(e => e.kind === 'damage' && e.harms[0].prompt === 102);
  assert.deepEqual(extra.map(e => e.id), locks.slice(6).map(e => e.id));
  assert.deepEqual(extra.map(e => e.harms[0].value), [28000, 28000, 28000, 28000]);
  assert.ok(actionList(codec, battle).length);
  assert.equal(duel(item, 1).events.find(e => e.statusType === 'fantasy-lock').stacks, 1);
  assert.ok(!duel(item, 1, { role: 3040101 }).events.some(e => e.statusType === 'fantasy-lock'));
  assert.ok(!duel(item, 1, { attack: 100000000 }).events.some(e => e.statusType === 'fantasy-lock'));
});

test('B01 counters do not recurse, and five-star reentry respects the cooldown and first-entry limit', () => {
  const full = duel({ ...valkyrie, abilityId: 210900510 }, 10);
  const casts = full.events.filter(e => e.kind === 'action-start' && e.srcId === 101);
  assert.equal(casts.length, 13);
  assert.equal(full.events.filter(e => e.statusType === 'war-final').at(-1).stacks, 5);
  assert.equal(full.events.filter(e => e.statusType === 'war-reduction').at(-1).stacks, 3);
  const first = duel({ ...valkyrie, star: 5, abilityId: 210900505 }, 10);
  const entries = first.events.filter(e => e.kind === 'equipment-enter');
  assert.deepEqual(entries.map(e => [e.round, e.attack]), [[3, 11500], [10, 11500]]);
  assert.deepEqual(first, duel({ ...valkyrie, star: 5, abilityId: 210900505 }, 10));
});
