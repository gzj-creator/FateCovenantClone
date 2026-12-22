import { readDestinyTables } from '../config/destiny-tables.mjs';
import { readGuideAwards } from '../config/guide-awards.mjs';
import { readGuideTables } from '../config/guide-tables.mjs';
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
      const changes = grantGuideAwards(model, db, veteran ? [1, 2, 11] : [1, 2], timestamp);
      const data = codec.pack('pb_res_to_client', { changes, is_overflow: false });
      writeOffer(db, roleId, { ...offer, skipped: true, skipped_at: seconds }, timestamp);
      return { value: { tier: offer.tier, missionId: section.tid }, data };
    });
  }

  return { check, skip };
}
