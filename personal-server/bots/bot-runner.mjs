import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { defaultDataDirectory } from '../assets.mjs';
import { createGameCodec } from '../protocol/game-codec.mjs';
import { createBotStore } from './bot-store.mjs';
import { createBotClient } from './bot-client.mjs';
import { runBotSession } from './bot-brain.mjs';

export function createBotRunner({
  databasePath,
  sdkUrl,
  gameHost = '127.0.0.1',
  gamePort,
  adminUrl,
  adminToken,
  serverId = 1,
  serverOpenedAt = Math.floor(Date.now() / 1000),
  now = Date.now,
  rand = Math.random,
  maxPerTick = 2,
  logger = event => console.log(JSON.stringify({ time: new Date().toISOString(), ...event }))
}) {
  const store = createBotStore({ databasePath, serverOpenedAt, now });
  const codec = createGameCodec();
  let running = false;
  let timer = null;
  let stopped = false;

  async function runOneTick({ force = false, limit = maxPerTick } = {}) {
    if (running) return { skipped: 'busy', processed: [] };
    running = true;
    try {
      const config = store.getConfig();
      if (!config.enabled && !force) {
        return { skipped: 'disabled', processed: [] };
      }
      store.syncRoster(config, { openedAt: serverOpenedAt });
      const nowSec = Math.floor(Number(now()) / 1000);
      const due = store.dueBots(nowSec, limit);
      const botRoleIds = store.botRoleIdSet();
      const processed = [];

      for (const bot of due) {
        if (stopped) break;
        const client = createBotClient({
          sdkUrl,
          gameHost,
          gamePort,
          adminUrl,
          adminToken,
          serverId,
          codec
        });
        const result = await runBotSession({
          client,
          bot,
          config,
          serverOpenedAt,
          nowSec,
          botRoleIds,
          rand,
          logger
        });
        const updated = store.updateBot(bot.bot_id, result.patch);
        store.appendLog(bot.bot_id, result.ok ? 'session_ok' : 'session_error', {
          roleId: updated?.role_id ?? null,
          actions: result.actions,
          spentCents: updated?.spent_cents ?? bot.spent_cents,
          level: updated?.last_level ?? bot.last_level,
          power: updated?.last_power ?? bot.last_power,
          errors: result.errors.slice(0, 3)
        });
        processed.push({ botId: bot.bot_id, ok: result.ok, actions: result.actions, errors: result.errors, bot: updated });
      }
      return { skipped: null, processed };
    } finally {
      running = false;
    }
  }

  function start({ unref = false } = {}) {
    if (timer) return;
    stopped = false;
    const scheduleNext = () => {
      if (stopped) return;
      const cfg = store.getConfig();
      const delay = Math.max(2000, cfg.pacing.tickIntervalMs);
      timer = setTimeout(async () => {
        try {
          await runOneTick();
        } catch (error) {
          try { logger({ event: 'bot_runner_tick_error', error: String(error?.message ?? error) }); } catch {}
        }
        scheduleNext();
      }, delay);
      if (unref) timer.unref?.();
    };
    scheduleNext();
    logger({ event: 'bot_runner_started', serverId, gamePort, sdkUrl });
  }

  function stop() {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
    store.close();
  }

  return { store, runOneTick, start, stop };
}

function parseCliArgs(argv) {
  const args = { dataDir: process.env.FC_LOCAL_DATA ?? defaultDataDirectory, once: false, enable: false };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--data-dir' && argv[i + 1]) args.dataDir = argv[++i];
    else if (token === '--once') args.once = true;
    else if (token === '--enable') args.enable = true;
  }
  return args;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const cli = parseCliArgs(process.argv.slice(2));
  const dataDir = path.resolve(cli.dataDir);
  const serverInfoPath = path.join(dataDir, 'server.local-only.json');
  const adminKeyPath = path.join(dataDir, 'admin-key.local-only.txt');
  if (!fs.existsSync(serverInfoPath)) {
    console.error(`server.local-only.json not found in ${dataDir}. Start local-server.mjs first.`);
    process.exit(1);
  }
  const serverInfo = JSON.parse(fs.readFileSync(serverInfoPath, 'utf8'));
  const adminToken = fs.existsSync(adminKeyPath) ? fs.readFileSync(adminKeyPath, 'utf8').trim() : null;
  const bound = serverInfo.boundPorts ?? {};
  const runner = createBotRunner({
    databasePath: path.join(dataDir, 'bots.local-only.sqlite'),
    sdkUrl: `http://127.0.0.1:${bound.sdk ?? 18880}`,
    gameHost: '127.0.0.1',
    gamePort: bound.game ?? 19090,
    adminUrl: `http://127.0.0.1:${bound.admin ?? 18883}`,
    adminToken,
    serverId: serverInfo.activeServerId ?? 1,
    serverOpenedAt: serverInfo.serverOpenedAt ?? Math.floor(Date.now() / 1000)
  });

  if (cli.enable) {
    const cfg = runner.store.getConfig();
    runner.store.saveConfig({ ...cfg, enabled: true });
  }

  if (cli.once) {
    const result = await runner.runOneTick({ force: true, limit: 10 });
    console.log(JSON.stringify(result, null, 2));
    runner.stop();
  } else {
    runner.start();
    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.once(signal, () => {
        runner.stop();
        process.exit(0);
      });
    }
  }
}
