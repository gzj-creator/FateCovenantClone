import assert from 'node:assert/strict';
import test from 'node:test';
import { createGameCodec, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';
import { createPetService } from '../game/pet-service.mjs';
import { createTreasureService } from '../game/treasure-service.mjs';
import { createElvesService } from '../game/elves-service.mjs';
import { createElvesBeadService } from '../game/elves-bead-service.mjs';
import { createWarRuneService } from '../game/war-rune-service.mjs';
import { createMuseumService } from '../game/museum-service.mjs';
import { createDevelopExtraService } from '../game/develop-extra-service.mjs';
import { createLeaderEquipDevelopService } from '../game/leader-equip-develop-service.mjs';
import { createEquipService } from '../game/equip-service.mjs';
import { readEquipTables } from '../config/equip-tables.mjs';

const codec = createGameCodec();

function addResource(store, tid, num, group = 1) {
  store.transaction(model => {
    const groups = new Map(model.state.modules.value).get(6).value;
    while (groups.length <= group) groups.push({ value: [], improper: false });
    const entry = groups[group].value.length;
    groups[group].value.push(serializedBinary(Buffer.alloc(0)));
    model.resources.set(String(tid), { tid: String(tid), num: String(num), location: [6, group, entry] });
  });
}

function moduleData(store, moduleId, schema) {
  const module = new Map(store.state().modules.value).get(moduleId);
  const target = Array.isArray(module?.value) ? module.value[0] : module;
  const bytes = rawBinary(target);
  return bytes.length ? codec.unpack(schema, bytes) : {};
}

function editModule(store, moduleId, schema, mutate) {
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const module = modules.get(moduleId);
    const slotted = Array.isArray(module?.value);
    const target = slotted ? module.value[0] : module;
    const bytes = rawBinary(target);
    const data = bytes.length ? codec.unpack(schema, bytes) : {};
    mutate(data);
    if (slotted) {
      module.value[0] = serializedBinary(codec.pack(schema, data));
      modules.set(moduleId, module);
    } else {
      modules.set(moduleId, serializedBinary(codec.pack(schema, data)));
    }
    model.state.modules.value = [...modules];
  });
}

function writeDevelopState(store, module, value) {
  store.transaction((model, db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS develop_module_state (
      role_id TEXT NOT NULL,
      module TEXT NOT NULL,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (role_id, module)
    )`);
    db.prepare(`INSERT INTO develop_module_state (role_id, module, payload, updated_at)
      VALUES (?,?,?,?) ON CONFLICT(role_id,module) DO UPDATE SET
      payload=excluded.payload, updated_at=excluded.updated_at`)
      .run(String(model.state.roleId), module, JSON.stringify(value), new Date().toISOString());
  });
}

function readDevelopState(store, module) {
  return store.transaction((model, db) => JSON.parse(db.prepare(
    'SELECT payload FROM develop_module_state WHERE role_id=? AND module=?'
  ).get(String(model.state.roleId), module).payload));
}

function setup(t, prefix) {
  const fixture = createGameFixture(t, codec, { prefix });
  return { get store() { return fixture.store; }, reopen: () => fixture.open() };
}

test('pet 90731 combines a pet with its chip and survives reopen', t => {
  const env = setup(t, 'fc-pet-');
  addResource(env.store, 100114, 10);
  const service = createPetService({ store: env.store, codec });
  const result = service.execute(90731, 100113);
  const body = codec.unpack('pb_rsp_pet_develop', result.data);
  assert.equal(Number(body.pet.tid), 100113);
  assert.equal(body.res_change.changes[0].tid, '100114');
  const reopened = env.reopen();
  const data = moduleData(reopened, 158, 'pb_pet_develop_data');
  assert.equal(data.pets.length, 1);
  assert.equal(Number(data.pets[0].tid), 100113);
  assert.throws(() => createPetService({ store: reopened, codec }).execute(90731, 100113), error => error.code === 1);
});

test('pet 90734 level-up enforces the cap and rejects a short wallet', t => {
  const env = setup(t, 'fc-pet-level-');
  addResource(env.store, 100114, 10);
  const service = createPetService({ store: env.store, codec });
  service.execute(90731, 100113);
  const result = service.execute(90734, { pet_tid: 100113, level_count: 2 });
  const body = codec.unpack('pb_rsp_pet_develop', result.data);
  assert.equal(Number(body.pet.level), 3);
  assert.throws(() => service.execute(90734, { pet_tid: 100113, level_count: 8 }), error => error.code === 301);
  assert.throws(() => service.execute(90734, { pet_tid: 100113, level_count: 100 }), error => error.code === 305);
});

test('treasure 93301 spends the treasure chip and records the star', t => {
  const env = setup(t, 'fc-treasure-');
  addResource(env.store, 10130117, 5);
  editModule(env.store, 534, 'pb_treasure_data', data => {
    data.treasure_list = [{ tid: 130117, star: 0, quality: 1, chip_num: 1 }];
  });
  const service = createTreasureService({ store: env.store, codec });
  const body = codec.unpack('pb_treasure_star_ret', service.execute(93301, 130117).data);
  assert.equal(Number(body.card.star), 1);
  assert.equal(moduleData(env.store, 534, 'pb_treasure_data').treasure_list[0].star, 1);
});

test('elf star-up and bead level-up mutate their login modules', t => {
  const env = setup(t, 'fc-elves-');
  addResource(env.store, 100121, 10);
  addResource(env.store, 1000122, 10);
  editModule(env.store, 538, 'pb_elves_develop', data => {
    data.elves = [{ tid: 100120, star: 0, talent_pages: [], beads_slots: [] }];
  });
  editModule(env.store, 539, 'pb_elves_bead_data', data => {
    data.elves_beads = [{ tid: '1000122', uid: '1', level: 1, star: 0 }];
    data.max_uid = 1;
  });
  const elves = createElvesService({ store: env.store, codec });
  const star = codec.unpack('pb_elves_develop_rsp', elves.execute(93701, { elves_tid: 100120 }).data);
  assert.equal(Number(star.elves.star), 1);
  const beads = createElvesBeadService({ store: env.store, codec });
  const level = codec.unpack('pb_bead_develop_rsp', beads.execute(93751, { bead_uid: 1, up_level: 2 }).data);
  assert.equal(Number(level.bead.level), 3);
  assert.throws(() => beads.execute(93751, { bead_uid: 9, up_level: 1 }), error => error.code === 5);
});

test('war rune activation, star-up and the state table survive reopen', t => {
  const env = setup(t, 'fc-warrune-');
  addResource(env.store, 151002, 10);
  const service = createWarRuneService({ store: env.store, codec, random: () => 0.5 });
  const active = codec.unpack('pb_war_rune_active_back', service.execute(83001, 2100116).data);
  assert.equal(active.grid.rune_tid, 2100116);
  const star = codec.unpack('pb_war_rune_up_star_back', service.execute(83007, 2100116).data);
  assert.equal(star.war_rune.star, 2);
  const attr = codec.unpack('pb_war_rune_random_attr_back', service.execute(83003, 2100116).data);
  assert.equal(attr.develop_list.length, 1);
  assert.equal(env.reopen().state().modules.value.length > 0, true);
  const reopened = createWarRuneService({ store: env.store, codec });
  assert.throws(() => reopened.execute(83001, 2100116), error => error.code === 1);
});

test('museum activation raises popularity and the tier award is idempotent', t => {
  const env = setup(t, 'fc-museum-');
  addResource(env.store, 100013000, 50);
  const service = createMuseumService({ store: env.store, codec });
  const activated = service.execute(85702, { pb_museum_req_list: [{ tid: 100013000, num: 10 }] });
  assert.equal(codec.unpack('pb_res_to_client', activated.data).changes[0].tid, '100013000');
  service.execute(85701, 1);
  assert.throws(() => service.execute(85701, 1), error => error.code === 1);
  assert.throws(() => service.execute(85701, 5), error => error.code === 305);
});

test('badge, divine embryo and energy burst commands keep idempotent state', t => {
  const env = setup(t, 'fc-extra-');
  addResource(env.store, 10001, 2);
  const service = createDevelopExtraService({ store: env.store, codec });
  const badge = codec.unpack('pb_badge_role', service.execute(104201, { tid_list: [10001] }).data);
  assert.equal(Number(badge.badge_pages[0].badges[0].tid), 10001);
  assert.throws(() => service.execute(104201, { tid_list: [10001] }), error => error.code === 1);
  const embryo = codec.unpack('pb_divine_embryo_data', service.execute(102201, 151310111).data);
  assert.equal(Number(embryo.select_id), 151310111);
  service.execute(91001, 1);
  assert.throws(() => service.execute(91001, 1), error => error.code === 1);
  const play = codec.unpack('pb_pet_play', service.execute(90902, undefined).data);
  assert.equal(Number(play.map_index), 2);
});

test('leader-equipment star-up consumes cost uids from the bag', t => {
  const env = setup(t, 'fc-leader-');
  editModule(env.store, 175, 'pb_leader_equips_data', data => {
    data.slots = [{ type: 1, level: 1, equip: { tid: '1007', uid: '11', star: 0, level: 1 } }];
    data.equip_list = [{ tid: '1008', uid: '12', star: 0, level: 1 }];
    data.max_uid = '12';
  });
  const service = createLeaderEquipDevelopService({ store: env.store, codec });
  const body = codec.unpack('pb_leader_equip_back', service.execute(98403, { uid: 11, cost_uid_list: [12] }).data);
  assert.equal(Number(body.equip.star), 1);
  const data = moduleData(env.store, 175, 'pb_leader_equips_data');
  assert.equal(data.equip_list.length, 0);
  assert.equal(Number(data.slots[0].equip.star), 1);
});

test('leader-equipment int64 uid selection distinguishes adjacent values above 2^53', t => {
  const env = setup(t, 'fc-leader-int64-');
  const adjacent = '9007199254740992', target = '9007199254740993';
  editModule(env.store, 175, 'pb_leader_equips_data', data => {
    data.slots = [];
    data.equip_list = [
      { tid: '1008', uid: adjacent, star: 0, level: 1 },
      { tid: '1008', uid: target, star: 0, level: 1 }
    ];
    data.max_uid = target;
  });
  const service = createLeaderEquipDevelopService({ store: env.store, codec });
  const request = service.decode(98403, codec.pack('pb_leader_equip_up_star_req', {
    uid: target, cost_uid_list: [adjacent]
  }));
  const body = codec.unpack('pb_leader_equip_back', service.execute(98403, request).data);
  assert.equal(body.equip.uid, target);
  assert.equal(body.equip.star, 1);
  const data = moduleData(env.store, 175, 'pb_leader_equips_data');
  assert.deepEqual(data.equip_list.map(row => [row.uid, row.star]), [[target, 1]]);
});

test('pet core int64 uid chains keep adjacent selections, allocation and reopen exact', t => {
  const env = setup(t, 'fc-pet-core-int64-');
  const adjacent = '9007199254740992', target = '9007199254740993';
  editModule(env.store, 158, 'pb_pet_develop_data', data => {
    data.pets = [{ tid: '100113', star: 0, level: 1, quality: 1, book_level: 0, break_level: 0, promote_lv: 0, equip_items: [], equips: [], is_mutant: false }];
  });
  writeDevelopState(env.store, 'pet_equips', {
    maxUid: target,
    items: [
      { uid: adjacent, tid: '344002', star: 0 },
      { uid: target, tid: '344002', star: 0 }
    ]
  });

  let service = createPetService({ store: env.store, codec });
  const starRequest = service.decode(90742, codec.pack('pb_pet_equip_star_up', {
    pet_tid: 100113, equip_up_uid: target, equip_uid_list: [adjacent]
  }));
  const starBody = codec.unpack('pb_pet_equip_star_up_back', service.execute(90742, starRequest).data);
  assert.equal(starBody.pet.tid, '100113');
  assert.deepEqual(readDevelopState(env.store, 'pet_equips'), {
    maxUid: target,
    items: [{ uid: target, tid: '344002', star: 1 }]
  });

  const combineRequest = service.decode(90736, codec.pack('pb_req_combine_equip', {
    combine_equips: [{ cost_equips: [target] }]
  }));
  const combineBody = codec.unpack('pb_rsp_pet_equip', service.execute(90736, combineRequest).data);
  assert.deepEqual(combineBody.new_equips, ['9007199254740994']);

  env.reopen();
  service = createPetService({ store: env.store, codec });
  assert.deepEqual(readDevelopState(env.store, 'pet_equips'), {
    maxUid: '9007199254740994',
    items: [{ uid: '9007199254740994', tid: '344002', star: 0 }]
  });
});

test('pet core allocation refuses int64 overflow and rolls the whole command back', t => {
  const env = setup(t, 'fc-pet-core-overflow-');
  editModule(env.store, 158, 'pb_pet_develop_data', data => {
    data.pets = [{ tid: '100113', star: 0, level: 1, quality: 1, book_level: 0, break_level: 0, promote_lv: 0, equip_items: [], equips: [], is_mutant: false }];
  });
  const atMax = { maxUid: '9223372036854775807', items: [{ uid: '9223372036854775807', tid: '344002', star: 0 }] };
  writeDevelopState(env.store, 'pet_equips', atMax);
  const service = createPetService({ store: env.store, codec });
  const request = service.decode(90736, codec.pack('pb_req_combine_equip', {
    combine_equips: [{ cost_equips: ['9223372036854775807'] }]
  }));
  const moduleBefore = moduleData(env.store, 158, 'pb_pet_develop_data');
  assert.throws(() => service.execute(90736, request), error => error.code === 305);
  assert.deepEqual(readDevelopState(env.store, 'pet_equips'), atMax);
  assert.deepEqual(moduleData(env.store, 158, 'pb_pet_develop_data'), moduleBefore);
});

test('equip 1008 converts exchange rows and 1009 batch-refines module 12 equips', t => {
  const env = setup(t, 'fc-equip-ext-');
  const tables = readEquipTables();
  addResource(env.store, 155002, 100);
  addResource(env.store, 17002, 10000);
  env.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const existing = modules.get(12);
    const slot1 = existing?.value?.[1] ?? serializedBinary(codec.pack('pb_role_equip_res', { equips: [] }));
    modules.set(12, {
      value: [serializedBinary(codec.pack('pb_role_equip', {
        equips: [{ id: 1, tid: 10103, level: 1, level_exp: 0, inscription: 0, refine: 0, refine_exp: 0, random_develop_cost: [] }]
      })), slot1],
      improper: Boolean(existing?.improper ?? false)
    });
    model.state.modules.value = [...modules];
  });
  const service = createEquipService({ store: env.store, codec, tables });
  const exchanged = codec.unpack('pb_res_to_client', service.execute(1008, { exchanges: [{ src: 155002, num: 10, dst: 156002 }] }).data);
  assert.ok(exchanged.changes.some(change => change.tid === '156002'));
  assert.throws(() => service.execute(1007, { equip_id: 1 }), error => error.code === 305);
  const batch = codec.unpack('pb_equip_refine_one_key_batch_rsp', service.execute(1009, {}).data);
  assert.equal(batch.equips.length, 1);
  assert.equal(Number(batch.equips[0].refine), 1);
});

test('pet 90740 handbook upgrade consumes no chips, jumps UR/SP to init_star=5 in one click, and tracks star/quality ladder', t => {
  const env = setup(t, 'fc-pet-book-');
  editModule(env.store, 158, 'pb_pet_develop_data', data => {
    data.pets = [
      { tid: '500113', star: 5, level: 1, quality: 70, book_level: 0, book_quality: 70, break_level: 0, promote_lv: 0, equip_items: [], equips: [], is_mutant: false },
      { tid: '100113', star: 6, level: 1, quality: 60, book_level: 4, book_quality: 30, break_level: 0, promote_lv: 0, equip_items: [], equips: [], is_mutant: false },
      { tid: '400113', star: 12, level: 1, quality: 60, book_level: 10, book_quality: 60, break_level: 0, promote_lv: 0, equip_items: [], equips: [], is_mutant: false }
    ];
  });
  const service = createPetService({ store: env.store, codec });
  // SP pet (quality=70, init_star=5) jumps book_level 0 -> 5 in a single click (no nonexistent 1..4 rows)
  const spRsp = codec.unpack('pb_pet_book_rsp', service.execute(90740, 500113).data);
  assert.equal(Number(spRsp.pet.book_level), 5);
  assert.equal(Number(spRsp.pet.book_quality), 70);
  assert.throws(() => service.execute(90740, 500113), error => error.code === 305);

  // R pet walks (30,4)->(30,5)->(40,5)->(50,5)->(60,6) with 0 chips
  assert.equal(Number(codec.unpack('pb_pet_book_rsp', service.execute(90740, 100113).data).pet.book_level), 5);
  assert.equal(Number(codec.unpack('pb_pet_book_rsp', service.execute(90740, 100113).data).pet.book_quality), 40);
  assert.equal(Number(codec.unpack('pb_pet_book_rsp', service.execute(90740, 100113).data).pet.book_quality), 50);
  const urJump = codec.unpack('pb_pet_book_rsp', service.execute(90740, 100113).data).pet;
  assert.equal(Number(urJump.book_quality), 60);
  assert.equal(Number(urJump.book_level), 6);
  assert.throws(() => service.execute(90740, 100113), error => error.code === 305);

  // Star > 10 is no longer artificially capped at 10
  const highStarRsp = codec.unpack('pb_pet_book_rsp', service.execute(90740, 400113).data);
  assert.equal(Number(highStarRsp.pet.book_level), 11);

  // UR 1..5 stars (internal star 6..10): once pet is raised to star=10, each 90740 click lights 1 UR star (6..10)
  editModule(env.store, 158, 'pb_pet_develop_data', data => {
    const feiya = data.pets.find(p => Number(p.tid) === 500113);
    feiya.star = 10;
  });
  for (let expected = 6; expected <= 10; expected += 1) {
    const rsp = codec.unpack('pb_pet_book_rsp', service.execute(90740, 500113).data);
    assert.equal(Number(rsp.pet.book_level), expected);
  }
  assert.throws(() => service.execute(90740, 500113), error => error.code === 305);

  const reopened = env.reopen();
  const pets = moduleData(reopened, 158, 'pb_pet_develop_data').pets;
  assert.equal(Number(pets.find(p => Number(p.tid) === 500113).book_level), 10);
  assert.equal(Number(pets.find(p => Number(p.tid) === 100113).book_quality), 60);
  assert.equal(Number(pets.find(p => Number(p.tid) === 100113).book_level), 6);
  assert.equal(Number(pets.find(p => Number(p.tid) === 400113).book_level), 11);
});

test('elves 93703 handbook upgrade consumes no chips, jumps UR/SP to init_star=5 in one click, and tracks star/quality ladder', t => {
  const env = setup(t, 'fc-elves-book-');
  editModule(env.store, 538, 'pb_elves_develop', data => {
    data.elves = [
      { tid: '500120', star: 5, quality: 70, book_level: 0, book_quality: 70, talent_pages: [], beads_slots: [] },
      { tid: '100120', star: 5, quality: 50, book_level: 5, book_quality: 40, talent_pages: [], beads_slots: [] }
    ];
  });
  const service = createElvesService({ store: env.store, codec });
  const spBody = codec.unpack('pb_elves_develop_rsp', service.execute(93703, { elves_tid: 500120 }).data);
  assert.equal(Number(spBody.elves.book_level), 5);
  assert.equal(Number(spBody.elves.book_quality), 70);
  assert.equal(spBody.res_change?.changes?.length ?? 0, 0);
  assert.throws(() => service.execute(93703, { elves_tid: 500120 }), error => error.code === 305);

  const qualityRsp = codec.unpack('pb_elves_develop_rsp', service.execute(93703, { elves_tid: 100120 }).data);
  assert.equal(Number(qualityRsp.elves.book_quality), 50);
  assert.equal(qualityRsp.res_change?.changes?.length ?? 0, 0);
  assert.throws(() => service.execute(93703, { elves_tid: 100120 }), error => error.code === 305);

  const reopened = env.reopen();
  const elves = moduleData(reopened, 538, 'pb_elves_develop').elves;
  assert.equal(Number(elves.find(e => Number(e.tid) === 500120).book_level), 5);
  assert.equal(Number(elves.find(e => Number(e.tid) === 100120).book_quality), 50);
});

test('fantasy handbook 89001 consumes no chips and validates owned fantasy equip star', t => {
  const env = setup(t, 'fc-fantasy-book-');
  editModule(env.store, 518, 'pb_fantasy_equip_res', data => {
    data.equips = [{ tid: '434001', uid: '1', level: 1, star: 3, star_node: 0, break_level: 0, quality: 50, bless: [], level_exp: 0 }];
    data.raw_equips = [{ tid: 434003, num: 1 }];
    data.max_equip_id = 1;
  });
  const service = createDevelopExtraService({ store: env.store, codec });
  assert.throws(() => service.execute(89001, { tid: 999999 }), error => error.code === 5);

  for (let expected = 1; expected <= 3; expected += 1) {
    const body = codec.unpack('pb_fantasy_handbook_equip', service.execute(89001, { tid: 434001 }).data);
    assert.equal(Number(body.tid), 434001);
    assert.equal(Number(body.star), expected);
  }
  assert.throws(() => service.execute(89001, { tid: 434001 }), error => error.code === 305);

  const rawActivated = codec.unpack('pb_fantasy_handbook_equip', service.execute(89001, { tid: 434003 }).data);
  assert.equal(Number(rawActivated.star), 1);
  assert.throws(() => service.execute(89001, { tid: 434003 }), error => error.code === 305);

  env.reopen();
  assert.deepEqual(readDevelopState(env.store, 'fantasy_handbook'), {
    stars: [{ tid: 434001, star: 3 }, { tid: 434003, star: 1 }]
  });
});
