import { registers, report } from './audit-registers.mjs';

const { effects, triggers } = registers();
console.log({
  stateTests: effects.flatMap(e => e.tests).length,
  phases: Object.fromEntries(Object.entries(Object.groupBy(triggers, t => t.phase))
    .map(([name, rows]) => [name, rows.length])),
});
report();
