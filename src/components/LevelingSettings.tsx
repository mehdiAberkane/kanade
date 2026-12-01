import { useEffect, useRef, useState } from "react";
import { decibels, LEVELING_MODES, MAX_ADJUST_DB, useAudio, type Leveling } from "../lib/audio";

/** A slider moved sends its value once it stops this long. */
const SEND_AFTER_MS = 150;

/**
 * Settings › Lecture › Volume égalisé (KAN-63): how the built-in player
 * evens out the loudness of the tracks by their ReplayGain tags (KAN-35).
 * A change is heard at once, on the track playing too.
 */
export function LevelingSettings() {
  const { state, control, error } = useAudio();
  // What the user just chose, shown until the player says it back.
  const [draft, setDraft] = useState<Leveling | null>(null);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; leveling: Leveling } | null>(null);
  const said = state?.leveling;
  const leveling = draft && !same(draft, said) ? draft : said;

  // Leaving the page: what was not sent yet is sent.
  useEffect(
    () => () => {
      if (pending.current) {
        clearTimeout(pending.current.timer);
        control({ action: "leveling", leveling: pending.current.leveling });
      }
    },
    [control],
  );

  function change(next: Partial<Leveling>) {
    if (!leveling) return;
    const chosen = { ...leveling, ...next };
    setDraft(chosen);
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = {
      leveling: chosen,
      timer: setTimeout(() => {
        pending.current = null;
        control({ action: "leveling", leveling: chosen });
      }, SEND_AFTER_MS),
    };
  }

  const off = leveling?.mode === "off";
  return (
    <div className="settings-section">
      <h2>Volume égalisé</h2>
      <p className="hint">
        Le lecteur intégré corrige le volume de chaque morceau d'après ses tags ReplayGain, pour que
        les morceaux sonnent aussi fort les uns que les autres. Le son des fichiers ne change pas. «
        Analyser le volume… », dans le menu d'un morceau ou d'un album, écrit ces tags.
      </p>
      <div className="leveling-modes" role="radiogroup" aria-label="Volume égalisé">
        {LEVELING_MODES.map((choice) => (
          <label key={choice.mode} className="leveling-mode">
            <input
              type="radio"
              name="leveling"
              checked={leveling?.mode === choice.mode}
              disabled={!leveling}
              onChange={() => {
                change({ mode: choice.mode });
              }}
            />
            <span>{choice.label}</span>
            <span className="hint">{choice.hint}</span>
          </label>
        ))}
      </div>
      <label className="settings-row">
        Préamplification
        <input
          type="range"
          min={-MAX_ADJUST_DB}
          max={MAX_ADJUST_DB}
          step={0.5}
          value={leveling?.preampDb ?? 0}
          disabled={!leveling || off}
          onChange={(event) => {
            change({ preampDb: Number(event.target.value) });
          }}
        />
        <span>{decibels(leveling?.preampDb ?? 0)}</span>
      </label>
      <p className="hint">
        Ajoutée au gain de chaque morceau analysé. Un morceau n'est jamais monté au-delà de son pic
        enregistré : pas de saturation.
      </p>
      <label className="settings-row">
        Morceaux sans ReplayGain
        <input
          type="range"
          min={-MAX_ADJUST_DB}
          max={MAX_ADJUST_DB}
          step={0.5}
          value={leveling?.fallbackDb ?? 0}
          disabled={!leveling || off}
          onChange={(event) => {
            change({ fallbackDb: Number(event.target.value) });
          }}
        />
        <span>{decibels(leveling?.fallbackDb ?? 0)}</span>
      </label>
      <p className="hint">
        Leur gain tant qu'ils ne sont pas analysés : un peu en dessous de 0 dB, ils ne sonnent pas
        plus fort que les autres.
      </p>
      {error && (
        <p className="status status-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function same(a: Leveling, b: Leveling | undefined): boolean {
  return (
    b !== undefined &&
    a.mode === b.mode &&
    a.preampDb === b.preampDb &&
    a.fallbackDb === b.fallbackDb
  );
}
