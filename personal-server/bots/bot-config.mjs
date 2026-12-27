// Configuration defaults, persona tiers, and natural nickname pools for
// simulated players (bots). All parameters can be overridden from the Admin UI
// and persisted in bots.local-only.sqlite.

export const DEFAULT_BOT_CONFIG = Object.freeze({
  enabled: false,
  botCount: 28,
  whaleBudgetMinYuan: 3000,
  whaleBudgetMaxYuan: 8000,
  topWhaleDailyYuan: 10000,
  tiers: Object.freeze({
    f2p: Object.freeze({ label: '零氪/微氪', ratio: 0.45, minYuan: 0, maxYuan: 30 }),
    monthly: Object.freeze({ label: '月卡/战令党', ratio: 0.30, minYuan: 100, maxYuan: 300 }),
    dolphin: Object.freeze({ label: '中氪活跃党', ratio: 0.18, minYuan: 500, maxYuan: 2000 }),
    whale: Object.freeze({ label: '头部大佬', ratio: 0.07, minYuan: 3000, maxYuan: 8000 })
  }),
  social: Object.freeze({
    autoJoinRealPlayerGuilds: true,
    autoAcceptFriendRequests: true,
    autoExchangeFriendship: true,
    allowBotCreateGuilds: true,
    maxBotGuilds: 3
  }),
  pacing: Object.freeze({
    tickIntervalMs: 30000,
    staggerJoinHours: 12,
    minSessionIntervalSec: 1800,
    maxSessionIntervalSec: 10800,
    // Cumulative-budget daily release weights for opening week (days 1..7).
    dailyBudgetWeights: Object.freeze([0.22, 0.18, 0.15, 0.13, 0.12, 0.10, 0.10])
  })
});

export const BOT_NICKNAME_POOL = Object.freeze([
  '星落长空', '霜月微澜', '墨染青衫', '浮生若梦', '夜阑听雪',
  '璃月清风', '苍穹之翼', '南风知意', '汐颜未央', '凛冬将至',
  '白露未晞', '北辰星河', '云深不知处', '千寻明月', '鹤归孤山',
  '绯樱散华', '青灯古佛', '折戟沉沙', '醉卧沙场', '挽歌轻吟',
  '流萤夏夜', '孤城落日', '踏雪寻梅', '锦瑟华年', '霜华满天',
  '微光倾城', '暮色四合', '风起青萍', '烟雨江南', '疏影横斜',
  '揽月摘星', '剑指苍穹', '紫电青霜', '长安夜雨', '落花有意',
  '浅夏微凉', '初见倾心', '执剑天涯', '素手调弦', '清欢渡口',
  '星海漫游', '极光之境', '暗夜行者', '晨曦微露', '绯红之刃',
  '岚风轻扬', '雪落无声', '赤焰焚天', '幽冥魅影', '凌波微步',
  '天涯明月', '沧海一声笑', '听风看雨', '一叶知秋', '岁寒三友',
  '浮光掠影', '碧海潮生', '青云直上', '长风破浪', '星辰大海'
]);

export const BOT_GUILD_NAMES = Object.freeze([
  '星辰殿', '苍穹骑士团', '绯月之约', '圣契联盟', '破晓黎明',
  '夜阑听雪阁', '云巅之上', '永恒誓约'
]);

// Playable hero genre / camp routes (from HeroTable.TeamGenre & Hero.camp 1..4/9)
// so different bots pursue distinct compositions while maximizing final combat power.
export const BOT_GENRE_ROUTES = Object.freeze([
  Object.freeze({ id: 'burn', label: '燃烧元素流', camp: 3, coreHeroes: Object.freeze([3030701, 3030601, 3030501, 3030401, 3030301, 3040101, 3040201]) }),
  Object.freeze({ id: 'ancient', label: '古域流', camp: 2, coreHeroes: Object.freeze([2030201, 2030301, 2030401, 2030501, 2030101, 2040101, 2040201]) }),
  Object.freeze({ id: 'sanctuary', label: '圣堂流', camp: 4, coreHeroes: Object.freeze([4030101, 4030201, 4030301, 4030401, 4030501, 4040101, 4040201]) }),
  Object.freeze({ id: 'polar_night', label: '极夜流', camp: 1, coreHeroes: Object.freeze([1030101, 1030501, 1030401, 1030201, 1030301, 1040101, 1040201]) }),
  Object.freeze({ id: 'power_meta', label: '极限战力混搭流', camp: 9, coreHeroes: Object.freeze([5040101, 5040201, 5040301, 5040401, 5040501, 5040601, 5040701]) })
]);

// Spending personality routes that shape pack/card/top-up weights so bots of the
// same tier naturally diverge in purchases and combat power.
export const BOT_SPENDING_ROUTES = Object.freeze([
  Object.freeze({ id: 'value_card', label: '性价比月卡战令党' }),
  Object.freeze({ id: 'pack_collector', label: '礼包活动党' }),
  Object.freeze({ id: 'recruit_rusher', label: '抽卡冲榜党' }),
  Object.freeze({ id: 'balanced', label: '均衡发展党' })
]);

function stableBotHash(botId) {
  let h = 2166136261;
  const s = String(botId ?? 'bot-001');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function resolveBotBuildRoute(botId, tier = 'f2p') {
  const hash = stableBotHash(botId);
  const genre = BOT_GENRE_ROUTES[hash % BOT_GENRE_ROUTES.length];
  const spending = tier === 'whale'
    ? BOT_SPENDING_ROUTES[2] // recruit_rusher / full sweep
    : BOT_SPENDING_ROUTES[(hash >>> 4) % BOT_SPENDING_ROUTES.length];
  return { genre, spending };
}

// Deterministic PRNG (Mulberry32) so roster generation is reproducible per seed.
export function createSeededRandom(seed) {
  let state = (Number(seed) >>> 0) || 1;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function clampInt(value, min, max, fallback) {
  return Math.round(clampNumber(value, min, max, fallback));
}

export function normalizeBotConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const whaleMin = clampInt(src.whaleBudgetMinYuan ?? src.tiers?.whale?.minYuan, 0, 1000000, DEFAULT_BOT_CONFIG.whaleBudgetMinYuan);
  const whaleMax = clampInt(src.whaleBudgetMaxYuan ?? src.tiers?.whale?.maxYuan, whaleMin, 1000000, Math.max(whaleMin, DEFAULT_BOT_CONFIG.whaleBudgetMaxYuan));
  const topWhaleDailyYuan = clampInt(src.topWhaleDailyYuan, 0, 1000000, DEFAULT_BOT_CONFIG.topWhaleDailyYuan);

  const tierDef = (key, defaults, overrideMin, overrideMax) => {
    const incoming = src.tiers?.[key] ?? {};
    const minYuan = clampInt(overrideMin ?? incoming.minYuan, 0, 1000000, defaults.minYuan);
    const maxYuan = clampInt(overrideMax ?? incoming.maxYuan, minYuan, 1000000, Math.max(minYuan, defaults.maxYuan));
    const ratio = clampNumber(incoming.ratio, 0, 1, defaults.ratio);
    return { label: defaults.label, ratio, minYuan, maxYuan };
  };

  const tiers = {
    f2p: tierDef('f2p', DEFAULT_BOT_CONFIG.tiers.f2p),
    monthly: tierDef('monthly', DEFAULT_BOT_CONFIG.tiers.monthly),
    dolphin: tierDef('dolphin', DEFAULT_BOT_CONFIG.tiers.dolphin),
    whale: tierDef('whale', DEFAULT_BOT_CONFIG.tiers.whale, whaleMin, whaleMax)
  };

  const ratioSum = tiers.f2p.ratio + tiers.monthly.ratio + tiers.dolphin.ratio + tiers.whale.ratio;
  if (ratioSum <= 0) {
    tiers.f2p.ratio = DEFAULT_BOT_CONFIG.tiers.f2p.ratio;
    tiers.monthly.ratio = DEFAULT_BOT_CONFIG.tiers.monthly.ratio;
    tiers.dolphin.ratio = DEFAULT_BOT_CONFIG.tiers.dolphin.ratio;
    tiers.whale.ratio = DEFAULT_BOT_CONFIG.tiers.whale.ratio;
  }

  const incomingSocial = src.social ?? {};
  const incomingPacing = src.pacing ?? {};
  const minSessionIntervalSec = clampInt(incomingPacing.minSessionIntervalSec, 30, 86400, DEFAULT_BOT_CONFIG.pacing.minSessionIntervalSec);
  const maxSessionIntervalSec = clampInt(incomingPacing.maxSessionIntervalSec, minSessionIntervalSec, 86400, Math.max(minSessionIntervalSec, DEFAULT_BOT_CONFIG.pacing.maxSessionIntervalSec));

  const rawWeights = Array.isArray(incomingPacing.dailyBudgetWeights) && incomingPacing.dailyBudgetWeights.length
    ? incomingPacing.dailyBudgetWeights.map(w => clampNumber(w, 0, 1, 0.1)).filter(w => w > 0)
    : [...DEFAULT_BOT_CONFIG.pacing.dailyBudgetWeights];
  const weightSum = rawWeights.reduce((acc, v) => acc + v, 0) || 1;
  const dailyBudgetWeights = rawWeights.map(w => Number((w / weightSum).toFixed(4)));

  return {
    enabled: Boolean(src.enabled),
    botCount: clampInt(src.botCount, 1, 100, DEFAULT_BOT_CONFIG.botCount),
    whaleBudgetMinYuan: whaleMin,
    whaleBudgetMaxYuan: whaleMax,
    topWhaleDailyYuan,
    tiers,
    social: {
      autoJoinRealPlayerGuilds: incomingSocial.autoJoinRealPlayerGuilds !== false,
      autoAcceptFriendRequests: incomingSocial.autoAcceptFriendRequests !== false,
      autoExchangeFriendship: incomingSocial.autoExchangeFriendship !== false,
      allowBotCreateGuilds: incomingSocial.allowBotCreateGuilds !== false,
      maxBotGuilds: clampInt(incomingSocial.maxBotGuilds, 0, 20, DEFAULT_BOT_CONFIG.social.maxBotGuilds)
    },
    pacing: {
      tickIntervalMs: clampInt(incomingPacing.tickIntervalMs, 2000, 600000, DEFAULT_BOT_CONFIG.pacing.tickIntervalMs),
      staggerJoinHours: clampNumber(incomingPacing.staggerJoinHours, 0, 72, DEFAULT_BOT_CONFIG.pacing.staggerJoinHours),
      minSessionIntervalSec,
      maxSessionIntervalSec,
      dailyBudgetWeights
    }
  };
}

// Compute allowed cumulative spend (in cents) by serverDay (1-based) so bots
// spend their fixed budget gradually across the opening week rather than all
// in the first minute. When `dailySupportCents > 0` (e.g. top whale daily
// support), cumulative allowance is at least `serverDay * dailySupportCents`.
export function allowedCumulativeBudgetCents(
  totalBudgetCents,
  serverDay,
  weights = DEFAULT_BOT_CONFIG.pacing.dailyBudgetWeights,
  { dailySupportCents = 0 } = {}
) {
  const total = Math.max(0, Math.floor(Number(totalBudgetCents) || 0));
  const day = Math.max(1, Math.floor(Number(serverDay) || 1));
  const dailySupport = Math.max(0, Math.floor(Number(dailySupportCents) || 0));
  const supportCap = dailySupport > 0 ? day * dailySupport : 0;
  if (total === 0) return supportCap;
  if (!Array.isArray(weights) || weights.length === 0 || day >= weights.length) return Math.max(total, supportCap);
  let share = 0;
  for (let i = 0; i < day; i++) share += Number(weights[i]) || 0;
  return Math.max(Math.min(total, Math.floor(total * Math.min(1, share))), supportCap);
}

// Pick realistic active hours (UTC+8 local hours) for a bot persona.
export function generateActiveHours(tier, rand) {
  // Most players are active morning/noon/evening; whales & dolphins have broader windows.
  const base = tier === 'whale'
    ? [8, 9, 10, 12, 13, 18, 19, 20, 21, 22, 23]
    : tier === 'dolphin'
      ? [8, 9, 12, 13, 19, 20, 21, 22, 23]
      : [8, 12, 19, 20, 21, 22];
  const hours = new Set(base);
  // Add 1–3 random extra hours for natural variety.
  const extras = 1 + Math.floor(rand() * 3);
  for (let i = 0; i < extras; i++) {
    const h = 7 + Math.floor(rand() * 17); // 07:00..23:00
    hours.add(h);
  }
  // 15% chance of being a night owl (00:00..01:00).
  if (rand() < 0.15) hours.add(0);
  return [...hours].sort((a, b) => a - b);
}

// Allocate tier counts cleanly so small botCounts (e.g. 25-30) always include
// at least 1 whale when whale ratio > 0 and botCount >= 5.
export function allocateTierCounts(botCount, tiers) {
  const keys = ['whale', 'dolphin', 'monthly', 'f2p'];
  const totalRatio = keys.reduce((sum, k) => sum + (Number(tiers[k]?.ratio) || 0), 0) || 1;
  const counts = {};
  let assigned = 0;
  for (const key of keys) {
    const raw = (botCount * (Number(tiers[key]?.ratio) || 0)) / totalRatio;
    counts[key] = Math.floor(raw);
    assigned += counts[key];
  }
  if (botCount >= 5 && (Number(tiers.whale?.ratio) || 0) > 0 && counts.whale === 0) {
    counts.whale = 1;
    assigned += 1;
  }
  // Distribute remaining slots starting from f2p -> monthly -> dolphin -> whale.
  const fillOrder = ['f2p', 'monthly', 'dolphin', 'whale'];
  let idx = 0;
  while (assigned < botCount) {
    counts[fillOrder[idx % fillOrder.length]] += 1;
    assigned += 1;
    idx += 1;
  }
  while (assigned > botCount) {
    for (const k of fillOrder) {
      if (assigned > botCount && counts[k] > 0) {
        counts[k] -= 1;
        assigned -= 1;
      }
    }
  }
  return counts;
}
