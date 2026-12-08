import { useMemo, useState } from "react";
import { audioManager } from "../engine/audio/AudioManager";
import { allMatches, colorForEntrant, matchDetails, roundLabelFor, tournamentFromHistory } from "../engine/tournament";
import TournamentBracket from "./TournamentBracket";
import MatchDetails from "./MatchDetails";

function formatNumber(value) {
  return Number(value.toFixed(3)).toLocaleString(undefined, { maximumFractionDigits: 3 });
}

function formatDate(time) {
  return Number.isFinite(time) ? new Date(time).toLocaleString() : "Unknown date";
}

function formatSeconds(value) {
  return Number.isFinite(value) ? `${Math.round(value)}s` : "—";
}

function arenaLabel(arenaSize) {
  return arenaSize ? `${arenaSize} × ${arenaSize}` : "Arena not recorded";
}

function TournamentDetail({ entry, onInspectMatch, inspectedMatchId, onCloseInspected }) {
  const tournament = useMemo(() => tournamentFromHistory(entry), [entry]);
  const matches = useMemo(() => allMatches(tournament), [tournament]);
  const inspected = useMemo(
    () => (inspectedMatchId ? matchDetails(tournament, inspectedMatchId) : null),
    [tournament, inspectedMatchId]
  );
  const thirdPlace = entry.standings[2]?.name;
  const finalMatch = matches.find(match => match.round === "final");
  const hasStandings = entry.standings.length > 0;

  return (
    <div className="tournament-history-detail">
      <div className="tournament-history-facts">
        <div><span>CHAMPION</span><b style={{ color: colorForEntrant(tournament, entry.champion) }}>{entry.champion}</b></div>
        <div><span>RUNNER-UP</span><b style={{ color: colorForEntrant(tournament, entry.runnerUp) }}>{entry.runnerUp ?? "—"}</b></div>
        <div><span>THIRD PLACE</span><b style={{ color: colorForEntrant(tournament, thirdPlace) }}>{thirdPlace ?? "—"}</b></div>
        <div><span>FINAL</span><b>{formatSeconds(finalMatch?.durationSeconds)}</b></div>
        <div><span>CLASSES</span><b>{tournament.participants.length}</b></div>
        <div><span>MATCHES</span><b>{matches.length}</b></div>
        <div><span>ARENA</span><b>{arenaLabel(entry.arenaSize)}</b></div>
      </div>

      <section className="champion-leaderboard">
        <h2>TOURNAMENT LEADERBOARD</h2>
        {hasStandings ? (
          <div className="champion-leaderboard-scroll">
            <table>
              <thead>
                <tr><th scope="col">PLACE</th><th scope="col">CLASS</th><th scope="col">DAMAGE DEALT</th><th scope="col">SURVIVED</th><th scope="col">DAMAGE TAKEN</th></tr>
              </thead>
              <tbody>
                {entry.standings.map(row => (
                  <tr key={row.name}>
                    <td>{row.placement}</td>
                    <th scope="row" style={{ color: colorForEntrant(tournament, row.name) }}>{row.name}{row.approximate ? " *" : ""}</th>
                    <td>{formatNumber(row.damageDealt)}</td>
                    <td>{formatNumber(row.survivalTime)}s</td>
                    <td>{formatNumber(row.damageTaken)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>No standings were saved for this tournament.</p>
        )}
      </section>

      <section className="champion-path">
        <h2>CHAMPION&apos;S PATH</h2>
        <ol className="champion-path-list">
          {entry.path.map((step, i) => (
            <li key={`${step.id}-${i}`} className={`champion-path-step ${step.won === false ? "champion-path-loss" : ""}`}>
              <span className="champion-path-round">{step.roundLabel ?? roundLabelFor(tournament, step.round)}</span>
              <span className="champion-path-detail">
                {step.won === false ? `Lost to ${step.opponent}` : `Beat ${step.opponent}`}
              </span>
              {Number.isFinite(step.durationSeconds) ? <span className="champion-path-time">{formatSeconds(step.durationSeconds)}</span> : null}
            </li>
          ))}
        </ol>
      </section>

      <section className="champion-bracket-section">
        <h2>FULL BRACKET · {matches.length} MATCHES</h2>
        <p className="champion-bracket-hint">Right-click any match for its details</p>
        <TournamentBracket
          tournament={tournament}
          currentMatchId={null}
          onSelectFighter={() => { }}
          onInspectMatch={matchId => { audioManager.playUiClick(); onInspectMatch(matchId); }}
        />
      </section>

      {tournament.placementTiebreaks.length > 0 && (
        <section className="tournament-history-tiebreaks">
          <h2>PLACEMENT TIEBREAKERS</h2>
          <ul className="champion-h2h-list">
            {tournament.placementTiebreaks.map(item => (
              <li key={item.id}>
                <span style={{ color: colorForEntrant(tournament, item.winner) }}>{item.winner}</span>
                <b>def. {item.loser} · {formatSeconds(item.durationSeconds)}</b>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="champion-matches">
        <h2>ALL MATCH RESULTS</h2>
        <div className="champion-matches-list">
          {matches.map(match => (
            <div key={match.id} className="champion-match-row">
              <span className="champion-match-round">{roundLabelFor(tournament, match.round)}</span>
              <span className="champion-match-id">{match.id}</span>
              <span className="champion-match-fight">
                <b style={{ color: colorForEntrant(tournament, match.winner) }}>{match.winner}</b>
                <em>def.</em>
                <span style={{ color: colorForEntrant(tournament, match.loser) }}>{match.loser}</span>
              </span>
              <span className="champion-match-time">{formatSeconds(match.durationSeconds)}</span>
            </div>
          ))}
        </div>
      </section>

      {inspected && <MatchDetails details={inspected} tournament={tournament} onClose={onCloseInspected} />}
    </div>
  );
}

// Read-only record of finished tournaments. The list shows each result; opening
// one rebuilds its bracket from the saved entry, so nothing here can change a run.
export default function TournamentHistoryPanel({ entries, onClose }) {
  const [selectedId, setSelectedId] = useState(null);
  const [inspectedMatchId, setInspectedMatchId] = useState(null);
  const entry = entries.find(item => item.id === selectedId) ?? null;

  const openEntry = id => {
    audioManager.playUiClick();
    setInspectedMatchId(null);
    setSelectedId(id);
  };
  const backToList = () => {
    audioManager.playUiClick();
    setInspectedMatchId(null);
    setSelectedId(null);
  };

  return (
    <div className="fighter-info-overlay" role="dialog" aria-label="Tournament history">
      <div className="battle-history-panel tournament-history-panel">
        <header>
          <div>
            <div className="roster-eyebrow">{entry ? formatDate(entry.completedAt ?? entry.createdAt) : "SAVED LOCALLY"}</div>
            <h2>TOURNAMENT HISTORY</h2>
          </div>
          <button className="fighter-info-close" onClick={onClose} aria-label="Close tournament history">×</button>
        </header>

        {entry ? (
          <>
            <button className="tournament-control tournament-history-back" onClick={backToList}>← ALL TOURNAMENTS</button>
            <TournamentDetail
              key={entry.id}
              entry={entry}
              inspectedMatchId={inspectedMatchId}
              onInspectMatch={setInspectedMatchId}
              onCloseInspected={() => setInspectedMatchId(null)}
            />
          </>
        ) : entries.length === 0 ? (
          <p className="battle-history-empty">No tournaments have been completed yet. Finish a tournament and its bracket and results will be saved here.</p>
        ) : (
          <ol className="battle-history-list tournament-history-list">
            {entries.map(item => (
              <li key={item.id}>
                <button className="tournament-history-row" onClick={() => openEntry(item.id)}>
                  <span className="tournament-history-row-champion" style={{ color: colorForEntrant(item, item.champion) }}>
                    🏆 {item.champion}
                  </span>
                  <span className="battle-history-meta">
                    {formatDate(item.completedAt ?? item.createdAt)}
                  </span>
                  <span className="tournament-history-row-detail">
                    Runner-up {item.runnerUp ?? "—"} · {arenaLabel(item.arenaSize)}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
