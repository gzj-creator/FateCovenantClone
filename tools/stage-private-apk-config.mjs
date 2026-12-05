import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseLuaJit } from '../personal-server/protocol/lua-jit-dump.mjs';
import { replaceTextAssets } from './unityfs-byte-patch.mjs';
import { readTextAssets } from './unityfs-read.mjs';

const netTable = 'NetTable.data.lua';
const baselineSdk = 'http://140.143.142.251:18880';
const supportedLuaRoutes = new Map([[1, '/user/userStatus']]);
const disabledSdkKeys = ['callbackUrl', 'dataPut', 'trueNameCheck'];
const expectedLuaIds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15, 16, 17, 18, 19, 20, 21, 22];
const bundleDigests = new Map([
  ['32_lua_core', '1529f95bfc4b81e1a922d1d76811abeb9d0f5ccff3b9875d6802d9742f118eb7'],
  ['64_lua_core', '054c3a1d5de29f66b5f41f413ac56a473ee7b95ccf1226b343068b79cdd3be56'],
  ['32_lua_general', 'bd1c35c2288ed48a6a14380d806cc08573e707159ca4a987f447929db42cd9a3'],
  ['64_lua_general', 'abf87577761c541535e9a53029c3b94c0776e19855a9f55c2cb50ab34f8d6529'],
  ['32_lua_project', '61367b276e5447ad6a7e23aceb7a2c48d1fadf2b39aedf4b5fefb0991a10087a'],
  ['64_lua_project', '2b1fd41f3fb40ea3d3dcd1b7d1591d3d17ffacbc6422c028de4dc02ad04ecdc7']
]);
const luaRules = {
  core: {
    'PlatformVisitor.lua': { returns: [[8, 'TID_URL_IP_ADDRESS']] }
  },
  general: {
    'ChannelPushMgr.lua': { returns: [[4, 'IsJZYXChannel', false]], urls: 2 },
    'NoticeMgr.lua': { urls: 1 }
  },
  project: {
    'ClientLogMgr.lua': { returns: [[1, 'pb_res_submit_client_log'], [2, 'GetReportApi']], urls: 1 },
    'AppReviewTable.data.lua': { urls: 5 },
    'NewHeroExclusiveTable.data.lua': { urls: 2 },
    'HeroTable.data.lua': { urls: 2 }
  }
};

function digest(bytes, algorithm = 'sha256') {
  return createHash(algorithm).update(bytes).digest('hex');
}

function origin(value) {
  const parsed = new URL(value);
  assert.ok(parsed.protocol === 'http:' && value === parsed.origin, 'Use a canonical HTTP origin without credentials, a path, or a query.');
  return parsed;
}

export function endpointProfile(sdkOrigin, startupOrigin, gameHost, listPort) {
  const sdk = origin(sdkOrigin);
  const startup = origin(startupOrigin);
  assert.equal(sdk.hostname, gameHost, 'SDK must use the configured private game host.');
  assert.equal(startup.hostname, gameHost, 'Startup must use the configured private game host.');
  assert.ok(/^[1-9][0-9]{0,4}$/.test(listPort) && Number(listPort) <= 65535, 'Invalid list port.');
  return { sdkOrigin: sdk.origin, startupOrigin: startup.origin, gameHost, listPort };
}

function replaceExactly(text, pattern, expectedCount, replace) {
  let count = 0;
  const result = text.replace(pattern, (...match) => {
    count++;
    return replace(...match);
  });
  assert.equal(count, expectedCount, `Unexpected occurrences of ${pattern}`);
  return result;
}

function assertOrigins(text, allowed) {
  for (const match of text.matchAll(/(?:https?|wss?|ftp):\/\/[^\s"'<>\\/]+/gi)) {
    assert.ok(allowed.includes(new URL(match[0]).origin), `Unclassified origin: ${match[0]}`);
  }
}

export function stageTextConfig({ game, jzyx, quicksdk }, profile) {
  for (const field of ['UpdateAddr', 'AppDownloadAddr']) assert.equal(typeof game[field], 'string', field);
  const gameConfig = {
    ...game,
    Host: profile.gameHost,
    ListPorts: profile.listPort,
    UpdateAddr: `${profile.startupOrigin}/update/res`,
    AppDownloadAddr: `${profile.startupOrigin}/update/app`,
    CpInfo: replaceExactly(game.CpInfo, /<link="url=https?:\/\/[^"<>]+"\s*>([^]*?)<\/link>/g, 1, (_, label) => label)
  };
  const jzyxConfig = { ...jzyx };
  for (const field of ['privacyUrl', 'protocolUrl', 'privacy_url', 'protocol_url']) {
    assert.match(jzyx[field], /^http:\/\/172\.98\.22\.191\/footer\/1\/(?:privacy|protocol)\.html$/);
    jzyxConfig[field] = 'about:blank';
  }

  let sdkConfig = quicksdk;
  for (const key of [...disabledSdkKeys, 'quicksdk_server_ip_config']) {
    sdkConfig = replaceExactly(sdkConfig, new RegExp(`(<string name="${key}">)([^<]*)(</string>)`, 'g'), 1, (_, start, previous, end) => {
      assert.equal(previous, baselineSdk);
      return start + (disabledSdkKeys.includes(key) ? `fc-disabled:/sdk/${key}` : profile.sdkOrigin) + end;
    });
  }
  sdkConfig = replaceExactly(sdkConfig, /(<string-array name="quick_server_config">)([^]*?)(<\/string-array>)/g, 1,
    (_, start, items, end) => start + replaceExactly(items, /(<item>)([^<]*)(<\/item>)/g, 2, (__, open, value, close) => {
      assert.equal(value, baselineSdk);
      return open + profile.sdkOrigin + close;
    }) + end);
  assertOrigins(JSON.stringify(gameConfig), [profile.startupOrigin]);
  assertOrigins(JSON.stringify(jzyxConfig), []);
  assertOrigins(sdkConfig, [profile.sdkOrigin]);
  return { gameConfig, jzyxConfig, sdkConfig };
}

function readUleb(bytes, offset) {
  let value = 0;
  for (let shift = 0; shift <= 28 && offset < bytes.length; shift += 7) {
    const byte = bytes[offset++];
    value += (byte & 127) * 2 ** shift;
    if (!(byte & 128)) return [value, offset];
  }
  throw new Error('Invalid LuaJIT prototype length.');
}

function uleb(value) {
  const bytes = [];
  do {
    const digit = value & 127;
    value >>>= 7;
    bytes.push(value === 0 ? digit : digit | 128);
  } while (value !== 0);
  return Buffer.from(bytes);
}

function luaString(value) {
  const text = Buffer.from(value);
  return Buffer.concat([uleb(text.length + 5), text]);
}

function comparableDump(parsed) {
  return {
    ...parsed,
    prototypes: parsed.prototypes.map(prototype => ({ ...prototype, instructions: prototype.instructions.map(instruction => instruction.raw) }))
  };
}

export function stageNetTable(source, sdkOrigin) {
  origin(sdkOrigin);
  const parsed = parseLuaJit(source);
  const prototype = parsed.prototypes.find(item => item.constants.some(constant =>
    constant.type === 'table' && constant.hash.some(([name, index]) => name === 'url' && index === 2)));
  assert.ok(prototype, 'NetTable URL schema is missing.');
  const rows = prototype.constants.filter(constant => constant.type === 'table' && constant.array.length === 3 &&
    constant.array[0] === null && typeof constant.array[2] === 'string');
  assert.deepEqual(rows.map(row => row.array[1]), expectedLuaIds, 'Unknown NetTable URL inventory.');

  let lengthStart = readUleb(source, 4)[1];
  if (!(parsed.flags & 2)) {
    const [chunkLength, chunkStart] = readUleb(source, lengthStart);
    lengthStart = chunkStart + chunkLength;
  }
  for (let index = 0; index < prototype.index; index++) {
    const [length, start] = readUleb(source, lengthStart);
    lengthStart = start + length;
  }
  const [length, start] = readUleb(source, lengthStart);
  const body = source.subarray(start, start + length);
  const edits = rows.map(({ array }) => {
    const [, id, oldUrl] = array;
    const previous = luaString(oldUrl);
    const offset = body.indexOf(previous);
    assert.ok(offset >= 0 && body.indexOf(previous, offset + 1) === -1, `Ambiguous URL bytes for NetTable ${id}.`);
    const route = supportedLuaRoutes.get(id);
    if (route) assert.equal(oldUrl, `http://156.224.19.202${route}`);
    array[2] = route ? sdkOrigin + route : `fc-disabled:/net/${id}`;
    return { offset, end: offset + previous.length, replacement: luaString(array[2]) };
  }).sort((left, right) => left.offset - right.offset);
  const chunks = [];
  let cursor = 0;
  for (const edit of edits) {
    assert.ok(edit.offset >= cursor, 'Overlapping Lua substitutions.');
    chunks.push(body.subarray(cursor, edit.offset), edit.replacement);
    cursor = edit.end;
  }
  chunks.push(body.subarray(cursor));
  const updated = Buffer.concat(chunks);
  const output = Buffer.concat([source.subarray(0, lengthStart), uleb(updated.length), updated, source.subarray(start + length)]);
  assert.deepEqual(comparableDump(parseLuaJit(output)), comparableDump(parsed), 'Unexpected Lua changes.');
  return output;
}

export function stageOptionalLua(source, { returns = [], urls = 0 }) {
  const parsed = parseLuaJit(source);
  const output = Buffer.from(source);
  for (const [index, selector, value] of returns) {
    const prototype = parsed.prototypes[index];
    assert.ok(prototype?.constants.some(constant => constant.type === 'string' && constant.value === selector), `Unexpected Lua entry: ${selector}`);
    const opcodes = new Map(parsed.prototypes.flatMap(item => item.instructions.map(instruction => [instruction.name, instruction.raw & 255])));
    const instructions = value === false ? [['KPRI', 1], ['RET1', 2]] : [['RET0', 1]];
    for (const [position, [name, operand]] of instructions.entries()) {
      assert.ok(opcodes.has(name) && prototype.instructions[position], `Missing Lua opcode: ${name}`);
      const instruction = prototype.instructions[position];
      instruction.raw = opcodes.get(name) | (operand << 16);
      output.writeUInt32LE(instruction.raw, instruction.offset);
    }
  }

  const isExternal = value => typeof value === 'string' && /^(?:https?|wss?):\/\//.test(value);
  const updated = [];
  let lengthStart = readUleb(source, 4)[1];
  if (!(parsed.flags & 2)) {
    const [chunkLength, chunkStart] = readUleb(source, lengthStart);
    lengthStart = chunkStart + chunkLength;
  }
  let outputStart = 0;
  let count = 0;
  for (const prototype of parsed.prototypes) {
    const [length, start] = readUleb(source, lengthStart);
    const end = start + length;
    const strings = [];
    const replace = value => {
      if (!isExternal(value)) return value;
      strings.push(value);
      return 'about:blank';
    };
    for (const constant of prototype.constants) {
      if (constant.type === 'string') constant.value = replace(constant.value);
      if (constant.type === 'table') {
        constant.array = constant.array.map(replace);
        constant.hash = constant.hash.map(([key, value]) => [key, replace(value)]);
      }
    }
    if (strings.length) {
      const body = output.subarray(start, end);
      const edits = [...new Set(strings)].flatMap(value => {
        const bytes = luaString(value);
        const matches = [];
        for (let offset = body.indexOf(bytes); offset >= 0; offset = body.indexOf(bytes, offset + bytes.length)) {
          matches.push({ offset, end: offset + bytes.length });
        }
        assert.equal(matches.length, strings.filter(item => item === value).length, 'Ambiguous Lua URL.');
        return matches;
      }).sort((left, right) => left.offset - right.offset);
      const chunks = [];
      let cursor = 0;
      for (const edit of edits) {
        assert.ok(edit.offset >= cursor, 'Overlapping Lua URLs.');
        chunks.push(body.subarray(cursor, edit.offset), luaString('about:blank'));
        cursor = edit.end;
      }
      chunks.push(body.subarray(cursor));
      const changed = Buffer.concat(chunks);
      updated.push(output.subarray(outputStart, lengthStart), uleb(changed.length), changed);
      outputStart = end;
      count += strings.length;
    }
    lengthStart = end;
  }
  assert.equal(count, urls, 'Unexpected optional Lua URL inventory.');
  const rebuilt = Buffer.concat([...updated, output.subarray(outputStart)]);
  assert.deepEqual(comparableDump(parseLuaJit(rebuilt)), comparableDump(parsed), 'Unexpected optional Lua changes.');
  return rebuilt;
}

export function stageBundleManifest(manifest, entries) {
  const lines = manifest.split(/(\r?\n)/);
  for (const [member, bytes] of entries) {
    const indices = lines.flatMap((line, index) => line.startsWith(`${member}|`) ? [index] : []);
    assert.equal(indices.length, 1, `Expected one manifest row for ${member}`);
    const [, size, md5, group, ...extras] = lines[indices[0]].split('|');
    assert.ok(/^\d+$/.test(size) && /^[a-f0-9]{32}$/.test(md5) && group === 'OTHER' && !extras.length, `Unknown manifest row for ${member}`);
    lines[indices[0]] = `${member}|${bytes.length}|${digest(bytes, 'md5')}|${group}`;
  }
  return lines.join('');
}

function stage(input, output, profile) {
  assert.ok(!fs.existsSync(output), 'Use an absent staging directory.');
  const read = member => fs.readFileSync(path.join(input, member.replaceAll('/', '--')));
  const write = (member, content) => {
    const filename = path.join(output, member);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, content, { flag: 'wx' });
    return filename;
  };
  const config = stageTextConfig({
    game: JSON.parse(read('assets/game_config.json')),
    jzyx: JSON.parse(read('assets/jzyx_config.json')),
    quicksdk: read('assets/quicksdk.xml').toString('utf8')
  }, profile);
  const stagedMembers = new Map();
  const changedAssets = {};
  for (const [name, expected] of bundleDigests) {
    const member = `Android/script/lua/${name}.bundle`;
    const zipMember = `assets/${member}`;
    const source = read(zipMember);
    assert.equal(digest(source), expected, `Unexpected baseline for ${zipMember}`);
    const kind = name.split('_').at(-1);
    const rules = luaRules[kind];
    const names = [...Object.keys(rules), ...(kind === 'core' ? [netTable] : [])];
    const assets = readTextAssets(source);
    const replacements = new Map(names.map(assetName => {
      const matches = assets.filter(asset => asset.name === assetName);
      assert.equal(matches.length, 1, `Expected one ${assetName} in ${zipMember}.`);
      const bytes = matches[0].bytes;
      return [assetName, assetName === netTable ? stageNetTable(bytes, profile.sdkOrigin) : stageOptionalLua(bytes, rules[assetName])];
    }));
    const bundle = replaceTextAssets(source, replacements);
    write(zipMember, bundle);
    stagedMembers.set(member, bundle);
    changedAssets[zipMember] = names;
  }
  write('assets/update.txt', stageBundleManifest(read('assets/update.txt').toString('utf8'), stagedMembers));
  write('assets/game_config.json', JSON.stringify(config.gameConfig, null, 2) + '\n');
  write('assets/jzyx_config.json', JSON.stringify(config.jzyxConfig) + '\n');
  write('assets/quicksdk.xml', config.sdkConfig);
  write('staging-report.json', JSON.stringify({
    status: 'partial-component-only',
    installable: false,
    profile,
    disabledSdkKeys,
    disabledLuaIds: expectedLuaIds.filter(id => !supportedLuaRoutes.has(id)),
    changedAssets,
    unverified: ['Native or dynamically supplied destinations', 'Physical device egress, cached bundle precedence, and original role login']
  }, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [input, output, sdk, startup, host, port] = process.argv.slice(2);
  if (!port) throw new Error('Usage: node tools/stage-private-apk-config.mjs <flat-extracted-input> <new-output> <sdk-http-origin> <startup-http-origin> <game-host> <list-port>');
  stage(input, output, endpointProfile(sdk, startup, host, port));
}
