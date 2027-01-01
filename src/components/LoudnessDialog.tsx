// « Analyser le volume… » (KAN-35): the preview of what is measured (each
// album whole), what already has its ReplayGain, what is left; then the
// progress, which can go on in the background, and the report. The values
// go into the tags; the sound of the files is never touched.
import { useEffect, useMemo, useState } from "react";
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
import { useStanding } from "../lib/notices";
import type { LoudnessRun, LoudnessTarget } from "../lib/useLoudness";
import { useTracks } from "../lib/useTracks";
import { Dialog, DialogActions } from "./Dialog";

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
  /** Every track, to find the whole album of each track chosen: the window's (KAN-86). */
  const { tracks: all, error: notListed } = useTracks();
  const [redo, setRedo] = useState(false);
  const [preview, setPreview] = useState<LoudnessPreview | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const error = failure ?? notListed;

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
        setFailure(errorText(e));
      },
    );
  }, [groups, redo, run]);

  return (
    // Closed while it runs, the analysis goes on behind.
    <Dialog
      title={`Analyser le volume : ${target.title}`}
      className="loudness-dialog"
      step={run?.kind ?? "setup"}
      onClose={onClose}
    >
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
          <DialogActions
            cancel={{ text: "Arrêter", onClick: onCancel }}
            action={{ text: "Continuer en arrière-plan", onClick: onClose }}
          />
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
          <DialogActions action={{ text: "Fermer", onClick: onClose }} />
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
              data-first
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
          <DialogActions
            cancel={{ text: "Annuler", onClick: onClose }}
            action={{
              text: "Analyser",
              disabled: !preview || !groups || preview.files === 0,
              onClick: () => {
                if (groups) onStart({ groups, redo }, named);
              },
            }}
          />
        </>
      )}
    </Dialog>
  );
}

/** Where an analysis stands while its window is closed, then its report. */
export function LoudnessNotice({
  run,
  onShow,
  onClose,
}: {
  run: LoudnessRun;
  onShow: () => void;
  onClose: () => void;
}) {
  const running = run.kind === "running";
  const text =
    run.kind === "running"
      ? `Analyse du volume : ${run.progress ? progressText(run.progress) : "préparation…"}`
      : run.kind === "done"
        ? run.report.cancelled
          ? "Analyse du volume arrêtée."
          : "Analyse du volume terminée."
        : "L'analyse du volume a échoué.";
  useStanding("loudness", {
    text,
    action: { label: running ? "Afficher…" : "Voir le bilan…", run: onShow },
    onClose: running ? undefined : onClose,
  });
  return null;
}
