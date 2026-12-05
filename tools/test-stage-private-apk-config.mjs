import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { parseLuaJit } from '../personal-server/protocol/lua-jit-dump.mjs';
import { serializeLuaJit } from './luajit-dump-tools.mjs';
import { endpointProfile, stageBundleManifest, stageNetTable, stageOptionalLua, stageTextConfig } from './stage-private-apk-config.mjs';

const gameHost = '192.0.2.17';
const sdk = `http://${gameHost}:18880`;
const startup = `http://${gameHost}:18882`;
const sdkKeys = ['callbackUrl', 'dataPut', 'trueNameCheck', 'quicksdk_server_ip_config'];

function configFixture() {
  const baseline = 'http://140.143.142.251:18880';
  return {
    game: { Host: 'old', ListPorts: '9999', UpdateAddr: 'old', AppDownloadAddr: 'old', CpInfo: '<link="url=https://old.invalid/document" ><u>Label</u></link>' },
    jzyx: Object.fromEntries(['privacyUrl', 'protocolUrl', 'privacy_url', 'protocol_url'].map(key => [key, `http://172.98.22.191/footer/1/${key.startsWith('privacy') ? 'privacy' : 'protocol'}.html`])),
    quicksdk: '<resources>' + sdkKeys.map(key => `<string name="${key}">${baseline}</string>`).join('') +
      `<string-array name="quick_server_config"><item>${baseline}</item><item>${baseline}</item></string-array></resources>`
  };
}

function netTableFixture(ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15, 16, 17, 18, 19, 20, 21, 22]) {
  const urlFor = id => id === 1 ? 'http://156.224.19.202/user/userStatus' :
    id === 12 ? 'http://156.224.19.202/ad/api/ip_address//' : `https://old.invalid/service/${id}`;
  const constants = [{ type: 'table', array: [], hash: [['tid', 1], ['url', 2]] },
    ...ids.map(id => ({ type: 'table', array: [null, id, urlFor(id)], hash: [] })), { type: 'string', value: 'unchanged' }];
  return serializeLuaJit({ flags: 0, prototypes: [{
    index: 0, flags: 0, parameters: 0, frameSize: 1, upvalueCount: 0, upvalues: [], constants, numbers: [],
    instructions: [{ name: 'RET0', a: 0, d: 1 }]
  }] });
}

test('requires canonical HTTP origins on the same private host', () => {
  assert.throws(() => endpointProfile(`https://${gameHost}`, startup, gameHost, '18881'));
  assert.throws(() => endpointProfile(`${sdk}/foreign`, startup, gameHost, '18881'));
  assert.throws(() => endpointProfile(sdk, `https://${gameHost}:18882`, gameHost, '18881'));
  assert.throws(() => endpointProfile(sdk, 'http://foreign.invalid', gameHost, '18881'));
  assert.throws(() => endpointProfile('http://foreign.invalid', startup, gameHost, '18881'));
  assert.throws(() => endpointProfile(`http://user@${gameHost}:18880`, startup, gameHost, '18881'));
  assert.throws(() => endpointProfile(sdk, startup, gameHost, '65536'));
});

test('writes private startup and discovery; leaves unsupported integrations without network destinations', () => {
  const result = stageTextConfig(configFixture(), endpointProfile(sdk, startup, gameHost, '18881'));
  assert.deepEqual(result.gameConfig, {
    Host: gameHost, ListPorts: '18881', UpdateAddr: `${startup}/update/res`, AppDownloadAddr: `${startup}/update/app`, CpInfo: '<u>Label</u>'
  });
  assert.deepEqual(Object.values(result.jzyxConfig), Array(4).fill('about:blank'));
  assert.deepEqual(result.sdkConfig.match(/http:\/\/[^<]+/g), Array(3).fill(sdk));
  assert.doesNotMatch(result.sdkConfig, /https:\/\//);
  for (const key of sdkKeys.slice(0, 3)) assert.ok(result.sdkConfig.includes(`fc-disabled:/sdk/${key}`));
  assert.doesNotMatch(result.sdkConfig, /140\.143\.142\.251/);
});

test('unexpected source URLs or extra SDK fallback entries stop the staging step', () => {
  const profile = endpointProfile(sdk, startup, gameHost, '18881');
  const extra = configFixture();
  extra.jzyx.fallback = 'https://unexpected.invalid/policy';
  assert.throws(() => stageTextConfig(extra, profile), /Unclassified origin/);
  const duplicate = configFixture();
  duplicate.quicksdk = duplicate.quicksdk.replace('</string-array>', '<item>http://140.143.142.251:18880</item></string-array>');
  assert.throws(() => stageTextConfig(duplicate, profile), /Unexpected occurrences/);
});

test('NetTable keeps account status without forwarding the optional IP probe or other rows', () => {
  const output = stageNetTable(netTableFixture(), sdk);
  const rows = parseLuaJit(output).prototypes[0].constants.filter(constant => constant.array?.length === 3);
  assert.equal(rows.length, 20);
  for (const row of rows) {
    const id = row.array[1];
    const expected = id === 1 ? `${sdk}/user/userStatus` : `fc-disabled:/net/${id}`;
    assert.equal(row.array[2], expected);
  }
  assert.doesNotMatch(output.toString('latin1'), /old\.invalid|156\.224\.19\.202/);
  assert.throws(() => stageNetTable(netTableFixture([1, 12, 23]), sdk), /Unknown NetTable URL inventory/);
});

test('optional request returns before its first call and removes the old URL constant', () => {
  const source = serializeLuaJit({ flags: 0, prototypes: [{
    index: 0, flags: 0, parameters: 0, frameSize: 1, upvalueCount: 0, upvalues: [], numbers: [],
    constants: [{ type: 'string', value: 'Submit' }, { type: 'string', value: 'https://old.invalid/track' }],
    instructions: [{ name: 'GGET', a: 0, d: 0 }, { name: 'CALL', a: 0, b: 1, c: 1 }, { name: 'RET0', a: 0, d: 1 }]
  }] });
  const output = stageOptionalLua(source, { returns: [[0, 'Submit']], urls: 1 });
  const [prototype] = parseLuaJit(output).prototypes;
  assert.equal(prototype.instructions[0].name, 'RET0');
  assert.deepEqual(prototype.constants.map(value => value.value), ['Submit', 'about:blank']);
  assert.throws(() => stageOptionalLua(source, { returns: [[0, 'Other']], urls: 1 }), /Unexpected Lua entry/);
  assert.throws(() => stageOptionalLua(source, { urls: 0 }), /Unexpected optional Lua URL inventory/);
});

test('manifest uses the staged bundle bytes and rejects missing or duplicate rows', () => {
  const name = 'Android/script/lua/32_lua_core.bundle';
  const previous = `${name}|3|${'a'.repeat(32)}|OTHER`;
  const replacement = Buffer.from('test');
  const entries = new Map([[name, replacement]]);
  const md5 = createHash('md5').update(replacement).digest('hex');
  assert.equal(stageBundleManifest(`header\r\n${previous}\nend\r\n`, entries), `header\r\n${name}|4|${md5}|OTHER\nend\r\n`);
  assert.throws(() => stageBundleManifest('header\r\n', entries), /Expected one manifest row/);
  assert.throws(() => stageBundleManifest(`${previous}\r\n${previous}`, entries), /Expected one manifest row/);
});
