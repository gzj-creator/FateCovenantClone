// Phase 4D: Deep Guild & Social Ecosystem for Smart Bot v2.
// Covers guild join/create/approve, daily contribution, active chests & welfare (21026/21030),
// guild red envelopes (83101-83108), guild camp/activity claims, friends (20001-20011),
// and community support (46001/46002).

import { BOT_GUILD_NAMES } from './bot-config.mjs';

export async function runGuildEcosystem(ctx) {
  const { client, bot, config, rand } = ctx;
  if (!ctx.gates().guild) return false;
  const hints = ctx.hints ?? await ctx.fetchHints();

  // 1. Join or create a guild if currently unaligned.
  if (!ctx.guildId) {
    const realGuilds = (hints?.realPlayerGuilds ?? []).filter(g => Number(g.member_count ?? 0) < 50);
    if (config.social.autoJoinRealPlayerGuilds && realGuilds.length > 0) {
      const picked = realGuilds[Math.floor(rand() * realGuilds.length)];
      const applyRes = await client.etfRpc(21002, Number(picked.guild_id));
      if (!applyRes.err) {
        ctx.recordCoverage('guild', 'join_real_guild');
        return true;
      }
    }
    const currentBotGuildCount = Number(hints?.botGuildCount ?? 0);
    if (
      config.social.allowBotCreateGuilds &&
      (bot.tier === 'whale' || bot.tier === 'dolphin') &&
      currentBotGuildCount < config.social.maxBotGuilds
    ) {
      const guildName = BOT_GUILD_NAMES[currentBotGuildCount % BOT_GUILD_NAMES.length];
      const createRes = await client.pbRpc(21001, 'pb_req_create_guild', {
        name: guildName,
        badge: 1,
        notice: '欢迎各位冒险者，每日活跃互助！'
      });
      if (!createRes.err) {
        try {
          const back = client.codec.unpack('pb_guild_create_back', createRes.bytes);
          ctx.guildId = String(back?.guild?.id ?? '') || ctx.guildId;
        } catch {}
        ctx.recordCoverage('guild', 'create_guild');
        return true;
      }
    }
    // Balance across open guilds by preferring least-populated guilds first.
    const recRes = await client.etfRpc(21004, []);
    if (!recRes.err && recRes.bytes.length) {
      try {
        const recs = client.codec.unpack('pb_res_recommends', recRes.bytes);
        const openGuilds = (recs?.guild_infos ?? [])
          .filter(g => Number(g.member_count ?? 0) < 50)
          .sort((a, b) => Number(a.member_count ?? 0) - Number(b.member_count ?? 0));
        if (openGuilds[0]?.id) {
          const applyRes = await client.etfRpc(21002, Number(openGuilds[0].id));
          if (!applyRes.err) {
            ctx.recordCoverage('guild', 'join_bot_guild');
            return true;
          }
        }
      } catch {}
    }
    return false;
  }

  let didWork = false;

  // 2. Approve pending member applications if this bot is a guild leader/officer.
  const pendingGuildApplies = hints?.pendingGuildApplies ?? [];
  if (pendingGuildApplies.length > 0) {
    const approveRes = await client.pbRpc(21003, 'pb_req_handle_join_apply', {
      applies: pendingGuildApplies.map(String),
      guild_id: String(ctx.guildId),
      agree: true
    });
    if (!approveRes.err) {
      didWork = true;
      ctx.recordCoverage('guild', 'approve_applies');
    }
  }

  // 3. Daily Guild Contribution (21016)
  if (!ctx.isDoneToday('guild_contrib_21016')) {
    const contribRes = await client.etfRpc(21016, []);
    if (!contribRes.err) {
      didWork = true;
      ctx.markDoneToday('guild_contrib_21016');
      ctx.recordCoverage('guild', 'contrib_21016');
    }
  }

  // 4. Guild Active Boxes (21026) & Guild Pay Welfare Awards (21030)
  for (let boxId = 1; boxId <= 5; boxId++) {
    const r = await client.etfRpc(21026, boxId);
    if (!r.err) {
      didWork = true;
      ctx.recordCoverage('guild', 'box_21026');
    }
  }
  const payRes = await client.etfRpc(21030, []);
  if (!payRes.err) {
    didWork = true;
    ctx.recordCoverage('guild', 'pay_award_21030');
  }

  // 5. Guild Red Envelopes (83103 list -> 83101/83108 fetch -> 83106 thanks)
  const reDataRes = await client.etfRpc(83103, []);
  if (!reDataRes.err && reDataRes.bytes.length) {
    let reData = null;
    try { reData = client.codec.unpack('pb_guild_red_envelope_data', reDataRes.bytes); } catch {}
    const envelopes = reData?.envelopes ?? reData?.list ?? reData?.envelope_list ?? [];
    for (const env of envelopes) {
      const envId = Number(env?.id ?? env?.uid ?? env?.envelope_id ?? 0);
      if (envId <= 0) continue;
      const fetchRes = await client.etfRpc(83101, envId);
      if (!fetchRes.err) {
        didWork = true;
        ctx.recordCoverage('guild', 'red_envelope_fetch_83101');
        await client.etfRpc(83106, envId);
      }
    }
    // Send any owned unsent red envelopes (83102) so real guildmates benefit too.
    const unsent = reData?.unsend_list ?? reData?.unsent_list ?? reData?.can_send_list ?? [];
    for (const item of unsent.slice(0, 2)) {
      const tid = Number(item?.tid ?? item?.id ?? item ?? 0);
      if (tid <= 0) continue;
      const sendRes = await client.etfRpc(83102, tid);
      if (!sendRes.err) {
        didWork = true;
        ctx.recordCoverage('guild', 'red_envelope_send_83102');
      }
    }
  }

  return didWork;
}

export async function runFriendEcosystem(ctx) {
  const { client, config, roleId } = ctx;
  if (!ctx.gates().friends) return false;
  const hints = ctx.hints ?? await ctx.fetchHints();
  let didWork = false;

  const incomingApplies = hints?.pendingFriendApplies ?? [];
  if (config.social.autoAcceptFriendRequests && incomingApplies.length > 0) {
    const agreeRes = await client.etfRpc(20003, incomingApplies.map(Number));
    if (!agreeRes.err) {
      didWork = true;
      ctx.recordCoverage('guild', 'friend_accept_20003');
    }
  }

  const friendIds = hints?.friendIds ?? [];
  if (config.social.autoExchangeFriendship && friendIds.length > 0) {
    const giftRes = await client.etfRpc(20011, [friendIds.map(Number), friendIds.map(Number)]);
    if (!giftRes.err) {
      didWork = true;
      ctx.recordCoverage('guild', 'friend_exchange_20011');
    }
  }

  if (friendIds.length < 15) {
    const recRes = await client.etfRpc(20010, []);
    if (!recRes.err && recRes.bytes.length) {
      try {
        const rec = client.codec.unpack('res_recommend_friends', recRes.bytes);
        const candidates = (rec?.friends ?? rec?.list ?? [])
          .map(f => Number(f?.role_id ?? f?.id ?? 0))
          .filter(id => id > 0 && id !== roleId && !friendIds.includes(id))
          .slice(0, 3);
        if (candidates.length > 0) {
          const appRes = await client.etfRpc(20001, candidates);
          if (!appRes.err) {
            didWork = true;
            ctx.recordCoverage('guild', 'friend_apply_20001');
          }
        }
      } catch {}
    }
  }

  // Community support / cheer reward (46002)
  if (!ctx.isDoneToday('support_46002')) {
    const supRes = await client.etfRpc(46002, []);
    if (!supRes.err) {
      didWork = true;
      ctx.markDoneToday('support_46002');
      ctx.recordCoverage('guild', 'support_46002');
    }
  }

  return didWork;
}
