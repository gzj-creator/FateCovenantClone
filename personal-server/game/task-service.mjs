import { rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { GameError } from './hero-progression.mjs';
import { grantResources } from './resources.mjs';
import { readCommonTaskTables } from '../config/common-task-tables.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';
import { readEquipTables } from '../config/equip-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readHunterArenaTables } from '../config/arena-tables.mjs';
import { readHeroBlazonTables } from '../config/hero-blazon-tables.mjs';
import { readFameHallTables } from '../config/fame-hall-tables.mjs';
import { readRelicTables, relicQualityOf } from '../config/relic-tables.mjs';
import { CAMPSITE_MODULE_ID } from '../config/cabin-tables.mjs';
import { hasBit, setBit } from './bit-block.mjs';

const TASK_MODULE = 90;
const MISSION_MODULE = 8;
const HERO_MODULE = 10;
const EQUIP_MODULE = 12;
const PEAK_TOWER_MODULE = 13;
const STATISTICS_MODULE = 21;
const GUILD_MODULE = 24;
const ARTIFACT_MODULE = 50;
const DESTINY_MODULE = 107;
const SWAP_ARENA_MODULE = 109;
const ARENA_CONTEST_MODULE = 113;
const HUNTER_ARENA_MODULE = 121;
const MARTIAL_CLUB_MODULE = 123;
const ELITE_MISSION_MODULE = 140;
const SOUL_TRIAL_MODULE = 141;
const TOURNAMENT_MODULE = 150;
const HERO_BLAZON_MODULE = 152;
const MAGIC_CIRCLE_MODULE = 157;
const PET_MODULE = 158;
const FAME_HALL_MODULE = 161;
const WORLD_BOSS_MODULE = 164;
const FANTASY_EQUIP_MODULE = 518;
const RELIC_MODULE = 522;
const ELVES_MODULE = 538;
const GROWTH_ROAD_MODULE = 53696;
const SWAP_ARENA_HISTORY_EMPTY_RANK = 9999;
const SOUL_TRIAL_TID_GAP = 10000;
const MAGIC_CIRCLE_POINT_ITEM_TID = '5501900';
const TOURNAMENT_STAGE_BASE_TID = 100;
const HERO_FAVOR_SLOT = 4;
const ROLE_STATISTICS_TYPE = 0;
const MAIN_LINEAR_TASK_PROGRESS = 1201;
const NORMAL_CHAPTER_AWARD_COMMON_TYPE = 1202;
const ROLE_LEVEL_PROGRESS = 1;
const PASSED_SECTION_PROGRESS = 2;
const PASSED_CHAPTER_PROGRESS = 10;
const PEAK_TOWER_LAYER_PROGRESS = 12;
const GUILD_JOINED_PROGRESS = 54;
const HERO_MAX_STAR_PROGRESS = 66;
const HERO_MAX_MASTERY_BREAK_PROGRESS = 81;
const HERO_STAR_COUNT_BY_TYPE_PARAM = 82;
const SWAP_ARENA_HISTORY_MAX_RANK_PROGRESS = 147;
const EQUIP_REFINE_COUNT_PROGRESS = 148;
const EQUIP_STRENGTH_COUNT_PROGRESS = 149;
const EQUIP_QUALITY_COUNT_PROGRESS = 150;
const EQUIP_INSCRIPTION_COUNT_PROGRESS = 151;
const HERO_CELL_LEVEL_COUNT_PROGRESS = 152;
const HERO_CELL_BREAK_COUNT_PROGRESS = 153;
const ROLE_RANK_PROGRESS = 154;
const DESTINY_REAL_STAGE_PROGRESS = 155;
const CAMPSITE_UNLOCK_CELL_COUNT_PROGRESS = 162;
const ARTIFACT_STAR_COUNT_PROGRESS = 163;
const HERO_FAVOR_TOTAL_LEVEL_PROGRESS = 175;
const ARENA_CONTEST_SIGN_UP_TIMES_PROGRESS = 177;
const HUNTER_ARENA_MAX_RANK_PROGRESS = 183;
const FRIEND_COUNT_PROGRESS = 185;
const MARTIAL_CLUB_PASS_BOSS_PROGRESS = 187;
const HERO_QUALITY_COUNT_BY_TYPE_PARAM = 203;
const HERO_FAVOR_LEVEL_COUNT_PROGRESS = 240;
const MARTIAL_CLUB_PASS_TEAM_BOSS_PROGRESS = 241;
const ELITE_CHAPTER_PROGRESS = 247;
const SOUL_TRIAL_PASSED_FIGHT_NUM_PROGRESS = 252;
const GROWTH_ROAD_PROGRESS_VALUE_PROGRESS = 254;
const ELITE_MISSION_ID_PROGRESS = 257;
const HERO_BLAZON_ALL_CHART_VALUE_PROGRESS = 266;
const FANTASY_EQUIP_WEAR_ORANGE_COUNT_PROGRESS = 269;
const TOURNAMENT_MY_STAGE_PROGRESS = 275;
const RELIC_WEAR_COUNT_PROGRESS = 279;
const RELIC_SUIT_COUNT_BY_QUALITY_PROGRESS = 280;
const RELIC_TIMES_STAR_X_PROGRESS = 290;
const MAGIC_CIRCLE_DATA_LV_PROGRESS = 291;
const FANTASY_EQUIP_REACH_STAR_COUNT_PROGRESS = 295;
const MISSION_DEFEATED_BOSS_PROGRESS = 321;
const WORLD_BOSS_HISTORY_MAX_DAMAGE_PROGRESS = 322;
const FAME_HALL_FINISH_DIFFICULT_PROGRESS = 323;
const ELITE_MISSION_DEFEATED_BOSS_PROGRESS = 329;
const PET_COUNT_BY_QUALITY_PROGRESS = 352;
const MAGIC_CIRCLE_POINT_PROGRESS = 353;
const RELIC_WEAR_COUNT_BY_QUALITY_PROGRESS = 354;
const ELVES_COUNT_BY_QUALITY_PROGRESS = 366;
const NORMAL_MAX_AWARD_CHAPTER_PROGRESS = 437;
const COMMON_TASK_BASE_NUMBER = 10000;
const LINEAR_TASK_CLAIM = 'linear_task';
const COMMON_TASK_CLAIM = 'common_task';

function taskGroupIndex(config, offset = 0) {
  const groupType = Number(config.type);
  if (!Number.isSafeInteger(groupType) || groupType <= 0) throw new GameError(5, 'Linear task group is not configured');
  return offset + groupType - 1;
}

function totalStatisticProgress(model, config, codec, tables) {
  const typeConfig = tables.TaskType.get(Number(config.task_type));
  if (!typeConfig || !Array.isArray(typeConfig.stat_expand)) throw new GameError(5, 'Linear task statistics are not configured');

  const statisticsType = Number(typeConfig.data);
  const statConfig = tables.CountStatistics.get(statisticsType);
  if (statConfig?.custom_login) return 0;
  const roleStatistics = [...tables.CountStatistics.values()]
    .filter(row => !row.custom_login && Number(row.type) === ROLE_STATISTICS_TYPE);
  const statisticsIndex = roleStatistics.findIndex(row => Number(row.tid) === statisticsType);
  if (statisticsIndex < 0) throw new GameError(5, 'Linear task statistics are not configured');

  const module = new Map(model.state.modules.value).get(STATISTICS_MODULE);
  if (!module || !Array.isArray(module.value)) throw new GameError(5, 'Statistics login module is missing');
  const payload = module.value[statisticsIndex + 1];
  if (payload == null) return 0;

  let data;
  try {
    data = codec.unpack('pb_count_statics_data', rawBinary(payload));
  } catch {
    throw new GameError(5, 'Linear task statistics are invalid');
  }
  const ids = new Set(typeConfig.stat_expand.map(String));
  let total = 0n;
  for (const row of data.list ?? []) {
    if (!ids.has(String(row.id))) continue;
    const value = BigInt(row.total ?? 0);
    if (value < 0n) throw new GameError(5, 'Linear task statistics are invalid');
    total += value;
  }
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new GameError(5, 'Linear task statistics are invalid');
  return Number(total);
}

function destinyStageProgress(model, codec) {
  const module = new Map(model.state.modules.value).get(DESTINY_MODULE);
  if (!module) throw new GameError(5, 'Destiny login module is missing');

  let bytes;
  try {
    bytes = rawBinary(module);
  } catch {
    throw new GameError(5, 'Destiny login module is invalid');
  }
  if (!bytes.length) throw new GameError(5, 'Destiny login module is missing');

  let data;
  try {
    data = codec.unpack('pb_destiny_data', bytes);
  } catch {
    throw new GameError(5, 'Destiny login module is invalid');
  }
  // DestinyMgr.RealStage returns the raw saved current stage. The client's
  // visible "stage 0" label is a separate display normalization.
  const stage = Number(data.cur_stage ?? 0);
  if (!Number.isSafeInteger(stage) || stage < 1) throw new GameError(5, 'Destiny login module is invalid');
  return stage;
}

function heroMaxProgress(model, config, field) {
  const heroTid = String(config.task_param ?? '');
  const heroes = (model.heroInfo?.hero_list ?? []).filter(hero => String(hero.tid) === heroTid);
  if (!heroes.length) return 0;
  return Math.max(0, ...heroes.map(hero => Number(hero[field] ?? 0)));
}

function ownedHeroCount(model, tables, predicate) {
  let count = 0;
  for (const hero of model.heroInfo?.hero_list ?? []) {
    if (Number(hero?.count ?? 1) <= 0) continue;
    const heroConfig = tables?.Hero?.get?.(Number(hero.tid));
    if (predicate(hero, heroConfig)) count += 1;
  }
  return count;
}

function heroCellCount(model, predicate) {
  let count = 0;
  for (const cell of model.heroInfo?.cell_list ?? []) {
    if (predicate(cell)) count += 1;
  }
  return count;
}

function readRoleEquips(model, codec) {
  const module = new Map(model.state.modules.value).get(EQUIP_MODULE);
  if (!module) return [];
  const rawSlot = Array.isArray(module.value) ? module.value[0] : module;
  if (rawSlot == null) return [];
  try {
    const bytes = rawBinary(rawSlot);
    if (!bytes.length) return [];
    const data = codec.unpack('pb_role_equip', bytes);
    return Array.isArray(data?.equips) ? data.equips : [];
  } catch {
    return [];
  }
}

function maxStatisticProgress(model, config, codec, tables) {
  const typeConfig = tables.TaskType.get(Number(config.task_type));
  if (!typeConfig) throw new GameError(5, 'Linear task statistics are not configured');
  const statisticsType = Number(typeConfig.data);
  const statConfig = tables.CountStatistics.get(statisticsType);
  if (statConfig?.custom_login) return 0;
  const roleStatistics = [...tables.CountStatistics.values()]
    .filter(row => !row.custom_login && Number(row.type) === ROLE_STATISTICS_TYPE);
  const statisticsIndex = roleStatistics.findIndex(row => Number(row.tid) === statisticsType);
  if (statisticsIndex < 0) throw new GameError(5, 'Linear task statistics are not configured');
  const module = new Map(model.state.modules.value).get(STATISTICS_MODULE);
  if (!module || !Array.isArray(module.value)) return 0;
  let best = 0n;
  // Slot 0 stores pb_count_statics_max (max_list indexed by tid, e.g. tid=3 max combat power).
  const maxPayload = module.value[0];
  if (maxPayload != null) {
    try {
      const bytes = rawBinary(maxPayload);
      if (bytes.length) {
        const maxData = codec.unpack('pb_count_statics_max', bytes);
        for (const row of maxData.max_list ?? []) {
          if (Number(row.tid) !== statisticsType) continue;
          const value = BigInt(row.progress ?? 0);
          if (value > best) best = value;
        }
      }
    } catch {}
  }
  const payload = module.value[statisticsIndex + 1];
  if (payload != null) {
    let data;
    try {
      const bytes = rawBinary(payload);
      if (bytes.length) data = codec.unpack('pb_count_statics_data', bytes);
    } catch {
      throw new GameError(5, 'Linear task statistics are invalid');
    }
    const filterIds = Array.isArray(typeConfig.stat_expand) && typeConfig.stat_expand.length
      ? new Set(typeConfig.stat_expand.map(String))
      : null;
    for (const row of data?.list ?? []) {
      if (filterIds && !filterIds.has(String(row.id))) continue;
      const value = BigInt(row.total ?? 0);
      if (value > best) best = value;
    }
  }
  if (best > BigInt(Number.MAX_SAFE_INTEGER)) throw new GameError(5, 'Linear task statistics are invalid');
  return Number(best);
}

function normalMaxAwardChapterProgress(model, codec, db, commonTasks) {
  const ct = commonTasks ?? readCommonTaskTables();
  const groupRows = ct.groups.get(NORMAL_CHAPTER_AWARD_COMMON_TYPE);
  const slot = ct.slots.get(NORMAL_CHAPTER_AWARD_COMMON_TYPE);
  if (!groupRows || !Number.isSafeInteger(slot) || slot < 0) return 0;

  let receiveList = Buffer.alloc(0);
  const module = new Map(model.state.modules.value).get(TASK_MODULE);
  if (module && Array.isArray(module.value) && module.value[slot] != null) {
    try {
      const bytes = rawBinary(module.value[slot]);
      if (bytes.length) {
        const parsed = codec.unpack('pb_common_task', bytes);
        receiveList = binaryField(parsed.receive_list);
      }
    } catch {
      receiveList = Buffer.alloc(0);
    }
  }

  const claimedFromDb = new Set();
  if (db) {
    try {
      const rows = db.prepare(
        'SELECT claim_key FROM reward_claims WHERE role_id=? AND claim_type=?'
      ).all(model.state.roleId, COMMON_TASK_CLAIM);
      for (const r of rows) claimedFromDb.add(Number(r.claim_key));
    } catch {}
  }

  let maxChapter = 0;
  for (const row of groupRows.values()) {
    const tid = Number(row.tid);
    const bit = tid % COMMON_TASK_BASE_NUMBER;
    if (hasBit(receiveList, bit) || claimedFromDb.has(tid)) {
      const target = Number(row.target_count ?? 0);
      if (target > maxChapter) maxChapter = target;
    }
  }
  return maxChapter;
}

function guildJoinedProgress(model, codec) {
  const module = new Map(model.state.modules.value).get(GUILD_MODULE);
  if (!module) return 0;
  const rawSlot = Array.isArray(module.value) ? module.value[0] : module;
  if (rawSlot == null) return 0;
  try {
    const bytes = rawBinary(rawSlot);
    if (!bytes.length) return 0;
    const login = codec.unpack('pb_res_guild_login', bytes);
    const guildId = Number(login?.guildId ?? login?.guild?.id ?? login?.guild_info?.guild_id ?? login?.guild_id ?? 0);
    return guildId > 0 ? 1 : 0;
  } catch {
    return 0;
  }
}

function missionDefeatedBossProgress(model, codec, bossTid, elite = false) {
  const modId = elite ? ELITE_MISSION_MODULE : MISSION_MODULE;
  const schema = elite ? 'pb_elite_mission' : 'pb_mission';
  const module = new Map(model.state.modules.value).get(modId);
  if (!module) return 0;
  const rawSlot = Array.isArray(module.value) ? module.value[0] : module;
  if (rawSlot == null) return 0;
  try {
    const bytes = rawBinary(rawSlot);
    if (!bytes.length) return 0;
    const mission = codec.unpack(schema, bytes);
    const bits = binaryField(mission.boss_bin);
    return hasBit(bits, Number(bossTid)) ? 1 : 0;
  } catch {
    return 0;
  }
}

function campsiteUnlockCellCountProgress(model, codec) {
  const module = new Map(model.state.modules.value).get(CAMPSITE_MODULE_ID);
  if (!module) return 0;
  const rawSlot = Array.isArray(module.value) ? module.value[0] : module;
  if (rawSlot == null) return 0;
  try {
    const bytes = rawBinary(rawSlot);
    if (!bytes.length) return 0;
    const data = codec.unpack('pb_campsite_data', bytes);
    let count = 0;
    for (const group of data.groups_data ?? []) {
      const bits = binaryField(group.cell_states);
      for (const byte of bits) {
        let b = byte;
        while (b) {
          count += b & 1;
          b >>= 1;
        }
      }
    }
    return count;
  } catch {
    return 0;
  }
}

function artifactStarCountProgress(model, codec, minStar) {
  const module = new Map(model.state.modules.value).get(ARTIFACT_MODULE);
  if (!module) return 0;
  const rawSlot = Array.isArray(module.value) ? module.value[0] : module;
  if (rawSlot == null) return 0;
  try {
    const bytes = rawBinary(rawSlot);
    if (!bytes.length) return 0;
    const info = codec.unpack('pb_artifact_info', bytes);
    return (info.artifact_list ?? []).filter(a => Number(a.star ?? 0) >= minStar).length;
  } catch {
    return 0;
  }
}

function heroFavorLevels(model, codec) {
  const module = new Map(model.state.modules.value).get(HERO_MODULE);
  if (!module || !Array.isArray(module.value) || module.value[HERO_FAVOR_SLOT] == null) return [];
  try {
    const bytes = rawBinary(module.value[HERO_FAVOR_SLOT]);
    if (!bytes.length) return [];
    const data = codec.unpack('pb_role_hero_favour', bytes);
    const favourTable = readHeroTables().FavourLevel;
    const configs = favourTable ? [...favourTable.values()].sort((a, b) => Number(a.tid) - Number(b.tid)) : [];
    return (data.favours ?? []).map(row => {
      const value = Number(row.favour ?? 0);
      let level = 1;
      for (const cfg of configs) {
        if (Number(cfg.need_favor ?? 0) > value) break;
        level = Number(cfg.tid);
      }
      return level;
    });
  } catch {
    return [];
  }
}

function martialClubPassBossProgress(model, codec, field) {
  const module = new Map(model.state.modules.value).get(MARTIAL_CLUB_MODULE);
  if (!module) return 0;
  const rawSlot = Array.isArray(module.value) ? module.value[0] : module;
  if (rawSlot == null) return 0;
  try {
    const bytes = rawBinary(rawSlot);
    if (!bytes.length) return 0;
    const data = codec.unpack('pb_martial_club_role', bytes);
    return Number(data[field] ?? 0);
  } catch {
    return 0;
  }
}

function friendCountProgress(model, db) {
  if (db) {
    try {
      const row = db.prepare('SELECT COUNT(*) AS cnt FROM friend_links WHERE role_id=?').get(model.state.roleId);
      return Number(row?.cnt ?? 0);
    } catch {}
  }
  return 0;
}

function unpackModuleSlot(model, moduleId, schema, codec, slotIndex = 0) {
  const module = new Map(model.state?.modules?.value ?? []).get(moduleId);
  if (!module) return null;
  const raw = Array.isArray(module.value) ? module.value[slotIndex] : module;
  if (raw == null) return null;
  try {
    const bytes = rawBinary(raw);
    if (!bytes.length) return null;
    return codec.unpack(schema, bytes);
  } catch {
    return null;
  }
}

function swapArenaHistoryMaxRankProgress(model, codec, db) {
  let rank = 0;
  if (db) {
    try {
      const row = db.prepare('SELECT history_rank FROM swap_arena_state WHERE role_id=?').get(model.state.roleId);
      if (row) rank = Number(row.history_rank ?? 0);
    } catch {}
  }
  if (rank <= 0) {
    const login = unpackModuleSlot(model, SWAP_ARENA_MODULE, 'pb_swap_arena_login', codec, 0);
    rank = Number(login?.role_data?.history_rank ?? 0);
  }
  return rank > 0 ? rank : SWAP_ARENA_HISTORY_EMPTY_RANK;
}

function arenaContestSignUpTimesProgress(model, codec, db) {
  if (db) {
    try {
      const row = db.prepare('SELECT sign_up_num FROM arena_contest_state WHERE role_id=?').get(model.state.roleId);
      if (row) return Math.max(0, Number(row.sign_up_num ?? 0));
    } catch {}
  }
  const role = unpackModuleSlot(model, ARENA_CONTEST_MODULE, 'pb_arena_contest_role', codec, 0);
  return Math.max(0, Number(role?.sign_up_num ?? 0));
}

function hunterArenaMaxRankProgress(model, codec, db) {
  let maxScore = 0;
  if (db) {
    try {
      const row = db.prepare('SELECT max_score FROM hunter_arena_state WHERE role_id=?').get(model.state.roleId);
      if (row) maxScore = Number(row.max_score ?? 0);
    } catch {}
  }
  if (maxScore <= 0) {
    const login = unpackModuleSlot(model, HUNTER_ARENA_MODULE, 'pb_hunter_arena_login', codec, 0);
    maxScore = Number(login?.hunter_arena?.base?.max_score ?? login?.score ?? 0);
  }
  let bestTid = 1;
  try {
    const levels = [...readHunterArenaTables().level.values()].sort((a, b) => Number(a.tid) - Number(b.tid));
    for (const row of levels) {
      if (Number(row.integral ?? 0) <= maxScore) bestTid = Number(row.tid);
    }
  } catch {}
  return bestTid;
}

function soulTrialPassedFightNumProgress(model, codec) {
  const role = unpackModuleSlot(model, SOUL_TRIAL_MODULE, 'pb_soul_trial_role', codec, 0);
  let total = 0;
  for (const camp of role?.camps ?? []) {
    const passTid = Number(camp?.pass_tid ?? 0);
    if (passTid > 0) total += passTid % SOUL_TRIAL_TID_GAP;
  }
  return total;
}

function growthRoadProgressValue(model, codec, db, version) {
  const ver = Math.max(1, Number(version || 1));
  if (db) {
    try {
      const row = db.prepare(
        'SELECT progress_value FROM growth_road_state WHERE role_id=? AND road_version=?'
      ).get(model.state.roleId, ver);
      if (row) return Math.max(0, Number(row.progress_value ?? 0));
    } catch {}
  }
  const master = unpackModuleSlot(model, GROWTH_ROAD_MODULE, 'pb_growth_road_master', codec, 0);
  const info = (master?.data_list ?? []).find(entry => Number(entry?.version) === ver);
  return Math.max(0, Number(info?.progress_value ?? 0));
}

function heroBlazonAllChartValueProgress(model, codec) {
  const blazon = unpackModuleSlot(model, HERO_BLAZON_MODULE, 'pb_hero_blazon', codec, 0);
  if (!blazon) return 0;
  let total = Number(blazon.max_chart ?? 0);
  try {
    const bonds = [];
    for (const chapter of blazon.bond_list ?? []) {
      for (const tid of chapter?.bond_list ?? []) bonds.push(Number(tid));
    }
    if (bonds.length) {
      const values = readHeroBlazonTables().chartValuesFromBonds(bonds);
      let sum = 0;
      for (const v of values.values()) sum += Number(v ?? 0);
      total = Math.max(total, sum);
    }
  } catch {}
  return Math.max(0, total);
}

function readFantasyEquips(model, codec) {
  const res = unpackModuleSlot(model, FANTASY_EQUIP_MODULE, 'pb_fantasy_equip_res', codec, 0);
  return Array.isArray(res?.equips) ? res.equips : [];
}

function fantasyEquipWearOrangeCountProgress(model, codec) {
  const byUid = new Map(readFantasyEquips(model, codec).map(e => [String(e.uid), e]));
  let count = 0;
  for (const hero of model.heroInfo?.hero_list ?? []) {
    const uid = Number(hero?.fantasy_equip ?? 0);
    if (uid <= 0) continue;
    const equip = byUid.get(String(uid));
    if (equip && Number(equip.quality ?? 0) >= 50) count += 1;
  }
  return count;
}

function fantasyEquipReachStarCountProgress(model, codec, minStar) {
  return readFantasyEquips(model, codec).filter(e => Number(e.star ?? 0) >= minStar).length;
}

function tournamentMyStageProgress(model, codec, db) {
  if (db) {
    try {
      const row = db.prepare('SELECT stage FROM tournament_role WHERE role_id=?').get(model.state.roleId);
      if (row) return TOURNAMENT_STAGE_BASE_TID + Math.max(0, Number(row.stage ?? 0));
    } catch {}
  }
  const login = unpackModuleSlot(model, TOURNAMENT_MODULE, 'pb_tournament_login', codec, 0);
  return TOURNAMENT_STAGE_BASE_TID + Math.max(0, Number(login?.tournament?.stage ?? 0));
}

function readRoleRelics(model, codec, db) {
  if (db) {
    try {
      const rows = db.prepare('SELECT uid, tid, star, stage FROM relic_depot WHERE role_id=?').all(model.state.roleId);
      if (rows.length) return rows.map(r => ({ uid: String(r.uid), tid: Number(r.tid), star: Number(r.star ?? 0), stage: Number(r.stage ?? 0) }));
    } catch {}
  }
  const depot = unpackModuleSlot(model, RELIC_MODULE, 'pb_relic_depot', codec, 0);
  return (depot?.relic_list ?? []).map(r => ({
    uid: String(r.uid), tid: Number(r.tid), star: Number(r.star ?? 0), stage: Number(r.stage ?? 0)
  }));
}

function relicSuitCountByQualityProgress(model, codec, db, minQuality) {
  const relics = new Map(readRoleRelics(model, codec, db).map(r => [r.uid, r]));
  const relicConfigs = readRelicTables().Relic;
  let suitCount = 0;
  for (const hero of model.heroInfo?.hero_list ?? []) {
    const bySuit = new Map();
    for (const rawUid of hero.relic ?? []) {
      const uid = String(rawUid ?? '0');
      if (uid === '0') continue;
      const relic = relics.get(uid);
      if (!relic) continue;
      const quality = Number(relicQualityOf(relic.tid) ?? 0);
      if (quality < minQuality) continue;
      const suit = Number(relicConfigs.get(relic.tid)?.suit ?? 0);
      if (suit <= 0) continue;
      bySuit.set(suit, (bySuit.get(suit) ?? 0) + 1);
    }
    for (const pieces of bySuit.values()) {
      if (pieces >= 4) suitCount += 1;
    }
  }
  return suitCount;
}

function relicTimesStarXProgress(model, codec, db, minStar) {
  return readRoleRelics(model, codec, db).filter(r => r.star >= minStar).length;
}

function relicWearCountByQualityProgress(model, codec, db, minQuality) {
  const relics = new Map(readRoleRelics(model, codec, db).map(r => [r.uid, r]));
  let count = 0;
  for (const hero of model.heroInfo?.hero_list ?? []) {
    for (const rawUid of hero.relic ?? []) {
      const uid = String(rawUid ?? '0');
      if (uid === '0') continue;
      const relic = relics.get(uid);
      if (!relic) continue;
      if (Number(relicQualityOf(relic.tid) ?? 0) >= minQuality) count += 1;
    }
  }
  return count;
}

function magicCircleDataLvProgress(model, codec, circleTid) {
  const role = unpackModuleSlot(model, MAGIC_CIRCLE_MODULE, 'pb_magic_circle_role', codec, 0);
  const circle = (role?.magic_circle ?? []).find(c => Number(c.id ?? c.tid) === Number(circleTid));
  return Math.max(0, Number(circle?.level ?? 0));
}

function worldBossHistoryMaxDamageProgress(model, codec, db) {
  if (db) {
    try {
      const row = db.prepare('SELECT state_json FROM world_boss_state WHERE role_id=?').get(model.state.roleId);
      if (row) {
        const parsed = JSON.parse(row.state_json);
        const dmg = Number(parsed?.maxDamage ?? parsed?.historyMaxDamage ?? 0);
        if (Number.isFinite(dmg) && dmg >= 0) return dmg;
      }
    } catch {}
  }
  const person = unpackModuleSlot(model, WORLD_BOSS_MODULE, 'pb_world_boss_person', codec, 1)
    ?? unpackModuleSlot(model, WORLD_BOSS_MODULE, 'pb_world_boss_person', codec, 0);
  return Math.max(0, Number(person?.history_max_damage ?? person?.max_damage ?? 0));
}

function fameHallFinishDifficultProgress(model, codec, db) {
  let curDifficult = 0;
  let maxStage = 0;
  if (db) {
    try {
      const row = db.prepare('SELECT state_json FROM fame_hall_state WHERE role_id=?').get(model.state.roleId);
      if (row) {
        const parsed = JSON.parse(row.state_json);
        curDifficult = Number(parsed?.curDifficult ?? 0);
        maxStage = Number(parsed?.maxStage ?? 0);
      }
    } catch {}
  }
  if (curDifficult <= 0) {
    const role = unpackModuleSlot(model, FAME_HALL_MODULE, 'pb_fame_hall_role', codec, 0);
    curDifficult = Number(role?.cur_difficult ?? 0);
    maxStage = Number(role?.max_stage ?? 0);
  }
  if (curDifficult <= 0) return 0;
  const cfg = readFameHallTables().difficulties.get(curDifficult);
  const targetStage = Number(cfg?.max_stage ?? 0);
  if (targetStage > 0 && maxStage >= targetStage) return curDifficult;
  return Math.max(0, curDifficult - 1);
}

function petCountByQualityProgress(model, codec, minQuality) {
  const data = unpackModuleSlot(model, PET_MODULE, 'pb_pet_develop_data', codec, 0);
  return (data?.pets ?? []).filter(p => Number(p.quality ?? 0) >= minQuality).length;
}

function elvesCountByQualityProgress(model, codec, targetQuality) {
  const data = unpackModuleSlot(model, ELVES_MODULE, 'pb_elves_develop', codec, 0);
  return (data?.elves ?? []).filter(e => Number(e.quality ?? 0) === targetQuality).length;
}

export function currentTaskProgress(model, config, codec, tables, db = null, options = {}) {
  const taskType = Number(config.task_type);
  if (taskType === MAIN_LINEAR_TASK_PROGRESS) {
    const module = new Map(model.state.modules.value).get(MISSION_MODULE);
    if (!module || !Array.isArray(module.value)) throw new GameError(5, 'Mission login module is missing');
    const mission = codec.unpack('pb_mission', rawBinary(module.value[0]));
    return Number(mission.mission_id ?? 0);
  }
  const typeConfig = tables.TaskType.get(taskType);
  if (!typeConfig) throw new GameError(5, 'Linear task progress is not implemented');
  const progressType = Number(typeConfig.progress_type ?? 0);
  const progressFun = Number(typeConfig.progress_fun ?? 0);

  if (progressType === 2) return totalStatisticProgress(model, config, codec, tables);
  if (progressType === 3) return maxStatisticProgress(model, config, codec, tables);

  if (progressType === 0) {
    if (progressFun === 0) return 1;
    if (progressFun === GUILD_JOINED_PROGRESS) return guildJoinedProgress(model, codec);
    if (progressFun === MISSION_DEFEATED_BOSS_PROGRESS) {
      return missionDefeatedBossProgress(model, codec, config.task_param ?? typeConfig.progress_param ?? 0, false);
    }
    if (progressFun === ELITE_MISSION_DEFEATED_BOSS_PROGRESS) {
      return missionDefeatedBossProgress(model, codec, config.task_param ?? typeConfig.progress_param ?? 0, true);
    }
    throw new GameError(5, 'Linear task progress is not implemented');
  }

  if (progressType === 1) {
    if (progressFun === ROLE_LEVEL_PROGRESS) return Number(model.role?.level ?? 0);
    if (progressFun === ROLE_RANK_PROGRESS) {
      return Number(model.role?.figure_simple_info?.rank ?? model.role?.rank ?? 0);
    }
    if (progressFun === DESTINY_REAL_STAGE_PROGRESS) return destinyStageProgress(model, codec);
    if (progressFun === HERO_MAX_STAR_PROGRESS) return heroMaxProgress(model, config, 'star');
    if (progressFun === HERO_MAX_MASTERY_BREAK_PROGRESS) return heroMaxProgress(model, config, 'mastery_break');
    if (progressFun === PASSED_CHAPTER_PROGRESS) {
      const key = journeyKey(missionCursorRow(model, codec));
      return key == null ? 0 : passedChapterCount(readMissionTables().sections.values(), key);
    }
    if (progressFun === PEAK_TOWER_LAYER_PROGRESS) {
      return peakTowerLayerProgress(model, codec, db);
    }
    if (progressFun === ELITE_CHAPTER_PROGRESS) {
      if (!(tables.EliteMission instanceof Map)) throw new GameError(5, 'Elite mission configuration is unavailable');
      const key = journeyKey(eliteMissionCursorRow(model, codec, tables));
      return key == null ? 0 : passedChapterCount(tables.EliteMission.values(), key);
    }
    if (progressFun === ELITE_MISSION_ID_PROGRESS) {
      const module = new Map(model.state.modules.value).get(ELITE_MISSION_MODULE);
      if (!module) return 0;
      const bytes = rawBinary(module.value?.[0] ?? module);
      if (!bytes.length) return 0;
      const info = codec.unpack('pb_elite_mission', bytes);
      return Number(info.mission_id ?? 0);
    }
    if (progressFun === NORMAL_MAX_AWARD_CHAPTER_PROGRESS) {
      return normalMaxAwardChapterProgress(model, codec, db, options.commonTasks);
    }
    if (progressFun === EQUIP_REFINE_COUNT_PROGRESS) {
      const minRefine = Number(config.task_param || typeConfig.progress_param || 0);
      return readRoleEquips(model, codec).filter(e => Number(e.refine ?? 0) >= minRefine).length;
    }
    if (progressFun === EQUIP_STRENGTH_COUNT_PROGRESS) {
      const minLevel = Number(config.task_param || typeConfig.progress_param || 0);
      return readRoleEquips(model, codec).filter(e => Number(e.level ?? 0) >= minLevel).length;
    }
    if (progressFun === EQUIP_QUALITY_COUNT_PROGRESS) {
      const minQuality = Number(config.task_param || typeConfig.progress_param || 0);
      const equipTable = readEquipTables().Equip;
      return readRoleEquips(model, codec).filter(e => {
        const quality = Number(equipTable.get(Number(e.tid))?.quality ?? 0);
        return quality >= minQuality;
      }).length;
    }
    if (progressFun === EQUIP_INSCRIPTION_COUNT_PROGRESS) {
      const minInscription = Number(config.task_param || typeConfig.progress_param || 0);
      return readRoleEquips(model, codec).filter(e => Number(e.inscription ?? 0) >= minInscription).length;
    }
    if (progressFun === HERO_CELL_LEVEL_COUNT_PROGRESS) {
      const minLevel = Number(config.task_param || typeConfig.progress_param || 0);
      return heroCellCount(model, cell => Number(cell.level ?? 0) >= minLevel);
    }
    if (progressFun === HERO_CELL_BREAK_COUNT_PROGRESS) {
      const minBreak = Number(config.task_param || typeConfig.progress_param || 0);
      return heroCellCount(model, cell => Number(cell.break_level ?? 0) >= minBreak);
    }
    if (progressFun === HERO_QUALITY_COUNT_BY_TYPE_PARAM) {
      const minQuality = Number(typeConfig.progress_param || config.task_param || 0);
      return ownedHeroCount(model, tables, (hero, cfg) => Number(hero.quality ?? cfg?.quality ?? 0) >= minQuality);
    }
    if (progressFun === HERO_STAR_COUNT_BY_TYPE_PARAM) {
      const minStar = Number(typeConfig.progress_param || config.task_param || 0);
      return ownedHeroCount(model, tables, (hero, cfg) => Math.max(Number(hero.star ?? 0), Number(cfg?.star ?? 0)) >= minStar);
    }
    if (progressFun === CAMPSITE_UNLOCK_CELL_COUNT_PROGRESS) {
      return campsiteUnlockCellCountProgress(model, codec);
    }
    if (progressFun === ARTIFACT_STAR_COUNT_PROGRESS) {
      const minStar = Number(typeConfig.progress_param || config.task_param || 0);
      return artifactStarCountProgress(model, codec, minStar);
    }
    if (progressFun === HERO_FAVOR_TOTAL_LEVEL_PROGRESS) {
      return heroFavorLevels(model, codec).reduce((sum, lv) => sum + lv, 0);
    }
    if (progressFun === HERO_FAVOR_LEVEL_COUNT_PROGRESS) {
      const minLv = Number(config.task_param || typeConfig.progress_param || 0);
      return heroFavorLevels(model, codec).filter(lv => lv >= minLv).length;
    }
    if (progressFun === FRIEND_COUNT_PROGRESS) {
      return friendCountProgress(model, db);
    }
    if (progressFun === MARTIAL_CLUB_PASS_BOSS_PROGRESS) {
      return martialClubPassBossProgress(model, codec, 'pass_boss');
    }
    if (progressFun === MARTIAL_CLUB_PASS_TEAM_BOSS_PROGRESS) {
      return martialClubPassBossProgress(model, codec, 'pass_team_boss');
    }
    if (progressFun === RELIC_WEAR_COUNT_PROGRESS) {
      let count = 0;
      for (const hero of model.heroInfo?.hero_list ?? []) {
        for (const uid of hero.relic ?? []) {
          if (Number(uid) > 0) count += 1;
        }
      }
      return count;
    }
    if (progressFun === SWAP_ARENA_HISTORY_MAX_RANK_PROGRESS) {
      return swapArenaHistoryMaxRankProgress(model, codec, db);
    }
    if (progressFun === ARENA_CONTEST_SIGN_UP_TIMES_PROGRESS) {
      return arenaContestSignUpTimesProgress(model, codec, db);
    }
    if (progressFun === HUNTER_ARENA_MAX_RANK_PROGRESS) {
      return hunterArenaMaxRankProgress(model, codec, db);
    }
    if (progressFun === SOUL_TRIAL_PASSED_FIGHT_NUM_PROGRESS) {
      return soulTrialPassedFightNumProgress(model, codec);
    }
    if (progressFun === GROWTH_ROAD_PROGRESS_VALUE_PROGRESS) {
      const version = Number(config.task_param || typeConfig.progress_param || 1);
      return growthRoadProgressValue(model, codec, db, version);
    }
    if (progressFun === HERO_BLAZON_ALL_CHART_VALUE_PROGRESS) {
      return heroBlazonAllChartValueProgress(model, codec);
    }
    if (progressFun === FANTASY_EQUIP_WEAR_ORANGE_COUNT_PROGRESS) {
      return fantasyEquipWearOrangeCountProgress(model, codec);
    }
    if (progressFun === TOURNAMENT_MY_STAGE_PROGRESS) {
      return tournamentMyStageProgress(model, codec, db);
    }
    if (progressFun === RELIC_SUIT_COUNT_BY_QUALITY_PROGRESS) {
      const minQuality = Number(config.task_param || typeConfig.progress_param || 0);
      return relicSuitCountByQualityProgress(model, codec, db, minQuality);
    }
    if (progressFun === RELIC_TIMES_STAR_X_PROGRESS) {
      const minStar = Number(config.task_param || typeConfig.progress_param || 0);
      return relicTimesStarXProgress(model, codec, db, minStar);
    }
    if (progressFun === MAGIC_CIRCLE_DATA_LV_PROGRESS) {
      const circleTid = Number(config.task_param || typeConfig.progress_param || 1);
      return magicCircleDataLvProgress(model, codec, circleTid);
    }
    if (progressFun === FANTASY_EQUIP_REACH_STAR_COUNT_PROGRESS) {
      const minStar = Number(config.task_param || typeConfig.progress_param || 0);
      return fantasyEquipReachStarCountProgress(model, codec, minStar);
    }
    if (progressFun === WORLD_BOSS_HISTORY_MAX_DAMAGE_PROGRESS) {
      return worldBossHistoryMaxDamageProgress(model, codec, db);
    }
    if (progressFun === FAME_HALL_FINISH_DIFFICULT_PROGRESS) {
      return fameHallFinishDifficultProgress(model, codec, db);
    }
    if (progressFun === PET_COUNT_BY_QUALITY_PROGRESS) {
      const minQuality = Number(config.task_param || typeConfig.progress_param || 0);
      return petCountByQualityProgress(model, codec, minQuality);
    }
    if (progressFun === MAGIC_CIRCLE_POINT_PROGRESS) {
      return Number(model.resources?.get?.(MAGIC_CIRCLE_POINT_ITEM_TID)?.num ?? 0);
    }
    if (progressFun === RELIC_WEAR_COUNT_BY_QUALITY_PROGRESS) {
      const minQuality = Number(config.task_param || typeConfig.progress_param || 0);
      return relicWearCountByQualityProgress(model, codec, db, minQuality);
    }
    if (progressFun === ELVES_COUNT_BY_QUALITY_PROGRESS) {
      const targetQuality = Number(config.task_param || typeConfig.progress_param || 0);
      return elvesCountByQualityProgress(model, codec, targetQuality);
    }
  }
  throw new GameError(5, 'Linear task progress is not implemented');
}

// MissionMgr numbers journey nodes as chapter*100 + index; the common-task group 1201
// targets use the same numbering (for example 106 is "chapter 1, section 6"), so the
// current mission cursor converts to a comparable key.
export function journeyKey(row) {
  const chapter = Number(row?.belong_chapter);
  const index = Number(row?.index);
  if (!Number.isSafeInteger(chapter) || !Number.isSafeInteger(index)) return null;
  return chapter * 100 + index;
}

export function missionCursorRow(model, codec) {
  const module = new Map(model.state.modules.value).get(MISSION_MODULE);
  if (!module || !Array.isArray(module.value) || !module.value[0]) throw new GameError(5, 'Mission login module is missing');
  let mission;
  try {
    mission = codec.unpack('pb_mission', rawBinary(module.value[0]));
  } catch {
    throw new GameError(5, 'Mission login module is invalid');
  }
  const missionId = Number(mission.mission_id ?? 0);
  if (!Number.isSafeInteger(missionId) || missionId < 0) throw new GameError(5, 'Mission login module is invalid');
  if (missionId === 0) return null;
  const row = readMissionTables().sections.get(missionId);
  if (!row) throw new GameError(5, 'Mission login module is invalid');
  return row;
}

function eliteMissionCursorRow(model, codec, tables) {
  const module = new Map(model.state.modules.value).get(ELITE_MISSION_MODULE);
  if (!module) throw new GameError(5, 'Elite mission login module is missing');
  const bytes = rawBinary(module.value?.[0] ?? module);
  if (!bytes.length) return null;
  let info;
  try {
    info = codec.unpack('pb_elite_mission', bytes);
  } catch {
    throw new GameError(5, 'Elite mission login module is invalid');
  }
  const missionId = Number(info.mission_id ?? 0);
  if (!Number.isSafeInteger(missionId) || missionId < 0) throw new GameError(5, 'Elite mission login module is invalid');
  if (missionId === 0) return null;
  const row = tables.EliteMission?.get(missionId);
  if (!row) throw new GameError(5, 'Elite mission login module is invalid');
  return row;
}

// pb_mission.mission_id and pb_elite_mission.mission_id store the last cleared
// section (inclusive), so a chapter counts as passed once its final section is
// at or behind the cleared cursor.
export function passedChapterCount(rows, cursorKey) {
  const maxByChapter = new Map();
  for (const row of rows) {
    const key = journeyKey(row);
    if (key == null) continue;
    const chapter = Number(row.belong_chapter);
    const current = maxByChapter.get(chapter);
    if (current === undefined || key > current) maxByChapter.set(chapter, key);
  }
  let passed = 0;
  for (const max of maxByChapter.values()) if (max <= cursorKey) passed += 1;
  return passed;
}

function peakTowerLayerProgress(model, codec, db = null) {
  let layer = 0;
  const module = new Map(model.state.modules.value).get(PEAK_TOWER_MODULE);
  if (module) {
    const bytes = rawBinary(module.value?.[0] ?? module);
    if (bytes.length) {
      let data;
      try {
        data = codec.unpack('pb_peak_tower_data', bytes);
      } catch {
        throw new GameError(5, 'Peak tower login module is invalid');
      }
      const modLayer = Number(data.layer ?? 0);
      if (!Number.isSafeInteger(modLayer) || modLayer < 0) {
        throw new GameError(5, 'Peak tower login module is invalid');
      }
      layer = Math.max(layer, modLayer);
    }
  }
  if (db) {
    try {
      const row = db.prepare('SELECT layer FROM peak_tower_state WHERE role_id = ?').get(model.state.roleId);
      if (row) {
        const dbLayer = Number(row.layer ?? 0);
        if (Number.isSafeInteger(dbLayer) && dbLayer > layer) layer = dbLayer;
      }
    } catch {}
  }
  return layer;
}

function commonTaskProgress(model, config, codec, tables, db = null) {
  const typeConfig = tables.TaskType.get(Number(config.type));
  if (!typeConfig) throw new GameError(5, 'Common task progress is not configured');
  if (Number(typeConfig.progress_type) !== 1) throw new GameError(5, 'Common task progress is not implemented');
  const progressFun = Number(typeConfig.progress_fun);
  if (progressFun === PASSED_SECTION_PROGRESS) {
    const row = missionCursorRow(model, codec);
    const key = journeyKey(row);
    // pb_mission.mission_id records the last cleared section, so its own key is already passed.
    return key == null ? 0 : key;
  }
  if (progressFun === PASSED_CHAPTER_PROGRESS) {
    const key = journeyKey(missionCursorRow(model, codec));
    if (key == null) return 0;
    return passedChapterCount(readMissionTables().sections.values(), key);
  }
  if (progressFun === PEAK_TOWER_LAYER_PROGRESS) {
    return peakTowerLayerProgress(model, codec, db);
  }
  if (progressFun === ELITE_CHAPTER_PROGRESS) {
    if (!(tables.EliteMission instanceof Map)) throw new GameError(5, 'Elite mission configuration is unavailable');
    const key = journeyKey(eliteMissionCursorRow(model, codec, tables));
    if (key == null) return 0;
    return passedChapterCount(tables.EliteMission.values(), key);
  }
  throw new GameError(5, 'Common task progress is not implemented');
}

// Common-task rows recovered from TaskTable.CommonTask.<type> carry no award columns:
// every row of the four shipped groups has award/award_n = nil. Keep the same
// tid+count shape used by linear tasks so a group that later gains reward data
// grants it, and let the claim itself stay authoritative through receive_list.
function commonTaskAwards(row) {
  const awards = Array.isArray(row.award) ? row.award : [];
  const counts = Array.isArray(row.award_n) ? row.award_n : [];
  const pairs = awards.map((entry, index) => {
    if (Array.isArray(entry)) {
      if (entry.length !== 2) throw new GameError(5, 'Common task reward configuration is invalid');
      return [Number(entry[0]), Number(entry[1])];
    }
    return [Number(entry), Number(counts[index] ?? 1)];
  });
  for (const [tid, count] of pairs) {
    if (!Number.isSafeInteger(tid) || tid <= 0 || !Number.isSafeInteger(count) || count <= 0) {
      throw new GameError(5, 'Common task reward configuration is invalid');
    }
  }
  return pairs;
}

// The codec decodes protobuf bytes fields as base64 strings, while module payloads hold
// serialized ETF binaries. Accept both so a slot written by login and a slot rewritten by
// this service stay byte-identical.
function binaryField(value) {
  if (value == null) return Buffer.alloc(0);
  if (Buffer.isBuffer(value)) return Buffer.from(value);
  if (typeof value === 'string') return Buffer.from(value, 'base64');
  if (value?.value?.data) return Buffer.from(value.value.data);
  throw new GameError(5, 'Common task login data is invalid');
}

function configuredAwards(config) {
  const awards = Array.isArray(config.award) ? config.award : [];
  return awards.map(pair => {
    if (!Array.isArray(pair) || pair.length !== 2) throw new GameError(5, 'Linear task reward configuration is invalid');
    return [Number(pair[0]), Number(pair[1])];
  });
}

function linearTaskOrder(config) {
  const order = Number(config?.sortOrder);
  if (!Number.isSafeInteger(order)) throw new GameError(5, 'Linear task order is invalid');
  return order;
}

function sameBytes(left, right) {
  return left.length === right.length && left.equals(right);
}

export function createTaskService({ store, codec, tables, commonTasks = readCommonTaskTables(), now = Date.now, logger = () => {} }) {
  const log = event => { try { logger(event); } catch {} };
  const commonSlotCount = commonTasks.groups.size;

  function readTaskModule(model) {
    const module = new Map(model.state.modules.value).get(TASK_MODULE);
    if (!module || !Array.isArray(module.value)) throw new GameError(5, 'Task login module is missing');
    return module;
  }

  function readLinearTaskData(module, slot) {
    const payload = module.value[slot];
    if (payload == null) return { task_list: [] };
    const bytes = rawBinary(payload);
    if (!bytes.length) return { task_list: [] };
    try {
      const data = codec.unpack('pb_linear_task_data', bytes);
      data.task_list ??= [];
      return data;
    } catch {
      throw new GameError(5, 'Linear task login data is invalid');
    }
  }

  function writeTaskModule(model, module) {
    const modules = new Map(model.state.modules.value);
    modules.set(TASK_MODULE, module);
    model.state.modules.value = [...modules];
  }

  function linearTaskEntry(taskData, type) {
    return (taskData.task_list ?? []).find(row => Number(row.type) === Number(type)) ?? null;
  }

  function setLinearTaskEntry(taskData, config) {
    const task = { type: Number(config.type), receive_tid: Number(config.tid), snapshot_val: 0 };
    const existing = linearTaskEntry(taskData, config.type);
    if (existing) Object.assign(existing, task);
    else taskData.task_list.push(task);
    return task;
  }

  function linearClaimResult(config, task, changes = [], replayed = false) {
    const res_change = { changes, is_overflow: false };
    const value = { task, res_change };
    if (replayed) value.replayed = true;
    return { value, data: codec.pack('pb_linear_task_receive_back', { task, res_change }) };
  }

  function loginPayloads(module) {
    const readSlot = slot => {
      const payload = module.value[slot];
      return payload == null ? Buffer.alloc(0) : rawBinary(payload);
    };
    let linearBytes = readSlot(commonSlotCount);
    if (linearBytes.length) {
      try {
        const parsed = codec.unpack('pb_linear_task_data', linearBytes);
        if (Array.isArray(parsed.task_list) && parsed.task_list.length && Number(parsed.data_version ?? 0) < 1) {
          parsed.data_version = 1;
          linearBytes = codec.pack('pb_linear_task_data', parsed);
        }
      } catch {}
    }
    const payloads = [linearBytes];
    for (let slot = 0; slot < commonSlotCount; slot++) payloads.push(readSlot(slot));
    return payloads;
  }

  function ensureLoginState() {
    return store.transaction((model, db) => {
      const roleId = model.state.roleId;
      const module = readTaskModule(model);
      const values = Array.isArray(module.value) ? [...module.value] : [];
      const commonClaims = db.prepare(
        'SELECT claim_key FROM reward_claims WHERE role_id=? AND claim_type=? ORDER BY CAST(claim_key AS INTEGER)'
      ).all(roleId, COMMON_TASK_CLAIM);
      const commonClaimIds = new Set(commonClaims.map(row => Number(row.claim_key)));
      const repairedCommonSlots = [];

      // Rebuild the four stored CommonTaskMgr slots from their durable claim ledger.
      // This removes the legacy pb_linear_task_data accidentally stored in slot 0
      // after 9010 moved to the fifth slot and also repairs any missing bit.
      for (const [type, rows] of commonTasks.groups) {
        const slot = commonTasks.slots.get(type);
        if (!Number.isSafeInteger(slot) || slot < 0) throw new GameError(5, 'Common task group slot is not configured');
        let receiveList = Buffer.alloc(0);
        for (const taskId of commonClaimIds) {
          if (!rows.has(taskId)) continue;
          receiveList = setBit(receiveList, taskId % COMMON_TASK_BASE_NUMBER);
        }
        const payload = serializedBinary(codec.pack('pb_common_task', { receive_list: receiveList }));
        const current = values[slot] == null ? Buffer.alloc(0) : rawBinary(values[slot]);
        if (!sameBytes(current, rawBinary(payload))) {
          while (values.length <= slot) values.push(serializedBinary(Buffer.alloc(0)));
          values[slot] = payload;
          repairedCommonSlots.push(type);
        }
      }

      const linearSlot = commonSlotCount;
      const linearData = values[linearSlot] == null
        ? { task_list: [] }
        : (() => {
            const bytes = rawBinary(values[linearSlot]);
            if (!bytes.length) return { task_list: [] };
            try {
              const data = codec.unpack('pb_linear_task_data', bytes);
              data.task_list ??= [];
              return data;
            } catch {
              throw new GameError(5, 'Linear task login data is invalid');
            }
          })();
      const claimed = db.prepare(
        'SELECT claim_key FROM reward_claims WHERE role_id=? AND claim_type=? ORDER BY CAST(claim_key AS INTEGER)'
      ).all(roleId, LINEAR_TASK_CLAIM)
        .map(row => tables.LinearTask.get(Number(row.claim_key)))
        .filter(Boolean);
      let highestClaimed = null;
      for (const config of claimed) {
        if (!highestClaimed || linearTaskOrder(config) > linearTaskOrder(highestClaimed)) highestClaimed = config;
      }

      const current = linearTaskEntry(linearData, 1);
      let currentConfig = current ? tables.LinearTask.get(Number(current.receive_tid)) : null;
      let linearRepaired = false;
      if (current && !currentConfig) throw new GameError(5, 'Linear task login order is invalid');
      if (highestClaimed && (!currentConfig || linearTaskOrder(currentConfig) < linearTaskOrder(highestClaimed))) {
        currentConfig = highestClaimed;
        setLinearTaskEntry(linearData, currentConfig);
        linearRepaired = true;
      }
      if (linearRepaired) {
        linearData.data_version = Math.max(1, Number(linearData.data_version ?? 0));
        while (values.length <= linearSlot) values.push(serializedBinary(Buffer.alloc(0)));
        values[linearSlot] = serializedBinary(codec.pack('pb_linear_task_data', linearData));
      }

      if (repairedCommonSlots.length || linearRepaired) {
        module.value = values;
        writeTaskModule(model, module);
      }
      return {
        changed: repairedCommonSlots.length > 0 || linearRepaired,
        repairedCommonSlots,
        linearReceiveTid: Number(currentConfig?.tid ?? current?.receive_tid ?? 0),
        linearRepaired
      };
    });
  }

  function commonTaskEntry(taskId) {
    for (const [type, rows] of commonTasks.groups) {
      const row = rows.get(taskId);
      if (row) return { type, row };
    }
    return null;
  }

  function readCommonTaskSlot(model, slot) {
    const module = new Map(model.state.modules.value).get(TASK_MODULE);
    if (!module || !Array.isArray(module.value)) throw new GameError(5, 'Common task login data is missing');
    const payload = module.value[slot];
    if (payload == null) return { receive_list: Buffer.alloc(0) };
    try {
      return codec.unpack('pb_common_task', rawBinary(payload));
    } catch {
      throw new GameError(5, 'Common task login data is invalid');
    }
  }

  function claimCommonTask(input) {
    const requested = Array.isArray(input) ? input : [input];
    if (!requested.length) throw new GameError(1, 'Invalid common task id');
    const ids = requested.map(Number);
    for (const id of ids) if (!Number.isSafeInteger(id) || id <= 0) throw new GameError(1, 'Invalid common task id');

    const entries = ids.map(id => {
      const entry = commonTaskEntry(id);
      if (!entry) throw new GameError(1, 'Invalid common task id');
      return entry;
    });
    const type = entries[0].type;
    if (entries.some(entry => entry.type !== type)) throw new GameError(1, 'Common task ids must belong to one group');
    const slot = commonTasks.slots.get(type);
    if (!Number.isSafeInteger(slot) || slot < 0) throw new GameError(5, 'Common task group slot is not configured');

    return store.transaction((model, db) => {
      const taskData = readCommonTaskSlot(model, slot);
      let receiveList = binaryField(taskData.receive_list);
      const changes = [];
      for (const { row } of entries) {
        const tid = row.tid;
        const bit = tid % COMMON_TASK_BASE_NUMBER;
        if (hasBit(receiveList, bit)) throw new GameError(310, 'Common task reward already claimed');
        if (db.prepare('SELECT 1 FROM reward_claims WHERE role_id=? AND claim_type=? AND claim_key=?').get(model.state.roleId, 'common_task', String(tid))) {
          throw new GameError(310, 'Common task reward already claimed');
        }
        const progress = commonTaskProgress(model, row, codec, tables, db);
        if (progress < row.target_count) throw new GameError(5, 'Common task is not complete');
        receiveList = setBit(receiveList, bit);
        db.prepare('INSERT INTO reward_claims VALUES (?,?,?,?)').run(model.state.roleId, 'common_task', String(tid), new Date(now()).toISOString());
        const awards = commonTaskAwards(row);
        if (awards.length) changes.push(...grantResources(model, awards, tables, { codec }).changes);
      }

      const modules = new Map(model.state.modules.value);
      const module = modules.get(TASK_MODULE);
      const values = Array.isArray(module.value) ? [...module.value] : [];
      while (values.length <= slot) values.push(serializedBinary(codec.pack('pb_common_task', { receive_list: Buffer.alloc(0) })));
      const encodedList = receiveList.toString('base64');
      values[slot] = serializedBinary(codec.pack('pb_common_task', { receive_list: encodedList }));
      module.value = values;
      modules.set(TASK_MODULE, module);
      model.state.modules.value = [...modules];

      const value = { common_task: { receive_list: encodedList }, res_change: { changes, is_overflow: false } };
      return { value, data: codec.pack('common_receive_back', { common_task: value.common_task, res: value.res_change }) };
    });
  }

  function claimLinearTask(taskId) {
    const id = Number(taskId), config = tables.LinearTask.get(id);
    if (!Number.isSafeInteger(id) || !config) throw new GameError(1, 'Invalid linear task id');
    // Keep the existing SQLite layout. On the wire CommonTaskMgr.LoginParse
    // removes the first block and passes it to MainLinearTaskMgr.LoginParse.
    const moduleIndex = taskGroupIndex(config, commonSlotCount);
    const awards = configuredAwards(config);
    if (awards.some(([tid, count]) => !Number.isSafeInteger(tid) || !Number.isSafeInteger(count) || count <= 0)) throw new GameError(5, 'Linear task reward configuration is invalid');

    return store.transaction((model, db) => {
      const module = readTaskModule(model);
      const taskData = readLinearTaskData(module, moduleIndex);
      const existing = linearTaskEntry(taskData, config.type);
      const existingConfig = existing ? tables.LinearTask.get(Number(existing.receive_tid)) : null;
      if (existing && !existingConfig) throw new GameError(5, 'Linear task login order is invalid');
      const requestedOrder = linearTaskOrder(config);
      const existingOrder = existingConfig ? linearTaskOrder(existingConfig) : -Infinity;
      const persistedClaim = db.prepare(
        'SELECT 1 FROM reward_claims WHERE role_id=? AND claim_type=? AND claim_key=?'
      ).get(model.state.roleId, LINEAR_TASK_CLAIM, String(id));

      // A repeated click is an acknowledgement, not an error. Older releases
      // could leave the client below its server high-water mark and the client
      // maps code 310 to "not unlocked". Keep the claim atomic and idempotent:
      // repair the login slot, return the highest known received task and never
      // issue the configured reward twice.
      if (persistedClaim || existingOrder >= requestedOrder) {
        const canonical = existingOrder > requestedOrder ? existingConfig : config;
        const task = setLinearTaskEntry(taskData, canonical);
        if (!persistedClaim) {
          db.prepare('INSERT INTO reward_claims VALUES (?,?,?,?)').run(
            model.state.roleId, LINEAR_TASK_CLAIM, String(id), new Date(now()).toISOString()
          );
        }
        taskData.data_version = Math.max(1, Number(taskData.data_version ?? 0));
        while (module.value.length <= moduleIndex) module.value.push(serializedBinary(Buffer.alloc(0)));
        module.value[moduleIndex] = serializedBinary(codec.pack('pb_linear_task_data', taskData));
        writeTaskModule(model, module);
        log({ event: 'linear_task_replay_acknowledged', taskId: id, receiveTid: Number(canonical.tid) });
        return linearClaimResult(canonical, task, [], true);
      }

      const progress = currentTaskProgress(model, config, codec, tables, db, { commonTasks });
      if (progress < Number(config.target_count)) throw new GameError(5, 'Linear task is not complete');

      // snapshot_val belongs to the task that is currently active and needs
      // activation. A claimed task must not leave its progress as a baseline:
      // LinearTask groups share one taskMap entry, so a mission-id baseline
      // would otherwise be subtracted from unrelated statistic counters (for
      // example stamina consumption) and produce negative UI progress.
      const task = setLinearTaskEntry(taskData, config);

      db.prepare('INSERT INTO reward_claims VALUES (?,?,?,?)').run(model.state.roleId, LINEAR_TASK_CLAIM, String(id), new Date(now()).toISOString());
      const reward = grantResources(model, awards, tables);
      const res = { changes: reward.changes, is_overflow: false };
      taskData.data_version = Math.max(1, Number(taskData.data_version ?? 0));
      while (module.value.length <= moduleIndex) module.value.push(serializedBinary(Buffer.alloc(0)));
      module.value[moduleIndex] = serializedBinary(codec.pack('pb_linear_task_data', taskData));
      writeTaskModule(model, module);
      return linearClaimResult(config, task, reward.changes);
    });
  }

  return {
    moduleId: TASK_MODULE,
    supports: type => type === 9010 || type === 9005,
    ensureLoginState,
    loginPayloads,
    execute(type, input) {
      if (type === 9010) {
        const result = claimLinearTask(input);
        log({ event: 'linear_task_claimed', taskId: Number(input), changes: result.value.res_change.changes.length });
        return result;
      }
      if (type === 9005) {
        const result = claimCommonTask(input);
        const ids = Array.isArray(input) ? input.map(Number) : [Number(input)];
        log({ event: 'common_task_claimed', types: ids, changes: result.value.res_change.changes.length });
        return result;
      }
      throw new GameError(5, 'Task command is not implemented');
    }
  };
}
