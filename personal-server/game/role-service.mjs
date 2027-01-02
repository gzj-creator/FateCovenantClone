import { GameError } from './hero-progression.mjs';
import { grantResources, consumeResources } from './resources.mjs';
import { buildLineupAttrInfo } from './attribute-service.mjs';
import { readTacticsTables } from '../config/tactics-tables.mjs';
import { readTacticsState } from './tactics-state.mjs';
import { hasBit, setBit } from './bit-block.mjs';
import {
  DEFAULT_FIGURE_FRAME,
  DEFAULT_FIGURE_HEAD,
  FIGURE_FAMILY_OFFSETS,
  figureStableBit,
  sanitizeFigureSimple
} from './figure-utils.mjs';
import { createTutorialSkipService } from './tutorial-skip-service.mjs';
import { E, binary, encodeEtf, rawBinary } from '../protocol/game-codec.mjs';

// Block J role authority. RoleCmd stores everything that the client reads back
// from to_client_role_info inside roles.profile_json so login module 2 stays
// byte-identical; slow-changing ownership lives in the role_* tables created by
// game-store migrations through v18.
export const ROLE_COMMAND_TYPES = Object.freeze([
  10, 104, 105, 106, 109, 110, 111, 112, 161,
  1301, 1302, 1303, 1304, 1305, 1306, 1307, 1308, 1309, 1310, 1311,
  1312, 1313, 1314, 1315, 1317,
  39001, 78901, 98201
]);

const SUPPORTED = new Set(ROLE_COMMAND_TYPES);
const DAY_SECONDS = 86400;

export function termValue(value) {
  if (value === null || value === undefined) return value;
  if (Buffer.isBuffer(value)) return value;
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value;
  if (typeof value === 'object') {
    if (value.value?.type === 'Buffer' && Array.isArray(value.value.data)) return Buffer.from(value.value.data);
    const raw = value.value;
    if (Buffer.isBuffer(raw)) return raw;
    if (raw && typeof raw === 'object' && raw.type === 'Buffer' && Array.isArray(raw.data)) return Buffer.from(raw.data);
    if (raw instanceof Map) return raw;
    if (Array.isArray(raw)) return raw;
  }
  return value;
}

export function termArray(value) {
  const unwrapped = termValue(value);
  if (Array.isArray(unwrapped)) return unwrapped.map(termValue);
  return null;
}

export function termMap(value) {
  const unwrapped = termValue(value);
  if (!(unwrapped instanceof Map)) return null;
  const result = {};
  for (const [key, entry] of unwrapped) {
    const plainKey = termValue(key);
    const name = Buffer.isBuffer(plainKey) ? plainKey.toString('utf8') : String(plainKey);
    result[name] = termValue(entry);
  }
  return result;
}

export function termInt(value) {
  const unwrapped = termValue(value);
  if (typeof unwrapped === 'number' && Number.isSafeInteger(unwrapped)) return unwrapped;
  if (typeof unwrapped === 'bigint') {
    const narrowed = Number(unwrapped);
    return Number.isSafeInteger(narrowed) ? narrowed : null;
  }
  if (typeof unwrapped === 'string' && /^-?[0-9]+$/.test(unwrapped.trim())) return Number(unwrapped.trim());
  return null;
}

export function termText(value) {
  const unwrapped = termValue(value);
  if (typeof unwrapped === 'string') return unwrapped;
  if (Buffer.isBuffer(unwrapped)) return unwrapped.toString('utf8');
  return null;
}

export function termBinary(value) {
  const unwrapped = termValue(value);
  if (Buffer.isBuffer(unwrapped)) return Buffer.from(unwrapped);
  if (unwrapped instanceof Uint8Array) return Buffer.from(unwrapped);
  if (typeof unwrapped === 'string') return Buffer.from(unwrapped, 'base64');
  if (unwrapped && unwrapped.type === 'Buffer' && Array.isArray(unwrapped.data)) return Buffer.from(unwrapped.data);
  return null;
}

function termBool(value) {
  const unwrapped = termValue(value);
  if (typeof unwrapped === 'boolean') return unwrapped;
  if (typeof unwrapped === 'number') return unwrapped !== 0;
  if (typeof unwrapped === 'string') {
    const normalized = unwrapped.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0') return false;
  }
  return false;
}

export function properList(value) {
  if (value && typeof value === 'object' && !Buffer.isBuffer(value) && 'value' in value) {
    if (value.improper !== false || !Array.isArray(value.value)) return null;
    return value.value.map(termValue);
  }
  if (Array.isArray(value)) return value.map(termValue);
  return null;
}

function firstOf(value, pick) {
  const direct = pick(value);
  if (direct !== null && direct !== undefined) return direct;
  const list = termArray(value);
  if (list) {
    for (const entry of list) {
      const found = pick(entry);
      if (found !== null && found !== undefined) return found;
    }
  }
  const map = termMap(value);
  if (map) {
    for (const entry of Object.values(map)) {
      const found = pick(entry);
      if (found !== null && found !== undefined) return found;
    }
  }
  return null;
}

const firstInt = value => firstOf(value, termInt);
const firstText = value => firstOf(value, termText);

function intList(value) {
  const list = termArray(value);
  if (list) return list.map(termInt).filter(entry => entry !== null);
  const single = termInt(value);
  return single === null ? [] : [single];
}

function textList(value) {
  const list = termArray(value);
  if (list) return list.map(termText).filter(entry => entry !== null && entry.length > 0);
  const single = termText(value);
  return single ? [single] : [];
}

function roleName(role) {
  const raw = role?.nick_name;
  if (!raw) return '';
  const bytes = termBinary(raw);
  return bytes ? bytes.toString('utf8') : '';
}

function setRoleName(role, name) { role.nick_name = Buffer.from(name, 'utf8'); }

function ensureFigure(role) {
  if (!role.figure_simple_info || typeof role.figure_simple_info !== 'object') role.figure_simple_info = {};
  return sanitizeFigureSimple(role.figure_simple_info, { ensureDefaults: true });
}

export function validateRoleName(name, config = null) {
  const trimmed = String(name ?? '').trim();
  const minimum = Math.max(1, Number(config?.min_length ?? 1));
  const maximum = Math.max(minimum, Number(config?.max_length ?? 6));
  const length = [...trimmed].length;
  if (length < minimum || length > maximum) throw new GameError(1, `Role name must be between ${minimum} and ${maximum} characters`);
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) throw new GameError(1, 'Role name contains control characters');
  return trimmed;
}

function profileName(profile) {
  const raw = profile?.nick_name;
  if (!raw) return '';
  const bytes = termBinary(raw);
  return bytes ? bytes.toString('utf8') : '';
}

export function createRoleService(options) {
  const {
    store, codec, tables, heroTables, attributeTables,
    now = Date.now, logger = () => {}, gmEnabled = () => false,
    heroNumberVersion = () => 0,
    veteranAccountIds = []
  } = options;
  const log = event => { try { logger(event); } catch {} };
  const stamp = () => new Date(now()).toISOString();
  const currentSeconds = () => Math.floor(now() / 1000);
  const maxRoleLevel = () => Number(tables?.RoleLevelSetting?.get?.(1)?.max_level ?? 300);
  const changeNameConfig = () => tables?.ChangeName?.get?.(1) ?? { res: 101500, res_count: 200, min_length: 1, max_length: 6 };
  const tutorialSkip = createTutorialSkipService({ store, codec, tables, now, veteranAccountIds });

  function audit(db, roleId, command, detail) {
    db.prepare('INSERT INTO gm_audit_entries (role_id,command,detail_json,created_at) VALUES (?,?,?,?)')
      .run(roleId, command, JSON.stringify(detail ?? {}), stamp());
  }

  function extra(db, roleId) {
    let row = db.prepare('SELECT * FROM role_profile_extra WHERE role_id=?').get(roleId);
    if (!row) {
      db.prepare('INSERT INTO role_profile_extra (role_id,updated_at) VALUES (?,?)').run(roleId, stamp());
      row = db.prepare('SELECT * FROM role_profile_extra WHERE role_id=?').get(roleId);
    }
    return row;
  }

  function sundryOf(row) {
    try { return JSON.parse(row.sundry_json ?? '{}'); } catch { return {}; }
  }

  function writeExtra(db, roleId, patch) {
    const row = extra(db, roleId);
    const next = {
      sundry_json: patch.sundry !== undefined ? JSON.stringify(patch.sundry) : row.sundry_json,
      recommend_lv: patch.recommend_lv !== undefined ? patch.recommend_lv : row.recommend_lv,
      pass_all_mission_at: patch.pass_all_mission_at !== undefined ? patch.pass_all_mission_at : row.pass_all_mission_at,
      watch_video_day: patch.watch_video_day !== undefined ? patch.watch_video_day : row.watch_video_day
    };
    db.prepare('UPDATE role_profile_extra SET sundry_json=?,recommend_lv=?,pass_all_mission_at=?,watch_video_day=?,updated_at=? WHERE role_id=?')
      .run(next.sundry_json, next.recommend_lv, next.pass_all_mission_at, next.watch_video_day, stamp(), roleId);
    return { ...row, ...next };
  }

  function figureTable(kind) {
    return kind === 'head' ? tables?.FigureHead
      : kind === 'frame' ? tables?.FigureFrame
        : kind === 'title' ? tables?.FigureTitle
          : tables?.FigureChatBubble;
  }

  function figureRow(kind, tid) {
    return figureTable(kind)?.get?.(Number(tid)) ?? null;
  }

  function stableField(kind) {
    return kind === 'head' ? 'stable_head_info'
      : kind === 'frame' ? 'stable_frame_info'
        : kind === 'title' ? 'stable_title_info'
          : 'stable_bubble_info';
  }

  function stableOffset(kind) {
    return FIGURE_FAMILY_OFFSETS[kind] ?? 3000;
  }

  function stableBit(kind, tid) {
    return figureStableBit(kind, tid);
  }

  function limitListField(kind) {
    return kind === 'head' ? 'limit_head_list'
      : kind === 'frame' ? 'limit_frame_list'
        : kind === 'title' ? 'limit_title_list'
          : 'limit_bubble_list';
  }

  function inferFigureKind(tid) {
    const id = Number(tid);
    if (tables?.FigureHead?.has?.(id)) return 'head';
    if (tables?.FigureFrame?.has?.(id)) return 'frame';
    if (tables?.FigureTitle?.has?.(id)) return 'title';
    if (tables?.FigureChatBubble?.has?.(id)) return 'bubble';
    return null;
  }

  function figureKindFromType(figureType) {
    switch (Number(figureType)) {
      case 1: return 'head';
      case 2: return 'frame';
      case 3: return 'title';
      case 4:
      case 5: return 'bubble';
      default: return null;
    }
  }

  function stableBytes(role, kind) {
    return termBinary(role?.figure_have_info?.[stableField(kind)]) ?? Buffer.alloc(0);
  }

  function stableEntries(role, kind) {
    const rows = [];
    const bits = stableBytes(role, kind);
    for (const [tid, config] of figureTable(kind) ?? []) {
      if (!hasBit(bits, stableBit(kind, tid))) continue;
      rows.push({ tid: String(tid), expire_time: '0', is_red: config?.not_red !== true, level: 0 });
    }
    return rows;
  }

  function ownedFigure(db, roleId, role, kind, tid, model = null) {
    const id = Number(tid);
    const row = figureRow(kind, id);
    if (!row) return null;
    if (kind === 'head') {
      const defaultHead = Number(role?.figure_simple_info?.default_head ?? 0) || DEFAULT_FIGURE_HEAD;
      if (id === defaultHead || id === DEFAULT_FIGURE_HEAD) {
        return { tid: String(id), expire_time: '0', is_red: false, level: 0 };
      }
    }
    if (kind === 'frame' && id === DEFAULT_FIGURE_FRAME) {
      return { tid: String(id), expire_time: '0', is_red: false, level: 0 };
    }
    const stable = stableEntries(role, kind).find(entry => Number(entry.tid) === id);
    if (stable) return stable;
    const nowSec = currentSeconds();
    const limitRows = Array.isArray(role?.figure_have_info?.[limitListField(kind)])
      ? role.figure_have_info[limitListField(kind)]
      : [];
    const limited = limitRows.find(entry => {
      if (Number(entry?.tid) !== id) return false;
      const expireTime = Number(entry?.expire_time ?? 0);
      return expireTime === 0 || expireTime > nowSec;
    });
    if (limited) {
      return {
        tid: String(id),
        expire_time: String(limited.expire_time ?? '0'),
        is_red: Boolean(limited.is_red),
        level: Number(limited.level ?? 0)
      };
    }
    const stored = db.prepare('SELECT * FROM role_figure_items WHERE role_id=? AND kind=? AND tid=?').get(roleId, kind, id);
    if (stored) {
      const expireTime = Number(stored.expire_time ?? 0);
      if (expireTime === 0 || expireTime > nowSec) {
        return { tid: String(id), expire_time: String(stored.expire_time), is_red: stored.red === 1, level: 0 };
      }
    }
    const simpleField = kind === 'head' ? 'head_info'
      : kind === 'frame' ? 'frame_info'
        : kind === 'title' ? 'title_info'
          : 'new_chat_bubble';
    if (Number(role?.figure_simple_info?.[simpleField]?.tid ?? 0) === id) {
      return { tid: String(id), expire_time: '0', is_red: false, level: 0 };
    }
    if (kind === 'head') {
      const needLevel = Number(row.need_level ?? 0);
      if (needLevel > 0 && needLevel <= Number(role.level ?? 1)) {
        return { tid: String(id), expire_time: '0', is_red: false, level: 0 };
      }
      const styleTid = Number(row.style ?? 0);
      if (styleTid > 0 && model?.heroInfo?.hero_list?.some(hero => Number(hero.tid) === styleTid)) {
        return { tid: String(id), expire_time: '0', is_red: false, level: 0 };
      }
      const mod110 = model?.state?.modules?.value ? new Map(model.state.modules.value).get(110) : null;
      if (mod110 && styleTid > 0) {
        try {
          const slot = Array.isArray(mod110.value) ? mod110.value[0] : mod110;
          const fashion = codec.unpack('pb_fashion_data', rawBinary(slot));
          const ownedIds = new Set((fashion.info_list ?? []).map(entry => Number(entry?.id ?? 0)).filter(n => n > 0));
          for (const fashionId of ownedIds) {
            const cfg = tables?.Fashion?.get?.(fashionId);
            if (cfg && (Number(cfg.male_style) === styleTid || Number(cfg.female_style) === styleTid || Number(cfg.advance_style) === styleTid)) {
              return { tid: String(id), expire_time: '0', is_red: false, level: 0 };
            }
          }
        } catch {}
      }
    }
    return null;
  }

  function figureItems(db, roleId, role, kind) {
    const rows = new Map();
    for (const row of stableEntries(role, kind)) rows.set(Number(row.tid), row);
    for (const stored of db.prepare('SELECT * FROM role_figure_items WHERE role_id=? AND kind=? ORDER BY tid').all(roleId, kind)) {
      rows.set(Number(stored.tid), { tid: String(stored.tid), expire_time: String(stored.expire_time), is_red: stored.red === 1, level: 0 });
    }
    return [...rows.values()].sort((left, right) => Number(left.tid) - Number(right.tid));
  }

  function haveInfo(db, roleId, role) {
    return {
      stable_head_info: stableBytes(role, 'head'),
      stable_frame_info: stableBytes(role, 'frame'),
      stable_title_info: stableBytes(role, 'title'),
      limit_head_list: figureItems(db, roleId, role, 'head'),
      limit_frame_list: figureItems(db, roleId, role, 'frame'),
      limit_title_list: figureItems(db, roleId, role, 'title'),
      inactive_title_list: [],
      stable_head_red: Buffer.alloc(0),
      stable_frame_red: Buffer.alloc(0),
      stable_title_red: Buffer.alloc(0),
      stable_style_red: Buffer.alloc(0),
      stable_bubble_info: stableBytes(role, 'bubble'),
      limit_bubble_list: figureItems(db, roleId, role, 'bubble'),
      stable_bubble_red: Buffer.alloc(0)
    };
  }

  function recordSundry(input) {
    const map = termMap(input);
    const tid = map ? termInt(map.tid) : firstInt(input);
    if (tid === null || tid <= 0) throw new GameError(1, 'Invalid sundry tid');
    if (tables?.RoleSundry && !tables.RoleSundry.get(tid)) throw new GameError(1, 'Unknown sundry tid');
    const valueInt = map ? (termInt(map.value_int) ?? 0) : 0;
    const rawValue = map?.value_pb ?? null;
    const valueBuf = Buffer.isBuffer(rawValue) ? rawValue : (typeof rawValue === 'string' ? Buffer.from(rawValue, 'utf8') : Buffer.alloc(0));
    return store.transaction((model, db) => {
      const roleId = model.state.roleId;
      const row = extra(db, roleId);
      const sundry = sundryOf(row);
      const timeDay = Math.floor(currentSeconds() / DAY_SECONDS);
      sundry[String(tid)] = { value_int: valueInt, value_pb: valueBuf.toString('base64'), time_day: timeDay };
      writeExtra(db, roleId, { sundry });
      return {
        value: { tid, valueInt, timeDay, valueBytes: valueBuf.length },
        data: codec.pack('pb_role_sundry_item', { tid, value_int: valueInt, value_pb: valueBuf, time_day: timeDay })
      };
    });
  }

  function recordPassAllMission(input) {
    const list = properList(input);
    if (!list || list.length !== 0) throw new GameError(1, 'record_pass_all_mission requires an empty ETF list');
    return store.transaction((model, db) => {
      const roleId = model.state.roleId;
      const missionModule = new Map(model.state.modules.value).get(8);
      const missionBytes = rawBinary(missionModule?.value?.[0]);
      const mission = missionBytes.length ? codec.unpack('pb_mission', missionBytes) : null;
      const safeMissionId = Number(mission?.mission_id ?? 0);
      if (!Number.isSafeInteger(safeMissionId) || safeMissionId <= 0) {
        throw new GameError(5, 'Authoritative mission cursor is unavailable');
      }
      writeExtra(db, roleId, { pass_all_mission_at: currentSeconds() });
      audit(db, roleId, 'record_pass_all_mission', { recordedAt: currentSeconds(), safeMissionId });
      return { value: { recorded: true, safeMissionId }, data: Buffer.alloc(0) };
    });
  }

  function requestRoleList() {
    const detailed = store.inspect(db => db.prepare('SELECT role_id,profile_json FROM roles ORDER BY role_id LIMIT 32').all()
      .map(row => {
        const profile = JSON.parse(row.profile_json);
        return {
          role_id: String(row.role_id),
          level: String(profile.level ?? 1),
          name: profileName(profile),
          figure: Number(profile.figure_simple_info?.head_info?.tid ?? 0),
          privilege: 0
        };
      }));
    return { value: { roles: detailed.length }, data: codec.pack('pb_account_roles', { roles: detailed }) };
  }

  function setRecommendLevel(input) {
    const level = firstInt(input);
    if (level === null || level < 0 || level > maxRoleLevel()) throw new GameError(1, 'Invalid recommend level');
    return store.transaction((model, db) => {
      writeExtra(db, model.state.roleId, { recommend_lv: level });
      return { value: { recommendLv: level }, data: Buffer.alloc(0) };
    });
  }

  function setRoleNameCommand(input) {
    const config = changeNameConfig();
    const name = validateRoleName(firstText(input) ?? '', config);
    return store.transaction((model, db) => {
      const roleId = model.state.roleId;
      const taken = db.prepare('SELECT profile_json FROM roles WHERE role_id<>?').all(roleId)
        .some(row => profileName(JSON.parse(row.profile_json)) === name);
      if (taken) throw new GameError(420, 'Role name is already taken');
      const cost = [[Number(config.res), Number(config.res_count)]];
      const charged = consumeResources(model, cost, 301, { codec });
      setRoleName(model.role, name);
      model.role.set_name_times = Number(model.role.set_name_times ?? 0) + 1;
      return {
        value: { name, times: model.role.set_name_times },
        data: codec.pack('res_set_role_name', {
          nick_name: Buffer.from(name, 'utf8'),
          set_name_times: model.role.set_name_times,
          res: { changes: charged.changes, is_overflow: false }
        })
      };
    });
  }

  function randomRoleName() {
    const prefixes = [...(tables?.NamePrefix?.values?.() ?? [])].map(row => String(row?.text ?? '')).filter(Boolean);
    const suffixes = [...(tables?.NameSuffix?.values?.() ?? [])].map(row => String(row?.text ?? '')).filter(Boolean);
    const names = prefixes.flatMap(prefix => suffixes.map(suffix => prefix + suffix))
      .filter(name => [...name].length >= 1 && [...name].length <= Number(changeNameConfig().max_length ?? 6));
    if (!names.length) throw new GameError(5, 'Role name pool is not configured');
    const roleId = store.inspect(db => Number(db.prepare('SELECT role_id FROM roles LIMIT 1').get().role_id));
    const figure = ensureFigure(store.read().role);
    const index = (roleId + Number(figure.set_sex_times ?? 0) + Math.floor(now() / 1000)) % names.length;
    const name = names[index];
    return { value: { name }, etfTerm: new E.OtpErlangList([new E.OtpErlangBinary(Buffer.from(name, 'utf8'))], false) };
  }

  function levelReward() {
    return store.transaction((model, db) => {
      const role = model.role;
      const level = Number(role.level ?? 0);
      const claimed = Number(role.level_reward_record ?? 0);
      if (level <= claimed) throw new GameError(310, 'Level reward was already claimed');
      const items = [];
      for (let lv = claimed + 1; lv <= level; lv += 1) {
        const row = tables?.RoleLevel?.get?.(lv);
        const ids = Array.isArray(row?.reward_id) ? row.reward_id : [];
        const counts = Array.isArray(row?.reward_count) ? row.reward_count : [];
        ids.forEach((tid, index) => {
          const num = Number(counts[index] ?? 0);
          if (num > 0) items.push({ tid: Number(tid), num });
        });
      }
      const granted = items.length ? grantResources(model, awardPairs(items), tables) : { changes: [] };
      role.level_reward_record = level;
      return {
        value: { level, rewards: items.length, changes: granted.changes.length },
        data: codec.pack('res_get_level_reward', { res: { changes: granted.changes, is_overflow: false } })
      };
    });
  }

  function figureKindForTid(tid) {
    const id = Number(tid);
    if (figureRow('frame', id)) return 'frame';
    if (figureRow('title', id)) return 'title';
    if (figureRow('bubble', id)) return 'bubble';
    return 'head';
  }

  function figureTargetsFromInput(input) {
    const raw = termValue(input);
    if (Array.isArray(raw)) {
      const ints = raw.map(termInt).filter(value => value !== null);
      if (ints.length === 2 && ints[0] >= 0 && ints[0] <= 10 && ints[1] >= 100000) {
        return [ints[1]];
      }
      if (ints.length >= 2 && ints.some(value => value >= 100000)) {
        return ints.filter(value => value > 0);
      }
      if (ints.length >= 1) return [ints[0]];
      return [];
    }
    const single = firstInt(input);
    return single === null ? [] : [single];
  }

  function setFigure(input) {
    // Client RoleFigureMgr.ReqSetFigure sends ETF list [figureType, tid, isUnload]:
    //   figureType: 1=HEAD, 2=FRAME, 3=TITLE, 4/5=CHAT_BUBBLE
    // Also support legacy FG1 multi-slot [headTid, frameTid, ...] and single [tid] calls.
    const list = termArray(input);
    const first = list?.length ? termInt(list[0]) : null;
    const second = list && list.length >= 2 ? termInt(list[1]) : null;
    if (list && list.length >= 2 && first !== null && first >= 1 && first <= 5 && second !== null && second >= 0) {
      const kind = figureKindFromType(first);
      const tid = second;
      const isUnload = list.length >= 3 ? termBool(list[2]) : false;
      const unload = isUnload || tid === 0;
      return store.transaction((model, db) => {
        const figure = ensureFigure(model.role);
        const roleId = model.state.roleId;
        if (unload) {
          if (kind === 'head') {
            const fallbackHead = Number(figure.default_head ?? 0) || DEFAULT_FIGURE_HEAD;
            figure.head_info = { tid: String(fallbackHead), expire_time: '0', is_red: false, level: 0 };
          } else if (kind === 'frame') {
            figure.frame_info = { tid: String(DEFAULT_FIGURE_FRAME), expire_time: '0', is_red: false, level: 0 };
          } else if (kind === 'title') {
            delete figure.title_info;
          } else if (kind === 'bubble') {
            delete figure.new_chat_bubble;
            figure.chat_bubble = '0';
          }
        } else {
          const entry = ownedFigure(db, roleId, model.role, kind, tid, model);
          if (!entry) throw new GameError(420, 'Figure is not owned');
          if (kind === 'head') figure.head_info = entry;
          else if (kind === 'frame') figure.frame_info = entry;
          else if (kind === 'title') figure.title_info = entry;
          else if (kind === 'bubble') {
            figure.new_chat_bubble = entry;
            figure.chat_bubble = String(tid);
          }
        }
        sanitizeFigureSimple(figure, { ensureDefaults: true });
        return { value: { kind, tid, unload }, data: codec.pack('pb_figure_simple_info', figure) };
      });
    }

    const targets = figureTargetsFromInput(input);
    if (!targets.length || targets.some(tid => tid < 0)) throw new GameError(1, 'Invalid figure tid');
    return store.transaction((model, db) => {
      const figure = ensureFigure(model.role);
      if (targets.length === 1 && targets[0] === 0) {
        const fallbackHead = Number(figure.default_head ?? 0) || DEFAULT_FIGURE_HEAD;
        figure.head_info = { tid: String(fallbackHead), expire_time: '0', is_red: false, level: 0 };
        sanitizeFigureSimple(figure, { ensureDefaults: true });
        return { value: { tid: 0, unload: true }, data: codec.pack('pb_figure_simple_info', figure) };
      }
      let lastKind = 'head';
      for (const tid of targets) {
        const kind = inferFigureKind(tid) ?? figureKindForTid(tid);
        const entry = ownedFigure(db, model.state.roleId, model.role, kind, tid, model);
        if (!entry) throw new GameError(420, 'Figure is not owned');
        if (kind === 'frame') figure.frame_info = entry;
        else if (kind === 'title') figure.title_info = entry;
        else if (kind === 'bubble') {
          figure.new_chat_bubble = entry;
          figure.chat_bubble = String(tid);
        } else figure.head_info = entry;
        lastKind = kind;
      }
      sanitizeFigureSimple(figure, { ensureDefaults: true });
      return { value: { tid: targets.at(-1), tids: targets, kind: lastKind }, data: codec.pack('pb_figure_simple_info', figure) };
    });
  }

  function activeTitle(input) {
    const tid = firstInt(input);
    if (tid === null || tid <= 0) throw new GameError(1, 'Invalid title tid');
    return store.transaction((model, db) => {
      const roleId = model.state.roleId;
      const entry = ownedFigure(db, roleId, model.role, 'title', tid);
      if (!entry) throw new GameError(420, 'Title is not owned');
      const stored = db.prepare('SELECT * FROM role_figure_items WHERE role_id=? AND kind=? AND tid=?').get(roleId, 'title', tid);
      const figure = ensureFigure(model.role);
      figure.title_info = entry;
      if (stored?.red) db.prepare('UPDATE role_figure_items SET red=0 WHERE role_id=? AND kind=? AND tid=?').run(roleId, 'title', tid);
      return {
        value: { tid },
        data: codec.pack('pb_active_title_req_back', { simple_info: figure, have_info: haveInfo(db, roleId, model.role) })
      };
    });
  }

  function roleTitleAttr() {
    return store.transaction(model => {
      const figure = ensureFigure(model.role);
      const tid = Number(figure.title_info?.tid ?? 0);
      const row = tables?.FigureTitle?.get?.(tid) ?? null;
      const attrs = Array.isArray(row?.attrs) ? row.attrs : [];
      model.state.roleTitleAttr = { tid, attrs, hero_attrs: row?.hero_attrs ?? [], computed_at: currentSeconds() };
      return { value: { tid, attrs: attrs.length }, data: Buffer.alloc(0) };
    });
  }

  function checkSameName(input) {
    const name = validateRoleName(firstText(input) ?? '', changeNameConfig());
    const exists = store.inspect(db => db.prepare('SELECT profile_json FROM roles').all()
      .some(row => profileName(JSON.parse(row.profile_json)) === name));
    return { value: { name, exists, available: !exists }, etfTerm: !exists };
  }

  function refreshFigureRed(input) {
    const requestedTypes = intList(input);
    return store.transaction((model, db) => {
      const roleId = model.state.roleId;
      db.prepare('UPDATE role_figure_items SET red=0 WHERE role_id=?').run(roleId);
      model.role.figure_have_info ??= {};
      const redFields = requestedTypes.length
        ? requestedTypes.map(type => (
          type === 1 ? 'stable_head_red'
            : type === 2 ? 'stable_frame_red'
              : type === 3 ? 'stable_title_red'
                : type === 4 ? 'stable_style_red'
                  : type === 5 ? 'stable_bubble_red'
                    : null
        )).filter(Boolean)
        : ['stable_head_red', 'stable_frame_red', 'stable_title_red', 'stable_style_red', 'stable_bubble_red'];
      for (const field of redFields) model.role.figure_have_info[field] = '';
      return { value: { roleId }, data: codec.pack('pb_figure_have_info', haveInfo(db, roleId, model.role)) };
    });
  }

  function setFigureSex(input) {
    const sex = firstInt(input);
    if (sex !== 1 && sex !== 2) throw new GameError(1, 'Invalid figure sex');
    return store.transaction(model => {
      const figure = ensureFigure(model.role);
      figure.sex = sex;
      figure.set_sex_times = Number(figure.set_sex_times ?? 0) + 1;
      return {
        value: { sex, times: figure.set_sex_times },
        data: codec.pack('pb_res_to_client', { changes: [], is_overflow: false })
      };
    });
  }

  function isConfiguredStyle(style) {
    if (style === 0 || heroTables?.Hero?.has?.(style) === true || tables?.FigureHead?.get?.(style) != null || tables?.Skin?.get?.(style) != null) {
      return true;
    }
    for (const row of tables?.FigureHead?.values?.() ?? []) {
      if (Number(row?.style) === style) return true;
    }
    for (const row of tables?.Fashion?.values?.() ?? []) {
      if (
        Number(row?.male_style) === style
        || Number(row?.female_style) === style
        || Number(row?.advance_style) === style
      ) return true;
    }
    return false;
  }

  function setFigureStyle(input) {
    const style = firstInt(input);
    if (style === null || style < 0) throw new GameError(1, 'Invalid figure style');
    if (!isConfiguredStyle(style)) throw new GameError(420, 'Figure style is not configured');
    return store.transaction(model => {
      ensureFigure(model.role).style_id = String(style);
      return { value: { style }, data: Buffer.alloc(0) };
    });
  }

  function setRoleNameSex(input) {
    const list = termArray(input) ?? [];
    const config = changeNameConfig();
    const name = validateRoleName(textList(list[0]).join('') || firstText(input) || '', config);
    const sex = termInt(list[1]);
    if (sex !== 1 && sex !== 2) throw new GameError(1, 'Invalid figure sex');
    return store.transaction((model, db) => {
      const roleId = model.state.roleId;
      const taken = db.prepare('SELECT profile_json FROM roles WHERE role_id<>?').all(roleId)
        .some(row => profileName(JSON.parse(row.profile_json)) === name);
      if (taken) throw new GameError(420, 'Role name is already taken');
      const charged = consumeResources(model, [[Number(config.res), Number(config.res_count)]], 301, { codec });
      setRoleName(model.role, name);
      model.role.set_name_times = Number(model.role.set_name_times ?? 0) + 1;
      const figure = ensureFigure(model.role);
      figure.sex = sex;
      figure.set_sex_times = Number(figure.set_sex_times ?? 0) + 1;
      return {
        value: { name, sex },
        data: codec.pack('res_set_role_name_sex', {
          nick_name: Buffer.from(name, 'utf8'),
          set_name_times: model.role.set_name_times,
          res: { changes: charged.changes, is_overflow: false },
          simple_info: figure
        })
      };
    });
  }

  function rankRow(rank) {
    return tables?.FigureRank?.get?.(Number(rank)) ?? null;
  }

  let cachedTacticsTables = null;
  function tacticsTablesSafe() {
    if (cachedTacticsTables !== null) return cachedTacticsTables;
    try { cachedTacticsTables = readTacticsTables(); } catch { cachedTacticsTables = false; }
    return cachedTacticsTables;
  }

  function globalLineupAttrs(model) {
    const attrs = new Map();
    const addPair = (key, value) => {
      const k = Number(key), v = Number(value);
      if (Number.isSafeInteger(k) && k > 0 && Number.isFinite(v) && v !== 0) {
        attrs.set(k, (attrs.get(k) ?? 0) + v);
      }
    };
    const rank = Number(model?.role?.figure_simple_info?.rank ?? 0);
    const rankCfg = rank > 0 ? rankRow(rank) : null;
    for (const pair of rankCfg?.attrs ?? []) {
      if (Array.isArray(pair) && pair.length >= 2) addPair(pair[0], pair[1]);
    }
    const tTables = tacticsTablesSafe();
    if (tTables) {
      try {
        const state = readTacticsState({ model, codec, tables: tTables });
        for (const [nodeTid, level] of state.levels) {
          if (level <= 0) continue;
          const node = tTables.nodeForTid(nodeTid);
          if (!node) continue;
          for (let lv = 1; lv <= level; lv++) {
            const attrRow = tTables.attrForTid(node.levelAttrs[lv - 1]);
            for (const pair of attrRow?.attrs ?? []) {
              if (Array.isArray(pair) && pair.length >= 2) addPair(pair[0], pair[1]);
            }
          }
        }
      } catch {}
    }
    return attrs;
  }

  function lineupPower(model) {
    const info = buildLineupAttrInfo({
      model, lineupType: 1, heroTables, attributeTables, globalAttrs: globalLineupAttrs(model), codec
    });
    return String(info.lineup_attr?.lineup_power ?? '0');
  }

  function currentPower(model) {
    const saved = model.state.rolePower;
    const live = Number(lineupPower(model) ?? 0);
    // Current rank gates read live power after a configuration change, and fall back
    // to max(saved, live) when 1314 refreshPower has not yet been called.
    if (saved && (saved.hero_number_version ?? 0) !== heroNumberVersion()) return String(live);
    const savedNum = Number(saved?.power ?? 0);
    return String(Math.max(Number.isSafeInteger(savedNum) ? savedNum : 0, Number.isSafeInteger(live) ? live : 0));
  }

  function upRank() {
    return store.transaction(model => {
      const figure = ensureFigure(model.role);
      const current = Number(figure.rank ?? 0);
      const next = rankRow(current + 1);
      if (!next) throw new GameError(5, 'Role rank configuration is missing');
      // Client RoleFigureMgr.ReqUpRank (P41) -> CheckUpLevelCondition(curRank) (P70):
      // rank 0 -> 1 is initial activation (no cost/gate); for curRank > 0, level/power/item
      // requirements come from RoleTable.FigureRank(curRank) (e.g. rank 1 -> 2 uses tid=1).
      const req = current > 0 ? rankRow(current) : null;
      if (req && Number(model.role.level ?? 0) < Number(req.level ?? 0)) {
        throw new GameError(430, 'Role level is too low for the next rank');
      }
      const power = Number(currentPower(model));
      const { bits: rankBits } = migrateLegacyRankAwardBits(model.role);
      const powerMilestoneClaimed = current > 0 && hasBit(rankBits, current * 2);
      if (req && !powerMilestoneClaimed && (!Number.isSafeInteger(power) || power < Number(req.power ?? 0))) {
        throw new GameError(431, 'Role power is too low for the next rank');
      }
      const item = Number(req?.item ?? 0);
      const count = Number(req?.item_count ?? 0);
      let consumed = { changes: [] };
      if (count > 0) {
        const resource = model.resources.get(String(item));
        if (!resource || Number(resource.num ?? 0) < count) throw new GameError(301, 'Insufficient role rank item');
        consumed = consumeResources(model, [[item, count]], 301, { codec });
      }
      figure.rank = current + 1;
      return {
        value: { rank: figure.rank, item, count, changes: consumed.changes },
        data: codec.pack('pb_role_figure_up_back', {
          leader_equips_forge_data: { lv: 0, exp: 0, wish: 0 },
          res: { changes: consumed.changes, is_overflow: false }
        })
      };
    });
  }

  function migrateLegacyRankAwardBits(role) {
    const figure = ensureFigure(role);
    const have = role.figure_have_info;
    const legacy = termBinary(have?.rank_award_bin);
    let bits = termBinary(figure.rank_award_bin) ?? Buffer.alloc(0);
    let migrated = false;
    if (legacy && legacy.length) {
      for (let bit = 1; bit < legacy.length * 8; bit++) {
        if (!hasBit(legacy, bit)) continue;
        // Legacy bug wrote valid bits (rank*2-1 / rank*2) into figure_have_info.rank_award_bin.
        // Copy directly to figure_simple_info.rank_award_bin without shifting.
        bits = setBit(bits, bit);
      }
      figure.rank_award_bin = bits.toString('base64');
      delete have.rank_award_bin;
      migrated = true;
    }
    // Repair RR1 off-by-one shift where RoleFigureReqTagType was misread as LEVEL=1/POWER=2,
    // writing bits rank*2 / rank*2+1 (leaving bit 1 unset and setting impossible bit rank*2+1).
    const rank = Number(figure.rank ?? 0);
    if (rank > 0 && bits.length && !hasBit(bits, 1) && hasBit(bits, rank * 2 + 1)) {
      let repaired = Buffer.alloc(0);
      for (let bit = 2; bit < bits.length * 8; bit++) {
        if (hasBit(bits, bit)) repaired = setBit(repaired, bit - 1);
      }
      bits = repaired;
      figure.rank_award_bin = bits.toString('base64');
      migrated = true;
    }
    return { bits, migrated };
  }

  function rankAward(input = null) {
    const tagType = firstInt(input);
    // Client RoleFigureMgr.lua.bin root: RoleFigureReqTagType = { LEVEL = 0, POWER = 1 }
    if (tagType !== null && tagType !== 0 && tagType !== 1) {
      throw new GameError(1, `Invalid role rank award tag type: ${tagType}`);
    }
    const wantLevel = tagType === null || tagType === 0;
    const wantPower = tagType === null || tagType === 1;
    return store.transaction(model => {
      const figure = ensureFigure(model.role);
      const rank = Number(figure.rank ?? 0);
      const row = rankRow(rank);
      if (!row) throw new GameError(5, 'Role rank configuration is missing');
      let { bits } = migrateLegacyRankAwardBits(model.role);
      // RoleFigureMgr.GetRankAwardIsGot (P63): bit = cfg.tid * 2 + (tagType - 1)
      // RoleFigureReqTagType.LEVEL = 0 => rank * 2 - 1 (rank 1 => bit 1)
      // RoleFigureReqTagType.POWER = 1 => rank * 2     (rank 1 => bit 2)
      const levelBit = rank * 2 - 1;
      const powerBit = rank * 2;
      const awards = [];
      const levelAward = Number(row.level_award ?? 0), levelAwardNum = Number(row.level_award_num ?? 0);
      const powerAward = Number(row.power_award ?? 0), powerAwardNum = Number(row.power_award_num ?? 0);
      const levelEligible = levelAward > 0 && levelAwardNum > 0
        && Number(model.role.level ?? 0) >= Number(row.level ?? 0)
        && !hasBit(bits, levelBit);
      const serverPower = Number(currentPower(model));
      // Server attribute-service only sums a subset of client PowerCalculator
      // subsystems (missing Equip/Pet/Elves/WarRune/FantasyEquip/SourcePoint/
      // Handbook/Fashion/Cabin/Homeland), so serverPower systematically lags
      // behind real client power at mid/late ranks (e.g. rank 5: 922k vs 1.2M).
      // The client only enables and sends 1313(POWER=1) when its full power has
      // crossed FigureRank[rank].power, and powerBit is strictly one-time per
      // rank. Accept explicit POWER requests whenever serverPower > 0.
      const powerEligible = powerAward > 0 && powerAwardNum > 0
        && !hasBit(bits, powerBit)
        && (serverPower >= Number(row.power ?? 0) || (tagType === 1 && serverPower > 0));
      if (wantLevel && levelEligible) {
        awards.push([levelAward, levelAwardNum]);
        bits = setBit(bits, levelBit);
      }
      if (wantPower && powerEligible) {
        awards.push([powerAward, powerAwardNum]);
        bits = setBit(bits, powerBit);
      }
      // Fallback: if the requested tag's bit was already claimed (yielding no
      // award) while the sibling tag for the current rank is eligible and
      // unclaimed, grant that eligible award so the client red dot clears.
      if (!awards.length && tagType === 0 && hasBit(bits, levelBit) && powerEligible) {
        awards.push([powerAward, powerAwardNum]);
        bits = setBit(bits, powerBit);
      } else if (!awards.length && tagType === 1 && hasBit(bits, powerBit) && levelEligible) {
        awards.push([levelAward, levelAwardNum]);
        bits = setBit(bits, levelBit);
      }
      figure.rank_award_bin = bits.toString('base64');
      const granted = awards.length ? grantResources(model, awards, tables, { codec }) : { changes: [] };
      return {
        value: { rank, tagType, changes: granted.changes.length },
        data: codec.pack('pb_role_figure_rank_award_back', {
          rank_award_bin: bits,
          res: { changes: granted.changes, is_overflow: false }
        })
      };
    });
  }

  function refreshPower() {
    return store.transaction(model => {
      const power = lineupPower(model);
      model.state.rolePower = { lineup_type: 1, power, computed_at: currentSeconds(), hero_number_version: heroNumberVersion() };
      return { value: { power }, data: Buffer.alloc(0) };
    });
  }

  function setChatBubble(input) {
    const tid = firstInt(input);
    if (tid === null || tid < 0) throw new GameError(1, 'Invalid chat bubble tid');
    return store.transaction((model, db) => {
      const figure = ensureFigure(model.role);
      if (tid === 0) {
        delete figure.new_chat_bubble;
        figure.chat_bubble = '0';
      } else {
        const entry = ownedFigure(db, model.state.roleId, model.role, 'bubble', tid);
        if (!entry) throw new GameError(420, 'Chat bubble is not owned');
        figure.new_chat_bubble = entry;
        figure.chat_bubble = String(tid);
      }
      sanitizeFigureSimple(figure, { ensureDefaults: true });
      return { value: { tid }, etfTerm: tid };
    });
  }

  function watchVideoAward() {
    return store.transaction((model, db) => {
      const roleId = model.state.roleId;
      const dayKey = stamp().slice(0, 10);
      const row = extra(db, roleId);
      if (row.watch_video_day === dayKey) throw new GameError(310, 'Video award was already claimed today');
      const awards = Array.isArray(tables?.WatchVideoAward?.get?.(1)?.reward) ? tables.WatchVideoAward.get(1).reward : [];
      if (!awards.length) throw new GameError(5, 'Video award configuration is missing');
      const granted = grantResources(model, awardPairs(awards), tables);
      writeExtra(db, roleId, { watch_video_day: dayKey });
      return {
        value: { day: dayKey, changes: granted.changes.length },
        data: codec.pack('pb_res_to_client', { changes: granted.changes, is_overflow: false })
      };
    });
  }

  function moduleBytes(model, moduleId, slot = null) {
    const module = new Map(model.state.modules.value).get(Number(moduleId));
    const target = slot === null ? module : module?.value?.[slot];
    return target ? rawBinary(target) : null;
  }

  function decodeModule(model, moduleId, slot, schema, fallback) {
    const bytes = moduleBytes(model, moduleId, slot);
    if (bytes === null || bytes.length === 0) return structuredClone(fallback);
    return codec.unpack(schema, bytes);
  }

  async function playerDataBlock(targetModel, db, typeId, blockId) {
    if (!targetModel) return null;
    const block = tables?.PlayerDataBlock?.get?.(blockId);
    if (!block) return null;
    const type = tables?.PlayerDataType?.get?.(typeId);
    if (type && !(type.block ?? []).map(Number).includes(Number(blockId))) return null;
    if (!type) {
      const func = tables?.PlayerDataFunc?.get?.(typeId);
      const lineups = (block.line_up ?? []).map(Number);
      if (!func || !lineups.some(lineup => (func.lineup ?? []).map(Number).includes(lineup))) return null;
    }

    if (block.is_pb) {
      if (block.pb_struct_type === 'pb_player_lineup') {
        const allowedLineupTypes = (block.line_up ?? []).map(Number).filter(value => Number.isSafeInteger(value) && value > 0);
        const allowedSet = new Set(allowedLineupTypes);
        const existing = (targetModel.playLineups ?? []).filter(lineup => allowedSet.has(Number(lineup?.type)));
        const existingTypes = new Set(existing.map(lineup => Number(lineup?.type)));
        const mainLineup = (targetModel.playLineups ?? []).find(lineup => Number(lineup?.type) === 1) ?? (targetModel.playLineups ?? [])[0] ?? null;
        const lineupList = [...existing];
        if (mainLineup) {
          for (const requestedType of allowedLineupTypes) {
            if (!existingTypes.has(requestedType)) {
              lineupList.push({ ...structuredClone(mainLineup), type: requestedType });
            }
          }
        }
        return codec.pack('pb_player_lineup', {
          hero_list: targetModel.heroInfo?.hero_list ?? [], lineup_list: lineupList
        });
      }
      switch (Number(blockId)) {
        case 1:
          return codec.pack('pb_player_info', {
            id: String(targetModel.state.roleId), server_id: Number(targetModel.state.serverId),
            name: Buffer.from(roleName(targetModel.role), 'utf8'), level: Number(targetModel.role.level ?? 1),
            figure_simple_info: ensureFigure(targetModel.role)
          });
        case 2: {
          const guildLogin = decodeModule(targetModel, 24, null, 'pb_res_guild_login', { guild_applies: [] });
          return codec.pack('pb_player_guild', guildLogin.guild ?? {});
        }
        case 4: {
          const loginTime = decodeModule(targetModel, 1, 2, 'pb_login_time', {});
          return codec.pack('pb_player_login', {
            last_login_time: Number(loginTime.last_login ?? currentSeconds()),
            last_logout_time: Number(loginTime.last_logout ?? currentSeconds() - 1),
            maybe_online: true
          });
        }
        case 7: {
          const artifact = decodeModule(targetModel, 50, 0, 'pb_artifact_info', { artifact_list: [], skill_list: [] });
          return codec.pack('pb_player_artifact', {
            artifact_list: artifact.artifact_list ?? [], tid_list: artifact.skill_list ?? []
          });
        }
        case 12: {
          const skin = decodeModule(targetModel, 65, 0, 'pb_skin_info', { skin_list: [] });
          return codec.pack('pb_skin_block', { skin_list: skin.skin_list ?? [] });
        }
        case 13: {
          const info = haveInfo(db, targetModel.state.roleId, targetModel.role);
          return codec.pack('pb_role_figure_block', {
            stable_title_info: info.stable_title_info,
            limit_title_list: info.limit_title_list
          });
        }
        case 16: {
          const lineupType = Number((block.line_up ?? [])[0] ?? 1);
          return codec.pack('pb_attr_lineup_all_info', buildLineupAttrInfo({ model: targetModel, lineupType, heroTables, attributeTables, codec }));
        }
        case 20: {
          let rank = 0;
          try {
            const row = db.prepare('SELECT rank FROM swap_arena_state WHERE role_id=?').get(targetModel.state.roleId);
            rank = Number(row?.rank ?? 0);
          } catch {}
          return codec.pack('pb_swap_arena_role_brief', { rank });
        }
        case 21:
          return moduleBytes(targetModel, 10, 3) ?? codec.pack('pb_hero_all_handbook_record', { records: [], own_rev: Buffer.alloc(0) });
        case 22:
          return moduleBytes(targetModel, 10, 4) ?? codec.pack('pb_role_hero_favour', {});
        default:
          return null;
      }
    }

    if (block.pb_struct_type === 'binary') {
      return moduleBytes(targetModel, 35, null);
    }
    let value = null;
    if (Number(blockId) === 5) {
      const mission = decodeModule(targetModel, 8, 0, 'pb_mission', {});
      value = Number(mission.mission_id ?? 0);
    }
    if (Number(blockId) === 6) {
      let layer = 0;
      try {
        const row = db.prepare('SELECT max_layer FROM peak_tower_state WHERE role_id=?').get(targetModel.state.roleId);
        layer = Number(row?.max_layer ?? 0);
      } catch {}
      value = Math.max(0, layer);
    }
    if (Number(blockId) === 24) {
      const fashion = decodeModule(targetModel, 110, null, 'pb_fashion_data', { cur_id: 0, info_list: [] });
      value = Number(fashion.cur_id ?? 0);
    }
    if (!Number.isSafeInteger(value) || value < 0) return null;
    return encodeEtf(value);
  }

  async function playerData(request) {
    const typeId = Number(request?.type ?? 0);
    const items = Array.isArray(request?.item_list) ? request.item_list : [];
    if (!items.length) throw new GameError(1, 'Player data request has no items');
    const model = store.read();
    const db = store.inspect(value => value);
    const localRoleId = String(model.state.roleId);
    const targetCache = new Map([[localRoleId, model]]);
    const resolveTargetModel = id => {
      if (targetCache.has(id)) return targetCache.get(id);
      const numericId = Number(id);
      let loaded = null;
      if (Number.isSafeInteger(numericId) && numericId > 0) {
        try {
          const exists = db.prepare('SELECT 1 FROM roles WHERE role_id=?').get(numericId);
          if (exists) loaded = store.read(numericId);
        } catch {}
      }
      targetCache.set(id, loaded);
      return loaded;
    };
    const itemList = [];
    for (const item of items.slice(0, 64)) {
      const id = String(item?.id ?? '0');
      const targetModel = resolveTargetModel(id);
      const requested = [...new Set((item?.block_id_list ?? []).map(Number).filter(value => Number.isSafeInteger(value)))];
      const blockList = [];
      for (const blockId of requested) {
        const bytes = await playerDataBlock(targetModel, db, typeId, blockId);
        if (bytes !== null) blockList.push({ block_id: blockId, block_bin: Buffer.from(bytes) });
      }
      itemList.push({ id, block_list: blockList });
    }
    log({ event: 'player_data_requested', type: typeId, items: itemList.length, localRoleId, blocks: itemList.reduce((sum, item) => sum + item.block_list.length, 0) });
    return { value: { type: typeId, items: itemList.length }, data: codec.pack('pb_function_cache_back', { item_list: itemList }) };
  }

  function saveRedDots(request) {
    return store.transaction((model, db) => {
      const roleId = model.state.roleId;
      const nowStamp = stamp();
      const upsert = db.prepare('INSERT OR REPLACE INTO role_red_dots (role_id,path_key,state,show_count,extra_bin,updated_at) VALUES (?,?,?,?,?,?)');
      const changes = Array.isArray(request?.to_add_or_change_list) ? request.to_add_or_change_list : [];
      for (const entry of changes) {
        const path = termBinary(entry?.path_bin);
        if (!path?.length) throw new GameError(1, 'Red dot path is required');
        const key = path.toString('base64');
        const extra = termBinary(entry.extra) ?? Buffer.alloc(0);
        upsert.run(roleId, key, entry.state ? 1 : 0, Number(entry.show_count ?? 0), extra, nowStamp);
      }
      const deletions = Array.isArray(request?.to_del_list) ? request.to_del_list : [];
      const remove = db.prepare('DELETE FROM role_red_dots WHERE role_id=? AND path_key=?');
      for (const entry of deletions) {
        const text = termText(entry);
        if (!text) continue;
        const keys = new Set([Buffer.from(text, 'utf8').toString('base64')]);
        if (/^[A-Za-z0-9+/]+={0,2}$/.test(text) && text.length % 4 === 0) {
          const decoded = Buffer.from(text, 'base64');
          if (decoded.toString('base64') === text) keys.add(text);
        }
        for (const key of keys) remove.run(roleId, key);
      }
      return { value: { saved: changes.length, deleted: deletions.length }, data: null };
    });
  }

  async function loginRedDots() {
    const model = store.read();
    const rows = store.inspect(db => db.prepare('SELECT * FROM role_red_dots WHERE role_id=? ORDER BY path_key').all(model.state.roleId));
    // RedDotMgr.LoginParse stores this module verbatim and
    // RedDotSaveCacheInit iterates it with ipairs; therefore module 4 is an
    // ETF list of single_red_info binaries, not an all_saved_red protobuf.
    return encodeEtf(rows.map(row => binary(codec.pack('single_red_info', {
        state: row.state === 1,
        path_bin: Buffer.from(row.path_key, 'base64'),
        show_count: Number(row.show_count ?? 0),
        extra: termBinary(row.extra_bin) ?? Buffer.alloc(0)
      }))));
  }

  function clientLog(input) {
    const map = termMap(input);
    const description = map
      ? String(termText(map.desc) ?? termText(map.description) ?? JSON.stringify(Object.keys(map)))
      : String(firstText(input) ?? JSON.stringify(input ?? null));
    return store.transaction((model, db) => {
      db.prepare('INSERT INTO client_diagnostic_logs (role_id,day_count,description,payload_json,created_at) VALUES (?,?,?,?,?)')
        .run(model.state.roleId, Number(map?.day_count ?? 0), description.slice(0, 4000), JSON.stringify({ command: 78901 }), stamp());
      return { value: { stored: true, bytes: description.length }, data: null };
    });
  }

  function channelPush(request) {
    const messageId = Number(request?.message_id ?? 0);
    if (!Number.isSafeInteger(messageId) || messageId <= 0) throw new GameError(1, 'Invalid channel push message id');
    const isOpen = Boolean(request?.is_open);
    return store.transaction((model, db) => {
      db.prepare('INSERT OR REPLACE INTO role_channel_push (role_id,message_id,is_open,updated_at) VALUES (?,?,?,?)')
        .run(model.state.roleId, messageId, isOpen ? 1 : 0, stamp());
      return { value: { messageId, isOpen }, data: null };
    });
  }

  function loginChannelPush() {
    const model = store.read();
    const module = new Map(model.state.modules.value).get(173);
    const bytes = module ? rawBinary(module) : Buffer.alloc(0);
    const data = bytes.length ? codec.unpack('pb_channel_push_param', bytes) : {};
    data.open_list = store.inspect(db => db.prepare('SELECT message_id,is_open FROM role_channel_push WHERE role_id=? ORDER BY message_id').all(model.state.roleId))
      .map(row => ({ message_id: Number(row.message_id), is_open: row.is_open === 1 }));
    return codec.pack('pb_channel_push_param', data);
  }

  async function gmCommand(input) {
    if (!gmEnabled()) throw new GameError(403, 'GM commands are disabled');
    const map = termMap(input) ?? {};
    const command = String(map.command ?? map.cmd ?? termText(input) ?? 'status');
    const args = map.args && typeof map.args === 'object' ? map.args : map;
    const result = store.transaction((model, db) => {
      const roleId = model.state.roleId;
      let value;
      if (command === 'status') {
        value = {
          role_id: roleId,
          level: Number(model.role.level ?? 0),
          name: roleName(model.role),
          power: currentPower(model)
        };
      } else if (command === 'grant') {
        const tid = Number(args.tid ?? 0);
        const num = Number(args.num ?? 0);
        if (!Number.isSafeInteger(tid) || tid <= 0 || !Number.isSafeInteger(num) || num <= 0) {
          throw new GameError(1, 'GM grant requires tid and num');
        }
        const granted = grantResources(model, awardPairs([{ tid, num }]), tables);
        value = { granted: granted.changes.length, tid, num };
      } else if (command === 'set_level') {
        const level = Number(args.level ?? 0);
        if (!Number.isSafeInteger(level) || level < 1 || level > maxRoleLevel()) throw new GameError(1, 'Invalid GM level');
        model.role.level = level;
        value = { level };
      } else if (command === 'grant_figure') {
        const kind = String(args.kind ?? '');
        const tid = Number(args.tid ?? 0);
        if (!['head', 'frame', 'title', 'bubble'].includes(kind) || !figureRow(kind, tid)) {
          throw new GameError(1, 'GM figure grant requires a configured kind and tid');
        }
        db.prepare('INSERT OR REPLACE INTO role_figure_items (role_id,kind,tid,expire_time,red,source,created_at) VALUES (?,?,?,?,?,?,?)')
          .run(roleId, kind, tid, Number(args.expire_time ?? 0), 1, 'gm', stamp());
        value = { kind, tid };
      } else {
        throw new GameError(1, 'Unsupported GM command');
      }
      audit(db, roleId, command, value);
      return value;
    });
    const term = new E.OtpErlangMap(new Map(Object.entries(result).map(([key, value]) => [
      new E.OtpErlangBinary(Buffer.from(key, 'utf8')),
      typeof value === 'number' || typeof value === 'boolean' ? value : new E.OtpErlangBinary(Buffer.from(String(value), 'utf8'))
    ])));
    log({ event: 'gm_command_committed', command });
    return { value: result, etfTerm: term };
  }

  async function execute(type, context = {}) {
    const command = Number(type);
    switch (command) {
      case 10: return gmCommand(context.etf);
      case 104: return recordSundry(context.etf);
      case 105: return recordPassAllMission(context.etf);
      case 106: return requestRoleList();
      case 109:
        log({ event: 'role_net_checked', type: command });
        // req_ensure_net_ok is the final connectivity gate after hall
        // initialization. Returning null data suppressed the reply entirely,
        // leaving the client spinner waiting for seq 18. An empty frame is the
        // successful application-level acknowledgement for this ETF command.
        return { value: { ok: true }, data: Buffer.alloc(0) };
      case 110: return setRecommendLevel(context.etf);
      case 111: return tutorialSkip.check();
      case 112: return tutorialSkip.skip();
      case 161: return playerData(context.request);
      case 1301: return setRoleNameCommand(context.etf);
      case 1302: return randomRoleName();
      case 1303: return levelReward();
      case 1304: return setFigure(context.etf);
      case 1305: return activeTitle(context.etf);
      case 1306: return roleTitleAttr();
      case 1307: return checkSameName(context.etf);
      case 1308: return refreshFigureRed(context.etf);
      case 1309: return setFigureSex(context.etf);
      case 1310: return setFigureStyle(context.etf);
      case 1311: return setRoleNameSex(context.etf);
      case 1312: return upRank();
      case 1313: return rankAward(context.etf);
      case 1314: return refreshPower();
      case 1315: return setChatBubble(context.etf);
      case 1317: return watchVideoAward();
      case 39001: return saveRedDots(context.request);
      case 78901: return clientLog(context.etf);
      case 98201: return channelPush(context.request);
      default: throw new GameError(1, 'Unsupported role command');
    }
  }

  function ensureLoginState() {
    return store.transaction((model, db) => {
      model.role.figure_have_info ??= {};
      const have = model.role.figure_have_info;
      let changed = false;

      // Repair legacy chat-bubble bits written with offset 3000 instead of 4000
      // (e.g. bubble 400108 stored at bit 1001 instead of bit 1).
      const rawBubble = stableBytes(model.role, 'bubble');
      if (rawBubble.length * 8 > 1000) {
        let repaired = Buffer.alloc(0);
        let migrated = false;
        for (let bit = 0; bit < rawBubble.length * 8; bit++) {
          if (!hasBit(rawBubble, bit)) continue;
          if (bit >= 1000 && bit < 2000) {
            repaired = setBit(repaired, bit - 1000);
            migrated = true;
          } else {
            repaired = setBit(repaired, bit);
          }
        }
        if (migrated) {
          have.stable_bubble_info = repaired.toString('base64');
          changed = true;
        }
      }

      // Ensure equipped/default head and frame bits are present so Personalization
      // shows owned starter cosmetics as unlocked.
      const simple = model.role.figure_simple_info ?? {};
      for (const [kind, tid] of [
        ['head', Number(simple.default_head ?? 0)],
        ['head', Number(simple.head_info?.tid ?? 0)],
        ['frame', Number(simple.frame_info?.tid ?? 0)]
      ]) {
        const bit = stableBit(kind, tid);
        if (bit < 0) continue;
        const field = stableField(kind);
        const current = stableBytes(model.role, kind);
        if (!hasBit(current, bit)) {
          have[field] = setBit(current, bit).toString('base64');
          changed = true;
        }
      }

      if (migrateLegacyRankAwardBits(model.role).migrated) changed = true;
      if (tutorialSkip.reconcileLegacySkip(model, db)) changed = true;

      return { changed };
    });
  }

  return {
    supports: type => SUPPORTED.has(Number(type)),
    execute,
    ensureLoginState,
    loginRedDots,
    loginChannelPush,
    recordSundry,
    levelReward,
    setRoleName: setRoleNameCommand
  };
}

export function awardPairs(list) {
  const pairs = new Map();
  for (const entry of Array.isArray(list) ? list : []) {
    const tid = Number(Array.isArray(entry) ? entry[0] : entry?.tid ?? entry?.id ?? 0);
    const num = Number(Array.isArray(entry) ? entry[1] : entry?.num ?? entry?.count ?? 0);
    if (!Number.isSafeInteger(tid) || tid <= 0 || !Number.isSafeInteger(num) || num <= 0) continue;
    pairs.set(tid, (pairs.get(tid) ?? 0) + num);
  }
  return pairs;
}
