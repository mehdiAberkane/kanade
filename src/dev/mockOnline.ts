// The fake MusicBrainz of the browser preview and the component tests
// (KAN-30): three editions made from the tracks asked about (the album on
// one CD, a deluxe edition of two discs, a bootleg with half the tracks),
// compared and written as the Rust side does, through the fake writing of
// tags. Refused while the setting is off. ?online=offline makes MusicBrainz
// unreachable, ?online=none finds nothing. With them, the fake Cover Art
// Archive (KAN-69): images of the first two editions, none of the bootleg,
// drawn in SVG.
import type { InvokeArgs } from "@tauri-apps/api/core";
import { kindText, type OnlineImage, type PickedImage } from "../lib/coverEdit";
import type { LibraryError } from "../lib/libraries";
import { firstName } from "../lib/names";
import type { EditionSummary, OnlineField, PreviewRow, Shown } from "../lib/online";
import type { TagReport, TagValues } from "../lib/tags";
import type { TrackRow } from "../lib/tracks";
import { draw } from "./mockCovers";

export const NOT_MINE = Symbol("not an online command");

export type OnlineScenario = "found" | "offline" | "none";

export function onlineScenario(search: string): OnlineScenario {
  const value = new URLSearchParams(search).get("online");
  return value === "offline" || value === "none" ? value : "found";
}

interface Edition {
  summary: EditionSummary;
  /** The track of each file asked about, in order; null for none. */
  tracks: (Shown | null)[];
  /** What Cover Art Archive has of it. */
  images: OnlineImage[];
}

const image = (id: number, kind: OnlineImage["kind"], comment: string | null = null) => ({
  id: String(id),
  kind,
  comment,
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function refuse(error: LibraryError): Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
  return Promise.reject(error);
}

/** An identifier as MusicBrainz writes them. */
const mbid = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;

/** The value most rows have, blanks aside. */
function mostCommon(values: (string | null)[]): string | null {
  const counts = new Map<string, number>();
  for (const value of values) {
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  let best: string | null = null;
  let most = 0;
  for (const [value, n] of counts) {
    if (n > most) {
      best = value;
      most = n;
    }
  }
  return best;
}

/** « so what » as MusicBrainz would write it: « So What ». */
const titled = (title: string) =>
  title.replace(
    /(^|\s)(\p{Ll})/gu,
    (_, space: string, letter: string) => space + letter.toUpperCase(),
  );

const shownOf = (row: TrackRow): Shown => ({
  title: row[20] ? null : row[5],
  artist: row[6],
  album: row[8],
  albumArtist: row[7],
  year: row[11],
  track: row[9],
  trackTotal: null,
  disc: row[10],
  discTotal: null,
});

function editionsOf(rows: TrackRow[], album: string, artist: string): Edition[] {
  const n = rows.length;
  const track = (row: TrackRow, i: number, extra: Partial<Shown>): Shown => ({
    title: row[20] ? `Morceau ${String(i + 1)}` : titled(row[5]),
    // A guest stays credited, as on MusicBrainz: « A feat. B ».
    artist: row[6]?.startsWith(artist) ? row[6] : artist,
    album,
    albumArtist: artist,
    year: 1959,
    track: i + 1,
    trackTotal: n,
    disc: 1,
    discTotal: 1,
    ...extra,
  });
  const half = Math.ceil(n / 2);
  const summary = (id: number, extra: Partial<EditionSummary>): EditionSummary => ({
    id: mbid(id),
    title: album,
    artist,
    date: "1959-08-17",
    country: "US",
    status: "Official",
    formats: ["CD"],
    discs: 1,
    tracks: n,
    matched: n,
    files: n,
    lengthGapMs: 1200,
    known: false,
    covers: 0,
    ...extra,
  });
  const first = [image(101, "front"), image(102, "back"), image(103, "media", "CD")];
  const legacy = [
    image(201, "front", "Digipak"),
    image(202, "back"),
    image(203, "leaflet", "page 1"),
    image(204, "leaflet", "page 2"),
    image(205, "media", "CD 1"),
    image(206, "media", "CD 2"),
  ];
  return [
    {
      summary: summary(1, { covers: first.length }),
      tracks: rows.map((row, i) => track(row, i, {})),
      images: first,
    },
    {
      summary: summary(2, {
        title: `${album} (Legacy Edition)`,
        date: "2009-09-29",
        formats: ["CD"],
        discs: 2,
        tracks: n + 3,
        lengthGapMs: 2400,
        covers: legacy.length,
      }),
      tracks: rows.map((row, i) =>
        track(row, i, { album: `${album} (Legacy Edition)`, year: 2009, discTotal: 2 }),
      ),
      images: legacy,
    },
    {
      summary: summary(3, {
        date: "1961",
        country: "IT",
        status: "Bootleg",
        formats: ['12" Vinyl'],
        tracks: half,
        matched: half,
        lengthGapMs: 9000,
      }),
      tracks: rows.map((row, i) =>
        i < half ? track(row, i, { year: 1961, trackTotal: half }) : null,
      ),
      images: [],
    },
  ];
}

/** `onlineOn` reads the setting; `tags` writes the files, journal and all. */
export function createMockOnline(
  rowById: (id: unknown) => TrackRow | undefined,
  stepMs: number,
  tags: { writeEach: (files: { row: TrackRow; values: TagValues }[]) => Promise<TagReport> },
  onlineOn: () => boolean,
  scenario: OnlineScenario = "found",
) {
  /** The last search: its tracks and editions. */
  let last: { rows: TrackRow[]; editions: Edition[] } | null = null;
  /** The last search of covers: its editions, those listed, the image picked. */
  let art: { editions: Edition[]; listed: Set<string>; picked: string | null } | null = null;

  async function find(ids: unknown[]): Promise<{ rows: TrackRow[]; editions: Edition[] }> {
    if (!onlineOn()) return refuse({ code: "online_off" });
    const rows = [...new Set(ids)]
      .map(rowById)
      .filter((row) => row !== undefined)
      .sort((a, b) => (a[10] ?? 1) - (b[10] ?? 1) || (a[9] ?? 0) - (b[9] ?? 0));
    const album = mostCommon(rows.map((r) => r[8]));
    if (album === null) return refuse({ code: "nothing_to_search" });
    // A request a second, as on the Rust side: the search takes a while.
    await wait(stepMs * 3);
    if (scenario === "offline") return refuse({ code: "online", error: { kind: "offline" } });
    const artist = firstName(
      mostCommon(rows.map((r) => r[7])) ?? mostCommon(rows.map((r) => r[6])),
    );
    const editions = scenario === "none" ? [] : editionsOf(rows, album, artist);
    return { rows, editions };
  }

  async function search(ids: unknown[]): Promise<EditionSummary[]> {
    last = await find(ids);
    return last.editions.map((e) => e.summary);
  }

  /** The editions Cover Art Archive has images of; a new search forgets the last. */
  async function searchCovers(ids: unknown[]): Promise<EditionSummary[]> {
    const { editions } = await find(ids);
    const kept = editions.filter((e) => e.summary.covers > 0);
    art = { editions: kept, listed: new Set(), picked: null };
    return kept.map((e) => e.summary);
  }

  function artEdition(release: unknown): Edition | undefined {
    return art?.editions.find((e) => e.summary.id === release);
  }

  async function images(release: unknown): Promise<OnlineImage[]> {
    const found = artEdition(release);
    if (!art || !found) return refuse({ code: "unknown_edition" });
    await wait(stepMs);
    art.listed.add(found.summary.id);
    return found.images;
  }

  /** An image of an edition listed. */
  function listed(release: unknown, id: unknown): OnlineImage | undefined {
    const found = artEdition(release);
    if (!art || !found || !art.listed.has(found.summary.id)) return undefined;
    return found.images.find((i) => i.id === id);
  }

  async function pick(release: unknown, id: unknown): Promise<PickedImage> {
    const found = listed(release, id);
    if (!art || !found) return refuse({ code: "unknown_edition" });
    await wait(stepMs);
    art.picked = `${String(release)}/${found.id}`;
    const side = found.kind === "front" ? 1_200 : 500;
    return { width: side, height: side, bytes: 90_000 + Number(found.id) * 211 };
  }

  async function view(release: unknown, id: unknown): Promise<Uint8Array<ArrayBuffer>> {
    const found = listed(release, id);
    if (!found) return refuse({ code: "unknown_edition" });
    await wait(stepMs / 2);
    return draw(`${kindText(found.kind)}-${String(release)}-${found.id}`);
  }

  function edition(release: unknown): Edition | undefined {
    return last?.editions.find((e) => e.summary.id === release);
  }

  function preview(release: unknown): Promise<PreviewRow[]> | PreviewRow[] {
    const found = edition(release);
    if (!last || !found) return refuse({ code: "unknown_edition" });
    return last.rows.map((row, i) => ({
      id: row[0],
      before: shownOf(row),
      after: found.tracks[i],
    }));
  }

  function write(release: unknown, fields: OnlineField[]): Promise<TagReport> {
    const found = edition(release);
    if (!last || !found) return refuse({ code: "unknown_edition" });
    const files = last.rows.flatMap((row, i) => {
      const shown = found.tracks[i];
      if (!shown) return [];
      const values: TagValues = {};
      // The fake's editions have every value: never a null here.
      for (const field of fields) values[field] = String(shown[field]);
      return [{ row, values }];
    });
    return tags.writeEach(files);
  }

  return {
    /** Answers an online command, or NOT_MINE. */
    handle(cmd: string, args?: InvokeArgs): unknown {
      const given = (args ?? {}) as {
        ids?: unknown[];
        release?: unknown;
        image?: unknown;
        fields?: OnlineField[];
      };
      switch (cmd) {
        case "musicbrainz_search":
          return search(given.ids ?? []);
        case "musicbrainz_preview":
          return preview(given.release);
        case "musicbrainz_write":
          return write(given.release, given.fields ?? []);
        case "cover_online_search":
          return searchCovers(given.ids ?? []);
        case "cover_online_images":
          return images(given.release);
        case "cover_online_pick":
          return pick(given.release, given.image);
        case "cover_online_view":
          return view(given.release, given.image);
        default:
          return NOT_MINE;
      }
    },
  };
}
