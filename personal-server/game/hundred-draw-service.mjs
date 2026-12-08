import { GameError } from './hero-progression.mjs';
import { consumeResources, grantResources } from './resources.mjs';
import { readHundredDrawTables, readHundredRoleTables } from '../config/hundred-draw-tables.mjs';
import { readRelicTables } from '../config/relic-tables.mjs';
import { activityWindow } from './activity-calendar.mjs';
import { readModuleData } from './develop-support.mjs';
import { encodeModuleLoginBlock } from './relic-divine-login.mjs';
import { rechargeHandleForType } from './recharge-rules.mjs';

// HundredDrawActCmd (117001-117005). The table dump was recovered from
// HundredDrawActTable.data.lua (LuaJIT bytecode) and keeps the client's
// straight-line constructor shape. See agent/workflow/gameplay-completion/
// DRAW-HUNDREDDRAWACT/implementation.md for the source hashes and evidence.
export const HUNDRED_DRAW_COMMANDS = Object.freeze({
  draw: 117001,
  processAward: 117002,
  selectAward: 117003,
  starAward: 117004,
  marquee: 117005
});

const LEGACY_ACT_TYPE = 20;
const MODERN_ACT_TYPE = 1102;
const ACT_TYPES = new Set([LEGACY_ACT_TYPE, MODERN_ACT_TYPE]);
const RUNNING_STATE_ID = 50;
const AWARD_COMMON_ITEM = 101;
const AWARD_ONTOLOGY = 102;
const AWARD_ONTOLOGY_CHIP = 103;
const AWARD_ONTOLOGY_SKILL = 104;
const AWARD_ONTOLOGY_HEAD = 105;
const AWARD_ONTOLOGY_SKIN = 106;
const POOL_TYPE_DEVOLVE = 102;
const MAX_DRAW_TIMES = 100;
const MAX_MARQUEE_RANGE = 200;
const PET_MODULE = 158;
const PET_SCHEMA = 'pb_pet_develop_data';
const ELVES_MODULE = 538;
const ELVES_SCHEMA = 'pb_elves_develop';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS hundred_draw_act_state (
  role_id INTEGER NOT NULL REFERENCES roles(role_id),
  act_id INTEGER NOT NULL,
  cumulative_draw_times TEXT NOT NULL DEFAULT '0',
  guarantee_times TEXT NOT NULL DEFAULT '0',
  select_target_tid INTEGER NOT NULL DEFAULT 0,
  received_process_tid_list_json TEXT NOT NULL DEFAULT '[]',
  received_star_tid_list_json TEXT NOT NULL DEFAULT '[]',
  draw_target_time INTEGER NOT NULL DEFAULT 0,
  ten_target_times INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(role_id, act_id)
);
CREATE TABLE IF NOT EXISTS hundred_draw_marquees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role_id INTEGER NOT NULL REFERENCES roles(role_id),
  act_id INTEGER NOT NULL,
  type INTEGER NOT NULL,
  num INTEGER NOT NULL,
  target_tid INTEGER NOT NULL,
  trigger_time INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS hundred_draw_marquees_act_idx
  ON hundred_draw_marquees(act_id, id);
`;

function activityConfig(tables, actId) {
  return tables?.ActFrameAct?.get(Number(actId)) ?? tables?.Activity?.get(Number(actId)) ?? null;
}

function activityType(config) {
  return Number(config?.type ?? config?.func);
}

function fail(code, message) {
  throw new GameError(code, message);
}

function intOf(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) fail(1, 'Invalid ' + label);
  return number;
}

function listOf(value) {
  if (!Array.isArray(value)) fail(1, 'Invalid hundred-draw tid list');
  const ids = [...new Set(value.map(Number))];
  if (!ids.length || ids.some(id => !Number.isSafeInteger(id) || id <= 0)) {
    fail(1, 'Invalid hundred-draw tid list');
  }
  return ids;
}

function jsonList(value) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed.map(Number).filter(Number.isSafeInteger) : [];
  } catch {
    return [];
  }
}

function clampSample(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(0.999999999, number));
}

export function createHundredDrawService({
  store,
  codec,
  tables,
  roleTables = readHundredRoleTables(),
  hundredTables = readHundredDrawTables(),
  relicTables = null,
  calendar = null,
  now = Date.now,
  random = Math.random,
  logger = () => {}
}) {
  if (!store?.transaction || !store?.inspect) throw new Error('Hundred draw store is unavailable');
  const log = event => { try { logger(event); } catch {} };
  let loginWindows = new Map();
  let relicTableCache = relicTables;
  const rechargeHandle = rechargeHandleForType(tables, 141) ?? 135;
  const starGiftsByProductId = new Map();
  for (const row of hundredTables.StarTask?.values() ?? []) {
    const giftId = Number(row?.gift ?? 0);
    if (giftId > 0) starGiftsByProductId.set(giftId, row);
  }
  store.inspect(db => db.exec(SCHEMA));

  function seconds() {
    const value = Number(now());
    if (!Number.isFinite(value) || value < 0) fail(5, 'Hundred draw clock is invalid');
    return Math.floor(value / 1000);
  }

  function iso(at) {
    return new Date(at * 1000).toISOString();
  }

  function configuration(actId) {
    const id = intOf(actId, 'hundred-draw activity id');
    const act = activityConfig(tables, id);
    if (!act || !ACT_TYPES.has(activityType(act))) fail(1, 'Unknown hundred-draw activity');
    const version = hundredTables.Version?.get(Number(act.version));
    if (!version) fail(5, 'Hundred-draw activity version is not configured');
    const pool = hundredTables.Pool?.get(Number(version.pool));
    if (!pool) fail(5, 'Hundred-draw pool is not configured');
    return { act, version, pool };
  }

  function assertRunning(actId) {
    const id = Number(actId);
    if (calendar?.mode === 'all-open') return;
    const at = seconds();
    const loginWindow = loginWindows.get(id);
    if (loginWindow) {
      if (at < loginWindow.start || at >= loginWindow.end) fail(5, 'Hundred-draw activity is not running');
      return;
    }
    if (calendar?.isActivityRunning && !calendar.isActivityRunning(id, null, null, at)) {
      fail(5, 'Hundred-draw activity is not running');
    }
  }

  function stateRow(db, roleId, actId, at) {
    const row = db.prepare('SELECT * FROM hundred_draw_act_state WHERE role_id=? AND act_id=?').get(roleId, actId);
    if (row) return { ...row };
    const stamp = iso(at);
    return {
      role_id: Number(roleId), act_id: Number(actId), cumulative_draw_times: '0',
      guarantee_times: '0', select_target_tid: 0, received_process_tid_list_json: '[]',
      received_star_tid_list_json: '[]', draw_target_time: 0, ten_target_times: 0,
      created_at: stamp, updated_at: stamp
    };
  }

  function saveState(db, state, at) {
    db.prepare(`INSERT INTO hundred_draw_act_state (
      role_id,act_id,cumulative_draw_times,guarantee_times,select_target_tid,
      received_process_tid_list_json,received_star_tid_list_json,draw_target_time,
      ten_target_times,created_at,updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(role_id,act_id) DO UPDATE SET
      cumulative_draw_times=excluded.cumulative_draw_times,
      guarantee_times=excluded.guarantee_times,
      select_target_tid=excluded.select_target_tid,
      received_process_tid_list_json=excluded.received_process_tid_list_json,
      received_star_tid_list_json=excluded.received_star_tid_list_json,
      draw_target_time=excluded.draw_target_time,
      ten_target_times=excluded.ten_target_times,
      updated_at=excluded.updated_at`).run(
      Number(state.role_id), Number(state.act_id), String(state.cumulative_draw_times),
      String(state.guarantee_times), Number(state.select_target_tid),
      state.received_process_tid_list_json, state.received_star_tid_list_json,
      Number(state.draw_target_time), Number(state.ten_target_times), state.created_at, iso(at)
    );
  }

  function targetList(version) {
    return Array.isArray(version?.target) ? version.target.map(Number) : [];
  }

  function supportsTargetSelection(config) {
    return Number(config.pool.pool_type) === POOL_TYPE_DEVOLVE;
  }

  // 固定池（pool_type 非 102）只有一个配置目标，登录和命令响应都必须下发该目标；
  // 下放池在玩家选择前保持 0，避免把服务端默认值伪装成玩家的主动选择。
  function normalizeTarget(config, state) {
    const selected = Number(state?.select_target_tid ?? 0);
    const targets = targetList(config.version);
    if (supportsTargetSelection(config)) return targets.includes(selected) ? selected : 0;
    if (selected > 0 && targets.includes(selected)) return selected;
    return targets[0] ?? 0;
  }

  function targetTid(version, state) {
    const targets = targetList(version);
    const selected = Number(state?.select_target_tid ?? 0);
    if (selected > 0 && targets.includes(selected)) return selected;
    return targets[0] ?? 0;
  }

  function giftBuyCounts(activityId, db = null) {
    const read = database => {
      const roleId = store.currentRoleId?.() ?? store.read().state.roleId;
      const rows = database.prepare(`SELECT product_id, COALESCE(SUM(buy_num), 0) AS total
        FROM activity_purchases WHERE role_id=? AND activity_id=? AND kind='gift'
        GROUP BY product_id`).all(roleId, Number(activityId));
      return new Map(rows.map(row => [Number(row.product_id), Number(row.total)]));
    };
    return db ? read(db) : store.inspect(read);
  }

  function rechargeInfo(activityId, db = null) {
    const counts = giftBuyCounts(activityId, db);
    const at = seconds();
    const window = loginWindows.get(Number(activityId));
    const windowEnd = Number(window?.end ?? 0);
    const refreshTime = windowEnd > at ? windowEnd : at + 365 * 86400;
    const buyNumList = [...counts.entries()]
      .filter(([, count]) => count > 0)
      .sort((left, right) => left[0] - right[0])
      .map(([rechargeId, buyNum]) => ({
        recharge_id: rechargeId,
        buy_num: buyNum,
        refresh_time: refreshTime,
        used_extra_times: 0
      }));
    return { refresh_time: refreshTime, buy_num_list: buyNumList };
  }

  function actData(state, config = null, db = null) {
    const selectTarget = config ? normalizeTarget(config, state) : Number(state.select_target_tid ?? 0);
    const buyLimit = rechargeInfo(state.act_id, db);
    return {
      act_id: String(state.act_id),
      received_process_tid_list: jsonList(state.received_process_tid_list_json).map(String),
      cumulative_draw_times: String(state.cumulative_draw_times),
      select_target_tid: String(selectTarget),
      guarantee_times: String(state.guarantee_times ?? 0),
      ...(buyLimit.buy_num_list.length ? { buy_limit_info: buyLimit } : {}),
      received_star_tid_list: jsonList(state.received_star_tid_list_json).map(String),
      draw_target_time: String(state.draw_target_time ?? 0),
      ten_target_times: String(state.ten_target_times ?? 0)
    };
  }

  function targetRow(config, target) {
    if (!target) return null;
    const theme = Number(config.pool.theme_type);
    if (theme === 101) return tables.Hero?.get(target) ?? null;
    if (theme === 102) return tables.Pet?.get(target) ?? null;
    if (theme === 103) return tables.FantasyEquip?.get(target) ?? null;
    return null;
  }

  function chipFor(config, target) {
    const theme = Number(config.pool.theme_type);
    if (!target) fail(5, 'Hundred-draw chip target is missing');
    // ItemTable.Chip 以 point_item 指向本体、tid 为碎片，英雄/魔灵/精灵三族共用同一
    // 反向映射；英雄行还有 Hero.chip 冗余列，二者一致时以配置表为准。
    const mapped = [...(tables.Chip?.values() ?? [])]
      .find(row => Number(row.point_item) === Number(target));
    if (mapped) return Number(mapped.tid);
    if (theme === 101) {
      const chip = Number(targetRow(config, target)?.chip ?? 0);
      if (chip > 0) return chip;
    }
    fail(5, 'Hundred-draw target chip mapping is not recovered for theme ' + theme);
  }

  function headFor(config, target) {
    const theme = Number(config.pool.theme_type);
    if (theme !== 101) fail(5, 'Hundred-draw target head mapping is not recovered for theme ' + theme);
    const style = Number(targetRow(config, target)?.style ?? 0);
    if (!style) fail(5, 'Hundred-draw target style is missing');
    const rows = [...(roleTables.FigureHead?.values() ?? [])]
      .filter(row => Number(row.style) === style)
      .sort((left, right) => Number(left.tid) - Number(right.tid));
    if (!rows.length) fail(5, 'Hundred-draw target head is not configured');
    return Number(rows[0].tid);
  }

  function skinFor(config, target) {
    const row = hundredTables.TargetShow?.get(target);
    const skin = Number(row?.target_skin ?? 0);
    if (!skin) fail(5, 'Hundred-draw target skin is not configured');
    return skin;
  }

  function resolveAward(part, config, target) {
    const type = Number(part.type);
    const amount = Number(part.num ?? 0);
    if (type === AWARD_COMMON_ITEM) {
      const item = Number(part.item ?? 0);
      if (item <= 0 || amount <= 0) fail(5, 'Hundred-draw common award is invalid');
      return [[item, amount]];
    }
    if (type === AWARD_ONTOLOGY) {
      if (!target) fail(5, 'Hundred-draw ontology target is missing');
      return [[target, amount > 0 ? amount : 1]];
    }
    if (type === AWARD_ONTOLOGY_CHIP) return [[chipFor(config, target), amount > 0 ? amount : 1]];
    if (type === AWARD_ONTOLOGY_SKILL) {
      const item = Number(part.item ?? 0);
      if (item > 0 && amount > 0) return [[item, amount]];
      // 客户端 HundredDrawActUtil 的 104 分支按大奖本体读取 RelicTable.SpHero.item；
      // 只有该表能证明映射的主体才发奖，魔灵/精灵没有等价来源时继续明确拒绝。
      const spHero = Number((relicTableCache ??= readRelicTables()).SpHero?.get(Number(target))?.item ?? 0);
      if (spHero > 0) return [[spHero, amount > 0 ? amount : 1]];
      fail(5, 'Hundred-draw ontology skill reward mapping is not recovered for theme ' + Number(config.pool.theme_type));
    }
    if (type === AWARD_ONTOLOGY_HEAD) return [[headFor(config, target), amount > 0 ? amount : 1]];
    if (type === AWARD_ONTOLOGY_SKIN) return [[skinFor(config, target), amount > 0 ? amount : 1]];
    fail(5, 'Unknown hundred-draw award type ' + type);
  }

  function awardParts(row) {
    const result = [];
    if (row.award_type != null) result.push({ type: row.award_type, item: row.award_item, num: row.award_num });
    if (row.award_type1 != null && Number(row.award_type1) > 0) {
      result.push({ type: row.award_type1, item: row.award1, num: row.num1 });
    }
    if (row.award_type2 != null && Number(row.award_type2) > 0) {
      result.push({ type: row.award_type2, item: row.award2, num: row.num2 });
    }
    if (row.award_type3 != null && Number(row.award_type3) > 0) {
      result.push({ type: row.award_type3, item: row.award3, num: row.num3 });
    }
    return result;
  }

  function awardsForParts(parts, config, target) {
    const awards = [];
    for (const part of parts) awards.push(...resolveAward(part, config, target));
    return awards;
  }

  function poolAwardRows(pool) {
    return [...(hundredTables.PoolAward?.values() ?? [])]
      .filter(row => Number(row.belong_version) === Number(pool.pool_award_lib))
      .filter(row => Number(row.probability_num) > 0 || Number(row.weight) > 0)
      .sort((left, right) => Number(left.tid) - Number(right.tid));
  }

  function pickWeighted(rows) {
    const weights = rows.map(row => ({ row, weight: Number(row.probability_num) > 0 ? Number(row.probability_num) : Number(row.weight) }));
    const total = weights.reduce((sum, entry) => sum + entry.weight, 0);
    if (!(total > 0)) fail(5, 'Hundred-draw pool has no awards');
    let roll = clampSample(random()) * total;
    for (const entry of weights) {
      roll -= entry.weight;
      if (roll < 0) return entry.row;
    }
    return weights[weights.length - 1].row;
  }

  function recordMarquee(db, roleId, actId, type, num, target, at) {
    db.prepare(`INSERT INTO hundred_draw_marquees
      (role_id,act_id,type,num,target_tid,trigger_time,created_at) VALUES (?,?,?,?,?,?,?)`)
      .run(roleId, actId, type, num, target, at, iso(at));
  }

  function drawCommand(request) {
    const actId = intOf(request.act_id, 'hundred-draw activity id');
    const times = Number(request.times);
    if (!Number.isSafeInteger(times) || times < 1 || times > MAX_DRAW_TIMES) fail(1, 'Invalid hundred-draw times');
    const config = configuration(actId);
    assertRunning(actId);
    const drawItem = Number(config.pool.draw_item);
    if (!Number.isSafeInteger(drawItem) || drawItem <= 0) fail(5, 'Hundred-draw item is not configured');
    const rows = poolAwardRows(config.pool);
    if (!rows.length) fail(5, 'Hundred-draw pool has no award rows');
    const ontology = rows.filter(row => Number(row.award_type) === AWARD_ONTOLOGY);
    const guaranteeTotal = Number(config.pool.guarantee_total_draw_times) || 0;
    const at = seconds();
    const result = store.transaction((model, db) => {
      const roleId = model.state.roleId;
      const state = stateRow(db, roleId, actId, at);
      const target = targetTid(config.version, state);
      if (!supportsTargetSelection(config)) state.select_target_tid = target;
      const spent = consumeResources(model, [[drawItem, times]], 301);
      const awards = [];
      let drawn = 0;
      for (let index = 0; index < times; index++) {
        const currentGuarantee = Number(state.guarantee_times) || 0;
        const mustGuarantee = guaranteeTotal > 0 && currentGuarantee + 1 >= guaranteeTotal && ontology.length > 0;
        const row = mustGuarantee ? ontology[0] : pickWeighted(rows);
        awards.push(...awardsForParts(awardParts(row), config, target));
        const ontologyHit = Number(row.award_type) === AWARD_ONTOLOGY;
        state.cumulative_draw_times = String(Number(state.cumulative_draw_times) + 1);
        state.guarantee_times = ontologyHit ? '0' : String(currentGuarantee + 1);
        if (ontologyHit) {
          // pb_hundred_draw_act_data 注释：draw_target_time 是抽中大奖次数，
          // ten_target_times 是十连内命中次数；这里按次数累加，不再写入时间戳。
          state.draw_target_time = String(Number(state.draw_target_time ?? 0) + 1);
          if (times === 10) state.ten_target_times = String(Number(state.ten_target_times ?? 0) + 1);
          recordMarquee(db, roleId, actId, 101, Number(row.award_num) || 1, target, at);
        }
        drawn += 1;
      }
      const granted = grantResources(model, awards, tables, { codec });
      saveState(db, state, at);
      const changes = [...spent.changes, ...granted.changes];
      const value = { act_data: actData(state, config, db), res: { changes, is_overflow: false } };
      return { value, data: codec.pack('pb_hundred_act_draw_rsp', value), drawn, changes: changes.length };
    });
    result.valueForLog = { actId, times, drawn: result.drawn, changes: result.changes };
    return result;
  }

  function processAwardCommand(request) {
    const actId = intOf(request.act_id, 'hundred-draw activity id');
    const tids = listOf(request.tid_list);
    const config = configuration(actId);
    assertRunning(actId);
    const processRows = [...(hundredTables.ProcessAward?.values() ?? [])]
      .filter(row => Number(row.belong_version) === Number(config.pool.process_award_lib));
    const configured = new Map(processRows.map(row => [Number(row.tid), row]));
    const at = seconds();
    const result = store.transaction((model, db) => {
      const roleId = model.state.roleId;
      const state = stateRow(db, roleId, actId, at);
      const target = targetTid(config.version, state);
      const claimed = new Set(jsonList(state.received_process_tid_list_json));
      const awards = [];
      for (const tid of tids) {
        const row = configured.get(tid);
        if (!row) fail(5, 'Hundred-draw process award is not configured');
        if (claimed.has(tid)) fail(310, 'Hundred-draw process award is already claimed');
        if (Number(state.cumulative_draw_times) < Number(row.draw_times)) {
          fail(311, 'Hundred-draw process award requirement is not reached');
        }
        awards.push(...awardsForParts(awardParts(row), config, target));
        claimed.add(tid);
        if (Number(row.is_big_node) === 1) recordMarquee(db, roleId, actId, 102, 1, target, at);
      }
      const granted = grantResources(model, awards, tables, { codec });
      state.received_process_tid_list_json = JSON.stringify([...claimed].sort((left, right) => left - right));
      saveState(db, state, at);
      const value = { act_data: actData(state, config, db), res: { changes: granted.changes, is_overflow: false } };
      return { value, data: codec.pack('pb_hundred_act_receive_process_award_rsp', value), tids, changes: granted.changes.length };
    });
    result.valueForLog = { actId, tids: result.tids, changes: result.changes };
    return result;
  }

  function selectAwardCommand(request) {
    const actId = intOf(request.act_id, 'hundred-draw activity id');
    const target = intOf(request.target_tid, 'hundred-draw target');
    const config = configuration(actId);
    assertRunning(actId);
    if (Number(config.pool.pool_type) !== POOL_TYPE_DEVOLVE) fail(5, 'Hundred-draw activity does not support target selection');
    const targets = Array.isArray(config.version.target) ? config.version.target.map(Number) : [];
    if (!targets.includes(target)) fail(1, 'Hundred-draw target is not configured');
    const at = seconds();
    const result = store.transaction((model, db) => {
      const state = stateRow(db, model.state.roleId, actId, at);
      state.select_target_tid = target;
      saveState(db, state, at);
      const value = { act_data: actData(state, config, db) };
      return { value, data: codec.pack('pb_hundred_draw_act_select_award_rsp', value), target };
    });
    result.valueForLog = { actId, target: result.target };
    return result;
  }

  // 升星达标读取各主题的权威养成容器：英雄在 heroInfo，魔灵在模块 158，
  // 精灵在模块 538；未拥有该目标时星级按 0 处理，由调用方返回 311。
  function starOfTarget(model, config, target) {
    const theme = Number(config.pool.theme_type);
    if (theme === 101) {
      const hero = model.heroInfo?.hero_list?.find(entry => Number(entry.tid) === Number(target));
      return hero ? Number(hero.star ?? 0) : 0;
    }
    const modules = new Map(model.state.modules.value);
    if (theme === 102) {
      const data = readModuleData(modules, PET_MODULE, 0, PET_SCHEMA, { pets: [], slots: [] }, codec);
      const pet = (data.pets ?? []).find(entry => Number(entry.tid) === Number(target));
      return pet ? Number(pet.star ?? 0) : 0;
    }
    if (theme === 104) {
      const data = readModuleData(modules, ELVES_MODULE, null, ELVES_SCHEMA, { elves: [], help_slots: [] }, codec);
      const elf = (data.elves ?? []).find(entry => Number(entry.tid) === Number(target));
      return elf ? Number(elf.star ?? 0) : 0;
    }
    fail(5, 'Hundred-draw star task does not support theme ' + theme);
  }

  function starAwardCommand(request) {
    const actId = intOf(request.act_id, 'hundred-draw activity id');
    const tids = listOf(request.tid_list);
    const config = configuration(actId);
    assertRunning(actId);
    const starRows = [...(hundredTables.StarTask?.values() ?? [])]
      .filter(row => Number(row.belong_version) === Number(config.pool.star_task_lib));
    const configured = new Map(starRows.map(row => [Number(row.tid), row]));
    const at = seconds();
    const result = store.transaction((model, db) => {
      const roleId = model.state.roleId;
      const state = stateRow(db, roleId, actId, at);
      const target = targetTid(config.version, state);
      if (!supportsTargetSelection(config)) state.select_target_tid = target;
      const star = starOfTarget(model, config, target);
      const claimed = new Set(jsonList(state.received_star_tid_list_json));
      const awards = [];
      for (const tid of tids) {
        const row = configured.get(tid);
        if (!row) fail(5, 'Hundred-draw star award is not configured');
        if (claimed.has(tid)) fail(310, 'Hundred-draw star award is already claimed');
        if (star < Number(row.target)) fail(311, 'Hundred-draw star requirement is not reached');
        awards.push(...awardsForParts(awardParts(row), config, target));
        claimed.add(tid);
      }
      const granted = grantResources(model, awards, tables, { codec });
      state.received_star_tid_list_json = JSON.stringify([...claimed].sort((left, right) => left - right));
      saveState(db, state, at);
      const value = { act_data: actData(state, config, db), res: { changes: granted.changes, is_overflow: false } };
      return { value, data: codec.pack('pb_hundred_draw_act_rec_star_award_rsp', value), tids, changes: granted.changes.length };
    });
    result.valueForLog = { actId, tids: result.tids, changes: result.changes };
    return result;
  }

  function marqueeCommand(request) {
    const actId = intOf(request.act_id, 'hundred-draw activity id');
    const start = Number(request.start_range);
    const end = Number(request.end_range);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start || end - start + 1 > MAX_MARQUEE_RANGE) {
      fail(1, 'Invalid hundred-draw marquee range');
    }
    configuration(actId);
    const limit = end - start + 1;
    const offset = start - 1;
    const rows = store.inspect(db => db.prepare(`SELECT role_id,type,num,target_tid,trigger_time
      FROM hundred_draw_marquees WHERE act_id=? ORDER BY id DESC LIMIT ? OFFSET ?`).all(actId, limit, offset));
    const data = rows.map(row => ({
      role_id: String(row.role_id), type: String(row.type), num: String(row.num),
      trigger_time: String(row.trigger_time), target_tid: String(row.target_tid)
    }));
    const value = { data: { data } };
    return { value, data: codec.pack('pb_hundred_draw_act_marquee_rsp', value), rows: data.length };
  }

  function loginPayload(actId, at = seconds()) {
    const config = configuration(actId);
    const state = store.transaction((model, db) => {
      const row = stateRow(db, model.state.roleId, actId, at);
      if (!supportsTargetSelection(config)) row.select_target_tid = normalizeTarget(config, row);
      saveState(db, row, at);
      return row;
    });
    // 模块 92/183 的 module_login_data 都是 ETF BINARY 包装，客户端先 DecodeErl
    // 再把负载交给活动 LoginParse；直接写裸 protobuf 会让登录数据整体解析失败。
    return encodeModuleLoginBlock(codec.pack('pb_hundred_draw_act_data', actData(state, config)));
  }

  function runningConfigs(activity, at) {
    const configs = new Map();
    for (const source of [tables?.ActFrameAct, tables?.Activity]) {
      for (const [actId, act] of source ?? []) {
        if (!configs.has(Number(actId))) configs.set(Number(actId), act);
      }
    }
    const result = [];
    for (const [actId, act] of configs) {
      if (!ACT_TYPES.has(activityType(act))) continue;
      if (calendar?.isActivityRunning && !calendar.isActivityRunning(Number(actId), null, activity, at)) continue;
      const version = hundredTables.Version?.get(Number(act.version));
      if (!version) continue;
      const custom = (activity?.act_custom_list ?? [])
        .find(row => Number(row?.act_id) === Number(actId));
      const customStart = Number(custom?.start_time);
      const customEnd = Number(custom?.end_time);
      // The calendar already applies the active policy and explicit instance
      // precedence. Prefer that result so a captured custom row from another
      // server cannot override the current parent window in formal schedule
      // mode. The custom fields remain a fallback for callers without a
      // calendar implementation.
      const window = calendar?.windowFor?.(Number(actId), activity, at)
        ?? (Number.isSafeInteger(customStart) && customStart > 0
          && Number.isSafeInteger(customEnd) && customEnd > customStart
          ? { start: customStart, end: customEnd }
          : activityWindow(act, calendar?.serverOpenedAt, calendar?.activityReferenceOpenedAt));
      result.push({ actId: Number(actId), act, version, window });
    }
    return result.sort((left, right) => left.actId - right.actId);
  }

  function companionIds(version) {
    return [...new Set([
      Number(version?.gift) || 0,
      Number(version?.shop) || 0
    ].filter(id => id > 0 && activityConfig(tables, id)))].sort((left, right) => left - right);
  }

  function loginActFrameGroups(activity, at = seconds()) {
    return runningConfigs(activity, at).map(({ actId, version, window }) => ({
      actId,
      startTime: Number(window?.start ?? 0),
      endTime: Number(window?.end ?? 0),
      companionIds: companionIds(version)
    }));
  }

  function synchronizeLogin(activity, at = seconds()) {
    if (!activity || typeof activity !== 'object') fail(5, 'Hundred-draw activity login data is invalid');
    activity.act_list ??= [];
    const synced = [];
    const loginActivities = [];
    const windows = new Map();
    for (const { actId, window } of runningConfigs(activity, at)) {
      const config = configuration(actId);
      let entry = activity.act_list.find(candidate => Number(candidate?.state_data?.act_id) === actId);
      if (!entry) {
        entry = { state_data: { act_id: actId }, module_login_data: Buffer.alloc(0) };
        activity.act_list.push(entry);
      }
      entry.state_data ??= {};
      entry.state_data.act_id = actId;
      entry.state_data.cur_state_id = RUNNING_STATE_ID;
      entry.state_data.history_time ??= [];
      if (!Array.isArray(entry.state_data.history_time)) entry.state_data.history_time = [];
      if (!entry.state_data.history_time.some(item => Number(item?.state_id) === RUNNING_STATE_ID)) {
        entry.state_data.history_time.push({ state_id: RUNNING_STATE_ID, enter_time: String(at) });
      }
      const state = store.transaction((model, db) => {
        const row = stateRow(db, model.state.roleId, actId, at);
        if (!supportsTargetSelection(config)) row.select_target_tid = normalizeTarget(config, row);
        saveState(db, row, at);
        return row;
      });
      const packed = codec.pack('pb_hundred_draw_act_data', actData(state, config));
      entry.module_login_data = encodeModuleLoginBlock(packed);
      synced.push(actId);
      if (window) windows.set(actId, { ...window });
      const startTime = Number(window?.start ?? 0);
      const endTime = Number(window?.end ?? 0);
      if (startTime > 0 && endTime > startTime) {
        loginActivities.push({ actTid: actId, startTime, endTime, blocks: [packed] });
      }
    }
    loginWindows = windows;
    return { actIds: synced, loginActivities };
  }

  function payAwardParts(row) {
    const result = [];
    if (Number(row.pay_award_type1 ?? 0) > 0) {
      result.push({ type: row.pay_award_type1, item: row.pay_award_item1, num: row.pay_award_num1 });
    }
    if (Number(row.pay_award_type2 ?? 0) > 0) {
      result.push({ type: row.pay_award_type2, item: row.pay_award_item2, num: row.pay_award_num2 });
    }
    if (Number(row.pay_award_type3 ?? 0) > 0) {
      result.push({ type: row.pay_award_type3, item: row.pay_award_item3, num: row.pay_award_num3 });
    }
    return result;
  }

  function isConfiguredGift(productId) {
    return starGiftsByProductId.has(Number(productId));
  }

  function matchingStarGiftConfigs(productId, requestedActivityId = null) {
    const giftId = Number(productId);
    const row = starGiftsByProductId.get(giftId);
    if (!row) return [];
    const at = seconds();
    const candidates = runningConfigs(null, at);
    if (Number.isSafeInteger(Number(requestedActivityId)) && Number(requestedActivityId) > 0) {
      const reqId = Number(requestedActivityId);
      try {
        const config = configuration(reqId);
        if (Number(config.pool.star_task_lib) === Number(row.belong_version)) {
          assertRunning(reqId);
          return [{ activityId: reqId, config, row, productId: giftId }];
        }
      } catch {}
    }
    const matches = [];
    for (const candidate of candidates) {
      const config = configuration(candidate.actId);
      if (Number(config.pool.star_task_lib) === Number(row.belong_version)) {
        matches.push({ activityId: candidate.actId, config, row, productId: giftId });
      }
    }
    // Prefer newer generation activity IDs (e.g. 1102002 over legacy 20001) when
    // callers do not specify an activity ID explicitly.
    return matches.sort((left, right) => right.activityId - left.activityId);
  }

  function starGiftConfig(productId, requestedActivityId = null) {
    return matchingStarGiftConfigs(productId, requestedActivityId)[0] ?? null;
  }

  function isGiftRunning(productId) {
    return Boolean(starGiftConfig(productId));
  }

  function assertGiftAvailable(productId, requestedActivityId = null, model = null, db = null) {
    const candidates = matchingStarGiftConfigs(productId, requestedActivityId);
    if (!candidates.length) fail(309, 'Hundred-draw star gift is not running');
    const at = seconds();
    const resolvedModel = model ?? store.read();
    let selected = null;
    for (const gift of candidates) {
      const readState = database => stateRow(database, resolvedModel.state.roleId, gift.activityId, at);
      const state = db ? readState(db) : store.inspect(readState);
      const target = targetTid(gift.config.version, state);
      const star = starOfTarget(resolvedModel, gift.config, target);
      if (star >= Number(gift.row.target)) {
        selected = { ...gift, target };
        break;
      }
    }
    if (!selected) fail(311, 'Hundred-draw star requirement is not reached');
    const parts = payAwardParts(selected.row);
    if (!parts.length) fail(5, 'Hundred-draw star gift has no configured rewards');
    const awards = awardsForParts(parts, selected.config, selected.target);
    return { ...selected, awards };
  }

  function giftPurchaseCount(productId, db = null, activityId = null) {
    const gift = starGiftConfig(productId, activityId);
    if (!gift) return 0;
    return giftBuyCounts(gift.activityId, db).get(Number(productId)) ?? 0;
  }

  function recordGiftPurchase({ model, db, activityId, productId, buyNum, priceItemTid, priceAmount, requestId, payload }) {
    db.prepare(`INSERT INTO activity_purchases
      (role_id,activity_id,kind,product_id,buy_num,price_item_tid,price_amount,request_id,payload_json,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
      model.state.roleId, Number(activityId), 'gift', Number(productId), Number(buyNum),
      Number(priceItemTid ?? 0), Number(priceAmount ?? 0), String(requestId), JSON.stringify(payload ?? {}),
      iso(seconds())
    );
  }

  function rechargeExtra(activityId, db = null) {
    const id = Number(activityId);
    const config = configuration(id);
    const at = seconds();
    const read = database => {
      const roleId = store.currentRoleId?.() ?? store.read().state.roleId;
      const state = stateRow(database, roleId, id, at);
      return {
        flag: rechargeHandle,
        data: codec.pack('pb_hundred_draw_act_data', actData(state, config, database))
      };
    };
    return db ? read(db) : store.inspect(read);
  }

  function decode(type, bytes) {
    const schema = ({ 117001: 'pb_hundred_act_draw_req', 117002: 'pb_hundred_act_receive_process_award_req',
      117003: 'pb_hundred_draw_act_select_award_req', 117004: 'pb_hundred_draw_act_rec_star_award_req',
      117005: 'pb_hundred_draw_act_marquee_req' })[Number(type)];
    if (!schema) fail(1, 'Unknown hundred-draw command');
    try { return codec.unpack(schema, bytes ?? Buffer.alloc(0)); }
    catch { fail(1, 'Invalid hundred-draw request'); }
  }

  return {
    supports: type => Object.values(HUNDRED_DRAW_COMMANDS).includes(Number(type)),
    decode,
    execute(type, request) {
      switch (Number(type)) {
        case HUNDRED_DRAW_COMMANDS.draw: return drawCommand(request);
        case HUNDRED_DRAW_COMMANDS.processAward: return processAwardCommand(request);
        case HUNDRED_DRAW_COMMANDS.selectAward: return selectAwardCommand(request);
        case HUNDRED_DRAW_COMMANDS.starAward: return starAwardCommand(request);
        case HUNDRED_DRAW_COMMANDS.marquee: return marqueeCommand(request);
        default: return fail(1, 'Unknown hundred-draw command');
      }
    },
    loginPayload,
    synchronizeLogin,
    loginActFrameGroups,
    isConfiguredGift,
    isGiftRunning,
    assertGiftAvailable,
    giftPurchaseCount,
    recordGiftPurchase,
    rechargeExtra,
    commands: HUNDRED_DRAW_COMMANDS
  };
}
