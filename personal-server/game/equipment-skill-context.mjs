import { readGameTables } from '../config/game-tables.mjs';
import { createGameCodec, rawBinary } from '../protocol/game-codec.mjs';
import {
  FANTASY_EQUIP_BLOCK, FANTASY_EQUIP_MODULE_ID, FANTASY_EQUIP_TYPE_UNIQUE, FANTASY_EQUIP_TYPE_SP_GOD
} from './fantasy-equipment-inventory.mjs';

let defaultCodec;

export function fantasyInventoryBytes(model) {
  const module = model?.state?.modules?.value?.find(([id]) => Number(id) === FANTASY_EQUIP_MODULE_ID)?.[1];
  const block = module?.value?.[FANTASY_EQUIP_BLOCK];
  return block?.value?.data ? rawBinary(block) : Buffer.alloc(0);
}

// Decode once per roster. Never use the formation block or a client-supplied
// fantasy_tid as proof of ownership. Ambiguous references confer no bonuses.
export function resolveEquipped(model, codec) {
  const equipped = new Map();
  const owners = new Map();
  for (const hero of model?.heroInfo?.hero_list ?? []) {
    const uid = Number(hero.fantasy_equip);
    if (Number.isSafeInteger(uid) && uid > 0) owners.set(uid, owners.has(uid) ? null : hero);
  }
  if (!owners.size) return equipped;
  const bytes = fantasyInventoryBytes(model);
  if (!bytes.length) return equipped;
  const decoder = codec ?? (defaultCodec ??= createGameCodec());
  const { equips } = decoder.unpack('pb_fantasy_equip_res', bytes);
  const tables = readGameTables();
  const seen = new Set();
  for (const item of equips) {
    const uid = Number(item.uid);
    const hero = owners.get(uid);
    if (!hero) continue;
    if (seen.has(uid)) {
      equipped.delete(hero);
      continue;
    }
    seen.add(uid);
    const tid = Number(item.tid);
    if (Number(hero.fantasy_tid) > 0 && Number(hero.fantasy_tid) !== tid) continue;
    const row = tables.FantasyEquip.get(tid);
    if (!row || ![FANTASY_EQUIP_TYPE_UNIQUE, FANTASY_EQUIP_TYPE_SP_GOD].includes(row.type)) continue;
    const star = Number(item.star ?? 0);
    const level = Number(item.level ?? 1);
    const quality = Number(item.quality ?? tables.Item.get(tid)?.quality);
    const node = Number(item.star_node ?? 0);
    if (![star, level, quality, node].every(Number.isSafeInteger) || star < row.star ||
        star > 10 || level < 1 || node < 0 || node >= 10) continue;
    const base = row.type * 100000 + quality * 1000;
    const limit = tables.FantasySpStarUp.get(quality * 1000 + star);
    const starRow = tables.FantasyStarAdd.get(base + star * 10 + node);
    const levelRow = tables.FantasyLevelUp.get(base + level);
    if (!limit || level > limit.max_lv || !starRow || !levelRow) continue;
    const matches = row.type === FANTASY_EQUIP_TYPE_SP_GOD || row.hero === Number(hero.tid);
    const skill = matches ? tables.FantasySkill.get(row.skill[star - row.star]) : null;
    equipped.set(hero, {
      uid, tid, star, level, quality, node,
      starAttrs: starRow.attr, levelAttrs: levelRow.attr,
      abilityId: skill?.skill[0] ?? null, skillAttrs: skill?.add_attr ?? [],
    });
  }
  return equipped;
}

// Preserve the opening HP in the report. Mid-battle activations belong to
// the corresponding action and must not rewrite the initial fighter.
export function applyEquipmentOpening(fighters, simulation) {
  for (const event of simulation.events) {
    if (event.kind === 'round-start') break;
    if (event.kind !== 'equipment-enter') continue;
    const fighter = fighters.find(unit => unit.id === event.srcId);
    if (fighter) {
      fighter.hp = event.maxHp;
      fighter.max_hp = event.maxHp;
      fighter.attack = event.attack;
      fighter.defense = event.defense;
    }
  }
}
