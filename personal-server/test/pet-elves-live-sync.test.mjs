import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGameCodec, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { grantResources, repairLegacyPetAndElvesInitStats } from '../game/resources.mjs';
import { createElvesService, ELVES_STARTER_TID } from '../game/elves-service.mjs';
import { createHundredDrawService } from '../game/hundred-draw-service.mjs';
import { readHundredDrawTables } from '../config/hundred-draw-tables.mjs';

const codec = createGameCodec();
const tables = { ...readGameTables(), Hero: readHeroTables().Hero };
const capture = JSON.parse(fs.readFileSync(new URL('../fixtures/login-modules.seed.json', import.meta.url)));

function setupStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-pet-live-sync-'));
  const seed = () => ({
    version: 1, roleId: 100001, serverId: 1, createdAt: 1700000000,
    modules: structuredClone(capture.privateFlows.find(x => x.messageId === 'game:tcp-69:s2c:103').decoded[2]),
    rolePb: codec.pack('to_client_role_info', { level: 30, nick_name: Buffer.from('Local Test') }).toString('base64'),
    guides: {}, lineups: null
  });
  const store = createGameStore({ databasePath: path.join(dir, 'game.sqlite'), seed, codec });
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, store };
}

test('PL2: first Feiya (500113) grant emits pb_pet new_bin with init_star=5/quality=70 and duplicates convert to 100x 500114 without diff_num=0', t => {
  const { store } = setupStore(t);

  // 1. First grant of SP pet 500113 (Feiya)
  let first;
  store.transaction(model => {
    first = grantResources(model, [[500113, 1]], tables, { codec });
  });
  const petChange = first.changes.find(c => c.tid === '500113');
  assert.ok(petChange, 'first pet grant must emit tid 500113 change');
  assert.equal(petChange.diff_num, '1');
  assert.equal(petChange.new_num, '1');
  assert.ok(petChange.new_bin?.length > 0, 'PetRes:ResChange requires pb_pet new_bin');
  const decodedPet = codec.unpack('pb_pet', Buffer.isBuffer(petChange.new_bin) ? petChange.new_bin : Buffer.from(petChange.new_bin, 'base64'));
  assert.equal(String(decodedPet.tid), '500113');
  assert.equal(Number(decodedPet.star), 5);
  assert.equal(Number(decodedPet.book_level), 5);
  assert.equal(Number(decodedPet.level), 1);
  assert.equal(Number(decodedPet.quality), 70);
  assert.equal(Number(decodedPet.book_quality), 70);

  // 2. Duplicate grant of 500113 must NOT emit tid=500113 diff_num=0 (which deletes pet on client)
  //    and must convert into 100x 500114 PetChip.
  let second;
  store.transaction(model => {
    second = grantResources(model, [[500113, 1]], tables, { codec });
  });
  assert.equal(second.changes.some(c => c.tid === '500113'), false, 'duplicate pet must never emit diff_num=0');
  const chipChange = second.changes.find(c => c.tid === '500114');
  assert.ok(chipChange, 'duplicate Feiya must emit 500114 chip change');
  assert.equal(chipChange.diff_num, '100');
  assert.equal(chipChange.new_num, '100');
  const decodedChip = codec.unpack('pb_res_obj', Buffer.isBuffer(chipChange.new_bin) ? chipChange.new_bin : Buffer.from(chipChange.new_bin, 'base64'));
  assert.equal(String(decodedChip.tid), '500114');
  assert.equal(String(decodedChip.num), '100');

  // 3. Same-batch 2 copies of another pet (R 100113 -> init_star=0, convert_chip=60)
  let batch;
  store.transaction(model => {
    batch = grantResources(model, [[100113, 2]], tables, { codec });
  });
  const rPetChange = batch.changes.find(c => c.tid === '100113');
  assert.ok(rPetChange?.new_bin?.length > 0);
  const decodedRPet = codec.unpack('pb_pet', Buffer.isBuffer(rPetChange.new_bin) ? rPetChange.new_bin : Buffer.from(rPetChange.new_bin, 'base64'));
  assert.equal(Number(decodedRPet.star ?? 0), 0);
  assert.equal(Number(decodedRPet.quality), 30);
  const rChipChange = batch.changes.find(c => c.tid === '100114');
  assert.equal(rChipChange?.diff_num, '60');
});

test('PL2: hundred-draw 117001 (actId 1102005 Feiya) returns pb_pet new_bin on first hit and 100x 500114 on second hit', t => {
  const { store } = setupStore(t);
  const service = createHundredDrawService({
    store,
    codec,
    tables,
    calendar: { mode: 'all-open' },
    now: () => 1796740800000,
    // Force guarantee / ontology hit by returning 0 (first row or guarantee)
    random: () => 0.999
  });
  // Grant enough draw tickets for act 1102005 (pool 102 guarantee triggers twice)
  const pool = readHundredDrawTables().Pool.get(102);
  const drawItem = Number(pool.draw_item);
  const guarantee = Number(pool.guarantee_total_draw_times) || 100;
  const batches = Math.ceil((guarantee * 2) / 10);
  store.transaction(model => {
    grantResources(model, [[drawItem, batches * 10]], tables, { codec });
  });

  // Draw until guarantee triggers twice
  let petHits = 0;
  let chipHits = 0;
  for (let i = 0; i < batches; i++) {
    const res = service.execute(117001, { act_id: 1102005, times: 10 });
    const rsp = codec.unpack('pb_hundred_act_draw_rsp', res.data);
    for (const c of rsp.res?.changes ?? []) {
      if (String(c.tid) === '500113') {
        petHits += 1;
        assert.equal(String(c.diff_num), '1', '117001 must never emit diff_num=0 for 500113');
        assert.ok(c.new_bin?.length > 0, '117001 500113 hit must carry pb_pet new_bin');
        const pet = codec.unpack('pb_pet', Buffer.isBuffer(c.new_bin) ? c.new_bin : Buffer.from(c.new_bin, 'base64'));
        assert.equal(String(pet.tid), '500113');
        assert.equal(Number(pet.star), 5);
        assert.equal(Number(pet.quality), 70);
      }
      if (String(c.tid) === '500114' && Number(c.diff_num) >= 100) {
        chipHits += 1;
      }
    }
  }
  assert.equal(petHits, 1, 'Feiya ontology should be granted once with pb_pet new_bin');
  assert.ok(chipHits >= 1, 'subsequent Feiya hit must convert to >=100x 500114 chips');
});

test('PL2: sibling *Res:ResChange live sync for elves, elvesBead, skin, and fantasyEquip', t => {
  const { store } = setupStore(t);

  let granted;
  store.transaction(model => {
    granted = grantResources(model, [
      [500120, 1],   // SP elf (init_star=5, quality=70)
      [1030922, 2],  // 2x elvesBead (separate uids)
      [157112, 1],   // skin (extra: pb_skin)
      [1202919, 1]   // fantasyEquip (extra: pb_fantasy_equip)
    ], tables, { codec });
  });

  // Elves
  const elfChange = granted.changes.find(c => c.tid === '500120');
  assert.equal(elfChange?.diff_num, '1');
  assert.ok(elfChange?.new_bin?.length > 0, 'ElvesRes:ResChange requires pb_elves new_bin');
  const decodedElf = codec.unpack('pb_elves', elfChange.new_bin);
  assert.equal(String(decodedElf.tid), '500120');
  assert.equal(Number(decodedElf.star), 5);
  assert.equal(Number(decodedElf.quality), 70);

  // Duplicate elf converts to chips and never emits diff_num=0
  let dupElf;
  store.transaction(model => {
    dupElf = grantResources(model, [[500120, 1]], tables, { codec });
  });
  assert.equal(dupElf.changes.some(c => c.tid === '500120'), false);
  assert.ok(dupElf.changes.some(c => c.tid === '500121' && Number(c.diff_num) > 0));

  // ElvesBead: 2 separate changes with distinct uids in pb_elves_bead new_bin
  const beadChanges = granted.changes.filter(c => c.tid === '1030922');
  assert.equal(beadChanges.length, 2);
  const beadUids = beadChanges.map(c => {
    assert.equal(c.diff_num, '1');
    const pb = codec.unpack('pb_elves_bead', c.new_bin);
    assert.equal(String(pb.tid), '1030922');
    return String(pb.uid);
  });
  assert.equal(new Set(beadUids).size, 2);

  // Skin: extra carries pb_skin
  const skinChange = granted.changes.find(c => c.tid === '157112');
  assert.ok(skinChange?.extra?.length > 0, 'SkinRes:ResChange requires pb_skin extra');
  const decodedSkin = codec.unpack('pb_skin', skinChange.extra);
  assert.equal(String(decodedSkin.id), '157112');
  assert.equal(Number(decodedSkin.num), 1);

  // FantasyEquip: extra carries pb_fantasy_equip
  const feChange = granted.changes.find(c => c.tid === '1202919');
  assert.ok(feChange?.extra?.length > 0, 'FantasyEquipRes:ResChange requires pb_fantasy_equip extra');
  const decodedFe = codec.unpack('pb_fantasy_equip', feChange.extra);
  assert.equal(String(decodedFe.tid), '1202919');
});

test('PL2: repairLegacyPetAndElvesInitStats upgrades legacy star=0 UR/SP pet and elf idempotently without downgrading higher stars', t => {
  const { store } = setupStore(t);
  store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const mod158 = modules.get(158);
    mod158.value[0] = serializedBinary(codec.pack('pb_pet_develop_data', {
      pets: [
        { tid: '100113', level: 1, quality: 30, book_quality: 30, star: 0 },
        { tid: '500113', level: 1, quality: 70, book_quality: 70, star: 0 },
        { tid: '400113', level: 10, quality: 60, book_quality: 60, star: 8, book_level: 5 }
      ],
      slots: []
    }));
    modules.set(538, serializedBinary(codec.pack('pb_elves_develop', {
      elves: [{ tid: '500120', star: 0 }],
      help_slots: []
    })));
    model.state.modules.value = [...modules];
  });

  let first;
  store.transaction(model => {
    first = repairLegacyPetAndElvesInitStats(model, tables, codec);
  });
  assert.equal(first.changed, true);
  assert.equal(first.repairedPets.length, 1);
  assert.equal(first.repairedPets[0].tid, 500113);
  assert.equal(first.repairedElves.length, 1);
  assert.equal(first.repairedElves[0].tid, 500120);

  const modules = new Map(store.state().modules.value);
  const pets = codec.unpack('pb_pet_develop_data', rawBinary(modules.get(158).value[0])).pets;
  assert.equal(Number(pets.find(p => String(p.tid) === '500113').star), 5);
  assert.equal(Number(pets.find(p => String(p.tid) === '500113').book_level), 5);
  assert.equal(Number(pets.find(p => String(p.tid) === '400113').star), 8);
  assert.equal(Number(pets.find(p => String(p.tid) === '400113').book_level), 5);
  assert.equal(Number(pets.find(p => String(p.tid) === '100113').star ?? 0), 0);

  const elves = codec.unpack('pb_elves_develop', rawBinary(modules.get(538))).elves;
  assert.equal(Number(elves.find(e => String(e.tid) === '500120').star), 5);
  assert.equal(Number(elves.find(e => String(e.tid) === '500120').book_level), 5);
  assert.equal(Number(elves.find(e => String(e.tid) === '500120').quality), 70);

  let second;
  store.transaction(model => {
    second = repairLegacyPetAndElvesInitStats(model, tables, codec);
  });
  assert.equal(second.changed, false);
});

test('EL1: ensureStarterElf grants starter elf 100120 (球球) idempotently into module 538', t => {
  const { store } = setupStore(t);
  const service = createElvesService({ store, codec, tables });

  let first;
  store.transaction((model, db) => {
    first = service.ensureStarterElf(model, db);
  });
  assert.equal(first.granted, true);
  const decoded = codec.unpack('pb_elves_develop', first.bytes);
  assert.equal(decoded.elves.length, 1);
  assert.equal(String(decoded.elves[0].tid), String(ELVES_STARTER_TID));
  assert.equal(Number(decoded.elves[0].quality), 30);
  assert.equal(Number(decoded.elves[0].book_quality), 30);
  assert.equal(Number(decoded.elves[0].star ?? 0), 0);

  const persisted = codec.unpack('pb_elves_develop', rawBinary(new Map(store.state().modules.value).get(538)));
  assert.equal(persisted.elves.some(e => String(e.tid) === String(ELVES_STARTER_TID)), true);

  let second;
  store.transaction((model, db) => {
    second = service.ensureStarterElf(model, db);
  });
  assert.equal(second.granted, false);
  assert.equal(codec.unpack('pb_elves_develop', second.bytes).elves.length, 1);
});
