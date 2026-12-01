// « Analyser le volume… » (KAN-35): the preview of what is measured (each
// album whole), what already has its ReplayGain, what is left; then the
// progress, which can go on in the background, and the report. The values
// go into the tags; the sound of the files is never touched.
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { errorText, formatNumber } from "../lib/libraries";
import {
  leftLine,
  loudnessGroups,
  previewLines,
  progressText,
  reportLines,
  type LoudnessPreview,
  type LoudnessRequest,
} from "../lib/loudness";
import { fromRow, type Track, type TrackRow } from "../lib/tracks";
import type { LoudnessRun, LoudnessTarget } from "../lib/useLoudness";

const FOCUSABLE = ".loudness-dialog input:not(:disabled), .loudness-dialog button:not(:disabled)";

/** The files left the preview names; past them, only their count. */
const SHOWN = 100;

interface Props {
  target: LoudnessTarget;
  run: LoudnessRun | null;
  /** The titles of the tracks of the running analysis, for its report. */
  titles: Map<number, string>;
  onStart: (request: LoudnessRequest, titles: Map<number, string>) => void;
  onCancel: () => void;
  onClose: () => void;
}

export function LoudnessDialog({ target, run, titles, onStart, onCancel, onClose }: Props) {
  const dialog = useRef<HTMLDivElement>(null);
  /** Every track, to find the whole album of each track chosen. */
  const [all, setAll] = useState<Track[] | null>(null);
  const [redo, setRedo] = useState(false);
  const [preview, setPreview] = useState<LoudnessPreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (run) return;
    invoke<TrackRow[]>("tracks_list").then(
      (rows) => {
        setAll(rows.map(fromRow));
      },
      (e: unknown) => {
        setError(errorText(e));
      },
    );
  }, [run]);

  const groups = useMemo(() => (all ? loudnessGroups(target.tracks, all) : null), [all, target]);
  const named = useMemo(
    () => new Map((all ?? target.tracks).map((t) => [t.id, t.title])),
    [all, target],
  );

  // The preview, again when « Réanalyser » changes.
  useEffect(() => {
    if (!groups || run) return;
    setPreview(null);
    invoke<LoudnessPreview>("loudness_preview", { request: { groups, redo } }).then(
      setPreview,
      (e: unknown) => {
        setError(errorText(e));
      },
    );
  }, [groups, redo, run]);

  // Escape closes it; while it runs, the analysis goes on behind. Tab stays inside.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLElement>("button")?.focus();
    return () => {
      before?.focus();
    };
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const items = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)];
      event.preventDefault();
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = event.shiftKey ? -1 : 1;
      items[at === -1 ? 0 : (at + next + items.length) % items.length].focus();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  return (
    <div className="dialog-backdrop">
      <div
        ref={dialog}
        className="dialog loudness-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="loudness-title"
      >
        <h2 id="loudness-title">Analyser le volume : {target.title}</h2>
        {error && (
          <p className="status status-error" role="alert">
            {error}
          </p>
        )}
        {run?.kind === "running" ? (
          <>
            <p role="status">
              {run.progress ? progressText(run.progress) : "Préparation de l'analyse…"}
            </p>
            <progress
              max={run.progress?.total ?? 1}
              value={run.progress?.done ?? 0}
              aria-label="Avancement de l'analyse"
            />
            <p className="hint">
              L'analyse continue si tu fermes cette fenêtre : elle se suit en bas de la fenêtre.
              Pendant ce temps, les tags, le rangement et l'envoi attendent.
            </p>
            <div className="dialog-actions">
              <button type="button" className="btn btn-primary" onClick={onClose}>
                Continuer en arrière-plan
              </button>
              <button type="button" className="btn" onClick={onCancel}>
                Arrêter
              </button>
            </div>
          </>
        ) : run ? (
          <>
            {run.kind === "failed" ? (
              <p className="status status-error" role="alert">
                {run.error}
              </p>
            ) : (
              <ul className="loudness-report" aria-label="Bilan de l'analyse">
                {reportLines(run.report, titles).map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            )}
            <div className="dialog-actions">
              <button type="button" className="btn btn-primary" onClick={onClose}>
                Fermer
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="hint">
              Kanade écoute chaque morceau, mesure son volume perçu (norme EBU R 128) et écrit dans
              ses tags la correction ReplayGain qui le ramène à −18 LUFS. Le son des fichiers ne
              change pas. Chaque album est mesuré en entier, pour que son propre gain soit juste.
            </p>
            <label className="settings-row">
              <input
                type="checkbox"
                checked={redo}
                onChange={(event) => {
                  setRedo(event.target.checked);
                }}
              />
              Réanalyser aussi ceux qui ont déjà leur ReplayGain
            </label>
            {!preview && !error && <p className="hint">Préparation de l'aperçu…</p>}
            {preview && (
              <>
                {previewLines(preview).map((line) => (
                  <p key={line}>{line}</p>
                ))}
                {preview.left.length > 0 && (
                  <ul className="send-left" aria-label="Fichiers laissés">
                    {preview.left.slice(0, SHOWN).map((left) => (
                      <li key={left.id}>{leftLine(left, named)}</li>
                    ))}
                    {preview.left.length + preview.moreLeft > SHOWN && (
                      <li>
                        … et {formatNumber(preview.left.length + preview.moreLeft - SHOWN)} autres
                      </li>
                    )}
                  </ul>
                )}
              </>
            )}
            <div className="dialog-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={!preview || !groups || preview.files === 0}
                onClick={() => {
                  if (groups) onStart({ groups, redo }, named);
                }}
              >
                Analyser
              </button>
              <button type="button" className="btn" onClick={onClose}>
                Annuler
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Where a running analysis stands, while its window is closed. */
export function LoudnessNotice({ run, onShow }: { run: LoudnessRun; onShow: () => void }) {
  const text =
    run.kind === "running"
      ? `Analyse du volume : ${run.progress ? progressText(run.progress) : "préparation…"}`
      : run.kind === "done"
        ? run.report.cancelled
          ? "Analyse du volume arrêtée."
          : "Analyse du volume terminée."
        : "L'analyse du volume a échoué.";
  return (
    <p className="loudness-notice" role="status">
      {text}{" "}
      <button type="button" className="btn" onClick={onShow}>
        {run.kind === "running" ? "Afficher" : "Voir le bilan"}
      </button>
    </p>
  );
}
