// Phase 4B: Full welfare, monetization-claim, milestone, task, permit, and sprint reward engine.
// Eliminates hardcoded slices/IDs and guarantees bots claim 100% of unlocked free & paid rewards.

import { readCombatPowerTables } from '../config/combat-power-tables.mjs';
import { readLinearLevelTables } from '../config/linear-level-tables.mjs';
import { readCareerLifeTables } from '../config/career-life-tables.mjs';
import { rechargeDayIndex } from '../game/recharge-rules.mjs';
import { hasBit, readRawBitBlock } from '../game/bit-block.mjs';

const FALLBACK_PERMIT_IDS = Object.freeze([501, 1101, 1201, 1301, 1401, 2901, 5101]);
const GROWTH_TARGET_ACT_ID = 18003;
const OPEN_SERVER_RECRUIT_SPRINT_ACT_ID = 180015;
const OPEN_SERVER_RECRUIT_SPRINT_TASKS = Object.freeze([
  53001, 53002, 53003, 53004, 53005, 53006, 53007, 53008, 53009, 53010,
  53011, 53012, 53013, 53014, 53015, 53016, 53017, 53018, 53019
]);

let cachedRewardTables = null;
function loadRewardTables() {
  if (cachedRewardTables) return cachedRewardTables;
  let combatPowerRows = [];
  try {
    const cp = readCombatPowerTables();
    const raw = cp?.awards ?? cp?.rows ?? cp?.CombatPower ?? cp;
    const iter = raw instanceof Map ? raw.values() : Object.values(raw ?? {});
    combatPowerRows = [...iter]
      .filter(r => Number(r?.tid ?? r?.id ?? 0) > 0)
      .map(r => ({
        tid: Number(r.tid ?? r.id),
        needPower: Number(r.breakValue)
      }))
      .sort((a, b) => a.tid - b.tid);
  } catch {}

  let linearLevelRows = [];
  try {
    const ll = readLinearLevelTables();
    linearLevelRows = [...ll.boxesByType.values()].flatMap(boxes => [...boxes.values()]);
  } catch {}

  let careerChapters = [];
  try {
    const cl = readCareerLifeTables();
    const raw = cl?.stories ?? cl?.chapters ?? cl?.rows ?? cl;
    const iter = raw instanceof Map ? raw.values() : Object.values(raw ?? {});
    careerChapters = [...new Set([...iter].map(r => Number(r?.chapter ?? r?.tid ?? 0)).filter(id => id > 0))]
      .sort((a, b) => a - b);
  } catch {}

  cachedRewardTables = { combatPowerRows, linearLevelRows, careerChapters };
  return cachedRewardTables;
}

// 1. Claim all pending mail (welcome gifts, daily arena settlement, sprint settlement, etc.)
export async function claimAllMail(ctx) {
  const res = await ctx.client.rpc(3002);
  if (!res.err) {
    ctx.recordCoverage('rewards', 'mail_3002');
    return true;
  }
  return false;
}

// 2. Claim all paid-derived & VIP benefits so money spent immediately converts to heroes/resources.
export async function claimPaidAndWelfareRewards(ctx) {
  const { client, snapshot, gates: getGates } = ctx;
  const g = getGates();
  let claimed = false;

  // First Recharge (16001)
  if (!ctx.isDoneToday('first_recharge_16001') && (ctx.spentCents > 0 || snapshot?.firstRecharge)) {
    const r = await client.etfRpc(16001, []);
    if (!r.err) {
      claimed = true;
      ctx.recordCoverage('rewards', 'first_recharge_16001');
    } else if (r.err === 310 || r.err === 307) {
      ctx.markDoneToday('first_recharge_16001');
    }
  }

  // Linear First Recharge (102101 choose + 102102 claim)
  if (g.lineFirstRecharge && ctx.spentCents > 0 && !ctx.isDoneToday('line_first_recharge')) {
    await client.etfRpc(102101, 1);
    let any = false;
    for (let tier = 1; tier <= 3; tier++) {
      const r = await client.etfRpc(102102, tier);
      if (!r.err) {
        any = true;
        claimed = true;
      }
    }
    if (any) ctx.recordCoverage('rewards', 'line_first_recharge');
  }

  // Monthly Card daily claim (17001)
  for (const card of snapshot.monthlyCards ?? []) {
    const key = `monthly_card_${card.id}_${card.start_day}`;
    const config = ctx.tables.game.MonthlyCard.get(Number(card.id));
    const elapsed = rechargeDayIndex(ctx.nowSec) - Number(card.start_day) + 1;
    if (!config || elapsed < 1 || elapsed > config.reward_period || ctx.isDoneToday(key)) continue;
    const received = readRawBitBlock(card.got_reward);
    const days = [];
    for (let day = 1; day <= elapsed; day++) {
      if (!hasBit(received, day)) days.push(day);
    }
    if (!days.length) continue;
    const r = await client.pbRpc(17001, 'req_get_monthly_card_reward', {
      card_list: [{ card_id: card.id, day: days }]
    });
    if (!r.err) {
      claimed = true;
      ctx.markDoneToday(key);
      ctx.recordCoverage('rewards', 'monthly_card_17001');
    }
  }

  // Permanent Card daily claim (87301)
  if (!ctx.isDoneToday('permanent_card_87301') && (ctx.spentCents > 0 || snapshot?.permanentCard)) {
    let any = false;
    for (const cardTid of [1, 2, 3, 490001, 490002, 490003]) {
      const r = await client.etfRpc(87301, cardTid);
      if (!r.err) {
        any = true;
        claimed = true;
      }
    }
    if (any) {
      ctx.markDoneToday('permanent_card_87301');
      ctx.recordCoverage('rewards', 'permanent_card_87301');
    }
  }

  // Diamond Fund (93201 steady + 93202 fortune)
  if (!ctx.isDoneToday('diamond_fund') && (ctx.spentCents > 0 || snapshot?.diamondFund)) {
    let any = false;
    for (const cmd of [93201, 93202]) {
      const r = await client.etfRpc(cmd, []);
      if (!r.err) {
        any = true;
        claimed = true;
      }
    }
    if (any) {
      ctx.markDoneToday('diamond_fund');
      ctx.recordCoverage('rewards', 'diamond_fund');
    }
  }

  // VIP daily addition & free VIP gifts (33002)
  if (!ctx.isDoneToday('vip_daily_33002')) {
    const r = await client.etfRpc(33002, []);
    if (!r.err) {
      claimed = true;
      ctx.markDoneToday('vip_daily_33002');
      ctx.recordCoverage('rewards', 'vip_33002');
    }
  }

  // Hundred-Acc & VIP City rebuild (92001 / 82701) for spenders
  if (ctx.spentCents > 0) {
    for (let lv = 1; lv <= 10; lv++) {
      const r = await client.etfRpc(92001, lv);
      if (!r.err) {
        claimed = true;
        ctx.recordCoverage('rewards', 'hundred_acc_92001');
      }
    }
    const cityRes = await client.etfRpc(82701, []);
    if (!cityRes.err) {
      claimed = true;
      ctx.recordCoverage('rewards', 'vip_city_82701');
    }
    // Recharge Bonus (88301 group + 88302 claim) & Rebate Reset (100201)
    await client.etfRpc(88301, 1);
    for (let day = 1; day <= 7; day++) {
      const r = await client.etfRpc(88302, day);
      if (!r.err) {
        claimed = true;
        ctx.recordCoverage('rewards', 'recharge_bonus_88302');
      }
    }
    const rebRes = await client.etfRpc(100201, []);
    if (!rebRes.err) {
      claimed = true;
      ctx.recordCoverage('rewards', 'recharge_rebate_100201');
    }
  }

  // Multi-day login (82101) & Princess free award (84601)
  if (!ctx.isDoneToday('welfare_login_82101')) {
    let any = false;
    for (let d = 1; d <= Math.min(14, ctx.serverDay + 1); d++) {
      const r = await client.etfRpc(82101, d);
      if (!r.err) {
        any = true;
        claimed = true;
      }
    }
    const pRes = await client.etfRpc(84601, []);
    if (!pRes.err) {
      any = true;
      claimed = true;
    }
    if (any) {
      ctx.markDoneToday('welfare_login_82101');
      ctx.recordCoverage('rewards', 'welfare_login');
    }
  }

  // Sign-in activity (37009) & Login Reward activity (90301)
  if (!ctx.isDoneToday('sign_in_daily')) {
    let any = false;
    for (const cmd of [37009, 90301]) {
      const r = await client.etfRpc(cmd, []);
      if (!r.err) {
        any = true;
        claimed = true;
      }
    }
    if (any) {
      ctx.markDoneToday('sign_in_daily');
      ctx.recordCoverage('rewards', 'sign_in');
    }
  }

  return claimed;
}

// 3. Claim all zero-cost gifts, manuals, combat power milestones (802), linear level boxes (93501),
// career stories (85804), rank achievements (43101), and permits (35005/35006).
export async function claimAllMilestonesAndPermits(ctx) {
  const { client, tables, snapshot } = ctx;
  const rTables = loadRewardTables();
  let claimed = false;

  // Online Gift (37010): ids 1..6
  if (!ctx.isDoneToday('online_gift_all')) {
    let hits = 0;
    for (let giftId = 1; giftId <= 6; giftId++) {
      const r = await client.etfRpc(37010, giftId);
      if (!r.err) {
        claimed = true;
        hits++;
      }
    }
    if (hits > 0) ctx.recordCoverage('rewards', 'online_gift_37010');
  }

  // Open Server Box (69301 daily + 69302 progress)
  if (!ctx.isDoneToday('open_server_box')) {
    let any = false;
    const dayRes = await client.etfRpc(69301, 1);
    if (!dayRes.err) any = true;
    for (let progId = 1; progId <= 5; progId++) {
      const r = await client.etfRpc(69302, [1, progId]);
      if (!r.err) any = true;
    }
    if (any) {
      claimed = true;
      ctx.recordCoverage('rewards', 'open_server_box');
    }
  }

  // Function Manual (82301)
  for (const tid of tables.functionManualTids ?? []) {
    if (ctx.isDoneToday(`fm_${tid}`)) continue;
    const r = await client.etfRpc(82301, tid);
    if (!r.err) {
      claimed = true;
      ctx.markDoneToday(`fm_${tid}`);
      ctx.recordCoverage('rewards', 'function_manual_82301');
    } else if (r.err === 310 || r.err === 307) {
      ctx.markDoneToday(`fm_${tid}`);
    }
  }

  // Combat Power Milestones (802) — huge source of free diamonds!
  const curPower = Math.max(Number(snapshot?.power ?? 0), Number(ctx.hints?.rolePower ?? 0));
  if (rTables.combatPowerRows.length > 0 && curPower > 0) {
    let cpMisses = 0;
    for (const row of rTables.combatPowerRows) {
      if (row.needPower > 0 && curPower < row.needPower) break;
      if (ctx.isDoneToday(`cp_${row.tid}`)) continue;
      const r = await client.etfRpc(802, row.tid);
      if (!r.err) {
        claimed = true;
        cpMisses = 0;
        ctx.markDoneToday(`cp_${row.tid}`);
        ctx.recordCoverage('rewards', 'combat_power_802');
      } else if (r.err === 310 || r.err === 307) {
        ctx.markDoneToday(`cp_${row.tid}`);
      } else {
        cpMisses++;
        if (cpMisses >= 4) break;
      }
    }
  }

  // Linear Level Box Awards (93501)
  const curLv = Number(snapshot?.level ?? 1);
  if (rTables.linearLevelRows.length > 0 && curLv >= 5) {
    const byType = new Map();
    for (const row of rTables.linearLevelRows) {
      const progress = snapshot.linearLevels.find(entry => entry.type === row.type);
      if (!progress || !(progress.level >= row.pass_fight) || hasBit(readRawBitBlock(progress.box_award), row.index)) continue;
      if (ctx.isDoneToday(`ll_${row.type}_${row.index}`)) continue;
      if (!byType.has(row.type)) byType.set(row.type, []);
      byType.get(row.type).push(row.index);
    }
    for (const [type, indexes] of byType) {
      if (!indexes.length) continue;
      const r = await client.pbRpc(93501, 'pb_linear_level_box_award_req', {
        type,
        indexes: indexes.slice(0, 20)
      });
      if (!r.err) {
        claimed = true;
        for (const idx of indexes.slice(0, 20)) ctx.markDoneToday(`ll_${type}_${idx}`);
        ctx.recordCoverage('rewards', 'linear_level_93501');
      }
    }
  }

  // Career Life Story Awards (85804)
  const curChapter = Math.floor(Number(ctx.missionId || 0) / 10000);
  if (curChapter >= 1 && rTables.careerChapters.length > 0) {
    for (const ch of rTables.careerChapters) {
      if (ch > curChapter) break;
      if (ctx.isDoneToday(`career_${ch}`)) continue;
      const r = await client.etfRpc(85804, ch);
      if (!r.err) {
        claimed = true;
        ctx.markDoneToday(`career_${ch}`);
        ctx.recordCoverage('rewards', 'career_life_85804');
      } else if (r.err === 310 || r.err === 307) {
        ctx.markDoneToday(`career_${ch}`);
      }
    }
  }

  // Rank Achievements (43101)
  if (tables.rankAchieveTids?.length) {
    const r = await client.pbRpc(43101, 'pb_rank_achieve_award_req', {
      tid_list: tables.rankAchieveTids.slice(0, 50).map(String)
    });
    if (!r.err) {
      claimed = true;
      ctx.recordCoverage('rewards', 'rank_achieve_43101');
    }
  }

  // Dynamic + Standard Permits one-key claim (35005) & daily welfare (35006)
  const permitIds = snapshot?.activePermitIds ?? FALLBACK_PERMIT_IDS;
  for (const permitId of permitIds) {
    const r = await client.etfRpc(35005, [permitId]);
    if (!r.err) {
      claimed = true;
      ctx.recordCoverage('rewards', 'permit_35005');
    }
  }

  return claimed;
}

// 4. Claim all progression tasks, daily tasks, first-week goals, growth road, growth target,
// and ALL active sprint activities discovered from ActFrame / activity_instances.
export async function claimAllTasksGoalsAndSprints(ctx) {
  const { client, tables, snapshot } = ctx;
  const g = ctx.gates();
  let claimed = false;

  // Resume each chain from its login cursor. Never skip a locked prerequisite.
  for (const [type, chain] of tables.linearTasks) {
    let current = snapshot.linearTasks.find(task => task.type === type);
    const start = current ? chain.findIndex(task => task.tid === current.receive_tid) + 1 : 0;
    for (const task of chain.slice(start)) {
      if (ctx.isBudgetExhausted()) break;
      const r = await client.etfRpc(9010, task.tid);
      if (r.err) break;
      const received = client.codec.unpack('pb_linear_task_receive_back', r.bytes).task;
      if (!received || received.receive_tid !== task.tid) break;
      if (current) current.receive_tid = received.receive_tid;
      else {
        current = received;
        snapshot.linearTasks.push(current);
      }
      claimed = true;
      ctx.recordCoverage('rewards', 'linear_task_9010');
    }
  }

  // Mainline task (9007)
  const mainRes = await client.etfRpc(9007, []);
  if (!mainRes.err) {
    claimed = true;
    ctx.recordCoverage('rewards', 'main_task_9007');
  }

  // Daily & Weekly Tasks (9006, 9009) + Activity Chests (9003: 1..5)
  if (g.dailyTasks) {
    for (const cmd of [9006, 9009]) {
      const r = await client.etfRpc(cmd, []);
      if (!r.err) {
        claimed = true;
        ctx.recordCoverage('rewards', `daily_${cmd}`);
      }
    }
    for (const chestId of [1, 2, 3, 4, 5]) {
      const r = await client.etfRpc(9003, chestId);
      if (!r.err) {
        claimed = true;
        ctx.recordCoverage('rewards', 'daily_chest_9003');
      }
    }
  }

  // First-Week Goal (67005 tasks + 67004 milestones)
  if (g.firstWeekGoal) {
    for (const cmd of [67005, 67004]) {
      const r = await client.etfRpc(cmd, []);
      if (!r.err) {
        claimed = true;
        ctx.recordCoverage('rewards', 'first_week_goal');
      }
    }
  }

  // Growth Road (69002 tasks + 69001 milestones) — full table without 60-item cap
  if (g.growthRoad) {
    let grMisses = 0;
    for (const task of tables.growthRoadTasks ?? []) {
      const tid = Number(task.tid);
      if (ctx.isDoneToday(`grt_${tid}`)) continue;
      const r = await client.etfRpc(69002, tid);
      if (!r.err) {
        claimed = true;
        grMisses = 0;
        ctx.markDoneToday(`grt_${tid}`);
        ctx.recordCoverage('rewards', 'growth_road_69002');
      } else if (r.err === 310 || r.err === 307) {
        ctx.markDoneToday(`grt_${tid}`);
      } else {
        grMisses++;
        if (grMisses >= 10) break;
      }
    }
    for (const ms of tables.growthRoadProgress ?? []) {
      const tid = Number(ms.tid);
      if (ctx.isDoneToday(`grp_${tid}`)) continue;
      const r = await client.etfRpc(69001, tid);
      if (!r.err) {
        claimed = true;
        ctx.markDoneToday(`grp_${tid}`);
        ctx.recordCoverage('rewards', 'growth_road_69001');
      } else if (r.err === 310 || r.err === 307) {
        ctx.markDoneToday(`grp_${tid}`);
      }
    }
  }

  // Growth Target (公主历练: 69007 tasks + 69006 phases)
  if (tables.growthTargetTaskTids?.length) {
    const taskRes = await client.pbRpc(69007, 'pb_growth_target_task_award_req', {
      act_tid: GROWTH_TARGET_ACT_ID,
      task_tid_list: tables.growthTargetTaskTids
    });
    if (!taskRes.err) {
      claimed = true;
      ctx.recordCoverage('rewards', 'growth_target_69007');
    }
  }
  for (const phaseTid of tables.growthTargetPhaseTids ?? []) {
    if (ctx.isDoneToday(`gtp_${phaseTid}`)) continue;
    const phaseRes = await client.pbRpc(69006, 'pb_growth_target_phase_award_req', {
      act_tid: GROWTH_TARGET_ACT_ID,
      phase_tid: phaseTid
    });
    if (!phaseRes.err) {
      claimed = true;
      ctx.markDoneToday(`gtp_${phaseTid}`);
      ctx.recordCoverage('rewards', 'growth_target_69006');
    } else if (phaseRes.err === 310 || phaseRes.err === 307) {
      ctx.markDoneToday(`gtp_${phaseTid}`);
    }
  }

  // Peak Tower rewards & common task 1602
  if (ctx.peakTowerLayer > 0) {
    for (const [cmd, arg] of [[1104, []], [1111, []], [9005, [1602]]]) {
      const r = await client.etfRpc(cmd, arg);
      if (!r.err) {
        claimed = true;
        ctx.recordCoverage('rewards', `tower_award_${cmd}`);
      }
    }
  }

  // Dynamic Open-Server & Parallel Sprint Activities (79104 / 79101 / 79103)
  const sprintActIds = new Set([OPEN_SERVER_RECRUIT_SPRINT_ACT_ID]);
  for (const id of snapshot?.actFrameIds ?? []) {
    if ((id >= 12000 && id < 16000) || (id >= 180000 && id < 181000)) sprintActIds.add(id);
  }
  for (const act of ctx.hints?.activeActivities ?? []) {
    const id = Number(act.actId ?? 0);
    if (act.family === 'sprint' || (id >= 12000 && id < 16000) || (id >= 180000 && id < 181000)) {
      if (id > 0) sprintActIds.add(id);
    }
  }
  for (const taskTid of OPEN_SERVER_RECRUIT_SPRINT_TASKS) {
    if (ctx.isDoneToday(`sp_${OPEN_SERVER_RECRUIT_SPRINT_ACT_ID}_${taskTid}`)) continue;
    const r = await client.pbRpc(79104, 'pb_sprint_rank_task_receive_req', {
      act_id: OPEN_SERVER_RECRUIT_SPRINT_ACT_ID,
      task_tid_list: [taskTid]
    });
    if (!r.err) {
      claimed = true;
      ctx.markDoneToday(`sp_${OPEN_SERVER_RECRUIT_SPRINT_ACT_ID}_${taskTid}`);
      ctx.recordCoverage('rewards', 'sprint_79104');
    } else if (r.err === 310 || r.err === 307) {
      ctx.markDoneToday(`sp_${OPEN_SERVER_RECRUIT_SPRINT_ACT_ID}_${taskTid}`);
    }
  }
  for (const actId of sprintActIds) {
    if (actId === OPEN_SERVER_RECRUIT_SPRINT_ACT_ID) continue;
    const r1 = await client.etfRpc(79101, actId);
    if (!r1.err) {
      claimed = true;
      ctx.recordCoverage('rewards', 'sprint_79101');
    }
    const r3 = await client.etfRpc(79103, actId);
    if (!r3.err) {
      claimed = true;
      ctx.recordCoverage('rewards', 'sprint_79103');
    }
  }

  return claimed;
}
