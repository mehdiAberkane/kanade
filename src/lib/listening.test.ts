import { describe, expect, it } from "vitest";
import { mockTracks } from "../dev/mockTracks";
import {
  collection,
  compared,
  dayLabel,
  dayOf,
  dayShort,
  inPeriod,
  isEmpty,
  listenedText,
  listeningText,
  monthName,
  NO_HISTORY,
  playedBy,
  prepare,
  REDISCOVER_AFTER_MS,
  topAlbums,
  topArtists,
  topTracks,
  totals,
  yearReview,
  years,
  type History,
} from "./listening";
import { fromRow, type Track } from "./tracks";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MIN = 60_000;
/** Sunday 6 December 2026, 15:00 on the PC's clock: its week began on Monday 30 November. */
const NOW = new Date(2026, 11, 6, 15).getTime();

/** `day` of `month` (0 for January) of `year`, at `hour` on the PC's clock. */
const at = (month: number, day: number, hour = 12, year = 2026) =>
  new Date(year, month, day, hour).getTime();

/** A listen: when, its tags (artist, album artist, album), its track's id. */
interface Heard {
  at: number;
  title: string;
  artist?: string;
  albumArtist?: string;
  album?: string;
  id?: number | null;
}

/** The history `listening_history` would send for these listens and hours. */
function history(listens: Heard[], hours: [number, number][] = []): History {
  const texts = [""];
  const place = (text: string | undefined) => {
    if (!text) return 0;
    const known = texts.indexOf(text);
    if (known >= 0) return known;
    texts.push(text);
    return texts.length - 1;
  };
  return {
    texts,
    listens: [...listens]
      .sort((a, b) => a.at - b.at)
      .map((l) => [
        l.at,
        l.id === undefined ? 1 : l.id,
        place(l.title),
        place(l.artist),
        place(l.albumArtist),
        place(l.album),
      ]),
    hours: hours.map(([ms, played]) => [Math.floor(ms / HOUR), played]),
  };
}

let nextId = 1;
function track(fields: Partial<Track> = {}): Track {
  const id = nextId++;
  return {
    ...fromRow(mockTracks(1, "D:\\Musique", 1, NOW)[0]),
    id,
    status: "present",
    title: `Titre ${String(id)}`,
    favorite: false,
    plays: 0,
    playedMs: null,
    ...fields,
  };
}

describe("prepare", () => {
  it("knows a track, an artist and an album by their tags, without case, accents or spaces", () => {
    const ready = prepare(
      history([
        { at: at(11, 1), title: "Yesterday", artist: "The Beatles", album: "Help!" },
        { at: at(11, 2), title: "YESTERDAY", artist: "the beatles ", album: "help!" },
        { at: at(11, 3), title: "Yesterday", artist: "Beatles", album: "Help!" },
        { at: at(11, 4), title: "Café", artist: " ", album: "" },
        {
          at: at(11, 5),
          title: "Cafe",
          artist: "Élodie",
          albumArtist: "Various Artists",
          album: "Été",
        },
      ]),
    );
    const [a, b, c, d, e] = ready.plays;
    expect(b.track).toBe(a.track);
    expect(b.artistKey).toBe(a.artistKey);
    expect(b.albumKey).toBe(a.albumKey);
    expect(c.track).not.toBe(a.track);
    expect(c.albumKey).not.toBe(a.albumKey);
    // A blank artist, no album: neither ranked.
    expect([d.artistKey, d.albumKey]).toEqual([0, 0]);
    // The album artist names the album, when there is one.
    expect(e.albumKey).not.toBe(0);
    expect(e.day).toBe("2026-12-05");
    expect(isEmpty(ready)).toBe(false);
  });

  it("groups the hours into the days of the PC's clock", () => {
    const ready = prepare(
      history(
        [],
        [
          [at(11, 5, 22), 20 * MIN],
          [at(11, 5, 23), 30 * MIN],
          [at(11, 6, 0), 10 * MIN],
        ],
      ),
    );
    expect([...ready.days]).toEqual([
      ["2026-12-05", 50 * MIN],
      ["2026-12-06", 10 * MIN],
    ]);
    expect(isEmpty(ready)).toBe(false);
    expect(isEmpty(prepare(NO_HISTORY))).toBe(true);
  });
});

describe("time played", () => {
  const days = prepare(
    history(
      [],
      [
        [at(11, 6, 9), 40 * MIN],
        // Monday, the week's first day.
        [at(10, 30, 9), 60 * MIN],
        // The Sunday before: last week, last month.
        [at(10, 29, 9), 15 * MIN],
        [at(11, 1, 9), 5 * MIN],
        [at(0, 1, 0), 2 * MIN],
        [at(11, 31, 23, 2025), 7 * MIN],
        // Tomorrow, the clock set back since: in all only.
        [at(11, 7, 9), 3 * MIN],
      ],
    ),
  ).days;

  it("says today, this week, this month, this year and in all (Ongaku's `totals`)", () => {
    expect(totals(days, NOW)).toEqual({
      today: 40 * MIN,
      week: 105 * MIN,
      month: 45 * MIN,
      year: 122 * MIN,
      all: 132 * MIN,
    });
    expect(totals(new Map(), NOW)).toEqual({ today: 0, week: 0, month: 0, year: 0, all: 0 });
  });

  it("charts it per day, week and month, up to now", () => {
    const perDay = playedBy(days, "days", NOW);
    expect(perDay).toHaveLength(30);
    expect(perDay[0].key).toBe("2026-11-07");
    // From Sunday 29 November to today.
    expect(perDay.slice(-8).map((d) => d.ms / MIN)).toEqual([15, 60, 5, 0, 0, 0, 0, 40]);
    // Wednesday: the rest of the week is still to come.
    expect(playedBy(days, "weeks", at(11, 2, 15)).slice(-1)[0]).toEqual({
      key: "2026-11-30",
      ms: 65 * MIN,
    });
    const perWeek = playedBy(days, "weeks", NOW);
    expect(perWeek).toHaveLength(26);
    expect(perWeek.slice(-2)).toEqual([
      { key: "2026-11-23", ms: 15 * MIN },
      { key: "2026-11-30", ms: 105 * MIN },
    ]);
    const perMonth = playedBy(days, "months", NOW);
    expect(perMonth).toHaveLength(24);
    expect(perMonth[0].key).toBe("2025-01");
    expect(perMonth.slice(-2)).toEqual([
      { key: "2026-11", ms: 75 * MIN },
      { key: "2026-12", ms: 45 * MIN },
    ]);
    expect(perMonth.find((m) => m.key === "2025-12")?.ms).toBe(7 * MIN);
  });
});

describe("rankings", () => {
  const ready = prepare(
    history([
      { at: at(11, 6, 10), title: "Un", artist: "A", album: "Disque" },
      { at: at(11, 5), title: "Deux", artist: "B", album: "Disque", albumArtist: "Divers" },
      { at: at(11, 4), title: "un", artist: "a", album: "disque" },
      { at: at(11, 1), title: "Deux", artist: "B", album: "Disque", albumArtist: "Divers" },
      { at: at(10, 20), title: "Trois", artist: "C", album: "Disque", albumArtist: "Divers" },
      { at: at(10, 20, 13), title: "Trois", artist: "C", album: "Disque", albumArtist: "Divers" },
      { at: at(5, 1), title: "Quatre", artist: "", album: "" },
      { at: at(5, 1, 13), title: "Quatre", artist: "", album: "" },
      { at: at(5, 1, 14), title: "Quatre", artist: "", album: "" },
      { at: at(11, 1, 12, 2025), title: "Cinq", artist: "D", album: "Vieux", id: null },
    ]),
  );

  it("keeps the listens of a period, up to today (Ongaku's `inPeriod`)", () => {
    const count = (period: Parameters<typeof inPeriod>[1]) =>
      inPeriod(ready.plays, period, NOW).length;
    expect(count("week")).toBe(4);
    expect(count("month")).toBe(6);
    expect(count("year")).toBe(9);
    expect(count("all")).toBe(10);
  });

  it("ranks by listens, the one listened to last first when equal", () => {
    const plays = inPeriod(ready.plays, "month", NOW);
    // Un and Deux twice each: Un was listened to last. Named by its latest listen.
    expect(topTracks(ready, plays).map((r) => [r.title, r.subtitle, r.plays])).toEqual([
      ["Un", "A", 2],
      ["Deux", "B", 2],
      ["Trois", "C", 2],
    ]);
    expect(topTracks(ready, plays, 1)).toHaveLength(1);
    expect(topTracks(ready, plays)[0].last).toBe(at(11, 6, 10));
    expect(topArtists(ready, plays).map((r) => [r.title, r.subtitle, r.plays])).toEqual([
      ["A", "", 2],
      ["B", "", 2],
      ["C", "", 2],
    ]);
    // An album of several artists is one, by its album artist.
    expect(topAlbums(ready, plays).map((r) => [r.title, r.subtitle, r.plays])).toEqual([
      ["Disque", "Divers", 4],
      ["Disque", "A", 2],
    ]);
    // No artist, no album: the track only.
    const year = inPeriod(ready.plays, "year", NOW);
    expect(topTracks(ready, year)[0].title).toBe("Quatre");
    expect(topArtists(ready, year).map((r) => r.title)).not.toContain("");
    expect(topTracks(ready, [])).toEqual([]);
  });

  it("makes the review of a year, with what the year before had (ONG-58)", () => {
    const withHours = prepare({
      ...history([]),
      hours: [
        [Math.floor(at(11, 1, 12, 2025) / HOUR), 30 * MIN],
        [Math.floor(at(1, 3, 12) / HOUR), 50 * MIN],
        [Math.floor(at(5, 1, 12) / HOUR), 50 * MIN],
        [Math.floor(at(5, 1, 13) / HOUR), 0],
        [Math.floor(at(11, 4, 12) / HOUR), 20 * MIN],
      ],
    });
    const both = { ...ready, days: withHours.days };
    expect(years(both)).toEqual([2026, 2025]);
    const review = yearReview(both, 2026);
    expect(review).toMatchObject({
      year: 2026,
      listenedMs: 120 * MIN,
      previousMs: 30 * MIN,
      plays: 9,
      tracks: 4,
      discoveries: 4,
      // Two days of 50 min: the first.
      busiest: { day: "2026-02-03", ms: 50 * MIN },
    });
    expect(review.months).toEqual([0, 50, 0, 0, 0, 50, 0, 0, 0, 0, 0, 20].map((m) => m * MIN));
    expect(review.topTracks.map((r) => r.title)).toEqual(["Quatre", "Un", "Deux", "Trois"]);
    expect(review.topArtists).toHaveLength(3);
    // Nothing before 2025: nothing to compare.
    const old = yearReview(both, 2025);
    expect(old).toMatchObject({ previousMs: null, plays: 1, discoveries: 1 });
    expect(old.busiest?.day).toBe("2025-12-01");
    // A track first played in 2025 is no discovery of 2026.
    const again = prepare(
      history([
        { at: at(11, 1, 12, 2025), title: "Cinq", artist: "D" },
        { at: at(0, 5), title: "Cinq", artist: "D" },
        { at: at(0, 6), title: "Six", artist: "D" },
      ]),
    );
    expect(yearReview(again, 2026)).toMatchObject({ tracks: 2, discoveries: 1, busiest: null });
    expect(years(prepare(NO_HISTORY))).toEqual([]);
  });
});

describe("collection", () => {
  it("counts the tracks never played and the favourites to rediscover, files gone aside", () => {
    const tracks = [
      track({ title: "Jamais" }),
      track({ title: "Écouté", plays: 3, playedMs: NOW - DAY }),
      track({ title: "Parti", status: "missing" }),
      track({ title: "Récent", favorite: true, plays: 1, playedMs: NOW - DAY }),
      track({ title: "bientôt", favorite: true, plays: 1, playedMs: NOW - REDISCOVER_AFTER_MS }),
      track({ title: "Ancien", favorite: true, plays: 2, playedMs: NOW - 90 * DAY }),
      // Counted in an imported file, never by the player here: no date.
      track({ title: "Zéro", favorite: true }),
      track({ title: "Abricot", favorite: true }),
    ];
    const kept = collection(tracks, NOW);
    expect(kept.tracks).toBe(7);
    expect(kept.neverPlayed).toBe(3);
    // The longest forgotten first, by title when equal.
    expect(kept.rediscover.map((t) => t.title)).toEqual(["Abricot", "Zéro", "Ancien", "bientôt"]);
    expect(collection([], NOW)).toEqual({ tracks: 0, neverPlayed: 0, rediscover: [] });
  });
});

describe("words", () => {
  it("says time played in minutes and hours, never in seconds", () => {
    expect(listenedText(0)).toBe("0 min");
    expect(listenedText(59 * MIN + 20_000)).toBe("59 min");
    expect(listenedText(61 * MIN)).toBe("1 h 01 min");
    expect(listenedText(312 * HOUR + 5 * MIN)).toBe("312 h 05 min");
    expect(compared(90 * MIN, 30 * MIN)).toBe("+ 1 h 00 min");
    expect(compared(30 * MIN, 75 * MIN)).toBe("− 45 min");
    expect(compared(30 * MIN, 30 * MIN + 10_000)).toBe("autant");
  });

  it("names the days and the months", () => {
    expect(dayOf(at(11, 6, 23))).toBe("2026-12-06");
    expect(dayLabel("2026-12-06")).toBe("dimanche 6 décembre 2026");
    expect(dayShort("2026-12-06")).toBe("6 déc.");
    expect(monthName(0)).toBe("janvier");
    expect(monthName(11)).toBe("décembre");
  });

  it("writes the time played and the year's review as text, in Windows' lines", () => {
    const ready = prepare(
      history(
        [
          { at: at(11, 6, 10), title: "Un", artist: "A", album: "Disque" },
          { at: at(11, 6, 11), title: "Un", artist: "A", album: "Disque" },
        ],
        [[at(11, 6, 10), 61 * MIN]],
      ),
    );
    const text = listeningText(totals(ready.days, NOW), yearReview(ready, 2026), NOW);
    expect(text.endsWith("\r\n")).toBe(true);
    const lines = text.split("\r\n");
    expect(lines.slice(0, 8)).toEqual([
      "Kanade : écoutes",
      "6 décembre 2026",
      "",
      "Aujourd'hui : 1 h 01 min",
      "Cette semaine : 1 h 01 min",
      "Ce mois-ci : 1 h 01 min",
      "Cette année : 1 h 01 min",
      "En tout : 1 h 01 min",
    ]);
    expect(lines).toContain("Bilan 2026");
    expect(lines).toContain("  Temps écouté : 1 h 01 min");
    expect(lines).toContain("  Écoutes : 2 · morceaux différents : 1 · découvertes : 1");
    expect(lines).toContain("  Jour le plus écouté : dimanche 6 décembre 2026 (1 h 01 min)");
    expect(lines).toContain("  1. Un (A) : 2 écoutes");
    expect(lines).toContain("  1. A : 2 écoutes");
    expect(lines).toContain("  décembre : 1 h 01 min");
    // The year before, to compare.
    const more = prepare({
      ...history([]),
      hours: [
        [Math.floor(at(11, 6, 10) / HOUR), 61 * MIN],
        [Math.floor(at(5, 6, 10, 2025) / HOUR), 1 * MIN],
      ],
    });
    expect(listeningText(totals(more.days, NOW), yearReview(more, 2026), NOW)).toContain(
      "  Temps écouté : 1 h 01 min (+ 1 h 00 min par rapport à 2025)",
    );
    // Listens without time played: no busiest day.
    const unhoured = prepare(history([{ at: at(11, 6, 10), title: "Un", artist: "A" }]));
    expect(
      listeningText(totals(unhoured.days, NOW), yearReview(unhoured, 2026), NOW),
    ).not.toContain("Jour le plus écouté");
    // Without a review: the time played only.
    expect(listeningText(totals(new Map(), NOW), null, NOW).split("\r\n")).toHaveLength(9);
  });
});

describe("cost", () => {
  /** `count` listens over the last year, of 5,000 titles by 300 artists, and its hours. */
  function year(count: number): History {
    const texts = [""];
    for (let i = 0; i < 5000; i++) texts.push(`Titre ${String(i)}`);
    for (let i = 0; i < 300; i++) texts.push(`Artiste ${String(i)}`);
    for (let i = 0; i < 800; i++) texts.push(`Album ${String(i)}`);
    const step = (365 * DAY) / count;
    const listens: History["listens"] = Array.from({ length: count }, (_, i) => [
      NOW - 365 * DAY + Math.floor(i * step),
      i,
      1 + ((i * 7) % 5000),
      5001 + ((i * 13) % 300),
      0,
      5301 + ((i * 11) % 800),
    ]);
    const first = Math.floor((NOW - 365 * DAY) / HOUR);
    const hours: History["hours"] = Array.from({ length: 365 * 24 }, (_, i) => [
      first + i,
      10 * MIN,
    ]);
    return { texts, listens, hours };
  }

  it.each([20_000, 100_000])(
    "works out %i listens of a year with 50,000 tracks without a wait",
    (count) => {
      const tracks = mockTracks(1, "D:\\Musique", 50_000, NOW).map(fromRow);
      const sent = year(count);
      const started = performance.now();
      const ready = prepare(sent);
      const prepared = performance.now();
      totals(ready.days, NOW);
      for (const span of ["days", "weeks", "months"] as const) playedBy(ready.days, span, NOW);
      const all = inPeriod(ready.plays, "all", NOW);
      topTracks(ready, all);
      topArtists(ready, all);
      topAlbums(ready, all);
      const review = yearReview(ready, 2026);
      collection(tracks, NOW);
      const took = performance.now() - started;
      console.log(
        `${String(count)} listens: ready in ${(prepared - started).toFixed(0)} ms, all in ${took.toFixed(0)} ms`,
      );
      expect(review.plays).toBeGreaterThan(0);
      // Generous for the CI; measured locally in the PR.
      expect(took).toBeLessThan(3000);
    },
  );
});
