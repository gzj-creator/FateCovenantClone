import { GameError } from './hero-progression.mjs';
import { grantResources } from './resources.mjs';
import { rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readArtifactTables } from '../config/artifact-tables.mjs';
import { isRetiredHero } from '../config/retired-heroes.mjs';
import {
  fameHallFirstStage,
  fameHallNextStage,
  readFameHallTables
} from '../config/fame-hall-tables.mjs';
import { rawBitBlock, setBit } from './bit-block.mjs';

// FameHallCmd.lua: 91101-91104 are EncodePB requests, 91105-91111 are EncodeErl.
const CMD_ENTER = 91101;
const CMD_CHOOSE_DROP = 91102;
const CMD_STAGE_AWARD = 91103;
const CMD_EDIT_ARTIFACT = 91104;
const CMD_RESET = 91105;
const CMD_SKIP_CHOOSE = 91106;
const CMD_TERMINATE = 91107;
const CMD_SWEEP = 91108;
const CMD_DATA = 91109;
const CMD_CLIENT_SHOW = 91110;
const CMD_REISSUE = 91111;
const SUPPORTED = [CMD_ENTER, CMD_CHOOSE_DROP, CMD_STAGE_AWARD, CMD_EDIT_ARTIFACT, CMD_RESET,
  CMD_SKIP_CHOOSE, CMD_TERMINATE, CMD_SWEEP, CMD_DATA, CMD_CLIENT_SHOW, CMD_REISSUE];

const CODE_INVALID = 1;
const CODE_STATE = 5;
const ARTIFACT_MODULE_ID = 50;
const FAME_HALL_MODULE_ID = 161;
const MAX_HERO_STAR = 10;
const MAX_ARTIFACT_STAR = 10;
const MAX_FANTASY_STAR = 5;

function fail(code, message) { throw new GameError(code, message); }

function integer(value, label, minimum = 0) {
  const number = Number(Array.isArray(value) ? value[0] : value);
  if (!Number.isSafeInteger(number) || number < minimum) fail(CODE_INVALID, 'Invalid fame hall ' + label);
  return number;
}

function integerList(value) {
  if (Array.isArray(value)) {
    return value.map(Number).filter(n => Number.isSafeInteger(n) && n > 0);
  }
  const single = Number(value);
  return Number.isSafeInteger(single) && single > 0 ? [single] : [];
}

function pairs(rows, label = 'Fame hall reward') {
  if (!Array.isArray(rows)) return [];
  return rows.map(pair => {
    if (!Array.isArray(pair) || pair.length !== 2) fail(CODE_STATE, label + ' configuration is invalid');
    const tid = Number(pair[0]), count = Number(pair[1]);
    if (!Number.isSafeInteger(tid) || tid <= 0 || !Number.isSafeInteger(count) || count <= 0) fail(CODE_STATE, label + ' configuration is invalid');
    return [tid, count];
  });
}

function emptyState() {
  return {
    heroes: [],
    artifacts: [],
    badges: [],
    fantasyEquips: [],
    stage: 0,
    maxStage: 0,
    dropStage: 0,
    curDifficult: 0,
    enemyRoleId: 0,
    enemyTeamFormat: 0,
    resetTimes: 0,
    lastSweepTime: 0,
    clientShow: false,
    active: false,
    pendingDrop: null,
    teamArtifacts: {}
  };
}

function ensureTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS fame_hall_state (
      role_id INTEGER NOT NULL PRIMARY KEY,
      state_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reward_claims (
      role_id INTEGER NOT NULL,
      claim_type TEXT NOT NULL,
      claim_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY(role_id,claim_type,claim_key)
    );
  `);
}

function readState(db, roleId) {
  const row = db.prepare('SELECT state_json FROM fame_hall_state WHERE role_id=?').get(roleId);
  if (!row) return emptyState();
  const parsed = JSON.parse(row.state_json);
  if (!parsed || typeof parsed !== 'object') fail(CODE_STATE, 'Fame hall state is corrupt');
  return { ...emptyState(), ...parsed };
}

function writeState(db, roleId, state, nowMs) {
  db.prepare(`INSERT INTO fame_hall_state(role_id,state_json,updated_at) VALUES(?,?,?)
    ON CONFLICT(role_id) DO UPDATE SET state_json=excluded.state_json,updated_at=excluded.updated_at`)
    .run(roleId, JSON.stringify(state), new Date(nowMs).toISOString());
}

function deterministicHash(seedText) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seedText.length; i++) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function pickDistinct(pool, count, seedText) {
  const unique = [...new Set(pool.map(Number).filter(n => Number.isSafeInteger(n) && n > 0))];
  if (unique.length <= count) return unique;
  const chosen = [];
  const remaining = [...unique];
  let state = deterministicHash(seedText) || 1;
  while (chosen.length < count && remaining.length > 0) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const index = state % remaining.length;
    chosen.push(remaining.splice(index, 1)[0]);
  }
  return chosen;
}

function passAwardBitmap(db, roleId) {
  const rows = db.prepare("SELECT claim_key FROM reward_claims WHERE role_id=? AND claim_type='fame_hall_stage'").all(roleId);
  if (!rows.length) return Buffer.alloc(0);
  let bits = Buffer.alloc(0);
  for (const row of rows) {
    const tid = Number(row.claim_key);
    if (Number.isSafeInteger(tid) && tid > 0) {
      bits = setBit(bits, tid);
    }
  }
  return rawBitBlock(bits);
}

export function createFameHallService({
  store,
  codec,
  tables = readFameHallTables(),
  gameTables = null,
  heroTables = null,
  artifactTables = null,
  artifact = null,
  now = Date.now,
  serverOpenedAt = 0,
  logger = () => {}
}) {
  const log = event => { try { logger(event); } catch {} };
  store.inspect(ensureTables);
  const resourceTables = () => gameTables ?? readGameTables();
  const heroesCatalog = () => heroTables ?? readHeroTables();
  const artifactsCatalog = () => artifactTables ?? readArtifactTables();
  const constant = tables.constants.get(1) ?? [...tables.constants.values()][0];
  if (!constant) throw new Error('FameHall Const table is empty');

  function dayIndex(nowMs = now()) {
    const opened = Number(serverOpenedAt) > 0 ? Number(serverOpenedAt) * 1000 : 0;
    return Math.max(1, Math.floor((nowMs - opened) / 86400000) + 1);
  }

  function pickEnemyRoleId(db, selfRoleId, difficult, stage) {
    let rows = [];
    try {
      rows = db.prepare('SELECT role_id FROM roles ORDER BY role_id').all();
    } catch {}
    const selfId = Number(selfRoleId);
    const others = rows
      .map(r => Number(r.role_id))
      .filter(id => Number.isSafeInteger(id) && id > 0 && id !== selfId);
    if (others.length > 0) {
      const idx = deterministicHash(`fame_enemy:${selfId}:${difficult}:${stage}`) % others.length;
      return others[idx];
    }
    return Number.isSafeInteger(selfId) && selfId > 0 ? selfId : 1;
  }

  function pickEnemyTeamFormat(difficult, stage) {
    const cfg = tables.difficulties.get(Number(difficult));
    const formats = Array.isArray(cfg?.enemy_team_format) && cfg.enemy_team_format.length
      ? cfg.enemy_team_format.map(Number).filter(n => Number.isSafeInteger(n) && n > 0)
      : [1];
    const index = Math.abs(Number(stage) - 1) % formats.length;
    return formats[index] ?? 1;
  }

  function makeHeroEntry(model, tid, starOverride = null) {
    const hTables = heroesCatalog();
    const heroCfg = hTables.Hero.get(Number(tid));
    const owned = (model.heroInfo?.hero_list ?? []).find(h => Number(h?.tid) === Number(tid));
    const initStar = starOverride ?? Math.max(0, Number(constant.init_star ?? 0));
    return {
      tid: Number(tid),
      star: initStar,
      quality: Number(owned?.quality ?? heroCfg?.quality ?? 50),
      fetter_tid: Number(owned?.fetter_tid ?? 0),
      mutant: Number(owned?.mutant ?? 0),
      skin_tid: Number(owned?.skin_tid ?? 0)
    };
  }

  function resolveInitialHeroes(model, requestedIds, difficult) {
    const cfg = tables.difficulties.get(Number(difficult));
    const targetCount = Math.max(1, Number(cfg?.init_hero_count ?? 6));
    const hTables = heroesCatalog();
    const validHeroTid = tid => Number.isSafeInteger(tid) && tid > 0 && !isRetiredHero(tid) && hTables.Hero.has(tid);

    const ordered = [];
    const seen = new Set();
    const add = tid => {
      const id = Number(tid);
      if (ordered.length >= targetCount || seen.has(id) || !validHeroTid(id)) return;
      seen.add(id);
      ordered.push(id);
    };

    // 1. Player's explicit selection from 91101 pb_fame_hall_enter_difficult.hero_id
    for (const tid of requestedIds) add(tid);

    // 2. Fallback to player's main lineup heroes (playLineups type 1)
    if (ordered.length < targetCount) {
      const mainLineup = (model.playLineups ?? []).find(l => Number(l?.type) === 1) ?? (model.playLineups ?? [])[0];
      const uidToTid = new Map((model.heroInfo?.hero_list ?? []).map(h => [String(h?.uid), Number(h?.tid)]));
      const fighters = mainLineup?.team_list?.[0]?.fighter_list
        ?? mainLineup?.cur_pre_lineup?.[0]?.fighter_list
        ?? [];
      for (const fighter of fighters) {
        const rawId = fighter?.hero_tid ?? fighter?.hero_id ?? fighter?.hero_uid;
        const tid = uidToTid.get(String(rawId ?? '')) || Number(rawId ?? 0);
        if (tid) add(tid);
      }
    }

    // 3. Fallback to any owned heroes
    if (ordered.length < targetCount) {
      for (const hero of (model.heroInfo?.hero_list ?? [])) {
        add(Number(hero?.tid));
      }
    }

    // 4. Fallback to FameHallTable.Hero pool
    if (ordered.length < targetCount) {
      for (const tid of tables.heroes.keys()) {
        add(Number(tid));
      }
    }

    return ordered.map(tid => makeHeroEntry(model, tid));
  }

  function buildDropForStage(model, state, stage) {
    const fightRow = tables.fights.get(Number(stage));
    const dropTypeId = Number(fightRow?.drop ?? 0);
    if (!dropTypeId) return null;
    const dropTypeCfg = tables.dropTypes.get(dropTypeId);
    const count = Math.max(1, Number(dropTypeCfg?.num ?? 3));
    const seed = `fame_drop:${model.state.roleId}:${state.curDifficult}:${stage}:${state.dropStage}`;

    let pool = [];
    if (dropTypeId === 2) {
      // Hero drop: offer current heroes (star up) + FameHallTable.Hero pool
      const upgradable = (state.heroes ?? [])
        .filter(h => Number(h.star ?? 0) < MAX_HERO_STAR)
        .map(h => Number(h.tid));
      const catalog = [...tables.heroes.keys()].map(Number).filter(tid => !isRetiredHero(tid));
      const preferred = pickDistinct(upgradable, Math.min(2, count), `${seed}:up`);
      const rest = pickDistinct(catalog.filter(tid => !preferred.includes(tid)), count - preferred.length, `${seed}:new`);
      pool = [...preferred, ...rest];
    } else if (dropTypeId === 3) {
      // Artifact drop
      const artTables = artifactsCatalog();
      const allArtifacts = [...(artTables?.Artifact?.keys?.() ?? [])].map(Number).filter(tid => tid > 0);
      pool = pickDistinct(allArtifacts, count, `${seed}:art`);
    } else if (dropTypeId === 4) {
      // Badge drop
      const ownedBadges = new Set((state.badges ?? []).map(Number));
      const available = [...tables.devBadges.keys()].map(Number).filter(tid => !ownedBadges.has(tid));
      pool = pickDistinct(available.length ? available : [...tables.devBadges.keys()].map(Number), count, `${seed}:badge`);
    } else if (dropTypeId === 5) {
      // Change hero drop
      const ownedHeroes = new Set((state.heroes ?? []).map(h => Number(h.tid)));
      const candidates = [...tables.heroes.keys()].map(Number).filter(tid => !isRetiredHero(tid) && !ownedHeroes.has(tid));
      pool = pickDistinct(candidates.length ? candidates : [...tables.heroes.keys()].map(Number), count, `${seed}:change`);
    } else if (dropTypeId === 6) {
      // Fantasy equip drop (difficulties 7-12)
      const gTables = resourceTables();
      const allFantasy = [...(gTables?.FantasyEquip?.keys?.() ?? [])].map(Number).filter(tid => tid > 0);
      pool = pickDistinct(allFantasy, count, `${seed}:fantasy`);
    }

    if (!pool.length) return null;
    return { type: dropTypeId, options: pool };
  }

  function normalizeState(db, model, state) {
    let changed = false;
    if (state.active && Number(state.curDifficult) > 0) {
      const cfg = tables.difficulties.get(Number(state.curDifficult));
      if (cfg) {
        if (!tables.fights.has(Number(state.stage))) {
          state.stage = fameHallFirstStage(tables, state.curDifficult);
          changed = true;
        }
        if (!Number(state.enemyRoleId) || Number(state.enemyRoleId) <= 0) {
          state.enemyRoleId = pickEnemyRoleId(db, model.state.roleId, state.curDifficult, state.stage);
          changed = true;
        }
        if (!Number(state.enemyTeamFormat) || Number(state.enemyTeamFormat) <= 0) {
          state.enemyTeamFormat = pickEnemyTeamFormat(state.curDifficult, state.stage);
          changed = true;
        }
        const firstStage = fameHallFirstStage(tables, state.curDifficult);
        if (!Array.isArray(state.heroes) || state.heroes.length === 0) {
          state.heroes = resolveInitialHeroes(model, [], state.curDifficult);
          state.heroesSource = 'synced_main_lineup';
          changed = true;
        } else if (
          !state.heroesSource
          && Number(state.stage) === Number(firstStage)
          && Number(state.maxStage ?? 0) === 0
          && Number(state.dropStage ?? 0) === 0
        ) {
          // Legacy FH2 auto-healed runs read the wrong playLineups field and fell
          // back to starter heroes instead of type-1 main lineup, causing client
          // "未拥有的冒险者无法在名人堂使用" on fight start. Re-sync unstarted runs.
          const synced = resolveInitialHeroes(model, [], state.curDifficult);
          const curIds = state.heroes.map(h => Number(h?.tid)).join(',');
          const nextIds = synced.map(h => Number(h?.tid)).join(',');
          state.heroesSource = 'synced_main_lineup';
          if (nextIds && curIds !== nextIds) state.heroes = synced;
          changed = true;
        }
        if (state.pendingDrop?.source === 'configuration-pending') {
          state.pendingDrop = null;
          changed = true;
        }
      }
    }
    return changed;
  }

  function dropPb(pendingDrop) {
    if (!pendingDrop || !Array.isArray(pendingDrop.options) || !pendingDrop.options.length) return undefined;
    return {
      type: String(pendingDrop.type),
      item_list: pendingDrop.options.map(option => ({
        tid: String(option),
        param_list: [],
        num: '1'
      }))
    };
  }

  function rolePb(state, db = null, roleId = 0) {
    const teamLineupArtifact = Object.entries(state.teamArtifacts ?? {}).map(([team, artifactIds]) => ({
      team_index: Number(team),
      lineup_artifact: (Array.isArray(artifactIds) ? artifactIds : [artifactIds]).map(String).filter(id => Number(id) > 0)
    }));
    const flatLineupArtifacts = teamLineupArtifact.find(entry => entry.team_index === 0 || entry.team_index === 1)?.lineup_artifact ?? [];
    return {
      heroes: (state.heroes ?? []).map(hero => ({
        tid: String(hero.tid),
        star: String(hero.star ?? 0),
        quality: String(hero.quality ?? 0),
        fetter_tid: Number(hero.fetter_tid ?? 0),
        mutant: Number(hero.mutant ?? 0),
        skin_tid: Number(hero.skin_tid ?? 0)
      })),
      artifacts: (state.artifacts ?? []).map(row => ({
        tid: String(row.tid),
        star: String(row.star ?? 0),
        quality: String(row.quality ?? 0)
      })),
      badge_list: (state.badges ?? []).map(String),
      stage: String(state.stage ?? 0),
      pass_award: db && roleId ? passAwardBitmap(db, roleId) : Buffer.alloc(0),
      drop: dropPb(state.pendingDrop),
      enemy_role_id: String(state.enemyRoleId ?? 0),
      lineup_artifact: flatLineupArtifacts,
      dev_history: [],
      drop_stage: String(state.dropStage ?? 0),
      reset_times: String(state.resetTimes ?? 0),
      max_stage: String(state.maxStage ?? 0),
      cur_difficult: Number(state.curDifficult ?? 0),
      last_sweep_time: String(state.lastSweepTime ?? 0),
      difficult_settle_award: Buffer.alloc(0),
      client_show: Boolean(state.clientShow),
      enemy_team_format: Number(state.enemyTeamFormat ?? 0),
      team_lineup_artifact: teamLineupArtifact,
      fantasy_equips: (state.fantasyEquips ?? []).map(row => ({
        tid: String(row.tid),
        star: String(row.star ?? 0),
        quality: String(row.quality ?? 0)
      })),
      data_version: 1
    };
  }

  function syncModule(model, state, db = null) {
    const modules = new Map(model.state.modules.value);
    modules.set(FAME_HALL_MODULE_ID, serializedBinary(codec.pack('pb_fame_hall_role', rolePb(state, db, model.state.roleId))));
    model.state.modules.value = [...modules];
  }

  function synchronizeModel(model, db, { ensureInitialized = false } = {}) {
    ensureTables(db);
    const row = db.prepare('SELECT state_json FROM fame_hall_state WHERE role_id=?').get(model.state.roleId);
    if (!row && !ensureInitialized) return false;
    const state = row ? readState(db, model.state.roleId) : emptyState();
    if (row && normalizeState(db, model, state)) {
      writeState(db, model.state.roleId, state, now());
    }
    syncModule(model, state, db);
    return true;
  }

  function stateFor(roleId = null) {
    return store.inspect(db => {
      ensureTables(db);
      const id = roleId ?? store.currentRoleId();
      return readState(db, id);
    });
  }

  function data() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const state = readState(db, model.state.roleId);
      if (normalizeState(db, model, state)) {
        writeState(db, model.state.roleId, state, now());
        syncModule(model, state, db);
      }
      const value = rolePb(state, db, model.state.roleId);
      return { value, data: codec.pack('pb_fame_hall_role', value) };
    });
  }

  function clientShowTag() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const state = readState(db, model.state.roleId);
      state.clientShow = true;
      writeState(db, model.state.roleId, state, now());
      syncModule(model, state, db);
      log({ event: 'fame_hall_client_show_tagged' });
      return { value: { clientShow: true }, data: null, noReply: true };
    });
  }

  function enterDifficult(input) {
    const difficult = integer(input?.difficult, 'difficulty', 1);
    const config = tables.difficulties.get(difficult);
    if (!config) fail(CODE_STATE, 'Fame hall difficulty is not configured');
    const requestedHeroes = integerList(input?.hero_id);
    return store.transaction((model, db) => {
      ensureTables(db);
      const state = readState(db, model.state.roleId);
      const firstStage = fameHallFirstStage(tables, difficult);
      if (!firstStage) fail(CODE_STATE, 'Fame hall difficulty stages are not configured');
      state.curDifficult = difficult;
      state.active = true;
      state.stage = firstStage;
      state.dropStage = 0;
      state.heroes = resolveInitialHeroes(model, requestedHeroes, difficult);
      state.heroesSource = requestedHeroes.length > 0 ? 'request' : 'synced_main_lineup';
      state.artifacts = [];
      state.badges = [];
      state.fantasyEquips = [];
      state.teamArtifacts = {};
      state.pendingDrop = null;
      state.enemyRoleId = pickEnemyRoleId(db, model.state.roleId, difficult, firstStage);
      state.enemyTeamFormat = pickEnemyTeamFormat(difficult, firstStage);
      writeState(db, model.state.roleId, state, now());
      syncModule(model, state, db);
      const role = rolePb(state, db, model.state.roleId);
      const value = { fame_hall_data: role, pass_settle_res: { changes: [], is_overflow: false } };
      log({ event: 'fame_hall_difficulty_entered', difficult, stage: firstStage, enemyRoleId: state.enemyRoleId, heroCount: state.heroes.length });
      return { value: { difficult, stage: firstStage, enemyRoleId: state.enemyRoleId }, data: codec.pack('pb_fame_hall_enter_difficult_rsp', value) };
    });
  }

  function recordFightResult({ difficult, stage, won }) {
    return store.transaction((model, db) => {
      ensureTables(db);
      const state = readState(db, model.state.roleId);
      normalizeState(db, model, state);
      if (!state.active || Number(state.curDifficult) !== Number(difficult)) {
        fail(CODE_STATE, 'Fame hall challenge is not active');
      }
      const currentStage = Number(stage || state.stage);
      const fightRow = tables.fights.get(currentStage);
      if (!fightRow) fail(CODE_STATE, 'Fame hall stage is not configured');

      let changes = [];
      if (won) {
        state.maxStage = Math.max(Number(state.maxStage ?? 0), currentStage);
        const score = Number(fightRow.score ?? 0);
        const scoreItemId = Number(constant.score_item_id ?? 0);
        if (score > 0 && scoreItemId > 0) {
          const granted = grantResources(model, [[scoreItemId, score]], resourceTables(), { codec });
          changes = granted.changes ?? [];
        }
        state.pendingDrop = buildDropForStage(model, state, currentStage);
        const nextStage = fameHallNextStage(tables, state.curDifficult, currentStage);
        if (nextStage > 0) {
          state.stage = nextStage;
          state.enemyRoleId = pickEnemyRoleId(db, model.state.roleId, state.curDifficult, nextStage);
          state.enemyTeamFormat = pickEnemyTeamFormat(state.curDifficult, nextStage);
        } else {
          state.stage = currentStage;
          state.active = false;
        }
        writeState(db, model.state.roleId, state, now());
        syncModule(model, state, db);
      }

      const rsp = {
        error: '0',
        drop: dropPb(state.pendingDrop),
        res: { changes, is_overflow: false },
        stage: String(state.stage),
        enemy_id: String(state.enemyRoleId),
        drop_stage: String(state.dropStage),
        max_stage: String(state.maxStage),
        enemy_team_format: Number(state.enemyTeamFormat)
      };
      log({
        event: 'fame_hall_fight_recorded',
        difficult: state.curDifficult,
        clearedStage: won ? currentStage : 0,
        nextStage: state.stage,
        enemyRoleId: state.enemyRoleId,
        won: Boolean(won),
        hasDrop: Boolean(state.pendingDrop)
      });
      return { value: rsp, data: codec.pack('pb_fame_hall_fight_rsp', rsp) };
    });
  }

  function chooseDrop(input) {
    const dropTid = integer(input?.drop_tid, 'drop id', 0);
    const targetTid = integer(input?.target_tid ?? 0, 'target id', 0);
    const giveUp = Boolean(input?.is_give_up);
    return store.transaction((model, db) => {
      ensureTables(db);
      const state = readState(db, model.state.roleId);
      if (!state.pendingDrop) fail(CODE_STATE, 'Fame hall has no pending drop');
      const options = state.pendingDrop.options ?? [];
      if (!giveUp) {
        if (!options.length) fail(CODE_STATE, 'Fame hall drop options are not available');
        if (!options.includes(dropTid)) fail(CODE_STATE, 'Fame hall drop option is not offered');
        const dropType = Number(state.pendingDrop.type);
        if (dropType === 2) {
          const existing = state.heroes.find(h => Number(h.tid) === dropTid);
          if (existing) existing.star = Math.min(MAX_HERO_STAR, Number(existing.star ?? 0) + 1);
          else state.heroes.push(makeHeroEntry(model, dropTid));
        } else if (dropType === 3) {
          const existing = state.artifacts.find(a => Number(a.tid) === dropTid);
          if (existing) existing.star = Math.min(MAX_ARTIFACT_STAR, Number(existing.star ?? 0) + 1);
          else state.artifacts.push({ tid: dropTid, star: 1, quality: 50 });
        } else if (dropType === 4) {
          if (!state.badges.includes(dropTid)) state.badges.push(dropTid);
        } else if (dropType === 5) {
          const target = targetTid > 0 ? state.heroes.find(h => Number(h.tid) === targetTid) : null;
          if (target) {
            const replacement = makeHeroEntry(model, dropTid, Number(target.star ?? 0));
            Object.assign(target, replacement);
          } else {
            const existing = state.heroes.find(h => Number(h.tid) === dropTid);
            if (existing) existing.star = Math.min(MAX_HERO_STAR, Number(existing.star ?? 0) + 1);
            else state.heroes.push(makeHeroEntry(model, dropTid));
          }
        } else if (dropType === 6) {
          state.fantasyEquips ??= [];
          const existing = state.fantasyEquips.find(eq => Number(eq.tid) === dropTid);
          if (existing) existing.star = Math.min(MAX_FANTASY_STAR, Number(existing.star ?? 0) + 1);
          else state.fantasyEquips.push({ tid: dropTid, star: 0, quality: 50 });
        }
      }
      state.dropStage += 1;
      state.pendingDrop = null;
      writeState(db, model.state.roleId, state, now());
      syncModule(model, state, db);
      const role = rolePb(state, db, model.state.roleId);
      const value = {
        heroes: role.heroes,
        artifacts: role.artifacts,
        badge_list: role.badge_list,
        res: { changes: [], is_overflow: false },
        drop: undefined,
        drop_stage: String(state.dropStage),
        fantasy_equips: role.fantasy_equips
      };
      log({ event: 'fame_hall_drop_chosen', dropTid, targetTid, giveUp });
      return { value: { dropTid, targetTid, giveUp }, data: codec.pack('pb_fame_hall_choose_drop_rsp', value) };
    });
  }

  function skipChoose() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const state = readState(db, model.state.roleId);
      if (!state.active && !state.pendingDrop) fail(CODE_STATE, 'Fame hall has no pending drop');
      state.pendingDrop = null;
      writeState(db, model.state.roleId, state, now());
      syncModule(model, state, db);
      const value = rolePb(state, db, model.state.roleId);
      log({ event: 'fame_hall_drop_skipped' });
      return { value: { skipped: true }, data: codec.pack('pb_fame_hall_role', value) };
    });
  }

  function terminate() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const state = readState(db, model.state.roleId);
      state.active = false;
      state.pendingDrop = null;
      writeState(db, model.state.roleId, state, now());
      syncModule(model, state, db);
      const value = rolePb(state, db, model.state.roleId);
      log({ event: 'fame_hall_terminated' });
      return { value: { terminated: true }, data: codec.pack('pb_fame_hall_role', value) };
    });
  }

  function stageAward(input, reissue = false) {
    const tids = Array.isArray(input?.tid_list) ? input.tid_list.map(Number) : [];
    return store.transaction((model, db) => {
      ensureTables(db);
      const state = readState(db, model.state.roleId);
      if (!tids.length && reissue) {
        const latest = [...tables.endPassAwards.values()]
          .filter(row => Number(row.stage) <= Number(state.maxStage ?? input?.stage ?? 0))
          .filter(row => !db.prepare("SELECT 1 FROM reward_claims WHERE role_id=? AND claim_type='fame_hall_stage' AND claim_key=?")
            .get(model.state.roleId, String(row.tid)))
          .pop();
        if (latest) tids.push(Number(latest.tid));
      }
      if (!tids.length) fail(CODE_INVALID, 'Fame hall award list is empty');
      const awards = [];
      for (const tid of tids) {
        const row = tables.endPassAwards.get(tid);
        if (!row) fail(CODE_STATE, 'Fame hall award is not configured');
        if (Number(state.maxStage) < Number(row.stage)) fail(CODE_STATE, 'Fame hall stage was not cleared');
        if (db.prepare("SELECT 1 FROM reward_claims WHERE role_id=? AND claim_type='fame_hall_stage' AND claim_key=?")
          .get(model.state.roleId, String(tid))) fail(CODE_STATE, 'Fame hall award was already received');
        awards.push(...pairs(reissue ? row.award ?? row.change_award : row.award, 'Fame hall stage reward'));
      }
      const result = grantResources(model, awards, resourceTables(), { codec });
      for (const tid of tids) {
        db.prepare("INSERT INTO reward_claims(role_id,claim_type,claim_key,created_at) VALUES(?,'fame_hall_stage',?,?)")
          .run(model.state.roleId, String(tid), new Date(now()).toISOString());
      }
      syncModule(model, state, db);
      const awardBin = passAwardBitmap(db, model.state.roleId);
      const value = { award_bin: awardBin, res: { changes: result.changes, is_overflow: false } };
      log({ event: reissue ? 'fame_hall_stage_award_reissued' : 'fame_hall_stage_award_committed', tids });
      return { value: { tids }, data: codec.pack('pb_fame_hall_reward_rsp', value) };
    });
  }

  function ownedArtifactIds(model, state) {
    const owned = new Set((state?.artifacts ?? []).map(a => String(a.tid)));
    const modules = new Map(model.state.modules.value);
    const entry = modules.get(ARTIFACT_MODULE_ID);
    if (entry?.value?.length) {
      try {
        const info = codec.unpack('pb_artifact_info', rawBinary(entry.value[0]));
        for (const row of (info.artifact_list ?? [])) owned.add(String(row.tid));
      } catch {}
    }
    return owned;
  }

  function editArtifact(input) {
    const artifactIds = Array.isArray(input?.artifact_id)
      ? input.artifact_id.map(Number).filter(n => Number.isSafeInteger(n) && n > 0)
      : [integer(input?.artifact_id, 'artifact id', 1)];
    const teamIndex = integer(input?.team_index ?? 0, 'team index', 0);
    return store.transaction((model, db) => {
      ensureTables(db);
      const state = readState(db, model.state.roleId);
      const owned = ownedArtifactIds(model, state);
      for (const artifactId of artifactIds) {
        if (!owned.has(String(artifactId))) fail(CODE_STATE, 'Fame hall artifact is not owned');
      }
      state.teamArtifacts[String(teamIndex)] = artifactIds;
      writeState(db, model.state.roleId, state, now());
      syncModule(model, state, db);
      const value = { team_index: teamIndex, lineup_artifact: artifactIds.map(String) };
      log({ event: 'fame_hall_artifact_edited', artifactIds, teamIndex });
      return { value, data: codec.pack('pb_fame_hall_line_artifact', value) };
    });
  }

  function reset() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const state = readState(db, model.state.roleId);
      const limit = Number(constant.day_reset_times ?? 0);
      if (limit > 0 && Number(state.resetTimes) >= limit) fail(CODE_STATE, 'Fame hall reset limit reached');
      state.resetTimes += 1;
      state.stage = 0;
      state.enemyRoleId = 0;
      state.enemyTeamFormat = 0;
      state.heroes = [];
      state.artifacts = [];
      state.badges = [];
      state.fantasyEquips = [];
      state.teamArtifacts = {};
      state.active = false;
      state.pendingDrop = null;
      writeState(db, model.state.roleId, state, now());
      syncModule(model, state, db);
      const role = rolePb(state, db, model.state.roleId);
      const value = { res: { changes: [], is_overflow: false }, fame_hall: role };
      log({ event: 'fame_hall_reset', resetTimes: state.resetTimes });
      return { value: { resetTimes: state.resetTimes }, data: codec.pack('pb_fame_hall_reset_rsp', value) };
    });
  }

  function sweep() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const state = readState(db, model.state.roleId), day = dayIndex();
      if (!state.curDifficult) fail(CODE_STATE, 'Fame hall difficulty is not selected');
      if (Number(state.maxStage) <= 0) fail(CODE_STATE, 'Fame hall has no cleared stage');
      const claimKey = `${day}:${state.curDifficult}`;
      if (db.prepare("SELECT 1 FROM reward_claims WHERE role_id=? AND claim_type='fame_hall_sweep' AND claim_key=?")
        .get(model.state.roleId, claimKey)) fail(CODE_STATE, 'Fame hall sweep was already used today');
      const config = tables.difficulties.get(Number(state.curDifficult));
      const awards = pairs(config?.sweep_award, 'Fame hall sweep reward');
      if (!awards.length) fail(CODE_STATE, 'Fame hall sweep reward configuration is missing');
      const result = grantResources(model, awards, resourceTables(), { codec });
      db.prepare("INSERT INTO reward_claims(role_id,claim_type,claim_key,created_at) VALUES(?,'fame_hall_sweep',?,?)")
        .run(model.state.roleId, claimKey, new Date(now()).toISOString());
      state.lastSweepTime = Math.floor(now() / 1000);
      writeState(db, model.state.roleId, state, now());
      syncModule(model, state, db);
      const value = { res: { changes: result.changes, is_overflow: false }, last_sweep_time: String(state.lastSweepTime) };
      log({ event: 'fame_hall_sweep_committed', day, awards });
      return { value: { lastSweepTime: state.lastSweepTime }, data: codec.pack('pb_fame_hall_sweep_rsp', value) };
    });
  }

  function supports(type) { return SUPPORTED.includes(Number(type)); }

  async function execute(type, input) {
    switch (Number(type)) {
      case CMD_DATA: return data();
      case CMD_CLIENT_SHOW: return clientShowTag();
      case CMD_ENTER: return enterDifficult(input);
      case CMD_CHOOSE_DROP: return chooseDrop(input);
      case CMD_SKIP_CHOOSE: return skipChoose();
      case CMD_TERMINATE: return terminate();
      case CMD_STAGE_AWARD: return stageAward(input, false);
      case CMD_REISSUE: return stageAward(input, true);
      case CMD_EDIT_ARTIFACT: return editArtifact(input);
      case CMD_RESET: return reset();
      case CMD_SWEEP: return sweep();
      default: fail(CODE_INVALID, 'Unsupported fame hall command');
    }
  }

  return {
    supports,
    execute,
    synchronizeModel,
    stateFor,
    recordFightResult,
    tables
  };
}
