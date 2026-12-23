const durations = [86400, 61200, 25200, 86400, 61200, 25200, 86400, 61200, 25200, 61200, 25200];
const period = durations.reduce((sum, duration) => sum + duration, 0);

export function expeditionSchedule(seconds) {
  const index = Math.floor(seconds / period);
  return {
    version: index + 1,
    version_start_time: index * period,
    version_end_time: (index + 1) * period,
    round_list: durations.map((duration, offset) => ({ round_tid: offset + 1, duration }))
  };
}

export function expeditionLogin(codec, seconds) {
  return codec.pack('pb_guild_expedition_login', {
    server_info: expeditionSchedule(seconds), role_info: {}, guild_info: {}
  });
}
