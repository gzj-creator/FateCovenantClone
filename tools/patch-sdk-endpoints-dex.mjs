import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const [sourcePath, outputPath] = process.argv.slice(2);
if (!sourcePath || !outputPath || process.argv.length !== 4) {
  throw new Error('Usage: node tools/patch-sdk-endpoints-dex.mjs SOURCE_DEX OUTPUT_DEX');
}

const expectedHash = '86ad1336c29cb13cfdb394daab5bcee49ac6bef2c96e712c571f056e1e07c437';
const oldOrigin = 'http://156.224.19.202';
const newOrigin = 'http://140.143.142.251:18880';
const endpoints = new Map([[25426, ''], [25427, '/']]);
const original = readFileSync(sourcePath);
assert.equal(createHash('sha256').update(original).digest('hex'), expectedHash, 'Unsupported classes6.dex');

const mapOffset = original.readUInt32LE(52);
const idCount = original.readUInt32LE(56);
const idOffset = original.readUInt32LE(60);
const dataOffset = original.readUInt32LE(108);
const sectionCount = original.readUInt32LE(mapOffset);
assert.equal(mapOffset + 4 + sectionCount * 12, original.length);
const sections = Array.from({ length: sectionCount }, (_, index) => {
  const row = mapOffset + 4 + index * 12;
  return { type: original.readUInt16LE(row), count: original.readUInt32LE(row + 4), offset: original.readUInt32LE(row + 8) };
});
const mapSection = sections.pop();
assert.equal(mapSection.type, 0x1000);
assert.equal(mapSection.offset, mapOffset);
const stringsIndex = sections.findIndex(section => section.type === 0x2002);
assert.ok(stringsIndex >= 0 && stringsIndex + 1 < sections.length);
const stringsSection = sections[stringsIndex];
const stringsEnd = sections[stringsIndex + 1].offset;
assert.equal(stringsSection.count, idCount);
assert.equal(stringsSection.offset, dataOffset);

const stringBytes = stringsEnd - stringsSection.offset + endpoints.size * (newOrigin.length - oldOrigin.length);
const newMapOffset = Math.ceil((mapOffset + stringBytes) / 4) * 4;
const patched = Buffer.alloc(newMapOffset + original.length - mapOffset);
original.copy(patched, 0, 0, mapOffset);
patched.fill(0, stringsSection.offset, stringsEnd);

let cursor = mapOffset;
let originalCursor = stringsSection.offset;
for (let index = 0; index < idCount; index++) {
  const slot = idOffset + index * 4;
  const start = original.readUInt32LE(slot);
  assert.equal(start, originalCursor);
  let payload = start;
  do { payload++; } while (original[payload - 1] & 0x80);
  const end = original.indexOf(0, payload) + 1;
  assert.ok(end > payload && end <= stringsEnd);
  patched.writeUInt32LE(cursor, slot);
  if (endpoints.has(index)) {
    const oldValue = oldOrigin + endpoints.get(index);
    const newValue = newOrigin + endpoints.get(index);
    assert.equal(payload, start + 1);
    assert.equal(original[start], oldValue.length);
    assert.equal(original.toString('ascii', payload, end - 1), oldValue);
    patched[cursor] = newValue.length;
    patched.write(newValue, cursor + 1, 'ascii');
    cursor += newValue.length + 2;
  } else {
    cursor += original.copy(patched, cursor, start, end);
  }
  originalCursor = end;
}
assert.ok(stringsEnd - originalCursor < 4 && original.subarray(originalCursor, stringsEnd).every(byte => byte === 0));
assert.ok(cursor <= newMapOffset && newMapOffset - cursor < 8);

sections.splice(stringsIndex, 1);
sections.push({ ...stringsSection, offset: mapOffset }, { ...mapSection, offset: newMapOffset });
patched.writeUInt32LE(sectionCount, newMapOffset);
for (const [index, section] of sections.entries()) {
  const row = newMapOffset + 4 + index * 12;
  patched.writeUInt16LE(section.type, row);
  patched.writeUInt32LE(section.count, row + 4);
  patched.writeUInt32LE(section.offset, row + 8);
}

patched.writeUInt32LE(patched.length, 32);
patched.writeUInt32LE(newMapOffset, 52);
patched.writeUInt32LE(patched.length - dataOffset, 104);
createHash('sha1').update(patched.subarray(32)).digest().copy(patched, 12);
let checksumLow = 1;
let checksumHigh = 0;
for (let index = 12; index < patched.length; index++) {
  checksumLow = (checksumLow + patched[index]) % 65521;
  checksumHigh = (checksumHigh + checksumLow) % 65521;
}
patched.writeUInt32LE(checksumHigh * 65536 + checksumLow, 8);
writeFileSync(outputPath, patched, { flag: 'wx' });
console.log(`${oldOrigin} -> ${newOrigin} (${endpoints.size} SDK roots)`);
