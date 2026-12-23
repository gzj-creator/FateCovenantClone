// Encode both packet shapes before the enclosing SQLite transaction commits.
export function activityFightResponse(codec, request, report, payload) {
  const sync = Number(request.stm_type) === 1;
  const stm = { result: report.final_result, stm_data: payload, exception: false };
  const data = codec.pack('pb_fight_response', {
    report: { ...report, req: request.req, finish: sync }, rsp: {}, ...(sync ? { stm } : {})
  });
  const settlement = codec.pack('pb_fight_settlement_response', { stm });
  return { data, settlement, reportType: report.type, roleId: String(report.atk_role_id) };
}
