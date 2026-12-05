import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const sdk = 'http://140.143.142.251:18880';
const oldSdk = 'http://156.224.19.202';
const allowed = new Set([sdk, `${sdk}/`, `${sdk}/banner/`, `${sdk}/pay/recharge/`, 'http://schemas.android.com/apk/res/android']);
const privateRoutes = new Map([
  [`${oldSdk}/banner/`, `${sdk}/banner/`],
  [`${oldSdk}/pay/recharge/`, `${sdk}/pay/recharge/`]
]);
const dexProfile = new Map([
  ['classes.dex', 'eeefd331ce94d3ec5d2d5ff459eb3da30963d62319cafce226cd0f3885cbeabf'],
  ['classes2.dex', '85c341bf48f7301ad72dcb22f8e8a430dd7291ea1c0ebf8f2546893b01673fd2'],
  ['classes3.dex', '9992adc66b8db1f71d7ac2d65bda409d5feb100fda49693371120214776a6e02'],
  ['classes4.dex', 'f5a5b52bcb79f0e43beb7667d753104dd29e0361937953f9e45e2e7a7b59ea18'],
  ['classes5.dex', '48a089332526efe620e28ba05e3f15c19817772e703b83b09c4a39a6110701e0'],
  ['classes6.dex', '5723b7b89bbd8ed082419dc39b49e4096d37be5da06cc794146e18d7d1e1f57f']
]);
const networkToken = /\b(?:https?|wss?):\/\/[^\s<>"'\\]+/gi;
const externalHost = /^(?:[a-z\d-]+\.)+(?:com|cn|net|io|me|org)(?::\d+)?(?:\/[^\s]*|$)/i;

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function unsignedLeb128(value) {
  const bytes = [];
  do {
    const digit = value & 127;
    value >>>= 7;
    bytes.push(value === 0 ? digit : digit | 128);
  } while (value !== 0);
  return Buffer.from(bytes);
}

function dexStrings(bytes) {
  const count = bytes.readUInt32LE(56);
  const table = bytes.readUInt32LE(60);
  return Array.from({ length: count }, (_, index) => {
    const slot = table + index * 4;
    const start = bytes.readUInt32LE(slot);
    let text = start;
    while (bytes[text++] & 0x80) {}
    const end = bytes.indexOf(0, text);
    assert.ok(end >= text, 'Unterminated DEX string.');
    return { slot, start, end: end + 1, value: bytes.toString('utf8', text, end) };
  });
}

function replaceEndpoint(value) {
  if (allowed.has(value)) return value;
  if (privateRoutes.has(value)) return privateRoutes.get(value);
  if (externalHost.test(value) && !value.startsWith('xmlpull.org/')) return 'fc-disabled.invalid';
  return value.replace(networkToken, url => allowed.has(url) || url === 'http://%s:%d' ? url : 'about:blank');
}

function sealDex(bytes) {
  bytes.writeUInt32LE(bytes.length, 32);
  bytes.writeUInt32LE(bytes.length - bytes.readUInt32LE(108), 104);
  createHash('sha1').update(bytes.subarray(32)).digest().copy(bytes, 12);
  let low = 1;
  let high = 0;
  for (const byte of bytes.subarray(12)) {
    low = (low + byte) % 65521;
    high = (high + low) % 65521;
  }
  bytes.writeUInt32LE(high * 65536 + low, 8);
}

function stageDex(bytes, name) {
  const strings = dexStrings(bytes);
  const mapped = strings.map(item => ({ ...item, next: replaceEndpoint(item.value) }));
  const changed = mapped.filter(item => item.next !== item.value);
  if (!changed.length) return null;
  assert.equal(sha256(bytes), dexProfile.get(name), `Unsupported DEX with endpoints: ${name}`);

  const mapOffset = bytes.readUInt32LE(52);
  const count = bytes.readUInt32LE(mapOffset);
  assert.equal(bytes.length, mapOffset + 4 + count * 12);
  const entries = Array.from({ length: count }, (_, index) => {
    const start = mapOffset + 4 + index * 12;
    return { type: bytes.readUInt16LE(start), count: bytes.readUInt32LE(start + 4), offset: bytes.readUInt32LE(start + 8) };
  });
  assert.equal(entries.at(-1).type, 0x1000);
  const stringIndex = entries.findIndex(entry => entry.type === 0x2002);
  assert.ok(stringIndex >= 0 && entries[stringIndex].count === strings.length);
  const stringStart = entries[stringIndex].offset;
  const stringEnd = entries[stringIndex + 1].offset;
  let expected = stringStart;
  for (const item of [...strings].sort((left, right) => left.start - right.start)) {
    assert.equal(item.start, expected, 'Unexpected DEX string layout.');
    expected = item.end;
  }
  assert.ok(stringEnd - expected < 4 && bytes.subarray(expected, stringEnd).every(byte => byte === 0));

  const stringData = mapped.map(item => {
    if (item.next === item.value) return bytes.subarray(item.start, item.end);
    assert.match(item.next, /^[\x01-\x7f]+$/);
    return Buffer.concat([unsignedLeb128(item.next.length), Buffer.from(item.next), Buffer.from([0])]);
  });
  const data = Buffer.concat(stringData);
  const newMap = Math.ceil((mapOffset + data.length) / 4) * 4;
  const output = Buffer.alloc(newMap + 4 + count * 12);
  bytes.copy(output, 0, 0, mapOffset);
  output.fill(0, stringStart, stringEnd);
  data.copy(output, mapOffset);
  let cursor = mapOffset;
  for (const [index, item] of mapped.entries()) {
    output.writeUInt32LE(cursor, item.slot);
    cursor += stringData[index].length;
  }
  entries.splice(stringIndex, 1);
  entries.pop();
  entries.push({ type: 0x2002, count: strings.length, offset: mapOffset }, { type: 0x1000, count: 1, offset: newMap });
  output.writeUInt32LE(newMap, 52);
  output.writeUInt32LE(count, newMap);
  for (const [index, entry] of entries.entries()) {
    const row = newMap + 4 + index * 12;
    output.writeUInt16LE(entry.type, row);
    output.writeUInt32LE(entry.count, row + 4);
    output.writeUInt32LE(entry.offset, row + 8);
  }

  const disabledCalls = [];
  if (name === 'classes.dex') {
    for (const [start, original] of [[0x50d4d0, '1214'], [0x50d748, '2206871c']]) {
      const code = start + 16;
      assert.equal(output.toString('hex', code, code + original.length / 2), original);
      output.fill(0, code, code + original.length / 2);
      output.writeUInt16LE(0x000e, code);
      disabledCalls.push(`QuickSDK telemetry code_item 0x${start.toString(16)}`);
    }
  }
  sealDex(output);
  assert.deepEqual(dexStrings(output).map(item => item.value), mapped.map(item => item.next));
  return { output, changed, disabledCalls };
}

function stageResourceTable(bytes) {
  assert.equal(sha256(bytes), '2df40bee35f70bc0f2395de4b88ac1defdc4835419262de182bbf8fa1ab45cdc');
  assert.equal(bytes.readUInt16LE(0), 2);
  const pool = bytes.readUInt16LE(2);
  assert.equal(bytes.readUInt16LE(pool), 1);
  assert.ok(bytes.readUInt32LE(pool + 16) & 0x100);
  const offsets = pool + bytes.readUInt16LE(pool + 2);
  const data = pool + bytes.readUInt32LE(pool + 20);
  const output = Buffer.from(bytes);
  let changed = 0;
  for (const index of [0x1c1, 0x1c2, 0x1c3]) {
    const start = data + bytes.readUInt32LE(offsets + index * 4);
    const length = bytes[start + 1];
    const value = bytes.toString('ascii', start + 2, start + 2 + length);
    assert.equal(bytes[start], length);
    assert.match(value, /^(?:http:\/\/172\.98\.22\.191:10002\/{5}footer\/1\/(?:protocol|privacy)\.html|https:\/\/xxx\.xxxxx\.xxx\/portal\/open\/init\.do\?entry=open)$/);
    assert.equal(bytes[start + 2 + length], 0);
    output.fill(0, start, start + 2 + length);
    const replacement = 'about:blank';
    output[start] = replacement.length;
    output[start + 1] = replacement.length;
    output.write(replacement, start + 2, 'ascii');
    changed++;
  }
  assert.equal(changed, 3);
  return output;
}

function stageNetworkXml(bytes) {
  assert.equal(sha256(bytes), 'a7c4e4490e24b91ff23f2f29438c84dd5eeb63c21233409ecb532e17c5b5a38d');
  const rootName = Buffer.from('network-security-config');
  const pool = Buffer.alloc(28 + 4 + 28);
  pool.writeUInt16LE(1, 0);
  pool.writeUInt16LE(28, 2);
  pool.writeUInt32LE(pool.length, 4);
  pool.writeUInt32LE(1, 8);
  pool.writeUInt32LE(0x100, 16);
  pool.writeUInt32LE(32, 20);
  pool[32] = rootName.length;
  pool[33] = rootName.length;
  rootName.copy(pool, 34);
  const root = bytes.subarray(232, 268);
  const end = bytes.subarray(780);
  assert.equal(root.readUInt16LE(), 0x102);
  assert.equal(end.readUInt16LE(), 0x103);
  const output = Buffer.concat([bytes.subarray(0, 8), pool, root, end]);
  output.writeUInt32LE(output.length, 4);
  output.writeUInt32LE(0, 8 + pool.length + 20);
  output.writeUInt32LE(0, 8 + pool.length + root.length + 20);
  return output;
}

function run(bin, args) {
  const result = spawnSync(bin, args, { encoding: 'utf8', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || `Failed: ${bin}`);
}

function classNames(bytes) {
  const strings = dexStrings(bytes);
  const count = bytes.readUInt32LE(96);
  const classes = bytes.readUInt32LE(100);
  const types = bytes.readUInt32LE(68);
  return Array.from({ length: count }, (_, index) => strings[bytes.readUInt32LE(types + 4 * bytes.readUInt32LE(classes + index * 32))].value).sort();
}

const [inputDirectory, outputDirectory, workDirectory, sdkTools] = process.argv.slice(2);
assert.ok(inputDirectory && outputDirectory && workDirectory && sdkTools, 'Expected input, APK staging, work, and Android build-tools directories.');
fs.mkdirSync(workDirectory);
const report = {};
const dexNames = ['classes.dex', ...Array.from({ length: 6 }, (_, index) => `classes${index + 2}.dex`)];
for (const name of dexNames) {
  const source = fs.readFileSync(path.join(inputDirectory, name));
  if (dexProfile.has(name)) assert.equal(sha256(source), dexProfile.get(name), `Unsupported input: ${name}`);
  const staged = stageDex(source, name);
  if (!staged) continue;
  const work = path.join(workDirectory, name);
  fs.mkdirSync(work);
  const patched = path.join(work, 'input.dex');
  fs.writeFileSync(patched, staged.output, { flag: 'wx' });
  run('java', ['-cp', path.join(sdkTools, 'lib/d8.jar'), 'com.android.tools.r8.D8', '--release', '--no-desugaring', '--min-api', '23', '--output', work, patched]);
  const canonical = path.join(work, 'classes.dex');
  run(path.join(sdkTools, 'dexdump.exe'), ['-c', canonical]);
  const output = fs.readFileSync(canonical);
  assert.deepEqual(classNames(output), classNames(source), `Class definitions changed: ${name}`);
  assert.ok(dexStrings(output).every(({ value }) => replaceEndpoint(value) === value), `External endpoint remains: ${name}`);
  fs.writeFileSync(path.join(outputDirectory, name), output, { flag: 'wx' });
  report[name] = { endpoints: staged.changed.map(item => [item.value, item.next]), disabledCalls: staged.disabledCalls, sha256: sha256(output) };
}
const resources = stageResourceTable(fs.readFileSync(path.join(inputDirectory, 'resources.arsc')));
fs.writeFileSync(path.join(outputDirectory, 'resources.arsc'), resources, { flag: 'wx' });
const xml = stageNetworkXml(fs.readFileSync(path.join(inputDirectory, 'res--xml--network_security_config.xml')));
fs.mkdirSync(path.join(outputDirectory, 'res/xml'), { recursive: true });
fs.writeFileSync(path.join(outputDirectory, 'res/xml/network_security_config.xml'), xml, { flag: 'wx' });
fs.writeFileSync(path.join(workDirectory, 'java-endpoints.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log('Verified canonical DEX class inventories, endpoint strings, and resource replacements.');
