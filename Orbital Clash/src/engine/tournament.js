// Tournament mode: bracket management, real-battle resolution and tournament
// statistics. Kept in the engine (not a UI component) so the bracket rules, the
// combat simulation and the save format all live in one place and the UI only
// ever reads/advances state through these functions.
//
// The core rule is that a tournament match is never decided by a coin flip or a
// stat estimate: runTournamentMatch() drives the SAME fighter classes, AI,
// damage, collision, status-effect and death logic the live arena uses, by
// importing those systems from the arena's own engine modules. There is exactly
// one implementation of each class's behaviour, so a tournament fight and a free
// -for-all fight are the same fight.

import { FIGHTER_CLASSES } from "./fighterDefinitions.js";
import { FighterFactory } from "./FighterFactory.js";
import { DamageSystem } from "./systems/DamageSystem.js";
import { ParticleSystem } from "./systems/ParticleSystem.js";
import { spawnPositionFor, launchDirectionFor } from "./systems/SpawnSystem.js";
import { stepBattle } from "./systems/BattleSimulation.js";
import { ARENA_SIZE_OPTIONS, DEFAULT_ARENA_SIZE } from "./config.js";
import { tournamentRankings } from "./tournamentRankings.js";

export { tournamentRankings } from "./tournamentRankings.js";

// --- Tournament shape -------------------------------------------------------
// All 32 fighters enter the opening round: 16 matches, then 8 + 4 + 2 + 1.
// The 26-fighter format is retained only to resume tournaments saved by older
// versions of the game.
export const TOURNAMENT_SIZE = 32;
export const BYE_COUNT = 0;
const LEGACY_TOURNAMENT_SIZE = 26;
const LEGACY_BYE_COUNT = 6;
const LEGACY_ROUND_DEFINITIONS = [
  { key: "preliminary", label: "Preliminary Round", short: "PRELIM", matches: 10 },
  { key: "round16", label: "Round of 16", short: "R16", matches: 8 },
  { key: "quarterfinal", label: "Quarterfinals", short: "QF", matches: 4 },
  { key: "semifinal", label: "Semifinals", short: "SF", matches: 2 },
  { key: "thirdplace", label: "Third Place", short: "3RD", matches: 1 },
  { key: "final", label: "Grand Final", short: "FINAL", matches: 1 }
];
export function tournamentRoster() {
  return Object.keys(FIGHTER_CLASSES);
}
export const ROUND_DEFINITIONS = [
  { key: "preliminary", label: "Round of 32", short: "R32", matches: 16 },
  { key: "round16", label: "Round of 16", short: "R16", matches: 8 },
  { key: "quarterfinal", label: "Quarterfinals", short: "QF", matches: 4 },
  { key: "semifinal", label: "Semifinals", short: "SF", matches: 2 },
  { key: "thirdplace", label: "Third Place", short: "3RD", matches: 1 },
  { key: "final", label: "Grand Final", short: "FINAL", matches: 1 }
];
export const ROUND_COLORS = {
  preliminary: "#00e5ff",
  round16: "#3dff6b",
  quarterfinal: "#a855ff",
  semifinal: "#ff2fa6",
  thirdplace: "#ff6a1a",
  final: "#ffe81a",
  placement: "#e5a65b"
};
export const TOTAL_MATCHES = ROUND_DEFINITIONS.reduce((sum, round) => sum + round.matches, 0);
export const ROUND_LABELS = Object.fromEntries(ROUND_DEFINITIONS.map(round => [round.key, round.label]));
export const ROUND_ORDER = ROUND_DEFINITIONS.map(round => round.key);

function formatForSize(size) {
  if (size === LEGACY_TOURNAMENT_SIZE) {
    return {
      size: LEGACY_TOURNAMENT_SIZE,
      byeCount: LEGACY_BYE_COUNT,
      roundDefinitions: LEGACY_ROUND_DEFINITIONS
    };
  }
  return { size: TOURNAMENT_SIZE, byeCount: BYE_COUNT, roundDefinitions: ROUND_DEFINITIONS };
}

export function tournamentFormat(tournament) {
  const size = tournament?.participants?.length
    ?? (tournament?.rounds?.preliminary?.matches?.length === 10 ? LEGACY_TOURNAMENT_SIZE : TOURNAMENT_SIZE);
  return formatForSize(size);
}

export function roundDefinitionsFor(tournament) {
  return tournamentFormat(tournament).roundDefinitions;
}

export function roundLabelFor(tournament, roundKey) {
  if (roundKey === "placement") return "Placement Tiebreaker";
  return roundDefinitionsFor(tournament).find(round => round.key === roundKey)?.label ?? roundKey;
}

export function tournamentTotalMatches(tournament) {
  return roundDefinitionsFor(tournament).reduce((sum, round) => sum + round.matches, 0);
}

// Every bout of ONE tournament is fought on the same square map, chosen before
// the first match and stored on the tournament (`tournament.arenaSize`) so a
// resumed bracket keeps it. The sizes on offer are the same ones the free-for-all
// picker uses; anything else (a hand-edited or older save) falls back to the
// default 800x800 map.
export const TOURNAMENT_ARENA_SIZE = DEFAULT_ARENA_SIZE;

export function sanitizeArenaSize(value) {
  return ARENA_SIZE_OPTIONS.includes(value) ? value : TOURNAMENT_ARENA_SIZE;
}

// Returns the tournament with a different map size. The bracket itself is
// untouched, so this is only meaningful before the first match is played.
export function withArenaSize(tournament, size) {
  return { ...tournament, arenaSize: sanitizeArenaSize(size) };
}

// The arena's clock: a five minute bout, then sudden death drains every survivor
// by SUDDEN_DEATH_DAMAGE once a second. Both the headless runner and the live
// tournament bout use these numbers, so watching a match and simulating it give
// the same fight.
//
// A tournament match runs on a SHORTER clock than a free-for-all. A tournament is
// 31 bouts back to back, so at the arena's five-minute limit a single stubborn
// pairing (two classes that cannot hurt each other) could hold up a spectator for
// minutes. Two minutes is long enough for every normal matchup to resolve on
// its own - measured across the roster, real fights end well inside it - after
// which sudden death forces a decision so the bracket always advances.
export const MATCH_CLOCK_SECONDS = 120;

// Combat guard rails. The live arena ends a bout when the countdown expires and
// keeps ticking until someone dies; a headless match cannot rely on a timer, so
// it runs on a simulated clock instead. The seconds below are SIMULATION time,
// so at 4x speed a match finishes four times sooner in real time but the
// fighters still get exactly the same amount of combat time.
const MATCH_DT = 1 / 60;               // fixed simulation step
const MATCH_SIM_SECONDS = 600;         // hard ceiling; sudden death always ends it first
const SUDDEN_DEATH_FROM = MATCH_CLOCK_SECONDS; // drain starts when the match clock expires
const SUDDEN_DEATH_DAMAGE = 2;         // same per-second drain the arena uses
const SUDDEN_DEATH_STEP = 1;           // the arena ticks sudden death once a second
const MAX_FRAMES = 60000;              // absolute safety valve
const PROGRESS_EPSILON = 0.5;          // HP total must move by this much to count as "live"
const AFTERGLOW_SECONDS = 1.2;         // post-decision beat where particles finish on screen

// A fighter's `update()` only ever reads one opponent, exactly like the arena
// hands it. Here the two tournament fighters are each other's opponent.
function buildCombatants(firstName, secondName, arenaSize) {
  const spawnFirst = spawnPositionFor(0, arenaSize);
  const spawnSecond = spawnPositionFor(1, arenaSize);

  const first = FighterFactory.createFighter(firstName, spawnFirst.x, spawnFirst.y);
  const second = FighterFactory.createFighter(secondName, spawnSecond.x, spawnSecond.y);

  const directionFirst = launchDirectionFor(0);
  const directionSecond = launchDirectionFor(1);

  [
    { fighter: first, direction: directionFirst, index: 0 },
    { fighter: second, direction: directionSecond, index: 1 }
  ].forEach(({ fighter, direction, index }) => {
    fighter.vx = direction.vx;
    fighter.vy = direction.vy;
    fighter.teamIndex = index;
    fighter.arenaSize = arenaSize;
    fighter.target = null;
    fighter.opponent = null;
    fighter.eliminatedAt = null;
    fighter.survivalTime = null;
    fighter.placement = null;
  });

  return [first, second];
}

// A fighter has no maximum-time concept of its own, so the headless match runs the
// same clock the arena does: 5 minutes, then a 2-damage-per-second drain on every
// fighter still breathing until someone falls. The drain is applied to BOTH
// fighters at once, so the one who can survive longer wins - the same sudden-death
// rule the live arena plays under. A class may legitimately out-heal it, so the
// drain is only ever the tie-breaker: it cannot produce a winner while an opponent
// still stands.
function liveFighter(fighter) {
  return Boolean(fighter) && !fighter.isDead && fighter.health > 0;
}

function applySuddenDeathDrain(fighters, onDrained = null) {
  let landed = false;
  fighters.forEach(fighter => {
    if (!liveFighter(fighter)) return;
    // A null attacker means the drain hurts everyone equally and credits nobody.
    DamageSystem.applyDamage(null, fighter, SUDDEN_DEATH_DAMAGE, "AOE", { ignoreCooldown: true, suddenDeath: true });
    onDrained?.(fighter);
    landed = true;
  });
  return landed;
}

// Stamps the elimination sequence: a fighter that is dead or out of HP but has no
// timestamp yet gets exactly one, so placement and "who lasted longer" are stable.
function stampDeaths(fighters, elapsed) {
  fighters.forEach(fighter => {
    if (fighter && !fighter.eliminatedAt && (fighter.isDead || fighter.health <= 0)) {
      fighter.health = Math.min(fighter.health, 0);
      fighter.isDead = true;
      fighter.eliminatedAt = elapsed;
      fighter.survivalTime = elapsed;
    }
  });
}

function fighterHpTotal(fighters) {
  return fighters.reduce((sum, fighter) => sum + Math.max(0, fighter.health || 0), 0);
}

function combatantSnapshot(fighter, durationSeconds) {
  if (!fighter) return null;
  return {
    name: fighter.name,
    color: fighter.color,
    health: Math.max(0, Math.ceil(fighter.health || 0)),
    maxHealth: Math.ceil(fighter.maxHealth || 0),
    damageDealt: Math.floor(fighter.totalDamageDealt || 0),
    damageTaken: Math.floor(fighter.totalDamageTaken || 0),
    kills: Math.max(0, Math.floor(fighter.totalKills || 0)),
    survivalTime: Math.max(0, fighter.survivalTime || 0),
    tournamentStats: {
      damageDealt: Math.max(0, fighter.tournamentDamageDealt ?? fighter.totalDamageDealt ?? 0),
      damageTaken: Math.max(0, fighter.totalDamageTaken || 0),
      survivalTime: Math.max(0, fighter.survivalTime ?? durationSeconds)
    }
  };
}

// Both fighters fell in the same frame, so the match left no survivor. A bracket
// slot cannot stay undecided - the player would be stuck forever - so the tie is
// broken by what the bout actually produced, in this order:
//  1. more damage dealt to the opponent wins (the aggressor prevailed);
//  2. else the fighter with more health standing at the end wins;
//  3. else the fighter the arena spawned first (stable, deterministic, and the
//     same rule a referee's call would land on).
// This never consults Math.random and never inspects class stats, so replaying the
// same bout always yields the same champion.
function resolveDraw(fighters, snapshots, durationSeconds, peakLiveFighters, cause) {
  const [first, second] = fighters;
  const deal = [first.totalDamageDealt || 0, second.totalDamageDealt || 0];
  let winner = first;
  let loser = second;
  if (deal[1] > deal[0]) { winner = second; loser = first; }
  else if (deal[1] === deal[0] && (second.health || 0) > (first.health || 0)) { winner = second; loser = first; }

  return {
    winner: snapshots[fighters.indexOf(winner)],
    loser: snapshots[fighters.indexOf(loser)],
    durationSeconds,
    combatants: snapshots,
    fighterInstances: fighters,
    peakLiveFighters,
    // Keep the fact that it was a draw for the result card and the history.
    resolvedBy: "draw",
    cause: cause || null,
    error: null
  };
}

// Turns whatever the fighters produced into the match result the bracket stores.
// Returns the winner and loser snapshots, or null when nothing conclusive came
// out of the bout. A same-frame double elimination is NOT a stuck match: it is
// decided by resolveDraw so the bracket always advances.
function matchOutcome(fighters, durationSeconds, peakLiveFighters) {
  const snapshots = fighters.map(fighter => combatantSnapshot(fighter, durationSeconds));
  const survivors = fighters.filter(liveFighter);

  const result = (winner, loser) => ({
    winner: snapshots[fighters.indexOf(winner)],
    loser: snapshots[fighters.indexOf(loser)],
    durationSeconds,
    combatants: snapshots,
    // The raw instances are only useful to a caller that renders the match
    // (the live screen); the bracket only ever needs the snapshots above.
    fighterInstances: fighters,
    peakLiveFighters,
    error: null
  });

  if (survivors.length === 1) {
    const winner = survivors[0];
    return result(winner, fighters.find(fighter => fighter !== winner));
  }

  // No single survivor: both fighters fell. A draw still has to eliminate
  // somebody, so the fighters' own death timestamps decide who lasted longer;
  // only a true same-frame tie falls through to resolveDraw below.
  const first = fighters[0];
  const second = fighters[1];
  const firstOut = first.survivalTime ?? durationSeconds;
  const secondOut = second.survivalTime ?? durationSeconds;
  if (firstOut !== secondOut) {
    const winner = firstOut > secondOut ? first : second;
    return result(winner, winner === first ? second : first);
  }

  // A true same-frame draw. The fight itself produced no survivor, so the tie is
  // broken by the outcome the match actually earned (see resolveDraw). Returning
  // no winner would strand the bracket with an unplayable match, and a
  // single-elimination tournament has to eliminate somebody.
  return resolveDraw(fighters, snapshots, durationSeconds, peakLiveFighters);
}

// Builds one live, fully watchable tournament bout. The caller advances it with
// `step(seconds)` from its own animation loop, so the fight happens on screen at
// whatever speed the player picked, using the same classes, targeting, damage and
// collision code as a normal battle (see stepBattle).
//
// Returns null when the match cannot be built (a missing or repeated fighter).
//
// NOTE: this must never monkey-patch a global (it used to replace
// `performance.now` with a simulated clock). Fighters are driven entirely by the
// `dt` they are handed, so the simulation is already deterministic; hijacking the
// global instead froze the browser's animation-frame scheduler and stopped the
// watched match dead.
export function createTournamentBout(firstName, secondName, options = {}) {
  const { arenaSize = TOURNAMENT_ARENA_SIZE, graphicsQuality } = options;
  if (!firstName || !secondName) return null;
  if (firstName === secondName) return null;

  let fighters;
  try {
    fighters = buildCombatants(firstName, secondName, arenaSize);
  } catch (error) {
    console.error(`Tournament bout ${firstName} vs ${secondName} could not start:`, error);
    return null;
  }

  const particles = new ParticleSystem({ graphicsQuality });
  fighters.forEach(fighter => {
    fighter.particleSystem = particles;
    fighter.tournamentDamageDealt = 0;
  });
  particles.tournamentDamageTracker = (attacker, damage) => {
    let owner = attacker;
    while (owner && (owner.root || owner.owner)) owner = owner.root || owner.owner;
    if (fighters.includes(owner)) owner.tournamentDamageDealt += damage;
  };

  // Seconds that actually elapsed in the fight (never the afterglow).
  let elapsed = 0;
  let finished = false;
  let result = null;
  let suddenDeath = false;
  let suddenDeathAccumulator = 0;
  let peakLiveFighters = fighters.filter(liveFighter).length;

  // Unbreakable stand-off guard: if neither fighter's HP total moves for a full
  // second during sudden death, the drain is applied immediately instead of
  // waiting out the clock. A watched bout must not be able to hang on screen.
  let staleSeconds = 0;
  let lastHpTotal = fighterHpTotal(fighters);
  // Simulated seconds played since the deciding blow landed. Drives the afterglow
  // step below.
  let afterglowSeconds = 0;

  const liveCount = () => fighters.filter(liveFighter).length;

  return {
    firstName,
    secondName,
    fighters,
    particles,
    arenaSize,
    get elapsedSeconds() { return elapsed; },
    get remainingSeconds() { return Math.max(0, MATCH_CLOCK_SECONDS - elapsed); },
    get suddenDeath() { return suddenDeath; },
    get finished() { return finished; },
    // Set once the bout was simulated to its end; null while it is still running.
    get result() { return result; },

    // Puts the bout back on its starting mark without rebuilding the fighters, so
    // a rematch (or a re-run of the same match) is a genuinely new fight rather
    // than a continuation of a finished one. The clock stays installed and keeps
    // running from zero.
    reset() {
      finished = false;
      result = null;
      elapsed = 0;
      suddenDeath = false;
      suddenDeathAccumulator = 0;
      staleSeconds = 0;
      afterglowSeconds = 0;
      peakLiveFighters = fighters.filter(liveFighter).length;
      lastHpTotal = fighterHpTotal(fighters);
      return this;
    },

    // Advances the bout by `seconds` of simulated time in fixed 1/60 s steps, so
    // the simulation is identical at every playback speed. Returns true when this
    // call ended the fight.
    //
    // `seconds` may be fractional (the screen hands over one frame's worth of
    // time), so it must never be floored - that would throw away most of a
    // sub-second frame and make the fight run in slow motion.
    step(seconds) {
      if (finished || !(seconds > 0)) return finished;
      // The hard stop is MAX_FRAMES, NOT the match clock. Capping at the clock used
      // to stop simulating the instant the bout reached 0:00, so sudden death could
      // never drain anyone and the match sat on "0:00 SUDDEN DEATH" forever with no
      // winner and no bracket advance. The clock keeps running past zero
      // (remainingSeconds clamps at 0) while the drain decides the bout.
      let budget = Math.min(seconds, MAX_FRAMES * MATCH_DT - elapsed);

      try {
        while (budget > 0 && !finished) {
          const dt = Math.min(MATCH_DT, budget);
          budget -= dt;
          elapsed += dt;

          // Sudden death: once the match clock expires every surviving fighter is
          // drained once per second - the arena's rule, at the arena's rate.
          let suddenDeathTick = false;
          if (elapsed >= SUDDEN_DEATH_FROM && liveCount() > 0) {
            suddenDeath = true;
            suddenDeathAccumulator += dt;
            if (suddenDeathAccumulator >= SUDDEN_DEATH_STEP) {
              suddenDeathAccumulator -= SUDDEN_DEATH_STEP;
              suddenDeathTick = true;
            }
          }

          // The exact frame pass a normal battle runs.
          stepBattle(fighters, { dt, arenaSize, suddenDeathTick });
          stampDeaths(fighters, elapsed);
          particles.update(dt);

          const alive = liveCount();
          peakLiveFighters = Math.max(peakLiveFighters, alive);
          if (alive <= 1) { finished = true; break; }

          const hpTotal = fighterHpTotal(fighters);
          if (Math.abs(hpTotal - lastHpTotal) > PROGRESS_EPSILON) {
            lastHpTotal = hpTotal;
            staleSeconds = 0;
          } else {
            staleSeconds += dt;
          }
          if (suddenDeath && staleSeconds >= 1) {
            applySuddenDeathDrain(fighters);
            stampDeaths(fighters, elapsed);
            staleSeconds = 0;
            if (liveCount() <= 1) finished = true;
          }
        }
      } catch (error) {
        console.error(`Tournament bout ${firstName} vs ${secondName} failed:`, error);
        finished = true;
        result = { winner: null, loser: null, durationSeconds: elapsed, combatants: [], fighterInstances: fighters, error: "simulation-error", cause: error };
        return true;
      }

      if (finished && !result) {
        result = matchOutcome(fighters, Math.max(0, elapsed), peakLiveFighters);
      }
      return finished;
    },

    // Plays the post-decision beat WITHOUT running combat: particles and dead
    // bodies keep animating, so the killing explosion finishes on screen instead
    // of freezing the instant the winner is decided. The fighters' update() is
    // deliberately not called - nobody may swing or fire after the whistle.
    //
    // Note this must be safe to call after the bout finished and handed the clock
    // back: no fighter code runs here, so the restored real clock cannot make the
    // fight time-travel.
    stepAfterglow(seconds) {
      if (!(seconds > 0) || afterglowSeconds >= AFTERGLOW_SECONDS) return false;
      const dt = Math.min(seconds, AFTERGLOW_SECONDS - afterglowSeconds);
      afterglowSeconds += dt;
      // Bodies only: momentum carries the survivors on.
      fighters.forEach(f => {
        if (!f || f.isDead || f.health <= 0) return;
        f.x += (f.vx || 0) * dt;
        f.y += (f.vy || 0) * dt;
        const min = 20 + f.radius;
        const max = arenaSize - 20 - f.radius;
        if (f.x < min) { f.x = min; f.vx = Math.abs(f.vx || 0); }
        else if (f.x > max) { f.x = max; f.vx = -Math.abs(f.vx || 0); }
        if (f.y < min) { f.y = min; f.vy = Math.abs(f.vy || 0); }
        else if (f.y > max) { f.y = max; f.vy = -Math.abs(f.vy || 0); }
      });
      particles.update(dt);
      return afterglowSeconds < AFTERGLOW_SECONDS;
    },

    // Stops the bout (the player exited or the screen unmounted).
    destroy() {
      finished = true;
    }
  };
}

// Runs one tournament bout to a genuine conclusion WITHOUT drawing it. Same
// simulation as createTournamentBout (and the live arena), just stepped as fast
// as the machine allows - used by tests and for regenerating a bracket's result.
// Returns the winner, or null when the match could not produce a valid one (a
// missing fighter, a simulation that threw).
export function runTournamentMatch(firstName, secondName, options = {}) {
  const { arenaSize = TOURNAMENT_ARENA_SIZE } = options;
  if (!firstName || !secondName) return { winner: null, error: "missing-fighter" };
  if (firstName === secondName) return { winner: null, error: "duplicate-fighter" };

  const bout = createTournamentBout(firstName, secondName, { arenaSize, graphicsQuality: "low" });
  if (!bout) return { winner: null, error: "missing-fighter" };

  try {
    // Run the bout out; the bout stops the instant one fighter is eliminated. It
    // keeps simulating through sudden death (which begins at the five-minute
    // mark), so the budget must not be capped at the match clock.
    bout.step(MAX_FRAMES * MATCH_DT);
    const peakLiveFighters = bout.fighters.filter(liveFighter).length;
    const result = bout.result || matchOutcome(bout.fighters, bout.elapsedSeconds, peakLiveFighters);
    if (!result || !result.winner || !result.loser) {
      return { winner: null, loser: null, durationSeconds: 0, combatants: [], fighterInstances: bout.fighters, peakLiveFighters: 0, error: result?.error || "no-decisive-winner" };
    }
    return result;
  } catch (error) {
    // A class throwing during a headless run must not take the tournament down.
    return { winner: null, loser: null, durationSeconds: 0, combatants: [], fighterInstances: bout.fighters, peakLiveFighters: 0, error: "simulation-error", cause: error };
  } finally {
    bout.destroy();
  }
}

// --- Bracket construction ----------------------------------------------------

// Fisher-Yates, driven by an injectable RNG so the automated tests can build the
// same bracket twice and assert its exact shape.
function shuffle(list, random) {
  const result = list.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

// Builds a fresh, fully random single-elimination bracket from every fighter
// class. No strength, seed or win rate is consulted.
export function buildTournamentBracket({ random = Math.random, timestamp = Date.now(), arenaSize = TOURNAMENT_ARENA_SIZE } = {}) {
  const allNames = tournamentRoster();
  if (allNames.length !== TOURNAMENT_SIZE) {
    throw new Error(`Tournament mode needs ${TOURNAMENT_SIZE} classes, but the roster has ${allNames.length}.`);
  }

  const order = shuffle(allNames, random);
  const byes = [];
  const playing = order;

  const preliminaryMatches = [];
  for (let i = 0; i < playing.length; i += 2) {
    preliminaryMatches.push({
      id: `prelim-${preliminaryMatches.length + 1}`,
      round: "preliminary",
      order: preliminaryMatches.length,
      first: playing[i],
      second: playing[i + 1],
      bye: false,
      winner: null,
      loser: null,
      durationSeconds: null,
      status: "pending",
      error: null
    });
  }

  const tournament = {
    id: `tournament-${timestamp}`,
    createdAt: timestamp,
    arenaSize: sanitizeArenaSize(arenaSize),
    random: typeof random === "function",
    byes: byes.map((name, index) => ({ name, seed: index })),
    rounds: {
      preliminary: { key: "preliminary", label: ROUND_LABELS.preliminary, matches: preliminaryMatches },
      round16: { key: "round16", label: ROUND_LABELS.round16, matches: [] },
      quarterfinal: { key: "quarterfinal", label: ROUND_LABELS.quarterfinal, matches: [] },
      semifinal: { key: "semifinal", label: ROUND_LABELS.semifinal, matches: [] },
      thirdplace: { key: "thirdplace", label: ROUND_LABELS.thirdplace, matches: [] },
      final: { key: "final", label: ROUND_LABELS.final, matches: [] }
    },
    // Every class in the bracket, in the order it first appears. Filled in as the
    // rounds are created so a restored tournament can list participants without
    // replaying the shuffle.
    participants: order.slice(),
    eliminated: [],
    currentRound: "preliminary",
    currentMatchId: preliminaryMatches[0]?.id ?? null,
    status: "active",
    champion: null,
    runnerUp: null,
    completedAt: null,
    matchResults: [],
    placementTiebreaks: [],
    resolvedMatchIds: [],
    error: null
  };

  return tournament;
}

// --- Bracket progression -----------------------------------------------------

// Fills the next round's slots from the winners of the round before it. Called
// after each resolved match, so the bracket is always one step ahead of the
// fighters and never needs a bulk "recompute" pass.
function createRoundMatches(tournament, roundKey, entrants) {
  const round = tournament.rounds[roundKey];
  if (!round) return;
  // Idempotent: a tournament restored mid-round already has its matches, and
  // rebuilding them would wipe recorded results.
  if (round.matches.length > 0) return;
  const definition = roundDefinitionsFor(tournament).find(item => item.key === roundKey);
  const expected = definition?.matches ?? Math.floor(entrants.length / 2);
  for (let i = 0; i < expected; i++) {
    round.matches.push({
      id: `${roundKey}-${i + 1}`,
      round: roundKey,
      order: i,
      first: entrants[i * 2] ?? null,
      second: entrants[i * 2 + 1] ?? null,
      bye: false,
      winner: null,
      loser: null,
      durationSeconds: null,
      status: "pending",
      error: null
    });
  }
}

// Returns the ordered list of entrants for a round, or null when the round's
// entrants are not known yet (its feeder round has not finished).
function entrantsForRound(tournament, roundKey) {
  if (roundKey === "thirdplace" || roundKey === "final") {
    const semifinals = tournament.rounds.semifinal?.matches ?? [];
    if (semifinals.length !== 2 || semifinals.some(match => match.status !== "resolved")) return null;
    if (roundKey === "final" && (tournament.rounds.thirdplace?.matches.length !== 1
      || tournament.rounds.thirdplace.matches[0].status !== "resolved")) return null;
    return semifinals.map(match => roundKey === "thirdplace" ? match.loser : match.winner);
  }
  const index = ROUND_ORDER.indexOf(roundKey);
  if (index <= 0) return null;

  const previousKey = ROUND_ORDER[index - 1];
  const previous = tournament.rounds[previousKey];
  if (!previous || previous.matches.length === 0) return null;

  // The opening round's winners join any saved legacy byes to form the Round of 16.
  if (roundKey === "round16") {
    const winners = previous.matches.map(match => match.winner).filter(Boolean);
    if (winners.length !== previous.matches.length) return null;
    return [...winners, ...tournament.byes.map(bye => bye.name)];
  }

  const winners = previous.matches.map(match => match.winner).filter(Boolean);
  if (winners.length !== previous.matches.length) return null;
  return winners;
}

// Creates the next round's matches as soon as its entrants exist. The Round of 16
// cannot be built until all 10 preliminary matches are decided, so this is called
// after every resolution rather than on a timer.
function ensureUpcomingRounds(tournament) {
  for (const roundKey of ROUND_ORDER) {
    if (tournament.rounds[roundKey].matches.length > 0) continue;
    const entrants = entrantsForRound(tournament, roundKey);
    if (!entrants) return;
    createRoundMatches(tournament, roundKey, entrants);
    return;
  }
}

// The next undecided match in bracket order. The bracket's own order is the
// tournament order, so "next" is deterministic and cannot skip a round.
export function nextPendingMatch(tournament) {
  if (!tournament || tournament.status === "complete") return null;
  for (const roundKey of ROUND_ORDER) {
    const round = tournament.rounds[roundKey];
    const match = round?.matches.find(item => (item.status === "pending" || item.status === "error")
      // A match without both fighters can never be played (a restore from an
      // older/partial save). Skipping it means the UI is never handed a bout
      // with an undefined side, which used to crash the whole screen.
      && item.first && item.second);
    if (match) return match;
  }
  const tiebreak = (tournament.placementTiebreaks || []).find(match => match.status === "pending");
  if (tiebreak) return tiebreak;
  return null;
}

// Every match in the tournament, in bracket order. Used by the champion screen,
// the bracket view and the validation tests.
export function allMatches(tournament) {
  const matches = [];
  for (const roundKey of ROUND_ORDER) {
    const round = tournament?.rounds?.[roundKey];
    if (round?.matches) matches.push(...round.matches);
  }
  return matches;
}

export function resolvedMatches(tournament) {
  return allMatches(tournament).filter(match => match.status === "resolved");
}

// Everything the tournament recorded about one decided match, shaped for a details
// popup: the two fighters in bracket order with their final numbers. Returns null
// for a match that does not exist or has not been played. The per-fighter numbers
// come from the stored match result; a match from an older save that never kept
// them still returns the winner, loser and length, with `hasStats` false.
export function matchDetails(tournament, matchId) {
  const match = allMatches(tournament).find(item => item.id === matchId);
  if (!match || match.status !== "resolved") return null;
  const record = (tournament.matchResults || []).find(item => item.id === matchId);
  const combatants = [match.first, match.second].map(name => {
    const snapshot = record?.combatants?.find(item => item?.name === name) ?? null;
    return { name, isWinner: name === match.winner, stats: snapshot };
  });
  return {
    id: match.id,
    round: match.round,
    roundLabel: roundLabelFor(tournament, match.round),
    winner: match.winner,
    loser: match.loser,
    durationSeconds: match.durationSeconds,
    resolvedBy: record?.resolvedBy ?? null,
    hasStats: combatants.every(item => item.stats),
    combatants
  };
}

// Where a class finished in the tournament. The champion is 1st, the runner-up
// 2nd, and every other class is ranked by the round it was eliminated in (its
// "best placement" in a single-elimination bracket).
export const PLACEMENT_BY_ROUND = {
  final: 2,
  semifinal: 3,
  thirdplace: 4,
  quarterfinal: 5,
  round16: 9,
  preliminary: 17
};

export function bestRoundForPlacement(placement) {
  if (placement === 1) return "Champion";
  if (placement === 17) return "Opening round";
  const round = Object.keys(PLACEMENT_BY_ROUND).find(key => PLACEMENT_BY_ROUND[key] === placement);
  return round ? ROUND_LABELS[round] : null;
}

function finishFor(tournament, className) {
  if (tournament.champion === className) return { placement: 1, round: "Champion" };
  const thirdPlace = tournament.rounds.thirdplace?.matches[0];
  if (thirdPlace?.status === "resolved") {
    if (thirdPlace.winner === className) return { placement: 3, round: ROUND_LABELS.thirdplace };
    if (thirdPlace.loser === className) return { placement: 4, round: ROUND_LABELS.thirdplace };
  }
  const loss = allMatches(tournament).find(match => match.loser === className);
  const placement = loss ? PLACEMENT_BY_ROUND[loss.round] ?? null : null;
  return { placement, round: placement == null ? null : roundLabelFor(tournament, loss.round) };
}

// --- Statistics --------------------------------------------------------------
//
// Tournament statistics live under their own storage key so they can never be
// confused with the regular battle records in `arena-battles-records` or the
// battle log in `arena-battle-history`. Every class gets an explicit zeroed entry
// so "appearances" reads correctly before a class's first tournament fight, and
// the whole structure is sanitised on read so an old or hand-edited save cannot
// crash the UI.

export const TOURNAMENT_STATS_KEY = "orbital-clash-tournament-stats";
export const TOURNAMENT_HISTORY_KEY = "orbital-clash-tournament-history";
export const MAX_TOURNAMENT_HISTORY = 20;

function storageAvailable() {
  return typeof window !== "undefined" && !!window.localStorage;
}

function emptyClassStats() {
  return {
    matches: 0,
    wins: 0,
    losses: 0,
    eliminations: 0,
    championships: 0,
    runnerUps: 0,
    appearances: 0,
    bestPlacement: null,
    bestRound: null,
    totalMatchSeconds: 0,
    totalSurvivalSeconds: 0
  };
}

function sanitizeNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function sanitizeClassStats(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const best = source.bestPlacement == null ? null : sanitizeNumber(source.bestPlacement, null);
  const placement = best == null || best < 1 ? null : Math.floor(best);
  // Exact standings can place a fighter at any rank inside a bracket bucket, so the
  // stored round label only has to be a known round name.
  const knownRounds = [...Object.values(ROUND_LABELS), ...LEGACY_ROUND_DEFINITIONS.map(round => round.label), "Champion", "Opening round"];
  return {
    matches: Math.max(0, Math.floor(sanitizeNumber(source.matches))),
    wins: Math.max(0, Math.floor(sanitizeNumber(source.wins))),
    losses: Math.max(0, Math.floor(sanitizeNumber(source.losses))),
    eliminations: Math.max(0, Math.floor(sanitizeNumber(source.eliminations))),
    championships: Math.max(0, Math.floor(sanitizeNumber(source.championships))),
    runnerUps: Math.max(0, Math.floor(sanitizeNumber(source.runnerUps))),
    appearances: Math.max(0, Math.floor(sanitizeNumber(source.appearances))),
    bestPlacement: placement,
    bestRound: typeof source.bestRound === "string" && knownRounds.includes(source.bestRound) ? source.bestRound : null,
    totalMatchSeconds: Math.max(0, sanitizeNumber(source.totalMatchSeconds)),
    totalSurvivalSeconds: Math.max(0, sanitizeNumber(source.totalSurvivalSeconds))
  };
}

// A fresh, fully zeroed statistics document. Every class in the roster gets an
// entry, so a class that has never fought still reports 0 rather than "--".
export function createEmptyTournamentStats(timestamp = null) {
  const classes = {};
  Object.keys(FIGHTER_CLASSES).forEach(name => { classes[name] = emptyClassStats(); });
  return {
    version: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
    tournamentsCompleted: 0,
    matchesResolved: 0,
    lastChampion: null,
    lastRunnerUp: null,
    classes,
    // head-to-head[classA][classB] = { matches, aWins, bWins }
    headToHead: {}
  };
}

function sanitizeHeadToHead(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const result = {};
  Object.entries(source).forEach(([from, opponents]) => {
    if (!opponents || typeof opponents !== "object") return;
    if (from === "__tournaments") {
      result[from] = Object.fromEntries(Object.entries(opponents).filter(([, recorded]) => recorded === true));
      return;
    }
    const row = {};
    Object.entries(opponents).forEach(([to, record]) => {
      if (!record || typeof record !== "object") return;
      row[to] = {
        matches: Math.max(0, Math.floor(sanitizeNumber(record.matches))),
        firstWins: Math.max(0, Math.floor(sanitizeNumber(record.firstWins))),
        secondWins: Math.max(0, Math.floor(sanitizeNumber(record.secondWins)))
      };
    });
    if (Object.keys(row).length > 0) result[from] = row;
  });
  return result;
}

// Fills in anything a previous version of the save is missing (backward
// compatibility) without touching the numbers that are already there.
function sanitizeStatsDocument(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const classes = {};
  Object.keys(FIGHTER_CLASSES).forEach(name => {
    classes[name] = sanitizeClassStats(source.classes?.[name]);
  });
  // A save from a roster with extra classes keeps those rows too, so nothing the
  // player accumulated is dropped just because the class list changed.
  Object.entries(source.classes || {}).forEach(([name, value]) => {
    if (!classes[name]) classes[name] = sanitizeClassStats(value);
  });

  return {
    version: 1,
    createdAt: sanitizeNumber(source.createdAt, null),
    updatedAt: sanitizeNumber(source.updatedAt, null),
    tournamentsCompleted: Math.max(0, Math.floor(sanitizeNumber(source.tournamentsCompleted))),
    matchesResolved: Math.max(0, Math.floor(sanitizeNumber(source.matchesResolved))),
    lastChampion: typeof source.lastChampion === "string" ? source.lastChampion : null,
    lastRunnerUp: typeof source.lastRunnerUp === "string" ? source.lastRunnerUp : null,
    classes,
    headToHead: sanitizeHeadToHead(source.headToHead)
  };
}

export function loadTournamentStats() {
  if (!storageAvailable()) return createEmptyTournamentStats();
  try {
    const raw = JSON.parse(window.localStorage.getItem(TOURNAMENT_STATS_KEY) || "null");
    const stats = sanitizeStatsDocument(raw);
    const affected = Object.entries(stats.classes).filter(([, entry]) =>
      entry.bestPlacement === 1 && entry.championships === 0
    );
    const needsOpeningRound = Object.values(stats.classes).some(entry => entry.bestPlacement === 17 && !entry.bestRound);
    const history = affected.length || needsOpeningRound
      ? loadTournamentHistory().slice(0, stats.tournamentsCompleted)
      : [];
    if (affected.length > 0) {
      const completeHistory = stats.tournamentsCompleted > 0 && history.length === stats.tournamentsCompleted;
      for (const [name, entry] of affected) {
        const finishes = history.flatMap(tournament => tournament.matches
          .filter(match => match.loser === name)
          .map(match => PLACEMENT_BY_ROUND[match.round])
          .filter(Number.isFinite));
        const bestKnown = finishes.length ? Math.min(...finishes) : null;
        entry.bestPlacement = entry.runnerUps > 0 ? 2
          : completeHistory || bestKnown === 3 ? bestKnown : null;
        entry.bestRound = null;
      }
    }
    for (const [name, entry] of Object.entries(stats.classes)) {
      if (entry.bestRound || entry.bestPlacement == null) continue;
      if (entry.bestPlacement !== 17) {
        entry.bestRound = bestRoundForPlacement(entry.bestPlacement);
        continue;
      }
      const tournament = history.find(item => item.matches.some(match => match.round === "preliminary" && match.loser === name));
      const openingMatches = tournament?.matches.filter(match => match.round === "preliminary").length;
      if (openingMatches === 16) entry.bestRound = ROUND_LABELS.preliminary;
      else if (openingMatches === 10 || tournament?.byes.length === LEGACY_BYE_COUNT) {
        entry.bestRound = LEGACY_ROUND_DEFINITIONS[0].label;
      }
    }
    return stats;
  } catch {
    // A corrupted document is treated as a fresh one rather than thrown, so one
    // bad write cannot lock the player out of tournament mode.
    return createEmptyTournamentStats();
  }
}

export function saveTournamentStats(stats) {
  if (!storageAvailable()) return stats;
  try {
    window.localStorage.setItem(TOURNAMENT_STATS_KEY, JSON.stringify(stats));
  } catch {
    /* storage disabled or full - stats simply will not persist */
  }
  return stats;
}

// Wipes every tournament statistic, including each class's best finish. Best
// finishes are also derived from the saved history log, so that is cleared too.
export function clearTournamentStats() {
  if (!storageAvailable()) return;
  try {
    window.localStorage.removeItem(TOURNAMENT_STATS_KEY);
    window.localStorage.removeItem(TOURNAMENT_HISTORY_KEY);
  } catch {
    /* storage disabled - nothing to clear */
  }
}

// --- Completed tournament history -------------------------------------------

function sanitizeCombatant(raw) {
  if (!raw || typeof raw.name !== "string") return null;
  const exact = raw.tournamentStats && typeof raw.tournamentStats === "object" ? raw.tournamentStats : null;
  return {
    name: raw.name,
    color: typeof raw.color === "string" ? raw.color : null,
    health: Math.max(0, sanitizeNumber(raw.health)),
    maxHealth: Math.max(0, sanitizeNumber(raw.maxHealth)),
    damageDealt: Math.max(0, sanitizeNumber(raw.damageDealt)),
    damageTaken: Math.max(0, sanitizeNumber(raw.damageTaken)),
    kills: Math.max(0, sanitizeNumber(raw.kills)),
    survivalTime: Math.max(0, sanitizeNumber(raw.survivalTime)),
    tournamentStats: exact ? {
      damageDealt: Math.max(0, sanitizeNumber(exact.damageDealt)),
      damageTaken: Math.max(0, sanitizeNumber(exact.damageTaken)),
      survivalTime: Math.max(0, sanitizeNumber(exact.survivalTime))
    } : null
  };
}

function isHistoryMatch(match) {
  return !!match && typeof match.first === "string" && typeof match.second === "string";
}

function sanitizeHistoryMatch(raw, round, order) {
  return {
    id: typeof raw.id === "string" ? raw.id : `${raw.first}-${raw.second}`,
    round,
    order,
    first: raw.first,
    second: raw.second,
    winner: typeof raw.winner === "string" ? raw.winner : null,
    loser: typeof raw.loser === "string" ? raw.loser : null,
    durationSeconds: Math.max(0, sanitizeNumber(raw.durationSeconds)),
    resolvedBy: typeof raw.resolvedBy === "string" ? raw.resolvedBy : null,
    combatants: Array.isArray(raw.combatants) ? raw.combatants.map(sanitizeCombatant).filter(Boolean) : []
  };
}

function sanitizeTournamentEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  const champion = typeof entry.champion === "string" ? entry.champion : null;
  if (!champion) return null;
  // Entries saved before match order was stored fall back to their list position,
  // which was already bracket order within each round.
  const positions = {};
  const matches = Array.isArray(entry.matches)
    ? entry.matches.filter(isHistoryMatch).map(match => {
      const round = typeof match.round === "string" ? match.round : "unknown";
      const position = positions[round] ?? 0;
      positions[round] = position + 1;
      return sanitizeHistoryMatch(match, round, Number.isInteger(match.order) ? match.order : position);
    })
    : [];
  const tiebreaks = Array.isArray(entry.tiebreaks)
    ? entry.tiebreaks.filter(isHistoryMatch).map((match, index) => sanitizeHistoryMatch(match, "placement", index))
    : [];
  return {
    id: typeof entry.id === "string" ? entry.id : `tournament-${sanitizeNumber(entry.completedAt)}`,
    createdAt: sanitizeNumber(entry.createdAt, null),
    completedAt: sanitizeNumber(entry.completedAt, null),
    champion,
    championColor: typeof entry.championColor === "string" ? entry.championColor : null,
    runnerUp: typeof entry.runnerUp === "string" ? entry.runnerUp : null,
    runnerUpColor: typeof entry.runnerUpColor === "string" ? entry.runnerUpColor : null,
    finalDurationSeconds: Math.max(0, sanitizeNumber(entry.finalDurationSeconds)),
    arenaSize: ARENA_SIZE_OPTIONS.includes(entry.arenaSize) ? entry.arenaSize : null,
    byes: Array.isArray(entry.byes) ? entry.byes.filter(name => typeof name === "string") : [],
    participants: Array.isArray(entry.participants) ? entry.participants.filter(name => typeof name === "string") : [],
    path: Array.isArray(entry.path) ? entry.path.filter(step => step && typeof step.opponent === "string") : [],
    matches,
    tiebreaks,
    standings: Array.isArray(entry.standings) ? entry.standings.filter(row =>
      row && typeof row.name === "string" && Number.isInteger(row.placement)
      && ["damageDealt", "survivalTime", "damageTaken"].every(key => Number.isFinite(row[key])))
      .map(row => ({ name: row.name, placement: row.placement, damageDealt: row.damageDealt,
        survivalTime: row.survivalTime, damageTaken: row.damageTaken, approximate: row.approximate === true }))
      : []
  };
}

export function loadTournamentHistory() {
  if (!storageAvailable()) return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(TOURNAMENT_HISTORY_KEY) || "[]");
    return (Array.isArray(parsed) ? parsed : []).map(sanitizeTournamentEntry).filter(Boolean);
  } catch {
    return [];
  }
}

// Best finish taken from the saved standings, the same rows the champion screen
// shows. Stored placements can hold bracket buckets (such as 17th for every
// opening-round loser), so they only apply to classes with no saved standings.
export function bestExactPlacement(name, history, storedPlacement = null) {
  const placements = history.flatMap(tournament => tournament.standings
    .filter(row => row.name === name)
    .map(row => row.placement));
  return placements.length ? Math.min(...placements) : storedPlacement;
}

function writeTournamentHistory(entries) {
  if (!storageAvailable()) return;
  try {
    window.localStorage.setItem(TOURNAMENT_HISTORY_KEY, JSON.stringify(entries));
  } catch {
    // Storage is full: keep the bracket and results, drop the per-fighter stats.
    const lean = entries.map(entry => ({
      ...entry,
      matches: entry.matches.map(match => ({ ...match, combatants: [] })),
      tiebreaks: (entry.tiebreaks || []).map(match => ({ ...match, combatants: [] }))
    }));
    try {
      window.localStorage.setItem(TOURNAMENT_HISTORY_KEY, JSON.stringify(lean));
    } catch {
      /* storage disabled or still full */
    }
  }
}

// --- Applying one resolved match --------------------------------------------

function schedulePlacementTiebreak(tournament) {
  const { ties } = tournamentRankings(tournament);
  if (ties.length) {
    const tie = ties[0];
    const matches = tournament.placementTiebreaks || [];
    const match = {
      id: `placement-${matches.length + 1}`,
      round: "placement",
      eliminationRound: tie.round,
      first: tie.first,
      second: tie.second,
      status: "pending",
      winner: null,
      loser: null,
      durationSeconds: null
    };
    tournament.placementTiebreaks = [...matches, match];
    tournament.currentRound = "placement";
    tournament.currentMatchId = match.id;
  } else {
    tournament.status = "complete";
    tournament.completedAt = Date.now();
    tournament.currentRound = "final";
    tournament.currentMatchId = null;
  }
}

// Records a resolved match in the bracket, the running statistics and the saved
// history. Guarded by `resolvedMatchIds`, so calling it twice for the same match
// id (a double-render, a double-click on Next Match, a replayed effect) can never
// count the same fight twice.
export function applyMatchResult(tournament, match, result) {
  if (!tournament || !match || !result || !result.winner) return { tournament, applied: false };
  if (tournament.resolvedMatchIds.includes(match.id)) return { tournament, applied: false };
  if (match.status === "resolved") return { tournament, applied: false };

  const winnerName = result.winner.name;
  const loserName = result.loser?.name ?? (match.first === winnerName ? match.second : match.first);
  if (!winnerName || !loserName || winnerName === loserName
    || ![match.first, match.second].includes(winnerName)
    || ![match.first, match.second].includes(loserName)) return { tournament, applied: false };

  const durationSeconds = Math.max(0, result.durationSeconds || 0);

  if (match.round === "placement") {
    const pending = (tournament.placementTiebreaks || []).find(item => item.id === match.id && item.status === "pending");
    if (!pending) return { tournament, applied: false };
    const next = {
      ...tournament,
      placementTiebreaks: tournament.placementTiebreaks.map(item => item.id === match.id
        ? { ...item, winner: winnerName, loser: loserName, durationSeconds, status: "resolved",
          combatants: Array.isArray(result.combatants) ? result.combatants : [] }
        : item),
      resolvedMatchIds: [...tournament.resolvedMatchIds, match.id]
    };
    const { standings } = tournamentRankings(next);
    const first = standings.find(row => row.name === match.first);
    const second = standings.find(row => row.name === match.second);
    if (first && second && first.damageDealt === second.damageDealt
      && first.survivalTime === second.survivalTime && first.damageTaken === second.damageTaken) {
      const decided = next.placementTiebreaks.find(item => item.id === match.id);
      decided.tieDecision = {
        damageDealt: first.damageDealt,
        survivalTime: first.survivalTime,
        damageTaken: first.damageTaken
      };
    }
    schedulePlacementTiebreak(next);
    return { tournament: next, applied: true };
  }

  const next = {
    ...tournament,
    rounds: {
      ...tournament.rounds,
      [match.round]: {
        ...tournament.rounds[match.round],
        matches: tournament.rounds[match.round].matches.map(item => item.id === match.id
          ? { ...item, winner: winnerName, loser: loserName, durationSeconds, status: "resolved", error: null }
          : item)
      }
    },
    eliminated: tournament.eliminated.includes(loserName)
      ? tournament.eliminated
      : [...tournament.eliminated, loserName],
    resolvedMatchIds: [...tournament.resolvedMatchIds, match.id],
    matchResults: [
      ...tournament.matchResults,
      {
        id: match.id,
        round: match.round,
        roundLabel: roundLabelFor(tournament, match.round),
        first: match.first,
        second: match.second,
        winner: winnerName,
        loser: loserName,
        durationSeconds,
        // "draw" when both fighters fell together and the tiebreak decided it.
        resolvedBy: result.resolvedBy ?? null,
        combatants: Array.isArray(result.combatants) ? result.combatants : []
      }
    ]
  };

  // A round is complete once every one of its matches is resolved. The next
  // round's slots are then filled from its winners, so the bracket grows as the
  // tournament is played instead of being pre-seeded with placeholders.
  const roundMatches = next.rounds[match.round].matches;
  const roundComplete = roundMatches.length > 0 && roundMatches.every(item => item.status === "resolved");
  if (roundComplete) {
    const roundIndex = ROUND_ORDER.indexOf(match.round);
    const upcoming = ROUND_ORDER[roundIndex + 1];
    if (upcoming) {
      ensureUpcomingRounds(next);
      next.currentRound = upcoming;
    } else {
      next.champion = winnerName;
      next.runnerUp = loserName;
      schedulePlacementTiebreak(next);
    }
  } else {
    next.currentRound = match.round;
  }

  const pending = nextPendingMatch(next);
  next.currentMatchId = pending ? pending.id : null;
  if (pending) next.currentRound = pending.round;

  return { tournament: next, applied: true };
}

// Folds one resolved tournament into the persistent statistics. Called once, when
// the Grand Final resolves, so a whole tournament's numbers land in a single
// atomic write. `appliedTournamentIds` guards against counting a tournament twice
// if the champion screen mounts again after a reload.
export function recordTournamentResult(tournament, { timestamp = Date.now() } = {}) {
  const stats = loadTournamentStats();
  const alreadyRecorded = stats.headToHead?.__tournaments?.[tournament?.id];
  if (!tournament || tournament.status !== "complete" || !tournament.champion) return stats;
  if (alreadyRecorded) return stats;

  const next = sanitizeStatsDocument(stats);
  next.classes = { ...next.classes };
  next.headToHead = { ...next.headToHead };

  const touch = name => {
    if (!next.classes[name]) next.classes[name] = emptyClassStats();
    return { ...next.classes[name] };
  };
  const write = (name, patch) => { next.classes[name] = patch; };

  // Everyone who took part gets an appearance; everyone who lost gets a loss and
  // an elimination. Only the champion is spared a loss (they never lost a match).
  const participants = new Set([...(tournament.participants || []), ...tournament.byes.map(bye => bye.name)]);
  // Exact standings (the same order the champion screen shows) decide the stored
  // placement; the bracket bucket is only a fallback for anyone missing from them.
  const standings = new Map(tournamentRankings(tournament).standings.map(row => [row.name, row.placement]));
  participants.forEach(name => {
    const current = touch(name);
    const bracket = finishFor(tournament, name);
    const placement = standings.get(name) ?? bracket.placement;
    const round = bracket.round;
    const isChampion = name === tournament.champion;
    const improved = placement != null && (current.bestPlacement == null || placement < current.bestPlacement);
    write(name, {
      ...current,
      appearances: current.appearances + 1,
      championships: current.championships + (isChampion ? 1 : 0),
      runnerUps: current.runnerUps + (name === tournament.runnerUp ? 1 : 0),
      bestPlacement: improved ? placement : current.bestPlacement,
      bestRound: improved || (placement != null && placement === current.bestPlacement && !current.bestRound)
        ? round
        : current.bestRound
    });
  });

  tournament.matchResults.forEach(matchResult => {
    const winner = touch(matchResult.winner);
    const loser = touch(matchResult.loser);
    write(matchResult.winner, {
      ...winner,
      matches: winner.matches + 1,
      wins: winner.wins + 1,
      totalMatchSeconds: winner.totalMatchSeconds + matchResult.durationSeconds
    });
    write(matchResult.loser, {
      ...loser,
      matches: loser.matches + 1,
      losses: loser.losses + 1,
      eliminations: loser.eliminations + (matchResult.round === "thirdplace" ? 0 : 1),
      totalMatchSeconds: loser.totalMatchSeconds + matchResult.durationSeconds,
      totalSurvivalSeconds: loser.totalSurvivalSeconds + matchResult.durationSeconds
    });

    // Head-to-head: the winner's row gains a win over the loser, and vice versa,
    // so "A vs B" can be read from either side.
    const rowFor = (from, to, key) => {
      const row = { ...(next.headToHead[from] || {}) };
      const record = row[to] || { matches: 0, firstWins: 0, secondWins: 0 };
      row[to] = { ...record, matches: record.matches + 1, [key]: record[key] + 1 };
      next.headToHead[from] = row;
    };
    rowFor(matchResult.winner, matchResult.loser, "firstWins");
    rowFor(matchResult.loser, matchResult.winner, "secondWins");
  });

  next.tournamentsCompleted = next.tournamentsCompleted + 1;
  next.matchesResolved = next.matchesResolved + tournament.matchResults.length;
  next.lastChampion = tournament.champion;
  next.lastRunnerUp = tournament.runnerUp;
  next.updatedAt = timestamp;

  // A tiny marker row keeps the guard cheap without a second storage key.
  next.headToHead.__tournaments = { ...(next.headToHead.__tournaments || {}), [tournament.id]: true };

  saveTournamentStats(next);

  // The completed tournament is also appended to its own history log so the
  // champion screen's data survives a reload even if the player never opens the
  // stats panel.
  const history = loadTournamentHistory();
  const orderById = new Map(allMatches(tournament).map(match => [match.id, match.order ?? 0]));
  const entry = {
    id: tournament.id,
    createdAt: tournament.createdAt,
    completedAt: tournament.completedAt ?? timestamp,
    champion: tournament.champion,
    championColor: FIGHTER_CLASSES[tournament.champion]?.color ?? null,
    runnerUp: tournament.runnerUp,
    runnerUpColor: FIGHTER_CLASSES[tournament.runnerUp]?.color ?? null,
    finalDurationSeconds: tournament.matchResults.find(item => item.round === "final")?.durationSeconds ?? 0,
    arenaSize: ARENA_SIZE_OPTIONS.includes(tournament.arenaSize) ? tournament.arenaSize : null,
    participants: (tournament.participants || []).slice(),
    byes: tournament.byes.map(bye => bye.name),
    path: championPath(tournament).map(step => ({ ...step })),
    standings: tournamentRankings(tournament).standings,
    matches: tournament.matchResults.map(item => ({
      id: item.id,
      round: item.round,
      order: orderById.get(item.id) ?? 0,
      first: item.first,
      second: item.second,
      winner: item.winner,
      loser: item.loser,
      durationSeconds: item.durationSeconds,
      resolvedBy: item.resolvedBy ?? null,
      combatants: (item.combatants || []).map(sanitizeCombatant).filter(Boolean)
    })),
    tiebreaks: (tournament.placementTiebreaks || [])
      .filter(item => item.status === "resolved")
      .map(item => ({
        id: item.id,
        round: "placement",
        first: item.first,
        second: item.second,
        winner: item.winner,
        loser: item.loser,
        durationSeconds: item.durationSeconds,
        combatants: (item.combatants || []).map(sanitizeCombatant).filter(Boolean)
      }))
  };
  const alreadyInHistory = history.some(item => item.id === entry.id);
  if (!alreadyInHistory) {
    writeTournamentHistory([entry, ...history].slice(0, MAX_TOURNAMENT_HISTORY));
  }

  return next;
}

// Rebuilds a finished tournament from its history entry, in the shape the bracket
// and match details read. Entries saved before participants were stored take them
// from the preliminary matches and the byes.
export function tournamentFromHistory(entry) {
  const played = entry.matches
    .filter(match => ROUND_ORDER.includes(match.round))
    .sort((a, b) => ROUND_ORDER.indexOf(a.round) - ROUND_ORDER.indexOf(b.round) || a.order - b.order);
  const participants = entry.participants.length
    ? entry.participants.slice()
    : [...played.filter(match => match.round === "preliminary").flatMap(match => [match.first, match.second]), ...entry.byes];
  const rounds = Object.fromEntries(ROUND_ORDER.map(key => [key, {
    key,
    label: ROUND_LABELS[key],
    matches: played.filter(match => match.round === key).map(match => ({
      id: match.id,
      round: match.round,
      order: match.order,
      first: match.first,
      second: match.second,
      bye: false,
      winner: match.winner,
      loser: match.loser,
      durationSeconds: match.durationSeconds,
      resolvedBy: match.resolvedBy,
      status: "resolved",
      error: null
    }))
  }]));
  const matchResults = played.map(match => ({
    id: match.id,
    round: match.round,
    roundLabel: ROUND_LABELS[match.round],
    first: match.first,
    second: match.second,
    winner: match.winner,
    loser: match.loser,
    durationSeconds: match.durationSeconds,
    resolvedBy: match.resolvedBy,
    combatants: match.combatants
  }));
  return {
    id: entry.id,
    createdAt: entry.createdAt,
    completedAt: entry.completedAt,
    arenaSize: entry.arenaSize,
    status: "complete",
    champion: entry.champion,
    runnerUp: entry.runnerUp,
    byes: entry.byes.map((name, seed) => ({ name, seed })),
    participants,
    rounds,
    eliminated: [...new Set(played.map(match => match.loser).filter(Boolean))],
    currentRound: "final",
    currentMatchId: null,
    matchResults,
    placementTiebreaks: entry.tiebreaks.map(match => ({ ...match, status: "resolved" })),
    resolvedMatchIds: matchResults.map(match => match.id),
    error: null
  };
}

// The champion's matches, in bracket order. Empty until the tournament is over,
// because "the path" only has meaning once every round has been played.
export function championPath(tournament) {
  if (!tournament || !tournament.champion) return [];
  return allMatches(tournament)
    .filter(match => match.status === "resolved" && (match.first === tournament.champion || match.second === tournament.champion))
    .map(match => ({
      id: match.id,
      round: match.round,
      roundLabel: roundLabelFor(tournament, match.round),
      opponent: match.first === tournament.champion ? match.second : match.first,
      won: match.winner === tournament.champion,
      durationSeconds: match.durationSeconds
    }));
}

// --- Save/restore of an in-progress tournament -------------------------------

export const TOURNAMENT_SAVE_KEY = "orbital-clash-tournament-active";

// A COMPLETE tournament is removed from the active save: it has been folded into
// the stats and history, so keeping it here would make the next "TOURNAMENT MODE"
// click resume the champion screen instead of starting a fresh bracket.
// `keepComplete: true` overrides that for a caller that still needs the finished
// bracket on disk (nothing does today - App hands it to the champion screen
// directly - but the engine should not force that policy on a caller).
export function saveActiveTournament(tournament, { keepComplete = false } = {}) {
  if (!storageAvailable()) return tournament;
  try {
    const finished = tournament && tournament.status === "complete" && !keepComplete;
    if (!tournament || finished) window.localStorage.removeItem(TOURNAMENT_SAVE_KEY);
    else window.localStorage.setItem(TOURNAMENT_SAVE_KEY, JSON.stringify({ ...tournament, battle: battleSnapshot(tournament) }));
  } catch {
    /* storage disabled or full */
  }
  return tournament;
}

// The bout on stage, written beside the bracket so a save reads as a record of
// the fight: which match, which round, how many were eliminated before it and who
// is still in. Loading rebuilds all of this from the matches, so the block is a
// readable record and never the source of truth.
export function battleSnapshot(tournament) {
  if (!tournament || tournament.status === "complete") return null;
  const match = nextPendingMatch(tournament);
  const round = match?.round ?? tournament.currentRound;
  const eliminated = [...tournament.eliminated];
  return {
    matchId: match?.id ?? null,
    round,
    roundLabel: roundLabelFor(tournament, round),
    first: match?.first ?? null,
    second: match?.second ?? null,
    arenaSize: sanitizeArenaSize(tournament.arenaSize),
    eliminatedBefore: eliminated.length,
    eliminated,
    stillIn: (tournament.participants ?? []).filter(name => !eliminated.includes(name))
  };
}


// True when a tournament exists on disk that can be picked up mid-bracket. The
// menu uses this to label its entry point "RESUME" only when resuming is what
// will actually happen.
export function hasResumableTournament() {
  return Boolean(loadActiveTournament());
}

const knownClass = name => typeof name === "string" && Boolean(FIGHTER_CLASSES[name]);

function sanitizeMatch(raw, roundKey, index) {
  if (!raw || typeof raw !== "object") return null;
  const first = knownClass(raw.first) ? raw.first : null;
  const second = knownClass(raw.second) ? raw.second : null;
  if (!first || !second) return null;
  // A resolved match is identified by its recorded winner, not by a `status`
  // field. Older/partial saves omitted `status`, and treating those as pending
  // would replay matches that were already decided - and could even hand the
  // same class two matches in one round. The winner decides the status.
  const winner = typeof raw.winner === "string" && (raw.winner === first || raw.winner === second) ? raw.winner : null;
  const status = winner ? "resolved" : (raw.status === "error" ? "error" : "pending");
  const loser = winner ? (winner === first ? second : first) : null;
  return {
    id: typeof raw.id === "string" ? raw.id : `${roundKey}-${index + 1}`,
    round: roundKey,
    order: index,
    first,
    second,
    bye: false,
    winner,
    loser,
    durationSeconds: Number.isFinite(raw.durationSeconds) ? Math.max(0, raw.durationSeconds) : null,
    status,
    error: null
  };
}

// Restores an in-progress tournament. Anything malformed is dropped rather than
// trusted, so a stale or hand-edited save cannot corrupt a new bracket. A
// tournament with an invalid shape is discarded (returns null) and the UI starts
// a fresh one instead of showing a broken bracket.
export function loadActiveTournament() {
  if (!storageAvailable()) return null;
  try {
    const raw = JSON.parse(window.localStorage.getItem(TOURNAMENT_SAVE_KEY) || "null");
    if (!raw || typeof raw !== "object") return null;
    const participants = Array.isArray(raw.participants)
      ? raw.participants.filter(name => typeof name === "string" && FIGHTER_CLASSES[name])
      : [];
    if (participants.length !== TOURNAMENT_SIZE && participants.length !== LEGACY_TOURNAMENT_SIZE) return null;
    const format = formatForSize(participants.length);
    const rounds = {};
    for (const roundKey of ROUND_ORDER) {
      const stored = raw.rounds?.[roundKey]?.matches;
      rounds[roundKey] = {
        key: roundKey,
        label: format.roundDefinitions.find(round => round.key === roundKey)?.label ?? roundKey,
        matches: (Array.isArray(stored) ? stored : []).map((match, index) => sanitizeMatch(match, roundKey, index)).filter(Boolean)
      };
    }

    // Every round must have exactly the number of matches the format defines.
    // A round that was never created is fine (it has not been reached yet), but a
    // round that exists with the wrong size - or a match missing a fighter - is a
    // corrupt save, and half of a bracket is worse than starting over.
    const all = ROUND_ORDER.flatMap(key => rounds[key].matches);
    if (all.length === 0) return null;
    const shapeBroken = ROUND_ORDER.some(key => {
      const expected = format.roundDefinitions.find(item => item.key === key)?.matches ?? 0;
      const actual = rounds[key].matches.length;
      return actual !== 0 && actual !== expected;
    });
    if (shapeBroken) return null;

    // Only classes that still exist can be resumed. A save written by a longer
    // roster would otherwise put a class the engine no longer knows into a match.
    // Normalise a bye that was written as a bare string to the same object shape
    // the live bracket uses, so every consumer can read `bye.name` safely.
    const byes = Array.isArray(raw.byes)
      ? raw.byes.map(bye => (typeof bye === "string" ? { name: bye, seed: 0 } : { name: bye?.name, seed: sanitizeNumber(bye?.seed) }))
        .filter(bye => knownClass(bye.name))
      : [];
    if (byes.length !== format.byeCount) return null;

    const tournament = {
      id: typeof raw.id === "string" ? raw.id : `tournament-${Date.now()}`,
      createdAt: sanitizeNumber(raw.createdAt, Date.now()),
      arenaSize: sanitizeArenaSize(raw.arenaSize),
      byes,
      rounds,
      participants,
      eliminated: Array.isArray(raw.eliminated) ? raw.eliminated.filter(name => typeof name === "string") : [],
      currentRound: ROUND_ORDER.includes(raw.currentRound) ? raw.currentRound : "preliminary",
      currentMatchId: typeof raw.currentMatchId === "string" ? raw.currentMatchId : null,
      status: raw.status === "complete" ? "complete" : "active",
      champion: typeof raw.champion === "string" ? raw.champion : null,
      runnerUp: typeof raw.runnerUp === "string" ? raw.runnerUp : null,
      completedAt: Number.isFinite(raw.completedAt) ? raw.completedAt : null,
      matchResults: Array.isArray(raw.matchResults) ? raw.matchResults : [],
      placementTiebreaks: Array.isArray(raw.placementTiebreaks)
        ? raw.placementTiebreaks.map((match, index) => {
          const restored = sanitizeMatch(match, "placement", index);
          if (!restored) return null;
          return {
            ...restored,
            eliminationRound: match.eliminationRound,
            tieDecision: match.tieDecision,
            combatants: Array.isArray(match.combatants) ? match.combatants : []
          };
        }).filter(Boolean)
        : [],
      // Always rebuilt from the matches themselves so a save written without the
      // field still resumes with every decided match marked as resolved.
      resolvedMatchIds: [
        ...all.filter(match => match.status === "resolved").map(match => match.id),
        ...(Array.isArray(raw.placementTiebreaks) ? raw.placementTiebreaks : [])
          .filter(match => match?.status === "resolved").map(match => match.id)
      ],
      error: null
    };

    // A complete tournament restored from a save is returned as-is; the UI shows
    // the champion screen for it rather than replaying the bracket.
    if (tournament.status === "complete") return tournament;

    // Older active saves may already have a final but no third-place match.
    if (!tournament.rounds.thirdplace.matches.length) {
      const entrants = entrantsForRound(tournament, "thirdplace");
      if (entrants) createRoundMatches(tournament, "thirdplace", entrants);
    }
    const pending = nextPendingMatch(tournament);
    if (!pending) {
      // Every recorded match is resolved but the final was never closed out (the
      // game was closed mid-celebration). Promote it so the save is usable.
      const final = tournament.rounds.final.matches[0];
      if (final?.winner) {
        tournament.champion = final.winner;
        tournament.runnerUp = final.loser;
        schedulePlacementTiebreak(tournament);
        return tournament;
      }
      return null;
    }
    tournament.currentMatchId = pending.id;
    tournament.currentRound = pending.round;
    return tournament;
  } catch {
    return null;
  }
}

// --- Validation --------------------------------------------------------------

// Structural checks used both by the automated tests and by the UI before a
// tournament is handed to the spectator screen. Every failure is reported as a
// readable string so the screen can show what is wrong instead of failing
// silently.
export function validateTournament(tournament, { requireComplete = false } = {}) {
  const problems = [];
  if (!tournament || typeof tournament !== "object") return ["Tournament data is missing."];
  const format = tournamentFormat(tournament);
  const definitions = format.roundDefinitions;

  const matches = allMatches(tournament);
  if (matches.length === 0) problems.push("The bracket has no matches.");

  const ids = new Set();
  matches.forEach(match => {
    if (ids.has(match.id)) problems.push(`Duplicate match id "${match.id}".`);
    ids.add(match.id);
    if (!match.first || !match.second) problems.push(`Match "${match.id}" is missing a fighter.`);
    if (match.first === match.second) problems.push(`Match "${match.id}" pairs a fighter with itself.`);
    if (match.status === "resolved" && (!match.winner || !match.loser)) problems.push(`Match "${match.id}" is resolved without a winner and loser.`);
  });

  for (const roundKey of ROUND_ORDER) {
    const definition = definitions.find(item => item.key === roundKey);
    const round = tournament.rounds[roundKey];
    if (!round) {
      problems.push(`Round "${roundKey}" is missing.`);
      continue;
    }
    if (round.matches.length > definition.matches) {
      problems.push(`Round "${roundKey}" has ${round.matches.length} matches, expected ${definition.matches}.`);
    }
  }

  if (tournament.byes.length !== format.byeCount) {
    problems.push(`The bracket has ${tournament.byes.length} byes, expected ${format.byeCount}.`);
  }

  // Every class must appear exactly once in the bracket's first slots: either in
  // a preliminary match or in the bye list.
  const entrants = [
    ...tournament.rounds.preliminary.matches.flatMap(match => [match.first, match.second]),
    ...tournament.byes.map(bye => bye.name)
  ].filter(Boolean);
  const uniqueEntrants = new Set(entrants);
  if (entrants.length !== format.size || uniqueEntrants.size !== format.size) {
    problems.push(`The bracket has ${uniqueEntrants.size} unique entrants, expected ${format.size}.`);
  }

  if (requireComplete) {
    if (tournament.status !== "complete") problems.push("The tournament is not complete.");
    if (!tournament.champion) problems.push("The tournament has no champion.");
    const totalMatches = tournamentTotalMatches(tournament);
    if (resolvedMatches(tournament).length !== totalMatches) {
      problems.push(`The tournament resolved ${resolvedMatches(tournament).length} matches, expected ${totalMatches}.`);
    }
    // No class may win a match after it has been knocked out. Walk the bracket in
    // order (preliminary -> final) and remember who has already lost: a winner that
    // is already in that set means the bracket advanced a dead fighter. Note that
    // `eliminated` itself is a running log of every loss so far, so membership in
    // it is NOT an error - only winning after losing is.
    const knockedOut = new Set();
    for (const match of matches) {
      if (match.status !== "resolved") continue;
      if (match.round !== "thirdplace" && knockedOut.has(match.winner)) {
        problems.push(`Eliminated class "${match.winner}" won match "${match.id}".`);
      }
      if (match.winner) knockedOut.add(match.loser);
    }
    const champions = new Set(matches.filter(match => match.round === "final" && match.winner).map(match => match.winner));
    if (champions.size > 1) problems.push("More than one champion was declared.");
    const ranking = tournamentRankings(tournament);
    if (ranking.standings.length !== tournament.participants.length
      || new Set(ranking.standings.map(row => row.name)).size !== tournament.participants.length) {
      problems.push("The tournament does not have one placement for every participant.");
    }
    if (ranking.ties.length) problems.push("The tournament has unresolved placement ties.");
  }

  return problems;
}

// How many matches of each round still have to be played. Used by the UI header.
export function tournamentProgress(tournament) {
  const matches = allMatches(tournament);
  const resolved = matches.filter(match => match.status === "resolved").length;
  const total = tournamentTotalMatches(tournament);
  return { resolved, total, remaining: total - resolved };
}

export const TOURNAMENT_INTERNALS = {
  MATCH_DT,
  MATCH_SIM_SECONDS,
  SUDDEN_DEATH_FROM,
  buildCombatants,
  shuffle,
  liveFighter
};

