import { rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';
import { GameError } from './hero-progression.mjs';
import { rechargeHandleForType } from './recharge-rules.mjs';
import { grantResources } from './resources.mjs';
import { journeyKey, missionCursorRow, passedChapterCount } from './task-service.mjs';
import { gameDayIndex } from './time.mjs';

const PERMIT_MODULE = 38;
const PERMIT_PRODUCT_TYPE = 6;
const PASSED_CHAPTER_EXP_ITEM = 10;
const NOT_BUY_PERMIT = 25001;
const PERMIT_HAS_RECEIVED = 25002;
const PERMIT_NO_ONE_KEY_AWARD = 25003;

// Standard permits use their own login module. RechargeTable links the shop
// product to a PermitTable row, and the client refreshes the row from the 1900
// recharge event after the order commits.
export function createPermitService({ codec, tables, now = () => Math.floor(Date.now() / 1000) }) {
  const permitHandle = rechargeHandleForType(tables, PERMIT_PRODUCT_TYPE);
  if (permitHandle == null) throw new Error('RechargeTable.Handle is missing the standard permit handler');
  const permitByRecharge = new Map();
  for (const permit of tables.PermitBase?.values?.() ?? []) {
    for (const recharge of [Number(permit.recharge), Number(permit.discount_recharge)]) {
      if (!Number.isSafeInteger(recharge) || recharge <= 0) continue;
      if (!permitByRecharge.has(recharge)) permitByRecharge.set(recharge, permit);
    }
  }

  function supports(product) {
    if (!product || Number(product.type) !== PERMIT_PRODUCT_TYPE) return false;
    if (!Array.isArray(product.reward_tid) || product.reward_tid.length !== 0) return false;
    if (!Array.isArray(product.reward_count) || product.reward_count.length !== 0) return false;
    return permitByRecharge.has(Number(product.tid));
  }

  function findInfo(model, permitId) {
    const modules = new Map(model.state.modules.value);
    const moduleValue = modules.get(PERMIT_MODULE);
    if (!moduleValue || !Array.isArray(moduleValue.value)) throw new GameError(5, 'Permit login data is unavailable');

    for (let elementIndex = 0; elementIndex < moduleValue.value.length; elementIndex++) {
      let data;
      try {
        data = codec.unpack('pb_permit_data', rawBinary(moduleValue.value[elementIndex]));
      } catch {
        continue;
      }
      const info = (data.permit_list ?? []).find(row => Number(row.id) === permitId);
      if (info) return { modules, moduleValue, elementIndex, data, info };
    }
    throw new GameError(5, 'Permit login row is unavailable');
  }

  function persistInfo(model, found) {
    const modules = new Map(model.state.modules.value);
    found.moduleValue.value[found.elementIndex] = serializedBinary(codec.pack('pb_permit_data', found.data));
    modules.set(PERMIT_MODULE, found.moduleValue);
    model.state.modules.value = [...modules];
  }

  // PermitUtil.AnalysisPermitLevelTid encodes tid = permitId * 1000 + period * 100 + level.
  // Each period has its own level sequence (1..N) and exp thresholds; mixing rows across
  // periods turns period-3 level 1 (tid % 1000 = 301, exp = 50) into maxLevel = 301 and
  // falsely claims every row across periods 0..3.
  function parsePermitLevelTid(tid) {
    const numeric = Number(tid);
    const permitId = Math.floor(numeric / 1000);
    const remainder = numeric % 1000;
    return {
      permitId,
      period: Math.floor(remainder / 100),
      level: numeric % 100
    };
  }

  function levelRows(permitId, period = 0) {
    const targetPeriod = Number(period ?? 0);
    return [...(tables.PermitLevel?.values?.() ?? [])]
      .filter(row => {
        const parsed = parsePermitLevelTid(row.tid);
        return parsed.permitId === permitId && parsed.period === targetPeriod;
      })
      .sort((left, right) => (Number(left.tid) % 100) - (Number(right.tid) % 100));
  }

  function currentExperience({ model, permit }) {
    const expItem = Number(permit.exp_item);
    const dynamic = tables.PermitDynamicArgs?.get(expItem);
    if (dynamic?.lua_interface?.reference === 'PermitUtil.CalcOpenDay') {
      throw new GameError(5, 'Permit open-day experience requires the active permit row');
    }
    // MethodTable.DynamicArgs[10] (MissionMgr.GetPassedChapter) is used by chapter
    // progress permits such as 501 (菖蒲升星), 2901 and 5101.
    if (expItem === PASSED_CHAPTER_EXP_ITEM) {
      const row = missionCursorRow(model, codec);
      const key = journeyKey(row);
      return key == null ? 0 : passedChapterCount(readMissionTables().sections.values(), key);
    }
    return Number(model.resources.get(String(permit.exp_item))?.num ?? 0);
  }

  function experienceForInfo({ model, permit, info }) {
    let baseExperience;
    const dynamic = tables.PermitDynamicArgs?.get(Number(permit.exp_item));
    if (dynamic?.lua_interface?.reference === 'PermitUtil.CalcOpenDay') {
      const openDay = Number(info.open_day);
      if (!Number.isSafeInteger(openDay) || openDay <= 0) {
        throw new GameError(5, 'Permit open day is invalid');
      }
      const cycle = Number(tables.PermitCycle?.get(Number(info.id))?.cycle ?? 0);
      if (!Number.isSafeInteger(cycle) || cycle <= 0) throw new GameError(5, 'Permit cycle configuration is unavailable');
      const at = Number(now());
      if (!Number.isSafeInteger(at) || at <= 0) throw new GameError(1, 'Invalid permit claim time');
      const currentDay = gameDayIndex(at);
      baseExperience = Math.min(Math.max(currentDay - openDay + 1, 0), cycle);
    } else {
      baseExperience = currentExperience({ model, permit });
    }

    // PermitCycleTypeBase.GetExp always adds the persisted purchased experience
    // to the configured experience source. The client renders that same total.
    const buyExperience = Number(info.buy_exp ?? 0);
    if (!Number.isSafeInteger(buyExperience) || buyExperience < 0) {
      throw new GameError(5, 'Permit purchased experience is invalid');
    }
    const totalExperience = baseExperience + buyExperience;
    if (!Number.isSafeInteger(totalExperience)) {
      throw new GameError(5, 'Permit experience exceeds the supported range');
    }
    return totalExperience;
  }

  // Matches PermitUtil.CalcPermitLv: iterate current-period levels in ascending
  // level order while exp >= row.exp.
  function currentLevel(rows, experience) {
    let level = 0;
    for (const row of rows) {
      if (Number(row.exp) <= experience) level = Math.max(level, Number(row.tid) % 100);
      else break;
    }
    return level;
  }

  function claim({ model, permitId, level = null, free = false, paid = false, paidOnly = false, oneKey = false }) {
    const id = Number(permitId);
    if (!Number.isSafeInteger(id) || id <= 0) throw new GameError(1, 'Invalid permit id');
    const permit = tables.PermitBase?.get(id);
    if (!permit) throw new GameError(5, 'Permit configuration is unavailable');
    const found = findInfo(model, id);
    if (paidOnly && found.info.is_pay !== true) throw new GameError(NOT_BUY_PERMIT, 'Permit has not been purchased');

    const period = Number(found.info.period ?? 0);
    const rows = levelRows(id, period);
    if (rows.length === 0) throw new GameError(5, 'Permit level configuration is unavailable');
    const experience = experienceForInfo({ model, permit, info: found.info });
    const maxLevel = currentLevel(rows, experience);
    let targetLevel = null;
    if (level !== null && level !== undefined) {
      const numericLevel = Number(level);
      if (!Number.isSafeInteger(numericLevel) || numericLevel <= 0) throw new GameError(1, 'Invalid permit level');
      targetLevel = numericLevel >= 1000 ? numericLevel % 100 : numericLevel;
      if (!rows.some(row => Number(row.tid) % 100 === targetLevel)) throw new GameError(1, 'Invalid permit level');
    }
    const levelState = new Map((found.info.levels ?? []).map(row => [Number(row.level), row]));
    const awards = [];
    const changed = [];

    for (const row of rows) {
      const rowLevel = Number(row.tid) % 100;
      if (targetLevel !== null && rowLevel !== targetLevel) continue;
      if (rowLevel > maxLevel || rowLevel <= 0 || Number(row.exp) > experience) continue;
      let state = levelState.get(rowLevel);
      if (!state) {
        state = { level: rowLevel };
        levelState.set(rowLevel, state);
      }
      let levelChanged = false;
      if (free && state.receive_free !== true) {
        state.receive_free = true;
        if (Array.isArray(row.free_award)) awards.push(...row.free_award);
        levelChanged = true;
      }
      if (paid && found.info.is_pay === true && state.receive_permit !== true) {
        state.receive_permit = true;
        if (Array.isArray(row.permit_award)) awards.push(...row.permit_award);
        levelChanged = true;
      }
      if (levelChanged) changed.push({ ...state });
    }

    if (changed.length === 0) {
      throw new GameError(oneKey ? PERMIT_NO_ONE_KEY_AWARD : PERMIT_HAS_RECEIVED, 'Permit reward is not claimable');
    }

    found.info.levels = [...levelState.values()].sort((left, right) => Number(left.level) - Number(right.level));
    const granted = grantResources(model, awards, tables, { codec });
    persistInfo(model, found);
    // PermitNewMgr.ParseReceiveData treats a non-nil `pb_permit_receive_back.permit`
    // as a period-completion/discard replacement: for `is_discard=true` permit types
    // (1101/1201/1301/1401/2401/2501) it deletes `permitInfos[id] = nil` before
    // `CheckRedDot()`, hiding the permit immediately and leaving its red dot stuck.
    // Normal claims omit `permit` so the client updates `UpLevelInfo(rsp.levels)` in
    // place and clears the red dot cleanly.
    return {
      permitId: String(id),
      period,
      experience,
      level: maxLevel,
      levels: changed,
      response: {
        levels: changed,
        res: { changes: granted.changes, is_overflow: false }
      }
    };
  }

  function purchase({ model, product }) {
    if (!supports(product)) throw new GameError(5, 'Unsupported permit product');
    const permit = permitByRecharge.get(Number(product.tid));
    const modules = new Map(model.state.modules.value);
    const moduleValue = modules.get(PERMIT_MODULE);
    if (!moduleValue || !Array.isArray(moduleValue.value)) throw new GameError(5, 'Permit login data is unavailable');

    for (let elementIndex = 0; elementIndex < moduleValue.value.length; elementIndex++) {
      let data;
      try {
        data = codec.unpack('pb_permit_data', rawBinary(moduleValue.value[elementIndex]));
      } catch {
        continue;
      }
      const info = (data.permit_list ?? []).find(row => Number(row.id) === Number(permit.tid));
      if (!info) continue;
      if (info.is_pay === true) throw new GameError(307, 'Permit already purchased');

      info.is_pay = true;
      moduleValue.value[elementIndex] = serializedBinary(codec.pack('pb_permit_data', data));
      modules.set(PERMIT_MODULE, moduleValue);
      model.state.modules.value = [...modules];
      return {
        permitId: String(permit.tid),
        extraRetList: [{ flag: permitHandle, data: codec.pack('pb_permit_info', info) }]
      };
    }

    throw new GameError(5, 'Permit login row is unavailable');
  }

  function assertPurchaseAvailable({ modules, product }) {
    if (!supports(product)) throw new GameError(5, 'Unsupported permit product');
    const permit = permitByRecharge.get(Number(product.tid));
    const moduleValue = modules.get(PERMIT_MODULE);
    if (!moduleValue || !Array.isArray(moduleValue.value)) throw new GameError(5, 'Permit login data is unavailable');
    for (const element of moduleValue.value) {
      let data;
      try { data = codec.unpack('pb_permit_data', rawBinary(element)); } catch { continue; }
      const info = (data.permit_list ?? []).find(row => Number(row.id) === Number(permit.tid));
      if (!info) continue;
      if (info.is_pay === true) throw new GameError(307, 'Permit already purchased');
      return;
    }
    throw new GameError(5, 'Permit login row is unavailable');
  }

  // Unopened CalcOpenDay permits (2201 func_open=1375, 7106 relation_act=188056)
  // inherited from the starter fixture light up a phantom red dot in the Mall
  // Permit tab when untouched. Prune them when unpaid and unclaimed.
  const PHANTOM_RED_DOT_PERMIT_IDS = new Set([2201, 7106]);

  function prunePhantomPermits(modules) {
    const moduleValue = modules.get(PERMIT_MODULE);
    if (!moduleValue || !Array.isArray(moduleValue.value)) return false;
    let changed = false;
    for (let elementIndex = 0; elementIndex < moduleValue.value.length; elementIndex++) {
      let data;
      try {
        data = codec.unpack('pb_permit_data', rawBinary(moduleValue.value[elementIndex]));
      } catch {
        continue;
      }
      const before = data.permit_list ?? [];
      const after = before.filter(row => {
        if (!PHANTOM_RED_DOT_PERMIT_IDS.has(Number(row.id))) return true;
        return row.is_pay === true || (row.levels?.length ?? 0) > 0;
      });
      if (after.length !== before.length) {
        data.permit_list = after;
        moduleValue.value[elementIndex] = serializedBinary(codec.pack('pb_permit_data', data));
        changed = true;
      }
    }
    if (changed) modules.set(PERMIT_MODULE, moduleValue);
    return changed;
  }

  // Repair persisted permit rows damaged by the legacy `tid % 1000` multi-period
  // claim bug (which wrote invalid level numbers >= 100 such as 101..301 and
  // falsely marked unreachable current-period levels as claimed). Only rows that
  // contain an invalid level outside the current period's PermitLevel table are
  // repaired, trimming levels back to the valid claimed levels <= currentLevel.
  function repairCorruptedPermits({ model, modules }) {
    const moduleValue = modules.get(PERMIT_MODULE);
    if (!moduleValue || !Array.isArray(moduleValue.value)) return { changed: false, repairs: [] };
    let changed = false;
    const repairs = [];
    for (let elementIndex = 0; elementIndex < moduleValue.value.length; elementIndex++) {
      let data;
      try {
        data = codec.unpack('pb_permit_data', rawBinary(moduleValue.value[elementIndex]));
      } catch {
        continue;
      }
      let slotChanged = false;
      for (const info of data.permit_list ?? []) {
        const levels = info.levels ?? [];
        if (levels.length === 0) continue;
        const id = Number(info.id);
        const permit = tables.PermitBase?.get(id);
        if (!permit) continue;
        const period = Number(info.period ?? 0);
        const rows = levelRows(id, period);
        if (rows.length === 0) continue;
        const validLevels = new Set(rows.map(row => Number(row.tid) % 100));
        const hasInvalidLevel = levels.some(entry => !validLevels.has(Number(entry.level)));
        if (!hasInvalidLevel) continue;

        let experience = 0;
        try {
          experience = experienceForInfo({ model, permit, info });
        } catch {
          experience = 0;
        }
        const maxLevel = currentLevel(rows, experience);
        const repairedLevels = levels
          .filter(entry => {
            const lv = Number(entry.level);
            return validLevels.has(lv) && lv <= maxLevel;
          })
          .sort((left, right) => Number(left.level) - Number(right.level));
        info.levels = repairedLevels;
        slotChanged = true;
        repairs.push({
          permitId: id,
          period,
          experience,
          maxLevel,
          beforeCount: levels.length,
          afterCount: repairedLevels.length
        });
      }
      if (slotChanged) {
        moduleValue.value[elementIndex] = serializedBinary(codec.pack('pb_permit_data', data));
        changed = true;
      }
    }
    if (changed) modules.set(PERMIT_MODULE, moduleValue);
    return { changed, repairs };
  }

  function maxPeriodForPermit(permitId) {
    let maxPeriod = 0;
    for (const row of tables.PermitLevel?.values?.() ?? []) {
      const parsed = parsePermitLevelTid(row.tid);
      if (parsed.permitId === permitId && parsed.period > maxPeriod) maxPeriod = parsed.period;
    }
    return maxPeriod;
  }

  function isPermitFinished(info, todayDay) {
    if (!info) return false;
    if (info.is_settle === true) return true;
    const id = Number(info.id);
    const cy = tables.PermitCycle?.get(id);
    const cycleLen = Number(cy?.cycle ?? 0);
    const openDay = Number(info.open_day ?? 0);
    if (cycleLen > 0 && !cy?.is_keep_loop && openDay > 0 && todayDay >= openDay + cycleLen) {
      return true;
    }
    const period = Number(info.period ?? 0);
    if (period < maxPeriodForPermit(id)) return false;
    const rows = levelRows(id, period);
    if (!rows.length) return false;
    const byLevel = new Map((info.levels ?? []).map(row => [Number(row.level), row]));
    for (const row of rows) {
      const lv = Number(row.tid) % 100;
      const state = byLevel.get(lv);
      if (!state || state.receive_free !== true) return false;
      if (info.is_pay === true && state.receive_permit !== true) return false;
    }
    return true;
  }

  function defaultPermitEntry(permitId, openDay) {
    return {
      id: String(permitId),
      period: 0,
      open_day: String(openDay),
      is_pay: false,
      buy_num: 0,
      is_settle: false,
      levels: [],
      buy_exp: '0',
      award_idx: 0,
      is_choose: false,
      is_join_compensate: false
    };
  }

  function findPrimarySlot(moduleValue) {
    let fallbackIndex = -1;
    for (let i = 0; i < moduleValue.value.length; i++) {
      try {
        const data = codec.unpack('pb_permit_data', rawBinary(moduleValue.value[i]));
        if ((data.permit_list?.length ?? 0) > 0) return { elementIndex: i, data };
        if (fallbackIndex < 0) fallbackIndex = i;
      } catch {
        continue;
      }
    }
    const target = fallbackIndex >= 0 ? fallbackIndex : Math.min(1, moduleValue.value.length - 1);
    if (target < 0) return null;
    try {
      return { elementIndex: target, data: codec.unpack('pb_permit_data', rawBinary(moduleValue.value[target])) };
    } catch {
      return { elementIndex: target, data: { permit_list: [], compensate_day: '0', new_compensate_day: '0' } };
    }
  }

  function synchronizeOpenPermits({
    modules,
    openFeatureIds = null,
    readyFeatureIds = null,
    serverOpenedAt = null,
    runningActivityWindows = null,
    at = now()
  }) {
    const moduleValue = modules.get(PERMIT_MODULE);
    if (!moduleValue || !Array.isArray(moduleValue.value)) return { changed: false, added: [] };
    const slot = findPrimarySlot(moduleValue);
    if (!slot) return { changed: false, added: [] };

    const atSeconds = Number(at) > 100_000_000_000 ? Math.floor(Number(at) / 1000) : Math.floor(Number(at));
    if (!Number.isSafeInteger(atSeconds) || atSeconds <= 0) return { changed: false, added: [] };
    const todayDay = gameDayIndex(atSeconds);
    const serverOpenDay = serverOpenedAt ? gameDayIndex(serverOpenedAt) : todayDay;

    slot.data.permit_list ??= [];
    const existingById = new Map();
    const existingByType = new Map();
    for (const info of slot.data.permit_list) {
      const id = Number(info.id);
      existingById.set(id, info);
      const base = tables.PermitBase?.get(id);
      if (base) {
        const typeId = Number(base.type);
        if (!existingByType.has(typeId)) existingByType.set(typeId, []);
        existingByType.get(typeId).push(info);
      }
    }

    const isTypeFinished = typeId => {
      const list = existingByType.get(Number(typeId));
      return Boolean(list?.length) && list.every(info => isPermitFinished(info, todayDay));
    };

    const added = [];
    const sortedPermits = [...(tables.PermitBase?.values?.() ?? [])].sort((a, b) => Number(a.tid) - Number(b.tid));
    for (const permit of sortedPermits) {
      const id = Number(permit.tid);
      if (existingById.has(id) || PHANTOM_RED_DOT_PERMIT_IDS.has(id)) continue;
      const cy = tables.PermitCycle?.get(id);
      if (!cy) continue;
      const pt = tables.PermitType?.get(Number(permit.type));
      const cycleType = Number(cy.cycle_type ?? 0);
      const funId = Number(cy.func_open ?? 0);
      let openDay = null;

      if (cycleType === 5) {
        const relAct = Number(permit.relation_act ?? 0);
        const win = relAct > 0 ? runningActivityWindows?.get(relAct) : null;
        if (!win) continue;
        if (funId > 0 && openFeatureIds && readyFeatureIds?.has(funId) && !openFeatureIds.has(funId)) continue;
        openDay = gameDayIndex(win.start);
      } else {
        // Sibling choice variants (func_open === 0, e.g. 3002/3003) are selected via 35011.
        if (funId <= 0) continue;
        const typeId = Number(permit.type);
        if (existingByType.has(typeId) && !isTypeFinished(typeId)) continue;
        const prereqs = Array.isArray(pt?.show_open_limit_type) ? pt.show_open_limit_type : [];
        if (prereqs.length > 0 && !prereqs.every(prereqType => isTypeFinished(Number(prereqType)))) continue;

        const fixByServer = Boolean(cy.fix_by_server_open);
        const fixDay = Number(cy.fix_day ?? 0);
        const fixOffset = fixDay > 0 ? fixDay - 1 : 0;
        const featureOpen = Boolean(openFeatureIds?.has(funId));
        const isReadyRule = Boolean(readyFeatureIds?.has(funId));
        if (isReadyRule) {
          if (!featureOpen) continue;
        } else if (!featureOpen) {
          if (!fixByServer || fixDay <= 0 || todayDay < serverOpenDay + fixOffset) continue;
        }

        if (fixByServer && prereqs.length === 0) {
          const baseOpenDay = serverOpenDay + fixOffset;
          if (todayDay < baseOpenDay) continue;
          const cycleLen = Number(cy.cycle ?? 0);
          if (cycleLen > 0) {
            const stride = cycleLen + Math.max(0, Number(cy.next_cycle_interval ?? 0));
            if (cy.is_keep_loop || (cycleType === 2 && Number(cy.next_open_fun ?? 0) === 0)) {
              const periodIdx = Math.floor((todayDay - baseOpenDay) / stride);
              openDay = baseOpenDay + periodIdx * stride;
            } else if (todayDay >= baseOpenDay + cycleLen) {
              continue;
            } else {
              openDay = baseOpenDay;
            }
          } else {
            openDay = baseOpenDay;
          }
        } else {
          openDay = todayDay;
        }
      }

      if (!Number.isSafeInteger(openDay) || openDay <= 0) continue;
      const entry = defaultPermitEntry(id, openDay);
      slot.data.permit_list.push(entry);
      existingById.set(id, entry);
      const typeId = Number(permit.type);
      if (!existingByType.has(typeId)) existingByType.set(typeId, []);
      existingByType.get(typeId).push(entry);
      added.push(id);
    }

    if (added.length > 0) {
      moduleValue.value[slot.elementIndex] = serializedBinary(codec.pack('pb_permit_data', slot.data));
      modules.set(PERMIT_MODULE, moduleValue);
    }
    return { changed: added.length > 0, added };
  }

  function manualUpdate({ model, permitId }) {
    const id = Number(permitId);
    if (!Number.isSafeInteger(id) || id <= 0) throw new GameError(1, 'Invalid permit id');
    const permit = tables.PermitBase?.get(id);
    if (!permit) throw new GameError(5, 'Permit configuration is unavailable');
    const found = findInfo(model, id);
    const currentPeriod = Number(found.info.period ?? 0);
    const nextPeriod = currentPeriod + 1;
    const nextRows = levelRows(id, nextPeriod);
    if (!nextRows.length) throw new GameError(309, 'Permit has no next period');

    const atSeconds = Number(now());
    const todayDay = gameDayIndex(atSeconds > 100_000_000_000 ? Math.floor(atSeconds / 1000) : atSeconds);
    const curRows = levelRows(id, currentPeriod);
    const experience = experienceForInfo({ model, permit, info: found.info });
    const maxLevel = currentLevel(curRows, experience);
    const topLevel = Number(curRows.at(-1)?.tid ?? 0) % 100;
    if (maxLevel < topLevel) throw new GameError(309, 'Current permit period is not complete');

    // Grant any unclaimed rewards from the completing period before advancing.
    let resChanges = [];
    try {
      const claimed = claim({ model, permitId: id, free: true, paid: true, oneKey: true });
      resChanges = claimed.response.res.changes;
    } catch (error) {
      if (!(error instanceof GameError) || error.code !== PERMIT_NO_ONE_KEY_AWARD) throw error;
    }

    const updatedFound = findInfo(model, id);
    updatedFound.info.period = nextPeriod;
    updatedFound.info.open_day = String(todayDay);
    updatedFound.info.is_pay = false;
    updatedFound.info.is_settle = false;
    updatedFound.info.levels = [];
    updatedFound.info.buy_exp = '0';
    persistInfo(model, updatedFound);
    return {
      permitId: String(id),
      period: nextPeriod,
      response: {
        permit: [updatedFound.info],
        res: { changes: resChanges, is_overflow: false }
      }
    };
  }

  function manualSettle({ model, permitId, syncContext = null }) {
    const id = Number(permitId);
    if (!Number.isSafeInteger(id) || id <= 0) throw new GameError(1, 'Invalid permit id');
    const permit = tables.PermitBase?.get(id);
    if (!permit) throw new GameError(5, 'Permit configuration is unavailable');
    let resChanges = [];
    try {
      const claimed = claim({ model, permitId: id, free: true, paid: true, oneKey: true });
      resChanges = claimed.response.res.changes;
    } catch (error) {
      if (!(error instanceof GameError) || error.code !== PERMIT_NO_ONE_KEY_AWARD) throw error;
    }
    const found = findInfo(model, id);
    found.info.is_settle = true;
    persistInfo(model, found);
    if (syncContext) {
      const modules = new Map(model.state.modules.value);
      const synced = synchronizeOpenPermits({ modules, ...syncContext });
      if (synced.changed) model.state.modules.value = [...modules];
    }
    const refreshed = findInfo(model, id);
    return {
      permitId: String(id),
      response: {
        permit_data: refreshed.data,
        res: { changes: resChanges, is_overflow: false }
      }
    };
  }

  function selectAward({ model, request }) {
    const id = Number(request?.tid ?? 0);
    const selectIdx = Number(request?.select_idx ?? 0);
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(selectIdx) || selectIdx < 0) {
      throw new GameError(1, 'Invalid permit select award request');
    }
    if (!tables.PermitBase?.has(id)) throw new GameError(5, 'Permit configuration is unavailable');
    const found = findInfo(model, id);
    found.info.award_idx = selectIdx;
    persistInfo(model, found);
    return { permitId: String(id), awardIdx: selectIdx, response: { award_idx: selectIdx } };
  }

  function choosePermit({ model, request }) {
    const curId = Number(request?.cur_permit_id ?? 0);
    const chooseId = Number(request?.choose_permit_id ?? 0);
    const awardIndex = Number(request?.award_index ?? 0);
    if (!Number.isSafeInteger(curId) || curId <= 0 || !Number.isSafeInteger(chooseId) || chooseId <= 0
      || !Number.isSafeInteger(awardIndex) || awardIndex < 0) {
      throw new GameError(1, 'Invalid permit choose request');
    }
    const curBase = tables.PermitBase?.get(curId);
    const chooseBase = tables.PermitBase?.get(chooseId);
    if (!curBase || !chooseBase || Number(curBase.type) !== Number(chooseBase.type)) {
      throw new GameError(1, 'Permit choose target must belong to the same permit type');
    }
    const found = findInfo(model, curId);
    if (found.info.is_pay === true || (found.info.levels?.length ?? 0) > 0) {
      throw new GameError(309, 'Permit cannot be switched after purchase or claim');
    }
    found.info.id = String(chooseId);
    found.info.award_idx = awardIndex;
    found.info.is_choose = true;
    persistInfo(model, found);
    return { permitId: String(chooseId), response: found.info };
  }

  return {
    supports,
    assertPurchaseAvailable,
    purchase,
    claim,
    claimFree: ({ model, permitId, level = null }) => claim({ model, permitId, level, free: true }),
    claimPaid: ({ model, permitId, level = null }) => claim({ model, permitId, level, paid: true, paidOnly: true }),
    claimAll: ({ model, permitId }) => claim({ model, permitId, free: true, paid: true, oneKey: true }),
    prunePhantomPermits,
    repairCorruptedPermits,
    synchronizeOpenPermits,
    manualUpdate,
    manualSettle,
    selectAward,
    choosePermit,
    permitByRecharge
  };
}
