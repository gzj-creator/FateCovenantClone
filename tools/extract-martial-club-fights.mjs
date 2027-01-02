import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { parseLuaJit } from './luajit-bytecode-parse.mjs';
import { readFightShard } from './read-fight-shard.mjs';
import { readMartialClubTables } from '../personal-server/config/martial-club-tables.mjs';

const directory = process.argv[2] ?? 'analysis/scratchpad/time-temple-20261108/project';
const sources = [];
function rows(family) {
  const name = fs.readdirSync(directory).find(file => file.endsWith(`-FightTable.${family}.40.data.lua.bin`));
  const bytes = fs.readFileSync(path.join(directory, name));
  sources.push({ name, sha256: createHash('sha256').update(bytes).digest('hex') });
  return readFightShard(parseLuaJit(bytes));
}

const fights = rows('Fight'), teams = rows('Team'), fighters = rows('Fighter');
const Fight = [...readMartialClubTables().clubBosses.values()].map(boss => fights.get(boss.fightId));
const Team = [...new Set(Fight.flatMap(row => row.def_team))].map(id => teams.get(id));
const Fighter = Team.flatMap(row => row.loc.map(loc => fighters.get(row.tid * 100 + loc))).filter(Boolean);
const tables = { Fight: { rows: Fight }, Team: { rows: Team }, Fighter: { rows: Fighter } };
fs.writeFileSync('personal-server/assets/tables/MartialClubFightTable.data.json.gz', gzipSync(JSON.stringify({ sources, tables })));
console.log(Fight.length, Team.length, Fighter.length);
