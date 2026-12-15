import { useEffect, useState } from "react";
import { getStoredPlayer, loadPlayers } from "../engine/playerProfile";

function formatDate(value) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toLocaleString() : "Unknown";
}

// Read-only list of every saved player with their play count, most recently active first.
export default function PlayerListPanel({ onClose }) {
  const [players, setPlayers] = useState(null);
  const [error, setError] = useState(null);
  const currentId = getStoredPlayer()?.id;

  useEffect(() => {
    let cancelled = false;
    loadPlayers()
      .then(rows => { if (!cancelled) setPlayers(rows); })
      .catch(err => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="fighter-info-overlay" role="dialog" aria-label="Players">
      <div className="battle-history-panel">
        <header>
          <div>
            <div className="roster-eyebrow">SAVED ONLINE</div>
            <h2>PLAYERS</h2>
          </div>
          <button className="fighter-info-close" onClick={onClose} aria-label="Close players">×</button>
        </header>

        {error ? (
          <p className="battle-history-empty">Could not load players: {error}</p>
        ) : players === null ? (
          <p className="battle-history-empty">Loading players…</p>
        ) : players.length === 0 ? (
          <p className="battle-history-empty">No players yet. Enter a name to be the first.</p>
        ) : (
          <ol className="battle-history-list">
            {players.map(player => (
              <li key={player.id} className="battle-history-row">
                <div className="battle-history-row-head">
                  <span className="tournament-history-row-champion">
                    {player.name}{player.id === currentId ? " (you)" : ""}
                  </span>
                  <span className="battle-history-outcome">
                    {player.plays} {player.plays === 1 ? "PLAY" : "PLAYS"}
                  </span>
                </div>
                <span className="battle-history-meta">Last active {formatDate(player.last_active_at)}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
