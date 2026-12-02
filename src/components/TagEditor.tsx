import { useEffect, useMemo, useRef, useState } from "react";
import { count, formatNumber } from "../lib/libraries";
import {
  fieldError,
  preview,
  previewText,
  ratingsReportTitle,
  refusalText,
  reportText,
  reportTitle,
  sharedValues,
  TAG_FIELDS,
  writable,
  type TagValues,
} from "../lib/tags";
import type { OnlineField } from "../lib/online";
import type { Track } from "../lib/tracks";
import type { RatingsTarget, TagRun } from "../lib/useTagEditor";
import { OnlineLookup } from "./OnlineLookup";

interface Props {
  /** The tracks chosen; empty for an undo. */
  tracks: Track[];
  /** Opened to write ratings (KAN-49) rather than to edit tags. */
  ratings: RatingsTarget | null;
  /** Opened to search these tracks' tags online (KAN-30). */
  online: Track[] | null;
  /** The change written, once it starts. */
  run: TagRun | null;
  /** Writes the fields touched into the tracks of `ids`. */
  onWrite: (ids: number[], values: TagValues) => void;
  /** Writes the ratings of the tracks of `ids`, or of every rated one (null). */
  onRate: (ids: number[] | null) => void;
  /** Writes `fields` of the edition `release` found online. */
  onWriteOnline: (release: string, fields: OnlineField[]) => void;
  onUndo: () => void;
  onCancel: () => void;
  onClose: () => void;
}

const FOCUSABLE = ".tag-editor input:not(:disabled), .tag-editor button:not(:disabled)";

/**
 * « Modifier les tags » (KAN-7): the fields of one track or of several (a
 * field they do not share says « valeurs multiples » and is left alone
 * unless typed in), what saving would change, then the progress of the
 * writing, and its report with a way to undo it. Opened on `ratings`, it
 * asks before writing Kanade's ratings into the files (KAN-49); on
 * `online`, it searches the album on MusicBrainz (KAN-30).
 */
export function TagEditor({
  tracks,
  ratings,
  online,
  run,
  onWrite,
  onRate,
  onWriteOnline,
  onUndo,
  onCancel,
  onClose,
}: Props) {
  const dialog = useRef<HTMLDivElement>(null);
  const running = run !== null && run.report === null && run.error === null;

  // Focus inside, then back where it was once closed.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    return () => {
      before?.focus();
    };
  }, []);
  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>("[data-first]")?.focus();
  }, [run?.report, run?.error, running]);

  // Escape closes it, except while writing. Tab stays inside.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!running) onClose();
        return;
      }
      if (event.key !== "Tab") return;
      // Always one button at least: « Fermer », « Arrêter » or « Annuler ».
      const items = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)];
      event.preventDefault();
      const at = items.indexOf(document.activeElement as HTMLElement);
      const step = event.shiftKey ? -1 : 1;
      items[at === -1 ? 0 : (at + step + items.length) % items.length].focus();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [running, onClose]);

  let body;
  if (run === null) {
    if (online !== null) {
      body = <OnlineLookup tracks={online} onWrite={onWriteOnline} onClose={onClose} />;
    } else if (ratings === null) {
      body = <Fields tracks={tracks} onWrite={onWrite} onClose={onClose} />;
    } else {
      body = <RatingsQuestion tracks={ratings.tracks} onRate={onRate} onClose={onClose} />;
    }
  } else if (run.error !== null) {
    let title = run.ratings ? "Notes non écrites" : "Tags non écrits";
    if (run.undo) title = "Annulation impossible";
    body = (
      <>
        <h2 id="tag-editor-title">{title}</h2>
        <p className="status status-error" role="alert">
          {run.error}
        </p>
        <div className="dialog-actions">
          <button type="button" className="btn btn-primary" data-first onClick={onClose}>
            Fermer
          </button>
        </div>
      </>
    );
  } else if (run.report === null) {
    const progress = run.progress;
    let title = run.ratings ? "Écriture des notes" : "Écriture des tags";
    if (run.undo) title = "Annulation de la dernière modification";
    body = (
      <>
        <h2 id="tag-editor-title">{title}</h2>
        <progress
          className="tag-progress"
          max={progress?.total ?? 1}
          value={progress?.done ?? 0}
          aria-label="Fichiers écrits"
        />
        <p className="hint" role="status">
          {progress
            ? `${formatNumber(progress.done)} sur ${count(progress.total, "fichier", "fichiers")}`
            : "Préparation…"}
        </p>
        <div className="dialog-actions">
          <button type="button" className="btn" data-first onClick={onCancel}>
            Arrêter
          </button>
        </div>
      </>
    );
  } else {
    const { report } = run;
    body = (
      <>
        <h2 id="tag-editor-title">
          {run.ratings ? ratingsReportTitle(report) : reportTitle(report, run.undo)}
        </h2>
        <p role="status">{reportText(report, run.undo)}</p>
        {report.refused.length > 0 && (
          <ul className="tag-refused" aria-label="Fichiers non écrits">
            {report.refused.map((r) => (
              <li key={r.id}>
                <strong>{r.name}</strong> : {refusalText(r)}
              </li>
            ))}
          </ul>
        )}
        {report.moreRefused > 0 && (
          <p className="hint">Et {count(report.moreRefused, "autre", "autres")}.</p>
        )}
        <div className="dialog-actions">
          {!run.undo && report.written > 0 && (
            <button type="button" className="btn" onClick={onUndo}>
              Annuler cette modification
            </button>
          )}
          <button type="button" className="btn btn-primary" data-first onClick={onClose}>
            Fermer
          </button>
        </div>
      </>
    );
  }

  return (
    <div className="dialog-backdrop">
      <div
        ref={dialog}
        className="dialog tag-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tag-editor-title"
      >
        {body}
      </div>
    </div>
  );
}

/**
 * « Écrire les notes dans les fichiers » (KAN-49): how many of the tracks
 * have a rating (one at least: the menus offer it only then), written as
 * each player reads it; the others keep their files as they are. `tracks`
 * null: every rated track.
 */
function RatingsQuestion({
  tracks,
  onRate,
  onClose,
}: {
  tracks: Track[] | null;
  onRate: (ids: number[] | null) => void;
  onClose: () => void;
}) {
  const rated = tracks?.filter((t) => t.rating > 0) ?? null;
  let text = "La note de chaque morceau noté dans Kanade sera écrite dans son fichier.";
  if (tracks?.length === 1) {
    text = `La note de « ${tracks[0].title} » sera écrite dans son fichier.`;
  } else if (tracks && rated) {
    const among = rated.length === tracks.length ? "" : ` sur ${formatNumber(tracks.length)}`;
    text = `${count(rated.length, "morceau noté", "morceaux notés")}${among} : leur note sera écrite dans leurs fichiers.`;
  }
  return (
    <>
      <h2 id="tag-editor-title">Écrire les notes dans les fichiers</h2>
      <p>{text}</p>
      <p className="hint">
        Elles s'écrivent comme Windows, MusicBee, foobar2000 et les autres lecteurs les lisent, dans
        l'échelle de chaque note déjà là. Un morceau sans note garde son fichier tel quel. « Annuler
        cette modification » remet les notes d'avant, à l'étoile près.
      </p>
      <div className="dialog-actions">
        <button
          type="button"
          className="btn btn-primary"
          data-first
          onClick={() => {
            onRate(rated && rated.map((t) => t.id));
          }}
        >
          Écrire les notes
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Annuler
        </button>
      </div>
    </>
  );
}

/** The form: one field per tag, the preview, and the save. */
function Fields({
  tracks,
  onWrite,
  onClose,
}: {
  tracks: Track[];
  onWrite: (ids: number[], values: TagValues) => void;
  onClose: () => void;
}) {
  const targets = useMemo(() => tracks.filter(writable), [tracks]);
  const shared = useMemo(() => sharedValues(targets), [targets]);
  const [values, setValues] = useState<TagValues>({});
  const errors = TAG_FIELDS.map(({ field }) => {
    const value = values[field];
    return value === undefined ? null : fieldError(field, value);
  });
  const valid = errors.every((e) => e === null);
  const changes = preview(targets, values);
  const left = tracks.length - targets.length;
  const subject =
    tracks.length === 1 ? `« ${tracks[0].title} »` : count(tracks.length, "morceau", "morceaux");

  return (
    <form
      noValidate
      onSubmit={(event) => {
        // « Enregistrer » is disabled until there is something valid to
        // write: Enter does nothing until then.
        event.preventDefault();
        onWrite(
          targets.map((t) => t.id),
          values,
        );
      }}
    >
      <h2 id="tag-editor-title">Modifier les tags</h2>
      <p className="hint tag-subject">{subject}</p>
      {left > 0 && (
        <p className="notice">
          {targets.length === 0
            ? "Kanade ne peut écrire les tags d'aucun de ces morceaux : fichiers WMA, introuvables ou illisibles."
            : `${count(left, "morceau laissé", "morceaux laissés")} de côté : fichier WMA, introuvable ou illisible.`}
        </p>
      )}
      <div className="tag-fields">
        {TAG_FIELDS.map(({ field, label, kind }, i) => {
          const value = values[field];
          const touched = value !== undefined;
          const error = errors[i];
          const id = `tag-${field}`;
          return (
            <div key={field} className={`tag-field tag-field-${kind}${touched ? " touched" : ""}`}>
              <label htmlFor={id}>
                {label}
                {touched && <span className="tag-touched"> · modifié</span>}
              </label>
              <div className="tag-input">
                <input
                  id={id}
                  type="text"
                  value={value ?? shared[field] ?? ""}
                  placeholder={
                    !touched && shared[field] === null ? "(valeurs multiples)" : undefined
                  }
                  inputMode={kind === "text" ? undefined : "numeric"}
                  disabled={targets.length === 0}
                  data-first={i === 0 ? true : undefined}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? `${id}-error` : undefined}
                  onChange={(event) => {
                    setValues({ ...values, [field]: event.target.value });
                  }}
                />
                {touched && (
                  <button
                    type="button"
                    className="tag-reset"
                    title="Ne pas modifier ce champ"
                    aria-label={`Ne pas modifier : ${label}`}
                    onClick={() => {
                      setValues(
                        Object.fromEntries(Object.entries(values).filter(([key]) => key !== field)),
                      );
                    }}
                  >
                    ↺
                  </button>
                )}
              </div>
              {error && (
                <span id={`${id}-error`} className="tag-error">
                  {error}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <p className="hint" role="status">
        {Object.keys(values).length === 0
          ? "Un champ vidé retire sa valeur des fichiers. Les autres tags ne bougent pas."
          : previewText(changes)}
      </p>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose}>
          Annuler
        </button>
        <button type="submit" className="btn btn-primary" disabled={!valid || changes.files === 0}>
          Enregistrer
        </button>
      </div>
    </form>
  );
}
