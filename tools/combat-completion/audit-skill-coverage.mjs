import { auditLocalData } from './audit-data.mjs';
import { report } from './audit-registers.mjs';

const { coverage, errors } = auditLocalData();
console.log({ coverage, errors });
report();
if (errors.length) process.exitCode = 1;
