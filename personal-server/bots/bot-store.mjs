import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  BOT_NICKNAME_POOL,
  DEFAULT_BOT_CONFIG,
  allocateTierCounts,
  createSeededRandom,
  generateActiveHours,
  normalizeBotConfig
} from './bot-config.mjs';

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS bot_config (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  config_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bot_profiles (
  bot_id TEXT PRIMARY KEY,
  phone TEXT UNIQUE NOT NULL,
  account_id TEXT NOT NULL,
  role_id INTEGER,
  nickname TEXT NOT NULL,
  tier TEXT NOT NULL,
  total_budget_cents INTEGER NOT NULL CHECK(total_budget_cents >= 0),
  spent_cents INTEGER NOT NULL DEFAULT 0 CHECK(spent_cents >= 0),
  credited_cents INTEGER NOT NULL DEFAULT 0 CHECK(credited_cents >= 0),
  join_offset_sec INTEGER NOT NULL DEFAULT 0,
  active_hours_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  last_session_at INTEGER,
  next_session_at INTEGER NOT NULL,
  last_level INTEGER NOT NULL DEFAULT 1,
  last_power INTEGER NOT NULL DEFAULT 0,
  last_mission_id INTEGER NOT NULL DEFAULT 0,
  last_guild_id TEXT,
  last_error TEXT,
  stats_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS bot_profiles_due_idx ON bot_profiles(status, next_session_at);

CREATE TABLE IF NOT EXISTS bot_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id TEXT NOT NULL,
  event TEXT NOT NULL,
  details_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS bot_logs_created_idx ON bot_logs(id DESC);
`;

const MAX_LOG_ROWS = 500;

function pad(num, width) {
  return String(num).padStart(width, '0');
}

export function createBotStore({ databasePath, serverOpenedAt = Math.floor(Date.now() / 1000), now = Date.now, seed = null } = {}) {
  if (!databasePath) throw new TypeError('databasePath is required');
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  const db = new DatabaseSync(databasePath);
  db.exec(SCHEMA);

  const isoNow = () => new Date(Number(now())).toISOString();
  const secNow = () => Math.floor(Number(now()) / 1000);

  function getConfig() {
    const row = db.prepare('SELECT config_json FROM bot_config WHERE id = 1').get();
    if (!row) return normalizeBotConfig(DEFAULT_BOT_CONFIG);
    try {
      return normalizeBotConfig(JSON.parse(row.config_json));
    } catch {
      return normalizeBotConfig(DEFAULT_BOT_CONFIG);
    }
  }

  function saveConfig(rawConfig) {
    const config = normalizeBotConfig(rawConfig);
    const stamp = isoNow();
    db.prepare(`INSERT INTO bot_config (id, config_json, updated_at) VALUES (1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`)
      .run(JSON.stringify(config), stamp);
    return config;
  }

  function listBots() {
    return db.prepare('SELECT * FROM bot_profiles ORDER BY bot_id ASC').all().map(hydrateBot);
  }

  function hydrateBot(row) {
    if (!row) return null;
    return {
      ...row,
      role_id: row.role_id == null ? null : Number(row.role_id),
      total_budget_cents: Number(row.total_budget_cents),
      spent_cents: Number(row.spent_cents),
      credited_cents: Number(row.credited_cents),
      join_offset_sec: Number(row.join_offset_sec),
      last_session_at: row.last_session_at == null ? null : Number(row.last_session_at),
      next_session_at: Number(row.next_session_at),
      last_level: Number(row.last_level),
      last_power: Number(row.last_power),
      last_mission_id: Number(row.last_mission_id),
      active_hours: JSON.parse(row.active_hours_json || '[]'),
      stats: JSON.parse(row.stats_json || '{}')
    };
  }

  function getBot(botId) {
    return hydrateBot(db.prepare('SELECT * FROM bot_profiles WHERE bot_id = ?').get(botId));
  }

  function syncRoster(config = getConfig(), { openedAt = serverOpenedAt, forceRegenerate = false } = {}) {
    const stamp = isoNow();
    const currentSec = secNow();
    const baseOpenedAt = Number.isSafeInteger(Number(openedAt)) && Number(openedAt) > 0 ? Number(openedAt) : currentSec;

    if (forceRegenerate) {
      db.prepare('DELETE FROM bot_profiles').run();
    }

    const existing = listBots();
    const existingById = new Map(existing.map(b => [b.bot_id, b]));
    const usedNames = new Set(existing.map(b => b.nickname));
    const rand = createSeededRandom(seed ?? (baseOpenedAt ^ 0x51a7f3));
    const tierCounts = allocateTierCounts(config.botCount, config.tiers);

    // Build ordered tier sequence: whales first so bot-001..bot-002 are leaders,
    // followed by dolphins, monthly, f2p.
    const tierList = [];
    for (const tierKey of ['whale', 'dolphin', 'monthly', 'f2p']) {
      for (let i = 0; i < (tierCounts[tierKey] ?? 0); i++) tierList.push(tierKey);
    }

    const pickNickname = index => {
      for (let attempt = 0; attempt < BOT_NICKNAME_POOL.length; attempt++) {
        const candidate = BOT_NICKNAME_POOL[(index + attempt * 7) % BOT_NICKNAME_POOL.length];
        if (!usedNames.has(candidate)) {
          usedNames.add(candidate);
          return candidate;
        }
      }
      const fallback = `旅者${pad(index + 1, 3)}`;
      usedNames.add(fallback);
      return fallback;
    };

    const insertStmt = db.prepare(`INSERT INTO bot_profiles (
      bot_id, phone, account_id, role_id, nickname, tier,
      total_budget_cents, spent_cents, credited_cents,
      join_offset_sec, active_hours_json, status,
      last_session_at, next_session_at, last_level, last_power,
      last_mission_id, last_guild_id, last_error, stats_json,
      created_at, updated_at
    ) VALUES (?, ?, ?, NULL, ?, ?, ?, 0, 0, ?, ?, 'pending', NULL, ?, 1, 0, 0, NULL, NULL, '{}', ?, ?)`);

    const updateTierBudgetStmt = db.prepare(`UPDATE bot_profiles
      SET tier = ?, total_budget_cents = ?, updated_at = ?
      WHERE bot_id = ?`);

    const staggerSec = Math.max(0, Math.round(config.pacing.staggerJoinHours * 3600));

    for (let i = 0; i < config.botCount; i++) {
      const botId = `bot-${pad(i + 1, 3)}`;
      const tier = tierList[i] ?? 'f2p';
      const tierCfg = config.tiers[tier] ?? DEFAULT_BOT_CONFIG.tiers.f2p;
      const minCents = Math.round(tierCfg.minYuan * 100);
      const maxCents = Math.round(tierCfg.maxYuan * 100);
      const budgetYuan = minCents === maxCents
        ? tierCfg.minYuan
        : Math.round(tierCfg.minYuan + rand() * (tierCfg.maxYuan - tierCfg.minYuan));
      const budgetCents = budgetYuan * 100;

      const prev = existingById.get(botId);
      if (prev) {
        // Keep existing bot identity & spent progress; clamp budget if admin raised/lowered tier bounds.
        const adjustedBudget = prev.tier !== tier
          ? Math.max(prev.spent_cents, budgetCents)
          : Math.max(prev.spent_cents, Math.min(maxCents, Math.max(minCents, prev.total_budget_cents)));
        if (prev.tier !== tier || adjustedBudget !== prev.total_budget_cents) {
          updateTierBudgetStmt.run(tier, adjustedBudget, stamp, botId);
        }
        continue;
      }

      const phone = `198${pad(i + 1, 8)}`;
      const accountId = `local-phone-${phone}`;
      const nickname = pickNickname(i);
      // Whales join earlier (first 15% of stagger window); 15% of lower tiers join on Day 2.
      let joinOffsetSec = 0;
      if (staggerSec > 0) {
        if (tier === 'whale') {
          joinOffsetSec = Math.floor(rand() * Math.max(60, staggerSec * 0.15));
        } else if (tier === 'f2p' && rand() < 0.2) {
          joinOffsetSec = 86400 + Math.floor(rand() * staggerSec);
        } else {
          joinOffsetSec = Math.floor(rand() * staggerSec);
        }
      }
      const nextSessionAt = baseOpenedAt + joinOffsetSec;
      const activeHours = generateActiveHours(tier, rand);
      insertStmt.run(
        botId, phone, accountId, nickname, tier,
        budgetCents, joinOffsetSec, JSON.stringify(activeHours),
        nextSessionAt, stamp, stamp
      );
    }

    // Pause extra bots if botCount was reduced (never delete registered accounts).
    const activeIds = new Set(Array.from({ length: config.botCount }, (_, i) => `bot-${pad(i + 1, 3)}`));
    for (const bot of existing) {
      if (!activeIds.has(bot.bot_id) && bot.status !== 'paused') {
        db.prepare(`UPDATE bot_profiles SET status = 'paused', updated_at = ? WHERE bot_id = ?`).run(stamp, bot.bot_id);
      } else if (activeIds.has(bot.bot_id) && bot.status === 'paused') {
        db.prepare(`UPDATE bot_profiles SET status = ?, updated_at = ? WHERE bot_id = ?`)
          .run(bot.role_id ? 'active' : 'pending', stamp, bot.bot_id);
      }
    }

    return listBots();
  }

  function dueBots(atSec = secNow(), limit = 4) {
    return db.prepare(`SELECT * FROM bot_profiles
      WHERE status IN ('pending', 'active') AND next_session_at <= ?
      ORDER BY next_session_at ASC, bot_id ASC
      LIMIT ?`).all(atSec, limit).map(hydrateBot);
  }

  function updateBot(botId, patch) {
    const allowed = [
      'role_id', 'nickname', 'spent_cents', 'credited_cents', 'status',
      'last_session_at', 'next_session_at', 'last_level', 'last_power',
      'last_mission_id', 'last_guild_id', 'last_error'
    ];
    const sets = [];
    const values = [];
    for (const key of allowed) {
      if (Object.hasOwn(patch, key)) {
        sets.push(`${key} = ?`);
        values.push(patch[key]);
      }
    }
    if (Object.hasOwn(patch, 'stats')) {
      sets.push('stats_json = ?');
      values.push(JSON.stringify(patch.stats ?? {}));
    }
    if (!sets.length) return getBot(botId);
    sets.push('updated_at = ?');
    values.push(isoNow(), botId);
    db.prepare(`UPDATE bot_profiles SET ${sets.join(', ')} WHERE bot_id = ?`).run(...values);
    return getBot(botId);
  }

  function appendLog(botId, event, details = {}) {
    db.prepare('INSERT INTO bot_logs (bot_id, event, details_json, created_at) VALUES (?, ?, ?, ?)')
      .run(String(botId ?? 'system'), String(event), JSON.stringify(details), isoNow());
    // Trim old logs periodically to keep DB small.
    db.prepare(`DELETE FROM bot_logs WHERE id NOT IN (SELECT id FROM bot_logs ORDER BY id DESC LIMIT ?)`).run(MAX_LOG_ROWS);
  }

  function recentLogs(limit = 50) {
    return db.prepare('SELECT id, bot_id, event, details_json, created_at FROM bot_logs ORDER BY id DESC LIMIT ?')
      .all(limit)
      .map(row => ({
        id: Number(row.id),
        bot_id: row.bot_id,
        event: row.event,
        details: JSON.parse(row.details_json || '{}'),
        created_at: row.created_at
      }));
  }

  function botRoleIdSet() {
    const rows = db.prepare('SELECT role_id FROM bot_profiles WHERE role_id IS NOT NULL').all();
    return new Set(rows.map(r => Number(r.role_id)));
  }

  function summary() {
    const bots = listBots();
    let totalBudgetCents = 0;
    let totalSpentCents = 0;
    let activeCount = 0;
    let pendingCount = 0;
    let pausedCount = 0;
    let errorCount = 0;
    const guilds = new Set();
    for (const bot of bots) {
      if (bot.status !== 'paused') {
        totalBudgetCents += bot.total_budget_cents;
        totalSpentCents += bot.spent_cents;
      }
      if (bot.status === 'active') activeCount++;
      else if (bot.status === 'pending') pendingCount++;
      else if (bot.status === 'paused') pausedCount++;
      if (bot.last_error) errorCount++;
      if (bot.last_guild_id) guilds.add(bot.last_guild_id);
    }
    return {
      totalBots: bots.length,
      activeCount,
      pendingCount,
      pausedCount,
      errorCount,
      guildCount: guilds.size,
      totalBudgetCents,
      totalSpentCents
    };
  }

  function close() {
    db.close();
  }

  return {
    getConfig,
    saveConfig,
    syncRoster,
    listBots,
    getBot,
    dueBots,
    updateBot,
    appendLog,
    recentLogs,
    botRoleIdSet,
    summary,
    close
  };
}

// Adapter exposed to admin/server.mjs for the GM dashboard and bot runner.
export function createBotOperations({ databasePath, serverOpenedAt, gameStore = null, now = Date.now, logger = () => {} }) {
  const store = createBotStore({ databasePath, serverOpenedAt, now });
  // Ensure initial config + roster exist on first boot (disabled by default).
  const initialConfig = store.getConfig();
  if (store.listBots().length === 0) {
    store.syncRoster(initialConfig, { openedAt: serverOpenedAt });
  }

  function socialHints(rawRoleId) {
    const roleId = Number(rawRoleId);
    const botRoleIds = store.botRoleIdSet();
    const empty = {
      roleId: Number.isSafeInteger(roleId) && roleId > 0 ? roleId : 0,
      pendingFriendApplies: [],
      friendIds: [],
      pendingGuildApplies: [],
      realPlayerGuilds: [],
      botGuildCount: 0
    };
    if (!gameStore?.inspect || !empty.roleId) return empty;
    return gameStore.inspect(db => {
      const hasTable = name => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
      const pendingFriendApplies = hasTable('friend_applies')
        ? db.prepare('SELECT applicant_role_id FROM friend_applies WHERE role_id=? ORDER BY applicant_role_id').all(roleId).map(r => Number(r.applicant_role_id))
        : [];
      const friendIds = hasTable('friend_links')
        ? db.prepare('SELECT friend_role_id FROM friend_links WHERE role_id=? ORDER BY friend_role_id').all(roleId).map(r => Number(r.friend_role_id))
        : [];

      const realPlayerGuilds = [];
      let botGuildCount = 0;
      let pendingGuildApplies = [];
      if (hasTable('guild_directory')) {
        const guilds = db.prepare('SELECT guild_id, name, leader_role_id, member_count FROM guild_directory ORDER BY guild_id ASC').all();
        let myLedGuildId = null;
        for (const g of guilds) {
          const leader = Number(g.leader_role_id);
          if (leader === roleId) myLedGuildId = Number(g.guild_id);
          if (botRoleIds.has(leader)) botGuildCount++;
          else realPlayerGuilds.push({
            guild_id: Number(g.guild_id),
            name: g.name,
            leader_role_id: leader,
            member_count: Number(g.member_count ?? 0)
          });
        }
        if (myLedGuildId && hasTable('guild_apply_inbox')) {
          pendingGuildApplies = db.prepare('SELECT role_id FROM guild_apply_inbox WHERE guild_id=? ORDER BY apply_time ASC').all(myLedGuildId).map(r => Number(r.role_id));
        }
      }
      const roleRow = hasTable('roles')
        ? db.prepare('SELECT profile_json FROM roles WHERE role_id=?').get(roleId)
        : null;
      let roleLevel = 1;
      try {
        roleLevel = Math.max(1, Number(JSON.parse(roleRow?.profile_json ?? '{}')?.level ?? 1));
      } catch {
        roleLevel = 1;
      }
      const powerRow = hasTable('rank_entries')
        ? db.prepare('SELECT value FROM rank_entries WHERE rank_id=3 AND participant_id=?').get(String(roleId))
        : null;
      const rolePower = Math.max(0, Number(powerRow?.value ?? 0) || 0);
      const drawRankRow = hasTable('rank_entries')
        ? db.prepare('SELECT value FROM rank_entries WHERE rank_id=23 AND participant_id=?').get(String(roleId))
        : null;
      const normalDrawCount = Math.max(0, Number(drawRankRow?.value ?? 0) || 0);
      const resourceRows = hasTable('resources')
        ? db.prepare("SELECT tid, amount FROM resources WHERE role_id=? AND CAST(amount AS INTEGER) > 0").all(roleId)
        : [];
      const resources = {};
      for (const row of resourceRows) resources[String(row.tid)] = String(row.amount ?? '0');

      const activeActivities = [];
      if (hasTable('activity_instances')) {
        try {
          const rows = db.prepare(
            "SELECT activity_id, family, start_time, end_time FROM activity_instances WHERE status = 'open' OR status = 'active' ORDER BY activity_id ASC"
          ).all();
          for (const row of rows) {
            const actId = Number(row.activity_id ?? 0);
            if (actId > 0) {
              activeActivities.push({
                actId,
                family: String(row.family ?? ''),
                startTime: Number(row.start_time ?? 0),
                endTime: Number(row.end_time ?? 0)
              });
            }
          }
        } catch {}
      }

      return {
        roleId,
        roleLevel,
        rolePower,
        normalDrawCount,
        resources,
        activeActivities,
        pendingFriendApplies,
        friendIds,
        pendingGuildApplies,
        realPlayerGuilds,
        botGuildCount
      };
    });
  }

  return {
    store,
    socialHints,
    snapshot() {
      const config = store.getConfig();
      return {
        config,
        summary: store.summary(),
        bots: store.listBots(),
        recentLogs: store.recentLogs(40)
      };
    },
    updateConfig(input = {}) {
      const prev = store.getConfig();
      const merged = {
        ...prev,
        ...input,
        tiers: input.tiers ? { ...prev.tiers, ...input.tiers } : prev.tiers,
        social: input.social ? { ...prev.social, ...input.social } : prev.social,
        pacing: input.pacing ? { ...prev.pacing, ...input.pacing } : prev.pacing
      };
      const config = store.saveConfig(merged);
      store.syncRoster(config, { openedAt: serverOpenedAt });
      store.appendLog('admin', 'config_updated', {
        enabled: config.enabled,
        botCount: config.botCount,
        whaleBudgetMinYuan: config.whaleBudgetMinYuan,
        whaleBudgetMaxYuan: config.whaleBudgetMaxYuan
      });
      try { logger({ event: 'bot_config_updated', botCount: config.botCount, enabled: config.enabled }); } catch {}
      return this.snapshot();
    },
    toggle(input = {}) {
      const prev = store.getConfig();
      const enabled = typeof input.enabled === 'boolean' ? input.enabled : !prev.enabled;
      const config = store.saveConfig({ ...prev, enabled });
      store.appendLog('admin', enabled ? 'bots_enabled' : 'bots_paused', { enabled });
      try { logger({ event: 'bot_runner_toggled', enabled }); } catch {}
      return this.snapshot();
    },
    reset(input = {}) {
      const config = store.getConfig();
      store.syncRoster(config, { openedAt: serverOpenedAt, forceRegenerate: true });
      store.appendLog('admin', 'roster_reset', { botCount: config.botCount, reason: String(input.reason ?? '') });
      return this.snapshot();
    },
    close() {
      store.close();
    }
  };
}
