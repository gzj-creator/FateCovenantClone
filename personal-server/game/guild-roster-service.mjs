import { binary, rawBinary, serializedBinary, encodeEtf } from '../protocol/game-codec.mjs';
import { GameError } from './hero-progression.mjs';
import { gameDay, gameDayIndex, gameWeek } from './time.mjs';
import { expeditionLogin } from './guild-expedition-schedule.mjs';

export const GUILD_MODULE_ID = 24;
export const GUILD_JOB = Object.freeze({ PRESIDENT: 1, OFFICER: 2, MEMBER: 6 });
const LOCAL_GUILD_ID = '900001';
const MAX_OFFICERS = 4; // Local fixture policy; the original server limit is not evidenced.

const fail = (code, message) => { throw new GameError(code, message); };

function idText(value, label, { allowZero = false } = {}) {
  const text = typeof value === 'bigint' ? value.toString() : String(value ?? '').trim();
  if (!/^[0-9]+$/.test(text)) fail(1, `Invalid ${label}`);
  let id;
  try { id = BigInt(text); } catch { fail(1, `Invalid ${label}`); }
  if (id < 0n || (!allowZero && id === 0n)) fail(1, `Invalid ${label}`);
  return id.toString();
}

function optionalGuildId(value) {
  if (value === undefined || value === null || value === '') return null;
  if (Array.isArray(value) && value.length === 0) return null;
  return idText(value, 'guild id');
}

function nonEmptyBytes(value) {
  if (!value) return false;
  if (Buffer.isBuffer(value)) return value.length > 0;
  if (typeof value === 'string') return Buffer.from(value, 'base64').length > 0;
  return false;
}

function etfBinaryTerm(bytes) {
  const buf = Buffer.from(bytes ?? Buffer.alloc(0));
  const out = Buffer.alloc(5 + buf.length);
  out[0] = 109; // BINARY_EXT
  out.writeUInt32BE(buf.length, 1);
  buf.copy(out, 5);
  return out;
}

function etfListTerm(termBuffers) {
  if (!termBuffers.length) return Buffer.from([106]); // NIL_EXT
  const header = Buffer.alloc(5);
  header[0] = 108; // LIST_EXT
  header.writeUInt32BE(termBuffers.length, 1);
  return Buffer.concat([header, ...termBuffers, Buffer.from([106])]);
}

// Positional Erlang ETF list aligned 1-to-1 with GuildTable.FuncByIndex(1..13):
//   1: GuildRedEnvelopeMgr (tid 7)   -> single pb_client_red_envelope_login binary
//   2: GuildActiveMgr      (tid 12)  -> [pb_role_guild_active binary]
//   3: GuildEmployMgr      (tid 15)  -> []
//   4: GuildExploreMgr     (tid 16)  -> single pb_guild_explore_login binary
//   5..10: War/Trial/Duel/Racing/Boss/Joint (tid 18..23); Racing uses a binary
//   11: GuildVoteMgr       (tid 24)  -> [pb_guild_vote_list binary]
export function guildDuelOpponent(db, guildId) {
  if (!db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='guild_directory'").get()) return 0;
  const opponent = db.prepare('SELECT guild_id FROM guild_directory WHERE guild_id<>? ORDER BY guild_id LIMIT 1')
    .get(Number(guildId));
  return Number(opponent?.guild_id ?? 0);
}

export function guildDuelSchedule(nowSec) {
  const sec = Math.max(1, Math.floor(Number(nowSec) || Math.floor(Date.now() / 1000)));
  const dayStart = gameDay(sec);
  const dayIdx = gameDayIndex(sec);
  const weekMondayStart = gameWeek(sec);
  const round = Math.max(1, Math.min(7, Math.floor((dayStart - weekMondayStart) / 86400) + 1));
  const weekSundayEnd = weekMondayStart + 6 * 86400 + 17 * 3600; // Sun 22:00 Asia/Shanghai
  const nextMondayStart = weekMondayStart + 7 * 86400;
  const isOpen = sec >= weekMondayStart && sec < weekSundayEnd;
  return {
    dayIdx,
    round,
    isOpen,
    curStage: isOpen ? 2 : 3,
    nextStageTime: isOpen ? weekSundayEnd : nextMondayStart,
    seasonSettleTime: weekSundayEnd
  };
}

export function encodeGuildFuncData(codec, { day, nowSec }) {
  const d = Math.max(1, Math.floor(Number(day) || 1));
  const sec = Math.max(1, Math.floor(Number(nowSec) || Math.floor(Date.now() / 1000)));
  const duelSched = guildDuelSchedule(sec);
  const duelServerBin = codec.pack('pb_guild_duel_server', {
    last_open_day: duelSched.dayIdx,
    cur_stage: duelSched.curStage,
    next_stage_time: String(duelSched.nextStageTime),
    round: duelSched.round,
    is_cross: false,
    season_settle_time: String(duelSched.seasonSettleTime),
    server_stage: 1,
    version_change_time: 0,
    season_version: 1,
    determine_eligibility: 1,
    is_peak: false,
    regroup_n: 0,
    divine_flag: 0
  });
  const duelGuildBin = codec.pack('pb_guild_duel_guild', {
    cur_score: 1000,
    cur_power: '0',
    fight_score: 0,
    entry_member_list: [],
    opponent_guild: '0',
    is_win: false,
    max_score: 1000,
    season_settle_day: duelSched.dayIdx,
    zone_id: 1,
    last_zone_id: 1,
    last_rank: 1
  });
  const duelPersonBin = codec.pack('pb_guild_duel_person', {
    role_id: '0',
    gain_score: 0,
    win_id_list: [],
    atk_win_n: 0,
    def_win_n: 0,
    win_total_power: '0',
    power: '0',
    level_award: Buffer.alloc(0),
    receive_award_round: 0
  });
  const redEnvBin = codec.pack('pb_client_red_envelope_login', {
    active_red_envelopes: [],
    info: { inactive_envelope: [], create_end_times: [], type_fetch_list: [] },
    chat_list: { chat_list: [] }
  });
  const activeBin = codec.pack('pb_role_guild_active', {
    got_award: Buffer.alloc(0),
    active_refresh_day: d,
    active_finish: [],
    active: 0,
    week_active: 0,
    week_award: Buffer.alloc(0),
    finish_award: Buffer.alloc(0),
    special_active: 0,
    active_sum: '0',
    special_active_finish: [],
    special_finish_award: Buffer.alloc(0),
    yesterday_active: 0,
    last_week_active: 0,
    day_special_active: 0
  });
  const exploreBin = codec.pack('pb_guild_explore_login', {
    explore_guild_bin: codec.pack('pb_guild_explore_guild', {
      flush_data: { flush_time: String(d), count_list: [] }
    }),
    explore_person_bin: codec.pack('pb_guild_explore_person', {
      refresh_sec: String(sec)
    }),
    explore_pre_person: codec.pack('pb_guild_explore_pre_person', {
      state: 0
    })
  });
  const voteBin = codec.pack('pb_guild_vote_list', { vote_list: [] });

  const entries = [
    etfBinaryTerm(redEnvBin),                // 1: GuildRedEnvelopeMgr
    etfListTerm([etfBinaryTerm(activeBin)]), // 2: GuildActiveMgr
    etfListTerm([]),                         // 3: GuildEmployMgr
    etfBinaryTerm(exploreBin),               // 4: GuildExploreMgr
    etfListTerm([]),                         // 5: GuildWarMgr
    etfListTerm([]),                         // 6: GuildExploreTrialMgr
    etfListTerm([
      etfBinaryTerm(duelGuildBin),
      etfBinaryTerm(duelPersonBin),
      etfBinaryTerm(duelServerBin)
    ]),                                      // 7: GuildDuelData
    etfBinaryTerm(codec.pack('pb_guild_racing_login', { is_arrive: false, award_tid: 0, score_mark: false })),
    etfListTerm([]),                         // 9: GuildBossMgr
    etfListTerm([]),                         // 10: GuildJointMissionData
    etfListTerm([etfBinaryTerm(voteBin)]),
    etfBinaryTerm(guildNationLogin(codec)),
    etfBinaryTerm(expeditionLogin(codec, sec))
  ];
  return Buffer.concat([Buffer.from([131]), etfListTerm(entries)]);
}

export function guildNationLogin(codec) {
  return codec.pack('pb_guild_nation_login', {
    season_info: {}, role_info: {}, guild_info: {}, count_statistics: {}, stronghold_guild: {}, stronghold_role: {}
  });
}

function hydrateLoginSubfields(login, codec, nowSec) {
  const stamp = Math.max(1, Math.floor(Number(nowSec) || Math.floor(Date.now() / 1000)));
  const day = Math.max(1, gameDayIndex(stamp));
  const next = { ...login };
  // GuildMgr.ReqCreateGuild indexes guildData.sundry.can_create_stamp directly
  // on line 1 (PROTO 14). If module 24 packs to 0 bytes or omits sundry, the
  // client leaves guildData.sundry nil and clicking Create Guild silently fails
  // inside the WordsUtil callback before sending 21001.
  let sundry = null;
  if (nonEmptyBytes(next.sundry)) {
    try {
      const raw = Buffer.isBuffer(next.sundry) ? next.sundry : Buffer.from(String(next.sundry), 'base64');
      sundry = codec.unpack('pb_guild_sundry_role', raw);
    } catch {
      sundry = null;
    }
  }
  if (!sundry || Number(sundry.day_refresh_stamp ?? 0) <= 0) {
    next.sundry = codec.pack('pb_guild_sundry_role', {
      day_refresh_stamp: String(stamp),
      recruit_times: String(sundry?.recruit_times ?? 0),
      read_transfer_stamp: String(sundry?.read_transfer_stamp ?? 0),
      can_create_stamp: String(sundry?.can_create_stamp ?? 0),
      read_notice_notice_stamp: String(sundry?.read_notice_notice_stamp ?? 0)
    });
  }
  if (!nonEmptyBytes(next.guild_active)) {
    next.guild_active = codec.pack('pb_guild_day_active', { day: String(day), active: 0 });
  }
  if (!nonEmptyBytes(next.guild_box_receive)) {
    next.guild_box_receive = codec.pack('pb_guild_box', { day: String(day) });
  }
  if (BigInt(String(next.guildId ?? '0')) !== 0n && !nonEmptyBytes(next.func_data)) {
    next.func_data = encodeGuildFuncData(codec, { day, nowSec: stamp });
  }
  return next;
}

function emptyLogin(codec, nowSec) {
  return hydrateLoginSubfields({ guildId: '0', last_leave_time: 0, guild_applies: [] }, codec, nowSec);
}

function seedLogin(model) {
  // The original server has no guild data for this offline fixture, so the
  // login state starts with one deterministic local guild owned by the actor.
  const actor = idText(model.state.roleId, 'role id');
  const roleId = BigInt(actor);
  const member = (role, job, offset) => ({ role_id: role, job, join_time: String(BigInt(model.state.createdAt) + BigInt(offset)) });
  const members = [
    member(actor, GUILD_JOB.PRESIDENT, 0),
    member(String(roleId + 1n), GUILD_JOB.OFFICER, 1),
    member(String(roleId + 2n), GUILD_JOB.MEMBER, 2),
    member(String(roleId + 3n), GUILD_JOB.MEMBER, 3),
    member(String(roleId + 4n), GUILD_JOB.MEMBER, 4)
  ];
  return {
    guildId: LOCAL_GUILD_ID,
    last_leave_time: 0,
    leave_count: Buffer.alloc(0),
    guild: {
      id: LOCAL_GUILD_ID,
      level: 1,
      exp: 0,
      badge: 1,
      notice: 'Local guild roster',
      active: 0,
      name: 'Local Covenant',
      server_id: model.state.serverId,
      audit_type: 2,
      member_list: members,
      apply_list: []
    },
    guild_applies: []
  };
}

// Early local builds seeded every role into a synthetic guild. Existing saves
// may still carry that exact fixture even though the role never created or
// joined a guild. Match every deterministic field before migrating so an
// edited live guild is never mistaken for fixture data.
function isLegacyLocalGuildLogin(login, model) {
  const actor = idText(model.state.roleId, 'role id');
  const roleId = BigInt(actor);
  const guild = login.guild;
  if (String(login.guildId ?? '') !== LOCAL_GUILD_ID || !guild) return false;
  if (guild.id !== LOCAL_GUILD_ID || guild.name !== 'Local Covenant' || guild.notice !== 'Local guild roster') return false;
  if (Number(guild.server_id) !== Number(model.state.serverId) || Number(guild.audit_type) !== 2) return false;
  if (Number(login.last_leave_time ?? 0) !== 0 || (login.guild_applies?.length ?? 0) !== 0) return false;
  if ((login.leave_count?.length ?? 0) !== 0 || (guild.apply_list?.length ?? 0) !== 0) return false;
  const members = guild.member_list ?? [];
  if (members.length !== 5) return false;
  const expected = [
    [actor, GUILD_JOB.PRESIDENT, 0],
    [String(roleId + 1n), GUILD_JOB.OFFICER, 1],
    [String(roleId + 2n), GUILD_JOB.MEMBER, 2],
    [String(roleId + 3n), GUILD_JOB.MEMBER, 3],
    [String(roleId + 4n), GUILD_JOB.MEMBER, 4]
  ];
  return members.every((member, index) => (
    String(member.role_id) === expected[index][0]
    && Number(member.job) === expected[index][1]
    && Number(member.join_time) === Number(model.state.createdAt) + expected[index][2]
  ));
}

function hasGuildDirectoryRecord(db, guildId) {
  const table = db.prepare("SELECT 1 AS present FROM sqlite_master WHERE type='table' AND name='guild_directory'").get();
  return Boolean(table && db.prepare('SELECT 1 AS present FROM guild_directory WHERE guild_id=?').get(Number(guildId)));
}

function moduleFrom(model) {
  return new Map((model.state ?? model).modules.value).get(GUILD_MODULE_ID);
}

function writeModule(model, codec, value) {
  const modules = new Map(model.state.modules.value);
  modules.set(GUILD_MODULE_ID, serializedBinary(codec.pack('pb_res_guild_login', value)));
  model.state.modules.value = [...modules];
}

function writeModuleBytes(model, bytes) {
  const modules = new Map(model.state.modules.value);
  modules.set(GUILD_MODULE_ID, serializedBinary(bytes));
  model.state.modules.value = [...modules];
}

function isUninitialized(module, codec) {
  if (!module) return true;
  const bytes = rawBinary(module);
  if (!bytes.length) return true;
  const value = codec.unpack('pb_res_guild_login', bytes);
  return value.guildId === undefined && value.guild === undefined && value.last_leave_time === undefined;
}

function readLogin(model, codec) {
  const module = moduleFrom(model);
  if (!module) fail(5, 'Guild login state is missing');
  try {
    return codec.unpack('pb_res_guild_login', rawBinary(module));
  } catch {
    fail(5, 'Guild login state is invalid');
  }
}

export function currentGuild(model, codec) {
  const login = readLogin(model, codec);
  const guildId = idText(login.guildId ?? '0', 'guild id', { allowZero: true });
  if (guildId === '0' || !login.guild) fail(5, 'Guild does not exist');
  if (!Array.isArray(login.guild.member_list)) login.guild.member_list = [];
  return { login, guildId, guild: login.guild };
}

function memberById(guild, roleId) {
  return guild.member_list.find(member => idText(member.role_id, 'member role id') === roleId);
}

function actorMember(model, guild) {
  return memberById(guild, idText((model.state ?? model).roleId, 'role id'));
}

function assertGuildMatches(value, guildId) {
  const supplied = optionalGuildId(value);
  if (supplied && supplied !== guildId) fail(5, 'Guild id does not match the current guild');
}

export function createGuildRosterService({
  store,
  codec,
  now = () => Math.floor(Date.now() / 1000),
  encodeResponse = encodeEtf,
  seedLocalGuild = false,
  logger = () => {}
}) {
  const log = event => { try { logger(event); } catch {} };
  const nowSeconds = () => Math.max(0, Math.trunc(Number(now())));

  function ensureLoginState() {
    log({ event: 'guild_roster_ensureLoginState_entry' });
    return store.transaction((model, db) => {
      const module = moduleFrom(model);
      if (isUninitialized(module, codec)) {
        writeModule(model, codec, seedLocalGuild ? hydrateLoginSubfields(seedLogin(model), codec, nowSeconds()) : emptyLogin(codec, nowSeconds()));
        return true;
      }
      if (seedLocalGuild) return false;
      const login = readLogin(model, codec);
      if (!isLegacyLocalGuildLogin(login, model) || hasGuildDirectoryRecord(db, login.guildId)) return false;
      writeModule(model, codec, emptyLogin(codec, nowSeconds()));
      log({ event: 'guild_roster_legacy_fixture_removed', guildId: String(login.guildId) });
      return true;
    });
  }

  function loginPayload() {
    const state = store.state();
    const login = hydrateLoginSubfields(readLogin(state, codec), codec, nowSeconds());
    return codec.pack('pb_res_guild_login', login);
  }

  function queryGuild(input) {
    const state = store.state();
    const { login, guildId, guild } = currentGuild(state, codec);
    assertGuildMatches(Array.isArray(input) ? input[0] : input, guildId);
    const value = structuredClone(guild);
    return { data: codec.pack('pb_guild', value), value, login };
  }

  function change(type, input) {
    return store.transaction(model => {
      const { login, guildId, guild } = currentGuild(model, codec);
      const actor = actorMember(model, guild);
      if (!actor) fail(5, 'Current role is not a guild member');

      if (type === 21006) {
        if (!Array.isArray(input) || input.length !== 2) fail(1, 'Invalid expel-member payload');
        assertGuildMatches(input[0], guildId);
        const targetId = idText(input[1], 'target role id');
        if (targetId === idText(model.state.roleId, 'role id')) fail(5, 'Cannot expel the current role');
        if (![GUILD_JOB.PRESIDENT, GUILD_JOB.OFFICER].includes(Number(actor.job))) fail(5, 'No permission to expel guild members');
        const target = memberById(guild, targetId);
        if (!target) fail(5, 'Guild member does not exist');
        if (Number(target.job) <= Number(actor.job)) fail(5, 'Cannot expel a member of equal or higher rank');
        guild.member_list = guild.member_list.filter(member => idText(member.role_id, 'member role id') !== targetId);
      } else if (type === 21010) {
        if (!Array.isArray(input) || ![2, 3].includes(input.length)) fail(1, 'Invalid guild-job payload');
        if (Number(actor.job) !== GUILD_JOB.PRESIDENT) fail(5, 'Only the president may change guild jobs');
        let targetIdValue, job;
        if (input.length === 3) {
          assertGuildMatches(input[0], guildId);
          targetIdValue = input[1];
          job = Number(input[2]);
        } else {
          targetIdValue = input[0];
          job = Number(input[1]);
        }
        const targetId = idText(targetIdValue, 'target role id');
        if (targetId === idText(model.state.roleId, 'role id')) fail(5, 'Cannot change the current president job');
        const target = memberById(guild, targetId);
        if (!target) fail(5, 'Guild member does not exist');
        if (job === GUILD_JOB.PRESIDENT) {
          if (input.length !== 3) fail(1, 'President transfer requires the guild id');
          if (Number(actor.job) !== GUILD_JOB.PRESIDENT) fail(5, 'Only the president may transfer leadership');
          target.job = GUILD_JOB.PRESIDENT;
          // The request proves the new president's job. The former president's
          // fallback rank is a local rule until the server response is observed.
          actor.job = GUILD_JOB.MEMBER;
        } else if (job === GUILD_JOB.OFFICER) {
          if (Number(target.job) !== GUILD_JOB.MEMBER) fail(5, 'Only a member can be appointed officer');
          if (guild.member_list.filter(member => Number(member.job) === GUILD_JOB.OFFICER).length >= MAX_OFFICERS) fail(5, 'Guild officer limit reached');
          target.job = GUILD_JOB.OFFICER;
        } else if (job === GUILD_JOB.MEMBER) {
          if (Number(target.job) !== GUILD_JOB.OFFICER) fail(5, 'Only an officer can be demoted');
          target.job = GUILD_JOB.MEMBER;
        } else {
          fail(1, 'Unsupported guild job change');
        }
      } else {
        fail(1, 'Invalid guild roster command');
      }

      writeModule(model, codec, login);
      const members = structuredClone(guild.member_list);
      return {
        data: Buffer.alloc(0),
        value: { guildId, members },
        pushes: [{
          type: 2305,
          data: codec.pack('pb_res_guild_member_change', { member_list: members, log_list: [] }),
          target: { kind: 'guild', guildId }
        }]
      };
    });
  }

  function planLeave(model, input, leaveTime) {
    const { login, guildId, guild } = currentGuild(model, codec);
    assertGuildMatches(input, guildId);
    const actor = actorMember(model, guild);
    if (!actor) fail(5, 'Current role is not a guild member');
    if (Number(actor.job) === GUILD_JOB.PRESIDENT) fail(5, 'The president cannot leave without transferring leadership');
    const sourceBytes = codec.pack('pb_res_guild_login', login);
    const actorId = idText((model.state ?? model).roleId, 'role id');
    guild.member_list = guild.member_list.filter(member => idText(member.role_id, 'member role id') !== actorId);
    const previous = login.leave_count?.length ? codec.unpack('pb_guild_leave', Buffer.from(login.leave_count, 'base64')) : { count: 0, reset_day: 0 };
    const leaveInfo = { count: Number(previous.count ?? 0) + 1, reset_day: Number(previous.reset_day ?? 0) };
    login.guildId = '0';
    login.last_leave_time = leaveTime;
    login.leave_count = codec.pack('pb_guild_leave', leaveInfo);
    delete login.guild;
    login.guild_applies = [];
    const members = structuredClone(guild.member_list);
    return {
      guildId,
      roleId: actorId,
      leaveInfo,
      members,
      sourceBytes,
      loginBytes: codec.pack('pb_res_guild_login', login),
      data: codec.pack('pb_guild_leave', leaveInfo),
      pushData: codec.pack('pb_res_guild_member_change', { member_list: members, log_list: [] })
    };
  }

  async function leave(input) {
    const leaveTime = nowSeconds();
    // ETF serialization is asynchronous while game-store transactions are
    // synchronous. Encode the prospective response first, then use module 24's
    // canonical bytes as a compare-and-swap token inside the write transaction.
    // A concurrent roster change invalidates the plan and is retried from fresh
    // state instead of committing a stale response.
    for (let attempt = 0; attempt < 3; attempt++) {
      const planned = planLeave(store.state(), input, leaveTime);
      const responseData = await encodeResponse([binary(planned.data)]);
      const commit = store.transaction(model => {
        const current = planLeave(model, input, leaveTime);
        if (!current.sourceBytes.equals(planned.sourceBytes)) return null;
        writeModuleBytes(model, current.loginBytes);
        return {
          guildId: current.guildId,
          roleId: current.roleId,
          leaveInfo: current.leaveInfo,
          members: current.members,
          pushData: current.pushData
        };
      });
      if (!commit) continue;
      return {
        data: responseData,
        value: { guildId: commit.guildId, leave_info: commit.leaveInfo, members: commit.members },
        pushes: [
          { type: 2305, data: commit.pushData, target: { kind: 'guild', guildId: commit.guildId } },
          { type: 2305, data: commit.pushData, target: { kind: 'role', roleId: commit.roleId } }
        ]
      };
    }
    fail(5, 'Guild state changed concurrently');
  }

  return {
    moduleId: GUILD_MODULE_ID,
    ensureLoginState,
    loginPayload,
    supports: type => [21005, 21006, 21007, 21010].includes(Number(type)),
    async execute(type, input) {
      log({ event: 'guild_roster_execute_entry', type, input, inputHex: Buffer.isBuffer(input) ? input.toString('base64') : null });
      switch (Number(type)) {
        case 21005: return queryGuild(input);
        case 21006:
        case 21010: return change(Number(type), input);
        case 21007: return leave(Array.isArray(input) && input.length === 1 ? input[0] : input);
        default: fail(5, 'Guild roster command is not implemented');
      }
    }
  };
}
