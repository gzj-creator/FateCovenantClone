// Shared session context for Smart Bot v2 (Phase 4).
// Manages snapshot state, authoritative FunOpen gates, per-game-day daily ledger,
// command cooldowns, RPC budget circuit-breaker, and structured coverage metrics.

import { evaluateBotGates } from './bot-gates.mjs';

const DEFAULT_MAX_RPC_PER_SESSION = 900;
const DEFAULT_MAX_SESSION_MS = 55000;

export function createBotSessionContext({
  client,
  bot,
  config,
  persona,
  tables,
  serverDay,
  nowSec,
  botRoleIds = new Set(),
  rand = Math.random,
  maxRpcPerSession = DEFAULT_MAX_RPC_PER_SESSION,
  maxSessionMs = DEFAULT_MAX_SESSION_MS
}) {
  const startedAtMs = Date.now();
  const prevLedger = bot.stats?.dailyLedger;
  const dailyDone = new Set(
    prevLedger && Number(prevLedger.day) === Number(serverDay) && Array.isArray(prevLedger.done)
      ? prevLedger.done
      : []
  );

  // Per-session failure tracking: if the exact same key fails twice in one session,
  // skip further redundant calls until progress occurs.
  const failCounts = new Map();
  const actions = [];
  const errors = [];
  const coverage = {
    rewards: new Set(),
    develop: new Set(),
    pve: new Set(),
    guild: new Set(),
    shops: new Set(),
    activities: new Set()
  };

  const ctx = {
    client,
    bot,
    config,
    persona,
    tables,
    serverDay,
    nowSec,
    botRoleIds,
    rand,
    authCache: null,
    snapshot: null,
    hints: null,
    roleId: Number(bot.role_id ?? 0),
    missionId: Number(bot.last_mission_id ?? 0),
    guildId: bot.last_guild_id ?? null,
    peakTowerLayer: Number(bot.stats?.peakTowerLayer ?? 0),
    normalDrawCount: 0,
    spentCents: Number(bot.spent_cents ?? 0),
    creditedCents: Number(bot.credited_cents ?? 0),
    activeLoc: [],
    rankedHeroes: [],
    actions,
    errors,
    coverage,
    dailyDone,

    isBudgetExhausted() {
      const rpcCount = Number(client.stats?.rpcCount ?? 0);
      if (rpcCount >= maxRpcPerSession) return true;
      if (Date.now() - startedAtMs >= maxSessionMs) return true;
      return false;
    },

    isDoneToday(key) {
      return dailyDone.has(key);
    },

    markDoneToday(key) {
      dailyDone.add(key);
    },

    shouldSkip(key, maxFails = 2) {
      return (failCounts.get(key) ?? 0) >= maxFails;
    },

    recordFail(key) {
      failCounts.set(key, (failCounts.get(key) ?? 0) + 1);
    },

    resetFails() {
      failCounts.clear();
    },

    recordCoverage(category, tag) {
      if (coverage[category]) coverage[category].add(tag);
    },

    resourceAmount(tid) {
      return Number(ctx.snapshot?.resources?.get?.(String(tid)) ?? 0n);
    },

    gates() {
      return evaluateBotGates({
        openFeatures: ctx.snapshot?.openFeatures,
        level: ctx.snapshot?.level ?? 1,
        missionId: ctx.missionId,
        sectionOrderIndex: tables.sectionOrderIndex,
        normalDrawCount: ctx.normalDrawCount,
        serverDay
      });
    },

    async refreshSnapshot() {
      client.close();
      const login = await client.connectAndLogin({
        phone: bot.phone,
        userId: ctx.authCache?.userId,
        accessToken: ctx.authCache?.accessToken
      });
      ctx.authCache = login.auth;
      ctx.snapshot = login.snapshot;
      if (ctx.snapshot.roleId) ctx.roleId = ctx.snapshot.roleId;
      if (ctx.snapshot.missionId) ctx.missionId = ctx.snapshot.missionId;
      if (ctx.snapshot.guildId) ctx.guildId = ctx.snapshot.guildId;
      if (ctx.snapshot.peakTowerLayer != null) ctx.peakTowerLayer = ctx.snapshot.peakTowerLayer;
      return ctx.snapshot;
    },

    async fetchHints() {
      if (!ctx.roleId) return null;
      try {
        const h = await client.adminGet(`/api/bots/social-hints?roleId=${ctx.roleId}`);
        ctx.hints = h;
        if (h?.resources && typeof h.resources === 'object' && ctx.snapshot?.resources) {
          ctx.snapshot.resources.clear();
          for (const [tid, amount] of Object.entries(h.resources)) {
            try { ctx.snapshot.resources.set(String(tid), BigInt(amount)); } catch {}
          }
        }
        if (Number(h?.roleLevel) > 0 && ctx.snapshot) ctx.snapshot.level = Number(h.roleLevel);
        if (Number(h?.rolePower) > 0 && ctx.snapshot) ctx.snapshot.power = Number(h.rolePower);
        if (Number(h?.normalDrawCount) >= 0) ctx.normalDrawCount = Number(h.normalDrawCount);
        return h;
      } catch {
        return null;
      }
    },

    async safeStep(name, fn, { critical = false } = {}) {
      if (!critical && ctx.isBudgetExhausted()) return false;
      try {
        const res = await fn();
        if (res !== false && res != null) {
          if (!actions.includes(name)) actions.push(name);
        }
        return res;
      } catch (error) {
        errors.push(`${name}: ${error?.message ?? error}`);
        return null;
      }
    },

    exportLedgerAndCoverage() {
      return {
        dailyLedger: {
          day: serverDay,
          done: [...dailyDone].slice(-80)
        },
        coverage: {
          rewards: [...coverage.rewards],
          develop: [...coverage.develop],
          pve: [...coverage.pve],
          guild: [...coverage.guild],
          shops: [...coverage.shops],
          activities: [...coverage.activities]
        },
        rpcCount: Number(client.stats?.rpcCount ?? 0)
      };
    }
  };

  return ctx;
}
