// « Convertir les paroles… » (KAN-64): the lyrics of many tracks taken from
// their tags into a `.lrc` beside each, or from the `.lrc` into the tags.
// The preview says what is written and what stays; nothing is ever written
// over, and the lyrics converted stay where they were too.
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { errorText, formatNumber } from "../lib/libraries";
import {
  leftLines,
  LYRICS_PROGRESS,
  previewText,
  reportText,
  withoutText,
  type LyricsAside,
  type LyricsPlace,
  type LyricsPreview,
  type LyricsProgress,
  type LyricsReport,
} from "../lib/lyricsEdit";
import type { ConvertTarget } from "../lib/useLyricsConvert";

const FOCUSABLE =
  ".lyrics-dialog input:not(:disabled), .lyrics-dialog summary, .lyrics-dialog button:not(:disabled)";

const WAYS: { to: LyricsPlace; label: string }[] = [
  { to: "lrc", label: "Des tags vers un fichier .lrc à côté de chaque morceau" },
  { to: "tags", label: "Du fichier .lrc vers les tags de chaque morceau" },
];

interface Props {
  what: ConvertTarget;
  /** Undoes the change of tags just made; its report has its own window. */
  onUndo: (change: number) => void;
  onClose: () => void;
}

type Step =
  | { kind: "setup" }
  | { kind: "running"; progress: LyricsProgress | null }
  | { kind: "done"; report: LyricsReport };

export function LyricsConvertDialog({ what, onUndo, onClose }: Props) {
  const dialog = useRef<HTMLDivElement>(null);
  const [to, setTo] = useState<LyricsPlace>("lrc");
  const [preview, setPreview] = useState<LyricsPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: "setup" });
  const running = step.kind === "running";
  // The tracks it opened on: the page reads its list again meanwhile.
  const [ids] = useState(() => what.tracks.map((t) => t.id));

  useEffect(() => {
    let live = true;
    setPreview(null);
    invoke<LyricsPreview>("lyrics_convert_preview", { ids, to }).then(
      (answer) => {
        if (live) setPreview(answer);
      },
      (e: unknown) => {
        if (live) setError(errorText(e));
      },
    );
    return () => {
      live = false;
    };
  }, [ids, to]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLElement>("input")?.focus();
    return () => {
      before?.focus();
    };
  }, []);
  // Escape closes it, except while files are written. Tab stays inside.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (!running) onClose();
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
  }, [running, onClose]);

  async function convert() {
    setError(null);
    setStep({ kind: "running", progress: null });
    const unlisten = await listen<LyricsProgress>(LYRICS_PROGRESS, (event) => {
      setStep({ kind: "running", progress: event.payload });
    });
    try {
      const report = await invoke<LyricsReport>("lyrics_convert", { ids, to });
      setStep({ kind: "done", report });
    } catch (e) {
      setError(errorText(e));
      setStep({ kind: "setup" });
    } finally {
      unlisten();
    }
  }

  const change = step.kind === "done" ? step.report.change : null;
  const more = preview ? preview.files - preview.names.length : 0;

  return (
    <div className="dialog-backdrop">
      <div
        ref={dialog}
        className="dialog lyrics-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lyrics-dialog-title"
      >
        <h2 id="lyrics-dialog-title">Convertir les paroles : {what.title}</h2>
        {error && (
          <p className="status status-error" role="alert">
            {error}
          </p>
        )}
        {step.kind === "done" ? (
          <>
            <p role="status">{reportText(to, step.report)}</p>
            <Left to={to} aside={step.report} />
            <div className="dialog-actions">
              <button type="button" className="btn btn-primary" onClick={onClose}>
                Fermer
              </button>
              {change !== null && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    onUndo(change);
                  }}
                >
                  Annuler cette modification
                </button>
              )}
            </div>
          </>
        ) : running ? (
          <>
            <p role="status">
              {step.progress
                ? `${formatNumber(step.progress.done)} sur ${formatNumber(step.progress.total)} fichiers…`
                : "Préparation…"}
            </p>
            <progress
              max={step.progress?.total ?? 1}
              value={step.progress?.done ?? 0}
              aria-label="Avancement de la conversion"
            />
            <div className="dialog-actions">
              <button
                type="button"
                className="btn"
                onClick={() => void invoke("lyrics_convert_cancel")}
              >
                Arrêter
              </button>
            </div>
          </>
        ) : (
          <>
            <fieldset className="lyrics-places">
              <legend>Copier les paroles</legend>
              {WAYS.map((way) => (
                <label key={way.to}>
                  <input
                    type="radio"
                    name="lyrics-way"
                    checked={to === way.to}
                    onChange={() => {
                      setError(null);
                      setTo(way.to);
                    }}
                  />{" "}
                  {way.label}
                </label>
              ))}
            </fieldset>
            <p className="hint">
              Rien n'est écrasé : un morceau qui a déjà des paroles à l'arrivée est laissé tel quel.
              Celles de départ restent aussi à leur place.
            </p>
            {!preview && !error && <p className="hint">Préparation de l'aperçu…</p>}
            {preview && (
              <>
                <p>{previewText(to, preview)}</p>
                {preview.names.length > 0 && (
                  <details>
                    <summary>{to === "lrc" ? "Fichiers à créer" : "Fichiers à modifier"}</summary>
                    <ul className="lyrics-names">
                      {/* Two folders may hold files of the same name. */}
                      {preview.names.map((name, i) => (
                        <li key={i}>{name}</li>
                      ))}
                      {more > 0 && <li>… et {formatNumber(more)} de plus</li>}
                    </ul>
                  </details>
                )}
                <Left to={to} aside={preview} />
              </>
            )}
            <div className="dialog-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={!preview || preview.files === 0}
                onClick={() => void convert()}
              >
                Convertir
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

/** What stays as it is: the tracks without lyrics, and those left with why. */
function Left({ to, aside }: { to: LyricsPlace; aside: LyricsAside }) {
  const without = withoutText(to, aside);
  const lines = leftLines(aside);
  return (
    <>
      {without && <p className="hint">{without}</p>}
      {lines.length > 0 && (
        <>
          <p>Laissés tels quels :</p>
          <ul className="lyrics-left" aria-label="Morceaux laissés">
            {lines.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
