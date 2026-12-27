import test from 'node:test';
import assert from 'node:assert/strict';
import { readHeroTables } from '../config/hero-tables.mjs';
import { FIGHT_ENERGY_MAX, simulateBattle } from '../game/battle-engine.mjs';
import { HERO_MODULES_BY_ID } from '../game/effects/heroes/index.mjs';
import { matchesDescription, tianjiCostFor } from '../game/effects/proprietary-rules.mjs';
import { loadSkillDatabase, getHeroSkills, registerPassiveTriggers, resolveActionSkill } from '../game/effects/skill-integration.mjs';
import { buildHeroSkillLoadout, selectFightActionIds } from '../game/hero-skill-loadout.mjs';
import { actionList } from '../game/mission-fight-service.mjs';
import { createGameCodec } from '../protocol/game-codec.mjs';

const HERO_ID = 4030501;
const heroTables = readHeroTables();
const db = loadSkillDatabase();
const codec = createGameCodec();
const mod = HERO_MODULES_BY_ID.get(HERO_ID);
const heroCfg = heroTables.Hero.get(HERO_ID);
const abilityCfg = heroTables.Ability.get(HERO_ID);

test('Valkyrie Wrath switches the normal animation and reports each target once', () => {
  for (const [star, expected] of [[2, 1403050101], [3, 6403050101], [6, 6403050101], [10, 6403050103]]) {
    const hero = { uid: '101', tid: HERO_ID, quality: heroCfg.quality, level: 80, star };
    const loadout = buildHeroSkillLoadout({ hero, heroTables, skillDatabase: db });
    const simulation = simulateBattle({
      attackers: [{
        id: 101, role: HERO_ID, loc: 1, maxHp: 50000, attack: 1000, defense: 100,
        speed: 200, initialEnergy: 0, skills: loadout.skills, ...selectFightActionIds(loadout.abilityIds)
      }],
      defenders: [1, 2, 4].map(loc => ({
        id: 200 + loc, role: 9002100, loc, maxHp: 80000, attack: 100, defense: 100, speed: 10
      })),
      seed: 23, maxRounds: 1
    });
    const packets = actionList(codec, simulation).map(bytes => codec.unpack('pb_generic', Buffer.from(bytes, 'base64')));
    const before = packets.filter(p => p.proto === 101)
      .map(p => codec.unpack('pb_fat_action_before', Buffer.from(p.bin, 'base64')))
      .find(p => Number(p.src_id) === 101 && p.aim_list?.length);
    assert.equal(Number(before.ab_tid), expected);
    const aims = before.aim_list.map(Number);
    assert.equal(aims.length, star < 3 ? 1 : 3);
    const hits = simulation.events.filter(e => e.kind === 'damage' && e.id === Number(before.id))
      .flatMap(e => e.harms).map(h => h.aimId);
    assert.deepEqual(hits, aims);
  }
});

test('hero 4030501 has a dedicated per-hero module synced with skill-database.json', () => {
  assert.ok(mod, 'hero module hero-4030501.mjs must be registered');
  assert.equal(Number(mod.HERO_ID), HERO_ID);
  const skills = getHeroSkills(HERO_ID, db);
  assert.ok(skills.length >= mod.CATALOG_SKILLS.length, 'catalog contains all module skills');
  const byId = new Map(skills.map(s => [String(s.id), s]));
  for (const catSkill of mod.CATALOG_SKILLS) {
    const stored = byId.get(String(catSkill.id));
    assert.ok(stored, 'catalog must include ' + catSkill.id);
    assert.equal(stored.type, catSkill.type, 'type match for ' + catSkill.id);
    assert.equal(stored.description, catSkill.description, 'description match for ' + catSkill.id);
  }
  for (const rule of mod.RULES ?? []) {
    const stored = byId.get(String(rule.skillId));
    assert.ok(stored, 'rule skillId must exist in catalog: ' + rule.skillId);
    assert.ok(matchesDescription(stored, rule.requires), 'rule.requires must match ' + rule.skillId);
  }
});

test('all registered passive triggers for hero 4030501 are well-formed', () => {
  const unit = {
    id: 101, role: HERO_ID, team: 1, loc: 1, camp: heroCfg.camp ?? 1, profession: heroCfg.profession ?? 1,
    hp: 10000, maxHp: 10000, attack: 1000, defense: 300, alive: true, buffs: [], debuffs: [], triggers: [],
  };
  registerPassiveTriggers(unit, db, { seed: 1, round: 1, allUnits: [unit] });
  for (const t of unit.triggers) {
    assert.ok(t.effect, 'trigger ' + t.id + ' has no effect');
    assert.ok(t.effect.effect && t.effect.effect.type, 'trigger ' + t.id + ' effect has no type');
  }
});

test('hero 4030501 executes its real 1:1 loadout in battle and encodes a valid replay', () => {
  const hero = {
    uid: String(HERO_ID),
    tid: HERO_ID,
    quality: heroCfg.quality,
    star: Math.min(10, heroCfg.max_star ?? 10),
    level: 80,
    breakthrough_level: 5,
    mastery_level: 10,
    mastery_break: abilityCfg.mastery_ability > 0 ? 5 : 0,
    rare: false,
  };
  const loadout = buildHeroSkillLoadout({ hero, heroTables, skillDatabase: db });
  const actionIds = selectFightActionIds(loadout.abilityIds);
  if (HERO_ID === 1030601) {
    assert.equal(actionIds.activeAbilityId, null, 'S02: 梦魅 has no active ordinary ultimate');
  } else {
    assert.ok(actionIds.activeAbilityId > 0, 'ordinary ultimate action id exists');
    const activeSkill = resolveActionSkill({ role: HERO_ID, ...actionIds, skills: loadout.skills }, true, db);
    assert.equal(Number(activeSkill?.id), actionIds.activeAbilityId, 'resolves same-ID ordinary ultimate');
  }

  const simulation = simulateBattle({
    attackers: [
      {
        id: 101, role: HERO_ID, loc: 1, camp: heroCfg.camp ?? 1, profession: heroCfg.profession ?? 1,
        maxHp: 50000, attack: 2000, defense: 400, speed: 150, critChance: 0.25,
        initialEnergy: FIGHT_ENERGY_MAX, initialTianji: 0,
        skills: loadout.skills, ...actionIds,
      },
      {
        id: 102, role: 2010201, loc: 4, camp: 2, profession: 1,
        maxHp: 30000, attack: 800, defense: 200, speed: 90,
        initialEnergy: 500, activeAbilityId: null, skills: [],
      },
    ],
    defenders: [1, 2, 4, 5].map((loc, idx) => ({
      id: 201 + idx, role: 9002100, loc, camp: 1, profession: 2,
      maxHp: 80000, attack: 500, defense: 150, speed: 60 - idx * 5,
      initialEnergy: 500, activeAbilityId: null, skills: [],
    })),
    seed: HERO_ID % 997 + 1,
    maxRounds: 3,
  });

  const ownActions = simulation.events.filter(e => e.kind === 'action-start' && e.srcId === 101);
  assert.ok(ownActions.length >= 1, 'hero 4030501 performs actions in battle');
  if (HERO_ID !== 1030601) {
    assert.ok(
      ownActions.some(e => Number(e.abilityId) === actionIds.activeAbilityId),
      'hero 4030501 casts its same-ID ordinary ultimate ' + actionIds.activeAbilityId,
    );
  }

  // If this hero is a UR with a priced Tianji skill, verify Tianji execution spends Tianji, not anger.
  if (actionIds.tianjiAbilityId && HERO_ID !== 4040401) {
    const tianjiSkill = loadout.skills.find(s => Number(s.id) === actionIds.tianjiAbilityId);
    const cost = tianjiCostFor(tianjiSkill);
    if (cost !== null) {
      const tjSim = simulateBattle({
        attackers: [{
          id: 101, role: HERO_ID, loc: 1, camp: heroCfg.camp ?? 1, profession: heroCfg.profession ?? 1,
          maxHp: 50000, attack: 2000, defense: 400, speed: 200,
          initialEnergy: FIGHT_ENERGY_MAX, initialTianji: cost,
          skills: loadout.skills, ...actionIds,
        }],
        defenders: [1, 4].map((loc, idx) => ({
          id: 201 + idx, role: 9002100, loc, camp: 1, profession: 2,
          maxHp: 200000, attack: 100, defense: 100, speed: 10,
          initialEnergy: 0, activeAbilityId: null, skills: [],
        })),
        seed: 17,
        maxRounds: 1,
      });
      assert.ok(
        tjSim.events.some(e => e.kind === 'action-start' && e.srcId === 101 && Number(e.abilityId) === actionIds.tianjiAbilityId),
        'UR hero 4030501 casts Tianji ' + actionIds.tianjiAbilityId,
      );
      assert.ok(
        tjSim.events.some(e => e.kind === 'proprietary-tianji' && e.aimId === 101 && e.delta === -cost),
        'UR hero 4030501 spends ' + cost + ' Tianji points',
      );
    }
  }

  // Verify replay packet encoding succeeds cleanly.
  const packets = actionList(codec, simulation);
  assert.ok(Array.isArray(packets) && packets.length > 0, 'encoded replay packets non-empty');
});
