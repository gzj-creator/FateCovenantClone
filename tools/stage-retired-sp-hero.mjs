import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseLuaJit } from './extract-battle-tables.mjs';
import { readTextAssets } from './unityfs-read.mjs';
import { replaceTextAssets } from './unityfs-byte-patch.mjs';
import { stageBundleManifest } from './stage-private-apk-config.mjs';

const [source, output] = process.argv.slice(2);
const target = 'HeroTable.data.lua';
const replacements = new Map();

function heroes(bytes) {
  const parsed = parseLuaJit(bytes, { allowMultipleRoots: true });
  const proto = parsed.prototypes.find(p => p.constants.some(c => c.hash?.some(([k]) => k === 'not_in_guide')));
  const fields = new Map(proto.constants.find(c => c.hash?.some(([k]) => k === 'not_in_guide')).hash);
  assert.equal(fields.get('not_in_guide'), 18);
  const rows = new Map();
  for (const { array } of proto.constants) {
    if (array?.length !== fields.size + 1) continue;
    const row = Object.fromEntries([...fields].map(([key, index]) => [key, array[index]]));
    rows.set(row.tid, row);
  }
  assert.equal(rows.size, 337);
  return rows;
}

function hideSpHero(bytes) {
  const expected = heroes(bytes);
  const sp = expected.get(4040401);
  assert.equal(sp.chip, 24400404);
  assert.equal(sp.not_in_guide, false);
  assert.equal(expected.get(5040301).not_in_guide, false);
  // LuaJIT table fields 16..19: style=4040401, is_puppet=false,
  // not_in_guide=false, show_name_get_way=0. Boolean tags are 1 and 2.
  const fields = Buffer.from('03d1cdf60101010300038608', 'hex');
  const offset = bytes.indexOf(fields);
  assert.ok(offset >= 0 && bytes.indexOf(fields, offset + 1) === -1);
  const result = Buffer.from(bytes);
  result[offset + 6] = 2;
  expected.set(sp.tid, { ...sp, not_in_guide: true });
  assert.deepEqual(heroes(result), expected);
  return result;
}

for (const abi of [32, 64]) {
  const member = `Android/script/lua/${abi}_lua_project.bundle`;
  const input = fs.readFileSync(path.join(source, member));
  const assets = readTextAssets(input);
  const patched = hideSpHero(assets.find(asset => asset.name === target).bytes);
  const bundle = replaceTextAssets(input, new Map([[target, patched]]));
  const checked = new Map(readTextAssets(bundle).map(asset => [asset.name, asset.bytes]));
  assert.equal(checked.size, assets.length);
  for (const asset of assets) {
    assert.ok(checked.get(asset.name).equals(asset.name === target ? patched : asset.bytes), asset.name);
  }
  replacements.set(member, bundle);
  console.log(abi, 'verified', checked.size, 'TextAssets');
}
const manifest = stageBundleManifest(fs.readFileSync(path.join(source, 'update.txt'), 'utf8'), replacements);
fs.mkdirSync(path.join(output, 'Android/script/lua'), { recursive: true });
for (const [name, bytes] of replacements) fs.writeFileSync(path.join(output, name), bytes, { flag: 'wx' });
fs.writeFileSync(path.join(output, 'update.txt'), manifest, { flag: 'wx' });
