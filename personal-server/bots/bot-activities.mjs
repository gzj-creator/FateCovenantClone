const GROWTH_TARGET_ACT_ID = 18003;
const DIAMOND_BANK_FALLBACK_ACT_IDS = Object.freeze([138001, 138002, 138003, 138004, 138005]);

// Claim all zero-cost / milestone free gifts: OnlineGift (37010), OpenServerBox (69301/69302),
// FunctionManual (82301), and RankAchieve (43101).
export async function claimFreeGiftsAndManuals({ client, tables }) {
  let claimed = false;

  // Online Gift (37010): try ids 1..6
  for (let giftId = 1; giftId <= 6; giftId++) {
    const r = await client.etfRpc(37010, giftId);
    if (!r.err) claimed = true;
  }

  // Open Server Box (69301 daily + 69302 progress)
  const dayRes = await client.etfRpc(69301, 1);
  if (!dayRes.err) claimed = true;
  for (let progId = 1; progId <= 5; progId++) {
    const r = await client.etfRpc(69302, [1, progId]);
    if (!r.err) claimed = true;
  }

  // Function Manual (82301): claim all unlocked feature manual rewards
  for (const tid of tables.functionManualTids ?? []) {
    const r = await client.etfRpc(82301, tid);
    if (!r.err) claimed = true;
  }

  // Rank Achievements (43101)
  if (tables.rankAchieveTids?.length) {
    const r = await client.pbRpc(43101, 'pb_rank_achieve_award_req', {
      tid_list: tables.rankAchieveTids.slice(0, 40).map(String)
    });
    if (!r.err) claimed = true;
  }

  return claimed;
}

// Claim GrowthTarget (公主历练 69007/69006), DiamondBank free tasks & tier awards (110201/110202),
// and FreePrivilege activation (110601).
export async function claimGrowthTargetAndActivities({ client, tables, snapshot }) {
  let claimed = false;

  // 1. Growth Target (公主历练: act_tid 18003)
  if (tables.growthTargetTaskTids?.length) {
    const taskRes = await client.pbRpc(69007, 'pb_growth_target_task_award_req', {
      act_tid: GROWTH_TARGET_ACT_ID,
      task_tid_list: tables.growthTargetTaskTids
    });
    if (!taskRes.err) claimed = true;
  }
  for (const phaseTid of tables.growthTargetPhaseTids ?? []) {
    const phaseRes = await client.pbRpc(69006, 'pb_growth_target_phase_award_req', {
      act_tid: GROWTH_TARGET_ACT_ID,
      phase_tid: phaseTid
    });
    if (!phaseRes.err) claimed = true;
  }

  // 2. Diamond Bank (钻石储蓄罐: 110201 tasks + 110202 tier award) — only when active in module 183
  const actFrameIds = new Set(snapshot.actFrameIds ?? []);
  const diamondBankActs = [...actFrameIds].filter(id => id >= 137000 && id < 139000);
  for (const actId of diamondBankActs) {
    for (let taskIdx = 1; taskIdx <= 14; taskIdx++) {
      const r = await client.pbRpc(110201, 'pb_diamond_bank_act_base_req', {
        act_id: String(actId),
        value: [String(taskIdx)]
      });
      if (!r.err) claimed = true;
    }
    const awardRes = await client.etfRpc(110202, actId);
    if (!awardRes.err) claimed = true;
  }

  // 3. Free Privilege (免费特权: 110601)
  const freePrivActs = [...actFrameIds].filter(id => id >= 140000 && id < 142000);
  for (const actId of freePrivActs) {
    const r = await client.etfRpc(110601, actId);
    if (!r.err) claimed = true;
  }

  return claimed;
}

// Idle & Homeland Hook (挂机收菜 + 免费快速挂机: 78201/78202 pb_hook_gather_or_preview_req, 78203 pb_hook_fast_gather_req)
export async function runHomelandHook({ client }) {
  let didWork = false;
  for (const hookType of [10, 27]) {
    const prev = await client.pbRpc(78202, 'pb_hook_gather_or_preview_req', { type_list: [hookType] });
    if (!prev.err) didWork = true;
    const gath = await client.pbRpc(78201, 'pb_hook_gather_or_preview_req', { type_list: [hookType] });
    if (!gath.err) didWork = true;
  }
  const fast = await client.pbRpc(78203, 'pb_hook_fast_gather_req', { type: 10, count: 1 });
  if (!fast.err) didWork = true;
  return didWork;
}
