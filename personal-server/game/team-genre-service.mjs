import { serializedBinary } from '../protocol/game-codec.mjs';
import { serverDayNumber } from './activity-calendar.mjs';
import { setBit } from './bit-block.mjs';
import { GameError } from './hero-progression.mjs';
import { grantResources } from './resources.mjs';

const HERO_MODULE_ID = 10;
// HeroDataMgr.ParseLogin decodes the ninth Lua entry as pb_team_genre_role.
const TEAM_GENRE_SLOT = 8;
const CLAIM_TYPE = 'team_genre';
const AWARD_BLOCK_BYTES = 2;

function integer(value, field) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) throw new GameError(1, `Invalid team genre ${field}`);
  return number;
}

function seconds(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return number > 100000000000 ? Math.floor(number / 1000) : Math.floor(number);
}

function awardTotals(awards) {
  const totals = new Map();
  for (const award of awards) {
    for (const value of award?.award ?? []) {
      const tid = Number(value?.[0]), count = Number(value?.[1]);
      if (!Number.isSafeInteger(tid) || tid <= 0 || !Number.isSafeInteger(count) || count <= 0) {
        throw new GameError(5, 'Invalid team genre reward configuration');
      }
      totals.set(tid, (totals.get(tid) ?? 0) + count);
    }
  }
  return [...totals.entries()];
}

function heroTids(model) {
  const result = new Set();
  for (const hero of model.heroInfo.hero_list ?? []) {
    const tid = Number(hero.tid);
    if (Number.isSafeInteger(tid) && tid > 0 && Number(hero.count ?? 1) > 0) result.add(tid);
  }
  return result;
}

export function calculateTeamGenreProgress(teamRow, ownedHeroTids) {
  const heroes = teamRow?.suggest_hero ?? [];
  const owned = ownedHeroTids instanceof Set ? ownedHeroTids : new Set([...ownedHeroTids].map(Number));
  return heroes.reduce((count, heroTid) => count + (owned.has(Number(heroTid)) ? 1 : 0), 0);
}

function emptyRole() {
  return { genre_list: [] };
}

function readRole(model, codec) {
  const module = new Map(model.state.modules.value).get(HERO_MODULE_ID);
  if (!module || !Array.isArray(module.value)) throw new GameError(5, 'Hero login module is missing');
  const bytes = Buffer.from(module.value[TEAM_GENRE_SLOT]?.value?.data ?? []);
  if (!bytes.length) return emptyRole();
  try {
    const value = codec.unpack('pb_team_genre_role', bytes);
    return { genre_list: Array.isArray(value.genre_list) ? value.genre_list : [] };
  } catch {
    return emptyRole();
  }
}

function writeRole(model, codec, value) {
  const modules = new Map(model.state.modules.value);
  const module = modules.get(HERO_MODULE_ID);
  if (!module || !Array.isArray(module.value)) throw new GameError(5, 'Hero login module is missing');
  while (module.value.length <= TEAM_GENRE_SLOT) module.value.push(serializedBinary(Buffer.alloc(0)));
  module.value[TEAM_GENRE_SLOT] = serializedBinary(codec.pack('pb_team_genre_role', value));
  model.state.modules.value = [...modules];
}

function claimKey(cycleId, typeId, awardId) {
  return `${cycleId}:${typeId}:${awardId}`;
}

function claimedAwards(db, roleId) {
  const result = new Map();
  const rows = db.prepare('SELECT claim_key FROM reward_claims WHERE role_id=? AND claim_type=?').all(roleId, CLAIM_TYPE);
  for (const row of rows) {
    const match = /^(\d+):(\d+):(\d+)$/.exec(String(row.claim_key));
    if (!match) continue;
    const cycleId = Number(match[1]), teamId = Number(match[2]), awardId = Number(match[3]);
    const key = `${cycleId}:${teamId}`;
    if (!result.has(key)) result.set(key, new Set());
    result.get(key).add(awardId);
  }
  return result;
}

function claimedAwardIds(claims, cycle) {
  return new Set([
    ...(claims.get(`${cycle.cycleId}:${cycle.type}`) ?? []),
    ...(claims.get(`${cycle.cycleId}:${cycle.teamId}`) ?? [])
  ]);
}

function previousReceiveAward(previous, typeId, cycleId) {
  const row = (previous.genre_list ?? []).find(value =>
    Number(value.team_id) === typeId && Number(value.cycle_id) === cycleId
  );
  if (!row || row.receive_award === undefined || row.receive_award === null) return Buffer.alloc(AWARD_BLOCK_BYTES);
  const bytes = Buffer.from(row.receive_award, typeof row.receive_award === 'string' ? 'base64' : undefined);
  return Buffer.alloc(AWARD_BLOCK_BYTES).fill(bytes.subarray(0, AWARD_BLOCK_BYTES));
}

function receiveAward(_previous, cycle, claims) {
  let bits = Buffer.alloc(AWARD_BLOCK_BYTES);
  // TeamGenreMgr.GetProgressAwardCfgByType checks bitBlock:Get(award.tid) and
  // ReqGetAward sets bitBlock:Set(awardId, true) directly with 1..6 (no -1 shift).
  for (const awardId of claimedAwardIds(claims, cycle)) {
    if (awardId > 0) bits = setBit(bits, awardId);
  }
  return bits;
}

// Verified from MethodScript.data.lua.bin (TeamGenreMgr.CheckSeverTimeLimit /
// GetCycleTid / CheckGenreTypeIsLock): each TeamGenreCycle asserts / new_asserts
// script gates on server open day, ServerInfo.OpenTime, TimeKit.NowSec, or
// CheckGenreTypeIsLock(60).
const CYCLE_ASSERT_RULES = new Map([
  [151200005101, ({ day, openedAt }) => day >= 1 && openedAt <= 1759870799],
  [151200005102, ({ day, openedAt }) => day >= 12 && openedAt <= 1759870799],
  [41612268002, ({ day }) => day >= 47],
  [151200005104, ({ day, openedAt }) => day >= 1 && openedAt >= 1759870800],
  [151200005202, ({ day, openedAt }) => day >= 40 && openedAt <= 1759870799],
  [638469030517, ({ day }) => day >= 54],
  [151200005302, ({ day, openedAt }) => day >= 33 && openedAt <= 1759870799],
  [151200005402, ({ day, openedAt }) => day >= 2 && openedAt <= 1759870799],
  [151200005501, ({ day, openedAt }) => day >= 1 && openedAt <= 1774817999],
  [941349100005, ({ day }) => day >= 8],
  [983580210701, ({ day }) => day >= 12],
  [230114840301, ({ day }) => day >= 15],
  [908613500002, ({ day }) => day >= 22],
  [8850230601, ({ day }) => day >= 29],
  [151200005606, ({ day, openedAt }) => day >= 1 && openedAt >= 1763326800],
  [151200005607, ({ day, openedAt }) => day >= 1 && openedAt >= 1774818000],
  [151200005608, ({ day, openedAt }) => day >= 1 && openedAt >= 1789074000],
  [151200006001, ({ day, nowSec }) => day >= 29 && nowSec >= 1756674000],
  [955132601452, ({ day, nowSec }) => day >= 29 && nowSec >= 1757538000],
  [151200006003, ({ day, nowSec }) => day >= 29 && nowSec >= 1758402000],
  [151200006101, ({ day, nowSec }) => day >= 29 && nowSec >= 1767042000],
  [955132601463, ({ day, nowSec }) => day >= 29 && nowSec >= 1770930000],
  [151200006103, ({ day, nowSec }) => day >= 29 && nowSec >= 1774818000],
  [767223424308, ({ day, nowSec }) => day >= 29 && nowSec >= 1778706000],
  [151200006105, ({ day, nowSec }) => day >= 29 && nowSec >= 1782594000],
  [478536205601, ({ isTypeLocked }) => isTypeLocked(60)]
]);

function binaryBytes(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (value?.value instanceof Uint8Array) return Buffer.from(value.value);
  if (value?.value?.type === 'Buffer' && Array.isArray(value.value.data)) return Buffer.from(value.value.data);
  if (Array.isArray(value)) return Buffer.from(value);
  return null;
}

export function createTeamGenreService({ store, codec, tables, heroTables, calendar, now = Date.now }) {
  function atSeconds() { return seconds(now()); }

  function rules() {
    const split = Number([...heroTables.TeamGenreConst?.values() ?? []][0]?.rule_time_split ?? 0);
    // TeamGenreUtil.CheckIsNewGenreLogic selects against the server's opening
    // timestamp, not the player's current login time.
    const openedAt = seconds(calendar?.serverOpenedAt ?? store.serverOpenedAt);
    const useNew = !split || openedAt >= split;
    return {
      useNew,
      cycles: useNew ? heroTables.TeamGenreCycle : heroTables.TeamGenreCycleOld,
      awards: useNew ? heroTables.TeamGenreAward : heroTables.TeamGenreAwardOld,
      cycleName: useNew ? 'TeamGenreCycle' : 'TeamGenreCycleOld',
      awardName: useNew ? 'TeamGenreAward' : 'TeamGenreAwardOld'
    };
  }

  function teamRowFor(cycle) {
    const teamId = Number(cycle?.cycle_team);
    return heroTables.StrategyTeamGenre?.get(teamId) ?? heroTables.TeamGenre?.get(teamId) ?? null;
  }

  function evalCycleAssert(scriptId, ctx, fallbackDay) {
    const id = Number(scriptId ?? 0);
    if (!id) return true;
    const rule = CYCLE_ASSERT_RULES.get(id);
    if (rule) return Boolean(rule(ctx));
    return ctx.day >= fallbackDay;
  }

  function checkCycleTimeLimit(row, active, context, visiting = new Set()) {
    const isTypeLocked = targetType => {
      if (visiting.has(targetType)) return true;
      visiting.add(targetType);
      const rows = [...(active.cycles?.values() ?? [])].filter(candidate => Number(candidate.type) === targetType);
      const unlocked = rows.some(candidate => checkCycleTimeLimit(candidate, active, context, visiting));
      visiting.delete(targetType);
      return !unlocked;
    };
    const ctx = { ...context, isTypeLocked };
    const fallbackDay = Number(row.unlock_open_day ?? 1);
    if (!evalCycleAssert(row.asserts, ctx, fallbackDay)) return false;
    if (!evalCycleAssert(row.new_asserts, ctx, fallbackDay)) return false;
    return true;
  }

  function selectCurrentCycle(typeValue) {
    const type = integer(typeValue, 'type');
    const active = rules();
    if (!active.cycles) throw new GameError(5, `Missing ${active.cycleName}`);
    const openedAt = seconds(calendar?.serverOpenedAt ?? store.serverOpenedAt);
    const nowSec = atSeconds();
    const day = Math.max(1, serverDayNumber(openedAt, nowSec));
    const context = { day, openedAt, nowSec };
    // TeamGenreMgr.GetCycleTid evaluates CheckSeverTimeLimit for every cycle of
    // this type and picks the highest passing tid.
    const candidates = [...active.cycles.values()]
      .filter(row => Number(row.type) === type && teamRowFor(row) && checkCycleTimeLimit(row, active, context))
      .sort((left, right) => Number(left.tid) - Number(right.tid));
    const selected = candidates.at(-1);
    if (!selected) throw new GameError(5, 'Team genre cycle is not open');
    return {
      type,
      cycleId: Number(selected.tid),
      teamId: Number(selected.cycle_team),
      cycle: selected,
      team: teamRowFor(selected)
    };
  }

  function currentCycles() {
    const active = rules();
    const types = new Set();
    for (const row of heroTables.TeamGenreType?.values() ?? []) {
      if (!row.main_genre) continue;
      const type = Number(row.tid);
      if ([...active.cycles?.values() ?? []].some(cycle => Number(cycle.type) === type)) types.add(type);
    }
    const result = [];
    for (const type of [...types].sort((left, right) => left - right)) {
      try { result.push(selectCurrentCycle(type)); } catch (error) {
        if (!(error instanceof GameError) || error.code !== 5) throw error;
      }
    }
    return result;
  }

  function configuredAwards() {
    return [...(rules().awards?.values() ?? [])].sort((left, right) => Number(left.tid) - Number(right.tid));
  }

  function buildRole(model, db, previous = readRole(model, codec)) {
    const claims = claimedAwards(db, model.state.roleId);
    return {
      genre_list: currentCycles().map(cycle => ({
        // Despite its name, the client calls GetCycleTid(team_id), so this
        // field is the main genre type TID (51..59), not the lineup-team TID.
        team_id: cycle.type,
        cycle_id: cycle.cycleId,
        receive_award: receiveAward(previous, cycle, claims)
      }))
    };
  }

  function ensureLoginState() {
    return store.transaction((model, db) => {
      const previous = readRole(model, codec);
      const value = buildRole(model, db, previous);
      writeRole(model, codec, value);
      return {
        genreCount: value.genre_list.length,
        claimedCount: [...claimedAwards(db, model.state.roleId).values()].reduce((sum, set) => sum + set.size, 0)
      };
    });
  }

  function claimCycle(model, db, cycle, awardRows) {
    if (!awardRows.length) throw new GameError(310, 'Reward already claimed');
    const created = new Date(now()).toISOString();
    const insert = db.prepare('INSERT INTO reward_claims VALUES (?,?,?,?)');
    for (const award of awardRows) {
      insert.run(model.state.roleId, CLAIM_TYPE, claimKey(cycle.cycleId, cycle.type, Number(award.tid)), created);
    }
    const granted = grantResources(model, awardTotals(awardRows), tables, { codec });
    const previous = readRole(model, codec);
    const role = buildRole(model, db, previous);
    writeRole(model, codec, role);
    return { granted, role, team: role.genre_list.find(row => Number(row.team_id) === cycle.type && Number(row.cycle_id) === cycle.cycleId) };
  }

  function quickClaim(typeValue) {
    const type = integer(typeValue, 'type');
    return store.transaction((model, db) => {
      const cycle = selectCurrentCycle(type);
      const progress = calculateTeamGenreProgress(cycle.team, heroTids(model));
      const claims = claimedAwardIds(claimedAwards(db, model.state.roleId), cycle);
      const pending = configuredAwards().filter(award => Number(award.tid) <= progress && !claims.has(Number(award.tid)));
      const result = claimCycle(model, db, cycle, pending);
      return {
        value: { type, teamTid: cycle.teamId, cycleTid: cycle.cycleId, progress, awardIds: pending.map(award => Number(award.tid)), changes: result.granted.changes },
        data: codec.pack('pb_team_genre_award_rsp', {
          team: result.team,
          award: { changes: result.granted.changes, is_overflow: false }
        })
      };
    });
  }

  function resolveRequestedCycle(typeId) {
    for (const cycle of currentCycles()) if (cycle.type === typeId) return cycle;
    return selectCurrentCycle(typeId);
  }

  function manualClaim(requestValue) {
    const bytes = binaryBytes(requestValue);
    if (!bytes?.length) throw new GameError(1, 'Invalid team genre award payload');
    let request;
    try { request = codec.unpack('pb_team_genre_award_req', bytes); } catch { throw new GameError(1, 'Invalid team genre award payload'); }
    const teamId = integer(request.team_id, 'team id');
    const awardId = integer(request.award_id, 'award id');
    return store.transaction((model, db) => {
      const cycle = resolveRequestedCycle(teamId);
      const award = configuredAwards().find(row => Number(row.tid) === awardId);
      if (!award) throw new GameError(5, 'Team genre award is not configured');
      const progress = calculateTeamGenreProgress(cycle.team, heroTids(model));
      if (awardId > progress) throw new GameError(5, 'Team genre collection progress is insufficient');
      const claims = claimedAwardIds(claimedAwards(db, model.state.roleId), cycle);
      if (claims.has(awardId)) throw new GameError(310, 'Reward already claimed');
      const result = claimCycle(model, db, cycle, [award]);
      return {
        value: { teamTid: cycle.teamId, cycleTid: cycle.cycleId, type: cycle.type, progress, awardIds: [awardId], changes: result.granted.changes },
        data: codec.pack('pb_res_to_client', { changes: result.granted.changes, is_overflow: false })
      };
    });
  }

  function getInfo() {
    return store.transaction((model, db) => {
      const role = buildRole(model, db);
      writeRole(model, codec, role);
      return { value: { genreCount: role.genre_list.length }, data: codec.pack('pb_team_genre_role', role) };
    });
  }

  function execute(type, payload) {
    if (type === 91401) return manualClaim(payload);
    if (type === 91402) return quickClaim(payload);
    if (type === 91403) return getInfo();
    throw new GameError(1, 'Unsupported team genre command');
  }

  return {
    supports: type => type === 91401 || type === 91402 || type === 91403,
    selectCurrentCycle,
    calculateProgress: (type, model) => calculateTeamGenreProgress(selectCurrentCycle(type).team, heroTids(model)),
    ensureLoginState,
    quickClaim,
    manualClaim,
    getInfo,
    execute
  };
}
