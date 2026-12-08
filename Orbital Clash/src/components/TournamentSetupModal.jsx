import { useState } from "react";
import { audioManager } from "../engine/audio/AudioManager";
import { FIGHTER_CLASSES } from "../engine/fighterDefinitions";
import { completeTeamPairs, teamNameFor, tournamentRoster } from "../engine/tournament";

// Runs before a new tournament: 1v1 or 2v2. A 2v2 then needs its teams, either
// random or built by hand. Cancelling at any step starts nothing. onChoose receives
// { mode, pairs }, where pairs is null for 1v1 and the full list of teams for 2v2.
export default function TournamentSetupModal({ onChoose, onCancel }) {
  const [step, setStep] = useState("format");

  const choose = choice => {
    audioManager.playUiClick();
    onChoose(choice);
  };

  return (
    <div className="fighter-info-overlay prediction-overlay" role="dialog" aria-label="Tournament setup">
      <div className={`prediction-modal${step === "build" ? " team-builder-modal" : ""}`}>
        <header>
          <div>
            <div className="roster-eyebrow">TOURNAMENT MODE</div>
            <h2>{step === "format" ? "CHOOSE A FORMAT" : step === "teams" ? "2V2 TEAMS" : "BUILD YOUR TEAMS"}</h2>
          </div>
          <button className="fighter-info-close" onClick={onCancel} aria-label="Cancel tournament setup">×</button>
        </header>

        {step === "format" && (
          <div className="setup-choice-row">
            <button type="button" className="setup-choice-button" onClick={() => choose({ mode: "1v1", pairs: null })}>
              <strong>1V1</strong>
              <span>All 32 classes fight one at a time in a single-elimination bracket.</span>
            </button>
            <button type="button" className="setup-choice-button" onClick={() => setStep("teams")}>
              <strong>2V2</strong>
              <span>16 two-class teams fight as a side. Each member is credited in the stats.</span>
            </button>
          </div>
        )}

        {step === "teams" && (
          <div className="setup-choice-row">
            <button type="button" className="setup-choice-button" onClick={() => choose({ mode: "2v2", pairs: completeTeamPairs() })}>
              <strong>RANDOM TEAMS</strong>
              <span>The classes are shuffled into 16 teams.</span>
            </button>
            <button type="button" className="setup-choice-button" onClick={() => setStep("build")}>
              <strong>BUILD TEAMS</strong>
              <span>Pick each team's two classes yourself.</span>
            </button>
          </div>
        )}

        {step === "build" && (
          <TeamBuilder onConfirm={pairs => choose({ mode: "2v2", pairs: completeTeamPairs(pairs) })} />
        )}

        <div className="prediction-footer">
          {step !== "format" && (
            <button type="button" className="prediction-skip-button" onClick={() => setStep(step === "build" ? "teams" : "format")}>BACK</button>
          )}
          <button type="button" className="prediction-cancel-button" onClick={onCancel}>CANCEL</button>
        </div>
      </div>
    </div>
  );
}

// Click one class, then a second to pair them. Clicking a paired class splits that
// team again. Classes still unpaired when the teams are confirmed are paired at random.
function TeamBuilder({ onConfirm }) {
  const [pairs, setPairs] = useState([]);
  const [pending, setPending] = useState(null);

  const pairOf = new Map();
  for (const pair of pairs) {
    pairOf.set(pair[0], pair);
    pairOf.set(pair[1], pair);
  }
  const unpaired = tournamentRoster().length - pairs.length * 2;

  const pick = name => {
    audioManager.playUiClick();
    const existing = pairOf.get(name);
    if (existing) {
      setPairs(pairs.filter(pair => pair !== existing));
      setPending(null);
      return;
    }
    if (pending === null) {
      setPending(name);
      return;
    }
    if (pending === name) {
      setPending(null);
      return;
    }
    setPairs([...pairs, [pending, name]]);
    setPending(null);
  };

  return (
    <>
      <p className="prediction-progress">
        {pending ? `Pick a partner for ${pending}.` : "Pick a class to start a team."} {pairs.length} of 16 teams made
        {unpaired > 0 && ` · ${unpaired} classes will be paired at random`}
      </p>
      <div className="prediction-pick-grid team-pick-grid">
        {tournamentRoster().map(name => {
          const pair = pairOf.get(name);
          const color = FIGHTER_CLASSES[name]?.color || "#8fa6bd";
          const classes = ["prediction-pick-button", "team-pick-button", pair ? "team-pick-paired" : "", pending === name ? "team-pick-pending" : ""];
          return (
            <button
              key={name}
              type="button"
              className={classes.filter(Boolean).join(" ")}
              style={{ "--fighter-color": color }}
              onClick={() => pick(name)}
              title={pair ? `Team ${teamNameFor(...pair)} (click to split)` : "Click to pick"}
            >
              {name}
              {pair && <span className="team-pick-caption">{pair[0] === name ? pair[1] : pair[0]}</span>}
            </button>
          );
        })}
      </div>
      <div className="setup-choice-row team-builder-actions">
        <button type="button" className="setup-choice-button" onClick={() => { setPairs([]); setPending(null); }}>
          <strong>CLEAR</strong>
          <span>Start the teams again.</span>
        </button>
        <button type="button" className="setup-choice-button" onClick={() => onConfirm(pairs)}>
          <strong>CONFIRM TEAMS</strong>
          <span>{unpaired > 0 ? `${unpaired} unpaired classes are paired at random.` : "Every class is on a team."}</span>
        </button>
      </div>
    </>
  );
}
