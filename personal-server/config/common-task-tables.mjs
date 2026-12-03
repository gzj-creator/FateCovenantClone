import { parseLuaJit } from '../protocol/lua-jit-dump.mjs';
import { readAssetBytes, tableAsset } from '../assets.mjs';
import { readGameTables } from './game-tables.mjs';

// TaskTable.data.lua only stores TaskTable.CommonTask.<type> as a file name, so the
// four group tables ship as separate LuaJIT data chunks. They follow the generated
// table idiom used by the magic-circle/lineup families: every row is a literal array
// plus a shared field-name map, so read them with a targeted reader instead of running
// Lua. Row shape: tid, type, target_count, award, award_n, effect, show_award, show_award_n.
const GROUP_FILES = new Map([
  [1201, { file: 'TaskTable.CommonTask.1201.data.lua.bin', rows: 565 }],
  [1202, { file: 'TaskTable.CommonTask.1202.data.lua.bin', rows: 179 }],
  [1602, { file: 'TaskTable.CommonTask.1602.data.lua.bin', rows: 1800 }],
  [9001, { file: 'TaskTable.CommonTask.9001.data.lua.bin', rows: 230 }]
]);

const FIELDS = ['tid', 'type', 'target_count', 'award', 'award_n', 'effect', 'show_award', 'show_award_n'];

let cached;

function cloneConstant(value) {
  if (!value || typeof value !== 'object') return value;
  if (value.type === 'table') {
    const table = {};
    if (Array.isArray(value.array)) {
      for (let index = 1; index < value.array.length; index++) {
        if (value.array[index] !== null && value.array[index] !== undefined) {
          table[index] = cloneConstant(value.array[index]);
        }
      }
    }
    if (Array.isArray(value.hash)) {
      for (const [key, entry] of value.hash) table[key] = cloneConstant(entry);
    }
    return table;
  }
  if (value.type === 'string') return value.value;
  return value;
}

function luaListOrNull(value) {
  if (!value || typeof value !== 'object') return null;
  const list = [];
  for (let index = 1; index in value; index++) list.push(value[index]);
  return list.length ? list : null;
}

function evaluateCommonTaskTable(prototype) {
  const registers = [];
  let result = null;
  for (const ins of prototype.instructions ?? []) {
    switch (ins.name) {
      case 'TNEW':
        registers[ins.a] = {};
        break;
      case 'TDUP':
        registers[ins.a] = cloneConstant(prototype.constants[ins.d]);
        break;
      case 'GGET': {
        const name = prototype.constants[ins.d]?.value;
        registers[ins.a] = name === 'setmetatable' ? '__setmetatable__' : {};
        break;
      }
      case 'MOV':
        registers[ins.a] = registers[ins.d];
        break;
      case 'KNUM':
        registers[ins.a] = prototype.numbers[ins.d];
        break;
      case 'TSETB':
        registers[ins.b][ins.c] = registers[ins.a];
        break;
      case 'TGETB':
        registers[ins.a] = registers[ins.b]?.[ins.c];
        break;
      case 'TSETS':
        registers[ins.b][prototype.constants[ins.c]?.value] = registers[ins.a];
        break;
      case 'TSETV':
        registers[ins.b][registers[ins.c]] = registers[ins.a];
        break;
      case 'CALL':
        if (registers[ins.a] === '__setmetatable__') registers[ins.a] = registers[ins.a + 2];
        break;
      case 'RET1':
        result = registers[ins.a];
        break;
      case 'FNEW':
      case 'UCLO':
        break;
      default:
        throw new Error('Common task configuration has an unsupported opcode ' + ins.name);
    }
  }
  return result;
}

function readGroupRows(bytes, type) {
  const parsed = parseLuaJit(bytes);
  const prototype = parsed.prototypes[parsed.rootPrototype];
  if (!prototype) throw new Error('Common task configuration ' + type + ' has no root prototype');

  let fieldNames = new Map();
  for (const constant of prototype.constants) {
    if (constant.type !== 'table' || !constant.hash?.length) continue;
    const names = new Map(constant.hash.map(([name, index]) => [Number(index), String(name)]));
    if (names.size > fieldNames.size) fieldNames = names;
  }
  if (fieldNames.size !== FIELDS.length) throw new Error('Common task configuration ' + type + ' has no field map');
  for (const [index, name] of fieldNames) {
    if (FIELDS[index - 1] !== name) throw new Error('Common task configuration ' + type + ' has an unexpected field ' + name);
  }

  const evaluated = evaluateCommonTaskTable(prototype);
  if (!evaluated || typeof evaluated !== 'object') {
    throw new Error('Common task configuration ' + type + ' did not return a table');
  }

  const rows = new Map();
  for (const rawRow of Object.values(evaluated)) {
    if (!rawRow || typeof rawRow !== 'object') continue;
    if (!Number.isSafeInteger(rawRow[1]) || Number(rawRow[2]) !== type) continue;
    const row = {};
    for (const [index, name] of fieldNames) row[name] = rawRow[index] ?? null;
    if (!Number.isSafeInteger(Number(row.tid)) || !Number.isSafeInteger(Number(row.target_count))) {
      throw new Error('Common task configuration ' + type + ' has an invalid row');
    }
    if (rows.has(Number(row.tid))) throw new Error('Common task configuration ' + type + ' has a duplicate row');
    rows.set(Number(row.tid), {
      tid: Number(row.tid),
      type,
      target_count: Number(row.target_count),
      award: luaListOrNull(row.award),
      award_n: luaListOrNull(row.award_n),
      effect: luaListOrNull(row.effect),
      show_award: row.show_award ?? 0,
      show_award_n: row.show_award_n ?? 0
    });
  }
  return rows;
}

// CommonTaskMgr.LoginParse walks TaskTable.CommonTaskGlobalCount after removing
// the first (linear) wire slot. The stored common-task slots start at 0 and
// follow the tid order 1/3/4/5, matching the remaining wire slots.
export function commonTaskGroupSlots(gameTables) {
  const globals = [...gameTables.CommonTaskGlobal.values()]
    .map(row => ({ tid: Number(row.tid), type: Number(row.type) }))
    .sort((left, right) => left.tid - right.tid);
  if (!globals.length) throw new Error('Common task groups are not configured');
  return new Map(globals.map((row, index) => [row.type, index]));
}

export function readCommonTaskTables() {
  if (cached) return cached;
  const groups = new Map();
  for (const [type, entry] of GROUP_FILES) {
    const rows = readGroupRows(readAssetBytes(tableAsset(entry.file)), type);
    if (rows.size !== entry.rows) throw new Error('Common task configuration ' + type + ' has ' + rows.size + ' rows, expected ' + entry.rows);
    const first = type * 10000 + 1;
    for (const tid of rows.keys()) {
      if (tid < first || tid >= first + entry.rows) throw new Error('Common task configuration ' + type + ' has an out-of-range tid ' + tid);
    }
    groups.set(type, rows);
  }
  const gameTables = readGameTables();
  const slots = commonTaskGroupSlots(gameTables);
  for (const type of groups.keys()) {
    if (!slots.has(type)) throw new Error('Common task group ' + type + ' is not registered in CommonTaskGlobal');
  }
  cached = { groups, slots, types: gameTables.TaskType };
  return cached;
}
