import { readMissionTables } from '../config/mission-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readPeakTowerTables } from '../config/peak-tower-tables.mjs';
import { readTaskActivityTables, readFunctionManualTables } from '../config/item-task-tables.mjs';
import { readArtifactTables } from '../config/artifact-tables.mjs';
import { readFirstWeekGoalTables } from '../config/first-week-goal-tables.mjs';
import { readGrowthRoadTables } from '../config/growth-road-tables.mjs';
import { readGrowthTargetTables } from '../config/growth-target-tables.mjs';
import { readMysteryShopTables } from '../config/mystery-shop-tables.mjs';
import { readWorldBossTables } from '../config/world-boss-tables.mjs';
import { readPitLordTables } from '../config/pit-lord-tables.mjs';
import { readSwapArenaTables, swapArenaRobotDetailForRank } from '../config/arena-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { serverDayNumber } from '../game/activity-calendar.mjs';
import {
  BOT_GUILD_NAMES,
  allowedCumulativeBudgetCents
} from './bot-config.mjs';
import { binary } from './bot-client.mjs';
import { evaluateBotGates } from './bot-gates.mjs';
import {
  runDragonBounty,
  runPeakTower,
  runWorldBoss,
  runPitLord,
  runTournament,
  runArenaContest
} from './bot-pve.mjs';
import {
  claimFreeGiftsAndManuals,
  claimGrowthTargetAndActivities,
  runHomelandHook
} from './bot-activities.mjs';
import {
  developHeroHandbookAndBonds,
  wakeFiveStarHeroes,
  developEquipFull,
  developArtifactsFull,
  developElves
} from './bot-develop.mjs';
import {
  resolveBotPersona,
  scoreProductWeight,
  selectCandidateProducts,
  heroScore,
  buildActiveLineup,
  selectWishlistHeroes,
  schedulePersonaSessionAt
} from './bot-persona.mjs';

export { scoreProductWeight, selectCandidateProducts, heroScore };

const DIAMOND_TID = '101500';
const GOLD_TID = '201500';
const STAMINA_TID = '100012900';
const BREAD_TID = '122702';
const ADVENTURE_TICKET_TID = '2002';
const ELITE_TICKET_TID = '3002';
const ADVENTURE_TICKET_SHOP_ID = 207;
const BREAD_SHOP_CELL_INDEX = 0;
const BREAD_SHOP_ITEM_ID = '2070101001';
const BREAD_SHOP_DAILY_LIMIT = 9;
const BREAD_SHOP_PRICES = Object.freeze([0, 30, 30, 50, 80, 100, 100, 100, 100]);
const ADVENTURE_TICKET_SHOP_ITEM_ID = '2070201001';
const ADVENTURE_TICKET_PRICE = 250;
const OPEN_SERVER_RECRUIT_SPRINT_ACT_ID = 180015;
const OPEN_SERVER_RECRUIT_SPRINT_TASKS = Object.freeze([
  53001, 53002, 53003, 53004, 53005, 53006, 53007, 53008, 53009, 53010,
  53011, 53012, 53013, 53014, 53015, 53016, 53017, 53018, 53019
]);
const COMMON_PERMIT_IDS = Object.freeze([501, 1101, 1201, 1301, 1401]);

let cachedTables = null;
function loadStaticTables() {
  if (cachedTables) return cachedTables;
  const mission = readMissionTables();
  const hero = readHeroTables();
  const peakTower = readPeakTowerTables();
  const artifact = readArtifactTables();
  const firstWeekGoal = readFirstWeekGoalTables();
  const growthRoad = readGrowthRoadTables();
  const growthTarget = readGrowthTargetTables();
  const functionManual = readFunctionManualTables();
  const mysteryShop = readMysteryShopTables();
  const worldBoss = readWorldBossTables();
  const pitLord = readPitLordTables();
  const swapArena = readSwapArenaTables();
  const game = readGameTables();

  const orderedSections = [...mission.sections.values()]
    .filter(s => !s.is_discard)
    .sort((a, b) => Number(a.belong_chapter) - Number(b.belong_chapter) || Number(a.index) - Number(b.index));

  const sectionOrderIndex = new Map();
  orderedSections.forEach((sec, idx) => sectionOrderIndex.set(Number(sec.tid), idx));

  const orderedSweeps = [...mission.sweeps.values()]
    .filter(row => sectionOrderIndex.has(Number(row.tid)))
    .sort((a, b) => sectionOrderIndex.get(Number(a.tid)) - sectionOrderIndex.get(Number(b.tid)));

  // Map breakthrough material TID -> sorted list of sweep stage TIDs that drop it.
  const matToSweepTids = new Map();
  for (const row of orderedSweeps) {
    const dropLists = [row.show_award, row.award, row.fixed_award, row.must_award];
    const dropped = new Set();
    for (const list of dropLists) {
      if (!Array.isArray(list)) continue;
      for (const entry of list) {
        const tid = Array.isArray(entry) ? Number(entry[0]) : Number(entry);
        if (Number.isSafeInteger(tid) && tid > 0) dropped.add(tid);
      }
    }
    for (const tid of dropped) {
      if (!matToSweepTids.has(tid)) matToSweepTids.set(tid, []);
      matToSweepTids.get(tid).push(Number(row.tid));
    }
  }

  const orderedBosses = [...(mission.bosses?.values?.() ?? [])]
    .sort((a, b) => Number(a.tid) - Number(b.tid));

  const orderedTower = [...(peakTower?.layers?.values?.() ?? [])]
    .sort((a, b) => Number(a.tid) - Number(b.tid));

  const taskTables = readTaskActivityTables();
  const linearTaskIds = [...(taskTables?.LinearTask?.keys?.() ?? [])]
    .map(Number)
    .filter(id => Number.isSafeInteger(id) && id > 0)
    .sort((a, b) => a - b);

  // Chip maps for hero composition (158), artifact activation (37060), and elf activation (93701).
  const heroChipTids = new Map();
  const artifactChipByTid = new Map();
  const elfChipByTid = new Map();
  for (const chip of game.Chip?.values?.() ?? []) {
    const tid = Number(chip.tid);
    const pointItem = Number(chip.point_item ?? 0);
    const needNum = Number(chip.need_num ?? 0);
    if (!Number.isSafeInteger(tid) || needNum <= 0) continue;
    if (hero.Hero?.has?.(pointItem)) {
      heroChipTids.set(String(tid), { tid, heroTid: pointItem, needNum });
    } else if (artifact.artifacts?.has?.(pointItem)) {
      artifactChipByTid.set(String(tid), { tid, artifactTid: pointItem, needNum });
    } else if (game.ElvesBase?.has?.(pointItem) || game.Elves?.has?.(pointItem)) {
      elfChipByTid.set(String(tid), { tid, elfTid: pointItem, needNum });
    }
  }

  // Non-optional usable boxes for one-key open (159).
  const usableBoxTids = new Map();
  for (const box of game.Designated_Box?.values?.() ?? []) {
    const tid = Number(box.tid);
    if (Number.isSafeInteger(tid) && tid > 0) usableBoxTids.set(String(tid), { tid, batchUseNum: 1 });
  }
  for (const box of game.Random_Box?.values?.() ?? []) {
    const tid = Number(box.tid);
    const batch = Math.max(1, Number(box.batch_use_num ?? 1));
    if (Number.isSafeInteger(tid) && tid > 0) usableBoxTids.set(String(tid), { tid, batchUseNum: batch });
  }

  const artifactFetters = [...(artifact.fetters?.values?.() ?? [])]
    .sort((a, b) => Number(a.tid) - Number(b.tid));

  const firstWeekGoals = firstWeekGoal.goalsByVersion?.get?.(1) ?? [];
  const growthRoadTasks = [...(growthRoad.tasks?.values?.() ?? [])]
    .sort((a, b) => Number(a.tid) - Number(b.tid));
  const growthRoadProgress = [...(growthRoad.progressList ?? [])]
    .sort((a, b) => Number(a.tid) - Number(b.tid));

  const mysteryShopItemLib = new Map();
  for (const row of Object.values(mysteryShop.rows?.ItemLib ?? {})) {
    const tid = Number(row?.tid ?? 0);
    if (tid > 0) mysteryShopItemLib.set(tid, row);
  }

  const firstGtVersion = [...(growthTarget.phasesByVersion?.keys?.() ?? [])][0];
  const rawPhases = firstGtVersion != null ? growthTarget.phasesByVersion.get(firstGtVersion) : [];
  const rawTasks = firstGtVersion != null ? growthTarget.tasksByVersion?.get?.(firstGtVersion) : [];
  const growthTargetPhaseTids = [...(rawPhases?.values?.() ?? rawPhases ?? [])]
    .map(row => Number(row?.tid ?? row))
    .filter(id => Number.isSafeInteger(id) && id > 0)
    .sort((a, b) => a - b);
  const growthTargetTaskTids = [...(rawTasks?.values?.() ?? rawTasks ?? [])]
    .map(row => Number(row?.tid ?? row))
    .filter(id => Number.isSafeInteger(id) && id > 0)
    .sort((a, b) => a - b);
  const functionManualTids = [...(functionManual.tasks?.keys?.() ?? [])]
    .map(Number)
    .filter(id => Number.isSafeInteger(id) && id > 0)
    .sort((a, b) => a - b);
  const rankAchieveTids = [...(game.RankAchieve?.keys?.() ?? game.RankAchieveAward?.keys?.() ?? [])]
    .map(Number)
    .filter(id => Number.isSafeInteger(id) && id > 0)
    .sort((a, b) => a - b);

  cachedTables = {
    mission,
    swapArena,
    hero,
    peakTower,
    artifact,
    worldBoss,
    pitLord,
    orderedSections,
    sectionOrderIndex,
    orderedSweeps,
    matToSweepTids,
    orderedBosses,
    orderedTower,
    linearTaskIds,
    heroChipTids,
    artifactChipByTid,
    elfChipByTid,
    usableBoxTids,
    artifactFetters,
    firstWeekGoals,
    growthRoadTasks,
    growthRoadProgress,
    growthTargetTaskTids,
    growthTargetPhaseTids,
    functionManualTids,
    rankAchieveTids,
    mysteryShopItemLib
  };
  return cachedTables;
}

export function findNeededBreakthroughSweep(tables, snapshot, activeCount, currentMissionId) {
  const curIdx = tables.sectionOrderIndex.get(Number(currentMissionId));
  if (curIdx == null || activeCount <= 0) return null;
  const cellsByIndex = new Map((snapshot?.cells ?? []).map(c => [Number(c.index), c]));
  for (let i = 1; i <= activeCount; i++) {
    const cell = cellsByIndex.get(i) ?? { index: i, level: 1, break_level: 0 };
    const breakLv = Number(cell.break_level ?? 0);
    const cellLv = Number(cell.level ?? 1);
    const stage = tables.hero.UpStage?.get?.(breakLv);
    if (!stage || cellLv + 2 < Number(stage.need_hero_lv ?? 1)) continue;
    for (const [matTidRaw, needQtyRaw] of stage.cost_item ?? []) {
      const matTid = Number(matTidRaw);
      const needQty = Number(needQtyRaw);
      if (String(matTid) === GOLD_TID || needQty <= 0) continue;
      const owned = Number(snapshot?.resources?.get?.(String(matTid)) ?? 0n);
      if (owned >= needQty) continue;
      const candidates = tables.matToSweepTids?.get?.(matTid) ?? [];
      let bestTid = 0;
      for (const tid of candidates) {
        const idx = tables.sectionOrderIndex.get(Number(tid));
        if (idx != null && idx <= curIdx) bestTid = Number(tid);
      }
      if (bestTid > 0) {
        return { sweepTid: bestTid, matTid, deficit: needQty - owned };
      }
    }
  }
  return null;
}

function isBossClearedFromBin(bossBin, bossTid) {
  if (!bossBin || !bossTid) return false;
  const buf = Buffer.isBuffer(bossBin)
    ? bossBin
    : (typeof bossBin === 'string' && bossBin.length ? Buffer.from(bossBin, 'base64') : null);
  if (!buf || !buf.length) return false;
  const bitIdx = Number(bossTid) - 1;
  const byteIdx = Math.floor(bitIdx / 8);
  if (byteIdx < 0 || byteIdx >= buf.length) return false;
  // Core.BitBlock uses MSB-first bit ordering (bit 0 = 0x80).
  return (buf[byteIdx] & (0x80 >> (bitIdx % 8))) !== 0;
}

function nextMissionSection(orderedSections, currentMissionId) {
  if (!orderedSections.length) return null;
  if (!currentMissionId || currentMissionId <= 0) return orderedSections[0];
  const idx = orderedSections.findIndex(s => Number(s.tid) === Number(currentMissionId));
  if (idx < 0) return orderedSections[0];
  return orderedSections[idx + 1] ?? null;
}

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

function needsRename(currentName, targetName) {
  if (!currentName) return true;
  if (currentName === 'Local Adventurer' || currentName === '命运旅者') return true;
  if (targetName && currentName !== targetName && /[\u0080-\u00ff]/.test(currentName)) return true;
  return false;
}

export function scheduleNextSessionAt(bot, config, nowSec, rand = Math.random) {
  const persona = resolveBotPersona(bot.bot_id, bot.tier);
  return schedulePersonaSessionAt(bot, config, nowSec, persona, rand);
}

// Execute a single persona-driven, FunOpen-strict gameplay session over real HTTP + TCP.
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
  const persona = resolveBotPersona(bot.bot_id, bot.tier);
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
  let normalDrawCount = 0;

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

  function currentGates() {
    return evaluateBotGates({
      openFeatures: snapshot?.openFeatures,
      level: snapshot?.level ?? 1,
      missionId,
      sectionOrderIndex: tables.sectionOrderIndex,
      normalDrawCount
    });
  }

  async function syncLineupAndDevelop(heroTable) {
    const { rankedHeroes, activeLoc } = buildActiveLineup(snapshot, heroTable, persona.genre);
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
      // 638 req_develop_hero_break expects a bare integer cellIndex (not [cellIndex]).
      for (let brkRound = 0; brkRound < 4; brkRound++) {
        const brk = await client.etfRpc(638, cellIndex);
        if (!brk.err) progressed = true;
        else break;
      }
      for (let starRound = 0; starRound < 18; starRound++) {
        const star = await client.etfRpc(639, [String(hero.uid), 1]);
        if (!star.err) progressed = true;
        else break;
      }
    }
    // Equip forge & level-up strictly gated by FunOpen 1059 (Lv.24).
    if (currentGates().equipForge) {
      if (await developEquipFull({ client, activeCount: rankedHeroes.length })) {
        progressed = true;
      }
    }
    return { progressed, activeLoc };
  }

  try {
    // Stage 0: SDK Login + TCP Handshake + 909103
    const login = await client.connectAndLogin({ phone: bot.phone });
    authCache = login.auth;
    snapshot = login.snapshot;
    const roleId = snapshot.roleId;
    if (!roleId) throw new Error('909103 login returned no roleId');
    missionId = snapshot.missionId || missionId;
    guildId = snapshot.guildId || guildId;
    peakTowerLayer = snapshot.peakTowerLayer || 0;

    const fetchHints = async () => {
      try {
        const h = await client.adminGet(`/api/bots/social-hints?roleId=${roleId}`);
        if (h?.resources && typeof h.resources === 'object') {
          for (const [tid, amount] of Object.entries(h.resources)) {
            try { snapshot.resources.set(String(tid), BigInt(amount)); } catch {}
          }
        }
        if (Number(h?.roleLevel) > 0) snapshot.level = Number(h.roleLevel);
        if (Number(h?.normalDrawCount) >= 0) normalDrawCount = Number(h.normalDrawCount);
        return h;
      } catch {
        return null;
      }
    };

    const tryRename = async () => {
      if (!needsRename(snapshot.nickname, bot.nickname)) return false;
      const res = await client.etfRpc(1301, [binary(Buffer.from(bot.nickname, 'utf8'))]);
      if (res.err) return false;
      snapshot.nickname = bot.nickname;
      return true;
    };

    // Claim any pending mail (welcome gifts, arena rewards, etc.)
    await safeStep('claim_mail', async () => {
      const res = await client.etfRpc(3005, []);
      return !res.err;
    });

    // Weighted spending within daily budget (¥6 first recharge highest priority + spending route).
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
          spendingRouteId: persona.spending.id,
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

    if (boughtAny) {
      await refreshSnapshot();
    }
    await fetchHints();

    // Rename using proper UTF-8 binary (requires 200 diamonds once available).
    await safeStep('rename', tryRename);

    // Stage 1: Guide awards (1 after 10202, 2 after 20201)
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
      await fetchHints();
    }

    // Recruit helper (strictly respects Shop 207 gate & sets genre wishlist when unlocked).
    const runRecruitPass = async () => {
      const gates = currentGates();
      if (!gates.recruit) return false;
      await fetchHints();

      // Configure genre wishlist (642) once FunOpen 1243 (30 draws) / 1228 (100 draws) unlocks.
      if (gates.eliteWish || gates.normalWish) {
        const wishHeroes = selectWishlistHeroes(persona.genre, tables.hero.Hero, 2);
        if (wishHeroes.length > 0) {
          if (gates.eliteWish) {
            await client.pbRpc(642, 'pb_choose_wish_hero_req', { draw_lib: 2, hero_tid_list: wishHeroes }).catch(() => {});
          }
          if (gates.normalWish) {
            await client.pbRpc(642, 'pb_choose_wish_hero_req', { draw_lib: 1, hero_tid_list: wishHeroes }).catch(() => {});
          }
        }
      }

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
        if (eliteTickets >= 1) {
          const r = await client.pbRpc(601, 'pb_draw_hero', {
            draw_lib: 2,
            draw_type: 0,
            point_draw_num: 1,
            specify_item_tid: ELITE_TICKET_TID
          });
          if (!r.err) {
            eliteTickets -= 1;
            pulled = true;
            continue;
          }
        }
        if (advTickets < 10 && diamonds >= 1000 + 10 * ADVENTURE_TICKET_PRICE && gates.shop207) {
          const buyCount = 10 - advTickets;
          const buyRes = await client.pbRpc(1201, 'pb_req_buy_shop_item', {
            shop_id: ADVENTURE_TICKET_SHOP_ID,
            cell_index: 0,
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
            normalDrawCount += 10;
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
            normalDrawCount += 1;
            pulled = true;
            continue;
          }
        }
        break;
      }
      if (pulled) {
        // Claim eligible recruit achievement milestones (662).
        for (const awardLib of [2001, 2002, 2003, 2004, 2005]) {
          await client.etfRpc(662, awardLib);
        }
        await refreshSnapshot();
        await fetchHints();
      }
      return pulled;
    };

    const claimProgressionTasks = async () => {
      let claimed = false;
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
      const mainRes = await client.etfRpc(9007, []);
      if (!mainRes.err) claimed = true;
      return claimed;
    };

    const openBoxesAndComposeChips = async () => {
      await fetchHints();
      let changed = false;
      const boxBatch = [];
      for (const [tid, cfg] of tables.usableBoxTids) {
        const owned = Number(snapshot.resources.get(tid) ?? 0n);
        const usable = Math.floor(owned / cfg.batchUseNum) * cfg.batchUseNum;
        if (usable > 0) boxBatch.push({ tid: cfg.tid, num: Math.min(usable, 200) });
      }
      if (boxBatch.length > 0) {
        const res = await client.pbRpc(159, 'pb_one_key_use', { use: boxBatch.slice(0, 20) });
        if (!res.err) changed = true;
      }
      const chipBatch = [];
      for (const [tid, cfg] of tables.heroChipTids) {
        const owned = Number(snapshot.resources.get(tid) ?? 0n);
        const count = Math.floor(owned / cfg.needNum);
        if (count > 0) chipBatch.push({ tid: cfg.tid, num: Math.min(count * cfg.needNum, 600) });
      }
      if (chipBatch.length > 0) {
        const res = await client.pbRpc(158, 'pb_one_key_compose', { one_key_compose: chipBatch.slice(0, 20) });
        if (!res.err) changed = true;
      }
      if (changed) {
        await refreshSnapshot();
        await fetchHints();
      }
      return changed;
    };

    const developArtifacts = () => developArtifactsFull({ client, tables, snapshot, fetchHints });

    // Priority 1: Shop 207 (神秘商店/杂货店) daily bread (2070101001, 1st free, up to 9/day).
    const buyShop207Bread = async () => {
      if (!currentGates().shop207) return false;
      await fetchHints();
      let diamonds = Number(snapshot.resources.get(DIAMOND_TID) ?? 0n);
      let bought = 0;
      const diamondReserve = 200;
      for (let i = 0; i < BREAD_SHOP_DAILY_LIMIT; i++) {
        const price = BREAD_SHOP_PRICES[Math.min(i, BREAD_SHOP_PRICES.length - 1)];
        if (price > 0 && diamonds < price + diamondReserve) break;
        const res = await client.pbRpc(1201, 'pb_req_buy_shop_item', {
          shop_id: ADVENTURE_TICKET_SHOP_ID,
          cell_index: BREAD_SHOP_CELL_INDEX,
          shop_item_id: BREAD_SHOP_ITEM_ID,
          count: 1
        });
        if (res.err) break;
        bought++;
        diamonds = Math.max(0, diamonds - price);
      }
      if (bought > 0) await fetchHints();
      return bought > 0;
    };

    // Mystery Shop (FunOpen 1219: 7-10) auto-refresh (91501) + buy bread / core hero shards (91503).
    const buyMysteryShopItems = async () => {
      if (!currentGates().mysteryShop) return false;
      const refRes = await client.etfRpc(91501, []);
      if (refRes.err || !refRes.bytes.length) return false;
      let shopData;
      try { shopData = client.codec.unpack('pb_mystery_shop_login', refRes.bytes); } catch { return false; }
      const items = shopData?.discount_items ?? [];
      if (!items.length) return false;
      await fetchHints();
      let diamonds = Number(snapshot.resources.get(DIAMOND_TID) ?? 0n);
      const activeHeroTids = new Set((snapshot.heroes ?? []).map(h => Number(h.tid)));
      const genreCoreTids = new Set(persona.genre?.coreHeroes ?? []);
      let bought = 0;
      for (const cell of items) {
        if (cell.is_bought) continue;
        const lib = tables.mysteryShopItemLib.get(Number(cell.discount_item_tid));
        if (!lib) continue;
        const itemTid = Number(lib.item ?? 0);
        const heroTid = Number(lib.hero ?? 0);
        const isBread = String(itemTid) === BREAD_TID;
        const isWantedHero = heroTid > 0 && (genreCoreTids.has(heroTid) || activeHeroTids.has(heroTid));
        if (!isBread && !isWantedHero) continue;
        const reserve = isBread ? 200 : 1200;
        if (diamonds < reserve + 600) continue;
        const buyRes = await client.etfRpc(91503, Number(cell.cell_id));
        if (!buyRes.err) {
          bought++;
          await fetchHints();
          diamonds = Number(snapshot.resources.get(DIAMOND_TID) ?? 0n);
        }
      }
      return bought > 0;
    };

    const claimAllTasksAndGoals = async () => {
      let claimed = await claimProgressionTasks();
      const g = currentGates();
      if (g.dailyTasks) {
        for (const cmd of [9006, 9009]) {
          const r = await client.etfRpc(cmd, []);
          if (!r.err) claimed = true;
        }
        for (const chestId of [1, 2, 3, 4, 5]) {
          const r = await client.etfRpc(9003, chestId);
          if (!r.err) claimed = true;
        }
      }
      // First-Week Goal (FunOpen 1030: 3-3): claim all eligible tasks (67005) & milestones (67004).
      if (g.firstWeekGoal) {
        for (const cmd of [67005, 67004]) {
          const r = await client.etfRpc(cmd, []);
          if (!r.err) claimed = true;
        }
      }
      // Growth Road (FunOpen 1035: 3-3): claim completed tasks (69002) & milestones (69001).
      if (g.growthRoad) {
        for (const task of tables.growthRoadTasks.slice(0, 60)) {
          const r = await client.etfRpc(69002, Number(task.tid));
          if (!r.err) claimed = true;
        }
        for (const ms of tables.growthRoadProgress) {
          const r = await client.etfRpc(69001, Number(ms.tid));
          if (!r.err) claimed = true;
        }
      }
      if (peakTowerLayer > 0) {
        for (const [cmd, arg] of [[1104, []], [1111, []], [9005, [1602]]]) {
          const r = await client.etfRpc(cmd, arg);
          if (!r.err) claimed = true;
        }
      }
      // Standard permits one-key claim (35005)
      for (const permitId of COMMON_PERMIT_IDS) {
        const r = await client.etfRpc(35005, [permitId]);
        if (!r.err) claimed = true;
      }
      // Open-server recruit sprint tasks (79104 for 180015)
      for (const taskTid of OPEN_SERVER_RECRUIT_SPRINT_TASKS) {
        const r = await client.pbRpc(79104, 'pb_sprint_rank_task_receive_req', {
          act_id: OPEN_SERVER_RECRUIT_SPRINT_ACT_ID,
          task_tid_list: [taskTid]
        });
        if (!r.err) claimed = true;
      }
      return claimed;
    };

    // Open any pending random boxes / compose hero chips before recruiting & developing.
    await safeStep('boxes_and_chips', openBoxesAndComposeChips);

    let pulledAny = false;
    if (currentGates().recruit) {
      await safeStep('recruit', async () => {
        const ok = await runRecruitPass();
        if (ok) pulledAny = true;
        return ok;
      });
    }

    // Initial lineup, breakthrough/star-up, and artifact development pass
    let { activeLoc } = buildActiveLineup(snapshot, tables.hero.Hero, persona.genre);
    if (activeLoc.length > 0) {
      await safeStep('lineup_and_develop', async () => {
        const res = await syncLineupAndDevelop(tables.hero.Hero);
        activeLoc = res.activeLoc;
        return true;
      });
      await safeStep('develop_artifacts', developArtifacts);
    }

    // Early bread purchase & stamina top-up so bots have stamina before pushing mainline
    if (currentGates().shop207) {
      await safeStep('shop_207_bread', buyShop207Bread);
    }
    if (currentGates().staminaExtras) {
      await safeStep('early_stamina', async () => {
        let didWork = false;
        const mealRes = await client.etfRpc(504, []);
        if (!mealRes.err) didWork = true;
        await fetchHints();
        const curStamina = Number(snapshot.resources.get(STAMINA_TID) ?? 0n);
        const breadCount = Number(snapshot.resources.get(BREAD_TID) ?? 0n);
        if (breadCount > 0 && curStamina < 1500) {
          const useBread = Math.min(breadCount, 12);
          const exRes = await client.etfRpc(505, [Number(STAMINA_TID), useBread]);
          if (!exRes.err) didWork = true;
        }
        return didWork;
      });
    }

    // Stage 1-3: Main Mission PVE progression with human-like stuck-wall recovery loop
    const pushMainMission = async maxSteps => {
      let cleared = 0;
      let recoveredOnce = false;
      for (let step = 0; step < maxSteps; step++) {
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
            // Human-like wall recovery: claim tasks -> sweep if unlocked -> upgrade -> recruit if unlocked -> retry ONCE.
            if (!recoveredOnce) {
              recoveredOnce = true;
              await claimProgressionTasks();
              const sweepTid = bestSweepTid(tables, missionId);
              if (sweepTid > 0 && currentGates().missionSweep) {
                await fetchHints();
                const stamina = Number(snapshot.resources.get(STAMINA_TID) ?? 0n);
                const sweepTimes = Math.min(10, Math.floor(stamina / 5));
                if (sweepTimes > 0) {
                  await client.pbRpc(503, 'pb_mission_sweep_passed_req', { tid: sweepTid, times: sweepTimes });
                }
              }
              const upRes = await syncLineupAndDevelop(tables.hero.Hero);
              activeLoc = upRes.activeLoc;
              if (upRes.progressed) continue;
            }
            break;
          }
          missionId = nextId;
          cleared++;
          recoveredOnce = false;
        }

        if (nextId === 10202 || nextId === 20201) {
          const awardId = nextId === 10202 ? 1 : 2;
          const gr = await client.etfRpc(8001, awardId);
          if (!gr.err) {
            await refreshSnapshot();
            await fetchHints();
            const upRes = await syncLineupAndDevelop(tables.hero.Hero);
            activeLoc = upRes.activeLoc;
          }
        }
      }
      return cleared;
    };

    if (activeLoc.length > 0) {
      await safeStep('mission_push', async () => (await pushMainMission(persona.activity.maxMissionSteps)) > 0);
    }

    // Post-mission recruit pass (once Shop 207 / FunOpen 1227 unlocks after 3-3).
    if (!pulledAny && currentGates().recruit) {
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

    // Stage 2: Buy Shop 207 Bread -> Daily Stamina (504/505/510) -> Smart Breakthrough & EXP Sweep (503)
    if (currentGates().shop207) {
      await safeStep('shop_207_bread_post', buyShop207Bread);
    }
    if (currentGates().staminaExtras) {
      await safeStep('stamina_and_sweep', async () => {
        let didWork = false;
        const mealRes = await client.etfRpc(504, []);
        if (!mealRes.err) didWork = true;

        await fetchHints();
        const curStamina = Number(snapshot.resources.get(STAMINA_TID) ?? 0n);
        const breadCount = Number(snapshot.resources.get(BREAD_TID) ?? 0n);
        if (breadCount > 0 && curStamina < 1500) {
          const useBread = Math.min(breadCount, 12);
          const exRes = await client.etfRpc(505, [Number(STAMINA_TID), useBread]);
          if (!exRes.err) didWork = true;
        }

        const skipBuy = rand() < persona.activity.skipStaminaBuyChance;
        if (!skipBuy) {
          const buyLimit = isTopWhale ? 10 : bot.tier === 'whale' ? 5 : bot.tier === 'dolphin' ? 3 : bot.tier === 'monthly' ? 2 : 1;
          const diamonds = Number(snapshot.resources.get(DIAMOND_TID) ?? 0n);
          if (diamonds >= 1200) {
            for (let i = 0; i < buyLimit; i++) {
              const buyRes = await client.etfRpc(510, Number(STAMINA_TID));
              if (!buyRes.err) didWork = true;
              else break;
            }
          }
        }

        if (currentGates().missionSweep) {
          await fetchHints();
          let stamina = Number(snapshot.resources.get(STAMINA_TID) ?? 0n);
          // Step A: Targeted sweep for missing hero breakthrough materials (e.g., 122802 at 30202).
          const matNeed = findNeededBreakthroughSweep(tables, snapshot, activeLoc.length, missionId);
          if (matNeed && stamina >= 5) {
            const matSweeps = Math.min(Math.max(4, matNeed.deficit * 2), 15, Math.floor(stamina / 5));
            if (matSweeps > 0) {
              const matRes = await client.pbRpc(503, 'pb_mission_sweep_passed_req', {
                tid: matNeed.sweepTid,
                times: matSweeps
              });
              if (!matRes.err) {
                didWork = true;
                stamina = Math.max(0, stamina - matSweeps * 5);
              }
            }
          }
          // Step B: Sweep highest unlocked stage with remaining stamina for maximum Captain EXP.
          const sweepTid = bestSweepTid(tables, missionId);
          if (sweepTid > 0 && stamina >= 5) {
            const sweepTimes = Math.min(isTopWhale ? 60 : 35, Math.floor(stamina / 5));
            if (sweepTimes > 0) {
              const sweepRes = await client.pbRpc(503, 'pb_mission_sweep_passed_req', {
                tid: sweepTid,
                times: sweepTimes
              });
              if (!sweepRes.err) didWork = true;
            }
          }
        }
        return didWork;
      });
    }

    // Claim daily tasks, first-week goals, growth road & zero-cost free gifts early so Captain EXP immediately raises level cap!
    await safeStep('free_gifts_and_manuals', () => claimFreeGiftsAndManuals({ client, tables }));
    await safeStep('early_tasks_and_goals', claimAllTasksAndGoals);
    await safeStep('growth_target_and_activities', () => claimGrowthTargetAndActivities({ client, tables, snapshot }));
    await safeStep('boxes_and_chips_post', openBoxesAndComposeChips);

    // Post-sweep develop (levels, breakthrough with newly farmed mats, star-up, artifacts) & follow-up mainline push
    await fetchHints();
    let developedAfterSweep = false;
    if (activeLoc.length > 0) {
      await safeStep('post_develop', async () => {
        const res = await syncLineupAndDevelop(tables.hero.Hero);
        activeLoc = res.activeLoc;
        developedAfterSweep = res.progressed;
        return res.progressed;
      });
      await safeStep('develop_artifacts_post', developArtifacts);
      await safeStep('hero_handbook_and_bonds', () => developHeroHandbookAndBonds({ client, snapshot }));
      await safeStep('wake_five_star', () => wakeFiveStarHeroes({ client, tables, snapshot, fetchHints }));
      await safeStep('develop_elves', () => developElves({ client, tables, snapshot, fetchHints }));
    }
    if (developedAfterSweep && activeLoc.length > 0) {
      await safeStep('mission_push_2', async () => (await pushMainMission(20)) > 0);
    }

    // Refresh authoritative level & gates before Stage 3-6 activities
    await fetchHints();
    const gates = currentGates();

    // Mystery Shop (FunOpen 1219: 7-10)
    if (gates.mysteryShop) {
      await safeStep('mystery_shop', buyMysteryShopItems);
    }

    // Dragon Bounty (恶龙悬赏: MissionTable.Boss 1..10)
    if (activeLoc.length > 0 && tables.orderedBosses.length > 0) {
      await safeStep('dragon_bounty', () => runDragonBounty({
        client, tables, snapshot, activeLoc, missionId, serverDay
      }));
    }

    // World Boss (魔王讨伐战: 91801 -> 201 -> 91803/91805 -> 91802)
    if (activeLoc.length > 0 && gates.captainRank) {
      await safeStep('world_boss', () => runWorldBoss({ client, tables, snapshot, activeLoc }));
    }

    // Pit Lord (深渊首领: 92804 -> 201 -> 92801)
    if (activeLoc.length > 0 && gates.peakTower) {
      await safeStep('pit_lord', () => runPitLord({ client, tables, snapshot, activeLoc }));
    }

    // Retry UTF-8 rename if bot just earned enough diamonds from tasks/missions
    if (needsRename(snapshot.nickname, bot.nickname)) {
      await safeStep('rename_post_mission', tryRename);
    }

    // Stage 3: Captain rank (FunOpen 1020)
    if (gates.captainRank) {
      await safeStep('captain_rank', async () => {
        const r1 = await client.etfRpc(1312, []);
        const r2 = await client.etfRpc(1313, [0, 1]);
        const r3 = await client.etfRpc(1313, [1, 1]);
        return !r1.err || !r2.err || !r3.err;
      });
    }

    // Stage 4: Peak Tower (FunOpen 1056: Lv.15 + 3-3)
    if (activeLoc.length > 0 && gates.peakTower) {
      await safeStep('peak_tower', async () => {
        const res = await runPeakTower({
          client,
          tables,
          activeLoc,
          peakTowerLayer,
          maxSteps: persona.activity.maxTowerSteps
        });
        peakTowerLayer = res.peakTowerLayer;
        return res.cleared > 0;
      });
    }

    // Stage 5: Swap Arena (FunOpen 1040: Lv.20) with smart opponent targeting
    if (activeLoc.length > 0 && gates.swapArena && rand() >= persona.activity.skipArenaChance) {
      await safeStep('swap_arena', async () => {
        let fought = 0;
        for (let attempt = 0; attempt < 5; attempt++) {
          const matchRes = await client.etfRpc(4031, []);
          if (matchRes.err || !matchRes.bytes.length) break;
          let matchData;
          try { matchData = client.codec.unpack('pb_swap_arena_match_toc', matchRes.bytes); } catch { break; }
          const allEntries = (matchData?.match_list ?? []).filter(m => Number(m?.rank ?? 0) > 0);
          const selfEntry = allEntries.find(m => Number(m?.role_id ?? 0) === Number(client.roleId));
          const selfRank = Number(selfEntry?.rank ?? 5000);
          const list = allEntries.filter(m => {
            const r = Number(m.rank);
            if (r === selfRank) return false;
            if (selfRank > 20 && r <= 10) return false;
            return r < selfRank;
          });
          if (!list.length) break;
          // Prefer the easiest challengable opponent (highest rank number / lowest robot power)
          // so bots reliably climb out of rank 5000 instead of hitting higher-tier defenders.
          const sorted = [...list].sort((a, b) => Number(b.rank ?? 0) - Number(a.rank ?? 0));
          const target = sorted[Math.min(sorted.length - 1, Math.floor(rand() * Math.min(2, sorted.length)))];
          const robotDetail = swapArenaRobotDetailForRank(tables.swapArena, Number(target.rank));
          const fightTid = Number(robotDetail?.fight_id ?? 5400046);
          const fightRes = await client.pbRpc(201, 'pb_fight_request', {
            fight_tid: fightTid,
            stm_type: 1,
            req: client.codec.pack('pb_swap_arena_fight_req', {
              rank: Number(target.rank),
              role_id: String(Number(target.role_id ?? 0))
            }),
            loc: [{ team_id: 1, loc: activeLoc }]
          });
          if (fightRes.err) break;
          fought++;
        }
        return fought > 0;
      });
      await safeStep('tournament', () => runTournament({ client }));
      await safeStep('arena_contest', () => runArenaContest({ client }));
    }

    // Homeland Hook (常驻家园挂机收菜: 78202 preview + 78201 gather)
    if (gates.captainRank) {
      await safeStep('homeland_hook', () => runHomelandHook({ client }));
    }

    // Fetch social hints for Stage 6 Guild & Stage 3 Friends
    const hints = await fetchHints();

    // Stage 6: Guild Ecosystem (STRICTLY gated by FunOpen 1053: Lv.27!)
    if (gates.guild) {
      await safeStep('guild_ecosystem', async () => {
        if (!guildId) {
          const realGuilds = (hints?.realPlayerGuilds ?? []).filter(g => Number(g.member_count ?? 0) < 50);
          if (config.social.autoJoinRealPlayerGuilds && realGuilds.length > 0) {
            const picked = realGuilds[Math.floor(rand() * realGuilds.length)];
            const applyRes = await client.etfRpc(21002, Number(picked.guild_id));
            if (!applyRes.err) return true;
          }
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
          // Balance across open guilds by preferring least-populated guilds first.
          const recRes = await client.etfRpc(21004, []);
          if (!recRes.err && recRes.bytes.length) {
            try {
              const recs = client.codec.unpack('pb_res_recommends', recRes.bytes);
              const openGuilds = (recs?.guild_infos ?? [])
                .filter(g => Number(g.member_count ?? 0) < 50)
                .sort((a, b) => Number(a.member_count ?? 0) - Number(b.member_count ?? 0));
              if (openGuilds[0]?.id) {
                const applyRes = await client.etfRpc(21002, Number(openGuilds[0].id));
                if (!applyRes.err) return true;
              }
            } catch {}
          }
          return false;
        }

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

    // Stage 3: Friend Ecosystem (STRICTLY gated by FunOpen 1012: 3-3)
    if (gates.friends) {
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

    // Final Tasks, Goals, Permits & Open-Server Sprint claims
    await safeStep('daily_tasks', claimAllTasksAndGoals);

    // Sync server leaderboards (2001 [3, roleId] = combat power)
    try { await client.etfRpc(2001, [3, roleId]); } catch {}

    let finalLevel = snapshot.level;
    let finalPower = snapshot.power;
    const endHints = await fetchHints();
    if (Number(endHints?.roleLevel) > 0) finalLevel = Number(endHints.roleLevel);
    if (Number(endHints?.rolePower) > 0) finalPower = Number(endHints.rolePower);

    const nextSessionAt = schedulePersonaSessionAt(bot, config, nowSec, persona, rand);
    const summary = {
      role_id: roleId,
      nickname: bot.nickname,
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
        genre: persona.genre.id,
        genreLabel: persona.genre.label,
        spendingRoute: persona.spending.id,
        spendingLabel: persona.spending.label,
        activity: persona.activity.id,
        activityLabel: persona.activity.label,
        lastActions: actions,
        peakTowerLayer
      }
    };
    try {
      logger({
        event: 'bot_session_completed',
        botId: bot.bot_id,
        roleId,
        persona: `${persona.genre.id}/${persona.spending.id}/${persona.activity.id}`,
        actions,
        level: finalLevel,
        power: finalPower,
        missionId,
        errorCount: errors.length
      });
    } catch {}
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
