import { channel } from 'node:diagnostics_channel';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const directory = process.env.FC_INTERFACE_TIMINGS_DIR;
if (directory) {
  mkdirSync(directory, { recursive: true });
  const output = path.join(directory, process.pid + '.ndjson');
  const fixture = path.basename(process.argv[1] ?? '');
  const mode = process.env.FC_INTERFACE_TIMINGS_MODE ?? 'regression';
  const record = event => appendFileSync(output, JSON.stringify({ mode, fixture, ...event }) + '\n');
  const httpStart = new WeakMap();
  channel('fate-covenant.gateway.response').subscribe(event => record({ transport: 'tcp', ...event }));
  channel('http.server.request.start').subscribe(({ request }) => httpStart.set(request, performance.now()));
  channel('http.server.response.finish').subscribe(({ request, response }) => {
    const start = httpStart.get(request);
    if (start === undefined) return;
    record({
      transport: 'http', method: request.method, route: request.url.split('?')[0],
      status: response.statusCode, handlerMs: performance.now() - start
    });
  });
}
