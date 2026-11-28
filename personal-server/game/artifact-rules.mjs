import { readArtifactTables } from '../config/artifact-tables.mjs';
import { createGameCodec, rawBinary } from '../protocol/game-codec.mjs';
import { evaluateFunOpen, loadFunOpenRules } from './feature-rules.mjs';
import { serverDay } from './time.mjs';

export const ARTIFACT_FORGE_TYPES = 3;

let defaultCodec;

export function artifactModuleBytes(model) {
  const slot = model?.state?.modules?.value?.find(([id]) => Number(id) === 50)?.[1]?.value?.[0];
  return slot ? rawBinary(slot) : Buffer.alloc(0);
}

export function readArtifactInfo(model, codec) {
  const bytes = artifactModuleBytes(model);
  if (!bytes.length) return {};
  return (codec ?? (defaultCodec ??= createGameCodec())).unpack('pb_artifact_info', bytes);
}

export function artifactStar(row, config) {
  return Number(row.star ?? config?.init_star ?? 0);
}

export function artifactResourceRow(row, config, quality) {
  return {
    tid: String(row.tid ?? 0),
    num: Number(row.num ?? 0),
    star: artifactStar(row, config),
    star_node: Number(row.star_node ?? 0),
    forge_list: Array.from({ length: ARTIFACT_FORGE_TYPES }, (_, index) => Number(row.forge_list?.[index] ?? 0)),
    stage: Number(row.stage ?? 0),
    quality: Number(row.quality) || Number(quality ?? 0),
    level: Number(row.level ?? 0),
    break_level: Number(row.break_level ?? 0),
    is_fly_up: Boolean(row.is_fly_up),
    artifact_skin: Number(row.artifact_skin ?? 0)
  };
}

export function artifactFetterMet(row, owned) {
  return row.artifact.every(([tid, star]) => (owned.get(tid)?.star ?? -1) >= star);
}

function addAttrs(target, pairs) {
  for (const [attr, value] of pairs ?? []) {
    if (value) target.set(attr, (target.get(attr) ?? 0) + value);
  }
}

function addParallelAttrs(target, keys, values) {
  addAttrs(target, keys?.map((attr, index) => [attr, values[index]]));
}

export function collectArtifactAttributes({ model, codec, tables = readArtifactTables() }) {
  const info = readArtifactInfo(model, codec);
  const owned = new Map(), heroAttrs = new Map(), captainAttrs = new Map();
  for (const row of info.artifact_list ?? []) {
    const tid = Number(row.tid);
    const config = tables.artifact(tid);
    if (!config || owned.has(tid)) continue;
    const quality = Number(row.quality) || tables.qualityOf(tid);
    const star = artifactStar(row, config);
    owned.set(tid, { config, quality, star });

    // Level and star rows contain totals at the saved level and node.
    const starRow = tables.starAdditions.get(quality * 10000 + star * 100 + Number(row.star_node ?? 0));
    addParallelAttrs(heroAttrs, starRow?.attr, starRow?.attr_value);
    addAttrs(heroAttrs, tables.levelUp(quality, row.level ?? 0)?.attr);
    const qualityRow = tables.qualityAdditions.get(tid * 100 + quality);
    addParallelAttrs(heroAttrs, qualityRow?.attr, qualityRow?.attr_value);

    // Breakthrough and forged stages grant the entry's own attributes.
    for (let step = 1; step <= Number(row.break_level ?? 0); step++) {
      const bonus = tables.breakUp(quality, step);
      if (!bonus) break;
      addAttrs(heroAttrs, bonus.attr);
      addAttrs(captainAttrs, bonus.attr_lead);
    }
    for (const [index, count] of (row.forge_list ?? []).entries()) {
      const bonus = tables.forgeType(index + 1);
      if (bonus) addAttrs(heroAttrs, [[bonus.attr, bonus.attr_value * count]]);
    }
    for (let step = 1; step <= Number(row.stage ?? 0); step++) {
      const bonus = tables.forge(tid, step);
      if (!bonus) break;
      addAttrs(captainAttrs, bonus.attr_lead);
    }
    const flyUp = tables.flyUp(tid);
    if (row.is_fly_up && flyUp && star >= flyUp.star_limit) addAttrs(heroAttrs, flyUp.attr);
  }

  const handbook = new Set();
  for (const { key, value } of info.handbook_list ?? []) {
    const tid = Number(key);
    const node = tables.handbookAdditions.get(Number(value));
    if (!owned.has(tid) || !node || handbook.has(tid)) continue;
    handbook.add(tid);
    addAttrs(heroAttrs, node.attr);
  }
  for (const id of new Set((info.fetter_list ?? []).map(Number))) {
    const row = tables.fetters.get(id);
    if (!row || !artifactFetterMet(row, owned)) continue;
    addAttrs(heroAttrs, row.attr_hero);
    addAttrs(captainAttrs, row.attr_lead);
  }
  if (owned.size) addParallelAttrs(captainAttrs, tables.normal.lead_def_attr, tables.normal.lead_def_attr_value);
  return { owned, heroAttrs, captainAttrs };
}

export function equippedArtifactAbilities(team, owned, tables = readArtifactTables()) {
  const seen = new Set();
  const abilities = (team?.artifact_list ?? []).map(value => {
    const tid = Number(value);
    const row = owned.get(tid);
    if (!row || seen.has(tid)) return null;
    seen.add(tid);
    const { config, star, quality } = row;
    // Alternate effect rows with zero cost share the artifact and star keys.
    const rows = tables.abilitiesForArtifact(tid).filter(ability => ability.relation_star === star && ability.momentum_cost > 0);
    const preferred = quality > tables.qualityOf(tid) ? config.up_quality_ability : config.ability;
    return rows.find(ability => ability.tid === preferred) ?? rows[0] ?? null;
  });
  // In the battle report, the slot index selects both the gauge and the cooldown.
  while (abilities.length && !abilities.at(-1)) abilities.pop();
  return abilities;
}

let secondGroupRule;

export function artifactWearLimit(model, at, tables = readArtifactTables()) {
  const { wore_max: firstGroup, max_group: groups } = tables.normal;
  const level = Number(model.role?.level ?? 1);
  if (level < tables.wear.get(firstGroup + 1).unlock_wear_level) return firstGroup;
  secondGroupRule ??= loadFunOpenRules().filter(rule => rule.funId === 1310);
  const context = { serverDay: serverDay(model.state?.serverOpenedAt, at) };
  if (!evaluateFunOpen(model.role, secondGroupRule, context).open.has(1310)) return firstGroup;
  for (let slot = firstGroup * groups; slot > firstGroup; slot--) {
    if (level >= tables.wear.get(slot).unlock_wear_level) return slot;
  }
  return firstGroup;
}
