import { hasBit, setBit } from './bit-block.mjs';

export const DEFAULT_FIGURE_HEAD = 105308;
export const DEFAULT_FIGURE_FRAME = 200108;

// Client RoleFigureMgr.Stable*IdxToTid uses:
//   head:   (idx + 1000) * 100 + 8
//   frame:  (idx + 2000) * 100 + 8
//   title:  (idx + 3000) * 100 + 8
//   bubble: (idx + 4000) * 100 + 8
export const FIGURE_FAMILY_OFFSETS = Object.freeze({
  head: 1000,
  frame: 2000,
  title: 3000,
  bubble: 4000
});

export const FIGURE_FIELD_OFFSETS = Object.freeze({
  stable_head_info: 1000,
  stable_frame_info: 2000,
  stable_title_info: 3000,
  stable_bubble_info: 4000
});

export function figureStableBit(kindOrField, tid) {
  const id = Number(tid);
  const offset = FIGURE_FAMILY_OFFSETS[kindOrField] ?? FIGURE_FIELD_OFFSETS[kindOrField];
  if (offset === undefined || !Number.isSafeInteger(id) || id < 8 || (id - 8) % 100 !== 0) return -1;
  const bit = Math.floor((id - 8) / 100) - offset;
  return bit >= 0 ? bit : -1;
}

function positiveTid(value) {
  const tid = Number(value ?? 0);
  return Number.isSafeInteger(tid) && tid > 0 ? tid : 0;
}

function binaryFromField(raw) {
  if (!raw) return Buffer.alloc(0);
  if (Buffer.isBuffer(raw)) return Buffer.from(raw);
  if (raw instanceof Uint8Array) return Buffer.from(raw);
  if (typeof raw === 'string') return Buffer.from(raw, 'base64');
  if (raw?.type === 'Buffer' && Array.isArray(raw.data)) return Buffer.from(raw.data);
  if (Buffer.isBuffer(raw?.value)) return Buffer.from(raw.value);
  return Buffer.alloc(0);
}

/**
 * Normalizes pb_figure_simple_info so unset titles and chat bubbles are omitted
 * rather than serialized with tid=0. Client RoleMgr.GetFigureDue checks
 * `title_info == nil` (not `tid == 0`), so a zero-tid title_info makes
 * RoleFigureNode._RefreshFigureSimple call ShowTitleByTid(0) and crash before
 * binding tab clicks or launching lists.
 */
export function sanitizeFigureSimple(figure, { ensureDefaults = false } = {}) {
  if (!figure || typeof figure !== 'object') {
    if (!ensureDefaults) return figure;
    figure = {};
  }

  const defaultHead = positiveTid(figure.default_head) || DEFAULT_FIGURE_HEAD;

  if (figure.head_info && positiveTid(figure.head_info.tid) === 0) {
    figure.head_info = {
      ...figure.head_info,
      tid: String(defaultHead),
      expire_time: String(figure.head_info.expire_time ?? '0'),
      is_red: Boolean(figure.head_info.is_red),
      level: Number(figure.head_info.level ?? 0)
    };
  } else if (ensureDefaults && !figure.head_info) {
    figure.head_info = { tid: String(defaultHead), expire_time: '0', is_red: false, level: 0 };
  }

  if (figure.frame_info && positiveTid(figure.frame_info.tid) === 0) {
    figure.frame_info = {
      ...figure.frame_info,
      tid: String(DEFAULT_FIGURE_FRAME),
      expire_time: String(figure.frame_info.expire_time ?? '0'),
      is_red: Boolean(figure.frame_info.is_red),
      level: Number(figure.frame_info.level ?? 0)
    };
  } else if (ensureDefaults && !figure.frame_info) {
    figure.frame_info = { tid: String(DEFAULT_FIGURE_FRAME), expire_time: '0', is_red: false, level: 0 };
  }

  if (figure.title_info !== undefined && positiveTid(figure.title_info?.tid) === 0) {
    delete figure.title_info;
  }

  if (figure.new_chat_bubble !== undefined && positiveTid(figure.new_chat_bubble?.tid) === 0) {
    delete figure.new_chat_bubble;
  }

  if (ensureDefaults) {
    if (positiveTid(figure.default_head) === 0) {
      figure.default_head = String(positiveTid(figure.head_info?.tid) || DEFAULT_FIGURE_HEAD);
    }
    if (figure.sex === undefined) figure.sex = 1;
    if (figure.set_sex_times === undefined) figure.set_sex_times = 0;
    if (figure.rank === undefined) figure.rank = 0;
    if (figure.style_id === undefined) figure.style_id = '0';
  }

  return figure;
}

export function sanitizeRoleFigure(role) {
  if (!role || typeof role !== 'object') return role;
  if (role.figure_simple_info && typeof role.figure_simple_info === 'object') {
    sanitizeFigureSimple(role.figure_simple_info);
    if (role.figure_have_info && typeof role.figure_have_info === 'object') {
      const headTid = positiveTid(role.figure_simple_info.head_info?.tid);
      const headBit = figureStableBit('head', headTid);
      const headBits = binaryFromField(role.figure_have_info.stable_head_info);
      if (headBits.length === 0 && headBit >= 0 && !hasBit(headBits, headBit)) {
        role.figure_have_info.stable_head_info = setBit(headBits, headBit).toString('base64');
      }

      const frameTid = positiveTid(role.figure_simple_info.frame_info?.tid);
      const frameBit = figureStableBit('frame', frameTid);
      const frameBits = binaryFromField(role.figure_have_info.stable_frame_info);
      if (frameBits.length === 0 && frameBit >= 0 && !hasBit(frameBits, frameBit)) {
        role.figure_have_info.stable_frame_info = setBit(frameBits, frameBit).toString('base64');
      }
    }
  }
  return role;
}
