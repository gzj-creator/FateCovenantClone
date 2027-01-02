// Smart Bot v2 (Phase 4) Convergent Red-Dot Brain.
// Orchestrates multi-round closed-loop gameplay across rewards, shops, full combat-power
// development, PVE/PVP modes, deep guild/social ecology, and dynamic ActFrame activities.

import { readMissionTables } from '../config/mission-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readPeakTowerTables } from '../config/peak-tower-tables.mjs';
import { readFunctionManualTables } from '../config/item-task-tables.mjs';
import { readHeroBondTables } from '../config/hero-bond-tables.mjs';
import { readArtifactTables } from '../config/artifact-tables.mjs';
import { readFirstWeekGoalTables } from '../config/first-week-goal-tables.mjs';
import { readGrowthRoadTables } from '../config/growth-road-tables.mjs';
import { readGrowthTargetTables } from '../config/growth-target-tables.mjs';
import { readMysteryShopTables } from '../config/mystery-shop-tables.mjs';
import { readWorldBossTables } from '../config/world-boss-tables.mjs';
import { readPitLordTables } from '../config/pit-lord-tables.mjs';
import { readSwapArenaTables } from '../config/arena-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { serverDayNumber } from '../game/activity-calendar.mjs';
import { allowedCumulativeBudgetCents } from './bot-config.mjs';
import { binary } from './bot-client.mjs';
import { createBotSessionContext } from './bot-context.mjs';
import {
  claimAllMail,
  claimPaidAndWelfareRewards,
  claimAllMilestonesAndPermits,
  claimAllTasksGoalsAndSprints
} from './bot-rewards.mjs';
import {
  openBoxesAndComposeChips,
  buyShop207Bread,
  buyMysteryShopItems,
  claimActShopRewards
} from './bot-shops.mjs';
import {
  runDragonBounty,
  advanceElite,
  claimJourneyBoxes,
  runPeakTower,
  runWorldBoss,
  runPitLord,
  runTournament,
  runArenaContest,
  runSwapArenaSmart,
  runExpandedPveAndPvp
} from './bot-pve.mjs';
import {
  runHomelandHook,
  runDynamicActFrameActivities
} from './bot-activities.mjs';
import {
  developHeroHandbookAndBonds,
  wakeFiveStarHeroes,
  developEquipFull,
  developArtifactsFull,
  developElves,
  developEndgameSystems
} from './bot-develop.mjs';
import {
  runGuildEcosystem,
  runFriendEcosystem
} from './bot-guild.mjs';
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
const ADVENTURE_TICKET_SHOP_ITEM_ID = '2070201001';
const ADVENTURE_TICKET_PRICE = 250;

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

  const linearTasks = Map.groupBy([...game.LinearTask.values()].sort((a, b) => a.sortOrder - b.sortOrder), row => row.type);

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
    linearTasks,
    game,
    eliteStages: [...game.EliteMission.values()].sort((a, b) => a.index - b.index),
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

// Execute a single persona-driven, FunOpen-strict, multi-round convergent gameplay session.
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
  const serverDay = serverDayNumber(serverOpenedAt, nowSec);
  const ctx = createBotSessionContext({
    client,
    bot,
    config,
    persona,
    tables,
    serverDay,
    nowSec,
    botRoleIds,
    rand
  });

  const isTopWhale = bot.bot_id === 'bot-001' && bot.tier === 'whale';

  async function syncLineupAndDevelop() {
    const { rankedHeroes, activeLoc } = buildActiveLineup(ctx.snapshot, tables.hero.Hero, persona.genre);
    ctx.rankedHeroes = rankedHeroes;
    ctx.activeLoc = activeLoc;
    if (!activeLoc.length) return { progressed: false, activeLoc };

    const saved = ctx.snapshot.lineup;
    const existingPreset = saved.pre_lineups?.find(row => row.index === saved.cur_pre_index) ?? saved.pre_lineups?.[0];
    const owned = new Map(ctx.snapshot.heroes.map(hero => [Number(hero.tid), hero]));
    const reserved = new Set(rankedHeroes.map(hero => Number(hero.tid)));
    const bonds = readHeroBondTables().Fetter;
    const fighters = rankedHeroes.map((hero, idx) => {
      const index = idx + 1;
      const cell = existingPreset?.lineup?.fighter_list?.find(row => row.index === index);
      const partners = bonds.get(Number(hero.tid))?.dragon ?? [];
      const partner = partners.map(([tid]) => owned.get(Number(tid)))
        .filter(row => row && !reserved.has(Number(row.tid)))
        .sort((a, b) => (b.star ?? 0) - (a.star ?? 0))[0];
      if (partner) reserved.add(Number(partner.tid));
      const equip_ids = ctx.snapshot.equips.filter(item => item.tid && Math.ceil(item.id / 4) === index).map(item => item.id);
      return { index, hero_id: String(hero.uid), loc: index, equip_ids, relic_ids: cell?.relic_ids ?? [],
        fetter_tid: partner?.tid ?? 0 };
    });
    const artifact_list = [...ctx.snapshot.artifacts].sort((a, b) => b.quality - a.quality || (b.level ?? 0) - (a.level ?? 0))
      .slice(0, tables.artifact.normal.wore_max).map(row => Number(row.tid));
    const preset = {
      index: Number(existingPreset?.index ?? 1),
      lineup: {
        ...(existingPreset?.lineup ?? {}),
        team_id: Number(existingPreset?.lineup?.team_id ?? 1),
        fighter_list: fighters,
        artifact_list
      },
      select_camp: Number(existingPreset?.select_camp ?? 0)
    };
    const edit = await client.pbRpc(209, 'pb_edit_pre_lineup_req', {
      pre_lineup_list: [preset],
      handle_types: []
    });
    if (edit.err) throw new Error(`209 lineup rejected: ${edit.err}`);
    ctx.snapshot.lineup = client.codec.unpack('pb_edit_pre_lineup_rsp', edit.bytes).role_lineup;

    let progressed = false;
    // Upgrade active hero cells evenly across all 6 slots (round-robin).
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
      // 638 req_develop_hero_break expects a bare integer cellIndex.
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

    if (ctx.gates().equipForge) {
      if (await developEquipFull({ client, activeCount: rankedHeroes.length, snapshot: ctx.snapshot })) {
        progressed = true;
        ctx.recordCoverage('develop', 'equip_full');
      }
    }
    if (progressed) ctx.recordCoverage('develop', 'hero_core');
    return { progressed, activeLoc };
  }

  async function runRecruitPass() {
    const g = ctx.gates();
    if (!g.recruit) return false;
    await ctx.fetchHints();

    if (g.eliteWish || g.normalWish) {
      const wishHeroes = selectWishlistHeroes(persona.genre, tables.hero.Hero, 2);
      if (wishHeroes.length > 0) {
        if (g.eliteWish) {
          await client.pbRpc(642, 'pb_choose_wish_hero_req', { draw_lib: 2, hero_tid_list: wishHeroes }).catch(() => {});
        }
        if (g.normalWish) {
          await client.pbRpc(642, 'pb_choose_wish_hero_req', { draw_lib: 1, hero_tid_list: wishHeroes }).catch(() => {});
        }
      }
    }

    let advTickets = ctx.resourceAmount(ADVENTURE_TICKET_TID);
    let eliteTickets = ctx.resourceAmount(ELITE_TICKET_TID);
    let diamonds = ctx.resourceAmount(DIAMOND_TID);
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
        if (!r.err) { eliteTickets -= 10; pulled = true; continue; }
      }
      if (eliteTickets >= 1) {
        const r = await client.pbRpc(601, 'pb_draw_hero', {
          draw_lib: 2,
          draw_type: 0,
          point_draw_num: 1,
          specify_item_tid: ELITE_TICKET_TID
        });
        if (!r.err) { eliteTickets -= 1; pulled = true; continue; }
      }
      if (advTickets < 10 && diamonds >= 1000 + 10 * ADVENTURE_TICKET_PRICE && g.shop207) {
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
        if (!r.err) { advTickets -= 10; ctx.normalDrawCount += 10; pulled = true; continue; }
      }
      if (advTickets >= 1) {
        const r = await client.pbRpc(601, 'pb_draw_hero', {
          draw_lib: 1,
          draw_type: 0,
          point_draw_num: 1,
          specify_item_tid: ADVENTURE_TICKET_TID
        });
        if (!r.err) { advTickets -= 1; ctx.normalDrawCount += 1; pulled = true; continue; }
      }
      break;
    }

    if (pulled) {
      for (const awardLib of [2001, 2002, 2003, 2004, 2005]) {
        await client.etfRpc(662, awardLib);
      }
      ctx.recordCoverage('shops', 'recruit_601');
      await ctx.refreshSnapshot();
      await ctx.fetchHints();
    }
    return pulled;
  }

  async function pushMainMission(maxSteps) {
    let cleared = 0;
    let recoveredOnce = false;
    for (let step = 0; step < maxSteps; step++) {
      if (ctx.isBudgetExhausted()) break;
      const nextSec = nextMissionSection(tables.orderedSections, ctx.missionId);
      if (!nextSec) break;
      const nextId = Number(nextSec.tid);
      const fightTid = Number(nextSec.fight ?? nextSec.fight_id ?? nextSec.fight_tid ?? 0);
      if (fightTid <= 0) {
        const storyRes = await client.etfRpc(508, [nextId]);
        if (storyRes.err) break;
        ctx.missionId = nextId;
        cleared++;
      } else {
        const startRes = await client.pbRpc(201, 'pb_fight_request', {
          fight_tid: fightTid,
          stm_type: 1,
          req: client.codec.pack('mission_fight_req', { mission_id: nextId }),
          loc: [{ team_id: 1, loc: ctx.activeLoc }]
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
          if (!recoveredOnce) {
            recoveredOnce = true;
            await claimAllTasksGoalsAndSprints(ctx);
            const sweepTid = bestSweepTid(tables, ctx.missionId);
            if (sweepTid > 0 && ctx.gates().missionSweep) {
              await ctx.fetchHints();
              const stamina = ctx.resourceAmount(STAMINA_TID);
              const sweepTimes = Math.min(10, Math.floor(stamina / 5));
              if (sweepTimes > 0) {
                await client.pbRpc(503, 'pb_mission_sweep_passed_req', { tid: sweepTid, times: sweepTimes });
              }
            }
            const upRes = await syncLineupAndDevelop();
            if (upRes.progressed) continue;
          }
          break;
        }
        ctx.missionId = nextId;
        cleared++;
        recoveredOnce = false;
      }

      if (nextId === 10202 || nextId === 20201) {
        const awardId = nextId === 10202 ? 1 : 2;
        const gr = await client.etfRpc(8001, awardId);
        if (!gr.err) {
          await ctx.refreshSnapshot();
          await ctx.fetchHints();
          await syncLineupAndDevelop();
        }
      }
    }
    if (cleared > 0) ctx.recordCoverage('pve', 'main_mission');
    return cleared;
  }

  async function runStaminaAndSweep() {
    if (!ctx.gates().staminaExtras) return false;
    let didWork = false;
    const mealRes = await client.etfRpc(504, []);
    if (!mealRes.err) didWork = true;

    await ctx.fetchHints();
    const curStamina = ctx.resourceAmount(STAMINA_TID);
    const breadCount = ctx.resourceAmount(BREAD_TID);
    if (breadCount > 0 && curStamina < 1500) {
      const useBread = Math.min(breadCount, 12);
      const exRes = await client.etfRpc(505, [Number(STAMINA_TID), useBread]);
      if (!exRes.err) didWork = true;
    }

    const skipBuy = rand() < persona.activity.skipStaminaBuyChance;
    if (!skipBuy) {
      const buyLimit = isTopWhale ? 10 : bot.tier === 'whale' ? 5 : bot.tier === 'dolphin' ? 3 : bot.tier === 'monthly' ? 2 : 1;
      const diamonds = ctx.resourceAmount(DIAMOND_TID);
      if (diamonds >= 1200) {
        for (let i = 0; i < buyLimit; i++) {
          const buyRes = await client.etfRpc(510, Number(STAMINA_TID));
          if (!buyRes.err) didWork = true;
          else break;
        }
      }
    }

    if (ctx.activeLoc.length && ctx.gates().eliteMission) {
      if (await ctx.safeStep('elite_missions', () => advanceElite(ctx))) didWork = true;
    }
    if (ctx.gates().missionSweep) {
      await ctx.fetchHints();
      let stamina = ctx.resourceAmount(STAMINA_TID);
      const matNeed = findNeededBreakthroughSweep(tables, ctx.snapshot, ctx.activeLoc.length, ctx.missionId);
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
      const sweepTid = bestSweepTid(tables, ctx.missionId);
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
    if (didWork) ctx.recordCoverage('pve', 'stamina_sweep');
    return didWork;
  }

  try {
    // Stage 0: SDK Login + TCP Handshake + 909103
    const login = await client.connectAndLogin({ phone: bot.phone });
    ctx.authCache = login.auth;
    ctx.snapshot = login.snapshot;
    ctx.roleId = ctx.snapshot.roleId;
    if (!ctx.roleId) throw new Error('909103 login returned no roleId');
    ctx.missionId = ctx.snapshot.missionId || ctx.missionId;
    ctx.guildId = ctx.snapshot.guildId || ctx.guildId;
    ctx.peakTowerLayer = ctx.snapshot.peakTowerLayer || 0;

    const tryRename = async () => {
      if (!needsRename(ctx.snapshot.nickname, bot.nickname)) return false;
      const res = await client.etfRpc(1301, [binary(Buffer.from(bot.nickname, 'utf8'))]);
      if (res.err) return false;
      ctx.snapshot.nickname = bot.nickname;
      return true;
    };

    // Initial mail claim
    await ctx.safeStep('claim_mail', () => claimAllMail(ctx));

    // Weighted spending within daily budget (¥6 first recharge highest priority + spending route)
    const topWhaleDailyCents = isTopWhale ? Math.round((Number(config.topWhaleDailyYuan ?? 0) || 0) * 100) : 0;
    const allowedCents = allowedCumulativeBudgetCents(
      bot.total_budget_cents,
      serverDay,
      config.pacing.dailyBudgetWeights,
      { dailySupportCents: topWhaleDailyCents }
    );
    const remainingForToday = Math.max(0, allowedCents - ctx.spentCents);
    const maxBuysPerSession = isTopWhale ? 18 : 4;
    let boughtAny = false;
    if (remainingForToday >= 600) {
      await ctx.safeStep('spend_budget', async () => {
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
              ctx.creditedCents += needCredit;
              if (accountRow) accountRow.balance_cents = currentBalance + needCredit;
            }
            await client.adminPost('/api/purchase', {
              account_id: bot.account_id,
              product_id: productId,
              request_id: `buy-${reqSuffix}`
            });
            ctx.spentCents += priceCents;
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

    if (boughtAny) await ctx.refreshSnapshot();
    await ctx.fetchHints();
    await ctx.safeStep('rename', tryRename);

    // Guide awards (1 after 10202, 2 after 20201)
    let claimedGuideHero = false;
    await ctx.safeStep('guide_awards', async () => {
      let claimed = false;
      for (const awardId of [1, 2]) {
        const r = await client.etfRpc(8001, awardId);
        if (!r.err) { claimed = true; claimedGuideHero = true; }
      }
      return claimed;
    });
    if (claimedGuideHero) {
      await ctx.refreshSnapshot();
      await ctx.fetchHints();
    }

    // =========================================================================
    // CONVERGENT CLOSED-LOOP CORE (up to 2 rounds):
    // Harvest Rewards -> Open/Shop/Recruit -> Full Develop -> Push Mainline/Sweep
    // =========================================================================
    for (let loopRound = 1; loopRound <= 2; loopRound++) {
      if (ctx.isBudgetExhausted()) break;
      let roundDelta = false;

      // A. Harvest paid & free rewards + idle hook
      if (await ctx.safeStep('journey_boxes', () => claimJourneyBoxes(ctx))) roundDelta = true;
      if (await ctx.safeStep('paid_and_welfare', () => claimPaidAndWelfareRewards(ctx))) roundDelta = true;
      if (await ctx.safeStep('milestones_and_permits', () => claimAllMilestonesAndPermits(ctx))) roundDelta = true;
      if (await ctx.safeStep('tasks_and_sprints', () => claimAllTasksGoalsAndSprints(ctx))) roundDelta = true;
      if (ctx.gates().captainRank && loopRound === 1) {
        await ctx.safeStep('homeland_hook', () => runHomelandHook({ client, ctx }));
      }

      // B. Convert boxes/chips -> Shop 207 bread -> Recruit -> Mystery/Act Shop
      if (await ctx.safeStep('boxes_and_chips', () => openBoxesAndComposeChips(ctx))) roundDelta = true;
      if (ctx.gates().shop207) {
        await ctx.safeStep('shop_207_bread', () => buyShop207Bread(ctx));
      }
      if (ctx.gates().recruit) {
        if (await ctx.safeStep('recruit', runRecruitPass)) roundDelta = true;
      }

      // C. Full combat-power development
      const { activeLoc } = buildActiveLineup(ctx.snapshot, tables.hero.Hero, persona.genre);
      ctx.activeLoc = activeLoc;
      if (ctx.activeLoc.length > 0) {
        const devRes = await ctx.safeStep('lineup_and_develop', syncLineupAndDevelop, { critical: loopRound === 1 });
        if (devRes?.progressed) roundDelta = true;
        if (await ctx.safeStep('develop_artifacts', () => developArtifactsFull({ client, tables, snapshot: ctx.snapshot, fetchHints: () => ctx.fetchHints() }))) roundDelta = true;
        if (loopRound === 1 && await ctx.safeStep('hero_handbook_and_bonds', () => developHeroHandbookAndBonds({ client, snapshot: ctx.snapshot }))) roundDelta = true;
        if (await ctx.safeStep('wake_five_star', () => wakeFiveStarHeroes({ client, tables, snapshot: ctx.snapshot, fetchHints: () => ctx.fetchHints() }))) roundDelta = true;
        if (await ctx.safeStep('develop_elves', () => developElves({ client, tables, snapshot: ctx.snapshot, fetchHints: () => ctx.fetchHints() }))) roundDelta = true;
        if (await ctx.safeStep('develop_endgame', () => developEndgameSystems({ client, snapshot: ctx.snapshot, gates: ctx.gates(), ctx }), { critical: loopRound === 1 })) roundDelta = true;
      }

      // D. Mainline push + Stamina & Targeted Breakthrough Sweep
      if (ctx.activeLoc.length > 0) {
        const steps = loopRound === 1 ? persona.activity.maxMissionSteps : 20;
        const cleared = await ctx.safeStep(loopRound === 1 ? 'mission_push' : 'mission_push_2', () => pushMainMission(steps));
        if (Number(cleared) > 0) roundDelta = true;
      }
      if (loopRound === 1 && ctx.gates().staminaExtras) {
        if (await ctx.safeStep('stamina_and_sweep', runStaminaAndSweep)) roundDelta = true;
      }

      await ctx.fetchHints();
      if (!roundDelta) break;
    }

    // Retry UTF-8 rename if bot just earned enough diamonds
    if (needsRename(ctx.snapshot.nickname, bot.nickname)) {
      await ctx.safeStep('rename_post_mission', tryRename);
    }

    // =========================================================================
    // FULL PVE / PVP / SHOPS / GUILD / SOCIAL / DYNAMIC ACTIVITIES
    // =========================================================================
    await ctx.fetchHints();
    const g = ctx.gates();

    if (g.mysteryShop) await ctx.safeStep('mystery_shop', () => buyMysteryShopItems(ctx));
    await ctx.safeStep('act_shop', () => claimActShopRewards(ctx));

    if (ctx.activeLoc.length > 0 && tables.orderedBosses.length > 0) {
      const clearedBoss = await ctx.safeStep('dragon_bounty', () => runDragonBounty({
        client, tables, snapshot: ctx.snapshot, activeLoc: ctx.activeLoc, missionId: ctx.missionId, serverDay
      }), { critical: true });
      if (clearedBoss) ctx.recordCoverage('pve', 'dragon_bounty');
    }

    if (ctx.activeLoc.length > 0 && g.captainRank) {
      await ctx.safeStep('world_boss', () => runWorldBoss({ client, tables, snapshot: ctx.snapshot, activeLoc: ctx.activeLoc }));
    }

    if (ctx.activeLoc.length > 0 && g.peakTower) {
      await ctx.safeStep('pit_lord', () => runPitLord({ client, tables, snapshot: ctx.snapshot, activeLoc: ctx.activeLoc }));
    }

    if (g.captainRank) {
      await ctx.safeStep('captain_rank', async () => {
        let changed = false;
        for (;;) {
          const level = await client.etfRpc(1313, 0);
          const power = await client.etfRpc(1313, 1);
          if (!level.err || !power.err) changed = true;
          if (ctx.isBudgetExhausted() || (await client.etfRpc(1312, [])).err) break;
          changed = true;
        }
        return changed;
      });
    }

    if (ctx.activeLoc.length > 0 && g.peakTower) {
      await ctx.safeStep('peak_tower', async () => {
        const res = await runPeakTower({
          client,
          tables,
          activeLoc: ctx.activeLoc,
          peakTowerLayer: ctx.peakTowerLayer,
          maxSteps: persona.activity.maxTowerSteps
        });
        ctx.peakTowerLayer = res.peakTowerLayer;
        if (res.cleared > 0) ctx.recordCoverage('pve', 'peak_tower');
        return res.cleared > 0;
      });
    }

    if (ctx.activeLoc.length > 0 && g.swapArena && rand() >= persona.activity.skipArenaChance) {
      await ctx.safeStep('swap_arena', () => runSwapArenaSmart({
        client, tables, activeLoc: ctx.activeLoc, nowSec, rand, ctx
      }), { critical: true });
    }
    if (ctx.activeLoc.length && g.arenaContest && !ctx.isDoneToday('83303')) {
      await ctx.safeStep('arena_contest', () => runArenaContest({ client, ctx }), { critical: true });
    }
    if (ctx.activeLoc.length && g.tournament) {
      await ctx.safeStep('tournament', () => runTournament({ client, ctx, rand }), { critical: true });
    }
    if (ctx.activeLoc.length && g.hunterArena) {
      await ctx.safeStep('hunter_arena', () => runTournament({ client, ctx, rand, fight: 84005 }), { critical: true });
    }

    await ctx.safeStep('expanded_pve_pvp', () => runExpandedPveAndPvp({
      client, snapshot: ctx.snapshot, tables, gates: g, ctx
    }));

    // Guild & Friend Ecosystem (critical: never starved by earlier loop RPCs)
    await ctx.fetchHints();
    if (g.guild) await ctx.safeStep('guild_ecosystem', () => runGuildEcosystem(ctx), { critical: true });
    if (g.friends) await ctx.safeStep('friend_ecosystem', () => runFriendEcosystem(ctx), { critical: true });

    // Dynamic ActFrame Activities
    await ctx.safeStep('dynamic_activities', () => runDynamicActFrameActivities(ctx));

    // Final Red-Dot Sweep (catch any newly triggered combat-power / task / mail rewards)
    await ctx.safeStep('final_rewards_sweep', async () => {
      const a = await claimAllTasksGoalsAndSprints(ctx);
      const b = await claimAllMilestonesAndPermits(ctx);
      const c = await claimAllMail(ctx);
      return a || b || c;
    }, { critical: true });

    await ctx.safeStep('refresh_power', async () => {
      const result = await client.rpc(1314);
      return !result.err;
    }, { critical: true });
    // Sync server leaderboards (2001 [3, roleId] = combat power)
    try { await client.etfRpc(2001, [3, ctx.roleId]); } catch {}

    let finalLevel = ctx.snapshot.level;
    let finalPower = ctx.snapshot.power;
    const endHints = await ctx.fetchHints();
    if (Number(endHints?.roleLevel) > 0) finalLevel = Number(endHints.roleLevel);
    if (Number(endHints?.rolePower) > 0) finalPower = Number(endHints.rolePower);

    const nextSessionAt = schedulePersonaSessionAt(bot, config, nowSec, persona, rand);
    const ledgerStats = ctx.exportLedgerAndCoverage();
    const summary = {
      role_id: ctx.roleId,
      nickname: bot.nickname,
      spent_cents: ctx.spentCents,
      credited_cents: ctx.creditedCents,
      status: 'active',
      last_session_at: nowSec,
      next_session_at: nextSessionAt,
      last_level: finalLevel,
      last_power: finalPower,
      last_mission_id: ctx.missionId,
      last_guild_id: ctx.guildId,
      last_error: ctx.errors.length ? ctx.errors.slice(0, 3).join('; ').slice(0, 400) : null,
      stats: {
        ...(bot.stats ?? {}),
        sessions: Number(bot.stats?.sessions ?? 0) + 1,
        genre: persona.genre.id,
        genreLabel: persona.genre.label,
        spendingRoute: persona.spending.id,
        spendingLabel: persona.spending.label,
        activity: persona.activity.id,
        activityLabel: persona.activity.label,
        lastActions: ctx.actions,
        peakTowerLayer: ctx.peakTowerLayer,
        ...ledgerStats
      }
    };
    try {
      logger({
        event: 'bot_session_completed',
        botId: bot.bot_id,
        roleId: ctx.roleId,
        persona: `${persona.genre.id}/${persona.spending.id}/${persona.activity.id}`,
        actions: ctx.actions,
        level: finalLevel,
        power: finalPower,
        missionId: ctx.missionId,
        rpcCount: ledgerStats.rpcCount,
        coverage: ledgerStats.coverage,
        errorCount: ctx.errors.length
      });
    } catch {}
    return { ok: true, patch: summary, actions: ctx.actions, errors: ctx.errors };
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
      actions: ctx.actions,
      errors: [...ctx.errors, message]
    };
  } finally {
    client.close();
  }
}
