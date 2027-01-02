import { GameError } from './hero-progression.mjs';
import { consumeResources, grantResources } from './resources.mjs';
import { readArtifactTables, UR_STAR_STONE_TID } from '../config/artifact-tables.mjs';
import { recordCountStatistic, statisticsSlotIndex } from './activity-vitality.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import {
  ARTIFACT_FORGE_TYPES, artifactFetterMet, artifactResourceRow, artifactStar, readArtifactInfo
} from './artifact-rules.mjs';

// ArtifactCmd 37060-37075 (see agent/workflow/gameplay-completion/EQUIP-ARTIFACT).
//
// Request encodings recovered from ArtifactCmd.lua:
//   37060 pb_artifact_star_up_req{tid,times}
//   37061 pb_req_artifact_forge{tid,forge_list:[{type,forge_count}]}
//   37062 ETF tid
//   37068 ETF tid
//   37069 ETF tid
//   37070 pb_artifact_level_up_req{tid,times}
//   37071 ETF tid
//   37072 ETF variadic (semantics not recovered)
//   37073 pb_artifact_handbook_level_up_req{tid,times}
//   37074 ETF tid
//   37075 ETF tid (artifact skin semantics not recovered)
//
// Authoritative state is the login module 50 slot 0 pb_artifact_info that
// grantArtifact() in resources.mjs already writes, so every mutation is also
// the login payload.
export const ARTIFACT_COMMANDS = Object.freeze({
  synthesis: 37060,
  strength: 37061,
  quality: 37062,
  forgePromote: 37068,
  fetter: 37069,
  levelUp: 37070,
  breakLevelUp: 37071,
  inject: 37072,
  handbookLevelUp: 37073,
  flyUp: 37074,
  changeSkin: 37075
});

const ARTIFACT_MODULE_ID = 50;
const ARTIFACT_SLOT = 0;
const ARTIFACT_SCHEMA = 'pb_artifact_info';
const INVALID = 1;
const UNAVAILABLE = 5;
const INSUFFICIENT = 301;

function fail(code, message) { throw new GameError(code, message); }

function positiveInteger(value, label, maximum = Number.MAX_SAFE_INTEGER) {
  const candidate = Array.isArray(value) && value.length === 1 ? value[0] : value;
  const number = Number(candidate);
  if (!Number.isSafeInteger(number) || number <= 0 || number > maximum) fail(INVALID, 'Invalid artifact ' + label);
  return number;
}

function scalarId(input, label) {
  let value = input;
  if (Array.isArray(value) && value.length === 1) [value] = value;
  if (value && typeof value === 'object' && !Buffer.isBuffer(value)) value = value.tid ?? value.id;
  return positiveInteger(value, label);
}

function emptyInfo() {
  return {
    artifact_list: [], skill_list: [], lineup_list: [],
    fetter_list: [], inject_list: [], handbook_list: []
  };
}

export function createArtifactService({ store, codec, tables = readArtifactTables(), gameTables = null, now = Date.now, logger = () => {} }) {
  if (!store?.transaction || !store?.inspect) throw new Error('Artifact store is unavailable');
  const log = event => { try { logger(event); } catch {} };
  let cachedGameTables = gameTables;
  const chipTable = () => {
    if (!cachedGameTables) cachedGameTables = readGameTables();
    return cachedGameTables?.Chip ?? null;
  };

  function readInfo(model) {
    const modules = new Map(model.state.modules.value);
    const module = modules.get(ARTIFACT_MODULE_ID);
    if (!module || !Array.isArray(module.value)) fail(UNAVAILABLE, 'Artifact login module is unavailable');
    const info = { ...emptyInfo(), ...readArtifactInfo(model, codec) };
    return { modules, info };
  }

  function writeInfo(model, modules, info) {
    const module = modules.get(ARTIFACT_MODULE_ID);
    if (!module || !Array.isArray(module.value)) fail(UNAVAILABLE, 'Artifact login module is unavailable');
    while (module.value.length <= ARTIFACT_SLOT) module.value.push(serializedBinary(Buffer.alloc(0)));
    module.value[ARTIFACT_SLOT] = serializedBinary(codec.pack(ARTIFACT_SCHEMA, info));
    model.state.modules.value = [...modules];
  }

  function ownedRow(info, tid) {
    const config = tables.artifact(tid);
    if (!config) fail(UNAVAILABLE, 'Unknown artifact ' + tid);
    const row = (info.artifact_list ?? []).find(entry => Number(entry.tid) === tid);
    if (!row) fail(UNAVAILABLE, 'Artifact ' + tid + ' is not owned');
    const before = JSON.stringify(artifactResourceRow(row));
    const normalized = artifactResourceRow(row, config, tables.qualityOf(tid));
    // Legacy chip activation granted stage 1 even without a Forge row.
    // The client reads each unlocked stage before sending a breakthrough.
    if (normalized.stage === 1 && (!tables.forge(tid, 1) || normalized.forge_list.every(count => count === 0))) {
      normalized.stage = 0;
    }
    if (!normalized.quality) fail(UNAVAILABLE, 'Artifact quality is not recovered for ' + tid);
    Object.assign(row, normalized);
    return { row, config, changed: before !== JSON.stringify(normalized) };
  }

  function levelLimit(row) {
    const config = tables.breakUp(row.quality, row.break_level);
    return config ? Number(config.up_level_limit ?? 0) : null;
  }

  function synthesis(input) {
    const tid = positiveInteger(input?.tid, 'tid');
    const times = positiveInteger(input?.times ?? 1, 'star count', 100);
    return store.transaction(model => {
      const { modules, info } = readInfo(model);
      const config = tables.artifact(tid);
      if (!config) fail(UNAVAILABLE, 'Unknown artifact ' + tid);
      const existing = (info.artifact_list ?? []).find(entry => Number(entry.tid) === tid);
      if (!existing) {
        // 37060 (req_artifact_synthesis) also activates an unowned artifact from
        // its configured ItemTable.Chip (need_num: 60 for SR/SSR, 80 for UR/SP).
        const chip = Number(config.chip);
        if (!Number.isSafeInteger(chip) || chip <= 0) fail(UNAVAILABLE, 'Artifact chip is not configured');
        const chipRow = chipTable()?.get?.(chip);
        const needNum = Number(chipRow?.need_num ?? 0);
        if (!Number.isSafeInteger(needNum) || needNum <= 0) fail(UNAVAILABLE, 'Artifact activation chip cost is missing');
        const consumed = consumeResources(model, [[chip, needNum]], INSUFFICIENT, { codec });
        const row = artifactResourceRow({
          tid,
          num: 1,
          star: Number(config.init_star ?? 0),
          star_node: 0,
          level: 0,
          break_level: 0,
          stage: 0
        }, config, tables.qualityOf(tid));
        if (!row.quality) fail(UNAVAILABLE, 'Artifact quality is not recovered for ' + tid);
        info.artifact_list ??= [];
        info.artifact_list.push(row);
        writeInfo(model, modules, info);
        log({ event: 'artifact_activated', tid, chip, cost: needNum, star: row.star, quality: row.quality });
        return { data: codec.pack('pb_artifact_back', { res: resOf(consumed), artifact: row }), valueForLog: { tid, activated: true, star: row.star } };
      }
      const { row } = ownedRow(info, tid);
      const maxStar = tables.maxStarOf(tid);
      if (maxStar == null) fail(UNAVAILABLE, 'Artifact star limit is unavailable');
      if (row.star >= maxStar) fail(UNAVAILABLE, 'Artifact ' + tid + ' is already at max star');
      const nodeConfig = tables.starNode(row.quality, row.star);
      if (!nodeConfig) fail(UNAVAILABLE, 'Artifact star node config is missing');
      const nodeCount = Number(nodeConfig.node_num);
      if (!Number.isSafeInteger(nodeCount) || nodeCount <= 0) fail(UNAVAILABLE, 'Artifact star node count is missing');
      const available = nodeCount - row.star_node;
      if (times > available) fail(INVALID, 'Artifact star node request exceeds the current star progress');
      const costs = [];
      const chip = Number(config.chip);
      if (!Number.isSafeInteger(chip) || chip <= 0) fail(UNAVAILABLE, 'Artifact chip is not configured');
      costs.push([chip, Number(nodeConfig.cost_num) * times]);
      const stone = Number(nodeConfig.stone_num ?? 0) * times;
      if (stone > 0) {
        // Artifact.CanUpURStar requires ItemTable.TID_ARTIFACT_UPURSTAR_STONE
        // (339002, ItemTable.lua bytecode pc 482) for every UR star node.
        costs.push([UR_STAR_STONE_TID, stone]);
      }
      const consumed = consumeResources(model, costs, INSUFFICIENT, { codec });
      row.star_node += times;
      while (row.star_node >= nodeCount) {
        row.star += 1;
        row.star_node -= nodeCount;
      }
      writeInfo(model, modules, info);
      log({ event: 'artifact_star_up', tid, times, star: row.star, starNode: row.star_node });
      return { data: codec.pack('pb_artifact_back', { res: resOf(consumed), artifact: row }), valueForLog: { tid, times, star: row.star } };
    });
  }

  function strength(input) {
    const tid = positiveInteger(input?.tid, 'tid');
    const requests = input?.forge_list;
    if (!Array.isArray(requests) || requests.length === 0) fail(INVALID, 'Artifact forge list is empty');
    if (requests.length > ARTIFACT_FORGE_TYPES) fail(INVALID, 'Artifact forge list is too large');
    return store.transaction(model => {
      const { modules, info } = readInfo(model);
      const { row } = ownedRow(info, tid);
      const stageConfig = tables.forge(tid, row.stage);
      if (!stageConfig) fail(UNAVAILABLE, 'Artifact forge stage config is missing');
      const requirements = new Map((stageConfig.forge_count ?? []).map(entry => [Number(entry[0]), Number(entry[1])]));
      const requested = new Map();
      for (const entry of requests) {
        const type = positiveInteger(entry?.type, 'forge type', ARTIFACT_FORGE_TYPES);
        const count = positiveInteger(entry?.forge_count, 'forge count', 1000000);
        requested.set(type, (requested.get(type) ?? 0) + count);
      }
      const costs = new Map();
      for (const [type, count] of requested) {
        const requirement = requirements.get(type);
        if (requirement === undefined) fail(INVALID, 'Artifact forge type ' + type + ' is not required by this stage');
        if (row.forge_list[type - 1] + count > requirement) fail(INVALID, 'Artifact forge count exceeds the current stage requirement');
        const typeConfig = tables.forgeType(type);
        if (!typeConfig) fail(UNAVAILABLE, 'Artifact forge material is not configured for type ' + type);
        const material = Number(typeConfig.cost_type);
        const amount = Number(typeConfig.cost_num) * count;
        if (!Number.isSafeInteger(material) || material <= 0) fail(UNAVAILABLE, 'Artifact forge material tid is invalid');
        costs.set(material, (costs.get(material) ?? 0) + amount);
      }
      const consumed = consumeResources(model, [...costs], INSUFFICIENT, { codec });
      for (const [type, count] of requested) row.forge_list[type - 1] += count;
      writeInfo(model, modules, info);
      log({ event: 'artifact_forge', tid, stage: row.stage, forgeList: row.forge_list });
      return { data: codec.pack('pb_artifact_back', { res: resOf(consumed), artifact: row }), valueForLog: { tid, stage: row.stage } };
    });
  }

  function forgePromote(input) {
    const tid = scalarId(input, 'tid');
    return store.transaction(model => {
      const { modules, info } = readInfo(model);
      const { row } = ownedRow(info, tid);
      const stageConfig = tables.forge(tid, row.stage);
      if (!stageConfig) fail(UNAVAILABLE, 'Artifact forge stage config is missing');
      if (!tables.forge(tid, row.stage + 1)) fail(UNAVAILABLE, 'Artifact is already at the last forge stage');
      for (const [type, requirement] of stageConfig.forge_count ?? []) {
        if (row.forge_list[Number(type) - 1] < Number(requirement)) {
          fail(UNAVAILABLE, 'Artifact forge stage requirements are not met');
        }
      }
      row.stage += 1;
      writeInfo(model, modules, info);
      log({ event: 'artifact_forge_promoted', tid, stage: row.stage });
      return { data: codec.pack('pb_artifact', row), valueForLog: { tid, stage: row.stage } };
    });
  }

  function fetter(input) {
    const tid = scalarId(input, 'tid');
    return store.transaction(model => {
      const { modules, info } = readInfo(model);
      const activated = new Set((info.fetter_list ?? []).map(Number));
      const owned = new Map((info.artifact_list ?? []).map(record => [
        Number(record.tid), { star: artifactStar(record, tables.artifact(record.tid)) }
      ]));
      const newly = [];
      if (tables.fetters.has(tid)) {
        const row = tables.fetters.get(tid);
        if (!artifactFetterMet(row, owned)) {
          fail(UNAVAILABLE, 'Artifact fetter ' + tid + ' requirements are not met');
        }
        if (!activated.has(tid)) newly.push(tid);
      } else if (tables.artifact(tid)) {
        ownedRow(info, tid);
        for (const { id, row } of tables.fettersForArtifact(tid)) {
          if (!activated.has(id) && artifactFetterMet(row, owned)) newly.push(id);
        }
      } else {
        fail(UNAVAILABLE, 'Unknown artifact fetter ' + tid);
      }
      if (newly.length) {
        info.fetter_list = [...new Set([...(info.fetter_list ?? []).map(Number), ...newly])].sort((left, right) => left - right);
        writeInfo(model, modules, info);
      }
      const fullFetterList = (info.fetter_list ?? []).map(Number);
      log({ event: 'artifact_fetter_activated', tid, activated: newly, total: fullFetterList.length });
      return { data: codec.pack('pb_artifact_fetter', { fetter_list: fullFetterList }), valueForLog: { tid, activated: newly.length, total: fullFetterList.length } };
    });
  }

  function levelUp(input) {
    const tid = positiveInteger(input?.tid, 'tid');
    const times = positiveInteger(input?.times, 'level count', 1000);
    return store.transaction(model => {
      const { modules, info } = readInfo(model);
      const { row } = ownedRow(info, tid);
      const limit = levelLimit(row);
      if (limit != null && row.level + times > limit) fail(UNAVAILABLE, 'Artifact level requires a breakthrough before ' + limit);
      const costs = new Map();
      for (let offset = 1; offset <= times; offset++) {
        const config = tables.levelUp(row.quality, row.level + offset);
        if (!config) fail(UNAVAILABLE, 'Artifact level config is missing for level ' + (row.level + offset));
        const material = Number(config.cost_type);
        if (!Number.isSafeInteger(material) || material <= 0) fail(UNAVAILABLE, 'Artifact level cost type is invalid');
        costs.set(material, (costs.get(material) ?? 0) + Number(config.cost_num));
      }
      const consumed = consumeResources(model, [...costs], INSUFFICIENT, { codec });
      row.level += times;
      writeInfo(model, modules, info);
      cachedGameTables ??= readGameTables();
      const recorded = recordCountStatistic({
        model, codec, gameTables: cachedGameTables, slot: 13, expandIds: [3],
        amount: times, seconds: Math.floor(now() / 1000)
      });
      if (!recorded) fail(UNAVAILABLE, 'Artifact level statistic is unavailable');
      log({ event: 'artifact_level_up', tid, times, level: row.level });
      return { data: codec.pack('pb_artifact_level_up_rsp', { res_change: resOf(consumed), artifact: row }), valueForLog: { tid, times, level: row.level } };
    });
  }

  function breakLevelUp(input) {
    const tid = scalarId(input, 'tid');
    return store.transaction(model => {
      const { modules, info } = readInfo(model);
      const { row } = ownedRow(info, tid);
      const next = tables.breakUp(row.quality, row.break_level + 1);
      if (!next) fail(UNAVAILABLE, 'Artifact is already at the last breakthrough');
      const roleLevel = Number(model.role?.level ?? 0);
      if (roleLevel < Number(next.unlock_role_level ?? 0)) fail(UNAVAILABLE, 'Artifact breakthrough requires role level ' + next.unlock_role_level);
      const limit = levelLimit(row);
      if (limit != null && row.level < limit) fail(UNAVAILABLE, 'Artifact must reach level ' + limit + ' before breakthrough');
      const material = Number(next.cost_type);
      const amount = Number(next.cost_num);
      if (!Number.isSafeInteger(material) || material <= 0) fail(UNAVAILABLE, 'Artifact breakthrough cost type is invalid');
      const consumed = consumeResources(model, [[material, amount]], INSUFFICIENT, { codec });
      row.break_level += 1;
      writeInfo(model, modules, info);
      log({ event: 'artifact_break_level_up', tid, breakLevel: row.break_level });
      return { data: codec.pack('pb_artifact_break_level_up_rsp', { res_change: resOf(consumed), artifact: row }), valueForLog: { tid, breakLevel: row.break_level } };
    });
  }

  function flyUp(input) {
    const tid = scalarId(input, 'tid');
    return store.transaction(model => {
      const { modules, info } = readInfo(model);
      const { row } = ownedRow(info, tid);
      const config = tables.flyUp(tid);
      if (!config) fail(UNAVAILABLE, 'Artifact fly-up config is missing');
      if (row.is_fly_up) fail(UNAVAILABLE, 'Artifact is already flown up');
      const maxStar = tables.maxStarOf(tid) ?? 0;
      const starLimit = Number(config.star_limit ?? 0);
      if (starLimit > maxStar) fail(UNAVAILABLE, 'Artifact fly-up star limit ' + starLimit + ' exceeds the configured max star ' + maxStar);
      if (row.star < starLimit) fail(UNAVAILABLE, 'Artifact must reach star ' + starLimit + ' before fly-up');
      const costs = (config.cost ?? []).map(entry => [Number(entry[0]), Number(entry[1])]);
      if (!costs.length) fail(UNAVAILABLE, 'Artifact fly-up cost is not configured');
      const consumed = consumeResources(model, costs, INSUFFICIENT, { codec });
      row.is_fly_up = true;
      writeInfo(model, modules, info);
      log({ event: 'artifact_fly_up', tid });
      return { data: codec.pack('pb_artifact_back', { res: resOf(consumed), artifact: row }), valueForLog: { tid } };
    });
  }

  function handbookLevelUp(input) {
    const tid = scalarId(input?.tid, 'tid');
    const rawTimes = input?.times === undefined || input?.times === null || Number(input.times) === 0 ? 1 : Number(input.times);
    const times = scalarId(rawTimes, 'times');
    if (times > 30) fail(INVALID, 'Artifact handbook times is too large');
    return store.transaction(model => {
      const { modules, info } = readInfo(model);
      const { row } = ownedRow(info, tid);
      const artifactCfg = tables.artifact(tid);
      if (!artifactCfg) fail(UNAVAILABLE, 'Artifact config is missing');
      const baseQuality = tables.qualityOf(tid);
      if (!baseQuality) fail(UNAVAILABLE, 'Artifact quality is not configured');
      const initStar = Number(artifactCfg.init_star ?? 0);
      const curQuality = Number(row.quality || baseQuality);
      const curStar = Number(row.star ?? initStar);
      const meetsNode = nodeTid => {
        const nodeQuality = Math.floor(nodeTid / 100);
        const nodeStar = nodeTid % 100;
        return curQuality > nodeQuality || (curQuality === nodeQuality && curStar >= nodeStar);
      };

      info.handbook_list ??= [];
      let entry = info.handbook_list.find(item => Number(item?.key) === tid);
      let currentNode = entry ? Number(entry.value) : 0;
      for (let step = 0; step < times; step += 1) {
        let nextNode;
        if (!currentNode) {
          nextNode = baseQuality * 100 + initStar;
        } else {
          const currentCfg = tables.handbookAdditions.get(currentNode);
          if (!currentCfg) fail(UNAVAILABLE, 'Artifact handbook node ' + currentNode + ' is not configured');
          nextNode = Number(currentCfg.next ?? 0);
          if (!nextNode) fail(UNAVAILABLE, 'Artifact handbook is already at max level');
        }
        if (!tables.handbookAdditions.has(nextNode)) {
          fail(UNAVAILABLE, 'Artifact handbook node ' + nextNode + ' is not configured');
        }
        if (!meetsNode(nextNode)) {
          fail(UNAVAILABLE, 'Artifact quality or star does not meet handbook requirement');
        }
        currentNode = nextNode;
      }
      if (entry) {
        entry.value = String(currentNode);
      } else {
        entry = { key: String(tid), value: String(currentNode) };
        info.handbook_list.push(entry);
      }
      writeInfo(model, modules, info);
      const handbook = { key: String(tid), value: String(currentNode) };
      log({ event: 'artifact_handbook_level_up', tid, nodeTid: currentNode, times });
      return {
        data: codec.pack('pb_artifact_handbook_level_up_rsp', { handbook }),
        valueForLog: { tid, nodeTid: currentNode, times }
      };
    });
  }

  function resOf(consumed) {
    return { changes: consumed.changes, is_overflow: false };
  }

  const unsupported = (message) => () => fail(UNAVAILABLE, message);

  // 10104 reads the lifetime total. Historical upgrades must not count as today's activity.
  function restoreLevelTotal(modules, info) {
    const total = info.artifact_list.reduce((sum, row) => sum + Number(row.level ?? 0), 0);
    if (!total) return false;
    cachedGameTables ??= readGameTables();
    const slots = modules.get(21)?.value;
    const index = statisticsSlotIndex(cachedGameTables, 13) + 1;
    if (!Array.isArray(slots) || index < 1) return false;
    const data = slots[index] ? codec.unpack('pb_count_statics_data', rawBinary(slots[index])) : {};
    data.list ??= [];
    let entry = data.list.find(row => String(row.id) === '3');
    if (BigInt(entry?.total ?? 0) >= BigInt(total)) return false;
    if (!entry) {
      entry = { id: '3' };
      data.list.push(entry);
    }
    entry.total = String(total);
    while (slots.length <= index) slots.push(serializedBinary(Buffer.alloc(0)));
    slots[index] = serializedBinary(codec.pack('pb_count_statics_data', data));
    return true;
  }

  function ensureLoginState() {
    return store.transaction(model => {
      const { modules, info } = readInfo(model);
      let changed = false;
      const chipCompensation = [];
      for (const row of info.artifact_list ?? []) {
        const tid = Number(row.tid);
        if (!Number.isSafeInteger(tid) || !tables.artifact(tid)) continue;
        const previousNum = Number(row.num ?? 0);
        const result = ownedRow(info, tid);
        if (previousNum > 1) {
          row.num = 1;
          changed = true;
          const chipTid = Number(result.config?.chip ?? 0);
          const chipNeedNum = Number(gameTables?.Chip?.get?.(chipTid)?.need_num ?? 0);
          if (chipTid > 0 && chipNeedNum > 0) {
            chipCompensation.push([chipTid, (previousNum - 1) * chipNeedNum]);
          }
        }
        changed = changed || result.changed;
      }
      if (restoreLevelTotal(modules, info)) changed = true;
      if (changed) writeInfo(model, modules, info);
      if (chipCompensation.length && gameTables) {
        grantResources(model, chipCompensation, gameTables, { codec });
      }
      return { artifacts: (info.artifact_list ?? []).length, changed };
    });
  }

  function execute(type, input) {
    switch (Number(type)) {
      case ARTIFACT_COMMANDS.synthesis: return synthesis(input);
      case ARTIFACT_COMMANDS.strength: return strength(input);
      case ARTIFACT_COMMANDS.quality: return unsupported('Artifact quality upgrade semantics are not recovered')(input);
      case ARTIFACT_COMMANDS.forgePromote: return forgePromote(input);
      case ARTIFACT_COMMANDS.fetter: return fetter(input);
      case ARTIFACT_COMMANDS.levelUp: return levelUp(input);
      case ARTIFACT_COMMANDS.breakLevelUp: return breakLevelUp(input);
      case ARTIFACT_COMMANDS.inject: return unsupported('Artifact inject semantics are not recovered')(input);
      case ARTIFACT_COMMANDS.handbookLevelUp: return handbookLevelUp(input);
      case ARTIFACT_COMMANDS.flyUp: return flyUp(input);
      case ARTIFACT_COMMANDS.changeSkin: return unsupported('Artifact skin table is not recovered')(input);
      default: return fail(INVALID, 'Unknown artifact command');
    }
  }

  function decode(type, bytes) {
    const schema = ({
      [ARTIFACT_COMMANDS.synthesis]: 'pb_artifact_star_up_req',
      [ARTIFACT_COMMANDS.strength]: 'pb_req_artifact_forge',
      [ARTIFACT_COMMANDS.levelUp]: 'pb_artifact_level_up_req',
      [ARTIFACT_COMMANDS.handbookLevelUp]: 'pb_artifact_handbook_level_up_req'
    })[Number(type)];
    if (!schema) fail(INVALID, 'Unknown protobuf artifact command');
    if (!bytes?.length) fail(INVALID, 'Artifact protobuf payload is empty');
    try {
      return codec.unpack(schema, bytes);
    } catch {
      fail(INVALID, 'Invalid ' + schema + ' payload');
    }
  }

  return {
    supports: type => Object.values(ARTIFACT_COMMANDS).includes(Number(type)),
    isProtobufRequest: type => [ARTIFACT_COMMANDS.synthesis, ARTIFACT_COMMANDS.strength, ARTIFACT_COMMANDS.levelUp, ARTIFACT_COMMANDS.handbookLevelUp].includes(Number(type)),
    decode,
    execute,
    ensureLoginState,
    commands: ARTIFACT_COMMANDS,
    tables
  };
}
