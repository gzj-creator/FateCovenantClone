import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readTextAssets } from './unityfs-read.mjs';
import { replaceTextAssets } from './unityfs-byte-patch.mjs';
import { stageBundleManifest } from './stage-private-apk-config.mjs';

const [source, output] = process.argv.slice(2);
if (!source || !output || fs.existsSync(output)) throw new Error('Expected source assets and a new staging directory');
const target = 'DestinyPveTable.data.lua';
const replacements = new Map();
const stage = path.join(output, 'assets');
fs.mkdirSync(path.join(stage, 'Android/script/lua'), { recursive: true });
for (const abi of [32, 64]) {
  const member = `Android/script/lua/${abi}_lua_project.bundle`;
  const raw = fs.readFileSync(path.join(source, member));
  const assets = readTextAssets(raw);
  const input = path.join(output, `${abi}-original.bin`);
  const patched = path.join(output, `${abi}-extended.bin`);
  fs.writeFileSync(input, assets.find(row => row.name === target).bytes);
  execFileSync(process.execPath, [fileURLToPath(new URL('./extend-destiny-treasure.mjs', import.meta.url)), input, patched]);
  const bytes = fs.readFileSync(patched);
  const rebuilt = replaceTextAssets(raw, new Map([[target, bytes]]));
  const checked = new Map(readTextAssets(rebuilt).map(row => [row.name, row.bytes]));
  if (checked.size !== assets.length) throw new Error('TextAsset inventory changed');
  for (const row of assets) {
    if (!checked.get(row.name)?.equals(row.name === target ? bytes : row.bytes)) throw new Error(row.name);
  }
  console.log(abi, 'verified TextAssets', checked.size);
  replacements.set(member, rebuilt);
  fs.writeFileSync(path.join(stage, member), rebuilt);
}
fs.writeFileSync(path.join(stage, 'update.txt'), stageBundleManifest(
  fs.readFileSync(path.join(source, 'update.txt'), 'utf8'), replacements
));
