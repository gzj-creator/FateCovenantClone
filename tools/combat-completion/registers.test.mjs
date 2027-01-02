import test from 'node:test';
import assert from 'node:assert/strict';
import { audit, registers } from './audit-registers.mjs';

test('registers agree with the shipped rows, references, tier documents and expected cases', () => {
  assert.deepEqual(audit(registers()), []);
});

test('audit catches a lost tier, a missing conversion, an unresolved clause and premature verification', () => {
  const data = registers();
  data.skills.pop();
  data.skills[0].description = '{0}';
  data.attributes.find(a => a.attrId === 43).paths.pop();
  data.tasks[0].status = 'PENDING';
  data.tasks[1].status = 'UNIT_VERIFIED';
  data.tasks[1].verification = [];
  data.acceptance.pop();
  const errors = audit(data);
  for (const message of ['Missing tiers','Skill A01-00','Attribute 43','Predecessor CORE-02','Missing evidence CORE-02']) {
    assert.ok(errors.includes(message), message);
  }
});

test('a registered trigger without a live event cannot pass runtime coverage', () => {
  const data = registers();
  const atom = data.skills[0].effects[0];
  atom.id = 'absent';
  assert.ok(audit(data, true).includes('Missing battle trace absent'));
});
