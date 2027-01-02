import { createGameCodec, encodeEtfBinaryList, encodeEtfIntegerTuple, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { setBit } from './bit-block.mjs';
import { figureStableBit } from './figure-utils.mjs';
import {
  MISSION_ENERGY_MODULE_ID,
  MISSION_ENERGY_SLOT,
  MISSION_ENERGY_TID,
  isMissionEnergyResource,
  missionEnergyBin
} from './energy.mjs';
import { GameError } from './hero-progression.mjs';
import { isRetiredHeroReward } from '../config/retired-heroes.mjs';
import { addRoleExp } from './role-level.mjs';
import { gameDayIndex } from './time.mjs';
import { emitModelEvent, emitRoleLevelUp } from './event-bus.mjs';
import { readArtifactTables } from '../config/artifact-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { artifactResourceRow } from './artifact-rules.mjs';
import { addActivityVitality } from './activity-vitality.mjs';

let heroTablesCache = null;
function heroTablesCached() {
  return (heroTablesCache ??= readHeroTables());
}
let gameTablesCache = null;
function gameTablesCached() {
  return (gameTablesCache ??= readGameTables());
}

const ITEM_GROUP_HANDLERS = new Map([
  // Module 6 containers are selected by the exact client resource type and
  // obj_class pair. A new resource family must add an explicit row here.
  ['2:ItemProp', 0], ['2:EquipMatProp', 0], ['2:HeroDiffItem', 0], ['2:ItemWarRuneChip', 0],
  ['2:ItemGuildRuneStone', 0], ['2:ArtifactChip', 0], ['2:ItemAutoProduce', 0], ['2:ItemBase', 0],
  ['2:PetEquip', 0], ['2:HeroBlazon', 0], ['2:MagicalJourneyDevelopCell', 0], ['2:EmojiItem', 0],
  ['2:FantasyEquipChip', 0], ['2:SpRelicItem', 0], ['2:FuCard', 0], ['2:ItemRoleSkin', 0],
  ['2:PetMutantItem', 0], ['2:ElvesMutantItem', 0], ['2:ItemChip', 0],
  ['4:HeroChip', 2],
  // MatchHeroChip targets are MatchHero resources but the chip itself is an
  // ordinary module 6 group 2 inventory item. Without this row, composing a
  // hero card consumes the chips and then fails when granting the match hero.
  ['4700:MatchHeroChip', 2],
  ['14:PetChip', 8],
  ['21:ElvesChip', 12],
  ['1000:ItemBase', 1], ['1000:ItemProp', 1],
  ['1200:ItemBox', 1], ['1200:ItemSuitBox', 1], ['1200:ItemTimeBox', 1],
  ['1900:ItemBase', 3],
  ['3300:ItemBase', 9],
  // BuySkin privilege items (1054000/1014000/1024000/1034000/1044000)
  // are ordinary ItemBase resources with res_type=4000 in ItemTypeTable.
  ['4000:ItemBase', 0],
  ['4200:ItemBase', 0],
  ['4800:ItemBase', 0],
  ['4100:ItemSpiritCourtyard', 19],
  // TreasureHuntTable HighAward rows use museum collection items. The museum
  // service consumes the same family, so rewards must land in an inventory
  // container instead of failing with an unknown-resource error.
  ['3000:MuseumCollectionItem', 0],
  // Countable box reward and item families across ItemTable.Item (IB1 audit).
  ['11:Embryo', 0], ['11:EmbryoChip', 0],
  ['15:PetEquip', 0],
  ['16:ItemWarRune', 0],
  ['17:TreasureChip', 0],
  ['23:ItemTimeBox', 1],
  ['1600:ItemBase', 0], ['2000:ItemBase', 0], ['2300:ItemBase', 0], ['2500:ItemBase', 0],
  ['2900:ItemBase', 0], ['3100:TreasureHuntItem', 0], ['3400:ItemLottery', 0],
  ['3500:ItemBase', 0], ['3600:ItemBase', 0], ['3700:ItemBase', 0],
  ['3800:ItemBase', 0], ['3900:ItemBase', 0], ['4500:ItemBase', 0],
  ['4300:SourcePoint', 0], ['4400:Furniture', 0]
]);

let schemaCodec;
const codecFor = options => options?.codec ?? (schemaCodec ??= createGameCodec());
const INT32_MAX = 2147483647n;
const UINT32_MAX = 4294967295n;
const INT64_MAX = 9223372036854775807n;

// protobufjs coerces out-of-range integers instead of rejecting them. Check
// the accumulated value before touching a protocol-backed quantity (fix N1).
function checkedQuantity(current, amount, maximum = INT64_MAX) {
  const next = BigInt(current ?? 0) + BigInt(amount);
  if (next < 0n || next > maximum) throw new GameError(1, 'Resource quantity limit reached');
  return next;
}

function totalsOf(awards) {
  const totals = new Map();
  for (const [id, amount] of awards) {
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(amount) || amount <= 0) throw new GameError(5, 'Invalid resource amount');
    totals.set(String(id), (totals.get(String(id)) ?? 0n) + BigInt(amount));
  }
  return totals;
}

function typeOf(item, tables) {
  return item ? tables.Type?.get(Number(item.type)) : null;
}

function handlerFor(itemId, tables) {
  if (isRetiredHeroReward(itemId)) return null;
  const item = tables.Item?.get(itemId);
  if (String(itemId) === MISSION_ENERGY_TID) {
    return { key: 'mission-energy', kind: 'energy', moduleId: MISSION_ENERGY_MODULE_ID, index: MISSION_ENERGY_SLOT };
  }
  if (!item) {
    return tables.Hero?.has(itemId)
      ? { key: 'hero:raw', kind: 'hero' }
      : null;
  }
  const type = typeOf(item, tables);
  if (!type) return null;
  const resType = Number(type.res_type);
  const objClass = type.obj_class?.reference;
  if (!objClass) return null;
  const pair = `${resType}:${objClass}`;

  if (resType === 140000 && objClass === 'ItemBase') return { key: `${pair}:role-exp`, kind: 'roleExp' };
  if (resType === 1500) return { key: `${pair}:currency`, kind: 'currency' };
  if (resType === 1600 && objClass === 'ItemBase') return { key: `${pair}:currency`, kind: 'currency' };
  if (resType === 1800 && objClass === 'ItemBase') return { key: `${pair}:artifact-currency`, kind: 'artifactCurrency' };
  if (resType === 4600 && objClass === 'MatchHero') return { key: pair, kind: 'matchHero', group: 0 };

  const inventoryGroup = ITEM_GROUP_HANDLERS.get(pair);
  if (inventoryGroup !== undefined) return { key: `${pair}:item-container:${inventoryGroup}`, kind: 'item', group: inventoryGroup };

  if (resType === 8) {
    if (tables.FigureTitle?.has(itemId)) return { key: '8:figure-title', kind: 'figure', field: 'stable_title_info' };
    if (tables.FigureChatBubble?.has(itemId)) return { key: '8:figure-chat-bubble', kind: 'figure', field: 'stable_bubble_info' };
    if (tables.FigureHead?.has(itemId)) return { key: '8:figure-head', kind: 'figure', field: 'stable_head_info' };
    if (tables.FigureFrame?.has(itemId)) return { key: '8:figure-frame', kind: 'figure', field: 'stable_frame_info' };
    if (objClass === 'ItemFigure') {
      if (Number(type.tid) === 101) return { key: '8:figure-head', kind: 'figure', field: 'stable_head_info' };
      if (Number(type.tid) === 102) return { key: '8:figure-frame', kind: 'figure', field: 'stable_frame_info' };
    }
    return null;
  }

  if (resType === 9 && objClass === 'Relic') return { key: '9:Relic', kind: 'item', group: 0 };
  if (resType === 10 && objClass === 'Artifact') return { key: '10:Artifact', kind: 'artifact' };
  if (resType === 12 && objClass === 'Skin') return { key: '12:Skin', kind: 'skin' };
  if (resType === 13 && objClass === 'Pet') return { key: '13:Pet', kind: 'pet' };
  if (resType === 17 && objClass === 'Treasure') return { key: '17:Treasure', kind: 'treasure' };
  if (resType === 19 && objClass === 'FantasyEquip') return { key: '19:FantasyEquip', kind: 'fantasyEquip' };
  if (resType === 20 && objClass === 'Elves') return { key: '20:Elves', kind: 'elves' };
  if (resType === 22 && objClass === 'ElvesBead') return { key: '22:ElvesBead', kind: 'elvesBead' };
  if (resType === 3200 && objClass === 'HouseAssistantItem') return { key: '3200:HouseAssistantItem', kind: 'houseAssistant' };
  return null;
}

export function rewardHandlerFor(itemId, tables) {
  return handlerFor(Number(itemId), tables);
}

export function isGrantableResource(itemId, tables) {
  return Boolean(handlerFor(Number(itemId), tables));
}

export function partitionGrantableResources(awards, tables) {
  const totals = totalsOf(awards);
  const grantable = [], pending = [];
  for (const [rawId, total] of totals) {
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new GameError(1, 'Resource amount is too large');
    const tid = Number(rawId);
    const item = tables.Item?.get(tid);
    const handler = handlerFor(tid, tables);
    if (!item && !handler) throw new GameError(5, 'Unsupported reward resource');
    const count = Number(total);
    if (handler) grantable.push([tid, count]);
    else pending.push({
      tid,
      quantity: count,
      resType: item ? (Number(typeOf(item, tables)?.res_type) || null) : null,
      reason: 'reward_handler_not_implemented'
    });
  }
  return { grantable, pending };
}

export function releaseGrantablePendingRewards(model, db, tables, { sourcePrefix = null } = {}) {
  let query = "SELECT source_key,item_tid,quantity FROM pending_rewards WHERE role_id=? AND status='pending'";
  const parameters = [model.state.roleId];
  if (sourcePrefix) {
    query += ' AND source_key LIKE ?';
    parameters.push(sourcePrefix.endsWith('%') ? sourcePrefix : sourcePrefix + '%');
  }
  const pending = db.prepare(query + ' ORDER BY created_at,source_key,item_tid').all(...parameters);
  const releasable = pending.filter(reward => isGrantableResource(reward.item_tid, tables));
  if (!releasable.length) return { changes: [], released: [] };

  const res = grantResources(model, releasable.map(reward => [reward.item_tid, reward.quantity]), tables);
  const releasedAt = new Date().toISOString();
  const update = db.prepare(
    "UPDATE pending_rewards SET status='released',released_at=? WHERE role_id=? AND source_key=? AND item_tid=? AND status='pending'"
  );
  for (const reward of releasable) update.run(releasedAt, model.state.roleId, reward.source_key, reward.item_tid);
  return {
    changes: res.changes,
    released: releasable.map(reward => ({ sourceKey: reward.source_key, tid: reward.item_tid, quantity: reward.quantity }))
  };
}

function appendItemLocation(model, modules, group) {
  const module = modules.get(6);
  if (!module || !Array.isArray(module.value)) throw new GameError(5, 'Item inventory module is unavailable');
  while (module.value.length <= group) module.value.push({ value: [], improper: false });
  if (!Array.isArray(module.value[group]?.value)) module.value[group] = { value: [], improper: false };
  const entry = module.value[group].value.length;
  module.value[group].value.push(serializedBinary(Buffer.alloc(0)));
  return [6, group, entry];
}

function appendCurrencyLocation(model, modules, moduleId, group, codec) {
  const target = group === null ? modules.get(moduleId) : modules.get(moduleId)?.value?.[group];
  if (!target) throw new GameError(5, 'Currency module is unavailable');
  const data = rawBinary(target).length ? codec.unpack('pb_currency_data', rawBinary(target)) : { res_list: [] };
  data.res_list ??= [];
  const entry = data.res_list.length;
  data.res_list.push({ tid: 0, num: 0 });
  const packed = serializedBinary(codec.pack('pb_currency_data', data));
  if (group === null) modules.set(moduleId, packed);
  else modules.get(moduleId).value[group] = packed;
  return [moduleId, group, entry];
}

function readSerialized(modules, moduleId, index, schema, fallback, codec) {
  const module = modules.get(moduleId);
  const target = index === null ? module : module?.value?.[index];
  if (!target) throw new GameError(5, `Reward module ${moduleId} is unavailable`);
  const bytes = rawBinary(target);
  return bytes.length ? codec.unpack(schema, bytes) : structuredClone(fallback);
}

function writeSerialized(modules, moduleId, index, schema, value, codec) {
  const packed = serializedBinary(codec.pack(schema, value));
  if (index === null) modules.set(moduleId, packed);
  else {
    const module = modules.get(moduleId);
    if (!module || !Array.isArray(module.value)) throw new GameError(5, `Reward module ${moduleId} is unavailable`);
    while (module.value.length <= index) module.value.push(serializedBinary(Buffer.alloc(0)));
    module.value[index] = packed;
  }
}

function grantItem(model, modules, id, amount, handler) {
  let resource = model.resources.get(String(id));
  if (!resource) {
    resource = { tid: id, num: '0', location: appendItemLocation(model, modules, handler.group) };
    model.resources.set(String(id), resource);
  }
  const next = BigInt(resource.num) + BigInt(amount);
  if (next > 9223372036854775807n) throw new GameError(1, 'Resource limit reached');
  resource.num = next.toString();
  return resource.num;
}

function grantCurrency(model, modules, id, amount, moduleId, group, codec) {
  let resource = model.resources.get(String(id));
  if (!resource) {
    resource = { tid: id, num: '0', location: appendCurrencyLocation(model, modules, moduleId, group, codec) };
    model.resources.set(String(id), resource);
  }
  const next = BigInt(resource.num) + BigInt(amount);
  if (next > 9223372036854775807n) throw new GameError(1, 'Resource limit reached');
  resource.num = next.toString();
  return resource.num;
}

function grantMissionEnergy(model, modules, id, amount, codec, options = {}) {
  let resource = model.resources.get(String(id));
  const now = Math.floor(Number(typeof options.now === 'function' ? options.now() : (options.now ?? Date.now())) / 1000);
  if (!resource) {
    const data = readSerialized(modules, MISSION_ENERGY_MODULE_ID, MISSION_ENERGY_SLOT,
      'pb_role_energy_res', { res: [] }, codec);
    data.res ??= [];
    let entry = data.res.findIndex(value => String(value?.tid) === String(id));
    if (entry < 0) {
      entry = data.res.length;
      data.res.push({ tid: String(id), num: '0', produce_time: now });
    }
    writeSerialized(modules, MISSION_ENERGY_MODULE_ID, MISSION_ENERGY_SLOT, 'pb_role_energy_res', data, codec);
    resource = {
      tid: String(id),
      num: String(data.res[entry].num ?? 0),
      produce_time: Number(data.res[entry].produce_time ?? now),
      location: [MISSION_ENERGY_MODULE_ID, MISSION_ENERGY_SLOT, entry]
    };
    model.resources.set(String(id), resource);
  }
  const next = BigInt(resource.num) + BigInt(amount);
  if (next > 9223372036854775807n) throw new GameError(1, 'Resource limit reached');
  resource.num = next.toString();
  resource.produce_time ??= now;
  return resource.num;
}

function grantRoleExp(model, amount, tables, options) {
  const result = addRoleExp(model.role, amount, {
    tables,
    source: options.roleExpSource ?? 'resource_reward',
    onLevelUp: levelEvent => {
      emitRoleLevelUp(model, levelEvent);
      options.onRoleLevelUp?.(levelEvent);
    }
  });
  return result;
}

function heroDuplicateConversion(id, tables) {
  const config = tables?.Hero?.get?.(Number(id));
  const chipTid = Number(config?.chip ?? 0);
  if (chipTid <= 0) return null;
  const qualityRow = heroTablesCached().Quality?.get?.(Number(config?.quality ?? 0));
  const piecesPerCopy = Number(qualityRow?.convert_piece_new ?? tables?.Chip?.get?.(chipTid)?.need_num ?? 0);
  if (!(piecesPerCopy > 0)) return null;
  return { chipTid, piecesPerCopy };
}

function pointItemChipConversion(id, tables) {
  for (const row of tables?.Chip?.values?.() ?? []) {
    if (Number(row?.point_item) === Number(id) && Number(row?.need_num) > 0) {
      return { chipTid: Number(row.tid), piecesPerCopy: Number(row.need_num) };
    }
  }
  return null;
}

function grantConvertedChips(model, modules, chipTid, chipDelta, tables, codec) {
  const chipHandler = rewardHandlerFor(chipTid, tables);
  if (chipHandler?.kind !== 'item') return null;
  const chipNewNum = grantItem(model, modules, chipTid, chipDelta, chipHandler);
  return {
    tid: String(chipTid),
    new_num: String(chipNewNum),
    diff_num: String(chipDelta),
    new_bin: codec.pack('pb_res_obj', { tid: String(chipTid), num: String(chipNewNum) })
  };
}

function grantRawHero(model, modules, id, amount, tables, codec, options) {
  model.heroInfo.hero_list ??= [];
  const existing = model.heroInfo.hero_list.find(hero => Number(hero.tid) === id);
  const conversion = heroDuplicateConversion(id, tables);
  if (existing) {
    if (conversion) {
      existing.count = 1;
      const chipChange = grantConvertedChips(model, modules, conversion.chipTid, Number(amount) * conversion.piecesPerCopy, tables, codec);
      if (chipChange) {
        return { alreadyOwned: true, newNum: '1', diffNum: '0', hero: null, extraChanges: [chipChange] };
      }
    }
    existing.count = Number(checkedQuantity(existing.count, amount, INT32_MAX));
    return { alreadyOwned: true, newNum: String(existing.count), diffNum: String(amount), hero: null, extraChanges: [] };
  }
  const config = tables.Hero.get(id);
  const extraCopies = Math.max(0, Number(amount) - 1);
  const hero = {
    tid: String(id), count: 1, uid: String(id), level: 1,
    star: options.heroStar ?? Number(config?.star ?? 0), star_progress: 0, breakthrough_level: 0,
    source: options.heroSource ?? 1, quality: Number(config?.quality ?? 0),
    relic: [], up_star_high_consume: [], source_point_list: [], pendant_select_list: []
  };
  model.heroInfo.hero_list.push(hero);
  const extraChanges = [];
  if (extraCopies > 0 && conversion) {
    const chipChange = grantConvertedChips(model, modules, conversion.chipTid, extraCopies * conversion.piecesPerCopy, tables, codec);
    if (chipChange) extraChanges.push(chipChange);
  }
  return { alreadyOwned: false, newNum: '1', diffNum: '1', hero, extraChanges };
}

export function repairLegacyDuplicateHeroCounts(model, tables, codec = defaultCodec()) {
  const list = model?.heroInfo?.hero_list ?? [];
  const modules = new Map(model.state.modules.value);
  const repaired = [];
  for (const hero of list) {
    const count = Number(hero?.count ?? 1);
    if (!Number.isSafeInteger(count) || count <= 1) continue;
    const tid = Number(hero.tid);
    const conversion = heroDuplicateConversion(tid, tables);
    if (!conversion) continue;
    const extraCopies = count - 1;
    const chipDelta = extraCopies * conversion.piecesPerCopy;
    const chipChange = grantConvertedChips(model, modules, conversion.chipTid, chipDelta, tables, codec);
    if (!chipChange) continue;
    hero.count = 1;
    repaired.push({ heroTid: tid, extraCopies, chipTid: conversion.chipTid, chipDelta });
  }
  if (repaired.length) {
    model.state.modules.value = [...modules];
  }
  return { changed: repaired.length > 0, repaired };
}

const FIGURE_HAVE_BYTES_FIELDS = [
  'stable_head_info',
  'stable_frame_info',
  'stable_title_info',
  'stable_head_red',
  'stable_frame_red',
  'stable_title_red',
  'stable_style_red',
  'stable_bubble_info',
  'stable_bubble_red'
];

export function packFigureHaveInfo(figureHaveInfo, codec) {
  const source = figureHaveInfo && typeof figureHaveInfo === 'object' ? figureHaveInfo : {};
  const payload = { ...source };
  for (const field of FIGURE_HAVE_BYTES_FIELDS) {
    const value = source[field];
    if (typeof value === 'string') payload[field] = value.length ? Buffer.from(value, 'base64') : Buffer.alloc(0);
    else if (Buffer.isBuffer(value)) payload[field] = value;
    else if (value instanceof Uint8Array) payload[field] = Buffer.from(value);
    else if (value && typeof value === 'object' && Array.isArray(value.data)) payload[field] = Buffer.from(value.data);
    else if (value === undefined || value === null) delete payload[field];
  }
  return codec.pack('pb_figure_have_info', payload);
}

function grantFigure(model, id, amount, handler) {
  model.role.figure_have_info ??= {};
  const figure = model.role.figure_have_info;
  // Client RoleFigureMgr.Stable*IdxToTid maps each stable figure family by tid range:
  // head 100xxx -> 1000, frame 200xxx -> 2000, title 300xxx -> 3000, bubble 400xxx -> 4000.
  const bit = figureStableBit(handler.field, id);
  if (bit < 0) throw new GameError(5, 'Figure reward index is invalid');
  const current = figure[handler.field] ? Buffer.from(figure[handler.field], 'base64') : Buffer.alloc(0);
  figure[handler.field] = setBit(current, bit).toString('base64');
  return String(amount);
}

function grantArtifact(model, modules, id, amount, gameTables, codec) {
  const data = readSerialized(modules, 50, 0, 'pb_artifact_info', { artifact_list: [], skill_list: [] }, codec);
  data.artifact_list ??= [];
  let row = data.artifact_list.find(entry => Number(entry.tid) === id);
  const alreadyOwned = Boolean(row) && Number(row.num ?? 0) > 0;
  if (!row) { row = { tid: String(id), num: 0 }; data.artifact_list.push(row); }
  const tables = readArtifactTables();
  const config = tables.artifact(id);
  const updated = artifactResourceRow(row, config, tables.qualityOf(id));
  updated.num = 1;
  Object.assign(row, updated);
  writeSerialized(modules, 50, 0, 'pb_artifact_info', data, codec);

  const extraCopies = alreadyOwned ? Number(amount) : Math.max(0, Number(amount) - 1);
  const extraChanges = [];
  if (extraCopies > 0 && Number(config?.chip) > 0) {
    const chipTid = Number(config.chip);
    const chipNeedNum = Number(gameTables?.Chip?.get?.(chipTid)?.need_num ?? 0);
    if (chipNeedNum > 0) {
      const chipHandler = rewardHandlerFor(chipTid, gameTables);
      if (chipHandler?.kind === 'item') {
        const chipDelta = extraCopies * chipNeedNum;
        const chipNewNum = grantItem(model, modules, chipTid, chipDelta, chipHandler);
        extraChanges.push({
          tid: String(chipTid),
          new_num: String(chipNewNum),
          diff_num: String(chipDelta),
          new_bin: codec.pack('pb_res_obj', { tid: String(chipTid), num: String(chipNewNum) })
        });
      }
    }
  }
  return {
    alreadyOwned,
    newNum: String(row.num),
    diffNum: alreadyOwned ? '0' : '1',
    newBin: codec.pack('pb_artifact', row),
    extraChanges
  };
}

const PET_QUALITY_CONVERT_CHIP = new Map([
  [30, 60],
  [40, 60],
  [50, 80],
  [60, 100],
  [70, 100]
]);

function petChipConversion(id, item, tables) {
  const fromChipTable = pointItemChipConversion(id, tables);
  if (fromChipTable) return fromChipTable;
  // PetTable.Pet.chip is tid + 1 (res_type=14 PetChip); ItemTable.Chip does
  // not list pet chips, while PetTable.Quality.convert_chip defines the
  // duplicate-pet conversion pieces (30->60, 40->60, 50->80, 60->100, 70->100).
  const chipTid = Number(id) + 1;
  const chipItem = tables?.Item?.get?.(chipTid);
  const chipType = chipItem ? tables?.Type?.get?.(Number(chipItem.type)) : null;
  if (!chipItem || Number(chipType?.res_type) !== 14) return null;
  const quality = Number(item?.quality ?? chipItem.quality ?? 0);
  const piecesPerCopy = PET_QUALITY_CONVERT_CHIP.get(quality) ?? 0;
  if (!(piecesPerCopy > 0)) return null;
  return { chipTid, piecesPerCopy };
}

function defaultPetRecord(id, item) {
  const quality = Number(item?.quality ?? 0) >= 30 ? Number(item.quality) : 30;
  // PetTable.Pet.init_star: R/SR/SSR (30/40/50) start at 0, UR/SP (60/70) start at 5 (UR 0-star).
  // Match HeroHandbook initialRecord: book_level starts at init_star so UR 0-star handbook base
  // attributes are active on acquisition and no bogus upgrade prompt appears before star=6.
  const star = quality >= 60 ? 5 : 0;
  return {
    tid: String(id),
    star,
    level: 1,
    break_level: 0,
    book_level: star,
    quality,
    book_quality: quality,
    is_mutant: false,
    promote_lv: 0,
    equip_items: [],
    equips: []
  };
}

function defaultElvesRecord(id, item) {
  const quality = Number(item?.quality ?? 0) >= 30 ? Number(item.quality) : 30;
  // ElvesTable.Elves.init_star: R/SR/SSR (30/40/50) start at 0, UR/SP (60/70) start at 5 (UR 0-star).
  const star = quality >= 60 ? 5 : 0;
  return {
    tid: String(id),
    star,
    book_level: star,
    quality,
    book_quality: quality,
    is_mutant: false,
    break_lv: 0,
    talent_pages: [],
    beads_slots: []
  };
}

export function repairLegacyPetAndElvesInitStats(model, tables, codec = codecFor()) {
  const modules = new Map(model?.state?.modules?.value ?? []);
  const repairedPets = [];
  const repairedElves = [];

  const mod158 = modules.get(158)?.value?.[0];
  if (mod158 && rawBinary(mod158).length) {
    const data = codec.unpack('pb_pet_develop_data', rawBinary(mod158));
    let dirty = false;
    for (const pet of data.pets ?? []) {
      const tid = Number(pet?.tid);
      const item = tables?.Item?.get?.(tid);
      if (!item) continue;
      const baseQuality = Number(item.quality ?? 0) >= 30 ? Number(item.quality) : 30;
      const initStar = baseQuality >= 60 ? 5 : 0;
      const before = {
        quality: Number(pet.quality ?? 0),
        book_quality: Number(pet.book_quality ?? 0),
        star: Number(pet.star ?? 0),
        book_level: Number(pet.book_level ?? 0)
      };
      if (before.quality < baseQuality) { pet.quality = baseQuality; dirty = true; }
      if (before.book_quality < baseQuality) { pet.book_quality = baseQuality; dirty = true; }
      if (before.star < initStar) { pet.star = initStar; dirty = true; }
      if (before.book_level < initStar) { pet.book_level = initStar; dirty = true; }
      if (Number(pet.level ?? 0) < 1) { pet.level = 1; dirty = true; }
      if (
        dirty &&
        (pet.quality !== before.quality ||
          pet.book_quality !== before.book_quality ||
          pet.star !== before.star ||
          pet.book_level !== before.book_level)
      ) {
        repairedPets.push({
          tid,
          before,
          after: { quality: pet.quality, book_quality: pet.book_quality, star: pet.star, book_level: pet.book_level }
        });
      }
    }
    if (dirty) writeSerialized(modules, 158, 0, 'pb_pet_develop_data', data, codec);
  }

  const mod538 = modules.get(538);
  if (mod538 && rawBinary(mod538).length) {
    const data = codec.unpack('pb_elves_develop', rawBinary(mod538));
    let dirty = false;
    for (const elf of data.elves ?? []) {
      const tid = Number(elf?.tid);
      const item = tables?.Item?.get?.(tid);
      if (!item) continue;
      const baseQuality = Number(item.quality ?? 0) >= 30 ? Number(item.quality) : 30;
      const initStar = baseQuality >= 60 ? 5 : 0;
      const before = {
        quality: Number(elf.quality ?? 0),
        book_quality: Number(elf.book_quality ?? 0),
        star: Number(elf.star ?? 0),
        book_level: Number(elf.book_level ?? 0)
      };
      if (before.quality < baseQuality) { elf.quality = baseQuality; dirty = true; }
      if (before.book_quality < baseQuality) { elf.book_quality = baseQuality; dirty = true; }
      if (before.star < initStar) { elf.star = initStar; dirty = true; }
      if (before.book_level < initStar) { elf.book_level = initStar; dirty = true; }
      if (
        dirty &&
        (elf.quality !== before.quality ||
          elf.book_quality !== before.book_quality ||
          elf.star !== before.star ||
          elf.book_level !== before.book_level)
      ) {
        repairedElves.push({
          tid,
          before,
          after: { quality: elf.quality, book_quality: elf.book_quality, star: elf.star, book_level: elf.book_level }
        });
      }
    }
    if (dirty) writeSerialized(modules, 538, null, 'pb_elves_develop', data, codec);
  }

  const changed = repairedPets.length > 0 || repairedElves.length > 0;
  if (changed) model.state.modules.value = [...modules];
  return { changed, repairedPets, repairedElves };
}

function grantSkin(modules, id, amount, codec) {
  const data = readSerialized(modules, 65, 0, 'pb_skin_info', { skin_list: [] }, codec);
  data.skin_list ??= [];
  let row = data.skin_list.find(entry => Number(entry.id) === id);
  if (!row) { row = { id: String(id), num: 0, increase_level: 0 }; data.skin_list.push(row); }
  row.num = Number(checkedQuantity(row.num, amount, INT32_MAX));
  writeSerialized(modules, 65, 0, 'pb_skin_info', data, codec);
  // Client SkinRes:ResChange decodes `change.extra` as `pb_skin`.
  return { newNum: String(row.num), extra: codec.pack('pb_skin', row) };
}

function grantUniqueEntity(modules, moduleId, index, schema, listField, id, fallback, codec, create) {
  const data = readSerialized(modules, moduleId, index, schema, fallback, codec);
  data[listField] ??= [];
  let row = data[listField].find(entry => Number(entry.tid) === id);
  if (!row) {
    row = create(id);
    data[listField].push(row);
  }
  writeSerialized(modules, moduleId, index, schema, data, codec);
  return { newNum: String(data[listField].filter(entry => Number(entry.tid) === id).length), entity: row };
}

function grantTreasure(modules, id, amount, quality, codec) {
  const data = readSerialized(modules, 534, 0, 'pb_treasure_data', { treasure_list: [], suit_list: [] }, codec);
  data.treasure_list ??= [];
  let card = data.treasure_list.find(entry => Number(entry.tid) === id);
  if (!card) {
    card = { tid: String(id), quality, chip_num: Number(checkedQuantity(0, amount, UINT32_MAX)) };
    data.treasure_list.push(card);
  } else {
    card.chip_num = Number(checkedQuantity(card.chip_num, amount, UINT32_MAX));
  }
  writeSerialized(modules, 534, 0, 'pb_treasure_data', data, codec);
  return { newNum: String(card.chip_num ?? 1), newBin: codec.pack('pb_treasure_card', card) };
}

function grantFantasyEquip(modules, id, amount, quality, codec) {
  const data = readSerialized(modules, 518, 0, 'pb_fantasy_equip_res', { equips: [], raw_equips: [] }, codec);
  data.raw_equips ??= [];
  let row = data.raw_equips.find(entry => Number(entry.tid) === id);
  if (!row) { row = { tid: id, num: 0 }; data.raw_equips.push(row); }
  row.num = Number(checkedQuantity(row.num, amount, INT32_MAX));
  writeSerialized(modules, 518, 0, 'pb_fantasy_equip_res', data, codec);
  // Client FantasyEquipRes:ResChange decodes `change.extra` as `pb_fantasy_equip`.
  const extra = codec.pack('pb_fantasy_equip', {
    tid: String(id),
    uid: '0',
    level: '1',
    star: '0',
    star_node: '0',
    break_level: '0',
    quality: String(Number(quality ?? 0)),
    bless: [],
    level_exp: '0'
  });
  return { newNum: String(row.num), extra };
}

function grantElvesBead(modules, id, amount, codec) {
  const data = readSerialized(modules, 539, null, 'pb_elves_bead_data', { max_uid: 0, elves_beads: [] }, codec);
  data.elves_beads ??= [];
  let nextUid = BigInt(data.max_uid ?? 0);
  checkedQuantity(nextUid, amount);
  const created = [];
  for (let index = 0; index < amount; index++) {
    nextUid += 1n;
    const bead = { tid: String(id), uid: nextUid.toString(), level: 1, star: 0, gulp_elves_beads: [] };
    data.elves_beads.push(bead);
    created.push(bead);
  }
  data.max_uid = nextUid.toString();
  writeSerialized(modules, 539, null, 'pb_elves_bead_data', data, codec);
  return { newNum: String(data.elves_beads.filter(entry => Number(entry.tid) === id).length), created };
}

function grantHouseAssistant(modules, id, amount, codec) {
  const data = readSerialized(modules, 148, 0, 'pb_house_assistant_info', { res: [], use: [], trial: [], last_use: [] }, codec);
  data.res ??= [];
  let row = data.res.find(entry => Number(entry.tid) === id);
  if (!row) { row = { tid: String(id), num: '0' }; data.res.push(row); }
  row.num = checkedQuantity(row.num, amount).toString();
  writeSerialized(modules, 148, 0, 'pb_house_assistant_info', data, codec);
  return row.num;
}

function grantMatchHero(model, modules, id, amount, db, codec) {
  const newNum = grantItem(model, modules, id, amount, { group: 0 });
  let star = 0;
  if (db) {
    const hasStarTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='trimatch_hero'").get();
    if (hasStarTable) {
      const row = db.prepare('SELECT star FROM trimatch_hero WHERE role_id=? AND hero_tid=?').get(model.state.roleId, id);
      star = Number(row?.star ?? 0);
    }
  }
  return { newNum, newBin: codec.pack('pb_battle_tri_match_hero_data', { tid: id, star }) };
}

function pickWeightedRow(entries, randomFn) {
  let total = 0;
  for (const entry of entries) {
    const w = Number(entry[0] ?? 0);
    if (w > 0) total += w;
  }
  if (!(total > 0)) return null;
  let roll = Math.min(Math.max(Number(randomFn()), 0), 1 - Number.EPSILON) * total;
  for (const entry of entries) {
    const w = Number(entry[0] ?? 0);
    if (w <= 0) continue;
    roll -= w;
    if (roll < 0) return entry;
  }
  return entries[entries.length - 1] ?? null;
}

function expandAutoOpenRandomBox(id, amount, tables, randomFn) {
  const box = tables?.Random_Box?.get?.(id);
  if (!box || box.auto_open !== true) return null;
  const drawLib = tables?.DrawLibWeight?.get?.(Number(box.draw_lib));
  const weightGroups = Array.isArray(drawLib?.weight_group) ? drawLib.weight_group : [];
  if (!weightGroups.length) return null;
  const resolvedGroups = new Map();
  for (const entry of weightGroups) {
    const weight = Number(entry?.[0] ?? 0);
    const groupId = Number(entry?.[1] ?? 0);
    if (!(weight > 0) || !Number.isSafeInteger(groupId)) continue;
    const group = tables?.DrawGroup?.get?.(groupId);
    const ranges = Array.isArray(group?.lib_range) ? group.lib_range : [];
    if (!ranges.length) return null;
    for (const range of ranges) {
      const targetTid = Number(range?.[1] ?? 0);
      const targetNum = Number(range?.[2] ?? 0);
      if (!Number.isSafeInteger(targetTid) || targetTid <= 0 || !Number.isSafeInteger(targetNum) || targetNum <= 0) return null;
      if (!handlerFor(targetTid, tables)) return null;
    }
    resolvedGroups.set(groupId, ranges);
  }
  if (!resolvedGroups.size) return null;
  const addItems = Array.isArray(box.add_item)
    ? box.add_item.filter(pair => Array.isArray(pair) && Number(pair[0]) > 0 && Number(pair[1]) > 0)
    : [];
  for (const [addTid] of addItems) {
    if (!handlerFor(Number(addTid), tables)) return null;
  }
  const expanded = [];
  for (let i = 0; i < amount; i += 1) {
    const pickedGroup = pickWeightedRow(weightGroups, randomFn);
    const ranges = pickedGroup ? resolvedGroups.get(Number(pickedGroup[1])) : null;
    const pickedItem = ranges ? pickWeightedRow(ranges, randomFn) : null;
    if (!pickedItem) return null;
    expanded.push([Number(pickedItem[1]), Number(pickedItem[2])]);
    for (const [addTid, addNum] of addItems) expanded.push([Number(addTid), Number(addNum)]);
  }
  return expanded;
}

export function grantResources(model, awards, tables, options = {}) {
  const randomFn = typeof options.random === 'function' ? options.random : Math.random;
  let effectiveAwards = awards;
  if (!options.noAutoOpen && Array.isArray(awards) && awards.length && tables?.Random_Box?.size) {
    let changed = false;
    const expanded = [];
    for (const pair of awards) {
      const id = Number(pair?.[0]);
      const amount = Number(pair?.[1]);
      if (Number.isSafeInteger(id) && id > 0 && Number.isSafeInteger(amount) && amount > 0 && amount <= 1000) {
        const opened = expandAutoOpenRandomBox(id, amount, tables, randomFn);
        if (opened) {
          expanded.push(...opened);
          changed = true;
          continue;
        }
      }
      expanded.push(pair);
    }
    if (changed) effectiveAwards = expanded;
  }
  const totals = totalsOf(effectiveAwards);
  const codec = codecFor(options);
  const plans = [];
  for (const [rawId, total] of totals) {
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new GameError(1, 'Resource amount is too large');
    const amount = Number(total);
    const id = Number(rawId);
    const item = tables.Item?.get(id);
    const handler = handlerFor(id, tables);
    if (!item && !handler) throw new GameError(5, 'Unsupported reward resource');
    if (!handler) throw new GameError(5, `Reward resource has no explicit handler: ${id}`);
    plans.push({ id, amount, item, handler });
  }

  const modules = new Map(model.state.modules.value);
  const changes = [];
  for (const { id, amount, item, handler } of plans) {
    let newNum, changeExtra = {};
    switch (handler.kind) {
      case 'roleExp': {
        const result = grantRoleExp(model, amount, tables, options);
        newNum = String(result.exp);
        changeExtra = { extra: encodeEtfIntegerTuple([result.level, result.exp]).toString('base64') };
        break;
      }
      case 'currency': newNum = grantCurrency(model, modules, id, amount, 5, null, codec); break;
      case 'energy':
        newNum = grantMissionEnergy(model, modules, id, amount, codec, options);
        changeExtra = { new_bin: missionEnergyBin(codec, model.resources.get(String(id))) };
        break;
      case 'artifactCurrency': newNum = grantCurrency(model, modules, id, amount, 10, 1, codec); break;
      case 'item':
        newNum = grantItem(model, modules, id, amount, handler);
        changeExtra = {
          new_bin: codec.pack('pb_res_obj', {
            tid: String(id),
            num: String(newNum)
          })
        };
        break;
      case 'matchHero': {
        const result = grantMatchHero(model, modules, id, amount, options.db, codec);
        newNum = result.newNum;
        changeExtra = { new_bin: result.newBin };
        break;
      }
      case 'hero': {
        const result = grantRawHero(model, modules, id, amount, tables, codec, options);
        // HeroRes.ResChange iterates change.extra as an ETF list of serialized
        // `hero` messages and calls HeroMgr.AddHeroes. Duplicate heroes convert
        // to hero chips so the client receives the chip change instead of a
        // duplicate hero entry.
        if (!result.alreadyOwned || !result.extraChanges.length) {
          changes.push({
            tid: String(id),
            new_num: String(result.newNum),
            diff_num: String(result.diffNum),
            ...(result.hero ? { extra: encodeEtfBinaryList([codec.pack('hero', result.hero)]) } : {})
          });
        }
        for (const extraChange of result.extraChanges) changes.push(extraChange);
        continue;
      }
      case 'figure':
        newNum = grantFigure(model, id, amount, handler);
        changeExtra = { new_bin: packFigureHaveInfo(model.role.figure_have_info, codec) };
        break;
      case 'relic': newNum = grantRelic(modules, id, amount, codec); break;
      case 'artifact': {
        const result = grantArtifact(model, modules, id, amount, tables, codec);
        if (!result.alreadyOwned || !result.extraChanges.length) {
          changes.push({
            tid: String(id),
            new_num: String(result.newNum),
            diff_num: String(result.diffNum),
            new_bin: result.newBin
          });
        }
        for (const extraChange of result.extraChanges) changes.push(extraChange);
        continue;
      }
      case 'skin': {
        const result = grantSkin(modules, id, amount, codec);
        newNum = result.newNum;
        changeExtra = { extra: result.extra };
        break;
      }
      case 'pet': {
        const data = readSerialized(modules, 158, 0, 'pb_pet_develop_data', { pets: [], slots: [] }, codec);
        const alreadyOwned = (data.pets ?? []).some(entry => Number(entry.tid) === id);
        const granted = grantUniqueEntity(modules, 158, 0, 'pb_pet_develop_data', 'pets', id,
          { pets: [], slots: [] }, codec, tid => defaultPetRecord(tid, item));
        newNum = granted.newNum;
        const extraCopies = alreadyOwned ? Number(amount) : Math.max(0, Number(amount) - 1);
        const conversion = extraCopies > 0 ? petChipConversion(id, item, tables) : null;
        const chipChange = conversion
          ? grantConvertedChips(model, modules, conversion.chipTid, extraCopies * conversion.piecesPerCopy, tables, codec)
          : null;
        // Client PetRes:ResChange decodes `change.new_bin` as `pb_pet` when
        // diff_num > 0 and REMOVES the pet from `_ownPetDic`/`_ownPetList` when
        // diff_num <= 0. Never emit diff_num='0' for an already-owned pet.
        if (!alreadyOwned) {
          changes.push({
            tid: String(id),
            new_num: String(newNum),
            diff_num: '1',
            new_bin: codec.pack('pb_pet', granted.entity)
          });
        }
        if (chipChange) changes.push(chipChange);
        continue;
      }
      case 'treasure': {
        const result = grantTreasure(modules, id, amount, Number(item.quality ?? 0), codec);
        newNum = result.newNum;
        changeExtra = { new_bin: result.newBin };
        break;
      }
      case 'fantasyEquip': {
        const result = grantFantasyEquip(modules, id, amount, Number(item.quality ?? 0), codec);
        newNum = result.newNum;
        changeExtra = { extra: result.extra };
        break;
      }
      case 'elves': {
        const data = readSerialized(modules, 538, null, 'pb_elves_develop', { elves: [], help_slots: [] }, codec);
        const alreadyOwned = (data.elves ?? []).some(entry => Number(entry.tid) === id);
        const granted = grantUniqueEntity(modules, 538, null, 'pb_elves_develop', 'elves', id,
          { elves: [], help_slots: [] }, codec, tid => defaultElvesRecord(tid, item));
        newNum = granted.newNum;
        const extraCopies = alreadyOwned ? Number(amount) : Math.max(0, Number(amount) - 1);
        const conversion = extraCopies > 0 ? pointItemChipConversion(id, tables) : null;
        const chipChange = conversion
          ? grantConvertedChips(model, modules, conversion.chipTid, extraCopies * conversion.piecesPerCopy, tables, codec)
          : null;
        // Client ElvesRes:ResChange decodes `change.new_bin` as `pb_elves` when
        // diff_num > 0 and REMOVES the elf when diff_num <= 0.
        if (!alreadyOwned) {
          changes.push({
            tid: String(id),
            new_num: String(newNum),
            diff_num: '1',
            new_bin: codec.pack('pb_elves', granted.entity)
          });
        }
        if (chipChange) changes.push(chipChange);
        continue;
      }
      case 'elvesBead': {
        const result = grantElvesBead(modules, id, amount, codec);
        // Client ElvesBeadRes:ResChange decodes each `change.new_bin` as a
        // single `pb_elves_bead` keyed by `uid`, so emit one entry per bead.
        for (const bead of result.created) {
          changes.push({
            tid: String(id),
            new_num: String(result.newNum),
            diff_num: '1',
            new_bin: codec.pack('pb_elves_bead', bead)
          });
        }
        continue;
      }
      case 'houseAssistant': newNum = grantHouseAssistant(modules, id, amount, codec); break;
      default: throw new GameError(5, `Reward handler is invalid: ${handler.key}`);
    }
    changes.push({ tid: String(id), new_num: String(newNum), diff_num: String(amount), ...changeExtra });
  }
  model.state.modules.value = [...modules];
  return { changes };
}

export function diamondSpendStatistics(state, codec, day) {
  const module = new Map(state.modules.value).get(5);
  const currency = codec.unpack('pb_currency_data', rawBinary(module));
  const statistics = currency.statistics ?? { list: [] };
  const counts = Array.from({ length: 31 }, (_, offset) => String(state.diamondSpendDaily?.[day - offset] ?? 0));
  const row = statistics.list.find(entry => entry.id === '1015001') ?? { id: '1015001' };
  row.mod_day = String(day);
  row.count_list = counts;
  row.total = String(counts.reduce((sum, count) => sum + BigInt(count), 0n));
  if (!statistics.list.includes(row)) statistics.list.push(row);
  return { ...currency, statistics };
}

export function consumeResources(model, costs, insufficientCode = 301, options = {}) {
  const totals = new Map();
  for (const [id, amount] of costs) {
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(amount) || amount < 0) throw new GameError(5, 'Invalid resource cost');
    totals.set(String(id), (totals.get(String(id)) ?? 0n) + BigInt(amount));
  }
  for (const [id, amount] of totals) {
    if (BigInt(model.resources.get(id)?.num ?? 0) < amount) throw new GameError(insufficientCode, 'Insufficient resource');
  }
  const changes = [];
  const codec = codecFor(options);
  const now = Math.floor(Number(typeof options.now === 'function' ? options.now() : (options.now ?? Date.now())) / 1000);
  for (const [id, amount] of totals) {
    if (amount === 0n) continue;
    const item = model.resources.get(id);
    const before = BigInt(item.num);
    item.num = (BigInt(item.num) - amount).toString();
    const change = { tid: id, new_num: item.num, diff_num: (-amount).toString() };
    if (isMissionEnergyResource(item)) {
      const max = Number(options.energyMax?.(Number(id)) ?? NaN);
      const produceTime = Number(item.produce_time ?? 0);
      // A resource at its natural cap has no active refill timer. Start one
      // at the transaction time when it first drops below that cap.
      if (!Number.isSafeInteger(produceTime) || produceTime <= 0 || produceTime > now || (Number.isSafeInteger(max) && max > 0 && before >= max)) {
        item.produce_time = now;
      }
      change.new_bin = missionEnergyBin(codec, item);
      if (amount > 0n && model?.state?.modules?.value) {
        const gameTables = options.tables ?? gameTablesCached();
        for (const stat of [
          { slot: 62, id: '1', expandId: 1 },
          { slot: 40, id: '10001290000', expandId: 10001290000 }
        ]) {
          try {
            const recorded = addActivityVitality({
              model,
              codec,
              gameTables,
              statistic: { slot: stat.slot, ids: [stat.id] },
              amount: Number(amount),
              seconds: now
            });
            if (recorded) {
              emitModelEvent(model, 'countStat.updated', {
                statTid: stat.slot,
                expandIds: [stat.expandId],
                data: recorded.data
              });
            }
          } catch {}
        }
      }
    }
    if (id === '101500' && amount > 0n && model?.state) {
      const dayKey = String(gameDayIndex(now));
      model.state.diamondSpendDaily ??= {};
      const prev = Number(model.state.diamondSpendDaily[dayKey] ?? 0);
      model.state.diamondSpendDaily[dayKey] = prev + Number(amount);
      // CountStatistics[21] retains 31 business days.
      const keys = Object.keys(model.state.diamondSpendDaily).sort((a, b) => Number(a) - Number(b));
      while (keys.length > 31) delete model.state.diamondSpendDaily[keys.shift()];
      if (model.state.modules?.value) {
        const { statistics } = diamondSpendStatistics(model.state, codec, Number(dayKey));
        emitModelEvent(model, 'countStat.updated', { statTid: 21, expandIds: [1015001], data: statistics });
      }
    }
    changes.push(change);
  }
  return { changes };
}
