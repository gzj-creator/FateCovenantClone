import {
  fail, integer, numeric, readModuleData, resourceChange, writeModuleData
} from './develop-support.mjs';
import { consumeResources } from './resources.mjs';
import { readGameTables } from '../config/game-tables.mjs';

// ElvesCmd 93701-93707. The elf roster is login module 538 (pb_elves_develop)
// that resources.mjs already grants into; star/book/break costs use the shipped
// ElvesChip family (ItemTable: Elves 100120 -> chip 100121).
export const ELVES_COMMANDS = Object.freeze({
  upStar: 93701, upTalent: 93702, upBook: 93703, lineupHelp: 93704,
  wearSkin: 93705, mutant: 93706, upBreakLevel: 93707
});

// Guide process 351 (step 351002 GuideElvesDisplayStep -> 100120, step 351004
// GuideFunOpenStep -> 1297) introduces the Elves system (module 538) and
// presents starter elf 100120 (球球 / Icon_Elves_xiaoboqi.png) for deployment.
export const ELVES_FEATURE_ID = 1297;
export const ELVES_STARTER_TID = 100120;

const ELVES_MODULE = 538;
const ELVES_SCHEMA = 'pb_elves_develop';
const ELVES_MUTANT_ITEM = 633002;
const STAR_MAX = 15;
const TALENT_MAX = 10;
const BREAK_MAX = 5;
const BOOK_FIRST_STAGE_STAR = 5;
const QUALITY_LADDER_MIN = 30;
const QUALITY_STEP = 10;

const chipOf = tid => tid + 1;

function advanceElfBookProgress(elf, baseQ) {
  const initStar = baseQ >= 60 ? BOOK_FIRST_STAGE_STAR : 0;
  const star = Math.min(STAR_MAX, Math.max(0, numeric(elf.star)));
  const quality = Math.max(baseQ, numeric(elf.quality));
  const bookLevel = Math.max(0, numeric(elf.book_level));
  const bookQuality = Math.max(0, numeric(elf.book_quality));

  if (bookLevel < initStar || bookQuality < baseQ) {
    if (star < initStar || quality < baseQ) {
      fail(305, 'Elf handbook requirement is not met');
    }
    elf.book_level = Math.max(bookLevel, initStar);
    elf.book_quality = Math.max(bookQuality, baseQ);
    return;
  }

  if (bookLevel >= star && bookQuality >= quality) {
    fail(305, 'Elf handbook is already up to date');
  }
  if (bookLevel < BOOK_FIRST_STAGE_STAR) {
    if (bookLevel < star) elf.book_level = bookLevel + 1;
    else elf.book_quality = Math.min(quality, bookQuality + QUALITY_STEP);
  } else if (bookLevel === BOOK_FIRST_STAGE_STAR && bookQuality < quality) {
    if (bookQuality === 50) {
      elf.book_quality = Math.min(quality, 60);
      if (elf.book_quality > bookQuality && bookLevel < star) elf.book_level = bookLevel + 1;
    } else {
      elf.book_quality = Math.min(quality, bookQuality + QUALITY_STEP);
    }
  } else if (bookLevel < star) {
    elf.book_level = bookLevel + 1;
  } else {
    elf.book_quality = Math.min(quality, bookQuality + QUALITY_STEP);
  }
}

function elfBaseQuality(tid, tables, elf = null) {
  const q = Number(tables?.Item?.get?.(Number(tid))?.quality ?? 0);
  if (q >= 30) return q;
  const curQ = numeric(elf?.quality);
  return curQ >= 30 ? curQ : 30;
}

export function createElvesService({ store, codec, tables = readGameTables(), now = () => Date.now() }) {
  function execute(type, input) {
    return store.transaction(model => {
      const modules = new Map(model.state.modules.value);
      const data = readModuleData(modules, ELVES_MODULE, null, ELVES_SCHEMA, { elves: [], help_slots: [] }, codec);
      data.elves ??= [];
      data.help_slots ??= [];
      const save = () => { writeModuleData(modules, ELVES_MODULE, null, ELVES_SCHEMA, data, codec); model.state.modules.value = [...modules]; };
      const elfOf = tid => {
        const elf = data.elves.find(entry => numeric(entry.tid) === tid);
        if (!elf) fail(5, 'Elf is not owned');
        return elf;
      };
      const command = Number(type);

      if (command === ELVES_COMMANDS.upStar) {
        const tid = integer(input?.elves_tid, 'elf tid', { min: 1 });
        const existing = data.elves.find(entry => numeric(entry.tid) === tid);
        if (!existing) {
          // Elves has no separate activation command (93701-93707); 93701 also
          // activates an unowned elf using ItemTable.Chip (type 191, need_num).
          const chipTid = chipOf(tid);
          const chipRow = tables?.Chip?.get?.(chipTid);
          const needNum = Number(chipRow?.need_num ?? 0);
          if (!Number.isSafeInteger(needNum) || needNum <= 0 || Number(chipRow?.point_item) !== tid) {
            fail(5, 'Elf activation chip is not configured');
          }
          const consumed = consumeResources(model, [[chipTid, needNum]], 301, { codec });
          const baseQ = elfBaseQuality(tid, tables);
          const initStar = baseQ >= 60 ? BOOK_FIRST_STAGE_STAR : 0;
          const elf = {
            tid,
            star: initStar,
            level: 1,
            quality: baseQ,
            book_level: initStar,
            book_quality: baseQ,
            break_lv: 0,
            is_mutant: false,
            skin_tid: 0,
            talent_pages: [],
            beads: []
          };
          data.elves.push(elf);
          save();
          const body = { elves: elf, res_change: resourceChange(consumed.changes) };
          return { schema: 'pb_elves_develop_rsp', value: body, data: codec.pack('pb_elves_develop_rsp', body), valueForLog: { elfTid: tid, activated: true, star: elf.star } };
        }
        const elf = existing;
        const star = numeric(elf.star);
        if (star >= STAR_MAX) fail(305, 'Elf star limit reached');
        const consumed = consumeResources(model, [[chipOf(tid), star + 2]]);
        elf.star = star + 1;
        save();
        const body = { elves: elf, res_change: resourceChange(consumed.changes) };
        return { schema: 'pb_elves_develop_rsp', value: body, data: codec.pack('pb_elves_develop_rsp', body), valueForLog: { elfTid: tid, star: elf.star } };
      }

      if (command === ELVES_COMMANDS.upTalent) {
        const tid = integer(input?.elves_tid, 'elf tid', { min: 1 });
        const page = integer(input?.page ?? 1, 'talent page', { min: 1, max: 10 });
        const talentId = integer(input?.talent_id, 'talent id', { min: 1 });
        const count = integer(input?.up_level ?? 1, 'talent level count', { min: 1, max: TALENT_MAX });
        const elf = elfOf(tid);
        elf.talent_pages ??= [];
        let talentPage = elf.talent_pages.find(entry => numeric(entry.page) === page);
        if (!talentPage) { talentPage = { page, talents: [] }; elf.talent_pages.push(talentPage); }
        talentPage.talents ??= [];
        let talent = talentPage.talents.find(entry => numeric(entry.id) === talentId);
        if (!talent) { talent = { id: talentId, level: 0 }; talentPage.talents.push(talent); }
        if (numeric(talent.level) + count > TALENT_MAX) fail(305, 'Elf talent limit reached');
        const consumed = consumeResources(model, [[chipOf(tid), count]]);
        talent.level = numeric(talent.level) + count;
        save();
        const body = { elves: elf, res_change: resourceChange(consumed.changes) };
        return { schema: 'pb_elves_develop_rsp', value: body, data: codec.pack('pb_elves_develop_rsp', body), valueForLog: { elfTid: tid, page, talentId, level: talent.level } };
      }

      if (command === ELVES_COMMANDS.upBook) {
        const tid = integer(input?.elves_tid, 'elf tid', { min: 1 });
        const elf = elfOf(tid);
        advanceElfBookProgress(elf, elfBaseQuality(tid, tables, elf));
        save();
        const body = { elves: elf, res_change: resourceChange([]) };
        return {
          schema: 'pb_elves_develop_rsp',
          value: body,
          data: codec.pack('pb_elves_develop_rsp', body),
          valueForLog: { elfTid: tid, bookLevel: elf.book_level, bookQuality: elf.book_quality }
        };
      }

      if (command === ELVES_COMMANDS.lineupHelp) {
        const slots = input?.help_slots ?? [];
        data.help_slots = slots.map(entry => ({ index: integer(entry?.index, 'help slot index', { min: 1 }), elves_tid: integer(entry?.elves_tid ?? 0, 'elf tid', { min: 0 }) }));
        for (const slot of data.help_slots) if (slot.elves_tid) elfOf(slot.elves_tid);
        save();
        return { schema: null, value: {}, data: Buffer.alloc(0), valueForLog: { helpSlots: data.help_slots.length } };
      }

      if (command === ELVES_COMMANDS.wearSkin) {
        const tid = integer(input?.elves_tid, 'elf tid', { min: 1 });
        const skinTid = integer(input?.skin_tid ?? 0, 'skin tid', { min: 0 });
        const elf = elfOf(tid);
        elf.skin_tid = skinTid;
        save();
        return { schema: null, value: {}, data: Buffer.alloc(0), valueForLog: { elfTid: tid, skinTid } };
      }

      if (command === ELVES_COMMANDS.mutant) {
        const tid = integer(input, 'elf tid', { min: 1 });
        const elf = elfOf(tid);
        if (elf.is_mutant) fail(1, 'Elf is already mutated');
        const consumed = consumeResources(model, [[ELVES_MUTANT_ITEM, 1]]);
        elf.is_mutant = true;
        save();
        const body = { elves: elf, res_change: resourceChange(consumed.changes) };
        return { schema: 'pb_elves_mutant_back', value: body, data: codec.pack('pb_elves_mutant_back', body), valueForLog: { elfTid: tid } };
      }

      if (command === ELVES_COMMANDS.upBreakLevel) {
        const tid = integer(input?.elves_tid, 'elf tid', { min: 1 });
        const elf = elfOf(tid);
        if (numeric(elf.break_lv) >= BREAK_MAX) fail(305, 'Elf break level limit reached');
        const consumed = consumeResources(model, [[chipOf(tid), 10]]);
        elf.break_lv = numeric(elf.break_lv) + 1;
        save();
        const body = { elves: elf, res_change: resourceChange(consumed.changes) };
        return { schema: 'pb_elves_develop_rsp', value: body, data: codec.pack('pb_elves_develop_rsp', body), valueForLog: { elfTid: tid, breakLevel: elf.break_lv } };
      }

      fail(1, 'Invalid elf command');
    });
  }

  function ensureStarterElf(model, db) {
    const roleId = model.state.roleId;
    const modules = new Map(model.state.modules.value);
    const data = readModuleData(modules, ELVES_MODULE, null, ELVES_SCHEMA, { elves: [], help_slots: [] }, codec);
    data.elves ??= [];
    data.help_slots ??= [];
    let granted = false;
    let dirty = false;
    for (const elf of data.elves) {
      const baseQ = elfBaseQuality(numeric(elf.tid), tables, elf);
      const initStar = baseQ >= 60 ? BOOK_FIRST_STAGE_STAR : 0;
      if (numeric(elf.quality) < 30) {
        elf.quality = baseQ;
        dirty = true;
      }
      if (numeric(elf.book_quality) < 30) {
        elf.book_quality = baseQ;
        dirty = true;
      }
      if (numeric(elf.star) < initStar) {
        elf.star = initStar;
        dirty = true;
      }
      if (numeric(elf.book_level) < initStar) {
        elf.book_level = initStar;
        dirty = true;
      }
    }
    const claimed = db.prepare("SELECT 1 FROM reward_claims WHERE role_id=? AND claim_type='elves_starter_grant' AND claim_key=?")
      .get(roleId, String(ELVES_STARTER_TID));
    if (!claimed && !data.elves.some(entry => numeric(entry.tid) === ELVES_STARTER_TID)) {
      const baseQ = elfBaseQuality(ELVES_STARTER_TID, tables);
      const initStar = baseQ >= 60 ? BOOK_FIRST_STAGE_STAR : 0;
      data.elves.push({
        tid: String(ELVES_STARTER_TID),
        star: initStar,
        book_level: initStar,
        quality: baseQ,
        book_quality: baseQ,
        talent_pages: [],
        beads_slots: [],
        skin_tid: '0',
        is_mutant: false,
        break_lv: 0
      });
      db.prepare("INSERT OR IGNORE INTO reward_claims(role_id,claim_type,claim_key,created_at) VALUES(?,'elves_starter_grant',?,?)")
        .run(roleId, String(ELVES_STARTER_TID), new Date(now()).toISOString());
      granted = true;
      dirty = true;
    }
    if (dirty) {
      writeModuleData(modules, ELVES_MODULE, null, ELVES_SCHEMA, data, codec);
      model.state.modules.value = [...modules];
    }
    return { granted, data, bytes: codec.pack(ELVES_SCHEMA, data) };
  }

  const protobuf = new Map([
    [ELVES_COMMANDS.upStar, 'pb_elves_up_star_req'],
    [ELVES_COMMANDS.upTalent, 'pb_elves_up_talent_req'],
    [ELVES_COMMANDS.upBook, 'pb_elves_up_book_req'],
    [ELVES_COMMANDS.lineupHelp, 'pb_elves_lineup_help_req'],
    [ELVES_COMMANDS.wearSkin, 'pb_elves_wear_skin_req'],
    [ELVES_COMMANDS.upBreakLevel, 'pb_elves_up_break_lv_req']
  ]);
  return {
    supports: type => Object.values(ELVES_COMMANDS).includes(Number(type)),
    decode(type, data) {
      const schema = protobuf.get(Number(type));
      if (!schema) return undefined;
      return data?.length ? codec.unpack(schema, data) : {};
    },
    ensureStarterElf,
    execute
  };
}
