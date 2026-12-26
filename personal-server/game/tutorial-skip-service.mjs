import { readDestinyTables } from '../config/destiny-tables.mjs';
import { readGuideAwards } from '../config/guide-awards.mjs';
import { readGuideTables } from '../config/guide-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { readMissionTables } from '../config/mission-tables.mjs';
import { encodeEtfInteger, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { hasBit, setBit } from './bit-block.mjs';
import { MISSION_ENERGY_TID } from './energy.mjs';
import { GUIDE_CLAIM_TYPE, GUIDE_LOGIN_MODULE_ID, saveGuideProcesses } from './guide-service.mjs';
import { GameError } from './hero-progression.mjs';
import { grantResources } from './resources.mjs';

const VETERAN = 1;
const QUICK_START = 2;
const MISSION_MODULE = 8;
const DESTINY_MODULE = 107;
const MISSION_FIRST_CLEAR_CLAIM_TYPE = 'mission_first_clear';
const HERO_EXP_TID = '101800';
// Exact placements from GuideTable.Step 106008 (Vell -> cell 3, loc 2) and
// 110008 (Changpu -> cell 4, loc 5).
const GUIDE_LINEUP_DEPLOYMENTS = Object.freeze([
  { heroId: '1020601', index: 3, loc: 2 },
  { heroId: '2020601', index: 4, loc: 5 }
]);
// Target cell levels for cells 1..4 paid strictly out of the skipped mainline
// Hero EXP (101800) so the player can clear the next stage immediately without
// inflating total resources:
// - QUICK_START (20204): 4 * 680 = 2,720 spent of 3,650 granted (930 left)
// - VETERAN (40210):     4 * 2,470 = 9,880 spent of 19,250 granted (9,370 left)
const SKIP_TARGET_CELL_LEVEL = Object.freeze({
  [QUICK_START]: 5,
  [VETERAN]: 10
});
// Alias processes (113/114) share final keys 106008/110008 with canonical
// processes 104/108; write aliases first so guides keeps 104/108 (which own
// GuideAward 1 and 2) while module 16 still marks all processes over.
const EARLY_PROCESSES = [102, 113, 104, 105, 106, 107, 114, 108, 109, 110, 115, 111];
const VETERAN_PROCESSES = [112, 235, 206];

function readOffer(db, roleId) {
  const row = db.prepare('SELECT veteran_json FROM role_profile_extra WHERE role_id=?').get(roleId);
  const offer = JSON.parse(row?.veteran_json ?? '{}');
  return offer ?? {};
}

function writeOffer(db, roleId, offer, timestamp) {
  db.prepare(`INSERT INTO role_profile_extra (role_id,veteran_json,updated_at) VALUES (?,?,?)
    ON CONFLICT(role_id) DO UPDATE SET veteran_json=excluded.veteran_json,updated_at=excluded.updated_at`)
    .run(roleId, JSON.stringify(offer), new Date(timestamp).toISOString());
}

function offered(row) {
  return row.tier === QUICK_START || row.tier === VETERAN;
}

export function createTutorialSkipService({ store, codec, tables, now = Date.now, veteranAccountIds = [] }) {
  const veteranAccounts = new Set(veteranAccountIds);
  const guideTables = readGuideTables();
  const guideAwards = readGuideAwards();

  function readStart(model) {
    const modules = new Map(model.state.modules.value);
    const module = modules.get(MISSION_MODULE);
    if (!module?.value?.[0]) throw new GameError(5, 'Tutorial mission state is unavailable');
    const mission = codec.unpack('pb_mission', rawBinary(module.value[0]));
    if (Number(mission.mission_id ?? 0) !== 0) throw new GameError(1, 'The tutorial has already started');
    return { modules, module, mission };
  }

  function check() {
    return store.transaction((model, db) => {
      const roleId = model.state.roleId;
      const offer = readOffer(db, roleId);
      if (offer.skipped) throw new GameError(310, 'Tutorial skip was already used');
      readStart(model);
      const accountId = store.currentAccountId();
      const tier = offered(offer) ? offer.tier : accountId && veteranAccounts.has(accountId) ? VETERAN : QUICK_START;
      if (!tables.VeteranConst?.has(tier)) throw new GameError(5, 'Tutorial skip configuration is missing');
      if (!offered(offer)) writeOffer(db, roleId, { tier }, now());
      return { value: { tier }, data: encodeEtfInteger(tier === VETERAN ? 1 : 0) };
    });
  }

  function grantGuideAwards(model, db, awardIds, timestamp) {
    const roleId = model.state.roleId;
    const modules = new Map(model.state.modules.value);
    const login = codec.unpack('pb_guide', rawBinary(modules.get(GUIDE_LOGIN_MODULE_ID)));
    let bits = Buffer.from(login.award ?? '', 'base64');
    const claimed = new Set(db.prepare('SELECT claim_key FROM reward_claims WHERE role_id=? AND claim_type=?')
      .all(roleId, GUIDE_CLAIM_TYPE).map(row => Number(row.claim_key.split(':').at(-1))));
    const insert = db.prepare('INSERT INTO reward_claims (role_id,claim_type,claim_key,created_at) VALUES (?,?,?,?)');
    const items = [];
    const createdAt = new Date(timestamp).toISOString();
    for (const awardId of awardIds) {
      if (!hasBit(bits, awardId) && !claimed.has(awardId)) {
        const award = guideAwards.get(awardId);
        if (!award?.processId || !award?.keyId || !award.items.length) throw new GameError(5, 'Tutorial award configuration is missing');
        items.push(...award.items);
        insert.run(roleId, GUIDE_CLAIM_TYPE, `${award.processId}:${award.keyId}:${awardId}`, createdAt);
      }
      bits = setBit(bits, awardId);
    }
    login.award = bits.toString('base64');
    modules.set(GUIDE_LOGIN_MODULE_ID, serializedBinary(codec.pack('pb_guide', login)));
    model.state.modules.value = [...modules];
    return grantResources(model, items, tables, { codec, db, now: () => timestamp }).changes;
  }

  function grantSkippedMissionRewards(model, db, targetMissionId, timestamp) {
    const roleId = model.state.roleId;
    const sections = [...readMissionTables().sections.values()]
      .filter(row => !row.is_discard && row.tid <= targetMissionId)
      .sort((left, right) => left.tid - right.tid);
    const exists = db.prepare('SELECT 1 FROM reward_claims WHERE role_id=? AND claim_type=? AND claim_key=?');
    const insert = db.prepare('INSERT INTO reward_claims (role_id,claim_type,claim_key,created_at) VALUES (?,?,?,?)');
    const createdAt = new Date(timestamp).toISOString();
    const totals = new Map();
    for (const section of sections) {
      const ids = Array.isArray(section.award) ? section.award : [];
      const counts = Array.isArray(section.award_n) ? section.award_n : [];
      if (ids.length !== counts.length) throw new GameError(5, 'Mission reward configuration is invalid');
      if (!ids.length) continue;
      const claimKey = String(section.tid);
      if (exists.get(roleId, MISSION_FIRST_CLEAR_CLAIM_TYPE, claimKey)) continue;
      insert.run(roleId, MISSION_FIRST_CLEAR_CLAIM_TYPE, claimKey, createdAt);
      for (let i = 0; i < ids.length; i++) {
        const tid = Number(ids[i]);
        const count = Number(counts[i]);
        if (!Number.isSafeInteger(tid) || !Number.isSafeInteger(count) || count < 0) {
          throw new GameError(5, 'Mission reward configuration is invalid');
        }
        if (count > 0) totals.set(tid, (totals.get(tid) ?? 0) + count);
      }
    }
    const items = [...totals.entries()];
    if (!items.length) return [];
    return grantResources(model, items, tables, { codec, db, now: () => timestamp }).changes;
  }

  function deployGuideHeroes(model) {
    const heroList = model.heroInfo?.hero_list ?? [];
    const cellList = model.heroInfo?.cell_list ?? [];
    const ownedIds = new Set(heroList.map(hero => String(hero.uid)));
    const validCells = new Set(cellList.map(cell => Number(cell.index)));
    const addToList = (fighterList, deployment) => {
      if (!Array.isArray(fighterList)) return false;
      if (fighterList.some(f => String(f.hero_id) === deployment.heroId
        || Number(f.index) === deployment.index
        || Number(f.loc) === deployment.loc)) {
        return false;
      }
      fighterList.push({
        hero_id: deployment.heroId,
        index: deployment.index,
        loc: deployment.loc,
        equip_ids: [],
        relic_ids: ['0', '0', '0', '0']
      });
      return true;
    };
    let changed = false;
    for (const deployment of GUIDE_LINEUP_DEPLOYMENTS) {
      if (!ownedIds.has(deployment.heroId) || !validCells.has(deployment.index)) continue;
      for (const preset of model.lineups?.pre_lineups ?? []) {
        if (addToList(preset.lineup?.fighter_list, deployment)) changed = true;
      }
      for (const lineup of model.playLineups ?? []) {
        if (addToList(lineup.fighter_list, deployment)) changed = true;
        for (const team of lineup.team_list ?? []) {
          if (addToList(team.fighter_list, deployment)) changed = true;
        }
      }
    }
    if (changed) {
      const currentFighters = model.lineups?.pre_lineups?.[0]?.lineup?.fighter_list ?? [];
      for (const fighter of currentFighters) {
        const hero = heroList.find(entry => String(entry.uid) === String(fighter.hero_id));
        const cell = cellList.find(entry => Number(entry.index) === Number(fighter.index));
        if (hero && cell) {
          hero.level = cell.level ?? 1;
          hero.breakthrough_level = cell.break_level ?? 0;
        }
      }
    }
    return changed;
  }

  function upgradeStarterCells(model, targetLevel) {
    if (!Number.isSafeInteger(targetLevel) || targetLevel <= 1) return 0n;
    const heroTables = readHeroTables();
    const rate = Number(heroTables.DevelopConst?.get(1)?.hero_lv_rate ?? 1);
    const cap = Math.min(heroTables.UpLevel.size + 1, Number(model.role.level ?? 1) * rate);
    const goal = Math.min(targetLevel, cap);
    const expResource = model.resources.get(HERO_EXP_TID);
    if (!expResource) return 0n;
    let available = BigInt(expResource.num ?? 0);
    const fighters = model.lineups?.pre_lineups?.[0]?.lineup?.fighter_list ?? [];
    const deployedIndices = new Set(fighters.map(f => Number(f.index)));
    const cells = (model.heroInfo?.cell_list ?? [])
      .filter(cell => deployedIndices.has(Number(cell.index)) && (cell.level ?? 1) < goal)
      .sort((a, b) => Number(a.index) - Number(b.index));
    let spent = 0n;
    for (const cell of cells) {
      let current = cell.level ?? 1;
      while (current < goal) {
        const row = heroTables.UpLevel.get(current);
        const stepCost = BigInt(row?.cost_item?.find(([tid]) => String(tid) === HERO_EXP_TID)?.[1] ?? 0);
        if (stepCost <= 0n || available < stepCost) break;
        available -= stepCost;
        spent += stepCost;
        current += 1;
      }
      if (current !== (cell.level ?? 1)) {
        cell.level = current;
        for (const fighter of fighters) {
          if (Number(fighter.index) !== Number(cell.index)) continue;
          const hero = model.heroInfo.hero_list.find(h => String(h.uid) === String(fighter.hero_id));
          if (hero) hero.level = current;
        }
      }
    }
    if (spent > 0n) {
      expResource.num = available.toString();
    }
    return spent;
  }

  function adjustNetExpChange(changes, expSpent) {
    if (expSpent <= 0n) return changes;
    const result = [];
    for (const change of changes) {
      if (String(change.tid) !== HERO_EXP_TID) {
        result.push(change);
        continue;
      }
      const netDiff = BigInt(change.diff_num ?? 0) - expSpent;
      const netNum = BigInt(change.new_num ?? 0) - expSpent;
      if (netDiff > 0n) {
        result.push({ ...change, new_num: netNum.toString(), diff_num: netDiff.toString() });
      }
    }
    return result;
  }

  function skip() {
    return store.transaction((model, db) => {
      const roleId = model.state.roleId;
      const offer = readOffer(db, roleId);
      if (offer.skipped) throw new GameError(310, 'Tutorial skip was already used');
      if (!offered(offer)) throw new GameError(1, 'No tutorial skip option was offered');
      const { modules, module, mission } = readStart(model);
      const row = tables.VeteranConst?.get(offer.tier);
      const level = Number(row?.new_role_lv), exp = Number(row?.new_role_exp);
      const energy = Number(row?.mission_energy), stage = Number(row?.new_destiny_stage);
      const section = readMissionTables().sections.get(Number(row?.mission_id));
      const levelRow = tables.RoleLevel?.get(level);
      const stamina = model.resources.get(MISSION_ENERGY_TID);
      if (!section || section.is_discard || !levelRow || !Number.isSafeInteger(exp) || exp < 0 || exp >= levelRow.reach_exp
        || !stamina || !Number.isSafeInteger(energy) || energy < 0 || !Number.isSafeInteger(stage) || stage < 0) {
        throw new GameError(5, 'Tutorial skip configuration or state is incomplete');
      }
      const previousLevel = Number(model.role.level ?? 1);
      if (previousLevel > level || previousLevel === level && Number(model.role.exp ?? 0) > exp) {
        throw new GameError(1, 'Tutorial skip would reduce role progress');
      }
      const timestamp = now();
      const seconds = Math.floor(timestamp / 1000);
      model.role.level = level;
      model.role.exp = exp;
      stamina.num = String(energy);
      stamina.produce_time = seconds;
      mission.mission_id = String(section.tid);
      module.value[0] = serializedBinary(codec.pack('pb_mission', mission));
      if (stage > 0) {
        if (!readDestinyTables().stages.has(stage)) throw new GameError(5, 'Tutorial destiny stage is not configured');
        const entry = modules.get(DESTINY_MODULE);
        const current = entry && codec.unpack('pb_destiny_data', rawBinary(entry));
        if (Number(current?.cur_stage ?? 1) < stage) {
          modules.set(DESTINY_MODULE, serializedBinary(codec.pack('pb_destiny_data', {
            cur_stage: stage, slot_state: Buffer.alloc(13)
          })));
        }
      }
      model.state.modules.value = [...modules];
      const veteran = offer.tier === VETERAN;
      if (veteran && !guideAwards.get(11)?.items.some(([tid]) => tid === row.artifact)) {
        throw new GameError(5, 'Tutorial artifact is not configured');
      }
      const processIds = veteran ? [...EARLY_PROCESSES, ...VETERAN_PROCESSES] : EARLY_PROCESSES;
      saveGuideProcesses({ model, codec, guideTables, reqList: processIds.map(processId => ({
        process_id: processId, key_id: guideTables.Process.get(processId)?.keys?.at(-1)
      })) });
      const guideChanges = grantGuideAwards(model, db, veteran ? [1, 2, 11] : [1, 2], timestamp);
      deployGuideHeroes(model);
      const missionChanges = grantSkippedMissionRewards(model, db, section.tid, timestamp);
      const expSpent = upgradeStarterCells(model, SKIP_TARGET_CELL_LEVEL[offer.tier] ?? 1);
      const changes = [...guideChanges, ...adjustNetExpChange(missionChanges, expSpent)];
      const data = codec.pack('pb_res_to_client', { changes, is_overflow: false });
      writeOffer(db, roleId, { ...offer, skipped: true, skipped_at: seconds, mission_rewards_granted: true }, timestamp);
      return { value: { tier: offer.tier, missionId: section.tid }, data };
    });
  }

  function reconcileLegacySkip(model, db) {
    const roleId = model.state.roleId;
    const offer = readOffer(db, roleId);
    if (!offer.skipped || offer.mission_rewards_granted || !offered(offer)) return false;
    const row = tables.VeteranConst?.get(offer.tier);
    const targetMissionId = Number(row?.mission_id ?? 0);
    if (!Number.isSafeInteger(targetMissionId) || targetMissionId <= 0) return false;
    const timestamp = now();
    const deployed = deployGuideHeroes(model);
    const missionChanges = grantSkippedMissionRewards(model, db, targetMissionId, timestamp);
    const allStarterCellsAtOne = (model.heroInfo?.cell_list ?? [])
      .filter(cell => Number(cell.index) >= 1 && Number(cell.index) <= 4)
      .every(cell => (cell.level ?? 1) <= 1);
    const expSpent = allStarterCellsAtOne
      ? upgradeStarterCells(model, SKIP_TARGET_CELL_LEVEL[offer.tier] ?? 1)
      : 0n;
    writeOffer(db, roleId, { ...offer, mission_rewards_granted: true }, timestamp);
    return deployed || missionChanges.length > 0 || expSpent > 0n;
  }

  return { check, skip, reconcileLegacySkip };
}
