import test from 'node:test';
import assert from 'node:assert/strict';

// Same minimal audio stub the other headless engine tests use.
const param = () => ({ value: 0, setValueAtTime() { }, setTargetAtTime() { }, cancelScheduledValues() { }, linearRampToValueAtTime() { }, exponentialRampToValueAtTime() { } });
const store = new Map();
globalThis.window = {
  localStorage: {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: key => { store.delete(key); }
  },
  AudioContext: function () {
    return {
      createGain: () => ({ connect() { }, gain: param() }),
      createOscillator: () => ({ connect() { }, start() { }, stop() { }, frequency: param(), detune: param(), type: '' }),
      createBiquadFilter: () => ({ connect() { }, frequency: param(), Q: param(), type: '' }),
      createBufferSource: () => ({ connect() { }, start() { }, stop() { }, buffer: null, playbackRate: param() }),
      createBuffer: (channels, l) => ({ getChannelData: () => new Float32Array(l) }),
      destination: {}, currentTime: 0, state: 'running', sampleRate: 44100, resume() { }
    };
  }
};

const { FIGHTER_CLASSES } = await import('./fighterDefinitions.js');
const {
  BYE_COUNT,
  ROUND_DEFINITIONS,
  ROUND_COLORS,
  TOTAL_MATCHES,
  TOURNAMENT_HISTORY_KEY,
  TOURNAMENT_SAVE_KEY,
  TOURNAMENT_SIZE,
  TOURNAMENT_STATS_KEY,
  allMatches,
  applyMatchResult,
  bestExactPlacement,
  bestRoundForPlacement,
  buildTournamentBracket,
  clearTournamentStats,
  createTournamentBout,
  hasResumableTournament,
  tournamentRankings,
  tournamentRoster,
  loadActiveTournament,
  loadTournamentHistory,
  loadTournamentStats,
  matchDetails,
  nextPendingMatch,
  resolvedMatches,
  recordTournamentResult,
  roundDefinitionsFor,
  runTournamentMatch,
  sanitizeArenaSize,
  saveActiveTournament,
  validateTournament,
  withArenaSize,
  tournamentProgress,
  tournamentFormat,
  tournamentFromHistory,
  ROUND_ORDER,
  buildTwoVersusTwoBracket,
  completeTeamPairs,
  roundOrderFor,
  teamNameFor,
  tournamentTotalMatches
} = await import('./tournament.js');

// Deterministic RNG so the bracket shape assertions are repeatable.
function seeded(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

function simulatedResult(match, winner = match.first, durationSeconds = 10) {
  const loser = winner === match.first ? match.second : match.first;
  return {
    winner: { name: winner }, loser: { name: loser }, durationSeconds,
    combatants: [match.first, match.second].map(name => ({
      name, tournamentStats: {
        damageDealt: tournamentRoster().indexOf(name) + 1,
        damageTaken: 1,
        survivalTime: durationSeconds
      }
    }))
  };
}

function completeBracket(seed, preferredChampion = null) {
  let tournament = buildTournamentBracket({ random: seeded(seed), timestamp: seed });
  let match;
  while ((match = nextPendingMatch(tournament))) {
    const winner = [match.first, match.second].includes(preferredChampion) ? preferredChampion : match.first;
    tournament = applyMatchResult(tournament, match, simulatedResult(match, winner)).tournament;
  }
  return tournament;
}

test('completed tournaments persist and improve best finishes without duplicate counting', () => {
  store.clear();
  const initial = loadTournamentStats();
  assert.equal(initial.classes.Gunner.bestPlacement, null);

  const first = completeBracket(101);
  const preliminaryLoser = first.rounds.preliminary.matches[0].loser;
  const thirdPlace = first.rounds.thirdplace.matches[0].winner;
  const fourthPlace = first.rounds.thirdplace.matches[0].loser;
  const quarterfinalLoser = first.rounds.quarterfinal.matches[0].loser;
  const round16Loser = first.rounds.round16.matches[0].loser;
  recordTournamentResult(first);
  let stats = loadTournamentStats();
  assert.equal(stats.classes[first.champion].bestPlacement, 1);
  assert.equal(stats.classes[first.champion].bestRound, 'Champion');
  assert.equal(stats.classes[first.runnerUp].bestPlacement, 2);
  assert.equal(stats.classes[first.runnerUp].bestRound, 'Grand Final');
  assert.equal(stats.classes[thirdPlace].bestPlacement, 3);
  assert.equal(stats.classes[thirdPlace].bestRound, 'Third Place');
  assert.equal(stats.classes[fourthPlace].bestPlacement, 4);
  assert.equal(stats.classes[fourthPlace].bestRound, 'Third Place');
  assert.equal(stats.classes[quarterfinalLoser].bestRound, 'Quarterfinals');
  assert.equal(stats.classes[round16Loser].bestRound, 'Round of 16');
  const openingStanding = tournamentRankings(first).standings.find(row => row.name === preliminaryLoser).placement;
  assert.equal(stats.classes[preliminaryLoser].bestPlacement, openingStanding);
  assert.ok(openingStanding >= 17, 'opening-round losers rank 17 or lower');
  assert.equal(stats.classes[preliminaryLoser].bestRound, 'Round of 32');
  assert.equal(stats.tournamentsCompleted, 1);
  assert.equal(recordTournamentResult(first).tournamentsCompleted, 1);

  const second = completeBracket(102, preliminaryLoser);
  recordTournamentResult(second);
  stats = loadTournamentStats();
  assert.equal(stats.classes[preliminaryLoser].bestPlacement, 1);
  assert.equal(stats.classes[preliminaryLoser].bestRound, 'Champion');
  assert.equal(stats.classes[first.champion].bestPlacement, 1, 'a worse finish cannot replace first place');
  assert.equal(stats.classes[first.champion].bestRound, 'Champion');
  assert.equal(stats.tournamentsCompleted, 2);
  assert.equal(recordTournamentResult(first).tournamentsCompleted, 2, 'older tournament IDs remain recorded');
});

test('stored best placements match the exact standings shown on the champion screen', () => {
  store.clear();
  const tournament = completeBracket(103);
  recordTournamentResult(tournament);
  const stats = loadTournamentStats();
  const standings = tournamentRankings(tournament).standings;
  assert.ok(standings.length > 4, 'the bracket produces a full standings list');
  for (const row of standings) {
    assert.equal(stats.classes[row.name].bestPlacement, row.placement, row.name);
  }
});

test('third and fourth in the standings follow the third-place match, not damage', () => {
  const tournament = completeBracket(101);
  const thirdPlace = tournament.rounds.thirdplace.matches[0];
  const flipped = {
    ...tournament,
    rounds: {
      ...tournament.rounds,
      thirdplace: { ...tournament.rounds.thirdplace, matches: [{ ...thirdPlace, winner: thirdPlace.loser, loser: thirdPlace.winner }] }
    }
  };
  const { standings } = tournamentRankings(flipped);
  assert.equal(standings[2].name, thirdPlace.loser);
  assert.equal(standings[3].name, thirdPlace.winner);
});

test('incorrect first-place finishes are recovered from saved tournament history', () => {
  store.clear();
  const tournament = completeBracket(103);
  recordTournamentResult(tournament);
  const saved = JSON.parse(store.get(TOURNAMENT_STATS_KEY));
  const loser = tournament.rounds.preliminary.matches[0].loser;
  saved.classes[loser].bestPlacement = 1;
  saved.classes[loser].bestRound = 'Champion';
  store.set(TOURNAMENT_STATS_KEY, JSON.stringify(saved));

  const stats = loadTournamentStats();
  assert.equal(stats.classes[loser].bestPlacement, 17);
  assert.equal(stats.classes[loser].bestRound, 'Round of 32');
  assert.equal(stats.classes[tournament.champion].bestPlacement, 1);
  assert.equal(stats.classes[loser].appearances, 1);
});

test('an incorrect first-place finish without enough history is unavailable', () => {
  store.clear();
  const tournament = completeBracket(104);
  recordTournamentResult(tournament);
  const saved = JSON.parse(store.get(TOURNAMENT_STATS_KEY));
  const loser = tournament.rounds.preliminary.matches[0].loser;
  saved.classes[loser].bestPlacement = 1;
  store.set(TOURNAMENT_STATS_KEY, JSON.stringify(saved));
  store.delete(TOURNAMENT_HISTORY_KEY);

  const stats = loadTournamentStats();
  assert.equal(stats.classes[loser].bestPlacement, null);
  assert.equal(stats.classes[tournament.runnerUp].bestPlacement, 2);
});

test('older best finishes infer known rounds and do not invent an opening-round format', () => {
  store.clear();
  const saved = {
    tournamentsCompleted: 1,
    classes: {
      Gunner: { bestPlacement: 9 },
      Ghost: { bestPlacement: 17 }
    }
  };
  store.set(TOURNAMENT_STATS_KEY, JSON.stringify(saved));
  const stats = loadTournamentStats();

  assert.equal(stats.classes.Gunner.bestRound, 'Round of 16');
  assert.equal(stats.classes.Ghost.bestRound, null);
  assert.equal(bestRoundForPlacement(stats.classes.Ghost.bestPlacement), 'Opening round');
  assert.equal(bestRoundForPlacement(null), null);
});

test('best finish comes from saved standings, with stored placements only as a fallback', () => {
  const history = [
    { standings: [{ name: 'Fireball', placement: 22 }, { name: 'Ghost', placement: 4 }] },
    { standings: [{ name: 'Fireball', placement: 19 }] }
  ];
  assert.equal(bestExactPlacement('Fireball', history, 17), 19);
  assert.equal(bestExactPlacement('Yeti', history, 17), 17);
  assert.equal(bestExactPlacement('Yeti', [], null), null);
});

test('resetting tournament stats also drops the history that best finishes are read from', () => {
  store.set(TOURNAMENT_HISTORY_KEY, JSON.stringify([{ champion: 'Ghost', runnerUp: 'Fireball', standings: [{ name: 'Fireball', placement: 2, damageDealt: 0, survivalTime: 0, damageTaken: 0 }] }]));
  assert.equal(bestExactPlacement('Fireball', loadTournamentHistory(), null), 2);
  clearTournamentStats();
  assert.deepEqual(loadTournamentHistory(), []);
  assert.equal(bestExactPlacement('Fireball', loadTournamentHistory(), null), null);
});

test('a finished tournament rebuilds from its history entry with the same bracket and fighter stats', () => {
  store.clear();
  const original = completeBracket(555);
  recordTournamentResult(original);
  const [entry] = loadTournamentHistory();
  const rebuilt = tournamentFromHistory(entry);

  assert.equal(rebuilt.champion, original.champion);
  assert.equal(rebuilt.runnerUp, original.runnerUp);
  assert.deepEqual(rebuilt.participants, original.participants);
  assert.equal(tournamentFormat(rebuilt).size, TOURNAMENT_SIZE);
  for (const key of ROUND_ORDER) {
    const shape = round => round.matches.map(match => [match.id, match.order, match.first, match.second, match.winner]);
    assert.deepEqual(shape(rebuilt.rounds[key]), shape(original.rounds[key]), `${key} bracket`);
  }

  const match = original.rounds.final.matches[0];
  const details = matchDetails(rebuilt, match.id);
  assert.equal(details.hasStats, true);
  assert.deepEqual(
    details.combatants.map(item => [item.name, item.isWinner, item.stats.tournamentStats]),
    matchDetails(original, match.id).combatants.map(item => [item.name, item.isWinner, item.stats.tournamentStats])
  );
});

test('an entry saved before participants and match order were stored still rebuilds', () => {
  store.set(TOURNAMENT_HISTORY_KEY, JSON.stringify([{
    id: 'tournament-old', completedAt: 1, champion: 'Ghost', runnerUp: 'Fireball', byes: ['Gunner'],
    matches: [
      { id: 'prelim-1', round: 'preliminary', first: 'Yeti', second: 'Mimic', winner: 'Yeti', loser: 'Mimic', durationSeconds: 5 },
      { id: 'prelim-2', round: 'preliminary', first: 'Ghost', second: 'Fireball', winner: 'Ghost', loser: 'Fireball', durationSeconds: 7 },
      { id: 'round16-1', round: 'round16', first: 'Yeti', second: 'Ghost', winner: 'Ghost', loser: 'Yeti', durationSeconds: 9 }
    ]
  }]));
  const [entry] = loadTournamentHistory();
  const rebuilt = tournamentFromHistory(entry);

  assert.deepEqual(rebuilt.participants, ['Yeti', 'Mimic', 'Ghost', 'Fireball', 'Gunner']);
  assert.deepEqual(rebuilt.rounds.preliminary.matches.map(match => [match.id, match.order]), [['prelim-1', 0], ['prelim-2', 1]]);
  assert.deepEqual(rebuilt.eliminated, ['Mimic', 'Fireball', 'Yeti']);
  assert.equal(rebuilt.rounds.round16.matches[0].winner, 'Ghost');
  assert.equal(matchDetails(rebuilt, 'round16-1').hasStats, false);
});

test('when storage is full the history keeps every match result but drops the per-fighter stats', () => {
  store.clear();
  const tournament = completeBracket(556);
  const realSetItem = window.localStorage.setItem;
  window.localStorage.setItem = (key, value) => {
    if (value.includes('"tournamentStats"')) throw new Error('QuotaExceededError');
    realSetItem(key, value);
  };
  try {
    recordTournamentResult(tournament);
  } finally {
    window.localStorage.setItem = realSetItem;
  }
  const [entry] = loadTournamentHistory();

  assert.equal(entry.champion, tournament.champion);
  assert.equal(entry.matches.length, tournament.matchResults.length);
  assert.ok(entry.matches.every(match => match.combatants.length === 0));
});

test('all 32 classes enter the Round of 32 with no byes', () => {
  const bracket = buildTournamentBracket({ random: seeded(7) });
  const roster = tournamentRoster();

  assert.equal(TOURNAMENT_SIZE, 32);
  assert.equal(BYE_COUNT, 0);
  assert.equal(roster.length, TOURNAMENT_SIZE);
  assert.deepEqual(roster, Object.keys(FIGHTER_CLASSES), 'no playable class is excluded');
  assert.ok(roster.includes('Mimic'), 'Mimic participates in tournament mode');
  assert.deepEqual(validateTournament(bracket), []);

  const openingRound = bracket.rounds.preliminary.matches;
  assert.equal(openingRound.length, 16);
  assert.equal(bracket.byes.length, 0);

  const entrants = openingRound.flatMap(m => [m.first, m.second]);
  assert.equal(entrants.length, TOURNAMENT_SIZE);
  assert.deepEqual([...entrants].sort(), [...roster].sort(), 'every class enters exactly once');
});

test('an active save records the bout on stage, its round, eliminations and who is still in', () => {
  store.clear();
  let tournament = buildTournamentBracket({ random: seeded(21) });
  for (let i = 0; i < 2; i++) {
    const match = nextPendingMatch(tournament);
    tournament = applyMatchResult(tournament, match, runTournamentMatch(match.first, match.second)).tournament;
  }
  saveActiveTournament(tournament);

  const next = nextPendingMatch(tournament);
  const saved = JSON.parse(store.get(TOURNAMENT_SAVE_KEY));
  assert.equal(saved.battle.matchId, next.id, 'the bout still to be fought is recorded');
  assert.equal(saved.battle.round, next.round);
  assert.equal(saved.battle.first, next.first);
  assert.equal(saved.battle.second, next.second);
  assert.equal(saved.battle.eliminatedBefore, 2);
  assert.equal(saved.battle.stillIn.length, TOURNAMENT_SIZE - 2);
  assert.ok(saved.battle.stillIn.every(name => !saved.battle.eliminated.includes(name)));

  assert.equal(loadActiveTournament().currentMatchId, next.id, 'restoring resumes the same bout');
});

test('round sizes include the third-place match before the final', () => {
  assert.deepEqual(ROUND_DEFINITIONS.map(r => r.matches), [16, 8, 4, 2, 1, 1]);
  assert.equal(TOTAL_MATCHES, 32);
  assert.equal(new Set(ROUND_DEFINITIONS.map(round => ROUND_COLORS[round.key])).size, ROUND_DEFINITIONS.length);
});

test('semifinal losers play for third before semifinal winners meet in the final', () => {
  let tournament = buildTournamentBracket({ random: seeded(37) });
  let match;
  while ((match = nextPendingMatch(tournament))?.round !== 'thirdplace') {
    assert.ok(match);
    tournament = applyMatchResult(tournament, match, {
      winner: { name: match.first }, loser: { name: match.second }, durationSeconds: 10
    }).tournament;
  }
  const semifinals = tournament.rounds.semifinal.matches;
  assert.deepEqual([match.first, match.second], semifinals.map(item => item.loser));
  tournament = applyMatchResult(tournament, match, {
    winner: { name: match.first }, loser: { name: match.second }, durationSeconds: 10
  }).tournament;
  const final = nextPendingMatch(tournament);
  assert.equal(final.round, 'final');
  assert.deepEqual([final.first, final.second], semifinals.map(item => item.winner));
});

test('an older active save with a pending final gains the third-place match', () => {
  store.clear();
  let tournament = buildTournamentBracket({ random: seeded(38) });
  let match;
  while ((match = nextPendingMatch(tournament))?.round !== 'thirdplace') {
    assert.ok(match);
    tournament = applyMatchResult(tournament, match, {
      winner: { name: match.first }, loser: { name: match.second }, durationSeconds: 10
    }).tournament;
  }
  const winners = tournament.rounds.semifinal.matches.map(item => item.winner);
  delete tournament.rounds.thirdplace;
  tournament.rounds.final.matches = [{
    id: 'final-1', round: 'final', first: winners[0], second: winners[1], status: 'pending'
  }];
  store.set(TOURNAMENT_SAVE_KEY, JSON.stringify(tournament));
  const restored = loadActiveTournament();
  assert.ok(restored);
  assert.equal(nextPendingMatch(restored).round, 'thirdplace');
  assert.deepEqual(
    [nextPendingMatch(restored).first, nextPendingMatch(restored).second],
    restored.rounds.semifinal.matches.map(item => item.loser)
  );
});

test('playing every match produces a champion, and the save survives a "close and reopen"', () => {
  store.clear();
  let tournament = buildTournamentBracket({ random: seeded(11) });
  saveActiveTournament(tournament);

  let closedAndReopened = 0;
  let played = 0;

  while (true) {
    const match = nextPendingMatch(tournament);
    if (!match) break;
    const result = runTournamentMatch(match.first, match.second);
    assert.equal(result.error, null, `${match.first} vs ${match.second}: ${result.error}`);
    const applied = applyMatchResult(tournament, match, result);
    assert.equal(applied.applied, true);
    tournament = applied.tournament;
    saveActiveTournament(tournament);
    played += 1;

    // Simulate closing the program after every match: restore from storage and
    // continue from the restored copy, as App.jsx does on startTournament().
    const restored = loadActiveTournament();
    if (tournament.status === 'complete') {
      // The final match finishes the tournament; a finished bracket is deliberately
      // not resumable (see the dedicated test below).
      assert.equal(restored, null);
      break;
    }
    assert.ok(restored, `save lost after match ${played}`);
    assert.equal(restored.status, tournament.status);
    assert.equal(resolvedMatches(restored).length, played);
    tournament = restored;
    closedAndReopened += 1;
  }

  assert.equal(closedAndReopened, TOTAL_MATCHES - 1, 'closed and reopened after each unfinished state');
  assert.equal(played, TOTAL_MATCHES);
  assert.equal(resolvedMatches(tournament).length, TOTAL_MATCHES);
  assert.equal(tournament.status, 'complete');
  assert.ok(tournament.champion);
  assert.ok(tournament.runnerUp);
  assert.notEqual(tournament.champion, tournament.runnerUp);
  assert.deepEqual(validateTournament(tournament, { requireComplete: true }), []);

  // Each round was created with its exact size as the tournament progressed.
  assert.equal(tournament.rounds.round16.matches.length, 8);
  assert.equal(tournament.rounds.quarterfinal.matches.length, 4);
  assert.equal(tournament.rounds.semifinal.matches.length, 2);
  assert.equal(tournament.rounds.final.matches.length, 1);
  assert.equal(allMatches(tournament).length, TOTAL_MATCHES);
  assert.equal(tournament.eliminated.length, TOURNAMENT_SIZE - 1, 'every class but the champion is eliminated');
  assert.ok(!tournament.eliminated.includes(tournament.champion), 'the champion is never eliminated');
});

test('a played match exposes its length, winner and each fighter\'s final numbers', () => {
  store.clear();
  let tournament = buildTournamentBracket({ random: seeded(12) });
  const first = nextPendingMatch(tournament);
  tournament = applyMatchResult(tournament, first, runTournamentMatch(first.first, first.second)).tournament;
  const second = nextPendingMatch(tournament);

  const details = matchDetails(tournament, first.id);
  assert.equal(details.id, first.id);
  assert.equal(details.roundLabel, 'Round of 32');
  assert.ok(details.durationSeconds > 0, 'the length of the match is recorded');
  assert.equal(details.hasStats, true);
  assert.deepEqual(details.combatants.map(c => c.name), [first.first, first.second], 'fighters come back in bracket order');
  assert.equal(details.combatants.filter(c => c.isWinner).length, 1, 'exactly one winner');

  const winner = details.combatants.find(c => c.isWinner);
  const loser = details.combatants.find(c => !c.isWinner);
  assert.equal(winner.name, details.winner);
  assert.ok(winner.stats.health > 0, 'the winner finished with health left');
  assert.equal(loser.stats.health, 0, 'the loser finished at 0');
  assert.ok(winner.stats.damageDealt > 0 && loser.stats.damageTaken > 0, 'damage totals are recorded');
  assert.ok(winner.stats.maxHealth >= winner.stats.health);

  assert.equal(matchDetails(tournament, second.id), null, 'a match that has not been played has no details');
  assert.equal(matchDetails(tournament, 'nope-1'), null, 'an unknown match id has no details');
});

test('a match saved without per-fighter stats still shows its winner and length', () => {
  store.clear();
  let tournament = buildTournamentBracket({ random: seeded(13) });
  const match = nextPendingMatch(tournament);
  tournament = applyMatchResult(tournament, match, runTournamentMatch(match.first, match.second)).tournament;
  const legacy = { ...tournament, matchResults: [] };

  const details = matchDetails(legacy, match.id);
  assert.equal(details.hasStats, false);
  assert.equal(details.winner, tournament.rounds.preliminary.matches[0].winner);
  assert.ok(details.durationSeconds > 0);
  assert.ok(details.combatants.every(c => c.stats === null));
});

test('a hand-edited/broken save is discarded instead of resuming a corrupt bracket', () => {
  store.clear();
  const bracket = buildTournamentBracket({ random: seeded(5) });
  store.set('orbital-clash-tournament-active', JSON.stringify({
    ...bracket,
    participants: ['Not A Class'],
    byes: []
  }));
  assert.equal(loadActiveTournament(), null);
});

test('a save with unknown extra entrants still resumes the supported bracket', () => {
  store.clear();
  const bracket = buildTournamentBracket({ random: seeded(9) });
  bracket.participants.push('Retired Class');
  saveActiveTournament(bracket);
  const restored = loadActiveTournament();
  assert.ok(restored);
  assert.equal(restored.participants.length, TOURNAMENT_SIZE);
  assert.ok(!restored.participants.includes('Retired Class'));
});

test('a legacy 26-class tournament save resumes with its original byes and round sizes', () => {
  store.clear();
  const legacyRoster = tournamentRoster().slice(0, 26);
  const legacyBracket = {
    id: 'legacy-tournament',
    createdAt: 1,
    participants: legacyRoster,
    byes: legacyRoster.slice(20).map((name, seed) => ({ name, seed })),
    rounds: {
      preliminary: {
        matches: Array.from({ length: 10 }, (_, index) => ({
          id: `prelim-${index + 1}`,
          first: legacyRoster[index * 2],
          second: legacyRoster[index * 2 + 1],
          winner: index === 0 ? legacyRoster[0] : null,
          status: index === 0 ? 'resolved' : 'pending'
        }))
      },
      round16: { matches: [] },
      quarterfinal: { matches: [] },
      semifinal: { matches: [] },
      final: { matches: [] }
    },
    eliminated: [legacyRoster[1]],
    currentRound: 'preliminary',
    status: 'active'
  };
  store.set(TOURNAMENT_SAVE_KEY, JSON.stringify(legacyBracket));

  const restored = loadActiveTournament();
  assert.ok(restored);
  assert.equal(restored.participants.length, 26);
  assert.equal(restored.byes.length, 6);
  assert.equal(restored.rounds.preliminary.matches.length, 10);
  assert.equal(nextPendingMatch(restored).id, 'prelim-2');
  assert.deepEqual(roundDefinitionsFor(restored).map(round => round.matches), [10, 8, 4, 2, 1, 1]);
  assert.equal(tournamentProgress(restored).total, 26);

  let resumed = restored;
  while (resumed.currentRound === 'preliminary') {
    const match = nextPendingMatch(resumed);
    resumed = applyMatchResult(resumed, match, {
      winner: { name: match.first },
      loser: { name: match.second },
      durationSeconds: 1
    }).tournament;
  }
  assert.equal(resumed.rounds.round16.matches.length, 8, 'the legacy preliminary winners join the saved byes');
  saveActiveTournament(resumed);
  assert.equal(loadActiveTournament().currentRound, 'round16', 'the restored legacy bracket keeps advancing');

  let match;
  while ((match = nextPendingMatch(resumed))) {
    resumed = applyMatchResult(resumed, match, simulatedResult(match, match.first, 1)).tournament;
  }
  const legacyLoser = resumed.rounds.preliminary.matches[1].loser;
  recordTournamentResult(resumed);
  assert.equal(loadTournamentStats().classes[legacyLoser].bestRound, 'Preliminary Round');
  const saved = JSON.parse(store.get(TOURNAMENT_STATS_KEY));
  delete saved.classes[legacyLoser].bestRound;
  saved.classes[legacyLoser].bestPlacement = 17;
  store.set(TOURNAMENT_STATS_KEY, JSON.stringify(saved));
  assert.equal(loadTournamentStats().classes[legacyLoser].bestRound, 'Preliminary Round', 'history restores the legacy round');
});

test('an unfinished save mid-final resumes with only the final left', () => {
  store.clear();
  let tournament = buildTournamentBracket({ random: seeded(3) });
  while (nextPendingMatch(tournament)?.round !== 'final') {
    const match = nextPendingMatch(tournament);
    tournament = applyMatchResult(tournament, match, runTournamentMatch(match.first, match.second)).tournament;
  }
  saveActiveTournament(tournament);

  const restored = loadActiveTournament();
  assert.ok(restored);
  assert.equal(restored.status, 'active');
  assert.equal(restored.currentRound, 'final');
  assert.equal(nextPendingMatch(restored).id, 'final-1');
  assert.equal(resolvedMatches(restored).length, TOTAL_MATCHES - 1);
});

test('a finished tournament is cleared from the active save, so the next click starts fresh', () => {
  store.clear();
  let tournament = buildTournamentBracket({ random: seeded(21) });
  saveActiveTournament(tournament);
  assert.equal(hasResumableTournament(), true, 'an unfinished bracket is resumable');

  while (true) {
    const match = nextPendingMatch(tournament);
    if (!match) break;
    tournament = applyMatchResult(tournament, match, runTournamentMatch(match.first, match.second)).tournament;
  }
  saveActiveTournament(tournament);
  assert.equal(tournament.status, 'complete');
  assert.equal(loadActiveTournament(), null, 'a completed bracket must not be resumed');
  assert.equal(hasResumableTournament(), false);

  // An explicit keepComplete keeps the finished bracket on disk.
  saveActiveTournament(tournament, { keepComplete: true });
  assert.equal(loadActiveTournament()?.champion, tournament.champion);
});

test('a tournament defaults to the 800 map and only accepts the offered sizes', () => {
  assert.equal(buildTournamentBracket({ random: seeded(2) }).arenaSize, 800);
  assert.equal(buildTournamentBracket({ random: seeded(2), arenaSize: 1000 }).arenaSize, 1000);
  assert.equal(buildTournamentBracket({ random: seeded(2), arenaSize: 123 }).arenaSize, 800, 'an unlisted size falls back');
  assert.equal(sanitizeArenaSize('900'), 800, 'a string is not a valid size');
  assert.equal(sanitizeArenaSize(600), 600);
  assert.equal(sanitizeArenaSize(700), 700);
});

test('changing the arena size leaves the bracket itself untouched', () => {
  const bracket = buildTournamentBracket({ random: seeded(4) });
  const resized = withArenaSize(bracket, 900);
  assert.equal(resized.arenaSize, 900);
  assert.deepEqual(resized.rounds, bracket.rounds);
  assert.deepEqual(resized.byes, bracket.byes);
  assert.equal(bracket.arenaSize, 800, 'the original object is not mutated');
  assert.equal(withArenaSize(bracket, 5).arenaSize, 800);
});

test('the chosen arena size is saved, restored, and kept as matches are played', () => {
  store.clear();
  let tournament = withArenaSize(buildTournamentBracket({ random: seeded(8) }), 1000);
  saveActiveTournament(tournament);
  assert.equal(loadActiveTournament().arenaSize, 1000);
  assert.equal(JSON.parse(store.get(TOURNAMENT_SAVE_KEY)).battle.arenaSize, 1000, 'the save record names the map too');

  const match = nextPendingMatch(tournament);
  tournament = applyMatchResult(tournament, match, runTournamentMatch(match.first, match.second)).tournament;
  assert.equal(tournament.arenaSize, 1000, 'applying a result keeps the map');
  saveActiveTournament(tournament);
  assert.equal(loadActiveTournament().arenaSize, 1000);
});

test('a save from before arena sizes existed (or with a bad size) resumes on the 800 map', () => {
  store.clear();
  const bracket = buildTournamentBracket({ random: seeded(6) });
  const { arenaSize: _omitted, ...legacy } = bracket;
  store.set(TOURNAMENT_SAVE_KEY, JSON.stringify(legacy));
  assert.equal(loadActiveTournament().arenaSize, 800);

  store.set(TOURNAMENT_SAVE_KEY, JSON.stringify({ ...bracket, arenaSize: 99999 }));
  assert.equal(loadActiveTournament().arenaSize, 800);
});

test('a bout is built on the tournament arena size it is given', () => {
  for (const size of [700, 1000]) {
    const bout = createTournamentBout('Knight', 'Ninja', { arenaSize: size, graphicsQuality: 'low' });
    assert.equal(bout.arenaSize, size);
    const inside = bout.fighters.every(f => f.x > 0 && f.x < size && f.y > 0 && f.y < size);
    assert.ok(inside, `both fighters spawn inside a ${size} map`);
    bout.destroy();
  }
});

test('a 2v2 bracket pairs all 32 classes into 16 teams with eight opening matches', () => {
  const tournament = buildTwoVersusTwoBracket({ random: seeded(5), timestamp: 5 });
  assert.equal(tournament.mode, '2v2');
  assert.deepEqual(roundOrderFor(tournament), ['preliminary', 'quarterfinal', 'semifinal', 'thirdplace', 'final']);
  assert.equal(tournament.participants.length, 16);
  assert.equal(tournament.rounds.preliminary.matches.length, 8);
  const classes = tournament.participants.flatMap(name => tournament.teams[name]);
  assert.deepEqual([...classes].sort(), [...tournamentRoster()].sort(), 'every class is on exactly one team');
  assert.deepEqual(validateTournament(tournament), []);

  const manual = tournamentRoster().slice(0, 32).reverse();
  const pairs = [];
  for (let i = 0; i < manual.length; i += 2) pairs.push([manual[i], manual[i + 1]]);
  const named = buildTwoVersusTwoBracket({ pairs, timestamp: 6 });
  assert.equal(named.teams[teamNameFor(pairs[0][0], pairs[0][1])].join(','), pairs[0].join(','));

  const repeated = pairs.map(pair => pair.slice());
  repeated[1][0] = repeated[0][0];
  assert.throws(() => buildTwoVersusTwoBracket({ pairs: repeated, timestamp: 7 }), /more than one team/);
});

test('a partial team pick keeps its pairs and auto-pairs the leftover classes once each', () => {
  const roster = tournamentRoster();
  const picked = [[roster[0], roster[5]], [roster[9], roster[2]]];
  const teams = completeTeamPairs(picked, seeded(3));
  assert.equal(teams.length, 16);
  assert.deepEqual(teams.slice(0, 2), picked);
  assert.deepEqual(teams.flat().sort(), [...roster].sort());
});

test('a 2v2 tournament plays to a champion team, survives a reload, and credits every member', () => {
  store.clear();
  let tournament = buildTwoVersusTwoBracket({ random: seeded(9), timestamp: 9 });
  let reloaded = false;
  let match;
  while ((match = nextPendingMatch(tournament))) {
    const result = runTournamentMatch(match.first, match.second, { teams: tournament.teams });
    assert.equal(result.error, null, `${match.first} vs ${match.second}: ${result.error}`);
    tournament = applyMatchResult(tournament, match, result).tournament;
    saveActiveTournament(tournament);
    if (!reloaded && tournament.status !== 'complete') {
      const restored = loadActiveTournament();
      assert.equal(restored.mode, '2v2');
      assert.deepEqual(restored.teams, tournament.teams);
      assert.equal(restored.rounds.round16, undefined);
      tournament = restored;
      reloaded = true;
    }
  }
  assert.ok(reloaded);
  assert.equal(tournament.status, 'complete');
  assert.ok(tournament.teams[tournament.champion], 'the champion is a team');
  assert.deepEqual(validateTournament(tournament, { requireComplete: true }), []);
  assert.equal(resolvedMatches(tournament).length, tournamentTotalMatches(tournament));

  recordTournamentResult(tournament, { timestamp: 9 });
  const stats = loadTournamentStats();
  for (const name of tournament.teams[tournament.champion]) {
    assert.equal(stats.classes[name].championships, 1, `${name} is credited with the title`);
  }
  const [entry] = loadTournamentHistory();
  assert.equal(entry.mode, '2v2');
  assert.equal(tournamentFromHistory(entry).mode, '2v2');
});

