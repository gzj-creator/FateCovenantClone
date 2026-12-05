import { tableAsset } from '../assets.mjs';
import { readGeneratedTables } from './hero-tables.mjs';

const defaultTablePath = tableAsset('AssistantTable.data.lua.json');
let defaultCache;

function positiveInt(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) {
    throw new Error(`Invalid assistant ${label}: ${value}`);
  }
  return number;
}

function nonNegativeInt(value, fallback = 0) {
  if (value === undefined || value === null) return fallback;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) {
    throw new Error(`Invalid assistant non-negative integer: ${value}`);
  }
  return number;
}

function refName(value) {
  if (typeof value === 'string') return value;
  if (value && typeof value.reference === 'string') return value.reference;
  return '';
}

export function readAssistantTables(file = defaultTablePath) {
  if (file === defaultTablePath && defaultCache) return defaultCache;
  const generated = readGeneratedTables(file, ['Const', 'Setting', 'Func']);

  const constRow = generated.Const?.get(1);
  if (!constRow) throw new Error('AssistantTable.Const[1] is missing');
  const constCfg = Object.freeze({
    tid: 1,
    tryTime: positiveInt(constRow.try_time, 'Const.try_time'),
    maxFailCount: nonNegativeInt(constRow.max_fail_count, 3),
    failRetryMaxCount: nonNegativeInt(constRow.fail_retry_max_count, 3)
  });

  const settings = new Map();
  for (const [key, row] of generated.Setting ?? []) {
    const tid = positiveInt(row?.tid ?? key, 'Setting.tid');
    const funcList = Array.isArray(row?.func_list)
      ? row.func_list.map(id => positiveInt(id, `Setting[${tid}].func_list`))
      : [];
    settings.set(tid, Object.freeze({
      tid,
      unlockLevel: nonNegativeInt(row?.unlock_level, 0),
      unlockVipLevel: nonNegativeInt(row?.unlock_vip_level, 0),
      relationFunOpen: nonNegativeInt(row?.relation_fun_open, 0),
      orderInForm: nonNegativeInt(row?.order_in_form, 0),
      executeOrder: nonNegativeInt(row?.execute_order, 0),
      funcList: Object.freeze(funcList)
    }));
  }

  const funcs = new Map();
  for (const [key, row] of generated.Func ?? []) {
    const tid = positiveInt(row?.tid ?? key, 'Func.tid');
    funcs.set(tid, Object.freeze({
      tid,
      luaModule: refName(row?.lua_module),
      needCustomized: Boolean(row?.need_customized),
      dayCountLimit: nonNegativeInt(row?.day_count_limit, 0),
      defaultClose: Boolean(row?.default_close),
      belongSetting: nonNegativeInt(row?.belong_setting, 0),
      relationFunOpen: nonNegativeInt(row?.relation_fun_open, 0)
    }));
  }

  if (settings.size === 0 || funcs.size === 0) {
    throw new Error('AssistantTable Setting/Func rows are empty');
  }

  const tables = Object.freeze({ constCfg, settings, funcs });
  if (file === defaultTablePath) defaultCache = tables;
  return tables;
}
