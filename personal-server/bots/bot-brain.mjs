import { readMissionTables } from '../config/mission-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readPeakTowerTables } from '../config/peak-tower-tables.mjs';
import { readTaskActivityTables } from '../config/item-task-tables.mjs';
import { serverDayNumber } from '../game/activity-calendar.mjs';
import {
  BOT_GUILD_NAMES,
  allowedCumulativeBudgetCents,
  resolveBotBuildRoute
} from './bot-config.mjs';

const DIAMOND_TID = '101500';
const STAMINA_TID = '100012900';
const BREAD_TID = '122702';
const ADVENTURE_TICKET_TID = '2002';
const ELITE_TICKET_TID = '3002';
const ADVENTURE_TICKET_SHOP_ID = 207;
const ADVENTURE_TICKET_SHOP_ITEM_ID = '2070201001';
const ADVENTURE_TICKET_PRICE = 250;

// Official FunOpen IDs & unlock thresholds (from config/fun-open-rules.json):
const FUN_OPEN_FRIEND = 1012;       // mission >= 30203 (3-3)
const FUN_OPEN_SHOP_207 = 1227;     // mission >= 30203 (3-3)
const FUN_OPEN_PEAK_TOWER = 1056;   // Peak Tower (unlocked ~Lv.15 & 3-3)
const FUN_OPEN_DAILY_TASK = 1049;   // role_level >= 18
const FUN_OPEN_SWAP_ARENA = 1040;   // Swap Arena (locked at Lv.15, opens ~Lv.20)
const FUN_OPEN_EQUIP_FORGE = 1059;  // role_level >= 24
const FUN_OPEN_GUILD = 1053;        // role_level >= 27

let cachedTables = null;
function loadStaticTables() {
  if (cachedTables) return cachedTables;
  const mission = readMissionTables();
  const hero = readHeroTables();
  const peakTower = readPeakTowerTables();

  // Ordered non-discarded main-line mission sections (sorted by chapter, index).
  const orderedSections = [...mission.sections.values()]
    .filter(s => !s.is_discard)
    .sort((a, b) => Number(a.belong_chapter) - Number(b.belong_chapter) || Number(a.index) - Number(b.index));

  const sectionOrderIndex = new Map();
  orderedSections.forEach((sec, idx) => sectionOrderIndex.set(Number(sec.tid), idx));

  // Ordered sweepable sections (for 503 mission sweep).
  const orderedSweeps = [...mission.sweeps.values()]
    .filter(row => sectionOrderIndex.has(Number(row.tid)))
    .sort((a, b) => sectionOrderIndex.get(Number(a.tid)) - sectionOrderIndex.get(Number(b.tid)));

  // Ordered peak tower layers (PeakTowerTable.layers -> { tid, fight }).
  const orderedTower = [...(peakTower?.layers?.values?.() ?? [])]
    .sort((a, b) => Number(a.tid) - Number(b.tid));

  // Ordered linear tasks (9010) for main-line progression rewards.
  const taskTables = readTaskActivityTables();
  const linearTaskIds = [...(taskTables?.LinearTask?.keys?.() ?? [])]
    .map(Number)
    .filter(id => Number.isSafeInteger(id) && id > 0)
    .sort((a, b) => a - b);

  cachedTables = { mission, hero, peakTower, orderedSections, sectionOrderIndex, orderedSweeps, orderedTower, linearTaskIds };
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

// Pick the highest cleared sweepable mission tid <= currentMissionId.
function bestSweepTid(tables, currentMissionId) {
  const curIdx = tables.sectionOrderIndex.get(Number(currentMissionId));
  if (curIdx == null) return 0;
  let best = 0;
  for (const row of tables.orderedSweeps) {
    const idx = tables.sectionOrderIndex.get(Number(row.tid));
    if (idx != null && idx <= curIdx) best = Number(row.tid);
  }
  return best;
}

// Compute purchase weight for a recharge product based on official product type,
// price, remaining budget, and the bot's spending route.
// - ¥6 first recharge (type 55 / 83) always gets top priority (weight 1000).
// - Daily discounts (type 46), monthly/permanent cards (47/29), and permits (60/86/91/92/93)
//   rank high for value-oriented bots.
// - Expensive follow-up first-recharge tiers (type 80 > ¥6) and pricey packs are
//   down-weighted if a single item consumes >60% of the bot's remaining daily budget.
export function scoreProductWeight(product, { remainingCents, tier, spendingRouteId = 'balanced', isTopWhale = false, rand = Math.random } = {}) {
  const type = Number(product?.type ?? 0);
  const priceCents = Number(product?.price_cents ?? 0);
  if (priceCents <= 0 || priceCents > remainingCents || type === 7) return 0;

  let base = 180;
  if ((type === 55 || type === 83) && priceCents <= 600) {
    base = 1500; // ¥6 首充必买（永远高于所有日常/礼包权重）
  } else if (type === 80 && priceCents <= 600) {
    base = 1300; // 6元线性首充首档
  } else if (type === 46) {
    base = 760; // 每日特惠（含 46003 ¥9 一键购）
  } else if (type === 47 || type === 29) {
    base = 660; // 月卡 / 永久卡
  } else if ([60, 86, 91, 92, 93].includes(type)) {
    base = 600; // 战令 / 通行证
  } else if (type === 80) {
    base = 240; // 首充后续高价档位，酌情购买
  } else if ([54, 85, 88, 90, 2, 35].includes(type)) {
    base = 380; // 限时升星 / 活动礼包 / 常规礼包
  } else if (type === 1) {
    base = 300; // 标准钻石直充
  }

  // Apply spending-route personality multipliers.
  if (spendingRouteId === 'value_card') {
    if ([46, 47, 29, 60, 86, 91, 92, 93].includes(type)) base *= 1.4;
    else if (type === 1) base *= 0.7;
  } else if (spendingRouteId === 'pack_collector') {
    if ([54, 85, 88, 90, 2, 35, 80].includes(type)) base *= 1.4;
  } else if (spendingRouteId === 'recruit_rusher') {
    if (type === 1 || type === 46) base *= 1.45;
  }

  // Avoid blowing the whole remaining budget on a single expensive pack (except ¥6 first recharge & top whale).
  if (!isTopWhale && priceCents > 600 && remainingCents > 0) {
    const ratio = priceCents / remainingCents;
    if (ratio > 0.6) base *= 0.45;
    else if (ratio > 0.4 && type === 80) base *= 0.6;
  }

  // Natural per-session jitter so same-tier bots diverge organically.
  const jitter = 0.85 + rand() * 0.3;
  return base * jitter;
}

// Choose weighted candidate products within `remainingCents` for the bot's tier & spending route.
export function selectCandidateProducts(catalog, remainingCents, tier, maxCandidates = 24, { spendingRouteId = 'balanced', isTopWhale = false, rand = Math.random } = {}) {
  if (!Array.isArray(catalog) || remainingCents <= 0) return [];
  const scored = [];
  for (const product of catalog) {
    const weight = scoreProductWeight(product, { remainingCents, tier, spendingRouteId, isTopWhale, rand });
    if (weight > 0) scored.push({ product, weight });
  }
  scored.sort((a, b) => b.weight - a.weight || Number(a.product.price_cents) - Number(b.product.price_cents));
  return scored.slice(0, maxCandidates).map(entry => entry.product);
}

export function heroScore(hero, heroTable, genre = null) {
  const tid = Number(hero.tid);
  const cfg = heroTable?.get?.(tid);
  const quality = Number(cfg?.quality ?? 20);
  const camp = Number(cfg?.camp ?? 0);
  const star = Number(hero.star ?? 0);
  const starProgress = Number(hero.star_progress ?? 0);
  const lv = Number(hero.lv ?? hero.level ?? 1);
  // Final combat power potential first: quality + star + star_progress + level.
  let score = quality * 10000 + star * 2500 + starProgress * 350 + lv * 10;
  // Genre / camp synergy bonus so bots build toward their chosen faction/archetype
  // while still fielding higher-quality/higher-star heroes when stronger.
  if (genre) {
    if (Array.isArray(genre.coreHeroes) && genre.coreHeroes.includes(tid)) score += 4500;
    else if (genre.camp && camp === genre.camp) score += 2200;
    else if (camp === 9) score += 2000; // Camp 9 chaos/transcendent fits any lineup
  }
  return score;
}

function buildActiveLineup(snapshot, heroTable, genre = null) {
  const rankedHeroes = [...(snapshot?.heroes ?? [])]
    .filter(h => h?.uid)
    .sort((a, b) => heroScore(b, heroTable, genre) - heroScore(a, heroTable, genre))
    .slice(0, 6);
  const activeLoc = rankedHeroes.map((h, idx) => ({
    hero_id: String(h.uid),
    loc: idx + 1
  }));
  return { rankedHeroes, activeLoc };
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
  const buildRoute = resolveBotBuildRoute(bot.bot_id, bot.tier);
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
  let authCache = null;
  let spentCents = bot.spent_cents;
  let creditedCents = bot.credited_cents;
  let guildId = bot.last_guild_id;
  let missionId = bot.last_mission_id;
  let peakTowerLayer = 0;

  async function refreshSnapshot() {
    client.close();
    const login = await client.connectAndLogin({
      phone: bot.phone,
      userId: authCache?.userId,
      accessToken: authCache?.accessToken
    });
    authCache = login.auth;
    snapshot = login.snapshot;
    if (snapshot.missionId) missionId = snapshot.missionId;
    if (snapshot.guildId) guildId = snapshot.guildId;
    if (snapshot.peakTowerLayer != null) peakTowerLayer = snapshot.peakTowerLayer;
    return snapshot;
  }

  async function syncLineupAndDevelop(heroTable) {
    const { rankedHeroes, activeLoc } = buildActiveLineup(snapshot, heroTable, buildRoute.genre);
    if (!activeLoc.length) return { progressed: false, activeLoc };
    const existingPreset = snapshot?.lineup?.pre_lineups?.[0];
    const preset = {
      index: Number(existingPreset?.index ?? 1),
      lineup: {
        ...(existingPreset?.lineup ?? {}),
        team_id: Number(existingPreset?.lineup?.team_id ?? 1),
        fighter_list: rankedHeroes.map((h, idx) => ({
          index: idx + 1,
          hero_id: String(h.uid),
          loc: idx + 1
        }))
      },
      select_camp: Number(existingPreset?.select_camp ?? 0)
    };
    await client.pbRpc(209, 'pb_edit_pre_lineup_req', {
      pre_lineup_list: [preset],
      handle_types: []
    });

    let progressed = false;
    // Upgrade active hero cells evenly across all 6 slots (round-robin) like a real player.
    for (let round = 0; round < 10; round++) {
      let roundProgressed = false;
      for (let i = 0; i < rankedHeroes.length; i++) {
        const hero = rankedHeroes[i];
        const cellIndex = i + 1;
        const up = await client.pbRpc(636, 'pb_hero_up_lv_req', {
          hero_uid: String(hero.uid),
          cell_index: cellIndex,
          up_lv_count: 5
        });
        if (!up.err) {
          progressed = true;
          roundProgressed = true;
          continue;
        }
        const up1 = await client.pbRpc(636, 'pb_hero_up_lv_req', {
          hero_uid: String(hero.uid),
          cell_index: cellIndex,
          up_lv_count: 1
        });
        if (!up1.err) {
          progressed = true;
          roundProgressed = true;
        }
      }
      if (!roundProgressed) break;
    }
    for (let i = 0; i < rankedHeroes.length; i++) {
      const hero = rankedHeroes[i];
      const cellIndex = i + 1;
      for (let brkRound = 0; brkRound < 3; brkRound++) {
        const brk = await client.etfRpc(638, [cellIndex]);
        if (!brk.err) progressed = true;
        else break;
      }
      for (let starRound = 0; starRound < 3; starRound++) {
        const star = await client.etfRpc(639, [String(hero.uid), 1]);
        if (!star.err) progressed = true;
        else break;
      }
    }
    // Forge equipment on all active slots ONLY after FunOpen 1059 (role_level >= 24) is unlocked.
    const equipUnlocked = snapshot?.openFeatures?.has?.(FUN_OPEN_EQUIP_FORGE) || Number(snapshot?.level ?? 1) >= 24;
    if (equipUnlocked) {
      for (let i = 0; i < Math.min(rankedHeroes.length, 6); i++) {
        const cellIndex = i + 1;
        const baseEquipId = (cellIndex - 1) * 4 + 1;
        for (let slotOffset = 0; slotOffset < 4; slotOffset++) {
          const forge = await client.pbRpc(1002, 'pb_equip_forge_req', {
            equips: [{ index: cellIndex, equip_id: baseEquipId + slotOffset, times: 1 }],
            is_one_key: false
          });
          if (!forge.err) progressed = true;
        }
      }
    }
    return { progressed, activeLoc };
  }

  try {
    // 1. SDK Login + TCP Handshake + 909103
    const login = await client.connectAndLogin({ phone: bot.phone });
    authCache = login.auth;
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

    // 4. Budget-controlled spending (fixed budget + daily release curve + top-whale daily support)
    const isTopWhale = bot.bot_id === 'bot-001' && bot.tier === 'whale';
    const topWhaleDailyCents = isTopWhale ? Math.round((Number(config.topWhaleDailyYuan ?? 0) || 0) * 100) : 0;
    const serverDay = serverDayNumber(serverOpenedAt, nowSec);
    const allowedCents = allowedCumulativeBudgetCents(
      bot.total_budget_cents,
      serverDay,
      config.pacing.dailyBudgetWeights,
      { dailySupportCents: topWhaleDailyCents }
    );
    const remainingForToday = Math.max(0, allowedCents - spentCents);
    const maxBuysPerSession = isTopWhale ? 18 : 4;
    let boughtAny = false;
    if (remainingForToday >= 600) {
      await safeStep('spend_budget', async () => {
        const state = await client.adminGet('/api/state');
        const catalog = state?.products ?? [];
        const candidates = selectCandidateProducts(catalog, remainingForToday, bot.tier, 24, {
          spendingRouteId: buildRoute.spending.id,
          isTopWhale,
          rand
        });
        if (!candidates.length) return false;
        let boughtCount = 0;
        let left = remainingForToday;
        const attemptBuy = async (product, tag) => {
          const productId = Number(product.id ?? product.product_id ?? product.tid);
          const priceCents = Number(product.price_cents);
          if (!Number.isSafeInteger(productId) || priceCents <= 0 || priceCents > left) return false;
          const reqSuffix = `${bot.bot_id}-d${serverDay}-${nowSec}-${tag}`;
          try {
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
            boughtAny = true;
            return true;
          } catch {
            return false;
          }
        };
        for (let i = 0; i < candidates.length && boughtCount < maxBuysPerSession; i++) {
          await attemptBuy(candidates[i], `c${i}`);
        }
        // For top whale daily support (e.g. ¥10,000/day), repeat standard type=1 ¥648 diamond packs until daily cap is used.
        const topDiamondPack = isTopWhale
          ? candidates.find(p => Number(p.type) === 1 && Number(p.price_cents) >= 64800) ?? candidates.find(p => Number(p.type) === 1)
          : null;
        if (topDiamondPack) {
          for (let r = 0; boughtCount < maxBuysPerSession && left >= Number(topDiamondPack.price_cents); r++) {
            const ok = await attemptBuy(topDiamondPack, `rep${r}`);
            if (!ok) break;
          }
        }
        return boughtCount > 0;
      });
    }

    // Refresh snapshot & authoritative resource balances after mail/spending.
    if (boughtAny) {
      await refreshSnapshot();
    }
    const fetchHints = async () => {
      try {
        const h = await client.adminGet(`/api/bots/social-hints?roleId=${roleId}`);
        if (h?.resources && typeof h.resources === 'object') {
          for (const [tid, amount] of Object.entries(h.resources)) {
            try { snapshot.resources.set(String(tid), BigInt(amount)); } catch {}
          }
        }
        if (Number(h?.roleLevel) > 0) snapshot.level = Number(h.roleLevel);
        return h;
      } catch {
        return null;
      }
    };
    await fetchHints();

    const missionClearedAtLeast = targetTid => {
      const curIdx = tables.sectionOrderIndex.get(Number(missionId));
      const reqIdx = tables.sectionOrderIndex.get(Number(targetTid));
      return curIdx != null && reqIdx != null && curIdx >= reqIdx;
    };
    const isUnlocked = (funId, fallback = false) =>
      Boolean(snapshot?.openFeatures?.has?.(funId) || fallback);

    // 5. Claim eligible guide awards (1 -> hero 1020601 after 10202, 2 -> hero 2020601 after 20201)
    let claimedGuideHero = false;
    await safeStep('guide_awards', async () => {
      let claimed = false;
      for (const awardId of [1, 2]) {
        const r = await client.etfRpc(8001, awardId);
        if (!r.err) {
          claimed = true;
          claimedGuideHero = true;
        }
      }
      return claimed;
    });
    if (claimedGuideHero) {
      await refreshSnapshot();
    }

    // 6. Recruit heroes (1201 buy adventure tickets with surplus diamonds + 601 draw)
    const runRecruitPass = async () => {
      await fetchHints();
      let advTickets = Number(snapshot.resources.get(ADVENTURE_TICKET_TID) ?? 0n);
      let eliteTickets = Number(snapshot.resources.get(ELITE_TICKET_TID) ?? 0n);
      let diamonds = Number(snapshot.resources.get(DIAMOND_TID) ?? 0n);
      const maxPullRounds = isTopWhale ? 10 : bot.tier === 'whale' ? 5 : bot.tier === 'dolphin' ? 3 : 2;
      let pulled = false;

      for (let round = 0; round < maxPullRounds; round++) {
        if (eliteTickets >= 10) {
          const r = await client.pbRpc(601, 'pb_draw_hero', {
            draw_lib: 2,
            draw_type: 1,
            point_draw_num: 10,
            specify_item_tid: ELITE_TICKET_TID
          });
          if (!r.err) {
            eliteTickets -= 10;
            pulled = true;
            continue;
          }
        }
        if (advTickets < 10 && diamonds >= 1000 + 10 * ADVENTURE_TICKET_PRICE && isUnlocked(FUN_OPEN_SHOP_207, missionClearedAtLeast(30203))) {
          const buyCount = 10 - advTickets;
          const buyRes = await client.pbRpc(1201, 'pb_req_buy_shop_item', {
            shop_id: ADVENTURE_TICKET_SHOP_ID,
            cell_index: 2,
            shop_item_id: ADVENTURE_TICKET_SHOP_ITEM_ID,
            count: buyCount
          });
          if (!buyRes.err) {
            advTickets += buyCount;
            diamonds -= buyCount * ADVENTURE_TICKET_PRICE;
          }
        }
        if (advTickets >= 10) {
          const r = await client.pbRpc(601, 'pb_draw_hero', {
            draw_lib: 1,
            draw_type: 1,
            point_draw_num: 10,
            specify_item_tid: ADVENTURE_TICKET_TID
          });
          if (!r.err) {
            advTickets -= 10;
            pulled = true;
            continue;
          }
        }
        if (advTickets >= 1) {
          const r = await client.pbRpc(601, 'pb_draw_hero', {
            draw_lib: 1,
            draw_type: 0,
            point_draw_num: 1,
            specify_item_tid: ADVENTURE_TICKET_TID
          });
          if (!r.err) {
            advTickets -= 1;
            pulled = true;
            continue;
          }
        }
        break;
      }
      if (pulled) {
        await refreshSnapshot();
        await fetchHints();
      }
      return pulled;
    };

    let pulledAny = false;
    if (missionClearedAtLeast(10202)) {
      await safeStep('recruit', async () => {
        const ok = await runRecruitPass();
        if (ok) pulledAny = true;
        return ok;
      });
    }

    // 7. Pick best 6 heroes for lineup (209) & develop (636/638/639/1002)
    let { activeLoc } = buildActiveLineup(snapshot, tables.hero.Hero, buildRoute.genre);
    if (activeLoc.length > 0) {
      await safeStep('lineup_and_develop', async () => {
        const res = await syncLineupAndDevelop(tables.hero.Hero);
        activeLoc = res.activeLoc;
        return true;
      });
    }

    // 8. Main Mission PVE progression (up to 35 stages per session, interleaving guide heroes & upgrades)
    if (activeLoc.length > 0) {
      await safeStep('mission_push', async () => {
        let cleared = 0;
        let retriedAfterUpgrade = false;
        for (let step = 0; step < 35; step++) {
          const nextSec = nextMissionSection(tables.orderedSections, missionId);
          if (!nextSec) break;
          const nextId = Number(nextSec.tid);
          const fightTid = Number(nextSec.fight ?? nextSec.fight_id ?? nextSec.fight_tid ?? 0);
          if (fightTid <= 0) {
            const storyRes = await client.etfRpc(508, [nextId]);
            if (storyRes.err) break;
            missionId = nextId;
            cleared++;
          } else {
            const startRes = await client.pbRpc(201, 'pb_fight_request', {
              fight_tid: fightTid,
              stm_type: 1,
              req: client.codec.pack('mission_fight_req', { mission_id: nextId }),
              loc: [{ team_id: 1, loc: activeLoc }]
            });
            if (startRes.err) break;
            const fightRsp = client.codec.unpack('pb_fight_response', startRes.bytes);
            const fightId = fightRsp?.report?.fight_id ?? fightRsp?.report?.id;
            if (!fightRsp?.report?.finish && fightId != null) {
              const settleRes = await client.pbRpc(207, 'pb_fight_settlement_request', {
                fight_id: String(fightId),
                fight_type: Number(fightRsp?.report?.type ?? 1)
              });
              if (settleRes.err) break;
            }
            const result = Number(fightRsp?.report?.final_result ?? fightRsp?.stm?.result ?? 1);
            if (result !== 1) {
              // Hit a combat wall: try one quick hero upgrade pass before stopping.
              if (!retriedAfterUpgrade) {
                retriedAfterUpgrade = true;
                const upRes = await syncLineupAndDevelop(tables.hero.Hero);
                activeLoc = upRes.activeLoc;
                if (upRes.progressed) continue;
              }
              break;
            }
            missionId = nextId;
            cleared++;
            retriedAfterUpgrade = false;
          }

          // Immediately claim guide hero rewards after 10202 / 20201 and add them to lineup.
          if (nextId === 10202 || nextId === 20201) {
            const awardId = nextId === 10202 ? 1 : 2;
            const gr = await client.etfRpc(8001, awardId);
            if (!gr.err) {
              await refreshSnapshot();
              const upRes = await syncLineupAndDevelop(tables.hero.Hero);
              activeLoc = upRes.activeLoc;
            }
          }
        }
        return cleared > 0;
      });
    }

    // 8b. Post-mission recruit pass: Shop 207 (FunOpen 1227) unlocks during early chapters,
    // so try recruiting again now that new bots have cleared Chapter 1-4+.
    if (!pulledAny) {
      await safeStep('recruit_post_mission', async () => {
        const ok = await runRecruitPass();
        if (ok) {
          pulledAny = true;
          const upRes = await syncLineupAndDevelop(tables.hero.Hero);
          activeLoc = upRes.activeLoc;
        }
        return ok;
      });
    }

    // 9. Daily Stamina (504 meal, 505 bread, 510 buy energy) + Mission Sweep (503)
    // Only run stamina extras after Chapter 1 (20201+) and sweep after 30202.
    if (missionClearedAtLeast(20201)) {
      await safeStep('stamina_and_sweep', async () => {
        let didWork = false;
        // Free meal (12:00-16:00, 18:00-23:00 UTC+8)
        const mealRes = await client.etfRpc(504, []);
        if (!mealRes.err) didWork = true;

        // Exchange bread (122702) for stamina if owned.
        const breadCount = Number(snapshot.resources.get(BREAD_TID) ?? 0n);
        if (breadCount > 0) {
          const useBread = Math.min(breadCount, 5);
          const exRes = await client.etfRpc(505, [Number(STAMINA_TID), useBread]);
          if (!exRes.err) didWork = true;
        }

        // Daily diamond stamina buys scaled by tier (f2p 1, monthly 2, dolphin 3, whale 5, top whale 10).
        const buyLimit = isTopWhale ? 10 : bot.tier === 'whale' ? 5 : bot.tier === 'dolphin' ? 3 : bot.tier === 'monthly' ? 2 : 1;
        const diamonds = Number(snapshot.resources.get(DIAMOND_TID) ?? 0n);
        if (diamonds >= 1200) {
          for (let i = 0; i < buyLimit; i++) {
            const buyRes = await client.etfRpc(510, Number(STAMINA_TID));
            if (!buyRes.err) didWork = true;
            else break;
          }
        }

        // Sweep highest cleared sweepable stage (503) to convert stamina into gold/hero-exp/mats.
        const sweepTid = bestSweepTid(tables, missionId);
        if (sweepTid > 0) {
          await fetchHints();
          const stamina = Number(snapshot.resources.get(STAMINA_TID) ?? 0n);
          const sweepTimes = Math.min(isTopWhale ? 60 : 30, Math.floor(stamina / 5));
          if (sweepTimes > 0) {
            const sweepRes = await client.pbRpc(503, 'pb_mission_sweep_passed_req', {
              tid: sweepTid,
              times: sweepTimes
            });
            if (!sweepRes.err) didWork = true;
          }
        }
        return didWork;
      });
    }

    // Post-push & post-sweep develop pass so newly earned gold/hero-exp/level cap turn into real power.
    let developedAfterSweep = false;
    if (activeLoc.length > 0) {
      await safeStep('post_develop', async () => {
        const res = await syncLineupAndDevelop(tables.hero.Hero);
        activeLoc = res.activeLoc;
        developedAfterSweep = res.progressed;
        return res.progressed;
      });
    }

    // If the bot gained strength from sweeping/developing, push main mission again until hitting the next wall.
    if (developedAfterSweep && activeLoc.length > 0) {
      await safeStep('mission_push_2', async () => {
        let cleared = 0;
        for (let step = 0; step < 20; step++) {
          const nextSec = nextMissionSection(tables.orderedSections, missionId);
          if (!nextSec) break;
          const nextId = Number(nextSec.tid);
          const fightTid = Number(nextSec.fight ?? nextSec.fight_id ?? nextSec.fight_tid ?? 0);
          if (fightTid <= 0) {
            const storyRes = await client.etfRpc(508, [nextId]);
            if (storyRes.err) break;
            missionId = nextId;
            cleared++;
          } else {
            const startRes = await client.pbRpc(201, 'pb_fight_request', {
              fight_tid: fightTid,
              stm_type: 1,
              req: client.codec.pack('mission_fight_req', { mission_id: nextId }),
              loc: [{ team_id: 1, loc: activeLoc }]
            });
            if (startRes.err) break;
            const fightRsp = client.codec.unpack('pb_fight_response', startRes.bytes);
            const fightId = fightRsp?.report?.fight_id ?? fightRsp?.report?.id;
            if (!fightRsp?.report?.finish && fightId != null) {
              const settleRes = await client.pbRpc(207, 'pb_fight_settlement_request', {
                fight_id: String(fightId),
                fight_type: Number(fightRsp?.report?.type ?? 1)
              });
              if (settleRes.err) break;
            }
            const result = Number(fightRsp?.report?.final_result ?? fightRsp?.stm?.result ?? 1);
            if (result !== 1) break;
            missionId = nextId;
            cleared++;
          }
        }
        return cleared > 0;
      });
    }

    // 10. Captain rank up & rank award (1312 / 1313) after 3-3 (FunOpen 1020/1021)
    if (isUnlocked(1020, missionClearedAtLeast(30203))) {
      await safeStep('captain_rank', async () => {
        const r1 = await client.etfRpc(1312, []);
        const r2 = await client.etfRpc(1313, [0, 1]);
        const r3 = await client.etfRpc(1313, [1, 1]);
        return !r1.err || !r2.err || !r3.err;
      });
    }

    // Refresh authoritative level after mission push & sweep before checking level-gated features.
    await fetchHints();
    const curLevel = Number(snapshot?.level ?? 1);

    // 11. Peak Tower (ONLY after FunOpen 1056 / Lv.15 + 3-3, up to 15 layers per session)
    if (activeLoc.length > 0 && isUnlocked(FUN_OPEN_PEAK_TOWER, curLevel >= 15 && missionClearedAtLeast(30203))) {
      await safeStep('peak_tower', async () => {
        let cleared = 0;
        for (let step = 0; step < 15; step++) {
          const nextLayer = peakTowerLayer + 1;
          const row = tables.orderedTower[nextLayer - 1];
          if (!row) break;
          const fightTid = Number(row.fight ?? (1010000 + nextLayer));
          const startRes = await client.pbRpc(201, 'pb_fight_request', {
            fight_tid: fightTid,
            stm_type: 1,
            req: client.codec.pack('peak_tower_req', { challenge_tid: nextLayer }),
            loc: [{ team_id: 1, loc: activeLoc }]
          });
          if (startRes.err) break;
          const fightRsp = client.codec.unpack('pb_fight_response', startRes.bytes);
          const result = Number(fightRsp?.report?.final_result ?? fightRsp?.stm?.result ?? 1);
          if (result !== 1) break;
          peakTowerLayer = nextLayer;
          cleared++;
        }
        return cleared > 0;
      });
    }

    // 12. Swap Arena (ONLY after FunOpen 1040 / Lv.20 is unlocked)
    if (activeLoc.length > 0 && isUnlocked(FUN_OPEN_SWAP_ARENA, curLevel >= 20)) {
      await safeStep('swap_arena', async () => {
        let fought = 0;
        for (let attempt = 0; attempt < 3; attempt++) {
          const matchRes = await client.etfRpc(4031, []);
          if (matchRes.err || !matchRes.bytes.length) break;
          let matchData;
          try { matchData = client.codec.unpack('pb_swap_arena_match_toc', matchRes.bytes); } catch { break; }
          const list = matchData?.match_list ?? [];
          if (!list.length) break;
          const target = list[Math.floor(rand() * list.length)];
          const targetRank = Number(target?.rank ?? 0);
          const targetRoleId = Number(target?.role_id ?? 0);
          if (targetRank <= 0) break;
          const fightRes = await client.pbRpc(201, 'pb_fight_request', {
            fight_tid: 5400001,
            stm_type: 1,
            req: client.codec.pack('pb_swap_arena_fight_req', { rank: targetRank, role_id: String(targetRoleId) }),
            loc: [{ team_id: 1, loc: activeLoc }]
          });
          if (fightRes.err) break;
          fought++;
        }
        return fought > 0;
      });
    }

    // 13. Social hints from Admin API (read-only) -> execute real TCP mutations!
    const hints = await fetchHints();

    // 14. Guild Ecosystem (STRICTLY gated by FunOpen 1053: role_level >= 27!)
    if (isUnlocked(FUN_OPEN_GUILD, curLevel >= 27)) {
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
              notice: '欢迎各位冒险者，每日活跃互助！'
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
            applies: pendingGuildApplies.map(String),
            guild_id: String(guildId),
            agree: true
          });
          if (!approveRes.err) didWork = true;
        }
        const contribRes = await client.etfRpc(21016, []);
        if (!contribRes.err) didWork = true;
        return didWork;
      });
    }

    // 15. Friend Ecosystem (STRICTLY gated by FunOpen 1012: mission >= 30203!)
    if (isUnlocked(FUN_OPEN_FRIEND, missionClearedAtLeast(30203))) {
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
    }

    // 16. Linear / Main / Daily / Weekly / Common Tasks (Daily 9006/9003 gated by FunOpen 1049: Lv.18)
    await safeStep('daily_tasks', async () => {
      let claimed = false;
      // Claim completed linear progression tasks (gives gold, diamonds, tickets, role exp).
      let linearMisses = 0;
      for (const taskId of tables.linearTaskIds.slice(0, 60)) {
        const r = await client.etfRpc(9010, taskId);
        if (!r.err) {
          claimed = true;
          linearMisses = 0;
        } else if (r.err !== 310) {
          linearMisses++;
          if (linearMisses >= 6) break;
        }
      }
      const taskCmds = isUnlocked(FUN_OPEN_DAILY_TASK, curLevel >= 18) ? [9006, 9007, 9009] : [9007];
      for (const cmd of taskCmds) {
        const r = await client.etfRpc(cmd, []);
        if (!r.err) claimed = true;
      }
      if (isUnlocked(FUN_OPEN_DAILY_TASK, curLevel >= 18)) {
        for (const chestId of [1, 2, 3, 4, 5]) {
          const r = await client.etfRpc(9003, chestId);
          if (!r.err) claimed = true;
        }
      }
      if (peakTowerLayer > 0) {
        const r = await client.etfRpc(9005, [1602]);
        if (!r.err) claimed = true;
      }
      return claimed;
    });

    // Sync server leaderboards (2001 [rank_id=3, roleId] = combat power) so power/level/mission/tower/recruit ranks update live.
    try { await client.etfRpc(2001, [3, roleId]); } catch {}

    // Read final authoritative level & power after all session actions.
    let finalLevel = snapshot.level;
    let finalPower = snapshot.power;
    const endHints = await fetchHints();
    if (Number(endHints?.roleLevel) > 0) finalLevel = Number(endHints.roleLevel);
    if (Number(endHints?.rolePower) > 0) finalPower = Number(endHints.rolePower);

    const nextSessionAt = scheduleNextSessionAt(bot, config, nowSec, rand);
    const summary = {
      role_id: roleId,
      nickname: snapshot.nickname || bot.nickname,
      spent_cents: spentCents,
      credited_cents: creditedCents,
      status: 'active',
      last_session_at: nowSec,
      next_session_at: nextSessionAt,
      last_level: finalLevel,
      last_power: finalPower,
      last_mission_id: missionId,
      last_guild_id: guildId,
      last_error: errors.length ? errors.slice(0, 3).join('; ').slice(0, 400) : null,
      stats: {
        ...(bot.stats ?? {}),
        sessions: Number(bot.stats?.sessions ?? 0) + 1,
        genre: buildRoute.genre.id,
        genreLabel: buildRoute.genre.label,
        spendingRoute: buildRoute.spending.id,
        spendingLabel: buildRoute.spending.label,
        lastActions: actions,
        peakTowerLayer
      }
    };
    try { logger({ event: 'bot_session_completed', botId: bot.bot_id, roleId, actions, level: finalLevel, power: finalPower, missionId, errorCount: errors.length }); } catch {}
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
