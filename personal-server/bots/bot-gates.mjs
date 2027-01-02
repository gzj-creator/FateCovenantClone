// Official FunOpen IDs and progression thresholds (aligned with
// personal-server/config/fun-open-rules.json and real client module 3).
// Bots must NEVER bypass client UI FunOpen gates by sending raw TCP commands
// before a real player could unlock the corresponding feature.

export const BOT_FUN_OPEN = Object.freeze({
  FRIEND: 1012,               // mission >= 30203 (3-3)
  CAPTAIN_RANK: 1020,         // mission >= 30203 (3-3)
  FIRST_WEEK_GOAL: 1030,      // mission >= 30203 (3-3)
  GROWTH_ROAD: 1035,          // mission >= 30203 (3-3)
  SWAP_ARENA: 1040,           // locked at Lv.15, opens ~Lv.20
  DAILY_TASK: 1049,           // role_level >= 18
  ARENA_CONTEST: 1064,
  HUNTER_ARENA: 1066,
  TOURNAMENT: 1159,
  GUILD: 1053,                // role_level >= 27
  PEAK_TOWER: 1056,           // Lv.15 + 3-3 (30203)
  EQUIP_FORGE: 1059,          // role_level >= 24
  FAME_HALL: 1218,            // role_level >= 32 + serverDay >= 2
  MYSTERY_SHOP: 1219,         // mission >= 70210 (7-10)
  SHOP_207: 1227,             // mission >= 30203 (3-3)
  NORMAL_WISH: 1228,          // normal_draw_count >= 100
  ELITE_WISH: 1243,           // normal_draw_count >= 30
  LINE_FIRST_RECHARGE: 1413,  // mission >= 30203 (3-3)
  ELVES: 1514                 // mission >= 30203 (3-3)
});

export function missionClearedAtLeast(currentMissionId, targetMissionId, sectionOrderIndex) {
  const curIdx = sectionOrderIndex?.get?.(Number(currentMissionId));
  const reqIdx = sectionOrderIndex?.get?.(Number(targetMissionId));
  return curIdx != null && reqIdx != null && curIdx >= reqIdx;
}

export function evaluateBotGates({
  openFeatures = new Set(),
  level = 1,
  missionId = 0,
  sectionOrderIndex = new Map(),
  normalDrawCount = 0,
  serverDay = 1
} = {}) {
  const lv = Math.max(1, Number(level) || 1);
  const draws = Math.max(0, Number(normalDrawCount) || 0);
  const day = Math.max(1, Number(serverDay) || 1);
  const has = id => Boolean(openFeatures?.has?.(id));
  const cleared = tid => missionClearedAtLeast(missionId, tid, sectionOrderIndex);

  const cleared10202 = cleared(10202);
  const cleared20201 = cleared(20201);
  const cleared30202 = cleared(30202);
  const cleared30203 = cleared(30203);
  const cleared40210 = cleared(40210);
  const cleared70210 = cleared(70210);

  return Object.freeze({
    // Authoritative FunOpen check helper
    has,
    // Stage 1: Recruit unlocks after clearing 10202 (first real mainline battle).
    recruit: cleared10202,
    // Stage 2: Stamina meal/bread/buy after entering Chapter 2 (20201); sweep after 30202.
    staminaExtras: cleared20201,
    missionSweep: cleared30202,
    // Stage 3: 3-3 unlocks Shop 207, Friends, Captain Rank, First-Week Goal, Growth Road, Elves, LineFirstRecharge.
    shop207: has(BOT_FUN_OPEN.SHOP_207) || cleared30203,
    friends: has(BOT_FUN_OPEN.FRIEND) || cleared30203,
    captainRank: has(BOT_FUN_OPEN.CAPTAIN_RANK) || cleared30203,
    firstWeekGoal: has(BOT_FUN_OPEN.FIRST_WEEK_GOAL) || cleared30203,
    growthRoad: has(BOT_FUN_OPEN.GROWTH_ROAD) || cleared30203,
    lineFirstRecharge: has(BOT_FUN_OPEN.LINE_FIRST_RECHARGE) || cleared30203,
    elves: has(BOT_FUN_OPEN.ELVES) || cleared30203,
    // Mystery Shop unlocks after clearing 7-10 (FunOpen 1219).
    mysteryShop: has(BOT_FUN_OPEN.MYSTERY_SHOP) || cleared70210,
    // Wishlist unlocks at 30 / 100 adventure draws (FunOpen 1243 / 1228).
    eliteWish: has(BOT_FUN_OPEN.ELITE_WISH) || draws >= 30,
    normalWish: has(BOT_FUN_OPEN.NORMAL_WISH) || draws >= 100,
    // Stage 4: Peak Tower (Lv.15 + 3-3).
    peakTower: has(BOT_FUN_OPEN.PEAK_TOWER) || (lv >= 15 && cleared30203),
    // Stage 5: Daily tasks (Lv.18), Swap Arena (Lv.20), Equip Forge (Lv.24).
    dailyTasks: has(BOT_FUN_OPEN.DAILY_TASK) || lv >= 18,
    swapArena: has(BOT_FUN_OPEN.SWAP_ARENA) || lv >= 20,
    equipForge: has(BOT_FUN_OPEN.EQUIP_FORGE) || lv >= 24,
    // Stage 6: Guild strictly gated by FunOpen 1053 (Lv.27).
    guild: has(BOT_FUN_OPEN.GUILD) || lv >= 27,
    // Mid/late-game progression & PVE modes (conservative thresholds aligned with game progression)
    eliteMission: cleared40210 || lv >= 22,
    cabin: lv >= 22,
    intelli: lv >= 22,
    campHalo: lv >= 25,
    tactics: lv >= 26,
    heroLegend: lv >= 26,
    museum: lv >= 28,
    relic: lv >= 30,
    campTower: lv >= 30,
    soulTrial: lv >= 30,
    scarletTrial: lv >= 32,
    fameHall: has(BOT_FUN_OPEN.FAME_HALL) || (lv >= 32 && day >= 2),
    destiny: lv >= 35,
    leaderEquip: lv >= 35,
    arenaContest: has(BOT_FUN_OPEN.ARENA_CONTEST),
    tournament: has(BOT_FUN_OPEN.TOURNAMENT),
    hunterArena: has(BOT_FUN_OPEN.HUNTER_ARENA),
    martialClub: lv >= 30,
    towerDefense: lv >= 28,
    redCliff: lv >= 35
  });
}
