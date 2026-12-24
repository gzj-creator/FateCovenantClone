import { readGeneratedTables, readHeroTables } from './hero-tables.mjs';
import { tableAsset } from '../assets.mjs';
import { readJourneyFightTables } from './journey-fight-tables.mjs';
import { readAttributeTables } from './attribute-tables.mjs';
import { resolveFightTeam } from '../game/fight-team-resolver.mjs';
import { calcAttrPower } from '../game/attribute-service.mjs';

const defaultPath = tableAsset('MissionTable.data.lua.json');
let defaultCache;
const bossEncounterCache = new Map();
// Calibrated from shipped EliteMissionTable.Boss 1..10 (single dragon Boss at
// loc 5): calcAttrPower(boss) / recommend_power is consistently 0.0967..0.0987.
const BOSS_SINGLE_POWER_RATIO = 0.0975;

export function readMissionTables(file = defaultPath) {
  if (file === defaultPath && defaultCache) return defaultCache;
  const tables = readGeneratedTables(file, [
    'Section', 'Box', 'Sweep', 'SweepConst', 'EnergyConst', 'EnergyMax',
    // MealAward owns the free lunch/dinner stamina parcels, Chapter owns
    // pass_chapter_type and Boss owns the server-wide boss award rows. All
    // three are required by the mission extra commands, so they are loaded
    // together with the journey tables instead of being read ad hoc.
    'MealAward', 'Chapter', 'Boss'
  ]);
  const result = {
    sections: tables.Section,
    boxes: tables.Box,
    sweeps: tables.Sweep,
    sweepConst: tables.SweepConst,
    energyConst: tables.EnergyConst,
    energyMax: tables.EnergyMax,
    meals: tables.MealAward,
    chapters: tables.Chapter,
    bosses: tables.Boss,
    heroes: readHeroTables()
  };
  if (file === defaultPath) defaultCache = result;
  return result;
}

export function missionBattleConfig(missionId, file = defaultPath, fightTables = readJourneyFightTables()) {
  const tables = readMissionTables(file);
  const mission = tables.sections.get(Number(missionId));
  if (!mission) return null;
  // Section.enemy owns the map preview. Actual combat always follows the
  // section's Fight -> Team references, including boss and fixed ally teams.
  const fight = fightTables.Fight.get(Number(mission.fight));
  if (!fight || !Array.isArray(fight.def_team) || !fight.def_team.length) return null;
  return { mission, fight, fightTables, tables };
}

function calibratedBossTeamLevel(npcTid, recommendPower, heroTables, attributeTables) {
  const targetPower = Math.max(1, Math.round(Number(recommendPower ?? 0) * BOSS_SINGLE_POWER_RATIO));
  let bestLv = 300;
  let bestDiff = Infinity;
  for (const lv of attributeTables.NpcAttr.keys()) {
    if (lv <= 0 || lv > 2000) continue;
    const resolved = resolveFightTeam({
      fight: { tid: 1, def_team: [1] },
      side: 'def',
      teams: new Map([[1, { tid: 1, loc: [5], team_lv: lv, npc: [npcTid] }]]),
      npcAttrs: attributeTables.NpcAttr,
      ratios: attributeTables.NpcAttrRatio,
      npcTable: heroTables.Npc,
      fighters: new Map(),
      attributeTables
    });
    if (!resolved.resolved) continue;
    const power = calcAttrPower(resolved.teams[0].entries[0].values, attributeTables);
    const diff = Math.abs(power - targetPower);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestLv = lv;
    }
  }
  return bestLv;
}

export function missionBossBattleConfig(
  bossTid,
  file = defaultPath,
  fightTables = readJourneyFightTables(),
  attributeTables = readAttributeTables()
) {
  const tables = readMissionTables(file);
  const boss = tables.bosses.get(Number(bossTid));
  if (!boss) return null;
  const fightTid = Number(boss.fight);
  if (!Number.isSafeInteger(fightTid) || fightTid <= 0) return null;

  // Prefer the exact FightTable.Fight shard row whenever it is present in
  // JourneyFightTable (e.g. once FightTable.Fight.10 is extracted).
  const shippedFight = fightTables?.Fight?.get?.(fightTid);
  if (shippedFight && Array.isArray(shippedFight.def_team) && shippedFight.def_team.length) {
    return { boss, mission: { fight: fightTid }, fight: shippedFight, fightTables, tables, source: 'Fight->Team->NpcAttr' };
  }

  const cacheKey = `${file}:${boss.tid}:${fightTid}`;
  if (bossEncounterCache.has(cacheKey)) return bossEncounterCache.get(cacheKey);

  const npcTid = Number(boss.show_style);
  if (!Number.isSafeInteger(npcTid) || npcTid <= 0 || !tables.heroes.Npc?.has?.(npcTid)) return null;
  const teamLv = calibratedBossTeamLevel(npcTid, boss.recommend_power, tables.heroes, attributeTables);
  const teamTid = fightTid;
  const fighterTid = teamTid * 100 + 5;
  const fight = {
    tid: fightTid,
    type: 1,
    lineup: 76,
    def_team: [teamTid],
    atk_team: [],
    exit: true
  };
  const team = { tid: teamTid, loc: [5], team_lv: teamLv, npc: [npcTid] };
  const fighter = { tid: fighterTid, is_boss: true, view_custom: 0, type: 0, power: 0, add_ab: [] };
  const derivedTables = {
    Fight: new Map([[fightTid, fight]]),
    Team: new Map([[teamTid, team]]),
    Fighter: new Map([[fighterTid, fighter]]),
    AttrAbility: fightTables?.AttrAbility ?? new Map()
  };
  const result = {
    boss,
    mission: { fight: fightTid },
    fight,
    fightTables: derivedTables,
    tables,
    source: 'MissionTable.Boss->NpcAttr'
  };
  bossEncounterCache.set(cacheKey, result);
  return result;
}
