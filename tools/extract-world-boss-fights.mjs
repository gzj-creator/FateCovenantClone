import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { parseLuaJit } from './luajit-bytecode-parse.mjs';
import { readFightShard } from './read-fight-shard.mjs';

const input = path.resolve(process.argv[2] ?? 'analysis/scratchpad/time-temple-20261108/project');
const output = path.resolve(process.argv[3] ?? 'personal-server/assets/tables');
const files = fs.readdirSync(input);

const source = name => {
  const bytes = fs.readFileSync(path.join(input, name));
  return { name, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), bytes };
};

const all = { Fight: new Map(), Team: new Map(), Fighter: new Map() };
const sources = [];

function append(family, names) {
  for (const name of names) {
    const item = source(name);
    const rows = readFightShard(parseLuaJit(item.bytes));
    for (const [tid, row] of rows) {
      if (all[family].has(tid)) throw new Error(`Duplicate ${family}:${tid}`);
      all[family].set(tid, row);
    }
    sources.push({ name, sha256: item.sha256, rows: rows.size });
  }
}

// WorldBoss uses Fight shard 930 (fight ids 9300025..9300091, type=96).
const FIGHT_SHARDS = new Set([930]);
append('Fight', files.filter(name => /-FightTable\.Fight\.[0-9]+\.data\.lua\.bin$/.test(name)
  && FIGHT_SHARDS.has(Number(name.match(/\.Fight\.([0-9]+)/)[1]))));

const teamShards = new Set([...all.Fight.values()].flatMap(row => [...(row.atk_team ?? []), ...(row.def_team ?? [])])
  .filter(tid => tid > 0).map(tid => Math.floor(tid / 10000)));
append('Team', files.filter(name => /-FightTable\.Team\.[0-9]+\.data\.lua\.bin$/.test(name)
  && teamShards.has(Number(name.match(/\.Team\.([0-9]+)/)[1]))));

const fighterShards = new Set([...all.Team.values()].flatMap(row => (row.loc ?? []).map(loc => row.tid * 100 + loc))
  .map(tid => Math.floor(tid / 10000000)));
append('Fighter', files.filter(name => /-FightTable\.Fighter\.[0-9]+\.data\.lua\.bin$/.test(name)
  && fighterShards.has(Number(name.match(/\.Fighter\.([0-9]+)/)[1]))));

fs.mkdirSync(output, { recursive: true });
const outPath = path.join(output, 'WorldBossFightTable.data.json.gz');
fs.writeFileSync(outPath, zlib.gzipSync(JSON.stringify({
  generatedBy: 'tools/extract-world-boss-fights.mjs',
  sources,
  tables: Object.fromEntries(Object.entries(all).map(([family, rows]) => [family, {
    rows: [...rows.values()].sort((a, b) => a.tid - b.tid)
  }]))
})));

console.log(JSON.stringify({
  outPath,
  counts: Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.size])),
  teamShards: [...teamShards].sort((a, b) => a - b),
  fighterShards: [...fighterShards].sort((a, b) => a - b)
}));
