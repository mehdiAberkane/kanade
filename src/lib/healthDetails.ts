// The health checks that need what the index keeps beyond the list's rows
// (KAN-47): the covers in the tags, the blocks of tags, the extension, the
// track totals, and the files the last tidying's template would move. The
// Rust side gives them (health_details, library/health.rs), from the index:
// nothing is read on the disk. Pure functions, like the others; the rules
// are in docs/sante.md.
import type { Album } from "./albums";
import { add, discPrefix, tally, trackIssue, type CheckId, type Health } from "./health";
import { formatNumber } from "./libraries";
import { formatSize, type Track } from "./tracks";

/**
 * What a check needs of a track (health.rs, `DetailRow`): its id, the
 * cover in its tags (width, height, bytes, a hash), its flags, and the
 * album's track total its tags give.
 */
export type DetailRow = [
  id: number,
  coverWidth: number | null,
  coverHeight: number | null,
  coverBytes: number | null,
  coverHash: string | null,
  flags: number,
  trackTotal: number | null,
];

/**
 * Why a track is unreadable (health.rs, `UnreadableRow`, KAN-102): its id,
 * the reason in a sentence, null for one an older Kanade marked, until the
 * next scan; and whether its file may go to the bin.
 */
export type UnreadableRow = [id: number, reason: string | null, disposable: boolean];

export interface HealthDetails {
  /** The present tracks with a cover, a flag or a track total. */
  tracks: DetailRow[];
  /** The unreadable tracks. */
  unreadable: UnreadableRow[];
  /** The template of the last tidying (KAN-29); null before the first. */
  template: string | null;
  /** The tracks not where that template puts them, and the path it gives. */
  misnamed: [number, string][];
}

/** The checks `detailChecks` makes: unknown until the Rust side answers. */
export const DETAIL_CHECKS: CheckId[] = [
  "cover-mixed",
  "tags-unreadable",
  "extension-mismatch",
  "only-id3v1",
  "tags-disagree",
  "track-total",
  "cover-small",
  "cover-heavy",
  "cover-shape",
  "misnamed",
];

/** What the checks get when the Rust side could not answer: nothing to say. */
export const NO_DETAILS: HealthDetails = {
  tracks: [],
  unreadable: [],
  template: null,
  misnamed: [],
};

/** Flags of `DetailRow`: the file's only block of tags is an ID3v1. */
export const ONLY_ID3V1 = 1;
/** Two blocks of tags say different things. */
export const TAGS_DISAGREE = 2;
/** The content is not what the extension says. */
export const EXTENSION_MISMATCH = 4;
/** Its tags do not read, even leniently: the sound only (KAN-97). */
export const TAGS_UNREADABLE = 8;

/** Below, on its shorter side, a cover is blurred once shown large. */
export const SMALL_COVER_PX = 300;
/** Above, a cover weighs on every track of its album (chosen on 02/12/2026). */
export const HEAVY_COVER_BYTES = 1024 * 1024;
/** Sides differing by more than this share of the longer one: not square. */
const SQUARE_WITHIN = 0.02;

interface Covered {
  track: Track;
  width: number | null;
  height: number | null;
  bytes: number;
  hash: string;
}

/** A cover whose size reads. */
interface Sized extends Covered {
  width: number;
  height: number;
}

const isSized = (c: Covered): c is Sized => c.width !== null && c.height !== null;

const px = (c: Sized) => `${formatNumber(c.width)} × ${formatNumber(c.height)} px`;

/** « 12 pistes », « 1 piste ». */
const tracksCount = (n: number) => (n > 1 ? `${formatNumber(n)} pistes` : "1 piste");

/** The extension of a file's name, without its dot; empty without one. */
function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf("\\") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1) : "";
}

/** The covers of an album: too small, too heavy, not square, several. */
function coverChecks(album: Album, covered: Covered[], health: Health) {
  if (covered.length === 0) return;
  const base = { key: `album:${album.key}`, title: album.title, proposal: null };
  const ids = (list: Covered[]) => list.map((c) => c.track.id);
  const sized = covered.filter(isSized);
  const small = sized.filter((c) => Math.min(c.width, c.height) < SMALL_COVER_PX);
  if (small.length > 0) {
    const smallest = small.reduce((a, b) => (a.width * a.height <= b.width * b.height ? a : b));
    add(health, {
      ...base,
      check: "cover-small",
      detail: `${album.artist} · ${px(smallest)}`,
      trackIds: ids(small),
      faulty: [],
    });
  }
  const heavy = covered.filter((c) => c.bytes > HEAVY_COVER_BYTES);
  if (heavy.length > 0) {
    const heaviest = heavy.reduce((a, b) => (a.bytes >= b.bytes ? a : b));
    add(health, {
      ...base,
      check: "cover-heavy",
      detail: `${album.artist} · ${formatSize(heaviest.bytes)}, sur ${tracksCount(heavy.length)}`,
      trackIds: ids(heavy),
      faulty: [],
    });
  }
  const oblong = sized.filter(
    (c) => Math.abs(c.width - c.height) > Math.max(c.width, c.height) * SQUARE_WITHIN,
  );
  if (oblong.length > 0) {
    add(health, {
      ...base,
      check: "cover-shape",
      detail: `${album.artist} · ${px(oblong[0])}`,
      trackIds: ids(oblong),
      faulty: [],
    });
  }
  const hashes = tally(covered.map((c) => c.hash));
  if (hashes.length > 1) {
    const most = hashes[0][0];
    add(health, {
      ...base,
      check: "cover-mixed",
      detail: `${album.artist} · ${formatNumber(hashes.length)} pochettes différentes sur ${tracksCount(covered.length)}`,
      trackIds: ids(covered),
      // The tracks whose picture is not the most frequent one.
      faulty: ids(covered.filter((c) => c.hash !== most)),
    });
  }
}

/** The track total the tags announce, disc by disc, against the files there. */
function totalChecks(album: Album, byId: Map<number, DetailRow>, health: Health) {
  const discs = new Map<number, { files: number; totals: number[] }>();
  for (const { track, disc } of album.tracks) {
    if (track.status === "missing") continue;
    let entry = discs.get(disc);
    if (!entry) {
      entry = { files: 0, totals: [] };
      discs.set(disc, entry);
    }
    entry.files += 1;
    const total = byId.get(track.id)?.[6];
    if (total) entry.totals.push(total);
  }
  const off = [...discs]
    .filter(([, e]) => e.totals.length > 0)
    .map(([disc, e]) => ({ disc, announced: tally(e.totals)[0][0], files: e.files }))
    .filter((d) => d.announced !== d.files);
  if (off.length === 0) return;
  add(health, {
    check: "track-total",
    key: `album:${album.key}`,
    title: album.title,
    detail: `${album.artist} · ${off
      .map(
        (d) =>
          `${discPrefix(album, d.disc)}${formatNumber(d.announced)} annoncées, ${tracksCount(d.files)} là`,
      )
      .join(" ; ")}`,
    proposal: null,
    trackIds: album.tracks.map((t) => t.track.id),
    // An album kept in part is often wanted: no file is wrong.
    faulty: [],
  });
}

/** The checks that need `details`, on the present tracks of the list. */
export function detailChecks(tracks: Track[], albums: Album[], details: HealthDetails): Health {
  const health: Health = new Map();
  const byId = new Map(details.tracks.map((row) => [row[0], row]));
  const present = new Map(
    tracks.filter((t) => t.status === "present").map((t) => [t.id, t] as const),
  );

  for (const t of present.values()) {
    const flags = byId.get(t.id)?.[5] ?? 0;
    if (flags & TAGS_UNREADABLE) add(health, trackIssue("tags-unreadable", t, t.path));
    if (flags & EXTENSION_MISMATCH) {
      const ext = extensionOf(t.path);
      const named = ext ? `nommé .${ext}` : "sans extension";
      add(health, trackIssue("extension-mismatch", t, `${t.format} ${named} : ${t.path}`));
    }
    if (flags & ONLY_ID3V1) add(health, trackIssue("only-id3v1", t, t.path));
    if (flags & TAGS_DISAGREE) add(health, trackIssue("tags-disagree", t, t.path));
  }

  for (const album of albums) {
    if (album.noAlbum) continue;
    const covered: Covered[] = [];
    for (const { track } of album.tracks) {
      const row = byId.get(track.id);
      if (!present.has(track.id) || !row || row[3] === null || row[4] === null) continue;
      covered.push({ track, width: row[1], height: row[2], bytes: row[3], hash: row[4] });
    }
    coverChecks(album, covered, health);
    totalChecks(album, byId, health);
  }

  for (const [id, expected] of details.misnamed) {
    const t = present.get(id);
    if (!t) continue;
    add(health, { ...trackIssue("misnamed", t, t.path), proposal: expected, faulty: [] });
  }
  return health;
}
