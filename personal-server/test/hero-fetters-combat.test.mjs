import assert from 'node:assert/strict';
import test from 'node:test';
import { createGameCodec } from '../protocol/game-codec.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { readHeroBondTables } from '../config/hero-bond-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { assembleLineup, buildLineupAttrInfo, createLineupAttributeCache } from '../game/attribute-service.mjs';
import { EffectExecutor, effectiveCritChance, effectiveCritMultiplier, effectiveDamageBonus, effectiveHealBonus, effectiveIgnoreDefense } from '../game/effects/effect-executor.mjs';
import { gatherFetterAttributes, teamFetterAttributes } from '../game/hero-fetter-rules.mjs';
import { applyLineupFetters } from '../game/lineup-fetter.mjs';
import { reportBattle } from '../game/mission-fight-service.mjs';
import { rosterFor, simulatePvpBattle } from '../game/pvp-battle.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';

const codec = createGameCodec();
const attributeTables = readAttributeTables();
const heroTables = readHeroTables();
const bondTables = readHeroBondTables();
const hero = (tid, extra = {}) => ({ uid: String(tid), tid: String(tid), level: 1, star: 0, count: 1, ...extra });
const fighter = (tid, loc, extra = {}) => ({ hero_id: String(tid), loc, index: loc, ...extra });

function freshModel(t, heroes, fighters) {
  const { store } = createGameFixture(t, codec, { seed: { freshAccount: true, roleId: 1 } });
  const model = store.read();
  model.heroInfo.hero_list = heroes;
  model.playLineups.find(lineup => lineup.type === 1).team_list[0].fighter_list = fighters;
  return model;
}

const firstBattle = (model, request = {}) => reportBattle(codec, model, { missionId: 10202 }, request, attributeTables);
const findAlly = (battle, tid) => battle.fighter_list.find(member => member.team === 1 && member.role === tid);
const entryFor = (model, tid) => assembleLineup({ model, heroTables, attributeTables }).entries.find(entry => entry.tid === tid);
const reportValue = (battle, tid, type) => findAlly(battle, tid).init_attr.find(row => row.type === type)?.value;

function combatFighter(tid, overrides = {}) {
  const { camp, profession } = heroTables.Hero.get(tid);
  return { tid, camp, profession, init_attr: [], ...overrides };
}

test('both opening pairs project a single passive window with team-local assist IDs in journey and PvP', t => {
  const roles = [3030601, 3030201, 4020201, 4020301];
  const model = freshModel(t, roles.map(tid => hero(tid)), roles.map((tid, i) => fighter(tid, i + 1)));
  const roster = rosterFor({ model });
  const duel = simulatePvpBattle({ codec, attacker: roster, defender: roster, seedText: 'opening-pairs' });
  for (const battle of [firstBattle(model), duel.battle]) {
    const packets = battle.action_list.map(bytes => codec.unpack('pb_generic', bytes));
    const decode = (proto, name) => packets.filter(p => p.proto === proto)
      .map(p => codec.unpack(name, Buffer.from(p.bin, 'base64')));
    const pairs = decode(101, 'pb_fat_action_before').filter(row => row.assist_list?.length);
    const ends = decode(102, 'pb_fat_action_after');
    const harms = decode(106, 'pb_fat_harm');
    const fighterById = id => battle.fighter_list.find(unit => Number(unit.id) === Number(id));
    assert.equal(pairs.length, battle === duel.battle ? 4 : 2);
    for (const cast of pairs) {
      const source = fighterById(cast.src_id);
      const partner = fighterById(cast.assist_list[0]);
      assert.equal(source.team, partner.team);
      assert.equal(partner.role, source.role === 3030601 ? 3030201 : 4020301);
      assert.equal(Number(cast.ab_tid ?? 0), 0);
      assert.equal(ends.filter(row => row.id === cast.id).length, 1);
      assert.ok(cast.aim_list.every(id => fighterById(id).team !== source.team));
      assert.deepEqual(harms.find(row => row.id === cast.id).harm_list.map(hit => hit.aim_id), cast.aim_list);
    }
  }
});

test('owning a benched partner applies only its collection slot to the hero panel and the battle', t => {
  const evan = 2010101, rebecca = 2010201;
  const model = freshModel(t, [hero(evan)], [fighter(evan, 6)]);
  const baseline = entryFor(model, evan);
  const cache = createLineupAttributeCache();
  const cachedPanel = () => cache.get({ model, heroTables, attributeTables });
  const before = cachedPanel();
  model.heroInfo.hero_list.push(hero(rebecca));
  const bonded = entryFor(model, evan);
  assert.equal(baseline.stats.hp, 480);
  assert.equal(bonded.stats.hp, 513);
  assert.equal(bonded.stats.attack, baseline.stats.attack);
  assert.equal(bonded.stats.physicalDefense, baseline.stats.physicalDefense);
  assert.equal(bonded.stats.magicDefense, baseline.stats.magicDefense);
  assert.ok(bonded.power > baseline.power);
  assert.equal(findAlly(firstBattle(model), evan).max_hp, 513);
  assert.equal(reportValue(firstBattle(model), evan, 47), undefined, 'lineup requires the partner on the field');
  assert.notEqual(cachedPanel(), before, 'the 1316 cache includes benched ownership');
  model.heroInfo.hero_list.pop();
  assert.equal(cachedPanel(), before);
});

test('Grace and Shadow Calamus have their own non-starter lineup attributes in journey and PvP', t => {
  const grace = 1020601, calamus = 2020601;
  const model = freshModel(t, [hero(grace), hero(calamus)], [fighter(grace, 1), fighter(calamus, 4)]);
  const battle = firstBattle(model);
  assert.equal(reportValue(battle, grace, 47), 2000);
  assert.equal(reportValue(battle, calamus, 29), 2500);
  const roster = rosterFor({ model });
  const duel = simulatePvpBattle({ codec, attacker: roster, defender: { entries: [roster.entries[1]] }, seedText: 'fetter-grace-calamus' });
  assert.equal(reportValue(duel.battle, grace, 47), 2000);
  assert.equal(reportValue(duel.battle, calamus, 29), 2500);
  assert.equal(duel.battle.fighter_list.find(member => member.team === 2).init_attr.some(row => row.type === 29), false);
});

test('battle uses the saved assist binding and its owned partner star, even with explicit positions', t => {
  const misa = 1040101, support = 1020101;
  const model = freshModel(t, [hero(misa, { star: 5 }), hero(support, { star: 5 })], [fighter(misa, 2, { fetter_tid: support })]);
  const request = { loc: [{ team_id: 1, loc: [{ hero_id: String(misa), loc: 6 }] }] };
  const replied = firstBattle(model, request);
  assert.equal(reportValue(replied, misa, 31), 3000);
  const owner = assembleLineup({ model, heroTables, attributeTables }).entries[0];
  const panel = buildLineupAttrInfo({ model, heroTables, attributeTables }).lineup_attr.attr_list;
  assert.equal(panel.find(member => member.tid === owner.uid).fight_attr_list.find(row => row.key === 31)?.value, '3000');
  const roster = rosterFor({ model });
  const duel = simulatePvpBattle({ codec, attacker: roster, defender: { entries: [roster.entries[0]] }, seedText: 'assist' });
  assert.equal(reportValue(duel.battle, misa, 31), 3000);
  const storedTeam = model.playLineups.find(lineup => lineup.type === 1).team_list[0];
  storedTeam.fighter_list.push(fighter(support, 4));
  assert.equal(reportValue(firstBattle(model), misa, 31), undefined, 'an on-field partner cannot assist');
  storedTeam.fighter_list.pop();
  model.heroInfo.hero_list.pop();
  assert.equal(reportValue(firstBattle(model, request), misa, 31), undefined, 'a stale binding cannot confer a bonus');
});

test('every shipped lineup row is evaluated from its own team condition', () => {
  const selectable = [...heroTables.Hero.values()].filter(row => row.camp >= 1 && row.camp <= 4 && row.chip > 0);
  const { Fetter, FetterEffectLineup } = bondTables;
  const conditionCounts = new Map();
  for (const [tid, effect] of FetterEffectLineup) {
    const { lineup_condition: condition, lineup_args: args } = Fetter.get(tid);
    const team = [combatFighter(tid)];
    conditionCounts.set(condition, (conditionCounts.get(condition) ?? 0) + 1);
    if (condition === 201) team.push(...args.map(partner => combatFighter(partner)));
    if (condition === 202) {
      const professions = [...new Set(selectable.map(row => row.profession))]
        .filter(profession => profession !== team[0].profession);
      for (const profession of professions.slice(0, args[0] - 1)) {
        team.push(combatFighter(selectable.find(row => row.profession === profession).tid));
      }
    }
    if (condition === 203 || condition === 204) {
      const [[category, required]] = args;
      const key = condition === 203 ? 'profession' : 'camp';
      const candidates = selectable.filter(row => row[key] === category && row.tid !== tid);
      const needed = required - Number(team[0][key] === category);
      team.push(...candidates.slice(0, needed).map(row => combatFighter(row.tid)));
    }
    assert.deepEqual(teamFetterAttributes(team)[0], effect.attr, `fetter for ${tid}`);
    team.pop();
    assert.deepEqual(teamFetterAttributes(team)[0], [], `below the threshold for ${tid}`);
  }
  assert.deepEqual(Object.fromEntries(conditionCounts), { 201: 45, 202: 4, 203: 4, 204: 8 });
});

test('every collection slot uses the collected hero and its own percentage attribute', () => {
  const values = new Map([[30, 700], [40, 1000], [50, 1600], [60, 1600], [70, 1600]]);
  let slots = 0;
  for (const [tid, rule] of bondTables.Fetter) {
    const { quality } = heroTables.Hero.get(tid);
    for (const [slot, args] of rule.gather_args.entries()) {
      const roster = new Map([tid, ...args].map(id => [id, hero(id)]));
      const expected = [[5, 6, 26, 27][slot], values.get(quality), slot + 1];
      assert.deepEqual(gatherFetterAttributes(tid, quality, roster), [expected], `collection ${tid}/${slot + 1}`);
      roster.delete(args[0]);
      assert.deepEqual(gatherFetterAttributes(tid, quality, roster), []);
      slots += 1;
    }
  }
  assert.equal(slots, 308);
});

test('the exclusive demigod weapon switches Calamus to the configured camp condition', () => {
  const calamus = combatFighter(2020601, { hero: hero(2020601) });
  const grace = combatFighter(1020601);
  const allies = [combatFighter(2020101), combatFighter(2020201)];
  assert.deepEqual(teamFetterAttributes([calamus, grace])[0], [[11, 2500]]);
  assert.deepEqual(teamFetterAttributes([calamus, ...allies])[0], []);
  Object.assign(calamus.hero, { fantasy_equip: 9, fantasy_tid: 1201219 });
  assert.deepEqual(teamFetterAttributes([calamus, grace])[0], []);
  assert.deepEqual(teamFetterAttributes([calamus, ...allies])[0], [[11, 2500]]);
  assert.deepEqual(teamFetterAttributes([grace, calamus])[0], [[23, 2000]]);
});

test('all configured assist bindings resolve to the original 0/5/10-star rows once', () => {
  const visited = new Set();
  for (const [tid, rule] of bondTables.Fetter) {
    for (const [partner, base] of rule.dragon ?? []) {
      for (const [star, offset] of [[0, 0], [4, 0], [5, 5], [9, 5], [10, 10]]) {
        const owner = combatFighter(tid, { assistHero: hero(partner, { star }) });
        const effect = bondTables.FetterEffectDragon.get(base + offset);
        assert.ok(effect, `binding ${tid}/${partner} at star ${star}`);
        visited.add(effect.tid);
        assert.deepEqual(teamFetterAttributes([owner])[0], effect.attr);
        assert.deepEqual(teamFetterAttributes([owner, combatFighter(partner)])[0], []);
      }
    }
  }
  assert.equal(visited.size, 87);
  assert.deepEqual([...bondTables.FetterEffectDragon.keys()].filter(key => !visited.has(key)), [202060100, 202060105, 202060110]);
});

test('lineup modifiers reach the crit, heal, penetration, ultimate and status calculations', () => {
  const calamus = combatFighter(2020601, { critChance: 0.05 });
  const technique = combatFighter(2020201, { critMultiplier: 1.5 });
  const forest = combatFighter(3020201);
  const twins = combatFighter(1030501);
  const sharpshooter = combatFighter(4030501);
  const youling = combatFighter(2030701);
  const jade = combatFighter(2030101, { id: 1, team: 1, alive: true });
  for (const team of [
    [calamus, combatFighter(1020601)],
    [technique, combatFighter(2020101)],
    [forest, combatFighter(3020301)],
    [twins, combatFighter(1030101)],
    [sharpshooter, combatFighter(4030401)],
    [youling, combatFighter(2030601)],
    [jade, combatFighter(2030501)]
  ]) applyLineupFetters(team, attributeTables);

  assert.equal(effectiveCritChance(calamus), 0.3);
  assert.equal(effectiveCritChance(calamus, twins), 0.3 - 0.25);
  assert.equal(effectiveCritMultiplier(technique), 1.85);
  assert.equal(effectiveHealBonus(forest), 0.25);
  assert.equal(effectiveIgnoreDefense(sharpshooter), 0.15);
  assert.equal(effectiveDamageBonus(youling, 'ultimate'), 0.15);
  assert.equal(effectiveDamageBonus(youling, 'attack'), 0);
  const enemy = { id: 2, team: 2, alive: true };
  const stun = { statusType: 'stun', rounds: 1 };
  assert.equal(new EffectExecutor({ random: () => 0.49 }).executeStatus(stun, enemy, jade), null);
  assert.equal(jade.debuffs, undefined);
  assert.equal(new EffectExecutor({ random: () => 0.5 }).executeStatus(stun, enemy, jade).type, 'status');
});
