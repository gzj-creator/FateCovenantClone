import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const [evidence, output] = process.argv.slice(2);
if (!evidence || !output) throw new Error('Usage: report-interface-timings.mjs EVIDENCE_DIR OUTPUT.csv');

const catalog = JSON.parse(fs.readFileSync(new URL('../config/command-catalog.json', import.meta.url)));
const tcp = new Map(catalog.commands.map(command => [command.type, {
  transport: 'tcp', endpoint: command.type, name: command.name, probe: [], regression: []
}]));
const http = new Map();
function endpointFor({ method, route }) {
  const normalized = route.replace(/^\/banner\/[^/]+\/(?:android|[0-9]+)-banner[.]json$/, '/banner/:channel/:variant-banner.json')
    .replace(/^\/[^/]+-1088[.]html$/, '/:productCode-1088.html');
  return method + ' ' + normalized;
}

for (const mode of ['probe', 'regression']) {
  const folder = path.join(evidence, mode);
  for (const file of fs.readdirSync(folder).filter(name => name.endsWith('.ndjson'))) {
    for (const line of fs.readFileSync(path.join(folder, file), 'utf8').trim().split('\n')) {
      const event = JSON.parse(line);
      if (event.transport === 'tcp') {
        tcp.get(event.type)?.[mode].push(event);
      } else {
        const endpoint = endpointFor(event);
        if (mode === 'probe' && !http.has(endpoint)) {
          http.set(endpoint, { transport: 'http', endpoint, name: '', probe: [], regression: [] });
        }
        http.get(endpoint)?.[mode].push(event);
      }
    }
  }
}

function distribution(samples) {
  if (!samples.length) return ['', '', ''];
  const sorted = samples.map(sample => sample.handlerMs).sort((a, b) => a - b);
  // Middle position for the median and nearest rank for the 95th percentile.
  const middle = (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
  return [middle, sorted[Math.ceil(0.95 * sorted.length) - 1], sorted.at(-1)].map(value => value.toFixed(3));
}

function responses(samples) {
  const counts = new Map();
  for (const sample of samples) {
    const key = sample.status ?? (sample.errorCode == null ? sample.outcome : sample.outcome + ':' + sample.errorCode);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].sort().map(([key, count]) => key + '=' + count).join(' ');
}

const accepted = sample => sample.transport === 'tcp'
  ? sample.outcome === 'body' || sample.outcome === 'empty'
  : sample.status >= 200 && sample.status < 300;
const rows = [...tcp.values(), ...[...http.values()].sort((a, b) => a.endpoint.localeCompare(b.endpoint))];
assert.equal(tcp.size, catalog.total);
assert.equal(http.size, 58);
assert.ok(rows.every(row => row.probe.length >= 3), 'Incomplete ingress probe coverage');
const columns = [
  'transport', 'endpoint', 'name', 'probe_n', 'probe_outcomes', 'probe_p50_ms', 'probe_p95_ms', 'probe_max_ms',
  'regression_n', 'regression_outcomes', 'regression_accepted_n', 'regression_accepted_p50_ms',
  'regression_accepted_p95_ms', 'regression_accepted_max_ms'
];
const csv = value => '"' + String(value).replaceAll('"', '""') + '"';
const summary = rows.map(row => {
  const successful = row.regression.filter(accepted);
  return [
    row.transport, row.endpoint, row.name, row.probe.length, responses(row.probe), ...distribution(row.probe),
    row.regression.length, responses(row.regression), successful.length, ...distribution(successful)
  ].map(csv).join(',');
});
fs.writeFileSync(output, [columns.join(','), ...summary].join('\n') + '\n');
for (const transport of ['tcp', 'http']) {
  const selected = rows.filter(row => row.transport === transport);
  console.log(JSON.stringify({
    transport,
    probedEndpoints: selected.length,
    probeSamples: selected.reduce((count, row) => count + row.probe.length, 0),
    regressionEndpoints: selected.filter(row => row.regression.length).length,
    regressionAcceptedEndpoints: selected.filter(row => row.regression.some(accepted)).length,
    regressionSamples: selected.reduce((count, row) => count + row.regression.length, 0)
  }));
}
