// Search and filters (KAN-6), in memory like the list's sort (KAN-3): every
// track's text is normalized once, and each search goes through them all
// (see the measure in search.test.ts). No SQL, so nothing typed can reach
// a query: a « " » or a « % » is a character like any other.
import { ratingText } from "./marks";
import { namesOf } from "./names";
import { searchable, type Track } from "./tracks";

// --- Search ---------------------------------------------------------------

/**
 * The text a search compares: what `searchable` gives for the sort and the
 * grouping (no case, no accents), and no punctuation either, so that
 * « acdc » finds « AC/DC ». Emojis and symbols go too. One pass does it:
 * once decomposed, an accent is a mark, neither letter nor digit.
 */
export function searchText(text: string): string {
  return text
    .normalize("NFD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The words of a search, each to be found somewhere in a track. */
export function searchWords(query: string): string[] {
  return searchText(query).split(" ").filter(Boolean);
}

/**
 * Where the words of a search are in a text, as it is written: its parts
 * from and up to, in order, none over another. « acdc » is all of « AC/DC ».
 */
export function foundIn(text: string, words: string[]): [number, number][] {
  if (words.length === 0) return [];
  // The text as `searchText` makes it, and where each of its letters was.
  let plain = "";
  const from: number[] = [];
  const to: number[] = [];
  let at = 0;
  for (const char of text) {
    const end = at + char.length;
    const letters = /\s/.test(char) ? " " : searchText(char);
    // An accent of its own goes with the letter before it.
    if (letters === "" && /\p{M}/u.test(char) && to.length > 0) to[to.length - 1] = end;
    plain += letters;
    for (let i = 0; i < letters.length; i++) {
      from.push(at);
      to.push(end);
    }
    at = end;
  }
  const parts: [number, number][] = [];
  for (const word of words) {
    for (let i = plain.indexOf(word); i >= 0; i = plain.indexOf(word, i + word.length)) {
      parts.push([from[i], to[i + word.length - 1]]);
    }
  }
  const apart: [number, number][] = [];
  for (const [start, end] of parts.sort((a, b) => a[0] - b[0])) {
    const last = apart[apart.length - 1] as [number, number] | undefined;
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else apart.push([start, end]);
  }
  return apart;
}

function fileName(path: string): string {
  const end = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return path.slice(end + 1);
}

/** What a track is searched by, said in the empty field. */
export const SEARCH_HINT = "Titre, artiste, album, genre, compositeur…";

/** Each track's text, made once per track list. */
const haystacks = new WeakMap<Track, string>();

/**
 * What a track is searched by: title, artist, album artist, album, genre
 * and file name (useful without tags). Normalized in one go (the costly
 * part); the line breaks between the fields become spaces, so that a word
 * does not run from one field into the next.
 */
export function haystack(track: Track): string {
  let text = haystacks.get(track);
  if (text === undefined) {
    text = ` ${searchText(
      [
        track.title,
        track.artist,
        track.albumArtist,
        track.album,
        track.composer,
        track.genre,
        fileName(track.path),
      ].join("\n"),
    )} `;
    haystacks.set(track, text);
  }
  return text;
}

/** How many tracks are prepared at a time, between two moments for the page. */
const WARM_STEP = 1_000;

/**
 * Prepares the tracks' text a bit at a time, so that the first search does
 * not wait for all of them. Returns how to stop (a new list came).
 */
export function warmSearch(tracks: Track[]): () => void {
  let next = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const step = () => {
    const end = Math.min(tracks.length, next + WARM_STEP);
    for (; next < end; next++) haystack(tracks[next]);
    if (next < tracks.length) timer = setTimeout(step, 0);
  };
  timer = setTimeout(step, 0);
  return () => {
    clearTimeout(timer);
  };
}

/** Every word is in the track, in any field and any order. */
function matchesWords(track: Track, words: string[]): boolean {
  if (words.length === 0) return true;
  const text = haystack(track);
  return words.every((word) => text.includes(word));
}

// --- Filters --------------------------------------------------------------

/**
 * The formats the built-in player plays, as the index names them (`READ` of
 * audio/mod.rs; a Rust test keeps both the same).
 */
export const PLAYED_FORMATS = ["MP3", "FLAC", "MP4", "Ogg Vorbis", "Opus", "WAV", "AIFF"];

/** Formats that keep all of the sound, for a file not read yet. MP4 may be ALAC: see isLossless. */
const LOSSLESS = new Set(["FLAC", "WAV", "AIFF", "APE", "WavPack"]);
/** An MP4 this rich is ALAC; AAC stays well under it. */
const ALAC_FROM_KBPS = 500;
const LOSSY = new Set(["MP3", "AAC", "MP4", "Ogg Vorbis", "Opus", "Musepack", "Speex"]);

/** What the index says (KAN-26), else a guess from the format: a file not read yet. */
export function isLossless(track: Track): boolean {
  if (track.lossless !== null) return track.lossless;
  if (track.format === "MP4") return (track.bitrateKbps ?? 0) >= ALAC_FROM_KBPS;
  return LOSSLESS.has(track.format);
}

export function isLossy(track: Track): boolean {
  if (track.lossless !== null) return !track.lossless;
  return LOSSY.has(track.format) && !isLossless(track);
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** In minutes, the end left out. */
const DURATIONS = {
  short: { label: "Moins de 2 min", from: 0, to: 2 },
  medium: { label: "2 à 5 min", from: 2, to: 5 },
  long: { label: "5 à 10 min", from: 5, to: 10 },
  veryLong: { label: "Plus de 10 min", from: 10, to: Infinity },
} as const;
type Duration = keyof typeof DURATIONS;

const lasts = (ms: number, d: Duration) =>
  ms >= DURATIONS[d].from * MINUTE && ms < DURATIONS[d].to * MINUTE;

/**
 * Durations that follow each other as one, in whole seconds, both ends
 * kept, as a rule bounds them (rules.ts); null when they do not, or are all.
 */
export function durationRange(
  durations: Duration[],
): { minSeconds?: number; maxSeconds?: number } | null {
  const ranges = durations.map((d) => DURATIONS[d]).sort((a, b) => a.from - b.from);
  if (ranges.some((r, i) => i > 0 && r.from !== ranges[i - 1].to)) return null;
  const { from } = ranges[0];
  const { to } = ranges[ranges.length - 1];
  if (from === 0 && to === Infinity) return null;
  return {
    ...(from > 0 ? { minSeconds: from * 60 } : {}),
    ...(to < Infinity ? { maxSeconds: to * 60 - 1 } : {}),
  };
}

const RECENT = { 7: "7 derniers jours", 30: "30 derniers jours", 90: "3 derniers mois" };
export type Recent = 7 | 30 | 90;

const MIN_BITRATES = [128, 192, 256, 320] as const;
export type MinBitrate = (typeof MIN_BITRATES)[number];

const MIN_RATINGS = [1, 2, 3, 4, 5] as const;
export type MinRating = (typeof MIN_RATINGS)[number];
const minRatingText = (n: MinRating) => (n === 5 ? "5 étoiles" : `${ratingText(n)} ou plus`);

/** The filters chosen. Within a group, any choice will do; groups add up. */
export interface Filters {
  /** By `searchable` genre; "" for no genre. */
  genres: string[];
  /** 1960 for the sixties; 0 for no year. */
  decades: number[];
  formats: string[];
  quality: ("lossless" | "lossy")[];
  minBitrate: MinBitrate | null;
  durations: Duration[];
  /** Added in the last 7, 30 or 90 days. */
  recent: Recent | null;
  /** No picture in the tags (a cover.jpg beside the files does not count). */
  noCover: boolean;
  /** No artist, album, year or track number in the tags. */
  incomplete: boolean;
  /** No ReplayGain in the tags: the loudness to analyse (KAN-35). */
  noGain: boolean;
  /** The user's favourites only (KAN-32). */
  favorite: boolean;
  /** Never played by the built-in player, nor in an imported file (KAN-50). */
  neverPlayed: boolean;
  minRating: MinRating | null;
}

export const NO_FILTERS: Filters = {
  genres: [],
  decades: [],
  formats: [],
  quality: [],
  minBitrate: null,
  durations: [],
  recent: null,
  noCover: false,
  incomplete: false,
  noGain: false,
  favorite: false,
  neverPlayed: false,
  minRating: null,
};

export type FilterGroup = keyof Filters;

/** A genre of a track: its key, and how its tag writes it. */
export interface GenreName {
  /** "" for no genre. */
  key: string;
  name: string;
}

const NO_GENRE_NAME: GenreName[] = [{ key: "", name: "" }];
const genresRead = new Map<string, GenreName[]>();

/**
 * The genres of a track, each once (KAN-59: « Rock; Pop » is both), never
 * none: read once per spelling of the tag, there are few of them. The
 * filter, the statistics and the « Genres » tab (KAN-111) all recognize a
 * genre by its key.
 */
export function genresOf(track: Track): GenreName[] {
  if (!track.genre) return NO_GENRE_NAME;
  let genres = genresRead.get(track.genre);
  if (genres === undefined) {
    const names = namesOf(track.genre);
    genres =
      names.length === 0 ? NO_GENRE_NAME : names.map((name) => ({ key: searchable(name), name }));
    genresRead.set(track.genre, genres);
  }
  return genres;
}
const decadeOf = (track: Track) => (track.year === null ? 0 : Math.floor(track.year / 10) * 10);

/** Whether a track passes one group of filters; a group without choice lets all pass. */
function passes(track: Track, group: FilterGroup, filters: Filters, now: number): boolean {
  switch (group) {
    case "genres":
      return (
        filters.genres.length === 0 ||
        genresOf(track).some(({ key }) => filters.genres.includes(key))
      );
    case "decades":
      return filters.decades.length === 0 || filters.decades.includes(decadeOf(track));
    case "formats":
      return filters.formats.length === 0 || filters.formats.includes(track.format);
    case "quality":
      return (
        filters.quality.length === 0 ||
        (filters.quality.includes("lossless") && isLossless(track)) ||
        (filters.quality.includes("lossy") && isLossy(track))
      );
    case "minBitrate":
      return filters.minBitrate === null || (track.bitrateKbps ?? 0) >= filters.minBitrate;
    case "durations":
      return (
        filters.durations.length === 0 ||
        (track.durationMs !== null &&
          filters.durations.some((d) => lasts(track.durationMs as number, d)))
      );
    case "recent":
      return (
        filters.recent === null ||
        (track.addedMs !== null && now - track.addedMs <= filters.recent * DAY)
      );
    case "noCover":
      return !filters.noCover || !track.hasCover;
    case "incomplete":
      return (
        !filters.incomplete ||
        !track.artist ||
        !track.album ||
        track.year === null ||
        track.track === null
      );
    case "noGain":
      return !filters.noGain || track.trackGain === null;
    case "favorite":
      return !filters.favorite || track.favorite;
    case "neverPlayed":
      return !filters.neverPlayed || track.plays === 0;
    case "minRating":
      return filters.minRating === null || track.rating >= filters.minRating;
  }
}

const GROUPS = Object.keys(NO_FILTERS) as FilterGroup[];

/** The search and the filters, as one test of a track. */
export function matcher(
  query: string,
  filters: Filters,
  now: number,
  except?: FilterGroup,
): (track: Track) => boolean {
  const words = searchWords(query);
  const groups = GROUPS.filter((g) => g !== except && isActive(filters, g));
  return (track) =>
    matchesWords(track, words) && groups.every((g) => passes(track, g, filters, now));
}

/**
 * Whether these filters read the marks (favourite, listens, rating), so
 * filter again when they change in place (KAN-86).
 */
export function readsMarks(filters: Filters): boolean {
  return filters.favorite || filters.neverPlayed || filters.minRating !== null;
}

export function isActive(filters: Filters, group: FilterGroup): boolean {
  const value = filters[group];
  if (Array.isArray(value)) return value.length > 0;
  return value !== null && value !== false;
}

/** How many filters are chosen, each choice counting once. */
export function filterCount(filters: Filters): number {
  return GROUPS.reduce((n, g) => {
    const value = filters[g];
    return n + (Array.isArray(value) ? value.length : isActive(filters, g) ? 1 : 0);
  }, 0);
}

// --- What the panel offers, with the tracks each choice would leave ------

export interface Choice<T> {
  value: T;
  label: string;
  /** Tracks left with this choice, the other groups as they are. */
  count: number;
}

export interface Facets {
  genres: Choice<string>[];
  decades: Choice<number>[];
  formats: Choice<string>[];
  quality: Choice<"lossless" | "lossy">[];
  minBitrate: Choice<MinBitrate>[];
  durations: Choice<Duration>[];
  recent: Choice<Recent>[];
  noCover: number;
  incomplete: number;
  noGain: number;
  favorite: number;
  neverPlayed: number;
  minRating: Choice<MinRating>[];
}

function counted<K>(tracks: Track[], keyOf: (t: Track) => K): Map<K, number> {
  const counts = new Map<K, number>();
  for (const t of tracks) {
    const key = keyOf(t);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * The choices of each group and the tracks each would leave: the search
 * and the other groups apply, not the group's own choices (so that ticking
 * Jazz does not hide Rock's count).
 */
export function facets(tracks: Track[], query: string, filters: Filters, now: number): Facets {
  // The search once, then each chosen group once per track: every count
  // below only reads these answers.
  const words = searchWords(query);
  const found = tracks.filter((t) => matchesWords(t, words));
  const active = GROUPS.filter((g) => isActive(filters, g));
  const answers = active.map((g) => found.map((t) => passes(t, g, filters, now)));
  const without = (group: FilterGroup) =>
    found.filter((_, i) => answers.every((ok, k) => active[k] === group || ok[i]));
  const count = (group: FilterGroup, test: (t: Track) => boolean) =>
    without(group).filter(test).length;

  const byGenre = new Map<string, Choice<string>>();
  for (const t of without("genres")) {
    for (const { key, name } of genresOf(t)) {
      const choice = byGenre.get(key);
      if (choice) choice.count += 1;
      else byGenre.set(key, { value: key, label: name || "Sans genre", count: 1 });
    }
  }
  const genres = [...byGenre.values()]
    // Most used first; « Sans genre » after all of them.
    .sort(
      (a, b) =>
        Number(!a.value) - Number(!b.value) ||
        b.count - a.count ||
        a.label.localeCompare(b.label, "fr"),
    );

  const decades = [...counted(without("decades"), decadeOf)]
    .map(([value, n]) => ({
      value,
      label: value === 0 ? "Sans année" : `Années ${value}`,
      count: n,
    }))
    .sort((a, b) => (a.value || 9999) - (b.value || 9999));

  const formats = [...counted(without("formats"), (t) => t.format)]
    .map(([value, n]) => ({ value, label: value, count: n }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "fr"));

  const qualityTracks = without("quality");
  const durationTracks = without("durations");
  return {
    genres,
    decades,
    formats,
    quality: [
      {
        value: "lossless",
        label: "Sans perte",
        count: qualityTracks.filter(isLossless).length,
      },
      { value: "lossy", label: "Avec perte", count: qualityTracks.filter(isLossy).length },
    ],
    minBitrate: MIN_BITRATES.map((value) => ({
      value,
      label: `${value} kb/s ou plus`,
      count: count("minBitrate", (t) => (t.bitrateKbps ?? 0) >= value),
    })),
    durations: (Object.keys(DURATIONS) as Duration[]).map((value) => ({
      value,
      label: DURATIONS[value].label,
      count: durationTracks.filter((t) => t.durationMs !== null && lasts(t.durationMs, value))
        .length,
    })),
    recent: ([7, 30, 90] as Recent[]).map((value) => ({
      value,
      label: RECENT[value],
      count: count("recent", (t) => t.addedMs !== null && now - t.addedMs <= value * DAY),
    })),
    noCover: count("noCover", (t) => !t.hasCover),
    incomplete: count(
      "incomplete",
      (t) => !t.artist || !t.album || t.year === null || t.track === null,
    ),
    noGain: count("noGain", (t) => t.trackGain === null),
    favorite: count("favorite", (t) => t.favorite),
    neverPlayed: count("neverPlayed", (t) => t.plays === 0),
    minRating: MIN_RATINGS.map((value) => ({
      value,
      label: minRatingText(value),
      count: count("minRating", (t) => t.rating >= value),
    })),
  };
}

/** The genres offered at once: the most used, or those found. */
export const GENRES_SHOWN = 10;

/**
 * The genres of the panel (KAN-188): the most used ones and those chosen, or
 * the ones whose name has every word typed; and how many are left out.
 */
export function genresFound(
  choices: Choice<string>[],
  chosen: string[],
  typed: string,
): { shown: Choice<string>[]; more: number } {
  const words = searchWords(typed);
  const found = choices.filter(({ label }) => {
    const text = searchText(label);
    return words.every((word) => text.includes(word));
  });
  const shown = found.filter(
    ({ value }, i) => i < GENRES_SHOWN || (words.length === 0 && chosen.includes(value)),
  );
  return { shown, more: found.length - shown.length };
}

/** Each genre key's spelling, as the tags show it. */
export function genreLabels(tracks: Track[]): Map<string, string> {
  const labels = new Map<string, string>();
  for (const t of tracks) {
    for (const { key, name } of genresOf(t)) {
      if (key !== "" && !labels.has(key)) labels.set(key, name);
    }
  }
  return labels;
}

// --- The tags of the filters chosen -------------------------------------

export interface Chip {
  /** Unique among the tags: a genre « MP3 » and the format MP3 read the same (KAN-89). */
  key: string;
  label: string;
  /** The filters without this one. */
  without: Filters;
}

/** One tag per choice, each removable on its own. */
export function chips(filters: Filters, genreLabels: Map<string, string>): Chip[] {
  const list: Omit<Chip, "key">[] = [];
  const drop = <K extends FilterGroup>(group: K, next: Filters[K]) => ({
    ...filters,
    [group]: next,
  });
  for (const g of filters.genres) {
    list.push({
      label: genreLabels.get(g) ?? (g || "Sans genre"),
      without: drop(
        "genres",
        filters.genres.filter((x) => x !== g),
      ),
    });
  }
  for (const d of filters.decades) {
    list.push({
      label: d === 0 ? "Sans année" : `Années ${d}`,
      without: drop(
        "decades",
        filters.decades.filter((x) => x !== d),
      ),
    });
  }
  for (const f of filters.formats) {
    list.push({
      label: f,
      without: drop(
        "formats",
        filters.formats.filter((x) => x !== f),
      ),
    });
  }
  for (const q of filters.quality) {
    list.push({
      label: q === "lossless" ? "Sans perte" : "Avec perte",
      without: drop(
        "quality",
        filters.quality.filter((x) => x !== q),
      ),
    });
  }
  if (filters.minBitrate !== null) {
    list.push({
      label: `${filters.minBitrate} kb/s ou plus`,
      without: drop("minBitrate", null),
    });
  }
  for (const d of filters.durations) {
    list.push({
      label: DURATIONS[d].label,
      without: drop(
        "durations",
        filters.durations.filter((x) => x !== d),
      ),
    });
  }
  if (filters.recent !== null) {
    list.push({ label: `Ajoutés : ${RECENT[filters.recent]}`, without: drop("recent", null) });
  }
  if (filters.noCover) list.push({ label: "Sans pochette", without: drop("noCover", false) });
  if (filters.incomplete) {
    list.push({ label: "Tags incomplets", without: drop("incomplete", false) });
  }
  if (filters.noGain) list.push({ label: "Sans ReplayGain", without: drop("noGain", false) });
  if (filters.favorite) list.push({ label: "Favoris", without: drop("favorite", false) });
  if (filters.neverPlayed) {
    list.push({ label: "Jamais écoutés", without: drop("neverPlayed", false) });
  }
  if (filters.minRating !== null) {
    list.push({ label: minRatingText(filters.minRating), without: drop("minRating", null) });
  }
  // The same label again gets its rank: the tags keep their order.
  const seen = new Map<string, number>();
  return list.map((chip) => {
    const rank = seen.get(chip.label) ?? 0;
    seen.set(chip.label, rank + 1);
    return { ...chip, key: `${chip.label}#${String(rank)}` };
  });
}
