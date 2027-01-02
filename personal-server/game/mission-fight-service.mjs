import { decodeEtf, encodeEtfIntegerTuple, rawBinary, serializedBinary } from '../protocol/game-codec.mjs';
import { GameError } from './hero-progression.mjs';
import { isRetiredHero } from '../config/retired-heroes.mjs';
import { missionBattleConfig, missionBossBattleConfig, readMissionTables } from '../config/mission-tables.mjs';
import { serverDay } from './time.mjs';
import { readGuideTables } from '../config/guide-tables.mjs';
import { readJourneyFightTables } from '../config/journey-fight-tables.mjs';
import { readLineupTables } from '../config/lineup-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readHeroTables } from '../config/hero-tables.mjs';
import { BATTLE_RESULT, FIGHT_ATTR, FIGHT_ENERGY_MAX, openingEnergy, simulateBattle } from './battle-engine.mjs';
import { ACTOR_ATTR, ATTR_SCALE, applyNpcScaling, assembleHeroAttributes, captainFightAttrs, combatCriticalStats, compatibilitySpeed, npcAttributeScale, powerFromStats } from './attribute-service.mjs';
import { resolveFightTeam } from './fight-team-resolver.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { readTacticsTables } from '../config/tactics-tables.mjs';
import { collectTacticsBaseValues } from './tactics-state.mjs';
import { applyEquipmentOpening, resolveEquipped } from './equipment-skill-context.mjs';
import { applyLineupFetters } from './lineup-fetter.mjs';
import { ownedHeroesForFetters } from './hero-fetter-rules.mjs';
import { artifactWearLimit, collectArtifactAttributes, equippedArtifactAbilities } from './artifact-rules.mjs';
import { collectLeaderEquipAttributes } from './leader-equip-rules.mjs';
import { consumeResources, grantResources } from './resources.mjs';
import { hasBit, rawBitBlock, readRawBitBlock, setBit } from './bit-block.mjs';
import { missionPosition } from './mission-progress.mjs';
import { energyMaxForRole, refreshEnergyResources } from './energy.mjs';
import { buildHeroSkillLoadout, buildNpcSkillLoadout, selectFightActionIds } from './hero-skill-loadout.mjs';
import { FAT_ACTION, PROMPT } from './effects/report-codes.mjs';
import { addRoleExp } from './role-level.mjs';
import { emitModelEvent, emitRoleLevelUp } from './event-bus.mjs';
import { initialArtifactAttributes } from './artifact-battle.mjs';

// Ordinary journey (mission) fights.
// Evidence: FightCmd.fight_start sends pb_fight_request.req = Codec.EncodePB('mission_fight_req');
// FightMgr handles pb_fight_response.report/stm and MissionUIMgr.AttackResult decodes stm.stm_data
// as 'mission_to_client'. The local service derives the configured enemy team and emits an
// action stream that can be replayed by the client's FightParseCtxMgr before settlement.
const MISSION_MODULE = 8;
const RESULT_WIN = BATTLE_RESULT.WIN;
const RESULT_LOSS = BATTLE_RESULT.LOSS;
const STM_TYPE_SYNC = 1;
const BOSS_CLEAR_CLAIM_TYPE = 'mission_boss_clear';
const BOSS_AWARD_CLAIM_TYPE = 'mission_boss_award';

export function missionBossPassList(db, serverId) {
  // A zero begin_time tells MissionMgr to display only the actual clear count.
  return db.prepare(`SELECT c.claim_key AS key, COUNT(DISTINCT c.role_id) AS value
    FROM reward_claims c JOIN roles r ON r.role_id=c.role_id
    WHERE c.claim_type=? AND r.server_id=? GROUP BY c.claim_key ORDER BY CAST(c.claim_key AS INTEGER)`)
    .all(BOSS_CLEAR_CLAIM_TYPE, serverId)
    .map(row => ({ key: Number(row.key), value: row.value, begin_time: '0' }));
}

// FightTable.TypeClient ids are TID_FIGHT_TYPE_* values. FightTable.lua sets
// TID_FIGHT_TYPE_MISSION = 1; id 3 is TID_FIGHT_TYPE_PEAK_TOWER and has
// multi_fight_model = 1 (four teams x five battles). Journey missions must use 1.
const REPORT_TYPE_CLIENT = 1;
const FIGHTER_ROLE_HERO = 1;
const FIGHTER_ROLE_NPC = 2;
const FIGHTER_ROLE_CAPTAIN = 3;
const ACTION_ABILITY_COMMON = 1;
const ACTION_ABILITY_ACTIVE = 2;
const ACTION_ABILITY_COUNTER = 7;
const PROMPT_NORMAL_HARM = PROMPT.HARM_NORMAL;
const PROMPT_HEAL = PROMPT.HEAL;
// pb_generic.proto ids come from the shipped client ProtobufKey table; see
// game/effects/report-codes.mjs for the full evidence record.
const ACTION_ACTION_BEFORE = FAT_ACTION.ACTION_BEFORE;
const ACTION_ACTION_AFTER = FAT_ACTION.ACTION_AFTER;
const ACTION_BUFF_CHANGE = FAT_ACTION.BUFF_CHANGE;
const ACTION_BATTLE_OVER = FAT_ACTION.BATTLE_OVER;
const ACTION_FIGHTER_DIE = FAT_ACTION.FIGHTER_DIE;
const ACTION_FIGHT_HARM = FAT_ACTION.HARM;
const ACTION_ROUND_READY = FAT_ACTION.ROUND_READY;
const ACTION_SHIELD = FAT_ACTION.SHIELD;
const ACTION_ROUND_OVER = FAT_ACTION.ROUND_OVER;
const ACTION_FIGHTER_RELIVE = FAT_ACTION.FIGHTER_RELIVE;
const ACTION_FAT_ATTR_SYNC = FAT_ACTION.ATTR_SYNC;
const ACTION_CF_HP = FAT_ACTION.CF_HP;
function action(codec, proto, schema, value) {
  return codec.pack('pb_generic', { proto, bin: codec.pack(schema, value) });
}

function unitConfig(tables, role, roleType) {
  // NPCFighter.Init uses NpcUtil.GetNpcHeroCfg: Npc.relation_hero -> Hero.
  // Several journey NPC ids (including Michelle 3030500) have no Hero row.
  const npc = roleType === FIGHTER_ROLE_NPC ? tables.heroes.Npc.get(Number(role)) : null;
  const hero = tables.heroes.Hero.get(Number(npc?.relation_hero ?? role));
  if (!hero) throw new GameError(5, 'Mission fighter configuration missing');
  const ability = npc ? tables.heroes.Npc_Ability.get(Number(role)) : tables.heroes.Ability.get(Number(role));
  const professionIds = npc ? [ability?.profession_ab] : tables.heroes.Profession?.get(Number(hero.profession))?.ability;
  return { hero, npc, abilities: ability?.ability ?? [], initialEnergy: openingEnergy(professionIds ?? []) };
}

// Exported for the report-layer tests: the event -> pb_generic projection is
// the only place action codes and harm prompt ids reach the client.
export function actionList(codec, simulation) {
  const events = [];
  const harmBatches = new Map();
  let openId = 0;
  let lastId = simulation.events.reduce((max, event) => Math.max(max, Number(event.id) || 0), 0);
  function appendHarms(id, harms) {
    if (harms.length === 0) return;
    if (!(id > 0)) id = openId;
    if (!(id > 0)) {
      // ActionFightHarm.Parse requires an existing action even for a heal
      // from a round hook. Zero ability selects the client's ParseOther path.
      id = ++lastId;
      events.push(action(codec, ACTION_ACTION_BEFORE, 'pb_fat_action_before', {
        id, src_id: harms[0].src_id || harms[0].aim_id, ab_tid: 0,
        aim_list: [...new Set(harms.map(harm => harm.aim_id))], type: ACTION_ABILITY_COMMON
      }));
      events.push(action(codec, ACTION_FIGHT_HARM, 'pb_fat_harm', { id, harm_list: harms }));
      events.push(action(codec, ACTION_ACTION_AFTER, 'pb_fat_action_after', { id }));
      return;
    }
    let batch = harmBatches.get(id);
    if (!batch) {
      batch = { index: events.length, harms: [] };
      harmBatches.set(id, batch);
      events.push(null);
    }
    for (const harm of harms) {
      if (harm.parentAimId === undefined) {
        batch.harms.push(harm);
        continue;
      }
      const { parentAimId, ...subHarm } = harm;
      const parent = batch.harms.findLast(hit => hit.aim_id === parentAimId);
      if (!parent) throw new Error('Additional damage is missing its parent hit');
      parent.sub_harm_list ??= [];
      parent.sub_harm_list.push(subHarm);
    }
  }
  for (const event of simulation.events) {
    if (event.kind === 'round-start') {
      events.push(action(codec, ACTION_ROUND_READY, 'pb_fat_round_ready', { round: event.round }));
    } else if (event.kind === 'action-start' || event.kind === 'passive-action-start') {
      openId = event.id;
      events.push(action(codec, ACTION_ACTION_BEFORE, 'pb_fat_action_before', {
        id: event.id,
        src_id: event.srcId,
        assist_list: event.assistIds ?? [],
        aim_list: event.aimList,
        ab_tid: event.displayAbilityId ?? event.abilityId,
        type: [ACTION_ABILITY_ACTIVE, ACTION_ABILITY_COUNTER].includes(event.actionType)
          ? event.actionType : ACTION_ABILITY_COMMON
      }));
    } else if (event.kind === 'damage') {
      appendHarms(event.id, event.harms.map(harm => ({
        aim_id: harm.aimId,
        src_id: harm.srcId,
        type: harm.prompt ?? PROMPT_NORMAL_HARM,
        is_ab_aim: harm.isStatusTick !== true && harm.parentAimId === undefined,
        value: harm.value,
        old_hp: harm.oldHp,
        hp: harm.hp,
        old_shield: harm.oldShield,
        shield: harm.shield,
        ...(harm.oldCfHp !== undefined ? { old_cf_hp: harm.oldCfHp } : {}),
        ...(harm.cfHp !== undefined ? { cf_hp: harm.cfHp } : {}),
        ...(harm.parentAimId === undefined ? {} : { parentAimId: harm.parentAimId })
      })));
    } else if (event.kind === 'heal' && Number(event.actualHeal ?? event.value) > 0) {
      // TID_PROMPT_HEAL (107): FightTable.Prompt[107] is a positive-number
      // prompt, which is exactly the client's IFightHarm.IsRecover test.
      appendHarms(event.id, [{
        aim_id: event.aimId,
        src_id: event.srcId,
        type: PROMPT_HEAL,
        is_ab_aim: event.isAbilityAim !== false,
        value: event.actualHeal ?? event.value,
        old_hp: event.oldHp,
        hp: event.hp ?? event.newHp,
        old_shield: event.oldShield ?? 0,
        shield: event.shield ?? 0
      }]);
    } else if (event.kind === 'shield') {
      events.push(action(codec, ACTION_SHIELD, 'pb_fat_shield', {
        id: event.id,
        aim_id: event.aimId,
        shield: event.shield
      }));
    } else if (event.kind === 'proprietary-super-hp') {
      events.push(action(codec, ACTION_CF_HP, 'pb_fat_cf_hp', {
        id: event.id ?? 0,
        aim_id: event.aimId,
        cf_hp: event.value
      }));
    } else if (event.kind === 'proprietary-shield-destroyed') {
      // A proportional shield removal changes the same client-visible shield
      // value as an ordinary pb_fat_shield event. The client schema has no
      // separate destroy-shield packet, so the post-removal total is encoded.
      events.push(action(codec, ACTION_SHIELD, 'pb_fat_shield', {
        id: event.id ?? 0,
        aim_id: event.aimId,
        shield: event.shield
      }));
    } else if (event.kind === 'effect' && event.type === 'heal'
      && Number(event.actualHeal ?? event.value) > 0) {
      // Proprietary domain/passive handlers write the same recover shape as the
      // generic executor; this branch keeps those heals replayable too.
      appendHarms(event.id ?? 0, [{
        aim_id: event.target,
        src_id: event.actor,
        type: PROMPT_HEAL,
        is_ab_aim: true,
        value: event.actualHeal ?? event.value,
        old_hp: event.oldHp,
        hp: event.newHp,
        old_shield: event.oldShield ?? 0,
        shield: event.shield ?? 0
      }]);
    } else if (event.kind === 'buff-change') {
      // BuffChangeStep._OnStart adds layers on true and removes them on false.
      events.push(action(codec, ACTION_BUFF_CHANGE, 'pb_fat_buff_change', {
        id: event.id,
        buff_list: event.buffs.map(buff => ({
          aim_id: buff.aimId,
          tid: buff.tid,
          ab_tid: buff.abilityId ?? 0,
          overlay: buff.overlay ?? 0,
          sign: Boolean(buff.sign),
          caster_id: buff.casterId ?? 0,
          change_reason: buff.changeReason ?? 0
        }))
      }));
    } else if (event.kind === 'death') {
      events.push(action(codec, ACTION_FIGHTER_DIE, 'pb_fat_fighter_die', {
        id: event.id,
        src_id: event.srcId,
        aim_id: event.aimId,
        count: event.count
      }));
    } else if (event.kind === 'revive') {
      events.push(action(codec, ACTION_FIGHTER_RELIVE, 'pb_fat_fighter_relive', {
        id: event.id,
        aim_id: event.aimId
      }));
    } else if (event.kind === 'anger-sync' || event.kind === 'artifact-attr-sync') {
      events.push(action(codec, ACTION_FAT_ATTR_SYNC, 'pb_fat_attr_sync', {
        id: event.id,
        attr_list: event.attrList.map(attr => ({
          aim_id: attr.aimId,
          attr_type: attr.attrType,
          attr_val: attr.attrValue,
          ignore_tip: attr.ignoreTip
        }))
      }));
    } else if (event.kind === 'action-end' || event.kind === 'passive-action-end') {
      openId = 0;
      events.push(action(codec, ACTION_ACTION_AFTER, 'pb_fat_action_after', { id: event.id }));
    } else if (event.kind === 'round-end') {
      events.push(action(codec, ACTION_ROUND_OVER, 'pb_fat_round_over', { round: event.round }));
    } else if (event.kind === 'battle-end') {
      events.push(action(codec, ACTION_BATTLE_OVER, 'pb_fat_battle_over', { why: event.result }));
    }
  }
  for (const [id, { index, harms }] of harmBatches) {
    events[index] = action(codec, ACTION_FIGHT_HARM, 'pb_fat_harm', { id, harm_list: harms });
  }
  return events;
}

function battleSeed(missionId, fightTid, roleId) {
  const text = String(missionId) + ':' + String(fightTid) + ':' + String(roleId);
  let seed = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    seed ^= text.charCodeAt(index);
    seed = Math.imul(seed, 0x01000193);
  }
  return seed || 1;
}

export function requestedTeamIndices(model, request, lineupType = 1) {
  const wireTeams = (request?.loc ?? [])
    .filter(team => (team?.loc ?? []).length > 0)
    .map((team, index) => {
      const requestedIndex = Number(team.team_id ?? (index + 1));
      return Number.isSafeInteger(requestedIndex) && requestedIndex > 0 ? requestedIndex : (index + 1);
    });
  if (wireTeams.length) return [...new Set(wireTeams)].sort((a, b) => a - b);
  const preferred = Number.isSafeInteger(Number(lineupType)) && Number(lineupType) > 0 ? Number(lineupType) : 1;
  const mainTeams = model.playLineups.find(value => Number(value.type) === 1)?.team_list ?? [];
  const preferredTeams = preferred === 1
    ? mainTeams
    : (model.playLineups.find(value => Number(value.type) === preferred)?.team_list ?? []);
  const savedTeams = (preferredTeams.length ? preferredTeams : mainTeams)
    .filter(team => (team?.fighter_list ?? []).length > 0);
  if (!savedTeams.length) return [];
  return [...new Set(savedTeams.map((team, index) => {
    const idx = Number(team.team_id ?? (index + 1));
    return Number.isSafeInteger(idx) && idx > 0 ? idx : (index + 1);
  }))].sort((a, b) => a - b);
}

function requestedMembers(model, request, lineupType = 1, requestedTeamIndex = null) {
  const nonEmptyWireTeams = (request.loc ?? []).filter(team => (team.loc ?? []).length > 0);
  const wireTeam = requestedTeamIndex
    ? (nonEmptyWireTeams.find(team => Number(team.team_id ?? 1) === Number(requestedTeamIndex))
      ?? nonEmptyWireTeams[Number(requestedTeamIndex) - 1]
      ?? null)
    : nonEmptyWireTeams[0];
  const preferred = Number.isSafeInteger(Number(lineupType)) && Number(lineupType) > 0 ? Number(lineupType) : 1;
  const mainTeams = model.playLineups.find(value => Number(value.type) === 1)?.team_list ?? [];
  const preferredTeams = preferred === 1
    ? mainTeams
    : (model.playLineups.find(value => Number(value.type) === preferred)?.team_list ?? []);
  const savedTeams = preferredTeams.length ? preferredTeams : mainTeams;
  if (wireTeam) {
    const requestedIndex = Number(wireTeam.team_id ?? requestedTeamIndex ?? 1);
    const teamIndex = Number.isSafeInteger(requestedIndex) && requestedIndex > 0 ? requestedIndex : 1;
    const mainSaved = mainTeams.find(team => Number(team.team_id ?? 1) === teamIndex);
    const saved = savedTeams.find(team => Number(team.team_id ?? 1) === teamIndex) ?? mainSaved;
    const fetters = new Map();
    for (const entry of mainSaved?.fighter_list ?? []) {
      const tid = Number(entry.fetter_tid ?? 0);
      if (tid > 0) fetters.set(String(entry.hero_id), tid);
    }
    for (const entry of saved?.fighter_list ?? []) {
      const tid = Number(entry.fetter_tid ?? 0);
      if (tid > 0) fetters.set(String(entry.hero_id), tid);
    }
    return {
      teamIndex,
      team: saved,
      members: wireTeam.loc.map(entry => ({ heroId: String(entry.hero_id), loc: Number(entry.loc), fetterTid: fetters.get(String(entry.hero_id)) ?? 0 }))
    };
  }
  const lineup = requestedTeamIndex
    ? (savedTeams.find(team => Number(team.team_id ?? 1) === Number(requestedTeamIndex)) ?? savedTeams[Number(requestedTeamIndex) - 1])
    : savedTeams[0];
  if (!lineup) throw new GameError(5, 'Journey lineup is missing');
  const teamIndex = Number.isSafeInteger(Number(lineup.team_id)) && Number(lineup.team_id) > 0
    ? Number(lineup.team_id)
    : (Number.isSafeInteger(Number(requestedTeamIndex)) && Number(requestedTeamIndex) > 0 ? Number(requestedTeamIndex) : 1);
  const mainLineup = mainTeams.find(team => Number(team.team_id ?? 1) === teamIndex) ?? mainTeams[0];
  const mainFetters = new Map((mainLineup?.fighter_list ?? []).map(entry => [String(entry.hero_id), Number(entry.fetter_tid ?? 0)]));
  return {
    teamIndex,
    team: lineup,
    members: (lineup.fighter_list ?? []).map(entry => ({
      heroId: String(entry.hero_id),
      loc: Number(entry.loc),
      fetterTid: Number(entry.fetter_tid ?? 0) || mainFetters.get(String(entry.hero_id)) || 0
    }))
  };
}

// The battle engine resolves one physical damage channel. Physical and magic
// defense are both assembled from configuration; their mean is the documented
// compatibility collapse until the engine splits damage types (CORE-BATTLE).
function defenseChannel(stats) {
  return Math.max(0, Math.round((Number(stats.physicalDefense ?? 0) + Number(stats.magicDefense ?? 0)) / 2));
}

// Legacy encounter providers without Fight/Team data still use this explicit
// compatibility baseline. Ordinary journey never calls this path.
export function lineupReferenceStats(attackers) {
  const count = Math.max(1, attackers.length);
  const average = key => Math.max(0, Math.round(
    attackers.reduce((sum, unit) => sum + Number(unit[key] ?? 0), 0) / count
  ));
  return {
    maxHp: Math.max(1, average('max_hp')),
    attack: Math.max(1, average('attack')),
    defense: average('defense'),
    speed: Math.max(1, average('speed'))
  };
}

function initialFightAttributes(initialEnergy, { tianji = false, initialTianji = 0 } = {}) {
  const attrs = [
    { type: FIGHT_ATTR.ANGER, value: initialEnergy },
    { type: FIGHT_ATTR.MAX_ANGER, value: FIGHT_ENERGY_MAX }
  ];
  if (tianji) attrs.push({ type: FIGHT_ATTR.SOUL, value: initialTianji });
  return attrs;
}

// FightCaptainRoleInfoNode loads FighterMgr:GetCaptain(LOC_ASSAULT) and indexes
// captainFighter without a nil guard. A captain fighter is a VirtualFighter used
// by the artifact HUD; it is not one of the player's HeroFighter rows.
export function captainFighter(members, { team = 1, teamIndex = 1, skills = [], attributes = [], attributeTables } = {}) {
  const leader = members[0];
  const initial = captainFightAttrs(attributes, attributeTables);
  const equipped = skills.some(Boolean);
  const averageAttack = Math.floor(members.reduce((sum, unit) => sum + Number(unit.attack ?? 0), 0) / members.length);
  const baseAttack = averageAttack + (initial.find(row => row.type === 2)?.value ?? 0);
  const attackRate = (initial.find(row => row.type === 3)?.value ?? 0) / ATTR_SCALE;
  const attack = Math.max(0, Math.floor(baseAttack * (1 + attackRate)));
  const initAttrs = equipped
    ? [...initial.filter(row => row.type !== 2),
      { type: 2, value: baseAttack }, { type: 1, value: attack }, ...initialArtifactAttributes(skills)]
    : initial;
  return {
    id: team * 100,
    tid: 0,
    role_type: FIGHTER_ROLE_CAPTAIN,
    uid: '0',
    role: 0,
    team,
    team_index: teamIndex,
    loc: 0,
    star: 0,
    level: Math.max(...members.map(unit => unit.level)),
    quality: 1,
    hp: 1,
    max_hp: 1,
    enable: true,
    final_hp: 1,
    style: Number(leader.style),
    ability_list: equipped ? skills.map(row => row?.tid ?? 0) : [],
    artifactSkills: skills,
    init_attr: initAttrs,
    water_gun: 0,
    profession: 0,
    attack: equipped ? attack : 0,
    defense: 0,
    speed: 0,
    initialEnergy: 0,
    abilityId: 0
  };
}

function configuredNpcTeam(config, side, attributeTables) {
  const resolved = resolveFightTeam({
    fight: config.fight, side, teams: config.fightTables.Team,
    fighters: config.fightTables.Fighter, npcAttrs: attributeTables.NpcAttr,
    ratios: attributeTables.NpcAttrRatio, npcTable: config.tables.heroes.Npc,
    attributeTables
  });
  if (!resolved.resolved) throw new GameError(5, 'Mission team configuration missing: ' + resolved.reason);
  // Multi-wave inheritance needs its own report sequence. Refuse unless the
  // caller explicitly selects a 1-based team slice for a multi-team report.
  const explicitTeamIndex = side === 'def'
    ? Number(config.defTeamIndex ?? 0)
    : Number(config.atkTeamIndex ?? 0);
  const useExplicitTeam = Number.isSafeInteger(explicitTeamIndex) && explicitTeamIndex > 0;
  if (!useExplicitTeam && resolved.teams.length !== 1) throw new GameError(5, 'Mission multi-team battle is not implemented');
  const selectedTeamIndex = useExplicitTeam ? explicitTeamIndex : 1;
  const resolvedTeam = resolved.teams[selectedTeamIndex - 1];
  if (!resolvedTeam) throw new GameError(5, 'Mission team configuration missing: team-index-out-of-range');
  const team = side === 'atk' ? 1 : 2;
  return resolvedTeam.entries.map((entry, index) => {
    const cfg = unitConfig(config.tables, entry.npcTid, FIGHTER_ROLE_NPC);
    if (!cfg.npc) throw new GameError(5, 'Mission NPC configuration missing');
    const values = config.npcTeamValues?.[selectedTeamIndex - 1] ?? entry.values;
    const maxHp = Math.max(1, Number(values.get(ACTOR_ATTR.HP) ?? 1));
    const attack = Math.max(1, Number(values.get(ACTOR_ATTR.ATTACK) ?? 1));
    const defense = defenseChannel({ physicalDefense: values.get(ACTOR_ATTR.PHYSICAL_DEFENSE), magicDefense: values.get(ACTOR_ATTR.MAGIC_DEFENSE) });
    // Npc_Ability already contains concrete skill ids, including special
    // endings such as 3900400149. Applying a player's star/quality level row
    // would replace those with nonexistent ids and remove NPC-only rules.
    const abilities = [...cfg.abilities, ...(entry.fighter?.add_ab ?? [])].map(Number);
    if (!abilities.length) throw new GameError(5, 'Mission NPC ability configuration missing');
    return {
      id: (team === 1 ? 101 : 201) + index,
      tid: entry.fighterTid, role: entry.npcTid, role_type: FIGHTER_ROLE_NPC, uid: '0',
      team, team_index: selectedTeamIndex, camp: Number(cfg.hero.camp ?? 0), loc: entry.loc,
      star: Number(cfg.hero.star ?? 0), level: entry.level, quality: Number(cfg.hero.quality ?? 1),
      hp: maxHp, max_hp: maxHp, enable: true, final_hp: maxHp,
      style: Number(cfg.hero.style), profession: Number(cfg.hero.profession ?? 0),
      ability_list: abilities, init_attr: initialFightAttributes(cfg.initialEnergy), water_gun: 0,
      attack, defense, speed: compatibilitySpeed(cfg.hero), initialEnergy: cfg.initialEnergy,
      ...combatCriticalStats({ critRate: values.get(ACTOR_ATTR.CRIT), critHarm: values.get(ACTOR_ATTR.CRIT_HARM) }),
      ...buildNpcSkillLoadout(abilities),
      power: config.npcTeamValues ? powerFromStats({
        hp: maxHp, attack, physicalDefense: defense, magicDefense: defense
      }, attributeTables) : entry.calculatedPower
    };
  });
}

function guideDemoBattleConfig(fightTid, fightTables = readJourneyFightTables(), guideTables = readGuideTables()) {
  const id = Number(fightTid);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const fight = fightTables.Fight.get(id);
  if (!fight) return null;
  // GuideDemoFightStep and GuideIblisTimelineStep are the recovered callers
  // that start a Fight row without a mode payload. Require both sides to be
  // fixed configured teams and an exact Step.ref_int_param match before
  // accepting the request.
  const referenced = [...guideTables.Step.values()].some(step =>
    ['GuideDemoFightStep', 'GuideIblisTimelineStep'].includes(step?.step_module?.reference)
      && Number(step.ref_int_param) === id);
  if (!referenced || !Array.isArray(fight.atk_team) || !fight.atk_team.length
    || !Array.isArray(fight.def_team) || !fight.def_team.length) return null;
  return { fight, fightTables };
}

// Exported so other fight entry points (elite missions) can reuse the same
// fighter assembly and action-stream generation. 'encounter' replaces the
// journey section lookup with an authoritative fight config:
// { mission: { fight }, enemies: [npc tids], tables: hero tables }.
export function reportBattle(codec, model, mission, request, attributeTables, encounter = null, heroSkillMultipliers, at = Date.now()) {
  const config = encounter ?? missionBattleConfig(mission.missionId);
  if (!config) throw new GameError(5, 'Mission enemy configuration missing');
  // Fight.atk_team is also consumed by client previews. Its presence alone
  // does not establish that the server replaces the owned lineup: Fight102's
  // preview even references a missing Fighter row (9110202). Keep the actual
  // requested/persisted heroes until a captured tutorial report proves the
  // fixed-ally contract; do not invent an NPC attack team from preview data.
  const selected = requestedMembers(model, request, config.lineupType ?? (encounter ? (config.fight?.lineup ?? 1) : 1), config.atkTeamIndex ?? null);
  const defTeamIndex = Number.isSafeInteger(Number(config.defTeamIndex)) && Number(config.defTeamIndex) > 0
    ? Number(config.defTeamIndex)
    : 1;
  if (!selected.members.length || selected.members.length > 6) throw new GameError(5, 'Journey lineup size is invalid');
  if (selected.members.some(entry => !Number.isSafeInteger(entry.loc) || entry.loc < 1 || entry.loc > 7)) {
    throw new GameError(5, 'Journey lineup location is invalid');
  }
  const seenLocations = new Set();
  const seenHeroes = new Set();
  const ownedHeroes = ownedHeroesForFetters(model.heroInfo.hero_list);
  const globalAttrs = collectTacticsBaseValues({ model, codec, tables: readTacticsTables() });
  const artifacts = config.disableArtifact
    ? { heroAttrs: new Map(), captainAttrs: new Map(), owned: new Map() }
    : collectArtifactAttributes({ model, codec });
  const leaderEquips = collectLeaderEquipAttributes({ model, codec });
  const equipped = resolveEquipped(model, codec);
  const attackers = selected.members.map((entry, index) => {
    if (seenLocations.has(entry.loc)) throw new GameError(5, 'Journey lineup location is duplicated');
    if (seenHeroes.has(entry.heroId)) throw new GameError(5, 'Journey lineup hero is duplicated');
    seenLocations.add(entry.loc);
    seenHeroes.add(entry.heroId);
    const hero = model.heroInfo.hero_list.find(value => String(value.uid) === entry.heroId);
    if (!hero) throw new GameError(5, 'Journey lineup hero is missing');
    if (isRetiredHero(hero.tid)) throw new GameError(5, 'Retired hero in lineup');
    const role = Number(hero.tid), cfg = unitConfig(config.tables, role, 1);
    const assembled = assembleHeroAttributes({
      hero, heroTables: config.tables.heroes, attributeTables, globalAttrs, ownedHeroes,
      artifactHeroAttrs: artifacts.heroAttrs,
      leaderEquipHeroAttrs: leaderEquips.heroAttrs, equipment: equipped.get(hero)
    });
    const level = assembled.level, quality = assembled.quality, maxHp = assembled.stats.hp;
    const combat = {
      profession: assembled.profession,
      attack: assembled.stats.attack,
      defense: defenseChannel(assembled.stats),
      speed: assembled.stats.speed,
      initialEnergy: cfg.initialEnergy
    };
    const skillLoadout = buildHeroSkillLoadout({ hero, heroTables: config.tables.heroes, equipment: assembled.equipment });
    const abilities = skillLoadout.abilityIds;
    const actionIds = selectFightActionIds(abilities);
    return {
      id: 101 + index, tid: role, role_type: FIGHTER_ROLE_HERO, uid: String(hero.uid), role,
      team: 1, team_index: selected.teamIndex, camp: assembled.camp, loc: entry.loc,
      star: assembled.star, level, quality, baseQuality: Number(cfg.hero.quality ?? quality), hp: maxHp, max_hp: maxHp,
      is_mutant: skillLoadout.isMutant,
      hero_diff: String(hero.diff ?? 0),
      enable: true, final_hp: maxHp, style: Number(cfg.hero.style ?? role),
      ability_list: abilities,
      init_attr: [...initialFightAttributes(combat.initialEnergy, { tianji: actionIds.tianjiAbilityId !== null }), ...assembled.combatAttrs],
      water_gun: 0,
      profession: combat.profession, attack: combat.attack, defense: combat.defense,
      ...combatCriticalStats(assembled.stats),
      speed: combat.speed, initialEnergy: combat.initialEnergy,
      ...actionIds,
      skills: skillLoadout.skills, hero, assistHero: ownedHeroes.get(entry.fetterTid), baseModifiers: assembled.baseModifiers,
      power: assembled.power, equipment: assembled.equipment
    };
  });
  const attackerLevel = Math.max(...attackers.map(unit => unit.level));
  const reference = config.fight ? null : lineupReferenceStats(attackers);
  const rawDefenders = config.fight ? configuredNpcTeam(config, 'def', attributeTables) : config.enemies.map((role, index) => {
    const cfg = unitConfig(config.tables, role, 2);
    const level = Math.max(1, attackerLevel), quality = Number(cfg.hero.quality ?? 1);
    const fallback = {
      hp: Math.max(1, Math.round(reference.maxHp * 0.88)),
      attack: Math.max(1, Math.round(reference.attack * 0.88)),
      physicalDefense: Math.max(0, Math.round(reference.defense * 0.88)),
      magicDefense: Math.max(0, Math.round(reference.defense * 0.88)),
      critRate: 0,
      critHarm: 0,
      speed: reference.speed
    };
    const stats = applyNpcScaling(fallback, npcAttributeScale(attributeTables, role, { elite: Boolean(cfg.hero.is_elite || cfg.npc?.is_elite) }));
    const combat = {
      profession: Number(cfg.hero.profession ?? 0),
      attack: stats.attack,
      defense: defenseChannel(stats),
      speed: stats.speed,
      initialEnergy: cfg.initialEnergy
    };
    const maxHpFinal = stats.hp;
    const abilities = cfg.abilities.slice(0, 8).map(Number);
    return {
      id: 201 + index, tid: role, role_type: cfg.npc ? FIGHTER_ROLE_NPC : FIGHTER_ROLE_HERO, uid: '0', role,
      team: 2, team_index: 1, camp: Number(cfg.hero.camp ?? 0), loc: index + 1,
      star: Number(cfg.hero.star ?? 0), level, quality, hp: maxHpFinal, max_hp: maxHpFinal,
      enable: true, final_hp: 0, style: Number(cfg.hero.style ?? role),
      ability_list: abilities, init_attr: initialFightAttributes(combat.initialEnergy), water_gun: 0,
      profession: combat.profession, attack: combat.attack, defense: combat.defense,
      ...combatCriticalStats(stats),
      speed: combat.speed, initialEnergy: combat.initialEnergy,
      ...(cfg.npc ? buildNpcSkillLoadout(abilities) : { ...selectFightActionIds(abilities), skills: [] })
    };
  });
  if (!config.fight && Number.isFinite(config.targetPower) && config.targetPower > 0 && rawDefenders.length > 0) {
    const baseTotalPower = rawDefenders.reduce((sum, unit) => sum + powerFromStats({
      hp: unit.max_hp,
      attack: unit.attack,
      physicalDefense: unit.defense,
      magicDefense: unit.defense
    }, attributeTables), 0);
    if (baseTotalPower > 0) {
      const ratio = config.targetPower / baseTotalPower;
      for (const unit of rawDefenders) {
        unit.max_hp = Math.max(1, Math.round(unit.max_hp * ratio));
        unit.hp = unit.max_hp;
        unit.attack = Math.max(1, Math.round(unit.attack * ratio));
        unit.defense = Math.max(0, Math.round(unit.defense * ratio));
      }
    }
  }
  if (Number.isFinite(config.defenderTotalHp) && config.defenderTotalHp > 0 && rawDefenders.length > 0) {
    const targetTotal = Math.max(rawDefenders.length, Math.floor(config.defenderTotalHp));
    const baseSum = rawDefenders.reduce((sum, unit) => sum + Math.max(1, Number(unit.max_hp ?? 1)), 0);
    let allocated = 0;
    for (let i = 0; i < rawDefenders.length; i += 1) {
      const unit = rawDefenders[i];
      const share = i === rawDefenders.length - 1
        ? Math.max(1, targetTotal - allocated)
        : Math.max(1, Math.floor((Math.max(1, Number(unit.max_hp ?? 1)) / baseSum) * targetTotal));
      unit.max_hp = share;
      unit.hp = share;
      unit.final_hp = share;
      allocated += share;
    }
  }
  const defenders = rawDefenders;
  const fightTid = Number(config.mission.fight ?? 0);
  const seed = battleSeed(config.seedKey ?? mission.missionId, fightTid, model.state.roleId);
  applyLineupFetters(attackers, attributeTables);
  applyLineupFetters(defenders, attributeTables);
  const combatUnit = unit => ({
    id: unit.id,
    role: unit.role,
    profession: unit.profession,
    camp: unit.camp,
    baseQuality: Number(unit.baseQuality ?? unit.quality ?? 0),
    lineupFetterActive: unit.lineupFetterActive,
    assistFetter: unit.assistFetter,
    loc: unit.loc,
    abilityId: unit.abilityId,
    activeAbilityId: unit.activeAbilityId,
    tianjiAbilityId: unit.tianjiAbilityId,
    maxHp: unit.max_hp,
    attack: unit.attack,
    defense: unit.defense,
    speed: unit.speed,
    critChance: unit.critChance,
    critMultiplier: unit.critMultiplier,
    initialEnergy: unit.initialEnergy,
    baseModifiers: unit.baseModifiers,
    equipment: unit.equipment,
    skills: unit.skills
  });
  const skills = config.disableArtifact ? [] : equippedArtifactAbilities(selected.team, artifacts.owned).slice(0, artifactWearLimit(model, at));
  const mergedCaptainAttrs = new Map(artifacts.captainAttrs);
  for (const [key, value] of leaderEquips.captainAttrs) {
    mergedCaptainAttrs.set(key, (mergedCaptainAttrs.get(key) ?? 0) + value);
  }
  const captain = captainFighter(attackers, { teamIndex: selected.teamIndex, skills, attributes: mergedCaptainAttrs, attributeTables });
  const simulation = simulateBattle({
    attackers: attackers.map(combatUnit), defenders: defenders.map(combatUnit), captains: [captain], seed, heroSkillMultipliers
  });
  const finalHp = new Map([...simulation.attackers, ...simulation.defenders].map(unit => [unit.id, unit.hp]));
  for (const unit of attackers) unit.final_hp = finalHp.get(unit.id) ?? unit.final_hp;
  for (const unit of defenders) unit.final_hp = finalHp.get(unit.id) ?? 0;
  const fighters = [captain, ...attackers, ...defenders];
  applyEquipmentOpening(fighters, simulation);
  const brief = (team, members) => ({ team_list: [{
    team_index: team,
    fighter_list: members.map(unit => ({ tid: unit.role, is_mutant: Boolean(unit.is_mutant) }))
  }] });
  return {
    simulation,
    // pb_fight_report_battle team indices are 1-based; FightForm:RefreshTeamIndex
    // selects team_index - 1 and FightScene:SetSceneShowContent indexes
    // scene.location_and_camera with def_team_index directly.
    atk_team_index: selected.teamIndex,
    def_team_index: defTeamIndex,
    fighter_list: fighters,
    action_list: actionList(codec, simulation),
    over_reason: simulation.result,
    over_round: simulation.overRound,
    result: simulation.result,
    is_add_battle: false,
    // Both teams report power from the same assembled combat attributes.
    atk_power: String(attackers.reduce((sum, unit) => sum + unit.power, 0)),
    def_power: String(defenders.reduce((sum, unit) => sum + (unit.power ?? powerFromStats({
      hp: unit.max_hp, attack: unit.attack,
      physicalDefense: unit.defense, magicDefense: unit.defense
    }, attributeTables)), 0)),
    atk_brief_lineup: brief(selected.teamIndex, attackers),
    def_brief_lineup: brief(defTeamIndex, defenders)
  };
}

// Single-team modes whose LineupTable.Type row sets same_with_pre=true (e.g.
// ordinary journey 76 including 10-10's 1v2 boss fight, elite 77, tower 2)
// share preset lineup type 1 where player artifacts are equipped; independent
// multi-team modes (e.g. journey 92/93/143, elite 94/95/144, tower 28/29/145/146)
// keep their own playLineups type and per-team artifact/fetter slots.
export function effectiveFightLineupType(fight, lineupTables = readLineupTables()) {
  const raw = Number(fight?.lineup ?? 1);
  if (!Number.isSafeInteger(raw) || raw <= 0 || raw === 1) return 1;
  const row = lineupTables?.Type?.get?.(raw);
  if (row?.same_with_pre === true && Number(row?.team_count ?? 1) === 1) return 1;
  return raw;
}

export function simulateMultiTeamEncounter({
  codec,
  model,
  mission,
  request,
  attributeTables,
  encounter,
  heroSkillMultipliers,
  at = Date.now(),
  lineupTables = readLineupTables()
}) {
  const defTeams = Array.isArray(encounter?.fight?.def_team) ? encounter.fight.def_team : [];
  if (defTeams.length <= 1) {
    const battle = reportBattle(codec, model, mission, request, attributeTables, encounter, heroSkillMultipliers, at);
    const { simulation, ...battleReport } = battle;
    return {
      battleList: [battleReport],
      finalResult: simulation.result,
      teamCount: 101,
      rounds: simulation.overRound,
      actionCount: battleReport.action_list.length,
      attackerCount: battleReport.atk_brief_lineup.team_list[0].fighter_list.length,
      defenderCount: battleReport.def_brief_lineup.team_list[0].fighter_list.length,
      pendingRevives: simulation.pendingRevives ?? [],
      lastSimulation: simulation
    };
  }

  const rawFightLineup = Number(encounter?.fight?.lineup ?? 1);
  const lineupRow = lineupTables?.Type?.get?.(rawFightLineup);
  const lineupType = encounter?.lineupType ?? effectiveFightLineupType(encounter?.fight, lineupTables);
  const requiredTeams = Math.max(1, Number(encounter.minimumTeams ?? lineupRow?.fight_team_count ?? lineupRow?.team_count ?? 1));
  const atkTeamIds = requestedTeamIndices(model, request, lineupType);
  if (!atkTeamIds.length) throw new GameError(5, 'Journey lineup is missing');
  if (requiredTeams > 1 && atkTeamIds.length < requiredTeams) {
    throw new GameError(5, `Multi-team battle requires ${requiredTeams} attacker teams (received ${atkTeamIds.length})`);
  }
  if (atkTeamIds.length > 1) {
    const seenCrossTeamHeroes = new Set();
    for (const teamIndex of atkTeamIds) {
      const selection = requestedMembers(model, request, lineupType, teamIndex);
      for (const member of selection.members) {
        if (seenCrossTeamHeroes.has(member.heroId)) {
          throw new GameError(5, 'Journey multi-team lineup hero is duplicated across teams');
        }
        seenCrossTeamHeroes.add(member.heroId);
      }
    }
  }

  const atkCount = atkTeamIds.length;
  const defCount = defTeams.length;
  const baseSeedKey = encounter?.seedKey ?? mission.missionId;
  const battleList = [];
  let rounds = 0;
  let actionCount = 0;
  let finalResult = RESULT_LOSS;
  let lastSimulation = null;
  const pendingRevives = [];

  if (atkCount === defCount) {
    finalResult = RESULT_WIN;
    for (let i = 0; i < defCount; i += 1) {
      const atkTeamIndex = atkTeamIds[i];
      const defTeamIndex = i + 1;
      const battle = reportBattle(codec, model, mission, request, attributeTables, {
        ...encounter,
        lineupType,
        atkTeamIndex,
        defTeamIndex,
        seedKey: `${baseSeedKey}:${atkTeamIndex}:${defTeamIndex}`
      }, heroSkillMultipliers, at);
      const { simulation, ...battleReport } = battle;
      battleList.push(battleReport);
      rounds += simulation.overRound;
      actionCount += battleReport.action_list.length;
      if (Array.isArray(simulation.pendingRevives) && simulation.pendingRevives.length) {
        pendingRevives.push(...simulation.pendingRevives);
      }
      lastSimulation = simulation;
      if (simulation.result !== RESULT_WIN) {
        finalResult = simulation.result;
        break;
      }
    }
  } else {
    let ai = 0, di = 0;
    while (ai < atkCount && di < defCount) {
      const atkTeamIndex = atkTeamIds[ai];
      const defTeamIndex = di + 1;
      const battle = reportBattle(codec, model, mission, request, attributeTables, {
        ...encounter,
        lineupType,
        atkTeamIndex,
        defTeamIndex,
        seedKey: `${baseSeedKey}:${atkTeamIndex}:${defTeamIndex}`
      }, heroSkillMultipliers, at);
      const { simulation, ...battleReport } = battle;
      battleList.push(battleReport);
      rounds += simulation.overRound;
      actionCount += battleReport.action_list.length;
      if (Array.isArray(simulation.pendingRevives) && simulation.pendingRevives.length) {
        pendingRevives.push(...simulation.pendingRevives);
      }
      lastSimulation = simulation;
      if (simulation.result === RESULT_WIN) di += 1;
      else ai += 1;
    }
    finalResult = di === defCount
      ? RESULT_WIN
      : (lastSimulation?.result && lastSimulation.result !== RESULT_WIN ? lastSimulation.result : RESULT_LOSS);
  }

  return {
    battleList,
    finalResult,
    teamCount: atkCount * 100 + defCount,
    rounds,
    actionCount,
    attackerCount: battleList[0]?.atk_brief_lineup?.team_list?.[0]?.fighter_list?.length ?? 0,
    defenderCount: battleList[0]?.def_brief_lineup?.team_list?.[0]?.fighter_list?.length ?? 0,
    pendingRevives,
    lastSimulation
  };
}

export function reportGuideDemoBattle(codec, model, fightTid, attributeTables, fightTables = readJourneyFightTables(), guideTables = readGuideTables()) {
  const config = guideDemoBattleConfig(fightTid, fightTables, guideTables);
  if (!config) throw new GameError(5, 'Guide demo fight configuration missing');
  const tables = { heroes: readHeroTables() };
  const attackers = configuredNpcTeam({ ...config, tables }, 'atk', attributeTables);
  const defenders = configuredNpcTeam({ ...config, tables }, 'def', attributeTables);
  const seed = battleSeed(0, fightTid, model.state.roleId);
  applyLineupFetters(attackers, attributeTables);
  applyLineupFetters(defenders, attributeTables);
  const combatUnit = unit => ({
    id: unit.id, role: unit.role, profession: unit.profession, camp: unit.camp, loc: unit.loc,
    abilityId: unit.abilityId, activeAbilityId: unit.activeAbilityId, tianjiAbilityId: unit.tianjiAbilityId,
    maxHp: unit.max_hp,
    attack: unit.attack, defense: unit.defense, speed: unit.speed,
    critChance: unit.critChance, critMultiplier: unit.critMultiplier,
    initialEnergy: unit.initialEnergy, baseModifiers: unit.baseModifiers, skills: unit.skills
  });
  const simulation = simulateBattle({ attackers: attackers.map(combatUnit), defenders: defenders.map(combatUnit), seed });
  const finalHp = new Map([...simulation.attackers, ...simulation.defenders].map(unit => [unit.id, unit.hp]));
  for (const unit of attackers) unit.final_hp = finalHp.get(unit.id) ?? unit.final_hp;
  for (const unit of defenders) unit.final_hp = finalHp.get(unit.id) ?? 0;
  const fighters = [captainFighter(attackers), ...attackers, ...defenders];
  const brief = (team, members) => ({ team_list: [{
    team_index: team,
    fighter_list: members.map(unit => ({ tid: unit.role, is_mutant: false }))
  }] });
  return {
    simulation,
    atk_team_index: 1,
    def_team_index: 1,
    fighter_list: fighters,
    action_list: actionList(codec, simulation),
    over_reason: simulation.result,
    over_round: simulation.overRound,
    result: simulation.result,
    is_add_battle: false,
    atk_power: String(attackers.reduce((sum, unit) => sum + unit.power, 0)),
    def_power: String(defenders.reduce((sum, unit) => sum + (unit.power ?? powerFromStats({
      hp: unit.max_hp, attack: unit.attack,
      physicalDefense: unit.defense, magicDefense: unit.defense
    }, attributeTables)), 0)),
    atk_brief_lineup: brief(1, attackers),
    def_brief_lineup: brief(1, defenders)
  };
}

function configuredAwards(section) {
  const ids = Array.isArray(section?.award) ? section.award : [];
  const counts = Array.isArray(section?.award_n) ? section.award_n : [];
  if (ids.length !== counts.length) throw new GameError(5, 'Mission reward configuration is invalid');
  return ids.map((id, index) => [Number(id), Number(counts[index])]);
}

function grantMissionExperience(model, gameTables) {
  const level = Number(model.role.level ?? 1);
  const exp = Number(model.role.exp ?? 0);
  if (!Number.isSafeInteger(level) || level < 1 || !Number.isSafeInteger(exp) || exp < 0) throw new GameError(5, 'Role experience is invalid');
  const levelConfig = gameTables.RoleLevel.get(level);
  const amount = Number(levelConfig?.mission_award_num);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new GameError(5, 'Role mission experience configuration is missing');
  const result = addRoleExp(model.role, amount, {
    tables: gameTables,
    source: 'mission_settlement',
    onLevelUp: levelEvent => emitRoleLevelUp(model, levelEvent)
  });
  return {
    tid: '1140000',
    new_num: String(result.exp),
    diff_num: String(amount),
    extra: encodeEtfIntegerTuple([result.level, result.exp]).toString('base64')
  };
}

function firstClearReward(model, db, section, gameTables, now) {
  const awards = configuredAwards(section);
  if (!awards.length) return { changes: [], is_overflow: false };
  if (awards.some(([id, count]) => !Number.isSafeInteger(id) || !Number.isSafeInteger(count) || count < 0)) throw new GameError(5, 'Mission reward configuration is invalid');
  const claimKey = String(section.tid);
  if (db.prepare('SELECT 1 FROM reward_claims WHERE role_id=? AND claim_type=? AND claim_key=?').get(model.state.roleId, 'mission_first_clear', claimKey)) return { changes: [], is_overflow: false };
  db.prepare('INSERT INTO reward_claims VALUES (?,?,?,?)').run(model.state.roleId, 'mission_first_clear', claimKey, new Date(now()).toISOString());
  const res = grantResources(model, awards.filter(([, count]) => count > 0), gameTables);
  return { changes: res.changes, is_overflow: false };
}

function configuredBoxAwards(box) {
  const awards = Array.isArray(box?.award) ? box.award : [];
  const result = awards.map(pair => {
    if (!Array.isArray(pair) || pair.length !== 2) throw new GameError(5, 'Mission box reward configuration is invalid');
    const tid = Number(pair[0]), count = Number(pair[1]);
    if (!Number.isSafeInteger(tid) || !Number.isSafeInteger(count) || count <= 0) throw new GameError(5, 'Mission box reward configuration is invalid');
    return [tid, count];
  });
  if (!result.length) throw new GameError(5, 'Mission box has no configured rewards');
  return result;
}

function configuredSweepAwards(sweep) {
  if (Number(sweep?.rand_award ?? 0) !== 0) throw new GameError(5, 'Random mission sweep rewards are not implemented');
  const awards = Array.isArray(sweep?.award) ? sweep.award : [];
  const result = awards.map(pair => {
    if (!Array.isArray(pair) || pair.length !== 2) throw new GameError(5, 'Mission sweep reward configuration is invalid');
    const tid = Number(pair[0]), count = Number(pair[1]);
    if (!Number.isSafeInteger(tid) || !Number.isSafeInteger(count) || count <= 0) throw new GameError(5, 'Mission sweep reward configuration is invalid');
    return [tid, count];
  });
  if (!result.length) throw new GameError(5, 'Mission sweep has no configured rewards');
  return result;
}

function combinedChanges(...groups) {
  const changes = new Map();
  for (const change of groups.flat()) {
    const tid = String(change.tid);
    const current = changes.get(tid);
    if (current) {
      current.new_num = String(change.new_num);
      current.diff_num = (BigInt(current.diff_num) + BigInt(change.diff_num)).toString();
      if (change.new_bin !== undefined) current.new_bin = change.new_bin;
      if (change.extra !== undefined) current.extra = change.extra;
    } else {
      changes.set(tid, { ...change, tid, new_num: String(change.new_num), diff_num: String(change.diff_num) });
    }
  }
  return [...changes.values()];
}

export const MISSION_FIGHT_COMMAND_TYPES = Object.freeze([201, 202, 203, 204, 207, 213, 503, 506]);

export function ensureMissionBossPassBits({ store, codec }) {
  return store.transaction((model, db) => {
    const modules = new Map(model.state.modules.value);
    const mod = modules.get(MISSION_MODULE);
    if (!mod || !Array.isArray(mod.value) || !mod.value.length) return false;
    let current;
    try { current = codec.unpack('pb_mission', rawBinary(mod.value[0])); } catch { return false; }
    let bossBits = readRawBitBlock(current.boss_bin ?? '');
    let passBits = readRawBitBlock(current.boss_pass_bin ?? '');
    let changed = false;
    const clearedTids = new Set();
    try {
      const rows = db.prepare('SELECT claim_key FROM reward_claims WHERE role_id=? AND claim_type=?')
        .all(model.state.roleId, BOSS_CLEAR_CLAIM_TYPE);
      for (const row of rows) {
        const tid = Number(row.claim_key);
        if (Number.isSafeInteger(tid) && tid > 0) clearedTids.add(tid);
      }
    } catch {}
    for (let bit = 1; bit < bossBits.length * 8; bit++) {
      if (hasBit(bossBits, bit)) clearedTids.add(bit);
    }
    for (const tid of clearedTids) {
      if (!hasBit(bossBits, tid)) {
        bossBits = setBit(bossBits, tid);
        changed = true;
      }
      if (!hasBit(passBits, tid)) {
        passBits = setBit(passBits, tid);
        changed = true;
      }
    }
    if (changed) {
      current.boss_bin = rawBitBlock(bossBits);
      current.boss_pass_bin = rawBitBlock(passBits);
      mod.value[0] = serializedBinary(codec.pack('pb_mission', current));
      modules.set(MISSION_MODULE, mod);
      model.state.modules.value = [...modules];
    }
    return changed;
  });
}

export function createMissionFightService({ store, codec, gameTables = readGameTables(), missionTables = readMissionTables(), attributeTables = readAttributeTables(), fightTables = readJourneyFightTables(), guideTables = readGuideTables(), now = Date.now, logger = () => {}, playbackEnabled = false, eliteBattle = null, peakTowerBattle = null, pitLordBattle = null, soulTrialBattle = null, dreamTrialBattle = null, worldBossBattle = null, swapArenaBattle = null, fameHallBattle = null, onSettlementCommitted = null, combatSnapshot }) {
  const log = event => { try { logger(event); } catch {} };
  let pending = null, lastReport = null, lastSettlement = null, fightIds = 0;
  const subBattles = [
    fameHallBattle, swapArenaBattle, dreamTrialBattle, soulTrialBattle,
    pitLordBattle, peakTowerBattle, worldBossBattle, eliteBattle
  ].filter(Boolean);
  function clearSubBattles(except = null) {
    for (const battle of subBattles) {
      if (battle !== except) battle.exit?.();
    }
  }

  function missionRequest(bytes) {
    if (typeof bytes === 'string') bytes = Buffer.from(bytes, 'base64');
    if (!bytes || !bytes.length) return null;
    let request;
    try { request = codec.unpack('mission_fight_req', bytes); } catch { return null; }
    const chapter = Number(request.chapter_tid ?? 0), section = Number(request.section_idx ?? 0), missionId = Number(request.mission_id ?? 0);
    const bossTid = Number(request.boss_tid ?? 0);
    if (!Number.isSafeInteger(chapter) || !Number.isSafeInteger(section) || !Number.isSafeInteger(missionId) || !Number.isSafeInteger(bossTid)) return null;
    if (chapter < 0 || section < 0 || missionId < 0 || bossTid < 0) return null;
    // Evidence: MissionUIMgr's ordinary section attack encodes
    // EncodePB('mission_fight_req', { mission_id = ..., is_assistant = AutoFightMgr.IsAutoState() })
    // (LuaJIT constants of MissionUIMgr proto 99). Mission boss (恶龙悬赏) encodes
    // EncodePB('mission_fight_req', { boss_tid = tid }) with mission_id = 0.
    if (bossTid > 0 && request.is_assistant) return null;
    if (missionId > 0 && bossTid > 0) return null;
    if (!(missionId > 0) && !(bossTid > 0)) return null;
    return { chapter, section, missionId, bossTid, isAssistant: Boolean(request.is_assistant) };
  }

  function guideDemoRequest(request) {
    const fightTid = Number(request?.fight_tid ?? 0);
    const config = guideDemoBattleConfig(fightTid, fightTables, guideTables);
    const req = request?.req;
    // A protobuf default for an absent bytes field is either an empty Buffer
    // or an empty array. Require absence here: a mode-owned req.payload must
    // continue to its own parser instead of being mistaken for a demo fight.
    if (!config || !(req == null || req.length === 0)) return null;
    return { fightTid, config };
  }

  function currentMission(model) {
    const module = new Map(model.state.modules.value).get(MISSION_MODULE);
    if (!module || !Array.isArray(module.value)) throw new Error('Mission login module missing');
    return { module, value: codec.unpack('pb_mission', rawBinary(module.value[0])) };
  }

  function missionSnapshot(current) {
    return {
      mission_id: String(current.mission_id ?? 0),
      ...(current.box_award ? { box_award: current.box_award } : {}),
      ...(current.pass_count ? { pass_count: current.pass_count } : {}),
      ...(current.boss_bin ? { boss_bin: current.boss_bin } : {}),
      ...(current.boss_pass_bin ? { boss_pass_bin: current.boss_pass_bin } : {})
    };
  }

  function missionValue(current, mission, fightResult, res, bossPassItem = undefined) {
    const isBoss = Number(mission.bossTid ?? 0) > 0;
    return {
      res,
      fight_result: fightResult,
      mission: missionSnapshot(current),
      is_boss: isBoss,
      boss_tid: Number(mission.bossTid ?? 0),
      ...(bossPassItem ? { boss_pass_item: bossPassItem } : {})
    };
  }

  function highestPassedChapter(currentMissionId) {
    const section = missionTables.sections.get(Number(currentMissionId));
    if (!section) return 0;
    const currentChapter = Number(section.belong_chapter);
    const currentIndex = Number(section.index);
    const byChapter = new Map();
    for (const row of missionTables.sections.values()) {
      const chapter = Number(row.belong_chapter);
      const index = Number(row.index);
      if (!Number.isSafeInteger(chapter) || !Number.isSafeInteger(index)) continue;
      const entry = byChapter.get(chapter) ?? { chapter, total: 0, passed: 0 };
      entry.total += 1;
      if (chapter < currentChapter || (chapter === currentChapter && index <= currentIndex)) entry.passed += 1;
      byChapter.set(chapter, entry);
    }
    let highest = 0;
    for (const entry of byChapter.values()) {
      if (entry.total > 0 && entry.passed === entry.total && entry.chapter > highest) {
        highest = entry.chapter;
      }
    }
    return highest;
  }

  function bossRewards(boss) {
    if (!Array.isArray(boss?.award)) return [];
    const out = [];
    for (const pair of boss.award) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const tid = Number(pair[0]), count = Number(pair[1]);
      if (Number.isSafeInteger(tid) && tid > 0 && Number.isSafeInteger(count) && count > 0) {
        out.push([tid, count]);
      }
    }
    return out;
  }

  function commitBossSettlement(targetPending) {
    return store.transaction((model, db) => {
      const { module, value: current } = currentMission(model);
      const bossTid = targetPending.mission.bossTid;
      const boss = missionTables.bosses.get(bossTid);
      if (!boss) throw new GameError(5, 'Mission boss configuration is missing');
      let res = { changes: [], is_overflow: false };
      let bossPassItem;
      const pushes = [];
      if (targetPending.result === RESULT_WIN) {
        const key = String(bossTid);
        const createdAt = new Date(Number(now())).toISOString();
        const firstClear = db.prepare('INSERT OR IGNORE INTO reward_claims VALUES (?,?,?,?)')
          .run(model.state.roleId, BOSS_CLEAR_CLAIM_TYPE, key, createdAt).changes;
        const currentBossBits = readRawBitBlock(current.boss_bin ?? '');
        const currentBossPassBits = readRawBitBlock(current.boss_pass_bin ?? '');
        let missionChanged = false;
        if (!hasBit(currentBossBits, bossTid)) {
          current.boss_bin = rawBitBlock(setBit(currentBossBits, bossTid));
          missionChanged = true;
        }
        if (!hasBit(currentBossPassBits, bossTid)) {
          current.boss_pass_bin = rawBitBlock(setBit(currentBossPassBits, bossTid));
          missionChanged = true;
        }
        if (missionChanged) {
          module.value[0] = serializedBinary(codec.pack('pb_mission', current));
          const modules = new Map(model.state.modules.value);
          modules.set(MISSION_MODULE, module);
          model.state.modules.value = [...modules];
        }
        const alreadyAwarded = db.prepare('SELECT 1 FROM reward_claims WHERE role_id=? AND claim_type=? AND claim_key=?')
          .get(model.state.roleId, BOSS_AWARD_CLAIM_TYPE, key);
        if (!alreadyAwarded) {
          const awards = bossRewards(boss);
          db.prepare('INSERT INTO reward_claims VALUES (?,?,?,?)')
            .run(model.state.roleId, BOSS_AWARD_CLAIM_TYPE, key, createdAt);
          if (awards.length) {
            const reward = grantResources(model, awards, gameTables, { codec });
            res = { changes: reward.changes, is_overflow: false };
          }
        }
        bossPassItem = missionBossPassList(db, model.state.serverId).find(row => row.key === bossTid);
        if (firstClear) {
          pushes.push({ type: 8801, data: codec.pack('pb_mission_boss_pass_item', bossPassItem), target: { kind: 'server' } });
        }
      }
      const value = missionValue(current, targetPending.mission, targetPending.result, res, bossPassItem);
      const stm = { result: targetPending.result, stm_data: codec.pack('mission_to_client', value), exception: false };
      const data = codec.pack('pb_fight_settlement_response', { stm });
      return { stm, data, value, pushes };
    });
  }

  function staminaRequirement() {
    const stamina = missionTables.sweepConst.get(1);
    const item = Number(stamina?.cost_item), amount = Number(stamina?.cost_num);
    if (!Number.isSafeInteger(item) || item <= 0 || !Number.isSafeInteger(amount) || amount <= 0) {
      throw new GameError(5, 'Mission stamina configuration is invalid');
    }
    return [item, amount];
  }

  function assertStaminaAvailable(model) {
    const refreshed = structuredClone(model);
    refreshEnergyResources(refreshed, { missionTables, now });
    const [item, amount] = staminaRequirement();
    if (BigInt(refreshed.resources.get(String(item))?.num ?? 0) < BigInt(amount)) {
      throw new GameError(301, 'Insufficient resource');
    }
  }

  function consumeStamina(model, item, amount, insufficientCode) {
    refreshEnergyResources(model, { missionTables, now });
    return consumeResources(model, [[item, amount]], insufficientCode, {
      codec,
      now,
      energyMax: tid => energyMaxForRole(missionTables, tid, model.role?.level)
    });
  }

  function commitSettlement() {
    return store.transaction((model, db) => {
      const { module, value: current } = currentMission(model);
      const previous = Number(current.mission_id ?? 0);
      if (pending.interrupted && (pending.previousMissionId !== previous
        || pending.report.atk_role_id !== String(model.state.roleId))) {
        throw new GameError(1, 'Interrupted journey no longer matches the current progress');
      }
      const [staminaItem, staminaCost] = staminaRequirement();
      const spent = consumeStamina(model, staminaItem, staminaCost, 301);
      let res = { changes: spent.changes, is_overflow: false };
      if (pending.result === RESULT_WIN) {
        const completed = pending.mission.missionId;
        const sections = missionTables.sections;
        const previousPosition = missionPosition(sections, previous), completedPosition = missionPosition(sections, completed);
        if (completedPosition >= 0 && (previousPosition < 0 || completedPosition >= previousPosition)) {
          // pb_mission.mission_id is the last cleared node. The client derives
          // the visible next fight from this value and advances it locally.
          if (completedPosition > previousPosition) {
            current.mission_id = String(completed);
            emitModelEvent(model, 'mission.progress', { previous, completed });
          }
          if (!current.pass_count) current.pass_count = { flush_time: 0, count: 0 };
          if (completedPosition > previousPosition) current.pass_count.count = Number(current.pass_count.count ?? 0) + 1;
          const section = missionTables.sections.get(completed);
          const reward = firstClearReward(model, db, section, gameTables, now);
          res = {
            changes: combinedChanges(spent.changes, reward.changes),
            is_overflow: false
          };
        }
        // A successful journey battle always grants role experience. Replaying
        // an already cleared section does not repeat its first-clear rewards,
        // but still consumes stamina and must grant the current level's
        // RoleTable.Level.mission_award_num.
        res.changes.push(grantMissionExperience(model, gameTables));
        module.value[0] = serializedBinary(codec.pack('pb_mission', current));
        const modules = new Map(model.state.modules.value);
        modules.set(MISSION_MODULE, module);
        model.state.modules.value = [...modules];
      }
      const value = missionValue(current, pending.mission, pending.result, res);
      const stm = { result: pending.result, stm_data: codec.pack('mission_to_client', value), exception: false };
      const data = codec.pack('pb_fight_settlement_response', { stm });
      return { stm, data, previousMissionId: previous };
    });
  }

  function start(bytes) {
    const request = codec.unpack('pb_fight_request', bytes);
    // The client always opens FightScene for ordinary missions (MissionUIMgr sets PLAY_TYPE.NORMAL),
    // then plays report.battle_list[].action_list (pb_generic -> pb_fat_*). Without a real action
    // stream the scene stalls on a nil FightStepScheduler, so refuse until report playback exists.
    if (!playbackEnabled) throw new GameError(5, 'Mission fight playback is not implemented yet');
    const combat = combatSnapshot?.();
    if (fameHallBattle && fameHallBattle.matches(request)) {
      clearSubBattles(fameHallBattle);
      const fh = fameHallBattle.start(request, combat);
      pending = null;
      lastSettlement = null;
      lastReport = fh.report ?? null;
      return { value: fh.value, data: fh.data };
    }
    if (swapArenaBattle && swapArenaBattle.matches(request)) {
      clearSubBattles(swapArenaBattle);
      const sa = swapArenaBattle.start(request, combat);
      pending = null;
      lastSettlement = null;
      lastReport = sa.report ?? null;
      return { value: sa.value, data: sa.data };
    }
    if (dreamTrialBattle && dreamTrialBattle.matches(request)) {
      if (swapArenaBattle) swapArenaBattle.exit();
      if (soulTrialBattle) soulTrialBattle.exit();
      if (pitLordBattle) pitLordBattle.exit();
      if (peakTowerBattle) peakTowerBattle.exit();
    if (worldBossBattle) worldBossBattle.exit();
      if (eliteBattle) eliteBattle.exit();
      const dream = dreamTrialBattle.start(request, combat);
      pending = null;
      lastSettlement = null;
      lastReport = dream.report ?? null;
      return { value: dream.value, data: dream.data };
    }
    if (soulTrialBattle && soulTrialBattle.matches(request)) {
      if (swapArenaBattle) swapArenaBattle.exit();
    if (dreamTrialBattle) dreamTrialBattle.exit();
      if (pitLordBattle) pitLordBattle.exit();
      if (peakTowerBattle) peakTowerBattle.exit();
    if (worldBossBattle) worldBossBattle.exit();
      if (eliteBattle) eliteBattle.exit();
      const trial = soulTrialBattle.start(request, combat);
      pending = null;
      lastSettlement = null;
      lastReport = trial.report ?? null;
      return { value: trial.value, data: trial.data };
    }
    if (pitLordBattle && pitLordBattle.matches(request)) {
      if (swapArenaBattle) swapArenaBattle.exit();
    if (dreamTrialBattle) dreamTrialBattle.exit();
      if (soulTrialBattle) soulTrialBattle.exit();
      if (peakTowerBattle) peakTowerBattle.exit();
    if (worldBossBattle) worldBossBattle.exit();
      if (eliteBattle) eliteBattle.exit();
      const pit = pitLordBattle.start(request, combat);
      pending = null;
      lastSettlement = null;
      lastReport = pit.report ?? null;
      return { value: pit.value, data: pit.data };
    }
    if (worldBossBattle && worldBossBattle.matches(request)) {
      if (swapArenaBattle) swapArenaBattle.exit();
    if (dreamTrialBattle) dreamTrialBattle.exit();
      if (soulTrialBattle) soulTrialBattle.exit();
      if (pitLordBattle) pitLordBattle.exit();
      if (peakTowerBattle) peakTowerBattle.exit();
      if (eliteBattle) eliteBattle.exit();
      const wb = worldBossBattle.start(request, combat);
      pending = null;
      lastSettlement = null;
      lastReport = wb.report ?? null;
      return { value: wb.value, data: wb.data };
    }
    if (peakTowerBattle && peakTowerBattle.matches(request)) {
      clearSubBattles(peakTowerBattle);
      const applyTower = tower => {
        pending = null;
        lastSettlement = null;
        lastReport = tower.report ?? null;
        return { value: tower.value, data: tower.data };
      };
      const tower = peakTowerBattle.start(request, combat);
      return tower && typeof tower.then === 'function' ? tower.then(applyTower) : applyTower(tower);
    }
    // Elite stages and elite bosses share the 201/207 fight entry point. Their
    // own module owns progress, stamina and rewards, so hand the request over
    // before the journey payload is decoded.
    if (eliteBattle && eliteBattle.matches(request)) {
      if (swapArenaBattle) swapArenaBattle.exit();
    if (dreamTrialBattle) dreamTrialBattle.exit();
    if (soulTrialBattle) soulTrialBattle.exit();
      if (pitLordBattle) pitLordBattle.exit();
      if (peakTowerBattle) peakTowerBattle.exit();
    if (worldBossBattle) worldBossBattle.exit();
      const elite = eliteBattle.start(request, combat);
      pending = null;
      lastSettlement = null;
      lastReport = elite.report ?? null;
      return { value: elite.value, data: elite.data };
    }
    const demo = guideDemoRequest(request);
    if (demo) {
      clearSubBattles();
      const model = store.read();
      const reportBattleResult = reportGuideDemoBattle(codec, model, demo.fightTid, attributeTables, fightTables, guideTables);
      const { simulation, ...battle } = reportBattleResult;
      const reportType = Number(demo.config.fight.type);
      if (!Number.isSafeInteger(reportType) || reportType < 0) throw new GameError(5, 'Guide demo fight type is invalid');
      const report = {
        id: String(++fightIds), tid: String(demo.fightTid), type: reportType,
        atk_role_id: String(model.state.roleId), def_role_id: '0',
        battle_list: [battle], time: String(Math.floor(now() / 1000)),
        final_result: simulation.result, finish: false, req: request.req, team_count: 101
      };
      const stm = { result: simulation.result, stm_data: codec.pack('mission_to_client', {
        res: { changes: [], is_overflow: false }, fight_result: simulation.result
      }), exception: false };
      pending = { kind: 'guide_demo', stm, report, result: simulation.result,
        committed: false, fightTid: demo.fightTid, rounds: simulation.overRound };
      lastReport = report;
      lastSettlement = null;
      log({ event: 'guide_demo_fight_started', fightTid: demo.fightTid,
        reportType, attackerCount: battle.atk_brief_lineup.team_list[0].fighter_list.length,
        defenderCount: battle.def_brief_lineup.team_list[0].fighter_list.length,
        actionCount: battle.action_list.length, rounds: simulation.overRound,
        result: simulation.result, settleType: Number(request.stm_type ?? 0), committed: false });
      return { value: { stm }, data: codec.pack('pb_fight_response', { report, rsp: {}, stm }) };
    }
    const mission = missionRequest(request.req);
    if (!mission) throw new GameError(5, 'Only ordinary mission fights are implemented');
    clearSubBattles();
    const model = store.read();
    const current = currentMission(model).value;
    const currentMissionId = Number(current.mission_id ?? 0);
    if (mission.bossTid > 0) {
      const boss = missionTables.bosses.get(mission.bossTid);
      if (!boss) throw new GameError(5, 'Mission boss configuration is missing');
      const outerFightTid = Number(request?.fight_tid ?? 0);
      if (outerFightTid > 0 && outerFightTid !== Number(boss.fight)) {
        throw new GameError(5, 'Mission boss fight mismatch');
      }
      const openChapter = Number(boss.open_chapter ?? 0);
      const openServerDay = Number(boss.open_server_day ?? 0);
      if (openChapter > 0 && highestPassedChapter(currentMissionId) < openChapter) {
        throw new GameError(5, 'Mission boss is not open');
      }
      const openedAt = Number(model.state.serverOpenedAt ?? model.state.createdAt ?? 0);
      if (openServerDay > 0 && (!Number.isSafeInteger(openedAt) || openedAt <= 0 || serverDay(openedAt, Number(now())) < openServerDay)) {
        throw new GameError(5, 'Mission boss is not open');
      }
      const fightAttributeTables = combat?.attributeTables ?? attributeTables;
      const encounter = missionBossBattleConfig(mission.bossTid, undefined, fightTables, fightAttributeTables);
      if (!encounter) throw new GameError(5, 'Mission boss enemy configuration missing');
      const lineupType = effectiveFightLineupType(encounter.fight);
      const outcome = simulateMultiTeamEncounter({
        codec,
        model,
        mission: { ...mission, missionId: Number(boss.fight) },
        request,
        attributeTables: fightAttributeTables,
        encounter: { ...encounter, lineupType, seedKey: Number(boss.fight) },
        heroSkillMultipliers: combat?.heroSkillMultipliers,
        at: now()
      });
      const fightTid = Number(boss.fight);
      const syncSettlement = Number(request.stm_type ?? 0) === STM_TYPE_SYNC;
      const report = {
        id: String(++fightIds),
        tid: String(fightTid),
        type: REPORT_TYPE_CLIENT,
        atk_role_id: String(model.state.roleId),
        def_role_id: '0',
        battle_list: outcome.battleList,
        time: String(Math.floor(Number(now()) / 1000)),
        final_result: outcome.finalResult,
        finish: syncSettlement,
        req: request.req,
        team_count: outcome.teamCount
      };
      const bossPending = {
        kind: 'mission_boss',
        report,
        mission,
        result: outcome.finalResult,
        committed: false,
        fightTid,
        rounds: outcome.rounds,
        canExit: encounter.fight.exit !== false,
        previousMissionId: currentMissionId,
        startRequest: Buffer.from(bytes)
      };
      if (syncSettlement) {
        const committed = commitBossSettlement(bossPending);
        bossPending.stm = committed.stm;
        bossPending.committed = true;
        pending = null;
        lastReport = report;
        lastSettlement = { value: { stm: committed.stm }, data: committed.data };
        log({ event: 'mission_boss_fight_committed', bossTid: mission.bossTid, fightTid, reportType: report.type, enemySource: encounter.source, attackerCount: outcome.attackerCount, defenderCount: outcome.defenderCount, actionCount: outcome.actionCount, rounds: outcome.rounds, result: outcome.finalResult, committed: true });
        return { value: { stm: committed.stm, mission: committed.value }, data: codec.pack('pb_fight_response', { report, rsp: {}, stm: committed.stm }), pushes: committed.pushes };
      }
      const previewValue = missionValue(current, mission, outcome.finalResult, { changes: [], is_overflow: false });
      const stm = { result: outcome.finalResult, stm_data: codec.pack('mission_to_client', previewValue), exception: false };
      const response = { value: { stm, mission: previewValue }, data: codec.pack('pb_fight_response', { report, rsp: {}, stm }) };
      bossPending.stm = stm;
      bossPending.startResponse = response;
      pending = bossPending;
      lastReport = report;
      lastSettlement = null;
      log({ event: 'mission_boss_fight_started', bossTid: mission.bossTid, fightTid, reportType: report.type, enemySource: encounter.source, attackerCount: outcome.attackerCount, defenderCount: outcome.defenderCount, actionCount: outcome.actionCount, rounds: outcome.rounds, result: outcome.finalResult, committed: false });
      return response;
    }
    // A new account starts with mission_id=0. That is a valid "no cleared
    // node" sentinel and is one position before the first configured stage.
    const currentPosition = currentMissionId === 0
      ? -1
      : missionPosition(missionTables.sections, currentMissionId);
    const requestedPosition = missionPosition(missionTables.sections, mission.missionId);
    if ((currentMissionId !== 0 && currentPosition < 0) || requestedPosition < 0) {
      throw new GameError(5, 'Mission progression configuration is missing');
    }
    // A request may replay a cleared node or fight the one immediate successor.
    // The client adds that successor when rendering the current journey entry.
    const isReplay = requestedPosition <= currentPosition;
    const isUnclearedSuccessor = requestedPosition === currentPosition + 1;
    if (!isReplay && !isUnclearedSuccessor) {
      throw new GameError(5, `Mission is not unlocked (current ${current.mission_id}@${currentPosition}, requested ${mission.missionId}@${requestedPosition})`);
    }
    assertStaminaAvailable(model);
    if (pending?.interrupted && !pending.committed && pending.previousMissionId === currentMissionId
      && pending.report.atk_role_id === String(model.state.roleId) && pending.startRequest.equals(bytes)) {
      log({ event: 'mission_fight_replayed_after_interruption', missionId: mission.missionId, fightId: pending.report.id });
      return pending.startResponse;
    }
    const encounter = missionBattleConfig(mission.missionId, undefined, fightTables);
    if (!encounter) throw new GameError(5, 'Mission enemy configuration missing');
    const lineupType = effectiveFightLineupType(encounter.fight);
    const outcome = simulateMultiTeamEncounter({
      codec,
      model,
      mission,
      request,
      attributeTables: combat?.attributeTables ?? attributeTables,
      encounter: { ...encounter, lineupType },
      heroSkillMultipliers: combat?.heroSkillMultipliers,
      at: now()
    });
    const fightTid = Number(encounter.mission.fight);
    const report = {
      id: String(++fightIds),
      tid: String(fightTid),
      type: REPORT_TYPE_CLIENT,
      atk_role_id: String(model.state.roleId),
      def_role_id: '0',
      battle_list: outcome.battleList,
      time: String(Math.floor(Date.now() / 1000)),
      final_result: outcome.finalResult,
      // FightMgr only requests pb_fight_settlement_request (207) when
      // report.finish is false. The normal journey contract is 201 -> 207;
      // advance the mission and consume stamina only in the 207 transaction.
      finish: false,
      req: request.req,
      team_count: outcome.teamCount
    };
    const previewValue = missionValue(current, mission, outcome.finalResult, { changes: [], is_overflow: false });
    const stm = { result: outcome.finalResult, stm_data: codec.pack('mission_to_client', previewValue), exception: false };
    const response = { value: { stm, mission: previewValue }, data: codec.pack('pb_fight_response', { report, rsp: {}, stm }) };
    pending = {
      stm, report, mission, result: outcome.finalResult, committed: false, fightTid, rounds: outcome.rounds,
      canExit: encounter.fight.exit !== false, previousMissionId: currentMissionId,
      startRequest: Buffer.from(bytes), startResponse: response
    };
    lastReport = report;
    lastSettlement = null;
    log({ event: 'mission_fight_started', missionId: mission.missionId, fightTid, reportType: report.type, previousMissionId: Number(current.mission_id ?? 0), settleType: request.stm_type, isAssistant: mission.isAssistant, bossTid: mission.bossTid, enemySource: 'Fight->Team->NpcAttr', battleCount: outcome.battleList.length, teamCount: outcome.teamCount, attackerCount: outcome.attackerCount, defenderCount: outcome.defenderCount, actionCount: outcome.actionCount, rounds: outcome.rounds, result: outcome.finalResult, pendingRevives: outcome.pendingRevives, committed: false, reportFinish: report.finish, heroNumberVersion: combat?.version });
    return response;
  }

  function settlement(bytes) {
    let requestedFightType = 0;
    if (bytes?.length) {
      try { requestedFightType = Number(codec.unpack('pb_fight_settlement_request', bytes)?.fight_type ?? 0); } catch {}
    }
    if (requestedFightType !== REPORT_TYPE_CLIENT || !pending) {
      if (fameHallBattle && fameHallBattle.hasPending()) return fameHallBattle.settlement(bytes);
    }
    if (fameHallBattle && !pending && !swapArenaBattle?.hasPending?.() && !worldBossBattle?.hasPending?.() && !dreamTrialBattle?.hasPending?.() && !soulTrialBattle?.hasPending?.() && !pitLordBattle?.hasPending?.() && !peakTowerBattle?.hasPending?.() && !eliteBattle?.hasPending?.() && bytes?.length) {
      if (requestedFightType === 92 && fameHallBattle.hasLastSettlement()) {
        return fameHallBattle.settlement(bytes);
      }
    }
    if (requestedFightType !== REPORT_TYPE_CLIENT || !pending) {
      if (swapArenaBattle && swapArenaBattle.hasPending()) return swapArenaBattle.settlement(bytes);
    }
    if (swapArenaBattle && !pending && !worldBossBattle?.hasPending?.() && !dreamTrialBattle?.hasPending?.() && !soulTrialBattle?.hasPending?.() && !pitLordBattle?.hasPending?.() && !peakTowerBattle?.hasPending?.() && !eliteBattle?.hasPending?.() && bytes?.length) {
      try {
        if (Number(codec.unpack('pb_fight_settlement_request', bytes)?.fight_type ?? 0) === 54 && swapArenaBattle.hasLastSettlement()) {
          return swapArenaBattle.settlement(bytes);
        }
      } catch {}
    }
    if (requestedFightType !== REPORT_TYPE_CLIENT || !pending) {
      if (worldBossBattle && worldBossBattle.hasPending()) return worldBossBattle.settlement(bytes);
    }
    if (worldBossBattle && !pending && !dreamTrialBattle?.hasPending?.() && !soulTrialBattle?.hasPending?.() && !pitLordBattle?.hasPending?.() && !peakTowerBattle?.hasPending?.() && !eliteBattle?.hasPending?.() && bytes?.length) {
      if (requestedFightType === 96 && worldBossBattle.hasLastSettlement()) {
        return worldBossBattle.settlement(bytes);
      }
    }
    if (requestedFightType !== REPORT_TYPE_CLIENT || !pending) {
      if (dreamTrialBattle && dreamTrialBattle.hasPending()) return dreamTrialBattle.settlement(bytes);
    }
    if (dreamTrialBattle && !pending && !soulTrialBattle?.hasPending?.() && !pitLordBattle?.hasPending?.() && !peakTowerBattle?.hasPending?.() && !eliteBattle?.hasPending?.() && bytes?.length) {
      if (requestedFightType === 203 && dreamTrialBattle.hasLastSettlement()) {
        return dreamTrialBattle.settlement(bytes);
      }
    }
    if (requestedFightType !== REPORT_TYPE_CLIENT || !pending) {
      if (soulTrialBattle && soulTrialBattle.hasPending()) return soulTrialBattle.settlement(bytes);
    }
    if (soulTrialBattle && !pending && !pitLordBattle?.hasPending?.() && !peakTowerBattle?.hasPending?.() && !eliteBattle?.hasPending?.() && bytes?.length) {
      if (requestedFightType === 71 && soulTrialBattle.hasLastSettlement()) {
        return soulTrialBattle.settlement(bytes);
      }
    }
    if (requestedFightType !== REPORT_TYPE_CLIENT || !pending) {
      if (pitLordBattle && pitLordBattle.hasPending()) return pitLordBattle.settlement(bytes);
    }
    if (pitLordBattle && !pending && !peakTowerBattle?.hasPending?.() && !eliteBattle?.hasPending?.() && bytes?.length) {
      if (requestedFightType === 99 && pitLordBattle.hasLastSettlement()) {
        return pitLordBattle.settlement(bytes);
      }
    }
    if (requestedFightType !== REPORT_TYPE_CLIENT || !pending) {
      if (peakTowerBattle && peakTowerBattle.hasPending()) return peakTowerBattle.settlement(bytes);
    }
    if (peakTowerBattle && !pending && !eliteBattle?.hasPending?.() && bytes?.length) {
      if (requestedFightType === 3 && peakTowerBattle.hasLastSettlement()) {
        return peakTowerBattle.settlement(bytes);
      }
    }
    if (requestedFightType !== REPORT_TYPE_CLIENT || !pending) {
      if (eliteBattle && eliteBattle.hasPending()) return eliteBattle.settlement();
    }
    if (!pending && lastSettlement) return lastSettlement;
    if (!pending) throw new GameError(1, 'No pending fight settlement');
    if (pending.interrupted && codec.unpack('pb_fight_settlement_request', bytes).fight_type !== REPORT_TYPE_CLIENT) {
      throw new GameError(1, 'Settlement type does not match the interrupted journey');
    }
    if (pending.committed) return lastSettlement;
    if (pending.kind === 'guide_demo') {
      const stm = { result: pending.result, stm_data: codec.pack('mission_to_client', {
        res: { changes: [], is_overflow: false }, fight_result: pending.result
      }), exception: false };
      pending.stm = stm;
      pending.committed = true;
      lastSettlement = { value: { stm }, data: codec.pack('pb_fight_settlement_response', { stm }) };
      log({ event: 'guide_demo_fight_committed', fightTid: pending.fightTid, result: pending.result });
      return lastSettlement;
    }
    if (pending.kind === 'mission_boss') {
      const committed = commitBossSettlement(pending);
      pending.stm = committed.stm;
      pending.committed = true;
      lastSettlement = { value: { stm: committed.stm }, data: committed.data };
      log({ event: 'mission_boss_fight_committed', bossTid: pending.mission.bossTid, fightTid: pending.fightTid, result: pending.result });
      return { ...lastSettlement, pushes: committed.pushes };
    }
    const committed = commitSettlement(), missionId = pending.mission.missionId, previousMissionId = committed.previousMissionId;
    pending.stm = committed.stm;
    pending.committed = true;
    lastSettlement = { value: { stm: committed.stm }, data: committed.data };
    // BATTLE-REPORT: a committed journey win is the authoritative pass record
    // that ReportCmd 211 lists. The hook runs in its own transaction so a
    // report-log failure cannot roll back the settlement itself.
    if (pending.result === RESULT_WIN && onSettlementCommitted) {
      try {
        onSettlementCommitted({ missionId: pending.mission.missionId, fightTid: pending.fightTid, rounds: pending.rounds, result: pending.result });
      } catch (error) {
        log({ event: 'mission_settlement_record_failed', missionId: pending.mission.missionId, message: error.message });
      }
    }
    log({ event: 'mission_fight_committed', missionId, previousMissionId });
    return lastSettlement;
  }

  function exit(bytes) {
    let request;
    try { request = codec.unpack('pb_fight_exit', bytes); } catch {}
    const isForce = Boolean(request?.is_force);
    clearSubBattles();
    // OnLeave sends a forced exit even when Fight.exit disables the exit
    // button. Acknowledge the scene cleanup and preserve that fight for 207.
    if (isForce && request.fight_type === REPORT_TYPE_CLIENT && pending?.canExit === false && !pending.committed) {
      pending.interrupted = true;
      log({ event: 'mission_fight_interrupted', missionId: pending.mission.missionId, fightId: pending.report.id, fightTid: pending.fightTid });
      return { value: {}, data: Buffer.alloc(0) };
    }
    if (pending) log({ event: 'mission_fight_exited', ...(pending.mission ? { missionId: pending.mission.missionId } : { fightTid: pending.fightTid }), kind: pending.kind ?? 'mission', isForce, result: pending.result, committed: pending.committed });
    // fight_exit acknowledges scene teardown. It must never bypass 207; an
    // uncommitted exit also clears any older settlement replay value.
    if (pending && !pending.committed) lastSettlement = null;
    pending = null;
    if (isForce) lastSettlement = null;
    return { value: {}, data: Buffer.alloc(0) };
  }

  // Box claims are split in two stages so the same logic can be reused inside a
  // larger transaction (509 one-key chapter rewards). prepare() does every read
  // and the async BitBlock encoding outside the transaction; apply() mutates the
  // model and reward_claims rows synchronously and never grants twice.
  async function prepareBoxClaim(rawTids) {
    if (!Array.isArray(rawTids) || rawTids.length === 0 || rawTids.length > 2048) throw new GameError(1, 'Invalid mission box request');
    const boxTids = rawTids.map(Number);
    if (boxTids.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(boxTids).size !== boxTids.length) {
      throw new GameError(1, 'Invalid mission box id');
    }

    const state = store.state();
    const modules = new Map(state.modules.value);
    const module = modules.get(MISSION_MODULE);
    if (!module || !Array.isArray(module.value)) throw new GameError(5, 'Mission login module is missing');
    const missionBytes = rawBinary(module.value[0]);
    const current = codec.unpack('pb_mission', missionBytes);
    const currentSection = missionTables.sections.get(Number(current.mission_id));
    if (!currentSection) throw new GameError(5, 'Current mission configuration is missing');
    const currentChapter = Number(currentSection.belong_chapter);
    const boxes = boxTids.map(id => {
      const box = missionTables.boxes.get(id);
      if (!box) throw new GameError(1, 'Mission box configuration is missing');
      return box;
    });
    const chapterPasses = chapter => {
      if (chapter > currentChapter) return 0;
      const rows = [...missionTables.sections.values()].filter(section => Number(section.belong_chapter) === chapter);
      if (chapter < currentChapter) return rows.length;
      // mission_id is the last cleared section, so that section already counts
      // toward chapter progress.
      return rows.filter(section => Number(section.index) <= Number(currentSection.index)).length;
    };
    const bits = readRawBitBlock(current.box_award ?? '');
    const requiredBytes = Math.floor(Math.max(...boxes.map(box => Number(box.tid))) / 8) + 1;
    let nextBits = Buffer.alloc(Math.max(bits.length, requiredBytes));
    bits.copy(nextBits);
    for (const box of boxes) nextBits = setBit(nextBits, Number(box.tid));
    const nextMission = { ...current, box_award: rawBitBlock(nextBits).toString('base64') };
    const moduleBytes = serializedBinary(codec.pack('pb_mission', nextMission));
    // Module 8 also owns time-refreshed energy in slot 2. Compare only the
    // pb_mission slot consumed by this operation so unrelated dynamic slots do
    // not turn an otherwise valid claim into a retry error.
    const expectedMissionBytes = missionBytes.toString('base64');
    return { boxes, chapterPasses, bits, nextMission, moduleBytes, expectedMissionBytes };
  }

  function applyBoxClaim(model, db, prepared) {
    const { boxes, chapterPasses, bits, nextMission, moduleBytes, expectedMissionBytes } = prepared;
    const fresh = new Map(model.state.modules.value);
    const freshModule = fresh.get(MISSION_MODULE);
    const freshMissionBytes = Array.isArray(freshModule?.value) && freshModule.value.length
      ? rawBinary(freshModule.value[0]).toString('base64')
      : null;
    if (freshMissionBytes !== expectedMissionBytes) throw new GameError(1, 'Mission data changed; retry box claim');
    const module = freshModule;
    const newlyGranted = [];
    for (const box of boxes) {
      const id = Number(box.tid);
      const moduleClaimed = hasBit(bits, id);
      const recordedClaim = db.prepare('SELECT 1 FROM reward_claims WHERE role_id=? AND claim_type=? AND claim_key=?').get(model.state.roleId, 'mission_box', String(id));
      // A retry may name boxes that were already claimed under older chapter
      // boundary logic. Keep that retry idempotent; only a box that would
      // actually grant now must satisfy the current unlock threshold.
      if (!moduleClaimed && !recordedClaim && chapterPasses(Number(box.belong_chapter)) < Number(box.need_pass)) {
        throw new GameError(5, 'Mission box is not unlocked');
      }
      if (!moduleClaimed && !recordedClaim) newlyGranted.push(box);
      // A one-key claim can overlap a previous partial claim. Reconcile both
      // stores without granting again, and let an all-claimed retry succeed.
      if (!recordedClaim) db.prepare('INSERT INTO reward_claims VALUES (?,?,?,?)').run(model.state.roleId, 'mission_box', String(id), new Date(now()).toISOString());
    }
    const awards = newlyGranted.flatMap(configuredBoxAwards);
    const reward = grantResources(model, awards, gameTables);
    const updated = new Map(model.state.modules.value);
    // Preserve the remaining module-8 slots (stamina/energy) that the 207
    // settlement path and mission-extra sync maintain alongside pb_mission.
    const nextModule = { ...module, value: [...module.value] };
    nextModule.value[0] = moduleBytes;
    updated.set(MISSION_MODULE, nextModule);
    model.state.modules.value = [...updated];
    return { mission: nextMission, res_change: { changes: reward.changes, is_overflow: false }, newlyGranted: newlyGranted.map(box => Number(box.tid)) };
  }

  async function claimBoxAwards(bytes) {
    const decoded = await decodeEtf(bytes);
    const value = decoded?.value ?? decoded;
    const prepared = await prepareBoxClaim(Array.isArray(value) ? value : null);
    return store.transaction((model, db) => {
      const claimed = applyBoxClaim(model, db, prepared);
      const result = { mission: claimed.mission, res_change: claimed.res_change };
      return { value: { ...result, newlyGranted: claimed.newlyGranted }, data: codec.pack('pb_mission_rsp', result) };
    });
  }

  // MissionSweepMgr sends mission_sweep_passed and feeds response.changes to
  // ResMgr.Parse while rendering one sweep_award group per repeated clear.
  function sweepPassed(bytes) {
    const request = codec.unpack('pb_mission_sweep_passed_req', bytes);
    const tid = Number(request.tid), times = Number(request.times);
    if (!Number.isSafeInteger(tid) || tid <= 0) throw new GameError(1, 'Invalid mission sweep id');
    const sweep = missionTables.sweeps.get(tid);
    if (!sweep) throw new GameError(5, 'Mission sweep configuration missing');
    const awards = configuredSweepAwards(sweep);
    const sections = missionTables.sections;
    const sectionPosition = missionPosition(sections, tid);
    if (sectionPosition < 0) throw new GameError(5, 'Mission sweep node configuration missing');
    const costConfig = missionTables.sweepConst.get(1);
    const costItem = Number(costConfig?.cost_item), costNum = Number(costConfig?.cost_num);
    if (!Number.isSafeInteger(costItem) || costItem <= 0 || !Number.isSafeInteger(costNum) || costNum <= 0) {
      throw new GameError(5, 'Mission sweep cost configuration is invalid');
    }
    // MissionNewSweepForm derives its batch count from the current stamina
    // balance. EnergyConst caps that balance at 3000, so with the configured
    // five stamina per sweep the client can legitimately request up to 600.
    // The legacy MissionSweepSweepForm separately fixes its one-key button at
    // 10; that UI convenience must not become the server-wide wire limit.
    const energyConfig = missionTables.energyConst.get(costItem);
    const maxEnergy = Number(energyConfig?.max);
    const maxSweepTimes = Math.floor(maxEnergy / costNum);
    if (!Number.isSafeInteger(maxEnergy) || maxEnergy <= 0 || !Number.isSafeInteger(maxSweepTimes) || maxSweepTimes <= 0) {
      throw new GameError(5, 'Mission sweep energy configuration is invalid');
    }
    if (!Number.isSafeInteger(times) || times <= 0 || times > maxSweepTimes) {
      throw new GameError(1, 'Invalid mission sweep count');
    }
    const totalCost = costNum * times;
    if (!Number.isSafeInteger(totalCost)) throw new GameError(1, 'Mission sweep count is too large');
    const totalAwards = awards.map(([id, count]) => [id, count * times]);

    return store.transaction((model, db) => {
      const { value: current } = currentMission(model);
      const currentPosition = missionPosition(sections, Number(current.mission_id));
      if (currentPosition < 0 || sectionPosition > currentPosition) throw new GameError(5, 'Mission sweep node is not cleared');
      const spent = consumeStamina(model, costItem, totalCost, 301);
      const reward = grantResources(model, totalAwards, gameTables);
      let totalRoleExp = 0;
      let lastExpChange = null;
      const perSweepExpList = [];
      for (let i = 0; i < times; i += 1) {
        const expChange = grantMissionExperience(model, gameTables);
        const amount = Number(expChange.diff_num);
        totalRoleExp += amount;
        lastExpChange = expChange;
        perSweepExpList.push(amount);
      }
      const combinedExpChanges = lastExpChange && totalRoleExp > 0
        ? [{ ...lastExpChange, diff_num: String(totalRoleExp) }]
        : [];
      const value = {
        changes: { changes: combinedChanges(spent.changes, [...reward.changes, ...combinedExpChanges]), is_overflow: false },
        sweep_award: perSweepExpList.map(expAmount => ({
          award: [
            ...awards.map(([id, count]) => ({ tid: String(id), num: String(count) })),
            ...(expAmount > 0 ? [{ tid: '1140000', num: String(expAmount) }] : [])
          ]
        }))
      };
      return { value, data: codec.pack('pb_mission_sweep_passed_rsp', value) };
    });
  }

  // MissionUIMgr opens CatoonListForm for section rows with story > 0. Its
  // continue callback calls MissionMgr.ReqStoryAward(sectionTid), which sends
  // ETF [sectionTid] as type 508 req_mission_custom. The response is the same
  // pb_mission_rsp shape as a normal mission pass: the client's ParseData then
  // moves MissionMgr.sectionTid forward and fires MissionMgr.PASS_MISSION.
  function passStory(sectionTid) {
    const id = Number(sectionTid);
    if (!Number.isSafeInteger(id) || id <= 0) throw new GameError(1, 'Invalid story mission id');
    const sections = missionTables.sections;
    const section = sections.get(id);
    if (!section) throw new GameError(5, 'Story mission configuration missing');
    if (!(Number(section.story) > 0)) throw new GameError(5, 'Mission is not a story mission');
    return store.transaction((model, db) => {
      const { module, value: current } = currentMission(model);
      const previous = Number(current.mission_id ?? 0);
      const previousIndex = missionPosition(sections, previous), requestedIndex = missionPosition(sections, id);
      if (previous > 0 && requestedIndex > previousIndex + 1) throw new GameError(5, 'Story mission is not unlocked');
      let res = { changes: [], is_overflow: false };
      if (requestedIndex > previousIndex) {
        current.mission_id = String(id);
        emitModelEvent(model, 'mission.progress', { previous, completed: id });
        res = firstClearReward(model, db, section, gameTables, now);
      }
      module.value[0] = serializedBinary(codec.pack('pb_mission', current));
      const modules = new Map(model.state.modules.value);
      modules.set(MISSION_MODULE, module);
      model.state.modules.value = [...modules];
      return {
        value: { mission: current, previousMissionId: previous, requestedSectionTid: id },
        data: codec.pack('pb_mission_rsp', {
          mission: missionSnapshot(current),
          res_change: res
        })
      };
    });
  }

  function reports(ids) {
    const wanted = new Set((ids || []).map(String));
    const list = lastReport && (!wanted.size || wanted.has(lastReport.id)) ? [lastReport] : [];
    if (wanted.size) store.inspect(db => {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='arena_contest_reports'").get()) return;
      const query = db.prepare('SELECT report FROM arena_contest_reports WHERE fight_id=?');
      for (const id of wanted) {
        if (id === lastReport?.id) continue;
        const row = query.get(id);
        if (row) list.push(codec.unpack('pb_fight_report', row.report));
      }
    });
    return { value: { report: list }, data: codec.pack('pb_fight_report_res', { report: list }) };
  }

  function ensureBossPassBits() {
    return store.transaction((model, db) => {
      let currentObj;
      try { currentObj = currentMission(model); } catch { return false; }
      const { module, value: current } = currentObj;
      let bossBits = readRawBitBlock(current.boss_bin ?? '');
      let passBits = readRawBitBlock(current.boss_pass_bin ?? '');
      let changed = false;
      const clearedTids = new Set();
      try {
        const rows = db.prepare('SELECT claim_key FROM reward_claims WHERE role_id=? AND claim_type=?')
          .all(model.state.roleId, BOSS_CLEAR_CLAIM_TYPE);
        for (const row of rows) {
          const tid = Number(row.claim_key);
          if (Number.isSafeInteger(tid) && tid > 0) clearedTids.add(tid);
        }
      } catch {}
      for (let bit = 1; bit < bossBits.length * 8; bit++) {
        if (hasBit(bossBits, bit)) clearedTids.add(bit);
      }
      for (const tid of clearedTids) {
        if (!hasBit(bossBits, tid)) {
          bossBits = setBit(bossBits, tid);
          changed = true;
        }
        if (!hasBit(passBits, tid)) {
          passBits = setBit(passBits, tid);
          changed = true;
        }
      }
      if (changed) {
        current.boss_bin = rawBitBlock(bossBits);
        current.boss_pass_bin = rawBitBlock(passBits);
        module.value[0] = serializedBinary(codec.pack('pb_mission', current));
        const modules = new Map(model.state.modules.value);
        modules.set(MISSION_MODULE, module);
        model.state.modules.value = [...modules];
      }
      return changed;
    });
  }

  return {
    supports: type => MISSION_FIGHT_COMMAND_TYPES.includes(type),
    ensureBossPassBits,
    passStory,
    prepareBoxClaim,
    applyBoxClaim,
    execute(type, bytes) {
      if (type === 506) return claimBoxAwards(bytes);
      if (type === 503) return sweepPassed(bytes);
      if (type === 201) return start(bytes);
      if (type === 202) return exit(bytes);
      if (type === 207) return settlement(bytes);
      return reports(codec.unpack('pb_get_fight_report', bytes).fight_id);
    }
  };
}
