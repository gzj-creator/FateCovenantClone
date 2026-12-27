import { E, binary, encodeEtf, decodeEtf, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { GameError } from './hero-progression.mjs';
import { grantResources } from './resources.mjs';
import { gameDayIndex } from './time.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
const dayIndex = now => gameDayIndex(now);
const ROLE_STATISTICS_TYPE = 0;

const HERO_STAR_FUN_QUALITY = new Map([[428, 30], [430, 40], [432, 50], [434, 60]]);
const HERO_QUALITY_FUN_QUALITY = new Map([[429, 30], [431, 40], [433, 50]]);
const PET_STAR_FUN_QUALITY = new Map([[438, 30], [439, 40], [440, 50], [444, 60], [467, 70]]);
const PET_QUALITY_FUN_QUALITY = new Map([[441, 30], [442, 40], [443, 50]]);
const ELVES_STAR_FUN_QUALITY = new Map([[445, 30], [446, 40], [447, 50], [451, 60], [468, 70]]);
const ELVES_QUALITY_FUN_QUALITY = new Map([[448, 30], [449, 40], [450, 50]]);

let cachedHeroTables = null;
function heroBaseQuality(tid, fallback, tables) {
  const fromGame = tables?.Hero?.get?.(Number(tid))?.quality;
  if (fromGame != null) return Number(fromGame);
  cachedHeroTables ??= readHeroTables();
  const fromHero = cachedHeroTables?.Hero?.get?.(Number(tid))?.quality;
  return fromHero != null ? Number(fromHero) : Number(fallback ?? 0);
}

function itemBaseQuality(tid, fallback, tables) {
  const fromItem = tables?.Item?.get?.(Number(tid))?.quality;
  return fromItem != null ? Number(fromItem) : Number(fallback ?? 0);
}

function readModuleList(model, moduleId, schema, field, codec) {
  try {
    const mod = new Map(model.state.modules.value).get(moduleId);
    if (!mod) return [];
    const bytes = Array.isArray(mod.value) && mod.value.length ? rawBinary(mod.value[0]) : rawBinary(mod);
    if (!bytes.length) return [];
    const decoded = codec.unpack(schema, bytes);
    return Array.isArray(decoded?.[field]) ? decoded[field] : [];
  } catch {
    return [];
  }
}

function hundredDrawCumulativeTimes(db, roleId, actId) {
  if (!db) return 0;
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='hundred_draw_act_state'").get()) return 0;
    const row = actId > 0
      ? db.prepare('SELECT cumulative_draw_times FROM hundred_draw_act_state WHERE role_id=? AND act_id=?').get(roleId, actId)
      : db.prepare('SELECT SUM(CAST(cumulative_draw_times AS INTEGER)) AS cumulative_draw_times FROM hundred_draw_act_state WHERE role_id=?').get(roleId);
    const total = Number(row?.cumulative_draw_times ?? 0);
    return Number.isSafeInteger(total) && total > 0 ? total : 0;
  } catch {
    return 0;
  }
}

function peakTowerMaxLayer(model, db, codec) {
  let layer = 0;
  if (db) {
    try {
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='peak_tower_state'").get()) {
        const row = db.prepare('SELECT layer, max_layer FROM peak_tower_state WHERE role_id=?').get(model.state.roleId);
        layer = Math.max(layer, Number(row?.max_layer ?? 0), Number(row?.layer ?? 0));
      }
    } catch {}
  }
  try {
    const mod = new Map(model.state.modules.value).get(13);
    if (mod) {
      const bytes = Array.isArray(mod.value) && mod.value.length ? rawBinary(mod.value[0]) : rawBinary(mod);
      if (bytes.length) {
        const decoded = codec.unpack('pb_peak_tower_data', bytes);
        layer = Math.max(layer, Number(decoded?.max_layer ?? 0), Number(decoded?.layer ?? 0));
      }
    }
  } catch {}
  return layer;
}

function sprintBitPosition(tid) {
  // OpenServerSprintMgr indexes receive_data 0-based MSB-first by (tid % 1000) - 1:
  // 53001/49001 (pos 1) -> bit 0 (0x80), 53007 (pos 7) -> bit 6 (0x02).
  const index = Math.max(0, (Number(tid) % 1000) - 1);
  return { byte: Math.floor(index / 8), mask: 0x80 >> (index % 8) };
}

function encodeSprintReceiveBits(taskIds) {
  if (!taskIds.length) return Buffer.alloc(0);
  let maxByte = 0;
  for (const tid of taskIds) {
    const { byte } = sprintBitPosition(tid);
    if (byte > maxByte) maxByte = byte;
  }
  const buf = Buffer.alloc(maxByte + 1);
  for (const tid of taskIds) {
    const { byte, mask } = sprintBitPosition(tid);
    buf[byte] |= mask;
  }
  return buf;
}

function sprintFunctionProgress(model, db, task, cfg, currentDay, codec, tables) {
  const fun = Number(task.progress_fun ?? 0);
  const param = Number(cfg.task_param ?? 0);
  if (fun === 12) return peakTowerMaxLayer(model, db, codec);
  if (fun === 469) return hundredDrawCumulativeTimes(db, model.state.roleId, param);
  if ([452, 453, 454, 455].includes(fun)) {
    const hunter = fun < 454;
    const data = new Map(model.state.modules.value).get(hunter ? 121 : 150);
    const login = codec.unpack(hunter ? 'pb_hunter_arena_login' : 'pb_tournament_login', rawBinary(data));
    const base = hunter ? login.hunter_arena : login.tournament?.base;
    const rank = [452, 454].includes(fun);
    const record = base?.[rank ? 'best_rank' : 'best_stage']?.find(x => x.day_index === currentDay);
    return record ? Number(record.best_value) : rank ? 9999 : 0;
  }
  if (HERO_STAR_FUN_QUALITY.has(fun)) {
    const targetQ = HERO_STAR_FUN_QUALITY.get(fun);
    return (model.heroInfo?.hero_list ?? []).filter(h =>
      heroBaseQuality(h.tid, h.quality, tables) === targetQ && Number(h.star ?? 0) >= param
    ).length;
  }
  if (HERO_QUALITY_FUN_QUALITY.has(fun)) {
    const targetQ = HERO_QUALITY_FUN_QUALITY.get(fun);
    return (model.heroInfo?.hero_list ?? []).filter(h =>
      heroBaseQuality(h.tid, h.quality, tables) === targetQ && Number(h.quality ?? 0) >= param
    ).length;
  }
  if (fun === 435) {
    const equips = readModuleList(model, 514, 'pb_fantasy_equip_login', 'equips', codec);
    return equips.filter(e => Number(e.star ?? 0) >= param).length;
  }
  if (PET_STAR_FUN_QUALITY.has(fun)) {
    const targetQ = PET_STAR_FUN_QUALITY.get(fun);
    const pets = readModuleList(model, 158, 'pb_pet_develop_data', 'pets', codec);
    return pets.filter(p => itemBaseQuality(p.tid, p.quality, tables) === targetQ && Number(p.star ?? 0) >= param).length;
  }
  if (PET_QUALITY_FUN_QUALITY.has(fun)) {
    const targetQ = PET_QUALITY_FUN_QUALITY.get(fun);
    const pets = readModuleList(model, 158, 'pb_pet_develop_data', 'pets', codec);
    return pets.filter(p => itemBaseQuality(p.tid, p.quality, tables) === targetQ && Number(p.quality ?? 0) >= param).length;
  }
  if (ELVES_STAR_FUN_QUALITY.has(fun)) {
    const targetQ = ELVES_STAR_FUN_QUALITY.get(fun);
    const elves = readModuleList(model, 538, 'pb_elves_develop', 'elves', codec);
    return elves.filter(e => itemBaseQuality(e.tid, e.quality, tables) === targetQ && Number(e.star ?? 0) >= param).length;
  }
  if (ELVES_QUALITY_FUN_QUALITY.has(fun)) {
    const targetQ = ELVES_QUALITY_FUN_QUALITY.get(fun);
    const elves = readModuleList(model, 538, 'pb_elves_develop', 'elves', codec);
    return elves.filter(e => itemBaseQuality(e.tid, e.quality, tables) === targetQ && Number(e.quality ?? 0) >= param).length;
  }
  throw new GameError(5, 'Task progress needs an additional gameplay handler');
}

function statisticProgress(model, taskConfig, statExpand, resetType, currentDay, codec, tables) {
  if (!taskConfig || !Array.isArray(taskConfig.stat_expand)) throw new GameError(5, 'Sprint statistics are not configured');
  const statisticsType = Number(taskConfig.data);
  const roleStatistics = [...tables.CountStatistics.values()]
    .filter(row => !row.custom_login && Number(row.type) === ROLE_STATISTICS_TYPE);
  const slot = roleStatistics.findIndex(row => Number(row.tid) === statisticsType);
  if (slot < 0) throw new GameError(5, 'Sprint statistics are not configured');
  const module = new Map(model.state.modules.value).get(21);
  const payload = module?.value?.[slot + 1];
  if (payload == null) return 0;
  let data;
  try {
    data = codec.unpack('pb_count_statics_data', rawBinary(payload));
  } catch {
    throw new GameError(5, 'Sprint statistics are invalid');
  }
  const ids = new Set((statExpand ?? taskConfig.stat_expand).map(String));
  let total = 0n;
  for (const row of data.list ?? []) {
    if (!ids.has(String(row.id))) continue;
    const value = resetType === 1
      ? (Number(row.mod_day ?? 0) === currentDay ? BigInt(row.count_list?.[0] ?? 0) : 0n)
      : BigInt(row.total ?? 0);
    if (value < 0n) throw new GameError(5, 'Sprint statistics are invalid');
    total += value;
  }
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new GameError(5, 'Sprint statistics are invalid');
  return Number(total);
}

export function createSprintService({ store, codec, tables, calendar, now = Date.now }) {
  async function execute(request) {
    const ids=request.task_tid_list;
    if(!Number.isSafeInteger(request.act_id)||!Array.isArray(ids)||!ids.length||ids.length>100||new Set(ids).size!==ids.length||ids.some(id=>!Number.isSafeInteger(id)))throw new GameError(1,'Invalid sprint claim');
    const state=store.state(), modules=new Map(state.modules.value), activity=codec.unpack('pb_act_login',rawBinary(modules.get(92)));
    const group=activity.act_parallel_list.find(group=>group.states_data.some(row=>row.act_id===request.act_id));
    const act=group?.states_data.find(row=>row.act_id===request.act_id);
    const running=calendar
      ? calendar.isActivityRunning(request.act_id,act,activity,Math.floor(now()/1000))
      : Boolean(group&&act?.cur_state_id===50&&!activity.act_pause_list.includes(request.act_id));
    if(!group||!running)throw new GameError(309,'Activity is not running');
    const tuple=await decodeEtf(Buffer.from(group.module_login_data,'base64'));
    if(!(tuple instanceof E.OtpErlangList)||tuple.value.length<2)throw new GameError(5,'Unsupported sprint login layout');
    const taskData=codec.unpack('pb_sprint_task_data',Buffer.from(tuple.value[1].value));
    const configs=ids.map(id=>tables.SprintRankTask.get(id));
    const sprint=tables.SprintType.get(configs[0]?.type);
    if(!sprint||sprint.activity!==request.act_id||configs.some(row=>!row||row.type!==sprint.tid))throw new GameError(1,'Task does not belong to this activity');
    // pb_sprint_rank_task.type_tid is SprintType.tid (e.g. 49 for 12014, 53 for 180015),
    // NOT activity id (confirmed by official capture type_tid=38 for act_id=77066 and proto comment).
    taskData.rank_task_list = (taskData.rank_task_list ?? []).filter(x => Number(x.type_tid) !== request.act_id);
    const row=taskData.rank_task_list.find(row=>Number(row.type_tid)===sprint.tid)??{type_tid:sprint.tid,receive_data:'',day_tasks:[],day_scores:[]};
    const currentDay=dayIndex(now());
    const claimedTaskIds = store.inspect(db => {
      const rows = db.prepare('SELECT task_id, period FROM activity_claims WHERE role_id=? AND act_id=?')
        .all(store.read().state.roleId, request.act_id);
      const active = [];
      for (const entry of rows) {
        const taskCfg = tables.SprintRankTask.get(Number(entry.task_id));
        if (!taskCfg || taskCfg.type !== sprint.tid) continue;
        const expectedPeriod = taskCfg.reset_type === 1 ? String(currentDay) : 'once';
        if (String(entry.period) === expectedPeriod) active.push(Number(entry.task_id));
      }
      return active;
    });
    const next = encodeSprintReceiveBits([...claimedTaskIds, ...ids]);
    row.receive_data=next.toString('base64');row.refresh_day=currentDay;
    if(!taskData.rank_task_list.some(x=>Number(x.type_tid)===sprint.tid))taskData.rank_task_list.push(row);
    tuple.value[1]=binary(codec.pack('pb_sprint_task_data',taskData));
    const encoded=await encodeEtf(tuple);
    const expectedModule=JSON.stringify(modules.get(92));
    group.module_login_data=encoded.toString('base64');
    const moduleBytes=serializedBinary(codec.pack('pb_act_login',activity));
    const result=store.transaction((model,db)=>{
      // The awaited ETF decode precedes the transaction; reject a concurrent activity rewrite.
      if(JSON.stringify(new Map(model.state.modules.value).get(92))!==expectedModule)throw new GameError(1,'Activity changed; retry claim');
      const awards=[];
      for(const cfg of configs){
        const task=tables.TaskType.get(cfg.task_type),period=cfg.reset_type===1?String(currentDay):'once';
        if(!task||![0,1].includes(cfg.reset_type))throw new GameError(5,'Unsupported task reset policy');
        if(db.prepare('SELECT 1 FROM activity_claims WHERE role_id=? AND act_id=? AND task_id=? AND period=?').get(model.state.roleId,request.act_id,cfg.tid,period))throw new GameError(310,'Reward already claimed');
        let progress;
        if(task.progress_type===2){
          progress=statisticProgress(model,task,cfg.stat_expand,cfg.reset_type,currentDay,codec,tables);
        }else{
          progress=sprintFunctionProgress(model,db,task,cfg,currentDay,codec,tables);
        }
        if(!Number.isFinite(progress)||(task.reverse?progress>cfg.task_count:progress<cfg.task_count))throw new GameError(311,'Task progress is insufficient');
        awards.push(...cfg.award);
        if(cfg.rank_score>0)awards.push([cfg.rank_score_item,cfg.rank_score]);
        db.prepare('INSERT INTO activity_claims VALUES (?,?,?,?,?)').run(model.state.roleId,request.act_id,cfg.tid,period,new Date(now()).toISOString());
      }
      const res=grantResources(model,awards,tables,{codec}),value={task_data:row,res};
      const updatedModules=new Map(model.state.modules.value);updatedModules.set(92,moduleBytes);model.state.modules.value=[...updatedModules];
      return {value,data:codec.pack('pb_sprint_rank_task_receive_rsp',value)};
    });
    return result;
  }

function decodeBinaryEtfListSync(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 7 || buf[0] !== 0x83 || buf[1] !== 0x6c) return null;
  const count = buf.readUInt32BE(2);
  let pos = 6;
  const items = [];
  for (let i = 0; i < count; i++) {
    if (pos + 5 > buf.length || buf[pos] !== 0x6d) return null;
    const len = buf.readUInt32BE(pos + 1);
    pos += 5;
    if (pos + len > buf.length) return null;
    items.push(Buffer.from(buf.subarray(pos, pos + len)));
    pos += len;
  }
  if (pos >= buf.length || buf[pos] !== 0x6a) return null;
  return items;
}

function encodeBinaryEtfListSync(items) {
  const parts = [Buffer.alloc(6)];
  parts[0][0] = 0x83;
  parts[0][1] = 0x6c;
  parts[0].writeUInt32BE(items.length, 2);
  for (const item of items) {
    const hdr = Buffer.alloc(5);
    hdr[0] = 0x6d;
    hdr.writeUInt32BE(item.length, 1);
    parts.push(hdr, item);
  }
  parts.push(Buffer.from([0x6a]));
  return Buffer.concat(parts);
}

  function synchronizeLogin(activity, atSeconds = Math.floor(now() / 1000)) {
    const groups = activity?.act_parallel_list;
    if (!Array.isArray(groups) || !groups.length) return;
    const roleId = store.read().state.roleId;
    const currentDay = dayIndex(Number(atSeconds) * 1000);
    const sprintByAct = new Map();
    for (const sprint of tables.SprintType?.values?.() ?? []) {
      if (Number(sprint.activity) > 0) sprintByAct.set(Number(sprint.activity), sprint);
    }
    const claimsByAct = store.inspect(db => {
      const map = new Map();
      const rows = db.prepare('SELECT act_id, task_id, period FROM activity_claims WHERE role_id=?').all(roleId);
      for (const r of rows) {
        const actId = Number(r.act_id);
        if (!sprintByAct.has(actId)) continue;
        const taskCfg = tables.SprintRankTask.get(Number(r.task_id));
        if (!taskCfg || taskCfg.type !== sprintByAct.get(actId).tid) continue;
        const expectedPeriod = taskCfg.reset_type === 1 ? String(currentDay) : 'once';
        if (String(r.period) !== expectedPeriod) continue;
        if (!map.has(actId)) map.set(actId, []);
        map.get(actId).push(Number(r.task_id));
      }
      return map;
    });
    for (const group of groups) {
      const groupActIds = (group.states_data ?? []).map(s => Number(s.act_id)).filter(id => sprintByAct.has(id));
      if (!groupActIds.length || !group.module_login_data) continue;
      const items = decodeBinaryEtfListSync(Buffer.from(group.module_login_data, 'base64'));
      if (!items || items.length < 2) continue;
      let taskData;
      try {
        taskData = codec.unpack('pb_sprint_task_data', items[1]);
      } catch {
        continue;
      }
      let changed = false;
      taskData.rank_task_list ??= [];
      for (const actId of groupActIds) {
        const sprintTid = Number(sprintByAct.get(actId).tid);
        const beforeLen = taskData.rank_task_list.length;
        taskData.rank_task_list = taskData.rank_task_list.filter(x => Number(x.type_tid) !== actId);
        if (taskData.rank_task_list.length !== beforeLen) changed = true;
        const claimed = claimsByAct.get(actId) ?? [];
        const existing = taskData.rank_task_list.find(x => Number(x.type_tid) === sprintTid);
        const rebuilt = encodeSprintReceiveBits(claimed).toString('base64');
        if (existing) {
          if ((existing.receive_data ?? '') !== rebuilt || Number(existing.refresh_day ?? 0) !== currentDay) {
            existing.receive_data = rebuilt;
            existing.refresh_day = currentDay;
            changed = true;
          }
        } else if (claimed.length > 0) {
          taskData.rank_task_list.push({
            type_tid: sprintTid,
            receive_data: rebuilt,
            day_tasks: [],
            day_scores: [],
            refresh_day: currentDay
          });
          changed = true;
        }
      }
      if (changed) {
        items[1] = codec.pack('pb_sprint_task_data', taskData);
        group.module_login_data = encodeBinaryEtfListSync(items).toString('base64');
      }
    }
  }

  return { supports:type=>type===79104, execute, synchronizeLogin };
}
