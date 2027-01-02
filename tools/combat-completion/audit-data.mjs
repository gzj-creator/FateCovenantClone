import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { tableAsset } from '../../personal-server/assets.mjs';
import { readFightAbilityTypes } from '../../personal-server/config/fight-ability-types.mjs';
import { readGeneratedDump } from '../../personal-server/config/hero-tables.mjs';
import { getSkillById } from '../../personal-server/game/effects/skill-integration.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

function readSource(url) {
  const requested = fileURLToPath(url);
  const file = existsSync(requested) ? requested : `${requested}.gz`;
  const bytes = readFileSync(file);
  const relativeFile = relative(root, file);
  const sourceFile = isAbsolute(relativeFile) || relativeFile.startsWith(`..${sep}`) ? file : relativeFile;
  return {
    bytes,
    source: {
      file: sourceFile.split(sep).join('/'),
      sha256: createHash('sha256').update(bytes).digest('hex'),
    },
  };
}

function loadJson(url) {
  const { bytes, source } = readSource(url);
  const json = source.file.endsWith('.gz') ? gunzipSync(bytes) : bytes;
  return { data: JSON.parse(json.toString('utf8')), source };
}

export function auditAttributes(rows) {
  const errors = [];
  let conversions = 0;
  const scopes = new Set();
  const battleIds = new Set();

  function collectTargets(id, path, targets) {
    const row = rows.get(id);
    if (!row || path.includes(id)) {
      errors.push(`${row ? 'Conversion cycle' : 'Missing attribute'}: ${[...path, id].join(' -> ')}`);
      return;
    }
    if (!Array.isArray(row.exchange)) {
      errors.push(`Invalid conversion list on attribute ${id}`);
      return;
    }
    if (row.exchange.length === 0) {
      if (targets.has(id)) errors.push(`Repeated terminal attribute ${id} in conversion ${path[0]}`);
      targets.add(id);
      return;
    }
    for (const next of row.exchange) collectTargets(next, [...path, id], targets);
  }

  for (const [id, row] of rows) {
    if (!Number.isInteger(row.effect_rang) || row.effect_rang < 0 || row.effect_rang > 12) {
      errors.push(`Invalid scope on attribute ${id}`);
    } else {
      scopes.add(row.effect_rang);
    }
    if (!Number.isInteger(row.fight_attr) || row.fight_attr < 0) {
      errors.push(`Invalid battle mapping on attribute ${id}`);
    } else if (row.fight_attr > 0) {
      battleIds.add(row.fight_attr);
    }
    if (row.exchange?.length > 0) conversions++;
    collectTargets(id, [], new Set());
  }
  return {
    attributes: rows.size,
    battleAttributeIds: battleIds.size,
    conversionRows: conversions,
    scopes: scopes.size,
    errors,
  };
}

export function auditEquipment(equipment, skills, groups) {
  const errors = [];
  const counts = {};
  const abilities = new Set();
  for (const [type, { minimum, maximum }] of Object.entries(groups)) {
    const rows = [...equipment.values()].filter(row => row.type === Number(type));
    let tiers = 0;
    for (const row of rows) {
      if (row.star !== minimum || !Array.isArray(row.skill) || row.skill.length !== maximum - minimum + 1) {
        errors.push(`Invalid starting star or tier count on equipment ${row.tid}`);
        continue;
      }
      // This audit counts ordered config slots. Skill.need_star describes a
      // separate condition and may repeat across the slots.
      for (const id of row.skill) {
        const skill = skills.get(id);
        if (!skill || !Array.isArray(skill.skill) || skill.skill.length !== 1 ||
            !Number.isSafeInteger(skill.skill[0]) || skill.skill[0] <= 0) {
          errors.push(`Missing or invalid skill reference ${id} on equipment ${row.tid}`);
          continue;
        }
        const [ability] = skill.skill;
        if (abilities.has(ability)) errors.push(`Duplicate battle ability ID ${ability}`);
        abilities.add(ability);
        tiers++;
      }
    }
    counts[type] = { equipment: rows.length, tiers };
  }
  return { groups: counts, abilities, errors };
}

export function auditLocalData() {
  const hero = loadJson(tableAsset('HeroTable.data.lua.json'));
  const fantasy = loadJson(tableAsset('FantasyEquipTable.data.json'));
  const { source: abilityTypesSource } = readSource(tableAsset('FightAbilityTypes.data.json.gz'));
  const skillDatabase = loadJson(new URL('../../personal-server/config/skill-database.json', import.meta.url));
  if (!Array.isArray(skillDatabase.data.heroes)) throw new Error('Invalid skill catalog');
  const heroTables = readGeneratedDump(hero.data, ['AttrType', 'BattleAttr', 'AttrTransform', 'AttrPlayWeaken']);
  const fantasyTables = readGeneratedDump(fantasy.data, ['FantasyEquip', 'Skill']);
  const { errors: attributeErrors, ...attributes } = auditAttributes(heroTables.AttrType);
  const { errors: equipmentErrors, ...equipment } = auditEquipment(fantasyTables.FantasyEquip, fantasyTables.Skill, {
    2: { minimum: 0, maximum: 10 },
    3: { minimum: 5, maximum: 10 },
  });
  const dispatch = readFightAbilityTypes();
  const catalogMatches = [...equipment.abilities]
    .map(id => getSkillById(String(id), skillDatabase.data) ?? getSkillById(id, skillDatabase.data))
    .filter(Boolean);
  const counts = {
    ...attributes,
    heroBattleRows: heroTables.BattleAttr.size,
    transformRules: heroTables.AttrTransform.size,
    modeWeakenRows: heroTables.AttrPlayWeaken.size,
    exclusiveEquipment: equipment.groups[2].equipment,
    exclusiveTiers: equipment.groups[2].tiers,
    divineEquipment: equipment.groups[3].equipment,
    divineTiers: equipment.groups[3].tiers,
    battleAbilityIds: equipment.abilities.size,
    dispatchRows: [...equipment.abilities].filter(id => dispatch.has(id)).length,
  };
  const expected = {
    attributes: 284, battleAttributeIds: 104, conversionRows: 136, scopes: 13,
    heroBattleRows: 77, transformRules: 6, modeWeakenRows: 28,
    exclusiveEquipment: 24, exclusiveTiers: 264, divineEquipment: 8, divineTiers: 48,
    battleAbilityIds: 312, dispatchRows: 312,
  };
  const errors = [...attributeErrors, ...equipmentErrors];
  for (const [metric, count] of Object.entries(expected)) {
    if (counts[metric] !== count) errors.push(`${metric}: expected ${count}, found ${counts[metric]}`);
  }
  const coverage = {
    catalogMatches: catalogMatches.length,
    executableCatalogEntries: catalogMatches.filter(
      skill => skill.status === 'Executable' && skill.implementation?.effects?.length > 0,
    ).length,
  };
  return {
    sources: [hero.source, fantasy.source, abilityTypesSource, skillDatabase.source],
    counts,
    expected,
    coverage,
    errors,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = auditLocalData();
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = Number(result.errors.length > 0);
}
