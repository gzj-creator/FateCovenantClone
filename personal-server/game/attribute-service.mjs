import { GameError } from './hero-progression.mjs';
import { isRetiredHero } from '../config/retired-heroes.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { buildHeroSkillLoadout } from './hero-skill-loadout.mjs';
import { gatherFetterAttributes, ownedHeroesForFetters, teamFetterAttributes } from './hero-fetter-rules.mjs';
import { artifactModuleBytes, collectArtifactAttributes, equippedArtifactAbilities } from './artifact-rules.mjs';
import { collectLeaderEquipAttributes, leaderEquipModuleBytes } from './leader-equip-rules.mjs';
import { STAT_TYPES } from './effects/effect-types.mjs';
import { fantasyInventoryBytes, resolveEquipped } from './equipment-skill-context.mjs';

// AttrType percentage values use 10000 = 100%. HeroAttrCollect uses a separate
// divisor of 100 for BaseAttrNew growth; StarAddAttr.*_sum_add are cumulative
// FLAT values, while HighStarAddAttr's four stat columns are percentages.
// Do not infer a column's unit from its name. Evidence: fix B1 (2026-11-16).
export const ATTR_SCALE = 10000;
const HERO_GROWTH_SCALE = 100;

// Fight attribute keys follow AttrType.fight_attr. The physical/magic defense
// pair is proven by AttrType 24->8 / 25->13 together with the paired percentage
// rows 26->9 / 27->14; crit and crit damage are the only visible percentage
// attributes on the hero panel (AttrType 11->29, 12->30).
export const FIGHT_ATTR = Object.freeze({
  HP: 24,
  HP_RATE: 25,
  ATTACK: 2,
  ATTACK_RATE: 3,
  PHYSICAL_DEFENSE: 8,
  PHYSICAL_DEFENSE_RATE: 9,
  MAGIC_DEFENSE: 13,
  MAGIC_DEFENSE_RATE: 14,
  CRIT_RATE: 29,
  CRIT_HARM: 30,
  DAMAGE_BONUS: 42,
  DAMAGE_REDUCTION: 47
});

// Display attribute ids used by BaseAttrNew/StarAddAttr/BreakAddAttr columns.
// They are resolved through AttrType so the mapping stays configuration driven.
const DISPLAY_ATTR = Object.freeze({
  hp: 1, attack: 2, physical_def: 24, magic_def: 25,
  crit: 11, crit_harm: 12,
  hp_rate: 5, attack_rate: 6, physical_def_rate: 26, magic_def_rate: 27
});

// AttrType.exchange values are actor-attribute ids. These are the subset that
// can change the final combat stats assembled below. Other exchanged ids still
// contribute to calcAttrPower and remain visible in the source ledger.
const EXCHANGED_FIGHT_ATTR = Object.freeze({
  1: FIGHT_ATTR.HP,
  2: FIGHT_ATTR.ATTACK,
  5: FIGHT_ATTR.HP_RATE,
  6: FIGHT_ATTR.ATTACK_RATE,
  11: FIGHT_ATTR.CRIT_RATE,
  12: FIGHT_ATTR.CRIT_HARM,
  13: FIGHT_ATTR.DAMAGE_BONUS,
  23: FIGHT_ATTR.DAMAGE_REDUCTION,
  24: FIGHT_ATTR.PHYSICAL_DEFENSE,
  25: FIGHT_ATTR.MAGIC_DEFENSE,
  26: FIGHT_ATTR.PHYSICAL_DEFENSE_RATE,
  27: FIGHT_ATTR.MAGIC_DEFENSE_RATE
});

// AttrCalculator/PowerCalculator are recovered from the shipped LuaJIT. The
// formulas below retain their original fixed-point semantics: AttrType rows
// whose value_type is VT_PTT (1) are divided by 10000 before use, while flat
// attributes are consumed directly.
export const ACTOR_ATTR = Object.freeze({
  HP: 1, ATTACK: 2, LIFE_PERCENT: 5, ATTACK_PERCENT: 6,
  CRIT: 11, CRIT_HARM: 12, ATTACK_ADD: 13, RESIST_CRIT: 15,
  HIT: 17, DODGE: 18, CASTER_RECOVER_INCR: 21, TARGET_RECOVER_INCR: 22,
  REDUCE: 23, PHYSICAL_DEFENSE: 24, MAGIC_DEFENSE: 25,
  PHYSICAL_DEFENSE_PERCENT: 26, MAGIC_DEFENSE_PERCENT: 27,
  ARTIFACT_DAMAGE_REDUCTION: 29,
  SUCK: 33, BOUNCE: 34,
  CAMP_1_DEF: 35, CAMP_2_DEF: 36, CAMP_3_DEF: 37, CAMP_4_DEF: 38,
  CAMP_1_ATK: 39, CAMP_2_ATK: 40, CAMP_3_ATK: 41, CAMP_4_ATK: 42,
  ANGER: 47, HIT_FINAL: 48, DODGE_FINAL: 49, CRITICAL_FINAL: 50,
  CRITICAL_DODGE_FINAL: 51, CRITICAL_ADD: 52, CRITICAL_DEFENSE: 53,
  DEEPEN_FINAL: 54, REDUCE_FINAL: 55, BOUNCE_REDUCE: 56,
  IGNORE_DEFENSE: 57, IGNORE_DEFENSE_RESIST: 58,
  BAD_STATE_HIT: 59, BAD_STATE_RESIST: 60,
  ANGER_REDUCE_HIT: 61, ANGER_REDUCE_RESIST: 62, ANGER_RESTORE_INCR: 63,
  COMMON_AB_DEEPEN: 65, ANGER_AB_DEEPEN: 66,
  COMMON_AB_REDUCE: 67, ANGER_AB_REDUCE: 68,
  BROKEN: 86, YUSHOU: 87, POWER_BONUS_FACTOR: 89,
  POWER_FINAL_BONUS_FACTOR: 100,
  RESULT_HARM_INCR: 186, RESULT_HARM_REDUCE: 187
});

const HERO_LEVEL_LIMIT = 300;
const STAR_LIMIT = 10;

const fail = (code, message) => { throw new GameError(code, message); };

export function configuredHero(heroTables, tid) {
  const hero = heroTables?.Hero?.get(Number(tid));
  if (!hero) fail(5, 'Hero attribute configuration missing');
  return hero;
}

function clampInteger(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

const baseRowCache = new WeakMap();

// BaseAttrNew is keyed <heroTid * 100 + quality>. A quality tier can be missing
// for one hero while neighbouring tiers exist, so resolve to the exact tier and
// otherwise the closest tier that does not exceed it (then the nearest above).
function baseAttributeRow(tables, tid, quality) {
  const rows = tables?.BaseAttrNew;
  if (!rows) fail(5, 'Attribute configuration missing');
  let index = baseRowCache.get(rows);
  if (!index) {
    index = new Map();
    for (const [key, row] of rows) {
      const numeric = Number(key);
      const hero = Math.floor(numeric / 100), tier = numeric % 100;
      if (!index.has(hero)) index.set(hero, new Map());
      index.get(hero).set(tier, row);
    }
    baseRowCache.set(rows, index);
  }
  const tiers = index.get(Number(tid));
  if (!tiers || tiers.size === 0) fail(5, 'Hero base attribute configuration missing');
  const exact = tiers.get(Number(quality));
  if (exact) return { row: exact, quality: Number(quality), exact: true };
  const below = [...tiers.keys()].filter(tier => tier <= Number(quality)).sort((a, b) => b - a)[0];
  const above = [...tiers.keys()].filter(tier => tier > Number(quality)).sort((a, b) => a - b)[0];
  const tier = below ?? above;
  if (tier === undefined) fail(5, 'Hero base attribute configuration missing');
  return { row: tiers.get(tier), quality: tier, exact: false };
}

export function resolveFightAttr(tables, displayKey) {
  const row = tables?.AttrType?.get(Number(displayKey));
  const fightKey = Number(row?.fight_attr ?? 0);
  if (!row || fightKey <= 0) fail(5, 'Fight attribute mapping missing for ' + displayKey);
  return { key: fightKey, rate: Number(row.value_type) === 1, factor: Number(row.show_factor) || ATTR_SCALE };
}

export function captainFightAttrs(attrs, attributeTables = readAttributeTables()) {
  const values = new Map();
  for (const [attr, value] of attrs ?? []) {
    const row = attributeTables.AttrType.get(attr);
    const displayKeys = row?.fight_attr > 0 ? [attr] : row?.exchange ?? [];
    for (const displayKey of displayKeys) {
      const { key } = resolveFightAttr(attributeTables, displayKey);
      values.set(key, (values.get(key) ?? 0) + value);
    }
  }
  return Array.from(values, ([type, value]) => ({ type, value }));
}

function addSource(sources, flat, rate, tables, play, displayKey, value) {
  const numeric = Number(value ?? 0);
  if (!Number.isFinite(numeric) || numeric === 0) return;
  const mapping = resolveFightAttr(tables, displayKey);
  const target = mapping.rate ? rate : flat;
  target.set(mapping.key, (target.get(mapping.key) ?? 0) + numeric);
  sources.push({ play, displayAttr: Number(displayKey), key: mapping.key, value: numeric, kind: mapping.rate ? 'rate' : 'flat' });
}

function addExchangedSources(sources, flat, rate, tables, play, attrs) {
  const entries = attrs instanceof Map ? attrs.entries() : Object.entries(attrs ?? {}).map(([key, value]) => [Number(key), value]);
  for (const [sourceAttrValue, rawValue] of entries) {
    const sourceAttr = Number(sourceAttrValue);
    const sourceRow = tables?.AttrType?.get(sourceAttr);
    if (!sourceRow) fail(5, 'Exchanged attribute mapping missing for ' + sourceAttr);
    const exchange = Array.isArray(sourceRow.exchange) ? sourceRow.exchange : [];
    // Direct AttrType rows (e.g. 13 DAMAGE_BONUS, 11 CRIT, 12 CRIT_HARM, 23 REDUCE) have
    // exchange: [] and map directly to themselves, matching captainFightAttrs().
    const targets = exchange.length ? exchange : [sourceAttr];
    const value = Number(rawValue ?? 0);
    if (!Number.isFinite(value) || value === 0) continue;
    for (const rawTarget of targets) {
      const targetAttr = Number(rawTarget);
      const targetRow = tables?.AttrType?.get(targetAttr);
      if (!Number.isSafeInteger(targetAttr) || targetAttr <= 0 || !targetRow) {
        fail(5, 'Exchanged attribute target is invalid for ' + sourceAttr);
      }
      const isRate = Number(targetRow.value_type) === 1;
      const fightAttr = EXCHANGED_FIGHT_ATTR[targetAttr];
      if (fightAttr !== undefined) {
        const target = isRate ? rate : flat;
        target.set(fightAttr, (target.get(fightAttr) ?? 0) + value);
      }
      sources.push({
        play,
        displayAttr: targetAttr,
        sourceAttr,
        key: fightAttr ?? 0,
        value,
        kind: isRate ? 'rate' : 'flat'
      });
    }
  }
}

function eachDisplayStat(tables, sources, flat, rate, play, row, columns) {
  if (!row) return;
  for (const [column, displayKey] of columns) addSource(sources, flat, rate, tables, play, displayKey, row[column]);
}

function finalStat(flat, rate, key, rateKey, min, fallback) {
  const base = flat.get(key) ?? fallback;
  const percent = rate.get(rateKey) ?? 0;
  const scaled = base * (1 + percent / ATTR_SCALE);
  return Math.max(min, Math.floor(scaled));
}

// Base speed is uniform across all professions and hero indices: normal combat
// alternates 1->6 by formation slot, and only explicit speed/priority buffs or
// debuffs (e.g. 千千结【先发制人】, 绮梦·蜜雪儿 行动优先级-1) reorder units.
export function compatibilitySpeed() {
  return 100;
}

export function statsFromFightAttrs(fightAttrs, { speed = 0 } = {}) {
  return {
    hp: Math.max(1, Math.round(Number(fightAttrs?.[FIGHT_ATTR.HP] ?? 1))),
    attack: Math.max(1, Math.round(Number(fightAttrs?.[FIGHT_ATTR.ATTACK] ?? 1))),
    physicalDefense: Math.max(0, Math.round(Number(fightAttrs?.[FIGHT_ATTR.PHYSICAL_DEFENSE] ?? 0))),
    magicDefense: Math.max(0, Math.round(Number(fightAttrs?.[FIGHT_ATTR.MAGIC_DEFENSE] ?? 0))),
    critRate: Math.max(0, Math.round(Number(fightAttrs?.[FIGHT_ATTR.CRIT_RATE] ?? 0))),
    critHarm: Math.max(0, Math.round(Number(fightAttrs?.[FIGHT_ATTR.CRIT_HARM] ?? 0))),
    speed: Math.max(0, Math.round(Number(speed ?? 0)))
  };
}

// AttributeKit percentage inputs use 10000; the simulator uses probabilities
// and multipliers. Preserve missing values for legacy callers, and explicit 0
// for authoritative hero/NPC rows. See fix B2.
export function combatCriticalStats(stats) {
  return {
    critChance: stats?.critRate == null ? undefined : Number(stats.critRate) / ATTR_SCALE,
    critMultiplier: stats?.critHarm == null ? undefined : Number(stats.critHarm) / ATTR_SCALE
  };
}

function rawAttr(attrs, attrId) {
  if (attrs instanceof Map) return attrs.get(Number(attrId));
  return attrs?.[attrId];
}

// AttributeKit.GetAttrValue. A missing value uses the caller's fallback; the
// configured value_type decides whether the stored integer is fixed-point.
export function attrValue(attrId, attrs, fallback = 0, attributeTables = readAttributeTables()) {
  const raw = rawAttr(attrs, attrId);
  const value = raw === undefined || raw === null ? fallback : raw;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Number(attributeTables?.AttrType?.get(Number(attrId))?.value_type) === 1
    ? numeric / ATTR_SCALE
    : numeric;
}

// AttrCalculator.CalcValues. The four percentage attributes are folded into
// their corresponding flat attributes and removed from the resulting map.
export function calcAttrValues(attrs, attributeTables = readAttributeTables()) {
  const values = new Map(attrs instanceof Map ? attrs : Object.entries(attrs ?? {}).map(([key, value]) => [Number(key), value]));
  const percentage = new Map([
    [ACTOR_ATTR.HP, ACTOR_ATTR.LIFE_PERCENT],
    [ACTOR_ATTR.ATTACK, ACTOR_ATTR.ATTACK_PERCENT],
    [ACTOR_ATTR.PHYSICAL_DEFENSE, ACTOR_ATTR.PHYSICAL_DEFENSE_PERCENT],
    [ACTOR_ATTR.MAGIC_DEFENSE, ACTOR_ATTR.MAGIC_DEFENSE_PERCENT]
  ]);
  for (const [flatId, percentId] of percentage) {
    values.set(flatId, Math.floor(attrValue(flatId, values, 0, attributeTables)
      * (1 + attrValue(percentId, values, 0, attributeTables))));
  }
  for (const percentId of percentage.values()) values.delete(percentId);
  return values;
}

// PowerCalculator.CalcAttrPower, including every term emitted by its LuaJIT
// prototype and the single final ceil.
export function calcAttrPower(attrs, attributeTables = readAttributeTables()) {
  const value = attrId => attrValue(attrId, attrs, 0, attributeTables);
  const base = value(ACTOR_ATTR.ATTACK) * 0.6
    + value(ACTOR_ATTR.PHYSICAL_DEFENSE) * 0.5
    + value(ACTOR_ATTR.MAGIC_DEFENSE) * 0.5
    + value(ACTOR_ATTR.HP) * 0.1;
  const hitBonus = (
    value(ACTOR_ATTR.HIT) + value(ACTOR_ATTR.DODGE)
    + 2 * value(ACTOR_ATTR.HIT_FINAL) + 2 * value(ACTOR_ATTR.DODGE_FINAL)
  ) * 0.075;
  const critBonus = (
    value(ACTOR_ATTR.CRIT) + value(ACTOR_ATTR.RESIST_CRIT)
    + 2 * value(ACTOR_ATTR.CRITICAL_FINAL) + 2 * value(ACTOR_ATTR.CRITICAL_DODGE_FINAL)
  ) * (1.5 + value(ACTOR_ATTR.CRITICAL_ADD) + value(ACTOR_ATTR.CRITICAL_DEFENSE)) * 0.075;
  const campBonus = [
    ACTOR_ATTR.CAMP_1_ATK, ACTOR_ATTR.CAMP_2_ATK,
    ACTOR_ATTR.CAMP_3_ATK, ACTOR_ATTR.CAMP_4_ATK,
    ACTOR_ATTR.CAMP_1_DEF, ACTOR_ATTR.CAMP_2_DEF,
    ACTOR_ATTR.CAMP_3_DEF, ACTOR_ATTR.CAMP_4_DEF
  ].reduce((sum, attrId) => sum + value(attrId), 0) * 0.05;
  const bonus = hitBonus + critBonus
    + (value(ACTOR_ATTR.ATTACK_ADD) + value(ACTOR_ATTR.REDUCE)) * 0.2
    + campBonus
    + (value(ACTOR_ATTR.DEEPEN_FINAL) + value(ACTOR_ATTR.REDUCE_FINAL)) * 0.4
    + value(ACTOR_ATTR.SUCK) * 0.2
    + value(ACTOR_ATTR.BOUNCE) * 0.1 * (1 + value(ACTOR_ATTR.BOUNCE_REDUCE))
    + value(ACTOR_ATTR.IGNORE_DEFENSE) * 0.3
    + value(ACTOR_ATTR.ANGER) * 0.0001
    + (value(ACTOR_ATTR.BAD_STATE_HIT) + value(ACTOR_ATTR.BAD_STATE_RESIST)) * 0.1
    + (value(ACTOR_ATTR.ANGER_REDUCE_HIT) + value(ACTOR_ATTR.ANGER_REDUCE_RESIST)) * 0.05
    + value(ACTOR_ATTR.ANGER_RESTORE_INCR) * 0.21
    + (value(ACTOR_ATTR.COMMON_AB_DEEPEN) + value(ACTOR_ATTR.COMMON_AB_REDUCE)) * 0.1
    + (value(ACTOR_ATTR.ANGER_AB_DEEPEN) + value(ACTOR_ATTR.ANGER_AB_REDUCE)) * 0.1
    + value(ACTOR_ATTR.TARGET_RECOVER_INCR) * 0.1
    + value(ACTOR_ATTR.CASTER_RECOVER_INCR) * 0.1
    + value(ACTOR_ATTR.IGNORE_DEFENSE_RESIST) * 0.3
    + (value(ACTOR_ATTR.BROKEN) + value(ACTOR_ATTR.YUSHOU)) * 0.001
    + value(ACTOR_ATTR.POWER_BONUS_FACTOR) * 0.1
    + value(ACTOR_ATTR.RESULT_HARM_INCR) * 0.6
    + value(ACTOR_ATTR.RESULT_HARM_REDUCE) * 0.6;
  return Math.ceil(base * (1 + bonus) * (1 + value(ACTOR_ATTR.POWER_FINAL_BONUS_FACTOR)));
}

export function powerFromStats(stats, attributeTables = readAttributeTables()) {
  return calcAttrPower({
    [ACTOR_ATTR.HP]: Number(stats?.hp ?? 0),
    [ACTOR_ATTR.ATTACK]: Number(stats?.attack ?? 0),
    [ACTOR_ATTR.PHYSICAL_DEFENSE]: Number(stats?.physicalDefense ?? 0),
    [ACTOR_ATTR.MAGIC_DEFENSE]: Number(stats?.magicDefense ?? 0),
    [ACTOR_ATTR.CRIT]: Number(stats?.critRate ?? 0),
    [ACTOR_ATTR.CRIT_HARM]: Number(stats?.critHarm ?? 0)
  }, attributeTables);
}

// Assemble one persisted hero into final fight attributes. Every contribution is
// recorded in sources so an operator can explain a single number end to end.
const fantasyModifiers = new Map([
  [15, { statType: STAT_TYPES.CRIT_RESIST }],
  [58, { statType: STAT_TYPES.IGNORE_DEFENSE_RESIST }],
  [59, { statType: STAT_TYPES.STATUS_HIT }],
  [60, { statType: STAT_TYPES.STATUS_RESIST }],
  [65, { statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'attack' }],
  [66, { statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'ultimate' }]
]);

export function assembleHeroAttributes({
  hero, heroTables, attributeTables = readAttributeTables(), overrides = {}, globalAttrs = {}, ownedHeroes,
  artifactHeroAttrs, leaderEquipHeroAttrs, equipment
}) {
  if (!hero) fail(5, 'Hero state missing');
  const tid = Number(hero.tid);
  const config = configuredHero(heroTables, tid);
  const level = clampInteger(overrides.level ?? hero.level, 1, HERO_LEVEL_LIMIT, 1);
  // StarAddAttr and HighStarAddAttr rows contain the total bonus at a star tier,
  // not incremental bonuses. The client selects one row, so adding every lower
  // row multiplies hero and NPC-derived battle attributes. A stored 0 is the
  // first attribute tier while pb_single_hero still exposes it as at least 1.
  const storedStar = clampInteger(overrides.star ?? hero.star, 0, STAR_LIMIT, 0);
  const star = Math.max(1, storedStar);
  const starProgress = clampInteger(overrides.starProgress ?? hero.star_progress, 0, 99, 0);
  const breakLevel = clampInteger(overrides.breakLevel ?? hero.breakthrough_level, 0, 50, 0);
  // Some persisted/imported rosters carry a current quality after a quality-up
  // step even though pb_single_hero omits it from its ordinary wire shape.
  // Honour it before falling back to the static Hero.quality tier.
  const quality = Number(overrides.quality ?? hero.quality ?? config.quality ?? 0);
  const camp = Number(config.camp ?? 0);
  const flat = new Map(), rate = new Map(), sources = [], notes = [];

  const base = baseAttributeRow(attributeTables, tid, quality);
  if (!base.exact) notes.push('base-quality-fallback:' + quality + '->' + base.quality);
  const baseRow = base.row;
  const perLevel = Math.max(0, level - 1);
  const grown = (value, grow) => Math.floor(Number(value ?? 0) + Number(grow ?? 0) * perLevel / HERO_GROWTH_SCALE);
  eachDisplayStat(attributeTables, sources, flat, rate, 'base', {
    hp: grown(baseRow.hp, baseRow.hp_grow),
    attack: grown(baseRow.attack, baseRow.attack_grow),
    physical_def: grown(baseRow.physical_def, baseRow.physical_def_grow),
    magic_def: grown(baseRow.magic_def, baseRow.magic_def_grow),
    crit: baseRow.crit,
    crit_harm: baseRow.crit_harm
  }, [
    ['hp', DISPLAY_ATTR.hp], ['attack', DISPLAY_ATTR.attack],
    ['physical_def', DISPLAY_ATTR.physical_def], ['magic_def', DISPLAY_ATTR.magic_def],
    ['crit', DISPLAY_ATTR.crit], ['crit_harm', DISPLAY_ATTR.crit_harm]
  ]);

  const lowStar = Math.min(storedStar, 5);
  // HeroDevelopMgr.GetHeroStarAddAttrTid(star, quality, starProgress).
  // The first argument is a star tier, never the hero's camp.
  const starKey = lowStar * 10000 + quality * 100 + starProgress;
  const starRow = attributeTables.StarAddAttr?.get(starKey);
  if (!starRow) {
    notes.push('star-attr-missing:' + starKey);
  } else {
    eachDisplayStat(attributeTables, sources, flat, rate, 'star:' + lowStar, starRow, [
      ['hp_sum_add', DISPLAY_ATTR.hp], ['attack_sum_add', DISPLAY_ATTR.attack],
      ['physical_def_sum_add', DISPLAY_ATTR.physical_def], ['magic_def_sum_add', DISPLAY_ATTR.magic_def]
    ]);
  }
  if (storedStar >= 6) {
    const highStarKey = tid * 100 + storedStar;
    const highStarRow = attributeTables.HighStarAddAttr?.get(highStarKey);
    if (!highStarRow) {
      notes.push('high-star-attr-missing:' + highStarKey);
    } else {
      eachDisplayStat(attributeTables, sources, flat, rate, 'high-star:' + storedStar, highStarRow, [
        ['hp', DISPLAY_ATTR.hp_rate], ['attack', DISPLAY_ATTR.attack_rate],
        ['physical_def', DISPLAY_ATTR.physical_def_rate], ['magic_def', DISPLAY_ATTR.magic_def_rate]
      ]);
    }
  }
  eachDisplayStat(attributeTables, sources, flat, rate, 'break', attributeTables.BreakAddAttr?.get(breakLevel), [
    ['hp', DISPLAY_ATTR.hp], ['attack', DISPLAY_ATTR.attack],
    ['physical_def', DISPLAY_ATTR.physical_def], ['magic_def', DISPLAY_ATTR.magic_def]
  ]);
  // BattleAttr stores display attribute pairs ([[1,900],[2,150],[24,45],[25,45]]).
  const battleRow = attributeTables.BattleAttr?.get(tid);
  for (const pair of battleRow?.attr ?? []) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    addSource(sources, flat, rate, attributeTables, 'battle', pair[0], pair[1]);
  }
  const addDevelopmentRow = (play, row) => {
    for (const [key, value] of row?.attr ?? []) {
      const attr = attributeTables.AttrType?.get(Number(key));
      if (attr?.exchange?.length) {
        addExchangedSources(sources, flat, rate, attributeTables, play, new Map([[Number(key), value]]));
      } else {
        addSource(sources, flat, rate, attributeTables, play, key, value);
      }
    }
  };
  // HeroAttrCollect._HandleAttrValue PC212-283: breakthrough talents and
  // mastery levels are increments; MasteryBreak is the current total row.
  for (let step = 1; step <= breakLevel; step++) {
    const talentTid = tid * 100 + step;
    addDevelopmentRow('break-talent:' + talentTid, heroTables.UpStageTalent?.get(talentTid));
  }
  const masteryGroup = heroTables.MasteryGroup?.get(Number(heroTables.Mastery?.get(tid)?.mastery_group));
  const masteryLevel = clampInteger(hero.mastery_level, 0, masteryGroup?.level_range?.length ?? 0, 0);
  for (let step = 0; step < masteryLevel; step++) {
    const rowTid = Number(masteryGroup.level_range[step]);
    const row = heroTables.MasteryLevel?.get(rowTid);
    if (!row) fail(5, 'Hero mastery level attribute configuration missing');
    addDevelopmentRow('mastery-level:' + rowTid, row);
  }
  const masteryBreak = Number(hero.mastery_break ?? 0);
  if (masteryBreak > 0) {
    const row = (masteryGroup?.break_range ?? []).map(rowTid => heroTables.MasteryBreak?.get(Number(rowTid)))
      .find(candidate => Number(candidate?.mastery_break) === masteryBreak);
    if (!row) fail(5, 'Hero mastery break attribute configuration missing');
    addDevelopmentRow('mastery-break:' + row.tid, row);
  }
  for (const [attr, value, slot] of gatherFetterAttributes(tid, quality, ownedHeroes)) {
    addSource(sources, flat, rate, attributeTables, 'gather-fetter:' + slot, attr, value);
  }
  addExchangedSources(sources, flat, rate, attributeTables, 'global:tactics', globalAttrs);
  addExchangedSources(sources, flat, rate, attributeTables, 'global:artifact', artifactHeroAttrs);
  addExchangedSources(sources, flat, rate, attributeTables, 'global:leader-equip', leaderEquipHeroAttrs);
  if (equipment) {
    for (const [family, attrs] of [['star', equipment.starAttrs], ['level', equipment.levelAttrs], ['skill', equipment.skillAttrs]]) {
      addExchangedSources(sources, flat, rate, attributeTables, 'fantasy-' + family + ':' + equipment.uid, new Map(attrs));
    }
  }

  const fightAttrs = {
    [FIGHT_ATTR.HP]: finalStat(flat, rate, FIGHT_ATTR.HP, FIGHT_ATTR.HP_RATE, 1, 0),
    [FIGHT_ATTR.ATTACK]: finalStat(flat, rate, FIGHT_ATTR.ATTACK, FIGHT_ATTR.ATTACK_RATE, 1, 0),
    [FIGHT_ATTR.PHYSICAL_DEFENSE]: finalStat(flat, rate, FIGHT_ATTR.PHYSICAL_DEFENSE, FIGHT_ATTR.PHYSICAL_DEFENSE_RATE, 0, 0),
    [FIGHT_ATTR.MAGIC_DEFENSE]: finalStat(flat, rate, FIGHT_ATTR.MAGIC_DEFENSE, FIGHT_ATTR.MAGIC_DEFENSE_RATE, 0, 0),
    [FIGHT_ATTR.CRIT_RATE]: Math.max(0, Math.round(rate.get(FIGHT_ATTR.CRIT_RATE) ?? 0)),
    [FIGHT_ATTR.CRIT_HARM]: Math.max(0, Math.round(rate.get(FIGHT_ATTR.CRIT_HARM) ?? 0))
  };
  const combatAttrs = [], baseModifiers = [];
  for (const [attr, value] of equipment?.skillAttrs ?? []) {
    const modifier = fantasyModifiers.get(attr);
    if (!modifier || !value) continue;
    const { key } = resolveFightAttr(attributeTables, attr);
    fightAttrs[key] = value;
    combatAttrs.push({ type: key, value });
    baseModifiers.push({ ...modifier, magnitude: value / ATTR_SCALE });
  }
  for (const [key, statType] of [
    [FIGHT_ATTR.DAMAGE_BONUS, STAT_TYPES.DAMAGE_BONUS],
    [FIGHT_ATTR.DAMAGE_REDUCTION, STAT_TYPES.DAMAGE_REDUCTION]
  ]) {
    const value = rate.get(key);
    if (!value) continue;
    fightAttrs[key] = value;
    combatAttrs.push({ type: key, value });
    baseModifiers.push({ statType, magnitude: value / ATTR_SCALE });
  }
  const stats = statsFromFightAttrs(fightAttrs, { speed: compatibilitySpeed(config) });
  const powerAttrs = new Map();
  for (const source of sources) {
    powerAttrs.set(source.displayAttr, (powerAttrs.get(source.displayAttr) ?? 0) + Number(source.value));
  }
  return {
    uid: hero.uid === undefined ? null : String(hero.uid),
    tid, level, star, breakLevel, quality: base.quality, configuredQuality: quality, camp,
    profession: Number(config.profession ?? 0),
    fightAttrs, stats, sources, notes, combatAttrs, baseModifiers, equipment,
    power: calcAttrPower(calcAttrValues(powerAttrs, attributeTables), attributeTables),
    powerSource: 'PowerCalculator.CalcAttrPower'
  };
}

// NPC rows reuse the same fight-attribute mapping. HeroTable.NpcAttr is now
// recovered from its LuaJIT shards and the exact Fight -> Team -> NpcAttr chain
// lives in fight-team-resolver.mjs. This compatibility helper remains for
// callers without that chain; it applies only the shipped NpcAttrRatio and
// NpcFightCustom.elite_scale values to a caller-provided baseline.
export function npcAttributeScale(attributeTables, tid, { elite = false } = {}) {
  const ratios = new Map();
  for (const pair of attributeTables.NpcAttrRatio?.get(Number(tid))?.attr_list ?? []) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const mapping = resolveFightAttr(attributeTables, pair[0]);
    ratios.set(mapping.key, (ratios.get(mapping.key) ?? 0) + Number(pair[1] ?? 0));
  }
  const eliteRow = attributeTables.NpcFightCustom?.get(1);
  const eliteScale = elite && Number(eliteRow?.elite_scale) > 0 ? Number(eliteRow.elite_scale) : 1;
  return { ratios, eliteScale };
}

export function applyNpcScaling(stats, scale) {
  const factor = key => ((scale?.ratios?.get(key) ?? ATTR_SCALE) / ATTR_SCALE) * Number(scale?.eliteScale ?? 1);
  return {
    hp: Math.max(1, Math.round(Number(stats.hp ?? 1) * factor(FIGHT_ATTR.HP))),
    attack: Math.max(1, Math.round(Number(stats.attack ?? 1) * factor(FIGHT_ATTR.ATTACK))),
    physicalDefense: Math.max(0, Math.round(Number(stats.physicalDefense ?? 0) * factor(FIGHT_ATTR.PHYSICAL_DEFENSE))),
    magicDefense: Math.max(0, Math.round(Number(stats.magicDefense ?? 0) * factor(FIGHT_ATTR.MAGIC_DEFENSE))),
    critRate: Math.max(0, Math.round(Number(stats.critRate ?? 0))),
    critHarm: Math.max(0, Math.round(Number(stats.critHarm ?? 0))),
    speed: Math.max(0, Math.round(Number(stats.speed ?? 0)))
  };
}

export function primaryLineup(model, lineupType = 1) {
  const lineups = model?.playLineups ?? [];
  return lineups.find(lineup => Number(lineup?.type) === Number(lineupType))
    ?? lineups.find(lineup => (lineup?.team_list ?? []).some(team => (team?.fighter_list ?? []).length > 0))
    ?? null;
}

export function lineupFighters(model, lineup) {
  const heroes = new Map((model?.heroInfo?.hero_list ?? []).map(hero => [String(hero.uid), hero]));
  const result = [];
  for (const team of lineup?.team_list ?? []) {
    for (const fighter of team?.fighter_list ?? []) {
      const hero = heroes.get(String(fighter.hero_id));
      if (hero && !isRetiredHero(hero.tid)) result.push({ hero, teamId: Number(team.team_id ?? 1), loc: Number(fighter.loc ?? 0), fetterTid: Number(fighter.fetter_tid ?? 0) });
    }
  }
  return result;
}

export function assembleLineup({
  model, lineupType = 1, heroTables, attributeTables = readAttributeTables(), lineup = null, globalAttrs = {}, codec
}) {
  const target = lineup ?? primaryLineup(model, lineupType);
  if (!target) fail(5, 'Lineup state missing');
  const ownedHeroes = ownedHeroesForFetters(model.heroInfo?.hero_list);
  const artifacts = collectArtifactAttributes({ model, codec });
  const leaderEquips = collectLeaderEquipAttributes({ model, codec });
  const equipped = resolveEquipped(model, codec);
  const entries = lineupFighters(model, target).map(({ hero, teamId, loc, fetterTid }) => ({
    ...assembleHeroAttributes({
      hero, heroTables, attributeTables, globalAttrs, ownedHeroes,
      artifactHeroAttrs: artifacts.heroAttrs,
      leaderEquipHeroAttrs: leaderEquips.heroAttrs, equipment: equipped.get(hero)
    }),
    hero, teamId, loc, assistHero: ownedHeroes.get(fetterTid)
  }));
  const totalPower = entries.reduce((sum, entry) => sum + entry.power, 0);
  const teamPowers = new Map();
  for (const entry of entries) teamPowers.set(entry.teamId, (teamPowers.get(entry.teamId) ?? 0) + entry.power);
  const captainSkills = new Map((target.team_list ?? []).map(team => [
    Number(team.team_id ?? 1), equippedArtifactAbilities(team, artifacts.owned)
  ]));
  const captainAttrs = new Map(artifacts.captainAttrs);
  for (const [key, value] of leaderEquips.captainAttrs) {
    captainAttrs.set(key, (captainAttrs.get(key) ?? 0) + value);
  }
  return { lineupType: Number(target.type ?? lineupType), entries, totalPower, teamPowers,
    captainAttrs, captainSkills, notes: ['power-formula:PowerCalculator.CalcAttrPower'] };
}

// pb_attr_lineup_all_info payload for req_role_attr_info (1316). The raw
// pb_attr_obj list stays empty because the play_type taxonomy is not recovered;
// the final per-entity attributes, skills and lineup power are authoritative.
export function buildLineupAttrInfo({
  model, lineupType = 1, heroTables, attributeTables = readAttributeTables(), globalAttrs = {}, codec
}) {
  const assembled = assembleLineup({ model, lineupType, heroTables, attributeTables, globalAttrs, codec });
  const byTeam = new Map();
  for (const entry of assembled.entries) {
    if (!byTeam.has(entry.teamId)) byTeam.set(entry.teamId, []);
    byTeam.get(entry.teamId).push(entry);
  }
  const fetterAttrs = new Map();
  for (const team of byTeam.values()) {
    teamFetterAttributes(team).forEach((attrs, index) => fetterAttrs.set(team[index], attrs));
  }
  const attrList = assembled.entries.map(entry => {
    const loadout = buildHeroSkillLoadout({ hero: entry.hero, heroTables, equipment: entry.equipment });
    const fightAttrs = { ...entry.fightAttrs };
    for (const [attr, value] of fetterAttrs.get(entry)) {
      if (!value) continue;
      const { key } = resolveFightAttr(attributeTables, attr);
      fightAttrs[key] = (fightAttrs[key] ?? 0) + value;
    }
    return {
      tid: entry.uid ?? String(entry.tid),
      fight_attr_list: Object.entries(fightAttrs).map(([key, value]) => ({ key: Number(key), value: String(Math.max(0, Math.round(Number(value)))) })),
      skills: loadout.abilityIds,
      team_attrs: [],
      base_attr_list: [
        { key: FIGHT_ATTR.HP, value: String(entry.stats.hp) },
        { key: FIGHT_ATTR.ATTACK, value: String(entry.stats.attack) },
        { key: FIGHT_ATTR.PHYSICAL_DEFENSE, value: String(entry.stats.physicalDefense) },
        { key: FIGHT_ATTR.MAGIC_DEFENSE, value: String(entry.stats.magicDefense) }
      ]
    };
  });
  return {
    attr_list: [],
    lineup_attr: {
      lineup_type: assembled.lineupType,
      attr_list: attrList,
      lineup_power: String(assembled.totalPower),
      team_power_list: [...assembled.teamPowers].map(([teamId, power]) => ({ team_id: teamId, power: String(power) }))
    }
  };
}

function heroStateKey(hero) {
  return [
    hero?.uid, hero?.tid, hero?.level, hero?.star, hero?.star_progress, hero?.breakthrough_level,
    hero?.quality, hero?.rare, hero?.diff, hero?.mutant, hero?.mastery_level, hero?.mastery_break,
    hero?.fantasy_equip, hero?.fantasy_tid
  ].map(value => value ?? '').join(':');
}

export function lineupAttributeStateKey({ model, lineupType = 1, globalAttrs = {} }) {
  const lineup = primaryLineup(model, lineupType);
  if (!lineup) return null;
  const normalizedGlobalAttrs = (globalAttrs instanceof Map ? [...globalAttrs] : Object.entries(globalAttrs ?? {}))
    .map(([key, value]) => [Number(key), Number(value)])
    .sort((left, right) => left[0] - right[0]);
  return JSON.stringify({
    roleId: model?.state?.roleId,
    roleLevel: Number(model?.role?.level ?? 0),
    lineup,
    artifactState: artifactModuleBytes(model).toString('base64'),
    leaderEquipState: leaderEquipModuleBytes(model).toString('base64'),
    fantasyState: fantasyInventoryBytes(model).toString('base64'),
    fantasyOwners: (model.heroInfo?.hero_list ?? []).filter(hero => Number(hero.fantasy_equip) > 0)
      .map(hero => [hero.uid, hero.fantasy_equip]),
    heroes: lineupFighters(model, lineup).map(entry => heroStateKey(entry.hero)),
    ownedHeroes: [...ownedHeroesForFetters(model.heroInfo?.hero_list)]
      .map(([tid, hero]) => [tid, Number(hero.star ?? 0)])
      .sort(([left], [right]) => left - right),
    globalAttrs: normalizedGlobalAttrs
  });
}

/** Per-role 1316 attribute/power cache. Transaction events invalidate a role;
 * the state key also prevents stale reads from direct writes that occurred
 * before their domain event was introduced. */
export function createLineupAttributeCache({ maxEntries = 512, compute = buildLineupAttrInfo } = {}) {
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) throw new TypeError('Attribute cache size is invalid');
  if (typeof compute !== 'function') throw new TypeError('Attribute cache compute function is invalid');
  const entries = new Map();
  let computed = 0, hits = 0, invalidations = 0;
  const rolePrefix = roleId => `${roleId}|`;
  function invalidate(roleId) {
    const prefix = rolePrefix(Number(roleId));
    for (const key of entries.keys()) if (key.startsWith(prefix)) entries.delete(key);
    invalidations += 1;
  }
  function get(options) {
    const roleId = Number(options?.model?.state?.roleId);
    const stateKey = lineupAttributeStateKey(options);
    if (!Number.isSafeInteger(roleId) || !stateKey) return compute(options);
    const key = rolePrefix(roleId) + stateKey;
    if (entries.has(key)) {
      hits += 1;
      const value = entries.get(key);
      entries.delete(key);
      entries.set(key, value);
      return value;
    }
    computed += 1;
    const value = compute(options);
    entries.set(key, value);
    while (entries.size > maxEntries) entries.delete(entries.keys().next().value);
    return value;
  }
  return {
    get,
    invalidate,
    clear() { entries.clear(); },
    stats() { return { size: entries.size, computed, hits, invalidations }; }
  };
}
