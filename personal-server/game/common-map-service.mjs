import { GameError } from './hero-progression.mjs';
import { COMMON_MAP_LAYOUT_GAP } from '../config/common-map-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { grantResources } from './resources.mjs';

// CommonMapCmd 90601-90603.
//
// Evidence:
// - CommonMapTable.CommonMap[1] (TID_PET_PLAY, 魔灵大陆) uses init_pb_struct =
//   pb_pet_play_master.
// - Client scripts (CommonMapMgr, PetPlayMgr, PetPlayDataMgr, PetPlayMapData)
//   ship the full map layout in pet_play_map_01.lua (width=17, height=41,
//   initPos={x:8, y:40}) and PetPlayTable.Period[1] (init_award=[[807002,10]]).
// - Login module 160 carries pb_pet_play_master.
// - Unsupported map_tids still fail closed with code 5 and COMMON_MAP_LAYOUT_GAP.
const MAP_TID_PET_PLAY = 1;
const PET_PLAY_MODULE_ID = 160;
const PET_PLAY_DEFAULT_PERIOD = 1;
const PET_PLAY_DEFAULT_MAP_INDEX = 1;
const PET_PLAY_INIT_X = 8;
const PET_PLAY_INIT_Y = 40;
const PET_PLAY_INIT_AWARD = [[807002, 10]];

function currentWeekMonday0500Cst(nowMs) {
  const shiftedSec = Math.floor(nowMs / 1000) + 3 * 3600;
  const dayIndex = Math.floor(shiftedSec / 86400);
  const daysSinceMonday = ((dayIndex + 3) % 7 + 7) % 7;
  return (dayIndex - daysSinceMonday) * 86400 - 3 * 3600;
}

function ensureTables(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS pet_play_state (' +
      'role_id INTEGER PRIMARY KEY,' +
      'state_json TEXT NOT NULL,' +
      'updated_at TEXT NOT NULL)'
  );
  db.exec(
    'CREATE TABLE IF NOT EXISTS pet_play_claims (' +
      'role_id INTEGER NOT NULL,' +
      'claim_key TEXT NOT NULL,' +
      'created_at TEXT NOT NULL,' +
      'PRIMARY KEY(role_id, claim_key))'
  );
}

function defaultPetPlayState(nowMs) {
  return {
    init_time: currentWeekMonday0500Cst(nowMs),
    period: PET_PLAY_DEFAULT_PERIOD,
    map_index: PET_PLAY_DEFAULT_MAP_INDEX,
    map: {
      x: PET_PLAY_INIT_X,
      y: PET_PLAY_INIT_Y,
      line_list: [],
      evt_list: [],
      buff_list: []
    },
    is_rev: false
  };
}

function normalizeNode(node) {
  return {
    x: Number(node?.x ?? 0),
    y: Number(node?.y ?? 0),
    type: Number(node?.type ?? 0),
    db_data: Number(node?.db_data ?? 0),
    cfg_data: Number(node?.cfg_data ?? 0),
    is_over: Boolean(node?.is_over),
    ext_data: Buffer.isBuffer(node?.ext_data) ? node.ext_data : Buffer.alloc(0)
  };
}

function toPbPetPlay(state) {
  return {
    init_time: Number(state.init_time ?? 0),
    period: Number(state.period ?? PET_PLAY_DEFAULT_PERIOD),
    map_index: Number(state.map_index ?? PET_PLAY_DEFAULT_MAP_INDEX),
    map: {
      x: Number(state.map?.x ?? PET_PLAY_INIT_X),
      y: Number(state.map?.y ?? PET_PLAY_INIT_Y),
      line_list: Array.isArray(state.map?.line_list) ? state.map.line_list.map(normalizeNode) : [],
      evt_list: Array.isArray(state.map?.evt_list) ? state.map.evt_list.map(normalizeNode) : [],
      buff_list: Array.isArray(state.map?.buff_list) ? state.map.buff_list.map(Number) : []
    },
    is_rev: Boolean(state.is_rev)
  };
}

function readPetPlayState(db, roleId) {
  const row = db.prepare('SELECT state_json FROM pet_play_state WHERE role_id=?').get(roleId);
  if (!row?.state_json) return null;
  try {
    return JSON.parse(row.state_json);
  } catch {
    return null;
  }
}

function writePetPlayState(db, roleId, state, nowMs) {
  db.prepare(
    'INSERT OR REPLACE INTO pet_play_state (role_id, state_json, updated_at) VALUES (?,?,?)'
  ).run(roleId, JSON.stringify(state), new Date(nowMs).toISOString());
}

export function createCommonMapService({
  store = null,
  codec = null,
  tables = null,
  gameTables = null,
  now = Date.now,
  logger = () => {}
} = {}) {
  const unavailable = () => new GameError(5, COMMON_MAP_LAYOUT_GAP);
  const resourceTables = () => (gameTables ? gameTables : readGameTables());
  const log = event => { try { logger(event); } catch {} };

  function loginPayload(roleId = null) {
    if (!store || !codec) return Buffer.alloc(0);
    return store.inspect(db => {
      ensureTables(db);
      const targetRoleId = roleId ?? store.state()?.roleId;
      if (!targetRoleId) return Buffer.alloc(0);
      const state = readPetPlayState(db, targetRoleId);
      if (!state) return Buffer.alloc(0);
      const play = toPbPetPlay(state);
      return codec.pack('pb_pet_play_master', { old_play: play, new_play: play });
    });
  }

  function initMap(input) {
    const mapTid = Number(input?.map_tid ?? 0);
    if (mapTid !== MAP_TID_PET_PLAY || !store || !codec) {
      log({
        event: 'common_map_command_refused',
        type: 90601,
        mapTid,
        tableAvailable: Boolean(tables?.available),
        mapRows: tables?.maps?.size ?? 0
      });
      throw unavailable();
    }
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const roleId = model.state.roleId;
      let state = readPetPlayState(db, roleId);
      const weekStart = currentWeekMonday0500Cst(nowMs);
      if (!state || Number(state.init_time ?? 0) < weekStart) {
        state = defaultPetPlayState(nowMs);
        writePetPlayState(db, roleId, state, nowMs);
      }
      const claimKey = `init:${state.init_time}:${state.period}`;
      let changes = [];
      const alreadyClaimed = db
        .prepare('SELECT 1 FROM pet_play_claims WHERE role_id=? AND claim_key=?')
        .get(roleId, claimKey);
      if (!alreadyClaimed) {
        const reward = grantResources(model, PET_PLAY_INIT_AWARD, resourceTables(), { codec });
        changes = reward.changes ?? [];
        db.prepare('INSERT INTO pet_play_claims (role_id, claim_key, created_at) VALUES (?,?,?)').run(
          roleId,
          claimKey,
          new Date(nowMs).toISOString()
        );
      }
      const play = toPbPetPlay(state);
      const funBin = codec.pack('pb_pet_play_master', { old_play: play, new_play: play });
      log({
        event: 'common_map_pet_play_initialized',
        mapTid,
        period: state.period,
        mapIndex: state.map_index,
        initTime: state.init_time,
        awardCount: changes.length
      });
      return {
        value: { mapTid, period: state.period, mapIndex: state.map_index, initTime: state.init_time, changes: changes.length },
        data: codec.pack('pb_common_map_init_back', {
          fun_bin: funBin,
          res: { changes, is_overflow: false }
        })
      };
    });
  }

  function triggerNode(input) {
    const mapTid = Number(input?.map_tid ?? 0);
    if (mapTid !== MAP_TID_PET_PLAY || !store || !codec) {
      log({ event: 'common_map_command_refused', type: 90602, mapTid });
      throw unavailable();
    }
    const subId = Number(input?.sub_id ?? 0);
    const isLine = Boolean(input?.is_line);
    const x = Number(input?.x ?? 0);
    const y = Number(input?.y ?? 0);
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const roleId = model.state.roleId;
      let state = readPetPlayState(db, roleId);
      if (!state) state = defaultPetPlayState(nowMs);
      if (!state.map) state.map = defaultPetPlayState(nowMs).map;
      const listKey = isLine ? 'line_list' : 'evt_list';
      if (!Array.isArray(state.map[listKey])) state.map[listKey] = [];
      let node = state.map[listKey].find(entry => Number(entry.x) === x && Number(entry.y) === y);
      if (!node) {
        node = { x, y, type: 0, db_data: 0, cfg_data: 0, is_over: true };
        state.map[listKey].push(node);
      } else {
        node.is_over = true;
      }
      if (isLine) {
        state.map.x = x;
        state.map.y = y;
      }
      writePetPlayState(db, roleId, state, nowMs);
      log({ event: 'common_map_node_triggered', mapTid, subId, isLine, x, y });
      return {
        value: { mapTid, subId, isLine, x, y },
        data: codec.pack('pb_common_map_node_trigger_back', {
          res: { changes: [], is_overflow: false },
          map_tid: mapTid,
          sub_id: subId,
          trigger_node: normalizeNode(node),
          add_buff_list: []
        })
      };
    });
  }

  function sweepTrigger(input) {
    const mapTid = Number(input?.map_tid ?? 0);
    if (mapTid !== MAP_TID_PET_PLAY || !store || !codec) {
      log({ event: 'common_map_command_refused', type: 90603, mapTid });
      throw unavailable();
    }
    const subId = Number(input?.sub_id ?? 0);
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const roleId = model.state.roleId;
      let state = readPetPlayState(db, roleId);
      if (!state) {
        state = defaultPetPlayState(nowMs);
        writePetPlayState(db, roleId, state, nowMs);
      }
      log({ event: 'common_map_sweep_triggered', mapTid, subId });
      return {
        value: { mapTid, subId },
        data: codec.pack('pb_common_map_sweep_trigger_back', {
          res: { changes: [], is_overflow: false },
          map_info: toPbPetPlay(state).map
        })
      };
    });
  }

  return {
    moduleId: PET_PLAY_MODULE_ID,
    supports: type => [90601, 90602, 90603].includes(type),
    loginPayload,
    execute(type, input) {
      if (type === 90601) return initMap(input);
      if (type === 90602) return triggerNode(input);
      if (type === 90603) return sweepTrigger(input);
      throw new GameError(1, 'Unsupported common map command');
    }
  };
}
