import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseBundle, serializedObjects } from './unityfs-read.mjs';
import { growFirstNode } from './unityfs-byte-patch.mjs';
import { stageBundleManifest } from './stage-private-apk-config.mjs';

const [source, output] = process.argv.slice(2);
const member = 'Android/ui/project/hero/cultivate.bundle';
const input = fs.readFileSync(path.join(source, member));
const bundle = parseBundle(input);
const data = bundle.data.subarray(0, bundle.nodes[0].size);
const objects = serializedObjects(data);
const bytes = ({ start, size }) => data.subarray(start, start + size);

function unityString(text) {
  const result = Buffer.alloc(4 + Math.ceil(text.length / 4) * 4);
  result.writeUInt32LE(text.length);
  result.write(text, 4);
  return result;
}

const extra = unityString('HeroNameExtraInfo');
const base = unityString('HeroNameInfo');
const binding = Buffer.concat([extra, base]);
const matches = objects.filter(row => row.classId === 114 && bytes(row).includes(binding));
assert.equal(matches.length, 1);
const target = matches[0];
const pathBytes = row => data.subarray(row.offsetField - 8, row.offsetField);
const form = objects.find(row => row.classId === 114 && bytes(row).includes(unityString('HeroUpStarForm'))
  && bytes(row).includes(pathBytes(target)));
assert.ok(form, 'Expected the ordinary star form to own the mismatched binding');
const position = objects.find(row => row.classId === 114 && bytes(row).includes(unityString('HeroPosition'))
  && bytes(target).includes(pathBytes(row)));
assert.ok(position, 'Expected the name module to reference HeroPosition');
for (const [name, component] of [['_ndmHeroName', target], ['_ndmPosition', position]]) {
  const linked = objects.some(row => row.classId === 1 && bytes(row).includes(unityString(name))
    && bytes(row).includes(pathBytes(component)) && bytes(component).subarray(4, 12).equals(pathBytes(row)));
  assert.ok(linked, `Missing ${name} reference`);
}

const at = target.start + bytes(target).indexOf(binding) + extra.length;
const growth = extra.length - base.length;
assert.equal(growth, 8);
const patched = Buffer.concat([data.subarray(0, at), extra, data.subarray(at + base.length)]);
patched.writeBigUInt64BE(BigInt(patched.length), 24);
patched.writeUInt32LE(target.size + growth, target.offsetField + 8);
for (const row of objects) {
  if (row.start <= target.start) continue;
  patched.writeBigUInt64LE(data.readBigUInt64LE(row.offsetField) + BigInt(growth), row.offsetField);
}
const rebuilt = growFirstNode(input, patched);
const verified = parseBundle(rebuilt);
const checked = serializedObjects(verified.data.subarray(0, verified.nodes[0].size));
assert.equal(checked.length, objects.length);
for (const [i, row] of checked.entries()) {
  const original = objects[i];
  const content = verified.data.subarray(row.start, row.start + row.size);
  if (original === target) assert.ok(content.includes(Buffer.concat([extra, extra])));
  else assert.ok(content.equals(bytes(original)), `Object ${i} differs`);
}
assert.ok(verified.data.subarray(patched.length).equals(bundle.data.subarray(data.length)));
const manifest = stageBundleManifest(fs.readFileSync(path.join(source, 'update.txt'), 'utf8'), new Map([[member, rebuilt]]));
fs.mkdirSync(path.dirname(path.join(output, member)), { recursive: true });
fs.writeFileSync(path.join(output, member), rebuilt, { flag: 'wx' });
fs.writeFileSync(path.join(output, 'update.txt'), manifest, { flag: 'wx' });
console.log(`Verified ${checked.length} objects, binding offset ${at}, bundle bytes ${rebuilt.length}`);
