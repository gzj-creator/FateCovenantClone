import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseLuaJit } from './extract-battle-tables.mjs';
import { readTextAssets } from './unityfs-read.mjs';
import { replaceTextAssets } from './unityfs-byte-patch.mjs';
import { stageBundleManifest } from './stage-private-apk-config.mjs';

const [source, output] = process.argv.slice(2);
const name = 'GuildExploreMapPreMonsterRTNode.lua';
const replacements = new Map();

function clickHandler(bytes) {
  const { prototypes } = parseLuaJit(bytes, { allowMultipleRoots: true });
  const click = prototypes.find(proto => proto.firstLine === 95);
  assert.equal(click.constants[9].value, 'leftCb');
  assert.equal(click.constants[11].value, '_ViewMonster');
  assert.equal(click.constants[19].value, 'Call');
  assert.equal(prototypes[6].constants[0].value, '_SurveyMonster');
  assert.ok(prototypes[7].constants.some(c => c.value === 'OpenBoxOrMonsterInfoForm'));
  assert.ok(prototypes[8].constants.some(c => c.value === 'MonsterStartFight'));
  return click.instructions;
}

function patch(bytes, abi) {
  const code = clickHandler(bytes);
  assert.deepEqual(code.slice(38).map(i => i.name), ['GGET', 'MOV', 'MOV', 'CALL', 'RET0']);
  assert.equal(code[39].a, abi === 64 ? 5 : 4);
  assert.deepEqual([code[22].name, code[22].b, code[22].c], ['TSETS', 2, 9]);
  // The pre-map operation handler expects positional effect arguments.
  // Call the bound view action instead. The info form still owns confirmation.
  const result = Buffer.from(bytes);
  const get = code.find(i => i.name === 'TGETS');
  result.set([get.raw & 255, 3, 9, 2], code[40].offset);
  result[code[41].offset + 2] = 1;
  const checked = clickHandler(result);
  assert.deepEqual(checked.slice(40, 42).map(i => [i.name, i.a, i.b, i.c]),
    [['TGETS', 3, 2, 9], ['CALL', 3, 1, 1]]);
  return result;
}

for (const abi of [32, 64]) {
  const member = `Android/script/lua/${abi}_lua_project.bundle`;
  const input = fs.readFileSync(path.join(source, member));
  const assets = readTextAssets(input);
  const patched = patch(assets.find(asset => asset.name === name).bytes, abi);
  const bundle = replaceTextAssets(input, new Map([[name, patched]]));
  const checked = new Map(readTextAssets(bundle).map(asset => [asset.name, asset.bytes]));
  assert.equal(checked.size, assets.length);
  for (const asset of assets) {
    assert.ok(checked.get(asset.name).equals(asset.name === name ? patched : asset.bytes), asset.name);
  }
  replacements.set(member, bundle);
  console.log(abi, 'verified', checked.size, 'TextAssets');
}
const manifest = stageBundleManifest(fs.readFileSync(path.join(source, 'update.txt'), 'utf8'), replacements);
fs.mkdirSync(path.join(output, 'Android/script/lua'), { recursive: true });
for (const [member, bytes] of replacements) fs.writeFileSync(path.join(output, member), bytes, { flag: 'wx' });
fs.writeFileSync(path.join(output, 'update.txt'), manifest, { flag: 'wx' });
