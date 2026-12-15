// The tools of the tag editor (KAN-53): the tracks numbered, their case and
// spaces set right, the artist copied to the album's, the fields read in
// the files' names. Each gives the tracks their own values, which fill the
// editor's form: nothing is written before its « Enregistrer » (KAN-7).
import { mainNames } from "./names";
import { fieldError, MAX_NUMBER, type TagField, type TagValues } from "./tags";

/** A value for some tracks, by their id: a track left out keeps its own. */
export type PerTrack = ReadonlyMap<number, string>;

/** Why the tracks cannot be numbered from `start`; null when they can. */
export function numberError(start: string, tracks: number): string | null {
  const value = start.trim();
  const n = /^\d+$/.test(value) ? Number(value) : NaN;
  if (!(n >= 1 && n <= MAX_NUMBER)) return "Un nombre de 1 à 9 999.";
  if (n + tracks - 1 > MAX_NUMBER) return "Le dernier numéro dépasserait 9 999.";
  return null;
}

/** Track numbers in the order of `ids`, from `start`. */
export function numbered(ids: readonly number[], start: number): PerTrack {
  return new Map(ids.map((id, i) => [id, String(start + i)]));
}

/** No space at either end, one between words, none just inside brackets. */
export function tidySpaces(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .trim()
    .replace(/([([{]) /g, "$1")
    .replace(/ ([)\]}])/g, "$1");
}

/** Short words left in small letters inside a title, French and English. */
const SMALL = new Set([
  ...["le", "la", "les", "un", "une", "des", "du", "de", "et", "ou", "à", "au", "aux", "en"],
  ...["sur", "par", "a", "an", "the", "and", "or", "nor", "but", "of", "in", "on", "at", "to"],
  ...["for", "by", "as", "vs"],
]);

/** A word: letters, digits and apostrophes (« l'été », « don't »). */
const WORD = /[\p{L}\p{N}\p{M}'’]+/gu;
/** What starts a new part of a title: its next word takes a capital. */
const BREAK = /[([{:;!?.–—"“«/]|\s-|-\s/;
/** An elided article or preposition: « l'été », « d'amour ». */
const ELIDED = /^([ld])(['’])(.+)$/iu;

/**
 * A capital to each word (« la vie en rose » gives « La Vie en Rose »), its
 * spaces tidied. The short words stay small inside the title (« de », « la »,
 * « of », « the »…), never first or last, nor after a bracket, a colon or a
 * dash. A word with a capital past its first letter is left as written
 * (« AC/DC », « McCartney », « iPhone »); a title all in capitals, of
 * several words, is first put in small letters (« THE BEATLES »).
 */
export function capitalized(value: string): string {
  const tidy = tidySpaces(value);
  const shouting = tidy.includes(" ") && !/\p{Ll}/u.test(tidy);
  const text = shouting ? tidy.toLowerCase() : tidy;
  const words = [...text.matchAll(WORD)];
  let out = "";
  let at = 0;
  words.forEach((match, i) => {
    const gap = text.slice(at, match.index);
    const start = i === 0 || BREAK.test(gap);
    out += gap + titled(match[0], start, i === words.length - 1);
    at = match.index + match[0].length;
  });
  return out + text.slice(at);
}

/**
 * One word of a title: `start` of the title or of a part of it, or its
 * `last`. An elided article takes a capital at a start only.
 */
function titled(word: string, start: boolean, last: boolean): string {
  const elided = ELIDED.exec(word);
  if (elided) {
    const [, letter, mark, rest] = elided;
    const first = start ? letter.toUpperCase() : letter.toLowerCase();
    return first + mark + titled(rest, false, last);
  }
  if (/\p{Lu}/u.test(word.slice(1))) return word;
  const lower = word.toLowerCase();
  if (!start && !last && SMALL.has(lower)) return lower;
  const letter = word.search(/\p{L}/u);
  if (letter === -1) return word;
  return word.slice(0, letter) + word.charAt(letter).toUpperCase() + word.slice(letter + 1);
}

/**
 * Each track's artist as its album's artist, without the guests unless
 * `guests` (« A feat. B » gives « A », « A feat. B; C » gives « A; C »,
 * cut as the artists' page cuts it).
 * A track without an artist is left out.
 */
export function albumArtists(artists: PerTrack, guests: boolean): PerTrack {
  const copied = new Map<number, string>();
  for (const [id, artist] of artists) {
    const value = guests ? artist.trim() : mainNames(artist).join("; ");
    if (value !== "") copied.set(id, value);
  }
  return copied;
}

/** A template of the files' names, read: what to match, the fields it fills. */
export interface NameTemplate {
  pattern: RegExp;
  fields: TagField[];
  /** How many of the path's last parts it reads: 2 for `{album}\{titre}`. */
  parts: number;
}

/** The fields a template may name, as the tidying names them (KAN-29). */
const NAMES: Record<string, TagField | null> = {
  titre: "title",
  artiste: "artist",
  "artiste de l'album": "albumArtist",
  album: "album",
  piste: "track",
  disque: "disc",
  annee: "year",
  genre: "genre",
  // A part of the name to skip.
  "*": null,
};

/** Templates the tool proposes. */
export const NAME_TEMPLATES = [
  "{piste} - {titre}",
  "{artiste} - {titre}",
  "{piste} - {artiste} - {titre}",
  "{piste}. {titre}",
  "{album}\\{piste} - {titre}",
];

/** A field's name as written in a template, without case nor accents. */
function nameKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/’/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A literal part of a template: its spaces optional, `\` or `/` a folder. */
function literal(text: string): string {
  return text
    .split(/[\\/]/)
    .map((part) => part.split(/\s+/).map(escape).join("\\s*"))
    .join("\\\\");
}

/** What a field matches: numbers for the numbers, the least text otherwise. */
function group(field: TagField | null): string {
  if (field === null) return "[^\\\\]*?";
  if (field === "track" || field === "disc") return "(\\d{1,4})";
  if (field === "year") return "(\\d{4})";
  return "([^\\\\]+?)";
}

/**
 * A template of the files' names read (`{piste} - {titre}`, `\` between
 * folders), or why it cannot be: a field it does not know, a field twice,
 * none at all.
 */
export function readNameTemplate(template: string): NameTemplate | { error: string } {
  const fields: TagField[] = [];
  let pattern = "";
  let at = 0;
  for (const match of template.matchAll(/\{([^{}]*)\}/g)) {
    const key = nameKey(match[1]);
    if (!(key in NAMES)) return { error: `Champ inconnu : ${match[0]}.` };
    const field = NAMES[key];
    if (field !== null && fields.includes(field)) {
      return { error: `${match[0]} est deux fois dans le modèle.` };
    }
    if (field !== null) fields.push(field);
    pattern += literal(template.slice(at, match.index)) + group(field);
    at = match.index + match[0].length;
  }
  if (fields.length === 0) {
    return { error: "Le modèle ne lit aucun champ : écris-en un, comme {titre}." };
  }
  pattern += literal(template.slice(at));
  const parts = template.split(/[\\/]/).length;
  return { pattern: new RegExp(`^${pattern}$`, "iu"), fields, parts };
}

/** The last `parts` parts of a path, without the file's extension. */
export function nameTail(path: string, parts: number, extension = false): string | null {
  const all = path.split(/[\\/]/);
  if (all.length < parts) return null;
  const tail = all.slice(-parts).join("\\");
  return extension ? tail : tail.replace(/\.[^.\\]*$/, "");
}

/**
 * The fields `template` reads in a file's path, null when it does not
 * match. `underscores`: a `_` stands for a space. A number keeps its value
 * (« 03 » gives 3); a value no tag can hold is left out.
 */
export function readName(
  template: NameTemplate,
  path: string,
  underscores: boolean,
): TagValues | null {
  const tail = nameTail(path, template.parts);
  const text = tail !== null && underscores ? tail.replace(/_/g, " ") : tail;
  const match = text === null ? null : template.pattern.exec(text);
  if (!match) return null;
  const values: TagValues = {};
  template.fields.forEach((field, i) => {
    let value = tidySpaces(match[i + 1]);
    if (field === "track" || field === "disc") value = String(Number(value));
    if (value !== "" && fieldError(field, value) === null) values[field] = value;
  });
  return values;
}
