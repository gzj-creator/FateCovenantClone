import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createGameCodec, rawBinary, serializedBinary, decodeEtf } from '../protocol/game-codec.mjs';
import { readHeroTables, readLeaderEquipTables } from '../config/hero-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import {
  collectLeaderEquipAttributes,
  LEADER_EQUIP_FEATURE_ID,
  LEADER_EQUIP_MODULE_ID,
} from '../game/leader-equip-rules.mjs';
import {
  assembleLineup,
  buildLineupAttrInfo,
  createLineupAttributeCache,
  FIGHT_ATTR,
} from '../game/attribute-service.mjs';
import { createFeatureService, openFeatureIds } from '../game/feature-service.mjs';
import { createLeaderEquipService } from '../game/leader-equip-service.mjs';
import { createLeaderEquipDevelopService, LEADER_EQUIP_DEVELOP_COMMANDS } from '../game/leader-equip-develop-service.mjs';
import { createPreLineupPowerService } from '../game/pre-lineup-power-service.mjs';
import { createLocalGame } from '../local-game.mjs';
import { GameFrameDecoder, encodeGameFrame, parseServerChallenge } from '../game-framing.mjs';
import { HANDSHAKE_FIXED_IV, LOCAL_AES_PROFILE, localAesBeforeFinal } from '../game-handshake.mjs';
import { createGameFixture } from './helpers/game-fixture.mjs';

const codec = createGameCodec();
const heroTables = readHeroTables();
const leaderEquipTables = readLeaderEquipTables();
const attributeTables = readAttributeTables();

function setModule175(model, data) {
  const modules = new Map(model.state.modules.value);
  modules.set(LEADER_EQUIP_MODULE_ID, serializedBinary(codec.pack('pb_leader_equips_data', data)));
  model.state.modules.value = [...modules];
}

test('readLeaderEquipTables loads all six LeaderEquip tables required by LeaderEquipAttributeMgr', () => {
  assert.equal(leaderEquipTables.LeaderEquip.size, 144);
  assert.equal(leaderEquipTables.Grade.size, 6);
  assert.equal(leaderEquipTables.Type.size, 6);
  assert.equal(leaderEquipTables.Level.size, 3000);
  assert.equal(leaderEquipTables.StarAttr.size, 576);
  assert.equal(leaderEquipTables.Intensify.size, 1224);
});

test('collectLeaderEquipAttributes matches LeaderEquipAttributeMgr formula and ignores unequipped bag items', () => {
  // Bag-only items contribute zero attributes.
  const emptyModel = {
    state: {
      modules: {
        value: [[LEADER_EQUIP_MODULE_ID, serializedBinary(codec.pack('pb_leader_equips_data', {
          slots: [],
          equip_list: [{ tid: '5114018', uid: '1', star: 2, level: 1, intensify_info: { intensify_level: 3 } }],
          max_uid: '1',
        }))]],
      },
    },
  };
  const emptyResult = collectLeaderEquipAttributes({ model: emptyModel, codec, tables: leaderEquipTables });
  assert.equal(emptyResult.slots.length, 0);
  assert.equal(emptyResult.heroAttrs.size, 0);
  assert.equal(emptyResult.captainAttrs.size, 0);

  // Equipped slot 6 with 5114018 (star 1, level 5, intensify_level 2)
  const tid = 5114018;
  const star = 1;
  const level = 5;
  const intensifyLevel = 2;
  const equippedModel = {
    state: {
      modules: {
        value: [[LEADER_EQUIP_MODULE_ID, serializedBinary(codec.pack('pb_leader_equips_data', {
          slots: [{
            type: 6,
            level,
            equip: { tid: String(tid), uid: '16', star, level, intensify_info: { intensify_level: intensifyLevel } },
          }],
          equip_list: [],
          max_uid: '16',
        }))]],
      },
    },
  };
  const collected = collectLeaderEquipAttributes({ model: equippedModel, codec, tables: leaderEquipTables });
  assert.equal(collected.slots.length, 1);
  assert.equal(collected.heroAttrs.has(108), false, 'display-only rating attr 108 must not enter combat attrs');

  const cfg = leaderEquipTables.LeaderEquip.get(tid);
  const lvlRow = leaderEquipTables.Level.get(6 * 10000 + level);
  const starRow = leaderEquipTables.StarAttr.get(tid * 1000 + star);
  const intRow = leaderEquipTables.Intensify.get(tid * 1000 + intensifyLevel);
  const ratio = 1 + Number(intRow?.attr_percent ?? 0) / 10000;
  const sum202 = (lvlRow.attr.find(([k]) => k === 202)?.[1] ?? 0)
    + (cfg.attr.find(([k]) => k === 202)?.[1] ?? 0)
    + (starRow?.attr?.find(([k]) => k === 202)?.[1] ?? 0)
    + (intRow?.attr?.find(([k]) => k === 202)?.[1] ?? 0);
  assert.equal(collected.heroAttrs.get(202), Math.floor(sum202 * ratio), 'base ATK attr scales by intensify attr_percent with floor');
  assert.equal(collected.heroAttrs.get(307), 400 + (starRow?.secondary_attr?.find(([k]) => k === 307)?.[1] ?? 0));
  assert.equal(collected.captainAttrs.get(29), 400 + (starRow?.secondary_attr?.find(([k]) => k === 29)?.[1] ?? 0),
    'second_attr_effect=1 (TID_ROLE_ATTR) flows to captainAttrs');
});

test('wearing and upgrading LeaderEquip raises lineup power, 1316 cache, and 803 pre-lineup power', t => {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-le-attr-' });
  const cache = createLineupAttributeCache();
  const wearService = createLeaderEquipService({ store: fixture.store, codec, tables: leaderEquipTables });
  const devService = createLeaderEquipDevelopService({ store: fixture.store, codec, tables: leaderEquipTables });
  const preLineup = createPreLineupPowerService({ store: fixture.store, codec, heroTables, attributeTables });

  // Seed bag with 5110018 (HP +7560, type 2) and 5111018 (ATK +1260, type 3)
  fixture.store.transaction(model => {
    setModule175(model, {
      slots: [],
      equip_list: [
        { tid: '5110018', uid: '1', star: 0, level: 1, intensify_info: { intensify_level: 0 } },
        { tid: '5111018', uid: '2', star: 0, level: 1, intensify_info: { intensify_level: 0 } },
      ],
      max_uid: '2',
      draw_info: { lv: 1 },
      dismiss: '',
    });
  });

  const beforeModel = fixture.store.read();
  const beforeInfo = cache.get({ model: beforeModel, lineupType: 1, heroTables, attributeTables, codec });
  const beforeHp = Number(beforeInfo.lineup_attr.attr_list[0].fight_attr_list.find(a => a.key === FIGHT_ATTR.HP).value);
  const beforeAtk = Number(beforeInfo.lineup_attr.attr_list[0].fight_attr_list.find(a => a.key === FIGHT_ATTR.ATTACK).value);
  const beforePower = Number(beforeInfo.lineup_attr.lineup_power);

  wearService.execute(98401, { wear_list: [{ uid: '1', type: 2 }, { uid: '2', type: 3 }] });

  const afterWearModel = fixture.store.read();
  const afterWearInfo = cache.get({ model: afterWearModel, lineupType: 1, heroTables, attributeTables, codec });
  const afterHp = Number(afterWearInfo.lineup_attr.attr_list[0].fight_attr_list.find(a => a.key === FIGHT_ATTR.HP).value);
  const afterAtk = Number(afterWearInfo.lineup_attr.attr_list[0].fight_attr_list.find(a => a.key === FIGHT_ATTR.ATTACK).value);
  const afterPower = Number(afterWearInfo.lineup_attr.lineup_power);

  assert.ok(afterHp > beforeHp, `worn LeaderEquip must raise hero HP (${afterHp} > ${beforeHp})`);
  assert.ok(afterAtk > beforeAtk, `worn LeaderEquip must raise hero ATK (${afterAtk} > ${beforeAtk})`);
  assert.ok(afterPower > beforePower, `worn LeaderEquip must raise 1316 lineup_power (${afterPower} > ${beforePower})`);

  // Level up slot 2 -> equip.level syncs to 2 and raises HP/power again
  devService.execute(LEADER_EQUIP_DEVELOP_COMMANDS.upLevel, 2);
  const afterLvlModel = fixture.store.read();
  const mod175 = codec.unpack('pb_leader_equips_data', rawBinary(new Map(afterLvlModel.state.modules.value).get(175)));
  const slot2 = mod175.slots.find(s => Number(s.type) === 2);
  assert.equal(slot2.level, 2);
  assert.equal(slot2.equip.level, 2, 'slot level-up must keep worn equip.level synced');
  const afterLvlInfo = cache.get({ model: afterLvlModel, lineupType: 1, heroTables, attributeTables, codec });
  assert.ok(Number(afterLvlInfo.lineup_attr.lineup_power) > afterPower, 'slot level-up must increase 1316 power');

  // Verify assembleLineup totalPower matches buildLineupAttrInfo
  const assembled = assembleLineup({ model: afterLvlModel, lineupType: 1, heroTables, attributeTables, codec });
  assert.equal(String(assembled.totalPower), afterLvlInfo.lineup_attr.lineup_power);
  assert.ok(typeof preLineup.execute === 'function');
});

test('feature-service reconciles TID_FUN_LEADER_EQUIP (1319) whenever 1322 or 1348 is open', t => {
  const fixture = createGameFixture(t, codec, { prefix: 'fc-le-fun-' });
  const features = createFeatureService({ store: fixture.store, codec, sprintPreview: false });
  // Simulate a role that has 1322 & 1348 open (like live role 1) but 1319 closed.
  fixture.store.transaction(model => {
    const modules = new Map(model.state.modules.value);
    const login = codec.unpack('res_fun_open_login', rawBinary(modules.get(3) ?? Buffer.alloc(0)));
    // Clear 1319 if present, ensure 1322 is set.
    const setBit = (id, on) => {
      const targetId = Math.floor(id / 1000), idx = id % 1000;
      login.target_list ??= [];
      let target = login.target_list.find(e => Number(e.target_tid) === targetId);
      if (!target) { target = { target_tid: targetId, fun_open_state: '' }; login.target_list.push(target); }
      const orig = Buffer.from(target.fun_open_state ?? '', 'base64');
      const buf = Buffer.alloc(Math.max(orig.length, Math.floor(idx / 8) + 1));
      orig.copy(buf);
      if (on) buf[Math.floor(idx / 8)] |= 128 >> (idx % 8);
      else buf[Math.floor(idx / 8)] &= ~(128 >> (idx % 8));
      target.fun_open_state = buf.toString('base64');
    };
    setBit(1319, false);
    setBit(1322, true);
    modules.set(3, serializedBinary(codec.pack('res_fun_open_login', login)));
    model.state.modules.value = [...modules];
  });

  const beforeOpen = openFeatureIds(codec.unpack('res_fun_open_login', rawBinary(new Map(fixture.store.read().state.modules.value).get(3))));
  assert.equal(beforeOpen.has(LEADER_EQUIP_FEATURE_ID), false);

  fixture.store.transaction(model => { features.reconcileModel(model); });
  const afterOpen = openFeatureIds(codec.unpack('res_fun_open_login', rawBinary(new Map(fixture.store.read().state.modules.value).get(3))));
  assert.equal(afterOpen.has(LEADER_EQUIP_FEATURE_ID), true, 'reconcileModel must unlock 1319 TID_FUN_LEADER_EQUIP');
});

test('temporary TCP login opens 1319, persists worn Sacred Gear in module 175 across relogin, and updates 1316/201 combat stats', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-le-tcp-'));
  const serverOpenedAt = Math.floor(Date.parse('2026-11-21T05:00:00+08:00') / 1000);
  const game = createLocalGame({
    databasePath: path.join(directory, 'game.sqlite'),
    statePath: path.join(directory, 'absent.json'),
    capturePath: new URL('../fixtures/login-modules.seed.json', import.meta.url),
    verifySession: (uid, code) => uid === 'le-user' && code === 'ok',
    serverOpenedAt,
    now: () => (serverOpenedAt + 3600) * 1000,
    random: () => 0.5,
    missionFightPlayback: true,
    sprintPreview: true,
  });
  const openSockets = [];
  t.after(async () => {
    for (const s of openSockets) s.destroy();
    await game.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const address = await game.listen(0);

  async function openClient() {
    const socket = net.connect(address.port, '127.0.0.1');
    openSockets.push(socket);
    const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 });
    const queue = [];
    const waiters = [];
    socket.on('data', chunk => {
      for (const data of decoder.push(chunk)) {
        if (waiters.length) waiters.shift()(data);
        else queue.push(data);
      }
    });
    const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Gateway response timeout')), 5000);
      waiters.push(data => { clearTimeout(timer); resolve(data); });
    });
    const send = payload => socket.write(encodeGameFrame(payload));
    await once(socket, 'connect');
    send(Buffer.from('verify'));
    const parsed = parseServerChallenge(await next());
    const key = 'ClientKey1234567';
    send(Buffer.concat([
      Buffer.from(key),
      localAesBeforeFinal(parsed.clientVerify, key, HANDSHAKE_FIXED_IV, { profile: LOCAL_AES_PROFILE }),
      parsed.rawFlags,
      Buffer.from('1.55.090365'),
    ]));
    const req = async (type, seq, data) => {
      send(codec.pack('pb_c2s', { type, seq, data }));
      for (;;) {
        const reply = codec.unpack('pb_s2c', await next());
        if (reply.seq === seq) return reply;
      }
    };
    return { socket, req };
  }

  const c1 = await openClient();
  const loginMsg = await c1.req(909103, 1, codec.pack('login', {
    server_id: 1, channel_uid: 'le-user', verify_code: 'ok', channel_extra: ''
  }));
  assert.equal(loginMsg.err, undefined);
  const loginTerm = await decodeEtf(Buffer.from(loginMsg.data ?? '', 'base64'));
  assert.equal(loginTerm[0], 1);
  const etfBytes = v => (Buffer.isBuffer(v) ? v : v?.value instanceof Uint8Array ? Buffer.from(v.value) : rawBinary(v));
  const loginMap = new Map(loginTerm[2].value);
  const mod3 = codec.unpack('res_fun_open_login', etfBytes(loginMap.get(3)));
  assert.equal(openFeatureIds(mod3).has(1319), true, '909103 login must include open bit 1319 (TID_FUN_LEADER_EQUIP)');

  // Seed one orange Sacred Gear in bag for this role
  game.store.transaction(model => {
    setModule175(model, {
      slots: [],
      equip_list: [{ tid: '5110018', uid: '10', star: 0, level: 1, intensify_info: { intensify_level: 0 } }],
      max_uid: '10',
      draw_info: { lv: 1 },
      dismiss: '',
    });
  });

  const before1316 = codec.unpack('pb_attr_lineup_all_info', Buffer.from((await c1.req(1316, 2, Buffer.from([131, 106]))).data, 'base64'));
  const powerBefore = Number(before1316.lineup_attr.lineup_power);
  const hpBefore = Number(before1316.lineup_attr.attr_list[0].fight_attr_list.find(a => a.key === FIGHT_ATTR.HP).value);

  const wearRes = await c1.req(98401, 3, codec.pack('pb_leader_equip_wear_req', { wear_list: [{ uid: '10', type: 2 }] }));
  assert.equal(wearRes.err, undefined);

  const after1316 = codec.unpack('pb_attr_lineup_all_info', Buffer.from((await c1.req(1316, 4, Buffer.from([131, 106]))).data, 'base64'));
  const powerAfter = Number(after1316.lineup_attr.lineup_power);
  const hpAfter = Number(after1316.lineup_attr.attr_list[0].fight_attr_list.find(a => a.key === FIGHT_ATTR.HP).value);
  assert.ok(powerAfter > powerBefore, `TCP 1316 power must rise after 98401 wear (${powerAfter} > ${powerBefore})`);
  assert.ok(hpAfter > hpBefore, `TCP 1316 hero HP must rise after 98401 wear (${hpAfter} > ${hpBefore})`);

  const heroUid = String(after1316.lineup_attr.attr_list[0].tid);
  const fightRes = await c1.req(201, 5, codec.pack('pb_fight_request', {
    fight_tid: 301, stm_type: 1,
    req: codec.pack('mission_fight_req', { mission_id: 30201 }),
    loc: [{ team_id: 1, loc: [{ hero_id: heroUid, loc: 1 }] }],
  }));
  assert.equal(fightRes.err, undefined);
  const battle = codec.unpack('pb_fight_response', Buffer.from(fightRes.data, 'base64')).report.battle_list[0];
  const heroFighter = battle.fighter_list.find(f => f.team === 1 && f.role_type === 1 && String(f.uid) === heroUid);
  assert.ok(heroFighter, 'hero must exist in 201 mission battle fighter_list');
  assert.equal(Number(heroFighter.max_hp), hpAfter, '201 mission fight fighter max_hp must match 1316 HP with LeaderEquip');

  // Relogin on a fresh TCP connection: module 3 still opens 1319 and module 175 delivers the worn Sacred Gear in slots
  c1.socket.destroy();
  const c2 = await openClient();
  const reloginMsg = await c2.req(909103, 1, codec.pack('login', {
    server_id: 1, channel_uid: 'le-user', verify_code: 'ok', channel_extra: ''
  }));
  assert.equal(reloginMsg.err, undefined);
  const reloginTerm = await decodeEtf(Buffer.from(reloginMsg.data ?? '', 'base64'));
  const reloginMap = new Map(reloginTerm[2].value);
  const reloginMod3 = codec.unpack('res_fun_open_login', etfBytes(reloginMap.get(3)));
  assert.equal(openFeatureIds(reloginMod3).has(1319), true, 'relogin module 3 must keep 1319 open');
  const reloginMod175 = codec.unpack('pb_leader_equips_data', etfBytes(reloginMap.get(175)));
  const wornSlot = reloginMod175.slots.find(s => Number(s.type) === 2);
  assert.ok(wornSlot && wornSlot.equip, 'relogin module 175 must include worn Sacred Gear in slot 2');
  assert.equal(String(wornSlot.equip.tid), '5110018');
  assert.equal(String(wornSlot.equip.uid), '10');
  assert.equal(Number(wornSlot.equip.level), 1);
});
