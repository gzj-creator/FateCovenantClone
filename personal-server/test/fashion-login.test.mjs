import test from 'node:test';
import assert from 'node:assert/strict';
import protobuf from 'protobufjs';
import { createGameCodec } from '../protocol/game-codec.mjs';
import {
  fashionMaxLevel,
  hasFashionLevelConfig,
  projectFashionLoginModule
} from '../game/fashion-login.mjs';

const codec = createGameCodec();
const schema = 'pb_fashion_data';

test('fashion login resets only positive levels of known base styles, including unworn ones', () => {
  const state = Buffer.from([0, 16, 255]);
  const info_list = [{ id: 11, lv: 1 }, { id: 24, lv: 3 }, { id: 25, lv: 5 }, { id: 999, lv: 2 }];
  const bytes = codec.pack(schema, { cur_id: 25, state, info_list });
  const projected = projectFashionLoginModule(bytes, codec);
  const result = codec.unpack(schema, projected);
  assert.equal(result.cur_id, 25);
  assert.deepEqual(Buffer.from(result.state, 'base64'), state);
  assert.deepEqual(result.info_list.map(({ id, lv = 0 }) => ({ id, lv })), [
    { id: 11, lv: 0 }, { id: 24, lv: 0 }, { id: 25, lv: 5 }, { id: 999, lv: 2 }
  ]);
  assert.deepEqual(codec.unpack(schema, bytes).info_list, info_list);
  assert.equal(projectFashionLoginModule(projected, codec), projected);
});

test('fashion login leaves empty, clean and unreadable snapshots byte-identical', () => {
  const valid = codec.pack(schema, { cur_id: 25, info_list: [{ id: 25, lv: 10 }, { id: 11, lv: 0 }] });
  for (const bytes of [Buffer.alloc(0), valid, Buffer.from([255])]) {
    assert.equal(projectFashionLoginModule(bytes, codec), bytes);
  }
});

test('fashion login keeps unknown protobuf fields when it projects a level', () => {
  const bytes = Buffer.from('080b120200101a06080b10014807282a', 'hex');
  const projected = projectFashionLoginModule(bytes, codec);
  const reader = protobuf.Reader.create(projected);
  reader.discardUnknown = false;
  const result = codec.root.lookupType(schema).decode(reader);
  assert.equal(result.info_list[0].lv, 0);
  assert.deepEqual(result.info_list[0].$unknowns, [Buffer.from([0x48, 0x07])]);
  assert.deepEqual(result.$unknowns, [Buffer.from([0x28, 0x2a])]);
});

test('fashion level helpers match FashionTable.Lv authority', () => {
  assert.equal(hasFashionLevelConfig(1), false);
  assert.equal(hasFashionLevelConfig(11), false);
  assert.equal(fashionMaxLevel(11), 0);
  assert.equal(hasFashionLevelConfig(25), true);
  assert.equal(fashionMaxLevel(25), 10);
});
