import test from 'node:test';
import assert from 'node:assert/strict';
import { tableAsset } from '../assets.mjs';
import { readGeneratedTables, readHeroTables } from '../config/hero-tables.mjs';
import { FIGHT_ENERGY_MAX, simulateBattle } from '../game/battle-engine.mjs';
import {
  ALL_HERO_HANDLERS,
  ALL_HERO_RULES,
  HERO_MODULES,
  HERO_MODULES_BY_ID,
} from '../game/effects/heroes/index.mjs';
import { matchesDescription, tianjiCostFor } from '../game/effects/proprietary-rules.mjs';
import { loadSkillDatabase, resolveActionSkill } from '../game/effects/skill-integration.mjs';
import { buildHeroSkillLoadout, selectFightActionIds } from '../game/hero-skill-loadout.mjs';
import { actionList } from '../game/mission-fight-service.mjs';
import { createGameCodec } from '../protocol/game-codec.mjs';

const heroTables = readHeroTables();
const db = loadSkillDatabase();
const codec = createGameCodec();
const { Rare } = readGeneratedTables(tableAsset('HeroTable.data.lua.json'), ['Rare']);

const BUILTIN_KINDS = new Set([
  'super-hp', 'summon-guard', 'summon-resummon', 'shield-destroy', 'damage-cap',
  'tianji-gain', 'tianji-drain', 'clear-resource', 'damage-source', 'domain',
  'no-kill-energy', 'control-outcome', 'control-feedback', 'debuff-threshold-reward',
  'revive-full', 'layer-threshold-energy', 'layer', 'extra-action', 'kill-follow-up',
]);

test('all 77 heroes have dedicated per-hero modules with zero handler collisions and 100% matched rules', () => {
  assert.equal(HERO_MODULES.length, 77);
  assert.equal(HERO_MODULES_BY_ID.size, 77);

  const seenHandlers = new Map();
  for (const mod of HERO_MODULES) {
    assert.ok(heroTables.Hero.has(Number(mod.HERO_ID)), `hero ${mod.HERO_ID} exists in HeroTable`);
    for (const key of Object.keys(mod.HANDLERS ?? {})) {
      assert.ok(!seenHandlers.has(key), `duplicate handler key ${key} between ${seenHandlers.get(key)} and ${mod.HERO_ID}`);
      seenHandlers.set(key, mod.HERO_ID);
    }
  }
  assert.equal(Object.keys(ALL_HERO_HANDLERS).length, seenHandlers.size);

  const dbByHero = new Map(db.heroes.map(h => [Number(h.id), new Map((h.skills ?? []).map(s => [String(s.id), s]))]));
  for (const mod of HERO_MODULES) {
    const heroSkills = dbByHero.get(Number(mod.HERO_ID));
    assert.ok(heroSkills, `skill-database.json has hero ${mod.HERO_ID}`);
    for (const rule of mod.RULES ?? []) {
      assert.ok(
        BUILTIN_KINDS.has(rule.kind) || Boolean(ALL_HERO_HANDLERS[rule.kind]),
        `rule kind ${rule.kind} on ${mod.HERO_ID}/${rule.skillId} has a handler`,
      );
      const skill = heroSkills.get(String(rule.skillId));
      assert.ok(skill, `catalog skill ${rule.skillId} exists for hero ${mod.HERO_ID}`);
      assert.ok(
        matchesDescription(skill, rule.requires),
        `rule.requires matches description for ${mod.HERO_ID}/${rule.skillId} (${rule.kind})`,
      );
    }
  }

  // Mandatory standing guards: S02 (1030601 no active), S12b (4040401/2404040123 MetadataOnly, 0 rules, null cost),
  // and B21 (all playable non-MetadataOnly UR Tianji skills default to cost 3 when full).
  assert.equal(dbByHero.get(1030601).get('2103060113')?.type, 'Passive');
  assert.equal(dbByHero.get(4040401).get('2404040123')?.status, 'MetadataOnly');
  assert.equal(ALL_HERO_RULES.filter(r => String(r.skillId) === '2404040123').length, 0);
  assert.equal(tianjiCostFor(dbByHero.get(4040401).get('2404040123')), null, 'S12b: 2404040123 stays MetadataOnly with null cost');
  for (const playableId of ['2304020123', '2404030123', '2504030123', '2504040123', '2504050123', '2504070123']) {
    const skill = db.heroes.flatMap(h => h.skills ?? []).find(s => String(s.id) === playableId);
    assert.equal(tianjiCostFor(skill), 3, `B21: playable UR Tianji ${playableId} triggers at 3 Tianji points`);
  }
});

test('all 77 heroes (including rare and mutant forms) complete a 3-round battle and encode valid replays', () => {
  const mutantByHero = new Map([[2020601, 1], [1020601, 2]]);
  for (const tid of heroTables.Ability.keys()) {
    const heroCfg = heroTables.Hero.get(tid);
    const abilityCfg = heroTables.Ability.get(tid);
    const hero = {
      uid: String(tid),
      tid,
      quality: heroCfg.quality,
      star: Math.min(10, heroCfg.max_star ?? 10),
      level: 80,
      breakthrough_level: 5,
      mastery_level: 10,
      mastery_break: abilityCfg.mastery_ability > 0 ? 5 : 0,
      rare: Rare.has(tid),
      mutant: mutantByHero.get(tid) ?? 0,
    };
    const loadout = buildHeroSkillLoadout({ hero, heroTables, skillDatabase: db });
    const actionIds = selectFightActionIds(loadout.abilityIds);
    if (tid !== 1030601) {
      const active = resolveActionSkill({ role: tid, ...actionIds, skills: loadout.skills }, true, db);
      assert.equal(Number(active?.id), actionIds.activeAbilityId, `hero ${tid} resolves exact ordinary ultimate`);
    }
    const sim = simulateBattle({
      attackers: [
        {
          id: 101, role: tid, loc: 1, camp: heroCfg.camp ?? 1, profession: heroCfg.profession ?? 1,
          maxHp: 60000, attack: 2000, defense: 400, speed: 160, critChance: 0.3,
          initialEnergy: FIGHT_ENERGY_MAX, initialTianji: actionIds.tianjiAbilityId ? 2 : 0,
          skills: loadout.skills, ...actionIds,
        },
        {
          id: 102, role: 2010201, loc: 4, camp: 2, profession: 1,
          maxHp: 30000, attack: 800, defense: 200, speed: 95,
          initialEnergy: 500, activeAbilityId: null, skills: [],
        },
      ],
      defenders: [1, 2, 4, 5].map((loc, idx) => ({
        id: 201 + idx, role: 9002100, loc, camp: 1, profession: 2,
        maxHp: 120000, attack: 600, defense: 150, speed: 70 - idx * 5,
        initialEnergy: 500, activeAbilityId: null, skills: [],
      })),
      seed: (tid % 991) + 7,
      maxRounds: 3,
    });
    const packets = actionList(codec, sim);
    assert.ok(packets.length > 0, `hero ${tid} replay encoded cleanly`);
  }
});
