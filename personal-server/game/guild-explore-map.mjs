import { readTableAsset, rowsOf, byTid } from '../config/dungeon-activity-tables.mjs';
import { GameError } from './hero-progression.mjs';
import { currentGuild } from './guild-roster-service.mjs';
import { grantResources } from './resources.mjs';
import { ensureTables, readActivityState, writeActivityState } from './dungeon-activity-shared.mjs';

const table = readTableAsset('GuildExploreTable');
const boxes = byTid(rowsOf(table, 'Box'));
const portals = byTid(rowsOf(table, 'Portal'));
const positions = rowsOf(table, 'PrePos');
const groups = rowsOf(table, 'BatchPickUpBox')[0].box_info;
const walkable = new Set(rowsOf(table, 'Range')[0].col_row_pos_list.flat().map(row => row[0]));
const preBoxes = new Map();
const monsters = [];
const boxIds = new Map([
  ['$龙息之地宝箱表:无钥匙蓝宝箱$', 49],
  ['$龙息之地宝箱表:无钥匙紫宝箱$', 50],
  ['$龙息之地宝箱表:无钥匙橙宝箱$', 51],
  ['$龙息之地宝箱表:充能石$', 8]
]);
for (const row of positions) {
  if (row.award_id === 0) continue; // The client creates the exit itself.
  if (row.award_id === '$龙息之地怪物表:普通怪$') {
    monsters.push({ tid: 1, map_node_id: row.tid, index: 1, type: 4 });
  } else {
    const tid = boxIds.get(row.award_id);
    if (!boxes.has(tid)) throw new Error(`Unknown GuildExplore PrePos ${row.tid}`);
    preBoxes.set(row.tid, tid);
  }
}

export function exploreState(db, roleId) {
  ensureTables(db);
  return readActivityState(db, roleId, 'guild_explore_map', {
    finished: false, collected: [], unlocked: []
  });
}

export function prePerson(state) {
  return {
    state: state.finished ? 2 : 1,
    box_list: [...preBoxes].filter(([id]) => !state.collected.includes(id))
      .map(([map_node_id, tid]) => ({ map_node_id, tid, type: 3 })),
    monster_list: monsters
  };
}

function membership(model, codec) {
  const { guildId, guild } = currentGuild(model, codec);
  if (!guild.member_list.some(member => Number(member.role_id) === Number(model.state.roleId))) {
    throw new GameError(5, 'Guild map membership mismatch');
  }
  return Number(guildId);
}

export function enterExploreMap(model, db, codec, mapId, now) {
  const scene = mapId % 100;
  if (mapId < 100 || (scene !== 14 && scene !== 10)) return null;
  if (Math.floor(mapId / 100) !== membership(model, codec)) throw new GameError(5, 'Guild map membership mismatch');
  const state = exploreState(db, model.state.roleId);
  if (scene === 14) {
    return {
      born: 10027,
      // GuildExploreMapPreData creates the private decorations from func_data.
      func_data: codec.pack('pb_guild_explore_enter_pre_back', {
        pre_person: prePerson(state), res: { changes: [] }
      })
    };
  }
  if (!state.finished) throw new GameError(5, 'Finish the exploration introduction first');
  const box_list = groups.flat().filter(id => !state.collected.includes(id))
    .map(map_node_id => ({ tid: 8, map_node_id, type: 3 }));
  return {
    born: 180035,
    func_data: codec.pack('pb_guild_explore_enter_map_back', {
      map_person: { refresh_sec: now, box_list },
      guild_data: { flush_data: {}, stat_data: {}, active_data: {}, boss: { open_time: 1, end_time: 1 } }
    })
  };
}

export function exploreAction(model, db, codec, command, input, now, resourceTables) {
  const guildId = membership(model, codec);
  const role = model.state.roleId;
  const state = exploreState(db, role);
  const pre = command === 89319 || command === 89320;
  const mapId = guildId * 100 + (pre ? 14 : 10);
  const present = db.prepare("SELECT 1 FROM sqlite_master WHERE name='community_map_presence'").get()
    && db.prepare('SELECT 1 FROM community_map_presence WHERE map_id=? AND role_id=?').get(mapId, role);
  if (!present || pre === state.finished) throw new GameError(5, 'Guild exploration map is not active');
  let changes = [];
  let dest;
  if (command === 89320) {
    state.finished = true;
  } else if (command === 89319 || command === 89302) {
    const ids = (Array.isArray(input) ? input : [input]).map(Number);
    const group = pre ? [ids[0]] : groups.find(row => row.includes(ids[0]));
    if (!ids.length || !group || new Set(ids).size !== ids.length ||
        ids.some(id => !group.includes(id) || state.collected.includes(id) || (pre && !preBoxes.has(id)))) {
      throw new GameError(5, 'Invalid or collected exploration box');
    }
    const awards = ids.flatMap(id => boxes.get(pre ? preBoxes.get(id) : 8).fixed_award);
    changes = grantResources(model, awards, resourceTables()).changes;
    state.collected.push(...ids);
  } else if (command === 89317) {
    const tid = Number(input);
    if (!portals.has(tid)) throw new GameError(5, 'Unknown portal');
    if (!state.unlocked.includes(tid)) state.unlocked.push(tid);
  } else if (command === 89303) {
    const start = Number(input?.start_tid);
    const target = Number(input?.target_tid);
    if (start === target || !state.unlocked.includes(start) || !state.unlocked.includes(target)) {
      throw new GameError(5, 'Portal is locked');
    }
    dest = portals.get(target).landing_pos;
  } else {
    dest = Number(input?.target_loc);
    if (!walkable.has(dest) || Number(input?.energy ?? 0) !== 0) throw new GameError(5, 'Invalid exploration move');
  }
  if (dest) db.prepare('UPDATE community_map_presence SET loc_index=?,updated_at=? WHERE map_id=? AND role_id=?')
    .run(dest, Math.floor(now / 1000), mapId, role);
  writeActivityState(db, role, 'guild_explore_map', state, now);
  const data = command === 89320 || command === 89317 ? Buffer.alloc(0) : codec.pack('pb_res_to_client', { changes });
  return { data, value: { guildId, changes: changes.length } };
}
