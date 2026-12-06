import { grantResources } from './resources.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readSoulTrialTables } from '../config/dungeon-activity-tables.mjs';
import { gameDayIndex } from './time.mjs';
import {
  CODE_INVALID, CODE_LIMIT, CODE_STATE, dayKey, ensureTables, fail, integer, isoSeconds,
  readActivityState, recordClaim, resPacket, snapshot, writeActivityState, claimed
} from './dungeon-activity-shared.mjs';

// SoulTrialCmd 87104 draw_award and 87105 rev_draw_award. Both request
// envelopes are ETF (EncodeErl in SoulTrialCmd.lua).
export const SOUL_TRIAL_COMMANDS = [87104, 87105];
export const SOUL_TRIAL_MODULE_ID = 141;
const ACTIVITY = 'soul_trial';
const CLAIM_DRAW = 'soul_trial_draw';
const CLAIM_REV = 'soul_trial_rev';
const TID_GAP = 10000;

function serializedBinary(buffer) {
  return { value: Buffer.from(buffer), bits: 8 };
}

function normalizeAwardPairs(raw) {
  if (!Array.isArray(raw)) return [];
  const pairs = [];
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const tid = Number(entry[0]);
    const num = Number(entry[1]);
    if (Number.isSafeInteger(tid) && tid > 0 && Number.isSafeInteger(num) && num > 0) {
      pairs.push([tid, num]);
    }
  }
  return pairs;
}

export function createSoulTrialService({
  store, codec, tables = readSoulTrialTables(), gameTables = null, now = Date.now, logger = () => {}
}) {
  const log = event => { try { logger(event); } catch {} };
  const resourceTables = () => gameTables ?? readGameTables();
  const config = tables.drawCards.get(1);
  if (!config) throw new Error('Soul trial draw card configuration is unavailable');
  const cardCount = Math.max(1, Number(config.card_count ?? 0));
  const freeDraws = Math.max(0, Number(config.poker_day_free_times ?? 0));
  const revCount = Math.max(1, Number(config.rev_count ?? 1));
  const itemTid = Number(config.award_item ?? 0), itemNum = Number(config.award_num ?? 0);
  if (!Number.isSafeInteger(itemTid) || itemTid <= 0 || !Number.isSafeInteger(itemNum) || itemNum <= 0) {
    throw new Error('Soul trial draw reward configuration is invalid');
  }

  const constRow = tables.const instanceof Map ? (tables.const.get(1) ?? {}) : (tables.const ?? {});
  const dayTimes = Math.max(1, Number(constRow.day_times ?? 30));
  const accTimesMax = Math.max(dayTimes, Number(constRow.acc_times_max ?? 300));
  const campRows = tables.camps instanceof Map ? [...tables.camps.values()] : (Array.isArray(tables.camps) ? tables.camps : []);
  const configuredCamps = campRows
    .map(row => Number(row.camp ?? 0))
    .filter(camp => Number.isSafeInteger(camp) && camp > 0);
  const allCamps = configuredCamps.length ? configuredCamps : [1, 2, 3, 4];

  function refreshTime(nowMs) {
    const date = new Date(nowMs);
    return Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1) / 1000);
  }

  function defaults(nowMs) {
    const nowSec = Math.floor(nowMs / 1000);
    return {
      day: dayKey(nowMs),
      draws: [],
      drawCount: 0,
      revDay: 0,
      revLocList: [],
      camps: {},
      leftTimes: dayTimes,
      stamp: nowSec,
      dayFightTimes: 0,
      battleDayIndex: gameDayIndex(nowMs)
    };
  }

  function computeEffectiveLeftTimes(leftTimes, stampSec, nowMs) {
    const base = Math.max(0, Math.floor(Number(leftTimes ?? dayTimes)));
    const stamp = Math.max(0, Math.floor(Number(stampSec ?? 0)));
    if (stamp <= 0) return Math.min(Math.max(base, dayTimes), accTimesMax);
    const gapDays = Math.max(0, gameDayIndex(nowMs) - gameDayIndex(stamp * 1000));
    return Math.min(base + gapDays * dayTimes, accTimesMax);
  }

  function readLegacyModuleRole(model) {
    try {
      const modules = new Map(model?.state?.modules?.value ?? []);
      const mod = modules.get(SOUL_TRIAL_MODULE_ID);
      const slot0 = mod?.value?.[0]?.value;
      if (!slot0 || !slot0.length) return null;
      const bytes = Buffer.isBuffer(slot0) ? slot0 : Buffer.from(slot0);
      if (!bytes.length) return null;
      return codec.unpack('pb_soul_trial_role', bytes);
    } catch {
      return null;
    }
  }

  function stateOf(db, roleId, nowMs, model = null) {
    const state = readActivityState(db, roleId, ACTIVITY, defaults(nowMs));
    const today = dayKey(nowMs);
    if (state.day !== today) {
      state.day = today;
      state.draws = [];
      state.drawCount = 0;
      state.revDay = 0;
      state.revLocList = [];
    }
    if (!Array.isArray(state.draws)) state.draws = [];
    if (!Array.isArray(state.revLocList)) state.revLocList = [];

    if (!state.camps || typeof state.camps !== 'object') {
      state.camps = {};
      const legacy = model ? readLegacyModuleRole(model) : null;
      if (legacy) {
        for (const entry of legacy.camps ?? []) {
          const camp = Number(entry?.camp ?? 0);
          if (!Number.isSafeInteger(camp) || camp <= 0) continue;
          state.camps[String(camp)] = {
            camp,
            pass_tid: Math.max(0, Number(entry?.pass_tid ?? 0)),
            got_box_award: Boolean(entry?.got_box_award)
          };
        }
        if (Number.isFinite(Number(legacy.left_times))) state.leftTimes = Number(legacy.left_times);
        if (Number.isFinite(Number(legacy.stamp)) && Number(legacy.stamp) > 0) state.stamp = Number(legacy.stamp);
        if (Number.isFinite(Number(legacy.day_fight_times))) state.dayFightTimes = Number(legacy.day_fight_times);
      }
    }
    if (!Number.isFinite(Number(state.leftTimes))) state.leftTimes = dayTimes;
    if (!Number.isFinite(Number(state.stamp)) || Number(state.stamp) <= 0) state.stamp = Math.floor(nowMs / 1000);
    const currentBattleDay = gameDayIndex(nowMs);
    if (Number(state.battleDayIndex ?? -1) !== currentBattleDay) {
      state.leftTimes = computeEffectiveLeftTimes(state.leftTimes, state.stamp, nowMs);
      state.stamp = Math.floor(nowMs / 1000);
      state.dayFightTimes = 0;
      state.battleDayIndex = currentBattleDay;
    }
    return state;
  }

  function campEntryOf(state, camp) {
    const existing = state.camps?.[String(camp)];
    return {
      camp: Number(camp),
      pass_tid: Math.max(0, Number(existing?.pass_tid ?? 0)),
      got_box_award: Boolean(existing?.got_box_award)
    };
  }

  function rolePbOf(state, nowMs) {
    const camps = allCamps.map(camp => campEntryOf(state, camp));
    return {
      camps,
      left_times: computeEffectiveLeftTimes(state.leftTimes, state.stamp, nowMs),
      stamp: Math.floor(Number(state.stamp ?? Math.floor(nowMs / 1000))),
      day_fight_times: Math.max(0, Math.floor(Number(state.dayFightTimes ?? 0)))
    };
  }

  function pokerPbOf(state, nowMs) {
    return {
      look_list: (state.draws ?? []).map(entry => ({
        loc: Number(entry.loc),
        item_tid: String(entry.itemTid),
        item_num: Number(entry.itemNum)
      })),
      ensure_times: Math.max(0, cardCount - Number(state.drawCount ?? 0)),
      refresh_time: String(refreshTime(nowMs)),
      rev_day: Math.max(0, Number(state.revDay ?? 0)),
      rev_loc_list: (state.revLocList ?? []).map(Number)
    };
  }

  function moduleValueOf(state, nowMs) {
    return {
      value: [
        serializedBinary(codec.pack('pb_soul_trial_role', rolePbOf(state, nowMs))),
        serializedBinary(codec.pack('pb_soul_trial_poker', pokerPbOf(state, nowMs)))
      ],
      improper: false
    };
  }

  function syncModule(model, state, nowMs) {
    if (!model?.state?.modules?.value) return;
    const modules = new Map(model.state.modules.value);
    modules.set(SOUL_TRIAL_MODULE_ID, moduleValueOf(state, nowMs));
    model.state.modules.value = [...modules];
  }

  function loginPayloads(roleId, model = null) {
    const nowMs = now();
    return store.inspect(db => {
      ensureTables(db);
      const st = stateOf(db, roleId, nowMs, model);
      return [
        codec.pack('pb_soul_trial_role', rolePbOf(st, nowMs)),
        codec.pack('pb_soul_trial_poker', pokerPbOf(st, nowMs))
      ];
    });
  }

  function loginModuleValue(roleId, model = null) {
    const [roleBuf, pokerBuf] = loginPayloads(roleId, model);
    return {
      value: [serializedBinary(roleBuf), serializedBinary(pokerBuf)],
      improper: false
    };
  }

  function battleStateFor(roleId, model = null) {
    const nowMs = now();
    return store.inspect(db => {
      ensureTables(db);
      const st = stateOf(db, roleId, nowMs, model);
      const role = rolePbOf(st, nowMs);
      const campsById = new Map();
      for (const entry of role.camps) campsById.set(entry.camp, entry);
      return {
        camps: campsById,
        leftTimes: role.left_times,
        stamp: role.stamp,
        dayFightTimes: role.day_fight_times
      };
    });
  }

  function expectedNextTid(campEntry) {
    const camp = Number(campEntry.camp);
    const passTid = Number(campEntry.pass_tid ?? 0);
    return passTid > 0 ? passTid + 1 : camp * TID_GAP + 1;
  }

  function settleBattle({ trialTid, won }) {
    const tid = Number(trialTid);
    const row = tables.fights.get(tid);
    if (!row) fail(CODE_INVALID, `Unknown soul trial stage (${tid})`);
    const camp = Math.floor(tid / TID_GAP);
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const nowSec = Math.floor(nowMs / 1000);
      const state = stateOf(db, model.state.roleId, nowMs, model);
      const campEntry = campEntryOf(state, camp);
      const expected = expectedNextTid(campEntry);
      if (tid !== expected) {
        fail(CODE_STATE, `Soul trial stage is not the next challenge stage (expected ${expected}, requested ${tid})`);
      }
      const availableTimes = computeEffectiveLeftTimes(state.leftTimes, state.stamp, nowMs);
      if (availableTimes <= 0) {
        fail(CODE_LIMIT, 'Soul trial has no remaining challenge times');
      }

      let fightAwardPairs = [];
      let boxAwardPairs = [];
      let changes = [];
      let updatedCamp = { ...campEntry };

      if (won) {
        fightAwardPairs = normalizeAwardPairs(row.award);
        boxAwardPairs = normalizeAwardPairs(row.box);
        const combinedAwards = [...fightAwardPairs, ...boxAwardPairs];
        if (combinedAwards.length) {
          const reward = grantResources(model, combinedAwards, resourceTables(), { codec });
          changes = reward.changes ?? [];
        }
        updatedCamp = {
          camp,
          pass_tid: tid,
          got_box_award: boxAwardPairs.length > 0
        };
        state.camps[String(camp)] = updatedCamp;
        state.leftTimes = Math.max(0, availableTimes - 1);
        state.stamp = nowSec;
        state.dayFightTimes = Number(state.dayFightTimes ?? 0) + 1;
        state.battleDayIndex = gameDayIndex(nowMs);
        writeActivityState(db, model.state.roleId, ACTIVITY, state, nowMs);
        syncModule(model, state, nowMs);
      } else {
        state.leftTimes = availableTimes;
        state.stamp = nowSec;
        state.battleDayIndex = gameDayIndex(nowMs);
        writeActivityState(db, model.state.roleId, ACTIVITY, state, nowMs);
        syncModule(model, state, nowMs);
      }

      const rsp = {
        camp: updatedCamp,
        left_times: state.leftTimes,
        stamp: state.stamp,
        res_changes: resPacket(changes),
        fight_award_list: fightAwardPairs.map(([key, value]) => ({ key, value })),
        box_award_list: boxAwardPairs.map(([key, value]) => ({ key, value }))
      };
      log({
        event: 'soul_trial_battle_settled',
        trialTid: tid,
        camp,
        won: Boolean(won),
        passTid: updatedCamp.pass_tid,
        leftTimes: state.leftTimes,
        fightAwards: fightAwardPairs.length,
        boxAwards: boxAwardPairs.length
      });
      return {
        value: {
          trialTid: tid,
          camp: updatedCamp,
          leftTimes: state.leftTimes,
          stamp: state.stamp,
          changes,
          fightAwardList: rsp.fight_award_list,
          boxAwardList: rsp.box_award_list
        },
        data: codec.pack('pb_soul_trial_fight_rsp', rsp)
      };
    });
  }

  function supports(type) { return SOUL_TRIAL_COMMANDS.includes(type); }

  // 87104 reveals one card. Paid draws depend on consume_item/consume_num
  // semantics that are not recovered, so only the configured free draws are
  // served and anything beyond them is rejected instead of guessed.
  async function drawAward(input) {
    const loc = integer(typeof input === 'object' && input !== null ? (input.loc ?? input.pos ?? input.tid) : input, 1, cardCount, 'Invalid soul trial card location');
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const state = stateOf(db, model.state.roleId, nowMs, model);
      if (state.draws.some(entry => entry.loc === loc)) fail(CODE_LIMIT, 'Soul trial card was already revealed');
      if (state.drawCount >= freeDraws) fail(CODE_LIMIT, 'Soul trial paid draw cost semantics are not recovered');
      const claimKey = dayKey(nowMs) + ':' + loc;
      if (claimed(db, model.state.roleId, ACTIVITY, CLAIM_DRAW, claimKey)) fail(CODE_LIMIT, 'Soul trial card was already revealed');
      recordClaim(db, model.state.roleId, ACTIVITY, CLAIM_DRAW, claimKey, isoSeconds(nowMs));
      state.draws = [...state.draws, { loc, itemTid, itemNum, claimed: false }];
      state.drawCount += 1;
      writeActivityState(db, model.state.roleId, ACTIVITY, state, nowMs);
      syncModule(model, state, nowMs);
      log({ event: 'soul_trial_draw_committed', loc, drawCount: state.drawCount });
      return {
        value: { loc, itemTid, itemNum, drawCount: state.drawCount },
        data: codec.pack('pb_soul_trial_draw_back', {
          look: { loc, item_tid: itemTid, item_num: itemNum },
          ensure_times: Math.max(0, cardCount - state.drawCount),
          refresh_time: refreshTime(nowMs),
          res_changes: resPacket([])
        })
      };
    });
  }

  // 87105 grants every revealed-but-unclaimed card once per daily batch.
  async function revDrawAward() {
    return store.transaction((model, db) => {
      ensureTables(db);
      const nowMs = now();
      const state = stateOf(db, model.state.roleId, nowMs, model);
      const pending = state.draws.filter(entry => !entry.claimed);
      if (!pending.length) fail(CODE_LIMIT, 'Soul trial draw reward is not claimable');
      if (state.revDay >= revCount) fail(CODE_LIMIT, 'Soul trial draw reward was already received for this cycle');
      const claimKey = dayKey(nowMs) + ':' + (state.revDay + 1);
      if (claimed(db, model.state.roleId, ACTIVITY, CLAIM_REV, claimKey)) fail(CODE_LIMIT, 'Soul trial draw reward was already received');
      const reward = grantResources(model, pending.map(entry => [entry.itemTid, entry.itemNum]), resourceTables(), { codec });
      recordClaim(db, model.state.roleId, ACTIVITY, CLAIM_REV, claimKey, isoSeconds(nowMs));
      state.revDay += 1;
      state.revLocList = [...new Set([...state.revLocList, ...pending.map(entry => entry.loc)])];
      state.draws = state.draws.map(entry => ({ ...entry, claimed: true }));
      writeActivityState(db, model.state.roleId, ACTIVITY, state, nowMs);
      syncModule(model, state, nowMs);
      log({ event: 'soul_trial_rev_committed', locs: pending.map(entry => entry.loc), changes: reward.changes.length });
      return {
        value: { revDay: state.revDay, locs: snapshot(state.revLocList), changes: reward.changes },
        data: codec.pack('pb_soul_trial_rev_draw_back', {
          refresh_time: refreshTime(nowMs),
          rev_day: state.revDay,
          rev_loc_list: state.revLocList,
          res_changes: resPacket(reward.changes)
        })
      };
    });
  }

  async function execute(type, input) {
    if (type === 87104) return drawAward(input);
    if (type === 87105) return revDrawAward();
    fail(CODE_INVALID, 'Unsupported soul trial command');
  }

  function state(roleId) {
    return store.inspect(db => { ensureTables(db); return stateOf(db, roleId, now()); });
  }

  return {
    supports,
    execute,
    drawAward,
    revDrawAward,
    state,
    battleStateFor,
    settleBattle,
    loginPayloads,
    loginModuleValue
  };
}
