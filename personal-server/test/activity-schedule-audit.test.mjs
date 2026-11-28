import assert from 'node:assert/strict';
import test from 'node:test';
import { readGameTables } from '../config/game-tables.mjs';
import { SELECTED_LAUNCH_ACTIVITY_IDS, isSupersededLaunchActivity } from '../config/activity-launch-versions.mjs';
import { createActivityCalendar } from '../game/activity-calendar.mjs';
import { auditActivitySchedule } from '../scripts/audit-activity-schedule.mjs';

const SERVER_OPENED_AT = 1794326400;
const ACTIVITY_REFERENCE_OPENED_AT = 1790784000;
const tables = readGameTables();
const report = auditActivitySchedule({
  tables,
  serverOpenedAt: SERVER_OPENED_AT,
  activityReferenceOpenedAt: ACTIVITY_REFERENCE_OPENED_AT
});

test('audits every activity row without invalid windows or duration totals', () => {
  assert.equal(report.windowPolicy, 'absolute');
  assert.equal(report.counters.totalRows, 1993);
  assert.equal(report.counters.sourceRows.ActFrameAct, 884);
  assert.equal(report.counters.sourceRows.Activity, 1109);
  assert.equal(report.counters.resolvedWindows, 1989);
  assert.equal(report.counters.stagedActivities, 73);
  assert.equal(report.counters.explicitZeroDurationActivities, 5);
  assert.equal(report.counters.oneMinuteWindows, 4);
  assert.deepEqual(report.errors, []);
});

test('reports every table row that cannot be reproduced from static relative time', () => {
  assert.deepEqual(report.unresolved, [
    {
      source: 'ActFrameAct',
      actId: 1037001,
      refName: '梦境试炼活动_通服',
      timeFun: 461,
      reason: 'dynamic-time-function'
    },
    {
      source: 'ActFrameAct',
      actId: 1037002,
      refName: '梦境试炼活动_通服_2期',
      timeFun: 461,
      reason: 'dynamic-time-function'
    },
    {
      source: 'ActFrameAct',
      actId: 1036008,
      refName: '龙息之地活动8期',
      timeFun: 461,
      reason: 'dynamic-time-function'
    },
    {
      source: 'ActFrameAct',
      actId: 175001,
      refName: '直购皮肤活动_夏日皮肤',
      timeFun: 0,
      reason: 'missing-static-time-config'
    }
  ]);
});

test('records the one cross-table activity ID collision instead of silently duplicating it', () => {
  assert.deepEqual(report.collisions, [{
    actId: 190001,
    sources: ['ActFrameAct', 'Activity'],
    selectedSource: 'ActFrameAct'
  }]);
});

test('the first 90 days have only the documented same-label ActFrame overlaps', () => {
  const calendar = createActivityCalendar({ tables, serverOpenedAt: SERVER_OPENED_AT });
  const end = SERVER_OPENED_AT + 90 * 86400;
  const knownParallel = new Set([
    // Flip-card, Triple Match and Baking have their own goods under shared labels.
    '187018/187314', '187020/187321', '184504/186314', '184504/186802', '184506/186324', '186314/186802',
    // The two existing fishing periods have independent dates and shops.
    '182507/182510', '184707/184710',
    // Hero, pet and spirit draws have independent goods. Baking has two shop tiers.
    '182811/182814', '182813/182815', '1841002/1841005', '1841004/1841006', '186703/186704'
  ]);
  assert.equal(new Set(SELECTED_LAUNCH_ACTIVITY_IDS).size, SELECTED_LAUNCH_ACTIVITY_IDS.length);
  for (const id of SELECTED_LAUNCH_ACTIVITY_IDS) {
    assert.equal(tables.ActFrameAct.get(id)?.time_type, 1, `selected relative activity ${id}`);
    assert.equal(isSupersededLaunchActivity(id), false, `selected activity ${id} must run in its window`);
  }
  const groups = new Map();
  for (const [id, config] of tables.ActFrameAct) {
    if (!(config.show_name > 0) || !calendar.isLaunchActivitySelected(id)) continue;
    const window = calendar.windowFor(id);
    if (!window || window.end <= SERVER_OPENED_AT || window.start >= end) continue;
    const key = `${config.type}:${config.show_name}`;
    const group = groups.get(key) ?? [];
    group.push({ id, window });
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    for (const [index, left] of group.entries()) {
      for (const right of group.slice(index + 1)) {
        const start = Math.max(left.window.start, right.window.start, SERVER_OPENED_AT);
        const finish = Math.min(left.window.end, right.window.end, end);
        if (start >= finish) continue;
        const ids = [left.id, right.id].sort((a, b) => a - b);
        if (!ids.every(id => calendar.isActivityRunning(id, null, null, start))) continue;
        assert.ok(knownParallel.delete(ids.join('/')), `unreviewed overlap ${ids.join('/')}`);
      }
    }
  }
  assert.deepEqual([...knownParallel], []);
});
