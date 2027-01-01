// The tag editor (KAN-7): its fields, the values the tracks share, what
// writing them would change, and what to say of a change once written. The
// Rust side checks the values again and writes the files (tag_write.rs).
import { count } from "./libraries";
import type { Track } from "./tracks";
import { told } from "./windowsError";

export type TagField =
  "title" | "artist" | "albumArtist" | "album" | "track" | "disc" | "year" | "genre";

type Kind = "text" | "number" | "year";

interface FieldSpec {
  field: TagField;
  label: string;
  kind: Kind;
  /** The track's value, as the field shows it: empty when it has none. */
  of: (track: Track) => string;
}

const text = (value: string | null) => value ?? "";
const number = (value: number | null) => (value === null ? "" : String(value));

export const TAG_FIELDS: FieldSpec[] = [
  // Without a title tag, the list shows the file's name: not a value.
  { field: "title", label: "Titre", kind: "text", of: (t) => (t.untitled ? "" : t.title) },
  { field: "artist", label: "Artiste", kind: "text", of: (t) => text(t.artist) },
  {
    field: "albumArtist",
    label: "Artiste de l'album",
    kind: "text",
    of: (t) => text(t.albumArtist),
  },
  { field: "album", label: "Album", kind: "text", of: (t) => text(t.album) },
  { field: "track", label: "N° de piste", kind: "number", of: (t) => number(t.track) },
  { field: "disc", label: "N° de disque", kind: "number", of: (t) => number(t.disc) },
  { field: "year", label: "Année", kind: "year", of: (t) => number(t.year) },
  { field: "genre", label: "Genre", kind: "text", of: (t) => text(t.genre) },
];

/** The same limits as the Rust side (tag_write.rs). */
const MAX_TAG_CHARS = 1024;
export const MAX_NUMBER = 9999;

/** The fields touched in the editor, with their new value ("" removes it). */
export type TagValues = Partial<Record<TagField, string>>;

/**
 * The fields a tool of the editor filled (KAN-53), a value for each track
 * by its id: a track left out keeps its own. A field is either typed, the
 * same for every track (`TagValues`), or here, never both.
 */
export type EachValues = Partial<Record<TagField, ReadonlyMap<number, string>>>;

/** One file's own fields, as `tags_write_each` takes them. */
export interface FileFields {
  id: number;
  fields: TagValues;
}

/** Whether Kanade can write a track's tags: its file there and read, not a WMA. */
export function writable(track: Track): boolean {
  return track.status === "present" && track.format !== "WMA";
}

/** Each field's value when every track has the same one, null when they differ. */
export function sharedValues(tracks: Track[]): Record<TagField, string | null> {
  const shared = {} as Record<TagField, string | null>;
  for (const { field, of } of TAG_FIELDS) {
    const first = tracks.length > 0 ? of(tracks[0]) : "";
    shared[field] = tracks.every((t) => of(t) === first) ? first : null;
  }
  return shared;
}

// Control characters (a tab, a line break pasted): no tag holds them.
// eslint-disable-next-line no-control-regex -- matching them is the point
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** Why a field's value cannot be written; null when it can. Empty removes it. */
export function fieldError(field: TagField, raw: string): string | null {
  const value = raw.trim();
  if (value === "") return null;
  switch (kindOf(field)) {
    case "number": {
      const n = /^\d+$/.test(value) ? Number(value) : NaN;
      return n >= 1 && n <= MAX_NUMBER ? null : "Un nombre de 1 à 9 999.";
    }
    case "year":
      return /^[1-9]\d{3}$/.test(value) ? null : "Une année de quatre chiffres, comme 1959.";
    case "text":
      // Counted as the Rust side counts them: by code point.
      // eslint-disable-next-line @typescript-eslint/no-misused-spread -- code points are what is counted
      if ([...value].length > MAX_TAG_CHARS) return "1 024 caractères au plus.";
      return CONTROL.test(value) ? "Pas de tabulation ni de retour à la ligne." : null;
  }
}

const SPECS = Object.fromEntries(TAG_FIELDS.map((f) => [f.field, f])) as Record<
  TagField,
  FieldSpec
>;

function kindOf(field: TagField): Kind {
  return SPECS[field].kind;
}

function specOf(field: TagField): FieldSpec {
  return SPECS[field];
}

/** Whether two values of a field write the same: "03" is track 3. */
function sameValue(spec: FieldSpec, a: string, b: string): boolean {
  const [x, y] = [a.trim(), b.trim()];
  if (spec.kind !== "text" && x !== "" && y !== "") return Number(x) === Number(y);
  return x === y;
}

/** Whether writing `raw` into `field` changes `track`. */
function differs(spec: FieldSpec, track: Track, raw: string): boolean {
  return !sameValue(spec, raw, spec.of(track));
}

/** The value the form gives `track` in `field`: a tool's, the one typed, else its own. */
export function formValue(
  track: Track,
  field: TagField,
  values: TagValues,
  each: EachValues = {},
): string {
  return each[field]?.get(track.id) ?? values[field] ?? specOf(field).of(track);
}

/** What the form writes into each track: the fields typed, and a tool's values for it. */
export function planned(tracks: Track[], values: TagValues, each: EachValues = {}): FileFields[] {
  const filled = Object.entries(each) as [TagField, ReadonlyMap<number, string>][];
  return tracks.map((track) => {
    const fields: TagValues = { ...values };
    for (const [field, byTrack] of filled) {
      const value = byTrack.get(track.id);
      if (value !== undefined) fields[field] = value;
    }
    return { id: track.id, fields };
  });
}

/**
 * The form once a tool filled `field` with a value for each of `byTrack`'s
 * tracks: the same value for every one of `tracks` is as if typed. A field
 * whose values the form already gives is left as it is.
 */
export function filled(
  tracks: Track[],
  values: TagValues,
  each: EachValues,
  field: TagField,
  byTrack: ReadonlyMap<number, string>,
): { values: TagValues; each: EachValues } {
  const spec = specOf(field);
  const changing = tracks.some((track) => {
    const value = byTrack.get(track.id);
    return value !== undefined && !sameValue(spec, value, formValue(track, field, values, each));
  });
  if (!changing) return { values, each };
  const nextValues = without(values, field);
  const nextEach = without(each, field);
  // Some track changes: there is one at least, and a value for it.
  const first = byTrack.get(tracks[0].id);
  if (first !== undefined && tracks.every((t) => byTrack.get(t.id) === first)) {
    nextValues[field] = first;
  } else {
    nextEach[field] = byTrack;
  }
  return { values: nextValues, each: nextEach };
}

/**
 * The form once each field of `fills` filled it as a tool does: a tool's
 * values (KAN-53), or the values a report of the Santé page proposes
 * (KAN-54).
 */
export function withFills(
  tracks: Track[],
  form: { values: TagValues; each: EachValues },
  fills: EachValues,
): { values: TagValues; each: EachValues } {
  let next = form;
  for (const [field, byTrack] of Object.entries(fills) as [
    TagField,
    ReadonlyMap<number, string>,
  ][]) {
    next = filled(tracks, next.values, next.each, field, byTrack);
  }
  return next;
}

/** The form's values but those of `field`. */
export function without<T extends TagValues | EachValues>(values: T, field: TagField): T {
  return Object.fromEntries(Object.entries(values).filter(([key]) => key !== field)) as T;
}

/** A field before and after a write. */
export interface FieldChange {
  field: TagField;
  before: string;
  after: string;
}

/** What writing the form changes in each track that it changes. */
export function fileChanges(
  tracks: Track[],
  values: TagValues,
  each: EachValues = {},
): { track: Track; changes: FieldChange[] }[] {
  const byId = new Map(tracks.map((t) => [t.id, t]));
  return planned(tracks, values, each).flatMap(({ id, fields }) => {
    const track = byId.get(id) as Track;
    const changes = TAG_FIELDS.flatMap((spec) => {
      const value = fields[spec.field];
      return value !== undefined && differs(spec, track, value)
        ? [{ field: spec.field, before: spec.of(track), after: value.trim() }]
        : [];
    });
    return changes.length > 0 ? [{ track, changes }] : [];
  });
}

/**
 * What writing the form would do: how many files change, and how many
 * fields. Run at each key typed: nothing made per track.
 */
export function preview(
  tracks: Track[],
  values: TagValues,
  each: EachValues = {},
): { files: number; fields: number } {
  const touched = TAG_FIELDS.flatMap((spec) => {
    const value = values[spec.field];
    const byTrack = each[spec.field];
    return value === undefined && byTrack === undefined ? [] : [{ spec, value, byTrack }];
  });
  const fields = new Set<TagField>();
  let files = 0;
  for (const track of tracks) {
    let changed = false;
    for (const { spec, value, byTrack } of touched) {
      const raw = byTrack?.get(track.id) ?? value;
      if (raw !== undefined && differs(spec, track, raw)) {
        fields.add(spec.field);
        changed = true;
      }
    }
    if (changed) files += 1;
  }
  return { files, fields: fields.size };
}

/** « 3 fichiers à modifier · 2 champs ». */
export function previewText({ files, fields }: { files: number; fields: number }): string {
  if (files === 0) return "Rien à écrire : les fichiers ont déjà ces valeurs.";
  return `${count(files, "fichier", "fichiers")} à modifier · ${count(fields, "champ", "champs")}`;
}

/** The event of a change's progress (commands.rs). */
export const TAGS_PROGRESS = "tags-progress";

export interface TagProgress {
  done: number;
  total: number;
}

/** What the copy written would have changed, found by its check (KAN-141). */
export type Difference =
  | "sound"
  | "rating"
  | "block_missing"
  | "block_added"
  | "items"
  | "pictures"
  | "new_values"
  | "cover";

/** Why the Rust side did not write a file; the original is as it was. */
export type Refusal =
  | {
      kind:
        | "gone"
        | "changed"
        | "read_only"
        | "online_only"
        | "unsupported"
        | "damaged"
        | "too_big"
        | "in_use";
    }
  | { kind: "differs"; what: Difference }
  | { kind: "failed"; message: string };

/** What the copy would have changed, in a few words. */
function differenceText(what: Difference): string {
  switch (what) {
    case "sound":
      return "le son aurait changé";
    case "rating":
      return "la note aurait changé";
    case "block_missing":
      return "un bloc de tags aurait disparu";
    case "block_added":
      return "un bloc de tags serait apparu";
    case "items":
      return "des tags que Kanade ne modifie pas auraient changé";
    case "pictures":
      return "des images auraient changé";
    case "new_values":
      return "les nouvelles valeurs ne se relisent pas telles qu'écrites";
    case "cover":
      return "la pochette ne se relit pas telle qu'écrite";
  }
}

type TagRefused = Refusal & { id: number; name: string };

export interface TagReport {
  written: number;
  /** Already had these values: left as they were. */
  unchanged: number;
  refused: TagRefused[];
  /** Refused past the ones listed. */
  moreRefused: number;
  cancelled: boolean;
}

/** The change an undo would undo. */
export interface TagChange {
  id: number;
  doneMs: number;
  files: number;
}

/** Why a file was left; `undo` for a change undone, older than the last maybe (KAN-54). */
export function refusalText(refusal: Refusal, undo = false): string {
  switch (refusal.kind) {
    case "gone":
      return "fichier introuvable";
    case "changed":
      return undo
        ? "ses tags ont changé depuis cette modification : laissé tel quel"
        : "modifié ailleurs depuis que Kanade l'a lu : relis la bibliothèque";
    case "read_only":
      return "fichier en lecture seule";
    case "online_only":
      return "seulement sur OneDrive : l'écrire le téléchargerait";
    case "unsupported":
      return "Kanade n'écrit pas les tags de ce format";
    case "damaged":
      return "tags abîmés : Kanade ne les réécrit pas, pour ne rien perdre";
    case "too_big":
      return "trop gros pour que Kanade le relise";
    case "in_use":
      return "ouvert par un autre programme : ferme-le et réessaie";
    case "differs":
      return `copie vérifiée : ${differenceText(refusal.what)}, fichier laissé tel quel`;
    case "failed":
      return `écriture échouée, fichier laissé tel quel (${told(refusal.message)})`;
  }
}

/** The report's title: what came of the change, in a few words. */
export function reportTitle(report: TagReport, undo: boolean): string {
  if (report.written > 0) return undo ? "Modification annulée" : "Tags enregistrés";
  if (report.refused.length + report.moreRefused > 0) {
    return undo ? "Rien n'a été rétabli" : "Aucun fichier modifié";
  }
  return report.cancelled ? "Arrêté" : "Rien à modifier";
}

/** The title of the report of « Écrire les notes dans les fichiers » (KAN-49). */
export function ratingsReportTitle(report: TagReport): string {
  return report.written > 0 ? "Notes enregistrées" : reportTitle(report, false);
}

/** Whether every file asked was written, or had its values already: nothing to explain. */
export function isWhole(report: TagReport): boolean {
  return !report.cancelled && report.refused.length + report.moreRefused === 0;
}

/** « 12 fichiers modifiés · 2 déjà à jour · 1 refusé », or rétablis for an undo. */
export function reportText(report: TagReport, undo: boolean): string {
  const refused = report.refused.length + report.moreRefused;
  const parts = [
    report.written > 0 || (report.unchanged === 0 && refused === 0)
      ? count(
          report.written,
          undo ? "fichier rétabli" : "fichier modifié",
          undo ? "fichiers rétablis" : "fichiers modifiés",
        )
      : "",
    report.unchanged > 0 ? `${count(report.unchanged, "fichier", "fichiers")} déjà à jour` : "",
    refused > 0 ? count(refused, "refusé", "refusés") : "",
  ];
  const line = parts.filter(Boolean).join(" · ");
  return report.cancelled ? `Arrêté : ${line}` : line;
}
