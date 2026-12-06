/**
 * Scans `personal-server/game/effects/heroes/hero-*.mjs`, regenerates
 * `personal-server/game/effects/heroes/index.mjs`, syncs each module's
 * `CATALOG_SKILLS` into `personal-server/config/skill-database.json`, and
 * prints a coverage summary across all 77 heroes.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const heroesDir = path.join(root, 'personal-server/game/effects/heroes');
const indexPath = path.join(heroesDir, 'index.mjs');
const catalogPath = path.join(root, 'personal-server/config/skill-database.json');

const files = fs.readdirSync(heroesDir)
  .filter(name => /^hero-\d+\.mjs$/.test(name))
  .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));

const imports = [];
const exportsList = [];
const modules = [];

for (const file of files) {
  const tid = file.match(/\d+/)[0];
  const ident = `hero${tid}`;
  imports.push(`import * as ${ident} from './${file}';`);
  exportsList.push(`  ${ident},`);
  const mod = await import(pathToFileURL(path.join(heroesDir, file)).href);
  if (Number(mod.HERO_ID) !== Number(tid)) {
    throw new Error(`${file} exports HERO_ID=${mod.HERO_ID}, expected ${tid}`);
  }
  modules.push(mod);
}

const indexSource = `// Auto-generated registry of per-hero skill modules (${files.length} heroes).
// Regenerate with: node tools/sync-hero-skill-modules.mjs

${imports.join('\n')}

export const HERO_MODULES = Object.freeze([
${exportsList.join('\n')}
]);

export const HERO_MODULES_BY_ID = new Map(
  HERO_MODULES.map(mod => [Number(mod.HERO_ID), mod])
);

export const ALL_HERO_RULES = HERO_MODULES.flatMap(mod => mod.RULES ?? []);

export const ALL_HERO_HANDLERS = Object.assign(
  {},
  ...HERO_MODULES.map(mod => mod.HANDLERS ?? {})
);
`;

fs.writeFileSync(indexPath, indexSource);

// Sync CATALOG_SKILLS into skill-database.json
const db = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
let upserted = 0;
let addedHeroes = 0;

for (const mod of modules) {
  const skillsToSync = mod.CATALOG_SKILLS ?? [];
  if (!skillsToSync.length) continue;
  let heroEntry = db.heroes.find(h => Number(h.id) === Number(mod.HERO_ID));
  if (!heroEntry) {
    heroEntry = {
      id: Number(mod.HERO_ID),
      name: mod.HERO_NAME ?? String(mod.HERO_ID),
      role: 'Unknown',
      stats: { hp: 1000, atk: 100, def: 50, spd: 100 },
      skills: [],
    };
    db.heroes.push(heroEntry);
    addedHeroes++;
  }
  for (const skill of skillsToSync) {
    const idx = heroEntry.skills.findIndex(s => String(s.id) === String(skill.id));
    if (idx >= 0) {
      // Preserve any existing catalog fields not overridden, while updating implementation/description/name/type/status
      heroEntry.skills[idx] = {
        ...heroEntry.skills[idx],
        ...skill,
        implementation: {
          ...(heroEntry.skills[idx].implementation ?? {}),
          ...(skill.implementation ?? {}),
        },
      };
    } else {
      heroEntry.skills.push(skill);
    }
    upserted++;
  }
}

fs.writeFileSync(catalogPath, JSON.stringify(db, null, 2) + '\n');

const totalRules = modules.reduce((n, m) => n + (m.RULES?.length ?? 0), 0);
const totalHandlers = modules.reduce((n, m) => n + Object.keys(m.HANDLERS ?? {}).length, 0);
console.log(JSON.stringify({
  heroModules: modules.length,
  addedHeroes,
  upsertedCatalogSkills: upserted,
  totalRules,
  totalHandlers,
}, null, 2));
