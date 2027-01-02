import fs from 'node:fs';
import { registers, report } from './audit-registers.mjs';

const { tasks } = registers();
report();
for (const task of tasks) {
  const file = `docs/plans/combat-completion/09-tasks/${task.group}/${task.id}.md`;
  const text = fs.readFileSync(file, 'utf8');
  const sections = [...text.matchAll(/^## (\d+)\./gm)];
  if (sections.length !== 20 || sections.some((match, i) => Number(match[1]) !== i + 1)
      || ![task.fn, task.test, task.file, ...task.dependencies].every(value => text.includes(value))) {
    console.error(`Inconsistent task card ${file}`);
    process.exitCode = 1;
  }
}
