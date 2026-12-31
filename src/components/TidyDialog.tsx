import { useMemo, useState } from "react";
import { count, formatNumber } from "../lib/libraries";
import {
  leftText,
  movable,
  previewText,
  reportText,
  reportTitle,
  TEMPLATE_FIELDS,
  type PreviewMove,
} from "../lib/tidy";
import type { Track } from "../lib/tracks";
import { usePreview, type PreviewState, type TidyRun } from "../lib/useTidy";
import { Dialog, DialogActions } from "./Dialog";

interface Props {
  /** The tracks chosen; empty for an undo. */
  tracks: Track[];
  /** The tidying, once it starts. */
  run: TidyRun | null;
  /** The templates offered, and the one to start from. */
  templates: string[];
  template: string;
  onApply: (ids: number[], template: string) => void;
  onUndo: () => void;
  onCancel: () => void;
  onClose: () => void;
}

/** The moves the preview lists; past them, only their count. */
const SHOWN = 200;

/**
 * « Ranger les fichiers » (KAN-29): the template of the new names, the
 * preview of what moves and what stays, then the progress of the moves,
 * and their report with a way to put everything back.
 */
export function TidyDialog({
  tracks,
  run,
  templates,
  template,
  onApply,
  onUndo,
  onCancel,
  onClose,
}: Props) {
  let title = "Ranger les fichiers";
  let step = "setup";
  let body;
  if (run === null) {
    body = (
      <Setup
        tracks={tracks}
        templates={templates}
        initial={template}
        onApply={onApply}
        onClose={onClose}
      />
    );
  } else if (run.error !== null) {
    title = run.undo ? "Annulation impossible" : "Rangement impossible";
    step = "error";
    body = (
      <>
        <p className="status status-error" role="alert">
          {run.error}
        </p>
        <DialogActions action={{ text: "Fermer", onClick: onClose }} />
      </>
    );
  } else if (run.report === null) {
    const progress = run.progress;
    title = run.undo ? "Annulation du dernier rangement" : "Rangement des fichiers";
    step = "running";
    body = (
      <>
        <progress
          className="tag-progress"
          max={progress?.total ?? 1}
          value={progress?.done ?? 0}
          aria-label="Fichiers déplacés"
        />
        <p className="hint" role="status">
          {progress
            ? `${formatNumber(progress.done)} sur ${count(progress.total, "fichier", "fichiers")}`
            : "Préparation…"}
        </p>
        <DialogActions cancel={{ text: "Arrêter", onClick: onCancel }} />
      </>
    );
  } else {
    const { report } = run;
    title = reportTitle(report, run.undo);
    step = "report";
    body = (
      <>
        <p role="status">{reportText(report, run.undo)}</p>
        {report.left.length > 0 && (
          <ul className="tag-refused" aria-label="Fichiers laissés en place">
            {report.left.map((l, i) => (
              // A neighbour has no id, and two files can share a name: the
              // report's order, which never changes.
              <li key={i}>
                <strong>{l.name}</strong> : {leftText(l, run.undo)}
              </li>
            ))}
          </ul>
        )}
        {report.moreLeft > 0 && (
          <p className="hint">Et {count(report.moreLeft, "autre", "autres")}.</p>
        )}
        <DialogActions action={{ text: "Fermer", onClick: onClose }}>
          {!run.undo && report.moved + report.neighbours > 0 && (
            <button type="button" className="btn" onClick={onUndo}>
              Annuler ce rangement
            </button>
          )}
        </DialogActions>
      </>
    );
  }

  return (
    <Dialog
      title={title}
      className="tidy-dialog"
      step={step}
      busy={step === "running"}
      onClose={onClose}
    >
      {body}
    </Dialog>
  );
}

/** The template chosen, its preview, and the tidying asked. */
function Setup({
  tracks,
  templates,
  initial,
  onApply,
  onClose,
}: {
  tracks: Track[];
  templates: string[];
  initial: string;
  onApply: (ids: number[], template: string) => void;
  onClose: () => void;
}) {
  const ids = useMemo(() => tracks.map((t) => t.id), [tracks]);
  const [template, setTemplate] = useState(initial);
  /** A template of one's own: typed, the fields inserted with the buttons. */
  const [free, setFree] = useState(!templates.includes(initial));
  /** Its field, once shown: the buttons insert where its cursor is. */
  const [field, setField] = useState<HTMLInputElement | null>(null);
  const preview = usePreview(ids, template);
  const files = preview.state === "ready" ? movable(preview.preview) : 0;
  const subject =
    tracks.length === 1 ? `« ${tracks[0].title} »` : count(tracks.length, "morceau", "morceaux");

  return (
    <form
      noValidate
      // A template typed: a click beside the window does not lose it.
      data-unsaved={(free && template !== initial) || undefined}
      onSubmit={(event) => {
        // « Ranger » is disabled until the preview shows files to move.
        event.preventDefault();
        onApply(ids, template);
      }}
    >
      <p className="hint tag-subject">{subject}</p>
      <fieldset className="tidy-templates">
        <legend>Modèle de nom</legend>
        {templates.map((t) => (
          <label key={t} className="tidy-choice">
            <input
              type="radio"
              name="tidy-template"
              checked={!free && template === t}
              data-first={(!free && template === t) || undefined}
              onChange={() => {
                setFree(false);
                setTemplate(t);
              }}
            />
            <code>{t}</code>
          </label>
        ))}
        <label className="tidy-choice">
          <input
            type="radio"
            name="tidy-template"
            checked={free}
            data-first={free || undefined}
            onChange={() => {
              setFree(true);
            }}
          />
          Modèle libre
        </label>
      </fieldset>
      {free && (
        <div className="tidy-free">
          <label htmlFor="tidy-template-input">Modèle</label>
          <input
            id="tidy-template-input"
            ref={setField}
            type="text"
            value={template}
            spellCheck={false}
            aria-describedby="tidy-help"
            onChange={(event) => {
              setTemplate(event.target.value);
            }}
          />
          {field && <FieldButtons field={field} template={template} onChange={setTemplate} />}
          <p id="tidy-help" className="hint">
            \ sépare les dossiers. Ce qui est entre [ ] disparaît quand un champ y est vide.
          </p>
        </div>
      )}
      <Preview state={preview} />
      <DialogActions
        cancel={{ text: "Annuler", onClick: onClose }}
        action={{
          text: files === 0 ? "Ranger" : `Ranger ${count(files, "fichier", "fichiers")}`,
          disabled: files === 0,
        }}
      />
    </form>
  );
}

/** One button per field, inserting it where the cursor of `field` is. */
function FieldButtons({
  field,
  template,
  onChange,
}: {
  field: HTMLInputElement;
  template: string;
  onChange: (template: string) => void;
}) {
  const insert = (token: string) => {
    // A text field always has a cursor: null only for other kinds.
    const at = Number(field.selectionStart);
    const end = Number(field.selectionEnd);
    onChange(template.slice(0, at) + token + template.slice(end));
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(at + token.length, at + token.length);
    });
  };
  return (
    <div className="tidy-fields" role="group" aria-label="Insérer un champ">
      {TEMPLATE_FIELDS.map((f) => (
        <button
          key={f.token}
          type="button"
          className="chip"
          onClick={() => {
            insert(f.token);
          }}
        >
          {f.label}
        </button>
      ))}
    </div>
  );
}

/** The preview: the files that stay first, they need a look. */
function Preview({ state }: { state: PreviewState }) {
  if (state.state === "loading") {
    return (
      <p className="hint" role="status">
        Préparation de l'aperçu…
      </p>
    );
  }
  if (state.state === "error") {
    return (
      <p className="status status-error" role="alert">
        {state.message}
      </p>
    );
  }
  const { preview } = state;
  const sorted: PreviewMove[] = [
    ...preview.moves.filter((m) => m.left !== null),
    ...preview.moves.filter((m) => m.left === null),
  ];
  return (
    <>
      <p className="hint" role="status">
        {previewText(preview)}
      </p>
      {sorted.length > 0 && (
        <ul className="tidy-moves" aria-label="Aperçu des déplacements">
          {sorted.slice(0, SHOWN).map((m) => (
            <li key={`${m.library}\\${m.from}`} className={m.left ? "tidy-left" : undefined}>
              <span className="tidy-from">{m.from}</span>
              <span className="tidy-arrow" aria-hidden="true">
                →
              </span>
              <span className="sr-only"> devient </span>
              <span className="tidy-to">{m.to}</span>
              {m.left && <span className="tidy-why">{leftText(m.left)}</span>}
            </li>
          ))}
        </ul>
      )}
      {sorted.length > SHOWN && (
        <p className="hint">Et {count(sorted.length - SHOWN, "autre", "autres")}.</p>
      )}
    </>
  );
}
