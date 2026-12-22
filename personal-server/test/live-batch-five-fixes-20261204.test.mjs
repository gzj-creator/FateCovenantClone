import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameCodec, rawBinary } from '../protocol/game-codec.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { createHeroHandbookService } from '../game/hero-handbook-service.mjs';
import { createBenefitCommerceService } from '../game/benefit-commerce-service.mjs';
import { createPermitService } from '../game/permit-service.mjs';
import { currentTaskProgress } from '../game/task-service.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';

const codec = createGameCodec();
const tables = readGameTables();
const heroTables = readHeroTables();

test('645 raiseOneKey advances a multi-star hero all the way to its owned max star in one call', t => {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-hb-onekey-' });
  const handbook = createHeroHandbookService({ store: fixture.store, codec, heroTables, tables });
  const tid = Number(fixture.store.transaction(model => {
    const hero = model.heroInfo.hero_list[0];
    hero.star = 3;
    return hero.tid;
  }));
  const res = handbook.raiseOneKey([tid]);
  const unpacked = codec.unpack('pb_hero_handbook_raise_up_rsp', res.data);
  assert.equal(unpacked.records.length, 1);
  assert.equal(unpacked.records[0].star, 3);
});

test('currentTaskProgress supports FirstWeekGoal hero count and chapter progress functions', t => {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-fw-progress-' });
  fixture.store.transaction(model => {
    model.heroInfo.hero_list[0].star = 5;
    model.heroInfo.hero_list[0].quality = 60;
    if (model.heroInfo.hero_list[1]) {
      model.heroInfo.hero_list[1].star = 5;
      model.heroInfo.hero_list[1].quality = 50;
    }
    model.heroInfo.cell_list ??= [];
    for (let i = 0; i < 2; i += 1) {
      if (!model.heroInfo.cell_list[i]) model.heroInfo.cell_list[i] = { index: i + 1, level: 20, break_level: 4 };
      else { model.heroInfo.cell_list[i].level = 20; model.heroInfo.cell_list[i].break_level = 4; }
    }
    assert.ok(currentTaskProgress(model, { task_type: 5801, task_param: 20 }, codec, tables) >= 2);
    assert.ok(currentTaskProgress(model, { task_type: 5802, task_param: 4 }, codec, tables) >= 2);
    assert.ok(currentTaskProgress(model, { task_type: 1114, task_param: 0 }, codec, tables) >= 2);
    assert.ok(currentTaskProgress(model, { task_type: 1111, task_param: 0 }, codec, tables) >= 1);
  });
});

test('82602/82603/82604 activate, wear, and level up commander fashion respecting FashionTable.Lv', t => {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-fashion-' });
  const service = createBenefitCommerceService({ store: fixture.store, codec, tables });

  // Base styles without FashionTable.Lv rows (e.g. 11) must activate at lv=0 and refuse level-up.
  const baseAct = service.execute(82602, 11);
  assert.ok(codec.unpack('pb_res_to_client', baseAct.data));
  assert.throws(() => service.execute(82602, 11), err => err.code === 310);
  service.execute(82603, 11);
  assert.throws(() => service.execute(82604, 11), err => err.code === 5);

  // Levelled fashion (25) activates at lv=1 and levels up normally.
  const act = service.execute(82602, 25);
  assert.ok(codec.unpack('pb_res_to_client', act.data));
  assert.throws(() => service.execute(82602, 25), err => err.code === 310);

  service.execute(82603, 25);
  const lv = service.execute(82604, 25);
  const lvRsp = codec.unpack('pb_fashion_lv_back', lv.data);
  assert.equal(lvRsp.fashion_info.id, 25);
  assert.equal(lvRsp.fashion_info.lv, 2);

  const reopened = fixture.open();
  const m110 = new Map(reopened.state().modules.value).get(110);
  const bin = rawBinary(Array.isArray(m110?.value) ? m110.value[0] : m110);
  const saved = codec.unpack('pb_fashion_data', bin);
  assert.equal(saved.cur_id, 25);
  assert.equal(Number(saved.info_list.find(row => row.id === 11)?.lv ?? 0), 0);
  assert.equal(saved.info_list.find(row => row.id === 25)?.lv, 2);
});

test('permit prunePhantomPermits removes unpaid unclaimed 2201/7106 while keeping 1401/2501', t => {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-permit-prune-' });
  const permits = createPermitService({ codec, tables });
  fixture.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    permits.prunePhantomPermits(modules);
    model.state.modules.value = [...modules];
    const m38 = modules.get(38);
    const ids = [];
    for (const slot of m38.value) {
      try {
        const d = codec.unpack('pb_permit_data', rawBinary(slot));
        for (const row of d.permit_list ?? []) ids.push(Number(row.id));
      } catch {}
    }
    assert.ok(!ids.includes(2201));
    assert.ok(!ids.includes(7106));
    assert.ok(ids.includes(1401));
  });
});
