import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { tableAsset } from '../assets.mjs';
import { GameError } from './hero-progression.mjs';
import { gameDayIndex, gameWeek } from './time.mjs';
import { readRawBitBlock, hasBit, setBit } from './bit-block.mjs';
import { grantResources } from './resources.mjs';
import { recordCountStatistic } from './activity-vitality.mjs';
import { openFeatureIds } from './feature-service.mjs';
import { rawBinary } from '../protocol/game-codec.mjs';

const { Point, Award, SpecialTask } = JSON.parse(
  gunzipSync(readFileSync(tableAsset('GuildActiveTable.data.json.gz')))
).tables;
const points = new Map(Point.map(row => [row.tid, row]));
// Point[2] and Point[3] share their open_script with the dynamic rewards.
const unlockFeatures = new Map([[points.get(2).open_script, 1217], [points.get(3).open_script, 2004]]);

export function guildActive(db, codec, roleId, seconds) {
  db.exec(`CREATE TABLE IF NOT EXISTS guild_active_roles (
    role_id INTEGER PRIMARY KEY, updated_sec INTEGER NOT NULL, payload BLOB NOT NULL
  )`);
  const row = db.prepare('SELECT * FROM guild_active_roles WHERE role_id=?').get(roleId);
  const info = row ? codec.unpack('pb_role_guild_active', Buffer.from(row.payload)) : {};
  const day = gameDayIndex(seconds);
  const week = gameWeek(seconds);
  if (info.active_refresh_day !== day) {
    info.yesterday_active = info.active_refresh_day === day - 1
      ? (info.active ?? 0) + (info.day_special_active ?? 0) : 0;
    info.active_refresh_day = day;
    info.active = info.day_special_active = 0;
    info.got_award = Buffer.alloc(0);
    const weekly = (info.active_finish ?? []).filter(item => points.get(item.tid)?.active_task_type === 2);
    const claimed = readRawBitBlock(info.finish_award);
    info.finish_award = Buffer.alloc(0);
    for (const { tid } of weekly) {
      if (hasBit(claimed, tid)) info.finish_award = setBit(info.finish_award, tid);
    }
    info.active_finish = weekly;
  }
  if (!row || gameWeek(row.updated_sec) !== week) {
    info.last_week_active = row && gameWeek(row.updated_sec) === week - 604800
      ? (info.week_active ?? 0) + (info.special_active ?? 0) : 0;
    info.week_active = info.special_active = 0;
    info.week_award = info.finish_award = info.special_finish_award = Buffer.alloc(0);
    info.active_finish = [];
    info.special_active_finish = [];
  }
  return info;
}

function save(db, codec, roleId, seconds, info) {
  db.prepare(`INSERT INTO guild_active_roles(role_id, updated_sec, payload) VALUES(?,?,?)
    ON CONFLICT(role_id) DO UPDATE SET updated_sec=excluded.updated_sec, payload=excluded.payload`)
    .run(roleId, seconds, codec.pack('pb_role_guild_active', info));
}

export function progressSpecialTask(db, codec, roleId, seconds, tid, amount) {
  const info = guildActive(db, codec, roleId, seconds);
  info.special_active_finish ??= [];
  let entry = info.special_active_finish.find(item => item.tid === tid);
  if (!entry) {
    entry = { tid, finish_times: 0 };
    info.special_active_finish.push(entry);
  }
  entry.finish_times += amount;
  save(db, codec, roleId, seconds, info);
  return [{ type: 9182, target: { kind: 'role', roleId }, data: codec.pack('pb_guild_active_finish', entry) }];
}

export function finishGuildTask(db, codec, roleId, seconds, tid) {
  const task = points.get(tid);
  const info = guildActive(db, codec, roleId, seconds);
  info.active_finish ??= [];
  let entry = info.active_finish.find(item => item.tid === tid);
  if (!entry) {
    entry = { tid, finish_times: 0 };
    info.active_finish.push(entry);
  }
  if (entry.finish_times >= task.day_times) return [];
  entry.finish_times++;
  save(db, codec, roleId, seconds, info);
  return [{ type: 6101, target: { kind: 'role', roleId }, data: codec.pack('pb_guild_active_finish', entry) }];
}

export function activeDetails(info) {
  return (info.active_finish ?? []).map(({ tid, finish_times }) => ({
    tid, times: finish_times, score: hasBit(readRawBitBlock(info.finish_award), tid) ? points.get(tid).add_point : 0
  }));
}

export function claimGuildActive({ db, model, codec, tables, seconds, command, input, guildId }) {
  const roleId = model.state.roleId;
  const info = guildActive(db, codec, roleId, seconds);
  const special = command === 21027;
  const ids = special ? [input].flat(2).map(Number) : input?.tid_list;
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) {
    throw new GameError(1, 'Invalid guild reward list');
  }
  const awards = [];
  const features = new Map(model.state.modules.value).get(3);
  const open = features ? openFeatureIds(codec.unpack('res_fun_open_login', rawBinary(features))) : new Set();
  let completed = 0;
  for (const tid of ids) {
    let field, bit = tid, eligible;
    if (command === 85503) {
      const task = points.get(tid);
      field = 'finish_award';
      eligible = task && info.active_finish?.some(item => item.tid === tid && item.finish_times >= task.day_times);
      if (eligible) {
        awards.push(...task.award);
        for (const [index, script] of task.dynamic_award_unlock.entries()) {
          if (open.has(unlockFeatures.get(script))) {
            awards.push([task.dynamic_award_id[index], task.dynamic_award_num[index]]);
          }
        }
        info.active = (info.active ?? 0) + task.add_point;
        info.week_active = (info.week_active ?? 0) + task.add_point;
        info.active_sum = String(BigInt(info.active_sum ?? 0) + BigInt(task.add_point));
        completed++;
      }
    } else if (special) {
      const task = SpecialTask.find(row => row.tid === tid);
      field = 'special_finish_award';
      eligible = task && info.special_active_finish?.some(item => item.tid === task.type && item.finish_times >= task.task_num);
      if (eligible) {
        if (task.award_num) awards.push([task.award_item, task.award_num]);
        info.special_active = (info.special_active ?? 0) + task.special_active;
        info.day_special_active = (info.day_special_active ?? 0) + task.special_active;
        info.active_sum = String(BigInt(info.active_sum ?? 0) + BigInt(task.special_active));
      }
    } else {
      const row = Award.find(item => item.tid === tid);
      field = 'week_award';
      bit = tid % 100;
      eligible = row && (info.week_active ?? 0) >= row.active;
      if (eligible) awards.push(...row.award);
    }
    const bits = readRawBitBlock(info[field]);
    if (!eligible || hasBit(bits, bit)) throw new GameError(5, 'Guild reward unavailable');
    info[field] = setBit(bits, bit);
  }
  const changes = awards.length ? grantResources(model, awards, tables, { codec, now: () => seconds * 1000 }).changes : [];
  if (completed) recordCountStatistic({ model, codec, gameTables: tables, slot: 64, expandIds: [40], amount: completed, seconds });
  save(db, codec, roleId, seconds, info);
  const schema = special ? 'pb_guild_active_special_rsp' : 'pb_guild_active_award_rsp';
  const data = codec.pack(schema, { ...info, active_sum: Number(info.active_sum ?? 0), res_change: { changes } });
  return { data, value: { guildId, tids: ids } };
}
