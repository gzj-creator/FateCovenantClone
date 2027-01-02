import { GameError } from './hero-progression.mjs';
import { assembleLineup, combatCriticalStats, powerFromStats } from './attribute-service.mjs';
import { buildHeroSkillLoadout, selectFightActionIds } from './hero-skill-loadout.mjs';
import { applyEquipmentOpening } from './equipment-skill-context.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { BATTLE_RESULT, FIGHT_ATTR, FIGHT_ENERGY_MAX, openingEnergy, simulateBattle } from './battle-engine.mjs';
import { actionList, captainFighter } from './mission-fight-service.mjs';
import { applyLineupFetters } from './lineup-fetter.mjs';
import { artifactWearLimit } from './artifact-rules.mjs';

// Shared player-versus-player battle seam for the 位面锦标赛 (TournamentCmd) and
// 巅峰竞技 (TopArenaCmd) entry points. Both modules hand the client a normal
// pb_fight_report, so the report shape follows mission-fight-service while both
// sides are assembled from authoritative persisted hero rows instead of the
// NPC scaling path (the journey screen uses that path only because journey
// enemies are configured NPC tids).
//
// The opponent roster is a deployment-supplied input: no client table ships an
// opponent line-up for these modules (FightTable.def_team is null in every
// shipped row), so the services refuse the fight unless a provider can resolve
// a real roster. See each task's implementation.md for that evidence gap.
const FIGHTER_ROLE_HERO = 1;

function fail(code, message) { throw new GameError(code, message); }

export function battleSeed(text) {
  const source = String(text);
  let seed = 0x811c9dc5;
  for (let index = 0; index < source.length; index++) {
    seed ^= source.charCodeAt(index);
    seed = Math.imul(seed, 0x01000193);
  }
  return seed || 1;
}

// One side of a PvP battle: a role's persisted heroes for a play lineup.
export function rosterFor({
  model,
  lineupType = 1,
  heroTables = readHeroTables(),
  attributeTables = readAttributeTables(),
  globalAttrsForModel = () => ({}),
  at = Date.now()
}) {
  let assembled;
  try {
    const globalAttrs = typeof globalAttrsForModel === 'function'
      ? globalAttrsForModel(model)
      : globalAttrsForModel;
    assembled = assembleLineup({ model, lineupType, heroTables, attributeTables, globalAttrs });
  } catch (error) {
    if (error instanceof GameError) throw error;
    throw new GameError(5, 'PvP lineup could not be assembled');
  }
  if (!assembled.entries.length) fail(5, 'PvP lineup is empty');
  if (assembled.entries.length > 6) fail(5, 'PvP lineup is too large');
  return { ...assembled, artifactSlots: artifactWearLimit(model, at) };
}

function defenseChannel(stats) {
  return Math.max(0, Math.round((Number(stats.physicalDefense ?? 0) + Number(stats.magicDefense ?? 0)) / 2));
}

function initialFightAttributes(initialEnergy, { tianji = false, initialTianji = 0 } = {}) {
  const attrs = [
    { type: FIGHT_ATTR.ANGER, value: initialEnergy },
    { type: FIGHT_ATTR.MAX_ANGER, value: FIGHT_ENERGY_MAX }
  ];
  if (tianji) attrs.push({ type: FIGHT_ATTR.SOUL, value: initialTianji });
  return attrs;
}

function fightersOf(entries, { team, teamIndex, idBase, heroTables }) {
  return entries.map((entry, index) => {
    const loadout = buildHeroSkillLoadout({ hero: entry.hero, heroTables, equipment: entry.equipment });
    const abilities = loadout.abilityIds;
    const initialEnergy = openingEnergy(abilities);
    const actionIds = selectFightActionIds(abilities);
    const maxHp = Math.max(1, Math.round(Number(entry.stats.hp ?? 1)));
    const combat = {
      attack: Math.max(1, Math.round(Number(entry.stats.attack ?? 1))),
      defense: defenseChannel(entry.stats),
      speed: Math.max(0, Math.round(Number(entry.stats.speed ?? 0)))
    };
    return {
      id: idBase + index,
      tid: Number(entry.tid),
      role_type: FIGHTER_ROLE_HERO,
      uid: String(entry.uid ?? entry.hero?.uid ?? '0'),
      role: Number(entry.tid),
      team,
      camp: Number(entry.camp ?? 0),
      team_index: teamIndex,
      loc: Math.max(1, Number(entry.loc ?? index + 1)),
      star: Number(entry.star ?? 0),
      level: Number(entry.level ?? 1),
      quality: Number(entry.quality ?? 1),
      baseQuality: Number(heroTables.Hero.get(Number(entry.tid))?.quality ?? entry.quality ?? 1),
      is_mutant: loadout.isMutant,
      hero_diff: String(entry.hero.diff ?? 0),
      hp: maxHp,
      max_hp: maxHp,
      enable: true,
      final_hp: maxHp,
      style: Number(entry.tid),
      ability_list: abilities,
      init_attr: [...initialFightAttributes(initialEnergy, { tianji: actionIds.tianjiAbilityId !== null }), ...(entry.combatAttrs ?? []).map(attr => ({ ...attr }))],
      water_gun: 0,
      profession: Number(entry.profession ?? 0),
      attack: combat.attack,
      defense: combat.defense,
      speed: combat.speed,
      ...combatCriticalStats(entry.stats),
      initialEnergy,
      ...actionIds,
      skills: loadout.skills,
      equipment: entry.equipment,
      baseModifiers: entry.baseModifiers?.slice(),
      hero: entry.hero,
      assistHero: entry.assistHero
    };
  });
}

const combatUnit = unit => ({
  id: unit.id,
  role: unit.role,
  profession: unit.profession,
  camp: unit.camp,
  baseQuality: Number(unit.baseQuality ?? unit.quality ?? 0),
  lineupFetterActive: unit.lineupFetterActive,
  assistFetter: unit.assistFetter,
  loc: unit.loc,
  abilityId: unit.abilityId,
  activeAbilityId: unit.activeAbilityId,
  tianjiAbilityId: unit.tianjiAbilityId,
  maxHp: unit.max_hp,
  attack: unit.attack,
  defense: unit.defense,
  speed: unit.speed,
  critChance: unit.critChance,
  critMultiplier: unit.critMultiplier,
  initialEnergy: unit.initialEnergy,
  baseModifiers: unit.baseModifiers,
  equipment: unit.equipment,
  skills: unit.skills
});

// Runs one deterministic PvP battle and returns both the simulation and the
// pb_fight_report_battle payload the client replays.
export function simulatePvpBattle({ codec, attacker, defender, seedText, heroTables = readHeroTables(), heroSkillMultipliers }) {
  if (!attacker?.entries?.length) fail(5, 'PvP attacker lineup is empty');
  if (!defender?.entries?.length) fail(5, 'PvP defender lineup is empty');
  const attackers = fightersOf(attacker.entries, { team: 1, teamIndex: 1, idBase: 101, heroTables });
  const defenders = fightersOf(defender.entries, { team: 2, teamIndex: 1, idBase: 201, heroTables });
  applyLineupFetters(attackers);
  applyLineupFetters(defenders);
  const attackerSkills = attacker.captainSkills?.get(attacker.entries[0].teamId ?? 1)?.slice(0, attacker.artifactSlots ?? 3);
  const defenderSkills = defender.captainSkills?.get(defender.entries[0].teamId ?? 1)?.slice(0, defender.artifactSlots ?? 3);
  const attackCaptain = captainFighter(attackers, { skills: attackerSkills, attributes: attacker.captainAttrs });
  const defendCaptain = defenderSkills?.some(Boolean) || defender.captainAttrs?.size
    ? captainFighter(defenders, { team: 2, skills: defenderSkills, attributes: defender.captainAttrs })
    : null;
  const captains = [attackCaptain, ...(defendCaptain ? [defendCaptain] : [])];
  const rosterPower = roster => roster.entries.reduce((sum, entry) =>
    sum + (entry.power ?? powerFromStats(entry.stats)), 0);
  const atkPower = rosterPower(attacker);
  const defPower = rosterPower(defender);
  const firstTeam = atkPower >= defPower ? 1 : 2;
  const simulation = simulateBattle({
    attackers: attackers.map(combatUnit),
    defenders: defenders.map(combatUnit),
    captains,
    seed: battleSeed(seedText),
    firstTeam,
    heroSkillMultipliers
  });
  const finalHp = new Map([...simulation.attackers, ...simulation.defenders].map(unit => [unit.id, unit.hp]));
  for (const unit of attackers) unit.final_hp = finalHp.get(unit.id) ?? unit.final_hp;
  for (const unit of defenders) unit.final_hp = finalHp.get(unit.id) ?? 0;
  const fighters = [attackCaptain, ...attackers, ...captains.slice(1), ...defenders];
  applyEquipmentOpening(fighters, simulation);
  const brief = (team, members) => ({
    team_list: [{
      team_index: team,
      fighter_list: members.map(unit => ({ tid: unit.role, is_mutant: Boolean(unit.is_mutant) }))
    }]
  });
  return {
    simulation,
    won: Number(simulation.result) === Number(BATTLE_RESULT.WIN),
    atkPower,
    defPower,
    battle: {
      atk_team_index: 1,
      def_team_index: 1,
      fighter_list: fighters,
      action_list: actionList(codec, simulation),
      over_reason: simulation.result,
      over_round: simulation.overRound,
      result: simulation.result,
      is_add_battle: false,
      atk_power: String(atkPower),
      def_power: String(defPower),
      atk_brief_lineup: brief(1, attackers),
      def_brief_lineup: brief(1, defenders)
    }
  };
}

// Report wrapper shared by both modules: pb_fight_report with a single battle.
export function buildFightReport({ id, fightTid, reportType, atkRoleId, defRoleId, battle, result, nowSeconds, requestBytes = Buffer.alloc(0) }) {
  return {
    id: String(id),
    tid: String(fightTid ?? 0),
    type: Number(reportType),
    atk_role_id: String(atkRoleId),
    def_role_id: String(defRoleId ?? 0),
    battle_list: [battle],
    time: String(nowSeconds),
    final_result: Number(result),
    finish: true,
    req: requestBytes,
    team_count: 101,
    atk_power: String(battle.atk_power ?? 0),
    def_power: String(battle.def_power ?? 0)
  };
}
