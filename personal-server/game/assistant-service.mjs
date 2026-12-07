import { rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { GameError } from './hero-progression.mjs';
import { gameDayIndex } from './time.mjs';

export const ASSISTANT_MODULE_ID = 151;
export const ASSISTANT_COMMANDS = Object.freeze({
  SET_FUNC: 88901,
  DO_COMMAND: 88902,
  START_TRY: 88903
});

const fail = (code, message) => { throw new GameError(code, message); };

function positiveInt(value, message) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) fail(1, message);
  return number;
}

function nonNegativeInt(value, fallback = 0) {
  if (value === undefined || value === null) return fallback;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) return fallback;
  return number;
}

function toBuffer(value) {
  if (value === undefined || value === null) return Buffer.alloc(0);
  if (Buffer.isBuffer(value)) return Buffer.from(value);
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === 'string') return Buffer.from(value, 'base64');
  fail(1, 'Assistant extra setting bytes are invalid');
}

function modulePayloadBytes(module) {
  if (!module) return Buffer.alloc(0);
  if (Array.isArray(module.value)) {
    if (module.value.length === 0) return Buffer.alloc(0);
    if (module.value.length !== 1) fail(5, 'Assistant login module has an unexpected number of slots');
    return rawBinary(module.value[0]);
  }
  return rawBinary(module);
}

function assertEmptyArg(value) {
  if (value === undefined || value === null || value === '') return;
  if (Buffer.isBuffer(value) && value.length === 0) return;
  if (Array.isArray(value) && value.length === 0) return;
  if (typeof value === 'object' && value.type === 'atom' && (value.value === 'undefined' || value.value === 'nil')) return;
  fail(1, 'Unexpected argument for req_assistant_start_try');
}

function normalizeCountData(raw) {
  return {
    flush_time: nonNegativeInt(raw?.flush_time, 0),
    count: nonNegativeInt(raw?.count, 0)
  };
}

function normalizeFuncRow(row) {
  const tid = Number(row?.tid ?? 0);
  if (!Number.isSafeInteger(tid) || tid <= 0) return null;
  return {
    tid,
    is_off: Boolean(row?.is_off),
    count_data: normalizeCountData(row?.count_data),
    setting_extra: toBuffer(row?.setting_extra)
  };
}

function toPbFunc(row) {
  return {
    tid: row.tid,
    is_off: Boolean(row.is_off),
    count_data: {
      flush_time: nonNegativeInt(row.count_data?.flush_time, 0),
      count: nonNegativeInt(row.count_data?.count, 0)
    },
    setting_extra: Buffer.from(row.setting_extra ?? Buffer.alloc(0))
  };
}

export function createAssistantService({ store, codec, tables, customHandlers = {}, now = Date.now, logger = () => {} }) {
  const log = event => { try { logger(event); } catch {} };

  function readState(modules) {
    const bytes = modulePayloadBytes(modules.get(ASSISTANT_MODULE_ID));
    if (!bytes.length) return { funcs: new Map(), openTime: 0 };
    let decoded;
    try { decoded = codec.unpack('pb_assistant_data', bytes); }
    catch { fail(5, 'Assistant login module payload is corrupted'); }
    const funcs = new Map();
    for (const row of decoded.func_list ?? []) {
      const normalized = normalizeFuncRow(row);
      if (normalized) funcs.set(normalized.tid, normalized);
    }
    const openTime = nonNegativeInt(decoded.open_time, 0);
    return { funcs, openTime };
  }

  function writeState(model, modules, state) {
    const funcList = [...state.funcs.values()]
      .sort((a, b) => a.tid - b.tid)
      .map(toPbFunc);
    const bytes = codec.pack('pb_assistant_data', {
      func_list: funcList,
      open_time: String(state.openTime)
    });
    modules.set(ASSISTANT_MODULE_ID, { value: [serializedBinary(bytes)], improper: false });
    model.state.modules.value = [...modules];
    return funcList;
  }

  function setFunc(bytes) {
    let request;
    try { request = codec.unpack('pb_assistant_setting_req', bytes ?? Buffer.alloc(0)); }
    catch { fail(1, 'Invalid pb_assistant_setting_req payload'); }
    const settingList = Array.isArray(request.setting_list) ? request.setting_list : [];
    const updates = [];
    const seen = new Set();
    for (const item of settingList) {
      const tid = positiveInt(item?.tid, 'Assistant func tid is invalid');
      if (!tables.funcs.has(tid)) fail(1, `Unknown assistant func tid: ${tid}`);
      if (seen.has(tid)) fail(1, `Duplicate assistant func tid in setting_list: ${tid}`);
      seen.add(tid);
      updates.push({
        tid,
        is_off: Boolean(item?.is_off),
        setting_extra: toBuffer(item?.setting_extra)
      });
    }

    const result = store.transaction(model => {
      const modules = new Map(model.state.modules.value);
      const state = readState(modules);
      for (const update of updates) {
        const existing = state.funcs.get(update.tid);
        state.funcs.set(update.tid, {
          tid: update.tid,
          is_off: update.is_off,
          count_data: existing ? normalizeCountData(existing.count_data) : { flush_time: 0, count: 0 },
          setting_extra: update.setting_extra
        });
      }
      const funcList = writeState(model, modules, state);
      const value = { func_list: funcList };
      return {
        value,
        data: codec.pack('pb_assistant_setting_back', value),
        updatedTids: updates.map(u => u.tid)
      };
    });

    log({ event: 'assistant_set_func_committed', updatedTids: result.updatedTids, totalFuncs: result.value.func_list.length });
    return result;
  }

  function startTry(arg) {
    assertEmptyArg(arg);
    const nowSec = Math.floor(Number(now()) / 1000);
    const result = store.transaction(model => {
      const modules = new Map(model.state.modules.value);
      const state = readState(modules);
      if (state.openTime > 0) {
        fail(1, 'Assistant trial has already been activated');
      }
      state.openTime = nowSec;
      writeState(model, modules, state);
      return { value: nowSec, openTime: nowSec };
    });

    log({ event: 'assistant_start_try_committed', openTime: result.openTime, tryTime: tables.constCfg.tryTime });
    return result;
  }

  function doCommand(bytes) {
    let request;
    try { request = codec.unpack('pb_assistant_execute_req', bytes ?? Buffer.alloc(0)); }
    catch { fail(1, 'Invalid pb_assistant_execute_req payload'); }
    const tid = positiveInt(request.tid, 'Assistant execute tid is invalid');
    const funcCfg = tables.funcs.get(tid);
    if (!funcCfg) fail(1, `Unknown assistant func tid: ${tid}`);

    const customHandler = customHandlers?.[tid] ?? null;
    if (funcCfg.needCustomized && !customHandler) {
      log({ event: 'assistant_do_command_unsupported_custom', tid, luaModule: funcCfg.luaModule });
      fail(5, `Assistant customized module ${tid} (${funcCfg.luaModule || 'unknown'}) is not implemented on the local server`);
    }

    const nowSec = Math.floor(Number(now()) / 1000);
    const currentDay = gameDayIndex(nowSec);
    let funcToClient = Buffer.alloc(0);
    if (customHandler) {
      funcToClient = customHandler({ tid, request, funcCfg, nowSec }) ?? Buffer.alloc(0);
    }
    const result = store.transaction(model => {
      const modules = new Map(model.state.modules.value);
      const state = readState(modules);
      const existing = state.funcs.get(tid) ?? {
        tid,
        is_off: funcCfg.defaultClose,
        count_data: { flush_time: 0, count: 0 },
        setting_extra: Buffer.alloc(0)
      };
      const lastTime = nonNegativeInt(existing.count_data?.flush_time, 0);
      const prevCount = lastTime > 0 && gameDayIndex(lastTime) === currentDay
        ? nonNegativeInt(existing.count_data?.count, 0)
        : 0;
      if (funcCfg.dayCountLimit > 0 && prevCount >= funcCfg.dayCountLimit) {
        fail(307, `Assistant func ${tid} daily execution limit (${funcCfg.dayCountLimit}) reached`);
      }
      const nextCountData = { flush_time: nowSec, count: prevCount + 1 };
      state.funcs.set(tid, { ...existing, count_data: nextCountData });
      writeState(model, modules, state);
      const value = {
        count_data: nextCountData,
        func_to_client: funcToClient
      };
      return {
        value,
        data: codec.pack('pb_assistant_execute_back', value),
        tid,
        count: nextCountData.count
      };
    });

    log({ event: 'assistant_do_command_committed', tid: result.tid, count: result.count });
    return result;
  }

  const supportedTypes = new Set(Object.values(ASSISTANT_COMMANDS));

  return {
    moduleId: ASSISTANT_MODULE_ID,
    commands: ASSISTANT_COMMANDS,
    supports: type => supportedTypes.has(Number(type)),
    isProtobufRequest: type => Number(type) === ASSISTANT_COMMANDS.SET_FUNC || Number(type) === ASSISTANT_COMMANDS.DO_COMMAND,
    isEtfRequest: type => Number(type) === ASSISTANT_COMMANDS.START_TRY,
    setFunc,
    doCommand,
    startTry
  };
}
