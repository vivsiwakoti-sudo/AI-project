import { useEffect, useMemo, useState } from "react";
import { FIGHTER_CLASSES } from "../engine/fighterDefinitions";
import { audioManager } from "../engine/audio/AudioManager";
import { ARENA_SIZE_OPTIONS, DEFAULT_ARENA_SIZE, MAX_FIGHTERS, MIN_FIGHTERS } from "../engine/config";
import { loadHistory, clearHistory, loadBattleCount } from "../engine/battleHistory";
import { clearPredictions, loadPredictions, tallyPredictions, PREDICTION_KINDS } from "../engine/predictions";
import { bestExactPlacement, clearTournamentStats, hasResumableTournament, loadTournamentHistory, loadTournamentStats } from "../engine/tournament";
import { TEAM_MODES, TEAM_MODE_IDS, planTeams } from "../engine/teamModes";
import TeamModal from "./TeamModal";
import TournamentHistoryPanel from "./TournamentHistoryPanel";
import PlayerListPanel from "./PlayerListPanel";
import { favoriteLastReplay, listFavoriteReplays, loadLastReplayMeta, removeFavoriteReplay, MAX_FAVORITE_REPLAYS } from "../engine/replayStore";
import ReplayPlayer from "./ReplayPlayer";
import NeonBackdrop from "./NeonBackdrop";
import TutorialPanel from "./TutorialPanel";
import ClassCard from "./MenuComponents/ClassCard";
import { clipForFighter } from "../engine/lastBattle";

const RECORDS_KEY = "arena-battles-records";

// Roster sort categories. Names default to A-Z; every stat defaults to highest first.
const SORT_OPTIONS = [
  { key: "name", label: "A-Z" },
  { key: "wins", label: "TOTAL WINS" },
  { key: "winRate", label: "WIN %" },
  { key: "ratio", label: "W/L RATIO" },
  { key: "appearances", label: "APPEARANCES" },
];

// Fighters that show under every roster category filter, not just their attack type's.
const MATCHES_EVERY_CATEGORY = new Set(["Mimic"]);

// Persistent win/loss records for every class (the +1 shown on the end screen).
function loadRecords() {
  if (typeof window === "undefined") return {};
  try {
    const stored = JSON.parse(window.localStorage.getItem(RECORDS_KEY) || "{}");
    return stored && typeof stored === "object" ? stored : {};
  } catch {
    return {};
  }
}

// Wipes every class's stored wins/losses.
function clearRecords() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(RECORDS_KEY);
  } catch {
    /* storage disabled - nothing to clear */
  }
}

// 1 -> "1st", 2 -> "2nd", ... Used by the battle-history log to rank the
// participants of each saved fight.
const PREDICTION_STATUS_LABEL = { pending: "PENDING", resolved: "SETTLED", void: "VOID" };

const TEAM_MODE_TITLES = {
  ffa: "Everyone fights for themselves",
  "2v2": "Fight in teams of 2",
  "3v3": "Fight in teams of 3",
  custom: "Pick each fighter's team"
};

function ordinal(n) {
  const value = Math.floor(Number(n));
  if (!Number.isFinite(value)) return "—";
  const mod100 = value % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${value}th`;
  switch (value % 10) {
    case 1: return `${value}st`;
    case 2: return `${value}nd`;
    case 3: return `${value}rd`;
    default: return `${value}th`;
  }
}

// Derives a class's display and sort stats from its stored record.
function statsFromRecords(records, name) {
  const record = records[name] || {};
  const wins = record.wins || 0;
  const losses = record.losses || 0;
  const appearances = wins + losses;
  return {
    wins,
    losses,
    // Career eliminations, accumulated by the end screen after each battle.
    kills: record.kills || 0,
    streak: record.streak || 0,
    appearances,
    orientation: wins / Math.max(1, losses),
    winRate: appearances ? wins / appearances : 0
  };
}

export default function Menu({ onStart, onStartTournament, intro = false, shortcutsEnabled = true }) {
  const [selected, setSelected] = useState([]);
  // Captured on mount: the zoom-in plays once when the roster opens from the title.
  const [playIntro] = useState(intro);
  const [info, setInfo] = useState(null);
  const [filter, setFilter] = useState("ALL");
  const [sortKey, setSortKey] = useState("name");
  const [sortReversed, setSortReversed] = useState(false);
  const [records, setRecords] = useState(loadRecords);
  const [confirmReset, setConfirmReset] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState(loadHistory);
  const [battleCount, setBattleCount] = useState(loadBattleCount);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [showPredictions, setShowPredictions] = useState(false);
  const [predictions, setPredictions] = useState(loadPredictions);
  const [confirmClearPredictions, setConfirmClearPredictions] = useState(false);
  const predictionTally = useMemo(() => tallyPredictions(predictions), [predictions]);
  const [showReplay, setShowReplay] = useState(false);
  const [replayMeta, setReplayMeta] = useState(null);
  const [favorites, setFavorites] = useState([]);
  const [showFavorites, setShowFavorites] = useState(false);
  const [showTutorial, setShowTutorial] = useState(false);
  const [activeFavoriteId, setActiveFavoriteId] = useState(null);
  const [favoriteNotice, setFavoriteNotice] = useState("");
  const [arenaSize, setArenaSize] = useState(DEFAULT_ARENA_SIZE);
  // Battle format chosen in the dock beside START: free-for-all or a team preset.
  // It is picked BEFORE the fight (the format modal no longer interrupts the
  // start flow), and is turned back into a team plan when the battle is started.
  const [teamMode, setTeamMode] = useState("ffa");
  const [showCustomTeams, setShowCustomTeams] = useState(false);
  // Read once on mount: the menu only needs to know whether a partial bracket is
  // waiting, and nothing on this screen can create or finish one.
  const [canResumeTournament, setCanResumeTournament] = useState(hasResumableTournament);
  // Read once on mount: the menu is remounted after every tournament, so it is fresh.
  const [tournamentStats, setTournamentStats] = useState(loadTournamentStats);
  const [tournamentHistory, setTournamentHistory] = useState(loadTournamentHistory);
  const [showTournamentHistory, setShowTournamentHistory] = useState(false);
  const [showPlayers, setShowPlayers] = useState(false);
  // The reigning champion is the winner of the last completed tournament.
  const champion = tournamentStats.lastChampion;

  useEffect(() => {
    audioManager.playMenuMusic();
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadLastReplayMeta().then(meta => {
      if (!cancelled) setReplayMeta(meta);
    });
    listFavoriteReplays().then(list => {
      if (!cancelled) setFavorites(list);
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!showReplay && !showFavorites) return;
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      setShowReplay(false);
      setShowFavorites(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showReplay, showFavorites]);

  // Right-click opens the detail panel; Escape or any other click closes it.
  useEffect(() => {
    if (!info) return;
    // Clicks inside the panel belong to its own buttons, so they must not close it.
    const close = (event) => { if (!event.target.closest?.(".fighter-info-panel")) setInfo(null); };
    const onKey = (event) => { if (event.key === "Escape") setInfo(null); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", close);
    };
  }, [info]);

  // The history panel closes on Escape as well, so it behaves like the fighter
  // detail modal next to it rather than trapping the player in the overlay.
  useEffect(() => {
    if (!showHistory) return;
    const onKey = (event) => { if (event.key === "Escape") setShowHistory(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showHistory]);

  useEffect(() => {
    if (!showTournamentHistory) return;
    const onKey = (event) => { if (event.key === "Escape") setShowTournamentHistory(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showTournamentHistory]);

  useEffect(() => {
    if (!showPredictions) return;
    const onKey = (event) => { if (event.key === "Escape") setShowPredictions(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showPredictions]);

  // Any count from 2 to 4 is a legal battle, so the roster is ready as soon as
  // the minimum is met. The arena derives everything else (spawn seats, HUD
  // columns, placements) from however many fighters it is handed.
  const canStart = selected.length >= MIN_FIGHTERS && selected.length <= MAX_FIGHTERS;

  const toggleSelect = (name) => {
    audioManager.playUiClick();
    if (selected.includes(name)) {
      setSelected(selected.filter((n) => n !== name));
    } else if (selected.length < MAX_FIGHTERS) {
      setSelected([...selected, name]);
    } else {
      // Keep the roster at the cap: drop the oldest pick and append the new one,
      // so clicking a fifth class swaps rather than silently doing nothing.
      setSelected([...selected.slice(1), name]);
    }
  };

  const handleRightClick = (e, name) => {
    e.preventDefault();
    e.stopPropagation();
    setInfo(name);
  };

  // Wiping progress is destructive, so it takes two clicks: the first arms the
  // confirmation, the second commits.
  const handleResetProgress = () => {
    audioManager.playUiClick();
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    clearRecords();
    clearTournamentStats();
    setRecords({});
    setTournamentStats(loadTournamentStats());
    setTournamentHistory(loadTournamentHistory());
    setConfirmReset(false);
  };

  // The history panel is read-only apart from the destructive "clear" action,
  // which (like the progress reset) takes two clicks to commit.
  const handleOpenHistory = () => {
    audioManager.playUiClick();
    setHistory(loadHistory());
    setBattleCount(loadBattleCount());
    setConfirmClearHistory(false);
    setShowHistory(true);
  };

  const handleOpenTournamentHistory = () => {
    audioManager.playUiClick();
    setTournamentHistory(loadTournamentHistory());
    setShowTournamentHistory(true);
  };

  const handleClearHistory = () => {
    audioManager.playUiClick();
    if (!confirmClearHistory) {
      setConfirmClearHistory(true);
      return;
    }
    setHistory(clearHistory());
    setBattleCount(loadBattleCount());
    setConfirmClearHistory(false);
  };

  const handleOpenPredictions = () => {
    audioManager.playUiClick();
    setPredictions(loadPredictions());
    setConfirmClearPredictions(false);
    setShowPredictions(true);
  };

  const handleClearPredictions = () => {
    audioManager.playUiClick();
    if (!confirmClearPredictions) {
      setConfirmClearPredictions(true);
      return;
    }
    clearPredictions();
    setPredictions(loadPredictions());
    setConfirmClearPredictions(false);
  };

  const handleOpenReplay = () => {
    audioManager.playUiClick();
    setFavoriteNotice("");
    setShowReplay(true);
  };

  // The star on the last replay: saves a copy of the clip to the favorites, or
  // removes that copy when it is already saved.
  const lastReplayFavorite = favorites.find(f => f.sourceSavedAt === replayMeta?.savedAt);

  const handleToggleFavorite = async () => {
    audioManager.playUiClick();
    setFavoriteNotice("");
    if (lastReplayFavorite) {
      await removeFavoriteReplay(lastReplayFavorite.id);
    } else {
      const { error } = await favoriteLastReplay();
      if (error === "full") setFavoriteNotice(`Favorites are full (${MAX_FAVORITE_REPLAYS}). Remove a clip first.`);
      else if (error) setFavoriteNotice("Could not save this replay.");
    }
    setFavorites(await listFavoriteReplays());
  };

  const handleOpenFavorites = () => {
    audioManager.playUiClick();
    setActiveFavoriteId(null);
    setShowFavorites(true);
  };

  const handleRemoveFavorite = async (id) => {
    audioManager.playUiClick();
    await removeFavoriteReplay(id);
    if (activeFavoriteId === id) setActiveFavoriteId(null);
    setFavorites(await listFavoriteReplays());
  };

  const handleClearSelection = () => {
    if (selected.length === 0) return;
    audioManager.playUiClick();
    setSelected([]);
  };

  const handleRandomSelection = () => {
    audioManager.playUiClick();
    const names = Object.keys(FIGHTER_CLASSES);
    const count = MIN_FIGHTERS + Math.floor(Math.random() * (MAX_FIGHTERS - MIN_FIGHTERS + 1));
    for (let i = 0; i < count; i++) {
      const swapIndex = i + Math.floor(Math.random() * (names.length - i));
      [names[i], names[swapIndex]] = [names[swapIndex], names[i]];
    }
    setSelected(names.slice(0, count));
  };

  const statFor = (name) => {
    const placement = bestExactPlacement(name, tournamentHistory, tournamentStats.classes[name]?.bestPlacement);
    return {
      ...statsFromRecords(records, name),
      bestFinish: placement == null ? "N/A" : ordinal(placement)
    };
  };

  // TRANSLATED to a team plan from the CURRENT selection: a format picked at 4
  // fighters stays 2v2 when the roster drops to 3 (2 + 1), so the choice is a
  // format, not a fixed set of sides. An invalid plan cannot happen for presets,
  // but if it ever does the battle starts as free-for-all rather than not at all.
  const launchBattle = (plan) => {
    onStart(selected.map((n) => ({ ...FIGHTER_CLASSES[n], ...statFor(n) })), arenaSize, plan);
  };

  // TRANSLATED to a team plan from the CURRENT selection: a format picked at 4
  // fighters stays 2v2 when the roster drops to 3 (2 + 1), so the choice is a
  // format, not a fixed set of sides. An invalid plan cannot happen for presets,
  // but if it ever does the battle starts as free-for-all rather than not at all.
  // Custom teams need a per-fighter assignment, so they open the battle-format
  // popup instead of starting straight away.
  const handleStartBattle = () => {
    audioManager.playUiClick();
    if (teamMode === "custom") {
      setShowCustomTeams(true);
      return;
    }
    const plan = planTeams(teamMode, selected.length);
    launchBattle(plan.error ? null : plan);
  };

  // R, D and Enter only act while the roster itself is in front. App switches them
  // off behind the title, settings and modals; the overlays below switch them off
  // while open. Enter is consumed so a focused button does not also fire its click.
  const overlayOpen = showHistory || showTournamentHistory || showPredictions || showReplay || showFavorites || showTutorial || showCustomTeams || Boolean(info);
  const shortcutsActive = shortcutsEnabled && !overlayOpen;
  useEffect(() => {
    if (!shortcutsActive) return;
    const onKey = (event) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target?.closest?.("input, select, textarea, [contenteditable='true']")) return;
      if (event.key === "r" || event.key === "R") {
        event.preventDefault();
        handleRandomSelection();
      } else if (event.key === "d" || event.key === "D") {
        event.preventDefault();
        handleClearSelection();
      } else if (event.key === "Enter" && canStart) {
        event.preventDefault();
        handleStartBattle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const filterOptions = ["ALL", "MELEE", "PROJECTILE", "BEAM", "AOE", "BODY", "TRAIL"];
  // Every attackType used in fighterDefinitions.js maps to one filter bucket.
  const getFilterCategory = (attackType) => {
    const categoryMap = {
      Melee: "MELEE",
      Sword: "MELEE",
      Hook: "MELEE",
      Projectile: "PROJECTILE",
      Bullet: "PROJECTILE",
      Spear: "PROJECTILE",
      "Rope-dart": "PROJECTILE",
      Potion: "PROJECTILE",
      Beam: "BEAM",
      Area: "AOE",
      Bombs: "AOE",
      Body: "BODY",
      Trail: "TRAIL"
    };
    return categoryMap[attackType] || attackType.toUpperCase();
  };

  const sortAscending = sortKey === "name" ? !sortReversed : sortReversed;

  const visibleFighters = useMemo(() => {
    const metricFor = (name) => {
      const stats = statsFromRecords(records, name);
      if (sortKey === "wins") return stats.wins;
      if (sortKey === "winRate") return stats.winRate;
      if (sortKey === "ratio") return stats.orientation;
      return stats.appearances;
    };
    return Object.entries(FIGHTER_CLASSES)
      .filter(([name, fighter]) => filter === "ALL" || MATCHES_EVERY_CATEGORY.has(name) || getFilterCategory(fighter.attackType) === filter)
      .sort(([nameA], [nameB]) => {
        const byName = nameA.localeCompare(nameB);
        const comparison = sortKey === "name" ? byName : (metricFor(nameA) - metricFor(nameB)) || byName;
        return sortAscending ? comparison : -comparison;
      });
  }, [filter, sortKey, sortAscending, records]);

  const infoFighter = info ? FIGHTER_CLASSES[info] : null;
  const infoStats = info ? statFor(info) : null;

  return (
    <>
    <NeonBackdrop />
    <main className={`roster-screen${playIntro ? " roster-intro" : ""}`}>
      <div className="roster-heading">
        <div className="roster-eyebrow">ROSTER <span>•</span> {Object.keys(FIGHTER_CLASSES).length} FIGHTERS</div>
        <h1 className="menu-header">PICK YOUR FIGHTERS</h1>
        <div className="roster-filters">
          {filterOptions.map(option => <button key={option} data-filter={option} className={filter === option ? "filter-active" : ""} onClick={() => setFilter(option)}>{option}</button>)}
          <select className="sort-select" value={sortKey} onChange={(e) => setSortKey(e.target.value)} title="Sort fighters by">
            {SORT_OPTIONS.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
          </select>
          <button className="sort-button" onClick={() => setSortReversed(value => !value)} title="Reverse sort order">{sortAscending ? "↑ ASC" : "↓ DESC"}</button>
          <button className="random-selection-button" onClick={handleRandomSelection} title={`Select ${MIN_FIGHTERS} to ${MAX_FIGHTERS} random fighters (R)`}>RANDOM</button>
          <button className="tutorial-menu-button" onClick={() => { audioManager.playUiClick(); setShowTutorial(true); }} title="Learn the main game mechanics">TUTORIAL</button>
          <button
            className="battle-history-button"
            onClick={handleOpenHistory}
            title="View the log of past battles"
          >
            BATTLE HISTORY{battleCount > 0 ? ` (${battleCount})` : ""}
          </button>
          <button
            className="tournament-history-button"
            onClick={handleOpenTournamentHistory}
            title="Review past tournaments: brackets, results and standings"
          >
            TOURNAMENT HISTORY{tournamentHistory.length > 0 ? ` (${tournamentHistory.length})` : ""}
          </button>
          <button
            className="players-button"
            onClick={() => { audioManager.playUiClick(); setShowPlayers(true); }}
            title="See every saved player and how many times they have played"
          >
            PLAYERS
          </button>
          <button
            className="prediction-button"
            onClick={handleOpenPredictions}
            title="View your winner predictions and how often they were right"
          >
            PREDICTIONS{predictionTally.overall.total > 0 ? ` (${predictionTally.overall.correct}/${predictionTally.overall.total})` : ""}
          </button>
          <button
            className="replay-menu-button"
            onClick={handleOpenReplay}
            disabled={!replayMeta}
            title={replayMeta ? "Watch the last 25 seconds of your most recent battle" : "Finish a battle to save a replay"}
          >
            LAST REPLAY
          </button>
          <button
            className="replay-menu-button favorites-menu-button"
            onClick={handleOpenFavorites}
            title="Watch the replay clips you have favorited"
          >
            ★ FAVORITES{favorites.length > 0 ? ` (${favorites.length})` : ""}
          </button>
          <button
            className={`reset-progress-button ${confirmReset ? "reset-progress-confirm" : ""}`}
            onClick={handleResetProgress}
            onBlur={() => setConfirmReset(false)}
            title="Wipe every class's stored wins and losses"
          >
            {confirmReset ? "CONFIRM RESET" : "RESET PROGRESS"}
          </button>
          {/* Primary entry to the autonomous 26-class bracket. It sits with the
              roster actions because it starts a mode, not a single battle. */}
          <button
            className="tournament-mode-button"
            onClick={() => { audioManager.playUiClick(); setCanResumeTournament(false); onStartTournament?.(); }}
            title={canResumeTournament
              ? "Continue the tournament you left unfinished"
              : "Watch all fighter classes fight a single-elimination tournament"}
          >
            🏆 {canResumeTournament ? "RESUME TOURNAMENT" : "TOURNAMENT MODE"}
          </button>
        </div>
      </div>
      <div className="fighter-grid">
        {visibleFighters.map(([name, fighter]) => {
          const stats = statFor(name);
          return (
            <ClassCard
              key={name}
              fighter={fighter}
              stats={stats}
              lastClip={clipForFighter(name, replayMeta, history, tournamentHistory)}
              isSelected={selected.includes(name)}
              isChampion={name === champion}
              onClick={() => toggleSelect(name)}
              onContextMenu={(e) => handleRightClick(e, name)}
            />
          );
        })}
      </div>

      {infoFighter && (
        <div className="fighter-info-overlay" role="dialog" aria-label={`${infoFighter.name} details`}>
          <div
            className={`fighter-info-panel ${infoFighter.name === champion ? "fighter-info-panel-champion" : ""}`}
            style={{ "--class-accent": infoFighter.color }}
          >
            <header>
              <div>
                <div className="roster-eyebrow">
                  {infoFighter.attackType}
                  {infoFighter.name === champion && <span className="champion-badge champion-badge-inline">👑 CURRENT CHAMPION</span>}
                </div>
                <h2>{infoFighter.name}</h2>
              </div>
              <button className="fighter-info-close" onClick={() => setInfo(null)} aria-label="Close fighter details">×</button>
            </header>
            <p className="fighter-info-body">{infoFighter.description2 || infoFighter.description}</p>
            <div className="fighter-info-grid">
              <span>HP <b>{infoFighter.health}</b></span>
              <span>DMG <b>{infoFighter.damageLabel ?? infoFighter.damage}</b></span>
              <span>SPD <b>{infoFighter.speed} px/f</b></span>
              <span>SIZE <b>{infoFighter.bodySize}</b></span>
              <span>CD <b>{infoFighter.cooldown ? `${infoFighter.cooldown}s` : "N/A"}</b></span>
            </div>
            <div className="fighter-info-record">
              <div><span>WINS</span><b>{infoStats.wins}</b></div>
              <div><span>LOSSES</span><b>{infoStats.losses}</b></div>
              <div><span>KILLS</span><b>{infoStats.kills}</b></div>
              <div><span>APPEARANCES</span><b>{infoStats.appearances}</b></div>
              <div><span>WIN %</span><b>{infoStats.appearances ? `${(infoStats.winRate * 100).toFixed(1)}%` : "--"}</b></div>
            </div>
            {infoFighter.keywords?.length > 0 && (
              <div className="fighter-info-tags">
                {infoFighter.keywords.map(word => <span key={word}>{word.toUpperCase()}</span>)}
              </div>
            )}
            <button className="fighter-info-select" onClick={() => { toggleSelect(infoFighter.name); setInfo(null); }}>
              {selected.includes(infoFighter.name) ? "REMOVE FROM SELECTION" : "SELECT FIGHTER"}
            </button>
          </div>
        </div>
      )}

      {showTutorial && <TutorialPanel onClose={() => setShowTutorial(false)} />}
      {showCustomTeams && (
        <TeamModal
          fighters={selected.map((n) => FIGHTER_CLASSES[n])}
          startInCustom
          onConfirm={(plan) => { setShowCustomTeams(false); launchBattle(plan); }}
          onCancel={() => setShowCustomTeams(false)}
        />
      )}

      {showTournamentHistory && (
        <TournamentHistoryPanel entries={tournamentHistory} onClose={() => setShowTournamentHistory(false)} />
      )}

      {showPlayers && <PlayerListPanel onClose={() => setShowPlayers(false)} />}

      {showHistory && (
        <div className="fighter-info-overlay" role="dialog" aria-label="Battle history">
          <div className="battle-history-panel">
            <header>
              <div>
                <div className="roster-eyebrow">SAVED LOCALLY</div>
                <h2>BATTLE HISTORY</h2>
              </div>
              <button className="fighter-info-close" onClick={() => setShowHistory(false)} aria-label="Close battle history">×</button>
            </header>

            {history.length === 0 ? (
              <p className="battle-history-empty">No battles have been fought yet. Finish a battle and it will be saved here.</p>
            ) : (
              <ol className="battle-history-list">
                {history.map((entry, i) => (
                  <li key={`${entry.timestamp ?? "entry"}-${i}`} className={`battle-history-row ${entry.aborted ? "battle-history-aborted" : ""}`}>
                    <div className="battle-history-row-head">
                      <span className="battle-history-outcome">
                        {entry.aborted ? "NO CONTEST" : entry.drawn ? "DRAW" : entry.winner ? `${entry.winner} WIN` : "NO RESULT"}
                      </span>
                      <span className="battle-history-meta">
                        {entry.timestamp ? new Date(entry.timestamp).toLocaleString() : "Unknown time"}
                        {entry.durationSeconds > 0 ? ` • ${entry.durationSeconds}s` : ""}
                      </span>
                    </div>
                    <div className="battle-history-fighters">
                      {entry.participants
                        .slice()
                        .sort((a, b) => (a.placement ?? 99) - (b.placement ?? 99))
                        .map((p, j) => (
                          <span key={`${p.name}-${j}`} className="battle-history-fighter" style={{ "--fighter-color": p.color }}>
                            <b>{p.placement ? ordinal(p.placement) : "—"}</b> {p.name}
                            {p.kills > 0 ? <i>☠{p.kills}</i> : null}
                          </span>
                        ))}
                    </div>
                  </li>
                ))}
              </ol>
            )}

            <button
              className={`battle-history-clear ${confirmClearHistory ? "battle-history-clear-confirm" : ""}`}
              onClick={handleClearHistory}
              onBlur={() => setConfirmClearHistory(false)}
              disabled={history.length === 0}
            >
              {confirmClearHistory ? "CONFIRM CLEAR" : "CLEAR HISTORY"}
            </button>
          </div>
        </div>
      )}

      {showReplay && (
        <div className="fighter-info-overlay" role="dialog" aria-label="Last replay">
          <div className="battle-history-panel">
            <header>
              <div>
                <div className="roster-eyebrow">
                  {replayMeta?.savedAt ? new Date(replayMeta.savedAt).toLocaleString() : "SAVED LOCALLY"}
                  {replayMeta?.seconds > 0 ? ` • LAST ${replayMeta.seconds}s` : ""}
                </div>
                <h2>LAST REPLAY</h2>
              </div>
              <button className="fighter-info-close" onClick={() => setShowReplay(false)} aria-label="Close replay">×</button>
            </header>
            {replayMeta?.fighters?.length > 0 && (
              <div className="battle-history-fighters">
                {replayMeta.fighters.map((p, i) => (
                  <span key={`${p.name}-${i}`} className="battle-history-fighter" style={{ "--fighter-color": p.color }}>
                    {p.name}{!replayMeta.aborted && p.name === replayMeta.winner ? " 👑" : ""}
                  </span>
                ))}
              </div>
            )}
            <button
              className={`favorite-toggle ${lastReplayFavorite ? "favorite-toggle-on" : ""}`}
              onClick={handleToggleFavorite}
              aria-pressed={Boolean(lastReplayFavorite)}
            >
              {lastReplayFavorite ? "★ FAVORITED" : "☆ FAVORITE THIS CLIP"}
            </button>
            {favoriteNotice && <p className="battle-history-empty">{favoriteNotice}</p>}
            <ReplayPlayer />
          </div>
        </div>
      )}

      {showFavorites && (
        <div className="fighter-info-overlay" role="dialog" aria-label="Favorite replays">
          <div className="battle-history-panel">
            <header>
              <div>
                <div className="roster-eyebrow">SAVED LOCALLY • {favorites.length}/{MAX_FAVORITE_REPLAYS}</div>
                <h2>FAVORITE REPLAYS</h2>
              </div>
              <button className="fighter-info-close" onClick={() => setShowFavorites(false)} aria-label="Close favorite replays">×</button>
            </header>

            {activeFavoriteId && <ReplayPlayer key={activeFavoriteId} favoriteId={activeFavoriteId} />}

            {favorites.length === 0 ? (
              <p className="battle-history-empty">No favorites yet. Open LAST REPLAY and tap FAVORITE THIS CLIP to keep a clip here.</p>
            ) : (
              <ol className="battle-history-list">
                {favorites.map(clip => (
                  <li key={clip.id} className={`battle-history-row ${clip.aborted ? "battle-history-aborted" : ""}`}>
                    <div className="battle-history-row-head">
                      <span className="battle-history-outcome">
                        {clip.aborted ? "NO CONTEST" : clip.drawn ? "DRAW" : clip.winner ? `${clip.winner} WIN` : "NO RESULT"}
                      </span>
                      <span className="battle-history-meta">
                        {clip.savedAt ? new Date(clip.savedAt).toLocaleString() : "Unknown time"}
                        {clip.seconds > 0 ? ` • ${clip.seconds}s` : ""}
                      </span>
                    </div>
                    <div className="battle-history-fighters">
                      {(clip.fighters || []).map((p, j) => (
                        <span key={`${p.name}-${j}`} className="battle-history-fighter" style={{ "--fighter-color": p.color }}>
                          {p.name}{!clip.aborted && p.name === clip.winner ? " 👑" : ""}
                        </span>
                      ))}
                    </div>
                    <div className="favorite-actions">
                      <button className="favorite-action" onClick={() => { audioManager.playUiClick(); setActiveFavoriteId(clip.id); }}>
                        {activeFavoriteId === clip.id ? "WATCHING" : "WATCH"}
                      </button>
                      <button className="favorite-action favorite-action-remove" onClick={() => handleRemoveFavorite(clip.id)}>
                        REMOVE
                      </button>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      )}

      {showPredictions && (
        <div className="fighter-info-overlay" role="dialog" aria-label="Predictions">
          <div className="battle-history-panel">
            <header>
              <div>
                <div className="roster-eyebrow">SAVED LOCALLY</div>
                <h2>PREDICTIONS</h2>
              </div>
              <button className="fighter-info-close" onClick={() => setShowPredictions(false)} aria-label="Close predictions">×</button>
            </header>

            <div className="prediction-tally">
              <span className="prediction-tally-overall">RIGHT {predictionTally.overall.correct} / {predictionTally.overall.total}</span>
              {predictionTally.guessers.map(slot => (
                <span key={slot.guesser} className="prediction-tally-guesser">{slot.guesser} {slot.correct} / {slot.total}</span>
              ))}
            </div>

            {predictions.length === 0 ? (
              <p className="battle-history-empty">No predictions yet. Pick a winner before a battle or tournament and it will be kept here.</p>
            ) : (
              <ol className="battle-history-list">
                {predictions.map(entry => (
                  <li key={entry.id} className={`battle-history-row prediction-row prediction-${entry.status}`}>
                    <div className="battle-history-row-head">
                      <span className="battle-history-outcome">
                        {entry.kind === PREDICTION_KINDS.tournament ? "TOURNAMENT" : "BATTLE"} • {PREDICTION_STATUS_LABEL[entry.status]}
                      </span>
                      <span className="battle-history-meta">
                        {entry.createdAt ? new Date(entry.createdAt).toLocaleString() : "Unknown time"}
                        {entry.winner ? ` • WINNER: ${entry.winner}` : ""}
                      </span>
                    </div>
                    <div className="prediction-guesses">
                      {entry.guesses.map(guess => (
                        <span
                          key={guess.guesser}
                          className={`prediction-guess ${guess.correct === true ? "prediction-guess-right" : guess.correct === false ? "prediction-guess-wrong" : ""}`}
                        >
                          <b>{guess.guesser}</b> {guess.pick} <i>{guess.correct === true ? "✓" : guess.correct === false ? "✗" : "—"}</i>
                        </span>
                      ))}
                    </div>
                  </li>
                ))}
              </ol>
            )}

            <button
              className={`battle-history-clear ${confirmClearPredictions ? "battle-history-clear-confirm" : ""}`}
              onClick={handleClearPredictions}
              onBlur={() => setConfirmClearPredictions(false)}
              disabled={predictions.length === 0}
            >
              {confirmClearPredictions ? "CONFIRM CLEAR" : "CLEAR PREDICTIONS"}
            </button>
          </div>
        </div>
      )}

      <footer className="selection-dock"><div className="selection-slots">{Array.from({ length: MAX_FIGHTERS }, (_, i) => (<span key={i} className={selected[i] ? "slot-filled" : ""}>{selected[i] || `— FIGHTER ${i + 1} —`}</span>))}<small>{canStart ? `${selected.length} FIGHTERS — READY` : `SELECT ${MIN_FIGHTERS} TO ${MAX_FIGHTERS} FIGHTERS`}</small></div><div className="dock-battle"><div className="team-mode-picker"><span>TEAMS</span><select value={teamMode} aria-label="Battle format" title={TEAM_MODE_TITLES[teamMode]} onChange={(e) => { audioManager.playUiClick(); setTeamMode(e.target.value); }}>{TEAM_MODE_IDS.map(id => (<option key={id} value={id} title={TEAM_MODE_TITLES[id]}>{TEAM_MODES[id].label}</option>))}</select></div><div className="map-size-picker"><span>MAP</span><select value={arenaSize} aria-label="Map size" title="Arena size" onChange={(e) => { audioManager.playUiClick(); setArenaSize(Number(e.target.value)); }}>{ARENA_SIZE_OPTIONS.map((size) => (<option key={size} value={size}>{size}x{size}</option>))}</select></div><button disabled={!canStart} className="start-battle-button" onClick={handleStartBattle} title="Start the battle (Enter)">START BATTLE</button></div></footer>    </main>
    </>
  );
}
