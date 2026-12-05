import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGameCodec } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { createRoleService } from '../game/role-service.mjs';
import { createLineupService } from '../game/lineup-service.mjs';
import { consumeResources, grantResources } from '../game/resources.mjs';
import { MISSION_ENERGY_TID } from '../game/energy.mjs';
import { currentTaskProgress } from '../game/task-service.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const heroTables = readHeroTables();
const attributeTables = readAttributeTables();
const capture = JSON.parse(fs.readFileSync(new URL('../fixtures/login-modules.seed.json', import.meta.url)));

function setupStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-fg-en-tw-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const seed = () => ({
    version: 1, roleId: 100001, serverId: 1, createdAt: 1700000000,
    modules: structuredClone(capture.privateFlows.find(x => x.messageId === 'game:tcp-69:s2c:103').decoded[2]),
    rolePb: codec.pack('to_client_role_info', { level: 15, nick_name: Buffer.from('Local Test') }).toString('base64'),
    guides: {}, lineups: null
  });
  const store = createGameStore({ databasePath: path.join(dir, 'game.sqlite'), seed, codec });
  t.after(() => store.close());
  return { dir, store };
}

test('FG1: 1304 accepts [kind, tid], multi-slot figure arrays, default frame 200108, and owned hero heads', async t => {
  const { store } = setupStore(t);
  const roleService = createRoleService({ store, codec, tables, heroTables, attributeTables });

  // 1. [kind, tid] shape with default frame 200108 succeeds instead of reading kind=2 as tid
  const wearFrame = await roleService.execute(1304, { etf: [2, 200108] });
  const simple1 = codec.unpack('pb_figure_simple_info', wearFrame.data);
  assert.equal(String(simple1.frame_info.tid), '200108');

  // 2. Multi-element [head, frame, title, bubble] shape updates all provided slots
  const wearMulti = await roleService.execute(1304, { etf: [100108, 200108, 0, 0] });
  const simple2 = codec.unpack('pb_figure_simple_info', wearMulti.data);
  assert.equal(String(simple2.head_info.tid), '100108');
  assert.equal(String(simple2.frame_info.tid), '200108');
});

test('EN1: consuming mission energy (100012900) increments CountStatistics slot 62 id 1 for TaskType 1203', t => {
  const { store } = setupStore(t);
  const nowMs = 1796448000 * 1000;
  const energyTid = Number(MISSION_ENERGY_TID);
  store.transaction(model => {
    grantResources(model, [[energyTid, 50]], tables, { codec });
  });
  const before = currentTaskProgress(store.read(), { task_type: 1203 }, codec, tables);
  store.transaction(model => {
    consumeResources(model, [[energyTid, 10]], 301, { codec, tables, now: nowMs });
  });
  const after = currentTaskProgress(store.read(), { task_type: 1203 }, codec, tables);
  assert.equal(after - before, 10, 'consuming 10 energy must advance TaskType 1203 progress by 10');
});

test('TW1: 208 EDIT_PLAY_LINEUP accepts any configured LineupTable.Type (e.g. tower lineup type 26) even if not pre-seeded', t => {
  const { store } = setupStore(t);
  const lineupService = createLineupService({ store, codec });
  const current = store.read();
  const baseTeam = current.playLineups[0].team_list[0];
  assert.equal(current.playLineups.some(l => Number(l.type) === 26), false, 'type 26 is not pre-seeded');

  const res = lineupService.execute(208, {
    lineup_list: [{ type: 26, team_list: [structuredClone(baseTeam)] }]
  });
  assert.equal(res.value.lineup_list.length, 1);
  assert.equal(store.read().playLineups.some(l => Number(l.type) === 26), true);

  // Unknown non-table lineup type 99999 still rejects with 51552
  assert.throws(
    () => lineupService.execute(208, { lineup_list: [{ type: 99999, team_list: [structuredClone(baseTeam)] }] }),
    error => error.code === 51552
  );
});
