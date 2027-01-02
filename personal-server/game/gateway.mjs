import { guildActive } from './guild-active.mjs';
import fs from 'node:fs';
import { channel } from 'node:diagnostics_channel';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { E, encodeEtf, decodeEtf, binary, revive, rawBinary, createGameCodec } from '../protocol/game-codec.mjs';
import { wrapEtfBinary } from './etf-binary.mjs';
import { createGameStore } from '../storage/game-store.mjs';
import { createHeroProgression, GameError } from './hero-progression.mjs';
import { createHeroExtraService } from './hero-extra-service.mjs';
import { createHeroDevelopService } from './hero-develop-service.mjs';
import { createHeroBondService } from './hero-bond-service.mjs';
import { createHeroSupportService } from './hero-support-service.mjs';
import { createHeroRentService } from './hero-rent-service.mjs';
import { createHeroMasteryService } from './hero-mastery-service.mjs';
import { createLineupAttributeCache } from './attribute-service.mjs';
import { collectTacticsBaseValues } from './tactics-state.mjs';
import { createRealtimePublisher } from './realtime-publisher.mjs';
import { readAttributeTables } from '../config/attribute-tables.mjs';
import { readTacticsTables } from '../config/tactics-tables.mjs';
import { readFavourIntimacyTables } from '../config/favour-intimacy-tables.mjs';
import { createLineupService } from './lineup-service.mjs';
import { createLeaderEquipService } from './leader-equip-service.mjs';
import { createEquipService } from './equip-service.mjs';
import { createLeaderEquipDevelopService } from './leader-equip-develop-service.mjs';
import { LEADER_EQUIP_FEATURE_ID, leaderEquipModuleBytes } from './leader-equip-rules.mjs';
import { createWarRuneService } from './war-rune-service.mjs';
import { createMuseumService } from './museum-service.mjs';
import { createPetService } from './pet-service.mjs';
import { createTreasureService } from './treasure-service.mjs';
import { createElvesService, ELVES_FEATURE_ID } from './elves-service.mjs';
import { createElvesBeadService } from './elves-bead-service.mjs';
import { createDevelopExtraService } from './develop-extra-service.mjs';
import { createRelicService } from './relic-service.mjs';
import { readRelicTables } from '../config/relic-tables.mjs';
import { createCabinService, CAMPSITE_MODULE_ID, CABIN_OCCUPANCY_STAT } from './cabin-service.mjs';
import { createIntelliService } from './intelli-service.mjs';
import { createHouseAssistantService, HOUSE_ASSISTANT_MODULE_ID } from './house-assistant-service.mjs';
import { readHouseAssistantTables } from '../config/house-assistant-tables.mjs';
import { createAssistantService, ASSISTANT_COMMANDS } from './assistant-service.mjs';
import { createHookService } from './hook-service.mjs';
import { readAssistantTables } from '../config/assistant-tables.mjs';
import { createRankService } from './rank-service.mjs';
import { createRankAchieveService } from './rank-achieve-service.mjs';
import { createFirstWeekGoalService, FIRST_WEEK_GOAL_FEATURE_ID } from './first-week-goal-service.mjs';
import { createGrowthRoadService } from './growth-road-service.mjs';
import { createFunctionManualService } from './function-manual-service.mjs';
import { createTaskActivityService } from './task-activity-service.mjs';
import { readFunctionManualTables, readTaskActivityTables } from '../config/item-task-tables.mjs';
import { createFriendService } from './friend-service.mjs';
import { createMessageService } from './message-service.mjs';
import { createArtifactService } from './artifact-service.mjs';
import { createChatService } from './chat-service.mjs';
import { readRankAchieveTables } from '../config/rank-achieve-tables.mjs';
import { createFeatureService, openFeatureIds } from './feature-service.mjs';
import { createFeatureOverrideStore } from './feature-overrides.mjs';
import { loadFunOpenRules } from './feature-rules.mjs';
import { createCommandRegistry, loadCommandCatalog, loadCommandGateRules } from './command-registry.mjs';
import { createR1FailClosedCommandService } from './r1-fail-closed-command-service.mjs';
import { createActivityStore } from './activity-store.mjs';
import { createHeroNumbers } from './hero-numbers.mjs';
import { createActivityRuntime } from './activity-runtime.mjs';
import { createActivityScheduleOperations, OPERATIONS_BASELINE } from './activity-schedule-operations.mjs';
import { createPlayerOperations } from './player-operations.mjs';
import { resolveR1ActivityOccurrences, resolveSkinRotationOccurrences } from '../config/activity-explicit-occurrences.mjs';
import { createActivitySettlementService } from './activity-settlement-service.mjs';
import { createDefaultSettlementFamilies } from './activity-settlement-families.mjs';
import { createActivityOnlineSync, removeActivityLoginRows } from './activity-online-sync.mjs';
import { createScheduler } from './scheduler.mjs';
import { backupSqlite } from './db-backup.mjs';
import { createEventBus } from './event-bus.mjs';
import { readFantasyEquipTables, readHeroTables, readLeaderEquipTables } from '../config/hero-tables.mjs';
import { readEquipTables } from '../config/equip-tables.mjs';
import { readGameTables } from '../config/game-tables.mjs';
import { readOnlineGiftTables } from '../config/online-gift-tables.mjs';
import { createOnlineGiftService } from './online-gift-service.mjs';
import { createWalletService } from './wallet-service.mjs';
import { diamondSpendStatistics, repairLegacyDuplicateHeroCounts, repairLegacyPetAndElvesInitStats } from './resources.mjs';
import { createWelfareService } from './welfare-service.mjs';
import { createTaskService } from './task-service.mjs';
import { createEveryTaskService } from './every-task-service.mjs';
import { createSprintService } from './sprint-service.mjs';
import { createItemBoxService } from './item-box-service.mjs';
import { createMissionFightService, ensureMissionBossPassBits, missionBossPassList, MISSION_FIGHT_COMMAND_TYPES } from './mission-fight-service.mjs';
import { createBattleRecordService } from './battle-record-service.mjs';
import { createCommonMapService } from './common-map-service.mjs';
import { createStarMissionService } from './star-mission-service.mjs';
import { readCommonMapTables } from '../config/common-map-tables.mjs';
import { readStarMissionTables } from '../config/star-mission-tables.mjs';
import { createMissionExtraService } from './mission-extra-service.mjs';
import { createActivityReadService } from './activity-read-service.mjs';
import { createHundredDrawService } from './hundred-draw-service.mjs';
import { createBonusDrawService } from './bonus-draw-service.mjs';
import { createDrawActivityService, DRAW_ACTIVITY_ETF_COMMANDS, THOUSAND_DRAW_LOGIN_MODULE_ID } from './draw-activity-service.mjs';
import { createCmsService } from './cms-service.mjs';
import { createGuildNationAssistService } from './guild-nation-assist-service.mjs';
import { createGuildBossService } from './guild-boss-service.mjs';
import { createGuildJointService } from './guild-joint-service.mjs';
import { createGuildRuneStoneService } from './guild-rune-stone-service.mjs';
import { createGuildGvgService } from './guild-gvg-service.mjs';
import { createGuildVoteService } from './guild-vote-service.mjs';
import { createSlgMapService } from './guild-slg-map-service.mjs';
import { createGuildNationService } from './guild-nation-service.mjs';
import { createGuildBargainService } from './guild-bargain-service.mjs';
import { createGuildExpeditionService } from './guild-expedition-service.mjs';
import { createChannelEntryService } from './channel-entry-service.mjs';
import { createGuildHuntService } from './guild-hunt-service.mjs';
import { createGuildCrusadeService } from './guild-crusade-service.mjs';
import { createGuildAuctionService } from './guild-auction-service.mjs';
import { readGuildCoopTables } from '../config/guild-coop-tables.mjs';
import { activityWindow, createActivityCalendar, serverDayNumber } from './activity-calendar.mjs';
import { DEFAULT_TIMEZONE_OFFSET_SECONDS, gameDayIndex } from './time.mjs';
import { createAccRechargeService } from './acc-recharge-service.mjs';
import { createGroupBuyActService } from './group-buy-act-service.mjs';
import { readGroupBuyActTables } from '../config/group-buy-act-tables.mjs';
import { createBuySkinActService } from './buy-skin-act-service.mjs';
import { createDragonLandActService } from './dragon-land-act-service.mjs';
import { readDragonLandTables } from '../config/dragon-land-tables.mjs';
import { createDiamondBankActService } from './diamond-bank-act-service.mjs';
import { readDiamondBankActTables } from '../config/diamond-bank-act-tables.mjs';
import { createFreePrivilegeActService } from './free-privilege-act-service.mjs';
import { readFreePrivilegeActTables } from '../config/free-privilege-act-tables.mjs';
import { createSlotGameActService } from './slot-game-act-service.mjs';
import { createActRewardService, ACT_REWARD_ETF_TYPES } from './act-reward-service.mjs';
import { readActActivityTables } from '../config/act-activity-tables.mjs';
import { createExplorationActService } from './exploration-act-service.mjs';
import { readExplorationActTables } from '../config/exploration-act-tables.mjs';
import { readSlotGameActTables } from '../config/slot-game-act-tables.mjs';
import { createMinigameActService } from './minigame-act-service.mjs';
import { readMinigameActTables } from '../config/minigame-act-tables.mjs';
import { readActShopTables } from '../config/act-shop-tables.mjs';
import { readUpStarGiftTables } from '../config/up-star-gift-tables.mjs';
import { createHundredAccService } from './hundred-acc-service.mjs';
import { createOverallPvpService } from './overall-pvp-service.mjs';
import { readOverallPvpTables } from '../config/overall-pvp-tables.mjs';
import { createPetActivityService } from './pet-activity-service.mjs';
import { createPremiumActService } from './premium-act-service.mjs';
import { readPremiumActTables } from '../config/premium-act-tables.mjs';
import { createActShopService } from './act-shop-service.mjs';
import { createUpStarGiftService } from './up-star-gift-service.mjs';
import { createShopService } from './shop-service.mjs';
import { createVoucherService } from './voucher-service.mjs';
import { createPermitService } from './permit-service.mjs';
import { createMonthPermitService } from './month-permit-service.mjs';
import { createMonthlyCardService } from './monthly-card-service.mjs';
import { createMailService } from './mail-service.mjs';
import { createRecruitService, GUIDE_FIRST_RECRUIT_HERO_TID } from './recruit-service.mjs';
import { createHeroHandbookService } from './hero-handbook-service.mjs';
import { createGuildRosterService, guildNationLogin } from './guild-roster-service.mjs';
import { createGuildSocietyService } from './guild-society-service.mjs';
import { createSocialCommunityService } from './social-community-service.mjs';
import { createGuildActivityService, GUILD_WAR_LOGIN_MODULE_ID, GUILD_EXPLORE_LOGIN_MODULE_ID,
  GUILD_RACING_LOGIN_MODULE_ID, GUILD_RED_ENVELOPE_LOGIN_MODULE_ID, GUILD_EXPEDITION_LOGIN_MODULE_ID } from './guild-activity-service.mjs';
import { createHeroFavorService } from './hero-favor-service.mjs';
import { createHeroLeaseService } from './hero-lease-service.mjs';
import { createLeaserStarUpService } from './leaser-starup-service.mjs';
import { createCampHaloService } from './camp-halo-service.mjs';
import { createCombatPowerService } from './combat-power-service.mjs';
import { createPreLineupPowerService } from './pre-lineup-power-service.mjs';
import { createHeroBlazonService } from './hero-blazon-service.mjs';
import { createHeroIntimacyService } from './hero-intimacy-service.mjs';
import { createTacticsService } from './tactics-service.mjs';
import { createHeroLegendService } from './hero-legend-service.mjs';
import { createLinearLevelService } from './linear-level-service.mjs';
import { createOpenServerBoxService } from './open-server-box-service.mjs';
import { createGrowthTargetService } from './growth-target-service.mjs';
import { createTaskAwardService } from './task-award-service.mjs';
import { createCareerLifeService } from './career-life-service.mjs';
import { createMysteryShopService } from './mystery-shop-service.mjs';
import { createTeamSuggestService } from './team-suggest-service.mjs';
import { createTeamGenreService } from './team-genre-service.mjs';
import { createDestinyService } from './destiny-service.mjs';
import { createEliteMissionService } from './elite-mission-service.mjs';
import { createEliteMissionBattle } from './elite-mission-battle.mjs';
import { createPeakTowerBattle } from './peak-tower-battle.mjs';
import { createPitLordBattle } from './pit-lord-battle.mjs';
import { createSoulTrialBattle } from './soul-trial-battle.mjs';
import { createDreamTrialBattle } from './dream-trial-battle.mjs';
import { createWorldBossBattle } from './world-boss-battle.mjs';
import { createSwapArenaBattle } from './swap-arena-battle.mjs';
import { createPeakTowerService, PEAK_TOWER_MODULE } from './peak-tower-service.mjs';
import { readPeakTowerTables } from '../config/peak-tower-tables.mjs';
import { createSwapArenaService } from './swap-arena-service.mjs';
import { createHunterArenaService } from './hunter-arena-service.mjs';
import { createArenaContestService } from './arena-contest-service.mjs';
import { createPlayMatchService } from './play-match-service.mjs';
import { createOverallMatchService } from './overall-match-service.mjs';
import {
  readSwapArenaTables,
  readHunterArenaTables,
  readArenaContestTables,
  readPlayMatchTables,
  readOverallMatchTables
} from '../config/arena-tables.mjs';
// Card BATTLE-MARTIALCLUB: MartialClubCmd 84401 / 84404-84426.
import { MARTIAL_CLUB_MODULE_ID, MARTIAL_CLUB_REQUEST_SCHEMAS, createMartialClubService, isEtfRequest as isMartialClubEtfRequest } from './martial-club-service.mjs';
import { readMartialClubTables } from '../config/martial-club-tables.mjs';
// Card BATTLE-MARTIALCLUBACT: MartialClubActCmd 84431-84432.
import { createMartialClubActService } from './martial-club-act-service.mjs';
import { TOURNAMENT_MODULE_ID, TOURNAMENT_PROTOBUF_COMMANDS, createTournamentService } from './tournament-service.mjs';
import { readMartialClubActTables } from '../config/martial-club-act-tables.mjs';
import { readMatchPvpTables } from '../config/match-pvp-tables.mjs';
// Card BATTLE-TOPARENA: TopArenaCmd 98500 98505 98526-98532 98560-98565 98580-98583 98590 98601-98602.
import { TOP_ARENA_PROTOBUF_COMMANDS, createTopArenaService } from './top-arena-service.mjs';
import { readTopArenaTables } from '../config/top-arena-tables.mjs';
import { createGeneralDungeonService } from './general-dungeon-service.mjs';
import { readGeneralDungeonTables } from '../config/general-dungeon-tables.mjs';
import { createFameHallService } from './fame-hall-service.mjs';
import { createFameHallBattle } from './fame-hall-battle.mjs';
import { createWorldBossService, WORLD_BOSS_FEATURE_ID } from './world-boss-service.mjs';
import { createPitLordService, PIT_LORD_MODULE_ID } from './pit-lord-service.mjs';
import { createRedCliffService } from './red-cliff-service.mjs';
import { readRedCliffTables } from '../config/dungeon-activity-tables.mjs';
import { createTowerDefenseService } from './tower-defense-service.mjs';
import { readTowerDefenseTables } from '../config/dungeon-activity-tables.mjs';
import { createSoulTrialService, SOUL_TRIAL_MODULE_ID } from './soul-trial-service.mjs';
import { createScarletTrialService } from './scarlet-trial-service.mjs';
import { readSoulTrialTables, readScarletTrialTables } from '../config/dungeon-activity-tables.mjs';
import { createCampTowerService } from './camp-tower-service.mjs';
import { createDestinyPveService, corridorWindow } from './destiny-pve-service.mjs';
import { exploreFight, isExploreFight } from './guild-explore-map.mjs';
import { readCampTowerTables, readDestinyPveTables } from '../config/dungeon-activity-tables.mjs';
import { createTriMatchFightService } from './trimatch-fight-service.mjs';
import { createTriMatchTowerService } from './trimatch-tower-service.mjs';
import { createTriMatchPvpService } from './trimatch-pvp-service.mjs';
import { createTriMatchService, TRI_MATCH_LOGIN_MODULES } from './trimatch-service.mjs';
import { readTriMatchTables } from '../config/trimatch-tables.mjs';
import { readDestinyTables } from '../config/destiny-tables.mjs';
import { createMagicCircleService } from './magic-circle-service.mjs';
import { readMagicCircleTables } from '../config/magic-circle-tables.mjs';
import { createNorseRuneService } from './norse-rune-service.mjs';
import { readNorseRuneTables } from '../config/norse-rune-tables.mjs';
import { createHeroDrawActivityService } from './hero-draw-activity-service.mjs';
import { createFantasyDrawService } from './fantasy-draw-service.mjs';
import { createFantasyEquipmentService } from './fantasy-equipment-service.mjs';
import { createDefaultRelicDrawGroupResolver, createFantasySharedDrawService, fantasyDrawRecruitInfo } from './fantasy-shared-draw-service.mjs';
import { createArtifactDrawPool } from './artifact-draw-pool.mjs';
import { createDemigodDrawPool } from './demigod-draw-pool.mjs';
import { createResidentFantasyDrawPool } from './resident-fantasy-draw-pool.mjs';
import { createArtifactDrawActService } from './artifact-draw-act-service.mjs';
import { loadFantasyActTables } from './fantasy-act-tables.mjs';
import { createDemigodActService } from './demigod-act-service.mjs';
import { createFantasyEquipActService } from './fantasy-equip-act-service.mjs';
import { mergeRelicLoginContainer, RELIC_ACTIVITY_LOGIN_MODULE_ID } from './relic-divine-login.mjs';
import { createWishTreasureService } from './wish-treasure-service.mjs';
import { createWishTreeService } from './wish-tree-service.mjs';
import { createWeekHuntService } from './week-hunt-service.mjs';
import { createFirstRechargeService } from './first-recharge-service.mjs';
import { createRechargeBonusService } from './recharge-bonus-service.mjs';
import { createLineFirstRechargeService, LINE_FIRST_RECHARGE_FEATURE_ID, LINE_FIRST_RECHARGE_SECTION } from './line-first-recharge-service.mjs';
import { createRechargeRebateResetService } from './recharge-rebate-reset-service.mjs';
import { createRechargeExtraAwardService } from './recharge-extra-award-service.mjs';
import { createTimeTempleService } from './time-temple-service.mjs';
import { createBenefitCommerceService } from './benefit-commerce-service.mjs';
import {
  createGuideService,
  GUIDE_LOGIN_MODULE_ID,
  saveGuideProcesses,
  projectGuideLoginModule
} from './guide-service.mjs';
import { createRoleService } from './role-service.mjs';
import { createStoryService } from './story-service.mjs';
import { createCdkeyService } from './cdkey-service.mjs';
import { createActFrameService } from './act-frame-service.mjs';
import { createSkinService } from './skin-service.mjs';
import { FASHION_LOGIN_MODULE_ID, projectFashionLoginModule } from './fashion-login.mjs';
import { readGuideAwards } from '../config/guide-awards.mjs';
import { roleLoginDayCount } from './recharge-rules.mjs';
import { GameFrameDecoder, encodeGameFrame, isInitialVerifyPayload } from '../game-framing.mjs';
import { createServerHandshakeChallenge, LOCAL_AES_PROFILE } from '../game-handshake.mjs';
import { parseActivityCalendarTimestamp } from '../config/activity-calendar-config.mjs';
import { relocateLaunchActivityWindows } from './launch-profile.mjs';
import { fileURLToPath } from 'node:url';
import { readJsonAsset, tableAsset } from '../assets.mjs';
import { createNewAccountModules, readStarterConfig, repairCapturedLoginModules } from './new-account-state.mjs';

export { encodeEtf, decodeEtf, binary, revive, loadGameSchemas } from '../protocol/game-codec.mjs';
export const DEFAULT_MAX_CONNECTIONS = 8;
const responseTiming = channel('fate-covenant.gateway.response');
let cachedDefaultStarterConfig;
const capturedModulesTemplateCache = new Map();

function getDefaultStarterConfig() {
  if (!process.env.FC_ASSET_ROOT && cachedDefaultStarterConfig) return cachedDefaultStarterConfig;
  const parsed = readStarterConfig(readJsonAsset(tableAsset('RoleTable.data.lua.json')).tables);
  if (!process.env.FC_ASSET_ROOT) cachedDefaultStarterConfig = parsed;
  return parsed;
}

function readCapturedModuleEntries(capturePath) {
  const resolved = capturePath instanceof URL ? fileURLToPath(capturePath) : path.resolve(String(capturePath));
  const stat = fs.statSync(resolved);
  const cached = capturedModulesTemplateCache.get(resolved);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return JSON.parse(cached.entriesJson);
  }
  const capture = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  const template = capture.privateFlows.find(x => x.messageId === 'game:tcp-69:s2c:103')?.decoded;
  if (!template || template[0] !== 1) throw new Error('Verified login structure missing');
  const entriesJson = JSON.stringify(template[2].value);
  capturedModulesTemplateCache.set(resolved, { mtimeMs: stat.mtimeMs, size: stat.size, entriesJson });
  return JSON.parse(entriesJson);
}

export function createLocalGame({
  databasePath,
  statePath,
  capturePath,
  verifySession,
  resolveSession,
  serverOpenedAt,
  serverId = 1,
  serverName = 'Local Server',
  roleId = 100001,
  roleName = 'Local Adventurer',
  launchProfileId = null,
  activityWindowAnchor = null,
  activityReferenceOpenedAt = null,
  activityMode = 'schedule',
  activityWindowPolicy = activityMode === 'all-open' ? 'rebase' : 'absolute',
  skinActivityRotation = false,
  currentFishingActivityId,
  currentArtifactActivityId,
  currentDemigodActivityId,
  currentFantasyActivityId,
  relicDrawGroupResolver,
  sprintPreview = false,
  localWallet = false,
  emptyRealm = false,
  missionFightPlayback = false,
  eliteEnemies = null,
  martialClubRoster = null,
  tournamentRoster = null,
  seedInitialGuild = false,
  guideAwards = readGuideAwards(),
  veteranAccountIds = [],
  maxConnections = DEFAULT_MAX_CONNECTIONS,
  now = Date.now,
  random = Math.random,
  logger = () => {}
}) {
  const codec = createGameCodec(), { root, pack, unpack } = codec;
  const requestType = root.lookupType('pb_c2s');
  const clock = () => Number(now());
  const openedAt = serverOpenedAt == null ? null : parseActivityCalendarTimestamp(serverOpenedAt, 'serverOpenedAt');
  const anchor = activityWindowAnchor == null
    ? null
    : parseActivityCalendarTimestamp(activityWindowAnchor, 'activityWindowAnchor');
  const referenceOpenedAt = activityReferenceOpenedAt == null
    ? null
    : parseActivityCalendarTimestamp(activityReferenceOpenedAt, 'activityReferenceOpenedAt');
  if (!['absolute', 'rebase'].includes(activityWindowPolicy)) {
    throw new Error('activityWindowPolicy must be absolute or rebase');
  }
  if (!Number.isSafeInteger(serverId) || serverId <= 0) throw new Error('serverId must be a positive integer');
  if (!Number.isSafeInteger(roleId) || roleId <= 0) throw new Error('roleId must be a positive integer');
  if (!Number.isSafeInteger(maxConnections) || maxConnections <= 0) {
    throw new Error('maxConnections must be a positive integer');
  }
  if (resolveSession !== undefined && typeof resolveSession !== 'function') throw new TypeError('resolveSession must be a function');
  if (typeof serverName !== 'string' || !serverName.trim()) throw new Error('serverName must be nonempty');
  if (typeof roleName !== 'string' || !roleName.trim()) throw new Error('roleName must be nonempty');
  if (launchProfileId != null && activityWindowPolicy === 'rebase' && activityWindowAnchor == null) {
    throw new Error('rebase launch profiles require activityWindowAnchor');
  }
  if (launchProfileId != null && (typeof launchProfileId !== 'string' || !launchProfileId.trim() || openedAt == null)) {
    throw new Error('A named launch profile requires a launchProfileId and serverOpenedAt');
  }
  const persistedLaunchProfile = launchProfileId == null ? null : Object.freeze({
    roleId,
    serverId,
    serverName,
    roleName,
    launchProfileId,
    activityWindowAnchor: anchor,
    serverOpenedAt: openedAt,
    emptyRealm: emptyRealm === true
  });
  const starterConfig = getDefaultStarterConfig();
  function capturedModules() {
    return new Map(readCapturedModuleEntries(capturePath));
  }
  function seed({ freshAccount = false } = {}) {
    let modules = capturedModules();
    if (persistedLaunchProfile && activityWindowPolicy === 'rebase') modules = relocateLaunchActivityWindows({
      modules,
      codec,
      activityWindowAnchor: persistedLaunchProfile.activityWindowAnchor,
      serverOpenedAt: persistedLaunchProfile.serverOpenedAt
    }).modules;
    let rolePb;
    let lineups = null;
    if (freshAccount) {
      const fresh = createNewAccountModules({ modules, codec, roleName, starter: starterConfig, now: clock() });
      modules = fresh.modules;
      rolePb = fresh.rolePb;
      lineups = fresh.lineups;
    } else {
      const role = unpack('to_client_role_info', rawBinary(modules.get(2)));
      role.nick_name = Buffer.from(roleName);
      role.res = { changes: [] };
      rolePb = pack('to_client_role_info', role).toString('base64');
    }
    return { version: 1, roleId, serverId,
      createdAt: freshAccount ? Math.floor(clock() / 1000) : persistedLaunchProfile ? openedAt : Math.floor(clock() / 1000) - 86400,
      seedSource: freshAccount ? 'new-account starter state derived from the structural login fixture' : 'offline captured early-game structural fixture; independent local test save',
      ...(openedAt == null ? {} : { serverOpenedAt: openedAt }),
      ...(persistedLaunchProfile ?? {}),
      modules: { value: [...modules.entries()], improper: false },
      rolePb, guides: {}, lineups };
  }
  const eventBus = createEventBus({ now: clock, logger });
  const store = createGameStore({
    databasePath: databasePath ?? path.join(path.dirname(statePath), 'game.local-only.sqlite'),
    legacyStatePath: statePath,
    seed,
    codec,
    serverOpenedAt: openedAt,
    launchProfile: persistedLaunchProfile,
    eventBus,
    now: clock
  });
  if (store.empty && launchProfileId == null) {
    throw new Error('Empty public realms require a named launch profile');
  }
  if (store.empty && store.hasRoles()) {
    const template = capturedModules();
    const repaired = store.inspect(db => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = repairCapturedLoginModules(db, template, { codec });
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    });
    if (repaired.length) logger({ event: 'captured_login_modules_repaired', modules: repaired });
  }
  const heroTables = readHeroTables(), fantasyEquipTables = readFantasyEquipTables();
  const activityStore = createActivityStore({ store, now: clock });
  const attributePowerCache = createLineupAttributeCache();
  const heroNumbers = createHeroNumbers({
    store, serverId, heroTables, baseAttributeTables: readAttributeTables(), audit: activityStore.audit, now: clock,
    onPublished: () => attributePowerCache.clear()
  });
  const { attributeTables, combatSnapshot } = heroNumbers;
  const tacticsTables = readTacticsTables();
  const tacticsGlobalAttrs = model => collectTacticsBaseValues({ model, codec, tables: tacticsTables });
  const leaderEquipTables = readLeaderEquipTables(), tables = readGameTables();
  const onlineGiftTables = readOnlineGiftTables();
  const fantasyActTables = loadFantasyActTables();
  const relicTables = { ...tables, ...fantasyActTables };
  const explicitOccurrences = activityMode === 'schedule'
    ? [
      ...resolveR1ActivityOccurrences({
        tables,
        serverId,
        serverOpenedAt: openedAt ?? store.serverOpenedAt
      }),
      ...(skinActivityRotation
        ? resolveSkinRotationOccurrences({
          tables,
          serverId,
          serverOpenedAt: openedAt ?? store.serverOpenedAt
        })
        : [])
    ]
    : [];
  let scheduleOperations = null;
  const calendar = createActivityCalendar({
    tables,
    serverOpenedAt: serverOpenedAt ?? store.serverOpenedAt,
    activityReferenceOpenedAt: referenceOpenedAt,
    activityWindowAnchor: anchor,
    activityWindowsAlreadyRebased: activityWindowPolicy === 'rebase' && persistedLaunchProfile != null,
    mode: activityMode,
    windowPolicy: activityWindowPolicy,
    explicitOccurrences,
    operationsSchedule: () => scheduleOperations,
    currentFishingActivityId,
    now: clock
  });
  const secondsClock = () => Math.floor(clock() / 1000);
  const dataDirectory = path.dirname(databasePath ?? statePath);
  if (relicDrawGroupResolver !== undefined && relicDrawGroupResolver !== null && typeof relicDrawGroupResolver !== 'function') {
    throw new Error('relicDrawGroupResolver must be a function');
  }
  const artifactActivityRows = new Map([...tables.Activity.values()]
    .filter(row => Number(row?.func) === 159)
    .map(row => [Number(row.tid), row]));
  const relicActivityOverrides = new Map();
  for (const [kind, value] of [
    ['artifact', currentArtifactActivityId],
    ['demigod', currentDemigodActivityId],
    ['fantasy', currentFantasyActivityId]
  ]) {
    if (value == null) continue;
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id < 1) throw new Error(`Invalid ${kind} activity id`);
    relicActivityOverrides.set(kind, id);
  }

  function parseActivityLogin(model = null) {
    try {
      const entry = model
        ? new Map(model.state.modules.value).get(92)
        : store.readLoginModule(92).module;
      return entry ? unpack('pb_act_login', rawBinary(entry)) : { act_list: [], act_parallel_list: [], act_pause_list: [], act_custom_list: [] };
    } catch (error) {
      logger({ event: 'relic_activity_login_parse_failed', message: error.message });
      return { act_list: [], act_parallel_list: [], act_pause_list: [], act_custom_list: [] };
    }
  }

  function activityStateRows(activity) {
    return [
      ...(activity.act_list ?? []).map(entry => ({ state: entry.state_data, data: entry })),
      ...(activity.act_parallel_list ?? []).flatMap(group => (group.states_data ?? []).map(state => ({ state, data: state })))
    ];
  }

  function stateDataFor(activity, actTid) {
    const id = Number(actTid);
    return activityStateRows(activity).find(row => Number(row.state?.act_id) === id)?.state ?? null;
  }

  function relicActivityConfig(kind, actTid) {
    const id = Number(actTid);
    if (kind === 'artifact') return artifactActivityRows.get(id) ?? null;
    if (kind === 'demigod') return relicTables.DemigodActSchedule?.get(id) ?? null;
    if (kind === 'fantasy') return relicTables.FantasyActSchedule?.get(id) ?? null;
    return null;
  }

  function relicActivityIds(kind) {
    if (kind === 'artifact') return [...artifactActivityRows.keys()].sort((left, right) => right - left);
    if (kind === 'demigod') return [...(relicTables.DemigodActSchedule?.keys() ?? [])].sort((left, right) => right - left);
    if (kind === 'fantasy') return [...(relicTables.FantasyActSchedule?.keys() ?? [])].sort((left, right) => right - left);
    return [];
  }

  function activityKindForId(actTid) {
    const id = Number(actTid);
    if (artifactActivityRows.has(id)) return 'artifact';
    if (relicTables.DemigodActSchedule?.has(id)) return 'demigod';
    if (relicTables.FantasyActSchedule?.has(id)) return 'fantasy';
    return null;
  }

  function activityIsOpen(kind, actTid, model = null, seconds = secondsClock()) {
    const id = Number(actTid);
    const config = relicActivityConfig(kind, id);
    if (!config) return false;
    const activity = parseActivityLogin(model);
    return calendar.isActivityRunning(id, stateDataFor(activity, id), activity, seconds);
  }

  function currentRelicActivityId(kind, model = null, seconds = secondsClock()) {
    const override = relicActivityOverrides.get(kind);
    if (override !== undefined) return override;
    const activity = parseActivityLogin(model);
    const rows = activityStateRows(activity);
    const states = new Map();
    for (const { state } of rows) {
      const id = Number(state?.act_id);
      if (!states.has(id)) states.set(id, state);
    }
    const isOpen = id => relicActivityConfig(kind, id)
      && calendar.isActivityRunning(id, states.get(id) ?? null, activity, seconds);
    const fromLogin = rows.findLast(({ state }) => {
      const id = Number(state?.act_id);
      return activityKindForId(id) === kind && isOpen(id);
    });
    if (fromLogin) return Number(fromLogin.state.act_id);
    return relicActivityIds(kind).find(isOpen) ?? null;
  }

  function relicActivityWindow(actTid) {
    const id = Number(actTid), config = tables.Activity?.get(id);
    if (!config) throw new GameError(5, `Activity ${id} is missing for module 183`);
    const window = activityWindow(
      config,
      calendar.serverOpenedAt,
      calendar.activityReferenceOpenedAt
    );
    if (!window) throw new GameError(5, `Activity ${id} has no reproducible login window`);
    return window;
  }

  function ensureRelicActivityLoginEntry(activity, actTid, seconds) {
    const id = Number(actTid);
    if (!id) return;
    const config = relicActivityConfig(activityKindForId(id), id);
    if (!config) throw new GameError(5, `Activity ${id} is not configured`);
    if (stateDataFor(activity, id)) return;
    const window = relicActivityWindow(id);
    activity.act_list.push({
      state_data: {
        act_id: id,
        cur_state_id: 50,
        history_time: [{ state_id: 50, enter_time: Math.max(Number(window.start), Number(seconds)) }]
      },
      module_login_data: Buffer.alloc(0)
    });
  }

  const heroDrawActivity = createHeroDrawActivityService({ store, codec, tables, heroTables, calendar, now: clock, logger });
  const fantasyDraw = createFantasyDrawService({ store, codec, tables, now: secondsClock });
  let demigodAct, fantasyEquipAct;
  const fantasyEquipment = createFantasyEquipmentService({
    store, codec, tables,
    extraReferences: (model, uid) => [
      ...(demigodAct?.shared.activityReferences(model) ?? []),
      ...(fantasyEquipAct?.shared.activityReferences(model) ?? [])
    ].filter(reference => Number(reference.uid) === Number(uid))
  });
  const artifactDrawAct = createArtifactDrawActService({
    store, codec, tables: relicTables, heroTables, inventory: fantasyEquipment.inventory,
    now: secondsClock, random, logger,
    assertOpen: ({ actTid, seconds, model }) => activityIsOpen('artifact', actTid, model, seconds)
  });
  const dynamicDemigodActivity = { valueOf: () => currentRelicActivityId('demigod') };
  const dynamicFantasyActivity = { valueOf: () => currentRelicActivityId('fantasy') };
  const relicActivityGate = ({ kind, actTid, seconds, model }) => activityIsOpen(kind, actTid, model, seconds);
  demigodAct = createDemigodActService({
    store, codec, tables: relicTables, fantasyTables: fantasyActTables,
    now: secondsClock, activityTid: dynamicDemigodActivity, assertOpen: relicActivityGate,
    marblesRandom: random, logger
  });
  fantasyEquipAct = createFantasyEquipActService({
    store, codec, tables: relicTables, fantasyTables: fantasyActTables,
    now: secondsClock, activityTid: dynamicFantasyActivity, assertOpen: relicActivityGate,
    marblesRandom: random, logger
  });
  const artifactDrawPool = createArtifactDrawPool({
    tables: relicTables, heroTables, random,
    resolveVersion: ({ drawLib, model, seconds }) => {
      const actTid = currentRelicActivityId('artifact', model, seconds);
      const row = actTid ? artifactActivityRows.get(actTid) : null;
      const version = relicTables.ArtifactDrawVersion.get(Number(row?.version));
      return Number(version?.draw_lib) === Number(drawLib) ? version?.tid : null;
    },
    assertOpen: ({ version, model, seconds }) => {
      const actTid = currentRelicActivityId('artifact', model, seconds);
      const row = actTid ? artifactActivityRows.get(actTid) : null;
      return Number(row?.version) === Number(version?.tid) && activityIsOpen('artifact', actTid, model, seconds);
    }
  });
  const activeRelicDrawGroupResolver = relicDrawGroupResolver === undefined
    ? createDefaultRelicDrawGroupResolver({ tables: relicTables, heroTables })
    : relicDrawGroupResolver;
  const demigodDrawPool = createDemigodDrawPool({
    tables: relicTables, heroTables, inventory: fantasyEquipment.inventory, codec, random,
    ...(activeRelicDrawGroupResolver ? {
      resolveGroup: (groupId, context) => activeRelicDrawGroupResolver({
        kind: 'demigod',
        groupId: Number(groupId),
        tables: relicTables,
        ...(context ?? {})
      })
    } : {}),
    resolveVersion: ({ drawLib, model, seconds }) => {
      const actTid = currentRelicActivityId('demigod', model, seconds);
      const row = actTid ? relicTables.DemigodActSchedule?.get(actTid) : null;
      const version = relicTables.DemigodDraw.get(Number(row?.version));
      return Number(version?.draw_lib) === Number(drawLib) ? version?.tid : null;
    },
    assertOpen: ({ version, model, seconds }) => {
      const actTid = currentRelicActivityId('demigod', model, seconds);
      const row = actTid ? relicTables.DemigodActSchedule?.get(actTid) : null;
      return Number(row?.version) === Number(version?.tid) && activityIsOpen('demigod', actTid, model, seconds);
    }
  });
  const residentFantasyDrawPool = createResidentFantasyDrawPool({
    tables: relicTables, heroTables, inventory: fantasyEquipment.inventory, codec, random,
    ...(activeRelicDrawGroupResolver ? {
      resolveGroup: (groupId, context) => activeRelicDrawGroupResolver({
        kind: 'resident_fantasy',
        groupId: Number(groupId),
        tables: relicTables,
        ...(context ?? {})
      })
    } : {}),
    pickWish: ({ wishList }) => {
      if (!Array.isArray(wishList) || !wishList.length) return null;
      const sample = Number(random());
      const index = sample >= 0 && sample < 1
        ? Math.min(wishList.length - 1, Math.floor(sample * wishList.length))
        : 0;
      return wishList[index];
    },
    assertOpen: () => true
  });
  const fantasySharedDraw = createFantasySharedDrawService({
    store, codec, now: secondsClock,
    pools: [artifactDrawPool, demigodDrawPool, residentFantasyDrawPool],
    onDraw: (model, detail) => {
      const pushEvents = [];
      if (detail.pool === 'artifact') {
        artifactDrawAct.onFantasyDraw(model, { ...detail, version: detail.event?.version });
        const drawConfig = heroTables.Draw.get(Number(detail.event?.drawLib));
        const guarantee = heroTables.Guaranteed.get(Number(drawConfig?.guaranteed));
        const pushValue = {
          wish_tid: 0,
          normal_guarantee_times: Number(guarantee?.guaranteed_num ?? 0),
          guarantee_progress: Number(detail.poolState?.guaranteed_count ?? 0),
          all_guarantee_times: Number(detail.poolState?.total_draw_count ?? 0)
        };
        pushEvents.push({ kind: 'fantasy_act_draw_update', pushType: 7001, schema: 'pb_fantasy_equip_act_draw', value: pushValue, data: codec.pack('pb_fantasy_equip_act_draw', pushValue) });
      } else if (detail.pool === 'demigod') {
        const draw = demigodAct.recordDraw(model, { count: detail.count }, detail.event?.version);
        const pushValue = {
          draw_num: Number(draw.draw_num ?? 0),
          wish_list: Array.isArray(draw.wish_list) ? draw.wish_list : [],
          version_draw_num: String(draw.version_draw_num ?? '0')
        };
        pushEvents.push({ kind: 'demigod_act_draw_update', pushType: 9160, schema: 'pb_demigod_act_draw_back', value: pushValue, data: codec.pack('pb_demigod_act_draw_back', pushValue) });
      } else if (detail.pool === 'resident_fantasy') {
        const fantasyActId = currentRelicActivityId('fantasy', model, detail.seconds);
        if (fantasyActId) fantasyEquipAct.recordDraw(model, { count: detail.count }, fantasyActId);
      }
      return { pushEvents };
    }
  });
  const petActivity = createPetActivityService({ store, codec, tables, calendar, now: clock, logger });
  const premiumAct = createPremiumActService({
    store, codec, tables, premiumTables: readPremiumActTables(), calendar, now: clock, logger
  });
  // Group-buy owns both gated group rewards and the cash skin SKUs in the
  // same ActivityTable version. Create it before the wallet so product lists,
  // closed-activity checks and recharge flags use the same live state.
  const groupBuyAct=createGroupBuyActService({store,codec,tables,groupBuyTables:readGroupBuyActTables(),calendar,now:clock,logger});
  const buySkinAct=createBuySkinActService({store,codec,tables,calendar,now:clock,logger});
  const destinyPveTables = readDestinyPveTables();
  function demigodShopPeriod(nowSec) {
    const demigodActId = currentRelicActivityId('demigod', null, nowSec);
    if (!demigodActId) return null;
    const actRow = tables.Activity?.get?.(Number(demigodActId));
    const version = Number(actRow?.version ?? 0);
    if (!Number.isSafeInteger(version) || version <= 0) return null;
    const shopRow = tables.DemigodShop?.get?.(version);
    const shopItemCurrency = Number(shopRow?.shop_item ?? 0);
    if (!Number.isSafeInteger(shopItemCurrency) || shopItemCurrency <= 0) return null;
    let itemLib = 1;
    if (shopItemCurrency === 3601900) itemLib = 1;
    else if (shopItemCurrency === 6911900) itemLib = 7;
    else if (shopItemCurrency === 6831900) itemLib = 2;
    else {
      // Fallback: pick first Shop 502 lib matching shopItemCurrency
      for (const item of tables.ShopItem?.values?.() ?? []) {
        if (Math.floor(Number(item.tid) / 10000000) !== 502) continue;
        if (Number(item.currency_type) === shopItemCurrency) {
          itemLib = Math.floor((Number(item.tid) % 10000000) / 100000);
          break;
        }
      }
    }
    const win = activityWindow(actRow, calendar.serverOpenedAt, calendar.activityReferenceOpenedAt);
    return {
      period: version,
      itemLib,
      deadlineTime: Number(win?.end ?? (nowSec + 7 * 86400)),
      actId: 0,
      cycleKey: Number(win?.start ?? (Math.floor(nowSec / 86400) * 86400))
    };
  }
  const shop = createShopService({
    store,
    codec,
    tables,
    now: clock,
    logger,
    fallbackShopInfo: shopId => petActivity.queryShops([shopId])[0],
    periodResolver: (shopId, nowSec) => {
      if (Number(shopId) === 534) {
        const period = corridorWindow(nowSec, calendar.serverOpenedAt);
        if (!period) return { inactive: true };
        const version = Number(tables.Activity?.get?.(Number(period.id))?.version ?? 4) || 4;
        const shopLib = Number(destinyPveTables.acts?.get?.(version)?.shop_lib ?? 5340001);
        const itemLib = shopLib >= 5340000 ? (shopLib % 10000) : 1;
        return { period: version, itemLib, deadlineTime: period.end, actId: 0, cycleKey: period.start };
      }
      if (Number(shopId) === 502) {
        return demigodShopPeriod(nowSec) ?? { inactive: true };
      }
      return null;
    }
  });
  const wishTreasure = createWishTreasureService({ store, codec, tables, calendar, now: clock, logger });
  const wishTree = createWishTreeService({ store, codec, tables, now: clock, logger });
  const weekHunt = createWeekHuntService({ store, codec, tables, now: clock });
  const firstRecharge = createFirstRechargeService({ store, codec, tables, now: clock, logger });
  const onlineGift = createOnlineGiftService({
    store, codec, tables: onlineGiftTables, gameTables: tables,
    serverOpenedAt: calendar.serverOpenedAt, now: clock, logger
  });
  const rechargeBonus = createRechargeBonusService({ store, codec, tables, calendar, now: clock, logger });
  const lineFirstRecharge = createLineFirstRechargeService({ store, codec, tables, now: clock, logger });
  if (store.empty) lineFirstRecharge.repairExistingWindows();
  const rechargeRebateReset = createRechargeRebateResetService({ store, codec, tables, calendar, now: clock, logger });
  const rechargeExtraAward = createRechargeExtraAwardService({ codec, tables, logger });
  const progression = createHeroProgression({ store, codec, tables: heroTables });
  const heroExtra = createHeroExtraService({ store, codec, tables, heroTables, now: clock, random, logger });
  // HERO-HERO residual commands are split by subsystem; each module owns the
  // decoding of its own type list so the dispatch stays one branch.
  const heroDevelop = createHeroDevelopService({ store, codec, tables, heroTables, now: clock, logger });
  const heroBond = createHeroBondService({ store, codec, tables, heroTables, now: clock, logger });
  const heroSupport = createHeroSupportService({ store, codec, tables, heroTables, now: clock, logger });
  const heroRent = createHeroRentService({ store, codec, tables, heroTables, attributeTables, now: clock, logger });
  const heroLease = createHeroLeaseService({ store, codec, heroTables, now: clock, logger });
  const leaserStarUp = createLeaserStarUpService({
    store, codec, heroTables, resourceTables: tables, now: clock, logger
  });
  const campHalo = createCampHaloService({ store, codec, logger });
  const combatPower = createCombatPowerService({ store, codec, gameTables: tables, logger });
  const preLineupPower = createPreLineupPowerService({
    store, codec, heroTables, attributeTables, globalAttrsForModel: tacticsGlobalAttrs, logger
  });
  const heroBlazon = createHeroBlazonService({ store, codec, logger });
  const heroIntimacy = createHeroIntimacyService({
    store,
    codec,
    heroTables,
    tables,
    intimacyTables: readFavourIntimacyTables(),
    now: () => Math.floor(clock() / 1000),
    logger
  });
  const tactics = createTacticsService({
    store, codec, tables: tacticsTables, resourceTables: tables, now: clock, logger
  });
  const heroLegend = createHeroLegendService({ store, codec, heroTables, logger });
  const heroCommandServices = [heroDevelop, heroBond, heroSupport, heroRent, heroLease, leaserStarUp, campHalo, combatPower, preLineupPower, heroBlazon, heroIntimacy, tactics, heroLegend];
  const linearLevel = createLinearLevelService({ store, codec, gameTables: tables, logger });
  const openServerBox = createOpenServerBoxService({
    store,
    codec,
    gameTables: tables,
    serverOpenedAt: openedAt ?? store.serverOpenedAt,
    activityReferenceOpenedAt: referenceOpenedAt,
    now: clock,
    logger
  });
  const growthTarget = createGrowthTargetService({
    store,
    codec,
    gameTables: tables,
    serverOpenedAt: openedAt ?? store.serverOpenedAt,
    activityReferenceOpenedAt: referenceOpenedAt,
    now: clock,
    logger
  });
  const taskAward = createTaskAwardService({
    store,
    codec,
    gameTables: tables,
    serverOpenedAt: openedAt ?? store.serverOpenedAt,
    activityReferenceOpenedAt: referenceOpenedAt,
    now: clock,
    logger
  });
  const careerLife = createCareerLifeService({ store, codec, logger });
  const mysteryShop = createMysteryShopService({ store, codec, gameTables: tables, now: clock, logger });
  const itemCommandServices = [linearLevel, openServerBox, growthTarget, taskAward, careerLife, mysteryShop];
  const heroMastery = createHeroMasteryService({ store, codec, heroTables });
  const lineups = createLineupService({ store, codec, heroTables });
  const leaderEquip = createLeaderEquipService({ store, codec, tables: leaderEquipTables });
  const equip = createEquipService({ store, codec, tables: readEquipTables() });
  // Block C endgame development: the leader-equipment develop commands share
  // module 175 with the wear command; the remaining families keep their state in
  // login modules 158/534/538/539 or in develop_module_state.
  const elvesService = createElvesService({ store, codec, tables, now: clock });
  const endgameDevelopServices = [
    createLeaderEquipDevelopService({ store, codec, tables: leaderEquipTables }),
    createWarRuneService({ store, codec, now: clock, random }),
    createMuseumService({ store, codec, now: clock }),
    createPetService({ store, codec, now: clock }),
    createTreasureService({ store, codec }),
    elvesService,
    createElvesBeadService({ store, codec, now: clock }),
    createDevelopExtraService({ store, codec, now: clock })
  ];
  // ArtifactCmd 37060-37075 also normalizes historical module 50 grant rows.
  const artifact = createArtifactService({ store, codec, gameTables: tables, now: clock, logger });
  const relic = createRelicService({ store, codec, tables: readRelicTables(), resourceTables: tables, random, now });
  const cabin = createCabinService({ store, codec, heroTables });
  const intelli = createIntelliService({ store, codec, gameTables: tables, now: clock, logger });
  const houseAssistant = createHouseAssistantService({
    store,
    codec,
    gameTables: tables,
    tables: readHouseAssistantTables(),
    now: clock
  });
  const hookService = createHookService({
    store,
    codec,
    gameTables: tables,
    peakTowerLayer: roleId => peakTower.state(roleId).layer,
    now: clock,
    logger
  });
  const assistant = createAssistantService({
    store,
    codec,
    tables: readAssistantTables(),
    customHandlers: {
      8: () => {
        const roleId = store.read().state.roleId;
        const ptState = peakTower.state(roleId);
        return codec.pack('pb_peak_tower_assistant_back', {
          peak_tower_data: { layer: Number(ptState?.layer ?? 0) },
          res_list: [],
          is_stop: true
        });
      },
      10: () => {
        try {
          return hookService.fastGather({ type: 10, count: 1 }).data;
        } catch (error) {
          if (error instanceof GameError && (error.code === 301 || error.code === 305)) {
            return codec.pack('pb_hook_fast_rsp', {
              res_changes: { changes: [], is_overflow: false },
              hooks: []
            });
          }
          throw error;
        }
      },
      53: () => codec.pack('pb_camp_tower_assist_fight_back', {
        fight_data_list: [],
        linear_levels: []
      })
    },
    now: clock,
    logger
  });
  const ranks = createRankService({ codec, store, heroTables, attributeTables, globalAttrsForModel: tacticsGlobalAttrs, now: clock, logger });
  const rankAchieve = createRankAchieveService({
    store, codec, tables: readRankAchieveTables(), resourceTables: tables, now: clock, logger
  });
  const firstWeekGoal = createFirstWeekGoalService({
    store, codec, gameTables: tables, serverOpenedAt: calendar.serverOpenedAt,
    activityReferenceOpenedAt: calendar.activityReferenceOpenedAt, now: clock, logger,
    peakTowerLayer: roleId => peakTower.state(roleId).layer,
    canAccess: () => calendar.mode === 'all-open' || features.openIds().has(FIRST_WEEK_GOAL_FEATURE_ID),
    isPaused: (actId, at) => {
      const override = activityStore.activeOverride(store.serverId, actId, Math.floor(at / 1000));
      return override?.kind === 'pause' || override?.kind === 'force_close';
    }
  });
  const growthRoad = createGrowthRoadService({
    store, codec, gameTables: tables, serverOpenedAt: calendar.serverOpenedAt,
    activityReferenceOpenedAt: calendar.activityReferenceOpenedAt, now: clock, logger
  });
  // ITEM-FUNCTIONMANUAL (FunctionManualCmd 82301) and ITEM-TASKACTIVITY
  // (TaskActivityCmd 105701). The handbook reads the client's FunctionManualTable
  // rows; the task activity rides on ActFrame type 1003 and keeps its finished
  // task list in its own SQLite table.
  const functionManual = createFunctionManualService({
    store, codec, tables: readFunctionManualTables(), gameTables: tables, now: clock, logger
  });
  // FriendCmd 20001-20013. The login module slot for res_friend_login is not
  // recovered, so it stays out of the login container until the owner wires it.
  const friend = createFriendService({
    store, codec, serverOpenedAt: calendar.serverOpenedAt, now: clock, logger
  });
  // MsgCmd 10501-10511. ETF requests are decoded by Connection.EncodeErl; 10501
  // and 10510 carry protobuf pb_req_send_msg on the same envelope.
  const message = createMessageService({
    store, codec, serverOpenedAt: calendar.serverOpenedAt, now: clock, logger
  });
  const chat = createChatService({ store, codec, now: clock, logger });
  // Guild commands beyond the roster set: GuildCmd 21001-21031, GuildDataCmd
  // 171 and GuildActiveCmd 85501-85505 share module 24 with guild-roster.
  const guildSociety = createGuildSocietyService({
    store, codec, tables, serverOpenedAt: calendar.serverOpenedAt, now: clock, logger
  });
  // Social/community family: SupportCmd 46001-46002, map 75001-75005,
  // hero comments 76601-76605, relations 77501-77503, 77601, 79201, 84701.
  const community = createSocialCommunityService({
    store, codec, serverOpenedAt: calendar.serverOpenedAt, now: clock, logger
  });
  // Guild activity commands: red envelope 83101-83108, trial 83401-83411,
  // explore 89301-89352, guild war 90001-90016, duel 90701-90707, racing 91201-91209.
  const guildActivity = createGuildActivityService({
    store, codec, tables, serverOpenedAt: calendar.serverOpenedAt, now: clock, logger
  });
  // Server-scoped FunOpen overrides live in SQLite so an emergency close or a
  // scheduled open survives restarts and is shared by every role on the realm.
  const featureOverrides = createFeatureOverrideStore({ store });
  const features = createFeatureService({
    store,
    codec,
    sprintPreview,
    rules: loadFunOpenRules(),
    overrides: serverId => featureOverrides.activeFor(serverId),
    extraForOpen(funId, model, db) {
      if (funId === LEADER_EQUIP_FEATURE_ID) {
        const bytes = leaderEquipModuleBytes(model);
        return bytes.length ? [{ flag: funId, data: bytes }] : [];
      }
      if (funId === WORLD_BOSS_FEATURE_ID) {
        const synced = worldBoss.synchronizeModel(model, db);
        return synced?.serverBytes?.length ? [{ flag: funId, data: synced.serverBytes }] : [];
      }
      if (funId === ELVES_FEATURE_ID) {
        const synced = elvesService.ensureStarterElf(model, db);
        return synced?.bytes?.length ? [{ flag: funId, data: synced.bytes }] : [];
      }
      if (funId !== LINE_FIRST_RECHARGE_FEATURE_ID) return [];
      const { info, group } = lineFirstRecharge.synchronizeModel(model, db);
      return group ? [{ flag: funId, data: codec.pack('pb_line_first_recharge', info) }] : [];
    },
    context: ({ model }) => ({
      serverOpenTime: calendar.serverOpenedAt,
      serverDay: serverDayNumber(calendar.serverOpenedAt, Math.floor(clock() / 1000)),
      createDay: Math.max(1, Math.floor((Math.floor(clock() / 1000) - Number(model.role.create_time ?? 0)) / 86400) + 1)
    }),
    logger
  });
  const canOperateScheduled = (actId, at) => {
    const funId = calendar.managedFeatureId(actId);
    return calendar.isActivityRunning(actId, null, null, at) && (funId <= 0 || features.openIds().has(funId));
  };
  const canAccessBenefitActivity = (actId, at) => {
    if (calendar.mode === 'all-open') return true;
    if (!canOperateScheduled(actId, at)) return false;
    const override = activityStore.activeOverride(store.serverId, actId, at);
    return activityRuntime.evaluate(actId, at, { override }).visible;
  };
  // The catalog is the 1407-command client registry recovered from Cmd.lua and
  // confirmed by the route probe. Startup fails if the shipped asset is short
  // or duplicated; gate rules are empty until the client command -> function
  // map (E9-2) is recovered, so existing behaviour is unchanged.
  const commandRegistry = createCommandRegistry({
    catalog: loadCommandCatalog(),
    rules: loadCommandGateRules(process.env.FC_COMMAND_GATE_RULES_PATH ? path.resolve(process.env.FC_COMMAND_GATE_RULES_PATH) : undefined),
    logger
  });
  const commandRegistryHasGates = commandRegistry.coverage().requires > 0;
  const r1FailClosed = createR1FailClosedCommandService({ logger });
  const taskActivity = createTaskActivityService({
    store, codec, tables: readTaskActivityTables(), gameTables: tables, activityStore,
    calendar, canOperateScheduled, now: clock, logger
  });
  const activityOnlineSync = createActivityOnlineSync({ codec, store, activityStore, tables, now: clock, logger });
  const scheduler = createScheduler({ store, now: clock, logger });
  let activitySettlement = null;
  const activityRuntime = createActivityRuntime({
    store, calendar, tables, activityStore, featureService: features, now: clock, logger,
    onSettle: change => {
      activitySettlement.assertCanSettle(change);
      const file = backupSqlite(store, {
        directory: path.join(dataDirectory, 'backups'),
        prefix: `activity-${change.actId}-${change.periodNo}`,
        now: clock
      });
      activitySettlement.settle(change);
      logger({ event: 'activity_settled', ...change, backup: file });
    },
    onStageChanged: change => {
      if (change.baseline !== OPERATIONS_BASELINE) activitySettlement.onStageChanged(change);
      const pushed = activityOnlineSync.projectStageChange(change);
      const bank = diamondBankAct.isBankActivity(change.actId) && calendar.mode === 'schedule';
      if (pushed && (bank || (change.baseline === OPERATIONS_BASELINE && change.to === 'running'))) {
        for (const roleId of subscribers.keys()) {
          if (store.runWithRole(roleId, () => bank
            ? features.openIds().has(calendar.managedFeatureId(change.actId))
            : canOperateScheduled(change.actId, change.at))) {
            publish(pushed.type, pushed.data, roleId);
          }
        }
      } else if (pushed) publish(pushed.type, pushed.data, { kind: 'server' });
      logger({ event: 'activity_stage_online_sync', ...change, pushType: pushed?.type ?? null, pushSource: pushed?.source ?? null });
    }
  });
  scheduler.schedule('activity.tick', secondsClock());
  scheduler.start(job => {
    if (job.key === 'activity.tick') {
      activityRuntime.tick();
      return { nextDueAt: secondsClock() + 60 };
    }
    if (job.key === 'arena_contest.round') {
      arenaContest.tick(mail);
      return { nextDueAt: secondsClock() + 30 };
    }
    if (job.key === 'swap_arena.daily_settle') {
      const settled = swapArena.settleDailyRankAwards(clock());
      return { nextDueAt: settled.nextDueAt };
    }
  });
  const recruit = createRecruitService({
    store,
    codec,
    tables,
    heroTables,
    fantasyEquipTables,
    leaderEquipTables,
    firstRecruitHeroTid: GUIDE_FIRST_RECRUIT_HERO_TID,
    now: () => Math.floor(clock() / 1000),
    onDraw: (model, draw) => heroDrawActivity.recordDraw(model, { ...draw, seconds: Math.floor(draw.seconds) })
  });
  const handbook = createHeroHandbookService({ store, codec, heroTables, tables });
  const guildRoster = createGuildRosterService({
    store, codec, seedLocalGuild: seedInitialGuild, now: () => Math.floor(clock() / 1000)
  });
  const heroFavor = createHeroFavorService({
    store, codec, heroTables, tables, now: () => Math.floor(clock() / 1000)
  });
  const teamSuggest = createTeamSuggestService({ store, codec, tables, heroTables, now: clock });
  const teamGenre = createTeamGenreService({ store, codec, tables, heroTables, calendar, now: clock });
  const destiny = createDestinyService({ store, codec, tables: readDestinyTables() });
  const eliteMission = createEliteMissionService({ store, codec, tables: readGameTables(), logger });
  const peakTower = createPeakTowerService({ store, codec, tables: readPeakTowerTables(), logger, now: clock });
  // A2-ARENA cards share the arena table bundle: BATTLE-SWAPARENA 4031-4040,
  // BATTLE-HUNTERARENA 84001-84011, BATTLE-ARENACONTEST 83301-83315,
  // BATTLE-PLAYMATCH 98900-98901 and BATTLE-OVERALLMATCH 120001.
  const swapArena = createSwapArenaService({ store, codec, tables: readSwapArenaTables(), gameTables: tables, serverOpenedAt: calendar.serverOpenedAt, logger, now: clock });
  const hunterArena = createHunterArenaService({ store, codec, ranks, tables: readHunterArenaTables(), gameTables: tables, serverOpenedAt: calendar.serverOpenedAt, logger, now: clock });
  const arenaContest = createArenaContestService({ store, codec, ranks, combatSnapshot, globalAttrsForModel: tacticsGlobalAttrs, tables: readArenaContestTables(), gameTables: tables, serverOpenedAt: calendar.serverOpenedAt, logger, now: clock });
  const playMatch = createPlayMatchService({ store, codec, tables: readPlayMatchTables(), logger, now: clock });
  const overallMatch = createOverallMatchService({ store, codec, tables: readOverallMatchTables(), logger, now: clock });
  // Card BATTLE-MARTIALCLUB: 84401 / 84404-84426, authoritative state in SQLite.
  const martialClub = createMartialClubService({
    store,
    codec,
    tables: readMartialClubTables(),
    gameTables: tables,
    logger,
    now: clock,
    enemyRoster: martialClubRoster,
    globalAttrsForModel: tacticsGlobalAttrs,
    combatSnapshot
  });
  // Card BATTLE-MARTIALCLUBACT: 84431-84432, awards driven by MartialClubActTable.
  const martialClubAct = createMartialClubActService({ store, codec, tables: readMartialClubActTables(), gameTables: tables, logger, now: clock });
  // Card BATTLE-TOURNAMENT: 88501-88511, MatchPvpTable type 1 (位面锦标赛).
  const tournament = createTournamentService({
    store,
    codec,
    tables: readMatchPvpTables(),
    gameTables: tables,
    logger,
    now: clock,
    enemyRoster: tournamentRoster,
    globalAttrsForModel: tacticsGlobalAttrs,
    combatSnapshot
  });
  // Card BATTLE-TOPARENA: 98500-98602, TopArenaTable local season frame.
  const topArena = createTopArenaService({ store, codec, tables: readTopArenaTables(), gameTables: tables, logger, now: clock });
  const generalDungeon = createGeneralDungeonService({ store, codec, tables: readGeneralDungeonTables(), gameTables: tables, logger, now: clock });
  // BATTLE-FAMEHALL / WORLDBOSS / PITLORD. Fame hall command payload encodings are
  // recovered from FameHallCmd.lua; the boss groups keep their own SQLite state.
  const fameHall = createFameHallService({ store, codec, gameTables: tables, artifact, now: clock, logger });
  const worldBoss = createWorldBossService({ store, codec, gameTables: tables, serverOpenedAt: calendar.serverOpenedAt, now: clock, logger });
  const pitLord = createPitLordService({ store, codec, gameTables: tables, serverOpenedAt: calendar.serverOpenedAt, now: clock, logger });
  // RedCliffCmd 55001-55004. ETF requests; state and claim bits live in the
  // shared dungeon activity tables so a restart keeps progress.
  const redCliff = createRedCliffService({ store, codec, tables: readRedCliffTables(), gameTables: tables, logger, now: clock, random });
  const towerDefense = createTowerDefenseService({ store, codec, tables: readTowerDefenseTables(), gameTables: tables, logger, now: clock });
  const soulTrial = createSoulTrialService({ store, codec, tables: readSoulTrialTables(), gameTables: tables, logger, now: clock });
  const scarletTrial = createScarletTrialService({ store, codec, tables: readScarletTrialTables(), gameTables: tables, logger, now: clock });
  const campTower = createCampTowerService({ store, codec, tables: readCampTowerTables(), gameTables: tables, logger, now: clock });
  const destinyPve = createDestinyPveService({
    store, codec, tables: destinyPveTables, logger, now: clock,
    serverOpenedAt: calendar.serverOpenedAt
  });
  // BATTLE-TRIPLEMATCHFIGHT (115001-115006), BATTLE-TRIMATCHTOWER
  // (119001-119003) and BATTLE-TRIMATCHPVP (121001-121004) share the triple match tables.
  const triMatchTables = readTriMatchTables();
  const triMatch = createTriMatchService({ store, codec, tables: triMatchTables, gameTables: tables, logger, now: clock });
  const triMatchTower = createTriMatchTowerService({ store, codec, tables: triMatchTables, gameTables: tables, logger, now: clock });
  const triMatchFight = createTriMatchFightService({ store, codec, tables: triMatchTables, logger, now: clock });
  const triMatchPvp = createTriMatchPvpService({ store, codec, tables: triMatchTables, gameTables: tables, logger, now: clock });
  const magicCircle = createMagicCircleService({ store, codec, tables: readMagicCircleTables(), now: clock });
  const norseRune = createNorseRuneService({ store, codec, tables: readNorseRuneTables(), random });
  const subscribers=new Map();
  const guildIdForRole = roleId => {
    const model = store.read(Number(roleId));
    const module = new Map(model.state.modules.value).get(24);
    if (!module) return null;
    const login = codec.unpack('pb_res_guild_login', rawBinary(module));
    const guildId = Number(login.guildId ?? 0);
    return Number.isSafeInteger(guildId) && guildId > 0 ? guildId : null;
  };
  const realtimePublisher = createRealtimePublisher({
    subscribers,
    currentRoleId: () => store.currentRoleId(),
    guildIdForRole,
    logger
  });
  const publish = (type, data, target) => realtimePublisher.publish(type, data, target);
  const publishResultPushes = (pushes, fallbackTarget) => {
    for (const pushed of pushes ?? []) {
      publish(pushed?.type, pushed?.data, pushed?.target ?? fallbackTarget);
    }
  };
  const readyPermitFeatureIds = new Set((loadFunOpenRules().rules ?? []).filter(r => r.status === 'ready').map(r => Number(r.funId)));
  const permitLinkedActivityIds = [...new Set([...(tables.PermitBase?.values?.() ?? [])]
    .map(p => Number(p.relation_act ?? 0))
    .filter(id => Number.isSafeInteger(id) && id > 0))];
  function buildPermitSyncContext(model, atSeconds = secondsClock()) {
    const funOpenRaw = new Map(model.state.modules.value).get(3);
    const openIds = funOpenRaw ? openFeatureIds(codec.unpack('res_fun_open_login', rawBinary(funOpenRaw))) : new Set();
    const runningActivityWindows = new Map();
    if (calendar.mode === 'schedule') {
      for (const actId of permitLinkedActivityIds) {
        try {
          const override = activityStore.activeOverride(store.serverId, actId, atSeconds);
          const ev = activityRuntime.evaluate(actId, atSeconds, { override });
          if (ev?.visible === true && ev?.stage === 'running' && ev.window?.start > 0) {
            runningActivityWindows.set(actId, ev.window);
          }
        } catch {}
      }
    }
    return {
      openFeatureIds: openIds,
      readyFeatureIds: readyPermitFeatureIds,
      serverOpenedAt: calendar.serverOpenedAt,
      runningActivityWindows,
      at: atSeconds
    };
  }
  function syncPermitsInModel(model, atSeconds = secondsClock()) {
    const modules = new Map(model.state.modules.value);
    const synced = standardPermit.synchronizeOpenPermits({ modules, ...buildPermitSyncContext(model, atSeconds) });
    if (synced.changed) model.state.modules.value = [...modules];
    return synced;
  }

  eventBus.on('role.levelUp', event => {
    const model = eventBus.currentModel();
    if (!model) throw new Error('role.levelUp fired without a role transaction');
    const added = features.reconcileModel(model);
    if (added.length) syncPermitsInModel(model);
    attributePowerCache.invalidate(event.roleId);
    const notifications = store.inspect(db => features.onlineNotificationsForIds(added, model, db));
    if (notifications.length) {
      eventBus.afterCommit(() => {
        for (const notification of notifications) publish(notification.type, notification.data, { kind: 'role', roleId: event.roleId });
        if (calendar.mode === 'schedule') store.runWithRole(event.roleId, () => {
          const at = secondsClock();
          if (!diamondBankAct.activityIds.some(id => added.includes(calendar.managedFeatureId(id)))) return;
          const bank = diamondBankAct.currentActivity(at);
          if (!bank || !canAccessBenefitActivity(bank.actId, at)) return;
          const periodNo = Math.max(1, serverDayNumber(calendar.serverOpenedAt, bank.start));
          const push = activityOnlineSync.projectStageChange({ actId: bank.actId, periodNo, from: 'closed', to: 'running' });
          if (push) publish(push.type, push.data, { kind: 'role', roleId: event.roleId });
        });
        logger({
          event: 'role_level_up_feature_push', roleId: event.roleId, from: event.from, to: event.to,
          funOpenIds: added, pushTypes: notifications.map(item => item.type), targetRoleId: event.roleId
        });
      });
    }
    logger({ event: 'role_level_up_reconciled', roleId: event.roleId, from: event.from, to: event.to, source: event.source, funOpenIds: added });
  });
  eventBus.on('mission.progress', ({ roleId, previous, completed }) => {
    if (completed <= previous) return;
    const model = eventBus.currentModel();
    const added = features.reconcileModel(model);
    if (!added.length) return;
    syncPermitsInModel(model);
    const notifications = store.inspect(db => features.onlineNotificationsForIds(added, model, db));
    eventBus.afterCommit(() => {
      for (const notification of notifications) publish(notification.type, notification.data, { kind: 'role', roleId });
      if (added.includes(FIRST_WEEK_GOAL_FEATURE_ID)) {
        store.runWithRole(roleId, () => {
          const push = firstWeekGoal.onlineEnterPush(clock());
          if (push) publish(push.type, push.data, { kind: 'role', roleId });
        });
      }
    });
  });
  eventBus.on('countStat.updated', ({ roleId, statTid, expandIds, data }) => {
    if (!data || !Number.isSafeInteger(Number(statTid))) return;
    if (statTid === 21 && !diamondBankAct.hasOpenDeposit(roleId)) return;
    const payload = wrapEtfBinary(codec.pack('pb_count_statics_send_list', {
      data_list: [{ data, expand_id_list: (expandIds ?? []).map(Number), stat_tid: Number(statTid) }]
    }));
    eventBus.afterCommit(() => {
      publish(2000, payload, { kind: 'role', roleId });
    });
  });
  const timeTemple=createTimeTempleService({store,codec,publish});
  const voucher=localWallet?createVoucherService({store,tables,logger}):undefined;
  const mail=createMailService({store,codec,tables,voucher,publish,now:secondsClock,logger});
  swapArena.setMail(mail);
  scheduler.schedule('arena_contest.round', secondsClock());
  scheduler.schedule('swap_arena.daily_settle', swapArena.nextDailySettleAt(clock()));
  activitySettlement=createActivitySettlementService({store,activityStore,mail,families:createDefaultSettlementFamilies(),now:clock,logger});
  const standardPermit=createPermitService({codec,tables,now:secondsClock});
  const monthPermit=createMonthPermitService({codec,tables,calendar});
  const monthPermitRepair=store.hasRoles()
    ? store.transaction((model,db)=>monthPermit.repairLegacyTaskExperience({model,db}))
    : { changed: false, repairs: [] };
  if(monthPermitRepair.changed) logger({event:'month_permit_task_exp_repaired',repairs:monthPermitRepair.repairs.map(({changes,...repair})=>repair)});
  const monthlyCard=createMonthlyCardService({codec,tables,now:secondsClock});
  const monthlyCardRepair=store.hasRoles()
    ? store.transaction(model=>monthlyCard.repairLegacyClaimBits({model}))
    : { changed: false, repaired: [] };
  if(monthlyCardRepair.changed) logger({event:'monthly_card_claim_bits_repaired',cards:monthlyCardRepair.repaired});
  const duplicateHeroRepair=store.hasRoles()
    ? store.transaction(model=>repairLegacyDuplicateHeroCounts(model,tables,codec))
    : { changed: false, repaired: [] };
  if(duplicateHeroRepair.changed) logger({event:'duplicate_hero_counts_repaired',repaired:duplicateHeroRepair.repaired});
  const petElvesInitRepair=store.hasRoles()
    ? store.transaction(model=>repairLegacyPetAndElvesInitStats(model,tables,codec))
    : { changed: false, repairedPets: [], repairedElves: [] };
  if(petElvesInitRepair.changed) logger({event:'pet_elves_init_stats_repaired',repairedPets:petElvesInitRepair.repairedPets,repairedElves:petElvesInitRepair.repairedElves});
  const minigameAct=createMinigameActService({store,codec,tables,minigameTables:readMinigameActTables(),calendar,now:clock,random,logger});
  const upStarGift=createUpStarGiftService({store,codec,tables,upStarTables:readUpStarGiftTables(),calendar,now:clock,logger});
  const hundredDraw=createHundredDrawService({store,codec,tables,calendar,now:clock,random,logger});
  const diamondBankAct=createDiamondBankActService({store,codec,tables,diamondBankTables:readDiamondBankActTables(),calendar,canOperate:canAccessBenefitActivity,now:clock,logger});
  const wallet=localWallet?createWalletService({
    store,codec,tables,voucher,monthPermit,monthlyCard,permitService:standardPermit,publish,logger,petActivity,premiumActivity:premiumAct,heroDrawActivity,groupBuyActivity:groupBuyAct,buySkinActivity:buySkinAct,hundredDrawActivity:hundredDraw,upStarGift,wishTreasure,wishTree,weekHunt,diamondBankActivity:diamondBankAct,demigodActivity:demigodAct,
    serverOpenedAt: calendar.serverOpenedAt,
    rechargeBonus,lineFirstRecharge,rechargeExtraAward,firstWeekGoal,minigameActivity:minigameAct,now:() => Math.floor(clock() / 1000)
  }):undefined;
  const welfare=createWelfareService({store,codec,tables,wallet,calendar,now:clock,logger});
  const benefitCommerce=createBenefitCommerceService({store,codec,tables,calendar,now:clock,logger});
  const vipCityScoreRepair=store.hasRoles()
    ? store.transaction(model=>benefitCommerce.repairVipCityRechargePoints({model}))
    : { changed: false, granted: 0 };
  if(vipCityScoreRepair.changed) logger({event:'vip_city_recharge_points_repaired',granted:vipCityScoreRepair.granted,expectedTotal:vipCityScoreRepair.expectedTotal,ownedAfter:vipCityScoreRepair.ownedAfter});
  const fashionHeadRepair=store.hasRoles()
    ? store.transaction(model=>benefitCommerce.repairFashionFigureHeads({model}))
    : { changed: false, unlocked: [] };
  if(fashionHeadRepair.changed) logger({event:'fashion_figure_heads_repaired',unlocked:fashionHeadRepair.unlocked});
  const actShop=createActShopService({store,codec,tables,actShopTables:readActShopTables(),calendar,now:clock,logger});
  const tasks=createTaskService({store,codec,tables,logger});
  const everyTasks=createEveryTaskService({store,codec,tables,now:clock,logger});
  const sprint=createSprintService({store,codec,tables,calendar,now:clock});
  const itemBox=createItemBoxService({store,codec,tables,heroTables,logger});
  const guide=createGuideService({store,codec,tables,awards:guideAwards,now:clock,logger});
    // Block J role/support services. GM surfaces stay disabled unless the
    // deployment opts in through the environment or role metadata.
    const gmEnabled = () => process.env.FC_ALLOW_GM_COMMANDS === '1' || store.read().state.gmEnabled === true;
    const roleService = createRoleService({
      store, codec, tables, heroTables, attributeTables, now: clock, logger, gmEnabled,
      heroNumberVersion: () => combatSnapshot().version, veteranAccountIds
    });
    const storyService = createStoryService({ store, codec, now: clock, logger });
    const cdkeyService = createCdkeyService({ store, codec, tables, now: clock, logger });
    const actFrameService = createActFrameService({
      store, codec, calendar, tables, now: clock, logger, gmEnabled, canOperateScheduled, firstWeekGoal,
      roleGatedActivity: (actId, at) => calendar.mode === 'schedule' && diamondBankAct.isBankActivity(actId) ? {
        running: canAccessBenefitActivity(actId, at),
        loginData: () => diamondBankAct.stageLoginData(actId, at)
      } : null,
      scheduledLogin: (actId, at) => taskActivity.scheduledTaskLogin(actId, at) ?? actReward.scheduledHeroSignLogin(actId, at)
    });
    const skinService = createSkinService({ store, codec, tables, now: clock, logger });
  const activityRead=createActivityReadService({codec,store,tables,calendar,logger,now:clock,random});
  // BonusDrawCmd 101901/101902/101904. The reward pools come from the shipped
  // BonusDrawTable; the draw command mirrors the client's pool bookkeeping.
  // Module 546 projects the same SQLite state used by the draw commands.
  const bonusDraw=createBonusDrawService({store,codec,tables,now:clock,random,logger});
  // F-block draw activities with recovered table evidence (DRAW-TURNTABLEACT,
  // DRAW-CAPSULETOY draw, DRAW-THREEADMONITION extra draws).
  const drawActivity=createDrawActivityService({store,codec,tables,calendar,peakTowerLayer:roleId=>peakTower.state(roleId).layer,now:clock,random,logger});
  // Fishing reads whose request body is an ETF integer argument (activity id).
  const fishingEtfTypes=new Set([110303,110308,110309]);
  const cms=createCmsService({codec,store,tables,now:clock});
  const guildNationAssist=createGuildNationAssistService({codec,store,now:clock});
  const coopTables=readGuildCoopTables();
  const guildBoss=createGuildBossService({store,codec,tables,heroTables,attributeTables,coopTables,now:clock,logger});
  const guildJoint=createGuildJointService({store,codec,tables,heroTables,attributeTables,coopTables,now:clock,logger});
  const guildRuneStone=createGuildRuneStoneService({store,codec,tables,coopTables,now:clock,logger});
  const guildGvg=createGuildGvgService({store,codec,tables,heroTables,attributeTables,coopTables,now:clock,logger});
  const guildVote=createGuildVoteService({store,codec,tables,coopTables,now:clock,logger});
  const slgMap=createSlgMapService({store,codec,coopTables,now:clock,logger});
  const guildNation=createGuildNationService({store,codec,tables,heroTables,attributeTables,coopTables,now:clock,logger});
  const guildBargain=createGuildBargainService({store,codec,tables,coopTables,now:clock,logger});
  const guildExpedition=createGuildExpeditionService({store,codec,tables,heroTables,attributeTables,coopTables,now:clock,logger});
  const channelEntry=createChannelEntryService({store,codec,coopTables,now:clock,logger});
  const guildHunt=createGuildHuntService({store,codec,tables,coopTables,now:clock,logger});
  const guildCrusade=createGuildCrusadeService({logger});
  const guildAuction=createGuildAuctionService({store,codec,tables,coopTables,now:clock,logger});
  // Mission commands around the journey fight path (meal, stamina exchange and
  // purchase, one-key rewards, chapter pass, boss awards). Dispatch stays in the
  // mission block below and is guarded by supports().
  const missionExtra = createMissionExtraService({ store, codec, now: clock, logger });
  const accRecharge=createAccRechargeService({store,codec,tables,calendar,logger});
  const dragonLandAct=createDragonLandActService({store,codec,tables,dragonLandTables:readDragonLandTables(),calendar,now:clock,logger});
  const freePrivilegeAct=createFreePrivilegeActService({store,codec,tables,freePrivilegeTables:readFreePrivilegeActTables(),calendar,canOperate:canAccessBenefitActivity,monthlyCard,now:clock,logger});
  const slotGameAct=createSlotGameActService({store,codec,tables,slotGameTables:readSlotGameActTables(),calendar,now:clock,random,logger});
  // Festival, sign-in, limited-target and co-op activity commands (#180-#211).
  const actReward=createActRewardService({store,codec,tables,actTables:readActActivityTables(),calendar,canOperateScheduled,now:clock,logger});
  if (activityMode === 'schedule') {
    scheduleOperations = createActivityScheduleOperations({
      store, serverId, calendar, activityStore, now: clock,
      templates: [...taskActivity.schedulingTemplates(), ...actReward.schedulingTemplates()]
    });
  }
  // G2 exploration / mini-game block: puzzle, tile swap, mushroom monster,
  // gopher, tower, spirit courtyard, triple match, matching game, monopoly,
  // dream trial, diamond vein, source point, homeland album, homeland and
  // baking. Rules without shipped evidence fail closed inside the service.
  const explorationAct=createExplorationActService({store,codec,tables,explorationTables:readExplorationActTables(),calendar,now:clock,random,logger});
  // A2-OVERALLPVP: OverallPvpCmd 101101-101130. The cross-server card reads the
  // shipped OverallPvpTable and keeps its own rows; commands that need a real
  // bracket fail closed inside the service.
  const overallPvp=createOverallPvpService({store,codec,tables:readOverallPvpTables(),gameTables:tables,now:clock,logger});
  // 101125/101126/101127 carry protobuf request bodies; the other 27 commands
  // take an Erlang term argument that may be absent.
  const OVERALL_PVP_PB_TYPES=new Set([101125,101126,101127]);
  const hundredAcc=createHundredAccService({store,codec,tables,logger});
  // BATTLE-CORE block: ReportCmd 205/211/212, CommonMapCmd 90601-90603 and
  // StarMissionCmd 89601-89604. Every handler reuses the shared resource,
  // battle and SQLite paths; the type ranges do not overlap any existing
  // dispatch branch, so the ordering constraints of recruit/heroCommandServices
  // and hundredDraw/activityRead stay untouched.
  const battleRecords = createBattleRecordService({ store, codec, logger, now: clock });
  // CommonMapCmd 90601-90603: PetPlay (map_tid=1, 魔灵大陆) persists state in
  // SQLite and syncs login module 160; unsupported map_tids fail closed.
  const commonMap = createCommonMapService({ store, codec, tables: readCommonMapTables(), gameTables: tables, now: clock, logger });
  // StarMission resolves an activity id to its version through ActivityTable
  // (func 81 family) and then reads chapters, thresholds, awards and skill costs
  // from the shipped StarMissionTable.
  const starMission = createStarMissionService({
    store, codec, tables: readStarMissionTables(), activityTables: tables.Activity,
    gameTables: tables, now: clock, logger
  });
  async function loginPayload(onFirstWeekLogin = null) {
    const { state, fishingBenefits } = store.batch(() => {
      const taskLoginRepair = tasks.ensureLoginState();
      if (taskLoginRepair.changed) logger({ event: 'task_login_state_repaired', ...taskLoginRepair });
      const repairedLineups = lineups.ensureLoginState();
      if (repairedLineups.length) logger({ event: 'shared_pre_lineups_repaired', types: repairedLineups });
      recruit.ensureLoginState();
      fantasyDraw.ensureLoginState();
      const fantasyEquipmentRepairs = fantasyEquipment.ensureLoginState();
      if (fantasyEquipmentRepairs?.changed) logger({
        event: 'fantasy_equipment_bless_references_repaired',
        removed: fantasyEquipmentRepairs.removed,
        self: fantasyEquipmentRepairs.self,
        missing: fantasyEquipmentRepairs.missing,
        duplicate: fantasyEquipmentRepairs.duplicate,
        invalid: fantasyEquipmentRepairs.invalid
      });
      const activeFishingBenefits = activityRead.ensureActiveFishingBenefits();
      handbook.ensureLoginState();
      roleService.ensureLoginState();
      ensureMissionBossPassBits({ store, codec });
      heroFavor.ensureLoginState();
      heroExtra.ensureLoginState();
      artifact.ensureLoginState();
      if (guide.restoreTouchCheckpoint()) logger({ event: 'guide_touch_checkpoint_restored' });
      if (guide.restoreSwapArenaGuideCheckpoint()) logger({ event: 'guide_swap_arena_checkpoint_restored' });
      for (const service of heroCommandServices) service.ensureLoginState?.();
      for (const service of itemCommandServices) service.ensureLoginState?.();
      for (const service of endgameDevelopServices) service.ensureLoginState?.();
      teamSuggest.ensureLoginState();
      teamGenre.ensureLoginState();
      wishTreasure.ensureLoginState();
      wishTree.ensureLoginState();
      weekHunt.ensureLoginState();
      destiny.ensureLoginState();
      destinyPve.ensureLoginState(Math.floor(clock() / 1000));
      magicCircle.ensureLoginState();
      guildRoster.ensureLoginState();
      norseRune.ensureLoginState();
      everyTasks.ensureLoginState();
      peakTower.ensureTodayStatistics();
      timeTemple.ensureLoginState();
      cabin.ensureLoginState();
      intelli.ensureLoginState();
      const houseAssistantRepair = houseAssistant.ensureLoginState();
      if (houseAssistantRepair.defaults.length || houseAssistantRepair.expired.length) {
        logger({
          event: 'house_assistant_login_repaired',
          defaults: houseAssistantRepair.defaults,
          expired: houseAssistantRepair.expired,
          restored: houseAssistantRepair.restored
        });
      }
      rechargeBonus.synchronize();
      onlineGift.beginSession();
      rankAchieve.ensureLoginState();
      growthRoad.ensureLoginState(clock());
      if (currentRelicActivityId('demigod')) {
        demigodAct.ensureLoginState();
      }
      store.transaction((model, db) => {
        features.reconcileModel(model);
        lineFirstRecharge.synchronizeModel(model, db);
        const funOpenRaw = new Map(model.state.modules.value).get(3);
        const openIds = funOpenRaw ? openFeatureIds(codec.unpack('res_fun_open_login', rawBinary(funOpenRaw))) : new Set();
        fameHall.synchronizeModel(model, db, { ensureInitialized: openIds.has(1105) || openIds.has(1218) });
        worldBoss.synchronizeModel(model, db);
        if (openIds.has(ELVES_FEATURE_ID)) elvesService.ensureStarterElf(model, db);
        syncPermitsInModel(model);
      });
      return {
        state: store.state(),
        fishingBenefits: activeFishingBenefits
      };
    });
    const loginMilliseconds = clock();
    const loginSeconds = Math.floor(loginMilliseconds / 1000);
    const crossOpenedAt = Number(calendar.serverOpenedAt) || loginSeconds;
    const crossCreateDay = Math.max(1, Math.floor(crossOpenedAt / 86400));
    const singleServerEntry = { server_id: state.serverId, release_time: crossOpenedAt, name: serverName };
    const { storedModules, modules, guildLogin } = store.batch(() => {
      const storedModules = new Map(state.modules.value);
      features.maskLogin(storedModules);
      const modules = new Map(revive({ ...state.modules, value: [...storedModules] }).value);
      if (state.diamondSpendDaily) {
        modules.set(5, binary(pack('pb_currency_data', diamondSpendStatistics(state, codec, gameDayIndex(loginSeconds)))));
      }
      const missionSlots = modules.get(8)?.value;
      if (Array.isArray(missionSlots)) {
        while (missionSlots.length < 4) missionSlots.push(binary(Buffer.alloc(0)));
        const pass_list = store.inspect(db => missionBossPassList(db, state.serverId));
        missionSlots[4] = binary(pack('pb_mission_boss_pass', { pass_list }));
      }
      // Legacy random boxes could grant NPCs. BagpackMgr checks their missing
      // upgrade chip during login. Filter the wire copy and retain the original rows.
      const heroSlot = modules.get(10)?.value?.[0];
      if (heroSlot?.value) {
        const info = unpack('pb_hero_info', heroSlot.value);
        const visible = info.hero_list.filter(hero => {
          const config = heroTables.Hero.get(Number(hero.tid));
          return !(config?.not_in_guide && config.chip === 0);
        });
        if (visible.length !== info.hero_list.length) {
          logger({ event: 'login_npc_templates_filtered', count: info.hero_list.length - visible.length });
          modules.get(10).value[0] = binary(pack('pb_hero_info', { ...info, hero_list: visible }));
        }
      }
      const fashion = modules.get(FASHION_LOGIN_MODULE_ID);
      if (fashion instanceof E.OtpErlangBinary) {
        const data = projectFashionLoginModule(fashion.value, codec);
        if (data !== fashion.value) {
          modules.set(FASHION_LOGIN_MODULE_ID, binary(data));
          logger({ event: 'fashion_login_levels_projected', roleId: state.roleId });
        }
      }
      const elite = storedModules.get(140);
      if (Array.isArray(elite?.value)) {
        modules.set(140, binary(elite.value.length ? rawBinary(elite.value[0]) : Buffer.alloc(0)));
      }
      const taskPayloads = tasks.loginPayloads(storedModules.get(tasks.moduleId));
      modules.set(tasks.moduleId, new E.OtpErlangList(taskPayloads.map(binary), false));
      const ptState = peakTower.state(state.roleId);
      if (ptState?.exists) {
        modules.set(PEAK_TOWER_MODULE, binary(codec.pack('pb_peak_tower_data', peakTower.dataOf(ptState))));
      }
      modules.set(THOUSAND_DRAW_LOGIN_MODULE_ID, binary(drawActivity.thousandDrawLoginPayload(state.roleId)));
      const guideLogin = projectGuideLoginModule({
        entry: storedModules.get(GUIDE_LOGIN_MODULE_ID),
        guides: state.guides,
        codec
      });
      modules.set(GUIDE_LOGIN_MODULE_ID, binary(guideLogin.data));
      if (guideLogin.added || guideLogin.overridden) {
        logger({
          event: 'guide_login_projected',
          added: guideLogin.added,
          overridden: guideLogin.overridden,
          total: guideLogin.total
        });
      }
      if (!storedModules.get(146)?.value?.data?.length) {
        modules.set(146, binary(pack('pb_lineup_hero_server', { day: serverDayNumber(calendar.serverOpenedAt, loginSeconds) })));
      }
      const loginTime = pack('pb_login_time', { last_login: loginSeconds, last_logout: loginSeconds - 1, day_count: roleLoginDayCount(state.createdAt, loginSeconds), create_time: state.createdAt, online_time: 0 });
      modules.set(1, [binary('local-sqlite-v1'), state.roleId, binary(loginTime), state.serverId, calendar.serverOpenedAt, binary(serverName), binary(''), 0]);
      modules.set(2, binary(Buffer.from(state.rolePb, 'base64')));
      const storyLogin = storyService.loginPayload();
      modules.set(88, [storyLogin.tid, binary(storyLogin.payload)]);
      modules.set(173, binary(roleService.loginChannelPush()));
      const rankAchieveLogin = rankAchieve.loginPayload();
      modules.set(rankAchieve.moduleId, [
        binary(rankAchieveLogin.person),
        binary(rankAchieveLogin.server),
        binary(rankAchieveLogin.cross),
        binary(rankAchieveLogin.cross)
      ]);
      modules.set(growthRoad.moduleId, binary(growthRoad.loginPayload(clock())));
      modules.set(functionManual.moduleId, binary(functionManual.loginPayload()));
      overallPvp.ensureLoginState(loginSeconds);
      if (state.lineups) modules.set(9, binary(Buffer.from(state.lineups, 'base64')));
      const guildLogin = unpack('pb_res_guild_login', guildRoster.loginPayload());
      modules.set(GUILD_WAR_LOGIN_MODULE_ID, guildActivity.loginPayloads().map(entry => binary(entry)));
      return { storedModules, modules, guildLogin };
    });
    modules.set(4, (await decodeEtf(await roleService.loginRedDots()))
      .map(entry => binary(Buffer.from(entry.value))));
    const guildModules = await guildActivity.loginModulePayloads();
    if (Number(guildLogin.guildId) && guildLogin.func_data?.length) {
      const functions = await decodeEtf(Buffer.from(guildLogin.func_data, 'base64'));
      if (Array.isArray(functions.value) && functions.value.length >= 4) {
        const active = store.inspect(db => guildActive(db, codec, store.state().roleId, secondsClock()));
        functions.value[1].value = [binary(pack('pb_role_guild_active', active))];
        functions.value[0] = binary(guildModules.get(GUILD_RED_ENVELOPE_LOGIN_MODULE_ID));
        functions.value[3] = binary(guildModules.get(GUILD_EXPLORE_LOGIN_MODULE_ID));
        if (functions.value.length >= 7) {
          functions.value[6] = new E.OtpErlangList(
            guildActivity.guildDuelLoginPayloads().map(entry => binary(entry)),
            false
          );
        }
        if (functions.value.length >= 8) functions.value[7] = binary(guildModules.get(GUILD_RACING_LOGIN_MODULE_ID));
        if (functions.value.length >= 11) {
          functions.value[11] ??= binary(guildNationLogin(codec));
          functions.value[12] = binary(guildModules.get(GUILD_EXPEDITION_LOGIN_MODULE_ID));
        }
        guildLogin.func_data = await encodeEtf(functions);
      }
    }
    modules.set(guildRoster.moduleId, binary(pack('pb_res_guild_login', guildLogin)));
    for (const [moduleId, payload] of guildModules) {
      modules.set(moduleId, Array.isArray(payload) ? payload.map(entry => binary(entry)) : binary(payload));
    }
    let activity;
    try {
      activity = storedModules.get(92)
        ? unpack('pb_act_login', rawBinary(storedModules.get(92)))
        : { act_list: [], act_parallel_list: [], act_pause_list: [], act_custom_list: [] };
    } catch (error) {
      logger({ event: 'activity_login_parse_failed', message: error.message });
      activity = { act_list: [], act_parallel_list: [], act_pause_list: [], act_custom_list: [] };
    }
    const beforeActivityIds = new Set([
      ...(activity.act_list ?? []).map(entry => Number(entry.state_data?.act_id)),
      ...(activity.act_parallel_list ?? []).flatMap(group => (group.states_data ?? []).map(s => Number(s.act_id)))
    ]);
    let firstWeekActivityId = null;
    const schedule = store.batch(() => {
      const triMatchLogin = triMatch.loginPayload(state.roleId);
      modules.set(TRI_MATCH_LOGIN_MODULES.hero, binary(triMatchLogin.hero));
      modules.set(TRI_MATCH_LOGIN_MODULES.equip, binary(triMatchLogin.equip));
      modules.set(TRI_MATCH_LOGIN_MODULES.lineup, binary(triMatchLogin.lineup));
      // Card BATTLE-MARTIALCLUB: login module 123 carries pb_martial_club_role and
      // pb_martial_club_employ_role, the two blocks MartialClubMgr.LoginParse decodes.
      martialClub.ensureLoginState();
      {
        const martialClubLogin = martialClub.loginPayload();
        modules.set(MARTIAL_CLUB_MODULE_ID, [binary(martialClubLogin.role), binary(martialClubLogin.employ)]);
      // Card BATTLE-TOURNAMENT: login module 150 carries one pb_tournament_login block.
        tournament.ensureLoginState();
        modules.set(TOURNAMENT_MODULE_ID, binary(tournament.loginPayload().data));
      }
      modules.set(CAMPSITE_MODULE_ID, binary(cabin.loginPayload()));
      modules.set(HOUSE_ASSISTANT_MODULE_ID, [binary(houseAssistant.loginPayload())]);
      if (mail) modules.set(93, binary(mail.loginPayload(state.roleId)));
      // A2-ARENA login blocks: module 109 SwapArenaMgr (pb_swap_arena_login),
      // module 113 ArenaContestMgr (act, role and last match binaries) and
      // module 121 HunterArenaReqMgr (pb_hunter_arena_login).
      modules.set(109, binary(swapArena.loginPayload()));
      modules.set(113, arenaContest.loginPayloads().map((entry) => binary(entry)));
      modules.set(121, binary(hunterArena.loginPayload()));
      modules.set(commonMap.moduleId, binary(commonMap.loginPayload(state.roleId)));
      modules.set(546, binary(bonusDraw.loginPayload(loginSeconds)));
      modules.set(553, binary(minigameAct.spiritLoginPayload(state.roleId)));
      modules.set(PIT_LORD_MODULE_ID, binary(pitLord.loginPayload(state.roleId)));
      modules.set(SOUL_TRIAL_MODULE_ID, soulTrial.loginPayloads(state.roleId).map(entry => binary(entry)));
      modules.set(554, binary(actReward.onesRewardLoginPayload(state.roleId)));
      modules.set(560, binary(minigameAct.homelandLoginPayload(state.roleId)));
      modules.set(561, binary(minigameAct.homelandAlbumLoginPayload(state.roleId)));
      const baseHookBytes = hookService.loginPayload();
      modules.set(89, binary(minigameAct.homelandHookLoginPayload(state.roleId, baseHookBytes)));
      const appliedSchedule = calendar.applyLoginSchedule(activity, loginSeconds);
      const firstWeekLogin = calendar.mode === 'all-open'
        ? { payload: firstWeekGoal.loginPayload(loginSeconds), activityId: null }
        : firstWeekGoal.synchronizeLogin(activity, loginSeconds);
      firstWeekActivityId = firstWeekLogin.activityId;
      modules.set(firstWeekGoal.moduleId, binary(firstWeekLogin.payload));
      onFirstWeekLogin?.(firstWeekLogin.activityId);
      return appliedSchedule;
    });
    const petLogin = await petActivity.synchronizeLogin(activity, loginSeconds);
    const {
      heroDrawLogin,
      currentArtifactId,
      currentDemigodId,
      currentFantasyId,
      rebateLogin,
      accRechargeLogin,
      groupBuyActLogin,
      buySkinLogin,
      dragonLandLogin,
      diamondBankLogin,
      freePrivilegeLogin,
      slotGameLoginIds,
      explorationLogin,
      drawActivityLogin,
      runtimeLoginView,
      afterActivityIds,
      artifactIds,
      loginActivities,
      effectiveHundredDrawActFrameGroups,
      actFrameNormalization,
      premiumLogin
    } = store.batch(() => {
      const heroDrawLogin = heroDrawActivity.synchronizeLogin(activity, loginSeconds);
      const currentArtifactId = currentRelicActivityId('artifact', null, loginSeconds);
      const currentDemigodId = currentRelicActivityId('demigod', null, loginSeconds);
      const currentFantasyId = currentRelicActivityId('fantasy', null, loginSeconds);
      for (const actTid of [currentArtifactId, currentDemigodId, currentFantasyId]) {
        if (actTid) ensureRelicActivityLoginEntry(activity, actTid, loginSeconds);
      }
      const rebateLogin = rechargeRebateReset.synchronizeLogin(activity, loginSeconds);
      const accRechargeLogin = accRecharge.synchronizeLogin(activity, loginSeconds);
      const helpUpLoginIds = activityRead.synchronizeHelpUpLogin(activity, loginSeconds);
      if (helpUpLoginIds.length) logger({ event: 'help_up_act_login_synced', actIds: helpUpLoginIds });
      const taskActivityLoginIds = taskActivity.synchronizeLogin(activity, loginSeconds);
      if (taskActivityLoginIds.length) {
        logger({ event: 'task_activity_login_synced', actIds: taskActivityLoginIds });
      }
      const groupBuyActLogin = groupBuyAct.synchronizeLogin(activity, loginSeconds);
      const buySkinLogin = buySkinAct.synchronizeLogin(activity, loginSeconds);
      const dragonLandLogin = dragonLandAct.synchronizeLogin(activity, loginSeconds);
      const diamondBankLogin = diamondBankAct.synchronizeLogin(activity, loginSeconds);
      const freePrivilegeLogin = freePrivilegeAct.synchronizeLogin(activity, loginSeconds);
      const slotGameLoginIds = slotGameAct.synchronizeLogin(activity, loginSeconds);
      if (slotGameLoginIds.length) logger({ event: 'slot_game_act_login_synced', actIds: slotGameLoginIds });
      const minigameLoginIds = minigameAct.synchronizeLogin(activity, loginSeconds);
      if (minigameLoginIds.length) logger({ event: 'minigame_act_login_synced', actIds: minigameLoginIds });
      const explorationLogin = explorationAct.synchronizeLogin(activity, loginSeconds);
      if (explorationLogin.activityIds.length) {
        logger({ event: 'exploration_act_login_synced', actIds: explorationLogin.activityIds, modules: [...explorationLogin.modules.keys()] });
      }
      const hundredDrawLogin = hundredDraw.synchronizeLogin(activity, loginSeconds);
      const hundredDrawLoginIds = hundredDrawLogin.actIds;
      const hundredDrawActFrameGroups = hundredDraw.loginActFrameGroups(activity, loginSeconds);
      if (hundredDrawLoginIds.length) logger({ event: 'hundred_draw_login_synced', actIds: hundredDrawLoginIds });
      const drawActivityLogin = drawActivity.synchronizeLogin(
        activity, storedModules.get(RELIC_ACTIVITY_LOGIN_MODULE_ID) ?? null, loginSeconds
      );
      const actShopLogin = actShop.synchronizeLogin(activity, loginSeconds);
      if (actShopLogin.activityIds.length || actShopLogin.missingConfiguration.length) {
        logger({ event: 'act_shop_login_synced', ...actShopLogin });
      }
      const upStarGiftLogin = upStarGift.synchronizeLogin(activity, loginSeconds);
      if (upStarGiftLogin.activityIds.length) {
        logger({ event: 'up_star_gift_login_synced', ...upStarGiftLogin });
      }
      const growthRoadLoginIds = growthRoad.synchronizeLogin(activity, loginSeconds);
      for (const service of itemCommandServices) service.synchronizeLogin?.(activity, loginSeconds);
      sprint.synchronizeLogin?.(activity, loginSeconds);
      calendar.applyLoginSchedule(activity, loginSeconds);
      const managedLogin = new Map();
      const actFrameModule92Ids = new Set([
        ...minigameLoginIds,
        ...(explorationLogin.activityIds ?? []),
        ...(actShopLogin.activityIds ?? []),
        ...(diamondBankLogin?.actId ? [diamondBankLogin.actId] : []),
        ...(freePrivilegeLogin?.actId ? [freePrivilegeLogin.actId] : []),
        ...(slotGameLoginIds ?? []),
        ...(buySkinLogin?.actId ? [buySkinLogin.actId] : []),
        ...(groupBuyActLogin?.actId ? [groupBuyActLogin.actId] : []),
        ...(dragonLandLogin?.actId ? [dragonLandLogin.actId] : [])
      ].map(Number));
      const actFrameSyncedLogin = new Map();
      for (const entry of activity.act_list ?? []) {
        const actId = Number(entry.state_data?.act_id);
        const data = taskActivity.scheduledTaskLogin(actId, loginSeconds) ?? actReward.scheduledHeroSignLogin(actId, loginSeconds);
        if (data) {
          entry.module_login_data = data.toString('base64');
          managedLogin.set(actId, entry.module_login_data);
          continue;
        }
        if (actFrameModule92Ids.has(actId) && entry.module_login_data) {
          const bytes = Buffer.isBuffer(entry.module_login_data)
            ? entry.module_login_data
            : Buffer.from(String(entry.module_login_data), 'base64');
          if (bytes.length >= 6 && bytes[0] === 0x83 && bytes[1] === 0x6d) {
            actFrameSyncedLogin.set(actId, bytes.toString('base64'));
          }
        }
      }
      const runtimeLogin = activityRuntime.synchronizeLogin(activity, loginSeconds);
      // Both managers bind their version at login, before a same-session FunOpen unlock.
      const effectiveRuntimeLogin = (runtimeLogin ?? []).filter(row => {
        if (firstWeekActivityId && Number(row.actId) === firstWeekActivityId && row.stage === 'closed') return false;
        return !(growthRoadLoginIds.includes(Number(row.actId))
          && row.reason === 'function_locked' && row.timelineStage === 'running');
      });
      const runtimeLoginView = activityRuntime.applyLoginVisibility(activity, effectiveRuntimeLogin);
      const hiddenIds = new Set(runtimeLoginView.hidden);
      const lockedBankIds = new Set(diamondBankAct.activityIds
        .filter(id => hiddenIds.has(id) || !canAccessBenefitActivity(id, loginSeconds)));
      if (lockedBankIds.size) removeActivityLoginRows(activity, lockedBankIds);
      const hiddenRebateIds = runtimeLoginView.hidden.filter(id => rechargeRebateReset.activityIds.includes(Number(id)));
      if (hiddenRebateIds.length) {
        const removal = removeActivityLoginRows(activity, hiddenRebateIds);
        logger({ event: 'recharge_rebate_reset_login_hidden', ...removal });
      }
      const corridor = destinyPve.synchronizeLogin(activity, loginSeconds);
      const activeDemigodShop = demigodShopPeriod(loginSeconds);
      const existingShopModule = modules.get(14);
      const rawShopSlots = Array.isArray(existingShopModule)
        ? existingShopModule
        : (Array.isArray(existingShopModule?.value) ? existingShopModule.value : null);
      if (rawShopSlots && rawShopSlots.length >= 1) {
        const quickSlot = rawShopSlots[0];
        const keptShopSlots = rawShopSlots.slice(1).filter(slot => {
          try {
            const bytes = slot instanceof E.OtpErlangBinary ? slot.value : rawBinary(slot);
            const id = Number(unpack('pb_shop_info', bytes)?.id);
            return id !== 534 && id !== 502 && id !== 508 && id !== 5080001;
          } catch {
            return true;
          }
        });
        if (corridor) {
          keptShopSlots.push(binary(pack('pb_shop_info', shop.shopInfo(534))));
        }
        if (activeDemigodShop) {
          keptShopSlots.push(binary(pack('pb_shop_info', shop.shopInfo(502))));
        }
        // Login resolves ShopTable.Module by shop id / 100. The group id belongs to queries only.
        keptShopSlots.push(binary(pack('pb_shop_info', shop.shopInfo(508))));
        modules.set(14, new E.OtpErlangList([quickSlot, ...keptShopSlots], false));
      }
      const demigodLogin = currentDemigodId ? (() => {
        demigodAct.ensureLoginState();
        return demigodAct.serializeLoginBlocks();
      })() : null;
      const fantasyLogin = currentFantasyId ? (() => {
        fantasyEquipAct.ensureLoginState();
        return fantasyEquipAct.serializeLoginBlocks();
      })() : null;
      const encodeEtfBinaryList = buffers => {
        const parts = [Buffer.from([0x83, 0x6c, 0, 0, 0, 0])];
        parts[0].writeUInt32BE(buffers.length, 2);
        for (const buf of buffers) {
          const header = Buffer.alloc(5);
          header[0] = 0x6d;
          header.writeUInt32BE(buf.length, 1);
          parts.push(header, buf);
        }
        parts.push(Buffer.from([0x6a]));
        return Buffer.concat(parts);
      };
      for (const payload of [demigodLogin, fantasyLogin].filter(Boolean)) {
        const actId = Number(payload.act_tid);
        const entry = (activity.act_list ?? []).find(row => Number(row.state_data?.act_id) === actId);
        if (entry && Array.isArray(payload.blocks) && payload.blocks.length) {
          entry.module_login_data = encodeEtfBinaryList(payload.blocks.map(block => block.data)).toString('base64');
        }
      }
      const afterActivityIds = new Set([
        ...(activity.act_list ?? []).map(entry => Number(entry.state_data?.act_id)),
        ...(activity.act_parallel_list ?? []).flatMap(group => (group.states_data ?? []).map(entry => Number(entry.act_id)))
      ]);
      modules.set(92, binary(pack('pb_act_login', activity)));
      // Project persisted fantasy/demigod draw_lib pity counters (and active demigod draw_lib)
      // into module 10 slot 2 (pb_hero_draw_info.recruit_list) so HeroDrawMgr shows the real
      // remaining guarantee countdown on login instead of "{0}".
      const existingDrawMod = modules.get(10);
      const rawDrawSlots = Array.isArray(existingDrawMod)
        ? existingDrawMod
        : (Array.isArray(existingDrawMod?.value) ? existingDrawMod.value : null);
      if (rawDrawSlots && rawDrawSlots.length >= 3) {
        try {
          const slot2 = rawDrawSlots[2];
          const slot2Bytes = slot2 instanceof E.OtpErlangBinary ? slot2.value : rawBinary(slot2);
          const drawInfo = unpack('pb_hero_draw_info', slot2Bytes);
          drawInfo.recruit_list ??= [];
          const persistedPools = store.read().state?.fantasyDrawPools?.pools ?? {};
          const projectedByLib = new Map();
          for (const poolState of Object.values(persistedPools)) {
            const drawLib = Number(poolState?.draw_lib ?? 0);
            if (!Number.isSafeInteger(drawLib) || drawLib < 1) continue;
            projectedByLib.set(drawLib, fantasyDrawRecruitInfo(poolState, loginSeconds, heroTables.Draw?.get?.(drawLib)));
          }
          if (demigodLogin) {
            const demigodDrawRow = relicTables.DemigodDraw?.get?.(Number(demigodLogin.business_version));
            const demigodDrawLib = Number(demigodDrawRow?.draw_lib ?? 0);
            if (demigodDrawLib > 0 && !projectedByLib.has(demigodDrawLib)) {
              projectedByLib.set(demigodDrawLib, fantasyDrawRecruitInfo({
                draw_lib: String(demigodDrawLib),
                draw_count: '0',
                guaranteed_count: '0',
                daily_draw_count: '0',
                daily_flush_time: 0,
                data_version: 0,
                latest_more_draw_list: []
              }, loginSeconds, heroTables.Draw?.get?.(demigodDrawLib)));
            }
          }
          if (projectedByLib.size) {
            const projectedRecordTids = new Set([...projectedByLib.values()].map(info => Number(info.tid)));
            drawInfo.recruit_list = drawInfo.recruit_list.filter(entry =>
              !projectedByLib.has(Number(entry?.draw_lib)) &&
              !projectedByLib.has(Number(entry?.tid)) &&
              !projectedRecordTids.has(Number(entry?.tid))
            );
            for (const info of projectedByLib.values()) drawInfo.recruit_list.push(info);
            const nextSlots = [...rawDrawSlots];
            nextSlots[2] = binary(pack('pb_hero_draw_info', drawInfo));
            modules.set(10, new E.OtpErlangList(nextSlots, false));
          }
        } catch {}
      }
      for (const [moduleId, payload] of explorationLogin.modules) {
        const slot = value => Array.isArray(value) ? new E.OtpErlangList(value.map(binary), false) : binary(value);
        modules.set(moduleId, Array.isArray(payload) ? payload.map(slot) : binary(payload));
      }
      if (petLogin) modules.set(petActivity.moduleId, binary(petLogin.module));
      else modules.delete(petActivity.moduleId);
      const artifactIds = [...new Set([
        ...activityStateRows(activity)
          .filter(row => artifactActivityRows.has(Number(row.state?.act_id)))
          .map(row => Number(row.state.act_id)),
        ...(currentArtifactId ? [currentArtifactId] : [])
      ])].filter(id => activityIsOpen('artifact', id, null, loginSeconds));
      const artifactLogin = artifactIds.length ? artifactDrawAct.loginPayloads({ actTids: artifactIds }) : null;
      const loginActivities = [];
      if (artifactLogin) {
        for (const player of artifactLogin.playerList.value.act_data_list ?? []) {
          const actTid = Number(player.act_tid);
          const window = relicActivityWindow(actTid);
          loginActivities.push({
            actTid, startTime: window.start, endTime: window.end,
            blocks: [codec.pack('pb_artifact_draw_player_list', { act_data_list: [player] })]
          });
        }
      }
      for (const payload of [demigodLogin, fantasyLogin].filter(Boolean)) {
        const actTid = Number(payload.act_tid);
        const window = relicActivityWindow(actTid);
        loginActivities.push({ actTid, startTime: window.start, endTime: window.end, blocks: payload.blocks });
      }
      for (const actEntry of accRechargeLogin.loginActivities ?? []) {
        if (!loginActivities.some(entry => Number(entry.actTid) === Number(actEntry.actTid))) {
          loginActivities.push(actEntry);
        }
      }
      for (const actEntry of drawActivityLogin.loginActivities) {
        if (!loginActivities.some(entry => Number(entry.actTid) === Number(actEntry.actTid))) {
          loginActivities.push(actEntry);
        }
      }
      const runningActShopIds = new Set((actShopLogin.activityIds ?? []).map(Number));
      const runningActShopVersions = new Set(
        [...runningActShopIds]
          .map(id => Number(tables.ActFrameAct?.get?.(id)?.version))
          .filter(version => Number.isSafeInteger(version) && version > 0)
      );
      const effectiveHundredDrawActFrameGroups = hundredDrawActFrameGroups.map(group => ({
        ...group,
        companionIds: (group.companionIds ?? []).filter(cid => {
          const companionId = Number(cid);
          if (runningActShopIds.has(companionId)) return true;
          const frame = tables.ActFrameAct?.get?.(companionId);
          const type = frame ? tables.ActFrameType?.get?.(Number(frame.type)) : null;
          if (type && Number(type.big_type) === 6 && runningActShopVersions.has(Number(frame.version))) {
            return false;
          }
          return true;
        })
      }));
      for (const actEntry of hundredDrawLogin.loginActivities ?? []) {
        if (!loginActivities.some(entry => Number(entry.actTid) === Number(actEntry.actTid))) {
          loginActivities.push(actEntry);
        }
      }
      let actFrameNormalization = null;
      let premiumLogin = null;
      const premiumLoginPreview = premiumAct.openActivityIds(loginSeconds);
      const scheduledPremiumIds = premiumLoginPreview.filter(id => calendar.isActivityRunning(id, null, activity, loginSeconds));
      if (corridor || loginActivities.length || managedLogin.size || actFrameSyncedLogin.size || storedModules.has(RELIC_ACTIVITY_LOGIN_MODULE_ID) || premiumLoginPreview.length) {
        const merged = mergeRelicLoginContainer({
          codec,
          entry: storedModules.get(RELIC_ACTIVITY_LOGIN_MODULE_ID) ?? null,
          activities: loginActivities,
          normalize: ({ player, server }) => {
            player.data_list = player.data_list.filter(row => !lockedBankIds.has(Number(row.act_stage?.act_id)));
            server.act_stage_list = server.act_stage_list.filter(row => !lockedBankIds.has(Number(row.act_id)));
            const normalization = calendar.normalizeActFrameLogin(player, server, loginSeconds, {
              activityIds: [...afterActivityIds, ...scheduledPremiumIds],
              activityGroups: effectiveHundredDrawActFrameGroups,
              activity,
              runtimeStates: effectiveRuntimeLogin
            });
            for (const row of player.data_list) {
              const actId = Number(row.act_stage?.act_id);
              const data = managedLogin.get(actId) ?? actFrameSyncedLogin.get(actId);
              if (data) row.module_login_data = data;
            }
            premiumLogin = premiumAct.synchronizeLogin({ player, server }, loginSeconds);
            destinyPve.synchronizeFrame(player, server, corridor);
            normalization.premiumActivityIds = premiumLogin.activityIds;
            return normalization;
          }
        });
        actFrameNormalization = merged.normalization;
        modules.set(RELIC_ACTIVITY_LOGIN_MODULE_ID, revive({ value: merged.values, improper: false }));
      }
      return {
        heroDrawLogin,
        currentArtifactId,
        currentDemigodId,
        currentFantasyId,
        rebateLogin,
        accRechargeLogin,
        groupBuyActLogin,
        buySkinLogin,
        dragonLandLogin,
        diamondBankLogin,
        freePrivilegeLogin,
        slotGameLoginIds,
        explorationLogin,
        drawActivityLogin,
        runtimeLoginView,
        afterActivityIds,
        artifactIds,
        loginActivities,
        effectiveHundredDrawActFrameGroups,
        actFrameNormalization,
        premiumLogin
      };
    });
    const activeCrossTypes = new Set([1, 2, 3]);
    for (const actId of [...afterActivityIds, ...(actFrameNormalization?.activityIds ?? [])]) {
      const frame = tables.ActFrameAct?.get?.(Number(actId));
      const frameCrossType = frame ? Number(tables.ActFrameType?.get?.(Number(frame.type))?.cross_type ?? 0) : 0;
      if (Number.isSafeInteger(frameCrossType) && frameCrossType > 0) activeCrossTypes.add(frameCrossType);
      const act = tables.Activity?.get?.(Number(actId));
      const actCrossType = act ? Number(tables.ActivityFunc?.get?.(Number(act.func))?.cross_type ?? 0) : 0;
      if (Number.isSafeInteger(actCrossType) && actCrossType > 0) activeCrossTypes.add(actCrossType);
    }
    modules.set(63, binary(pack('pb_cross_login', {
      cross_infos: [...activeCrossTypes].sort((left, right) => left - right).map(crossType =>
        pack('pb_cross_to_client', {
          cross_id: crossType * 100000 + state.serverId,
          servers: [singleServerEntry],
          stage: crossType === 7 ? 2 : (crossType === 9 ? 3 : 1),
          create_day: crossCreateDay
        })
      ),
      role_info: pack('pb_cross_role', {})
    })));
    logger({
      event: 'activity_login_calendar_applied',
      activityMode: calendar.mode,
      serverOpenedAt: calendar.serverOpenedAt,
      activityReferenceOpenedAt: calendar.activityReferenceOpenedAt,
      serverDay: serverDayNumber(calendar.serverOpenedAt, loginSeconds),
      activeFishingActivityIds: schedule.fishingActivityIds,
      fishingBenefitActivityId: fishingBenefits.actId,
      petActivityId: petLogin?.actId ?? null,
      petShopId: petLogin?.shopId ?? null,
      premiumActivityIds: premiumLogin?.activityIds ?? [],
      heroDrawActivityId: heroDrawLogin?.actId ?? null,
      artifactActivityIds: artifactIds,
      demigodActivityId: currentDemigodId,
      fantasyActivityId: currentFantasyId,
      relicLoginActivityIds: loginActivities.map(value => value.actTid),
      actFrameAdjustedActivityIds: actFrameNormalization?.activityIds ?? [],
      heroDrawCount: heroDrawLogin?.drawData?.role_data?.draw_count ?? null,
      heroDrawGenreId: heroDrawLogin?.drawData?.role_data?.draw_exchange_id ?? null,
      rechargeRebateResetId: rebateLogin?.actId ?? null,
      accRechargeActivityIds: accRechargeLogin.activityIds,
      drawActivityLoginIds: drawActivityLogin.activityIds,
      groupBuyActActivityId: groupBuyActLogin.actId,
      groupBuyActGiftIds: groupBuyActLogin.giftIds,
      dragonLandActId: dragonLandLogin.actId,
      diamondBankActId: diamondBankLogin.actId,
      freePrivilegeActId: freePrivilegeLogin.actId,
      buySkinActId: buySkinLogin.actId,
      slotGameActIds: slotGameLoginIds,
      explorationActActivityIds: explorationLogin.activityIds,
      explorationLoginModules: [...explorationLogin.modules.keys()],
      hundredDrawActFrameActivityIds: effectiveHundredDrawActFrameGroups.flatMap(group => [group.actId, ...group.companionIds]),
      removedActivityIds: [...beforeActivityIds].filter(id => !afterActivityIds.has(id)),
      addedActivityIds: [...afterActivityIds].filter(id => !beforeActivityIds.has(id)),
      runtimeHiddenActivityIds: runtimeLoginView.hidden,
      runtimeUpdatedActivityIds: runtimeLoginView.updated
    });
    return encodeEtf([1, [loginMilliseconds, DEFAULT_TIMEZONE_OFFSET_SECONDS, 1], new E.OtpErlangList([...modules], false), false]);
  }
  async function mailArgument(data) {
    const decoded = await decodeEtf(data);
    const value = decoded?.value ?? decoded;
    if (Array.isArray(value)) {
      if (value.length === 1 && (typeof value[0] === 'number' || typeof value[0] === 'string')) return value[0];
      return value.map(item => typeof item === 'object' && item !== null ? item.mailid ?? item.mail_id ?? item.id : item);
    }
    if (typeof value === 'number' || typeof value === 'string') return value;
    if (value && typeof value === 'object') return value.mailid ?? value.mail_id ?? value.id;
    throw new GameError(1, 'Invalid mail command payload');
  }
  function rechargeOptions(value) {
    if (Number.isSafeInteger(value) && value > 0) return { activity_id: value, activity_version: value };
    const direct = value?.value ?? value;
    if (Array.isArray(direct) && direct.length === 1 && Number.isSafeInteger(Number(direct[0])) && Number(direct[0]) > 0) {
      return { activity_id: Number(direct[0]), activity_version: Number(direct[0]) };
    }
    if (Array.isArray(direct) && direct.length >= 2
      && Number.isSafeInteger(Number(direct[0])) && Number.isSafeInteger(Number(direct[1]))) {
      return { activity_id: Number(direct[0]), buy_skin_tid: Number(direct[1]) };
    }
    let bytes = null;
    if (Buffer.isBuffer(value)) bytes = value;
    else if (value?.value?.type === 'Buffer' && Array.isArray(value.value.data)) bytes = Buffer.from(value.value.data);
    // ETF binary values decode to OtpErlangBinary, whose payload is a Buffer.
    // The client sends the optional purchase tuple in this field.
    else if (value?.value instanceof Uint8Array) bytes = Buffer.from(value.value);
    else if (Array.isArray(value?.value)) bytes = Buffer.from(value.value);
    if (!bytes?.length) return {};
    try {
      const parsed = JSON.parse(bytes.toString('utf8'));
      if (Array.isArray(parsed) && parsed.length === 1 && Number.isSafeInteger(Number(parsed[0])) && Number(parsed[0]) > 0) {
        return { activity_id: Number(parsed[0]), activity_version: Number(parsed[0]) };
      }
      if (Array.isArray(parsed) && parsed.length >= 2
        && Number.isSafeInteger(Number(parsed[0])) && Number.isSafeInteger(Number(parsed[1]))) {
        return { activity_id: Number(parsed[0]), buy_skin_tid: Number(parsed[1]) };
      }
      // Native 16004 wraps client device metadata at index 0 and the activity
      // parameter at index 1, e.g. [{"ipv4":...}, 1102002] or [{"ipv4":...}, [1102002]].
      if (Array.isArray(parsed) && parsed.length >= 2
        && parsed[0] && typeof parsed[0] === 'object' && !Array.isArray(parsed[0])) {
        const param = parsed[1];
        if (typeof param === 'number' && Number.isSafeInteger(param) && param > 0) {
          return { activity_id: param, activity_version: param };
        }
        if (typeof param === 'string' && /^\d+$/.test(param.trim()) && Number(param.trim()) > 0) {
          const id = Number(param.trim());
          return { activity_id: id, activity_version: id };
        }
        if (Array.isArray(param) && param.length === 1 && Number.isSafeInteger(Number(param[0])) && Number(param[0]) > 0) {
          return { activity_id: Number(param[0]), activity_version: Number(param[0]) };
        }
        if (Array.isArray(param) && param.length >= 2
          && typeof param[0] !== 'boolean'
          && Number.isSafeInteger(Number(param[0])) && Number(param[0]) > 0
          && Number.isSafeInteger(Number(param[1])) && Number(param[1]) > 0) {
          return { activity_id: Number(param[0]), buy_skin_tid: Number(param[1]) };
        }
      }
      const tuple = Array.isArray(parsed) && Array.isArray(parsed[1]) ? parsed[1] : [];
      return {
        is_extra_buy: tuple[0] === true,
        period: Number.isSafeInteger(Number(tuple[1])) ? Number(tuple[1]) : null,
        day_index: Number.isSafeInteger(Number(tuple[2])) ? Number(tuple[2]) : null
      };
    } catch { return {}; }
  }
  async function singleIdArgument(data, message) {
    const decoded = await decodeEtf(data);
    const value = decoded?.value ?? decoded;
    const candidate = Array.isArray(value) ? value.length === 1 ? value[0] : undefined : value;
    const id = Number(candidate);
    if (!Number.isSafeInteger(id) || id <= 0) throw new GameError(1, message);
    return id;
  }
  function unpackRequest(schema, data) {
    try {
      return unpack(schema, data ?? Buffer.alloc(0));
    } catch {
      throw new GameError(1, 'Invalid protobuf request for ' + schema);
    }
  }
  async function etfInput(data) {
    if (!data?.length) return undefined;
    const decoded = await decodeEtf(data);
    return decoded?.value ?? decoded;
  }
  async function etfArgument(data, message, { optional = false } = {}) {
    if (!data?.length) {
      if (optional) return null;
      throw new GameError(1, message);
    }
    let decoded;
    try {
      decoded = await decodeEtf(data);
    } catch {
      throw new GameError(1, message);
    }
    const value = decoded?.value ?? decoded;
    if (optional && (value == null || (Array.isArray(value) && value.length === 0))) return null;
    return Array.isArray(value) && value.length === 1 ? value[0] : value;
  }
  const artifactDrawActSchemas = Object.freeze({
    101801: 'pb_req_artifact_trials_daily_reward_req',
    101802: 'pb_artifact_draw_task_award_req',
    101803: 'pb_artifact_fragments_draw_req',
    101804: 'pb_artifact_fragments_new_turn_req',
    101805: 'pb_artifact_fragments_claim_req',
    101806: 'pb_artifact_fragments_synthesis_req'
  });
  const demigodActSchemas = Object.freeze({
    98303: 'pb_demigod_act_receive_trial_req',
    98304: 'pb_demigod_act_wear_equip_req',
    98305: 'pb_demigod_act_wear_bless_req'
  });
  const fantasyEquipActSchemas = Object.freeze({
    88928: 'pb_fantasy_act_receive_trial_req',
    88929: 'pb_fantasy_act_wear_equip_req',
    88930: 'pb_fantasy_act_wear_bless_req',
    88932: 'pb_fantasy_act_task_reward_req'
  });
  const noParameterEtfCommands = new Set([98301, 98302, 88922, 88927]);
  const optionalScalarEtfActivityCommands = new Set([98307]);
  const scalarEtfActivityCommands = new Set([98306, 98308, 88924, 88931]);
  // Triple match commands: the protobuf ones are unpacked, the rest (fight retry,
  // giveup and record, pvp giveup) arrive as a bare Erlang term.
  const triMatchSchemas = Object.freeze({
    112001: 'pb_battle_tri_match_hero_up_lv_req',
    112002: 'pb_battle_tri_match_hero_up_star_req',
    113001: 'pb_battle_tri_match_equip_up_req',
    113002: 'pb_battle_tri_match_equip_swap_req',
    113003: 'pb_battle_tri_match_equip_multiple_up_req',
    114001: 'pb_battle_tri_match_lineup_add_req',
    114002: 'pb_battle_tri_match_lineup_edit_req',
    114003: 'pb_battle_tri_match_lineup_set_name_req',
    114004: 'pb_battle_tri_match_lineup_delete_req',
    114005: 'pb_battle_tri_match_edit_playing_lineup_req',
    115001: 'pb_triple_match_fight_request',
    115002: 'pb_triple_match_fight_swap_tile_req',
    115004: 'pb_triple_match_fight_ready_req',
    119001: 'pb_tri_match_tower_rec_process_award_req',
    119002: 'pb_tri_match_tower_recover_stamina_req',
    119003: 'pb_tri_match_tower_act_get_pass_req',
    121001: 'pb_tri_match_pvp_rec_task_award_req',
    121002: 'pb_tri_match_pvp_rec_grade_award_req',
    121003: 'pb_tri_match_pvp_get_report_list_req'
  });
  const storyMissionArgument = data => singleIdArgument(data, 'Invalid story mission payload');
  const sockets = new Set();
  const socketRoles = new Map();
  let closing = false;
  const isRoleOnline = id => [...socketRoles].some(([socket, roleId]) => roleId === id && !socket.destroyed);
  const mailOperations = mail.operations(serverId, activityStore.audit, () => subscribers.keys());
  const playerOperations = createPlayerOperations({
    store, serverId, now: clock, audit: activityStore.audit, isOnline: isRoleOnline,
    disconnect(roleId) {
      let count = 0;
      for (const [socket, id] of socketRoles) {
        if (id !== roleId || socket.destroyed) continue;
        socket.destroy();
        count++;
      }
      return count;
    }
  });
  const wireDumpDirectory = process.env.FATE_COVENANT_WIRE_DUMP_DIR;
  const server = net.createServer(socket => {
    if (sockets.size >= maxConnections) { socket.destroy(); return; }
    sockets.add(socket);
    const id = crypto.randomUUID();
    const decoder = new GameFrameDecoder({ maxPayloadBytes: 1048576 });
    let phase = 'verify', challenge, chain = Promise.resolve(), onlineGiftSessionAttempted = false;
    let connectionRoleId = null, subscribedRoleId = null, firstWeekActivityId = null;
    let timing;
    const setFirstWeekActivityId = actId => { firstWeekActivityId = actId; };
    const push=(type,data)=>{if(!socket.destroyed)socket.write(encodeGameFrame(pack('pb_s2c',{type,data})));};
    const unsubscribe = () => {
      if (subscribedRoleId == null) return;
      const group = subscribers.get(subscribedRoleId);
      group.delete(push);
      if (!group.size) subscribers.delete(subscribedRoleId);
      subscribedRoleId = null;
    };
    const subscribe = roleId => {
      const id = Number(roleId);
      unsubscribe();
      if (!subscribers.has(id)) subscribers.set(id, new Set());
      subscribers.get(id).add(push);
      subscribedRoleId = id;
    };
    const log = event => logger({ connection: id, ...event });
    // protobufjs decodes an empty `bytes` field into a plain array, so rejection
    // and fallback logs must not assume the request payload is a Buffer.
    const payloadBytes = (data, limit) => {
      const bytes = Buffer.isBuffer(data) ? data
        : data instanceof Uint8Array ? Buffer.from(data)
        : Array.isArray(data) ? Buffer.from(data)
        : data ? Buffer.from(String(data)) : Buffer.alloc(0);
      return bytes.subarray(0, limit).toString('base64');
    };
    // The elite stage/boss requests reuse FightCmd 201/207; the elite battle
    // module owns their progress, stamina and rewards. Enemy line-ups are not
    // part of the shipped client data, so the deployment injects them.
    let activityFight = null;
    async function routeActivityFight(type, bytes) {
      if (type === 207 && activityFight) {
        const { fight_type } = unpackRequest('pb_fight_settlement_request', bytes);
        if (Number(fight_type) !== activityFight.reportType || String(store.currentRoleId()) !== activityFight.roleId) {
          throw new GameError(5, 'Activity settlement does not match the battle');
        }
        if (activityFight.finish && !activityFight.settlement) {
          activityFight.settlement = activityFight.finish().settlement;
          delete activityFight.finish;
        }
        activityFight.awaiting = false;
        return { data: activityFight.settlement };
      }
      if (type === 202 && activityFight) {
        activityFight.awaiting = false;
        if (activityFight.finish) activityFight = null;
        return { data: Buffer.alloc(0) };
      }
      if (type !== 201) return null;
      if (activityFight?.awaiting && activityFight.roleId === String(store.currentRoleId()) && activityFight.start.equals(bytes)) {
        return { data: activityFight.data };
      }
      const request = unpackRequest('pb_fight_request', bytes);
      const tid = Number(request.fight_tid);
      const inner = Buffer.from(request.req ?? '', 'base64');
      if (martialClub.matchesPersonalFight(tid)) {
        activityFight = martialClub.personalFight(request);
      } else if (tid >= 12030001 && tid <= 12030100) {
        activityFight = await destinyPve.fight(unpackRequest('pb_destiny_pve_fight_req', inner), request);
      } else if (isExploreFight(tid)) {
        const nodeId = await singleIdArgument(inner, 'Invalid exploration node');
        activityFight = exploreFight(store, codec, request, nodeId, clock(), tables);
      } else {
        activityFight = null;
      }
      if (activityFight) {
        activityFight.start = Buffer.from(bytes);
        activityFight.awaiting = Number(request.stm_type) !== 1;
      }
      return activityFight;
    }
    const fight = createMissionFightService({
      store,
      codec,
      logger: log,
      now: clock,
      playbackEnabled: missionFightPlayback,
      combatSnapshot,
      eliteBattle: createEliteMissionBattle({ store, codec, logger: log, now: clock, enemyProvider: eliteEnemies }),
      peakTowerBattle: createPeakTowerBattle({
        store,
        codec,
        peakTower,
        logger: log,
        now: clock,
        onWin: ({ layer }) => {
          const model = store.read();
          const passTime = Math.floor(clock() / 1000);
          const fightId = 3 * 1000000 + (Number(layer) % 1000000);
          battleRecords.recordPass({
            passTid: 3,
            businessId: Number(layer),
            passType: 1,
            fightId,
            passScore: passTime,
            show: {
              pass_time: passTime,
              level: Number(model.role?.level ?? 1),
              rank_tid: Number(model.role?.figure_simple_info?.rank ?? 0)
            }
          });
        }
      }),
      pitLordBattle: createPitLordBattle({ store, codec, pitLord, logger: log, now: clock }),
      soulTrialBattle: createSoulTrialBattle({ store, codec, soulTrial, logger: log, now: clock }),
      dreamTrialBattle: createDreamTrialBattle({ store, codec, rankService: ranks, gameTables: tables, logger: log, now: clock }),
      worldBossBattle: createWorldBossBattle({ store, codec, worldBoss, rankService: ranks, logger: log, now: clock }),
      swapArenaBattle: createSwapArenaBattle({ store, codec, swapArena, ranks, logger: log, now: clock }),
      fameHallBattle: createFameHallBattle({ store, codec, fameHall, logger: log, now: clock }),
      // BATTLE-REPORT: every committed journey win becomes the pass record that
      // ReportCmd 211 lists. pass_tid is the FightTable row the battle reported
      // (pb_fight_report.tid) and id is the cleared mission id.
      onSettlementCommitted: ({ missionId, fightTid, rounds }) => {
        const passTid = Number(fightTid);
        if (!Number.isSafeInteger(passTid) || passTid <= 0) {
          log({ event: 'pass_record_skipped', missionId, reason: 'fight_tid_missing' });
          return;
        }
        const model = store.read();
        const fightId = passTid * 1000000 + (Number(missionId) % 1000000);
        battleRecords.recordPass({
          passTid,
          businessId: Number(missionId),
          passType: 1,
          fightId,
          passScore: Number(rounds) || 0,
          show: { pass_time: Math.floor(clock() / 1000), level: Number(model.role?.level ?? 0) }
        });
        log({ event: 'pass_record_committed', missionId, passTid, fightId });
      }
    });
    socket.setNoDelay(true); socket.setTimeout(180000);
    socket.on('timeout', () => socket.destroy());
    socket.on('error', error => log({ event: 'socket_error', code: error.code }));
    socket.on('close', () => {
      unsubscribe(); sockets.delete(socket);
      socketRoles.delete(socket);
      if (!closing && onlineGiftSessionAttempted) {
        try {
          const closeSession = () => onlineGift.endSession();
          if (connectionRoleId == null) closeSession();
          else store.runWithRole(connectionRoleId, closeSession);
        } catch (error) { log({ event: 'online_gift_session_close_failed', message: error.message }); }
      }
      log({ event: 'game_closed' });
    });
    const send = (seq, data = Buffer.alloc(0), err) => {
      if (socket.destroyed) return;
      const payload = pack('pb_s2c', { seq, ...(data.length ? { data } : {}), ...(err ? { err } : {}) });
      // Multi-team replays can exceed the default 64 KiB framing limit.
      const battleReport = timing.type === 201 || timing.type === 202 || timing.type === 207;
      const frame = encodeGameFrame(payload, battleReport ? { maxPayloadBytes: 2 * 1024 * 1024 } : undefined);
      const diagnostics = {
        event: 's2c_frame_sent',
        seq,
        errCode: err?.err,
        payloadBytes: payload.length,
        frameBytes: frame.length,
        header: frame.subarray(0, 4).toString('hex'),
        type: timing.type,
        queueMs: Math.round((timing.started - timing.received) * 100) / 100,
        handlerMs: Math.round((performance.now() - timing.started) * 100) / 100,
        frameSha256: crypto.createHash('sha256').update(frame).digest('hex')
      };
      if (wireDumpDirectory && payload.length >= 1024) {
        fs.mkdirSync(wireDumpDirectory, { recursive: true });
        const filename = 's2c-' + String(seq) + '-' + Date.now() + '-' + diagnostics.frameSha256.slice(0, 12) + '.bin';
        fs.writeFileSync(path.join(wireDumpDirectory, filename), frame, { mode: 0o600 });
        diagnostics.dumpFile = filename;
      }
      log(diagnostics);
      timing.responded = true;
      if (responseTiming.hasSubscribers) responseTiming.publish({
        type: timing.type, seq, queueMs: diagnostics.queueMs, handlerMs: diagnostics.handlerMs,
        outcome: timing.gated ? 'gated' : err ? 'error' : data.length ? 'body' : 'empty',
        errorCode: diagnostics.errCode
      });
      return socket.write(frame);
    };
    async function handle(payload) {
      if (socket.destroyed) return;
      if (phase === 'verify') {
        if (!isInitialVerifyPayload(payload, Buffer.from('verify'))) throw new Error('Invalid verify');
        challenge = createServerHandshakeChallenge({ profile: LOCAL_AES_PROFILE, flags: { encryptC2S: false, encryptS2C: false, signature: false }, expectedApplicationVersion: '1.55.090365' });
        socket.write(encodeGameFrame(challenge.payload)); phase = 'reply'; log({ event: 'challenge_sent' }); return;
      }
      if (phase === 'reply') {
        if (!challenge.verifyReply(payload).ok) throw new Error('Invalid handshake');
        phase = 'login'; log({ event: 'handshake_accepted' }); return;
      }
      const request = requestType.decode(payload);
      const { type, seq } = request;
      timing.type = type;
      timing.seq = seq;
      log({ event: 'command', type, seq, bytes: request.data?.length ?? 0 });
      // Heartbeat is one-way. A zero-length S2C frame leaves the client's
      // TcpConnectionWorker receive stream at offset 4 and corrupts the next frame.
      if (type === -1) return;
      if (phase !== 'ready' && ![909101, 909102, 909103].includes(type)) {
        send(seq, Buffer.alloc(0), { err: -1, stacktrace: 'Login required' });
        return;
      }
      // R1's unresolved command set must reach the same business refusal even
      // when the command catalog also has an incomplete FunOpen rule. These
      // commands perform no read or mutation, so handling them before gates
      // cannot expose a feature; it only prevents a misleading 309 response.
      if (hookService.supports(type)) {
        try {
          const homelandHookResult = minigameAct.tryExecuteHomelandHook(type, request.data ?? Buffer.alloc(0));
          if (homelandHookResult) {
            send(seq, homelandHookResult.data);
            log({ event: 'minigame_command_committed', type, seq, card: 'PLAY-HOMELAND-HOOK', actKey: homelandHookResult.actKey });
            return;
          }
          const result = hookService.execute(type, request.data);
          send(seq, result.data ?? Buffer.alloc(0));
          publishResultPushes(result.pushes, { kind: 'role', roleId: connectionRoleId });
          log({ event: 'hook_command_committed', type, seq });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'hook_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (r1FailClosed.supports(type)) {
        try {
          const homelandHookResult = minigameAct.tryExecuteHomelandHook(type, request.data ?? Buffer.alloc(0));
          if (homelandHookResult) {
            send(seq, homelandHookResult.data);
            log({ event: 'minigame_command_committed', type, seq, card: 'PLAY-HOMELAND-HOOK', actKey: homelandHookResult.actKey });
            return;
          }
          r1FailClosed.execute(type, request.data);
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'r1_command_refused', type, seq, code, message: error.message });
        }
        return;
      }
      // A first login creates the account/role below. Looking up its function
      // bitmap before that point disconnects a genuinely empty realm.
      const commandGate = phase === 'ready' && commandRegistryHasGates
        ? commandRegistry.gate(type, features.openIds) : null;
      // Block I refusal families describe a missing original rule. Checking them
      // before FunOpen keeps that documented refusal reachable instead of
      // masking it with 309; the branch neither reads nor mutates state, so it
      // cannot expose a closed feature.
      const benefitRefusalOnly = benefitCommerce.refusals.has(Number(type));
      if (commandGate && !commandGate.allowed && !benefitRefusalOnly) {
        log({
          event: 'fun_open_command_denied', type, access: commandGate.access,
          requires: commandGate.requires, missing: commandGate.missing
        });
        timing.gated = true;
        if (commandGate.access === 'read') send(seq, Buffer.alloc(0));
        else send(seq, Buffer.alloc(0), { err: 309 });
        return;
      }
      if (onlineGift.supports(type)) {
        if (phase !== 'ready') {
          send(seq, Buffer.alloc(0), { err: -1, stacktrace: 'Login required' });
          log({ event: 'online_gift_claim_rejected', type, seq, code: -1, message: 'Login required' });
          return;
        }
        try {
          const decoded = request.data?.length ? await decodeEtf(request.data) : undefined;
          const result = onlineGift.execute(type, decoded?.value ?? decoded);
          send(seq, result.data);
          log({ event: 'online_gift_claim_committed', type, seq, ...result.value.online_gift });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'online_gift_claim_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (firstWeekGoal.supports(type)) {
        try {
          const decoded = request.data?.length ? await decodeEtf(request.data) : undefined;
          const result = firstWeekGoal.execute(type, decoded?.improper === false ? decoded.value : decoded, { clientRequest: true });
          send(seq, result.data);
          log({ event: 'first_week_goal_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'first_week_goal_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (growthRoad.supports(type)) {
        try {
          const decoded = request.data?.length ? await decodeEtf(request.data) : undefined;
          const result = growthRoad.execute(type, decoded?.value ?? decoded);
          send(seq, result.data);
          log({ event: 'growth_road_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'growth_road_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (functionManual.supports(type)) {
        try {
          const decoded = request.data?.length ? await decodeEtf(request.data) : undefined;
          const result = functionManual.execute(type, decoded?.value ?? decoded);
          send(seq, result.data);
          log({ event: 'function_manual_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'function_manual_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (taskActivity.supports(type)) {
        try {
          const raw = request.data ?? Buffer.alloc(0);
          const result = taskActivity.isProtobufRequest(type)
            ? taskActivity.execute(type, raw)
            : taskActivity.execute(type, raw.length ? (await decodeEtf(raw))?.value : undefined);
          send(seq, result.data);
          log({ event: 'task_activity_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'task_activity_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (friend.supports(type)) {
        try {
          const decoded = request.data?.length ? await decodeEtf(request.data) : undefined;
          const result = friend.execute(type, decoded?.value ?? decoded);
          send(seq, result.data);
          log({ event: 'friend_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'friend_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (message.supports(type)) {
        try {
          let result;
          if (message.isProtobufRequest(type)) {
            result = message.executeBinary(type, request.data ?? Buffer.alloc(0));
          } else {
            const decoded = request.data?.length ? await decodeEtf(request.data) : undefined;
            result = message.execute(type, decoded?.value ?? decoded);
          }
          send(seq, result.data);
          log({ event: 'message_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'message_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (chat.supports(type)) {
        try {
          const result = await chat.execute(type, request.data ?? Buffer.alloc(0));
          send(seq, result.data);
          publishResultPushes(result.pushes, { kind: 'role', roleId: connectionRoleId });
          log({ event: 'chat_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'chat_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (guildSociety.supports(type)) {
        try {
          const schema = guildSociety.requestSchema(type);
          const input = schema
            ? unpackRequest(schema, request.data)
            : await etfInput(request.data);
          const result = guildSociety.execute(type, input);
          send(seq, result.data);
          publishResultPushes(result.pushes, { kind: 'guild', guildId: result.value?.guildId });
          log({ event: 'guild_society_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'guild_society_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (community.supports(type)) {
        try {
          const schema = community.requestSchema(type);
          const input = schema
            ? unpackRequest(schema, request.data)
            : await etfInput(request.data);
          const result = community.execute(type, input);
          send(seq, result.data);
          publishResultPushes(result.pushes, { kind: 'role', roleId: connectionRoleId });
          log({ event: 'community_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'community_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (guildActivity.supports(type)) {
        try {
          const schema = guildActivity.requestSchema(type);
          const input = schema
            ? unpackRequest(schema, request.data)
            : await etfInput(request.data);
          const result = guildActivity.execute(type, input);
          send(seq, result.data);
          publishResultPushes(result.pushes, { kind: 'guild', guildId: result.value?.guildId });
          log({ event: 'guild_activity_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'guild_activity_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (type === 909101 || type === 909102) {
        // LoginCmd dev helpers create an explicit local session for the dev
        // client. They stay disabled unless the deployment opts in, and they
        // still require the local server id plus a matching channel uid/role.
        try {
          const dev = root.lookupType('login_dev').decode(request.data ?? Buffer.alloc(0));
          const state = store.state();
          const enabled = process.env.FC_ALLOW_DEV_LOGIN === '1' || state.devLoginEnabled === true;
          if (!enabled) {
            send(seq, Buffer.alloc(0), { err: -1, stacktrace: 'Local dev login is disabled' });
            log({ event: 'login_dev_disabled', type, seq });
            return;
          }
          const serverMatches = Number(dev.login?.server_id ?? 0) === state.serverId;
          const roleMatches = type === 909102
            ? String(dev.login?.role_id ?? dev.uid_base ?? '0') === String(state.roleId)
            : Boolean(dev.login?.channel_uid);
          if (!serverMatches || !roleMatches) {
            send(seq, Buffer.alloc(0), { err: -1, stacktrace: 'Local dev login identity mismatch' });
            log({ event: 'login_dev_mismatch', type, seq, serverMatches, roleMatches });
            return;
          }
          if (playerOperations.isBanned(state.roleId)) {
            send(seq, Buffer.alloc(0), { err: -1, stacktrace: 'Account banned on this realm' }); return;
          }
          connectionRoleId = state.roleId;
          socketRoles.set(socket, connectionRoleId);
          const payload = await store.runWithRole(connectionRoleId, () => loginPayload(setFirstWeekActivityId));
          if (socket.destroyed) return;
          send(seq, payload); phase = 'ready'; subscribe(state.roleId);
          log({ event: 'login_dev_accepted', type, seq, roleId: state.roleId });
        } catch (error) {
          send(seq, Buffer.alloc(0), { err: -1, stacktrace: 'Invalid dev login payload' });
          log({ event: 'login_dev_rejected', type, seq, message: error.message });
        }
        return;
      }
      if (type === 909103) {
        const login = root.lookupType('login').decode(request.data);
        const serverMatches = login.server_id === store.serverId;
        const identity = resolveSession
          ? resolveSession(login.channel_uid, login.verify_code)
          : verifySession(login.channel_uid, login.verify_code) ? Object.freeze({ userId: login.channel_uid }) : null;
        if (!serverMatches || !identity) {
          log({ event: 'login_rejected', serverMatches, credentialFields: { uidLength: login.channel_uid.length, codeLength: login.verify_code.length, extraLength: login.channel_extra.length } });
          send(seq, Buffer.alloc(0), { err: -1, stacktrace: 'Local SDK session required' }); return;
        }
        if (playerOperations.isAccountBanned(identity.userId)) {
          send(seq, Buffer.alloc(0), { err: -1, stacktrace: 'Account banned on this realm' }); return;
        }
        const account = resolveSession
          ? store.resolveAccount(identity.userId, {
            loginCode: identity.loginCode,
            phone: /^local-phone-([0-9]{11})$/.exec(identity.userId)?.[1] ?? ''
          })
          : { accountId: identity.userId, roleId: store.currentRoleId(), created: false };
        if (playerOperations.isBanned(account.roleId)) {
          send(seq, Buffer.alloc(0), { err: -1, stacktrace: 'Account banned on this realm' }); return;
        }
        connectionRoleId = account.roleId;
        socketRoles.set(socket, connectionRoleId);
        if (wallet) store.runWithRole(connectionRoleId, () => wallet.ensureAccount());
        onlineGiftSessionAttempted = true;
        const payload = await store.runWithRole(connectionRoleId, () => loginPayload(setFirstWeekActivityId));
        if (socket.destroyed) return;
        send(seq, payload); phase = 'ready'; subscribe(connectionRoleId);
        const moduleCount = store.inspect(db => Number(db.prepare('SELECT COUNT(*) AS n FROM login_modules WHERE role_id=?').get(connectionRoleId)?.n ?? 0));
        log({ event: 'login_sent', moduleCount, roleId: connectionRoleId, accountCreated: account.created }); return;
      }
      if (phase !== 'ready') throw new Error('Login required');
      if (roleService.supports(type) || storyService.supports(type) || cdkeyService.supports(type)
        || actFrameService.supports(type) || skinService.supports(type)) {
        const service = roleService.supports(type) ? roleService
          : storyService.supports(type) ? storyService
            : cdkeyService.supports(type) ? cdkeyService
              : actFrameService.supports(type) ? actFrameService : skinService;
        const protobufRequests = new Set([161, 39001, 98201, 76003, 76006]);
        try {
          let etf;
          if (!protobufRequests.has(Number(type)) && request.data?.length) {
            etf = await decodeEtf(request.data);
          }
          const parsed = Number(type) === 161 ? unpack('pb_function_cache_req', request.data ?? Buffer.alloc(0))
            : Number(type) === 39001 ? unpack('red_change_info', request.data ?? Buffer.alloc(0))
              : Number(type) === 98201 ? unpack('pb_channel_push_open', request.data ?? Buffer.alloc(0))
                : Number(type) === 76003 ? unpack('pb_skin_wear_req', request.data ?? Buffer.alloc(0))
                  : Number(type) === 76006 ? unpack('pb_toggle_ignore_fantasy_skin_req', request.data ?? Buffer.alloc(0))
                    : undefined;
          const result = await service.execute(type, {
            etf, request: parsed, firstWeekActivityId
          });
          if (type === 53001 && result?.value?.firstWeekActivityId !== undefined) {
            setFirstWeekActivityId(result.value.firstWeekActivityId);
          }
          if (result?.etfTerm !== undefined) send(seq, await encodeEtf(result.etfTerm));
          else if (result?.data !== null && result?.data !== undefined) send(seq, result.data);
          log({ event: 'role_support_command_committed', type, seq });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'role_support_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      // req_role_attr_info (1316) returns pb_attr_lineup_all_info. The request is
      // an optional ETF lineup type; all attribute numbers and lineup_power come
      // from the shared attribute service used by missions and the rank screen.
      if (type === 1316) {
        try {
          let lineupType = 1;
          if (request.data?.length) {
            try {
              const argument = Number(await etfArgument(request.data, 'Invalid attribute request'));
              if (Number.isSafeInteger(argument) && argument > 0) lineupType = argument;
            } catch {}
          }
          const model = store.read();
          const globalAttrs = tacticsGlobalAttrs(model);
          const value = attributePowerCache.get({ model, lineupType, heroTables, attributeTables, globalAttrs, codec });
          send(seq, pack('pb_attr_lineup_all_info', value));
          log({ event: 'role_attr_info_sent', type, seq, lineupType, lineupPower: value.lineup_attr.lineup_power, entities: value.lineup_attr.attr_list.length });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'role_attr_info_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (type === 17001) {
        try {
          const requestData = unpackRequest('req_get_monthly_card_reward', request.data);
          const result = store.transaction(model => monthlyCard.claim({ model, request: requestData }));
          send(seq, pack('res_get_monthly_card_reward', result.response));
          log({
            event: 'monthly_card_reward_committed', type, seq,
            cardIds: result.cardIds, claims: result.claims, changes: result.changes
          });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'monthly_card_reward_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (type === 35001 || type === 35002 || type === 35005) {
        try {
          const raw = await etfArgument(request.data, 'Invalid standard permit payload');
          let permitId;
          let level = null;
          if (Array.isArray(raw) || Array.isArray(raw?.value)) {
            const items = Array.isArray(raw) ? raw : raw.value;
            if (items.length === 1) {
              permitId = Number(items[0]);
            } else if (items.length === 2 && (type === 35001 || type === 35002)) {
              permitId = Number(items[0]);
              level = Number(items[1]);
            } else {
              throw new GameError(1, 'Invalid standard permit payload');
            }
          } else {
            permitId = Number(raw);
          }
          const result = store.transaction(model => {
            const out = type === 35001
              ? standardPermit.claimFree({ model, permitId, level })
              : type === 35002
                ? standardPermit.claimPaid({ model, permitId, level })
                : standardPermit.claimAll({ model, permitId });
            syncPermitsInModel(model);
            return out;
          });
          send(seq, pack('pb_permit_receive_back', result.response));
          log({ event: 'permit_reward_committed', type, seq, permitId: result.permitId, level: result.level, levels: result.levels.map(row => Number(row.level)) });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'permit_reward_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (type === 35008 || type === 35009 || type === 35010 || type === 35011) {
        try {
          let result;
          if (type === 35008) {
            const raw = await etfArgument(request.data, 'Invalid permit manual update payload');
            const permitId = Number(Array.isArray(raw) ? raw[0] : Array.isArray(raw?.value) ? raw.value[0] : raw);
            result = store.transaction(model => {
              const out = standardPermit.manualUpdate({ model, permitId });
              syncPermitsInModel(model);
              return out;
            });
            send(seq, pack('pb_permit_manual_update_back', result.response));
          } else if (type === 35009) {
            const raw = await etfArgument(request.data, 'Invalid permit manual settle payload');
            const permitId = Number(Array.isArray(raw) ? raw[0] : Array.isArray(raw?.value) ? raw.value[0] : raw);
            result = store.transaction(model => standardPermit.manualSettle({
              model, permitId, syncContext: buildPermitSyncContext(model)
            }));
            send(seq, pack('pb_permit_settle_back', result.response));
          } else if (type === 35010) {
            const reqData = unpackRequest('pb_permit_select_award_req', request.data);
            result = store.transaction(model => standardPermit.selectAward({ model, request: reqData }));
            send(seq, pack('pb_permit_select_award_back', result.response));
          } else {
            const reqData = unpackRequest('pb_permit_choose_req', request.data);
            result = store.transaction(model => standardPermit.choosePermit({ model, request: reqData }));
            send(seq, pack('pb_permit_info', result.response));
          }
          log({ event: 'permit_lifecycle_committed', type, seq, permitId: result.permitId });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'permit_lifecycle_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (type === 105801 || type === 105803) {
        try {
          let actId;
          let gearLvTid;
          if (type === 105801) {
            const requestData = unpackRequest('pb_month_permit_receive_req', request.data);
            actId = requestData.tid;
            gearLvTid = requestData.gear_lv_tid;
          } else {
            actId = request.data?.length ? await etfArgument(request.data, 'Invalid month permit payload', { optional: true }) : null;
          }
          const result = store.transaction(model => type === 105801
            ? monthPermit.claimReward({ model, actId, gearLvTid })
            : monthPermit.claimAll({ model, actId }));
          send(seq, pack('pb_month_permit_receive_back', result.response));
          log({ event: 'month_permit_reward_committed', type, seq, actId: result.actId, level: result.currentLevel, gearLvTids: result.claimed });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'month_permit_reward_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (type === 105802) {
        try {
          const requestData = unpackRequest('pb_month_permit_buy_exp_req', request.data);
          const result = store.transaction(model => monthPermit.buyLevel({ model, request: requestData }));
          send(seq, pack('pb_month_permit_buy_level_back', result.response));
          log({ event: 'month_permit_buy_level_committed', type, seq, actId: result.actId, expGain: result.expGain, cost: result.cost, buyExpNum: result.buyExpNum });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'month_permit_buy_level_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (type === 105804) {
        try {
          const requestData = unpackRequest('pb_month_permit_task_req', request.data);
          const result = store.transaction(model => monthPermit.claimTask({ model, request: requestData }));
          send(seq, pack('pb_month_permit_task_back', result.response));
          log({ event: 'month_permit_task_reward_committed', type, seq, actId: result.actId, taskIds: result.claimedTasks });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'month_permit_task_reward_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (mail && mail.supports(type)) {
        try {
          let result;
          if (type === 3000 || type === 3001 || type === 3002) {
            let ids = [];
            if (request.data?.length) {
              const value = await mailArgument(request.data);
              ids = Array.isArray(value) ? value : value === undefined ? [] : [value];
            }
            result = type === 3000 ? mail.deleteOneKey(ids) : type === 3001 ? mail.readOneKey(ids) : mail.claimOneKey(ids);
          } else {
            const mailId = await mailArgument(request.data);
            result = type === 3003 ? mail.read(mailId) : type === 3004 ? mail.claim(mailId) : type === 3005 ? mail.delete(mailId) : mail.detail(mailId);
          }
          if (Buffer.isBuffer(result)) send(seq, result);
          else send(seq, result?.data ?? Buffer.alloc(0));
          log({ event: 'mail_command_committed', type, seq });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'mail_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (itemBox.supports(type)) {
        try {
          const context = { connection: id, seq, type };
          let result;
          if (type === 152) {
            result = itemBox.openSelected(unpack('selected_use', request.data), context);
          } else if (type === 155) {
            // use_selected_suit_box encodes (tid, awardIndex) as two ETF positionals.
            result = itemBox.openSuitBox(await etfArgument(request.data, 'Invalid suit box payload'), context);
          } else if (type === 153) {
            // use_repeat_box carries one ETF positional (tcp:c2s:153:use_repeat_box).
            result = itemBox.openRepeat(await etfArgument(request.data, 'Invalid repeat box payload'));
          } else if (type === 154) {
            // manual_convert_item carries one ETF positional (tcp:c2s:154:manual_convert_item).
            result = itemBox.manualConvert(await etfArgument(request.data, 'Invalid convert item payload'), context);
          } else if (type === 156) {
            result = itemBox.composeChip(unpack('simple_use', request.data), context);
          } else if (type === 158) {
            result = itemBox.composeChips(unpack('pb_one_key_compose', request.data).one_key_compose ?? [], context);
          } else if (type === 157) {
            const batch = unpack('pb_batch_use_box_req', request.data);
            const lottery = batch.lottery_list ?? [];
            result = lottery.length ? itemBox.openLottery(lottery) : itemBox.open(batch.box_list ?? [], context);
          } else if (type === 159) {
            result = itemBox.open(unpack('pb_one_key_use', request.data).use ?? [], context);
          } else {
            result = itemBox.open([unpack('simple_use', request.data)], context);
          }
          send(seq, result.data); log({ event: 'item_box_committed', type, seq, changes: result.value.changes.length, duplicate: result.duplicate === true });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'item_box_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (type === 508) {
        try {
          const sectionTid = await storyMissionArgument(request.data);
          const result = fight.passStory(sectionTid);
          send(seq, result.data);
          log({ event: 'story_mission_passed', type, seq, sectionTid, previousMissionId: result.value.previousMissionId, missionId: result.value.mission.mission_id });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'story_mission_rejected', type, seq, code, message: error.message, payloadHead: payloadBytes(request.data, 64) });
        }
        return;
      }
      if (missionExtra.supports(type)) {
        try {
          const result = await missionExtra.execute(type, request.data);
          send(seq, result.data ?? Buffer.alloc(0));
          log({ event: 'mission_extra_committed', type, seq, bytes: result.data?.length ?? 0 });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'mission_extra_rejected', type, seq, code, message: error.message, payloadHead: payloadBytes(request.data, 64) });
        }
        return;
      }
      if (fight.supports(type)) {
        try {
          const result = await routeActivityFight(type, request.data) ?? await fight.execute(type, request.data);
          if (result.data.length) send(seq, result.data); else send(seq);
          publishResultPushes(result.pushes, { kind: 'guild', guildId: result.guildId });
          log({ event: 'fight_handled', type, seq, missionId: result.value?.mission?.mission_id });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'fight_rejected', type, seq, code, message: error.message, payloadHead: payloadBytes(request.data, 64) });
        }
        return;
      }
      if (battleRecords.supports(type) || commonMap.supports(type) || starMission.supports(type)) {
        try {
          let input;
          if (type === 205) {
            input = request.data?.length ? unpack('pb_share_report', request.data) : {};
          } else if (type === 211) {
            input = unpack('pb_pass_record_req', request.data);
          } else if (type === 212) {
            input = unpack('pb_pass_record_vote_req', request.data);
          } else if (type === 90601) {
            // req_common_map_init carries no payload or one ETF map id.
            let mapTid;
            if (request.data?.length) {
              const decoded = await decodeEtf(request.data);
              const value = decoded?.value ?? decoded;
              mapTid = Number(Array.isArray(value) ? value[0] : value);
              if (!Number.isSafeInteger(mapTid) || mapTid <= 0) throw new GameError(1, 'Invalid common map id');
            }
            input = { map_tid: mapTid };
          } else if (type === 90602) {
            input = unpack('pb_common_map_node_trigger', request.data);
          } else if (type === 90603) {
            input = unpack('pb_common_map_sweep_trigger', request.data);
          } else if (type === 89602) {
            input = unpack('pb_star_mission_chapter_award_req', request.data);
          } else if (type === 89603) {
            input = unpack('pb_star_mission_skill_req', request.data);
          } else if (type === 89604) {
            input = unpack('pb_star_mission_skill_reset_req', request.data);
          }
          const service = battleRecords.supports(type) ? battleRecords : commonMap.supports(type) ? commonMap : starMission;
          const result = await service.execute(type, input);
          if (result?.data?.length) send(seq, result.data); else send(seq);
          log({ event: 'battle_core_committed', type, seq, detail: result?.value ?? null });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'battle_core_rejected', type, seq, code, message: error.message, payloadHead: payloadBytes(request.data, 64) });
        }
        return;
      }
      if (tasks.supports(type)) {
        let taskInput;
        try {
          // CommonTaskCmd.req_finish_common_task encodes the task id or an id list as ETF,
          // while linear tasks always carry one id.
          taskInput = type === 9005
            ? await etfArgument(request.data, 'Invalid common task payload')
            : await singleIdArgument(request.data, 'Invalid linear task payload');
          const result = tasks.execute(type, taskInput);
          send(seq, result.data);
          log({ event: type === 9005 ? 'common_task_committed' : 'linear_task_committed', type, seq, taskInput, changes: result.value.res_change.changes.length });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: type === 9005 ? 'common_task_rejected' : 'linear_task_rejected', type, seq, taskInput, code, message: error.message });
        }
        return;
      }
      if (everyTasks.supports(type)) {
        let input;
        try {
          input = await etfArgument(request.data, 'Invalid every-task payload', { optional: [9006, 9007, 9009].includes(type) });
          const result = everyTasks.execute(type, input);
          send(seq, result.data);
          // The activity statistic belongs to the claiming role; broadcasting
          // it would overwrite other players' local progress.
          publishResultPushes(result.pushes, { kind: 'role', roleId: connectionRoleId });
          everyTasks.logClaim(result);
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'every_task_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (hundredDraw.supports(type)) {
        try {
          const input = hundredDraw.decode(type, request.data ?? Buffer.alloc(0));
          const result = hundredDraw.execute(type, input);
          send(seq, result.data);
          log({ event: 'hundred_draw_command_committed', type, seq, ...result.valueForLog });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'hundred_draw_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (bonusDraw.supports(type)) {
        try {
          if (type === bonusDraw.commands.switch) {
            // Cmd.c2s_back carries no protobuf schema for 101902, so the client
            // decodes this reply body as an Erlang term. Send the authoritative
            // current pool as a map field named cur_pool.
            const drawTid = Number(await etfArgument(request.data, 'Invalid bonus draw switch payload'));
            const result = bonusDraw.execute(type, drawTid);
            const reply = new E.OtpErlangMap(new Map([[new E.OtpErlangBinary(Buffer.from('cur_pool')), result.value.cur_pool]]));
            send(seq, await encodeEtf(reply));
            log({ event: 'bonus_draw_switch_committed', type, seq, ...result.valueForLog });
          } else {
            const input = bonusDraw.decode(type, request.data ?? Buffer.alloc(0));
            const result = bonusDraw.execute(type, input);
            send(seq, result.data);
            log({ event: 'bonus_draw_command_committed', type, seq, ...result.valueForLog });
          }
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'bonus_draw_command_rejected', type, seq, code, message: error.message, payloadHead: payloadBytes(request.data, 64) });
        }
        return;
      }
      if (drawActivity.supports(type)) {
        try {
          const argument = DRAW_ACTIVITY_ETF_COMMANDS.has(Number(type))
            ? await etfArgument(request.data, 'Invalid draw activity payload', { optional: true })
            : undefined;
          const value = argument && typeof argument === 'object' ? argument.value ?? argument : argument;
          const times = value != null && Number.isFinite(Number(value)) ? Number(value) : undefined;
          const result = drawActivity.execute(type, {
            etf: value,
            bytes: request.data ?? Buffer.alloc(0),
            times
          });
          send(seq, result.data);
          log({ event: 'draw_activity_command_committed', type, seq, ...result.valueForLog });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'draw_activity_command_rejected', type, seq, code, message: error.message, payloadHead: payloadBytes(request.data, 64) });
        }
        return;
      }
      if (activityRead.supports(type)) {
        try {
          const etfValue = fishingEtfTypes.has(type)
            ? await etfArgument(request.data, 'Invalid fishing activity payload', { optional: true })
            : undefined;
          const result = activityRead.execute(type, request.data, { etfValue });
          send(seq, result.data);
          const event = ({
            110301: 'fishing_cast_committed', 110302: 'fishing_collect_committed',
            110303: 'fishing_top_sent', 110304: 'fishing_codex_award_committed',
            110305: 'fishing_map_unlock_committed', 110306: 'fishing_rod_changed',
            110307: 'fishing_level_award_committed', 110308: 'fishing_record_sent',
            110309: 'fishing_rank_award_committed', 110310: 'fishing_progress_award_committed',
            110311: 'fishing_batch_collect_committed'
          })[type] ?? 'activity_read_committed';
          log({ event, type, seq, ...result.valueForLog });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'activity_read_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (cms.supports(type)) {
        try {
          const cmsTid = await singleIdArgument(request.data, 'Invalid CMS type');
          const result = cms.execute(cmsTid);
          send(seq, result.data);
          log({ event: 'cms_questions_sent', type, seq, cmsTid, questionCount: result.value.question_list.length });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'cms_questions_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (guildNationAssist.supports(type)) {
        try {
          let unexpected = null;
          if (request.data?.length) {
            let decoded;
            try {
              decoded = await decodeEtf(request.data);
            } catch {
              throw new GameError(1, 'Invalid guild nation assist-list payload');
            }
            const value = decoded?.value ?? decoded;
            const isNilAtom = decoded?.constructor?.name === 'OtpErlangAtom' && decoded.value === 'nil';
            const isEmptyList = Array.isArray(value) && value.length === 0;
            if (!isNilAtom && !isEmptyList) unexpected = value;
          }
          if (unexpected !== null) throw new GameError(1, 'Guild nation assist list takes no parameters');
          const result = guildNationAssist.execute(null);
          send(seq, result.data);
          log({ event: 'guild_nation_assist_list_sent', type, seq, guildId: result.guildId, assistCount: result.value.list.length });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'guild_nation_assist_list_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (accRecharge.supports(type)) {
        try {
          const result=accRecharge.execute(request.data);
          send(seq,result.data);
          log({event:'acc_recharge_committed',type,seq});
        }catch(error){
          const code=error instanceof GameError?error.code:2;
          send(seq,Buffer.alloc(0),{err:code});
          log({event:'acc_recharge_rejected',type,seq,code,message:error.message,payloadHead:payloadBytes(request.data,64)});
        }
        return;
      }
      if (groupBuyAct.supports(type)) {
        try {
          const result = groupBuyAct.execute(type, request.data);
          send(seq, result.data);
          log({
            event: type === 100601 ? 'group_buy_server_data_sent' : 'group_buy_award_committed',
            type, seq, actId: result.value?.act_id ?? result.value?.actId
          });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({
            event: 'group_buy_rejected', type, seq, code, message: error.message,
            payloadHead: payloadBytes(request.data, 64)
          });
        }
        return;
      }
      if (dragonLandAct.supports(type)) {
        try {
          const result = dragonLandAct.execute(type, request.data);
          send(seq, result.data);
          log({ event: 'dragon_land_command_committed', type, seq, actId: result.actId });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({
            event: 'dragon_land_rejected', type, seq, code, message: error.message,
            payloadHead: payloadBytes(request.data, 64)
          });
        }
        return;
      }
      if (overallPvp.supports(type)) {
        try {
          const etfValue = OVERALL_PVP_PB_TYPES.has(type)
            ? null
            : await etfArgument(request.data, 'Invalid overall PVP payload', { optional: true });
          const result = await overallPvp.execute(type, null, { etf: etfValue });
          send(seq, result.data ?? Buffer.alloc(0));
          log({ event: 'overall_pvp_committed', type, seq });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({
            event: 'overall_pvp_rejected', type, seq, code, message: error.message,
            payloadHead: payloadBytes(request.data, 64)
          });
        }
        return;
      }
      if (actReward.supports(type)) {
        try {
          // Sign-in and festival boards carry their argument list as an Erlang
          // term; the protobuf commands keep their request body untouched.
          const etfValue = ACT_REWARD_ETF_TYPES.has(type)
            ? await etfArgument(request.data, 'Invalid activity payload', { optional: true })
            : undefined;
          const result = actReward.execute(type, request.data, { etf: etfValue });
          send(seq, result.data ?? Buffer.alloc(0));
          log({ event: 'act_reward_committed', type, seq });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({
            event: 'act_reward_rejected', type, seq, code, message: error.message,
            payloadHead: payloadBytes(request.data, 64)
          });
        }
        return;
      }
      if (diamondBankAct.supports(type)) {
        let actId;
        try {
          if (type === 110201) {
            const result = diamondBankAct.execute(type, request.data);
            send(seq, result.data);
            actId = result.actId;
          } else {
            actId = await singleIdArgument(request.data, 'Invalid diamond bank activity id');
            const result = diamondBankAct.execute(type, null, actId);
            send(seq, result.data);
          }
          log({ event: 'diamond_bank_command_committed', type, seq, actId });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({
            event: 'diamond_bank_rejected', type, seq, actId, code, message: error.message,
            payloadHead: payloadBytes(request.data, 64)
          });
        }
        return;
      }
      if (freePrivilegeAct.supports(type)) {
        let actId;
        try {
          actId = await singleIdArgument(request.data, 'Invalid free privilege activity id');
          const result = freePrivilegeAct.execute(type, null, actId);
          send(seq, result.data);
          log({ event: 'free_privilege_command_committed', type, seq, actId });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({
            event: 'free_privilege_rejected', type, seq, actId, code, message: error.message,
            payloadHead: payloadBytes(request.data, 64)
          });
        }
        return;
      }
      if (explorationAct.supports(type)) {
        try {
          const result = await explorationAct.execute(type, request.data ?? Buffer.alloc(0));
          send(seq, result.data);
          log({ event: 'exploration_command_committed', type, seq });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({
            event: 'exploration_command_rejected', type, seq, code, message: error.message,
            payloadHead: payloadBytes(request.data, 64)
          });
        }
        return;
      }      if (slotGameAct.supports(type)) {
        try {
          const input = slotGameAct.decode(type, request.data ?? Buffer.alloc(0));
          const result = slotGameAct.execute(type, input);
          send(seq, result.data);
          log({
            event: type === 110801 ? 'slot_game_go_committed' : 'slot_game_draw_committed',
            type, seq, actId: result.actId, awardLibTid: result.awardLibTid,
            drawIndex: result.drawIndex, multiplier: result.multiplier
          });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({
            event: 'slot_game_rejected', type, seq, code, message: error.message,
            payloadHead: payloadBytes(request.data, 64)
          });
        }
        return;
      }
      if (minigameAct.supports(type)) {
        try {
          const input = await minigameAct.decode(type, request.data ?? Buffer.alloc(0));
          const result = minigameAct.execute(type, input);
          send(seq, result.data);
          log({ event: 'minigame_command_committed', type, seq, card: minigameAct.commandCard(type), actKey: result.actKey });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'minigame_rejected', type, seq, code, message: error.message, payloadHead: payloadBytes(request.data, 64) });
        }
        return;
      }
      if (hundredAcc.supports(type)) {
        try {
          const decoded = await decodeEtf(request.data);
          const groups = decoded?.value ?? decoded;
          const result = hundredAcc.execute(groups);
          send(seq, result.data);
          log({ event: 'hundred_acc_committed', type, seq, groups: result.value.groups });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'hundred_acc_rejected', type, seq, code, message: error.message, payloadHead: payloadBytes(request.data, 64) });
        }
        return;
      }
      if (firstRecharge.supports(type)) {
        try {
          const result = firstRecharge.execute();
          send(seq, result.data);
          log({ event: 'first_recharge_claimed', type, seq, changes: result.value.res.changes.length });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'first_recharge_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (rechargeBonus.supports(type)) {
        try {
          const decoded = await decodeEtf(request.data);
          const result = rechargeBonus.execute(type, decoded?.value ?? decoded);
          send(seq, result.data);
          log({ event: 'recharge_bonus_committed', type, seq });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'recharge_bonus_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (lineFirstRecharge.supports(type)) {
        try {
          let value;
          if (type === 102101) value = await singleIdArgument(request.data, 'Invalid linear first-recharge choice');
          else {
            const decoded = await decodeEtf(request.data);
            value = decoded?.value ?? decoded;
          }
          const result = lineFirstRecharge.execute(type, value);
          send(seq, result.data);
          log({ event: type === 102101 ? 'line_first_recharge_choice_committed' : 'line_first_recharge_award_committed', type, seq });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'line_first_recharge_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (rechargeRebateReset.supports(type)) {
        try {
          const decoded = await decodeEtf(request.data);
          const result = rechargeRebateReset.execute(type, decoded?.value ?? decoded);
          send(seq, result.data);
          log({ event: 'recharge_rebate_reset_committed', type, seq, actId: result.value.act_info.act_id, changes: result.value.res.changes.length });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'recharge_rebate_reset_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (heroDrawActivity.supports(type)) {
        let activityId;
        try {
          activityId = await singleIdArgument(request.data, type === 100301 ? 'Invalid hero draw activity task' : 'Invalid hero draw genre');
          const result = type === 100301
            ? heroDrawActivity.claimTask(activityId)
            : heroDrawActivity.selectGenre(activityId);
          if (result.data.length) send(seq, result.data); else send(seq);
          log({ event: type === 100301 ? 'hero_draw_task_claimed' : 'hero_draw_genre_selected', type, seq, activityId, ...result.valueForLog });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'hero_draw_activity_rejected', type, seq, activityId, code, message: error.message });
        }
        return;
      }
      if (welfare.supports(type)) {
        try {
          const result = await welfare.execute(type, request.data, { connection: id, seq });
          const data = type === 16005
            ? groupBuyAct.augmentPurchaseResponse(result.data, result.value?.recharge_id)
            : result.data;
          send(seq, data);
          log({ event: 'welfare_committed', type, seq, groupBuyActSync: type === 16005 && data !== result.data });
        } catch (error) {
          // RechargeMgr has a dedicated localized message for 16016. The
          // wallet's 307 is an internal QuickSDK code with no ErrorTable text.
          const code = error instanceof GameError ? (error.code === 307 ? 16016 : error.code) : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'welfare_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (upStarGift.supports(type)) {
        // 31052 是 protobuf pb_up_star_gift_req，31053 是 ETF 版本号；分成两条
        // 解码路径，避免把 protobuf 当 ETF 解析成 code 1。免费任务奖励由
        // UpStarGiftTable、玩家养成状态和模块 92 领取位共同结算；充值礼包行
        // 仍走 RechargeMgr，不在 31052 中发放。
        try {
          const input = type === 31052
            ? unpackRequest('pb_up_star_gift_req', request.data)
            : await singleIdArgument(request.data, 'Invalid up-star gift version');
          const result = upStarGift.execute(type, input);
          if (result.data?.length) send(seq, result.data); else send(seq);
          log({ event: 'up_star_gift_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'up_star_gift_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (actShop.supports(type)) {
        try {
          const schema = type === 104802
            ? 'pb_act_buy_goods_req'
            : type === 104803
              ? 'pb_act_shop_level_rewards_req'
              : 'pb_act_shop_info_req';
          const input = unpackRequest(schema, request.data);
          const result = actShop.execute(type, input);
          send(seq, result.data);
          log({ event: 'act_shop_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'act_shop_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (buySkinAct.supports(type)) {
        try {
          const input = unpackRequest('pb_buy_skin_free_req', request.data);
          const result = buySkinAct.execute(type, input);
          send(seq, result.data);
          log({ event: 'buy_skin_free_award_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'buy_skin_free_award_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (benefitCommerce.supports(type)) {
        // 块 I（PAY-*）的礼包/通行证/基金/拍卖命令入口。可结算的命令在这里真实
        // 扣发并写回登录模块；配置表缺失的命令返回 5 与具体原因，避免用固定空包
        // 冒充已实现。请求编码按 tcp-commands.md：标为 protobuf 的命令先按 schema
        // 解码，解不开时才回退 ETF 路径，避免真实客户端在进入拒绝分支前先拿到 code 1。
        const schema = benefitCommerce.requestSchema(type);
        const card = benefitCommerce.refusals.get(Number(type))?.card ?? null;
        try {
          let input;
          if (schema) {
            try {
              input = unpackRequest(schema, request.data);
            } catch {
              input = await etfArgument(request.data, 'Invalid benefit payload', { optional: true });
            }
          } else {
            input = await etfArgument(request.data, 'Invalid benefit payload', { optional: true });
          }
          const result = benefitCommerce.execute(type, input, schema);
          send(seq, result.data);
          log({ event: 'benefit_command_committed', type, seq });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'benefit_command_rejected', type, seq, code, card, schema, message: error.message, payloadHead: payloadBytes(request.data, 32) });
        }
        return;
      }
      if (wishTreasure.supports(type)) {
        let awardId;
        try {
          awardId = await singleIdArgument(request.data, 'Invalid wish-treasure award');
          const result = wishTreasure.claim(awardId);
          send(seq, result.data);
          log({ event: 'wish_treasure_committed', type, seq, awardId, rewardTid: result.value.res.changes[0]?.tid });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'wish_treasure_rejected', type, seq, awardId, code, message: error.message });
        }
        return;
      }
      if (wishTree.supports(type)) {
        let input;
        try {
          if (type === 91704) input = unpack('pb_wish_tree_select_req', request.data);
          else input = await singleIdArgument(request.data, 'Invalid wish-tree argument');
          const result = wishTree.execute(type, input);
          if (result.data?.length) send(seq, result.data); else send(seq);
          log({
            event: 'wish_tree_committed', type, seq,
            wishType: result.value?.type,
            awardTid: result.value?.award_tid,
            changes: result.value?.res?.changes?.length ?? 0
          });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'wish_tree_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if(sprint.supports(type)||wallet&&type===16003){
        try{
          if(type===16003){const decoded=await decodeEtf(request.data);const value=decoded?.value??decoded;const bytes=Buffer.isBuffer(value)?value:Array.isArray(value)?Buffer.from(value):null;wallet.acknowledge(bytes?bytes.toString():value);send(seq);}
          else{const claim=unpack('pb_sprint_rank_task_receive_req',request.data);log({event:'sprint_claim_requested',actId:claim.act_id,taskIds:claim.task_tid_list});const result=await sprint.execute(claim);send(seq,result.data);}
          log({event:type===16003?'recharge_acknowledged':'sprint_reward_committed',type,seq});
        }catch(error){const code=error instanceof GameError?error.code:2;send(seq,Buffer.alloc(0),{err:code});log({event:'gameplay_rejected',type,seq,code,message:error.message});}
        return;
      }
      if (wallet && type === 16004) {
        let productId;
        try {
          const decoded = await decodeEtf(request.data);
          const value = decoded?.value ?? decoded;
          const args = Array.isArray(value) ? value : [value];
          if (args.length < 3) throw new GameError(1, 'Invalid voucher recharge payload');
          productId = Number(args[0]);
          const options = rechargeOptions(args[1]);
          const itemTid = Number(args[2]);
          if (!Number.isSafeInteger(itemTid) || itemTid < 0) throw new GameError(1, 'Invalid recharge payment item');
          if (!wallet.isBuySkinProduct(productId)) {
            wallet.assertPurchaseAvailable({ product_id: productId, extra_buy: options.is_extra_buy, activity_id: options.activity_id, activity_version: options.activity_version, period: options.period, day_index: options.day_index, buy_skin_tid: options.buy_skin_tid });
          }
          let order;
          if (itemTid === 0) {
            // RechargeMgr sends zero for normal balance payment.
            order = wallet.buy({ account_id: wallet.accountId, product_id: productId, request_id: 'native:' + id + ':' + seq, extra_buy: options.is_extra_buy, activity_id: options.activity_id, activity_version: options.activity_version, period: options.period, day_index: options.day_index, buy_skin_tid: options.buy_skin_tid });
          } else {
            const product = wallet.paymentProduct(productId);
            if (!product) throw new GameError(5, 'Unsupported voucher recharge product');
            const sku = voucher.sku();
            if (itemTid !== sku.item_tid) throw new GameError(5, 'Unsupported voucher item');
            // Native 16004 carries no voucher count. Use every available voucher
            // up to the order maximum and charge the remainder to balance.
            const available = voucher.balance().quantity;
            const maximum = voucher.autoCount(product.price_cents);
            const voucherCount = Math.min(available, maximum);
            if (voucherCount <= 0) throw new GameError(302, 'Voucher balance is insufficient');
            order = wallet.buy({ account_id: wallet.accountId, product_id: productId, request_id: 'native:' + id + ':' + seq, voucher_count: voucherCount, extra_buy: options.is_extra_buy, activity_id: options.activity_id, activity_version: options.activity_version, period: options.period, day_index: options.day_index, buy_skin_tid: options.buy_skin_tid });
          }
          send(seq, Buffer.from(order.notification, 'base64'));
          log({ event: 'voucher_recharge_committed', type, seq, productId, itemTid, orderId: order.order_id, voucherQuantity: order.voucher_quantity, voucherAmountCents: order.voucher_amount_cents, balancePaidCents: order.balance_paid_cents, extraBuy: options.is_extra_buy, period: options.period, dayIndex: options.day_index, additionalPurchase: order.daily_discount_additional });
        } catch (error) {
          // The native recharge UI maps 16016 to RechargeErr.RECHARGE_COUNT_NOT_ENOUGH.
          // Keep the wallet's internal 307 for QuickSDK, whose protocol uses 80001.
          const code = error instanceof GameError ? (error.code === 307 ? 16016 : error.code) : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'voucher_recharge_rejected', type, seq, code, message: error.message, payloadHead: payloadBytes(request.data, 160) });
        }
        return;
      }
      if (teamSuggest.supports(type)) {
        try {
          let result;
          if (type === 88802) {
            result = teamSuggest.active(unpackRequest('pb_hero_team_suggest_active', request.data));
          } else if (type === 88803) {
            result = teamSuggest.select(await singleIdArgument(request.data, 'Invalid team suggestion selection'));
          } else {
            const decoded = await decodeEtf(request.data);
            result = teamSuggest.claim(decoded?.value ?? decoded);
          }
          send(seq, result.data);
          log({ event: 'team_suggest_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'team_suggest_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (teamGenre.supports(type)) {
        try {
          const decoded = request.data?.length ? await decodeEtf(request.data) : undefined;
          const result = teamGenre.execute(type, decoded?.value ?? decoded);
          send(seq, result.data);
          log({ event: 'team_genre_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'team_genre_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (features.supports(type)) {
        try {
          const result = features.execute(type, await decodeEtf(request.data));
          send(seq, result.data); log({ event: 'feature_committed', type, seq });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code }); log({ event: 'feature_rejected', type, seq, code });
        }
        return;
      }
      // A2-ARENA BATTLE-SWAPARENA 4031-4040
      if (swapArena.supports(type)) {
        try {
          const decoded = type !== 4038 && request.data?.length ? await decodeEtf(request.data) : undefined;
          const input = type === 4038
            ? unpack('pb_swap_arena_rank_award_req', request.data ?? Buffer.alloc(0))
            : (decoded?.value ?? decoded);
          const result = await swapArena.execute(type, input);
          send(seq, result.data);
          log({ event: 'swap_arena_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'swap_arena_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      // A2-ARENA BATTLE-HUNTERARENA 84001-84011
      if (hunterArena.supports(type)) {
        try {
          const input = type === 84009 ? unpack('pb_hunter_arena_set_report_lock', request.data ?? Buffer.alloc(0)) : (request.data?.length ? (await decodeEtf(request.data))?.value : undefined);
          const result = await hunterArena.execute(type, input);
          send(seq, result.data);
          log({ event: 'hunter_arena_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'hunter_arena_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      // A2-ARENA BATTLE-ARENACONTEST 83301-83315
      if (arenaContest.supports(type)) {
        try {
          const input = (type === 83304 || type === 83314) ? unpack(type === 83304 ? 'pb_arena_contest_guess_req' : 'pb_arena_contest_guess_award_req', request.data ?? Buffer.alloc(0)) : (request.data?.length ? await decodeEtf(request.data) : undefined);
          const result = await arenaContest.execute(type, input?.value ?? input);
          send(seq, result.data);
          log({ event: 'arena_contest_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'arena_contest_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      // A2-ARENA BATTLE-PLAYMATCH 98900-98901
      if (playMatch.supports(type)) {
        try {
          const input = request.data?.length ? (await decodeEtf(request.data))?.value : undefined;
          const result = await playMatch.execute(type, input);
          send(seq, result.data);
          log({ event: 'play_match_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'play_match_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      // A2-ARENA BATTLE-OVERALLMATCH 120001
      if (overallMatch.supports(type)) {
        try {
          const input = unpack('pb_overall_match_start_req', request.data ?? Buffer.alloc(0));
          const result = await overallMatch.execute(type, input);
          send(seq, result.data);
          log({ event: 'overall_match_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'overall_match_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      // Card BATTLE-TOURNAMENT: TournamentCmd 88501-88511.
      if (tournament.supports(type)) {
        try {
          const schema = TOURNAMENT_PROTOBUF_COMMANDS[type];
          const input = schema
            ? unpack(schema, request.data)
            : (request.data?.length ? (await decodeEtf(request.data))?.value : undefined);
          const result = await tournament.execute(type, input);
          send(seq, result.data ?? Buffer.alloc(0));
          log({ event: 'tournament_committed', type, seq, won: result.value?.won ?? null, stage: result.value?.stage ?? null });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'tournament_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      // Card BATTLE-TOPARENA: TopArenaCmd 98500-98602.
      if (topArena.supports(type)) {
        try {
          const schema = TOP_ARENA_PROTOBUF_COMMANDS[type];
          const input = schema
            ? unpack(schema, request.data)
            : (request.data?.length ? (await decodeEtf(request.data))?.value : undefined);
          const result = await topArena.execute(type, input);
          send(seq, result.data ?? Buffer.alloc(0));
          log({ event: 'top_arena_committed', type, seq });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'top_arena_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      // Card BATTLE-MARTIALCLUBACT: MartialClubActCmd 84431-84432.
      if (martialClubAct.supports(type)) {
        try {
          const input = request.data?.length ? (await decodeEtf(request.data))?.value : undefined;
          const result = await martialClubAct.execute(type, input);
          send(seq, result.data);
          log({ event: 'martial_club_act_committed', type, seq, changed: result.value?.changes ?? null });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'martial_club_act_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      // Card BATTLE-MARTIALCLUB: MartialClubCmd 84401 + 84404-84426.
      if (martialClub.supports(type)) {
        try {
          const input = isMartialClubEtfRequest(type)
            ? (request.data?.length ? (await decodeEtf(request.data))?.value : undefined)
            : unpack(MARTIAL_CLUB_REQUEST_SCHEMAS[type], request.data);
          const result = await martialClub.execute(type, input);
          send(seq, result.data);
          log({ event: 'martial_club_committed', type, seq, bossTid: result.value?.bossTid ?? null });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'martial_club_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (peakTower.supports(type)) {
        try {
          const input = type === 1103 ? unpack('peak_tower_sweeps_req', request.data) : (request.data?.length ? (await decodeEtf(request.data))?.value : undefined);
          const result = await peakTower.execute(type, input);
          send(seq, result.data);
          log({ event: 'peak_tower_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'peak_tower_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (generalDungeon.supports(type)) {
        try {
          let input;
          if (type === 78102 || type === 78104 || type === 78107) {
            const decoded = request.data?.length ? await decodeEtf(request.data) : undefined;
            input = decoded?.value ?? decoded;
          } else {
            const schemas = {
              78101: 'pb_dungeon_event_exe',
              78103: 'pb_enter_dungeon_level',
              78105: 'pb_dungeon_event_active',
              78106: 'pb_dungeon_sync_map'
            };
            input = unpack(schemas[type], request.data);
          }
          const result = await generalDungeon.execute(type, input);
          if (!result.noReply) send(seq, result.data);
          log({ event: 'general_dungeon_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'general_dungeon_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (fameHall.supports(type)) {
        try {
          const protobuf = { 91101: 'pb_fame_hall_enter_difficult', 91102: 'pb_fame_hall_choose_drop_req', 91103: 'pb_fame_hall_reward_req', 91104: 'pb_fame_hall_artifact_req' }[type];
          const input = protobuf ? unpack(protobuf, request.data) : (request.data?.length ? (await decodeEtf(request.data))?.value : undefined);
          const result = await fameHall.execute(type, input);
          if (!result.noReply) send(seq, result.data);
          log({ event: 'fame_hall_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'fame_hall_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (worldBoss.supports(type)) {
        try {
          const input = type === 91805 ? unpack('pb_world_boss_achieve_reward_req', request.data) : (request.data?.length ? (await decodeEtf(request.data))?.value : undefined);
          const result = await worldBoss.execute(type, input);
          if (!result.noReply) send(seq, result.data);
          log({ event: 'world_boss_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'world_boss_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (pitLord.supports(type)) {
        try {
          const result = await pitLord.execute(type, request.data?.length ? (await decodeEtf(request.data))?.value : undefined);
          if (!result.noReply) send(seq, result.data);
          log({ event: 'pit_lord_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'pit_lord_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (redCliff.supports(type)) {
        try {
          const decoded = request.data?.length ? await decodeEtf(request.data) : undefined;
          const input = decoded?.value ?? decoded;
          const result = await redCliff.execute(type, input);
          send(seq, result.data);
          log({ event: 'red_cliff_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'red_cliff_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (towerDefense.supports(type)) {
        try {
          let input;
          if (type === 97601) input = unpack('pb_tower_defense_garrison_req', request.data);
          else if (request.data?.length) { const decoded = await decodeEtf(request.data); input = decoded?.value ?? decoded; }
          const result = await towerDefense.execute(type, input);
          send(seq, result.data);
          log({ event: 'tower_defense_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'tower_defense_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (soulTrial.supports(type)) {
        try {
          const decoded = request.data?.length ? await decodeEtf(request.data) : undefined;
          const result = await soulTrial.execute(type, decoded?.value ?? decoded);
          send(seq, result.data);
          log({ event: 'soul_trial_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'soul_trial_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (scarletTrial.supports(type)) {
        try {
          const decoded = request.data?.length ? await decodeEtf(request.data) : undefined;
          const result = await scarletTrial.execute(type, decoded?.value ?? decoded);
          if (!result.noReply) send(seq, result.data);
          log({ event: 'scarlet_trial_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'scarlet_trial_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (campTower.supports(type)) {
        try {
          let input;
          if (type === 93601) input = unpack('pb_camp_tower_cross_award_req', request.data);
          else if (type === 93602) input = unpack('pb_camp_tower_first_award_req', request.data);
          else if (request.data?.length) { const decoded = await decodeEtf(request.data); input = decoded?.value ?? decoded; }
          const result = await campTower.execute(type, input);
          send(seq, result.data);
          log({ event: 'camp_tower_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'camp_tower_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (destinyPve.supports(type)) {
        try {
          const input = type === 104702 ? unpack('pb_destiny_pve_layer_info_req', request.data) : unpack('pb_destiny_pve_fight_req', request.data);
          const result = await destinyPve.execute(type, input);
          send(seq, result.data);
          if (result.serverUpdate) push(10301, result.serverUpdate);
          log({ event: 'destiny_pve_command_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'destiny_pve_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (rankAchieve.supports(type)) {
        try {
          const input = unpack('pb_rank_achieve_award_req', request.data);
          const result = rankAchieve.execute(input);
          send(seq, result.data);
          publishResultPushes(result.pushes, { kind: 'role', roleId: connectionRoleId });
          log({ event: 'rank_achieve_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'rank_achieve_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      // BATTLE-TRIPLEMATCHFIGHT (115001-115006), BATTLE-TRIMATCHTOWER
      // (119001-119003) and BATTLE-TRIMATCHPVP (121001-121004).
      if (triMatch.supports(type) || triMatchFight.supports(type) || triMatchTower.supports(type) || triMatchPvp.supports(type)) {
        try {
          const service = triMatch.supports(type) ? triMatch : triMatchFight.supports(type) ? triMatchFight : triMatchTower.supports(type) ? triMatchTower : triMatchPvp;
          const schema = triMatchSchemas[type];
          const input = schema
            ? unpack(schema, request.data)
            : (request.data?.length ? await decodeEtf(request.data) : undefined);
          const result = await service.execute(type, input);
          send(seq, result.data);
          log({ event: 'trimatch_committed', type, seq, ...result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'trimatch_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (ranks.supports(type)) {
        try {
          // RankCmd.batch_get_player_hero_rank (2004) is the only rank command
          // encoded with protobuf pb_batch_seq_rank; the other requests are ETF.
          const input = type === 2004 ? unpack('pb_batch_seq_rank', request.data) : await decodeEtf(request.data);
          const result = ranks.execute(type, input);
          send(seq, result.data); log({ event: 'rank_sent', type, seq, boardCount: result.value.client_list?.length ?? 1 });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code }); log({ event: 'rank_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (guildRoster.supports(type)) {
        try {
          const decoded = request.data?.length ? await decodeEtf(request.data) : undefined;
          const input = decoded?.value ?? decoded;
          const result = await guildRoster.execute(type, input);
          send(seq, result.data);
          publishResultPushes(result.pushes, { kind: 'guild', guildId: result.value?.guildId });
          log({ event: 'guild_roster_committed', type, seq, memberCount: result.value?.members?.length ?? result.value?.member_list?.length ?? null });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'guild_roster_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (lineups.supports(type)) {
        try {
          const input = lineups.isEtfRequest(type)
            ? (request.data?.length ? await decodeEtf(request.data) : undefined)
            : unpack(lineups.requestSchema(type), request.data);
          const result = lineups.execute(type, input);
          send(seq, result.data); log({ event: 'lineup_committed', type, seq });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'lineup_rejected', type, seq, code, errorName: error.name });
        }
        return;
      }
      if (artifactDrawAct.supports(type)) {
        try {
          const input = unpackRequest(artifactDrawActSchemas[type], request.data);
          const result = artifactDrawAct.execute(type, input);
          send(seq, result.data);
          log({ event: 'artifact_draw_act_committed', type, seq, actTid: input?.act_tid ?? null });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'artifact_draw_act_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (demigodAct.supports(type) || fantasyEquipAct.supports(type)) {
        try {
          const service = demigodAct.supports(type) ? demigodAct : fantasyEquipAct;
          let input = null;
          if (noParameterEtfCommands.has(Number(type))) {
            const unexpected = await etfArgument(request.data, 'Invalid fantasy activity payload', { optional: true });
            if (unexpected !== null) throw new GameError(1, 'Fantasy activity command takes no parameters');
          } else if (optionalScalarEtfActivityCommands.has(Number(type))) {
            input = await etfArgument(request.data, 'Invalid fantasy activity scalar', { optional: true });
          } else if (scalarEtfActivityCommands.has(Number(type))) {
            input = await etfArgument(request.data, 'Invalid fantasy activity scalar');
          } else {
            const schema = demigodActSchemas[type] ?? fantasyEquipActSchemas[type];
            input = unpackRequest(schema, request.data);
          }
          const result = service.execute(type, input);
          send(seq, result.data);
          log({ event: 'relic_activity_committed', type, seq, schema: result.schema });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'relic_activity_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (type === 601) {
        let drawRequest;
        try {
          drawRequest = unpackRequest('pb_draw_hero', request.data);
        } catch (error) {
          send(seq, Buffer.alloc(0), { err: error.code ?? 1 });
          log({ event: 'fantasy_shared_draw_rejected', type, seq, code: error.code ?? 1, message: error.message });
          return;
        }
        if (fantasySharedDraw.supports601(drawRequest.draw_lib)) {
          try {
            const result = fantasySharedDraw.execute601(drawRequest);
            send(seq, result.data);
            const pushes = Array.isArray(result.pushEvents) ? result.pushEvents : [];
            for (const event of pushes) {
              if (!Number.isSafeInteger(Number(event?.pushType)) || !Buffer.isBuffer(event?.data)) {
                logger({ event: 'realtime_push_skipped', sourceType: type, pushType: event?.pushType ?? null });
                continue;
              }
              publish(Number(event.pushType), event.data, { kind: 'role', roleId: connectionRoleId });
            }
            log({ event: 'fantasy_shared_draw_committed', type, seq, pool: result.pool, pushTypes: pushes.map(event => Number(event.pushType)), ...result.valueForLog });
          } catch (error) {
            const code = error instanceof GameError ? error.code : 2;
            send(seq, Buffer.alloc(0), { err: code });
            log({ event: 'fantasy_shared_draw_rejected', type, seq, code, message: error.message });
          }
          return;
        }
      }
      // 87618 is the resident demigod draw command. RecruitService owns the
      // atomic buy-and-draw flow and its pity/wish state; FantasyDrawService
      // retains ticket purchase as a directly tested helper for other callers.
      if (fantasyDraw.supports(type) && type !== 87618) {
        try {
          const result = type === 87617
            ? fantasyDraw.setWish(unpackRequest('pb_fantasy_equip_draw_wish_req', request.data))
            : fantasyDraw.buyTickets(await singleIdArgument(request.data, 'Invalid fantasy ticket purchase'));
          send(seq, result.data);
          log({ event: 'fantasy_draw_committed', type, seq });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'fantasy_draw_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (fantasyEquipment.supports(type)) {
        try {
          const requests = new Map([
            [87601, 'pb_fantasy_equip_put_on_req'],
            [87603, 'pb_fantasy_equip_take_off_req'],
            [87604, 'pb_fantasy_equip_bless_req'],
            [87605, 'pb_fantasy_equip_id'],
            [87606, 'pb_fantasy_equip_level_up_req'],
            [87607, 'pb_fantasy_equip_composite_req'],
            [87608, 'pb_fantasy_equip_dev_req'],
            [87609, 'pb_fantasy_equip_composite_req'],
            [87611, 'pb_fantasy_equip_lineup_custom_req'],
            [87613, 'pb_fantasy_equip_lineup_one_key_req'],
            [87614, 'pb_fantasy_formation_list'],
            [87615, 'pb_fantasy_awakening_req'],
            [87616, 'pb_fantasy_awakening_req']
          ]);
          const input = type === 87610
            ? await etfArgument(request.data, 'Invalid fantasy equipment synthesis')
            : unpackRequest(requests.get(type), request.data);
          const result = fantasyEquipment.execute(type, input);
          send(seq, result.data);
          log({ event: 'fantasy_equipment_committed', type, seq });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'fantasy_equipment_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (artifact.supports(type)) {
        try {
          const artifactInput = artifact.isProtobufRequest(type)
            ? artifact.decode(type, request.data ?? Buffer.alloc(0))
            : await etfArgument(request.data, 'Invalid artifact payload');
          const result = artifact.execute(type, artifactInput);
          send(seq, result.data);
          log({ event: 'artifact_command_committed', type, seq, ...result.valueForLog });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'artifact_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (equip.supports(type)) {
        try {
          let input = {};
          if (type === 1001) input = unpack('pb_equip_level_up_req', request.data);
          else if (type === 1002) input = unpack('pb_equip_forge_req', request.data);
          else if (type === 1003 || type === 1007) {
            const decoded = await decodeEtf(request.data);
            input = decoded?.value ?? decoded;
          } else if (type === 1004) input = unpack('pb_equip_refine_one_key_req', request.data);
          else if (type === 1005) input = unpack('pb_equip_inscription_req', request.data);
          else if (type === 1006) input = unpack('pb_equip_wear_req', request.data);
          else if (type === 1008) input = unpack('pb_equip_res_exchange_req', request.data);
          else if (type === 1009) input = unpack('pb_equip_refine_one_key_batch_req', request.data);
          const result = equip.execute(type, input);
          send(seq, result.data);
          log({ event: 'equip_committed', type, seq });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'equip_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (leaderEquip.supports(type)) {
        try {
          const input = request.data?.length ? unpack('pb_leader_equip_wear_req', request.data) : {};
          const result = leaderEquip.execute(type, input);
          send(seq, result.data);
          log({ event: 'leader_equip_wear_committed', type, seq, ...result.valueForLog });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'leader_equip_wear_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (relic.supports(type)) {
        try {
          let input;
          if ([89702, 89704, 89706].includes(type)) input = request.data?.length ? unpack('pb_req_recast_relic', request.data) : {};
          else if (type === 89705) input = request.data?.length ? unpack('pb_req_resolve_relic', request.data) : {};
          else if (type === 89708) input = request.data?.length ? unpack('pb_req_stage_relic', request.data) : {};
          else if (type === 89709) input = request.data?.length ? unpack('pb_relic_wear_req', request.data) : {};
          else input = await etfArgument(request.data, 'Invalid relic payload');
          const result = relic.execute(type, input);
          send(seq, result.data);
          log({ event: 'relic_committed', type, seq, ...result.valueForLog });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'relic_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      const endgameDevelop = endgameDevelopServices.find(service => service.supports(type));
      if (endgameDevelop) {
        try {
          const decoded = endgameDevelop.decode(type, request.data);
          const input = decoded === undefined
            ? await etfArgument(request.data, 'Invalid endgame develop payload')
            : decoded;
          const result = endgameDevelop.execute(type, input);
          send(seq, result.data);
          log({ event: 'endgame_develop_committed', type, seq, ...result.valueForLog });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'endgame_develop_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (cabin.supports(type)) {
        try {
          const input = type === 83201 ? await decodeEtf(request.data) : unpack('pb_campsite_place', request.data);
          const result = cabin.execute(type, input?.value ?? input);
          send(seq, result.data);
          if (result.maximum) {
            const update = await encodeEtf([connectionRoleId, CABIN_OCCUPANCY_STAT, result.maximum]);
            publish(2001, update, { kind: 'role', roleId: connectionRoleId });
          }
          log({ event: 'cabin_committed', type, seq, ...result.valueForLog });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'cabin_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (intelli.supports(type)) {
        try {
          const schema = type === 701 ? 'pb_intelli_unlock_req' : 'pb_intelli_batch_handle';
          const input = request.data?.length ? unpack(schema, request.data) : {};
          const result = intelli.execute(type, input);
          send(seq, result.data);
          log({ event: 'intelli_committed', type, seq, ...result.valueForLog });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'intelli_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (houseAssistant.supports(type)) {
        try {
          const schema = type === 88203
            ? 'pb_house_assistant_trial_req'
            : type === 88204
              ? 'pb_house_assistant_trial_cancel_req'
              : 'pb_house_assistant_use_req_list';
          const input = request.data?.length ? unpack(schema, request.data) : {};
          const result = houseAssistant.execute(type, input);
          send(seq, result.data);
          log({ event: 'house_assistant_committed', type, seq, ...result.valueForLog });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'house_assistant_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (assistant.supports(type)) {
        try {
          if (type === ASSISTANT_COMMANDS.SET_FUNC) {
            const result = assistant.setFunc(request.data);
            send(seq, result.data);
            log({ event: 'assistant_committed', type, seq, updatedTids: result.updatedTids });
          } else if (type === ASSISTANT_COMMANDS.DO_COMMAND) {
            const result = assistant.doCommand(request.data);
            send(seq, result.data);
            log({ event: 'assistant_committed', type, seq, tid: result.tid, count: result.count });
          } else {
            let arg;
            if (request.data?.length) {
              const decoded = await decodeEtf(request.data);
              arg = decoded?.value ?? decoded;
            }
            const result = assistant.startTry(arg);
            send(seq, await encodeEtf(result.value));
            log({ event: 'assistant_committed', type, seq, openTime: result.openTime });
          }
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'assistant_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (recruit.supports(type)) {
        try {
          let input;
          if ([601, 642, 657, 673, 87617].includes(type)) {
            const schema = type === 601
              ? 'pb_draw_hero'
              : type === 673
                ? 'pb_draw_marquee_req'
                : type === 87617
                  ? 'pb_fantasy_equip_draw_wish_req'
                  : 'pb_draw_choose_wish_req';
            input = request.data?.length ? unpack(schema, request.data) : {};
          } else if (request.data?.length) {
            const decoded = await decodeEtf(request.data), value = decoded?.value ?? decoded;
            input = Array.isArray(value) && value.length === 1 ? value[0] : value;
          }
          const result = recruit.execute(type, input);
          send(seq, result.data);
          publishResultPushes(result.pushes, { kind: 'role', roleId: connectionRoleId });
          if (type === 601) {
            const heroGrowth = growthRoad.syncHeroStatistics();
            if (heroGrowth.push) publishResultPushes([heroGrowth.push], { kind: 'role', roleId: connectionRoleId });
            const featureNotifications = store.transaction((model, db) => {
              const added = features.reconcileModel(model);
              if (!added.length) return [];
              syncPermitsInModel(model);
              return features.onlineNotificationsForIds(added, model, db);
            });
            for (const notification of featureNotifications) {
              publish(notification.type, notification.data, { kind: 'role', roleId: connectionRoleId });
            }
          }
          log({ event: 'recruit_committed', type, seq, responseBytes: result.data.length, pushCount: result.pushes?.length ?? 0, ...result.valueForLog });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'recruit_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (handbook.supports(type)) {
        let heroId;
        try {
          let result;
          if (type === 644) {
            heroId = await singleIdArgument(request.data, 'Invalid hero handbook hero');
            result = handbook.raiseOne(heroId);
          } else if (type === 645) {
            const input = unpack('pb_hero_handbook_raise_one_key_req', request.data);
            result = handbook.raiseOneKey(input.hero_id ?? []);
          } else {
            heroId = request.data?.length ? await singleIdArgument(request.data, 'Invalid hero handbook hero') : undefined;
            result = handbook.claimOwnAward(heroId);
          }
          send(seq, result.data);
          log({ event: 'hero_handbook_committed', type, seq, heroId, recordCount: result.value.records?.length ?? 1, changedTids: result.value.changedTids });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'hero_handbook_rejected', type, seq, heroId, code, message: error.message });
        }
        return;
      }
      if (heroExtra.supports(type)) {
        try {
          let input;
          if (type === 614) input = unpackRequest('hero_chip_use', request.data);
          else if (type === 663) input = unpackRequest('pb_hero_reforge_req', request.data);
          else input = await singleIdArgument(request.data, 'Invalid hero command hero id');
          const result = heroExtra.execute(type, input);
          send(seq, result.data);
          if (type === 614) {
            const heroGrowth = growthRoad.syncHeroStatistics();
            if (heroGrowth.push) publishResultPushes([heroGrowth.push], { kind: 'role', roleId: connectionRoleId });
          }
          log({ event: 'hero_extra_committed', type, seq, responseBytes: result.data.length, ...result.valueForLog });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'hero_extra_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      const heroCommand = heroCommandServices.find(service => service.supports(type));
      if (heroCommand) {
        let input;
        try {
          input = heroCommand.decode
            ? await heroCommand.decode(type, request.data, {
              unpack: unpackRequest,
              etf: async data => { const decoded = await decodeEtf(data); return decoded?.value ?? decoded; },
              singleId: singleIdArgument
            })
            : undefined;
          const result = heroCommand.execute(type, input);
          send(seq, result.data);
          publishResultPushes(result.pushes, { kind: 'role', roleId: connectionRoleId });
          if (heroCommand === heroDevelop) {
            const heroGrowth = growthRoad.syncHeroStatistics();
            if (heroGrowth.push) publishResultPushes([heroGrowth.push], { kind: 'role', roleId: connectionRoleId });
          }
          log({ event: 'hero_command_committed', type, seq, responseBytes: result.data.length, pushCount: result.pushes?.length ?? 0, ...result.valueForLog });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'hero_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      const itemCommand = itemCommandServices.find(service => service.supports(type));
      if (itemCommand) {
        try {
          const input = itemCommand.decode
            ? await itemCommand.decode(type, request.data, {
              unpack: unpackRequest,
              etf: async data => { const decoded = await decodeEtf(data); return decoded?.value ?? decoded; },
              singleId: singleIdArgument
            })
            : undefined;
          const result = itemCommand.execute(type, input);
          send(seq, result.data);
          publishResultPushes(result.pushes, { kind: 'role', roleId: connectionRoleId });
          log({ event: 'item_command_committed', type, seq, responseBytes: result.data.length, ...result.valueForLog });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'item_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (progression.supports(type)) {
        try {
          const input = type === 636 ? unpack('pb_hero_up_lv_req', request.data) : type === 640 ? unpack('pb_hero_wake_req', request.data) : await decodeEtf(request.data);
          const result = progression.execute(type, input?.value ?? input);
          send(seq, result.data);
          if (type === 639 || type === 640) {
            const heroGrowth = growthRoad.syncHeroStatistics();
            if (heroGrowth.push) publishResultPushes([heroGrowth.push], { kind: 'role', roleId: connectionRoleId });
          }
          const diagnostics = type === 636 ? {
            heroUid: String(input.hero_uid),
            cellIndex: input.cell_index,
            upLvCount: input.up_lv_count,
            newLv: result.value.new_lv,
            changedHeroes: result.value.change_hero_list.map(hero => ({ uid: String(hero.uid), level: hero.level })),
            responseBytes: result.data.length,
            responseSha256: crypto.createHash('sha256').update(result.data).digest('hex')
          } : {};
          log({ event: 'hero_progression_committed', type, seq, ...diagnostics });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'hero_progression_rejected', type, seq, code, errorName: error.name });
        }
        return;
      }
      if (heroMastery.supports(type)) {
        try {
          const decoded = await decodeEtf(request.data);
          const input = decoded?.value ?? decoded;
          const result = heroMastery.execute(type, input);
          send(seq, result.data);
          log({
            event: 'hero_mastery_committed', type, seq,
            heroTid: String(result.value.hero.tid),
            masteryLevel: result.value.hero.mastery_level ?? 0,
            masteryBreak: result.value.hero.mastery_break ?? 0,
            changes: result.value.res.changes.length
          });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'hero_mastery_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (magicCircle.supports(type)) {
        try {
          const input = type === 90402
            ? unpack('pb_magic_circle_level_up_req', request.data)
            : type === 90404
              ? unpack('pb_magic_circle_active_point_req', request.data)
              : await singleIdArgument(request.data, 'Invalid magic-circle id');
          const result = magicCircle.execute(type, input);
          send(seq, result.data);
          log({ event: 'magic_circle_committed', type, seq, ...result.valueForLog, changes: result.value.res_change.changes.length });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'magic_circle_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (destiny.supports(type)) {
        try {
          const result = await destiny.execute(type, request.data);
          send(seq, result.data);
          log({ event: 'destiny_node_committed', type, seq, curStage: result.value.destiny.cur_stage, changes: result.value.res_client.changes.length });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'destiny_node_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (norseRune.supports(type)) {
        try {
          const result = await norseRune.execute(type, request.data);
          send(seq, result.data);
          log({ event: 'norse_rune_committed', type, seq, wishLevel: result.value.level ?? undefined, exp: result.value.exp ?? undefined });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'norse_rune_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (heroFavor.supports(type)) {
        try {
          let input;
          if (type === 646) input = unpack('pb_hero_favour_gift_req', request.data);
          else if (type === 653) input = unpack('pb_hero_favour_level_award_req', request.data);
          else {
            const decoded = await decodeEtf(request.data);
            input = decoded?.value ?? decoded;
          }
          const result = heroFavor.execute(type, input);
          send(seq, result.data);
          log({ event: 'hero_favour_committed', type, seq, ...result.valueForLog });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'hero_favour_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (eliteMission.supports(type)) {
        try {
          let input;
          if (type === 87002) input = unpack('pb_elite_mission_box_award_req', request.data);
          else if (request.data?.length) {
            const decoded = await decodeEtf(request.data);
            input = decoded?.value ?? decoded;
          }
          const result = await eliteMission.execute(type, input);
          send(seq, result.data);
          logger({ event: 'elite_mission_committed', type, seq });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          logger({ event: 'elite_mission_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (type === 8000) {
        try {
          const requestData = unpack('pb_req_save_process', request.data);
          const data = store.transaction(model => pack('pb_req_save_process_back', saveGuideProcesses({
            model, codec, reqList: requestData.req_list ?? []
          })));
          send(seq, data);
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'guide_process_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (shop.supports(type)) {
        try {
          let input;
          if (type === 1201) input = unpackRequest('pb_req_buy_shop_item', request.data);
          else if (type === 1206) input = unpackRequest('pb_req_buy_history_item', request.data);
          else input = await etfArgument(request.data, 'Invalid shop payload', { optional: type === 1202 });
          const result = shop.execute(type, input, { connection: id, seq });
          // A null result means the request belongs to another shop family (pet-activity mall or an
          // unknown id); leave it to the legacy handlers below.
          if (result) {
            send(seq, result.data);
            log({ event: 'shop_committed', type, seq, shopId: result.value?.shop?.id ?? result.value?.shop_id ?? null });
            return;
          }
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'shop_rejected', type, seq, code, message: error.message });
          return;
        }
      }
      if (guide.supports(type)) {
        try {
          const decoded = request.data?.length ? await decodeEtf(request.data) : undefined;
          const result = await guide.execute(type, decoded?.value ?? decoded);
          // 8002 req_check_guide_net has no response schema and no c2s_back
          // registration, so a successful probe writes no frame back.
          if (result) send(seq, result.data);
          log({ event: 'guide_command_committed', type, seq, ...(result?.value ? { awardTid: result.value.awardTid, claimKey: result.value.claimKey, changes: result.value.res?.changes?.length } : {}) });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'guide_command_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (type === 1202) {
        // Hall entry asks for shop ids. Auto-refresh shops require one decodable group even when
        // their stock starts empty; the client dereferences group_data_bin during LoginFinish.
        let shopIds = [];
        try {
          const decoded = await decodeEtf(request.data);
          const value = decoded?.value ?? decoded;
          if (Array.isArray(value)) shopIds = value.filter(id => Number.isSafeInteger(id) && id > 0).slice(0, 32);
        } catch {}
        const autoRefreshIds = new Set([201, 202, 203, 204, 205, 206, 207]);
        const shopNow = Math.floor(clock() / 1000);
        const autoRefresh = pack('pb_shop_auto_refresh', {
          next_refresh_time: shopNow + 86400,
          limit_bought_count: 0,
          items_history_bought: []
        });
        const shops = petActivity.queryShops(shopIds).map(shop => {
          if (autoRefreshIds.has(Number(shop.id)) && !shop.items_groups.length) {
            shop.items_groups = [{ item_list: [], group_data_bin: autoRefresh }];
          }
          return shop;
        });
        send(seq, pack('pb_query_shops_back', { shops }));
        log({ event: 'shop_info_sent', type, seq, shopCount: shops.length, autoRefreshIds: shopIds.filter(id => autoRefreshIds.has(Number(id))), petShopId: shops.find(shop => Number(shop.id) === 5070005)?.id ?? null }); return;
      }
      if (type === 1201) {
        try {
          const requestData = unpack('pb_req_buy_shop_item', request.data);
          const result = petActivity.purchaseShop(requestData, { connection: id, seq });
          send(seq, result.data);
          log({ event: 'pet_activity_shop_purchase_committed', type, seq, shopId: requestData.shop_id, itemId: requestData.shop_item_id, count: requestData.count, duplicate: result.duplicate });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'pet_activity_shop_purchase_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if (type === 85901) {
        try {
          const actives = unpack('pb_recommend_gift_active_req', request.data).actives ?? [];
          // buy_times drives the client's remaining-purchase badge. Mirror the
          // same recharge_orders count that wallet purchase limits enforce.
          const buyCounts = store.inspect(db => new Map(db.prepare('SELECT product_id, count(*) AS n FROM recharge_orders GROUP BY product_id').all().map(row => [Number(row.product_id), Number(row.n)])));
          const activityState = petActivity.loginActivity();
          const runningIds = new Set([
            ...(activityState.act_list ?? []).map(entry => Number(entry.state_data?.act_id)),
            ...(activityState.act_parallel_list ?? []).flatMap(group => (group.states_data ?? []).map(entry => Number(entry.act_id)))
          ]);
          const pausedIds = new Set((activityState.act_pause_list ?? []).map(Number));
          const gift_list = actives.flatMap(active => {
            const actId = Number(active.act_tid);
            if (!runningIds.has(actId) || pausedIds.has(actId) || !calendar.isActivityRunning(actId, null, activityState)) return [];
            const petCfg = tables.PetActivity?.get(actId);
            const heroDraw = actId === heroDrawActivity.activityId;
            const configuredGifts = heroDraw
              ? new Set(heroDrawActivity.giftIds())
              : petCfg ? new Set((tables.GiftShop?.get(Number(petCfg.gift))?.gift ?? []).map(Number)) : null;
            const requestedGifts = (active.gift_id ?? []).map(Number).filter(id => !configuredGifts || configuredGifts.has(id));
            if (!requestedGifts.length) return [];
            return [{
              act_tid: actId,
              buy_list: requestedGifts.map(rechargeTid => ({
                recharge_tid: rechargeTid,
                buy_times: heroDraw ? heroDrawActivity.giftPurchaseCount(rechargeTid) : petCfg ? petActivity.giftPurchaseCount(rechargeTid) : (buyCounts.get(rechargeTid) ?? 0)
              }))
            }];
          });
          send(seq, pack('pb_recommend_gift_active_rsp', { gift_list }));
          log({ event: 'recommend_gift_active_sent', type, seq, giftCount: gift_list.length, buyCount: gift_list.reduce((sum, gift) => sum + gift.buy_list.length, 0), boughtCount: gift_list.reduce((sum, gift) => sum + gift.buy_list.filter(buy => buy.buy_times > 0).length, 0) });
        } catch (error) {
          send(seq, Buffer.alloc(0), { err: 1 });
          log({ event: 'recommend_gift_active_rejected', type, seq, message: error.message });
        }
        return;
      }
      const reads = new Map([[100601, ['pb_group_buy_act_server', {}]]]);
      if (reads.has(type)) { const [schema, object] = reads.get(type); send(seq, pack(schema, object)); return; }
      const guildCoopServices = [guildBoss, guildJoint, guildRuneStone, guildGvg, guildVote, slgMap,
        guildNation, guildBargain, guildExpedition, channelEntry, guildHunt, guildCrusade, guildAuction];
      const guildCoop = guildCoopServices.find(service => service.supports(type));
      if (guildCoop) {
        try {
          const result = await guildCoop.execute(type, request.data ?? Buffer.alloc(0));
          if (result.data?.length) send(seq, result.data); else send(seq);
          publishResultPushes(result.pushes, { kind: 'role', roleId: connectionRoleId });
          log({ event: 'guild_coop_command', type, seq, value: result.value });
        } catch (error) {
          const code = error instanceof GameError ? error.code : 2;
          send(seq, Buffer.alloc(0), { err: code });
          log({ event: 'guild_coop_rejected', type, seq, code, message: error.message });
        }
        return;
      }
      if ([108, 102801].includes(type)) {
        // 108 (req_remove_operate_display) is a UI-only acknowledgement after a purchase.
        send(seq);
        log({ event: 'operate_display_removed', type, seq });
        return;
      }
      log({ event: 'unsupported_command', type, seq, payloadHead: payloadBytes(request.data, 64) });
      send(seq, Buffer.alloc(0), { err: -1, stacktrace: 'LOCAL_NOT_IMPLEMENTED:' + type });
    }
    const handleInRole = async (payload, received) => {
      timing = { received, started: performance.now() };
      try {
        await (connectionRoleId == null
          ? handle(payload)
          : store.runWithRole(connectionRoleId, () => handle(payload)));
      } finally {
        if (responseTiming.hasSubscribers && timing.type !== undefined && !timing.responded) {
          responseTiming.publish({
            type: timing.type, seq: timing.seq, outcome: 'no-reply',
            queueMs: timing.started - timing.received, handlerMs: performance.now() - timing.started
          });
        }
        timing = undefined;
      }
    };
    socket.on('data', chunk => {
      const received = performance.now();
      try {
        for (const payload of decoder.push(chunk)) chain = chain.then(() => handleInRole(payload, received));
      }
      catch (error) { socket.destroy(); log({ event: 'frame_error', message: error.message }); }
      chain = chain.catch(error => { log({ event: 'handler_error', message: error.message }); socket.destroy(); });
    });
    log({ event: 'game_connected' });
  });
  return {
    root, loginPayload, store, wallet, mail, voucher, onlineGift, monthPermit, monthlyCard, calendar, handbook, petActivity, premiumAct, heroDrawActivity,
    fantasyDraw, fantasyEquipment, fantasySharedDraw, artifactDrawAct, demigodAct, fantasyEquipAct, tables,
    guildRoster, heroFavor, heroLease, teamSuggest, teamGenre, destiny, wishTreasure, wishTree, timeTemple, magicCircle, norseRune, cabin, houseAssistant, rankAchieve,
    cms, guildNationAssist, guildBoss, guildJoint, guildRuneStone, guildGvg, guildVote, slgMap, guildNation,
    guildBargain, guildExpedition, channelEntry, guildHunt, guildCrusade, guildAuction, groupBuyAct,
    dragonLandAct, diamondBankAct, freePrivilegeAct, slotGameAct, minigameAct, message, hundredDraw,
    activityStore, activityRuntime, activityOnlineSync, scheduler, commandRegistry, featureOverrides,
    scheduleOperations, playerOperations, mailOperations, heroNumbers,
    commandSupportOwners: () => ({
      accRecharge,
      actFrameService,
      actReward,
      actShop,
      activityRead,
      arenaContest,
      artifact,
      artifactDrawAct,
      assistant,
      intelli,
      battleRecords,
      benefitCommerce,
      buySkinAct,
      bonusDraw,
      cabin,
      campTower,
      cdkeyService,
      chat,
      cms,
      commonMap,
      community,
      demigodAct,
      destiny,
      destinyPve,
      diamondBankAct,
      dragonLandAct,
      drawActivity,
      eliteMission,
      endgameDevelopServices,
      equip,
      everyTasks,
      explorationAct,
      fameHall,
      fantasyDraw,
      fantasyEquipAct,
      fantasyEquipment,
      features,
      fight: { supports: type => MISSION_FIGHT_COMMAND_TYPES.includes(type) },
      firstRecharge,
      firstWeekGoal,
      freePrivilegeAct,
      friend,
      functionManual,
      generalDungeon,
      groupBuyAct,
      growthRoad,
      guide,
      guildActivity,
      guildNationAssist,
      guildRoster,
      guildSociety,
      handbook,
      heroCommandServices,
      itemCommandServices,
      heroDrawActivity,
      heroExtra,
      heroFavor,
      heroMastery,
      hookService,
      houseAssistant,
      hundredAcc,
      hundredDraw,
      hunterArena,
      itemBox,
      leaderEquip,
      lineFirstRecharge,
      lineups,
      magicCircle,
      mail,
      martialClub,
      martialClubAct,
      message,
      minigameAct,
      missionExtra,
      norseRune,
      onlineGift,
      overallMatch,
      overallPvp,
      peakTower,
      pitLord,
      playMatch,
      progression,
      rankAchieve,
      ranks,
      rechargeBonus,
      rechargeRebateReset,
      recruit,
      r1FailClosed,
      redCliff,
      relic,
      roleService,
      scarletTrial,
      shop,
      skinService,
      slotGameAct,
      soulTrial,
      sprint,
      starMission,
      storyService,
      swapArena,
      taskActivity,
      tasks,
      teamGenre,
      teamSuggest,
      topArena,
      tournament,
      towerDefense,
      triMatch,
      triMatchFight,
      triMatchPvp,
      triMatchTower,
      upStarGift,
      welfare,
      wishTreasure,
      wishTree,
      worldBoss,
      guildCoopServices: [guildBoss, guildJoint, guildRuneStone, guildGvg, guildVote, slgMap,
        guildNation, guildBargain, guildExpedition, channelEntry, guildHunt, guildCrusade, guildAuction]
    }),
    listen(port = 19090, host = '127.0.0.1') {
      if (typeof host !== 'string' || host.length === 0) return Promise.reject(new TypeError('Invalid host'));
      return new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => resolve(server.address())); });
    },
    close() {
      closing = true;
      scheduler.stop();
      const closedRoles = new Set();
      for (const roleId of socketRoles.values()) {
        if (roleId == null || closedRoles.has(roleId)) continue;
        closedRoles.add(roleId);
        try { store.runWithRole(roleId, () => onlineGift.endSession()); } catch {}
      }
      for (const socket of sockets) socket.destroy();
      return new Promise(resolve => server.close(() => { store.close(); resolve(); }));
    }
  };
}
