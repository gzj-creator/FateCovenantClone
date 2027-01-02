import { GameError } from './hero-progression.mjs';
import { rawBinary } from '../protocol/game-codec.mjs';
import { readRankTables, RANK_IDS } from '../config/rank-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readMinigameActTables } from '../config/minigame-act-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { assembleLineup } from './attribute-service.mjs';
import { gameDayIndex } from './time.mjs';

const SUPPORTED_TYPES = new Set([2000, 2001, 2002, 2003, 2004, 2005, 2006, 2007, 2008, 2009, 2010, 2011]);
const MAX_RANK_IDS = 100;
const MAX_BUBBLE_LENGTH = 56;
const DEFAULT_PERIOD = 'persistent';
const DEFAULT_SCOPE = 'server:1';

function invalid(message) {
  throw new GameError(1, message);
}

function listValue(value) {
  return Array.isArray(value) ? value : value?.value ?? value;
}

function positiveInteger(value, label) {
  if (!Number.isSafeInteger(value) || value <= 0) invalid(`Invalid ${label}`);
  return value;
}

function positivePair(request, labels) {
  if (!Array.isArray(request) || request.length !== 2) invalid(`Invalid ${labels[0]}/${labels[1]} request`);
  return request.map((value, index) => positiveInteger(value, labels[index]));
}

function subParamText(value) {
  const raw = listValue(value);
  if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw) || raw < 0) invalid('Invalid rank ID');
    return String(raw);
  }
  if (typeof raw === 'bigint') {
    if (raw < 0n || raw > 0xffffffffffffffffn) invalid('Invalid rank ID');
    return raw.toString();
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw)) return raw;
  invalid('Invalid rank ID');
}

function compositeSpec(items) {
  if (!Array.isArray(items) || items.length === 0) invalid('Invalid rank ID');
  const rankId = positiveInteger(listValue(items[0]), 'rank ID');
  const extra = items.slice(1).map(subParamText);
  return { rankId, periodKey: extra.length ? `composite:${extra.join(':')}` : DEFAULT_PERIOD };
}

function parseRankSpec(value, { minArrayLength = 2 } = {}) {
  const raw = listValue(value);
  if (Array.isArray(raw)) {
    if (raw.length < minArrayLength) invalid('Invalid rank ID');
    return compositeSpec(raw);
  }
  return { rankId: positiveInteger(raw, 'rank ID'), periodKey: DEFAULT_PERIOD };
}

function parseRank2000Spec(request) {
  if (!Array.isArray(request) || request.length === 0) invalid('Invalid ranking list');
  const first = listValue(request[0]);
  if (Array.isArray(first)) {
    if (request.length !== 1) invalid('Invalid ranking list');
    return compositeSpec(first);
  }
  if (request.length === 1) return { rankId: positiveInteger(first, 'rank ID'), periodKey: DEFAULT_PERIOD };
  return compositeSpec(request);
}

function rankSpecs(value, { allowEmpty = false } = {}) {
  const items = listValue(value);
  if (!Array.isArray(items) || items.length > MAX_RANK_IDS || (!allowEmpty && items.length === 0)) invalid('Invalid ranking list');
  const seen = new Set();
  const specs = [];
  for (const item of items) {
    const spec = parseRankSpec(item, { minArrayLength: 2 });
    const key = `${spec.rankId}\u0000${spec.periodKey}`;
    if (seen.has(key)) continue;
    seen.add(key);
    specs.push(spec);
  }
  return specs;
}

function int64(value, label) {
  const text = typeof value === 'number' ? String(value) : String(value ?? '');
  if (!/^[1-9]\d*$/.test(text)) invalid(`Invalid ${label}`);
  const number = BigInt(text);
  if (number > 0xffffffffffffffffn) invalid(`Invalid ${label}`);
  return number.toString();
}

function valueText(value, label = 'rank value') {
  if (typeof value === 'bigint') {
    if (value < 0n || value > 0xffffffffffffffffn) invalid(`Invalid ${label}`);
    return value.toString();
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) invalid(`Invalid ${label}`);
    return String(value);
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) return int64(value, label);
  invalid(`Invalid ${label}`);
}

function eventMilliseconds(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

function normalizeEventMilliseconds(value) {
  const number = eventMilliseconds(value);
  return number > 0 && number < 100_000_000_000 ? number * 1000 : number;
}

function safeJson(value) {
  return JSON.stringify(value, (_key, item) => typeof item === 'bigint' ? item.toString() : item);
}

function ensureTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS rank_entries (
      rank_id INTEGER NOT NULL,
      scope_key TEXT NOT NULL,
      period_key TEXT NOT NULL,
      participant_id TEXT NOT NULL,
      server_id INTEGER NOT NULL,
      value TEXT NOT NULL,
      extra BLOB NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY(rank_id,scope_key,period_key,participant_id)
    );
    CREATE INDEX IF NOT EXISTS rank_entries_order_idx
      ON rank_entries(rank_id,scope_key,period_key,server_id);
    CREATE TABLE IF NOT EXISTS rank_backups (
      backup_id INTEGER PRIMARY KEY AUTOINCREMENT,
      rank_id INTEGER NOT NULL,
      scope_key TEXT NOT NULL,
      period_key TEXT NOT NULL,
      reason TEXT NOT NULL,
      entries_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS rank_backups_latest_idx
      ON rank_backups(rank_id,scope_key,period_key,backup_id DESC);
    CREATE TABLE IF NOT EXISTS rank_score_reached (
      rank_id INTEGER NOT NULL,
      scope_key TEXT NOT NULL,
      period_key TEXT NOT NULL,
      participant_id TEXT NOT NULL,
      value TEXT NOT NULL,
      first_reached_at INTEGER NOT NULL,
      source TEXT NOT NULL,
      PRIMARY KEY(rank_id,scope_key,period_key,participant_id,value)
    );
    CREATE INDEX IF NOT EXISTS rank_score_reached_order_idx
      ON rank_score_reached(rank_id,scope_key,period_key,participant_id,first_reached_at);
    CREATE TABLE IF NOT EXISTS rank_schema_meta (
      meta_key TEXT PRIMARY KEY,
      meta_value TEXT NOT NULL
    );
  `);
}

function configFor(tables, rankId) {
  const config = tables?.configs?.get?.(rankId) ?? null;
  const type = (config?.type != null ? tables?.typeConfigs?.get?.(Number(config.type)) : null)
    ?? tables?.typeConfigs?.get?.(rankId)
    ?? null;
  if (!config && !type) invalid('Ranking is not configured');
  const showCount = Math.max(1, Math.min(1000, Number(type?.show_rank_num || 100)));
  const rawMaxRank = Number(type?.max_rank ?? 0);
  return {
    config,
    type,
    reverse: Boolean(type?.is_reverse_rank),
    minValue: BigInt(Math.max(0, Number(type?.min_rank_value ?? 0), Number(config?.min_valid_score ?? 0))),
    showCount,
    maxRank: rawMaxRank > 0 ? Math.min(1000000, rawMaxRank) : Math.max(showCount, 5000)
  };
}

function primaryLineup(model) {
  return model.playLineups?.find(lineup => Number(lineup.type) === 1) ?? model.playLineups?.[0] ?? null;
}

function missionId(model, codec) {
  const module = new Map(model.state.modules.value).get(8);
  if (!module?.value?.[0]) return 0;
  try {
    return Number(codec.unpack('pb_mission', rawBinary(module.value[0])).mission_id ?? 0);
  } catch {
    return 0;
  }
}

function peakTowerMaxLayer(db, roleId) {
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='peak_tower_state'").get()) return 0;
    return Number(db.prepare('SELECT max_layer FROM peak_tower_state WHERE role_id=?').get(roleId)?.max_layer ?? 0);
  } catch {
    return 0;
  }
}

function eliteMissionId(model, codec) {
  const module = new Map(model.state.modules.value).get(140);
  if (!module) return 0;
  try {
    const bytes = Array.isArray(module.value) && module.value.length
      ? rawBinary(module.value[0])
      : rawBinary(module);
    if (!bytes.length) return 0;
    return Number(codec.unpack('pb_elite_mission', bytes).mission_id ?? 0);
  } catch {
    return 0;
  }
}

function artifactStarCount(model, codec) {
  const module = new Map(model.state.modules.value).get(50);
  if (!module) return 0;
  try {
    const bytes = Array.isArray(module.value) && module.value.length
      ? rawBinary(module.value[0])
      : rawBinary(module);
    if (!bytes.length) return 0;
    const info = codec.unpack('pb_artifact_info', bytes);
    return (info.artifact_list ?? []).reduce((sum, item) => sum + Math.max(0, Number(item?.star ?? 0)), 0);
  } catch {
    return 0;
  }
}

function swapArenaRank(db, roleId) {
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='swap_arena_state'").get()) return 0;
    return Number(db.prepare('SELECT rank FROM swap_arena_state WHERE role_id=?').get(roleId)?.rank ?? 0);
  } catch {
    return 0;
  }
}

function primaryLineupHeroLevelSum(model) {
  const lineup = primaryLineup(model);
  if (!lineup) return 0;
  const fighters = lineup.lineup?.team_list?.[0]?.fighter_list
    ?? lineup.lineup?.fighter_list
    ?? lineup.team_list?.[0]?.fighter_list
    ?? lineup.fighter_list
    ?? [];
  if (!fighters.length) return 0;
  const heroByUid = new Map((model.heroInfo?.hero_list ?? []).map(hero => [String(hero.uid ?? hero.tid), hero]));
  let total = 0;
  for (const fighter of fighters) {
    const hero = heroByUid.get(String(fighter?.hero_id ?? ''));
    if (hero) total += Math.max(0, Number(hero.level ?? 0));
  }
  return total;
}

function buildSprintRankItems(gameTables) {
  const byRank = new Map();
  if (!gameTables?.SprintType || !gameTables?.SprintRankTask) return byRank;
  const itemsBySprintType = new Map();
  for (const task of gameTables.SprintRankTask.values()) {
    const itemId = Number(task?.rank_score_item ?? 0);
    if (!Number.isSafeInteger(itemId) || itemId <= 0) continue;
    const sprintType = Number(task.type);
    if (!itemsBySprintType.has(sprintType)) itemsBySprintType.set(sprintType, new Set());
    itemsBySprintType.get(sprintType).add(itemId);
  }
  for (const [tid, sprint] of gameTables.SprintType.entries()) {
    const rankId = Number(sprint?.rank_type ?? 0);
    const items = itemsBySprintType.get(Number(tid));
    if (!Number.isSafeInteger(rankId) || rankId <= 0 || !items?.size) continue;
    if (!byRank.has(rankId)) byRank.set(rankId, new Set());
    for (const itemId of items) byRank.get(rankId).add(itemId);
  }
  return byRank;
}

function addMinigameScore(scores, rankTables, rankId, rawScore, { allowZero = false } = {}) {
  const id = Number(rankId ?? 0);
  if (!Number.isSafeInteger(id) || id <= 0) return;
  if (!rankTables?.configs?.has?.(id) && !rankTables?.typeConfigs?.has?.(id)) return;
  const num = Number(rawScore ?? 0);
  if (!Number.isSafeInteger(num) || num < 0) return;
  if (num === 0 && !allowZero) return;
  const value = BigInt(num);
  const prev = scores.get(id);
  if (prev === undefined || value > prev) scores.set(id, value);
}

// OpenServerSprintTable.SprintUseItemAddScore (type=53, act=180015, rank_type=269):
// 2002 (stat 1, normal draw) = +1, 3002 (stat 2, elite draw) = +2,
// 808002 (stat 226, artifact/destiny draw) = +4, 174302 (stat 230, SP draw) = +8,
// 817002 (stat 233, demigod draw) = +10, 835802 (hundred_draw_act_state) = +8.
const RECRUIT_STAT_SPRINT_WEIGHTS = new Map([
  ['1', 1],
  ['2', 2],
  ['226', 4],
  ['230', 8],
  ['233', 10]
]);
const HUNDRED_DRAW_SPRINT_WEIGHT = 8;
const SPRINT_RECRUIT_RANK_ID = 269;

function hundredDrawTotal(db, roleId) {
  if (!db) return 0;
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='hundred_draw_act_state'").get()) return 0;
    const row = db.prepare('SELECT SUM(CAST(cumulative_draw_times AS INTEGER)) AS total FROM hundred_draw_act_state WHERE role_id=?').get(roleId);
    const total = Number(row?.total ?? 0);
    return Number.isSafeInteger(total) && total > 0 ? total : 0;
  } catch {
    return 0;
  }
}

function recruitStatRows(model, codec, gameTables) {
  try {
    const roleStats = [...(gameTables?.CountStatistics?.values?.() ?? [])]
      .filter(row => !row.custom_login && Number(row.type) === 0);
    const slot = roleStats.findIndex(row => Number(row.tid) === 1) + 1;
    if (slot <= 0) return [];
    const mod = new Map(model.state.modules.value).get(21);
    const payload = mod?.value?.[slot];
    if (payload == null) return [];
    const data = codec.unpack('pb_count_statics_data', rawBinary(payload));
    return Array.isArray(data.list) ? data.list : [];
  } catch {
    return [];
  }
}

function totalRecruitCount(model, db, codec, gameTables) {
  let total = 0;
  for (const row of recruitStatRows(model, codec, gameTables)) {
    total += Math.max(0, Number(row?.total ?? 0));
  }
  return total + hundredDrawTotal(db, model.state.roleId);
}

function recruitSprintScore(model, db, codec, gameTables) {
  let score = 0;
  for (const row of recruitStatRows(model, codec, gameTables)) {
    const count = Math.max(0, Number(row?.total ?? 0));
    const weight = RECRUIT_STAT_SPRINT_WEIGHTS.get(String(row?.id ?? '')) ?? 1;
    score += count * weight;
  }
  score += hundredDrawTotal(db, model.state.roleId) * HUNDRED_DRAW_SPRINT_WEIGHT;
  return score;
}

function hasParticipated(row) {
  if (!row) return false;
  if (row.fight_times === undefined && row.win_times === undefined && row.last_join_season === undefined) return true;
  return Number(row.fight_times ?? 0) > 0 || Number(row.win_times ?? 0) > 0 || Number(row.last_join_season ?? 0) > 0;
}

function hunterArenaScore(db, roleId) {
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='hunter_arena_state'").get()) return 0;
    const row = db.prepare('SELECT * FROM hunter_arena_state WHERE role_id=?').get(roleId);
    if (!hasParticipated(row)) return 0;
    return Number(row.score ?? 0);
  } catch {
    return 0;
  }
}

function tournamentScore(db, roleId) {
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tournament_role'").get()) return 0;
    const row = db.prepare('SELECT * FROM tournament_role WHERE role_id=?').get(roleId);
    if (!hasParticipated(row)) return 0;
    return Number(row.score ?? 0);
  } catch {
    return 0;
  }
}

function treasureHuntScore(db, roleId) {
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='exploration_act_state'").get()) return 0;
    const row = db.prepare("SELECT payload FROM exploration_act_state WHERE role_id=? AND module='treasure_hunt' LIMIT 1").get(roleId);
    if (!row?.payload) return 0;
    const state = JSON.parse(row.payload);
    return Math.max(0, Number(state.box_award_num ?? 0) + Number(state.normal_award_num ?? 0));
  } catch {
    return 0;
  }
}

function equipScore(model, codec) {
  try {
    const mod = new Map(model.state.modules.value).get(26);
    if (!mod) return 0;
    const bytes = Array.isArray(mod.value) && mod.value.length ? rawBinary(mod.value[0]) : rawBinary(mod);
    if (!bytes.length) return 0;
    const data = codec.unpack('pb_role_equip', bytes);
    let total = 0;
    for (const eq of data.equips ?? []) {
      total += Math.max(1, Number(eq.level ?? 1) + Number(eq.star ?? 0) * 10 + Number(eq.refine_lv ?? 0) * 5);
    }
    return total;
  } catch {
    return 0;
  }
}

function relicScores(db, roleId) {
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='relic_depot'").get()) return { count: 0, power: 0 };
    const rows = db.prepare('SELECT level, star FROM relic_depot WHERE role_id=?').all(roleId);
    let power = 0;
    for (const row of rows) power += Math.max(1, Number(row.level ?? 1) * 10 + Number(row.star ?? 0) * 50);
    return { count: rows.length, power };
  } catch {
    return { count: 0, power: 0 };
  }
}

function petScore(model, codec) {
  try {
    const mod = new Map(model.state.modules.value).get(158);
    if (!mod) return 0;
    const bytes = Array.isArray(mod.value) && mod.value.length ? rawBinary(mod.value[0]) : rawBinary(mod);
    if (!bytes.length) return 0;
    const data = codec.unpack('pb_pet_develop_data', bytes);
    let total = 0;
    for (const pet of data.pets ?? []) {
      total += Math.max(1, Number(pet.level ?? 1) + Number(pet.star ?? 0) * 10 + Number(pet.book_level ?? 0) * 5);
    }
    return total;
  } catch {
    return 0;
  }
}

function treasureScore(model, codec) {
  try {
    const mod = new Map(model.state.modules.value).get(534);
    if (!mod) return 0;
    const bytes = Array.isArray(mod.value) && mod.value.length ? rawBinary(mod.value[0]) : rawBinary(mod);
    if (!bytes.length) return 0;
    const data = codec.unpack('pb_treasure_data', bytes);
    let total = 0;
    for (const item of data.cards ?? data.treasures ?? []) {
      total += Math.max(1, Number(item.level ?? 1) + Number(item.star ?? 0) * 10);
    }
    return total;
  } catch {
    return 0;
  }
}

function timeTempleStars(db, roleId) {
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='time_temple_state'").get()) return 0;
    const row = db.prepare('SELECT data FROM time_temple_state WHERE role_id=?').get(roleId);
    if (!row?.data) return 0;
    const state = JSON.parse(row.data);
    return Math.max(0, Number(state.total_stars ?? state.stars ?? 0));
  } catch {
    return 0;
  }
}

function heroDevScore(model) {
  let total = 0;
  for (const hero of model.heroInfo?.hero_list ?? []) {
    total += Math.max(0, Number(hero.level ?? 0) + Number(hero.star ?? 0) * 10 + Number(hero.breakthrough_level ?? 0) * 5);
  }
  return total;
}

const CAMP_HERO_RANK_IDS = Object.freeze({ 1: 4, 2: 5, 3: 6, 4: 7, 5: 8, 6: 39 });

function collectCampHeroPowers(model, heroTables, attributeTables, globalAttrsForModel, rankTables, scores) {
  const heroes = model.heroInfo?.hero_list ?? [];
  if (!heroes.length) return;
  const globalAttrs = typeof globalAttrsForModel === 'function' ? globalAttrsForModel(model) : globalAttrsForModel;
  const campBest = new Map();
  for (const hero of heroes) {
    const cfg = heroTables?.Hero?.get?.(Number(hero.tid));
    const camp = Number(cfg?.camp ?? 0);
    const rankId = CAMP_HERO_RANK_IDS[camp];
    if (!rankId || !rankTables?.configs?.has?.(rankId)) continue;
    try {
      const fakeLineup = { type: 1, fighter_list: [{ hero_id: String(hero.uid ?? hero.tid), index: 1 }] };
      const power = assembleLineup({ model, lineup: fakeLineup, heroTables, attributeTables, globalAttrs }).totalPower;
      if (Number.isSafeInteger(power) && power > (campBest.get(rankId) ?? 0)) campBest.set(rankId, power);
    } catch {}
  }
  for (const [rankId, power] of campBest.entries()) {
    if (power > 0) scores.set(rankId, BigInt(power));
  }
}

function isSameMinigameDay(state, rowUpdatedAt, currentDay) {
  const day = Number(state?.day);
  if (Number.isFinite(day) && day === currentDay) return true;
  if (Number.isFinite(day) && day >= 10000) return false;
  const updatedNum = Number(state?.updated ?? 0);
  if (Number.isFinite(updatedNum) && updatedNum > 1e9) {
    return gameDayIndex(updatedNum) === currentDay;
  }
  if (typeof rowUpdatedAt === 'number' && Number.isFinite(rowUpdatedAt) && rowUpdatedAt > 1e9) {
    return gameDayIndex(rowUpdatedAt) === currentDay;
  }
  if (typeof rowUpdatedAt === 'string' && rowUpdatedAt) {
    const parsedMs = Date.parse(rowUpdatedAt);
    if (Number.isFinite(parsedMs) && parsedMs > 1e12) {
      return gameDayIndex(Math.floor(parsedMs / 1000)) === currentDay;
    }
  }
  return false;
}

function collectMinigameScores(db, roleId, minigameTables, rankTables, nowMs, scores) {
  if (!minigameTables || !db) return;
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='minigame_act_state'").get()) return;
  } catch {
    return;
  }
  const rows = db.prepare('SELECT act_key, kind, data, updated_at FROM minigame_act_state WHERE role_id=?').all(roleId);
  if (!rows.length) return;
  const currentDay = gameDayIndex(Math.floor(Number(nowMs) / 1000));
  const addWithTypeMirror = (rankId, rawScore, opts) => {
    addMinigameScore(scores, rankTables, rankId, rawScore, opts);
    const typeId = Number(rankTables?.configs?.get?.(Number(rankId))?.type ?? 0);
    if (typeId > 0 && typeId !== Number(rankId) && !rankTables?.configs?.has?.(typeId) && rankTables?.typeConfigs?.has?.(typeId)) {
      addMinigameScore(scores, rankTables, typeId, rawScore, opts);
    }
  };
  for (const row of rows) {
    let state;
    try { state = JSON.parse(row.data); } catch { continue; }
    const version = Number(state?.version ?? 0);
    const actKey = String(row.act_key ?? '');
    const family = actKey.includes(':') ? actKey.split(':')[0] : String(row.kind ?? '');
    if (family === 'baking') {
      const cfg = minigameTables.baking?.Version?.byTid?.get(version) ?? minigameTables.baking?.Version?.rows?.[0];
      if (!cfg) continue;
      addWithTypeMirror(cfg.score_rank_key, state.score);
      const daily = isSameMinigameDay(state, row.updated_at, currentDay) ? Number(state.daily_score ?? 0) : 0;
      addWithTypeMirror(cfg.daily_score_rank_key, daily, { allowZero: true });
    } else if (family === 'mushroom') {
      const cfg = minigameTables.mushroom?.MushroomMonster?.byTid?.get(version) ?? minigameTables.mushroom?.MushroomMonster?.rows?.[0];
      if (cfg) addWithTypeMirror(cfg.rank_id, state.max_score);
    } else if (family === 'gopher') {
      const cfg = minigameTables.gopher?.BeatGopherVersion?.byTid?.get(version) ?? minigameTables.gopher?.BeatGopherVersion?.rows?.[0];
      if (cfg) addWithTypeMirror(cfg.rank, state.score);
    } else if (family === 'triple' || family === 'triple_match') {
      const cfg = minigameTables.tripleMatch?.Act?.byTid?.get(version) ?? minigameTables.tripleMatch?.Act?.rows?.[0];
      if (!cfg) continue;
      addWithTypeMirror(cfg.rank_tid, state.score);
      const daily = isSameMinigameDay(state, row.updated_at, currentDay) ? Number(state.daily_score ?? state.score ?? 0) : 0;
      addWithTypeMirror(cfg.rank_day_tid, daily, { allowZero: true });
    } else if (family === 'monopoly') {
      const cfg = minigameTables.monopoly?.Ver?.byTid?.get(version) ?? minigameTables.monopoly?.Ver?.rows?.[0];
      if (cfg) addWithTypeMirror(cfg.role_rank, state.score);
    } else if (family === 'dream' || family === 'dream_trial') {
      const cfg = minigameTables.dreamTrial?.Version?.byTid?.get(version) ?? minigameTables.dreamTrial?.Version?.rows?.[0];
      if (cfg) addWithTypeMirror(cfg.player_rank, state.score);
    } else if (family === 'homeland') {
      const cfg = minigameTables.homelandAct?.Version?.byTid?.get(version) ?? minigameTables.homelandAct?.Version?.rows?.[0];
      if (cfg) addWithTypeMirror(cfg.rank_type, state.score ?? state.lv ?? state.prosperity ?? state.level ?? 0);
    }
  }
}

function collectExplorationActScores(db, roleId, minigameTables, rankTables, scores) {
  if (!db) return;
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='exploration_act_state'").get()) return;
  } catch {
    return;
  }
  const rows = db.prepare("SELECT act_id, payload FROM exploration_act_state WHERE role_id=? AND module='homeland_act'").all(roleId);
  if (!rows.length) return;
  let albumScore = 0;
  let homeProsperity = 0;
  try {
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='minigame_act_state'").get()) {
      const albumRow = db.prepare("SELECT data FROM minigame_act_state WHERE role_id=? AND act_key='album:1'").get(roleId);
      if (albumRow?.data) {
        const album = JSON.parse(albumRow.data);
        albumScore = (album.activated?.length ?? 0) * 100;
      }
      const homeRow = db.prepare("SELECT data FROM minigame_act_state WHERE role_id=? AND act_key='homeland:1'").get(roleId);
      if (homeRow?.data) {
        const home = JSON.parse(homeRow.data);
        homeProsperity = Number(home.prosperity ?? 0);
      }
    }
  } catch {}
  for (const row of rows) {
    let state;
    try { state = JSON.parse(row.payload); } catch { continue; }
    const actId = Number(row.act_id ?? 0);
    const version = actId > 0 ? actId % 1000 : Number(state?.version ?? 0);
    const cfg = minigameTables?.homelandAct?.Version?.byTid?.get(version) ?? minigameTables?.homelandAct?.Version?.rows?.[0];
    const rankId = Number(cfg?.rank_type ?? 402);
    const prosperity = Math.max((state.decorate_list ?? []).length * 10, homeProsperity);
    const totalHappiness =
      Math.max(0, Number(state.task_score ?? 0)) +
      Math.max(0, Number(state.favour_intimacy ?? 0)) +
      Math.max(0, albumScore) +
      Math.max(0, prosperity) +
      Math.max(0, Number(state.rune_happiness ?? 0));
    if (totalHappiness > 0) addMinigameScore(scores, rankTables, rankId, totalHappiness);
  }
}

function heroStarCount(model) {
  return model.heroInfo.hero_list.reduce((sum, hero) => sum + Math.max(0, Number(hero.star ?? 0)), 0);
}

// The rank screen, the 1316 attribute query and mission battle reports all read
// the same assembled lineup power (attribute-service compatibility formula).
// A hero whose configuration is missing is skipped by the assembler so ranking
// keeps working on partially seeded saves.
function localCombatPower(model, heroTables, attributeTables, globalAttrsForModel = () => ({})) {
  const lineup = primaryLineup(model);
  if (!lineup) return 0;
  try {
    const globalAttrs = typeof globalAttrsForModel === 'function'
      ? globalAttrsForModel(model)
      : globalAttrsForModel;
    return assembleLineup({ model, lineup, heroTables, attributeTables, globalAttrs }).totalPower;
  } catch {
    return 0;
  }
}

export const rankPower = (model, {
  heroTables = readHeroTables(), attributeTables = readAttributeTables(), globalAttrs = {}
} = {}) => localCombatPower(model, heroTables, attributeTables, globalAttrs);
export function createRankService({
  codec,
  store,
  tables = readRankTables(),
  gameTables = readGameTables(),
  minigameTables = readMinigameActTables(),
  heroTables = readHeroTables(),
  attributeTables = readAttributeTables(),
  globalAttrsForModel = () => ({}),
  now = Date.now,
  logger = () => {}
}) {
  const log = event => { try { logger(event); } catch {} };
  const sprintRankItems = buildSprintRankItems(gameTables);
  const initializeTables = (db, migrationTimestamp = eventMilliseconds(now())) => {
    ensureTables(db);
    backfillScoreReached(db, migrationTimestamp);
  };
  if (store?.inspect) store.inspect(db => initializeTables(db));

  function bubbles() {
    const bubble = store?.read?.()?.state?.rankBubble;
    return bubble?.notice ? [{ id: String(bubble.id), notice: bubble.notice }] : [];
  }

  function playerExtra(model) {
    const role = model.role ?? {};
    const nameBytes = Buffer.isBuffer(role.nick_name)
      ? role.nick_name
      : typeof role.nick_name === 'string' && role.nick_name.length > 0
        ? Buffer.from(role.nick_name, 'base64')
        : Buffer.from(String(role.name ?? ''), 'utf8');
    return codec.pack('pb_player_info', {
      id: String(model.state.roleId),
      server_id: Number(model.state.serverId ?? 1),
      name: nameBytes,
      level: Number(role.level ?? 1),
      figure_simple_info: role.figure_simple_info ?? {},
      vip: Number(role.vip ?? 0),
      is_robot: false,
      server_name: Buffer.alloc(0),
      cross_stage: Number(role.cross_stage ?? 0)
    });
  }

  function authoritativeScores(model, db) {
    const scores = new Map();
    const level = Number(model.role?.level ?? 0);
    if (Number.isSafeInteger(level) && level > 0) scores.set(RANK_IDS.ROLE_LEVEL, BigInt(level));
    const cleared = missionId(model, codec);
    if (Number.isSafeInteger(cleared) && cleared > 0) scores.set(RANK_IDS.MISSION, BigInt(cleared));
    const eliteCleared = eliteMissionId(model, codec);
    if (Number.isSafeInteger(eliteCleared) && eliteCleared > 0) scores.set(RANK_IDS.ELITE_MISSION, BigInt(eliteCleared));
    const stars = heroStarCount(model);
    if (Number.isSafeInteger(stars) && stars > 0) scores.set(RANK_IDS.HERO_STAR_COUNT, BigInt(stars));
    const artifactStars = artifactStarCount(model, codec);
    if (Number.isSafeInteger(artifactStars) && artifactStars > 0) scores.set(RANK_IDS.ARTIFACT_STAR, BigInt(artifactStars));
    const power = localCombatPower(model, heroTables, attributeTables, globalAttrsForModel);
    if (Number.isSafeInteger(power) && power > 0) {
      scores.set(RANK_IDS.POWER, BigInt(power));
      if (tables?.configs?.has?.(29)) scores.set(29, BigInt(power));
    }
    const lineupLv = primaryLineupHeroLevelSum(model);
    if (Number.isSafeInteger(lineupLv) && lineupLv > 0 && tables?.configs?.has?.(28)) {
      scores.set(28, BigInt(lineupLv));
    }
    const tower = peakTowerMaxLayer(db, model.state.roleId);
    if (Number.isSafeInteger(tower) && tower > 0) {
      scores.set(RANK_IDS.PEAK_TOWER, BigInt(tower));
      if (tables?.configs?.has?.(RANK_IDS.CROSS_PEAK_TOWER)) scores.set(RANK_IDS.CROSS_PEAK_TOWER, BigInt(tower));
    }
    const swapRank = swapArenaRank(db, model.state.roleId);
    if (Number.isSafeInteger(swapRank) && swapRank > 0) {
      for (const id of [RANK_IDS.SWAP_ARENA, 100, 152, 193]) {
        if (tables?.configs?.has?.(id)) scores.set(id, BigInt(swapRank));
      }
    }
    const hunterScore = hunterArenaScore(db, model.state.roleId);
    const tourScore = tournamentScore(db, model.state.roleId);
    const pvpScore = Math.max(hunterScore, tourScore);
    if (Number.isSafeInteger(hunterScore) && hunterScore > 0 && tables?.configs?.has?.(RANK_IDS.ARENA)) {
      scores.set(RANK_IDS.ARENA, BigInt(hunterScore));
    }
    if (Number.isSafeInteger(pvpScore) && pvpScore > 0) {
      for (const id of [95, 101, 178, 194]) {
        if (tables?.configs?.has?.(id)) scores.set(id, BigInt(pvpScore));
      }
    }
    const recruitTotal = totalRecruitCount(model, db, codec, gameTables);
    if (Number.isSafeInteger(recruitTotal) && recruitTotal > 0 && tables?.configs?.has?.(23)) {
      scores.set(23, BigInt(recruitTotal));
    }
    const sprintRecruit = recruitSprintScore(model, db, codec, gameTables);
    if (Number.isSafeInteger(sprintRecruit) && sprintRecruit > 0 && tables?.configs?.has?.(SPRINT_RECRUIT_RANK_ID)) {
      scores.set(SPRINT_RECRUIT_RANK_ID, BigInt(sprintRecruit));
    }
    const huntScore = treasureHuntScore(db, model.state.roleId);
    if (Number.isSafeInteger(huntScore) && huntScore > 0 && tables?.configs?.has?.(RANK_IDS.TREASURE_HUNT)) {
      scores.set(RANK_IDS.TREASURE_HUNT, BigInt(huntScore));
    }
    const eqScore = equipScore(model, codec);
    if (Number.isSafeInteger(eqScore) && eqScore > 0 && tables?.configs?.has?.(RANK_IDS.EQUIP)) {
      scores.set(RANK_IDS.EQUIP, BigInt(eqScore));
    }
    const relic = relicScores(db, model.state.roleId);
    if (relic.count > 0 && tables?.configs?.has?.(RANK_IDS.RELIC)) scores.set(RANK_IDS.RELIC, BigInt(relic.count));
    if (relic.power > 0 && tables?.configs?.has?.(RANK_IDS.RELIC_POWER)) scores.set(RANK_IDS.RELIC_POWER, BigInt(relic.power));
    const pet = petScore(model, codec);
    if (pet > 0 && tables?.configs?.has?.(RANK_IDS.PET_SCORE)) scores.set(RANK_IDS.PET_SCORE, BigInt(pet));
    const treasure = treasureScore(model, codec);
    if (treasure > 0 && tables?.configs?.has?.(RANK_IDS.TREASURE_SCORE)) scores.set(RANK_IDS.TREASURE_SCORE, BigInt(treasure));
    const temple = timeTempleStars(db, model.state.roleId);
    if (temple > 0 && tables?.configs?.has?.(RANK_IDS.TIME_TEMPLE_STAR)) scores.set(RANK_IDS.TIME_TEMPLE_STAR, BigInt(temple));
    try {
      let wbDamage = 0n;
      if (db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='world_boss_daily'").get()) {
        for (const row of db.prepare('SELECT damage FROM world_boss_daily WHERE role_id=?').all(model.state.roleId)) {
          const val = BigInt(String(row.damage ?? '0'));
          if (val > wbDamage) wbDamage = val;
        }
      }
      if (db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='world_boss_state'").get()) {
        const row = db.prepare('SELECT state_json FROM world_boss_state WHERE role_id=?').get(model.state.roleId);
        if (row?.state_json) {
          const parsed = JSON.parse(row.state_json);
          const best = BigInt(String(parsed.maxDamage ?? '0'));
          if (best > wbDamage) wbDamage = best;
        }
      }
      if (wbDamage > 0n) {
        if (tables?.configs?.has?.(RANK_IDS.WORLD_BOSS_LOCAL)) scores.set(RANK_IDS.WORLD_BOSS_LOCAL, wbDamage);
        if (tables?.configs?.has?.(RANK_IDS.WORLD_BOSS)) scores.set(RANK_IDS.WORLD_BOSS, wbDamage);
        if (tables?.configs?.has?.(RANK_IDS.CROSS_WORLD_BOSS)) scores.set(RANK_IDS.CROSS_WORLD_BOSS, wbDamage);
      }
    } catch {}
    if (Number.isSafeInteger(hunterScore) && hunterScore > 0) {
      for (const rankId of [RANK_IDS.HUNTER_ARENA_LOCAL, RANK_IDS.HUNTER_ARENA_CROSS, RANK_IDS.HUNTER_ARENA_DOUBLE_CROSS]) {
        if (tables?.configs?.has?.(rankId)) scores.set(rankId, BigInt(hunterScore));
      }
    }
    const heroDev = heroDevScore(model);
    if (heroDev > 0 && tables?.configs?.has?.(RANK_IDS.HERO_DEV)) scores.set(RANK_IDS.HERO_DEV, BigInt(heroDev));
    collectCampHeroPowers(model, heroTables, attributeTables, globalAttrsForModel, tables, scores);
    if (model.resources instanceof Map) {
      for (const [rankId, itemIds] of sprintRankItems.entries()) {
        if (!tables?.configs?.has?.(rankId)) continue;
        let total = 0n;
        for (const itemId of itemIds) {
          const amount = BigInt(model.resources.get(String(itemId))?.num ?? 0);
          if (amount > 0n) total += amount;
        }
        if (total > 0n) scores.set(rankId, total);
      }
    }
    collectMinigameScores(db, model.state.roleId, minigameTables, tables, now(), scores);
    collectExplorationActScores(db, model.state.roleId, minigameTables, tables, scores);
    // Mirror Config.tid scores onto TypeConfig-only dynamic rank types (zero collision with other Config.tid)
    // so composite queries like [[Config.type, ...]] resolve the same authoritative score.
    for (const [rankId, value] of [...scores.entries()]) {
      const typeId = Number(tables?.configs?.get?.(rankId)?.type ?? 0);
      if (
        typeId > 0 &&
        typeId !== rankId &&
        !tables?.configs?.has?.(typeId) &&
        tables?.typeConfigs?.has?.(typeId) &&
        !scores.has(typeId)
      ) {
        scores.set(typeId, value);
      }
    }
    return scores;
  }

  function captureBackup(db, rankId, scopeKey, periodKey, reason, timestamp) {
    const rows = db.prepare(`SELECT participant_id,server_id,value,extra FROM rank_entries
      WHERE rank_id=? AND scope_key=? AND period_key=? ORDER BY participant_id`).all(rankId, scopeKey, periodKey);
    if (!rows.length) return false;
    const entries = rows.map(row => ({
      participantId: String(row.participant_id), serverId: Number(row.server_id),
      value: String(row.value), extra: Buffer.from(row.extra).toString('base64')
    }));
    db.prepare(`INSERT INTO rank_backups
      (rank_id,scope_key,period_key,reason,entries_json,created_at) VALUES (?,?,?,?,?,?)`)
      .run(rankId, scopeKey, periodKey, reason, safeJson(entries), timestamp);
    return true;
  }

  function backfillScoreReached(db, migrationTimestamp) {
    const marker = db.prepare(`SELECT meta_value FROM rank_schema_meta WHERE meta_key='score-reached-v1'`).get();
    if (marker) return;

    // Existing rows predate the R1 tie-break ledger. Reuse the earliest trusted
    // pre-update backup for a value when it exists; otherwise every migrated row
    // receives the same migration snapshot time and falls back to role_id.
    const historical = new Map();
    const backups = db.prepare(`SELECT rank_id,scope_key,period_key,entries_json,created_at
      FROM rank_backups ORDER BY created_at ASC,backup_id ASC`).all();
    for (const backup of backups) {
      let entries;
      try { entries = JSON.parse(backup.entries_json); } catch { continue; }
      for (const entry of entries) {
        const key = [backup.rank_id, backup.scope_key, backup.period_key, entry.participantId, entry.value].join('\u0000');
        const at = normalizeEventMilliseconds(backup.created_at);
        if (!Number.isSafeInteger(at) || at < 0) continue;
        const previous = historical.get(key);
        if (previous == null || at < previous) historical.set(key, at);
      }
    }

    const rows = db.prepare(`SELECT rank_id,scope_key,period_key,participant_id,value FROM rank_entries`).all();
    const insert = db.prepare(`INSERT OR IGNORE INTO rank_score_reached
      (rank_id,scope_key,period_key,participant_id,value,first_reached_at,source) VALUES (?,?,?,?,?,?,?)`);
    for (const row of rows) {
      const key = [row.rank_id, row.scope_key, row.period_key, row.participant_id, row.value].join('\u0000');
      const trusted = historical.get(key);
      insert.run(row.rank_id, row.scope_key, row.period_key, row.participant_id, row.value,
        trusted ?? migrationTimestamp, trusted == null ? 'migration-snapshot' : 'trusted-backup-event');
    }
    db.prepare(`INSERT OR REPLACE INTO rank_schema_meta(meta_key,meta_value) VALUES (?,?)`).run(
      'score-reached-v1', 'R1-20261115:value-primary-first-reached-at-role-id'
    );
  }

  function writeEntry(db, {
    rankId, participantId, value, extra = Buffer.alloc(0), serverId = 1,
    scopeKey = DEFAULT_SCOPE, periodKey = DEFAULT_PERIOD,
    reason = 'score-updated', timestamp = eventMilliseconds(now())
  }) {
    configFor(tables, rankId);
    const participant = int64(participantId, 'participant ID');
    const canonicalValue = valueText(value);
    const normalizedServer = positiveInteger(Number(serverId), 'server ID');
    const bytes = Buffer.from(extra ?? []);
    const previous = db.prepare(`SELECT value,extra,server_id FROM rank_entries
      WHERE rank_id=? AND scope_key=? AND period_key=? AND participant_id=?`)
      .get(rankId, scopeKey, periodKey, participant);
    if (previous && String(previous.value) === canonicalValue
        && Number(previous.server_id) === normalizedServer && Buffer.from(previous.extra).equals(bytes)) return false;
    db.prepare(`INSERT OR IGNORE INTO rank_score_reached
      (rank_id,scope_key,period_key,participant_id,value,first_reached_at,source)
      VALUES (?,?,?,?,?,?,?)`).run(
      rankId, scopeKey, periodKey, participant, canonicalValue, timestamp, 'submitted-event'
    );
    if (previous) captureBackup(db, rankId, scopeKey, periodKey, reason, timestamp);
    db.prepare(`INSERT INTO rank_entries
      (rank_id,scope_key,period_key,participant_id,server_id,value,extra,updated_at)
      VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(rank_id,scope_key,period_key,participant_id) DO UPDATE SET
        server_id=excluded.server_id,value=excluded.value,extra=excluded.extra,updated_at=excluded.updated_at`)
      .run(rankId, scopeKey, periodKey, participant, normalizedServer, canonicalValue, bytes, timestamp);
    return true;
  }

  const TOURNAMENT_MIRROR_RANK_IDS = Object.freeze([95, 101, 178, 194]);

  function synchronizeInTransaction(model, db) {
    const scopeKey = `server:${Number(model.state.serverId ?? 1)}`;
    const extra = playerExtra(model);
    const scores = authoritativeScores(model, db);
    let changed = 0;
    for (const [rankId, value] of scores) {
      if (writeEntry(db, {
        rankId, participantId: model.state.roleId, value, extra,
        serverId: model.state.serverId ?? 1, scopeKey, reason: 'authoritative-state-sync'
      })) changed += 1;
    }
    const del = db.prepare('DELETE FROM rank_entries WHERE rank_id=? AND scope_key=? AND period_key=? AND participant_id=?');
    for (const rankId of TOURNAMENT_MIRROR_RANK_IDS) {
      if (scores.has(rankId)) continue;
      if (del.run(rankId, scopeKey, DEFAULT_PERIOD, String(model.state.roleId)).changes > 0) changed += 1;
    }
    return changed;
  }

  function currentRows(db, rankId, scopeKey = DEFAULT_SCOPE, periodKey = DEFAULT_PERIOD) {
    const query = `SELECT e.participant_id,e.server_id,e.value,e.extra,
        COALESCE(r.first_reached_at,0) AS first_reached_at,
        COALESCE(r.source,'migration-snapshot') AS first_reached_source
      FROM rank_entries e
      LEFT JOIN rank_score_reached r
        ON r.rank_id=e.rank_id AND r.scope_key=e.scope_key AND r.period_key=e.period_key
       AND r.participant_id=e.participant_id AND r.value=e.value
      WHERE e.rank_id=? AND e.scope_key=? AND e.period_key=?`;
    const rows = db.prepare(query).all(rankId, scopeKey, periodKey);
    if (rows.length || periodKey === DEFAULT_PERIOD) return rows;
    // Composite queries (e.g. BakingAct daily rank [416, activityDay] ->
    // periodKey 'composite:2') fall back to authoritative DEFAULT_PERIOD rows
    // for the same rank type when no per-composite rows have been written yet.
    return db.prepare(query).all(rankId, scopeKey, DEFAULT_PERIOD);
  }

  function rankSorted(rows, rules) {
    return rows
      .filter(row => BigInt(String(row.value)) >= rules.minValue)
      .sort((left, right) => {
        const a = BigInt(String(left.value)), b = BigInt(String(right.value));
        if (a !== b) return rules.reverse ? (a < b ? -1 : 1) : (a > b ? -1 : 1);
        const leftReached = Number(left.first_reached_at ?? 0), rightReached = Number(right.first_reached_at ?? 0);
        if (leftReached !== rightReached) return leftReached < rightReached ? -1 : 1;
        const leftId = BigInt(String(left.participant_id)), rightId = BigInt(String(right.participant_id));
        return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
      });
  }

  function rankInfoExtra(raw) {
    if (!raw || raw.length === 0) return Buffer.alloc(0);
    const buf = Buffer.from(raw);
    // Client RankCommon.ParseRankData passes non-empty rank_info.extra to Codec.DecodeErl
    // (Erlang ETF, magic byte 0x83). Raw pb_player_info bytes (0x08...) crash DecodeErl.
    return buf[0] === 0x83 ? buf : Buffer.alloc(0);
  }

  function rowInfo(row, rankId, rank) {
    return { id: String(row.participant_id), rank_id: String(rankId), rank, value: String(row.value), extra: rankInfoExtra(row.extra) };
  }

  function boardValue(rows, rankId, { limit, selfRoleId, rules }) {
    const all = rankSorted(rows, rules), ordered = all.slice(0, Math.min(limit, rules.maxRank));
    const selfIndex = ordered.findIndex(row => String(row.participant_id) === String(selfRoleId));
    const self = selfIndex >= 0 ? ordered[selfIndex] : rows.find(row => String(row.participant_id) === String(selfRoleId));
    return {
      rank_id: String(rankId), self_rank: selfIndex >= 0 ? selfIndex + 1 : 0,
      self_value: self ? String(self.value) : '0',
      rank_list: ordered.map((row, index) => codec.pack('rank_info', rowInfo(row, rankId, index + 1))),
      extra: Buffer.alloc(0), bubbles: bubbles(), total: String(all.length)
    };
  }

  function backupRows(db, rankId, scopeKey = DEFAULT_SCOPE, periodKey = DEFAULT_PERIOD) {
    const row = db.prepare(`SELECT entries_json,created_at FROM rank_backups
      WHERE rank_id=? AND scope_key=? AND period_key=? ORDER BY backup_id DESC LIMIT 1`)
      .get(rankId, scopeKey, periodKey);
    if (!row) return null;
    const reached = new Map(db.prepare(`SELECT participant_id,value,first_reached_at
      FROM rank_score_reached WHERE rank_id=? AND scope_key=? AND period_key=?`)
      .all(rankId, scopeKey, periodKey).map(entry => [entry.participant_id + '\u0000' + entry.value, entry.first_reached_at]));
    return JSON.parse(row.entries_json).map(entry => ({
      participant_id: entry.participantId, server_id: entry.serverId, value: entry.value,
      extra: Buffer.from(entry.extra, 'base64'),
      first_reached_at: reached.get(entry.participantId + '\u0000' + entry.value) ?? normalizeEventMilliseconds(row.created_at)
    }));
  }

  function rankInfo(db, rankId, participantId, scopeKey = DEFAULT_SCOPE, periodKey = DEFAULT_PERIOD) {
    const rules = configFor(tables, rankId), rows = rankSorted(currentRows(db, rankId, scopeKey, periodKey), rules);
    const index = rows.findIndex(row => String(row.participant_id) === String(participantId));
    if (index < 0) return { id: String(participantId), rank_id: String(rankId), rank: 0, value: '0', extra: Buffer.alloc(0) };
    return rowInfo(rows[index], rankId, index + 1);
  }

  function packed(schema, value) {
    return { schema, value, data: codec.pack(schema, value) };
  }

  function withRankTransaction(action) {
    if (!store?.transaction) return action(null, null);
    return store.transaction((model, db) => {
      initializeTables(db);
      synchronizeInTransaction(model, db);
      return action(model, db);
    });
  }

  function execute(type, input) {
    if (type === 2009) {
      const request = listValue(input);
      if (typeof request !== 'string') invalid('Invalid rank bubble');
      const notice = request.trim();
      if (!notice || Array.from(notice).length > MAX_BUBBLE_LENGTH) invalid('Invalid rank bubble');
      store?.transaction?.(model => { model.state.rankBubble = { id: String(model.state.roleId), notice }; });
      return { schema: 'etf-fallback', value: { id: String(store?.read?.()?.state?.roleId ?? ''), notice }, data: Buffer.alloc(0) };
    }
    const request = listValue(input);
    return withRankTransaction((model, db) => {
      const roleId = model?.state?.roleId ?? 0;
      const scopeKey = `server:${Number(model?.state?.serverId ?? 1)}`;
      if (type === 2000) {
        const spec = parseRank2000Spec(request);
        const rules = configFor(tables, spec.rankId);
        return packed('rank_to_client', boardValue(currentRows(db, spec.rankId, scopeKey, spec.periodKey), spec.rankId, { limit: rules.showCount, selfRoleId: roleId, rules }));
      }
      if (type === 2001 || type === 2007) {
        if (!Array.isArray(request) || request.length !== 2) invalid('Invalid rank ID/role ID request');
        const spec = parseRankSpec(request[0], { minArrayLength: 2 });
        const participantId = positiveInteger(request[1], 'role ID');
        configFor(tables, spec.rankId);
        return packed('rank_info', rankInfo(db, spec.rankId, participantId, scopeKey, spec.periodKey));
      }
      if (type === 2002) {
        if (!Array.isArray(request) || request.length !== 2) invalid('Invalid rank ID/top count request');
        const spec = parseRankSpec(request[0], { minArrayLength: 2 });
        const topCount = positiveInteger(request[1], 'top count');
        const rules = configFor(tables, spec.rankId);
        return packed('rank_to_client', boardValue(currentRows(db, spec.rankId, scopeKey, spec.periodKey), spec.rankId, {
          limit: Math.min(topCount, rules.showCount), selfRoleId: roleId, rules
        }));
      }
      if (type === 2003 || type === 2010) {
        let participantId = roleId, specs;
        if (type === 2003 && Array.isArray(request) && request.length === 2 && Array.isArray(listValue(request[1]))) {
          participantId = positiveInteger(request[0], 'role ID'); specs = rankSpecs(request[1]);
        } else if (type === 2010) {
          if (!Array.isArray(request) || request.length !== 2) invalid('Invalid batch rank info request');
          participantId = positiveInteger(request[0], 'role ID'); specs = rankSpecs(request[1]);
        } else specs = rankSpecs(request);
        return packed('pb_rev_rank', { id: String(participantId), infos: specs.map(spec => rankInfo(db, spec.rankId, participantId, scopeKey, spec.periodKey)) });
      }
      if (type === 2004) {
        if (!request || !Array.isArray(request.seq_ranks) || request.seq_ranks.length > MAX_RANK_IDS) invalid('Invalid batch hero rank request');
        const revRanks = request.seq_ranks.map(entry => {
          const participantId = int64(entry?.id, 'role ID');
          const ids = [...new Set((entry?.rank_id_list ?? []).map(value => Number(int64(value, 'rank ID'))))];
          if (!ids.length || ids.some(id => !Number.isSafeInteger(id) || id <= 0)) invalid('Invalid batch hero rank request');
          return { id: participantId, infos: ids.map(id => rankInfo(db, id, participantId, scopeKey)) };
        });
        return packed('pb_batch_rev_rank', { rev_ranks: revRanks });
      }
      if (type === 2005) {
        const pair = positivePair(request, ['cross rank ID', 'rank ID']);
        const rankId = (tables.configs.get(pair[1]) || tables.typeConfigs.get(pair[1])) ? pair[1] : pair[0], rules = configFor(tables, rankId);
        const grouped = new Map();
        for (const row of rankSorted(currentRows(db, rankId, scopeKey), rules).slice(0, rules.showCount)) {
          const serverId = String(row.server_id);
          if (!grouped.has(serverId)) grouped.set(serverId, []);
          grouped.get(serverId).push(rowInfo(row, rankId, grouped.get(serverId).length + 1));
        }
        return packed('pb_rank_cross_group_top', { top_list: [...grouped].map(([serverId, rankList]) => ({ server_id: serverId, rank_list: rankList })) });
      }
      if (type === 2006) {
        const specs = rankSpecs(request), spec = specs[0], rules = configFor(tables, spec.rankId);
        return packed('rank_to_client', boardValue(currentRows(db, spec.rankId, scopeKey, spec.periodKey), spec.rankId, { limit: 1, selfRoleId: roleId, rules }));
      }
      if (type === 2008 || type === 2011) {
        const specs = type === 2008 ? [parseRankSpec(request, { minArrayLength: 2 })] : rankSpecs(request, { allowEmpty: true });
        const values = specs.map(spec => {
          const rules = configFor(tables, spec.rankId);
          const rows = backupRows(db, spec.rankId, scopeKey, spec.periodKey) ?? currentRows(db, spec.rankId, scopeKey, spec.periodKey);
          return boardValue(rows, spec.rankId, { limit: rules.showCount, selfRoleId: roleId, rules });
        });
        return type === 2008 ? packed('rank_to_client', values[0]) : packed('rank_to_client_list', { client_list: values });
      }
      invalid('Unsupported ranking command');
    });
  }

  return {
    supports: type => SUPPORTED_TYPES.has(type),
    execute,
    synchronize() {
      if (!store?.transaction) return 0;
      return store.transaction((model, db) => { initializeTables(db); return synchronizeInTransaction(model, db); });
    },
    replaceContestInTransaction(db, stage, players) {
      const serverId = store.serverId;
      const scopeKey = 'server:' + serverId;
      const config = tables.configs.get(54);
      const rankId = [54, config.normal_cross_rank, config.quadruple_cross_rank, config.divine_realm_cross_rank][stage];
      db.prepare('DELETE FROM rank_entries WHERE rank_id=? AND scope_key=? AND period_key=?')
        .run(rankId, scopeKey, DEFAULT_PERIOD);
      for (const [index, player] of players.entries()) {
        writeEntry(db, { rankId, scopeKey, serverId, participantId: player.id,
          value: players.length - index, reason: 'arena-contest' });
      }
    },
    recordScore(entry) {
      if (!store?.transaction) invalid('Ranking store is unavailable');
      return store.transaction((model, db) => {
        initializeTables(db);
        const scopeKey = entry.scopeKey ?? `server:${Number(model.state.serverId ?? 1)}`;
        return writeEntry(db, { ...entry, scopeKey });
      });
    }
  };
}
