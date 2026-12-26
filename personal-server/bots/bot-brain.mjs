import { readMissionTables } from '../config/mission-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readPeakTowerTables } from '../config/peak-tower-tables.mjs';
import { serverDayNumber } from '../game/activity-calendar.mjs';
import {
  BOT_GUILD_NAMES,
  allowedCumulativeBudgetCents
} from './bot-config.mjs';

const DIAMOND_TID = '101500';
const ADVENTURE_TICKET_TID = '1001001';
const ELITE_TICKET_TID = '1001002';

let cachedTables = null;
function loadStaticTables() {
  if (cachedTables) return cachedTables;
  const mission = readMissionTables();
  const hero = readHeroTables();
  const peakTower = readPeakTowerTables();

  // Ordered main-line mission sections (sorted by chapter, index).
  const orderedSections = [...mission.sections.values()]
    .sort((a, b) => Number(a.belong_chapter) - Number(b.belong_chapter) || Number(a.index) - Number(b.index));

  // Ordered peak tower layers.
  const orderedTower = [...(peakTower?.tower?.values?.() ?? [])]
    .sort((a, b) => Number(a.layer ?? a.tid) - Number(b.layer ?? b.tid));

  cachedTables = { mission, hero, peakTower, orderedSections, orderedTower };
  return cachedTables;
}

// Compute the next main-line section after `currentMissionId`.
function nextMissionSection(orderedSections, currentMissionId) {
  if (!orderedSections.length) return null;
  if (!currentMissionId || currentMissionId <= 0) return orderedSections[0];
  const idx = orderedSections.findIndex(s => Number(s.tid) === Number(currentMissionId));
  if (idx < 0) return orderedSections[0];
  return orderedSections[idx + 1] ?? null;
}

// Choose candidate products to attempt within `remainingCents` for the bot's tier.
function selectCandidateProducts(catalog, remainingCents, tier, maxCandidates = 12) {
  if (!Array.isArray(catalog) || remainingCents <= 0) return [];
  const affordable = catalog
    .filter(p => Number(p.price_cents) > 0 && Number(p.price_cents) <= remainingCents)
    .sort((a, b) => {
      // Prefer standard diamond top-ups (type=1), monthly/permanent cards, and general packs first.
      const rankType = t => (t === 1 ? 0 : (t === 2 || t === 3 || t === 25 ? 1 : 2));
      const diff = rankType(Number(a.type)) - rankType(Number(b.type));
      if (diff !== 0) return diff;
      if (tier === 'whale' || tier === 'dolphin') {
        return Number(b.price_cents) - Number(a.price_cents);
      }
      return Number(a.price_cents) - Number(b.price_cents);
    });
  return affordable.slice(0, maxCandidates);
}

function heroScore(hero, heroTable) {
  const cfg = heroTable?.get?.(Number(hero.tid));
  const quality = Number(cfg?.quality ?? 20);
  const star = Number(hero.star ?? 0);
  const lv = Number(hero.lv ?? hero.level ?? 1);
  return quality * 10000 + star * 500 + lv;
}

// Compute next session timestamp respecting the bot's active hours (UTC+8) and
// configured min/max session interval with natural jitter.
export function scheduleNextSessionAt(bot, config, nowSec, rand = Math.random) {
  const minInt = config.pacing.minSessionIntervalSec;
  const maxInt = config.pacing.maxSessionIntervalSec;
  const delta = minInt + Math.floor(rand() * Math.max(1, maxInt - minInt));
  let candidate = nowSec + delta;

  const activeHours = Array.isArray(bot.active_hours) && bot.active_hours.length
    ? bot.active_hours
    : [8, 12, 19, 20, 21, 22];

  // Shift forward up to 12 hours if candidate falls outside active hours (UTC+8).
  for (let step = 0; step < 12; step++) {
    const utc8Hour = Math.floor(((candidate + 8 * 3600) % 86400) / 3600);
    if (activeHours.includes(utc8Hour)) break;
    candidate += 3600;
  }
  return candidate;
}

// Execute a single realistic gameplay session for one bot over real HTTP + TCP.
export async function runBotSession({
  client,
  bot,
  config,
  serverOpenedAt,
  nowSec = Math.floor(Date.now() / 1000),
  botRoleIds = new Set(),
  rand = Math.random,
  logger = () => {}
}) {
  const tables = loadStaticTables();
  const actions = [];
  const errors = [];
  const safeStep = async (name, fn) => {
    try {
      const res = await fn();
      if (res !== false) actions.push(name);
      return res;
    } catch (error) {
      errors.push(`${name}: ${error?.message ?? error}`);
      return null;
    }
  };

  let snapshot = null;
  let spentCents = bot.spent_cents;
  let creditedCents = bot.credited_cents;
  let guildId = bot.last_guild_id;
  let missionId = bot.last_mission_id;
  let peakTowerLayer = 0;

  try {
    // 1. SDK Login + TCP Handshake + 909103
    const login = await client.connectAndLogin({ phone: bot.phone });
    snapshot = login.snapshot;
    const roleId = snapshot.roleId;
    if (!roleId) throw new Error('909103 login returned no roleId');
    missionId = snapshot.missionId || missionId;
    guildId = snapshot.guildId || guildId;
    peakTowerLayer = snapshot.peakTowerLayer || 0;

    // 2. First-time rename (if still default name)
    if (!snapshot.nickname || snapshot.nickname === 'Local Adventurer' || snapshot.nickname === '命运旅者') {
      await safeStep('rename', async () => {
        const res = await client.etfRpc(1301, [bot.nickname]);
        if (res.err) return false;
        snapshot.nickname = bot.nickname;
        return true;
      });
    }

    // 3. Claim any pending mail (welcome gifts, arena rewards, etc.)
    await safeStep('claim_mail', async () => {
      const res = await client.etfRpc(3005, []);
      return !res.err;
    });

    // 4. Budget-controlled spending (fixed budget + daily release curve)
    const serverDay = serverDayNumber(serverOpenedAt, nowSec);
    const allowedCents = allowedCumulativeBudgetCents(
      bot.total_budget_cents,
      serverDay,
      config.pacing.dailyBudgetWeights
    );
    const remainingForToday = Math.max(0, allowedCents - spentCents);
    if (remainingForToday >= 600) {
      await safeStep('spend_budget', async () => {
        const state = await client.adminGet('/api/state');
        const catalog = state?.products ?? [];
        const candidates = selectCandidateProducts(catalog, remainingForToday, bot.tier, 12);
        if (!candidates.length) return false;
        let boughtCount = 0;
        let left = remainingForToday;
        for (let i = 0; i < candidates.length && boughtCount < 2; i++) {
          const product = candidates[i];
          const productId = Number(product.id ?? product.product_id ?? product.tid);
          const priceCents = Number(product.price_cents);
          if (!Number.isSafeInteger(productId) || priceCents <= 0 || priceCents > left) continue;
          const reqSuffix = `${bot.bot_id}-d${serverDay}-${nowSec}-${i}`;
          try {
            // Credit exact price needed if current wallet balance is below priceCents,
            // then execute real purchase via wallet.buy().
            const accountRow = (state?.accounts ?? []).find(a => a.account_id === bot.account_id);
            const currentBalance = Number(accountRow?.balance_cents ?? 0);
            const needCredit = Math.max(0, priceCents - currentBalance);
            if (needCredit > 0) {
              await client.adminPost('/api/credit', {
                account_id: bot.account_id,
                amount_cents: needCredit,
                request_id: `credit-${reqSuffix}`,
                note: `bot-budget-day-${serverDay}`
              });
              creditedCents += needCredit;
              if (accountRow) accountRow.balance_cents = currentBalance + needCredit;
            }
            await client.adminPost('/api/purchase', {
              account_id: bot.account_id,
              product_id: productId,
              request_id: `buy-${reqSuffix}`
            });
            spentCents += priceCents;
            left -= priceCents;
            if (accountRow) accountRow.balance_cents = Math.max(0, Number(accountRow.balance_cents) - priceCents);
            boughtCount++;
          } catch {
            // Product may be activity-gated or hit purchase limit; skip cleanly.
          }
        }
        return boughtCount > 0;
      });
    }

    // 5. Recruit heroes (601) if tickets or surplus diamonds exist
    await safeStep('recruit', async () => {
      const advTickets = Number(snapshot.resources.get(ADVENTURE_TICKET_TID) ?? 0n);
      const eliteTickets = Number(snapshot.resources.get(ELITE_TICKET_TID) ?? 0n);
      const diamonds = Number(snapshot.resources.get(DIAMOND_TID) ?? 0n);
      let pulled = false;
      if (eliteTickets >= 10) {
        const r = await client.pbRpc(601, 'pb_draw_hero', { draw_lib: 2, point_draw_num: 10 });
        if (!r.err) pulled = true;
      } else if (advTickets >= 10) {
        const r = await client.pbRpc(601, 'pb_draw_hero', { draw_lib: 1, point_draw_num: 10 });
        if (!r.err) pulled = true;
      } else if (diamonds >= 2700) {
        // Keep at least 1000 diamonds in reserve (e.g. for guild creation / stamina).
        const r = await client.pbRpc(601, 'pb_draw_hero', { draw_lib: 1, point_draw_num: 10 });
        if (!r.err) pulled = true;
      } else if (advTickets >= 1) {
        const r = await client.pbRpc(601, 'pb_draw_hero', { draw_lib: 1, point_draw_num: 1 });
        if (!r.err) pulled = true;
      }
      return pulled;
    });

    // 6. Pick best 6 heroes for lineup (209) & level/break/star/equip
    const rankedHeroes = [...snapshot.heroes]
      .filter(h => h?.uid)
      .sort((a, b) => heroScore(b, tables.hero.Hero) - heroScore(a, tables.hero.Hero))
      .slice(0, 6);

    const activeLoc = rankedHeroes.map((h, idx) => ({
      hero_id: String(h.uid),
      loc: idx + 1
    }));

    if (activeLoc.length > 0) {
      await safeStep('lineup_update', async () => {
        const res = await client.pbRpc(209, 'pb_edit_pre_lineup_req', {
          pre_lineup_list: [{
            id: 1,
            team_id: 1,
            fighter_list: activeLoc.map(slot => ({ hero_id: slot.hero_id, loc: slot.loc }))
          }],
          handle_types: []
        });
        return !res.err;
      });

      // Hero upgrades (636), breakthroughs (638), star-ups (639), equip forge (1002)
      await safeStep('hero_develop', async () => {
        let progressed = false;
        for (let i = 0; i < rankedHeroes.length; i++) {
          const hero = rankedHeroes[i];
          const cellIndex = i + 1;
          const up = await client.pbRpc(636, 'pb_hero_up_lv_req', {
            hero_uid: String(hero.uid),
            cell_index: cellIndex,
            up_lv_count: 5
          });
          if (!up.err) progressed = true;
          else {
            const up1 = await client.pbRpc(636, 'pb_hero_up_lv_req', {
              hero_uid: String(hero.uid),
              cell_index: cellIndex,
              up_lv_count: 1
            });
            if (!up1.err) progressed = true;
          }
          const brk = await client.etfRpc(638, [cellIndex]);
          if (!brk.err) progressed = true;
          const star = await client.etfRpc(639, [String(hero.uid), 1]);
          if (!star.err) progressed = true;
        }
        // Forge first equip slot on lead hero if affordable.
        const forge = await client.pbRpc(1002, 'pb_equip_forge_req', { index: 1, equip_id: 1 });
        if (!forge.err) progressed = true;
        return progressed;
      });
    }

    // 7. Captain rank up & rank award (1312 / 1313)
    await safeStep('captain_rank', async () => {
      const r1 = await client.etfRpc(1312, []);
      const r2 = await client.etfRpc(1313, [0, 1]);
      return !r1.err || !r2.err;
    });

    // 8. Main Mission PVE progression (up to 3 stages per session, stop on defeat)
    if (activeLoc.length > 0) {
      await safeStep('mission_push', async () => {
        let cleared = 0;
        for (let step = 0; step < 3; step++) {
          const nextSec = nextMissionSection(tables.orderedSections, missionId);
          if (!nextSec) break;
          const nextId = Number(nextSec.tid);
          const fightTid = Number(nextSec.fight_id ?? nextSec.fight_tid ?? 0);
          if (fightTid <= 0) {
            // Story-only section -> 508
            const storyRes = await client.etfRpc(508, [nextId]);
            if (storyRes.err) break;
            missionId = nextId;
            cleared++;
            continue;
          }
          const startRes = await client.pbRpc(201, 'pb_fight_request', {
            fight_tid: fightTid,
            stm_type: 1,
            req: client.codec.pack('mission_fight_req', { mission_id: nextId }),
            loc: [{ team_id: 1, loc: activeLoc }]
          });
          if (startRes.err) break;
          const fightRsp = client.codec.unpack('pb_fight_response', startRes.bytes);
          const fightId = fightRsp?.report?.fight_id ?? fightRsp?.report?.id;
          // Settle if not already finished synchronously.
          if (!fightRsp?.report?.finish && fightId != null) {
            const settleRes = await client.pbRpc(207, 'pb_fight_settlement_request', {
              fight_id: String(fightId),
              fight_type: Number(fightRsp?.report?.type ?? 1)
            });
            if (settleRes.err) break;
          }
          const result = Number(fightRsp?.report?.result ?? 1);
          if (result !== 1) break; // Lost -> hit a wall like a real player.
          missionId = nextId;
          cleared++;
        }
        return cleared > 0;
      });

      // 9. Peak Tower (up to 2 layers per session)
      await safeStep('peak_tower', async () => {
        let cleared = 0;
        for (let step = 0; step < 2; step++) {
          const nextLayer = peakTowerLayer + 1;
          const row = tables.orderedTower.find(r => Number(r.layer ?? r.tid) === nextLayer);
          if (!row) break;
          const fightTid = Number(row.fight_id ?? row.fight_tid ?? (1010000 + nextLayer));
          const startRes = await client.pbRpc(201, 'pb_fight_request', {
            fight_tid: fightTid,
            stm_type: 1,
            req: client.codec.pack('peak_tower_req', { challenge_tid: nextLayer }),
            loc: [{ team_id: 1, loc: activeLoc }]
          });
          if (startRes.err) break;
          const fightRsp = client.codec.unpack('pb_fight_response', startRes.bytes);
          const result = Number(fightRsp?.report?.result ?? 1);
          if (result !== 1) break;
          peakTowerLayer = nextLayer;
          cleared++;
        }
        return cleared > 0;
      });

      // 10. Swap Arena (4031 get match + 201 challenge)
      await safeStep('swap_arena', async () => {
        const matchRes = await client.etfRpc(4031, []);
        if (matchRes.err || !matchRes.bytes.length) return false;
        let matchData;
        try { matchData = client.codec.unpack('pb_swap_arena_match_back', matchRes.bytes); } catch { return false; }
        const list = matchData?.match_list ?? matchData?.list ?? [];
        if (!list.length) return false;
        const target = list[Math.floor(rand() * list.length)];
        const targetRank = Number(target?.rank ?? 0);
        const targetRoleId = Number(target?.role_id ?? 0);
        if (targetRank <= 0) return false;
        const fightRes = await client.pbRpc(201, 'pb_fight_request', {
          fight_tid: 5400001,
          stm_type: 1,
          req: client.codec.pack('pb_swap_arena_fight_req', { rank: targetRank, role_id: String(targetRoleId) }),
          loc: [{ team_id: 1, loc: activeLoc }]
        });
        return !fightRes.err;
      });
    }

    // 11. Social hints from Admin API (read-only) -> execute real TCP mutations!
    let hints = null;
    try {
      hints = await client.adminGet(`/api/bots/social-hints?roleId=${roleId}`);
    } catch {
      hints = null;
    }

    // 12. Guild Ecosystem (21001 create / 21004 recommends / 21002 apply / 21003 approve / 21016 contribute)
    await safeStep('guild_ecosystem', async () => {
      if (!guildId) {
        // Priority 1: Join a real-player-created guild if enabled!
        const realGuilds = (hints?.realPlayerGuilds ?? []).filter(g => Number(g.member_count ?? 0) < 50);
        if (config.social.autoJoinRealPlayerGuilds && realGuilds.length > 0) {
          const picked = realGuilds[Math.floor(rand() * realGuilds.length)];
          const applyRes = await client.etfRpc(21002, Number(picked.guild_id));
          if (!applyRes.err) return true;
        }
        // Priority 2: Whales/dolphins create initial bot guilds up to maxBotGuilds.
        const currentBotGuildCount = Number(hints?.botGuildCount ?? 0);
        if (
          config.social.allowBotCreateGuilds &&
          (bot.tier === 'whale' || bot.tier === 'dolphin') &&
          currentBotGuildCount < config.social.maxBotGuilds
        ) {
          const guildName = BOT_GUILD_NAMES[currentBotGuildCount % BOT_GUILD_NAMES.length];
          const createRes = await client.pbRpc(21001, 'pb_req_create_guild', {
            name: guildName,
            badge: 1,
            notice: '欢迎各位冒险者，每日活跃互助！',
            audit_type: 1,
            level_limit: 1,
            power_limit: 0
          });
          if (!createRes.err) {
            try {
              const back = client.codec.unpack('pb_guild_create_back', createRes.bytes);
              guildId = String(back?.guild?.id ?? '') || guildId;
            } catch {}
            return true;
          }
        }
        // Priority 3: Join an existing recommended guild.
        const recRes = await client.etfRpc(21004, []);
        if (!recRes.err && recRes.bytes.length) {
          try {
            const recs = client.codec.unpack('pb_res_recommends', recRes.bytes);
            const openGuild = (recs?.guild_infos ?? []).find(g => Number(g.member_count ?? 0) < 50);
            if (openGuild?.id) {
              const applyRes = await client.etfRpc(21002, Number(openGuild.id));
              if (!applyRes.err) return true;
            }
          } catch {}
        }
        return false;
      }

      // Already in a guild: approve pending join applications (real players + bots) & contribute!
      let didWork = false;
      const pendingGuildApplies = hints?.pendingGuildApplies ?? [];
      if (pendingGuildApplies.length > 0) {
        const approveRes = await client.pbRpc(21003, 'pb_req_handle_join_apply', {
          is_agree: true,
          role_ids: pendingGuildApplies.map(String)
        });
        if (!approveRes.err) didWork = true;
      }
      const contribRes = await client.etfRpc(21016, []);
      if (!contribRes.err) didWork = true;
      return didWork;
    });

    // 13. Friend Ecosystem (auto-accept incoming requests & exchange friendship points)
    await safeStep('friend_ecosystem', async () => {
      let didWork = false;
      const incomingApplies = hints?.pendingFriendApplies ?? [];
      if (config.social.autoAcceptFriendRequests && incomingApplies.length > 0) {
        const agreeRes = await client.etfRpc(20003, incomingApplies.map(Number));
        if (!agreeRes.err) didWork = true;
      }
      const friendIds = hints?.friendIds ?? [];
      if (config.social.autoExchangeFriendship && friendIds.length > 0) {
        const giftRes = await client.etfRpc(20011, [friendIds.map(Number), friendIds.map(Number)]);
        if (!giftRes.err) didWork = true;
      }
      // If bot has few friends, send 1-2 friend requests to recommended players.
      if (friendIds.length < 10) {
        const recRes = await client.etfRpc(20010, []);
        if (!recRes.err && recRes.bytes.length) {
          try {
            const rec = client.codec.unpack('res_recommend_friends', recRes.bytes);
            const candidates = (rec?.friends ?? rec?.list ?? [])
              .map(f => Number(f?.role_id ?? f?.id ?? 0))
              .filter(id => id > 0 && id !== roleId && !friendIds.includes(id))
              .slice(0, 2);
            if (candidates.length > 0) {
              const appRes = await client.etfRpc(20001, candidates);
              if (!appRes.err) didWork = true;
            }
          } catch {}
        }
      }
      return didWork;
    });

    // 14. Daily Tasks (9000 / 9006)
    await safeStep('daily_tasks', async () => {
      const r = await client.etfRpc(9006, [1]);
      return !r.err;
    });

    const nextSessionAt = scheduleNextSessionAt(bot, config, nowSec, rand);
    const summary = {
      role_id: roleId,
      nickname: snapshot.nickname || bot.nickname,
      spent_cents: spentCents,
      credited_cents: creditedCents,
      status: 'active',
      last_session_at: nowSec,
      next_session_at: nextSessionAt,
      last_level: snapshot.level,
      last_power: snapshot.power,
      last_mission_id: missionId,
      last_guild_id: guildId,
      last_error: errors.length ? errors.slice(0, 3).join('; ').slice(0, 400) : null,
      stats: {
        ...(bot.stats ?? {}),
        sessions: Number(bot.stats?.sessions ?? 0) + 1,
        lastActions: actions,
        peakTowerLayer
      }
    };
    try { logger({ event: 'bot_session_completed', botId: bot.bot_id, roleId, actions, errorCount: errors.length }); } catch {}
    return { ok: true, patch: summary, actions, errors };
  } catch (error) {
    const nextSessionAt = nowSec + Math.min(600, config.pacing.minSessionIntervalSec);
    const message = String(error?.message ?? error).slice(0, 400);
    try { logger({ event: 'bot_session_failed', botId: bot.bot_id, error: message }); } catch {}
    return {
      ok: false,
      patch: {
        last_session_at: nowSec,
        next_session_at: nextSessionAt,
        last_error: message
      },
      actions,
      errors: [...errors, message]
    };
  } finally {
    client.close();
  }
}
