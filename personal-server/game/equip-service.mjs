import { GameError } from './hero-progression.mjs';
import { rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { readEquipTables } from '../config/equip-tables.mjs';
import { consumeResources, grantResources } from './resources.mjs';
import { readGameTables } from '../config/game-tables.mjs';

const EQUIP_MODULE = 12;
const fail = (code, message) => { throw new GameError(code, message); };

function emptyEquipSlot(id) {
  return {
    id,
    tid: 0,
    level: 0,
    level_exp: 0,
    inscription: 0,
    refine: 0,
    refine_exp: 0,
    random_develop_cost: []
  };
}

function equipModuleEntries(module) {
  if (!module) return null;
  if (Array.isArray(module)) return module;
  if (Array.isArray(module.value)) return module.value;
  return null;
}

export function readRoleEquipList(modules, codec) {
  const module = modules.get(EQUIP_MODULE);
  if (!module) return [];
  try {
    const entries = equipModuleEntries(module);
    const slot0 = entries ? entries[0] : module;
    if (!slot0) return [];
    const bytes = rawBinary(slot0);
    if (!bytes?.length) return [];
    const data = codec.unpack('pb_role_equip', bytes);
    return Array.isArray(data?.equips) ? data.equips : [];
  } catch {
    return [];
  }
}

function writeRoleEquipList(modules, codec, equips) {
  const existing = modules.get(EQUIP_MODULE);
  const existingEntries = equipModuleEntries(existing);
  const slot0 = serializedBinary(codec.pack('pb_role_equip', { equips }));
  const slot1 = existingEntries?.[1] ?? serializedBinary(codec.pack('pb_role_equip_res', { equips: [] }));
  const nextEntries = existingEntries ? [...existingEntries] : [slot0, slot1];
  nextEntries[0] = slot0;
  if (nextEntries.length < 2) nextEntries[1] = slot1;
  modules.set(EQUIP_MODULE, {
    value: nextEntries,
    improper: Boolean(existing && !Array.isArray(existing) ? existing.improper : false)
  });
}

function equipSlotCounts(tables) {
  const cellCount = Number(tables.Const?.get(1)?.cell_count ?? 6);
  const typeCount = Number(tables.Type?.size ?? 4);
  return { cellCount, typeCount, totalSlots: cellCount * typeCount };
}

function equipTypeById(equipId, typeCount) {
  return ((Number(equipId) - 1) % typeCount) + 1;
}

function buildQualityChains(tables) {
  const chains = new Map();
  for (const row of tables.Equip?.values() ?? []) {
    const type = Number(row.type);
    if (!chains.has(type)) chains.set(type, []);
    chains.get(type).push(row);
  }
  for (const list of chains.values()) {
    list.sort((left, right) => Number(left.quality) - Number(right.quality));
  }
  return chains;
}

// EquipDataMgr.InitEquipInfo only creates default 1..24 slots when pb_role_equip.equips
// is empty. Once any slot is persisted, all 1..24 slots must be present in module 12.
function ensureAllEquipSlots(equips, totalSlots) {
  const byId = new Map();
  for (const equip of equips) {
    const id = Number(equip?.id ?? 0);
    if (id >= 1) byId.set(id, cloneEquip(equip));
  }
  const result = [];
  for (let id = 1; id <= totalSlots; id++) {
    result.push(byId.get(id) ?? emptyEquipSlot(id));
    byId.delete(id);
  }
  for (const extra of byId.values()) result.push(extra);
  return result;
}

function applyEquipBindingsToFighters(fighterList, bindings, typeCount) {
  if (!Array.isArray(fighterList) || !fighterList.length || !bindings.length) return false;
  let changed = false;
  for (const { cellIdx, equipId } of bindings) {
    const target = fighterList.find(fighter => Number(fighter.index) === cellIdx);
    if (!target) continue;
    const equipType = equipTypeById(equipId, typeCount);
    for (const fighter of fighterList) {
      if (fighter === target || !Array.isArray(fighter.equip_ids)) continue;
      const filtered = fighter.equip_ids.filter(id => Number(id) !== equipId);
      if (filtered.length !== fighter.equip_ids.length) {
        fighter.equip_ids = filtered;
        changed = true;
      }
    }
    const existing = Array.isArray(target.equip_ids) ? target.equip_ids.map(Number).filter(id => id >= 1) : [];
    const next = existing.filter(id => id !== equipId && equipTypeById(id, typeCount) !== equipType);
    next.push(equipId);
    next.sort((left, right) => equipTypeById(left, typeCount) - equipTypeById(right, typeCount) || left - right);
    if (existing.length !== next.length || existing.some((id, idx) => id !== next[idx])) {
      target.equip_ids = next;
      changed = true;
    }
  }
  return changed;
}

function syncLineupEquipBindings(model, bindings, typeCount) {
  const current = (model.lineups?.pre_lineups ?? []).find(pre => pre.index === (model.lineups?.cur_pre_index || 1));
  if (current?.lineup?.fighter_list) {
    applyEquipBindingsToFighters(current.lineup.fighter_list, bindings, typeCount);
  }
  const changeLineups = [];
  for (const playLineup of model.playLineups ?? []) {
    if (!Array.isArray(playLineup?.team_list) || playLineup.team_list.length !== 1) continue;
    const team = playLineup.team_list[0];
    if (!Array.isArray(team?.fighter_list)) continue;
    if (applyEquipBindingsToFighters(team.fighter_list, bindings, typeCount)) {
      changeLineups.push(structuredClone(playLineup));
    }
  }
  const curPre = current ? { index: current.index, lineup: current.lineup, select_camp: current.select_camp ?? 0 } : undefined;
  return { curPre, changeLineups };
}

function safeNumber(value, field, { min = 0 } = {}) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min) fail(1, 'Invalid ' + field);
  return number;
}

function normalizeId(input) {
  if (Array.isArray(input)) input = input.length ? input[0] : undefined;
  if (input && typeof input === 'object') {
    input = input.equip_id ?? input.id ?? input.equipId ?? input.param ?? input.value ?? input[0];
  }
  const id = Number(input);
  if (!Number.isSafeInteger(id) || id < 1) fail(1, 'Invalid equip id');
  return id;
}

function normalizeRefineRequest(input) {
  if (Array.isArray(input)) input = input.length === 1 ? input[0] : input;
  const result = { equip_id: 0, target_level: 0 };
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    result.equip_id = Number(input.equip_id ?? input.id ?? input.equipId ?? 0);
    result.target_level = Number(input.target_level ?? input.targetLevel ?? input.target ?? 0);
  } else if (typeof input === 'number') {
    result.equip_id = Number(input);
  }
  if (!Number.isSafeInteger(result.equip_id) || result.equip_id < 1) fail(1, 'Invalid equip id');
  if (!Number.isSafeInteger(result.target_level) || result.target_level < 0) fail(1, 'Invalid target level');
  return result;
}

function cloneEquip(equip) {
  return structuredClone(equip);
}

function configuredEquip(tables, tid) {
  const config = tables.Equip?.get(Number(tid));
  if (!config) fail(5, 'Equip configuration is missing');
  return config;
}

function addCosts(target, costs, multiplier = 1) {
  for (const pair of costs ?? []) {
    if (!Array.isArray(pair) || pair.length !== 2) fail(5, 'Equip cost configuration is invalid');
    const tid = Number(pair[0]);
    const count = Number(pair[1]) * multiplier;
    if (!Number.isSafeInteger(tid) || tid <= 0 || !Number.isSafeInteger(count) || count <= 0) fail(5, 'Equip cost configuration is invalid');
    target.set(String(tid), (target.get(String(tid)) ?? 0n) + BigInt(count));
  }
}

function consumeConfiguredCosts(model, totals) {
  const costs = [...totals].map(([tid, count]) => {
    if (count > BigInt(Number.MAX_SAFE_INTEGER)) fail(1, 'Equip cost is too large');
    return [Number(tid), Number(count)];
  });
  return consumeResources(model, costs).changes;
}

function levelCostRows(tables, template, fromLevel, addLevel) {
  const rows = [];
  const type = Number(template.type);
  for (let level = fromLevel; level < fromLevel + addLevel; level++) {
    const row = tables.Level?.get(type * 10000 + level);
    if (!row) fail(5, 'Equip level configuration is missing');
    rows.push(row);
  }
  return rows;
}

function developmentCostRows(tables, tableName, fromLevel, targetLevel) {
  const rows = [];
  for (let level = fromLevel + 1; level <= targetLevel; level++) {
    const row = tables[tableName]?.get(10000 + level);
    if (!row) fail(5, 'Equip development configuration is missing');
    rows.push(row);
  }
  return rows;
}

export function createEquipService({ store, codec, tables = readEquipTables() }) {
  const { cellCount, typeCount, totalSlots } = equipSlotCounts(tables);
  const qualityChains = buildQualityChains(tables);

  return {
    supports: type => type === 1001 || type === 1002 || type === 1003 || type === 1004 || type === 1005 || type === 1006
      || type === 1007 || type === 1008 || type === 1009,
    execute(type, input) {
      if (type === 1001) {
        const requests = input?.equips;
        if (!Array.isArray(requests) || requests.length === 0) fail(1, 'Equip level-up list is empty');
        return store.transaction(model => {
          const modules = new Map(model.state.modules.value);
          const equips = ensureAllEquipSlots(readRoleEquipList(modules, codec), totalSlots);
          const byId = new Map();
          for (const equip of equips) byId.set(String(equip.id), equip);

          const updated = [];
          const costs = new Map();
          for (const request of requests) {
            const id = safeNumber(request?.id, 'equip id', { min: 1 });
            const addLevel = safeNumber(request?.add_level, 'add level', { min: 1 });
            const equip = byId.get(String(id));
            if (!equip || Number(equip.tid ?? 0) <= 0) fail(5, 'Equip does not exist');
            const template = configuredEquip(tables, equip.tid);
            const currentLevel = Math.max(1, Number(equip.level ?? 1));
            const nextLevel = currentLevel + addLevel;
            if (!Number.isSafeInteger(nextLevel) || nextLevel > Number(template.lv_max)) fail(305, 'Equip level limit reached');
            for (const row of levelCostRows(tables, template, currentLevel, addLevel)) addCosts(costs, row.cost);
            equip.level = nextLevel;
            equip.level_exp = Number(equip.level_exp ?? 0);
            updated.push(cloneEquip(equip));
          }

          const consumed = consumeConfiguredCosts(model, costs);

          writeRoleEquipList(modules, codec, equips);
          model.state.modules.value = [...modules];

          const value = {
            equips: updated,
            res_change: { changes: consumed, is_overflow: false }
          };
          return {
            schema: 'pb_equip_level_up_rsp',
            value,
            data: codec.pack('pb_equip_level_up_rsp', value)
          };
        });
      }

      if (type === 1002) {
        const requests = input?.equips;
        if (!Array.isArray(requests) || requests.length === 0) fail(1, 'Equip forge list is empty');
        if (!(cellCount > 0) || !(typeCount > 0)) fail(5, 'Equip slot configuration is missing');
        return store.transaction(model => {
          const modules = new Map(model.state.modules.value);
          const equips = ensureAllEquipSlots(readRoleEquipList(modules, codec), totalSlots);
          const byId = new Map(equips.map(equip => [Number(equip.id), equip]));
          const updatedById = new Map();
          const bindings = [];
          const costs = new Map();
          const roleLevel = Number(model.role?.level ?? 0);

          for (const request of requests) {
            const index = safeNumber(request?.index, 'forge index', { min: 1 });
            const equipId = safeNumber(request?.equip_id, 'equip id', { min: 1 });
            const times = safeNumber(request?.times ?? 1, 'forge times', { min: 1 });
            if (times > 100) fail(1, 'Equip forge count is too large');
            if (index > cellCount) fail(1, 'Invalid forge index');
            if (equipId > totalSlots) fail(1, 'Invalid equip id');

            const equip = byId.get(equipId);
            if (!equip) fail(5, 'Equip does not exist');
            const equipType = equipTypeById(equipId, typeCount);
            const chain = qualityChains.get(equipType);
            if (!chain?.length) fail(5, 'Equip configuration is missing');

            for (let step = 0; step < times; step++) {
              const currentTid = Number(equip.tid ?? 0);
              let currentCfg = null;
              let nextCfg = null;
              if (currentTid <= 0) {
                nextCfg = chain[0];
              } else {
                const currentIdx = chain.findIndex(row => Number(row.tid) === currentTid);
                if (currentIdx < 0) fail(5, 'Equip configuration is missing');
                if (currentIdx + 1 >= chain.length) fail(305, 'Equip quality limit reached');
                currentCfg = chain[currentIdx];
                nextCfg = chain[currentIdx + 1];
              }
              if (currentCfg && Number(equip.level ?? 0) < Number(currentCfg.lv_max ?? 0)) {
                fail(305, 'Equip strength level is not maxed');
              }
              const unlockRoleLv = Number(nextCfg.unlock_args?.[0] ?? 0);
              if (unlockRoleLv > 0 && roleLevel < unlockRoleLv) {
                fail(305, 'Equip forge role level is not met');
              }
              addCosts(costs, nextCfg.cost, 1);
              equip.tid = Number(nextCfg.tid);
              if (Number(equip.level ?? 0) < 1) equip.level = 1;
            }
            updatedById.set(equipId, cloneEquip(equip));
            bindings.push({ cellIdx: index, equipId });
          }

          const consumed = consumeConfiguredCosts(model, costs);
          writeRoleEquipList(modules, codec, equips);
          model.state.modules.value = [...modules];
          const { curPre, changeLineups } = syncLineupEquipBindings(model, bindings, typeCount);

          const value = {
            res_change: { changes: consumed, is_overflow: false },
            equip: [...updatedById.values()],
            change_lineup: changeLineups,
            ...(curPre ? { cur_pre_lineup: curPre } : {})
          };
          return {
            schema: 'pb_equip_forge_rsp',
            value,
            data: codec.pack('pb_equip_forge_rsp', value),
            valueForLog: { forged: updatedById.size, isOneKey: Boolean(input?.is_one_key) }
          };
        });
      }

      if (type === 1003) {
        const id = normalizeId(input);
        return store.transaction(model => {
          const modules = new Map(model.state.modules.value);
          const equips = ensureAllEquipSlots(readRoleEquipList(modules, codec), totalSlots);
          const equip = equips.find(item => Number(item.id) === id);
          if (!equip || Number(equip.tid ?? 0) <= 0) fail(5, 'Equip does not exist');

          const template = configuredEquip(tables, equip.tid);
          const limit = Number(template?.refine_limit_lv ?? 0);
          const current = Number(equip.refine ?? 0);
          if (limit > 0 && current >= limit) fail(305, 'Equip refine limit reached');
          const costs = new Map();
          for (const row of developmentCostRows(tables, 'Refine', current, current + 1)) addCosts(costs, row.cost);
          const consumed = consumeConfiguredCosts(model, costs);
          equip.refine = current + 1;
          equip.refine_exp = 0;

          writeRoleEquipList(modules, codec, equips);
          model.state.modules.value = [...modules];

          const value = {
            equip: cloneEquip(equip),
            multi: 1,
            res_change: { changes: consumed, is_overflow: false }
          };
          return {
            schema: 'pb_equip_refine_rsp',
            value,
            data: codec.pack('pb_equip_refine_rsp', value)
          };
        });
      }

      if (type === 1004) {
        const request = normalizeRefineRequest(input);
        return store.transaction(model => {
          const modules = new Map(model.state.modules.value);
          const equips = ensureAllEquipSlots(readRoleEquipList(modules, codec), totalSlots);
          const equip = equips.find(item => Number(item.id) === request.equip_id);
          if (!equip || Number(equip.tid ?? 0) <= 0) fail(5, 'Equip does not exist');

          const template = configuredEquip(tables, equip.tid);
          const limit = Number(template?.refine_limit_lv ?? 0);
          const current = Number(equip.refine ?? 0);
          let target = request.target_level;
          if (limit > 0 && target > limit) target = limit;
          if (target < current) target = current;
          const gained = target - current;
          const costs = new Map();
          for (const row of developmentCostRows(tables, 'Refine', current, target)) addCosts(costs, row.cost);
          const consumed = consumeConfiguredCosts(model, costs);
          equip.refine = target;
          equip.refine_exp = 0;

          writeRoleEquipList(modules, codec, equips);
          model.state.modules.value = [...modules];

          const value = {
            equip: cloneEquip(equip),
            res_change: { changes: consumed, is_overflow: false },
            multi: Array(Math.max(gained, 0)).fill(1),
            times: Math.max(gained, 0)
          };
          return {
            schema: 'pb_equip_refine_one_key_rsp',
            value,
            data: codec.pack('pb_equip_refine_one_key_rsp', value)
          };
        });
      }

      if (type === 1005) {
        const request = normalizeRefineRequest(input);
        return store.transaction(model => {
          const modules = new Map(model.state.modules.value);
          const equips = ensureAllEquipSlots(readRoleEquipList(modules, codec), totalSlots);
          const equip = equips.find(item => Number(item.id) === request.equip_id);
          if (!equip || Number(equip.tid ?? 0) <= 0) fail(5, 'Equip does not exist');

          const template = configuredEquip(tables, equip.tid);
          const limit = Number(template?.inscription_limit_lv ?? 0);
          let target = request.target_level;
          if (limit > 0 && target > limit) target = limit;
          if (target < Number(equip.inscription ?? 0)) target = Number(equip.inscription ?? 0);
          const costs = new Map();
          for (const row of developmentCostRows(tables, 'Inscription', Number(equip.inscription ?? 0), target)) addCosts(costs, row.cost);
          const consumed = consumeConfiguredCosts(model, costs);
          equip.inscription = target;

          writeRoleEquipList(modules, codec, equips);
          model.state.modules.value = [...modules];

          const value = {
            equip: cloneEquip(equip),
            res_change: { changes: consumed, is_overflow: false }
          };
          return {
            schema: 'pb_equip_inscription_rsp',
            value,
            data: codec.pack('pb_equip_inscription_rsp', value)
          };
        });
      }

      if (type === 1006) {
        const requests = input?.wears;
        if (!Array.isArray(requests) || requests.length === 0) fail(1, 'Equip wear list is empty');
        return store.transaction(model => {
          const modules = new Map(model.state.modules.value);
          const equips = ensureAllEquipSlots(readRoleEquipList(modules, codec), totalSlots);
          const updated = [];
          const bindings = [];
          const seenSlots = new Set();
          for (const request of requests) {
            const index = safeNumber(request?.index, 'wear index', { min: 1 });
            const id = safeNumber(request?.id, 'equip id', { min: 1 });
            const tid = safeNumber(request?.tid, 'equip tid', { min: 0 });
            if (index > cellCount) fail(1, 'Invalid wear index');
            const equip = equips.find(item => Number(item.id) === id);
            if (!equip || Number(equip.tid ?? 0) <= 0) fail(5, 'Equip does not exist');
            const template = configuredEquip(tables, equip.tid);
            if (tid && tid !== Number(equip.tid)) fail(5, 'Equip id and template do not match');
            if (!tables.Type?.has(Number(template.type))) fail(5, 'Equip type configuration is missing');
            const slotKey = `${index}:${template.type}`;
            if (seenSlots.has(slotKey)) fail(1, 'Wear slot is duplicated');
            seenSlots.add(slotKey);
            bindings.push({ cellIdx: index, equipId: id });
            updated.push(cloneEquip(equip));
          }

          writeRoleEquipList(modules, codec, equips);
          model.state.modules.value = [...modules];
          const { curPre, changeLineups } = syncLineupEquipBindings(model, bindings, typeCount);

          const value = {
            res_change: { changes: [], is_overflow: false },
            equips: updated,
            change_lineup: changeLineups,
            ...(curPre ? { cur_pre_lineup: curPre } : {})
          };
          return {
            schema: 'pb_equip_wear_rsp',
            value,
            data: codec.pack('pb_equip_wear_rsp', value)
          };
        });
      }

      if (type === 1007) {
        // Awake unlocks exactly one refine level above the configured cap. The
        // client only sends the equip id over ETF; Const.awaken_open gates the
        // feature by role level.
        const id = normalizeId(input);
        return store.transaction(model => {
          const modules = new Map(model.state.modules.value);
          const equips = ensureAllEquipSlots(readRoleEquipList(modules, codec), totalSlots);
          const equip = equips.find(item => Number(item.id) === id);
          if (!equip || Number(equip.tid ?? 0) <= 0) fail(5, 'Equip does not exist');
          const template = configuredEquip(tables, equip.tid);
          const openLevel = Number(tables.Const?.get(1)?.awaken_open ?? 0);
          if (openLevel > 0 && Number(model.role.level ?? 0) < openLevel) fail(305, 'Equip awake is not unlocked');
          const limit = Number(template?.refine_limit_lv ?? 0);
          const current = Number(equip.refine ?? 0);
          if (current < limit) fail(305, 'Equip must reach the refine cap before awakening');
          const costs = new Map();
          for (const row of developmentCostRows(tables, 'Refine', current, current + 1)) addCosts(costs, row.cost);
          const consumed = consumeConfiguredCosts(model, costs);
          equip.refine = current + 1;
          equip.refine_exp = 0;
          writeRoleEquipList(modules, codec, equips);
          model.state.modules.value = [...modules];
          const value = { equip: cloneEquip(equip), res_change: { changes: consumed, is_overflow: false } };
          return {
            schema: 'pb_equip_awake_rsp',
            value,
            data: codec.pack('pb_equip_awake_rsp', value),
            valueForLog: { equipId: id, refine: equip.refine }
          };
        });
      }

      if (type === 1008) {
        // ResExchange rows describe the ore/billet conversion ladder; value is
        // the amount produced per converted unit. The ratio is a local-server
        // reading of those rows because the client manager only sends src/num/dst.
        const requests = input?.exchanges;
        if (!Array.isArray(requests) || requests.length === 0) fail(1, 'Equip resource exchange list is empty');
        return store.transaction(model => {
          const costs = new Map();
          const awards = new Map();
          for (const request of requests) {
            const src = safeNumber(request?.src, 'exchange source', { min: 1 });
            const num = safeNumber(request?.num, 'exchange count', { min: 1 });
            const dst = safeNumber(request?.dst, 'exchange target', { min: 1 });
            if (src === dst) fail(1, 'Exchange source and target are identical');
            const srcRow = tables.ResExchange?.get(src);
            const dstRow = tables.ResExchange?.get(dst);
            if (!srcRow || !dstRow) fail(5, 'Equip exchange configuration is missing');
            const produced = Math.floor(num * Number(srcRow.value ?? 1) / Number(dstRow.value ?? 1));
            if (produced <= 0) fail(1, 'Exchange amount is too small');
            costs.set(String(src), (costs.get(String(src)) ?? 0n) + BigInt(num));
            awards.set(String(dst), (awards.get(String(dst)) ?? 0n) + BigInt(produced));
          }
          const consumed = consumeConfiguredCosts(model, costs);
          const granted = grantResources(model, [...awards].map(([tid, count]) => [Number(tid), Number(count)]), readGameTables(), { codec });
          const value = { changes: [...consumed, ...granted.changes], is_overflow: false };
          return {
            schema: 'pb_res_to_client',
            value,
            data: codec.pack('pb_res_to_client', value),
            valueForLog: { exchanges: requests.length }
          };
        });
      }

      if (type === 1009) {
        // One-key batch refine advances requested equips (or all forged equips
        // when omitted) up to target_level / +1 level within refine_limit_lv.
        return store.transaction(model => {
          const modules = new Map(model.state.modules.value);
          const equips = ensureAllEquipSlots(readRoleEquipList(modules, codec), totalSlots);
          const updated = [];
          const costs = new Map();
          const multi = [];
          const requests = Array.isArray(input?.equips) && input.equips.length > 0 ? input.equips : null;
          if (requests) {
            for (const req of requests) {
              const normalized = normalizeRefineRequest(req);
              const equip = equips.find(item => Number(item.id) === normalized.equip_id);
              if (!equip || Number(equip.tid ?? 0) <= 0) fail(5, 'Equip does not exist');
              const template = configuredEquip(tables, equip.tid);
              const limit = Number(template?.refine_limit_lv ?? 0);
              const current = Number(equip.refine ?? 0);
              let target = normalized.target_level > 0 ? normalized.target_level : current + 1;
              if (limit > 0 && target > limit) target = limit;
              if (target <= current) continue;
              for (const row of developmentCostRows(tables, 'Refine', current, target)) addCosts(costs, row.cost);
              equip.refine = target;
              equip.refine_exp = 0;
              for (let i = 0; i < target - current; i++) multi.push(1);
              updated.push(cloneEquip(equip));
            }
          } else {
            for (const equip of equips) {
              if (Number(equip.tid ?? 0) <= 0) continue;
              const template = configuredEquip(tables, equip.tid);
              const limit = Number(template?.refine_limit_lv ?? 0);
              const current = Number(equip.refine ?? 0);
              if (limit > 0 && current >= limit) continue;
              for (const row of developmentCostRows(tables, 'Refine', current, current + 1)) addCosts(costs, row.cost);
              equip.refine = current + 1;
              equip.refine_exp = 0;
              multi.push(1);
              updated.push(cloneEquip(equip));
            }
          }
          if (!updated.length) fail(305, 'No equips can be refined');
          const consumed = consumeConfiguredCosts(model, costs);
          writeRoleEquipList(modules, codec, equips);
          model.state.modules.value = [...modules];
          const value = { equips: updated, res_change: { changes: consumed, is_overflow: false }, multi, times: multi.length };
          return {
            schema: 'pb_equip_refine_one_key_batch_rsp',
            value,
            data: codec.pack('pb_equip_refine_one_key_batch_rsp', value),
            valueForLog: { refined: updated.length }
          };
        });
      }

      fail(1, 'Unsupported equip command');
    }
  };
}
