// Phase 4C: Bag conversion (boxes & chips), Shop 207, Mystery Shop, Multi-Shop & ActShop engine.

const DIAMOND_TID = '101500';
const BREAD_TID = '122702';
const ADVENTURE_TICKET_SHOP_ID = 207;
const BREAD_SHOP_CELL_INDEX = 0;
const BREAD_SHOP_ITEM_ID = '2070101001';
const BREAD_SHOP_DAILY_LIMIT = 9;
const BREAD_SHOP_PRICES = Object.freeze([0, 30, 30, 50, 80, 100, 100, 100, 100]);

// Open non-optional boxes (159) and compose hero chips (158) so newly earned
// rewards immediately materialize into usable heroes and resources.
export async function openBoxesAndComposeChips(ctx) {
  const { client, tables, snapshot } = ctx;
  await ctx.fetchHints();
  let changed = false;

  const boxBatch = [];
  for (const [tid, cfg] of tables.usableBoxTids ?? []) {
    const owned = Number(snapshot.resources.get(tid) ?? 0n);
    const usable = Math.floor(owned / cfg.batchUseNum) * cfg.batchUseNum;
    if (usable > 0) boxBatch.push({ tid: cfg.tid, num: Math.min(usable, 200) });
  }
  if (boxBatch.length > 0) {
    const res = await client.pbRpc(159, 'pb_one_key_use', { use: boxBatch.slice(0, 20) });
    if (!res.err) {
      changed = true;
      ctx.recordCoverage('shops', 'open_boxes_159');
    }
  }

  const chipBatch = [];
  const ownedHeroes = new Set(snapshot.heroes.map(hero => Number(hero.tid)));
  for (const [tid, cfg] of tables.heroChipTids ?? []) {
    if (ownedHeroes.has(cfg.heroTid)) continue;
    const owned = Number(snapshot.resources.get(tid) ?? 0n);
    const count = Math.floor(owned / cfg.needNum);
    if (count > 0) chipBatch.push({ tid: cfg.tid, num: 1 });
  }
  if (chipBatch.length > 0) {
    const res = await client.pbRpc(158, 'pb_one_key_compose', { one_key_compose: chipBatch.slice(0, 20) });
    if (!res.err) {
      changed = true;
      ctx.recordCoverage('shops', 'compose_chips_158');
    }
  }

  if (changed) {
    await ctx.refreshSnapshot();
    await ctx.fetchHints();
  }
  return changed;
}

// Shop 207 daily bread (1st free, up to 9/day within diamond reserve).
export async function buyShop207Bread(ctx) {
  if (!ctx.gates().shop207 || ctx.isDoneToday('shop207_bread_full')) return false;
  await ctx.fetchHints();
  let diamonds = ctx.resourceAmount(DIAMOND_TID);
  let bought = 0;
  const diamondReserve = 200;
  for (let i = 0; i < BREAD_SHOP_DAILY_LIMIT; i++) {
    const price = BREAD_SHOP_PRICES[Math.min(i, BREAD_SHOP_PRICES.length - 1)];
    if (price > 0 && diamonds < price + diamondReserve) break;
    const res = await ctx.client.pbRpc(1201, 'pb_req_buy_shop_item', {
      shop_id: ADVENTURE_TICKET_SHOP_ID,
      cell_index: BREAD_SHOP_CELL_INDEX,
      shop_item_id: BREAD_SHOP_ITEM_ID,
      count: 1
    });
    if (res.err) {
      if (i > 0) ctx.markDoneToday('shop207_bread_full');
      break;
    }
    bought++;
    diamonds = Math.max(0, diamonds - price);
  }
  if (bought > 0) {
    await ctx.fetchHints();
    ctx.recordCoverage('shops', 'shop207_bread');
  }
  return bought > 0;
}

// Mystery Shop (FunOpen 1219: 7-10) auto-refresh (91501) + buy bread & genre core shards (91503).
export async function buyMysteryShopItems(ctx) {
  const { client, tables, snapshot, persona } = ctx;
  if (!ctx.gates().mysteryShop) return false;
  const refRes = await client.etfRpc(91501, []);
  if (refRes.err || !refRes.bytes.length) return false;
  let shopData;
  try { shopData = client.codec.unpack('pb_mystery_shop_login', refRes.bytes); } catch { return false; }
  const items = shopData?.discount_items ?? [];
  if (!items.length) return false;
  await ctx.fetchHints();
  let diamonds = ctx.resourceAmount(DIAMOND_TID);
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
      ctx.recordCoverage('shops', 'mystery_shop_91503');
      await ctx.fetchHints();
      diamonds = ctx.resourceAmount(DIAMOND_TID);
    }
  }
  return bought > 0;
}

// Activity Shop level rewards (104803) for any active ActShop in ActFrame.
export async function claimActShopRewards(ctx) {
  const { client, snapshot } = ctx;
  let didWork = false;
  const actShopIds = [...new Set([
    ...(snapshot?.actFrameIds ?? []),
    ...(ctx.hints?.activeActivities ?? []).map(a => Number(a.actId ?? 0))
  ])].filter(id => id > 0);
  if (!actShopIds.length) return false;

  // Query 104801 for any open act-shop and claim level rewards 104803 if available.
  const infoRes = await client.etfRpc(104801, []);
  if (!infoRes.err) {
    const rw = await client.etfRpc(104803, []);
    if (!rw.err) {
      didWork = true;
      ctx.recordCoverage('shops', 'act_shop_104803');
    }
  }
  return didWork;
}
