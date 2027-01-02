import { readHeroTables } from '../config/hero-tables.mjs';
import { arenaAwardPairs } from '../config/arena-tables.mjs';
import { assembleLineup } from './attribute-service.mjs';
import { buildFightReport, simulatePvpBattle } from './pvp-battle.mjs';
import { sqliteTransaction } from '../storage/sqlite-transaction.mjs';

// RoundState maps each knockout series to one State window. The first nine
// point matches have their own start timers, 103, 105, ... 119.
export function contestStage(tables, period) {
  if (period < tables.const.cross_open_day) return 0;
  if (period >= 79) return 3;
  if (period >= 50) return 2;
  return 1;
}

function schedule(tables, stage) {
  const rules = tables.round.get(stage ? 2 : 1);
  const timers = new Map(tables.timer.map(row => [row.tid, row.time]));
  const events = [];
  for (let round = 1; round <= rules.point_max_round; round++) {
    events.push({ round, time: timers.get(101 + 2 * round), points: true });
  }
  for (let round = rules.group_start_round; round <= rules.max_round; round += 3) {
    const phase = tables.roundState.get(round);
    const tid = stage ? phase.cross_small_state : phase.local_small_state;
    const row = tables.state.find(state => state.tid === tid);
    events.push({ round, time: row.start_time, stageIdx: row.big_state,
      capacity: 2 ** ((rules.max_round - round + 1) / 3) });
  }
  return events;
}

function readTeams(model, codec, combat, globalAttrsForModel) {
  const saved = model.playLineups;
  const lineup = [105, 97, 67, 41, 1].map(type => saved.find(row => Number(row.type) === type))
    .find(row => row?.team_list?.some(team => team.fighter_list?.length));
  if (!lineup) return [];
  const heroTables = readHeroTables();
  const globalAttrs = globalAttrsForModel(model);
  return lineup.team_list.map(team => assembleLineup({
    model, codec, heroTables, globalAttrs, attributeTables: combat.attributeTables,
    lineup: { ...lineup, team_list: [team] }
  })).filter(team => team.entries.length > 0);
}

function playRound(race, event, play) {
  const { players, matches, period } = race;
  const active = event.points ? players : players.filter(player => !player.out);
  if (!event.points && active.length <= event.capacity / 2) return;
  if (!event.points) {
    for (const player of active.splice(event.capacity)) player.out = event.round - 1;
  }
  // Rotate point opponents. Seed high against low in elimination rounds,
  // leaving the leading seeds a bye when the bracket isn't full.
  const order = active.slice();
  if (event.points) {
    if (order.length % 2) order.push(null);
    for (let i = 1; i < event.round; i++) order.splice(1, 0, order.pop());
  }
  const count = event.points ? order.length / 2 : order.length - event.capacity / 2;
  for (let i = 0; i < count; i++) {
    const left = order[event.points ? i : order.length - 2 * count + i];
    const right = order[order.length - 1 - i];
    if (!left || !right) continue;
    let wins = 0, losses = 0;
    const needed = event.points ? 1 : 2;
    for (let game = 0; wins < needed && losses < needed; game++) {
      const round = event.round + game;
      const id = String(period * 1000000 + matches.length + 1);
      const winner = play(id, left.id, right.id, event, game);
      if (winner === left.id) wins++;
      else losses++;
      matches.push({
        match_id: id, fight_id: id, round, winner_id: String(winner),
        role1: { role_id: String(left.id) }, role2: { role_id: String(right.id) }
      });
    }
    const [winner, loser] = wins > losses ? [left, right] : [right, left];
    winner.wins++;
    if (!event.points) loser.out = event.round;
  }
  players.sort((a, b) => (b.out || Infinity) - (a.out || Infinity)
    || b.wins - a.wins || b.power - a.power || a.id - b.id);
}

export function createContestBracket({ store, codec, tables, ranks, globalAttrsForModel, combatSnapshot, log, now }) {
  const plans = [schedule(tables, 0), schedule(tables, 1)];
  const settle = tables.timer.find(row => row.tid === 601).time;
  store.inspect(db => {
    db.exec(`CREATE TABLE IF NOT EXISTS arena_contest_races (
      period INTEGER PRIMARY KEY, data TEXT NOT NULL, settled INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS arena_contest_entries (
      period INTEGER NOT NULL, role_id INTEGER NOT NULL, PRIMARY KEY(period, role_id));
      CREATE TABLE IF NOT EXISTS arena_contest_reports (
      fight_id TEXT PRIMARY KEY, report BLOB NOT NULL, reconstructed INTEGER NOT NULL)`);
  });

  function read(db, period) {
    const row = db.prepare('SELECT data FROM arena_contest_races WHERE period=?').get(period);
    return row ? JSON.parse(row.data) : null;
  }

  function advance(db, period, secondsOfDay, midnight, mail, deliveries) {
    const stage = contestStage(tables, period);
    const plan = plans[stage ? 1 : 0];
    if (secondsOfDay < plan[0].time) return;
    const race = read(db, period) ?? { period, stage, players: [], matches: [], cursor: 0 };
    if (race.settled) return;
    const due = plan.filter(event => event.time <= secondsOfDay).slice(race.cursor);
    const legacy = race.matches.length && !race.reportsSaved;
    if (!legacy && !due.length && secondsOfDay < settle) return;
    const combat = combatSnapshot();
    const teams = new Map();
    const entrants = race.cursor ? race.players : db.prepare(
      'SELECT role_id AS id FROM arena_contest_entries WHERE period=? ORDER BY role_id'
    ).all(period);
    for (const entrant of entrants) {
      const rosters = readTeams(store.read(entrant.id), codec, combat, globalAttrsForModel);
      if (!rosters.length) continue;
      teams.set(entrant.id, rosters);
      if (!race.cursor) race.players.push({ id: entrant.id, wins: 0, power: rosters.reduce((n, team) => n + team.totalPower, 0) });
    }
    if (!race.players.length) return;
    if (teams.size !== race.players.length) throw new Error('Contest participant lineup is unavailable');
    const insert = db.prepare('INSERT INTO arena_contest_reports VALUES (?,?,?)');
    function play(id, left, right, event, game, expectedWinner = null) {
      const a = teams.get(left), b = teams.get(right);
      const result = simulatePvpBattle({
        codec, attacker: a[game % a.length], defender: b[game % b.length],
        heroSkillMultipliers: combat.heroSkillMultipliers,
        seedText: ['contest', period, event.round + game, left, right].join(':')
      });
      const winner = result.won ? left : right;
      if (expectedWinner !== null && expectedWinner !== winner) return null;
      const report = buildFightReport({
        id, fightTid: event.points ? 1300008 : 1300009, reportType: 55,
        atkRoleId: left, defRoleId: right, battle: result.battle,
        result: result.simulation.result, nowSeconds: midnight + event.time
      });
      insert.run(id, codec.pack('pb_fight_report', report), Number(expectedWinner !== null));
      return winner;
    }
    if (legacy) {
      for (const match of race.matches) {
        const event = plan.findLast(row => row.round <= match.round);
        const winner = play(match.fight_id, Number(match.role1.role_id), Number(match.role2.role_id),
          event, match.round - event.round, Number(match.winner_id));
        // Old rows lack snapshots. Do not attach a contradictory replay.
        if (winner === null) match.fight_id = '0';
      }
    }
    race.reportsSaved = true;
    for (const event of due) {
      playRound(race, event, play);
      race.cursor++;
      race.round = event.round;
    }
    ranks?.replaceContestInTransaction(db, stage, race.players);
    if (secondsOfDay >= settle) {
      for (const [index, player] of race.players.entries()) {
        const rank = index + 1;
        const award = tables.rankAward.find(row => row.cross_stage === stage &&
          rank >= row.rank_range[0] && rank <= row.rank_range[1]);
        if (!award) continue;
        const result = mail.enqueueToRoleInTransaction({
          db, roleId: player.id, request_id: `arena.contest.${period}.${player.id}`,
          title: '争霸武道会排名奖励', content: `第${period}届争霸武道会已结束，你获得第${rank}名。`,
          awards: arenaAwardPairs(award.award, 'Arena contest rank').map(([tid, count]) => ({ tid, count }))
        });
        if (!result.duplicate) deliveries.push({ mailId: result.mail_id, roleId: player.id });
      }
      race.settled = true;
    }
    db.prepare('INSERT OR REPLACE INTO arena_contest_races VALUES (?,?,?)')
      .run(period, JSON.stringify(race), race.settled ? 1 : 0);
  }

  function tick(period, secondsOfDay, mail) {
    const deliveries = [];
    store.inspect(db => sqliteTransaction(db, () => {
      const pending = db.prepare(`SELECT DISTINCT e.period FROM arena_contest_entries e
        LEFT JOIN arena_contest_races r ON r.period=e.period
        WHERE e.period<=? AND coalesce(r.settled,0)=0 ORDER BY e.period`).all(period);
      for (const entry of pending) {
        const midnight = Math.floor(now() / 1000) - secondsOfDay - (period - entry.period) * 86400;
        advance(db, entry.period, entry.period === period ? secondsOfDay : 86400, midnight, mail, deliveries);
      }
    }));
    for (const row of deliveries) mail.publishNewMail?.(row.mailId, row.roleId);
    if (deliveries.length) log({ event: 'arena_contest_rank_settled', period, count: deliveries.length });
    return deliveries.length;
  }
  return { read, tick };
}
