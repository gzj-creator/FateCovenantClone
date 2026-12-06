import { GameError } from './hero-progression.mjs';
import { rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { fail, int64, integer, numeric, resourceChange, uint64 } from './develop-support.mjs';
import { readLeaderEquipTables } from '../config/hero-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { grantResources } from './resources.mjs';

// LeaderEquipCmd 98402-98407. 98401 (wear) stays in leader-equip-service; these
// commands act on the same login module 175 payload (pb_leader_equips_data) so
// upgrades survive a relog. The intensify/recast reward tables are only shippable
// through LeaderEquipTable rows this build cannot index yet, so those two
// commands change state and return an empty resource delta.
export const LEADER_EQUIP_DEVELOP_COMMANDS = Object.freeze({
  upLevel: 98402, upStar: 98403, dissolve: 98404,
  intensify: 98405, recast: 98406, saveDismiss: 98407
});

const MODULE = 175;
const SCHEMA = 'pb_leader_equips_data';
const STAR_MAX = 10;

function readState(model, codec) {
  const modules = new Map(model.state.modules.value);
  const module = modules.get(MODULE);
  if (!module) fail(5, 'Leader-equipment module is missing');
  const data = codec.unpack(SCHEMA, rawBinary(module));
  data.slots = Array.isArray(data.slots) ? data.slots : [];
  data.equip_list = Array.isArray(data.equip_list) ? data.equip_list : [];
  data.max_uid = uint64(data.max_uid ?? 0, 'maximum leader-equipment uid');
  return { modules, data };
}

function writeState(model, codec, state) {
  state.modules.set(MODULE, serializedBinary(codec.pack(SCHEMA, state.data)));
  model.state.modules.value = [...state.modules];
}

function dissolveUidList(input) {
  let raw = input;
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && Array.isArray(raw.value)) raw = raw.value;
  if (Array.isArray(raw) && raw.length === 1 && Array.isArray(raw[0])) raw = raw[0];
  const entries = Array.isArray(raw) ? raw : [raw];
  if (!entries.length) fail(1, 'Invalid leader equipment uid');
  const seen = new Set();
  const uids = [];
  for (const entry of entries) {
    const value = int64(entry, 'leader equipment uid', { min: 1n });
    if (seen.has(value)) fail(1, 'Duplicate leader equipment uid');
    seen.add(value);
    uids.push(value);
  }
  return uids;
}

function dissolveReturnCount(equip, tables, resourceTables) {
  const tid = Number(equip?.tid ?? 0);
  const cfg = tables?.LeaderEquip?.get(tid);
  if (!cfg) return 0;
  const grade = Number(cfg.grade ?? 0);
  const quality = Number(resourceTables?.Item?.get(tid)?.quality ?? 0);
  const star = numeric(equip.star);
  const intensifyLevel = numeric(equip.intensify_info?.intensify_level ?? equip.intensify_info?.level);
  const starDismiss = Number(tables?.Star?.get(grade * 100000 + quality * 1000 + star)?.dismiss_num ?? 0);
  const intensifyDismiss = Number(tables?.Intensify?.get(tid * 1000 + intensifyLevel)?.dismiss_num ?? 0);
  return Math.max(0, starDismiss) + Math.max(0, intensifyDismiss);
}

export function createLeaderEquipDevelopService({
  store,
  codec,
  tables = readLeaderEquipTables(),
  resourceTables = readGameTables()
}) {
  function execute(type, input) {
    return store.transaction(model => {
      const state = readState(model, codec);
      const command = Number(type);
      const uid = () => int64(input, 'leader equipment uid', { min: 1n });
      const findBag = value => state.data.equip_list.find(equip =>
        int64(equip.uid, 'leader equipment uid', { min: 1n }) === value);
      const findSlot = value => state.data.slots.find(slot =>
        slot.equip && int64(slot.equip.uid, 'leader equipment uid', { min: 1n }) === value);

      if (command === LEADER_EQUIP_DEVELOP_COMMANDS.upLevel) {
        const slotType = integer(input, 'leader equipment slot type', { min: 1 });
        const slot = state.data.slots.find(entry => numeric(entry.type) === slotType);
        if (!slot) fail(5, 'Leader-equipment slot does not exist');
        slot.level = numeric(slot.level) + 1;
        if (slot.equip) {
          const cfg = tables?.LeaderEquip?.get(Number(slot.equip.tid ?? 0));
          const maxGradeLevel = Number(tables?.Grade?.get(Number(cfg?.grade ?? 0))?.max_level ?? 0);
          slot.equip.level = maxGradeLevel > 0 ? Math.min(slot.level, maxGradeLevel) : slot.level;
        }
        writeState(model, codec, state);
        const body = { slot, res: resourceChange([]) };
        return { schema: 'pb_leader_equip_up_level_back', value: body, data: codec.pack('pb_leader_equip_up_level_back', body), valueForLog: { slotType, level: slot.level } };
      }

      if (command === LEADER_EQUIP_DEVELOP_COMMANDS.upStar) {
        const target = int64(input?.uid, 'leader equipment uid', { min: 1n });
        const equip = findBag(target) ?? findSlot(target)?.equip;
        if (!equip) fail(5, 'Leader equipment does not exist');
        if (numeric(equip.star) >= STAR_MAX) fail(305, 'Leader-equipment star limit reached');
        for (const value of input?.cost_uid_list ?? []) {
          const costUid = int64(value, 'cost equipment uid', { min: 1n });
          const index = state.data.equip_list.findIndex(entry =>
            int64(entry.uid, 'leader equipment uid', { min: 1n }) === costUid);
          if (index < 0) fail(5, 'Leader-equipment cost item is not in the bag');
          state.data.equip_list.splice(index, 1);
        }
        equip.star = numeric(equip.star) + 1;
        writeState(model, codec, state);
        const body = { equip, res: resourceChange([]) };
        return { schema: 'pb_leader_equip_back', value: body, data: codec.pack('pb_leader_equip_back', body), valueForLog: { uid: target, star: equip.star } };
      }

      if (command === LEADER_EQUIP_DEVELOP_COMMANDS.dissolve) {
        const targets = dissolveUidList(input);
        const targetSet = new Set(targets);
        const removed = [];
        for (const target of targets) {
          const equip = state.data.equip_list.find(entry =>
            int64(entry.uid, 'leader equipment uid', { min: 1n }) === target);
          if (!equip) fail(5, 'Leader equipment is not in the bag');
          removed.push(equip);
        }
        state.data.equip_list = state.data.equip_list.filter(entry =>
          !targetSet.has(int64(entry.uid, 'leader equipment uid', { min: 1n })));
        for (const slot of state.data.slots) {
          if (slot.equip && targetSet.has(int64(slot.equip.uid, 'leader equipment uid', { min: 1n }))) {
            slot.equip = null;
          }
        }
        const disItem = Number(tables?.DismissConst?.get(1)?.dis_item ?? 514002);
        const totalReturn = removed.reduce((sum, equip) => sum + dissolveReturnCount(equip, tables, resourceTables), 0);
        const granted = totalReturn > 0 && resourceTables
          ? grantResources(model, [[disItem, totalReturn]], resourceTables, { codec })
          : { changes: [] };
        writeState(model, codec, state);
        const body = resourceChange(granted.changes);
        return {
          schema: 'pb_res_to_client',
          value: body,
          data: codec.pack('pb_res_to_client', body),
          valueForLog: { uids: targets.map(String), count: targets.length, disItem, totalReturn }
        };
      }

      if (command === LEADER_EQUIP_DEVELOP_COMMANDS.intensify) {
        const target = uid();
        const equip = findBag(target) ?? findSlot(target)?.equip;
        if (!equip) fail(5, 'Leader equipment does not exist');
        equip.intensify_info ??= {};
        const nextIntensify = numeric(equip.intensify_info.intensify_level ?? equip.intensify_info.level) + 1;
        equip.intensify_info.intensify_level = nextIntensify;
        equip.intensify_info.level = nextIntensify;
        writeState(model, codec, state);
        const body = { success: true, res: resourceChange([]), equip };
        return { schema: 'pb_leader_equip_intensify_back', value: body, data: codec.pack('pb_leader_equip_intensify_back', body), valueForLog: { uid: target, level: nextIntensify } };
      }

      if (command === LEADER_EQUIP_DEVELOP_COMMANDS.recast) {
        const target = uid();
        const equip = findBag(target) ?? findSlot(target)?.equip;
        if (!equip) fail(5, 'Leader equipment does not exist');
        equip.intensify_info ??= {};
        equip.intensify_info.recast = numeric(equip.intensify_info.recast) + 1;
        writeState(model, codec, state);
        const body = resourceChange([]);
        return { schema: 'pb_res_to_client', value: body, data: codec.pack('pb_res_to_client', body), valueForLog: { uid: target, recast: equip.intensify_info.recast, schema: 'pb_leader_equip_recast_back missing' } };
      }

      if (command === LEADER_EQUIP_DEVELOP_COMMANDS.saveDismiss) {
        const target = uid();
        if (!findBag(target) && !findSlot(target)) fail(5, 'Leader equipment does not exist');
        state.data.dismiss = String(target);
        writeState(model, codec, state);
        return { schema: null, value: {}, data: Buffer.alloc(0), valueForLog: { uid: target } };
      }

      fail(1, 'Invalid leader-equipment command');
    });
  }

  return {
    supports: type => Object.values(LEADER_EQUIP_DEVELOP_COMMANDS).includes(Number(type)),
    decode(type, data) {
      if (Number(type) === LEADER_EQUIP_DEVELOP_COMMANDS.upStar) {
        return data?.length ? codec.unpack('pb_leader_equip_up_star_req', data) : {};
      }
      return undefined;
    },
    execute
  };
}
