#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { parseLuaJit } from './luajit-bytecode-parse.mjs';

const COMPARATORS = new Map([
  [3, { name: 'EGreaterThan', operator: '>=' }],
  [4, { name: 'EGreaterThan', operator: '>=' }],
  [5, { name: 'Equals', operator: '==' }],
  [7, { name: 'GreaterThan', operator: '>' }],
  [8, { name: 'ELessThan', operator: '<=' }],
  [9, { name: 'LessThan', operator: '<' }],
  [16, { name: 'NotEquals', operator: '!=' }]
]);

const CONDITION_BY_GETTER = new Map([
  ['GetRoleLv', { type: 'role_level', arg: 'level' }],
  ['GetPassedSection', { type: 'mission', arg: 'missionId' }],
  ['GetCreateRoleDays', { type: 'create_day', arg: 'day' }],
  ['GetServerOpenDay', { type: 'server_day', arg: 'day' }],
  ['GetServerOpenTime', { type: 'server_open_time', arg: 'openTime' }]
]);

// 955132601007 is shared by 44 FunOpen rows. The assertion itself is proven,
// but only 1514's commercial mapping has an execution decision in R1. Binding
// it to every row would enable unrelated features whose sys_switch source is
// still absent, so keep those rows fail-closed until each rule is reviewed.
const CONDITION_BINDINGS = new Map([
  [1017, new Set([955132601017])],
  [1022, new Set([955132601022])],
  [1224, new Set([955132601224])],
  [1413, new Set([955132601007])],
  [1514, new Set([955132601007])],
  [1573, new Set([955132601007])]
]);

// These assertion bodies have had their short-circuit truth tables checked
// instruction by instruction. Other visually similar bodies remain closed until
// their branch targets and negative cases are reviewed independently.
const COMPOUND_CONDITION_BINDINGS = new Set([
  955132601006,
  955132601030,
  955132601105,
  955132601155
]);

// KNUM thresholds were listed as unsupported by the first extractor even when
// the comparator and getter were fully recovered. Bind only the scripts whose
// complete input/output cases are reviewed rather than silently promoting all
// 41 KNUM-shaped assertions.
const NUMBER_THRESHOLD_BINDINGS = new Set([
  955132601006,
  955132601017,
  955132601030,
  955132601105,
  955132601155,
  955132601224
]);

// Show rows whose client display branches and primary assertion script have
// been verified instruction-by-instruction to represent the exact same rule.
const REVIEWED_SHOW_FUN_IDS = new Set([
  1105
]);

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex').toUpperCase();
}

function readMaybeGzip(file) {
  const buffer = fs.readFileSync(file);
  return buffer[0] === 0x1f && buffer[1] === 0x8b ? zlib.gunzipSync(buffer) : buffer;
}

function adjacentChild(rootConstants, name) {
  for (let index = 0; index + 1 < rootConstants.length; index += 1) {
    const key = rootConstants[index];
    const value = rootConstants[index + 1];
    if (key?.type === 'string' && key.value === name && value?.type === 'child') return value.prototype;
  }
  return null;
}

export function extractDynamicArgGetters(methodTable) {
  const root = methodTable.prototypes[methodTable.rootPrototype];
  const prototype = adjacentChild(root.constants, 'DynamicArgs');
  if (prototype == null) throw new Error('MethodTable.DynamicArgs prototype is missing');
  const instructions = methodTable.prototypes[prototype].instructions;
  const constants = methodTable.prototypes[prototype].constants;
  const getters = new Map();
  for (let index = 0; index < instructions.length; index += 1) {
    const metadata = instructions[index];
    const table = constants[metadata.c];
    if (metadata.name !== 'TDUP' || table?.type !== 'table' || table.array?.length !== 2 || table.array[0] !== null) continue;
    const key = Number(table.array[1]);
    if (!Number.isSafeInteger(key) || key <= 0) continue;
    for (let lookahead = index + 1; lookahead < Math.min(instructions.length, index + 20); lookahead += 1) {
      const instruction = instructions[lookahead];
      if (instruction.name !== 'TGETS') continue;
      const getter = constants[instruction.c]?.type === 'string' ? constants[instruction.c].value : null;
      if (getter?.startsWith('Get')) {
        if (!getters.has(key)) getters.set(key, getter);
        break;
      }
    }
    // ServerInfo.OpenTime is a two-part field access rather than a method call:
    // DynamicArgs 356 is encoded beside TDUP key 6 but its getter is the
    // following GGET ServerInfo / KSTR OpenTime / TGETV sequence.
    const synthetic = constants[metadata.d];
    const syntheticKey = Number(synthetic?.type === 'table' ? synthetic.array?.[1] : null);
    const relation = instructions[index + 1], field = instructions[index + 2], access = instructions[index + 3];
    const relationName = constants[relation?.d]?.value ?? constants[relation?.c]?.value;
    if (Number.isSafeInteger(syntheticKey) && syntheticKey > 0
      && relation?.name === 'GGET' && relationName === 'ServerInfo'
      && field?.name === 'KSTR' && constants[field.d]?.value === 'OpenTime'
      && access?.name === 'TGETV') {
      if (!getters.has(syntheticKey)) getters.set(syntheticKey, 'GetServerOpenTime');
    }
  }
  return getters;
}

export function indexMethodScripts(methodScript) {
  const root = methodScript.prototypes[methodScript.rootPrototype];
  const scripts = new Map();
  for (let numberIndex = 0; numberIndex + 1 < root.numbers.length; numberIndex += 2) {
    const functionInstruction = root.instructions[6 + numberIndex * 3];
    const parameterInstruction = root.instructions[9 + numberIndex * 3];
    if (functionInstruction?.name !== 'FNEW' || !['TDUP', 'TNEW'].includes(parameterInstruction?.name)) continue;
    const child = root.constants[functionInstruction.d];
    const parameters = parameterInstruction.name === 'TNEW'
      ? { type: 'table', array: [null] }
      : root.constants[parameterInstruction.d];
    if (parameterInstruction.name === 'TNEW' && parameterInstruction.d !== 0) continue;
    if (child?.type !== 'child' || parameters?.type !== 'table') continue;
    const scriptId = Math.floor(root.numbers[numberIndex] / 2);
    if (!Number.isSafeInteger(scriptId)) continue;
    scripts.set(scriptId, {
      prototype: child.prototype,
      dynamicArgs: parameters.array.slice(1).filter(Number.isSafeInteger)
    });
  }
  return scripts;
}

function instructionNumber(prototype, instruction) {
  if (instruction.name === 'KSHORT') return (instruction.d << 16) >> 16;
  if (instruction.name === 'KNUM') return prototype.numbers[instruction.d];
  return null;
}

function comparisonAt(prototype, start, allowNumberThreshold = false) {
  const instructions = prototype.instructions;
  if (start + 9 > instructions.length) return null;
  const expected = [
    ['UGET', 1], ['KSHORT', 3], ['CALL', 1], ['UGET', 3], ['MOV', 5],
    ['KSHORT', 6], ['CALL', 3], ['KSHORT', 4], ['CALLT', 1]
  ];
  for (let index = 0; index < expected.length; index += 1) {
    const instruction = instructions[start + index];
    const nameMatches = index === 7
      ? instruction.name === 'KSHORT' || (allowNumberThreshold && instruction.name === 'KNUM')
      : index === 8
        ? instruction.name === 'CALLT' || instruction.name === 'CALL'
        : instruction.name === expected[index][0];
    if (!nameMatches || instruction.a !== expected[index][1]) return null;
  }
  const call = instructions[start + 2], argument = instructions[start + 4];
  const getterCall = instructions[start + 6], thresholdInstruction = instructions[start + 7];
  const comparisonCall = instructions[start + 8];
  const comparisonCallValid = (comparisonCall.name === 'CALLT' && comparisonCall.c === 3 && comparisonCall.d === 3)
    || (comparisonCall.name === 'CALL' && comparisonCall.c === 3 && comparisonCall.d === 515);
  if (call.c !== 2 || call.d !== 514 || argument.c !== 0
    || getterCall.c !== 3 || getterCall.d !== 515
    || !comparisonCallValid) return null;
  const methodId = instructionNumber(prototype, instructions[start + 1]);
  const dynamicArg = instructionNumber(prototype, instructions[start + 5]);
  const threshold = instructionNumber(prototype, thresholdInstruction);
  if (!Number.isSafeInteger(methodId) || !Number.isSafeInteger(dynamicArg) || !Number.isFinite(threshold)) return null;
  return { methodId, dynamicArg, threshold };
}

function conditionForComparison(comparison, dynamicArgGetters) {
  const comparator = COMPARATORS.get(comparison.methodId);
  if (!comparator) return { reason: `unknown_comparator_${comparison.methodId}` };
  const getter = dynamicArgGetters.get(comparison.dynamicArg);
  const condition = getter ? CONDITION_BY_GETTER.get(getter) : null;
  if (!condition) return { reason: getter ? `unmapped_dynamic_arg_${getter}` : `unknown_dynamic_arg_${comparison.dynamicArg}` };
  return {
    getter,
    comparator,
    condition: {
      type: condition.type,
      operator: comparator.operator,
      args: { [condition.arg]: comparison.threshold }
    }
  };
}

function compoundExpression(prototype, scriptId, dynamicArgGetters) {
  if (!COMPOUND_CONDITION_BINDINGS.has(scriptId)) return null;
  const instructions = prototype.instructions;
  const connector = (index, opcode) => instructions[index]?.name === opcode
    && instructions[index + 1]?.name === 'JMP';

  // The current client returns the final comparison directly in this 43-op
  // function. Each short-circuit jump must land on its proven branch target.
  const jumps = [10, 21, 32].map(index =>
    instructions[index]?.name === 'JMP' ? index + 1 + instructions[index].d - 32768 : null);
  if (scriptId === 955132601030) return instructions.length === 43
    && connector(9, 'ISF') && connector(20, 'IST') && connector(31, 'ISF')
    && instructions[42].name === 'RET1' && instructions[42].a === 1
    && jumps[0] === 22 && jumps[1] === 42 && jumps[2] === 42
    ? { shape: 'any_all', starts: [0, 11, 22, 33] } : null;

  // The reviewed two-expression form is `a AND b`.
  if (instructions.length === 21 && connector(9, 'ISF')) {
    return { shape: 'all', starts: [0, 11] };
  }
  // The reviewed four-expression form is `(a AND b) OR (c AND d)`.
  if (instructions.length === 43 && connector(9, 'ISF') && connector(20, 'IST') && connector(31, 'ISF')) {
    return { shape: 'any_all', starts: [0, 11, 22, 33], split: 2 };
  }
  // 955132601105 (TID_RED_CLIFF / 勇闯名人堂): 54-op `(a AND b AND c) OR (d AND e)`
  // where old servers (openTime <= 1763326799) require serverDay >= 2 && level >= 34
  // and new servers (openTime >= 1763326800) require serverDay >= 4.
  if (scriptId === 955132601105) {
    const jumps54 = [10, 21, 32, 43].map(index =>
      instructions[index]?.name === 'JMP' ? index + 1 + instructions[index].d - 32768 : null);
    return instructions.length === 54
      && connector(9, 'ISF') && connector(20, 'ISF') && connector(31, 'IST') && connector(42, 'ISF')
      && instructions[53].name === 'RET1' && instructions[53].a === 1
      && jumps54[0] === 33 && jumps54[1] === 33 && jumps54[2] === 53 && jumps54[3] === 53
      ? { shape: 'any_all', starts: [0, 11, 22, 33, 44], split: 3 } : null;
  }
  return null;
}

export function classifyAssertion(scriptId, scripts, methodScript, dynamicArgGetters) {
  const script = scripts.get(scriptId);
  if (!script) return { status: 'evidence_gap', reason: 'script_mapping_missing' };
  const prototype = methodScript.prototypes[script.prototype];
  const result = {
    scriptId,
    prototype: script.prototype,
    dynamicArgs: script.dynamicArgs,
    opcodes: prototype.instructions.map(instruction => instruction.name)
  };
  const compound = compoundExpression(prototype, scriptId, dynamicArgGetters);
  if (compound) {
    const allowNumberThreshold = NUMBER_THRESHOLD_BINDINGS.has(scriptId);
    const comparisons = compound.starts.map(start => comparisonAt(prototype, start, allowNumberThreshold));
    if (comparisons.some(value => value === null)) {
      return { ...result, status: 'evidence_gap', reason: 'compound_expression_malformed' };
    }
    const leaves = comparisons.map(value => conditionForComparison(value, dynamicArgGetters));
    const invalid = leaves.find(value => !value.condition);
    if (invalid) return { ...result, status: 'evidence_gap', reason: invalid.reason };
    const split = compound.split ?? 2;
    const groups = compound.shape === 'all'
      ? [{ type: 'all', conditions: leaves.map(value => value.condition) }]
      : [
          { type: 'all', conditions: leaves.slice(0, split).map(value => value.condition) },
          { type: 'all', conditions: leaves.slice(split).map(value => value.condition) }
        ];
    return {
      ...result,
      status: 'ready',
      condition: groups.length === 1 ? groups[0] : { type: 'any', conditions: groups },
      comparisons: comparisons.map((value, index) => ({
        methodId: value.methodId,
        comparator: leaves[index].comparator.name,
        dynamicArg: value.dynamicArg,
        getter: leaves[index].getter,
        threshold: value.threshold
      }))
    };
  }
  if (prototype.instructions.length !== 9) {
    return { ...result, status: 'evidence_gap', reason: 'expression_not_supported' };
  }
  const comparison = comparisonAt(prototype, 0, NUMBER_THRESHOLD_BINDINGS.has(scriptId));
  if (!comparison) return { ...result, status: 'evidence_gap', reason: 'expression_not_supported' };
  const leaf = conditionForComparison(comparison, dynamicArgGetters);
  if (!leaf.condition) return { ...result, status: 'evidence_gap', reason: leaf.reason };
  return {
    ...result,
    status: 'ready',
    condition: leaf.condition,
    comparison: {
      methodId: comparison.methodId,
      comparator: leaf.comparator.name,
      dynamicArg: comparison.dynamicArg,
      getter: leaf.getter,
      threshold: comparison.threshold
    }
  };
}

function missingAssertion(scriptId) {
  return { scriptId, status: 'evidence_gap', reason: 'script_mapping_missing' };
}

export function generateFunOpenRules({ funOpenFile, funOpenRawFile, methodScriptFile, methodTableFile }) {
  const funOpenBuffer = readMaybeGzip(funOpenFile);
  const methodScriptBuffer = readMaybeGzip(methodScriptFile);
  const methodTableBuffer = readMaybeGzip(methodTableFile);
  const funOpen = JSON.parse(funOpenBuffer.toString('utf8'));
  const methodScript = parseLuaJit(methodScriptBuffer);
  const methodTable = JSON.parse(methodTableBuffer.toString('utf8'));
  const rows = funOpen.tables?.FunOpen?.rows;
  const targets = funOpen.tables?.Target?.rows;
  const showRows = funOpen.tables?.Show?.rows;
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('FunOpenTable.FunOpen has no rows');
  if (!Array.isArray(targets) || targets.length === 0) throw new Error('FunOpenTable.Target has no rows');

  const scripts = indexMethodScripts(methodScript);
  const dynamicArgGetters = extractDynamicArgGetters(methodTable);
  const targetByTid = new Map(targets.map(row => [Number(row.tid), row]));
  const showByTid = new Map((showRows ?? []).map(row => [Number(row.tid), row]));
  const assertionIds = [...new Set(rows.flatMap(row => Array.isArray(row.asserts) ? row.asserts.map(Number) : []))];
  const assertions = new Map(assertionIds.map(scriptId => [
    scriptId,
    classifyAssertion(scriptId, scripts, methodScript, dynamicArgGetters)
  ]));

  const rules = rows.map(row => {
    const funId = Number(row.tid);
    const target = targetByTid.get(Number(row.target));
    const asserts = Array.isArray(row.asserts) ? row.asserts.map(Number) : [];
    const assertEvidence = asserts.map(scriptId => assertions.get(scriptId) ?? missingAssertion(scriptId));
    const evidenceGap = [];
    if (!target) evidenceGap.push({ reason: `target_${row.target}_missing` });
    else if (target.client_req_to_open !== true) evidenceGap.push({ reason: `target_${row.target}_not_client_requested` });
    // FunOpenData.Check folds every assertion with AND. FunOpenMgr.GetFunAsserts
    // can replace the list via Show, however, so keep those dynamic rows closed
    // until the selector expression and both branches have been recovered.
    if (!Array.isArray(showRows)) evidenceGap.push({ reason: 'show_table_missing' });
    else if (showByTid.has(funId) && !REVIEWED_SHOW_FUN_IDS.has(funId)) evidenceGap.push({ reason: 'dynamic_show_asserts_unproven' });
    if (!Array.isArray(row.asserts)) evidenceGap.push({ reason: 'assert_list_missing_or_table_empty', value: row.asserts });
    else if (asserts.length === 0) evidenceGap.push({ reason: 'assert_list_empty' });
    const boundEvidence = [];
    for (const evidence of assertEvidence) {
      if (evidence.status !== 'ready') evidenceGap.push({ scriptId: evidence.scriptId, reason: evidence.reason ?? 'assert_condition_unproven' });
      else if (evidence.comparison?.getter === 'GetPassedSection'
        && !CONDITION_BINDINGS.get(funId)?.has(evidence.scriptId)) {
        evidenceGap.push({ scriptId: evidence.scriptId, reason: 'assert_condition_mapping_not_enabled_for_business_rule' });
      } else boundEvidence.push(evidence);
    }
    const ready = evidenceGap.length === 0 && assertEvidence.length > 0;
    return {
      funId,
      target: row.target,
      switch: row.switch,
      sysSwitch: row.sys_switch,
      funName: row.fun_name,
      status: ready ? 'ready' : 'evidence_gap',
      conditions: ready ? boundEvidence.map(evidence => evidence.condition) : [],
      asserts,
      ...(ready ? {} : { evidenceGap })
    };
  });

  const readyRules = rules.filter(rule => rule.status === 'ready');
  const sourceNames = file => path.basename(file);
  return {
    schemaVersion: 1,
    generatedBy: 'tools/extract-fun-open-rules.mjs',
    sources: {
      funOpenTable: {
        file: sourceNames(funOpenRawFile ?? funOpenFile),
        sha256: funOpenRawFile ? sha256(fs.readFileSync(funOpenRawFile)) : sha256(funOpenBuffer),
        extractedSha256: sha256(funOpenBuffer),
        rows: rows.length
      },
      methodScript: { file: sourceNames(methodScriptFile), sha256: sha256(methodScriptBuffer), prototypes: methodScript.prototypes.length },
      methodTable: { file: sourceNames(methodTableFile), sha256: sha256(methodTableBuffer), prototypes: methodTable.prototypes.length }
    },
    summary: {
      rules: rules.length,
      ready: readyRules.length,
      evidenceGap: rules.length - readyRules.length,
      uniqueAsserts: assertionIds.length,
      mappedAsserts: assertionIds.filter(scriptId => scripts.has(scriptId)).length,
      readyAsserts: assertionIds.filter(scriptId => assertions.get(scriptId)?.status === 'ready').length,
      dynamicArgs: Object.fromEntries([...dynamicArgGetters.entries()].slice(0, 4))
    },
    assertions: assertionIds.map(scriptId => assertions.get(scriptId)),
    rules
  };
}

function argument(name) {
  const prefix = `--${name}=`;
  const value = process.argv.slice(2).find(entry => entry.startsWith(prefix));
  return value?.slice(prefix.length) ?? null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const funOpenFile = argument('fun-open');
  const funOpenRawFile = argument('fun-open-source');
  const methodScriptFile = argument('method-script');
  const methodTableFile = argument('method-table');
  const outputFile = argument('out');
  if (!funOpenFile || !methodScriptFile || !methodTableFile) {
    console.error('usage: node tools/extract-fun-open-rules.mjs --fun-open=<json|json.gz> --method-script=<lua.bin> --method-table=<json> [--fun-open-source=<lua.bin>] [--out=<json>]');
    process.exit(2);
  }
  const output = `${JSON.stringify(generateFunOpenRules({ funOpenFile, funOpenRawFile, methodScriptFile, methodTableFile }), null, 2)}\n`;
  if (outputFile) {
    fs.mkdirSync(path.dirname(path.resolve(outputFile)), { recursive: true });
    fs.writeFileSync(outputFile, output, 'utf8');
  } else {
    process.stdout.write(output);
  }
}
