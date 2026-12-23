import { readDestinyPveTables, readTableAsset, rowsOf, byTid } from '../config/dungeon-activity-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { requestedTeamIndices, simulateMultiTeamEncounter } from './mission-fight-service.mjs';
import { serverDayNumber } from './activity-calendar.mjs';
import { wrapEtfBinary } from './etf-binary.mjs';
import { grantResources } from './resources.mjs';
import { activityFightResponse } from './activity-fight-response.mjs';
import {
  CODE_INVALID, CODE_STATE, ensureTables, fail, integer, readActivityState, writeActivityState, unixSeconds
} from './dungeon-activity-shared.mjs';

export const DESTINY_PVE_COMMANDS = [104701, 104702];
const ACTIVITY = 'destiny_pve';
const source = readTableAsset('DestinyPveFightTable');
const fightTables = { Fight: byTid(rowsOf(source, 'Fight')), Team: byTid(rowsOf(source, 'Team')) };
const cycleIds = [181028, 181029, 181030];
const isCorridor = id => Number(id) >= 181001 && Number(id) <= 181030;
const DESTINY_PVE_LINEUP_TYPE = 159;
const DESTINY_PVE_REQUIRED_TEAMS = 3;

export function corridorWindow(seconds, openedAt) {
  const last = readGameTables().Activity.get(181030);
  const duration = last.duration_day * 86400;
  const first = last.world_time + duration;
  if (seconds < first || serverDayNumber(openedAt, seconds) < last.join_server_day) return null;
  const index = Math.floor((seconds - first) / duration);
  const start = first + index * duration;
  return { id: cycleIds[index % cycleIds.length], start, end: start + duration, key: `${ACTIVITY}:${start}` };
}

function roleData(state) {
  return { layer: state.layer, fight_count: state.failures, fight_time: state.since, cd_time: state.cooldown };
}

function layerHistory(db, key, codec) {
  const rows = db.prepare(`SELECT layer, role_id, power, pass_time, count, snapshot FROM (
    SELECT *, count(*) OVER (PARTITION BY layer) AS count,
      row_number() OVER (PARTITION BY layer ORDER BY pass_time,rowid) AS place
    FROM destiny_pve_pass WHERE period=?
  ) WHERE place=1 ORDER BY layer`).all(key);
  return rows.map(({ snapshot, ...row }) => {
    const lineup = snapshot ? codec.unpack('pb_destiny_pve_layer_info', snapshot) : { lineup_list: [{ team_list: [] }] };
    return { ...row, ...lineup, update_time: row.pass_time };
  });
}

function lineupSnapshot(model, codec, type) {
  const saved = model.playLineups.find(row => Number(row.type) === type);
  const lineup = saved?.team_list?.length ? saved : model.playLineups.find(row => Number(row.type) === 1);
  const ids = new Set(lineup.team_list.flatMap(team => team.fighter_list.map(fighter => String(fighter.hero_id))));
  return codec.pack('pb_destiny_pve_layer_info', {
    lineup_list: [lineup], hero_list: model.heroInfo.hero_list.filter(hero => ids.has(String(hero.uid)))
  });
}

export function createDestinyPveService({
  store, codec, tables = readDestinyPveTables(), now = Date.now, logger = () => {},
  serverOpenedAt = store.serverOpenedAt
}) {
  const log = event => { try { logger(event); } catch {} };
  if (!tables?.layers?.size) throw new Error('Destiny PvE configuration is unavailable');

  function supports(type) { return DESTINY_PVE_COMMANDS.includes(type); }

  const layers = byTid([...tables.layers.values()].filter(row => row.version === 4), 'layer');
  const rules = tables.const;
  const windowAt = seconds => corridorWindow(seconds, serverOpenedAt);
  store.inspect(db => {
    ensureTables(db);
    db.exec(`CREATE TABLE IF NOT EXISTS destiny_pve_pass (
      period TEXT NOT NULL, layer INTEGER NOT NULL, role_id INTEGER NOT NULL,
      pass_time INTEGER NOT NULL, power INTEGER NOT NULL, PRIMARY KEY(period,layer,role_id))`);
    if (!db.prepare('PRAGMA table_info(destiny_pve_pass)').all().some(column => column.name === 'snapshot')) {
      db.exec('ALTER TABLE destiny_pve_pass ADD COLUMN snapshot BLOB');
    }
  });

  function progress(db, roleId, period, seconds) {
    const state = readActivityState(db, roleId, period.key, { layer: 0, failures: 0, since: 0, cooldown: 0 });
    if (state.cooldown ? seconds >= state.cooldown : seconds >= state.since + rules.minute * 60) {
      state.failures = state.since = state.cooldown = 0;
    }
    return state;
  }

  function ensureLoginState(seconds = unixSeconds(now())) {
    const period = windowAt(seconds);
    if (!period) return false;
    return store.transaction(model => {
      const heroList = (Array.isArray(model.heroInfo?.hero_list) ? model.heroInfo.hero_list : [])
        .filter(hero => Number(hero?.tid) > 0 && Number(hero?.tid) < 9000000);
      const ownedByUid = new Map(heroList.map(hero => [String(hero.uid), hero]));
      if (ownedByUid.size < DESTINY_PVE_REQUIRED_TEAMS) return false;

      const lineups = Array.isArray(model.playLineups) ? model.playLineups : [];
      const existing = lineups.find(row => Number(row?.type) === DESTINY_PVE_LINEUP_TYPE);
      const isCompleteThreeTeam = (() => {
        const teams = Array.isArray(existing?.team_list) ? existing.team_list : [];
        const seen = new Set();
        for (let teamId = 1; teamId <= DESTINY_PVE_REQUIRED_TEAMS; teamId += 1) {
          const team = teams.find(entry => Number(entry?.team_id) === teamId);
          const fighters = Array.isArray(team?.fighter_list) ? team.fighter_list : [];
          if (!fighters.length) return false;
          for (const fighter of fighters) {
            const uid = String(fighter?.hero_id ?? '');
            if (!ownedByUid.has(uid) || seen.has(uid)) return false;
            seen.add(uid);
          }
        }
        return true;
      })();
      if (isCompleteThreeTeam) return false;

      const curIndex = Number(model.lineups?.cur_pre_index ?? 1) || 1;
      const preset = (model.lineups?.pre_lineups ?? []).find(entry => Number(entry?.index) === curIndex)
        ?? model.lineups?.pre_lineups?.[0]
        ?? null;
      const mainTeam = lineups.find(row => Number(row?.type) === 1)?.team_list?.[0] ?? null;
      const sourceTeam = preset?.lineup?.fighter_list?.length
        ? preset.lineup
        : (mainTeam?.fighter_list?.length ? mainTeam : null);
      if (!sourceTeam) return false;

      const validCells = new Set(
        (model.heroInfo?.cell_list ?? []).map(cell => Number(cell?.index)).filter(idx => Number.isSafeInteger(idx) && idx > 0)
      );
      const slotTemplates = [];
      const usedTemplateLocs = new Set();
      const usedTemplateCells = new Set();
      for (const fighter of sourceTeam.fighter_list ?? []) {
        const loc = Number(fighter?.loc);
        const idx = Number(fighter?.index);
        if (
          loc >= 1 && loc <= 6 && !usedTemplateLocs.has(loc)
          && (!validCells.size || validCells.has(idx))
          && !usedTemplateCells.has(idx)
        ) {
          const cellIndex = idx || loc;
          usedTemplateLocs.add(loc);
          usedTemplateCells.add(cellIndex);
          slotTemplates.push({
            loc,
            index: cellIndex,
            equip_ids: Array.isArray(fighter?.equip_ids) && fighter.equip_ids.length
              ? [...fighter.equip_ids]
              : [1, 2, 3, 4].map(offset => (cellIndex - 1) * 4 + offset)
          });
        }
      }
      for (const idx of validCells) {
        if (slotTemplates.length >= 6 || usedTemplateCells.has(idx)) continue;
        let loc = 1;
        while (loc <= 6 && usedTemplateLocs.has(loc)) loc += 1;
        if (loc > 6) break;
        usedTemplateLocs.add(loc);
        usedTemplateCells.add(idx);
        slotTemplates.push({
          loc,
          index: idx,
          equip_ids: [1, 2, 3, 4].map(offset => (idx - 1) * 4 + offset)
        });
      }
      if (!slotTemplates.length) {
        for (let i = 1; i <= 6; i += 1) {
          slotTemplates.push({ loc: i, index: i, equip_ids: [1, 2, 3, 4].map(offset => (i - 1) * 4 + offset) });
        }
      }

      const rankedHeroes = [...heroList].sort((a, b) =>
        (Number(b?.level ?? 1) - Number(a?.level ?? 1))
        || (Number(b?.star ?? 0) - Number(a?.star ?? 0))
        || (Number(b?.quality ?? 0) - Number(a?.quality ?? 0))
        || (Number(b?.breakthrough_level ?? 0) - Number(a?.breakthrough_level ?? 0))
        || (Number(b?.uid ?? 0) - Number(a?.uid ?? 0))
      );

      const multiTwoTeam = lineups.find(row => Number(row?.type) === 103)?.team_list ?? [];
      const usedHeroIds = new Set();
      const builtTeams = [];

      for (let teamId = 1; teamId <= DESTINY_PVE_REQUIRED_TEAMS; teamId += 1) {
        const reserveForLater = DESTINY_PVE_REQUIRED_TEAMS - teamId;
        const maxFighters = Math.max(1, Math.min(slotTemplates.length, ownedByUid.size - usedHeroIds.size - reserveForLater));
        const existingTeam = (existing?.team_list ?? []).find(entry => Number(entry?.team_id) === teamId);
        const fallbackCandidate = teamId === 1
          ? sourceTeam
          : (teamId === 2 ? multiTwoTeam.find(entry => Number(entry?.team_id) === 2) ?? null : null);
        const candidate = (existingTeam?.fighter_list?.length ? existingTeam : fallbackCandidate) ?? null;

        const fighters = [];
        const teamLocs = new Set();
        const teamCells = new Set();
        if (candidate?.fighter_list?.length) {
          for (const rawFighter of candidate.fighter_list) {
            if (fighters.length >= maxFighters) break;
            const uid = String(rawFighter?.hero_id ?? '');
            const loc = Number(rawFighter?.loc);
            const idx = Number(rawFighter?.index);
            if (!ownedByUid.has(uid) || usedHeroIds.has(uid)) continue;
            if (!(loc >= 1 && loc <= 6) || teamLocs.has(loc)) continue;
            if ((validCells.size && !validCells.has(idx)) || teamCells.has(idx)) continue;
            usedHeroIds.add(uid);
            teamLocs.add(loc);
            teamCells.add(idx);
            const cloned = structuredClone(rawFighter);
            if (teamId !== 1) delete cloned.fetter_tid;
            fighters.push(cloned);
          }
        }

        for (const template of slotTemplates) {
          if (fighters.length >= maxFighters) break;
          if (teamLocs.has(template.loc) || teamCells.has(template.index)) continue;
          const pick = rankedHeroes.find(hero => !usedHeroIds.has(String(hero.uid)));
          if (!pick) break;
          const uid = String(pick.uid);
          usedHeroIds.add(uid);
          teamLocs.add(template.loc);
          teamCells.add(template.index);
          fighters.push({
            equip_ids: [...template.equip_ids],
            relic_ids: ['0', '0', '0', '0'],
            loc: template.loc,
            index: template.index,
            hero_id: uid
          });
        }

        if (!fighters.length) return false;
        const teamHeroTids = new Set(fighters.map(f => Number(ownedByUid.get(String(f.hero_id))?.tid ?? 0)));
        for (const fighter of fighters) {
          if (fighter.fetter_tid && teamHeroTids.has(Number(fighter.fetter_tid))) {
            delete fighter.fetter_tid;
          }
        }

        const baseShell = teamId === 1 && candidate
          ? structuredClone(candidate)
          : {
              artifact_list: [],
              lease_fighter_list: [],
              pet_list: [],
              elves_list: [],
              lease_pet: [],
              lease_elves: [],
              lease_artifact: []
            };
        baseShell.team_id = teamId;
        baseShell.fighter_list = fighters;
        builtTeams.push(baseShell);
      }

      if (existing) {
        existing.team_list = builtTeams;
      } else {
        lineups.push({ type: DESTINY_PVE_LINEUP_TYPE, team_list: builtTeams, custom_attr: [] });
        model.playLineups = lineups;
      }
      log({
        event: 'destiny_pve_lineup_seeded',
        type: DESTINY_PVE_LINEUP_TYPE,
        teams: builtTeams.map(team => ({ teamId: team.team_id, fighters: team.fighter_list.length }))
      });
      return true;
    });
  }

  function synchronizeLogin(activity, seconds) {
    const period = windowAt(seconds);
    if (!period) return null;
    const roleId = store.state().roleId;
    const state = store.inspect(db => progress(db, roleId, period, seconds));
    const payload = wrapEtfBinary(codec.pack('pb_destiny_pve_role', roleData(state)));
    activity.act_list = (activity.act_list ?? []).filter(row => !isCorridor(row.state_data?.act_id));
    activity.act_custom_list = (activity.act_custom_list ?? []).filter(row => !isCorridor(row.act_id));
    activity.act_custom_list.push({ act_id: period.id, fun_id: 181, start_time: period.start, end_time: period.end });
    activity.act_list.push({
      state_data: { act_id: period.id, cur_state_id: 50, history_time: [{ state_id: 50, enter_time: period.start }] },
      module_login_data: payload
    });
    return { ...period, payload };
  }

  function synchronizeFrame(player, server, period) {
    if (!period) return;
    const stage = { act_id: period.id, start_time: period.start, end_time: period.end, cur_stage_id: 50 };
    player.data_list = player.data_list.filter(row => !isCorridor(row.act_stage?.act_id));
    server.act_stage_list = server.act_stage_list.filter(row => !isCorridor(row.act_id));
    player.data_list.push({
      act_stage: { ...stage, history_time: [{ stage_id: 50, enter_time: period.start }] },
      module_login_data: period.payload
    });
    server.act_stage_list.push({
      ...stage, type: 181, ignore_fix_time: true,
      stage_time_list: [{ stage_id: 50, start_time: period.start, end_time: period.end }]
    });
  }

  async function fight(input, request = null) {
    const at = now();
    const seconds = unixSeconds(at);
    const period = windowAt(seconds);
    if (!period || Number(input?.activity_id) !== period.id) fail(CODE_STATE, 'Destiny PvE period is inactive');
    return store.transaction((model, db) => {
      const role = model.state.roleId;
      const state = progress(db, role, period, seconds);
      if (state.cooldown > seconds) fail(CODE_STATE, 'Destiny PvE cooldown is active');
      const layer = layers.get(state.layer + 1);
      if (!layer) fail(CODE_STATE, 'Destiny PvE final layer cleared');
      const config = fightTables.Fight.get(layer.fight_id);
      if (request && Number(request.fight_tid) !== config.tid) fail(CODE_STATE, 'Corridor fight does not match the current layer');
      const teamCount = requestedTeamIndices(model, {}, config.lineup).length;
      const ratios = [rules.one_team_ratio, rules.two_team_ratio, rules.three_team_ratio];
      if (teamCount < 1 || teamCount > ratios.length) fail(CODE_STATE, 'Destiny PvE requires one to three teams');
      const count = db.prepare('SELECT count(*) AS n FROM destiny_pve_pass WHERE period=? AND layer=?')
        .get(period.key, layer.layer).n;
      const reduction = Math.max(0, ...layer.count_weak_list.filter(([min]) => count >= min).map(([, rate]) => rate));
      // DestinyPveActFightMgr uses the ordinal of each opposing team.
      const npcTeamValues = ratios.map(ratio => new Map(rules.fight_attr_list.map(([key, value]) => {
        if (![1, 2, 24, 25].includes(key)) return [key, value];
        const weak = layer.attr.includes(key) ? reduction : 0;
        const base = Math.floor(value * layer.custom_power_rate * ratio / 1e8);
        return [key, Math.floor(base * (10000 - weak) / 10000)];
      })));
      const disabled = tables.press.get(layer.layer_press)?.disable_type ?? [];
      const outcome = simulateMultiTeamEncounter({
        codec, model, mission: { missionId: layer.tid }, request: {}, at, attributeTables: readAttributeTables(),
        encounter: {
          fight: config, fightTables, mission: { fight: config.tid }, tables: readMissionTables(),
          minimumTeams: 1, npcTeamValues, disableArtifact: disabled.includes(1),
          seedKey: `${period.start}:${layer.layer}:${seconds}`
        }
      });
      const won = outcome.finalResult === 1;
      const power = Number(model.state.rolePower?.power ?? outcome.battleList[0].atk_power);
      let changes = [];
      if (won) {
        const awards = [...layer.pass_award, ...layer.layer_award].filter(([tid, amount]) => tid > 0 && amount > 0);
        db.prepare(`INSERT INTO destiny_pve_pass(period,layer,role_id,pass_time,power,snapshot)
          VALUES (?,?,?,?,?,?)`).run(period.key, layer.layer, role, seconds, power,
          count === 0 ? lineupSnapshot(model, codec, config.lineup) : null);
        if (awards.length) changes = grantResources(model, awards, readGameTables()).changes;
        state.layer = layer.layer;
      } else {
        state.since ||= seconds;
        state.failures++;
        if (state.failures >= rules.fail_count) state.cooldown = seconds + rules.cd_minute * 60;
      }
      writeActivityState(db, role, period.key, state, at);
      const report = {
        id: String(at), tid: config.tid, type: config.type, atk_role_id: role, def_role_id: 0,
        battle_list: outcome.battleList, time: seconds, final_result: outcome.finalResult,
        finish: true, team_count: outcome.teamCount
      };
      const data = codec.pack('pb_destiny_pve_fight_rsp', {
        is_win: won, role_info: roleData(state), reports: [report], res: { changes },
        server_info: {
          layer_info_list: layerHistory(db, period.key, codec), power,
          npc_attr_list: config.def_team.flatMap((tid, index) => {
            const team = fightTables.Team.get(tid);
            const fixed_attr_list = [...npcTeamValues[index]].map(([key, value]) => ({ key, value }));
            return team.loc.map((loc, i) => ({ team_index: index + 1, loc, npc_tid: team.npc[i], fixed_attr_list }));
          })
        }
      });
      if (request) return activityFightResponse(codec, request, report, data);
      return { data, value: { layer: layer.layer, won, teamCount, activityId: period.id } };
    });
  }

  async function layerInfo(input) {
    const list = Array.isArray(input?.layer_list) ? input.layer_list : (Array.isArray(input) ? input : []);
    const period = windowAt(unixSeconds(now()));
    if (!period && !list.length) fail(CODE_INVALID, 'Destiny PvE layer list is empty');
    const requested = list.map(layer => integer(layer, 1, Number.MAX_SAFE_INTEGER, 'Invalid destiny PvE layer'));
    const rows = store.inspect(db => {
      ensureTables(db);
      if (period) {
        const history = layerHistory(db, period.key, codec);
        if (!requested.length) return history;
        const byLayer = new Map(history.map(row => [row.layer, row]));
        return [...new Set(requested)].map(layer => byLayer.get(layer) ?? { layer, count: 0 });
      }
      const byLayer = new Map(requested.map(layer => [layer, { layer, count: 0, role_id: 0, pass_time: 0, power: 0, update_time: 0 }]));
      const all = db.prepare("SELECT role_id, state_json FROM dungeon_activity_state WHERE activity='destiny_pve'").all();
      for (const row of all) {
        let parsed;
        try { parsed = JSON.parse(row.state_json); } catch { continue; }
        const passed = Number(parsed?.layer ?? 0);
        for (const entry of byLayer.values()) {
          if (passed < entry.layer) continue;
          entry.count += 1;
          const passTime = Number(parsed?.passTime ?? 0);
          if (!entry.pass_time || (passTime && passTime < entry.pass_time)) {
            entry.role_id = Number(row.role_id);
            entry.pass_time = passTime;
            entry.power = Number(parsed?.power ?? 0);
            entry.update_time = passTime;
          }
        }
      }
      return [...byLayer.values()];
    });
    log({ event: 'destiny_pve_layer_info_read', layers: requested.length, entries: rows.length });
    const power = Number(store.state().rolePower?.power ?? 0);
    return {
      serverUpdate: period && !requested.length && power > 0
        ? codec.pack('pb_destiny_pve_server', { power, layer_info_list: rows }) : null,
      value: { layers: requested.length },
      data: codec.pack('pb_destiny_pve_layer_info_rsq', {
        layer_info_list: rows.map(entry => ({
          layer: entry.layer,
          count: entry.count,
          hero_list: entry.hero_list ?? [],
          lineup_list: entry.lineup_list ?? [],
          update_time: entry.update_time,
          role_id: entry.role_id,
          pass_time: entry.pass_time,
          power: entry.power
        }))
      })
    };
  }

  // Seam for the fight pipeline: stores the authoritative pass and the first
  // pass timestamp/power used by 104702 aggregates.
  async function recordPass({ layer, simulation, power = 0 }) {
    const target = integer(layer, 1, Number.MAX_SAFE_INTEGER, 'Invalid destiny PvE layer');
    if (!tables.layers.has(target)) fail(CODE_STATE, 'Destiny PvE layer configuration is missing');
    if (!simulation || !Array.isArray(simulation.events)) fail(CODE_INVALID, 'Destiny PvE pass requires a battle engine simulation');
    const end = [...simulation.events].reverse().find(event => event && event.kind === 'battle-end');
    if (!end) fail(CODE_INVALID, 'Destiny PvE simulation is missing the battle result');
    const won = Number(end.result) === 1 && Number(simulation.result) === 1;
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const state = readActivityState(db, model.state.roleId, ACTIVITY, { layer: 0, passTime: 0, power: 0 });
      if (won && target > Number(state.layer ?? 0)) {
        db.prepare(`INSERT INTO dungeon_activity_state (role_id, activity, state_json, updated_at)
          VALUES (?,?,?,?) ON CONFLICT(role_id, activity) DO UPDATE SET state_json=excluded.state_json, updated_at=excluded.updated_at`)
          .run(model.state.roleId, ACTIVITY, JSON.stringify({ layer: target, passTime: unixSeconds(nowMs), power: Number(power) || 0 }), new Date(nowMs).toISOString());
      }
      log({ event: 'destiny_pve_pass_recorded', layer: target, won });
      return { value: { layer: target, won } };
    });
  }

  async function execute(type, input) {
    if (type === 104701) return fight(input);
    if (type === 104702) return layerInfo(input);
    fail(CODE_INVALID, 'Unsupported destiny PvE command');
  }

  return { supports, execute, fight, layerInfo, recordPass, ensureLoginState, synchronizeLogin, synchronizeFrame };
}
