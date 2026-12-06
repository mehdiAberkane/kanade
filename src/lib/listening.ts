// The listening statistics (KAN-50), worked out in the interface like the
// library's (stats.ts), from what the built-in player keeps (KAN-48): the
// dated listens, each with the tags it had then, and the time played per
// hour, grouped here into the days of the PC's time zone. The definitions
// are Ongaku's (ONG-33, ONG-58: `ListeningStats`), so that the PC and the
// phone compare: docs/ecoutes.md.
import { formatNumber } from "./libraries";
import { searchable, type Track } from "./tracks";

/** What `listening_history` sends (src-tauri/src/library/listens.rs). */
export interface History {
  /** The texts the listens name, each once; the first is "", for none. */
  texts: string[];
  /** [at ms, track id or null, title, artist, album artist, album]: places in `texts`. Oldest first. */
  listens: [number, number | null, number, number, number, number][];
  /** [hour since 1970 in UTC, ms played], in order. */
  hours: [number, number][];
}

export const NO_HISTORY: History = { texts: [""], listens: [], hours: [] };

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** Entries of a ranking on the page. */
const TOP = 10;
/** Entries of each ranking of a year's review, as in ONG-58. */
const REVIEW_TOP = 5;
/** A favourite not played for a month is to rediscover, as in Ongaku. */
export const REDISCOVER_AFTER_MS = 30 * DAY_MS;

/** A day of the PC's calendar, « 2026-12-06 »: in order as text. */
export type Day = string;

const pad = (n: number) => String(n).padStart(2, "0");

/** The day of `ms` in the PC's time zone. */
export function dayOf(ms: number): Day {
  const date = new Date(ms);
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The day `shift` days from the one of `ms`, by the calendar (a change of hour aside). */
function dayFrom(ms: number, shift: number): Day {
  const date = new Date(ms);
  return dayOf(new Date(date.getFullYear(), date.getMonth(), date.getDate() + shift).getTime());
}

/** The Monday of the week of `ms` (weeks start on Monday, as in France and Ongaku). */
function mondayOf(ms: number): Day {
  return dayFrom(ms, -((new Date(ms).getDay() + 6) % 7));
}

/** A listen, its tags as places in the texts. */
export interface Play {
  at: number;
  day: Day;
  id: number | null;
  title: number;
  artist: number;
  albumArtist: number;
  album: number;
  /** One track: the same title and artist, without case or accents. */
  track: number;
  /** The artist without case or accents; 0 for none. */
  artistKey: number;
  /** The album and its artist (the album's, else the track's); 0 for none. */
  albumKey: number;
}

/** The history, ready to count: each text normalized once. */
export interface Listening {
  texts: string[];
  /** Oldest first. */
  plays: Play[];
  /** Ms played per day. */
  days: Map<Day, number>;
}

/** The history made ready; measured on a year of listens in listening.test.ts. */
export function prepare(history: History): Listening {
  const { texts } = history;
  // Each text's key: the place of the first text that reads the same
  // without case, accents or spaces around; 0 for an empty one.
  const first = new Map<string, number>();
  const keys = texts.map((text, i) => {
    const key = searchable(text.trim());
    if (key === "") return 0;
    const known = first.get(key);
    if (known !== undefined) return known;
    first.set(key, i);
    return i;
  });
  const n = texts.length;
  /** Each hour's day: the listens of an hour share it. */
  const hourDays = new Map<number, Day>();
  const dayOfHour = (hour: number) => {
    let day = hourDays.get(hour);
    if (day === undefined) {
      day = dayOf(hour * HOUR_MS);
      hourDays.set(hour, day);
    }
    return day;
  };
  const plays = history.listens.map(([at, id, title, artist, albumArtist, album]): Play => {
    const artistKey = keys[artist];
    const ownerKey = keys[albumArtist] || artistKey;
    return {
      at,
      day: dayOfHour(Math.floor(at / HOUR_MS)),
      id,
      title,
      artist,
      albumArtist,
      album,
      track: keys[title] * n + artistKey,
      artistKey,
      albumKey: keys[album] === 0 ? 0 : keys[album] * n + ownerKey,
    };
  });
  const days = new Map<Day, number>();
  for (const [hour, ms] of history.hours) {
    const day = dayOfHour(hour);
    days.set(day, (days.get(day) ?? 0) + ms);
  }
  return { texts, plays, days };
}

/** Whether nothing was ever counted: no listen, no time played. */
export function isEmpty(listening: Listening): boolean {
  return listening.plays.length === 0 && listening.days.size === 0;
}

// --- Time played --------------------------------------------------------

/** Time played today, this week (since Monday), this month, this year, and in all. */
export interface Totals {
  today: number;
  week: number;
  month: number;
  year: number;
  all: number;
}

function sumBetween(days: Map<Day, number>, from: Day, to: Day): number {
  let ms = 0;
  for (const [day, played] of days) if (day >= from && day <= to) ms += played;
  return ms;
}

export function totals(days: Map<Day, number>, now: number): Totals {
  const today = dayOf(now);
  let all = 0;
  for (const ms of days.values()) all += ms;
  return {
    today: days.get(today) ?? 0,
    week: sumBetween(days, mondayOf(now), today),
    month: sumBetween(days, `${today.slice(0, 7)}-01`, today),
    year: sumBetween(days, `${today.slice(0, 4)}-01-01`, today),
    all,
  };
}

export type Span = "days" | "weeks" | "months";

/** How many of each the chart shows, the last one the current one. */
export const SPANS: Record<Span, { count: number; label: string }> = {
  days: { count: 30, label: "Par jour" },
  weeks: { count: 26, label: "Par semaine" },
  months: { count: 24, label: "Par mois" },
};

/** A column of the chart: its first day (« 2026-12 » for a month), and the time played. */
export interface Played {
  key: string;
  ms: number;
}

/**
 * The time played per day, week or month, up to the current one, oldest
 * first; never after today (a clock set back since).
 */
export function playedBy(days: Map<Day, number>, span: Span, now: number): Played[] {
  const { count } = SPANS[span];
  const today = dayOf(now);
  if (span === "days") {
    return Array.from({ length: count }, (_, i) => {
      const key = dayFrom(now, i - count + 1);
      return { key, ms: days.get(key) ?? 0 };
    });
  }
  if (span === "weeks") {
    const monday = mondayOf(now);
    const ms = new Date(`${monday}T12:00:00`).getTime();
    return Array.from({ length: count }, (_, i) => {
      const key = dayFrom(ms, (i - count + 1) * 7);
      const start = new Date(`${key}T12:00:00`).getTime();
      let played = 0;
      for (let d = 0; d < 7; d++) {
        const day = dayFrom(start, d);
        if (day <= today) played += days.get(day) ?? 0;
      }
      return { key, ms: played };
    });
  }
  const date = new Date(now);
  const months = Array.from({ length: count }, (_, i) =>
    dayOf(new Date(date.getFullYear(), date.getMonth() - count + 1 + i, 1).getTime()).slice(0, 7),
  );
  const byMonth = new Map(months.map((m) => [m, 0]));
  for (const [day, ms] of days) {
    const sum = byMonth.get(day.slice(0, 7));
    if (sum !== undefined && day <= today) byMonth.set(day.slice(0, 7), sum + ms);
  }
  return months.map((key) => ({ key, ms: byMonth.get(key) as number }));
}

// --- Rankings -----------------------------------------------------------

/** The rankings' periods, Ongaku's (`StatsPeriod`). */
export type Period = "week" | "month" | "year" | "all";

export const PERIODS: Record<Period, string> = {
  week: "7 derniers jours",
  month: "30 derniers jours",
  year: "Cette année",
  all: "Depuis le début",
};

/** The listens of the period, up to today. */
export function inPeriod(plays: Play[], period: Period, now: number): Play[] {
  if (period === "all") return plays;
  const today = dayOf(now);
  const from =
    period === "week"
      ? dayFrom(now, -6)
      : period === "month"
        ? dayFrom(now, -29)
        : `${today.slice(0, 4)}-01-01`;
  return plays.filter((p) => p.day >= from && p.day <= today);
}

/** A line of a ranking: a track, an artist or an album, and its listens. */
export interface Ranked {
  key: number;
  title: string;
  /** The artist of a track or an album; "" for an artist. */
  subtitle: string;
  plays: number;
  /** Its last listen, in ms. */
  last: number;
}

/**
 * The `limit` most listened, each named by its latest listen's tags.
 * Equal, the one listened to last first (Ongaku's `rank`). Listens with
 * a key of 0 (no artist, no album) are left out.
 */
function rank(
  plays: Play[],
  keyOf: (play: Play) => number,
  describe: (play: Play) => [string, string],
  limit: number,
): Ranked[] {
  const groups = new Map<number, { plays: number; latest: Play }>();
  for (const play of plays) {
    const key = keyOf(play);
    if (key === 0) continue;
    const group = groups.get(key);
    if (group) {
      group.plays += 1;
      group.latest = play;
    } else groups.set(key, { plays: 1, latest: play });
  }
  return [...groups]
    .sort(([, a], [, b]) => b.plays - a.plays || b.latest.at - a.latest.at)
    .slice(0, limit)
    .map(([key, { plays: count, latest }]) => {
      const [title, subtitle] = describe(latest);
      return { key, title, subtitle, plays: count, last: latest.at };
    });
}

export function topTracks(listening: Listening, plays: Play[], limit = TOP): Ranked[] {
  const { texts } = listening;
  return rank(
    plays,
    (p) => p.track,
    (p) => [texts[p.title], texts[p.artist]],
    limit,
  );
}

export function topArtists(listening: Listening, plays: Play[], limit = TOP): Ranked[] {
  const { texts } = listening;
  return rank(
    plays,
    (p) => p.artistKey,
    (p) => [texts[p.artist], ""],
    limit,
  );
}

export function topAlbums(listening: Listening, plays: Play[], limit = TOP): Ranked[] {
  const { texts } = listening;
  return rank(
    plays,
    (p) => p.albumKey,
    (p) => [texts[p.album], texts[p.albumArtist] || texts[p.artist]],
    limit,
  );
}

// --- The year's review --------------------------------------------------

/** Years with listens or time played, the latest first (Ongaku's `years`). */
export function years(listening: Listening): number[] {
  const all = new Set<number>();
  for (const play of listening.plays) all.add(Number(play.day.slice(0, 4)));
  for (const day of listening.days.keys()) all.add(Number(day.slice(0, 4)));
  return [...all].sort((a, b) => b - a);
}

export interface YearReview {
  year: number;
  listenedMs: number;
  /** The year before's, to compare; null when it has no time played. */
  previousMs: number | null;
  plays: number;
  /** Different tracks: title and artist. */
  tracks: number;
  /** Tracks whose first listen of the history is in this year. */
  discoveries: number;
  /** The day with the most time played; the first of them when equal. */
  busiest: { day: Day; ms: number } | null;
  topTracks: Ranked[];
  topArtists: Ranked[];
  topAlbums: Ranked[];
  /** Time played each month, January first. */
  months: number[];
}

export function yearReview(listening: Listening, year: number): YearReview {
  const prefix = String(year);
  const before = String(year - 1);
  const ofYear: Play[] = [];
  const firsts = new Map<number, string>();
  for (const play of listening.plays) {
    if (!firsts.has(play.track)) firsts.set(play.track, play.day.slice(0, 4));
    if (play.day.startsWith(prefix)) ofYear.push(play);
  }
  let listenedMs = 0;
  let previousMs = 0;
  let busiest: { day: Day; ms: number } | null = null;
  const months = Array.from({ length: 12 }, () => 0);
  for (const [day, ms] of [...listening.days].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (day.startsWith(before)) previousMs += ms;
    if (!day.startsWith(prefix)) continue;
    listenedMs += ms;
    months[Number(day.slice(5, 7)) - 1] += ms;
    if (ms > 0 && (busiest === null || ms > busiest.ms)) busiest = { day, ms };
  }
  const tracks = new Set(ofYear.map((p) => p.track));
  let discoveries = 0;
  for (const track of tracks) if (firsts.get(track) === prefix) discoveries += 1;
  return {
    year,
    listenedMs,
    previousMs: previousMs > 0 ? previousMs : null,
    plays: ofYear.length,
    tracks: tracks.size,
    discoveries,
    busiest,
    topTracks: topTracks(listening, ofYear, REVIEW_TOP),
    topArtists: topArtists(listening, ofYear, REVIEW_TOP),
    topAlbums: topAlbums(listening, ofYear, REVIEW_TOP),
    months,
  };
}

// --- The collection -----------------------------------------------------

export interface Collection {
  /** The tracks whose file is there. */
  tracks: number;
  /** Never played: no listen counted, here or in an imported file. */
  neverPlayed: number;
  /** Favourites not played for a month, the longest forgotten first. */
  rediscover: Track[];
}

/** What the collection's listens say; tracks whose file is gone are left out. */
export function collection(all: Track[], now: number): Collection {
  const tracks = all.filter((t) => t.status !== "missing");
  const rediscover = tracks
    .filter((t) => t.favorite && now - (t.playedMs ?? 0) >= REDISCOVER_AFTER_MS)
    .map((t) => ({ t, title: searchable(t.title) }))
    .sort(
      (a, b) =>
        (a.t.playedMs ?? 0) - (b.t.playedMs ?? 0) ||
        (a.title < b.title ? -1 : a.title > b.title ? 1 : 0),
    )
    .map(({ t }) => t);
  return {
    tracks: tracks.length,
    neverPlayed: tracks.filter((t) => t.plays === 0).length,
    rediscover,
  };
}

// --- Words --------------------------------------------------------------

/** « 45 min », « 312 h 05 min »: time played, never in seconds. */
export function listenedText(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${String(minutes)} min`;
  return `${formatNumber(Math.floor(minutes / 60))} h ${pad(minutes % 60)} min`;
}

/** « + 20 h 10 min » or « − 45 min » than the year before. */
export function compared(ms: number, previous: number): string {
  const diff = ms - previous;
  if (Math.round(diff / 60_000) === 0) return "autant";
  return `${diff > 0 ? "+" : "−"} ${listenedText(Math.abs(diff))}`;
}

const longDay = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});
const shortDay = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });
const monthOnly = new Intl.DateTimeFormat("fr-FR", { month: "long" });

/** The local noon of a day: no change of hour moves it to another. */
const noon = (day: Day) => new Date(`${day}T12:00:00`);

/** « samedi 14 mars 2026 ». */
export function dayLabel(day: Day): string {
  return longDay.format(noon(day));
}

/** « 14 mars », under a column. */
export function dayShort(day: Day): string {
  return shortDay.format(noon(day));
}

/** « janvier » for the month `index` (0 for January). */
export function monthName(index: number): string {
  return monthOnly.format(new Date(2026, index, 1));
}

const fullDate = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" });

/** A ranking's line in words: « 1. Titre (Artiste) : 12 écoutes ». */
function rankedLine(r: Ranked, i: number): string {
  const name = r.subtitle ? `${r.title} (${r.subtitle})` : r.title;
  return `${String(i + 1)}. ${name} : ${formatNumber(r.plays)} ${r.plays > 1 ? "écoutes" : "écoute"}`;
}

/** The time played and the year's review as text, to copy or save. */
export function listeningText(totalsNow: Totals, review: YearReview | null, now: number): string {
  const lines: string[] = [`Kanade : écoutes`, fullDate.format(new Date(now)), ""];
  lines.push(
    `Aujourd'hui : ${listenedText(totalsNow.today)}`,
    `Cette semaine : ${listenedText(totalsNow.week)}`,
    `Ce mois-ci : ${listenedText(totalsNow.month)}`,
    `Cette année : ${listenedText(totalsNow.year)}`,
    `En tout : ${listenedText(totalsNow.all)}`,
  );
  if (review) {
    const section = (title: string, entries: string[]) => {
      if (entries.length === 0) return;
      lines.push("", title, ...entries.map((e) => `  ${e}`));
    };
    lines.push("", `Bilan ${String(review.year)}`);
    lines.push(
      `  Temps écouté : ${listenedText(review.listenedMs)}${
        review.previousMs === null
          ? ""
          : ` (${compared(review.listenedMs, review.previousMs)} par rapport à ${String(review.year - 1)})`
      }`,
      `  Écoutes : ${formatNumber(review.plays)} · morceaux différents : ${formatNumber(review.tracks)} · découvertes : ${formatNumber(review.discoveries)}`,
    );
    if (review.busiest) {
      lines.push(
        `  Jour le plus écouté : ${dayLabel(review.busiest.day)} (${listenedText(review.busiest.ms)})`,
      );
    }
    section("Morceaux les plus écoutés", review.topTracks.map(rankedLine));
    section("Artistes les plus écoutés", review.topArtists.map(rankedLine));
    section("Albums les plus écoutés", review.topAlbums.map(rankedLine));
    section(
      "Temps écouté par mois",
      review.months.flatMap((ms, i) => (ms > 0 ? [`${monthName(i)} : ${listenedText(ms)}`] : [])),
    );
  }
  // Windows' line breaks, as the library's summary.
  return `${lines.join("\r\n")}\r\n`;
}
