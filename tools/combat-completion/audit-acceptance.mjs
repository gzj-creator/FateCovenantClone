import { registers, report } from './audit-registers.mjs';

const { acceptance } = registers();
const count = pattern => acceptance.filter(t => pattern.test(t.id)).length;
console.log({
  attributes: count(/^ATTR-/), tiers: count(/-T\d$/), combinations: count(/^PAIR-/),
  atomCases: count(/-(yes|no)$/), probabilityMisses: count(/-miss$/),
  numericExamples: count(/^VALUE-/),
});
report();
