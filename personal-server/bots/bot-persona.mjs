import { BOT_GENRE_ROUTES, BOT_SPENDING_ROUTES } from './bot-config.mjs';
import { isRetiredHero } from '../config/retired-heroes.mjs';

// Activity archetypes giving each bot natural human rhythm & session variance.
export const BOT_ACTIVITY_ARCHETYPES = Object.freeze([
  Object.freeze({
    id: 'hardcore',
    label: '爆肝开荒型',
    intervalScale: 0.65,
    maxMissionSteps: 40,
    maxTowerSteps: 18,
    skipStaminaBuyChance: 0.0,
    skipArenaChance: 0.0
  }),
  Object.freeze({
    id: 'regular',
    label: '规律上班族',
    intervalScale: 1.0,
    maxMissionSteps: 30,
    maxTowerSteps: 14,
    skipStaminaBuyChance: 0.0,
    skipArenaChance: 0.0
  }),
  Object.freeze({
    id: 'casual',
    label: '佛系摸鱼型',
    intervalScale: 1.45,
    maxMissionSteps: 24,
    maxTowerSteps: 10,
    skipStaminaBuyChance: 0.0,
    skipArenaChance: 0.0
  })
]);

function stableHash(input) {
  let h = 2166136261;
  const s = String(input ?? 'bot-001');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Deterministically derive a bot's 4D persona (tier x activity x spending x genre).
export function resolveBotPersona(botId, tier = 'f2p') {
  const hash = stableHash(botId);
  const genre = BOT_GENRE_ROUTES[hash % BOT_GENRE_ROUTES.length];
  const spending = tier === 'whale'
    ? BOT_SPENDING_ROUTES[2] // recruit_rusher
    : BOT_SPENDING_ROUTES[(hash >>> 4) % BOT_SPENDING_ROUTES.length];

  let activity;
  if (tier === 'whale') {
    activity = BOT_ACTIVITY_ARCHETYPES[0]; // hardcore
  } else {
    const roll = (hash >>> 8) % 100;
    if (roll < 25) activity = BOT_ACTIVITY_ARCHETYPES[0]; // hardcore (25%)
    else if (roll < 75) activity = BOT_ACTIVITY_ARCHETYPES[1]; // regular (50%)
    else activity = BOT_ACTIVITY_ARCHETYPES[2]; // casual (25%)
  }

  return Object.freeze({ tier, activity, spending, genre });
}

// Compute purchase weight for a recharge product based on official product type,
// price, remaining budget, and the bot's spending route.
export function scoreProductWeight(
  product,
  { remainingCents, tier, spendingRouteId = 'balanced', isTopWhale = false, rand = Math.random } = {}
) {
  const type = Number(product?.type ?? 0);
  const priceCents = Number(product?.price_cents ?? 0);
  if (priceCents <= 0 || priceCents > remainingCents || type === 7) return 0;

  let base = 180;
  if ((type === 55 || type === 83) && priceCents <= 600) {
    base = 1500; // ¥6 首充必买（永远高于日常/礼包权重）
  } else if (type === 80 && priceCents <= 600) {
    base = 1300; // 6元线性首充首档
  } else if (type === 46) {
    base = 760; // 每日特惠（含 46003 ¥9 一键购）
  } else if (type === 47 || type === 29) {
    base = 660; // 月卡 / 永久卡
  } else if ([60, 86, 91, 92, 93].includes(type)) {
    base = 600; // 战令 / 通行证
  } else if (type === 80) {
    base = 240; // 首充后续高价档位，按经济能力酌情购买
  } else if ([54, 85, 88, 90, 2, 35].includes(type)) {
    base = 380; // 限时升星 / 活动礼包 / 常规礼包
  } else if (type === 1) {
    base = 300; // 标准钻石直充
  }

  if (spendingRouteId === 'value_card') {
    if ([46, 47, 29, 60, 86, 91, 92, 93].includes(type)) base *= 1.4;
    else if (type === 1) base *= 0.7;
  } else if (spendingRouteId === 'pack_collector') {
    if ([54, 85, 88, 90, 2, 35, 80].includes(type)) base *= 1.4;
  } else if (spendingRouteId === 'recruit_rusher') {
    if (type === 1 || type === 46) base *= 1.45;
  }

  // Prevent non-top-whale bots from blowing >60% of their remaining daily budget on one expensive pack.
  if (!isTopWhale && priceCents > 600 && remainingCents > 0) {
    const ratio = priceCents / remainingCents;
    if (ratio > 0.6) base *= 0.45;
    else if (ratio > 0.4 && type === 80) base *= 0.6;
  }

  const jitter = 0.85 + rand() * 0.3;
  return base * jitter;
}

// Choose weighted candidate products within `remainingCents`.
export function selectCandidateProducts(
  catalog,
  remainingCents,
  tier,
  maxCandidates = 24,
  { spendingRouteId = 'balanced', isTopWhale = false, rand = Math.random } = {}
) {
  if (!Array.isArray(catalog) || remainingCents <= 0) return [];
  const scored = [];
  for (const product of catalog) {
    const weight = scoreProductWeight(product, { remainingCents, tier, spendingRouteId, isTopWhale, rand });
    if (weight > 0) scored.push({ product, weight });
  }
  scored.sort((a, b) => b.weight - a.weight || Number(a.product.price_cents) - Number(b.product.price_cents));
  return scored.slice(0, maxCandidates).map(entry => entry.product);
}

// Final-combat-power-first hero scoring with faction/genre synergy bonus.
export function heroScore(hero, heroTable, genre = null) {
  const tid = Number(hero.tid);
  const cfg = heroTable?.get?.(tid);
  const quality = Number(cfg?.quality ?? 20);
  const camp = Number(cfg?.camp ?? 0);
  const star = Number(hero.star ?? 0);
  const starProgress = Number(hero.star_progress ?? 0);
  const lv = Number(hero.lv ?? hero.level ?? 1);
  let score = quality * 10000 + star * 2500 + starProgress * 350 + lv * 10;
  if (genre) {
    if (Array.isArray(genre.coreHeroes) && genre.coreHeroes.includes(tid)) score += 4500;
    else if (genre.camp && camp === genre.camp) score += 2200;
    else if (camp === 9) score += 2000;
  }
  return score;
}

function heroFrontlinePriority(hero, heroTable) {
  const cfg = heroTable?.get?.(Number(hero?.tid));
  if (!cfg) return 2;
  // profession: 1=defender/tank, 2=warrior/frontline, 3=assassin/dps, 4=support/mage
  // hero_position: 1=front, 2=mid/back
  const pos = Number(cfg.hero_position ?? 0);
  const prof = Number(cfg.profession ?? 0);
  if (pos === 1 || prof === 1) return 0;
  if (prof === 2) return 1;
  return 2;
}

export function buildActiveLineup(snapshot, heroTable, genre = null) {
  const topSix = [...(snapshot?.heroes ?? [])]
    .filter(h => h?.uid && !isRetiredHero(h.tid))
    .sort((a, b) => heroScore(b, heroTable, genre) - heroScore(a, heroTable, genre))
    .slice(0, 6);
  // Arrange front-row tanks/warriors in loc 1..3 and back-row DPS/supports in loc 4..6.
  const rankedHeroes = [...topSix].sort((a, b) => {
    const posDiff = heroFrontlinePriority(a, heroTable) - heroFrontlinePriority(b, heroTable);
    if (posDiff !== 0) return posDiff;
    return heroScore(b, heroTable, genre) - heroScore(a, heroTable, genre);
  });
  const activeLoc = rankedHeroes.map((h, idx) => ({
    hero_id: String(h.uid),
    loc: idx + 1
  }));
  return { rankedHeroes, activeLoc };
}

// Build best 6-hero lineup restricted to a single camp (1..4) for Camp Tower (936xx).
export function buildCampLineup(snapshot, heroTable, campId) {
  const camp = Number(campId);
  const eligible = [...(snapshot?.heroes ?? [])]
    .filter(h => {
      if (!h?.uid || isRetiredHero(h.tid)) return false;
      const cfg = heroTable?.get?.(Number(h.tid));
      const hCamp = Number(cfg?.camp ?? 0);
      return hCamp === camp || hCamp === 9;
    })
    .sort((a, b) => heroScore(b, heroTable, null) - heroScore(a, heroTable, null))
    .slice(0, 6);
  const rankedHeroes = [...eligible].sort((a, b) => {
    const posDiff = heroFrontlinePriority(a, heroTable) - heroFrontlinePriority(b, heroTable);
    if (posDiff !== 0) return posDiff;
    return heroScore(b, heroTable, null) - heroScore(a, heroTable, null);
  });
  const activeLoc = rankedHeroes.map((h, idx) => ({
    hero_id: String(h.uid),
    loc: idx + 1
  }));
  return { rankedHeroes, activeLoc };
}

// Pick core SSR heroes for recruit wishlist (642) aligned with the bot's genre.
export function selectWishlistHeroes(genre, heroTable, maxCount = 2) {
  const result = [];
  const cores = Array.isArray(genre?.coreHeroes) ? genre.coreHeroes : [];
  for (const tid of cores) {
    const cfg = heroTable?.get?.(Number(tid));
    if (cfg && Number(cfg.quality) === 50) {
      result.push(Number(tid));
      if (result.length >= maxCount) break;
    }
  }
  return result;
}

// Schedule next session respecting persona activity rhythm & UTC+8 active hours.
export function schedulePersonaSessionAt(bot, config, nowSec, persona, rand = Math.random) {
  const scale = Number(persona?.activity?.intervalScale ?? 1.0);
  const minInt = Math.max(60, Math.round(config.pacing.minSessionIntervalSec * scale));
  const maxInt = Math.max(minInt, Math.round(config.pacing.maxSessionIntervalSec * scale));
  const delta = minInt + Math.floor(rand() * Math.max(1, maxInt - minInt));
  let candidate = nowSec + delta;

  const activeHours = Array.isArray(bot.active_hours) && bot.active_hours.length
    ? bot.active_hours
    : [8, 12, 19, 20, 21, 22];

  for (let step = 0; step < 12; step++) {
    const utc8Hour = Math.floor(((candidate + 8 * 3600) % 86400) / 3600);
    if (activeHours.includes(utc8Hour)) break;
    candidate += 3600;
  }
  return candidate;
}
