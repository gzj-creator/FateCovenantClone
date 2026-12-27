import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateFunOpen } from '../game/feature-rules.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(fs.readFileSync(path.join(serverRoot, 'config', 'fun-open-rules.json'), 'utf8'));
const byId = new Map(config.rules.map(rule => [rule.funId, rule]));

test('the exported FunOpen table covers all client rows with source hashes', () => {
  assert.equal(config.schemaVersion, 1);
  assert.equal(config.sources.funOpenTable.sha256, 'A7DBC28812F761A573837F62758EA210D378EDF51D7B9DF1C0329A0AF12B9A99');
  assert.equal(config.sources.funOpenTable.rows, 523);
  assert.equal(config.rules.length, 523);
  assert.equal(new Set(config.rules.map(rule => rule.funId)).size, 523);
  assert.deepEqual(config.summary, {
    rules: 523,
    ready: 245,
    evidenceGap: 278,
    uniqueAsserts: 271,
    mappedAsserts: 271,
    readyAsserts: 99,
    dynamicArgs: {
      1: 'GetRoleLv',
      2: 'GetPassedSection',
      3: 'GetCreateRoleDays',
      4: 'GetServerOpenDay'
    }
  });
});

test('bytecode-proven row conditions retain their exact comparator and threshold', () => {
  assert.deepEqual(byId.get(1001).conditions, [
    { type: 'role_level', operator: '>=', args: { level: 20 } }
  ]);
  assert.deepEqual(byId.get(1003).conditions, [
    { type: 'create_day', operator: '>=', args: { day: 1 } }
  ]);
  assert.equal(byId.get(1022).status, 'ready');
  assert.deepEqual(byId.get(1022).conditions, [
    { type: 'mission', operator: '>=', args: { missionId: 30204 } }
  ]);
  assert.deepEqual(byId.get(1701).conditions, [
    { type: 'server_day', operator: '>=', args: { day: 8 } }
  ]);
  const serverDays = config.rules.filter(rule => rule.status === 'ready'
    && rule.conditions[0]?.type === 'server_day');
  assert.ok(serverDays.length > 0);
  assert.ok(serverDays.every(rule => rule.conditions[0].operator === '>='));
  assert.deepEqual(byId.get(1514).conditions, [
    { type: 'mission', operator: '>=', args: { missionId: 30203 } }
  ]);
  assert.equal(byId.get(1573).status, 'ready');
  assert.deepEqual(byId.get(1573).conditions, [
    { type: 'mission', operator: '>=', args: { missionId: 30203 } }
  ]);
  assert.equal(byId.get(1105).status, 'ready');
  assert.deepEqual(byId.get(1105).asserts, [955132601105]);
  assert.deepEqual(byId.get(1105).conditions, [{
    type: 'any',
    conditions: [
      { type: 'all', conditions: [
        { type: 'server_day', operator: '>=', args: { day: 2 } },
        { type: 'role_level', operator: '>=', args: { level: 34 } },
        { type: 'server_open_time', operator: '<=', args: { openTime: 1763326799 } }
      ] },
      { type: 'all', conditions: [
        { type: 'server_day', operator: '>=', args: { day: 4 } },
        { type: 'server_open_time', operator: '>=', args: { openTime: 1763326800 } }
      ] }
    ]
  }]);
  assert.deepEqual(byId.get(1413).conditions, [
    { type: 'mission', operator: '>=', args: { missionId: 30203 } }
  ]);
  assert.deepEqual(byId.get(1006).conditions, [{
    type: 'all',
    conditions: [
      { type: 'mission', operator: '>=', args: { missionId: 30203 } },
      { type: 'server_open_time', operator: '<=', args: { openTime: 1744318799 } }
    ]
  }]);
  assert.deepEqual(byId.get(1017).conditions, [
    { type: 'mission', operator: '>=', args: { missionId: 80208 } }
  ]);
  assert.equal(byId.get(1224).status, 'ready');
  assert.deepEqual(byId.get(1224).conditions, [
    { type: 'mission', operator: '>=', args: { missionId: 80210 } }
  ]);
  assert.deepEqual(byId.get(1155).conditions, [{
    type: 'any',
    conditions: [
      { type: 'all', conditions: [
        { type: 'role_level', operator: '>=', args: { level: 60 } },
        { type: 'server_open_time', operator: '<=', args: { openTime: 107266 } }
      ] },
      { type: 'all', conditions: [
        { type: 'role_level', operator: '>=', args: { level: 60 } },
        { type: 'server_day', operator: '>=', args: { day: 24 } },
        { type: 'server_open_time', operator: '>=', args: { openTime: 1757451600 } }
      ] }
    ]
  }]);
});

test('unproven expressions, dynamic Show lists, empty asserts and non-client targets stay evidence gaps', () => {
  assert.equal(byId.get(1005).status, 'ready');
  assert.deepEqual(byId.get(1005).conditions, [
    { type: 'mission', operator: '>=', args: { missionId: 20205 } }
  ]);
  for (const id of [1007, 1020, 1021]) {
    assert.equal(byId.get(id).status, 'ready');
    assert.deepEqual(byId.get(id).conditions, [
      { type: 'mission', operator: '>=', args: { missionId: 30203 } }
    ]);
  }
  assert.equal(byId.get(1130).status, 'evidence_gap');
  assert.equal(byId.get(1130).evidenceGap[0].reason,
    'assert_condition_mapping_not_enabled_for_business_rule');
  assert.equal(byId.get(1215).status, 'evidence_gap');
  assert.equal(byId.get(1215).evidenceGap[0].reason, 'assert_list_missing_or_table_empty');
  for (const id of [1263, 1286, 1299, 1319, 1321, 1322, 1447]) {
    assert.equal(byId.get(id).status, 'evidence_gap');
    assert.ok(byId.get(id).evidenceGap.some(gap => gap.reason === 'dynamic_show_asserts_unproven'));
  }
  for (const rule of config.rules.filter(rule => rule.target !== 1)) {
    assert.equal(rule.status, 'evidence_gap');
    assert.ok(rule.evidenceGap.some(gap => gap.reason.endsWith('_not_client_requested')));
  }
});

test('only proven numeric condition families and comparators are executable', () => {
  const allowedTypes = new Set(['all', 'any', 'role_level', 'create_day', 'server_day', 'server_open_time', 'mission', 'normal_draw_count', 'cross_tournament_open_day', 'cross_divine_or_double_open_time']);
  const allowedOperators = new Set(['>=', '>', '<=', '<', '==', '!=']);
  const assertLeaf = condition => {
    assert.ok(allowedTypes.has(condition.type));
    if (condition.type === 'all' || condition.type === 'any') {
      assert.ok(condition.conditions.length > 0);
      for (const child of condition.conditions) assertLeaf(child);
    } else {
      assert.ok(allowedOperators.has(condition.operator));
    }
  };
  for (const rule of config.rules) {
    assert.ok(['ready', 'evidence_gap'].includes(rule.status));
    if (rule.status === 'evidence_gap') {
      assert.deepEqual(rule.conditions, []);
      assert.ok(rule.evidenceGap.length > 0);
    } else {
      assert.ok(rule.asserts.length >= 1);
      assert.equal(rule.conditions.length, rule.asserts.length);
      for (const condition of rule.conditions) assertLeaf(condition);
    }
  }
});

test('seven-day guide 1030 uses the original mission gate on either side of the launch cohort boundary', () => {
  const rule = byId.get(1030);
  for (const [serverOpenTime, missionId, expected] of [
    [1774817999, 1, false], [1774817999, 2, true],
    [1774818000, 30202, false], [1774818000, 30203, true]
  ]) {
    assert.equal(evaluateFunOpen({ missionId }, [rule], { serverOpenTime }).open.has(1030), expected);
  }
});

test('enabled mission-gated rules unlock at their exact original section thresholds', () => {
  const rules = [1005, 1007, 1020, 1021, 1023, 1024, 1142, 1242].map(id => byId.get(id));
  assert.equal(evaluateFunOpen({ missionId: 20204 }, rules).open.size, 0);
  assert.deepEqual([...evaluateFunOpen({ missionId: 20205 }, rules).open], [1005]);
  assert.deepEqual([...evaluateFunOpen({ missionId: 30201 }, rules).open].sort((a, b) => a - b), [1005, 1142]);
  assert.deepEqual([...evaluateFunOpen({ missionId: 30202 }, rules).open].sort((a, b) => a - b), [1005, 1142, 1242]);
  assert.deepEqual([...evaluateFunOpen({ missionId: 30203 }, rules).open].sort((a, b) => a - b), [1005, 1007, 1020, 1021, 1142, 1242]);
  assert.deepEqual([...evaluateFunOpen({ missionId: 30204 }, rules).open].sort((a, b) => a - b), [1005, 1007, 1020, 1021, 1023, 1142, 1242]);
  assert.deepEqual([...evaluateFunOpen({ missionId: 30205 }, rules).open].sort((a, b) => a - b), [1005, 1007, 1020, 1021, 1023, 1024, 1142, 1242]);
});

test('normal draw count rules 1243 (elite pool) and 1228 (normal wish list) unlock at 30 and 100 draws', () => {
  const rules = [1228, 1243].map(id => byId.get(id));
  assert.equal(evaluateFunOpen({ normalDrawCount: 29 }, rules).open.size, 0);
  assert.deepEqual([...evaluateFunOpen({ normalDrawCount: 30 }, rules).open], [1243]);
  assert.deepEqual([...evaluateFunOpen({ normalDrawCount: 99 }, rules).open], [1243]);
  assert.deepEqual([...evaluateFunOpen({ normalDrawCount: 100 }, rules).open].sort((a, b) => a - b), [1228, 1243]);
  assert.deepEqual([...evaluateFunOpen({ normalDrawCount: 101 }, rules).open].sort((a, b) => a - b), [1228, 1243]);
});
