import { isRetiredHero } from '../config/retired-heroes.mjs';

export const RECRUIT_RULE_VERSION = 2;
export const NEW_HERO_EXCLUSIVE_GROUP = 'newHeroExclusive';
// MethodScript 306289200002 / 955132601241 thresholds for HeroTable.NormalDrawWishCell:
// - Cell 1 (955132601228): GetNormalDrawCount() >= 100
// - Cell 2 (306289200002): (OpenTime < 1738961999 && GetNormalDrawCount() >= 100) || GetNormalDrawCount() >= 300 || GetTotalAmount() >= 10000
// - Cell 3 (show_cond 306289200002, cond 955132601241): Cell 2 unlocked && GetTotalAmount() >= 50000
export const LEGACY_NORMAL_WISH_OPEN_TIME_CUTOFF = 1738961999;
export const NORMAL_WISH_SLOT2_DRAWS = 300;
export const NORMAL_WISH_SLOT2_RECHARGE_CENTS = 10000;
export const NORMAL_WISH_SLOT3_RECHARGE_CENTS = 50000;

// Client DrawTable.LibWeight rows retain their top-level quality weights:
// - lib=1 (LibWeight 101): R 4720, SR 5000, SSR 205 (sum 9925; 75 reserved for quality 60)
// - lib=2 (LibWeight 102): R 4600, SR 5000, SSR 400 (sum 10000)
// - lib=3 (LibWeight 103): R 4800, SR 5000, SSR 200 (sum 10000)
// - lib=10 (LibWeight 110): R 5600, SR 4000, SSR+UR 400 (350 + 50, sum 10000)
// Every referenced DrawTable.Group row is empty in the shipped data, so keep
// hero eligibility explicit and fail closed instead of falling back to all heroes.
export const RECRUIT_POOL_RULES = Object.freeze({
  1: Object.freeze({
    lib: 1,
    name: 'adventure',
    qualityWeights: Object.freeze([[30, 4720], [40, 5000], [50, 205], [60, 75]]),
    eligibleGetWays: Object.freeze([32, 33, 34]),
    excludedHeroGroups: Object.freeze([NEW_HERO_EXCLUSIVE_GROUP]),
    guaranteeSpecial: 1,
    guaranteeQualities: Object.freeze([50, 60]),
    qualityAvailability: Object.freeze({ 60: Object.freeze({ scope: 'total', minCompletedDraws: 100 }) }),
    unlock: null,
    wish: Object.freeze({
      // HeroDrawExchangeMgr.WishListIsOpen(1) -> FunOpen 1228 (MethodScript 955132601228):
      // GetNormalDrawCount() >= 100. HeroDrawNewBucketListForm._HandleNormalDrawWishCache
      // submits all three NormalDrawWishCell slots (1, 2, 3) via 642 into wish_hero_list.
      unlockScope: 'adventure',
      minCompletedDraws: 100,
      fields: Object.freeze(['wish_hero_list', 'extra_wish_list']),
      maxByQuality: Object.freeze([[50, 3]]),
      fieldMaxByQuality: Object.freeze({
        wish_hero_list: Object.freeze([[50, 3]]),
        extra_wish_list: Object.freeze([[50, 1]])
      }),
      candidateSlotTypes: Object.freeze([1]),
      dailyLimitPerSlot: 1,
      targetedPity: false
    })
  }),
  2: Object.freeze({
    lib: 2,
    name: 'elite',
    qualityWeights: Object.freeze([[30, 4600], [40, 5000], [50, 400], [60, 50]]),
    eligibleGetWays: Object.freeze([32, 33, 34]),
    excludedHeroGroups: Object.freeze([NEW_HERO_EXCLUSIVE_GROUP]),
    guaranteeSpecial: 2,
    guaranteeQualities: Object.freeze([50, 60]),
    qualityAvailability: Object.freeze({ 60: Object.freeze({ scope: 'total', minCompletedDraws: 100 }) }),
    unlock: Object.freeze({ scope: 'adventure', minCompletedDraws: 30, allowExistingPoolProgress: true }),
    wish: Object.freeze({
      // HeroDrawExchangeMgr.WishListIsOpen(2) -> FunOpen 1243 (MethodScript 955132601225):
      // GetNormalDrawCount() >= 30. DrawExchangeSlot 1 & 2 (slot_type=1, SSR) have no extra
      // condition; DrawExchangeSlot 3 (slot_type=2, UR quality 60) requires MethodScript
      // 419271000003: GetQualityDrawCount() >= 100.
      unlockScope: 'adventure',
      minCompletedDraws: 30,
      allowExistingPoolProgress: true,
      fields: Object.freeze(['wish_hero_list', 'extra_wish_list']),
      maxByQuality: Object.freeze([[50, 2], [60, 1]]),
      fieldMaxByQuality: Object.freeze({
        wish_hero_list: Object.freeze([[50, 2], [60, 1]]),
        extra_wish_list: Object.freeze([[50, 2], [60, 1]])
      }),
      qualityUnlock: Object.freeze({
        60: Object.freeze({ scope: 'elite', minCompletedDraws: 100 })
      }),
      candidateSlotTypes: Object.freeze([1, 2]),
      targetedPity: true
    })
  }),
  3: Object.freeze({
    lib: 3,
    name: 'friendship',
    qualityWeights: Object.freeze([[30, 4800], [40, 5000], [50, 200]]),
    eligibleGetWays: Object.freeze([32, 33, 34]),
    excludedHeroGroups: Object.freeze([NEW_HERO_EXCLUSIVE_GROUP]),
    guaranteeSpecial: 0,
    guaranteeQualities: Object.freeze([50]),
    qualityAvailability: Object.freeze({}),
    unlock: null,
    wish: null
  }),
  10: Object.freeze({
    lib: 10,
    name: 'new-hero-limit',
    qualityWeights: Object.freeze([[30, 5600], [40, 4000], [50, 350], [60, 50]]),
    eligibleGetWays: Object.freeze([32, 33, 34, 77, 91, 100, 502]),
    excludedHeroGroups: Object.freeze([]),
    guaranteeSpecial: 0,
    guaranteeQualities: Object.freeze([50, 60]),
    qualityAvailability: Object.freeze({ 60: Object.freeze({ scope: 'total', minCompletedDraws: 100 }) }),
    unlock: null,
    wish: null
  })
});

export const SUPPORTED_RECRUIT_LIBS = Object.freeze(Object.keys(RECRUIT_POOL_RULES).map(Number));

function drawCount(value) {
  const number = Number(value ?? 0);
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
}

function randomUnit(random) {
  const value = Number(random());
  return Number.isFinite(value) ? Math.max(0, Math.min(0.999999999999, value)) : 0;
}

export function completedDrawCounts(byLib) {
  let total = 0;
  let adventure = 0;
  let elite = 0;
  for (const [lib, info] of byLib) {
    const count = drawCount(info?.draw_count);
    total = Math.min(Number.MAX_SAFE_INTEGER, total + count);
    if (Number(lib) === 1) adventure = count;
    else if (Number(lib) === 2) elite = count;
  }
  return Object.freeze({ total, adventure, elite });
}

export function qualityAvailable(rule, quality, progress) {
  const ruleForQuality = rule.qualityAvailability?.[quality];
  if (!ruleForQuality) return true;
  return Number(progress?.[ruleForQuality.scope] ?? 0) >= Number(ruleForQuality.minCompletedDraws);
}

export function availableQualityWeights(rule, progress, { eligibleQualities = null } = {}) {
  const entries = rule.qualityWeights.filter(([quality]) => (
    qualityAvailable(rule, quality, progress)
    && (!eligibleQualities || eligibleQualities.has(quality))
  ));
  if (!entries.length) throw new Error('Recruitment pool has no quality available for the current progress');
  return entries;
}

export function isPoolUnlocked(rule, info, progress) {
  if (!rule.unlock) return true;
  if (Number(progress?.[rule.unlock.scope] ?? 0) >= Number(rule.unlock.minCompletedDraws)) return true;
  return Boolean(rule.unlock.allowExistingPoolProgress && drawCount(info?.draw_count) > 0);
}

export function isWishUnlocked(rule, progress, info = null) {
  if (!rule.wish) return false;
  if (Number(progress?.[rule.wish.unlockScope] ?? 0) >= Number(rule.wish.minCompletedDraws)) return true;
  if (!rule.wish.allowExistingPoolProgress) return false;
  if (info && drawCount(info?.draw_count) > 0) return true;
  return rule.lib === 2 && Number(progress?.elite ?? 0) > 0;
}

export function isWishQualityUnlocked(rule, quality, progress) {
  const gate = rule.wish?.qualityUnlock?.[quality];
  if (!gate) return true;
  return Number(progress?.[gate.scope] ?? 0) >= Number(gate.minCompletedDraws);
}

export function unlockedNormalWishCells(progress, { totalRechargeCents = 0, serverOpenTime = 0 } = {}) {
  const adventure = Number(progress?.adventure ?? 0);
  const recharge = Number(totalRechargeCents ?? 0);
  const openTime = Number(serverOpenTime ?? 0);
  const cell1 = adventure >= 100;
  const legacyServer = openTime > 0 && openTime < LEGACY_NORMAL_WISH_OPEN_TIME_CUTOFF;
  const cell2 = (legacyServer && adventure >= 100)
    || adventure >= NORMAL_WISH_SLOT2_DRAWS
    || recharge >= NORMAL_WISH_SLOT2_RECHARGE_CENTS;
  const cell3 = cell2 && recharge >= NORMAL_WISH_SLOT3_RECHARGE_CENTS;
  return Object.freeze({
    1: cell1,
    2: cell2,
    3: cell3,
    count: (cell1 ? 1 : 0) + (cell2 ? 1 : 0) + (cell3 ? 1 : 0)
  });
}

export function pickWeighted(entries, random, weightOf = entry => entry[1]) {
  const total = entries.reduce((sum, entry) => sum + Number(weightOf(entry) ?? 0), 0);
  if (!(total > 0)) throw new Error('Recruitment weights are invalid');
  let point = randomUnit(random) * total;
  for (const entry of entries) {
    point -= Number(weightOf(entry) ?? 0);
    if (point < 0) return entry;
  }
  return entries.at(-1);
}

export function pickQuality(rule, progress, guaranteed, random, options = {}) {
  let entries = availableQualityWeights(rule, progress, options);
  if (guaranteed) {
    const allowed = new Set(rule.guaranteeQualities);
    entries = entries.filter(([quality]) => allowed.has(quality));
  }
  if (!entries.length) throw new Error('Recruitment guarantee has no eligible quality');
  return pickWeighted(entries, random)[0];
}

export function buildRecruitPoolCatalog(heroTables, {
  rules = RECRUIT_POOL_RULES,
  excludedHeroGroups = new Map()
} = {}) {
  const catalog = new Map();
  for (const [rawLib, rule] of Object.entries(rules)) {
    const lib = Number(rawLib);
    if (!Number.isSafeInteger(lib) || rule.lib !== lib) throw new Error('Recruitment pool library is invalid');
    const seenQualities = new Set();
    for (const [quality, weight] of rule.qualityWeights) {
      if (!Number.isSafeInteger(quality) || !(Number(weight) > 0) || seenQualities.has(quality)) {
        throw new Error(`Recruitment pool ${lib} has invalid quality weights`);
      }
      seenQualities.add(quality);
    }
    if (!seenQualities.has(50)) throw new Error(`Recruitment pool ${lib} cannot provide its guarantee quality`);
    if (rule.guaranteeQualities.some(quality => !seenQualities.has(quality))) {
      throw new Error(`Recruitment pool ${lib} has a guarantee outside its quality weights`);
    }

    const acceptedGetWays = new Set(rule.eligibleGetWays ?? []);
    const excludedHeroes = new Set();
    for (const groupName of rule.excludedHeroGroups ?? []) {
      const group = excludedHeroGroups.get(groupName);
      if (!(group instanceof Set) || group.size === 0) {
        throw new Error(`Recruitment exclusion group is missing or empty: ${groupName}`);
      }
      for (const rawTid of group) excludedHeroes.add(Number(rawTid));
    }
    const byQuality = new Map(rule.qualityWeights.map(([quality]) => [quality, []]));
    for (const [rawTid, hero] of [...heroTables.Hero.entries()].sort(([a], [b]) => Number(a) - Number(b))) {
      const tid = Number(rawTid);
      const quality = Number(hero.quality);
      if (!byQuality.has(quality) || !(Number(hero.chip) > 0)) continue;
      if (acceptedGetWays.size && !acceptedGetWays.has(Number(hero.get_way))) continue;
      if (isRetiredHero(tid) || excludedHeroes.has(tid)) continue;
      byQuality.get(quality).push({ tid, chip: Number(hero.chip), quality });
    }
    const heroes = [...byQuality.values()].flat();
    const wishRows = heroTables.DrawExchangeHero;
    const wishByTid = new Map();
    const wishQualities = new Set();
    if (rule.wish) {
      if (!(wishRows instanceof Map) || wishRows.size === 0) {
        throw new Error(`Recruitment wish candidate table is missing for library ${lib}`);
      }
      const acceptedSlotTypes = new Set(rule.wish.candidateSlotTypes ?? []);
      if (acceptedSlotTypes.size === 0) {
        throw new Error(`Recruitment wish candidate slot types are missing for library ${lib}`);
      }
      const allowedQualities = new Set(rule.wish.maxByQuality.map(([quality]) => quality));
      for (const [rawTid, row] of [...wishRows.entries()].sort(([a], [b]) => Number(a) - Number(b))) {
        if (!acceptedSlotTypes.has(Number(row?.slot_type))) continue;
        const tid = Number(rawTid);
        const hero = heroTables.Hero.get(tid);
        const quality = Number(hero?.quality);
        if (!hero || isRetiredHero(tid) || !allowedQualities.has(quality) || !(Number(hero.chip) > 0)) continue;
        wishByTid.set(tid, { tid, chip: Number(hero.chip), quality });
        wishQualities.add(quality);
      }
      for (const quality of allowedQualities) {
        if (![...wishByTid.values()].some(hero => hero.quality === quality)) {
          throw new Error(`Recruitment wish candidates have no quality-${quality} hero for library ${lib}`);
        }
      }
    }
    const qualityWeights = rule.qualityWeights.filter(([quality]) => (
      byQuality.get(quality).length > 0 || wishQualities.has(quality)
    ));
    if (!qualityWeights.some(([quality]) => quality === 50)) {
      throw new Error(`Recruitment pool ${lib} has no quality-50 heroes`);
    }
    const effectiveRule = Object.freeze({
      ...rule,
      qualityWeights: Object.freeze(qualityWeights)
    });
    catalog.set(lib, {
      rule: effectiveRule,
      byQuality,
      heroes,
      byTid: new Map(heroes.map(hero => [hero.tid, hero])),
      wishHeroes: [...wishByTid.values()],
      wishByTid,
      excludedHeroTids: Object.freeze([...excludedHeroes])
    });
  }
  return catalog;
}

export function choosePoolHero(pool, quality, random, candidates = null) {
  const entries = candidates?.length ? candidates : pool.byQuality.get(quality);
  if (!entries?.length) throw new Error(`Recruitment quality pool ${quality} is empty`);
  return pickWeighted(entries, random, entry => entry.weight ?? 1);
}
