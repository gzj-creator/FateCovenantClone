import { sqliteTransaction } from '../storage/sqlite-transaction.mjs';
import { evaluateActivity } from './activity-lifecycle.mjs';
import { GameError } from './hero-progression.mjs';

const DAY = 86400;
const MAX_EPOCH = 4294967295;
export const OPERATIONS_BASELINE = 'gm-schedule';

function integer(value, min, max, message) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) throw new GameError(1, message);
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) throw new GameError(1, message);
  return number;
}

function occurrenceAt(plan, index) {
  const offset = index * plan.repeat_days * DAY;
  return { start: plan.start_at + offset, end: plan.end_at + offset };
}

function inRange(window, from, to) {
  return window.start < to && window.end > from;
}

function operationReason(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 200) throw new GameError(1, '请填写排期原因，最多 200 字');
  return value.trim();
}

export function createActivityScheduleOperations({ store, serverId, calendar, templates, activityStore, now = Date.now }) {
  const at = () => Math.floor(now() / 1000);
  const byId = new Map(templates.map(config => [Number(config.tid), config]));
  let plans;
  let plansByActivity;
  store.inspect(db => db.exec(`CREATE TABLE IF NOT EXISTS gm_activity_schedules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    server_id INTEGER NOT NULL,
    act_id INTEGER NOT NULL,
    start_at INTEGER NOT NULL,
    end_at INTEGER NOT NULL,
    repeat_days INTEGER NOT NULL,
    repeat_count INTEGER NOT NULL,
    reason TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    cancelled_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS gm_activity_schedules_realm ON gm_activity_schedules(server_id,act_id);`));

  function reload() {
    plans = store.inspect(db => db.prepare('SELECT * FROM gm_activity_schedules WHERE server_id=? AND cancelled_at IS NULL').all(serverId));
    plansByActivity = new Map();
    for (const plan of plans) {
      if (!plansByActivity.has(plan.act_id)) plansByActivity.set(plan.act_id, []);
      plansByActivity.get(plan.act_id).push(plan);
    }
  }
  reload();

  function configFor(actId) {
    return byId.get(actId);
  }

  function makeOccurrence(plan, index, config) {
    const { start, end } = occurrenceAt(plan, index);
    const occurrenceId = `${plan.id}/${index + 1}`;
    return {
      start, end, actId: plan.act_id, name: config.ref_name, version: Number(config.version ?? 0),
      planId: plan.id, cycle: index + 1, periodNo: start, occurrenceId, scope: 'server', scopeId: String(serverId),
      instanceKey: `${OPERATIONS_BASELINE}/${serverId}/${occurrenceId}/${start}`, baseline: OPERATIONS_BASELINE,
      stages: [{ stageId: 50, start, end }]
    };
  }

  function active(at, onlyActId = null) {
    const result = [];
    for (const plan of onlyActId == null ? plans : plansByActivity.get(onlyActId) ?? []) {
      if (at < plan.start_at) continue;
      const config = configFor(plan.act_id);
      if (!config || !calendar.isLaunchActivitySelected(plan.act_id)) continue;
      const index = plan.repeat_days ? Math.floor((at - plan.start_at) / (plan.repeat_days * DAY)) : 0;
      if (index >= plan.repeat_count) continue;
      const window = occurrenceAt(plan, index);
      if (at < window.end) result.push(makeOccurrence(plan, index, config));
    }
    return result;
  }

  function stage(occurrence, current) {
    if (current < occurrence.start) return 'scheduled';
    if (current >= occurrence.end || !calendar.isLaunchActivitySelected(occurrence.actId)) return 'closed';
    const row = activityStore.instance(serverId, occurrence.actId, occurrence.periodNo);
    if (row?.settled_at != null) return 'closed';
    const override = activityStore.activeOverride(serverId, occurrence.actId, current, occurrence.periodNo);
    if (override?.kind === 'pause') return 'paused';
    return evaluateActivity({ config: configFor(occurrence.actId), at: current, serverOpenedAt: calendar.serverOpenedAt,
      windowOverride: occurrence, override, ignorePlayerAccess: true }).status;
  }

  function latestFor(actId, current) {
    const config = configFor(actId);
    if (!config) return null;
    let latest = null;
    for (const plan of plansByActivity.get(actId) ?? []) {
      if (current < plan.start_at) continue;
      const index = plan.repeat_days ? Math.min(plan.repeat_count - 1, Math.floor((current - plan.start_at) / (plan.repeat_days * DAY))) : 0;
      const window = occurrenceAt(plan, index);
      if (!latest || window.start > latest.start) latest = makeOccurrence(plan, index, config);
    }
    return latest;
  }

  function windowList(rows, from, to) {
    const events = [];
    for (const plan of rows) {
      const config = configFor(plan.act_id);
      if (!config) continue;
      for (let index = 0; index < plan.repeat_count; index++) {
        if (inRange(occurrenceAt(plan, index), from, to)) events.push(makeOccurrence(plan, index, config));
      }
    }
    return events;
  }

  function due(from, current) {
    const available = plans.filter(plan => calendar.isLaunchActivitySelected(plan.act_id));
    return windowList(available, from, current + 1);
  }

  function view(fromValue, toValue) {
    const from = integer(fromValue, 1, MAX_EPOCH, '无效的日历起始时间');
    const to = integer(toValue, from + 1, Math.min(from + 62 * DAY, MAX_EPOCH), '日历范围最多 62 天');
    const current = at();
    const events = windowList(plans, from, to).map(occurrence => ({ ...occurrence, stage: stage(occurrence, current) }));
    const planIds = new Set(events.map(event => event.planId));
    return {
      templates: [...byId.values()].filter(config => calendar.isLaunchActivitySelected(config.tid))
        .map(config => ({ actId: config.tid, name: config.ref_name, version: config.version })),
      plans: plans.filter(plan => planIds.has(plan.id)),
      events: [...calendar.configuredWindows(from, to), ...events].sort((a, b) => a.start - b.start || a.actId - b.actId),
      server_id: serverId, now: current
    };
  }

  function save(input) {
    const current = at();
    const id = input.id == null ? null : integer(input.id, 1, Number.MAX_SAFE_INTEGER, '无效的排期 ID');
    const actId = integer(input.actId, 1, MAX_EPOCH, '无效的活动 ID');
    const config = configFor(actId);
    if (!config || !calendar.isLaunchActivitySelected(actId)) throw new GameError(1, '请选择本区服支持运营排期的活动版本');
    const start = integer(input.startAt, current + 1, MAX_EPOCH, '开始时间必须晚于当前时间');
    const end = integer(input.endAt, start + 1, MAX_EPOCH, '结束时间必须晚于开始时间');
    const repeatDays = integer(input.repeatDays ?? 0, 0, 365, '重复间隔须为 1 至 365 天');
    const repeatCount = integer(input.repeatCount ?? 1, repeatDays ? 2 : 1, repeatDays ? 120 : 1, '重复排期须为 2 至 120 期');
    if (repeatDays && end - start >= repeatDays * DAY) throw new GameError(1, '活动结束时间须早于下一期开启');
    const reason = operationReason(input.reason);
    const draft = { act_id: actId, start_at: start, end_at: end, repeat_days: repeatDays, repeat_count: repeatCount };
    const last = occurrenceAt(draft, repeatCount - 1);
    if (last.end > MAX_EPOCH) throw new GameError(1, '末期结束时间超出游戏支持范围');

    const row = store.inspect(db => sqliteTransaction(db, () => {
      const before = id == null ? null : checkedPlan(db, id, input.revision);
      if (before && before.start_at <= current) throw new GameError(1, '已开始的排期只能停止后续场次');
      const otherPlans = db.prepare('SELECT * FROM gm_activity_schedules WHERE server_id=? AND cancelled_at IS NULL')
        .all(serverId).filter(plan => plan.id !== id && configFor(plan.act_id)?.type === config.type);
      const plannedWindows = windowList(otherPlans, start, last.end);
      const baseWindows = calendar.configuredWindows(start, last.end).filter(event => event.type === Number(config.type));
      const unavailable = [...plannedWindows, ...baseWindows];
      for (let index = 0; index < repeatCount; index++) {
        const period = makeOccurrence({ ...draft, id: id ?? 0 }, index, config);
        const allowedAt = time => time >= calendar.serverOpenedAt && evaluateActivity({ config, at: time, serverOpenedAt: calendar.serverOpenedAt,
          windowOverride: period, ignorePlayerAccess: true }).status === 'running';
        if (!allowedAt(period.start) || !allowedAt(period.end - 1)) {
          throw new GameError(1, `第 ${index + 1} 期超出活动版本的开服条件`);
        }
        const conflict = unavailable.find(event => inRange(event, period.start, period.end));
        if (conflict) throw new GameError(1, `第 ${index + 1} 期与同类活动 #${conflict.actId} 的窗口重叠`);
      }
      const saved = before
        ? db.prepare(`UPDATE gm_activity_schedules SET act_id=?,start_at=?,end_at=?,repeat_days=?,repeat_count=?,reason=?,
            revision=revision+1 WHERE id=? RETURNING *`).get(actId, start, end, repeatDays, repeatCount, reason, id)
        : db.prepare(`INSERT INTO gm_activity_schedules (server_id,act_id,start_at,end_at,repeat_days,repeat_count,reason)
            VALUES (?,?,?,?,?,?,?) RETURNING *`).get(serverId, actId, start, end, repeatDays, repeatCount, reason);
      activityStore.audit('admin', before ? 'schedule.update' : 'schedule.create', saved.id, before, saved, reason);
      return saved;
    }));
    reload();
    return { plan: row };
  }

  function checkedPlan(db, value, revision) {
    const id = integer(value, 1, Number.MAX_SAFE_INTEGER, '无效的排期 ID');
    const row = db.prepare('SELECT * FROM gm_activity_schedules WHERE server_id=? AND id=? AND cancelled_at IS NULL').get(serverId, id);
    if (!row || row.revision !== Number(revision)) throw new GameError(1, '排期已修改，请刷新日历');
    return row;
  }

  function cancel(input) {
    const current = at();
    const reason = operationReason(input.reason);
    const row = store.inspect(db => sqliteTransaction(db, () => {
      const before = checkedPlan(db, input.id, input.revision);
      let updated;
      if (before.start_at > current) {
        updated = db.prepare('UPDATE gm_activity_schedules SET cancelled_at=?,revision=revision+1 WHERE id=? RETURNING *')
          .get(current, before.id);
      } else {
        const cycles = before.repeat_days ? Math.floor((current - before.start_at) / (before.repeat_days * DAY)) + 1 : 1;
        if (cycles >= before.repeat_count) throw new GameError(1, '该排期没有尚未开始的场次');
        updated = db.prepare('UPDATE gm_activity_schedules SET repeat_count=?,revision=revision+1 WHERE id=? RETURNING *')
          .get(cycles, before.id);
      }
      activityStore.audit('admin', 'schedule.cancel', updated.id, before, updated, reason);
      return updated;
    }));
    reload();
    return { plan: row };
  }

  return { active, occurrenceFor: (actId, current = at()) => active(current, Number(actId))[0] ?? null, latestFor, stage, due, view, save, cancel };
}
