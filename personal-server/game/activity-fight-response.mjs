// Encode both packet shapes before the enclosing SQLite transaction commits.
// Always include `stm` in `pb_fight_response` (matching mission, peak-tower,
// world-boss, fame-hall, and swap-arena battles), since fights with `exit=false`
// (such as GuildExplore) expect `rsp.stm` in 201 and fail to enter the battle
// scene when it is omitted.
export function activityFightResponse(codec, request, report, payload) {
  const sync = Number(request.stm_type) === 1;
  const stm = { result: report.final_result, stm_data: payload, exception: false };
  const data = codec.pack('pb_fight_response', {
    report: { ...report, req: request.req, finish: sync }, rsp: {}, stm
  });
  const settlement = codec.pack('pb_fight_settlement_response', { stm });
  return { data, settlement, reportType: report.type, roleId: String(report.atk_role_id) };
}
