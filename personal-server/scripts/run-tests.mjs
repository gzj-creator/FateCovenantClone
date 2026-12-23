import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testRoot = path.join(serverRoot, 'test');
const manifestPath = path.join(testRoot, 'slow-files.json');
const suite = process.argv[2] ?? 'fast';

if (!['fast', 'slow', 'all'].includes(suite)) {
  console.error(`Unknown test suite: ${suite}`);
  process.exit(2);
}

const allFiles = fs.readdirSync(testRoot)
  .filter(name => name.endsWith('.test.mjs'))
  .sort();
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const slowFiles = manifest.files;
const slowSet = new Set(slowFiles);

if (slowSet.size !== slowFiles.length) {
  throw new Error('slow-files.json contains duplicate entries');
}
for (const name of slowFiles) {
  if (!allFiles.includes(name)) throw new Error(`Slow test file does not exist: ${name}`);
}

const selected = suite === 'slow'
  ? slowFiles
  : suite === 'all'
    ? allFiles
    : allFiles.filter(name => !slowSet.has(name));

const rawArgs = process.argv.slice(3).map(argument => argument.replaceAll('{suite}', suite));
let requestedConcurrency = null;
const passthroughArgs = [];
for (let i = 0; i < rawArgs.length; i += 1) {
  const arg = rawArgs[i];
  if (arg.startsWith('--test-concurrency=')) {
    const val = Number(arg.slice('--test-concurrency='.length));
    if (Number.isInteger(val) && val >= 1) requestedConcurrency = val;
    continue;
  }
  if (arg === '--test-concurrency' && i + 1 < rawArgs.length) {
    const val = Number(rawArgs[++i]);
    if (Number.isInteger(val) && val >= 1) requestedConcurrency = val;
    continue;
  }
  passthroughArgs.push(arg);
}

const cpuParallelism = os.availableParallelism?.() ?? os.cpus().length ?? 2;
const memLimitedWorkers = Math.max(2, Math.floor(os.totalmem() / (1250 * 1024 * 1024)));
const defaultWorkers = Math.min(4, cpuParallelism, memLimitedWorkers);
const workerCount = requestedConcurrency ?? defaultWorkers;
const fastSqliteEnv = {
  ...process.env,
  FC_TEST_SQLITE_SYNC: process.env.FC_TEST_SQLITE_SYNC ?? 'OFF'
};

// When custom reporter/filter CLI flags are passed, forward to a single node --test
// invocation so machine-readable reporter streams stay unified.
if (passthroughArgs.length > 0) {
  console.log(`${suite} suite: ${selected.length} test files (concurrency=${workerCount})`);
  const result = spawnSync(process.execPath, [
    '--test',
    `--test-concurrency=${workerCount}`,
    ...passthroughArgs,
    ...selected.map(name => path.join(testRoot, name))
  ], { cwd: serverRoot, stdio: 'inherit', env: fastSqliteEnv });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}

// Files that mutate process.env, mock global Date timers, or spawn full server copies
// run in their own isolated process invocations so in-process shards stay side-effect-free.
const ISOLATED_FILES = new Set([
  'self-contained-deployment.test.mjs',
  'item-firstweekgoal-gateway.test.mjs',
  'command-gate-gateway.test.mjs',
  'mystery-shop-gateway.test.mjs',
  'growth-target-task-award-gateway.test.mjs'
]);

const isolatedSelected = selected.filter(name => ISOLATED_FILES.has(name));
const sharedSelected = selected.filter(name => !ISOLATED_FILES.has(name));

// Interleave slow and fast files evenly across shards so all workers finish together.
const sharedSlow = sharedSelected.filter(name => slowSet.has(name));
const sharedFast = sharedSelected.filter(name => !slowSet.has(name));
const PRIORITY_HEAVY = new Set([
  'camp-tower-destiny-pve-service.test.mjs',
  'command-dispatch-runtime.test.mjs'
]);
const heavyFirst = [
  ...sharedSlow.filter(name => PRIORITY_HEAVY.has(name)),
  ...sharedSlow.filter(name => !PRIORITY_HEAVY.has(name)),
  ...sharedFast
];

const MAX_FILES_PER_SHARD = 48;
const shardTotal = heavyFirst.length === 0
  ? 0
  : Math.max(
      Math.min(workerCount, heavyFirst.length),
      Math.ceil(heavyFirst.length / MAX_FILES_PER_SHARD)
    );
const shards = Array.from({ length: shardTotal }, () => []);
for (let i = 0; i < heavyFirst.length; i += 1) {
  shards[i % shardTotal].push(heavyFirst[i]);
}

function parseCounts(output) {
  const counts = { tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 };
  for (const key of Object.keys(counts)) {
    const matches = [...output.matchAll(new RegExp(`^[ℹ#]\\s+${key}\\s+(\\d+)\\s*$`, 'gm'))];
    if (matches.length) counts[key] = Number(matches.at(-1)[1]);
  }
  return counts;
}

function runWorker(label, args, env) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(process.execPath, args, {
      cwd: serverRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      const durationMs = Math.round(performance.now() - started);
      const counts = parseCounts(stdout + '\n' + stderr);
      const ok = code === 0 && !signal;
      console.log(
        `[${label}] ${ok ? 'PASS' : `FAIL(${signal ?? code})`} in ${(durationMs / 1000).toFixed(1)}s ` +
        `(tests=${counts.tests}, pass=${counts.pass}, fail=${counts.fail}, skipped=${counts.skipped})`
      );
      if (!ok) {
        process.stdout.write(`\n--- [${label}] output ---\n${stdout}\n${stderr}\n`);
      }
      resolve({ label, code: ok ? 0 : (code ?? 1), durationMs, counts, stdout, stderr });
    });
  });
}

console.log(
  `${suite} suite: ${selected.length} test files ` +
  `(${shards.filter(s => s.length).length} in-process shards + ${isolatedSelected.length} isolated, workers=${workerCount})`
);

const suiteStart = performance.now();
const jobs = [];
for (let idx = 0; idx < shards.length; idx += 1) {
  const files = shards[idx];
  if (!files.length) continue;
  jobs.push(() => runWorker(
    `shard ${idx + 1}/${shards.length} (${files.length} files)`,
    [
      '--no-warnings=ExperimentalWarning',
      '--max-old-space-size=768',
      '--test',
      '--experimental-test-isolation=none',
      '--test-concurrency=1',
      ...files.map(name => path.join(testRoot, name))
    ],
    fastSqliteEnv
  ));
}

for (const file of isolatedSelected) {
  const env = file === 'self-contained-deployment.test.mjs' ? process.env : fastSqliteEnv;
  jobs.push(() => runWorker(
    `isolated:${file}`,
    ['--test', '--test-concurrency=1', path.join(testRoot, file)],
    env
  ));
}

// Execute up to workerCount jobs concurrently.
const results = [];
let cursor = 0;
async function pump() {
  while (cursor < jobs.length) {
    const job = jobs[cursor++];
    results.push(await job());
  }
}
await Promise.all(Array.from({ length: Math.min(workerCount, jobs.length) }, () => pump()));

const totals = { tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 };
let anyFailed = false;
for (const res of results) {
  if (res.code !== 0) anyFailed = true;
  for (const key of Object.keys(totals)) totals[key] += res.counts[key];
}
const wallMs = Math.round(performance.now() - suiteStart);
console.log(
  `\n${suite} summary: tests=${totals.tests} pass=${totals.pass} fail=${totals.fail} ` +
  `cancelled=${totals.cancelled} skipped=${totals.skipped} todo=${totals.todo} wall=${(wallMs / 1000).toFixed(2)}s`
);
process.exit(anyFailed ? 1 : 0);
