import { registers, audit } from './audit-registers.mjs';

const data = registers();
const errors = audit(data);
const counts = {};
for (const t of data.tasks) counts[t.status] = (counts[t.status] ?? 0) + 1;
const next = data.tasks.find(t => ['IN_PROGRESS','IMPLEMENTED','PENDING','BLOCKED'].includes(t.status));
console.log(JSON.stringify({counts, next: errors.length ? null : next, errors:errors.slice(0,10)}, null, 2));
process.exitCode = Number(errors.length>0);
