import { ACTIVITY_STATUS, evaluateActivity } from './activity-lifecycle.mjs';
import { ACTIVITY_PUSH_TYPES, removeActivityLoginRows } from './activity-online-sync.mjs';
import { GameError } from './hero-progression.mjs';
import { grantResources } from './resources.mjs';
import { setBit } from './bit-block.mjs';
import { wrapEtfBinary } from './etf-binary.mjs';
import { rawBinary } from '../protocol/game-codec.mjs';
import { currentTaskProgress, missionCursorRow, journeyKey, passedChapterCount } from './task-service.mjs';
import { isDailyLoginTask } from './task-statistics.mjs';
import { gameDayIndex } from './time.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';
import { readFirstWeekGoalTables } from '../config/first-week-goal-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readEquipTables } from '../config/equip-tables.mjs';
import { readRoleEquipList } from './equip-service.mjs';
import { rechargeHandleForType } from './recharge-rules.mjs';

export const FIRST_WEEK_GOAL_MODULE_ID = 92027;
export const FIRST_WEEK_GOAL_COMMANDS = Object.freeze({ progress: 67004, task: 67005 });

export const FIRST_WEEK_GOAL_ACTIVITY_FUNC = 46;
export const FIRST_WEEK_GOAL_FEATURE_ID = 1030;
const CODE_INVALID = 1;
const CODE_UNAVAILABLE = 5;
const CODE_ALREADY_CLAIMED = 310;

function fail(code, message) {
  throw new GameError(code, message);
}

function milliseconds(value) {
  const number = typeof value === 'string' && !/^\d+$/.test(value) ? Date.parse(value) : Number(value);
  if (!Number.isFinite(number) || number < 0) fail(CODE_UNAVAILABLE, 'First-week goal clock is invalid');
  return Math.floor(number > 100_000_000_000 ? number : number * 1000);
}

function periodActivity({ rows, firstWeekTables, serverOpenedAt, activityReferenceOpenedAt, at }) {
  const openedSeconds = Math.floor(milliseconds(serverOpenedAt) / 1000);
  const nowSeconds = Math.floor(milliseconds(at) / 1000);
  if (nowSeconds < openedSeconds) return null;
  const candidates = [];
  for (const row of rows) {
    const version = Number(row.version);
    if (!firstWeekTables.goalsByVersion.has(version)) continue;
    const state = evaluateActivity({
      config: row, at: nowSeconds, serverOpenedAt: openedSeconds,
      activityReferenceOpenedAt, ignorePlayerAccess: true
    });
    if (state.status !== ACTIVITY_STATUS.RUNNING) continue;
    candidates.push({ activityId: Number(row.tid), version, window: state.window });
  }
  candidates.sort((left, right) => right.version - left.version || right.activityId - left.activityId);
  const active = candidates[0];
  return active ? { ...active, periodKey: `${active.activityId}:${active.window.start}:${active.window.end}` } : null;
}

function activityDay(active, at) {
  return gameDayIndex(at) - gameDayIndex(active.window.start) + 1;
}

function requestedIds(input, label) {
  let raw = input;
  if (raw && !Array.isArray(raw) && Array.isArray(raw.value)) raw = raw.value;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    raw = raw.tid_list ?? raw.tids ?? raw.tid ?? raw.id ?? raw.value;
  }
  if (raw == null || (Array.isArray(raw) && raw.length === 0)) return { all: true, ids: [] };
  const source = Array.isArray(raw) ? raw : [raw];
  const ids = source.map(value => {
    const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : Number(value);
    if (!Number.isSafeInteger(number) || number <= 0) fail(CODE_INVALID, `Invalid ${label} id`);
    return number;
  });
  if (new Set(ids).size !== ids.length) fail(CODE_INVALID, `Duplicate ${label} id`);
  return { all: false, ids };
}

function ensureTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS first_week_goal_claims (
      role_id INTEGER NOT NULL REFERENCES roles(role_id),
      period_key TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('progress','task')),
      item_id INTEGER NOT NULL CHECK(item_id>0),
      claimed_at TEXT NOT NULL,
      PRIMARY KEY(role_id,period_key,kind,item_id)
    );
    CREATE INDEX IF NOT EXISTS first_week_goal_claims_period_idx
      ON first_week_goal_claims(role_id,period_key,kind);
  `);
}

function claimedIds(db, roleId, periodKey, kind) {
  return new Set(db.prepare(
    'SELECT item_id FROM first_week_goal_claims WHERE role_id=? AND period_key=? AND kind=? ORDER BY item_id'
  ).all(roleId, periodKey, kind).map(row => Number(row.item_id)));
}

function trimBits(bits) {
  let length = bits.length;
  while (length > 0 && bits[length - 1] === 0) length -= 1;
  return bits.subarray(0, length);
}

function bitsFor(ids, modulus) {
  let bits = Buffer.alloc(0);
  for (const id of [...ids].sort((left, right) => left - right)) bits = setBit(bits, id % modulus);
  return trimBits(bits);
}

function roleScore(tasks, claimed, scoreTid) {
  let score = 0;
  for (const taskId of claimed) {
    const task = tasks.get(taskId);
    if (!task) continue;
    for (const [tid, count] of task.award_list) if (tid === scoreTid) score += count;
  }
  return score;
}

function infoState(db, roleId, active, buyCounts) {
  const progress = claimedIds(db, roleId, active.periodKey, 'progress');
  const tasks = claimedIds(db, roleId, active.periodKey, 'task');
  return {
    progress_award: bitsFor(progress, 100),
    task_award: bitsFor(tasks, 1000),
    buy_limit_info: { buy_num_list: [...buyCounts].map(([recharge_id, buy_num]) => ({ recharge_id, buy_num })) },
    challenge_day: 0,
    settle_list: [],
    settle_day_number: 0
  };
}

function emptyInfo() {
  return {
    progress_award: Buffer.alloc(0), task_award: Buffer.alloc(0), buy_limit_info: { buy_num_list: [] },
    challenge_day: 0, settle_list: [], settle_day_number: 0
  };
}

function configuredProgress(model, task, codec, tables, peakTowerLayer, db = null) {
  const type = tables.TaskType.get(task.type);
  if (isDailyLoginTask(task) && type?.progress_type === 0 && type.progress_fun === 0) return 1;
  const modules = new Map(model.state.modules.value);
  if (type?.progress_type === 3) {
    const maximum = modules.get(21)?.value?.[0];
    if (!maximum) return 0;
    const data = codec.unpack('pb_count_statics_max', rawBinary(maximum));
    return Number(data.max_list.find(row => Number(row.tid) === type.data)?.progress ?? 0);
  }
  if (type?.progress_type === 0 && type.progress_fun === 54) {
    const guild = codec.unpack('pb_res_guild_login', rawBinary(modules.get(24) ?? Buffer.alloc(0)));
    return Number(BigInt(guild.guild_info?.guild_id ?? guild.guild_id ?? guild.guildId ?? 0) > 0n);
  }
  if (type?.progress_type === 1) {
    switch (type.progress_fun) {
      case 1: return Number(model.role.level ?? 0);
      case 10: {
        const key = journeyKey(missionCursorRow(model, codec));
        return key == null ? 0 : passedChapterCount(readMissionTables().sections.values(), key + 1);
      }
      case 12:
        return peakTowerLayer(model.state.roleId);
      case 148:
      case 149:
      case 150: {
        const field = type.progress_fun === 148 ? 'refine' : 'level';
        const equipment = readRoleEquipList(modules, codec).filter(equip => Number(equip.tid) > 0);
        return equipment.filter(equip => (type.progress_fun === 150
          ? Number(readEquipTables().Equip.get(Number(equip.tid))?.quality ?? 0)
          : Number(equip[field] ?? 0)) >= task.task_param).length;
      }
      case 152:
        return (model.heroInfo.cell_list ?? []).filter(cell => Number(cell.level ?? 0) >= task.task_param).length;
      case 153:
        return (model.heroInfo.cell_list ?? []).filter(cell => Number(cell.break_level ?? 0) >= task.task_param).length;
      case 154: return Number(model.role.figure_simple_info?.rank ?? 0);
    }
  }
  return currentTaskProgress(model, { ...task, task_type: task.type }, codec, tables, db);
}

export function createFirstWeekGoalService({
  store,
  codec,
  tables = readFirstWeekGoalTables(),
  gameTables = readGameTables(),
  serverOpenedAt,
  activityReferenceOpenedAt = null,
  now = Date.now,
  progressForTask,
  peakTowerLayer = () => fail(CODE_UNAVAILABLE, 'Peak tower progress is unavailable'),
  canAccess = () => true,
  isPaused = () => false,
  logger = () => {}
}) {
  if (!store?.transaction || !store?.inspect) throw new Error('First-week goal store is unavailable');
  const openedAt = serverOpenedAt ?? store.serverOpenedAt;
  const rows = [...(gameTables.Activity?.values() ?? [])].filter(row => Number(row.func) === FIRST_WEEK_GOAL_ACTIVITY_FUNC);
  const activityIds = rows.map(row => Number(row.tid));
  const giftGoals = new Map([...tables.goals.values()].filter(goal => goal.gift > 0).map(goal => [Number(goal.gift), goal]));
  const giftHandle = rechargeHandleForType(gameTables, 31);
  const log = event => { try { logger(event); } catch {} };
  store.inspect(db => ensureTables(db));

  function activeAt(at) {
    return periodActivity({
      rows,
      firstWeekTables: tables,
      serverOpenedAt: openedAt,
      activityReferenceOpenedAt,
      at
    });
  }

  function runningActivity(at) {
    const active = activeAt(at);
    return active && !isPaused(active.activityId, milliseconds(at)) ? active : null;
  }

  function visibleActivity(at) {
    const active = runningActivity(at);
    return active && canAccess() ? active : null;
  }

  function giftCounts(db, roleId, active) {
    const gifts = new Set(tables.goalsByVersion.get(active.version).map(goal => Number(goal.gift)).filter(id => id > 0));
    const counts = new Map();
    if (!gifts.size) return counts;
    const rows = db.prepare(`
      SELECT orders.product_id, orders.payload_json FROM recharge_orders AS orders
        JOIN local_wallets AS wallet ON wallet.account_id=orders.account_id
        WHERE wallet.role_id=? AND orders.product_id IN (${[...gifts].map(() => '?').join(',')})
    `).all(roleId, ...gifts);
    for (const row of rows) {
      const id = Number(row.product_id);
      const quantity = Number(JSON.parse(row.payload_json).buy_num ?? 1);
      if (!Number.isSafeInteger(quantity) || quantity <= 0) fail(CODE_UNAVAILABLE, 'Invalid first-week gift order');
      counts.set(id, (counts.get(id) ?? 0) + quantity);
    }
    return counts;
  }

  function roleInfo(db, roleId, active) {
    return infoState(db, roleId, active, giftCounts(db, roleId, active));
  }

  function loginInfo(active) {
    return active
      ? store.inspect(db => roleInfo(db, store.currentRoleId(), active))
      : emptyInfo();
  }

  function validateGiftPurchase({ db, model, product, buyNum, at }) {
    const active = visibleActivity(at);
    const goal = giftGoals.get(Number(product.tid));
    if (!active || goal?.version !== active.version || goal.tid % 100 > activityDay(active, at)) {
      fail(CODE_UNAVAILABLE, 'First-week gift is not open');
    }
    if (Number(product.type) !== 31 || Number(product.pay_type) !== 1 || !giftHandle) {
      fail(CODE_UNAVAILABLE, 'First-week gift configuration is invalid');
    }
    const bought = giftCounts(db, model.state.roleId, active).get(Number(product.tid)) ?? 0;
    if (bought + buyNum > Number(product.can_buy_times)) fail(307, 'Product purchase limit reached');
    return active;
  }

  function giftPurchaseExtra(db, roleId, active) {
    return { flag: giftHandle, data: codec.pack('pb_first_week_goal', roleInfo(db, roleId, active)) };
  }

  function synchronizeLogin(activity, at = now()) {
    const active = runningActivity(at);
    const info = loginInfo(active);
    const payload = codec.pack('pb_first_week_goal', info);
    removeActivityLoginRows(activity, activityIds);
    if (active) {
      activity.act_list.push({
        state_data: {
          act_id: active.activityId,
          cur_state_id: 50,
          history_time: [{ state_id: 50, enter_time: active.window.start }]
        },
        module_login_data: wrapEtfBinary(payload)
      });
    }
    return { payload, activityId: active?.activityId ?? null };
  }

  function legacyChanges(ids, previousId, at = now()) {
    const active = runningActivity(at);
    const currentId = active?.activityId ?? null;
    const changes = [];
    let activityId = previousId;
    if (previousId && previousId !== currentId && ids.includes(previousId)) {
      changes.push({
        id: previousId, exit_state: 50, enter_state: 99,
        enter_time: Math.floor(milliseconds(at) / 1000),
        // ExitState decodes the response wrapper while the old state is 50.
        module_exit_data: codec.pack('pb_first_week_goal_back', { info: emptyInfo() })
      });
      activityId = null;
    }
    if (currentId && activityId !== currentId && ids.includes(currentId)) {
      changes.push({
        id: currentId, exit_state: 0, enter_state: 50, enter_time: active.window.start,
        module_enter_data: codec.pack('pb_first_week_goal', loginInfo(active))
      });
      activityId = currentId;
    }
    return { changes, activityId };
  }

  function onlineEnterPush(at = now()) {
    const active = visibleActivity(at);
    if (!active) return null;
    return {
      type: ACTIVITY_PUSH_TYPES.LEGACY_STATE_CHANGE,
      activityId: active.activityId,
      data: codec.pack('pb_act_state_change_back', {
        change_back_data: [{
          id: active.activityId,
          exit_state: 0,
          enter_state: 50,
          enter_time: active.window.start,
          module_exit_data: Buffer.alloc(0),
          module_enter_data: codec.pack('pb_first_week_goal', loginInfo(active))
        }]
      })
    };
  }

  function progressOf(model, task, db = null) {
    try {
      const value = progressForTask
        ? progressForTask({ model, task, codec, gameTables, db })
        : configuredProgress(model, task, codec, gameTables, peakTowerLayer, db);
      const progress = Number(value);
      if (!Number.isSafeInteger(progress) || progress < 0) fail(CODE_UNAVAILABLE, 'First-week goal task progress is invalid');
      return progress;
    } catch (error) {
      fail(CODE_UNAVAILABLE, `First-week goal task progress is unavailable: ${error.message}`);
    }
  }

  function clientClaim(type, input, active) {
    if (input == null || (Array.isArray(input) && input.length === 0)) return { all: true, ids: [] };
    if (!Array.isArray(input) || input.length !== 2 || !input.every(Number.isSafeInteger)) {
      fail(CODE_INVALID, 'Invalid first-week reward arguments');
    }
    const [dayTid, argument] = input;
    const goal = tables.goals.get(dayTid);
    if (!goal || goal.version !== active.version) fail(CODE_INVALID, 'First-week reward day is outside this version');
    if (type === FIRST_WEEK_GOAL_COMMANDS.progress) {
      if (goal.select_count > 0 || goal.selectable_rewards.length > 0) {
        fail(CODE_UNAVAILABLE, 'First-week progress selection is unavailable');
      }
      if (argument !== 0) fail(CODE_INVALID, 'First-week fixed reward selection must be zero');
      return { all: false, ids: [dayTid] };
    }
    if (!goal.task_ids.includes(argument)) fail(CODE_INVALID, 'First-week task does not belong to the requested day');
    return { all: false, ids: [argument] };
  }

  function execute(type, input, { clientRequest = false } = {}) {
    if (type !== FIRST_WEEK_GOAL_COMMANDS.progress && type !== FIRST_WEEK_GOAL_COMMANDS.task) {
      fail(CODE_INVALID, 'Unknown first-week goal command');
    }
    const at = milliseconds(now());
    const active = visibleActivity(at);
    if (!active) fail(CODE_UNAVAILABLE, 'First-week goal activity is not open');
    const goals = tables.goalsByVersion.get(active.version) ?? [];
    const versionTasks = tables.tasksByVersion.get(active.version) ?? new Map();
    const kind = type === FIRST_WEEK_GOAL_COMMANDS.progress ? 'progress' : 'task';
    const requested = clientRequest
      ? clientClaim(type, input, active)
      : requestedIds(input, kind === 'progress' ? 'first-week progress' : 'first-week task');
    const day = activityDay(active, at);
    const taskDays = new Map(goals.flatMap(goal => goal.task_ids.map(id => [id, goal])));
    function taskProgress(model, task, db = null) {
      const goal = taskDays.get(task.tid);
      const taskDay = goal.tid % 100;
      if (taskDay > day) fail(CODE_UNAVAILABLE, 'First-week task day is locked');
      if (taskDay < day && goal.challenge_tasks.includes(task.tid)) {
        fail(CODE_UNAVAILABLE, 'First-week challenge settlement is unavailable for that day');
      }
      return progressOf(model, task, db);
    }
    const taskReached = (task, progress) => gameTables.TaskType.get(task.type)?.reverse
      ? progress <= task.target_count : progress >= task.target_count;
    const allowed = new Set(kind === 'progress' ? goals.map(goal => goal.tid) : versionTasks.keys());
    if (!requested.all) {
      for (const id of requested.ids) if (!allowed.has(id)) fail(CODE_INVALID, `Unknown ${kind} id ${id}`);
    }

    return store.transaction((model, db) => {
      ensureTables(db);
      const roleId = model.state.roleId;
      const already = claimedIds(db, roleId, active.periodKey, kind);
      const taskClaims = claimedIds(db, roleId, active.periodKey, 'task');
      let ids = requested.ids;
      const skipped = [];
      if (requested.all) {
        ids = [...allowed].filter(id => !already.has(id)).filter(id => {
          if (kind === 'progress') {
            const goal = tables.goals.get(id);
            if (goal.select_count > 0 || goal.selectable_rewards.length > 0) return false;
            const score = roleScore(versionTasks, taskClaims, goal.score_tid);
            if (score < goal.need_score) { skipped.push({ id, reason: 'score', progress: score }); return false; }
            return true;
          }
          const task = versionTasks.get(id);
          try {
            const progress = taskProgress(model, task, db);
            if (!taskReached(task, progress)) { skipped.push({ id, reason: 'progress', progress }); return false; }
            return true;
          } catch (error) {
            skipped.push({ id, reason: error instanceof GameError ? error.message : 'progress unavailable' });
            return false;
          }
        });
        if (ids.length === 0) fail(CODE_UNAVAILABLE, `No first-week ${kind} reward is available`);
      }

      if (kind === 'progress') {
        for (const id of ids) {
          if (already.has(id)) fail(CODE_ALREADY_CLAIMED, `First-week progress ${id} was already claimed`);
          const goal = tables.goals.get(id);
          if (goal.select_count > 0 || goal.selectable_rewards.length > 0) {
            fail(CODE_UNAVAILABLE, `First-week progress ${id} requires a selectable award protocol not recovered`);
          }
          const score = roleScore(versionTasks, taskClaims, goal.score_tid);
          if (score < goal.need_score) fail(CODE_UNAVAILABLE, `First-week progress ${id} score is not reached`);
        }
      } else {
        for (const id of ids) {
          if (already.has(id)) fail(CODE_ALREADY_CLAIMED, `First-week task ${id} was already claimed`);
          const task = versionTasks.get(id);
          if (!task) fail(CODE_INVALID, `Unknown first-week task id ${id}`);
          const progress = taskProgress(model, task, db);
          if (!taskReached(task, progress)) fail(CODE_UNAVAILABLE, `First-week task ${id} is not complete`);
        }
      }

      const awards = [];
      for (const id of ids) {
        db.prepare('INSERT INTO first_week_goal_claims VALUES (?,?,?,?,?)')
          .run(roleId, active.periodKey, kind, id, new Date(at).toISOString());
        if (kind === 'progress') awards.push(...tables.goals.get(id).rewards);
        else awards.push(...versionTasks.get(id).award_list);
      }
      const reward = awards.length ? grantResources(model, awards, gameTables, { codec }) : { changes: [] };
      const info = roleInfo(db, roleId, active);
      const data = codec.pack('pb_first_week_goal_back', { info, res: reward });
      const score = roleScore(
        versionTasks,
        claimedIds(db, roleId, active.periodKey, 'task'),
        Number(tables.constants.get(active.version).score)
      );
      log({ event: 'first_week_goal_claimed', roleId, activityId: active.activityId, kind, ids, changes: reward.changes.length });
      return {
        data,
        value: { activityId: active.activityId, version: active.version, periodKey: active.periodKey, kind, ids, skipped, score, changes: reward.changes.length }
      };
    });
  }

  return {
    supports: type => type === FIRST_WEEK_GOAL_COMMANDS.progress || type === FIRST_WEEK_GOAL_COMMANDS.task,
    execute,
    synchronizeLogin,
    legacyChanges,
    onlineEnterPush,
    activityIds,
    isGift: productId => giftGoals.has(Number(productId)),
    validateGiftPurchase,
    giftPurchaseExtra,
    loginPayload: (at = now()) => codec.pack('pb_first_week_goal', loginInfo(runningActivity(at))),
    moduleId: FIRST_WEEK_GOAL_MODULE_ID
  };
}
