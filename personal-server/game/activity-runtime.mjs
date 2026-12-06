import { serverDayNumber } from './activity-calendar.mjs';
import { activityGate, applyOverride, evaluateActivity } from './activity-lifecycle.mjs';
import { applyActivityRuntimeLoginView } from './activity-online-sync.mjs';
import { OPERATIONS_BASELINE } from './activity-schedule-operations.mjs';
import { FIRST_WEEK_GOAL_ACTIVITY_FUNC, FIRST_WEEK_GOAL_FEATURE_ID } from './first-week-goal-service.mjs';
import { sqliteTransaction } from '../storage/sqlite-transaction.mjs';

function seconds(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return number > 100000000000 ? Math.floor(number / 1000) : Math.floor(number);
}

function activityIds(activity) {
  return [...new Set([
    ...(activity?.act_list ?? []).map(entry => Number(entry?.state_data?.act_id)),
    ...(activity?.act_parallel_list ?? []).flatMap(group => (group?.states_data ?? []).map(state => Number(state?.act_id)))
  ].filter(id => Number.isSafeInteger(id) && id > 0))];
}

export function createActivityRuntime({
  store, calendar, tables, activityStore, featureService = null,
  now = Date.now, logger = () => {}, onSettle = null, onStageChanged = null
}) {
  if (!store?.inspect) throw new TypeError('store.inspect is required');
  if (!activityStore?.upsertInstance) throw new TypeError('activityStore is required');
  const clock = () => Math.floor(Number(now()) / 1000);
  const log = event => { try { logger(event); } catch {} };
  let lastTick = 0;
  const reportedSettleFailures = new Map();
  const configFor = actId => tables?.ActFrameAct?.get(Number(actId)) ?? tables?.Activity?.get(Number(actId)) ?? null;
  const serverId = () => {
    if (Number.isSafeInteger(store.serverId) && store.serverId > 0) return store.serverId;
    try { return Number(store.read().state.serverId ?? 1); } catch {
      return Number(store.inspect(db => db.prepare('SELECT server_id FROM roles LIMIT 1').get()?.server_id) ?? 1);
    }
  };

  function evaluate(actId, at, {
    activity = null, window = null, funOpen = null, role = null, override = null,
    ignorePlayerAccess = false
  } = {}) {
    const config = configFor(actId);
    if (!config) return { status: 'closed', visible: false, reason: 'missing_config' };
    if (calendar.isLaunchActivitySelected?.(actId) === false) {
      return { status: 'closed', visible: false, reason: 'superseded_launch_version' };
    }
    const effectiveWindow = window ?? calendar.windowFor?.(actId, activity, at) ?? null;
    const functionId = config.type != null
      ? tables?.ActFrameType?.get(Number(config.type))?.func_open
      : tables?.ActivityFunc?.has?.(Number(config.func))
        ? Number(tables.ActivityFunc.get(Number(config.func)).func_open ?? 0)
        : Number(config.func) === FIRST_WEEK_GOAL_ACTIVITY_FUNC
          ? FIRST_WEEK_GOAL_FEATURE_ID
          : undefined;
    return evaluateActivity({
      config,
      at,
      serverOpenedAt: calendar.serverOpenedAt,
      activityReferenceOpenedAt: calendar.activityReferenceOpenedAt,
      windowOverride: effectiveWindow,
      functionId,
      override,
      funOpen,
      role,
      ignorePlayerAccess
    });
  }

  function instanceFor(actId, periodNo) {
    return activityStore.instance(serverId(), Number(actId), Number(periodNo));
  }

  function observeManaged(srv, occurrence) {
    if (activityStore.instance(srv, occurrence.actId, occurrence.periodNo)) return;
    activityStore.observeInstance({
      ...occurrence, serverId: srv, family: String(configFor(occurrence.actId).type),
      previewAt: occurrence.start, openAt: occurrence.start, closeAt: occurrence.end,
      showUntil: occurrence.end, stage: 'scheduled'
    });
  }

  // Persist the windows that module 92 is about to send. This is deliberately
  // write-only with respect to login: the existing calendar still decides which
  // rows the captured client accepts, while the instance table gives the
  // scheduler a durable target for later stage changes.
  function synchronizeLogin(activity, at = clock(), {
    // all-open is an explicit replay/test mode: retain every activity row and
    // do not turn unrelated function-lock gaps into 400+ pause markers.
    ignorePlayerAccess = calendar?.mode === 'all-open'
  } = {}) {
    const srv = serverId();
    const model = store.read();
    const role = { ...model.role, createDay: Number(model.role?.createDay ?? 1) };
    const open = featureService?.openIds ? featureService.openIds() : null;
    const changed = [];
    const allOpen = calendar?.mode === 'all-open';
    for (const actId of activityIds(activity)) {
      if (calendar.isLaunchActivitySelected?.(actId) === false) continue;
      const config = configFor(actId);
      if (!config) continue;
      const occurrence = calendar.occurrenceFor?.(actId, at) ?? null;
      let window = occurrence ?? calendar.windowFor?.(actId, activity, at) ?? null;
      if (allOpen) {
        const start = Number(window?.start);
        const end = Number(window?.end);
        window = Number.isSafeInteger(start) && start > 0 && start <= at
          ? { start, end: Number.isSafeInteger(end) && end > at ? end : at + 365 * 86400 }
          : { start: at, end: at + 365 * 86400 };
        const periodNo = Math.max(1, serverDayNumber(calendar.serverOpenedAt, window.start));
        activityStore.observeInstance({
          serverId: srv, actId, periodNo, family: String(config.type ?? config.func ?? ''),
          previewAt: window.start, openAt: window.start, closeAt: window.end,
          showUntil: window.end, stage: 'running', parentActId: Number(config.parent_act_id) || null,
          baseline: occurrence?.baseline, scope: occurrence?.scope, scopeId: occurrence?.scopeId,
          actVersion: occurrence?.version, occurrenceId: occurrence?.occurrenceId,
          instanceKey: occurrence?.instanceKey, group: occurrence?.group, stages: occurrence?.stages
        });
        changed.push({
          actId, periodNo, stage: 'running', timelineStage: 'running', reason: null,
          visible: true, stateId: 50, stateStart: window.start, window, stages: occurrence?.stages ?? null,
          occurrence: occurrence ? {
            baseline: occurrence.baseline, scope: occurrence.scope, scopeId: occurrence.scopeId,
            version: occurrence.version, occurrenceId: occurrence.occurrenceId,
            instanceKey: occurrence.instanceKey, group: occurrence.group
          } : null
        });
        continue;
      }
      if (!window) continue;
      const managed = occurrence?.baseline === OPERATIONS_BASELINE;
      const override = activityStore.activeOverride?.(srv, actId, at, managed ? occurrence.periodNo : null) ?? null;
      // Server lifecycle and per-role access are separate concerns. A low-level
      // role must not roll a server-wide instance back to `closed`, and a
      // function lock is presented through pause state instead of deleting the
      // surrounding activity protocol container.
      const timeline = evaluate(actId, at, {
        activity, window, override, ignorePlayerAccess: true
      });
      const access = evaluate(actId, at, {
        activity, window, funOpen: open, role, override, ignorePlayerAccess
      });
      const periodNo = Number(occurrence?.periodNo)
        || Math.max(1, serverDayNumber(calendar.serverOpenedAt, window.start));
      const effectiveWindow = timeline.window ?? access.window ?? window;
      const stageWindows = Array.isArray(timeline.stages)
        ? timeline.stages
        : Array.isArray(occurrence?.stages) ? occurrence.stages : null;
      if (managed) observeManaged(srv, occurrence);
      else activityStore.observeInstance({
        serverId: srv, actId, periodNo, family: String(config.type ?? config.func ?? ''),
        previewAt: effectiveWindow.start, openAt: effectiveWindow.start, closeAt: effectiveWindow.end,
        showUntil: effectiveWindow.end, stage: timeline.status, parentActId: occurrence?.parentActId ?? null,
        baseline: occurrence?.baseline, scope: occurrence?.scope, scopeId: occurrence?.scopeId,
        actVersion: occurrence?.version, occurrenceId: occurrence?.occurrenceId,
        instanceKey: occurrence?.instanceKey, group: occurrence?.group, stages: stageWindows
      });
      const stateStart = Number(access.start ?? effectiveWindow.start);
      changed.push({
        actId,
        periodNo,
        stage: access.status,
        timelineStage: timeline.status,
        reason: access.reason ?? null,
        visible: access.visible === true,
        stateId: Number(access.stateId) || null,
        stateStart: Number.isSafeInteger(stateStart) && stateStart > 0 ? stateStart : null,
        window: { start: Number(effectiveWindow.start), end: Number(effectiveWindow.end) },
        stages: stageWindows,
        occurrence: occurrence ? {
          baseline: occurrence.baseline, scope: occurrence.scope, scopeId: occurrence.scopeId,
          version: occurrence.version, occurrenceId: occurrence.occurrenceId,
          instanceKey: occurrence.instanceKey, group: occurrence.group
        } : null
      });
    }
    return changed;
  }

  // The scheduler calls this every minute. A row created at login keeps its
  // period; stage changes only advance it and settlement is keyed by the
  // activity/period pair so a restart cannot apply the same closure twice.
  function tick(at = clock()) {
    const srv = serverId();
    const changes = [];
    for (const occurrence of calendar.managedOccurrencesDue?.(Math.min(lastTick, at), at) ?? []) observeManaged(srv, occurrence);
    for (const row of activityStore.listInstances(srv)) {
      if (calendar.isLaunchActivitySelected?.(row.act_id) === false) {
        // Retire the stale projection. Its original window, settlement marker
        // and player ledger remain available for historical receipts.
        if (row.stage !== 'closed') {
          activityStore.setStage(srv, row.act_id, row.period_no, 'closed', row.settled_at);
          activityStore.audit('scheduler', 'activity.stage', `${srv}:${row.act_id}:${row.period_no}`,
            { stage: row.stage }, { stage: 'closed', reason: 'superseded_launch_version' }, 'launch activity selection');
        }
        continue;
      }
      if (row.show_until == null && row.close_at == null) continue;
      const managed = row.baseline === OPERATIONS_BASELINE;
      if (managed && row.settled_at != null) continue;
      const currentOccurrence = calendar.occurrenceFor?.(Number(row.act_id), at) ?? null;
      const occurrence = managed || currentOccurrence?.baseline === OPERATIONS_BASELINE ? null : currentOccurrence;
      let storedStages = [];
      try { storedStages = JSON.parse(row.stage_windows_json ?? '[]'); } catch {}
      const window = occurrence ?? {
        start: Number(row.open_at ?? row.preview_at),
        end: Number(row.show_until ?? row.close_at),
        ...(Array.isArray(storedStages) && storedStages.length ? { stages: storedStages } : {})
      };
      if (!(window.start > 0 && window.end > window.start)) continue;
      const override = activityStore.activeOverride?.(srv, Number(row.act_id), at, managed ? row.period_no : null) ?? null;
      // Pause and force-close are visibility switches, not lifecycle closure.
      // Keep the running instance intact so progress survives resume.
      const paused = override?.kind === 'pause' || override?.kind === 'force_close';
      if (paused && !managed) continue;
      const result = evaluate(Number(row.act_id), at, { window, override, ignorePlayerAccess: true });
      const nextStage = paused && at < window.end ? 'paused' : result.status;
      if (nextStage === row.stage) continue;
      const previous = row.stage;
      const change = {
        serverId: srv,
        actId: Number(row.act_id), periodNo: Number(row.period_no), from: previous,
        to: nextStage, at: Number(at),
        window: { start: Number(window.start), end: Number(window.end) },
        stages: result.stages ?? occurrence?.stages ?? storedStages,
        occurrenceId: row.occurrence_id ?? occurrence?.occurrenceId ?? null,
        instanceKey: row.instance_key ?? occurrence?.instanceKey ?? null,
        ...(managed ? { baseline: row.baseline } : {})
      };
      if (!managed && previous === 'running' && nextStage !== 'running'
        && !activityStore.settlementDone(srv, row.act_id, row.period_no, 0, 'lifecycle')) {
        const failureKey = `${srv}:${change.actId}:${change.periodNo}`;
        try { onSettle?.({ ...change, row: result }); } catch (error) {
          // Keep the instance in running so the next scheduler tick retries. A
          // failed backup or settlement must never advance the visible stage.
          // Deduplicate repeated identical failure messages so an unproven
          // family does not flood events.jsonl on every scheduler tick.
          if (reportedSettleFailures.get(failureKey) !== error.message) {
            reportedSettleFailures.set(failureKey, error.message);
            log({ event: 'activity_settle_failed', actId: change.actId, periodNo: change.periodNo, message: error.message });
          }
          continue;
        }
        reportedSettleFailures.delete(failureKey);
        activityStore.markSettlement(srv, row.act_id, row.period_no, 0, 'lifecycle');
      }
      function recordTransition(db) {
        if (managed && nextStage === 'closed') activityStore.markSettlement(srv, row.act_id, row.period_no, 0, 'lifecycle', db);
        activityStore.setStage(srv, row.act_id, row.period_no, nextStage, nextStage === 'closed' ? at : null, result.stages ?? null);
        activityStore.audit('scheduler', 'activity.stage', `${srv}:${row.act_id}:${row.period_no}`,
          { stage: previous }, { stage: nextStage, reason: result.reason ?? null }, 'activity lifecycle');
      }
      if (managed) store.inspect(db => sqliteTransaction(db, recordTransition));
      else recordTransition();
      changes.push(change);
      log({ event: 'activity_stage_changed', ...change });
      try { onStageChanged?.(change); } catch (error) { log({ event: 'activity_stage_callback_failed', message: error.message }); }
    }
    lastTick = at;
    return changes;
  }

  function gate(actId, need, at = clock()) {
    if (calendar.isLaunchActivitySelected?.(actId) === false) return false;
    const occurrence = calendar.occurrenceFor?.(Number(actId), at);
    if (occurrence?.baseline === OPERATIONS_BASELINE) {
      return calendar.isActivityRunning(actId, null, null, at) && activityGate('running', need);
    }
    const row = activityStore.latestConfiguredInstance(serverId(), Number(actId));
    if (!row) return false;
    const override = activityStore.activeOverride?.(serverId(), Number(actId), at) ?? null;
    if (override?.kind === 'pause' || override?.kind === 'force_close') return false;
    const base = row.open_at != null && row.show_until != null
      ? { start: Number(row.open_at), end: Number(row.show_until) }
      : null;
    const resolved = applyOverride(base, override, at);
    if (resolved.closed || !resolved.window) return false;
    if (resolved.window.start > at || at >= resolved.window.end) return false;
    return activityGate(row.stage, need);
  }

  function applyLoginVisibility(activity, states) {
    return applyActivityRuntimeLoginView(activity, states);
  }

  return { synchronizeLogin, applyLoginVisibility, tick, gate, evaluate, instanceFor };
}
