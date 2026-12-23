import { readTableAsset, rowsOf, byTid } from '../config/dungeon-activity-tables.mjs';
import { GameError } from './hero-progression.mjs';
import { currentGuild } from './guild-roster-service.mjs';
import { consumeResources, grantResources } from './resources.mjs';
import { gameDayIndex } from './time.mjs';
import { setBit, hasBit } from './bit-block.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { simulateMultiTeamEncounter } from './mission-fight-service.mjs';
import { activityFightResponse } from './activity-fight-response.mjs';
import { ensureTables, readActivityState, writeActivityState } from './dungeon-activity-shared.mjs';

const table = readTableAsset('GuildExploreTable');
const fightSource = readTableAsset('GuildExploreFightTable');
const fights = { Fight: byTid(rowsOf(fightSource, 'Fight')), Team: byTid(rowsOf(fightSource, 'Team')) };
const levels = byTid(rowsOf(table, 'BuildLevel'));
const monsterTypes = byTid(rowsOf(table, 'Monster'));
const wolfRules = rowsOf(table, 'WolfConst')[0];
const wolfTypes = byTid(rowsOf(table, 'Wolf'));
const attacks = byTid(rowsOf(table, 'AttackWolf'));
const energy = rowsOf(table, 'Const')[0];
const boxes = byTid(rowsOf(table, 'Box'));
const portals = byTid(rowsOf(table, 'Portal'));
const positions = rowsOf(table, 'PrePos');
const groups = rowsOf(table, 'BatchPickUpBox')[0].box_info;
const walkable = new Set(rowsOf(table, 'Range')[0].col_row_pos_list.flat().map(row => row[0]));
const preBoxes = new Map();
const monsters = [];
// Local fixed anchors on the shipped walkable grid. The server placement
// function is absent from the client. Keep these separate from PrePos.
const buildings = [{ tid: 1, map_node_id: 170030 }, { tid: 2, map_node_id: 220030 }];
const patrol = [180033, 210031, 110023, 240021].map((map_node_id, i) => ({
  map_node_id, tid: i % 3 + 1, type: 4, index: 1
}));
for (const node of [...buildings, ...patrol]) {
  if (!walkable.has(node.map_node_id)) throw new Error(`Invalid GuildExplore anchor ${node.map_node_id}`);
}

function monsterList(rows, state) {
  return rows.filter(row => !state.defeated.includes(row.map_node_id)).map(row => ({
    ...row,
    // LineupSnapshotMgr.ParseRobotId: type 2, lineup 1, CustomRobotFigure 1.
    snapshot_key: { role_id: '-201001', day: state.day, power: state.power }
  }));
}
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

export function exploreState(db, roleId, now = Date.now()) {
  ensureTables(db);
  const state = readActivityState(db, roleId, 'guild_explore_map', {
    finished: false, collected: [], unlocked: [], defeated: [], claims: {}, wolfCount: 0
  });
  const day = gameDayIndex(now);
  if (state.day && day !== state.day) {
    state.collected = state.collected.filter(id => preBoxes.has(id));
    state.defeated = state.defeated.filter(id => monsters.some(m => m.map_node_id === id));
    state.wolfCount = 0;
  }
  state.day = day;
  return state;
}

function sharedState(db, guildId, now) {
  const shared = readActivityState(db, guildId, 'guild_explore_shared', {
    builds: buildings.map(node => ({ ...node, level: 0, occupy_list: [] })), wolves: []
  });
  if (now) {
    shared.wolves = shared.wolves.filter(wolf => gameDayIndex(now) - wolf.day < wolfTypes.get(wolf.tid).award_day);
  }
  return shared;
}

export function buildClaims(state) {
  return buildings.map(({ map_node_id }) => ({
    map_node_id, level_award_state: Buffer.from(state.claims[map_node_id] ?? 'AA==', 'base64')
  }));
}

export function guildMapData(db, guildId) {
  return { build_list: sharedState(db, guildId).builds, flush_data: {}, stat_data: {}, active_data: {},
    boss: { open_time: 1, end_time: 1 } };
}

export function prePerson(state) {
  return {
    state: state.finished ? 2 : 1,
    box_list: [...preBoxes].filter(([id]) => !state.collected.includes(id))
      .map(([map_node_id, tid]) => ({ map_node_id, tid, type: 3 })),
    monster_list: monsterList(monsters, state)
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
  const state = exploreState(db, model.state.roleId, now);
  state.power = Number(model.state.rolePower?.power ?? 0);
  let changes = [];
  if (state.energyDay !== state.day) {
    const current = Number(model.resources.get(String(energy.energy))?.num ?? 0);
    const missing = energy.energy_init - current;
    if (missing > 0) changes = grantResources(model, [[energy.energy, missing]], readGameTables()).changes;
    state.energyDay = state.day;
  }
  writeActivityState(db, model.state.roleId, 'guild_explore_map', state, now * 1000);
  if (scene === 14) {
    return {
      born: 10027,
      // GuildExploreMapPreData creates the private decorations from func_data.
      func_data: codec.pack('pb_guild_explore_enter_pre_back', {
        pre_person: prePerson(state), res: { changes }
      })
    };
  }
  if (!state.finished) throw new GameError(5, 'Finish the exploration introduction first');
  const guildId = Math.floor(mapId / 100);
  const shared = sharedState(db, guildId, now);
  const occupied = new Set(shared.wolves.map(wolf => wolf.map_node_id));
  const box_list = groups.flat().filter(id => !state.collected.includes(id) && !occupied.has(id))
    .map(map_node_id => ({ tid: 8, map_node_id, type: 3 }));
  const dynamic_node_list = [
    ...shared.builds.map(build => decoration(codec, build, 7, 'pb_guild_explore_build')),
    ...shared.wolves.map(wolf => decoration(codec, wolf, 13, 'pb_guild_explore_wolf', wolfTypes.get(wolf.tid).style))
  ];
  return {
    born: 180035,
    dynamic_node_list,
    func_data: codec.pack('pb_guild_explore_enter_map_back', {
      map_person: { refresh_sec: now, box_list, monster_list: monsterList(patrol, state) },
      guild_data: guildMapData(db, guildId), res: { changes }
    })
  };
}

function decoration(codec, node, type, schema, style_id = 0) {
  return { id: node.map_node_id, loc_index: node.map_node_id, type, style_id, state: 1,
    extra_data: codec.pack(schema, node) };
}

function activeMap(model, db, codec, pre, now) {
  const guildId = membership(model, codec);
  const role = model.state.roleId;
  const state = exploreState(db, role, now);
  const mapId = guildId * 100 + (pre ? 14 : 10);
  const present = db.prepare("SELECT 1 FROM sqlite_master WHERE name='community_map_presence'").get()
    && db.prepare('SELECT 1 FROM community_map_presence WHERE map_id=? AND role_id=?').get(mapId, role);
  if (!present || pre === state.finished) throw new GameError(5, 'Guild exploration map is not active');
  return { guildId, role, state, mapId };
}

export function isExploreFight(tid) {
  return fights.Fight.has(tid);
}

export function exploreFight(store, codec, request, nodeId, now, gameTables) {
  const tid = Number(request.fight_tid);
  const fight = fights.Fight.get(tid);
  const pre = tid === 8300004;
  return store.transaction((model, db) => {
    const { guildId, role, state } = activeMap(model, db, codec, pre, now);
    const shared = sharedState(db, guildId, now);
    const build = shared.builds.find(row => row.map_node_id === nodeId);
    const monster = (pre ? monsters : patrol).find(row => row.map_node_id === nodeId);
    if (build) {
      if (levels.get(build.tid * 100 + build.level + 1)?.fight_tid !== tid) {
        throw new GameError(5, 'Invalid building challenge level');
      }
    } else if (!monster || state.defeated.includes(nodeId) || tid !== (pre ? 8300004 : 8300002)) {
      throw new GameError(5, 'Invalid exploration monster');
    }
    const rules = monster && monsterTypes.get(monster.tid);
    const changes = rules ? consumeResources(model, rules.consume, 301, { now }).changes : [];
    const result = simulateMultiTeamEncounter({
      codec, model, mission: { missionId: tid }, request: {}, at: now, attributeTables: readAttributeTables(),
      encounter: { mission: { fight: tid }, fight, fightTables: fights, tables: readMissionTables(),
        seedKey: `${guildId}:${nodeId}:${now}` }
    });
    const pushes = [];
    if (result.finalResult === 1) {
      if (build) {
        build.level++;
        build.occupy_list.push(role);
        writeActivityState(db, guildId, 'guild_explore_shared', shared, now);
        pushes.push({ type: 7405, data: codec.pack('pb_guild_explore_build', build) });
      } else {
        state.defeated.push(nodeId);
        changes.push(...grantResources(model, rules.fixed_award, gameTables).changes);
        writeActivityState(db, role, 'guild_explore_map', state, now);
      }
    }
    const report = {
      id: String(now), tid, type: fight.type, atk_role_id: role, def_role_id: 0,
      battle_list: result.battleList, time: Math.floor(now / 1000), final_result: result.finalResult,
      team_count: result.teamCount
    };
    const payload = build ? codec.pack('pb_res_to_client', { changes })
      : codec.pack('pb_guild_explore_atk_monster', { res: { changes } });
    return { ...activityFightResponse(codec, request, report, payload), pushes, guildId };
  });
}

function updateWolf(wolf, seconds) {
  const attack = attacks.get(wolf.role_list.length);
  if (!attack) return;
  const ticks = Math.max(0, Math.floor((seconds - wolf.start_time) / attack.unit_time));
  wolf.hp = Math.max(0, wolf.hp - ticks * attack.unit_hp);
  wolf.start_time += ticks * attack.unit_time;
}

export function exploreAction(model, db, codec, command, input, now, resourceTables, day) {
  const pre = command === 89319 || command === 89320;
  const { guildId, role, state, mapId } = activeMap(model, db, codec, pre, now);
  const shared = sharedState(db, guildId, now);
  const pushes = [];
  const seconds = Math.floor(now / 1000);
  let changes = [];
  let dest;
  if (command === 89311) {
    const id = Number(input?.map_node_id);
    const level = Number(input?.level);
    const build = shared.builds.find(row => row.map_node_id === id);
    const bits = Buffer.from(state.claims[id] ?? 'AA==', 'base64');
    if (!build || !Number.isInteger(level) || level < 1 || level > build.level || hasBit(bits, level)) {
      throw new GameError(5, 'Building reward unavailable');
    }
    const res = grantResources(model, levels.get(build.tid * 100 + level).upgrade_award, resourceTables());
    const level_award_state = setBit(bits, level);
    state.claims[id] = level_award_state.toString('base64');
    writeActivityState(db, role, 'guild_explore_map', state, now);
    return { data: codec.pack('pb_guild_explore_build_award_back', { level_award_state, res }), value: { guildId } };
  } else if (command === 89321 || command === 89322) {
    const wolf = shared.wolves.find(row => row.map_node_id === Number(input));
    if (!wolf) throw new GameError(5, 'Unknown exploration wolf');
    updateWolf(wolf, seconds);
    const participant = wolf.role_list.find(row => row.role_id === role);
    if (command === 89321) {
      if (!wolf.hp || participant || wolf.role_list.length >= wolfRules.fight_count) throw new GameError(5, 'Cannot join wolf hunt');
      if (!wolf.role_list.length) wolf.start_time = seconds;
      wolf.role_list.push({ role_id: role, is_rev: false });
    } else {
      if (wolf.hp || !participant || participant.is_rev || state.wolfCount >= wolfRules.day_award_count) {
        throw new GameError(5, 'Wolf reward unavailable');
      }
      changes = grantResources(model, wolfTypes.get(wolf.tid).fixed_award, resourceTables()).changes;
      participant.is_rev = true;
      state.wolfCount++;
    }
    pushes.push({ type: 7406, data: codec.pack('pb_guild_explore_wolf', wolf) });
    writeActivityState(db, guildId, 'guild_explore_shared', shared, now);
  } else if (command === 89320) {
    state.finished = true;
  } else if (command === 89319 || command === 89302) {
    const ids = (Array.isArray(input) ? input : [input]).map(Number);
    const group = pre ? [ids[0]] : groups.find(row => row.includes(ids[0]));
    if (!ids.length || !group || new Set(ids).size !== ids.length || shared.wolves.some(wolf => ids.includes(wolf.map_node_id)) ||
        ids.some(id => !group.includes(id) || state.collected.includes(id) || (pre && !preBoxes.has(id)))) {
      throw new GameError(5, 'Invalid or collected exploration box');
    }
    const awards = ids.flatMap(id => boxes.get(pre ? preBoxes.get(id) : 8).fixed_award);
    changes = grantResources(model, awards, resourceTables()).changes;
    state.collected.push(...ids);
    if (!pre && day >= wolfRules.touch_day && shared.wolves.length < wolfRules.map_count &&
        !shared.wolves.some(row => row.map_node_id === ids[0])) {
      const cfg = wolfTypes.get(1 + groups.indexOf(group) % wolfTypes.size);
      const wolf = { tid: cfg.tid, map_node_id: ids[0], hp: cfg.hp, role_list: [], start_time: 0, day: state.day };
      shared.wolves.push(wolf);
      writeActivityState(db, guildId, 'guild_explore_shared', shared, now);
      const node = decoration(codec, wolf, 13, 'pb_guild_explore_wolf', cfg.style);
      pushes.push({ type: 4101, data: codec.pack('pb_realtime_map_add_node_back', { map_id: mapId, nodes: [node] }) });
    }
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
  const data = [89320, 89317, 89321].includes(command) ? Buffer.alloc(0) : codec.pack('pb_res_to_client', { changes });
  return { data, pushes, value: { guildId, changes: changes.length } };
}
