// Phase 4E: Dynamic ActFrame Activity Adapter Registry + Homeland Hook + Legacy helpers.

const GROWTH_TARGET_ACT_ID = 18003;

// Claim all zero-cost / milestone free gifts: OnlineGift (37010), OpenServerBox (69301/69302),
// FunctionManual (82301), and RankAchieve (43101).
export async function claimFreeGiftsAndManuals({ client, tables }) {
  let claimed = false;

  for (let giftId = 1; giftId <= 6; giftId++) {
    const r = await client.etfRpc(37010, giftId);
    if (!r.err) claimed = true;
  }

  const dayRes = await client.etfRpc(69301, 1);
  if (!dayRes.err) claimed = true;
  for (let progId = 1; progId <= 5; progId++) {
    const r = await client.etfRpc(69302, [1, progId]);
    if (!r.err) claimed = true;
  }

  for (const tid of tables.functionManualTids ?? []) {
    const r = await client.etfRpc(82301, tid);
    if (!r.err) claimed = true;
  }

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

  const freePrivActs = [...actFrameIds].filter(id => id >= 140000 && id < 142000);
  for (const actId of freePrivActs) {
    const r = await client.etfRpc(110601, actId);
    if (!r.err) claimed = true;
  }

  return claimed;
}

// Idle & Homeland Hook (挂机收菜 + 免费快速挂机: 78201/78202 pb_hook_gather_or_preview_req, 78203 pb_hook_fast_gather_req)
export async function runHomelandHook({ client, ctx = null }) {
  let didWork = false;
  for (const hookType of [10, 27]) {
    const prev = await client.pbRpc(78202, 'pb_hook_gather_or_preview_req', { type_list: [hookType] });
    if (!prev.err) didWork = true;
    const gath = await client.pbRpc(78201, 'pb_hook_gather_or_preview_req', { type_list: [hookType] });
    if (!gath.err) didWork = true;
  }
  const fast = await client.pbRpc(78203, 'pb_hook_fast_gather_req', { type: 10, count: 1 });
  if (!fast.err) didWork = true;
  if (didWork) ctx?.recordCoverage?.('activities', 'homeland_hook');
  return didWork;
}

// Phase 4E: Dynamic ActFrame Activity Adapter Engine.
// Reads active activity IDs from login module 183 + server activity_instances and dispatches
// to matching adapters while silently skipping fail-closed (code 5) or inactive families.
export async function runDynamicActFrameActivities(ctx) {
  const { client, snapshot } = ctx;
  const activeIds = new Set([
    ...(snapshot?.actFrameIds ?? []),
    ...(ctx.hints?.activeActivities ?? []).map(a => Number(a.actId ?? 0))
  ]);
  activeIds.delete(0);

  let didWork = false;
  const mark = tag => { didWork = true; ctx.recordCoverage('activities', tag); };

  // 1. Diamond Bank (137000..138999): 110201 tasks + 110202 tier award
  for (const actId of activeIds) {
    if (actId < 137000 || actId >= 139000) continue;
    for (let taskIdx = 1; taskIdx <= 14; taskIdx++) {
      if (ctx.isDoneToday(`db_${actId}_${taskIdx}`)) continue;
      const r = await client.pbRpc(110201, 'pb_diamond_bank_act_base_req', {
        act_id: String(actId),
        value: [String(taskIdx)]
      });
      if (!r.err) {
        ctx.markDoneToday(`db_${actId}_${taskIdx}`);
        mark('diamond_bank_110201');
      } else if (r.err === 310 || r.err === 307) {
        ctx.markDoneToday(`db_${actId}_${taskIdx}`);
      }
    }
    const awardRes = await client.etfRpc(110202, actId);
    if (!awardRes.err) mark('diamond_bank_110202');
  }

  // 2. Free Privilege (140000..141999): 110601 / 110602
  for (const actId of activeIds) {
    if (actId < 140000 || actId >= 142000) continue;
    if (!ctx.isDoneToday(`fp_${actId}`)) {
      const r = await client.etfRpc(110601, actId);
      if (!r.err) {
        ctx.markDoneToday(`fp_${actId}`);
        mark('free_privilege_110601');
      }
    }
  }

  // 3. Accumulated Recharge Activity (98620) for spenders
  if (ctx.spentCents > 0) {
    for (const actId of activeIds) {
      if (actId < 100000) continue;
      for (let tier = 1; tier <= 6; tier++) {
        if (ctx.isDoneToday(`acc_${actId}_${tier}`)) continue;
        const r = await client.pbRpc(98620, 'pb_acc_recharge_award_req', {
          act_id: actId,
          award_tid: tier
        });
        if (!r.err) {
          ctx.markDoneToday(`acc_${actId}_${tier}`);
          mark('acc_recharge_98620');
        } else {
          break;
        }
      }
    }
  }

  // 4. Buy Skin Free Award (104001)
  if (!ctx.isDoneToday('buy_skin_free_104001')) {
    for (const actId of activeIds) {
      const r = await client.pbRpc(104001, 'pb_buy_skin_free_req', { act_id: actId, item_id: 1 });
      if (!r.err) {
        ctx.markDoneToday('buy_skin_free_104001');
        mark('buy_skin_free_104001');
        break;
      }
    }
  }

  // 5. Group Buy Activity (100601 / 100602) & HelpUp Activity (116001 / 116002 / 116004)
  if (!ctx.isDoneToday('group_buy_100602')) {
    const g1 = await client.etfRpc(100601, []);
    if (!g1.err) {
      const g2 = await client.etfRpc(100602, []);
      if (!g2.err) {
        ctx.markDoneToday('group_buy_100602');
        mark('group_buy_100602');
      }
    }
  }
  if (!ctx.isDoneToday('help_up_daily')) {
    for (const cmd of [116004, 116001, 116002]) {
      const r = await client.etfRpc(cmd, []);
      if (!r.err) mark(`help_up_${cmd}`);
    }
    ctx.markDoneToday('help_up_daily');
  }

  // 6. Slot Game (110801/110802), Wish Tree (91703), Wish Treasure (97101), Fishing Book (110304)
  if (!ctx.isDoneToday('dynamic_minigames_daily')) {
    for (const [cmd, tag] of [
      [110802, 'slot_game_110802'],
      [91703, 'wish_tree_91703'],
      [97101, 'wish_treasure_97101'],
      [110304, 'fishing_book_110304'],
      [102002, 'puzzle_act_102002'],
      [102603, 'mushroom_act_102603'],
      [60003, 'magic_draw_60003'],
      [60004, 'magic_draw_60004'],
      [100301, 'hero_draw_act_100301']
    ]) {
      if (ctx.isBudgetExhausted()) break;
      const r = await client.etfRpc(cmd, []);
      if (!r.err) mark(tag);
    }
    ctx.markDoneToday('dynamic_minigames_daily');
  }

  return didWork;
}
