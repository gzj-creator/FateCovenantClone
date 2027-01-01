import { rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { GameError } from './hero-progression.mjs';
import { evaluateFunOpen } from './feature-rules.mjs';

// Client FunOpenMgr splits IDs at 1000; observed BitBlock bytes are MSB-first.
const splitId = id => [Math.floor(id / 1000), id % 1000];
function updateBits(login, ids) {
  login.target_list ??= [];
  const targets = new Map(login.target_list.map(target => [Number(target.target_tid), target]));
  for (const id of ids) {
    const [targetId, index] = splitId(id);
    let target = targets.get(targetId);
    if (!target) { target = { target_tid: targetId, fun_open_state: '' }; targets.set(targetId, target); }
    const original = Buffer.from(target.fun_open_state ?? '', 'base64');
    const bytes = Buffer.alloc(Math.max(original.length, Math.floor(index / 8) + 1));
    original.copy(bytes); bytes[Math.floor(index / 8)] |= 128 >> (index % 8);
    target.fun_open_state = bytes.toString('base64');
  }
  login.target_list = [...targets.values()];
}

function clearBits(login, ids) {
  const targets = new Map((login?.target_list ?? []).map(target => [Number(target.target_tid), target]));
  for (const id of ids) {
    const [targetId, index] = splitId(id);
    const target = targets.get(targetId);
    if (!target) continue;
    const bytes = Buffer.from(target.fun_open_state ?? '', 'base64');
    if (bytes.length <= Math.floor(index / 8)) continue;
    bytes[Math.floor(index / 8)] &= ~(128 >> (index % 8));
    target.fun_open_state = bytes.toString('base64');
  }
}

export function openFeatureIds(login) {
  const result = new Set();
  for (const target of login?.target_list ?? []) {
    const bytes = Buffer.from(target?.fun_open_state ?? '', 'base64');
    for (let index = 0; index < bytes.length * 8; index += 1) {
      if (bytes[Math.floor(index / 8)] & (128 >> (index % 8))) {
        result.add(Number(target.target_tid) * 1000 + index);
      }
    }
  }
  return result;
}

export function createFeatureService({
  store, codec, sprintPreview = false, rules = [], context = () => ({}),
  overrides = () => [], extraForOpen = () => [], logger = () => {}
}) {
  const log = event => { try { logger(event); } catch {} };
  const ruleList = Array.isArray(rules) ? rules : [];
  const overridesFor = serverId => {
    let rows;
    try { rows = typeof overrides === 'function' ? overrides(serverId) : overrides; } catch (error) {
      log({ event: 'fun_open_override_read_failed', message: error.message });
      rows = [];
    }
    // activeFor returns newest first. The first row for a function wins, so a
    // later force_open can supersede an older force_close without deleting the
    // historical audit row.
    const map = new Map();
    for (const row of rows ?? []) {
      const id = Number(row.fun_id ?? row.funId);
      if (!Number.isSafeInteger(id) || id <= 0 || map.has(id)) continue;
      map.set(id, String(row.mode));
    }
    return map;
  };
  function commit(ids, denied = []) {
    return store.transaction((model, db) => {
      const modules = new Map(model.state.modules.value);
      const raw = modules.get(3) ?? Buffer.alloc(0);
      const login = codec.unpack('res_fun_open_login', rawBinary(raw));
      updateBits(login, ids);
      modules.set(3, serializedBinary(codec.pack('res_fun_open_login', login)));
      model.state.modules.value = [...modules];
      const value = {
        target_list: login.target_list,
        fail_id_list: denied,
        extra_ret_list: ids.flatMap(funId => extraForOpen(funId, model, db))
      };
      return { schema: 'res_fun_open', value, data: codec.pack('res_fun_open', value) };
    });
  }

  function modelContext(model) {
    const extra = typeof context === 'function' ? context({ model, store }) : context;
    return extra && typeof extra === 'object' ? extra : {};
  }

  function roleForEvaluation(model) {
    const modules = new Map(model.state.modules.value);
    const module = modules.get(8);
    const raw = Array.isArray(module?.value) ? module.value[0] : module;
    let missionId = 0;
    if (raw != null) {
      try {
        const mission = codec.unpack('pb_mission', rawBinary(raw));
        const parsed = Number(mission?.mission_id ?? 0);
        if (Number.isSafeInteger(parsed) && parsed >= 0) missionId = parsed;
      } catch (error) {
        log({ event: 'fun_open_mission_parse_failed', message: error?.message ?? String(error) });
      }
    }
    let normalDrawCount = 0;
    const heroModule = modules.get(10);
    const heroSlots = Array.isArray(heroModule?.value) ? heroModule.value : (heroModule ? [heroModule] : []);
    for (const slot of heroSlots) {
      try {
        const info = codec.unpack('pb_hero_draw_info', rawBinary(slot));
        const normalPool = (info?.recruit_list ?? []).find(entry => Number(entry?.tid) === 1 || String(entry?.draw_lib ?? '') === '1');
        if (normalPool) {
          const parsed = Number(normalPool.draw_count ?? 0);
          if (Number.isSafeInteger(parsed) && parsed >= 0) normalDrawCount = parsed;
          break;
        }
      } catch {}
    }
    return {
      ...model.role,
      missionId,
      normalDrawCount,
      guides: model.guides,
      heroInfo: model.heroInfo
    };
  }

  // Local test policy: the already visible sprint banners can open their detail UI.
  // Leader-equipment main feature 1319 (TID_FUN_LEADER_EQUIP) shares sysSwitch 175
  // and assert 955132601319 with draw 1322; without 1319 open, RoleInfoShowNode
  // hides _goEquip and the client sees empty/missing Sacred Gear slots even after wear.
  // Leader-equipment draw 1348 must also be open or HeroDrawForm resolves an empty
  // current library and falls back to the ordinary adventure library.
  if (sprintPreview && (!store.empty || store.hasRoles())) {
    const login = codec.unpack('res_fun_open_login', rawBinary(new Map(store.state().modules.value).get(3) ?? Buffer.alloc(0)));
    const current = openFeatureIds(login);
    const forced = overridesFor(store.state().serverId);
    const ids = [1039, 1319, 1322, 1348, 1537].filter(id => !current.has(id) && forced.get(id) !== 'force_close');
    if (ids.length) commit(ids);
  }

  function reconcileModel(model, { only } = {}) {
    const modules = new Map(model.state.modules.value);
    const login = codec.unpack('res_fun_open_login', rawBinary(modules.get(3) ?? Buffer.alloc(0)));
    const current = openFeatureIds(login);
    const forced = overridesFor(model.state.serverId);
    let add, remove = [];
    if (!ruleList.length) {
      add = [...forced].filter(([id, mode]) => mode === 'force_open' && !current.has(id)).map(([id]) => id);
    } else {
      const evaluation = evaluateFunOpen(roleForEvaluation(model), ruleList, modelContext(model));
      const visible = new Set([...evaluation.open].filter(id => forced.get(id) !== 'force_close'));
      for (const [id, mode] of forced) if (mode === 'force_open') visible.add(id);
      add = [...visible].filter(id => !current.has(id));
      // A ready rule is authoritative when it evaluates false. Remove only
      // that stale bitmap. Evidence gaps and unknown rules remain untouched,
      // and force_open always wins over the computed rule.
      remove = ruleList
        .filter(rule => rule.status === 'ready' && Number.isSafeInteger(Number(rule.funId)))
        .map(rule => Number(rule.funId))
        .filter(id => current.has(id) && !evaluation.open.has(id) && forced.get(id) !== 'force_open');
      if (evaluation.denied.length) log({ event: 'fun_open_rule_denied', denied: evaluation.denied });
    }
    // TID_FUN_LEADER_EQUIP (1319) shares sysSwitch=175 and assert 955132601319 with
    // TID_FUN_LEADER_EQUIP_DRAW (1322). Whenever leader-equip draw (1322/1348) is open
    // or sprintPreview is active, ensure 1319 is also open unless force-closed so the
    // client Captain screen displays the 6 worn Sacred Gear slots from module 175.
    const leaderEquipVisible = (sprintPreview || current.has(1322) || current.has(1348) || add.includes(1322) || add.includes(1348))
      && forced.get(1319) !== 'force_close';
    if (leaderEquipVisible && !current.has(1319) && !add.includes(1319)) add.push(1319);
    // Keep sprintPreview's explicit feature 1537 open when reconciling before 3-3
    // unless a force_close override explicitly closes it.
    if (sprintPreview && forced.get(1537) !== 'force_close') {
      remove = remove.filter(id => id !== 1537);
      if (!current.has(1537) && !add.includes(1537)) add.push(1537);
    }
    // TID_SWAP_ARENA (2005) is a target=2 server-owned feature (never sent by
    // type 7000) that is open in the official login capture while the client's
    // player-level Arena UI gate remains 1040 (TID_ARENA). Ensure empty-realm
    // and existing roles receive 2005 on login unless explicitly force-closed.
    if (forced.get(2005) !== 'force_close') {
      remove = remove.filter(id => id !== 2005);
      if (!current.has(2005) && !add.includes(2005)) add.push(2005);
    }
    if (only !== undefined) {
      add = add.filter(funId => funId === only);
      remove = remove.filter(funId => funId === only);
    }
    if (add.length || remove.length) {
      updateBits(login, add);
      clearBits(login, remove);
      modules.set(3, serializedBinary(codec.pack('res_fun_open_login', login)));
      model.state.modules.value = [...modules];
    }
    if (remove.length) log({ event: 'fun_open_stale_ready_removed', ids: remove });
    return add;
  }

  // FunOpenMgr.RevFunOpenNotify passes {target_tid} directly to
  // OpenFunAndNotify, which expects full function IDs and sets their bits.
  // Unlike the login/7000 target_list, 7201 therefore names one function (1001),
  // not its target group (1). Only registered functions supply custom data.
  function onlineNotificationsForIds(ids, model = store.read(), db) {
    const wanted = new Set((ids ?? []).map(Number).filter(Number.isSafeInteger));
    if (!wanted.size) return [];
    const login = codec.unpack('res_fun_open_login', rawBinary(new Map(model.state.modules.value).get(3) ?? Buffer.alloc(0)));
    const open = openFeatureIds(login);
    const notifications = [];
    for (const funId of [...wanted].sort((a, b) => a - b)) {
      if (!open.has(funId)) throw new GameError(5, `FunOpen ${funId} is missing after reconciliation`);
      notifications.push({
        type: 7201,
        targetTid: funId,
        funId,
        data: codec.pack('res_notify_fun_open', {
          target_tid: funId,
          extra_ret_list: extraForOpen(funId, model, db)
        })
      });
    }
    return notifications;
  }

  return {
    supports: type => type === 7000,
    execute(type, input) {
      log({
        event: 'feature_execute_entry', type, input,
        inputHex: Buffer.isBuffer(input) || input instanceof Uint8Array ? Buffer.from(input).toString('base64') : undefined
      });
      const ids = Array.isArray(input) ? input : input?.value;
      if (type !== 7000 || !Array.isArray(ids) || ids.length > 200 || ids.some(id => !Number.isSafeInteger(id) || id < 1001 || id >= 2000)) throw new GameError(1, 'Invalid client-validated feature IDs');
      const unique = [...new Set(ids)];
      if (!ruleList.length) {
        // Compatibility fallback for an installation without the extracted
        // rule asset. Record every application instead of inventing conditions.
        log({ event: 'feature_request_unruled', ids: unique });
        return commit(unique);
      }
      const model = store.read();
      const overrideMap = overridesFor(model.state.serverId);
      // E9-1 recovered FunOpenTable semantics: type 7000 only accepts target 1,
      // whose rows declare client_req_to_open=true. The client has already run
      // the condition and asks the server to commit the successful result.
      // Recheck rules whose original conditions are recovered. Continue to
      // acknowledge client-only expressions (notably 1054), whose incomplete
      // server evaluator must not leave the lobby waiting. A denied recovered
      // condition is returned in fail_id_list, as the original callback expects.
      // Target 2 remains server-owned through reconciliation above.
      const readyRules = new Map(ruleList.filter(rule => rule.status === 'ready').map(rule => [Number(rule.funId), rule]));
      const evaluated = evaluateFunOpen(roleForEvaluation(model), ruleList, modelContext(model));
      const denied = unique.filter(id => overrideMap.get(id) === 'force_close'
        || (overrideMap.get(id) !== 'force_open' && readyRules.has(id) && !evaluated.open.has(id)));
      const deniedSet = new Set(denied);
      const allowed = unique.filter(id => !deniedSet.has(id));
      if (denied.length) log({
        event: 'fun_open_denied',
        ids: denied,
        denied: denied.map(funId => ({ funId, type: overrideMap.get(funId) === 'force_close' ? 'override' : 'rule', reason: overrideMap.get(funId) === 'force_close' ? 'force_close' : 'condition_not_met' }))
      });
      log({ event: 'feature_request', ids: unique, allowed });
      return commit(allowed, denied);
    },
    reconcile() { return store.transaction(model => reconcileModel(model)); },
    reconcileModel,
    onlineNotificationsForIds,
    // force_close must not rewrite the role bitmap. Mask the outgoing module 3
    // copy instead so revoking the override restores the prior bitmap exactly.
    maskLogin(modules) {
      const serverId = store.state().serverId;
      const closed = [...overridesFor(serverId)].filter(([, mode]) => mode === 'force_close').map(([id]) => id);
      if (!closed.length || !modules?.has(3)) return closed;
      const login = codec.unpack('res_fun_open_login', rawBinary(modules.get(3) ?? Buffer.alloc(0)));
      const current = openFeatureIds(login);
      const present = closed.filter(id => current.has(id));
      if (!present.length) return closed;
      clearBits(login, present);
      modules.set(3, serializedBinary(codec.pack('res_fun_open_login', login)));
      return closed;
    },
    overrideMode(funId) {
      return overridesFor(store.readLoginModule(3).serverId).get(Number(funId)) ?? null;
    },
    openIds() {
      const { serverId, module } = store.readLoginModule(3);
      const login = module == null ? null : codec.unpack('res_fun_open_login', rawBinary(module));
      const open = openFeatureIds(login);
      for (const [id, mode] of overridesFor(serverId)) {
        if (mode === 'force_open') open.add(id);
        else if (mode === 'force_close') open.delete(id);
      }
      return open;
    }
  };
}
