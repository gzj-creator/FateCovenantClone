import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { auditAttributes, auditEquipment, auditLocalData } from './audit-data.mjs';
import { validateDesign } from './validate-design.mjs';
import {
  damageLayerMultiplier,
  etchingClarity,
  fortitudeValorMultiplier,
  pressureSuppression,
  sharpnessResolveMultiplier,
} from './local-formulas.mjs';

test('local data matches the structural inventory', () => {
  const { counts, expected, errors } = auditLocalData();
  assert.deepEqual(errors, []);
  assert.deepEqual(counts, expected);
});

test('conversion traversal detects missing targets, cycles and duplicate terminals', () => {
  const row = exchange => ({ exchange, effect_rang: 0, fight_attr: 0 });
  const { errors } = auditAttributes(new Map([
    [1, row([2, 3])], [2, row([4])], [3, row([4])], [4, row([])],
    [5, row([5])], [6, row([7])],
  ]));
  assert.deepEqual(errors, [
    'Repeated terminal attribute 4 in conversion 1',
    'Conversion cycle: 5 -> 5',
    'Missing attribute: 6 -> 7',
  ]);
});

test('equipment slot checks distinguish activation fields from tier order', () => {
  const rows = new Map([[1, { tid: 1, type: 2, star: 0, skill: [10, 11] }]]);
  const skills = new Map([
    [10, { need_star: 6, skill: [32] }],
    [11, { need_star: 6, skill: [33] }],
  ]);
  const groups = { 2: { minimum: 0, maximum: 1 } };
  assert.deepEqual(auditEquipment(rows, skills, groups).errors, []);
  skills.set(11, { need_star: 6, skill: [32] });
  assert.deepEqual(auditEquipment(rows, skills, groups).errors, ['Duplicate battle ability ID 32']);
  skills.delete(11);
  assert.deepEqual(auditEquipment(rows, skills, groups).errors, ['Missing or invalid skill reference 11 on equipment 1']);
});

test('fortitude and valor match the seven approved damage examples', () => {
  for (const [valor, fortitude, expected] of [
    [0, 0, 100000], [0, 280, 98638], [280, 0, 101361], [280, 280, 100000],
    [10000, 0, 125000], [0, 10000, 75000], [20000, 10000, 125000],
  ]) {
    assert.equal(Math.floor(100000 * fortitudeValorMultiplier(valor, fortitude)), expected);
  }
});

test('sharpness and resolve match the four approved damage examples', () => {
  for (const [sharpness, resolve, expected] of [
    [0, 0, 100000], [8000, 0, 120000], [0, 8000, 80000], [8000, 8000, 100000],
  ]) {
    assert.equal(Math.floor(100000 * sharpnessResolveMultiplier(sharpness, resolve)), expected);
  }
});

test('status hit and removal protection follow the sign of the attribute difference', () => {
  assert.deepEqual(etchingClarity(8000, 0), {
    hitAdjustment: 0.15, cleanseProtection: 0.125, dispelProtection: 0,
  });
  assert.deepEqual(etchingClarity(0, 8000), {
    hitAdjustment: -0.15, cleanseProtection: 0, dispelProtection: 0.125,
  });
  assert.deepEqual(etchingClarity(8000, 8000), {
    hitAdjustment: 0, cleanseProtection: 0, dispelProtection: 0,
  });
});

test('all damage layers apply their own bounds using basis-point input', () => {
  for (const [layer, minimum, maximum] of [
    ['ordinary', 0.1, 5], ['final', 0.1, 5], ['divine', 0.2, 3], ['absolute', 0.2, 3],
  ]) {
    assert.equal(damageLayerMultiplier(layer, 1500, 2500), 0.9);
    assert.equal(damageLayerMultiplier(layer, 0, 100000), minimum);
    assert.equal(damageLayerMultiplier(layer, 100000, 0), maximum);
  }
  assert.throws(() => damageLayerMultiplier('unknown', 0, 0), RangeError);
});

test('pressure applies only to a positive advantage and approaches its cap', () => {
  assert.equal(pressureSuppression(0, 100), 0);
  assert.equal(pressureSuppression(20000, 20000), 0);
  assert.equal(pressureSuppression(40000, 20000), 0.1);
  assert.ok(pressureSuppression(200000, 0) < 0.2);
});

test('design validation checks coverage, rules, and verification evidence', () => {
  const design = JSON.parse(readFileSync(
    new URL('../../docs/plans/combat-completion/10-registers/example-design.json', import.meta.url),
    'utf8',
  ));
  assert.deepEqual(validateDesign(design), []);
  design.equipment[0].expectedTiers.push(1);
  design.skills[0].description = 'Restore {0} HP.';
  design.effects[0].trigger = '';
  delete design.tests[0].expected;
  design.tasks[0].dependencies.push('followup');
  design.tasks.push({
    id: 'followup',
    status: 'UNIT_VERIFIED',
    dependencies: [design.tasks[0].id],
  });
  assert.deepEqual(validateDesign(design), [
    'Tier coverage mismatch on training-charm',
    'Incomplete description on opening-heal',
    'Incomplete trigger or rule on opening-heal-restore',
    'Missing input or expected result on opening-heal-capped',
    'followup precedes verification of implement-original-example',
    'Missing verification evidence on followup',
    'Task dependency cycle at implement-original-example',
  ]);
});
