import { DEFAULT_RESET_HOUR, gameDay, serverDay } from './time.mjs';
import { activityClientStageId } from './activity-online-sync.mjs';
import { isSupersededLaunchActivity, SELECTED_LAUNCH_ACTIVITY_IDS } from '../config/activity-launch-versions.mjs';
import { isRetiredHeroActivity } from '../config/retired-heroes.mjs';

const DAY_SECONDS = 86400;
const FISHING_ACT_FIRST = 1074001;
const FISHING_ACT_LAST = 1074011;
const ALL_OPEN_LOGIN_WINDOW_SECONDS = 365 * DAY_SECONDS;
const DREAM_HOUSE_ACT_TYPE = 1085;
const DREAM_HOUSE_NEW_SERVER_OPEN_DAY = 8;
const DREAM_HOUSE_OLD_SERVER_OPEN_DAY = 29;

function seconds(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return number > 100000000000 ? Math.floor(number / 1000) : Math.floor(number);
}

export function dayZero(value, options = {}) {
  const resetHour = Number(options.resetHour ?? DEFAULT_RESET_HOUR);
  if (!Number.isInteger(resetHour) || resetHour < 0 || resetHour > 23) {
    throw new Error('resetHour must be an integer between 0 and 23');
  }
  return gameDay(seconds(value), options) - resetHour * 3600;
}

export function serverDayNumber(serverOpenedAt, at) {
  return serverDay(seconds(serverOpenedAt), seconds(at));
}

function activityConfig(tables, actId) {
  return tables?.ActFrameAct?.get(actId) ?? tables?.Activity?.get(actId) ?? null;
}

function serverEligibility(config, serverOpenedAt, at) {
  if (!config) return true;
  const minimumDay = Math.max(0, Number(config.join_server_day) || 0);
  if (minimumDay > 0 && serverDayNumber(serverOpenedAt, at) < minimumDay) return false;

  // Dream House has two release paths. A relative/windowed row is the current
  // new-server activity and opens on server day 8; the absolute world-time row
  // is the old-server period and requires server day 29. The table also keeps
  // older relative generations with refer_day=1, so their own start day is not
  // enough to decide eligibility for this family.
  if (Number(config.type) === DREAM_HOUSE_ACT_TYPE) {
    const releaseDay = seconds(config.world_time) > 0
      ? DREAM_HOUSE_OLD_SERVER_OPEN_DAY
      : DREAM_HOUSE_NEW_SERVER_OPEN_DAY;
    if (serverDayNumber(serverOpenedAt, at) < releaseDay) return false;
  }

  // server_day_limit is the oldest server age for which this row is valid
  // (for example the *_7日 and *_29日 variants). Treating it as a minimum
  // delayed day-16 activities such as 1102010 until day 29 and made them
  // expire before they could ever run.
  const maximumDay = Math.max(0, Number(config.server_day_limit) || 0);
  if (maximumDay > 0 && serverDayNumber(serverOpenedAt, at) > maximumDay) return false;

  const openedAt = seconds(serverOpenedAt);
  const minimumOpenTime = seconds(config.server_mini_open_limited);
  const maximumOpenTime = seconds(config.server_max_open_limited);
  if (minimumOpenTime > 0 && openedAt < minimumOpenTime) return false;
  if (maximumOpenTime > 0 && openedAt > maximumOpenTime) return false;
  return true;
}

function customActivity(activity, actId) {
  return (activity?.act_custom_list ?? []).find(row => Number(row.act_id) === actId) ?? null;
}

// Legacy HundredDraw is the one schedule family whose captured parent custom
// window is authoritative: its ActivityTable row starts at 05:00, while the
// live event is deliberately opened at server launch and owns 182/184 child
// rows through the HundredDraw version table.
function usesLegacyCustomWindow(config) {
  return Number(config?.func) === 20 && config?.type == null;
}

export function activityDurationDays(config, fallback = 1) {
  const raw = config?.duration_day;
  if (raw == null || raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

function isCustomRunning(custom, at) {
  if (!custom) return null;
  const start = Number(custom.start_time) || 0;
  const end = Number(custom.end_time) || 0;
  if (start > 0 && at < start) return false;
  if (end > 0 && at >= end) return false;
  return true;
}

function recurringAllOpenWindow(startValue, endValue, at) {
  const start = seconds(startValue);
  const end = seconds(endValue);
  if (!(start > 0 && end > start) || !Number.isSafeInteger(at)) return null;
  const duration = end - start;
  const cycle = Math.floor((at - start) / duration);
  const cycleStart = start + cycle * duration;
  return { start: cycleStart, end: cycleStart + duration };
}

function alignedAllOpenWindow(configuredWindow, at) {
  if (!configuredWindow) return null;
  const start = seconds(configuredWindow.start);
  const end = seconds(configuredWindow.end);
  if (!(start > 0 && end > start) || !Number.isSafeInteger(at)) return null;

  // ActivityTimeUtil derives the table state end from the start day, while the
  // custom period separately decides whether the activity is open. Repeating
  // an arbitrary captured start can put that derived end before the custom end;
  // once login passes it, module 92 aborts with "Time Config Error". Keep the
  // table-defined time-of-day phase and move the full period to the current day.
  const phase = start - dayZero(start);
  let currentStart = dayZero(at) + phase;
  if (currentStart > at) currentStart -= DAY_SECONDS;
  const window = { start: currentStart, end: currentStart + end - start };
  return at >= window.start && at < window.end ? window : null;
}

function sameAllOpenActivityBatch(left, right) {
  if (!left || !right) return false;
  const worldTime = seconds(left.world_time);
  return worldTime > 0
    && seconds(right.world_time) === worldTime
    && activityDurationDays(left) === activityDurationDays(right)
    && (Number(left.end_time) || 0) === (Number(right.end_time) || 0)
    && (Number(left.server_day_limit) || 0) === (Number(right.server_day_limit) || 0);
}

export function activityWindow(config, serverOpenedAt, activityReferenceOpenedAt = null, windowPolicy = 'absolute') {
  if (!config) return null;
  if (!['absolute', 'rebase'].includes(windowPolicy)) throw new Error(`Unsupported activity window policy: ${windowPolicy}`);
  const durationDays = activityDurationDays(config);
  const endTime = Number(config.end_time) || 0;
  const worldTime = seconds(config.world_time);
  const relativeDay = Number(config.refer_day ?? config.server_day ?? 0);
  const relativeStart = Number(config.refer_start_time ?? config.server_start_time ?? 0);

  if (worldTime > 0) {
    const worldDayBegin = gameDay(worldTime);
    const configuredEnd = dayZero(worldDayBegin + durationDays * DAY_SECONDS) + endTime;
    if (windowPolicy === 'rebase') {
      const referenceOpenedAt = seconds(activityReferenceOpenedAt);
      const targetOpenedAt = seconds(serverOpenedAt);
      if (referenceOpenedAt > 0 && targetOpenedAt > 0) {
        const offset = targetOpenedAt - referenceOpenedAt;
        return {
          start: worldTime + offset,
          end: configuredEnd + offset,
          kind: 'server-relative-world'
        };
      }
    }
    return {
      start: worldTime,
      end: configuredEnd,
      kind: 'world-time'
    };
  }

  if (relativeDay > 0) {
    if (!seconds(serverOpenedAt)) return null;
    const firstDayBegin = gameDay(serverOpenedAt) + (relativeDay - 1) * DAY_SECONDS;
    return {
      start: dayZero(firstDayBegin) + relativeStart,
      end: dayZero(firstDayBegin + durationDays * DAY_SECONDS) + endTime,
      kind: 'server-day'
    };
  }

  if (relativeStart > 0 && seconds(serverOpenedAt)) {
    const firstDayBegin = gameDay(serverOpenedAt);
    return {
      start: dayZero(firstDayBegin) + relativeStart,
      end: dayZero(firstDayBegin + durationDays * DAY_SECONDS) + endTime,
      kind: 'server-time'
    };
  }

  return null;
}

// ActFrame supplies stage ids and their duration/end-time columns independently
// of the legacy Activity state_end_day array. Recreate Activity.GetStageTime in
// original array order; sorting or treating stage ids as ordinary indexes gives
// different boundaries for 51..55 and for short display stages.
export function activityStageWindows(config, window) {
  // A server-supplied stage_time_list is authoritative even when the static
  // fallback arrays are incomplete. Normalize and validate only that list.
  if (Array.isArray(window?.stages) && window.stages.length) {
    const stages = window.stages.map(stage => ({
      stageId: Number(stage?.stageId),
      start: seconds(stage?.start),
      end: seconds(stage?.end)
    }));
    if (stages.some(stage => !Number.isSafeInteger(stage.stageId) || stage.stageId <= 0
      || !(stage.start > 0) || !(stage.end >= stage.start))) {
      return { stages: null, reason: 'invalid_stage_config' };
    }
    return { stages, reason: null };
  }
  const hasActFrameStages = Array.isArray(config?.stage) && config.stage.length > 0;
  const hasLegacyStages = !hasActFrameStages
    && Array.isArray(config?.state) && config.state.length > 0
    && Array.isArray(config?.state_end_day) && config.state_end_day.length === config.state.length
    && Array.isArray(config?.state_end_time) && config.state_end_time.length === config.state.length;
  const stageIds = hasActFrameStages ? config.stage : (hasLegacyStages ? config.state : []);
  if (!stageIds.length) return null;
  const durations = hasActFrameStages
    ? (Array.isArray(config?.stage_duration_day) ? config.stage_duration_day : null)
    : config.state_end_day;
  const endTimes = hasActFrameStages
    ? (Array.isArray(config?.stage_end_time) ? config.stage_end_time : null)
    : config.state_end_time;
  const start = seconds(window?.start);
  if (!(start > 0) || !durations || !endTimes
    || durations.length !== stageIds.length || endTimes.length !== stageIds.length) {
    return { stages: null, reason: 'invalid_stage_config' };
  }
  const normalizedIds = stageIds.map(Number);
  const normalizedDurations = durations.map(Number);
  const normalizedEndTimes = endTimes.map(Number);
  if (normalizedIds.some(id => !Number.isSafeInteger(id) || id <= 0)
    || normalizedDurations.some(days => !Number.isSafeInteger(days) || days < 0)
    || normalizedEndTimes.some(endTime => !Number.isSafeInteger(endTime) || endTime < 0)) {
    return { stages: null, reason: 'invalid_stage_config' };
  }
  const stages = normalizedIds.map(stageId => {
    let previousDays = 0;
    let previousEndTime = 0;
    let currentDays = 0;
    let currentEndTime = 0;
    for (let index = 0; index < normalizedIds.length; index += 1) {
      const configuredStage = normalizedIds[index];
      if (stageId < configuredStage) break;
      if (configuredStage < stageId) {
        previousDays += normalizedDurations[index];
        previousEndTime = normalizedEndTimes[index];
      } else {
        currentDays = normalizedDurations[index];
        currentEndTime = normalizedEndTimes[index];
      }
    }
    let stageStart = start + previousDays * DAY_SECONDS;
    if (previousEndTime > 0) stageStart = dayZero(stageStart) + previousEndTime;
    const stageEnd = dayZero(stageStart + currentDays * DAY_SECONDS) + currentEndTime;
    return { stageId, start: stageStart, end: stageEnd };
  });
  if (stages.some(stage => stage.end < stage.start)) {
    return { stages: null, reason: 'invalid_stage_config' };
  }
  if (window?.kind === 'override-extend' && seconds(window?.end) > stages.at(-1).end) {
    stages[stages.length - 1] = { ...stages.at(-1), end: seconds(window.end) };
  }
  return { stages, reason: null };
}

export function createActivityCalendar({
  tables,
  serverOpenedAt,
  activityReferenceOpenedAt = null,
  activityWindowAnchor = null,
  activityWindowsAlreadyRebased = false,
  windowPolicy = 'absolute',
  mode = 'schedule',
  explicitOccurrences = [],
  operationsSchedule = null,
  currentFishingActivityId,
  now = Date.now
}) {
  const openedAt = seconds(serverOpenedAt);
  if (!openedAt) throw new Error('A valid server opening time is required');
  const referenceOpenedAt = seconds(activityReferenceOpenedAt);
  const storedWindowAnchor = seconds(activityWindowAnchor) || referenceOpenedAt;
  if (!['absolute', 'rebase'].includes(windowPolicy)) throw new Error(`Unsupported activity window policy: ${windowPolicy}`);
  if (typeof activityWindowsAlreadyRebased !== 'boolean') {
    throw new Error('activityWindowsAlreadyRebased must be a boolean');
  }
  const normalizedCustomWindows = new WeakSet();
  if (!['schedule', 'all-open'].includes(mode)) throw new Error(`Unsupported activity calendar mode: ${mode}`);
  const useLaunchVersions = mode === 'schedule' && windowPolicy === 'absolute';
  const isLaunchActivitySelected = id => !isRetiredHeroActivity(id) && (!useLaunchVersions || !isSupersededLaunchActivity(id));
  const actFrameShopCandidates = [];
  for (const [id, candidate] of tables?.ActFrameAct ?? []) {
    const t = Number(candidate?.type);
    if (t === 182 || t === 184) actFrameShopCandidates.push([Number(id), candidate]);
  }
  if (!Array.isArray(explicitOccurrences)) throw new Error('explicitOccurrences must be an array');
  const currentSeconds = () => seconds(now());
  const explicitById = new Map();
  const explicitByKey = new Set();
  for (const occurrence of explicitOccurrences) {
    const actId = Number(occurrence?.actId);
    const start = seconds(occurrence?.start);
    const end = seconds(occurrence?.end);
    const occurrenceId = String(occurrence?.occurrenceId ?? '').trim();
    const instanceKey = String(occurrence?.instanceKey ?? '').trim();
    if (!Number.isSafeInteger(actId) || actId <= 0) throw new Error('Explicit occurrence actId is invalid');
    if (!(start > 0 && end > start)) throw new Error(`Explicit occurrence ${occurrenceId || actId} has an invalid window`);
    if (!occurrenceId || !instanceKey) throw new Error(`Explicit occurrence ${actId} is missing its identity`);
    if (explicitByKey.has(instanceKey)) throw new Error(`Duplicate explicit occurrence key ${instanceKey}`);
    explicitByKey.add(instanceKey);
    const normalized = Object.freeze({
      ...structuredClone(occurrence),
      actId,
      start,
      end,
      occurrenceId,
      instanceKey,
      explicitOccurrence: true,
      kind: 'explicit-occurrence',
      stages: Object.freeze((occurrence.stages ?? [{ stageId: 50, start, end, source: 'explicit-whole-window' }])
        .map(stage => Object.freeze({
          ...stage,
          stageId: Number(stage.stageId),
          start: seconds(stage.start),
          end: seconds(stage.end)
        }))
        .filter(stage => stage.stageId > 0 && stage.end > stage.start))
    });
    if (!normalized.stages.length || normalized.stages.at(-1).end !== end) {
      throw new Error(`Explicit occurrence ${occurrenceId} stages do not close on the overall end`);
    }
    const list = explicitById.get(actId) ?? [];
    list.push(normalized);
    explicitById.set(actId, list);
  }
  for (const list of explicitById.values()) list.sort((left, right) => left.start - right.start || left.instanceKey.localeCompare(right.instanceKey));
  const explicitOccurrenceFor = (actId, at = currentSeconds()) => {
    const list = explicitById.get(Number(actId));
    if (!list?.length) return null;
    const current = seconds(at);
    return list.find(occurrence => current >= occurrence.start && current < occurrence.end)
      ?? [...list].reverse().find(occurrence => occurrence.start <= current)
      ?? list[0];
  };
  const managedOccurrenceFor = (actId, at) => operationsSchedule?.()?.occurrenceFor(actId, at) ?? null;
  const managedFeatureId = actId => {
    const config = tables?.ActFrameAct?.get(Number(actId));
    return Number(tables?.ActFrameType?.get(Number(config?.type))?.func_open) || 0;
  };

  function managedAppearance(actId, at) {
    const ops = operationsSchedule?.();
    const occurrence = ops?.latestFor(Number(actId), at);
    if (!occurrence) return null;
    const standard = explicitOccurrenceFor(actId, at) ?? activityWindow(activityConfig(tables, Number(actId)), openedAt, referenceOpenedAt, windowPolicy);
    if (standard && at >= standard.start && at < standard.end) return null;
    return { ...occurrence, running: ops.stage(occurrence, at) === 'running' };
  }
  const configuredFishingIds = () => {
    const result = [];
    for (let actId = FISHING_ACT_FIRST; actId <= FISHING_ACT_LAST; actId++) {
      if (activityConfig(tables, actId)) result.push(actId);
    }
    return result;
  };
  const allOpenFishingActivityId = mode === 'all-open'
    ? Number(currentFishingActivityId ?? configuredFishingIds().at(-1))
    : null;
  if (mode === 'all-open') {
    if (!Number.isSafeInteger(allOpenFishingActivityId) || allOpenFishingActivityId < FISHING_ACT_FIRST || allOpenFishingActivityId > FISHING_ACT_LAST) {
      throw new Error('An all-open activity calendar requires a supported currentFishingActivityId');
    }
    if (!activityConfig(tables, allOpenFishingActivityId)) throw new Error(`Fishing activity ${allOpenFishingActivityId} is not configured`);
  }

  // The current new-server Dream House chain uses weekly generations at days
  // 8/15/22. Older rows with refer_day=1 remain in the shipped table but must
  // not steal the entry. Select the newest eligible day-8+ generation and keep
  // the 00:00-05:00 boundary closed instead of falling back to an old row.
  const dreamHouseGenerations = [...(tables?.ActFrameAct ?? [])]
    .map(([actId, config]) => ({
      actId: Number(actId),
      config,
      version: Number(config?.version ?? actId)
    }))
    .filter(row => Number.isSafeInteger(row.actId) && row.actId > 0
      && Number(row.config?.type) === 1085
      && !(seconds(row.config?.world_time) > 0)
      && Number(row.config?.refer_day) >= DREAM_HOUSE_NEW_SERVER_OPEN_DAY)
    .sort((left, right) => left.version - right.version || left.actId - right.actId);
  const selectedDreamHouseGeneration = at => {
    const currentDay = serverDayNumber(openedAt, at);
    return dreamHouseGenerations.filter(row => currentDay >= Number(row.config.refer_day)
      && serverEligibility(row.config, openedAt, at)).at(-1)?.actId ?? null;
  };
  const isSelectedActFrameGeneration = (actId, config, at) => {
    if (Number(config?.type) !== 1085 || seconds(config?.world_time) > 0 || !(Number(config?.refer_day) > 0)) return true;
    return selectedDreamHouseGeneration(at) === Number(actId);
  };

  function isScheduledActivity(actId, stateData, activity, at) {
    const id = Number(actId);
    if (!Number.isSafeInteger(id) || id <= 0) return false;
    if (!isLaunchActivitySelected(id)) return false;
    if (at < openedAt) return false;
    if (stateData && Number(stateData.cur_state_id ?? 50) !== 50) return false;

    const config = activityConfig(tables, id);
    const explicit = explicitOccurrenceFor(id, at);
    if (config && !explicit?.bypassServerLimits && !serverEligibility(config, openedAt, at)) return false;
    if (config && !isSelectedActFrameGeneration(id, config, at)) return false;
    const managed = managedAppearance(id, at);
    if (managed) return managed.running;
    if (config || customActivity(activity, id)) {
      const window = scheduledWindow(id, activity, at);
      if (window) return at >= window.start && at < window.end;
    }
    if (config) return false;
    return Number(stateData?.cur_state_id ?? 50) === 50;
  }

  function scheduledWindow(actId, activity, at = currentSeconds()) {
    const id = Number(actId);
    const managed = managedOccurrenceFor(id, at);
    if (managed) return managed;
    const explicit = explicitOccurrenceFor(id, at);
    if (explicit) return explicit;
    const config = activityConfig(tables, id);
    const custom = customActivity(activity, id);
    let customWindow = null;
    if (custom) {
      const start = Number(custom.start_time) || 0;
      const end = Number(custom.end_time) || 0;
      if (start > 0 && end > start) {
        const alreadyRebased = activityWindowsAlreadyRebased || normalizedCustomWindows.has(custom);
        const adjustment = windowPolicy === 'rebase' && !alreadyRebased ? openedAt - storedWindowAnchor : 0;
        customWindow = {
          start: start + adjustment,
          end: end + adjustment,
          kind: windowPolicy === 'absolute' ? 'custom' : alreadyRebased ? 'server-relative-custom' : 'rebase-custom'
        };
      }
    }
    // A captured custom row belongs to the server instance that produced it.
    // In formal absolute scheduling it must not replace a relative table
    // window or keep an old legacy activity alive. Explicit replay is allowed
    // to preserve that captured instance through the rebase policy.
    if (config && usesLegacyCustomWindow(config) && customWindow && windowPolicy === 'rebase') {
      return customWindow;
    }
    if (config) {
      const window = activityWindow(config, openedAt, referenceOpenedAt, windowPolicy);
      if (window) return window;
    }
    return customWindow;
  }

  function configuredWindows(from, to) {
    const ids = new Set([...(tables?.Activity?.keys() ?? []), ...(tables?.ActFrameAct?.keys() ?? [])]);
    const result = [];
    for (const actId of ids) {
      const config = activityConfig(tables, actId);
      if (!isLaunchActivitySelected(actId)) continue;
      const explicit = explicitById.get(actId);
      if (!explicit && (Number(config.time_fun) === 461 || [3, 4, 5].includes(Number(config.time_type)))) continue;
      const windows = explicit ?? [activityWindow(config, openedAt, referenceOpenedAt, windowPolicy)];
      for (const window of windows) {
        if (!window || window.end <= window.start) continue;
        const start = Math.max(window.start, openedAt);
        const end = Math.min(window.end, seconds(config.discard_time) || window.end);
        const firstVisible = Math.max(from, start);
        if (firstVisible >= Math.min(to, end) || (!window.bypassServerLimits && !serverEligibility(config, openedAt, firstVisible))
          || !isSelectedActFrameGeneration(actId, config, firstVisible)) continue;
        result.push({ actId, start, end, name: config.ref_name,
          type: Number(config.type ?? config.func), version: Number(config.version ?? 0) });
      }
    }
    return result;
  }

  function isActivityRunning(actId, stateData, activity, at = currentSeconds()) {
    const id = Number(actId);
    if (isRetiredHeroActivity(id)) return false;
    if (mode === 'all-open') return Number.isSafeInteger(id) && id > 0;
    if ((activity?.act_pause_list ?? []).map(Number).includes(id)) return false;
    return isScheduledActivity(id, stateData, activity, at);
  }

  function filterLoginActivity(activity, at = currentSeconds()) {
    const retained = new Set();
    activity.act_list ??= [];
    activity.act_parallel_list ??= [];
    activity.act_pause_list ??= [];
    activity.act_custom_list ??= [];
    if (mode === 'all-open') {
      activity.act_list = activity.act_list.filter(entry => !isRetiredHeroActivity(entry.state_data?.act_id));
      activity.act_custom_list = activity.act_custom_list.filter(entry => !isRetiredHeroActivity(entry.act_id));
      activity.act_parallel_list = activity.act_parallel_list.flatMap(group => {
        const states = (group.states_data ?? []).filter(state => !isRetiredHeroActivity(state.act_id));
        return states.length ? [{ ...group, states_data: states }] : [];
      });
      const customStartTimes = new Map();
      for (const custom of activity.act_custom_list) {
        const config = activityConfig(tables, Number(custom.act_id));
        const configuredWindow = activityWindow(config, openedAt, referenceOpenedAt, windowPolicy);
        const window = alignedAllOpenWindow(configuredWindow, at)
          ?? recurringAllOpenWindow(custom.start_time, custom.end_time, at)
          ?? recurringAllOpenWindow(configuredWindow?.start, configuredWindow?.end, at)
          ?? (() => {
            const elapsed = Math.max(0, at - openedAt);
            const cycle = Math.floor(elapsed / ALL_OPEN_LOGIN_WINDOW_SECONDS);
            const start = openedAt + cycle * ALL_OPEN_LOGIN_WINDOW_SECONDS;
            return { start, end: start + ALL_OPEN_LOGIN_WINDOW_SECONDS };
          })();
        // ActivityTimeUtil.GetInitEndBeginDayCfgTime applies act_custom_list
        // before the ActivityTable schedule even for ACT_TYPE_TABLE_CONFIG.
        // Zero is a concrete epoch, so 0/0 makes the client treat an all-open
        // activity as ended. Configuration-backed periods must keep their
        // day-relative start phase so the client's computed state end remains
        // inside the custom window.
        custom.start_time = window.start;
        custom.end_time = window.end;
        customStartTimes.set(Number(custom.act_id), window.start);
      }
      for (const entry of activity.act_list) {
        if (entry.state_data) {
          entry.state_data.cur_state_id = 50;
          entry.state_data.history_time = [{
            state_id: 50,
            enter_time: String(customStartTimes.get(Number(entry.state_data.act_id)) ?? openedAt)
          }];
        }
      }
      for (const group of activity.act_parallel_list) {
        for (const state of group.states_data ?? []) {
          state.cur_state_id = 50;
          state.history_time = [{
            state_id: 50,
            enter_time: String(customStartTimes.get(Number(state.act_id)) ?? openedAt)
          }];
        }
      }
      activity.act_pause_list = [];
      return activity;
    }
    for (const [actId, list] of explicitById) {
      if (isRetiredHeroActivity(actId)) continue;
      if (list.some(occurrence => at >= occurrence.start && at < occurrence.end)) retained.add(actId);
    }
    activity.act_list = (activity.act_list ?? []).filter(entry => {
      const actId = Number(entry.state_data?.act_id);
      const running = isActivityRunning(actId, entry.state_data, activity, at);
      if (running) retained.add(actId);
      return running;
    });
    activity.act_parallel_list = (activity.act_parallel_list ?? []).flatMap(group => {
      const states = (group.states_data ?? []).filter(state => {
        const actId = Number(state.act_id);
        const running = isActivityRunning(actId, state, activity, at);
        if (running) retained.add(actId);
        return running;
      });
      return states.length ? [{ ...group, states_data: states }] : [];
    });
    activity.act_pause_list = (activity.act_pause_list ?? []).filter(actId => (
      isScheduledActivity(Number(actId), null, activity, at)
    ));
    const customById = new Map(activity.act_custom_list.map(custom => [Number(custom.act_id), custom]));
    const setHistory = state => {
      const window = scheduledWindow(state.act_id, activity, at);
      if (!window) return;
      state.history_time = [{ state_id: 50, enter_time: String(window.start) }];
    };
    for (const entry of activity.act_list) if (entry.state_data) setHistory(entry.state_data);
    for (const group of activity.act_parallel_list) {
      for (const state of group.states_data ?? []) setHistory(state);
    }

    for (const custom of activity.act_custom_list) {
      const id = Number(custom.act_id);
      if (!retained.has(id)) continue;
      const window = scheduledWindow(id, activity, at);
      if (!window) continue;
      custom.start_time = window.start;
      custom.end_time = window.end;
      normalizedCustomWindows.add(custom);
    }
    // The client prefers act_custom_list over static world_time. Publish the
    // rebased window for world-time activities even when the captured login
    // snapshot did not contain a custom row.
    for (const id of retained) {
      if (customById.has(id)) continue;
      const config = activityConfig(tables, id);
      if (!(seconds(config?.world_time) > 0)) continue;
      const window = activityWindow(config, openedAt, referenceOpenedAt, windowPolicy);
      if (!window) continue;
      const custom = {
        act_id: id,
        fun_id: Number(config.type) || 0,
        start_time: window.start,
        end_time: window.end
      };
      activity.act_custom_list.push(custom);
      customById.set(id, custom);
    }
    activity.act_custom_list = activity.act_custom_list.filter(custom => (
      retained.has(Number(custom.act_id)) && isCustomRunning(custom, at) === true
    ));
    return activity;
  }

  function activeFishingActivities(at = currentSeconds(), activity = null) {
    if (mode === 'all-open') {
      const config = activityConfig(tables, allOpenFishingActivityId);
      return [{ actId: allOpenFishingActivityId, config, window: activityWindow(config, openedAt, referenceOpenedAt, windowPolicy) }];
    }
    const result = [];
    for (let actId = FISHING_ACT_FIRST; actId <= FISHING_ACT_LAST; actId++) {
      if (!isActivityRunning(actId, null, activity, at)) continue;
      const config = activityConfig(tables, actId);
      result.push({ actId, config, window: activityWindow(config, openedAt, referenceOpenedAt, windowPolicy) });
    }
    return result;
  }

  function hasLoginState(activity, actId) {
    return (activity.act_list ?? []).some(entry => Number(entry.state_data?.act_id) === actId)
      || (activity.act_parallel_list ?? []).some(group => (group.states_data ?? []).some(state => Number(state.act_id) === actId));
  }

  function applyLoginSchedule(activity, at = currentSeconds()) {
    const pausedIds = new Set(mode === 'all-open' ? [] : (activity.act_pause_list ?? []).map(Number));
    filterLoginActivity(activity, at);
    const active = activeFishingActivities(at, activity);
    for (const { actId, window } of active) {
      if (pausedIds.has(actId)) continue;
      if (hasLoginState(activity, actId)) continue;
      activity.act_list.push({
        state_data: {
          act_id: actId,
          cur_state_id: 50,
          history_time: [{ state_id: 50, enter_time: Number(window?.start ?? openedAt) }]
        },
        module_login_data: Buffer.alloc(0)
      });
    }
    const activeExplicit = [...explicitById.values()].map(list => list.find(entry => at >= entry.start && at < entry.end)).filter(Boolean);
    const managed = mode === 'schedule' ? operationsSchedule?.()?.active(at) ?? [] : [];
    const activeIds = [];
    for (const occurrence of [...activeExplicit, ...managed]) {
      const actId = occurrence.actId;
      if (pausedIds.has(actId)) continue;
      if (occurrence.planId != null && !isScheduledActivity(actId, null, activity, at)) continue;
      activeIds.push(actId);
      if (!hasLoginState(activity, actId)) {
        activity.act_list.push({
          state_data: {
            act_id: actId,
            cur_state_id: 50,
            history_time: [{ state_id: 50, enter_time: occurrence.start }]
          },
          module_login_data: Buffer.alloc(0)
        });
      }
      const existing = activity.act_custom_list.find(row => Number(row.act_id) === actId);
      const row = existing ?? {
        act_id: actId,
        fun_id: Number(activityConfig(tables, actId)?.type) || 0
      };
      row.start_time = occurrence.start;
      row.end_time = occurrence.end;
      if (!existing) activity.act_custom_list.push(row);
    }
    // Keep administrative pauses so a later login cannot silently re-enable an activity.
    activity.act_pause_list = mode === 'all-open'
      ? []
      : [...new Set([...activity.act_pause_list.map(Number), ...pausedIds])]
        .filter(id => isScheduledActivity(id, null, activity, at));
    return {
      mode,
      fishingActivityIds: active.filter(entry => !pausedIds.has(entry.actId)).map(entry => entry.actId),
      explicitActivityIds: activeIds
    };
  }

  function normalizeActFrameLogin(player, server, at = currentSeconds(), options = {}) {
    const current = seconds(at);
    const result = { mode, adjusted: 0, activityIds: [] };
    if (!player || !server || !Number.isSafeInteger(current) || current <= 0) return result;
    player.data_list ??= [];
    server.act_stage_list ??= [];
    const playerByTid = new Map(player.data_list
      .map(row => [Number(row?.act_stage?.act_id), row])
      .filter(([id]) => Number.isSafeInteger(id) && id > 0));
    const serverByTid = new Map(server.act_stage_list
      .map(row => [Number(row?.act_id), row])
      .filter(([id]) => Number.isSafeInteger(id) && id > 0));
    const runtimeById = new Map((options.runtimeStates ?? [])
      .map(row => [Number(row?.actId), row])
      .filter(([id, row]) => Number.isSafeInteger(id) && id > 0 && row));
    const requestedIds = new Set((options.activityIds ?? [])
      .map(Number)
      .filter(id => Number.isSafeInteger(id) && id > 0));
    const runtimeStage = id => activityClientStageId(runtimeById.get(Number(id))?.stateId ?? runtimeById.get(Number(id))?.stage);
    const runtimeVisible = id => runtimeById.get(Number(id))?.stage !== 'closed';
    const runtimeWindow = id => {
      const state = runtimeById.get(Number(id));
      const start = Number(state?.window?.start ?? state?.stateStart);
      const end = Number(state?.window?.end);
      return Number.isSafeInteger(start) && start > 0 && Number.isSafeInteger(end) && end > start
        ? { start, end }
        : null;
    };
    const runtimeStages = id => {
      const stages = runtimeById.get(Number(id))?.stages;
      if (!Array.isArray(stages)) return null;
      const normalized = stages.map(stage => ({
        stage_id: Number(stage.stageId),
        start_time: String(Number(stage.start)),
        end_time: String(Number(stage.end))
      })).filter(stage => stage.stage_id > 0 && Number(stage.end_time) > Number(stage.start_time));
      return normalized.length ? normalized : null;
    };

    function upsertLoginRow(id, config, start, end) {
      if (!config) return false;
      if (!isLaunchActivitySelected(id)) return false;
      if (!runtimeVisible(id)) return false;
      const type = Number(config.type ?? config.func) || 0;
      const stageId = runtimeStage(id) ?? 50;
      const enterTime = Number(runtimeById.get(id)?.stateStart) || start;
      const stageTimeList = runtimeStages(id) ?? [{ stage_id: stageId, start_time: String(enterTime), end_time: String(end) }];
      let serverRow = serverByTid.get(id);
      if (!serverRow) {
        serverRow = { act_id: id };
        server.act_stage_list.push(serverRow);
        serverByTid.set(id, serverRow);
      }
      Object.assign(serverRow, {
        act_id: id,
        type,
        start_time: String(start),
        end_time: String(end),
        cur_stage_id: stageId,
        is_pause: false,
        ...(managedOccurrenceFor(id, current) ? { ignore_fix_time: true } : {}),
        loop_count: 0,
        stage_time_list: stageTimeList
      });

      let playerRow = playerByTid.get(id);
      if (!playerRow) {
        playerRow = { act_stage: { act_id: id }, module_login_data: Buffer.alloc(0) };
        player.data_list.push(playerRow);
        playerByTid.set(id, playerRow);
      }
      playerRow.act_stage ??= {};
      Object.assign(playerRow.act_stage, {
        act_id: id,
        start_time: String(start),
        end_time: String(end),
        cur_stage_id: stageId,
        loop_count: 0,
        history_time: [{ stage_id: stageId, enter_time: String(enterTime) }]
      });
      return true;
    }

    // HundredDraw version rows own the parent/child mapping. The captured
    // parent window can intentionally precede the static ActivityTable time,
    // so these explicit groups override both the static row and stale stage
    // timestamps when the parent is currently running.
    const explicitGroups = (options.activityGroups ?? [])
      .map(group => ({
        actId: Number(group?.actId),
        startTime: Number(group?.startTime),
        endTime: Number(group?.endTime),
        companionIds: [...new Set((group?.companionIds ?? []).map(Number))]
          .filter(id => Number.isSafeInteger(id) && id > 0)
      }))
      .filter(group => Number.isSafeInteger(group.actId) && group.actId > 0);
    if (mode === 'schedule') {
      const activity = options.activity ?? null;
      const pausedIds = new Set((activity?.act_pause_list ?? []).map(Number));
      const isRunning = id => isActivityRunning(id, null, activity, current);
      const activeIds = new Set([...requestedIds].filter(isRunning));
      const explicitWindows = new Map();

      // Existing module-183 rows can outlive the corresponding module-92
      // state. Runtime rows are retained even when closed: the client has a
      // proven pause representation, while deleting rows can invalidate the
      // surrounding ActFrame login container on a new server.
      player.data_list = player.data_list.filter(row => {
        const id = Number(row?.act_stage?.act_id);
        if (!isLaunchActivitySelected(id)) return false;
        const config = activityConfig(tables, id);
        if (!config) return true;
        if (runtimeById.has(id) || requestedIds.has(id)) return true;
        if (isRunning(id)) {
          activeIds.add(id);
          return true;
        }
        return false;
      });
      server.act_stage_list = server.act_stage_list.filter(row => {
        const id = Number(row?.act_id);
        if (!isLaunchActivitySelected(id)) return false;
        const config = activityConfig(tables, id);
        if (!config) return true;
        if (runtimeById.has(id) || requestedIds.has(id)) {
          if (!runtimeVisible(id) || pausedIds.has(id)) row.is_pause = true;
          return true;
        }
        if (isRunning(id)) activeIds.add(id);
        return isRunning(id);
      });
      playerByTid.clear();
      for (const row of player.data_list) playerByTid.set(Number(row?.act_stage?.act_id), row);
      serverByTid.clear();
      for (const row of server.act_stage_list) serverByTid.set(Number(row?.act_id), row);

      for (const group of explicitGroups) {
        const parentConfig = activityConfig(tables, group.actId);
        const configuredWindow = activityWindow(parentConfig, openedAt, referenceOpenedAt, windowPolicy);
        const window = Number.isSafeInteger(group.startTime) && group.startTime > 0
          && Number.isSafeInteger(group.endTime) && group.endTime > group.startTime
          ? { start: group.startTime, end: group.endTime, kind: 'explicit-group' }
          : configuredWindow;
        if (!parentConfig || !window || current < window.start || current >= window.end) continue;
        for (const id of [group.actId, ...group.companionIds]) {
          explicitWindows.set(id, window);
          activeIds.add(id);
        }
      }

      // Paid and exchange shops are separate ActFrame rows from their parent
      // draw event. Restore the same relative-time batch when the parent is in
      // the current window, even if the captured login snapshot omitted it.
      const parentConfigs = [...activeIds]
        .map(id => activityConfig(tables, id))
        .filter(config => config && seconds(config.world_time) > 0);
      for (const parent of parentConfigs) {
        for (const [id, candidate] of actFrameShopCandidates) {
          if (sameAllOpenActivityBatch(parent, candidate) && isRunning(id)) activeIds.add(id);
        }
      }

      for (const id of activeIds) {
        const config = activityConfig(tables, id);
        const window = runtimeWindow(id) ?? explicitWindows.get(id) ?? scheduledWindow(id, activity, current);
        if (!config || !window || !Number(config.type ?? config.func)) continue;
        if (!upsertLoginRow(id, config, window.start, window.end)) continue;
        result.activityIds.push(id);
      }

      // The client's ActFrame parser still expects one player/server pair for
      // rows carried by module 92. Materialize unavailable rows with the
      // existing pause bit so a new-server schedule can stay closed without
      // making the surrounding login container sparse.
      const stateById = new Map([
        ...(activity?.act_list ?? []).map(entry => [Number(entry?.state_data?.act_id), entry.state_data]),
        ...(activity?.act_parallel_list ?? []).flatMap(group =>
          (group?.states_data ?? []).map(state => [Number(state?.act_id), state]))
      ].filter(([id]) => Number.isSafeInteger(id) && id > 0));
      for (const id of requestedIds) {
        if (!isLaunchActivitySelected(id)) continue;
        if (runtimeVisible(id) && !pausedIds.has(id)) continue;
        const config = activityConfig(tables, id);
        const type = Number(config?.type ?? config?.func) || 0;
        const state = stateById.get(id) ?? null;
        let serverRow = serverByTid.get(id);
        let playerRow = playerByTid.get(id);
        const existingStart = Math.min(
          seconds(serverRow?.start_time) || Number.MAX_SAFE_INTEGER,
          seconds(playerRow?.act_stage?.start_time) || Number.MAX_SAFE_INTEGER
        );
        const existingEnd = Math.max(seconds(serverRow?.end_time), seconds(playerRow?.act_stage?.end_time));
        const window = runtimeWindow(id) ?? scheduledWindow(id, activity, current);
        const start = window?.start
          ?? (existingStart === Number.MAX_SAFE_INTEGER ? 0 : existingStart);
        const end = window?.end ?? existingEnd;
        if (!config || type <= 0 || !(start > 0 && end > start)) continue;
        const stateId = activityClientStageId(state?.cur_state_id)
          ?? activityClientStageId(playerRow?.act_stage?.cur_stage_id)
          ?? 50;
        const enterTime = Number(state?.history_time?.at(-1)?.enter_time)
          || Number(playerRow?.act_stage?.history_time?.at(-1)?.enter_time)
          || start;
        if (!serverRow) {
          serverRow = { act_id: id };
          server.act_stage_list.push(serverRow);
          serverByTid.set(id, serverRow);
        }
        Object.assign(serverRow, {
          act_id: id,
          type,
          start_time: String(start),
          end_time: String(end),
          cur_stage_id: stateId,
          is_pause: true,
          ...(managedOccurrenceFor(id, current) ? { ignore_fix_time: true } : {}),
          loop_count: Number(serverRow.loop_count ?? 0),
          stage_time_list: [{ stage_id: stateId, start_time: String(enterTime), end_time: String(end) }]
        });
        if (!playerRow) {
          playerRow = {
            act_stage: {
              act_id: id,
              start_time: String(start),
              end_time: String(end),
              cur_stage_id: stateId,
              loop_count: 0,
              history_time: [{ stage_id: stateId, enter_time: String(enterTime) }]
            },
            module_login_data: Buffer.alloc(0)
          };
          player.data_list.push(playerRow);
          playerByTid.set(id, playerRow);
        }
      }
      result.adjusted = result.activityIds.length;
      return result;
    }

    // Some activity families publish their state in module 92 while the
    // reference act-frame snapshot has no matching module-183 stage row. In
    // all-open mode materialize those rows as well; otherwise the client can
    // list the activity but Activity:IsValid() rejects it before opening.
    const materializeIds = new Set((options.activityIds ?? [])
      .map(Number)
      .filter(id => Number.isSafeInteger(id) && id > 0));
    for (const id of materializeIds) {
      if (!runtimeVisible(id)) continue;
      if (serverByTid.has(id) && playerByTid.has(id)) continue;
      const config = activityConfig(tables, id);
      const type = Number(config?.type) || 0;
      if (!config || type <= 0) continue;
      const window = runtimeWindow(id) ?? activityWindow(config, openedAt, referenceOpenedAt, windowPolicy);
      const start = Math.min(window?.start ?? openedAt, current);
      const end = Math.max(window?.end ?? current + ALL_OPEN_LOGIN_WINDOW_SECONDS, current + ALL_OPEN_LOGIN_WINDOW_SECONDS);
      const stageId = runtimeStage(id) ?? 50;
      const enterTime = Number(runtimeById.get(id)?.stateStart) || start;
      if (!serverByTid.has(id)) {
        const serverRow = {
          act_id: id,
          type,
          start_time: String(start),
          end_time: String(end),
          cur_stage_id: stageId,
          is_pause: false,
          loop_count: 0,
          stage_time_list: [{ stage_id: stageId, start_time: String(enterTime), end_time: String(end) }]
        };
        server.act_stage_list.push(serverRow);
        serverByTid.set(id, serverRow);
      }
      if (!playerByTid.has(id)) {
        const playerRow = {
          act_stage: {
            act_id: id,
            start_time: String(start),
            end_time: String(end),
            cur_stage_id: stageId,
            loop_count: 0,
            history_time: [{ stage_id: stageId, enter_time: String(enterTime) }]
          },
          module_login_data: Buffer.alloc(0)
        };
        player.data_list.push(playerRow);
        playerByTid.set(id, playerRow);
      }
    }

    for (const group of explicitGroups) {
      const parentConfig = activityConfig(tables, group.actId);
      const parentWindow = runtimeWindow(group.actId) ?? activityWindow(parentConfig, openedAt, referenceOpenedAt, windowPolicy);
      const start = Math.min(parentWindow?.start ?? openedAt, current);
      const end = Math.max(parentWindow?.end ?? current + ALL_OPEN_LOGIN_WINDOW_SECONDS, current + ALL_OPEN_LOGIN_WINDOW_SECONDS);
      for (const id of [group.actId, ...group.companionIds]) {
        const config = activityConfig(tables, id);
        if (!config || !upsertLoginRow(id, config, start, end)) continue;
        if (!result.activityIds.includes(id)) result.activityIds.push(id);
      }
    }

    // The login snapshot only contains the activities the reference account
    // happened to have. Paid-shop and exchange-shop activities are separate
    // ActFrame rows from their parent event, so a parent can be present while
    // its 182/184 children are missing. The client then falls back to the
    // shipped table schedule and reports the event as ended. In all-open mode
    // materialize the missing 182/184 rows from the same event batch, using the
    // same extended login window as every other stored activity.
    const batchConfigs = [...serverByTid.keys()]
      .map(id => activityConfig(tables, id))
      .filter(config => config && seconds(config.world_time) > 0);
    const companionIds = new Set();
    for (const parent of batchConfigs) {
      for (const [actId, candidate] of tables?.ActFrameAct ?? []) {
        if (![182, 184].includes(Number(candidate?.type))) continue;
        if (sameAllOpenActivityBatch(parent, candidate)) companionIds.add(Number(actId));
      }
    }
    for (const id of companionIds) {
      if (!runtimeVisible(id)) continue;
      if (serverByTid.has(id)) continue;
      const config = activityConfig(tables, id);
      const window = runtimeWindow(id) ?? activityWindow(config, openedAt, referenceOpenedAt, windowPolicy);
      const start = Math.min(window?.start ?? openedAt, current);
      const end = Math.max(window?.end ?? current + ALL_OPEN_LOGIN_WINDOW_SECONDS, current + ALL_OPEN_LOGIN_WINDOW_SECONDS);
      const stageId = runtimeStage(id) ?? 50;
      const enterTime = Number(runtimeById.get(id)?.stateStart) || start;
      const serverRow = {
        act_id: id,
        type: Number(config?.type) || 0,
        start_time: String(start),
        end_time: String(end),
        cur_stage_id: stageId,
        is_pause: false,
        loop_count: 0,
        stage_time_list: [{ stage_id: stageId, start_time: String(enterTime), end_time: String(end) }]
      };
      const playerRow = {
        act_stage: {
          act_id: id,
          start_time: String(start),
          end_time: String(end),
          cur_stage_id: stageId,
          loop_count: 0,
          history_time: [{ stage_id: stageId, enter_time: String(enterTime) }]
        },
        module_login_data: Buffer.alloc(0)
      };
      server.act_stage_list.push(serverRow);
      serverByTid.set(id, serverRow);
      player.data_list.push(playerRow);
      playerByTid.set(id, playerRow);
    }

    server.act_stage_list = server.act_stage_list.filter(row => runtimeVisible(Number(row?.act_id)));
    player.data_list = player.data_list.filter(row => runtimeVisible(Number(row?.act_stage?.act_id)));
    serverByTid.clear();
    playerByTid.clear();
    for (const row of server.act_stage_list) serverByTid.set(Number(row.act_id), row);
    for (const row of player.data_list) playerByTid.set(Number(row.act_stage?.act_id), row);

    for (const [id, serverRow] of serverByTid) {
      const playerRow = playerByTid.get(id);
      const existingStart = Math.min(
        seconds(serverRow.start_time) || Number.MAX_SAFE_INTEGER,
        seconds(playerRow?.act_stage?.start_time) || Number.MAX_SAFE_INTEGER
      );
      const start = Math.min(existingStart === Number.MAX_SAFE_INTEGER ? openedAt : existingStart, current);
      const existingEnd = Math.max(seconds(serverRow.end_time), seconds(playerRow?.act_stage?.end_time));
      const resolvedWindow = runtimeWindow(id);
      const resolvedStart = resolvedWindow?.start ?? start;
      const end = resolvedWindow?.end
        ?? Math.max(current + ALL_OPEN_LOGIN_WINDOW_SECONDS, existingEnd, current + 1);
      const stageId = runtimeStage(id) ?? 50;
      const enterTime = Number(runtimeById.get(id)?.stateStart) || resolvedStart;
      const stage = { stage_id: stageId, start_time: String(enterTime), end_time: String(end) };
      serverRow.act_id = id;
      serverRow.start_time = String(resolvedStart);
      serverRow.end_time = String(end);
      serverRow.cur_stage_id = stageId;
      serverRow.is_pause = false;
      serverRow.loop_count = 0;
      serverRow.stage_time_list = [stage];
      if (playerRow) {
        playerRow.act_stage ??= {};
        playerRow.act_stage.act_id = id;
        playerRow.act_stage.start_time = String(resolvedStart);
        playerRow.act_stage.end_time = String(end);
        playerRow.act_stage.cur_stage_id = stageId;
        playerRow.act_stage.loop_count = 0;
        playerRow.act_stage.history_time = [{ stage_id: stageId, enter_time: String(enterTime) }];
      }
      result.activityIds.push(id);
    }
    result.adjusted = result.activityIds.length;
    return result;
  }

  return {
    serverOpenedAt: openedAt,
    activityReferenceOpenedAt: referenceOpenedAt || null,
    activityWindowAnchor: storedWindowAnchor || null,
    windowPolicy,
    mode,
    currentSeconds,
    isLaunchActivitySelected,
    launchActivityIds: at => useLaunchVersions
      ? SELECTED_LAUNCH_ACTIVITY_IDS.filter(id => activityConfig(tables, id) && isActivityRunning(id, null, null, at))
      : [],
    isActivityRunning,
    // Expose the same custom/table window the login filter uses so the
    // lifecycle instance table and the client payload cannot drift apart.
    windowFor: (actId, activity = null, at = currentSeconds()) => scheduledWindow(Number(actId), activity, at),
    occurrenceFor: (actId, at = currentSeconds()) => managedOccurrenceFor(Number(actId), at) ?? explicitOccurrenceFor(Number(actId), at),
    managedOccurrencesDue: (from, at) => operationsSchedule?.()?.due(from, at) ?? [],
    managedFeatureId,
    managedAppearance,
    selectedVersionFor: (actId, at = currentSeconds()) => {
      const config = activityConfig(tables, Number(actId));
      return isLaunchActivitySelected(actId) && isSelectedActFrameGeneration(Number(actId), config, at)
        ? Number(config?.version ?? actId)
        : null;
    },
    explicitOccurrences: Object.freeze([...explicitById.values()].flat()),
    configuredWindows,
    filterLoginActivity,
    applyLoginSchedule,
    normalizeActFrameLogin,
    activeFishingActivities,
    activeFishingActivityIds(at = currentSeconds(), activity = null) {
      return activeFishingActivities(at, activity).map(entry => entry.actId);
    },
    activeFishingActivityId(at = currentSeconds(), activity = null) {
      return activeFishingActivities(at, activity).at(-1)?.actId ?? null;
    }
  };
}
