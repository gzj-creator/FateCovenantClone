import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const stages = ['PENDING', 'IN_PROGRESS', 'IMPLEMENTED', 'UNIT_VERIFIED',
  'INTEGRATION_VERIFIED', 'DEPLOYED', 'APK_VERIFIED'];
const placeholder = /(?:\{\d+\}|%[sd]|<\s*(?:TODO|TBD)\s*>|\b(?:TODO|TBD)\b)/i;
const hasText = value => typeof value === 'string' && value.trim().length > 0;

export function validateDesign({ equipment, skills, effects, tests, tasks }) {
  const errors = [];
  function index(rows, name) {
    if (!Array.isArray(rows) || !rows.length) {
      errors.push(`Missing ${name} records`);
      return new Map();
    }
    const records = new Map();
    for (const row of rows) {
      if (!hasText(row?.id) || records.has(row.id)) errors.push(`Invalid or duplicate ${name} ID ${row?.id}`);
      else records.set(row.id, row);
    }
    return records;
  }
  function references(ids, records, context, allowEmpty = false) {
    if (!Array.isArray(ids) || (!allowEmpty && !ids.length)) {
      errors.push(`Missing ${context}`);
      return [];
    }
    if (new Set(ids).size !== ids.length) errors.push(`Duplicate ${context}`);
    for (const id of ids) if (!records.has(id)) errors.push(`Unknown ${context} ${id}`);
    return ids;
  }

  const equipmentById = index(equipment, 'equipment');
  const skillById = index(skills, 'skill');
  const effectById = index(effects, 'effect');
  const testById = index(tests, 'test');
  const taskById = index(tasks, 'task');
  const assignedSkills = new Set();
  const usedEffects = new Set();
  for (const [id, row] of equipmentById) {
    const tiers = new Set();
    for (const skillId of references(row.skills, skillById, `${id} skill`)) {
      const skill = skillById.get(skillId);
      if (!skill) continue;
      if (assignedSkills.has(skillId)) errors.push(`Skill ${skillId} appears in multiple equipment definitions`);
      assignedSkills.add(skillId);
      if (!Number.isSafeInteger(skill.tier) || skill.tier < 0 || tiers.has(skill.tier)) {
        errors.push(`Invalid or duplicate tier ${skill.tier} on ${id}`);
      }
      tiers.add(skill.tier);
    }
    if (!Array.isArray(row.expectedTiers) || row.expectedTiers.length !== tiers.size ||
        new Set(row.expectedTiers).size !== tiers.size || !row.expectedTiers.every(tier => tiers.has(tier))) {
      errors.push(`Tier coverage mismatch on ${id}`);
    }
  }
  for (const [id, row] of skillById) {
    if (!assignedSkills.has(id)) errors.push(`Skill ${id} is unassigned`);
    if (!hasText(row.description) || placeholder.test(row.description)) errors.push(`Incomplete description on ${id}`);
    for (const effect of references(row.effects, effectById, `${id} effect`)) usedEffects.add(effect);
    references(row.tests, testById, `${id} test`);
    if (!Array.isArray(row.evidence) || !row.evidence.length || !row.evidence.every(hasText)) {
      errors.push(`Missing evidence on ${id}`);
    }
  }
  for (const [id, row] of effectById) {
    if (!usedEffects.has(id)) errors.push(`Effect ${id} is unreachable`);
    if (!hasText(row.trigger) || !hasText(row.rule) || placeholder.test(row.rule)) {
      errors.push(`Incomplete trigger or rule on ${id}`);
    }
    references(row.tests, testById, `${id} test`);
  }
  for (const [id, row] of testById) {
    if (!Object.hasOwn(row, 'input') || !Object.hasOwn(row, 'expected')) {
      errors.push(`Missing input or expected result on ${id}`);
    }
  }
  const graph = new Map();
  for (const [id, row] of taskById) {
    const stage = stages.indexOf(row.status);
    if (stage < 0 && row.status !== 'BLOCKED') errors.push(`Invalid status on ${id}`);
    const dependencies = references(row.dependencies, taskById, `${id} dependency`, true);
    graph.set(id, dependencies);
    if (stage >= 2) {
      for (const dependency of dependencies) {
        if (stages.indexOf(taskById.get(dependency)?.status) < 3) errors.push(`${id} precedes verification of ${dependency}`);
      }
    }
    if (stage >= 3 && (!Array.isArray(row.verification) || !row.verification.length ||
        !row.verification.every(hasText))) errors.push(`Missing verification evidence on ${id}`);
  }
  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (visiting.has(id)) {
      errors.push(`Task dependency cycle at ${id}`);
      return;
    }
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of graph.get(id) ?? []) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of graph.keys()) visit(id);
  return errors;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file || file === '--runtime' || file === '--sources') {
    const { report } = await import('./audit-registers.mjs');
    report();
  } else {
    const errors = validateDesign(JSON.parse(readFileSync(file, 'utf8')));
    console.log(JSON.stringify({ errors }, null, 2));
    process.exitCode = Number(errors.length > 0);
  }
}
