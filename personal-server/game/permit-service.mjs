import { rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { GameError } from './hero-progression.mjs';
import { rechargeHandleForType } from './recharge-rules.mjs';
import { grantResources } from './resources.mjs';
import { gameDayIndex } from './time.mjs';

const PERMIT_MODULE = 38;
const PERMIT_PRODUCT_TYPE = 6;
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
    const dynamic = tables.PermitDynamicArgs?.get(Number(permit.exp_item));
    if (dynamic?.lua_interface?.reference === 'PermitUtil.CalcOpenDay') {
      throw new GameError(5, 'Permit open-day experience requires the active permit row');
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
    permitByRecharge
  };
}
