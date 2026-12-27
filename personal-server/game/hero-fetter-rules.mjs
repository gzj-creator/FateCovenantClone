import { readHeroBondTables } from '../config/hero-bond-tables.mjs';
import { isRetiredHero } from '../config/retired-heroes.mjs';
import { readFantasyEquipTables } from '../config/hero-tables.mjs';
import { FANTASY_EQUIP_TYPE_UNIQUE } from './fantasy-equipment-inventory.mjs';

export const GATHER_HERO_CONDITION = 101;
const MAX_GATHER_QUALITY = 50;

export function ownedHeroesForFetters(heroList) {
  return new Map((heroList ?? [])
    .filter(hero => !isRetiredHero(hero.tid) && Number(hero.count ?? 1) > 0)
    .map(hero => [Number(hero.tid), hero]));
}

export function gatherFetterRequirements(rule, slot) {
  if (Number(rule?.gather_condition?.[slot]) !== GATHER_HERO_CONDITION) return [];
  const args = rule.gather_args?.[slot];
  return (Array.isArray(args) ? args : [args]).map(Number).filter(id => Number.isSafeInteger(id) && id > 0);
}

export function gatherFetterAttributes(tid, quality, ownedHeroes, tables = readHeroBondTables()) {
  if (!ownedHeroes?.has(tid)) return [];
  const rule = tables.Fetter.get(tid);
  // There are only R, SR and SSR attribute rows. Reuse the SSR row above
  // that tier, including for heroes promoted to UR. See R10.
  const attrs = tables.FetterEffectNormal.get(Math.min(quality, MAX_GATHER_QUALITY))?.attr ?? [];
  return attrs.flatMap(([attr, value], slot) => {
    const required = gatherFetterRequirements(rule, slot);
    return required.length && required.every(id => ownedHeroes.has(id)) ? [[attr, value, slot + 1]] : [];
  });
}

const fighterTid = fighter => Number(fighter.role ?? fighter.tid);

function countBy(team, field) {
  const counts = new Map();
  for (const fighter of team) {
    const value = Number(fighter[field]);
    if (value > 0) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

function matchesLineup(condition, args, team) {
  if (!Array.isArray(args) || args.length === 0) return false;
  switch (condition) {
    case 201: return args.every(tid => team.heroes.has(Number(tid)));
    case 202: return team.professions.size >= Number(args[0]);
    case 203: return args.every(([profession, count]) => (team.professions.get(profession) ?? 0) >= count);
    case 204: return args.every(([camp, count]) => (team.camps.get(camp) ?? 0) >= count);
    default: return false;
  }
}

function wearsExclusiveFantasy(hero) {
  if (!(Number(hero?.fantasy_equip) > 0 && Number(hero?.fantasy_tid) > 0)) return false;
  const config = readFantasyEquipTables().FantasyEquip.get(Number(hero.fantasy_tid));
  return config?.type === FANTASY_EQUIP_TYPE_UNIQUE && Number(config.hero) === Number(hero.tid);
}

export function assistFetterBase(rule, partnerTid) {
  return Array.isArray(rule?.dragon) ? rule.dragon.find(([tid]) => Number(tid) === partnerTid)?.[1] : undefined;
}

function assistFetterResolution(rule, fighter, team, tables) {
  const assist = fighter.assistHero;
  const tid = Number(assist?.tid);
  if (!(tid > 0) || team.heroes.has(tid)) return null;
  const baseId = assistFetterBase(rule, tid);
  if (!baseId) return null;
  const star = Number(assist.star ?? 0);
  const tier = star >= 10 ? 10 : star >= 5 ? 5 : 0;
  const row = tables.FetterEffectDragon.get(baseId + tier);
  if (!row) return null;
  return {
    heroTid: fighterTid(fighter),
    partnerTid: tid,
    baseId,
    tier,
    star,
    abilityId: Number(row.ability?.[0] ?? 0) || 0,
    attr: row.attr ?? []
  };
}

export function resolveTeamFetterState(fighters, tables = readHeroBondTables()) {
  const team = {
    heroes: new Set(fighters.map(fighterTid)),
    professions: countBy(fighters, 'profession'),
    camps: countBy(fighters, 'camp')
  };
  return fighters.map(fighter => {
    const tid = fighterTid(fighter);
    const rule = tables.Fetter.get(tid);
    if (!rule) return { lineupActive: false, assist: null, attrs: [] };
    const alternate = rule.fantasy_lineup_condition > 0 && wearsExclusiveFantasy(fighter.hero);
    const condition = alternate ? rule.fantasy_lineup_condition : rule.lineup_condition;
    const args = alternate ? rule.fantasy_lineup_args : rule.lineup_args;
    const lineupActive = matchesLineup(condition, args, team);
    const effect = lineupActive ? tables.FetterEffectLineup.get(tid) : null;
    const assist = assistFetterResolution(rule, fighter, team, tables);
    return {
      lineupActive,
      assist: assist ? {
        heroTid: assist.heroTid,
        partnerTid: assist.partnerTid,
        baseId: assist.baseId,
        tier: assist.tier,
        star: assist.star,
        abilityId: assist.abilityId
      } : null,
      attrs: [...(effect?.attr ?? []), ...(assist?.attr ?? [])]
    };
  });
}

export function teamFetterAttributes(fighters, tables = readHeroBondTables()) {
  return resolveTeamFetterState(fighters, tables).map(entry => entry.attrs);
}
