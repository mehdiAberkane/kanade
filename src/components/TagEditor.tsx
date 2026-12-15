import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { count, formatNumber } from "../lib/libraries";
import {
  fieldError,
  fileChanges,
  formValue,
  planned,
  preview,
  previewText,
  ratingsReportTitle,
  refusalText,
  reportText,
  reportTitle,
  sharedValues,
  TAG_FIELDS,
  withFills,
  without,
  writable,
  type EachValues,
  type FileFields,
  type TagField,
  type TagValues,
} from "../lib/tags";
import type { OnlineField } from "../lib/online";
import type { Track } from "../lib/tracks";
import type { RatingsTarget, TagRun } from "../lib/useTagEditor";
import { OnlineLookup } from "./OnlineLookup";
import { TagTools, type Fills } from "./TagTools";

interface Props {
  /** The tracks chosen; empty for an undo. */
  tracks: Track[];
  /** Values the form opens with, a report's fix of the Santé page (KAN-54). */
  fills?: EachValues;
  /** Opened to write ratings (KAN-49) rather than to edit tags. */
  ratings: RatingsTarget | null;
  /** Opened to search these tracks' tags online (KAN-30). */
  online: Track[] | null;
  /** The change written, once it starts. */
  run: TagRun | null;
  /** Writes the fields touched into the tracks of `ids`. */
  onWrite: (ids: number[], values: TagValues) => void;
  /** Writes each file's own fields, once a tool gave them (KAN-53). */
  onWriteEach: (files: FileFields[]) => void;
  /** Writes the ratings of the tracks of `ids`, or of every rated one (null). */
  onRate: (ids: number[] | null) => void;
  /** Writes `fields` of the edition `release` found online. */
  onWriteOnline: (release: string, fields: OnlineField[]) => void;
  onUndo: () => void;
  onCancel: () => void;
  onClose: () => void;
}

const FOCUSABLE = ".tag-editor input:not(:disabled), .tag-editor button:not(:disabled)";

const NO_FILLS: EachValues = {};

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
  fills = NO_FILLS,
  ratings,
  online,
  run,
  onWrite,
  onWriteEach,
  onRate,
  onWriteOnline,
  onUndo,
  onCancel,
  onClose,
}: Props) {
  const dialog = useRef<HTMLDivElement>(null);
  const running = run !== null && run.report === null && run.error === null;

  // Focus inside, then back where it was once closed. What had it is taken
  // at the first render: a window inside (the online search) focuses itself
  // in its own effects, which run before these.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(
    () => () => {
      opener?.focus();
    },
    [opener],
  );
  // Set with what it focuses, in the same commit: the focus is never left
  // on the page in between (a key typed then would be lost), and whatever
  // sees the content sees the focus too.
  useLayoutEffect(() => {
    dialog.current?.querySelector<HTMLElement>("[data-first]")?.focus();
  }, [run?.report, run?.error, running]);

  // Escape closes it, except while writing. Tab stays inside. Captured:
  // before the page's own Escape (an album's « back »), which then sees it
  // handled.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // A tool's panel closes itself, and marks it handled (TagTools).
        if (event.target instanceof Element && event.target.closest(".tag-tool")) return;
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
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
    };
  }, [running, onClose]);

  let body;
  if (run === null) {
    if (online !== null) {
      body = <OnlineLookup tracks={online} onWrite={onWriteOnline} onClose={onClose} />;
    } else if (ratings === null) {
      body = (
        <Fields
          tracks={tracks}
          initial={fills}
          onWrite={onWrite}
          onWriteEach={onWriteEach}
          onClose={onClose}
        />
      );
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
    if (run.undo) title = "Annulation de la modification";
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
                <strong>{r.name}</strong> : {refusalText(r, run.undo)}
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

/** The form: one field per tag, its tools, the preview, and the save. */
function Fields({
  tracks,
  initial,
  onWrite,
  onWriteEach,
  onClose,
}: {
  tracks: Track[];
  initial: EachValues;
  onWrite: (ids: number[], values: TagValues) => void;
  onWriteEach: (files: FileFields[]) => void;
  onClose: () => void;
}) {
  const targets = useMemo(() => tracks.filter(writable), [tracks]);
  const shared = useMemo(() => sharedValues(targets), [targets]);
  /** Filled at first by the fix of a report of the Santé page (KAN-54). */
  const [start] = useState(() => withFills(targets, { values: {}, each: {} }, initial));
  const [values, setValues] = useState<TagValues>(start.values);
  /** The fields a tool filled, a value per track (KAN-53). */
  const [each, setEach] = useState<EachValues>(start.each);
  const errors = TAG_FIELDS.map(({ field }) => {
    const value = values[field];
    return value === undefined ? null : fieldError(field, value);
  });
  const valid = errors.every((e) => e === null);
  const changes = useMemo(() => preview(targets, values, each), [targets, values, each]);
  const left = tracks.length - targets.length;
  const subject =
    tracks.length === 1 ? `« ${tracks[0].title} »` : count(tracks.length, "morceau", "morceaux");
  const valueOf = useCallback(
    (track: Track, field: TagField) => formValue(track, field, values, each),
    [values, each],
  );
  const fill = (fills: Fills) => {
    const form = withFills(targets, { values, each }, fills);
    setValues(form.values);
    setEach(form.each);
  };
  const touched = Object.keys(values).length + Object.keys(each).length > 0;

  return (
    <form
      noValidate
      onSubmit={(event) => {
        // « Enregistrer » is disabled until there is something valid to
        // write: Enter does nothing until then.
        event.preventDefault();
        if (Object.keys(each).length === 0) {
          onWrite(
            targets.map((t) => t.id),
            values,
          );
        } else {
          onWriteEach(
            planned(targets, values, each).filter(({ fields }) => Object.keys(fields).length > 0),
          );
        }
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
      {targets.length > 0 && <TagTools tracks={targets} valueOf={valueOf} onFill={fill} />}
      <div className="tag-fields">
        {TAG_FIELDS.map(({ field, label, kind }, i) => {
          const value = values[field];
          const perTrack = each[field] !== undefined;
          const isTouched = value !== undefined || perTrack;
          const error = errors[i];
          const id = `tag-${field}`;
          let placeholder: string | undefined;
          if (perTrack) placeholder = "(valeur par fichier)";
          else if (value === undefined && shared[field] === null)
            placeholder = "(valeurs multiples)";
          return (
            <div
              key={field}
              className={`tag-field tag-field-${kind}${isTouched ? " touched" : ""}`}
            >
              <label htmlFor={id}>
                {label}
                {isTouched && <span className="tag-touched"> · modifié</span>}
              </label>
              <div className="tag-input">
                <input
                  id={id}
                  type="text"
                  value={perTrack ? "" : (value ?? shared[field] ?? "")}
                  placeholder={placeholder}
                  inputMode={kind === "text" ? undefined : "numeric"}
                  disabled={targets.length === 0}
                  // A value per file: ↺ first, then one for all of them.
                  readOnly={perTrack}
                  data-first={i === 0 ? true : undefined}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? `${id}-error` : undefined}
                  onChange={(event) => {
                    setValues({ ...values, [field]: event.target.value });
                  }}
                />
                {isTouched && (
                  <button
                    type="button"
                    className="tag-reset"
                    title="Ne pas modifier ce champ"
                    aria-label={`Ne pas modifier : ${label}`}
                    onClick={() => {
                      setValues(without(values, field));
                      setEach(without(each, field));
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
      {Object.keys(each).length > 0 && <Detail tracks={targets} each={each} />}
      <p className="hint" role="status">
        {touched
          ? previewText(changes)
          : "Un champ vidé retire sa valeur des fichiers. Les autres tags ne bougent pas. Plusieurs artistes ou genres : sépare-les par « ; »."}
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

/** The rows the detail lists at most. */
const DETAIL_ROWS = 200;

/**
 * What each file would get once a tool gave the tracks their own values:
 * the fields that differ from file to file, before and after.
 */
function Detail({ tracks, each }: { tracks: Track[]; each: EachValues }) {
  const fields = TAG_FIELDS.filter((f) => each[f.field] !== undefined);
  // The fields typed are the same for every file: the inputs show them.
  const rows = useMemo(() => fileChanges(tracks, {}, each), [tracks, each]);
  return (
    <div className="tag-detail">
      <table aria-label="Détail par fichier">
        <thead>
          <tr>
            <th scope="col">Morceau</th>
            {fields.map(({ field, label }) => (
              <th key={field} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, DETAIL_ROWS).map(({ track, changes }) => (
            <tr key={track.id}>
              <td>{track.title}</td>
              {fields.map(({ field }) => {
                const change = changes.find((c) => c.field === field);
                if (!change) {
                  return (
                    <td key={field} className="hint">
                      {formValue(track, field, {}, each) || "—"}
                    </td>
                  );
                }
                return (
                  <td key={field} className="tag-changed">
                    {/* Never empty: a tool takes no value away. */}
                    {change.after}
                    <span className="tag-before">avant : {change.before || "vide"}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > DETAIL_ROWS && (
        <p className="hint">Et {count(rows.length - DETAIL_ROWS, "autre", "autres")}.</p>
      )}
    </div>
  );
}
