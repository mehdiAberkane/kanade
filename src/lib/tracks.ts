// The list of tracks (KAN-3): the rows the Rust side sends (listing.rs),
// the columns, the sort, the selection and the totals. All of it runs on
// the whole list at once, in memory: measured on 50,000 tracks, a sort
// takes about 150 ms; the table only draws the rows on screen.
import { formatNumber } from "./libraries";

/** One track as the Rust side sends it: an array, in this order. */
export type TrackRow = [
  id: number,
  libraryId: number,
  status: number,
  statusSinceMs: number | null,
  path: string,
  title: string,
  artist: string | null,
  albumArtist: string | null,
  album: string | null,
  track: number | null,
  disc: number | null,
  year: number | null,
  genre: string | null,
  format: string,
  durationMs: number | null,
  bitrateKbps: number | null,
  size: number,
  addedMs: number | null,
  modifiedMs: number,
  hasCover: boolean,
  untitled: boolean,
  favorite: boolean,
  rating: number,
  // KAN-26: the « Compositeur » and « Qualité » columns.
  composer: string | null,
  sampleRate: number | null,
  bitDepth: number | null,
  codec: string | null,
  lossless: boolean | null,
  // KAN-35: ReplayGain, in hundredths of a dB (-620 for -6.20 dB).
  trackGain: number | null,
  albumGain: number | null,
  // KAN-48: the built-in player's listens.
  plays: number,
  playedMs: number | null,
  skips: number,
];

type TrackStatus = "present" | "unreadable" | "missing";

export interface Track {
  id: number;
  libraryId: number;
  status: TrackStatus;
  statusSinceMs: number | null;
  path: string;
  /** The tag, or else the file name. */
  title: string;
  artist: string | null;
  albumArtist: string | null;
  album: string | null;
  track: number | null;
  disc: number | null;
  year: number | null;
  genre: string | null;
  format: string;
  durationMs: number | null;
  bitrateKbps: number | null;
  size: number;
  addedMs: number | null;
  modifiedMs: number;
  /** Its tags hold a picture: an album's cover comes from such a track. */
  hasCover: boolean;
  /** No title tag: `title` is the file's name. */
  untitled: boolean;
  /** The user's favourite (KAN-32). */
  favorite: boolean;
  /** The user's rating, 0 to 5 stars, 0 for none. */
  rating: number;
  composer: string | null;
  /** In hertz. */
  sampleRate: number | null;
  /** Bits per sample: none in an MP3 or an AAC. */
  bitDepth: number | null;
  /**
   * The codec inside an MP4 (AAC, ALAC), a WAV (MP3) or a WMA (WMA Pro, WMA Lossless); null for
   * the other formats.
   */
  codec: string | null;
  /** Kept without loss; null when unknown (a file not read yet). */
  lossless: boolean | null;
  /** Its ReplayGain, in hundredths of a dB; null when its tags hold none (KAN-35). */
  trackGain: number | null;
  /** Its album's ReplayGain, in hundredths of a dB. */
  albumGain: number | null;
  /** Times the built-in player played it (KAN-48). */
  plays: number;
  /** When it last played it, in ms since 1970; null if never. */
  playedMs: number | null;
  /** Times « Suivant » was pressed before it counted. */
  skips: number;
}

const STATUSES: TrackStatus[] = ["present", "unreadable", "missing"];

export function fromRow(row: TrackRow): Track {
  return {
    id: row[0],
    libraryId: row[1],
    status: STATUSES[row[2]] ?? "present",
    statusSinceMs: row[3],
    path: row[4],
    title: row[5],
    artist: row[6],
    albumArtist: row[7],
    album: row[8],
    track: row[9],
    disc: row[10],
    year: row[11],
    genre: row[12],
    format: row[13],
    durationMs: row[14],
    bitrateKbps: row[15],
    size: row[16],
    addedMs: row[17],
    modifiedMs: row[18],
    hasCover: row[19],
    untitled: row[20],
    favorite: row[21],
    rating: row[22],
    composer: row[23],
    sampleRate: row[24],
    bitDepth: row[25],
    codec: row[26],
    lossless: row[27],
    trackGain: row[28],
    albumGain: row[29],
    plays: row[30],
    playedMs: row[31],
    skips: row[32],
  };
}

// --- Formats ------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, "0");

/** 3:07, or 1:02:03 past an hour. */
export function formatDuration(ms: number | null): string {
  if (ms === null) return "";
  const seconds = Math.round(ms / 1000);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** A total: 42:10, or 12 h 34 min. */
export function formatTotalDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return formatDuration(ms);
  return `${formatNumber(Math.floor(minutes / 60))} h ${pad(minutes % 60)} min`;
}

const decimal = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });

/** Sizes as Windows shows them: 512 Ko, 24,3 Mo, 1,2 Go. */
export function formatSize(bytes: number): string {
  const units = ["octets", "Ko", "Mo", "Go", "To"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? value : decimal.format(value)} ${units[unit]}`;
}

const kilohertz = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });

/** « Sans perte · 24 bits · 96 kHz », « Avec perte (AAC) · 44,1 kHz »; empty when unknown. */
function qualityText(track: Track): string {
  if (track.lossless === null) return "";
  const kind =
    (track.lossless ? "Sans perte" : "Avec perte") + (track.codec ? ` (${track.codec})` : "");
  return [
    kind,
    track.bitDepth !== null && `${String(track.bitDepth)} bits`,
    track.sampleRate !== null && `${kilohertz.format(track.sampleRate / 1000)} kHz`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Lossless first, by bits then rate; lossy after, by bitrate then rate. */
function qualityRank(track: Track): number | null {
  if (track.lossless === null) return null;
  const rate = track.sampleRate ?? 0;
  return track.lossless
    ? 2e9 + (track.bitDepth ?? 0) * 1e6 + rate
    : 1e9 + (track.bitrateKbps ?? 0) * 1e3 + rate / 1000;
}

const hundredths = new Intl.NumberFormat("fr-FR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** A ReplayGain (KAN-35), given in hundredths of a dB: « −6,20 dB », « +1,50 dB ». */
export function formatGain(gain: number): string {
  const sign = gain < 0 ? "−" : gain > 0 ? "+" : "";
  return `${sign}${hundredths.format(Math.abs(gain) / 100)} dB`;
}

/** « −6,20 dB (album −5,80 dB) »; empty without ReplayGain. */
function gainText(track: Track): string {
  if (track.trackGain === null) return "";
  const own = formatGain(track.trackGain);
  return track.albumGain === null ? own : `${own} (album ${formatGain(track.albumGain)})`;
}

const shortDate = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short" });

export function formatDate(ms: number | null, timeZone?: string): string {
  if (ms === null) return "";
  return timeZone
    ? new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeZone }).format(ms)
    : shortDate.format(ms);
}

// --- Columns ------------------------------------------------------------

type ColumnId =
  | "title"
  | "artist"
  | "albumArtist"
  | "composer"
  | "album"
  | "track"
  | "disc"
  | "duration"
  | "year"
  | "genre"
  | "format"
  | "bitrate"
  | "quality"
  | "replayGain"
  | "size"
  | "added"
  | "modified"
  | "path"
  | "library"
  | "favorite"
  | "rating"
  | "plays"
  | "played"
  | "skips";

/** What a column needs from outside the track: the libraries' names. */
export interface Context {
  libraryNames: Map<number, string>;
  /** Their folders: the track menu offers to leave out a sub-folder (KAN-43). */
  libraryRoots?: Map<number, string>;
}

interface Column {
  id: ColumnId;
  label: string;
  /** Its width; of a column of text, its part of the room left (KAN-189). */
  width: number;
  /** A column of text gives way down to this width; the others keep theirs. */
  min?: number;
  /** Numbers align right. */
  numeric: boolean;
  /** How it sorts: as text (articles may be ignored), as numbers, or as albums. */
  sort: "text" | "articles" | "number" | "album";
  /** The value it sorts by; null or "" goes last. */
  value: (track: Track, context: Context) => string | number | null;
  text: (track: Track, context: Context) => string;
}

const show = (value: string | number | null) => (value === null ? "" : String(value));

function column(
  id: ColumnId,
  label: string,
  width: number,
  sort: Column["sort"],
  value: Column["value"],
  text: Column["text"] = (track, context) => show(value(track, context)),
): Column {
  return { id, label, width, min: LEAST[id], numeric: sort === "number", sort, value, text };
}

/**
 * The columns of text, and the least each one takes (KAN-189): its name, and
 * the first words of what it holds. The ten columns first shown hold, at
 * their least, in a window of 1,440 px with « En cours » open.
 */
const LEAST: Partial<Record<ColumnId, number>> = {
  title: 104,
  artist: 80,
  albumArtist: 136,
  composer: 100,
  album: 80,
  genre: 58,
  path: 160,
  library: 104,
};

export const COLUMNS: Column[] = [
  column("title", "Titre", 280, "articles", (t) => t.title),
  // KAN-32: drawn as buttons by the list; unmarked tracks sort last.
  column(
    "favorite",
    "Favori",
    60,
    "number",
    (t) => (t.favorite ? 1 : null),
    (t) => (t.favorite ? "♥" : ""),
  ),
  column("artist", "Artiste", 200, "articles", (t) => t.artist),
  column("albumArtist", "Artiste de l'album", 200, "articles", (t) => t.albumArtist),
  // KAN-26: hidden at first.
  column("composer", "Compositeur", 180, "articles", (t) => t.composer),
  column("album", "Album", 220, "album", (t) => t.album),
  column("track", "N°", 48, "number", (t) => t.track),
  column("disc", "Disque", 64, "number", (t) => t.disc),
  column(
    "duration",
    "Durée",
    62,
    "number",
    (t) => t.durationMs,
    (t) => formatDuration(t.durationMs),
  ),
  column("year", "Année", 60, "number", (t) => t.year),
  column("genre", "Genre", 140, "text", (t) => t.genre),
  column(
    "rating",
    "Note",
    120,
    "number",
    (t) => t.rating || null,
    (t) => "★".repeat(t.rating),
  ),
  // KAN-48: hidden at first; tracks never played (or never skipped) last.
  column("plays", "Écoutes", 90, "number", (t) => t.plays || null),
  column(
    "played",
    "Dernière écoute",
    130,
    "number",
    (t) => t.playedMs,
    (t) => formatDate(t.playedMs),
  ),
  column("skips", "Passages", 90, "number", (t) => t.skips || null),
  column("format", "Format", 64, "text", (t) => t.format),
  column(
    "bitrate",
    "Débit",
    90,
    "number",
    (t) => t.bitrateKbps,
    (t) => (t.bitrateKbps === null ? "" : `${t.bitrateKbps} kb/s`),
  ),
  column("quality", "Qualité", 210, "number", qualityRank, qualityText),
  // KAN-35: hidden at first; the loudest tracks (the most taken down) first.
  column("replayGain", "ReplayGain", 200, "number", (t) => t.trackGain, gainText),
  column(
    "size",
    "Taille",
    90,
    "number",
    (t) => t.size,
    (t) => formatSize(t.size),
  ),
  column(
    "added",
    "Ajouté le",
    100,
    "number",
    (t) => t.addedMs,
    (t) => formatDate(t.addedMs),
  ),
  column(
    "modified",
    "Modifié le",
    100,
    "number",
    (t) => t.modifiedMs,
    (t) => formatDate(t.modifiedMs),
  ),
  column("path", "Chemin", 360, "text", (t) => t.path),
  column("library", "Bibliothèque", 140, "text", (t, c) => c.libraryNames.get(t.libraryId) ?? null),
];

const BY_ID = new Map(COLUMNS.map((c) => [c.id, c]));

export function columnById(id: string): Column | undefined {
  return BY_ID.get(id as ColumnId);
}

/** Widths of a version before KAN-189 that were the default ones, not chosen. */
const FORMER_WIDTHS: Partial<Record<ColumnId, number>> = {
  favorite: 64,
  track: 56,
  duration: 72,
  year: 64,
  rating: 100,
  format: 90,
};

/** The columns shown at first. */
const DEFAULT_SHOWN = new Set<ColumnId>([
  "title",
  "favorite",
  "artist",
  "album",
  "track",
  "duration",
  "year",
  "genre",
  "rating",
]);

/** Widths a column may take, in pixels, as the Rust side keeps them. */
const COLUMN_MIN = 40;
const COLUMN_MAX = 2000;

/** The list's layout, kept by the Rust side (track_view_get / _set). */
interface ColumnPref {
  id: string;
  /**
   * In pixels when chosen; else what the column takes by default, or its
   * part of the room left when it holds text.
   */
  width: number;
  visible: boolean;
  /** Set by the user (KAN-189): kept as it is. Absent from a layout before it. */
  chosen?: boolean;
}

/** A column and its direction. */
interface SortKey {
  column: string;
  descending: boolean;
}

export interface SortPref extends SortKey {
  /**
   * The column that orders the tracks the first one finds equal (KAN-113):
   * Maj+clic on a header. Absent from a layout kept before it.
   */
  then?: SortKey;
}

export interface TrackView {
  /** Those of the display shown: the table, or the rows with covers. */
  columns: ColumnPref[];
  sort: SortPref | null;
  /**
   * Rows with their covers, the artist under the title, rather than the
   * table (KAN-202). Absent from a layout kept before it: the table.
   */
  covers?: boolean;
  /** The columns of the other display, as they were left. */
  others?: ColumnPref[];
}

const firstPref = (c: Column): ColumnPref => ({
  id: c.id,
  width: c.width,
  visible: DEFAULT_SHOWN.has(c.id),
  chosen: false,
});

/** The columns first shown beside a cover, in this order: the artist is under the title. */
const BESIDE_COVERS: ColumnId[] = ["title", "album", "duration", "favorite"];

/** The columns of a display as it is first shown: the table, or the rows with covers. */
export function defaultColumns(covers: boolean): ColumnPref[] {
  if (!covers) return COLUMNS.map(firstPref);
  const beside = new Set(BESIDE_COVERS);
  return [
    ...BESIDE_COVERS.map((id) => ({ ...firstPref(columnById(id) as Column), visible: true })),
    ...COLUMNS.filter((c) => !beside.has(c.id)).map((c) => ({ ...firstPref(c), visible: false })),
  ];
}

export function defaultView(): TrackView {
  return {
    columns: defaultColumns(false),
    sort: null,
    covers: false,
    others: defaultColumns(true),
  };
}

/** The other display, or the same: each keeps its own columns (KAN-202). */
export function withCovers(view: TrackView, covers: boolean): TrackView {
  if ((view.covers ?? false) === covers) return view;
  return { ...view, covers, columns: view.others ?? defaultColumns(covers), others: view.columns };
}

/**
 * A kept layout made whole: columns this version does not know dropped;
 * new ones (the favourite and the rating, KAN-32) put back after the
 * column they follow by default, shown if they are by default; the title
 * always shown.
 */
export function completeView(view: TrackView | null): TrackView {
  if (!view) return defaultView();
  const covers = view.covers ?? false;
  return {
    columns: completeColumns(view.columns, covers),
    sort: knownSort(view.sort),
    covers,
    others: completeColumns(view.others ?? [], !covers),
  };
}

function completeColumns(kept: ColumnPref[], covers: boolean): ColumnPref[] {
  const known = kept.filter((c) => BY_ID.has(c.id as ColumnId));
  const listed = new Set(known.map((c) => c.id));
  const whole = [...known];
  const first = defaultColumns(covers);
  first.forEach((c, i) => {
    if (listed.has(c.id)) return;
    // The one before is there by now: kept, or put back just before.
    const after = i === 0 ? -1 : whole.findIndex((k) => k.id === first[i - 1].id);
    whole.splice(after + 1, 0, c);
  });
  return whole.map((c) => ({
    ...keptWidth(c),
    visible: c.id === "title" || c.visible,
  }));
}

/** The width of a column kept: the user's, or the one of this version. */
function keptWidth(pref: ColumnPref): ColumnPref {
  const def = columnById(pref.id) as Column;
  // Before KAN-189, a width that was not the default one had been chosen.
  const chosen = pref.chosen ?? (pref.width !== def.width && pref.width !== FORMER_WIDTHS[def.id]);
  if (chosen || (def.min !== undefined && pref.chosen === false)) return { ...pref, chosen };
  return { ...pref, width: def.width, chosen };
}

/**
 * How the columns shown share the width of the list (KAN-189), for a grid:
 * a width chosen as it is; numbers as wide as they need, following the size
 * of the text; the columns of text the room left, each its part, down to the
 * least it takes. `least` is the width under which the list scrolls. The
 * title may have its cover beside it (`covered`, KAN-66, KAN-202).
 */
export function columnTracks(
  columns: Omit<ColumnPref, "visible">[],
  covered = false,
): { template: string; least: string } {
  let pixels = 0;
  let rems = 0;
  const template = columns.map(({ id, width, chosen }) => {
    const min = columnById(id)?.min;
    if (chosen) {
      pixels += width;
      return `${String(width)}px`;
    }
    const cover = covered && id === "title" ? COVER : 0;
    const rem = ((min ?? width) + cover) / 16;
    rems += rem;
    return min === undefined
      ? `${String(rem)}rem`
      : `minmax(${String(rem)}rem, ${String(width)}fr)`;
  });
  return { template: template.join(" "), least: `calc(${String(pixels)}px + ${String(rems)}rem)` };
}

/** The room a cover takes in a row: its width and what sets it apart. */
const COVER = 50;

const inRange = (width: number) => Math.round(Math.min(COLUMN_MAX, Math.max(COLUMN_MIN, width)));

/**
 * The columns once the user has made one `to` pixels wide, `seen` being how
 * wide each one shown was before. What is on its left stays where it is: the
 * columns of text on its right give, or take, the difference.
 */
export function resizeColumn(
  columns: ColumnPref[],
  id: string,
  to: number,
  seen: Map<string, number>,
): ColumnPref[] {
  const at = columns.findIndex((c) => c.id === id);
  const width = inRange(to);
  const shares = (c: ColumnPref) =>
    c.visible && !c.chosen && c.id !== id && columnById(c.id)?.min !== undefined;
  const wide = (c: ColumnPref) => seen.get(c.id) ?? c.width;
  const right = columns.filter((c, i) => i > at && shares(c)).reduce((sum, c) => sum + wide(c), 0);
  const left = Math.max(0, right - (width - wide(columns[at])));
  return columns.map((c, i) => {
    if (c.id === id) return { ...c, width, chosen: true };
    if (!shares(c)) return c;
    return { ...c, width: inRange(i > at ? (wide(c) * left) / right : wide(c)) };
  });
}

/** The columns with `id` back to the width it takes by itself. */
export function releaseColumn(columns: ColumnPref[], id: string): ColumnPref[] {
  const width = columnById(id)?.width;
  return columns.map((c) =>
    c.id === id && width !== undefined ? { ...c, width, chosen: false } : c,
  );
}

/** The columns with `id` moved before that one, or after the last one shown (null). */
export function moveColumn(columns: ColumnPref[], id: string, before: string | null): ColumnPref[] {
  if (id === before) return columns;
  const moved = columns.filter((c) => c.id === id);
  const others = columns.filter((c) => c.id !== id);
  const at =
    before === null
      ? others.map((c) => c.visible).lastIndexOf(true) + 1
      : others.findIndex((c) => c.id === before);
  return [...others.slice(0, at), ...moved, ...others.slice(at)];
}

const knownColumn = (key: SortKey) => BY_ID.has(key.column as ColumnId);

/** A kept sort this version reads: its columns known, the second another one. */
function knownSort(sort: SortPref | null): SortPref | null {
  if (!sort || !knownColumn(sort)) return null;
  const { then, ...first } = sort;
  return then && knownColumn(then) && then.column !== sort.column
    ? { ...first, then: { column: then.column, descending: then.descending } }
    : first;
}

/**
 * The sort after a click on the header of `column`; with Maj (`also`), as
 * the second column (KAN-113). A click on the first column turns it the
 * other way, the second kept; on another, that one alone. Maj+clic adds a
 * second column, turns it the other way, then takes it away.
 */
export function nextSort(sort: SortPref | null, column: string, also: boolean): SortPref {
  if (!sort) return { column, descending: false };
  if (sort.column === column) return { ...sort, descending: !sort.descending };
  if (!also) return { column, descending: false };
  const first = { column: sort.column, descending: sort.descending };
  if (sort.then?.column !== column) return { ...first, then: { column, descending: false } };
  return sort.then.descending ? first : { ...first, then: { column, descending: true } };
}

// --- Sort ---------------------------------------------------------------

/** Accents and case aside, numbers in natural order (« Piste 2 » before « Piste 10 »). */
export const collator = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });

/**
 * The last tie-break, code point by code point: two texts the collator
 * takes as equal (« Strauß », « Strauss ») still get a fixed order.
 */
export function byCode(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

const ARTICLE = /^(?:(?:the|an?|le|la|les)\s+|l['’]\s*)(?=\S)/i;

/** « The Beatles » sorts as « Beatles »; « The » alone stays. */
export function withoutArticle(text: string): string {
  return text.replace(ARTICLE, "");
}

/**
 * A rank per item for one text value: equal texts share it, empty ones
 * get -1. Sorting the distinct values once is far cheaper than comparing
 * texts at each step of a sort (tracks, albums, artists).
 */
export function textRanks<T>(items: T[], value: (item: T) => string | null): Int32Array {
  const texts = items.map(value);
  const distinct = [...new Set(texts.filter((t): t is string => !!t))].sort(collator.compare);
  const rankOf = new Map<string, number>();
  let rank = -1;
  let previous = "";
  for (const text of distinct) {
    // Texts the collator takes as equal (« Été », « ete ») share a rank.
    if (rank < 0 || collator.compare(previous, text) !== 0) rank += 1;
    rankOf.set(text, rank);
    previous = text;
  }
  // Every text has its rank: only an empty one gets -1.
  return Int32Array.from(texts, (t) => (t ? (rankOf.get(t) as number) : -1));
}

/** Empty values (rank -1, or null) last, whatever the direction. */
export function compareRanks(a: number, b: number, direction: number): number {
  if (a === b) return 0;
  if (a < 0) return 1;
  if (b < 0) return -1;
  return (a - b) * direction;
}

/** The columns that read what changes in place (KAN-86): favourite, rating, listens. */
const MARK_COLUMNS: ReadonlySet<string> = new Set([
  "favorite",
  "rating",
  "plays",
  "played",
  "skips",
]);

/** Whether this sort reads the marks, so sorts again when they change; its second column too. */
export function sortReadsMarks(sort: SortPref | null): boolean {
  return (
    sort !== null &&
    (MARK_COLUMNS.has(sort.column) ||
      (sort.then !== undefined && MARK_COLUMNS.has(sort.then.column)))
  );
}

export interface SortOptions {
  ignoreArticles: boolean;
  context: Context;
}

/**
 * The tracks in the order of the list: by `sort`, then by its second
 * column (KAN-113), then in the base order (album artist, album, disc,
 * track), so that equal values keep a stable, predictable order. Without
 * `sort`, the base order.
 */
export function sortTracks(tracks: Track[], sort: SortPref | null, options: SortOptions): Track[] {
  const article = (text: string | null) =>
    text && options.ignoreArticles ? withoutArticle(text) : text;
  const artist = textRanks(tracks, (t) => article(t.albumArtist ?? t.artist));
  const album = textRanks(tracks, (t) => t.album);
  const disc = tracks.map((t) => t.disc ?? 0);
  const number = tracks.map((t) => t.track ?? 0);
  const base = (x: number, y: number) =>
    compareRanks(artist[x], artist[y], 1) ||
    compareRanks(album[x], album[y], 1) ||
    disc[x] - disc[y] ||
    number[x] - number[y] ||
    tracks[x].id - tracks[y].id;

  /** How one column orders two tracks, by their places in `tracks`. */
  const by = (key: SortKey | undefined): ((x: number, y: number) => number) => {
    const chosen = key ? columnById(key.column) : undefined;
    if (!key || !chosen) return () => 0;
    const direction = key.descending ? -1 : 1;
    if (chosen.sort === "number") {
      const values = tracks.map((t) => chosen.value(t, options.context) as number | null);
      return (x, y) => {
        const a = values[x];
        const b = values[y];
        if (a === b) return 0;
        if (a === null) return 1;
        if (b === null) return -1;
        return (a - b) * direction;
      };
    }
    if (chosen.sort === "album") {
      // The album, then its discs and tracks in their order.
      return (x, y) =>
        compareRanks(album[x], album[y], direction) || disc[x] - disc[y] || number[x] - number[y];
    }
    const ranks = textRanks(tracks, (t) => {
      const text = chosen.value(t, options.context) as string | null;
      return chosen.sort === "articles" ? article(text) : text;
    });
    return (x, y) => compareRanks(ranks[x], ranks[y], direction);
  };
  const first = by(sort ?? undefined);
  const then = by(sort?.then);
  return tracks
    .map((_, i) => i)
    .sort((x, y) => first(x, y) || then(x, y) || base(x, y))
    .map((i) => tracks[i]);
}

/** For the album and artist keys: no accents, no case. */
export function searchable(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

// --- Selection ----------------------------------------------------------

export interface Selection {
  ids: Set<number>;
  /** Where a Maj + clic range starts. */
  anchor: number | null;
  /** The row the keyboard is on. */
  focus: number | null;
}

export const NO_SELECTION: Selection = { ids: new Set(), anchor: null, focus: null };

/** A click, with Ctrl (add or remove) or Maj (range from the anchor). */
export function clickRow(
  selection: Selection,
  order: Track[],
  id: number,
  modifiers: { ctrl: boolean; shift: boolean },
): Selection {
  if (modifiers.shift && selection.anchor !== null) {
    return { ...selection, ids: range(order, selection.anchor, id), focus: id };
  }
  if (modifiers.ctrl) {
    const ids = new Set(selection.ids);
    if (ids.has(id)) ids.delete(id);
    else ids.add(id);
    return { ids, anchor: id, focus: id };
  }
  return { ids: new Set([id]), anchor: id, focus: id };
}

function range(order: Track[], from: number, to: number): Set<number> {
  const a = order.findIndex((t) => t.id === from);
  const b = order.findIndex((t) => t.id === to);
  if (a < 0 || b < 0) return new Set([to]);
  const [start, end] = a <= b ? [a, b] : [b, a];
  return new Set(order.slice(start, end + 1).map((t) => t.id));
}

/** The focus moved to `index` (arrows, pages, Début, Fin); Maj extends. */
export function moveTo(
  selection: Selection,
  order: Track[],
  index: number,
  extend: boolean,
): Selection {
  if (order.length === 0) return selection;
  const target = order[Math.max(0, Math.min(order.length - 1, index))];
  if (extend && selection.anchor !== null) {
    return { ...selection, ids: range(order, selection.anchor, target.id), focus: target.id };
  }
  return { ids: new Set([target.id]), anchor: target.id, focus: target.id };
}

export function selectAll(order: Track[], selection: Selection): Selection {
  return { ...selection, ids: new Set(order.map((t) => t.id)) };
}

// --- Totals -------------------------------------------------------------

export interface Totals {
  count: number;
  durationMs: number;
  size: number;
}

export function totals(tracks: Track[]): Totals {
  let durationMs = 0;
  let size = 0;
  for (const t of tracks) {
    durationMs += t.durationMs ?? 0;
    size += t.size;
  }
  return { count: tracks.length, durationMs, size };
}

/** The line under the list: the selection's totals, or the list's. */
export function statusLine(list: Totals, selected: Totals | null): string {
  const of = (t: Totals) => `${formatTotalDuration(t.durationMs)} · ${formatSize(t.size)}`;
  const count = (n: number) => `${formatNumber(n)} ${n > 1 ? "morceaux" : "morceau"}`;
  if (selected && selected.count > 1) {
    return `${formatNumber(selected.count)} sélectionnés sur ${count(list.count)} · ${of(selected)}`;
  }
  return `${count(list.count)} · ${of(list)}`;
}
