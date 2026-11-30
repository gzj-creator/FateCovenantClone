import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGameCodec, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { createLineFirstRechargeService } from '../game/line-first-recharge-service.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';

const codec = createGameCodec(), tables = readGameTables();
const capture = JSON.parse(fs.readFileSync(new URL('../fixtures/login-modules.seed.json', import.meta.url)));
const NOW = Date.parse('2026-10-31T10:30:00Z');
const CREATED_AT = Date.parse('2026-10-29T21:30:00Z') / 1000;

test('login backfills a previously committed linear first-recharge order into module 547', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-line-first-backfill-'));
  const databasePath = path.join(directory, 'game.sqlite');
  const seed = () => ({
    version: 1, roleId: 100001, serverId: 1, createdAt: CREATED_AT,
    modules: structuredClone(capture.privateFlows.find(flow => flow.messageId === 'game:tcp-69:s2c:103').decoded[2]),
    rolePb: codec.pack('to_client_role_info', { level: 9, nick_name: Buffer.from('Backfill Test') }).toString('base64'),
    guides: {}, lineups: null
  });
  let store = createGameStore({ databasePath, seed, codec, serverOpenedAt: CREATED_AT });
  const make = () => createLineFirstRechargeService({ store, codec, tables, now: () => NOW });
  let service = make();
  t.after(() => { store.close(); fs.rmSync(directory, { recursive: true, force: true }); });

  store.transaction((model, db) => {
    db.prepare('INSERT INTO local_wallets(account_id,role_id) VALUES (?,?)').run('local-1', model.state.roleId);
    db.prepare('INSERT INTO roles(role_id,server_id,created_at,profile_json,metadata_json) VALUES (?,?,?,?,?)')
      .run(100002, 1, CREATED_AT, '{}', '{}');
    db.prepare('INSERT INTO local_wallets(account_id,role_id) VALUES (?,?)').run('local-2', 100002);
    db.prepare('INSERT INTO recharge_orders(order_id,account_id,request_id,product_id,price_cents,payload_json,created_at,acknowledged) VALUES (?,?,?,?,?,?,?,?)')
      .run('other-role-line-first', 'local-2', 'other-request', 600078, 600, '{}', '2026-10-29T10:30:00.000Z', 1);
    db.prepare('INSERT INTO recharge_orders(order_id,account_id,request_id,product_id,price_cents,payload_json,created_at,acknowledged) VALUES (?,?,?,?,?,?,?,?)')
      .run('older-group-line-first', 'local-1', 'older-request', 600078, 600, '{}', '2026-09-01T10:30:00.000Z', 1);
  });

  service.ensureLoginState();
  let info = codec.unpack('pb_line_first_recharge', rawBinary(new Map(store.state().modules.value).get(547)));
  assert.equal(String(info.tid), '31');
  assert.equal(info.buy_list.length, 0);

  store.transaction((model, db) => {
    db.prepare('INSERT INTO recharge_orders(order_id,account_id,request_id,product_id,price_cents,payload_json,created_at,acknowledged) VALUES (?,?,?,?,?,?,?,?)')
      .run('historical-line-first', 'local-1', 'historical-request', 600078, 600, '{}', '2026-10-30T10:30:00.000Z', 1);
  });
  service.ensureLoginState();
  info = codec.unpack('pb_line_first_recharge', rawBinary(new Map(store.state().modules.value).get(547)));
  assert.equal(String(info.tid), '32');
  assert.equal(String(info.choose_tid), '3102');
  assert.deepEqual(info.buy_list.map(entry => [String(entry.tid), String(entry.choose_tid)]), [['31', '3101']]);
  assert.equal(Number(info.buy_list[0].buy_time), Date.parse('2026-10-30T10:30:00.000Z') / 1000);

  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    info.buy_list[0].rev_bin = Buffer.from([0x40]);
    modules.set(547, serializedBinary(codec.pack('pb_line_first_recharge', info)));
    model.state.modules.value = [...modules];
  });
  store.close();
  store = createGameStore({ databasePath, seed, codec, serverOpenedAt: CREATED_AT });
  service = make();
  service.ensureLoginState();
  info = codec.unpack('pb_line_first_recharge', rawBinary(new Map(store.state().modules.value).get(547)));
  assert.equal(info.buy_list.length, 1);
  assert.deepEqual(Buffer.from(info.buy_list[0].rev_bin, 'base64'), Buffer.from([0x40]));
});


test('relogin repairs a pre-creation window from first clear and keeps its real expiry', t => {
  const createdAt = Date.parse('2026-11-28T10:02:21Z') / 1000;
  const clearedAt = Date.parse('2026-11-29T12:59:27Z');
  let now = clearedAt + 86400000;
  const fixture = createGameFixture(t, codec, {
    seed: { createdAt }, serverOpenedAt: createdAt - 3600, now: () => now
  });
  const make = () => createLineFirstRechargeService({ store: fixture.store, codec, tables, now: () => now });
  let service = make();
  assert.equal(Number(readStage().end_time), 1795320238, 'reproduce the captured window');
  fixture.store.transaction((model, db) => {
    db.prepare('INSERT INTO reward_claims VALUES (?,?,?,?)')
      .run(model.state.roleId, 'mission_first_clear', '30203', new Date(clearedAt).toISOString());
  });

  function readStage() {
    return codec.unpack('pb_line_first_recharge', rawBinary(new Map(fixture.store.state().modules.value).get(547)));
  }
  service.ensureLoginState();
  const repaired = readStage();
  assert.equal(repaired.tid, '31');
  assert.equal(Number(repaired.open_time), clearedAt / 1000);
  assert.equal(Number(repaired.end_time) - Number(repaired.open_time), 28 * 86400);
  assert.deepEqual(repaired.buy_list, []);

  now = Number(repaired.end_time) * 1000;
  fixture.open();
  service = make();
  assert.equal(service.ensureLoginState().changed, false);
  assert.deepEqual(readStage(), repaired);
  assert.throws(() => service.execute(102101, [3101]), error => error.code === 309);
});

test('the realm opening fixes the group and a finite group closes new sales at its configured end', t => {
  const group = tables.LineFirstRechargeGroup.get(3);
  const openedAt = Number(group.end_time) - 86400;
  const endsAt = Number(group.end_time);
  let now = (endsAt - 1) * 1000;
  const fixture = createGameFixture(t, codec, { seed: { createdAt: openedAt }, serverOpenedAt: openedAt, now: () => now });
  const service = createLineFirstRechargeService({ store: fixture.store, codec, tables, now: () => now });
  const opened = service.ensureLoginState();
  assert.equal(opened.info.tid, 21);
  assert.equal(Number(opened.info.end_time), endsAt);
  assert.doesNotThrow(() => service.execute(102101, [2101]));

  now = endsAt * 1000;
  const closed = service.ensureLoginState();
  assert.equal(closed.info.tid, 21);
  assert.equal(closed.changed, false);
  assert.throws(() => service.execute(102101, [2101]), error => error.code === 309);
});
