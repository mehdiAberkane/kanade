import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { count, formatNumber } from "../lib/libraries";
import {
  albumArtists,
  capitalized,
  NAME_TEMPLATES,
  nameTail,
  numbered,
  numberError,
  readName,
  readNameTemplate,
  tidySpaces,
  type PerTrack,
} from "../lib/tagTools";
import { TAG_FIELDS, type TagField } from "../lib/tags";
import type { Track } from "../lib/tracks";

/** Fields a tool filled, a value per track. */
export type Fills = Partial<Record<TagField, PerTrack>>;

interface Props {
  /** The tracks the editor writes, in the list's order. */
  tracks: Track[];
  /** The value the form gives a track in a field. */
  valueOf: (track: Track, field: TagField) => string;
  /** Fills the form with the tool's values; nothing is written yet. */
  onFill: (fills: Fills) => void;
}

type Tool = "number" | "case" | "albumArtist" | "fileName";

const TOOLS: { tool: Tool; label: string }[] = [
  { tool: "number", label: "Numéroter les pistes" },
  { tool: "case", label: "Majuscules et espaces" },
  { tool: "albumArtist", label: "Artiste → artiste de l'album" },
  { tool: "fileName", label: "Depuis le nom du fichier" },
];

const TEXT_FIELDS = TAG_FIELDS.filter((f) => f.kind === "text");

/** The rows a tool's preview lists at most. */
const SHOWN = 100;

const LABELS = Object.fromEntries(TAG_FIELDS.map((f) => [f.field, f.label])) as Record<
  TagField,
  string
>;

/**
 * The tools of the editor (KAN-53): one opens at a time, in the place of
 * their buttons, says what it would give, and fills the form.
 */
export function TagTools({ tracks, valueOf, onFill }: Props) {
  const [open, setOpen] = useState<Tool | null>(null);
  /** The tool just closed: its button gets the focus back, once. */
  const refocus = useRef<Tool | null>(null);
  if (open === null) {
    return (
      <div className="tag-tools" role="group" aria-label="Outils">
        {TOOLS.map(({ tool, label }) => (
          <button
            key={tool}
            ref={(button) => {
              if (button && tool === refocus.current) {
                refocus.current = null;
                button.focus();
              }
            }}
            type="button"
            className="btn btn-small"
            onClick={() => {
              setOpen(tool);
            }}
          >
            {label}…
          </button>
        ))}
      </div>
    );
  }
  const close = () => {
    refocus.current = open;
    setOpen(null);
  };
  const fill = (fills: Fills) => {
    onFill(fills);
    close();
  };
  const props = { tracks, valueOf, onFill: fill, onClose: close };
  switch (open) {
    case "number":
      return <NumberTool {...props} />;
    case "case":
      return <CaseTool {...props} />;
    case "albumArtist":
      return <AlbumArtistTool {...props} />;
    case "fileName":
      return <FileNameTool {...props} />;
  }
}

interface ToolProps extends Props {
  onClose: () => void;
}

/**
 * A tool's panel, its first field taken: Enter applies it rather than
 * saving the form, Escape closes it rather than the editor.
 */
function Panel({
  title,
  canApply,
  onApply,
  onClose,
  children,
}: {
  title: string;
  canApply: boolean;
  onApply: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    panel.current?.querySelector("input")?.focus();
  }, []);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    } else if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      if (canApply) onApply();
    }
  };
  return (
    // The keys of its own fields, caught as they bubble up (Enter, Escape):
    // the fieldset itself takes no focus and no click.
    // eslint-disable-next-line jsx-a11y-x/no-noninteractive-element-interactions -- see above
    <fieldset ref={panel} className="card tag-tool" data-escape onKeyDown={onKeyDown}>
      <legend>{title}</legend>
      {children}
      <div className="tag-tool-actions">
        <button type="button" className="btn btn-small" onClick={onClose}>
          Fermer
        </button>
        <button type="button" className="btn btn-small" disabled={!canApply} onClick={onApply}>
          Appliquer
        </button>
      </div>
    </fieldset>
  );
}

/** « 12 fichiers sur 14 » when some are left out. */
function among(some: number, all: number): string {
  const tracks = count(some, "morceau", "morceaux");
  return some === all ? tracks : `${tracks} sur ${formatNumber(all)}`;
}

/** Numbers the tracks in the list's order, from 1 or a number chosen. */
function NumberTool({ tracks, onFill, onClose }: ToolProps) {
  const [start, setStart] = useState("1");
  const error = numberError(start, tracks.length);
  const first = Number(start.trim());
  const apply = () => {
    onFill({
      track: numbered(
        tracks.map((t) => t.id),
        first,
      ),
    });
  };
  return (
    <Panel title="Numéroter les pistes" canApply={error === null} onApply={apply} onClose={onClose}>
      <div className="tag-tool-row">
        <label htmlFor="tag-tool-start">Premier numéro</label>
        <input
          id="tag-tool-start"
          type="text"
          inputMode="numeric"
          className="tag-tool-number"
          value={start}
          aria-invalid={error ? true : undefined}
          aria-describedby="tag-tool-start-hint"
          onChange={(event) => {
            setStart(event.target.value);
          }}
        />
      </div>
      <p id="tag-tool-start-hint" className={error ? "tag-error" : "hint"}>
        {error ??
          (tracks.length === 1
            ? `Le morceau reçoit le n° ${formatNumber(first)}.`
            : `Dans l'ordre de la liste, du n° ${formatNumber(first)} au n° ${formatNumber(first + tracks.length - 1)}.`)}
      </p>
    </Panel>
  );
}

/** A capital to each word, or the spaces only, in the text fields chosen. */
function CaseTool({ tracks, valueOf, onFill, onClose }: ToolProps) {
  const [fields, setFields] = useState<TagField[]>(TEXT_FIELDS.map((f) => f.field));
  const [words, setWords] = useState(true);
  const { fills, examples, changed } = useMemo(() => {
    const change = words ? capitalized : tidySpaces;
    /** One change per value: an album's tracks share most of theirs. */
    const done = new Map<string, string>();
    const fills: Fills = {};
    const examples: { before: string; after: string }[] = [];
    let changed = 0;
    for (const field of fields) {
      const byTrack = new Map<number, string>();
      for (const track of tracks) {
        const before = valueOf(track, field);
        let after = done.get(before);
        if (after === undefined) {
          after = change(before);
          done.set(before, after);
        }
        byTrack.set(track.id, after);
        if (after === before) continue;
        changed += 1;
        if (examples.length < 4 && !examples.some((e) => e.before === before)) {
          examples.push({ before, after });
        }
      }
      fills[field] = byTrack;
    }
    return { fills, examples, changed };
  }, [tracks, valueOf, fields, words]);
  return (
    <Panel
      title="Majuscules et espaces"
      canApply={changed > 0}
      onApply={() => {
        onFill(fills);
      }}
      onClose={onClose}
    >
      <div className="tag-tool-choices" role="group" aria-label="Champs">
        {TEXT_FIELDS.map(({ field, label }) => (
          <label key={field}>
            <input
              type="checkbox"
              checked={fields.includes(field)}
              onChange={(event) => {
                setFields(
                  event.target.checked ? [...fields, field] : fields.filter((f) => f !== field),
                );
              }}
            />
            {label}
          </label>
        ))}
      </div>
      <div className="tag-tool-choices" role="radiogroup" aria-label="Changement">
        <label>
          <input
            type="radio"
            name="tag-tool-case"
            checked={words}
            onChange={() => {
              setWords(true);
            }}
          />
          Une majuscule à chaque mot
        </label>
        <label>
          <input
            type="radio"
            name="tag-tool-case"
            checked={!words}
            onChange={() => {
              setWords(false);
            }}
          />
          Les espaces seulement
        </label>
      </div>
      <p className="hint">
        {words
          ? "Les petits mots (de, la, et, of, the…) restent en minuscules dans le titre, un mot déjà écrit avec des capitales (AC/DC, McCartney) reste tel quel. "
          : ""}
        Les espaces en trop partent : au début, à la fin, en double, à l'intérieur des parenthèses.
      </p>
      <p className="hint" role="status">
        {changed === 0
          ? "Rien à changer : les valeurs sont déjà écrites ainsi."
          : `${count(changed, "valeur changée", "valeurs changées")}, par exemple :`}
      </p>
      {examples.length > 0 && (
        <ul className="tag-tool-examples" aria-label="Exemples">
          {examples.map(({ before, after }) => (
            <li key={before}>
              « {before} » → « {after} »
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Each track's artist copied to the album's, its guests left out or kept. */
function AlbumArtistTool({ tracks, valueOf, onFill, onClose }: ToolProps) {
  const [guests, setGuests] = useState(false);
  const copied = albumArtists(new Map(tracks.map((t) => [t.id, valueOf(t, "artist")])), guests);
  const left = tracks.length - copied.size;
  return (
    <Panel
      title="Artiste → artiste de l'album"
      canApply={copied.size > 0}
      onApply={() => {
        onFill({ albumArtist: copied });
      }}
      onClose={onClose}
    >
      <label className="tag-tool-row">
        <input
          type="checkbox"
          checked={guests}
          onChange={(event) => {
            setGuests(event.target.checked);
          }}
        />
        Garder les invités (« A feat. B » donne « A » sinon)
      </label>
      <p className="hint" role="status">
        {copied.size === 0
          ? "Aucun de ces morceaux n'a d'artiste à copier."
          : `L'artiste de ${among(copied.size, tracks.length)} devient l'artiste de ${copied.size === 1 ? "son" : "leur"} album.${left > 0 ? ` ${count(left, "morceau", "morceaux")} sans artiste ${left === 1 ? "garde le sien" : "gardent le leur"}.` : ""}`}
      </p>
    </Panel>
  );
}

/** The fields read in the files' names, with a template, file by file. */
function FileNameTool({ tracks, onFill, onClose }: ToolProps) {
  const [template, setTemplate] = useState(NAME_TEMPLATES[0]);
  const [underscores, setUnderscores] = useState(true);
  const read = useMemo(() => readNameTemplate(template), [template]);
  const error = "error" in read ? read.error : null;
  const rows = useMemo(
    () =>
      "error" in read
        ? []
        : tracks.map((track) => ({
            track,
            name: nameTail(track.path, read.parts, true) ?? track.path,
            values: readName(read, track.path, underscores),
          })),
    [tracks, read, underscores],
  );
  const matched = rows.filter((r) => r.values !== null);
  const fields = "error" in read ? [] : read.fields;
  const apply = () => {
    const fills: Fills = {};
    for (const field of fields) {
      const byTrack = new Map<number, string>();
      for (const { track, values } of matched) {
        const value = values?.[field];
        if (value !== undefined) byTrack.set(track.id, value);
      }
      fills[field] = byTrack;
    }
    onFill(fills);
  };
  return (
    <Panel
      title="Depuis le nom du fichier"
      canApply={matched.length > 0}
      onApply={apply}
      onClose={onClose}
    >
      <div className="tag-tool-row">
        <label htmlFor="tag-tool-template">Modèle</label>
        <input
          id="tag-tool-template"
          type="text"
          className="tag-tool-template"
          value={template}
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby="tag-tool-template-hint"
          onChange={(event) => {
            setTemplate(event.target.value);
          }}
        />
      </div>
      <div className="tag-tool-templates" role="group" aria-label="Modèles proposés">
        {NAME_TEMPLATES.map((t) => (
          <button
            key={t}
            type="button"
            className="btn btn-small"
            aria-pressed={t === template}
            onClick={() => {
              setTemplate(t);
            }}
          >
            {t}
          </button>
        ))}
      </div>
      <p id="tag-tool-template-hint" className={error ? "tag-error" : "hint"}>
        {error ??
          "Champs : {titre}, {artiste}, {artiste de l'album}, {album}, {piste}, {disque}, {année}, {genre} ; {*} saute une partie du nom, \\ lit le dossier au-dessus."}
      </p>
      <label className="tag-tool-row">
        <input
          type="checkbox"
          checked={underscores}
          onChange={(event) => {
            setUnderscores(event.target.checked);
          }}
        />
        Les traits bas (_) deviennent des espaces
      </label>
      {error === null && (
        <>
          <p className="hint" role="status">
            {matched.length === 0
              ? "Aucun nom de fichier ne suit ce modèle."
              : `${among(matched.length, tracks.length)} ${matched.length === 1 ? "suit" : "suivent"} ce modèle.`}
          </p>
          <div className="card tag-detail">
            <table aria-label="Aperçu">
              <thead>
                <tr>
                  <th scope="col">Fichier</th>
                  {fields.map((field) => (
                    <th key={field} scope="col">
                      {LABELS[field]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, SHOWN).map(({ track, name, values }) => (
                  <tr key={track.id}>
                    <td>{name}</td>
                    {values === null ? (
                      <td colSpan={fields.length} className="hint">
                        ne suit pas le modèle
                      </td>
                    ) : (
                      fields.map((field) => <td key={field}>{values[field] ?? "—"}</td>)
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > SHOWN && (
              <p className="hint">Et {count(rows.length - SHOWN, "autre", "autres")}.</p>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}
