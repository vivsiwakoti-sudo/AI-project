import { useState } from "react";
import { audioManager } from "../engine/audio/AudioManager";
import { MAX_NAME_LENGTH, savePlayerName } from "../engine/playerProfile";

// Shown in place of the title screen until the player has a saved name.
export default function NameEntryModal({ onSaved }) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = async event => {
    event.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      const player = await savePlayerName(name);
      audioManager.playUiClick();
      onSaved(player);
    } catch (err) {
      console.error("Could not save player name", err);
      setError("Couldn't save your name. Check your connection and try again.");
      setSaving(false);
    }
  };

  return (
    <div className="fighter-info-overlay prediction-overlay" role="dialog" aria-label="Enter your name">
      <form className="prediction-modal" onSubmit={submit}>
        <header>
          <div>
            <div className="roster-eyebrow">WELCOME</div>
            <h2>ENTER YOUR NAME</h2>
          </div>
        </header>
        <input
          className="player-name-input"
          type="text"
          value={name}
          maxLength={MAX_NAME_LENGTH}
          autoFocus
          placeholder="Your name"
          aria-label="Your name"
          disabled={saving}
          onChange={event => setName(event.target.value)}
        />
        {error && <p className="player-name-error" role="alert">{error}</p>}
        <div className="prediction-footer">
          <button type="submit" className="player-name-submit" disabled={!name.trim() || saving}>
            {saving ? "SAVING..." : "CONTINUE"}
          </button>
        </div>
      </form>
    </div>
  );
}
