import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonAsset, serverRootPath, tableAsset } from '../assets.mjs';

const defaultPath = tableAsset('HeroTable.data.lua.json');
const defaultFantasyEquipPath = tableAsset('FantasyEquipTable.data.json');
const defaultLeaderEquipPath = tableAsset('LeaderEquipTable.data.lua.json');
let defaultCache;
let defaultFantasyEquipCache;
let defaultLeaderEquipCache;
let mutantSkillCache;

// Interpret generated, straight-line table constructors without executing Lua.
export function readHeroTables(file = defaultPath) {
  const names = [
    'Hero', 'UpLevel', 'UpStage', 'UpStarCost', 'UpStarStone', 'Star',
    'DevelopConst', 'AbilityLevel', 'UpStageTalent', 'Ability', 'Profession', 'Rare', 'Diff', 'Npc', 'Npc_Ability', 'Draw', 'DrawConst',
    'DrawNumLimit', 'Guaranteed', 'Quality', 'DrawAchievementAward',
    'DrawExchangeHero',
    'DrawAchievementLib', 'NormalDrawExchangeLineup', 'HandbookConstant',
    'TeamSuggest', 'TeamSuggestAward', 'TeamSuggestType', 'TeamSuggestTeamType',
    // TeamGenreMgr stores each current cycle and its claimed-award bitmap in
    // HeroDataMgr login slot 8. The current rules use TeamGenreCycle/Award;
    // retain the pre-split tables so local servers created from older clients
    // still receive valid rows.
    'TeamGenre', 'TeamGenreType', 'TeamGenreCycle', 'TeamGenreAward',
    'TeamGenreCycleOld', 'TeamGenreAwardOld', 'TeamGenreConst', 'TeamGenreShow',
    'StrategyTeamGenre',
    // Hero favour/"training" (HeroFavorMgr): the login module stores the
    // player's accumulated favour while these tables own gift values, level
    // thresholds, rewards, break caps and playground eligibility.
    'AllFavourLevel', 'FavourConst', 'FavourGift', 'FavourBreak',
    'FavourLevel', 'PlaygroundUnlock', 'PlaygroundAward',
    // Hero visit (HeroFavorMgr roleVisitData / HeroCmd 647): VisitConst owns
    // the daily count, VisitUnlock gates heroes and Visit owns the chip reward.
    'VisitConst', 'Visit', 'VisitUnlock',
    // Hero reforge (HeroCmd 663/664/665): Reforge owns per-hero availability and
    // skill milestones, ReforgeAttr the weighted attribute pool and
    // ReforgeConst the base cost/lock ratios/attribute count.
    'Reforge', 'ReforgeAttr', 'ReforgeConst',
    // Hero mastery ("专精"): Mastery maps a hero tid to its mastery group,
    // MasteryGroup indexes the level/break rows, MasteryLevel/MasteryBreak own
    // the costs and attribute grants, and MasteryConst holds the unlock star.
    'Mastery', 'MasteryGroup', 'MasteryLevel', 'MasteryBreak', 'MasteryConst', 'MasteryMat'
  ];
  if (file === defaultPath) return defaultCache ??= readGeneratedTables(file, names);
  return readGeneratedTables(file, names);
}

export function readFantasyEquipTables(file = defaultFantasyEquipPath) {
  if (file === defaultFantasyEquipPath && defaultFantasyEquipCache) return defaultFantasyEquipCache;
  const tables = readGeneratedTables(file, ['DrawNormal', 'DrawNormalWish', 'DrawUnlock', 'FantasyEquip']);
  if (file === defaultFantasyEquipPath) defaultFantasyEquipCache = tables;
  return tables;
}

export function readHeroMutantSkills() {
  return mutantSkillCache ??= readGeneratedTables(tableAsset('HeroMutantSkills.data.json'), ['HeroMutant']).HeroMutant;
}

export function readLeaderEquipTables(file = defaultLeaderEquipPath) {
  if (file === defaultLeaderEquipPath && defaultLeaderEquipCache) return defaultLeaderEquipCache;
  const tables = readGeneratedTables(file, ['LeaderEquip', 'Grade', 'Type', 'Level', 'StarAttr', 'Intensify', 'Star', 'DismissConst']);
  if (file === defaultLeaderEquipPath) defaultLeaderEquipCache = tables;
  return tables;
}

const packagedAssetsPrefix = path.join(serverRootPath, 'assets') + path.sep;
const MAX_RAW_DUMP_CACHE = 3;
const rawDumpLru = new Map();
let rawDumpFlushScheduled = false;
const generatedSubtableCache = new Map();
const prototypeConstructorsCache = new WeakMap();

function scheduleRawDumpFlush() {
  if (rawDumpFlushScheduled) return;
  rawDumpFlushScheduled = true;
  setImmediate(() => {
    rawDumpFlushScheduled = false;
    rawDumpLru.clear();
  }).unref?.();
}

function readCachedRawDump(requestedPath, file) {
  if (rawDumpLru.has(requestedPath)) {
    const hit = rawDumpLru.get(requestedPath);
    rawDumpLru.delete(requestedPath);
    rawDumpLru.set(requestedPath, hit);
    return hit;
  }
  const parsed = readJsonAsset(file);
  rawDumpLru.set(requestedPath, parsed);
  if (rawDumpLru.size > MAX_RAW_DUMP_CACHE) {
    const oldest = rawDumpLru.keys().next().value;
    rawDumpLru.delete(oldest);
  }
  scheduleRawDumpFlush();
  return parsed;
}

export function readGeneratedTables(file, names) {
  const requestedPath = file instanceof URL ? fileURLToPath(file) : path.resolve(String(file));
  if (!process.env.FC_ASSET_ROOT && requestedPath.startsWith(packagedAssetsPrefix)) {
    const canonicalKey = requestedPath.endsWith('.gz') ? requestedPath.slice(0, -3) : requestedPath;
    let byName = generatedSubtableCache.get(canonicalKey);
    if (!byName) {
      byName = new Map();
      generatedSubtableCache.set(canonicalKey, byName);
    }
    const missing = [];
    for (const name of names) {
      if (!byName.has(name)) missing.push(name);
    }
    if (missing.length) {
      const parsed = readCachedRawDump(canonicalKey, file);
      const decoded = readGeneratedDump(parsed, missing);
      for (const name of missing) byName.set(name, decoded[name]);
    }
    const result = {};
    for (const name of names) result[name] = byName.get(name);
    return result;
  }
  const parsed = readJsonAsset(file);
  return readGeneratedDump(parsed, names);
}

// Some extracted table families only ship as LuaJIT bytecode. Keep the
// interpreter reusable so callers can parse a dump in memory instead of
// requiring a generated JSON copy beside it.
export function readGeneratedDump(parsed, names) {
  // Row-level dumps written by tools/extract-lua-table-rows.mjs hold decoded
  // rows instead of Lua prototypes. Serve them through the same map shape so
  // one table file works for readers built around either dump format.
  if (parsed && !parsed.prototypes && parsed.tables && typeof parsed.tables === 'object') {
    const tables = {};
    for (const name of names) {
      const source = parsed.tables[name];
      const rows = Array.isArray(source) ? source : source?.rows;
      if (!Array.isArray(rows)) throw new Error('Missing generated configuration: ' + name);
      const fields = Array.isArray(source?.fields) ? source.fields : null;
      const map = new Map();
      for (let index = 0; index < rows.length; index++) {
        const row = rows[index];
        let value = row;
        if (fields && Array.isArray(row)) {
          value = {};
          for (let pos = 0; pos < fields.length; pos++) value[fields[pos]] = row[pos];
        }
        map.set(Number(value?.tid ?? index + 1), value);
      }
      tables[name] = map;
    }
    return tables;
  }
  const root = parsed.prototypes[parsed.rootPrototype];
  let constructors = prototypeConstructorsCache.get(root);
  if (!constructors) {
    constructors = new Map();
    for (let n = 0; n < root.instructions.length - 1; n++) {
      const i = root.instructions[n], next = root.instructions[n + 1];
      if (i.name === 'KSTR' && next.name === 'FNEW') constructors.set(root.constants[i.d].value, root.constants[next.d].prototype);
    }
    prototypeConstructorsCache.set(root, constructors);
  }
  const literal = c => {
    const map = new Map();
    const arr = c.array;
    for (let idx = 0; idx < arr.length; idx++) {
      const v = arr[idx];
      if (v !== null) map.set(idx, v);
    }
    const hash = c.hash;
    for (let idx = 0; idx < hash.length; idx++) {
      const pair = hash[idx];
      if (pair[1] !== null) map.set(pair[0], pair[1]);
    }
    return map;
  };
  const convert = value => {
    if (!(value instanceof Map)) return value;
    if (value.fieldIndices) {
      const obj = {};
      for (const [field, index] of value.fieldIndices) obj[field] = convert(value.get(index));
      return obj;
    }
    let allNonNegInt = true;
    let maxIntKey = 0;
    let positiveCount = 0;
    for (const k of value.keys()) {
      if (!Number.isInteger(k) || k < 0) {
        allNonNegInt = false;
        break;
      }
      if (k > 0) {
        positiveCount++;
        if (k > maxIntKey) maxIntKey = k;
      }
    }
    if (allNonNegInt) {
      if (positiveCount === 0) return [];
      if (maxIntKey === positiveCount) {
        const out = new Array(positiveCount);
        for (let k = 1; k <= positiveCount; k++) out[k - 1] = convert(value.get(k));
        return out;
      }
      const pairs = [];
      for (const [k, v] of value) {
        if (k > 0) pairs.push([k, v]);
      }
      pairs.sort((a, b) => a[0] - b[0]);
      const out = new Array(pairs.length);
      for (let idx = 0; idx < pairs.length; idx++) out[idx] = convert(pairs[idx][1]);
      return out;
    }
    const obj = {};
    for (const [k, v] of value) obj[k] = convert(v);
    return obj;
  };
  const tables = {};
  for (const name of names) {
    const p = name === '$root' ? root : parsed.prototypes[constructors.get(name)];
    if (!p) throw new Error('Missing generated configuration: ' + name);
    const r = [];
    let result;
    for (const i of p.instructions) {
      const { a, b, c, d } = i;
      switch (i.name) {
        case 'TDUP': r[a] = literal(p.constants[d]); break;
        case 'TNEW': r[a] = new Map(); break;
        case 'GGET': {
          const global = p.constants[d].value;
          if (global === 'setmetatable') r[a] = (row, meta) => { row.fieldIndices = meta.fieldIndices; return row; };
          else if (global === 'rawget') r[a] = 'rawget';
          else if (global === 'TableEmpty') r[a] = new Map();
          else r[a] = { reference: global };
          break;
        }
      // Draw/lottery activity tables read a few engine values through upvalues.
      // Those values never carry server rules, so keep them as inert references,
      // matching the GGET fallback above.
        case 'UGET': r[a] = { reference: 'upvalue' + d }; break;
        case 'FNEW': r[a] = { fieldIndices: r[0] }; break;
        case 'TSETS':
          if (p.constants[c].value !== '__index') throw new Error('Unsupported configuration member');
          r[b].fieldIndices = r[a].fieldIndices; break;
        case 'TSETB': r[b].set(c, r[a]); break;
        case 'TSETV': r[b].set(r[c], r[a]); break;
        case 'TSETM': {
          // LuaJIT uses TSETM to append the result range from the preceding
          // call to the table in A-1. Generated table files mostly use it for
          // engine values such as Vector3 that are irrelevant to server rules;
          // retain any ordinary array result and leave external references as
          // unsupported values instead of rejecting the whole table family.
          const target = r[a - 1];
          const source = r[a];
          if (!(target instanceof Map)) throw new Error('Invalid TSETM destination');
          const values = source instanceof Map
            ? [...source].filter(([key]) => Number.isInteger(key) && key > 0).sort(([left], [right]) => left - right).map(([, value]) => value)
            : Array.isArray(source) ? source : [];
          const start = Number(d) > 0 ? Number(d) : 1;
          for (let offset = 0; offset < values.length; offset++) target.set(start + offset, values[offset]);
          break;
        }
        case 'TGETB': r[a] = r[b].get(c); break;
        case 'TGETS': r[a] = r[b] instanceof Map ? r[b].get(p.constants[c].value) : { reference: String(r[b]?.reference ?? '') + '.' + p.constants[c].value }; break;
        case 'TGETV': r[a] = r[b] instanceof Map ? r[b].get(r[c]) : { reference: String(r[b]?.reference ?? '') + '.' + String(r[c]) }; break;
        case 'MOV': r[a] = r[d]; break;
        case 'KSHORT': r[a] = d >= 32768 ? d - 65536 : d; break;
        case 'KNUM': r[a] = p.numbers[d]; break;
        case 'KPRI': r[a] = [null, false, true][d]; break;
        case 'KSTR': r[a] = p.constants[d].value; break;
        case 'CALL':
          if (typeof r[a] === 'function' && b === 2 && c === 3) r[a] = r[a](r[a + 2], r[a + 3]);
          // Generated table files also wrap rows in lazy-registration helpers. The wrapper only
          // stores the row prototype for later table construction, so nothing is needed here.
          else r[a] = undefined;
          break;
        case 'UCLO': break;
        case 'RET1': result = r[a]; break;
        default: throw new Error('Unsupported configuration instruction: ' + i.name);
      }
    }
    const tableMap = new Map();
    const fallbackFields = r[0];
    for (const [key, value] of result) {
      if (value instanceof Map && !value.fieldIndices) {
        const obj = {};
        for (const [field, index] of fallbackFields) obj[field] = convert(value.get(index));
        tableMap.set(key, obj);
      } else {
        tableMap.set(key, convert(value));
      }
    }
    tables[name] = tableMap;
  }
  return tables;
}
