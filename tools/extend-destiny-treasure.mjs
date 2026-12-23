import fs from 'node:fs';
import { parseLuaJit } from './luajit-bytecode-parse.mjs';

// Only the final v4 display row is open-ended. The manager tests end_time == 0.
// Keep the ULEB byte width so prototype lengths and debug offsets stay intact.
const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Expected DestinyPveTable.data.lua.bin and a new output path');
const bytes = fs.readFileSync(input);
const parsed = parseLuaJit(bytes);
const row = [null, 30, 4, 141417, 1796004000, 1797181200];
const matches = parsed.prototypes.filter(proto =>
  proto.constants.some(c => JSON.stringify(c.array) === JSON.stringify(row)));
if (matches.length !== 1) throw new Error('Expected the unique shipped TreasureCfg row 30');
const [{ start, end, index }] = matches;
const encoded = [];
let value = row.at(-1);
while (value >= 128) {
  encoded.push((value & 127) | 128);
  value >>>= 7;
}
encoded.push(value);
const source = bytes.subarray(start, end);
const pos = source.indexOf(Buffer.from(encoded));
if (pos < 0 || source.lastIndexOf(Buffer.from(encoded)) !== pos) throw new Error('Ambiguous treasure time');
source.fill(128, pos, pos + encoded.length - 1);
source[pos + encoded.length - 1] = 0;
const checked = parseLuaJit(bytes);
const original = parsed.prototypes[index].constants.find(c => JSON.stringify(c.array) === JSON.stringify(row));
original.array[5] = 0;
if (JSON.stringify(parsed) !== JSON.stringify(checked)) throw new Error('Unexpected client table change');
fs.writeFileSync(output, bytes, { flag: 'wx' });
