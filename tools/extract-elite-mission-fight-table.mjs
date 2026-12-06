import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { parseLuaJit } from './luajit-bytecode-parse.mjs';
import { readFightShard } from './read-fight-shard.mjs';
import { readGameTables } from '../personal-server/config/game-tables.mjs';

const input = path.resolve(process.argv[2] ?? 'analysis/scratchpad/time-temple-20261108/project');
const output = path.resolve(process.argv[3] ?? 'personal-server/assets/tables');
const files = fs.readdirSync(input);
const gameTables = readGameTables();

const neededFightIds = new Set();
for (const row of gameTables.EliteMission.values()) {
  const fightTid = Number(row.fight ?? 0);
  if (Number.isSafeInteger(fightTid) && fightTid > 0) neededFightIds.add(fightTid);
}
for (const row of gameTables.Boss.values()) {
  const fightTid = Number(row.fight ?? 0);
  if (Number.isSafeInteger(fightTid) && fightTid > 0) neededFightIds.add(fightTid);
}

const source = name => {
  const bytes = fs.readFileSync(path.join(input, name));
  return { name, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), bytes };
};

const all = { Fight: new Map(), Team: new Map(), Fighter: new Map() };
const sources = [];

function append(family, names, neededIds) {
  for (const name of names.sort()) {
    const item = source(name);
    const rows = readFightShard(parseLuaJit(item.bytes));
    let kept = 0;
    for (const [tid, row] of rows) {
      if (neededIds && !neededIds.has(tid)) continue;
      if (all[family].has(tid)) throw new Error('Duplicate ' + family + ':' + tid);
      all[family].set(tid, row);
      kept += 1;
    }
    sources.push({ name, sha256: item.sha256, rows: rows.size, kept });
  }
}

const fightShards = new Set([...neededFightIds].map(tid => Math.floor(tid / 10000)));
append('Fight', files.filter(name => /-FightTable\.Fight\.[0-9]+\.data\.lua\.bin$/.test(name)
  && fightShards.has(Number(name.match(/\.Fight\.([0-9]+)/)[1]))), neededFightIds);

if (all.Fight.size !== neededFightIds.size) {
  throw new Error(`Missing EliteMission Fight rows: expected ${neededFightIds.size}, found ${all.Fight.size}`);
}

const neededTeamIds = new Set();
for (const row of all.Fight.values()) {
  for (const tid of [...(row.atk_team ?? []), ...(row.def_team ?? [])]) {
    if (Number.isSafeInteger(tid) && tid > 0) neededTeamIds.add(tid);
  }
}
const teamShards = new Set([...neededTeamIds].map(tid => Math.floor(tid / 10000)));
append('Team', files.filter(name => /-FightTable\.Team\.[0-9]+\.data\.lua\.bin$/.test(name)
  && teamShards.has(Number(name.match(/\.Team\.([0-9]+)/)[1]))), neededTeamIds);

if (all.Team.size !== neededTeamIds.size) {
  throw new Error(`Missing EliteMission Team rows: expected ${neededTeamIds.size}, found ${all.Team.size}`);
}

const neededFighterIds = new Set();
for (const row of all.Team.values()) {
  for (const loc of row.loc ?? []) neededFighterIds.add(row.tid * 100 + loc);
}
const fighterShards = new Set([...neededFighterIds].map(tid => Math.floor(tid / 10000000)));
append('Fighter', files.filter(name => /-FightTable\.Fighter\.[0-9]+\.data\.lua\.bin$/.test(name)
  && fighterShards.has(Number(name.match(/\.Fighter\.([0-9]+)/)[1]))), neededFighterIds);

fs.mkdirSync(output, { recursive: true });
const outPath = path.join(output, 'EliteMissionFightTable.data.json.gz');
const payload = {
  generatedBy: 'tools/extract-elite-mission-fight-table.mjs',
  sources,
  tables: Object.fromEntries(Object.entries(all).map(([family, rows]) => [family, {
    rows: [...rows.values()].sort((left, right) => left.tid - right.tid)
  }]))
};
const gz = zlib.gzipSync(JSON.stringify(payload));
fs.writeFileSync(outPath, gz);
console.log(JSON.stringify({
  output: outPath,
  bytes: gz.length,
  counts: Object.fromEntries(Object.entries(all).map(([family, rows]) => [family, rows.size]))
}));
